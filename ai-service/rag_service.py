# -*- coding: utf-8 -*-
"""
Layer 2 GenAI RAG & Multi-Intent Dialogue Generator (NARA AC).
Mendukung 5 alur percakapan dinamis (tanya_layanan, booking, tanya_status, keluhan, lainnya)
dengan retrieval CSV berbantuan entitas IndoBERT, retry otomatis (429/503), dan graceful fallback.
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

import pandas as pd
from dotenv import load_dotenv
from google import genai
from google.genai import types
from google.genai.errors import APIError

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_PRICELIST_PATH = BASE_DIR / "data" / "PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv"
# Diseragamkan dengan docker-compose.yml (ai-service & backend)
DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest"

NON_SPLITWALL_DISCLAIMER = (
    "Perlu diketahui, daftar harga standar NARA AC hanya berlaku untuk AC Splitwall 0,5–2 PK. "
    "Untuk AC Cassette/Standing Floor atau kapasitas di atas 2 PK, biayanya ditentukan setelah survei teknisi."
)
_NON_SPLITWALL_TYPE_RX = re.compile(
    r"(?i)\b(?:cassette|casette|kaset|standing\s*floor|floor\s*standing|standing)\b"
)
_PK_TEXT_RX = re.compile(r"(?i)(\d+(?:[.,]\d+)?|1/2|setengah)\s*pk\b")


def _present(value: Any) -> bool:
    return value is not None and str(value).strip().lower() not in ("", "none", "nan", "null")


def _parse_pk_value(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    s = str(raw).lower().strip()
    if "setengah" in s or "1/2" in s:
        return 0.5
    m = re.search(r"(\d+(?:[.,]\d+)?)", s)
    return float(m.group(1).replace(",", ".")) if m else None


class NaraPricelistRAG:
    """Layer 2 GenAI RAG: Menjawab pertanyaan tarif & merangkai dialog dinamis untuk 5 intent."""

    def __init__(self, csv_path: str | Path = DEFAULT_PRICELIST_PATH):
        self.csv_path = Path(csv_path)
        if not self.csv_path.exists():
            raise FileNotFoundError(f"File pricelist CSV tidak ditemukan: {self.csv_path}")

        self.df = pd.read_csv(self.csv_path)
        self.full_catalog_text = self._format_rows(self.df)

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        primary_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
        fallback_model = os.getenv("GEMINI_FALLBACK_MODEL", "").strip()
        self.model_candidates = [m for m in [primary_model, fallback_model] if m]

        # Jika API key belum diset, tetap bisa berjalan dalam mode retrieval_fallback
        self.client = genai.Client(api_key=api_key) if api_key else None

    @staticmethod
    def _format_rows(df_subset: pd.DataFrame) -> str:
        lines: list[str] = []
        for (pk, tempat), group in df_subset.groupby(["UKURAN AC", "TEMPAT"], sort=False):
            lines.append(f"[{pk} | {tempat}]")
            for _, r in group.iterrows():
                harga_fmt = f"Rp {int(r['HARGA']):,}".replace(",", ".")
                lines.append(f"- {r['JENIS']}: {harga_fmt}")
            lines.append("")
        return "\n".join(lines).strip()

    @staticmethod
    def _extract_pk_value(text: str, entities: dict[str, Any] | None = None) -> float | None:
        """Ambil nilai PK numerik dari entitas/slot (PK, PK_RAW) lalu dari teks bebas."""
        if entities:
            for key in ("PK", "PK_RAW"):
                val = entities.get(key)
                if isinstance(val, list):
                    val = val[0] if val else None
                parsed = _parse_pk_value(val)
                if parsed is not None:
                    return parsed
        m = _PK_TEXT_RX.search(text or "")
        return _parse_pk_value(m.group(1)) if m else None

    @staticmethod
    def _detect_pk_bucket(text: str, entities: dict[str, Any] | None = None) -> str | None:
        """Bucket pricelist Splitwall. PK > 2 TIDAK dipetakan ke bucket mana pun (AI-BUG-08)."""
        pk = NaraPricelistRAG._extract_pk_value(text, entities)
        if pk is None:
            return None
        if pk <= 1.0:
            return "0,5PK-1PK"
        if pk <= 2.0:
            return "1,5PK-2PK"
        return None

    @staticmethod
    def _detect_unsupported_scope(text: str, entities: dict[str, Any] | None = None) -> dict[str, Any] | None:
        """Deteksi query di luar cakupan pricelist (Cassette/Standing Floor atau kapasitas > 2 PK)."""
        tipe_text = text or ""
        if entities:
            tipe_val = entities.get("TIPE_AC")
            if isinstance(tipe_val, list):
                tipe_val = " ".join(str(x) for x in tipe_val)
            if tipe_val:
                tipe_text = f"{tipe_text} {tipe_val}"
        type_match = _NON_SPLITWALL_TYPE_RX.search(tipe_text)
        pk = NaraPricelistRAG._extract_pk_value(text, entities)
        over_capacity = pk is not None and pk > 2.0
        if not type_match and not over_capacity:
            return None
        return {
            "tipe": type_match.group(0).lower() if type_match else None,
            "pk": pk if over_capacity else None,
        }

    @staticmethod
    def _detect_tempat_hint(text: str, entities: dict[str, Any] | None = None) -> str | None:
        raw_loc = ""
        if entities:
            loc_val = entities.get("LOKASI")
            if isinstance(loc_val, list) and loc_val:
                raw_loc = " ".join(str(x) for x in loc_val).lower()
            elif loc_val:
                raw_loc = str(loc_val).lower()
        target = f"{raw_loc} {text.lower()}"
        if any(k in target for k in ("apartemen", "apart", "apt")):
            return "APARTEMEN"
        if any(k in target for k in ("kantor", "perusahaan", "ruko", "rukan", "gedung")):
            return "KANTOR/PERUSAHAAN"
        if any(k in target for k in ("rumah", "kamar", "kmr", "ruang tamu", "kos")):
            return "RUMAH"
        return None

    def retrieve_context(
        self,
        query: str,
        entities: dict[str, Any] | None = None,
        top_k: int = 18,
    ) -> tuple[str, int]:
        """Retriever berbasis keyword matching + boost entitas hasil IndoBERT NER."""
        extra_terms: list[str] = []
        if entities:
            for k in ("LAYANAN", "KELUHAN", "LOKASI", "PK", "TIPE_AC"):
                v = entities.get(k)
                if isinstance(v, list):
                    extra_terms.extend(str(x) for x in v)
                elif v is not None:
                    extra_terms.append(str(v))

        combined_query = f"{query} {' '.join(extra_terms)}".lower()
        q_clean = re.sub(r"[^a-z0-9\s,./]", " ", combined_query)

        synonyms = {
            "standar": "biasa",
            "standard": "biasa",
            "besar": "overhoul",
            "overhaul": "overhoul",
            "sabun": "foam",
            "bocor": "kebocoran",
            "isi": "ulang",
            "cek": "pengecekan",
            "kantor": "kantor/perusahaan",
            "apart": "apartemen",
            "apt": "apartemen",
            "flushing": "flusing",
        }
        tokens: list[str] = []
        for w in q_clean.split():
            if len(w) >= 2:
                tokens.append(w)
                if w in synonyms:
                    tokens.append(synonyms[w])
        unique_tokens = set(tokens)

        pk_hint = self._detect_pk_bucket(query, entities)
        tempat_hint = self._detect_tempat_hint(query, entities)

        def score_row(row) -> int:
            jenis_low = str(row["JENIS"]).lower()
            tempat_val = str(row["TEMPAT"]).upper()
            ukuran_val = str(row["UKURAN AC"]).upper()
            combined_row = f"{ukuran_val.lower()} {tempat_val.lower()} {jenis_low}"

            score = sum(2 if tok in jenis_low else 1 for tok in unique_tokens if tok in combined_row)
            if pk_hint and (ukuran_val == pk_hint or ukuran_val == "SEMUA UKURAN"):
                score += 3
            if tempat_hint:
                if tempat_val == tempat_hint or tempat_val == "SEMUA LOKASI":
                    score += 3
                elif tempat_hint == "KANTOR/PERUSAHAAN" and tempat_val == "PERUSAHAAN":
                    score += 2
            return score

        scored = self.df.copy()
        scored["_score"] = scored.apply(score_row, axis=1)
        matched = scored[scored["_score"] > 0].sort_values(by="_score", ascending=False).head(top_k)

        if len(matched) < 3:
            return self.full_catalog_text, len(self.df)

        return self._format_rows(matched.drop(columns=["_score"])), len(matched)

    def _call_gemini(
        self,
        system_instruction: str,
        prompt: str,
        temperature: float = 0.25,
        max_output_tokens: int = 450,
    ) -> tuple[str | None, str | None, str | None]:
        """Panggil Gemini API dengan retry 2x pada 429/503 dan fallback model cadangan."""
        if not self.client:
            return None, None, "GEMINI_API_KEY belum diatur"

        last_error: str | None = None
        for model_name in self.model_candidates:
            for attempt in range(2):
                try:
                    response = self.client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(
                            system_instruction=system_instruction,
                            temperature=temperature,
                            max_output_tokens=max_output_tokens,
                        ),
                    )
                    if response.text:
                        return response.text.strip(), model_name, None
                except APIError as e:
                    last_error = str(e)
                    if getattr(e, "code", None) in (429, 503) and attempt == 0:
                        time.sleep(1.5)
                        continue
                    break
                except Exception as e:
                    last_error = str(e)
                    break

        return None, None, last_error

    @staticmethod
    def _format_slots_human(collected_slots: dict[str, Any]) -> str:
        if not collected_slots:
            return ""
        parts: list[str] = []
        layanan = collected_slots.get("LAYANAN")
        if isinstance(layanan, list) and layanan:
            parts.append(f"- Layanan: {', '.join(str(x).title() for x in layanan)}")
        elif isinstance(layanan, str) and layanan.strip():
            parts.append(f"- Layanan: {layanan.strip().title()}")

        keluhan = collected_slots.get("KELUHAN")
        if isinstance(keluhan, list) and keluhan:
            parts.append(f"- Keluhan: {', '.join(str(x).capitalize() for x in keluhan)}")
        elif isinstance(keluhan, str) and keluhan.strip():
            parts.append(f"- Keluhan: {keluhan.strip().capitalize()}")

        pk_raw = collected_slots.get("PK_RAW")
        pk_val = collected_slots.get("PK")
        if pk_raw:
            parts.append(f"- Kapasitas: {str(pk_raw).upper()}")
        elif pk_val is not None:
            pk_str = str(int(pk_val)) if float(pk_val).is_integer() else str(pk_val)
            parts.append(f"- Kapasitas: {pk_str} PK")

        tipe_ac = collected_slots.get("TIPE_AC")
        if tipe_ac:
            parts.append(f"- Tipe AC: {str(tipe_ac).title()}")

        lokasi = collected_slots.get("LOKASI")
        if lokasi:
            parts.append(f"- Lokasi: {str(lokasi).title()}")

        jumlah = collected_slots.get("JUMLAH_UNIT")
        if jumlah:
            parts.append(f"- Jumlah Unit: {jumlah} unit")

        return "\n".join(parts)

    @staticmethod
    def _format_history(history: list[dict[str, str]] | None) -> str:
        if not history:
            return "(Belum ada riwayat percakapan sebelumnya)"
        lines = []
        for item in history[-6:]:
            role = "Pelanggan" if item.get("role") == "user" else "CS NARA AC"
            lines.append(f"{role}: {item.get('content', '')}")
        return "\n".join(lines)

    def answer_query(self, user_message: str, entities: dict[str, Any] | None = None) -> dict[str, Any]:
        """Wrapper khusus intent tanya_layanan (kompatibel dengan pengujian lama)."""
        return self.generate_dialogue_reply(
            intent="tanya_layanan",
            user_message=user_message,
            collected_slots=entities or {},
            missing_slots=[],
            history=[],
        )

    def generate_dialogue_reply(
        self,
        intent: str,
        user_message: str,
        collected_slots: dict[str, Any],
        missing_slots: list[str],
        history: list[dict[str, str]] | None = None,
        estimation: dict[str, Any] | None = None,
        order_info: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Menghasilkan balasan CS NARA AC yang ramah, natural, dan akurat untuk ke-5 intent."""
        retrieved_count = 0
        context_text = ""

        base_rules = (
            "Kamu adalah asisten customer service resmi NARA AC yang ramah, ringkas, profesional, "
            "dan berbahasa Indonesia santai sopan (sapa 'Kak').\n"
            "ATURAN WAJIB:\n"
            "1. DILARANG mengarang harga, diskon, jam operasional, status order, atau nama teknisi di luar data konteks.\n"
            "2. Jawab singkat (maksimal 3-5 kalimat atau poin ringkas) agar enak dibaca di chat widget.\n"
            "3. Format Rupiah selalu gunakan 'Rp' dengan titik pemisah ribuan (contoh: Rp 75.000).\n"
            "4. Jangan pernah menyebut frasa internal seperti 'aturan kami', 'data sistem', 'data konteks', atau 'tidak dapat mengarang' ke pelanggan — balas alami seperti CS manusia.\n"
        )

        history_str = self._format_history(history)
        slots_str = json.dumps(collected_slots, ensure_ascii=False)
        # AI-BUG-08: unit non-Splitwall / > 2 PK harus disertai disclaimer eksplisit
        scope_issue = (
            self._detect_unsupported_scope(user_message, collected_slots)
            if intent in ("tanya_layanan", "booking")
            else None
        )

        if intent == "tanya_layanan":
            if scope_issue:
                generic_df = self.df[self.df["UKURAN AC"] == "SEMUA UKURAN"]
                context_text, retrieved_count = self._format_rows(generic_df), len(generic_df)
            else:
                context_text, retrieved_count = self.retrieve_context(user_message, collected_slots)
            system_instruction = base_rules + (
                "4. Jawab HANYA berdasarkan DATA TARIF RESMI NARA AC yang diberikan.\n"
                "5. Jika pelanggan belum menyebut PK (0,5-1 PK vs 1,5-2 PK) atau lokasi (Rumah/Apartemen/Kantor), "
                "tampilkan opsi relevan lalu tanyakan detail tersebut agar lebih akurat atau tawarkan booking.\n"
            )
            if scope_issue:
                system_instruction += (
                    "6. WAJIB sampaikan: daftar harga standar HANYA untuk AC Splitwall 0,5-2 PK; unit Cassette/"
                    "Standing Floor atau di atas 2 PK dihitung setelah survei teknisi. JANGAN menyebut tarif Splitwall "
                    "sebagai harga unit tersebut.\n"
                )
            prompt = (
                f"RIWAYAT CHAT:\n{history_str}\n\n"
                f"ENTITAS TERDETEKSI: {slots_str}\n\n"
                f"DATA TARIF RESMI NARA AC:\n{context_text}\n\n"
                f"PESAN TERBARU PELANGGAN:\n{user_message}"
            )
            if scope_issue:
                fallback_reply = (
                    f"{NON_SPLITWALL_DISCLAIMER}\n\n"
                    "Biaya layanan umum yang berlaku untuk semua ukuran:\n\n"
                    f"{context_text}\n\n"
                    "Jika Kakak berkenan, kami bisa jadwalkan survei teknisi untuk menghitung estimasi biayanya."
                )
            else:
                fallback_reply = (
                    "Berikut rincian tarif resmi NARA AC yang paling relevan dengan pertanyaan Kakak:\n\n"
                    f"{context_text}\n\n"
                    "Boleh infokan ukuran PK dan lokasi unit (Rumah/Apartemen/Kantor) jika Kakak ingin sekalian jadwalkan teknisi?"
                )

        elif intent == "booking":
            if missing_slots:
                slot_labels = {
                    "LAYANAN_ATAU_KELUHAN": "jenis layanan atau keluhan AC-nya",
                    "PK": "kapasitas PK AC (misal 0,5 PK, 1 PK, 1,5 PK, atau 2 PK)",
                    "LOKASI": "lokasi pemasangan (Rumah, Apartemen, atau Kantor/Ruko)",
                }
                missing_human = [slot_labels.get(s, s) for s in missing_slots]
                system_instruction = base_rules + (
                    "4. Pelanggan ingin booking servis AC tetapi detailnya belum lengkap.\n"
                    "5. Konfirmasi singkat detail yang SUDAH terkumpul, lalu tanyakan HANYA detail yang MASIH KURANG "
                    "dalam satu pesan ramah.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA SUDAH TERKUMPUL: {slots_str}\n"
                    f"DATA YANG MASIH KURANG (WAJIB DITANYAKAN): {', '.join(missing_human)}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                fallback_reply = (
                    "Siap Kak, saya bantu jadwalkan teknisi NARA AC! "
                    f"Agar estimasi biaya dan durasinya akurat, boleh infokan {', '.join(missing_human)}?"
                )
            else:
                est_json = json.dumps(estimation or {}, ensure_ascii=False)
                system_instruction = base_rules + (
                    "4. Seluruh data utama booking sudah lengkap dan estimasi biaya & durasi sudah dihitung oleh sistem.\n"
                    "5. Rangkum detail pesanan pelanggan dalam bahasa Indonesia yang rapi (JANGAN pernah menampilkan JSON atau nama variabel teknis seperti LAYANAN/PK_RAW/tipe_ac/Engine B), lalu sebutkan estimasi biaya, rentang biaya, dan estimasi durasi PERSIS sesuai data estimasi.\n"
                    "6. Jika ada asumsi standar (misal tipe AC Split Standard atau usia AC 3 tahun), sebutkan secara alami tanpa nama variabel kode.\n"
                    "7. Arahkan pelanggan menekan tombol konfirmasi form booking yang muncul di layar.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA BOOKING TERKUMPUL: {slots_str}\n"
                    f"HASIL ESTIMASI: {est_json}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                est_biaya = (estimation or {}).get("estimasi_biaya_formatted", "-")
                est_rentang = (estimation or {}).get("estimasi_rentang_biaya", "-")
                est_durasi = (estimation or {}).get("estimasi_durasi_menit", "-")
                human_summary = self._format_slots_human(collected_slots)
                summary_block = f"\n{human_summary}\n\n" if human_summary else " "
                fallback_reply = (
                    f"Siap Kak! Detail pesanan sudah kami catat:{summary_block}"
                    f"Estimasi biaya sekitar **{est_biaya}** (rentang {est_rentang}) dengan perkiraan pengerjaan sekitar **±{est_durasi} menit**.\n\n"
                    "Silakan klik tombol **Isi Form Booking Sekarang** di bawah untuk melengkapi alamat dan memilih jadwal teknisi ya Kak."
                )

        elif intent == "tanya_status":
            if missing_slots:
                system_instruction = base_rules + (
                    "4. Pelanggan ingin mengecek status pesanan/teknisi tetapi belum menyebutkan nomor booking/invoice.\n"
                    "5. Minta dengan sopan nomor bookingnya (contoh: NARA-2612160001).\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                fallback_reply = (
                    "Siap Kak, saya bantu cek progres pesanannya. "
                    "Boleh infokan nomor booking-nya dulu (contoh: NARA-2612160001)?"
                )
            else:
                order_id = collected_slots.get("ORDER_ID", "-")
                order_json = json.dumps(order_info or {"found": False, "order_id": order_id}, ensure_ascii=False)
                system_instruction = base_rules + (
                    "4. Bacakan status pesanan PERSIS sesuai DATA STATUS ORDER.\n"
                    "5. Jika `found` bernilai false, sampaikan dengan sopan bahwa nomor order belum ditemukan di sistem "
                    "lokal dan arahkan pelanggan membuka menu Cek Status Order atau mengecek ulang nomor invoicenya.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA STATUS ORDER: {order_json}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                if order_info and order_info.get("found"):
                    details = []
                    if _present(order_info.get("tanggal")):
                        details.append(f"Tanggal: {order_info.get('tanggal')}")
                    if _present(order_info.get("jenis_layanan")):
                        details.append(f"Layanan: {order_info.get('jenis_layanan')}")
                    unit_parts = []
                    if _present(order_info.get("tipe_ac")):
                        unit_parts.append(str(order_info.get("tipe_ac")))
                    if _present(order_info.get("kapasitas_pk")):
                        unit_parts.append(f"{order_info.get('kapasitas_pk')} PK")
                    if unit_parts:
                        details.append(f"Unit: {' '.join(unit_parts)}")
                    status_txt = order_info.get("status_pekerjaan") if _present(order_info.get("status_pekerjaan")) else "sedang diproses"
                    fallback_reply = (
                        f"Status pesanan {order_id}: **{status_txt}**"
                        + (f" ({', '.join(details)})" if details else "")
                        + "."
                    )
                else:
                    fallback_reply = (
                        f"Nomor order {order_id} sudah kami terima, Kak. "
                        "Silakan buka kartu Cek Status Order di layar untuk melihat pembaruan real-time teknisi ya."
                    )

        elif intent == "keluhan":
            if missing_slots:
                slot_labels = {
                    "ORDER_ID": "nomor order/invoice servis sebelumnya",
                    "KELUHAN": "detail kendala yang masih dialami pada AC",
                }
                missing_human = [slot_labels.get(s, s) for s in missing_slots]
                system_instruction = base_rules + (
                    "4. Pelanggan menyampaikan keluhan atau ingin klaim garansi.\n"
                    "5. Awali dengan permohonan maaf yang tulus dan empatik.\n"
                    "6. Tanyakan data yang masih kurang agar tim garansi bisa segera menindaklanjuti.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA KELUHAN TERKUMPUL: {slots_str}\n"
                    f"DATA YANG MASIH KURANG: {', '.join(missing_human)}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                fallback_reply = (
                    "Mohon maaf atas ketidaknyamanannya ya Kak. "
                    f"Agar tim garansi kami bisa segera menindaklanjuti, boleh infokan {' dan '.join(missing_human)}?"
                )
            else:
                system_instruction = base_rules + (
                    "4. Nomor order dan detail keluhan sudah lengkap.\n"
                    "5. Sampaikan permohonan maaf yang tulus, rangkum keluhan + nomor ordernya, "
                    "dan arahkan pelanggan menekan tombol Form Komplain & Garansi untuk pengajuan tiket prioritas.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA KELUHAN LENGKAP: {slots_str}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                fallback_reply = (
                    f"Mohon maaf atas kendala pada pesanan {collected_slots.get('ORDER_ID')} ya Kak. "
                    "Detail keluhan sudah kami rangkum — silakan klik tombol Form Komplain & Garansi agar segera ditangani teknisi kami."
                )

        else:  # lainnya / sapaan / out-of-domain
            system_instruction = base_rules + (
                "4. Pesan pelanggan berupa sapaan, terima kasih, atau di luar topik layanan AC.\n"
                "5. Balas dengan hangat dan sopan tanpa nada menyalahkan, lalu tawarkan singkat 4 bantuan utama NARA AC: "
                "cek harga/layanan, booking teknisi + estimasi biaya, cek status order, atau klaim garansi.\n"
            )
            prompt = (
                f"RIWAYAT CHAT:\n{history_str}\n\n"
                f"PESAN TERBARU PELANGGAN:\n{user_message}"
            )
            fallback_reply = (
                "Halo Kak! Selamat datang di NARA AC. Ada yang bisa saya bantu hari ini? "
                "Kakak bisa tanya daftar harga, booking teknisi (sekalian hitung estimasi biaya), "
                "cek status order, atau ajukan klaim garansi servis AC."
            )

        reply_text, used_model, err = self._call_gemini(system_instruction, prompt)
        if scope_issue and intent == "booking" and not missing_slots:
            booking_note = (
                "Catatan: estimasi ini bersifat perkiraan awal karena unit non-Splitwall/di atas 2 PK; "
                "biaya final ditentukan setelah survei teknisi."
            )
            fallback_reply = f"{fallback_reply} {booking_note}"
            if reply_text and "survei" not in reply_text.lower():
                reply_text = f"{reply_text}\n\n{booking_note}"
        if scope_issue and intent == "tanya_layanan" and reply_text and "splitwall" not in reply_text.lower():
            reply_text = f"{NON_SPLITWALL_DISCLAIMER}\n\n{reply_text}"
        if reply_text:
            return {
                "reply": reply_text,
                "retrieved_items_count": retrieved_count,
                "source_document": self.csv_path.name if retrieved_count > 0 else None,
                "generator": used_model,
            }

        return {
            "reply": fallback_reply,
            "retrieved_items_count": retrieved_count,
            "source_document": self.csv_path.name if retrieved_count > 0 else None,
            "generator": "retrieval_fallback",
            "warning": f"Gemini fallback aktif: {err}",
        }
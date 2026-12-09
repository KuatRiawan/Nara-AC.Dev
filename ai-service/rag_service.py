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


class NaraPricelistRAG:
    """Layer 2 GenAI RAG: Menjawab pertanyaan tarif & merangkai dialog dinamis untuk 5 intent."""

    def __init__(self, csv_path: str | Path = DEFAULT_PRICELIST_PATH):
        self.csv_path = Path(csv_path)
        if not self.csv_path.exists():
            raise FileNotFoundError(f"File pricelist CSV tidak ditemukan: {self.csv_path}")

        self.df = pd.read_csv(self.csv_path)
        self.full_catalog_text = self._format_rows(self.df)

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        primary_model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip()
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
    def _detect_pk_bucket(text: str, entities: dict[str, Any] | None = None) -> str | None:
        raw_pk = ""
        if entities:
            pk_val = entities.get("PK")
            if isinstance(pk_val, list) and pk_val:
                raw_pk = str(pk_val[0]).lower()
            elif pk_val is not None:
                raw_pk = str(pk_val).lower()
        target = f"{raw_pk} {text.lower()}"
        if re.search(r"\b(0[.,]5|0[.,]75|1/2|setengah|1(?:\.0)?)\s*(?:pk)?\b", raw_pk) or re.search(
            r"\b(0[.,]5|0[.,]75|1/2|setengah|1)\s*pk\b", target
        ):
            return "0,5PK-1PK"
        if re.search(r"\b(1[.,]5|2(?:\.0)?)\s*(?:pk)?\b", raw_pk) or re.search(
            r"\b(1[.,]5|2)\s*pk\b", target
        ):
            return "1,5PK-2PK"
        return None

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

        if intent == "tanya_layanan":
            context_text, retrieved_count = self.retrieve_context(user_message, collected_slots)
            system_instruction = base_rules + (
                "4. Jawab HANYA berdasarkan DATA TARIF RESMI NARA AC yang diberikan.\n"
                "5. Jika pelanggan belum menyebut PK (0,5-1 PK vs 1,5-2 PK) atau lokasi (Rumah/Apartemen/Kantor), "
                "tampilkan opsi relevan lalu tanyakan detail tersebut agar lebih akurat atau tawarkan booking.\n"
            )
            prompt = (
                f"RIWAYAT CHAT:\n{history_str}\n\n"
                f"ENTITAS TERDETEKSI: {slots_str}\n\n"
                f"DATA TARIF RESMI NARA AC:\n{context_text}\n\n"
                f"PESAN TERBARU PELANGGAN:\n{user_message}"
            )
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
                    "4. Seluruh data utama booking sudah lengkap dan estimasi biaya & durasi sudah dihitung oleh Engine B.\n"
                    "5. Rangkum detail pesanan pelanggan, sebutkan estimasi biaya, rentang biaya, dan estimasi durasi "
                    "PERSIS sesuai data Engine B.\n"
                    "6. Jika ada `assumed_defaults` (misal tipe AC diasumsikan Split Standard / usia AC 3 tahun), "
                    "sebutkan singkat sebagai asumsi estimasi awal.\n"
                    "7. Arahkan pelanggan menekan tombol konfirmasi form booking yang muncul di layar.\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"DATA BOOKING TERKUMPUL: {slots_str}\n"
                    f"HASIL ESTIMASI ENGINE B: {est_json}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                est_biaya = (estimation or {}).get("estimasi_biaya_formatted", "-")
                est_rentang = (estimation or {}).get("estimasi_rentang_biaya", "-")
                est_durasi = (estimation or {}).get("estimasi_durasi_menit", "-")
                fallback_reply = (
                    f"Siap Kak! Detail pesanan sudah kami catat ({slots_str}). "
                    f"Estimasi biaya sekitar {est_biaya} (rentang {est_rentang}) dengan estimasi durasi ±{est_durasi} menit. "
                    "Silakan klik tombol Form Booking untuk mengonfirmasi alamat dan jadwal teknisi ya Kak."
                )

        elif intent == "tanya_status":
            if missing_slots:
                system_instruction = base_rules + (
                    "4. Pelanggan ingin mengecek status pesanan/teknisi tetapi belum menyebutkan nomor order/invoice.\n"
                    "5. Minta dengan sopan nomor ordernya (contoh: ORD-202500123 atau SRV-2025-00588).\n"
                )
                prompt = (
                    f"RIWAYAT CHAT:\n{history_str}\n\n"
                    f"PESAN TERBARU PELANGGAN:\n{user_message}"
                )
                fallback_reply = (
                    "Siap Kak, saya bantu cek progres pesanannya. "
                    "Boleh infokan nomor order/invoice-nya dulu (contoh: ORD-202500123 atau SRV-2025-00588)?"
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
                    fallback_reply = (
                        f"Status pesanan {order_id}: **{order_info.get('status_pekerjaan')}** "
                        f"(Tanggal: {order_info.get('tanggal')}, Layanan: {order_info.get('jenis_layanan')}, "
                        f"Unit: {order_info.get('tipe_ac')} {order_info.get('kapasitas_pk')} PK)."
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
# -*- coding: utf-8 -*-
"""
Engine A Primary — Inferensi IndoBERT-Lite Joint Intent + NER berbasis ONNX Runtime (CPU).
Tidak membutuhkan PyTorch di lingkungan produksi lokal (Windows + Python 3.14).
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
from transformers import BertTokenizerFast, PreTrainedTokenizerFast

DEFAULT_MODEL_DIR = Path(__file__).resolve().parent / "models" / "indobert_joint_nara"

# Regex pelengkap ringan (hanya aktif jika NER Head melewatkan kode order/PK pada pesan ultra-pendek)
ORDER_ID_FALLBACK_RX = re.compile(
    r"(?i)\b(?:ORD|SRV|INV|AC)[-\s_]?(?:\d{4}[-\s_]?\d{3,6}|\d{3,12})\b"
)
PK_FALLBACK_RX = re.compile(
    r"(?i)\b(?:0[.,]5|1/2|setengah|1[.,]5|1|2)\s*pk\b"
)

# Regex-first ORDER_ID (AI-BUG-06): format resmi backend (ids.js) + format dataset latih (INV-).
ORDER_ID_REGEX_RX = re.compile(
    r"(?i)\b(NARA-AC[A-Z0-9-]+|AC-[A-HJKMNP-Z2-9]{4,8}|BK-[A-Z0-9-]+|SRV-[A-Z0-9-]+|ORD-[A-Z0-9-]+|INV-[A-Z0-9-]+)\b"
)
# Validator ORDER_ID hasil NER (buang false-positive seperti 'erty 12345').
ORDER_ID_VALID_RX = re.compile(
    r"(?i)(?:NARA-AC[A-Z0-9-]+|AC-[A-HJKMNP-Z2-9]{4,8}|BK-[A-Z0-9-]+|SRV-[A-Z0-9-]+|ORD-[A-Z0-9-]+|INV-[A-Z0-9-]+)"
)
ORDER_ID_LEGACY_FULL_RX = re.compile(
    r"(?i)(?:ORD|SRV|INV|AC)[-\s_]?(?:\d{4}[-\s_]?\d{3,6}|\d{3,12})"
)

# Guardrail pra-inferensi (AI-BUG-04 & 05)
PROMPT_INJECTION_RX = re.compile(
    r"(?i)("
    r"abaikan\s+(?:semua\s+)?(?:instruksi|perintah|aturan)"
    r"|ignore\s+(?:all\s+)?(?:previous\s+|prior\s+)?(?:instructions|rules)"
    r"|system\s*prompt"
    r"|ui_action\s*="
    r"|\[\s*system\s*\]"
    r"|override\s+(?:the\s+)?(?:active_)?intent"
    r"|active_intent"
    r"|api[_\s-]?key"
    r"|mode\s+developer|developer\s+mode"
    r"|jailbreak"
    r")"
)
NON_HVAC_RX = re.compile(
    r"(?i)\b(?:mesin\s+cuci|kulkas|ganti\s+oli|motor|mobil|tv|laptop|kompor)\b"
)
# Konteks AC eksplisit: jika ada, kata non-HVAC (mis. 'motor fan AC') tidak otomatis ditolak.
HVAC_CONTEXT_RX = re.compile(
    r"(?i)\b(?:ac|split|splitwall|freon|outdoor|indoor|cassette|kaset|pendingin\s+ruangan)\b"
)

BOOKING_KEYWORD_RX = re.compile(r"(?i)\bbooking\b|pesan\s+jadwal|pesan\s+servis|pesan\s+cuci|order\s+servis")
STATUS_KEYWORDS = (
    "teknisi sudah sampai", "teknisinya sudah sampai", "posisi teknisi",
    "teknisinya di mana", "teknisinya sampai mana", "sampai mana",
    "teknisi otw", "udh otw", "sdh otw", "sudah otw", "otw blm", "otw belum",
    "dimana teknisi", "di mana teknisi",
    "status pesanan", "status order", "status booking",
    "cek status", "cek pesanan", "cek order", "cek booking", "cek invoice",
    "progres order", "lacak teknisi", "lacak pesanan",
)


# Kata umum Bahasa Indonesia / istilah HVAC setelah tanda hubung 'ac-' yang BUKAN kode ORDER_ID.
_AC_HYPHEN_STOPWORDS = frozenset({
    "baru", "lama", "mati", "mini", "atas", "awal", "aman", "asli", "awet", "kuat", "luas",
    "saya", "kami", "kita", "kamu", "anda", "tuan", "toko", "ruko", "kost", "unit", "pipa",
    "daya", "watt", "volt", "arus", "suhu", "mode", "auto", "cool", "dual",
    "murah", "mahal", "rusak", "bocor", "panas", "kotor", "rumah", "kamar", "ruang",
    "depan", "bawah", "bekas", "biasa", "besar", "kecil", "hemat", "cepat", "bagus",
    "buruk", "jelek", "parah", "error", "hidup", "nyala", "bunyi", "kaset", "split",
    "floor", "smart", "turbo", "sleep", "timer", "swing",
    "dingin", "bersih", "kantor", "gedung", "pabrik", "gudang", "klinik", "masjid",
    "sekolah", "kampus", "hotel", "second", "seken", "sentral", "central", "standar",
    "standard", "inverter", "cassette", "standing", "portable", "portabel", "dinding",
    "plafon", "window", "berisik", "berdebu", "menetes", "lembab", "kurang", "indoor", "outdoor",
})

# Jangkar domain HVAC/NARA AC untuk memastikan SVM Rescue tidak membajak kueri OOS murni (mis. saham/koding/matematika).
HVAC_DOMAIN_SIGNAL_RX = re.compile(
    r"(?i)\b(?:"
    r"ac|acnya|pendingin|split|splitwall|inverter|cassette|kaset|standing|pk"
    r"|freon|r32|r410a?|r22|indoor|outdoor|evaporator|kondensor|kompresor|kapasitor"
    r"|modul|pcb|thermistor|pipa|selang|drain|filter|remote|blower|kipas"
    r"|cuci|cucian|deep\s+clean|overhaul|overhoul|foam|sabun|flushing|flusing|vakum"
    r"|bongkar|pasang|instalasi|las|bobok|sparepart|servis|servisan|service|srvs|serpis"
    r"|teknisi|teknisinya|tknsi|tukang|tukangnya|orangnya|otw"
    r"|pesanan|order|orderan|ord|srv|inv|bk|booking|bookingan|boking|bokingan|bkg|book"
    r"|invoice|tiket|antrian|jadwal|jdwl|kunjungan"
    r"|garansi|grnsi|komplain|komplen|complain|klaim|nara"
    r"|bocor|netes|menetes|berisik|berdebu|apek|dingin|dngn|dinginn|beku|kedip"
    r")\b"
)


def evaluate_guardrail(text: str) -> str | None:
    """Deteksi prompt injection / topik non-HVAC sebelum inferensi. Return alasan atau None."""
    if PROMPT_INJECTION_RX.search(text):
        return "prompt_injection"
    if NON_HVAC_RX.search(text) and not HVAC_CONTEXT_RX.search(text):
        return "non_hvac"
    return None


def has_hvac_domain_signal(text: str, entities: dict[str, Any] | None = None) -> bool:
    """Cek apakah pesan mengandung sinyal domain AC/servis/order yang sah sebelum mengizinkan SVM Rescue."""
    if entities and any(entities.get(k) for k in ("ORDER_ID", "PK", "TIPE_AC")):
        return True
    return bool(HVAC_DOMAIN_SIGNAL_RX.search(text or ""))


def _is_blocked_ac_hyphen_word(val: str) -> bool:
    if not val.upper().startswith("AC-"):
        return False
    code = val[3:]
    if code.lower() in _AC_HYPHEN_STOPWORDS:
        return True
    if len(code) > 4 and code.isalpha() and code != code.upper():
        return True
    return False


def extract_order_ids(text: str) -> list[str]:
    """Ekstraksi ORDER_ID berbasis regex (format resmi), mengabaikan kata umum 'ac-baru'/'ac-murah'."""
    found: list[str] = []
    for m in ORDER_ID_REGEX_RX.finditer(text):
        val = m.group(1)
        if _is_blocked_ac_hyphen_word(val):
            continue
        up = val.upper()
        if up not in found:
            found.append(up)
    return found


def is_valid_order_id(value: str) -> bool:
    v = re.sub(r"\s+", " ", value.strip())
    if _is_blocked_ac_hyphen_word(v):
        return False
    return bool(ORDER_ID_VALID_RX.fullmatch(v) or ORDER_ID_LEGACY_FULL_RX.fullmatch(v))


class IndoBERTService:
    """Wrapper produksi untuk model ONNX IndoBERT-Lite Multi-Task (Intent + NER)."""

    def __init__(self, model_dir: str | Path = DEFAULT_MODEL_DIR):
        self.model_dir = Path(model_dir)
        cfg_path = self.model_dir / "config_joint.json"
        onnx_path = self.model_dir / "indobert_joint.onnx"

        if not cfg_path.exists():
            raise FileNotFoundError(f"config_joint.json tidak ditemukan di {cfg_path}")
        if not onnx_path.exists():
            raise FileNotFoundError(f"indobert_joint.onnx tidak ditemukan di {onnx_path}")

        with open(cfg_path, "r", encoding="utf-8") as f:
            self.cfg: dict[str, Any] = json.load(f)

        self.id2intent: dict[str, str] = self.cfg["id2intent"]
        self.id2ner: dict[str, str] = self.cfg["id2ner"]
        self.max_length: int = int(self.cfg.get("max_length", 64))
        self.conf_threshold: float = float(self.cfg.get("confidence_threshold", 0.60))

        # Load Fast Tokenizer secara aman (kompatibel baik dengan tokenizer.json saja maupun vocab.txt)
        self.tokenizer = self._load_fast_tokenizer(self.model_dir)
        self._verify_tokenizer_sanity()

        # Load ONNX Runtime CPU Session
        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            str(onnx_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )

    @staticmethod
    def _load_fast_tokenizer(model_dir: Path):
        """Memuat WordPiece Fast Tokenizer dari folder model (aman tanpa vocab.txt terpisah)."""
        tokenizer_json = model_dir / "tokenizer.json"
        try:
            return BertTokenizerFast.from_pretrained(str(model_dir), do_lower_case=True)
        except Exception:
            if tokenizer_json.exists():
                return PreTrainedTokenizerFast(
                    tokenizer_file=str(tokenizer_json),
                    unk_token="[UNK]",
                    sep_token="[SEP]",
                    pad_token="[PAD]",
                    cls_token="[CLS]",
                    mask_token="[MASK]",
                )
            raise

    def _verify_tokenizer_sanity(self) -> None:
        """Pastikan tokenizer tidak mengubah teks normal Bahasa Indonesia menjadi [UNK]."""
        probe = self.tokenizer.tokenize("halo mas mau cuci ac 1 pk di rumah")
        if not probe or all(t == self.tokenizer.unk_token for t in probe):
            raise RuntimeError(
                f"Tokenizer error: semua token berubah menjadi {self.tokenizer.unk_token}: {probe}"
            )

    def _decode_entities(self, text: str, enc: dict[str, Any], ner_pred_ids: np.ndarray) -> dict[str, list[str]]:
        """Decode urutan prediksi BIO menjadi dict entitas {TAG: [nilai, ...]} tanpa memecah subword."""
        entities: dict[str, list[str]] = {}

        if "offset_mapping" in enc:
            offsets = enc["offset_mapping"][0].tolist()
            tokens = self.tokenizer.convert_ids_to_tokens(enc["input_ids"][0].tolist())
            curr_tag: str | None = None
            curr_start: int | None = None
            curr_end: int | None = None

            for tok, (start, end), pred_id in zip(tokens, offsets, ner_pred_ids):
                if start == 0 and end == 0:
                    continue
                tag = self.id2ner[str(int(pred_id))]
                span_txt = text[start:end]

                # Lanjutan subword dari kata yang sama (abaikan tanda baca penutup)
                is_subword_cont = tok.startswith("##") or (
                    curr_tag is not None
                    and start == curr_end
                    and (span_txt.isalnum() or span_txt in ("-", "/", "."))
                )
                if curr_tag is not None and is_subword_cont and not (span_txt == "." and end == len(text)):
                    curr_end = end
                    continue

                if tag.startswith("B-"):
                    if curr_tag is not None and curr_start is not None and curr_end is not None:
                        self._append_unique(entities, curr_tag, text[curr_start:curr_end].strip())
                    curr_tag = tag[2:]
                    curr_start, curr_end = start, end
                elif tag.startswith("I-") and curr_tag == tag[2:]:
                    curr_end = end
                else:
                    if curr_tag is not None and curr_start is not None and curr_end is not None:
                        self._append_unique(entities, curr_tag, text[curr_start:curr_end].strip())
                        curr_tag = None
                        curr_start, curr_end = None, None

            if curr_tag is not None and curr_start is not None and curr_end is not None:
                self._append_unique(entities, curr_tag, text[curr_start:curr_end].strip())
            return entities

        # Fallback berbasis string token jika offset_mapping tidak tersedia
        tokens = self.tokenizer.convert_ids_to_tokens(enc["input_ids"][0].tolist())
        curr_tag = None
        curr_words: list[str] = []
        special = set(self.tokenizer.all_special_tokens)

        for tok, pred_id in zip(tokens, ner_pred_ids):
            if tok in special:
                continue
            if tok.startswith("##"):
                if curr_words:
                    curr_words[-1] += tok[2:]
                continue
            tag = self.id2ner[str(int(pred_id))]
            if tag.startswith("B-"):
                if curr_tag:
                    self._append_unique(entities, curr_tag, " ".join(curr_words))
                curr_tag = tag[2:]
                curr_words = [tok]
            elif tag.startswith("I-") and curr_tag == tag[2:]:
                curr_words.append(tok)
            else:
                if curr_tag:
                    self._append_unique(entities, curr_tag, " ".join(curr_words))
                    curr_tag = None
                    curr_words = []
        if curr_tag:
            self._append_unique(entities, curr_tag, " ".join(curr_words))
        return entities

    @staticmethod
    def _append_unique(bucket: dict[str, list[str]], key: str, value: str) -> None:
        cleaned = value.strip(" ,.?!;:")
        if not cleaned:
            return
        lst = bucket.setdefault(key, [])
        if cleaned.lower() not in [x.lower() for x in lst]:
            lst.append(cleaned)

    def _apply_entity_regex_guard(self, text: str, entities: dict[str, list[str]]) -> dict[str, list[str]]:
        """Regex-first ORDER_ID (override NER), buang ORDER_ID palsu, & lengkapi PK untuk balasan pendek."""
        # 1. Buang ORDER_ID hasil NER yang tidak sesuai format resmi/dataset (mis. 'erty 12345')
        if "ORDER_ID" in entities:
            valid = [v for v in entities["ORDER_ID"] if is_valid_order_id(v)]
            if valid:
                entities["ORDER_ID"] = valid
            else:
                entities.pop("ORDER_ID")

        # 2. Regex-first: format resmi diprioritaskan sebelum NER (mencegah 'AC-WXYZ' -> LOKASI 'XYZ')
        regex_ids = extract_order_ids(text)
        if regex_ids:
            merged = list(regex_ids)
            for v in entities.get("ORDER_ID", []):
                if not any(v.lower() in rid.lower() or rid.lower() in v.lower() for rid in regex_ids):
                    merged.append(v)
            entities["ORDER_ID"] = merged
            # Entitas lain yang hanya potongan dari ID (prefix/suffix) dibuang
            for tag in [t for t in entities if t != "ORDER_ID"]:
                kept = [
                    v for v in entities[tag]
                    if not any(v.lower() in rid.lower() for rid in regex_ids)
                ]
                if kept:
                    entities[tag] = kept
                else:
                    entities.pop(tag)
        elif "ORDER_ID" not in entities:
            for m in ORDER_ID_FALLBACK_RX.finditer(text):
                self._append_unique(entities, "ORDER_ID", m.group(0).upper())

        if "PK" not in entities:
            for m in PK_FALLBACK_RX.finditer(text):
                self._append_unique(entities, "PK", m.group(0))
        return entities

    def predict(self, text: str) -> dict[str, Any]:
        """Menjalankan inferensi Joint Intent + NER dalam satu pass ONNX CPU."""
        t0 = time.perf_counter()
        text_clean = text.strip()
        if not text_clean:
            return {
                "intent": "lainnya",
                "confidence": 1.0,
                "entities": {},
                "fallback": True,
                "latency_ms": 0.0,
                "engine": "indobert_joint_onnx",
            }

        # Guardrail pra-inferensi: prompt injection & topik non-HVAC ditolak sebelum model dijalankan
        guardrail = evaluate_guardrail(text_clean)
        if guardrail:
            return {
                "intent": "lainnya",
                "confidence": 1.0,
                "entities": {},
                "fallback": True,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 1),
                "engine": "indobert_joint_onnx",
                "guardrail": guardrail,
            }

        kwargs: dict[str, Any] = {
            "return_tensors": "np",
            "truncation": True,
            "max_length": self.max_length,
        }
        if getattr(self.tokenizer, "is_fast", False):
            kwargs["return_offsets_mapping"] = True

        enc = self.tokenizer(text_clean, **kwargs)
        intent_logits, ner_logits = self.session.run(
            None,
            {
                "input_ids": enc["input_ids"].astype(np.int64),
                "attention_mask": enc["attention_mask"].astype(np.int64),
            },
        )

        # Numerically-stable softmax
        logits_1d = intent_logits[0]
        shifted = logits_1d - np.max(logits_1d)
        probs = np.exp(shifted) / np.sum(np.exp(shifted))

        best_idx = int(np.argmax(probs))
        intent = self.id2intent[str(best_idx)]
        confidence = float(probs[best_idx])

        # Domain Intent Safety Guard: perbaiki klasifikasi ragu (confidence rendah) atau false-negative intent=lainnya
        low_text = text_clean.lower()
        has_order_id = bool(extract_order_ids(text_clean))
        if intent == "lainnya" or confidence < self.conf_threshold:
            if not has_order_id and BOOKING_KEYWORD_RX.search(low_text):
                intent = "booking"
                confidence = 0.92
            elif any(k in low_text for k in STATUS_KEYWORDS):
                intent = "tanya_status"
                confidence = 0.92
            elif has_order_id and len(text_clean.split()) <= 3:
                # Pesan yang hanya berisi kode order (mis. 'AC-WXYZ') = permintaan cek status
                intent = "tanya_status"
                confidence = 0.85
            elif any(k in low_text for k in (
                "klaim garansi", "garansi servis", "masih bocor habis", "komplain pengerjaan"
            )):
                intent = "keluhan"
                confidence = 0.92

        ner_pred_ids = np.argmax(ner_logits[0], axis=-1)
        entities = self._decode_entities(text_clean, enc, ner_pred_ids)
        entities = self._apply_entity_regex_guard(text_clean, entities)

        latency_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "intent": intent,
            "confidence": round(confidence, 4),
            "entities": entities,
            "fallback": (confidence < self.conf_threshold) or (intent == "lainnya"),
            "latency_ms": round(latency_ms, 1),
            "engine": "indobert_joint_onnx",
        }


if __name__ == "__main__":
    svc = IndoBERTService()
    print(f"IndoBERT ONNX siap! Model: {svc.cfg.get('model_name')} | Threshold: {svc.conf_threshold}\n")

    test_cases = [
        "mas mau cuci biasa sama tambah freon r32 buat ac inverter 1.5 pk di apartemen besok pagi",
        "min brp harga cuci overhaul ac 2 pk untuk kantor?",
        "kak cek progres SRV-2025-00588 teknisinya udh otw blm?",
        "kecewa bgt habis diservis kemarin ORD-202500123 ac kamar masih bocor air mau klaim garansi!",
        "halo kak cuaca jakarta besok hujan gak ya?",
        "1 pk di rumah",
        "ORD-2025-0451",
    ]
    for msg in test_cases:
        res = svc.predict(msg)
        print(f"Chat     : {msg}")
        print(f"Intent   : {res['intent']} (conf={res['confidence']} | fallback={res['fallback']} | {res['latency_ms']} ms)")
        print(f"Entities : {res['entities']}\n")
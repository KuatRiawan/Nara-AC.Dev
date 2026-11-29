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
        """Pelengkap tipis agar ORDER_ID & PK tidak pernah terlewat di balasan pendek multi-turn."""
        if "ORDER_ID" not in entities:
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
        if intent == "lainnya" or confidence < self.conf_threshold:
            if any(k in low_text for k in (
                "mau booking", "booking", "pesan jadwal", "pesan servis", "pesan cuci", "order servis"
            )):
                intent = "booking"
                confidence = 0.92
            elif any(k in low_text for k in (
                "teknisi sudah sampai", "teknisinya sudah sampai", "posisi teknisi",
                "teknisinya di mana", "teknisinya sampai mana", "sampai mana",
                "teknisi otw", "status pesanan", "cek status", "cek invoice",
                "progres order", "lacak teknisi", "lacak pesanan"
            )):
                intent = "tanya_status"
                confidence = 0.92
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
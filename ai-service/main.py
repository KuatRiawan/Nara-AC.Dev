# -*- coding: utf-8 -*-
"""
NARA AC AI-Service (FastAPI v3.0 — Triple-Engine + Layer 2 GenAI RAG).
- Engine A Primary : Fine-Tuned IndoBERT-Lite Joint Intent + NER (ONNX Runtime CPU)
- Engine A Fallback: SVM LinearSVC v4 (nlp_intent_model.pkl)
- Engine B         : Random Forest Multi-Output Cost & Duration Estimator (tabular_estimator_model.pkl)
- Engine C         : K-Means RFM Customer Segmentation k=6 (customer_segmentation_model.pkl)
- Layer 2 RAG      : Gemini API + Pricelist CSV + Multi-Turn Slot-Filling Session Manager
"""
from __future__ import annotations

import hmac
import json
import os
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Literal

import joblib
import numpy as np
import pandas as pd
import sklearn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, Field, field_validator

# Wajib diimpor agar joblib dapat deserialisasi custom transformer Engine A, B, & C
import engine_a_utils  # noqa: F401
import engine_b_utils  # noqa: F401
import engine_c_utils  # noqa: F401
from indobert_service import IndoBERTService, evaluate_guardrail, has_hvac_domain_signal
from rag_service import NaraPricelistRAG
from slot_mapper import (
    build_engine_b_payload,
    get_missing_slots,
    merge_entities_into_slots,
)

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
DATA_DIR = BASE_DIR / "data"
TRAINING_DIR = BASE_DIR / "training"

SESSION_TTL_SECONDS = 30 * 60  # 30 menit
DOMAIN_INTENTS = {"booking", "tanya_layanan", "tanya_status", "keluhan"}

SEGMENT_RECOMMENDATIONS: dict[str, str] = {
    "Champions": "Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.",
    "Pelanggan Loyal": "Tawarkan paket cuci rutin berkala atau upsell cuci foam.",
    "Potensial Tinggi": "Kirim pengingat servis berkala 3 bulanan untuk memperpendek jeda order.",
    "Pelanggan Potensial": "Berikan promo repeat order pertama (diskon cuci kedua).",
    "Terdaftar Belum Transaksi": "Kirim pesan onboarding & voucher diskon servis perdana.",
    "Berisiko Hilang": "Jalankan kampanye win-back & pengingat perawatan AC berkala.",
}


class SessionStore:
    def __init__(self, ttl_seconds: int = SESSION_TTL_SECONDS, redis_client: Any = None):
        self.ttl = ttl_seconds
        self._store: dict[str, dict[str, Any]] = {}
        self._redis = redis_client
        if self._redis is None:
            redis_url = os.getenv("REDIS_URL", "").strip()
            if redis_url:
                try:
                    import redis  # type: ignore
                    self._redis = redis.Redis.from_url(redis_url, decode_responses=True)
                    self._redis.ping()
                    print("[STARTUP] SessionStore menggunakan Redis.")
                except Exception as e:
                    print(f"[WARN] Redis tidak tersedia ({e}), menggunakan in-memory SessionStore.")
                    self._redis = None

    def _rkey(self, session_id: str) -> str:
        return f"chat:session:{session_id}"

    def _cleanup(self) -> None:
        now = time.time()
        expired = [sid for sid, s in self._store.items() if now - s["updated_at"] > self.ttl]
        for sid in expired:
            del self._store[sid]

    def get_or_create(self, session_id: str) -> dict[str, Any]:
        if self._redis is not None:
            raw = self._redis.get(self._rkey(session_id))
            if raw:
                sess = json.loads(raw)
                sess["updated_at"] = time.time()
                return sess
            sess = {
                "active_intent": None,
                "collected_slots": {},
                "history": [],
                "updated_at": time.time(),
            }
            self.save(session_id, sess)
            return sess

        self._cleanup()
        if session_id not in self._store:
            self._store[session_id] = {
                "active_intent": None,
                "collected_slots": {},
                "history": [],
                "updated_at": time.time(),
            }
        sess = self._store[session_id]
        sess["updated_at"] = time.time()
        return sess

    def save(self, session_id: str, sess: dict[str, Any]) -> None:
        sess["updated_at"] = time.time()
        if self._redis is not None:
            self._redis.setex(self._rkey(session_id), self.ttl, json.dumps(sess, ensure_ascii=False))
        else:
            self._store[session_id] = sess

    def reset(self, session_id: str) -> bool:
        if self._redis is not None:
            return bool(self._redis.delete(self._rkey(session_id)))
        return self._store.pop(session_id, None) is not None


state: dict[str, Any] = {
    "engine_a_indobert": None,
    "engine_a_svm": None,
    "engine_a_svm_meta": None,
    "engine_a_active": "none",
    "engine_b": None,
    "engine_b_meta": None,
    "engine_c": None,
    "engine_c_meta": None,
    "rag": None,
    "orders_df": None,
    "sessions": SessionStore(),
}


def _resolve_artifact(directory: Path, *candidates: str) -> Path | None:
    """Kembalikan path artefak pertama yang ada dari daftar kandidat (urut prioritas)."""
    for name in candidates:
        p = directory / name
        if p.exists():
            return p
    return None


def _load_models() -> None:
    mode = os.getenv("ENGINE_A_MODE", "indobert").strip().lower()

    # 1. Engine A Primary: IndoBERT ONNX
    if mode != "svm_fallback":
        try:
            state["engine_a_indobert"] = IndoBERTService(MODELS_DIR / "indobert_joint_nara")
            state["engine_a_active"] = "indobert_joint_onnx"
        except Exception as e:
            print(f"[WARN] Gagal memuat IndoBERT ONNX ({e}), beralih ke SVM fallback...")

    # 2. Engine A Baseline/Fallback: SVM v4 (OPSIONAL — service tetap sehat tanpa nlp_intent_model.pkl)
    svm_path = MODELS_DIR / "nlp_intent_model.pkl"
    svm_meta_path = MODELS_DIR / "engine_a_metadata.json"
    if svm_path.exists() and svm_meta_path.exists():
        try:
            state["engine_a_svm"] = joblib.load(svm_path)
            state["engine_a_svm_meta"] = json.loads(svm_meta_path.read_text(encoding="utf-8"))
            if state["engine_a_active"] == "none":
                state["engine_a_active"] = "svm_fallback"
        except Exception as e:
            print(f"[WARN] Gagal memuat SVM fallback opsional ({e}); dilanjutkan tanpa SVM.")
    else:
        print("[INFO] SVM fallback (nlp_intent_model.pkl) tidak tersedia — opsional, dilewati.")

    # 3. Engine B: Random Forest / Gradient Boosting Multi-Output Estimator
    eb_path = MODELS_DIR / "tabular_estimator_model_final.pkl"
    eb_meta_path = MODELS_DIR / "engine_b_metadata.json"
    if eb_path.exists() and eb_meta_path.exists():
        state["engine_b"] = joblib.load(eb_path)
        state["engine_b_meta"] = json.loads(eb_meta_path.read_text(encoding="utf-8"))

    # 4. Engine C: K-Means RFM Customer Segmentation (prioritas *_final.pkl, fallback nama lama)
    ec_path = _resolve_artifact(MODELS_DIR, "customer_segmentation_model_final.pkl", "customer_segmentation_model.pkl")
    ec_meta_path = MODELS_DIR / "engine_c_metadata.json"
    if ec_path is not None and ec_meta_path.exists():
        state["engine_c"] = joblib.load(ec_path)
        state["engine_c_meta"] = json.loads(ec_meta_path.read_text(encoding="utf-8"))
        print(f"[STARTUP] Engine C dimuat dari {ec_path.name}")

    # 5. Layer 2 GenAI RAG
    pricelist_path = DATA_DIR / "PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv"
    state["rag"] = NaraPricelistRAG(pricelist_path)

    # 6. Optional local order lookup CSV (untuk demo tanya_status jika backend tidak kirim order_context)
    orders_csv = TRAINING_DIR / "data_servis_ac_clean.csv"
    if orders_csv.exists():
        df_ord = pd.read_csv(orders_csv)
        if "order_id" in df_ord.columns:
            df_ord["_order_norm"] = df_ord["order_id"].astype(str).str.upper().str.strip()
            state["orders_df"] = df_ord

    print(
        f"[STARTUP] Engine A={state['engine_a_active']} | "
        f"Engine B={'OK' if state['engine_b'] else 'MISSING'} | "
        f"Engine C={'OK' if state['engine_c'] else 'MISSING'} | "
        f"RAG={len(state['rag'].df)} baris"
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    app_env = (os.getenv("APP_ENV") or os.getenv("NODE_ENV", "development")).strip().lower()
    if app_env in {"production", "prod"} and not os.getenv("AI_API_KEY", "").strip():
        raise RuntimeError("AI_API_KEY wajib diisi saat APP_ENV/NODE_ENV=production.")
    _load_models()
    yield


app = FastAPI(
    title="NARA AC AI-Service",
    version="3.0.0",
    description="Triple-Engine ML (IndoBERT Joint Intent+NER, Random Forest Estimator, K-Means RFM) + Layer 2 Gemini RAG",
    lifespan=lifespan,
)

_raw_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4000,http://127.0.0.1:4000",
)
_cors_origins = [o.strip() for o in _raw_origins.split(",") if o.strip() and o.strip() != "*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_api_key_header = APIKeyHeader(name="X-AI-API-Key", auto_error=False)


def verify_api_key(api_key: str | None = Depends(_api_key_header)) -> None:
    expected = os.getenv("AI_API_KEY", "").strip()
    if not expected:
        return
    if not api_key or not hmac.compare_digest(api_key, expected):
        raise HTTPException(
            status_code=401,
            detail="Header X-AI-API-Key tidak valid atau tidak ditemukan.",
        )


def _error_code_for_status(status_code: int) -> str:
    return {
        400: "VALIDATION_ERROR",
        401: "UNAUTHORIZED",
        409: "CONFLICT",
        422: "VALIDATION_ERROR",
        503: "SERVICE_UNAVAILABLE",
    }.get(status_code, "INTERNAL_ERROR")


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    code = _error_code_for_status(exc.status_code)
    message = exc.detail if isinstance(exc.detail, str) else "Permintaan gagal diproses."
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {"code": code, "message": message, "detail": exc.detail},
            "detail": exc.detail,
        },
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    # ctx dapat memuat objek ValueError (validator kustom) -> pastikan JSON-serializable
    errors = jsonable_encoder(exc.errors(), custom_encoder={Exception: str})
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Validasi payload gagal.",
                "detail": errors,
            },
            "detail": errors,
        },
    )


class ChatRequest(BaseModel):
    session_id: str = Field(default="default-session", description="ID sesi percakapan pelanggan")
    message: str | None = Field(default=None, description="Pesan teks bebas pelanggan")
    text: str | None = Field(default=None, description="Alias teks pelanggan dari Express backend")
    reset_session: bool = Field(default=False, description="Reset memori slot sesi sebelum memproses pesan")
    order_context: dict[str, Any] | None = Field(
        default=None,
        description="Opsional: data status order real-time dari backend Express untuk intent tanya_status",
    )


class ResetSessionRequest(BaseModel):
    session_id: str = Field(..., min_length=1, description="ID sesi percakapan yang akan direset")


class PredictIntentRequest(BaseModel):
    text: str = Field(..., min_length=1, description="Teks pesan untuk inferensi intent")


class EstimateRequest(BaseModel):
    tipe_customer: Literal["Bisnis/Kantor", "Rumah Tangga"]
    tipe_ac: Literal["Cassette", "Split Inverter", "Split Standard", "Standing Floor"]
    kapasitas_pk: float = Field(..., gt=0.0, le=10.0)
    usia_ac_tahun: int = Field(..., ge=0, le=50)
    keluhan_utama: Literal[
        "AC Kurang Dingin",
        "AC Mati Total / Error",
        "Bocor Air / Menetes",
        "Cuci Rutin / Berdebu",
        "Suara Berisik / Bau",
    ]
    penggantian_sparepart: Literal[0, 1] = 0
    freon_ditambahkan: Literal[0, 1] = 0
    # Opsional (aditif, backward-compatible): konteks tarif untuk Hybrid Pricelist Guard
    lokasi_tempat: Literal["RUMAH", "APARTEMEN", "KANTOR/PERUSAHAAN"] | None = None
    jenis_cuci: Literal["CUCI BIASA", "CUCI FOAM/SABUN", "CUCI SEMI OVER HOUL", "CUCI OVERHOUL"] | None = None


class SegmentRequest(BaseModel):
    recency_hari: float
    frequency_total_order: float = Field(..., ge=0)
    monetary_total_kotor: float = Field(..., ge=0)
    rata_rata_jeda_order_hari: float | None = Field(default=None, ge=0)


def run_engine_a(message: str) -> dict[str, Any]:
    if state["engine_a_indobert"] is not None:
        res = state["engine_a_indobert"].predict(message)

        # Hybrid Ensemble Tie-Breaker: jika IndoBERT fallback/ragu, validasi ulang dengan SVM v4
        # (hasil yang ditolak guardrail injection/non-HVAC atau tanpa sinyal domain HVAC tidak boleh di-rescue)
        if (
            res["fallback"]
            and state["engine_a_svm"] is not None
            and not res.get("guardrail")
            and has_hvac_domain_signal(message, res.get("entities"))
        ):
            svm_model = state["engine_a_svm"]
            svm_probs = svm_model.predict_proba([message])[0]
            best_idx = int(np.argmax(svm_probs))
            svm_intent = str(svm_model.classes_[best_idx])
            svm_conf = float(svm_probs[best_idx])

            if svm_intent in DOMAIN_INTENTS and svm_conf >= 0.65:
                res["intent"] = svm_intent
                res["confidence"] = round(svm_conf, 4)
                res["fallback"] = False
                res["engine"] = "indobert_joint_onnx+svm_rescue"
        return res

    if state["engine_a_svm"] is not None and state["engine_a_svm_meta"] is not None:
        guardrail = evaluate_guardrail(message)
        if guardrail:
            return {
                "intent": "lainnya",
                "confidence": 1.0,
                "entities": {},
                "fallback": True,
                "latency_ms": 0.0,
                "engine": "svm_fallback",
                "guardrail": guardrail,
            }
        model = state["engine_a_svm"]
        meta = state["engine_a_svm_meta"]
        probs = model.predict_proba([message])[0]
        best_idx = int(np.argmax(probs))
        intent = str(model.classes_[best_idx])
        conf = float(probs[best_idx])
        threshold = float(meta.get("confidence_threshold", 0.55))
        if intent in DOMAIN_INTENTS and not has_hvac_domain_signal(message, {}):
            intent = "lainnya"
        return {
            "intent": intent,
            "confidence": round(conf, 4),
            "entities": {},
            "fallback": (conf < threshold) or (intent == "lainnya"),
            "latency_ms": 0.0,
            "engine": "svm_fallback",
        }

    raise HTTPException(status_code=503, detail="Engine A tidak tersedia.")


# Grid PK untuk jaminan monotonic (PK lebih besar tidak boleh lebih murah dari PK lebih kecil)
PK_MONOTONIC_GRID = (0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 7.5, 10.0)
SPLITWALL_ONLY_TYPES = ("Split Standard", "Split Inverter")


def _pk_bucket(pk: float) -> str | None:
    """Bucket PK pricelist CSV (hanya Splitwall 0,5-2 PK)."""
    if pk <= 1.0:
        return "0,5PK-1PK"
    if pk <= 2.0:
        return "1,5PK-2PK"
    return None


def _csv_price(jenis: str, bucket: str | None, tempat: str) -> int | None:
    """Harga baris pricelist CSV (tier tempat spesifik, fallback 'SEMUA LOKASI'). None jika tidak ada."""
    rag = state.get("rag")
    if rag is None or bucket is None:
        return None
    df = rag.df
    base = df[(df["JENIS"] == jenis) & (df["UKURAN AC"] == bucket)]
    for tp in (tempat, "SEMUA LOKASI"):
        rows = base[base["TEMPAT"] == tp]
        if not rows.empty:
            return int(rows.iloc[0]["HARGA"])
    return None


def _tempat_from_features(features: dict[str, Any]) -> str:
    return "KANTOR/PERUSAHAAN" if features.get("tipe_customer") == "Bisnis/Kantor" else "RUMAH"


def _predict_monotonic(model: Any, feature_names: list[str], features: dict[str, Any]) -> tuple[float, float, float]:
    """
    Prediksi RF dengan jaminan PK non-decreasing: running-max atas grid PK lebih kecil
    (fitur lain identik). Return (biaya, durasi, biaya_mentah_pk_diminta).
    """
    pk = float(features["kapasitas_pk"])
    smaller = [g for g in PK_MONOTONIC_GRID if g < pk - 1e-9]
    rows = [{**features, "kapasitas_pk": g} for g in smaller] + [features]
    preds = model.predict(pd.DataFrame(rows)[feature_names])
    return (
        float(np.max(preds[:, 0])),
        float(np.max(preds[:, 1])),
        float(preds[-1, 0]),
    )


def apply_pricelist_guard(
    model: Any,
    feature_names: list[str],
    features: dict[str, Any],
    pricing_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Hybrid Pricelist Floor & Monotonic Post-Processing Guard (AI-BUG-03) — tanpa retrain Engine B:
    1. PK monotonic (running-max atas grid PK lebih kecil).
    2. Floor harga cuci dari pricelist CSV (varian & tier tempat; Overhaul/Apartemen dihormati).
    3. Freon aditif: biaya(freon=1) >= biaya(freon=0) + harga freon dasar CSV.
    Floor CSV hanya untuk Splitwall <= 2 PK; di luar itu hanya monotonic.
    """
    ctx = pricing_context or {}
    tempat = ctx.get("tempat") or _tempat_from_features(features)
    pk = float(features["kapasitas_pk"])
    splitwall_in_range = features["tipe_ac"] in SPLITWALL_ONLY_TYPES and pk <= 2.0
    bucket = _pk_bucket(pk) if splitwall_in_range else None
    adjustments: list[str] = []

    base_features = {**features, "freon_ditambahkan": 0}
    biaya0, durasi0, raw0 = _predict_monotonic(model, feature_names, base_features)
    raw_requested = raw0
    if biaya0 > raw0 + 0.5:
        adjustments.append("pk_monotonic")

    jenis_cuci = ctx.get("jenis_cuci")
    if jenis_cuci is None and features["keluhan_utama"] == "Cuci Rutin / Berdebu":
        jenis_cuci = "CUCI BIASA"
    if bucket is not None and jenis_cuci:
        floor = _csv_price(jenis_cuci, bucket, tempat)
        if floor is not None and biaya0 < floor:
            adjustments.append(f"pricelist_floor:{jenis_cuci}@{tempat}/{bucket}={floor}")
            biaya0 = float(floor)

    biaya, durasi = biaya0, durasi0
    if int(features["freon_ditambahkan"]) == 1:
        biaya1, durasi1, raw1 = _predict_monotonic(model, feature_names, features)
        raw_requested = raw1
        freon_bucket = _pk_bucket(min(pk, 2.0))
        refill = bool(ctx.get("freon_isi_ulang"))
        freon_name = (
            f"ISI ULANG FREON {ctx.get('freon_jenis', 'R32')}/150PSI"
            if refill
            else f"TAMBAH FREON {ctx.get('freon_jenis', 'R32')}/10PSI"
        )
        freon_cost = _csv_price(freon_name, freon_bucket, "SEMUA LOKASI") or 0
        biaya = max(biaya1, biaya0 + freon_cost)
        durasi = max(durasi1, durasi0)
        if biaya > biaya1 + 0.5:
            adjustments.append(f"freon_additive:+{freon_cost}")

    return {
        "biaya": biaya,
        "durasi": durasi,
        "raw_model_biaya": int(round(raw_requested)),
        "adjustments": adjustments,
    }


def run_engine_b(features: dict[str, Any], pricing_context: dict[str, Any] | None = None) -> dict[str, Any]:
    model = state["engine_b"]
    meta = state["engine_b_meta"]
    if model is None or meta is None:
        raise HTTPException(status_code=503, detail="Engine B (Tabular Estimator) belum dimuat.")

    mae_biaya = float(meta["metrics_test"]["total_biaya"]["MAE (Test)"])
    mae_durasi = float(meta["metrics_test"]["durasi_menit"]["MAE (Test)"])

    feature_names = list(meta["features"])
    clean_features = {k: features[k] for k in feature_names}
    guarded = apply_pricelist_guard(model, feature_names, clean_features, pricing_context)
    pred = (guarded["biaya"], guarded["durasi"])

    est_biaya = max(0, int(round(pred[0] / 1000.0) * 1000))
    est_durasi = max(15, int(round(pred[1])))
    biaya_min = max(0, int(round((pred[0] - mae_biaya) / 1000.0) * 1000))
    biaya_max = int(round((pred[0] + mae_biaya) / 1000.0) * 1000)
    durasi_min = max(15, int(round(pred[1] - mae_durasi)))
    durasi_max = int(round(pred[1] + mae_durasi))

    return {
        "estimasi_biaya": est_biaya,
        "estimasi_biaya_formatted": f"Rp {est_biaya:,}".replace(",", "."),
        "estimasi_rentang_biaya": f"Rp {biaya_min:,} - Rp {biaya_max:,}".replace(",", "."),
        "estimasi_biaya_min": biaya_min,
        "estimasi_biaya_max": biaya_max,
        "estimasi_durasi_menit": est_durasi,
        "rentang_durasi_menit": f"{durasi_min} - {durasi_max} menit",
        "durasi_menit_min": durasi_min,
        "durasi_menit_max": durasi_max,
        "pricing_guard": {
            "applied": bool(guarded["adjustments"]),
            "raw_model_biaya": guarded["raw_model_biaya"],
            "adjustments": guarded["adjustments"],
        },
    }


def lookup_order_local(order_id: str | None) -> dict[str, Any]:
    if not order_id:
        return {"found": False}
    df_ord = state["orders_df"]
    if df_ord is None:
        return {"found": False, "order_id": order_id}

    norm = order_id.upper().strip()
    match = df_ord[df_ord["_order_norm"] == norm]
    if match.empty:
        return {"found": False, "order_id": norm}

    row = match.iloc[0]
    return {
        "found": True,
        "order_id": str(row["order_id"]),
        "tanggal": str(row["tanggal"]),
        "status_pekerjaan": str(row["status_pekerjaan"]),
        "jenis_layanan": str(row["jenis_layanan"]),
        "tipe_ac": str(row["tipe_ac"]),
        "kapasitas_pk": float(row["kapasitas_pk"]),
        "keluhan_utama": str(row["keluhan_utama"]),
    }


@app.get("/health")
def health_check() -> Any:
    # Readiness: Engine A (apa pun yang aktif), B, dan C wajib siap. SVM fallback bersifat OPSIONAL.
    is_ready = (
        state["engine_a_active"] != "none"
        and state["engine_b"] is not None
        and state["engine_c"] is not None
    )
    payload = {
        "status": "ok" if is_ready else "degraded",
        "version": "3.0.0",
        "engine_a_active": state["engine_a_active"],
        "engine_a_indobert_ready": state["engine_a_indobert"] is not None,
        "engine_a_svm_fallback_ready": state["engine_a_svm"] is not None,
        "engine_b_ready": state["engine_b"] is not None,
        "engine_c_ready": state["engine_c"] is not None,
        "rag_pricelist_rows": len(state["rag"].df) if state["rag"] else 0,
        "sklearn_version": sklearn.__version__,
    }
    if not is_ready:
        return JSONResponse(status_code=503, content=payload)
    return payload


@app.post("/chat/reset", dependencies=[Depends(verify_api_key)])
def reset_chat_session_post(req: ResetSessionRequest) -> dict[str, Any]:
    existed = state["sessions"].reset(req.session_id)
    return {"session_id": req.session_id, "reset": True, "had_previous_session": existed}


@app.delete("/chat/{session_id}", deprecated=True, dependencies=[Depends(verify_api_key)])
def reset_chat_session(session_id: str) -> dict[str, Any]:
    existed = state["sessions"].reset(session_id)
    return {"session_id": session_id, "reset": True, "had_previous_session": existed}


@app.post("/predict-intent", dependencies=[Depends(verify_api_key)])
def predict_intent_endpoint(req: PredictIntentRequest) -> dict[str, Any]:
    """Endpoint inferensi intent langsung (kompatibel penuh dengan backend Express)."""
    nlp = run_engine_a(req.text)
    return {
        "status": "success",
        "intent": nlp["intent"],
        "confidence": nlp["confidence"],
        "entities": nlp["entities"],
        "fallback": nlp["fallback"],
        "model_version": "3.0.0",
        "engine": nlp.get("engine", state["engine_a_active"]),
    }


@app.post("/chat", dependencies=[Depends(verify_api_key)])
def chat_endpoint(req: ChatRequest) -> dict[str, Any]:
    user_text = (req.message or req.text or "").strip()
    if not user_text:
        raise HTTPException(status_code=400, detail="Pesan (message atau text) tidak boleh kosong.")

    if req.reset_session:
        state["sessions"].reset(req.session_id)

    sess = state["sessions"].get_or_create(req.session_id)
    prev_intent: str | None = sess["active_intent"]
    prev_slots: dict[str, Any] = sess["collected_slots"]

    # 1. Jalankan Engine A (IndoBERT Joint Intent + NER atau SVM Fallback)
    nlp = run_engine_a(user_text)
    pred_intent = nlp["intent"]
    conf = nlp["confidence"]
    entities = nlp["entities"]
    is_fallback = nlp["fallback"]

    # 2. Multi-Turn Guard & Active Intent Resolution
    prev_missing = get_missing_slots(prev_intent, prev_slots) if prev_intent else []
    merged_candidate = merge_entities_into_slots(prev_slots, entities)
    filled_new_slot = (
        len(get_missing_slots(prev_intent, merged_candidate)) < len(prev_missing)
        if prev_intent
        else False
    )

    is_short_followup = len(user_text.split()) <= 6
    if nlp.get("guardrail"):
        # Prompt injection / topik non-HVAC: jangan merge entitas, jangan carry-over, tanpa ui_action
        active_intent = "lainnya"
        collected_slots = prev_slots
    elif (
        prev_intent in DOMAIN_INTENTS
        and prev_missing
        and filled_new_slot
        and (is_fallback or pred_intent == "lainnya" or is_short_followup)
    ):
        # Balasan singkat pelanggan (mis. "1.5 pk di apartemen" atau "SRV-2025-00588") melanjutkan sesi aktif
        active_intent = prev_intent
        collected_slots = merged_candidate
    elif not is_fallback and pred_intent in DOMAIN_INTENTS:
        if prev_intent == pred_intent:
            active_intent = pred_intent
            collected_slots = merged_candidate
        else:
            # Pindah intent (mis. tanya_layanan -> booking): bawa slot spesifikasi unit agar user tidak mengulang
            carried = {
                k: v
                for k, v in prev_slots.items()
                if k in ("LAYANAN", "TIPE_AC", "PK", "PK_RAW", "LOKASI", "KELUHAN")
            }
            active_intent = pred_intent
            collected_slots = merge_entities_into_slots(carried, entities)
    else:
        active_intent = "lainnya"
        collected_slots = prev_slots

    missing_slots = get_missing_slots(active_intent, collected_slots)

    # 3. Downstream Fulfillment (Engine B Auto-Estimate / Order Lookup / UI Action)
    estimation_result: dict[str, Any] | None = None
    order_info: dict[str, Any] | None = None
    ui_action: str | None = None
    prefill_data: dict[str, Any] | None = None

    if active_intent == "booking" and not missing_slots:
        mapped = build_engine_b_payload(collected_slots)
        est = run_engine_b(mapped["features"], mapped.get("pricing_context"))
        estimation_result = {
            **est,
            "engine_b_features": mapped["features"],
            "assumed_defaults": mapped["assumed_defaults"],
        }
        ui_action = "OPEN_BOOKING_FORM"
        prefill_data = {
            **mapped["features"],
            "lokasi_raw": collected_slots.get("LOKASI"),
            "waktu_raw": collected_slots.get("WAKTU"),
            "layanan_raw": collected_slots.get("LAYANAN", []),
        }
    elif active_intent == "tanya_status" and not missing_slots:
        order_info = (
            req.order_context
            if req.order_context is not None
            else lookup_order_local(collected_slots.get("ORDER_ID"))
        )
        ui_action = "SHOW_ORDER_STATUS"
        prefill_data = {"order_id": collected_slots.get("ORDER_ID")}
    elif active_intent == "keluhan" and not missing_slots:
        ui_action = "OPEN_WARRANTY_FORM"
        prefill_data = {
            "order_id": collected_slots.get("ORDER_ID"),
            "keluhan": collected_slots.get("KELUHAN", []),
            "lokasi": collected_slots.get("LOKASI"),
        }

    # 4. Layer 2 GenAI RAG — Rangkai balasan percakapan natural
    rag_res = state["rag"].generate_dialogue_reply(
        intent=active_intent,
        user_message=user_text,
        collected_slots=collected_slots,
        missing_slots=missing_slots,
        history=sess["history"],
        estimation=estimation_result,
        order_info=order_info,
    )

    # 5. Update Memori Sesi
    sess["active_intent"] = None if active_intent == "lainnya" else active_intent
    sess["collected_slots"] = collected_slots
    sess["history"].append({"role": "user", "content": user_text})
    sess["history"].append({"role": "assistant", "content": rag_res["reply"]})
    sess["history"] = sess["history"][-6:]
    state["sessions"].save(req.session_id, sess)

    next_action_map = {
        "OPEN_BOOKING_FORM": "open_booking",
        "SHOW_ORDER_STATUS": "open_status",
        "OPEN_WARRANTY_FORM": "open_complaint",
    }
    next_action = next_action_map.get(ui_action)

    return {
        "status": "success",
        "model_version": "3.0.0",
        "session_id": req.session_id,
        "engine_a_used": nlp["engine"],
        "intent": active_intent,
        "raw_intent": pred_intent,
        "confidence": conf,
        "latency_ms": nlp["latency_ms"],
        "entities_extracted": entities,
        "collected_slots": collected_slots,
        "missing_slots": missing_slots,
        "estimation": estimation_result,
        "order_info": order_info,
        "reply": rag_res["reply"],
        "ui_action": ui_action,
        "next_action": next_action,
        "prefill_data": prefill_data,
        "rag_generator": rag_res["generator"],
        "fallback": is_fallback,
    }


@app.post("/estimate", dependencies=[Depends(verify_api_key)])
def estimate_endpoint(req: EstimateRequest) -> dict[str, Any]:
    """Direct Engine B: Prediksi estimasi biaya (Rp) dan durasi kerja (Menit)."""
    payload = req.model_dump()
    pricing_context = {
        "tempat": payload.pop("lokasi_tempat", None) or _tempat_from_features(payload),
        "jenis_cuci": payload.pop("jenis_cuci", None),
        "freon_jenis": "R32",
        "freon_isi_ulang": False,
    }
    return {"status": "success", **run_engine_b(payload, pricing_context)}


@app.post("/segment", dependencies=[Depends(verify_api_key)])
def segment_endpoint(req: SegmentRequest) -> dict[str, Any]:
    """Direct Engine C: Segmentasi pelanggan berbasis RFM + K-Means (k=6)."""
    model = state["engine_c"]
    meta = state["engine_c_meta"]
    if model is None or meta is None:
        raise HTTPException(status_code=503, detail="Engine C (Customer Segmentation) belum dimuat.")

    # Guard deterministik: Cluster 3 HANYA untuk pendaftar baru tanpa transaksi (frequency == 0)
    if req.frequency_total_order == 0:
        cluster = 3
    elif req.recency_hari < 0:
        raise HTTPException(
            status_code=422,
            detail="recency_hari tidak boleh negatif jika frequency_total_order > 0.",
        )
    else:
        payload = req.model_dump()
        if payload["rata_rata_jeda_order_hari"] is None:
            payload["rata_rata_jeda_order_hari"] = np.nan
        df_in = pd.DataFrame([payload])[meta["features"]]
        cluster = int(model.predict(df_in)[0])

    info = meta["cluster_map"][str(cluster)]
    label = info["label"]
    return {
        "status": "success",
        "cluster": cluster,
        "segmen": label,
        "rekomendasi_aksi": SEGMENT_RECOMMENDATIONS.get(label, "Pantau aktivitas pelanggan secara berkala."),
    }


# =========================================================================
# DATA SCIENCE INTEGRATION ENDPOINTS (API_CONTRACT_DS.md)
# =========================================================================

_ds_models: dict[str, Any] = {"cost": None, "maint": None}


def _load_ds_model(kind: str):
    if _ds_models[kind] is not None:
        return _ds_models[kind]
    base_dir = Path(__file__).resolve().parent
    filename = (
        "best_cost_estimator_model.joblib"
        if kind == "cost"
        else "best_maintenance_predictor_model.joblib"
    )
    candidates = [
        base_dir / "models" / filename,
        base_dir.parent / "data-science" / "models" / filename,
    ]
    for p in candidates:
        if p.exists():
            _ds_models[kind] = joblib.load(p)
            return _ds_models[kind]
    return None


class PredictCostRequest(BaseModel):
    tipe_customer: str = "Rumah Tangga"
    tipe_ac: str = "Split Standard"
    kapasitas_pk: float = 1.0
    usia_ac_tahun: int = 3
    keluhan_utama: str = "Cuci Rutin / Berdebu"


@app.post("/predict-cost", dependencies=[Depends(verify_api_key)])
def predict_cost_endpoint(req: PredictCostRequest) -> dict[str, Any]:
    """Data Science Model 1: Estimasi Biaya Servis Awal (Booking-Time)."""
    cost_model = _load_ds_model("cost")
    if cost_model is None:
        raise HTTPException(status_code=503, detail="Model Estimasi Biaya belum tersedia.")
    try:
        input_df = pd.DataFrame([{
            "tipe_customer": req.tipe_customer,
            "tipe_ac": req.tipe_ac,
            "kapasitas_pk": float(req.kapasitas_pk),
            "usia_ac_tahun": int(req.usia_ac_tahun),
            "keluhan_utama": req.keluhan_utama,
        }])
        pred = float(cost_model.predict(input_df)[0])
        mae_margin = 36000.0
        estimated_cost = int(round(pred / 1000.0) * 1000)
        lower_bound = max(75000, int(round((pred - mae_margin) / 1000.0) * 1000))
        upper_bound = int(round((pred + mae_margin) / 1000.0) * 1000)
        return {
            "status": "success",
            "data": {
                "estimated_cost": estimated_cost,
                "lower_bound": lower_bound,
                "upper_bound": upper_bound,
                "currency": "IDR",
                "disclaimer": (
                    "Estimasi awal ini dihitung berdasarkan gejala keluhan dan kapasitas unit. "
                    "Biaya final ditentukan setelah pengecekan fisik di lokasi."
                ),
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memprediksi biaya servis: {str(e)}")


class PredictMaintenanceRequest(BaseModel):
    tipe_customer: str = "Bisnis/Kantor"
    tipe_ac: str = "Cassette"
    kapasitas_pk: float = 2.0
    usia_ac_tahun: int = 4
    jenis_layanan: str = "Tambah/Isi Freon & Cuci"
    freon_ditambahkan: int = 1
    penggantian_sparepart: int = 0
    service_completion_date: str | None = None

    @field_validator("service_completion_date")
    @classmethod
    def _validate_service_completion_date(cls, v: str | None) -> str | None:
        """Strict YYYY-MM-DD (422 jika format/kalender tidak valid) — tidak ada silent fallback."""
        if v is None:
            return v
        v = v.strip()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
            raise ValueError("service_completion_date harus berformat YYYY-MM-DD.")
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            raise ValueError("service_completion_date bukan tanggal kalender yang valid (YYYY-MM-DD).")
        return v


BULAN_ID = (
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
)


def format_tanggal_id(d: datetime) -> str:
    return f"{d.day:02d} {BULAN_ID[d.month - 1]} {d.year}"


@app.post("/predict-maintenance", dependencies=[Depends(verify_api_key)])
def predict_maintenance_endpoint(req: PredictMaintenanceRequest) -> dict[str, Any]:
    """Data Science Model 2: Predictive Maintenance & Reminder (Post-Service)."""

    maint_model = _load_ds_model("maint")
    if maint_model is None:
        raise HTTPException(status_code=503, detail="Model Predictive Maintenance belum tersedia.")
    try:
        input_df = pd.DataFrame([{
            "tipe_customer": req.tipe_customer,
            "tipe_ac": req.tipe_ac,
            "kapasitas_pk": float(req.kapasitas_pk),
            "usia_ac_tahun": int(req.usia_ac_tahun),
            "jenis_layanan": req.jenis_layanan,
            "freon_ditambahkan": int(req.freon_ditambahkan),
            "penggantian_sparepart": int(req.penggantian_sparepart),
        }])
        pred_days = float(maint_model.predict(input_df)[0])
        est_days = max(14, int(round(pred_days)))
        base_date = datetime.now()
        if req.service_completion_date:
            base_date = datetime.strptime(req.service_completion_date, "%Y-%m-%d")  # sudah divalidasi Pydantic
        next_date = base_date + timedelta(days=est_days)
        next_maintenance_date = next_date.strftime("%Y-%m-%d")
        if est_days < 70:
            urgency_level = "Tinggi (<70 hari)"
        elif est_days <= 100:
            urgency_level = "Standar (70-100 hari)"
        else:
            urgency_level = "Rendah (>100 hari)"
        reminder_msg = (
            f"Halo Bapak/Ibu Pelanggan CV Nara Teknindotama, berdasarkan riwayat perawatan "
            f"unit AC {req.tipe_ac} ({req.kapasitas_pk} PK) Anda pada {base_date.strftime('%d/%m/%Y')}, "
            f"kami merekomendasikan jadwal perawatan berkala berikutnya pada {format_tanggal_id(next_date)} "
            f"(sekitar {est_days} hari lagi). Ketik 'booking' untuk konfirmasi jadwal kunjungan teknisi."
        )
        return {
            "status": "success",
            "data": {
                "recommended_interval_days": est_days,
                "next_maintenance_date": next_maintenance_date,
                "urgency_level": urgency_level,
                "reminder_message_template": reminder_msg,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gagal memprediksi jadwal servis: {str(e)}")


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("AI_SERVICE_PORT", "8000"))
    host = os.getenv("AI_SERVICE_HOST", "0.0.0.0")
    print(f"Memulai NARA AC AI-Service di http://{host}:{port} ...")
    uvicorn.run("main:app", host=host, port=port, reload=True)
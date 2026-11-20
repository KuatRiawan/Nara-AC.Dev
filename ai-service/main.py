import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, Optional

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ----------------------------------------------------------------------------
# 1. Environment & Path Setup
# ----------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

# Compatibility shim untuk deserialisasi model scikit-learn 1.6.x di lingkungan modern
try:
    import sklearn._loss._loss as _cyloss
    sys.modules["_loss"] = _cyloss
except Exception:
    pass

try:
    import sklearn.compose._column_transformer as _ct
    if not hasattr(_ct, "_RemainderColsList"):
        class _RemainderColsList(list):
            pass
        _ct._RemainderColsList = _RemainderColsList
except Exception:
    pass

import engine_a_utils
import engine_b_utils
from rag_service import NaraPricelistRAG

MODEL_A_PATH = BASE_DIR / "models" / "nlp_intent_model.pkl"
META_A_PATH = BASE_DIR / "models" / "engine_a_metadata.json"
MODEL_B_PATH = BASE_DIR / "models" / "tabular_estimator_model.pkl"
META_B_PATH = BASE_DIR / "models" / "engine_b_metadata.json"

# Global Model Registry
model_a = None
meta_a = {}
model_b = None
meta_b = {}
rag_service = None


def load_engines():
    """Memuat model Engine A, Engine B, dan RAG Service ke memori."""
    global model_a, meta_a, model_b, meta_b, rag_service

    # 1. Load Engine A (NLP Intent Classifier)
    if MODEL_A_PATH.exists():
        try:
            model_a = joblib.load(MODEL_A_PATH)
            if META_A_PATH.exists():
                with open(META_A_PATH, "r", encoding="utf-8") as f:
                    meta_a = json.load(f)
            print("[ai-service] Engine A (NLP Intent Classifier) loaded successfully.")
        except Exception as e:
            print(f"[ai-service] Error loading Engine A: {e}")

    # 2. Load Engine B (Tabular Cost & Duration Estimator)
    if MODEL_B_PATH.exists():
        try:
            model_b = joblib.load(MODEL_B_PATH)
            if META_B_PATH.exists():
                with open(META_B_PATH, "r", encoding="utf-8") as f:
                    meta_b = json.load(f)
            print("[ai-service] Engine B (Tabular Estimator) loaded successfully.")
        except Exception as e:
            print(f"[ai-service] Error loading Engine B: {e}")

    # 3. Load Layer 2 RAG Service
    try:
        csv_file = BASE_DIR / "data" / "PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv"
        if csv_file.exists():
            rag_service = NaraPricelistRAG(csv_path=str(csv_file))
            print("[ai-service] Layer 2 RAG Service initialized successfully.")
    except Exception as e:
        print(f"[ai-service] Warning initializing RAG Service: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    load_engines()
    yield


app = FastAPI(
    title="NARA AC - AI Service Engine",
    description="Engine A (Intent Routing) + Engine B (Biaya & Durasi Estimator) + Layer 2 (Pricelist RAG)",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ----------------------------------------------------------------------------
# 2. Pydantic Schemas
# ----------------------------------------------------------------------------
class ChatRequest(BaseModel):
    message: Optional[str] = None
    text: Optional[str] = None  # Alias agar kompatibel dengan Express backend


class ChatResponse(BaseModel):
    status: str = "success"
    intent: str
    confidence: float
    reply: str
    next_action: Optional[str] = None
    routing_target: Optional[str] = None
    retrieved_items_count: Optional[int] = None
    source: Optional[str] = None


class EstimateRequest(BaseModel):
    tipe_customer: str = "Rumah Tangga"
    tipe_ac: str = "Split Standard"
    kapasitas_pk: float = 1.0
    usia_ac_tahun: int = 3
    keluhan_utama: str = "Cuci Rutin / Berdebu"
    penggantian_sparepart: int = 0
    freon_ditambahkan: int = 0


class EstimateResponse(BaseModel):
    status: str = "success"
    estimasi_biaya: int
    estimasi_biaya_formatted: str
    estimasi_durasi_menit: int
    inputs: Dict[str, Any]


class PredictIntentRequest(BaseModel):
    text: str


class PredictIntentResponse(BaseModel):
    intent: str
    confidence: float
    fallback: bool


# ----------------------------------------------------------------------------
# 3. Core API Endpoints
# ----------------------------------------------------------------------------
@app.get("/")
def root():
    return {
        "service": "NARA AC AI Engine",
        "version": "2.0.0",
        "status": "online",
        "endpoints": ["/health", "/chat", "/estimate", "/predict-intent"],
    }


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "engine_a_loaded": model_a is not None,
        "engine_b_loaded": model_b is not None,
        "rag_service_ready": rag_service is not None,
    }


@app.post("/chat", response_model=ChatResponse)
def chat_endpoint(req: ChatRequest):
    """
    Endpoint Chat Utama:
    1. Menggunakan Engine A (SVM Intent Classifier) untuk klasifikasi niat.
    2. Menghubungkan secara dinamis ke RAG jika intent 'tanya_layanan', atau memberikan aksi booking/status/keluhan.
    """
    user_text = (req.message or req.text or "").strip()
    if not user_text:
        raise HTTPException(status_code=400, detail="Pesan (message atau text) tidak boleh kosong.")

    # 1. Inferensi Engine A
    intent = "tanya_layanan"
    confidence = 1.0
    conf_threshold = meta_a.get("confidence_threshold", 0.55)

    if model_a is not None:
        try:
            probs = model_a.predict_proba([user_text])[0]
            classes = model_a.classes_
            max_idx = probs.argmax()
            intent = classes[max_idx]
            confidence = float(probs[max_idx])
        except Exception as e:
            print(f"[ai-service] Warning Engine A inference: {e}")

    # Fallback jika kepercayaan model rendah
    if confidence < conf_threshold:
        intent = "tanya_layanan"

    routing_map = meta_a.get("routing_map", {
        "tanya_layanan": "LAYER_2_GEMINI_RAG",
        "booking": "UI_FORM_BOOKING_&_ENGINE_B",
        "tanya_status": "UI_CEK_STATUS_ORDER",
        "keluhan": "UI_FORM_KOMPLAIN_GARANSI",
    })
    routing_target = routing_map.get(intent, "LAYER_2_GEMINI_RAG")

    reply_text = ""
    next_action = None
    retrieved_count = 0
    source_doc = None

    # 2. Dynamic Routing Berdasarkan Intent
    if intent == "tanya_layanan":
        if rag_service is not None:
            rag_res = rag_service.answer_query(user_text)
            reply_text = rag_res.get("reply", "")
            retrieved_count = rag_res.get("retrieved_items_count", 0)
            source_doc = rag_res.get("source_document", "")
        else:
            reply_text = (
                "Untuk informasi rincian tarif resmi servis NARA AC, "
                "Anda dapat melihat katalog harga kami atau langsung mengisi form pemesanan."
            )
            next_action = "open_booking"

    elif intent == "booking":
        reply_text = (
            "Baik! Untuk memesan layanan servis NARA AC, silakan buka formulir booking kami. "
            "Anda dapat memilih tipe AC, waktu kunjungan teknisi, dan melihat estimasi biayanya."
        )
        next_action = "open_booking"

    elif intent == "tanya_status":
        reply_text = (
            "Untuk mengecek progres atau status pengerjaan servis AC Anda, "
            "silakan masukkan kode booking / nomor invoice pada halaman Cek Status."
        )
        next_action = "open_status"

    elif intent == "keluhan":
        reply_text = (
            "Mohon maaf atas kendala yang dialami pada AC Anda. Setiap pengerjaan servis NARA AC "
            "dilindungi garansi resmi. Silakan ajukan komplain garansi atau hubungi tim teknis kami."
        )
        next_action = "open_complaint"

    return ChatResponse(
        status="success",
        intent=intent,
        confidence=round(confidence, 4),
        reply=reply_text,
        next_action=next_action,
        routing_target=routing_target,
        retrieved_items_count=retrieved_count,
        source=source_doc,
    )


@app.post("/estimate", response_model=EstimateResponse)
def estimate_endpoint(req: EstimateRequest):
    """
    Endpoint Engine B:
    Menghitung estimasi total biaya (Rp) dan estimasi durasi servis (menit)
    berdasarkan spesifikasi unit AC dan keluhan pelanggan.
    """
    input_data = {
        "tipe_customer": req.tipe_customer,
        "tipe_ac": req.tipe_ac,
        "kapasitas_pk": float(req.kapasitas_pk),
        "usia_ac_tahun": int(req.usia_ac_tahun),
        "keluhan_utama": req.keluhan_utama,
        "penggantian_sparepart": int(req.penggantian_sparepart),
        "freon_ditambahkan": int(req.freon_ditambahkan),
    }

    if model_b is None:
        raise HTTPException(
            status_code=503,
            detail="Model Engine B belum siap atau gagal dimuat.",
        )

    try:
        df_input = pd.DataFrame([input_data])
        prediction = model_b.predict(df_input)[0]

        estimasi_biaya = max(0, int(round(float(prediction[0]))))
        estimasi_durasi = max(15, int(round(float(prediction[1]))))
        biaya_formatted = f"Rp {estimasi_biaya:,}".replace(",", ".")

        return EstimateResponse(
            status="success",
            estimasi_biaya=estimasi_biaya,
            estimasi_biaya_formatted=biaya_formatted,
            estimasi_durasi_menit=estimasi_durasi,
            inputs=input_data,
        )
    except Exception as e:
        print(f"[ai-service] Error calculating estimate: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Terjadi kesalahan saat memproses estimasi: {str(e)}",
        )


@app.post("/predict-intent", response_model=PredictIntentResponse)
def predict_intent_endpoint(req: PredictIntentRequest):
    """Endpoint kompatibilitas untuk Express Backend eksisting."""
    text = req.text.strip()
    if not text:
        return PredictIntentResponse(intent="lainnya", confidence=0.0, fallback=True)

    if model_a is None:
        return PredictIntentResponse(intent="tanya_layanan", confidence=0.5, fallback=True)

    try:
        probs = model_a.predict_proba([text])[0]
        classes = model_a.classes_
        max_idx = probs.argmax()
        intent = classes[max_idx]
        confidence = float(probs[max_idx])
        conf_threshold = meta_a.get("confidence_threshold", 0.55)
        fallback = confidence < conf_threshold
        return PredictIntentResponse(
            intent=intent,
            confidence=round(confidence, 4),
            fallback=fallback,
        )
    except Exception as e:
        print(f"[ai-service] Error in predict_intent: {e}")
        return PredictIntentResponse(intent="tanya_layanan", confidence=0.5, fallback=True)


if __name__ == "__main__":
    import uvicorn
    host = os.getenv("AI_HOST", "127.0.0.1")
    port = int(os.getenv("AI_PORT", "8000"))
    reload = os.getenv("AI_RELOAD", "false").lower() == "true"
    uvicorn.run("main:app", host=host, port=port, reload=reload)

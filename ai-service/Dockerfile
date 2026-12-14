# =========================================================================
#  NARA AC AI SERVICE - Production Dockerfile
#  Build context = ROOT repo (lihat docker-compose.yml: context ".", dockerfile "ai-service/Dockerfile")
#  agar data-science/models/*.joblib ikut tersalin ke image.
#  Python 3.12 Slim (requirements mem-pin numpy>=2.5 yang butuh Python >=3.12;
#  venv training & deployment juga Python 3.12+)
# =========================================================================

FROM python:3.12-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install python dependencies
COPY ai-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy source code and trained ML models (.onnx / .pkl dari ai-service/)
COPY ai-service/ ./

# Model Data Science (.joblib) untuk /predict-cost & /predict-maintenance.
# Disalin ke /app/models agar ditemukan kandidat path pertama di main.py::_load_ds_model.
COPY data-science/models/*.joblib ./models/

# Fail-fast: build gagal jika artefak wajib tidak ada (ONNX, SVM, RF, K-Means, DS .joblib, & CSV RAG).
RUN test -f models/indobert_joint_nara/indobert_joint.onnx \
    && test -f models/nlp_intent_model.pkl \
    && test -f models/tabular_estimator_model_final.pkl \
    && (test -f models/customer_segmentation_model_final.pkl || test -f models/customer_segmentation_model.pkl) \
    && test -f models/best_cost_estimator_model.joblib \
    && test -f models/best_maintenance_predictor_model.joblib \
    && test -f data/PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv

# Expose FastAPI port
EXPOSE 8000

ENV PYTHONUNBUFFERED=1

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://127.0.0.1:8000/health || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

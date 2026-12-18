# 11 — Dokumentasi AI & Data Science

Bagian ini menjelaskan arsitektur, model, dan hasil evaluasi modul **AI Service (FastAPI v3.0)** dan **Data Science (Streamlit & Scikit-Learn)** pada sistem **NARA AC — CV. Nara Teknindotama** (`A26-CS054`).

---

## 1. Arsitektur AI Service v3.0 (Triple-Engine + Layer 2 RAG)

Layanan AI berjalan sebagai microservice **Python / FastAPI** pada port `8000` dengan autentikasi header `X-AI-API-Key` (fail-closed di produksi) serta penyimpanan sesi percakapan opsional melalui **Redis** (`SessionStore`).

```mermaid
flowchart LR
    User["Pelanggan (Web / Chatbot)"] --> Backend["Express Backend (:4000)"]
    Backend -->|"HTTP + X-AI-API-Key"| FastAPI["FastAPI AI Service v3.0 (:8000)"]
    FastAPI --> Guard["Guardrail OOS & Anti-Prompt Injection"]
    Guard --> EngineA["Engine A: IndoBERT-Lite ONNX + SVM v4\n(5 Intent + 15 Tag NER BIO)"]
    EngineA -->|booking| EngineB["Engine B: Multi-Output RF\n+ Pricelist Guard"]
    EngineA -->|tanya_layanan| RAG["Layer 2 RAG: CSV Splitwall (75 baris)\n+ Google Gemini (Fallback Deterministik)"]
    Backend -->|"/ai/segment"| EngineC["Engine C: K-Means k=6 (RFM)"]
    Backend -->|"/predict-cost & /predict-maintenance"| DSModels["Model Data Science (.joblib)"]
```

### Komponen Utama AI Service
1. **Engine A — Klasifikasi Intent & Ekstraksi Entitas (NER):**
   - *Model Utama:* **IndoBERT-Lite Joint Intent + NER (ONNX)** (`indobenchmark/indobert-lite-base-p1`, `indobert_joint.onnx`), mengenali **5 intent utama** (`booking`, `tanya_layanan`, `tanya_status`, `keluhan`, `lainnya`) sekaligus **15 tag BIO** (`LAYANAN`, `TIPE_AC`, `PK`, `LOKASI`, `KELUHAN`, `WAKTU`, `ORDER_ID`).
   - *Model Fallback / Tie-Breaker:* **SVM LinearSVC v4** (`nlp_intent_model.pkl`) pada dataset chat berlabel dengan `StratifiedGroupKFold(5)` anti-leakage.
   - *Ekstraksi Kode Tiket:* Regex-first mendukung format resmi terbaru `NARA-YYMMDDXXXX`, `AC-XXXX`, `BK-`, `SRV-`, `ORD-`, dan `INV-`.
   - *Hasil Evaluasi:* IndoBERT-Lite holdout accuracy & F1-weighted **0,9609**, NER seqeval F1 **0,9263** (*wild-test* 28 pesan: akurasi **89,3%**); LinearSVC test F1-weighted **0,9435** (*wild-test*: **92,9%**).
2. **Engine B — Estimator Biaya & Durasi (`POST /estimate`):**
   - *Algoritma:* **Multi-Output Random Forest Regressor** (`tabular_estimator_model_final.pkl`) pada 1.056 transaksi selesai (split 80/20), mengungguli Gradient Boosting dengan rata-rata $R^2$ **0,9365** (`total_biaya` $R^2 = 0,9096$, MAE `Rp 45.774`; `durasi_menit` $R^2 = 0,9635$, MAE `5,79 menit`).
   - Dilengkapi interpretasi **SHAP** (`reports/figures/engine_b_shap_*.png`) dan lapisan *post-processing* deterministik **`apply_pricelist_guard()`** berbasis CSV resmi untuk menjamin monotonisitas harga berdasarkan PK, lokasi, dan layanan tambahan.
3. **Engine C — Segmentasi Pelanggan RFM (`POST /segment`):**
   - *Algoritma:* Pipeline `RFMPreprocessor` (`log1p` + `StandardScaler`) + **K-Means (`k=6`)** (`customer_segmentation_model_final.pkl`) pada 251 profil agregat bebas PII (Silhouette **0,4130**, Davies-Bouldin **0,7434**).
   - Memetakan 6 persona bisnis: *Champions*, *Pelanggan Loyal*, *Potensial Tinggi*, *Pelanggan Potensial*, *Terdaftar Belum Transaksi*, dan *Berisiko Hilang* (visualisasi UMAP tersedia di `reports/figures/engine_c_umap_clusters.png`).
4. **Layer 2 RAG & Guardrail Keamanan (`rag_service.py`):**
   - Menggunakan katalog harga resmi AC Splitwall (`ai-service/data/PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv`, 75 baris, 0,5–2 PK) yang dipadukan dengan **Google Gemini** (`gemini-flash-lite-latest`).
   - Jika API Gemini mengalami timeout atau limit (`429`), layanan otomatis beralih ke `retrieval_fallback` deterministik sehingga respons tetap tersedia.
   - Unit komersial (*Cassette*, *Standing Floor*, atau kapasitas `> 2 PK`) otomatis disertai disclaimer survei karena katalog standar khusus Splitwall.
   - Guardrail anti-halusinasi & OOS menolak pertanyaan di luar domain AC (elektronik non-AC, otomotif, prompt injection) secara aman (`14/14` uji OOS/adversarial lulus; lihat `ai-service/docs/QA_AI_SERVICE_REPORT.md`).

### Batasan Keamanan AI (*AI Safety Boundaries*)
- AI tidak pernah mengesahkan booking, menyatakan bukti transfer lunas, atau menyetujui klaim garansi tanpa proses resmi di backend dan verifikasi admin.
- Percakapan dengan skor keyakinan rendah (`< 0,55`) atau permintaan berbicara dengan staf otomatis diarahkan ke **Human Handoff** di konsol Admin WhatsApp CS.

---

## 2. Pipeline Data Science & Dasbor Streamlit

Modul Data Science berfokus pada analisis pola operasional, estimasi biaya pra-servis tanpa kebocoran data (*anti-leakage*), dan rekomendasi siklus perawatan berkala (*predictive maintenance*).

- **Aplikasi Dasbor:** `data-science/dashboard/app.py` (port `8501`, diakses di produksi lewat **`https://narateknindotama.com/ds/`**)
- **Notebook Lengkap:** `data-science/notebooks/01_analisis_dan_pemodelan_servis_ac.ipynb`
- **Kamus Data:** `data-science/data/DATA_DICTIONARY.md`
- **Dataset Utama:** `data-science/data/data_servis_ac_clean.csv` (**1.350 transaksi sintetis terlabel** bebas PII; 1.235 berstatus `Done`, 74,5% Rumah Tangga dan 25,5% Bisnis/Kantor).

### Temuan Utama EDA (1.350 Transaksi Simulasi)
- Keluhan tertinggi adalah *Cuci Rutin / Berdebu* (`550` transaksi / `40,7%`), diikuti *AC Kurang Dingin* (`367` / `27,2%`) dan *Bocor Air / Menetes* (`221` / `16,4%`).
- Siklus servis pelanggan **Bisnis/Kantor** jauh lebih rapat (rata-rata **61,4 hari**) dibandingkan **Rumah Tangga** (**104,0 hari**), dengan rata-rata biaya `Rp 239.747` dan rating `4,04 / 5,00`.

### Evaluasi Model Prediktif (Holdout Test 20%)
Tiga kandidat model dibandingkan pada split yang sama (*Ridge Regression*, *Random Forest*, dan *Gradient Boosting*):

| Model & Tujuan | Fitur Input | Model Terbaik | $R^2$ (Test) | MAE (Test) | RMSE (Test) |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **Model 1 — Estimasi Biaya (`POST /predict-cost`)** | 5 fitur pra-servis bebas leakage (`tipe_customer`, `tipe_ac`, `kapasitas_pk`, `usia_ac_tahun`, `keluhan_utama`) | **Gradient Boosting** (`best_cost_estimator_model.joblib`) | **0,7966** | **Rp 35.953,52** | Rp 53.507,10 |
| **Model 2 — Predictive Maintenance (`POST /predict-maintenance`)** | 7 fitur pasca-servis (`tipe_customer`, `tipe_ac`, `kapasitas_pk`, `usia_ac_tahun`, `jenis_layanan`, `freon_ditambahkan`, `penggantian_sparepart`) | **Gradient Boosting** (`best_maintenance_predictor_model.joblib`) | **0,9616** | **3,33 hari** | 4,11 hari |

> **Catatan Integritas Data:** Karena data latih AI dan Data Science menggunakan dataset sintetis terkontrol (kecuali katalog harga Splitwall resmi), seluruh keluaran prediksi dilabeli sebagai **estimasi**. Detail evaluasi lengkap tersedia pada [`reports/modelling_evaluation_report.md`](../reports/modelling_evaluation_report.md).

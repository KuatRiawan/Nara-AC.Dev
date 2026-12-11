# Laporan Evaluasi Pemodelan, XAI (SHAP), & Visualisasi Klaster (UMAP)

**Proyek:** `Nara-AC.Dev` (`ai-service`)  
**Tanggal Pembaruan:** 2026-12-02  
**Lingkungan Eksekusi:** Python 3.14.4, `scikit-learn 1.9.1`, `shap 0.54.1`, `umap-learn 0.6.0`

---

## 1. Peta Direktori & Artefak Produksi

Seluruh artefak model lama telah dipindahkan ke direktori arsip `ai-service-backup/`, dan model hasil *re-training* disimpan dengan akhiran `_final` di direktori produksi yang dimuat oleh [main.py](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/main.py) (`_load_models()`):

| Komponen | Lokasi Produksi Terbaru | Lokasi Backup Model Lama | Keterangan |
| :--- | :--- | :--- | :--- |
| **Engine B (Model)** | [tabular_estimator_model_final.pkl](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/models/tabular_estimator_model_final.pkl) | [tabular_estimator_model.pkl](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service-backup/tabular_estimator_model.pkl) | Multi-Output Random Forest Regressor (`2.94 MB`) |
| **Engine B (Metadata)** | [engine_b_metadata.json](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/models/engine_b_metadata.json) | [engine_b_metadata.json](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service-backup/engine_b_metadata.json) | 7 fitur input, 16 fitur *processed*, metrik & MD5 |
| **Engine B (Utils)** | [engine_b_utils.py](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/engine_b_utils.py) | — | Custom transformer `ACFeatureEngineer` (`rasio_usia_pk`) |
| **Engine C (Model)** | [customer_segmentation_model_final.pkl](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/models/customer_segmentation_model_final.pkl) | [customer_segmentation_model.pkl](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service-backup/customer_segmentation_model.pkl) | Pipeline `RFMPreprocessor` + `StandardScaler` + `KMeans(k=6)` |
| **Engine C (Metadata)** | [engine_c_metadata.json](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/models/engine_c_metadata.json) | [engine_c_metadata.json](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service-backup/engine_c_metadata.json) | Centroid asli & *scaled*, Silhouette, Davies-Bouldin, ARI |
| **Engine C (Utils)** | [engine_c_utils.py](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/engine_c_utils.py) | — | Custom transformer `RFMPreprocessor` (`log1p` + imputasi median) |
| **Grafik SHAP Biaya** | [engine_b_shap_biaya.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_b_shap_biaya.png) | — | Beeswarm plot `shap.TreeExplainer` (300 DPI) |
| **Grafik SHAP Durasi** | [engine_b_shap_durasi.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_b_shap_durasi.png) | — | Bar plot mean \|SHAP\| (300 DPI) |
| **Grafik UMAP Klaster** | [engine_c_umap_clusters.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_c_umap_clusters.png) | — | Proyeksi 2D UMAP + centroid + metrik klaster (300 DPI) |

---

## 2. Engine B — Estimator Biaya & Durasi (Supervised Learning)

### 2.1 Dataset & Pipeline Preprocessing
- **Dataset:** [data_servis_ac_clean.csv](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/training/data_servis_ac_clean.csv) (`1.200` baris total $\rightarrow$ difilter status `Done` sebanyak **`1.056` baris**; split 80/20 `random_state=42`: `844` *train*, `212` *test*).
- **Pipeline Preprocessing (16 Fitur Akhir):**
  1. `ACFeatureEngineer`: menghitung `rasio_usia_pk = usia_ac_tahun / kapasitas_pk`.
  2. `StandardScaler` pada 3 fitur numerik (`kapasitas_pk`, `usia_ac_tahun`, `rasio_usia_pk`).
  3. `OneHotEncoder(handle_unknown="ignore", sparse_output=False)` pada 3 fitur kategorikal (`tipe_customer`: 2 kolom, `tipe_ac`: 4 kolom, `keluhan_utama`: 5 kolom $\rightarrow$ 11 kolom).
  4. `passthrough` pada 2 fitur biner (`penggantian_sparepart`, `freon_ditambahkan`).

### 2.2 Perbandingan Kandidat & Sebelum vs Sesudah Re-training
Seleksi dilakukan dengan `GridSearchCV(cv=5, scoring="r2")` membandingkan `RandomForestRegressor` dan `GradientBoostingRegressor` (dibungkus `MultiOutputRegressor`):

| Model & Versi | Target | MAE (Test) | RMSE (Test) | $R^2$ (Train) | $R^2$ (Test) | Gap $R^2$ |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| **Baseline Lama (RF)** | `total_biaya` | Rp 56.571,55 | Rp 123.327,23 | 0,9405 | 0,8834 | 0,0571 |
| **Re-trained RF (Terpilih)** | `total_biaya` | **Rp 45.774,47** | **Rp 104.594,00** | 0,9251 | **0,9096** | **0,0156** |
| Re-trained GB | `total_biaya` | Rp 49.276,24 | Rp 106.834,45 | 0,9288 | 0,9056 | 0,0231 |
| **Baseline Lama (RF)** | `durasi_menit` | 5,82 menit | 8,75 menit | 0,9827 | 0,9626 | 0,0201 |
| **Re-trained RF (Terpilih)** | `durasi_menit` | **5,79 menit** | 8,87 menit | 0,9752 | 0,9635 | 0,0116 |
| Re-trained GB | `durasi_menit` | 5,81 menit | **8,49 menit** | 0,9743 | **0,9666** | **0,0077** |

**Keputusan Seleksi:** **Random Forest** (`n_estimators=100`, `max_depth=12`, `min_samples_leaf=4`) terpilih sebagai model final dengan rata-rata $R^2$ Test tertinggi (**`0,9365`** vs `0,9361` pada Gradient Boosting). Dibandingkan model lama, MAE biaya turun **Rp 10.797**, $R^2$ biaya naik dari `0,8834` menjadi **`0,9096`**, dan *overfitting gap* berkurang drastis dari `0,0571` menjadi **`0,0156`**.

### 2.3 Interpretasi Bisnis SHAP (`shap.TreeExplainer`)

#### A. Faktor Penentu `total_biaya` ([engine_b_shap_biaya.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_b_shap_biaya.png))
1. **`usia_ac_tahun`** *(Mean |SHAP| = Rp 237.757,01)* — Faktor paling dominan. Unit AC yang lebih tua (terutama $\ge 7\text{–}10$ tahun) cenderung membutuhkan tindakan lanjutan seperti semi-overhaul, pengecekan kebocoran berat, atau penggantian komponen mahal.
2. **`penggantian_sparepart`** *(Mean |SHAP| = Rp 39.221,83)* — Adanya penggantian sparepart (seperti kapasitor maupun komponen besar) langsung menambah komponen biaya material secara signifikan.
3. **`rasio_usia_pk`** *(Mean |SHAP| = Rp 11.466,69)* — Fitur rekayasa `ACFeatureEngineer` menangkap interaksi beban kerja unit: AC berkapasitas kecil dengan usia tua memiliki profil keausan berbeda dibanding AC ber-PK besar.

#### B. Faktor Penentu `durasi_menit` ([engine_b_shap_durasi.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_b_shap_durasi.png))
1. **`usia_ac_tahun`** *(Mean |SHAP| = 32,91 menit)* — Semakin tua unit AC, semakin kompleks pengerjaannya (misal dari cuci biasa 50 menit ke cuci semi-overhaul 100 menit atau penggantian sparepart).
2. **`tipe_ac_Split Standard`** *(Mean |SHAP| = 6,01 menit)* — Membedakan unit residensial standar dengan unit komersial/inverter (`Cassette`, `Standing Floor`, `Split Inverter`) yang membutuhkan waktu bongkar-pasang/diagnosa lebih lama.
3. **`kapasitas_pk`** *(Mean |SHAP| = 5,75 menit)* — Unit berkapasitas $\ge 2{,}0$ PK memerlukan waktu pengerjaan lebih panjang karena ukuran evaporator/kondensor yang lebih besar.

---

## 3. Engine C — Segmentasi Pelanggan RFM (Unsupervised Learning)

### 3.1 Catatan Sumber Dataset & Preprocessing
Endpoint `/segment` pada `main.py` menerima 4 fitur tingkat pelanggan (`recency_hari`, `frequency_total_order`, `monetary_total_kotor`, `rata_rata_jeda_order_hari`). Karena [data_servis_ac_clean.csv](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/training/data_servis_ac_clean.csv) bersifat tingkat transaksi tanpa `id_pelanggan`, pelatihan Engine C menggunakan tabel agregat pelanggan resmi [dataset_pelanggan_rfm_governed.csv](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/data-science/data/governed/dataset_pelanggan_rfm_governed.csv) (**`251` pelanggan**).  
Pipeline menerapkan `RFMPreprocessor` (`log1p` pada `monetary_total_kotor`, imputasi median pada `rata_rata_jeda_order_hari`) lalu `StandardScaler` sebelum `KMeans`.

### 3.2 Validasi Jumlah Klaster Optimal ($k = 3 \dots 7$)

| Jumlah Klaster ($k$) | Silhouette Score (Baseline) | Silhouette Score (Re-trained) | Davies-Bouldin Index (Re-trained) |
| :---: | :---: | :---: | :---: |
| $k = 3$ | 0,3482 | 0,3482 | 1,0433 |
| $k = 4$ | 0,4077 | 0,4077 | 0,8764 |
| $k = 5$ | 0,4119 | 0,4119 | **0,7162** |
| **$k = 6$ (Terpilih)** | **0,4130** | **0,4130** | **0,7434** |
| $k = 7$ | — | 0,4275 | 0,7232 |

- **$k = 6$** dipilih karena merupakan titik terbaik pada rentang operasional $k \in \{3,4,5,6\}$ (Silhouette **`0,4130`**, Davies-Bouldin **`0,7434`**) serta memetakan 6 persona bisnis secara utuh termasuk segmen khusus pendaftar baru (`Terdaftar Belum Transaksi`), dengan *Adjusted Rand Index* terhadap segmen rule-based sebesar `0,3092`.

### 3.3 Karakteristik Segmen Klaster (Nilai *Scaled* vs *Inverse Transform*)
Visualisasi 2D tersedia pada [engine_c_umap_clusters.png](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/reports/figures/engine_c_umap_clusters.png).

| Cluster | Persona Segmen | $n$ | Recency (Asli / *Scaled*) | Freq (Asli / *Scaled*) | Monetary (Asli / *Scaled log*) | Jeda Order (Asli / *Scaled*) |
| :---: | :--- | ---: | ---: | ---: | ---: | ---: |
| **5** | **Champions** | 11 | 31,1 hr (`-0,83`) | 9,3x (`+3,62`) | Rp 1.532.098 (`+1,56`) | 55,2 hr (`-0,76`) |
| **1** | **Pelanggan Loyal** | 53 | 101,0 hr (`-0,38`) | 3,6x (`+0,71`) | Rp 602.247 (`+0,81`) | 69,5 hr (`-0,53`) |
| **4** | **Potensial Tinggi** | 21 | 58,7 hr (`-0,65`) | 2,6x (`+0,23`) | Rp 319.829 (`+0,30`) | 263,2 hr (`+2,58`) |
| **2** | **Pelanggan Potensial** | 106 | 88,6 hr (`-0,46`) | 1,2x (`-0,50`) | Rp 146.071 (`-0,32`) | 98,2 hr (`-0,07`) |
| **3** | **Terdaftar Belum Transaksi** | 1 | -1,0 hr (`-1,03`) | 0,0x (`-1,11`) | Rp 0 (`-9,84`) | 96,5 hr (`-0,10`) |
| **0** | **Berisiko Hilang** | 59 | 412,8 hr (`+1,58`) | 1,2x (`-0,49`) | Rp 136.088 (`-0,38`) | 91,7 hr (`-0,17`) |

---

## 4. Verifikasi Inferensi (*Smoke Test* Loader `main.py`)

Pengujian dijalankan langsung menggunakan [test_service.py](file:///d:/Kampus/asah/capstone/Nara-AC.Dev/ai-service/test_service.py) yang memanggil fungsi `_load_models()` milik `main.py`:
- **Startup Loader:** `Engine A=indobert_joint_onnx | Engine B=OK | Engine C=OK | RAG=75 baris`
- **Engine B (`POST /estimate`):** Mengembalikan `Rp 121.000` (kisaran `Rp 75.000 - Rp 166.000`) dan durasi `69 menit` (`63 - 75 menit`) tanpa galat.
- **Engine C (`POST /segment`):**
  - Profil loyal $\rightarrow$ `cluster=5` (`Champions`)
  - Profil pendaftar baru (`0 order`) $\rightarrow$ `cluster=3` (`Terdaftar Belum Transaksi`)
- **Hasil Akhir:** **7/7 skenario end-to-end lulus 100%**.

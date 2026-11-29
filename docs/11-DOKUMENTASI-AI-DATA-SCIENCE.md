# 11 — Dokumentasi AI & Data Science

Dokumen ini mendokumentasikan arsitektur, metodologi, model klasifikasi teks, pipeline peramalan permintaan, dan antarmuka analitik pada modul **Kecerdasan Buatan (AI)** dan **Sains Data (Data Science)** sistem **NARA AC — CV. Nara Teknindotama** (Kode Proyek: **A26-CS054**).

---

## 1. Arsitektur Layanan AI (Natural Language Processing)

Modul AI NARA AC bertindak sebagai asisten virtual cerdas yang terhubung dengan gateway perpesanan WhatsApp untuk melayani pelanggan selama 24 jam sehari.

- **Teknologi Runtime:** Python 3.9+ dengan framework **FastAPI** dan server ASGI **Uvicorn**
- **Port Layanan:** `8000` (`http://localhost:8000`)
- **Autentikasi Antar-Layanan:** Header `X-API-Key` yang divalidasi oleh middleware `verify_api_key`
- **Model Pembelajaran Mesin:** Ekstraksi fitur n-gram teks menggunakan `TfidfVectorizer` dipadukan dengan pengklasifikasi linier (`LinearSVC` / `LogisticRegression`), dengan fallback murni Python (`ml_compat.py`) jika library scikit-learn tidak terinstal.

```mermaid
flowchart LR
    WA["Pelanggan WhatsApp"] --> Backend["Express Backend (:4000)"]
    Backend -->|"HTTP POST X-API-Key"| AI["FastAPI AI Service (:8000)"]
    AI --> TFIDF["TF-IDF Vectorizer"]
    TFIDF --> IntentModel["Intent Classifier (20 Kelas)"]
    IntentModel --> EntityExt["Entity Extractor (Regex & Rules)"]
    EntityExt --> IntentRes["Intent & Entitas JSON"]
    IntentRes --> Backend
    Backend --> DB[("PostgreSQL")]
    Backend -->|"Balasan Otomatis / Eskalasi"| WA
```

---

## 2. Taksonomi Intent & Ekstraksi Entitas

Model NLP NARA AC dilatih untuk mengenali **20 kelas intensi (intents)** spesifik industri perawatan pendingin ruangan:

| Kategori Intent      | Deskripsi Fungsional                         | Contoh Frasa Masukan Pelanggan                                |
| -------------------- | -------------------------------------------- | ------------------------------------------------------------- |
| `greeting`           | Salam pembuka, sapaan, dan sapaan islami     | _"Halo selamat pagi", "Assalamualaikum min"_                  |
| `tanya_layanan`      | Pertanyaan seputar jenis paket servis AC     | _"Layanan apa saja yang ada di Nara AC?"_                     |
| `tanya_harga`        | Pertanyaan seputar tarif dan estimasi biaya  | _"Berapa biaya cuci AC 1 PK di daerah Sleman?"_               |
| `booking_service`    | Niat melakukan pemesanan jadwal servis       | _"Mau pesan servis cuci AC untuk besok jam 10"_               |
| `tanya_status`       | Pengecekan progres pesanan atau teknisi      | _"Cek status booking saya nomor INV/20261017/0001"_           |
| `batalkan_booking`   | Permintaan pembatalan pemesanan              | _"Saya mau batalkan jadwal servis besok"_                     |
| `ubah_jadwal`        | Permintaan penjadwalan ulang kunjungan       | _"Bisa geser jam kunjungannya ke sore jam 3?"_                |
| `keluhan_ac`         | Pelaporan gejala teknis atau kerusakan AC    | _"AC saya netes air dan hembusan anginnya bau"_               |
| `tanya_garansi`      | Pertanyaan masa garansi dan klaim servis     | _"Apakah ada garansi cuci AC kalau masih bocor?"_             |
| `feedback`           | Testimoni, ulasan, atau apresiasi kerja      | _"Teknisinya ramah dan kerjanya sangat bersih, terima kasih"_ |
| `tanya_teknisi`      | Konfirmasi identitas teknisi yang bertugas   | _"Siapa nama teknisi yang mau datang ke rumah saya?"_         |
| `tanya_area_layanan` | Pengecekan cakupan wilayah jangkauan         | _"Apakah melayani area Bantul dan Kulon Progo?"_              |
| `tanya_pembayaran`   | Informasi nomor rekening transfer dan bukti  | _"Pembayarannya transfer ke rekening bank apa ya?"_           |
| `tanya_prosedur`     | SOP tahapan pengerjaan dan waktu pengerjaan  | _"Berapa lama estimasi pengerjaan cuci besar?"_               |
| `konfirmasi`         | Persetujuan atas tawaran jadwal atau biaya   | _"Oke saya setuju jadwal tersebut"_                           |
| `penolakan`          | Penolakan tawaran jadwal atau opsi layanan   | _"Tidak jadi min, terima kasih"_                              |
| `human_handoff`      | Permintaan berbicara langsung dengan manusia | _"Tolong hubungkan saya dengan admin manusia"_                |
| `admin_query`        | Perintah manajemen operasional dari staf     | _"Tampilkan ringkasan order hari ini"_                        |
| `tech_query`         | Permintaan data dari teknisi lapangan        | _"Kirimkan detail alamat pelanggan order #105"_               |
| `lainnya`            | Pesan di luar cakupan operasional pendingin  | _"Cuaca hari ini panas sekali ya"_                            |

### Aturan Ekstraksi Entitas Otomatis (`extract_entities`)

Sistem secara cerdas mengekstraksi parameter bisnis penting dari teks bebas:

- **Daya AC (PK):** Mendeteksi `0.5 PK`, `1/2 PK`, `1 PK`, `1.5 PK`, `2 PK`.
- **Tipe AC:** Mendeteksi `Split`, `Cassette`, `Standing`, `Inverter`.
- **Jumlah Unit:** Mendeteksi angka eksplisit (_"2 unit"_, _"tiga buah AC"_).
- **Format Tanggal & Waktu:** Mendeteksi hari (_"besok"_, _"lusa"_, _"Senin depan"_) dan jam kunjungan (_"jam 10 pagi"_, _"14:00"_).
- **Nomor Invoice / Kode Booking:** Regex format `INV/\d{8}/\d+` atau format kode acak.

---

## 3. Batasan Keamanan & Etika AI (_AI Safety Boundaries_)

Sesuai aturan bisnis ketat NARA AC, modul AI **DILARANG KERAS** mengambil keputusan berikut secara mandiri tanpa verifikasi sistem backend atau admin:

1. **Dilarang Menyatakan Booking Berhasil:** AI hanya boleh mengonfirmasi bahwa permintaan telah dicatat dan menunggu konfirmasi ketersediaan teknisi.
2. **Dilarang Memvalidasi Pembayaran:** AI tidak boleh menyatakan bukti transfer sah atau invoice telah lunas sebelum tercatat di basis data oleh admin/bank.
3. **Dilarang Memberikan Diskon Ilegal:** AI tidak memiliki wewenang menegosiasikan harga di luar katalog resmi.
4. **Wajib Eskalasi Manusia:** Jika skor kepercayaan (_confidence score_) di bawah `0.55` atau pelanggan mengekspresikan kemarahan/klaim garansi sengketa, AI wajib menyalakan flag `is_escalated_to_admin: true` dan meneruskan percakapan ke admin manusia.

---

## 4. Pipeline Sains Data (Data Science & Analytics)

Modul Data Science berfokus pada optimasi operasional, pemeliharaan prediktif, peramalan beban kerja teknisi, dan segmentasi pelanggan.

- **Framework Dashboard:** Streamlit 1.35+ (`data-science/dashboard.py`)
- **Port Dashboard:** `8501` (`http://localhost:8501`)
- **Pipeline Pelatihan:** `data-science/ingest_and_train.py`
- **Kumpulan Data Operasional (CSV):**
  1. `dataset_transaksi_servis_ac.csv` (1.400+ baris data transaksi servis historis).
  2. `dataset_timeseries_harian.csv` (Data deret waktu harian untuk peramalan permintaan).
  3. `dataset_pelanggan_rfm.csv` (Data perilaku transaksi pelanggan untuk analisis RFM).
  4. `dataset_proyek_b2b_resik.csv` (Data kontrak pemeliharaan gedung B2B).

```mermaid
flowchart TD
    RawData["Dataset CSV Operasional"] --> Ingest["Ingestion & Data Cleaning Pipeline"]
    Ingest --> FeatureEng["Feature Engineering (Lags, DayOfWeek, Rolling Mean)"]
    FeatureEng --> TrainModel["Pelatihan Model Ridge Regression"]
    TrainModel --> SaveModel["Penyimpanan Artefak (demand_model_v2_1.pkl)"]
    SaveModel --> Streamlit["Streamlit Interactive Dashboard (:8501)"]
    SaveModel --> DBExport["Sinkronisasi ke PostgreSQL (prediction_output)"]
```

---

## 5. Model Peramalan Permintaan Servis (_Demand Forecasting_)

- **Algoritma:** Ridge Regression dengan regularisasi L2 (`alpha=1.0`)
- **Variabel Masukan (Fitur):**
  - Rata-rata permintaan 7 hari sebelumnya (_Lag 7_ dan _Lag 14_)
  - Hari dalam seminggu (_Day of Week_ — mendeteksi lonjakan di akhir pekan)
  - Bulan dalam tahun (_Seasonality_ — mendeteksi musim kemarau dan kenaikan suhu)
- **Cakupan Proyeksi:** Peramalan permintaan order servis harian untuk **14 hari ke depan**.
- **Metrik Evaluasi Model:**
  - _Mean Absolute Error_ (MAE): `< 1.85 order/hari`
  - _Root Mean Squared Error_ (RMSE): `< 2.40 order/hari`
- **Manfaat Bisnis:** Memberikan rekomendasi jumlah teknisi _on-duty_ kepada admin dispatcher untuk menghindari kelebihan kapasitas (_burnout_) atau kekurangan teknisi di hari puncak pemesanan.

---

## 6. Fitur Dashboard Analitik Streamlit

Dashboard Streamlit (`data-science/dashboard.py`) terdiri dari 4 tab analitik utama:

1. **📈 Operasional Riil:**
   - Memantau total booking, pendapatan kumulatif, rasio penyelesaian servis (_completion rate_), dan grafik beban kerja per teknisi.
2. **🔮 AI Demand Forecasting:**
   - Grafik interaktif deret waktu yang membandingkan tren permintaan historis dengan proyeksi permintaan 14 hari ke depan lengkap dengan batas estimasi ketidakpastian.
3. **📦 Inventaris & Feedback:**
   - Analisis perputaran stok suku cadang gudang (freon R32, R410A, kapasitor 25uF/35uF), peringatan stok di bawah batas minimum (_safety stock_), dan sebaran ulasan kepuasan pelanggan (CSAT / NPS).
4. **🏢 Proyek B2B & RFM Pelanggan:**
   - Visualisasi matriks segmentasi pelanggan berdasarkan _Recency_, _Frequency_, dan _Monetary_ (Segmen: _Champions_, _Loyal_, _At Risk_, _Lost_) serta pemantauan siklus pemeliharaan kontrak gedung B2B.

---

## 7. Rancang Bangun AI-Service Final (Triple-Engine + GenAI RAG)

Sebagai rancangan final arsitektur cerdas NARA AC, sistem menggabungkan **Triple-Engine** (Engine A NLP IndoBERT/SVM, Engine B Estimator Random Forest, Engine C Segmentasi RFM K-Means) dan **Layer 2 GenAI RAG** (Gemini API + Pricelist CSV):
- **Dokumen Rancangan Final:** Lihat [rancangan_ai_service_nara_ac.md](../ai-service/rancangan_ai_service_nara_ac.md).
- **Arsitektur Utama (Engine A):** `indobenchmark/indobert-lite-base-p1` (~47 MB) Multi-Task (5 Intent + 15 BIO Tags) via **ONNX Runtime CPU** dengan *fallback* `LinearSVC v4`.
- **Engine B (Kalkulator Estimasi):** Multi-Output Random Forest (Biaya & Durasi Pengerjaan) dengan 7 fitur input.
- **Engine C (Segmentasi CRM):** K-Means $k=6$ pada data RFM pelanggan dengan rekomendasi tindakan bisnis per segmen.
- **Layer 2 GenAI RAG:** Gemini API dengan *context injection* 75 baris pricelist resmi dan *session slot-filling manager*.



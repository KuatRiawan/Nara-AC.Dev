# NARA AC — Sistem Digital Operasional Layanan Servis AC

**Kode Proyek:** `A26-CS054` (Capstone Project Asah 2026 led by Dicoding supported by GoTo)  
**Mitra UMKM:** **CV. Nara Teknindotama**  
- **Website Resmi:** [https://narateknindotama.com](https://narateknindotama.com)  
- **Dasbor Data Science:** [https://narateknindotama.com/ds/](https://narateknindotama.com/ds/)  
- **Legalitas:** NIB `2805250066735` · AHU `AHU-0045403-AH.01.14 Tahun 2025` · NPWP `10.000.000.0-258.288`  
- **Alamat:** Jalan Teluk Langsa RT. 002 RW. 016, Ciangsana, Gunung Putri, Kab. Bogor, Jawa Barat  
- **Kontak:** `0813-8529-3137` · `narateknindotama@gmail.com`

---

## 1. Gambaran Umum

**NARA AC** adalah aplikasi web operasional yang dibangun untuk **CV. Nara Teknindotama**, perusahaan jasa perawatan, cuci, perbaikan, dan pemasangan AC di area Jabodetabek.

Sebelumnya, alur operasional harian masih mengandalkan chat manual dan catatan terpisah. Akibatnya, jadwal teknisi mudah bentrok, pengingat servis berkala (setiap 60–90 hari) sering terlewat, dokumentasi pengerjaan lapangan tidak terpusat, dan verifikasi pembayaran transfer memakan waktu. NARA AC menyatukan seluruh alur tersebut dalam satu sistem yang menghubungkan pelanggan, teknisi lapangan, dan admin kantor.

### Fitur Utama yang Sudah Berjalan
- **Pemesanan Publik & Portal Pelanggan:** Form booking 4 langkah berbasis slot jam kerja (`08:00–19:00 WIB`), perhitungan durasi otomatis sesuai jumlah unit, kode tiket ringkas (`NARA-YYMMDDXXXX`), pelacakan status real-time, reschedule/cancel dengan verifikasi nomor HP, serta pengelolaan unit AC pribadi bagi Member (dengan diskon 10% khusus biaya jasa).
- **Portal Teknisi Lapangan:** Daftar Surat Perintah Kerja (SPK) harian ramah layar ponsel, pembaruan status bertahap, wajib foto sebelum dan sesudah pengerjaan, checklist 7 langkah SOP standar, pencatatan pemakaian suku cadang, serta pengajuan biaya tambahan dengan persetujuan ganda.
- **Pusat Kendali Admin (16 Modul):** Manajemen booking dan penugasan teknisi, jadwal ketersediaan, verifikasi pembayaran dan refund, adjudikasi klaim garansi (14/30/45 hari), manajemen user dan role (termasuk login staf via username), katalog layanan, stok gudang, integrasi OpenWA dengan QR pairing langsung, segmentasi pelanggan RFM, serta ekspor dataset training SSOT.
- **Faktur Digital Dua Tahap (E-Invoice):** Penerbitan *Estimasi Awal* saat booking dan *Invoice Final* pasca pengerjaan, lengkap dengan pengiriman otomatis via OpenWA.
- **AI Service v3.0 (Triple-Engine + RAG):**
  - *Engine A:* **IndoBERT-Lite Joint Intent + NER (ONNX)** dengan fallback **SVM LinearSVC v4** (5 intent utama + 15 tag BIO entitas).
  - *Engine B:* **Multi-Output Random Forest** untuk estimasi biaya dan durasi pengerjaan, dikawal *pricelist guard* berbasis katalog resmi.
  - *Engine C:* **K-Means (`k=6`)** untuk segmentasi loyalitas pelanggan RFM.
  - *Layer 2 RAG:* Pencarian katalog harga AC Splitwall (75 baris) dipadukan dengan **Google Gemini** (`gemini-flash-lite-latest`) serta fallback deterministik dan guardrail anti-halusinasi.
- **Data Science & Dasbor Analitik:** Pipeline pembersihan data bebas PII, 2 model produksi `GradientBoostingRegressor` (Estimasi Biaya Booking-Time & Predictive Maintenance siklus servis berkala), serta dasbor interaktif **Streamlit** yang dapat diakses langsung melalui `/ds/`.

---

## 2. Arsitektur Sistem

```mermaid
flowchart TD
    subgraph Clients["Frontend SPA (React 19 + Vite + Tailwind CSS 4)"]
        Public["Landing, Booking, Cek Status, Chatbot"]
        Customer["Portal Pelanggan (/customer)"]
        Tech["Portal Teknisi (/technician)"]
        Admin["Portal Admin 16 Modul (/admin)"]
    end

    subgraph Proxy["Nginx Reverse Proxy + TLS/SSL (narateknindotama.com)"]
        Nginx["Nginx (:80 / :443)"]
    end

    subgraph Backend["Backend Core (Node.js 18+ / Express 4.19 — :4000)"]
        API["REST API /api/v1 & Swagger /api/docs"]
        Services["Booking, Workflow, Payment, Warranty, Segmentation, Reminder Cron"]
    end

    subgraph Data["Penyimpanan"]
        PG[("PostgreSQL 14+\n24 Migrasi SQL")]
        Uploads[("File Storage\nbackend/uploads/")]
        Redis[("Redis Opsional\nSessionStore AI")]
    end

    subgraph AI_DS["AI Service & Data Science"]
        FastAPI["AI Service FastAPI v3.0 (:8000)\nIndoBERT ONNX + SVM + RF + KMeans + RAG"]
        Streamlit["Dasbor Streamlit (:8501 -> /ds/)"]
    end

    subgraph External["Integrasi Eksternal"]
        OpenWA["WhatsApp Gateway (OpenWA / Mock)"]
        Gemini["Google Gemini API (gemini-flash-lite-latest)"]
    end

    Clients --> Nginx
    Nginx -->|/api/| API
    Nginx -->|/ds/| Streamlit
    API --> Services
    Services --> PG
    Services --> Uploads
    Services -->|X-AI-API-Key| FastAPI
    FastAPI --> Redis
    FastAPI --> Gemini
    Services --> OpenWA
```

---

## 3. Tumpukan Teknologi

| Lapisan | Teknologi | Peran Utama |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 8, Tailwind CSS 4, Recharts, Framer Motion | Antarmuka responsif untuk publik, member, teknisi, dan admin |
| **Backend** | Node.js 18+, Express 4.19, Joi, Helmet, BcryptJS, Node-Cron | REST API `/api/v1`, validasi bisnis, keamanan, dan penjadwal harian |
| **Database** | PostgreSQL 14+ (`pg`) | Penyimpanan relasional ACID dengan 24 migrasi berurutan |
| **AI Service** | Python, FastAPI, ONNX Runtime, Scikit-Learn, Google Gemini | Chatbot multi-turn, NER, estimasi biaya/durasi, segmentasi RFM, RAG |
| **Data Science** | Python, Pandas, Scikit-Learn, Joblib, Plotly, Streamlit | EDA, model estimasi biaya & predictive maintenance, dasbor `/ds/` |
| **Integrasi & Infra** | OpenWA, Docker Compose, Nginx SSL, PM2 | Pengiriman WhatsApp/E-Invoice live, containerization, dan reverse proxy |

---

## 4. Struktur Direktori

```text
Nara-AC.Dev/
├── frontend/                  # Aplikasi web React 19 + Vite + Nginx config
├── backend/                   # REST API Express, 24 migrasi PostgreSQL, & test suite
│   ├── migrations/            # 001_init.sql s.d. 024_add_username_to_users.sql
│   ├── src/                   # Routes, services, middleware, db seeders
│   └── tests/                 # Suite pengujian unit, integrasi, keamanan, & E2E
├── ai-service/                # Layanan FastAPI v3.0 (IndoBERT ONNX, SVM, RF, KMeans, RAG)
│   ├── models/                # Artefak model produksi (.onnx, .pkl, metadata JSON)
│   ├── data/                  # Katalog harga Splitwall terverifikasi (75 baris)
│   ├── training/              # Notebook pelatihan & dataset chat/estimator
│   └── docs/                  # Laporan Deep QA & aset visual AI
├── data-science/              # Pipeline EDA, pemodelan, & dasbor Streamlit
│   ├── data/                  # Dataset bersih & DATA_DICTIONARY.md
│   ├── dashboard/             # Aplikasi Streamlit (app.py)
│   ├── models/                # Model produksi (.joblib) & laporan evaluasi JSON
│   ├── notebooks/             # Notebook analisis & pemodelan lengkap
│   └── src/                   # Skrip generator, cleaning, & training
├── docs/                      # Dokumentasi teknis terstruktur (01 s.d. 17)
├── reports/                   # Laporan evaluasi pemodelan, SHAP, & UMAP
├── docker-compose.yml         # Orkestrasi penuh container produksi
├── deploy.sh                  # Skrip otomasi deployment server
├── ecosystem.config.js        # Konfigurasi PM2 (alternatif non-Docker)
├── .env.production.example    # Contoh konfigurasi environment produksi
└── README.md                  # Dokumentasi utama repositori (berkas ini)
```

---

## 5. Cara Menjalankan di Lokal

### Prasyarat
- Node.js `>= 18.18`, npm `>= 9`
- PostgreSQL `>= 14`
- Python `3.9+` (untuk `ai-service` dan `data-science`)
- Opsional: Docker & Docker Compose untuk menjalankan semua layanan sekaligus

### Opsi A — Menjalankan Semua Layanan dengan Docker Compose
```bash
cp .env.production.example .env
# Sesuaikan DB_PASSWORD, JWT_SECRET, AI_API_KEY, DEMO_PASSWORD, dan GEMINI_API_KEY
docker compose up -d --build
```

### Opsi B — Menjalankan Secara Manual (Pengembangan Lokal)
1. **Siapkan database PostgreSQL & Backend:**
   ```bash
   psql -U postgres -c "CREATE DATABASE nara_ac;"
   cp backend/.env.example backend/.env
   cd backend && npm install
   npm run migrate      # Menjalankan migrasi 001 s.d. 024
   npm run seed         # Mengisi katalog layanan & akun awal (atau npm run seed:ds untuk 1.350 transaksi DS)
   npm run dev          # Jalan di http://localhost:4000 (Swagger: /api/docs)
   ```
2. **Jalankan Frontend:**
   ```bash
   cd frontend && npm install
   npm run dev          # Jalan di http://localhost:5173
   ```
3. **Jalankan AI Service:**
   ```bash
   cd ai-service
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```
4. **Jalankan Dasbor Data Science (Streamlit):**
   ```bash
   cd data-science
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   streamlit run dashboard/app.py --server.port 8501
   ```

> **Catatan Akun Pengembangan:** Akun staf hasil seed (`admin@nara-ac.local`, `budi@nara-ac.local`, `agus@nara-ac.local`) menggunakan kata sandi yang diatur pada variabel `DEMO_PASSWORD` di `backend/.env`. Jangan pernah menyimpan kredensial produksi di repositori.

---

## 6. Pengujian & Verifikasi

```bash
# Frontend (Vitest)
cd frontend && npm test -- --run && npm run build

# Backend (Unit, Integrasi, Keamanan, & E2E)
cd backend && npm test
node --test backend/tests/e2e_journey.test.js

# AI Service (Kontrak API, Smoke Test, & Rubric Guardrail)
python3 -m unittest ai-service/tests/test_api_contract.py -v
python3 -m unittest ai-service/test_ai_rubric.py -v
python3 ai-service/test_service.py

# Data Science Pipeline
python3 -m unittest discover -s data-science -p "test_*.py" -v
```

---

## 7. Indeks Dokumentasi Lengkap

Seluruh dokumentasi teknis, analisis, arsitektur, pengujian, hingga panduan pengguna tersedia di folder `docs/` dan `reports/`:

| No | Dokumen | Ringkasan Isi |
| :---: | :--- | :--- |
| 01 | [Pendahuluan & Gambaran Umum](docs/01-PENDAHULUAN.md) | Latar belakang masalah UMKM, tujuan, ruang lingkup, dan ringkasan solusi |
| 02 | [Analisis Kebutuhan (FR & NFR)](docs/02-ANALISIS-KEBUTUHAN.md) | Daftar kebutuhan fungsional dan non-fungsional yang terverifikasi |
| 03 | [Spesifikasi Aturan Bisnis (`BR-01`–`BR-47`)](docs/03-ATURAN-BISNIS.md) | Aturan diskon member, slot operasional, garansi, pembayaran, dan AI |
| 04 | [Arsitektur Sistem & Topologi](docs/04-ARSITEKTUR-SISTEM.md) | Arsitektur multi-tier, komunikasi antar-layanan, dan diagram topologi |
| 05 | [Analisis Aktor & Use Case](docs/05-USE-CASE.md) | Pemetaan peran (Public, Member, Teknisi, Admin) dan skenario interaksi |
| 06 | [Pemodelan Alur Bisnis](docs/06-ALUR-BISNIS.md) | Mesin status booking, pembayaran, klaim garansi, dan otomasi pengingat |
| 07 | [Desain Basis Data](docs/07-DESAIN-DATABASE.md) | Skema relasional PostgreSQL, 24 migrasi SQL, relasi entitas, dan indeks |
| 08 | [Referensi API Backend](docs/08-REFERENSI-API.md) | Daftar endpoint REST `/api/v1`, level autentikasi, dan format respons |
| 09 | [Dokumentasi Frontend](docs/09-DOKUMENTASI-FRONTEND.md) | Struktur halaman React, komponen bersama, state, dan responsivitas |
| 10 | [Dokumentasi Backend](docs/10-DOKUMENTASI-BACKEND.md) | Middleware, transaksi ACID, unggah file aman, dan penanganan galat |
| 11 | [Dokumentasi AI & Data Science](docs/11-DOKUMENTASI-AI-DATA-SCIENCE.md) | Arsitektur Triple-Engine AI v3.0, RAG Gemini, dan pemodelan Data Science |
| 12 | [Keamanan & Privasi](docs/12-KEAMANAN-DAN-PRIVASI.md) | JWT, RBAC, CSRF, rate limit, validasi unggahan, dan proteksi PII |
| 13 | [Pengujian & Kualitas](docs/13-PENGUJIAN-DAN-KUALITAS.md) | Strategi QA, hasil eksekusi test suite, dan rekap remediasi defek |
| 14 | [Instalasi, Konfigurasi, & Deployment](docs/14-INSTALASI-KONFIGURASI-DEPLOYMENT.md) | Panduan lokal, variabel lingkungan, Docker Compose, Nginx SSL, & PM2 |
| 15 | [Panduan Pengguna](docs/15-PANDUAN-PENGGUNA.md) | Petunjuk operasional langkah demi langkah bagi Pelanggan, Teknisi, & Admin |
| 16 | [Daftar Istilah](docs/16-DAFTAR-ISTILAH.md) | Glosarium istilah bisnis HVAC dan istilah teknis dalam proyek |
| 17 | [Desain & Kontrak API AI Service v3.0](docs/17-DESAIN-API.md) | Spesifikasi kontrak integrasi Backend–AI Service (`/chat`, `/estimate`, `/segment`) |
| — | [Laporan Evaluasi Pemodelan, SHAP, & UMAP](reports/modelling_evaluation_report.md) | Komparasi model Engine B & C, interpretasi SHAP, dan visualisasi klaster |
| — | [Laporan Deep QA AI Service](ai-service/docs/QA_AI_SERVICE_REPORT.md) | Audit 7 pilar, 14 uji OOS/adversarial, dan verifikasi perbaikan `AI-BUG-01..13` |

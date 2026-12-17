# 04. ARSITEKTUR SISTEM & TOPOLOGI KOMPONEN

**Kode Proyek:** `A26-CS054`  
**Perusahaan:** **CV. Nara Teknindotama**  

---

## 1. Pendekatan Arsitektur Multi-Tier
Sistem NARA AC dirancang menggunakan arsitektur berlapis (*layered multi-tier architecture*) dengan pemisahan tanggung jawab (*separation of concerns*) yang jelas antara presentasi antarmuka klien, logika bisnis dan orkestrasi backend, penyimpanan data terkelola, serta pemrosesan kecerdasan buatan (*AI/ML*) dan analitika data.

```mermaid
flowchart TD
    subgraph ClientTier["1. Lapisan Klien (Frontend)"]
        SPA["React 19 SPA (Vite 8)"]
        TailwindCSS["Tailwind CSS 4.3"]
        FramerAnim["Framer Motion 14.1"]
    end

    subgraph GatewayTier["2. Lapisan Keamanan & API Gateway"]
        NginxProxy["Nginx Reverse Proxy / Vite Dev Proxy"]
        SecurityHeaders["Helmet CSP & XSS Protection"]
        RateLimiting["Express Rate Limit (200 req/min)"]
        DoubleCSRF["Double-Submit Cookie CSRF"]
    end

    subgraph ServiceTier["3. Lapisan Layanan Domain (Backend)"]
        ExpressRouter["Express 4.19 Router (/api/v1)"]
        AuthService["Auth & Session Manager (JWT)"]
        BookingService["Booking & Slot Engine"]
        WorkflowService["Work Order & Report Engine"]
        PaymentService["Invoice & Payment Engine"]
        WarrantyService["Warranty Claims Engine"]
        ReminderService["Node-Cron Scheduler (07:00 WIB)"]
    end

    subgraph DataTier["4. Lapisan Basis Data Relasional"]
        PGPool["pg.Pool Connection Pool (Max 20)"]
        PostgresDB[("PostgreSQL 14+<br/>34 Tabel Relasional<br/>21 File Migrasi")]
        LocalMedia[("Penyimpanan File Lokal<br/>backend/uploads/")]
    end

    subgraph MLTier["5. Lapisan AI & Data Science"]
        FastAPINLP["FastAPI NLP Microservice (:8000)<br/>20 Intent Classifier & Slot Extraction"]
        StreamlitDash["Streamlit Analytics Dashboard (:8501)"]
        DataPipeline["Ingestion Pipeline (data-science/)"]
    end

    SPA -->|"HTTP REST"| NginxProxy
    NginxProxy --> SecurityHeaders
    SecurityHeaders --> RateLimiting
    RateLimiting --> DoubleCSRF
    DoubleCSRF --> ExpressRouter
    ExpressRouter --> AuthService
    ExpressRouter --> BookingService
    ExpressRouter --> WorkflowService
    ExpressRouter --> PaymentService
    ExpressRouter --> WarrantyService
    ExpressRouter --> ReminderService

    BookingService --> PGPool --> PostgresDB
    WorkflowService --> PGPool --> PostgresDB
    PaymentService --> PGPool --> PostgresDB
    WarrantyService --> PGPool --> PostgresDB
    ReminderService --> PGPool --> PostgresDB
    WorkflowService --> LocalMedia
    PaymentService --> LocalMedia

    ExpressRouter -->|HTTP JSON Internal| FastAPINLP
    StreamlitDash -->|Read-Only Query| PostgresDB
    DataPipeline --> PostgresDB
```

---

## 2. Batas Tanggung Jawab Komponen (*Component Boundaries*)

### 2.1 Frontend Client (React 19 + Vite 8)
- **Tanggung Jawab:** Menyajikan antarmuka pengguna responsif, memproses input form, melakukan validasi awal (*client-side validation*), menampilkan indikator loading (*PageLoader*), menangani galat jaringan secara anggun (*ErrorBoundary*), dan mengelola navigasi riwayat kontekstual (*useContextualBack*).
- **Isolasi Keamanan:** Klien tidak menyimpan rahasia bisnis (seperti secret JWT atau rumus perhitungan harga tersembunyi). Seluruh nilai yang ditampilkan berasal dari respons API yang telah diverifikasi otoritatif oleh server.

### 2.2 Backend Gateway & API (Node.js 18+ & Express 4.19)
- **Tanggung Jawab:** Menerima permintaan HTTP dari klien, menjalankan penyaringan keamanan (CORS, Helmet, Rate Limiter, CSRF token ganda), memvalidasi skema payload JSON melalui Joi, mengeksekusi logika transaksi perbankan dan reservasi dalam blok transaksi PostgreSQL ACID, dan menerbitkan token otentikasi JWT yang ditandatangani secara kriptografis.
- **Port Layanan:** Berjalan pada port internal **`4000`** (dengan proxy Vite dev `/api` mengarah ke `http://localhost:4000`).

### 2.3 Basis Data Relasional (PostgreSQL 14+)
- **Tanggung Jawab:** Menyimpan data terstruktur secara persisten melingkupi 34 tabel relasional. Menegakkan integritas referensial (foreign keys, check constraints, unique constraints, dan cascading rules) serta memastikan isolasi data multi-pengguna.

### 2.4 Sub-sistem AI Service (Python FastAPI v3.0)
- **Tanggung Jawab:** Menjalankan arsitektur tiga mesin: Engine A (**IndoBERT-Lite Joint Intent + NER ONNX** dengan fallback **SVM LinearSVC v4** untuk 5 intent utama dan 15 tag BIO), Engine B (**Multi-Output Random Forest** untuk estimasi biaya dan durasi dengan *pricelist guard*), dan Engine C (**K-Means k=6** untuk segmentasi pelanggan RFM), ditambah Layer 2 RAG katalog harga Splitwall + Google Gemini. Mendukung penyimpanan sesi opsional via Redis dan autentikasi `X-AI-API-Key`.
- **Port Layanan:** Berjalan pada port internal **`8000`**.

### 2.5 Sub-sistem Data Science & Dasbor (Streamlit & Scikit-Learn)
- **Tanggung Jawab:** Menjalankan pipeline pembersihan data bebas PII pada 1.350 transaksi sintetis terlabel, melatih dua model `GradientBoostingRegressor` (estimasi biaya pra-servis dan predictive maintenance siklus servis berkala), serta menyajikan dasbor analitik interaktif (`data-science/dashboard/app.py`) pada port **`8501`** yang diproksi Nginx melalui `/ds/`.

---

## 3. Topologi Jaringan & Komunikasi Antar-Komponen
1. **Komunikasi Frontend ke Backend:** Protokol HTTP/1.1 atau HTTP/2 terenkripsi SSL/TLS (HTTPS) menggunakan format pertukaran data JSON standar RESTful.
2. **Komunikasi Backend ke Database:** Protokol TCP/IP native PostgreSQL melalui connection pool `pg.Pool` dengan manajemen koneksi efisien (maksimum 20 pool client).
3. **Komunikasi Backend ke AI Service:** Protokol HTTP internal antarservis (*service-to-service*) pada localhost port 8000 dengan batas waktu *timeout* aman (6000 ms).
4. **Komunikasi Eksternal WhatsApp:** Protokol HTTP/HTTPS keluar menuju gateway **OpenWA** (termasuk live QR pairing dari Admin WhatsApp CS dan pengiriman E-Invoice/konfirmasi booking) dengan fallback mode `mock` untuk pengembangan lokal.

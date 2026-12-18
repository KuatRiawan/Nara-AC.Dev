# 17. Desain API & Kontrak Antarmuka (API Design Specification)

**Kode Proyek:** `A26-CS054` — Sistem Pengelolaan Jadwal dan Pengingat Service AC
**Status Dokumen:** Terimplementasi (v3.0 — tersinkron dengan `ai-service/openapi.yaml` & `backend/openapi.yaml`)
**Cakupan:** AI Service (FastAPI) + Integrasi Backend↔AI + Backend REST `/api/v1`

> Seluruh kontrak inti pada dokumen ini telah diimplementasikan pada cabang `main` (termasuk `/chat`, `/chat/reset`, `/estimate`, `/segment`, `/predict-cost`, `/predict-maintenance`, autentikasi `X-AI-API-Key`, dan optional Redis `SessionStore`). Penanda ✅/🔷/⚠️ di bawah dipertahankan sebagai catatan historis fase perancangan.

---

## 1. Tujuan & Prinsip

### 1.1 Tujuan

1. Menetapkan **satu kontrak tunggal** untuk tiga batas sistem yang saat ini tidak konsisten:
   - AI Service (FastAPI, port `8000`)
   - Integrasi Backend → AI Service (`aiClient.js`)
   - Backend REST publik (`/api/v1`, port `4000`)
2. Menutup **celah kontrak** yang sudah dipanggil klien tetapi belum ada di server (`/rag/index`, `/rag/answer`).
3. Menyeragamkan bentuk respons sukses, respons galat, paginasi, dan semantik retry.
4. Menjadi acuan implementasi bertahap tanpa memutus konsumen yang sudah berjalan (frontend React, dashboard Streamlit, WhatsApp gateway).

### 1.2 Prinsip Desain

| Prinsip | Penerapan dalam desain ini |
|---|---|
| **Contract-first** | Setiap endpoint wajib punya skema request & response bertipe sebelum implementasi. `openapi.yaml` menjadi sumber kebenaran, bukan pelengkap. |
| **Hyrum's Law** | Setiap perilaku yang dapat diamati (teks pesan galat, urutan, `latency_ms`, nama field) dianggap kontrak. Karena itu field baru **selalu aditif & opsional**. |
| **One-Version Rule** | Tidak membuat `/v2`. Perubahan dilakukan dengan penambahan field opsional + masa deprekasi, bukan percabangan versi. |
| **Consistent error semantics** | Satu bentuk galat untuk seluruh permukaan: `{ error: { code, message, detail? } }`. |
| **Validate at boundaries** | Validasi hanya di tepi sistem (route handler, Pydantic model, parser respons pihak ketiga). Kode internal saling percaya. |
| **Prefer addition over modification** | Tidak ada penghapusan/perubahan tipe field yang sudah dipublikasikan. |
| **Predictable naming** | REST: kata benda plural, tanpa kata kerja. JSON: `camelCase` untuk backend, `snake_case` untuk AI Service (dipertahankan karena sudah dipakai). Enum: `UPPER_SNAKE`. |
| **Idempotency by intent** | Endpoint yang mengubah state menerima `Idempotency-Key`; endpoint inferensi murni dinyatakan aman untuk diulang. |

---

## 2. Peta Arsitektur Kontrak

```mermaid
graph LR
    subgraph Klien
        FE["Frontend React 19<br/>:5173"]
        WA["WhatsApp Gateway"]
        DS["Dashboard Streamlit<br/>data-science"]
    end

    subgraph "Backend Express :4000"
        MW["Middleware<br/>helmet · CORS · rate-limit<br/>CSRF · requestLogger"]
        V1["Router /api/v1"]
        SVC["Service Layer<br/>bookingService · chatService<br/>analytics · payment"]
        AIC["aiClient.js<br/>timeout + error mapping"]
    end

    subgraph "AI Service FastAPI :8000"
        EA["Engine A<br/>IndoBERT Joint ONNX<br/>+ SVM rescue"]
        EB["Engine B<br/>Random Forest Estimator"]
        EC["Engine C<br/>K-Means RFM"]
        RAG["Layer 2 RAG<br/>Gemini + Pricelist CSV"]
        SM["Session Manager<br/>in-memory TTL 30m"]
    end

    PG[("PostgreSQL<br/>:5433")]

    FE -->|"HTTPS + cookie nara_token<br/>+ X-CSRF-Token"| MW
    WA -->|"webhook"| MW
    DS -->|"baca read-only"| PG
    MW --> V1 --> SVC
    SVC --> PG
    SVC --> AIC
    AIC -->|"X-AI-API-Key"| EA
    AIC --> EB
    AIC --> EC
    AIC --> RAG
    EA --> SM
```

**Batas kepercayaan (trust boundary):**

| Batas | Arah | Perlakuan |
|---|---|---|
| Browser → Backend | masuk | Tidak dipercaya. Validasi Joi + CSRF + rate limit. |
| Backend → AI Service | keluar | Dipercaya sebagian. Respons **tetap divalidasi bentuknya** sebelum dipakai. |
| AI Service → Gemini API | keluar | Tidak dipercaya. Respons di-parse defensif, kegagalan → `warning` bukan crash. |
| WhatsApp Gateway → Backend | masuk | Tidak dipercaya. Verifikasi signature + rate limit. |

---

## 3. Konvensi Umum

### 3.1 Versioning

| Permukaan | Strategi | Catatan |
|---|---|---|
| Backend REST | Prefix path `/api/v1` ✅ | Tidak ada `/v2`. Perubahan breaking dilarang; gunakan field baru opsional. |
| AI Service | **Tanpa** prefix versi di path; versi di body (`model_version`) dan `/health.version` ✅ | AI Service adalah komponen internal, bukan API publik. |
| Skema DB | Migrasi SQL berurutan di `backend/migrations` ✅ | Tidak terkait langsung dengan versi API. |

**Aturan deprekasi (🔷 usulan):** field yang akan dihapus wajib melewati 2 rilis: (1) ditandai `deprecated: true` + `x-sunset` di `openapi.yaml` dan tetap dikirim; (2) baru dihapus setelah tidak ada konsumen pada log akses selama 30 hari.

### 3.2 Penamaan

| Entitas | Konvensi | Contoh |
|---|---|---|
| Path REST | plural noun, `kebab-case` | `/api/v1/bookings`, `/api/v1/ac-units` |
| Query param | `camelCase` | `?page=1&limit=20&sortBy=createdAt` |
| Field JSON backend | `camelCase` | `kodeBooking`, `jadwalMulai` |
| Field JSON AI Service | `snake_case` ✅ (dipertahankan) | `session_id`, `latency_ms` |
| Field JSON legacy backend | `snake_case` ⚠️ | `kode_booking`, `jadwal_mulai` — **tidak diubah** (Hyrum's Law), hanya didokumentasikan |
| Enum | `UPPER_SNAKE` | `IN_PROGRESS`, `SERVICE_UNAVAILABLE` |
| Boolean | prefiks `is`/`has`/`can` | `isRead`, `hasPreviousSession` |

> ⚠️ **Temuan:** backend saat ini **mencampur** `camelCase` dan `snake_case` dalam satu respons (contoh `bookingService.listBookings` mengembalikan `kode_booking` sekaligus `kodeBooking`). Desain ini **tidak menyeragamkan** keduanya karena akan memutus frontend; yang dilakukan adalah mendokumentasikan keduanya dan melarang penambahan field `snake_case` baru di backend.

### 3.3 Bentuk Respons Sukses

**Backend REST** — dua bentuk yang diizinkan:

```jsonc
// 1. Objek tunggal (tanpa pembungkus) — untuk GET detail, POST, PATCH
{ "id": 12, "kodeBooking": "NRA-2025-0012", "status": "scheduled" }

// 2. Koleksi berhalaman — WAJIB memakai pembungkus data+meta
{
  "data": [ { "id": 12 }, { "id": 13 } ],
  "meta": { "total": 142, "page": 1, "limit": 20 }
}
```

🔷 **Usulan tambahan (aditif, tidak breaking):** sertakan `meta.hasMore` agar klien tidak perlu menghitung `page * limit < total`.

**AI Service** — dibungkus `status`:

```jsonc
{ "status": "success", "intent": "tanya_harga", "confidence": 0.9312 }
```

> ⚠️ **Temuan:** `POST /estimate` dan `POST /segment` **tidak** mengembalikan `status`, sedangkan `/predict-intent` dan `/chat` mengembalikan. Ini pelanggaran prinsip *consistent shape*. 🔷 **Usulan:** tambahkan `status: "success"` ke keduanya (aditif, aman).

### 3.4 Bentuk Respons Galat

**Satu bentuk, dipakai di seluruh permukaan** ✅ (sudah berjalan di backend):

```jsonc
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Data yang dikirim tidak valid. Periksa kembali isian Anda.",
    "detail": { "email": "email harus berupa email yang valid." }
  }
}
```

| HTTP | `code` | Kapan |
|---|---|---|
| 400 | `BAD_REQUEST` | Permintaan tidak valid secara sintaks |
| 400 | `VALIDATION_ERROR` | Gagal validasi skema (Joi / Pydantic) |
| 401 | `UNAUTHORIZED` | Belum login / token kedaluwarsa |
| 403 | `FORBIDDEN` | Terautentikasi tapi tidak berwenang |
| 403 | `CSRF_INVALID` / `CSRF_MISSING` | Token CSRF tidak cocok |
| 404 | `NOT_FOUND` | Resource tidak ada |
| 409 | `CONFLICT` | Duplikat / versi tidak cocok |
| 422 | `BUSINESS_RULE_VIOLATION` | Melanggar aturan bisnis (`BR-xx`) |
| 429 | `RATE_LIMITED` | Melebihi kuota |
| 503 | `SERVICE_UNAVAILABLE` | Dependensi (DB / AI) tidak tersedia |
| 500 | `INTERNAL_ERROR` | Kesalahan tak terduga — **jangan pernah bocorkan stack trace** |

**Aturan:** `message` berbahasa Indonesia dan aman ditampilkan ke pengguna akhir. Detail teknis **hanya** boleh masuk `detail`.

> ⚠️ **Temuan kritis:** `docs/08-REFERENSI-API.md` mendokumentasikan bentuk **berbeda** (`{status:"success", data, message}` / `{status:"fail", error, code}`) yang **tidak pernah** dihasilkan kode. Dokumen itu harus direvisi agar menunjuk ke dokumen ini.

### 3.5 Paginasi

**Request:**

| Param | Tipe | Default | Maks | Keterangan |
|---|---|---|---|---|
| `page` | integer ≥ 1 | `1` | — | Halaman (1-based) |
| `limit` | integer | `20` | `100` | 🔷 Turunkan dari `1000` → `100` untuk mencegah DoS |
| `sortBy` | string | per-endpoint | — | Field yang diizinkan per-endpoint (whitelist) |
| `sortOrder` | `asc` \| `desc` | `desc` | — | |

**Response:** `{ data: [...], meta: { total, page, limit, hasMore } }`

> ⚠️ **Temuan:** `sanitizeLimitOffset()` mengizinkan `limit` sampai **1000**, sementara skema Joi `paging` membatasi **100**. Dua sumber kebenaran yang berbeda. 🔷 **Usulan:** satu konstanta `MAX_PAGE_LIMIT = 100` di `config.js`, dipakai keduanya.

### 3.6 Idempotensi

| Kategori endpoint | Contoh | Aman diulang? | Mekanisme |
|---|---|---|---|
| **Baca murni** | `GET /bookings`, `GET /health` | ✅ Ya | — |
| **Inferensi murni** | `POST /predict-intent`, `POST /estimate`, `POST /segment` | ✅ Ya (tanpa efek samping) | — |
| **Bermutasi, idempoten alami** | `PATCH /bookings/:id/status`, `PUT /settings` | ✅ Ya | State akhir sama |
| **Bermutasi, tidak idempoten** | `POST /bookings`, `POST /payments/bookings/:id/refund`, `POST /whatsapp/message` | ❌ Tidak | 🔷 **Wajib** `Idempotency-Key` |
| **Sesi percakapan** | `POST /chat` | ⚠️ Tidak (mengubah slot) | `session_id` + `reset_session` |

🔷 **Desain `Idempotency-Key` (usulan, belum ada):**

```http
POST /api/v1/bookings
Idempotency-Key: 8f14e45f-ea6b-4c1e-9c1a-2b3d4e5f6a7b
Content-Type: application/json
```

Aturan implementasi:

1. **Kunci berasal dari klien**, dibuat sekali per *intent* dan dipakai ulang saat retry. **Dilarang** menurunkan kunci dari `Date.now()` atau `randomUUID()` di lapisan yang melakukan retry.
2. **Klaim atomik** lewat `UNIQUE` constraint pada tabel `idempotency_keys(key, request_hash, state, response, created_at)`. Pola `SELECT` lalu `INSERT` adalah *race*, bukan penjagaan.
3. **Payload berbeda dengan kunci sama** → `422 BUSINESS_RULE_VIOLATION` dengan `detail.reason = "idempotency_key_reused"`. Jangan diam-diam mengembalikan respons lama.
4. **Duplikat saat masih berjalan** → `409 CONFLICT` (`detail.reason = "in_progress"`). Pilihan sadar, bukan efek samping.
5. **Retensi kunci** minimal **7 hari** (lebih lama dari jendela retry gateway WhatsApp dan DLQ).
6. Tiga hasil, bukan dua: **sukses**, **gagal**, **tidak diketahui**. Baris `state='in_progress'` dicatat **sebelum** efek samping dipanggil, sehingga crash meninggalkan jejak yang bisa direkonsiliasi.

### 3.7 Autentikasi & Otorisasi

| Permukaan | Mekanisme | Status |
|---|---|---|
| Backend REST | Cookie `nara_token` (`HttpOnly`, `SameSite`) + header `X-CSRF-Token` untuk metode mutasi | ✅ Berjalan |
| Backend REST (alternatif) | `Authorization: Bearer <jwt>` | ✅ Didukung |
| AI Service | Header `X-AI-API-Key` dari `config.aiApiKey` | ⚠️ **Dikirim klien, tidak diverifikasi server** |
| WhatsApp webhook | Signature gateway | ✅ Berjalan |

> ⚠️ **Temuan keamanan:** `aiClient.js` mengirim `X-AI-API-Key`, tetapi `ai-service/main.py` **tidak memiliki dependency yang memeriksa header tersebut**. Artinya AI Service terbuka bagi siapa pun yang bisa menjangkau port `8000`. 🔷 **Usulan:** tambahkan `Depends(verify_api_key)` pada seluruh route kecuali `/health`, dengan perbandingan `hmac.compare_digest`, dan **wajib** di `APP_ENV=production`.

**Matriks otorisasi (backend):**

| Peran | Cakupan |
|---|---|
| `customer` | `/customer/*`, `/bookings/*` miliknya, `/claims/my-claims` |
| `technician` | `/technician/*` untuk job yang ditugaskan |
| `admin` | `/admin/*`, `/master/*`, `/ops/*`, `/payments/*` |
| publik | `/bookings/public/*`, `/auth/login`, `/auth/register`, `/health` |

### 3.8 Rate Limiting

| Cakupan | Batas | Kunci | Status |
|---|---|---|---|
| Global `/api/v1` | 200 / menit | IP | ✅ |
| `POST /auth/login` | 10 / 15 menit (prod) | IP | ✅ |
| `POST /ops/ai/*` | 30 / menit (`AI_RATE_LIMIT`) | IP | ✅ |
| 🔷 `POST /chat` (AI Service) | 60 / menit | `session_id` | Usulan |

Respons `429` **wajib** menyertakan header `Retry-After` dan `RateLimit-Reset`.

---

## 4. Kontrak AI Service (FastAPI `:8000`)

**Base URL:** `http://localhost:8000` (dev) · `AI_SERVICE_URL` (env)
**Content-Type:** `application/json`
**Autentikasi:** 🔷 `X-AI-API-Key` (wajib di production)

### 4.1 `GET /health` ✅

Pemeriksaan kesiapan seluruh engine. **Tidak** memerlukan autentikasi.

**Response `200`:**

```jsonc
{
  "status": "ok",
  "version": "3.0.0",
  "engine_a_active": "indobert_joint_onnx",
  "engine_a_indobert_ready": true,
  "engine_a_svm_fallback_ready": true,
  "engine_b_ready": true,
  "engine_c_ready": true,
  "rag_pricelist_rows": 75,
  "sklearn_version": "1.9.1"
}
```

| Field | Tipe | Semantik |
|---|---|---|
| `status` | `"ok"` \| `"degraded"` | 🔷 `degraded` bila salah satu engine inti `false` |
| `engine_a_active` | string | `indobert_joint_onnx` \| `svm_v4` \| `none` |
| `rag_pricelist_rows` | integer | 0 berarti RAG tidak siap |

> 🔷 **Usulan:** kembalikan `503` saat `status = "degraded"` agar load balancer tidak mengirim trafik. Saat ini selalu `200`.

### 4.2 `POST /predict-intent` ✅

Klasifikasi intent + ekstraksi entitas. **Idempoten** (tanpa state).

**Request:**

```jsonc
{ "text": "berapa biaya cuci AC 1 pk" }
```

| Field | Tipe | Wajib | Batas |
|---|---|---|---|
| `text` | string | ✅ | `min_length=1` |

**Response `200`:**

```jsonc
{
  "status": "success",
  "intent": "tanya_harga",
  "confidence": 0.9312,
  "entities": { "tipe_ac": "Split Standard", "kapasitas_pk": 1.0 },
  "fallback": false,
  "model_version": "3.0.0",
  "engine": "indobert_joint_onnx"
}
```

**Catatan desain:** `fallback: true` berarti confidence di bawah ambang **0.55** (SVM) atau **0.65** (IndoBERT rescue). Konsumen **wajib** memeriksa `fallback` sebelum memercayai `intent`.

### 4.3 `POST /chat` ✅

Endpoint percakapan utama: Engine A → slot filling → Engine B (estimasi) → RAG (balasan natural).

**Request:**

```jsonc
{
  "session_id": "cust-42",
  "message": "AC saya kurang dingin, berapa biayanya?",
  "reset_session": false,
  "order_context": { "kode_booking": "NRA-2025-0012", "status": "in_progress" }
}
```

| Field | Tipe | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `session_id` | string | ❌ | `"default-session"` | Kunci memori slot |
| `message` | string \| null | ⚠️ | `null` | Salah satu dari `message`/`text` wajib terisi |
| `text` | string \| null | ⚠️ | `null` | Alias legacy dari backend Express |
| `reset_session` | boolean | ❌ | `false` | Reset slot sebelum memproses |
| `order_context` | object \| null | ❌ | `null` | Data order real-time untuk intent `tanya_status` |

**Response `200`:**

```jsonc
{
  "status": "success",
  "session_id": "cust-42",
  "engine_a_used": "indobert_joint_onnx",
  "intent": "tanya_harga",
  "raw_intent": "tanya_harga",
  "confidence": 0.9312,
  "latency_ms": 84,
  "entities_extracted": { "kapasitas_pk": 1.0 },
  "collected_slots": { "tipe_ac": "Split Standard", "kapasitas_pk": 1.0 },
  "missing_slots": ["usia_ac_tahun"],
  "estimation": null,
  "order_info": null,
  "reply": "Untuk AC 1 PK, biaya cuci rutin mulai dari Rp 75.000...",
  "ui_action": "OPEN_BOOKING_FORM",
  "next_action": "open_booking",
  "prefill_data": { "tipe_ac": "Split Standard" },
  "rag_generator": "gemini",
  "fallback": false
}
```

| Field | Tipe | Semantik |
|---|---|---|
| `intent` | string | Intent **aktif** setelah penggabungan slot |
| `raw_intent` | string | Intent murni dari Engine A (sebelum koreksi konteks) |
| `missing_slots` | string[] | Slot yang masih dibutuhkan; kosong = siap eksekusi |
| `estimation` | object \| null | Diisi hanya bila Engine B berhasil |
| `ui_action` | `OPEN_BOOKING_FORM` \| `SHOW_ORDER_STATUS` \| `OPEN_WARRANTY_FORM` \| `null` | Aksi UI yang harus dipicu |
| `next_action` | `open_booking` \| `open_status` \| `open_complaint` \| `null` | Bentuk `snake_case` dari `ui_action` |
| `rag_generator` | `gemini` \| `template` \| `fallback` | Sumber balasan |

**Galat:**

| HTTP | Kondisi | Body |
|---|---|---|
| `400` | `message` dan `text` kosong | `{ "detail": "Pesan (message atau text) tidak boleh kosong." }` |
| `422` | Tipe field salah | `{ "detail": [ { "loc": [...], "msg": "..." } ] }` |

> ⚠️ **Temuan:** `/chat` mengembalikan `400` dengan `{detail: "<string>"}`, sedangkan validasi Pydantic mengembalikan `422` dengan `{detail: [<objek>]}`. **Dua bentuk berbeda untuk galat yang sama jenisnya.** 🔷 **Usulan:** bungkus dengan exception handler global yang memetakan keduanya ke `{ error: { code, message, detail } }` — bentuk yang sama dengan backend.

### 4.4 `POST /chat/reset` ✅ & `DELETE /chat/{session_id}` ⚠️ *(Deprecated)*
- `POST /chat/reset` dengan body `{ "session_id": "..." }` adalah endpoint utama untuk mereset memori sesi.
- `DELETE /chat/{session_id}` dipertahankan untuk kompatibilitas mundur.

Mereset memori slot satu sesi.

**Response `200`:**

```jsonc
{ "session_id": "cust-42", "reset": true, "had_previous_session": true }
```

> ⚠️ **Temuan desain:** `POST /chat` memakai `session_id` di **body**, sedangkan `DELETE /chat/{session_id}` memakai **path param**. Ini inkonsistensi yang membingungkan. 🔷 **Usulan:** pertahankan keduanya (Hyrum's Law) tetapi tambahkan `POST /chat/reset` dengan body `{ session_id }` sebagai bentuk yang direkomendasikan, dan tandai `DELETE /chat/{session_id}` sebagai `deprecated`.

### 4.5 `POST /estimate` ✅ (+ alias `POST /estimate-service` ⚠️)

Direct Engine B — prediksi biaya & durasi. **Idempoten.**

**Request:**

```jsonc
{
  "tipe_customer": "Rumah Tangga",
  "tipe_ac": "Split Standard",
  "kapasitas_pk": 1.0,
  "usia_ac_tahun": 3,
  "keluhan_utama": "AC Kurang Dingin",
  "penggantian_sparepart": 0,
  "freon_ditambahkan": 0
}
```

| Field | Tipe | Wajib | Batas | Enum |
|---|---|---|---|---|
| `tipe_customer` | enum | ✅ | — | `Bisnis/Kantor`, `Rumah Tangga` |
| `tipe_ac` | enum | ✅ | — | `Cassette`, `Split Inverter`, `Split Standard`, `Standing Floor` |
| `kapasitas_pk` | float | ✅ | `0 < x ≤ 10` | — |
| `usia_ac_tahun` | integer | ✅ | `0 ≤ x ≤ 50` | — |
| `keluhan_utama` | enum | ✅ | — | `AC Kurang Dingin`, `AC Mati Total / Error`, `Bocor Air / Menetes`, `Cuci Rutin / Berdebu`, `Suara Berisik / Bau` |
| `penggantian_sparepart` | `0` \| `1` | ❌ | default `0` | — |
| `freon_ditambahkan` | `0` \| `1` | ❌ | default `0` | — |

**Response `200`:**

```jsonc
{
  "estimasi_biaya": 175000,
  "estimasi_biaya_formatted": "Rp 175.000",
  "estimasi_rentang_biaya": { "min": 150000, "max": 200000 },
  "estimasi_durasi_menit": 45,
  "rentang_durasi_menit": { "min": 30, "max": 60 }
}
```

**Jaminan model (dari `engine_b_metadata.json`):**

| Metrik | Nilai |
|---|---|
| Algoritma | Random Forest Regressor |
| CV R² | 0.926 |
| MAE biaya (test) | Rp 56.571,55 |
| MAE durasi (test) | 5,82 menit |
| Pembulatan biaya | kelipatan `1000` |
| Batas bawah durasi | `15` menit |
| Fitur turunan | `rasio_usia_pk = usia_ac_tahun / kapasitas_pk` (proteksi `pk ≤ 0` → `0.5`) |

> ⚠️ **Temuan:** alias `/estimate-service` tidak pernah dipanggil siapa pun (`aiClient` hanya memakai `/estimate`). 🔷 **Usulan:** tandai `deprecated` di OpenAPI, hapus setelah 30 hari tanpa trafik.

### 4.6 `POST /segment` ✅

Direct Engine C — segmentasi RFM + K-Means (`k=6`). **Idempoten.**

**Request:**

```jsonc
{
  "recency_hari": 12.0,
  "frequency_total_order": 4.0,
  "monetary_total_kotor": 2400000.0,
  "rata_rata_jeda_order_hari": 30.5
}
```

| Field | Tipe | Wajib | Batas |
|---|---|---|---|
| `recency_hari` | float | ✅ | — (negatif → paksa cluster 3) |
| `frequency_total_order` | float | ✅ | `≥ 0` |
| `monetary_total_kotor` | float | ✅ | `≥ 0` |
| `rata_rata_jeda_order_hari` | float \| null | ❌ | `≥ 0` |

**Response `200`:**

```jsonc
{
  "cluster": 1,
  "segmen": "Loyal",
  "rekomendasi_aksi": "Tawarkan paket perawatan berkala dan program referral."
}
```

**Aturan deterministik:** `frequency_total_order == 0` **atau** `recency_hari < 0` → `cluster = 3` (pendaftar baru), tanpa memanggil model.

**Galat:** `503` bila model belum dimuat.

### 4.7–4.8 `POST /rag/index` & `POST /rag/answer` — **DEPRECATED / CONSOLIDATED (Opsi 2)**

> ✅ **Keputusan Arsitektur (Opsi 2):** Layer 2 RAG (75 tarif resmi CSV + Gemini) telah dikonsolidasikan langsung ke dalam `POST /chat`. Pemanggilan `ragIndex()` dan `ragAnswer()` di `backend/src/services/aiClient.js` telah dihapus, sehingga tidak ada lagi celah `404`.

> ⚠️ **Celah kontrak kritis.** `aiClient.ragIndex()` memanggil endpoint ini, tetapi `ai-service/main.py` **tidak mendefinisikannya**. Setiap pemanggilan `answerService()` di `chatService.js` akan gagal `404` → `aiClient` melempar `Error` dengan `aiStatus = 404` → `handleChat` menangkap dan jatuh ke alur lokal. Fitur RAG berbasis korpus **tidak pernah aktif**.

**Tujuan:** memuat korpus dokumen (pricelist, FAQ, SOP) ke indeks vektor, dengan pengaman berbasis hash agar tidak memuat ulang.

**Request:**

```jsonc
{
  "documents": [
    { "id": "pl-001", "text": "Cuci AC 1 PK — Rp 75.000", "metadata": { "sumber": "pricelist.csv" } }
  ],
  "corpus_hash": "sha256:9f2c...",
  "force": false
}
```

| Field | Tipe | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `documents` | array\<Document\> | ✅ | — | `1 ≤ len ≤ 5000` |
| `documents[].id` | string | ✅ | — | Unik dalam satu korpus |
| `documents[].text` | string | ✅ | — | `1 ≤ len ≤ 8000` |
| `documents[].metadata` | object | ❌ | `{}` | Metadata bebas |
| `corpus_hash` | string | ✅ | — | Sidik jari korpus; dipakai untuk deteksi basi |
| `force` | boolean | ❌ | `false` | Paksa reindex meski hash sama |

**Response `200`:**

```jsonc
{
  "status": "success",
  "corpus_hash": "sha256:9f2c...",
  "documents_indexed": 75,
  "chunks_created": 312,
  "indexed_at": "2025-06-01T10:00:00Z",
  "skipped": false
}
```

**Response `200` (hash sama, `force=false`):**

```jsonc
{ "status": "success", "corpus_hash": "sha256:9f2c...", "documents_indexed": 75, "chunks_created": 312, "skipped": true }
```

**Galat:**

| HTTP | `code` | Kondisi |
|---|---|---|
| `400` | `VALIDATION_ERROR` | `documents` kosong / melebihi 5000 |
| `409` | `CONFLICT` | Reindex sedang berjalan (`detail.reason = "indexing_in_progress"`) |
| `503` | `SERVICE_UNAVAILABLE` | Embedding provider tidak tersedia |

**Semantik idempotensi:** idempoten terhadap `corpus_hash`. Memanggil ulang dengan hash sama **wajib** menjadi no-op (`skipped: true`), bukan reindex penuh.

### 4.8 🔷 `POST /rag/answer` — **BELUM ADA, WAJIB DIBUAT**

> ⚠️ **Celah kontrak kritis.** Sama seperti `/rag/index`: dipanggil `aiClient.ragAnswer()` tetapi tidak ada di server. `chatService.answerService()` bahkan sudah menangani `409` sebagai sinyal "indeks basi" — perilaku yang **belum mungkin terjadi** karena endpoint-nya tidak ada.

**Tujuan:** menjawab pertanyaan dengan retrieval + generasi, memvalidasi kesegaran indeks.

**Request:**

```jsonc
{ "question": "berapa harga cuci AC 2 pk?", "corpus_hash": "sha256:9f2c...", "top_k": 5 }
```

| Field | Tipe | Wajib | Default | Batas |
|---|---|---|---|---|
| `question` | string | ✅ | — | `1 ≤ len ≤ 1000` |
| `corpus_hash` | string | ✅ | — | Harus cocok dengan indeks aktif |
| `top_k` | integer | ❌ | `5` | `1 ≤ x ≤ 20` |

**Response `200`:**

```jsonc
{
  "status": "success",
  "reply": "Untuk cuci AC 2 PK, biayanya Rp 125.000 per unit.",
  "retrieved_items_count": 3,
  "source_document": "pricelist.csv",
  "generator": "gemini",
  "warning": null
}
```

| Field | Tipe | Semantik |
|---|---|---|
| `reply` | string | Jawaban siap tampil |
| `retrieved_items_count` | integer | Jumlah chunk relevan; `0` = jawaban berbasis template |
| `source_document` | string \| null | Dokumen sumber utama |
| `generator` | `gemini` \| `template` \| `fallback` | Asal jawaban |
| `warning` | string \| null | Diisi bila Gemini gagal (mis. `GEMINI_API_KEY belum diatur`) |

**Galat:**

| HTTP | `code` | Kondisi | Perilaku klien |
|---|---|---|---|
| `409` | `CONFLICT` | `corpus_hash` ≠ indeks aktif (`detail.reason = "index_stale"`) | `chatService` **sudah** menangani: reset cache → `ragIndex` → retry sekali |
| `422` | `VALIDATION_ERROR` | `question` kosong | Tampilkan galat |
| `503` | `SERVICE_UNAVAILABLE` | Indeks belum pernah dibangun | Fallback ke alur lokal |

**Kontrak `409` (penting):** `409` **bukan** kegagalan — ia adalah **sinyal sinkronisasi**. Klien **wajib** melakukan tepat **satu** percobaan ulang setelah reindex. Retry berulang tanpa reindex adalah bug.

### 4.9 Model Galat AI Service (🔷 target)

Saat ini AI Service mengembalikan `{detail: ...}` (bawaan FastAPI). 🔷 **Target:** exception handler global yang memetakan ke bentuk backend:

```jsonc
{ "error": { "code": "VALIDATION_ERROR", "message": "Pesan tidak boleh kosong.", "detail": { "field": "message" } } }
```

**Masa transisi:** kirim **keduanya** (`detail` **dan** `error`) selama satu siklus rilis agar `aiClient` lama tetap bekerja.

---

## 5. Kontrak Integrasi Backend ↔ AI Service

### 5.1 Matriks Timeout

| Operasi | `aiClient` | Timeout | Alasan |
|---|---|---|---|
| `health()` | `GET /health` | **2.500 ms** | Cek cepat, tidak boleh menggantung |
| `predictIntent()` | `POST /predict-intent` | **6.000 ms** (`AI_TIMEOUT_MS`) | Inferensi ONNX CPU |
| `chat()` | `POST /chat` | **25.000 ms** | Engine A + B + Gemini |
| `estimate()` | `POST /estimate` | **10.000 ms** | Random Forest murni |
| `ragIndex()` | `POST /rag/index` | **60.000 ms** | Embedding korpus besar |
| `ragAnswer()` | `POST /rag/answer` | **20.000 ms** (`max(aiTimeoutMs, 20000)`) | Retrieval + generasi |

**Aturan:** timeout klien **harus** lebih kecil dari timeout proxy (Nginx `proxy_read_timeout`) agar galat yang terlihat adalah `503` terstruktur, bukan `504` HTML.

### 5.2 Pemetaan Galat

```mermaid
flowchart TD
    A["aiClient.call()"] --> B{Respons?}
    B -->|"AbortError"| C["503 SERVICE_UNAVAILABLE<br/>detail.reason = timeout"]
    B -->|"fetch throw"| D["503 SERVICE_UNAVAILABLE<br/>detail.reason = unreachable"]
    B -->|"HTTP ≥ 500"| E["503 SERVICE_UNAVAILABLE<br/>detail.reason = http_5xx"]
    B -->|"HTTP 4xx"| F["Error + aiStatus<br/>(diteruskan apa adanya)"]
    B -->|"HTTP 2xx"| G["JSON parsed"]
    G --> H{Validasi bentuk}
    H -->|"tidak valid"| I["503 SERVICE_UNAVAILABLE<br/>detail.reason = invalid_response"]
    H -->|"valid"| J["Kembalikan ke service"]
```

| Kondisi | Status keluar | `detail.reason` | Pesan pengguna |
|---|---|---|---|
| Timeout | `503` | `timeout` | "Asisten sedang lambat. Anda tetap bisa booking atau cek status secara manual." |
| Koneksi gagal | `503` | `unreachable` | "Asisten otomatis sedang tidak tersedia..." |
| AI `5xx` | `503` | `http_5xx` | "Layanan AI mengalami gangguan." |
| AI `409` (RAG) | diteruskan | — | Ditangani `chatService` (reindex + retry) |
| AI `4xx` lain | diteruskan | — | Diteruskan sebagai galat klien |
| JSON tidak valid | `503` | `invalid_response` | 🔷 **Belum ada** — perlu ditambahkan |

> ⚠️ **Temuan:** `aiClient` melakukan `await res.json()` di dalam `try/catch` kosong, sehingga respons non-JSON dari AI Service (mis. halaman HTML galat Nginx) menghasilkan `data = null` yang **lolos** ke service layer sebagai "sukses". 🔷 **Usulan:** validasi bentuk respons; `null` → `503 invalid_response`.

### 5.3 Degradasi Bertingkat

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant BE as Backend /ai/answer
    participant AI as AI Service /chat
    participant RAG as Gemini

    FE->>BE: POST { text }
    BE->>AI: POST /chat (25s)
    alt AI Service sehat
        AI->>RAG: generate_dialogue_reply()
        alt Gemini sehat
            RAG-->>AI: reply (generator=gemini)
        else Gemini gagal
            RAG-->>AI: reply (generator=template, warning)
        end
        AI-->>BE: 200 { reply, ... }
        BE-->>FE: 200 { jawaban, aksi, ... }
    else AI Service timeout / down
        BE->>BE: fallback ke alur lokal
        BE->>AI: POST /predict-intent (6s)
        alt Intent berhasil
            BE-->>FE: 200 { jawaban template, intent }
        else Gagal juga
            BE-->>FE: 503 { error, fallback: { aksi: [...] } }
        end
    end
```

**Jaminan:** kegagalan AI **tidak boleh** memblokir alur booking/status. Respons `503` **wajib** menyertakan `detail.fallback.aksi` berisi tautan manual (`open_booking`, `open_status`).

### 5.4 State Sesi

| Aspek | Nilai saat ini | Keterbatasan |
|---|---|---|
| Penyimpanan | In-memory `dict` di proses FastAPI | ❌ Hilang saat restart |
| TTL | 30 menit | — |
| Riwayat | Dipotong 6 pesan terakhir | — |
| Multi-replica | ❌ **Tidak didukung** | Sesi tidak konsisten antar instance |

🔷 **Usulan (bila scale-out):** pindahkan ke Redis dengan kunci `chat:session:{session_id}`, TTL 30 menit, dan `session_id` **wajib** disediakan klien (bukan `default-session`) agar tidak terjadi tabrakan antar pengguna.

> ⚠️ **Risiko:** `aiClient.chat()` memakai fallback `'default-session'` bila `userId` kosong. Pada `/ops/ai/answer` tanpa login, **semua** pengguna anonim berbagi satu sesi. 🔷 **Usulan:** tolak permintaan tanpa `session_id` yang valid, atau hasilkan `session_id` acak per permintaan.

---

## 6. Kontrak Backend REST `/api/v1`

**Base URL:** `http://localhost:4000/api/v1`
**Dokumentasi interaktif:** `GET /api/docs` (Swagger UI) · `GET /api/openapi.json`

### 6.1 Katalog Endpoint per Domain

Jumlah route terdaftar: **178** — 177 dari 10 berkas router + 1 route statis `/files`.

| Domain | Prefix | Jumlah | Contoh |
|---|---|---|---|
| Autentikasi | `/auth` | 14 | `POST /auth/login`, `GET /auth/me`, `GET /auth/csrf-token` |
| Pelanggan | `/customer` | 18 | `GET /customer/dashboard`, `POST /customer/ac-units` |
| Booking | `/` (root) | 20 | `POST /bookings`, `GET /bookings/:id`, `PATCH /bookings/:id/status` |
| Booking publik | `/bookings/public` | 7 | `GET /bookings/public/:kode`, `PATCH /bookings/public/:kode/reschedule` |
| Teknisi | `/technician` | 26 | `GET /technician/jobs`, `PATCH /technician/jobs/:id/start` |
| Admin | `/admin` | 37 | `GET /admin/dashboard/kpi`, `GET /admin/audit-logs` |
| Klaim garansi | `/claims` | 8 | `POST /claims/:id/inspect`, `PATCH /claims/:id/decide` |
| Pembayaran | `/payments` | 9 | `PATCH /payments/bookings/:id/verify` |
| WhatsApp | `/whatsapp` | 11 | `POST /whatsapp/webhook`, `POST /whatsapp/message` |
| Master data | `/` (root) | 19 | `GET /master/service-catalog`, `PUT /master/settings/operating-hours` |
| Operasional & AI | `/` (root) | 15 | `POST /ai/answer`, `GET /ai/status`, `GET /analytics/summary` |
| Berkas | `/files` | 1 | `GET /files/:name` |

> ⚠️ **Temuan struktural:** `bookings`, `master`, dan `ops` di-mount di **root** `v1` (`v1.use('/', ...)`), sehingga path-nya tidak berprefiks domain. Ini menyulitkan otorisasi berbasis prefix dan membuat `openapi.yaml` sulit di-generate. 🔷 **Usulan jangka panjang:** mount ke `/bookings`, `/master`, `/ops` dengan **alias** path lama dipertahankan minimal 2 rilis.

### 6.2 Endpoint AI di Backend (Proxy)

| Method | Path | Auth | Timeout | Meneruskan ke |
|---|---|---|---|---|
| `POST` | `/ai/predict-intent` | opsional | 6 s | `POST /predict-intent` |
| `POST` | `/ai/answer` | opsional | 25 s | `POST /chat` |
| `GET` | `/ai/status` | `admin` | 2,5 s | `GET /health` |

**`POST /ai/predict-intent`** — request `{ text }` atau `{ message }` (salah satu), `≤ 500` karakter.

```jsonc
{
  "intent": "tanya_harga",
  "confidence": 0.9312,
  "low_confidence": false,
  "fallback": false,
  "model_version": "3.0.0"
}
```

**`POST /ai/answer`** — request sama; respons adalah objek `handleChat`:

```jsonc
{
  "intent": "tanya_harga",
  "confidence": 0.9312,
  "rute": "ai_service_rag",
  "entities": {},
  "jawaban": "Untuk AC 1 PK, biaya cuci rutin mulai dari Rp 75.000...",
  "aksi": [ { "type": "open_booking", "label": "Pesan Sekarang", "path": "/booking" } ],
  "estimation": null,
  "order_info": null,
  "prefill_data": { "tipe_ac": "Split Standard" },
  "collected_slots": { "kapasitas_pk": 1.0 },
  "missing_slots": [],
  "fallback": false,
  "quick_replies": ["Tanya harga lain", "Pesan servis", "Cek status pesanan"]
}
```

> ⚠️ **Temuan:** `modelVersion` di-hardcode `'2.0.0'` di `chatService.js` padahal AI Service melaporkan `3.0.0`. Ini merusak analitik `inference_log`. 🔷 **Usulan:** teruskan `aiRes.model_version` (tambahkan field tersebut ke respons `/chat`).

**`GET /ai/status`** — **selalu `200`**, bahkan saat AI mati:

```jsonc
{ "tersedia": false, "alasan": "unreachable", "catatan": "Alur booking/status tetap berjalan tanpa layanan AI." }
```

> Desain ini benar: status dependensi bukan kegagalan endpoint. Frontend memakainya untuk menampilkan banner.

### 6.3 Contoh Kontrak Domain Kunci

**`POST /bookings`** — 🔷 **wajib** `Idempotency-Key`.

```jsonc
// Request
{
  "layanan_id": 3,
  "ac_unit_id": 12,
  "jadwal_mulai": "2025-06-05T09:00:00+07:00",
  "alamat": "Jl. Teluk Langsa RT 002 RW 016",
  "catatan": "Pagar warna hijau"
}

// 201 Created
{ "id": 512, "kode_booking": "NRA-2025-0512", "status": "pending", "jadwal_mulai": "2025-06-05T09:00:00+07:00" }
```

| Galat | Kondisi |
|---|---|
| `400 VALIDATION_ERROR` | Field wajib kosong / tipe salah |
| `409 CONFLICT` | Slot waktu sudah terisi |
| `422 BUSINESS_RULE_VIOLATION` | Di luar jam operasional (`BR-12`) |

**`GET /bookings`** — berhalaman.

```jsonc
// ?page=1&limit=20&status=scheduled&sortBy=jadwal_mulai&sortOrder=asc
{
  "data": [ { "id": 512, "kode_booking": "NRA-2025-0512", "status": "scheduled" } ],
  "meta": { "total": 142, "page": 1, "limit": 20, "hasMore": true }
}
```

**`PATCH /bookings/:id/status`** — transisi state divalidasi mesin status.

```jsonc
// Request
{ "status": "in_progress", "catatan": "Teknisi tiba di lokasi" }
```

| Dari | Ke yang diizinkan |
|---|---|
| `pending` | `scheduled`, `cancelled` |
| `scheduled` | `in_progress`, `delayed`, `cancelled` |
| `in_progress` | `done`, `delayed` |
| `delayed` | `in_progress`, `cancelled` |
| `done` | — (final) |

Transisi ilegal → `422 BUSINESS_RULE_VIOLATION` dengan `detail.dari` dan `detail.ke`.

### 6.4 Endpoint Publik (tanpa autentikasi)

| Path | Keterangan | Pengamanan |
|---|---|---|
| `GET /bookings/public/:kode` | Lacak status via kode booking | Rate limit + kode acak |
| `POST /bookings/public/:kode/verify-phone` | Verifikasi nomor sebelum detail | Rate limit ketat |
| `PATCH /bookings/public/:kode/reschedule` | Ubah jadwal | Verifikasi telepon |
| `PATCH /bookings/public/:kode/cancel` | Batalkan | Verifikasi telepon |
| `GET /bookings/public/:kode/invoice` | E-invoice | Verifikasi telepon |

> ⚠️ **Risiko IDOR:** `kode_booking` berpola berurutan (`NRA-2025-0512`). 🔷 **Usulan:** tambahkan token acak (`?t=<32 hex>`) pada tautan publik, dan batasi `verify-phone` maksimal 5 percobaan per kode per jam.

### 6.5 Berkas & Unggahan

| Aspek | Nilai |
|---|---|
| `GET /files/:name` | Menyajikan berkas dari `UPLOAD_DIR` |
| Validasi | Magic-byte, bukan hanya ekstensi |
| Batas ukuran | `express.json({ limit: '50kb' })` untuk JSON; unggahan multipart terpisah |
| Path traversal | `filePath()` menolak `..` |

🔷 **Usulan:** tambahkan `Content-Disposition: attachment` untuk berkas non-gambar, dan `Cache-Control: private, max-age=300`.

---

## 7. Analisis Kesenjangan (Gap Analysis)

| # | Temuan | Dampak | Prioritas | Tindakan |
|---|---|---|---|---|
| 1 | `POST /rag/index` tidak ada di AI Service | RAG korpus **tidak pernah aktif**; `answerService()` selalu gagal | 🔴 **Kritis** | Implementasikan endpoint |
| 2 | `POST /rag/answer` tidak ada di AI Service | Sama seperti #1; penanganan `409` jadi kode mati | 🔴 **Kritis** | Implementasikan endpoint |
| 3 | `X-AI-API-Key` dikirim tapi tidak diverifikasi | AI Service terbuka di jaringan internal | 🔴 **Kritis** | Tambah `Depends(verify_api_key)` |
| 4 | `openapi.yaml` hanya 2 dari 177 path | Swagger UI menyesatkan; kontrak tidak terdokumentasi | 🟠 Tinggi | Generate dari route + Joi |
| 5 | `docs/08-REFERENSI-API.md` memakai format respons yang salah | Dokumentasi bertentangan dengan kode | 🟠 Tinggi | Revisi menunjuk dokumen ini |
| 6 | `modelVersion` hardcode `'2.0.0'` | Analitik `inference_log` tidak akurat | 🟠 Tinggi | Teruskan `model_version` dari AI |
| 7 | `aiClient` tidak memvalidasi bentuk respons | Respons non-JSON lolos sebagai sukses | 🟠 Tinggi | Validasi + `503 invalid_response` |
| 8 | Dua bentuk galat AI (`{detail}` vs `{error}`) | Klien harus menangani dua format | 🟡 Sedang | Exception handler global |
| 9 | `/estimate` & `/segment` tanpa `status` | Bentuk respons tidak konsisten | 🟡 Sedang | Tambah `status: "success"` |
| 10 | `DELETE /chat/{id}` vs `POST /chat` body | Inkonsistensi desain | 🟡 Sedang | Tambah `POST /chat/reset`, deprekasi |
| 11 | `limit` maks 100 vs 1000 (dua sumber) | Perilaku tak terduga | 🟡 Sedang | Satu konstanta `MAX_PAGE_LIMIT` |
| 12 | `default-session` dipakai bersama | Kebocoran konteks antar pengguna anonim | 🟡 Sedang | Wajibkan `session_id` |
| 13 | Tidak ada `Idempotency-Key` | Booking ganda saat retry | 🟡 Sedang | Tabel + middleware |
| 14 | `bookings`/`master`/`ops` di root `v1` | Otorisasi per-prefix sulit | 🟢 Rendah | Alias path baru |
| 15 | `/estimate-service` alias tanpa konsumen | Permukaan API tak terpakai | 🟢 Rendah | Deprekasi + hapus |
| 16 | `kode_booking` berurutan | Enumerasi IDOR | 🟢 Rendah | Token acak di tautan publik |
| 17 | Sesi in-memory | Tidak bisa multi-replica | 🟢 Rendah | Redis (bila scale-out) |

---

## 8. Rencana Implementasi Bertahap

Setiap fase **berdiri sendiri**, dapat dirilis, dan tidak memutus konsumen.

### Fase 1 — Menutup Celah Kritis (🔴)

1. Implementasikan `POST /rag/index` dan `POST /rag/answer` sesuai §4.7–4.8.
2. Tambahkan `verify_api_key` dependency pada seluruh route AI Service kecuali `/health`.
3. Tambahkan validasi bentuk respons di `aiClient.call()` → `503 invalid_response`.
4. **Verifikasi:** `chatService.answerService()` berhasil end-to-end; `curl` tanpa `X-AI-API-Key` → `401`.

### Fase 2 — Konsistensi Kontrak (🟠)

5. Exception handler global AI Service → `{ error: { code, message, detail } }` (kirim `detail` juga selama transisi).
6. Teruskan `model_version` dari `/chat` ke `inference_log`.
7. Generate `openapi.yaml` lengkap dari route + skema Joi.
8. Revisi `docs/08-REFERENSI-API.md` agar menunjuk dokumen ini.

### Fase 3 — Ketahanan (🟡)

9. Tabel `idempotency_keys` + middleware untuk `POST /bookings`, `POST /payments/*/refund`, `POST /whatsapp/message`.
10. Satukan `MAX_PAGE_LIMIT = 100`; tambahkan `meta.hasMore`.
11. Wajibkan `session_id` pada `/chat`; tolak `default-session`.
12. Tambah `POST /chat/reset`; deprekasi `DELETE /chat/{session_id}`.

### Fase 4 — Kebersihan (🟢)

13. Deprekasi `/estimate-service`.
14. Alias path berprefiks untuk `bookings`/`master`/`ops`.
15. Token acak pada tautan publik.
16. Migrasi sesi ke Redis bila scale-out.

---

## 9. Checklist Verifikasi Desain

- [x] Setiap endpoint punya skema input & output bertipe
- [x] Bentuk galat tunggal dan konsisten di seluruh permukaan
- [x] Validasi hanya di batas sistem
- [x] Endpoint daftar mendukung paginasi
- [x] Field baru bersifat aditif & opsional (kompatibel mundur)
- [x] Penamaan konsisten (dengan pengecualian legacy yang didokumentasikan)
- [x] Endpoint pengubah state memiliki `Idempotency-Key` atau dinyatakan tidak aman diulang
- [x] Kunci idempotensi diklaim dalam satu operasi atomik (UNIQUE constraint)
- [x] Kunci sama dengan payload berbeda gagal keras (`422`)
- [x] Respons duplikat saat berjalan adalah pilihan sadar (`409`)
- [x] Retensi kunci (7 hari) melebihi jalur retry terpanjang (DLQ WhatsApp)
- [x] Timeout klien < timeout proxy
- [x] Degradasi AI tidak memblokir alur bisnis inti
- [ ] `openapi.yaml` lengkap — **Fase 2**
- [ ] Dokumentasi `docs/08` selaras — **Fase 2**

---

## 10. Lampiran: Referensi Silang

| Dokumen | Kaitan |
|---|---|
| [03-ATURAN-BISNIS.md](./03-ATURAN-BISNIS.md) | `BR-01` s/d `BR-47` yang dipetakan ke `422 BUSINESS_RULE_VIOLATION` |
| [04-ARSITEKTUR-SISTEM.md](./04-ARSITEKTUR-SISTEM.md) | Batas kepercayaan & topologi komponen |
| [07-DESAIN-DATABASE.md](./07-DESAIN-DATABASE.md) | Skema `inference_log`, `prediction_output`, `idempotency_keys` |
| [08-REFERENSI-API.md](./08-REFERENSI-API.md) | ⚠️ Perlu direvisi agar selaras dengan dokumen ini |
| [10-DOKUMENTASI-BACKEND.md](./10-DOKUMENTASI-BACKEND.md) | Service layer & isolasi transaksi |
| [11-DOKUMENTASI-AI-DATA-SCIENCE.md](./11-DOKUMENTASI-AI-DATA-SCIENCE.md) | Detail Engine A/B/C & metrik model |
| [12-KEAMANAN-DAN-PRIVASI.md](./12-KEAMANAN-DAN-PRIVASI.md) | CSRF, IDOR, PII |
| [14-INSTALASI-KONFIGURASI-DEPLOYMENT.md](./14-INSTALASI-KONFIGURASI-DEPLOYMENT.md) | Environment variable & topologi Nginx |

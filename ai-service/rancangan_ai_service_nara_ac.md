# Rancang Bangun Lengkap `ai-service` NARA AC (Triple-Engine + Layer 2 GenAI RAG)

Dokumen ini memuat spesifikasi arsitektur teknis menyeluruh untuk layanan kecerdasan buatan (**`ai-service`**) **NARA AC**, yang mengintegrasikan **Engine A** (*Primary* Fine-Tuned IndoBERT Joint Intent + NER via ONNX dengan *Baseline/Fallback* SVM v4), **Engine B** (Random Forest Multi-Output Cost & Duration Estimator), **Engine C** (K-Means RFM Customer Segmentation), dan **Layer 2 GenAI RAG** (Gemini API + Pricelist CSV) ke dalam satu server **FastAPI**.

---

## 1. Arsitektur End-to-End `ai-service`

```mermaid
flowchart TD
    Client["Frontend / Backend Express NARA AC"]

    Client -->|POST /chat| ChatRouter["FastAPI Chat Orchestrator &<br/>Session Slot-Filling Manager"]
    Client -->|POST /estimate| EngineB
    Client -->|POST /segment| EngineC
    Client -->|GET /health| Health["Health & Model Registry Check"]

    subgraph EngineA_Layer ["Engine A — NLP Understanding"]
        IndoBERT["Primary: IndoBERT-Lite Joint Intent+NER<br/>(ONNX Runtime CPU)"]
        SVMFallback["Baseline / Fallback: LinearSVC v4<br/>(nlp_intent_model.pkl)"]
        IndoBERT -.->|Jika ONNX tidak tersedia| SVMFallback
    end

    ChatRouter --> EngineA_Layer
    EngineA_Layer -->|intent, confidence, entities| SlotMgr["Slot-Filling & Multi-Turn State<br/>(session_id -> active_intent + slots)"]

    SlotMgr -->|booking + slot lengkap| Mapper["Slot-to-Feature Mapper<br/>(Normalisasi -> 7 Fitur Engine B)"]
    Mapper --> EngineB["Engine B — Tabular Estimator<br/>(Random Forest Multi-Output .pkl)"]
    EngineB -->|estimasi biaya & durasi| GeminiL2

    SlotMgr -->|booking slot kurang / keluhan / lainnya| GeminiL2["Layer 2 — GenAI RAG & Dialogue<br/>(Gemini API + Retry + CSV Fallback)"]
    SlotMgr -->|tanya_layanan| Retriever["Pricelist Retriever<br/>(75 item CSV + filter entitas PK/Lokasi/Layanan)"]
    Retriever --> GeminiL2
    SlotMgr -->|tanya_status + ORDER_ID| StatusBridge["Lookup Status Order / Bridge Backend"]
    StatusBridge --> GeminiL2

    EngineC["Engine C — Customer Segmentation<br/>(RFM + K-Means k=6 .pkl)"]
    GeminiL2 -->|reply natural + ui_action + collected_slots| Client
```

---

## 2. Struktur Direktori Produksi & Lingkungan Eksekusi

Susunan folder di bawah ini memastikan seluruh *custom transformer* (`engine_a_utils.py`, `engine_b_utils.py`, `engine_c_utils.py`) berada pada *import path* yang identik dengan saat artefak `.pkl` diekspor.

```text
ai-service/
├── main.py                                  # Server FastAPI (lifespan, endpoints, session manager)
├── indobert_service.py                      # Engine A Primary: IndoBERT Joint Intent+NER (ONNX)
├── slot_mapper.py                           # Pemetaan entitas NER -> 7 fitur wajib Engine B
├── rag_service.py                           # Layer 2 Gemini RAG (5 intent handlers + CSV fallback)
├── engine_a_utils.py                        # Custom transformer Engine A fallback (ChatTextNormalizer)
├── engine_b_utils.py                        # Custom transformer Engine B (ACFeatureEngineer)
├── engine_c_utils.py                        # Custom transformer Engine C (RFMPreprocessor)
├── data/
│   └── PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv  # 75 item tarif resmi (0 null, 0 duplikat)
├── models/
│   ├── indobert_joint_nara/                 # Artefak Fine-Tuned IndoBERT (Primary Engine A)
│   │   ├── indobert_joint.onnx              # Bobot ONNX dynamic_axes (input_ids, attention_mask)
│   │   ├── config_joint.json                # id2intent, id2ner, threshold, metrik komparasi
│   │   ├── tokenizer_config.json
│   │   └── vocab.txt
│   ├── nlp_intent_model.pkl                 # Engine A Baseline/Fallback (SVM LinearSVC v4, 501 KB)
│   ├── engine_a_metadata.json
│   ├── tabular_estimator_model.pkl          # Engine B (Random Forest Multi-Output, 5,8 MB)
│   ├── engine_b_metadata.json
│   ├── customer_segmentation_model.pkl      # Engine C (K-Means k=6, 2,6 KB)
│   └── engine_c_metadata.json
├── training/                                # Notebook & dataset sumber (tidak diimpor runtime)
│   ├── engine_A_final.ipynb                 # Baseline Classical ML (LR vs SVM v4)
│   ├── engine_A_indobert.ipynb              # Fine-tuning Colab GPU (IndoBERT Joint Intent+NER)
│   ├── engine_B_final.ipynb
│   ├── engine_C_final.ipynb
│   ├── generate_engine_b_dataset.py
│   ├── dataset_chat_nara_ac_v4.csv
│   └── data_servis_ac_clean.csv
├── .env
└── requirements.txt
```

### Aturan Lingkungan Eksekusi (Windows + Python 3.14)

* **Konsistensi `scikit-learn`:** Seluruh artefak `.pkl` (`Engine A`, `Engine B`, `Engine C`) diekspor dengan **`scikit-learn 1.9.1`**. Pastikan versi `scikit-learn` di `venv` lokal seragam agar deserialisasi berjalan tanpa *warning* atau galat.
* **Inferensi IndoBERT tanpa PyTorch Lokal:** Server lokal hanya memerlukan `onnxruntime` dan `transformers` (tokenizer), sehingga kompatibel dengan Python 3.14 di Windows dan menjaga penggunaan RAM di kisaran ~200–300 MB.
* **Konfigurasi `.env`:**

```env
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-3.8-flash
GEMINI_FALLBACK_MODEL=
ENGINE_A_MODE=indobert
```

---

## 3. Spesifikasi Engine A — NLP Understanding (Intent + NER)

Engine A memiliki dua implementasi yang saling melengkapi: **IndoBERT Joint Intent + NER** sebagai mesin utama di produksi, dan **SVM (`LinearSVC`) v4** sebagai *baseline* evaluasi di laporan sekaligus *hot fallback* apabila artefak ONNX belum tersedia.

### 3.1 Primary: Fine-Tuned IndoBERT Joint Intent + NER (`indobert_joint_nara/`)

* **Backbone:** `indobenchmark/indobert-lite-base-p1` (~47 MB, 11,7 juta parameter, arsitektur ALBERT), dilatih di Google Colab T4 GPU selama 6 *epoch* (`AdamW`, *learning rate* $3 \times 10^{-5}$, *weight decay* $0.01$, *linear warmup* 10%, `batch_size=32`, `max_length=64`).
* **Arsitektur Multi-Task (1 Shared Encoder, 2 Heads):**
  * **Head 1 (Intent Classification):** Vektor token `[CLS]` $\rightarrow$ `Dropout(0.2)` $\rightarrow$ `Linear(hidden_size, 5)` untuk 5 kelas: `booking`, `keluhan`, `lainnya`, `tanya_layanan`, `tanya_status`.
  * **Head 2 (NER Token Classification):** Seluruh *sequence output* $\rightarrow$ `Dropout(0.2)` $\rightarrow$ `Linear(hidden_size, 15)` untuk 15 BIO tags (`O` serta `B-`/`I-` untuk 7 entitas).
  * **Fungsi Loss Gabungan:**
    $$\mathcal{L}_{\text{total}} = \mathcal{L}_{\text{intent}} + \alpha \cdot \mathcal{L}_{\text{ner}}$$
    dengan bobot $\alpha = 1.0$, `criterion_intent = nn.CrossEntropyLoss()`, dan `criterion_ner = nn.CrossEntropyLoss(ignore_index=-100)` pada token khusus (`[CLS]`, `[SEP]`, `[PAD]`) serta *subword* lanjutan.

#### Taksonomi 15 BIO Tags (7 Kategori Entitas)

| Kategori Entitas | Tag BIO | Peran di Hilir (`Engine B` / `RAG` / `Backend`) | Contoh Nilai |
| :--- | :--- | :--- | :--- |
| `LAYANAN` | `B-LAYANAN`, `I-LAYANAN` | Pemetaan `keluhan_utama` + filter pricelist CSV | cuci biasa, cuci foam, cuci besar, overhaul, tambah freon, bongkar pasang, ganti kapasitor |
| `TIPE_AC` | `B-TIPE_AC`, `I-TIPE_AC` | Fitur `tipe_ac` Engine B | split standard, split inverter, cassette, standing floor |
| `PK` | `B-PK`, `I-PK` | Fitur `kapasitas_pk` Engine B + filter pricelist CSV | 0.5 pk, 1/2 pk, 1 pk, 1.5 pk, 2 pk |
| `LOKASI` | `B-LOKASI`, `I-LOKASI` | Fitur `tipe_customer` Engine B + filter pricelist CSV | rumah, kamar, apartemen, kantor, perusahaan, ruko |
| `KELUHAN` | `B-KELUHAN`, `I-KELUHAN` | Fitur `keluhan_utama` Engine B + kronologi garansi | tidak dingin, kurang dingin, bocor air, netes, berisik, bau, mati total, error |
| `WAKTU` | `B-WAKTU`, `I-WAKTU` | *Prefill* jadwal kunjungan di form booking | besok, lusa, hari ini, sabtu pagi, jam 10 |
| `ORDER_ID` | `B-ORDER_ID`, `I-ORDER_ID` | Kunci *lookup* status transaksi / tiket garansi | ORD-202500123, SRV-2025-00588, INV-202610 |
| `O` | `O` | Token di luar entitas | saya, mau, tolong, min, kak |

#### 5 Guardrails Teknis Wajib pada Pipeline Training & Inferensi IndoBERT

1. **Generasi BIO-Tag Langsung di Template Generator:** Label BIO dibangkitkan langsung bersamaan dengan pembentukan teks di generator *template* (bukan regex retrospektif pada CSV jadi), sehingga variasi *slang* (`gak dingin`, `bsk`, `tmbah freon`) tetap beranotasi 100% akurat, sekaligus melengkapi entitas yang belum muncul di v4 (`apartemen`, `perusahaan`, `1.5 pk`, `cuci foam`, `flushing`).
2. **Standarisasi Pola `ORDER_ID`:** Format nomor order mencakup seluruh variasi aktual (`ORD-202500123`, `SRV-2025-00588`, `INV-202610`) dengan regex cadangan `r'(?i)\b(?:ORD|SRV|INV|AC)[-_]?\d{4}[-_]?\d{3,6}\b'` (dan fallback `\d{3,12}`).
3. **Evaluasi Anti-Leakage & Benchmark Adil:** Split 80/20 tetap menggunakan `StratifiedGroupKFold(n_splits=5)` berbasis `group_id` *template*, dan pengujian akhir mencakup **Wild-Test 28 pesan manual** yang identik dengan `engine_A_final.ipynb` plus evaluasi NER `seqeval`.
4. **Kontrak Tensor ONNX Ketat:** Fungsi `forward(self, input_ids, attention_mask)` diekspor dengan tepat 2 tensor input serta `dynamic_axes` pada dimensi `batch_size` dan `seq_len`.
5. **Stabilisasi Decoding di `indobert_service.py`:**
   * Gunakan *numerically-stable softmax*: `exp(logits - np.max(logits))`.
   * Sambungkan token *subword* `##` langsung ke token sebelumnya (`curr_entity[-1] += tok[2:]`) tanpa menyisipkan spasi.
   * Kembalikan entitas per kategori sebagai *list* (misal `{"LAYANAN": ["cuci biasa", "tambah freon"]}`) agar entitas ganda tidak saling menimpa.

### 3.2 Baseline & Fallback: SVM (`LinearSVC`) v4 (`nlp_intent_model.pkl`)

* **Artefak:** `models/nlp_intent_model.pkl` (501 KB, MD5 `37d53e81b88fc71a15536e23c54894b8`).
* **Pipeline:** `ChatTextNormalizer` (`engine_a_utils.py`) $\rightarrow$ `TfidfVectorizer(ngram_range=(1, 3))` $\rightarrow$ `CalibratedClassifierCV(LinearSVC(C=2.0))`.
* **Dataset & Performa Terverifikasi:** 1.250 baris (`dataset_chat_nara_ac_v4.csv`, 125 *template* unik, 5 kelas), Best CV F1 **`0.9171`**, Holdout Test Accuracy **`94,4%`**, Test F1-Weighted **`0.9435`**, dan **Wild-Test 28 pesan manual: `92,9%`** (`lainnya` 100%).
* **Peran:** *Baseline* pembanding resmi di laporan capstone sekaligus *fallback* otomatis jika `ENGINE_A_MODE=svm_fallback` atau file ONNX tidak ditemukan.

---

## 4. Spesifikasi Engine B — Tabular Cost & Duration Estimator

* **Artefak:** `models/tabular_estimator_model.pkl` (5,8 MB, MD5 `51fb959803bd4f66821daadb281dbb5f`).
* **Algoritma:** **Multi-Output Random Forest Regressor** (unggul dari Gradient Boosting), memprediksi 2 target simultan: `total_biaya` (Rupiah) dan `durasi_menit` (Menit).
* **Dataset Latih:** 1.056 transaksi berstatus `Done` dari 1.200 baris hasil generator deterministik `generate_engine_b_dataset.py` (seed `42`, diselaraskan dengan daftar tarif resmi NARA AC).

### 4.1 Kontrak 7 Fitur Input & Pipeline Preprocessing

Urutan dan nilai valid wajib sesuai `engine_b_metadata.json`:

| Fitur Input | Tipe | Nilai Valid / Rentang | Transformasi Pipeline |
| :--- | :--- | :--- | :--- |
| `tipe_customer` | `str` | `Rumah Tangga`, `Bisnis/Kantor` | `OneHotEncoder(handle_unknown="ignore")` |
| `tipe_ac` | `str` | `Split Standard`, `Split Inverter`, `Cassette`, `Standing Floor` | `OneHotEncoder(handle_unknown="ignore")` |
| `kapasitas_pk` | `float` | `0.5`, `1.0`, `1.5`, `2.0`, dst. | `StandardScaler` + fitur turunan `rasio_usia_pk` (`ACFeatureEngineer`) |
| `usia_ac_tahun` | `int` | $\ge 0$ (tahun) | `StandardScaler` + fitur turunan `rasio_usia_pk` (`ACFeatureEngineer`) |
| `keluhan_utama` | `str` | `Cuci Rutin / Berdebu`, `AC Kurang Dingin`, `Bocor Air / Menetes`, `AC Mati Total / Error`, `Suara Berisik / Bau` | `OneHotEncoder(handle_unknown="ignore")` |
| `penggantian_sparepart` | `int` | `0` atau `1` | `passthrough` |
| `freon_ditambahkan` | `int` | `0` atau `1` | `passthrough` |

### 4.2 Metrik Evaluasi & Aturan Post-Processing Output

* **Performa Holdout Test Set (20% / 212 baris):**
  * `total_biaya`: MAE **Rp 56.571,55**, RMSE Rp 123.327,23, $R^2$ Train `0.9405`, $R^2$ Test **`0.8834`** (Gap `0.0571`).
  * `durasi_menit`: MAE **5,82 menit**, RMSE 8,75 menit, $R^2$ Train `0.9827`, $R^2$ Test **`0.9626`** (Gap `0.0201`).
  * *Catatan transparansi MAE biaya:* Rentang MAE sekitar $\pm$ Rp 56.572 wajar karena fitur `penggantian_sparepart` bersifat biner (`0`/`1`), sementara harga *sparepart* aktual di pricelist bervariasi lebar dari Rp 150.000 (kapasitor) hingga Rp 1.000.000 (sparepart utama).
* **Aturan Post-Processing di FastAPI:**
  * `estimasi_biaya`: dibulatkan ke kelipatan **Rp 1.000** terdekat ($\ge 0$).
  * `estimasi_rentang_biaya`: $\text{prediksi} \pm \text{MAE}$ ($\pm$ Rp 56.572), dibulatkan ke kelipatan Rp 1.000 ($\ge 0$).
  * `estimasi_durasi_menit`: dibulatkan ke bilangan bulat, minimal **15 menit**.
  * `rentang_durasi_menit`: $\max(15, \text{prediksi} - 6)$ hingga $\text{prediksi} + 6$ menit.

### 4.3 Jembatan `slot_mapper.py` (Entitas NER Engine A $\rightarrow$ 7 Fitur Engine B)

| Entitas dari Engine A | Aturan Pemetaan Deterministik | Fitur Engine B |
| :--- | :--- | :--- |
| `LOKASI` | `{rumah, kamar, apartemen, kos}` $\rightarrow$ `"Rumah Tangga"`; `{kantor, perusahaan, ruko, rukan, toko, gudang}` $\rightarrow$ `"Bisnis/Kantor"` | `tipe_customer` |
| `PK` | `"1/2 pk"` / `"0,5 pk"` $\rightarrow$ `0.5`, `"1 pk"` $\rightarrow$ `1.0`, `"1,5 pk"` $\rightarrow$ `1.5`, `"2 pk"` $\rightarrow$ `2.0` | `kapasitas_pk` |
| `TIPE_AC` | Normalisasi ke 4 nilai valid; jika belum disebutkan gunakan default `"Split Standard"` + catat di `assumed_defaults` | `tipe_ac` |
| `KELUHAN` / `LAYANAN` | `freon`/`tidak dingin`/`kurang dingin` $\rightarrow$ `"AC Kurang Dingin"` (`freon_ditambahkan=1` jika menyebut tambah/isi freon); `bocor`/`netes` $\rightarrow$ `"Bocor Air / Menetes"`; `mati`/`error`/`kedip`/`kapasitor`/`sparepart` $\rightarrow$ `"AC Mati Total / Error"` (`penggantian_sparepart=1` jika menyebut ganti komponen); `berisik`/`bau` $\rightarrow$ `"Suara Berisik / Bau"`; `cuci`/`overhaul`/`servis rutin` $\rightarrow$ `"Cuci Rutin / Berdebu"` | `keluhan_utama`, `freon_ditambahkan`, `penggantian_sparepart` |
| *(Default)* | Jika usia unit belum disebut di chat, gunakan default `3` tahun + catat di `assumed_defaults` | `usia_ac_tahun` |

---

## 5. Spesifikasi Engine C — RFM Customer Segmentation

* **Artefak:** `models/customer_segmentation_model.pkl` (2,6 KB, MD5 `83725fa9144b111ecfbe38079f1810b3`).
* **Algoritma:** **K-Means Clustering ($k = 6$)** (*unsupervised*), dilatih pada **251 pelanggan** dari `dataset_pelanggan_rfm_governed.csv`.
* **Fitur Input Wajib:** `recency_hari`, `frequency_total_order`, `monetary_total_kotor`, dan `rata_rata_jeda_order_hari` (boleh `null`/`NaN` untuk pelanggan yang belum pernah *repeat order*).
* **Pipeline:** `RFMPreprocessor` (`engine_c_utils.py`: transformasi `log1p` pada `monetary_total_kotor` karena *skewness* awal `4.22`, plus imputasi median pada `rata_rata_jeda_order_hari`) $\rightarrow$ `StandardScaler` $\rightarrow$ `KMeans(n_clusters=6, n_init=20, random_state=42)`.
* **Validasi Struktur:** Silhouette Score tertinggi dicapai pada $k = 6$ sebesar **`0.413`** (unggul dari $k=3$: `0.3482`, $k=4$: `0.4077`, $k=5$: `0.4119`), dengan Adjusted Rand Index (ARI) terhadap RFM *rule-based* sebesar **`0.3092`**.

### Pemetaan 6 Cluster & Rekomendasi Aksi CRM

| Cluster ID | Label Segmen | Profil Centroid (Recency / Freq / Monetary) | Jumlah Pelanggan | Rekomendasi Aksi Bisnis |
| :---: | :--- | :--- | :---: | :--- |
| **5** | `Champions` | 31,1 hari / 9,3 order / Rp 1,53 jt | 11 | Prioritas jadwal teknisi & program loyalti VIP |
| **1** | `Pelanggan Loyal` | 101,0 hari / 3,6 order / Rp 602 rb | 53 | Penawaran paket cuci rutin berkala / *upsell* cuci foam |
| **4** | `Potensial Tinggi` | 58,7 hari / 2,6 order / Rp 320 rb | 21 | Pengingat servis 3 bulanan untuk memperpendek jeda order (263 hari) |
| **2** | `Pelanggan Potensial` | 88,6 hari / 1,2 order / Rp 146 rb | 106 | Promo *repeat order* pertama (diskon cuci kedua) |
| **3** | `Terdaftar Belum Transaksi` | -1,0 hari / 0 order / Rp 0 | 1 | Pesan *onboarding* & voucher servis perdana |
| **0** | `Berisiko Hilang` | 412,8 hari / 1,2 order / Rp 136 rb | 59 | Kampanye *win-back* & pengingat perawatan AC berkala |

> **Guard Deterministik Cluster 3:** Karena Cluster 3 terbentuk dari nilai sentinel `recency_hari = -1.0` (*singleton cluster*), endpoint `POST /segment` menerapkan aturan pengaman: jika `frequency_total_order == 0` atau `recency_hari < 0`, langsung petakan ke Cluster 3 (`Terdaftar Belum Transaksi`) agar konsisten bagi seluruh pendaftar baru.

---

## 6. Layer 2 GenAI RAG & Session Slot-Filling Manager

### 6.1 Sumber Pengetahuan Pricelist (`PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv`)

* **Integritas Data:** 75 item tarif resmi, 4 kolom (`UKURAN AC`, `TEMPAT`, `JENIS`, `HARGA`), **0 *missing values***, **0 duplikat**, rentang harga **Rp 40.000 – Rp 1.000.000**.
* **Kategori Standar:**
  * `UKURAN AC`: `0,5PK-1PK` (30 item), `1,5PK-2PK` (30 item), `SEMUA UKURAN` (15 item).
  * `TEMPAT`: `RUMAH`, `KANTOR/PERUSAHAAN`, `APARTEMEN`, `PERUSAHAAN`, `SEMUA LOKASI`.
* **Entity-Guided Retrieval:** Entitas `PK`, `LOKASI`, dan `LAYANAN` yang diekstrak IndoBERT langsung dipakai untuk menyaring baris CSV relevan sebelum dikirim ke Gemini API agar tarif lebih akurat dan konsumsi token minimal.

### 6.2 State Machine Multi-Turn (`session_id`)

Setiap `session_id` disimpan di *session store* dengan TTL 30 menit (in-memory / Redis) berisi `{active_intent, collected_slots, history[-6:]}`:

| Intent Aktif | Slot Wajib | Jika Slot Belum Lengkap | Jika Slot Lengkap |
| :--- | :--- | :--- | :--- |
| **`booking`** | `LAYANAN` (atau `KELUHAN`), `PK`, `LOKASI` | Gemini menanyakan slot yang kurang secara natural; `ui_action = null` | `slot_mapper.py` $\rightarrow$ **panggil Engine B** $\rightarrow$ Gemini membacakan estimasi biaya & durasi + `ui_action = "OPEN_BOOKING_FORM"` dengan data *prefill* |
| **`tanya_layanan`** | Opsional (`LAYANAN`, `PK`, `LOKASI`) | Retriever mengambil opsi relevan / katalog umum $\rightarrow$ Gemini menjawab dari CSV dan menawarkan detail PK/lokasi | Retriever menyaring baris CSV sesuai entitas $\rightarrow$ Gemini menjawab nominal resmi (`Rp ...`) |
| **`tanya_status`** | `ORDER_ID` | Gemini meminta nomor order (`ORD-...` / `SRV-...`) | Cek status order di backend/DB $\rightarrow$ Gemini membacakan progres + `ui_action = "SHOW_ORDER_STATUS"` |
| **`keluhan`** | `ORDER_ID`, `KELUHAN` | Gemini merespons empatik dan meminta nomor order/kronologi | Rangkum tiket keluhan + `ui_action = "OPEN_WARRANTY_FORM"` dengan data *prefill* |
| **`lainnya`** | Tidak ada | Gemini membalas ramah sebagai CS NARA AC dan mengarahkan ke menu layanan | — |

### 6.3 Multi-Turn Guard & Ketahanan API Gemini

* **Multi-Turn Short-Reply Guard:** Jika sesi memiliki `active_intent` dengan `missing_slots` tidak kosong, lalu pelanggan mengirim balasan pendek (contoh: `"1 pk"`, `"di rumah"`, `"ORD-202500123"`) yang oleh Intent Head terbaca `lainnya` atau berkeyakinan rendah, **tetapi NER Head / regex berhasil menangkap entitas yang sedang ditunggu**, sistem mempertahankan `active_intent` dan mengisi `collected_slots` tanpa memicu *fallback*.
* **Resilience Gemini API (`rag_service.py`):** Menggunakan `gemini-3.8-flash` dengan *retry* otomatis 2 kali pada error `429`/`503`, dukungan `GEMINI_FALLBACK_MODEL`, serta *graceful fallback* berbasis hasil *retrieval* CSV / *template* sopan agar FastAPI tidak pernah mengembalikan HTTP `500`.

---

## 7. Kontrak Endpoint FastAPI (`main.py`)

Seluruh model dimuat tepat **1 kali saat startup** melalui FastAPI `lifespan` (tidak pernah memuat ulang model pada setiap *request*).

### 7.1 `GET /health`

Mengembalikan status kesiapan seluruh layanan: `engine_a_active` (`indobert_joint_onnx` / `svm_fallback`), `engine_b_ready`, `engine_c_ready`, `rag_pricelist_rows` (`75`), dan `sklearn_version`.

### 7.2 `POST /chat` (Engine A + Slot-Filling + Auto-Estimate Engine B + Layer 2 RAG)

* **Request:**
```json
{
  "session_id": "sess-user-001",
  "message": "mas mau cuci ac 1 pk di rumah besok pagi ya"
}
```

* **Response:**
```json
{
  "session_id": "sess-user-001",
  "engine_a_used": "indobert_joint_onnx",
  "intent": "booking",
  "confidence": 0.9742,
  "entities_extracted": {
    "LAYANAN": ["cuci"],
    "PK": ["1 pk"],
    "LOKASI": ["rumah"],
    "WAKTU": ["besok pagi"]
  },
  "collected_slots": {
    "LAYANAN": "cuci",
    "PK": 1.0,
    "LOKASI": "rumah",
    "WAKTU": "besok pagi"
  },
  "missing_slots": [],
  "estimation": {
    "estimasi_biaya": 120000,
    "estimasi_biaya_formatted": "Rp 120.000",
    "estimasi_rentang_biaya": "Rp 63.000 - Rp 177.000",
    "estimasi_durasi_menit": 60,
    "rentang_durasi_menit": "54 - 66 menit",
    "assumed_defaults": ["tipe_ac", "usia_ac_tahun"]
  },
  "reply": "Siap Kak! Untuk cuci AC 1 PK di rumah besok pagi, estimasi biayanya sekitar Rp 120.000 dengan durasi pengerjaan sekitar 60 menit. Mau langsung lanjut konfirmasi jadwal teknisinya?",
  "ui_action": "OPEN_BOOKING_FORM",
  "rag_generator": "gemini-3.8-flash"
}
```

### 7.3 `POST /estimate` (Direct Engine B — Kalkulator Estimasi Frontend)

* **Request:** 7 fitur baku dengan validasi Pydantic `Literal[...]` (menolak nilai kategori tidak valid dengan HTTP `422`):
```json
{
  "tipe_customer": "Rumah Tangga",
  "tipe_ac": "Split Standard",
  "kapasitas_pk": 1.0,
  "usia_ac_tahun": 3,
  "keluhan_utama": "AC Kurang Dingin",
  "penggantian_sparepart": 0,
  "freon_ditambahkan": 1
}
```

* **Response:** `estimasi_biaya`, `estimasi_biaya_formatted`, `estimasi_rentang_biaya`, `estimasi_durasi_menit`, `rentang_durasi_menit`.

### 7.4 `POST /segment` (Direct Engine C — Dashboard Admin / CRM)

* **Request:**
```json
{
  "recency_hari": 25.0,
  "frequency_total_order": 8,
  "monetary_total_kotor": 1450000.0,
  "rata_rata_jeda_order_hari": 40.0
}
```

* **Response:** `cluster` (`0..5`), `segmen` (label bisnis dari `cluster_map`), dan `rekomendasi_aksi`.

---

## 8. Milestone Implementasi

- [ ] **Tahap 1 — Dataset BIO & Notebook `training/engine_A_indobert.ipynb`:** Bangkitkan dataset BIO teranotasi presisi langsung dari generator *template* v4 (plus `apartemen`, `perusahaan`, `1.5 pk`, format `SRV-/ORD-/INV-`), latih `indobert-lite-base-p1` Multi-Task di Google Colab T4 GPU, bandingkan F1 melawan SVM v4 (`0.9435`) & Wild-Test (`92,9%`), lalu ekspor ke `models/indobert_joint_nara/indobert_joint.onnx`.
- [ ] **Tahap 2 — Modul Inferensi & Mapper Lokal:** Bangun `indobert_service.py` (ONNX Runtime + *subword merger* bersih) dan `slot_mapper.py` (jembatan entitas NER ke 7 fitur Engine B), lalu jalankan *unit test* lokal.
- [ ] **Tahap 3 — Integrasi Penuh FastAPI (`rag_service.py` & `main.py`):** Perluas `rag_service.py` untuk 5 skenario percakapan dinamis + retriever berbantuan entitas, lalu satukan `POST /chat`, `POST /estimate`, `POST /segment`, dan `GET /health` di `main.py` beserta pengujian *multi-turn* melalui Swagger UI (`/docs`).
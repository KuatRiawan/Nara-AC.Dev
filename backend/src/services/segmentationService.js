/**
 * =========================================================================
 *  Engine C — Segmentasi pelanggan yang tersimpan (persisted)
 * =========================================================================
 *  Masalah lama: RFM dihitung di browser admin, hasil tidak disimpan, dan
 *  centroid K-Means dilatih dari data sintetis.
 *
 *  Solusi di sini:
 *   1. RFM dihitung di backend lewat satu query agregasi (sumber kebenaran).
 *   2. Scorer dua tingkat:
 *      - 'quantile' : aturan kuantil R/F/M atas populasi nyata (default awal,
 *        tidak perlu training, self-calibrating seiring data bertambah).
 *      - 'kmeans'   : model Engine C di ai-service (POST /segment).
 *      - 'auto'     : kuantil sampai pelanggan RIIL (is_synthetic=false) dengan
 *        >=2 order mencapai SEGMENT_KMEANS_MIN_CUSTOMERS, lalu pindah ke K-Means.
 *   3. Hasil disimpan ke customers (segmen, segmen_sumber, segmen_discored_at,
 *      rfm_*) sehingga UI & fitur lain tinggal baca, tanpa menghitung ulang.
 */
const { query } = require('../db/pool');
const config = require('../config');
const ai = require('./aiClient');

// Cermin SEGMENT_RECOMMENDATIONS di ai-service/main.py agar teks aksi konsisten
// untuk kedua scorer.
const SEGMENT_RECOMMENDATIONS = {
  Champions: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
  'Pelanggan Loyal': 'Tawarkan paket cuci rutin berkala atau upsell cuci foam.',
  'Potensial Tinggi': 'Kirim pengingat servis berkala 3 bulanan untuk memperpendek jeda order.',
  'Pelanggan Potensial': 'Berikan promo repeat order pertama (diskon cuci kedua).',
  'Terdaftar Belum Transaksi': 'Kirim pesan onboarding & voucher diskon servis perdana.',
  'Berisiko Hilang': 'Jalankan kampanye win-back & pengingat perawatan AC berkala.',
};

// Pemetaan 1-ke-1 label bisnis Engine C ke ID klaster K-Means (k=6) sesuai engine_c_metadata.json
const SEGMENT_CLUSTER_MAP = {
  'Berisiko Hilang': 0,
  'Pelanggan Loyal': 1,
  'Pelanggan Potensial': 2,
  'Terdaftar Belum Transaksi': 3,
  'Potensial Tinggi': 4,
  Champions: 5,
};

const VALID_SEGMENTS = Object.keys(SEGMENT_RECOMMENDATIONS);

// Booking yang dihitung sebagai transaksi: selesai atau sedang dikerjakan.
// 'scheduled'/'cancelled'/'delayed' bukan transaksi selesai.
const RFM_SQL = `
  WITH tx AS (
    SELECT b.customer_id,
           b.jadwal_mulai::date AS tgl,
           COALESCE(SUM(bi.subtotal), 0) AS nilai
    FROM bookings b
    LEFT JOIN booking_items bi ON bi.booking_id = b.id
    WHERE b.status IN ('done', 'on process')
    GROUP BY b.id, b.customer_id, b.jadwal_mulai
  ),
  agg AS (
    SELECT customer_id,
           COUNT(*)::int AS frequency,
           MAX(tgl) AS last_tgl,
           SUM(nilai) AS monetary,
           CASE WHEN COUNT(*) >= 2 THEN
             (MAX(tgl) - MIN(tgl))::numeric / (COUNT(*) - 1)
           END AS avg_gap_days
    FROM tx GROUP BY customer_id
  )
  SELECT c.id,
         c.is_synthetic,
         COALESCE(a.frequency, 0)::int AS frequency,
         COALESCE(a.monetary, 0)::numeric(15,2) AS monetary,
         CASE WHEN a.last_tgl IS NULL THEN -1
              ELSE GREATEST(0, (CURRENT_DATE - a.last_tgl))::int END AS recency_hari,
         a.avg_gap_days AS jeda_hari
  FROM customers c
  LEFT JOIN agg a ON a.customer_id = c.id
  WHERE c.aktif = true
  ORDER BY c.id
`;

/** Skor kuantil 1..4 dari nilai numerik; `lowerIsBetter` membalik arah (recency). */
function quartileScore(values, idx, lowerIsBetter = false) {
  const sorted = [...values].sort((x, y) => x - y);
  const n = sorted.length;
  if (n === 0) return 1;
  const v = values[idx];
  // posisi persentil 0..1 (nilai ties -> rata-rata rank)
  let less = 0; let eq = 0;
  for (const s of sorted) { if (s < v) less++; else if (s === v) eq++; }
  const pct = (less + (eq + 1) / 2) / n;
  const q = Math.min(4, Math.max(1, Math.ceil(pct * 4)));
  return lowerIsBetter ? 5 - q : q;
}

/** Klasifikasi kuantil ke 6 label bisnis Engine C. Pure — mudah diuji. */
function classifyQuantile(population) {
  const withTx = population.filter((p) => p.frequency > 0);
  const recencies = withTx.map((p) => p.recency_hari);
  const freqs = withTx.map((p) => p.frequency);
  const moneys = withTx.map((p) => Number(p.monetary));

  return population.map((p) => {
    if (p.frequency <= 0 || p.recency_hari < 0) return { ...p, label: 'Terdaftar Belum Transaksi' };
    const i = withTx.indexOf(p);
    const r = quartileScore(recencies, i, true);
    const f = quartileScore(freqs, i, false);
    const m = quartileScore(moneys, i, false);

    let label;
    if (f >= 3 && r >= 3 && m >= 3) label = 'Champions';
    else if (f >= 3 && r >= 3) label = 'Pelanggan Loyal';
    else if (f >= 3 && r <= 2) label = 'Berisiko Hilang';
    else if (f <= 2 && r >= 3 && m >= 3) label = 'Potensial Tinggi';
    else if (f <= 2 && r >= 3) label = 'Pelanggan Potensial';
    else label = 'Berisiko Hilang'; // jarang & sudah lama tidak order
    return { ...p, label };
  });
}

/**
 * Pilih scorer. 'auto' -> K-Means hanya bila jumlah pelanggan RIIL dengan
 * >=2 order sudah mencapai ambang; selain itu kuantil.
 */
async function resolveScorer(population) {
  const mode = config.segmentScorer;
  if (mode === 'kmeans' || mode === 'quantile') return mode;
  const riilBerpengalaman = population.filter((p) => !p.is_synthetic && p.frequency >= 2).length;
  return riilBerpengalaman >= config.segmentKmeansMinCustomers ? 'kmeans' : 'quantile';
}

async function scoreWithKmeans(rfm) {
  const out = await ai.segment({
    recency_hari: rfm.recency_hari,
    frequency_total_order: rfm.frequency,
    monetary_total_kotor: Number(rfm.monetary),
    rata_rata_jeda_order_hari: (rfm.jeda_hari === null || rfm.jeda_hari === undefined) ? null : Math.round(Number(rfm.jeda_hari)),
  });
  return { label: out.segmen, cluster: out.cluster, sumber: 'kmeans' };
}

function scoreWithQuantile(row, quantileMap) {
  const hit = quantileMap.get(row.id);
  return { label: hit ? hit.label : 'Terdaftar Belum Transaksi', cluster: null, sumber: 'quantile' };
}

async function persistScore(customerId, rfm, scored) {
  await query(
    `UPDATE customers
     SET segmen = $1, segmen_sumber = $2, segmen_discored_at = NOW(),
         rfm_recency_hari = $3, rfm_frequency = $4, rfm_monetary = $5, rfm_jeda_hari = $6
     WHERE id = $7`,
    [
      scored.label, scored.sumber,
      rfm.recency_hari, rfm.frequency, rfm.monetary,
      (rfm.jeda_hari === null || rfm.jeda_hari === undefined) ? null : Math.round(Number(rfm.jeda_hari)),
      customerId,
    ],
  );
}

function isAiServiceUnavailableError(err) {
  if (!err) return false;
  if (err.status === 503 || err.code === 'SERVICE_UNAVAILABLE') return true;
  if (err.aiStatus && err.aiStatus >= 500) return true;
  return /ECONNREFUSED|fetch failed|unreachable|timeout/i.test(err.message || '');
}

/**
 * Normalisasi & perkaya baris pelanggan dengan metrik RFM bertipe numerik bersih,
 * fallback kuantil deterministik untuk baris yang belum pernah discoring,
 * serta penambahan `cluster` (0..5 untuk K-Means) dan `rekomendasi_aksi`.
 *
 * Catatan tipe: `rfm_jeda_hari` WAJIB mempertahankan `null` (bukan 0) ketika
 * pelanggan belum pernah repeat order (frequency < 2 atau nilai SQL NULL).
 */
function normalizeRawRfm(row) {
  const hasValidPersistedSegment = Boolean(
    row.segmen && Object.prototype.hasOwnProperty.call(SEGMENT_RECOMMENDATIONS, row.segmen),
  );
  const usePersistedRfm = hasValidPersistedSegment
    && row.rfm_recency_hari !== null
    && row.rfm_recency_hari !== undefined;

  const rawFreq = usePersistedRfm
    ? row.rfm_frequency
    : (row.live_frequency ?? row.rfm_frequency ?? row.frequency ?? 0);
  const frequency = (rawFreq === null || rawFreq === undefined || rawFreq === '')
    ? 0
    : Math.max(0, Math.trunc(Number(rawFreq) || 0));

  const rawRecency = usePersistedRfm
    ? row.rfm_recency_hari
    : (row.live_recency_hari ?? row.rfm_recency_hari ?? row.recency_hari ?? (frequency > 0 ? 0 : -1));
  const recency_hari = (rawRecency === null || rawRecency === undefined || rawRecency === '')
    ? (frequency <= 0 ? -1 : 0)
    : (frequency <= 0 && Number(rawRecency) < 0 ? -1 : Math.trunc(Number(rawRecency)));

  const rawMonetary = usePersistedRfm
    ? row.rfm_monetary
    : (row.live_monetary ?? row.rfm_monetary ?? row.monetary ?? row.total_belanja ?? 0);
  const monetary = (rawMonetary === null || rawMonetary === undefined || rawMonetary === '')
    ? 0
    : Number(rawMonetary) || 0;

  const rawJeda = usePersistedRfm
    ? row.rfm_jeda_hari
    : (row.live_jeda_hari ?? row.rfm_jeda_hari ?? row.jeda_hari ?? null);
  const jeda_hari = (rawJeda === null || rawJeda === undefined || rawJeda === '')
    ? null
    : Number(rawJeda);

  return {
    id: row.id,
    hasValidPersistedSegment,
    recency_hari,
    frequency,
    monetary,
    jeda_hari: Number.isNaN(jeda_hari) ? null : jeda_hari,
  };
}

function enrichCustomerRfmRows(rows, populationRows = null) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const normalizedRows = rows.map(normalizeRawRfm);
  const needsQuantileFallback = normalizedRows.some((r) => !r.hasValidPersistedSegment);

  let quantileMap = null;
  if (needsQuantileFallback) {
    const basePop = Array.isArray(populationRows) && populationRows.length > 0
      ? populationRows.map(normalizeRawRfm)
      : normalizedRows;
    // Pastikan seluruh baris target ada di dalam populasi kuantil
    const seenIds = new Set(basePop.map((p) => p.id));
    const mergedPop = [...basePop];
    for (const nr of normalizedRows) {
      if (!seenIds.has(nr.id)) {
        mergedPop.push(nr);
        seenIds.add(nr.id);
      }
    }
    quantileMap = new Map(classifyQuantile(mergedPop).map((p) => [p.id, p]));
  }

  return rows.map((row, idx) => {
    const norm = normalizedRows[idx];
    const segmen = norm.hasValidPersistedSegment
      ? row.segmen
      : (quantileMap?.get(row.id)?.label || 'Terdaftar Belum Transaksi');
    const segmenSumber = norm.hasValidPersistedSegment
      ? (row.segmen_sumber || 'quantile')
      : 'quantile';
    const cluster = segmenSumber === 'kmeans'
      && Object.prototype.hasOwnProperty.call(SEGMENT_CLUSTER_MAP, segmen)
      ? SEGMENT_CLUSTER_MAP[segmen]
      : null;
    const rekomendasiAksi = SEGMENT_RECOMMENDATIONS[segmen]
      || 'Pantau aktivitas pelanggan secara berkala.';

    const rest = { ...row };
    delete rest.live_frequency;
    delete rest.live_monetary;
    delete rest.live_recency_hari;
    delete rest.live_jeda_hari;

    return {
      ...rest,
      rfm_recency_hari: norm.recency_hari,
      rfm_frequency: norm.frequency,
      rfm_monetary: norm.monetary,
      rfm_jeda_hari: norm.jeda_hari,
      segmen,
      segmen_sumber: segmenSumber,
      segmen_discored_at: row.segmen_discored_at || null,
      segmen_terpersisted: Boolean(norm.hasValidPersistedSegment && row.segmen_discored_at),
      cluster,
      rekomendasi_aksi: rekomendasiAksi,
    };
  });
}

function summarizeRfmMeta(enrichedRows = []) {
  let kmeansCount = 0;
  let quantileCount = 0;
  let unscoredFallbackCount = 0;
  let lastScoredMs = 0;
  let lastScoredAt = null;

  for (const r of enrichedRows) {
    if (r.segmen_sumber === 'kmeans') kmeansCount++;
    else quantileCount++;
    if (!r.segmen_terpersisted) unscoredFallbackCount++;
    if (r.segmen_discored_at) {
      const ts = new Date(r.segmen_discored_at).getTime();
      if (!Number.isNaN(ts) && ts > lastScoredMs) {
        lastScoredMs = ts;
        lastScoredAt = new Date(ts).toISOString();
      }
    }
  }

  let scorerTier = 'quantile';
  if (kmeansCount > 0 && quantileCount === 0) scorerTier = 'kmeans';
  else if (kmeansCount > 0 && quantileCount > 0) scorerTier = 'mixed';

  return {
    scorer_tier: scorerTier,
    kmeans_count: kmeansCount,
    quantile_count: quantileCount,
    unscored_fallback_count: unscoredFallbackCount,
    last_scored_at: lastScoredAt,
  };
}

/** Skor seluruh pelanggan aktif dan simpan ke DB. Dipanggil scheduler/manual. */
async function runSegmentationBatch() {
  const t0 = Date.now();
  const population = await query(RFM_SQL).then((r) => r.rows);
  const scorer = await resolveScorer(population);
  const quantileMap = new Map(classifyQuantile(population).map((p) => [p.id, p]));

  const distribusi = {};
  let gagal = 0;
  let kmeansUnavailable = false;
  for (const row of population) {
    let scored;
    if (scorer === 'kmeans' && !kmeansUnavailable) {
      try {
        scored = await scoreWithKmeans(row);
      } catch (e) {
        // AI service mati saat mode kmeans -> trip circuit breaker & fallback kuantil agar tidak menumpuk timeout
        console.warn('[segmentation] scorer gagal, fallback kuantil utk id', row.id, e.message);
        if (isAiServiceUnavailableError(e)) {
          kmeansUnavailable = true;
        }
        scored = scoreWithQuantile(row, quantileMap);
        gagal++;
      }
    } else {
      scored = scoreWithQuantile(row, quantileMap);
      if (scorer === 'kmeans' && kmeansUnavailable) {
        gagal++;
      }
    }
    await persistScore(row.id, row, scored);
    distribusi[scored.label] = (distribusi[scored.label] || 0) + 1;
  }

  const effectiveScorer = (scorer === 'kmeans' && kmeansUnavailable) ? 'quantile' : scorer;
  const summary = {
    total: population.length,
    scorer,
    effective_scorer: effectiveScorer,
    distribusi,
    fallback_count: gagal,
    last_scored_at: new Date().toISOString(),
    latency_ms: Date.now() - t0,
  };
  console.log('[segmentation] batch selesai:', JSON.stringify(summary));
  return summary;
}

/** Skor satu pelanggan (dipakai tombol "Analisis AI" di admin). */
async function refreshCustomer(customerId) {
  const population = await query(RFM_SQL).then((r) => r.rows);
  const row = population.find((p) => p.id === Number(customerId));
  if (!row) return null;
  const scorer = await resolveScorer(population);
  const quantileMap = new Map(classifyQuantile(population).map((p) => [p.id, p]));
  const scored = scorer === 'kmeans'
    ? await scoreWithKmeans(row).catch(() => scoreWithQuantile(row, quantileMap))
    : scoreWithQuantile(row, quantileMap);
  await persistScore(row.id, row, scored);
  return {
    customer_id: row.id,
    rfm: {
      recency_hari: row.recency_hari,
      frequency: row.frequency,
      monetary: Number(row.monetary),
      jeda_hari: (row.jeda_hari === null || row.jeda_hari === undefined) ? null : Math.round(Number(row.jeda_hari)),
    },
    segmen: scored.label,
    cluster: scored.cluster,
    sumber: scored.sumber,
    rekomendasi_aksi: SEGMENT_RECOMMENDATIONS[scored.label] || 'Pantau aktivitas pelanggan secara berkala.',
  };
}

// ---------------------------------------------------------------------------
// Scheduler: mingguan (Senin 03:00) + catch-up saat start bila belum pernah
// ada yang discoring (berguna untuk deployment pertama & dev).
// ---------------------------------------------------------------------------
let timer = null;
async function maybeCatchUp() {
  try {
    const r = await query('SELECT COUNT(*)::int n FROM customers WHERE segmen_discored_at IS NOT NULL');
    if (r.rows[0].n === 0) await runSegmentationBatch();
  } catch (e) {
    console.warn('[segmentation] catch-up gagal:', e.message);
  }
}

function startScheduler() {
  if (!config.schedulerEnabled || timer) return;
  const cron = require('node-cron');
  timer = cron.schedule('0 3 * * 1', async () => {
    try { await runSegmentationBatch(); } catch (e) { console.error('[segmentation] job mingguan gagal:', e.message); }
  });
  setTimeout(() => { maybeCatchUp().catch(() => {}); }, 10000);
  if (process.env.NODE_ENV !== 'production') console.log('[segmentation] scheduler aktif (mingguan, Senin 03:00 + catch-up)');
}
function stopScheduler() { if (timer) { timer.stop(); timer = null; } }

module.exports = {
  RFM_SQL,
  runSegmentationBatch,
  refreshCustomer,
  classifyQuantile,
  quartileScore,
  resolveScorer,
  enrichCustomerRfmRows,
  summarizeRfmMeta,
  startScheduler,
  stopScheduler,
  SEGMENT_RECOMMENDATIONS,
  SEGMENT_CLUSTER_MAP,
  VALID_SEGMENTS,
};

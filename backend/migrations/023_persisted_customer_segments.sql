-- 023_persisted_customer_segments.sql
-- Engine C: hasil segmentasi disimpan permanen di customers (satu sumber kebenaran).
-- Segmen dihitung oleh backend (RFM via SQL) lalu discoring oleh K-Means (ai-service)
-- atau aturan kuantil saat data riil belum mencukupi. Sumber tercatat per baris.

ALTER TABLE customers ADD COLUMN IF NOT EXISTS segmen TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS segmen_sumber TEXT; -- 'kmeans' | 'quantile'
ALTER TABLE customers ADD COLUMN IF NOT EXISTS segmen_discored_at TIMESTAMPTZ;

-- Fitur RFM mentah yang dipakai scorer (transparansi: admin bisa audit angkanya)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rfm_recency_hari INT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rfm_frequency INT DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rfm_monetary NUMERIC(15,2) DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rfm_jeda_hari NUMERIC;

CREATE INDEX IF NOT EXISTS idx_customers_segmen ON customers(segmen);

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../src/services/aiClient', () => ({
  predictIntent: jest.fn(),
  chat: jest.fn(),
  resetSession: jest.fn(),
  estimate: jest.fn(),
  segment: jest.fn(),
  health: jest.fn(),
}));

jest.mock('../src/db/pool', () => {
  const actual = jest.requireActual('../src/db/pool');
  return {
    pool: { query: jest.fn() },
    query: jest.fn(),
    withTx: jest.fn(),
    sanitizeLimitOffset: actual.sanitizeLimitOffset,
  };
});

const { createApp } = require('../src/app');
const config = require('../src/config');
const { query } = require('../src/db/pool');
const aiClient = require('../src/services/aiClient');
const { generateCsrfToken } = require('../src/middleware/csrf');
const { E } = require('../src/errors');

const app = createApp();
const adminToken = jwt.sign({ sub: 1, role: 'admin', nama: 'Admin Utama' }, config.jwtSecret);
const adminHeaders = {
  Authorization: `Bearer ${adminToken}`,
  'X-CSRF-Token': generateCsrfToken(1),
};

describe('Admin Customers Engine C RFM Endpoint & Batch Circuit-Breaker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('GET /api/v1/admin/customers?aktif=true&limit=1000 menerima limit=1000 dan mengembalikan cluster, rekomendasi_aksi, serta rfm_jeda_hari null-safe', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ n: 2 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            kode_pelanggan: 'CUST-0011',
            nama: 'Bpk/Ibu Ahmad',
            kontak: '085200110011',
            aktif: true,
            segmen: 'Champions',
            segmen_sumber: 'kmeans',
            segmen_discored_at: '2026-12-17T09:00:00.000Z',
            rfm_recency_hari: '10',
            rfm_frequency: '8',
            rfm_monetary: '1400000.00',
            rfm_jeda_hari: '45',
            live_recency_hari: 10,
            live_frequency: 8,
            live_monetary: '1400000.00',
            live_jeda_hari: '45.0',
          },
          {
            id: 12,
            kode_pelanggan: 'CUST-0012',
            nama: 'Bpk/Ibu Budi',
            kontak: '085200120012',
            aktif: true,
            segmen: 'Pelanggan Potensial',
            segmen_sumber: 'kmeans',
            segmen_discored_at: '2026-12-17T09:05:00.000Z',
            rfm_recency_hari: '20',
            rfm_frequency: '1',
            rfm_monetary: '150000.00',
            rfm_jeda_hari: null,
            live_recency_hari: 20,
            live_frequency: 1,
            live_monetary: '150000.00',
            live_jeda_hari: null,
          },
        ],
      });

    const res = await request(app)
      .get('/api/v1/admin/customers?aktif=true&limit=1000')
      .set(adminHeaders);

    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({
      total: 2,
      page: 1,
      limit: 1000,
      rfm_summary: {
        scorer_tier: 'kmeans',
        last_scored_at: '2026-12-17T09:05:00.000Z',
      },
    });
    expect(res.body.data[0]).toMatchObject({
      id: 11,
      rfm_recency_hari: 10,
      rfm_frequency: 8,
      rfm_monetary: 1400000,
      rfm_jeda_hari: 45,
      segmen: 'Champions',
      cluster: 5,
      rekomendasi_aksi: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
    });
    expect(res.body.data[1].rfm_jeda_hari).toBeNull();
    expect(res.body.data[1].cluster).toBe(2);
  });

  test('GET /api/v1/admin/customers?segmen=Champions&page=1&limit=1 menjaga konsistensi meta.total dan pemotongan halaman', async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          nama: 'Champion Satu',
          segmen: 'Champions',
          segmen_sumber: 'kmeans',
          segmen_discored_at: '2026-12-17T09:00:00.000Z',
          rfm_recency_hari: '5',
          rfm_frequency: '10',
          rfm_monetary: '2000000.00',
          rfm_jeda_hari: '30',
        },
        {
          id: 2,
          nama: 'Loyal Satu',
          segmen: 'Pelanggan Loyal',
          segmen_sumber: 'kmeans',
          segmen_discored_at: '2026-12-17T09:00:00.000Z',
          rfm_recency_hari: '40',
          rfm_frequency: '4',
          rfm_monetary: '600000.00',
          rfm_jeda_hari: '60',
        },
        {
          id: 3,
          nama: 'Champion Dua',
          segmen: 'Champions',
          segmen_sumber: 'kmeans',
          segmen_discored_at: '2026-12-17T09:00:00.000Z',
          rfm_recency_hari: '8',
          rfm_frequency: '7',
          rfm_monetary: '1600000.00',
          rfm_jeda_hari: '35',
        },
      ],
    });

    const res = await request(app)
      .get('/api/v1/admin/customers?segmen=Champions&page=1&limit=1')
      .set(adminHeaders);

    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.meta.page).toBe(1);
    expect(res.body.meta.limit).toBe(1);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].segmen).toBe('Champions');
  });

  test('GET /api/v1/admin/customers menolak parameter ?segmen= tidak valid dengan 400', async () => {
    const res = await request(app)
      .get('/api/v1/admin/customers?segmen=SegmenTidakValid')
      .set(adminHeaders);

    expect(res.status).toBe(400);
  });

  test('POST /api/v1/admin/segments/run melakukan fast circuit-break ke kuantil saat AI-Service offline (503)', async () => {
    const prevScorer = config.segmentScorer;
    config.segmentScorer = 'kmeans';
    try {
      query
        .mockResolvedValueOnce({
          rows: [
            { id: 1, is_synthetic: false, recency_hari: 10, frequency: 6, monetary: '1200000', jeda_hari: 40 },
            { id: 2, is_synthetic: false, recency_hari: 90, frequency: 2, monetary: '300000', jeda_hari: 70 },
            { id: 3, is_synthetic: false, recency_hari: -1, frequency: 0, monetary: '0', jeda_hari: null },
          ],
        })
        .mockResolvedValue({ rows: [] }); // UPDATE customers

      aiClient.segment.mockRejectedValue(
        E.unavailable('Layanan AI sedang tidak dapat dihubungi.', { reason: 'unreachable' }),
      );

      const res = await request(app)
        .post('/api/v1/admin/segments/run')
        .set(adminHeaders)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(res.body.scorer).toBe('kmeans');
      expect(res.body.effective_scorer).toBe('quantile');
      expect(res.body.fallback_count).toBe(3);
      // Circuit-breaker: hanya 1 percobaan HTTP ke AI-Service yang mati, bukan 3x berturut-turut
      expect(aiClient.segment).toHaveBeenCalledTimes(1);
    } finally {
      config.segmentScorer = prevScorer;
    }
  });
});

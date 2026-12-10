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

jest.mock('../src/db/pool', () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
}));

const { createApp } = require('../src/app');
const config = require('../src/config');
const aiClient = require('../src/services/aiClient');

const app = createApp();
const adminToken = jwt.sign({ id: 1, role: 'admin', nama: 'Admin' }, config.jwtSecret);
const customerToken = jwt.sign({ id: 2, role: 'customer', nama: 'Budi' }, config.jwtSecret);

describe('Arah 2: Express Routes /api/v1/ai/estimate & /api/v1/ai/segment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('POST /api/v1/ai/estimate memvalidasi 7 fitur dan memanggil aiClient.estimate()', async () => {
    aiClient.estimate.mockResolvedValue({
      status: 'success',
      estimasi_biaya: 120000,
      estimasi_biaya_formatted: 'Rp 120.000',
      estimasi_rentang_biaya: 'Rp 63.000 - Rp 177.000',
      estimasi_biaya_min: 63000,
      estimasi_biaya_max: 177000,
      estimasi_durasi_menit: 69,
      rentang_durasi_menit: '63 - 75 menit',
      durasi_menit_min: 63,
      durasi_menit_max: 75,
    });

    const payload = {
      tipe_customer: 'Rumah Tangga',
      tipe_ac: 'Split Standard',
      kapasitas_pk: 1.0,
      usia_ac_tahun: 3,
      keluhan_utama: 'Cuci Rutin / Berdebu',
      penggantian_sparepart: 0,
      freon_ditambahkan: 0,
    };

    const res = await request(app).post('/api/v1/ai/estimate').send(payload);
    expect(res.status).toBe(200);
    expect(aiClient.estimate).toHaveBeenCalledWith(payload);
    expect(res.body.estimasi_biaya).toBe(120000);
  });

  test('POST /api/v1/ai/estimate menolak payload tidak valid', async () => {
    const res = await request(app)
      .post('/api/v1/ai/estimate')
      .send({ tipe_customer: 'TidakValid' });

    expect(res.status).toBe(400);
    expect(aiClient.estimate).not.toHaveBeenCalled();
  });

  test('POST /api/v1/ai/segment hanya boleh diakses admin (401/403 untuk non-admin)', async () => {
    const r401 = await request(app).post('/api/v1/ai/segment').send({
      recency_hari: 10,
      frequency_total_order: 3,
      monetary_total_kotor: 500000,
    });
    expect(r401.status).toBe(401);

    const r403 = await request(app)
      .post('/api/v1/ai/segment')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        recency_hari: 10,
        frequency_total_order: 3,
        monetary_total_kotor: 500000,
      });
    expect(r403.status).toBe(403);
  });

  test('POST /api/v1/ai/segment memanggil aiClient.segment() saat diakses admin', async () => {
    aiClient.segment.mockResolvedValue({
      status: 'success',
      cluster: 5,
      segmen: 'Champions',
      rekomendasi_aksi: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
    });

    const payload = {
      recency_hari: 5,
      frequency_total_order: 12,
      monetary_total_kotor: 2400000,
      rata_rata_jeda_order_hari: 20,
    };

    const res = await request(app)
      .post('/api/v1/ai/segment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    expect(res.status).toBe(200);
    expect(aiClient.segment).toHaveBeenCalledWith(payload);
    expect(res.body.segmen).toBe('Champions');
  });
});

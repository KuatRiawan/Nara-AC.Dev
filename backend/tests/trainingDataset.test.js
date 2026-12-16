const request = require('supertest');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const app = createApp();
let adminCookie;
let csrfToken;

async function loginAdmin() {
  const res = await request(app)
    .post('/api/v1/auth/staff/login')
    .send({ email: 'admin@nara-ac.local', password: process.env.DEMO_PASSWORD || 'Admin123' });
  expect(res.status).toBe(200);
  adminCookie = res.headers['set-cookie'];
  csrfToken = res.body.csrfToken;
  if (!csrfToken) {
    const csrfRes = await request(app).get('/api/v1/auth/csrf-token').set('Cookie', adminCookie);
    csrfToken = csrfRes.body.csrfToken;
    if (csrfRes.headers['set-cookie']) {
      adminCookie = [...adminCookie, ...csrfRes.headers['set-cookie']];
    }
  }
}

beforeAll(async () => {
  await loginAdmin();
});

afterAll(async () => {
  await pool.end();
});

describe('POST /api/v1/analytics/training-dataset/generate', () => {
  test('menolak akses tanpa autentikasi admin', async () => {
    const res = await request(app)
      .post('/api/v1/analytics/training-dataset/generate')
      .send({ include_synthetic: true, save_to_disk: false });

    expect(res.status).toBe(401);
  });

  test('membentuk CSV data latih 18 kolom standar DS dari PostgreSQL SSOT', async () => {
    const res = await request(app)
      .post('/api/v1/analytics/training-dataset/generate')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ include_synthetic: true, save_to_disk: false });

    expect(res.status).toBe(200);
    expect(res.body.filename).toMatch(/^data_servis_ac_ssot_all_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(res.body.summary.columns).toEqual([
      'order_id',
      'tanggal_order',
      'customer_id',
      'tipe_customer',
      'tipe_ac',
      'kapasitas_pk',
      'usia_ac_tahun',
      'keluhan_utama',
      'jenis_layanan',
      'teknisi_id',
      'penggantian_sparepart',
      'freon_ditambahkan',
      'durasi_menit',
      'total_biaya',
      'status_pekerjaan',
      'rating_feedback',
      'siklus_servis_hari',
      'tanggal_rekomendasi_servis',
    ]);
    expect(res.body.summary.total_rows).toBeGreaterThan(0);
    const lines = res.body.csv_content.trim().split('\n');
    expect(lines.length).toBe(res.body.summary.total_rows + 1);
    expect(lines[0]).toBe(res.body.summary.columns.join(','));
  });

  test('mendukung filter hanya transaksi operasional asli (include_synthetic: false)', async () => {
    const res = await request(app)
      .post('/api/v1/analytics/training-dataset/generate')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ include_synthetic: false, save_to_disk: false });

    expect(res.status).toBe(200);
    expect(res.body.include_synthetic).toBe(false);
    expect(res.body.summary.synthetic_rows).toBe(0);
    expect(res.body.summary.total_rows).toBe(res.body.summary.real_rows);
  });
});

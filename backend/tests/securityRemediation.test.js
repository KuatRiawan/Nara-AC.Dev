const request = require('supertest');
const { createApp } = require('../src/app');
const { query } = require('../src/db/pool');
const { generateCsrfToken, validateCsrfToken } = require('../src/middleware/csrf');
const { generateBookingCode, generateFeedbackToken } = require('../src/utils/ids');

describe('Suite Remediasi Keamanan', () => {
  let app;

  beforeAll(() => {
    app = createApp();
  });

  describe('Penyamaran Data Sensitif Status Booking & Faktur Publik', () => {
    let testBooking;

    beforeAll(async () => {
      const uniquePhone = `0812${Math.floor(10000000 + Math.random() * 90000000)}`;
      const future = new Date(Date.now() + 3 * 86400000);
      if (future.getDay() === 0) future.setDate(future.getDate() + 1); // hindari hari Minggu
      const futureSlot = `${future.toISOString().slice(0, 10)}T14:00:00+07:00`;
      await query('DELETE FROM bookings WHERE jadwal_mulai = $1', [futureSlot]);
      const res = await request(app)
        .post('/api/v1/bookings')
        .send({
          nama: 'Budi Raharjo',
          kontak: uniquePhone,
          alamat: 'Jl. Melati No. 42 Kompleks Asri Jakarta',
          layanan_id: 1,
          jadwal_mulai: futureSlot,
          keluhan: 'AC bocor dan bau apek',
          jumlah_unit: 1,
        });
      expect(res.status).toBe(201);
      testBooking = res.body;
    });

    test('Public booking status does not expose raw customer PII', async () => {
      const res = await request(app)
        .get(`/api/v1/public/bookings/${testBooking.kode_booking}`);

      expect(res.status).toBe(200);
      // Customer name must be masked
      expect(res.body.customer_nama).not.toBe('Budi Raharjo');
      expect(res.body.customer_nama).toContain('*');
      // Full phone must not be leaked
      expect(res.body.kontak).toContain('****');
      expect(res.body.kontak).not.toBe(testBooking.kontak);
      // Home address must be masked
      expect(res.body.alamat).toContain('Disamarkan');
      expect(res.body.alamat).not.toBe('Jl. Melati No. 42 Kompleks Asri Jakarta');
    });

    test('Public invoice lookup without verification marks is_verified_ownership as false', async () => {
      const res = await request(app)
        .get(`/api/v1/public/bookings/${testBooking.kode_booking}/invoice`);

      expect(res.status).toBe(200);
      expect(res.body.is_verified_ownership).toBe(false);
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('subtotal');
    });

    test('Public invoice lookup with matching customer phone verifies ownership', async () => {
      const res = await request(app)
        .get(`/api/v1/public/bookings/${testBooking.kode_booking}/invoice?kontak=${testBooking.customer.kontak}`);

      expect(res.status).toBe(200);
      expect(res.body.is_verified_ownership).toBe(true);
    });

    test('Sequential booking code format follows NARA-YYMMDDXXXX', () => {
      const code1 = generateBookingCode(new Date('2026-12-16T05:00:00Z'), 0);
      const code2 = generateBookingCode(new Date('2026-12-16T05:00:00Z'), 1);
      expect(code1).toBe('NARA-2612160001');
      expect(code2).toBe('NARA-2612160002');
      expect(code1).toMatch(/^NARA-\d{10}$/);
    });
  });

  describe('Alur Lupa & Reset Kata Sandi', () => {
    test('Forgot password returns generic message for non-existent email', async () => {
      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'nonexistent-user-12345@domain-fake.com' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toContain('Jika alamat email terdaftar');
    });

    test('Forgot password generates secure token and resets password successfully', async () => {
      const email = `reset-user-${Date.now()}@example.com`;
      const regRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          nama: 'User Reset Test',
          email,
          password: 'InitialPassword123!',
          kontak: `0813${Math.floor(10000000 + Math.random() * 90000000)}`,
          alamat: 'Jl. Uji Reset',
        });
      expect(regRes.status).toBe(201);

      const forgotRes = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email });

      expect(forgotRes.status).toBe(200);
      expect(forgotRes.body.success).toBe(true);
      expect(forgotRes.body._dev_reset_token).toBeDefined();

      const resetToken = forgotRes.body._dev_reset_token;
      const newPassword = 'NewSecurePassword123!';

      // Reset password using token
      const resetRes = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: resetToken,
          new_password: newPassword,
        });

      expect(resetRes.status).toBe(200);
      expect(resetRes.body.success).toBe(true);

      // Verify login with new password works
      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: newPassword });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user).toBeDefined();

      // Token reuse must fail
      const reuseRes = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: resetToken,
          new_password: 'AnotherPassword123!',
        });

      expect(reuseRes.status).toBe(400);
    });
  });

  describe('Token Ulasan Aman & Pencegahan Penggunaan Ulang', () => {
    let completedBooking;
    let feedbackToken;

    beforeAll(async () => {
      const uniquePhone = `0812${Math.floor(10000000 + Math.random() * 90000000)}`;
      feedbackToken = generateFeedbackToken();
      
      const custRow = (await query(`SELECT id FROM customers ORDER BY id LIMIT 1`)).rows[0];
      const custId = custRow?.id || 1;
      // Create done booking directly in DB with feedback token
      const client = await query(
        `INSERT INTO bookings (kode_booking, customer_id, layanan_id, jadwal_mulai, jadwal_selesai, alamat, keluhan, kontak, status, feedback_token)
         VALUES ($1, $2, 1, NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', 'Alamat Test', 'Keluhan test', $3, 'done', $4)
         RETURNING id, kode_booking, feedback_token`,
        [`NARA-AC-FB-${Date.now()}`, custId, uniquePhone, feedbackToken]
      );
      completedBooking = client.rows[0];
    });

    test('Feedback submission succeeds with valid feedback token', async () => {
      const res = await request(app)
        .post(`/api/v1/bookings/${completedBooking.id}/feedback`)
        .send({
          kode_booking: completedBooking.kode_booking,
          feedback_token: feedbackToken,
          rating: 5,
          komentar: 'Pelayanan teknisi sangat ramah dan AC dingin!',
        });

      expect(res.status).toBe(201);
      expect(res.body.terima_kasih).toBe(true);
    });

    test('Feedback token cannot be reused (single-use enforcement)', async () => {
      const res = await request(app)
        .post(`/api/v1/bookings/${completedBooking.id}/feedback`)
        .send({
          kode_booking: completedBooking.kode_booking,
          feedback_token: feedbackToken,
          rating: 4,
          komentar: 'Percobaan submit ulang.',
        });

      // Should be rejected because feedback was already submitted or token invalidated
      expect([403, 409]).toContain(res.status);
    });

    test('Feedback submission without token or valid ownership is rejected', async () => {
      const res = await request(app)
        .post(`/api/v1/bookings/${completedBooking.id}/feedback`)
        .send({
          kode_booking: completedBooking.kode_booking,
          rating: 5,
        });

      expect(res.status).toBe(403);
    });
  });

  describe('Token CSRF HMAC Tanpa Status (Stateless)', () => {
    test('Generates and validates stateless HMAC token across mock restarts', () => {
      const userId = 42;
      const token = generateCsrfToken(userId);
      expect(typeof token).toBe('string');
      expect(token).toContain('.');

      // Validasi berhasil
      expect(validateCsrfToken(userId, token)).toBe(true);

      // Ditolak jika beda userId
      expect(validateCsrfToken(999, token)).toBe(false);

      // Ditolak jika token dirusak
      const tampered = token.slice(0, -4) + '0000';
      expect(validateCsrfToken(userId, tampered)).toBe(false);
    });
  });

  describe('Daftar Izin Ketat Host CORS', () => {
    test('Rejects spoofed origin containing localhost substring', async () => {
      const res = await request(app)
        .get('/api/v1/availability?tanggal=2026-10-28&layanan_id=1')
        .set('Origin', 'http://attacker-localhost.com:5173');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    test('Allows genuine localhost origin on dev port', async () => {
      const res = await request(app)
        .get('/api/v1/availability?tanggal=2026-10-28&layanan_id=1')
        .set('Origin', 'http://localhost:5173');

      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });
  });

  describe('Header Noindex Lingkungan Staging', () => {
    test('Sets X-Robots-Tag when APP_ENV is staging', async () => {
      process.env.APP_ENV = 'staging';
      const stagingApp = createApp();
      const res = await request(stagingApp).get('/health');
      expect(res.headers['x-robots-tag']).toContain('noindex');
      delete process.env.APP_ENV;
    });
  });

  afterAll(async () => {
    await query("DELETE FROM feedback WHERE booking_id IN (SELECT id FROM bookings WHERE kode_booking LIKE 'NARA-AC-FB-%')");
    await query("DELETE FROM bookings WHERE kode_booking LIKE 'NARA-AC-FB-%'");
    await query("DELETE FROM bookings WHERE customer_id IN (SELECT id FROM customers WHERE nama = 'Budi Raharjo')");
    await query("DELETE FROM users WHERE email LIKE 'reset-user-%@example.com'");
    await query("DELETE FROM customers WHERE nama IN ('Budi Raharjo', 'User Reset Test')");
  });
});

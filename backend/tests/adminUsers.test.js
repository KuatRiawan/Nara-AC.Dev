const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { query } = require('../src/db/pool');

const app = createApp();

describe('Admin User & Role Management + Username Login', () => {
  const adminUsername = 'test_admin_um_01';
  const adminEmail = 'test_admin_um_01@nara-ac.local';
  const techUsername = 'test_tech_um_01';
  let adminUserId = null;
  let testTechId = null;
  let createdTechUserId = null;
  let adminCookies = null;
  let csrfToken = null;

  beforeAll(async () => {
    await query('DELETE FROM users WHERE username IN ($1, $2)', [adminUsername, techUsername]);
    await query('DELETE FROM technicians WHERE nama = $1', ['Teknisi Test UM']);

    const hash = await bcrypt.hash('AdminTest123!', 10);
    const adminRes = await query(
      `INSERT INTO users (nama, username, email, password_hash, role, aktif)
       VALUES ('Admin Test UM', $1, $2, $3, 'admin', true)
       RETURNING id`,
      [adminUsername, adminEmail, hash]
    );
    adminUserId = adminRes.rows[0].id;

    const techRes = await query(
      `INSERT INTO technicians (nama, kontak, aktif)
       VALUES ('Teknisi Test UM', '081200009999', true)
       RETURNING id`
    );
    testTechId = techRes.rows[0].id;
  });

  afterAll(async () => {
    await query('DELETE FROM users WHERE username IN ($1, $2)', [adminUsername, techUsername]);
    if (testTechId) {
      await query('DELETE FROM technicians WHERE id = $1', [testTechId]);
    }
  });

  it('POST /api/v1/auth/staff/login berhasil menggunakan username', async () => {
    const res = await request(app)
      .post('/api/v1/auth/staff/login')
      .send({ username: adminUsername, password: 'AdminTest123!' });

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe(adminUsername);
    expect(res.body.user.role).toBe('admin');
    adminCookies = res.headers['set-cookie'];

    const csrfRes = await request(app)
      .get('/api/v1/auth/csrf-token')
      .set('Cookie', adminCookies);
    expect(csrfRes.status).toBe(200);
    csrfToken = csrfRes.body.csrfToken;
  });

  it('POST /api/v1/admin/users dapat membuat user teknisi yang tertaut ke master teknisi', async () => {
    const res = await request(app)
      .post('/api/v1/admin/users')
      .set('Cookie', adminCookies)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nama: 'Teknisi Test UM',
        username: techUsername,
        password: 'TechPass123!',
        role: 'technician',
        technician_id: testTechId,
        aktif: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.username).toBe(techUsername);
    expect(res.body.data.role).toBe('technician');
    expect(res.body.data.technician_id).toBe(testTechId);
    createdTechUserId = res.body.data.id;
  });

  it('GET /api/v1/admin/users mendukung search q dan filter role', async () => {
    const res = await request(app)
      .get(`/api/v1/admin/users?q=${techUsername}&role=technician`)
      .set('Cookie', adminCookies);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].username).toBe(techUsername);
    expect(res.body.data[0].technician_nama).toBe('Teknisi Test UM');
  });

  it('PATCH /api/v1/admin/users/:id dapat ubah password dan nonaktifkan user, serta mencegah nonaktifkan diri sendiri', async () => {
    // 1. Reset password
    const resetRes = await request(app)
      .patch(`/api/v1/admin/users/${createdTechUserId}`)
      .set('Cookie', adminCookies)
      .set('X-CSRF-Token', csrfToken)
      .send({ password: 'NewTechPass999!' });
    expect(resetRes.status).toBe(200);

    // 2. Login teknisi dengan password baru & username
    const loginNew = await request(app)
      .post('/api/v1/auth/staff/login')
      .send({ username: techUsername, password: 'NewTechPass999!' });
    expect(loginNew.status).toBe(200);
    expect(loginNew.body.user.technician_id).toBe(testTechId);

    // 3. Nonaktifkan user teknisi
    const deactivateRes = await request(app)
      .patch(`/api/v1/admin/users/${createdTechUserId}`)
      .set('Cookie', adminCookies)
      .set('X-CSRF-Token', csrfToken)
      .send({ aktif: false });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.aktif).toBe(false);

    // 4. User nonaktif tidak bisa login
    const loginBlocked = await request(app)
      .post('/api/v1/auth/staff/login')
      .send({ username: techUsername, password: 'NewTechPass999!' });
    expect(loginBlocked.status).toBe(401);

    // 5. Admin tidak dapat menonaktifkan dirinya sendiri
    const selfDeactivate = await request(app)
      .patch(`/api/v1/admin/users/${adminUserId}`)
      .set('Cookie', adminCookies)
      .set('X-CSRF-Token', csrfToken)
      .send({ aktif: false });
    expect(selfDeactivate.status).toBe(400);
  });
});

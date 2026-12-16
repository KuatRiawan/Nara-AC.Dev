const crypto = require('crypto');

function getWibYymmdd(date = new Date()) {
  const d = new Date(date.getTime() + 7 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mo = pad(d.getUTCMonth() + 1);
  const dd = pad(d.getUTCDate());
  return `${yy}${mo}${dd}`;
}

function formatSequentialBookingCode(yymmdd, seq = 1) {
  const num = Math.max(1, Number(seq) || 1);
  return `NARA-${yymmdd}${String(num).padStart(4, '0')}`;
}

function generateBookingCode(date = new Date(), attempt = 0) {
  const yymmdd = getWibYymmdd(date);
  return formatSequentialBookingCode(yymmdd, Math.max(1, Number(attempt) + 1));
}

async function nextSequentialBookingCode(client, date = new Date(), offset = 0) {
  const yymmdd = getWibYymmdd(date);
  const prefix = `NARA-${yymmdd}`;
  const regex = `^${prefix}[0-9]{4}$`;
  const r = await client.query(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(kode_booking FROM 12 FOR 4) AS INTEGER)), 0)::int AS max_seq
     FROM bookings
     WHERE kode_booking ~ $1`,
    [regex]
  );
  const maxSeq = r.rows[0]?.max_seq || 0;
  return formatSequentialBookingCode(yymmdd, maxSeq + 1 + (Number(offset) || 0));
}

const BOOKING_CODE_RE = /\b(NARA-\d{10}|NARA-AC[A-Za-z0-9-]+|AC-[A-HJKMNP-Z2-9]{4}|BK-[A-Za-z0-9-]+)\b/i;

function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/[\s().-]/g, '');
  if (s.startsWith('+62')) s = `0${s.slice(3)}`;
  else if (s.startsWith('62')) s = `0${s.slice(2)}`;
  if (!/^08[1-9]\d{7,10}$/.test(s)) return null;
  return s;
}

const maskPhone = (p) => (p ? `${p.slice(0, 4)}****${p.slice(-2)}` : '');

function maskCustomerName(name) {
  if (!name || typeof name !== 'string') return 'Pelanggan NARA AC';
  const parts = name.trim().split(/\s+/);
  return parts.map((part) => {
    if (part.length <= 2) return `${part[0]}*`;
    return `${part[0]}${'*'.repeat(Math.min(part.length - 2, 4))}${part.slice(-1)}`;
  }).join(' ');
}

function generateFeedbackToken() {
  return crypto.randomBytes(24).toString('hex');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function generateIdempotencyKey() {
  return crypto.randomBytes(16).toString('hex');
}

function getIdempotencyKey(providedKey) {
  if (providedKey && typeof providedKey === 'string' && providedKey.length > 0) {
    return providedKey;
  }
  return generateIdempotencyKey();
}

module.exports = {
  getWibYymmdd,
  formatSequentialBookingCode,
  generateBookingCode,
  nextSequentialBookingCode,
  BOOKING_CODE_RE,
  normalizePhone,
  maskPhone,
  maskCustomerName,
  generateFeedbackToken,
  sha256,
  generateIdempotencyKey,
  getIdempotencyKey,
};

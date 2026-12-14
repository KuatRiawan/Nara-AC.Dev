/**
 * Engine C — unit test aturan kuantil (pure, tanpa DB/AI service).
 * Regresi: label bisnis harus tetap konsisten dengan 6 label cluster Engine C.
 */
const { classifyQuantile, quartileScore } = require('../src/services/segmentationService');

const mk = (id, { recency_hari, frequency, monetary, jeda_hari = null, is_synthetic = true }) => ({
  id, is_synthetic, recency_hari, frequency, monetary, jeda_hari,
});

describe('Engine C quantile classifier', () => {
  test('quartileScore menghasilkan 1..4 dan arah benar', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8];
    const idxLow = values.indexOf(1);
    const idxHigh = values.indexOf(8);
    expect(quartileScore(values, idxHigh, false)).toBe(4);
    // recency: makin kecil makin baik -> skor tinggi
    expect(quartileScore(values, idxLow, true)).toBe(4);
    expect(quartileScore(values, idxHigh, true)).toBe(1);
  });

  test('empty population tidak meleleh', () => {
    expect(quartileScore([], 0, false)).toBe(1);
  });

  test('pelanggan tanpa transaksi dilabeli "Terdaftar Belum Transaksi"', () => {
    const pop = [
      mk(1, { recency_hari: 10, frequency: 5, monetary: 5000000 }),
      mk(2, { recency_hari: -1, frequency: 0, monetary: 0 }),
    ];
    const out = classifyQuantile(pop);
    expect(out.find((p) => p.id === 2).label).toBe('Terdaftar Belum Transaksi');
  });

  test('sering + baru + mahal = Champions; sering tapi lama = Berisiko Hilang', () => {
    const pop = [
      mk(1, { recency_hari: 5, frequency: 9, monetary: 1500000 }),   // champion
      mk(2, { recency_hari: 300, frequency: 8, monetary: 1400000 }), // loyal tapi lama -> at risk
      mk(3, { recency_hari: 60, frequency: 2, monetary: 200000 }),
      mk(4, { recency_hari: 90, frequency: 1, monetary: 150000 }),
      mk(5, { recency_hari: 120, frequency: 1, monetary: 100000 }),
      mk(6, { recency_hari: 200, frequency: 1, monetary: 75000 }),
    ];
    const out = classifyQuantile(pop);
    expect(out.find((p) => p.id === 1).label).toBe('Champions');
    expect(out.find((p) => p.id === 2).label).toBe('Berisiko Hilang');
  });

  test('baru + mahal tapi jarang = Potensial Tinggi', () => {
    const pop = [
      mk(1, { recency_hari: 3, frequency: 1, monetary: 4000000 }), // potensial tinggi
      mk(2, { recency_hari: 100, frequency: 6, monetary: 900000 }),
      mk(3, { recency_hari: 150, frequency: 5, monetary: 700000 }),
      mk(4, { recency_hari: 200, frequency: 4, monetary: 500000 }),
      mk(5, { recency_hari: 250, frequency: 3, monetary: 300000 }),
      mk(6, { recency_hari: 300, frequency: 2, monetary: 100000 }),
    ];
    const out = classifyQuantile(pop);
    expect(out.find((p) => p.id === 1).label).toBe('Potensial Tinggi');
  });

  test('semua label yang dihasilkan adalah 6 label bisnis Engine C', () => {
    const VALID = new Set([
      'Champions', 'Pelanggan Loyal', 'Potensial Tinggi',
      'Pelanggan Potensial', 'Terdaftar Belum Transaksi', 'Berisiko Hilang',
    ]);
    const pop = [
      mk(1, { recency_hari: 1, frequency: 10, monetary: 9000000 }),
      mk(2, { recency_hari: 400, frequency: 1, monetary: 75000 }),
      mk(3, { recency_hari: -1, frequency: 0, monetary: 0 }),
      mk(4, { recency_hari: 20, frequency: 3, monetary: 400000 }),
    ];
    for (const p of classifyQuantile(pop)) expect(VALID.has(p.label)).toBe(true);
  });
});

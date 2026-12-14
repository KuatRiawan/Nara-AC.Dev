/**
 * =========================================================================
 *  SUMBER KEBENARAN HARGA (single source of truth) = PRICELIST RESMI
 *  Mirror manual dari: ai-service/data/PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv
 *  (file yang sama dipakai chatbot RAG untuk menjawab tarif)
 *
 *  Jika harga berubah, update CSV di ai-service DAN file ini agar
 *  chatbot, widget estimasi landing, dan form booking selalu konsisten.
 *
 *  Catatan: baris "PERUSAHAAN" terpisah di CSV tidak dipakai frontend;
 *  tipe properti "kantor" dipetakan ke baris "KANTOR/PERUSAHAAN".
 * =========================================================================
 */

export const PRICELIST = {
  cuci: {
    '0.5-1': {
      rumah: { biasa: 75000, foam: 115000, semioh: 200000, overhaul: 350000 },
      kantor: { biasa: 95000, foam: 150000, semioh: 250000, overhaul: 450000 },
      apartemen: { biasa: 110000, foam: 130000, semioh: 220000, overhaul: 400000 },
    },
    '1.5-2': {
      rumah: { biasa: 100000, foam: 150000, semioh: 230000, overhaul: 400000 },
      kantor: { biasa: 120000, foam: 150000, semioh: 250000, overhaul: 450000 },
      apartemen: { biasa: 135000, foam: 150000, semioh: 240000, overhaul: 450000 },
    },
  },
  instalasi: {
    '0.5-1': {
      rumah: { pasang: 300000, bongkar: 150000 },
      kantor: { pasang: 350000, bongkar: 200000 },
      apartemen: { pasang: 350000, bongkar: 200000 },
    },
    '1.5-2': {
      rumah: { pasang: 350000, bongkar: 150000 },
      kantor: { pasang: 400000, bongkar: 150000 },
      apartemen: { pasang: 400000, bongkar: 150000 },
    },
  },
  freon: {
    '0.5-1': {
      tambah_r32: 45000, isi_r32: 500000,
      tambah_r410: 45000, isi_r410: 500000,
      tambah_r22: 40000, isi_r22: 450000,
    },
    '1.5-2': {
      tambah_r32: 65000, isi_r32: 650000,
      tambah_r410: 65000, isi_r410: 650000,
      tambah_r22: 60000, isi_r22: 630000,
    },
  },
  diagnosa: { ringan: 50000, berat: 100000 },
};

/** Harga cuci per (ukuran PK, tipe properti, tier). */
export function hargaCuci(ukuran = '0.5-1', tempat = 'rumah', tier = 'biasa') {
  return PRICELIST.cuci[ukuran]?.[tempat]?.[tier]
    ?? PRICELIST.cuci['0.5-1']?.rumah?.[tier]
    ?? null;
}

/** Harga pasang/bongkar per (ukuran PK, tipe properti, jenis). */
export function hargaInstalasi(ukuran = '0.5-1', tempat = 'rumah', jenis = 'pasang') {
  return PRICELIST.instalasi[ukuran]?.[tempat]?.[jenis]
    ?? PRICELIST.instalasi['0.5-1']?.rumah?.[jenis]
    ?? null;
}

/** Harga pengecekan/diagnosa ringan atau berat. */
export function hargaDiagnosa(jenis = 'ringan') {
  return PRICELIST.diagnosa[jenis] ?? null;
}

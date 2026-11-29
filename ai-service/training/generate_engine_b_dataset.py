# -*- coding: utf-8 -*-
"""
Generator deterministik dataset transaksi servis AC (Engine B).

Konteks:
    File `data_servis_ac_clean.csv` asli hanya ada di Colab dan tidak ikut ke repo,
    sehingga training Engine B tidak reproducible. Script ini membangkitkan ulang
    dataset yang setara secara statistik dengan prinsip:

    1. Harga dasar diambil PERSIS dari CSV pricelist resmi
       (ai-service/data/PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv)
       -> angka tarif yang dipelajari model selalu konsisten dengan Layer 2 RAG.
    2. Aturan durasi kerja per jenis layanan + komponen tambahan (sparepart,
       freon, tipe AC) dibuat deterministik dengan noise realistis.
    3. random.seed(42) -> hasil run ulang identik (dataset tidak perlu di-commit,
       namun boleh di-commit untuk audit).

Output:
    ai-service/training/data_servis_ac_clean.csv
"""
from __future__ import annotations

import random
from datetime import date, timedelta
from pathlib import Path

import pandas as pd

BASE_DIR = Path(__file__).resolve().parent
PRICELIST_PATH = BASE_DIR.parent / "data" / "PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv"
OUTPUT_PATH = BASE_DIR / "data_servis_ac_clean.csv"

random.seed(42)

N_ROWS = 1200
N_ROWS_DONE_TARGET = int(N_ROWS * 0.88)  # sisanya status non-Ding (Diproses/Batal)

# ----------------------------------------------------------------------------
# 1. Muat pricelist resmi -> dict harga: (ukuran, tempat, jenis) -> int
# ----------------------------------------------------------------------------
pl = pd.read_csv(PRICELIST_PATH)
PRICE = {
    (str(r["UKURAN AC"]).strip(), str(r["TEMPAT"]).strip(), str(r["JENIS"]).strip()): int(r["HARGA"])
    for _, r in pl.iterrows()
}

def price(ukuran: str, tempat: str, jenis: str) -> int | None:
    """Cari harga di pricelist; SEMUA UKURAN/SEMUA LOKASI sebagai fallback."""
    if (ukuran, tempat, jenis) in PRICE:
        return PRICE[(ukuran, tempat, jenis)]
    if (ukuran, "SEMUA LOKASI", jenis) in PRICE:
        return PRICE[(ukuran, "SEMUA LOKASI", jenis)]
    if ("SEMUA UKURAN", tempat, jenis) in PRICE:
        return PRICE[("SEMUA UKURAN", tempat, jenis)]
    return PRICE.get(("SEMUA UKURAN", "SEMUA LOKASI", jenis))

# ----------------------------------------------------------------------------
# 2. Komponen populasi
# ----------------------------------------------------------------------------
TIPE_CUSTOMER = ["Rumah Tangga", "Rumah Tangga", "Rumah Tangga", "Bisnis/Kantor"]

TIPE_AC_BY_CUSTOMER = {
    "Rumah Tangga": ["Split Standard"] * 6 + ["Split Inverter"] * 3 + ["Standing Floor"] * 1,
    "Bisnis/Kantor": ["Cassette"] * 4 + ["Split Inverter"] * 3 + ["Split Standard"] * 2 + ["Standing Floor"] * 1,
}

PK_BY_TIPE_AC = {
    "Split Standard": [0.5, 0.75, 1.0, 1.0, 1.5, 2.0],
    "Split Inverter": [0.75, 1.0, 1.5, 2.0],
    "Cassette": [1.5, 2.0, 3.0],
    "Standing Floor": [2.0, 3.0, 5.0],
}

KELUHAN = ["Cuci Rutin / Berdebu"] * 4 + ["AC Kurang Dingin"] * 3 + \
          ["Bocor Air / Menetes"] * 2 + ["Suara Berisik / Bau"] * 2 + ["AC Mati Total / Error"] * 2

# Layanan utama DITENTUKAN ATURAN dari fitur (seperti praktik teknisi di lapangan),
# bukan acak murni — agar hubungan fitur->biaya/durasi dapat dipelajari model,
# dengan sedikit variasi realistis oleh noise pasar pada bagian harga.
def pilih_jenis_layanan(keluhan: str, usia: int, pk: float) -> str:
    if keluhan == "Cuci Rutin / Berdebu":
        return "CUCI SEMI OVER HOUL" if usia >= 6 else ("CUCI FOAM/SABUN" if usia >= 3 else "CUCI BIASA")
    if keluhan == "AC Kurang Dingin":
        return "CUCI SEMI OVER HOUL" if usia >= 8 else "TAMBAH FREON R32/10PSI"
    if keluhan == "Bocor Air / Menetes":
        return "PENGECEKAN KEBOCORAN FREON BERAT" if usia >= 7 else "PENGECEKAN KEBOCORAN FREON RINGAN"
    if keluhan == "Suara Berisik / Bau":
        return "CUCI SEMI OVER HOUL" if usia >= 5 else "CUCI FOAM/SABUN"
    # AC Mati Total / Error
    return "PERGANTIAN KAPASITOR" if usia >= 4 else "PENGECEKAN BERAT"

# Durasi dasar (menit) per jenis layanan
DURASI_DASAR = {
    "CUCI BIASA": 50, "CUCI FOAM/SABUN": 70, "CUCI SEMI OVER HOUL": 100, "CUCI OVERHOUL": 150,
    "TAMBAH FREON R32/10PSI": 40, "TAMBAH FREON R410/10PSI": 40, "TAMBAH FREON R22/10PSI": 40,
    "ISI ULANG FREON R32/150PSI": 60, "ISI ULANG FREON R410/150PSI": 60, "ISI ULANG FREON R22/150PSI": 60,
    "PENGECEKAN KEBOCORAN FREON RINGAN": 60, "PENGECEKAN KEBOCORAN FREON BERAT": 90,
    "PENGECEKAN KEBOCORAN FREON ULTIMATE": 120, "PENGECEKAN RINGAN": 30, "PENGECEKAN BERAT": 60,
    "PERGANTIAN KAPASITOR": 60, "PERGANTIAN SPAREPART": 120,
}

# Biaya durasi & komponen tambahan
DURASI_TIPE_AC = {"Split Standard": 0, "Split Inverter": 10, "Cassette": 20, "Standing Floor": 25}
SPAREPART_BIAYA = [150_000, 150_000, 350_000, 500_000, 1_000_000]  # kapasitor..sparepart besar
SPAREPART_DURASI = [30, 30, 45, 60, 90]

TEMPAT_BY_CUSTOMER = {"Rumah Tangga": ["RUMAH", "RUMAH", "RUMAH", "APARTEMEN"],
                      "Bisnis/Kantor": ["KANTOR/PERUSAHAAN", "KANTOR/PERUSAHAAN", "APARTEMEN"]}

def ukuran_from_pk(pk: float) -> str:
    return "0,5PK-1PK" if pk <= 1.0 else "1,5PK-2PK"

def mulai_tanggal() -> str:
    d0 = date(2025, 1, 1)
    return str(d0 + timedelta(days=random.randint(0, 329)))

# ----------------------------------------------------------------------------
# 3. Generasi baris
# ----------------------------------------------------------------------------
rows = []
for i in range(1, N_ROWS + 1):
    tipe_customer = random.choice(TIPE_CUSTOMER)
    tipe_ac = random.choice(TIPE_AC_BY_CUSTOMER[tipe_customer])
    pk = random.choice(PK_BY_TIPE_AC[tipe_ac])
    usia = random.randint(0, 12)
    keluhan = random.choice(KELUHAN)
    jenis = pilih_jenis_layanan(keluhan, usia, pk)

    tempat = random.choice(TEMPAT_BY_CUSTOMER[tipe_customer])
    ukuran = ukuran_from_pk(pk)

    # --- Harga dasar dari pricelist resmi ---
    dasar = price(ukuran, tempat, jenis) or 100_000

    # Freon (0/1): mengikuti jenis layanan — deterministik dari fitur
    freon = 1 if (keluhan == "AC Kurang Dingin" and usia < 8) or (keluhan == "Bocor Air / Menetes" and usia >= 7) else 0
    freon_biaya = 0
    if freon:
        f_jenis = "TAMBAH FREON R32/10PSI" if tipe_ac != "Split Inverter" else "TAMBAH FREON R410/10PSI"
        freon_biaya = price("SEMUA UKURAN", "SEMUA LOKASI", f_jenis) or 45_000

    # Sparepart (0/1): deterministik dari keluhan & usia (dengan pengecualian realistis)
    sparepart = 1 if ((keluhan == "AC Mati Total / Error" and usia >= 4) or usia >= 10) else 0
    if sparepart and tipe_ac in ("Split Standard", "Split Inverter"):
        idx_sp = 0 if usia < 10 else random.choice([3, 4])
    elif sparepart:
        idx_sp = 2 if usia < 10 else 3
    else:
        idx_sp = 0
    sparepart_biaya = SPAREPART_BIAYA[idx_sp] if sparepart else 0

    # Noise pasar: +-2% di sekitar harga dasar, dibulatkan ke ribuan
    noise = random.uniform(0.98, 1.02)
    total = int(round((dasar * noise + freon_biaya + sparepart_biaya) / 1000.0) * 1000)

    # --- Durasi ---
    durasi = DURASI_DASAR.get(jenis, 60)
    durasi += DURASI_TIPE_AC[tipe_ac]
    if sparepart:
        durasi += SPAREPART_DURASI[idx_sp]
    if freon:
        durasi += 20
    if pk >= 2.0:
        durasi += 10
    durasi += random.randint(-3, 3)
    durasi = max(25, durasi)

    status = "Done" if i <= N_ROWS_DONE_TARGET else random.choice(["Diproses", "Batal"])
    rating = 5 if (status == "Done" and random.random() < 0.7) else (4 if random.random() < 0.75 else 3)

    rows.append({
        "order_id": f"SRV-2025-{i:05d}",
        "tanggal": mulai_tanggal(),
        "status_pekerjaan": status,
        "tipe_customer": tipe_customer,
        "tipe_ac": tipe_ac,
        "kapasitas_pk": pk,
        "usia_ac_tahun": usia,
        "keluhan_utama": keluhan,
        "penggantian_sparepart": sparepart,
        "freon_ditambahkan": freon,
        "jenis_layanan": jenis,
        "durasi_menit": durasi,
        "total_biaya": total,
        "rating_feedback": rating,
    })

df = pd.DataFrame(rows).sort_values("tanggal").reset_index(drop=True)
df.to_csv(OUTPUT_PATH, index=False)

print(f"Dataset dibuat : {OUTPUT_PATH.name}")
print(f"Total baris    : {len(df)} | Status Done: {(df['status_pekerjaan']=='Done').sum()}")
print(df.head(8).to_string(index=False))

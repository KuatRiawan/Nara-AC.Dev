# -*- coding: utf-8 -*-
"""
Slot-Filling Normalizer & Slot-to-Feature Mapper (Engine A -> Engine B & RAG).
Memetakan entitas bebas hasil IndoBERT NER menjadi:
1. Slot terstruktur sesi percakapan multi-turn.
2. Kontrak tepat 7 fitur wajib Engine B (tabular_estimator_model.pkl).
"""
from __future__ import annotations

import re
from typing import Any

# Kategori valid persis sesuai models/engine_b_metadata.json
VALID_TIPE_CUSTOMER = ("Bisnis/Kantor", "Rumah Tangga")
VALID_TIPE_AC = ("Cassette", "Split Inverter", "Split Standard", "Standing Floor")
VALID_KELUHAN_UTAMA = (
    "AC Kurang Dingin",
    "AC Mati Total / Error",
    "Bocor Air / Menetes",
    "Cuci Rutin / Berdebu",
    "Suara Berisik / Bau",
)

# Slot wajib per intent aktif sebelum eksekusi downstream action
REQUIRED_SLOTS_BY_INTENT: dict[str, list[str]] = {
    "booking": ["LAYANAN_OR_KELUHAN", "PK", "LOKASI"],
    "tanya_status": ["ORDER_ID"],
    "keluhan": ["ORDER_ID", "KELUHAN"],
    "tanya_layanan": [],
    "lainnya": [],
}

RUMAH_KEYWORDS = ("rumah", "kamar", "kmr", "kmar", "ruang tamu", "apartemen", "apart", "apt", "kos", "kost", "kontrakan")
BISNIS_KEYWORDS = ("kantor", "perusahaan", "ruko", "rukan", "toko", "gudang", "pabrik", "klinik", "cafe", "restoran", "gedung")


def normalize_pk(raw_pk: str | float | int | None) -> float | None:
    """Konversi teks PK ('1/2 pk', '0,5 pk', 'setengah pk', '1.5 pk') menjadi float standar."""
    if raw_pk is None:
        return None
    if isinstance(raw_pk, (int, float)):
        val = float(raw_pk)
        return val if 0.25 <= val <= 10.0 else None

    s = str(raw_pk).lower().strip()
    if "setengah" in s or "1/2" in s:
        return 0.5
    m = re.search(r"(\d+(?:[.,]\d+)?)", s)
    if not m:
        return None
    val = float(m.group(1).replace(",", "."))
    return val if 0.25 <= val <= 10.0 else None


def map_lokasi_to_tipe_customer(raw_lokasi: str | None) -> tuple[str, bool]:
    """Petakan teks lokasi ke kategori valid Engine B ('Rumah Tangga' | 'Bisnis/Kantor')."""
    if not raw_lokasi:
        return "Rumah Tangga", True
    low = raw_lokasi.lower()
    if any(k in low for k in BISNIS_KEYWORDS):
        return "Bisnis/Kantor", False
    if any(k in low for k in RUMAH_KEYWORDS):
        return "Rumah Tangga", False
    # Jika hanya nama daerah/kota (mis. 'jakarta timur', 'bekasi', 'tebet'), default aman Rumah Tangga
    return "Rumah Tangga", True


def map_lokasi_to_tempat(raw_lokasi: str | None) -> str:
    """Petakan lokasi ke tier tarif pricelist CSV ('RUMAH' | 'APARTEMEN' | 'KANTOR/PERUSAHAAN')."""
    if not raw_lokasi:
        return "RUMAH"
    low = raw_lokasi.lower()
    if re.search(r"\b(?:apartemen|apartment|apart|apt)\b", low):
        return "APARTEMEN"
    if any(k in low for k in BISNIS_KEYWORDS):
        return "KANTOR/PERUSAHAAN"
    return "RUMAH"


_SYMPTOM_KEYWORDS = (
    "mati", "error", "kedip", "tidak nyala", "ga nyala", "gak nyala", "tdk nyala", "kapasitor", "sparepart",
    "bocor", "netes", "menetes", "berisik", "bunyi", "bau", "apek", "dingin", "dngn", "panas",
)


def detect_pricing_context(
    layanan_list: list[str] | None,
    keluhan_list: list[str] | None,
    lokasi: str | None,
) -> dict[str, Any]:
    """
    Konteks harga tambahan (di luar 7 fitur Engine B) untuk Hybrid Pricelist Guard:
    tier tempat, varian cuci (nama persis di CSV), jenis freon, & flag isi ulang.
    """
    combined = " ".join((layanan_list or []) + (keluhan_list or [])).lower()
    jenis_cuci: str | None = None
    if re.search(r"over\s*h[oa]u?l", combined):
        jenis_cuci = "CUCI SEMI OVER HOUL" if "semi" in combined else "CUCI OVERHOUL"
    elif "foam" in combined or "sabun" in combined:
        jenis_cuci = "CUCI FOAM/SABUN"
    elif "cuci" in combined:
        jenis_cuci = "CUCI BIASA"

    if "r22" in combined:
        freon_jenis = "R22"
    elif "r410" in combined:
        freon_jenis = "R410"
    else:
        freon_jenis = "R32"

    return {
        "tempat": map_lokasi_to_tempat(lokasi),
        "jenis_cuci": jenis_cuci,
        "freon_jenis": freon_jenis,
        "freon_isi_ulang": bool(re.search(r"isi\s*ulang", combined)),
    }


def map_tipe_ac(raw_tipe: str | None) -> tuple[str, bool]:
    """Petakan teks tipe AC ke salah satu dari 4 nilai valid Engine B."""
    if not raw_tipe:
        return "Split Standard", True
    low = raw_tipe.lower()
    if "cassette" in low or "kaset" in low:
        return "Cassette", False
    if "standing" in low or "floor" in low:
        return "Standing Floor", False
    if "inverter" in low:
        return "Split Inverter", False
    if "split" in low or "standard" in low or "standar" in low or "biasa" in low:
        return "Split Standard", False
    return "Split Standard", True


def map_keluhan_and_flags(
    layanan_list: list[str] | None,
    keluhan_list: list[str] | None,
) -> tuple[str, int, int, bool]:
    """
    Petakan entitas LAYANAN & KELUHAN menjadi:
      (keluhan_utama, penggantian_sparepart, freon_ditambahkan, is_default_keluhan)
    """
    combined = " ".join((layanan_list or []) + (keluhan_list or [])).lower().strip()
    if not combined:
        return "Cuci Rutin / Berdebu", 0, 0, True

    freon_flag = 1 if any(k in combined for k in ("freon", "r32", "r410", "r22")) else 0
    sparepart_flag = 1 if any(
        k in combined for k in ("kapasitor", "sparepart", "modul", "kompresor", "pcb", "thermistor", "ganti ")
    ) else 0

    if any(k in combined for k in ("mati", "error", "kedip", "tidak nyala", "ga nyala", "gak nyala", "tdk nyala", "kapasitor", "sparepart")):
        keluhan = "AC Mati Total / Error"
    elif any(k in combined for k in ("bocor", "netes", "menetes")):
        keluhan = "Bocor Air / Menetes"
    elif any(k in combined for k in ("berisik", "bunyi", "bau", "apek")):
        keluhan = "Suara Berisik / Bau"
    elif (
        any(k in combined for k in ("cuci", "overhaul", "overhoul", "foam", "sabun"))
        and not any(k in combined for k in _SYMPTOM_KEYWORDS)
    ):
        # Layanan cuci (+ opsional tambah freon) tidak boleh kolaps ke 'AC Kurang Dingin' (AI-BUG-03)
        keluhan = "Cuci Rutin / Berdebu"
    elif any(k in combined for k in ("dingin", "dngn", "panas", "freon")):
        keluhan = "AC Kurang Dingin"
    else:
        keluhan = "Cuci Rutin / Berdebu"

    return keluhan, sparepart_flag, freon_flag, False


def merge_entities_into_slots(
    existing_slots: dict[str, Any],
    new_entities: dict[str, list[str]],
) -> dict[str, Any]:
    """Menggabungkan entitas baru dari IndoBERT ke slot sesi yang sudah terkumpul."""
    slots = dict(existing_slots)

    for key in ("LAYANAN", "KELUHAN"):
        if key in new_entities and new_entities[key]:
            prev = list(slots.get(key, []))
            for item in new_entities[key]:
                # Abaikan token noise murni angka / kurang dari 2 huruf (mis. '1' dari '1 pk')
                if len(re.sub(r"[^a-zA-Z]", "", item)) < 2:
                    continue
                if item.lower() not in [p.lower() for p in prev]:
                    prev.append(item)
            if prev:
                slots[key] = prev

    if new_entities.get("PK"):
        pk_val = normalize_pk(new_entities["PK"][0])
        if pk_val is not None:
            slots["PK"] = pk_val
            slots["PK_RAW"] = new_entities["PK"][0]

    for single_key in ("TIPE_AC", "LOKASI", "WAKTU", "ORDER_ID"):
        if new_entities.get(single_key):
            val = new_entities[single_key][0]
            slots[single_key] = val.upper() if single_key == "ORDER_ID" else val

    return slots


def get_missing_slots(intent: str, collected_slots: dict[str, Any]) -> list[str]:
    """Mengembalikan daftar slot wajib yang masih kosong untuk intent aktif."""
    required = REQUIRED_SLOTS_BY_INTENT.get(intent, [])
    missing: list[str] = []

    for req in required:
        if req == "LAYANAN_OR_KELUHAN":
            if not collected_slots.get("LAYANAN") and not collected_slots.get("KELUHAN"):
                missing.append("LAYANAN_ATAU_KELUHAN")
        elif req == "KELUHAN":
            if not collected_slots.get("KELUHAN"):
                missing.append("KELUHAN")
        else:
            if not collected_slots.get(req):
                missing.append(req)

    return missing


def build_engine_b_payload(
    collected_slots: dict[str, Any],
    default_usia_ac_tahun: int = 3,
) -> dict[str, Any]:
    """
    Konversi collected_slots menjadi payload persis 7 fitur untuk Engine B
    plus daftar asumsi default (`assumed_defaults`) agar transparan ke pelanggan.
    """
    assumed_defaults: list[str] = []

    tipe_customer, cust_default = map_lokasi_to_tipe_customer(collected_slots.get("LOKASI"))
    if cust_default:
        assumed_defaults.append("tipe_customer")

    tipe_ac, ac_default = map_tipe_ac(collected_slots.get("TIPE_AC"))
    if ac_default:
        assumed_defaults.append("tipe_ac")

    pk_val = normalize_pk(collected_slots.get("PK"))
    if pk_val is None:
        pk_val = 1.0
        assumed_defaults.append("kapasitas_pk")

    usia_ac = collected_slots.get("USIA_AC_TAHUN")
    if usia_ac is None:
        usia_ac = default_usia_ac_tahun
        assumed_defaults.append("usia_ac_tahun")

    keluhan_utama, sparepart_flag, freon_flag, keluhan_default = map_keluhan_and_flags(
        collected_slots.get("LAYANAN"),
        collected_slots.get("KELUHAN"),
    )
    if keluhan_default:
        assumed_defaults.append("keluhan_utama")

    features = {
        "tipe_customer": tipe_customer,
        "tipe_ac": tipe_ac,
        "kapasitas_pk": float(pk_val),
        "usia_ac_tahun": int(usia_ac),
        "keluhan_utama": keluhan_utama,
        "penggantian_sparepart": int(sparepart_flag),
        "freon_ditambahkan": int(freon_flag),
    }
    return {
        "features": features,
        "assumed_defaults": assumed_defaults,
        "pricing_context": detect_pricing_context(
            collected_slots.get("LAYANAN"),
            collected_slots.get("KELUHAN"),
            collected_slots.get("LOKASI"),
        ),
    }


if __name__ == "__main__":
    import json
    from pathlib import Path

    print("=== UJI MULTI-TURN SLOT FILLING & MAPPING KE ENGINE B ===\n")

    # Turn 1: user baru menyebut jenis layanan
    slots = merge_entities_into_slots({}, {"LAYANAN": ["cuci biasa", "tambah freon r32"]})
    print("Turn 1 slots  :", slots)
    print("Missing slots :", get_missing_slots("booking", slots))

    # Turn 2: user melengkapi spesifikasi AC & lokasi
    slots = merge_entities_into_slots(
        slots,
        {"TIPE_AC": ["inverter"], "PK": ["1.5 pk"], "LOKASI": ["apartemen"], "WAKTU": ["besok pagi"]},
    )
    print("\nTurn 2 slots  :", slots)
    print("Missing slots :", get_missing_slots("booking", slots))

    mapped = build_engine_b_payload(slots)
    print("\nPayload 7 Fitur Engine B:")
    print(json.dumps(mapped, indent=2, ensure_ascii=False))

    # Uji langsung ke Engine B .pkl di folder models/
    model_b_path = Path(__file__).resolve().parent / "models" / "tabular_estimator_model_final.pkl"
    meta_b_path = Path(__file__).resolve().parent / "models" / "engine_b_metadata.json"
    if model_b_path.exists() and meta_b_path.exists():
        import joblib
        import pandas as pd
        import engine_b_utils  # noqa: F401  (dibutuhkan joblib untuk deserialisasi ACFeatureEngineer)

        meta_b = json.loads(meta_b_path.read_text(encoding="utf-8"))
        model_b = joblib.load(model_b_path)
        df_in = pd.DataFrame([mapped["features"]])[meta_b["features"]]
        pred = model_b.predict(df_in)[0]
        est_biaya = max(0, int(round(pred[0] / 1000.0) * 1000))
        est_durasi = max(15, int(round(pred[1])))
        print(f"\n[LIVE ENGINE B] Estimasi Biaya: Rp {est_biaya:,}".replace(",", ".") + f" | Durasi: {est_durasi} menit")
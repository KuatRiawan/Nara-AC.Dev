# -*- coding: utf-8 -*-
"""
Pengujian End-to-End Lengkap ai-service NARA AC (FastAPI TestClient).
"""
import os
from fastapi.testclient import TestClient
from main import app


def run_tests():
    api_key = os.getenv("AI_API_KEY", "").strip()
    headers = {"X-AI-API-Key": api_key} if api_key else {}
    with TestClient(app, headers=headers) as client:
        print("=" * 70)
        print("1. GET /health")
        r = client.get("/health")
        assert r.status_code == 200, r.text
        h = r.json()
        print("  ", h)
        assert h["engine_a_indobert_ready"] is True
        assert h["engine_b_ready"] is True
        assert h["engine_c_ready"] is True

        print("\n" + "=" * 70)
        print("2. POST /chat — MULTI-TURN BOOKING (SLOT-FILLING -> AUTO ENGINE B)")
        r1 = client.post("/chat", json={
            "session_id": "test-booking-01",
            "message": "mas mau booking cuci biasa sama tambah freon r32 dong",
            "reset_session": True,
        })
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        print(f"  Turn 1 | intent={d1['intent']} | missing={d1['missing_slots']} | ui_action={d1['ui_action']}")
        print(f"  Reply  : {d1['reply']}")
        assert d1["intent"] == "booking"
        assert "PK" in d1["missing_slots"] and "LOKASI" in d1["missing_slots"]
        assert d1["ui_action"] is None

        # Turn 2: balasan pendek (uji Multi-Turn Guard!)
        r2 = client.post("/chat", json={
            "session_id": "test-booking-01",
            "message": "1.5 pk di apartemen",
        })
        assert r2.status_code == 200, r2.text
        d2 = r2.json()
        print(f"\n  Turn 2 | intent={d2['intent']} (raw={d2['raw_intent']}) | missing={d2['missing_slots']} | ui_action={d2['ui_action']}")
        print(f"  Slots  : {d2['collected_slots']}")
        print(f"  Est B  : {d2['estimation']}")
        print(f"  Reply  : {d2['reply']}")
        assert d2["intent"] == "booking"
        assert d2["missing_slots"] == []
        assert d2["estimation"] is not None
        assert d2["ui_action"] == "OPEN_BOOKING_FORM"

        print("\n" + "=" * 70)
        print("3. POST /chat — TANYA LAYANAN (ENTITY-BOOSTED RAG)")
        r3 = client.post("/chat", json={
            "session_id": "test-rag-01",
            "message": "min brp harga cuci overhaul ac 2 pk untuk kantor?",
            "reset_session": True,
        })
        assert r3.status_code == 200, r3.text
        d3 = r3.json()
        print(f"  intent={d3['intent']} | entities={d3['entities_extracted']} | gen={d3['rag_generator']}")
        print(f"  Reply : {d3['reply']}")
        assert d3["intent"] == "tanya_layanan"

        print("\n" + "=" * 70)
        print("4. POST /chat — MULTI-TURN TANYA STATUS (TANYA ORDER_ID -> BALAS KODE)")
        r4a = client.post("/chat", json={
            "session_id": "test-status-01",
            "message": "kak teknisinya sudah sampai mana ya?",
            "reset_session": True,
        })
        d4a = r4a.json()
        print(f"  Turn 1 | intent={d4a['intent']} | missing={d4a['missing_slots']} | ui_action={d4a['ui_action']}")
        print(f"  Reply  : {d4a['reply']}")
        assert d4a["intent"] == "tanya_status"
        assert d4a["missing_slots"] == ["ORDER_ID"]

        r4b = client.post("/chat", json={
            "session_id": "test-status-01",
            "message": "SRV-2025-00588",
        })
        d4b = r4b.json()
        print(f"\n  Turn 2 | intent={d4b['intent']} (raw={d4b['raw_intent']}) | missing={d4b['missing_slots']} | ui_action={d4b['ui_action']}")
        print(f"  Order  : {d4b['order_info']}")
        print(f"  Reply  : {d4b['reply']}")
        assert d4b["intent"] == "tanya_status"
        assert d4b["missing_slots"] == []
        assert d4b["ui_action"] == "SHOW_ORDER_STATUS"

        print("\n" + "=" * 70)
        print("5. POST /estimate — DIRECT ENGINE B")
        r5 = client.post("/estimate", json={
            "tipe_customer": "Rumah Tangga",
            "tipe_ac": "Split Standard",
            "kapasitas_pk": 1.0,
            "usia_ac_tahun": 3,
            "keluhan_utama": "Cuci Rutin / Berdebu",
            "penggantian_sparepart": 0,
            "freon_ditambahkan": 0,
        })
        assert r5.status_code == 200, r5.text
        print("  ", r5.json())

        print("\n" + "=" * 70)
        print("6. POST /segment — DIRECT ENGINE C")
        for label, payload in [
            ("Loyal/Champions", {"recency_hari": 5, "frequency_total_order": 12, "monetary_total_kotor": 2400000, "rata_rata_jeda_order_hari": 20}),
            ("Baru Daftar (0 order)", {"recency_hari": -1, "frequency_total_order": 0, "monetary_total_kotor": 0, "rata_rata_jeda_order_hari": None}),
        ]:
            r6 = client.post("/segment", json=payload)
            assert r6.status_code == 200, r6.text
            print(f"  [{label}] -> {r6.json()}")

        print("\n" + "=" * 70)
        print("7. POST /predict-intent — EXPRESS BACKEND COMPATIBILITY")
        r7 = client.post("/predict-intent", json={"text": "mau booking servis ac rumah"})
        assert r7.status_code == 200, r7.text
        d7 = r7.json()
        assert d7["status"] == "success"
        assert d7["intent"] == "booking"
        print("  ", d7)

        print("\n=== SEMUA 7 SKENARIO END-TO-END LULUS 100%! ===")


if __name__ == "__main__":
    run_tests()
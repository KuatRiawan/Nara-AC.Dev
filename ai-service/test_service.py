import sys
import unittest
from pathlib import Path
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent))

from main import app, load_engines


class TestAIServiceModular(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_engines()
        cls.client = TestClient(app)

    def test_01_health_endpoint(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ok")
        self.assertTrue(data["engine_a_loaded"])
        self.assertTrue(data["engine_b_loaded"])
        self.assertTrue(data["rag_service_ready"])

    def test_02_chat_intent_booking(self):
        res = self.client.post("/chat", json={"message": "min saya mau pesan servis cuci ac untuk besok"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["intent"], "booking")
        self.assertEqual(data["next_action"], "open_booking")
        self.assertGreater(data["confidence"], 0.5)

    def test_03_chat_intent_tanya_status(self):
        res = self.client.post("/chat", json={"message": "mau tanya status pesanan saya bagaimana ya"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["intent"], "tanya_status")
        self.assertEqual(data["next_action"], "open_status")

    def test_04_chat_intent_keluhan(self):
        res = self.client.post("/chat", json={"message": "ac saya masih bocor netes air padahal baru diservis"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["intent"], "keluhan")
        self.assertEqual(data["next_action"], "open_complaint")

    def test_05_chat_intent_tanya_layanan_rag(self):
        res = self.client.post("/chat", json={"message": "berapa harga cuci biasa 1 pk untuk rumah?"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["intent"], "tanya_layanan")
        self.assertTrue(len(data["reply"]) > 0)
        # RAG should retrieve context items from CSV
        self.assertGreater(data["retrieved_items_count"], 0)

    def test_06_estimate_endpoint(self):
        payload = {
            "tipe_customer": "Rumah Tangga",
            "tipe_ac": "Split Standard",
            "kapasitas_pk": 1.0,
            "usia_ac_tahun": 3,
            "keluhan_utama": "Cuci Rutin / Berdebu",
            "penggantian_sparepart": 0,
            "freon_ditambahkan": 0,
        }
        res = self.client.post("/estimate", json=payload)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "success")
        self.assertGreater(data["estimasi_biaya"], 0)
        self.assertGreater(data["estimasi_durasi_menit"], 0)
        self.assertTrue(data["estimasi_biaya_formatted"].startswith("Rp "))

    def test_07_predict_intent_backward_compat(self):
        res = self.client.post("/predict-intent", json={"text": "halo mau booking teknisi"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["intent"], "booking")
        self.assertFalse(data["fallback"])


if __name__ == "__main__":
    unittest.main()

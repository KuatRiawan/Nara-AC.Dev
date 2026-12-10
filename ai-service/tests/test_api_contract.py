# -*- coding: utf-8 -*-
"""
Contract & Security Tests for NARA AC AI-Service (v3.0.0).
Covers Plan_Kontrak_API_AI_Service_NARA_AC_v3 Fase 1-3:
- X-AI-API-Key auth (401 UNAUTHORIZED) & public /health
- CORS hardening (no wildcard '*' with allow_credentials=True)
- Additive metadata: status='success', model_version='3.0.0', numeric bounds on /estimate
- POST /chat/reset & uniform { error: { code, message, detail }, detail } envelope
"""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

AI_DIR = Path(__file__).resolve().parent.parent
if str(AI_DIR) not in sys.path:
    sys.path.insert(0, str(AI_DIR))

import main  # noqa: E402


class TestAIServiceContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._orig_key = os.environ.get("AI_API_KEY")
        os.environ["AI_API_KEY"] = "test-secret-key-nara"
        cls.client = TestClient(main.app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client.__exit__(None, None, None)
        if cls._orig_key is None:
            os.environ.pop("AI_API_KEY", None)
        else:
            os.environ["AI_API_KEY"] = cls._orig_key

    def _auth(self) -> dict[str, str]:
        return {"X-AI-API-Key": "test-secret-key-nara"}

    def test_health_is_public_without_api_key(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["version"], "3.0.0")

    def test_protected_routes_return_401_without_api_key(self) -> None:
        routes = [
            ("POST", "/predict-intent", {"text": "mau cuci ac"}),
            ("POST", "/chat", {"session_id": "s-auth", "message": "halo"}),
            ("POST", "/chat/reset", {"session_id": "s-auth"}),
            ("DELETE", "/chat/s-auth", None),
            (
                "POST",
                "/estimate",
                {
                    "tipe_customer": "Rumah Tangga",
                    "tipe_ac": "Split Standard",
                    "kapasitas_pk": 1.0,
                    "usia_ac_tahun": 2,
                    "keluhan_utama": "Cuci Rutin / Berdebu",
                },
            ),
            (
                "POST",
                "/segment",
                {
                    "recency_hari": 10,
                    "frequency_total_order": 5,
                    "monetary_total_kotor": 1000000,
                },
            ),
        ]
        for method, path, payload in routes:
            res = self.client.request(method, path, json=payload)
            self.assertEqual(res.status_code, 401, f"{method} {path} should return 401")
            body = res.json()
            self.assertIn("error", body)
            self.assertEqual(body["error"]["code"], "UNAUTHORIZED")
            self.assertIn("detail", body)

    def test_predict_intent_succeeds_with_valid_key(self) -> None:
        res = self.client.post(
            "/predict-intent",
            headers=self._auth(),
            json={"text": "mau booking cuci ac di rumah"},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "success")
        self.assertEqual(body["model_version"], "3.0.0")

    def test_estimate_has_status_string_and_numeric_bounds(self) -> None:
        res = self.client.post(
            "/estimate",
            headers=self._auth(),
            json={
                "tipe_customer": "Rumah Tangga",
                "tipe_ac": "Split Standard",
                "kapasitas_pk": 1.0,
                "usia_ac_tahun": 3,
                "keluhan_utama": "Cuci Rutin / Berdebu",
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "success")
        self.assertIsInstance(body["estimasi_rentang_biaya"], str)
        self.assertIsInstance(body["rentang_durasi_menit"], str)
        self.assertIsInstance(body["estimasi_biaya_min"], int)
        self.assertIsInstance(body["estimasi_biaya_max"], int)
        self.assertIsInstance(body["durasi_menit_min"], int)
        self.assertIsInstance(body["durasi_menit_max"], int)
        self.assertLessEqual(body["estimasi_biaya_min"], body["estimasi_biaya"])
        self.assertGreaterEqual(body["estimasi_biaya_max"], body["estimasi_biaya"])

    def test_segment_returns_status_and_known_label(self) -> None:
        res = self.client.post(
            "/segment",
            headers=self._auth(),
            json={
                "recency_hari": 5,
                "frequency_total_order": 12,
                "monetary_total_kotor": 2400000,
                "rata_rata_jeda_order_hari": 20,
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "success")
        self.assertIn(body["segmen"], main.SEGMENT_RECOMMENDATIONS)

    def test_chat_returns_model_version_and_post_reset(self) -> None:
        res = self.client.post(
            "/chat",
            headers=self._auth(),
            json={"session_id": "tdd-chat-1", "message": "berapa harga cuci ac 1 pk rumah?"},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "success")
        self.assertEqual(body["model_version"], "3.0.0")

        reset_res = self.client.post(
            "/chat/reset",
            headers=self._auth(),
            json={"session_id": "tdd-chat-1"},
        )
        self.assertEqual(reset_res.status_code, 200)
        self.assertTrue(reset_res.json()["reset"])
        self.assertTrue(reset_res.json()["had_previous_session"])

    def test_validation_error_422_uses_uniform_envelope(self) -> None:
        res = self.client.post(
            "/estimate",
            headers=self._auth(),
            json={"tipe_customer": "InvalidType"},
        )
        self.assertEqual(res.status_code, 422)
        body = res.json()
        self.assertIn("error", body)
        self.assertEqual(body["error"]["code"], "VALIDATION_ERROR")
        self.assertIn("detail", body)

    def test_cors_does_not_allow_wildcard_with_credentials(self) -> None:
        cors_mw = [m for m in main.app.user_middleware if m.cls is CORSMiddleware]
        self.assertTrue(cors_mw, "CORSMiddleware must be configured")
        opts = cors_mw[0].kwargs
        self.assertNotIn("*", opts.get("allow_origins", []))

    def test_session_store_supports_redis_backend_with_ttl(self) -> None:
        fake_db: dict[str, str] = {}

        class FakeRedis:
            def get(self, k: str):
                return fake_db.get(k)

            def setex(self, k: str, ttl: int, val: str):
                self.last_ttl = ttl
                fake_db[k] = val

            def delete(self, k: str) -> int:
                return 1 if fake_db.pop(k, None) is not None else 0

        fake_redis = FakeRedis()
        store = main.SessionStore(ttl_seconds=1800, redis_client=fake_redis)
        sess = store.get_or_create("u-redis-1")
        sess["active_intent"] = "booking"
        store.save("u-redis-1", sess)

        self.assertIn("chat:session:u-redis-1", fake_db)
        self.assertEqual(fake_redis.last_ttl, 1800)
        loaded = store.get_or_create("u-redis-1")
        self.assertEqual(loaded["active_intent"], "booking")
        self.assertTrue(store.reset("u-redis-1"))
        self.assertFalse(store.reset("u-redis-1"))


if __name__ == "__main__":
    unittest.main()

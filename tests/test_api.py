import json
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from app.main import app, MAX_QUEUE
from app.engine import STATIC, LIMIT


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = TestClient(app)
        cls.c.__enter__()
        cls.addClassCleanup(cls.c.__exit__, None, None, None)
        cls.input = (STATIC / "examples/e62.jpg").read_bytes()
        cls.headers = {"content-type": "image/jpeg"}

    def setUp(self):
        app.state.rate.clear()

    def post(self, raw=None):
        return self.c.post(
            "/api/v1/predict", content=self.input if raw is None else raw, headers=self.headers
        )

    def test_health(self):
        self.assertTrue(self.c.get("/healthz").json()["ok"])
        self.assertEqual(self.c.get("/readyz").json()["rows"], 1940)

    def test_predict(self):
        r = self.post()
        self.assertEqual(r.status_code, 200)
        matches = r.json()["matches"]
        self.assertEqual(len(matches), 5)
        self.assertEqual(matches[0]["id"], 319)
        self.assertGreaterEqual(matches[0]["similarity"], matches[-1]["similarity"])
        self.assertEqual(r.headers["cache-control"], "no-store")
        self.assertIn("x-request-id", r.headers)

    def test_batch_order(self):
        r = self.c.post(
            "/api/v1/batch",
            files=[
                ("images", (f"{i}.jpg", blob, "image/jpeg"))
                for i, blob in enumerate([self.input, b"bad", self.input])
            ],
        )
        self.assertEqual(r.status_code, 200, r.text)
        rows = r.json()["results"]
        self.assertEqual([r["index"] for r in rows], [0, 1, 2])
        self.assertEqual([r["status"] for r in rows], ["ok", "error", "ok"])
        self.assertEqual(rows[0]["matches"], rows[2]["matches"])

    def test_wrong_count(self):
        for files in [[("wrong", ("wrong", b"x"))], [("images", ("bad", b"x"))] * 9]:
            self.assertEqual(self.c.post("/api/v1/batch", files=files).status_code, 400)

    def test_wrong_mime(self):
        self.assertEqual(self.c.post("/api/v1/predict", content=b"").status_code, 415)

    def test_decode_fail(self):
        for body in [b"", b"not an image", self.input[:90]]:
            self.assertEqual(self.post(body).status_code, 422)
        self.assertEqual(app.state.active, 0)

    def test_size(self):
        self.assertEqual(self.post(b"0" * (LIMIT + 1)).status_code, 413)
        self.assertEqual(self.post(b"0" * (LIMIT + 70000)).status_code, 413)

    def test_rate_limit(self):
        from collections import deque
        import time

        app.state.rate["testclient"] = deque([time.monotonic()] * 60)
        self.assertEqual(self.post().status_code, 429)

    def test_backpressure(self):
        with patch.object(app.state, "active", MAX_QUEUE):
            self.assertEqual(self.post().status_code, 503)

    def test_cross_site(self):
        r = self.c.post(
            "/api/v1/predict",
            headers={**self.headers, "sec-fetch-site": "cross-site"},
            content=self.input,
        )
        self.assertEqual(r.status_code, 403)

    def test_thumbnail_access(self):
        for n in [-1, 1940, 99999]:
            self.assertEqual(self.c.get("/api/v1/reference/" + str(n)).status_code, 404)

    def test_sample_metadata(self):
        from PIL import Image

        for name in (STATIC / "examples").glob("*.jpg"):
            with Image.open(name) as image:
                self.assertFalse(image.getexif())
        self.assertEqual(len(list((STATIC / "examples").glob("*.jpg"))), 3)

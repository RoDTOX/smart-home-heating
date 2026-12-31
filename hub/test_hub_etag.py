"""Unit tests for sh-hub cloud-index.html.gz serving and ETag / 304 Not Modified (PB-142, PB-143)."""
import gzip
import hashlib
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

HUB_DIR = Path(__file__).resolve().parent
if str(HUB_DIR) not in sys.path:
    sys.path.insert(0, str(HUB_DIR))

import server as hub_server  # noqa: E402


def _make_gz(label: str, pad_bytes: int = 0) -> bytes:
    body = f"<!doctype html><html><body>{label}{'x' * pad_bytes}</body></html>".encode("utf-8")
    return gzip.compress(body, compresslevel=6)


class HubEtagAndSplitUiTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self._tmp.name)
        self.ota_dir = self.data_dir / "ota"
        self.ota_dir.mkdir(parents=True, exist_ok=True)
        self.admin_token = "test-admin-token-123"
        self.srv = hub_server.make_server("127.0.0.1", 0, self.data_dir, self.admin_token)
        self.port = self.srv.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self._thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        conn = getattr(getattr(self.srv, "hub_db", None), "_conn", None)
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
        self._tmp.cleanup()

    def _get(self, path: str, headers: dict[str, str] | None = None):
        req = urllib.request.Request(f"{self.base}{path}", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except urllib.error.HTTPError as err:
            try:
                return err.code, dict(err.headers.items()), err.read()
            finally:
                err.close()

    def _upload(self, fname: str, payload: bytes):
        req = urllib.request.Request(
            f"{self.base}/api/admin/ota/upload?file={fname}",
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {self.admin_token}",
                "Content-Length": str(len(payload)),
                "Content-Type": "application/octet-stream",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            try:
                return err.code, err.read().decode("utf-8")
            finally:
                err.close()

    def test_root_prefers_cloud_ui_and_falls_back_to_esp32_ui(self):
        esp_gz = _make_gz("esp32-lite")
        cloud_gz = _make_gz("cloud-full")
        (self.ota_dir / "index.html.gz").write_bytes(esp_gz)

        code, hdrs, body = self._get("/")
        self.assertEqual(code, 200)
        self.assertEqual(body, esp_gz)
        self.assertEqual(hdrs.get("Cache-Control"), "no-cache")
        self.assertEqual(hdrs.get("Vary"), "Accept-Encoding")
        self.assertTrue(hdrs.get("ETag", "").startswith('W/"'))

        (self.ota_dir / "cloud-index.html.gz").write_bytes(cloud_gz)
        code, hdrs_cloud, body_cloud = self._get("/")
        self.assertEqual(code, 200)
        self.assertEqual(body_cloud, cloud_gz)
        self.assertNotEqual(hdrs_cloud.get("ETag"), hdrs.get("ETag"))

        code_ota, _, body_ota = self._get("/ota/index.html.gz")
        self.assertEqual(code_ota, 200)
        self.assertEqual(body_ota, esp_gz)

    def test_etag_304_variants_and_invalidation(self):
        v1 = _make_gz("cloud-v1")
        v2 = _make_gz("cloud-v2-changed")
        (self.ota_dir / "cloud-index.html.gz").write_bytes(v1)
        raw_hex = hashlib.sha256(v1).hexdigest()[:16]
        expected_etag = f'W/"{raw_hex}"'

        code, hdrs, body = self._get("/")
        self.assertEqual(code, 200)
        self.assertEqual(hdrs.get("ETag"), expected_etag)
        self.assertEqual(body, v1)

        for inm in (
            expected_etag,
            f'"{raw_hex}"',
            f'"0000000000000000", {expected_etag}',
            "*",
        ):
            code304, hdrs304, body304 = self._get("/", {"If-None-Match": inm})
            self.assertEqual(code304, 304, f"Expected 304 for {inm}")
            self.assertEqual(body304, b"")
            self.assertEqual(hdrs304.get("ETag"), expected_etag)

        code_miss, _, body_miss = self._get("/", {"If-None-Match": '"deadbeefdeadbeef"'})
        self.assertEqual(code_miss, 200)
        self.assertEqual(body_miss, v1)

        # Replace file (ensure different content/size and mtime_ns)
        (self.ota_dir / "cloud-index.html.gz").write_bytes(v2)
        st = (self.ota_dir / "cloud-index.html.gz").stat()
        os.utime(self.ota_dir / "cloud-index.html.gz", ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
        code_new, hdrs_new, body_new = self._get("/", {"If-None-Match": expected_etag})
        self.assertEqual(code_new, 200)
        self.assertEqual(body_new, v2)
        self.assertNotEqual(hdrs_new.get("ETag"), expected_etag)

    def test_admin_upload_accepts_large_cloud_bundle_and_rejects_bad_gzip(self):
        # > 280 KB incompressible gzip payload (must be accepted for cloud-index.html.gz)
        big_gz = gzip.compress(b"<!doctype html>" + os.urandom(300_000), compresslevel=1)
        self.assertGreater(len(big_gz), 286_720)
        code, _ = self._upload("cloud-index.html.gz", big_gz)
        self.assertEqual(code, 200)

        bad_code, _ = self._upload("cloud-index.html.gz", b"not-gzip-at-all")
        self.assertEqual(bad_code, 400)


if __name__ == "__main__":
    unittest.main()

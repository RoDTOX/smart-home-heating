"""Regression tests for sh-hub /api/devices/<id>/api/ota/status and ota_pending key handling (PB-149)."""
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

HUB_DIR = Path(__file__).resolve().parent
if str(HUB_DIR) not in sys.path:
    sys.path.insert(0, str(HUB_DIR))

import server as hub_server  # noqa: E402


class HubOtaStatusTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self._tmp.name)
        (self.data_dir / "ota").mkdir(parents=True, exist_ok=True)
        self.admin_token = "test-admin-token-ota"
        self.srv = hub_server.make_server("127.0.0.1", 0, self.data_dir, self.admin_token)
        self.port = self.srv.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self._thread.start()

        user, err = self.srv.hub_db.create_user("ota-test@example.com", "strongpass123", "Tester")
        self.assertIsNone(err)
        self.user = user
        self.sess = self.srv.hub_db.create_session(user["id"])
        self.dev_id = "dev_ota_test_01"
        now_ts = int(time.time())
        ota_payload = json.dumps({
            "currentVersion": "26.12.31.01",
            "uiVersion": "26.12.31.01",
            "checkEnabled": True,
            "autoInstall": True,
            "state": "idle",
            "progressPct": 0,
            "updateAvailable": False,
            "uiOnlyUpdate": False,
            "critical": False,
            "latestVersion": "26.12.31.01",
            "latestUiVersion": "26.12.31.01",
            "hasChecked": True,
            "lastCheckSecAgo": 120,
            "lastError": "",
            "canStartOta": True,
            "quietReason": "",
        })
        with self.srv.hub_db._lock:
            self.srv.hub_db._conn.execute(
                "INSERT INTO devices (id, mac, name, fw_version, token_hash, last_seen_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (self.dev_id, "AA:BB:CC:DD:EE:01", "Test Board", "26.12.31.01", "hash", now_ts, "2026-12-31T00:00:00Z"),
            )
            self.srv.hub_db._conn.execute(
                "INSERT INTO device_members (device_id, user_id, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?)",
                (self.dev_id, user["id"], "owner", "test", "2026-12-31T00:00:00Z"),
            )
            self.srv.hub_db._conn.execute(
                "INSERT INTO device_snapshots (device_id, key, payload, updated_at) VALUES (?, ?, ?, ?)",
                (self.dev_id, "ota", ota_payload, now_ts),
            )
            self.srv.hub_db._conn.commit()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        try:
            self.srv.hub_db._conn.close()
        except Exception:
            pass
        self._tmp.cleanup()

    def _get_ota_status(self) -> dict:
        req = urllib.request.Request(
            f"{self.base}/api/devices/{self.dev_id}/api/ota/status",
            headers={"Cookie": f"{hub_server.SESSION_COOKIE}={self.sess}"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            return json.loads(resp.read().decode("utf-8"))

    def test_admin_camel_case_ota_pending_does_not_500(self):
        # Legacy camelCase keys previously triggered KeyError: 'hb_gen'
        with self.srv.cmd_lock:
            self.srv.ota_hb_gen[self.dev_id] = 1
            self.srv.ota_pending[self.dev_id] = {
                "state": "checking",
                "hbGen": 1,
                "expiresAt": time.time() + 30,
            }
        data = self._get_ota_status()
        self.assertEqual(data["state"], "checking")
        self.assertEqual(data["currentVersion"], "26.12.31.01")
        self.assertTrue(data["checkEnabled"])
        self.assertTrue(data["autoInstall"])

        # Advancing heartbeat generation clears pending and returns board idle status
        with self.srv.cmd_lock:
            self.srv.ota_hb_gen[self.dev_id] = 2
        data2 = self._get_ota_status()
        self.assertEqual(data2["state"], "idle")

    def test_snake_case_ota_pending_and_admin_action(self):
        req = urllib.request.Request(
            f"{self.base}/api/admin/devices/{self.dev_id}/action",
            data=json.dumps({"action": "ota_check"}).encode("utf-8"),
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.admin_token}",
            },
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
        with self.srv.cmd_lock:
            pend = self.srv.ota_pending[self.dev_id]
            self.assertIn("hb_gen", pend)
            self.assertIn("expires_at", pend)
            self.assertNotIn("hbGen", pend)
            self.assertNotIn("expiresAt", pend)
        data = self._get_ota_status()
        self.assertEqual(data["state"], "checking")

        with self.srv.cmd_lock:
            self.srv.ota_pending[self.dev_id]["expires_at"] = time.time() - 5
        data_after = self._get_ota_status()
        self.assertEqual(data_after["state"], "idle")


if __name__ == "__main__":
    unittest.main()

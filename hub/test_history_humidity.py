import sqlite3
import tempfile
import time
import unittest
from pathlib import Path

from hub.db import HubDB


class HistoryHumidityTests(unittest.TestCase):
    def _create_device(self, db: HubDB, device_id: str = "dev_test_rh") -> None:
        with db._lock:
            db._conn.execute(
                "INSERT INTO devices(id, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (device_id, "AA:BB:CC:DD:EE:01", "Test", "hash", "2027-01-01T00:00:00Z"),
            )
            db._conn.commit()

    def test_records_and_serves_humidity_24h_and_5d(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = HubDB(tmp)
            try:
                self._create_device(db)
                now = int(time.time())
                base = (now // 1800) * 1800 - 600
                snaps1 = {
                    "zones": {
                        "outdoorTemp": 0.2,
                        "zones": [
                            {"id": 1, "currentTemp": 22.4, "humidity": 63.4, "sensorValid": True},
                            {"id": 2, "currentTemp": 23.0, "hum": 60.0, "sensorValid": True},
                            {"id": 3, "currentTemp": 22.1, "humidity": 150.0, "sensorValid": True},
                            {"id": 4, "currentTemp": 21.8, "humidity": 65.0, "sensorValid": False},
                        ],
                    },
                    "boilerStatus": {"boilerOn": True},
                }
                snaps2 = {
                    "zones": {
                        "outdoorTemp": 0.0,
                        "zones": [
                            {"id": 1, "currentTemp": 22.5, "humidity": 65.0, "sensorValid": True},
                            {"id": 2, "currentTemp": 23.1, "hum": 62.0, "sensorValid": True},
                        ],
                    },
                    "boilerStatus": {"boilerOn": False},
                }
                with db._lock:
                    db._record_history_sample("dev_test_rh", snaps1, base)
                    db._record_history_sample("dev_test_rh", snaps2, base + 300)
                    db._conn.commit()

                h24 = db.get_device_history("dev_test_rh", "24h")
                self.assertEqual(len(h24["points"]), 2)
                self.assertEqual(h24["humidities"][0], [63, 60, 0, 0, 0, 0, 0, 0])
                self.assertEqual(h24["humidities"][1], [65, 62, 0, 0, 0, 0, 0, 0])

                h5d = db.get_device_history("dev_test_rh", "5d")
                self.assertEqual(len(h5d["points"]), 1)
                self.assertEqual(h5d["humidities"][0], [64, 61, 0, 0, 0, 0, 0, 0])

                # Real board snapshot shape: humidity lives in `ble.sensors` keyed by `sensorMac`
                snaps_ble = {
                    "zones": {
                        "outdoorTemp": 0.1,
                        "zones": [
                            {"id": 1, "currentTemp": 22.4, "sensorMac": "A4:C1:38:A4:C1:DD", "sensorValid": True},
                            {"id": 2, "currentTemp": 23.0, "sensor": "BLE-0F44", "sensorValid": True},
                        ],
                    },
                    "ble": {
                        "sensors": [
                            {"mac": "a4:c1:38:a4:c1:dd", "name": "BLE-C1DD", "hum": 63.1},
                            {"mac": "A4:C1:38:94:0F:44", "name": "BLE-0F44", "hum": 61.3},
                        ],
                    },
                    "boilerStatus": {"boilerOn": False},
                }
                with db._lock:
                    db._record_history_sample("dev_test_rh", snaps_ble, base + 600)
                    db._conn.commit()
                h24_ble = db.get_device_history("dev_test_rh", "24h")
                self.assertEqual(h24_ble["humidities"][2], [63, 61, 0, 0, 0, 0, 0, 0])
            finally:
                db._conn.close()

    def test_migrates_legacy_device_history_without_h_columns(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "hub.db"
            conn = sqlite3.connect(str(db_path))
            conn.execute(
                """
                CREATE TABLE device_history (
                    device_id TEXT NOT NULL,
                    bucket_ts INTEGER NOT NULL,
                    z1 REAL NOT NULL DEFAULT 0,
                    z2 REAL NOT NULL DEFAULT 0,
                    z3 REAL NOT NULL DEFAULT 0,
                    z4 REAL NOT NULL DEFAULT 0,
                    z5 REAL NOT NULL DEFAULT 0,
                    z6 REAL NOT NULL DEFAULT 0,
                    z7 REAL NOT NULL DEFAULT 0,
                    z8 REAL NOT NULL DEFAULT 0,
                    outdoor REAL NOT NULL DEFAULT -100,
                    flags INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (device_id, bucket_ts)
                )
                """
            )
            conn.commit()
            conn.close()

            db = HubDB(tmp)
            try:
                with db._lock:
                    cols = {r["name"] for r in db._conn.execute("PRAGMA table_info(device_history)").fetchall()}
                for i in range(1, 9):
                    self.assertIn(f"h{i}", cols)
            finally:
                db._conn.close()


if __name__ == "__main__":
    unittest.main()

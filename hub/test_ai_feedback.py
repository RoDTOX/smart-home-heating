"""Unit tests for sh-hub per-device AI feedback cache, quota, and JSON parser."""

import os
import sys
import tempfile
import unittest

HUB_DIR = os.path.dirname(os.path.abspath(__file__))
if HUB_DIR not in sys.path:
    sys.path.insert(0, HUB_DIR)

import db as hub_db  # noqa: E402
import server as hub_server  # noqa: E402


class ParseAiFeedbackJsonTests(unittest.TestCase):
    def test_clean_json_parses_and_sanitizes(self):
        raw = (
            '{"summary":"  Sistem stabil, Z1 cere atenție.  ",'
            '"items":['
            '{"severity":"action","title":"  Z1 lent  ","badge":"Z1","detail":" +0.1C/h ",'
            '"checks":["Verifică debitmetrul","Verifică actuatorul","Check 3","Check 4"]},'
            '{"severity":"UNKNOWN","title":"Curba meteo","detail":"Scade panta cu 5%."},'
            '{"severity":"positive","title":"Z2 echilibrată","detail":"Menține ținta exact."}'
            ']}'
        )
        out = hub_server.parse_ai_feedback_json(raw)
        self.assertIsNotNone(out)
        self.assertEqual(out["summary"], "Sistem stabil, Z1 cere atenție.")
        self.assertEqual(len(out["items"]), 3)
        self.assertEqual(out["items"][0]["severity"], "action")
        self.assertEqual(len(out["items"][0]["checks"]), 3)
        self.assertEqual(out["items"][1]["severity"], "watch")
        self.assertEqual(out["items"][2]["severity"], "positive")

    def test_markdown_fenced_json(self):
        raw = (
            "Iată analiza:\n```json\n"
            '{"summary":"Consum optim.","items":[{"severity":"positive","title":"OK","detail":"Totul bine."}]}'
            "\n```\nSper că ajută."
        )
        out = hub_server.parse_ai_feedback_json(raw)
        self.assertIsNotNone(out)
        self.assertEqual(out["summary"], "Consum optim.")
        self.assertEqual(out["items"][0]["title"], "OK")

    def test_malformed_or_incomplete_returns_none(self):
        self.assertIsNone(hub_server.parse_ai_feedback_json(""))
        self.assertIsNone(hub_server.parse_ai_feedback_json("not json at all"))
        self.assertIsNone(hub_server.parse_ai_feedback_json('{"summary":"Only summary"}'))
        self.assertIsNone(hub_server.parse_ai_feedback_json('{"summary":"OK","items":[]}'))
        self.assertIsNone(hub_server.parse_ai_feedback_json('{"summary":"OK","items":[{"title":"No detail"}]}'))


class HubDbAiFeedbackTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmpdir.name, "hub.sqlite")
        self.database = hub_db.HubDB(self.db_path)

    def tearDown(self):
        self.database._conn.close()
        self.tmpdir.cleanup()

    def test_weekly_rolling_quota_and_device_isolation(self):
        base = 1_800_000_000
        # Empty initial state
        st0 = self.database.get_ai_feedback_state("dev_a", now_ts=base)
        self.assertIsNone(st0["report"])
        self.assertEqual(st0["quota"]["used"], 0)
        self.assertEqual(st0["quota"]["limit"], 2)
        self.assertEqual(st0["quota"]["remaining"], 2)
        self.assertIsNone(st0["quota"]["nextResetAt"])

        # First save on dev_a
        st1 = self.database.save_ai_feedback_report(
            "dev_a",
            "u1",
            "gemini-3.5-flash-lite",
            "Raport 1",
            [{"severity": "watch", "title": "T1", "detail": "D1"}],
            now_ts=base,
        )
        self.assertEqual(st1["quota"]["used"], 1)
        self.assertEqual(st1["quota"]["remaining"], 1)
        self.assertIsNone(st1["quota"]["nextResetAt"])
        self.assertEqual(st1["report"]["summary"], "Raport 1")

        # dev_b is isolated
        stb = self.database.get_ai_feedback_state("dev_b", now_ts=base + 10)
        self.assertEqual(stb["quota"]["used"], 0)
        self.assertEqual(stb["quota"]["remaining"], 2)
        self.assertIsNone(stb["report"])

        # Second save on dev_a hits limit 2/2
        st2 = self.database.save_ai_feedback_report(
            "dev_a",
            "u1",
            "gemini-3.5-flash-lite",
            "Raport 2",
            [{"severity": "positive", "title": "T2", "detail": "D2"}],
            now_ts=base + 3600,
        )
        self.assertEqual(st2["quota"]["used"], 2)
        self.assertEqual(st2["quota"]["remaining"], 0)
        self.assertEqual(st2["quota"]["nextResetAt"], base + 7 * 86400)
        self.assertEqual(st2["report"]["summary"], "Raport 2")

        # After 7 days + 1s from first report, 1 slot opens
        st3 = self.database.get_ai_feedback_state("dev_a", now_ts=base + 7 * 86400 + 1)
        self.assertEqual(st3["quota"]["used"], 1)
        self.assertEqual(st3["quota"]["remaining"], 1)
        self.assertIsNone(st3["quota"]["nextResetAt"])

    def test_prunes_beyond_ten_reports(self):
        base = 1_800_000_000
        for i in range(13):
            self.database.save_ai_feedback_report(
                "dev_prune",
                "u1",
                "m",
                f"R{i}",
                [{"severity": "watch", "title": f"T{i}", "detail": "D"}],
                now_ts=base + i * 60,
            )
        cnt = self.database._conn.execute(
            "SELECT COUNT(*) AS n FROM ai_feedback_reports WHERE device_id = 'dev_prune'"
        ).fetchone()["n"]
        self.assertEqual(cnt, 10)
        latest = self.database.get_ai_feedback_state("dev_prune", now_ts=base + 13 * 60)["report"]
        self.assertEqual(latest["summary"], "R12")

    def test_sync_device_name_from_board(self):
        self.database._conn.execute(
            "INSERT INTO devices (id, serial, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ("dev_sync1", "SER1", "AA:BB:CC:DD:EE:01", "Old Name", "tok1", 1_800_000_000),
        )
        self.database._conn.commit()
        # Reject empty / too-long names
        self.assertFalse(self.database.sync_device_name_from_board("dev_sync1", "   "))
        self.assertFalse(self.database.sync_device_name_from_board("dev_sync1", "X" * 33))
        # Accept valid name and strip control/quote chars
        self.assertTrue(self.database.sync_device_name_from_board("dev_sync1", '  "Acasă\\n"  '))
        row = self.database._conn.execute("SELECT name FROM devices WHERE id = 'dev_sync1'").fetchone()
        self.assertEqual(row["name"], "Acasăn")
        # Valid clean name update
        self.assertTrue(self.database.sync_device_name_from_board("dev_sync1", "Otopeni Casa"))
        # No-op when unchanged
        self.assertFalse(self.database.sync_device_name_from_board("dev_sync1", "Otopeni Casa"))


if __name__ == "__main__":
    unittest.main()

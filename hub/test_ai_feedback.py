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

    def test_multi_tenant_device_isolation_and_release_cleanup(self):
        base = 1_800_000_000
        user_a, err_a = self.database.create_user("owner.a@example.test", "StrongPassA1!", "Owner A")
        user_b, err_b = self.database.create_user("owner.b@example.test", "StrongPassB2!", "Owner B")
        self.assertIsNone(err_a)
        self.assertIsNone(err_b)

        self.database._conn.execute(
            "INSERT INTO devices (id, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("dev_tga", "AA:BB:CC:DD:EE:11", "Tg-Jiu", "tok_a", base),
        )
        self.database._conn.execute(
            "INSERT INTO devices (id, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("dev_otb", "AA:BB:CC:DD:EE:22", "Otopeni", "tok_b", base),
        )
        self.database._conn.execute(
            "INSERT INTO device_members (device_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)",
            ("dev_tga", user_a["id"], base),
        )
        self.database._conn.execute(
            "INSERT INTO device_members (device_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)",
            ("dev_otb", user_b["id"], base),
        )
        self.database._conn.execute(
            "INSERT INTO device_snapshots (device_id, key, payload, updated_at) VALUES (?, 'zones', '{\"z\":1}', ?)",
            ("dev_tga", base),
        )
        self.database._conn.execute(
            "INSERT INTO device_snapshots (device_id, key, payload, updated_at) VALUES (?, 'zones', '{\"z\":2}', ?)",
            ("dev_otb", base),
        )
        self.database._conn.execute(
            "INSERT INTO device_history (device_id, bucket_ts, z1, outdoor, flags) VALUES (?, ?, 22.1, 4.0, 1)",
            ("dev_tga", base),
        )
        self.database._conn.execute(
            "INSERT INTO device_history (device_id, bucket_ts, z1, outdoor, flags) VALUES (?, ?, 21.4, 6.2, 0)",
            ("dev_otb", base),
        )
        self.database._conn.commit()

        self.database.save_ai_feedback_report(
            "dev_tga",
            user_a["id"],
            "gemini-test",
            "Raport Tg-Jiu",
            [{"severity": "action", "title": "Z1 Tg-Jiu", "detail": "Secret A"}],
            now_ts=base,
        )
        self.database.save_ai_feedback_report(
            "dev_otb",
            user_b["id"],
            "gemini-test",
            "Raport Otopeni",
            [{"severity": "positive", "title": "Z1 Otopeni", "detail": "Secret B"}],
            now_ts=base + 5,
        )

        # Cross-tenant role checks must fail closed
        self.assertEqual(self.database.get_user_device_role(user_a["id"], "dev_tga"), "owner")
        self.assertEqual(self.database.get_user_device_role(user_b["id"], "dev_otb"), "owner")
        self.assertIsNone(self.database.get_user_device_role(user_a["id"], "dev_otb"))
        self.assertIsNone(self.database.get_user_device_role(user_b["id"], "dev_tga"))

        # AI feedback reports remain strictly isolated per device
        fb_a = self.database.get_ai_feedback_state("dev_tga", now_ts=base + 10)
        fb_b = self.database.get_ai_feedback_state("dev_otb", now_ts=base + 10)
        self.assertEqual(fb_a["report"]["summary"], "Raport Tg-Jiu")
        self.assertEqual(fb_b["report"]["summary"], "Raport Otopeni")

        # Releasing dev_tga wipes its snapshots, history, and AI reports; dev_otb stays intact
        self.assertTrue(self.database.release_device("dev_tga"))
        self.assertIsNone(self.database.get_device_snapshot("dev_tga", "zones"))
        self.assertEqual(
            self.database._conn.execute(
                "SELECT COUNT(*) AS n FROM device_history WHERE device_id = 'dev_tga'"
            ).fetchone()["n"],
            0,
        )
        self.assertIsNone(self.database.get_ai_feedback_state("dev_tga", now_ts=base + 20)["report"])

        self.assertEqual(self.database.get_device_snapshot("dev_otb", "zones"), '{"z":2}')
        self.assertEqual(
            self.database._conn.execute(
                "SELECT COUNT(*) AS n FROM device_history WHERE device_id = 'dev_otb'"
            ).fetchone()["n"],
            1,
        )
        self.assertEqual(
            self.database.get_ai_feedback_state("dev_otb", now_ts=base + 20)["report"]["summary"],
            "Raport Otopeni",
        )


if __name__ == "__main__":
    unittest.main()

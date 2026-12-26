#!/usr/bin/env python3
"""Unit & HTTP integration tests for SmartHeating Cloud Hub (Etapa 3B-1)."""

import gzip
import http.client
import http.cookiejar
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "hub"))

import server as hub_server  # noqa: E402
import crypto_v1  # noqa: E402
import db as hub_db  # noqa: E402


class HttpClient:
    def __init__(self, base_url: str):
        self.base_url = base_url
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))

    def request(self, method: str, path: str, body=None, headers: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        hdrs = {"Content-Type": "application/json"} if body is not None else {}
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(self.base_url + path, data=data, method=method, headers=hdrs)
        try:
            with self.opener.open(req, timeout=5) as resp:
                raw = resp.read()
                return resp.status, json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read()
            return e.code, json.loads(raw.decode("utf-8")) if raw else {}


class TestHubSaaS(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp.name)
        (self.data_dir / "ota").mkdir(parents=True, exist_ok=True)
        # Seed gzipped webapp index
        with gzip.open(self.data_dir / "ota" / "index.html.gz", "wb") as gz:
            gz.write(b"<!doctype html><html><body>SmartHeating UI</body></html>")

        self.srv = hub_server.make_server("127.0.0.1", 0, self.data_dir, admin_token="test-admin-tok")
        self.port = self.srv.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.srv.hub_db.close()
        self.tmp.cleanup()

    def test_hub_mode_and_gzip_index(self):
        c = HttpClient(self.base_url)
        code, data = c.request("GET", "/api/hub/mode")
        self.assertEqual(code, 200)
        self.assertEqual(data["mode"], "cloud")
        self.assertIs(data["smtpConfigured"], False)

        req = urllib.request.Request(self.base_url + "/")
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("Content-Encoding"), "gzip")
            raw = gzip.decompress(resp.read())
            self.assertIn(b"SmartHeating UI", raw)

        guide_req = urllib.request.Request(self.base_url + "/guide")
        with urllib.request.urlopen(guide_req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertIn("text/html", resp.headers.get("Content-Type", ""))
            body = resp.read().decode("utf-8")
            self.assertIn("SmartHeating", body)
            self.assertIn("smartheating.local", body)
            self.assertIn("TelinkMiFlasher", body)

    def test_auth_register_login_and_password_reset(self):
        a = HttpClient(self.base_url)
        code, reg = a.request("POST", "/api/auth/register", {"email": "Owner@Example.com", "password": "secretpassword1", "name": "Bogdan"})
        self.assertEqual(code, 201)
        self.assertEqual(reg["user"]["role"], "superadmin")

        code, me = a.request("GET", "/api/auth/me")
        self.assertEqual(code, 200)
        self.assertEqual(me["user"]["email"], "owner@example.com")

        # Second user is normal user
        b = HttpClient(self.base_url)
        code, reg_b = b.request("POST", "/api/auth/register", {"email": "tata@example.com", "password": "secretpassword2", "name": "Tata"})
        self.assertEqual(code, 201)
        self.assertEqual(reg_b["user"]["role"], "user")

        # Password reset flow via DB token
        reset_code, _ = self.srv.hub_db.create_reset_token("owner@example.com")
        self.assertIsNotNone(reset_code)
        code, r_ok = a.request("POST", "/api/auth/reset", {"email": "owner@example.com", "code": reset_code, "newPassword": "newpassword123"})
        self.assertEqual(code, 200)

        # Old session invalidated
        code, _ = a.request("GET", "/api/auth/me")
        self.assertEqual(code, 401)

        # Old password rejected, new password works
        code, _ = a.request("POST", "/api/auth/login", {"email": "owner@example.com", "password": "secretpassword1"})
        self.assertEqual(code, 401)
        code, _ = a.request("POST", "/api/auth/login", {"email": "owner@example.com", "password": "newpassword123"})
        self.assertEqual(code, 200)

    def test_pairing_single_delivery_isolation_sharing_and_heartbeat(self):
        owner = HttpClient(self.base_url)
        tata = HttpClient(self.base_url)
        stranger = HttpClient(self.base_url)

        owner.request("POST", "/api/auth/register", {"email": "bogdan@example.com", "password": "password123", "name": "Bogdan"})
        tata.request("POST", "/api/auth/register", {"email": "tata@example.com", "password": "password123", "name": "Tata"})
        stranger.request("POST", "/api/auth/register", {"email": "stranger@example.com", "password": "password123", "name": "Stranger"})

        # ESP32 starts pairing (with lanIp)
        esp = HttpClient(self.base_url)
        code, start = esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:11:22:33", "name": "SmartHeating", "fwVersion": "1.12.16.08", "lanIp": "192.168.1.99"})
        self.assertEqual(code, 200)
        pair_code = start["code"]
        secret = start["claimSecret"]
        self.assertEqual(len(pair_code), 6)

        # Poll before claim -> pending
        code, poll1 = esp.request("POST", "/api/device/pair/poll", {"code": pair_code, "claimSecret": secret})
        self.assertEqual(code, 200)
        self.assertEqual(poll1["status"], "pending")

        # Verify owner email token works (non-blocking, single-use)
        owner_uid = owner.request("GET", "/api/auth/me")[1]["user"]["id"]
        vtok = self.srv.hub_db.create_verify_token(owner_uid)
        code, vres = owner.request("POST", "/api/auth/verify", {"token": vtok})
        self.assertEqual(code, 200)
        self.assertTrue(vres["user"]["emailVerified"])
        code, _ = owner.request("POST", "/api/auth/verify", {"token": vtok})
        self.assertEqual(code, 400)

        # Owner claims directly by hardware serial SH-112233 (no temporary code needed)
        code, claim = owner.request("POST", "/api/devices/claim", {"code": "SH-112233", "name": "Casa Bucuresti"})
        self.assertEqual(code, 200)
        dev_id = claim["device"]["id"]
        self.assertEqual(claim["device"]["name"], "Casa Bucuresti")
        self.assertEqual(claim["device"]["serial"], "SH-112233")

        # Stranger cannot hijack an already-claimed serial
        code, hijack = stranger.request("POST", "/api/devices/claim", {"code": "SH-112233", "name": "Hijack"})
        self.assertEqual(code, 409)
        self.assertEqual(hijack["error"], "device_already_claimed")

        # ESP32 polls -> gets token ONCE
        code, poll2 = esp.request("POST", "/api/device/pair/poll", {"code": pair_code, "claimSecret": secret})
        self.assertEqual(code, 200)
        self.assertEqual(poll2["status"], "claimed")
        dev_token = poll2["deviceToken"]
        self.assertTrue(len(dev_token) >= 32)

        # Second poll must fail (single delivery)
        code, _ = esp.request("POST", "/api/device/pair/poll", {"code": pair_code, "claimSecret": secret})
        self.assertEqual(code, 400)

        # Before heartbeat -> 503 waiting_first_heartbeat
        code, _ = owner.request("GET", f"/api/devices/{dev_id}/api/zones")
        self.assertEqual(code, 503)

        # ESP32 sends heartbeat with lanIp
        code, hb = esp.request(
            "POST",
            "/api/device/heartbeat",
            {
                "fwVersion": "1.12.16.09",
                "lanIp": "192.168.1.20",
                "zones": {"zones": [{"id": 1, "name": "Living", "currentTemp": 22.4}]},
                "boilerStatus": {"boiler": "OFF", "freeHeap": 89000},
            },
            headers={"Authorization": f"Bearer {dev_token}"},
        )
        self.assertEqual(code, 200)

        # Owner sees online device, serial, lanIp & zones snapshot
        code, devs = owner.request("GET", "/api/devices")
        self.assertEqual(code, 200)
        self.assertTrue(devs["devices"][0]["online"])
        self.assertEqual(devs["devices"][0]["serial"], "SH-112233")
        self.assertEqual(devs["devices"][0]["lanIp"], "192.168.1.20")

        code, zones = owner.request("GET", f"/api/devices/{dev_id}/api/zones")
        self.assertEqual(code, 200)
        self.assertEqual(zones["zones"][0]["currentTemp"], 22.4)

        # Stranger gets 403
        code, _ = stranger.request("GET", f"/api/devices/{dev_id}/api/zones")
        self.assertEqual(code, 403)

        # POST control returns 501 in 3B-1
        code, _ = owner.request("POST", f"/api/devices/{dev_id}/api/zones/setpoint", {"zone": 1, "target": 23})
        self.assertEqual(code, 501)

        # Sharing: owner adds Tata as member
        code, shared = owner.request("POST", f"/api/devices/{dev_id}/members", {"email": "tata@example.com", "role": "member"})
        self.assertEqual(code, 200)
        self.assertEqual(len(shared["device"]["members"]), 2)

        # Tata can read zones now, but cannot invite Stranger or remove Owner
        code, t_zones = tata.request("GET", f"/api/devices/{dev_id}/api/zones")
        self.assertEqual(code, 200)
        code, _ = tata.request("POST", f"/api/devices/{dev_id}/members", {"email": "stranger@example.com", "role": "member"})
        self.assertEqual(code, 403)

        owner_uid = owner.request("GET", "/api/auth/me")[1]["user"]["id"]
        code, _ = owner.request("DELETE", f"/api/devices/{dev_id}/members/{owner_uid}")
        self.assertEqual(code, 400)  # cannot remove last owner

    def test_keepalive_unread_post_body_does_not_corrupt_next_request(self):
        client = HttpClient(self.base_url)
        code, _ = client.request(
            "POST",
            "/api/auth/register",
            {"email": "keepalive@example.com", "password": "password123", "name": "KeepAlive"},
        )
        self.assertEqual(code, 201)
        session_cookie = next(
            c.value for c in client.cj if c.name == hub_server.SESSION_COOKIE
        )

        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(
                "POST",
                "/api/auth/resend-verification",
                body=b"{}",
                headers={
                    "Content-Type": "application/json",
                    "Cookie": f"{hub_server.SESSION_COOKIE}={session_cookie}",
                },
            )
            r1 = conn.getresponse()
            r1.read()
            self.assertEqual(r1.status, 200)

            conn.request("GET", "/?verify=dummy-token")
            r2 = conn.getresponse()
            r2.read()
            self.assertEqual(r2.status, 200)

            conn.request(
                "POST",
                "/api/auth/logout",
                body=b"{}",
                headers={
                    "Content-Type": "application/json",
                    "Cookie": f"{hub_server.SESSION_COOKIE}={session_cookie}",
                },
            )
            r3 = conn.getresponse()
            r3.read()
            self.assertEqual(r3.status, 200)

            conn.request("GET", "/health")
            r4 = conn.getresponse()
            r4.read()
            self.assertEqual(r4.status, 200)
        finally:
            conn.close()

    def test_nearby_discovery_by_wan_ip(self):
        owner = HttpClient(self.base_url)
        owner.request("POST", "/api/auth/register", {"email": "nearby@example.com", "password": "password123", "name": "Nearby"})
        owner_uid = owner.request("GET", "/api/auth/me")[1]["user"]["id"]
        vtok = self.srv.hub_db.create_verify_token(owner_uid)
        owner.request("POST", "/api/auth/verify", {"token": vtok})

        esp = HttpClient(self.base_url)
        code, start = esp.request(
            "POST",
            "/api/device/pair/start",
            {"mac": "AA:BB:CC:44:55:66", "name": "SmartHeating", "fwVersion": "1.12.17.01", "lanIp": "192.168.1.20"},
            headers={"CF-Connecting-IP": "86.120.10.5"},
        )
        self.assertEqual(code, 200)

        code, near = owner.request("GET", "/api/devices/nearby", headers={"CF-Connecting-IP": "86.120.10.5"})
        self.assertEqual(code, 200)
        self.assertEqual(len(near["nearby"]), 1)
        self.assertEqual(near["nearby"][0]["serial"], "SH-445566")
        self.assertEqual(near["nearby"][0]["lanIp"], "192.168.1.20")

        code, other = owner.request("GET", "/api/devices/nearby", headers={"CF-Connecting-IP": "91.1.2.3"})
        self.assertEqual(code, 200)
        self.assertEqual(other["nearby"], [])

        code, claimed = owner.request(
            "POST",
            "/api/devices/claim",
            {"code": near["nearby"][0]["code"], "name": "Acasa"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(claimed["device"]["serial"], "SH-445566")

        code, after = owner.request("GET", "/api/devices/nearby", headers={"CF-Connecting-IP": "86.120.10.5"})
        self.assertEqual(code, 200)
        self.assertEqual(after["nearby"], [])

    def test_unverified_user_can_claim_by_serial_non_blocking(self):
        user = HttpClient(self.base_url)
        code, reg = user.request("POST", "/api/auth/register", {"email": "fresh@example.com", "password": "password123", "name": "Fresh"})
        self.assertEqual(code, 201)
        self.assertFalse(reg["user"]["emailVerified"])

        esp = HttpClient(self.base_url)
        code, _ = esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:77:88:99", "name": "SmartHeating", "fwVersion": "1.12.17.01"})
        self.assertEqual(code, 200)

        # Unknown serial -> device_not_ready (board has not announced itself)
        code, err = user.request("POST", "/api/devices/claim", {"code": "SH-000000", "name": "X"})
        self.assertEqual(code, 404)
        self.assertEqual(err["error"], "device_not_ready")

        # Unverified account claims by serial from QR/URL (lowercase + no dash tolerated)
        code, claim = user.request("POST", "/api/devices/claim", {"code": "sh778899", "name": "Parter"})
        self.assertEqual(code, 200)
        self.assertEqual(claim["device"]["serial"], "SH-778899")

        code, me = user.request("GET", "/api/auth/me")
        self.assertEqual(code, 200)
        self.assertFalse(me["user"]["emailVerified"])

    def test_pb136_rate_limits_login_register_reset_claim_resend(self):
        victim = HttpClient(self.base_url)
        victim.request("POST", "/api/auth/register", {"email": "rl@example.com", "password": "password123", "name": "RL"})
        ip_a = {"CF-Connecting-IP": "203.0.113.10"}
        ip_b = {"CF-Connecting-IP": "203.0.113.11"}
        atk = HttpClient(self.base_url)

        # Login: 8 failures per (email, ip) then 429, even with the right password
        for i in range(8):
            code, _ = atk.request("POST", "/api/auth/login", {"email": "rl@example.com", "password": f"bad{i}"}, headers=ip_a)
            self.assertEqual(code, 401)
        code, res = atk.request("POST", "/api/auth/login", {"email": "rl@example.com", "password": "password123"}, headers=ip_a)
        self.assertEqual(code, 429)
        self.assertEqual(res["error"], "too_many_attempts")
        # The attacker cannot lock the real owner out from another address
        code, _ = HttpClient(self.base_url).request("POST", "/api/auth/login", {"email": "rl@example.com", "password": "password123"}, headers=ip_b)
        self.assertEqual(code, 200)

        # Reset code: 6 wrong codes then 429
        for i in range(6):
            code, _ = atk.request("POST", "/api/auth/reset", {"email": "rl@example.com", "code": "AAAAA%d" % i, "newPassword": "password999"}, headers=ip_a)
            self.assertEqual(code, 400)
        code, res = atk.request("POST", "/api/auth/reset", {"email": "rl@example.com", "code": "AAAAAA", "newPassword": "password999"}, headers=ip_a)
        self.assertEqual(code, 429)

        # Register: 10 per hour per address
        reg = HttpClient(self.base_url)
        codes = []
        for i in range(11):
            code, _ = reg.request("POST", "/api/auth/register", {"email": f"bulk{i}@example.com", "password": "password123", "name": "B"}, headers=ip_b)
            codes.append(code)
        self.assertEqual(codes[:10], [201] * 10)
        self.assertEqual(codes[10], 429)

        # Claim: 15 attempts per user, then 429
        user = HttpClient(self.base_url)
        user.request("POST", "/api/auth/login", {"email": "bulk0@example.com", "password": "password123"}, headers={"CF-Connecting-IP": "198.51.100.7"})
        statuses = []
        for i in range(16):
            code, _ = user.request("POST", "/api/devices/claim", {"code": "SH-%06X" % (0xA00000 + i), "name": "x"}, headers={"CF-Connecting-IP": "198.51.100.7"})
            statuses.append(code)
        self.assertEqual(set(statuses[:15]), {404})
        self.assertEqual(statuses[15], 429)

        # Resend verification: 3 per 10 minutes
        rs = HttpClient(self.base_url)
        rs.request("POST", "/api/auth/login", {"email": "bulk1@example.com", "password": "password123"}, headers={"CF-Connecting-IP": "198.51.100.8"})
        rc = [rs.request("POST", "/api/auth/resend-verification", {}, headers={"CF-Connecting-IP": "198.51.100.8"})[0] for _ in range(4)]
        self.assertEqual(rc, [200, 200, 200, 429])

    def test_pb135_claimed_board_cannot_be_taken_over(self):
        owner = HttpClient(self.base_url)
        evil = HttpClient(self.base_url)
        owner.request("POST", "/api/auth/register", {"email": "own@example.com", "password": "password123", "name": "Own"})
        evil.request("POST", "/api/auth/register", {"email": "evil@example.com", "password": "password123", "name": "Evil"})

        esp = HttpClient(self.base_url)
        esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:11:22:33", "name": "SH", "fwVersion": "1"})
        code, claim = owner.request("POST", "/api/devices/claim", {"code": "SH-112233", "name": "Casa"})
        self.assertEqual(code, 200)
        dev_id = claim["device"]["id"]

        # Attacker announces the victim MAC (plaintext, unauthenticated) and tries to claim by serial
        HttpClient(self.base_url).request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:11:22:33", "name": "x", "fwVersion": "1"})
        code, res = evil.request("POST", "/api/devices/claim", {"code": "SH-112233", "name": "Pwn"})
        self.assertEqual(code, 409)
        self.assertEqual(res["error"], "device_already_claimed")

        code, devs = owner.request("GET", "/api/devices")
        self.assertEqual([d["name"] for d in devs["devices"]], ["Casa"])
        self.assertEqual(devs["devices"][0]["id"], dev_id)
        self.assertEqual(len(devs["devices"][0]["members"]), 1)

        # The legitimate owner can still re-claim the same board (e.g. after local unpair)
        code, again = owner.request("POST", "/api/devices/claim", {"code": "SH-112233", "name": "Casa"})
        self.assertEqual(code, 200)
        self.assertEqual(again["device"]["id"], dev_id)

    def test_pb135_owner_removes_board_then_new_owner_can_claim(self):
        owner = HttpClient(self.base_url)
        guest = HttpClient(self.base_url)
        nxt = HttpClient(self.base_url)
        owner.request("POST", "/api/auth/register", {"email": "o2@example.com", "password": "password123", "name": "O2"})
        guest.request("POST", "/api/auth/register", {"email": "g2@example.com", "password": "password123", "name": "G2"})
        nxt.request("POST", "/api/auth/register", {"email": "n2@example.com", "password": "password123", "name": "N2"})

        esp = HttpClient(self.base_url)
        esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:AB:CD:EF", "name": "SH", "fwVersion": "1"})
        code, claim = owner.request("POST", "/api/devices/claim", {"code": "SH-ABCDEF", "name": "Casa"})
        self.assertEqual(code, 200)
        dev_id = claim["device"]["id"]
        owner.request("POST", f"/api/devices/{dev_id}/members", {"email": "g2@example.com", "role": "member"})

        code, _ = guest.request("DELETE", f"/api/devices/{dev_id}")
        self.assertEqual(code, 403)
        code, _ = nxt.request("DELETE", f"/api/devices/{dev_id}")
        self.assertEqual(code, 403)

        code, res = owner.request("DELETE", f"/api/devices/{dev_id}")
        self.assertEqual(code, 200)
        self.assertEqual(owner.request("GET", "/api/devices")[1]["devices"], [])
        self.assertEqual(guest.request("GET", "/api/devices")[1]["devices"], [])

        esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:AB:CD:EF", "name": "SH", "fwVersion": "1"})
        code, claim2 = nxt.request("POST", "/api/devices/claim", {"code": "SH-ABCDEF", "name": "Noul owner"})
        self.assertEqual(code, 200)
        self.assertEqual(len(claim2["device"]["members"]), 1)

    def test_pb135_board_release_with_device_token_frees_the_serial(self):
        owner = HttpClient(self.base_url)
        nxt = HttpClient(self.base_url)
        owner.request("POST", "/api/auth/register", {"email": "o3@example.com", "password": "password123", "name": "O3"})
        nxt.request("POST", "/api/auth/register", {"email": "n3@example.com", "password": "password123", "name": "N3"})

        esp = HttpClient(self.base_url)
        code, start = esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:00:11:22", "name": "SH", "fwVersion": "1"})
        owner.request("POST", "/api/devices/claim", {"code": "SH-001122", "name": "Casa"})
        code, poll = esp.request("POST", "/api/device/pair/poll", {"code": start["code"], "claimSecret": start["claimSecret"]})
        token = poll["deviceToken"]

        # Wrong / missing token cannot release
        code, _ = esp.request("POST", "/api/device/release", {})
        self.assertEqual(code, 401)
        code, _ = esp.request("POST", "/api/device/release", {}, headers={"Authorization": "Bearer nope"})
        self.assertEqual(code, 401)

        code, res = esp.request("POST", "/api/device/release", {}, headers={"Authorization": "Bearer " + token})
        self.assertEqual(code, 200)
        self.assertEqual(owner.request("GET", "/api/devices")[1]["devices"], [])
        # Old token is dead
        code, _ = esp.request("POST", "/api/device/heartbeat", {"fwVersion": "1"}, headers={"Authorization": "Bearer " + token})
        self.assertEqual(code, 401)

        esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:00:11:22", "name": "SH", "fwVersion": "1"})
        code, _ = nxt.request("POST", "/api/devices/claim", {"code": "SH-001122", "name": "Nou"})
        self.assertEqual(code, 200)

    def test_encrypted_pairing_heartbeat_replay_and_snapshot(self):
        import hashlib
        import os
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        hub_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), self.srv.hub_pub_bytes)

        def post_pair_enc(path: str, payload: dict):
            dev_priv = ec.generate_private_key(ec.SECP256R1())
            dev_pub = dev_priv.public_key().public_bytes(
                serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
            )
            shared = dev_priv.exchange(ec.ECDH(), hub_pub)
            req_key = hashlib.sha256(b"sh-pair-req-v1:" + shared).digest()
            resp_key = hashlib.sha256(b"sh-pair-resp-v1:" + shared).digest()
            nonce = os.urandom(12)
            ct = AESGCM(req_key).encrypt(nonce, json.dumps(payload).encode("utf-8"), path.encode("utf-8"))
            req = urllib.request.Request(
                self.base_url + path,
                data=dev_pub + nonce + ct,
                method="POST",
                headers={"Content-Type": "application/octet-stream", "X-SH-Enc": "ecdh-aes256gcm-v1"},
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as resp:
                    raw = resp.read()
                    plain = AESGCM(resp_key).decrypt(raw[:12], raw[12:], path.encode("utf-8"))
                    return resp.status, json.loads(plain.decode("utf-8"))
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8"))

        def post_hb_enc(dev_id: str, dev_token: str, seq: int, payload: dict, tamper: bool = False, path: str = "/api/device/heartbeat"):
            hb_key = bytes.fromhex(crypto_v1.derive_hb_key_hex(dev_token))
            nonce = os.urandom(12)
            aad = f"hb:{dev_id}:{seq}".encode("utf-8")
            ct = bytearray(AESGCM(hb_key).encrypt(nonce, json.dumps(payload).encode("utf-8"), aad))
            if tamper:
                ct[-1] ^= 0xFF
            req = urllib.request.Request(
                self.base_url + path,
                data=nonce + bytes(ct),
                method="POST",
                headers={
                    "Content-Type": "application/octet-stream",
                    "X-SH-Enc": "aes256gcm-v1",
                    "X-SH-Device": dev_id,
                    "X-SH-Seq": str(seq),
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8"))

        owner = HttpClient(self.base_url)
        owner.request("POST", "/api/auth/register", {"email": "enc@example.com", "password": "password123", "name": "Enc"})

        code, start = post_pair_enc(
            "/api/device/pair/start",
            {"mac": "AA:BB:CC:77:88:99", "name": "SmartHeating", "fwVersion": "1.12.17.02", "lanIp": "192.168.1.20"},
        )
        self.assertEqual(code, 200)
        pair_code = start["code"]
        secret = start["claimSecret"]

        code, claim = owner.request("POST", "/api/devices/claim", {"code": pair_code, "name": "Acasa Enc"})
        self.assertEqual(code, 200)
        dev_id = claim["device"]["id"]

        code, poll = post_pair_enc("/api/device/pair/poll", {"code": pair_code, "claimSecret": secret})
        self.assertEqual(code, 200)
        self.assertEqual(poll["status"], "claimed")
        dev_token = poll["deviceToken"]

        hb_payload = {
            "fwVersion": "1.12.17.02",
            "lanIp": "192.168.1.20",
            "zones": {"zones": [{"id": 1, "name": "Living", "currentTemp": 23.0}]},
            "boilerStatus": {"boiler": "OFF"},
            "diag": {"dtcCount": 0},
            "ble": {"sensors": []},
            "schedule": {"enabled": True},
        }
        # First encrypted heartbeat succeeds
        code, _ = post_hb_enc(dev_id, dev_token, 100, hb_payload)
        self.assertEqual(code, 200)

        # Replay with same seq fails (409)
        code, err = post_hb_enc(dev_id, dev_token, 100, hb_payload)
        self.assertEqual(code, 409)
        self.assertEqual(err["error"], "replay_rejected")

        # Tampered ciphertext fails (401)
        code, _ = post_hb_enc(dev_id, dev_token, 101, hb_payload, tamper=True)
        self.assertEqual(code, 401)

        # Higher valid seq succeeds (200)
        code, _ = post_hb_enc(dev_id, dev_token, 101, hb_payload)
        self.assertEqual(code, 200)

        # Combined snapshot endpoint works
        code, snap = owner.request("GET", f"/api/devices/{dev_id}/api/snapshot")
        self.assertEqual(code, 200)
        self.assertEqual(snap["zones"]["zones"][0]["currentTemp"], 23.0)
        self.assertEqual(snap["boilerStatus"]["boiler"], "OFF")
        self.assertEqual(snap["diag"]["dtcCount"], 0)
        self.assertEqual(snap["ble"]["sensors"], [])
        self.assertIs(snap["schedule"]["enabled"], True)

        # Encrypted release: tampered request is refused, valid one frees the board (PB-135)
        code, _ = post_hb_enc(dev_id, dev_token, 102, {}, tamper=True, path="/api/device/release")
        self.assertEqual(code, 401)
        self.assertEqual(len(owner.request("GET", "/api/devices")[1]["devices"]), 1)
        code, _ = post_hb_enc(dev_id, dev_token, 103, {}, path="/api/device/release")
        self.assertEqual(code, 200)
        self.assertEqual(owner.request("GET", "/api/devices")[1]["devices"], [])
        code, _ = post_hb_enc(dev_id, dev_token, 104, hb_payload)
        self.assertEqual(code, 401)

    def test_ota_manifest_ecdsa_sign_and_verify(self):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec

        priv = ec.generate_private_key(ec.SECP256R1())
        key_path = self.data_dir / "ota_test_priv.pem"
        key_path.write_bytes(
            priv.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.PKCS8,
                encryption_algorithm=serialization.NoEncryption(),
            )
        )
        pub_bytes = priv.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        manifest = {
            "version": "1.12.17.02",
            "fwUrl": "/ota/firmware.bin",
            "fwSha256": "a" * 64,
            "fwSize": 123456,
            "uiUrl": "/ota/index.html.gz",
            "uiSha256": "b" * 64,
            "uiSize": 7890,
        }
        sig = crypto_v1.sign_ota_manifest(key_path, manifest)
        self.assertEqual(len(sig), 128)
        self.assertTrue(crypto_v1.verify_ota_manifest(pub_bytes, manifest, sig))

        tampered = dict(manifest, version="1.12.17.03")
        self.assertFalse(crypto_v1.verify_ota_manifest(pub_bytes, tampered, sig))
        tampered_sha = dict(manifest, fwSha256="c" * 64)
        self.assertFalse(crypto_v1.verify_ota_manifest(pub_bytes, tampered_sha, sig))

        crit_sig = crypto_v1.sign_ota_critical(key_path, manifest)
        self.assertEqual(len(crit_sig), 128)
        self.assertTrue(crypto_v1.verify_ota_critical(pub_bytes, manifest, crit_sig))
        self.assertTrue(crypto_v1.verify_ota_manifest(pub_bytes, dict(manifest, critical=True, criticalSig=crit_sig), sig))
        self.assertFalse(crypto_v1.verify_ota_critical(pub_bytes, tampered, crit_sig))
        self.assertFalse(crypto_v1.verify_ota_critical(pub_bytes, tampered_sha, crit_sig))
        self.assertFalse(crypto_v1.verify_ota_critical(pub_bytes, manifest, sig))

    def test_ota_upload_rejects_double_gzip_ui(self):
        def upload_ui(payload: bytes):
            req = urllib.request.Request(
                f"{self.base_url}/api/admin/ota/upload?file=index.html.gz",
                data=payload,
                method="POST",
                headers={
                    "Authorization": "Bearer test-admin-tok",
                    "Content-Type": "application/octet-stream",
                    "Content-Length": str(len(payload)),
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8"))

        status, body = upload_ui(b"<!doctype html><html></html>")
        self.assertEqual(status, 400)
        self.assertEqual(body.get("error"), "ui_not_gzip")

        double_gz = gzip.compress(gzip.compress(b"<!doctype html><html></html>"))
        status, body = upload_ui(double_gz)
        self.assertEqual(status, 400)
        self.assertEqual(body.get("error"), "ui_double_gzipped")

        non_html_gz = gzip.compress(b'{"not":"html"}')
        status, body = upload_ui(non_html_gz)
        self.assertEqual(status, 400)
        self.assertEqual(body.get("error"), "ui_not_html")

        valid_html = b"<!doctype html><html><body>OK</body></html>"
        status, body = upload_ui(gzip.compress(valid_html))
        self.assertEqual(status, 200)
        self.assertEqual(body.get("status"), "ok")

        req = urllib.request.Request(f"{self.base_url}/", headers={"Accept-Encoding": "gzip"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("Content-Encoding"), "gzip")
            raw = resp.read()
        decompressed = gzip.decompress(raw)
        self.assertNotEqual(decompressed[:2], b"\x1f\x8b")
        self.assertTrue(decompressed.lower().startswith(b"<!doctype html>"))


    def test_admin_auth_overview_debug_and_support_actions(self):
        # 1. /admin HTML shell is served
        req = urllib.request.Request(f"{self.base_url}/admin")
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertIn("text/html", resp.headers.get("Content-Type", ""))

        # 2. Protected endpoints reject unauthenticated access
        admin = HttpClient(self.base_url)
        st, _ = admin.request("GET", "/api/admin/overview")
        self.assertEqual(st, 401)
        st, _ = admin.request("POST", "/api/admin/login", {"token": "wrong-token"})
        self.assertEqual(st, 401)

        # 3. Admin login with correct token sets HttpOnly cookie
        r_login = urllib.request.Request(
            f"{self.base_url}/api/admin/login",
            data=json.dumps({"token": "test-admin-tok"}).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(r_login, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            set_cookie = resp.headers.get("Set-Cookie", "")
            self.assertIn("sh_admin_session=", set_cookie)
            self.assertIn("HttpOnly", set_cookie)
            admin_cookie = set_cookie.split(";", 1)[0]

        st, _ = admin.request("POST", "/api/admin/login", {"token": "test-admin-tok"})
        self.assertEqual(st, 200)

        # 4. Seed a user + paired device + snapshots
        user_cli = HttpClient(self.base_url)
        st, reg = user_cli.request(
            "POST",
            "/api/auth/register",
            {"email": "client@example.com", "password": "Password123!", "name": "Client"},
        )
        self.assertEqual(st, 201)
        user_id = reg["user"]["id"]

        dev_cli = HttpClient(self.base_url)
        st, ps = dev_cli.request(
            "POST",
            "/api/device/pair/start",
            {"mac": "AA:BB:CC:DD:EE:11", "name": "Casa", "fwVersion": "1.12.17.01"},
        )
        self.assertEqual(st, 200)
        st, claimed = user_cli.request("POST", "/api/devices/claim", {"code": ps["code"]})
        self.assertEqual(st, 200)
        dev_id = claimed["device"]["id"]

        st, polled = dev_cli.request("POST", "/api/device/pair/poll", {"code": ps["code"], "claimSecret": ps["claimSecret"]})
        self.assertEqual(st, 200)
        dev_token = polled["deviceToken"]

        st, _ = dev_cli.request(
            "POST",
            "/api/device/heartbeat",
            {
                "fwVersion": "1.12.17.01",
                "lanIp": "192.168.1.55",
                "ota": {"uiVersion": "ui-2026-12-19", "fwVersion": "1.12.17.01"},
                "diag": {"activeDtcs": ["DTC-101"]},
            },
            headers={"Authorization": f"Bearer {dev_token}"},
        )
        self.assertEqual(st, 200)

        # 5. Overview returns KPIs, FW/UI distributions, device & user details
        st, ov = admin.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(ov["summary"]["usersTotal"], 1)
        self.assertGreaterEqual(ov["summary"]["devicesTotal"], 1)
        self.assertGreaterEqual(ov["summary"]["devicesOnline"], 1)
        self.assertEqual(ov["summary"]["fwDistribution"].get("1.12.17.01"), 1)
        self.assertEqual(ov["summary"]["uiDistribution"].get("ui-2026-12-19"), 1)
        dev_row = next(d for d in ov["devices"] if d["id"] == dev_id)
        self.assertEqual(dev_row["serial"], "SH-DDEE11")
        self.assertEqual(dev_row["lanIp"], "192.168.1.55")
        self.assertEqual(dev_row["uiVersion"], "ui-2026-12-19")
        self.assertEqual(dev_row["activeDtcs"], ["DTC-101"])
        self.assertTrue(dev_row["online"])
        self.assertEqual(dev_row["members"][0]["email"], "client@example.com")

        # 6. Bearer token also works on /api/admin/overview
        bearer_cli = HttpClient(self.base_url)
        st, ov_bearer = bearer_cli.request(
            "GET", "/api/admin/overview", headers={"Authorization": "Bearer test-admin-tok"}
        )
        self.assertEqual(st, 200)
        self.assertEqual(ov_bearer["summary"]["devicesTotal"], ov["summary"]["devicesTotal"])

        # 7. Debug snapshots endpoint
        st, snaps = admin.request("GET", f"/api/admin/devices/{dev_id}/snapshots")
        self.assertEqual(st, 200)
        self.assertEqual(snaps["snapshots"]["ota"]["data"]["uiVersion"], "ui-2026-12-19")
        self.assertEqual(snaps["snapshots"]["diag"]["data"]["activeDtcs"], ["DTC-101"])

        # 8. Admin can upload OTA using session cookie
        valid_ui = gzip.compress(b"<!doctype html><html><body>AdminOTA</body></html>")
        r = urllib.request.Request(
            f"{self.base_url}/api/admin/ota/upload?file=index.html.gz",
            data=valid_ui,
            method="POST",
            headers={
                "Cookie": admin_cookie,
                "Content-Type": "application/octet-stream",
                "Content-Length": str(len(valid_ui)),
            },
        )
        with urllib.request.urlopen(r, timeout=5) as resp:
            self.assertEqual(resp.status, 200)

        # 9. Support action: revoke user sessions
        st, rev = admin.request("POST", f"/api/admin/users/{user_id}/revoke-sessions")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(rev["revoked"], 1)
        st, _ = user_cli.request("GET", "/api/auth/me")
        self.assertEqual(st, 401)

        # 10. Support action: release orphan device
        st, _ = admin.request("POST", f"/api/admin/devices/{dev_id}/release")
        self.assertEqual(st, 200)
        st, _ = admin.request("GET", f"/api/admin/devices/{dev_id}/snapshots")
        self.assertEqual(st, 404)

        # 11. Admin logout clears session
        st, _ = admin.request("POST", "/api/admin/logout")
        self.assertEqual(st, 200)
        st, _ = admin.request("GET", "/api/admin/overview")
        self.assertEqual(st, 401)

    def test_totp_2fa_admin_and_user(self):
        from totp import totp_code

        # Admin 2FA
        admin = HttpClient(self.base_url)
        st, _ = admin.request("POST", "/api/admin/login", {"token": "test-admin-tok"})
        self.assertEqual(st, 200)
        st, res = admin.request("GET", "/api/admin/totp/status")
        self.assertEqual(st, 200)
        self.assertFalse(res["enabled"])

        st, setup = admin.request("POST", "/api/admin/totp/setup")
        self.assertEqual(st, 200)
        adm_secret = setup["secret"]
        self.assertIn("otpauth://totp/", setup["uri"])

        st, _ = admin.request("POST", "/api/admin/totp/enable", {"code": "000000"})
        self.assertEqual(st, 400)

        st, enabled = admin.request("POST", "/api/admin/totp/enable", {"code": totp_code(adm_secret)})
        self.assertEqual(st, 200)
        self.assertTrue(enabled["enabled"])
        self.assertEqual(len(enabled["recoveryCodes"]), 8)

        admin2 = HttpClient(self.base_url)
        st, err = admin2.request("POST", "/api/admin/login", {"token": "test-admin-tok"})
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "totp_required")

        st, err = admin2.request("POST", "/api/admin/login", {"token": "test-admin-tok", "totpCode": "000000"})
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "invalid_totp")

        st, _ = admin2.request("POST", "/api/admin/login", {"token": "test-admin-tok", "totpCode": totp_code(adm_secret)})
        self.assertEqual(st, 200)

        # Single-use recovery code works once, then fails
        rec_code = enabled["recoveryCodes"][0]
        admin3 = HttpClient(self.base_url)
        st, _ = admin3.request("POST", "/api/admin/login", {"token": "test-admin-tok", "totpCode": rec_code})
        self.assertEqual(st, 200)
        admin4 = HttpClient(self.base_url)
        st, err = admin4.request("POST", "/api/admin/login", {"token": "test-admin-tok", "totpCode": rec_code})
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "invalid_totp")

        st, _ = admin2.request("POST", "/api/admin/totp/disable", {"code": totp_code(adm_secret)})
        self.assertEqual(st, 200)

        # SaaS user 2FA
        u = HttpClient(self.base_url)
        st, _ = u.request("POST", "/api/auth/register", {"email": "totp@example.com", "password": "Password123!", "name": "T"})
        self.assertEqual(st, 201)
        st, usetup = u.request("POST", "/api/auth/totp/setup")
        self.assertEqual(st, 200)
        usec = usetup["secret"]
        st, uen = u.request("POST", "/api/auth/totp/enable", {"code": totp_code(usec)})
        self.assertEqual(st, 200)
        self.assertEqual(len(uen["recoveryCodes"]), 8)

        u2 = HttpClient(self.base_url)
        st, err = u2.request("POST", "/api/auth/login", {"email": "totp@example.com", "password": "Password123!"})
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "totp_required")
        st, _ = u2.request(
            "POST",
            "/api/auth/login",
            {"email": "totp@example.com", "password": "Password123!", "totpCode": totp_code(usec)},
        )
        self.assertEqual(st, 200)
        st, _ = u2.request("POST", "/api/auth/totp/disable", {"code": totp_code(usec)})
        self.assertEqual(st, 200)

    def test_admin_ota_overview_files_and_ui_shell(self):
        with urllib.request.urlopen(f"{self.base_url}/admin", timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            html_body = resp.read().decode("utf-8")
        self.assertIn("Update Site &amp; Plăci", html_body)
        self.assertIn('id="otaUiForm"', html_body)
        self.assertIn('id="otaFilesBox"', html_body)
        self.assertIn("Actualizează Site-ul Web", html_body)

        admin = HttpClient(self.base_url)
        st, _ = admin.request("POST", "/api/admin/login", {"token": "test-admin-tok"})
        self.assertEqual(st, 200)

        st, ov = admin.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)
        ota_files = ov["otaFiles"]
        self.assertEqual(set(ota_files.keys()), {"index.html.gz", "firmware.bin", "latest.json"})
        self.assertTrue(ota_files["index.html.gz"]["exists"])
        self.assertGreater(ota_files["index.html.gz"]["size"], 0)
        self.assertEqual(len(ota_files["index.html.gz"]["sha256"]), 64)
        int(ota_files["index.html.gz"]["sha256"], 16)
        self.assertFalse(ota_files["firmware.bin"]["exists"])
        self.assertFalse(ota_files["latest.json"]["exists"])

        new_ui_gz = gzip.compress(b"<!doctype html><html><body>Updated UI</body></html>")
        req = urllib.request.Request(
            f"{self.base_url}/api/admin/ota/upload?file=index.html.gz",
            data=new_ui_gz,
            method="POST",
            headers={
                "Authorization": "Bearer test-admin-tok",
                "Content-Type": "application/octet-stream",
            },
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            uploaded = json.loads(resp.read().decode("utf-8"))

        st, ov2 = admin.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)
        ui_info = ov2["otaFiles"]["index.html.gz"]
        self.assertTrue(ui_info["exists"])
        self.assertEqual(ui_info["size"], len(new_ui_gz))
        self.assertEqual(ui_info["sha256"], uploaded["sha256"])

    def test_admin_login_with_superadmin_email_password_and_2fa(self):
        from totp import totp_code

        with urllib.request.urlopen(f"{self.base_url}/admin", timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            html_body = resp.read().decode("utf-8")
        self.assertIn('id="emailInput"', html_body)
        self.assertIn('id="passInput"', html_body)
        self.assertIn("Cont Superadmin", html_body)

        boss = HttpClient(self.base_url)
        st, reg_boss = boss.request(
            "POST",
            "/api/auth/register",
            {"email": "boss@example.com", "password": "BossPassword123!", "name": "Boss"},
        )
        self.assertEqual(st, 201)
        self.assertEqual(reg_boss["user"]["role"], "superadmin")

        normal = HttpClient(self.base_url)
        st, reg_norm = normal.request(
            "POST",
            "/api/auth/register",
            {"email": "normal@example.com", "password": "UserPassword123!", "name": "User"},
        )
        self.assertEqual(st, 201)
        self.assertEqual(reg_norm["user"]["role"], "user")

        adm_norm = HttpClient(self.base_url)
        st, err = adm_norm.request(
            "POST",
            "/api/admin/login",
            {"email": "normal@example.com", "password": "UserPassword123!"},
        )
        self.assertEqual(st, 403)
        self.assertEqual(err["error"], "superadmin_required")

        adm_bad = HttpClient(self.base_url)
        st, err = adm_bad.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "WrongPassword!"},
        )
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "invalid_credentials")

        adm_ok = HttpClient(self.base_url)
        st, ok_body = adm_ok.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!"},
        )
        self.assertEqual(st, 200)
        self.assertEqual(ok_body["authMode"], "superadmin")
        self.assertEqual(ok_body["email"], "boss@example.com")
        st, _ = adm_ok.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)

        # Enable user 2FA on superadmin account and confirm /api/admin/login enforces it
        st, usetup = boss.request("POST", "/api/auth/totp/setup")
        self.assertEqual(st, 200)
        usec = usetup["secret"]
        st, _ = boss.request("POST", "/api/auth/totp/enable", {"code": totp_code(usec)})
        self.assertEqual(st, 200)

        adm_u2fa = HttpClient(self.base_url)
        st, err = adm_u2fa.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!"},
        )
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "totp_required")

        st, err = adm_u2fa.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!", "totpCode": "000000"},
        )
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "invalid_totp")

        st, ok_u2fa = adm_u2fa.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!", "totpCode": totp_code(usec)},
        )
        self.assertEqual(st, 200)
        self.assertEqual(ok_u2fa["authMode"], "superadmin")
        st, _ = adm_u2fa.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)

        # Disable user 2FA, enable admin 2FA, and verify superadmin login also enforces admin 2FA
        st, _ = boss.request("POST", "/api/auth/totp/disable", {"code": totp_code(usec)})
        self.assertEqual(st, 200)
        st, asetup = adm_ok.request("POST", "/api/admin/totp/setup")
        self.assertEqual(st, 200)
        asec = asetup["secret"]
        st, _ = adm_ok.request("POST", "/api/admin/totp/enable", {"code": totp_code(asec)})
        self.assertEqual(st, 200)

        adm_a2fa = HttpClient(self.base_url)
        st, err = adm_a2fa.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!"},
        )
        self.assertEqual(st, 401)
        self.assertEqual(err["error"], "totp_required")

        st, ok_a2fa = adm_a2fa.request(
            "POST",
            "/api/admin/login",
            {"email": "boss@example.com", "password": "BossPassword123!", "totpCode": totp_code(asec)},
        )
        self.assertEqual(st, 200)
        self.assertEqual(ok_a2fa["authMode"], "superadmin")
        st, _ = adm_a2fa.request("GET", "/api/admin/overview")
        self.assertEqual(st, 200)

        st, _ = adm_a2fa.request("POST", "/api/admin/totp/disable", {"code": totp_code(asec)})
        self.assertEqual(st, 200)

    def test_3b2_encrypted_command_roundtrip_and_snapshot_refresh(self):
        import os
        import time
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from crypto_v1 import decrypt_heartbeat_response, encrypt_cmd_ack

        def pair_board(owner_client: HttpClient, mac: str, name: str):
            esp = HttpClient(self.base_url)
            st, start = esp.request(
                "POST",
                "/api/device/pair/start",
                {"mac": mac, "name": name, "fwVersion": "1.12.22.01", "lanIp": "192.168.1.50"},
            )
            self.assertEqual(st, 200)
            st, claim = owner_client.request("POST", "/api/devices/claim", {"code": start["code"], "name": name})
            self.assertEqual(st, 200)
            st, poll = esp.request(
                "POST",
                "/api/device/pair/poll",
                {"code": start["code"], "claimSecret": start["claimSecret"]},
            )
            self.assertEqual(st, 200)
            return claim["device"]["id"], poll["deviceToken"]

        def send_hb(dev_id: str, dev_token: str, seq: int, payload: dict, caps: str = "cmd-v1"):
            hb_key_hex = crypto_v1.derive_hb_key_hex(dev_token)
            hb_key = bytes.fromhex(hb_key_hex)
            nonce = os.urandom(12)
            aad = f"hb:{dev_id}:{seq}".encode("utf-8")
            ct = AESGCM(hb_key).encrypt(nonce, json.dumps(payload).encode("utf-8"), aad)
            hdrs = {
                "Content-Type": "application/octet-stream",
                "X-SH-Enc": "aes256gcm-v1",
                "X-SH-Device": dev_id,
                "X-SH-Seq": str(seq),
            }
            if caps:
                hdrs["X-SH-Caps"] = caps
            req = urllib.request.Request(
                self.base_url + "/api/device/heartbeat",
                data=nonce + ct,
                method="POST",
                headers=hdrs,
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = resp.read()
                enc_hdr = resp.headers.get("X-SH-Enc", "")
                if enc_hdr == "aes256gcm-v1":
                    return resp.status, enc_hdr, decrypt_heartbeat_response(hb_key_hex, dev_id, seq, raw)
                return resp.status, enc_hdr, json.loads(raw.decode("utf-8"))

        def send_ack(dev_id: str, dev_token: str, seq: int, payload: dict):
            hb_key_hex = crypto_v1.derive_hb_key_hex(dev_token)
            wire = encrypt_cmd_ack(hb_key_hex, dev_id, seq, payload)
            req = urllib.request.Request(
                self.base_url + "/api/device/cmd-ack",
                data=wire,
                method="POST",
                headers={
                    "Content-Type": "application/octet-stream",
                    "X-SH-Enc": "aes256gcm-v1",
                    "X-SH-Device": dev_id,
                    "X-SH-Seq": str(seq),
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))

        def raw_browser_post(client: HttpClient, path: str, body_bytes: bytes, content_type: str | None = None):
            hdrs = {}
            if content_type is not None:
                hdrs["Content-Type"] = content_type
            req = urllib.request.Request(self.base_url + path, data=body_bytes, method="POST", headers=hdrs)
            try:
                with client.opener.open(req, timeout=8) as resp:
                    return resp.status, resp.read().decode("utf-8")
            except urllib.error.HTTPError as e:
                return e.code, e.read().decode("utf-8")

        owner = HttpClient(self.base_url)
        st, _ = owner.request(
            "POST",
            "/api/auth/register",
            {"email": "ctrl@example.com", "password": "password123", "name": "Owner"},
        )
        self.assertEqual(st, 201)
        dev_id, dev_token = pair_board(owner, "AA:BB:CC:33:00:01", "Casa 3B2")

        # Initial heartbeat with cmd-v1 capability (no viewer yet -> pollSec 20)
        st, enc_hdr, hb1 = send_hb(
            dev_id,
            dev_token,
            100,
            {"fwVersion": "1.12.22.01", "zones": {"zones": []}, "schedule": {"mode": "5+2"}},
        )
        self.assertEqual(st, 200)
        self.assertEqual(enc_hdr, "aes256gcm-v1")
        self.assertEqual(hb1["status"], "ok")
        self.assertEqual(hb1["pollSec"], 10)
        self.assertEqual(hb1["commands"], [])

        st, devs = owner.request("GET", "/api/devices")
        self.assertEqual(st, 200)
        self.assertTrue(devs["devices"][0]["supportsCommands"])

        # Viewer reads snapshot -> adaptive pollSec drops to 4s
        st, snap0 = owner.request("GET", f"/api/devices/{dev_id}/api/snapshot")
        self.assertEqual(st, 200)
        self.assertEqual(snap0["schedule"]["mode"], "5+2")

        st, enc_hdr, hb2 = send_hb(dev_id, dev_token, 101, {"fwVersion": "1.12.22.01"})
        self.assertEqual(st, 200)
        self.assertEqual(enc_hdr, "aes256gcm-v1")
        self.assertEqual(hb2["pollSec"], 4)

        # Round-trip form-urlencoded command + snapshot refresh in ack
        holder = {}

        def do_post_mode():
            holder["res"] = raw_browser_post(
                owner,
                f"/api/devices/{dev_id}/api/schedule/mode",
                b"mode=constant",
                "application/x-www-form-urlencoded",
            )

        t = threading.Thread(target=do_post_mode)
        t.start()
        time.sleep(0.15)

        st, _, hb3 = send_hb(dev_id, dev_token, 102, {"fwVersion": "1.12.22.01"})
        self.assertEqual(st, 200)
        self.assertEqual(len(hb3["commands"]), 1)
        cmd = hb3["commands"][0]
        self.assertEqual(cmd["path"], "/api/schedule/mode")
        self.assertEqual(cmd["body"], "mode=constant")
        self.assertEqual(cmd["ct"], "application/x-www-form-urlencoded")

        st, ack_res = send_ack(
            dev_id,
            dev_token,
            103,
            {
                "results": [
                    {
                        "id": cmd["id"],
                        "status": 200,
                        "contentType": "application/json",
                        "body": '{"mode":"constant"}',
                    }
                ],
                "snapshot": {"schedule": {"mode": "constant"}},
            },
        )
        self.assertEqual(st, 200)
        self.assertEqual(ack_res["status"], "ok")

        t.join(timeout=5)
        self.assertFalse(t.is_alive())
        self.assertEqual(holder["res"][0], 200)
        self.assertEqual(json.loads(holder["res"][1]), {"mode": "constant"})

        st, snap1 = owner.request("GET", f"/api/devices/{dev_id}/api/snapshot")
        self.assertEqual(st, 200)
        self.assertEqual(snap1["schedule"]["mode"], "constant")

        # Body-less POST (Content-Length: 0)
        holder2 = {}

        def do_post_empty():
            holder2["res"] = raw_browser_post(owner, f"/api/devices/{dev_id}/api/boiler/on", b"", None)

        t2 = threading.Thread(target=do_post_empty)
        t2.start()
        time.sleep(0.15)
        st, _, hb4 = send_hb(dev_id, dev_token, 104, {"fwVersion": "1.12.22.01"})
        self.assertEqual(st, 200)
        self.assertEqual(len(hb4["commands"]), 1)
        cmd2 = hb4["commands"][0]
        self.assertEqual(cmd2["path"], "/api/boiler/on")
        self.assertEqual(cmd2["body"], "")
        send_ack(
            dev_id,
            dev_token,
            105,
            {"results": [{"id": cmd2["id"], "status": 200, "contentType": "application/json", "body": '{"ok":true}'}]},
        )
        t2.join(timeout=5)
        self.assertEqual(holder2["res"][0], 200)

        # Query-preserving POST
        holder3 = {}

        def do_post_query():
            holder3["res"] = raw_browser_post(
                owner,
                f"/api/devices/{dev_id}/api/zones/window/clear?id=2",
                b"",
                None,
            )

        t3 = threading.Thread(target=do_post_query)
        t3.start()
        time.sleep(0.15)
        st, _, hb5 = send_hb(dev_id, dev_token, 106, {"fwVersion": "1.12.22.01"})
        self.assertEqual(st, 200)
        self.assertEqual(len(hb5["commands"]), 1)
        cmd3 = hb5["commands"][0]
        self.assertEqual(cmd3["path"], "/api/zones/window/clear?id=2")
        send_ack(
            dev_id,
            dev_token,
            107,
            {"results": [{"id": cmd3["id"], "status": 200, "contentType": "application/json", "body": '{"ok":true}'}]},
        )
        t3.join(timeout=5)
        self.assertEqual(holder3["res"][0], 200)

    def test_3b2_security_roles_allowlist_replay_offline_timeout(self):
        import os
        import time
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from crypto_v1 import encrypt_cmd_ack

        def pair_board(owner_client: HttpClient, mac: str, name: str):
            esp = HttpClient(self.base_url)
            st, start = esp.request(
                "POST",
                "/api/device/pair/start",
                {"mac": mac, "name": name, "fwVersion": "1.12.22.01", "lanIp": "192.168.1.51"},
            )
            self.assertEqual(st, 200)
            st, claim = owner_client.request("POST", "/api/devices/claim", {"code": start["code"], "name": name})
            self.assertEqual(st, 200)
            st, poll = esp.request(
                "POST",
                "/api/device/pair/poll",
                {"code": start["code"], "claimSecret": start["claimSecret"]},
            )
            self.assertEqual(st, 200)
            return claim["device"]["id"], poll["deviceToken"]

        def send_hb(dev_id: str, dev_token: str, seq: int, payload: dict, caps: str = ""):
            hb_key = bytes.fromhex(crypto_v1.derive_hb_key_hex(dev_token))
            nonce = os.urandom(12)
            aad = f"hb:{dev_id}:{seq}".encode("utf-8")
            ct = AESGCM(hb_key).encrypt(nonce, json.dumps(payload).encode("utf-8"), aad)
            hdrs = {
                "Content-Type": "application/octet-stream",
                "X-SH-Enc": "aes256gcm-v1",
                "X-SH-Device": dev_id,
                "X-SH-Seq": str(seq),
            }
            if caps:
                hdrs["X-SH-Caps"] = caps
            req = urllib.request.Request(
                self.base_url + "/api/device/heartbeat",
                data=nonce + ct,
                method="POST",
                headers=hdrs,
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status

        def send_raw_ack(dev_id: str, wire: bytes, seq: int):
            req = urllib.request.Request(
                self.base_url + "/api/device/cmd-ack",
                data=wire,
                method="POST",
                headers={
                    "Content-Type": "application/octet-stream",
                    "X-SH-Enc": "aes256gcm-v1",
                    "X-SH-Device": dev_id,
                    "X-SH-Seq": str(seq),
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8"))

        owner = HttpClient(self.base_url)
        member = HttpClient(self.base_url)
        st, mode = owner.request("GET", "/api/hub/mode")
        self.assertEqual(st, 200)
        self.assertEqual(mode["stage"], "3B-2")

        owner.request("POST", "/api/auth/register", {"email": "own2@example.com", "password": "password123", "name": "Own"})
        member.request("POST", "/api/auth/register", {"email": "mem2@example.com", "password": "password123", "name": "Mem"})

        dev_id, dev_token = pair_board(owner, "AA:BB:CC:33:00:02", "Casa Sec")
        self.assertEqual(send_hb(dev_id, dev_token, 10, {"fwVersion": "1.12.22.01"}, caps="cmd-v1"), 200)

        st, _ = owner.request("POST", f"/api/devices/{dev_id}/members", {"email": "mem2@example.com", "role": "member"})
        self.assertEqual(st, 200)

        # Member role restrictions
        for blocked_sub in ("boiler/on", "setup/zone-add", "ota/pull", "config/system", "console/tail", "system/reboot"):
            st, body = member.request("POST", f"/api/devices/{dev_id}/api/{blocked_sub}", {})
            self.assertEqual(st, 403, blocked_sub)
            self.assertEqual(body["error"], "insufficient_role", blocked_sub)

        # Owner remote diagnostics allowlist checks
        for allowed_sub in ("console/tail", "system/reboot"):
            norm_path, status_code, err = hub_server.validate_cloud_command(allowed_sub, "", "owner")
            self.assertEqual(status_code, 0, allowed_sub)
            self.assertEqual(norm_path, f"/api/{allowed_sub}", allowed_sub)
            self.assertIsNone(err, allowed_sub)

        # Owner allowlist restrictions
        for blocked_path in (
            "/api/wifi/setup",
            "/api/cloud/unpair",
            "/api/config/credentials",
            "/api/auth/lan-lock",
            "/api/web/update",
            "/api/dev/sensor",
            "/api/diag/inject",
            "/api/console/send",
            "/api/relay/test",
        ):
            st, body = owner.request("POST", f"/api/devices/{dev_id}{blocked_path}", {})
            self.assertEqual(st, 403, blocked_path)
            self.assertEqual(body["error"], "command_not_allowed_in_cloud", blocked_path)

        # Raw traversal & invalid query rejection
        cookie_hdr = "; ".join(f"{c.name}={c.value}" for c in owner.cj)
        for bad_path in (
            f"/api/devices/{dev_id}/api/zones/../wifi/setup",
            f"/api/devices/{dev_id}/api/zones/setpoint?a=1%20b=2",
            f"/api/devices/{dev_id}/api/zones/setpoint?a=1&b=..%2F",
        ):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            conn.request("POST", bad_path, body=b"{}", headers={"Cookie": cookie_hdr, "Content-Type": "application/json"})
            resp = conn.getresponse()
            resp.read()
            conn.close()
            self.assertIn(resp.status, (400, 403), bad_path)

        # cmd-ack replay & tampered cipher rejection
        hb_key_hex = crypto_v1.derive_hb_key_hex(dev_token)
        replay_wire = encrypt_cmd_ack(hb_key_hex, dev_id, 10, {"results": []})
        st, body = send_raw_ack(dev_id, replay_wire, 10)
        self.assertEqual(st, 409)
        self.assertEqual(body["error"], "replay_rejected")

        tampered = bytearray(encrypt_cmd_ack(hb_key_hex, dev_id, 11, {"results": []}))
        tampered[-1] ^= 0xFF
        st, body = send_raw_ack(dev_id, bytes(tampered), 11)
        self.assertEqual(st, 401)
        self.assertEqual(body["error"], "invalid_cipher")

        # Timeout returns 504
        old_timeout = hub_server.CMD_WAIT_TIMEOUT_SEC
        hub_server.CMD_WAIT_TIMEOUT_SEC = 0.35
        try:
            st, _ = owner.request("POST", f"/api/devices/{dev_id}/api/zones/setpoint", {"id": 1, "target": 22})
            self.assertEqual(st, 504)
        finally:
            hub_server.CMD_WAIT_TIMEOUT_SEC = old_timeout

        # Offline board returns 503
        with self.srv.hub_db._lock:
            self.srv.hub_db._conn.execute(
                "UPDATE devices SET last_seen_at = ? WHERE id = ?",
                (int(time.time()) - 120, dev_id),
            )
            self.srv.hub_db._conn.commit()
        st, _ = owner.request("POST", f"/api/devices/{dev_id}/api/zones/setpoint", {"id": 1, "target": 22})
        self.assertEqual(st, 503)

        # Legacy 3B-1 board (no X-SH-Caps: cmd-v1) reports supportsCommands=False and returns 501
        leg_id, leg_tok = pair_board(owner, "AA:BB:CC:33:00:03", "Casa Legacy")
        self.assertEqual(send_hb(leg_id, leg_tok, 1, {"fwVersion": "1.12.21.01"}, caps=""), 200)
        st, devs = owner.request("GET", "/api/devices")
        leg_dev = next(d for d in devs["devices"] if d["id"] == leg_id)
        self.assertFalse(leg_dev["supportsCommands"])
        st, _ = owner.request("POST", f"/api/devices/{leg_id}/api/zones/setpoint", {"id": 1, "target": 22})
        self.assertEqual(st, 501)


class HubHistoryUnitTest(unittest.TestCase):
    def test_boiler_status_precedence_and_bool_outdoor(self):
        with tempfile.TemporaryDirectory() as tmp:
            database = hub_db.HubDB(Path(tmp))
            try:
                base_ts = ((int(time.time()) // 300) * 300) - 900
                dev_id = "dev-hist-1"
                base_zones = [
                    {"id": 1, "currentTemp": 21.5, "sensorValid": True, "relayEngaged": False},
                    {"id": 2, "currentTemp": 0.0, "sensorValid": False, "relayEngaged": False},
                ]
                with database._lock:
                    database._conn.execute(
                        "INSERT INTO devices(id, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                        (dev_id, "AA:BB:CC:DD:EE:01", "Test Hist", "hash", "2026-01-01T00:00:00Z"),
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": True, "zones": base_zones},
                            "boilerStatus": {"boiler": "OFF"},
                        },
                        base_ts,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": False, "zones": base_zones},
                            "boilerStatus": {"boilerOn": False},
                        },
                        base_ts + 300,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": -4.5, "zones": base_zones},
                            "boilerStatus": {"state": "OFF"},
                        },
                        base_ts + 600,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": 2.0, "zones": [{"id": 1, "currentTemp": 22.5, "sensorValid": True}]},
                            "boilerStatus": {"freeHeap": 89000},
                        },
                        base_ts + 900,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "OFF", "outdoorTemp": 1.0, "zones": [{"id": 1, "currentTemp": True, "sensorValid": True}]},
                            "boilerStatus": {"boiler": True},
                        },
                        base_ts + 1200,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": 3.0, "zones": base_zones},
                            "boilerStatus": {"boilerOn": False, "state": "ON"},
                        },
                        base_ts + 1500,
                    )
                    database._record_history_sample(
                        dev_id,
                        {
                            "zones": {"boiler": "ON", "outdoorTemp": 4.0, "zones": base_zones},
                            "boilerStatus": {"boiler": ""},
                        },
                        base_ts + 1800,
                    )
                    database._conn.commit()

                h24 = database.get_device_history(dev_id, "24h")
                pts = h24["points"]
                self.assertEqual(len(pts), 7)
                # Explicit OFF via boiler / boilerOn / state overrides stale zones.boiler == ON
                self.assertEqual(pts[0][5] & 0x01, 0)
                self.assertEqual(pts[1][5] & 0x01, 0)
                self.assertEqual(pts[2][5] & 0x01, 0)
                # Missing explicit boiler key falls back to zones.boiler == ON
                self.assertEqual(pts[3][5] & 0x01, 1)
                # Explicit boolean boiler=True overrides zones.boiler == OFF; currentTemp=True rejected
                self.assertEqual(pts[4][5] & 0x01, 1)
                self.assertEqual(pts[4][1], 0.0)
                # Ordered precedence: boilerOn=False wins over state=ON
                self.assertEqual(pts[5][5] & 0x01, 0)
                # Blank string boiler="" is not explicit, so falls back to zones.boiler == ON
                self.assertEqual(pts[6][5] & 0x01, 1)
                # Bool outdoorTemp rejected to -100.0 sentinel; valid float preserved
                self.assertEqual(pts[0][4], -100.0)
                self.assertEqual(pts[1][4], -100.0)
                self.assertEqual(pts[2][4], -4.5)
                self.assertEqual(pts[3][4], 2.0)
                # 5d mode excludes unrecorded 0.0 zone slots when averaging
                h5d = database.get_device_history(dev_id, "5d")
                self.assertGreaterEqual(len(h5d["points"]), 1)
                self.assertTrue(all(p[2] == 0.0 for p in h5d["points"]))
            finally:
                database._conn.close()

    def test_setpoint_command_coalescing_prevents_queue_full(self):
        with tempfile.TemporaryDirectory() as tmp:
            database = hub_db.HubDB(Path(tmp))
            try:
                dev_id = "dev-coal-1"
                uid = "usr-coal-1"
                with database._lock:
                    database._conn.execute(
                        "INSERT INTO devices(id, mac, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                        (dev_id, "AA:BB:CC:DD:EE:02", "CoalBoard", "hash", "2026-01-01T00:00:00Z"),
                    )
                    database._conn.commit()

                # Rapidly enqueue 20 setpoint updates for zone 1 (> max_pending=8):
                # each new pending setpoint supersedes the previous one so queue never fills.
                last_cid = None
                all_superseded: list[str] = []
                for step in range(20):
                    tgt = f"{23.0 - step * 0.1:.1f}"
                    sup: list[str] = []
                    cid, err = database.enqueue_command(
                        dev_id,
                        uid,
                        "/api/zones/setpoint",
                        "application/x-www-form-urlencoded",
                        f"id=1&target={tgt}",
                        max_pending=8,
                        superseded_out=sup,
                    )
                    self.assertIsNone(err)
                    self.assertIsNotNone(cid)
                    all_superseded.extend(sup)
                    last_cid = cid

                # Zone 2 setpoint stays independent (not superseded by zone 1)
                z2_cid, z2_err = database.enqueue_command(
                    dev_id,
                    uid,
                    "/api/zones/setpoint",
                    "application/x-www-form-urlencoded",
                    "id=2&target=20.5",
                    max_pending=8,
                )
                self.assertIsNone(z2_err)
                self.assertEqual(len(all_superseded), 19)

                claimed = database.claim_pending_commands(dev_id, limit=10)
                self.assertEqual(len(claimed), 2)
                by_id = {c["id"]: c["body"] for c in claimed}
                self.assertEqual(by_id[last_cid], "id=1&target=21.1")
                self.assertEqual(by_id[z2_cid], "id=2&target=20.5")
            finally:
                database._conn.close()

    def test_audit_trail_commands_fw_change_ota_security_and_export(self):
        # 1. Redaction sanity check (passwords, tokens, bindkeys, api keys)
        red_json = hub_db.sanitize_audit_payload(
            "/api/ble/bindkey",
            json.dumps({"mac": "A4:C1:38:00:00:01", "bindkey": "secretkey123", "password": "pw", "apiKey": "AIzaSecret"}),
        )
        self.assertNotIn("secretkey123", red_json)
        self.assertNotIn("AIzaSecret", red_json)
        self.assertIn("[REDACTED]", red_json)
        red_form = hub_db.sanitize_audit_payload("/api/auth/login", "email=a%40b.com&password=MySecretPassword&target=22.5")
        self.assertNotIn("MySecretPassword", red_form)
        self.assertIn("[REDACTED]", red_form)
        self.assertIn("target=22.5", red_form)

        # 2. Full HTTP + DB audit flow
        with tempfile.TemporaryDirectory() as tmp:
            srv = hub_server.make_server("127.0.0.1", 0, Path(tmp), admin_token="adm-audit-tok-123")
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{port}"
            try:
                c_own = HttpClient(base)
                c_mem = HttpClient(base)
                c_str = HttpClient(base)
                c_anon = HttpClient(base)

                # Register owner + member + stranger
                st, _ = c_own.request("POST", "/api/auth/register", {"email": "owner@audit.test", "password": "StrongPassword1!", "name": "Owner"})
                self.assertEqual(st, 201)
                st, _ = c_mem.request("POST", "/api/auth/register", {"email": "member@audit.test", "password": "StrongPassword1!", "name": "Member"})
                self.assertEqual(st, 201)
                st, _ = c_str.request("POST", "/api/auth/register", {"email": "stranger@audit.test", "password": "StrongPassword1!", "name": "Stranger"})
                self.assertEqual(st, 201)

                # Failed login audit
                st, _ = c_anon.request("POST", "/api/auth/login", {"email": "owner@audit.test", "password": "WrongPassword!"})
                self.assertEqual(st, 401)

                # Pair + claim a device
                st, ps = c_anon.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:11:22:33", "name": "AuditBoard", "fwVersion": "1.12.26.02"})
                self.assertEqual(st, 200)
                st, cl = c_own.request("POST", "/api/devices/claim", {"code": ps["code"], "name": "AuditBoard"})
                self.assertEqual(st, 200)
                dev_id = cl["device"]["id"]
                st, pp = c_anon.request("POST", "/api/device/pair/poll", {"code": ps["code"], "claimSecret": ps["claimSecret"]})
                self.assertEqual(st, 200)
                dev_tok = pp["deviceToken"]

                # Add member
                st, _ = c_own.request("POST", f"/api/devices/{dev_id}/members", {"email": "member@audit.test", "role": "member"})
                self.assertEqual(st, 200)

                # Heartbeat with same FW -> no fw_changed; then new FW -> exactly 1 fw_changed; repeat -> still 1
                hb_headers = {"Authorization": f"Bearer {dev_tok}"}
                for fw in ("1.12.26.02", "1.12.26.05", "1.12.26.05"):
                    st, _ = c_anon.request("POST", "/api/device/heartbeat", {"fwVersion": fw, "zones": {"zones": []}}, headers=hb_headers)
                    self.assertEqual(st, 200)

                # Unauthorized admin audit -> 401
                st, _ = c_anon.request("GET", "/api/admin/audit")
                self.assertEqual(st, 401)

                # OTA publish via admin token
                ota_headers = {"Authorization": "Bearer adm-audit-tok-123"}
                st, _ = c_anon.request("POST", "/api/admin/ota/upload?file=latest.json", {"version": "1.12.26.05", "critical": False}, headers=ota_headers)
                self.assertEqual(st, 200)

                # Device audit access control: owner=200, member=403, stranger=403
                st, d_aud = c_own.request("GET", f"/api/devices/{dev_id}/audit")
                self.assertEqual(st, 200)
                actions = [e["action"] for e in d_aud["events"]]
                self.assertIn("device_claim", actions)
                self.assertIn("member_add", actions)
                self.assertEqual(actions.count("fw_changed"), 1)

                st, _ = c_mem.request("GET", f"/api/devices/{dev_id}/audit")
                self.assertEqual(st, 403)
                st, _ = c_str.request("GET", f"/api/devices/{dev_id}/audit")
                self.assertEqual(st, 403)

                # Device audit CSV export
                req_csv = urllib.request.Request(f"{base}/api/devices/{dev_id}/audit?format=csv")
                with c_own.opener.open(req_csv, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    csv_bytes = resp.read()
                    self.assertTrue(csv_bytes.startswith(b"\xef\xbb\xbfid,timestamp_utc,"))
                    self.assertIn(b"fw_changed", csv_bytes)

                # Admin audit JSON includes login_fail, ota_publish, and fw_changed
                st, adm_aud = c_anon.request("GET", "/api/admin/audit?limit=100", headers={"Authorization": "Bearer adm-audit-tok-123"})
                self.assertEqual(st, 200)
                adm_actions = [e["action"] for e in adm_aud["events"]]
                self.assertIn("login_fail", adm_actions)
                self.assertIn("ota_publish", adm_actions)
                self.assertIn("fw_changed", adm_actions)
            finally:
                srv.shutdown()
                srv.server_close()
                srv.hub_db.close()

    def test_ota_status_pending_overlay_and_stale_manifest(self):
        import os
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from crypto_v1 import decrypt_heartbeat_response, encrypt_cmd_ack

        with tempfile.TemporaryDirectory() as tmp:
            srv = hub_server.make_server("127.0.0.1", 0, Path(tmp), admin_token="adm-ota-tok-456")
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{port}"
            try:
                owner = HttpClient(base)
                esp = HttpClient(base)
                st, _ = owner.request("POST", "/api/auth/register", {"email": "ota@test.local", "password": "StrongPassword1!", "name": "Owner"})
                self.assertEqual(st, 201)

                # Seed Hub latest.json at 1.12.26.06
                st, _ = esp.request(
                    "POST",
                    "/api/admin/ota/upload?file=latest.json",
                    {"version": "1.12.26.06", "notes": "Fix OTA UI", "critical": False},
                    headers={"Authorization": "Bearer adm-ota-tok-456"},
                )
                self.assertEqual(st, 200)

                # Pair & claim board
                st, ps = esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:44:55:66", "name": "OtaBoard", "fwVersion": "1.12.26.02"})
                self.assertEqual(st, 200)
                st, cl = owner.request("POST", "/api/devices/claim", {"code": ps["code"], "name": "OtaBoard"})
                self.assertEqual(st, 200)
                dev_id = cl["device"]["id"]
                st, pp = esp.request("POST", "/api/device/pair/poll", {"code": ps["code"], "claimSecret": ps["claimSecret"]})
                self.assertEqual(st, 200)
                dev_tok = pp["deviceToken"]
                hb_key_hex = crypto_v1.derive_hb_key_hex(dev_tok)
                hb_key = bytes.fromhex(hb_key_hex)

                def send_hb(seq: int, ota_snap: dict, fw_ver: str = "1.12.26.02"):
                    nonce = os.urandom(12)
                    aad = f"hb:{dev_id}:{seq}".encode("utf-8")
                    body = {"fwVersion": fw_ver, "zones": {"zones": []}, "ota": ota_snap}
                    ct = AESGCM(hb_key).encrypt(nonce, json.dumps(body).encode("utf-8"), aad)
                    req = urllib.request.Request(
                        f"{base}/api/device/heartbeat",
                        data=nonce + ct,
                        method="POST",
                        headers={
                            "Content-Type": "application/octet-stream",
                            "X-SH-Enc": "aes256gcm-v1",
                            "X-SH-Device": dev_id,
                            "X-SH-Seq": str(seq),
                            "X-SH-Caps": "cmd-v1",
                        },
                    )
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        return decrypt_heartbeat_response(hb_key_hex, dev_id, seq, resp.read())

                def send_ack(seq: int, payload: dict):
                    wire = encrypt_cmd_ack(hb_key_hex, dev_id, seq, payload)
                    req = urllib.request.Request(
                        f"{base}/api/device/cmd-ack",
                        data=wire,
                        method="POST",
                        headers={
                            "Content-Type": "application/octet-stream",
                            "X-SH-Enc": "aes256gcm-v1",
                            "X-SH-Device": dev_id,
                            "X-SH-Seq": str(seq),
                        },
                    )
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        return resp.status

                def dispatch_and_ack(subpath: str, ack_seq: int, hb_seq: int, resp_obj: dict):
                    res_box: dict = {}

                    def caller():
                        res_box["res"] = owner.request("POST", f"/api/devices/{dev_id}/api/{subpath}", {})

                    th = threading.Thread(target=caller)
                    th.start()
                    cmds = []
                    for _ in range(40):
                        time.sleep(0.05)
                        with srv.hub_db._lock:
                            cnt = srv.hub_db._conn.execute(
                                "SELECT COUNT(*) FROM device_commands WHERE device_id = ? AND status = 'pending'",
                                (dev_id,),
                            ).fetchone()[0]
                        if cnt > 0:
                            hb = send_hb(hb_seq, stale_ota)
                            cmds = hb.get("commands", [])
                            break
                    self.assertEqual(len(cmds), 1)
                    st_ack = send_ack(
                        ack_seq,
                        {
                            "results": [
                                {
                                    "id": cmds[0]["id"],
                                    "status": 200,
                                    "contentType": "application/json",
                                    "body": json.dumps(resp_obj),
                                }
                            ],
                        },
                    )
                    self.assertEqual(st_ack, 200)
                    th.join(timeout=5)
                    self.assertEqual(res_box["res"][0], 200)

                stale_ota = {
                    "currentVersion": "1.12.26.02",
                    "latestVersion": "1.12.26.03",
                    "updateAvailable": True,
                    "state": "error",
                    "progressPct": 15,
                    "lastError": "UI SHA-256 invalid sau descarcare incompleta",
                }
                send_hb(1, stale_ota)

                # 1. Stale manifest detected
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(st, 200)
                self.assertEqual(ota["hubLatestVersion"], "1.12.26.06")
                self.assertIs(ota["hubUpdateAvailable"], True)
                self.assertIs(ota["manifestStale"], True)
                self.assertEqual(ota["state"], "error")

                # 2. ota/pull -> downloading overlay (no snap-back to error)
                dispatch_and_ack("ota/pull", ack_seq=3, hb_seq=2, resp_obj={"status": "ok", "state": "downloading"})
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(st, 200)
                self.assertEqual(ota["state"], "downloading")
                self.assertEqual(ota["lastError"], "")
                self.assertEqual(ota["progressPct"], 0)

                # 3. Next heartbeat clears overlay and updates state to up-to-date
                send_hb(
                    4,
                    {
                        "currentVersion": "1.12.26.06",
                        "latestVersion": "1.12.26.06",
                        "updateAvailable": False,
                        "state": "idle",
                        "progressPct": 100,
                        "lastError": "",
                    },
                    fw_ver="1.12.26.06",
                )
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(st, 200)
                self.assertEqual(ota["state"], "idle")
                self.assertIs(ota["hubUpdateAvailable"], False)
                self.assertIs(ota["manifestStale"], False)

                # 4. ota/check -> checking overlay cleared on next heartbeat
                stale_ota["state"] = "error"
                dispatch_and_ack("ota/check", ack_seq=6, hb_seq=5, resp_obj={"status": "ok", "state": "checking"})
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(ota["state"], "checking")
                self.assertEqual(ota["lastError"], "")
                send_hb(7, {"currentVersion": "1.12.26.06", "latestVersion": "1.12.26.06", "updateAvailable": False, "state": "idle", "lastError": ""}, fw_ver="1.12.26.06")
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(ota["state"], "idle")

                # 5. ota/pull with waiting_boiler_off overlay
                dispatch_and_ack("ota/pull", ack_seq=9, hb_seq=8, resp_obj={"status": "ok", "state": "waiting_boiler_off"})
                st, ota = owner.request("GET", f"/api/devices/{dev_id}/api/ota/status")
                self.assertEqual(ota["state"], "waiting_boiler_off")
                self.assertEqual(ota["lastError"], "")
            finally:
                srv.shutdown()
                srv.server_close()
                srv.hub_db.close()

    def test_admin_overhaul_and_change_password(self):
        import os
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        with tempfile.TemporaryDirectory() as tmp:
            srv = hub_server.make_server("127.0.0.1", 0, Path(tmp), admin_token="adm-overhaul-tok")
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{port}"
            try:
                # 1. Verify /admin HTML has scoped tab selector and new AI & Cote tab
                with urllib.request.urlopen(f"{base}/admin", timeout=5) as resp:
                    html_body = resp.read().decode("utf-8")
                self.assertIn("#mainTabs [data-tab]", html_body)
                self.assertIn('data-tab="ai"', html_body)
                self.assertIn("MySmartHome Admin", html_body)

                boss = HttpClient(base)
                client2 = HttpClient(base)
                adm = HttpClient(base)
                esp = HttpClient(base)

                st, r1 = boss.request("POST", "/api/auth/register", {"email": "boss@test.local", "password": "OldPassword1!", "name": "Boss"})
                self.assertEqual(st, 201)
                boss_id = r1["user"]["id"]
                self.assertEqual(r1["user"]["role"], "superadmin")

                st, r2 = client2.request("POST", "/api/auth/register", {"email": "u2@test.local", "password": "UserPass123!", "name": "User2"})
                self.assertEqual(st, 201)
                u2_id = r2["user"]["id"]

                # 2. User change-password validates old password, keeps current session, rejects old password on new login
                st, bad_pw = client2.request("POST", "/api/auth/change-password", {"oldPassword": "Wrong", "newPassword": "NewUserPass1!"})
                self.assertEqual(st, 400)
                self.assertEqual(bad_pw["error"], "invalid_old_password")

                st, short_pw = client2.request("POST", "/api/auth/change-password", {"oldPassword": "UserPass123!", "newPassword": "short"})
                self.assertEqual(st, 400)
                self.assertEqual(short_pw["error"], "password_too_short")

                st, ok_pw = client2.request("POST", "/api/auth/change-password", {"oldPassword": "UserPass123!", "newPassword": "NewUserPass1!"})
                self.assertEqual(st, 200)
                st, me2 = client2.request("GET", "/api/auth/me")
                self.assertEqual(st, 200)
                self.assertEqual(me2["user"]["email"], "u2@test.local")

                probe = HttpClient(base)
                st, _ = probe.request("POST", "/api/auth/login", {"email": "u2@test.local", "password": "UserPass123!"})
                self.assertEqual(st, 401)
                st, _ = probe.request("POST", "/api/auth/login", {"email": "u2@test.local", "password": "NewUserPass1!"})
                self.assertEqual(st, 200)

                # 3. Admin actions: manual verify, reset code, role guard, delete user
                st, _ = adm.request("POST", "/api/admin/login", {"token": "adm-overhaul-tok"})
                self.assertEqual(st, 200)

                # Cannot demote or delete last superadmin
                st, dem_err = adm.request("POST", f"/api/admin/users/{boss_id}/role", {"role": "user"})
                self.assertEqual(st, 400)
                self.assertEqual(dem_err["error"], "cannot_demote_last_superadmin")
                st, del_err = adm.request("POST", f"/api/admin/users/{boss_id}/delete")
                self.assertEqual(st, 400)
                self.assertEqual(del_err["error"], "cannot_delete_last_superadmin")

                # Manual verify & reset code for u2
                st, _ = adm.request("POST", f"/api/admin/users/{u2_id}/verify-email")
                self.assertEqual(st, 200)
                st, rst = adm.request("POST", f"/api/admin/users/{u2_id}/reset-code")
                self.assertEqual(st, 200)
                self.assertEqual(len(rst["code"]), 6)

                # Pair a device for boss & send heartbeat with boilerStatus + cmd-v1
                st, ps = esp.request("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:77:88:99", "name": "TestPlacă", "fwVersion": "1.12.26.06"})
                st, cl = boss.request("POST", "/api/devices/claim", {"code": ps["code"], "name": "TestPlacă"})
                dev_id = cl["device"]["id"]
                st, pp = esp.request("POST", "/api/device/pair/poll", {"code": ps["code"], "claimSecret": ps["claimSecret"]})
                hb_key = bytes.fromhex(crypto_v1.derive_hb_key_hex(pp["deviceToken"]))
                nonce = os.urandom(12)
                hb_body = {
                    "fwVersion": "1.12.26.06",
                    "boilerStatus": {"boilerOn": True, "freeHeap": 81920, "wifiRssi": -58, "uptimeSec": 7200},
                }
                ct = AESGCM(hb_key).encrypt(nonce, json.dumps(hb_body).encode("utf-8"), f"hb:{dev_id}:1".encode("utf-8"))
                hb_req = urllib.request.Request(
                    f"{base}/api/device/heartbeat",
                    data=nonce + ct,
                    method="POST",
                    headers={
                        "Content-Type": "application/octet-stream",
                        "X-SH-Enc": "aes256gcm-v1",
                        "X-SH-Device": dev_id,
                        "X-SH-Seq": "1",
                        "X-SH-Caps": "cmd-v1",
                    },
                )
                with urllib.request.urlopen(hb_req, timeout=5) as hb_resp:
                    self.assertEqual(hb_resp.status, 200)

                # Admin overview returns live board health & serverHealth
                st, ov = adm.request("GET", "/api/admin/overview")
                self.assertEqual(st, 200)
                self.assertIn("serverHealth", ov)
                dev_row = ov["devices"][0]
                self.assertTrue(dev_row["boilerOn"])
                self.assertEqual(dev_row["freeHeap"], 81920)
                self.assertEqual(dev_row["rssi"], -58)

                # Admin rename, device action, check-all, audit outcome filter, and delete u2
                st, ren = adm.request("POST", f"/api/admin/devices/{dev_id}/rename", {"name": "OlariRenamed"})
                self.assertEqual(st, 200)
                self.assertEqual(ren["name"], "OlariRenamed")

                st, act = adm.request("POST", f"/api/admin/devices/{dev_id}/action", {"action": "ota_check"})
                self.assertEqual(st, 200)
                st, ca = adm.request("POST", "/api/admin/ota/check-all")
                self.assertEqual(st, 200)
                self.assertEqual(ca["queued"], 1)

                st, aud = adm.request("GET", "/api/admin/audit?outcome=ok&limit=10&offset=0")
                self.assertEqual(st, 200)
                self.assertTrue(len(aud["events"]) > 0)

                st, _ = adm.request("POST", f"/api/admin/users/{u2_id}/delete")
                self.assertEqual(st, 200)
            finally:
                srv.shutdown()
                srv.server_close()
                srv.hub_db.close()


if __name__ == "__main__":
    unittest.main()

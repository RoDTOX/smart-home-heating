#!/usr/bin/env python3
"""SQLite SaaS persistence for SmartHeating Cloud Hub (Etapa 3B-1)."""

import hashlib
import hmac
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs

_AUDIT_REDACT_PARTS = (
    "pass",
    "token",
    "secret",
    "key",
    "totp",
    "code",
    "auth",
    "cookie",
    "credential",
)


def _is_sensitive_audit_key(k: str) -> bool:
    low = str(k).lower()
    return any(p in low for p in _AUDIT_REDACT_PARTS)


def _redact_audit_obj(val):
    if isinstance(val, dict):
        return {k: ("[REDACTED]" if _is_sensitive_audit_key(k) else _redact_audit_obj(v)) for k, v in val.items()}
    if isinstance(val, list):
        return [_redact_audit_obj(x) for x in val]
    return val


def sanitize_audit_payload(path: str, body: str) -> str:
    if not body:
        return ""
    stripped = body.strip()
    low_path = (path or "").lower()
    if any(tok in low_path for tok in ("bindkey", "credential", "totp", "password", "auth/")):
        if not stripped:
            return ""
    try:
        if stripped.startswith("{") or stripped.startswith("["):
            redacted = _redact_audit_obj(json.loads(stripped))
            out = json.dumps(redacted, ensure_ascii=False, separators=(",", ":"))
            return out[:240]
        if "=" in stripped:
            qs = parse_qs(stripped, keep_blank_values=True)
            parts: list[str] = []
            for k, vals in qs.items():
                if _is_sensitive_audit_key(k):
                    parts.append(f"{k}=[REDACTED]")
                else:
                    parts.append(f"{k}={','.join(vals)}")
            return "&".join(parts)[:240]
    except Exception:
        pass
    return stripped[:120]

PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
SNAPSHOT_KEYS = ("zones", "boilerStatus", "diag", "ble", "schedule", "ota", "gasReadings", "events", "configSystem", "bindkeys")
DEVICE_ROLES = ("owner", "installer", "member")


def _is_truthy(val: object) -> bool:
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return math.isfinite(val) and val != 0
    if isinstance(val, str):
        return val.strip().lower() in ("1", "true", "on", "yes")
    return False


def utc_iso(ts: int | None = None) -> str:
    dt = datetime.fromtimestamp(ts if ts is not None else int(time.time()), tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_hex(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    iters = 120_000
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iters)
    return f"pbkdf2_sha256${iters}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters_s, salt_hex, dk_hex = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iters = int(iters_s)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iters)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def normalize_code(code: str) -> str:
    return "".join(ch for ch in (code or "").strip().upper() if ch.isalnum())


def serial_from_mac(mac: str) -> str:
    hex_only = "".join(ch for ch in (mac or "").strip().upper() if ch in "0123456789ABCDEF")
    if len(hex_only) < 6:
        return ""
    return f"SH-{hex_only[-6:]}"


class HubDB:
    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "hub.db"
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._init_schema()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                pass_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS devices (
                id TEXT PRIMARY KEY,
                mac TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                fw_version TEXT NOT NULL DEFAULT '',
                token_hash TEXT NOT NULL,
                last_seen_at INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS device_members (
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                invited_by TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                PRIMARY KEY (device_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS pair_sessions (
                code TEXT PRIMARY KEY,
                mac TEXT NOT NULL,
                name TEXT NOT NULL,
                fw_version TEXT NOT NULL,
                claim_secret_hash TEXT NOT NULL,
                claimed_device_id TEXT NOT NULL DEFAULT '',
                minted_token TEXT NOT NULL DEFAULT '',
                expires_at INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS device_snapshots (
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                key TEXT NOT NULL,
                payload TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (device_id, key)
            );
            CREATE TABLE IF NOT EXISTS device_history (
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                bucket_ts INTEGER NOT NULL,
                z1 REAL NOT NULL DEFAULT 0,
                z2 REAL NOT NULL DEFAULT 0,
                z3 REAL NOT NULL DEFAULT 0,
                z4 REAL NOT NULL DEFAULT 0,
                z5 REAL NOT NULL DEFAULT 0,
                z6 REAL NOT NULL DEFAULT 0,
                z7 REAL NOT NULL DEFAULT 0,
                z8 REAL NOT NULL DEFAULT 0,
                h1 INTEGER NOT NULL DEFAULT 0,
                h2 INTEGER NOT NULL DEFAULT 0,
                h3 INTEGER NOT NULL DEFAULT 0,
                h4 INTEGER NOT NULL DEFAULT 0,
                h5 INTEGER NOT NULL DEFAULT 0,
                h6 INTEGER NOT NULL DEFAULT 0,
                h7 INTEGER NOT NULL DEFAULT 0,
                h8 INTEGER NOT NULL DEFAULT 0,
                outdoor REAL NOT NULL DEFAULT -100,
                flags INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (device_id, bucket_ts)
            );
            CREATE TABLE IF NOT EXISTS device_commands (
                id TEXT PRIMARY KEY,
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL,
                path TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'application/x-www-form-urlencoded',
                body TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                http_status INTEGER NOT NULL DEFAULT 0,
                resp_content_type TEXT NOT NULL DEFAULT 'application/json',
                resp_body TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                completed_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_device_commands_dev_status
                ON device_commands(device_id, status, created_at);
            CREATE TABLE IF NOT EXISTS reset_tokens (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS email_verify_tokens (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS totp_secrets (
                subject TEXT PRIMARY KEY,
                secret TEXT NOT NULL DEFAULT '',
                pending_secret TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 0,
                recovery_hashes TEXT NOT NULL DEFAULT '[]',
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS ai_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS ai_usage_daily (
                user_id TEXT NOT NULL,
                day TEXT NOT NULL,
                count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, day)
            );
            CREATE TABLE IF NOT EXISTS ai_feedback_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                model TEXT NOT NULL DEFAULT '',
                summary TEXT NOT NULL DEFAULT '',
                items_json TEXT NOT NULL DEFAULT '[]'
            );
            CREATE INDEX IF NOT EXISTS idx_ai_feedback_dev_ts
                ON ai_feedback_reports(device_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS audit_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at INTEGER NOT NULL,
                category TEXT NOT NULL,
                action TEXT NOT NULL,
                actor_user_id TEXT NOT NULL DEFAULT '',
                actor_email TEXT NOT NULL DEFAULT '',
                actor_role TEXT NOT NULL DEFAULT '',
                actor_ip TEXT NOT NULL DEFAULT '',
                device_id TEXT NOT NULL DEFAULT '',
                device_name TEXT NOT NULL DEFAULT '',
                target TEXT NOT NULL DEFAULT '',
                outcome TEXT NOT NULL DEFAULT 'ok',
                detail TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_audit_dev_created ON audit_events(device_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_audit_cat_created ON audit_events(category, created_at DESC);
            """
        )
        self._ensure_columns(
            "device_history",
            {f"z{k}": "REAL NOT NULL DEFAULT 0" for k in range(4, 9)},
        )
        self._ensure_columns(
            "users",
            {
                "email_verified": "INTEGER NOT NULL DEFAULT 0",
                "verified_at": "TEXT NOT NULL DEFAULT ''",
            },
        )
        self._ensure_columns(
            "devices",
            {
                "serial": "TEXT NOT NULL DEFAULT ''",
                "lan_ip": "TEXT NOT NULL DEFAULT ''",
                "activated_at": "TEXT NOT NULL DEFAULT ''",
                "hb_key": "TEXT NOT NULL DEFAULT ''",
                "last_seq": "INTEGER NOT NULL DEFAULT 0",
                "cmd_caps": "TEXT NOT NULL DEFAULT ''",
            },
        )
        self._ensure_columns(
            "pair_sessions",
            {
                "lan_ip": "TEXT NOT NULL DEFAULT ''",
                "wan_ip": "TEXT NOT NULL DEFAULT ''",
            },
        )
        self._ensure_columns(
            "device_history",
            {f"h{i}": "INTEGER NOT NULL DEFAULT 0" for i in range(1, 9)},
        )
        rows = self._conn.execute("SELECT id, mac FROM devices WHERE serial = ''").fetchall()
        for r in rows:
            ser = serial_from_mac(r["mac"])
            if ser:
                self._conn.execute("UPDATE devices SET serial = ? WHERE id = ?", (ser, r["id"]))
        self._conn.commit()

    def _ensure_columns(self, table: str, cols: dict[str, str]) -> None:
        existing = {r["name"] for r in self._conn.execute(f"PRAGMA table_info({table})").fetchall()}
        for col_name, col_def in cols.items():
            if col_name not in existing:
                self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}")

    @staticmethod
    def _user_row_to_dict(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "email": row["email"],
            "name": row["name"],
            "role": row["role"],
            "emailVerified": bool(row["email_verified"]),
            "createdAt": row["created_at"],
        }

    # ---------------- Users & Auth ----------------
    def create_user(self, email: str, password: str, name: str = "") -> tuple[dict | None, str | None]:
        norm_email = (email or "").strip().lower()
        clean_name = (name or "").strip() or norm_email.split("@")[0]
        if "@" not in norm_email or len(norm_email) < 5:
            return None, "invalid_email"
        if not password or len(password) < 8:
            return None, "password_too_short"

        with self._lock:
            existing = self._conn.execute("SELECT id FROM users WHERE email = ?", (norm_email,)).fetchone()
            if existing:
                return None, "email_exists"
            cnt = self._conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            role = "superadmin" if cnt == 0 else "user"
            uid = "usr_" + secrets.token_hex(6)
            now_s = utc_iso()
            self._conn.execute(
                "INSERT INTO users(id, email, name, pass_hash, role, email_verified, verified_at, created_at) VALUES (?, ?, ?, ?, ?, 0, '', ?)",
                (uid, norm_email, clean_name[:60], hash_password(password), role, now_s),
            )
            self._conn.commit()
            return {
                "id": uid,
                "email": norm_email,
                "name": clean_name[:60],
                "role": role,
                "emailVerified": False,
                "createdAt": now_s,
            }, None

    def authenticate_user(self, email: str, password: str) -> dict | None:
        norm_email = (email or "").strip().lower()
        with self._lock:
            row = self._conn.execute(
                "SELECT id, email, name, pass_hash, role, email_verified, created_at FROM users WHERE email = ?",
                (norm_email,),
            ).fetchone()
        if not row or not verify_password(password or "", row["pass_hash"]):
            return None
        return self._user_row_to_dict(row)

    def create_session(self, user_id: str, ttl_sec: int = 2592000) -> str:
        raw_token = secrets.token_hex(32)
        now = int(time.time())
        with self._lock:
            self._conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
            self._conn.execute(
                "INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
                (sha256_hex(raw_token), user_id, now + ttl_sec, utc_iso(now)),
            )
            self._conn.commit()
        return raw_token

    def get_session_user(self, raw_token: str) -> dict | None:
        if not raw_token:
            return None
        now = int(time.time())
        th = sha256_hex(raw_token)
        with self._lock:
            row = self._conn.execute(
                """
                SELECT u.id, u.email, u.name, u.role, u.email_verified, u.created_at, s.expires_at
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ?
                """,
                (th,),
            ).fetchone()
            if not row:
                return None
            if row["expires_at"] < now:
                self._conn.execute("DELETE FROM sessions WHERE token_hash = ?", (th,))
                self._conn.commit()
                return None
        return self._user_row_to_dict(row)

    def create_verify_token(self, user_id: str, ttl_sec: int = 86400) -> str:
        now = int(time.time())
        raw = secrets.token_urlsafe(24)
        th = sha256_hex(raw)
        with self._lock:
            self._conn.execute(
                "DELETE FROM email_verify_tokens WHERE user_id = ? OR expires_at < ? OR used = 1",
                (user_id, now),
            )
            self._conn.execute(
                "INSERT INTO email_verify_tokens(token_hash, user_id, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
                (th, user_id, now + ttl_sec, utc_iso(now)),
            )
            self._conn.commit()
        return raw

    def consume_verify_token(self, raw_token: str) -> tuple[dict | None, str | None]:
        tok = (raw_token or "").strip()
        if not tok:
            return None, "missing_token"
        now = int(time.time())
        th = sha256_hex(tok)
        with self._lock:
            row = self._conn.execute(
                "SELECT token_hash, user_id, expires_at, used FROM email_verify_tokens WHERE token_hash = ?",
                (th,),
            ).fetchone()
            if not row or row["used"] != 0 or row["expires_at"] < now:
                return None, "invalid_or_expired_token"
            self._conn.execute(
                "UPDATE users SET email_verified = 1, verified_at = ? WHERE id = ?",
                (utc_iso(now), row["user_id"]),
            )
            self._conn.execute("UPDATE email_verify_tokens SET used = 1 WHERE token_hash = ?", (th,))
            user_row = self._conn.execute(
                "SELECT id, email, name, role, email_verified, created_at FROM users WHERE id = ?",
                (row["user_id"],),
            ).fetchone()
            self._conn.commit()
            return (self._user_row_to_dict(user_row) if user_row else None), None

    def delete_session(self, raw_token: str) -> None:
        if not raw_token:
            return
        with self._lock:
            self._conn.execute("DELETE FROM sessions WHERE token_hash = ?", (sha256_hex(raw_token),))
            self._conn.commit()

    def create_reset_token(self, email: str, ttl_sec: int = 900) -> tuple[str | None, dict | None]:
        norm_email = (email or "").strip().lower()
        now = int(time.time())
        with self._lock:
            user = self._conn.execute("SELECT id, email, name FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not user:
                return None, None
            self._conn.execute("DELETE FROM reset_tokens WHERE expires_at < ? OR used = 1", (now,))
            code = "".join(secrets.choice(PAIR_ALPHABET) for _ in range(6))
            th = sha256_hex(f"{norm_email}:{code}")
            self._conn.execute(
                "INSERT OR REPLACE INTO reset_tokens(token_hash, user_id, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
                (th, user["id"], now + ttl_sec, utc_iso(now)),
            )
            self._conn.commit()
            return code, {"id": user["id"], "email": user["email"], "name": user["name"]}

    def consume_reset_token(self, email: str, code: str, new_password: str) -> tuple[bool, str | None]:
        norm_email = (email or "").strip().lower()
        norm_code = normalize_code(code)
        if not new_password or len(new_password) < 8:
            return False, "password_too_short"
        if len(norm_code) != 6:
            return False, "invalid_code"
        now = int(time.time())
        th = sha256_hex(f"{norm_email}:{norm_code}")
        with self._lock:
            row = self._conn.execute(
                "SELECT token_hash, user_id, expires_at, used FROM reset_tokens WHERE token_hash = ?",
                (th,),
            ).fetchone()
            if not row or row["used"] != 0 or row["expires_at"] < now:
                return False, "invalid_or_expired_code"
            self._conn.execute("UPDATE users SET pass_hash = ? WHERE id = ?", (hash_password(new_password), row["user_id"]))
            self._conn.execute("UPDATE reset_tokens SET used = 1 WHERE token_hash = ?", (th,))
            self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (row["user_id"],))
            self._conn.commit()
        return True, None

    def change_user_password(
        self,
        user_id: str,
        old_password: str,
        new_password: str,
        keep_session_token: str = "",
    ) -> tuple[bool, str | None]:
        if not new_password or len(new_password) < 8:
            return False, "password_too_short"
        with self._lock:
            row = self._conn.execute(
                "SELECT id, pass_hash FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            if not row:
                return False, "user_not_found"
            if not verify_password(old_password or "", row["pass_hash"]):
                return False, "invalid_old_password"
            self._conn.execute(
                "UPDATE users SET pass_hash = ? WHERE id = ?",
                (hash_password(new_password), user_id),
            )
            if keep_session_token:
                self._conn.execute(
                    "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
                    (user_id, sha256_hex(keep_session_token)),
                )
            else:
                self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            self._conn.commit()
        return True, None

    # ---------------- Pairing & Devices ----------------
    def start_pair(
        self,
        mac: str,
        name: str = "SmartHeating",
        fw_version: str = "",
        ttl_sec: int = 3600,
        lan_ip: str = "",
        wan_ip: str = "",
    ) -> tuple[dict | None, str | None]:
        norm_mac = (mac or "").strip().upper()
        if len(norm_mac) < 6:
            return None, "invalid_mac"
        clean_name = (name or "SmartHeating").strip()[:48] or "SmartHeating"
        clean_fw = (fw_version or "").strip()[:32]
        clean_ip = (lan_ip or "").strip()[:45]
        clean_wan = (wan_ip or "").strip()[:64]
        now = int(time.time())
        claim_secret = secrets.token_hex(24)

        with self._lock:
            self._conn.execute("DELETE FROM pair_sessions WHERE expires_at < ?", (now,))
            self._conn.execute(
                "DELETE FROM pair_sessions WHERE mac = ? AND claimed_device_id = ''",
                (norm_mac,),
            )
            code = ""
            for _ in range(16):
                cand = "".join(secrets.choice(PAIR_ALPHABET) for _ in range(6))
                exists = self._conn.execute("SELECT 1 FROM pair_sessions WHERE code = ?", (cand,)).fetchone()
                if not exists:
                    code = cand
                    break
            if not code:
                return None, "code_generation_failed"

            self._conn.execute(
                """
                INSERT INTO pair_sessions(code, mac, name, fw_version, lan_ip, wan_ip, claim_secret_hash, claimed_device_id, minted_token, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)
                """,
                (code, norm_mac, clean_name, clean_fw, clean_ip, clean_wan, sha256_hex(claim_secret), now + ttl_sec, utc_iso(now)),
            )
            self._conn.commit()
        return {"code": code, "claimSecret": claim_secret, "expiresInSec": ttl_sec}, None

    def list_nearby_pairs(self, wan_ip: str) -> list[dict]:
        clean_wan = (wan_ip or "").strip()[:64]
        if not clean_wan:
            return []
        now = int(time.time())
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT code, mac, name, fw_version, lan_ip, expires_at
                FROM pair_sessions
                WHERE wan_ip = ? AND claimed_device_id = '' AND expires_at >= ?
                ORDER BY created_at DESC
                """,
                (clean_wan, now),
            ).fetchall()
            return [
                {
                    "code": f"{r['code'][:3]}-{r['code'][3:]}",
                    "serial": serial_from_mac(r["mac"]),
                    "name": r["name"],
                    "lanIp": r["lan_ip"],
                    "fwVersion": r["fw_version"],
                    "expiresInSec": max(0, r["expires_at"] - now),
                }
                for r in rows
            ]

    def claim_pair(self, code: str, user_id: str, device_name: str = "") -> tuple[dict | None, str | None]:
        raw_clean = re.sub(r"[^A-Za-z0-9]", "", (code or "").strip().upper())
        is_serial_input = raw_clean.startswith("SH") and len(raw_clean) == 8
        serial_target = f"SH-{raw_clean[2:]}" if is_serial_input else (f"SH-{raw_clean}" if len(raw_clean) == 6 else "")
        norm_code = normalize_code(code)
        if not is_serial_input and len(norm_code) != 6:
            return None, "invalid_code"
        now = int(time.time())

        with self._lock:
            ps = None
            if not is_serial_input:
                ps = self._conn.execute(
                    "SELECT * FROM pair_sessions WHERE code = ?",
                    (norm_code,),
                ).fetchone()
            if not ps and serial_target:
                candidates = self._conn.execute(
                    """
                    SELECT * FROM pair_sessions
                    WHERE claimed_device_id = '' AND expires_at >= ?
                    ORDER BY created_at DESC
                    """,
                    (now,),
                ).fetchall()
                for row in candidates:
                    if serial_from_mac(row["mac"]) == serial_target:
                        ps = row
                        break
            if not ps:
                if serial_target:
                    owned = self._conn.execute(
                        """
                        SELECT d.id FROM devices d
                        JOIN device_members dm ON dm.device_id = d.id
                        WHERE UPPER(d.serial) = ?
                        LIMIT 1
                        """,
                        (serial_target,),
                    ).fetchone()
                    if owned:
                        return None, "device_already_claimed"
                    return None, "device_not_ready"
                return None, "code_not_found"
            if ps["expires_at"] < now:
                self._conn.execute("DELETE FROM pair_sessions WHERE code = ?", (ps["code"],))
                self._conn.commit()
                return None, "code_expired"
            if ps["claimed_device_id"]:
                return None, "code_already_claimed"

            # PB-135: a board that already has members can only be re-claimed by one of them.
            # Anyone can open a pair session for a MAC, so a session alone proves nothing.
            owned = self._conn.execute(
                """
                SELECT d.id,
                       EXISTS(SELECT 1 FROM device_members m WHERE m.device_id = d.id AND m.user_id = ?) AS is_member,
                       (SELECT COUNT(*) FROM device_members m2 WHERE m2.device_id = d.id) AS members
                FROM devices d WHERE d.mac = ?
                """,
                (user_id, ps["mac"]),
            ).fetchone()
            if owned and owned["members"] > 0 and not owned["is_member"]:
                return None, "device_already_claimed"

            raw_token = secrets.token_hex(24)
            tok_hash = sha256_hex(raw_token)
            hb_key = hashlib.sha256(b"sh-hb-v1:" + raw_token.encode("utf-8")).hexdigest()
            clean_name = (device_name or "").strip()[:48]
            serial = serial_from_mac(ps["mac"])
            pair_ip = (ps["lan_ip"] or "").strip()[:45]
            existing = self._conn.execute("SELECT id, name, lan_ip, activated_at FROM devices WHERE mac = ?", (ps["mac"],)).fetchone()
            if existing:
                dev_id = existing["id"]
                final_name = clean_name or existing["name"] or ps["name"]
                final_ip = pair_ip or existing["lan_ip"]
                final_act = existing["activated_at"] or utc_iso(now)
                self._conn.execute(
                    "UPDATE devices SET name = ?, fw_version = ?, token_hash = ?, hb_key = ?, last_seq = 0, serial = COALESCE(NULLIF(serial, ''), ?), lan_ip = ?, activated_at = ? WHERE id = ?",
                    (final_name, ps["fw_version"], tok_hash, hb_key, serial, final_ip, final_act, dev_id),
                )
            else:
                dev_id = "dev_" + secrets.token_hex(5)
                final_name = clean_name or ps["name"] or "SmartHeating"
                now_iso = utc_iso(now)
                self._conn.execute(
                    "INSERT INTO devices(id, mac, serial, lan_ip, activated_at, name, fw_version, token_hash, hb_key, last_seq, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)",
                    (dev_id, ps["mac"], serial, pair_ip, now_iso, final_name, ps["fw_version"], tok_hash, hb_key, now_iso),
                )

            self._conn.execute(
                """
                INSERT INTO device_members(device_id, user_id, role, invited_by, created_at)
                VALUES (?, ?, 'owner', ?, ?)
                ON CONFLICT(device_id, user_id) DO UPDATE SET role = 'owner'
                """,
                (dev_id, user_id, user_id, utc_iso(now)),
            )
            self._conn.execute(
                "UPDATE pair_sessions SET claimed_device_id = ?, minted_token = ? WHERE code = ?",
                (dev_id, raw_token, ps["code"]),
            )
            self._conn.commit()
            return self.get_device_for_user(dev_id, user_id), None

    def poll_pair(self, code: str, claim_secret: str) -> tuple[dict | None, str | None]:
        norm_code = normalize_code(code)
        if len(norm_code) != 6 or not claim_secret:
            return None, "invalid_request"
        now = int(time.time())
        secret_hash = sha256_hex(claim_secret)

        with self._lock:
            ps = self._conn.execute("SELECT * FROM pair_sessions WHERE code = ?", (norm_code,)).fetchone()
            if not ps:
                return None, "not_found"
            if ps["expires_at"] < now:
                self._conn.execute("DELETE FROM pair_sessions WHERE code = ?", (norm_code,))
                self._conn.commit()
                return None, "expired"
            if not hmac.compare_digest(ps["claim_secret_hash"], secret_hash):
                return None, "forbidden"
            if not ps["claimed_device_id"]:
                return {"status": "pending"}, None

            token = ps["minted_token"]
            dev_id = ps["claimed_device_id"]
            if not token:
                return None, "already_delivered"
            # Wipe raw token immediately after single delivery
            self._conn.execute("UPDATE pair_sessions SET minted_token = '' WHERE code = ?", (norm_code,))
            self._conn.commit()
            return {"status": "claimed", "deviceId": dev_id, "deviceToken": token}, None

    def auth_device_token(self, raw_token: str) -> dict | None:
        if not raw_token:
            return None
        th = sha256_hex(raw_token)
        with self._lock:
            row = self._conn.execute("SELECT id, mac, name, fw_version FROM devices WHERE token_hash = ?", (th,)).fetchone()
        return dict(row) if row else None

    def get_device_crypto(self, device_id: str) -> dict | None:
        if not device_id:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT id, mac, name, fw_version, hb_key, last_seq FROM devices WHERE id = ?",
                (device_id,),
            ).fetchone()
        return dict(row) if row else None

    def save_heartbeat(
        self,
        device_id: str,
        fw_version: str,
        snapshots: dict,
        lan_ip: str = "",
        seq: int | None = None,
        cmd_caps: str | None = None,
    ) -> bool:
        now = int(time.time())
        clean_ip = (lan_ip or "").strip()[:45]
        with self._lock:
            cur = self._conn.execute(
                "SELECT last_seq, fw_version, name FROM devices WHERE id = ?",
                (device_id,),
            ).fetchone()
            if seq is not None:
                if not cur or int(seq) <= int(cur["last_seq"] or 0):
                    return False
            prev_fw = str(cur["fw_version"] or "").strip() if cur else ""
            dev_name = str(cur["name"] or "").strip() if cur else ""
            new_fw = fw_version[:32].strip() if fw_version else ""

            sets = ["last_seen_at = ?"]
            params: list = [now]
            if new_fw:
                sets.append("fw_version = ?")
                params.append(new_fw)
            if clean_ip:
                sets.append("lan_ip = ?")
                params.append(clean_ip)
            if seq is not None:
                sets.append("last_seq = ?")
                params.append(int(seq))
            if cmd_caps is not None:
                sets.append("cmd_caps = ?")
                params.append(str(cmd_caps)[:64])
            params.append(device_id)
            self._conn.execute(f"UPDATE devices SET {', '.join(sets)} WHERE id = ?", params)

            if new_fw and prev_fw and prev_fw != new_fw:
                self._conn.execute(
                    """
                    INSERT INTO audit_events(
                        created_at, category, action, actor_user_id, actor_email, actor_role,
                        actor_ip, device_id, device_name, target, outcome, detail
                    ) VALUES (?, 'firmware', 'fw_changed', '', '', 'device', ?, ?, ?, ?, 'ok', ?)
                    """,
                    (now, clean_ip[:64], device_id, dev_name, new_fw, f"{prev_fw} -> {new_fw}"[:300]),
                )

            for key in SNAPSHOT_KEYS:
                if key in snapshots and snapshots[key] is not None:
                    payload = json.dumps(snapshots[key], separators=(",", ":"))
                    self._conn.execute(
                        """
                        INSERT INTO device_snapshots(device_id, key, payload, updated_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(device_id, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
                        """,
                        (device_id, key, payload, now),
                    )
            self._record_history_sample(device_id, snapshots, now)
            self._conn.commit()
        return True

    def _record_history_sample(self, device_id: str, snapshots: dict, now: int) -> None:
        z_snap = snapshots.get("zones")
        if not isinstance(z_snap, dict):
            return
        raw_zones = z_snap.get("zones")
        if not isinstance(raw_zones, list):
            return
        z_temps = {i: 0.0 for i in range(1, 9)}
        z_hums = {i: 0 for i in range(1, 9)}
        ble_hum_by_mac: dict[str, float] = {}
        ble_hum_by_name: dict[str, float] = {}
        ble_snap = snapshots.get("ble")
        if not isinstance(ble_snap, dict):
            row = self._conn.execute(
                "SELECT payload FROM device_snapshots WHERE device_id = ? AND key = 'ble'",
                (device_id,),
            ).fetchone()
            if row and row["payload"]:
                try:
                    loaded = json.loads(row["payload"])
                    if isinstance(loaded, dict):
                        ble_snap = loaded
                except (TypeError, ValueError):
                    ble_snap = None
        if isinstance(ble_snap, dict) and isinstance(ble_snap.get("sensors"), list):
            for bs in ble_snap["sensors"]:
                if not isinstance(bs, dict):
                    continue
                raw_bh = bs.get("hum") if bs.get("hum") is not None else bs.get("humidity")
                if isinstance(raw_bh, bool) or raw_bh is None:
                    continue
                try:
                    bh_val = float(raw_bh)
                except (TypeError, ValueError):
                    continue
                if not (math.isfinite(bh_val) and 1.0 <= bh_val <= 100.0):
                    continue
                b_mac = str(bs.get("mac") or "").strip().upper()
                b_name = str(bs.get("name") or "").strip().upper()
                if b_mac:
                    ble_hum_by_mac[b_mac] = bh_val
                if b_name:
                    ble_hum_by_name[b_name] = bh_val
        flags = 0x80
        valve_bits = {
            1: 0x04,
            2: 0x08,
            3: 0x10,
            4: 0x100,
            5: 0x200,
            6: 0x400,
            7: 0x800,
            8: 0x1000,
        }
        for rz in raw_zones:
            if not isinstance(rz, dict):
                continue
            raw_id = rz.get("id")
            if isinstance(raw_id, bool):
                continue
            try:
                zid = int(raw_id or 0)
            except (TypeError, ValueError):
                continue
            if zid in z_temps:
                sensor_valid = rz.get("sensorValid")
                if sensor_valid is None or _is_truthy(sensor_valid):
                    raw_temp = rz.get("currentTemp")
                    if isinstance(raw_temp, bool):
                        t_val = 0.0
                    else:
                        try:
                            t_val = float(raw_temp if raw_temp is not None else 0.0)
                        except (TypeError, ValueError):
                            t_val = 0.0
                    if math.isfinite(t_val) and -20.0 <= t_val <= 60.0:
                        z_temps[zid] = round(t_val, 1)
                    raw_hum = rz.get("humidity") if rz.get("humidity") is not None else rz.get("hum")
                    if raw_hum is None:
                        s_mac = str(rz.get("sensorMac") or "").strip().upper()
                        s_name = str(rz.get("sensor") or "").strip().upper()
                        if s_mac and s_mac in ble_hum_by_mac:
                            raw_hum = ble_hum_by_mac[s_mac]
                        elif s_name and s_name in ble_hum_by_name:
                            raw_hum = ble_hum_by_name[s_name]
                    if not isinstance(raw_hum, bool) and raw_hum is not None:
                        try:
                            h_val = float(raw_hum)
                        except (TypeError, ValueError):
                            h_val = 0.0
                        if math.isfinite(h_val) and 1.0 <= h_val <= 100.0:
                            z_hums[zid] = int(round(h_val))
                if _is_truthy(rz.get("relayEngaged")) or _is_truthy(rz.get("valveOpen")) or _is_truthy(rz.get("relayOn")):
                    flags |= valve_bits[zid]
        b_snap = snapshots.get("boilerStatus")
        boiler_on = False
        has_explicit_boiler = False
        if isinstance(b_snap, dict):
            for key in ("boilerOn", "boiler", "state"):
                val = b_snap.get(key)
                if key in b_snap and (
                    isinstance(val, bool)
                    or (val is not None and str(val).strip() != "")
                ):
                    has_explicit_boiler = True
                    boiler_on = _is_truthy(val)
                    break
        if not has_explicit_boiler and isinstance(z_snap, dict):
            boiler_on = str(z_snap.get("boiler") or "").strip().upper() == "ON"
        if boiler_on:
            flags |= 0x01
        raw_out_val = z_snap.get("outdoorTemp")
        if isinstance(raw_out_val, bool):
            outdoor = -100.0
        else:
            try:
                raw_out = float(raw_out_val)
                outdoor = round(raw_out, 1) if math.isfinite(raw_out) and -60.0 <= raw_out <= 70.0 else -100.0
            except (TypeError, ValueError):
                outdoor = -100.0
        bucket_ts = (now // 300) * 300
        self._conn.execute(
            """
            INSERT INTO device_history(
                device_id, bucket_ts,
                z1, z2, z3, z4, z5, z6, z7, z8,
                h1, h2, h3, h4, h5, h6, h7, h8,
                outdoor, flags
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(device_id, bucket_ts) DO UPDATE SET
                z1 = CASE WHEN excluded.z1 > 1.0 THEN excluded.z1 ELSE device_history.z1 END,
                z2 = CASE WHEN excluded.z2 > 1.0 THEN excluded.z2 ELSE device_history.z2 END,
                z3 = CASE WHEN excluded.z3 > 1.0 THEN excluded.z3 ELSE device_history.z3 END,
                z4 = CASE WHEN excluded.z4 > 1.0 THEN excluded.z4 ELSE device_history.z4 END,
                z5 = CASE WHEN excluded.z5 > 1.0 THEN excluded.z5 ELSE device_history.z5 END,
                z6 = CASE WHEN excluded.z6 > 1.0 THEN excluded.z6 ELSE device_history.z6 END,
                z7 = CASE WHEN excluded.z7 > 1.0 THEN excluded.z7 ELSE device_history.z7 END,
                z8 = CASE WHEN excluded.z8 > 1.0 THEN excluded.z8 ELSE device_history.z8 END,
                h1 = CASE WHEN excluded.h1 > 0 THEN excluded.h1 ELSE device_history.h1 END,
                h2 = CASE WHEN excluded.h2 > 0 THEN excluded.h2 ELSE device_history.h2 END,
                h3 = CASE WHEN excluded.h3 > 0 THEN excluded.h3 ELSE device_history.h3 END,
                h4 = CASE WHEN excluded.h4 > 0 THEN excluded.h4 ELSE device_history.h4 END,
                h5 = CASE WHEN excluded.h5 > 0 THEN excluded.h5 ELSE device_history.h5 END,
                h6 = CASE WHEN excluded.h6 > 0 THEN excluded.h6 ELSE device_history.h6 END,
                h7 = CASE WHEN excluded.h7 > 0 THEN excluded.h7 ELSE device_history.h7 END,
                h8 = CASE WHEN excluded.h8 > 0 THEN excluded.h8 ELSE device_history.h8 END,
                outdoor = CASE WHEN excluded.outdoor > -90.0 THEN excluded.outdoor ELSE device_history.outdoor END,
                flags = device_history.flags | excluded.flags
            """,
            (
                device_id,
                bucket_ts,
                z_temps[1],
                z_temps[2],
                z_temps[3],
                z_temps[4],
                z_temps[5],
                z_temps[6],
                z_temps[7],
                z_temps[8],
                z_hums[1],
                z_hums[2],
                z_hums[3],
                z_hums[4],
                z_hums[5],
                z_hums[6],
                z_hums[7],
                z_hums[8],
                outdoor,
                flags,
            ),
        )
        self._conn.execute(
            "DELETE FROM device_history WHERE device_id = ? AND bucket_ts < ?",
            (device_id, now - 5 * 86400),
        )

    def clear_device_history(self, device_id: str) -> int:
        with self._lock:
            cur = self._conn.execute(
                "DELETE FROM device_history WHERE device_id = ?",
                (device_id,),
            )
            self._conn.commit()
            return int(cur.rowcount or 0)

    def get_device_history(self, device_id: str, range_name: str = "24h") -> dict:
        now = int(time.time())
        if range_name == "5d":
            step_sec = 1800
            since = now - 5 * 86400
        else:
            range_name = "24h"
            step_sec = 300
            since = now - 86400
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT bucket_ts, z1, z2, z3, z4, z5, z6, z7, z8,
                       h1, h2, h3, h4, h5, h6, h7, h8,
                       outdoor, flags
                FROM device_history
                WHERE device_id = ? AND bucket_ts >= ?
                ORDER BY bucket_ts ASC
                """,
                (device_id, since),
            ).fetchall()
        def _safe_zone_val(raw: object) -> float:
            try:
                v = float(raw)
            except (TypeError, ValueError):
                return 0.0
            return round(v, 1) if math.isfinite(v) else 0.0

        def _safe_hum_val(raw: object) -> int:
            try:
                v = float(raw)
            except (TypeError, ValueError):
                return 0
            return int(round(v)) if math.isfinite(v) and 1.0 <= v <= 100.0 else 0

        def _safe_out_val(raw: object) -> float:
            try:
                v = float(raw)
            except (TypeError, ValueError):
                return -100.0
            return round(v, 1) if math.isfinite(v) and v > -90.0 else -100.0

        if step_sec == 300:
            points = [
                [
                    i,
                    _safe_zone_val(r["z1"]),
                    _safe_zone_val(r["z2"]),
                    _safe_zone_val(r["z3"]),
                    _safe_out_val(r["outdoor"]),
                    int(r["flags"]),
                    _safe_zone_val(r["z4"]),
                    _safe_zone_val(r["z5"]),
                    _safe_zone_val(r["z6"]),
                    _safe_zone_val(r["z7"]),
                    _safe_zone_val(r["z8"]),
                ]
                for i, r in enumerate(rows)
            ]
            humidities = [[_safe_hum_val(r[f"h{k}"]) for k in range(1, 9)] for r in rows]
        else:
            buckets: dict[int, list] = {}
            for r in rows:
                b = (int(r["bucket_ts"]) // step_sec) * step_sec
                buckets.setdefault(b, []).append(r)
            points = []
            humidities = []
            for i, b in enumerate(sorted(buckets.keys())):
                grp = buckets[b]
                z_avgs = []
                h_avgs = []
                for k in range(1, 9):
                    vals = [
                        v
                        for x in grp
                        for v in (float(x[f"z{k}"]),)
                        if math.isfinite(v) and v > 1.0
                    ]
                    z_avgs.append(round(sum(vals) / len(vals), 1) if vals else 0.0)
                    h_vals = [
                        hv
                        for x in grp
                        for hv in (_safe_hum_val(x[f"h{k}"]),)
                        if hv > 0
                    ]
                    h_avgs.append(int(round(sum(h_vals) / len(h_vals))) if h_vals else 0)
                out_vals = [
                    v
                    for x in grp
                    for v in (float(x["outdoor"]),)
                    if math.isfinite(v) and v > -90.0
                ]
                fl = 0x80
                for x in grp:
                    fl |= int(x["flags"])
                boiler_duty = round(sum(1 for x in grp if (int(x["flags"]) & 0x01)) / len(grp), 3)
                points.append([
                    i,
                    z_avgs[0],
                    z_avgs[1],
                    z_avgs[2],
                    round(sum(out_vals) / len(out_vals), 1) if out_vals else -100.0,
                    fl,
                    z_avgs[3],
                    z_avgs[4],
                    z_avgs[5],
                    z_avgs[6],
                    z_avgs[7],
                    boiler_duty,
                ])
                humidities.append(h_avgs)
        return {
            "range": range_name,
            "stepSec": step_sec,
            "currentSlot": max(0, len(points) - 1),
            "points": points,
            "humidities": humidities,
        }

    def _device_row_to_dict(self, row: sqlite3.Row, role: str, now: int) -> dict:
        last_seen = int(row["last_seen_at"] or 0)
        age = (now - last_seen) if last_seen > 0 else None
        online = bool(last_seen > 0 and age is not None and age <= 65)
        members_rows = self._conn.execute(
            """
            SELECT u.id AS user_id, u.email, u.name, dm.role
            FROM device_members dm
            JOIN users u ON u.id = dm.user_id
            WHERE dm.device_id = ?
            ORDER BY CASE dm.role WHEN 'owner' THEN 0 WHEN 'installer' THEN 1 ELSE 2 END, u.email
            """,
            (row["id"],),
        ).fetchall()
        caps = [c.strip() for c in str(row["cmd_caps"] or "").split(",") if c.strip()]
        return {
            "id": row["id"],
            "mac": row["mac"],
            "serial": row["serial"] or serial_from_mac(row["mac"]),
            "lanIp": row["lan_ip"] or "",
            "activatedAt": row["activated_at"] or "",
            "name": row["name"],
            "fwVersion": row["fw_version"],
            "role": role,
            "online": online,
            "lastSeenSecAgo": age,
            "supportsCommands": ("cmd-v1" in caps),
            "members": [
                {"userId": m["user_id"], "email": m["email"], "name": m["name"], "role": m["role"]}
                for m in members_rows
            ],
        }

    def list_user_devices(self, user_id: str) -> list[dict]:
        now = int(time.time())
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT d.*, dm.role AS user_role
                FROM devices d
                JOIN device_members dm ON dm.device_id = d.id
                WHERE dm.user_id = ?
                ORDER BY d.created_at, d.name
                """,
                (user_id,),
            ).fetchall()
            return [self._device_row_to_dict(r, r["user_role"], now) for r in rows]

    def get_device_for_user(self, device_id: str, user_id: str) -> dict | None:
        now = int(time.time())
        with self._lock:
            row = self._conn.execute(
                """
                SELECT d.*, dm.role AS user_role
                FROM devices d
                JOIN device_members dm ON dm.device_id = d.id
                WHERE d.id = ? AND dm.user_id = ?
                """,
                (device_id, user_id),
            ).fetchone()
            if not row:
                return None
            return self._device_row_to_dict(row, row["user_role"], now)

    def get_user_device_role(self, user_id: str, device_id: str) -> str | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT role FROM device_members WHERE device_id = ? AND user_id = ?",
                (device_id, user_id),
            ).fetchone()
            return row["role"] if row else None

    def release_device(self, device_id: str) -> bool:
        """Forget a board: members, snapshots, token and key are deleted (FK cascade)."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM devices WHERE id = ?", (device_id,))
            self._conn.execute("DELETE FROM pair_sessions WHERE claimed_device_id = ?", (device_id,))
            self._conn.execute("DELETE FROM ai_feedback_reports WHERE device_id = ?", (device_id,))
            self._conn.commit()
            return cur.rowcount > 0

    def remove_device(self, device_id: str, actor_user_id: str) -> str | None:
        with self._lock:
            if self.get_user_device_role(actor_user_id, device_id) != "owner":
                return "forbidden"
            self.release_device(device_id)
            return None

    def rename_device(self, device_id: str, actor_user_id: str, name: str) -> tuple[dict | None, str | None]:
        clean = (name or "").strip()[:48]
        if not clean:
            return None, "invalid_name"
        with self._lock:
            role = self.get_user_device_role(actor_user_id, device_id)
            if role not in ("owner", "installer"):
                return None, "forbidden"
            self._conn.execute("UPDATE devices SET name = ? WHERE id = ?", (clean, device_id))
            self._conn.commit()
            return self.get_device_for_user(device_id, actor_user_id), None

    def add_device_member(
        self, device_id: str, actor_user_id: str, target_email: str, role: str = "member"
    ) -> tuple[dict | None, str | None]:
        if role not in DEVICE_ROLES:
            return None, "invalid_role"
        norm_email = (target_email or "").strip().lower()
        with self._lock:
            actor_role = self.get_user_device_role(actor_user_id, device_id)
            if actor_role != "owner":
                return None, "forbidden"
            target = self._conn.execute("SELECT id FROM users WHERE email = ?", (norm_email,)).fetchone()
            if not target:
                return None, "user_not_found"
            self._conn.execute(
                """
                INSERT INTO device_members(device_id, user_id, role, invited_by, created_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(device_id, user_id) DO UPDATE SET role = excluded.role, invited_by = excluded.invited_by
                """,
                (device_id, target["id"], role, actor_user_id, utc_iso()),
            )
            self._conn.commit()
            return self.get_device_for_user(device_id, actor_user_id), None

    def remove_device_member(
        self, device_id: str, actor_user_id: str, target_user_id: str
    ) -> tuple[dict | None, str | None]:
        with self._lock:
            actor_role = self.get_user_device_role(actor_user_id, device_id)
            if actor_role != "owner":
                return None, "forbidden"
            target_row = self._conn.execute(
                "SELECT role FROM device_members WHERE device_id = ? AND user_id = ?",
                (device_id, target_user_id),
            ).fetchone()
            if not target_row:
                return None, "member_not_found"
            if target_row["role"] == "owner":
                owner_cnt = self._conn.execute(
                    "SELECT COUNT(*) FROM device_members WHERE device_id = ? AND role = 'owner'",
                    (device_id,),
                ).fetchone()[0]
                if owner_cnt <= 1:
                    return None, "cannot_remove_last_owner"
            self._conn.execute(
                "DELETE FROM device_members WHERE device_id = ? AND user_id = ?",
                (device_id, target_user_id),
            )
            self._conn.commit()
            return self.get_device_for_user(device_id, actor_user_id), None

    def get_device_snapshot(self, device_id: str, key: str) -> str | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload FROM device_snapshots WHERE device_id = ? AND key = ?",
                (device_id, key),
            ).fetchone()
            return row["payload"] if row else None

    def get_device_snapshots(self, device_id: str, keys: tuple[str, ...]) -> dict[str, str]:
        if not keys:
            return {}
        placeholders = ",".join("?" for _ in keys)
        with self._lock:
            rows = self._conn.execute(
                f"SELECT key, payload FROM device_snapshots WHERE device_id = ? AND key IN ({placeholders})",
                (device_id, *keys),
            ).fetchall()
            return {r["key"]: r["payload"] for r in rows}

    # ---------------- Admin ----------------
    def admin_get_user(self, user_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return self._user_row_to_dict(row) if row else None

    def admin_revoke_user_sessions(self, user_id: str) -> tuple[int | None, str | None]:
        with self._lock:
            exists = self._conn.execute("SELECT 1 FROM users WHERE id = ?", (user_id,)).fetchone()
            if not exists:
                return None, "user_not_found"
            cur = self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            self._conn.commit()
            return cur.rowcount, None

    def admin_verify_user_email(self, user_id: str) -> tuple[bool, str | None]:
        with self._lock:
            row = self._conn.execute("SELECT id FROM users WHERE id = ?", (user_id,)).fetchone()
            if not row:
                return False, "user_not_found"
            self._conn.execute(
                "UPDATE users SET email_verified = 1, verified_at = ? WHERE id = ?",
                (utc_iso(), user_id),
            )
            self._conn.commit()
            return True, None

    def admin_set_user_role(self, user_id: str, role: str) -> tuple[bool, str | None]:
        if role not in ("user", "superadmin"):
            return False, "invalid_role"
        with self._lock:
            row = self._conn.execute("SELECT id, role FROM users WHERE id = ?", (user_id,)).fetchone()
            if not row:
                return False, "user_not_found"
            if row["role"] == "superadmin" and role != "superadmin":
                cnt = int(
                    self._conn.execute(
                        "SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin'"
                    ).fetchone()["c"]
                )
                if cnt <= 1:
                    return False, "cannot_demote_last_superadmin"
            self._conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))
            self._conn.commit()
            return True, None

    def admin_delete_user(self, user_id: str) -> tuple[bool, str | None]:
        with self._lock:
            row = self._conn.execute("SELECT id, role FROM users WHERE id = ?", (user_id,)).fetchone()
            if not row:
                return False, "user_not_found"
            if row["role"] == "superadmin":
                cnt = int(
                    self._conn.execute(
                        "SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin'"
                    ).fetchone()["c"]
                )
                if cnt <= 1:
                    return False, "cannot_delete_last_superadmin"
            owned = int(
                self._conn.execute(
                    "SELECT COUNT(*) AS c FROM device_members WHERE user_id = ? AND role = 'owner'",
                    (user_id,),
                ).fetchone()["c"]
            )
            if owned > 0:
                return False, "user_owns_devices"
            self._conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM totp_secrets WHERE subject = ?", (f"user:{user_id}",))
            self._conn.execute("DELETE FROM device_members WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM email_verify_tokens WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM reset_tokens WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM ai_usage_daily WHERE user_id = ?", (user_id,))
            self._conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
            self._conn.commit()
            return True, None

    def admin_rename_device(self, device_id: str, name: str) -> tuple[bool, str | None]:
        clean = (name or "").strip()[:48]
        if not clean:
            return False, "invalid_name"
        with self._lock:
            row = self._conn.execute("SELECT id FROM devices WHERE id = ?", (device_id,)).fetchone()
            if not row:
                return False, "device_not_found"
            self._conn.execute("UPDATE devices SET name = ? WHERE id = ?", (clean, device_id))
            self._conn.commit()
            return True, None

    def sync_device_name_from_board(self, device_id: str, raw_name: str) -> bool:
        """Accept validated deviceName pushed by the ESP32 heartbeat for 1:1 LAN<->Cloud parity."""
        if not isinstance(raw_name, str):
            return False
        cleaned = "".join(ch for ch in raw_name if ord(ch) >= 0x20 and ord(ch) != 0x7F and ch not in ('"', "\\")).strip()
        if not (1 <= len(cleaned) <= 32):
            return False
        with self._lock:
            cur = self._conn.execute(
                "UPDATE devices SET name = ? WHERE id = ? AND name != ?",
                (cleaned, device_id, cleaned),
            )
            if cur.rowcount > 0:
                self._conn.commit()
                return True
            return False

    def admin_get_device_snapshots(self, device_id: str) -> dict | None:
        with self._lock:
            dev = self._conn.execute(
                "SELECT id, serial, mac, name, fw_version, lan_ip, last_seen_at, activated_at, created_at, last_seq FROM devices WHERE id = ?",
                (device_id,),
            ).fetchone()
            if not dev:
                return None
            rows = self._conn.execute(
                "SELECT key, payload, updated_at FROM device_snapshots WHERE device_id = ?",
                (device_id,),
            ).fetchall()
            snaps: dict[str, dict] = {}
            for r in rows:
                try:
                    data = json.loads(r["payload"])
                except Exception:
                    data = r["payload"]
                snaps[r["key"]] = {"data": data, "updatedAt": r["updated_at"]}
            return {
                "device": {
                    "id": dev["id"],
                    "serial": dev["serial"] or serial_from_mac(dev["mac"]),
                    "mac": dev["mac"],
                    "name": dev["name"],
                    "fwVersion": dev["fw_version"],
                    "lanIp": dev["lan_ip"],
                    "lastSeenAt": dev["last_seen_at"],
                    "activatedAt": dev["activated_at"],
                    "createdAt": dev["created_at"],
                    "lastSeq": dev["last_seq"],
                },
                "snapshots": snaps,
            }

    def admin_overview(self, online_window_sec: int = 180) -> dict:
        now = int(time.time())
        day = time.strftime("%Y-%m-%d", time.gmtime(now))
        ai_st = self.get_ai_settings()
        with self._lock:
            ai_rows = self._conn.execute(
                "SELECT user_id, count FROM ai_usage_daily WHERE day = ?",
                (day,),
            ).fetchall()
            ai_by_user = {str(r["user_id"]): int(r["count"]) for r in ai_rows}
            ai_pool_used = sum(ai_by_user.values())
            act_row = self._conn.execute(
                "SELECT COUNT(DISTINCT user_id) AS n FROM device_members"
            ).fetchone()
            ai_active_users = max(1, int(act_row["n"]) if act_row else 1)
            ai_user_limit = max(
                ai_st["userMinDaily"],
                min(ai_st["userMaxDaily"], ai_st["dailyPoolLimit"] // ai_active_users),
            )

            user_rows = self._conn.execute(
                """
                SELECT u.*,
                       (SELECT COUNT(*) FROM device_members dm WHERE dm.user_id = u.id) AS device_count,
                       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at >= ?) AS active_sessions
                FROM users u
                ORDER BY u.created_at DESC
                """,
                (now,),
            ).fetchall()

            users = []
            users_verified = 0
            sessions_total = 0
            for u in user_rows:
                verified = bool(u["email_verified"])
                if verified:
                    users_verified += 1
                sess_cnt = int(u["active_sessions"])
                sessions_total += sess_cnt
                users.append(
                    {
                        "id": u["id"],
                        "email": u["email"],
                        "name": u["name"],
                        "role": u["role"],
                        "emailVerified": verified,
                        "verifiedAt": u["verified_at"] or "",
                        "createdAt": u["created_at"],
                        "deviceCount": int(u["device_count"]),
                        "activeSessions": sess_cnt,
                        "aiUsedToday": ai_by_user.get(u["id"], 0),
                        "aiLimitToday": ai_user_limit,
                    }
                )

            dev_rows = self._conn.execute(
                "SELECT id, serial, mac, name, fw_version, lan_ip, last_seen_at, activated_at, created_at, last_seq, cmd_caps FROM devices ORDER BY last_seen_at DESC, created_at DESC"
            ).fetchall()

            member_rows = self._conn.execute(
                """
                SELECT dm.device_id, dm.role, u.id AS user_id, u.email, u.name, u.email_verified
                FROM device_members dm
                JOIN users u ON u.id = dm.user_id
                ORDER BY CASE dm.role WHEN 'owner' THEN 0 WHEN 'installer' THEN 1 ELSE 2 END, u.email ASC
                """
            ).fetchall()
            members_by_dev: dict[str, list[dict]] = {}
            for m in member_rows:
                members_by_dev.setdefault(m["device_id"], []).append(
                    {
                        "userId": m["user_id"],
                        "email": m["email"],
                        "name": m["name"],
                        "role": m["role"],
                        "emailVerified": bool(m["email_verified"]),
                    }
                )

            snap_rows = self._conn.execute(
                "SELECT device_id, key, payload FROM device_snapshots WHERE key IN ('ota', 'diag', 'boilerStatus')"
            ).fetchall()
            snaps_by_dev: dict[str, dict[str, dict]] = {}
            for s in snap_rows:
                try:
                    parsed = json.loads(s["payload"])
                    if isinstance(parsed, dict):
                        snaps_by_dev.setdefault(s["device_id"], {})[s["key"]] = parsed
                except Exception:
                    pass

            devices = []
            online_cnt = 0
            offline_cnt = 0
            never_seen_cnt = 0
            fw_dist: dict[str, int] = {}
            ui_dist: dict[str, int] = {}

            for d in dev_rows:
                did = d["id"]
                last_seen = int(d["last_seen_at"] or 0)
                online = last_seen > 0 and (now - last_seen) <= online_window_sec
                if last_seen == 0:
                    never_seen_cnt += 1
                elif online:
                    online_cnt += 1
                else:
                    offline_cnt += 1

                dsnaps = snaps_by_dev.get(did, {})
                ota_snap = dsnaps.get("ota", {})
                diag_snap = dsnaps.get("diag", {})
                bs_snap = dsnaps.get("boilerStatus", {})
                fw_ver = (d["fw_version"] or str(ota_snap.get("fwVersion") or "")).strip() or "unknown"
                ui_ver = str(ota_snap.get("uiVersion") or ota_snap.get("uiVer") or "").strip() or "unknown"
                fw_dist[fw_ver] = fw_dist.get(fw_ver, 0) + 1
                ui_dist[ui_ver] = ui_dist.get(ui_ver, 0) + 1

                raw_dtcs = diag_snap.get("activeDtcs") or diag_snap.get("dtcs") or []
                active_dtcs = raw_dtcs if isinstance(raw_dtcs, list) else []

                def _safe_int(v: object) -> int:
                    try:
                        return int(float(str(v)))
                    except (TypeError, ValueError):
                        return 0

                boiler_on = bool(
                    _is_truthy(bs_snap.get("boilerOn"))
                    or _is_truthy(bs_snap.get("heatingOn"))
                    or _is_truthy(bs_snap.get("lastCommandOn"))
                )
                free_heap = _safe_int(bs_snap.get("freeHeap") or diag_snap.get("freeHeap") or 0)
                rssi = _safe_int(bs_snap.get("wifiRssi") or bs_snap.get("rssi") or diag_snap.get("rssi") or 0)
                uptime_sec = _safe_int(bs_snap.get("uptimeSec") or diag_snap.get("uptimeSec") or 0)

                devices.append(
                    {
                        "id": did,
                        "serial": d["serial"] or serial_from_mac(d["mac"]),
                        "mac": d["mac"],
                        "name": d["name"],
                        "fwVersion": fw_ver,
                        "uiVersion": ui_ver,
                        "lanIp": d["lan_ip"] or "",
                        "lastSeenAt": last_seen,
                        "online": online,
                        "activatedAt": d["activated_at"] or "",
                        "createdAt": d["created_at"],
                        "lastSeq": int(d["last_seq"] or 0),
                        "supportsCommands": ("cmd-v1" in [c.strip() for c in str(d["cmd_caps"] or "").split(",") if c.strip()]),
                        "activeDtcs": active_dtcs,
                        "dtcCount": len(active_dtcs),
                        "boilerOn": boiler_on,
                        "freeHeap": free_heap,
                        "rssi": rssi,
                        "uptimeSec": uptime_sec,
                        "otaState": str(ota_snap.get("state") or ""),
                        "otaError": str(ota_snap.get("lastError") or ""),
                        "members": members_by_dev.get(did, []),
                    }
                )

            return {
                "summary": {
                    "usersTotal": len(users),
                    "usersVerified": users_verified,
                    "activeSessionsTotal": sessions_total,
                    "devicesTotal": len(devices),
                    "devicesOnline": online_cnt,
                    "devicesOffline": offline_cnt,
                    "devicesNeverSeen": never_seen_cnt,
                    "fwDistribution": fw_dist,
                    "uiDistribution": ui_dist,
                    "onlineWindowSec": online_window_sec,
                    "serverTime": now,
                    "aiPoolUsedToday": ai_pool_used,
                    "aiPoolLimit": ai_st["dailyPoolLimit"],
                    "aiUserLimit": ai_user_limit,
                    "aiActiveUsers": ai_active_users,
                    "aiModel": ai_st["model"],
                    "aiConfigured": len(ai_st["apiKeys"]) > 0,
                },
                "devices": devices,
                "users": users,
            }

    # ---------------- Remote Commands (Etapa 3B-2) ----------------
    @staticmethod
    def _command_coalesce_key(path: str, body: str) -> str | None:
        base_path = path.split("?", 1)[0].rstrip("/")
        if not (base_path == "/api/zones/setpoint" or base_path.endswith("/zones/setpoint")):
            return None
        zone_id: str | None = None
        if body:
            stripped = body.strip()
            if stripped.startswith("{"):
                try:
                    parsed_json = json.loads(stripped)
                    if isinstance(parsed_json, dict) and parsed_json.get("id") is not None:
                        zone_id = str(parsed_json["id"]).strip()
                except Exception:
                    zone_id = None
            else:
                qs = parse_qs(stripped, keep_blank_values=False)
                vals = qs.get("id")
                if vals and vals[0].strip():
                    zone_id = vals[0].strip()
        return f"setpoint:{zone_id}" if zone_id else None

    def enqueue_command(
        self,
        device_id: str,
        user_id: str,
        path: str,
        content_type: str,
        body: str,
        cmd_id: str | None = None,
        ttl_sec: int = 60,
        max_pending: int = 8,
        superseded_out: list[str] | None = None,
    ) -> tuple[str | None, str | None]:
        now = int(time.time())
        ckey = self._command_coalesce_key(path, body)
        with self._lock:
            self._conn.execute(
                "UPDATE device_commands SET status = 'expired' WHERE device_id = ? AND status IN ('pending', 'sent') AND expires_at < ?",
                (device_id, now),
            )
            if ckey is not None:
                pend_rows = self._conn.execute(
                    "SELECT id, path, body FROM device_commands WHERE device_id = ? AND status = 'pending'",
                    (device_id,),
                ).fetchall()
                superseded_ids = [
                    r["id"]
                    for r in pend_rows
                    if self._command_coalesce_key(r["path"], r["body"]) == ckey
                ]
                for old_id in superseded_ids:
                    self._conn.execute(
                        """
                        UPDATE device_commands
                        SET status = 'done', http_status = 200,
                            resp_content_type = 'application/json; charset=utf-8',
                            resp_body = '{"status":"ok","superseded":true}',
                            completed_at = ?
                        WHERE id = ? AND status = 'pending'
                        """,
                        (now, old_id),
                    )
                    if superseded_out is not None:
                        superseded_out.append(old_id)
            cnt = self._conn.execute(
                "SELECT COUNT(*) AS c FROM device_commands WHERE device_id = ? AND status IN ('pending', 'sent')",
                (device_id,),
            ).fetchone()["c"]
            if int(cnt) >= max_pending:
                self._conn.commit()
                return None, "command_queue_full"
            cid = cmd_id or ("cmd_" + secrets.token_hex(12))
            self._conn.execute(
                """
                INSERT INTO device_commands(id, device_id, user_id, path, content_type, body, status, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (cid, device_id, user_id, path, content_type, body, now, now + ttl_sec),
            )
            self._conn.execute(
                "DELETE FROM device_commands WHERE device_id = ? AND status IN ('done', 'expired', 'timeout') AND created_at < ?",
                (device_id, now - 90 * 86400),
            )
            self._conn.commit()
            return cid, None

    def claim_pending_commands(self, device_id: str, limit: int = 4) -> list[dict]:
        now = int(time.time())
        with self._lock:
            self._conn.execute(
                "UPDATE device_commands SET status = 'expired' WHERE device_id = ? AND status IN ('pending', 'sent') AND expires_at < ?",
                (device_id, now),
            )
            rows = self._conn.execute(
                """
                SELECT id, path, content_type, body
                FROM device_commands
                WHERE device_id = ? AND status = 'pending' AND expires_at >= ?
                ORDER BY created_at ASC, rowid ASC
                LIMIT ?
                """,
                (device_id, now, limit),
            ).fetchall()
            out = []
            for r in rows:
                self._conn.execute("UPDATE device_commands SET status = 'sent' WHERE id = ?", (r["id"],))
                out.append({"id": r["id"], "path": r["path"], "ct": r["content_type"], "body": r["body"]})
            self._conn.commit()
            return out

    def record_cmd_ack(
        self,
        device_id: str,
        seq: int,
        results: list,
        snapshots: dict | None = None,
    ) -> tuple[bool, list[str]]:
        now = int(time.time())
        with self._lock:
            cur = self._conn.execute("SELECT last_seq FROM devices WHERE id = ?", (device_id,)).fetchone()
            if not cur or int(seq) <= int(cur["last_seq"] or 0):
                return False, []
            self._conn.execute(
                "UPDATE devices SET last_seen_at = ?, last_seq = ? WHERE id = ?",
                (now, int(seq), device_id),
            )
            if isinstance(snapshots, dict):
                for key in SNAPSHOT_KEYS:
                    if key in snapshots and snapshots[key] is not None:
                        payload = json.dumps(snapshots[key], separators=(",", ":"))
                        self._conn.execute(
                            """
                            INSERT INTO device_snapshots(device_id, key, payload, updated_at)
                            VALUES (?, ?, ?, ?)
                            ON CONFLICT(device_id, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
                            """,
                            (device_id, key, payload, now),
                        )
            done_ids: list[str] = []
            for item in results[:8]:
                if not isinstance(item, dict):
                    continue
                cid = str(item.get("id") or "")
                if not cid:
                    continue
                try:
                    st = int(item.get("status") or 502)
                except (TypeError, ValueError):
                    st = 502
                st = max(200, min(599, st))
                rct = str(item.get("contentType") or "application/json")[:64]
                rbody = str(item.get("body") or "")[:8192]
                upd = self._conn.execute(
                    """
                    UPDATE device_commands
                    SET status = 'done', http_status = ?, resp_content_type = ?, resp_body = ?, completed_at = ?
                    WHERE id = ? AND device_id = ? AND status IN ('pending', 'sent')
                    """,
                    (st, rct, rbody, now, cid, device_id),
                )
                if upd.rowcount > 0:
                    done_ids.append(cid)
            self._conn.commit()
            return True, done_ids

    def get_command(self, cmd_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM device_commands WHERE id = ?", (cmd_id,)).fetchone()
            return dict(row) if row else None

    def mark_command_timeout(self, cmd_id: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE device_commands SET status = 'timeout' WHERE id = ? AND status IN ('pending', 'sent')",
                (cmd_id,),
            )
            self._conn.commit()

    # --- TOTP 2FA (generic: subject='admin' or user_id) ---
    def get_totp(self, subject: str) -> dict:
        with self._lock:
            row = self._conn.execute(
                "SELECT secret, pending_secret, enabled, recovery_hashes FROM totp_secrets WHERE subject = ?",
                (subject,),
            ).fetchone()
            if not row:
                return {"enabled": False, "secret": "", "pendingSecret": "", "recoveryHashes": []}
            try:
                rec = json.loads(row["recovery_hashes"] or "[]")
                if not isinstance(rec, list):
                    rec = []
            except Exception:
                rec = []
            return {
                "enabled": bool(row["enabled"]) and bool(row["secret"]),
                "secret": row["secret"] or "",
                "pendingSecret": row["pending_secret"] or "",
                "recoveryHashes": [str(x) for x in rec],
            }

    def set_totp_pending(self, subject: str, pending_secret: str) -> None:
        now = utc_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO totp_secrets (subject, secret, pending_secret, enabled, recovery_hashes, updated_at)
                VALUES (?, '', ?, 0, '[]', ?)
                ON CONFLICT(subject) DO UPDATE SET pending_secret = excluded.pending_secret, updated_at = excluded.updated_at
                """,
                (subject, pending_secret, now),
            )
            self._conn.commit()

    def enable_totp(self, subject: str, secret: str, recovery_hashes: list[str]) -> None:
        now = utc_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO totp_secrets (subject, secret, pending_secret, enabled, recovery_hashes, updated_at)
                VALUES (?, ?, '', 1, ?, ?)
                ON CONFLICT(subject) DO UPDATE SET
                    secret = excluded.secret,
                    pending_secret = '',
                    enabled = 1,
                    recovery_hashes = excluded.recovery_hashes,
                    updated_at = excluded.updated_at
                """,
                (subject, secret, json.dumps(recovery_hashes), now),
            )
            self._conn.commit()

    def update_totp_recovery(self, subject: str, recovery_hashes: list[str]) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE totp_secrets SET recovery_hashes = ?, updated_at = ? WHERE subject = ?",
                (json.dumps(recovery_hashes), utc_iso(), subject),
            )
            self._conn.commit()

    def disable_totp(self, subject: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM totp_secrets WHERE subject = ?", (subject,))
            self._conn.commit()

    def get_ai_settings(self) -> dict:
        with self._lock:
            rows = self._conn.execute("SELECT key, value FROM ai_settings").fetchall()
        raw = {str(r["key"]): str(r["value"]) for r in rows}
        keys_str = raw.get("api_keys") if raw.get("api_keys", "").strip() else os.environ.get("GEMINI_API_KEYS", "")
        keys = [k.strip() for k in re.split(r"[\s,;]+", keys_str) if k.strip()]
        model = (raw.get("model") or os.environ.get("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
        fallbacks_str = raw.get("fallback_models") or os.environ.get(
            "GEMINI_FALLBACK_MODELS", "gemini-3.8-flash,gemini-flash-lite-latest"
        )
        fallbacks = [m.strip() for m in re.split(r"[\s,;]+", fallbacks_str) if m.strip()]

        def _int_val(db_k: str, env_k: str, default: int, lo: int, hi: int) -> int:
            s = raw.get(db_k) or os.environ.get(env_k) or ""
            try:
                v = int(s)
            except (TypeError, ValueError):
                v = default
            return max(lo, min(hi, v))

        pool_limit = _int_val("daily_pool_limit", "AI_DAILY_POOL_LIMIT", 500, 1, 100000)
        min_daily = _int_val("user_min_daily", "AI_USER_MIN_DAILY", 20, 1, 1000)
        max_daily = _int_val("user_max_daily", "AI_USER_MAX_DAILY", 30, min_daily, 1000)
        weekly_fb_limit = _int_val("weekly_feedback_limit", "AI_WEEKLY_FEEDBACK_LIMIT", 2, 1, 14)
        rr_index = _int_val("rr_index", "", 0, 0, 1_000_000_000)
        return {
            "apiKeys": keys,
            "model": model,
            "fallbackModels": fallbacks,
            "dailyPoolLimit": pool_limit,
            "userMinDaily": min_daily,
            "userMaxDaily": max_daily,
            "weeklyFeedbackLimit": weekly_fb_limit,
            "rrIndex": rr_index,
        }

    def set_ai_settings(self, patch: dict) -> dict:
        allowed: dict[str, str] = {}
        if "apiKeys" in patch:
            raw_keys = patch["apiKeys"]
            if isinstance(raw_keys, list):
                keys = [str(k).strip() for k in raw_keys if str(k).strip()]
            else:
                keys = [k.strip() for k in re.split(r"[\s,;]+", str(raw_keys or "")) if k.strip()]
            allowed["api_keys"] = ",".join(keys)
        if "model" in patch:
            m = str(patch["model"] or "").strip()
            if m:
                allowed["model"] = m
        if "fallbackModels" in patch:
            fm = patch["fallbackModels"]
            if isinstance(fm, list):
                items = [str(x).strip() for x in fm if str(x).strip()]
            else:
                items = [x.strip() for x in re.split(r"[\s,;]+", str(fm or "")) if x.strip()]
            allowed["fallback_models"] = ",".join(items)
        for src_k, db_k, lo, hi in (
            ("dailyPoolLimit", "daily_pool_limit", 1, 100000),
            ("userMinDaily", "user_min_daily", 1, 1000),
            ("userMaxDaily", "user_max_daily", 1, 1000),
            ("weeklyFeedbackLimit", "weekly_feedback_limit", 1, 14),
        ):
            if src_k in patch:
                try:
                    v = max(lo, min(hi, int(patch[src_k])))
                    allowed[db_k] = str(v)
                except (TypeError, ValueError):
                    pass
        if allowed:
            with self._lock:
                for k, v in allowed.items():
                    self._conn.execute(
                        "INSERT INTO ai_settings(key, value) VALUES (?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        (k, v),
                    )
                self._conn.commit()
        return self.get_ai_settings()

    def next_ai_key_index(self, key_count: int) -> int:
        if key_count <= 0:
            return 0
        with self._lock:
            row = self._conn.execute("SELECT value FROM ai_settings WHERE key = 'rr_index'").fetchone()
            cur = int(row["value"]) if row and str(row["value"]).isdigit() else 0
            nxt = (cur + 1) % max(1, key_count * 10000)
            self._conn.execute(
                "INSERT INTO ai_settings(key, value) VALUES ('rr_index', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(nxt),),
            )
            self._conn.commit()
            return cur % key_count

    def get_ai_quota_status(self, user_id: str) -> dict:
        settings = self.get_ai_settings()
        day = time.strftime("%Y-%m-%d", time.gmtime())
        with self._lock:
            row_u = self._conn.execute(
                "SELECT count FROM ai_usage_daily WHERE user_id = ? AND day = ?",
                (user_id, day),
            ).fetchone()
            used = int(row_u["count"]) if row_u else 0
            row_p = self._conn.execute(
                "SELECT COALESCE(SUM(count), 0) AS total FROM ai_usage_daily WHERE day = ?",
                (day,),
            ).fetchone()
            pool_used = int(row_p["total"]) if row_p else 0
            row_act = self._conn.execute(
                "SELECT COUNT(DISTINCT user_id) AS n FROM device_members",
            ).fetchone()
            active_users = max(1, int(row_act["n"]) if row_act else 1)
        pool_limit = settings["dailyPoolLimit"]
        min_daily = settings["userMinDaily"]
        max_daily = settings["userMaxDaily"]
        fair_share = pool_limit // active_users
        user_limit = max(min_daily, min(max_daily, fair_share))
        remaining = max(0, min(user_limit - used, pool_limit - pool_used))
        return {
            "day": day,
            "used": used,
            "limit": user_limit,
            "remaining": remaining,
            "poolUsed": pool_used,
            "poolLimit": pool_limit,
            "activeUsers": active_users,
        }

    def increment_ai_usage(self, user_id: str) -> dict:
        day = time.strftime("%Y-%m-%d", time.gmtime())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO ai_usage_daily(user_id, day, count)
                VALUES (?, ?, 1)
                ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1
                """,
                (user_id, day),
            )
            self._conn.commit()
        return self.get_ai_quota_status(user_id)

    def get_ai_feedback_state(self, device_id: str, now_ts: int | None = None) -> dict:
        settings = self.get_ai_settings()
        limit = int(settings.get("weeklyFeedbackLimit", 2))
        now = int(now_ts if now_ts is not None else time.time())
        window_days = 7
        cutoff = now - window_days * 86400
        with self._lock:
            window_rows = self._conn.execute(
                "SELECT created_at FROM ai_feedback_reports "
                "WHERE device_id = ? AND created_at >= ? ORDER BY created_at ASC",
                (device_id, cutoff),
            ).fetchall()
            latest = self._conn.execute(
                "SELECT id, device_id, user_id, created_at, model, summary, items_json "
                "FROM ai_feedback_reports WHERE device_id = ? "
                "ORDER BY created_at DESC, id DESC LIMIT 1",
                (device_id,),
            ).fetchone()
        used = len(window_rows)
        remaining = max(0, limit - used)
        next_reset = (int(window_rows[0]["created_at"]) + window_days * 86400) if (remaining == 0 and window_rows) else None
        report: dict | None = None
        if latest:
            try:
                parsed_items = json.loads(str(latest["items_json"] or "[]"))
                if not isinstance(parsed_items, list):
                    parsed_items = []
            except Exception:
                parsed_items = []
            report = {
                "id": int(latest["id"]),
                "deviceId": str(latest["device_id"]),
                "userId": str(latest["user_id"]),
                "createdAt": int(latest["created_at"]),
                "model": str(latest["model"] or ""),
                "summary": str(latest["summary"] or ""),
                "items": parsed_items,
            }
        return {
            "quota": {
                "used": used,
                "limit": limit,
                "remaining": remaining,
                "windowDays": window_days,
                "nextResetAt": next_reset,
            },
            "report": report,
        }

    def save_ai_feedback_report(
        self,
        device_id: str,
        user_id: str,
        model: str,
        summary: str,
        items: list[dict],
        now_ts: int | None = None,
    ) -> dict:
        now = int(now_ts if now_ts is not None else time.time())
        clean_items = items if isinstance(items, list) else []
        with self._lock:
            self._conn.execute(
                "INSERT INTO ai_feedback_reports(device_id, user_id, created_at, model, summary, items_json) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    str(device_id),
                    str(user_id),
                    now,
                    str(model or "")[:80],
                    str(summary or "")[:360],
                    json.dumps(clean_items, ensure_ascii=False),
                ),
            )
            self._conn.execute(
                "DELETE FROM ai_feedback_reports WHERE device_id = ? AND id NOT IN ("
                "SELECT id FROM ai_feedback_reports WHERE device_id = ? "
                "ORDER BY created_at DESC, id DESC LIMIT 10)",
                (str(device_id), str(device_id)),
            )
            self._conn.commit()
        return self.get_ai_feedback_state(device_id, now)

    # ---------------- Audit Trail ----------------
    def record_audit(
        self,
        category: str,
        action: str,
        actor_user_id: str = "",
        actor_email: str = "",
        actor_role: str = "",
        actor_ip: str = "",
        device_id: str = "",
        device_name: str = "",
        target: str = "",
        outcome: str = "ok",
        detail: str = "",
    ) -> int:
        now = int(time.time())
        cat = str(category or "system")[:32]
        act = str(action or "")[:64]
        uid = str(actor_user_id or "")[:64]
        email = str(actor_email or "")[:160]
        role = str(actor_role or "")[:32]
        ip = str(actor_ip or "")[:64]
        did = str(device_id or "")[:64]
        dname = str(device_name or "")[:120]
        tgt = str(target or "")[:180]
        out = str(outcome or "ok")[:32]
        det = str(detail or "")[:300]
        with self._lock:
            if did and not dname:
                r = self._conn.execute("SELECT name FROM devices WHERE id = ?", (did,)).fetchone()
                if r:
                    dname = str(r["name"] or "")[:120]
            if uid and not email:
                r = self._conn.execute("SELECT email FROM users WHERE id = ?", (uid,)).fetchone()
                if r:
                    email = str(r["email"] or "")[:160]
            cur = self._conn.execute(
                """
                INSERT INTO audit_events(
                    created_at, category, action, actor_user_id, actor_email, actor_role,
                    actor_ip, device_id, device_name, target, outcome, detail
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (now, cat, act, uid, email, role, ip, did, dname, tgt, out, det),
            )
            rowid = int(cur.lastrowid or 0)
            if rowid % 200 == 0:
                self._conn.execute("DELETE FROM audit_events WHERE created_at < ?", (now - 365 * 86400,))
            self._conn.commit()
            return rowid

    def list_audit(
        self,
        device_id: str | None = None,
        category: str | None = None,
        q: str | None = None,
        limit: int = 150,
        outcome: str | None = None,
        since_ts: int | None = None,
        offset: int = 0,
    ) -> list[dict]:
        lim = max(1, min(500, int(limit)))
        off = max(0, int(offset))
        where: list[str] = []
        params: list = []
        if device_id:
            where.append("device_id = ?")
            params.append(str(device_id))
        if category and category != "all":
            where.append("category = ?")
            params.append(str(category))
        if outcome and outcome != "all":
            where.append("outcome = ?")
            params.append(str(outcome))
        if since_ts is not None and int(since_ts) > 0:
            where.append("created_at >= ?")
            params.append(int(since_ts))
        if q and q.strip():
            like = f"%{q.strip().lower()}%"
            where.append(
                "("
                "LOWER(action) LIKE ? OR LOWER(actor_email) LIKE ? OR LOWER(actor_ip) LIKE ? "
                "OR LOWER(device_name) LIKE ? OR LOWER(target) LIKE ? OR LOWER(detail) LIKE ?"
                ")"
            )
            params.extend([like, like, like, like, like, like])
        sql = "SELECT * FROM audit_events"
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
        params.extend([lim, off])
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [
            {
                "id": int(r["id"]),
                "createdAt": int(r["created_at"]),
                "createdAtIso": utc_iso(int(r["created_at"])),
                "category": r["category"],
                "action": r["action"],
                "actorUserId": r["actor_user_id"],
                "actorEmail": r["actor_email"],
                "actorRole": r["actor_role"],
                "actorIp": r["actor_ip"],
                "deviceId": r["device_id"],
                "deviceName": r["device_name"],
                "target": r["target"],
                "outcome": r["outcome"],
                "detail": r["detail"],
            }
            for r in rows
        ]

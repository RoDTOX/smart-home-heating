#!/usr/bin/env python3
"""SmartHeating Cloud Hub (Etapa 3A + 3B-1 + 3B-2: Pull-OTA + Multi-Tenant SaaS + Remote Control)."""

import csv
import gzip
import hashlib
import hmac
import html
import io
import ipaddress
import json
import os
import re
import secrets
import shutil
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urlparse
from urllib.request import Request as UrlRequest, urlopen

from crypto_v1 import (
    decrypt_cmd_ack,
    decrypt_heartbeat,
    decrypt_pair_request,
    encrypt_heartbeat_response,
    encrypt_pair_response,
    load_or_create_hub_key,
)
from db import HubDB, SNAPSHOT_KEYS, sanitize_audit_payload
from mailer import is_smtp_configured, send_activation_email, send_reset_email, send_test_email, send_verification_email
from ratelimit import RateLimiter
from totp import (
    consume_recovery_code,
    generate_recovery_codes,
    generate_secret,
    otpauth_uri,
    qr_svg,
    verify_totp,
)

PORT = int(os.environ.get("PORT", "8080"))
DATA_DIR = Path(os.environ.get("SH_HUB_DATA_DIR", "/data"))
ADMIN_TOKEN = os.environ.get("SH_HUB_ADMIN_TOKEN", "")
MAX_UPLOAD_BYTES = 4 * 1024 * 1024
MAX_JSON_BYTES = 512 * 1024
SESSION_COOKIE = "sh_session"
SESSION_TTL_SEC = 2_592_000
ADMIN_COOKIE = "sh_admin_session"
ADMIN_SESSION_TTL_SEC = 43_200
GUIDE_FILE = Path(__file__).resolve().parent / "guide.html"
ADMIN_FILE = Path(__file__).resolve().parent / "admin.html"

ALLOWED_FILES = {
    "latest.json": "application/json; charset=utf-8",
    "firmware.bin": "application/octet-stream",
    "index.html.gz": "application/gzip",
    "cloud-index.html.gz": "application/gzip",
}

_ETAG_CACHE_LOCK = threading.Lock()
_ETAG_CACHE: dict[str, tuple[int, int, str]] = {}


def compute_file_etag(path: Path) -> str:
    key = str(path.resolve())
    st = path.stat()
    stamp = (st.st_mtime_ns, st.st_size)
    with _ETAG_CACHE_LOCK:
        cached = _ETAG_CACHE.get(key)
        if cached and cached[0] == stamp[0] and cached[1] == stamp[1]:
            return cached[2]
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    etag = f'W/"{h.hexdigest()[:16]}"'
    with _ETAG_CACHE_LOCK:
        _ETAG_CACHE[key] = (stamp[0], stamp[1], etag)
    return etag


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match or not etag:
        return False
    target = etag.strip()
    if target.startswith(("W/", "w/")):
        target = target[2:]
    if not target:
        return False
    for raw_tok in if_none_match.split(","):
        tok = raw_tok.strip()
        if not tok:
            continue
        if tok == "*":
            return True
        if tok.startswith(("W/", "w/")):
            tok = tok[2:]
        if tok == target:
            return True
    return False

SNAPSHOT_ROUTE_MAP = {
    "zones": "zones",
    "boiler/status": "boilerStatus",
    "diag/status": "diag",
    "ble/sensors": "ble",
    "schedule": "schedule",
    "ota/status": "ota",
    "boiler/gas-readings": "gasReadings",
    "diag/events": "events",
    "config/system": "configSystem",
    "ble/bindkeys": "bindkeys",
}

ACTIVE_POLL_SEC = 4
IDLE_POLL_SEC = 10
ACTIVE_VIEWER_WINDOW_SEC = 60
CMD_WAIT_TIMEOUT_SEC = 32
CMD_TTL_SEC = 60
CMD_MAX_PENDING_PER_DEVICE = 8
CMD_MAX_BODY_BYTES = 4096
CMD_MAX_RESP_BYTES = 8192

CLOUD_CMD_MEMBER_SUBPATHS = frozenset({
    "zones/setpoint",
    "zones/toggle",
    "zones/hold/clear",
    "zones/window/clear",
    "zones/window/threshold",
    "schedule/enable",
    "schedule/level",
    "schedule/slots",
    "schedule/reset",
    "schedule/mode",
    "schedule/constant",
    "schedule/moment",
    "schedule/names",
    "season",
})

CLOUD_CMD_OWNER_SUBPATHS = frozenset({
    "mode",
    "boiler/on",
    "boiler/off",
    "boiler/cancel",
    "boiler/runtime/reset",
    "boiler/gas-meter",
    "boiler/gas-meter/delete",
    "boiler/gas-meter/update",
    "zones/sensor",
    "zones/relay-test",
    "ble/bindkey",
    "setup/location",
    "setup/map-zone",
    "setup/zone-add",
    "setup/zone-delete",
    "setup/sensor-search",
    "setup/actuator-type",
    "setup/pump",
    "setup/sensor-timeout",
    "config/system",
    "config/import",
    "diag/clear",
    "diag/events/clear",
    "diag/log",
    "diag/exercise",
    "maint/selftest",
    "maint/exercise",
    "history/clear",
    "ota/config",
    "ota/check",
    "ota/pull",
    "ota/abort",
    "console/tail",
    "system/reboot",
    "system/factory-reset",
})


def _has_bad_path_chars(s: str) -> bool:
    if ".." in s or "//" in s or "#" in s or "\\" in s:
        return True
    for ch in s:
        oc = ord(ch)
        if oc < 0x20 or oc >= 0x7F or ch.isspace():
            return True
    return False


def validate_cloud_command(subpath: str, query: str, role: str) -> tuple[str | None, int, str | None]:
    sub_dec = unquote(subpath)
    q_dec = unquote(query) if query else ""
    if not subpath or _has_bad_path_chars(subpath) or _has_bad_path_chars(sub_dec):
        return None, 400, "invalid_command_path"
    if query and (_has_bad_path_chars(query) or _has_bad_path_chars(q_dec)):
        return None, 400, "invalid_command_path"
    full_path = f"/api/{subpath}" + (f"?{query}" if query else "")
    if len(full_path) > 160:
        return None, 400, "invalid_command_path"
    if subpath in CLOUD_CMD_MEMBER_SUBPATHS:
        if role not in ("owner", "installer", "member"):
            return None, 403, "insufficient_role"
        return full_path, 0, None
    if subpath in CLOUD_CMD_OWNER_SUBPATHS:
        if role in ("owner", "installer"):
            return full_path, 0, None
        return None, 403, "insufficient_role"
    return None, 403, "command_not_allowed_in_cloud"


def _parse_version_quad(s: str) -> tuple[int, int, int, int] | None:
    if not s:
        return None
    raw = str(s).strip()
    if raw.startswith(("v", "V")):
        raw = raw[1:]
    if not raw:
        return None
    parts = raw.split(".")
    if not (1 <= len(parts) <= 4):
        return None
    vals: list[int] = [0, 0, 0, 0]
    for i, p in enumerate(parts):
        if not p or not p.isascii() or not p.isdigit():
            return None
        v = int(p)
        if v > 99999:
            return None
        vals[i] = v
    return (vals[0], vals[1], vals[2], vals[3])


def _is_newer_version(candidate: str, current: str) -> bool:
    a = _parse_version_quad(candidate)
    b = _parse_version_quad(current)
    if a is None or b is None:
        return False
    return a > b


def load_latest_manifest(ota_dir: Path):
    p = ota_dir / "latest.json"
    if not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def describe_ota_files(ota_dir: Path) -> dict:
    info = {}
    for fname in ("cloud-index.html.gz", "index.html.gz", "firmware.bin", "latest.json"):
        p = ota_dir / fname
        try:
            if not p.is_file():
                info[fname] = {"exists": False, "size": 0, "updatedAt": None, "sha256": ""}
                continue
            st = p.stat()
            h = hashlib.sha256()
            with p.open("rb") as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    h.update(chunk)
            info[fname] = {
                "exists": True,
                "size": st.st_size,
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime)),
                "sha256": h.hexdigest(),
            }
        except OSError:
            info[fname] = {"exists": False, "size": 0, "updatedAt": None, "sha256": ""}
    return info


OTA_HISTORY_MAX_KEEP = 3


def _safe_ota_id(version: str, ui_version: str) -> str:
    raw = f"{version or '0'}__{ui_version or '0'}"
    return "".join(ch for ch in raw if ch.isalnum() or ch in "._-")[:64]


def archive_ota_release(ota_dir: Path, manifest: dict, max_keep: int = OTA_HISTORY_MAX_KEEP) -> None:
    try:
        rel_id = _safe_ota_id(str(manifest.get("version") or ""), str(manifest.get("uiVersion") or ""))
        if not rel_id:
            return
        hist_root = ota_dir / "history"
        dst = hist_root / rel_id
        dst.mkdir(parents=True, exist_ok=True)
        for fname in ("firmware.bin", "index.html.gz", "latest.json"):
            src = ota_dir / fname
            if src.is_file():
                shutil.copy2(src, dst / fname)
        # Keep only the newest max_keep release directories
        dirs = [p for p in hist_root.iterdir() if p.is_dir() and (p / "latest.json").is_file()]
        dirs.sort(key=lambda p: (p / "latest.json").stat().st_mtime, reverse=True)
        for old in dirs[max_keep:]:
            shutil.rmtree(old, ignore_errors=True)
    except Exception:
        pass


def list_ota_history(ota_dir: Path) -> list:
    hist_root = ota_dir / "history"
    if not hist_root.is_dir():
        return []
    out = []
    for p in hist_root.iterdir():
        mf_path = p / "latest.json"
        if not p.is_dir() or not mf_path.is_file():
            continue
        try:
            mf = json.loads(mf_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        has_fw = (p / "firmware.bin").is_file()
        has_ui = (p / "index.html.gz").is_file()
        out.append(
            {
                "id": p.name,
                "version": str(mf.get("version") or ""),
                "uiVersion": str(mf.get("uiVersion") or ""),
                "notes": str(mf.get("notes") or ""),
                "publishedAt": str(mf.get("publishedAt") or ""),
                "fwSize": int(mf.get("fwSize") or 0),
                "uiSize": int(mf.get("uiSize") or 0),
                "fwSha256": str(mf.get("fwSha256") or ""),
                "uiSha256": str(mf.get("uiSha256") or ""),
                "hasFirmware": has_fw,
                "hasUi": has_ui,
                "_mtime": mf_path.stat().st_mtime,
            }
        )
    out.sort(key=lambda r: r["_mtime"], reverse=True)
    for r in out:
        r.pop("_mtime", None)
    return out


_VALID_AI_FEEDBACK_SEVERITIES = ("action", "watch", "positive")


def parse_ai_feedback_json(raw_text: str) -> dict | None:
    if not isinstance(raw_text, str):
        return None
    text = raw_text.strip()
    if not text:
        return None
    # Strip optional markdown code fences
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    # Extract outermost JSON object if extra text surrounds it
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        return None
    try:
        data = json.loads(text[start : end + 1])
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    summary = str(data.get("summary") or "").strip()[:360]
    raw_items = data.get("items")
    if not summary or not isinstance(raw_items, list):
        return None
    items: list[dict] = []
    for raw_item in raw_items[:4]:
        if not isinstance(raw_item, dict):
            continue
        title = str(raw_item.get("title") or "").strip()[:90]
        detail = str(raw_item.get("detail") or "").strip()[:320]
        if not title or not detail:
            continue
        sev = str(raw_item.get("severity") or "watch").strip().lower()
        if sev not in _VALID_AI_FEEDBACK_SEVERITIES:
            sev = "watch"
        badge = str(raw_item.get("badge") or "").strip()[:40]
        raw_checks = raw_item.get("checks")
        checks: list[str] = []
        if isinstance(raw_checks, list):
            for c in raw_checks[:3]:
                cs = str(c or "").strip()[:140]
                if cs:
                    checks.append(cs)
        item_out: dict = {
            "severity": sev,
            "title": title,
            "detail": detail,
        }
        if badge:
            item_out["badge"] = badge
        if checks:
            item_out["checks"] = checks
        items.append(item_out)
    if not items:
        return None
    return {"summary": summary, "items": items}


class HubHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def parse_request(self) -> bool:
        self._body_read = False
        return super().parse_request()

    def _drain_unread_body(self) -> None:
        if getattr(self, "_body_read", False):
            return
        self._body_read = True
        if not getattr(self, "headers", None):
            return
        if self.headers.get("Transfer-Encoding"):
            self.close_connection = True
            return
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            return
        try:
            length = int(raw_len)
        except ValueError:
            self.close_connection = True
            return
        if length <= 0:
            return
        if length > 65536:
            self.close_connection = True
            return
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(8192, remaining))
            if not chunk:
                self.close_connection = True
                break
            remaining -= len(chunk)

    def send_response(self, code, message=None):
        self._drain_unread_body()
        super().send_response(code, message)
        if self.close_connection:
            self.send_header("Connection", "close")

    def log_message(self, fmt, *args):
        print(f"[sh-hub] {self.address_string()} - {fmt % args}")

    @property
    def db(self) -> HubDB:
        return self.server.hub_db  # type: ignore[attr-defined]

    @property
    def limiter(self) -> RateLimiter:
        return self.server.limiter  # type: ignore[attr-defined]

    def _too_many(self, window_sec: int) -> None:
        self.send_json(
            429,
            {"status": "error", "error": "too_many_attempts", "retryAfterSec": window_sec},
            [("Retry-After", str(window_sec))],
        )

    def _throttle(self, bucket: str, key: str, limit: int, window_sec: int) -> bool:
        """Count one attempt; answer 429 and return True when over the limit (PB-136)."""
        if self.limiter.allow(bucket, key, limit, window_sec):
            return False
        self._too_many(window_sec)
        return True

    @property
    def ota_dir(self) -> Path:
        return self.server.ota_dir  # type: ignore[attr-defined]

    @property
    def admin_token(self) -> str:
        return self.server.admin_token  # type: ignore[attr-defined]

    @property
    def admin_sessions(self) -> dict:
        return self.server.admin_sessions  # type: ignore[attr-defined]

    def get_admin_cookie(self) -> str:
        raw_cookie = self.headers.get("Cookie", "")
        if not raw_cookie:
            return ""
        c = SimpleCookie()
        try:
            c.load(raw_cookie)
        except Exception:
            return ""
        morsel = c.get(ADMIN_COOKIE)
        return morsel.value if morsel else ""

    def admin_cookie_header(self, token: str, clear: bool = False) -> tuple[str, str]:
        proto = self.headers.get("X-Forwarded-Proto", "").lower()
        secure_attr = "; Secure" if proto == "https" else ""
        if clear:
            return (
                "Set-Cookie",
                f"{ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{secure_attr}",
            )
        return (
            "Set-Cookie",
            f"{ADMIN_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={ADMIN_SESSION_TTL_SEC}{secure_attr}",
        )

    def is_admin_authenticated(self) -> bool:
        if self.admin_token:
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                expected = f"Bearer {self.admin_token}"
                if hmac.compare_digest(auth.encode("utf-8"), expected.encode("utf-8")):
                    return True
        sid = self.get_admin_cookie()
        if sid:
            now = int(time.time())
            exp = self.admin_sessions.get(sid, 0)
            if exp >= now:
                return True
            if sid in self.admin_sessions:
                del self.admin_sessions[sid]
        return False

    def require_admin(self) -> bool:
        if not self.is_admin_authenticated():
            self.send_json(401, {"status": "error", "error": "unauthorized"})
            return False
        return True

    def _audit(
        self,
        category: str,
        action: str,
        *,
        actor_user_id: str = "",
        actor_email: str = "",
        actor_role: str = "",
        device_id: str = "",
        device_name: str = "",
        target: str = "",
        outcome: str = "ok",
        detail: str = "",
    ) -> None:
        try:
            self.db.record_audit(
                category=category,
                action=action,
                actor_user_id=actor_user_id,
                actor_email=actor_email,
                actor_role=actor_role,
                actor_ip=self._client_wan_ip(),
                device_id=device_id,
                device_name=device_name,
                target=target,
                outcome=outcome,
                detail=detail,
            )
        except Exception as exc:
            print(f"[sh-hub][audit][WARN] {exc}", flush=True)

    @staticmethod
    def _format_audit_csv(rows: list[dict]) -> bytes:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "id", "timestamp_utc", "category", "action", "outcome",
            "actor_email", "actor_role", "actor_ip",
            "device_id", "device_name", "target", "detail",
        ])
        for r in rows:
            writer.writerow([
                r.get("id", ""),
                r.get("createdAtIso", ""),
                r.get("category", ""),
                r.get("action", ""),
                r.get("outcome", ""),
                r.get("actorEmail", ""),
                r.get("actorRole", ""),
                r.get("actorIp", ""),
                r.get("deviceId", ""),
                r.get("deviceName", ""),
                r.get("target", ""),
                r.get("detail", ""),
            ])
        return ("\ufeff" + buf.getvalue()).encode("utf-8")

    def _send_audit_response(self, rows: list[dict], fmt: str, filename: str) -> None:
        if fmt == "csv":
            data = self._format_audit_csv(rows)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        self.send_json(200, {"status": "ok", "count": len(rows), "events": rows})

    def _call_gemini_generate(self, payload_bytes: bytes, timeout_s: int = 25) -> tuple[dict | None, int, str]:
        st = self.db.get_ai_settings()
        keys = st["apiKeys"]
        if not keys:
            return None, 503, "Asistentul AI nu este configurat încă pe server."
        candidates: list[str] = []
        for m in [st["model"], *st["fallbackModels"]]:
            if m and m not in candidates:
                candidates.append(m)
        start_idx = self.db.next_ai_key_index(len(keys))
        last_status = 502
        last_err = "Eroare la apelul Gemini API."
        for m in candidates:
            for offset in range(len(keys)):
                api_key = keys[(start_idx + offset) % len(keys)]
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{m}:generateContent"
                )
                req = UrlRequest(
                    url,
                    data=payload_bytes,
                    method="POST",
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": api_key,
                    },
                )
                try:
                    with urlopen(req, timeout=timeout_s) as r:
                        raw = json.loads(r.read().decode("utf-8"))
                    cands = raw.get("candidates") or []
                    content = cands[0].get("content") if cands else None
                    parts = content.get("parts") if isinstance(content, dict) else []
                    reply_text = ""
                    fn_calls = []
                    for p in parts if isinstance(parts, list) else []:
                        if isinstance(p, dict):
                            if isinstance(p.get("text"), str) and not p.get("thought"):
                                reply_text += p["text"]
                            fc = p.get("functionCall")
                            if isinstance(fc, dict):
                                item = {"name": fc.get("name", ""), "args": fc.get("args", {})}
                                if fc.get("id"):
                                    item["id"] = fc["id"]
                                fn_calls.append(item)
                    return {
                        "text": reply_text,
                        "functionCalls": fn_calls,
                        "modelContent": content,
                        "model": m,
                    }, 200, ""
                except HTTPError as he:
                    last_status = he.code
                    try:
                        err_json = json.loads(he.read().decode("utf-8", errors="replace"))
                        last_err = str((err_json.get("error") or {}).get("message") or f"HTTP {he.code}")
                    except Exception:
                        last_err = f"HTTP {he.code}"
                    if he.code in (429, 403):
                        continue  # try next key
                    if he.code in (404, 503):
                        break  # try next model
                    return None, he.code, last_err
                except (URLError, TimeoutError, OSError) as ue:
                    last_status = 504
                    last_err = f"Eroare rețea către Gemini API: {ue}"
                    continue
        return None, last_status, last_err

    @property
    def hub_priv_key(self):
        return self.server.hub_priv_key  # type: ignore[attr-defined]

    def send_json(self, code: int, obj, extra_headers: list[tuple[str, str]] | None = None):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_raw_json(self, code: int, raw_json: str):
        body = raw_json.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, code: int, doc: str):
        body = doc.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_binary(self, code: int, payload: bytes, extra_headers: list[tuple[str, str]] | None = None):
        self.send_response(code)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(payload)

    def read_raw_body(self, max_bytes: int = MAX_JSON_BYTES, allow_empty: bool = False):
        raw_len = self.headers.get("Content-Length")
        if raw_len is None and allow_empty:
            self._body_read = True
            return b"", None
        try:
            length = int(raw_len or "0")
        except ValueError:
            return None, "invalid_content_length"
        if length == 0 and allow_empty:
            self._body_read = True
            return b"", None
        if length <= 0 or length > max_bytes:
            return None, "size_out_of_range"
        raw = self.rfile.read(length)
        if len(raw) != length:
            self._body_read = True
            self.close_connection = True
            return None, "unexpected_eof"
        self._body_read = True
        return raw, None

    def _touch_active_viewer(self, dev_id: str) -> None:
        with self.server.cmd_lock:  # type: ignore[attr-defined]
            self.server.active_viewers[dev_id] = time.time()  # type: ignore[attr-defined]

    def _poll_sec_for(self, dev_id: str) -> int:
        now = time.time()
        with self.server.cmd_lock:  # type: ignore[attr-defined]
            last = self.server.active_viewers.get(dev_id, 0.0)  # type: ignore[attr-defined]
        return ACTIVE_POLL_SEC if (now - last) <= ACTIVE_VIEWER_WINDOW_SEC else IDLE_POLL_SEC

    def read_json_body(self, max_bytes: int = MAX_JSON_BYTES):
        raw, err = self.read_raw_body(max_bytes)
        if err or raw is None:
            return None, err or "empty_body"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            return None, "invalid_json"
        if not isinstance(data, dict):
            return None, "json_must_be_object"
        return data, None

    def get_session_token(self) -> str:
        raw_cookie = self.headers.get("Cookie", "")
        if not raw_cookie:
            return ""
        c = SimpleCookie()
        try:
            c.load(raw_cookie)
        except Exception:
            return ""
        morsel = c.get(SESSION_COOKIE)
        return morsel.value if morsel else ""

    def current_user(self):
        tok = self.get_session_token()
        return self.db.get_session_user(tok) if tok else None

    def require_user(self):
        user = self.current_user()
        if not user:
            self.send_json(401, {"status": "error", "error": "unauthenticated"})
            return None
        return user

    def session_cookie_header(self, token: str, clear: bool = False) -> tuple[str, str]:
        proto = self.headers.get("X-Forwarded-Proto", "").lower()
        secure_attr = "; Secure" if proto == "https" else ""
        if clear:
            return (
                "Set-Cookie",
                f"{SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure_attr}",
            )
        return (
            "Set-Cookie",
            f"{SESSION_COOKIE}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_TTL_SEC}{secure_attr}",
        )

    def _bearer_token(self) -> str:
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return auth[7:].strip()
        return ""

    def _client_wan_ip(self) -> str:
        cf_ip = (self.headers.get("CF-Connecting-IP") or "").strip()
        if cf_ip:
            return cf_ip[:64]
        xff = (self.headers.get("X-Forwarded-For") or "").strip()
        if xff:
            return xff.split(",")[0].strip()[:64]
        addr = self.client_address[0] if getattr(self, "client_address", None) else ""
        return (addr or "").strip()[:64]

    def public_base_url(self) -> str:
        env_url = os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/")
        if env_url:
            return env_url
        host = self.headers.get("Host", "heating.mysmarthome.cc").strip() or "heating.mysmarthome.cc"
        proto = self.headers.get("X-Forwarded-Proto", "https").strip() or "https"
        return f"{proto}://{host}"

    def _complete_verify(self, raw_token: str) -> None:
        user, err = self.db.consume_verify_token(raw_token)
        if err or not user:
            self.send_json(400, {"status": "error", "error": err or "invalid_or_expired_token"})
            return
        cur = self.current_user()
        extra_hdrs = None
        if not cur or cur["id"] != user["id"]:
            sess = self.db.create_session(user["id"], SESSION_TTL_SEC)
            extra_hdrs = [self.session_cookie_header(sess)]
        self.send_json(200, {"status": "ok", "user": user}, extra_hdrs)

    # ---------------- GET ----------------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/health":
            self.send_json(200, {"status": "ok", "service": "sh-hub"})
            return

        if path == "/api/hub/mode":
            self.send_json(
                200,
                {
                    "mode": "cloud",
                    "service": "sh-hub",
                    "stage": "3B-2",
                    "smtpConfigured": is_smtp_configured(),
                },
            )
            return

        if path in ("/guide", "/guide/"):
            if not GUIDE_FILE.is_file():
                self.send_json(404, {"status": "error", "error": "guide_not_found"})
                return
            raw = GUIDE_FILE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "public, max-age=300")
            self.end_headers()
            self.wfile.write(raw)
            return

        if path in ("/admin", "/admin/"):
            if not ADMIN_FILE.is_file():
                self.send_json(404, {"status": "error", "error": "admin_ui_not_found"})
                return
            raw = ADMIN_FILE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
            return

        if path == "/api/admin/ota/history":
            if not self.require_admin():
                return
            self.send_json(200, {"status": "ok", "history": list_ota_history(self.ota_dir)})
            return

        if path.startswith("/api/admin/ota/history/"):
            if not self.require_admin():
                return
            parts = path[len("/api/admin/ota/history/"):].split("/")
            if len(parts) != 2:
                self.send_json(400, {"status": "error", "error": "invalid_path"})
                return
            rel_id, fname = parts[0], parts[1]
            if (
                not rel_id
                or rel_id in (".", "..")
                or any(ch not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-" for ch in rel_id)
                or fname not in ALLOWED_FILES
            ):
                self.send_json(400, {"status": "error", "error": "invalid_file_or_id"})
                return
            fpath = self.ota_dir / "history" / rel_id / fname
            if not fpath.is_file():
                self.send_json(404, {"status": "error", "error": "not_found"})
                return
            ctype = "application/octet-stream"
            if fname == "latest.json":
                ctype = "application/json"
            elif fname == "index.html.gz":
                ctype = "application/gzip"
            data = fpath.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/api/admin/overview":
            if not self.require_admin():
                return
            ov = self.db.admin_overview()
            ov["status"] = "ok"
            ov["otaLatest"] = load_latest_manifest(self.ota_dir)
            ov["otaFiles"] = describe_ota_files(self.ota_dir)
            ov["otaReleases"] = list_ota_history(self.ota_dir)
            ov["smtpConfigured"] = is_smtp_configured()
            db_file = self.ota_dir.parent / "hub.db"
            try:
                db_size = db_file.stat().st_size if db_file.exists() else 0
            except OSError:
                db_size = 0
            try:
                disk_free = shutil.disk_usage(self.ota_dir).free
            except OSError:
                disk_free = 0
            started = int(getattr(self.server, "started_at", int(time.time())))
            ov["serverHealth"] = {
                "uptimeSec": max(0, int(time.time()) - started),
                "dbSizeBytes": db_size,
                "diskFreeBytes": disk_free,
                "otaHistory": self.db.list_audit(category="ota", limit=8),
            }
            self.send_json(200, ov)
            return

        if path == "/api/admin/audit":
            if not self.require_admin():
                return
            qs = parse_qs(parsed.query)
            try:
                lim = int((qs.get("limit") or ["200"])[0])
            except ValueError:
                lim = 200
            try:
                off = int((qs.get("offset") or ["0"])[0])
            except ValueError:
                off = 0
            try:
                since_val = int((qs.get("since") or ["0"])[0])
            except ValueError:
                since_val = 0
            cat = (qs.get("category") or [""])[0].strip() or None
            dev_filter = (qs.get("device_id") or [""])[0].strip() or None
            out_filter = (qs.get("outcome") or [""])[0].strip() or None
            q_filter = (qs.get("q") or [""])[0].strip() or None
            fmt = ((qs.get("format") or ["json"])[0] or "json").strip().lower()
            rows = self.db.list_audit(
                device_id=dev_filter,
                category=cat,
                q=q_filter,
                limit=lim,
                outcome=out_filter,
                since_ts=(since_val if since_val > 0 else None),
                offset=off,
            )
            self._send_audit_response(rows, fmt, "audit-server.csv")
            return

        if path == "/api/admin/ai/settings":
            if not self.require_admin():
                return
            st = self.db.get_ai_settings()
            ov = self.db.admin_overview()
            s = ov.get("summary") or {}
            masked = [f"...{k[-4:]}" if len(k) > 4 else "****" for k in st["apiKeys"]]
            self.send_json(
                200,
                {
                    "status": "ok",
                    "configured": len(st["apiKeys"]) > 0,
                    "keyCount": len(st["apiKeys"]),
                    "keysMasked": masked,
                    "model": st["model"],
                    "fallbackModels": st["fallbackModels"],
                    "dailyPoolLimit": st["dailyPoolLimit"],
                    "userMinDaily": st["userMinDaily"],
                    "userMaxDaily": st["userMaxDaily"],
                    "usageToday": {
                        "poolUsed": s.get("aiPoolUsedToday", 0),
                        "poolLimit": st["dailyPoolLimit"],
                        "activeUsers": s.get("aiActiveUsers", 1),
                        "computedUserLimit": s.get("aiUserLimit", st["userMinDaily"]),
                        "users": [
                            {
                                "id": u["id"],
                                "email": u["email"],
                                "name": u["name"],
                                "used": u.get("aiUsedToday", 0),
                                "limit": u.get("aiLimitToday", st["userMinDaily"]),
                            }
                            for u in (ov.get("users") or [])
                        ],
                    },
                },
            )
            return

        if path == "/api/assistant/health":
            user = self.current_user()
            st = self.db.get_ai_settings()
            resp = {
                "configured": len(st["apiKeys"]) > 0,
                "backend": "hub",
                "voiceSupported": False,
                "directBrowserMode": False,
                "textModel": st["model"],
            }
            if user:
                resp["quota"] = self.db.get_ai_quota_status(user["id"])
            self.send_json(200, resp)
            return

        m_adm_snap = re.match(r"^/api/admin/devices/([^/]+)/snapshots$", path)
        if m_adm_snap:
            if not self.require_admin():
                return
            dev_id = unquote(m_adm_snap.group(1))
            res = self.db.admin_get_device_snapshots(dev_id)
            if not res:
                self.send_json(404, {"status": "error", "error": "device_not_found"})
                return
            res["status"] = "ok"
            self.send_json(200, res)
            return

        if path == "/":
            cloud_gz = self.ota_dir / "cloud-index.html.gz"
            ui_gz = cloud_gz if cloud_gz.is_file() else (self.ota_dir / "index.html.gz")
            if ui_gz.is_file():
                size = ui_gz.stat().st_size
                etag = compute_file_etag(ui_gz)
                if etag_matches(self.headers.get("If-None-Match"), etag):
                    self.send_response(304)
                    self.send_header("ETag", etag)
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Vary", "Accept-Encoding")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(size))
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Vary", "Accept-Encoding")
                self.end_headers()
                with ui_gz.open("rb") as f:
                    while True:
                        chunk = f.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                return

            manifest = load_latest_manifest(self.ota_dir)
            ver = html.escape(str(manifest.get("version", "—"))) if manifest else "—"
            pub = html.escape(str(manifest.get("publishedAt", "—"))) if manifest else "—"
            doc = f"""<!doctype html><html lang="ro"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SmartHeating Cloud Hub</title></head><body>
<h1>SmartHeating Cloud Hub</h1>
<p>Ultimul release OTA: <code>{ver}</code> ({pub})</p>
</body></html>"""
            self.send_html(200, doc)
            return

        if path.startswith("/ota/"):
            fname = path[len("/ota/"):]
            ctype = ALLOWED_FILES.get(fname)
            if not ctype:
                self.send_json(404, {"status": "error", "error": "not_found"})
                return
            fpath = self.ota_dir / fname
            if not fpath.is_file():
                self.send_json(404, {"status": "error", "error": "file_not_published"})
                return
            size = fpath.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with fpath.open("rb") as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            return

        if path == "/api/admin/totp/status":
            if not self.require_admin():
                return
            t = self.db.get_totp("admin")
            self.send_json(200, {"status": "ok", "enabled": t["enabled"], "recoveryRemaining": len(t["recoveryHashes"])})
            return

        if path == "/api/auth/me":
            user = self.require_user()
            if not user:
                return
            self.send_json(200, {"status": "ok", "user": user})
            return

        if path == "/api/auth/totp/status":
            user = self.require_user()
            if not user:
                return
            t = self.db.get_totp(user["id"])
            self.send_json(200, {"status": "ok", "enabled": t["enabled"], "recoveryRemaining": len(t["recoveryHashes"])})
            return

        if path == "/api/auth/verify":
            qs = parse_qs(parsed.query)
            tok = (qs.get("token") or [""])[0]
            self._complete_verify(tok)
            return

        if path == "/api/devices":
            user = self.require_user()
            if not user:
                return
            devices = self.db.list_user_devices(user["id"])
            self.send_json(200, {"status": "ok", "devices": devices})
            return

        if path == "/api/devices/nearby":
            user = self.require_user()
            if not user:
                return
            wan_ip = self._client_wan_ip()
            lookup_ip = wan_ip
            ipv4_param = (parse_qs(urlparse(self.path).query).get("ipv4", [""])[0] or "").strip()
            if ipv4_param and ":" in wan_ip:
                if self._throttle("nearby_ipv4", user["id"], 20, 60):
                    return
                try:
                    lookup_ip = str(ipaddress.IPv4Address(ipv4_param))
                except ValueError:
                    lookup_ip = wan_ip
            nearby = self.db.list_nearby_pairs(lookup_ip)
            print(f"[sh-hub] nearby user={user['id']} wan={wan_ip} lookup={lookup_ip} count={len(nearby)}", flush=True)
            self.send_json(200, {"status": "ok", "nearby": nearby})
            return

        m_dev_audit = re.match(r"^/api/devices/([^/]+)/audit$", path)
        if m_dev_audit:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_dev_audit.group(1))
            role = self.db.get_user_device_role(user["id"], dev_id)
            if role not in ("owner", "installer"):
                self.send_json(403, {"status": "error", "error": "forbidden"})
                return
            qs = parse_qs(parsed.query)
            try:
                lim = int((qs.get("limit") or ["150"])[0])
            except ValueError:
                lim = 150
            cat = (qs.get("category") or [""])[0].strip() or None
            q_filter = (qs.get("q") or [""])[0].strip() or None
            fmt = ((qs.get("format") or ["json"])[0] or "json").strip().lower()
            rows = self.db.list_audit(device_id=dev_id, category=cat, q=q_filter, limit=lim)
            safe_id = re.sub(r"[^A-Za-z0-9_-]", "", dev_id) or "device"
            self._send_audit_response(rows, fmt, f"audit-{safe_id}.csv")
            return

        m_dev_ai_fb = re.match(r"^/api/devices/([^/]+)/ai-feedback$", path)
        if m_dev_ai_fb:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_dev_ai_fb.group(1))
            if not self.db.get_user_device_role(user["id"], dev_id):
                self.send_json(403, {"status": "error", "error": "forbidden"})
                return
            st = self.db.get_ai_settings()
            fb = self.db.get_ai_feedback_state(dev_id)
            self.send_json(
                200,
                {
                    "configured": len(st["apiKeys"]) > 0,
                    "quota": fb["quota"],
                    "report": fb["report"],
                },
            )
            return

        m_snap = re.match(r"^/api/devices/([^/]+)/api/(.+)$", path)
        if m_snap:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_snap.group(1))
            subpath = m_snap.group(2).strip("/")
            if not self.db.get_user_device_role(user["id"], dev_id):
                self.send_json(403, {"status": "error", "error": "forbidden"})
                return
            self._touch_active_viewer(dev_id)
            if subpath == "snapshot":
                snaps = self.db.get_device_snapshots(dev_id, ("zones", "boilerStatus", "diag", "ble", "schedule"))
                if "zones" not in snaps:
                    self.send_json(503, {"status": "error", "error": "waiting_first_heartbeat"})
                    return
                combined = (
                    '{"zones":' + snaps["zones"]
                    + ',"boilerStatus":' + snaps.get("boilerStatus", "{}")
                    + ',"diag":' + snaps.get("diag", "{}")
                    + ',"ble":' + snaps.get("ble", '{"sensors":[]}')
                    + ',"schedule":' + snaps.get("schedule", "{}")
                    + "}"
                )
                self.send_raw_json(200, combined)
                return
            if subpath == "history":
                qs = parse_qs(parsed.query)
                rng = (qs.get("range") or ["24h"])[0]
                rng = "5d" if rng == "5d" else "24h"
                self.send_json(200, self.db.get_device_history(dev_id, rng))
                return
            snap_key = SNAPSHOT_ROUTE_MAP.get(subpath)
            if not snap_key:
                self.send_json(404, {"status": "error", "error": "not_available_in_cloud_3b1"})
                return
            raw_payload = self.db.get_device_snapshot(dev_id, snap_key)
            if not raw_payload:
                self.send_json(503, {"status": "error", "error": "waiting_first_heartbeat"})
                return
            if subpath == "ota/status":
                try:
                    data = json.loads(raw_payload)
                except Exception:
                    self.send_raw_json(200, raw_payload)
                    return
                if not isinstance(data, dict):
                    self.send_raw_json(200, raw_payload)
                    return
                with self.server.cmd_lock:  # type: ignore[attr-defined]
                    pend = self.server.ota_pending.get(dev_id)  # type: ignore[attr-defined]
                    cur_gen = self.server.ota_hb_gen.get(dev_id, 0)  # type: ignore[attr-defined]
                    if pend:
                        pend_hb_gen = int(pend.get("hb_gen", pend.get("hbGen", 0)))
                        pend_exp_at = float(pend.get("expires_at", pend.get("expiresAt", 0)))
                        if cur_gen > pend_hb_gen or time.time() >= pend_exp_at:
                            self.server.ota_pending.pop(dev_id, None)  # type: ignore[attr-defined]
                            pend = None
                if pend:
                    data["state"] = pend["state"]
                    data["lastError"] = ""
                    if pend["state"] == "downloading":
                        data["progressPct"] = 0
                manifest = load_latest_manifest(self.ota_dir)
                if isinstance(manifest, dict) and manifest.get("version"):
                    hub_ver = str(manifest.get("version") or "")
                    cur_ver = str(data.get("currentVersion") or "")
                    hub_ui_ver = str(manifest.get("uiVersion") or "")
                    cur_ui_ver = str(data.get("uiVersion") or "")
                    fw_newer = _is_newer_version(hub_ver, cur_ver)
                    ui_newer = bool(
                        hub_ui_ver
                        and cur_ui_ver
                        and _is_newer_version(hub_ui_ver, cur_ui_ver)
                    )
                    hub_newer = fw_newer or ui_newer
                    data["hubLatestVersion"] = hub_ui_ver if (ui_newer and not fw_newer) else hub_ver
                    data["hubLatestUiVersion"] = hub_ui_ver
                    data["hubReleaseNotes"] = str(manifest.get("notes") or "")
                    data["hubCritical"] = bool(manifest.get("critical", False)) if fw_newer else False
                    data["hubUpdateAvailable"] = hub_newer
                    data["manifestStale"] = bool(
                        (fw_newer and str(data.get("latestVersion") or "") != hub_ver)
                        or (ui_newer and str(data.get("latestUiVersion") or "") != hub_ui_ver)
                    )
                self.send_json(200, data)
                return
            self.send_raw_json(200, raw_payload)
            return

        self.send_json(404, {"status": "error", "error": "not_found"})

    # ---------------- POST ----------------
    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/admin/ota/upload":
            self._handle_admin_ota_upload(parsed)
            return

        if path == "/api/admin/ai/settings":
            if not self.require_admin():
                return
            body, err = self.read_json_body(16384)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            st = self.db.set_ai_settings(body)
            self._audit(
                "admin",
                "ai_settings_update",
                actor_role="admin",
                target=st["model"],
                detail=f"keys={len(st['apiKeys'])} pool={st['dailyPoolLimit']} range={st['userMinDaily']}-{st['userMaxDaily']}",
            )
            masked = [f"...{k[-4:]}" if len(k) > 4 else "****" for k in st["apiKeys"]]
            self.send_json(
                200,
                {
                    "status": "ok",
                    "configured": len(st["apiKeys"]) > 0,
                    "keyCount": len(st["apiKeys"]),
                    "keysMasked": masked,
                    "model": st["model"],
                    "fallbackModels": st["fallbackModels"],
                    "dailyPoolLimit": st["dailyPoolLimit"],
                    "userMinDaily": st["userMinDaily"],
                    "userMaxDaily": st["userMaxDaily"],
                },
            )
            return

        if path == "/api/admin/ai/test":
            if not self.require_admin():
                return
            st = self.db.get_ai_settings()
            keys = st["apiKeys"]
            if not keys:
                self.send_json(400, {"status": "error", "error": "no_api_keys_configured"})
                return
            test_payload = json.dumps(
                {
                    "contents": [{"role": "user", "parts": [{"text": "Răspunde strict cu cuvântul: OK"}]}],
                    "generationConfig": {"maxOutputTokens": 12},
                }
            ).encode("utf-8")
            candidates: list[str] = []
            for m in [st["model"], *st["fallbackModels"]]:
                if m and m not in candidates:
                    candidates.append(m)
            t0 = time.time()
            last_err = "Eroare apel Gemini API."
            last_code = 502
            for m in candidates:
                for api_key in keys:
                    masked_k = f"...{api_key[-4:]}" if len(api_key) > 4 else "****"
                    req = UrlRequest(
                        f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent",
                        data=test_payload,
                        method="POST",
                        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                    )
                    try:
                        with urlopen(req, timeout=15) as r:
                            raw = json.loads(r.read().decode("utf-8"))
                        cands = raw.get("candidates") or []
                        parts = ((cands[0].get("content") or {}).get("parts") or []) if cands else []
                        txt = "".join(
                            str(p.get("text") or "")
                            for p in parts
                            if isinstance(p, dict) and not p.get("thought")
                        ).strip()
                        ms = int(round((time.time() - t0) * 1000))
                        self.send_json(
                            200,
                            {
                                "status": "ok",
                                "model": m,
                                "keyMasked": masked_k,
                                "latencyMs": ms,
                                "reply": txt or "OK",
                            },
                        )
                        return
                    except HTTPError as he:
                        last_code = he.code
                        try:
                            ej = json.loads(he.read().decode("utf-8", errors="replace"))
                            last_err = f"{m} ({masked_k}): {(ej.get('error') or {}).get('message') or ('HTTP ' + str(he.code))}"
                        except Exception:
                            last_err = f"{m} ({masked_k}): HTTP {he.code}"
                        if he.code in (429, 403):
                            continue
                        if he.code in (404, 503):
                            break
                    except (URLError, TimeoutError, OSError) as ue:
                        last_code = 504
                        last_err = f"{m} ({masked_k}): {ue}"
                        continue
            self.send_json(last_code, {"status": "error", "error": last_err})
            return

        if path == "/api/admin/smtp/test":
            if not self.require_admin():
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            to_email = str(body.get("email") or "").strip()
            if not to_email or "@" not in to_email:
                self.send_json(400, {"status": "error", "error": "invalid_email"})
                return
            res = send_test_email(to_email, self.public_base_url())
            self._audit("admin", "smtp_test", actor_role="admin", target=to_email, detail=f"sent={bool(res.get('sent'))}")
            self.send_json(200, {"status": "ok", "sent": bool(res.get("sent")), "fallback": bool(res.get("fallback"))})
            return

        if path == "/api/admin/ota/check-all":
            if not self.require_admin():
                return
            ov = self.db.admin_overview()
            queued = 0
            now_ts = int(time.time())
            for d in ov.get("devices") or []:
                if not d.get("online") or not d.get("supportsCommands"):
                    continue
                did = d["id"]
                cid, qerr = self.db.enqueue_command(
                    did, "admin", "/api/ota/check", "application/x-www-form-urlencoded", "", ttl_sec=CMD_TTL_SEC
                )
                if cid and not qerr:
                    queued += 1
                    hb_gen = int(self.server.ota_hb_gen.get(did, 0))  # type: ignore[attr-defined]
                    self.server.ota_pending[did] = {"state": "checking", "expires_at": now_ts + 35, "hb_gen": hb_gen}  # type: ignore[attr-defined]
            self._audit("ota", "ota_check_all", actor_role="admin", detail=f"queued={queued}")
            self.send_json(200, {"status": "ok", "queued": queued})
            return

        if path == "/api/assistant/chat":
            user = self.require_user()
            if not user:
                return
            st = self.db.get_ai_settings()
            keys = st["apiKeys"]
            if not keys:
                self.send_json(503, {"error": "Asistentul AI nu este configurat încă pe server."})
                return
            quota = self.db.get_ai_quota_status(user["id"])
            if quota["remaining"] <= 0:
                self.send_json(
                    429,
                    {
                        "error": f"Ai atins limita zilnică ({quota['limit']} cereri/zi). Revino mâine.",
                        "quota": quota,
                    },
                )
                return
            body, err = self.read_json_body(256 * 1024)
            if err:
                self.send_json(400, {"error": err})
                return
            contents = body.get("contents")
            if not isinstance(contents, list) or not contents:
                self.send_json(400, {"error": "invalid_contents"})
                return
            snapshot = body.get("systemSnapshot")
            tools = body.get("tools")
            sys_text = (
                "Ești asistentul SmartHeat pentru controlul încălzirii în pardoseală. "
                "Răspunde concis în limba română, fără introduceri sau încheieri inutile."
            )
            if snapshot:
                sys_text += "\n\nStare curentă sistem (JSON):\n" + json.dumps(snapshot, ensure_ascii=False)[:12000]
            payload_obj: dict = {
                "contents": contents[-24:],
                "systemInstruction": {"parts": [{"text": sys_text}]},
            }
            if isinstance(tools, list) and tools:
                payload_obj["tools"] = [{"functionDeclarations": tools}]
            payload_bytes = json.dumps(payload_obj, ensure_ascii=False).encode("utf-8")
            result, err_status, err_msg = self._call_gemini_generate(payload_bytes, timeout_s=25)
            if result is None:
                self.send_json(err_status, {"error": err_msg})
                return
            new_quota = self.db.increment_ai_usage(user["id"])
            result["quota"] = new_quota
            self.send_json(200, result)
            return

        if path == "/api/admin/login":
            ip = self._client_wan_ip()
            if self.limiter.blocked("admin_login_ip", ip, 8, 900):
                self._too_many(900)
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            email = str(body.get("email") or "").strip().lower()
            password = str(body.get("password") or "")
            tok = str(body.get("token") or "")
            code = str(body.get("totpCode") or "").strip()

            if email or password:
                ekey = f"{email}|{ip}"
                if self.limiter.blocked("admin_login_email", ekey, 8, 900):
                    self._too_many(900)
                    return
                user = self.db.authenticate_user(email, password)
                if not user:
                    self.limiter.hit("admin_login_ip", ip, 900)
                    self.limiter.hit("admin_login_email", ekey, 900)
                    self._audit("admin", "admin_login_fail", actor_email=email, actor_role="superadmin", outcome="denied", detail="invalid_credentials")
                    self.send_json(401, {"status": "error", "error": "invalid_credentials"})
                    return
                if user.get("role") != "superadmin":
                    self.limiter.hit("admin_login_ip", ip, 900)
                    self.limiter.hit("admin_login_email", ekey, 900)
                    self._audit("admin", "admin_login_fail", actor_user_id=user["id"], actor_email=email, actor_role=user.get("role", ""), outcome="denied", detail="superadmin_required")
                    self.send_json(403, {"status": "error", "error": "superadmin_required"})
                    return
                u_totp = self.db.get_totp(user["id"])
                adm_totp = self.db.get_totp("admin")
                if u_totp["enabled"] or adm_totp["enabled"]:
                    if not code:
                        self.send_json(401, {"status": "error", "error": "totp_required"})
                        return
                    ok_totp = False
                    if u_totp["enabled"]:
                        ok_totp = verify_totp(u_totp["secret"], code)
                        if not ok_totp:
                            ok_rec, rem = consume_recovery_code(code, u_totp["recoveryHashes"])
                            if ok_rec:
                                self.db.update_totp_recovery(user["id"], rem)
                                ok_totp = True
                    if not ok_totp and adm_totp["enabled"]:
                        ok_totp = verify_totp(adm_totp["secret"], code)
                        if not ok_totp:
                            ok_rec, rem = consume_recovery_code(code, adm_totp["recoveryHashes"])
                            if ok_rec:
                                self.db.update_totp_recovery("admin", rem)
                                ok_totp = True
                    if not ok_totp:
                        self.limiter.hit("admin_login_ip", ip, 900)
                        self.limiter.hit("admin_login_email", ekey, 900)
                        self.send_json(401, {"status": "error", "error": "invalid_totp"})
                        return
                self.limiter.clear("admin_login_ip", ip)
                self.limiter.clear("admin_login_email", ekey)
                now = int(time.time())
                for k in [k for k, v in self.admin_sessions.items() if v < now]:
                    del self.admin_sessions[k]
                sid = secrets.token_urlsafe(32)
                self.admin_sessions[sid] = now + ADMIN_SESSION_TTL_SEC
                self._audit("admin", "admin_login_ok", actor_user_id=user["id"], actor_email=user["email"], actor_role="superadmin", detail="mode=superadmin")
                self.send_json(
                    200,
                    {"status": "ok", "authMode": "superadmin", "email": user["email"]},
                    extra_headers=[self.admin_cookie_header(sid)],
                )
                return

            if not self.admin_token:
                self.send_json(503, {"status": "error", "error": "admin_token_not_configured"})
                return
            if not tok or not hmac.compare_digest(tok.encode("utf-8"), self.admin_token.encode("utf-8")):
                self.limiter.hit("admin_login_ip", ip, 900)
                self._audit("admin", "admin_login_fail", actor_role="admin", outcome="denied", detail="invalid_admin_token")
                self.send_json(401, {"status": "error", "error": "invalid_admin_token"})
                return
            adm_totp = self.db.get_totp("admin")
            if adm_totp["enabled"]:
                if not code:
                    self.send_json(401, {"status": "error", "error": "totp_required"})
                    return
                ok_totp = verify_totp(adm_totp["secret"], code)
                if not ok_totp:
                    ok_rec, rem = consume_recovery_code(code, adm_totp["recoveryHashes"])
                    if ok_rec:
                        self.db.update_totp_recovery("admin", rem)
                        ok_totp = True
                if not ok_totp:
                    self.limiter.hit("admin_login_ip", ip, 900)
                    self.send_json(401, {"status": "error", "error": "invalid_totp"})
                    return
            self.limiter.clear("admin_login_ip", ip)
            now = int(time.time())
            # Prune expired sessions
            for k in [k for k, v in self.admin_sessions.items() if v < now]:
                del self.admin_sessions[k]
            sid = secrets.token_urlsafe(32)
            self.admin_sessions[sid] = now + ADMIN_SESSION_TTL_SEC
            self._audit("admin", "admin_login_ok", actor_role="admin", detail="mode=token")
            self.send_json(
                200,
                {"status": "ok", "authMode": "token"},
                extra_headers=[self.admin_cookie_header(sid)],
            )
            return

        if path == "/api/admin/logout":
            sid = self.get_admin_cookie()
            if sid and sid in self.admin_sessions:
                del self.admin_sessions[sid]
            self.send_json(200, {"status": "ok"}, extra_headers=[self.admin_cookie_header("", clear=True)])
            return

        if path == "/api/admin/totp/setup":
            if not self.require_admin():
                return
            secret = generate_secret()
            self.db.set_totp_pending("admin", secret)
            uri = otpauth_uri(secret, "admin", "SmartHeating Admin")
            self.send_json(200, {"status": "ok", "secret": secret, "uri": uri, "qrSvg": qr_svg(uri)})
            return

        if path == "/api/admin/totp/enable":
            if not self.require_admin():
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            t = self.db.get_totp("admin")
            pending = t["pendingSecret"]
            if not pending:
                self.send_json(400, {"status": "error", "error": "no_pending_setup"})
                return
            if not verify_totp(pending, str(body.get("code") or "")):
                self.send_json(400, {"status": "error", "error": "invalid_totp"})
                return
            plain_codes, hashed_codes = generate_recovery_codes(8)
            self.db.enable_totp("admin", pending, hashed_codes)
            self._audit("admin", "admin_totp_enable", actor_role="admin")
            self.send_json(200, {"status": "ok", "enabled": True, "recoveryCodes": plain_codes})
            return

        if path == "/api/admin/totp/disable":
            if not self.require_admin():
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            t = self.db.get_totp("admin")
            if t["enabled"]:
                code = str(body.get("code") or "").strip()
                ok_totp = verify_totp(t["secret"], code)
                if not ok_totp:
                    ok_rec, _ = consume_recovery_code(code, t["recoveryHashes"])
                    ok_totp = ok_rec
                if not ok_totp:
                    self.send_json(401, {"status": "error", "error": "invalid_totp"})
                    return
            self.db.disable_totp("admin")
            self._audit("admin", "admin_totp_disable", actor_role="admin")
            self.send_json(200, {"status": "ok", "enabled": False})
            return

        m_adm_rel = re.match(r"^/api/admin/devices/([^/]+)/release$", path)
        if m_adm_rel:
            if not self.require_admin():
                return
            dev_id = unquote(m_adm_rel.group(1))
            if not self.db.release_device(dev_id):
                self.send_json(404, {"status": "error", "error": "device_not_found"})
                return
            self._audit("device", "device_release", actor_role="admin", device_id=dev_id)
            self.send_json(200, {"status": "ok", "deviceId": dev_id})
            return

        m_adm_rev = re.match(r"^/api/admin/users/([^/]+)/revoke-sessions$", path)
        if m_adm_rev:
            if not self.require_admin():
                return
            uid = unquote(m_adm_rev.group(1))
            revoked, uerr = self.db.admin_revoke_user_sessions(uid)
            if uerr:
                self.send_json(404, {"status": "error", "error": uerr})
                return
            self._audit("admin", "session_revoke", actor_role="admin", target=uid, detail=f"revoked={revoked}")
            self.send_json(200, {"status": "ok", "userId": uid, "revoked": revoked})
            return

        m_adm_ver = re.match(r"^/api/admin/users/([^/]+)/resend-verification$", path)
        if m_adm_ver:
            if not self.require_admin():
                return
            uid = unquote(m_adm_ver.group(1))
            user = self.db.admin_get_user(uid)
            if not user:
                self.send_json(404, {"status": "error", "error": "user_not_found"})
                return
            if user.get("emailVerified"):
                self.send_json(200, {"status": "ok", "sent": False, "alreadyVerified": True})
                return
            vtok = self.db.create_verify_token(uid)
            mail_res = send_verification_email(user["email"], user["name"], vtok, self.public_base_url())
            self.send_json(200, {"status": "ok", "sent": bool(mail_res.get("sent")), "email": user["email"]})
            return

        m_adm_vman = re.match(r"^/api/admin/users/([^/]+)/verify-email$", path)
        if m_adm_vman:
            if not self.require_admin():
                return
            uid = unquote(m_adm_vman.group(1))
            ok, uerr = self.db.admin_verify_user_email(uid)
            if not ok:
                self.send_json(404, {"status": "error", "error": uerr or "user_not_found"})
                return
            self._audit("admin", "user_verify_manual", actor_role="admin", target=uid)
            self.send_json(200, {"status": "ok", "userId": uid})
            return

        m_adm_rst = re.match(r"^/api/admin/users/([^/]+)/reset-code$", path)
        if m_adm_rst:
            if not self.require_admin():
                return
            uid = unquote(m_adm_rst.group(1))
            user = self.db.admin_get_user(uid)
            if not user:
                self.send_json(404, {"status": "error", "error": "user_not_found"})
                return
            code, _ = self.db.create_reset_token(user["email"])
            if not code:
                self.send_json(500, {"status": "error", "error": "reset_token_failed"})
                return
            mail_res = send_reset_email(user["email"], code, self.public_base_url())
            self._audit("admin", "user_reset_code", actor_role="admin", target=user["email"])
            self.send_json(
                200,
                {
                    "status": "ok",
                    "email": user["email"],
                    "code": code,
                    "sent": bool(mail_res.get("sent")),
                    "expiresInSec": 900,
                },
            )
            return

        m_adm_role = re.match(r"^/api/admin/users/([^/]+)/role$", path)
        if m_adm_role:
            if not self.require_admin():
                return
            uid = unquote(m_adm_role.group(1))
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            new_role = str(body.get("role") or "").strip()
            ok, uerr = self.db.admin_set_user_role(uid, new_role)
            if not ok:
                code = 404 if uerr == "user_not_found" else 400
                self.send_json(code, {"status": "error", "error": uerr or "role_change_failed"})
                return
            self._audit("admin", "user_role_change", actor_role="admin", target=uid, detail=f"role={new_role}")
            self.send_json(200, {"status": "ok", "userId": uid, "role": new_role})
            return

        m_adm_del = re.match(r"^/api/admin/users/([^/]+)/delete$", path)
        if m_adm_del:
            if not self.require_admin():
                return
            uid = unquote(m_adm_del.group(1))
            user = self.db.admin_get_user(uid)
            ok, uerr = self.db.admin_delete_user(uid)
            if not ok:
                code = 404 if uerr == "user_not_found" else 400
                self.send_json(code, {"status": "error", "error": uerr or "delete_failed"})
                return
            self._audit("admin", "user_delete", actor_role="admin", target=(user["email"] if user else uid))
            self.send_json(200, {"status": "ok", "userId": uid})
            return

        m_adm_dren = re.match(r"^/api/admin/devices/([^/]+)/rename$", path)
        if m_adm_dren:
            if not self.require_admin():
                return
            dev_id = unquote(m_adm_dren.group(1))
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            new_name = str(body.get("name") or "").strip()
            ok, derr = self.db.admin_rename_device(dev_id, new_name)
            if not ok:
                code = 404 if derr == "device_not_found" else 400
                self.send_json(code, {"status": "error", "error": derr or "rename_failed"})
                return
            self._audit("device", "device_rename_admin", actor_role="admin", device_id=dev_id, detail=f"name={new_name[:48]}")
            self.send_json(200, {"status": "ok", "deviceId": dev_id, "name": new_name[:48]})
            return

        m_adm_dact = re.match(r"^/api/admin/devices/([^/]+)/action$", path)
        if m_adm_dact:
            if not self.require_admin():
                return
            dev_id = unquote(m_adm_dact.group(1))
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            act = str(body.get("action") or "").strip()
            act_map = {
                "ota_check": "/api/ota/check",
                "ota_pull": "/api/ota/pull",
                "reboot": "/api/system/reboot",
            }
            cmd_path = act_map.get(act)
            if not cmd_path:
                self.send_json(400, {"status": "error", "error": "invalid_action"})
                return
            cid, qerr = self.db.enqueue_command(
                dev_id, "admin", cmd_path, "application/x-www-form-urlencoded", "", ttl_sec=CMD_TTL_SEC
            )
            if not cid or qerr:
                self.send_json(429, {"status": "error", "error": qerr or "command_queue_full"})
                return
            now_ts = int(time.time())
            if act in ("ota_check", "ota_pull"):
                hb_gen = int(self.server.ota_hb_gen.get(dev_id, 0))  # type: ignore[attr-defined]
                self.server.ota_pending[dev_id] = {  # type: ignore[attr-defined]
                    "state": "checking" if act == "ota_check" else "downloading",
                    "expires_at": now_ts + (35 if act == "ota_check" else 150),
                    "hb_gen": hb_gen,
                }
            self._audit(
                "ota" if act.startswith("ota_") else "device",
                f"admin_{act}",
                actor_role="admin",
                device_id=dev_id,
                target=cmd_path,
            )
            self.send_json(200, {"status": "ok", "deviceId": dev_id, "action": act, "commandId": cid})
            return

        if path == "/api/auth/register":
            body, err = self.read_json_body(4096)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            if self._throttle("register_ip", self._client_wan_ip(), 10, 3600):
                return
            user, uerr = self.db.create_user(
                str(body.get("email", "")),
                str(body.get("password", "")),
                str(body.get("name", "")),
            )
            if uerr:
                code = 409 if uerr == "email_exists" else 400
                self.send_json(code, {"status": "error", "error": uerr})
                return
            vtok = self.db.create_verify_token(user["id"])
            mail_res = send_verification_email(user["email"], user["name"], vtok, self.public_base_url())
            sess = self.db.create_session(user["id"], SESSION_TTL_SEC)
            self._audit("auth", "register", actor_user_id=user["id"], actor_email=user["email"], actor_role=user.get("role", "user"))
            self.send_json(
                201,
                {"status": "ok", "user": user, "verificationSent": bool(mail_res["sent"])},
                [self.session_cookie_header(sess)],
            )
            return

        if path == "/api/auth/verify":
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            self._complete_verify(str(body.get("token", "")))
            return

        if path == "/api/auth/resend-verification":
            user = self.require_user()
            if not user:
                return
            if user.get("emailVerified"):
                self.send_json(200, {"status": "ok", "alreadyVerified": True})
                return
            if self._throttle("resend", user["id"], 3, 600):
                return
            vtok = self.db.create_verify_token(user["id"])
            mail_res = send_verification_email(user["email"], user["name"], vtok, self.public_base_url())
            self.send_json(
                200,
                {"status": "ok", "sent": bool(mail_res["sent"]), "fallback": bool(mail_res["fallback"])},
            )
            return

        if path == "/api/auth/login":
            body, err = self.read_json_body(4096)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            user = self.db.authenticate_user(str(body.get("email", "")), str(body.get("password", "")))
            ip = self._client_wan_ip()
            lkey = f"{str(body.get('email', '')).strip().lower()}|{ip}"
            if self.limiter.blocked("login", lkey, 8, 900) or self.limiter.blocked("login_ip", ip, 30, 900):
                self._too_many(900)
                return
            if not user:
                self.limiter.hit("login", lkey, 900)
                self.limiter.hit("login_ip", ip, 900)
                self._audit("auth", "login_fail", actor_email=str(body.get("email", "")).strip().lower(), outcome="denied", detail="invalid_credentials")
                self.send_json(401, {"status": "error", "error": "invalid_credentials"})
                return
            u_totp = self.db.get_totp(user["id"])
            if u_totp["enabled"]:
                code = str(body.get("totpCode") or "").strip()
                if not code:
                    self.send_json(401, {"status": "error", "error": "totp_required"})
                    return
                ok_totp = verify_totp(u_totp["secret"], code)
                if not ok_totp:
                    ok_rec, rem = consume_recovery_code(code, u_totp["recoveryHashes"])
                    if ok_rec:
                        self.db.update_totp_recovery(user["id"], rem)
                        ok_totp = True
                if not ok_totp:
                    self.limiter.hit("login", lkey, 900)
                    self.limiter.hit("login_ip", ip, 900)
                    self.send_json(401, {"status": "error", "error": "invalid_totp"})
                    return
            self.limiter.clear("login", lkey)
            sess = self.db.create_session(user["id"], SESSION_TTL_SEC)
            self._audit("auth", "login_ok", actor_user_id=user["id"], actor_email=user["email"], actor_role=user.get("role", "user"))
            self.send_json(200, {"status": "ok", "user": user}, [self.session_cookie_header(sess)])
            return

        if path == "/api/auth/totp/setup":
            user = self.require_user()
            if not user:
                return
            secret = generate_secret()
            self.db.set_totp_pending(user["id"], secret)
            uri = otpauth_uri(secret, user["email"], "SmartHeating")
            self.send_json(200, {"status": "ok", "secret": secret, "uri": uri, "qrSvg": qr_svg(uri)})
            return

        if path == "/api/auth/totp/enable":
            user = self.require_user()
            if not user:
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            t = self.db.get_totp(user["id"])
            pending = t["pendingSecret"]
            if not pending:
                self.send_json(400, {"status": "error", "error": "no_pending_setup"})
                return
            if not verify_totp(pending, str(body.get("code") or "")):
                self.send_json(400, {"status": "error", "error": "invalid_totp"})
                return
            plain_codes, hashed_codes = generate_recovery_codes(8)
            self.db.enable_totp(user["id"], pending, hashed_codes)
            self._audit("security", "totp_enable", actor_user_id=user["id"], actor_email=user["email"], actor_role=user.get("role", "user"))
            self.send_json(200, {"status": "ok", "enabled": True, "recoveryCodes": plain_codes})
            return

        if path == "/api/auth/totp/disable":
            user = self.require_user()
            if not user:
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            t = self.db.get_totp(user["id"])
            if t["enabled"]:
                code = str(body.get("code") or "").strip()
                ok_totp = verify_totp(t["secret"], code)
                if not ok_totp:
                    ok_rec, _ = consume_recovery_code(code, t["recoveryHashes"])
                    ok_totp = ok_rec
                if not ok_totp:
                    self.send_json(401, {"status": "error", "error": "invalid_totp"})
                    return
            self.db.disable_totp(user["id"])
            self._audit("security", "totp_disable", actor_user_id=user["id"], actor_email=user["email"], actor_role=user.get("role", "user"))
            self.send_json(200, {"status": "ok", "enabled": False})
            return

        if path == "/api/auth/logout":
            tok = self.get_session_token()
            if tok:
                self.db.delete_session(tok)
            self.send_json(200, {"status": "ok"}, [self.session_cookie_header("", clear=True)])
            return

        if path == "/api/auth/change-password":
            user = self.require_user()
            if not user:
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            ckey = f"{user['id']}|{self._client_wan_ip()}"
            if self.limiter.blocked("chg_pw", ckey, 6, 900):
                self._too_many(900)
                return
            ok, cerr = self.db.change_user_password(
                user["id"],
                str(body.get("oldPassword") or ""),
                str(body.get("newPassword") or ""),
                keep_session_token=self.get_session_token() or "",
            )
            if not ok:
                self.limiter.hit("chg_pw", ckey, 900)
                self.send_json(400, {"status": "error", "error": cerr or "password_change_failed"})
                return
            self.limiter.clear("chg_pw", ckey)
            self._audit("security", "password_change", actor_user_id=user["id"], actor_email=user["email"], actor_role=user["role"])
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/auth/forgot":
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            email = str(body.get("email", "")).strip().lower()
            ip = self._client_wan_ip()
            if self._throttle("forgot_ip", ip, 10, 900):
                return
            if not self.limiter.allow("forgot_email", email, 3, 900):
                self.send_json(200, {"status": "ok"})  # silently drop mail floods
                return
            code, user_info = self.db.create_reset_token(email)
            if code and user_info:
                host = self.headers.get("Host", "heating.mysmarthome.cc")
                proto = self.headers.get("X-Forwarded-Proto", "https")
                send_reset_email(user_info["email"], code, f"{proto}://{host}")
            # Always 200 to prevent account enumeration
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/auth/reset":
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            rkey = f"{str(body.get('email', '')).strip().lower()}|{self._client_wan_ip()}"
            rip = self._client_wan_ip()
            if self.limiter.blocked("reset", rkey, 6, 900) or self.limiter.blocked("reset_ip", rip, 30, 900):
                self._too_many(900)
                return
            ok, rerr = self.db.consume_reset_token(
                str(body.get("email", "")),
                str(body.get("code", "")),
                str(body.get("newPassword", "")),
            )
            if not ok:
                self.limiter.hit("reset", rkey, 900)
                self.limiter.hit("reset_ip", rip, 900)
                self.send_json(400, {"status": "error", "error": rerr})
                return
            self.limiter.clear("reset", rkey)
            self._audit("security", "password_reset", actor_email=str(body.get("email", "")).strip().lower())
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/device/pair/start":
            enc = self.headers.get("X-SH-Enc", "").strip()
            resp_key = None
            if enc == "ecdh-aes256gcm-v1":
                raw, err = self.read_raw_body(4096)
                if err or raw is None:
                    self.send_json(400, {"status": "error", "error": err or "empty_body"})
                    return
                try:
                    body, resp_key = decrypt_pair_request(self.hub_priv_key, path, raw)
                except Exception:
                    self.send_json(400, {"status": "error", "error": "invalid_cipher"})
                    return
            else:
                body, err = self.read_json_body(2048)
                if err:
                    self.send_json(400, {"status": "error", "error": err})
                    return
            res, perr = self.db.start_pair(
                str(body.get("mac", "")),
                str(body.get("name", "SmartHeating")),
                str(body.get("fwVersion", "")),
                lan_ip=str(body.get("lanIp", "")),
                wan_ip=self._client_wan_ip(),
            )
            if perr:
                self.send_json(400, {"status": "error", "error": perr})
                return
            if resp_key is not None:
                self.send_binary(200, encrypt_pair_response(resp_key, path, res), [("X-SH-Enc", "ecdh-aes256gcm-v1")])
            else:
                self.send_json(200, res)
            return

        if path == "/api/device/pair/poll":
            enc = self.headers.get("X-SH-Enc", "").strip()
            resp_key = None
            if enc == "ecdh-aes256gcm-v1":
                raw, err = self.read_raw_body(4096)
                if err or raw is None:
                    self.send_json(400, {"status": "error", "error": err or "empty_body"})
                    return
                try:
                    body, resp_key = decrypt_pair_request(self.hub_priv_key, path, raw)
                except Exception:
                    self.send_json(400, {"status": "error", "error": "invalid_cipher"})
                    return
            else:
                body, err = self.read_json_body(2048)
                if err:
                    self.send_json(400, {"status": "error", "error": err})
                    return
            res, perr = self.db.poll_pair(str(body.get("code", "")), str(body.get("claimSecret", "")))
            if perr:
                code = 403 if perr == "forbidden" else 404 if perr == "not_found" else 400
                self.send_json(code, {"status": "error", "error": perr})
                return
            if resp_key is not None:
                self.send_binary(200, encrypt_pair_response(resp_key, path, res), [("X-SH-Enc", "ecdh-aes256gcm-v1")])
            else:
                self.send_json(200, res)
            return

        if path == "/api/device/release":
            # Board-initiated unpair (PB-135): authenticated by device token or encrypted channel.
            enc = self.headers.get("X-SH-Enc", "").strip()
            dev_id = ""
            if enc == "aes256gcm-v1":
                dev_id = self.headers.get("X-SH-Device", "").strip()
                try:
                    seq = int(self.headers.get("X-SH-Seq", "").strip())
                except ValueError:
                    seq = 0
                dev = self.db.get_device_crypto(dev_id) if dev_id and seq > 0 else None
                raw, err = self.read_raw_body(MAX_JSON_BYTES)
                if not dev or not dev.get("hb_key") or err or raw is None:
                    self.send_json(401, {"status": "error", "error": "invalid_device_token"})
                    return
                try:
                    decrypt_heartbeat(dev["hb_key"], dev_id, seq, raw)
                except Exception:
                    self.send_json(401, {"status": "error", "error": "invalid_cipher"})
                    return
            else:
                dev = self.db.auth_device_token(self._bearer_token())
                if not dev:
                    self.send_json(401, {"status": "error", "error": "invalid_device_token"})
                    return
                dev_id = dev["id"]
            self.db.release_device(dev_id)
            self._audit("device", "device_release", actor_role="device", device_id=dev_id)
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/device/heartbeat":
            enc = self.headers.get("X-SH-Enc", "").strip()
            if enc == "aes256gcm-v1":
                dev_id = self.headers.get("X-SH-Device", "").strip()
                seq_raw = self.headers.get("X-SH-Seq", "").strip()
                try:
                    seq = int(seq_raw)
                except ValueError:
                    self.send_json(400, {"status": "error", "error": "invalid_seq"})
                    return
                if seq <= 0 or not dev_id:
                    self.send_json(400, {"status": "error", "error": "invalid_seq"})
                    return
                dev = self.db.get_device_crypto(dev_id)
                if not dev or not dev.get("hb_key"):
                    self.send_json(401, {"status": "error", "error": "invalid_device_token"})
                    return
                raw, err = self.read_raw_body(MAX_JSON_BYTES)
                if err or raw is None:
                    self.send_json(400, {"status": "error", "error": err or "empty_body"})
                    return
                try:
                    body = decrypt_heartbeat(dev["hb_key"], dev_id, seq, raw)
                except Exception:
                    self.send_json(401, {"status": "error", "error": "invalid_cipher"})
                    return
                fw = str(body.get("fwVersion", ""))
                lan_ip = str(body.get("lanIp", "")).strip()
                if not lan_ip and isinstance(body.get("boilerStatus"), dict):
                    lan_ip = str(body["boilerStatus"].get("ip", "")).strip()
                snapshots = {k: body[k] for k in SNAPSHOT_KEYS if k in body}
                caps_hdr = self.headers.get("X-SH-Caps", "").strip()
                caps_list = [c.strip() for c in caps_hdr.split(",") if c.strip()]
                supports_cmd = "cmd-v1" in caps_list
                if not self.db.save_heartbeat(
                    dev["id"],
                    fw,
                    snapshots,
                    lan_ip=lan_ip,
                    seq=seq,
                    cmd_caps=("cmd-v1" if supports_cmd else ""),
                ):
                    self.send_json(409, {"status": "error", "error": "replay_rejected"})
                    return
                if isinstance(body.get("deviceName"), str) and body["deviceName"].strip():
                    self.db.sync_device_name_from_board(dev["id"], body["deviceName"])
                with self.server.cmd_lock:  # type: ignore[attr-defined]
                    self.server.ota_hb_gen[dev["id"]] = self.server.ota_hb_gen.get(dev["id"], 0) + 1  # type: ignore[attr-defined]
                if supports_cmd:
                    poll_sec = self._poll_sec_for(dev["id"])
                    cmds = self.db.claim_pending_commands(dev["id"], limit=4)
                    if cmds:
                        poll_sec = ACTIVE_POLL_SEC
                    resp_obj = {"status": "ok", "pollSec": poll_sec, "commands": cmds}
                    wire = encrypt_heartbeat_response(dev["hb_key"], dev_id, seq, resp_obj)
                    self.send_binary(200, wire, [("X-SH-Enc", "aes256gcm-v1")])
                    return
                self.send_json(200, {"status": "ok", "pollSec": IDLE_POLL_SEC})
                return

            tok = self._bearer_token()
            dev = self.db.auth_device_token(tok)
            if not dev:
                self.send_json(401, {"status": "error", "error": "invalid_device_token"})
                return
            body, err = self.read_json_body(MAX_JSON_BYTES)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            fw = str(body.get("fwVersion", ""))
            lan_ip = str(body.get("lanIp", "")).strip()
            if not lan_ip and isinstance(body.get("boilerStatus"), dict):
                lan_ip = str(body["boilerStatus"].get("ip", "")).strip()
            snapshots = {k: body[k] for k in SNAPSHOT_KEYS if k in body}
            self.db.save_heartbeat(dev["id"], fw, snapshots, lan_ip=lan_ip)
            if isinstance(body.get("deviceName"), str) and body["deviceName"].strip():
                self.db.sync_device_name_from_board(dev["id"], body["deviceName"])
            with self.server.cmd_lock:  # type: ignore[attr-defined]
                self.server.ota_hb_gen[dev["id"]] = self.server.ota_hb_gen.get(dev["id"], 0) + 1  # type: ignore[attr-defined]
            self.send_json(200, {"status": "ok", "pollSec": IDLE_POLL_SEC})
            return

        if path == "/api/device/cmd-ack":
            enc = self.headers.get("X-SH-Enc", "").strip()
            if enc != "aes256gcm-v1":
                self.send_json(400, {"status": "error", "error": "encryption_required"})
                return
            dev_id = self.headers.get("X-SH-Device", "").strip()
            seq_raw = self.headers.get("X-SH-Seq", "").strip()
            try:
                seq = int(seq_raw)
            except ValueError:
                self.send_json(400, {"status": "error", "error": "invalid_seq"})
                return
            if seq <= 0 or not dev_id:
                self.send_json(400, {"status": "error", "error": "invalid_seq"})
                return
            dev = self.db.get_device_crypto(dev_id)
            if not dev or not dev.get("hb_key"):
                self.send_json(401, {"status": "error", "error": "invalid_device_token"})
                return
            raw, err = self.read_raw_body(MAX_JSON_BYTES)
            if err or raw is None:
                self.send_json(400, {"status": "error", "error": err or "empty_body"})
                return
            try:
                body = decrypt_cmd_ack(dev["hb_key"], dev_id, seq, raw)
            except Exception:
                self.send_json(401, {"status": "error", "error": "invalid_cipher"})
                return
            results = body.get("results")
            if not isinstance(results, list):
                self.send_json(400, {"status": "error", "error": "invalid_results"})
                return
            snap_obj = body.get("snapshot") if isinstance(body.get("snapshot"), dict) else None
            ok, done_ids = self.db.record_cmd_ack(dev["id"], seq, results, snapshots=snap_obj)
            if not ok:
                self.send_json(409, {"status": "error", "error": "replay_rejected"})
                return
            with self.server.cmd_lock:  # type: ignore[attr-defined]
                for cid in done_ids:
                    ev = self.server.cmd_waiters.get(cid)  # type: ignore[attr-defined]
                    if ev is not None:
                        ev.set()
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/devices/claim":
            user = self.require_user()
            if not user:
                return
            body, err = self.read_json_body(2048)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            if self._throttle("claim_user", user["id"], 15, 600) or self._throttle("claim_ip", self._client_wan_ip(), 40, 600):
                return
            dev, cerr = self.db.claim_pair(
                str(body.get("code", "")),
                user["id"],
                str(body.get("name", "")),
            )
            if cerr:
                code = 409 if cerr in ("code_already_claimed", "device_already_claimed") else 404 if cerr in ("code_not_found", "device_not_ready") else 400
                self.send_json(code, {"status": "error", "error": cerr})
                return
            if dev:
                self._audit(
                    "device",
                    "device_claim",
                    actor_user_id=user["id"],
                    actor_email=user["email"],
                    actor_role="owner",
                    device_id=dev["id"],
                    device_name=dev.get("name", ""),
                    target=dev.get("serial", ""),
                )
                send_activation_email(
                    user["email"],
                    user["name"],
                    dev["name"],
                    dev.get("serial", ""),
                    dev.get("lanIp", ""),
                    self.public_base_url(),
                )
            self.send_json(200, {"status": "ok", "device": dev})
            return

        m_ren = re.match(r"^/api/devices/([^/]+)/rename$", path)
        if m_ren:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_ren.group(1))
            body, err = self.read_json_body(1024)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            dev, rerr = self.db.rename_device(dev_id, user["id"], str(body.get("name", "")))
            if rerr:
                self.send_json(403 if rerr == "forbidden" else 400, {"status": "error", "error": rerr})
                return
            self._audit(
                "device",
                "device_rename",
                actor_user_id=user["id"],
                actor_email=user["email"],
                device_id=dev_id,
                device_name=dev.get("name", "") if dev else "",
                target=dev.get("name", "") if dev else "",
            )
            self.send_json(200, {"status": "ok", "device": dev})
            return

        m_mem = re.match(r"^/api/devices/([^/]+)/members$", path)
        if m_mem:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_mem.group(1))
            body, err = self.read_json_body(1024)
            if err:
                self.send_json(400, {"status": "error", "error": err})
                return
            dev, merr = self.db.add_device_member(
                dev_id,
                user["id"],
                str(body.get("email", "")),
                str(body.get("role", "member")),
            )
            if merr:
                code = 403 if merr == "forbidden" else 404 if merr == "user_not_found" else 400
                self.send_json(code, {"status": "error", "error": merr})
                return
            self._audit(
                "security",
                "member_add",
                actor_user_id=user["id"],
                actor_email=user["email"],
                actor_role="owner",
                device_id=dev_id,
                device_name=dev.get("name", "") if dev else "",
                target=str(body.get("email", "")).strip().lower(),
                detail=f"role={str(body.get('role', 'member')).strip()}",
            )
            self.send_json(200, {"status": "ok", "device": dev})
            return

        m_dev_ai_fb_post = re.match(r"^/api/devices/([^/]+)/ai-feedback$", path)
        if m_dev_ai_fb_post:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_dev_ai_fb_post.group(1))
            role = self.db.get_user_device_role(user["id"], dev_id)
            if not role:
                self.send_json(403, {"status": "error", "error": "forbidden"})
                return
            if role == "viewer":
                self.send_json(
                    403,
                    {"error": "Doar proprietarul sau operatorul poate genera o analiză AI nouă."},
                )
                return
            st = self.db.get_ai_settings()
            if not st["apiKeys"]:
                self.send_json(503, {"error": "Asistentul AI nu este configurat încă pe server."})
                return
            fb = self.db.get_ai_feedback_state(dev_id)
            if fb["quota"]["remaining"] <= 0:
                self.send_json(
                    429,
                    {
                        "error": f"Limita săptămânală ({fb['quota']['limit']} analize/7 zile) a fost atinsă pentru această locuință.",
                        "quota": fb["quota"],
                        "report": fb["report"],
                    },
                )
                return
            daily_quota = self.db.get_ai_quota_status(user["id"])
            if daily_quota["remaining"] <= 0:
                self.send_json(
                    429,
                    {
                        "error": f"Ai atins limita zilnică ({daily_quota['limit']} cereri/zi). Revino mâine.",
                        "quota": fb["quota"],
                        "report": fb["report"],
                    },
                )
                return
            body, err = self.read_json_body(256 * 1024)
            if err:
                self.send_json(400, {"error": err})
                return
            snapshot = body.get("systemSnapshot")
            if not isinstance(snapshot, dict):
                self.send_json(400, {"error": "invalid_snapshot"})
                return
            local_insights = body.get("localInsights") if isinstance(body.get("localInsights"), list) else []
            history_summary = body.get("historySummary") if isinstance(body.get("historySummary"), dict) else {}
            sys_prompt = (
                "Ești un inginer senior HVAC pentru încălzire în pardoseală (SmartHeat). "
                "Analizează datele complete primite (zone, TPI duty, deficite termice, răspuns termic 24h/5 zile, "
                "compensație meteo, timp funcționare centrală, consum gaz, programări, DTC-uri, parametri) și "
                "oferă recomandări concrete, calibrate cu cifre reale din snapshot. "
                "Evită generalitățile și nu repeta mecanic alertele DTC deja afișate în Stare sistem decât dacă oferi "
                "un sfat de reglaj mai profund. "
                "Răspunde STRICT în limba română (cu diacritice) și returnează EXCLUSIV un obiect JSON valid cu schema: "
                '{"summary": "rezumat concis 1-2 propoziții (max 320 caractere)", '
                '"items": [{"severity": "action"|"watch"|"positive", "title": "titlu scurt max 80 car.", '
                '"badge": "opțional Z1/TPI/Gaz/Meteo max 32 car.", "detail": "explicație cu cifre concrete max 300 car.", '
                '"checks": ["acțiune concretă 1", "acțiune concretă 2"]}]} '
                "(1 până la 4 itemi, cel mai important primul)."
            )
            user_ctx = {
                "systemSnapshot": snapshot,
                "historySummary": history_summary,
                "localInsights": local_insights[:8],
            }
            payload_obj = {
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {
                                "text": "Generează raportul săptămânal de optimizare SmartHeat pe baza acestor date:\n"
                                + json.dumps(user_ctx, ensure_ascii=False)[:24000]
                            }
                        ],
                    }
                ],
                "systemInstruction": {"parts": [{"text": sys_prompt}]},
                "generationConfig": {
                    "responseMimeType": "application/json",
                    "temperature": 0.25,
                },
            }
            payload_bytes = json.dumps(payload_obj, ensure_ascii=False).encode("utf-8")
            result, err_status, err_msg = self._call_gemini_generate(payload_bytes, timeout_s=30)
            if result is None:
                self.send_json(err_status, {"error": err_msg})
                return
            parsed_fb = parse_ai_feedback_json(str(result.get("text") or ""))
            if not parsed_fb:
                self.send_json(
                    502,
                    {"error": "Răspunsul AI nu a putut fi interpretat. Încearcă din nou (nu s-a consumat cota)."},
                )
                return
            used_model = str(result.get("model") or "")
            self.db.increment_ai_usage(user["id"])
            saved = self.db.save_ai_feedback_report(
                dev_id,
                user["id"],
                used_model,
                parsed_fb["summary"],
                parsed_fb["items"],
            )
            self._audit(
                "ai",
                "ai_feedback",
                actor_user_id=user["id"],
                actor_email=user["email"],
                actor_role=role,
                device_id=dev_id,
                detail=f"model={used_model} items={len(parsed_fb['items'])}",
            )
            self.send_json(
                200,
                {
                    "configured": True,
                    "quota": saved["quota"],
                    "report": saved["report"],
                },
            )
            return

        m_cmd = re.match(r"^/api/devices/([^/]+)/api/(.+)$", path)
        if m_cmd:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_cmd.group(1))
            role = self.db.get_user_device_role(user["id"], dev_id)
            if not role:
                self.send_json(403, {"status": "error", "error": "forbidden"})
                return
            subpath = m_cmd.group(2).strip("/")
            full_path, err_status, err_code = validate_cloud_command(subpath, parsed.query, role)
            if err_code or not full_path:
                self._audit(
                    "command",
                    f"cmd:{subpath}"[:64],
                    actor_user_id=user["id"],
                    actor_email=user["email"],
                    actor_role=role,
                    device_id=dev_id,
                    target=subpath,
                    outcome="denied",
                    detail=str(err_code or "invalid_command_path"),
                )
                self.send_json(err_status, {"status": "error", "error": err_code or "invalid_command_path"})
                return
            self._touch_active_viewer(dev_id)
            dev = self.db.get_device_for_user(dev_id, user["id"])
            if not dev:
                self.send_json(404, {"status": "error", "error": "device_not_found"})
                return
            if not dev.get("supportsCommands"):
                self.send_json(
                    501,
                    {
                        "status": "error",
                        "error": "Placa ruleaza firmware 3B-1 (doar vizualizare). Fa update firmware (Pull-OTA sau local) pentru control remote 3B-2.",
                    },
                )
                return
            if not dev.get("online"):
                self.send_json(
                    503,
                    {"status": "error", "error": "Placa este offline (fara heartbeat recent)."},
                )
                return
            if self._throttle("cmd_user", f"{user['id']}:{dev_id}", 60, 60):
                return
            raw, err = self.read_raw_body(CMD_MAX_BODY_BYTES, allow_empty=True)
            if err or raw is None:
                self.send_json(400, {"status": "error", "error": err or "invalid_body"})
                return
            try:
                body_str = raw.decode("utf-8")
            except UnicodeDecodeError:
                self.send_json(400, {"status": "error", "error": "invalid_utf8"})
                return
            ct_in = self.headers.get("Content-Type", "").lower()
            ct = "application/json" if ct_in.startswith("application/json") else "application/x-www-form-urlencoded"
            cmd_id = "cmd_" + secrets.token_hex(12)
            ev = threading.Event()
            with self.server.cmd_lock:  # type: ignore[attr-defined]
                self.server.cmd_waiters[cmd_id] = ev  # type: ignore[attr-defined]
            superseded: list[str] = []
            cid, qerr = self.db.enqueue_command(
                dev_id,
                user["id"],
                full_path,
                ct,
                body_str,
                cmd_id=cmd_id,
                ttl_sec=CMD_TTL_SEC,
                max_pending=CMD_MAX_PENDING_PER_DEVICE,
                superseded_out=superseded,
            )
            if superseded:
                with self.server.cmd_lock:  # type: ignore[attr-defined]
                    for old_id in superseded:
                        old_ev = self.server.cmd_waiters.get(old_id)  # type: ignore[attr-defined]
                        if old_ev:
                            old_ev.set()
            if qerr or not cid:
                with self.server.cmd_lock:  # type: ignore[attr-defined]
                    self.server.cmd_waiters.pop(cmd_id, None)  # type: ignore[attr-defined]
                if subpath not in ("console/tail", "diag/log"):
                    self._audit(
                        "ota" if subpath.startswith("ota/") else ("device" if subpath.startswith("system/") else "command"),
                        subpath,
                        actor_user_id=user["id"],
                        actor_email=user["email"],
                        actor_role=role,
                        device_id=dev_id,
                        target=full_path,
                        outcome="error",
                        detail=f"{qerr or 'command_queue_full'}; {sanitize_audit_payload(full_path, body_str)}",
                    )
                self.send_json(429, {"status": "error", "error": qerr or "command_queue_full"})
                return
            try:
                ev.wait(timeout=CMD_WAIT_TIMEOUT_SEC)
            finally:
                with self.server.cmd_lock:  # type: ignore[attr-defined]
                    self.server.cmd_waiters.pop(cmd_id, None)  # type: ignore[attr-defined]
            cmd = self.db.get_command(cmd_id)
            cmd_cat = "ota" if subpath.startswith("ota/") else ("device" if subpath.startswith("system/") else "command")
            sanitized = sanitize_audit_payload(full_path, body_str)
            if cmd and cmd["status"] == "done":
                st = max(200, min(599, int(cmd["http_status"] or 200)))
                if 200 <= st < 300 and subpath == "history/clear" and "scope=all" in parsed.query:
                    self.db.clear_device_history(dev_id)
                if 200 <= st < 300 and subpath in ("ota/check", "ota/pull"):
                    resp_state = ""
                    try:
                        resp_obj = json.loads(cmd.get("resp_body") or "{}")
                        if isinstance(resp_obj, dict):
                            resp_state = str(resp_obj.get("state") or "")
                    except Exception:
                        resp_state = ""
                    if subpath == "ota/check":
                        pending_state = "checking"
                        ttl = 35
                    elif resp_state == "waiting_boiler_off":
                        pending_state = "waiting_boiler_off"
                        ttl = 120
                    else:
                        pending_state = "downloading"
                        ttl = 120
                    with self.server.cmd_lock:  # type: ignore[attr-defined]
                        self.server.ota_pending[dev_id] = {  # type: ignore[attr-defined]
                            "state": pending_state,
                            "hb_gen": self.server.ota_hb_gen.get(dev_id, 0),  # type: ignore[attr-defined]
                            "expires_at": time.time() + ttl,
                        }
                if subpath not in ("console/tail", "diag/log"):
                    is_sup = '"superseded":true' in str(cmd.get("resp_body") or "")
                    self._audit(
                        cmd_cat,
                        subpath,
                        actor_user_id=user["id"],
                        actor_email=user["email"],
                        actor_role=role,
                        device_id=dev_id,
                        target=full_path,
                        outcome="superseded" if is_sup else ("ok" if 200 <= st < 400 else "error"),
                        detail=f"HTTP {st}" + (f"; {sanitized}" if sanitized else ""),
                    )
                rct = cmd["resp_content_type"] or "application/json; charset=utf-8"
                payload = (cmd["resp_body"] or "").encode("utf-8")[:CMD_MAX_RESP_BYTES]
                self.send_response(st)
                self.send_header("Content-Type", rct)
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(payload)
                return
            self.db.mark_command_timeout(cmd_id)
            if subpath not in ("console/tail", "diag/log"):
                self._audit(
                    cmd_cat,
                    subpath,
                    actor_user_id=user["id"],
                    actor_email=user["email"],
                    actor_role=role,
                    device_id=dev_id,
                    target=full_path,
                    outcome="timeout",
                    detail=sanitized,
                )
            self.send_json(
                504,
                {"status": "error", "error": "Placa nu a raspuns la timp (timeout comanda remote)."},
            )
            return

        self.send_json(404, {"status": "error", "error": "not_found"})

    # ---------------- DELETE ----------------
    def do_DELETE(self):
        parsed = urlparse(self.path)
        m_dev = re.match(r"^/api/devices/([^/]+)$", parsed.path)
        if m_dev:
            user = self.require_user()
            if not user:
                return
            dev_id = unquote(m_dev.group(1))
            derr = self.db.remove_device(dev_id, user["id"])
            if derr:
                self.send_json(403, {"status": "error", "error": derr})
                return
            self._audit("device", "device_remove", actor_user_id=user["id"], actor_email=user["email"], actor_role="owner", device_id=dev_id)
            self.send_json(200, {"status": "ok"})
            return
        m_del = re.match(r"^/api/devices/([^/]+)/members/([^/]+)$", parsed.path)
        if not m_del:
            self.send_json(404, {"status": "error", "error": "not_found"})
            return
        user = self.require_user()
        if not user:
            return
        dev_id = unquote(m_del.group(1))
        target_uid = unquote(m_del.group(2))
        dev, derr = self.db.remove_device_member(dev_id, user["id"], target_uid)
        if derr:
            code = 403 if derr == "forbidden" else 404 if derr == "member_not_found" else 400
            self.send_json(code, {"status": "error", "error": derr})
            return
        self._audit(
            "security",
            "member_remove",
            actor_user_id=user["id"],
            actor_email=user["email"],
            actor_role="owner",
            device_id=dev_id,
            device_name=dev.get("name", "") if dev else "",
            target=target_uid,
        )
        self.send_json(200, {"status": "ok", "device": dev})

    def _handle_admin_ota_upload(self, parsed):
        if not self.require_admin():
            return

        qs = parse_qs(parsed.query)
        fname = (qs.get("file") or [""])[0]
        if fname not in ALLOWED_FILES:
            self.send_json(400, {"status": "error", "error": "invalid_file"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"status": "error", "error": "invalid_content_length"})
            return

        if length <= 0 or length > MAX_UPLOAD_BYTES:
            self.send_json(413, {"status": "error", "error": "size_out_of_range"})
            return

        self.ota_dir.mkdir(parents=True, exist_ok=True)
        tmp_path = self.ota_dir / f"{fname}.tmp"
        dst_path = self.ota_dir / fname
        hasher = hashlib.sha256()
        remaining = length
        try:
            with tmp_path.open("wb") as out:
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        raise IOError("unexpected_eof")
                    out.write(chunk)
                    hasher.update(chunk)
                    remaining -= len(chunk)
            if fname == "latest.json":
                json.loads(tmp_path.read_text(encoding="utf-8"))
            if fname in ("index.html.gz", "cloud-index.html.gz"):
                ui_raw = tmp_path.read_bytes()
                if len(ui_raw) < 2 or ui_raw[:2] != b"\x1f\x8b":
                    raise ValueError("ui_not_gzip")
                decompressed = gzip.decompress(ui_raw)
                if decompressed[:2] == b"\x1f\x8b":
                    raise ValueError("ui_double_gzipped")
                head = decompressed.lstrip()[:64].lower()
                if not (head.startswith(b"<!doctype html") or head.startswith(b"<html")):
                    raise ValueError("ui_not_html")
            self._body_read = True
            os.replace(tmp_path, dst_path)
            if fname == "latest.json":
                try:
                    archive_ota_release(self.ota_dir, json.loads(dst_path.read_text(encoding="utf-8")))
                except Exception:
                    pass
        except Exception as exc:
            self._body_read = True
            self.close_connection = True
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            self.send_json(400, {"status": "error", "error": str(exc)})
            return

        sha_hex = hasher.hexdigest()
        detail_parts = [f"size={length}", f"sha256={sha_hex[:16]}"]
        if fname == "latest.json":
            try:
                man = json.loads(dst_path.read_text(encoding="utf-8"))
                if isinstance(man, dict):
                    if man.get("version"):
                        detail_parts.append(f"ver={man['version']}")
                    if man.get("critical"):
                        detail_parts.append("critical=true")
            except Exception:
                pass
        self._audit("ota", "ota_publish", actor_role="admin", target=fname, detail=" ".join(detail_parts))
        self.send_json(
            200,
            {"status": "ok", "file": fname, "size": length, "sha256": sha_hex},
        )


def make_server(host: str = "0.0.0.0", port: int = PORT, data_dir: Path = DATA_DIR, admin_token: str = ADMIN_TOKEN) -> ThreadingHTTPServer:
    ota_dir = Path(data_dir) / "ota"
    ota_dir.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer((host, port), HubHandler)
    srv.hub_db = HubDB(Path(data_dir))  # type: ignore[attr-defined]
    srv.limiter = RateLimiter()  # type: ignore[attr-defined]
    srv.ota_dir = ota_dir  # type: ignore[attr-defined]
    srv.admin_token = admin_token  # type: ignore[attr-defined]
    srv.admin_sessions = {}  # type: ignore[attr-defined]
    srv.hub_priv_key, srv.hub_pub_bytes = load_or_create_hub_key(Path(data_dir))  # type: ignore[attr-defined]
    srv.cmd_lock = threading.Lock()  # type: ignore[attr-defined]
    srv.cmd_waiters = {}  # type: ignore[attr-defined]
    srv.ota_pending = {}  # type: ignore[attr-defined]
    srv.ota_hb_gen = {}  # type: ignore[attr-defined]
    srv.active_viewers = {}  # type: ignore[attr-defined]
    srv.started_at = int(time.time())  # type: ignore[attr-defined]
    return srv


if __name__ == "__main__":
    srv = make_server("0.0.0.0", PORT, DATA_DIR, ADMIN_TOKEN)
    print(f"[sh-hub] listening on 0.0.0.0:{PORT}, data={DATA_DIR}, ota={srv.ota_dir}")
    srv.serve_forever()

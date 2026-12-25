#!/usr/bin/env python3
"""
Automated UI/UX verification suite powered by `agent-browser` CLI.

Runs low-token DOM/accessibility checks against:
  - local1:    Board 1 (192.168.1.20) - strictly READ-ONLY
  - local2:    Board 2 (192.168.1.27) - safe interactive tests with full restore
  - cloud-live: https://heating.mysmarthome.cc/ auth gate + mobile check
  - cloud-e2e: Ephemeral in-process sh-hub serving real .pio/build/index.html.gz
               with real Board 1 / Board 2 snapshots and encrypted cmd-v1 worker

Usage:
  python tools/sh_test_ui.py
  python tools/sh_test_ui.py --only local1,local2
  python tools/sh_test_ui.py --screenshot-dir C:\\tmp\\sh-ui-shots
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import http.cookiejar
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import requests

ROOT = Path(__file__).resolve().parent.parent
HUB_DIR = ROOT / "hub"
INDEX_GZ_PATH = ROOT / ".pio" / "build" / "index.html.gz"
SESSION_NAME = "sh-ui-test"

try:
    sys.stdout.reconfigure(line_buffering=True, encoding="utf-8", errors="replace")
except Exception:
    pass


# ---------------------------------------------------------------------------
# agent-browser wrapper
# ---------------------------------------------------------------------------

def _resolve_agent_browser_cmd() -> list[str]:
    found = shutil.which("agent-browser.cmd") or shutil.which("agent-browser")
    if not found:
        raise RuntimeError("agent-browser CLI not found on PATH")
    p = Path(found)
    if p.suffix.lower() == ".ps1":
        sibling_cmd = p.with_suffix(".cmd")
        if sibling_cmd.exists():
            return [str(sibling_cmd)]
        return ["powershell", "-NoProfile", "-File", str(p)]
    return [str(p)]


def _clean_agent_browser_output(text: str) -> str:
    lines = []
    for line in (text or "").splitlines():
        if line.strip().startswith("[agent-browser]"):
            continue
        lines.append(line)
    return "\n".join(lines).strip()


class AgentBrowser:
    def __init__(self, session: str = SESSION_NAME, timeout: float = 30.0):
        self.base_cmd = _resolve_agent_browser_cmd()
        self.session = session
        self.timeout = timeout
        self.env = os.environ.copy()
        if not self.env.get("HOME") and self.env.get("USERPROFILE"):
            self.env["HOME"] = self.env["USERPROFILE"]
        self.env["PYTHONUTF8"] = "1"

    def run(self, *args: str, check: bool = True, timeout: float | None = None) -> str:
        cmd = [*self.base_cmd, "--session", self.session, *args]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=self.env,
            timeout=timeout or self.timeout,
        )
        out = _clean_agent_browser_output(proc.stdout)
        err = _clean_agent_browser_output(proc.stderr)
        if check and proc.returncode != 0:
            raise RuntimeError(f"agent-browser {' '.join(args[:3])} failed (rc={proc.returncode}): {err or out}")
        return out

    def open(self, url: str, wait_ms: int = 2500) -> None:
        self.run("open", url)
        if wait_ms > 0:
            self.wait(wait_ms)

    def reload(self, wait_ms: int = 2000) -> None:
        self.run("reload")
        if wait_ms > 0:
            self.wait(wait_ms)

    def wait(self, ms: int) -> None:
        self.run("wait", str(int(ms)))

    def set_viewport(self, width: int, height: int) -> None:
        self.run("set", "viewport", str(width), str(height))

    def snapshot(self, interactive: bool = True) -> str:
        args = ["snapshot", "-i"] if interactive else ["snapshot"]
        return self.run(*args)

    def eval_js(self, js_expr: str) -> Any:
        """Execute JS expression safely on Windows via UTF-8 base64 decoding inside the browser."""
        # Support full Unicode (Romanian diacritics) via TextDecoder + Uint8Array
        b64 = base64.b64encode(js_expr.encode("utf-8")).decode("ascii")
        wrapper = (
            "(() => { "
            "const b = Uint8Array.from(atob('" + b64 + "'), c => c.charCodeAt(0)); "
            "const code = new TextDecoder('utf-8').decode(b); "
            "const res = (0, eval)(code); "
            "return res === undefined ? null : res; "
            "})()"
        )
        raw = self.run("eval", wrapper)
        if not raw:
            return None
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return raw

    def body_text(self) -> str:
        val = self.eval_js("document.body ? document.body.innerText : ''")
        return str(val or "")

    def wait_for(self, predicate: Callable[[], bool], timeout_s: float = 10.0, poll_s: float = 0.4, desc: str = "") -> bool:
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            try:
                if predicate():
                    return True
            except Exception:
                pass
            time.sleep(poll_s)
        if desc:
            raise AssertionError(f"Timed out waiting for: {desc} ({timeout_s:.1f}s)")
        return False

    def click_button_text(self, label: str, exact: bool = False, scope_selector: str | None = None) -> bool:
        payload = json.dumps({"label": label, "exact": exact, "scope": scope_selector}, ensure_ascii=False)
        js = f"""
        (() => {{
          const cfg = {payload};
          const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
          const root = cfg.scope ? document.querySelector(cfg.scope) : document;
          if (!root) return {{ ok: false, reason: 'scope_not_found' }};
          const btns = Array.from(root.querySelectorAll('button, [role="button"]')).filter(el => {{
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          }});
          const want = norm(cfg.label).toLowerCase();
          let hit = btns.find(b => norm(b.innerText).toLowerCase() === want || norm(b.getAttribute('aria-label')).toLowerCase() === want);
          if (!hit && !cfg.exact) {{
            hit = btns.find(b => norm(b.innerText).toLowerCase().includes(want) || norm(b.getAttribute('aria-label')).toLowerCase().includes(want));
          }}
          if (!hit) return {{ ok: false, reason: 'not_found', sample: btns.slice(0, 12).map(b => norm(b.innerText || b.getAttribute('aria-label'))) }};
          hit.scrollIntoView({{ block: 'center' }});
          hit.click();
          return {{ ok: true, text: norm(hit.innerText || hit.getAttribute('aria-label')) }};
        }})()
        """
        res = self.eval_js(js)
        return bool(isinstance(res, dict) and res.get("ok"))

    def click_nav(self, label: str) -> None:
        if not self.click_button_text(label, exact=True, scope_selector='nav[aria-label="Navigare principală"]'):
            if not self.click_button_text(label, exact=True):
                raise AssertionError(f"Nav button '{label}' not found")

    def ensure_tech_mode(self) -> None:
        self.eval_js("""
        (() => {
          const btn = Array.from(document.querySelectorAll('button[role="switch"]'))
            .find(b => (b.innerText || '').includes('Mod Tehnic'));
          if (btn && btn.getAttribute('aria-checked') !== 'true') btn.click();
          return true;
        })()
        """)
        self.wait(300)

    def unlock_local_admin_if_needed(self, password: str = "dev", via_form: bool = False) -> None:
        if via_form:
            has_form = self.eval_js("Boolean(document.querySelector('input[placeholder=\"Parolă Admin\"]'))")
            if has_form:
                self.set_input_value('input[placeholder="Parolă Admin"]', password)
                if not self.click_button_text("Deblochează", exact=False):
                    self.eval_js("document.querySelector('input[placeholder=\"Parolă Admin\"]').closest('form').requestSubmit()")
                self.wait(1200)
                return
        self.eval_js(f"localStorage.setItem('sh_admin_pass_v2', {json.dumps(password)}); sessionStorage.setItem('sh_admin_pass_v2', {json.dumps(password)}); true")
        self.reload(wait_ms=2200)

    def set_input_value(self, selector: str, value: str) -> None:
        sel_j = json.dumps(selector, ensure_ascii=False)
        val_j = json.dumps(value, ensure_ascii=False)
        js = f"""
        (() => {{
          const el = document.querySelector({sel_j});
          if (!el) return false;
          const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(el, {val_j});
          el.dispatchEvent(new Event('input', {{ bubbles: true }}));
          el.dispatchEvent(new Event('change', {{ bubbles: true }}));
          return true;
        }})()
        """
        if not self.eval_js(js):
            raise AssertionError(f"Input/select not found: {selector}")

    def clear_logs(self) -> None:
        self.run("console", "--clear", check=False)
        self.run("errors", "--clear", check=False)

    def console_errors(self, ignore_patterns: tuple[str, ...] = ()) -> list[str]:
        raw = self.run("console", check=False)
        errs = []
        for line in raw.splitlines():
            low = line.lower()
            if not any(tag in low for tag in ("[error]", "error:", "uncaught", "typeerror", "referenceerror")):
                continue
            if any(p.lower() in low for p in ignore_patterns):
                continue
            errs.append(line.strip())
        return errs

    def page_errors(self) -> list[str]:
        raw = self.run("errors", check=False)
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip() and "no errors" not in ln.lower()]
        return lines

    def screenshot(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.run("screenshot", str(path), check=False)

    def close(self) -> None:
        self.run("close", check=False, timeout=10.0)


# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------

def _http_get_json(url: str, timeout: float = 5.0) -> dict[str, Any]:
    r = requests.get(url, timeout=timeout)
    r.raise_for_status()
    return r.json()


def _http_post(url: str, params: dict[str, Any] | None = None, json_body: dict[str, Any] | None = None, timeout: float = 6.0) -> requests.Response:
    return requests.post(url, data=params, json=json_body, timeout=timeout)


def _fetch_board_snapshots(ip: str) -> dict[str, dict[str, Any]]:
    mapping = {
        "zones": "zones",
        "boilerStatus": "boiler/status",
        "diag": "diag/status",
        "ble": "ble/sensors",
        "schedule": "schedule",
        "ota": "ota/status",
        "gasReadings": "boiler/gas-readings",
        "events": "diag/events",
        "configSystem": "config/system",
        "bindkeys": "ble/bindkeys",
    }
    snaps: dict[str, dict[str, Any]] = {}
    for key, route in mapping.items():
        try:
            r = requests.get(f"http://{ip}/api/{route}", timeout=4.0)
            if r.status_code == 200:
                snaps[key] = r.json()
        except Exception:
            pass
    return snaps


# ---------------------------------------------------------------------------
# Ephemeral local sh-hub helper (for UI-08 & UI-09)
# ---------------------------------------------------------------------------

class HubHttpClient:
    def __init__(self, base_url: str):
        self.base_url = base_url
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))

    def request(self, method: str, path: str, body: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> tuple[int, dict[str, Any]]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        hdrs = {"Content-Type": "application/json"} if body is not None else {}
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(self.base_url + path, data=data, method=method, headers=hdrs)
        try:
            with self.opener.open(req, timeout=6) as resp:
                raw = resp.read()
                return resp.status, json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as e:
            raw = e.read()
            return e.code, json.loads(raw.decode("utf-8")) if raw else {}


class EphemeralHub:
    """In-process sh-hub serving real .pio/build/index.html.gz with two virtual boards."""

    def __init__(self, snap1: dict[str, Any], snap2: dict[str, Any]):
        if not INDEX_GZ_PATH.exists():
            raise RuntimeError(f"Missing {INDEX_GZ_PATH} — build/pack webapp first")
        sys.path.insert(0, str(HUB_DIR))
        import server as hub_server  # type: ignore
        import crypto_v1  # type: ignore

        self.hub_server = hub_server
        self.crypto_v1 = crypto_v1
        self.tmp = tempfile.TemporaryDirectory(prefix="sh_ui_hub_")
        self.data_dir = Path(self.tmp.name)
        (self.data_dir / "ota").mkdir(parents=True, exist_ok=True)
        shutil.copy2(INDEX_GZ_PATH, self.data_dir / "ota" / "index.html.gz")

        self.srv = hub_server.make_server("127.0.0.1", 0, self.data_dir, admin_token="ui-test-tok")
        self.port = self.srv.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

        self.email = "qa@local.test"
        self.password = "TestPass123!"
        owner = HubHttpClient(self.base_url)
        st, _ = owner.request("POST", "/api/auth/register", {"email": self.email, "password": self.password, "name": "QA"})
        if st not in (200, 201):
            raise RuntimeError(f"Failed to register ephemeral QA user: HTTP {st}")

        self.b1 = self._pair(owner, "AA:BB:CC:00:00:01", "Placa 1 Acasa", "1.12.22.03", "192.168.1.20")
        self.b2 = self._pair(owner, "AA:BB:CC:00:00:02", "Placa 2 Tata", "1.12.22.03", "192.168.1.27")
        self.snaps = {self.b1["id"]: json.loads(json.dumps(snap1)), self.b2["id"]: json.loads(json.dumps(snap2))}
        self.seq = {self.b1["id"]: 1, self.b2["id"]: 1}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._worker: threading.Thread | None = None
        self.executed_cmds: list[dict[str, Any]] = []

        # Push initial encrypted heartbeats so both boards are immediately online
        self.send_heartbeat(self.b1, include_all=True)
        self.send_heartbeat(self.b2, include_all=True)

    def _pair(self, owner: HubHttpClient, mac: str, name: str, fw: str, ip: str) -> dict[str, str]:
        esp = HubHttpClient(self.base_url)
        st, start = esp.request("POST", "/api/device/pair/start", {"mac": mac, "name": name, "fwVersion": fw, "lanIp": ip})
        assert st == 200, f"pair/start failed: {st}"
        st, claim = owner.request("POST", "/api/devices/claim", {"code": start["code"], "name": name})
        assert st == 200, f"devices/claim failed: {st}"
        st, poll = esp.request("POST", "/api/device/pair/poll", {"code": start["code"], "claimSecret": start["claimSecret"]})
        assert st == 200, f"pair/poll failed: {st}"
        return {"id": claim["device"]["id"], "token": poll["deviceToken"], "name": name, "fw": fw, "ip": ip}

    def _encrypt_hb(self, dev: dict[str, str], seq: int, payload: dict[str, Any]) -> bytes:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        hb_key_hex = self.crypto_v1.derive_hb_key_hex(dev["token"])
        nonce = os.urandom(12)
        aad = f"hb:{dev['id']}:{seq}".encode("utf-8")
        ct = AESGCM(bytes.fromhex(hb_key_hex)).encrypt(nonce, json.dumps(payload).encode("utf-8"), aad)
        return nonce + ct

    def send_heartbeat(self, dev: dict[str, str], include_all: bool = True) -> list[dict[str, Any]]:
        dev_id = dev["id"]
        with self._lock:
            seq = self.seq[dev_id]
            self.seq[dev_id] += 1
            snap = json.loads(json.dumps(self.snaps[dev_id]))
        payload: dict[str, Any] = {"fwVersion": dev["fw"], "lanIp": dev["ip"]}
        if include_all:
            payload.update(snap)
        wire = self._encrypt_hb(dev, seq, payload)
        req = urllib.request.Request(
            f"{self.base_url}/api/device/heartbeat",
            data=wire,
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
            raw = resp.read()
            if resp.headers.get("X-SH-Enc") == "aes256gcm-v1":
                hb_key_hex = self.crypto_v1.derive_hb_key_hex(dev["token"])
                body = self.crypto_v1.decrypt_heartbeat_response(hb_key_hex, dev_id, seq, raw)
            else:
                body = json.loads(raw.decode("utf-8"))
        return body.get("commands") or []

    def send_ack(self, dev: dict[str, str], cmd_id: str, http_status: int, resp_obj: dict[str, Any]) -> None:
        dev_id = dev["id"]
        with self._lock:
            seq = self.seq[dev_id]
            self.seq[dev_id] += 1
        hb_key_hex = self.crypto_v1.derive_hb_key_hex(dev["token"])
        # Match hub cmd-ack schema (results list + optional snapshot)
        payload: dict[str, Any] = {
            "results": [
                {
                    "id": cmd_id,
                    "status": http_status,
                    "contentType": "application/json",
                    "body": json.dumps(resp_obj, ensure_ascii=False),
                }
            ],
        }
        with self._lock:
            payload["snapshot"] = json.loads(json.dumps(self.snaps[dev_id]))
        wire = self.crypto_v1.encrypt_cmd_ack(hb_key_hex, dev_id, seq, payload)
        req = urllib.request.Request(
            f"{self.base_url}/api/device/cmd-ack",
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
            resp.read()

    def _exec_cmd_on_b2(self, cmd: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        path = str(cmd.get("path") or "").lstrip("/")
        if path.startswith("api/"):
            path = path[4:]
        raw_body = cmd.get("body") or ""
        params: dict[str, str] = {}
        if isinstance(raw_body, dict):
            params = {str(k): str(v) for k, v in raw_body.items()}
        elif isinstance(raw_body, str) and raw_body:
            if raw_body.strip().startswith("{"):
                try:
                    params = {str(k): str(v) for k, v in json.loads(raw_body).items()}
                except Exception:
                    pass
            else:
                from urllib.parse import parse_qs
                params = {k: v[0] for k, v in parse_qs(raw_body).items() if v}

        with self._lock:
            snap = self.snaps[self.b2["id"]]
            bs = snap.setdefault("boilerStatus", {})
            zs = snap.setdefault("zones", {}).setdefault("zones", [])
            sc = snap.setdefault("schedule", {})
            self.executed_cmds.append({"path": path, "params": params})

            if path == "mode":
                mode = params.get("mode", "auto").lower()
                is_auto = mode == "auto"
                bs["autoMode"] = is_auto
                snap.setdefault("zones", {})["autoMode"] = is_auto
                if is_auto:
                    for z in zs:
                        z["relayEngaged"] = False
                        z["valveOpen"] = False
                        z["state"] = "IDLE"
                return 200, {"status": "ok", "autoMode": is_auto}

            if path == "zones/relay-test":
                if bs.get("autoMode", True):
                    return 409, {"status": "error", "error": "manual_mode_required"}
                zid = int(params.get("id") or params.get("zone") or "1")
                raw_state = str(params.get("state") or params.get("on") or "off").lower()
                on = raw_state in ("1", "true", "on")
                for z in zs:
                    if int(z.get("id", -1)) == zid:
                        z["relayEngaged"] = on
                        z["valveOpen"] = on
                        z["state"] = "HEATING" if on else "IDLE"
                        return 200, {"status": "ok", "zone": zid, "relayEngaged": on, "heldOpen": False, "autoOffSec": 600 if on else 0}
                return 404, {"status": "error", "error": "zone_not_found"}

            if path == "schedule/mode":
                mode = params.get("mode", "constant")
                sc["scheduleMode"] = mode
                return 200, {"status": "ok", "scheduleMode": mode}

            if path == "schedule/constant":
                sc["scheduleMode"] = "constant"
                return 200, {"status": "ok", "scheduleMode": "constant"}

            return 200, {"status": "ok"}

    def start_b2_worker(self) -> None:
        if self._worker:
            return

        def loop() -> None:
            while not self._stop.is_set():
                try:
                    cmds = self.send_heartbeat(self.b2, include_all=True)
                    for cmd in cmds:
                        cid = str(cmd.get("id") or "")
                        code, resp_obj = self._exec_cmd_on_b2(cmd)
                        self.send_ack(self.b2, cid, code, resp_obj)
                        # Push fresh state right after mutating command
                        self.send_heartbeat(self.b2, include_all=True)
                except Exception:
                    pass
                self._stop.wait(0.4)

        self._worker = threading.Thread(target=loop, daemon=True)
        self._worker.start()

    def close(self) -> None:
        self._stop.set()
        if self._worker:
            self._worker.join(timeout=2.0)
        try:
            self.srv.shutdown()
            self.srv.server_close()
            self.srv.hub_db.close()
        except Exception:
            pass
        try:
            self.tmp.cleanup()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Hardware UART / Telnet live stream (for UI-10 latency measurement)
# ---------------------------------------------------------------------------

GPIO_LINE_RE = re.compile(
    r"\[GPIO\]\s+pin=(\d+)\s+zone=(\d+)\s+level=(\d+)\s+on=(\d+)\s+reason=(\d+)\s+ms=(\d+)"
)


class HardwareLogStream:
    """Reads live [GPIO] transitions over USB-UART (pyserial) or Wi-Fi Telnet (:23)."""

    def __init__(self, uart_port: str = "", baud: int = 115200, telnet_target: str = ""):
        self.uart_port = uart_port.strip()
        self.baud = baud
        self.telnet_target = telnet_target.strip()
        self.transport = "uart" if self.uart_port else "telnet"
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._events: list[tuple[float, dict[str, int]]] = []
        self._sock: socket.socket | None = None
        self._ser: Any = None
        self._thread: threading.Thread | None = None

    def open(self) -> None:
        if self.uart_port:
            import serial  # type: ignore

            self._ser = serial.Serial(self.uart_port, self.baud, timeout=0.05)
            try:
                self._ser.reset_input_buffer()
            except Exception:
                pass
        else:
            host, port_s = (
                self.telnet_target.rsplit(":", 1) if ":" in self.telnet_target else (self.telnet_target, "23")
            )
            sock = socket.create_connection((host.strip(), int(port_s)), timeout=5.0)
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            sock.settimeout(0.1)
            self._sock = sock

        self._thread = threading.Thread(target=self._reader_loop, daemon=True)
        self._thread.start()
        # Drain initial banner / stale UART bytes
        time.sleep(0.25)

    def _read_chunk(self) -> bytes:
        if self._ser is not None:
            return bytes(self._ser.read(1024) or b"")
        if self._sock is not None:
            try:
                return self._sock.recv(1024)
            except socket.timeout:
                return b""
        return b""

    def _reader_loop(self) -> None:
        buf = ""
        while not self._stop.is_set():
            try:
                chunk = self._read_chunk()
            except Exception:
                if self._stop.is_set():
                    break
                time.sleep(0.05)
                continue
            if not chunk:
                continue
            now = time.perf_counter()
            buf += chunk.decode("utf-8", errors="replace")
            while "\n" in buf:
                line, buf = buf.split("\n", 1)
                m = GPIO_LINE_RE.search(line)
                if m:
                    ev = {
                        "pin": int(m.group(1)),
                        "zone": int(m.group(2)),
                        "level": int(m.group(3)),
                        "on": int(m.group(4)),
                        "reason": int(m.group(5)),
                        "ms": int(m.group(6)),
                    }
                    with self._lock:
                        self._events.append((now, ev))

    def wait_for_gpio(self, zone: int, on: int, since_t: float, timeout_s: float = 6.0) -> tuple[float, dict[str, int]]:
        deadline = time.perf_counter() + timeout_s
        while time.perf_counter() < deadline:
            with self._lock:
                for ts, ev in self._events:
                    if ts >= since_t and ev["zone"] == zone and ev["on"] == on:
                        return ts, ev
            time.sleep(0.005)
        with self._lock:
            seen = [(round(ts - since_t, 3), ev) for ts, ev in self._events[-8:]]
        raise AssertionError(
            f"Timed out waiting for [GPIO] zone={zone} on={on} over {self.transport} ({timeout_s:.1f}s); recent={seen}"
        )

    def close(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)
        if self._ser is not None:
            try:
                self._ser.close()
            except Exception:
                pass
            self._ser = None
        if self._sock is not None:
            try:
                self._sock.close()
            except Exception:
                pass
            self._sock = None


# ---------------------------------------------------------------------------
# Test runner
# ---------------------------------------------------------------------------

@dataclass
class TestCaseResult:
    test_id: str
    name: str
    status: str
    duration_s: float
    detail: str = ""


class UiTestRunner:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.browser = AgentBrowser(SESSION_NAME)
        self.results: list[TestCaseResult] = []
        self.only = {s.strip().lower() for s in args.only.split(",") if s.strip()} if args.only else set()
        self.shot_dir = Path(args.screenshot_dir) if args.screenshot_dir else None

    def _enabled(self, group: str) -> bool:
        return not self.only or group in self.only

    def run_case(self, group: str, test_id: str, name: str, fn: Callable[[], str]) -> None:
        if not self._enabled(group):
            return
        t0 = time.time()
        try:
            detail = fn() or ""
            dt = time.time() - t0
            self.results.append(TestCaseResult(test_id, name, "PASS", dt, detail))
            print(f"[PASS] {test_id} {name} ({dt:.1f}s){' — ' + detail if detail else ''}")
        except Exception as exc:
            dt = time.time() - t0
            msg = str(exc).replace("\n", " ")[:220]
            self.results.append(TestCaseResult(test_id, name, "FAIL", dt, msg))
            print(f"[FAIL] {test_id} {name} ({dt:.1f}s) — {msg}")
            if self.shot_dir:
                self.browser.screenshot(self.shot_dir / f"{test_id.lower()}.png")

    # ---------------- UI-01..UI-03: Board 1 (READ-ONLY) ----------------

    def test_ui01_board1_panou(self) -> str:
        b = self.browser
        b.set_viewport(1280, 800)
        b.open(f"http://{self.args.board1}/", wait_ms=2000)
        b.wait_for(
            lambda: all(z in b.body_text() for z in ("Living", "Kids", "Adults")),
            timeout_s=15.0,
            desc="Board 1 Panou zones loaded",
        )
        b.clear_logs()
        b.wait(800)
        txt = b.body_text()
        # Check real numeric temps exist (not all --.-°)
        temps = re.findall(r"\b([12]\d\.\d)°", txt)
        assert len(temps) >= 3, f"Expected >=3 real zone temps on Board 1, saw {temps[:5]}"
        errs = b.page_errors()
        assert not errs, f"Page errors on Board 1: {errs[:3]}"
        cerrs = b.console_errors(ignore_patterns=("favicon",))
        assert not cerrs, f"Console errors on Board 1: {cerrs[:3]}"
        return f"3 zones visible, temps={temps[:3]}"

    def test_ui02_board1_mi3mini_bindkeys(self) -> str:
        b = self.browser
        live_ble = _http_get_json(f"http://{self.args.board1}/api/ble/sensors").get("sensors", [])
        live_mi_count = sum(
            1
            for s in live_ble
            if s.get("protocol") == "mibeacon" and s.get("valid") and float(s.get("temp") or 0) > 5.0
        )
        b.unlock_local_admin_if_needed("dev", via_form=False)
        b.wait_for(lambda: "Living" in b.body_text(), timeout_s=15.0, desc="Board 1 loaded after unlock")
        b.click_nav("Setări")
        b.wait(800)
        b.ensure_tech_mode()
        assert b.click_button_text("Senzori BLE & Relee", exact=False), "BLE tab button missing"
        b.wait_for(
            lambda: "Chei MiBeacon" in b.body_text() and "BLE-" in b.body_text(),
            timeout_s=10.0,
            desc="BLE sensors table & Chei MiBeacon button",
        )
        assert b.click_button_text("Chei MiBeacon", exact=False), "Chei MiBeacon toggle button missing"
        b.wait_for(
            lambda: "4/12 salvate în NVS" in b.body_text(),
            timeout_s=8.0,
            desc="Bindkeys NVS panel counter 4/12",
        )
        txt = b.body_text()
        # Check sensor table rows (desktop) or cards (mobile) badged as 3 Mini have real decoded temps (>5.0°C)
        card_check = b.eval_js("""
        (() => {
          const rows = Array.from(document.querySelectorAll('tbody tr, div, li, article')).filter(el => {
            const t = el.innerText || '';
            return /3 Mini/.test(t) && /BLE-[0-9A-Fa-f]{4}|Mi3Mini-[0-9A-Fa-f]{4}/.test(t) && t.length < 300 && /°C/.test(t);
          });
          return rows.map(c => {
            const m = (c.innerText || '').match(/(\\d+\\.\\d+)°C/);
            const name = ((c.innerText || '').match(/(?:BLE|Mi3Mini)-[0-9A-Fa-f]{4}/) || ['?'])[0];
            return { name, temp: m ? parseFloat(m[1]) : null };
          });
        })()
        """) or []
        by_name: dict[str, float] = {}
        for item in card_check:
            nm, tp = item.get("name"), item.get("temp")
            if nm and isinstance(tp, (int, float)):
                by_name[nm] = float(tp)
        bad = {k: v for k, v in by_name.items() if v <= 5.0}
        assert not bad, f"Mi3Mini invalid/clamped temps (<=5.0°C): {bad}"
        if live_mi_count >= 1:
            assert len(by_name) >= 1, f"Live API has {live_mi_count} valid Mi3Mini sensors but UI rendered none!"
        assert not b.page_errors(), f"Page errors: {b.page_errors()[:2]}"
        if by_name:
            return f"{len(by_name)} Mi3Mini valid (>5°C), bindkeys 4/12"
        return f"bindkeys 4/12 OK (0/{len(live_ble)} Mi3Mini in passive cache at snapshot time)"

    def test_ui03_board1_mobile_layout(self) -> str:
        b = self.browser
        b.set_viewport(390, 844)
        try:
            b.click_nav("Panou")
            b.wait(900)
            ov_panou = b.eval_js("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
            assert ov_panou["sw"] <= ov_panou["iw"] + 2, f"Panou horizontal overflow: {ov_panou}"
            nav_txt = b.eval_js("document.querySelector('nav[aria-label=\"Navigare principală\"]')?.innerText || ''")
            for tab in ("Panou", "Program", "Setări"):
                assert tab in str(nav_txt), f"Bottom nav missing '{tab}' on mobile"
            b.click_nav("Setări")
            b.wait(700)
            ov_admin = b.eval_js("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
            assert ov_admin["sw"] <= ov_admin["iw"] + 2, f"Setări horizontal overflow: {ov_admin}"
            return f"panou {ov_panou['sw']}/{ov_panou['iw']}px, setări {ov_admin['sw']}/{ov_admin['iw']}px"
        finally:
            b.set_viewport(1280, 800)

    # ---------------- UI-04..UI-06: Board 2 (RESTORED) ----------------

    def test_ui04_board2_zero_fake_data(self) -> str:
        ip = self.args.board2
        zones_api = _http_get_json(f"http://{ip}/api/zones").get("zones", [])
        algo_api = _http_get_json(f"http://{ip}/api/algo-history?zone=1")
        real_cycles = int(algo_api.get("cycles") or 0)
        real_samples = int(algo_api.get("heatUpSamples") or 0)
        sensorless_names = [z["name"] for z in zones_api if not z.get("sensorValid")]

        b = self.browser
        b.set_viewport(1280, 800)
        b.eval_js("localStorage.removeItem('sh_admin_pass_v2'); sessionStorage.removeItem('sh_admin_pass_v2'); true")
        b.open(f"http://{ip}/", wait_ms=2800)
        b.clear_logs()

        # Check sensorless cards on Panou do not leak fake demo RH (58/61/62% RH)
        for zname in sensorless_names:
            card_txt = b.eval_js(f"""
            (() => {{
              const sec = Array.from(document.querySelectorAll('section, article, div[role="region"]'))
                .find(el => (el.getAttribute('aria-label') || '') === 'Zonă ' + {json.dumps(zname, ensure_ascii=False)});
              return sec ? sec.innerText : '';
            }})()
            """) or ""
            for fake_rh in ("58% RH", "61% RH", "62% RH"):
                assert fake_rh not in card_txt, f"Fake demo RH '{fake_rh}' leaked on sensorless {zname}"

        # Exercise actual Parolă Admin form once on Board 2 (dev-open accepts any non-empty pass)
        b.click_nav("Setări")
        b.wait(600)
        b.unlock_local_admin_if_needed("dev", via_form=True)
        b.wait(900)
        b.ensure_tech_mode()
        assert b.click_button_text("Algoritmi & Calibrare", exact=False), "Algo tab button missing"
        b.wait(1500)
        txt = b.body_text()
        if real_cycles == 0:
            assert "18 cicluri" not in txt, "Demo '18 cicluri' leaked on Board 2 Algo view"
            assert "0 cicluri" in txt, "Expected '0 cicluri' on Board 2 Algo view"
        if real_samples == 0:
            assert "10 probe" not in txt, "Demo '10 probe' leaked on Board 2 Algo view"
            assert "0 probe" in txt, "Expected '0 probe' on Board 2 Algo view"
        assert "0.55 °C/h" not in txt and "0.55°C/h" not in txt, "Demo '0.55 °C/h' leaked on Board 2"
        assert "0 citiri" in txt, "Expected '0 citiri' gas readings on Board 2"
        return f"sensorless={sensorless_names}, cycles={real_cycles}, samples={real_samples}, 0 citiri"

    def test_ui05_board2_manual_relay_test(self) -> str:
        ip = self.args.board2
        initial_auto = bool(_http_get_json(f"http://{ip}/api/status").get("autoMode", True))
        if not initial_auto:
            _http_post(f"http://{ip}/api/mode", params={"mode": "auto"})
            time.sleep(0.5)

        b = self.browser
        try:
            b.click_nav("Setări")
            b.wait(600)
            b.ensure_tech_mode()
            assert b.click_button_text("Senzori BLE & Relee", exact=False), "BLE & Relee tab missing"
            b.wait_for(lambda: "Mod operare controler" in b.body_text(), timeout_s=8.0, desc="Relay matrix")

            # Click Zonă 1 relay while in AUTO -> must reject cleanly (NOT old CLI message)
            z1_click_auto = self._click_relay_row_btn("Zonă 1")
            assert z1_click_auto, "Zonă 1 relay button not found"
            b.wait(1000)
            txt_auto = b.body_text()
            assert "doar prin consola CLI" not in txt_auto, "Old CLI-only relay message still shown!"
            assert self._relay_row_label("Zonă 1") == "ÎNCHIS", "Zonă 1 opened while in AUTO mode!"

            # Switch to MANUAL
            assert b.click_button_text("MANUAL", exact=True), "MANUAL button not found"
            b.wait_for(
                lambda: not bool(_http_get_json(f"http://{ip}/api/status").get("autoMode", True)),
                timeout_s=6.0,
                desc="Board 2 switched to MANUAL",
            )
            b.wait(1200)

            # Toggle Zonă 1 ON -> DESCHIS
            assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 relay button not found in MANUAL"
            b.wait_for(lambda: self._relay_row_label("Zonă 1") == "DESCHIS", timeout_s=6.0, desc="Zonă 1 -> DESCHIS")
            assert "HTTP 504" not in b.body_text(), "HTTP 504 appeared during relay ON"

            # Toggle Zonă 1 OFF -> ÎNCHIS
            assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 relay button not found for OFF"
            b.wait_for(lambda: self._relay_row_label("Zonă 1") == "ÎNCHIS", timeout_s=6.0, desc="Zonă 1 -> ÎNCHIS")

            # Switch back to AUTO
            assert b.click_button_text("AUTO", exact=True), "AUTO button not found"
            b.wait_for(
                lambda: bool(_http_get_json(f"http://{ip}/api/status").get("autoMode", False)),
                timeout_s=6.0,
                desc="Board 2 restored to AUTO",
            )
            return "AUTO rejected cleanly, MANUAL ON->DESCHIS->OFF->ÎNCHIS, AUTO restored"
        finally:
            try:
                _http_post(f"http://{ip}/api/mode", params={"mode": "auto"})
            except Exception:
                pass

    def _relay_row_label(self, zone_name: str) -> str:
        js = f"""
        (() => {{
          const z = {json.dumps(zone_name, ensure_ascii=False)};
          const rows = Array.from(document.querySelectorAll('div')).filter(d => {{
            const t = d.innerText || '';
            return t.includes(z) && (t.includes('GPIO') || t.includes('TPI')) && d.querySelector('button') && t.length < 180;
          }});
          const row = rows.sort((a, b) => a.innerText.length - b.innerText.length)[0];
          if (!row) return '';
          const btn = Array.from(row.querySelectorAll('button')).find(b => /DESCHIS|ÎNCHIS/.test(b.innerText));
          return btn ? btn.innerText.replace(/\\s+/g, ' ').trim() : '';
        }})()
        """
        return str(self.browser.eval_js(js) or "")

    def _click_relay_row_btn(self, zone_name: str) -> bool:
        js = f"""
        (() => {{
          const z = {json.dumps(zone_name, ensure_ascii=False)};
          const rows = Array.from(document.querySelectorAll('div')).filter(d => {{
            const t = d.innerText || '';
            return t.includes(z) && (t.includes('GPIO') || t.includes('TPI')) && d.querySelector('button') && t.length < 180;
          }});
          const row = rows.sort((a, b) => a.innerText.length - b.innerText.length)[0];
          if (!row) return false;
          const btn = Array.from(row.querySelectorAll('button')).find(b => /DESCHIS|ÎNCHIS/.test(b.innerText));
          if (!btn) return false;
          btn.scrollIntoView({{ block: 'center' }});
          btn.click();
          return true;
        }})()
        """
        return bool(self.browser.eval_js(js))

    def test_ui06_board2_schedule_24_7(self) -> str:
        ip = self.args.board2
        initial_mode = str(_http_get_json(f"http://{ip}/api/schedule").get("scheduleMode") or "constant")
        b = self.browser
        try:
            b.click_nav("Program")
            b.wait(1000)
            if initial_mode == "constant":
                assert b.click_button_text("Zilnic", exact=True), "Daily mode button not found"
                b.wait_for(
                    lambda: _http_get_json(f"http://{ip}/api/schedule").get("scheduleMode") in ("unified", "daily"),
                    timeout_s=6.0,
                    desc="switched away from constant",
                )
                b.wait(1000)

            # Single click on Constant 24/7
            assert b.click_button_text("Constant 24/7", exact=False), "Constant 24/7 button not found"
            b.wait_for(
                lambda: _http_get_json(f"http://{ip}/api/schedule").get("scheduleMode") == "constant",
                timeout_s=6.0,
                desc="backend scheduleMode == constant",
            )
            # Wait across an auto-poll cycle (7s) and verify UI + backend did not revert
            b.wait(7000)
            after_mode = _http_get_json(f"http://{ip}/api/schedule").get("scheduleMode")
            assert after_mode == "constant", f"scheduleMode reverted to '{after_mode}' after 7s!"
            # Check semantic aria-checked on radio button
            active_ok = b.eval_js("""
            (() => {
              const btn = Array.from(document.querySelectorAll('button[role="radio"], button')).find(x => (x.innerText || '').includes('Constant 24/7'));
              if (!btn) return false;
              return btn.getAttribute('aria-checked') === 'true' || btn.getAttribute('aria-pressed') === 'true';
            })()
            """)
            assert active_ok, "Constant 24/7 button does not appear visually active after 7s"

            # Lot 2: Away section 1.2 defaults to 1 global stepper + optional per-room checkbox
            away_check = b.eval_js("""
            (() => {
              const sec = document.querySelector('section[aria-label="Temperaturi mod Plecat"]');
              if (!sec) return { ok: false, reason: 'missing section 1.2' };
              const hasGlobal = sec.innerText.includes('Temperatură generală');
              const cb = Array.from(sec.querySelectorAll('input[type="checkbox"]')).find(x => (x.parentElement?.innerText || '').includes('Personalizează pe fiecare cameră'));
              if (!cb) return { ok: false, reason: 'missing per-room checkbox' };
              return { ok: true, hasGlobal, checked: cb.checked };
            })()
            """)
            assert away_check and away_check.get("ok"), f"Away 1.2 check failed: {away_check}"
            if not away_check.get("checked"):
                assert away_check.get("hasGlobal"), "Away 1.2 should show global temp stepper when unchecked"
                # Toggle checkbox ON -> verify per-zone input appears, then OFF -> global returns
                b.eval_js("""
                (() => {
                  const sec = document.querySelector('section[aria-label="Temperaturi mod Plecat"]');
                  const cb = sec.querySelector('input[type="checkbox"]');
                  cb.click();
                })()
                """)
                b.wait(300)
                toggled_on = b.eval_js("Boolean(document.querySelector('section[aria-label=\"Temperaturi mod Plecat\"] input[aria-label*=\"Zonă 1\"]'))")
                assert toggled_on, "Checking per-room Away did not reveal Zonă 1 stepper"
                b.eval_js("""
                (() => {
                  const sec = document.querySelector('section[aria-label="Temperaturi mod Plecat"]');
                  const cb = sec.querySelector('input[type="checkbox"]');
                  cb.click();
                })()
                """)
                b.wait(300)
                toggled_off = b.eval_js("document.querySelector('section[aria-label=\"Temperaturi mod Plecat\"]').innerText.includes('Temperatură generală')")
                assert toggled_off, "Unchecking per-room Away did not restore global stepper"

            return f"initial={initial_mode}, single-click -> constant persisted 7s, Away 1.2 global+toggle OK"
        finally:
            try:
                _http_post(f"http://{ip}/api/schedule/mode", params={"mode": initial_mode})
            except Exception:
                pass

    # ---------------- UI-07: Live Cloud Auth Gate ----------------

    def test_ui07_cloud_live_auth_gate(self) -> str:
        b = self.browser
        b.set_viewport(1280, 800)
        b.open(self.args.cloud_url.rstrip("/") + "/", wait_ms=3000)
        b.clear_logs()
        b.wait(800)
        txt = b.body_text()
        assert "smartheating cloud" in txt.lower(), f"Cloud auth screen title missing (got: {txt[:80]!r})"
        assert "autentificare" in txt.lower(), "Login button/tab missing on Cloud live"
        assert not b.page_errors(), f"Page errors on Cloud live: {b.page_errors()[:3]}"
        cerrs = b.console_errors(ignore_patterns=("401", "api/auth/me", "favicon"))
        assert not cerrs, f"Unexpected console errors on Cloud live: {cerrs[:3]}"

        # Mobile overflow check
        b.set_viewport(390, 844)
        try:
            b.wait(500)
            ov = b.eval_js("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
            assert ov["sw"] <= ov["iw"] + 2, f"Cloud auth mobile overflow: {ov}"
        finally:
            b.set_viewport(1280, 800)

        email = os.environ.get("SH_CLOUD_EMAIL", "").strip()
        pw = os.environ.get("SH_CLOUD_PASS", "").strip()
        if email and pw:
            b.set_input_value('input[type="email"]', email)
            b.set_input_value('input[type="password"]', pw)
            assert b.click_button_text("Autentificare", exact=True), "Submit button missing"
            b.wait_for(lambda: "Panou" in b.body_text(), timeout_s=12.0, desc="Cloud live login")
            return f"auth gate OK, mobile {ov['sw']}/{ov['iw']}px, logged in"
        return f"auth gate OK, mobile {ov['sw']}/{ov['iw']}px (login skipped: no SH_CLOUD_EMAIL/PASS)"

    # ---------------- UI-08 & UI-09: Ephemeral Hub E2E ----------------

    def _run_cloud_e2e(self) -> None:
        if not self._enabled("cloud-e2e"):
            return
        print("... Fetching real snapshots from Board 1 & Board 2 for ephemeral Cloud Hub E2E")
        snap1 = _fetch_board_snapshots(self.args.board1)
        snap2 = _fetch_board_snapshots(self.args.board2)
        hub = EphemeralHub(snap1, snap2)
        try:
            self.run_case("cloud-e2e", "UI-08", "Cloud E2E 2-board switch & zero bleed", lambda: self._case_ui08(hub))
            self.run_case("cloud-e2e", "UI-09", "Cloud E2E cmd-v1 relay test & 24/7", lambda: self._case_ui09(hub))
        finally:
            hub.close()

    def _case_ui08(self, hub: EphemeralHub) -> str:
        b = self.browser
        b.set_viewport(1280, 800)
        b.open(hub.base_url + "/", wait_ms=2500)
        b.clear_logs()

        # Login through real CloudAuthScreen
        b.set_input_value('input[type="email"]', hub.email)
        b.set_input_value('input[type="password"]', hub.password)
        b.eval_js("document.querySelector('form').requestSubmit()")
        b.wait_for(
            lambda: bool(b.eval_js("Boolean(document.querySelector('select[aria-label=\"Selectează locuința\"]'))")),
            timeout_s=10.0,
            desc="CloudTopBar device selector",
        )

        # Select Board 1 (Placa 1 Acasa)
        b.set_input_value('select[aria-label="Selectează locuința"]', hub.b1["id"])
        b.wait_for(lambda: "Living" in b.body_text() and "Adults" in b.body_text(), timeout_s=8.0, desc="Placa 1 Panou")
        b.click_nav("Setări")
        b.wait(700)
        b.ensure_tech_mode()
        assert b.click_button_text("Senzori BLE & Relee", exact=False), "BLE tab missing in Cloud E2E"
        b.wait_for(lambda: "Chei MiBeacon" in b.body_text() and "BLE-" in b.body_text(), timeout_s=8.0, desc="Placa 1 BLE/bindkeys")
        assert b.click_button_text("Chei MiBeacon", exact=False), "Chei MiBeacon toggle missing in Cloud E2E"
        b.wait_for(lambda: "4/12 salvate în NVS" in b.body_text(), timeout_s=8.0, desc="Placa 1 4/12 bindkeys panel")

        # Switch to Board 2 (Placa 2 Tata)
        b2_bk_count = int(_http_get_json(f"http://{self.args.board2}/api/ble/bindkeys").get("count", 0))
        b.set_input_value('select[aria-label="Selectează locuința"]', hub.b2["id"])
        b.wait_for(lambda: f"{b2_bk_count}/12 salvate în NVS" in b.body_text(), timeout_s=8.0, desc=f"Placa 2 {b2_bk_count}/12 bindkeys")
        # Inline BLE sensor -> zone select check (if any sensor is listed)
        ble_select_ok = b.eval_js("""
        (() => {
          const rows = document.querySelectorAll('tbody tr');
          if (rows.length === 0) return true;
          return document.querySelectorAll('select[aria-label^="Asociază senzor "]').length > 0;
        })()
        """)
        assert ble_select_ok, "BLE sensor rows missing inline zone assignment <select>"

        # Lot 2: Unified Scanează BLE button inside Zone & Parametri tab
        assert b.click_button_text("Zone & Parametri", exact=False), "Zone & Parametri tab missing"
        b.wait(400)
        has_scan_in_zones = b.eval_js("""
        Array.from(document.querySelectorAll('button')).some(x => (x.innerText || '').includes('Scanează BLE'))
        """)
        assert has_scan_in_zones, "Zone & Parametri tab missing 'Scanează BLE' button"

        # Check Board 2 Algoritmi & Calibrare empty (no demo bleed)
        assert b.click_button_text("Algoritmi & Calibrare", exact=False), "Algo tab missing"
        b.wait(1200)
        algo_txt = b.body_text()
        assert "18 cicluri" not in algo_txt, "Demo '18 cicluri' leaked into Cloud Board 2"
        assert "0.55 °C/h" not in algo_txt and "0.55°C/h" not in algo_txt, "Demo '0.55 °C/h' leaked into Cloud Board 2"
        assert "Living" not in algo_txt and "Adults" not in algo_txt, "Board 1 zone names leaked into Board 2 Algo"

        # Check Board 2 Panou has Zonă 1..3 and no Living/Kids/Adults
        b.click_nav("Panou")
        b.wait_for(lambda: "Zonă 1" in b.body_text() and "Living" not in b.body_text(), timeout_s=8.0, desc="Placa 2 Panou")

        # Lot 2: Mobile Cloud header stays 1 compact row without green 3B-2 pill
        b.set_viewport(390, 844)
        try:
            b.wait(400)
            hdr = b.eval_js("""
            (() => {
              const bar = document.querySelector('[data-testid="cloud-header-bar"]');
              if (!bar) return { ok: false, reason: 'missing cloud-header-bar' };
              const rect = bar.getBoundingClientRect();
              const txt = bar.innerText || '';
              return {
                ok: true,
                height: Math.round(rect.height),
                hasPill: txt.includes('3B-2 Control Live'),
                overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
                scrollW: document.documentElement.scrollWidth,
                innerW: window.innerWidth,
              };
            })()
            """)
            assert hdr and hdr.get("ok"), f"Mobile cloud header missing: {hdr}"
            assert not hdr.get("hasPill"), "Green '3B-2 Control Live' pill should be removed"
            assert hdr.get("height", 999) <= 60, f"Mobile cloud header wrapped to >1 row: height={hdr.get('height')}px"
            assert not hdr.get("overflow"), f"Mobile cloud overflow: {hdr.get('scrollW')}/{hdr.get('innerW')}px"
        finally:
            b.set_viewport(1280, 800)
            b.wait(250)

        # Switch back to Board 1
        b.set_input_value('select[aria-label="Selectează locuința"]', hub.b1["id"])
        b.wait_for(lambda: "Living" in b.body_text() and "Adults" in b.body_text(), timeout_s=8.0, desc="Switch back to Placa 1")
        return f"2-board switch + Lot 2 mobile header ({hdr.get('height')}px) OK: B1(4/12, Living) <-> B2({b2_bk_count}/12, Zonă 1..3)"

    def _case_ui09(self, hub: EphemeralHub) -> str:
        hub.start_b2_worker()
        b = self.browser
        b.set_input_value('select[aria-label="Selectează locuința"]', hub.b2["id"])
        b.wait_for(lambda: "Zonă 1" in b.body_text(), timeout_s=8.0, desc="Placa 2 selected for cmd-v1")

        # Manual Relay Test through encrypted Cloud cmd-v1 queue
        b.click_nav("Setări")
        b.wait(600)
        b.ensure_tech_mode()
        assert b.click_button_text("Senzori BLE & Relee", exact=False), "BLE & Relee tab missing"
        b.wait_for(lambda: "Mod operare controler" in b.body_text(), timeout_s=8.0, desc="Cloud relay matrix")

        assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 button missing in Cloud"
        b.wait(1500)
        assert "doar prin consola CLI" not in b.body_text(), "Old CLI message shown in Cloud!"
        assert self._relay_row_label("Zonă 1") == "ÎNCHIS", "Zonă 1 opened in AUTO mode via Cloud!"

        assert b.click_button_text("MANUAL", exact=True), "MANUAL button missing in Cloud"
        b.wait_for(
            lambda: any(c["path"] == "mode" and c["params"].get("mode") == "manual" for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 mode=manual acked",
        )
        b.wait(800)

        # Wait until MANUAL active in DOM (button enabled) before toggling Zonă 1
        b.wait_for(
            lambda: bool(b.eval_js("""
            (() => {
              const btns = Array.from(document.querySelectorAll('button')).filter(x => /DESCHIS|ÎNCHIS/.test(x.innerText || ''));
              return btns.length > 0 && btns.every(x => !x.disabled);
            })()
            """)),
            timeout_s=8.0,
            desc="Cloud relay buttons enabled in MANUAL",
        )
        assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 button missing in Cloud MANUAL"
        b.wait_for(
            lambda: any(c["path"] == "zones/relay-test" and str(c["params"].get("state", "")).lower() == "on" for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 relay-test ON acked",
        )
        b.wait_for(lambda: self._relay_row_label("Zonă 1") == "DESCHIS", timeout_s=8.0, desc="Cloud Zonă 1 -> DESCHIS")
        assert "HTTP 504" not in b.body_text(), "HTTP 504 toast during Cloud relay ON"

        assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 button missing for OFF"
        b.wait_for(
            lambda: any(c["path"] == "zones/relay-test" and str(c["params"].get("state", "")).lower() == "off" for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 relay-test OFF acked",
        )
        b.wait_for(lambda: self._relay_row_label("Zonă 1") == "ÎNCHIS", timeout_s=8.0, desc="Cloud Zonă 1 -> ÎNCHIS")
        b.wait(800)

        assert b.click_button_text("AUTO", exact=True), "AUTO button missing in Cloud"
        b.wait_for(
            lambda: any(c["path"] == "mode" and c["params"].get("mode") == "auto" for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 mode=auto acked",
        )

        # Schedule 24/7 single click through Cloud queue
        b.click_nav("Program")
        b.wait(900)
        assert b.click_button_text("Zilnic", exact=True), "Daily mode button missing in Cloud"
        b.wait_for(
            lambda: any(c["path"] == "schedule/mode" and c["params"].get("mode") in ("unified", "daily") for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 schedule/mode=unified acked",
        )
        b.wait(800)
        assert b.click_button_text("Constant 24/7", exact=False), "Constant 24/7 button missing in Cloud"
        b.wait_for(
            lambda: any(c["path"] == "schedule/mode" and c["params"].get("mode") == "constant" for c in hub.executed_cmds),
            timeout_s=8.0,
            desc="cmd-v1 schedule/mode=constant acked",
        )
        b.wait(5000)
        assert "HTTP 504" not in b.body_text(), "HTTP 504 toast during Cloud 24/7 switch"
        cur_sc = hub.snaps[hub.b2["id"]]["schedule"].get("scheduleMode")
        assert cur_sc == "constant", f"Cloud schedule reverted to {cur_sc}"
        return f"cmd-v1 ok ({len(hub.executed_cmds)} cmds, 0 HTTP 504)"

    # ---------------- UI-10: Live UART / Telnet GPIO Latency ----------------

    def test_ui10_live_gpio_latency(self) -> str:
        ip = self.args.board2
        telnet_target = self.args.telnet.strip() or f"{ip}:23"
        stream = HardwareLogStream(
            uart_port=self.args.uart,
            baud=self.args.baud,
            telnet_target=telnet_target,
        )
        b = self.browser
        try:
            stream.open()

            # Ensure Board 2 starts in AUTO, then switch to MANUAL for relay-test
            _http_post(f"http://{ip}/api/mode", params={"mode": "manual"})
            b.wait_for(
                lambda: not bool(_http_get_json(f"http://{ip}/api/status").get("autoMode", True)),
                timeout_s=6.0,
                desc="Board 2 entered MANUAL",
            )
            time.sleep(0.3)

            # Part A: Direct HTTP -> Physical GPIO baseline (pure Wi-Fi + ESP32 latency)
            t0_on = time.perf_counter()
            r_on = _http_post(f"http://{ip}/api/zones/relay-test", params={"id": 1, "state": "on"})
            t_http_on = time.perf_counter()
            assert r_on.status_code == 200, f"Direct relay-test ON failed: HTTP {r_on.status_code} {r_on.text}"
            t_gpio_on, ev_on = stream.wait_for_gpio(zone=1, on=1, since_t=t0_on, timeout_s=6.0)
            assert ev_on["pin"] == 32, f"Expected Zonă 1 pin=32, got {ev_on}"

            time.sleep(0.4)
            t0_off = time.perf_counter()
            r_off = _http_post(f"http://{ip}/api/zones/relay-test", params={"id": 1, "state": "off"})
            t_http_off = time.perf_counter()
            assert r_off.status_code == 200, f"Direct relay-test OFF failed: HTTP {r_off.status_code} {r_off.text}"
            t_gpio_off, ev_off = stream.wait_for_gpio(zone=1, on=0, since_t=t0_off, timeout_s=6.0)
            assert ev_off["pin"] == 32, f"Expected Zonă 1 pin=32, got {ev_off}"

            http_on_ms = (t_http_on - t0_on) * 1000.0
            http_gpio_on_ms = (t_gpio_on - t0_on) * 1000.0
            http_off_ms = (t_http_off - t0_off) * 1000.0
            http_gpio_off_ms = (t_gpio_off - t0_off) * 1000.0

            # Part B: Browser UI Click -> Physical GPIO -> DOM Updated (agent-browser)
            b.set_viewport(1280, 800)
            b.open(f"http://{ip}/", wait_ms=2000)
            b.unlock_local_admin_if_needed("dev", via_form=False)
            b.wait_for(lambda: "Zonă 1" in b.body_text(), timeout_s=12.0, desc="Board 2 UI loaded")
            b.click_nav("Setări")
            b.wait(600)
            b.ensure_tech_mode()
            assert b.click_button_text("Senzori BLE & Relee", exact=False), "BLE & Relee tab missing"
            b.wait_for(lambda: self._relay_row_label("Zonă 1") == "ÎNCHIS", timeout_s=8.0, desc="Zonă 1 row ÎNCHIS")
            b.wait_for(
                lambda: bool(b.eval_js("""
                (() => {
                  const btns = Array.from(document.querySelectorAll('button')).filter(x => /DESCHIS|ÎNCHIS/.test(x.innerText || ''));
                  return btns.length > 0 && btns.every(x => !x.disabled);
                })()
                """)),
                timeout_s=8.0,
                desc="Relay buttons enabled in MANUAL",
            )

            t_click_on = time.perf_counter()
            assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 button missing for UI ON"
            t_ui_gpio_on, ev_ui_on = stream.wait_for_gpio(zone=1, on=1, since_t=t_click_on, timeout_s=6.0)
            assert ev_ui_on["pin"] == 32, f"Expected Zonă 1 pin=32 on UI ON, got {ev_ui_on}"
            b.wait_for(lambda: self._relay_row_label("Zonă 1") == "DESCHIS", timeout_s=6.0, desc="UI Zonă 1 -> DESCHIS")
            t_ui_dom_on = time.perf_counter()

            time.sleep(0.4)
            t_click_off = time.perf_counter()
            assert self._click_relay_row_btn("Zonă 1"), "Zonă 1 button missing for UI OFF"
            t_ui_gpio_off, ev_ui_off = stream.wait_for_gpio(zone=1, on=0, since_t=t_click_off, timeout_s=6.0)
            assert ev_ui_off["pin"] == 32, f"Expected Zonă 1 pin=32 on UI OFF, got {ev_ui_off}"
            b.wait_for(lambda: self._relay_row_label("Zonă 1") == "ÎNCHIS", timeout_s=6.0, desc="UI Zonă 1 -> ÎNCHIS")
            t_ui_dom_off = time.perf_counter()

            # Restore AUTO via UI
            assert b.click_button_text("AUTO", exact=True), "AUTO button missing"
            b.wait_for(
                lambda: bool(_http_get_json(f"http://{ip}/api/status").get("autoMode", False)),
                timeout_s=6.0,
                desc="Board 2 restored to AUTO via UI",
            )

            ui_gpio_on_ms = (t_ui_gpio_on - t_click_on) * 1000.0
            ui_dom_on_ms = (t_ui_dom_on - t_click_on) * 1000.0
            ui_gpio_off_ms = (t_ui_gpio_off - t_click_off) * 1000.0
            ui_dom_off_ms = (t_ui_dom_off - t_click_off) * 1000.0
            print(
                f"    [LATENCY:{stream.transport}] Direct HTTP->GPIO: ON={http_gpio_on_ms:.1f}ms (ack {http_on_ms:.1f}ms), "
                f"OFF={http_gpio_off_ms:.1f}ms (ack {http_off_ms:.1f}ms) | "
                f"UI Click->GPIO: ON={ui_gpio_on_ms:.1f}ms (DOM {ui_dom_on_ms:.1f}ms), "
                f"OFF={ui_gpio_off_ms:.1f}ms (DOM {ui_dom_off_ms:.1f}ms) | pin=32"
            )
            return (
                f"{stream.transport} HTTP->GPIO {http_gpio_on_ms:.0f}/{http_gpio_off_ms:.0f}ms, "
                f"UI->GPIO {ui_gpio_on_ms:.0f}/{ui_gpio_off_ms:.0f}ms, UI->DOM {ui_dom_on_ms:.0f}/{ui_dom_off_ms:.0f}ms"
            )
        finally:
            try:
                _http_post(f"http://{ip}/api/mode", params={"mode": "auto"})
            except Exception:
                pass
            stream.close()

    # ---------------- Orchestration ----------------

    def run_all(self) -> int:
        print(f"SmartHeating agent-browser UI/UX Suite | session={SESSION_NAME}")
        print(f"  Board 1 (RO):  http://{self.args.board1}/")
        print(f"  Board 2 (RW):  http://{self.args.board2}/ (restored in finally)")
        print(f"  Cloud live:    {self.args.cloud_url}")
        print("-" * 74)
        try:
            self.run_case("local1", "UI-01", "Board 1 Panou & JS health (RO)", self.test_ui01_board1_panou)
            self.run_case("local1", "UI-02", "Board 1 Mi3Mini & bindkeys (RO)", self.test_ui02_board1_mi3mini_bindkeys)
            self.run_case("local1", "UI-03", "Board 1 mobile 390x844 layout (RO)", self.test_ui03_board1_mobile_layout)
            self.run_case("local2", "UI-04", "Board 2 zero fake RH/algo/gas", self.test_ui04_board2_zero_fake_data)
            self.run_case("local2", "UI-05", "Board 2 manual relay test + restore", self.test_ui05_board2_manual_relay_test)
            self.run_case("local2", "UI-06", "Board 2 schedule 24/7 single-click", self.test_ui06_board2_schedule_24_7)
            self.run_case("cloud-live", "UI-07", "Cloud live auth gate & mobile", self.test_ui07_cloud_live_auth_gate)
            self._run_cloud_e2e()
            self.run_case("latency", "UI-10", "Live UART/Telnet click->GPIO latency", self.test_ui10_live_gpio_latency)
        finally:
            self.browser.close()

        print("-" * 74)
        passed = sum(1 for r in self.results if r.status == "PASS")
        failed = sum(1 for r in self.results if r.status == "FAIL")
        total_s = sum(r.duration_s for r in self.results)
        print(f"Summary: {passed}/{len(self.results)} PASS, {failed} FAIL ({total_s:.1f}s total)")
        return 0 if failed == 0 and self.results else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="agent-browser UI/UX test suite for SmartHeating")
    parser.add_argument("--board1", default="192.168.1.20", help="Board 1 IP (read-only)")
    parser.add_argument("--board2", default="192.168.1.27", help="Board 2 IP (interactive with restore)")
    parser.add_argument("--cloud-url", default="https://heating.mysmarthome.cc", help="Live Cloud Hub URL")
    parser.add_argument("--only", default="", help="Comma-separated groups: local1,local2,cloud-live,cloud-e2e,latency")
    parser.add_argument("--uart", default="", help="USB-UART serial port for live [GPIO] latency (e.g. COM5)")
    parser.add_argument("--baud", type=int, default=115200, help="UART baud rate (default: 115200)")
    parser.add_argument("--telnet", default="", help="Telnet host:port for live [GPIO] latency (default: <board2>:23)")
    parser.add_argument("--screenshot-dir", default="", help="Save screenshots of failed cases here")
    args = parser.parse_args()
    return UiTestRunner(args).run_all()


if __name__ == "__main__":
    raise SystemExit(main())

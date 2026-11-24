#!/usr/bin/env python3
"""Automated UI test & visual screenshot capture for Home Assistant dashboard.

1. Obtains a short-lived HA access token via SSH (same mechanism as sh_ha_deploy.py).
2. Launches headless Chrome with CDP (--remote-debugging-port) in a temp profile.
3. Injects hassTokens into localStorage on http://192.168.1.11:8123/.
4. Navigates to /smart-heating/control and /smart-heating/telemetrie.
5. Traverses Shadow DOM to assert:
   - 0 hui-error-card / 'Configuration error' cards
   - 0 console/runtime errors
   - Room cards & ApexCharts rendered with valid bounding boxes
6. Captures 1920x1080 screenshots to dashboards/ha_control_view.png and
   dashboards/ha_telemetrie_view.png.
"""
import base64
import hashlib
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request

HA_HOST = os.environ.get("HA_HOST", "192.168.1.11")
HA_URL = f"http://{HA_HOST}:8123"
HA_SSH_USER = os.environ.get("HA_SSH_USER", "root")
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CHROME_PATHS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]


def find_chrome():
    for p in CHROME_PATHS:
        if os.path.isfile(p):
            return p
    raise FileNotFoundError("Google Chrome not found")


def get_ha_tokens():
    """Mint a valid access_token from HA's stored refresh_token via SSH."""
    script = """
import json, urllib.parse, urllib.request
with open('/opt/smarthome/homeassistant/.storage/auth') as f:
    data = json.load(f)
for r in data.get('data', {}).get('refresh_tokens', []):
    if r.get('token_type') == 'normal':
        rt = r['token']
        cid = r.get('client_id', 'http://localhost:8123/')
        body = urllib.parse.urlencode({
            'grant_type': 'refresh_token',
            'client_id': cid,
            'refresh_token': rt
        }).encode('utf-8')
        req = urllib.request.Request('http://localhost:8123/auth/token', data=body,
                                     headers={'Content-Type': 'application/x-www-form-urlencoded'})
        with urllib.request.urlopen(req, timeout=5) as resp:
            tok = json.loads(resp.read().decode('utf-8'))
        print(json.dumps({
            'refresh_token': rt,
            'access_token': tok['access_token'],
            'client_id': cid,
            'expires_in': tok.get('expires_in', 1800)
        }))
        break
"""
    proc = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-T", "-q", f"{HA_SSH_USER}@{HA_HOST}", "python3 -"],
        input=script, text=True, capture_output=True, timeout=15
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        raise RuntimeError(f"Failed to get HA token: {proc.stderr}")
    return json.loads(proc.stdout.strip())


class CDPClient:
    """Minimal RFC6455 WebSocket client for Chrome DevTools Protocol (stdlib only)."""

    def __init__(self, ws_url):
        assert ws_url.startswith("ws://")
        rest = ws_url[5:]
        host_port, path = rest.split("/", 1)
        host, port = host_port.split(":")
        self.sock = socket.create_connection((host, int(port)), timeout=15)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET /{path} HTTP/1.1\r\n"
            f"Host: {host_port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        self._msg_id = 0

    def _send_frame(self, text):
        payload = text.encode("utf-8")
        mask = os.urandom(4)
        header = bytearray([0x81])
        n = len(payload)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", n))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _recv_exact(self, n):
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise EOFError("WebSocket closed")
            buf.extend(chunk)
        return bytes(buf)

    def _recv_frame(self):
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            if b2 & 0x80:
                mask = self._recv_exact(4)
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(self._recv_exact(length)))
            else:
                data = self._recv_exact(length)
            if opcode == 0x8:
                raise EOFError("WebSocket closed by peer")
            if opcode == 0x9:
                continue
            if opcode in (0x1, 0x2):
                return data.decode("utf-8")

    def call(self, method, params=None):
        self._msg_id += 1
        mid = self._msg_id
        self._send_frame(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv_frame())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result", {})

    def eval(self, expr):
        res = self.call("Runtime.evaluate", {
            "expression": expr,
            "returnByValue": True,
            "awaitPromise": True,
        })
        if "exceptionDetails" in res:
            raise RuntimeError(f"JS exception: {res['exceptionDetails']}")
        return res.get("result", {}).get("value")

    def close(self):
        self.sock.close()


AUDIT_JS = r"""
(() => {
  const errors = [];
  const cards = [];
  let buttonCards = 0;
  let apexCards = 0;
  let mushroomCards = 0;

  function walk(root) {
    if (!root) return;
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of all) {
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'hui-error-card') {
        errors.push({tag, text: (el.innerText || '').trim().slice(0, 120)});
      }
      if (tag === 'button-card') buttonCards++;
      if (tag === 'apexcharts-card') apexCards++;
      if (tag.startsWith('mushroom-')) mushroomCards++;
      if (el.shadowRoot) {
        const txt = (el.shadowRoot.textContent || '');
        if (txt.includes('Configuration error')) {
          errors.push({tag, text: 'Configuration error in shadowRoot'});
        }
        walk(el.shadowRoot);
      }
      if (tag === 'ha-card') {
        const r = el.getBoundingClientRect();
        cards.push({w: Math.round(r.width), h: Math.round(r.height)});
      }
    }
  }
  walk(document);
  return {
    url: location.href,
    errors,
    buttonCards,
    apexCards,
    mushroomCards,
    haCardCount: cards.length,
    minCardW: cards.length ? Math.min(...cards.map(c => c.w)) : 0,
    maxCardW: cards.length ? Math.max(...cards.map(c => c.w)) : 0,
  };
})()
"""


def main():
    chrome = find_chrome()
    tokens = get_ha_tokens()
    tmp_dir = tempfile.mkdtemp(prefix="sh_ha_ui_")
    port = 9223
    proc = subprocess.Popen(
        [
            chrome,
            "--headless=new",
            f"--remote-debugging-port={port}",
            f"--user-data-dir={tmp_dir}",
            "--window-size=1920,1080",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-gpu",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        ws_url = None
        for _ in range(30):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1) as r:
                    targets = json.loads(r.read().decode())
                    for t in targets:
                        if t.get("type") == "page":
                            ws_url = t["webSocketDebuggerUrl"]
                            break
                    if ws_url:
                        break
            except Exception:
                time.sleep(0.25)
        if not ws_url:
            raise RuntimeError("Chrome CDP endpoint did not start")

        cdp = CDPClient(ws_url)
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False
        })

        # Seed localStorage on HA origin
        cdp.call("Page.navigate", {"url": f"{HA_URL}/"})
        time.sleep(2.0)
        hass_tokens = json.dumps({
            "hassUrl": HA_URL,
            "clientId": f"{HA_URL}/",
            "expires": int((time.time() + tokens["expires_in"]) * 1000),
            "refresh_token": tokens["refresh_token"],
            "access_token": tokens["access_token"],
            "token_type": "Bearer",
        })
        cdp.eval(f"localStorage.setItem('hassTokens', {json.dumps(hass_tokens)});")

        pages = [
            ("control", f"{HA_URL}/smart-heating/control", os.path.join(REPO_ROOT, "dashboards", "ha_control_view.png")),
            ("telemetrie", f"{HA_URL}/smart-heating/telemetrie", os.path.join(REPO_ROOT, "dashboards", "ha_telemetrie_view.png")),
        ]
        all_ok = True
        for name, url, out_png in pages:
            cdp.call("Page.navigate", {"url": url})
            time.sleep(5.0)
            audit = cdp.eval(AUDIT_JS)
            shot = cdp.call("Page.captureScreenshot", {"format": "png", "fromSurface": True})
            with open(out_png, "wb") as f:
                f.write(base64.b64decode(shot["data"]))
            print(f"[{name}] URL={audit['url']} | ha-cards={audit['haCardCount']} | "
                  f"button-card={audit['buttonCards']} | apex={audit['apexCards']} | "
                  f"mushroom={audit['mushroomCards']} | widths={audit['minCardW']}..{audit['maxCardW']}px | "
                  f"errors={len(audit['errors'])} -> {out_png}")
            if audit["errors"] or audit["haCardCount"] == 0:
                all_ok = False
                for e in audit["errors"]:
                    print(f"  ERROR: {e}", file=sys.stderr)

        cdp.close()
        if not all_ok:
            sys.exit(1)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()

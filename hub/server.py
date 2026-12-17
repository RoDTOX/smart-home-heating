#!/usr/bin/env python3
"""SmartHeating Cloud Hub (Etapa 3A: Pull-OTA server for heating.mysmarthome.cc)."""

import hashlib
import hmac
import html
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("PORT", "8080"))
DATA_DIR = Path(os.environ.get("SH_HUB_DATA_DIR", "/data"))
OTA_DIR = DATA_DIR / "ota"
ADMIN_TOKEN = os.environ.get("SH_HUB_ADMIN_TOKEN", "")
MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # 4 MB safety cap

ALLOWED_FILES = {
    "latest.json": "application/json; charset=utf-8",
    "firmware.bin": "application/octet-stream",
    "index.html.gz": "application/gzip",
}


def load_latest_manifest():
    p = OTA_DIR / "latest.json"
    if not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


class HubHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print(f"[sh-hub] {self.address_string()} - {fmt % args}")

    def send_json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, code, doc):
        body = doc.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/health":
            self.send_json(200, {"status": "ok", "service": "sh-hub"})
            return

        if path == "/":
            manifest = load_latest_manifest()
            ver = html.escape(str(manifest.get("version", "—"))) if manifest else "—"
            pub = html.escape(str(manifest.get("publishedAt", "—"))) if manifest else "—"
            notes = html.escape(str(manifest.get("notes", ""))) if manifest else ""
            doc = f"""<!doctype html><html lang="ro"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SmartHeating Cloud Hub</title>
<style>body{{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b0e14;color:#e5e7eb;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}}
main{{max-width:460px;width:100%;background:#131823;border:1px solid #242c3d;border-radius:16px;padding:24px}}
h1{{margin:0 0 8px;font-size:20px}}p{{color:#9ca3af;font-size:14px;line-height:1.5}}
.box{{margin-top:16px;padding:12px 14px;background:#0d1119;border:1px solid #1e293b;border-radius:10px;font-size:13px}}
code{{color:#f59e0b}}</style></head><body><main>
<h1>SmartHeating Cloud Hub</h1>
<p><code>heating.mysmarthome.cc</code> &middot; OTA Release &amp; SaaS Endpoint (Etapa 3A)</p>
<div class="box">
<div><strong>Ultimul release OTA:</strong> <code>{ver}</code></div>
<div><strong>Publicat:</strong> {pub}</div>
{"<div style='margin-top:6px;color:#cbd5e1'>" + notes + "</div>" if notes else ""}
</div></main></body></html>"""
            self.send_html(200, doc)
            return

        if path.startswith("/ota/"):
            fname = path[len("/ota/"):]
            ctype = ALLOWED_FILES.get(fname)
            if not ctype:
                self.send_json(404, {"status": "error", "error": "not_found"})
                return
            fpath = OTA_DIR / fname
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

        self.send_json(404, {"status": "error", "error": "not_found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/admin/ota/upload":
            self.send_json(404, {"status": "error", "error": "not_found"})
            return

        if not ADMIN_TOKEN:
            self.send_json(503, {"status": "error", "error": "admin_token_not_configured"})
            return

        auth = self.headers.get("Authorization", "")
        expected = f"Bearer {ADMIN_TOKEN}"
        if not hmac.compare_digest(auth.encode("utf-8"), expected.encode("utf-8")):
            self.send_json(401, {"status": "error", "error": "unauthorized"})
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

        OTA_DIR.mkdir(parents=True, exist_ok=True)
        tmp_path = OTA_DIR / f"{fname}.tmp"
        dst_path = OTA_DIR / fname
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
            os.replace(tmp_path, dst_path)
        except Exception as exc:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            self.send_json(400, {"status": "error", "error": str(exc)})
            return

        self.send_json(
            200,
            {
                "status": "ok",
                "file": fname,
                "size": length,
                "sha256": hasher.hexdigest(),
            },
        )


if __name__ == "__main__":
    OTA_DIR.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), HubHandler)
    print(f"[sh-hub] listening on 0.0.0.0:{PORT}, OTA dir {OTA_DIR}")
    srv.serve_forever()

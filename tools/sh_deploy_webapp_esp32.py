"""Build webapp/ (Vite) into a single-file gzipped HTML and upload to ESP32 LittleFS."""
import argparse
import base64
import gzip
import json
import os
import re
import subprocess
import sys
import requests

HOST = "192.168.1.20"
PORT = 80
SECRETS_PATH = "include/secrets.h"


def _file_data_uri(path: str, mime: str) -> str | None:
    if not os.path.exists(path):
        return None
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def inline_dist_html(dist_dir: str = "dist") -> bytes:
    index_path = os.path.join(dist_dir, "index.html")
    with open(index_path, "r", encoding="utf-8") as f:
        html = f.read()

    # Inline stylesheet <link rel="stylesheet" ... href="/assets/xxx.css">
    def repl_css(m: re.Match) -> str:
        href = m.group(1).lstrip("/")
        css_path = os.path.join(dist_dir, href)
        with open(css_path, "r", encoding="utf-8") as cf:
            return f"<style>{cf.read()}</style>"

    html = re.sub(
        r'<link\s+rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>',
        repl_css,
        html,
    )

    # Inline module script <script type="module" ... src="/assets/xxx.js"></script>
    def repl_js(m: re.Match) -> str:
        src = m.group(1).lstrip("/")
        js_path = os.path.join(dist_dir, src)
        with open(js_path, "r", encoding="utf-8") as jf:
            js = jf.read().replace("</script>", "<\\/script>")
        return f'<script type="module">{js}</script>'

    html = re.sub(
        r'<script\s+type="module"[^>]*src="([^"]+\.js)"[^>]*></script>',
        repl_js,
        html,
    )

    # Remove external registerSW.js tag (ESP32 serves a single HTML file, avoids 404)
    html = re.sub(
        r'<script[^>]*src="[^"]*registerSW\.js"[^>]*></script>',
        "",
        html,
    )

    # Inline favicon SVG & apple-touch-icon PNG so ESP32 has zero 404s and real Home Screen icons
    svg_uri = _file_data_uri(os.path.join(dist_dir, "icon.svg"), "image/svg+xml")
    if svg_uri:
        html = re.sub(
            r'(<link\s+rel="icon"[^>]*href=")[^"]*(")',
            rf'\g<1>{svg_uri}\g<2>',
            html,
        )
    apple_uri = _file_data_uri(os.path.join(dist_dir, "apple-touch-icon.png"), "image/png")
    if apple_uri:
        html = re.sub(
            r'(<link\s+rel="apple-touch-icon"[^>]*href=")[^"]*(")',
            rf'\g<1>{apple_uri}\g<2>',
            html,
        )

    # Inline manifest.webmanifest as data: URI with embedded SVG + 192px PNG icons and relative scope/start_url
    manifest_path = os.path.join(dist_dir, "manifest.webmanifest")
    if os.path.exists(manifest_path):
        with open(manifest_path, "r", encoding="utf-8") as mf:
            manifest = json.load(mf)
        manifest["id"] = "./"
        manifest["start_url"] = "./"
        manifest["scope"] = "./"
        icons = []
        if svg_uri:
            icons.append({"src": svg_uri, "sizes": "any", "type": "image/svg+xml", "purpose": "any"})
        png192_uri = _file_data_uri(os.path.join(dist_dir, "pwa-192x192.png"), "image/png")
        if png192_uri:
            icons.append({"src": png192_uri, "sizes": "192x192", "type": "image/png", "purpose": "any maskable"})
        if icons:
            manifest["icons"] = icons
        m_b64 = base64.b64encode(json.dumps(manifest, separators=(",", ":")).encode("utf-8")).decode("ascii")
        manifest_uri = f"data:application/manifest+json;base64,{m_b64}"
        html = re.sub(
            r'<link\s+rel="manifest"[^>]*href="[^"]*"[^>]*>',
            f'<link rel="manifest" href="{manifest_uri}">',
            html,
        )

    return gzip.compress(html.encode("utf-8"), compresslevel=9)


def validate_ui_gzip(gz_bytes: bytes) -> bytes:
    if len(gz_bytes) < 2 or gz_bytes[:2] != b"\x1f\x8b":
        raise ValueError("index.html.gz is not gzip")
    raw = gzip.decompress(gz_bytes)
    if raw[:2] == b"\x1f\x8b":
        raise ValueError("index.html.gz is double-gzipped")
    head = raw.lstrip()[:64].lower()
    if not (head.startswith(b"<!doctype html") or head.startswith(b"<html")):
        raise ValueError("index.html.gz does not decompress to HTML")
    return raw


def compute_ui_version() -> str:
    inputs = ["webapp", "vite.config.ts", "package.json"]
    try:
        dates_raw = subprocess.check_output(
            ["git", "log", "HEAD", "--format=%cd", "--date=format:%y.%m.%d", "--", *inputs],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        if dates_raw:
            days = dates_raw.splitlines()
            count = 0
            for day in days:
                if day != days[0]:
                    break
                count += 1
            return f"{days[0]}.{count:02d}"
    except Exception:
        pass
    return "unknown"


def main() -> int:
    parser = argparse.ArgumentParser(description="Pack and upload React webapp to ESP32 LittleFS.")
    parser.add_argument("--skip-build", action="store_true", help="Skip npm run build and pack existing dist/")
    parser.add_argument("--pack-only", action="store_true", help="Write .pio/build/index.html.gz without uploading")
    parser.add_argument("--ui-version", default="", help="Override UI version (default: computed from git commits today)")
    args = parser.parse_args()

    ui_ver = args.ui_version.strip() or compute_ui_version()
    if not args.skip_build:
        build_env = os.environ.copy()
        if ui_ver and ui_ver != "unknown":
            build_env["SH_UI_VERSION"] = ui_ver
        subprocess.run("npm run build", shell=True, check=True, env=build_env)
    gz_bytes = inline_dist_html("dist")
    validate_ui_gzip(gz_bytes)

    os.makedirs(".pio/build", exist_ok=True)
    out_pio = ".pio/build/index.html.gz"
    with open(out_pio, "wb") as f:
        f.write(gz_bytes)
    print(f"[sh_deploy_webapp_esp32] Built {out_pio}: {len(gz_bytes)} bytes")

    if args.pack_only:
        return 0

    candidates = []
    env_u, env_p = os.environ.get("SH_OTA_USER"), os.environ.get("SH_OTA_PASS")
    if env_u and env_p:
        candidates.append((env_u, env_p))
    if os.path.exists(SECRETS_PATH):
        with open(SECRETS_PATH, encoding="utf-8") as f:
            sec = dict(re.findall(r'#define\s+(\w+)\s+"([^"]*)"', f.read()))
        if sec.get("OTA_USER") and sec.get("OTA_PASS"):
            candidates.append((sec["OTA_USER"], sec["OTA_PASS"]))
    if not candidates:
        print("Error: set SH_OTA_USER/SH_OTA_PASS or define OTA_USER/OTA_PASS in include/secrets.h")
        return 1

    params = {"uiVersion": ui_ver} if ui_ver and ui_ver != "unknown" else None
    r = None
    for u, p in candidates:
        r = requests.post(
            f"http://{HOST}:{PORT}/api/web/update",
            params=params,
            files={"f": ("index.html.gz", gz_bytes)},
            auth=(u, p),
            headers={"X-SH-Pass": p},
            timeout=60,
        )
        if r.status_code not in (401, 403):
            break

    if r is None:
        print("Upload failed: no response")
        return 1
    print(f"Uploaded {len(gz_bytes)} bytes (uiVersion={ui_ver}) -> HTTP {r.status_code} {r.text[:200]}")
    return 0 if r.status_code == 200 else 1


if __name__ == "__main__":
    sys.exit(main())

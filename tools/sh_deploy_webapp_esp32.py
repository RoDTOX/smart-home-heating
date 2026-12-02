"""Build webapp/ (Vite) into a single-file gzipped HTML and upload to ESP32 LittleFS."""
import gzip
import os
import re
import subprocess
import sys
import requests

HOST = "192.168.1.20"
PORT = 80
SECRETS_PATH = "include/secrets.h"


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

    return gzip.compress(html.encode("utf-8"), compresslevel=9)


def main() -> int:
    subprocess.run("npm run build", shell=True, check=True)
    gz_bytes = inline_dist_html("dist")

    os.makedirs(".pio/build", exist_ok=True)
    out_pio = ".pio/build/index.html.gz"
    with open(out_pio, "wb") as f:
        f.write(gz_bytes)
    print(f"[sh_deploy_webapp_esp32] Built {out_pio}: {len(gz_bytes)} bytes")

    candidates = [
        ("bogdan", "bogdan123"),
        ("bogdan", "21051990"),
        ("admin", "21051990"),
        ("admin", "admin123"),
    ]
    if os.path.exists(SECRETS_PATH):
        with open(SECRETS_PATH, encoding="utf-8") as f:
            sec = dict(re.findall(r'#define\s+(\w+)\s+"([^"]*)"', f.read()))
        candidates.insert(0, (sec.get("OTA_USER", "admin"), sec.get("OTA_PASS", "admin123")))

    r = None
    for u, p in candidates:
        r = requests.post(
            f"http://{HOST}:{PORT}/api/web/update",
            files={"f": ("index.html.gz", gz_bytes)},
            auth=(u, p),
            timeout=60,
        )
        if r.status_code == 200:
            break

    if r is None:
        print("Upload failed: no response")
        return 1
    print(f"Uploaded {len(gz_bytes)} bytes -> HTTP {r.status_code} {r.text[:200]}")
    return 0 if r.status_code == 200 else 1


if __name__ == "__main__":
    sys.exit(main())

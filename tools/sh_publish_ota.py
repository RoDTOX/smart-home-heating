#!/usr/bin/env python3
"""Package firmware.bin + index.html.gz, compute SHA-256, and publish to sh-hub."""

import argparse
import gzip
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "hub"))
from crypto_v1 import sign_ota_critical, sign_ota_manifest  # noqa: E402

DEFAULT_FW = ROOT / ".pio" / "build" / "esp32dev" / "firmware.bin"
DEFAULT_SIGN_KEY = ROOT / ".secrets" / "ota_sign_priv.pem"
DEFAULT_UI_PIO = ROOT / ".pio" / "build" / "index.html.gz"
DEFAULT_CLOUD_UI_PIO = ROOT / ".pio" / "build" / "cloud-index.html.gz"
DEFAULT_UI_DIST = ROOT / "webapp" / "dist" / "index.html.gz"
DEFAULT_UI_DATA = ROOT / "data" / "index.html.gz"
GIT_VERSION_H = ROOT / "include" / "git_version.h"


def read_app_version() -> str:
    if GIT_VERSION_H.is_file():
        m = re.search(r'#define\s+APP_VERSION\s+"([^"]+)"', GIT_VERSION_H.read_text(encoding="utf-8"))
        if m:
            return m.group(1)
    raise SystemExit("ERROR: APP_VERSION not found in include/git_version.h; pass --version")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_ui_gzip(data: bytes) -> None:
    if len(data) < 2 or data[:2] != b"\x1f\x8b":
        raise SystemExit("ERROR: index.html.gz is not gzip")
    try:
        raw = gzip.decompress(data)
    except Exception as exc:
        raise SystemExit(f"ERROR: index.html.gz failed gzip decompress: {exc}")
    if raw[:2] == b"\x1f\x8b":
        raise SystemExit("ERROR: index.html.gz is double-gzipped")
    head = raw.lstrip()[:64].lower()
    if not (head.startswith(b"<!doctype html") or head.startswith(b"<html")):
        raise SystemExit("ERROR: index.html.gz does not decompress to HTML")


def upload_file(base_url: str, token: str, filename: str, payload: bytes) -> dict:
    url = f"{base_url.rstrip('/')}/api/admin/ota/upload?file={filename}"
    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/octet-stream",
            "Content-Length": str(len(payload)),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        raise SystemExit(f"ERROR uploading {filename}: HTTP {e.code} {body}")
    except urllib.error.URLError as e:
        raise SystemExit(f"ERROR uploading {filename}: {e.reason}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish firmware + UI OTA release to sh-hub")
    parser.add_argument("--url", default="http://192.168.1.11:8098", help="sh-hub base URL")
    parser.add_argument("--token", default=os.environ.get("SH_HUB_ADMIN_TOKEN", ""), help="Admin bearer token")
    parser.add_argument("--version", default="", help="Override firmware version (default: APP_VERSION)")
    parser.add_argument("--ui-version", default="", help="Override UI version (default: YY.MM.DD.NN from git)")
    parser.add_argument("--notes", default="", help="Optional short release notes")
    parser.add_argument("--critical", action="store_true", help="Mark release as critical (auto-installs via OTA quiesce on enabled boards)")
    parser.add_argument("--fw", default=str(DEFAULT_FW), help="Path to firmware.bin")
    parser.add_argument("--ui", default="", help="Path to index.html.gz (esp32-lite OTA artifact)")
    parser.add_argument("--cloud-ui", default="", help="Path to cloud-index.html.gz (full Hub UI; auto-detected if present)")
    parser.add_argument("--no-cloud-ui", action="store_true", help="Skip uploading cloud-index.html.gz even if present")
    parser.add_argument("--sign-key", default=str(DEFAULT_SIGN_KEY), help="Path to ECDSA P-256 private PEM")
    args = parser.parse_args()

    if not args.token:
        raise SystemExit("ERROR: missing admin token (--token or SH_HUB_ADMIN_TOKEN env)")

    sign_key_path = Path(args.sign_key)
    if not sign_key_path.is_file():
        raise SystemExit(f"ERROR: OTA signing private key not found: {sign_key_path}")

    fw_path = Path(args.fw)
    if not fw_path.is_file():
        raise SystemExit(f"ERROR: firmware binary not found: {fw_path}")

    if args.ui:
        ui_path = Path(args.ui)
    elif DEFAULT_UI_PIO.is_file():
        ui_path = DEFAULT_UI_PIO
    elif DEFAULT_UI_DIST.is_file():
        ui_path = DEFAULT_UI_DIST
    else:
        ui_path = DEFAULT_UI_DATA
    if not ui_path.is_file():
        raise SystemExit(f"ERROR: UI gzip not found: {ui_path}")

    cloud_ui_path: Path | None = None
    if not args.no_cloud_ui:
        if args.cloud_ui:
            cloud_ui_path = Path(args.cloud_ui)
            if not cloud_ui_path.is_file():
                raise SystemExit(f"ERROR: cloud UI gzip not found: {cloud_ui_path}")
        elif DEFAULT_CLOUD_UI_PIO.is_file():
            cloud_ui_path = DEFAULT_CLOUD_UI_PIO

    version = args.version.strip() or read_app_version()
    ui_version = args.ui_version.strip()
    if not ui_version:
        sys.path.insert(0, str(ROOT / "tools"))
        from sh_deploy_webapp_esp32 import compute_ui_version  # noqa: E402
        ui_version = compute_ui_version()
    fw_bytes = fw_path.read_bytes()
    ui_bytes = ui_path.read_bytes()
    validate_ui_gzip(ui_bytes)
    fw_sha = sha256_bytes(fw_bytes)
    ui_sha = sha256_bytes(ui_bytes)

    manifest = {
        "version": version,
        "uiVersion": ui_version,
        "fwUrl": "/ota/firmware.bin",
        "fwSha256": fw_sha,
        "fwSize": len(fw_bytes),
        "uiUrl": "/ota/index.html.gz",
        "uiSha256": ui_sha,
        "uiSize": len(ui_bytes),
        "notes": args.notes,
        "publishedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    manifest["sig"] = sign_ota_manifest(sign_key_path, manifest)
    if args.critical:
        manifest["critical"] = True
        manifest["criticalSig"] = sign_ota_critical(sign_key_path, manifest)
    manifest_bytes = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")

    tag = " [CRITICAL]" if args.critical else ""
    print(f"[sh-publish-ota] Publishing v{version}{tag} -> {args.url}")
    r_fw = upload_file(args.url, args.token, "firmware.bin", fw_bytes)
    print(f"  firmware.bin  : {r_fw['size']} B, sha256={r_fw['sha256'][:12]}...")
    r_ui = upload_file(args.url, args.token, "index.html.gz", ui_bytes)
    print(f"  index.html.gz : {r_ui['size']} B, sha256={r_ui['sha256'][:12]}...")
    if cloud_ui_path is not None:
        cloud_bytes = cloud_ui_path.read_bytes()
        validate_ui_gzip(cloud_bytes)
        r_cui = upload_file(args.url, args.token, "cloud-index.html.gz", cloud_bytes)
        print(f"  cloud-index.html.gz : {r_cui['size']} B, sha256={r_cui['sha256'][:12]}...")
    r_mf = upload_file(args.url, args.token, "latest.json", manifest_bytes)
    print(f"  latest.json   : {r_mf['size']} B, sha256={r_mf['sha256'][:12]}...")
    print("[sh-publish-ota] DONE")
    return 0


if __name__ == "__main__":
    sys.exit(main())

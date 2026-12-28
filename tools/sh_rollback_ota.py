#!/usr/bin/env python3
"""List archived OTA releases on sh-hub and roll back cleanly via a signed forward bump.

Because ESP32 firmware enforces strict no-downgrade checks and the ECDSA P-256
private key lives only on the build machine, rolling back downloads the chosen
stable archive from sh-hub, bumps the version quad above current latest.json,
re-signs the manifest locally, and re-publishes it.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from sh_publish_ota import (  # noqa: E402
    DEFAULT_SIGN_KEY,
    sha256_bytes,
    sign_ota_manifest,
    upload_file,
    validate_ui_gzip,
)


def bump_quad(ver: str) -> str:
    parts = [int(p) for p in ver.strip().split(".") if p.isdigit()]
    while len(parts) < 4:
        parts.append(0)
    parts = parts[:4]
    parts[-1] += 1
    return ".".join(f"{p:02d}" for p in parts)


def api_get(url: str, token: str) -> bytes:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def main() -> int:
    parser = argparse.ArgumentParser(description="List or roll back archived sh-hub OTA releases")
    parser.add_argument("--url", default="http://192.168.1.11:8098", help="sh-hub base URL")
    parser.add_argument("--token", default=os.environ.get("SH_HUB_ADMIN_TOKEN", ""), help="Admin bearer token")
    parser.add_argument("--list", action="store_true", help="List archived releases")
    parser.add_argument("--to", default="", help="Archive ID to restore (default: previous release)")
    parser.add_argument("--sign-key", default=str(DEFAULT_SIGN_KEY), help="Path to ECDSA P-256 private PEM")
    args = parser.parse_args()

    if not args.token:
        raise SystemExit("ERROR: missing admin token (--token or SH_HUB_ADMIN_TOKEN env)")

    base = args.url.rstrip("/")
    data = json.loads(api_get(f"{base}/api/admin/ota/history", args.token).decode("utf-8"))
    history = data.get("history") or []

    if args.list or not args.to:
        if not history:
            print("[sh-rollback-ota] No archived releases found yet.")
            return 0
        print("[sh-rollback-ota] Archived releases (newest first):")
        for idx, r in enumerate(history):
            tag = " (current)" if idx == 0 else " (previous)" if idx == 1 else ""
            print(
                f"  [{idx}] {r['id']}{tag} | fw={r['version']} ui={r['uiVersion']} "
                f"| {r['publishedAt']} | {r['notes']}"
            )
        if args.list:
            return 0

    if args.to:
        target = next((r for r in history if r["id"] == args.to), None)
        if not target:
            raise SystemExit(f"ERROR: archive id not found: {args.to}")
    else:
        if len(history) < 2:
            raise SystemExit("ERROR: need at least 2 archived releases to roll back to previous")
        target = history[1]

    sign_key_path = Path(args.sign_key)
    if not sign_key_path.is_file():
        raise SystemExit(f"ERROR: OTA signing private key not found: {sign_key_path}")

    current = json.loads(api_get(f"{base}/ota/latest.json", args.token).decode("utf-8"))
    cur_fw = str(current.get("version") or "26.12.28.00")
    cur_ui = str(current.get("uiVersion") or "26.12.28.00")

    fw_bytes = api_get(f"{base}/api/admin/ota/history/{target['id']}/firmware.bin", args.token)
    ui_bytes = api_get(f"{base}/api/admin/ota/history/{target['id']}/index.html.gz", args.token)
    validate_ui_gzip(ui_bytes)

    fw_sha = sha256_bytes(fw_bytes)
    ui_sha = sha256_bytes(ui_bytes)
    next_fw = cur_fw if fw_sha == str(current.get("fwSha256") or "") else bump_quad(cur_fw)
    next_ui = bump_quad(cur_ui)

    manifest = {
        "version": next_fw,
        "uiVersion": next_ui,
        "fwUrl": "/ota/firmware.bin",
        "fwSha256": fw_sha,
        "fwSize": len(fw_bytes),
        "uiUrl": "/ota/index.html.gz",
        "uiSha256": ui_sha,
        "uiSize": len(ui_bytes),
        "notes": f"Rollback to {target['id']} (fw={target['version']}, ui={target['uiVersion']})",
        "publishedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    manifest["sig"] = sign_ota_manifest(sign_key_path, manifest)
    manifest_bytes = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")

    print(f"[sh-rollback-ota] Restoring {target['id']} as fw={next_fw} ui={next_ui} -> {base}")
    upload_file(base, args.token, "firmware.bin", fw_bytes)
    upload_file(base, args.token, "index.html.gz", ui_bytes)
    upload_file(base, args.token, "latest.json", manifest_bytes)
    print("[sh-rollback-ota] DONE")
    return 0


if __name__ == "__main__":
    sys.exit(main())

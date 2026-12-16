"""Unified build, test, flash (OTA or USB), and live verification script for Smart Home Heating.

Usage:
  python tools/sh_build_flash.py                 # run tests -> build FW -> OTA flash -> build & upload UI -> verify board
  python tools/sh_build_flash.py --skip-tests    # skip native + webapp unit tests
  python tools/sh_build_flash.py --fw-only       # build + flash firmware only
  python tools/sh_build_flash.py --ui-only       # build + upload React webapp (LittleFS) only
  python tools/sh_build_flash.py --usb [PORT]    # backup gas log (if online) and flash partitions+FW via USB
  python tools/sh_build_flash.py --expanded-ota  # allow 1.75 MB OTA limit (after USB reflash to partitions_sh.csv)
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

try:
    sys.stdout.reconfigure(line_buffering=True)
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOARD_IP = os.environ.get("SH_BOARD_IP", "192.168.1.20")
BIN_PATH = os.path.join(ROOT, ".pio", "build", "esp32dev", "firmware.bin")
GAS_BACKUP_PATH = os.path.join(ROOT, ".pio", "build", "gas_backup.json")

# NFR-2.8 default 1.25 MB OTA slot (0x140000 - 4 KB) vs partitions_sh.csv (0x1C0000 - 4 KB)
OTA_LIMIT_LEGACY = 1_306_624
OTA_LIMIT_EXPANDED = 1_830_912


def run_step(title: str, cmd: list[str] | str, shell: bool = False) -> None:
    print(f"\n==> {title}")
    r = subprocess.run(cmd, cwd=ROOT, shell=shell)
    if r.returncode != 0:
        print(f"[FAIL] {title} exited with code {r.returncode}")
        sys.exit(r.returncode)


def backup_gas_readings() -> None:
    url = f"http://{BOARD_IP}/api/boiler/gas-readings"
    try:
        with urllib.request.urlopen(url, timeout=4) as resp:
            if resp.status == 200:
                data = resp.read().decode("utf-8", errors="replace")
                os.makedirs(os.path.dirname(GAS_BACKUP_PATH), exist_ok=True)
                with open(GAS_BACKUP_PATH, "w", encoding="utf-8") as f:
                    f.write(data)
                print(f"[INFO] Backed up gas readings to {os.path.relpath(GAS_BACKUP_PATH, ROOT)}")
    except Exception as exc:
        print(f"[WARN] Could not back up gas readings from {BOARD_IP}: {exc}")


def verify_board_online() -> None:
    url = f"http://{BOARD_IP}/api/boiler/status"
    try:
        with urllib.request.urlopen(url, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            print(
                f"[ONLINE] {BOARD_IP} -> FW v{data.get('firmwareVersion')} "
                f"({data.get('gitCommit')}), heap={data.get('freeHeap')} B, "
                f"uptime={data.get('uptimeSec')}s"
            )
    except (urllib.error.URLError, Exception) as exc:
        print(f"[WARN] Status check on {BOARD_IP} failed: {exc}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Build, test, flash (OTA/USB) and deploy Smart Home Heating.")
    ap.add_argument("--fw-only", action="store_true", help="Only build & flash ESP32 firmware.")
    ap.add_argument("--ui-only", action="store_true", help="Only build & upload React webapp to LittleFS.")
    ap.add_argument("--skip-tests", action="store_true", help="Skip native C++ and webapp lint/tests.")
    ap.add_argument(
        "--usb",
        nargs="?",
        const="AUTO",
        default=None,
        metavar="PORT",
        help="Flash bootloader + partitions_sh.csv + firmware via USB instead of OTA.",
    )
    ap.add_argument(
        "--expanded-ota",
        action="store_true",
        help="Use 1.75 MB OTA limit (default since partitions_sh.csv migration).",
    )
    ap.add_argument(
        "--legacy-ota",
        action="store_true",
        help="Use legacy 1.25 MB OTA limit for boards not yet migrated to partitions_sh.csv.",
    )
    args = ap.parse_args()

    if args.fw_only and args.ui_only:
        print("Error: --fw-only and --ui-only are mutually exclusive.")
        return 2

    do_fw = not args.ui_only
    do_ui = not args.fw_only

    if not args.skip_tests:
        if do_fw:
            run_step("C++ native unit tests", ["pio", "test", "-e", "native"])
        if do_ui:
            run_step("Webapp TypeScript check", "npm run lint", shell=True)
            run_step("Webapp unit tests", "npm run test", shell=True)

    if do_fw:
        run_step("Compile ESP32 firmware", ["pio", "run"])
        if not os.path.exists(BIN_PATH):
            print(f"[FAIL] Expected firmware binary not found: {BIN_PATH}")
            return 1
        fw_size = os.path.getsize(BIN_PATH)
        limit = OTA_LIMIT_LEGACY if (args.legacy_ota and args.usb is None) else OTA_LIMIT_EXPANDED
        margin = limit - fw_size
        print(f"[SIZE] firmware.bin = {fw_size:,} B | slot limit = {limit:,} B | margin = {margin:+,} B")

        if args.usb is not None:
            backup_gas_readings()
            cmd = ["pio", "run", "-t", "upload"]
            if args.usb != "AUTO":
                cmd.extend(["--upload-port", args.usb])
            run_step("USB flash (bootloader + partitions + firmware)", cmd)
        else:
            if fw_size > limit:
                print(
                    f"[FAIL] Firmware exceeds OTA slot by {fw_size - limit:,} B.\n"
                    "       Trim binary size or run once with --usb to apply partitions_sh.csv."
                )
                return 1
            run_step("OTA firmware upload", [sys.executable, "tools/sh_ota_upload.py"])

    if do_ui:
        run_step("Build & upload React webapp to LittleFS", [sys.executable, "tools/sh_deploy_webapp_esp32.py"])

    verify_board_online()
    if do_fw:
        run_step("Board safety NVS audit", [sys.executable, "tools/sh_process_check.py", "board"])

    print("\n[DONE] Build & flash pipeline finished cleanly.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""
Deterministic UI/UX, Data Parity, SVG Clipping & Parameter Completeness Auditor.

Zero-LLM-token Layer 1 gate for `sh-ux-audit`:
  1. `params`  — AST/regex check of `src/ParamStore.cpp` <-> `src/WebApiConfig.cpp`
                 <-> `webapp/engine/paramsSpec.ts` & `webapp/` (range/default/step
                 parity + inventory of firmware params missing from UI `Mod Tehnic`).
  2. `parity`  — Compares authoritative REST/snapshot JSON against rendered `390x844`
                 DOM text (zone names, temperatures, RH%, boiler state, zero `NaN`/
                 `undefined`/`null`/`g.mysmarthome.cc`).
  3. `dom-svg` — Measures via `agent-browser` at `390x844` (mobile) and `1440x900`
                 (desktop): 0 JS/console errors, 0 horizontal overflow, 0 clipped
                 `<svg> <text>` labels, chart legend presence, slim collapsed
                 `ZoneCard` height, sub-banner viewport ratio, touch target sizes,
                 neighbor-card duplicate copy, and banned legacy strings.
  4. `shots`   — Captures `390x844` mobile PNGs for the cold-eyes `sh-ux-critic`
                 subagent when `--shots-dir` is provided.

Targets (strictly READ-ONLY on live hardware):
  - `--url http://192.168.1.20`           Live LAN ESP32 (`esp32-lite`)
  - `--cloud-snapshot <json>`             Ephemeral local `sh-hub` serving real
                                          `.pio/build/cloud-index.html.gz` with a
                                          dumped board snapshot + 24h/5d history
  - `--cloud-from-ip 192.168.1.20`        Fetches live board snapshots read-only and
                                          mounts them in an ephemeral `cloud-full` Hub
  - `--sim`                               Ephemeral static server on `dist/?sim=1`
  - `--params-only`                       Static parameter parity check without browser
"""

from __future__ import annotations

import argparse
import base64
import functools
import http.cookiejar
import http.server
import json
import math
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
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable

import requests

ROOT = Path(__file__).resolve().parent.parent
HUB_DIR = ROOT / "hub"
PARAM_STORE_CPP = ROOT / "src" / "ParamStore.cpp"
WEB_API_CFG_CPP = ROOT / "src" / "WebApiConfig.cpp"
PARAMS_SPEC_TS = ROOT / "webapp" / "engine" / "paramsSpec.ts"
ESP32_API_TS = ROOT / "webapp" / "engine" / "esp32Api.ts"
CLOUD_GZ_PATH = ROOT / ".pio" / "build" / "cloud-index.html.gz"
ESP32_GZ_PATH = ROOT / ".pio" / "build" / "index.html.gz"
DIST_DIR = ROOT / "dist"
SESSION_NAME = "sh-ux-audit"

try:
    sys.stdout.reconfigure(line_buffering=True, encoding="utf-8", errors="replace")
except Exception:
    pass


# ---------------------------------------------------------------------------
# Finding model
# ---------------------------------------------------------------------------

@dataclass
class AuditFinding:
    severity: str  # "ERROR" | "WARN" | "INFO"
    category: str  # "params" | "parity" | "dom-svg"
    code: str
    message: str
    detail: str = ""


@dataclass
class AuditReport:
    target_mode: str
    target_url: str
    duration_sec: float = 0.0
    findings: list[AuditFinding] = field(default_factory=list)
    param_summary: dict[str, Any] = field(default_factory=dict)
    live_truth_summary: dict[str, Any] = field(default_factory=dict)
    screenshots: list[str] = field(default_factory=list)

    def add(self, severity: str, category: str, code: str, message: str, detail: str = "") -> None:
        self.findings.append(AuditFinding(severity, category, code, message, detail))

    @property
    def error_count(self) -> int:
        return sum(1 for f in self.findings if f.severity == "ERROR")

    @property
    def warn_count(self) -> int:
        return sum(1 for f in self.findings if f.severity == "WARN")


# ---------------------------------------------------------------------------
# 1. Static Parameter Parity (`ParamStore.cpp` <-> `WebApiConfig.cpp` <-> `webapp/`)
# ---------------------------------------------------------------------------

# Renamed JSON keys in `writeConfigSystemJson()` (`src/WebApiConfig.cpp`)
FW_TO_API_KEY: dict[str, str] = {
    "interlockDelay": "actuatorDelaySec",
    "overrun": "pumpOverrunSec",
    "burnerMinRun": "burnerMinRunSec",
    "burnerMinPause": "burnerMinPauseSec",
    "frostTemp": "freezeProtectionTemp",
    "sensorTimeout": "sensorTimeoutSec",
    "hbInterval": "rfSafetyHeartbeatSec",
    "boilerLinkHeartbeat": "rfSafetyHeartbeatEnabled",
    "actuatorType": "actuatorNormallyClosed",  # inverted boolean: 0 -> true (NC), 1 -> false (NO)
    "pumpOutput": "pumpControlEnabled",
    "manualTimeout": "manualTimeoutSec",
    "boostDuration": "boostDurationSec",
}

# UI `SystemParams` boolean/derived keys mapped back to `ParamStore` names
UI_TO_FW_KEY: dict[str, str] = {
    "actuatorNormallyClosed": "actuatorType",
    "pumpControlEnabled": "pumpOutput",
    "boilerRelayWired": "boilerLinkType",
}

INTERNAL_ONLY_PARAMS: set[str] = {
    "loginAttempts",
    "loginLockout",
    "telnetLoginTimeout",
}

PARAM_DOMAIN_GROUPS: dict[str, str] = {
    "noEffectDuty": "PlantMonitor / DTC-202",
    "noEffectTime": "PlantMonitor / DTC-202",
    "noEffectRise": "PlantMonitor / DTC-202",
    "overheatMargin": "PlantMonitor / Overheat",
    "overheatTime": "PlantMonitor / Overheat",
    "faultDuty": "Sensor-Loss Fallback (FR-51)",
    "faultFrostOutdoor": "Sensor-Loss Fallback (FR-51)",
    "heatLimit": "Auto Summer/Winter Season",
    "seasonOnDays": "Auto Summer/Winter Season",
    "seasonOffDays": "Auto Summer/Winter Season",
    "seasonMode": "Auto Summer/Winter Season",
    "heatingType": "Hydraulics & Boiler",
    "boilerSetTemp": "Hydraulics & Boiler",
    "boilerFlowObserved": "Hydraulics & Boiler",
    "boilerPowerKw": "Hydraulics & Boiler",
    "minLoops": "Hydraulics & Boiler",
    "exerciseIdleDays": "Maintenance / Anti-Seize",
    "selfTestBurn": "Maintenance / Self-Test",
    "solarLimit": "Solar Throttle",
    "solarReduction": "Solar Throttle",
    "validMin": "BLE Sensor Sanity",
    "validMax": "BLE Sensor Sanity",
    "maxJump": "BLE Sensor Sanity",
    "manualTimeout": "Manual & Boost Timers",
    "boostDuration": "Manual & Boost Timers",
}


def _parse_num(raw: str) -> float:
    cleaned = raw.strip().rstrip("fF")
    return float(cleaned)


def parse_param_store() -> dict[str, dict[str, Any]]:
    text = PARAM_STORE_CPP.read_text(encoding="utf-8")
    pat = re.compile(
        r'P\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]+)\)'
    )
    out: dict[str, dict[str, Any]] = {}
    for m in pat.finditer(text):
        name, nvs_key, d_raw, lo_raw, hi_raw, sc_raw, flags = m.groups()
        out[name] = {
            "name": name,
            "nvsKey": nvs_key,
            "default": _parse_num(d_raw),
            "min": _parse_num(lo_raw),
            "max": _parse_num(hi_raw),
            "scale": int(_parse_num(sc_raw)),
            "flags": flags.strip(),
            "apiKey": FW_TO_API_KEY.get(name, name),
        }
    return out


def parse_params_spec_ts() -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    text = PARAMS_SPEC_TS.read_text(encoding="utf-8")
    specs: dict[str, dict[str, Any]] = {}
    block_match = re.search(r"export const PARAM_SPECS:\s*ParamSpec\[\]\s*=\s*\[(.*?)\];", text, re.S)
    if block_match:
        obj_pat = re.compile(r"\{([^{}]+)\}", re.S)
        for om in obj_pat.finditer(block_match.group(1)):
            body = om.group(1)
            km = re.search(r"key:\s*'([^']+)'", body)
            if not km:
                continue
            key = km.group(1)
            min_m = re.search(r"\bmin:\s*([-+]?\d+(?:\.\d+)?)", body)
            max_m = re.search(r"\bmax:\s*([-+]?\d+(?:\.\d+)?)", body)
            step_m = re.search(r"\bstep:\s*([-+]?\d+(?:\.\d+)?)", body)
            def_m = re.search(r"\bdefaultValue:\s*([-+]?\d+(?:\.\d+)?)", body)
            unit_m = re.search(r"\bunit:\s*'([^']*)'", body)
            lbl_m = re.search(r"\blabel:\s*'([^']*)'", body)
            if min_m and max_m and step_m and def_m:
                specs[key] = {
                    "key": key,
                    "min": float(min_m.group(1)),
                    "max": float(max_m.group(1)),
                    "step": float(step_m.group(1)),
                    "default": float(def_m.group(1)),
                    "unit": unit_m.group(1) if unit_m else "",
                    "label": lbl_m.group(1) if lbl_m else key,
                }

    defaults: dict[str, Any] = {}
    def_match = re.search(r"export const DEFAULT_PARAMS:\s*SystemParams\s*=\s*\{(.*?)\};", text, re.S)
    if def_match:
        for line in def_match.group(1).splitlines():
            lm = re.match(r"\s*([A-Za-z0-9_]+):\s*([^,]+),?", line.strip())
            if not lm:
                continue
            k, v_raw = lm.group(1), lm.group(2).strip()
            if v_raw in ("true", "false"):
                defaults[k] = v_raw == "true"
            else:
                try:
                    defaults[k] = float(v_raw)
                except ValueError:
                    defaults[k] = v_raw
    return specs, defaults


def check_param_parity(report: AuditReport) -> None:
    fw_params = parse_param_store()
    ui_specs, ui_defaults = parse_params_spec_ts()
    webapi_text = WEB_API_CFG_CPP.read_text(encoding="utf-8")
    esp32_api_text = ESP32_API_TS.read_text(encoding="utf-8")

    if not fw_params:
        report.add("ERROR", "params", "PARAM_STORE_EMPTY", "Failed to parse PARAMS from src/ParamStore.cpp")
        return

    # 1. Verify every UI PARAM_SPECS entry matches Firmware min/max/default & clean FR-42 step
    for key, spec in ui_specs.items():
        fw_name = UI_TO_FW_KEY.get(key, key)
        if fw_name not in fw_params:
            report.add("ERROR", "params", "UI_PHANTOM_SPEC", f"UI PARAM_SPECS '{key}' missing in src/ParamStore.cpp")
            continue
        fw = fw_params[fw_name]
        for field_name in ("min", "max", "default"):
            if not math.isclose(spec[field_name], fw[field_name], abs_tol=1e-4):
                report.add(
                    "ERROR",
                    "params",
                    "PARAM_DRIFT",
                    f"Parameter '{key}' {field_name} drift: UI={spec[field_name]} vs FW={fw[field_name]}",
                )
        step = spec["step"]
        span = spec["max"] - spec["min"]
        quotient = span / step if step > 0 else -1
        if step <= 0 or abs(quotient - round(quotient)) > 1e-5:
            report.add(
                "ERROR",
                "params",
                "PARAM_STEP_FR42",
                f"Parameter '{key}' step={step} does not divide [{spec['min']}, {spec['max']}] cleanly (FR-42)",
            )

    # 2. Verify every UI DEFAULT_PARAMS key maps to a real Firmware parameter & default matches
    for key, ui_val in ui_defaults.items():
        fw_name = UI_TO_FW_KEY.get(key, key)
        if fw_name not in fw_params:
            report.add("ERROR", "params", "UI_PHANTOM_DEFAULT", f"UI DEFAULT_PARAMS '{key}' has no FW parameter")
            continue
        fw_def = fw_params[fw_name]["default"]
        if key == "actuatorNormallyClosed":
            expected: Any = (int(fw_def) == 0)
        elif key == "boilerRelayWired":
            expected = (int(fw_def) == 1)
        elif isinstance(ui_val, bool):
            expected = bool(int(fw_def))
        else:
            expected = fw_def
        if isinstance(ui_val, bool):
            if ui_val != expected:
                report.add("ERROR", "params", "DEFAULT_BOOL_DRIFT", f"'{key}' default UI={ui_val} vs FW={expected}")
        elif isinstance(ui_val, (int, float)) and not math.isclose(float(ui_val), float(expected), abs_tol=1e-4):
            report.add("ERROR", "params", "DEFAULT_NUM_DRIFT", f"'{key}' default UI={ui_val} vs FW={expected}")

    # 3. Classify all Firmware parameters for completeness visibility
    ui_covered_fw = {UI_TO_FW_KEY.get(k, k) for k in set(ui_specs) | set(ui_defaults)}
    missing_by_group: dict[str, list[str]] = {}
    missing_flat: list[dict[str, Any]] = []

    for fw_name, fw in fw_params.items():
        if fw_name in ui_covered_fw or fw_name in INTERNAL_ONLY_PARAMS:
            continue
        api_key = fw["apiKey"]
        in_webapi = f'"{api_key}"' in webapi_text
        in_esp32_api = (api_key in esp32_api_text) or (fw_name in esp32_api_text)
        if not in_esp32_api:
            grp = PARAM_DOMAIN_GROUPS.get(fw_name, "Other Firmware Params")
            label = f"{fw_name} (def={fw['default']:g}, [{fw['min']:g}..{fw['max']:g}])"
            missing_by_group.setdefault(grp, []).append(label)
            missing_flat.append(
                {
                    "name": fw_name,
                    "apiKey": api_key,
                    "inConfigSystemApi": in_webapi,
                    "default": fw["default"],
                    "min": fw["min"],
                    "max": fw["max"],
                    "group": grp,
                }
            )

    if missing_flat:
        grouped_lines = [f"{g}: {', '.join(items)}" for g, items in sorted(missing_by_group.items())]
        report.add(
            "WARN",
            "params",
            "FW_PARAMS_HIDDEN_IN_UI",
            f"{len(missing_flat)}/{len(fw_params)} firmware algorithm/system parameters have no UI readout or Mod Tehnic control",
            " | ".join(grouped_lines),
        )

    report.param_summary = {
        "firmwareTotal": len(fw_params),
        "uiNumericSpecs": len(ui_specs),
        "uiTotalWired": len(ui_covered_fw),
        "internalOnly": sorted(INTERNAL_ONLY_PARAMS),
        "missingInUiCount": len(missing_flat),
        "missingByGroup": missing_by_group,
    }


# ---------------------------------------------------------------------------
# 2. AgentBrowser & Ephemeral Servers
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


def _clean_output(text: str) -> str:
    return "\n".join(
        ln for ln in (text or "").splitlines() if not ln.strip().startswith("[agent-browser]")
    ).strip()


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
        out = _clean_output(proc.stdout)
        err = _clean_output(proc.stderr)
        if check and proc.returncode != 0:
            raise RuntimeError(f"agent-browser {' '.join(args[:3])} failed (rc={proc.returncode}): {err or out}")
        return out

    def open(self, url: str, wait_ms: int = 2500) -> None:
        self.run("open", url)
        if wait_ms > 0:
            self.wait(wait_ms)

    def wait(self, ms: int) -> None:
        self.run("wait", str(int(ms)))

    def set_viewport(self, width: int, height: int) -> None:
        self.run("set", "viewport", str(width), str(height))

    def eval_js(self, js_expr: str) -> Any:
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
        return str(self.eval_js("document.body ? document.body.innerText : ''") or "")

    def wait_for(self, pred: Callable[[], bool], timeout_s: float = 10.0, poll_s: float = 0.4) -> bool:
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            try:
                if pred():
                    return True
            except Exception:
                pass
            time.sleep(poll_s)
        return False

    def clear_logs(self) -> None:
        self.run("console", "--clear", check=False)
        self.run("errors", "--clear", check=False)

    def console_errors(self, ignore: tuple[str, ...] = ("401", "api/auth/me", "favicon")) -> list[str]:
        raw = self.run("console", check=False)
        errs: list[str] = []
        for line in raw.splitlines():
            low = line.lower()
            if not any(t in low for t in ("[error]", "error:", "uncaught", "typeerror", "referenceerror")):
                continue
            if any(p.lower() in low for p in ignore):
                continue
            errs.append(line.strip())
        return errs

    def page_errors(self) -> list[str]:
        raw = self.run("errors", check=False)
        return [ln.strip() for ln in raw.splitlines() if ln.strip() and "no errors" not in ln.lower()]

    def screenshot(self, path: Path, full_page: bool = False) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        args = ["screenshot"]
        if full_page:
            args.append("--full")
        args.append(str(path))
        self.run(*args, check=False)

    def close(self) -> None:
        self.run("close", check=False, timeout=10.0)


class StaticDistServer:
    def __init__(self, directory: Path):
        if not (directory / "index.html").exists():
            raise RuntimeError(f"Missing {directory / 'index.html'} — run `npm run build` first")
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(directory))

        class QuietHandler(handler):  # type: ignore
            def log_message(self, fmt: str, *args: Any) -> None:
                pass

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.port = self.srv.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()


class EphemeralAuditHub:
    """Disposable local sh-hub serving real `cloud-index.html.gz` with a real board snapshot."""

    def __init__(self, snapshot_bundle: dict[str, Any]):
        gz_src = CLOUD_GZ_PATH if CLOUD_GZ_PATH.exists() else ESP32_GZ_PATH
        if not gz_src.exists():
            raise RuntimeError("Missing .pio/build/cloud-index.html.gz (and index.html.gz)")
        sys.path.insert(0, str(HUB_DIR))
        import server as hub_server  # type: ignore
        import crypto_v1  # type: ignore

        self.tmp = tempfile.TemporaryDirectory(prefix="sh_ux_audit_hub_")
        self.data_dir = Path(self.tmp.name)
        (self.data_dir / "ota").mkdir(parents=True, exist_ok=True)
        shutil.copy2(gz_src, self.data_dir / "ota" / "cloud-index.html.gz")
        shutil.copy2(gz_src, self.data_dir / "ota" / "index.html.gz")

        self.srv = hub_server.make_server("127.0.0.1", 0, self.data_dir, admin_token="ux-audit-tok")
        self.port = self.srv.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

        self.email = "ux@local.test"
        self.password = "UxAudit123!"
        cj = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

        def _req(method: str, path: str, body: Any = None, hdrs: dict[str, str] | None = None) -> dict[str, Any]:
            raw = body if isinstance(body, bytes) else (json.dumps(body).encode("utf-8") if body is not None else None)
            headers = dict(hdrs or {})
            if body is not None and not isinstance(body, bytes):
                headers.setdefault("Content-Type", "application/json")
            r = urllib.request.Request(self.base_url + path, data=raw, method=method, headers=headers)
            with opener.open(r, timeout=6) as resp:
                txt = resp.read().decode("utf-8")
                return json.loads(txt) if txt else {}

        try:
            _req("POST", "/api/auth/register", {"email": self.email, "password": self.password, "name": "UX Auditor"})
            dev_meta = snapshot_bundle.get("deviceMeta", {})
            dev_name = str(dev_meta.get("name") or snapshot_bundle.get("configSystem", {}).get("deviceName") or "Olari16")
            fw_ver = str(dev_meta.get("fwVersion") or snapshot_bundle.get("ota", {}).get("currentVersion") or "27.01.02.01")
            lan_ip = str(dev_meta.get("lanIp") or "192.168.1.20")

            start = _req("POST", "/api/device/pair/start", {"mac": "AA:BB:CC:11:22:33", "name": dev_name, "fwVersion": fw_ver, "lanIp": lan_ip})
            claim = _req("POST", "/api/devices/claim", {"code": start["code"], "name": dev_name})
            poll = _req("POST", "/api/device/pair/poll", {"code": start["code"], "claimSecret": start["claimSecret"]})
            self.device_id = claim["device"]["id"]
            dev_token = poll["deviceToken"]

            # Send encrypted heartbeat containing all snapshots
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM
            snaps = snapshot_bundle.get("snapshots", snapshot_bundle)
            hb_payload = {"fwVersion": fw_ver, "lanIp": lan_ip}
            for k in ("zones", "boilerStatus", "diag", "ble", "schedule", "ota", "gasReadings", "events", "configSystem", "bindkeys"):
                if isinstance(snaps.get(k), dict):
                    hb_payload[k] = snaps[k]
            hb_key = bytes.fromhex(crypto_v1.derive_hb_key_hex(dev_token))
            nonce = os.urandom(12)
            aad = f"hb:{self.device_id}:1".encode("utf-8")
            ct = AESGCM(hb_key).encrypt(nonce, json.dumps(hb_payload).encode("utf-8"), aad)
            hb_req = urllib.request.Request(
                self.base_url + "/api/device/heartbeat",
                data=nonce + ct,
                method="POST",
                headers={
                    "Content-Type": "application/octet-stream",
                    "X-SH-Enc": "aes256gcm-v1",
                    "X-SH-Device": self.device_id,
                    "X-SH-Seq": "1",
                    "X-SH-Caps": "cmd-v1",
                },
            )
            with urllib.request.urlopen(hb_req, timeout=6) as resp:
                resp.read()

            # Mark ephemeral QA user email_verified=1 so the unverified-email banner never steals viewport height
            db = getattr(self.srv, "hub_db", None)
            if db is not None:
                with db._lock:
                    try:
                        db._conn.execute("UPDATE users SET email_verified = 1 WHERE email = ?", (self.email,))
                        db._conn.commit()
                    except Exception:
                        pass

            # Seed 24h/5d `device_history` rows if provided in bundle
            hist_rows = snapshot_bundle.get("historyRows")
            if isinstance(hist_rows, list) and hist_rows and db is not None:
                with db._lock:
                    for row in hist_rows:
                        db._conn.execute(
                            """
                            INSERT OR REPLACE INTO device_history
                            (device_id, bucket_ts, z1, z2, z3, z4, z5, z6, z7, z8,
                             h1, h2, h3, h4, h5, h6, h7, h8, outdoor, flags)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                self.device_id,
                                int(row["bucket_ts"]),
                                float(row.get("z1", 0)),
                                float(row.get("z2", 0)),
                                float(row.get("z3", 0)),
                                float(row.get("z4", 0)),
                                float(row.get("z5", 0)),
                                float(row.get("z6", 0)),
                                float(row.get("z7", 0)),
                                float(row.get("z8", 0)),
                                int(row.get("h1", 0)),
                                int(row.get("h2", 0)),
                                int(row.get("h3", 0)),
                                int(row.get("h4", 0)),
                                int(row.get("h5", 0)),
                                int(row.get("h6", 0)),
                                int(row.get("h7", 0)),
                                int(row.get("h8", 0)),
                                float(row.get("outdoor", -99)),
                                int(row.get("flags", 0x80)),
                            ),
                        )
                    db._conn.commit()
        except Exception:
            self.close()
            raise

    def login_browser(self, browser: AgentBrowser) -> None:
        browser.open(self.base_url + "/", wait_ms=1800)
        login_payload = json.dumps({"email": self.email, "password": self.password})
        browser.eval_js(
            f"""
            fetch('/api/auth/login', {{
              method: 'POST',
              headers: {{ 'Content-Type': 'application/json' }},
              credentials: 'same-origin',
              body: JSON.stringify({login_payload})
            }}).then(r => r.status)
            """
        )
        browser.wait(500)
        browser.open(self.base_url + "/", wait_ms=2600)

    def close(self) -> None:
        try:
            self.srv.shutdown()
            self.srv.server_close()
        except Exception:
            pass
        try:
            db = getattr(self.srv, "hub_db", None)
            if db is not None:
                db._conn.close()
        except Exception:
            pass
        try:
            self.tmp.cleanup()
        except Exception:
            pass


def fetch_lan_board_bundle(base_url: str) -> dict[str, Any]:
    base = base_url.rstrip("/")
    routes = {
        "zones": "zones",
        "boilerStatus": "boiler/status",
        "diag": "diag/status",
        "ble": "ble/sensors",
        "schedule": "schedule",
        "ota": "ota/status",
        "gasReadings": "boiler/gas-readings",
        "events": "diag/events",
        "configSystem": "config/system",
    }
    snaps: dict[str, Any] = {}
    try:
        r = requests.get(f"{base}/api/snapshot", timeout=4.5)
        if r.status_code == 200:
            snap = r.json()
            if isinstance(snap, dict):
                snaps.update({k: v for k, v in snap.items() if isinstance(v, dict)})
    except Exception:
        pass
    for key, route in routes.items():
        if key in snaps:
            continue
        try:
            r = requests.get(f"{base}/api/{route}", timeout=4.0)
            if r.status_code == 200:
                snaps[key] = r.json()
        except Exception:
            pass
    return {"snapshots": snaps}


# ---------------------------------------------------------------------------
# 3. Live Data Parity & DOM/SVG Ergonomics Checks
# ---------------------------------------------------------------------------

BANNED_COPY_TOKENS: tuple[tuple[str, str], ...] = (
    ("NaN", "Rendered NaN in visible UI text"),
    ("undefined", "Rendered undefined in visible UI text"),
    ("[object Object]", "Rendered [object Object] in visible UI text"),
    ("g.mysmarthome.cc", "Legacy typo domain g.mysmarthome.cc present in visible text"),
    ("Feedback inteligent", "Removed SmartFeedbackIsland copy reappeared (PB-157)"),
    ("Comparație & istoric 5 zile", "Hardcoded '5 zile' in history island title (PB-157)"),
)


def check_live_data_parity(report: AuditReport, browser: AgentBrowser, truth: dict[str, Any] | None) -> None:
    body = browser.body_text()
    for token, desc in BANNED_COPY_TOKENS:
        if token in body:
            report.add("ERROR", "parity", "CORRUPT_OR_BANNED_TEXT", desc, f"Token '{token}' found in body.innerText")

    if not truth:
        return

    snaps = truth.get("snapshots", truth)
    zones_list = snaps.get("zones", {}).get("zones", [])
    ble_sensors = snaps.get("ble", {}).get("sensors", [])
    boiler = snaps.get("boilerStatus", {})

    ble_hum_by_mac: dict[str, int] = {}
    for s in ble_sensors if isinstance(ble_sensors, list) else []:
        if isinstance(s, dict) and s.get("mac") and isinstance(s.get("hum"), (int, float)) and 1 <= s["hum"] <= 100:
            ble_hum_by_mac[str(s["mac"]).upper()] = int(round(float(s["hum"])))

    zone_truth_out: list[dict[str, Any]] = []
    for z in zones_list if isinstance(zones_list, list) else []:
        if not isinstance(z, dict):
            continue
        name = str(z.get("name") or "").strip()
        temp = z.get("currentTemp") if z.get("currentTemp") is not None else z.get("temp")
        target = z.get("targetTemp") if z.get("targetTemp") is not None else z.get("target")
        online = bool(z.get("sensorOnline", True))
        mac = str(z.get("sensorMac") or z.get("mac") or "").upper()
        hum = z.get("humidity") if isinstance(z.get("humidity"), (int, float)) and z.get("humidity", 0) > 0 else ble_hum_by_mac.get(mac)

        zone_truth_out.append(
            {
                "id": z.get("id"),
                "name": name,
                "temp": temp,
                "target": target,
                "hum": hum,
                "online": online,
                "controlMode": z.get("controlMode", 0),
                "demand": z.get("demand") or z.get("heating"),
                "duty": z.get("dutyCycle") if z.get("dutyCycle") is not None else z.get("duty"),
            }
        )
        if name and name not in body:
            report.add("ERROR", "parity", "ZONE_NAME_MISSING", f"Zone '{name}' from API missing in rendered DOM")
        if online and isinstance(temp, (int, float)) and -30 < float(temp) < 60:
            t_str = f"{float(temp):.1f}"
            if t_str not in body:
                report.add(
                    "ERROR",
                    "parity",
                    "ZONE_TEMP_MISMATCH",
                    f"Zone '{name}' API temp {t_str}°C not found in rendered DOM",
                )
        if online and isinstance(hum, (int, float)) and 1 <= int(round(hum)) <= 100:
            h_str = f"{int(round(hum))}%"
            if h_str not in body:
                report.add(
                    "WARN",
                    "parity",
                    "ZONE_HUM_MISMATCH",
                    f"Zone '{name}' BLE humidity {h_str} not found in rendered DOM",
                )

    # Boiler state truth check (`/api/boiler/status` uses `boiler: "ON"|"OFF"`, `pendingAction`, `boilerCooldownSec`)
    raw_b_state = str(boiler.get("boiler", "")).upper()
    flame = (raw_b_state == "ON") or bool(boiler.get("boilerOn") or boiler.get("flameLit") or boiler.get("heatingActive"))
    pending_action = str(boiler.get("pendingAction", "NONE")).upper()
    cooldown_sec = int(boiler.get("boilerCooldownSec") or 0)
    burn_sec = int((boiler.get("boilerRuntime") or {}).get("currentBurnSec") or 0)
    in_pause = (not flame and cooldown_sec > 0) or bool(boiler.get("inMinPause"))
    interlock = (not flame and pending_action == "ON") or bool(boiler.get("interlockPending"))
    report.live_truth_summary = {
        "location": snaps.get("configSystem", {}).get("location") or boiler.get("location"),
        "outdoorTemp": boiler.get("outdoorTemp"),
        "boilerOn": flame,
        "currentBurnSec": burn_sec,
        "pendingAction": pending_action,
        "boilerCooldownSec": cooldown_sec,
        "inMinPause": in_pause,
        "interlockPending": interlock,
        "away": boiler.get("away"),
        "zones": zone_truth_out,
    }

    if flame and "Oprită" in body and "\nON\n" not in f"\n{body}\n":
        report.add("ERROR", "parity", "BOILER_STATE_MISMATCH", "API reports boiler ON, but UI shows Oprită")
    if not flame and not in_pause and not interlock and "\nON\n" in f"\n{body}\n":
        report.add("ERROR", "parity", "BOILER_FALSE_ON", "API reports boiler OFF, but UI badge shows ON")


DOM_AUDIT_JS = r"""
(() => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scrollW = document.documentElement.scrollWidth;
  const overflowPx = Math.max(0, scrollW - vw);

  const isVisible = (el) => {
    if (!el) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };

  // 1. SVG text clipping check across all visible SVGs (charts, gauges)
  const clippedSvgTexts = [];
  const chartsWithoutLegend = [];
  for (const svg of Array.from(document.querySelectorAll('svg'))) {
    if (!isVisible(svg)) continue;
    const sr = svg.getBoundingClientRect();
    if (sr.width < 80 || sr.height < 45) continue; // skip icons

    for (const txt of Array.from(svg.querySelectorAll('text'))) {
      const label = (txt.textContent || '').trim();
      if (!label || !isVisible(txt)) continue;
      const tr = txt.getBoundingClientRect();
      if (tr.width < 1) continue;
      const clipLeft = sr.left - tr.left;
      const clipRight = tr.right - sr.right;
      const clipTop = sr.top - tr.top;
      const clipBottom = tr.bottom - sr.bottom;
      if (clipLeft > 3 || clipRight > 3 || clipTop > 3 || clipBottom > 3) {
        clippedSvgTexts.push({
          text: label,
          svgSize: `${Math.round(sr.width)}x${Math.round(sr.height)}`,
          clipPx: {
            left: Math.round(clipLeft * 10) / 10,
            right: Math.round(clipRight * 10) / 10,
            top: Math.round(clipTop * 10) / 10,
            bottom: Math.round(clipBottom * 10) / 10,
          },
        });
      }
    }

    // Check chart legend if SVG has >= 2 distinct data paths/bar groups
    const dataPaths = Array.from(svg.querySelectorAll('path, polyline')).filter(p => {
      const d = p.getAttribute('d') || p.getAttribute('points') || '';
      return d.length > 25;
    });
    const barRects = Array.from(svg.querySelectorAll('rect')).filter(r => {
      const w = parseFloat(r.getAttribute('width') || '0');
      const h = parseFloat(r.getAttribute('height') || '0');
      return w > 1 && w < 30 && h >= 2;
    });
    const seriesCount = dataPaths.length + (barRects.length >= 6 ? 1 : 0);
    if (seriesCount >= 2) {
      const card = svg.closest('section, article, div.rounded-2xl, div.rounded-3xl') || svg.parentElement;
      const cardText = card ? (card.innerText || '') : '';
      const hasLegendTokens = /(Cameră|Țintă|Afară|Activ|Temp|Umiditate|AQI|RH\s*%|Ardere)/i.test(cardText);
      if (!hasLegendTokens) {
        chartsWithoutLegend.push({
          svgSize: `${Math.round(sr.width)}x${Math.round(sr.height)}`,
          seriesCount,
        });
      }
    }
  }

  // 2. Small touch targets on mobile (< 34px height on primary buttons)
  const smallButtons = [];
  if (vw <= 430) {
    for (const btn of Array.from(document.querySelectorAll('button'))) {
      if (!isVisible(btn)) continue;
      const r = btn.getBoundingClientRect();
      const txt = (btn.innerText || btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt === '?') continue;
      if (r.height < 28 && r.width < 44) {
        smallButtons.push({ label: txt.slice(0, 32), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
  }

  // 3. Collapsed ZoneCard height & banned 'Valvă'/'Vană' inside individual zone cards
  const tallCollapsedZones = [];
  const bannedZoneTerms = [];
  for (const el of Array.from(document.querySelectorAll('[id^="zone-card-"], article, section, div'))) {
    const txt = (el.innerText || '').trim();
    if (!/^Z[1-8]\b/.test(txt)) continue;
    if ((txt.match(/\bZ[1-8]\b/g) || []).length !== 1) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 250 || r.height < 40 || r.height > 600) continue;
    // Skip outer wrapper if a direct child already wraps the full zone card
    const childHasFullZone = Array.from(el.children).some(ch => {
      const cr = ch.getBoundingClientRect();
      return cr.width >= 250 && cr.height >= 40 && /^Z[1-8]\b/.test((ch.innerText || '').trim());
    });
    if (childHasFullZone) continue;
    const isExpanded = /Țintă|Activ azi|Grafic 24/i.test(txt);
    if (!isExpanded && vw <= 430 && r.height > 124) {
      tallCollapsedZones.push({ preview: txt.split('\n').slice(0, 2).join(' '), heightPx: Math.round(r.height) });
    }
    if (/\b(Valvă|Vană)\b/.test(txt)) {
      bannedZoneTerms.push(txt.split('\n')[0].slice(0, 40));
    }
  }

  // 4. Truncated single-line text without AutoScrollText marquee (`scrollWidth > clientWidth + 3`)
  const truncatedTexts = [];
  if (vw <= 430) {
    for (const el of Array.from(document.querySelectorAll('span, div, p'))) {
      if (!isVisible(el) || el.children.length > 2) continue;
      const st = window.getComputedStyle(el);
      if (st.overflowX !== 'hidden' && st.textOverflow !== 'ellipsis') continue;
      if (el.dataset && el.dataset.marquee) continue;
      if ((el.className || '').toString().includes('animate-')) continue;
      if (el.scrollWidth > el.clientWidth + 4 && el.clientWidth > 40) {
        const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (t.length >= 8) {
          truncatedTexts.push({ text: t.slice(0, 56), clientW: Math.round(el.clientWidth), scrollW: Math.round(el.scrollWidth) });
        }
      }
    }
  }

  return {
    vw,
    vh,
    scrollW,
    overflowPx,
    clippedSvgTexts,
    chartsWithoutLegend,
    smallButtons: smallButtons.slice(0, 8),
    tallCollapsedZones: tallCollapsedZones.slice(0, 4),
    bannedZoneTerms: Array.from(new Set(bannedZoneTerms)),
    truncatedTexts: truncatedTexts.slice(0, 6),
  };
})()
"""


def _run_dom_probe(report: AuditReport, browser: AgentBrowser, stage_label: str) -> None:
    res = browser.eval_js(DOM_AUDIT_JS)
    if not isinstance(res, dict):
        return
    if res.get("overflowPx", 0) > 1:
        report.add(
            "ERROR",
            "dom-svg",
            "HORIZONTAL_OVERFLOW",
            f"[{stage_label}] Horizontal overflow: scrollWidth={res['scrollW']}px > viewport={res['vw']}px",
        )
    for clip in res.get("clippedSvgTexts", []):
        report.add(
            "ERROR",
            "dom-svg",
            "SVG_TEXT_CLIPPED",
            f"[{stage_label}] SVG text '{clip['text']}' clipped outside SVG ({clip['svgSize']})",
            json.dumps(clip["clipPx"]),
        )
    for miss in res.get("chartsWithoutLegend", []):
        report.add(
            "WARN",
            "dom-svg",
            "CHART_LEGEND_MISSING",
            f"[{stage_label}] Multi-series SVG ({miss['svgSize']}, series={miss['seriesCount']}) lacks visible legend labels",
        )
    for tz in res.get("tallCollapsedZones", []):
        report.add(
            "WARN",
            "dom-svg",
            "TALL_COLLAPSED_ZONECARD",
            f"[{stage_label}] Collapsed ZoneCard exceeds 124px slim budget ({tz['heightPx']}px): {tz['preview']}",
        )
    for bt in res.get("bannedZoneTerms", []):
        report.add(
            "WARN",
            "dom-svg",
            "ZONE_VALVE_JARGON",
            f"[{stage_label}] Banned term 'Valvă'/'Vană' found inside ZoneCard ({bt}) — use 'Activ'",
        )
    for tt in res.get("truncatedTexts", []):
        report.add(
            "WARN",
            "dom-svg",
            "TEXT_TRUNCATED_390PX",
            f"[{stage_label}] Text clipped on 390px ({tt['scrollW']}px > {tt['clientW']}px): '{tt['text']}'",
        )
    if stage_label == "mobile-collapsed":
        for sb in res.get("smallButtons", []):
            report.add(
                "INFO",
                "dom-svg",
                "SMALL_TAP_TARGET",
                f"[{stage_label}] Compact button '{sb['label']}' is {sb['w']}x{sb['h']}px (<28px tall)",
            )


def expand_and_audit_surfaces(
    report: AuditReport,
    browser: AgentBrowser,
    shots_dir: Path | None,
) -> None:
    browser.set_viewport(390, 844)
    browser.wait(900)
    browser.clear_logs()

    # Stage 1: Collapsed mobile home screen (the 3-second homeowner view)
    _run_dom_probe(report, browser, "mobile-collapsed")
    if shots_dir:
        p1 = shots_dir / "01_panou_collapsed.png"
        browser.screenshot(p1)
        report.screenshots.append(str(p1))

    # Stage 2: Expand WeatherIsland (outdoor temp, AQI sub-card, -12h | Acum | +12h 24h chart)
    toggled_weather = browser.eval_js(
        """
        (() => {
          const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
          const w = btns.find(b => /Afară|\\d{2}:\\d{2}/.test(b.innerText || '') && (b.getBoundingClientRect().top < 220));
          if (w) { w.click(); return true; }
          return false;
        })()
        """
    )
    if toggled_weather:
        browser.wait(1200)
        # Measure AQI advice sub-card height vs 844px viewport
        aqi_box = browser.eval_js(
            """
            (() => {
              const els = Array.from(document.querySelectorAll('div, section'));
              const hit = els.find(e => /AQI|PM2\\.5/.test(e.innerText || '') && e.getBoundingClientRect().height > 30 && e.getBoundingClientRect().height < 400 && e.querySelectorAll('svg').length <= 2);
              if (!hit) return null;
              const r = hit.getBoundingClientRect();
              return { heightPx: Math.round(r.height), ratio: Math.round((r.height / window.innerHeight) * 100) };
            })()
            """
        )
        if isinstance(aqi_box, dict) and aqi_box.get("ratio", 0) > 30:
            report.add(
                "WARN",
                "dom-svg",
                "OVERSIZED_SUBBANNER",
                f"Weather/AQI sub-box occupies {aqi_box['ratio']}% ({aqi_box['heightPx']}px) of 844px mobile viewport (>30%)",
            )
        _run_dom_probe(report, browser, "mobile-weather-expanded")
        if shots_dir:
            p2 = shots_dir / "02_weather_expanded.png"
            browser.screenshot(p2)
            report.screenshots.append(str(p2))
        # Collapse WeatherIsland back so ZoneCard fits cleanly
        browser.eval_js(
            """
            (() => {
              const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
              const w = btns.find(b => /Ora sistem|Târgu Jiu|Otopeni|București/i.test(b.innerText || '') || (b.getBoundingClientRect().top < 170 && /\\d{2}:\\d{2}/.test(b.innerText || '')));
              if (w) w.click();
            })()
            """
        )
        browser.wait(450)

    # Stage 3: Expand first ZoneCard + its 24h chart (`Grafic 24 h`)
    expanded_zone = browser.eval_js(
        """
        (() => {
          const cards = Array.from(document.querySelectorAll('button, [role="button"], div'));
          const z = cards.find(el => /\\bZ1\\b/.test(el.innerText || '') && el.getBoundingClientRect().height >= 55 && el.getBoundingClientRect().height <= 140);
          if (z) { z.click(); return true; }
          return false;
        })()
        """
    )
    if expanded_zone:
        browser.wait(500)
        browser.eval_js(
            """
            (() => {
              const btn = Array.from(document.querySelectorAll('button')).find(b => /Grafic 24/i.test(b.innerText || ''));
              if (btn) btn.click();
            })()
            """
        )
        browser.wait(700)
        _run_dom_probe(report, browser, "mobile-zone-chart")
        if shots_dir:
            p3 = shots_dir / "03_zone_chart_expanded.png"
            browser.screenshot(p3)
            report.screenshots.append(str(p3))

    # Stage 4: Expand `Comparație & istoric` (and test RH % toggle) + `Stare sistem`
    browser.eval_js(
        """
        (() => {
          for (const label of ['Comparație & istoric', 'Stare sistem']) {
            const btn = Array.from(document.querySelectorAll('button, [role="button"]')).find(b => (b.innerText || '').includes(label));
            if (btn && btn.getAttribute('aria-expanded') !== 'true') btn.click();
          }
        })()
        """
    )
    browser.wait(700)
    browser.eval_js(
        """
        (() => {
          const h = Array.from(document.querySelectorAll('h2, h3, button, section, div')).find(
            e => (e.innerText || '').trim().startsWith('Comparație & istoric')
          );
          if (h) {
            const top = h.getBoundingClientRect().top + window.scrollY - 12;
            window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
          } else {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
          }
        })()
        """
    )
    browser.wait(450)
    _run_dom_probe(report, browser, "mobile-global-history")
    # Toggle RH % on global history if available to audit RH % SVG scale/clipping too
    toggled_rh = browser.eval_js(
        """
        (() => {
          const btns = Array.from(document.querySelectorAll('button')).filter(b => /^RH\\s*%$/i.test((b.innerText || '').trim()));
          if (btns.length > 0) { btns[btns.length - 1].click(); return true; }
          return false;
        })()
        """
    )
    if toggled_rh:
        browser.wait(450)
        _run_dom_probe(report, browser, "mobile-global-history-rh")
    if shots_dir:
        p4 = shots_dir / "04_history_and_system.png"
        browser.screenshot(p4)
        report.screenshots.append(str(p4))

    # Desktop layout overflow & SVG check (1440x900)
    browser.set_viewport(1440, 900)
    browser.wait(600)
    _run_dom_probe(report, browser, "desktop-1440x900")

    # Check console / uncaught JS errors across the whole interactive session
    for pe in browser.page_errors():
        report.add("ERROR", "dom-svg", "PAGE_JS_ERROR", f"Uncaught page error: {pe}")
    for ce in browser.console_errors():
        report.add("ERROR", "dom-svg", "CONSOLE_ERROR", f"Browser console error: {ce}")


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description="Deterministic UX, Data Parity & Parameter Completeness Auditor")
    ap.add_argument("--url", default="http://192.168.1.20", help="Live board URL (read-only, default: http://192.168.1.20)")
    ap.add_argument("--sim", action="store_true", help="Audit local dist/?sim=1 in an ephemeral static server")
    ap.add_argument("--cloud-snapshot", type=Path, help="Audit real cloud-index.html.gz in an ephemeral Hub using a snapshot JSON")
    ap.add_argument("--cloud-from-ip", help="Fetch read-only snapshots from board IP and audit inside ephemeral cloud-full Hub")
    ap.add_argument("--params-only", action="store_true", help="Run only static ParamStore <-> Webapp parity check")
    ap.add_argument("--shots-dir", type=Path, help="Directory to save 390x844 PNG screenshots for sh-ux-critic")
    ap.add_argument("--json-out", type=Path, help="Write full structured JSON audit report to path")
    args = ap.parse_args()

    t0 = time.time()
    mode = (
        "params-only"
        if args.params_only
        else "cloud-snapshot"
        if args.cloud_snapshot
        else "cloud-from-ip"
        if args.cloud_from_ip
        else "sim"
        if args.sim
        else "live-url"
    )
    report = AuditReport(target_mode=mode, target_url=args.url)

    # Layer 1A: Always run static firmware <-> UI parameter parity check
    check_param_parity(report)

    if not args.params_only:
        browser = AgentBrowser()
        static_srv: StaticDistServer | None = None
        eph_hub: EphemeralAuditHub | None = None
        truth_bundle: dict[str, Any] | None = None
        try:
            if args.cloud_snapshot:
                truth_bundle = json.loads(args.cloud_snapshot.read_text(encoding="utf-8"))
                eph_hub = EphemeralAuditHub(truth_bundle)
                report.target_url = eph_hub.base_url
                browser.set_viewport(390, 844)
                eph_hub.login_browser(browser)
            elif args.cloud_from_ip:
                truth_bundle = fetch_lan_board_bundle(f"http://{args.cloud_from_ip}")
                eph_hub = EphemeralAuditHub(truth_bundle)
                report.target_url = eph_hub.base_url
                browser.set_viewport(390, 844)
                eph_hub.login_browser(browser)
            elif args.sim:
                static_srv = StaticDistServer(DIST_DIR)
                report.target_url = f"{static_srv.base_url}/?sim=1"
                browser.set_viewport(390, 844)
                browser.open(report.target_url, wait_ms=2200)
            else:
                truth_bundle = fetch_lan_board_bundle(args.url)
                browser.set_viewport(390, 844)
                browser.open(args.url.rstrip("/") + "/", wait_ms=2800)

            # Wait briefly for live snapshot hydration
            browser.wait_for(lambda: "MySmartHome" in browser.body_text() or "Starea centralei" in browser.body_text(), timeout_s=8.0)
            check_live_data_parity(report, browser, truth_bundle)
            expand_and_audit_surfaces(report, browser, args.shots_dir)
        finally:
            browser.close()
            if static_srv:
                static_srv.close()
            if eph_hub:
                eph_hub.close()

    report.duration_sec = round(time.time() - t0, 2)

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(
            json.dumps(
                {
                    "targetMode": report.target_mode,
                    "targetUrl": report.target_url,
                    "durationSec": report.duration_sec,
                    "errors": report.error_count,
                    "warnings": report.warn_count,
                    "paramSummary": report.param_summary,
                    "liveTruthSummary": report.live_truth_summary,
                    "screenshots": report.screenshots,
                    "findings": [asdict(f) for f in report.findings],
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

    ps = report.param_summary
    print(
        f"[sh_ux_audit] mode={report.target_mode} url={report.target_url} "
        f"time={report.duration_sec:.1f}s | ERRORS={report.error_count} WARNS={report.warn_count}"
    )
    if ps:
        print(
            f"[params] FW={ps.get('firmwareTotal')} | UI wired={ps.get('uiTotalWired')} "
            f"(PARAM_SPECS={ps.get('uiNumericSpecs')}) | Internal={len(ps.get('internalOnly', []))} "
            f"| Hidden in UI={ps.get('missingInUiCount')}"
        )
    for f in report.findings:
        prefix = f"[{f.severity}] ({f.category}:{f.code})"
        print(f"  {prefix} {f.message}")
        if f.detail:
            print(f"      -> {f.detail[:240]}{'...' if len(f.detail) > 240 else ''}")
    if report.screenshots:
        print(f"[shots] Saved {len(report.screenshots)} mobile 390x844 screenshots to {args.shots_dir}")

    return 1 if report.error_count > 0 else 0


if __name__ == "__main__":
    sys.exit(main())

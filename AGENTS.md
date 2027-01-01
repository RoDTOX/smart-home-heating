# AGENTS.md

Agent instructions for `smart-heating` (<https://agents.md>).

## 1. Mission

Autonomous multi-zone underfloor heating firmware — **install once, calibrate once, forget it**.

- **HW:** ESP32-WROOM-32E on ESP32-Relay X4 V1.1 (`192.168.1.20`).
- **I/O:** Xiaomi BLE sensors (NimBLE passive), Open-Meteo outdoor temp -> 230V NC actuators (relays), optional GPA pump (relay 4), gas boiler ON/OFF via 433.92 MHz OOK.
- **Interface:** Headless REST/JSON API + CLI ([`tools/sh_esp_cli.py`](tools/sh_esp_cli.py)); UI is secondary.
- **Config, not hardcoded:** Reference install (Immergas Victrix Tera 24, 7 circuits -> 3 zones) must stay configurable.

## 2. Migration Plan

Steps 1–14 in [`docs/architecture.md`](docs/architecture.md) §18, status in [`docs/plan.md`](docs/plan.md). **One step at a time** (AR-19) on a branch: code + tests together -> pass §4 -> owner board test -> next step. Phase tags: `[now]` (1–13), `[phase 4]` (14), `[later]`/`[nice to have]` (>14).

Do not add features outside the current step (no cloud/SaaS/fleet/shop/HA/kiosk unless in step). EU compliance ([`docs/compliance.md`](docs/compliance.md)) becomes a requirement only through §5.

## 3. Engineering Rules

- **Smallest change; reuse existing modules.** No new libraries without user confirmation (vendored: `ArduinoJson`, `NimBLE-Arduino`).
- **Never cut safety corners** (defaults/ranges only in requirements §6; cite ID + parameter, never numbers):
  - actuator opening interlock `interlockDelay` before boiler ON (FR-2)
  - overrun: last open valve stays open while boiler ON/`PENDING_OFF` and for `overrun` after lit flame (FR-3)
  - burner anti-short-cycling `burnerMinRun` / `burnerMinPause` on every ON/OFF source (FR-4)
  - frost protection below `frostTemp`, every zone, every mode (FR-16.1)
  - sensor loss: fallback duty after `sensorTimeout` + DTC-101 (FR-51)
  - safe boot: all valves closed, one boiler OFF, warm-up before heating (NFR-1.4)
- **Resources:** NVS writes only on change, non-blocking `loop()`, bounded buffers, no heap growth, firmware <= 1 814 528 B (`partitions_sh.csv` 1 835 008 B OTA slot minus 20 KB margin, NFR-2.8).
- **Single Source of Truth / Zero orphan files:** No `notes.md`, `todo.md`, `spec.md`, or `.scratch/`. Canonical files:
  - Defects -> [`docs/problems.md`](docs/problems.md) (`PB-n`)
  - Tasks/migration -> [`docs/plan.md`](docs/plan.md) (session checklist: `.agent/plan.md`)
  - ADRs -> [`.agent/memory-bank/decisions.md`](.agent/memory-bank/decisions.md)
  - History -> [`docs/changelog.md`](docs/changelog.md)
- **Naming:** Project tools/scripts start with `sh_` (`tools/sh_*.py`); agents/skills start with `sh-`. One-offs go to scratchpad, not repo.
- **Versioning & OTA:** Use 4-part year-safe `YY.MM.DD.NN` for both FW and UI (never hardcode a leading digit on `MM.DD.NN` — breaks OTA on Jan 1 rollover; `shParseVersionQuad` on deployed boards accepts at most 4 numeric parts). Distinguish FW vs UI via separate fields/labels (`fw-`/`ui-`). Keep UI-only OTA strictly gated on `manifest.version == APP_VERSION` + ECDSA-signed UI SHA-256 diff (never downgrade, no FW flash/reboot). Non-critical `autoInstall` (default `true`, NVS v2 `0xA8`) runs strictly when `maintenance.canStartOta()` is `true` (never interrupts heating); `POST /api/ota/abort` cancels `WaitingBoilerOff` or `Downloading` (`Update.abort()` / remove `.tmp`) and is refused once `Update.end(true)` / `Rebooting` starts.
- **UI upload limit sync (`PAGE_MAX_BYTES`) & `413` safety:** Keep the `286 720 B` (`280 KB`, `PB-143`) limit synchronized across `src/WebApi.cpp` (`PAGE_MAX_BYTES`), `tools/sh_tests/t_webassets.py` (`MAX_PAGE`), `docs/requirements_and_features.md` (`FR-8.6`), and `webapp/AGENTS.md`. Preserve the `Content-Length` pre-check in `handleWebUpdateUpload()` so rejected `413` uploads never delete the existing `/index.html.gz` (`SWE.5-TC38.2`).
- **Real TPI duty capping (`PB-146`):** Any duty cap (`SolarThrottle`, `DTC-202` 20% fail-safe) must be passed into `ZoneController::evaluateTpi(..., maxDutyCap)` so the actual `demand` pulse matches the reported duty; never cap `FR-16.1` frost protection.
- **Relay-less zone safety (`PB-158`):** `ZoneControlMode` (`0=valve`, `1=monitor`, `2=bypass`, `ZoneRecordV6`) allows `relayPin == 0` up to `MAX_ZONES`. Guard every GPIO/relay call against `relayPin == 0`; keep `MONITOR` strictly zero-demand/zero-frost; keep `BYPASS` at 0 s interlock, never overrun keeper, safe `demand=false` on sensor loss + `DTC-101` (never fallback duty), and gate Relay 4 GPA pump on `bypassNeedsPump`.

## 4. Verification Before Flashing

Run via `sh-verify-firmware` (full rules in [`docs/process.md`](docs/process.md)):

1. `pio run` builds clean.
2. `python tools/sh_process_check.py` has 0 ERROR (`KNOWN` = tracked open `PB-n`).
3. Test review (full mode): `sh-test-reviewer` finds 0 FINDING; tests written first by `sh-test-writer` and failed on old firmware.
4. `sh-code-reviewer` (full) + `sh-safety-reviewer` (full, or light if §3 safety touched) find 0 FINDING/BLOCKER when `src/`, `include/`, `web/`, or `platformio.ini` changed.
5. `python tools/sh_test_system.py` passes on board.
6. `python tools/sh_process_check.py board` has 0 ERROR.
7. Inspect own `git diff` for debug leftovers and §3 safety list.

Flash allowed once 1–4 pass; one firmware session at a time. Unfixed findings become `PB-n` in [`docs/problems.md`](docs/problems.md).

## 5. Workflow

- Explain *why* briefly, keep tasks atomic, ask if ambiguity > 10%, update [`docs/changelog.md`](docs/changelog.md) + `.agent/memory-bank/activeContext.md` on completion.
- **Owner's chain (`sh-change`):** log -> requirement -> tests first -> code -> gates -> commit -> board. Concise micro-plan (3–5 bullets) + approval before non-trivial work; checkpoint every ~10 tool calls or 10 min (`tools/sh_cost_guard.py`). Modes: **light** default (`sh-safety-reviewer` only when §3 safety touched); **full** on request / pre-release.
- **Tests & hooks:** Unclear test/req goes to owner; never edit tests to pass. `sh_chain_guard.py` / `tools/sh_chain.py` + `.githooks/commit-msg` (`git config core.hooksPath .githooks`; owner bypass `SH_HOOK_SKIP=owner`) enforce phase, test freeze, `Safety-Reviewed:` trailer on safety files, and ban `Co-Authored-By` / "Generated with".
- **Git:** Commit on work branch inside `sh-change` after gates pass; outside chain only on request. **Push, PR, and `main` only on explicit request.** Deletions need confirmation.
- **Cost & visibility:** Plain description per shell call; edit source with `Edit` (not inline python patches); read by section (`Grep` + line range), never whole docs; filter verbose outputs (<= 30 lines) or use `context-mode`; never poll background agents; run long commands (`pio run`, OTA, system test) in background and state expected duration; never `--help` flash/write tools (read script).
- **Append-only logs:** `docs/changelog.md`, `docs/problems.md`, `docs/acceptance.md`, `.agent/memory-bank/decisions.md` (old entries move to `docs/archive/`). `activeContext.md` holds current state + next only.
- **Model tiers:** Safety/cross-module design -> strong/high; other code/tests/docs -> medium; lookups/board check/git/records -> light/low.

## 6. Language & Skills

- **Language:** Code, API, logs, docs in English; chat in Romanian, concise.
- **Domain/triage refs:** [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md), [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md), [`docs/agents/domain.md`](docs/agents/domain.md) (`docs/requirements_and_features.md` §2, `docs/architecture.md`, `.agent/memory-bank/decisions.md`).

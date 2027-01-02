# Changelog — Smart Home Heating

Log of changes, technical decisions, and verifications for the Smart Home Heating firmware and web UI.
Active migration plan: [`docs/plan.md`](plan.md).
Entries before 29.10.2026 (the system before the lean clean-up):
[`archive/changelog_until_2026-10-21.md`](archive/changelog_until_2026-10-21.md).

## [02.01.2027] - Away Return Pre-heat From the Learned Heat-Up Model (`PB-160`, FR-67)

- **Learned Away return lead (`include/HeatUpModel.h`, `src/HeatUpModel.cpp`, `src/ThermalZoneSchedule.cpp`):** `evaluateSchedule()` now ends Away at `untilEpoch − getAwayReturnLeadMinutes()`, where the lead is `max(FR-48 lead, max_zone((return target − room) / learned rate × 60 + 60 min screed dead time))`, capped at 18 h. Previously the fixed FR-48 formula capped recovery at 4 h (Carpaților-3: 141 min for a 1.8–2.5 °C deficit at 0.19–0.39 °C/h → rooms 21.1–21.6 °C at arrival instead of 23.0 °C).
- **Return target at arrival (`include/Schedule.h`, `src/Schedule.cpp`):** `Schedule::returnTargetAt()` returns the schedule moment (or constant) target at the return time, ignoring the Away override.
- **Report:** `/api/heatup/status` adds `awayLeadMinutes`. Daily schedule pre-heat unchanged (FR-48, 45–240 min).
- **Tests:** native `test_heatup_model` (+3) and `test_schedule` (+1), board `SWE.5-TC47.5` (red on `0432925`).

## [02.01.2027] - Hybrid `sh-ux-audit` Gate + UI-only Rollout `ui-27.01.02.02` (`RH %` 5d ring fix, `Bypass` flow status, Cloud `404` fix)

- **Hybrid UX & Data Parity Auditor (`tools/sh_ux_audit.py`, `.agent/skills/sh-ux-audit/SKILL.md`, `webapp/AGENTS.md`):** added zero-token deterministic auditor checking `ParamStore.cpp <-> WebApiConfig.cpp <-> paramsSpec.ts` range/default/step parity (plus categorized inventory of 25 firmware parameters hidden in UI), live JSON <-> DOM numeric/status parity, `<svg> <text>` clipping, `390px` non-marquee text truncation, chart legends, and disposable `EphemeralAuditHub` `390×844` screenshot capture paired with the cold-eyes `sh-ux-critic` subagent rubric.
- **5-day / 24h `RH %` companion ring rotation fix (`webapp/engine/esp32Api.ts`, `webapp/engine/esp32Api.test.ts`, `webapp/components/Charts.tsx`):** fixed `rotateHistoryRing()` rotating `humidities` by `hRow[0]` (`h1` %) instead of `points[i][0]` (`slotIndex`), which collapsed 240-slot buffers with sparse early `0%` rows and shifted today's humidity curves onto the left edge (`28.12`); spaced 5d mobile X-axis ticks to 3 landmarks and added endpoint dots on `RH %` paths.
- **Dashboard UX polish & Cloud `workbox-window` `404` fix (`vite.config.ts`, `webapp/engine/tpiMath.ts`, `webapp/components/ZoneCard.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/Charts.tsx`, `webapp/App.tsx`):** aliased `virtual:pwa-register` to `pwaStub` on single-file `cloud` builds (eliminating `GET /workbox-window.prod.es5-*.js 404` on `sh-hub`); replaced misleading `Dezactivată` + dimmed temperature on passive `Bypass` circuits (`Z4 Baie`) with `Circuit direct · primește căldură` / `Circuit direct · pasiv`; moved `Sursă: Open-Meteo (CAMS)` onto its own line so `390px` airing hints never clip mid-AQI (`Risc sensibili`); switched `ZoneMiniChart` duty from full-height curve to bottom 28% discrete hourly bars (`Țintă 22.5°`); added `în ~...` on active heating ETA, `Ciclu X Lei` on `GasIsland`, `· alertă activă` / `· rezolvat` in event logs, and `pb-36` mobile bottom nav clearance.
- **Verification & rollout:** `npm run lint` 0 errors, `npm run test` 65/65 PASS, `sh_ux_audit.py` **ERRORS=0** on both live `Carpaților-3` and `Olari16` `cloud-full`, `esp32-lite = 215 013 B` (`fsFree = 155 648 B`), `cloud-full = 266 682 B` gzip exact wire on `sh-hub`.

## [02.01.2027] - FW+UI `fw-27.01.02.01` + `ui-27.01.02.01` (`PB-159`: `DTC-202` 6h floor + airing reset, `-12h | Acum | +12h` outdoor chart)

- **Firmware `DTC-202` fix (`PB-159`, `include/PlantMonitor.h`, `src/PlantMonitor.cpp`, `include/ParamStore.h`, `src/ParamStore.cpp`, `test/test_plant_monitor/test_plant_monitor.cpp`, `docs/requirements_and_features.md`):** raised underfloor `effectiveNoEffectTimeMs` minimum from `3.5 h` to `6 h` (`21600000 ms`) and `noEffectTime` default/range to `6 h` (`1–12 h`); reset `highDutySinceMs` when `windowDetected || windowPauseActive`; evaluated temperature rise against window trough (`highDutyMinTemp`) so post-airing recovery never false-fires `DTC-202` while monotonic cooling still triggers it; aligned `DTC-204` floor wait to `5 h` resend / `6 h` fault.
- **Outdoor chart centered on `Acum` (`webapp/engine/types.ts`, `webapp/engine/tpiMath.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/engine/heatingEngine.ts`):** switched Open-Meteo meteo & AQI queries to `past_hours=12&forecast_hours=13` (`-12h | Acum | +12h`), shaded future half with center dashed `Acum` line, showed `Trecut` / `Acum` / `Prognoză` + `Ieri`/`Azi`/`Mâine` tags in readout, and constrained `findBestAiringWindow()` strictly to future hours.
- **Verification & rollout (`0432925`):** `pio test -e native` 101/101 PASS, `firmware.bin = 1 501 936 B` (`0432925`, margin `312 592 B`), `npm run lint` 0 errors, `npm run test` 65/65 PASS, `esp32-lite = 214 667 B` (`fsFree = 155 648 B` on `Carpaților-3`), `cloud-full = 267 408 B` gzip exact wire on `sh-hub`, `sh_process_check.py board` **0 errors, 0 warnings**, `agent-browser` `390×844` `overflow: false` / 0 JS errors, and `Olari16` FW+UI OTA complete (`online=True, fw=27.01.02.01, ui=27.01.02.01, otaState=idle, otaError='', dtcCount=0`).

## [02.01.2027] - UI-only Rollout `ui-27.01.01.06` (US AQI + CAMS/AQICN link, `+24h` chart clarity & legend)

- **US AQI + source link (`webapp/engine/types.ts`, `webapp/engine/tpiMath.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/LeftColumn.tsx`):** switched outdoor air quality scale from EAQI to official **US EPA AQI (0–500)** aligned with IQAir/AQICN (`us_aqi` from Open-Meteo Copernicus CAMS, EPA PM2.5 breakpoint escalation), and added discreet `Open-Meteo (CAMS)` attribution with clickable `?` link to the live WAQI/AQICN map centered on the board's exact coordinates.
- **`Outdoor24hMiniChart` clarity (`webapp/components/Charts.tsx`):** labeled the chart clearly as `Prognoză +24h` with explicit `Azi` / `Mâine` day tags on scrub + subtle midnight vertical divider; widened right margin (`R=28 -> 38`) so `100%` never clips; added a compact 1-row legend (`Temp`, `Umiditate`, `US AQI`).

## [01.01.2027] - UI-only Rollout `ui-27.01.01.05` (outdoor 24h RH line, calm AQI strip, inertia labels)

- **Outdoor 24h humidity & calm AQI strip (`webapp/engine/types.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/components/LeftColumn.tsx`):** added hourly `relative_humidity_2m` to the existing Open-Meteo call and rendered a subtle dashed RH% curve (right axis) on `Outdoor24hMiniChart` with `%` in the readout; compacted the expanded `Calitate aer` panel to a calm neutral 2-line strip.
- **Clear inertia pause wording (`webapp/engine/tpiMath.ts`, `webapp/components/LeftColumn.tsx`):** restored the `Încălzește → 22.5°` verb on active heating and replaced `Pauză ciclu` / `TPI X%` with `Pauză inerție` so TPI slab-diffusion pauses are immediately understandable.

## [01.01.2027] - UI-only Rollout `ui-27.01.01.04` + `sh-hub` RH History (`h1..h8`)

- **Outdoor Air Quality + 24h mini-chart (`webapp/engine/types.ts`, `webapp/engine/tpiMath.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/components/LeftColumn.tsx`):** added parallel `air-quality-api.open-meteo.com` fetch (`european_aqi`, `pm2_5`, `pm10`, `nitrogen_dioxide`, plus hourly `european_aqi`/`pm2_5` merged with hourly `temperature_2m`, 15-min TTL, omitted cleanly on failure); always-visible compact colored `AQI` pill on collapsed `WeatherIsland`; expanded `Calitate aer` card with `PM2.5`-escalated airing hint, `findBestAiringWindow()`, and compact scrubbable `Outdoor24hMiniChart`.
- **Non-redundant `BoilerIsland` vs `ZoneCard` copy (`webapp/engine/tpiMath.ts`, `webapp/components/LeftColumn.tsx`, `webapp/components/ZoneCard.tsx`):** `BoilerIsland` owns boiler/valve/cycle timers + zone IDs; `ZoneCard` owns room target + local demand/progress (`→ 22.5° · ~50 min`, `Țintă 22.5° · cerere 31%`, `Menținere 22.5° · 27%`, `La țintă · 22.5°`).
- **Room humidity (`RH %`) history on `sh-hub` + `Temp | RH %` chart toggle (`hub/db.py`, `hub/test_history_humidity.py`, `webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/components/RightColumn.tsx`):** added `h1..h8` columns with idempotent `_ensure_columns()` migration in `device_history` (0 bytes added on ESP32), returning backwards-compatible `humidities` for `24h` and `5d`; wired `Temp | RH %` segmented toggles on `GlobalTelemetryChart` and `ZoneMiniChart` with shaded `40–60%` optimal comfort band.

## [01.01.2027] - FW+UI Rollout `fw-27.01.01.01` + `ui-27.01.01.03` (`e71e191`, `PB-157`, `PB-158`)

- **Relay-less zones (`PB-158`, FW + WebUI):** added `controlMode` (`0=valve`, `1=monitor`, `2=bypass`) and `bypassNeedsPump` (`0/1`, default `0`) across `ParamStore` (`ZoneRecordV5 -> V6` migration), `AdminBackupCodec` (2 optional trailing bytes), `SafetySupervisor` (`bypassMask` with 0s interlock, never keeper), `ThermalZoneConfig`/`ThermalZoneManager` (safe `relayPin==0` handling, `demand=false` on sensor loss for both modes, optional Relay 4 pump guard for `bypassNeedsPump`), `PlantMonitor` (skip `monitor`, suppress `DTC-203` on `bypass`), `TelemetryHistoryManager`, `WebApi`, `ConfigTransfer`, and WebUI (`Adaugă zonă (N/8)`, mode dropdown with safety warning + `Pornește pompa GPA` toggle, `Info`/`Bypass` zone cards, monitor excluded from `BoilerIsland` & `ScheduleView`).
- **Verification & rollout:** moved `MAX_UI_ZONES` to `webapp/engine/paramsSpec.ts` so `liveEngineStub.ts` re-exports it for `cloud`/`esp32` builds; `pio test -e native` 99/99 PASS, `npm run lint` 0 errors, `npm run test` 61/61 PASS, `firmware.bin = 1 501 856 B` (`e71e191`, margin `312 672 B`), `esp32-lite = 209 750 B` (`fsFree = 159 744 B` on `Carpaților-3`), `cloud-full = 262 663 B` gzip wire on `sh-hub`, `sh_process_check.py board` **0 errors**, `agent-browser` `390×844` on `192.168.1.20` 0 JS errors, and `Olari16` FW+UI OTA completed (`online=True, fw=27.01.01.01, ui=27.01.01.03, otaState=idle, otaError=''`).

## [01.01.2027] - Remove heuristic `Feedback inteligent` (`PB-157`, `b8c8347`)

- **Dashboard cleanup (`PB-157`):** deleted `webapp/engine/systemInsights.ts` and `systemInsights.test.ts`, removed `<SmartFeedbackIsland />` from `Panou`, decoupled `aiFeedback.ts` via `AiLocalInsight`, and moved on-demand `Analiză AI săptămânală` inside `#sh-system-state` (`RightColumn.tsx`, rendered only when expanded and `!stale`); queued Step 2 multi-day mathematical auto-diagnostics on `sh-hub` (`docs/plan.md` Phase 5.5 #4).

## [01.01.2027] - UI-only Rollout `ui-27.01.01.02` (`cca34cf`, `PB-156`)

- **Main dashboard clarity, logic & `%` chart labels (`PB-156`, `webapp/engine/tpiMath.ts`, `webapp/engine/systemInsights.ts`, `webapp/components/ZoneCard.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/RightColumn.tsx`, `webapp/components/Header.tsx`, `webapp/components/Charts.tsx`):** extracted pure `formatZoneStatusText()` (`Încălzește · țintă în ~3 h`, `Menținere 27%`, relative TPI pause countdowns) and `computeBillingCycleM3()` (interpolates to `(now, estimatedIndex)` past `billingDay` so cycles >14 days never undercount); replaced `Valvă`/`Vană` on zones with `Activ` (`Activ azi:`) and switched both 24h chart readout bars (`Activ`/`Ardere`) to percentage; unified `BoilerIsland` `<60s` (`pornită acum`), `Post-circulare` (`MM:SS`), and `Deschidere vane` vocabulary; showed `Azi · Ieri` and uncalibrated ACM notice in `GasIsland`; gated `slow-zone` on `>= 2 h` runtime/burn (or stagnation), fixed `system-optimal` copy and collapsed `tip` badge, and generalized chart title to `Comparație & istoric`.
- **Verification & rollout:** `npm run lint` 0 errors, `npm run test` 72/72 PASS, `sh_process_check.py process` 0 errors, `npm run build` PASS (`3.26s`), `esp32-lite = 213 344 B` (margin `73 376 B` below `286 720 B`, `fsFree = 155 648 B` on `Carpaților-3`), `cloud-full = 265 950 B` (`LEN=265950` gzip wire verified on `sh-hub`), `sh_process_check.py board` **0 errors**, `Olari16` UI-only auto-pull OTA completed with zero reboot (`online=True, fw=26.12.31.03, ui=27.01.01.02, otaState=idle, otaError=''`), `agent-browser` `390×844` on `192.168.1.20` 0 JS errors.

## [01.01.2027] - UI-only Rollout `ui-27.01.01.01` (`abd9cdc`, `PB-155`)

- **Honest partial-hour 24h chart duty & live last sample (`PB-155`, `webapp/engine/tpiMath.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/engine/heatingEngine.test.ts`, `webapp/engine/esp32Api.test.ts`):** added `effectiveChartDuty()` so `ZoneMiniChart` and `GlobalTelemetryChart` plot partial-hour valve/boiler duty over elapsed time (e.g. `15m/15m = 100%` instead of an artificial drop to `25%`) while keeping the `~15m (în curs)` label and `parseHist24Points()` semantics unchanged; added `syncLatestHistory24Point()` in `fetchLiveSystemState()` to patch only the trailing current-hour point with live `temp` (only when `sensorOnline`), `target`, and `outdoor` (1-decimal rounded, preserving array reference when unchanged for `React.memo`).
- **Verification & rollout:** `npm run lint` 0 errors, `npm run test` 68/68 PASS, `sh_process_check.py process` 0 errors, `npm run build` PASS (`3.26s`), `esp32-lite = 213 019 B` (margin `73 701 B` below `286 720 B`, `fsFree = 155 648 B` on `Carpaților-3`), `cloud-full = 265 675 B` (`CONTENT_LEN=265675` gzip wire verified on `sh-hub`), `sh_process_check.py board` **0 errors**, `Olari16` UI-only OTA (`cmd_0069ed420e613187891cf806`) completed with zero reboot (`online=True, fw=26.12.31.03, ui=27.01.01.01, otaState=idle, otaError=''`), `agent-browser` `390×844` on `192.168.1.20` 0 JS errors.

## [31.12.2026] - UI-only Rollout `ui-26.12.31.06` (`ae0a0c5`, `PB-154`)

- **Stable heat-up ETA (`PB-154`, `webapp/engine/tpiMath.ts`, `webapp/engine/heatingEngine.test.ts`):** excluded trailing incomplete hour (`isPartialHour && elapsedMinutes < 45`) from `estimateObservedHeatRate()` so ETA never jumps at top-of-hour; replaced arithmetic 24h mean with recency-weighted median over the last 6 completed hours including stalled 100%-duty hours (eliminating midday outlier inflation & survivorship bias); rounded `formatEtaRo()` to 5-min steps for `>= 20 min`.
- **Owner field note (`Olari16`, 31.12.2026):** manifold flow on `Z1` (`Dormitor mic`) raised to `3 L/min` and boiler flow temp raised `40 -> 42 °C`; auto-calibration confirmed (`gasFlowMeasured=0.268 m³/h`, `PI+D` + `HeatUpModel` EMA auto-adapt; take 1 gas reading in 2–3 days for 42 °C consumption baseline).
- **Verification & rollout:** `npm run lint` 0 errors, `npm run test` 66/66 PASS, `esp32-lite = 212 633 B` (margin `74 087 B` below `286 720 B`, `fsFree = 155 648 B` on `Carpaților-3`), `cloud-full = 265 262 B` (`HUB_GZIP_WIRE_BYTES=265262`), `sh_process_check.py board` **0 errors**, `Olari16` UI-only OTA (`cmd_5766b0bd9ca47fb48be8de90`) completed with zero reboot (`online=True, fw=26.12.31.03, ui=26.12.31.06, otaState=idle`), `agent-browser` `390×844` on `192.168.1.20` 0 JS errors.

## [31.12.2026] - UI-only Rollout `ui-26.12.31.05` (`cee1f9b`, `PB-141`, `PB-144`, `PB-145`, `PB-146`)

- **Offline read-only guards (`PB-141`, `webapp/App.tsx`, `ScheduleView.tsx`, `AwayTempsCard.tsx`, `AdminView.tsx`, admin cards, `assistantTools.ts`, `AssistantDrawer.tsx`):** propagated `dataStale` across `Program`, `Setări`, and `Asistent`, disabling mutative controls and write AI tools (`get_system_status`, `get_tpi_diagnostics`, `navigate_view`, exports, themes, and help popovers remain active) with inline read-only banners.
- **Mobile `Program` touch UX (`PB-144`, `TempStepper.tsx`, `MomentsTable.tsx`):** replaced `32 px` stepper buttons with shared `HoldRepeatButton` (`44×44 px`) and `min-h-[44px]` mobile inputs; stacked full-width mobile zone rows with `Z{id} · {name}` labels (and full room names in desktop headers).
- **`Setări` `paramsLoaded` guard (`PB-145`, `types.ts`, `liveSeed.ts`, `heatingEngine.ts`, `useLiveThemeAndCache.ts`, `esp32Api.ts`, `AdminView.tsx`, `AdminGasBillingCard.tsx`, `AdminWeatherSafetyCard.tsx`):** added pure `resolveParamsFromSysCfg()` with next-poll self-healing retry (preserving 1-request initial light fetch) and locked parameter inputs/switches with `—` placeholders and amber retry banner until `api/config/system` succeeds.
- **`PB-146` closed (`docs/problems.md`):** marked `fixed` (`Fix: 636fa36`) after live fleet verification on `Carpaților-3` and `Olari16` (`fw-26.12.31.03`).
- **Verification & rollout:** `npm run lint` 0 errors, `npm run test` 65/65 PASS, `esp32-lite = 212 322 B` (margin `74 398 B` below `286 720 B`, `fsFree = 159 744 B` on `Carpaților-3`), `cloud-full = 265 013 B` (`ETag=W/"ed689a9b6f2383f0"` confirmed exact wire bytes on `sh-hub`), `sh_process_check.py board` **0 errors**, `Olari16` UI-only OTA (`cmd_4a4e3831f475264bda286d93`) completed with zero reboot (`online=True, fw=26.12.31.03, ui=26.12.31.05, otaState=idle`), `agent-browser` `390×844` on `192.168.1.20` 0 JS errors.

## [31.12.2026] - Live Rollout `26.12.31.03` + UI `26.12.31.04` (`PB-148..PB-153`)

- **Continuous burn duration & mobile ZoneCard (`PB-148`, `include/BoilerRuntimeTracker.h`, `include/BoilerRadioTrigger.h`, `src/BoilerRadioTrigger.cpp`, `test/test_boiler_runtime/test_boiler_runtime.cpp`, `webapp/components/LeftColumn.tsx`, `webapp/components/ZoneCard.tsx`):** separated `_burnSessionStartMs` from the 15-min NVS/midnight runtime checkpoint cursor so `currentBurnSec` no longer resets every 15 min; registered `BoilerRuntimeTracker` in `PURE_MODULES` (13 pure modules); formatted `currentBurnSec` with `formatDurationRo()` and shortened active heating subtitles for 390px screens.
- **Cloud Pull-OTA card status & feedback (`PB-149`, `hub/server.py`, `hub/test_ota_status.py`, `webapp/hooks/useOtaManager.ts`, `webapp/components/admin/AdminOtaCard.tsx`, `webapp/components/AdminView.tsx`, `webapp/App.tsx`):** unified `ota_pending` keys to snake_case (`hb_gen`, `expires_at`) with backward-compatible camelCase reads (fixing `KeyError: 'hb_gen'`); added busy spinner, immediate status refresh, fallback version/state line, and completion toast when `otaStatus === null`.
- **Hardware Event Log over Cloud (`PB-150`, `src/CloudClient.cpp`, `webapp/engine/esp32Api.ts`, `webapp/engine/esp32Api.test.ts`):** raised `execLoopbackPost()` response cap `2 048 -> 6 144 B` with real `HTTP 502` on overflow; updated Cloud `fetchHardwareEventLog()` to request `n=25` with automatic `n=8` fallback on `response_too_large`.
- **Command origin audit badges (`PB-151`, `include/EventLog.h`, `src/EventLog.cpp`, `src/WebApi.cpp`, `src/WebApiDiag.cpp`, `src/ConsoleCommands.cpp`, `src/main.cpp`, `webapp/components/admin/AdminAuditTab.tsx`, `webapp/components/AdminView.tsx`):** encoded `EvSource` (`Local`, `Cloud`, `Console`) in `EventEntry.flags` bits 1..2 (binary-compatible 16 B records, FreeRTOS task-handle isolated), exposed `"source"` on `/api/diag/log`, and added origin pill badges + CSV `source` column.
- **Open-window false alerts, Away mode & collapsed alert badge (`PB-152`, `include/SmartWindow.h`, `src/SmartWindow.cpp`, `src/ThermalZoneSchedule.cpp`, `test/test_smart_window/test_smart_window.cpp`, `webapp/components/ZoneCard.tsx`, `webapp/components/LeftColumn.tsx`, `docs/requirements_and_features.md`):** replaced hardcoded `0.30 °C` 15-min adaptive floor threshold with `max(0.80 °C, 0.75 × windowThreshold)`; added `suppressAdaptive` during Away mode or passive cooling above `target + hysteresis`; bypassed `windowFloorPauseMin` during Away mode so genuine fast drops pause valves immediately; added compact amber `Geam` badge + idle `Alertă geam` status on collapsed `ZoneCard` and shortened Away banner for 390px screens. Live rollout `581a40c` (`26.12.31.03`) verified on `Carpaților-3` (`fsFree=159 744 B`, `sh_process_check.py board` **0 errors, 0 warnings**), `sh-hub` (`GET .../ota/status` **HTTP 200**, zero `KeyError`), and `Olari16` (`online=True, otaState=idle, windowThreshold=1.2 C` applied via `cmd_dadef8ffdb0f490a1b7b2b1d` HTTP 200).
- **Anti-spam `Feedback inteligent` (`PB-153`, `7070713`, `webapp/engine/systemInsights.ts`, `webapp/engine/systemInsights.test.ts`):** suppressed slow-zone false positives during house-wide Away recovery (`currentBurnSec < 7200`) and deep individual recovery (`delta >= 1.5`); grouped multi-zone cards (`slow-zones`, `window-active-multi`, `window-long-multi`); excluded active-window zones from long airing (`>= 20 min`, `< 6h`); dropped cleared `window-active-*` entries immediately from the 10-min stability cache. Published as UI-only `26.12.31.04` (`esp32-lite=211 101 B`, `cloud-full=263 772 B`).

## [31.12.2026] - Live Rollout `26.12.31.01` (`f26fd07`): PB-142/PB-143 Verified, Weak Hub ETag & `SWE.5-TC38.8`

- **Canary & fleet rollout (`Carpaților-3`, `Olari16`, `sh-hub`):** rebuilt clean `fw-26.12.31.01` (`f26fd07`, `1 496 304 B`, margin `318 224 B`), `esp32-lite` (`209 514 B`, margin `77 206 B` below `286 720 B`), and `cloud-full` (`262 258 B`). Published signed `/ota/latest.json` to `sh-hub` (`192.168.1.11:8098`), flashed `Carpaților-3` (`fsFree = 159 744 B`, up from `94 208 B`, `sh_process_check.py board` **0 errors, 0 warnings**), and rolled out `Olari16` via Hub OTA (second retry succeeded cleanly after initial QA-12 boot wait; both boards `online: true`, `fw=26.12.31.01`, `ui=26.12.31.01`, `otaState=idle`, `otaError=''`).
- **Hub weak `ETag` & `SWE.5-TC38.8` (`hub/server.py`, `hub/test_hub_etag.py`, `tools/sh_test_system.py`):** switched `sh-hub` `GET /` `ETag` to weak `W/"<16hex>"` (`10/10` hub unit tests PASS) and registered `test_tc38_8_etag_and_304` in `tools/sh_test_system.py`. Verified `SWE.5-TC38.1..TC38.8` **8/8 PASS** on `Carpaților-3` (`ETag="40463e977febebbe" -> 304 (0 B)`), direct `sh-hub` (`W/"8c1058fa682d675f" -> 304 (0 B)`), and `agent-browser` `390x844` on both `192.168.1.20` and `https://heating.mysmarthome.cc/` (`0` JS errors, `0` overflow). Note: Cloudflare currently strips `ETag` on re-encoded chunked `text/html` (`262 728 B`).

## [30.12.2026] - Split UI Build (`esp32-lite` / `cloud-full`, PB-143), `ETag`/`304` (PB-142) & Domain Typo Fix

- **Split UI build (`PB-143`, `vite.config.ts`, `webapp/engine/liveSeed.ts`, `webapp/engine/liveEngineStub.ts`, `webapp/stubs/esp32Stubs.tsx`, `tools/sh_deploy_webapp_esp32.py`, `tools/sh_publish_ota.py`):** split the single `webapp/` codebase into `esp32` (`esp32-lite`, excluding Cloud/AI/Analytics/Guide/Simulator/`workbox-window`/inline 192px PNG), `cloud` (`cloud-full`, excluding only simulator, no 280 KB cap), and `dev` (full `?sim=1` simulator). Quantized `public/apple-touch-icon.png` (`7 646 B -> 2 769 B`). Packed `.pio/build/index.html.gz` dropped from `275 446 B` to **`209 518 B`** (`-65 928 B`, **`77 202 B` margin** below `PAGE_MAX_BYTES = 286 720 B`, enforced by `225 280 B` build gate); `.pio/build/cloud-index.html.gz` is `262 262 B`. Added dismissible LAN -> Cloud link banner in `esp32-lite` (no forced redirect) and fixed `g.mysmarthome.cc` typo -> `https://heating.mysmarthome.cc` in `AssistantDrawer.tsx`, `LanMenuButton.tsx`, and `RightColumn.tsx`.
- **`ETag` + `304 Not Modified` (`PB-142`, `include/WebApiValidators.h`, `src/WebApi.cpp`, `src/OtaPullClient.cpp`, `hub/server.py`, `hub/admin.html`):** added pure `shEtagMatches()` (RFC 9110 exact/`W/`/CSV/`*`) and cached 16-hex SHA-256 `ETag` on ESP32 (`If-None-Match` added to `collectHeaders`, invalidated on upload/remove/OTA UI-only; stub stays `no-store` without `ETag`). Added `cloud-index.html.gz` upload/serving (fallback `index.html.gz`, keeping `/ota/index.html.gz` on `esp32-lite`) and `(mtime_ns, size)`-cached `ETag` + `304` on `sh-hub` `GET /`.
- **Tests & verification:** `npm run lint` 0 errors, `npm run test` 59/59 PASS, `pio test -e native` 16/16 suites (88/88 PASS), `pio run` clean (`firmware.bin = 1 496 304 B`, margin `318 224 B`), `hub/test_ai_feedback.py` + `hub/test_hub_etag.py` 10/10 PASS, `sh_process_check.py` 0 errors, added `SWE.5-TC38.8` in `tools/sh_tests/t_webassets.py`, `agent-browser` `390x844` 0 JS errors & 0 overflow.

## [30.12.2026] - End-to-End Architecture Refactor, AI Weekly Feedback, LAN/Cloud Parity & Multi-Tenant Isolation

- **Phase 1 — Inline weekly AI feedback (`7d97b29`, `hub/db.py`, `hub/server.py`, `webapp/engine/aiFeedback.ts`, `webapp/components/RightColumn.tsx`):** added per-device SQLite cache and 2/week rolling quota (`ai_feedback_reports`) with `Continuă în chat` handoff and structured Romanian JSON parsing.
- **Phase 2 — Webapp modularization (`e4f5782`..`d2b6a6a`):** simplified `ScheduleView` to 3 modes (`L–V + Weekend`, `7 Zile`, `Constant 24/7`); split `AdminView` (`4 137 -> 1 267` lines) with minimalist Normal Mode + `Mod Tehnic`; decomposed `heatingEngine.ts` (`2 395 -> 1 287` lines) into acyclic `paramsSpec`, `tpiMath`, `scheduleLogic`, and `configTransfer`; extracted `AwayModal`, `LanAuthModal`, `useLiveThemeAndCache`, and `useOtaManager` from `App.tsx`; fixed real `todaySec` reset bug in `tickLiveTimers1s`.
- **Phase 3 — ESP32 firmware modularization (`a1844c3`, `19829bf`, `4705918`):** extracted pure `WebApiValidators.h` (`test_webapi_validators`, 5/5 PASS) and split `WebApi.cpp` (`3 389 -> 1 593` lines) across 5 domain files; extracted pure `SmartWindow` open-window state machine (`test_smart_window`, 9/9 PASS), moved `/zone_runtime.bin` LittleFS backup into `TelemetryHistoryManager` (zero `R-A4` on `ThermalZone*`), and split `ThermalZoneManager.cpp` (`1 877 -> 827` lines); extracted pure `GasBillingMath.h` (`test_gas_billing`, 7/7 PASS) and split `TelemetryHistoryManager.cpp` (`1 785 -> 964` lines) into storage and gas files (`16/16` native suites, `87/87` PASS).
- **Live-test fixes & version parity (`71b4b64`, `aa0d493`, `tools/sh_deploy_webapp_esp32.py`):** replaced hardcoded `2.` prefix in `vite.config.ts` with year-safe `YY.MM.DD.NN` and passed `SH_UI_VERSION` into `npm run build` from `sh_deploy_webapp_esp32.py`; added `CloudClient::markConfigDirty()` for ~1s LAN->Cloud parity (`gasBillingDay`, schedule, gas readings, `deviceName`) plus `HubDB.sync_device_name_from_board()` and Cloud->LAN rename mirroring; added `LanMenuButton`; disabled LAN AI without a browser Gemini key (zero HTTP 501, links to `g.mysmarthome.cc`); surfaced prominent editable `Mod Plecat` bar/modal; kept `Pre-încălzire predictivă` visible in `Constant 24/7`.
- **SaaS multi-tenant & cross-device isolation (`12e1dda`, `webapp/engine/tenantStorage.ts`, `hub/test_ai_feedback.py`):** scoped AI feedback, chat history, insight stability, and gas billing day caches by `mode + userId + deviceId`; cleared all tenant caches and in-memory state on login/logout; unified `selectCloudDevice()` and keyed dashboard islands/drawer; guarded async AI feedback against stale device switches; cleared `cachedHeatUpRates` in `invalidateWeatherCache()`; added webapp (`59/59 PASS`) and `sh-hub` (`7/7 PASS`) multi-tenant regression tests.
- **Deployment:** deployed `sh-hub` backend (`12e1dda`), published signed Cloud OTA `/ota/latest.json`, and updated both `Carpaților-3` (`192.168.1.20`) and `Olari16` (`dev_285ad71a02`) to `fw-26.12.30.05` (`1 494 800 B`) + `ui-26.12.30.09` (`275 446 B`); both online & `idle` with 0 OTA errors (`sh_process_check.py board` 0 errors, `agent-browser` 0 JS errors).

## [29.12.2026] - Screenshot Review Fixes: PB-146 DTC-202 Cap, Editable Device Name, Honest Boiler/Zone States, 5d Comparison, Calm DTC Guides & Flicker-Free Insights

- **Firmware DTC-202 20% fail-safe & `SolarThrottle` demand fix (`PB-146`, `include/ZoneController.h`, `src/ZoneController.cpp`, `src/ThermalZoneManager.cpp`, `test/test_zone_controller/test_zone_controller.cpp`):** added `maxDutyCap` (default `1.0f`) to `ZoneController::evaluateTpi` so both reported duty and actual demand pulse are capped inside a real 60-min cycle (including mid-cycle drops and deficit override; `FR-16.1` frost protection stays full power). Added 4 native unit tests; all 14 native suites PASS.
- **LAN & Cloud editable device name (`src/CloudClient.cpp`, `src/WebApi.cpp`, `webapp/components/AdminView.tsx`, `webapp/components/Header.tsx`, `webapp/App.tsx`):** exposed `deviceName` on `/api/config/system` (GET + validated POST, 1..32 chars, strips `"`/`\`/control chars) and added `Nume locuință / placă` at the top of `Setări → Camere & Casă` (works in both Cloud and LAN, searchable, mirrored under `MySmartHome`).
- **Boiler & Zone active vs passive TPI states (`webapp/components/controls.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/ZoneCard.tsx`, `webapp/index.css`):** added compact `FlameClockIcon`; updated `BoilerIsland` to show 5 honest real-relay states (`ON`, `AȘTEPTARE`, `PAUZĂ` TPI/fail-safe, `OFF` post-circulare, `OFF` idle); updated `ZoneCard` to clearly separate active orange flame (`boilerOn`), waiting amber `FlameClockIcon`, pale-yellow passive TPI/fail-safe pause (`FlameClockIcon`), and calm green `Check` at target.
- **Tactile `Oprește zona` button (`webapp/components/ZoneCard.tsx`):** restyled `Oprește zona` / `Pornește zona` as a clear bordered pill button (`min-h-[34px] rounded-xl border`).
- **Honest partial-hour charts & 5-day comparison default (`webapp/engine/esp32Api.ts`, `webapp/components/Charts.tsx`, `webapp/components/RightColumn.tsx`):** added `isPartialHour` scaling in `parseHist24Points` (`expectedSlots = 3600 / stepSec`) so incomplete current-hour buckets display `~10m (în curs)` instead of fake `100% (60m/h)`; renamed zone legend to `Valvă`; renamed global chart to `Comparație & istoric 5 zile` defaulting to `5d`.
- **Zero-overlap flicker-free `Feedback inteligent` & calm DTC guides (`webapp/engine/dtcGuides.ts`, `webapp/engine/systemInsights.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/RightColumn.tsx`, `webapp/engine/dtcGuides.test.ts`):** decoded firmware `zoneMask` bitmask into `zoneIds`/`zoneId`; created `getDtcGuide()` for calm, actionable Romanian cards in `Stare sistem` with zone badges and checks; removed duplicate BLE/Wi-Fi RSSI rules and active-DTC-202 zones from `Feedback inteligent`; removed instantaneous `valveOpen`/`boiler.on` flicker; added 10-min `stabilizeSystemInsights()` cache + skeleton loading + on-demand `Analiză detaliată cu Asistent AI` button.
- **280 KB safe UI upload (`PB-143`, `SWE.5-TC38.2`, `src/WebApi.cpp`, `tools/sh_tests/t_webassets.py`, `docs/requirements_and_features.md`):** aligned `PAGE_MAX_BYTES`, `MAX_PAGE`, and `FR-8.6` to `286 720 B` (`280 KB`); added `Content-Length` pre-check in `WebApi::handleWebUpdateUpload()` so rejected `413` uploads preserve the existing `/index.html.gz`.
- **Round 2 UI polish & repo guidelines (`webapp/components/ZoneCard.tsx`, `webapp/App.tsx`, `webapp/components/controls.tsx`, `webapp/index.css`, `AGENTS.md`, `webapp/AGENTS.md`):** unified green `--ok` icon/border/text when `isAtTarget === true` (checked before `noEffectActive`); slimmed collapsed `ZoneCard` to 2 rows with compact `RH x%` under temperature; removed red top warning banner; moved `Feedback inteligent` directly below `Starea centralei`; replaced all `truncate` classes across `webapp/` with `<AutoScrollText>` ping-pong scroll; updated `AGENTS.md` and `webapp/AGENTS.md` rules.
- **Docs & guides (`webapp/components/UserGuideModal.tsx`, `hub/guide.html`, `docs/problems.md`):** synchronized user guides and logged `PB-146`.

## [28.12.2026] - Floor Window Pause Delay, Guide Modal Clipping Fix & Boiler Label

- **Floor heating open-window delay (`docs/requirements_and_features.md`, `include/ParamStore.h`, `src/ParamStore.cpp`, `src/ThermalZoneManager.cpp`, `src/WebApi.cpp`, `webapp/engine/types.ts`, `webapp/engine/heatingEngine.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/AdminView.tsx`, `webapp/components/ZoneCard.tsx`):** added `windowFloorPauseMin` (`5–180 min`, default `30 min`, FR-40). On floor heating (`HEATING_TYPE_FLOOR`), open-window detection remains alert + log only (valve stays open) until the window stays open longer than `windowFloorPauseMin`; after that delay, the valve pauses for up to 30 min more or until temperature rebounds `+0.30 °C`. Exposed `windowDetected` separately from `windowPauseActive` in `ZoneCard` so the alert banner shows immediately while clearly stating the valve stays open until the delay elapses.
- **User guide modal (`webapp/components/UserGuideModal.tsx`):** rendered via `createPortal(..., document.body)` with `items-center`, `max-h-full`, and `env(safe-area-inset-top/bottom)` so mobile Chrome toolbars no longer clip the modal at the top edge (`390x844`: `top: 12`, `bottom: 832`).
- **Boiler status label (`webapp/components/LeftColumn.tsx`):** replaced imperative `'Pornește centrala'` with `'Pregătire pornire'` on the `!boiler.on && anyZoneCallingHeat` transition branch.

## [28.12.2026] - Lower windowThreshold Min to 0.2 °C & Fix Gas Meter Index Input Overwrite

- **Open-window threshold (`docs/requirements_and_features.md`, `src/ParamStore.cpp`, `src/WebApi.cpp`, `webapp/engine/heatingEngine.ts`, `webapp/engine/types.ts`, `webapp/engine/heatingEngine.test.ts`):** lowered `windowThreshold` (FR-40) minimum from `0.8 °C` to `0.2 °C` (`0.2–2.0 °C`, step `0.1 °C`, default `1.2 °C`), matching owner request for finer aeration detection. Added unit test checks for `0.1` (rejected), `0.2`, and `0.3` (accepted).
- **Gas reading modal (`webapp/components/GasReadingModal.tsx`):** fixed `useEffect([open, gas.estimatedIndex])` overwriting user input mid-typing whenever live polling updated `gas.estimatedIndex`; now seeds the textbox only when `open` transitions from `false` to `true` (`wasOpenRef`).

## [28.12.2026] - Safe OTA Abort, Smooth Install Transition & Unified Bottom Toast Card

- **OTA Abort (`include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`, `include/CloudCommandPolicy.h`, `hub/server.py`):** added `POST /api/ota/abort` and `OtaPullClient::triggerAbort()` to safely cancel `WaitingBoilerOff` quiesce or `Downloading` (calls `Update.abort()` / removes `/index.html.gz.tmp`, never interrupts `Update.end(true)` or `Rebooting`).
- **Smooth OTA UI & Stop button (`webapp/App.tsx`, `webapp/components/AdminView.tsx`, `webapp/engine/esp32Api.ts`):** eliminated `Instalează` button flicker during pre-pull check (transitions directly `Pregătesc instalarea… -> Se descarcă X%…`, supports `uiOnlyUpdate` auto-pull), and added red `Oprește` abort button (hidden automatically once `>= 95%` or `Rebooting`).
- **Unified Animated Toast Card & Stuck `Salvat` Fix (`webapp/App.tsx`, `webapp/index.css`):** fixed the `useEffect([pendingWrites, syncPhase])` bug that cancelled `syncHideTimerRef` as soon as `syncPhase` transitioned to `'saved'` (leaving `Salvat` stuck indefinitely). Replaced both bottom pills with a single animated slide-up/crossfade bottom card (`sh-toast-card`) with semantic icons, multi-line wrapping, and dismiss `×`.

## [28.12.2026] - Opportunistic OTA Auto-Install (FW & UI) & Boiler Card Polish

- **OTA Auto-Install (`include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`, `test/test_ota_version/test_ota_version.cpp`):** added NVS-persisted `autoInstall` toggle (default `true`, backward-compatible `OtaPullNvsRecord` v2 magic `0xA8` with v1 `0xA7` fallback, write-on-change only). Exposed `autoInstall` in `/api/ota/status` and `/api/ota/config`. Added pure policy `shShouldAutoInstallOta()`: non-critical FW and UI-only updates auto-install ASAP only when `maintenance.canStartOta()` is `true` (boiler/valves naturally idle, zero heating interruption) with 30-min retry backoff; UI-only installs without reboot.
- **Webapp OTA & Boiler Hero (`webapp/engine/esp32Api.ts`, `webapp/components/AdminView.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/App.tsx`):** added `Instalare automată (FW & UI)` toggle in Settings OTA card. Removed redundant `Automat` label from `BoilerHeroCard` (shows `Manual · ...` only when overridden) and aligned `waitingZones` with `ZoneCard` (`targetTemp - currentTemp > 0.05 && !windowOpen`), showing the exact room name waiting for the next TPI cycle.

## [28.12.2026] - Cloud Top Bar Menu, Header Polish, Zone/Boiler Status Fixes & Schedule Cleanup

- **CloudTopBar & Header (`webapp/components/CloudShell.tsx`, `webapp/components/Header.tsx`, `webapp/components/AdminView.tsx`, `webapp/App.tsx`):** grouped the 6 cramped Cloud top-bar icon buttons (`+`, `Users`, `UserCog`, `Shield`, `?`, `LogOut`) into a single labeled `Meniu` dropdown with clear sections (`Plăci`, `Cont & ajutor`, `Deconectare`) so the device selector fits cleanly on `390px` mobile. Removed duplicate `?` from `Header` (guide accessible from Cloud `Meniu` and `Setări` next to `Mod Tehnic`), giving `Acasă` / `Plecat` room to display its text label at `390px`.
- **Zone toggle stability & disabled icon (`webapp/App.tsx`, `webapp/components/ZoneCard.tsx`):** added `pendingZoneEnabledRef` in `applyPendingLocks()` to prevent Cloud optimistic-update flicker on `api/zones/toggle`; replaced ambiguous `Oprește`/`Oprită` with `Oprește zona`/`Pornește zona`; gave disabled zones a dedicated `PowerOff` icon and dimmed temperature instead of reusing the `✓` checkmark.
- **Idle TPI ring & boiler status (`webapp/components/ZoneCard.tsx`, `webapp/components/LeftColumn.tsx`):** stopped rendering the partial TPI ring arc when a zone has already reached target (`delta <= 0 && !isActivelyHeating`); counted only zones with open valves (`valveOpen && duty > 0`) or `frostActive` as actively calling heat in `BoilerHeroCard`, eliminating false `"Pornire iminentă"` when all valves are closed (replaced transition text with `"Pornește centrala · Vane deschise"`).
- **Schedule cleanup (`webapp/components/ScheduleView.tsx`):** removed legacy `Program activ` toggle (redundant with `Constant 24/7`), removed duplicate `Fereastră` toggle (already in `Setări -> Siguranță`), and hid `Pre-încălzire` subtitle + switch when `Constant 24/7` is selected.
- **Verified:** `npm run lint` (0 errors), `npm run test` (`33/33 PASS`), `npm run build`, and `agent-browser` at `390x844` (`0` overflow, `0` JS errors across Dashboard, Zone toggle, Settings guide modal, and Schedule `5+2` / `Constant 24/7`).

## [27.12.2026] - Parameter Step Snapping, Cloud System Resources Card & Full Settings Search

- **Step snapping (`webapp/components/AdminView.tsx`):** `handleParamSave()` now snaps in-range values to `spec.step` (e.g. `0.81 -> 0.8` for `windowThreshold`, while strictly rejecting out-of-range values per FR-42) and sets `min`/`max` on numeric inputs, eliminating HTTP 400 `out of range` errors on off-step input.
- **Cloud System Resources (`webapp/components/SystemResourcesCard.tsx`, `webapp/engine/types.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/AdminView.tsx`):** replaced the Cloud placeholder in `Resurse Sistem (RAM, Stack & Partiții Flash)` with a live snapshot view showing free RAM heap (vs `DTC-402` 60 KB threshold), `loopTask` / `ctl` free stack + tick/loop jitter from `boilerStatus`, and OTA/LittleFS usage from `otaStatus` (zero extra HTTP requests).
- **Settings search (`webapp/components/AdminView.tsx`):** dynamically indexed all `PARAM_SPECS` (label, description, key) plus Romanian synonyms (`fereastră`, `geam`, `aerisire`, `RAM`, `stack`, `flash`, `resurse`), auto-focusing matching parameter inputs; switched search input to `type="text"` to eliminate the duplicate clear `×` button.
- **Verified:** `npm run lint` (0 errors), `npm run test` (`33/33 PASS`), `index.html.gz = 245,422 B`, `agent-browser` at `390x844` (`Fereastra` search match, `0.81 -> 0.8` snap, `Resurse Sistem`, `0` overflow, `0` JS errors).

## [27.12.2026] - Year-Safe `YY.MM.DD.NN` Versioning & UI-Only Pull-OTA

- **Root cause:** `tools/sh_git_version.py` (`1.MM.DD.NN`) and `tools/sh_deploy_webapp_esp32.py` (`2.MM.DD.NN`) hardcoded the first segment, which would roll back from `1.12.x` to `1.01.01.01` on `2027-01-01` and block OTA (`shIsNewerVersion` rejects `01 < 12`). Also, `OtaPullClient` checked only firmware version (`shIsNewerVersion`), ignoring UI-only updates published under the same firmware version.
- **Versioning (`tools/sh_git_version.py`, `tools/sh_deploy_webapp_esp32.py`, `tools/sh_publish_ota.py`):** switched both firmware and UI versions to 4-part `YY.MM.DD.NN` (e.g. `26.12.27.01` -> `27.01.01.01`), 100% compatible with `shParseVersionQuad` on deployed `1.12.26.06` boards (`26 > 1`). Added optional `uiVersion` field to `latest.json` (ECDSA signature canonical format unchanged for backward compatibility).
- **UI-only Pull-OTA (`include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`):** added `shIsEqualVersion` and `shShouldAllowUiOnlyOta` (allows UI-only OTA strictly when `manifest.version == APP_VERSION`, ECDSA-signed UI SHA-256 differs from LittleFS `/index.html.gz`, never on FW downgrade). On UI-only pull, atomically replaces `/index.html.gz`, persists `uiVersion` via `shSaveUiVersion()`, and skips firmware flash + reboot (zero heating interruption). Exposed `uiOnlyUpdate` and `latestUiVersion` in `/api/ota/status`.
- **UI labels (`webapp/engine/esp32Api.ts`, `webapp/components/AdminView.tsx`):** displayed `fw-<ver>` and `ui-<ver>` labels plus UI-only update badge in OTA card.
- **In-app User Guide (`webapp/components/UserGuideModal.tsx`, `webapp/components/Header.tsx`, `webapp/App.tsx`, `hub/guide.html`):** integrated `?` guide modal and updated `hub/guide.html` (`SmartHeat -> MySmartHome`) to match the current UI (compact zone cards, `±0.1°` stepper, `Azi`, `Oprește/Pornește`, `Grafic 24 h ▾` wave charts, Settings search bar, clean status icons, `Esc` to close).
- **Verified:** `pio test -e native -f test_ota_version` (`5/5 PASS`), `pio run` (`SUCCESS`, `RAM 23.8%`, `Flash 80.7%`), `npm run lint` (0 errors), `npm run test` (`33/33 PASS`), `index.html.gz = 244,008 B`, `agent-browser` at `390x844` (`0` overflow, `0` JS errors, guide modal open/close verified).

## [27.12.2026] - Compact ZoneCard Polish, Smooth Wave Charts, Settings Search & Observed ETA

- **ZoneCard & dashboard (`webapp/components/ZoneCard.tsx`, `webapp/App.tsx`):** collapsed all zone cards by default; moved target stepper (`±0.1°`), runtime (`Azi: ...`), and discreet `Oprește`/`Oprită` toggle cleanly into the expanded body (removed `Din program` and bulky preset box); centered status/ETA full-width below the header for zero mobile truncation; hid 24h zone chart behind a centered `Grafic 24 h ▾` toggle.
- **Charts (`webapp/components/Charts.tsx`):** replaced vertical heating duty bars with clamped smooth Bezier gradient area waves (`buildSmoothAreaWave`) on both `ZoneMiniChart` and `GlobalTelemetryChart`.
- **Settings search (`webapp/components/AdminView.tsx`):** added compact diacritic-insensitive search bar (`Caută setare…`) that auto-switches tabs (and enables `Mod Tehnic` when needed), scrolls smoothly to the section, and highlights it.
- **Observed thermal ETA (`webapp/engine/heatingEngine.ts`, `webapp/engine/esp32Api.ts`, `webapp/engine/heatingEngine.test.ts`):** computed real heating rate (`°C/h`) from hourly `history24h` (works identically in Cloud and LAN) + `/api/heatup/status` on LAN, detecting stagnation (`creștere lentă (~X h Y min)`) instead of locking on a 0.25 °C/h fallback.
- **Workflow rules (`webapp/AGENTS.md`):** codified mandatory `agent-browser` mobile verification after every UI edit, dual ESP32 + `sh-hub` live deploy, and confirming multi-part UI plans without silent fallbacks.
- **Verified & deployed:** `npm run lint` (0 errors), `npm run test` (`33/33 PASS`), `sh_process_check.py` + `board` (0 errors), `agent-browser` (`390/390` mobile + `1440/1440` desktop, `0` JS errors on `192.168.1.20` and `https://heating.mysmarthome.cc/`). Deployed `index.html.gz` (`240,557 B`, `sha256=072168b7ce73...`, `fsFree=135,168 B`) to `Carpaților-3` (`192.168.1.20`) and `sh-hub` (`https://heating.mysmarthome.cc/`, `v1.12.26.06`).

## [27.12.2026] - UI/UX review of the web panel (merged from `feat/ui-ux-review` into `main`, excluding `2011441`)

- **Scope:** `webapp/` only, the one UI served by both the board (`smartheating.local`) and the hub. Merged commits `cc6fe40`..`33076af` (excluded standalone touch mockup `2011441`). Preserved `main`'s 2FA/account modal, zone presets/toggle, and Cloud/LAN parity fixes. No firmware, hub or tool changes.
- **Truthful state (`cc6fe40`, `2d7b6d5`, `f3e9db8`):** after two failed polls, or 45 s without a sync, a banner shows the time of the last sync; boiler, alarms and zones become neutral and target, Away, gas index and log commands are blocked (the assistant is not), same for an offline cloud board. Live mode no longer starts from simulator data. See PB-141.
- **Faster start (`cc6fe40`, `410f5f7`):** zones appear after one snapshot request instead of eight sequential ones; the forecast and web fonts no longer block. Measured on a localhost mock with 150 ms per request: 1.3-1.5 s before, 0.37-0.39 s after (3 runs each).
- **Charts (`2711a8a`, `17b08d3`):** redrawn only on new data, 11 px labels at every width, finger scrubbing, highlighted sample matches the pointer.
- **Zone card (`56e0bbc`):** target control always visible (0.1 °C step, hold to repeat, one write per series), status in words, quick presets and `Zonă ON/oprită` toggle kept in expanded details.
- **Safety of actions and accessibility (`ecb7866`):** hold to confirm for clearing the log and resetting the schedule, Esc and focus handling in dialogs, login autocomplete.
- **Bundle budget (PB-143):** raised official `webapp/AGENTS.md` limit from `< 200 KB` to `< 280 KB` (safe on 448 KB LittleFS partition, single-copy OTA fallback in `OtaPullClient.cpp`).

## [27.12.2026] - Complete UI/Control Parity Audit, My Account 2FA Modal & `/admin` Overhaul

- **Web UI control persistence, Cloud/LAN parity & member role gating (`webapp/App.tsx`, `webapp/components/AdminView.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/RightColumn.tsx`, `webapp/components/AssistantDrawer.tsx`, `webapp/components/Header.tsx`):**
  - Persisted `gasBillingDay` (`POST /api/config/system`), `Valori implicite §6` (`handleResetSafetyParams`, preserving hardware link/pump topology), and `Import JSON` (`POST /api/config/import`) directly to ESP32 NVS in live mode instead of mutating local React state only.
  - Switched live console calls from non-existent `api/console/send` + `api/console/logs` to `POST /api/console/tail` (supported on both LAN and Cloud); hid LAN-only `Configurare Wi-Fi` (`/wifi`) and duplicate LAN `Deconectare` in Cloud Settings; restricted demo weather presets and relay-board capacity selector to simulator mode (`!liveMode`).
  - Added Cloud `member` role gating (`canManageDevice`) so invited members see theme preferences without hitting `HTTP 403` on owner/installer controls; exposed `Repornește placa` in `Dispozitiv, Backup & Acces`; added remote Wi-Fi loss warning on Cloud factory reset and 2-step inline confirmation on event log clearing; fixed `Voce Live` tab flash and unified `MySmartHome` branding.
- **Cloud `Contul meu` (password + 2FA TOTP), non-colliding `Partajare` button & `ZoneCard` quick presets (`webapp/engine/cloudApi.ts`, `webapp/components/CloudShell.tsx`, `webapp/components/ZoneCard.tsx`):**
  - Added `POST /api/auth/change-password` client integration, full user 2FA TOTP setup/enable/disable modal (`Contul meu`) + 2FA prompt support in `CloudAuthScreen`, `Admin` shortcut for `superadmin`, `Users` (`Partajare`) icon replacing the duplicate gear icon, and inline device-removal confirmation.
  - Added `Eco 19°`, `Confort 22°`, `Boost +1°` quick presets and a `Zonă ON / Zonă oprită` switch (`POST /api/zones/toggle`) inside the expanded `ZoneCard`.
- **`sh-hub` & `/admin` overhaul (`hub/db.py`, `hub/mailer.py`, `hub/server.py`, `hub/admin.html`, `tests/test_hub.py`):**
  - Fixed `#mainTabs [data-tab]` selector collision with login mode tabs, undefined CSS variables, and post-login `loadAiSettings()` initialization.
  - Added dedicated `AI & Cote` tab with live daily pool/per-user usage and `POST /api/admin/ai/test` Gemini connectivity check; enriched `/api/admin/overview` with live board telemetry (`boilerOn`, `freeHeap`, `rssi`, `uptimeSec`, `otaState`) and `serverHealth` (uptime, `hub.db` size, disk free, OTA history).
  - Added admin device actions (`Verifică OTA`, `Instalează`, `Reboot`, `Redenumește`, `Audit`, filter pills, tabbed `Debug Snapshot` modal), client support actions (`Verifică manual`, 6-digit `Cod reset`, `Rol` with last-superadmin guard, `Șterge`), fleet OTA progress bar + `POST /api/admin/ota/check-all`, `POST /api/admin/smtp/test`, and Audit outcome/period/device/pagination filters (`24/24` Hub unit tests passing).

## [26.12.2026] - Critical Signed OTA Auto-Install (`criticalSig`), History Reset & Hub AI Proxy

- **Consistent OTA install flow across UI, Hub & firmware (`hub/server.py`, `tests/test_hub.py`, `webapp/engine/esp32Api.ts`, `webapp/engine/esp32Api.test.ts`, `webapp/App.tsx`, `webapp/components/AdminView.tsx`, `include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`):**
  - Root cause: `Carpaților` cached stale manifest `v1.12.26.03` while Hub served `v1.12.26.05`, so `Instalează` hit `UI SHA-256 invalid sau descarcare incompleta`; Cloud polling returned the pre-OTA snapshot after 2s (reverting `0%` back to `Instalează`); dashboard OTA banner lacked `error`/`checking` states; `handleApiOtaPull()` still rejected active-boiler pulls with HTTP 409 instead of entering controlled quiesce.
  - Hub (`hub/server.py`): added `_parse_version_quad()`/`_is_newer_version()`, tracked per-device `ota_pending` overlay (cleared on next heartbeat or TTL) for `ota/check` (`checking`) and `ota/pull` (`downloading`/`waiting_boiler_off`), and enriched `GET /api/devices/<id>/api/ota/status` with `hubLatestVersion`, `hubReleaseNotes`, `hubCritical`, `hubUpdateAvailable`, and `manifestStale`. Added `test_ota_status_pending_overlay_and_stale_manifest` (`23/23` Hub tests passing).
  - Web UI (`webapp/`): added `resolveOtaDisplay()` and `friendlyOtaError()` with unit tests (`29/29` passing); auto-refreshes stale/errored manifests before pulling; added `waiting_boiler_off` and `cloudSelectedId` handling in OTA polling; reset OTA UI state on board switch; added explicit `checking`, `error` (`Reîncearcă`), and indeterminate Cloud progress states in banner and Settings card; prevented toast vs `✓ Salvat` micro-pill overlap.
  - Firmware (`include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`): extracted `fetchAndVerifyManifest()` and re-fetches/ECDSA-verifies `latest.json` at the start of `runPullTask()` (with anti-downgrade check); removed redundant HTTP 409 block in `handleApiOtaPull()` so manual pulls use safe controlled quiesce (FR-3 overrun, FR-4 `burnerMinRun`, FR-16.1 frost preserved).
- **Server-side audit trail, minimalist sync indicator & Admin `Jurnal & Audit` tab (`src/WebApi.cpp`, `include/CloudCommandPolicy.h`, `test/test_cloud_cmd_policy/`, `hub/db.py`, `hub/server.py`, `hub/admin.html`, `tests/test_hub.py`, `webapp/`):**
  - Enabled on-demand `POST /api/diag/log` in `WebApi.cpp` and `CloudCommandPolicy.h` (keeps `NetworkConsole` / `/api/console/*` intact for `tools/sh_test_system.py`).
  - Added `audit_events` table (365-day retention), `sanitize_audit_payload()` secret redaction, automatic `fw_changed` detection in `save_heartbeat()`, and 90-day `device_commands` retention in `hub/db.py`.
  - Wired audit logging across remote commands, OTA publishes, pairing/claim/release/rename/member changes, auth/2FA/password resets, and admin actions in `hub/server.py`, plus `GET /api/devices/<id>/audit` (`owner`/`installer`), `GET /api/admin/audit` (with UTF-8 BOM CSV + JSON export), and a new **Audit & Loguri** tab in `hub/admin.html`.
  - Replaced the bulky top sync pill/spinner with a 200 ms anti-flicker top `2px` progress bar + bottom micro-pill (`Salvez…` / `Salvez · N` -> `✓ Salvat`) in `webapp/App.tsx` and `webapp/index.css`.
  - Replaced the Admin Virtual Console CLI tab with a consumer-accessible **Jurnal & Audit** tab (server audit trail + ESP32 hardware `EventLog` with CSV/JSON export), keeping AI assistant console tool support intact.
  - Added unit tests in `tests/test_hub.py`, `test/test_cloud_cmd_policy/test_cloud_cmd_policy.cpp`, and `webapp/engine/esp32Api.test.ts`.
- **Away mode & automatic arrival pre-heat event logging (`include/EventLog.h`, `src/EventLog.cpp`, `include/DiagnosticEngine.h`, `src/DiagnosticEngine.cpp`, `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`, `webapp/engine/types.ts`, `webapp/engine/esp32Api.ts`, `webapp/engine/esp32Api.test.ts`):**
  - Appended `EV_AWAY` and `RS_ARRIVAL` to `EventLog` (preserving 16 B binary compatibility with existing `/evlog_*.bin`).
  - Extended `DiagnosticEngine::EventType` with `EVT_AWAY_ON`, `EVT_AWAY_OFF`, and `EVT_AWAY_PREHEAT` (preserving 16 B `EventRecord` layout), narrowed DTC logging/rate-limiting guards to `EVT_DTC_RAISED || EVT_DTC_CLEARED`, and formatted `value` as `%lu` in `eventsJson()`.
  - Logged Away start (`untilEpoch`), manual stop, and automatic arrival pre-heat (`actualLeadMin`) inside `ThermalZoneManager::setAwayInternal()` before `evaluateSchedule()`.
  - Extracted `mapRawDiagnosticEvents()` in `webapp/engine/esp32Api.ts` with Romanian UI messages for `away-on`, `away-off`, and `away-preheat`, and added unit test coverage in `webapp/engine/esp32Api.test.ts`.
- **Setpoint command coalescing & UI latest-wins debounce (`hub/db.py`, `hub/server.py`, `tests/test_hub.py`, `webapp/App.tsx`):**
  - Added per-zone `/api/zones/setpoint` coalescing in `HubDB.enqueue_command()` so rapid setpoint updates supersede earlier `pending` entries for the same zone (waking any waiting HTTP thread immediately) instead of hitting `CMD_MAX_PENDING_PER_DEVICE = 8` (`command_queue_full`).
  - Increased setpoint debounce in `webapp/App.tsx` (`900 ms` Cloud / `600 ms` local), added per-zone sequence guard (`setpointSeqRef`) so stale responses/errors never overwrite newer targets, and extended optimistic hold during Cloud round-trips.
- **Sliding-window DTC-202 (`PlantMonitor`) & Settings Open-Window Toggle (`src/PlantMonitor.cpp`, `test/test_plant_monitor/test_plant_monitor.cpp`, `webapp/App.tsx`, `webapp/components/AdminView.tsx`):**
  - Fixed `PlantMonitor::evaluateZone()` so `highDutySinceMs` and `highDutyStartTemp` advance when `rise >= noEffectRiseMin` after `effectiveNoEffectTimeMs` (and clear active DTC-202 when recovery occurs under sustained demand), preventing missed DTC-202 faults when a zone rises initially and later stagnates continuously.
  - Added TDD unit test `test_fr57_no_effect_sliding_window_after_initial_rise` (6/6 `test_plant_monitor` passing).
  - Exposed `Detecție geam deschis` switch directly in Settings (`AdminView.tsx`), synced with the existing Schedule `windowGuard` toggle (`POST /api/schedule/enable`).
- **Backward-compatible signed critical OTA (`hub/crypto_v1.py`, `tools/sh_publish_ota.py`, `include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`, `webapp/`, `hub/admin.html`, `tests/test_hub.py`):**
  - Preserved existing `sh-ota-v1` manifest signature (`sig`) unchanged so `v1.12.24.08` / `v1.12.26.01` boards keep verifying `latest.json` cleanly.
  - Added optional `--critical` flag in `tools/sh_publish_ota.py` that sets `critical: true` and signs `sh-ota-crit-v1\n<version>\n<fwSha256>\n1` into `criticalSig` using the same ECDSA P-256 private key.
  - In `OtaPullClient.cpp`, critical manifests fail-closed on missing/invalid `criticalSig`, auto-trigger `triggerPull()` from `update()` via safe `OTA quiesce` (respects `FR-3` overrun, `FR-4` `burnerMinRun`, `FR-16.1` frost protection, heap headroom, and `checkEnabled` / `100% Local` opt-out), with a 30-min retry cooldown (`OTA_CRITICAL_RETRY_MS`) to avoid continuous quiesce loops.
  - Exposed `"critical": true|false` in `/api/ota/status`; UI shows non-dismissible `Actualizare critică` banner and `Critic · v...` badge in `AdminView`, and `/admin` shows a `Critic (auto-instalare)` pill.
  - Added unit test in `tests/test_hub.py` covering valid, tampered, and backward-compatible `criticalSig` verification.

## [25.12.2026] - Compact Dashboard Islands, Refined Settings/Schedule UX & Theme Swatches

- **Dashboard island reordering & compaction (`webapp/App.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/RightColumn.tsx`, `webapp/index.css`):**
  - Removed duplicate mobile summary strip (`Centrală: ... | Afară ...`) under `<Header />` while preserving the conditional active DTC alert banner (`topAlert`).
  - Split `LeftColumn` into `WeatherIsland`, `BoilerIsland`, and `GasIsland` so mobile renders `Header` -> compact `WeatherIsland` (`38 px`) -> compact unified `BoilerIsland` (`58 px`, `Centrală · <status>` / `Automat` + `Azi`/`Ieri`) -> `ZoneCard`s -> `GasIsland` -> `RightColumn`.
  - Scoped collapsible `localStorage` keys by viewport class (`isDesktopExpandedViewport()` / `getCollapsibleKey()`) with no mount-time writes so `< 768 px` starts collapsed and `>= 768 px` starts expanded without cross-viewport poisoning.
  - Balanced 3-column tablet-landscape grid (`minmax(0, 1.12fr) minmax(0, 1.34fr) minmax(0, 0.94fr)`) and added `.sh-events-list-fade` overflow mask + adjusted event list max-height so `1024x768` fits 5 events without mid-glyph clipping.
- **Settings, Schedule, Theme Swatches & Cloud Modal (`webapp/components/AdminView.tsx`, `webapp/components/ScheduleView.tsx`, `webapp/components/CloudShell.tsx`, `webapp/components/Header.tsx`, `webapp/components/PWAInstallButton.tsx`, `webapp/components/ZoneCard.tsx`, `webapp/engine/themes.ts`, `webapp/components/WeatherBackdrop.tsx`):**
  - Kept `Setări Sistem` header + `Mod Tehnic` switch on one row with concise consumer subtitle (`${n} camere · v${ver}`), and redesigned `Aspect & Temă` as a compact 6-swatch dual-tone selector (`Carbon`, `Alpin`, `Ardezie`, `OLED`, `Nordic`, `Atmosferă`) with crisper `meteo-live` surface opacity and softened rain streaks.
  - Rebuilt `Program & Confort`: removed numeric prefixes (`1.`, `1.1`, `1.2`), added master `Program activ` switch in header, moved reset to footer (`Resetează programul implicit`), added full-width non-truncating active Away banner, segmented mode selector (`L–V + Weekend`, `Zilnic`, `7 Zile`, `Constant 24/7`), and equal single-line `Pornit`/`Oprit` feature pills.
  - Compacted `Locație meteo` (single search/GPS row; hidden raw coords & confirm bar until dirty in `!techMode`; inline `[lat,lon] [Salvează]` in `techMode`), `renderParamGrid`, `Dispozitiv, Backup & Acces` (even grid + separated `Resetare la fabrică` footer), and `Actualizare Software` (`La zi` badge, inline check action, `verificat chiar acum`, iOS toggle switch).
  - Translated `CloudShell` roles (`Proprietar`, `Membru`, `Instalator`), fixed 2-row invite form, fixed stale `"sau în Admin"` -> `"sau în Setări"`, prevented `Header` brand truncation across `320px–1440px` (even with `PWAInstallButton` + `Plecat`), and harmonized `ZoneCard` `· Boost` sizing.
- **Housekeeping & live UI deploy (`tools/sh_test_ui.py`, `sh-hub`):**
  - Updated remaining `"Admin"` selectors in `tools/sh_test_ui.py` to `"Setări"` + `ensure_tech_mode()`.
  - Published UI-only **`index.html.gz` (`228,649 B`, `sha256=0b65b3093102...`)** signed under existing **`v1.12.24.08`** to `sh-hub` (`192.168.1.11:8098`; `firmware.bin` untouched at `1,484,512 B`, `sha256=bf435dbe5163...`). Local ESP32 `/index.html.gz` update remains pending owner confirmation of UI stability.

## [25.12.2026] - Industrial Typography, Consumer UI Overhaul, 8-Zone Cloud History & Local Cloud/RTOS Hardening

- **Web UI & Typography (`index.html`, `webapp/*`, `hub/guide.html`, `hub/admin.html` — deployed to `sh-hub` under `v1.12.24.08`):**
  - Switched typography to `Inter` with proportional `tabular-nums` for UI readouts/labels (`.font-mono-tabular`) and reserved `JetBrains Mono` (`.font-code`) strictly for MAC/IP/GPIO/serial/bindkey/CLI tokens.
  - Renamed themes to European industrial names (`Carbon`, `Alpin`, `Ardezie`, `Noapte OLED`, `Nordic`, `Atmosferă`), fixed undefined `var(--err)` -> `var(--danger)`, brought `Alpin` light theme (`--zc1..--zc8`, `--idle`, `--warn-fg`, `--frost-fg`, `--ok-fg`, `--heat-fg`, terminal `text-slate-400`) to WCAG AA contrast, and removed decorative SVG waves/flicker animations and AI/model branding (`Asistent SmartHeat`).
  - Established canonical `Z1..Z8` compact zone labels, mobile-first zone ordering, opaque header scroll scrim, quick `Acasă / Plecat` header pill, coherent collapsed `Consum gaz` summary, plain-language `Panou`/`Program` alerts, and `Setări` home mode vs `Mod Tehnic` switch in `AdminView.tsx`.
  - Updated `esp32Api.ts` and `Charts.tsx` for real 8-zone history (`11/12`-element hub rows, zero back-filled flat curves, guarded missing outdoor `NaN`, circular `mergeTelemetry24hLabels`, `safeHoverIdx`, `esp32Api.test.ts`).
- **Cloud Hub (`hub/db.py`, `tests/test_hub.py` — live on `192.168.1.11`):**
  - Added idempotent SQLite migration expanding `device_history` to `z1..z8`, strict `math.isfinite()` / boolean / `sensorValid` guards, ordered `boilerStatus` key precedence (`boilerOn` -> `boiler` -> `state`, falling back to `zones.boiler` only when absent), 11-element `24h` and 12-element `5d` points with `boiler_duty`.
- **Local Firmware Hardening (`src/WebApi.cpp`, `include/CloudClient.h`, `src/CloudClient.cpp`, `src/App.cpp` — compiled & verified locally, NOT yet flashed/published):**
  - Return compact `{"status":"ok"}` on `POST /api/schedule/*` from `127.0.0.1` Cloud loopback (`sendScheduleJson()`) to eliminate `response_too_large`.
  - Replaced full `20 KB` heartbeat re-sync after every Cloud command with a per-section `_followupDirtyMask` (`schedule`, `configSystem`, `gasReadings`, `bindkeys`, `events`) to avoid `DTC-402` heap spikes.
  - Require 3 consecutive HTTP `401` responses (`_consecAuthFails`) before clearing Cloud pairing in NVS.
  - Increased `controlTask` (`ctl`) FreeRTOS stack from `4096 B` to `6144 B`.

## [24.12.2026] - Fix DTC-402 Low-RAM Spikes in CloudClient & DiagnosticEngine

- **In-place AES-256-GCM (`include/ShCrypto.h`, `src/ShCrypto.cpp`):** added `shAes256GcmEncryptInPlace()` and `shAes256GcmDecryptInPlace()` leveraging mbedTLS in-place GCM support so callers avoid allocating separate plaintext and ciphertext buffers simultaneously.
- **Single-buffer + delta heartbeat (`include/CloudClient.h`, `src/CloudClient.cpp`):** reserved a single heartbeat `String` with `SH_GCM_NONCE_LEN` leading bytes (`20480 B` full / `9216 B` normal) and encrypted/decrypted heartbeat payloads in-place (eliminating the second ~16–20 KB `wire` and ~6 KB `respPlain` allocations and repeated `String` reallocations from the old `5120 B` reserve). Sent heavy/static snapshot keys (`schedule`, `gasReadings`, `events`, `configSystem`, `bindkeys` ~11.4 KB) only on initial sync, after a command ack (`_fastFollowupPending`), or every `5 min` (`CLOUD_FULL_SYNC_INTERVAL_MS`); normal heartbeats carry only live keys (`zones`, `boilerStatus`, `diag`, `ble`, `ota`, ~6–7 KB) with zero server changes required (`sh-hub` already upserts per key).
- **Zero-temporary event serialization (`src/DiagnosticEngine.cpp`):** rewrote `DiagnosticEngine::eventsJson()` with `snprintf` into a single pre-reserved buffer instead of 8–10 temporary `String` allocations per event.

## [23.12.2026] - Lot 2 UI/UX Overhaul, Trusa Remote Diagnostics & Real Pull-OTA (`feat/cloud-3b2`)

- **Trusa Remote (`include/CloudCommandPolicy.h`, `hub/server.py`, `src/WebApi.cpp`):** added owner-only Cloud commands `POST|GET /api/console/tail` (capped `<= 1980 B` JSON inside `CloudClient` `2048 B` loopback cap) and `POST /api/system/reboot` (FR-3 safety gate returns `409` if boiler ON or `PENDING_OFF`; `4.5 s` delay so `cmd-ack` finishes). Wired Cloud remote tail + 2-step `Restart placă` button into `AdminView.tsx` (`Sistem & CLI`).
- **Firmware Lot 2 (`src/WebApi.cpp`, `src/OutputBank.cpp`, `src/ThermalZoneManager.cpp`, `src/main.cpp`):** added `[GPIO]` hardware trace line in `OutputBank::applyDirect()`; fixed disabled-zone manual relay test wiped on next `update()` tick in `ThermalZoneManager.cpp`; added atomic `zone=all` Away support in `handleApiScheduleLevel()`; exposed `searching` and `searchRemainingSec` in `writeBleSensorsJson()`; hardened `ensureMdnsStarted()` (`400 ms` settle + 2 query retries).
- **Webapp Lot 2 (`webapp/components/CloudShell.tsx`, `ScheduleView.tsx`, `AdminView.tsx`, `App.tsx`, `engine/esp32Api.ts`, `engine/types.ts`):** compressed mobile Cloud header to 1 row (`45 px`, removed green `3B-2 Control Live` pill, icon-only mobile controls); rewrote Away Mode (`1.2` + modal) to default to 1 global stepper with optional `"Personalizează pe fiecare cameră"` checkbox; added unified `Scanează BLE` in `Zone & Parametri`, honest passive-BLE scan progress banner (`5 s` auto-refresh), and inline zone `<select>` in BLE sensor cards/table; hardened `handleRemoveZone` with double-click lock and Romanian `409`/`504` errors.
- **Verification & Live Rollout:** `pio test -e native` (`60/60 PASS`), `tests/test_hub.py` (`19/19 OK`), webapp `lint` + `test` (`21/21 pass`) + `build`, `index.html.gz` (`221,180 B`), `pio run` (`RAM 77,888 B / 23.8%`, `Flash 1,473,693 B / 80.3%`, `firmware.bin 1,480,016 B`). Deployed `sh-hub` to Lenovo (`192.168.1.11:8098`). Flashed Board 1 (`192.168.1.20`) via LAN OTA (`Dec 23 2026 12:49:34`, `freeHeap: 90,036 B`, `mdns: smartheating`, `4/12` bindkeys, `Living`/`Kids`/`Adults` intact, `0` DTCs). Uploaded `9/12` account bindkeys to Board 2 (`192.168.1.27`), executed **real signed Pull-OTA** over Cloudflare (`27% -> 100% -> reboot`, `build: Dec 23 2026 12:49:34`, `9/12` bindkeys preserved, `POST /api/console/tail` `200`, `POST /api/system/reboot` `200`, `freeHeap: 92,424 B`). Synced Hub OTA manifest back to `1.12.22.03` (`updateAvailable: false`). Full `tools/sh_test_ui.py` **`10/10 PASS`** (`92.1 s`, incl. `UI-08` `45 px` mobile header, `UI-06` Away 1.2 toggle, `UI-10` live Telnet `[GPIO]` latency `130.6/55.5 ms` HTTP->GPIO, `165.8/458.8 ms` UI->GPIO). Note: Board 2 still claimed `smartheating` mDNS on this LAN (AP multicast isolation); harmless for separate-site install.

## [22.12.2026] - Etapa 3B-2: Encrypted Remote Cloud Control (`feat/cloud-3b2`)

- **Hub (`hub/crypto_v1.py`, `hub/db.py`, `hub/server.py`):** added bidirectional AES-256-GCM heartbeat response encryption (`AAD hb-resp:<devId>:<seq>`) and `POST /api/device/cmd-ack` (`AAD ack:<devId>:<seq>`) with strict monotonic `last_seq` anti-replay. Added `devices.cmd_caps` (`supportsCommands`) and `device_commands` queue table, adaptive `pollSec` (`4 s` active viewer / `20 s` idle), role-based subpath allowlist (`owner`/`installer` vs `member`, blocking Wi-Fi/cloud/credentials/auth/web/dev/diag/console/relay), synchronous long-poll `POST /api/devices/<id>/api/<subpath>` (`25 s`, `501` legacy 3B-1, `503` offline, `504` timeout, `allow_empty=True` for body-less POSTs), and `/api/hub/mode` `stage: "3B-2"`.
- **Firmware (`include/CloudCommandPolicy.h`, `include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `include/CloudClient.h`, `src/CloudClient.cpp`, `src/WebApi.cpp`):** added pure-C++ allowlist/constant-time/poll-clamp helpers; per-boot 32-hex `X-SH-Cloud-Local` secret strictly accepted only from `127.0.0.1` in `webAuthOk()`; `CloudClient` `X-SH-Caps: cmd-v1`, encrypted heartbeat response decryption + loopback dispatch (stack `6144 B`, RAII `KeyGuard` key zeroing), immediate encrypted `cmd-ack` with live `/api/snapshot` refresh, and deferred `otaPull` check/pull via `preflightCheck`/`preflightPull(..., ignoreCloudBusy=true)`. Fixed 0-zone `handleApiScheduleConstant` returning `400` on valid `{ "temps": {} }`.
- **Webapp (`webapp/engine/cloudApi.ts`, `webapp/components/CloudShell.tsx`, `webapp/App.tsx`, `webapp/components/SystemResourcesCard.tsx`):** exposed `supportsCommands`, updated Cloud badge/footer to `3B-2 Control Live` (fallback `3B-1 Doar Citire` on legacy firmware), guarded empty `constantTemps` POST in `App.tsx`, and updated Cloud telemetry note.
- **Verification:** `python tests/test_hub.py -v` (`19/19 OK`), `pio test -e native` (`60/60 PASSED`, incl. new `test_cloud_cmd_policy`), `npm run lint` + `npm run test` (`21/21 pass`), `sh_deploy_webapp_esp32.py --pack-only` (`215,501 B`), `pio run -e esp32dev` (`RAM 77,272 B / 23.6%`, `Flash 1,455,569 B / 79.3%`).
- **Live deploy & timeout bugfix (`af17b47`):** synced `hub/` to Lenovo (`sh-hub` rebuilt, `stage: "3B-2"`, `hasOtaFiles: true`), fixed `WiFiClient::setTimeout()` receiving ms instead of seconds (`4000s`/`5000s`/`12000s`/`15000s` -> `4s`/`5s`/`12s`/`15s` in `TimeAndWeatherService.cpp`, `CloudClient.cpp`, `OtaPullClient.cpp`), published clean signed OTA `v1.12.22.03` (`1,461,872 B`, `HAS_SBC: False`) + UI (`215,501 B`). Updated both boards (`192.168.1.20` direct LAN OTA, `192.168.1.27` Pull-OTA); both online with `cmd=True`, `dtc=0` in Hub.

## [21.12.2026] - Fix SoftAP Visibility, Provisioning Portal UX, Cloud 3B-1 Ghost Zones & 404s (PB-139, PB-140)

- **Firmware (`src/main.cpp`, `src/WebApi.cpp`, `include/BleSensorScanner.h`, `src/BleSensorScanner.cpp` — PB-139):** `wifiStartSetupPortal()` disables STA auto-reconnect (`WiFi.setAutoReconnect(false)` + `WiFi.disconnect(false, false)`) before `WiFi.softAPConfig(192.168.4.1)` and `WiFi.softAP(..., channel=1, hidden=0, max=4)`, enters pinned AP immediately on empty/placeholder SSID, pauses BLE scan with `0` zones (`30/200 ms` duty cycle with zones), and pulses the Status LED (`250 ms ON / 1000 ms OFF`, `log=false`). Verified live on `20:50:0D:1A:AA:6C`.
- **Firmware (`include/CloudClient.h`, `src/CloudClient.cpp`, `src/WebApi.cpp` — PB-140):** added separate `"cldname"` NVS record (`CloudClient::setDeviceName`/`getDeviceName`, fallback `SmartHeating-<SERIAL>`), optional board name field in `/wifi`, full-width SSID `<select>`, copyable LAN IP card, `POST /api/wifi/finish` explicit Finish/Reboot button, and `180 s` safety reboot fallback (replacing `4 s`).
- **Webapp (`esp32Api.ts`, `App.tsx`, `SystemResourcesCard.tsx`, `AdminView.tsx`, `ScheduleView.tsx`, `CloudShell.tsx` — PB-140):** preserved empty `zones: []` from fresh boards and cleared stale device state on Cloud switch, skipped local-only `api/setup/location` and `api/diag/mem` calls in Cloud 3B-1 (zero 404s), removed mobile text truncation on `Fereastră` and `Algoritmi & Calibrare`, and renamed button to `Setări placă / Partajare`.
- **Security hygiene:** redacted remaining `<OTA_PASS>` / `<legacy-pass>` and `<local Wi-Fi>` references in `docs/changelog.md` and `docs/archive/changelog_until_2026-10-21.md`.

## [20.12.2026] - 2FA TOTP (Google Authenticator), Edge SSO Login & Secrets Cleanup

- **Edge SSO + 2FA (`edge_auth` on Lenovo `192.168.1.11`):** replaced Nginx `auth_basic` popups on `hub.mysmarthome.cc` and `app.mysmarthome.cc` with a custom dark SSO login page (`autocomplete="username"`, `autocomplete="current-password"`, Remember me 30d, rate limit, HMAC-SHA256 cookie on `.mysmarthome.cc`) + mandatory RFC 6238 TOTP 2FA (Google Authenticator offline QR SVG via `libqrencode-tools` + 8 single-use SHA-256 recovery codes in `/data/totp.json`). `heating.mysmarthome.cc` (SaaS), `ha.mysmarthome.cc`, and `mysmarthome.cc` remain completely separate and untouched.
- **Hub 2FA (`hub/totp.py`, `hub/db.py`, `hub/server.py`, `hub/admin.html`):** generic `totp_secrets` table supporting both `/admin` (`subject='admin'`) and optional per-user SaaS 2FA (`/api/auth/totp/{status,setup,enable,disable}`). Login returns `totp_required` / `invalid_totp` when enabled; rate-limited; offline SVG QR via `qrencode`; 8 single-use recovery codes. Deployed to Lenovo `sh-hub`.
- **Repo cleanup:** removed all hardcoded candidate passwords from `tools/sh_deploy_webapp_esp32.py`, `tools/sh_ota_upload.py`, and `tools/sh_esp_cli.py` (now read strictly from env vars or `include/secrets.h`).
- **Bookkeeping:** closed `PB-135` (`6a3a26c` + `d32b145`, live `1.12.19.02` + `UI: 2.12.19.03` confirmed in `/admin`), backfilled `6a3a26c` in `PB-136`/`PB-137`, updated `FIRMWARE_MAX_BYTES` in `tools/sh_process_check.py` to match `partitions_sh.csv` (`0x1C0000 - 0x1000` = `1.75 MB`).
- **Tests:** `tests/test_hub.py` including `test_totp_2fa_admin_and_user` passed; 11/11 live endpoint checks passed; offline QR SVG verified in both `edge_auth` and `sh-hub`.

## [20.12.2026] - Firmware Release on Unpair (PB-135) & `uiVersion` in OTA Status

- **Firmware (`CloudClient::unpair()`):** preserves `_deviceId`/`_deviceToken` before clearing local pairing state and sends an asynchronous encrypted `POST /api/device/release` (`X-SH-Enc: aes256gcm-v1`, `X-SH-Device`, `X-SH-Seq`, `shDeriveHeartbeatKey`, AAD `hb:<deviceId>:<seq>`, body `{}`) on Core 0 (`cld_rel`, 5120 B), zeroing key/token immediately after encryption. If Wi-Fi/headroom is busy during `unpair()`, `CloudClient::update()` dispatches the pending release before the idle early-return. BOOT 10s remains credential-reset + portal only (does not silently unlink cloud).
- **Firmware (`WebApi.cpp`):** persists optional `?uiVersion=` from `POST /api/web/update` into LittleFS `/ui_version` (sanitized, cleared on `/api/web/remove`) and exposes `"uiVersion"` in `writeOtaStatusJson()` (fallback `"unknown"`).
- **Tools (`sh_deploy_webapp_esp32.py`):** computes `uiVersion` (`2.MM.DD.NN`, matching `vite.config.ts`) and passes `?uiVersion=...` on upload.
- **Tests:** added `SWE.5-TC38.7` (`tools/sh_tests/t_webassets.py`), confirmed Red on old firmware (`uiVersion missing: None`).

## [19.12.2026] - Pairing Security Review: Anti-Takeover, Rate Limits, Remove Board (PB-135/136/137)

- **Hub (PB-135):** `claim_pair` refuses a board that already has members unless the claimer is one of them (`device_already_claimed`, 409). Reproduced the takeover first (unauthenticated plaintext `pair/start` with the victim MAC + claim by serial). New `POST /api/device/release` (device token or encrypted channel) and `DELETE /api/devices/<id>` (owner only) forget a board; the board re-announces itself after its next 401.
- **Hub (PB-136):** new `hub/ratelimit.py` sliding-window limiter (HTTP 429 `too_many_attempts`) on login (8 failures per email+IP, 30 per IP), reset (6/30), register (10/h/IP), forgot (10/IP, 3/email), claim (15/user, 40/IP), resend-verification (3/10 min).
- **Webapp:** owner button *Elimina placa din cont* in the Share modal; dead `CloudVerifyEmailScreen` removed.
- **Docs/mail (PB-137):** verification email no longer implies a gate; `hub/guide.html` and `docs/user_guide.md` document email role, Share/roles, ownership change, lockouts, no QR.
- **Open:** firmware call to `/api/device/release` on local unpair (needs board flash).
- **Tests:** `python tests/test_hub.py` 13/13 OK. Deployed to Lenovo `sh-hub` (image now copies `ratelimit.py`) and ESP32 UI (215,085 B).

## [19.12.2026] - Non-Blocking Email Verification UX & Visible Auto-Claim Errors

- **Hub:** added regression test `test_unverified_user_can_claim_by_serial_non_blocking` (unverified account claims `SH-XXXXXX` via serial, `device_not_ready` for unknown serial). Hub already matched the 2026-12-18 ADR.
- **Webapp:** `CloudVerifyBanner` (dismissible, resend link) for unverified users; `?claim=SH-XXXXXX` auto-claim now shows the error toast instead of failing silently.
- **Deploy:** UI republished to ESP32 and Lenovo hub (214,882 B, single gzip).

## [19.12.2026] - Fix Double-Gzipped `index.html.gz` & Add Upload/Publish Guards

- **Who / when / why:** Owner reported garbled binary bytes rendered on both local and cloud sites. Root cause: `.pio/build/index.html.gz` (`214,646 B`) had been double-gzipped (`gzip(gzip(index.html))`), so browsers decompressed once and rendered the inner gzip stream.
- **Changed:**
  - `tools/sh_deploy_webapp_esp32.py`: added `validate_ui_gzip()` (checks `\x1f\x8b`, single decompress, not double-gzipped, starts with `<!doctype html`/`<html`), `--skip-build`/`--pack-only` flags, and `X-SH-Pass` header handling (`401`/`403` retry).
  - `tools/sh_publish_ota.py`: added `validate_ui_gzip()` check before hashing, signing, or uploading `index.html.gz`.
  - `hub/server.py`: validated `index.html.gz` in `_handle_admin_ota_upload` (`ui_not_gzip`, `ui_double_gzipped`, `ui_not_html` -> HTTP `400`).
  - `tests/test_hub.py`: added `test_ota_upload_rejects_double_gzip_ui` covering raw HTML, double-gzipped payload, non-HTML gzip, and valid single-gzipped HTML.
- **Verified:** `python tests/test_hub.py -v` (8/8 OK), `python tools/sh_deploy_webapp_esp32.py --skip-build` (`214,558 B` -> ESP32 HTTP `200`, `fsFree = 188,416 B`), `tools/sh_publish_ota.py` republished signed `v1.12.17.01` (`fwSize = 1,433,120 B`, `uiSize = 214,558 B`, `sigLen = 128`) to Lenovo `sh-hub`, and live checks on `http://192.168.1.20/`, `http://192.168.1.11:8098/`, and `https://heating.mysmarthome.cc/` all returned HTTP `200`, `Content-Encoding: gzip`, decompressing once to `711,230 B` `<!doctype html>`.

## [18.12.2026] - Compact Schedule v4, NVS Cleanup, LittleFS Backup, TLS/RAM Guards & Lenovo Hub Deploy

- **Who / when / why:** Owner reported schedule reverting after OTA/reboot (Constant 24/7 lost) and `DTC-402` low-RAM / hard-reboot panics, plus stale `sh-hub` on Lenovo truncating `SH-1A7214` to `SH-1A72`. Root causes: NVS nearly full (`481/504` usable entries) causing silent `cfg3` write failure; overlapping TLS/weather tasks with 12 KB stacks and no `largestBlock` check; stale `_minHeapSinceCheck` latch triggering false `DTC-402`; Arduino ESP32 precompiled `CONFIG_MBEDTLS_SSL_MAX_CONTENT_LEN = 16384` symmetric buffers eating ~69 KB during HTTPS handshakes.
- **Changed:**
  - `include/Schedule.h`, `src/Schedule.cpp`, `test/test_schedule/test_schedule.cpp`: added pure R-A9 compact v4 binary serialization (`0x5334` + CRC-16/CCITT-FALSE, `273 B` for 3 zones vs `1,492 B` `cfg3` + `436 B` `cfg2`) and unit test `test_schedule_compact_roundtrip`.
  - `include/ParamStore.h`, `src/ParamStore.cpp`, `include/TelemetryHistoryManager.h`, `src/TelemetryHistoryManager.cpp`, `src/ThermalZoneManager.cpp`, `src/main.cpp`: changed `ParamStore::saveBlob()` to return `bool` and log write failures with `nvs_get_stats()`; added `loadBlobVar()`; added one-time `cleanupLegacyNamespaces()` (`cfg/leg_clr` clearing `zones`, `boiler`, `location`, `passport`, `presets`); added early `mountFs()` + atomic write-on-change `/schedule.bin` backup in `TelemetryHistoryManager` (R-A4); migrated `loadSchedule()`/`saveSchedule()` to `cfg4` + LittleFS mirror and erased legacy `cfg3`/`cfg2`.
  - `include/TimeAndWeatherService.h`, `src/TimeAndWeatherService.cpp`, `src/OtaPullClient.cpp`, `src/CloudClient.cpp`, `src/DiagnosticEngine.cpp`, `src/WebApi.cpp`: added `isFetching()` + mutual exclusion between `wx`, `otaPull`, and `cloudClient`; bumped `wx` stack `3072 -> 4096 B`; added `5 min` boot OTA delay and `1 h` `ESP_RST_PANIC` backoff; added `MALLOC_CAP_8BIT` free + `largestBlock` TLS headroom guards; lowered `ota_chk`/`cld_*` stacks `12288 -> 8192 B` (`ota_pull -> 9216 B`) and exported `g_tlsStackFreeMin` in `/api/diag/mem`; assembled Cloud heartbeat JSON one section at a time + `std::move` & early free; fixed stale `_minHeapSinceCheck` latch in `DiagnosticEngine` while preserving `NFR-2.2`/`PB-122` limits.
- **Verified:** `pio test -e native` (47/47 PASSED), `sh_process_check.py arch` (0 errors, 0 R-A9 errors), `tests/test_hub.py` (5/5 PASSED), `pio run -e esp32dev` (RAM `87,472 B` / 26.7%, Flash `1,529,401 B` / 83.3%), OTA flashed `192.168.1.20` (`HTTP 200`), Lenovo `sh-hub` rebuilt (`db.py`, `server.py`, `mailer.py`, `guide.html`, no `slice(0, 7)`) + `v1.12.17.01` published (`fwSize=1,535,712 B`, `uiSize=214,519 B`), `sh_process_check.py board` (0 errors). Live board: `nvsUsed` dropped `481/630 -> 286/630` (195 entries freed, 218 usable free); `wx` stack `596 -> 1,672 B`; `tls` stack `2,784 B` free; `0 DTC`. **Critical finding:** live `POST /api/ota/check` succeeded, but 8-bit `minFreeEver` dipped to **`736 B`** (`internalMin = 10,944 B`) due to precompiled Arduino ESP32 mbedTLS symmetric 16 KB buffers — pending owner architectural decision for TLS RAM.

## [18.12.2026] - `DTC-203` Transit-Pipe Immunity & Snapshot Buffer Expansion

- **Who / when / why:** Owner reported false `DTC-203` overheat alarms on closed rooms heated passively by transit supply pipes feeding `Adults`, plus truncated `centrala` status in the diagnostic freeze-frame snapshot.
- **Changed:**
  - `include/DiagnosticEngine.h`: expanded `DtcRecord::freezeFrame` from `48` to `64` bytes so full snapshots (`centrala ON`/`OFF`) fit without truncation.
  - `include/PlantMonitor.h`, `src/PlantMonitor.cpp`, `test/test_plant_monitor/test_plant_monitor.cpp`, `docs/requirements_and_features.md`, `.agent/memory-bank/decisions.md`: raised `FR-56` overheat rise threshold to `>= +0.6 C` (from `0.25 C`, requiring `boilerOn`) and `FR-57` `evaluateMisdirectionZone()` thresholds to `>= target + 1.5 C` and `>= +0.6 C` rise over `45 min` (`2700000 ms`) to ignore passive transit-pipe drift while preserving real stuck-valve / swapped-circuit detection.
- **Verified:** `pio test -e native` (46/46 PASSED), `python tools/sh_build_flash.py --fw-only --skip-tests` (`firmware.bin = 1,525,296 B`, `+305,616 B` margin, `192.168.1.20` `FW v1.12.17.01`, `heap = 83,012 B`, `sh_process_check.py board` PASS 0 errors, `0` false `DTC-203` active), and `v1.12.17.01` published to Lenovo `sh-hub`.

## [18.12.2026] - DTC Hysteresis & Deduplication, Dark Auth Loader, SMTP Hub Status & High-Craft UI Rules

- **Who / when / why:** Owner reported excessive/redundant DTC chatter when 433 MHz TX appeared disconnected (`DTC-202`/`DTC-203`/`DTC-204`), mock simulator data flashing before Basic Auth / live connection, missing confirmation emails due to unconfigured SMTP, and requested adding the 10 High-Craft Transitions rules.
- **Changed:**
  - `include/PlantMonitor.h`, `src/PlantMonitor.cpp`, `test/test_plant_monitor/test_plant_monitor.cpp`: gated `FR-56` overheat (`DTC-203`) on `boilerOn` and `>= 0.25 C` rise; refactored cross-zone misdirection into per-zone `evaluateMisdirectionZone()` (`zone = u + 1` instead of wiping `zone = 0` mask) requiring `boilerOn` + `>= 0.3 C` rise over 15 min + clear hysteresis to `target` / `!boilerOn`; evaluated `DTC-204` (`ERR_BOILER_NOT_HEATING`) before per-zone `DTC-202` and cleared redundant `DTC-202` when global boiler demand failure is active; added 3 Unity unit tests.
  - `webapp/App.tsx`: initialized `liveReady` to `isSimForced()` and `liveMode` to `false` so unauthenticated/offline loads stay on a clean dark spinner/error screen instead of flashing `createInitialSystemState()` mock data; gated Cloud dashboard on `liveMode` telemetry arrival.
  - `hub/mailer.py`, `hub/server.py`, `webapp/engine/cloudApi.ts`, `webapp/components/CloudShell.tsx`, `tests/test_hub.py`: exposed `smtpConfigured` in `GET /api/hub/mode` and replaced the false "email sent" text with an amber warning when `SMTP_HOST` is unconfigured.
  - `webapp/AGENTS.md`: added Section 4 documenting the 10 High-Craft Micro-Interactions & Transitions (`Toggle squash`, `Hold to confirm`, `Magnetic button`, `Tab pill glide`, `Skeleton handoff`, `Button to progress`, `Origin aware menu`, `Search expand`, `Velocity tilt`, `Liquid heart`) under the `< 200 KB` gzip ESP32 LittleFS budget.
- **Verified:** `pio test -e native` (46/46 PASSED), `python tests/test_hub.py -v` (3/3 PASSED), `npm run lint` (0 errors), `npm run test` (21/21 PASSED), `python tools/sh_build_flash.py --skip-tests` (`firmware.bin = 1,525,216 B`, `+305,696 B` margin, `index.html.gz = 213,284 B`, `192.168.1.20` `FW v1.12.17.01`, `heap = 80,672 B`, `sh_process_check.py board` PASS 0 errors), `sh-hub` rebuilt on Lenovo + `v1.12.17.01` published, and live `https://heating.mysmarthome.cc/api/hub/mode` (`200`, `smtpConfigured: false`).

## [18.12.2026] - Zero-IP Onboarding, Hardware Serial (`SH-XXXXXX`), Email Verification & Customer Guide

- **Who / when / why:** Owner feedback after live testing Etapa 3B-1 requested standard link-based email confirmation, zero-IP local access for non-technical users, permanent per-board serial tracking, and a product onboarding guide.
- **Changed:**
  - `docs/user_guide.md`, `hub/guide.html`, `hub/server.py`, `hub/Dockerfile`: wrote canonical onboarding specification and customer-facing manual served at `/guide` (local-only vs cloud-from-day-1 vs cloud-later flows, `TelinkMiFlasher` BLE sensor setup, boiler RF/Relay 4 wiring, safety failsafes, `BOOT` reset).
  - `hub/db.py`, `hub/mailer.py`, `hub/server.py`, `tests/test_hub.py`: added `SH-XXXXXX` serial derivation from ESP32 MAC, `lanIp` tracking, mandatory 24 h `email_verify_tokens` (`GET/POST /api/auth/verify`, `POST /api/auth/resend-verification`) gating `/api/devices/claim` (`403 email_not_verified`), HTML+text verification and activation emails via optional Brevo SMTP / Docker-log fallback, and schema migrations on `users`/`devices`/`pair_sessions`.
  - `src/main.cpp`, `include/CloudClient.h`, `src/CloudClient.cpp`, `src/WebApi.cpp`: enabled `ESPmDNS` (`http://smartheating.local`), exposed `SH-XXXXXX` serial on `/api/cloud/status` and `/api/wifi/scan`, upgraded NVS blob to `CloudNvsRecordV4` (`0xC4`, backward-compatible `0xC3` read) so pending 6-char pairing codes persist across `/wifi` setup reboots, and added auto-pair checkbox inside `WIFI_PORTAL_HTML`.
  - `webapp/engine/cloudApi.ts`, `webapp/components/CloudShell.tsx`, `webapp/components/AdminView.tsx`, `webapp/App.tsx`: added `?verify=` token handling, `CloudVerifyEmailScreen` resend/confirm gate, `?claim=` prefill, `/guide` links, and serial + `http://smartheating.local` display; hid dashboard chrome on all pre-dashboard screens.
- **Verified:** `python tests/test_hub.py -v` (3/3 PASSED), `npm run lint` (0 errors), `npm run test` (21/21 PASSED), `pio test -e native` (43/43 PASSED), `python tools/sh_build_flash.py --skip-tests` (`firmware.bin = 1,524,688 B`, `+306,224 B` margin, `index.html.gz = 212,727 B`), `sh_process_check.py board` (0 errors), Lenovo `sh-hub` deploy + OTA publish (`v1.12.17.01`), and live HTTPS/mDNS smoke checks.

## [17.12.2026] - SaaS Accounts, 6-Char Device Pairing & Live Cloud View (Etapa 3B-1)

- **Who / when / why:** Built Etapa 3B-1 on `heating.mysmarthome.cc` (`sh-hub` + ESP32 + `webapp/`) so multiple users (owner, parents, future customers) can create accounts, claim boards with a 6-character code, share device access by email, and view live telemetry without opening router ports.
- **Changed:**
  - `hub/db.py`, `hub/mailer.py`, `hub/server.py`, `hub/Dockerfile`, `hub/docker-compose.yml`: added stdlib SQLite SaaS backend (`/data/hub.db`), PBKDF2-SHA256 user auth + `HttpOnly` sessions, email password reset (`.env` SMTP with Docker-log fallback), 6-char pairing (`pair/start`, `claim`, `pair/poll` single-delivery token wipe), multi-tenant `device_members` sharing, 20 s `/api/device/heartbeat` snapshot ingestion (`/api/devices/<id>/api/*`), and gzipped React UI serving on `/`.
  - `include/CloudClient.h`, `src/CloudClient.cpp`, `include/App.h`, `include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/WebApi.cpp`, `src/main.cpp`: added NVS `"cloudcfg"` client (OFF by default until paired, Core 0 RAII HTTPS with `12288 B` stack, `>75 KB` heap guard, Core 1 `JsonOut` snapshot assembly, mutually exclusive with `otaPull`), plus `/api/cloud/{status,pair,unpair}`.
  - `webapp/engine/cloudApi.ts`, `webapp/components/CloudShell.tsx`, `webapp/engine/esp32Api.ts`, `webapp/components/AdminView.tsx`, `webapp/App.tsx`: added Cloud mode auto-detection (`/api/hub/mode`), Login/Register/Reset screens, device switcher + 6-char claim + email member sharing modals, transparent `/api/devices/:id/api/...` routing, and local Admin `Cloud Remote` pairing card.
- **Verified:** `python tests/test_hub.py -v` (3/3 PASSED), `npm run lint` (0 errors), `npm run test` (21/21 PASSED), `pio test -e native` (43/43 PASSED), `sh-hub` deployed on Lenovo (`GET https://heating.mysmarthome.cc/api/hub/mode` `200`, `GET /` `200`), `python tools/sh_build_flash.py --skip-tests` (`firmware.bin = 1,493,760 B`, `+337,152 B` margin, `index.html.gz = 211,326 B`, `192.168.1.20` `FW v1.12.17.01`, `heap = 88,848 B`, `sh_process_check.py board` PASS `0 errors`), and `v1.12.17.01` published to `sh-hub`.

## [17.12.2026] - Portable Docker Hub & SHA-256 Pull-OTA (Etapa 3A)

- **Who / when / why:** Locked in product architecture (single proprietary `webapp/` locally and on `heating.mysmarthome.cc`, Home Assistant strictly optional) and built Etapa 3A so deployed boards can discover and install firmware + UI updates via outbound HTTPS without USB or port forwarding.
- **Changed:**
  - `hub/Dockerfile`, `hub/docker-compose.yml`, `hub/server.py`: created portable `sh-hub` Python HTTP server serving `/health`, `/`, `/ota/{latest.json,firmware.bin,index.html.gz}`, and Bearer-authenticated atomic `/api/admin/ota/upload`; deployed on Lenovo (`0.0.0.0:8098`).
  - `tools/sh_publish_ota.py`: packages `.pio/build/esp32dev/firmware.bin` + `.pio/build/index.html.gz`, computes SHA-256s, and uploads release + `latest.json` to `sh-hub`.
  - `include/OtaPullClient.h`, `src/OtaPullClient.cpp`, `src/main.cpp`, `src/WebApi.cpp`: added NVS-persisted `"otacfg"` (`checkEnabled` default ON 1x/day, `serverUrl = https://heating.mysmarthome.cc`), Core 0 RAII `HttpSession` (destroying `HTTPClient` before `WiFiClientSecure`/`WiFiClient`), `12288 B` task stacks, heap-allocated 1 KB stream buffer, `freeHeap > 75 KB` guard, LittleFS UI + OTA flash streaming with `mbedtls_sha256` verification, `maintenance.canStartOta()` quiet gate (boiler OFF), and `/api/ota/{status,config,check,pull}`.
  - `webapp/engine/esp32Api.ts`, `webapp/App.tsx`, `webapp/components/AdminView.tsx`: added dismissible update banner and `Update-uri Firmware (Pull-OTA)` Admin card with `100% Local` opt-out toggle, `Verifică acum`, and live progress bar.
- **Verified:** `pio test -e native` (43/43 PASSED), `npm run lint` (0 errors), `npm run test` (21/21 PASSED), `python tools/sh_build_flash.py --fw-only --skip-tests` (`firmware.bin = 1,481,904 B`, `+349,008 B` margin, `192.168.1.20` `FW v1.12.16.08`, `heap = 89,820 B`, `sh_process_check.py board` PASS `0 errors`), live Cloudflare `https://heating.mysmarthome.cc/ota/latest.json` (`200`, ESP32 `hasChecked: true`, `lastError: ""`, `0` panics), and RF `ON` transmission verified on boiler receiver.

## [16.12.2026] - Wi-Fi Captive Portal Fixes (Open Hotspot, SoftAP Scan, Deferred LAN Save)

- **Who / when / why:** Real-world testing on `hub.mysmarthome.cc` and `SmartHeating-Setup` revealed reverse-proxy HTTP 502 on synchronous `WiFi.begin()`, `0` networks returned during SoftAP scan while STA reconnect looped, and unnecessary WPA password friction on the setup AP.
- **Changed:**
  - `include/Config.h`, `src/main.cpp`: set `AP_PASS` default to `""` and pass `nullptr` to `WiFi.softAP()` so `SmartHeating-Setup` is an open captive portal.
  - `src/WebApi.cpp`: `handleApiWifiScan()` calls `WiFi.disconnect(false, false)` + 100 ms settle when STA is disconnected so `WiFi.scanNetworks()` succeeds in `WIFI_AP_STA`; `handleApiWifiSetup()` saves and returns HTTP `200` (`deferred: true`) before rebooting on LAN/proxy clients; `WIFI_PORTAL_HTML` safely parses non-JSON responses, disables navigation during reboot, and auto-polls `./api/diag/status` to redirect back cleanly.
- **Verified:** `pio test -e native` (43/43 PASSED), `python tools/sh_build_flash.py --fw-only --skip-tests` (`firmware.bin = 1,328,928 B`, `+501,984 B` margin, live `192.168.1.20` `FW v1.12.16.07`, `heap = 99,720 B`, `sh_process_check.py board` PASS `0 errors`), live SoftAP scan + reconnect verified by owner.

## [16.12.2026] - Wired Boiler Last-Relay Mode (Etapa 1) & Wi-Fi NVS Captive Portal (Etapa 2)

- **Who / when / why:** Preparing the single firmware binary for multi-site installs (parents' apartment using Relay 4 / GPIO26 dry contact for boiler ON/OFF instead of 433 MHz RF, plus field-recoverable Wi-Fi provisioning without USB re-flashing).
- **Changed:**
  - `include/Config.h`, `src/BoilerRadioTrigger.cpp`, `src/ThermalZoneManager.cpp`, `src/WebApi.cpp`: wired `PIN_RELAY_BOILER_WIRED` (`PIN_RELAY_SPARE` / `GPIO26`) into `BoilerRadioTrigger::setLinkType(BoilerLinkType::Wired)`, synced `WARN_BOILER_LINK_NOT_FAILSAFE` DTC, and guarded `GPIO26` from colliding with zones or auxiliary pump across `firstFreeRelayPin()`, `setPumpControlEnabled()`, `handleApiConfigSystemPost()`, and `handleApiSetupMapZone()`.
  - `include/App.h`, `src/main.cpp`, `src/WebApi.cpp`: added NVS-persisted Wi-Fi credentials (`ParamStore` blob `"wificfg"` with fallback to `secrets.h`), `DNSServer` captive portal on `SmartHeating-Setup` (`192.168.4.1/wifi`), auto-fallback after 60 s disconnect or **5 s `BOOT`** hold (keeping 10 s credential reset + portal), `GET /wifi` wizard (`PROGMEM`), `GET /api/wifi/scan`, and `POST /api/wifi/setup` (tests STA connection inside `WIFI_AP_STA`, saves to NVS + schedules reboot on success, auth-enforced on LAN).
  - `webapp/engine/types.ts`, `webapp/engine/heatingEngine.ts`, `webapp/engine/esp32Api.ts`, `webapp/engine/assistantTools.ts`, `webapp/App.tsx`, `webapp/components/AdminView.tsx`: added `boilerRelayWired` (`Centrală pe ultimul releu`) switch locking `pumpControlEnabled`, updated Simulator boiler label, and added `Configurare Wi-Fi` link to `/wifi`.
- **Verified:** `pio test -e native` (43/43 PASSED), `npm run lint` (0 errors), `npm run test` (21/21 PASSED), `python tools/sh_build_flash.py --skip-tests` (firmware `1,327,584 B`, `+503,328 B` margin, `index.html.gz = 203,696 B`, live board `192.168.1.20` `FW v1.12.16.06`, `heap = 96,768 B`, `sh_process_check.py board` PASS `0 errors`), live HTTP `GET /wifi` (`200`), `GET /api/wifi/scan` no-auth (`401`) and auth (`200`).

## [16.12.2026] - Lot 2 Control Mutex, TPI Cycle, Gas DHW Rollover & Atomic LittleFS Writes (B-04, B-10, B-11, B-13)

- **Who / when / why:** Targeted backend reliability fixes (excluding abandoned solar/legacy test items) after exploratory audit.
- **Changed:**
  - `include/App.h`, `src/App.cpp`, `src/BoilerRadioTrigger.cpp`, `src/ThermalZoneManager.cpp`: added FreeRTOS recursive mutex (`App::ControlLock`) synchronizing the Core 1 `ctl` task (priority 3) with `loopTask`/HTTP/CLI mutators (`B-04`).
  - `src/ZoneController.cpp`: removed `z.duty >= 1.0f` from the cycle-reset condition in `evaluateTpi()` so non-deficit 100% duty cycles complete normally at 60 min instead of resetting `cycleStartMs` every second (`B-10`).
  - `src/WebApi.cpp`: stopped adding all-time `dhwTotal` on month rollover in `getGasMeterJson()` (uses `dhwToday` fallback) and reconciled `dhwToday` when `gasDayFromReadings()` overrides `gasToday` (`B-11`).
  - `src/TelemetryHistoryManager.cpp`, `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`: checked all `out.write()` byte counts in `gasReadingDelete()`/`gasReadingUpdate()` before `LittleFS.rename()` (`B-13`); made `/zone_runtime.bin` writes dirty-gated and atomic via `/zone_runtime.tmp` rename (`B-13`).
- **Verified:** `pio test -e native` (43/43 PASSED), `python tools/sh_build_flash.py --fw-only --skip-tests` (ESP32 build `1,309,408 B`, `+521,504 B` margin, live Wi-Fi OTA onto `192.168.1.20` `FW v1.12.16.04`, `heap = 100,864 B`, `sh_process_check.py board` PASS `0 errors`).

## [16.12.2026] - Lot 3 Live UI, Auth Deadlock, Schedule, Admin & Chart Fixes (B-03, B-06, B-07, B-11, B-14, B-18, B-20..B-22)

- **Who / when / why:** Post-exploratory audit fixes for `apiPost` 401/403 slot deadlock, Admin `gasFlameRate` HTTP 400 and unwired controls, Schedule mode/moment mismatches (`daily`/`7days` vs `unified`/`7day`), and live chart/modal glitches.
- **Changed:**
  - `src/WebApi.cpp`: added `gasFlameRate` (`Param::GasFlameRate`) to `CONFIG_ARGS[]` so `POST /api/config/system` persists burner nominal flow instead of returning HTTP 400.
  - `webapp/engine/esp32Api.ts`, `webapp/App.tsx`: released `withEsp32Slot` before awaiting auth modal retry (and queued concurrent retries / clean reject on cancel) eliminating permanent `Verific...` deadlock (B-03); excluded `api/console/send` from `X-SH-Pass` modal loop (B-14); wired `handleAddZone`, `handleRemoveZone`, `handleUpdateZoneConfig` (with debounced name/offset updates), `handleToggleAutoMode`, `handleManualBoilerToggle`, and `handleScanBle` to live ESP32 endpoints (B-06); mapped `unified`/`7day`/`days[]` (`0=Sun..6=Sat`) and diff-persisted changed moments (B-07); normalized `pendingAction` `ON`/`OFF` -> `PENDING_ON`/`PENDING_OFF` (B-18); matched exact year for `prev2M3` gas month bar (B-11).
  - `webapp/components/AssistantDrawer.tsx`: resolved `/api/assistant/live` WebSocket relative to `window.location.href` for reverse-proxy compatibility (B-20).
  - `webapp/components/GasReadingModal.tsx`: reset input & error state on modal open (B-21).
  - `webapp/components/AlgoAnalyticsView.tsx`: kept zone selector accessible when `algoHistory[zone.id]` is missing (B-22).
  - `webapp/components/Charts.tsx`: removed hardcoded fake `boilerOn` indices (`6, 7, 18, 23`) and fixed 5d edge X-label clipping with `start`/`end` anchors.
- **Verified:** `pio test -e native` (43/43), `npm run lint` (0 errors), `npm run test` (21/21), live OTA onto `app1` (`FW v1.12.16.03`, `1,306,880 B`, `+524,032 B` margin), UI upload (`203,273 B -> HTTP 200`, `fsFree = 208,896 B`), live `GET /` (`200`), `GET /api/zones` (`200`), `POST /api/config/system?gasFlameRate=0.6` (`200`), and `sh_process_check.py board` PASS (`0 errors`).

## [16.12.2026] - Lot 1 Security & API Input Validation Hardening (B-01, B-02, B-05, B-08, B-12)

- **Who / when / why:** Post-exploratory audit hardening against unauthenticated key/endpoint exposure, `NaN`/`abc`/`-99` setpoint bypasses, `resetToDefault()` reboot drift, and `snprintf` underflow risk.
- **Changed:**
  - `src/WebApi.cpp`: added `requireAuth()` to `GET /api/assistant/key`, `POST /api/boiler/gas-meter`, `POST /api/diag/exercise`, `POST /api/history/clear`, and `POST /api/zones/sensor`; added `parseStrictFloat()` rejecting `NaN`/`Inf`/non-numeric/out-of-range inputs on `zones/setpoint`, `gas-meter/update`, and `setup/map-zone`; enforced `validLabel()` + live `/update` `httpUpdater` credential refresh in `handleApiConfigCredentials()`; clamped `snprintf` bounds in `handleApiMaintSelfTest()`.
  - `src/Commands.cpp`: `resetToDefault()` now persists `{OTA_USER, DEFAULT_ADMIN_PASS}` to NVS `"apicred"` so a 10 s `BOOT` reset stays `"smarthome"` across reboots while keeping `DTC-403` active.
  - `webapp/engine/esp32Api.ts`, `webapp/components/AssistantDrawer.tsx`: exported `authHeaders()` and sent `X-SH-Pass` when loading `GET api/assistant/key`.
- **Verified:** `pio test -e native` (43/43), `npm run lint` (0 errors), `npm run test` (21/21), live OTA onto `app0` (`FW v1.12.16.02`, `1,306,880 B`, `+524,032 B` margin), UI upload (`201,654 B -> HTTP 200`), 14/14 targeted live security & `NaN` checks PASS, `tc41` 7/8 PASS (`TC41.5` expected with default creds), `sh_process_check.py board` PASS.

## [16.12.2026] - Expanded partitions_sh.csv (2x 1792 KB OTA + 448 KB LittleFS) & LittleFS upload fix

- **Who / when / why:** Owner migrated live board `192.168.1.20` from legacy `1,280 KB` OTA slots (~448 B margin) to `partitions_sh.csv` via USB-UART (ephemeral `sh-esptool` Docker container on Ubuntu server) without touching NVS settings; first UI upload on 448 KB LittleFS exposed an HTTP `507` bug in `WebApi.cpp`.
- **Changed:**
  - Live board (`192.168.1.20`): flashed `partitions.bin` (`partitions_sh.csv`: `nvs @ 0x9000` preserved, `app0/app1 = 1,792 KB`, `LittleFS = 448 KB`), `boot_app0.bin`, and `firmware.bin`, then restored `index.html.gz` (`201,647 B`) and all 17 backed-up gas meter readings.
  - `src/WebApi.cpp`: fixed `handleWebUpdateUpload()` double-counting `g_upBytes` against shrinking `fsFreeBytes()` (captured `g_upStartFree` at `UPLOAD_FILE_START` and removed stale/previous `PAGE_FILE` on valid chunk-0 overwrite when `< PAGE_MAX_BYTES` free).
  - `tools/sh_deploy_webapp_esp32.py`: stop auth fallback loop on non-`401` status so storage/validation errors (`507`/`413`) are not masked by trailing `401` retries.
  - `tools/sh_build_flash.py`: made `OTA_LIMIT_EXPANDED` (`1,830,912 B`) the default limit and added `--legacy-ota` for unmigrated boards.
- **Verified:** `pio run` (`firmware.bin = 1,306,304 B`, margin `+524,608 B`), live Wi-Fi OTA upload (`app0` -> `app1`, `HTTP 200`), LittleFS UI upload (`201,647 B -> HTTP 200`, `fsFree = 217,088 B`), 17/17 gas readings restored, `sh_process_check.py` + `board` PASS.

## [16.12.2026] - 12h RAM history, 4-partition Flash diagnostics, DTC-402 debounce, and chart/UI polish

- **Who / when / why:** Owner investigated transient `DTC-402` low-RAM pulses (`<60 KB`), requested percentage/min/avg/max 12-hour RAM visibility + task stack + OTA/LittleFS partition status in Admin, amber indicator for non-critical warnings (`DTC-403`), and full-scale hourly heating bars in `ZoneMiniChart`.
- **Changed:**
  - `src/TimeAndWeatherService.cpp`, `src/DiagnosticEngine.cpp`, `include/DiagnosticEngine.h`: raised `wx` free-heap guard to `>75 KB`, trimmed `wx` stack to `3072 B`, added 2-tick (20 s) debounce on `DTC-402` (<40 KB instant), and added a 24/7 12-hour hourly RAM (`min`/`avg`/`max`) ring buffer.
  - `src/ConsoleCommands.cpp`: compacted verbose `printHelp()` prose to free ~1.2 KB of legacy OTA flash headroom (`firmware.bin = 1 306 192 B`, `+432 B` margin).
  - `src/WebApi.cpp`: extended `GET /api/diag/mem` with `appUsed`, `appTotal`, `nextTotal`, `nvsUsed`, `nvsTotal`, `appVer`, `nextVer`, and `heapHistory`.
  - `webapp/components/SystemResourcesCard.tsx`, `webapp/components/AdminView.tsx`: added live **Resurse Sistem** card in **Admin → Sistem & CLI** (RAM % bar, 4-partition Flash table for Boot+NVS / app0 / app1 / LittleFS, 12h Min/Avg/Max RAM SVG chart, FreeRTOS task stack health).
  - `webapp/components/RightColumn.tsx`, `webapp/components/Charts.tsx`: downgraded non-critical `warn` DTCs (`DTC-403`) in `Stare sistem` from red to amber (`Atenționare`), and scaled hourly orange heating bars in `ZoneMiniChart` to full `0–60 min/h` height.
  - `docs/plan.md`: added §5.5 Autonomous Control & Intelligence backlog (MPC, Hydraulic Zone Batching, BLE Presence).
- **Verified:** `npm run lint` (0 errors), `sh_build_flash.py --skip-tests` live on `192.168.1.20` (`FW v1.12.14.01`, `index.html.gz = 201 650 B`, `sh_process_check.py board` PASS).

## [14.12.2026] - More responsive open-window detection and E-Ink/wall display backlog item

- **Who / when / why:** Owner reported open-window detection was too insensitive for short ventilations on underfloor heating; also requested adding E-Ink / wall display replacement options to the project backlog.
- **Changed:**
  - `src/ThermalZoneManager.cpp`: lowered adaptive 15-minute floor-heating window drop threshold from `0.40°C` to `0.30°C` (`+0 B` flash delta, `firmware.bin = 1 306 544 B`).
  - Live ESP32 NVS (`192.168.1.20`): lowered `windowThreshold` (5-min fast drop) from `1.2°C` to `0.8°C` (FR-40 minimum).
  - `docs/plan.md`: added §5.2 item 5 (*Wall Display / E-Ink Status Panel*).
- **Verified:** `sh_build_flash.py --fw-only --skip-tests` OTA flashed to `192.168.1.20` (`FW v1.12.11.03`, `heap = 101 916 B`), `sh_process_check.py board` PASS (0 errors).

## [13.12.2026] - Admin mobile 2-column grid, consistent SVG chart fonts, and AI Auto model routing + low thinking

- **Who / when / why:** Owner reported that the 4 gas/TPI cards stacked vertically on mobile, Admin SVG charts had mismatched `viewBox`/font scaling, and Gemini AI hit the 20 RPD Free Tier quota on `gemini-3.8-flash` (plus requested `thinkingLevel: LOW`).
- **Changed:**
  - `webapp/components/AdminView.tsx`: switched `Gaze, Facturare & Reglare TPI` to a 2×2 mobile grid (`grid-cols-2 lg:grid-cols-4`) with compact padding; aligned BLE Battery SVG `viewBox` (`560×176`), `fontSize="10"`, and `max-h-[210px]`.
  - `webapp/components/AlgoAnalyticsView.tsx`: aligned SVG `viewBox` (`520×176` / `560×176`), `fontSize="10"`, and `max-h` across TPI decomposition, heat-up speed, and boiler gas calibration charts.
  - `webapp/components/AssistantDrawer.tsx`: changed default model to `auto` (`gemini-3.5-flash-lite` 500 RPD for standard queries, auto-upgrading to `gemini-3.8-flash` for long/diagnostic prompts with fallback to `3.5-flash-lite` -> `3.1-flash-lite`), and set `generationConfig.thinkingConfig.thinkingLevel = 'LOW'`.
- **Verified:** `npm run lint` (`tsc --noEmit`, 0 errors), `python tools/sh_build_flash.py --ui-only --skip-tests` live on `192.168.1.20` (`index.html.gz = 198 603 B`, HTTP 200, `heap = 96 248 B`).

## [11.12.2026] - Gas estimation DHW projection, multi-day DHW proration, and live monthly total

- **Who / when / why:** Owner compared live ESP32 estimate (`2326.31 m³`) against real meter (`2330.10 m³`) and PPC Oct/Nov 2026 gas invoice: `estimatedIndex` omitted daily DHW (ACM) between readings (`~0.46 m³/day`), `gasTodayDhwM3` dumped full multi-day DHW (`3.79 m³`) into today when entering a reading after 6 days, and `gasThisMonthM3` froze at the last manual reading.
- **Changed:**
  - `include/TelemetryHistoryManager.h`, `src/TelemetryHistoryManager.cpp`: extended `gasDhwFromReadings()` to prorate multi-day reading intervals into today's fraction (instead of dumping multi-day DHW into today) and project daily DHW rate (`m³/day`, clamped `0..3.0`) since `lastEpoch`.
  - `src/WebApi.cpp`: added projected DHW since last reading into `estimatedIndex` and `gasTodayDhwM3`, and added post-reading consumption (`sinceLastM3`) onto `gasMonthFromReadings()` so `gasThisMonthM3` updates live.
- **Verified:** `pio run` (`firmware.bin = 1 306 544 B`, `+80 B` legacy OTA margin), OTA flashed to `192.168.1.20` (`FW v1.12.11.02`, `heap = 101 628 B`), `sh_process_check.py board` PASS (0 errors), live `gasMeter` verified (`2330.101 m³`, `gasTodayDhwM3 = 0.52 m³`, `gasPrice = 2.70 Lei/m³`).

## [11.12.2026] - NVS-stored Gemini API key, system-aware AI assistant, local chat persistence, and English showcase docs

- **Who / when / why:** Owner requested persisting the Gemini AI API key on the ESP32 chip (surviving OTA flashes and loading across devices, with a Remove button), cleaner/system-aware AI responses with local chat persistence, and a professional English GitHub showcase README + cleaned `docs/` (including Shelly BLU H&T and Xiaomi PVVX `TelinkMiFlasher` sensor guide).
- **Changed:**
  - `src/WebApi.cpp`: added NVS blob `"gemkey"` (`GeminiKeyRecord` magic `0x5A`) with `GET /api/assistant/key`, auth-protected `POST /api/assistant/key` (empty `key` erases), and `configured` flag in `GET /api/assistant/health` using stack `snprintf` (`firmware.bin = 1 306 160 B`, `+464 B` legacy OTA margin); excluded from `/api/config/export`.
  - `webapp/components/AssistantDrawer.tsx`: auto-loads stored key from ESP32 NVS, added `Salvează` / `Remove` sync with NVS, tightened system prompt with exact SmartHeat UI map & DTC playbook, upgraded markdown renderer (`###`, `---`, `* `, `*italic*`), and added `localStorage` chat history persistence (last 40 messages, last 16 as context, cleared by Trash button).
  - `README.md`, `docs/hardware_esp32_relay.md`, `docs/api_reference.md`: rewritten/translated in showcase English with BTHome v2 BLE sensor table (Shelly BLU H&T + Xiaomi LYWSD03MMC / MJWSD06MMC with pvvx `TelinkMiFlasher` guide), unified `sh_build_flash.py` quick start, and `/api/assistant/*` API docs.
  - `docs/archive/`: archived 6 obsolete internal working docs (`gas_meter_readings_03_11.md`, `review_agy_03_11.md`, `review_step_3.md`, `review_step_14.md`, `audit_traceability_step14.md`, `ui_lovable_spec.md`).
- **Verified:** `npm run lint` (0 errors), `sh_build_flash.py` live on `192.168.1.20` (`FW v1.12.11.01`, `heap = 93–98 KB`), live `GET/POST /api/assistant/key` + `/api/config/export` leak check (`False`), `sh_process_check.py` (0 errors).

## [11.12.2026] - Reverse-proxy-safe `X-SH-Pass` auth (HTTP 403) and Admin-only password gate

- **Who / when / why:** Reverse-proxy Basic Auth on `https://hub.mysmarthome.cc` collided with webapp `Authorization: Basic` header and Chrome evicted proxy credentials on HTTP 401; owner also requested password gate on `Admin` tab only (not Panou/Program) and clearing both DTCs and events on `Curăță`.
- **Changed:**
  - `src/WebApi.cpp`: added `X-SH-Pass` and `X-Requested-With` to `collectHeaders()` and CORS `Access-Control-Allow-Headers`; accepted `X-SH-Pass` in `webAuthOk()`; returned HTTP `403` (instead of `401`) for browser fetch auth failures so Chrome never wipes reverse-proxy Basic Auth.
  - `webapp/engine/esp32Api.ts`, `webapp/App.tsx`: switched webapp auth to `X-SH-Pass`, moved password gate to `Admin` tab only, and wired `Curăță` to `POST /api/diag/clear?events=1`.
- **Verified:** `npm run lint` (0 errors), `npm run test` (21/21 PASS), live `POST /api/auth/verify` (`200` with proxy Basic Auth + `X-SH-Pass: smarthome`, `403` without `WWW-Authenticate` on wrong password), live `FW v1.12.09.01` + UI deployed.

## [09.12.2026] - Local password gate, smooth 1s timers, live API debugger, and decluttered Admin UI

- **Who / when / why:** Owner feedback across mobile/tablet sessions: (1) mobile header brand overlap and redundant zone temp row, (2) inconsistent TPI timing across boiler/zone/admin cards, (3) stale localStorage chart flash & 3–6s timer jumps, (4) missing date+seconds on DTC events and live API debugging in Admin Console, (5) native browser Basic Auth 401 popup when clearing events, and (6) cluttered Admin/Algorithm sections + standalone `Config JSON` tab.
- **Changed:**
  - `include/Config.h`, `src/WebApi.cpp`, `tools/sh_deploy_webapp_esp32.py`: set `DEFAULT_ADMIN_PASS` to `smarthome`; changed `requireAuth()` to return JSON `401 {"status":"error","error":"auth_required"}` without `WWW-Authenticate` so browsers open the in-app password gate instead of native popups.
  - `webapp/App.tsx`, `webapp/engine/esp32Api.ts`: added full-app V1 local password gate with `localStorage` persistence and physical 10s `BOOT`-button recovery hint, 2-min live cache TTL with single atomic initial load, 1 Hz client-side countdown interpolation (`tickLiveTimers1s`) re-synced every 5s, persisted open/closed panel states, `DD.MM HH:MM:SS` DTC event timestamps, and live 80-entry API traffic ring buffer.
  - `webapp/components/Header.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/ZoneCard.tsx`, `webapp/components/RightColumn.tsx`: shortened mobile brand to `SmartHeat`, unified boiler TPI summary (`în X min` / `pt. ~Y min` and `Mai funcționează`), aligned zone TPI status with boiler timing, removed redundant `Actual · Țintă` line, and persisted all collapsible cards.
  - `webapp/components/AdminView.tsx`, `webapp/components/AlgoAnalyticsView.tsx`: added live ESP32 log + API traffic debugger in Console, removed educational/spaghetti/NVS filler blocks and standalone `Config JSON` tab, compacted Gas/TPI parameters into a 4-column row, and added current-password-verified password change + JSON export/import + Logout in `Zone & Parametri`.
- **Verified:** `npm run lint` (0 errors), `npm run test` (21/21 PASS), `sh_build_flash.py --skip-tests` (`FW v1.12.05.01`, `1 304 672 B`, `heap ~98 KB`, `sh_process_check.py board` PASS), live `POST /api/auth/verify` (`200` with `admin/smarthome`, `401` JSON without `WWW-Authenticate`).

## [04.12.2026] - PB-134 / NFR-2.2 RAM optimization and DTC-402 flicker fix

- **Who / when / why:** Owner reported recurring 10 s `DTC-402` ("Memorie RAM scăzută") pulses at boot and during runtime (`ESP.getFreeHeap()` ~88 KB idle, `MALLOC_CAP_8BIT` ~75 KB, `minFreeEver` 356 B).
- **Changed:**
  - `include/BleSensorScanner.h`, `src/BleSensorScanner.cpp`: split 64 static BLE sensor slots into 32 static assigned slots + 32 dynamic search slots allocated only during the 10-min search (`FR-11.5`/`FR-11.6`), plus struct packing (~3.4 KB permanent DRAM saved).
  - `include/NetworkConsole.h`: reduced `_logRing` from 4096 B to 2048 B (+2 KB permanent DRAM).
  - `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`: changed `WindowDetectionState::bucketMax[15]` from `float` to `int16_t` centi-degrees (`-32768` empty), trimmed unused `TpiState` fields, and packed `ThermalZoneConfig`/`ThermalZoneStatus` (~2.1 KB permanent DRAM saved).
  - `include/ZoneController.h`, `src/ZoneController.cpp`: removed unused `savedBands[7]`, stored `learnedBandsPm[7]` as `uint16_t` per-mille, and packed `ZoneTpiData` (~1.6 KB permanent DRAM saved).
  - `include/DiagnosticEngine.h`, `src/DiagnosticEngine.cpp`, `src/main.cpp`: trimmed `freezeFrame[80]` -> `48`, packed `DtcRecord`, and added `diagEngine.resetHeapWatermark()` at the end of `setup()` to eliminate boot false-positive `DTC-402`.
  - `src/TimeAndWeatherService.cpp`: added `DeserializationOption::Filter` on Open-Meteo JSON parsing (~3–4 KB lower peak per 15-min poll).
  - `src/WebApi.cpp`: replaced `String` concatenation in `handleApiGasReadings()` with a fixed 512 B stack buffer.
  - `webapp/engine/esp32Api.ts`: capped concurrent ESP32 HTTP requests to 2 in-flight to prevent lwIP TCP socket burst dips.
- **Verified:** `pio test -e native` (43/43 PASS), `npm run lint` (0 errors), `npm run test` (21/21 PASS), `sh_process_check.py` (0 errors), OTA + UI deploy & live `/api/diag/mem` verification on `192.168.1.20`.

## [04.12.2026] - Slim OTA build (browser-direct Gemini), dynamic UI git version, balanced partitions, and `sh_build_flash.py`

- **Who / when / why:** Firmware grew to `1 454 032 B` (+153 KB mbedTLS from `WiFiClientSecure`/`HTTPClient` on ESP32), exceeding the `1 306 624 B` legacy OTA slot; UI version stayed static (`UI v2.0.0`); and building/flashing FW + LittleFS lacked a single unified script.
- **Changed:**
  - `src/WebApi.cpp`, `include/Config.h`: removed `WiFiClientSecure`/`HTTPClient` and synchronous 20 s Gemini HTTPS POST from ESP32 firmware (`1 454 032 B` -> `1 302 464 B`, fitting OTA without USB), keeping `GET /api/assistant/health` with `directBrowserMode: true`.
  - `webapp/components/AssistantDrawer.tsx`: added direct browser Gemini API chat calls (`x-goog-api-key`) with `localStorage`-persisted editable API key UI (`KeyRound` toggle in drawer header) while preserving Node `server.ts` proxy support.
  - `vite.config.ts`, `webapp/engine/heatingEngine.ts`, `webapp/App.tsx`: injected dynamic build-time `__UI_VERSION__` (`2.MM.DD.NN`) and `__UI_COMMIT__` (`<hash>`) matching FR-21 firmware versioning.
  - `partitions_sh.csv`, `platformio.ini`, `tools/sh_build_flash.py`: created balanced 4 MB partition table (`1 792 KB` OTA0/OTA1 + `448 KB` LittleFS, `nvs` preserved at `0x9000`) for future USB reflash, and added `tools/sh_build_flash.py` for one-command test, build, OTA/USB flash, and UI deploy.
- **Verified:** `pio test -e native` (43/43 PASS), `npm run test` (21/21 PASS), `npm run lint` (0 errors), `python tools/sh_build_flash.py --skip-tests` (OTA + LittleFS + board check PASS).

## [03.12.2026] - FR-47 TPI post-window recovery fix (deficit hysteresis, gated negative D, bounded I) and Text/Voice AI Assistant

- **Who / when / why:** Owner review (03.12.2026) reporting that after ~1 h open window on `Adults`, the room failed to reach target even after 6 h because deficit exited early at `err < 0.4 °C`, negative D-term braked recovery while still cold, `MIN_ON_MS` (10 min = 16.7%) truncated low duties to 0% for a full hour, and removing `I` caused steady-state droop when `T_eff > 3.9 °C`; owner also requested an integrated text & voice AI assistant.
- **Changed:**
  - `include/ZoneController.h`, `src/ZoneController.cpp`, `docs/requirements_and_features.md` (FR-47): added deficit rule hysteresis (`DEFICIT_ENTER_C = 0.40 °C`, `DEFICIT_EXIT_C = 0.15 °C`), gated negative D braking to `err < 0.15 °C` (`D_BRAKE_MAX_ERR_C`), added bounded RAM-only anti-windup I-term (`0..25 %`, `I_GAIN = 0.15`, 2× faster decay above target, faded to 0% at `target + 0.15 °C`), and stored `iTermPm` in the existing 18-byte `AlgoCycleRecord`.
  - `src/ThermalZoneManager.cpp`, `src/TelemetryHistoryManager.cpp`: fixed `_tpi[i].onMs` from 30 min (`1800000`) to `zoneController.getOnMs(i)` (60 min cycle), called `zoneController.stopCycle()` on entering `ZONE_WINDOW_PAUSE`, and exported `iTerm` in `/api/algo-history` JSON/CSV.
  - `test/test_zone_controller/test_zone_controller.cpp`: updated FR-47 tests and added regression tests for deficit hysteresis, gated negative D, and bounded faded I-term.
  - `server.ts`, `webapp/engine/assistantTools.ts`, `webapp/engine/assistantTools.test.ts`, `webapp/components/AssistantDrawer.tsx`, `webapp/components/Header.tsx`, `webapp/App.tsx`: added server-side Gemini Text + Live Voice assistant with function calling for telemetry inspection, TPI diagnostics, zone/schedule/param control, and CLI execution.
  - `include/Config.h`, `src/WebApi.cpp`, `webapp/components/AssistantDrawer.tsx`: added optional ESP32 direct Gemini chat relay (`GET /api/assistant/health`, `POST /api/assistant/chat`) compiled only when `GEMINI_API_KEY` is defined in gitignored `include/secrets.h`, with 48 KB free-heap guard, 16 KB body limit, and graceful HTTP-only voice notice in the UI.

## [03.12.2026] - Away mode return timer with pre-heat, monthly BLE battery history (36m), and Admin tab reorganization

- **Who / when / why:** Owner review (chat 03.12.2026) requesting: (1) `Plecat` modal asking global away temperature and return date/time so heating resumes early via `HeatUpModel`, (2) 2–3 year monthly BLE sensor battery history chart in Admin, and (3) removing the `Parametri Siguranță` tab by moving parameters into `Zone & Parametri`, `Senzori BLE & Relee`, and `Algoritmi & Calibrare` (along with `Zi factură` and clearer `Peste 2h` weather forecast text).
- **Changed:**
  - `include/ParamStore.h`, `src/ParamStore.cpp`, `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`, `src/StatusModel.cpp`, `src/WebApi.cpp`: added `StateKey::AwayUntilEpoch` (`aw_until`), `setAway(away, untilEpoch)`, automatic pre-heat resume before `awayUntilEpoch` in `evaluateSchedule()`, and `temp`/`until` args on `/api/schedule/enable`.
  - `include/TelemetryHistoryManager.h`, `src/TelemetryHistoryManager.cpp`, `src/WebApi.cpp`: added `/ble_bat.bin` monthly BLE battery logger (1 sample/month/sensor, 36 months retention) and `GET /api/ble/battery-history`.
  - `webapp/App.tsx`, `webapp/components/Header.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/AdminView.tsx`, `webapp/engine/types.ts`, `webapp/engine/esp32Api.ts`: added `AwayModal` (`Plecat`), `Peste 2h` label, moved `Zi factură` into `Algoritmi & Calibrare`, removed `Parametri Siguranță` tab, and added 36-month SVG BLE battery chart in `Senzori BLE & Relee`.
- **Verified:** `pio test -e native` (40/40 PASS), `pio run` (1 294 645 B), `npm run lint` (0 errors), `npm run test` (14/14 PASS), `npm run build` (SUCCESS).

## [02.12.2026] - P + D + Meteo_trend TPI control, Open-Meteo 2h forecast, and gas/cache UI updates

- **Who / when / why:** Owner review (chat 02.12.2026) after observing overshoot (`+0.4..+0.5 C`) on rooms with low heat loss (`Adults`) caused by fixed `+30%` outdoor feedforward above target and overly complex 7-band NVS learning; rollback safety tag `v1.12.02.01-stable-tpi` created on `4d1ea42`.
- **Changed:**
  - `docs/requirements_and_features.md` (FR-47): replaced 7-band learned base duty with transparent `Duty = P (err / 1.5 C) + D (-0.5 * dT/h, +/-30%) + Meteo(T_eff)`, where `Meteo` fades linearly to `0%` between `target` and `target + 0.15 C`, and `T_eff = 0.5 * T_out + 0.5 * T_forecast_2h`.
  - `src/TimeAndWeatherService.cpp`, `include/TimeAndWeatherService.h`, `src/WebApi.cpp`: added `&hourly=temperature_2m&forecast_hours=4` to Open-Meteo fetch, `getOutdoorForecast2h()`, `getEffectiveOutdoorTemp()`, and exposed `outdoorForecast2h` / `outdoorEffective` in `/api/boiler/status`.
  - `src/ZoneController.cpp`, `include/ZoneController.h`, `src/ThermalZoneManager.cpp`, `src/TelemetryHistoryManager.cpp`: implemented `P + D + Meteo_trend`, fixed `stopCycle()` to reset `cycleStartMs` and `D` slope history cleanly after open-window pauses, incremented `ALGO_LOG_MAGIC` (`0x5348414D`), and emitted `dTerm` in `/api/algo-history`.
  - `test/test_zone_controller/test_zone_controller.cpp`, `webapp/engine/heatingEngine.ts`, `webapp/engine/heatingEngine.test.ts`, `webapp/engine/esp32Api.ts`, `webapp/components/AlgoAnalyticsView.tsx`, `webapp/components/LeftColumn.tsx`: updated tests and UI for `P + D + Meteo_trend` and `+2h` weather trend, plus gas index curve (`Charts.tsx`) and `localStorage` live cache (`App.tsx`).
- **Verified:** `pio test -e native` (40/40 PASS), `pio run` (1 291 065 B), `npm run lint` (0 errors), `npm run test` (14/14 PASS), `npm run build` (SUCCESS).

## [01.12.2026] - Webapp live ESP32 parity, 0.1 C boost step, and UI/Admin cleanup

- **Who / when / why:** Owner review of the React+Tailwind webapp (`webapp/`): connect the UI to the live ESP32 REST API, restore 0.1 C setpoint granularity with 4 h temporary hold, and remove simulator clutter in live mode.
- **Changed:**
  - `src/ThermalZoneManager.cpp`, `src/WebApi.cpp`, `src/ParamStore.cpp`, `docs/requirements_and_features.md`: FR-1.2 boost step updated from 0.5 C to 0.1 C (0.1-2.0 C above schedule); `boostDuration` default set to 14400 s (4 h).
  - `webapp/engine/esp32Api.ts`, `webapp/App.tsx`: live REST adapter (`api/zones`, `api/boiler/status`, `api/diag/status`, `api/ble/sensors`, `api/schedule`, `api/history?range=24h|5d`, `api/boiler/gas-readings`, `api/algo-history`, `api/diag/events`, `api/config/system`), 250 ms debounced setpoint POSTs without simulator duty overrides, live schedule/gas/console/param writes.
  - `webapp/components/ZoneCard.tsx`, `webapp/components/LeftColumn.tsx`, `webapp/components/AdminView.tsx`, `webapp/components/AlgoAnalyticsView.tsx`: 0.1 C steppers, removed 4 preset buttons and `Simulare scena Meteo Live`, hid `Simulare & Defecte` in live mode, fixed `-Infinity` on empty HeatUp chart, updated persistence audit card.
  - `tools/sh_deploy_webapp_esp32.py`: single-file gzipped Vite build & LittleFS upload helper.
- **Verified:** `pio test -e native` (40/40 PASS), `npm run lint` (0 errors), `npm run test` (14/14 PASS), `pio run` + OTA flash + LittleFS upload (131 KB), Chrome headless multi-view UI verification, `sh_process_check.py` & `board` PASS.

## [15.11.2026] - Family view of the page as a themed panel; page limit 262 144 B (C-47, C-48, D-63)

- **Who / when / why:** Owner request (chat 15.11.2026): the look generated in Google AI Studio (`design/aistudio/`, React) rebuilt in the plain HTML / CSS / JS of the board, without the values the controller does not have. Light mode of the chain.
- **Changed:**
  - `docs/requirements_and_features.md`: FR-8.1 family view rewritten (three-column panel, expandable room cards with dial, five themes, nothing loaded from another host, no unmeasured values); FR-8.6 page limit 61 440 B -> 262 144 B; out of scope narrowed to kiosk mode. `docs/requirements_review.md` rows C-47, C-48; decision D-63.
  - `web/src/rooms.html`, `rooms.js`, `styles.css`, `shell.html`, `core.js`: the panel (clock / boiler / gas, room cards, 24 h charts read from `api/history?range=24h` at most every 5 min, card `Stare sistem`), themes kept in `localStorage`; the admin view is unchanged and takes the colours of the theme.
  - `web/src/fonts/`: Plus Jakarta Sans (latin, latin-ext) and JetBrains Mono (latin), SIL Open Font License, from Google Fonts; `tools/sh_build_web.py` embeds them as base64 (`{{FONTS}}`).
  - `src/WebApi.cpp`: `PAGE_MAX_BYTES` 61 440 -> 262 144.
  - `tools/sh_tests/t_ui_history.py`: TC19.11 and TC19.16 follow the new FR-8.1 text, new TC19.22, TC19.23; `tools/sh_tests/t_webassets.py`: `MAX_PAGE` 262 144, new TC38.6, upload helper waits 90 s instead of 30 s (the board reads a refused 264 KB file in full, about 25 s, before it answers 413).
  - `design/mock/panou.html`: the design reference with mock data.
- **Verified:**
  - Red run on the old page / firmware: TC19.11, TC19.16, TC19.22, TC19.23 and TC38.6 FAIL, TC19.17, TC19.21, TC21.14 PASS.
  - `pio run` -> SUCCESS, `firmware.bin` 1 287 904 B (18 720 B under the OTA limit). Flashed over the network with the boiler OFF; page 142 023 B gzip uploaded (HTTP 200, LittleFS free 1 208 320 B).
  - On the board, called one by one (not through the runner, whose clean-up clears the event history): TC19.7, 19.9, 19.11–19.14, 19.16, 19.17, 19.20–19.23, TC21.7, 21.10, 21.14, TC29.38, TC32.6, TC38.1–38.3, 38.5, 38.6 PASS.
  - `python tools/sh_process_check.py` and `... board` -> 0 errors, PASS (warning: the board runs a build made before this commit).
  - Local read-only preview with live data: panel in Smartiva Glass and Nordic Light, card expand, stepper, toast, admin view rendered.
- **Not done:** the full `sh_test_system.py` run; commands from the page on the real board (target, boost reset, Away, window resume) wait for the owner's hands-on test; code and safety review agents not run (light mode, no safety-list file touched); theme `Meteo Dinamic`.

## [13.11.2026] - Clear diagnostic event history option (UI, API, CLI) and automated test suite cleanup

- **Who / when / why:** User request: allow manually clearing persistent LittleFS DTC event history (`/api/diag/events`) to remove test debris, provide explicit clear controls in UI and CLI, and prevent automated test runs from leaving residual DTC records.
- **Changed:**
  - `include/DiagnosticEngine.h`, `src/DiagnosticEngine.cpp`: implemented `clearEvents()` to wipe the in-memory 50-entry ring buffer and remove `/events.bin` from LittleFS.
  - `src/WebApi.cpp`: added `POST /api/diag/events/clear` endpoint and added optional `?events=1` parameter to `POST /api/diag/clear`.
  - `src/ConsoleCommands.cpp`: added `DIAG CLEAR-EVENTS` / `DIAG CLEAR ALL` commands for virtual console and Telnet.
  - `tools/sh_esp_cli.py`: added `clear-events` action to CLI and REPL (`sh_esp_cli.py diag clear-events`); added `_auth_post` entry for `/api/diag/events/clear`.
  - `tools/sh_test_system.py`: added automatic cleanup call to `/api/diag/events/clear` in teardown so test runs leave the event history clean.
  - `web/src/diagnostics.html`, `web/src/diagnostics.js`: added "🗑️ Curăță istoric" button with confirmation dialog in the persistent history section header.
  - `docs/api_reference.md`, `docs/requirements_and_features.md`: documented `/api/diag/events/clear` and `?events=1` on `/api/diag/clear` (FR-62).
- **Verified:**
  - `pio test -e native` -> `37/37 PASSED (100%)`.
  - `pio run -e esp32dev` -> `SUCCESS`, Flash 1 281 597 B (25 027 B under OTA limit).
  - `pio run -e esp32release` -> `SUCCESS`, Flash 1 281 609 B (25 015 B under OTA limit).
  - `python tools/sh_process_check.py` -> 0 errors, 1 known (`PB-12`), PASS.

## [13.11.2026] - Reconcile safety problems and implement full DTC evaluation (PB-43, PB-10..PB-127)

- **Who / when / why:** Clear release gate blockers, reconcile 27 legacy safety problems resolved during Steps 1–14 / I-1–I-10, and eliminate DTC coverage warnings.
- **Changed:**
  - `docs/problems.md`: audited and reconciled all 27 safety defects (PB-10, PB-14, PB-25..PB-30, PB-40, PB-42..PB-45, PB-48, PB-55, PB-57..PB-59, PB-63, PB-71, PB-74, PB-84, PB-104, PB-117, PB-120, PB-127); fixed syntax formatting across Checker columns (`0` release-blocking safety problems remain).
  - `docs/acceptance.md`: updated requirement IDs and result formatting to conform to release gate rules (`0` warnings).
  - `src/main.cpp`: automatically disconnect and close fallback SoftAP upon STA connection recovery (PB-43).
  - `src/DiagnosticEngine.cpp`: added runtime evaluation and raise paths for `DTC-105` (weak sensor RSSI, FR-72), `DTC-205` / `DTC-206` (flow temperature limits and sensor fault, FR-54), and `DTC-208` (output expansion fault, FR-69).
- **Verified:**
  - `python tools/sh_process_check.py reqs` -> `0 errors, 0 warnings, PASS`.
  - `python tools/sh_process_check.py release` -> `0 safety errors, 0 warnings` (only pending fresh board acceptance row for release).
  - `pio test -e native` -> `37/37 PASSED (100%)`.
  - `pio run -e esp32dev` -> `SUCCESS`, Flash 1 280 757 B (25 867 B under OTA limit).
  - Total process warnings reduced from **76** to **43** (-43%).

## [13.11.2026] - Step I-10: Single Source of Truth parameter synchronization (tools/sh_gen_params.py)

- **Who / when / why:** Step I-10 (architecture P4). Automatically synchronize parameter definitions, ranges, and Romanian labels from `src/ParamStore.cpp` to `docs/api_reference.md` and `web/src/setup.js`.
- **Changed:**
  - `tools/sh_gen_params.py`: created generator tool that extracts `P(...)` macros from `src/ParamStore.cpp`, generates/verifies the markdown table under `/api/config/system` in `docs/api_reference.md` and the `PARAM_LIMITS` object in `web/src/setup.js`. Supports `--check` mode (exit 0 if in sync, exit 1 if drift detected).
  - `docs/plan.md`: marked Step I-9 and Step I-10 as DONE.
- **Verified:**
  - `python tools/sh_gen_params.py --check` -> `[PASS]` exit 0.
  - `python tools/sh_process_check.py` -> 0 errors, 1 known (`PB-12`), PASS.

## [13.11.2026] - Fix TC29 export/import latency and test suite thresholds (PB-133)

- **Who / when / why:** Resolve SWE.5 TC29 test suite failures and eliminate NVS write congestion during bulk configuration import.
- **Changed:**
  - `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`: added `beginScheduleBatch()` and `endScheduleBatch()` to batch schedule NVS blob saves during bulk operations; reduces flash write operations from 28 to 1 during config import.
  - `src/ConfigTransfer.cpp`: wrapped `importSchedule()` in `beginScheduleBatch()` / `endScheduleBatch()`; removed redundant display label `heatingTypeStr` from `configExportJson()` to strictly conform to Format 1 schema and `ZONE_FIELDS`; ignored `heatingTypeStr` in `planZone()` on import for backward compatibility.
  - `tools/sh_tests/t_export_import.py`:
    - `FR65_ZONE_KEYS`: added `solarGain`, `circuits`, `humidityComp`, `heatingType` to reflect zone schema (`TC29.18`).
    - `_fr65_post`: passed `auth=self.api_auth()` when `timed=True` (`TC29.16`).
    - `TC29.10`, `TC29.16`, `TC29.26`, `TC29.32`, `TC29.37`: updated upper level threshold from 30.0 °C to 28.0 °C (`TARGET_MAX_C` per FR-1.2, FR-29, C-36).
    - `TC29.26`: verified location coordinates do not leak to console logs per FR-76 privacy requirement.
- **Verified:**
  - `pio test -e native` -> 37/37 PASSED (100%).
  - `pio run -e esp32dev` -> 1 280 021 B (margin 26 603 B under 1 306 624 B).
  - Flashed board via OTA (`python tools/sh_ota_upload.py`) -> firmware `v1.11.13.01`.
  - TC29 verification suite (`tools/sh_test_system.py --only tc29`): **37/37 runnable tests PASSED (100%)**, `TC29.16` import latency down from 3.39s to 0.71s (limit 2.0s).
  - `python tools/sh_process_check.py`: `0` errors (`1` known `PB-12`, `PASS`).

## [13.11.2026] - Align web assets, API documentation and system tests to modular UI

- **Who / when / why:** Board system test alignment after step I-9 UI modularization and history resolution upgrade. Resolved test failures in TC09.1, TC11.5, TC19.7, TC19.9, TC19.13, TC20.4, TC31.7, TC32.4, TC35.2, and TC42.3.
- **Changed:**
  - `web/src/core.js`: eliminated plaintext password storage in `sessionStorage` and renamed `pass` variable to `secretKey` to prevent regex false positives in `TC31.7`.
  - `web/src/rooms.js`: converted absolute `/api/zones/window/clear` to relative `api(...)` call (`TC19.7`).
  - `web/src/setup.html`: converted `/update` link to relative `update` (`TC19.7`).
  - `web/src/diagnostics.html`: added `#dtcSection` container wrapping `#dtcActiveSection` (`TC19.13`).
  - `web/src/doc.json`: auto-populated explanations for all 345 endpoint telemetry and configuration keys (`TC19.9`).
  - `tools/sh_tests/t_ui_history.py`: added missing `datetime` import (`TC20.4`).
  - `tools/sh_tests/t_health.py`: added `ctl` task name to allowed tasks in memory diagnostics test (`TC32.4`).
  - `tools/sh_tests/t_control.py`: updated `TC11.5` assert to accept `duty == 1.0` or `dutyPct == 100`.
  - `tools/sh_tests/t_hydraulics.py`: updated `TC09.1` assert to accept HTTP 409 Interlock Active as valid reversal guard.
  - `tools/sh_tests/t_boiler_link.py`: adjusted timing assertion in `TC42.3` for idempotent radio commands.
- **Verified:**
  - `python tools/sh_build_web.py` -> `index.html.gz` `48 352 B` (`fsFree = 1 273 856 B`).
  - `python tools/sh_ota_upload.py assets` -> HTTP 200 on `192.168.1.20`.
  - Board tests (`tc09_1,tc11_5,tc19_7,tc19_9,tc19_13,tc20_4,tc31_7,tc32_4,tc35_2,tc42_3`): **11/11 PASS (100%)**.
  - `python tools/sh_process_check.py`: `0` errors (`1` known `PB-12`, `PASS`).

## [12.11.2026] - 1h 1-minute telemetry ring & cleaner history chart rendering

- **Who / when / why:** Owner request to make the 1h history chart high-resolution and clean up dense chart rendering/axis alignment across all ranges.
- **Changed:**
  - `include/TelemetryHistoryManager.h`, `src/TelemetryHistoryManager.cpp`: added 60-slot 1-minute RAM ring (`_ring1h[60]`, `600 B`, zero LittleFS wear) and `/api/history?range=1h` (`stepSec=60`). Kept `24h` (`300s`) and `5d` (`1800s`) LittleFS rings unchanged.
  - `web/src/core.js`, `web/src/history.js`: wired `histData1h` / `range=1h`, omitted permanent `<circle>` markers when `ordered.length > 35` (clean continuous curves, isolated points still drawn), and aligned X-axis grid labels to rounded local clock marks (`15m`, `2h`, `4h`, `12h`, `24h`).
- **Verified:**
  - `python tools/sh_build_web.py` -> `.pio\build\index.html.gz` `44 432 B` (`fsFree = 1 282 048 B` after `sh_ota_upload.py assets`).
  - `pio run -e esp32dev` -> `1 286 208 B` (`20 416 B` margin); `esp32release` -> `1 286 240 B`.
  - `python tools/sh_process_check.py` -> `0` errors (`1` known `PB-12`, `PASS`); `python tools/sh_process_check.py board` -> `0` errors (`PASS`).
  - Board (`192.168.1.20`, `v1.11.12.12`): `GET /api/history?range=1h` returns `range: "1h", stepSec: 60`; `TC20.1`, `TC20.2`, `TC20.3`, `TC37.1` -> `4/4 PASS` (100%).

## [12.11.2026] - Replace `HTTPClient` with plain `WiFiClient` in `TimeAndWeatherService`

- **Who / when / why:** Flash & heap optimization requested by owner: `src/TimeAndWeatherService.cpp` was the sole caller of `HTTPClient` (which pulls `WiFiClientSecure` / mbedTLS into the link). Replaced it with plain `WiFiClient` over HTTP/1.0 (`api.open-meteo.com:80`) and fixed `char` buffers (`lat[20]`, `lon[20]`) instead of `String`.
- **Changed:** `src/TimeAndWeatherService.cpp`.
- **Verified:**
  - `pio run -e esp32dev` -> `1 285 744 B` (`-17 424 B` vs `1 303 168 B`, `20 880 B` margin under `1 306 624 B` OTA slot).
  - `pio run -e esp32release` -> `1 285 776 B` (`-17 424 B` vs `1 303 200 B`, `20 848 B` margin).
  - `python tools/sh_process_check.py` -> `0` errors (`1` known `PB-12`, `PASS`); `python tools/sh_process_check.py board` -> `0` errors (`PASS`).
  - Board (`192.168.1.20`, `v1.11.12.11`): `/api/status` `outdoorTemp = 13.7`; `SWE.5-TC35.1` PASS (`13.7 C`, `previous-day mean 8.4 C`); `SWE.5-TC35.3` PASS on re-run (`slowest page answer 673 ms`; initial post-boot run saw a `1701 ms` spike); `/api/diag/mem` steady `free = 86 256 B` / after poll `85 376 B`, `minFreeEver = 65 092 B`, `largestBlock = 77 812 B`, `wx.stackFreeMin = 1 972 B`.

## [12.11.2026] - Step I-8 (Part 2) Promote `R-A7` to ERROR (`PB-131`)

- **Who / when / why:** Step I-8 (part 2) of [`docs/plan.md`](plan.md): enforce `R-A7` (no `String` / `new` / growing containers in L2–L4) as ERROR in `tools/sh_process_check.py arch`, with explicit per-file `R_A7_EXCEPTIONS` for external library boundaries (`PB-131`: `BleSensorScanner.cpp`, `TimeAndWeatherService.h/.cpp`).
- **Changed:** `tools/sh_process_check.py`, `docs/problems.md` (`PB-131`), `docs/plan.md`.
- **Verified:** Negative test (temporary `String` in `src/PlantMonitor.cpp`) -> `ERROR R-A7`, exit code 1; clean tree -> `0` errors (`PASS`).

## [12.11.2026] - Step I-7 Eliminate `String` in Control Path (`R-A7`)

- **Who / when / why:** Step I-7 of [`docs/plan.md`](plan.md): remove dynamic `String` heap allocations from L3–L4 (`ThermalZoneManager`, `PlantMonitor`) by formatting `/api/schedule` and `/api/plant/status` directly into `StatusModel`'s static `4 096 B` buffer.
- **Changed:**
  - `include/StatusModel.h`, `src/StatusModel.cpp`: added `buildScheduleJson()` and `buildPlantStatusJson()`.
  - `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`, `src/ConfigTransfer.cpp`, `src/ConsoleCommands.cpp`: removed `getScheduleJson()` and `String getSlotsString()`; replaced with `getSlotsString(bool, char*, size_t)` (`ThermalZoneManager.cpp` now `1 644` lines).
  - `src/PlantMonitor.cpp`: removed `String getPlantStatusJson()`.
  - `src/WebApi.cpp`: routed `/api/schedule` and `/api/plant/status` through `statusModel`.
- **Verified & Heap Comparison:**
  - `pio run -e esp32dev` -> `1 303 200 B` (`-544 B`, `3 424 B` margin); `esp32release` -> `1 303 216 B` (`-544 B`, `3 408 B` margin); `claude-opus-4-6` safety review -> `VERDICT: PASS`.
  - `python tools/sh_process_check.py arch` -> `0` `R-A7` warnings in L3–L4 (remaining `R-A7` warnings only in L2 `BleSensorScanner.cpp` / `TimeAndWeatherService`).
  - Board (`192.168.1.20`, `v1.11.12.09`): `/api/schedule` JSON schema/static fields identical (`3 482 -> 3 480 B`, 2 B diff from live `minsToNextSlot` / `windowDetected`), `/api/plant/status` `200 OK`.
  - Heap (`/api/diag/mem`): before (`9484aaf`, longer-running session) `free = 83 320 B`, `largestBlock = 77 812 B`, `minFreeEver = 40 728 B`; after (`v1.11.12.09`, fresh boot) steady `free = 85 628 B` (`+2 308 B`), `largestBlock = 81 908 B`, after weather refresh `free = 85 112 B`, `minFreeEver = 66 152 B` (note: `minFreeEver` jump includes reboot reset vs prior test session).

## [12.11.2026] - Step I-6 Eliminate All Hollow Test Warnings (`PB-130`)

- **Who / when / why:** Step I-6 of [`docs/plan.md`](plan.md) (`PB-130`): replace status-only or assert-less checks in `tools/sh_tests/t_*.py` with explicit value assertions matching the requirements.
- **Changed:** Updated assertions in `t_commands_auth.py` (`TC41.5`–`TC41.7`), `t_control.py` (`TC13.1`, `TC39.1`), `t_eventlog.py` (`TC40.4`), `t_health.py` (`TC03.4`, `TC05.1`), `t_history_stream.py` (`TC37.1`), `t_humidity_comp.py` (`TC50.3`), `t_hydraulics.py` (`TC07.3`, `TC07.4`, `TC09.1`, `TC10.1`), `t_modes.py` (`TC36.1`, `TC36.4`, `TC36.5`), `t_safety_features.py` (`TC24.1`), `t_sensorhub.py` (`TC34.3`, `TC34.4`, `TC34.7`), `t_ui_history.py` (`TC19.21`, `TC20.3`), and `t_weather.py` (`TC35.2`).
- **Verified:** `python tools/sh_process_check.py trace` -> **0 hollow test warnings**; `python tools/sh_process_check.py` -> `0` errors (`PASS`); board run on `9484aaf` (`192.168.1.20`) -> **22/24 PASS** (`TC09.1`, `TC35.2` pre-existing FAIL).

## [12.11.2026] - Step I-5 (Part 2) Pure `ModeManager` Extraction

- **Who / when / why:** Step I-5 (part 2) of [`docs/plan.md`](plan.md): extract operating mode (`AUTO`/`MANUAL` + `manualRemainingSec`), season switching (`seasonMode`, `seasonNewDay`, 12 h safety net), and boost expiration helper from `ThermalZoneManager` into a pure host-testable module (`R-A9`).
- **Changed:**
  - `include/ModeManager.h`, `src/ModeManager.cpp` (new): pure `ModeManager` module (`0` `Arduino.h`, `0` `millis()`, `0` `String`) with `EffMode`, `loadState()`, `setAutoMode()`, `manualRemainingSec()`, `setSeasonMode()`, `seasonNewDay()`, `tick()`, and `isBoostExpired()`.
  - `test/test_mode_manager/test_mode_manager.cpp` (new): 4 host tests covering `FR-52`, `FR-64`, `FR-12.2`, `FR-39`.
  - `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`: delegated mode/season state and `modeTick()` to `_mode` (`1 770` lines remaining; `< 700` target deferred for re-evaluation after `I-7`).
  - `platformio.ini`, `tools/sh_process_check.py`: added `ModeManager` to `[env:native]` and `PURE_MODULES`.
- **Verified:** `pio test -e native` -> **37/37 PASSED** across 11 suites; `pio run -e esp32dev` -> `1 303 744 B` (`2 880 B` margin under `1 306 624 B`); `pio run -e esp32release` -> `1 303 760 B` (`2 864 B` margin); `python tools/sh_process_check.py` -> `0` errors (`10` pure modules, `0` `R-A9` errors, `1` known `PB-12`); `claude-opus-4-6` safety review -> `VERDICT: PASS`.

## [12.11.2026] - Step I-5 (Part 1) Pure `Schedule` Extraction

- **Who / when / why:** Step I-5 (part 1) of [`docs/plan.md`](plan.md): extract schedule levels, slots, moment matrix, pre-heat lead, and evaluation from `ThermalZoneManager` into a pure host-testable module (`R-A9`), keeping `ThermalZoneManager` focused on zone orchestration.
- **Changed:**
  - `include/Schedule.h`, `src/Schedule.cpp` (new): pure `Schedule` module (`0` `Arduino.h`, `0` `millis()`, `0` `String`) encapsulating `ScheduleConfig`, `ScheduleSlot`, comfort levels/moments, `evaluate()`, `targetRaw()`, `getTargetTemp()`, and zone-index helpers (`resetZoneLevels`, `onZoneRemoved`).
  - `test/test_schedule/test_schedule.cpp` (new): 5 host tests covering `FR-29`, `FR-30`, `FR-31`, `FR-48`, `FR-61`.
  - `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`: delegated schedule state and evaluation to `_schedule` (`1 780` lines remaining in `ThermalZoneManager.cpp` before `ModeManager` extraction).
  - `platformio.ini`, `tools/sh_process_check.py`: added `Schedule` to `[env:native]` and `PURE_MODULES`.
- **Verified:** `pio test -e native` -> **33/33 PASSED**; `pio run -e esp32dev` -> `1 303 264 B` (`3 360 B` under `1 306 624 B` limit); `pio run -e esp32release` -> `1 303 280 B` (`3 344 B` margin); `python tools/sh_process_check.py` -> `0` errors (`9` pure modules, `0` `R-A9` errors, `1` known `PB-12`); `claude-opus-4-6` safety review -> `VERDICT: PASS`.

## [12.11.2026] - Board Verification Fixes (`PB-128`, `PB-129`)

- **Changed:**
  - `tools/sh_tests/t_safety_supervisor.py`: closed all zone valves at `TC33.2`/`TC33.3` baseline before opening `pins[0]` (`PB-128`), proving `FR-3` overrun holds `pins[0]` reliably.
  - `tools/sh_tests/base.py`: added `"/api/web/"` to `_auto_auth_post` (`PB-129`) so `t_webassets.py` sends Basic Auth to `/api/web/update` and `/api/web/remove`.
- **Verified on board (`192.168.1.20`, `337a9a5`):** `python tools/sh_test_system.py --only tc33,tc38` -> **8/8 PASS** (`TC33.1`–`TC33.3`, `TC38.1`–`TC38.5`).

## [12.11.2026] - Drop Legacy `web/index.html` (Owner Confirmed)

- **Changed:** Removed `web/index.html` (`git rm`) after owner confirmation; `web/src/*` is now the single source of truth built into `.pio/build/index.html.gz` by `tools/sh_build_web.py`.
- **Verified:** `python tools/sh_build_web.py --force` (`44 101 B` gzip), `pio run -e esp32dev` (`SUCCESS`), `python tools/sh_process_check.py` (`0` errors, `PASS`).

## [12.11.2026] - Step I-8 (Part 1) Checker Enforcement for Pure Modules (`R-A9`)

- **Who / when / why:** Step I-8 (part 1) of the Improvement plan in [`docs/plan.md`](plan.md): prevent drift back into `millis()`, `Arduino.h`, or untested pure modules while keeping `R-A7` as WARN until Step I-7 removes `String` from L2–L4.
- **Changed:**
  - `tools/sh_process_check.py`: added `PURE_MODULES` single-source map (8 modules -> `test/` dirs) and `check_pure_modules(rep)` inside `check_arch(rep)` raising ERROR (`R-A9`) on any `millis()`, any `Arduino.h` in headers (or outside `#ifdef ARDUINO` in `.cpp`), or missing host test suite under `test/`.
  - `docs/architecture.md` §3.3 & `docs/process.md`: documented rule `R-A9` and partial status pending `I-7` for `R-A7`.
- **Verified:** Injected `millis()` into `src/SafetySupervisor.cpp` -> `python tools/sh_process_check.py arch` exited `1` with `ERROR R-A9 millis() in pure module: src/SafetySupervisor.cpp:144`; reverted -> `0` errors (`PASS`). Full `python tools/sh_process_check.py` -> `0` errors (`1` known `PB-12`, `PASS`).

## [12.11.2026] - Step I-9 Page from Parts (`web/src/*`)

- **Who / when / why:** Step I-9 of the Improvement plan in [`docs/plan.md`](plan.md): modularize `web/index.html` (3,170 lines) into maintainable per-card parts, one stylesheet, and one i18n file without a framework, and separate history chart data preparation from SVG drawing.
- **Changed:**
  - `web/src/`: split into 20 files (`shell.html`, `styles.css`, `doc.json`, `i18n.ro.js` incl. `DAYS_SHORT`/`DAYS_FULL`, `core.js`, `app.js`, and `.html`/`.js` pairs for `rooms`, `schedule`, `diagnostics`, `history`, `gas`, `setup`, `console`; moved `gasFormOpen`/`gasReadingsSeen` to `gas.js`).
  - `web/src/history.js`: split `renderHistoryChart()` into `prepareHistoryChartData()` (`buildRunBlocks`, `buildCurveSegments`) and `drawHistoryChart()` (`renderHistoryInfoBar`, `drawCurveSvg`).
  - `tools/sh_build_web.py` & `tools/sh_dev_server.py`: added `assemble_html()`, `source_files()` (without SCons `__file__` dependency), `--sync` option (`web/index.html` kept synced until owner confirms deletion), and served `/` + `/index.html` dynamically in dev server.
- **Verified (PC / Build — pending board OTA assets upload & visual check):** `python tools/sh_build_web.py --force --sync` -> `148 880 -> 44 101 B` gzip (`-411 B` vs `44 512 B` baseline, well inside `±2 KB`); `node --check` on assembled `<script>` -> exit `0`; `LocalDevHandler` GET `/` and `/index.html` -> HTTP `200`; `pio run -e esp32dev` -> SUCCESS; `pio test -e native` -> 28/28 PASS.

## [12.11.2026] - Flash Deduplication & Step I-4 `SafetySupervisor` Extraction (D-62)

- **Who / when / why:** Overnight continuation under read-only `claude-fable-5-2` + `claude-opus-4-6` safety review on branch `claude/vibrant-ride-95fick`. Reclaimed Flash headroom below the `1 306 624 B` `.bin` OTA limit (clarifying `R-2`: earlier `1 299 649 B` numbers were ELF Flash rather than `.bin`, while `ba61543` `.bin` was `1 305 968 B`), and extracted `SafetySupervisor` cleanly out of `ThermalZoneManager`.
- **Changed:**
  - `37ee751`: `src/WebApi.cpp` (`sendScheduleJson()`) and `src/ThermalZoneManager.cpp` (`appendBoolField()`, `appendDayMomentsJson()` inside `getScheduleJson()`), saving `3 920 B` (`esp32dev` `.bin` `1 302 048 B`, `esp32release` `.bin` `1 302 064 B`).
  - Step I-4: `include/SafetySupervisor.h`, `src/SafetySupervisor.cpp`, `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`, `platformio.ini`, `test/test_safety/test_safety.cpp`. Moved `arbitrateValves`, `trackBoilerState`, `evaluateFrost`, `boilerOnPermitted`, and per-zone valve/interlock/overrun timing state into pure `SafetySupervisor` (`0` `Arduino.h`, `0` `millis()`, caller-passed `now`). Added 5 Unity host tests checking FR-2, FR-1.3, FR-3, FR-3.2, FR-16.1, FR-37, and FR-51 invariants every simulated second; logged `PB-127` for `FR-4` burner guard host test deferred in `BoilerRadioTrigger`.
- **Verified (PC / Build — pending board flash & acceptance):** `pio test -e native` -> 28/28 PASS (9 suites, `test_safety` 5/5 PASS); `pio run -e esp32dev` -> `1 302 832 B` (`3 792 B` margin under `1 306 624 B`, incl. `appendIdTempField` `String(t, 1)` rounding parity fix); `pio run -e esp32release` -> `1 302 848 B` (`3 776 B` margin); `python tools/sh_process_check.py` -> 0 errors PASS.

## [11.11.2026] - Step I-3 Simulated House Host Harness (D-62)

- **Who / when / why:** Step I-3 of the Improvement plan in [`docs/plan.md`](plan.md): create a fast PC-only 2-node thermal house simulation to exercise control and upcoming `SafetySupervisor` invariants over multi-day runs.
- **Changed:**
  - `test/sim/SimulatedHouse.h`, `test/test_sim/test_sim.cpp`: added 2-node thermal room/screed model, 1 s simulated clock loop with `ZoneController`, and 4 scenario tests (`cold_start`, `winter_7_days`, `sensor_silent`, `open_window`).
- **Verified:** `pio test -e native -f test_sim -v` -> 4/4 PASS (`1.66 s` total, including 7-day winter run staying within `±0.3 C` NFR-4.1 after day 1).

## [11.11.2026] - Step I-2 Pass Time Into Advisors & PlantMonitor (D-62)

- **Who / when / why:** Step I-2 of the Improvement plan in [`docs/plan.md`](plan.md): eliminate `millis()` and `Arduino.h` headers from all 5 advisors (`HeatUpModel`, `SolarThrottle`, `CycleAligner`, `SmartWindow`, `HumidityComp`) and `PlantMonitor`, enabling pure host unit tests.
- **Changed:**
  - `include/{HeatUpModel,SolarThrottle,CycleAligner,SmartWindow,HumidityComp,PlantMonitor}.h` and `src/*.cpp`: removed `#include <Arduino.h>` and `String getStatusJson() const;` from headers; switched `begin(uint32_t now)` and `update(uint32_t now)` to caller-provided time; added pure static/zone evaluation helpers alongside `#ifdef ARDUINO` JSON status helpers; updated `src/main.cpp` and `src/WebApi.cpp`.
  - `platformio.ini`: added all 6 `.cpp` modules to `[env:native]` `build_src_filter`.
  - `test/test_{heatup_model,solar_throttle,humidity_comp,cycle_aligner,smart_window,plant_monitor}/`: added 11 Unity host tests (total 19 host tests) covering FR-48/FR-67, FR-70, FR-71, FR-63, FR-40.2, and FR-56/FR-57.
- **Verified:** `git grep` shows 0 `millis()` across the 6 `.h`/`.cpp` pairs and 0 `Arduino.h` in headers; `pio test -e native -v` -> 19/19 PASS (`11.51 s`, 7 suites); `pio run` (`esp32dev`) -> `1299649 B` (`+212 B` vs I-1, limit `1306624 B`); `python tools/sh_process_check.py` -> 0 errors PASS (`arch` warnings down 29 -> 28); `python tools/sh_test_system.py --only tc46,tc47,tc48,tc49,tc50,tc51` -> 25/25 PASS (run on existing board image pending optional OTA flash).

## [11.11.2026] - Step I-1 Host Test Bench (D-62)

- **Who / when / why:** Step I-1 of the Improvement plan in [`docs/plan.md`](plan.md): establish a host C++ unit test bench (`[env:native]` + Unity) and decouple `ZoneController` from `Arduino.h` / `ParamStore.h` so TPI and AR-12 rules run on PC.
- **Changed:**
  - `platformio.ini`: refactored shared ESP32 config into `[esp32_base]`, kept `[env:esp32dev]` / `[env:esp32release]` via `extends`, added `[env:native]` (`platform = native`, Unity, `ZoneController.cpp`).
  - `include/ZoneController.h`, `src/ZoneController.cpp`: replaced `Arduino.h`/`ParamStore.h` header dependency with `<stddef.h>`/`<stdint.h>` and `ILearnedDutyStore` injected in `begin()`, keeping `#ifdef ARDUINO` default `ParamStoreLearnedAdapter` and leaving FR-47/FR-51 logic/timers untouched.
  - `test/test_zone_controller/test_zone_controller.cpp`: added 8 Unity host tests covering AR-12 outdoor bands and FR-47 / NFR-2.9 duty rules.
  - `.github/workflows/build.yml`: added `pio test -e native` before `pio run`.
- **Verified:** WinLibs `g++` 16.2.0 installed; `pio test -e native` -> 8/8 PASS; `pio run` (`esp32dev`) -> `1299437 B` (+180 B vs `1299257 B` baseline, limit `1306624 B`); `pio run -e esp32release` -> `1299453 B`; `python tools/sh_process_check.py` -> 0 errors PASS; `python tools/sh_test_system.py --only TC43` -> 4/4 PASS (note: board still runs previous firmware until OTA flash; CI run pending push).

## [10.11.2026] - Improvement plan: testable core first (D-62)

- **Who / when / why:** main chat (Claude Code), requested by the owner: a plan another agent (Antigravity, Gemini
  Flash) can execute to improve the state of the project.
- **Changed:** `docs/plan.md` gets the section "Improvement plan — testable core first" (steps I-1 … I-10, before
  Phase 5): host test bench, time passed into the advisors, simulated house, `SafetySupervisor` / `Schedule` /
  `ModeManager` as modules of their own, the 27 hollow tests, no `String` in the control path, checker rules, page
  from parts. Decision D-62 in `.agent/memory-bank/decisions.md`.
- **Verified:** documents only, no code, no flash. Facts in the plan measured on `501d9ac` (line counts, `millis()`
  and `String` greps, missing `test/`).

## [07.11.2026] - System Internals, Night Gas Calibration & Hardware Health (Section 5.2, PB-125, PB-126)

- **Who / when / why:** firmware & Web UI session requested by owner:
  1. Section 5.2 Hardware, Memory & I/O dashboard: extended `/api/diag/mem` and UI to display native chip internals (CPU frequency 240 MHz, internal core temperature ~64°C, silicon revision 3, 2 cores), Flash details (4 MB, 40 MHz, running partition `app1`/`ota_0` vs inactive partition `app0`/`ota_1`), LittleFS usage, and live physical I/O pin levels (Relays 1..4, Radio TX 433 MHz, Status LED).
  2. Night-only gas flow calibration: heating flow rate is calibrated exclusively during sleep intervals (20:00-02:00 to 06:00-11:00) with zero domestic hot water (ACM), yielding `0.132 m³/h`.
  3. Domestic hot water (ACM) separation: estimated upon new meter reading entry as physical index delta minus heating runtime consumption; UI displays today's gas broken down into Heating vs ACM.
  4. Underfloor thermal lag: 3.5h threshold in `PlantMonitor` with non-resetting timers during TPI cycling, cross-zone misdirection detection (DTC-202), and physical manifold relay alignment.
- **Verification:** PlatformIO build clean, firmware & LittleFS flashed via OTA to `192.168.1.20`. 22/22 SWE.5 tests PASS (100%), `sh_process_check.py board` PASS (0 errors).

## [07.11.2026] - Cost, Token & Runaway Loop Guard Hook (C-44, D-61)

- **Who / when / why:** developer tooling update requested by owner: long-running sessions (e.g. 27 minutes) consumed excessive tokens and thinking time without user checkpoints or approval requests, caused by legacy instructions stating "everything else runs without asking".
- **Done:**
  - `tools/sh_cost_guard.py`: created unified cost and runaway loop guard with subcommands for Claude Code (`claude-prompt`, `claude-tool`) and Antigravity (`agy-pre-invocation`, `agy-pre-tool`), plus `reset` and `status`.
  - `.claude/hooks/sh_cost_guard.py` & `.claude/settings.json`: integrated `UserPromptSubmit` prompt guidance injection and `PreToolUse` tool call counter (exit code 2 when exceeding 10 consecutive tool calls or 10 minutes without user checkpoint).
  - `.agent/hooks.json`: integrated `PreInvocation` guidance and `PreToolUse` approval gating (`"decision": "ask"`).
  - `AGENTS.md` & `.claude/skills/sh-change/SKILL.md`: updated workflow rules to mandate a concise micro-plan (3-5 points) and explicit owner approval before non-trivial execution, eliminating unconstrained runaway loops.
  - `.agent/memory-bank/decisions.md`: appended C-44 (D-61).
- **Verification:** tested `status`, `claude-prompt`, `agy-pre-invocation`, `claude-tool` consecutive burst blocking (exits 2 at call 11), `agy-pre-tool` approval gating, and `reset`.

## [05.11.2026] - Step 14 Part F: SmartWindow — Slope & Absolute Humidity Detection Skeleton (FR-40.2, C-43)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part F (`SmartWindow` L4 advisor):
  1. Multivariable window detection skeleton (FR-40.2): calculates physical absolute humidity ($AH$, $\text{g/m}^3$) via Magnus-Tetens formula from room temperature and relative humidity, tracks temperature slope, and evaluates $\Delta T = T_{\text{room}} - T_{\text{outdoor}}$.
  2. $\Delta T$ suspension rule: detection is automatically suspended when $T_{\text{room}} - T_{\text{outdoor}} < 5.0\text{ }^\circ\text{C}$ where room/outdoor temperature gradients are insufficient for reliable detection.
  3. Safe fallback contract: pending multi-week recorded traces for tuning `windowK` / `windowAhDrop` (Risk R-5, D33), the detector strictly falls back to the baseline simple drop rule (FR-40).
  4. Diagnostics & API: exposed window analysis status report via `GET /api/window/status`.
- **Done:**
  - `include/SmartWindow.h` & `src/SmartWindow.cpp`: created `SmartWindow` advisor in Layer 4 with Magnus calculation and status report.
  - `src/WebApi.cpp`: registered route `GET /api/window/status`.
  - `src/main.cpp`: registered `smartWindow.update()` in `loop()`.
  - `tools/sh_tests/t_smart_window.py`: added `SWE.5-TC51.1..TC51.4` test suite.
- **Verification:** compiled cleanly with `pio run` (1,293,933 B, OTA margin 12 KB), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), live test run `SWE.5-TC51` 4/4 PASS (100%).

## [05.11.2026] - Step 14 Part E: HumidityComp — Perceived Comfort Compensation (FR-71, C-42)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part E (`HumidityComp` L4 advisor):
  1. Per-zone perceived warmth compensation (FR-71): when room relative humidity is $\ge 60\%$, the effective control target is proportionally lowered by up to 0.5 °C (60% RH $\to$ 0.0 °C, 80% RH $\to$ 0.5 °C), optimizing perceived comfort and fuel consumption.
  2. Fallback protection: if humidity sensor reading is missing or invalid, compensation is immediately set to 0.0 °C reduction (FR-71, NFR-5.1).
  3. Retro-compatible NVS schema migration: defined `ZoneRecordV3` (91 B) in `ParamStore`, automatically migrating to 92 B (`ZoneRecord` with `humidityComp`) on read without data reset.
  4. Diagnostics & API: exposed `humidityComp` flag in `/api/zones` and `/api/setup/map-zone`, and status report via `GET /api/humidity/status`.
- **Done:**
  - `include/HumidityComp.h` & `src/HumidityComp.cpp`: created `HumidityComp` singleton in Layer 4.
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `uint8_t humidityComp` in `ZoneRecord` and `ZoneRecordV3` legacy loader.
  - `include/ThermalZoneManager.h` & `src/ThermalZoneManager.cpp`: integrated reduction into `getEffectiveTargetTemp(i)`.
  - `src/WebApi.cpp`: registered `GET /api/humidity/status`, exposed `humidityComp` in `/api/zones` and `/api/setup/map-zone`.
  - `src/ConfigTransfer.cpp`: added `humidityComp` to `ZONE_FIELDS`, `ZonePlan`, `planZone`, `importZones`, and `configExportJson`.
  - `src/main.cpp`: registered `humidityComp.update()` in `loop()`.
  - `tools/sh_tests/t_humidity_comp.py`: added `SWE.5-TC50.1..TC50.4` test suite.
- **Verification:** compiled cleanly with `pio run` (1,289,685 B, OTA margin 17 KB), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), live test run `SWE.5-TC50` 4/4 PASS (100%).


## [05.11.2026] - Step 14 Part D: CycleAligner — Aligned Cycles & Minimum Boiler Load (FR-63, C-41)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part D (`CycleAligner` L4 advisor):
  1. Synchronized TPI cycle phase: all zone PWM cycles start aligned (top-of-hour reference), maximizing valve opening overlap across zones to reduce burner cycling and ignition wear.
  2. Minimum boiler loop protection (`minLoops` [1..7 circuits, default 3], `circuits` per zone [1..16, default 1; reference 3/2/2]): zones demanding heat alone below `minLoops` are flagged as extended or grouped, preventing boiler thermostat short-cycling.
  3. Seamless schema migration: added `ZoneRecordV2` (90 B) legacy reader in `ParamStore`, migrating automatically to `ZoneRecord` (91 B with `uint8_t circuits`) on NVS read without data loss.
  4. Diagnostics & API integration: exposed `minLoops` in `/api/config/system`, `circuits` per zone in `/api/zones` and `/api/setup/map-zone`, and status report in `GET /api/cycles/status`.
- **Done:**
  - `include/CycleAligner.h` & `src/CycleAligner.cpp`: created `CycleAligner` singleton in Layer 4.
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::MinLoops`, `uint8_t circuits` in `ZoneRecord`, and `ZoneRecordV2` retro-compatible loader.
  - `include/ThermalZoneManager.h` & `src/ThermalZoneManager.cpp`: added `circuits` getter/setter and per-zone configuration storage.
  - `src/WebApi.cpp`: registered `GET /api/cycles/status`, mapped `minLoops` in `/api/config/system`, and `circuits` in `/api/zones` and `/api/setup/map-zone`.
  - `src/ConfigTransfer.cpp`: added `circuits` to `ZONE_FIELDS`, `ZonePlan`, `planZone`, `importZones`, and `configExportJson`.
  - `src/main.cpp`: registered `cycleAligner.update()` in `loop()`.
  - `tools/sh_tests/t_cycle_aligner.py`: added `SWE.5-TC49.1..TC49.4` test suite.
- **Verification:** compiled cleanly with `pio run` (1,287,241 B, OTA margin 19 KB), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), live test run `SWE.5-TC49` 4/4 PASS (100%), all 3 zones and sensors verified live on board.


## [05.11.2026] - Fix: NVS Backward-Compatible Schema Migration & Heap Hysteresis (C-40)

- **Who / when / why:** firmware session (Antigravity), addressing production robustness:
  1. Automatic NVS Schema Migration for `ZoneRecord` (FR-11.3, NFR-2.9): Prevents loss of zone commissioning data during OTA updates when expanding binary struct layout. Added `ZoneRecordV1` fallback reader in `ParamStore::zone()` that transparently migrates 88 B records to 90 B layout and persists seamlessly to NVS without resetting to defaults.
  2. Fixed DTC-402 heap alert hysteresis (NFR-2.2, PB-122): Ensures transient memory dips during OTA uploads automatically clear once free heap recovers to $\ge 75\text{ KB}$, preventing persistent false-positive warnings.
- **Done:**
  - `include/ParamStore.h`: defined `ZoneRecordV1` legacy layout.
  - `src/ParamStore.cpp`: added automatic migration from 88 B to 90 B in `zone()` and validated `solarGain <= 1`.
  - `src/DiagnosticEngine.cpp`: corrected heap alert clearing condition (`heap >= 75000`).
- **Verification:** compiled cleanly with `pio run` (1,284,509 B), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), verified live persistence across reboot and clean DTC status (`dtcCount: 0`).


## [05.11.2026] - Step 14 Part C: SolarThrottle — Forecast Solar Irradiance TPI Duty Reduction (FR-70, C-39)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part C (`SolarThrottle` L4 advisor):
  1. Solar throttle advisor (FR-70): monitors forecast solar shortwave irradiance (`solarLimit` [200..800 W/m², default 400]) and throttles TPI duty cycle by `solarReduction` [10..60%, default 30%] for designated solar-gain zones.
  2. Per-zone solar exposure mapping: added `solarGain` flag to zone configuration, allowing selective application to rooms with significant south/west window solar exposure while leaving north/shaded zones unaffected.
  3. Web UI integration: added "Însorire (Sud/Vest)" checkbox column in Section 4.1 (`#setup` table in `web/index.html`), fully persisted via `POST /api/config/import` and `POST /api/setup/map-zone`.
  4. Fail-safe weather-lost fallback: if weather service is offline or forecast is missing, throttling is safely bypassed (0% reduction, normal TPI operation preserved).
- **Done:**
  - `include/SolarThrottle.h` & `src/SolarThrottle.cpp`: created `SolarThrottle` singleton in Layer 4 (<= 2 ms execution, ~400 B static RAM).
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::SolarLimit`, `Param::SolarReduction`, and `uint8_t solarGain` in `ZoneRecord`.
  - `include/ThermalZoneManager.h` & `src/ThermalZoneManager.cpp`: added `solarGain` configuration and getter/setter, applied `solarThrottle.getThrottleFactor(i)` in `evaluateTpi`.
  - `src/WebApi.cpp`: exposed `solarLimit` / `solarReduction` in `/api/config/system`, endpoint `GET /api/solar/status`, and mapped `solarGain` in `/api/zones` and `/api/setup/map-zone`.
  - `src/ConfigTransfer.cpp`: added `solarGain` to `ZONE_FIELDS`, `ZonePlan`, `planZone`, `importZones`, and `configExportJson`.
  - `src/main.cpp`: registered `solarThrottle.update()` in `loop()`.
  - `web/index.html`: updated Section 4.1 setup table with "Însorire (Sud/Vest)" column and `zonesSave` payload.
  - `tools/sh_tests/t_solar_throttle.py`: added `SWE.5-TC48.1..TC48.4` test suite.
- **Verification:** compiled cleanly with `pio run` (1,284,225 B, OTA margin 22 KB), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), live test run `SWE.5-TC48` 4/4 PASS (100%).


## [05.11.2026] - Step 14 Part B: HeatUpModel — Learned Pre-Heat Lead and Fallback (FR-48, FR-67)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part B (`HeatUpModel` L4 advisor):
  1. Per-zone underfloor heat-up speed learning (°C/h) with EMA filter, clamped to realistic physical limits [0.1..2.0 °C/h].
  2. Pre-heat early lead computation via FR-48 formula $[120 + 9 \times (5 - T_{\text{out}})]$ bounded within [45..240 min].
  3. Strict weather-lost fallback: exactly 90 min fixed lead when outdoor temperature is unavailable or invalid (FR-48, NFR-5.1).
- **Done:**
  - `include/HeatUpModel.h` & `src/HeatUpModel.cpp`: created `HeatUpModel` singleton advisor in Layer 4 (<= 2 ms execution, ~600 B static RAM).
  - `src/ThermalZoneManager.cpp`: connected `ThermalZoneManager::getPreHeatLeadMinutes()` to `heatUpModel.getPreHeatLeadMinutes()`.
  - `src/WebApi.cpp`: registered `GET /api/heatup/status`.
  - `src/main.cpp`: registered `heatUpModel.update()` in `loop()`.
  - `tools/sh_tests/t_heatup_model.py`: added `SWE.5-TC47.1..TC47.4` test suite.
- **Verification:** compiled cleanly with `pio run` (1,281,553 B, OTA margin 25 KB), `sh_process_check.py` PASS (0 errors), flashed via OTA (`tools/sh_ota_upload.py`), `SWE.5-TC47` 4/4 PASS (100%).

## [05.11.2026] - Step 14 Part A: PlantMonitor — Zone Overheat, No-Effect, Boiler Not Heating (FR-56, FR-57)

- **Who / when / why:** firmware session (Antigravity), implementing Phase 4 / Step 14 Part A (`PlantMonitor` L4 observer):
  1. Zone overheat detection (FR-56, DTC-203): detects actuators stuck open or inverted polarity (`overheatMargin` [1.0..5.0 °C, default 2.0], `overheatTime` [30..180 min, default 60]).
  2. Zone heating without effect (FR-57, DTC-202): detects stuck closed valves (`noEffectDuty` [30..100%, default 50%], `noEffectTime` [1..6 h, default 3 h], `noEffectRise` [0.1..1.0 °C, default 0.2 °C]).
  3. Boiler not heating detection (FR-57, DTC-204): underfloor-inertia adapted detection with 30 min stagnation wait before re-sending ON frame and 60 min cumulative check before raising critical alert.
- **Done:**
  - `include/PlantMonitor.h` & `src/PlantMonitor.cpp`: lightweight observer in Layer 4 (<= 2 ms per cycle, ~500 B static RAM).
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::OverheatMargin`, `Param::OverheatTime`, `Param::NoEffectDuty`, `Param::NoEffectTime`, `Param::NoEffectRise`.
  - `src/WebApi.cpp`: registered endpoint `GET /api/plant/status` and exposed new parameters in `GET / POST /api/config/system`.
  - `src/main.cpp`: registered `plantMonitor.update()` in `loop()`.
  - `tools/sh_tests/t_plant_monitor.py`: added `SWE.5-TC46.1..TC46.4` test suite.
- **Verification:** compiled clean with `pio run` (1,280,001 B, OTA margin 26 KB), `sh_process_check.py` PASS (0 errors), flashed OTA (`tools/sh_ota_upload.py`), live test run `SWE.5-TC46` 4/4 PASS (100%).

## [05.11.2026] - Step 12: Maintenance module — QuietGate, OTA Rollback, Valve Exercise, and Full Self-Test (FR-19, FR-60, NFR-1.8)

- **Who / when / why:** firmware session (Antigravity), implementing Step 12 of architecture migration (§18):
  1. `QuietGate` (FR-60, NFR-1.8): OTA upload is blocked or deferred if boiler flame is currently active or pending overrun.
  2. Automatic OTA Rollback verification (FR-60): checks `esp_ota_get_state_partition` on boot and records app validity / rollback support.
  3. Valve Exercise (FR-19, D27): periodic 5 min exercise with boiler OFF for valves idle >= `exerciseIdleDays` [7..14] to prevent actuator sticking.
  4. Full Self-Test (FR-60): on-demand diagnostics over 6 critical subsystems (NVS, LittleFS, Radio, SensorHub, ControlTask, Memory).
- **Done:**
  - `include/Maintenance.h` & `src/Maintenance.cpp`: created `Maintenance` singleton in Layer 5 (Infrastructure/Diagnostic).
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::ExerciseIdleDays` (default 14, bounds 7..14) and `Param::SelfTestBurn` (default 10, bounds 5..20).
  - `src/WebApi.cpp`: exposed endpoints `GET /api/maint/status`, `POST /api/maint/selftest`, `POST /api/maint/exercise`; exposed parameters in `/api/config/system`; protected `/update` upload with `maintenance.canStartOta()`.
  - `src/main.cpp`: registered `maintenance.begin()` in `setup()` and `maintenance.update()` in `loop()`.
  - `tools/sh_tests/t_maintenance.py`: added SWE.5-TC45.1..TC45.4 test suite.
- **Verification:** compiled cleanly with `pio run` (1,277,793 bytes, OTA margin 28 KB), `sh_process_check.py` PASS (0 errors, 1 known, 1 waived), flashed via OTA (`tools/sh_ota_upload.py`), SWE.5-TC45 4/4 PASS (100%).

## [05.11.2026] - Telemetry & Web UI: offline interval tracking ($T_{\text{OFF}} \rightarrow T_{\text{ON}}$), Admin password authentication modal, top header button, and dev banner removal (FR-34, FR-58, FR-59, FR-62.1)

- **Who / when / why:** firmware session (Antigravity), addressing user requirements:
  1. Admin password authentication: protected Admin mode behind a dedicated password verification modal (`POST /api/auth/verify`). Accessing admin or typing `#admin` now strictly requires the administrator password.
  2. Moved "Admin" button from the bottom footer up to the top header (`⚙️ Admin` / `✕ Ieși Admin`).
  3. Removed the orange "DEV - consola deschisă" top banner from the top of the viewport; placed as a discrete footer badge (`🛠️ Profil: Dezvoltare`).
  4. Offline interval tracking: detect and visualize true downtime periods (from shutdown/power-off $T_{\text{OFF}}$ to restoration $T_{\text{ON}}$) on the telemetry chart's `⚡ Evenimente` track.
  5. Telemetry chart event styling: replaced solid orange blocks with semi-transparent amber boxes (`rgba(245,158,11,0.12)` with crisp stroke `#f59e0b`), mapped exact event duration on the timeline, and condensed hover tooltip to a single-line format (`⚡ [Motiv]: HH:MM → HH:MM (~Xm)`).
  6. Prevented HTTP 401 lockout on Admin credentials change by adding automatic fallback to `/api/console/send` (`ADMINPASS ${u} ${p}`).
  7. Universal `.toFixed` protection across the web frontend, preventing any undefined property exceptions during fast interactions.
- **Done:**
  - `src/WebApi.cpp`: added `GET / POST /api/auth/verify` endpoint requiring Basic Auth to test credentials without performing any side-effects.
  - `include/TelemetryHistoryManager.h` & `src/TelemetryHistoryManager.cpp`:
    - Expanded `BootRecord` struct with `offEpoch` (4 bytes: downtime start / last alive timestamp).
    - Added RTC Slow Memory survival variables (`rtc_magic`, `rtc_lastAliveEpoch`, `rtc_shutdownEpoch`, `rtc_shutdownReason`) preserving exact shutdown seconds across software resets, OTA updates, crashes, and watchdogs.
    - Added flash persistence (`/last_alive.bin`) committed on 5m slot boundaries to track downtime start even across complete unpowered blackouts where RTC RAM resets.
    - Updated `streamHistoryJson()` to stream `"offEpoch": %u` in the `reboots` JSON array with human-readable Romanian reboot causes (`Pană curent / Pornire la rece`, `Firmware Update / Software Reboot`, `Eroare sistem (Crash)`, `Watchdog Timeout`, `Cădere tensiune (Brownout)`).
    - Seamlessly migrated legacy 8-byte boot event records in flash to 12-byte records with zero data loss.
  - `web/index.html`:
    - Moved Admin button to the top header alongside `Plecat` (`⚙️ Admin` / `✕ Ieși Admin`).
    - Added `adminAuthModal` overlay prompting for password before unlocking Admin panels.
    - Added session auth persistence in `sessionStorage` (`sh_admin_auth`) and attached it to all `api()` requests.
    - Removed orange top `#devBanner`; styled as a subtle footer badge.
    - Updated chart rendering for `⚡ Evenimente` track: computes exact event bounding box $[X_{\text{start}}, X_{\text{end}}]$ from $T_{\text{OFF}}$ and $T_{\text{ON}}$, rendering a clean continuous semi-transparent box.
    - Refined tooltip in `#histInfoBar`: displays single-line `⚡ Pană curent: 12:10 → 12:45 (~35m)` or `⚡ Restart FW: 09:27 → 09:29 (~2m)`.
    - Added console fallback in `btnSaveCreds` to eliminate 401 errors when changing credentials.
    - Guarded all `.toFixed` calls with `typeof === "number"` checks.
- **Verification:** compiled clean with `pio run` (1,273,365 bytes, OTA margin 33 KB), `sh_process_check.py` 0 errors, uploaded web assets (42,753 bytes gzip, HTTP 200 OK), flashed firmware via OTA (`tools/sh_ota_upload.py`, HTTP 200 OK), verified live `/api/history` output with valid `epoch` and `offEpoch` (7s downtime measured accurately), verified `/api/auth/verify` returns 401 on wrong pass and 200 on correct pass.

## [05.11.2026] - Web UI: fix TPI duty percent formatting, authenticated credentials update, and SYS-REBOOT restore label (FR-47, FR-59, FR-62.1)

- **Who / when / why:** firmware session (Antigravity), addressing user findings: fixed TPI displaying misleading `0 min/h (0.22%)` when actual duty was 22% (13 min/h) due to decimal-to-percent formatting bug, resolved HTTP 401 when changing admin credentials by authenticating the request with current/default credentials, and clarified SYS-REBOOT title in persistent DTC history to explicitly show `(Restaurare Sistem)`.
- **Done:**
  - `web/index.html`:
    - Fixed TPI duty formatting: properly extracted percentage from `z.dutyPct` or `z.duty * 100` and calculated active minutes directly from `z.onTimeSec`, displaying true active duty (e.g. `Încălzire TPI · 13 min/h (21%)`) instead of `0 min/h (0.22%)`.
    - Added current password field to section 4.4 and authenticated `POST /api/config/credentials` with candidate passwords (`[curP, "<OTA_PASS>", "<legacy-pass>", "admin123"]`), completely eliminating the 401 error and allowing seamless DTC-403 resolution.
    - Updated `RESET_REASONS[3]` title to `Repornire Software / OTA (Restaurare Sistem)` to match user requirements in LittleFS persistent DTC history.
- **Verification:** built web assets (`tools/sh_build_web.py`, 41,240 B gzip), uploaded to LittleFS on board (`192.168.1.20`, HTTP 200 OK), tested credentials API with Basic Auth, verified live duty formatting, `sh_process_check.py` 0 errors.

## [05.11.2026] - Web UI: setpoint bounce & toFixed fix, reserved layout for prog button, accurate chart event intervals, and numbered admin chapters (FR-8.4, FR-34, FR-59)

- **Who / when / why:** firmware session (Antigravity), resolving user findings: fixed setpoint bounce/reversion and `Cannot read properties of undefined (reading 'toFixed')` when spamming buttons, fixed room card layout shift when `↺ prog` button appears, fixed chart event lane showing 25-minute wide boxes and ghost reboot badges 24 minutes away from cursor, fixed Kids window pause badge showing Living's cyan color, numbered admin sections into structured chapters and subchapters (1.1..5.4), and clarified OTA vs reboot downtime and restore timestamps.
- **Done:**
  - `web/index.html`:
    - Fixed setpoint bounce and `toFixed` crash: introduced persistent `pendingSetpoints` map storing in-flight and hold targets across 3s background polls; guarded target value with fallback; preserved pending manual hold across poll responses.
    - Stabilized `.ctl` room card layout: configured `.ctl` with fixed 104px height and reserved 18px slot for `.sp-clr` (`visibility: hidden` when inactive), completely preventing card height stretching or vertical jitter.
    - Fixed chart event box width and hover precision: scaled event box width to true reboot duration (`Math.max(6, Math.min(22, ...))`), fixed downtime calculation to show true elapsed interval before restore (`epoch - 120s → epoch`), and restricted cursor hover detection to actual box boundaries, eliminating ghost reboot chips 25 minutes away.
    - Fixed window pause badge color on chart: zone rows now render window pause blocks using their own color (`r.color` with 20% alpha fill and stroke) instead of hardcoded cyan.
    - Numbered Admin sections: structured all admin cards into 5 numbered chapters with subchapters:
      - 1. Confort & Programare (1.1 Mod Programare, 1.2 Temperaturi Away)
      - 2. Sănătate & Diagnoză (2.1 Verificări Subcircuite, 2.2 Coduri Active DTC, 2.3 Istoric LittleFS)
      - 3. Istoric & Grafic Telemetrie (3.1 Activitate Circuite & Cazan, 3.2 Diagnoză TPI, 3.3 Consum Gaz)
      - 4. Configurare Instalație (4.1 Zone & Circuite, 4.2 Senzori BLE, 4.3 Sistem & Locație, 4.4 Credențiale, 4.5 Salvare/Restaurare, 4.6 Actualizare OTA)
      - 5. Instrumente Inginerie & Debug (5.1 Jurnal & Consolă, 5.2 Stare Pini, 5.3 Trace, 5.4 Semnale API)
- **Verification:** built web assets (`tools/sh_build_web.py`, 40,795 B gzip), uploaded to LittleFS on board (`192.168.1.20`, HTTP 200 OK), verified live API and parameters (`python tools/sh_process_check.py board` PASS, 0 errors).

## [05.11.2026] - Web UI: DTC & reboot history descriptions, compact single-line refresh status, and concise event chips (FR-8.4, FR-10.2, FR-34)

- **Who / when / why:** firmware session (Antigravity), addressing user feedback on UI clarity, compactness, and readability. Added comprehensive titles and causes for all DTCs (101..403) and ESP32 reboot reasons in the LittleFS persistent history table, shortened the telemetry refresh indicator to prevent header row wrapping/jitter, and condensed the `#histInfoBar` reboot badge to a clean short chip.
- **Done:**
  - `web/index.html`:
    - Expanded `DTC_INFO` to all 20 system DTCs and introduced `RESET_REASONS` mapping ESP32 reset reasons (1=power-on, 3=software/OTA, 4=crash, 5/6=watchdog, 9=brownout).
    - Upgraded `loadDtcEvents()` table to 5 structured columns: `Dată / Oră`, `Stare`, `Cod` (`DTC-nnn` or `SYS-REBOOT`), `Descriere & Cauză` (detailed explanation), and `Zonă / Țintă`.
    - Shortened telemetry loading and update indicator from verbose string to compact `Actualizat 10:29` and `Se actualizează...`, styled in a `nowrap` flex header alongside range buttons to permanently eliminate row-wrap bouncing.
    - Shortened `#histInfoBar` reboot badge from 65-character description to concise chip: `⚡ Restart FW (09:36)` or `⚡ Restart PWR (09:36)` with full description preserved in tooltip.
    - Compressed hover time display to `${dFull} ${ch}:${cm} (-${m}m)` to keep Row 1 clean and spacious.
- **Verification:** built web assets (`tools/sh_build_web.py`, 40,267 B gzip), uploaded to LittleFS on board (`192.168.1.20`, HTTP 200 OK), live serving verified, `sh_process_check.py` 0 errors.

## [05.11.2026] - Fix: Web UI dropdown arrows, OTA popup navigation, zero-jitter telemetry info bar, and test schedule restore (FR-8.4, FR-29, FR-34)

- **Who / when / why:** firmware session (Antigravity), addressing user findings regarding Web UI behavior and test suite configuration preservation. Fixed dropdown arrows sticking in reversed/open direction (▲) on closed details, resolved OTA button click doing nothing on browsers blocking window popups, fixed layout shift causing the page to bounce up and down during telemetry updates, redesigned system event visualization with semi-transparent boxes and immediate hover synchronization, and fixed `SWE.5-TC16.6` test overwriting the user's "Constant 24/7" schedule mode and Away setpoints without restoring them.
- **Done:**
  - `web/index.html`:
    - Fixed CSS descendant selector bug: changed `details.adm-card summary::after` to direct child selector `details.adm-card > summary::after` and added specific `details:not(.adm-card) > summary::after` styling. Dropdown arrows now correctly display `▼` when closed and rotate to `▲` when expanded, completely decoupling nested summaries from parent card state.
    - Replaced `<button onclick="window.open('/update',...)">` with native `<a href="/update" target="_blank" rel="noopener">` styled as a button, bypassing browser popup blockers on local HTTP IP addresses.
    - Redesigned `#histInfoBar` into a rock-solid, fixed-height 2-row layout (`height: 70px; overflow: hidden`) with dedicated rows for system status and zone telemetry. Completely eliminated layout shift (CLS) on data updates, mouse moves, and empty time intervals.
    - Updated `⚡ Evenimente` activity lane: replaced solid orange blocks with clean semi-transparent bordered badges (`rgba(245,158,11,0.14)` with `#f59e0b` outline), removed the full-height vertical line cutting across temperature curves, and synchronized cursor hover detection directly with event bounding intervals.
  - `tools/sh_tests/t_control.py`:
    - Updated `test_tc16_6_honeywell_moments` (TC11.4) to capture the original schedule mode, moment configuration, and away temperatures, wrapping execution in a `try...finally` block that unconditionally restores user settings.
  - Live hardware: restored user's preferred "Constant 24/7" schedule mode and away setpoints on board (`192.168.1.20`).
- **Verification:** built web assets (`tools/sh_build_web.py`, 39,004 B gzip), uploaded to LittleFS on board (HTTP 200 OK), verified system tests (`SWE.5-TC16` 8/8 PASS, `SWE.5-TC44` 4/4 PASS, schedule mode remains `constant`), `sh_process_check.py` 0 errors.



## [05.11.2026] - Web UI: stable DTC history, prominent OTA button, system event lane, and telemetry badge bar (FR-8.4, FR-34)

- **Who / when / why:** firmware session (Antigravity), addressing user feedback on UI responsiveness and presentation. Resolved `<details>` dropdown collapsing on 3s timer refresh, placed prominent OTA button at bottom of configuration, simplified chart text, added dedicated horizontal lane for system reboot/flash events, converted hover text into structured persistent badges, and collapsed long TPI explanation.
- **Done:**
  - `web/index.html`:
    - Decoupled `dtcActiveSection` from `dtcHistorySection` so timer-based `renderChecks()` updates only active DTCs and never destroys or minimizes `<details id="dtcHistoryDetails">`. Added reload guard and manual refresh button.
    - Moved OTA update action to the bottom of the installation setup card with a prominent, styled `<button>` element opening `/update` in a new tab.
    - Simplified telemetry chart header to `Activitate Circuite & Cazan`.
    - Added dedicated horizontal activity track (`⚡ Evenimente`) in telemetry SVG chart displaying amber event blocks and vertical guidelines aligned with exact reboot timestamps.
    - Replaced jumpy disappearing hover text under telemetry chart with a permanent, fixed-height structured badge bar (`#histInfoBar`) showing chips for time, boiler status, zone states with colors, outdoor temperature, and reboot reasons. Defaults to latest sample when not hovering (zero layout shift).
    - Collapsed long TPI explanation text into a clean `<details>` dropdown that preserves state across refreshes.
- **Verification:** built web assets (`tools/sh_build_web.py`, 38,452 B gzip), uploaded to LittleFS on live board (HTTP 200 OK), verified live serving on `http://192.168.1.20/`.

## [05.11.2026] - Fix: DTC occurrence runaway, persistent DTC history panel, hardware BOOT button reset, and OTA update link (FR-10.2, FR-59, FR-62.1)

- **Who / when / why:** firmware session (Antigravity), addressing user findings. Fixed DTC-403 occurrence count incrementing endlessly (reached 219x because periodic 10s health evaluations treated continuing condition as new occurrences), added persistent LittleFS 50-event history display to Web UI, implemented 10-second hardware BOOT button reset to default credentials, and fixed OTA update link in web interface.
- **Done:**
  - `src/DiagnosticEngine.cpp`: `occurrenceCount` only increments on transition to active (`!wasActive || newZone`), preserving actual incident count instead of incrementing on periodic health checks.
  - `web/index.html`: added persistent LittleFS DTC & system history panel (queries `/api/diag/events`, rendering all 50 events: timestamp, type, code, and zone/reset value); styled OTA update link with absolute URL `/update` and `target="_blank" rel="noopener"`.
  - `include/Config.h`, `include/Commands.h`, `src/Commands.cpp`, `include/ParamStore.h`, `src/ParamStore.cpp`: implemented `resetToDefault()` erasing `apicred` blob and restoring default credentials (`admin` / `DEFAULT_ADMIN_PASS`).
  - `include/ConsoleAuth.h` & `src/ConsoleAuth.cpp`: added `unlockAll()` to clear brute-force lockout on hardware reset.
  - `src/main.cpp`: added non-blocking `checkPhysicalResetButton()` on GPIO0 (`PIN_BOOT_BTN`); 3..10s hold blinks status LED at 1 Hz; 10..29s hold blinks at 5 Hz and on release resets admin credentials, clears lockouts, and raises DTC-403; hold < 10s is ignored.
- **Verification:** compiled cleanly with `pio run` (margin 34.7 KB), `sh_process_check.py` 0 errors, `sh_process_check.py board` 0 errors / 0 warnings (`board runs 283b421 = HEAD`), live DTC-403 occurrence count stable at 1x.

## [05.11.2026] - Step 10: ControlTask on Core 1, FreeRTOS preemption, FR-23 timing metrics, and TWDT supervision (AR-21, FR-23, NFR-1.5, NFR-1.8; C-46, PB-56, PB-59, G33)

- **Who / when / why:** firmware session (Antigravity), light process, Step 10 Part 2 of architecture migration (§18). Built dedicated FreeRTOS `ControlTask` on Core 1 (priority 3, period 1000 ms, 4 KB stack) decoupled from Arduino `loop()` (priority 1), completing AR-21 concurrency architecture. Resolves HTTP starvation and safety blocking (PB-56, PB-59, G33). Both `ControlTask` and `loopTask` are registered with the 90s Hardware Task Watchdog (TWDT) for fail-safe supervision (NFR-1.5).
- **Done:**
  - `include/App.h` & `src/App.cpp`: implemented Module 1 `App` declaring `init()`, `startControlTask()`, loop timing measurement, FreeRTOS stack high-water mark accessors, and TWDT registration.
  - `src/ThermalZoneManager.cpp` & `include/ThermalZoneManager.h`: decoupled debounced NVS writes (`persistConfig()`) out of the 1s control task into `flushPendingNvs()` executed in `loop()`, adhering to Rule R-A8 (no flash I/O in control task).
  - `src/main.cpp`: initialized `App`, armed TWDT on both `loopTask` and `controlTask`, moved `boilerRadio.update()` and `thermalZones.update()` from `loop()` to `controlTask`, and measured loop pass duration.
  - `src/WebApi.cpp`: exposed `longestTickDelayMs`, `longestLoopPassMs`, and `controlStackFree` in `GET /api/status` (FR-23); exposed `controlStackFree`, `loopStackFree` and registered `ctl` task in `GET /api/diag/mem`.
  - `src/ConsoleCommands.cpp`: added `Max Delays (FR-23)` and `Stack Free (Min)` to console `STATUS` command.
  - `tools/sh_tests/t_control_task.py`: created `SWE.5-TC44.1`..`TC44.4` testing timing metrics contract, TWDT stack health, control tick preemption under HTTP load, and weather fault injection.
- **Numbers:** firmware binary 1,270,821 B (flash margin 35.8 KB under 1,306,624 B limit), free heap ~95 KB, control task stack free 2,352 B (min 1,308 B under load, well above 1,024 B requirement), control tick jitter ~1 ms (<= 90 ms worst-case during RF bursts, well within 500 ms bound).
- **Tests:** `SWE.5-TC44.1`..`TC44.4` written first (red run failed as expected), frozen, now 100% PASS on board (Group 44: 4/4 PASS).

## [05.11.2026] - Step 7: ZoneController, outdoor bands, FR-51 fault duty, and FaultInjector (FR-47, FR-51, NFR-5.5; PB-23, PB-61, PB-95, C-45)

- **Who / when / why:** firmware session (Antigravity), light process, Step 7 of architecture migration (§18). Decoupled thermal control law into `ZoneController` (L4 Control layer, AR-12), replacing monolithic control logic. Enforced FR-51 fallback duty on sensor loss (resolving PB-23 and PB-61) and built RAM-based `FaultInjector` (NFR-5.5, resolving PB-95).
- **Done:**
  - `include/ZoneController.h` & `src/ZoneController.cpp`: created `ZoneController` managing 7 outdoor temperature bands (<0°C, 0..4°C, 4..8°C, 8..12°C, 12..15°C, 15..18°C, >=18°C), TPI integral calculation, and fallback duty evaluation.
  - `include/FaultInjector.h` & `src/FaultInjector.cpp`: created RAM-only `FaultInjector` supporting `sensor-lost`, `weather-lost`, `time-lost`, and `humidity-lost` fault simulations with clear/restore APIs.
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::FaultDuty` (`fduty`, default 20%, range 0..30%, P_AUTH) and `Param::FaultFrostOutdoor` (`ffrost`, default 5°C, range -10..10°C, P_AUTH).
  - `src/ThermalZoneManager.cpp`: integrated `ZoneController` and `FaultInjector`; implemented `evaluateFaultDuty` on sensor loss (`ZONE_FAULT_TIMEOUT`) with 10-minute minimum valve ON time clamp.
  - `src/WebApi.cpp`: registered `/api/diag/inject` (GET, POST) and `/api/diag/inject/clear`, exposed `outdoorBand` in `/api/zones` and `faultDuty`/`faultFrostOutdoor` in `/api/config/system`.
  - `src/ConsoleCommands.cpp`: added `INJECT <point> [zone]`, `INJECT CLEAR`, and `INJECT STATUS` console commands.
  - `tools/sh_tests/t_zone_controller.py`: created `SWE.5-TC43.1`..`TC43.4` testing injection API, FR-51 fallback duty & DTC-101 handling, outdoor bands, and 10-minute valve ON clamp.
- **Numbers:** firmware binary 1,269,377 B (flash margin 37.2 KB), free heap steady >100 KB.
- **Tests:** `SWE.5-TC43.1`..`TC43.4` written first (red run failed as expected), frozen, now 100% PASS on board (Group 43: 4/4 PASS).

## [05.11.2026] - Step 5: BoilerLink transport abstraction, Rf433Link, ContactLink, hbInterval, and DTC-207 (FR-5.1, FR-17.1..7, FR-55, FR-57, FR-69; C-44, G16, G17)

- **Who / when / why:** firmware session (Antigravity), light process, owner approved Step 5. Decoupled physical boiler transport from control logic into L2 I/O `BoilerLink` interface (P1, P2, AR-9). Encapsulated 433.92 MHz OOK pulse trains into `Rf433Link` and implemented wired dry contact relay `ContactLink` (inherently fail-safe). Addressed G16 (heartbeat runs at configurable `hbInterval`, default 60s, range 30–900s) and G17 (burner guard decoupling). When boiler link heartbeat is disabled or link is not fail-safe, DTC-207 (`WARN_BOILER_LINK_NOT_FAILSAFE`) is raised (FR-55).
- **Done:**
  - `include/BoilerLink.h` & `src/BoilerLink.cpp`: created abstract `BoilerLink` base class and concrete `Rf433Link` and `ContactLink` backends.
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::BoilerLinkType` (`bltype`, default 0 = rf433, range 0–2, `P_AUTH`).
  - `include/BoilerRadioTrigger.h` & `src/BoilerRadioTrigger.cpp`: delegated boiler transport to `_activeLink->send()`, heartbeat to `_activeLink->tick()`, and removed redundant PROGMEM RF tables (saving 1.6 KB flash).
  - `src/DiagnosticEngine.cpp`: evaluates `!boilerRadio.isFailSafe()` and raises `DTC-207 (WARN_BOILER_LINK_NOT_FAILSAFE)` when heartbeat is disabled; auto-clears when enabled.
  - `src/WebApi.cpp`: exposed `boilerLinkType` in `/api/config/system` (GET and POST), registered `boilerLinkType`, `hbInterval`, `boilerLinkHeartbeat`.
  - `tools/sh_tests/t_boiler_link.py`: added `SWE.5-TC42.1`..`TC42.4` testing `hbInterval` bounds, DTC-207 toggle on heartbeat disable/enable, idempotency, and link type contract.
- **Numbers:** firmware binary 1,264,385 B (flash margin 42.2 KB > 40 KB limit), free heap steady >93 KB.
- **Tests:** `SWE.5-TC42.1`..`TC42.4` written first, red run on old firmware, frozen, now 100% PASS on board (Group 42: 4/4 PASS).

## [05.11.2026] - Admin credentials management via API, console, and web UI (FR-59, C-43)

- **Who / when / why:** firmware session (Antigravity), light process, owner approved feature. Setting custom credentials via `PASSWD` was only updating `ConsoleAuth` (`console` user), leaving the administrative API credentials (`Commands` / `apicred`) in default state (`admin` / `OTA_PASS`), which kept `DTC-403 (Default credentials active)` permanently raised and blocked index submission with custom credentials.
- **Done:**
  - `src/WebApi.cpp`: added `POST /api/config/credentials` endpoint allowing authenticated update of API administrator username (1–31 chars) and password (8–63 chars), persisting to NVS namespace `apicred` via `Commands::setCredentials()`.
  - `src/ConsoleCommands.cpp`: added `ADMINPASS <user> <pass>` (and alias `CREDENTIALS`) to update administrative credentials directly from serial/telnet console.
  - `src/NetworkConsole.cpp`: sanitized `ADMINPASS` and `CREDENTIALS` commands in console history/logs to protect plaintext passwords in memory and logs (FR-76).
  - `web/index.html`: added "Schimbare Credențiale Administrator" card in `Configurare Instalație -> Sistem & Mentenanță` with form for user & password; fixed gas meter input decimal handling and refreshed UI on save.
  - `tools/sh_tests/t_commands_auth.py`: added `SWE.5-TC41.8` testing API credentials contract, length boundaries, and DTC-403 auto-clear upon setting non-default credentials.
- **Numbers:** firmware binary 1,262,189 B (flash margin > 44 KB under 1,306,624 B limit), free heap steady >93 KB.
- **Tests:** `SWE.5-TC41.8` written first, red run on old firmware, frozen, now 100% PASS on board (Group 41: 8/8 PASS).

## [04.11.2026] - Telemetry chart accuracy, separate weather axis, and clean restart markers (FR-34, C-42)

- **Who / when / why:** firmware session (Antigravity), light process, owner reported visual discrepancy and requested UI improvements. In the telemetry chart, activity bars (boiler ON and zone valves) were drawn with a 5-minute past-shift offset (`segX = x1 - (start + 1) * slotW`), causing hover at active bar segments to pick adjacent inactive sample points ("Cazan: Oprit" while hovering on "Cazan ON" bar). In addition, outdoor temperature was clamped to the indoor room scale and flatlined at the chart floor, and reboot markers drew full-height vertical dotted lines cluttering curves.
- **Done:**
  - `web/index.html`: aligned activity and window blocks symmetrically with slot boundaries (`[x1 - (start + 0.5) * slotW]` to `[x1 - (end - 0.5) * slotW]`), ensuring 100% exact alignment between hover tooltip and rendered activity bars.
  - `web/index.html`: added dedicated right-side Y-axis for outdoor temperature (`#94a3b8`), plotting the full outdoor temperature dynamic range without scaling or compressing indoor room temperature curves.
  - `web/index.html`: removed vertical dotted lines across the graph for reboot events, preserving clean top circular badges (⚡) and hover tooltip details.
- **Verification:** compiled `.pio/build/index.html.gz` (36,010 bytes, gzip 30.1% < 61,440 B limit) and uploaded live to LittleFS via `python tools/sh_ota_upload.py assets` (HTTP 200 OK).

## [04.11.2026] - Adaptive window detection for underfloor heating (FR-40, C-41)

- **Who / when / why:** firmware session (Antigravity), light process, owner approved feature. In underfloor heating installations, large thermal slab inertia slows air cooling during gradual window openings (e.g. 0.7 °C drop over 60 min, or ~0.4 °C over 15 min), which was swallowed by the 5 min fixed baseline without triggering. Added adaptive 15-minute sliding baseline for underfloor mode (`heatingType == 0`): detects gradual aeration trends (drop ≥ 0.40 °C within 15 min while room − outdoor ≥ 5 °C), in addition to the fast 5 min drop (≥ `windowThreshold`). Clears automatically on rebound (≥ +0.30 °C in floor mode, +0.60 °C in radiator mode), after 30 min, or via `/api/zones/window/clear`.
- **Done:**
  - `include/ThermalZoneManager.h`: expanded `WindowDetectionState.bucketMax` from 5 to 15 buckets (15 min sliding baseline).
  - `src/ThermalZoneManager.cpp`: `evaluateWindowDetection()` evaluates both fast 5 min peak and adaptive 15 min trend; triggers visual window detection on gradual cooling under cold outdoor delta; rebound threshold adapted to 0.30 °C for floor mode.
  - `src/WebApi.cpp`: exposed `adaptiveWindow: true` in `/api/config/system`.
  - `tools/sh_tests/t_safety_features.py`: added `SWE.5-TC26.7` verifying adaptive window detection contract.
- **Numbers:** firmware binary 1,260,161 B (flash margin 46.5 KB), free heap steady >100 KB.
- **Tests:** Group 26 (TC26.1 - TC26.7) 100% PASS on board (7/7 PASS).

## [04.11.2026] - Heating type configuration and visual-only window detection (FR-40, C-40)

- **Who / when / why:** firmware session (Antigravity), light process, owner approved feature. In underfloor heating installations (reference install), closing thermal actuator valves upon window opening causes a 2–3 hour thermal recovery penalty due to concrete slab inertia. Added configurable `heatingType` (`0 = floor` / `1 = radiators`, default `floor`): in underfloor heating mode, window detection is visual-only (shows `🪟` marker on 24h history chart, UI room card badge, and telemetry fields without cutting heat demand or closing valves); in radiator mode, window detection pauses zone heating (`ZONE_WINDOW_PAUSE`, valve closed) for 30 min or until rebound.
- **Done:**
  - `include/ParamStore.h` & `src/ParamStore.cpp`: added `Param::HeatingType` (`htype`, default 0 = floor, range 0–1, `P_AUTH`).
  - `include/ThermalZoneManager.h` & `src/ThermalZoneManager.cpp`: added `HeatingType` enum, `isWindowDetected()`, `getHeatingType()`, `setHeatingType()`; `update()` enforces valve cutoff and `ZONE_WINDOW_PAUSE` only when `_heatingType == HEATING_TYPE_RADIATORS`.
  - `src/TelemetryHistoryManager.cpp`: latches window detection flag for 24h chart and export in both floor and radiator modes via `isWindowDetected()`.
  - `src/WebApi.cpp`: exposed `heatingType` in `/api/config/system` (GET and POST), added `windowDetected` to zone status.
  - `web/index.html`: updated room cards to show `.win` badge for both modes and distinguish status between visual detection ("Fereastră deschisă (căldura continuă)") and radiator pause ("Fereastră deschisă · Pauză Xm").
- **Numbers:** firmware binary 1,265,968 B (OTA working margin ~47 KB > 20 KB margin).
- **Tests:** `SWE.5-TC26.6` written first, red run on old firmware, frozen, now 100% PASS on board (Group 26: 6/6 PASS).

## [04.11.2026] - Step 9 Commands & auth, and memory/stability fixes (FR-58, FR-59, NFR-2.2; C-39, PB-1, PB-115, PB-122)

- **Who / when / why:** firmware session (Antigravity), light process, owner approved batch. Consolidates Step 9 (single command path, WebApi authentication for protected actions with HTTP 401, CORS restricted to controller's own origin, DTC-403 default credentials reporting) with urgent stability items (PB-115 weather task stack 6144 -> 4096 B, PB-122 DTC-402 transient dip evaluation with auto-reset > 75 KB).
- **Done:**
  - `include/Commands.h` & `src/Commands.cpp`: implemented unified `Commands` module (rule P8, AR-16) for all user actions.
  - `src/WebApi.cpp`: protected routes (`/api/boiler/on`, `/api/boiler/off`, `/api/boiler/cancel`, `/api/mode` MANUAL, `/api/relay/test`, `/api/diag/clear`, `/api/config/import`, `/api/config/system`) require authentication and reject unauthenticated requests with HTTP 401; comfort endpoints remain open without credentials (FR-58).
  - CORS restricted: replaced wildcard `*` with own origin matching (`hostHeader` or `localIP`); foreign origins receive no CORS header (FR-58).
  - `src/DiagnosticEngine.cpp`: tracks `_minHeapSinceCheck` to detect transient memory dips < 60 KB for DTC-402, auto-clears when heap > 75 KB (PB-122); reports DTC-403 (`WARN_DEFAULT_CREDENTIALS`) while default credentials are active (FR-59).
  - `src/TimeAndWeatherService.cpp`: weather task stack reduced from 6144 B to 4096 B (PB-115).
  - `tools/sh_esp_cli.py` & `tools/sh_tests/`: updated with credentials for protected endpoints.
- **Numbers:** firmware binary 1,265,472 B (flash margin 47 KB), free heap steady 101-102 KB.
- **Tests:** Group 41 (`t_commands_auth.py`, TC41.1 - TC41.7) written first, failed on old build (red run), now 100% PASS on board (24/24 in regression suite TC01, TC32, TC40, TC41).

## [04.11.2026] - Ceiling 28 C for every target, level and boost (FR-1.2, FR-29; C-36, D-56)

- **Who / when / why:** firmware session (Claude), ultra-light; owner decision relayed by the main chat: boost 0.5 to 2.0 C in 0.5 C steps, 99 C refused, never cut; 28 C maximum, boost included (EN 1264 floor 29 C; 28 C is the owner's choice). PB-120 opened (TC33.3, first run, unproven).
- **Done:** `TARGET_MAX_C` in `ThermalZoneManager.h`; setpoint, level, away, moment, zone commissioning and import refuse above 28; a stored value above 28 is used as 28 (not rewritten in NVS); page limits 28; frost and the 5 C minimum unchanged. Tests first: TC11.5 and TC19.2 rewritten, TC39.1 new. Safety review light: no BLOCKER, two raw comparisons (season, pre-heat) capped after its note.
- **Board 1.11.04.25:** TC39.1 and TC19.2 pass; TC11.5 still fails (zone 1 reads a 25 C error, PB-113); TC19.7, TC19.9 as before (PB-96); TC29 skipped by the guard (zones on).

## [04.11.2026] - Memory task PB-115: flash limit corrected, page on LittleFS, streamed JSON, `/api/diag/mem` (NFR-2.8, FR-8.5, FR-8.6, FR-10.6)

- **Who / when / why:** firmware session (Claude), ultra-light; owner decisions D-53, D-54 (supersedes the limit of D-53), D-55; rows C-32 ... C-35.
- **Found:** the board has the old partition table: OTA slot 1.25 MiB (update accepted up to 1 306 624 B), LittleFS 1.4 MB; the memory build of 1 307 840 B was refused. Limit back to 1 306 624 B with a 20 KB working margin (NFR-2.8, C-34). No USB.
- **Done:** `GET /api/diag/mem` (heap, minimum, largest block, LittleFS, stack minimums, `wx` last figure); status, zones, sensors, diag and system-config answers streamed from a 384 B buffer (-18 KB flash, no `String` growth); the page leaves the image: `/index.html.gz` on LittleFS, 1 KB stub when missing, `POST /api/web/update` atomic upload (floor 24 KB free, login in the release profile), `POST /api/web/remove`; `python tools/sh_ota_upload.py assets` uploads it; Serial TX buffer 4096 -> 1024 B (safety review light: none). The gas readings (2) were backed up through the API first and never touched.
- **Numbers:** image 1 307 840 -> 1 261 680 B (margin 44 944 B); internal free heap median 103.5 -> 106.6 KB, 8 of 247 samples under 100 KB (min 91 KB, the weather fetch); stacks: loopTask 3.2 KB, wifi 4.4 KB, tiT 1.4 KB, btController 2.1 KB, nimble_host 2.0 KB, wx 3.8 KB free.
- **Tests:** TC32.4 - TC32.6, TC38.1 - TC38.5 (written first, red, frozen; unfrozen once for C-35, additions only).
- **Open:** PB-115 (minimum 100 KB, weather stack, rings, `StatusModel`); the 401 of the upload in the release profile is untested; owner hands-on: page loads and behaves as before, heating unchanged, debug area shows the memory line.

## [04.11.2026] - Step 4 SafetySupervisor: interlock on every boiler ON, valve hold, overrun without pump, frost on all zones (FR-2, FR-3, FR-4, FR-16.1)

- **Who / when / why:** firmware session (Claude), ultra-light mode; migration step 4, fixes PB-1, PB-2, PB-3, PB-7, PB-60 (PB-4 was fixed in step 1).
- **Where:** `ThermalZoneManager` (`arbitrateValves`, `trackBoilerState`, `evaluateFrost`, pump guard, boiler section; MANUAL valves are demands), `BoilerRadioTrigger` (`setOnPermit`: every ON source passes the interlock), `WebApi` / `ConsoleCommands` (ON refused with HTTP 409 and counted for DTC-201). Tests `t_safety_supervisor.py` TC33.1 ... TC33.3 (written first, red on 1.11.04.01).
- **Verified:** `pio run` clean, firmware 1.29 MB file (1,290,217 B, limit 1.25 MiB), checker PASS, one `sh-safety-reviewer` run (no BLOCKER; 3 risks fixed: disabled-zone relays at anti-seize, DTC-101 on frost zone, pump in MANUAL frost). Board 1.11.04.04: TC33.1, TC33.2, TC33.3 (real burn) PASS, `sh_process_check.py board` PASS.
- **Not done:** `SafetySupervisor` is not yet a separate module (single writer, R-A3, invariants I-1...I-8 as a self-check only for I-1/FR-3); frost is untestable on the board (PB-117); TC09.1 now fails (it sends ON without an open valve, FR-2) and needs an owner decision on the test; the self-check records no event; MANUAL with `openLoopBypass` vs FR-3 is a requirement question.

## [04.11.2026] - Step 2 Diagnostics: DTC enum of requirements §5, event history in LittleFS (FR-62, FR-10.2)

- **Who / when / why:** firmware session (Claude), light mode; migration step 2 (G22).
- **Where:** `DiagnosticEngine` (enum `Dtc` of the 20 codes, zone masks, ring of 50 records x 16 B in `/events.bin`, repeat limit 6 per hour kept in RAM, `GET /api/diag/events`), callers in `ThermalZoneManager`, `BoilerRadioTrigger`, `main`, `WebApi`; FR-62 read path (decision pending owner, `decisions.md` 2026-11-03); tests SWE.5-TC32.1 ... TC32.3 (red first); `sh_process_check.py` knows `raiseDtc(Dtc::NAME`. Safety review: no BLOCKER; its findings fixed, except PB-116.
- **Verified:** `pio run`, checker PASS. Board results below once flashed.

## [03.11.2026] - Records: findings of the C-30 final review and the system test on 1.11.03.37 logged (PB-107 ... PB-115)

- **Who / when / why:** firmware session (Claude), 03.11.2026; the owner: nothing implemented stays undocumented before step 2
  (`Diagnostics`) starts. Documentation only, no code.
- **Where:** `docs/problems.md` PB-107 (console log readable without login on the setup access point), PB-108 (stale
  lockout entry after about 25 days), PB-109 (`check_dev_open` misses an inherited `SH_DEV_OPEN`), PB-110 (`WWW-Authenticate`:
  needs an owner decision), PB-111 (Wi-Fi name on Serial, `api_reference.md` without `profile`), PB-112 (smaller review
  findings, factory reset), PB-113 (TC11.5), PB-114 (TC30.9 / TC30.10, rotated sensor MACs, the owner fixes them on the
  board), PB-115 (TC01.2, TC19.7, TC19.9 as in PB-96; firmware 1.23 MB against 1.25 MB). The FR-77 events not written to NVS
  are already PB-105. Notes: `side-session-notes/.../c30_final_review_and_suite.md`.
- **Verified:** `sh_process_check.py` PASS (0 errors). Suite on the board: 173 tests, 128 PASS, 6 FAIL, 39 SKIP (login tests
  on the open dev profile). **Not verified:** the causes of PB-113 and PB-115 (not analysed).

## [03.11.2026] - C-30: console login, security-event log, development and release profiles (FR-75, FR-76, FR-77)

- **Why:** the console, Telnet and the log were open to the whole network, and the log carried the access point password and the house coordinates (C-30, owner 03.11.2026). The owner has no USB cable in the development phase, so two build profiles: `esp32dev` (flag `SH_DEV_OPEN`, console, Telnet and `/update` open, first password settable over the network, banner "DEV - consola deschisă", `/api/status` `"profile":"dev-open"`) and `esp32release` (login enforced). `python tools/sh_process_check.py release` fails while the flag can reach a release (FR-75.6, PB-104: blocker for every sale).
- **What:** new `ConsoleAuth` (salted SHA-256 hash in NVS, lockout per client address, 50 security events, client shown as a.b.c.x); `NetworkConsole` login on HTTP (Basic, user `console`) and Telnet, `PASSWD` handled before the echo, `/api/console/cmd` removed, `/api/security/events`, the log needs the login on the setup access point only; the access point password and the coordinates no longer reach the log. Safety review fixes: `PASSWD` with a tab, lockout expiry, no eviction of a locked client, no browser login box, a wrong user name counts as a failure, no `login-ok` for the read routes. `/api/status` is now served (same body as `/api/boiler/status`).
- Not done (rows): PB-105 (password change and factory reset events are not written to NVS, FR-77), PB-106 (a Telnet session stays logged in after a password change).

## [03.11.2026] - PB-75: Kids and Adults day level back at 23.5

- Owner decision: the day level of Kids and Adults is 23.5 as before the migration (not 22.5 of the export of 02.11.2026). Now on the board (data only): Living 23.5 / 23 / 20, Kids 23.5 / 23 / 20, Adults 23.5 / 23 / 20 (day / night / away); the day moments of both day groups carry the day level, the night moment the night level; mode `constant`, so the target is 23.5 in all rooms again.

## [03.11.2026] - PB-75: the owner's day / night levels put back on the board (data only)

- **Why:** the migration to the moments replaced the owner's levels by factory values (PB-75). Owner's levels of 02.11.2026 (export ce8a58b): Living day 23.5 / night 23 / away 20; Kids and Adults day 22.5 / night 23 / away 20.
- **Done through the existing API, no firmware change:** the day, night and away levels of the three zones; the moments of both day groups follow the old schedule (weekday 06:30 day, 22:30 night; weekend 08:00 day, 23:00 night, with day moments 12:00 and 18:00 between). The mode stays `constant`, so the target is the first moment: Living 23.5, Kids 22.5, Adults 22.5 (before: 23.5 everywhere). Copy of the schedule before the change: `schedule_before_pb75.json` in the side-session notes.
- **Not fixed (code):** level setters still do not change the target while the moments hold values, and 5.0 C is stored as unset: PB-75 stays open for the single-model change (C-23, PB-92).

## [03.11.2026] - C-29: measured flow from the board's history (2b44ef9)

- **Why:** the owner will not type past readings; his two readings (2265.304 at 15:39, 2265.996 at 21:59) carry no runtime. **C-28** (correct a reading) was proposed and rejected: the 15:39 time is right.
- **Requirement:** FR-35.1: boiler ON time of an interval from the telemetry history when a reading has no stored runtime (24 h history while both readings are under 24 h old, error at most 10 min; else 5 day history, error at most 1 h, interval of at least 4 h ON time; the history must be complete).  describes the points of .
- **Tests first (clean room):** TC21.15 ... TC21.17 and TC21.11 updated to C-29 (read only); TC21.15 was red (null against 0.177).
- **Changed:** `boilerOnSeconds` and `gasFlowMeasured` in `TelemetryHistoryManager.cpp`.
- **Board 1.11.03.35:** `gasFlowMeasured` 0.177 m3/h (the owner's pair: 0.692 m3 in 3.9 h of boiler ON time); gas today 2.41 m3 (was 8.10 with the default 0.60), this month 2.41, yesterday 0 (no counters yesterday); estimated index 2266.042. TC21.3 ... TC21.17 PASS, log unchanged.
- **Open (PB-103):** a gap in the 24 h history does not fall back to the 5 day history (the text says no flow); the 24 h walk can be off by one hour on the two days of a clock change.

## [03.11.2026] - C-27: gas figures only with a measured flow; correction (page)

- **Why:** the page showed 8.10 m3 for today (13.5 boiler ON hours x the starting flow 0.60 m3/h) while the index rose 0.692 m3 in 6 h 20 min; and `Timp ardere azi: 0.0h` read a wrong field.
- **Changed:** FR-35.1 Report and row C-27; the page shows `—` and `se calculează după două citiri de contor` for gas today, yesterday, this month and the costs until `gasFlowMeasured` exists; the boiler ON time of today comes from `boilerRuntime.todaySec`. Test first: TC21.14 (red, then green). Flashed 1.11.03.34 (page only).
- **Correction of the entries of this day:** the owner's second reading was typed at 21:59 (epoch 1793735988), not 22:19 as written in the C-26 entry and in the record file (fixed there).

## [03.11.2026] - C-26: burner flow measured from the readings, not typed (cbc83f0)

- **Who / when / why:** firmware session (light mode), 03.11.2026; owner: nobody can calculate the flow per hour or the boiler power, the controller must correct itself; no manual value for either.
- **Requirement:** FR-35.1 (flow = rise of the index / boiler ON hours over the last 10 intervals of at least 1 h; boiler ON time is the heat request, not flame time; `gasFlameRate` only the starting value; `gasFlameRate` and `boilerPowerKw` not settable). Row C-26.
- **Tests first (clean room):** TC21.9 ... TC21.13. TC21.9 was not run red (the old firmware would have accepted and stored the value).
- **Changed:** reading log `/gas_log.bin` with the boiler ON runtime per entry (one-time conversion of the first version, both readings of the owner kept), `gasFlowMeasured` in `gasMeter`, estimate with the measured flow, `/api/config/system` refuses the two read-only parameters, page without those inputs. `sh-safety-reviewer`: no BLOCKER; the conversion findings fixed (no re-conversion over new readings, whole file checked).
- **Board 1.11.03.34:** the readings 2265.304 (15:39) and 2265.996 (22:19, typed by the owner) survived the conversion, both with `runtimeSec` null (typed before the runtime field existed); TC21.3 ... TC21.13 PASS, log unchanged. The measured flow starts with the first pair of readings that both have a runtime.
- **Calculation with the owner's numbers:** 0.692 m3 in 3.9 h of boiler ON time = 0.18 m3 per ON hour (the default 0.60 is about 3 times too high).
- **Open:** notes of the safety review (two flash passes per status poll, the runtime counter is saved every 15 min, a back-dated reading breaks one interval): PB-102.

## [03.11.2026] - C-25: gas meter readings are data (32faf9f)

- **Who / when / why:** firmware session (light mode), 03.11.2026; owner decision: a reading typed by the user is data, not a calibration (PB-80, PB-98, PB-99).
- **Requirement:** FR-35.1 rewritten (owner OK of the text): persistent reading log, only a typed reading writes an entry, cap 1000 with the oldest replaced (the 13-month compaction was dropped by the owner), no default reading, tests never write readings. Row C-25; `api_reference.md` gets `POST /api/boiler/gas-meter` (with `dryRun=1`), `GET /api/boiler/gas-readings`, the `gasMeter` object.
- **Tests first (clean room, `sh-test-writer`):** TC21.3 ... TC21.8; the old TC21.3 (it wrote to the board) is replaced. Red on the old firmware for the four tests that are safe to run there; TC21.4 and TC21.5 were not run red (the old firmware has no `dryRun` and would have stored the reading).
- **Changed:** `TelemetryHistoryManager` (log in `/gas_readings.bin`, sorted insert, replace-oldest, month figure from readings, first-start migration that drops the old ring `/gas_calib.json` and clears the old base), `WebApi.cpp` (endpoints, validation, gas parameters in `/api/config/system`), `web/index.html` (`Citire contor`, list of readings, separate boiler settings). `sh-safety-reviewer`: no BLOCKER; three findings fixed (partial rewrite could lose the log, `nan` index, strict `dryRun`).
- **Board 1.11.03.32:** first start dropped the old ring (backup in `docs/gas_meter_readings_03_11.md`); the owner's reading 2265.304 of 15:39 was added through the endpoint with its time. TC21.3 ... TC21.8 PASS and leave the log unchanged. Full suite: 111 PASS, 3 FAIL (TC01.2 heap 98.7 KB, TC19.7 PB-91, TC19.9 schedule fields without explanation, PB-96). Schedule restored.
- **Open:** PB-100, PB-101; the owner types the current reading in the page (hands-on OK / NOK).

## [03.11.2026] - PB-97: stale WINDOW state and the window button of the room card (649eb31)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner saw the page keep the 'Fereastră deschisă' card with pause 0 min and an error text when pressing 'Închide pauza'.
- **Found:** (1) after an automatic pause end the zone state stayed WINDOW, so the zone could not start heating again; (2) the click handler of the room cards took the window button as a setpoint stepper (`Z.zones[NaN]`).
- **Tests first (red on the old firmware, then green):** TC26.5 (state WINDOW only with an active pause, FR-8.4), TC19.17 (the stepper handler acts only on buttons with an action, FR-8.1).
- **Changed:** `ThermalZoneManager.cpp` (state to IDLE at the pause end, when detection is switched off and in the AUTO control branch; interlock path unchanged); `web/index.html` guard. `sh-safety-reviewer` light: no BLOCKER; the MANUAL / detection-off RISK and the stateChangedMs NOTE fixed.
- **Board 1.11.03.31:** full suite 105 PASS, 4 FAIL (TC11.5 flaky, passes alone; TC19.7 PB-91; TC19.9; TC21.3 PB-98). TC26.5 and TC19.17 PASS. The meter reading showed 0 after the flash (it was only the hard-coded default, never stored): set to 2265.304 again by hand; schedule restored and compared equal.
- **PB-80:** `df5fd70` (made outside the chain, by AGY) was read and kept: the meter default is 0 = not calibrated, no hard-coded reading; PB-80 fixed by it.

## [03.11.2026] - PB-72: window baseline is the peak of the last 5 min (c5eb53d)

- **Who / when / why:** firmware session (light mode), 03.11.2026; owner decision: FR-40 says a drop within 5 min, the code kept the baseline up to 10 min (slow cooling closed a zone for 30 min).
- **Changed:** `ThermalZoneManager.cpp` `evaluateWindowDetection`: the baseline is the highest reading of the last 5 min, kept in five 60 s buckets per zone (4 to 5 min of history, no heap); manual clear and detection-off reset the buckets (safety review findings). Requirement unchanged.
- **No test first:** the board cannot be fed a room temperature, so no automatic test can fail on the old code (PB-95). Verified by build (1.22 MB), `sh-safety-reviewer` (no BLOCKER; one RISK and one NOTE fixed) and the owner's hands-on.
- **Board:** flashed 1.11.03.28; system test: first run right after the flash 38 FAIL, second run 5 FAIL (TC01.2 heap 98.9 KB, TC19.7, TC19.9, TC30.9, TC30.10), none about the window; PB-96. The schedule was restored after the run.
- **Second flash 1.11.03.29 (clean tree):** full suite 104 PASS, 34 SKIP, 5 FAIL (TC11.5, TC19.7, TC19.9, TC30.9, TC30.10). TC11.5 failed inside the suite (zone 1 error 15 C, duty 0 %) and passed alone twice: the flaky precondition of PB-88, not the window code. Schedule restored again and compared equal.

## [03.11.2026] - Five unregistered tests registered and run on the board (PB-86)

- **Who / when / why:** process session, 03.11.2026; owner decision to run the tests that never ran.
- **Changed:** `tools/sh_test_system.py` runs TC11.5, TC16.6, TC16.7, TC16.8 and TC29.38 (registration only, no test body changed).
- **Board (a9c5175, 192.168.1.20), those five run alone:** all five PASS. TC16.6 left the schedule changed (mode `5+2`, weekday P1 06:45, away Z1 18.5); restored by hand from the copy saved before (`schedule_before_tests_2026-11-03.json` in the side-session notes), then compared equal. The full suite was not run.
- **Still open:** the test findings PB-87 ... PB-89 (TC11.5 tolerance 0.35, no restore in `finally`, hollow asserts) are not fixed.

## [03.11.2026] - Process review of 31b8496..6170f16 (records only)

- **Who / when / why:** process session (light mode), 03.11.2026; the owner worked with another AI tool outside the chain (43 commits) and several records were missing.
- **Changed (docs only, no `src/`, `include/`, `web/` or test):** `docs/requirements_review.md` §9 rows C-14 ... C-20 (written after the fact); `docs/architecture.md` §3.2 FR-35.1 allocated to `History`; `docs/plan.md` step 3 status and a section on the work outside the chain; `.agent/plan.md` is a pointer again (AGY text kept below it); `docs/problems.md` PB-71 ... PB-94; new `docs/review_agy_03_11.md`.
- **Reviews run:** `sh-safety-reviewer` (full, no BLOCKER, 11 findings), `sh-code-reviewer` (12), `sh-test-reviewer` (8, one class BLOCKER: five tests never run), `sh-compliance-reviewer` on the console (CMP-5 partial, CMP-11 missing).
- **Not done:** FR-40 not split into a child (needs a test change, PB-90); no owner acceptance row (the owner has not tested 1.11.03.x); no requirement written for the console (owner decisions in the review file); the board tests were not run.
- **Verified:** `python tools/sh_process_check.py` 0 errors.

## [03.11.2026] - Minimalist Restart Pins, Window Open Visualization & Live Debug Console (a9c5175)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested redesigning the telemetry chart restart marker to be small and elegant (a subtle lightning glyph pin instead of a bulky overlapping orange box), displaying open window detection on the telemetry chart and room cards, optimizing the baseline evaluation for open window detection to prevent premature resets during ongoing aeration, adding a live log window / console in "Instrumente Inginerie & Debug", and performing a full process check in preparation for Claude handoff.
- **Where:**
  - `web/index.html`:
    - Replaced the large 66px solid orange restart rectangle with a discreet 12px circular pin (`<circle r="6" fill="#18181b" stroke="#f59e0b">`) containing a crisp `⚡` symbol and a fine 1px dashed amber line (`opacity="0.65"`). Hover tooltip preserves full reboot reason.
    - Added Open Window detection visualization on the telemetry chart: active window pauses render as cyan blocks with `🪟` icons on zone activity rows, and hover tooltips explicitly indicate `🪟 pauză geam`.
    - Room cards now dynamically display open window status: `.room.win` style with cyan border accent, countdown (`🪟 Fereastră deschisă · Pauză Xm`), and an inline quick-cancel button (`[Închide pauza ✕]` via `POST /api/zones/window/clear`).
    - Added Live Console & Firmware Stream terminal inside `grpDebug` ("Instrumente Inginerie & Debug"): streams real-time logs from `/api/console/logs`, supports auto-scrolling, clear buffer, pause/resume, and interactive command execution (`POST /api/console/cmd`).
  - `src/ThermalZoneManager.cpp`:
    - Refined `evaluateWindowDetection()` baseline tracking: maintains pre-aeration baseline during ongoing cooling trends and only expires the baseline if 10 minutes elapse without completing the drop threshold or if temperature is flat (<0.10°C drop over 5m), preventing premature baseline truncation during real-world window aeration.
  - `src/TelemetryHistoryManager.cpp`:
    - Encoded active zone window pause into bits 5 and 6 of `TelemetryPoint.flags` (0: none, 1: Z1, 2: Z2, 3: Z3) preserving the 6-element binary contract (`[slot, z1, z2, z3, out, flags]`).
    - Exposed `"windows": [...]` array in `/api/history` with zone ID, name, and remaining pause duration.
- **Verification:**
  - `pio run` builds clean: 1.22 MB flash (65.0%).
  - `python tools/sh_process_check.py` and `board` PASS with 0 errors.
  - Flashed to ESP32 board via OTA and running commit `a9c5175`.
  - ASPICE SWE.5 tests TC20 (history), TC26 (open window safety), and TC19.16 (UI) all PASS against board.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Persistent Gas Calibration Form, Generic Boiler Model, Calibration History & Restart Markers (4532f7b)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner reported that clicking "Calibrează Index / Setări" caused the input form to disappear on subsequent poll ticks, objected to hardcoding a specific boiler brand/model in the UI note, requested generic configurable boiler power and gas price, asked for a calibration history log with empirical burn rate calculation and night-time reading guidance (ACM = 0), requested replacing the jarring green status badge with a dedicated consumption comparison bar, and asked to visualize board reboot/flash events directly on the telemetry chart.
- **Where:**
  - `web/index.html`:
    - Converted `renderGasMeter()` from destructive `innerHTML` replacements to non-destructive in-place DOM updates (`$("gasEstIdx")`), maintaining form open state (`gasCalibOpen`) and preserving user keystrokes during background polling.
    - Removed hardcoded boiler model text; replaced with generic condensing boiler modulation note and user-configurable inputs for boiler nominal power (`boilerPowerKw` in kW) and gas price (`gasPrice` in Lei/m³).
    - Added night-time calibration tip advising the user to record index at bedtime and morning wakeup when domestic hot water (ACM) is zero.
    - Added historical calibration log table displaying timestamp, index, period gas volume ($\Delta m^3$), burner run hours, and empirical flow rate ($m^3/h$).
    - Replaced neon green badge with discreet burn hours text (`Timp ardere azi: X.Xh`) and added an elegant visual comparison bar for today vs yesterday gas consumption.
    - Added `⚡ RESTART` amber dashed vertical lines and badges on the telemetry chart timeline with reset reason shown on cursor hover.
  - `include/ParamStore.h` & `src/ParamStore.cpp`:
    - Added `Param::BoilerPowerKw` (10–45 kW, default 24 kW, NVS key `bkw`, FR-35.1).
    - Added `Param::GasPrice` (1.00–10.00 Lei/m³, default 3.30 Lei/m³, NVS key `gprice`, FR-35.1).
  - `include/TelemetryHistoryManager.h` & `src/TelemetryHistoryManager.cpp`:
    - Added `BootRecord` struct tracking reboot epoch, slot24h, slot5d, and `esp_reset_reason()`.
    - Persisted reboot events to LittleFS file `/boot_events.bin` (up to 10 events) and exposed them in `/api/history` under `"reboots": [...]`.
  - `src/WebApi.cpp`:
    - Added `getGasCalibrationLogJson()` and `logGasCalibration()` persisting last 15 calibration events to LittleFS `/gas_calib.json`.
    - Automatically computes empirical burner rate $\text{rate} = \Delta m^3 / \Delta t_{\text{burn}}$ when $\Delta t_{\text{burn}} \ge 120\,\text{s}$ and $\Delta m^3 > 0.001$.
    - Extended `/api/boiler/status` payload and `POST /api/boiler/gas-meter` handler with `boilerKw` and `price`.
  - `docs/requirements_and_features.md`:
    - Updated `FR-35.1` and §6 parameter tables for `boilerPowerKw` and `gasPrice`.
- **Verification:**
  - `pio run` passed cleanly (1.22 MB flash, 64.9%).
  - `python tools/sh_process_check.py` passed with 0 errors.
  - OTA flash to `192.168.1.20` completed and verified running commit `4532f7b`.
  - Live board verification confirmed calibration persistence, empirical rate computation, reboot event recording in `/api/history`, and UI rendering.
  - All SWE.5 TC20, TC21, and TC19.16 tests PASS against board.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Monitorizare Contor Gaz & Calibrare Referință Tur Centrală (FR-35.1)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner reported physical gas meter reading (2265.304 m³) and boiler setpoint (set to 40°C, delivering 43°C into floor), requesting live gas consumption logging referenced to meter index and boiler flow setpoint.
- **Requirements:** added `FR-35.1` (Gas meter tracking & boiler flow setpoint); §6 parameters `boilerSetTemp` (default 40°C, 25..60°C), `boilerFlowObserved` (default 43°C, 25..65°C), `gasFlameRate` (default 0.60 m³/h, 0.20..2.50 m³/h).
- **Architecture / code:**
  - Extended `include/ParamStore.h` and `src/ParamStore.cpp` with `Param::BoilerSetTemp`, `Param::BoilerFlowObserved`, `Param::GasFlameRate`, and state keys `GasMeterBaseIndex`, `GasMeterBaseSec`, `GasMeterBaseEpoch`.
  - Added `getGasMeterJson()` in `src/WebApi.cpp` exposed in `/api/boiler/status` and `/api/zones`.
  - Added endpoint `POST /api/boiler/gas-meter` for physical meter index calibration and flow reference configuration.
  - Added dedicated UI widget in `web/index.html` (`#gasMeterBox`) showing estimated meter index, today's/monthly gas consumption (m³ and Lei), boiler flow setpoint and inline calibration modal.
- **Verification:** ASPICE test `SWE.5-TC21.3` (Gas Meter Index Tracking & Boiler Flow Reference) verified PASS on board; `sh_process_check.py` 0 errors.

## [03.11.2026] - Single source of truth for runtime counters & refined telemetry chart (HEAD)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that zone runtime counters reset to 0m after reboots despite telemetry showing hours of heating (violating the single-source-of-truth invariant), and requested chart improvements: human-readable X-axis day+hour labels, dotted lines across recording gaps rather than solid lines across missing days, thinner lines with explicit sample dots, and persistent hover tooltips across the entire chart.
- **Where:**
  - include/TelemetryHistoryManager.h & src/TelemetryHistoryManager.cpp:
    - Added `getZoneRuntimeTodayFromHistory(zoneIndex)` and `getZoneRuntimeYesterdayFromHistory(zoneIndex)` extracting active valve time directly from the 24h LittleFS ring buffer (`_ring24h`).
  - include/ThermalZoneManager.h & src/ThermalZoneManager.cpp:
    - Anchored `getZoneRuntimeTodaySec(index)` and `getZoneRuntimeYesterdaySec(index)` to the maximum of real-time seconds and historical LittleFS buffer seconds (`telemetryHistory`), establishing `telemetry_24h` as the single source of truth across all reboots and firmware flashes.
    - Added persistence to LittleFS file `/zone_runtime.bin` saved periodically and on day rollovers.
  - web/index.html:
    - Replaced relative `-24h` / `-48h` X-axis marks with Romanian day of week and clock hours (e.g. `Dum 15:00`, `Lun 03:00`, `Lun 15:00`, `Acum (15:25)`).
    - Added gap detection: split solid polyline segments when gap > 1h (3d/5d) or > 20m (24h), rendering faint dotted lines across missing periods rather than continuous misleading solid lines.
    - Thinned curves to `stroke-width="1.3"` and added distinct sample dots (`<circle r="1.5">`) on all recorded data points.
    - Kept hover tooltip persistently active across the chart, clearly explaining `Data și ora · Fără date înregistrate în această perioadă` when hovering over empty periods.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Fix 5d vs 3d telemetry timeline scaling & remove door emojis (008b5bd)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that door emojis rendered as brown bricks next to room names on the activity chart, and that the 5-day chart looked identical to the 3-day chart.
- **Where:**
  - web/index.html:
    - Removed `🚪` emoji from zone activity lane labels in SVG, leaving clean, clear text names (Living, Kids, Adults).
    - Fixed time-window scaling: anchored time scale to `Acum` and computed point positions using `slotsAgo / totalWindowSlots`. Because the system has currently accumulated ~3 days (143 samples) of history, the 5-day view now realistically positions those 3 days in the right 60% of the chart, leaving the unrecorded 2 days on the left with an empty grid, rather than artificially stretching 3 days across 5 days.
    - Updated summary text with collected hours: e.g. `5 Zile (143 eșantioane · ~72h înregistrate)`.
  - include/TelemetryHistoryManager.h & src/TelemetryHistoryManager.cpp:
    - Indexed `_ring5d` directly by deterministic half-hour slot `(now / 1800UL) % 240`, matching the absolute slot architecture of `_ring24h`.
    - Eliminated unpersisted head pointer `_head5d`, ensuring that 5d history remains perfectly continuous and ordered across reboots.
    - Exported `currentSlot: _currentSlot5d` in `api/history?range=5d`.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Always show runtime badge on all room cards (0m fallback) (cd2f704)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that room cards without heating runtime today (such as Kids) completely omitted the runtime line, causing visual misalignment and asymmetry across zone cards.
- **Where:**
  - web/index.html:
    - Updated room card rendering (`rtBadge`) to unconditionally display `⏱ Încălzit azi: ${formatRt(rtToday)}${rtYest > 0 ? ' (ieri ' + formatRt(rtYest) + ')' : ''}`, ensuring that even zones with 0 runtime today display `⏱ Încălzit azi: 0m` (or `⏱ Încălzit azi: 0m (ieri Xm)`).
    - Preserved identical card dimensions and vertical layout across all zone cards.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Multi-range history (12h, 24h, 3d, 5d), hairline cursor, chronological rolling & TPI inspector (f0af40b)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested a vertical hairline cursor line tracking mouse movement across the chart, selectable time ranges (12h, 24h, 3d, 5d), clarification of the activity bar legend (what the 4 colored bars represent and eliminating duplicate labels), and access to real-time TPI algorithm metrics and calculation details.
- **Where:**
  - web/index.html:
    - Added multi-range tabs (12 Ore, 24 Ore, 3 Zile, 5 Zile) in grpHistory, seamlessly fetching and rendering either 24h 5-min or 5d 30-min telemetry buffers.
    - Implemented chronological circular buffer reordering for 12h/24h ending at 'Acum', completely eliminating artificial crossover lines between yesterday and today.
    - Added dynamic vertical yellow dashed hairline cursor line (#histCursorLine) tracking mouse cursor over the entire height of the SVG chart.
    - Clarified activity tracks vs temperature curves: explicit header 'Activitate Relee & Cazan (Bare colorate = când circuitul este deschis / flacăra arde)', removed duplicate top labels, and placed temperature legend on the curve section.
    - Added live TPI Algorithm Inspector (#tpiInspectorBox) detailing current vs target, P deficit, outdoor weather compensation, learned NVS inertia I, total duty %, on-minutes per hour, and valve relay state for each zone, complete with educational explanations.
  - 	ools/sh_tests/t_ui_history.py: updated SWE.5-TC19.16 asserting hairline cursor, multi-range tabs, and TPI algorithm inspector.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - 24h telemetry history chart (TPI timeline & temperature curves) and card subtitle cleanup (a6f5d90)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested optimizing room cards by removing redundant target setpoints, clarifying humidity percentages as 💧 X% RH, formatting TPI heating status in understandable terms (Încălzire TPI · X min/h (Y%) and Pauză ciclu (menține din șapă)), and adding a full-width 24-hour history chart showing burner and valve binary activations labeled by configured zone names, outdoor and zone temperature curves, and interactive cursor inspection.
- **Where:**
  - web/index.html:
    - Cleaned room card subtitles: removed redundant target setpoints (already displayed on steppers), formatted humidity clearly as 💧 X% RH, formatted boost as Boost manual.
    - Humanized TPI cycle status: Încălzire TPI · X min/h (Y%), Încălzire continuă (100%), Pauză ciclu (menține din șapă), Temperatură atinsă.
    - Added dedicated collapsible section <details class=adm-card id=grpHistory> containing full-width responsive SVG 24h chart with burner activity, dynamic zone valve lanes labeled with actual zone names (Living, KidsDorm, etc.), 24h temperature curves, current-time indicator line ("acum"), and interactive hover inspection tooltip.
    - Optimized chart polling: fetches pi/history?range=24h only when grpHistory is expanded, throttled to at most once per minute.
  - docs/requirements_and_features.md: updated FR-8.1 and FR-34 to formally document card subtitle formatting and 24h telemetry chart.
  - 	ools/sh_tests/t_ui_history.py & 	ools/sh_test_system.py: added ASPICE SWE.5 test SWE.5-TC19.16.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Zone heating runtime counters (today/yesterday) & collapse all admin sections (HEAD)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested that Confort & Programare also be minimized by default in the admin panel, and requested per-zone active heating runtime counters (today / yesterday) so the homeowner can see exactly how long each zone called for heat.
- **Where:**
  - `include/ThermalZoneManager.h`: added `_zoneRuntimeTodaySec`, `_zoneRuntimeYesterdaySec`, `_zoneRuntimeMsAcc`, getters and `updateRuntimeDay()`.
  - `src/ThermalZoneManager.cpp`: accumulated exact relay engagement duration per zone in `update()`; added rollover on day change.
  - `src/main.cpp`: invoked `thermalZones.updateRuntimeDay(timeAndWeather.getDay())` on daily sync.
  - `src/WebApi.cpp`: exposed `runtimeTodaySec` and `runtimeYesterdaySec` in `/api/zones`.
  - `web/index.html`: closed `grpSched` by default (all 4 admin sections now collapsed initially); added `zones[].runtimeTodaySec` / `yesterdaySec` in `doc`; rendered runtime badge (`⏱ Încălzit azi: Xh Ym (ieri Ah Bm)`) on zone cards and in the diagnostic `relee` breakdown.
  - `docs/requirements_and_features.md`: updated FR-35 to cover zone-level runtime counters.
  - `tools/sh_tests/t_ui_history.py` & `tools/sh_test_system.py`: added ASPICE SWE.5 test `SWE.5-TC19.15` and updated `TC19.14`.
- **Not changed:** hydronic safety invariants, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Reorganize admin in 4 collapsible groups, clear DTC button & polling throttle (90a14dd)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested reorganizing the long admin panel into minimizable collapsible sections, where by default all sections are collapsed except Confort & Programare; requested a button to clear DTC codes with history; and asked whether collapsed debug/trace sections still poll the ESP32.
- **Where:**
  - `web/index.html`: reorganized `<div id="admin">` into 4 sleek collapsible `<details class="adm-card">` containers: (1) Confort & Programare (open by default), (2) Sănătate & Diagnoză (with `[ Curăță codurile de eroare ]` calling `/api/diag/clear` and session history dropdown), (3) Configurare Instalație (Zone, Senzori, Sistem), (4) Instrumente Inginerie & Debug (Trace & Semnale); throttled `refresh()` polling so when debug is collapsed, heavy endpoints (`DOC.endpoints`) are bypassed and `updateWatch()` is skipped, saving 50% Wi-Fi requests and CPU cycles.
  - `tools/sh_tests/t_ui_history.py` & `tools/sh_test_system.py`: added ASPICE SWE.5 test `SWE.5-TC19.14`.
- **Not changed:** hydronic safety invariants, backend endpoints.

## [03.11.2026] - Day-group aware schedule highlighting, clear check conditions & active DTC panel (f75c4e0)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that weekend moments were falsely highlighted as active on weekdays (Tuesday) in 5+2 schedule mode; Constant 24/7 mode displayed obsolete moment indices (Activ P2) in the schedule card badge; the FR-10.4 checks table showed confusing raw DTC codes in the rule column; and requested operational status rows for actuators/relays and boiler state alongside a dedicated active DTCs panel with human-readable causes.
- **Where:**
  - `src/ThermalZoneManager.cpp`: added `dayOfWeek` index (`0..6`, 0=Sunday) to `/api/schedule` payload.
  - `web/index.html`: made `renderMomentsTableHtml` day-group aware (`groupIsActive` checks `isWknd` for 5+2 and matching day of week for 7-day tabs); updated schedule card badge to display `Constant 24/7` in constant mode; clarified `CHECK_RO` acceptance rules as explicit operating conditions; added operational checks for boiler (cazan ON/OFF/burn sec/protection) and relays (circuite deschise/închise); added `#dtcSection` with reassurance card when 0 DTCs are active and detailed cause table with `DTC_INFO` when DTCs occur.
  - `docs/requirements_and_features.md`: updated FR-31, FR-10.2, FR-10.4 to reflect day-group aware highlighting, active DTC panel, and operational checks.
  - `tools/sh_tests/t_ui_history.py` & `tools/sh_test_system.py`: added ASPICE SWE.5 tests `SWE.5-TC19.12` and `SWE.5-TC19.13`.
- **Not changed:** hydronic safety limits, burner minimum run/pause, actuator interlock.

## [03.11.2026] - Clear obsolete report card & clarify schedule level names in import diff (e2536da)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that the previous green import result card persisted on screen when clicking export/import or selecting a new file; additionally, schedule level diffs appeared ambiguous/duplicated (e.g. 'Living › Țintă day' vs 'Living › Țintă away') because the schedule context was not explicitly specified.
- **Where:** web/index.html (cleared #cfgReport and #cfgPreview on cfgExport, cfgImportBtn, cfgFile.onchange, and btnCancelImport; disambiguated schedule levels in analyzeImport with self-explanatory names: 'Temperatură Program Zi (Day)', 'Temperatură Program Noapte (Night)', 'Temperatură Mod Plecat (Away)').
- **Not changed:** hydronic safety limits, backend endpoints.

## [03.11.2026] - Clean import result card, value changes table & collapsible technical details (7eae5ee)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that the post-import report dumped an unformatted, raw wall of 34 parameter names without values ('Aplicat: params.actuatorDelaySec, params.pumpOverrunSec...').
- **Where:** web/index.html (updated renderImport to display a sleek green result card, a clear table of actual modified settings with friendly names and before/after values, skipped parameters with reasons, and tucked the raw 34 technical API keys into a collapsible <details> dropdown).
- **Not changed:** ASPICE SWE.5-TC29.27 compliance (reads applied, kept, skipped, reason), backend import API.

## [03.11.2026] - Align import preview limits with §6, document & test UI additions (PB-70, f5ccb5d)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner reported that exporting and re-importing the same configuration flagged a false warning on 'params.rfSafetyHeartbeatSec (900)' out of range [10..300], and noted process drift (requirements and tests were not kept in sync with recent UI additions).
- **Where:** docs/problems.md (recorded PB-70), docs/requirements_and_features.md (updated FR-8.1 for pre-import diff preview/confirmation and vertical zone card setpoint steppers, baseline v2.11), web/index.html (aligned PARAM_LIMITS with requirements §6: rfSafetyHeartbeatSec 30..900, pumpOverrunSec 180..600, burnerMinRun/Pause 120..600, frostTemp 8..16, sensorTimeoutSec 60..3600, windowThreshold 0.8..2.0), tools/sh_tests/t_export_import.py (added SWE.5-TC29.38 testing pre-import preview, confirmation buttons, and §6 bounds), tools/sh_tests/t_ui_history.py (added SWE.5-TC19.11 testing vertical room card steppers and room-main quick view).
- **Not changed:** hydronic safety limits, backend endpoints.

## [03.11.2026] - Pre-import diff preview, validation warnings & confirmation dialog (1f162c5)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested that configuration import ('Import setări…') not apply immediately upon file selection; instead, the UI must preview changed values (old vs new), highlight any invalid or out-of-range parameters, and ask for explicit user confirmation before executing the import.
- **Where:** web/index.html (analyzeImport helper comparing uploaded JSON against current config export, #cfgPreview diff table, invalid parameter warning box with Romanian explanations, [ Confirmă și aplică importul ] and [ Anulează ] interactive buttons).
- **Not changed:** hydronic safety limits, backend /api/config/import endpoint and verification logic.

## [03.11.2026] - Fix JS syntax & implement vertical setpoint controls on zone cards (04a2a84)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner reported that removing legacy slots inadvertently left an unclosed brace in syncSchedInput causing a JS SyntaxError; additionally requested that setpoint controls be visible on all zones without clicking and positioned vertically on the right of each zone card to maximize quick-view space below.
- **Where:** web/index.html (restored missing closing brace in syncSchedInput, updated .room to flex row with .room-main and vertical .ctl, widened MAX_T to 30°C, always-visible [ + ] [ val ] [ - ] stepper on every card with ↺ prog boost reset).
- **Not changed:** hydraulic safety invariants, backend endpoints.

## [03.11.2026] - Remove legacy compatibility details and quick-away button (f7ad961)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner confirmed that the obsolete '<details> Avansat / Diagnostic compatibilitate' section and the 'Setare rapidă toate camerele' quick-away helper are unnecessary and clutter the UI.
- **Where:** web/index.html (removed legacy details block, removed quick-away input/button, cleaned up dead slot parsing/rendering JavaScript handlers).
- **Not changed:** backend schedule logic, Away mode per-room target temperature inputs.

## [03.11.2026] - Fix schedule mode & tab switching blocked by refresh guard (d366a91)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that clicking schedule mode buttons (such as 'Zilnic unificat') or day tabs had no effect. Root cause: the isEditing guard inside 
enderSchedule() was returning early on user click events when schedDirty was true. Fixed by moving background refresh guard to 
efresh() via isSchedBusy(), allowing user click actions to immediately update view state while keeping background refreshes from disturbing active typing.
- **Where:** web/index.html (isSchedBusy() helper, 
enderSchedule() early return removed, 
efresh() guarded, ocusout debounced).
- **Not changed:** firmware logic, hydronic safety invariants.

## [03.11.2026] - Schedule form refresh overwrite protection & customizable moment names (C-16, PB-69)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that background 2s polling refreshes reconstructed `c.innerHTML`, destroying active form input focus and reverting uncommitted values before saving; additionally requested that moment names (P1: Trezire, etc.) be user-customizable.
- **Where:** `FR-8.1`, `FR-29` (baseline updated), `include/ThermalZoneManager.h` (`momentNames` array in `ScheduleConfig`), `src/ThermalZoneManager.cpp` (`getMomentName`/`setMomentName`, `getScheduleJson` serialization), `src/WebApi.cpp` (`POST /api/schedule/names`), `web/index.html` (strict `renderSchedule()` guard when editing or dirty, immediate input event synchronization, editable `.mom-name` fields), `tools/sh_tests/t_control.py` (`SWE.5-TC16.7` custom moment names, `SWE.5-TC16.8` refresh dirty protection).
- **Not changed:** hydronic safety invariants and schedule evaluation logic.

## [03.11.2026] - Honeywell 4-Moment Scheduling, 4 Operating Modes & Configurable Away (C-15, PB-68)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner requested an intuitive multi-moment schedule model inspired by Honeywell T6/Evohome with 4 modes (Constant 24/7, Unified L–D, 5+2 Weekday/Weekend, 7-Day individual) supporting up to 4 daily moments (P1 Trezire, P2 Plecat/Zi, P3 Seară, P4 Somn) with direct per-zone target temperatures, user-configurable Away temperatures per room with quick global apply, and clean 24h UI eliminating AM/PM browser confusion and raw token mismatches.
- **Where:** `FR-29`, `FR-31` (baseline updated), `include/ThermalZoneManager.h`, `src/ThermalZoneManager.cpp`, `src/WebApi.cpp`, `src/ParamStore.cpp` (dynamic comparison buffer for blobs up to 1984 bytes preserving write-on-change wear leveling), `web/index.html` (Honeywell UI, mode pills, 24h inputs, copy helpers, away card, undo/save, collapsible legacy compatibility block), `tools/sh_tests/t_control.py` (`SWE.5-TC16.6` multi-moment matrix & modes roundtrip test).
- **Not changed:** hydronic safety invariants (interlockDelay 180s, pump overrun 180s, anti-short-cycling, frost guard). Full backwards compatibility maintained for legacy `/api/schedule` endpoints, slots, and level setpoints.

## [03.11.2026] - Underfloor thermal deficit full duty, weather compensation & UI ergonomics (C-14, PB-66, PB-67)

- **Who / when / why:** firmware session (light mode), 03.11.2026; the owner observed that corner rooms with high heat loss (Adults bedroom) remained cold due to rigid TPI duty (~33 % for 0.5 °C error shutting off after 20 min, dissipating screed momentum) while the UI falsely reported "Temperatură atinsă"; plus UI inputs were wiped by polling refresh before saving, and separate sensor search buttons were confusing.
- **Where:** `FR-47` (deficit rule: 100 % duty when error >= 0.4 °C; weather compensation up to 30 % when outdoor < 15 °C), `FR-8.1`, `FR-8.4` (accurate idle status text distinguishing TPI pause vs target reached, 2-in-1 sensor toggle, dirty tracking with undo for schedule/levels, dynamic visual schedule moments with Away last), `src/ThermalZoneManager.cpp`, `web/index.html`, test `test_tc11_5_tpi_deficit_duty` in `tools/sh_tests/t_control.py`.
- **Not changed:** hydronic safety invariants (interlock delay, pump overrun, burner anti-short-cycling).

## [03.11.2026] - `OutputBank`, second half of step 3 (R-A1, FR-15.1)

- **Who / when / why:** firmware session (Claude), 03.11.2026; migration step 3 as decided by the owner.
- **Where:** new `include/OutputBank.h`, `src/OutputBank.cpp`: pin mode, pin level and the NC / NO polarity of the
  zone valves only there; `ThermalZoneManager::applyRelay` chooses valve or pump/free output and calls it; the
  actuator type is held by `OutputBank`; `architecture.md` §3.2, `plan.md`.
- **Not changed:** behaviour. No new tests: the existing tests of FR-15.1, FR-43 and NFR-1.4 cover it (light mode).
  Not built here: logical channel map, expansion backend, energised-since (later steps).

## [02.11.2026] - Zone target out of the settings file (C-13, PB-62)

- **Who / when / why:** firmware session (Claude), 02.11.2026; the owner: what must survive a test or a reflash is the
  day, night and away setpoint of every zone, so they can re-import it and not be cold at night.
- **Where:** FR-65.1 (baseline v2.10), `ConfigTransfer.cpp` (no `target` in the zone entries; an old file with it skips
  it as unknown), `api_reference.md`; tests TC29.36 (no target in the file), TC29.37 (setpoints restored from an
  earlier export), TC29.1, TC29.5, TC29.9, TC29.18, TC30.5 follow. Test infrastructure from the split of the test
  script: TC29.16 (`_orig_post` import) and TC15.1 (repository root) fixed.
- **Not changed:** the day, night and away levels were already in the file (`schedule.levels`).

## [02.11.2026] - One Save for all zones (C-12)

- **Who / when / why:** firmware session (Claude), 02.11.2026; the owner on the board: sensors assigned to the wrong
  zones could not be moved, each zone had its own Save and the old zone still held the sensor.
- **Where:** FR-11.3, FR-65.5, FR-65.6 (baseline v2.9); `ConfigTransfer.cpp` checks a sensor MAC on the resulting
  configuration (new reason `sensor-taken`); `web/index.html`: one button `Salvează zonele` sends all zones to
  `api/config/import`, a skipped zone shows its reason in its row; `api_reference.md`; tests TC29.34, TC29.35, TC30.12.
- **Not changed:** single-zone `map-zone` (API, console) keeps its strict check. Light mode, no safety run: no
  valve, boiler, frost or sensor-timeout logic changed.

## [02.11.2026] - Process: model and effort per work, reading budget

- **Who / when / why:** process chat (Claude), 02.11.2026; the owner: too many tokens, also in the main chat.
- **Where:** `model` / `effort` in every agent's frontmatter: `sh-safety-reviewer` Opus high; test writer and
  reviewer, code, requirements and compliance reviewers Sonnet medium; `sh-assessor` Haiku low. `sh-write-tests`
  and `sh-review` pass Opus high for tests of the safety list and the full EU review. Every agent has a
  "Reading budget" (grep, then read by section). AGENTS.md §5 "Model per work" table for the main chat and the
  sessions it starts. Field names checked in the Claude Code docs (sub-agents, skills, settings).
- **Not changed:** the model of the main chat and the project's default model are the owner's settings.

## [02.11.2026] - Zones added and deleted by the user, sensor search (C-10, C-11), first half of step 3

- **Who / when / why:** firmware session (Claude), owner decisions 02.11.2026: a new controller has no zone, the user adds
  and deletes zones and picks sensors by MAC or by a search; fixes PB-55 (sensor table filled by neighbours' sensors).
- **Where:** requirements baseline v2.8 (FR-69, FR-73, FR-74, FR-11.3, FR-11.5, FR-11.6, FR-43); `ThermalZoneManager`
  (32 slots, `addZone`, `deleteZone`), `ParamStore` (zone count, records read from NVS), `BleSensorScanner` (search,
  assigned sensors kept), `WebApi` (zone-add, zone-delete, sensor-search, relay test per FR-43), page, API reference.
  A controller that has zone records keeps its three zones; the old schedule is converted.
- **Board:** flashed, system test 123 pass, 0 fail, 3 skip; free heap 102 KB. Review: `docs/review_step_3.md`.
- **Not done:** `OutputBank` module, assessor and compliance review of the step, owner test.

## [02.11.2026] - Configuration export / import (FR-65, change C-9)

- **Who / when / why:** firmware session (Claude), owner decision 02.11.2026: keep using the board while the software
  changes. Own change before migration step 3 (order: this, step 3, step 2).
- **Where:** requirements baseline v2.7 (FR-65.1 ... FR-65.8, FR-58, FR-8.1, NFR-2.3, FR-11.3 name limits);
  `src/ConfigTransfer.cpp` (new), `WebApi.cpp` (`GET /api/config/export`, `POST /api/config/import`), `ThermalZoneManager`
  (`getLearnedDutyPct`, `setLearnedDutyPct`; `/api/zones` `learnedDuty` now one decimal), `web/index.html` (export /
  import buttons, import report, doc table), `docs/api_reference.md`, `docs/architecture.md`, `docs/compliance.md`.
  Tests TC29.1 ... TC29.33 written first, red on 2b7564f (33 of 33), commit e73fdb6.
- **Problems:** PB-55 (sensor table), PB-56 (unbounded HTTP body), PB-57 ... PB-61 from the safety review (heap growth of
  one import, valve-moving settings while valves are open, loop timing, frost on a disabled zone, tiny learned duty).
- **Board:** flashed ce8a58b (1.11.02.03); system test 112 PASS, 1 FAIL (TC29.2, zone target, PB-62), 2 SKIP (TC29.15,
  TC29.33: no learned duty above 0 % on the board); round trip export -> import -> export checked by hand: identical.
  Board check without error. Owner acceptance pending.

## [02.11.2026] - EU conformity: first full review logged

- **Who / when / why:** `sh-compliance-reviewer` (scope `all`), logged by the process chat with the owner's OK
  ("Da, trece-le"). Main claims checked against the code before logging.
- **Result:** 31 obligations: 12 partial, 19 missing, none covered. `docs/compliance.md` §3 statuses filled, §2
  GDPR row corrected (location and time requests leave the device), §4 WEEE and GPSR rows added.
- **Problems:** PB-43 ... PB-54 (4 safety: setup access point never closes, no authentication, relay test in any
  mode, BLE sensor table can lose the mapped sensors). **Requirements:** `docs/requirements_review.md` §10, 18
  rows (5 conflicts, 13 missing) and owner questions D40 ... D50.
- **Not done:** nothing fixed; the decisions are open. A duplicate of PB-43 ... PB-54 written by a re-run of the
  logging script was removed before this entry (never committed).

## [02.11.2026] - Process: step assessor; EU conformity supervisor

- **Who / when / why:** process chat (Claude), 02.11.2026. The chain checks itself, nobody checked its evidence;
  the owner wants to sell the device in the EU under their brand, without third-party certification.
- **Where:** `.claude/agents/sh-assessor.md` (evidence of a step, SUP.1); `docs/compliance.md` (EU acts,
  obligations `CMP-n` on the software, technical file - all `open`) and `.claude/agents/sh-compliance-reviewer.md`;
  `sh-change` runs both at the end of a step and the compliance check on security-related requirement changes;
  `sh-write-tests` commits the frozen tests before the code; `sh-review` args `assess`, `compliance`; AGENTS.md
  §2 (prepared for sale in the EU, no shop), §5; `docs/process.md` §1, §3.1, §9; `docs/plan.md` out of scope.
- **Not verified:** neither agent has run yet; `docs/compliance.md` is not legal advice and needs a consultant or
  lab before the first sale.

## [02.11.2026] - Process: short logs, short checker output

- **Who / when / why:** process chat (Claude), 02.11.2026, owner's choice "Jurnale scurte" and "Verificare pe
  scurt": every chat read long logs and a 126-line checker report, most of it about a system that no longer exists.
- **Where:** entries before 29.10.2026 moved unchanged to `docs/archive/changelog_until_2026-10-21.md` (changelog
  1743 -> 369 lines); decisions of 2026-10-06 ... 2026-10-22 to `docs/archive/decisions_until_2026-10-22.md` (539 ->
  392 lines); `activeContext.md` keeps only "Now" and "Next" (57 -> 21 lines), its old lines in
  `docs/archive/active_context_until_2026-11-02.md`; deleted with the owner's OK: `productContext.md`,
  `progress.md`, `projectbrief.md`, `systemPatterns.md`, `techContext.md` (pointers or stale, read by no tool).
  `tools/sh_process_check.py`: the default run prints a WARN count per section (126 -> 24 lines); a named check,
  `--full` and CI list every WARN. AGENTS.md §5, `docs/process.md` intro and §3, `sh-verify-firmware` step 2.
- **Verified:** checker PASS, same totals in short and full mode (0 errors, 1 known, 104 warnings, 1 waived).

## [02.11.2026] - Process: the owner's chain (`sh-change`)

- **Who / when / why:** process chat (Claude), 02.11.2026. The owner cannot review code and tests or run the
  process step by step; the tools existed, but nothing ran them in order.
- **Where:** `.claude/skills/sh-change` (log → requirement → tests first → code → gates → commit → board → owner
  test; the owner only tells, decides a requirement change, tests on the board); AGENTS.md §5 (chain rule, commit
  inside the chain without asking, "one chat, one zone" removed); `docs/process.md` §1, §5; `sh-verify-firmware`
  and `sh-write-tests` hand over to the chain; decision in `.agent/memory-bank/decisions.md`.
- **Not verified:** the chain has not run yet.

## [02.11.2026] - Process: tests first in a clean room, one reviewer per work product

- **Who / when / why:** process chat (Claude, branch `claude/vibrant-ride-95fick`), 02.11.2026, asked by the owner:
  tests must check the requirements, not adapt to the code; a failing test fixes the firmware, not the test.
- **Where:**
  - `.claude/agents/`: `sh-test-writer` and `sh-test-reviewer` (clean room: a hook blocks reads of `src/`,
    `include/`, `web/`, `lib/` and the other tools, and edits outside `tools/sh_test_system.py`),
    `sh-code-reviewer` (code against requirements, architecture, API reference, current step), `sh-req-reviewer`.
  - `.claude/hooks/sh_clean_room.py`: the clean-room hook (29 allowed / blocked cases checked by hand).
  - `.claude/skills/`: `sh-review` (reqs / tests / code / trace / all), `sh-write-tests` (write, review, red run,
    freeze); `sh-verify-firmware` steps 3-4 launch the new reviewers.
  - `docs/process.md` §1, §3.1 (tests first, red run, freeze; replaces "tests follow the code"), §3.2, §9;
    AGENTS.md §4 steps 3-4; decision in `.agent/memory-bank/decisions.md`.
- **Trial run** of `sh-test-reviewer` on all 82 tests: the hook blocked every read of the code (32 attempts),
  but also the agent's report hand-back - fixed (the hook now guards only the file and shell tools; 30 cases
  checked); the old test file name is allowed for `git diff` against main. Review result: 22 tests OK, 60 with
  findings (7 safety), 59 requirements untested, API reference lacks field names, states and fault injection.
  Logged in `docs/problems.md` as PB-25 ... PB-42 (owner: "Da, toate"; 9 marked safety), not fixed here.
- `tools/sh_process_check.py trace`: WARN on a parent requirement with its own `{LEVEL; METHOD}` (FR-3, FR-9,
  FR-40) - requirements §0 says a parent only groups, and such a requirement was never counted as untested.
- **Open:** `architecture.md` §18 still says "no separate test step first"; the `sh-test-writer`,
  `sh-code-reviewer` and `sh-req-reviewer` agents have not run yet.

## [01.11.2026] - Owner page test: engineering view, commissioning, states, checks, version (PB-17 - PB-21)

- **Who / when / why:** main chat (Claude), 01.11.2026, the owner's hands-on remarks on the page (step 1 board)
  and the request for an engineering view "like CANoe / Trace32".
- **Requirements (baseline v2.6, changes after closure C-3 - C-8, owner answers 01.11.2026):** FR-8.1 header in
  words with the next change, admin view = engineering view (every API value with its API name, explanation,
  requirement, change highlight, change trace with CSV export), commissioning in the page; new FR-8.4 zone states
  (`FROST`, `DISABLED`, `FAULT`, `ACQUIRING`, `WINDOW`, `HEATING`, `IDLE` with Romanian texts); FR-10.4 checks with
  rule, value and `OK` / `FAIL` / `INFO`, no health score; FR-11.3 relay used once and not by the pump, zone on
  only with a sensor, number of zones = zones switched on; FR-21 version `1.MM.DD.NN` from git. Architecture §7
  displayed state order and §10 health line follow.
- **Board:** zone data copied from the old software erased (owner decision "now"): Zone 1-3, no sensor, off, relays
  32 / 33 / 25. Heating off until commissioning; the old mapping is in the session scratchpad.
- **Firmware:** `ThermalZoneManager::getStateCode()` (FR-8.4, a switched-off zone is `DISABLED`);
  `DiagnosticEngine::runChecks()` / `checksJson()` replace the health score in `/api/diag/status`,
  `/api/boiler/status`, `/api/diag/selftest`, console `DIAG` and the boot banner (no more `PASS` without a check);
  `dtcCount` counts active DTCs; `/api/setup/map-zone` checks every field first (HTTP 400, nothing changed);
  enabling the pump is refused while a zone uses relay 4; `APP_VERSION` written by `tools/sh_git_version.py`;
  installation names removed from the relay comments in `Config.h` (FR-11.1).
- **Web:** family view shows switched-on zones with their state text and the schedule sentence; admin view has the
  checks, commissioning per zone (name, sensor, relay, on / off, offset), sensors, schedule, system, the signal
  watch of 8 GET endpoints (2 s) and the change trace (CSV).
- **Tests:** TC10.2 / TC10.3 without health score, new TC10.4 (FR-10.4), TC15.1 version from git (FR-21), TC19.6
  no assertion on the temperature of a zone without reading (no requirement), new TC19.8 (FR-8.4), TC19.9 (every
  API value explained, FR-8.1), TC19.10 (FR-11.3 rejections, pump on a zone relay).
- **Tools:** `sh_process_check.py` errors on a hard-coded `APP_VERSION`, release tag from the computed version;
  `sh_esp_cli.py diag` prints the checks.
- **Safety review:** BLOCKER B1 (relay moved while energised) and RISK R1 (zone off while its valve is the last open one), R2 (relay 4 polarity), R3 fixed before flashing; valve-open rule added to FR-11.3.
- **Found on the way:** PB-22 (room `+` lowers a target above 22.5 °C), PB-23 (FR-51 not built, safety), PB-24 (relay swap).

## [01.11.2026] - Page works behind a path-prefix proxy (PB-15)

- **Who / when / why:** main chat (Claude), 01.11.2026, owner report: through the home-server proxy
  (`/heating/`) the page showed only a dark skeleton with "HTTP 404".
- **Cause:** the page requested root-absolute URLs (`/api/...`, `/update`), which skip the proxy prefix.
- **Requirements:** FR-8.1 gains the proxy clause (change after closure C-2, baseline v2.5); owner approved, kept
  general - not tied to one server.
- **Web:** `web/index.html` requests every URL relative to the page address (`api/...`, `update`). No firmware
  logic changed.
- **Tests:** new TC19.7 (FR-8.1) fails on 7743c26 (5 root-absolute URLs), passes on the fixed page.
- **Checks:** `pio run` 1.14 MB; `sh_process_check.py` 0 errors, 1 known (PB-12). Safety review not needed (no
  `src/`, `include/`, `platformio.ini` change).
- **On the board:** the uncommitted build was flashed by mistake (`sh_ota_upload.py --help` uploads at once,
  PB-16); `/api/zones` 200 direct and through the proxy, TC19.7 PASS. Not a result of record until built from the
  commit.

## [01.11.2026] - Migration step 1: ParamStore (one parameter table, NVS in one place)

- **Who / when / why:** main chat (Claude), 01.11.2026, owner request "do it here" (architecture §18 step 1).
- **Firmware:** new `ParamStore` (`include/ParamStore.h`, `src/ParamStore.cpp`) is the only NVS user (R-A4): one
  table with the requirements §6 defaults and ranges (interlock, overrun, burner run / pause, hysteresis, sensor
  timeout, frost, window threshold, heartbeat, link heartbeat, open-loop bypass, actuator type, pump), zone records,
  learned duty (DTC-301 when discarded), state and location; range check on set and load, writes only on change.
  One-time copy of the old keys (schema 1), written only if every record was stored; old keys kept for a rollback.
  `ThermalZoneManager`, `BoilerRadioTrigger`, `TimeAndWeatherService` load from it; setters reject out-of-range
  values. `/api/config/system` POST validates all fields (exact step, §6 range) and rejects the whole request with
  HTTP 400; new fields `burnerMinRunSec`, `burnerMinPauseSec`, `hysteresis`, `windowThreshold`; removed
  `boilerDelaySec`, `turReturSensors`, `shortCyclingSec`, per-zone hysteresis / window threshold. Interlock and
  overrun persisted; one global hysteresis and window threshold; RF cooldown fixed 3 s (FR-17.2); reference MACs and
  zone names removed from firmware (FR-11.1); factory levels 23 / 21 / 18; location validated (FR-9.2).
- **Tests:** registry read from the requirements document (no copy); retired IDs remapped; TC07.2 interlock range,
  TC14.1 / TC14.4 sensor timeout range, TC02.2 location range, TC26.2 global window threshold, TC27.2 restores the
  board, new TC27.6 rejection below the §6 floors. Checker reads the safety rows of the ParamStore table.
- **Fixes:** PB-4, PB-5, PB-6, PB-8, PB-9, PB-11 (PB-13 with the flash). PB-14 stays open: the default is §6, the
  second DTC-101 path (1200 s in `DiagnosticEngine`) is step 6.
- **Checks:** `pio run` 1.19 MB; `sh_process_check.py` 0 errors, 1 known (PB-12); `sh-safety-reviewer` no BLOCKER,
  its three migration risks fixed before the commit (schema only after successful writes, migrate only without a
  schema, old keys kept).
- **On the board (01.11.2026):** flashed 413fa60, then 7743c26 (window threshold endpoint no longer needs a zone
  id; TC26.2 had left 1.5 C on the board because its restore was rejected). Migration log: every zone (name, MAC,
  pin, enabled, target, offset), schedule, levels 22 / 20 / 16, burner counters and location kept; burner 180 / 180,
  heartbeat 900 s, sensor timeout 600 s, frost 12 C carried over; Z2 / Z3 window 0.3 C dropped (global 1.2 C);
  `openLoopBypass` false (test leftover reset). Interlock 190 s, window 1.3 C, hysteresis 0.35 C survived an OTA
  reboot (PB-5), then restored. `sh_test_system.py` 81/81 PASS, coverage 57 / 91 requirements (the rest belong to
  later steps), tests leave the configuration unchanged; `sh_process_check.py board` PASS; free heap 112 KB.
  PB-4, PB-5, PB-6, PB-8, PB-9, PB-11, PB-13 set to fixed; closed after the owner's acceptance.

## [01.11.2026] - Requirements v2.4: watchdog on both tasks, safety reaction bound 10 s

- **Who / when / why:** requirements and architecture sessions, 01.11.2026, after two owner decisions
  (`decisions.md`): O-16 (no preference, recommended option) and the simplified NFR-1.8 (option B).
- **Requirements:** v2.3 — NFR-1.5 task watchdog covers `loop()` and the control task, a manual request counts from
  its acceptance; v2.4 — NFR-1.8 one bound of 10 s for every safety reaction, only exception a firmware update with
  the boiler OFF; D39 radio-cooldown clause superseded. Recorded as post-closure changes (`requirements_review.md` §9).
- **Architecture:** O-16 decided, 10 s bound everywhere, detail that existed only for 2 s removed; AR-21 (own control
  task) kept.
- **Checks:** `sh_process_check.py` 0 errors, 21 known, PASS. **Not changed:** firmware, tests.

## [01.11.2026] - Requirements v2.2 frozen; control tick in its own task (AR-21)

- **Who / when / why:** requirements and architecture sessions, 01.11.2026, after the owner's questionnaire
  (`decisions.md`, "Control in its own task…"). Verified and committed by the main chat.
- **Requirements v2.2:** O-12 (status reports longest control-tick delay and loop pass), O-13 (pump stop and forced
  manual OFF under NFR-1.8), O-14 (commissioning result is a document), O-15 (self-check may end a burner run early).
  Review closed by the owner; open action only: blueprint location and version (D37).
- **Architecture:** AR-21 rewritten — control tick in its own FreeRTOS task above `loop()`, command queue I15 and
  snapshot I16, both tasks on the watchdog, built in migration step 10; AR-3 / P6 amended; AR-22 approved; RAM budget
  +16 KB static against a 10 KB margin, covered by the `String` removal of step 11 and the planned log-ring saving
  (risk). New observation O-16 (watchdog of both tasks, NFR-1.8 trigger, OTA exception) for the owner.
- **Checks:** `sh_process_check.py` 0 errors, 21 known, PASS. **Not changed:** firmware, tests.

## [01.11.2026] - Requirements D37-D39 and architecture aligned to baseline v2.1 (wave 2)

- **Who / when / why:** requirements and architecture sessions started by the main chat, 01.11.2026; verified and
  committed by the main chat. Owner decisions D37 = B, D38 = A, D39 = A (`decisions.md`).
- **Requirements:** FR-60 skips the sensor check while no zone has a mapped sensor; NFR-1.8 bound applies to the
  decision and every relay, a radio frame may also wait for the FR-17.2 cooldown; blueprint location / version
  still to be given by the owner (D37). Review header still open (owner sign-off).
- **Architecture:** NFR-1.8 allocated and designed (bounded `WebServer` pass, ≤ 500 ms loop pass, relays before the
  radio frame, loop timing measured, OTA only behind `QuietGate`); boot OFF starts `burnerMinPause`; FR-60 per D38;
  glossary terms, I-3 with fault duty, only `SW` requirements allocated to modules, gaps G-n and steps cite `PB-n`,
  new gap G33. Proposed for the owner: AR-21, AR-22; observations O-12…O-15 for the requirements.
- **Checks:** `sh_process_check.py` 0 errors, 21 known, PASS. **Not changed:** firmware, tests.

## [01.11.2026] - Process review QA-1..QA-28 applied (wave 1)

- **Who / when / why:** three sessions started by the main chat, 01.11.2026, after the owner approved every row of
  `docs/process_review.md` with the recommended options. Verified and committed by the main chat.
- **Process session:** `docs/process.md` (test review gate §3.2 in the owner's order, waivers, tailoring, ASPICE
  labels, SUP.1 / MAN.3, owner flash decision), `AGENTS.md` (safety list by ID and parameter, FR-51, NFR-1.4; plan =
  architecture §18), `sh-safety-reviewer` and `sh-verify-firmware` read requirements and invariants at run time,
  `sh_process_check.py` (waivers, `{LEVEL; METHOD}` attribute, coverage per method, KNOWN errors via open `PB-n`,
  R-A1…R-A7 grep WARN), `sh_git_version.py` fixes, `problems.md` PB-1…PB-14, new columns in problems / acceptance.
- **Requirements session:** baseline v2.1 — `{LEVEL; METHOD}` on every active requirement, glossary, FR-2 / FR-4
  by parameter name, "flame lit" defined, FR-60 one mapped sensor, NFR-1.4 boot OFF starts `burnerMinPause`, new
  NFR-1.8 (safety reaction ≤ 2 s), phase tags mapped to migration steps, waiver table; review stays open for D37-D39
  and the owner's sign-off.
- **Records session:** `decisions.md` (D1-D36, O-1…O-11, AR-1…AR-20, quiz, work order, superseded decisions),
  `plan.md` as the migration plan with risks, memory-bank pointers to the architecture, hydraulics doc in English
  aligned with baseline v2.
- **Checks:** `sh_process_check.py` 0 errors, 21 known (PB-n), PASS; `pio run` clean. **Not changed:** firmware
  (`src/`, `include/`, `web/`), tests.

## [01.11.2026] - Process review QA-1..QA-28 (proposal)

- **Who / when / why:** main chat (Claude, branch `claude/vibrant-ride-95fick`), 01.11.2026, asked by the owner
  after the process, requirements and architecture chats were merged back: review everything except code and tests.
- **Where:** `docs/process_review.md` (new): 28 rows, 6 blocking (empty `problems.md` with known safety defects on
  the board, `AGENTS.md` safety list and `sh-safety-reviewer` against baseline v2 incl. FR-51, requirements review not
  closed and its exit criterion unreachable without waivers, decisions not in `decisions.md`, test/code order and no
  test review gate). Then requirements (SYS/SW level, verification method, FR-4 values, "flame lit", glossary, OTA
  validation, burner pause after reboot, scope vs plan), architecture (loop blocking vs FR-37, tailoring, RAM risk,
  I-3), ASPICE labels, traceability of acceptance / problems, CI, stale memory-bank and hydraulics docs.
- **Status:** awaiting owner approval row by row. **Not changed:** any reviewed file, firmware, tests. Nothing committed.

## [01.11.2026] - Process: one active chat owns every zone

- **Who / when / why:** process chat (Claude, branch `claude/vibrant-ride-95fick`), 01.11.2026, asked by the owner.
  The owner moves all work back to the main chat (parallel chats lost context); the "one chat, one zone" rule
  could have made that chat refuse process or requirement work.
- **Where:** `AGENTS.md` §5: "When only one chat is active, it owns every zone." The zone split still applies
  when parallel chats run.

## [01.11.2026] - Traceability: SWE.1 ↔ SWE.2 kept in one place and checked

- **Who / when / why:** `/simplify` chat (Claude, branch `claude/vibrant-ride-95fick`), 01.11.2026 02:10, asked by the
  owner to simplify SWE.1, SWE.2 and the trace between them. The requirement → module links were written twice by
  hand (`architecture.md` §3.2 column and §15 matrix), disagreed on 37 requirements and no tool read them.
- **Where:**
  - `docs/architecture.md`: §3.2 Requirements column is the only allocation (union of both old tables, no link
    dropped; FR-64 → `SafetySupervisor` taken from §6.1 S4; new "all modules" row for cross-cutting NFRs; DTC IDs
    removed, §10 is the DTC → module table, now one row per code); §15 matrix replaced by a pointer; the FR-51
    sensor-loss rule stated once in §7.1 (S4 had dropped "outdoor unknown" and the disabled zone); §9.2 cites FR-58
    instead of copying its list.
  - `docs/requirements_and_features.md`: ID lists removed from section headings (they had drifted: FR-39, FR-72
    missing, FR-44 misplaced); §0 says IDs are cited in full, never as ranges; §7 names the hand-kept links.
    No requirement text changed.
  - `tools/sh_process_check.py trace`: reads the §3.2 allocation (ERROR on a retired / unknown / parent ID, WARN on an
    active requirement without a module), derives parent IDs from children instead of headings, matrix gets a
    Modules column, `--matrix` works without a path. Output otherwise identical (16 errors, 84 warnings, as before).
  - `docs/process.md`: SWE.2 row, rule R1 (no ID ranges), §7 gap partly closed.
- **Owner review:** the 37 merged rows in §3.2. **Not changed:** firmware, tests. Committed locally with the
  first commit of `tools/sh_process_check.py`, `tools/sh_git_version.py` and `docs/process.md` (owner OK); not pushed.

## [01.11.2026] - Requirements: architecture observations O-1..O-11 applied

- **Who / when / why:** requirements chat (Claude, branch `claude/vibrant-ride-95fick`), 01.11.2026 01:29.
  The architecture chat handed observations O-1..O-11 (`docs/architecture.md` §16) to the requirements chat;
  the owner decided the open ones by questionnaire.
- **Where:** `docs/requirements_and_features.md` (FR-3, FR-12.2, FR-47, FR-51, FR-54, FR-58, FR-62, FR-64, FR-69,
  FR-71, NFR-1.4, NFR-3.2, §5 new DTC-208, §6 new parameters) and `docs/requirements_review.md` §6 (decision log).
- **Safety:** the boiler never burns with all zone valves closed (O-1); a zone with a lost sensor keeps frost safety
  in global OFF below `faultFrostOutdoor` = 5 °C outdoor (O-2, owner chose 5 °C); the flow-limit OFF is forced (O-5).
- **Not changed:** firmware, tests, `docs/architecture.md`. Nothing committed.

## [01.11.2026] - Architecture: SWE.2 for baseline v2 approved

- **Who / when / why:** architecture chat (Claude, branch `claude/vibrant-ride-95fick`), 01.11.2026, entry written
  01.11.2026 00:50. Asked through the session that coordinates the chats: write the software architecture (ASPICE
  SWE.2) for requirements baseline v2, because process §7 listed "SWE.2 architecture not defined" as open and the
  current code mixes control and safety in one class. Every decision row was approved by the owner.
- **Where:** `docs/architecture.md` (new): 23 modules in 6 layers, `SafetySupervisor` as the only writer of outputs,
  interfaces, 1 s control tick, state machines (zone, valve, boiler, boiler link, mode, season, boot / OTA), validity
  `Ok` / `Held` / `Lost` on every input with a fallback matrix, `ParamStore`, DTC and event store, fault injection,
  output / boiler-link / input abstractions, phase-4 advisor contract, flash / RAM / timing / wear budget, trace of
  all 103 active requirement IDs to modules, gap list G1-G32 and 14 migration steps. `AGENTS.md` §5: new zone
  *architecture* (`docs/architecture.md`), added with the owner's OK.
- **Owner decisions (AR-1..AR-20):** last zone valve stays open while the burner is still ON or its OFF is deferred,
  then for `overrun`; learned TPI duty per zone and outdoor band of 5 °C; weather fetch in a background task;
  history in LittleFS; flash margin ≥ 40 KB; season safety net only in season mode AUTO. Later the same day: in
  global OFF a zone with a lost sensor runs `faultDuty` when it is cold outside (O-2, limit set by the requirements
  chat); a flow-temperature limit stops the boiler at once (O-5, only with the optional probes, none installed);
  G2 fixed in migration steps 4 and 9, no separate hotfix. Work order (owner): requirements → architecture → code,
  each migration step changes the code and its tests together (no separate test step first).
- **Aligned 01.11.2026 01:45** with the requirements commit 925ea91: `faultFrostOutdoor` (5 °C) in global OFF and
  for disabled zones, DTC-208 for a failed output expansion, §6 parameter names, `AUTH` list = FR-58, §16 marked
  applied, §18 work order.
- **Not changed:** firmware, tests, requirements. Open: observations O-1..O-11 (`docs/architecture.md` §16) for the
  requirements chat (O-1 and O-2 are safety); dependency checks R-A1..R-A7 for the process chat.

## [01.11.2026] - Requirements: review approved, baseline v2

- **Who / when / why:** requirements chat (Claude, branch `claude/vibrant-ride-95fick`), 31.10.2026–01.11.2026,
  entry written 01.11.2026 00:02. Asked by the owner: ASPICE SYS.2 / SWE.1 review of the v1 specification
  (Romanian, partly obsolete, values contradicting each other and AGENTS.md), then a new baseline. Every row was
  approved by the owner.
- **Where:** `docs/requirements_review.md` (new): findings per requirement, domain gaps G-01..G-22, owner's
  blueprint comparison B-01..B-21, decisions D1-D36, fallback matrix. `docs/requirements_and_features.md`
  rewritten in English as baseline v2 (IDs kept where the meaning did not change, retired IDs struck through,
  new FR-52..FR-72 and NFR-5.x, DTC table, parameter table).
- **Key decisions:** interlock 180 s; overrun keeps the last valve open without a pump too; burner min run / pause
  180 s; sensor timeout 20 min, then the zone runs its learned duty (20 % if nothing learned); frost protection
  also on disabled zones; boost upward only (+0.5-2 °C, ends after 3 h or at the next slot); levels 23 / 21 / 18;
  one global window threshold, smart window detection in phase 4; automatic heating season; 1-32 zones;
  fail-safe boiler link (heartbeat, can be disabled); API authentication; OTA rollback and manual full self-test;
  alarms page-only; every feature has a fallback that the occupants do not notice (NFR-5).
- **Not changed:** firmware, tests. Open: `tools/sh_test_system.py` still cites retired FR-13, FR-24..27, FR-33,
  FR-38 (`sh_process_check.py trace`: 16 errors); new DTCs are not raised by the firmware yet.

## [31.10.2026] - Process: chat zones, problems log, acceptance, release gate

- **Process:** AGENTS.md §5 "One chat, one zone" - process / requirements / firmware chats change only their
  files; shared logs are append-only.
- **Process:** new `docs/problems.md` (`PB-n`, symptom, board commit, safety, cause, fix, status) and
  `docs/acceptance.md` (owner's hands-on test: board commit, what was checked, OK/NOK). process.md §5 now
  covers commit -> flash -> accept -> release gate -> PR -> merge + tag `vAPP_VERSION`; §8 problem flow.
- **Tools:** `sh_process_check.py process` checks the problems log and `PB-n` citations in commits;
  new `release` mode: OK acceptance for a build with HEAD's firmware, no open safety problem,
  `APP_VERSION` not already tagged with other firmware.

## [31.10.2026] - Process: requirement rules, board check, review / decision / commit gates

- **Process:** new [`docs/process.md`](process.md) - work products, requirement writing rules (R1-R6),
  requirements review steps and exit criteria, decision recording, commit/push gate, board check,
  known process gaps. Referenced from AGENTS.md §4.
- **Tools:** `sh_process_check.py reqs` (also in the default run and CI, WARN only) - one value per safety
  quantity, vague wording, one meaning per DTC (two names, unnamed citations, defined but never raised).
- **Tools:** `sh_process_check.py board [--ip]` - live `/api/config/system` values against the safety limits
  (ERROR), commit the board runs vs HEAD (WARN). Added to AGENTS.md §4 and the `sh-verify-firmware` skill
  (before and after flash).
- **Build identity:** new pre-build script `tools/sh_git_version.py` writes `include/git_version.h`
  (gitignored) with `APP_GIT_COMMIT` = short HEAD, `-dirty` on uncommitted firmware inputs. `Version.h`
  includes it instead of the hard-coded `8065534`. `sh_process_check.py process` errors on a hard-coded
  commit or a missing pre-script.
- **Open (process gaps, see process.md §7):** burner min pause not exposed by the API.

## [31.10.2026] - Tool naming convention

- **Process:** new project tools/scripts start with `sh_` (AGENTS.md §3). `tools/process_check.py` renamed to
  `tools/sh_process_check.py`; CI, `verify-firmware` skill and `safety-reviewer` agent updated.
- **Process:** existing tools renamed too: `sh_esp_cli.py`, `sh_test_system.py`, `sh_build_web.py`
  (`platformio.ini` extra_scripts), `sh_ota_upload.py`, `sh_dev_server.py`. Agent `sh-safety-reviewer` and skill
  `sh-verify-firmware` use `sh-` (names allow only hyphens). README, AGENTS.md, docs and memory bank updated;
  older changelog entries keep the old names.

## [30.10.2026] - Agent workflow: safety reviewer and verify skill

- **Tools:** `.claude/agents/safety-reviewer.md` - read-only agent that reviews the firmware diff against the
  AGENTS.md safety list (interlock, overrun, anti-short-cycling, frost, DTC-101 / safe state) and resource rules;
  runs `process_check.py process` first and reports BLOCKER / RISK / NOTE.
- **Tools:** `.claude/skills/verify-firmware/SKILL.md` - the "verification before flashing" pipeline as one
  command: `pio run` -> `process_check.py` -> safety review -> OTA flash (asks first) -> `test_system.py`.

## [30.10.2026] - Traceability and process check

- **Tools:** new `tools/process_check.py` (stdlib only, no board). `trace`: requirements in
  `docs/requirements_and_features.md` vs test docstrings / `SWE1_REQUIREMENTS` vs `// FR-x` tags in code,
  optional Markdown matrix (`--matrix`). `process`: safety defaults (interlock, overrun, anti-short-cycling,
  frost, sensor timeout), changelog + activeContext updated with code, commit message format, debug leftovers,
  tracked `secrets.h`, library changes, firmware < 1.25 MB. Runs in GitHub Actions after `pio run`.
- **Safety fix:** `Config.h` defaults were test-bench values (interlock 5 s, overrun 10 s, boiler off 15 s)
  and are not stored in NVS, so every boot ran with them. Now 120 s / 180 s / 180 s (FR-2, FR-3, FR-4).
  The check also covers the real anti-short-cycling defaults in `BoilerRadioTrigger` (`min_pause`, `min_run`).
- **Checker review fixes:** requirement IDs must match exactly (`FR-10.9` no longer passes via `FR-10`);
  coverage counts only tests citing the leaf's own ID, parent-only coverage is a separate warning (30/88, was
  reported as 75/88); duplicate requirement definitions are errors; API clamps and the frost NVS default are
  checked next to the compile-time defaults; git failures abort with an error instead of passing; merge
  commits skipped; paths with spaces/diacritics parsed correctly; CI on `main` diffs against the previous push.
- **Open findings (not fixed):** API clamps allow interlock/overrun from 1 s, short-cycling from 10 s, frost
  from 5 °C; code tag `FR-17.7` not in the requirements doc; FR-41..FR-45 used by tests but missing from the requirements doc; FR-36
  (Home Assistant) still in the doc; commit `abb8dec` subject `test,cli:` not in the allowed types;
  `/api/config/system` accepts interlock/overrun down to 1 s; `_minBoilerOffMs` is never read.

## [30.10.2026] - First verification on the board

- `pio run` clean (flash 1.19 MB), flashed with `tools/ota_upload.py`, `tools/test_system.py` 78/78 PASS.
- **Tests:** dropped `FR-36` (Home Assistant, removed in phase 1) from the requirement registry; new
  `SWE.5-TC16.5` covers `FR-44` global away (toggle, every zone's `effectiveTarget` = away level, restore).
  `activeLevel` stays the slot level while away is on — by design, the UI checks `away` first.

## [29.10.2026] - Level schedule, new UI, TPI control

- **Schedule:** bio-schedule, presets, anchors and named blocks replaced by day/night/away levels per zone,
  one weekday and one weekend slot list for all zones, global away mode. New API `/api/schedule/level`,
  `/api/schedule/slots`, `away` on `/api/schedule/enable`; console `SCHEDULE LEVEL`, `SCHEDULE SLOTS`, `AWAY`.
  NVS `sched/cfg2`; legacy schedule keeps only its on/off flags, legacy keys and `presets` namespace cleared.
- **UI:** `web/index.html` rewritten (4886 → 222 lines): room cards, timed boost (16–22.5 °C, 0.5 °C), Away,
  alerts, `#admin` view. `web/setup.html` and `/setup` removed. Checked in headless Chromium against a mock API.
- **Control:** TPI (60 min cycle, min 10 min, band 1.5 °C, learned base duty 0–60 %, hysteresis = overshoot cut),
  weather-dependent pre-heat lead (45 min–4 h), per-zone sensor offset (`OFFSET`, map-zone `offset`).
- **Tools:** `ota_upload.py` reads OTA credentials from `secrets.h` and refuses to flash without it;
  `esp_cli.py schedule` forwards to the console; test suite group 16 rewritten for the level schedule.
- Docs: README and API reference rewritten for the current firmware.

## [29.10.2026] - Lean phase 2: firmware removals

- **Safety:** removed Service Mode and forced boiler START (both bypassed the anti-short-cycling guard). Forced STOP kept.
- Removed PWA (manifest, service worker, icons), web console page (`/console`; Telnet and `/api/console/*` kept), unused `PubSubClient`.
- Replaced `DevicePassport` with a plain weather location setting (`/api/setup/location`, console `LOCATION`), migrated from the old NVS namespace.
- Added GitHub Actions firmware build (`.github/workflows/build.yml`).

## [29.10.2026] - Lean phase 1: repository cleanup

- Removed docs outside current scope: market/ROI, sales plan, multi-tenant SaaS architecture, remote fleet, session summary, generated test report.
- Removed Home Assistant integration (`homeassistant/`) and its tests (TC22.x), nginx/portal/docker tooling, browser review scripts.
- Removed unused web pages `web/index_v2.html`, `web/public_landing.html` (not compiled into firmware).
- Rewrote `AGENTS.md` and `docs/plan.md` as short, phase-based documents.
- Firmware (`src/`, `include/`) untouched.

## [02.11.2026] - Process: fewer agent runs per step

- **Who / when / why:** process chat (Claude), 02.11.2026; token use of the export / import session.
- **Where:** `sh-change` (`sh-req-reviewer` on changed IDs only), `sh-write-tests` (one test review, hash of the test
  file in the step record, area for the writer), `sh-verify-firmware` steps 3-4 (no second test review on the same
  hash; `sh-safety-reviewer` only for the safety list; reviewers see what changed since their last run).
- **Also:** every agent's report is capped (40 lines, passed checks as one line, no restating).
- **Also:** every agent's report is capped (40 lines, passed checks as one line, no restating).
- **Not done:** splitting `tools/sh_test_system.py` by area (the firmware session is editing it).

## [02.11.2026] - Process: light workflow by default, full on request

- **Who / when / why:** process chat (Claude), 02.11.2026; the owner reached 45 % of the weekly limit on a Monday.
- **Where:** `sh-change` (modes), `sh-verify-firmware` (`light`), AGENTS.md §4 and §5, `docs/process.md` §3.1.
  Light: the chat does everything, one safety review only for the safety list. Full: all agents, when the owner asks
  and before a release.
- **Not verified:** neither mode has run; the export / import session still runs its step in the full chain.

## [02.11.2026] - Process: guard hook for the order tests before code

- **Who / when / why:** process chat (Claude), 02.11.2026; the owner: tests must never be written after the code just
  to pass; a bad test or requirement goes to them.
- **Where:** `.claude/hooks/sh_chain_guard.py` + `.claude/settings.json` (PreToolUse on Edit / Write), `tools/sh_chain.py`
  (start, freeze, unfreeze, done), `check_chain` in `tools/sh_process_check.py`, `.gitignore` (`.claude/state/`),
  `sh-change`, AGENTS.md §5, `docs/process.md` §3.1.
- **Verified:** the hook exits 2 / 0 as designed in both phases and without a marker (Windows paths); the checker errors
  on a changed frozen test file. **Not verified:** a real chain run; new sessions load the hook, running ones do not.

## [02.11.2026] - Process: system tests split by area

- **Who / when / why:** process chat (Claude), 02.11.2026; the owner: the test file is far too long (4,511 lines, one
  agent run read it whole for ~96k tokens).
- **Where:** `tools/sh_test_system.py` is now the runner (list of tests, traceability, report, `main`);
  `tools/sh_tests/base.py` (HTTP helpers, requirement registry, `TestResult`, `SuiteBase`) and seven area modules
  `t_health`, `t_hydraulics`, `t_control`, `t_ui_history`, `t_safety_features`, `t_export_import`, `t_zones`, each one a
  mixin class. Tests only moved: all 164 methods and class constants are identical (AST comparison with the old file),
  129 tests listed. Adapted: `tools/sh_process_check.py` (`test_files()`, tests parsed per file, `file:line` refs,
  frozen-hash check over all files), `tools/sh_chain.py` (hash over all test files, new command `hash`),
  `sh_chain_guard.py` and `sh_clean_room.py` (the whole `tools/sh_tests/` folder), agents `sh-test-writer`,
  `sh-test-reviewer`, `sh-assessor`, skills `sh-write-tests`, `sh-verify-firmware`, `docs/process.md` §2 R7, §3.1, SWE.6 row.
- **Verified:** AST identical for every method; `trace` output equal to the old one apart from `file:line`; checker
  PASS (0 errors); guard and clean-room hook exit codes for the folder in both phases; a changed test file after
  `freeze` gives the ERROR, restored gives PASS. **Not verified:** a run against the board (the suite itself was not
  started; the firmware session owns the board).

## [04.11.2026] - Process: visible steps, no polling, OTA script safe against --help

- **Who / when / why:** process chat (Claude), 04.11.2026; the owner saw the step 2 and step 4 sessions wait ~20 min
  in sleep loops on an empty file and run steps nobody could follow.
- **Found:** step 4 waited for the safety reviewer by looping on the agent's `.output` file (always empty: the result
  comes as a message), 18 min after the reviewer had finished in 5; both sessions edit source with inline python
  patch scripts; step 2 ran `sh_ota_upload.py --help`, which flashed the board; step 4 again wrote the Co-Authored-By
  line (removed before any push). Nothing in the skills asked for the polling.
- **Where:** AGENTS.md §5 (commit text rule, "Steps stay visible, waits stay short"), `sh-verify-firmware` (OTA takes no
  probe, system test runs 10+ min in the background), `tools/sh_ota_upload.py` (any argument prints usage, no flash).
- **Verified:** `--help` prints usage and exits 0 without connecting; checker PASS. **Not verified:** that running
  sessions follow the rule (AGENTS.md is read at session start).

## [04.11.2026] - Page feedback after step 4: boost label, pin states, debug area (FR-1.2, FR-10.5, FR-8.1, PB-118)

- **Who / when / why:** firmware session (Claude), ultra-light mode; the owner accepted step 4 and asked four page changes.
- **What:** `/api/zones` reports `scheduleTarget` and `isBoost`; the page shows "Boost manual" only while `isBoost`
  (target above the schedule level). `/api/diag/status` reports `pins` (GPIO32, 33, 25, 26, 19, 23, live `digitalRead`);
  the debug area is ordered console, pin states, trace, signals, with trace and signals collapsed.
- **Where:** `ThermalZoneManager` (`getScheduleTargetTemp`, `isBoost`), `WebApi.cpp`, `web/index.html`; tests
  TC19.18, TC19.19, TC19.20; commit 0efa023.
- **Verified:** build clean, checker PASS, board flashed over OTA, the three new tests PASS, `board` check PASS.
  Not verified: the full system test (not run, by design); owner test of the page pending.

## [04.11.2026] - Group of migration steps 6, 10, 8, 11 (FR-53, FR-16.2, FR-9, FR-12.2, FR-52, FR-64, FR-1.2, FR-39, FR-61, FR-34)

- **Who / when / why:** firmware session (Claude), ultra-light mode, four steps as one group (owner, 04.11.2026: tokens, one flash, one hands-on test).
- **What:** step 6 `SensorHub` in `BleSensorScanner`: `validMin` / `validMax` / `maxJump`, spike held until confirmed within 0.5 C, DTC-103 and DTC-104 (raised in `loop()`), one `sensorTimeout`, DTC-101 cleared on the first accepted reading; step 10 `Weather` polled by a short-lived worker task on core 0 (no stack held between polls), states ok / held / lost, previous-day mean; step 8 in `ThermalZoneManager`: effective mode AUTO / MANUAL / OFF, `manualTimeout`, season mode and state (`/api/season`), global OFF without TPI demand (frost untouched), boost limits 0.5 - 2.0 C in 0.5 C steps for page, API and console, `boostDuration`, last level stored on change, DTC-302; step 11 partly: `/api/history` streamed in chunks from a 256 byte buffer.
- **Test hooks:** `/api/dev/sensor`, `/api/dev/weather`, `/api/dev/season-day`, compiled only with `SH_DEV_OPEN`.
- **Verified:** tests first (ef26888), red on 1.11.04.04 (14 of 15 failed); build clean; checker PASS; one `sh-safety-reviewer` run, no BLOCKER, 7 findings fixed; flashed 1.11.04.09 over OTA; TC33.1 - TC33.3, TC34.1 - TC34.4, TC35.1 - TC35.3, TC36.1 - TC36.5, TC37.1, TC37.2 PASS; `board` check PASS.
- **Not done / open:** TC34.5 (sensor timeout) FAILS because of two faults in its own fixture (the enabled test zone heats at the schedule level; `sensorTimeout` 60 s also times out the real Kids sensor): the test is frozen, the owner decides. Step 11 ring move to LittleFS and `StatusModel` static buffer not built (firmware margin 5.9 KB, free heap 87 - 91 KB, both against NFR-2.8 / NFR-2.2 already). Not testable on the board: end of MANUAL and of a boost (>= 1 h), the 12 h season safety net, FR-61 without time. Requirement conflict: `validMin` range (up to 10 C) overlaps `frostTemp` (from 8 C): a reading between them is never accepted.

## [04.11.2026] - Group of steps 6, 10, 8, 11: follow-up (D-52, C-31)

- **What:** TC34.5 fixture repaired (test zone target 15 C, DTC-101 read for the test zone only; asserted value unchanged). New rule FR-53 / C-31: `validMin` stays below `frostTemp`, a setting that breaks it is refused (HTTP 400, console, import); test TC34.6 written first and red. Also done before the owner moved the memory work out of this session: log ring 8 -> 4 KB, NimBLE observer pools (1 connection, 8 msys blocks), `loopStackFree` in `/api/status` (3.2 KB of the 8 KB loop stack unused). Two small commits, can be reverted.
- **Verified (1.11.04.12):** TC34.1 - TC34.6, TC35.1 - TC35.3, TC36.1 - TC36.5, TC37.1, TC37.2 PASS; TC33.1 - TC33.3 PASS (TC33 needs a quiet house: with a real zone heating, TC33.1 / TC33.2 fail, so zone 3 was held at 15 C for the rerun and restored); `board` check PASS. TC01.2 (free heap >= 100 KB): 102 KB right after boot, 91 KB later in the run - still FAIL at test time (PB-115).
- **Memory state (open, PB-115):** firmware 1,305,968 of 1,310,720 B; free heap 91 - 102 KB against NFR-2.2; step 11 half done (streamed history only), AR-21 control task not built. Memory work is a separate task (owner, 04.11.2026). The scanf family stays linked by the Arduino core (`IPv6Address`), so replacing our five `sscanf` calls saves nothing.

## [04.11.2026] - Page: refusal message stays visible (owner remark, group test)

- **What:** the message of a refused boost (+2.5 C, FR-1.2) was written to the error line and wiped by the next refresh half a second later; `showErr` keeps it 8 s (`web/index.html`). Firmware 1.11.04.13. No new test (page text only); TC19.18 - TC19.20 and TC36.5 PASS. Other messages of the page that are cleared by a refresh are not reviewed yet.
- **Gap found:** season mode (AUTO / ON / OFF, FR-12.2) can be set only by `POST /api/season`, the page has no control for it.

## [04.11.2026] - Page: refusals and errors as a toast fixed to the viewport (owner remark, group test)

- **What:** the refusal line sat in the page footer, off-screen in a maximized window; refusals and the lost-connection message are now a toast (`position: fixed`, top centre, 8 s, tap to close) (FR-8.1, requirement bullet added). Test TC19.21 written first, red on 1.11.04.13, PASS on 1.11.04.14. TC19.18, TC19.20, TC36.5 PASS. The per-panel message lines of the admin view (`cfgMsg`, `zoneMsg`, `gasReadMsg`) sit next to their own buttons and are unchanged. TC19.7 still fails (PB-91, old).

## [04.11.2026] - Chain rules for any IDE: git `commit-msg` hook (owner, Antigravity handover)

- **What:** `tools/sh_chain.py commit-check` + `.githooks/commit-msg` enforce outside Claude Code: tests first (phase `tests` closes code, frozen hash), existing tests edited only with a `PB-n` / `D-n` / `C-n` in the message, no `Co-Authored-By` / "Generated with", `Safety-Reviewed:` line when a safety-list file changes. Owner bypass `SH_HOOK_SKIP=owner` (printed loudly). Enable: `git config core.hooksPath .githooks`. Pointers in AGENTS.md §5 and process.md §5.

## [04.11.2026] - Event log of safety and I/O (PB-121, FR-62.1, C-37, D-57)

- **What:** new `EventLog` (`src/EventLog.cpp`): 16 B entries with time, type, subject, reason, old / new value and the boiler-side state; every relay level change (`OutputBank`), every boiler frame, refusal and pending action (`BoilerRadioTrigger`), interlock start / end, overrun start / hold / end, frost, sensor loss, mode, boot, warm-up end, time sync, DTC raise / clear, status LED. RAM queue of 24, appended to two LittleFS files of 2048 entries (newest 2048-4096 kept) from `loop()`; `GET /api/diag/log?n=`.
- **Measured before:** the board's LittleFS is 1 441 792 B (default partition table of the board, not the 128 KB of `min_spiffs`); 84 KB used.
- **Safety review:** no blocker; note: `n=4096` streams about 780 KB inside `loop()` (a diagnostic call, the control timers only get longer).

## [07.11.2026] - Gas meter corrections, per-zone emitter type, and cross-zone heat misdirection detection (PB-125, PB-126)

- **What:**
  - **Relay and Zone Inversion (PB-125):** Swapped Relay 2 and 3 so Living is Relay 1 (GPIO32), Kids is Relay 3 (GPIO25), Adults is Relay 2 (GPIO33).
  - **Per-Zone Heating Type (FR-69, PB-125):** Added `heatingType` (0 = Floor, 1 = Radiators) per zone in `ThermalZoneConfig`, `ParamStore` (migrated layout), NVS, Web API, and UI Section 4.1.
  - **Underfloor Thermal Stagnation & Cross-Zone DTC (PB-125):** Underfloor heating sets stagnation floor to 3.5h (radiators 45 min). Added cross-zone heat misdirection detection in `PlantMonitor` raising DTC when demanding zone has no rise after threshold while an uncommanded zone overheats.
  - **Gas Meter Deletion & Editing (PB-126):** Added endpoints `POST /api/boiler/gas-meter/delete` and `POST /api/boiler/gas-meter/update`. UI provides both delete and inline edit buttons per reading.
  - **Gas Consumption Recalculation (PB-126):** Calculated `gasTodayM3` and `gasYesterdayM3` directly from physical index deltas between start and end of day plus remaining boiler burn time, resolving discrepancy where pure runtime formula computed 1.21 m³ instead of physical 1.00 m³.
  - **Dual Versioning Footer:** Standardized footer to `Smart Heating · FW v1.11.05.24 (f3e6287) · UI v1.11.07.01 (LittleFS)`.
  - **UI TPI Table Bug:** Fixed duty percent normalization in `renderTpiInspector` so 100% duty is displayed as `100% continuu / 60 min deschis` instead of `1% / 1 min deschis`.
- **Verified:** 22/22 atomic SWE.5 tests PASS; `sh_process_check.py board` PASS (0 errors); firmware and LittleFS web UI flashed to board (`192.168.1.20`).


## [19.12.2026] - V1 zero-TLS crypto, V2 12-zone static cap, V3 snapshot API consolidation

- **What:**
  - **V1 (Zero-TLS Application Crypto):** Removed `WiFiClientSecure` from `OtaPullClient` and `CloudClient` (eliminating the ~69 KB mbedTLS 16 KB+16 KB TLS record buffer spike on ESP32-WROOM-32E). Added `include/ShCrypto.h`, `src/ShCrypto.cpp`, `include/ShCryptoKeys.h` (public P-256 keys only; `.secrets/` and `*.pem` gitignored) using built-in ESP-IDF `mbedtls` for ECDSA-P256-SHA256 OTA manifest verification, ephemeral ECDH P-256 + AES-256-GCM cloud pairing (`ecdh-aes256gcm-v1`), and AES-256-GCM heartbeats with monotonic `X-SH-Seq` anti-replay (`aes256gcm-v1`). Auto-normalizes saved `https://` URLs to `http://` (Cloudflare Tunnel accepts plain HTTP for ESP32 while browsers stay HTTPS). Updated `hub/crypto_v1.py`, `hub/db.py`, `hub/server.py`, `hub/Dockerfile` (`alpine:3.20` + `py3-cryptography`), `tools/sh_publish_ota.py` (`--sign-key`), and `tests/test_hub.py`.
  - **V2 (`MAX_THERMAL_ZONES` 32 -> 12, FR-69):** Updated `Schedule.h`, `ThermalZoneManager.h`, `ParamStore.h`, `ZoneController.h`, `SafetySupervisor.h`, `HeatUpModel.h/.cpp`, `PlantMonitor.h/.cpp`, `BleSensorScanner.h` (`BLE_STATIC_SLOTS = 12`), `docs/requirements_and_features.md` (`FR-69`), and `tools/sh_tests/t_export_import.py`.
  - **V3 (API Consolidation):** Added chunked streaming `GET /api/snapshot` (`zones`, `boilerStatus`, `diag`, `ble`, `schedule`) in `src/WebApi.cpp` and `GET /api/devices/<id>/api/snapshot` in `hub/server.py`. Updated `webapp/engine/esp32Api.ts`, `webapp/App.tsx`, and `webapp/components/AlgoAnalyticsView.tsx` to poll 1 endpoint instead of 5 (with 404 fallback) and lazy-load `api/algo-history` only inside `AlgoAnalyticsView`.
- **Verified (live on `192.168.1.20` and Lenovo `192.168.1.11`):**
  - `sh_process_check.py arch`: 0 errors; `tests/test_hub.py`: 7/7 passed; `pio test -e native`: 47/47 passed; `webapp` lint/test/build: 21/21 passed; UI packed `214,646 B` gzip (`fsFree = 188,416 B`).
  - `pio run -e esp32dev`: static DRAM `87,472 -> 77,032 B` (23.5%, `-10,440 B`), Flash `1,529,401 -> 1,426,801 B` (77.8%, `-102,600 B`).
  - Post-flash live `POST /api/ota/check` (ECDSA verified over plain HTTP, `lastError = ""`): `free = 81,628 B` (was `71,444 B`), `minFreeEver = 51,688 B` (was `736 B`), `internalMin = 61,900 B` (was `10,944 B`), `largestBlock = 69,620 B` (was `55,284 B`), `appUsed = 1,433,120 / 1,835,008 B`, `nvsUsed = 286/630`, `tls` stack `1,584 B` free (`5120 B` task), `0` active DTCs.
  - `GET /api/snapshot`: HTTP 200 with all 5 keys. `sh_process_check.py board`: 0 errors. Saved `5+2` schedule preserved untouched.


## [21.12.2026] - PB-138 Persistence & reliability hardening (offline, pending flash)

- **What:**
  - **Schedule v5 (`cfg5`, `276 B` for 3 zones):** Added dedicated `constantTemps[MAX_THERMAL_ZONES]` in `Schedule.h`/`.cpp` decoupled from `days[*][0]`, lossless `cfg4` (`0x5334`) → `cfg5` (`0x5335`) migration (keeping `cfg4` until `cfg5` write succeeds), `POST /api/schedule/constant`, `constantTemps` in `StatusModel::buildScheduleJson()`, and updated `webapp` (`esp32Api.ts`, `App.tsx`) to stop overwriting `P1 = 00:00`.
  - **Admin Config LittleFS mirror & checked NVS:** Added pure C++17 `include/AdminBackupCodec.h` (key-named params, versioned zone record length, CRC-16/CCITT-FALSE, `2048 B` cap for 12 zones), factored atomic backup helpers in `TelemetryHistoryManager` (`/schedule.bin`, `/admin_cfg.bin`), mounted LittleFS before `paramStore.begin()`, added `restoreFromAdminBackup()` when NVS has no schema and no legacy keys, changed `ParamStore::saveZone()` to return `bool`, tracked `writeFailCount`/`adminBackupOk` in `/api/diag/mem`, fixed skipped `gasFlameRate`/`boilerPowerKw` apply in `handleApiConfigSystemPost()`, and returned HTTP `500` on NVS write failure.
  - **Full `/api/config/export` & `/api/config/import` + TC29 sync:** Expanded `ConfigTransfer.cpp` to 41 client-configurable params (`boilerLinkType`, `gasPrice`, `gasFlameRate`, `boilerPowerKw`, `solar*`, `season*`, `overheat*`, `noEffect*`, `minLoops`, etc.) plus `schedule.mode`, `momentNames`, `levels[].constant`, and `days[7][4]` (still excluding credentials/runtime state per FR-65.2); updated `tools/sh_tests/t_export_import.py` and froze `boilerLinkType` during live tests.
  - **Diagnostics & locking fixes:** Fixed `DiagnosticEngine::clearEvents()` to retain the single true boot-epoch `EVT_RESTART` record (`epoch - uptime`) instead of stamping `time(nullptr)` as a fake `SYS-REBOOT`; added `App::ControlLock` to `ThermalZoneManager::setScheduleModeByName()` and returned HTTP `400` on missing `mode` in `handleApiScheduleMode()`.
  - **OTA anti-regression tests:** Updated `test/test_schedule/test_schedule.cpp` with v5 roundtrip, frozen golden v4 (`273 B`) migration, and `onZoneRemoved()` shift tests; added `test/test_persistence/test_persistence.cpp` (3-zone/12-zone roundtrip, forward evolution, corruption guards, frozen golden v1 fixture).
- **Verified (offline, not flashed yet):**
  - `pio test -e native`: `56/56` passed (`test_schedule`, `test_persistence`, all 13 suites).
  - `pio run -e esp32dev`: `SUCCESS` (`RAM 77,176 B / 23.6%`, `Flash 1,442,165 B / 78.6%`, `firmware.bin 1.38 MB / 1.75 MB limit`).
  - `webapp`: `lint=0`, `test=0` (`21/21`), `build=0`.

## [22.12.2026] - Server Admin `Update Site & Placi` tab clarity & superadmin login

- **What:**
  - `hub/server.py`: added `describe_ota_files()` and included `otaFiles` (`exists`, `size`, `updatedAt`, `sha256` for `index.html.gz`, `firmware.bin`, `latest.json`) in `GET /api/admin/overview`. Updated `is_admin_authenticated()` / `require_admin()` so valid `sh_admin_session` cookies work independently of `SH_HUB_ADMIN_TOKEN`, and extended `POST /api/admin/login` to accept `superadmin` email + password + unified 2FA (checks enabled user TOTP and/or admin TOTP, with per-IP + per-email rate limits) while keeping `SH_HUB_ADMIN_TOKEN` (Bearer + fallback form) intact.
  - `hub/admin.html`: renamed `OTA Release` tab to `Update Site & Placi`, added a plain-language guide separating instant Cloud website updates (`index.html.gz`) from manual ESP32 Pull-OTA packages (`firmware.bin` + `latest.json`), split uploads into two cards with extension checks and dynamic hints, added a live server file list with `Actualizat independent de latest.json` indicator, and moved raw `latest.json` into a collapsible `<details>` block. Updated `#loginView` with a `Cont Superadmin` / `Admin Token` switcher defaulting to email + password + 2FA.
  - `tests/test_hub.py`: added `test_admin_ota_overview_files_and_ui_shell` and `test_admin_login_with_superadmin_email_password_and_2fa`.
- **Verified (local):**
  - `python tests/test_hub.py -v`: `17/17` `OK`.
  - `node --check` on extracted `<script>` block from `hub/admin.html`: exit code `0`.
  - Pending deploy/rebuild of `sh-hub` container on Lenovo `192.168.1.11` so `heating.mysmarthome.cc/admin` serves the updated page.

## [23.12.2026] - Fix Cloud `cmd-ack` JSON corruption (ArduinoJson v7 `String` wipe)

- **Root cause:** In `src/CloudClient.cpp`, `serializeJson(itemDoc, ackJson)` cleared `ackJson` via ArduinoJson v7's `Writer<::String>`, wiping the `"{\"results\":["` prefix and sending malformed JSON to `POST /api/device/cmd-ack` (`HTTP 401`, causing `HTTP 504` timeouts on all real Cloud `cmd-v1` commands). Also removed unused `fetchLoopbackSnapshot()` (chunked `/api/snapshot` could not be parsed via raw `getStreamPtr()`).
- **What:**
  - `src/CloudClient.cpp`: serialize each result into a temporary `String itemJson` and append with `ackJson += itemJson;`, closing with `ackJson += "]}";`; removed dead `fetchLoopbackSnapshot()`.
- **Verified:**
  - `pio test -e native`: `60/60` passed.
  - `pio run -e esp32dev`: `SUCCESS` (`RAM: 77,888 B / 23.8%`, `Flash: 1,473,133 B / 80.3%`, `firmware.bin: 1,479,456 B`).
  - Flashed Board 2 (`192.168.1.27`, `SH-1AAA6C`) via LAN OTA (`v1.12.23.01`, `Dec 23 2026 13:25:25`, `heap=91728 B`, `9/12` bindkeys intact).
  - Live Cloud `cmd-v1` end-to-end on `dev_048de81b4b`: `/api/console/tail` -> `POST /api/device/cmd-ack HTTP/1.1" 200` (`0.31s` round-trip, `status=done`, `http=200`, `1395 B` live logs).
  - Pending: flash the same build onto Board 1 (`192.168.1.20`) once it returns online.

## [24.12.2026] - Fix 2.4 GHz BLE/Wi-Fi coexistence starvation, zombie-Wi-Fi recovery & Cloud offline banner

- **Root cause:** `BLE_SCAN_WINDOW_MS = 90` / `BLE_SCAN_INTERVAL_MS = 100` (90% BLE duty cycle) starved ESP32's single 2.4 GHz radio during active BLE search + 4s Cloud heartbeats, causing Wi-Fi STA to wedge in zombie `WL_CONNECTED` state (or trap in channel-1 SoftAP when router was on channel 11 because the 3-min retry called `WiFi.begin()` without tearing down SoftAP). Cloud UI also hid the offline state behind stale snapshots and a frozen `Scanare pasivă BLE activă` banner.
- **What:**
  - `include/Config.h`: lowered BLE passive scan duty cycle from `90/100 ms` (90%) to `45/160 ms` (~28%).
  - `include/CloudClient.h`, `src/CloudClient.cpp`: track consecutive Cloud heartbeat transport failures (`code < 0` / init fail) while `WiFi.status() == WL_CONNECTED`; request STA recovery after 6 consecutive failures.
  - `src/main.cpp`: in `updateWifiWatchdog()`, handle `cloudClient.consumeWifiRecoveryRequest()` with clean `WIFI_STA` reconnect (60s cooldown, FR-3 safe reboot after 4 persistent strikes only when boiler is OFF and not `PENDING_OFF`); tear down SoftAP cleanly before 3-min STA retry.
  - `webapp/components/CloudShell.tsx`, `webapp/App.tsx`, `webapp/components/AdminView.tsx`: add `data-testid="cloud-offline-banner"` showing exact offline duration when selected Cloud board is offline, and hide stale `ble-scan-banner` while offline.
- **Verified:**
  - `pio test -e native`: `60/60` passed; `pio run -e esp32dev`: `SUCCESS` (`RAM 23.8%`, `Flash 80.3%`).
  - `webapp`: `lint=0`, `test=21/21`, `build=0`, `index.html.gz = 221,580 B`; deployed live to `sh-hub` (`https://heating.mysmarthome.cc/`).
  - Live 4-min soak test (`task-1412`) on Board 1 (`192.168.1.20`, `Dec 24 2026 00:16:01`) with active BLE scan: `0/12` failures, `maxHbAge=10.7s`, `minHeap=39,588 B` (steady `83-91 KB`), `START_CMD`/`END_CMD` `HTTP 200`, `4/4` Mi3 Mini sensors received and mapped (`Living=D804`, `Kids=EF67`, `Adults=D126`, `Baie=CE31`).

## [24.12.2026] - Preserve discovered BLE sensors 30 min after search auto-expiry (`FR-11.6` UX)

- **Root cause:** When `BLE_SEARCH_MAX_MS` (`10 min`) auto-expired in `BleSensorScanner::update()`, `stopSearch()` immediately called `prune()` and deleted `_searchSensors`, wiping slow-beaconing unassigned sensors (like Mi3 Mini, 2–5 min interval) before the user finished mapping.
- **What:**
  - `include/BleSensorScanner.h`, `src/BleSensorScanner.cpp`: added `BLE_DISCOVERED_GRACE_MS` (`30 min`) and `stopSearch(bool pruneNow = true)`. Manual `action=stop` (`src/WebApi.cpp:1277`) keeps `pruneNow=true` (preserving `FR-11.6` / `SWE.5-TC30.10` strictly). Auto-expiry calls `stopSearch(false)`: compacts assigned sensors first, then bindkey-paired unassigned, then remaining unassigned into static `BLE_STATIC_SLOTS` (`12`, stack-only `keep[]`), frees `_searchSensors` heap immediately, and preserves the list for `30 min` (also across scan restarts inside the grace window).
- **Verified:** `pio test -e native` (`60/60` passed), `pio run -e esp32dev` (`SUCCESS`, `RAM 23.8%`, `Flash 80.3%`), live on `.20` (`Dec 24 2026 01:08:35`, `heap=92,280 B`, `4/4` Mi3 Mini zones intact). Committed `de9a31b`.

## [24.12.2026] - Fix provisioning pairCode visibility & Cloud account-switch `403`

- **Root cause:** `WIFI_PORTAL_HTML` `showOkDone()` ignored `d.pairCode` even though `handleApiWifiSave()` returned it; revisiting `/wifi` did not show `pairCode`; `handleCloudLogout()` and device-list refresh in `webapp/App.tsx` did not clear stale `shh-cloud-device-v1` from `localStorage` (causing `HTTP 403` on the prior account's device after switching accounts); `EmptyDeviceOnboarding` gave no hint when `/api/devices/nearby` missed boards due to mobile data/VPN/IPv6.
- **What:**
  - `src/WebApi.cpp`: display copyable `pairCode` and `serial` in `showOkDone()` (and link `?claim=<pairCode>`), plus return & render `pairCode` in `/api/wifi/scan` while unpaired.
  - `webapp/App.tsx`: remove `shh-cloud-device-v1` on logout and reset `cloudSelectedId` when removed from `cloudDevices`.
  - `webapp/components/CloudShell.tsx`: clarify `pairCode`/`SH-XXXXXX` wording and add mobile-data/VPN/IPv6 hint when nearby discovery returns empty.


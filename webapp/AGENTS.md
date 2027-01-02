# AGENTS.md (Frontend / `webapp/`)

> Collaboration contract for frontend development in Google AI Studio (Gemini Neon) on `smart-home-heating`.

## 1. Ownership & Scope

- **Frontend (`webapp/`):** Owned by Google AI Studio (Gemini Neon) for UI/UX, responsive layouts (mobile `< 640px`, tablet `640–1024px`, desktop `>= 1024px`), visual polish, and Tailwind/React components.
- **Firmware & Hardware (`src/`, `include/`, `test/`, `tools/`):** Owned by the ESP32/Antigravity workflow. Do **not** modify C++ firmware, PlatformIO config, or `tools/` from frontend-only sessions.

## 2. Hard Technical Constraints (ESP32 LittleFS)

1. **Bundle size limit & dual build (`PB-143`):** `vite-plugin-singlefile` compiles `webapp/` into two bundles:
   - `esp32-lite` (`.pio/build/index.html.gz`, served by ESP32 LittleFS `spiffs` `0x70000` = 448 KB): build gate **`<= 225 280 B`**, hard ESP32 upload cap **`286 720 B` (`280 KB`)**, keeping runtime margin for history/logs/metadata (with single-copy OTA UI fallback already handled in `src/OtaPullClient.cpp:541`).
   - `cloud-full` (`.pio/build/cloud-index.html.gz`, served on `https://heating.mysmarthome.cc/` — never `g.mysmarthome.cc`): no `280 KB` cap.
   - **Shared exports (`liveEngineStub.ts`):** `vite.config.ts` aliases `engine/heatingEngine` to `webapp/engine/liveEngineStub.ts` for `cloud` and `esp32` builds (`!simEnabled`). Every constant, type, or pure helper imported by UI components (`MAX_UI_ZONES`, `PARAM_SPECS`, etc.) **must** live in a shared submodule re-exported by `liveEngineStub.ts` (`paramsSpec.ts`, `tpiMath.ts`, `scheduleLogic.ts`, `configTransfer.ts`, `liveSeed.ts`) — never defined solely in `heatingEngine.ts`.
   Do **not** install heavy charting or UI libraries (`recharts`, `chart.js`, `mui`, etc.). Keep Tailwind v4 + `lucide-react` + lightweight inline SVGs.
2. **Live ESP32 API parity (`webapp/engine/esp32Api.ts` & `webapp/engine/types.ts`):**
   - Preserve all live REST mappings (`/api/zones`, `/api/boiler/status`, `/api/boiler/gas-readings`, `/api/diag/status`, `/api/diag/events`, `/api/ble/sensors`, `/api/schedule`, `/api/history`, `/api/algo-history`, `/api/config/system`).
   - Preserve `writeEpochRef` and `pendingTargetsRef` in `webapp/App.tsx` (prevents 5-second poll flicker when tapping `±0.1°C`).
   - Keep `±0.1°C` setpoint step precision (`FR-1.2`).
3. **Language & UX:**
   - All user-facing UI strings must be in **Romanian with diacritics** (`Țintă`, `Centrală termică`, `Încălzire`, `Fără alarme`).
   - Avoid text duplication inside cards and test every layout at `390×844` (mobile), `768×1024` (tablet), and `1440×900` (desktop) with zero horizontal overflow (`scrollWidth <= clientWidth`) and zero overlapping text.
   - Keep safety/sensor-loss fallbacks intact (e.g., `--.-°` when `!zone.sensorOnline`).
4. **FR-42 parameter step parity:** Every numeric Settings input must declare `min`/`max`/`step` and snap **in-range** values to `spec.step` on save (never rounding out-of-range values into range per FR-42), preventing off-step HTTP 400 errors (e.g. `0.81` on a `0.1` step).
5. **Cloud/LAN diagnostic parity:** Never leave a "doar pe LAN" dead placeholder when existing Cloud snapshots (`boilerStatus`, `otaStatus`) already carry live metrics (`freeHeap`, `loopStackFree`, `controlStackFree`, `fwSize`, `uiSize`) — render a live minimal Cloud view with zero extra HTTP requests.
6. **Settings search & User Guide sync:** Keep the Settings search index (auto-indexed from `PARAM_SPECS` + Romanian synonyms; use `type="text"` to avoid browser duplicate `×`) and `UserGuideModal.tsx` / `hub/guide.html` synchronized in the same pass whenever UI controls or settings change.
7. **Mobile top-bar hygiene (`390px`):** Never cram multiple icon-only buttons into `CloudTopBar` or `Header` — group secondary Cloud actions into a single labeled `Meniu` dropdown so the device selector stays readable, never duplicate icons (`?`) across stacked bars, and keep primary mode pills (`Acasă`/`Plecat`) with visible text labels.
8. **Cloud optimistic locks & zero button flicker:** Every Cloud mutation that toggles UI state (`api/zones/toggle`, `api/ota/pull` pre-check) must register a pending lock in `applyPendingLocks` (or transition state synchronously in the same render) so immediate polls never snap buttons back to stale pre-click states before the board confirms.
9. **Visual/status parity & zero leftovers:** `ZoneCard` and `BoilerHeroCard` must share the exact same active-heating (`valveOpen && duty > 0`) and waiting (`delta > 0.05 && !windowOpen`) predicates — never draw partial TPI arcs on `Temperatură atinsă`, never show active boiler transitions when all valves are closed, use a dedicated `PowerOff` icon for disabled zones and a full `100%` alert ring for offline sensors. Remove legacy/redundant switches (`Program activ`, duplicate `Fereastră`, default `Automat` label) and hide mode-irrelevant controls (`Pre-încălzire` in `Constant 24/7`).
10. **Unified animated toast card & timer hygiene:** Keep sync/status/error feedback in one animated bottom card (`sh-toast-card`) with semantic icon, multi-line wrap, and dismiss `×` (never stacked narrow pills). Never include a state variable in a `useEffect` dependency array that clears its own auto-hide timer (track transitions via ref).
11. **Async persistence & mobile modal viewport hygiene:** Never clear `localStorage`/`sessionStorage` inside a `useEffect` while the backing async status (`otaStatus`, etc.) is still `null` — wait for the first fetch before pruning. Render tall/full-screen dialogs via `createPortal(..., document.body)` using `items-center`, `max-h-full`, and `env(safe-area-inset-top/bottom)` (never `max-h-[88vh]` + `items-end`, which clips above the visible screen when mobile Chrome toolbars are open).
12. **Distinct API booleans, abort resync & honest labels:** Never merge two distinct API flags with `??` (e.g., `windowPauseActive ?? windowDetected` stops at `false` and hides alert-only states — keep both fields explicit). Every async action button (`Oprește`, etc.) must show a disabled loading state and, on `409`/`504`, re-fetch authoritative board status and clear stale optimistic UI instead of staying stuck. Never use imperative command verbs (`Pornește centrala`) for transitional status states (use `Pregătire pornire`).
13. **`<AutoScrollText>` instead of `truncate` (`...`):** Use `<AutoScrollText>` (`webapp/components/controls.tsx`) on single-line labels that may overflow narrow mobile widths (ping-pong marquee activates only when `scrollWidth > clientWidth + 2`; pauses on hover; falls back to ellipsis under `prefers-reduced-motion: reduce`). Wrap only the text node itself — never flex containers that hold icons or badges.
14. **Calm dashboard hierarchy (`PB-157` — zero rule-based `Feedback inteligent` cards):** Do not add a red top warning banner or heuristic/snapshot suggestion cards (`systemInsights.ts` / `SmartFeedbackIsland` were removed as noisy/redundant). Keep the main dashboard layout as `WeatherIsland` (`order-1`), `BoilerIsland` (`order-2`), zones (`order-4`), `GasIsland` (`order-5`), and `RightColumn` (`order-6`: `Comparație & istoric` defaulting to `5d` without hardcoded `"5 zile"` in the card title + `Stare sistem` with calm `dtcGuides.ts` cards, firmware `zoneMask` decoding, recent events, and on-demand `Analiză AI săptămânală` inside `#sh-system-state`). Debounced BLE/Wi-Fi RSSI and `DTC-202` belong solely to `Stare sistem`; future multi-day mathematical auto-diagnostics (`°C/h` drift, `m³/HDD`, cycle fragmentation, overshoot) belong server-side on `sh-hub`, not as browser `if` rules.
15. **Slim `ZoneCard`, unambiguous timers, `%` charts & honest data (`PB-141`, `PB-145`, `PB-154..PB-156`):**
    - Collapsed `ZoneCard` stays on 2 rows (`statusText` under room name, compact `Droplets` + `x%` instead of `RH x%` under temperature; `Activ azi:` in expanded body — never `Valvă`/`Vană` on zones). Check `isAtTarget` **before** `noEffectActive` (`DTC-202`) for uniform green (`--ok`).
    - Keep `BoilerIsland` and `ZoneCard` timers unambiguous: elapsed (`de X min`, `< 60s`: `pornită acum`) vs ETA (`țintă în ~X`), `Menținere X% · ciclu ~X min` when at target in TPI pulse, relative pause countdowns (`repornește în ~X min` — never phone-clock `la HH:MM`), `Post-circulare` in `MM:SS`, and uniform `vane` vocabulary.
    - On 24h charts: plot partial-hour height via `effectiveChartDuty()` (no right-edge cliff), display percentage readout bars (`Activ X%` / `Activ X% (în curs)` on zone with legend `Activ`; `Ardere: X%` / `Ardere: X% (în curs)` globally — no `(Xm/h)`), live-patch only the trailing current-hour point via `syncLatestHistory24Point()` (preserving array reference when unchanged for `React.memo`), and exclude trailing incomplete hours (`elapsedMinutes < 45`) in `estimateObservedHeatRate()`.
    - Offline & billing honesty: propagate `dataStale` read-only guards across `Program`, `Setări`, and mutative AI tools; lock `Setări` parameter inputs until `paramsLoaded` succeeds (`resolveParamsFromSysCfg`); show `Apă caldă (ACM): necesită 2 citiri` when `!gas.calibrated` (never fake `0.00 m³`); interpolate `computeBillingCycleM3()` to `(now, estimatedIndex)` when the latest reading precedes `billingDay`.

## 3. Git Workflow (Direct `main` — Varianta B)

1. Before editing, run `git pull --rebase origin main`.
2. For multi-part UI/UX or algorithm changes, restate the plan in 3–5 concise bullets and get owner confirmation before editing. Never silently revert a requested feature/metric to an older fallback when live data is missing — wire the real source (`history24h`, `/api/heatup/status`, etc.) instead.
3. Before reporting done or committing/pushing, verify from **repo root** (not `cd webapp` — `package.json` and `dist/` live at root):
   ```bash
   npm run lint && npm run test && npm run build
   ```
   Whenever you add/change exports in `webapp/engine/` or aliases in `vite.config.ts`, also verify a non-`dev` bundle (`SH_BUILD_TARGET=esp32 npm run build` or `python tools/sh_deploy_webapp_esp32.py --target cloud --pack-only`), because `dev` never exercises `liveEngineStub.ts` or `esp32Stubs.tsx`.
4. **Mandatory `sh-ux-audit` / `agent-browser` check after every UI edit:** run `python tools/sh_ux_audit.py` (`--sim` offline, `--url http://192.168.1.20` on LAN, or `--cloud-from-ip 192.168.1.20` for `cloud-full`) and require `ERRORS=0` (verifies `ParamStore.cpp <-> paramsSpec.ts` parity, REST <-> DOM numeric parity, `0` console/JS errors, `0` horizontal overflow at `390x844` & `1440x900`, `0` clipped `<svg> <text>` labels, and chart legends; for modals, also assert `rect.top >= 0 && rect.bottom <= window.innerHeight`; always ensure `agent-browser close` runs). Whenever cards, charts, or status/timer texts are added or modified, also run the cold-eyes `sh-ux-critic` subagent pass from `.agent/skills/sh-ux-audit/SKILL.md` on `390x844` screenshots before shipping. When serving static `dist/` directly without a live ESP32 API, open `http://127.0.0.1:<port>/?sim=1` (otherwise the app enters live-offline mode).
5. **Live testing & deploy target:** Do **not** leave a `localhost` preview server for the owner (who often tests remotely from mobile). Build dual bundles with **`python tools/sh_deploy_webapp_esp32.py`** (never legacy `tools/sh_build_web.py`): first `--target cloud --pack-only --ui-version <YY.MM.DD.NN>`, then `--target esp32 --ui-version <YY.MM.DD.NN>` (uploads `.pio/build/index.html.gz` to `192.168.1.20` and leaves `dist/` on `esp32-lite`). Publish both bundles to the Hub (`https://heating.mysmarthome.cc/`) via `python tools/sh_publish_ota.py --url http://192.168.1.11:8098 --version <current> --ui-version <strictly-newer-than-hub>` (auto-detects `.pio/build/cloud-index.html.gz`, keeping matching `firmware.bin`).
6. Commit with Conventional Commits (`feat(webapp): ...`, `fix(webapp): ...`). Never include `Co-Authored-By` or `Generated with` lines. Push to `origin/main` only on explicit owner confirmation.

## 4. High-Craft Micro-Interactions & Transitions

> Source reference: `https://www.instagram.com/reels/Dg_YniKNg2k/`.
> Apply these patterns using **pure CSS transforms/keyframes + lightweight inline SVG/React state** (zero external animation libraries, respect `prefers-reduced-motion: reduce`, and keep `.pio/build/index.html.gz` strictly under the `< 280 KB` budget):

1. **Toggle squash** — Brief elastic `scaleX`/`scaleY` squash on toggle/switch thumbs during state flip.
2. **Hold to confirm** — Press-and-hold progress ring/bar for destructive or high-impact actions (clear DTCs, reboot, unpair, factory reset) instead of abrupt confirm popups.
3. **Magnetic button** — Subtle pointer-follow translate (2–6px max, fine-pointer desktop only) on primary CTAs with spring snap-back on leave.
4. **Tab pill glide** — Sliding active indicator (`transform: translateX`) gliding smoothly across tabs/segmented controls instead of hard background jumps.
5. **Skeleton handoff** — Matched-geometry loading skeleton or clean dark loader that cross-fades into real data with zero layout shift and zero fake placeholder values.
6. **Button to progress** — Inline button morphing into a compact spinner/progress state and checkmark feedback without shifting layout.
7. **Origin aware menu** — Popovers, dropdowns, and dialogs animating from the trigger's anchor (`transform-origin`) with spring ease-out.
8. **Search expand** — Compact icon/pill expanding smoothly into a search input on focus and collapsing cleanly when blurred and empty.
9. **Velocity tilt** — Subtle damped 3D/tilt response proportional to pointer/drag velocity on interactive cards/controls, settling cleanly to `0deg`.
10. **Liquid heart** — Elastic pop + micro-ring/particle burst on lightweight confirm/favorite micro-interactions using pure CSS/SVG.


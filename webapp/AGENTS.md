# AGENTS.md (Frontend / `webapp/`)

> Collaboration contract for frontend development in Google AI Studio (Gemini Neon) on `smart-home-heating`.

## 1. Ownership & Scope

- **Frontend (`webapp/`):** Owned by Google AI Studio (Gemini Neon) for UI/UX, responsive layouts (mobile `< 640px`, tablet `640–1024px`, desktop `>= 1024px`), visual polish, and Tailwind/React components.
- **Firmware & Hardware (`src/`, `include/`, `test/`, `tools/`):** Owned by the ESP32/Antigravity workflow. Do **not** modify C++ firmware, PlatformIO config, or `tools/` from frontend-only sessions.

## 2. Hard Technical Constraints (ESP32 LittleFS)

1. **Bundle size limit:** `vite-plugin-singlefile` compiles `webapp/` into `.pio/build/index.html.gz` (~136 KB currently, hard budget < 200 KB). Do **not** install heavy charting or UI libraries (`recharts`, `chart.js`, `mui`, etc.). Keep Tailwind v4 + `lucide-react` + lightweight inline SVGs.
2. **Live ESP32 API parity (`webapp/engine/esp32Api.ts` & `webapp/engine/types.ts`):**
   - Preserve all live REST mappings (`/api/zones`, `/api/boiler/status`, `/api/boiler/gas-readings`, `/api/diag/status`, `/api/diag/events`, `/api/ble/sensors`, `/api/schedule`, `/api/history`, `/api/algo-history`, `/api/config/system`).
   - Preserve `writeEpochRef` and `pendingTargetsRef` in `webapp/App.tsx` (prevents 5-second poll flicker when tapping `±0.1°C`).
   - Keep `±0.1°C` setpoint step precision (`FR-1.2`).
3. **Language & UX:**
   - All user-facing UI strings must be in **Romanian with diacritics** (`Țintă`, `Centrală termică`, `Încălzire`, `Fără alarme`).
   - Avoid text duplication inside cards and test every layout at `390×844` (mobile), `768×1024` (tablet), and `1440×900` (desktop) with zero horizontal overflow (`scrollWidth <= clientWidth`) and zero overlapping text.
   - Keep safety/sensor-loss fallbacks intact (e.g., `--.-°` when `!zone.sensorOnline`).

## 3. Git Workflow (Direct `main` — Varianta B)

1. Before editing, run `git pull --rebase origin main`.
2. Before committing/pushing, verify:
   ```bash
   cd webapp && npm run lint && npm run test && npm run build
   ```
3. Commit with Conventional Commits (`feat(webapp): ...`, `fix(webapp): ...`). Never include `Co-Authored-By` or `Generated with` lines.
4. Push to `origin/main` and summarize changed files + visual changes so the ESP32 session can deploy `index.html.gz` via `python tools/sh_deploy_webapp_esp32.py`.

"""Generate a 1:1 local interactive preview of the modified ESP32 WebUI.

Preserves the exact design language, CSS variables, glassmorphism, base64 fonts,
and theme switcher of the live firmware, embedding realistic installation data.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sh_build_web

PROJECT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(PROJECT_DIR, "web", "src")
OUT_HTML = os.path.join(PROJECT_DIR, "web", "preview_design_1to1.html")

fonts_css = sh_build_web._fonts_css(PROJECT_DIR)

with open(os.path.join(SRC_DIR, "styles.css"), "r", encoding="utf-8") as f:
    base_css = f.read().replace("{{FONTS}}", fonts_css)

extra_css = """
/* =========================================================================
   EXTRA STYLES FOR THE ENHANCED COMPACT & TOUCH-SAFE LAYOUT
   ========================================================================= */
.stepper-box {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: var(--elev);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 4px 6px;
}
.step-btn {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--fg);
  font-size: 18px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.15s ease;
  user-select: none;
  -webkit-user-select: none;
  padding: 0;
}
.step-btn:hover {
  background: var(--line);
  border-color: var(--heat);
  color: var(--heat);
}
.step-btn:active {
  transform: scale(0.92);
}
.step-val {
  min-width: 58px;
  text-align: center;
  font-size: 20px;
  font-weight: 700;
  color: var(--fg);
  letter-spacing: -0.02em;
}
.z-badge {
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--elev);
  white-space: nowrap;
  letter-spacing: 0.02em;
}
.z-badge.idle {
  color: var(--mut);
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.1);
}
.z-badge.heat {
  color: var(--heat);
  border-color: var(--heat);
  background: rgba(245, 158, 11, 0.14);
  box-shadow: 0 0 14px -2px var(--glow);
}
.ztemp-hero {
  font-size: 38px;
  font-weight: 800;
  letter-spacing: -0.03em;
  color: #f8fafc;
  line-height: 1;
}
.ztemp-deg {
  font-size: 22px;
  font-weight: 600;
  color: var(--mut);
  margin-left: 1px;
}
.z-body-grid {
  display: grid;
  grid-template-columns: 1fr 1.15fr;
  gap: 10px;
  margin: 12px 0;
}
.z-tile {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  padding: 10px 12px;
}
"""

full_css = base_css + "\n" + extra_css


def generate_boiler_daily_chart_svg():
    """Generate 30-day daily heating runtime bar chart with smooth spline overlay and labeled axes."""
    # Days 1 to 30 of November 2026
    # Day 23 (yesterday): 40m = 0.67h
    # Day 24 (today): 2h 30m = 2.5h
    # Total days 1..24 = 34h 15m = 34.25h
    # Days 25..30 = future (0h)
    runtimes = [
        0.6, 0.8, 0.7, 1.0, 0.8,   # d1-5 (3.9h)
        1.2, 1.4, 1.1, 1.6, 1.8,   # d6-10 (7.1h, cum 11.0h)
        1.5, 2.0, 1.7, 1.4, 1.6,   # d11-15 (8.2h, cum 19.2h)
        2.0, 2.4, 2.1, 1.7, 1.2,   # d16-20 (9.4h, cum 28.6h)
        1.3, 1.18, 0.67, 2.5,      # d21-24 (5.65h, cum 34.25h = 34h 15m)
        0.0, 0.0, 0.0, 0.0, 0.0, 0.0  # d25-30
    ]

    svg_parts = [
        '<svg viewBox="0 0 340 108" style="width:100%;height:108px;display:block">',
        '  <defs>',
        '    <linearGradient id="curveAreaGrad" x1="0" y1="0" x2="0" y2="1">',
        '      <stop offset="0%" stop-color="var(--heat)" stop-opacity="0.32"/>',
        '      <stop offset="100%" stop-color="var(--heat)" stop-opacity="0.02"/>',
        '    </linearGradient>',
        '  </defs>'
    ]

    # Y-axis levels: 4h, 3h, 2h, 1h, 0h
    # Baseline at y=84, 4h at y=16 (68px height for 4h = 17px/hour)
    y_levels = [(4, 16), (3, 33), (2, 50), (1, 67), (0, 84)]
    for hours, y in y_levels:
        dash = 'stroke-dasharray="2 3" opacity="0.45"' if hours > 0 else 'opacity="0.8"'
        svg_parts.append(
            f'  <line x1="28" y1="{y}" x2="334" y2="{y}" stroke="var(--line)" {dash}/>'
        )
        svg_parts.append(
            f'  <text x="22" y="{y + 3.5}" text-anchor="end" font-size="9.5" fill="var(--mut)" font-family="var(--monof)">{hours}h</text>'
        )

    # Calculate coordinates for bars and spline curve
    x_start = 34.0
    x_step = 10.0
    bar_w = 5.6

    pts = []
    # Collect points for days 1 to 24 (active days)
    for idx in range(24):
        val = runtimes[idx]
        h_px = (val / 4.0) * 68.0
        cy = 84.0 - h_px
        cx = x_start + idx * x_step + bar_w / 2
        pts.append((cx, cy))

    # 1. Render bars
    for idx, val in enumerate(runtimes):
        day_num = idx + 1
        x_pos = x_start + idx * x_step

        if day_num == 24:
            # Today (Azi): 2.5h (2h 30m) highlighted
            h_px = (val / 4.0) * 68.0
            y_bar = 84.0 - h_px
            svg_parts.append(
                f'  <text x="{x_pos + bar_w/2:.1f}" y="{y_bar - 4:.1f}" text-anchor="middle" font-size="8.5" fill="var(--heat)" font-weight="700">Azi</text>'
            )
            svg_parts.append(
                f'  <rect x="{x_pos:.1f}" y="{y_bar:.1f}" width="{bar_w}" height="{h_px:.1f}" fill="var(--heat)" rx="2" style="filter:drop-shadow(0 0 5px var(--heat))"/>'
            )
        elif day_num < 24:
            # Past days
            h_px = (val / 4.0) * 68.0
            y_bar = 84.0 - h_px
            svg_parts.append(
                f'  <rect x="{x_pos:.1f}" y="{y_bar:.1f}" width="{bar_w}" height="{h_px:.1f}" fill="var(--heat)" opacity="0.38" rx="1.5"/>'
            )
        else:
            # Future days (25-30)
            svg_parts.append(
                f'  <rect x="{x_pos:.1f}" y="81" width="{bar_w}" height="3" fill="rgba(255,255,255,0.06)" rx="1"/>'
            )

        # X-axis ticks and labels for 1, 5, 10, 15, 20, 25, 30
        if day_num in [1, 5, 10, 15, 20, 25, 30]:
            center_x = x_pos + bar_w / 2
            svg_parts.append(
                f'  <line x1="{center_x:.1f}" y1="84" x2="{center_x:.1f}" y2="88" stroke="var(--line)" opacity="0.8"/>'
            )
            svg_parts.append(
                f'  <text x="{center_x:.1f}" y="98" text-anchor="middle" font-size="9.5" fill="var(--mut)" font-family="var(--monof)">{day_num}</text>'
            )

    # 2. Build smooth Catmull-Rom spline through points
    bezier_segs = []
    for i in range(len(pts) - 1):
        p0 = pts[i - 1] if i > 0 else pts[0]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[i + 2] if i + 2 < len(pts) else p2
        c1x = p1[0] + (p2[0] - p0[0]) / 6.0
        c1y = min(84.0, max(12.0, p1[1] + (p2[1] - p0[1]) / 6.0))
        c2x = p2[0] - (p3[0] - p1[0]) / 6.0
        c2y = min(84.0, max(12.0, p2[1] - (p3[1] - p1[1]) / 6.0))
        bezier_segs.append(f'C {c1x:.1f} {c1y:.1f}, {c2x:.1f} {c2y:.1f}, {p2[0]:.1f} {p2[1]:.1f}')

    # 3. Area under spline
    area_d = f'M {pts[0][0]:.1f} 84.0 L {pts[0][0]:.1f} {pts[0][1]:.1f} ' + ' '.join(bezier_segs) + f' L {pts[-1][0]:.1f} 84.0 Z'
    svg_parts.append(f'  <path d="{area_d}" fill="url(#curveAreaGrad)"/>')

    # 4. Spline curve stroke
    curve_d = f'M {pts[0][0]:.1f} {pts[0][1]:.1f} ' + ' '.join(bezier_segs)
    svg_parts.append(
        f'  <path d="{curve_d}" fill="none" stroke="var(--heat)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
    )

    # 5. Highlight dot on day 24 (Azi)
    svg_parts.append(
        f'  <circle cx="{pts[-1][0]:.1f}" cy="{pts[-1][1]:.1f}" r="3.5" fill="var(--heat)" stroke="#fff" stroke-width="1.5" style="filter:drop-shadow(0 0 4px var(--heat))"/>'
    )

    svg_parts.append('</svg>')
    return '\n'.join(svg_parts)


boiler_chart_svg = generate_boiler_daily_chart_svg()

html_content = f"""<!doctype html>
<html lang="ro" data-theme="smartiva-glass">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Smart Heating · Previzualizare 1:1 Design Nou</title>
<style>
{full_css}
</style>
</head>
<body>

<!-- =========================================================================
     BARA PRINCIPALĂ HEADER (1:1 CU FIRMWARE-UL ORIGINAL)
     ========================================================================= -->
<header class="hbar">
  <div class="hin">
    <div class="brand">
      <div class="logo" id="logo">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/></svg>
      </div>
      <h1>Încălzire · ESP32-Relay X4</h1>
    </div>
    <div class="meta">
      <span id="boiler" class="on">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="color:var(--mut)"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
        Centrală: Standby
      </span>
      <span id="level" class="s">· Nivel: Noapte (23.0°C) · Flacără azi: <b style="color:var(--heat)">2h 30m</b></span>
    </div>
    <div class="ctrls">
      <div class="seg themes" id="themeBtns" role="group" aria-label="Temă"></div>
      <select id="themeSel" aria-label="Temă"></select>
      <button id="away" title="Modul plecat e activ">Plecat</button>
      <button type="button" class="btn-top-admin" style="background:var(--heat);color:#16171b;font-weight:700">Admin</button>
    </div>
  </div>
</header>

<main>
  <div class="panel">

    <!-- =====================================================================
         COLOANA 1: VREME EXTINSĂ & CARD CENTRALĂ + TIMP DE FUNCȚIONARE
         ===================================================================== -->
    <div class="pcol">
      <!-- =====================================================================
           CARD VREME & CLIMĂ COMPLET: EXTERIOR, INTERIOR & PROGNOZĂ DIURNĂ
           ===================================================================== -->
      <div class="card weather-card" aria-label="Vreme și confort climatic" style="position:relative;overflow:hidden;background:linear-gradient(145deg, rgba(30, 41, 59, 0.78) 0%, rgba(15, 23, 42, 0.85) 100%);border:1px solid rgba(255,255,255,0.16);box-shadow:0 18px 42px -12px rgba(0,0,0,0.55), inset 0 1px 1px rgba(255,255,255,0.2);margin-bottom:10px">
        <!-- Ambient Weather Glow (Subtle golden-cyan atmospheric aura) -->
        <div style="position:absolute;top:-40px;right:-40px;width:180px;height:180px;background:radial-gradient(circle, rgba(56, 189, 248, 0.22) 0%, rgba(251, 191, 36, 0.12) 50%, transparent 70%);pointer-events:none;filter:blur(24px)"></div>

        <!-- 1. HEADER: CEAS, DATĂ & LOCAȚIE CURATĂ (FĂRĂ BADGE IZOLAT NTP) -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;position:relative;z-index:2">
          <div>
            <div class="clock mn" style="display:flex;align-items:baseline">
              <span class="hm" id="pHm" style="font-size:32px;font-weight:800;letter-spacing:-0.03em;color:#fff">10:15</span><span class="ss" id="pSs" style="font-size:16px;color:rgba(255,255,255,0.45);margin-left:3px">:42</span>
            </div>
            <div style="font-size:12px;color:var(--mut);margin-top:2px;font-weight:500">Marți, 24 noiembrie 2026</div>
          </div>
          <div style="text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:4px">
            <div style="font-size:12.5px;font-weight:600;color:#f8fafc;display:flex;align-items:center;gap:4px">
              <span style="color:var(--frost)">📍</span> Corbeanca · Ilfov
            </div>
            <span class="z-badge" style="background:rgba(255,255,255,0.08);color:var(--mut);border:1px solid rgba(255,255,255,0.12);font-size:11px;padding:3px 9px">
              🍂 Toamnă · Auto
            </span>
          </div>
        </div>

        <!-- 2. HERO: DUAL ENVIRONMENT COMPARISON (EXTERIOR vs INTERIOR) -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;position:relative;z-index:2">
          <!-- POD EXTERIOR -->
          <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(56, 189, 248, 0.22);border-radius:14px;padding:10px 12px;position:relative">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
              <span style="font-size:10.5px;font-weight:600;color:var(--frost);text-transform:uppercase;letter-spacing:0.04em">Afară (Meteo)</span>
              <!-- Soare cu toate cele 8 raze curate, neciuntite, unclipped -->
              <svg class="ic i20" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:#fbbf24;filter:drop-shadow(0 0 6px rgba(251, 191, 36, 0.6));overflow:visible">
                <circle cx="12" cy="12" r="4.5" fill="#fbbf24" stroke="#fbbf24"/>
                <line x1="12" y1="1.5" x2="12" y2="4.5"/>
                <line x1="12" y1="19.5" x2="12" y2="22.5"/>
                <line x1="1.5" y1="12" x2="4.5" y2="12"/>
                <line x1="19.5" y1="12" x2="22.5" y2="12"/>
                <line x1="4.5" y1="4.5" x2="6.8" y2="6.8"/>
                <line x1="17.2" y1="17.2" x2="19.5" y2="19.5"/>
                <line x1="4.5" y1="19.5" x2="6.8" y2="17.2"/>
                <line x1="17.2" y1="6.8" x2="19.5" y2="4.5"/>
              </svg>
            </div>
            <div style="display:flex;align-items:baseline;gap:4px">
              <span class="mn" style="font-size:32px;font-weight:800;color:#f8fafc;letter-spacing:-0.03em">0.2</span>
              <span style="font-size:16px;font-weight:600;color:var(--frost)">°C</span>
            </div>
            <div style="font-size:11px;font-weight:600;color:#e2e8f0;margin-top:1px">☀️ Senin · Cer curat</div>
            <div style="font-size:10px;color:var(--mut);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">💧 89% umiditate · 12 km/h NV</div>
          </div>

          <!-- POD INTERIOR -->
          <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(16, 185, 129, 0.25);border-radius:14px;padding:10px 12px;position:relative">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
              <span style="font-size:10.5px;font-weight:600;color:var(--ok);text-transform:uppercase;letter-spacing:0.04em">În Casă (Medie)</span>
              <svg class="ic i20" viewBox="0 0 24 24" style="color:var(--ok);filter:drop-shadow(0 0 6px rgba(16, 185, 129, 0.4))">
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                <polyline points="9 22 9 12 15 12 15 22"/>
              </svg>
            </div>
            <div style="display:flex;align-items:baseline;gap:4px">
              <span class="mn" style="font-size:32px;font-weight:800;color:#f8fafc;letter-spacing:-0.03em">23.5</span>
              <span style="font-size:16px;font-weight:600;color:var(--ok)">°C</span>
            </div>
            <div style="font-size:11px;font-weight:600;color:#e2e8f0;margin-top:1px">🏠 Confort Optim</div>
            <div style="font-size:10px;color:var(--mut);margin-top:2px;white-space:nowrap">💧 62% umiditate</div>
          </div>
        </div>

        <!-- 3. PROGNOZĂ PE ORE (AZI) - DIURNAL CAPSULES -->
        <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:8px 10px;position:relative;z-index:2">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <span style="font-size:11.5px;font-weight:600;color:var(--fg);display:flex;align-items:center;gap:6px">
              <span>📅 Prognoză pe ore (Azi)</span>
            </span>
            <span style="font-size:10.5px;color:var(--mut)">Min <b class="mn" style="color:var(--frost);font-weight:700">-0.6°C</b> · Max <b class="mn" style="color:var(--heat);font-weight:700">+6.0°C</b></span>
          </div>

          <!-- 4 Diurnal Day Capsules -->
          <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:6px">
            <div style="text-align:center;padding:5px 2px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:10px">
              <div style="font-size:10.5px;color:var(--mut);font-weight:500" class="mn">08:00</div>
              <div style="font-size:15px;margin:1px 0">⛅</div>
              <div class="mn" style="font-size:12px;font-weight:700;color:#f8fafc">0°</div>
              <div style="font-size:9.5px;color:var(--mut)">10%</div>
            </div>
            <div style="text-align:center;padding:5px 2px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:10px">
              <div style="font-size:10.5px;color:var(--mut);font-weight:500" class="mn">13:00</div>
              <div style="font-size:15px;margin:1px 0">⛅</div>
              <div class="mn" style="font-size:12px;font-weight:700;color:#f8fafc">6°</div>
              <div style="font-size:9.5px;color:var(--mut)">15%</div>
            </div>
            <div style="text-align:center;padding:5px 2px;background:rgba(56, 189, 248, 0.08);border:1px solid rgba(56, 189, 248, 0.25);border-radius:10px">
              <div style="font-size:10.5px;color:var(--frost);font-weight:600" class="mn">18:00</div>
              <div style="font-size:15px;margin:1px 0">🌧️</div>
              <div class="mn" style="font-size:12px;font-weight:700;color:#f8fafc">3°</div>
              <div style="font-size:9.5px;color:var(--frost);font-weight:700">63% 💧</div>
            </div>
            <div style="text-align:center;padding:5px 2px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:10px">
              <div style="font-size:10.5px;color:var(--mut);font-weight:500" class="mn">23:00</div>
              <div style="font-size:15px;margin:1px 0">☁️</div>
              <div class="mn" style="font-size:12px;font-weight:700;color:#f8fafc">1°</div>
              <div style="font-size:9.5px;color:var(--mut)">40%</div>
            </div>
          </div>

          <div style="font-size:10.5px;color:var(--mut);margin-top:6px;line-height:1.35">
            💡 <b>Rezumat:</b> Parțial noros pe zi, averse spre seară (șanse 63%). Pardoseala încălzește optim.
          </div>
        </div>
      </div>

      <!-- CARD CENTRALĂ & TIMP DE FUNCȚIONARE (RUNTIME) -->
      <div class="card boiler" aria-label="Centrală și timp de funcționare">
        <!-- HEADER: STARE UNICĂ CENTRALĂ FĂRĂ TEXT REDUNDANT -->
        <div class="pr" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div class="who" style="display:flex;align-items:center;gap:10px">
            <div class="flamebox" style="border-color:var(--line);color:var(--mut);background:rgba(255,255,255,0.04);width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center;border:1px solid var(--line)">
              <svg class="ic i20" viewBox="0 0 24 24" aria-hidden="true" style="color:var(--mut)"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
            </div>
            <div>
              <div class="lbl" style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--mut)">Stare Echipament</div>
              <div class="state" style="color:var(--fg);font-size:15px;font-weight:700">Centrală Termică: Standby</div>
            </div>
          </div>
        </div>

        <!-- TIMP DE FUNCȚIONARE (RUNTIME): AZI · IERI · LUNA ACEASTA (FĂRĂ m³ ȘI LEI) -->
        <div class="g3 split" style="margin-bottom:10px;gap:8px">
          <div class="kv" style="background:rgba(255,255,255,0.03);padding:8px 6px;border-radius:10px;border:1px solid var(--line);text-align:center">
            <div class="k" style="font-size:11px;color:var(--mut);font-weight:500">Azi</div>
            <div class="v big mn" style="color:var(--heat);font-size:19px;font-weight:800;margin-top:2px;white-space:nowrap">2h 30m</div>
          </div>
          <div class="kv" style="background:rgba(255,255,255,0.03);padding:8px 6px;border-radius:10px;border:1px solid var(--line);text-align:center">
            <div class="k" style="font-size:11px;color:var(--mut);font-weight:500">Ieri</div>
            <div class="v big mn" style="color:var(--fg);font-size:19px;font-weight:800;margin-top:2px;white-space:nowrap">40m</div>
          </div>
          <div class="kv" style="background:rgba(255,255,255,0.03);padding:8px 6px;border-radius:10px;border:1px solid var(--line);text-align:center">
            <div class="k" style="font-size:11px;color:var(--mut);font-weight:500">Luna aceasta</div>
            <div class="v big mn" style="color:var(--fg);font-size:19px;font-weight:800;margin-top:2px;white-space:nowrap">34h 15m</div>
          </div>
        </div>

        <!-- GRAFIC ISTORIC ARDERE CU SPLINE SMOOTH OVERLAY & AXE 0h-4h -->
        <div class="split" style="margin-top:6px;padding-top:6px;border-top:1px solid var(--line)">
          <div class="pr" style="margin-bottom:4px;display:flex;justify-content:space-between;align-items:center">
            <span class="lbl" style="font-weight:600;display:flex;align-items:center;gap:6px">
              <svg class="ic i14" viewBox="0 0 24 24" aria-hidden="true" style="color:var(--heat)"><path d="M3 3v18h18"/><path d="M8 17v-5"/><path d="M13 17V8"/><path d="M18 17v-3"/></svg>
              Istoric Ardere pe Zile (Luna Curentă)
            </span>
            <div class="legend" style="font-size:10px">
              <span><i style="width:8px;height:8px;border-radius:2px;background:var(--heat);display:inline-block"></i> Ore / zi</span>
            </div>
          </div>

          <!-- Grafic SVG cu spline curve, arie gradient și axe clare -->
          <div class="chart" style="background:rgba(0,0,0,0.18);border:1px solid var(--line);border-radius:10px;padding:6px 6px 2px 6px">
            {boiler_chart_svg}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:var(--mut);margin-top:6px">
            <span>Total ardere: <b style="color:var(--heat)">34h 15m</b> · Medie: <b style="color:var(--fg)">1h 26m/zi</b></span>
            <span>Luna curentă</span>
          </div>
        </div>
      </div>
    </div>

    <!-- =====================================================================
         COLOANA 2: ZONE TERMICE (CARDURI ECHILIBRATE, FĂRĂ GOLURI SAU DEBUG MAC)
         ===================================================================== -->
    <div class="pcol zones" id="rooms">

      <!-- ZONA 1: LIVING + BUCĂTĂRIE -->
      <div class="card zone" id="zoneCard0">
        <div style="padding:15px">
          <!-- TOP ROW: TITLE + CLEAN BADGE -->
          <div class="pr" style="display:flex;justify-content:space-between;align-items:flex-start">
            <div class="l" style="display:flex;align-items:center;gap:10px">
              <span style="font-size:22px;line-height:1">🛋️</span>
              <div>
                <div class="zname" style="font-size:15px;font-weight:700">Living + Bucătărie</div>
                <div class="zmeta" style="font-size:11.5px;color:var(--mut);margin-top:2px">3 circuite · ☀️ Sud/Vest</div>
              </div>
            </div>
            <span class="z-badge idle">Repaus</span>
          </div>

          <!-- BALANCED 2-TILE GRID: ACTUAL HERO (LEFT), TACTILE STEPPER (RIGHT) -->
          <div class="z-body-grid">
            <div class="z-tile">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut)">Actuală</div>
              <div style="display:flex;align-items:baseline;margin:2px 0">
                <span class="ztemp-hero mn">24.0</span><span class="ztemp-deg">°</span>
              </div>
              <div style="font-size:11.5px;color:var(--mut)">💧 59% umiditate</div>
            </div>

            <div class="z-tile" style="display:flex;flex-direction:column;align-items:center;justify-content:center">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut);margin-bottom:5px">Țintă Setată</div>
              <div class="stepper-box">
                <button type="button" class="step-btn" onclick="changeTarget(0, -0.5)" title="Scade ținta" aria-label="Scade ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
                </button>
                <div class="step-val mn"><span id="targetVal0">23.0</span>°</div>
                <button type="button" class="step-btn" onclick="changeTarget(0, +0.5)" title="Crește ținta" aria-label="Crește ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                </button>
              </div>
            </div>
          </div>

          <!-- BOTTOM ROW -->
          <div class="pr" style="padding-top:10px;border-top:1px solid rgba(255,255,255,0.06);font-size:12px;color:var(--mut);display:flex;justify-content:space-between;align-items:center">
            <span>⏱️ 0m azi</span>
            <span>🔋 99%</span>
          </div>
        </div>
      </div>

      <!-- ZONA 2: DORMITOR COPII -->
      <div class="card zone" id="zoneCard1">
        <div style="padding:15px">
          <!-- TOP ROW: TITLE + CLEAN BADGE -->
          <div class="pr" style="display:flex;justify-content:space-between;align-items:flex-start">
            <div class="l" style="display:flex;align-items:center;gap:10px">
              <span style="font-size:22px;line-height:1">👶</span>
              <div>
                <div class="zname" style="font-size:15px;font-weight:700">Dormitor Copii</div>
                <div class="zmeta" style="font-size:11.5px;color:var(--mut);margin-top:2px">2 circuite · 🌤️ Nord/Est</div>
              </div>
            </div>
            <span class="z-badge idle">Repaus</span>
          </div>

          <!-- BALANCED 2-TILE GRID: ACTUAL HERO (LEFT), TACTILE STEPPER (RIGHT) -->
          <div class="z-body-grid">
            <div class="z-tile">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut)">Actuală</div>
              <div style="display:flex;align-items:baseline;margin:2px 0">
                <span class="ztemp-hero mn">24.4</span><span class="ztemp-deg">°</span>
              </div>
              <div style="font-size:11.5px;color:var(--mut)">💧 60% umiditate</div>
            </div>

            <div class="z-tile" style="display:flex;flex-direction:column;align-items:center;justify-content:center">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut);margin-bottom:5px">Țintă Setată</div>
              <div class="stepper-box">
                <button type="button" class="step-btn" onclick="changeTarget(1, -0.5)" title="Scade ținta" aria-label="Scade ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
                </button>
                <div class="step-val mn"><span id="targetVal1">23.0</span>°</div>
                <button type="button" class="step-btn" onclick="changeTarget(1, +0.5)" title="Crește ținta" aria-label="Crește ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                </button>
              </div>
            </div>
          </div>

          <!-- BOTTOM ROW -->
          <div class="pr" style="padding-top:10px;border-top:1px solid rgba(255,255,255,0.06);font-size:12px;color:var(--mut);display:flex;justify-content:space-between;align-items:center">
            <span>⏱️ 0m azi</span>
            <span>🔋 81%</span>
          </div>
        </div>
      </div>

      <!-- ZONA 3: DORMITOR MARE (ACTIVĂ ÎN ÎNCĂLZIRE CU VAL ANIMAT) -->
      <div class="card zone heat" id="zoneCard2">
        <!-- SVG Wave animat original la bază când vana e deschisă -->
        <div class="wave" aria-hidden="true">
          <svg viewBox="0 0 800 80" preserveAspectRatio="none">
            <defs>
              <linearGradient id="wv2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style="stop-color:var(--heat);stop-opacity:0"/>
                <stop offset="1" style="stop-color:var(--heat);stop-opacity:.48"/>
              </linearGradient>
            </defs>
            <path d="M0,36 C100,10 200,62 300,36 C400,10 500,62 600,36 C700,10 750,50 800,36 L800,80 L0,80 Z" fill="url(#wv2)"/>
          </svg>
        </div>

        <div style="padding:15px;position:relative;z-index:1">
          <!-- TOP ROW: TITLE + CLEAN BADGE -->
          <div class="pr" style="display:flex;justify-content:space-between;align-items:flex-start">
            <div class="l" style="display:flex;align-items:center;gap:10px">
              <span style="font-size:22px;line-height:1">🛏️</span>
              <div>
                <div class="zname" style="font-size:15px;font-weight:700">Dormitor Mare</div>
                <div class="zmeta" style="font-size:11.5px;color:var(--mut);margin-top:2px">2 circuite · 🌙 Nord</div>
              </div>
            </div>
            <span class="z-badge heat">Încălzește</span>
          </div>

          <!-- BALANCED 2-TILE GRID: ACTUAL HERO (LEFT), TACTILE STEPPER (RIGHT) -->
          <div class="z-body-grid">
            <div class="z-tile">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut)">Actuală</div>
              <div style="display:flex;align-items:baseline;margin:2px 0">
                <span class="ztemp-hero mn">23.1</span><span class="ztemp-deg">°</span>
              </div>
              <div style="font-size:11.5px;color:var(--mut)">💧 64% umiditate</div>
            </div>

            <div class="z-tile" style="display:flex;flex-direction:column;align-items:center;justify-content:center">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--mut);margin-bottom:5px">Țintă Setată</div>
              <div class="stepper-box">
                <button type="button" class="step-btn" onclick="changeTarget(2, -0.5)" title="Scade ținta" aria-label="Scade ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
                </button>
                <div class="step-val mn"><span id="targetVal2">23.0</span>°</div>
                <button type="button" class="step-btn" onclick="changeTarget(2, +0.5)" title="Crește ținta" aria-label="Crește ținta">
                  <svg class="ic i20" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                </button>
              </div>
            </div>
          </div>

          <!-- BOTTOM ROW: ⏱️ 2h 55m azi · 🔋 89% -->
          <div class="pr" style="padding-top:10px;border-top:1px solid rgba(255,255,255,0.06);font-size:12px;color:var(--mut);display:flex;justify-content:space-between;align-items:center">
            <span>⏱️ 2h 55m azi</span>
            <span>🔋 89%</span>
          </div>
        </div>
      </div>

    </div>

    <!-- =====================================================================
         COLOANA 3: TELEMETRIE 24H & DIAGNOSTIC
         ===================================================================== -->
    <div class="pcol">

      <!-- CARD 1: ULTIMELE 24H TOATE CAMERELE (GRAFICUL ORIGINAL COMPLET) -->
      <div class="card" aria-label="Temperaturi în ultimele 24 de ore">
        <h3 class="ttl" style="margin-bottom:8px">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="color:var(--heat)"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
          Ultimele 24 h · Toate Camerele
        </h3>
        <div class="legend" style="margin-bottom:8px">
          <span><i style="width:12px;height:2px;background:var(--heat);display:inline-block"></i> Living</span>
          <span><i style="width:12px;height:2px;background:var(--idle);display:inline-block"></i> Copii</span>
          <span><i style="width:12px;height:2px;background:var(--ok);display:inline-block"></i> Dormitor</span>
          <span><i style="width:12px;height:2px;background:#94a3b8;display:inline-block"></i> Afară</span>
        </div>

        <div class="chart" style="background:rgba(0,0,0,0.18);border:1px solid var(--line);border-radius:12px;padding:8px">
          <svg viewBox="0 0 320 115" style="width:100%;height:115px;display:block">
            <line x1="0" y1="28" x2="320" y2="28" stroke="var(--line)" stroke-dasharray="3 3"/>
            <line x1="0" y1="65" x2="320" y2="65" stroke="var(--line)" stroke-dasharray="3 3"/>
            
            <!-- Bandă flacără arzător la bază -->
            <rect x="75" y="104" width="55" height="5" fill="var(--heat)" opacity="0.6" rx="2"/>
            <rect x="205" y="104" width="65" height="5" fill="var(--heat)" opacity="0.6" rx="2"/>

            <!-- Curbele celor 3 camere + afară -->
            <path d="M 0 42 Q 90 38, 180 34 T 320 38" fill="none" stroke="var(--heat)" stroke-width="2"/>
            <path d="M 0 32 Q 100 30, 200 32 T 320 30" fill="none" stroke="var(--idle)" stroke-width="2"/>
            <path d="M 0 52 Q 80 48, 160 50 T 320 48" fill="none" stroke="var(--ok)" stroke-width="2"/>
            <path d="M 0 82 Q 120 72, 220 78 T 320 75" fill="none" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="3 3"/>
          </svg>
          <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--mut);margin-top:4px" class="mn">
            <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
          </div>
        </div>
      </div>

      <!-- CARD 2: STARE SISTEM & DIAGNOSTIC -->
      <div class="card" aria-label="Stare sistem">
        <h3 class="ttl" style="margin-bottom:8px">
          <svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="color:var(--ok)"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>
          Stare Sistem &amp; Diagnostic
        </h3>
        <div style="font-size:12px;color:var(--mut);margin-bottom:8px">
          Wi-Fi: <b style="color:var(--fg)">-53 dBm</b> · Heap: <b style="color:var(--fg)">91 KB</b> · DTC: <b style="color:var(--ok)">0 erori active</b>
        </div>
        <div class="tiny" style="color:var(--ok);margin-bottom:10px">
          ✓ Toate circuitele și senzorii răspund în parametri normali.
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button type="button" class="sm" style="border-color:var(--line);background:var(--elev);font-weight:600" onclick="alert('Defecte curățate!')">Curăță defecte</button>
          <button type="button" class="sm" style="border-color:var(--line);background:var(--elev);font-weight:600" onclick="alert('Încălzirea a fost reluată!')">Reia încălzirea</button>
        </div>
      </div>

    </div>
  </div>
</main>

<footer>
  <span style="opacity:0.8">Smart Heating</span>
  <span class="s" style="opacity:0.75;margin-left:8px">· FW v1.11.05.24 (28a1e2f) · UI v1.11.07.03 (Preview 1:1)</span>
</footer>

<!-- Toast pentru feedback la modificări setpoint -->
<div id="toast" role="alert" style="display:none;position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--heat);color:#16171b;padding:8px 18px;border-radius:12px;font-weight:700;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,0.4)"></div>

<!-- =========================================================================
     JAVASCRIPT INTERACTIV (SCHIMBARE TEME 1:1, STEPPER TACTIL)
     ========================================================================= -->
<script>
const THEME_KEYS = ["page", "card", "elev", "line", "fg", "mut", "heat", "glow", "idle", "ok", "warn", "bad", "frost", "radius", "blur"];
const THEMES = {{
  "smartiva-glass": ["Smartiva Glass", "dark", "radial-gradient(circle at 78% 36%,rgba(255,145,36,.22) 0%,transparent 44%),radial-gradient(circle at 18% 72%,rgba(62,125,178,.22) 0%,transparent 48%),linear-gradient(135deg,#1a2028 0%,#282e35 50%,#191d24 100%)", "rgba(255,255,255,.085)", "rgba(255,255,255,.14)", "rgba(255,255,255,.18)", "#f5f7fa", "rgba(232,238,245,.66)", "#e8f117", "rgba(232,241,23,.35)", "#78a9d6", "#4ade80", "#ffb72b", "#ff5a5f", "#59d2ff", "24px", "28px"],
  "ha-charcoal": ["HA Charcoal", "dark", "#16171b", "#1f2025", "#2a2b32", "#2f3038", "#ececf1", "#9a9ba6", "#ffa63d", "rgba(255,179,92,.35)", "#6b8cae", "#3ec27a", "#f2c230", "#ef5350", "#5fd0e8", "16px", "0px"],
  "glass-glow": ["Glass Glow", "dark", "linear-gradient(135deg,#0f1b2d 0%,#2a1738 100%)", "rgba(255,255,255,.08)", "rgba(255,255,255,.14)", "rgba(255,255,255,.22)", "#ffffff", "rgba(255,255,255,.65)", "#ff9a4d", "rgba(255,176,102,.45)", "#7fb2ff", "#5ee0a0", "#ffd75e", "#ff6b6b", "#7de3ff", "28px", "24px"],
  "smartiva-dark": ["Smartiva Dark", "dark", "#000000", "#0b0b0d", "#15151a", "#26262c", "#fafafa", "#8a8a94", "#ff8a1f", "rgba(255,138,31,.5)", "#5d7a99", "#2fd37a", "#ffc61a", "#ff4040", "#4cc9e6", "20px", "0px"],
  "nordic-light": ["Nordic Light", "light", "#f6f3ee", "#ffffff", "#efe9e1", "#e3dbd0", "#2b2622", "#8b8178", "#f08a3c", "rgba(245,178,122,.35)", "#7e9bb5", "#3f9f6f", "#d9a21b", "#d94a46", "#4fb8d0", "20px", "0px"]
}};

let currentTheme = "smartiva-glass";

function applyTheme(id) {{
  if (!THEMES[id]) return;
  currentTheme = id;
  const t = THEMES[id], r = document.documentElement, dark = t[1] === "dark";
  THEME_KEYS.forEach((k, i) => r.style.setProperty("--" + k, t[i + 2]));
  r.style.setProperty("--bg", t[4]);
  r.style.setProperty("--away", t[7]);
  r.style.setProperty("--inv", dark ? "#16171b" : "#ffffff");
  r.style.setProperty("--chg", dark ? "#854d0e" : "#fde68a");
  r.style.colorScheme = t[1];
  r.dataset.theme = id;
  document.querySelectorAll("#themeBtns button").forEach(b => {{
    b.setAttribute("aria-pressed", b.dataset.t === id);
  }});
  document.getElementById("themeSel").value = id;
}}

const themeBtns = document.getElementById("themeBtns");
const themeSel = document.getElementById("themeSel");
themeBtns.innerHTML = Object.keys(THEMES).map(id => `<button type="button" data-t="${{id}}">${{THEMES[id][0]}}</button>`).join("");
themeSel.innerHTML = Object.keys(THEMES).map(id => `<option value="${{id}}">${{THEMES[id][0]}}</option>`).join("");

themeBtns.addEventListener("click", e => {{
  const b = e.target.closest("button");
  if (b) applyTheme(b.dataset.t);
}});
themeSel.addEventListener("change", e => applyTheme(e.target.value));
applyTheme("smartiva-glass");

// Interacțiune Setpoint
const targets = [23.0, 23.0, 23.0];
const zoneNames = ["Living + Bucătărie", "Dormitor Copii", "Dormitor Mare"];
let toastTimer = null;

function showToast(msg) {{
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.style.display = "block";
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {{ t.style.display = "none"; }}, 2500);
}}

function changeTarget(idx, delta) {{
  targets[idx] = Math.max(15.0, Math.min(28.0, +(targets[idx] + delta).toFixed(1)));
  document.getElementById("targetVal" + idx).textContent = targets[idx].toFixed(1);
  showToast(`Țintă ${{zoneNames[idx]}}: ${{targets[idx].toFixed(1)}}°C`);
}}
</script>

</body>
</html>
"""

with open(OUT_HTML, "w", encoding="utf-8") as f:
    f.write(html_content)

print(f"Generated 1:1 preview file: {OUT_HTML} ({len(html_content)} bytes)")

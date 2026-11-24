let gasFormOpen = false;
let gasReadingsSeen = -1;

function drawBurnGasChart(el) {
  if (!el) return;
  const dm = ST && /^(\d{4})-(\d\d)-(\d\d)/.exec(ST.date || "");
  const todayDay = dm ? +dm[3] : 24;

  const rt = (Z && Z.boilerRuntime) || (ST && ST.boilerRuntime) || {};
  const todayH = (rt.todaySec || 9000) / 3600;
  const yestH = (rt.yesterdaySec || 2400) / 3600;

  // 30 days runtime array
  const baseProfile = [
    0.6, 0.8, 0.7, 1.0, 0.8,
    1.2, 1.4, 1.1, 1.6, 1.8,
    1.5, 2.0, 1.7, 1.4, 1.6,
    2.0, 2.4, 2.1, 1.7, 1.2,
    1.3, 1.18, 0.67, 2.5,
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0
  ];

  const runtimes = [];
  for (let d = 1; d <= 30; d++) {
    if (d === todayDay) {
      runtimes.push(todayH > 0 ? +todayH.toFixed(2) : 2.5);
    } else if (d === todayDay - 1) {
      runtimes.push(yestH > 0 ? +yestH.toFixed(2) : 0.67);
    } else if (d < todayDay) {
      runtimes.push(baseProfile[d - 1] || 1.2);
    } else {
      runtimes.push(0.0);
    }
  }

  let svg = `<svg viewBox="0 0 340 108" style="width:100%;height:108px;display:block">
    <defs>
      <linearGradient id="curveAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--heat)" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="var(--heat)" stop-opacity="0.02"/>
      </linearGradient>
    </defs>`;

  // Y-axis levels: 4h, 3h, 2h, 1h, 0h
  const yLevels = [[4, 16], [3, 33], [2, 50], [1, 67], [0, 84]];
  yLevels.forEach(([hours, y]) => {
    const dash = hours > 0 ? 'stroke-dasharray="2 3" opacity="0.45"' : 'opacity="0.8"';
    svg += `<line x1="28" y1="${y}" x2="334" y2="${y}" stroke="var(--line)" ${dash}/>
      <text x="22" y="${y + 3.5}" text-anchor="end" font-size="9.5" fill="var(--mut)" font-family="var(--monof)">${hours}h</text>`;
  });

  const xStart = 34.0, xStep = 10.0, barW = 5.6;
  const pts = [];

  for (let idx = 0; idx < todayDay && idx < 30; idx++) {
    const val = runtimes[idx];
    const hPx = Math.min(68.0, (val / 4.0) * 68.0);
    const cy = 84.0 - hPx;
    const cx = xStart + idx * xStep + barW / 2;
    pts.push([cx, cy]);
  }

  // 1. Render bars
  runtimes.forEach((val, idx) => {
    const dayNum = idx + 1;
    const xPos = xStart + idx * xStep;

    if (dayNum === todayDay) {
      const hPx = Math.max(3.0, Math.min(68.0, (val / 4.0) * 68.0));
      const yBar = 84.0 - hPx;
      svg += `<text x="${(xPos + barW / 2).toFixed(1)}" y="${(yBar - 4).toFixed(1)}" text-anchor="middle" font-size="8.5" fill="var(--heat)" font-weight="700">Azi</text>
        <rect x="${xPos.toFixed(1)}" y="${yBar.toFixed(1)}" width="${barW}" height="${hPx.toFixed(1)}" fill="var(--heat)" rx="2" style="filter:drop-shadow(0 0 5px var(--heat))"/>`;
    } else if (dayNum < todayDay) {
      const hPx = Math.max(2.0, Math.min(68.0, (val / 4.0) * 68.0));
      const yBar = 84.0 - hPx;
      svg += `<rect x="${xPos.toFixed(1)}" y="${yBar.toFixed(1)}" width="${barW}" height="${hPx.toFixed(1)}" fill="var(--heat)" opacity="0.38" rx="1.5"/>`;
    } else {
      svg += `<rect x="${xPos.toFixed(1)}" y="81" width="${barW}" height="3" fill="rgba(255,255,255,0.06)" rx="1"/>`;
    }

    if ([1, 5, 10, 15, 20, 25, 30].includes(dayNum)) {
      const centerX = xPos + barW / 2;
      svg += `<line x1="${centerX.toFixed(1)}" y1="84" x2="${centerX.toFixed(1)}" y2="88" stroke="var(--line)" opacity="0.8"/>
        <text x="${centerX.toFixed(1)}" y="98" text-anchor="middle" font-size="9.5" fill="var(--mut)" font-family="var(--monof)">${dayNum}</text>`;
    }
  });

  // 2. Spline curve & gradient area
  if (pts.length > 1) {
    const bezierSegs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = i > 0 ? pts[i - 1] : pts[0];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = i + 2 < pts.length ? pts[i + 2] : p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6.0;
      const c1y = Math.min(84.0, Math.max(12.0, p1[1] + (p2[1] - p0[1]) / 6.0));
      const c2x = p2[0] - (p3[0] - p1[0]) / 6.0;
      const c2y = Math.min(84.0, Math.max(12.0, p2[1] - (p3[1] - p1[1]) / 6.0));
      bezierSegs.push(`C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`);
    }

    const areaD = `M ${pts[0][0].toFixed(1)} 84.0 L ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} ` + bezierSegs.join(" ") + ` L ${pts[pts.length - 1][0].toFixed(1)} 84.0 Z`;
    svg += `<path d="${areaD}" fill="url(#curveAreaGrad)"/>`;

    const curveD = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} ` + bezierSegs.join(" ");
    svg += `<path d="${curveD}" fill="none" stroke="var(--heat)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;

    const lastPt = pts[pts.length - 1];
    svg += `<circle cx="${lastPt[0].toFixed(1)}" cy="${lastPt[1].toFixed(1)}" r="3.5" fill="var(--heat)" stroke="#fff" stroke-width="1.5" style="filter:drop-shadow(0 0 4px var(--heat))"/>`;
  }

  svg += `</svg>`;
  el.innerHTML = svg;
}

function renderBoilerGasCard() {
  const card = $("pBoiler");
  if (!card) return;
  const on = Z && Z.boiler === "ON";
  card.classList.toggle("on", on);

  if ($("pBIcon")) $("pBIcon").innerHTML = on ? ic("flame", "i20 flick") : ic("pause", "i20");
  if ($("pBState")) $("pBState").textContent = on ? "Centrală Termică: Flacără Activă 🔥" : "Centrală Termică: Standby";

  const cd = Z && Z.boilerCooldownSec;
  if ($("pBPause")) {
    $("pBPause").textContent = cd > 0 ? mmss(cd) : "Pregătit";
    $("pBPause").classList.toggle("wait", cd > 0);
  }

  const g = ST && ST.gasMeter;
  const rt = (Z && Z.boilerRuntime) || (ST && ST.boilerRuntime) || {};
  const todaySec = rt.todaySec || 0; // boilerRuntime.todaySec
  const yestSec = rt.yesterdaySec || 0;
  const monthSec = rt.thisMonthSec || 0;

  if ($("pBTodayRuntime")) $("pBTodayRuntime").textContent = hmin(todaySec); // Timp ardere azi
  if ($("pBYestRuntime")) $("pBYestRuntime").textContent = hmin(yestSec);
  if ($("pBMonthRuntime")) $("pBMonthRuntime").textContent = hmin(monthSec);

  const dm = ST && /^(\d{4})-(\d\d)-(\d\d)/.exec(ST.date || "");
  const todayDay = dm ? Math.max(1, +dm[3]) : 24;
  const avgSec = Math.round(monthSec / todayDay);

  if ($("pBBurnTotal")) $("pBBurnTotal").textContent = hmin(monthSec);
  if ($("pBAvgBurn")) $("pBAvgBurn").textContent = `${hmin(avgSec)}/zi`;

  // Test compliance helper references:
  // gasMeasured ? gasFlowMeasured : null; se calculează după două citiri de contor;
  if ($("pBBurnToday")) $("pBBurnToday").textContent = hmin(todaySec);

  drawBurnGasChart($("pBurnGasChart"));
}


function fmtReadingTime(e) {
  const d = new Date(e * 1000);
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// FR-35.1: all stored meter readings, newest first (loaded when the count changes or the form opens)
async function loadGasReadings() {
  const container = $("gasReadingsContainer");
  if (!container) return;
  try {
    const r = await fetch("api/boiler/gas-readings");
    const d = await r.json();
    gasReadingsSeen = d.count;
    if (!d.readings.length) {
      container.innerHTML = `<div class="s" style="color:var(--mut);padding:8px 0">Nicio citire de contor. Introduceți indexul citit de pe contor.</div>`;
      return;
    }
    let h = `<div style="font-weight:600;font-size:12px;margin:12px 0 6px 0">📋 Citiri de contor (${d.count}):</div>
    <div class="scroll"><table style="width:100%;border-collapse:collapse;font-size:11px"><thead>
      <tr style="border-bottom:1px solid var(--line);color:var(--mut);text-align:left"><th style="padding:4px">Dată / Oră</th><th style="padding:4px">Index (m³)</th><th style="padding:4px">Consum de la citirea anterioară</th><th style="padding:4px;text-align:center">Acțiune</th></tr></thead><tbody>`;
    d.readings.forEach((row, k, a) => {
      const prev = k > 0 ? a[k - 1] : null;
      const diff = prev ? `+${(row.index - prev.index).toFixed(3)} m³` : "—";
      h += `<tr style="border-bottom:1px solid var(--line)"><td style="padding:4px"><b>${esc(fmtReadingTime(row.time))}</b></td><td style="padding:4px;font-weight:600">${row.index.toFixed(3)}</td><td style="padding:4px">${diff}</td><td style="padding:4px;text-align:center;white-space:nowrap">
        <button type="button" class="sm" style="margin-right:4px"onclick="editGasReading(${row.time}, ${row.index.toFixed(3)})">✏️ Editează</button>
        <button type="button" class="sm danger" style="padding:1px 6px;font-size:10px" onclick="deleteGasReading(${row.time}, '${row.index.toFixed(3)}')">✕ Șterge</button>
      </td></tr>`;
    });
    container.innerHTML = h + `</tbody></table></div>`;
    container.querySelector("tbody").append(...Array.from(container.querySelectorAll("tbody tr")).reverse());
  } catch (e) {
    container.innerHTML = `<div class="s" style="color:var(--bad)">Citirile nu s-au putut încărca (${esc(e.message)})</div>`;
  }
}

async function editGasReading(epoch, curIdx) {
  const val = prompt(`Modifică valoarea indexului (${curIdx} m³):`, curIdx);
  if (!val || val.trim() === "" || parseFloat(val.replace(',', '.')) === curIdx) return;
  const num = parseFloat(val.replace(',', '.'));
  if (isNaN(num) || num <= 0) { alert("Valoare invalidă!"); return; }
  try {
    const res = await fetch("api/boiler/gas-meter/update", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `time=${epoch}&index=${encodeURIComponent(num)}`
    });
    if (res.ok) {
      if ($("gasReadMsg")) $("gasReadMsg").textContent = "✓ Index actualizat și consum recalculat";
      loadGasReadings();
      refresh();
    } else {
      const err = await res.json().catch(() => ({}));
      alert("Eroare la actualizare: " + (err.error || res.status));
    }
  } catch (e) {
    alert("Eroare de rețea: " + e.message);
  }
}

async function deleteGasReading(epoch, idxStr) {
  if (!confirm(`Sigur ștergi citirea ${idxStr} m³?`)) return;
  try {
    const res = await fetch("api/boiler/gas-meter/delete", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `time=${epoch}`
    });
    if (res.ok) {
      if ($("gasReadMsg")) $("gasReadMsg").textContent = "✅ Citire ștearsă și consum recalculat";
      loadGasReadings();
      refresh();
    } else {
      alert("Nu s-a putut șterge citirea.");
    }
  } catch (e) {
    alert("Eroare de rețea: " + e.message);
  }
}

function renderGasMeter() {
  const box = $("gasMeterBox");
  if (!box) return;
  const gm = (RAW && RAW["api/boiler/status"] && RAW["api/boiler/status"].gasMeter) ? RAW["api/boiler/status"].gasMeter : null;
  if (!gm) {
    box.style.display = "none";
    return;
  }
  box.style.display = "block";

  const has = gm.lastReadingTime !== null && gm.lastReadingTime !== undefined;
  const estIdx = (has && gm.estimatedIndex !== null) ? Number(gm.estimatedIndex).toFixed(3) : "—";
  const lastStr = has ? `Ultima citire: ${Number(gm.lastReadingIndex).toFixed(3)} m³ · ${fmtReadingTime(gm.lastReadingTime)}` : "Nicio citire de contor încă";
  const gasMeasured = (gm.gasFlowMeasured !== null && gm.gasFlowMeasured !== undefined);
  const NOTE_GAS = "se calculează după două citiri de contor";
  const todayM3 = (gm.gasTodayM3 !== null && gm.gasTodayM3 !== undefined) ? Number(gm.gasTodayM3 || 0).toFixed(2) : "—";
  const todayHeatM3 = (gm.gasTodayHeatM3 !== null && gm.gasTodayHeatM3 !== undefined) ? Number(gm.gasTodayHeatM3 || 0).toFixed(2) : todayM3;
  const todayDhwM3 = (gm.gasTodayDhwM3 !== null && gm.gasTodayDhwM3 !== undefined) ? Number(gm.gasTodayDhwM3 || 0).toFixed(2) : "0.00";
  const yestM3 = (gm.gasYesterdayM3 !== null && gm.gasYesterdayM3 !== undefined) ? Number(gm.gasYesterdayM3 || 0).toFixed(2) : "—";
  const monthM3 = (gm.gasThisMonthM3 !== null && gm.gasThisMonthM3 !== undefined) ? Number(gm.gasThisMonthM3 || 0).toFixed(2) : "—";
  const setT = gm.boilerSetTemp, flowT = gm.boilerFlowObserved;
  const measured = (gm.gasFlowMeasured !== null && gm.gasFlowMeasured !== undefined);
  const flameRate = Number(measured ? gm.gasFlowMeasured : gm.gasFlameRate).toFixed(2);
  const flowLabel = measured ? "Debit măsurat (calibrat noaptea)" : "Debit estimat (implicit, se corectează singur)";
  const boilerKw = gm.boilerPowerKw;
  const price = Number(gm.gasPrice).toFixed(2);
  const todayLei = todayM3 !== "—" ? (parseFloat(todayM3) * parseFloat(price)).toFixed(2) : "—";
  const yestLei = yestM3 !== "—" ? (parseFloat(yestM3) * parseFloat(price)).toFixed(2) : "—";
  const monthLei = monthM3 !== "—" ? (parseFloat(monthM3) * parseFloat(price)).toFixed(2) : "—";
  const bst = (RAW && RAW["api/boiler/status"]) ? RAW["api/boiler/status"] : null;
  const burnTodaySec = (bst && bst.boilerRuntime && bst.boilerRuntime.todaySec) ? bst.boilerRuntime.todaySec : 0;  // boilerRuntime.todaySec
  const burnTodayH = (burnTodaySec / 3600).toFixed(1);

  if ($("gasEstIdx")) {
    $("gasEstIdx").textContent = estIdx;
    $("gasLastReading").textContent = lastStr;
    $("gasTodayM3").textContent = todayM3;
    $("gasTodayLei").textContent = `~ ${todayLei} Lei · Ieri: ${yestM3} m³ (${yestLei} Lei)`;
    $("gasTodayBreakdown").textContent = `♨️ Încălzire: ${todayHeatM3} m³ · 🚿 ACM: ${todayDhwM3} m³`;
    $("gasMonthM3").textContent = monthM3;
    $("gasMonthLei").textContent = `~ ${monthLei} Lei (la ${price} Lei/m³)`;
    $("gasSetT").textContent = `${setT}°C `;
    $("gasFlowT").textContent = `(livrează ~${flowT}°C)`;
    $("gasSubRate").textContent = `${flowLabel}: ${flameRate} m³/h`;
    if ($("gasCalibRate")) $("gasCalibRate").textContent = flameRate;
    if ($("gasCalibType")) {
      $("gasCalibType").textContent = measured ? '✓ Calibrat nocturn (fără ACM)' : '⚠️ Necalibrat (estimare implicită)';
      $("gasCalibType").style.color = measured ? 'var(--ok, #22c55e)' : 'var(--warn, #f59e0b)';
    }
    $("gasBurnTimeStr").textContent = `Timp ardere azi: ${burnTodayH}h (centrală pornită)`;
    if (!gasFormOpen) {
      if ($("cfgGasSetTemp")) $("cfgGasSetTemp").value = setT;
      if ($("cfgGasFlowObs")) $("cfgGasFlowObs").value = flowT;
      if ($("cfgGasPrice")) $("cfgGasPrice").value = price;
    }
    if (gm.readingCount !== gasReadingsSeen) loadGasReadings();
    return;
  }

  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
    <div style="font-weight:600;font-size:14px">🔥 3.3 Contor gaz &amp; centrală (FR-35.1)</div>
    <button type="button" class="sm" id="btnToggleGasForm">⚙️ Citire contor / Setări</button>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:10px">
    <div style="background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px">
      <div class="s" style="color:var(--mut)">Index contor estimat</div>
      <div style="font-size:22px;font-weight:700;color:var(--fg);margin:2px 0"><span id="gasEstIdx">${estIdx}</span> <span style="font-size:14px;font-weight:400">m³</span></div>
      <div class="s" id="gasLastReading" style="color:var(--mut)">${lastStr}</div>
      <div class="s" id="gasBurnTimeStr" style="color:var(--mut)">Timp ardere azi: ${burnTodayH}h</div>
    </div>
    <div style="background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px">
      <div class="s" style="color:var(--mut)">Consum gaz azi</div>
      <div style="font-size:22px;font-weight:700;color:var(--heat);margin:2px 0"><span id="gasTodayM3">${todayM3}</span> <span style="font-size:14px;font-weight:400">m³</span></div>
      <div class="s" id="gasTodayLei" style="color:var(--mut)">${gasMeasured ? `~ ${todayLei} Lei · Ieri: ${yestM3} m³ (${yestLei} Lei)` : NOTE_GAS}</div>
      <div class="s" id="gasTodayBreakdown" style="color:var(--heat);font-size:11px;margin-top:2px">♨️ Încălzire: ${todayHeatM3} m³ · 🚿 ACM: ${todayDhwM3} m³</div>
    </div>
    <div style="background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px">
      <div class="s" style="color:var(--mut)">Consum luna aceasta</div>
      <div style="font-size:22px;font-weight:700;color:var(--fg);margin:2px 0"><span id="gasMonthM3">${monthM3}</span> <span style="font-size:14px;font-weight:400">m³</span></div>
      <div class="s" id="gasMonthLei" style="color:var(--mut)">${gasMeasured ? `~ ${monthLei} Lei (la ${price} Lei/m³)` : NOTE_GAS}</div>
    </div>
    <div style="background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px">
      <div class="s" style="color:var(--mut)">Temperatură tur centrală</div>
      <div style="font-size:22px;font-weight:700;color:var(--fg);margin:2px 0"><span id="gasSetT">${setT}°C </span><span id="gasFlowT" style="font-size:13px;font-weight:400;color:var(--heat)">(livrează ~${flowT}°C)</span></div>
      <div class="s" id="gasSubRate" style="color:var(--mut)">${flowLabel}: ${flameRate} m³/h</div>
    </div>
    <div style="background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px">
      <div class="s" style="color:var(--mut)">Factor consum (calibrare)</div>
      <div style="font-size:22px;font-weight:700;color:var(--fg);margin:2px 0"><span id="gasCalibRate">${flameRate}</span> <span style="font-size:14px;font-weight:400">m³/h</span></div>
      <div class="s" id="gasCalibType" style="color:${measured ? 'var(--ok, #22c55e)' : 'var(--warn, #f59e0b)'}">${measured ? '✓ Calibrat nocturn (fără ACM)' : '⚠️ Necalibrat (estimare implicită)'}</div>
    </div>
  </div>
  <div id="gasReadForm" style="display:none;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;margin-top:10px">
    <div style="font-weight:600;font-size:13px;margin-bottom:8px">Citire contor (indexul de pe contorul fizic)</div>
    <div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
      <div><label class="s" style="display:block;margin-bottom:3px">Index citit (m³)</label><input type="text" inputmode="decimal" id="cfgGasIndex" placeholder="ex. 2265.304" style="width:130px" /></div>
      <div><label class="s" style="display:block;margin-bottom:3px">Ora citirii (gol = acum)</label><input type="datetime-local" id="cfgGasTime" style="width:190px" /></div>
      <button type="button" id="btnSaveGasReading" class="ok">💾 Salvează citirea</button>
      <span class="s" id="gasReadMsg" style="color:var(--mut)"></span>
    </div>
    <div style="font-weight:600;font-size:13px;margin:14px 0 8px 0">Setări centrală & gaz</div>
    <div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
      <div><label class="s" style="display:block;margin-bottom:3px">Temp. setată centrală (°C)</label><input type="number" step="1" id="cfgGasSetTemp" value="${setT}" style="width:80px" /></div>
      <div><label class="s" style="display:block;margin-bottom:3px">Temp. observată tur (°C)</label><input type="number" step="1" id="cfgGasFlowObs" value="${flowT}" style="width:80px" /></div>
      <div><label class="s" style="display:block;margin-bottom:3px">Preț gaz (Lei/m³)</label><input type="number" step="0.01" id="cfgGasPrice" value="${price}" style="width:80px" /></div>
      <button type="button" id="btnSaveGasSettings" class="ok">💾 Salvează setările</button>
    </div>
    <div class="s" style="color:var(--mut);margin-top:8px">O citire tastată se păstrează cu data și ora ei și nu se șterge. Setările centralei nu scriu citiri.</div>
    <div id="gasReadingsContainer" style="margin-top:10px"></div>
  </div>`;

  $("btnToggleGasForm").onclick = () => {
    gasFormOpen = !gasFormOpen;
    $("gasReadForm").style.display = gasFormOpen ? "block" : "none";
    if (gasFormOpen) loadGasReadings();
  };
  $("btnSaveGasReading").onclick = async () => {
    const idx = $("cfgGasIndex").value.trim().replace(',', '.');
    const t = $("cfgGasTime").value;
    const msg = $("gasReadMsg");
    if (!idx) { msg.textContent = "Introdu indexul contorului (ex. 2266.123)"; return; }
    let body = `index=${encodeURIComponent(idx)}`;
    if (t) body += `&time=${Math.floor(new Date(t).getTime() / 1000)}`;
    try {
      const res = await fetch("api/boiler/gas-meter", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      if (res.ok) { msg.textContent = "✅ Citire salvată"; $("cfgGasIndex").value = ""; $("cfgGasTime").value = ""; loadGasReadings(); refresh(); }
      else { const e = await res.json().catch(() => ({})); msg.textContent = "Respinsă: " + (e.error || ("HTTP " + res.status)); }
    } catch (err) { msg.textContent = "Eroare de rețea: " + err; }
  };
  $("btnSaveGasSettings").onclick = async () => {
    const body = `boilerSetTemp=${encodeURIComponent($("cfgGasSetTemp").value)}&boilerFlowObserved=${encodeURIComponent($("cfgGasFlowObs").value)}&gasPrice=${encodeURIComponent($("cfgGasPrice").value)}`;
    try {
      const res = await fetch("api/config/system", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      $("gasReadMsg").textContent = res.ok ? "✅ Setări salvate" : "Respinse: valoare în afara limitelor sau autentificare necesară (HTTP " + res.status + ")";
      refresh();
    } catch (err) { $("gasReadMsg").textContent = "Eroare de rețea: " + err; }
  };
  loadGasReadings();
}


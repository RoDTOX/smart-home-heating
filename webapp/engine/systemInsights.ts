import { computeHeatUpEta, formatDurationRo } from './heatingEngine';
import type { HeatingSystemState, ZoneState } from './types';

export type InsightSeverity = 'action' | 'watch' | 'tip' | 'positive';
export type InsightCategory =
  | 'thermal'
  | 'hydraulic'
  | 'window'
  | 'comfort'
  | 'efficiency'
  | 'sensor'
  | 'system';

export interface SystemInsight {
  id: string;
  severity: InsightSeverity;
  category: InsightCategory;
  badge?: string;
  title: string;
  detail: string;
  checks?: string[];
  priority: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface InsightStabilityEntry {
  insight: SystemInsight;
  lastSeenMs: number;
}

const INSIGHT_STABILITY_KEY_PREFIX = 'shh-insights-stable-v1:';
const DEFAULT_INSIGHT_HOLD_MS = 10 * 60 * 1000;

/**
 * Prevents borderline suggestions from popping in and out across refreshes/jitter.
 * Non-positive insights stay visible for up to `holdMs` (default 10 min) unless
 * replaced by the same id or cleared when switching to a stale state.
 */
export function stabilizeSystemInsights(
  current: SystemInsight[],
  prevEntries: InsightStabilityEntry[],
  nowMs: number,
  holdMs = DEFAULT_INSIGHT_HOLD_MS,
): { items: SystemInsight[]; nextEntries: InsightStabilityEntry[] } {
  if (current.length === 1 && current[0].id === 'stale') {
    return { items: current, nextEntries: prevEntries };
  }

  const currentIds = new Set(current.map((i) => i.id));
  const currentHasAlert = current.some((i) => i.severity === 'action' || i.severity === 'watch');
  const currentHasSlow = current.some((i) => i.id.startsWith('slow-zone'));
  const currentHasLongWin = current.some((i) => i.id.startsWith('window-long'));
  const currentHasAnyActiveWin = current.some((i) => i.id.startsWith('window-active'));
  const retained: InsightStabilityEntry[] = [];

  for (const entry of prevEntries) {
    const eid = entry.insight.id;
    if (currentIds.has(eid)) continue;
    if (entry.insight.severity === 'positive' || eid === 'stale') continue;
    // PB-153: never hold cleared window-active alerts in the 10-min cache (avoids ghost overlap with window-long)
    if (eid.startsWith('window-active')) continue;
    // Drop old single/grouped cards from the same family when replaced by current card(s)
    if (currentHasSlow && eid.startsWith('slow-zone')) continue;
    if (currentHasLongWin && eid.startsWith('window-long')) continue;
    if (eid.startsWith('window-long') && currentHasAnyActiveWin) {
      if (currentIds.has('window-active-multi')) continue;
      const zid = eid.replace('window-long-', '');
      if (currentIds.has(`window-active-${zid}`)) continue;
    }
    if (nowMs - entry.lastSeenMs >= 0 && nowMs - entry.lastSeenMs <= holdMs) {
      retained.push(entry);
    }
  }

  const freshEntries: InsightStabilityEntry[] = current
    .filter((i) => i.severity !== 'positive' && i.id !== 'stale')
    .map((insight) => ({ insight, lastSeenMs: nowMs }));

  const mergedItems: SystemInsight[] = [...current];
  if (retained.length > 0) {
    // Drop `system-optimal` if we are still holding an action/watch insight
    const retainedHasAlert = retained.some(
      (e) => e.insight.severity === 'action' || e.insight.severity === 'watch',
    );
    if (retainedHasAlert && !currentHasAlert) {
      const optIdx = mergedItems.findIndex((i) => i.id === 'system-optimal');
      if (optIdx >= 0) mergedItems.splice(optIdx, 1);
    }
    for (const r of retained) {
      mergedItems.push(r.insight);
    }
  }

  const seen = new Set<string>();
  const items = mergedItems
    .sort((a, b) => b.priority - a.priority)
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });

  return {
    items,
    nextEntries: [...freshEntries, ...retained],
  };
}

export function loadInsightStabilityCache(deviceKey: string): InsightStabilityEntry[] {
  try {
    const raw = sessionStorage.getItem(`${INSIGHT_STABILITY_KEY_PREFIX}${deviceKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is InsightStabilityEntry =>
        Boolean(x) &&
        typeof x === 'object' &&
        typeof (x as InsightStabilityEntry).lastSeenMs === 'number' &&
        Boolean((x as InsightStabilityEntry).insight?.id),
    );
  } catch {
    return [];
  }
}

export function saveInsightStabilityCache(deviceKey: string, entries: InsightStabilityEntry[]): void {
  try {
    sessionStorage.setItem(`${INSIGHT_STABILITY_KEY_PREFIX}${deviceKey}`, JSON.stringify(entries));
  } catch {
    // ignore storage quota / privacy mode
  }
}

function matchesDtcZone(zone: ZoneState, code: string, state: HeatingSystemState): boolean {
  return state.dtcs.some(
    (d) =>
      d.active &&
      d.code === code &&
      (d.zoneId === zone.id ||
        (Array.isArray(d.zoneIds) && d.zoneIds.includes(zone.id)) ||
        (d.freezeFrame ? d.freezeFrame.includes(zone.name) : false)),
  );
}

/**
 * Deterministic internal advisor producing actionable Romanian feedback
 * strictly from real telemetry (no invented readings or placeholders).
 */
export function computeSystemInsights(
  state: HeatingSystemState,
  stale = false,
): SystemInsight[] {
  if (stale) {
    return [
      {
        id: 'stale',
        severity: 'watch',
        category: 'system',
        badge: 'Conexiune',
        title: 'Feedback indisponibil temporar',
        detail:
          'Placa nu a trimis date live recente. Sugestiile se actualizează automat la reconectare.',
        priority: 100,
      },
    ];
  }

  const insights: SystemInsight[] = [];
  const enabledOnlineZones = state.zones.filter((z) => z.enabled && z.sensorOnline);
  const slowZoneIds = new Set<number>();
  const nowSec = Date.now() / 1000;
  const round2 = (v: number) => Math.round(v * 100) / 100;

  // Rule 1 — Slow heat-up / stagnation per enabled online zone (grouped when 2+ zones match, PB-153)
  // Skip zones that already have an active DTC-202 so Stare sistem owns that fault without duplication.
  // Suppress false positives during house-wide setback/Away recovery (runtimeTodaySec includes overnight cycles).
  const recoveryZones = enabledOnlineZones.filter((z) => round2(z.targetTemp - z.currentTemp) >= 1.5);
  const currentBurnSec = state.boiler.currentBurnSec ?? 0;
  const isHouseRecovery =
    enabledOnlineZones.length >= 2 &&
    recoveryZones.length === enabledOnlineZones.length &&
    currentBurnSec < 7200;

  interface SlowZoneMatch {
    zone: ZoneState;
    stagnating: boolean;
  }
  const slowMatches: SlowZoneMatch[] = [];

  for (const zone of enabledOnlineZones) {
    if (zone.windowOpen) continue;
    const hasDtc202 = matchesDtcZone(zone, 'DTC-202', state);
    if (hasDtc202) {
      slowZoneIds.add(zone.id);
      continue;
    }
    const delta = round2(zone.targetTemp - zone.currentTemp);
    if (delta < 0.3) continue;

    const eta = computeHeatUpEta(zone, state.weather.temp);
    if (isHouseRecovery) {
      if (!(eta.stagnating && currentBurnSec >= 3600)) continue;
    } else if (delta >= 1.5) {
      // Deep individual recovery (slab inertia takes 3-8h): require stagnation or >=2h continuous burn
      if (!eta.stagnating && !(zone.duty >= 0.85 && currentBurnSec >= 7200)) continue;
    } else {
      const hasEnoughRunForSlow = zone.runtimeTodaySec >= 7200 || currentBurnSec >= 7200;
      const isLongHighDuty =
        zone.duty >= 0.85 &&
        ((eta.minutes >= 180 && hasEnoughRunForSlow) || zone.runtimeTodaySec >= 10800);
      const isLongUnderTarget = zone.runtimeTodaySec >= 14400;
      if (!eta.stagnating && !isLongHighDuty && !isLongUnderTarget) {
        continue;
      }
    }

    slowZoneIds.add(zone.id);
    slowMatches.push({ zone, stagnating: eta.stagnating });
  }

  if (slowMatches.length === 1) {
    const { zone, stagnating } = slowMatches[0];
    const detailParts = [`${zone.currentTemp.toFixed(1)}° → ${zone.targetTemp.toFixed(1)}°`];
    if (zone.runtimeTodaySec > 0) {
      detailParts.push(`${formatDurationRo(zone.runtimeTodaySec)} azi`);
    }
    if (state.weather.valid) {
      detailParts.push(`afară ${state.weather.temp.toFixed(1)}°C`);
    }

    const checks = [
      'Verifică geam întredeschis, ușă spre hol rece sau curenți de aer',
      'Verifică debitmetrul circuitului pe distribuitor și cursa actuatorului',
      state.weather.valid && state.weather.temp <= 2
        ? 'La temperaturi scăzute afară, crește ușor temperatura turului la centrală (+2–3°C)'
        : 'Verifică echilibrarea hidraulică sau temperatura setată pe turul centralei',
    ];

    insights.push({
      id: `slow-zone-${zone.id}`,
      severity: 'action',
      category: 'thermal',
      badge: `Z${zone.id} · ${zone.name}`,
      title: stagnating
        ? `Z${zone.id} (${zone.name}) stagnează sub țintă`
        : `Z${zone.id} (${zone.name}) încălzește lent`,
      detail: `${detailParts.join(' · ')}. Camera câștigă greu temperatură în raport cu timpul de funcționare.`,
      checks,
      priority: 95,
    });
  } else if (slowMatches.length >= 2) {
    const names = slowMatches.map((m) => `Z${m.zone.id}`).join(', ');
    const allStagnating = slowMatches.every((m) => m.stagnating);
    const perZone = slowMatches
      .map((m) => `Z${m.zone.id}: ${m.zone.currentTemp.toFixed(1)}°→${m.zone.targetTemp.toFixed(1)}°`)
      .join(' · ');
    const outdoorPart = state.weather.valid ? ` · afară ${state.weather.temp.toFixed(1)}°C` : '';
    const checks = [
      'Verifică geamuri întredeschise sau uși spre hol rece',
      'Verifică debitmetrele și cursa actuatoarelor pe distribuitor',
      state.weather.valid && state.weather.temp <= 2
        ? 'La temperaturi scăzute afară, crește ușor temperatura turului la centrală (+2–3°C)'
        : 'Verifică echilibrarea hidraulică sau temperatura setată pe turul centralei',
    ];

    insights.push({
      id: 'slow-zones',
      severity: 'action',
      category: 'thermal',
      badge: names,
      title: allStagnating
        ? `${names} stagnează sub țintă`
        : `${names} încălzesc lent`,
      detail: `${perZone}${outdoorPart}. Camerele câștigă greu temperatură în raport cu timpul de funcționare.`,
      checks,
      priority: 95,
    });
  }

  // Rule 2 — Hydraulic imbalance across zones (skip zones already reported by Rule 1)
  if (enabledOnlineZones.length >= 2) {
    const satisfied = enabledOnlineZones.filter((z) => round2(z.targetTemp - z.currentTemp) <= 0.1);
    if (satisfied.length > 0) {
      const medianOtherRuntimeSec = median(satisfied.map((z) => z.runtimeTodaySec));
      const baselineSec = Math.max(1800, medianOtherRuntimeSec);
      for (const zone of enabledOnlineZones) {
        if (slowZoneIds.has(zone.id)) continue;
        const delta = round2(zone.targetTemp - zone.currentTemp);
        if (zone.runtimeTodaySec >= 10800 && delta >= 0.2 && zone.runtimeTodaySec >= 2.2 * baselineSec) {
          const fasterNames = satisfied.map((z) => `Z${z.id}`).join(', ');
          insights.push({
            id: `hydraulic-${zone.id}`,
            severity: 'action',
            category: 'hydraulic',
            badge: `Z${zone.id} · Hidraulic`,
            title: `Dezechilibru hidraulic pe Z${zone.id} (${zone.name})`,
            detail: `A funcționat ${formatDurationRo(zone.runtimeTodaySec)} azi, mult peste ${fasterNames} (deja la țintă, mediană ${formatDurationRo(Math.round(medianOtherRuntimeSec))}). Crește ușor debitmetrul pe Z${zone.id} sau redu puțin buclele care se încălzesc cel mai repede.`,
            priority: 82,
          });
        }
      }
    }
  }

  // Rule 3 — Active open window or recent prolonged airing (grouped when 2+ zones match, PB-153)
  const activeWinZones = state.zones.filter(
    (z) => z.enabled && (z.windowOpen || z.windowDetected),
  );
  const activeWinIds = new Set(activeWinZones.map((z) => z.id));
  const longWinZones = state.zones.filter(
    (z) =>
      z.enabled &&
      !activeWinIds.has(z.id) &&
      z.lastWindowEpoch &&
      nowSec - z.lastWindowEpoch >= 0 &&
      nowSec - z.lastWindowEpoch < 21600 &&
      (z.lastWindowDurationSec ?? 0) >= 1200,
  );

  if (activeWinZones.length === 1) {
    const zone = activeWinZones[0];
    insights.push({
      id: `window-active-${zone.id}`,
      severity: 'watch',
      category: 'window',
      badge: `Z${zone.id} · ${zone.name}`,
      title: `Geam deschis detectat în Z${zone.id} (${zone.name})`,
      detail: zone.windowOpen
        ? 'Vana camerei este pusă temporar pe pauză pentru a evita pierderile de căldură.'
        : `Scădere bruscă de temperatură detectată. La încălzirea în pardoseală, vana se oprește doar dacă geamul rămâne deschis peste ${state.params.windowFloorPauseMin} min.`,
      priority: 88,
    });
  } else if (activeWinZones.length >= 2) {
    const names = activeWinZones.map((z) => `Z${z.id}`).join(', ');
    const anyPaused = activeWinZones.some((z) => z.windowOpen);
    insights.push({
      id: 'window-active-multi',
      severity: 'watch',
      category: 'window',
      badge: `${names} · Geam`,
      title: `Geam deschis detectat (${names})`,
      detail: anyPaused
        ? 'Vanele afectate sunt puse temporar pe pauză sau în alertă pentru a limita pierderile de căldură.'
        : `Scădere bruscă de temperatură detectată. La încălzirea în pardoseală, vanele se opresc doar dacă geamul rămâne deschis peste ${state.params.windowFloorPauseMin} min.`,
      priority: 88,
    });
  }

  if (longWinZones.length === 1) {
    const zone = longWinZones[0];
    const mins = Math.round((zone.lastWindowDurationSec ?? 0) / 60);
    insights.push({
      id: `window-long-${zone.id}`,
      severity: 'tip',
      category: 'window',
      badge: `Z${zone.id} · Aerisire`,
      title: `Aerisire lungă în Z${zone.id} (${zone.name})`,
      detail: `Ultima aerisire a durat ~${mins} min. Peste 15–20 min se răcește șapa pardoselii și crește consumul de recuperare — recomandat 5–10 min de aerisire intensă.`,
      priority: 55,
    });
  } else if (longWinZones.length >= 2) {
    const names = longWinZones.map((z) => `Z${z.id}`).join(', ');
    const durations = longWinZones
      .map((z) => `Z${z.id}: ~${Math.round((z.lastWindowDurationSec ?? 0) / 60)} min`)
      .join(' · ');
    insights.push({
      id: 'window-long-multi',
      severity: 'tip',
      category: 'window',
      badge: `${names} · Aerisire`,
      title: `Aerisire prelungită (${names})`,
      detail: `Ultimele aerisiri: ${durations}. Peste 15–20 min se răcește șapa pardoselii și crește consumul — recomandat 5–10 min de aerisire intensă.`,
      priority: 55,
    });
  }

  // Rule 4 — Cold snap advisory (stable across TPI pauses)
  if (
    state.weather.valid &&
    state.weather.temp <= 0 &&
    enabledOnlineZones.some((z) => z.duty >= 0.85 || z.runtimeTodaySec >= 14400)
  ) {
    insights.push({
      id: 'cold-snap',
      severity: 'watch',
      category: 'efficiency',
      badge: 'Meteo',
      title: `Ger afară (${state.weather.temp.toFixed(1)}°C)`,
      detail:
        'Pierderile termice cresc accentuat sub 0°C. Dacă camerele ating greu ținta, o creștere de +2–3°C pe turul centralei scurtează ciclurile lungi de ardere.',
      priority: 70,
    });
  }

  // Note: BLE battery/signal and Wi-Fi RSSI alerts are intentionally owned solely by
  // Stare sistem (debounced DTC-102 / DTC-105 / DTC-401) to prevent duplicate cards and RSSI jitter flicker.

  // Rule 6 — Manual boost forgotten
  for (const zone of state.zones) {
    if (!zone.enabled || !zone.isBoost) continue;
    const boostDelta = round2(zone.targetTemp - zone.scheduleTarget);
    if (boostDelta >= 1.0) {
      insights.push({
        id: `manual-boost-${zone.id}`,
        severity: 'tip',
        category: 'efficiency',
        badge: `Z${zone.id} · Manual`,
        title: `Țintă ridicată manual pe Z${zone.id} (${zone.name})`,
        detail: `${zone.targetTemp.toFixed(1)}° față de ${zone.scheduleTarget.toFixed(1)}° în program (+${boostDelta.toFixed(1)}°). Fiecare +1°C adaugă ~6–7% la consumul de gaz.`,
        priority: 62,
      });
    }
  }

  // Rule 7 — Gas calibration missing
  if (!state.gas.calibrated && state.gas.readings.length < 2 && state.boiler.totalSec > 3600) {
    insights.push({
      id: 'gas-calibration',
      severity: 'tip',
      category: 'efficiency',
      badge: 'Gaz',
      title: 'Calibrează consumul real de gaz',
      detail: `Estimările folosesc debitul nominal (${state.params.gasFlameRate} m³/h). Introdu 2 citiri de contor (seara și dimineața) în Consum gaz pentru calcul exact și separare ACM.`,
      priority: 52,
    });
  }

  // Rule 8 — Daily consumption spike
  if (state.gas.yesterdayM3 >= 1.5 && state.gas.todayM3 > state.gas.yesterdayM3 * 1.35) {
    const pct = Math.round(((state.gas.todayM3 - state.gas.yesterdayM3) / state.gas.yesterdayM3) * 100);
    insights.push({
      id: 'gas-spike',
      severity: 'watch',
      category: 'efficiency',
      badge: 'Gaz',
      title: `Consum mai ridicat azi (+${pct}% față de ieri)`,
      detail: `${state.gas.todayM3.toFixed(2)} m³ azi față de ${state.gas.yesterdayM3.toFixed(2)} m³ ieri. Verifică dacă temperaturile exterioare au scăzut sau dacă o zonă încălzește în plus.`,
      priority: 66,
    });
  }

  // Rule 9 — Indoor humidity comfort
  const humidZones = enabledOnlineZones.filter((z) => z.humidity > 0);
  const dryZones = humidZones.filter((z) => z.humidity < 35);
  if (dryZones.length > 0) {
    const minHum = Math.round(Math.min(...dryZones.map((z) => z.humidity)));
    const names = dryZones.map((z) => `Z${z.id}`).join(', ');
    insights.push({
      id: 'humidity-low',
      severity: 'tip',
      category: 'comfort',
      badge: `Confort · ${names}`,
      title: `Aer uscat în casă (${minHum}%)`,
      detail:
        'Umiditatea sub 35% face aerul să se simtă mai rece și poate irita căile respiratorii. Ideal este între 40–55%.',
      priority: 48,
    });
  }
  const wetZones = humidZones.filter((z) => z.humidity > 65);
  if (wetZones.length > 0) {
    const maxHum = Math.round(Math.max(...wetZones.map((z) => z.humidity)));
    const names = wetZones.map((z) => `Z${z.id}`).join(', ');
    insights.push({
      id: 'humidity-high',
      severity: 'tip',
      category: 'comfort',
      badge: `Confort · ${names}`,
      title: `Umiditate ridicată (${maxHum}%)`,
      detail:
        'Peste 65% crește riscul de condens și mucegai. Recomandat aerisire scurtă în curent pentru reîmprospătarea aerului.',
      priority: 48,
    });
  }

  // Rule 10 — Schedule disabled with high constant targets
  const enabledZones = state.zones.filter((z) => z.enabled);
  if (
    !state.schedule.enabled &&
    !state.schedule.away &&
    enabledZones.length > 0 &&
    enabledZones.every((z) => z.targetTemp >= 22.5)
  ) {
    insights.push({
      id: 'schedule-off-high',
      severity: 'tip',
      category: 'efficiency',
      badge: 'Program',
      title: 'Program orar dezactivat',
      detail:
        'Toate camerele mențin ≥ 22.5°C continuu. Activarea unui program cu reducere de noapte (-0.5°C…-1°C) economisește gaz fără pierdere de confort.',
      priority: 42,
    });
  }

  // Rule 11 — Healthy positive baseline (only when no action/watch items and no active danger/warn DTCs)
  const hasActionOrWatch = insights.some((i) => i.severity === 'action' || i.severity === 'watch');
  const hasActiveDtc = state.dtcs.some(
    (d) => d.active && (d.severity === 'danger' || d.severity === 'warn'),
  );
  if (!hasActionOrWatch && !hasActiveDtc) {
    const onTargetCount = enabledOnlineZones.filter((z) => round2(z.targetTemp - z.currentTemp) <= 0.2).length;
    const calSuffix = state.gas.calibrated ? ' Consumul de gaz este calibrat real.' : '';
    const detail =
      enabledOnlineZones.length === 0
        ? `Nu sunt semnalate anomalii termice sau de eficiență.${calSuffix}`
        : onTargetCount === enabledOnlineZones.length
          ? `Toate cele ${enabledOnlineZones.length} zone active sunt la țintă, fără anomalii.${calSuffix}`
          : onTargetCount === 0
            ? `Încălzire în curs, fără anomalii termice sau de eficiență.${calSuffix}`
            : `${onTargetCount}/${enabledOnlineZones.length} zone active sunt deja la țintă, fără anomalii.${calSuffix}`;
    insights.push({
      id: 'system-optimal',
      severity: 'positive',
      category: 'system',
      badge: 'Echilibrat',
      title: 'Sistem echilibrat și eficient',
      detail,
      priority: 100,
    });
  }

  // Deduplicate by id and sort descending by priority
  const seen = new Set<string>();
  return insights
    .sort((a, b) => b.priority - a.priority)
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
}

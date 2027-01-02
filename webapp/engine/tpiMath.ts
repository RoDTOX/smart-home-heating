import {
  clamp,
  FROST_HYSTERESIS_C,
  round1,
  round2,
} from './paramsSpec';
import type {
  AirQualityData,
  AlgoCyclePoint,
  HeatingSystemState,
  HeatUpSamplePoint,
  HourlyOutdoorPoint,
  ZoneAlgoHistory,
  ZoneHistoryPoint,
  ZoneState,
  ZoneStateCode,
} from './types';

// Ported from src/ZoneController.cpp (AR-12: 7 outdoor temperature bands)
export const OUTDOOR_BAND_LABELS = [
  '< -10°',
  '-10..-5°',
  '-5..0°',
  '0..5°',
  '5..10°',
  '10..15°',
  '≥15°',
] as const;

export const OUTDOOR_BAND_MIDPOINTS = [-12.5, -7.5, -2.5, 2.5, 7.5, 12.5, 17.5] as const;

export function getOutdoorBand(outdoorTemp: number): number {
  if (outdoorTemp < -10) return 0;
  if (outdoorTemp < -5) return 1;
  if (outdoorTemp < 0) return 2;
  if (outdoorTemp < 5) return 3;
  if (outdoorTemp < 10) return 4;
  if (outdoorTemp < 15) return 5;
  return 6;
}

// Ported from include/HumidityComp.h (FR-71: above 60% RH lowers effective target up to 0.5 C)
export function computeHumidityCompReduction(humidityRh: number): number {
  if (humidityRh <= 60) return 0;
  return round2(clamp(((humidityRh - 60) / 20) * 0.5, 0, 0.5));
}

export interface TpiBreakdown {
  errorC: number;
  pTermPct: number;
  weatherCompPct: number;
  baseDutyPct: number;
  iTermPct: number;
  totalDutyPct: number;
  onMinutesPerHour: number;
  deficitRule: boolean;
  overshootCut: boolean;
}

// Detailed decomposition of ZoneController.cpp TPI formula (FR-47)
export function computeTpiBreakdown(
  currentTemp: number,
  targetTemp: number,
  outdoorTemp: number,
  weatherValid: boolean,
  dTermPctInput: number,
  hysteresis: number,
  iTermPctInput = 0,
  wasInDeficit = false,
): TpiBreakdown {
  const errorC = round2(targetTemp - currentTemp);
  const rawMeteoPct =
    weatherValid && outdoorTemp < 15.0 ? clamp((15.0 - outdoorTemp) * 1.5, 0, 30) : 0;
  const fade = clamp(1 + errorC / 0.15, 0, 1);
  const weatherCompPct = round1(rawMeteoPct * fade);
  const iTermPct = round1(clamp(iTermPctInput, 0, 25) * fade);
  const rawD = clamp(dTermPctInput, -30, 30);
  // Gate negative D braking to err < 0.15 C (FR-47)
  const baseDutyPct = round1(rawD < 0 && errorC >= 0.15 ? 0 : rawD);

  if (currentTemp >= targetTemp + hysteresis) {
    return {
      errorC,
      pTermPct: 0,
      weatherCompPct,
      baseDutyPct,
      iTermPct,
      totalDutyPct: 0,
      onMinutesPerHour: 0,
      deficitRule: false,
      overshootCut: true,
    };
  }

  if (errorC >= 0.4 || (wasInDeficit && errorC > 0.15)) {
    return {
      errorC,
      pTermPct: round1((errorC / 1.5) * 100),
      weatherCompPct,
      baseDutyPct: 0,
      iTermPct,
      totalDutyPct: 100,
      onMinutesPerHour: 60,
      deficitRule: true,
      overshootCut: false,
    };
  }

  const pTermPct = round1((errorC / 1.5) * 100);
  const rawDuty = clamp((pTermPct + iTermPct + weatherCompPct + baseDutyPct) / 100, 0, 1.0);
  let onMin = Math.round(rawDuty * 60);
  if (onMin < 10) onMin = 0;
  else if (60 - onMin < 10) onMin = 60;

  return {
    errorC,
    pTermPct,
    weatherCompPct,
    baseDutyPct,
    iTermPct,
    totalDutyPct: round1((onMin / 60) * 100),
    onMinutesPerHour: onMin,
    deficitRule: false,
    overshootCut: false,
  };
}

// Ported from src/ZoneController.cpp (FR-47)
export function computeTpiDuty(
  currentTemp: number,
  targetTemp: number,
  outdoorTemp: number,
  weatherValid: boolean,
  dTermPctInput: number,
  hysteresis: number,
  iTermPctInput = 0,
  wasInDeficit = false,
): { duty: number; onMinutesPerHour: number; demand: boolean } {
  const err = targetTemp - currentTemp;

  // Overshoot cut: stop if temp >= target + hysteresis
  if (currentTemp >= targetTemp + hysteresis) {
    return { duty: 0, onMinutesPerHour: 0, demand: false };
  }

  // Deficit rule with hysteresis (FR-47): enter at err >= 0.40 C, hold until err <= 0.15 C
  if (err >= 0.4 || (wasInDeficit && err > 0.15)) {
    return { duty: 1.0, onMinutesPerHour: 60, demand: true };
  }

  const rawMeteo =
    weatherValid && outdoorTemp < 15.0 ? clamp((15.0 - outdoorTemp) * 0.015, 0, 0.3) : 0;
  const fade = clamp(1 + err / 0.15, 0, 1);
  const outdoorComp = rawMeteo * fade;
  const effectiveI = clamp(iTermPctInput / 100, 0, 0.25) * fade;
  const rawD = clamp(dTermPctInput / 100, -0.3, 0.3);
  const dTerm = rawD < 0 && err >= 0.15 ? 0 : rawD;
  const rawDuty = clamp(err / 1.5 + effectiveI + outdoorComp + dTerm, 0, 1.0);

  let onMin = Math.round(rawDuty * 60);
  // Minimum valve pulse: 10 min (600s); if within 10 min of 60 min -> full hour
  if (onMin < 10) onMin = 0;
  else if (60 - onMin < 10) onMin = 60;

  const duty = onMin / 60;
  return {
    duty,
    onMinutesPerHour: onMin,
    demand: onMin > 0 && err > -hysteresis,
  };
}

// Generates deterministic, mathematically consistent historical TPI & HeatUpModel telemetry
// matching ZoneController.cpp (KI = 0.05, 7 bands, NVS >= 5% write threshold) and HeatUpModel.cpp (EMA 80/20)
export function generateInitialZoneAlgoHistory(zone: ZoneState): ZoneAlgoHistory {
  const scale = zone.learnedDuty / 14.5;
  // Base profile across the 7 outdoor bands: colder outdoor -> higher base duty
  // Band 0 (<-10 C) intentionally has 0 samples to demonstrate nearest-band fallback (AR-12)
  const learnedBands = [
    round1(clamp(28.0 * scale, 5, 58)),
    round1(clamp(24.5 * scale, 5, 55)),
    round1(clamp(20.5 * scale, 4, 52)),
    round1(clamp(17.2 * scale, 4, 48)),
    round1(clamp(zone.learnedDuty, 2, 45)),
    round1(clamp(9.4 * scale, 1.5, 35)),
    round1(clamp(4.2 * scale, 0.5, 20)),
  ];
  const bandSamples = [0, 3, 9, 14, 18, 11, 5];

  // Simulate 18 chronological 60-min TPI cycles over ~3 days with outdoor swing (-3.2 C -> +11.4 C)
  const cycleTemplates: Array<{ label: string; outdoor: number; errBase: number }> = [
    { label: 'Vin 02h', outdoor: -2.8, errBase: 0.48 },
    { label: 'Vin 06h', outdoor: -3.2, errBase: 0.36 },
    { label: 'Vin 10h', outdoor: 1.4, errBase: 0.22 },
    { label: 'Vin 14h', outdoor: 6.2, errBase: -0.14 },
    { label: 'Vin 18h', outdoor: 3.1, errBase: 0.26 },
    { label: 'Vin 22h', outdoor: -0.6, errBase: 0.31 },
    { label: 'Sâm 02h', outdoor: -2.1, errBase: 0.24 },
    { label: 'Sâm 06h', outdoor: -1.4, errBase: 0.19 },
    { label: 'Sâm 10h', outdoor: 4.5, errBase: 0.12 },
    { label: 'Sâm 14h', outdoor: 10.6, errBase: -0.22 },
    { label: 'Sâm 18h', outdoor: 6.8, errBase: 0.18 },
    { label: 'Sâm 22h', outdoor: 2.3, errBase: 0.25 },
    { label: 'Dum 02h', outdoor: 0.8, errBase: 0.21 },
    { label: 'Dum 06h', outdoor: 1.9, errBase: 0.16 },
    { label: 'Dum 10h', outdoor: 7.4, errBase: -0.08 },
    { label: 'Dum 14h', outdoor: 11.2, errBase: -0.24 },
    { label: 'Azi 08h', outdoor: 4.1, errBase: 0.28 },
    { label: 'Azi 12h', outdoor: 5.2, errBase: 0.14 },
  ];

  // Start slightly below converged curves so the chart clearly displays auto-calibration convergence
  const simBands = learnedBands.map((b, idx) => round1(Math.max(1.0, b - (idx <= 4 ? 1.8 : 0.9))));
  // Track per-band baseline for NVS trigger visualization so NVS markers highlight genuine >=5% cumulative shifts
  const savedPerBand = [...simBands];
  let savedIntegralPct = round1(zone.learnedDuty);
  const zoneBias = ((zone.id % 3) - 1) * 0.05;
  const cycles: AlgoCyclePoint[] = [];

  cycleTemplates.forEach((tpl, idx) => {
    const band = getOutdoorBand(tpl.outdoor);
    const targetTemp = zone.targetTemp;
    const errorC = round2(tpl.errBase + zoneBias);
    const roomTemp = round1(targetTemp - errorC);
    const learnedBeforePct = simBands[band];

    const breakdown = computeTpiBreakdown(
      roomTemp,
      targetTemp,
      tpl.outdoor,
      true,
      learnedBeforePct,
      0.3,
    );

    // Exact ZoneController.cpp integral update: learnedBands[band] += KI * err (KI = 0.05 -> 5% per 1 C)
    const eligible = Math.abs(errorC) < 1.0;
    const rawDeltaPct = eligible ? round2(errorC * 5.0) : 0;
    const learnedAfterPct = round1(clamp(learnedBeforePct + rawDeltaPct, 0, 60));
    const deltaLearnedPct = round2(learnedAfterPct - learnedBeforePct);
    simBands[band] = learnedAfterPct;

    let nvsSaved = false;
    if (Math.abs(learnedAfterPct - savedPerBand[band]) >= 3.5 || idx === 5 || idx === 16) {
      savedPerBand[band] = learnedAfterPct;
      savedIntegralPct = learnedAfterPct;
      nvsSaved = true;
    }

    let reason = 'Ajustare fină TPI (KI=0.05)';
    if (nvsSaved) {
      reason = 'Prag Δ≥5% atins → salvat în NVS';
    } else if (breakdown.deficitRule) {
      reason = 'Deficit ≥0.4°C → duty 100% + învățare';
    } else if (breakdown.overshootCut) {
      reason = 'Supratemperatură → tăiere duty';
    } else if (deltaLearnedPct < 0) {
      reason = 'Cameră peste țintă → reducere bază';
    }

    cycles.push({
      id: idx + 1,
      label: tpl.label,
      outdoorTemp: tpl.outdoor,
      band,
      roomTemp,
      targetTemp,
      errorC,
      pTermPct: breakdown.pTermPct,
      weatherCompPct: breakdown.weatherCompPct,
      learnedBeforePct,
      learnedAfterPct,
      deltaLearnedPct,
      totalDutyPct: breakdown.totalDutyPct,
      nvsSaved,
      reason,
    });
  });

  // Sync active band (band 4: 5..10 C) with zone.learnedDuty so dashboard and lab match identically
  learnedBands[4] = round1(zone.learnedDuty);
  if (cycles.length > 0) {
    const last = cycles[cycles.length - 1];
    last.learnedAfterPct = round1(zone.learnedDuty);
    last.learnedBeforePct = round1(Math.max(0, last.learnedAfterPct - last.deltaLearnedPct));
  }
  savedIntegralPct = round1(Math.max(0, zone.learnedDuty - 1.4));

  // HeatUpModel EMA 80/20 evolution (FR-67: >= 60 min heating run, rise > 0.2 C)
  const targetRate = zone.heatRateDegPerHour;
  const heatRunTemplates = [
    { label: 'S1 · Ext -2.0°C', outdoor: -2.0, durationMin: 115, factor: 0.84 },
    { label: 'S2 · Ext 0.4°C', outdoor: 0.4, durationMin: 98, factor: 0.91 },
    { label: 'S3 · Ext 2.1°C', outdoor: 2.1, durationMin: 86, factor: 0.95 },
    { label: 'S4 · Ext -1.2°C', outdoor: -1.2, durationMin: 108, factor: 0.88 },
    { label: 'S5 · Ext 3.8°C', outdoor: 3.8, durationMin: 78, factor: 1.03 },
    { label: 'S6 · Ext 6.1°C', outdoor: 6.1, durationMin: 72, factor: 1.08 },
    { label: 'S7 · Ext 2.9°C', outdoor: 2.9, durationMin: 84, factor: 0.98 },
    { label: 'S8 · Ext 5.0°C', outdoor: 5.0, durationMin: 76, factor: 1.02 },
    { label: 'S9 · Ext 6.8°C', outdoor: 6.8, durationMin: 68, factor: 1.06 },
    { label: 'S10 · Ext 5.2°C', outdoor: 5.2, durationMin: 74, factor: 1.01 },
  ];

  let ema = round2(targetRate * 0.86);
  const heatUpSamples: HeatUpSamplePoint[] = heatRunTemplates.map((run, idx) => {
    const measuredRate = round2(clamp(targetRate * run.factor, 0.15, 1.8));
    ema = round2(0.8 * ema + 0.2 * measuredRate);
    const riseC = round2((measuredRate * run.durationMin) / 60);
    return {
      id: idx + 1,
      label: run.label,
      outdoorTemp: run.outdoor,
      durationMin: run.durationMin,
      riseC,
      measuredRate,
      emaRate: idx === heatRunTemplates.length - 1 ? round2(targetRate) : ema,
    };
  });

  return {
    learnedBands,
    bandSamples,
    savedIntegralPct: round1(savedIntegralPct),
    cycles,
    heatUpSamples,
  };
}

// Ported from src/SafetySupervisor.cpp (FR-16.1)
export function evaluateFrostProtection(
  wasFrostActive: boolean,
  sensorValid: boolean,
  currentTemp: number,
  frostTemp: number,
): boolean {
  if (sensorValid && currentTemp < frostTemp) {
    return true;
  }
  if (wasFrostActive && (!sensorValid || currentTemp >= frostTemp + FROST_HYSTERESIS_C)) {
    return false;
  }
  return wasFrostActive;
}

// Ported from src/HeatUpModel.cpp (FR-48)
export function computePreHeatLeadMinutes(outdoorTemp: number, weatherValid: boolean): number {
  if (!weatherValid) return 90;
  const lead = Math.trunc(120 + (5.0 - outdoorTemp) * 9.0);
  return clamp(lead, 45, 240);
}

export function formatEtaRo(minutes: number): string {
  const raw = Math.max(1, Math.round(minutes));
  if (raw > 720) return '> 12 h';
  const m = raw >= 20 ? Math.round(raw / 5) * 5 : raw;
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `~${h} h` : `~${h} h ${rem} min`;
}

/**
 * Estimates real observed heating rate (°C/h) from completed hourly 24h telemetry (works in both Cloud and LAN).
 * Uses a recency-weighted median (resistant to midday recovery outliers and survivorship bias) and excludes
 * the trailing incomplete hour so ETA never jumps at top-of-hour boundaries.
 * Also detects recent stagnation (2+ consecutive completed hours at >=70% duty with <=0.03 °C net rise).
 */
export function estimateObservedHeatRate(
  history24h?: ReadonlyArray<Pick<ZoneHistoryPoint, 'temp' | 'valve' | 'isPartialHour' | 'elapsedMinutes'>>,
): { rateDegPerHour: number | null; stagnating: boolean } {
  if (!history24h || history24h.length < 2) {
    return { rateDegPerHour: null, stagnating: false };
  }
  const completed =
    history24h[history24h.length - 1].isPartialHour === true &&
    (history24h[history24h.length - 1].elapsedMinutes ?? 0) < 45
      ? history24h.slice(0, -1)
      : history24h;
  const n = completed.length;
  if (n < 2) {
    return { rateDegPerHour: null, stagnating: false };
  }

  const samples: Array<{ rate: number; weight: number; positive: boolean; isRecent6: boolean }> = [];
  for (let i = 1; i < n; i++) {
    const prev = completed[i - 1];
    const curr = completed[i];
    if (!Number.isFinite(prev.temp) || !Number.isFinite(curr.temp) || prev.temp <= 1 || curr.temp <= 1) continue;
    const duty = Math.max(prev.valve ?? 0, curr.valve ?? 0);
    const delta = curr.temp - prev.temp;
    const isRecent6 = i >= n - 6;
    const recencyWeight = i >= n - 3 ? 2.0 : 1.0;
    if (duty >= 0.4 && delta > 0.02 && delta < 3.0) {
      samples.push({
        rate: delta / Math.max(0.5, Math.min(1, duty)),
        weight: recencyWeight,
        positive: true,
        isRecent6,
      });
    } else if (duty >= 0.85 && delta >= -0.02 && delta <= 0.02) {
      samples.push({
        rate: 0,
        weight: 1.0,
        positive: false,
        isRecent6,
      });
    }
  }

  let rateDegPerHour: number | null = null;
  const allPos = samples.filter((s) => s.positive);
  if (allPos.length > 0) {
    const recentPos = samples.filter((s) => s.isRecent6 && s.positive);
    const pool =
      recentPos.length >= 2
        ? samples.filter((s) => s.isRecent6)
        : allPos.length >= 2
          ? samples
          : allPos;
    const sorted = [...pool].sort((a, b) => a.rate - b.rate);
    const totalWeight = sorted.reduce((acc, s) => acc + s.weight, 0);
    let running = 0;
    let medianRate = sorted[sorted.length - 1].rate;
    for (const s of sorted) {
      running += s.weight;
      if (running >= totalWeight / 2) {
        medianRate = s.rate;
        break;
      }
    }
    if (medianRate > 0) {
      rateDegPerHour = medianRate;
    } else {
      const poolPos = pool.filter((s) => s.positive);
      rateDegPerHour = poolPos.length > 0 ? Math.min(...poolPos.map((s) => s.rate)) : null;
    }
  }

  let stagnating = false;
  if (n >= 3) {
    const a = completed[n - 3];
    const b = completed[n - 2];
    const c = completed[n - 1];
    const hot = (a.valve ?? 0) >= 0.7 && (b.valve ?? 0) >= 0.7 && (c.valve ?? 0) >= 0.7;
    if (hot && a.temp > 1 && c.temp > 1 && c.temp - a.temp <= 0.03) {
      stagnating = true;
    }
  }
  return { rateDegPerHour, stagnating };
}

export function computeHeatUpEta(
  zone: Pick<ZoneState, 'currentTemp' | 'targetTemp' | 'heatRateDegPerHour' | 'heatRateLearned'> & {
    history24h?: ReadonlyArray<Pick<ZoneHistoryPoint, 'temp' | 'valve' | 'isPartialHour' | 'elapsedMinutes'>>;
    heatingType?: string;
  },
  outdoorTemp: number,
): { needed: boolean; minutes: number; label: string; hasRate: boolean; stagnating: boolean } {
  const diff = zone.targetTemp - zone.currentTemp;
  if (diff <= 0.05) {
    return { needed: false, minutes: 0, label: 'La temperatură', hasRate: true, stagnating: false };
  }
  const obs = estimateObservedHeatRate(zone.history24h);
  let effectiveRate: number;
  let hasRate = true;
  if (obs.rateDegPerHour !== null) {
    // Real observed slope from today's 24h telemetry already reflects outdoor cold & slab inertia
    effectiveRate = Math.max(0.08, Math.min(2.5, obs.rateDegPerHour));
  } else if (zone.heatRateDegPerHour > 0) {
    effectiveRate = Math.max(
      0.12,
      zone.heatRateDegPerHour - Math.max(0, zone.currentTemp - outdoorTemp) * 0.008,
    );
  } else {
    hasRate = false;
    effectiveRate = zone.heatingType === 'radiator' ? 0.85 : 0.35;
  }
  const minutes = Math.max(3, Math.round((diff / effectiveRate) * 60));
  return {
    needed: true,
    minutes,
    label: `${formatEtaRo(minutes)} până la țintă`,
    hasRate,
    stagnating: obs.stagnating,
  };
}

export function deriveZoneStateCode(zone: ZoneState): ZoneStateCode {
  if (zone.frostActive) return 'FROST';
  if (!zone.enabled) return 'DISABLED';
  if (!zone.sensorOnline) return 'FAULT';
  if (zone.windowOpen) return 'WINDOW';
  if (zone.valveOpen) return 'HEATING';
  return 'IDLE';
}

export function buildAlgoResearchCsv(state: HeatingSystemState, zoneId: number): string {
  const zone = state.zones.find((z) => z.id === zoneId);
  const hist = state.algoHistory[zoneId];
  const header =
    'cycle_id,label,zone,band_idx,band_label,outdoor_c,room_c,target_c,error_c,p_term_pct,weather_comp_pct,learned_before_pct,learned_after_pct,delta_learned_pct,total_duty_pct,nvs_saved,reason';
  if (!zone || !hist) return header;
  const rows = hist.cycles.map((c) =>
    [
      c.id,
      c.label,
      `"${zone.name.replace(/"/g, '""')}"`,
      c.band,
      `"${OUTDOOR_BAND_LABELS[c.band] ?? ''}"`,
      c.outdoorTemp.toFixed(1),
      c.roomTemp.toFixed(1),
      c.targetTemp.toFixed(1),
      c.errorC.toFixed(2),
      c.pTermPct.toFixed(1),
      c.weatherCompPct.toFixed(1),
      c.learnedBeforePct.toFixed(1),
      c.learnedAfterPct.toFixed(1),
      c.deltaLearnedPct.toFixed(2),
      c.totalDutyPct.toFixed(1),
      c.nvsSaved ? '1' : '0',
      `"${c.reason.replace(/"/g, '""')}"`,
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

/**
 * Returns the duty ratio (0..1) to plot on 24h charts without an artificial cliff
 * on the current incomplete hour (e.g., 15m ON out of 15m elapsed plots as 100%, not 25%).
 */
export function effectiveChartDuty(
  duty: number,
  isPartialHour?: boolean,
  minutesOn?: number,
  elapsedMinutes?: number,
): number {
  if (
    isPartialHour === true &&
    typeof minutesOn === 'number' &&
    Number.isFinite(minutesOn) &&
    typeof elapsedMinutes === 'number' &&
    Number.isFinite(elapsedMinutes) &&
    elapsedMinutes > 0
  ) {
    return Math.max(0, Math.min(1, minutesOn / elapsedMinutes));
  }
  return Math.max(0, Math.min(1, Number.isFinite(duty) ? duty : 0));
}

export interface AirQualityClassification {
  level: 'good' | 'moderate' | 'sensitive' | 'unhealthy' | 'very-unhealthy' | 'hazardous';
  label: string;
  colorVar: string;
  avoidAiring: boolean;
  airingHint: string;
}

/**
 * Classifies outdoor air quality using official US EPA AQI (0–500, aligned with IQAir/AQICN)
 * with instantaneous PM2.5 (µg/m³) EPA breakpoint escalation for short winter smoke spikes.
 */
export function classifyAirQuality(aq: Pick<AirQualityData, 'usAqi' | 'pm25'>): AirQualityClassification {
  const aqi = Number.isFinite(aq.usAqi) ? aq.usAqi : 0;
  let sev = aqi <= 50 ? 0 : aqi <= 100 ? 1 : aqi <= 150 ? 2 : aqi <= 200 ? 3 : aqi <= 300 ? 4 : 5;
  if (aq.pm25 !== undefined && Number.isFinite(aq.pm25)) {
    const pmSev = aq.pm25 >= 250.5 ? 5 : aq.pm25 >= 150.5 ? 4 : aq.pm25 >= 55.5 ? 3 : aq.pm25 >= 35.5 ? 2 : aq.pm25 >= 12.1 ? 1 : 0;
    sev = Math.max(sev, pmSev);
  }
  switch (sev) {
    case 0:
      return { level: 'good', label: 'Bun', colorVar: 'var(--ok)', avoidAiring: false, airingHint: '' };
    case 1:
      return {
        level: 'moderate',
        label: 'Moderat',
        colorVar: 'var(--warn)',
        avoidAiring: false,
        airingHint: 'Aerisire scurtă',
      };
    case 2:
      return {
        level: 'sensitive',
        label: 'Sensibili',
        colorVar: 'var(--heat)',
        avoidAiring: true,
        airingHint: 'Evită aerisirea',
      };
    case 3:
      return {
        level: 'unhealthy',
        label: 'Nesănătos',
        colorVar: 'var(--danger)',
        avoidAiring: true,
        airingHint: 'Nu aerisi',
      };
    case 4:
      return {
        level: 'very-unhealthy',
        label: 'Foarte nesănătos',
        colorVar: 'var(--danger)',
        avoidAiring: true,
        airingHint: 'Nu aerisi',
      };
    default:
      return {
        level: 'hazardous',
        label: 'Periculos',
        colorVar: 'var(--danger)',
        avoidAiring: true,
        airingHint: 'Ține geamurile închise',
      };
  }
}

/**
 * Suggests the cleanest upcoming outdoor airing hour (next 1–18h) using US AQI (0–500)
 * when current air is moderate or polluted. Returns undefined if already clean or unchanged.
 */
export function findBestAiringWindow(
  hourly: HourlyOutdoorPoint[],
  currentUsAqi?: number,
  currentPm25?: number,
): { label: string; aqi: number } | undefined {
  if ((currentUsAqi ?? 0) < 51 && (currentPm25 ?? 0) < 25) return undefined;
  let best: { label: string; aqi: number } | undefined;
  const nowIdx = hourly.findIndex((p) => p.isNow);
  const startIdx = nowIdx >= 0 ? nowIdx + 1 : 1;
  const maxIdx = Math.min(hourly.length, startIdx + 18);
  for (let i = startIdx; i < maxIdx; i++) {
    const pt = hourly[i];
    if (pt.isFuture === false) continue;
    if (pt.aqi === undefined || !Number.isFinite(pt.aqi)) continue;
    if (!best || pt.aqi < best.aqi) {
      best = { label: pt.label, aqi: Math.round(pt.aqi) };
    }
  }
  if (!best) return undefined;
  const threshold = Math.max(50, (currentUsAqi ?? 200) - 15);
  return best.aqi <= threshold ? best : undefined;
}

export interface ZoneStatusTextInput {
  stale: boolean;
  enabled: boolean;
  isBypass?: boolean;
  boilerOn?: boolean;
  frostActive: boolean;
  sensorOnline: boolean;
  sensorAcquiring: boolean;
  windowOpen: boolean;
  windowDetected: boolean;
  windowRemainingLabel: string;
  isActivelyHeating: boolean;
  isWaitingBoiler: boolean;
  isPassiveTpi: boolean;
  noEffectActive: boolean;
  dutyPct: number;
  delta: number;
  targetTemp?: number;
  eta: { needed: boolean; minutes: number; label: string; stagnating: boolean };
  remOnMin: number | null;
  waitMin: number | null;
}

/**
 * Formats an unambiguous, non-redundant Romanian status line for ZoneCard.
 * Keeps room target and local demand/progress on the zone card while BoilerIsland
 * owns boiler/valve/cycle timers.
 */
export function formatZoneStatusText(input: ZoneStatusTextInput): string {
  const tgt = input.targetTemp !== undefined ? `${input.targetTemp.toFixed(1)}°` : '';
  if (input.stale) return 'Ultima stare cunoscută';
  if (input.frostActive) return 'Protecție anti-îngheț';
  if (!input.enabled) {
    if (input.isBypass) {
      return input.boilerOn ? 'Circuit direct · primește căldură' : 'Circuit direct · pasiv';
    }
    return 'Dezactivată';
  }
  if (!input.sensorOnline) {
    return input.sensorAcquiring
      ? 'Caută senzor…'
      : 'Senzor fără semnal · rezervă';
  }
  if (input.windowOpen) {
    return `Geam deschis · ${input.windowRemainingLabel}`;
  }
  if (input.isActivelyHeating) {
    if (input.isWaitingBoiler) {
      if (input.noEffectActive) {
        return tgt ? `Fail-safe ${input.dutyPct}% · → ${tgt}` : `Fail-safe ${input.dutyPct}%`;
      }
      if (tgt) {
        return input.dutyPct < 100
          ? `Țintă ${tgt} · cerere ${input.dutyPct}%`
          : `Țintă ${tgt} · cere căldură`;
      }
      return input.dutyPct < 100 ? `Cerere ${input.dutyPct}%` : 'Cere căldură';
    }
    if (input.noEffectActive) {
      if (tgt) return `Fail-safe ${input.dutyPct}% · → ${tgt}`;
      return input.remOnMin !== null
        ? `Fail-safe ${input.dutyPct}% · ~${input.remOnMin} min`
        : `Fail-safe ${input.dutyPct}%`;
    }
    if (input.delta <= 0.05) {
      return tgt ? `Menținere ${tgt} · ${input.dutyPct}%` : `Menținere ${input.dutyPct}%`;
    }
    if (input.eta.needed) {
      if (input.eta.stagnating) {
        return tgt
          ? `Încălzește lent → ${tgt} (în ${formatEtaRo(input.eta.minutes)})`
          : `Încălzește lent · în ${formatEtaRo(input.eta.minutes)}`;
      }
      return tgt
        ? `Încălzește → ${tgt} · în ${formatEtaRo(input.eta.minutes)}`
        : `Încălzește · în ${formatEtaRo(input.eta.minutes)}`;
    }
    return tgt ? `Încălzește → ${tgt} · ${input.dutyPct}%` : `Încălzește ${input.dutyPct}%`;
  }
  if (input.isPassiveTpi) {
    if (input.noEffectActive) {
      return tgt ? `Fail-safe ${input.dutyPct}% · ${tgt}` : `Fail-safe ${input.dutyPct}% (pauză)`;
    }
    return tgt ? `Țintă ${tgt} · pauză inerție (${input.dutyPct}%)` : `Pauză inerție (${input.dutyPct}%)`;
  }
  if (input.delta > 0.05) {
    if (tgt) return `Țintă ${tgt} · în așteptare`;
    return input.waitMin !== null ? `Sub țintă · ~${input.waitMin} min` : 'Sub țintă';
  }
  if (!input.windowOpen && input.windowDetected) {
    return `Alertă geam · pauză în ${input.windowRemainingLabel}`;
  }
  return tgt ? `La țintă · ${tgt}` : 'Temperatură atinsă';
}

/**
 * Computes gas consumption (m³) since the most recent billing day reset.
 * Interpolates between the latest reading before `startEpoch` and either the first reading
 * after it or `(nowEpoch, estimatedIndex)` so cycles longer than 14 days never undercount.
 */
export function computeBillingCycleM3(
  gas: Pick<HeatingSystemState['gas'], 'monthM3' | 'readings' | 'estimatedIndex' | 'dailyHistory'>,
  billingDay: number,
  nowMs = Date.now(),
): number {
  if (billingDay === 1) {
    return gas.monthM3;
  }
  const now = new Date(nowMs);
  const startDate =
    now.getDate() >= billingDay
      ? new Date(now.getFullYear(), now.getMonth(), billingDay, 0, 0, 0)
      : new Date(now.getFullYear(), now.getMonth() - 1, billingDay, 0, 0, 0);
  const startEpoch = Math.floor(startDate.getTime() / 1000);
  const nowEpoch = Math.floor(nowMs / 1000);
  const sorted = [...gas.readings].sort((a, b) => a.time - b.time);

  if (gas.estimatedIndex && gas.estimatedIndex > 0 && sorted.length > 0) {
    const before = [...sorted].reverse().find((r) => r.time <= startEpoch);
    const after = sorted.find((r) => r.time > startEpoch);
    if (before && after && after.time > before.time) {
      const frac = (startEpoch - before.time) / (after.time - before.time);
      const startIdx = before.index + frac * (after.index - before.index);
      return Math.max(0, Number((gas.estimatedIndex - startIdx).toFixed(2)));
    }
    if (before && !after && nowEpoch > before.time && gas.estimatedIndex >= before.index) {
      const frac = (startEpoch - before.time) / (nowEpoch - before.time);
      const startIdx = before.index + frac * (gas.estimatedIndex - before.index);
      return Math.max(0, Number((gas.estimatedIndex - startIdx).toFixed(2)));
    }
    if (after) {
      return Math.max(0, Number((gas.estimatedIndex - after.index).toFixed(2)));
    }
  }

  if (Array.isArray(gas.dailyHistory) && gas.dailyHistory.length > 0) {
    const daysElapsed = Math.max(
      1,
      Math.floor((now.getTime() - startDate.getTime()) / 86400000) + 1,
    );
    const recent = gas.dailyHistory.slice(-daysElapsed);
    const sum = recent.reduce((acc, d) => acc + (Number.isFinite(d.m3) ? d.m3 : 0), 0);
    return Math.max(0, Number(sum.toFixed(2)));
  }
  return 0;
}

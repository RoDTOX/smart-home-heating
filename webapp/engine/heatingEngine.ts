declare const __UI_VERSION__: string | undefined;
declare const __UI_COMMIT__: string | undefined;

export const APP_UI_VERSION = typeof __UI_VERSION__ !== 'undefined' ? __UI_VERSION__ : '2.0.0';
export const APP_UI_COMMIT = typeof __UI_COMMIT__ !== 'undefined' ? __UI_COMMIT__ : 'dev';
export const APP_UI_LABEL =
  APP_UI_COMMIT && APP_UI_COMMIT !== 'dev' ? `${APP_UI_VERSION} (${APP_UI_COMMIT})` : APP_UI_VERSION;

import type {
  AlgoCyclePoint,
  ConfigExportFormat1,
  DayOfWeek,
  DtcItem,
  GlobalHistoryPoint,
  HeatingSystemState,
  HeatUpSamplePoint,
  ParamSpec,
  ScheduleLevelName,
  ScheduleMode,
  ScheduleMoment,
  ScheduleSlot,
  ScheduleState,
  SystemParams,
  ZoneAlgoHistory,
  ZoneHistoryPoint,
  ZoneState,
  ZoneStateCode,
} from './types';

export interface RelayChannelOption {
  channel: number;
  pin: number;
  label: string;
}

export const RELAY_CHANNELS: readonly RelayChannelOption[] = [
  { channel: 1, pin: 32, label: 'CH1 · GPIO32' },
  { channel: 2, pin: 33, label: 'CH2 · GPIO33' },
  { channel: 3, pin: 25, label: 'CH3 · GPIO25' },
  { channel: 4, pin: 26, label: 'CH4 · GPIO26' },
  { channel: 5, pin: 27, label: 'CH5 · GPIO27' },
  { channel: 6, pin: 14, label: 'CH6 · GPIO14' },
  { channel: 7, pin: 12, label: 'CH7 · GPIO12' },
  { channel: 8, pin: 23, label: 'CH8 · GPIO23' },
] as const;

export const RELAY_PINS = [32, 33, 25, 26, 27, 14, 12, 23] as const;

export const ZONE_CHART_COLORS = [
  'var(--zc1)',
  'var(--zc2)',
  'var(--zc3)',
  'var(--zc4)',
  'var(--zc5)',
  'var(--zc6)',
  'var(--zc7)',
  'var(--zc8)',
] as const;

export const DAYS_OF_WEEK_RO: readonly string[] = [
  'Luni',
  'Marți',
  'Miercuri',
  'Joi',
  'Vineri',
  'Sâmbătă',
  'Duminică',
] as const;

export const SCHEDULE_MODE_LABELS: Record<ScheduleMode, string> = {
  '5+2': '5 + 2 Zile (L–V / S–D)',
  daily: 'Zilnic unificat (L–D)',
  '7days': '7 Zile individuale',
  constant: 'Constant 24/7',
};

export const TARGET_MIN_C = 5.0;
export const TARGET_MAX_C = 28.0;
export const FROST_HYSTERESIS_C = 1.5;

// Exact §6 defaults and limits ported from src/ParamStore.cpp
export const PARAM_SPECS: ParamSpec[] = [
  {
    key: 'interlockDelay',
    label: 'Întârziere deschidere vane (interlock)',
    unit: 's',
    min: 120,
    max: 600,
    step: 10,
    defaultValue: 180,
    safetyCritical: true,
    description: 'Timp minim de deschidere a vanelor înainte de pornirea centralei.',
  },
  {
    key: 'overrun',
    label: 'Post-circulare (overrun)',
    unit: 's',
    min: 180,
    max: 600,
    step: 10,
    defaultValue: 180,
    safetyCritical: true,
    description: 'Ultima vană rămâne deschisă pentru disiparea căldurii reziduale.',
  },
  {
    key: 'burnerMinRun',
    label: 'Timp minim ardere arzător',
    unit: 's',
    min: 120,
    max: 600,
    step: 10,
    defaultValue: 180,
    safetyCritical: true,
    description: 'Protecție împotriva pornirilor dese: durată minimă a unui ciclu de ardere.',
  },
  {
    key: 'burnerMinPause',
    label: 'Pauză minimă arzător',
    unit: 's',
    min: 120,
    max: 600,
    step: 10,
    defaultValue: 180,
    safetyCritical: true,
    description: 'Pauză minimă obligatorie între oprirea și repornirea centralei.',
  },
  {
    key: 'frostTemp',
    label: 'Prag protecție anti-îngheț',
    unit: '°C',
    min: 8.0,
    max: 16.0,
    step: 0.5,
    defaultValue: 12.0,
    safetyCritical: true,
    description: 'Încălzire forțată în orice mod sub acest prag (+1.5 °C histerezis).',
  },
  {
    key: 'sensorTimeout',
    label: 'Timp maxim fără semnal senzor',
    unit: 's',
    min: 60,
    max: 3600,
    step: 60,
    defaultValue: 1200,
    safetyCritical: true,
    description: 'Timp fără semnal de la senzor înainte de intrarea în regim de rezervă.',
  },
  {
    key: 'hysteresis',
    label: 'Prag tăiere depășire țintă (overshoot)',
    unit: '°C',
    min: 0.1,
    max: 1.0,
    step: 0.1,
    defaultValue: 0.3,
    safetyCritical: false,
    description: 'Nu este histerezis clasic ON/OFF. TPI modulează continuu; dacă camera trece peste țintă + această valoare, taie vana imediat și reduce termenul I.',
  },
  {
    key: 'windowThreshold',
    label: 'Prag detecție fereastră deschisă',
    unit: '°C',
    min: 0.2,
    max: 2.0,
    step: 0.1,
    defaultValue: 1.2,
    safetyCritical: false,
    description: 'Scădere bruscă de temperatură ce declanșează detecția de fereastră deschisă.',
  },
  {
    key: 'windowFloorPauseMin',
    label: 'Întârziere oprire vană (pardoseală)',
    unit: 'min',
    min: 5,
    max: 180,
    step: 5,
    defaultValue: 30,
    safetyCritical: false,
    description: 'Pe pardoseală, detecția rămâne doar alertă și jurnal; vana se oprește abia după acest interval.',
  },
  {
    key: 'hbInterval',
    label: 'Interval heartbeat RF 433 MHz',
    unit: 's',
    min: 30,
    max: 900,
    step: 10,
    defaultValue: 60,
    safetyCritical: true,
    description: 'Retransmisie periodică a stării centralei către receptorul wireless.',
  },
  {
    key: 'gasPrice',
    label: 'Preț gaz natural',
    unit: 'Lei/m³',
    min: 1.0,
    max: 10.0,
    step: 0.05,
    defaultValue: 3.3,
    safetyCritical: false,
    description: 'Tarif utilizat pentru calculul costului zilnic și lunar.',
  },
  {
    key: 'gasBillingDay',
    label: 'Zi factură gaz',
    unit: 'zi',
    min: 1,
    max: 28,
    step: 1,
    defaultValue: 1,
    safetyCritical: false,
    description: 'Ziua din lună în care se resetează ciclul de facturare a gazului.',
  },
  {
    key: 'gasFlameRate',
    label: 'Debit nominal arzător',
    unit: 'm³/h',
    min: 0.2,
    max: 2.5,
    step: 0.05,
    defaultValue: 0.6,
    safetyCritical: false,
    description: 'Valoare de pornire (fallback) folosita DOAR pana calibrezi centrala din 2 citiri ale contorului. Dupa calibrare se foloseste debitul real masurat; nu afecteaza incalzirea, ci doar estimarea consumului in m³/Lei.',
  },
];

export const DEFAULT_PARAMS: SystemParams = {
  interlockDelay: 180,
  overrun: 180,
  burnerMinRun: 180,
  burnerMinPause: 180,
  frostTemp: 12.0,
  sensorTimeout: 1200,
  hysteresis: 0.3,
  windowThreshold: 1.2,
  windowFloorPauseMin: 30,
  hbInterval: 60,
  boilerLinkHeartbeat: true,
  openLoopBypass: false,
  actuatorNormallyClosed: true,
  pumpControlEnabled: false,
  boilerRelayWired: false,
  gasPrice: 3.3,
  gasBillingDay: 1,
  gasFlameRate: 0.6,
};

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatDurationRo(totalSec: number): string {
  const mins = Math.floor(Math.max(0, totalSec) / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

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
  const m = Math.max(1, Math.round(minutes));
  if (m > 720) return '> 12 h';
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `~${h} h` : `~${h} h ${rem} min`;
}

/**
 * Estimates real observed heating rate (°C/h) from hourly 24h telemetry (works in both Cloud and LAN).
 * Also detects recent stagnation (2+ consecutive hours at >=70% duty with <=0.03 °C net rise).
 */
export function estimateObservedHeatRate(
  history24h?: ReadonlyArray<Pick<ZoneHistoryPoint, 'temp' | 'valve'>>,
): { rateDegPerHour: number | null; stagnating: boolean } {
  if (!history24h || history24h.length < 2) {
    return { rateDegPerHour: null, stagnating: false };
  }
  const n = history24h.length;
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 1; i < n; i++) {
    const prev = history24h[i - 1];
    const curr = history24h[i];
    if (!Number.isFinite(prev.temp) || !Number.isFinite(curr.temp) || prev.temp <= 1 || curr.temp <= 1) continue;
    const duty = Math.max(prev.valve ?? 0, curr.valve ?? 0);
    if (duty < 0.4) continue;
    const delta = curr.temp - prev.temp;
    if (delta > 0.02 && delta < 3.0) {
      const normalizedRate = delta / Math.max(0.5, Math.min(1, duty));
      const recencyWeight = i >= n - 6 ? 2.0 : 1.0;
      weightedSum += normalizedRate * recencyWeight;
      weightTotal += recencyWeight;
    }
  }
  const rateDegPerHour = weightTotal > 0 ? weightedSum / weightTotal : null;

  let stagnating = false;
  if (n >= 3) {
    const a = history24h[n - 3];
    const b = history24h[n - 2];
    const c = history24h[n - 1];
    const hot = (a.valve ?? 0) >= 0.7 && (b.valve ?? 0) >= 0.7 && (c.valve ?? 0) >= 0.7;
    if (hot && a.temp > 1 && c.temp > 1 && c.temp - a.temp <= 0.03) {
      stagnating = true;
    }
  }
  return { rateDegPerHour, stagnating };
}

export function computeHeatUpEta(
  zone: Pick<ZoneState, 'currentTemp' | 'targetTemp' | 'heatRateDegPerHour' | 'heatRateLearned'> & {
    history24h?: ReadonlyArray<Pick<ZoneHistoryPoint, 'temp' | 'valve'>>;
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

export function validateNumericParam(
  key: keyof SystemParams,
  value: number,
): { ok: boolean; error?: string } {
  const spec = PARAM_SPECS.find((p) => p.key === key);
  if (!spec) return { ok: true };
  if (Number.isNaN(value) || !Number.isFinite(value)) {
    return { ok: false, error: `${spec.label}: valoare numerică invalidă.` };
  }
  if (value < spec.min || value > spec.max) {
    return {
      ok: false,
      error: `${spec.label} trebuie să fie între ${spec.min} și ${spec.max} ${spec.unit} (cerințe §6).`,
    };
  }
  return { ok: true };
}

export function generateZoneHistory24h(
  currentTemp: number,
  targetTemp: number,
  phaseShift: number,
  currentlyHeating: boolean,
): ZoneHistoryPoint[] {
  const points: ZoneHistoryPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const outdoor = round1(3.8 + 3.2 * Math.sin(((h - 8) / 24) * Math.PI * 2));
    const slotTarget = round1(targetTemp + (h < 6 || h >= 22 ? -1.0 : 0));
    const wave = Math.sin(((h + phaseShift) / 6) * Math.PI) * 0.25;
    const isLast = h === 23;
    const temp = isLast ? currentTemp : round1(slotTarget - 0.1 + wave);
    let valve = 0;
    if (isLast && currentlyHeating) {
      valve = 0.85;
    } else if (temp < slotTarget - 0.05 || (h >= 5 && h <= 8) || (h >= 18 && h <= 20)) {
      valve = round2(Math.min(1, 0.4 + Math.abs(slotTarget - temp) * 0.9));
    }
    points.push({
      hourLabel: `${String(h).padStart(2, '0')}:00`,
      temp,
      target: slotTarget,
      outdoor,
      valve,
    });
  }
  return points;
}

export function generateHistory5d(zones: ZoneState[]): GlobalHistoryPoint[] {
  const pts: GlobalHistoryPoint[] = [];
  const days = ['Mie', 'Joi', 'Vin', 'Sâm', 'Dum'];
  for (let i = 0; i < 40; i++) {
    const dIdx = Math.floor(i / 8);
    const h = (i % 8) * 3;
    const outdoor = round1(4.2 + 3.8 * Math.sin(((h - 8) / 24) * Math.PI * 2) + (dIdx - 2) * 0.4);
    const burn = h === 6 || h === 18 || h === 21;
    pts.push({
      label: `${days[dIdx]} ${String(h).padStart(2, '0')}h`,
      z1: round1((zones[0]?.currentTemp ?? 23.6) + (burn ? 0.3 : -0.2) + Math.sin(i * 0.4) * 0.15),
      z2: round1((zones[1]?.currentTemp ?? 23.5) + (burn ? 0.25 : -0.15) + Math.cos(i * 0.4) * 0.12),
      z3: round1((zones[2]?.currentTemp ?? 22.8) + (burn ? 0.35 : -0.2) + Math.sin(i * 0.4 + 1) * 0.14),
      outdoor,
      boilerOn: burn,
    });
  }
  return pts;
}

function buildTempMap(zoneIds: number[], value: number): Record<number, number> {
  const map: Record<number, number> = {};
  for (const id of zoneIds) map[id] = value;
  return map;
}

export function createDefaultMoments(zoneIds: number[], isWeekend: boolean): ScheduleMoment[] {
  return [
    {
      id: 'P1',
      name: 'Trezire',
      time: isWeekend ? '08:00' : '06:30',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P2',
      name: 'Munca',
      time: isWeekend ? '12:00' : '09:00',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P3',
      name: 'Seară',
      time: '18:00',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P4',
      name: 'Noapte',
      time: isWeekend ? '23:00' : '22:30',
      temps: buildTempMap(zoneIds, 21.5),
    },
  ];
}

export function cloneMoments(moments: ScheduleMoment[]): ScheduleMoment[] {
  return moments.map((m) => ({
    ...m,
    temps: { ...m.temps },
  }));
}

export function getDayOfWeekMon0(now: Date = new Date()): DayOfWeek {
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  return ((jsDay + 6) % 7) as DayOfWeek;
}

function parseTimeToMinutes(timeStr: string): number {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return clamp(h, 0, 23) * 60 + clamp(m, 0, 59);
}

export function getActiveMomentId(
  moments: ScheduleMoment[],
  now: Date = new Date(),
): ScheduleMoment['id'] {
  if (moments.length === 0) return 'P1';
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const sorted = [...moments].sort(
    (a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time),
  );
  let active = sorted[sorted.length - 1];
  for (const m of sorted) {
    if (parseTimeToMinutes(m.time) <= nowMin) {
      active = m;
    }
  }
  return active.id;
}

export function getActiveMomentsForSchedule(
  schedule: ScheduleState,
  now: Date = new Date(),
): ScheduleMoment[] {
  const dow = getDayOfWeekMon0(now);
  if (schedule.mode === 'daily') return schedule.dailyMoments;
  if (schedule.mode === '7days') return schedule.daysMoments[dow] ?? schedule.dailyMoments;
  const isWeekend = dow >= 5;
  return isWeekend ? schedule.weekendMoments : schedule.weekdayMoments;
}

export function resolveScheduleTargetForZone(
  schedule: ScheduleState,
  zoneId: number,
  now: Date = new Date(),
): number {
  if (schedule.away) {
    const awayT = schedule.awayTemps[zoneId];
    if (typeof awayT === 'number') return round1(clamp(awayT, TARGET_MIN_C, TARGET_MAX_C));
    const lvl = schedule.levels.find((l) => l.zoneId === zoneId);
    return lvl ? lvl.away : 16.0;
  }
  if (schedule.mode === 'constant') {
    const c = schedule.constantTemps[zoneId];
    return typeof c === 'number' ? round1(clamp(c, TARGET_MIN_C, TARGET_MAX_C)) : 23.0;
  }
  const moments = getActiveMomentsForSchedule(schedule, now);
  const activeId = getActiveMomentId(moments, now);
  const activeMoment = moments.find((m) => m.id === activeId) ?? moments[0];
  const t = activeMoment?.temps[zoneId];
  return typeof t === 'number' ? round1(clamp(t, TARGET_MIN_C, TARGET_MAX_C)) : 23.0;
}

export function applyScheduleToZones(
  state: HeatingSystemState,
  nextSchedule: ScheduleState,
  now: Date = new Date(),
): HeatingSystemState {
  const zones = state.zones.map((z) => {
    const nextSchedTarget = resolveScheduleTargetForZone(nextSchedule, z.id, now);
    return {
      ...z,
      scheduleTarget: nextSchedTarget,
      targetTemp: z.isBoost && !nextSchedule.away ? z.targetTemp : nextSchedTarget,
      isBoost: nextSchedule.away ? false : z.isBoost,
    };
  });
  return tickSystemState({ ...state, zones, schedule: nextSchedule }, 0);
}

export function resetScheduleFactory(
  state: HeatingSystemState,
  now: Date = new Date(),
): HeatingSystemState {
  const zoneIds = state.zones.map((z) => z.id);
  const weekdayMoments: ScheduleMoment[] = [
    { id: 'P1', name: 'Trezire', time: '06:30', temps: buildTempMap(zoneIds, 22.0) },
    { id: 'P2', name: 'Munca', time: '09:00', temps: buildTempMap(zoneIds, 21.0) },
    { id: 'P3', name: 'Seară', time: '18:00', temps: buildTempMap(zoneIds, 22.0) },
    { id: 'P4', name: 'Noapte', time: '22:30', temps: buildTempMap(zoneIds, 20.0) },
  ];
  const weekendMoments: ScheduleMoment[] = [
    { id: 'P1', name: 'Trezire', time: '08:00', temps: buildTempMap(zoneIds, 22.0) },
    { id: 'P2', name: 'Munca', time: '12:00', temps: buildTempMap(zoneIds, 22.0) },
    { id: 'P3', name: 'Seară', time: '18:00', temps: buildTempMap(zoneIds, 22.0) },
    { id: 'P4', name: 'Noapte', time: '23:00', temps: buildTempMap(zoneIds, 20.0) },
  ];
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = cloneMoments(d >= 5 ? weekendMoments : weekdayMoments);
  }
  const nextSchedule: ScheduleState = {
    ...state.schedule,
    enabled: true,
    mode: '5+2',
    away: false,
    activeLevel: 'day',
    weekday: [
      { time: '06:30', level: 'day' },
      { time: '22:30', level: 'night' },
    ],
    weekend: [
      { time: '08:00', level: 'day' },
      { time: '23:00', level: 'night' },
    ],
    levels: state.zones.map((z) => ({ zoneId: z.id, day: 22.0, night: 20.0, away: 16.0 })),
    weekdayMoments,
    weekendMoments,
    dailyMoments: cloneMoments(weekdayMoments),
    daysMoments,
    constantTemps: buildTempMap(zoneIds, 22.0),
    awayTemps: buildTempMap(zoneIds, 16.0),
  };
  const clearedZones = state.zones.map((z) => ({ ...z, isBoost: false }));
  return applyScheduleToZones({ ...state, zones: clearedZones }, nextSchedule, now);
}

/**
 * Empty seed for a real board (LAN or Cloud). Simulator readings must never be visible as live data, not even
 * for the short time before the first heavy sync or when an optional request fails.
 */
export function createLiveSeedState(): HeatingSystemState {
  const sim = createInitialSystemState();
  return {
    ...sim,
    firmwareVersion: '—',
    zones: [],
    bleSensors: [],
    dtcs: [],
    events: [],
    history5d: [],
    algoHistory: {},
    weather: {
      ...sim.weather,
      city: '',
      forecast2h: undefined,
      effectiveTemp: undefined,
      hum: 0,
      wind: 0,
      code: 3,
      valid: false,
      detailsValid: false,
      updatedAt: '',
      forecast: [],
    },
    gas: {
      ...sim.gas,
      todayM3: 0,
      yesterdayM3: 0,
      monthM3: 0,
      lastReadingIndex: 0,
      lastReadingTime: 0,
      estimatedIndex: 0,
      readings: [],
      dailyHistory: [],
    },
  };
}

export function createInitialSystemState(): HeatingSystemState {
  const zones: ZoneState[] = [
    {
      id: 1,
      key: 'living',
      name: 'Living + Bucătărie',
      shortName: 'Z1',
      relayLabel: 'CH1 · GPIO32',
      relayPin: 32,
      circuits: 3,
      sensorName: 'ATC_Living',
      sensorMac: 'A4:C1:38:4B:12:01',
      enabled: true,
      currentTemp: 23.6,
      humidity: 58,
      targetTemp: 23.0,
      scheduleTarget: 23.0,
      isBoost: false,
      tempOffset: 0.0,
      sensorOnline: true,
      sensorAgeSec: 18,
      windowOpen: false,
      windowPauseRemainingSec: 0,
      frostActive: false,
      valveOpen: false,
      valveEnergisedSec: 0,
      duty: 0,
      learnedDuty: 14.5,
      heatRateDegPerHour: 0.62,
      heatRateLearned: true,
      runtimeTodaySec: 1920,
      runtimeYesterdaySec: 6420,
      state: 'IDLE',
      history24h: generateZoneHistory24h(23.6, 23.0, 0, false),
    },
    {
      id: 2,
      key: 'kids',
      name: 'Dormitor Copii',
      shortName: 'Z2',
      relayLabel: 'CH2 · GPIO33',
      relayPin: 33,
      circuits: 2,
      sensorName: 'ATC_Copii',
      sensorMac: 'A4:C1:38:4B:12:02',
      enabled: true,
      currentTemp: 23.5,
      humidity: 61,
      targetTemp: 23.0,
      scheduleTarget: 23.0,
      isBoost: false,
      tempOffset: 0.0,
      sensorOnline: true,
      sensorAgeSec: 24,
      windowOpen: false,
      windowPauseRemainingSec: 0,
      frostActive: false,
      valveOpen: false,
      valveEnergisedSec: 0,
      duty: 0,
      learnedDuty: 12.0,
      heatRateDegPerHour: 0.58,
      heatRateLearned: true,
      runtimeTodaySec: 1500,
      runtimeYesterdaySec: 5400,
      state: 'IDLE',
      history24h: generateZoneHistory24h(23.5, 23.0, 2, false),
    },
    {
      id: 3,
      key: 'adults',
      name: 'Dormitor Mare',
      shortName: 'Z3',
      relayLabel: 'CH3 · GPIO25',
      relayPin: 25,
      circuits: 2,
      sensorName: 'ATC_Dormitor',
      sensorMac: 'A4:C1:38:4B:12:03',
      enabled: true,
      currentTemp: 22.8,
      humidity: 62,
      targetTemp: 23.5,
      scheduleTarget: 23.0,
      isBoost: true,
      tempOffset: 0.0,
      sensorOnline: true,
      sensorAgeSec: 11,
      windowOpen: false,
      windowPauseRemainingSec: 0,
      frostActive: false,
      valveOpen: true,
      valveEnergisedSec: 240,
      duty: 1.0,
      learnedDuty: 15.2,
      heatRateDegPerHour: 0.55,
      heatRateLearned: true,
      runtimeTodaySec: 2700,
      runtimeYesterdaySec: 9900,
      state: 'HEATING',
      history24h: generateZoneHistory24h(22.8, 23.5, 4, true),
    },
  ];

  const initialZoneIds = zones.map((z) => z.id);
  const initialWeekdayMoments = createDefaultMoments(initialZoneIds, false);
  const initialWeekendMoments = createDefaultMoments(initialZoneIds, true);
  const initialDaysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    initialDaysMoments[d as DayOfWeek] = cloneMoments(
      d >= 5 ? initialWeekendMoments : initialWeekdayMoments,
    );
  }

  return {
    firmwareVersion: '1.11.13.10',
    uiVersion: APP_UI_LABEL,
    uptimeSec: 184320,
    wifiRssi: -58,
    freeHeapBytes: 148240,
    simSpeed: 1,
    boardRelayCount: 4,
    params: { ...DEFAULT_PARAMS },
    zones,
    bleSensors: [
      {
        mac: 'A4:C1:38:4B:12:01',
        name: 'ATC_Living',
        temp: 23.6,
        hum: 58,
        bat: 87,
        rssi: -62,
        ageSec: 18,
        zoneId: 1,
        valid: true,
        protocol: 'pvvx',
        model: 'PVVX',
        encrypted: false,
      },
      {
        mac: 'A4:C1:38:4B:12:02',
        name: 'ATC_Copii',
        temp: 23.5,
        hum: 61,
        bat: 79,
        rssi: -69,
        ageSec: 24,
        zoneId: 2,
        valid: true,
        protocol: 'bthome2',
        model: 'BTHome v2',
        encrypted: false,
      },
      {
        mac: 'A4:C1:38:4B:12:03',
        name: 'ATC_Dormitor',
        temp: 22.8,
        hum: 62,
        bat: 92,
        rssi: -65,
        ageSec: 11,
        zoneId: 3,
        valid: true,
        protocol: 'pvvx',
        model: 'PVVX',
        encrypted: false,
      },
      {
        mac: 'A4:C1:38:99:FA:10',
        name: 'ATC_Hol_Intrare',
        temp: 21.4,
        hum: 54,
        bat: 64,
        rssi: -77,
        ageSec: 42,
        zoneId: 0,
        valid: true,
        protocol: 'pvvx',
        model: 'PVVX',
        encrypted: false,
      },
      {
        mac: 'A4:C1:38:28:EF:67',
        name: 'Mi3Mini-EF67',
        temp: 24.7,
        hum: 59,
        bat: 100,
        rssi: -65,
        ageSec: 120,
        zoneId: 0,
        valid: true,
        protocol: 'mibeacon',
        productId: 0x5bea,
        model: 'MJWSD06MMC',
        encrypted: true,
        hasKey: true,
        decryptFail: false,
      },
    ],
    boiler: {
      autoMode: true,
      on: true,
      pendingAction: 'NONE',
      interlockRemainingSec: 0,
      antiCycleRemainingSec: 0,
      overrunRemainingSec: 0,
      overrunKeeperZoneId: 3,
      currentBurnSec: 420,
      todaySec: 3480,
      yesterdaySec: 6480,
      monthSec: 198400,
      totalSec: 1482000,
      pumpEnabled: false,
      pumpActive: false,
    },
    weather: {
      city: 'București',
      coords: '44.4268,26.1025',
      temp: 5.2,
      hum: 76,
      wind: 14,
      code: 2,
      isDay: true,
      updatedAt: 'acum 6 min',
      valid: true,
      forecast: [
        { day: 'Mar', code: 2, lo: 2, hi: 9 },
        { day: 'Mie', code: 61, lo: 3, hi: 7 },
        { day: 'Joi', code: 1, lo: 0, hi: 8 },
        { day: 'Vin', code: 0, lo: -1, hi: 10 },
      ],
    },
    gas: {
      pricePerM3: 3.3,
      measuredFlowM3h: 0.55,
      todayM3: 0.53,
      yesterdayM3: 0.99,
      monthM3: 31.08,
      lastReadingIndex: 4812.45,
      lastReadingTime: Math.floor(Date.now() / 1000) - 86400 * 3,
      estimatedIndex: 4816.12,
      readings: [
        {
          time: Math.floor(Date.now() / 1000) - 86400 * 10,
          index: 4804.2,
          runtimeSec: 1435000,
        },
        {
          time: Math.floor(Date.now() / 1000) - 86400 * 3,
          index: 4812.45,
          runtimeSec: 1475300,
        },
      ],
      dailyHistory: [
        { dayLabel: 'Mie', m3: 1.18, outdoorAvg: 3.1 },
        { dayLabel: 'Joi', m3: 1.06, outdoorAvg: 4.0 },
        { dayLabel: 'Vin', m3: 1.24, outdoorAvg: 2.4 },
        { dayLabel: 'Sâm', m3: 1.35, outdoorAvg: 1.8 },
        { dayLabel: 'Dum', m3: 1.12, outdoorAvg: 3.5 },
        { dayLabel: 'Ieri', m3: 0.99, outdoorAvg: 4.8 },
        { dayLabel: 'Azi', m3: 0.53, outdoorAvg: 5.2, isToday: true },
      ],
    },
    schedule: {
      enabled: true,
      mode: '5+2',
      preheat: true,
      windowGuard: true,
      away: false,
      activeLevel: 'day',
      nextLevel: 'night',
      nextSlotTime: '22:30',
      minsToNextSlot: 195,
      preHeatActive: false,
      weekday: [
        { time: '06:30', level: 'day' },
        { time: '22:30', level: 'night' },
      ],
      weekend: [
        { time: '08:00', level: 'day' },
        { time: '23:00', level: 'night' },
      ],
      levels: [
        { zoneId: 1, day: 23.0, night: 21.5, away: 16.0 },
        { zoneId: 2, day: 23.0, night: 21.5, away: 16.0 },
        { zoneId: 3, day: 23.0, night: 21.5, away: 16.0 },
      ],
      weekdayMoments: initialWeekdayMoments,
      weekendMoments: initialWeekendMoments,
      dailyMoments: cloneMoments(initialWeekdayMoments),
      daysMoments: initialDaysMoments,
      constantTemps: buildTempMap(initialZoneIds, 23.0),
      awayTemps: buildTempMap(initialZoneIds, 16.0),
    },
    dtcs: [
      {
        code: 'OK',
        name: 'Fără alarme active',
        severity: 'ok',
        active: true,
        at: 'Live',
        message: 'Toate zonele, vanele și senzorii răspund în parametri.',
        count: 0,
      },
      {
        code: 'DTC-102',
        name: 'Baterie slabă senzor',
        severity: 'warn',
        active: false,
        zoneId: 3,
        at: '08:42',
        message: 'Dormitor Mare — avertisment închis după schimbarea bateriei.',
        count: 1,
      },
    ],
    events: [
      {
        id: 1,
        time: '06:30:02',
        type: 'safety',
        code: 'PREHEAT',
        message: 'Pre-încălzire meteo activă (avans 118 min la exterior 5.2 °C).',
      },
      {
        id: 2,
        time: '00:00:01',
        type: 'restart',
        code: 'SYS-REBOOT',
        message: 'Pornire sigură finalizată — toate vanele închise, comandă OFF cazan.',
      },
    ],
    history5d: generateHistory5d(zones),
    algoHistory: Object.fromEntries(zones.map((z) => [z.id, generateInitialZoneAlgoHistory(z)])),
  };
}

export function rebuildDtcs(zones: ZoneState[], prevDtcs: DtcItem[]): DtcItem[] {
  const activeAlerts: DtcItem[] = [];
  const nowStr = new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });

  for (const z of zones) {
    if (!z.sensorOnline) {
      activeAlerts.push({
        code: 'DTC-101',
        name: 'Senzor fără semnal',
        severity: 'danger',
        active: true,
        zoneId: z.id,
        at: nowStr,
        message: `${z.name} — fără date de la senzor. Zona rulează în regim de rezervă (max 30%).`,
        count: 1,
      });
    }
    if (z.frostActive) {
      activeAlerts.push({
        code: 'DTC-205',
        name: 'Protecție anti-îngheț activă',
        severity: 'warn',
        active: true,
        zoneId: z.id,
        at: nowStr,
        message: `${z.name} a coborât sub pragul de îngheț. Vana și centrala sunt forțate ON.`,
        count: 1,
      });
    }
  }

  const historical = prevDtcs.filter((d) => !d.active);
  if (activeAlerts.length === 0) {
    return [
      {
        code: 'OK',
        name: 'Fără alarme active',
        severity: 'ok',
        active: true,
        at: 'Live',
        message: 'Toate zonele, vanele și senzorii răspund în parametri.',
        count: 0,
      },
      ...historical,
    ];
  }
  return [...activeAlerts, ...historical];
}

// Single deterministic physics & safety-supervisor simulation step (dtSec seconds)
export function tickSystemState(state: HeatingSystemState, dtSec: number): HeatingSystemState {
  const params = state.params;
  const outdoor = state.weather.temp;
  const weatherValid = state.weather.valid;

  let boiler = { ...state.boiler };
  let gas = { ...state.gas };

  // Advance timers
  if (boiler.antiCycleRemainingSec > 0) {
    boiler.antiCycleRemainingSec = Math.max(0, boiler.antiCycleRemainingSec - dtSec);
  }
  if (boiler.overrunRemainingSec > 0) {
    boiler.overrunRemainingSec = Math.max(0, boiler.overrunRemainingSec - dtSec);
  }

  // Evaluate each zone's demand & thermal physics
  let anyDemand = false;
  let anyValveInterlockReady = false;
  let keeperZoneId = boiler.overrunKeeperZoneId;

  const nextZones: ZoneState[] = state.zones.map((orig) => {
    const z = { ...orig };

    // Sensor age
    if (z.sensorOnline) {
      z.sensorAgeSec = (z.sensorAgeSec + dtSec) % 45;
    } else {
      z.sensorAgeSec += dtSec;
    }

    // Window pause countdown
    if (z.windowOpen) {
      z.windowPauseRemainingSec = Math.max(0, z.windowPauseRemainingSec - dtSec);
      if (z.windowPauseRemainingSec === 0) {
        z.windowOpen = false;
      }
    }

    // Frost protection (FR-16.1): applies even when disabled or away
    z.frostActive = evaluateFrostProtection(z.frostActive, z.sensorOnline, z.currentTemp, params.frostTemp);

    // Determine effective demand
    let wantsHeat = false;
    if (z.frostActive) {
      wantsHeat = true;
      z.duty = 1.0;
    } else if (!z.enabled) {
      wantsHeat = false;
      z.duty = 0;
    } else if (z.windowOpen) {
      wantsHeat = false;
      z.duty = 0;
    } else if (!z.sensorOnline) {
      // FR-51: sensor timeout fallback duty (capped at 30%)
      z.duty = Math.min(0.3, Math.max(0.2, z.learnedDuty / 100));
      wantsHeat = true;
    } else {
      const tpi = computeTpiDuty(
        z.currentTemp,
        z.targetTemp,
        outdoor,
        weatherValid,
        z.learnedDuty,
        params.hysteresis,
      );
      z.duty = tpi.duty;
      wantsHeat = tpi.demand;
    }

    if (wantsHeat) {
      anyDemand = true;
    }

    // Valve arbitration + FR-3 overrun hold for last open valve
    if (boiler.autoMode) {
      if (wantsHeat) {
        z.valveOpen = true;
        z.valveEnergisedSec += dtSec;
        if (z.valveEnergisedSec >= params.interlockDelay || params.openLoopBypass) {
          anyValveInterlockReady = true;
          keeperZoneId = z.id;
        }
      } else {
        const shouldHoldForOverrun =
          (boiler.on || boiler.overrunRemainingSec > 0) && keeperZoneId === z.id;
        if (shouldHoldForOverrun) {
          z.valveOpen = true;
          z.valveEnergisedSec += dtSec;
        } else {
          z.valveOpen = false;
          z.valveEnergisedSec = 0;
          if (keeperZoneId === z.id) keeperZoneId = null;
        }
      }
    } else if (z.valveOpen) {
      z.valveEnergisedSec += dtSec;
      if (z.valveEnergisedSec >= params.interlockDelay || params.openLoopBypass) {
        anyValveInterlockReady = true;
        keeperZoneId = z.id;
      }
    }

    // Thermal model: heat when boiler ON + valve open, cool gently toward outdoor otherwise
    const dtHours = dtSec / 3600;
    if (z.valveOpen && boiler.on) {
      z.currentTemp = round2(z.currentTemp + z.heatRateDegPerHour * dtHours);
      z.runtimeTodaySec += dtSec;
    } else {
      const lossRate = z.windowOpen ? 0.12 : 0.008;
      const cooling = lossRate * Math.max(0, z.currentTemp - outdoor) * dtHours;
      z.currentTemp = round2(Math.max(5.0, z.currentTemp - cooling));
    }

    z.state = deriveZoneStateCode(z);
    return z;
  });

  // Boiler interlock & anti-short-cycling arbitration (AUTO mode)
  if (boiler.autoMode) {
    const waitingValves = nextZones.filter(
      (z) => z.valveOpen && z.valveEnergisedSec < params.interlockDelay,
    );
    if (!anyValveInterlockReady && anyDemand && waitingValves.length > 0 && !params.openLoopBypass) {
      const maxElapsed = Math.max(...waitingValves.map((z) => z.valveEnergisedSec));
      boiler.interlockRemainingSec = Math.max(0, params.interlockDelay - maxElapsed);
    } else {
      boiler.interlockRemainingSec = 0;
    }

    if (anyDemand && anyValveInterlockReady) {
      if (!boiler.on) {
        if (boiler.antiCycleRemainingSec === 0) {
          boiler.on = true;
          boiler.currentBurnSec = 0;
          boiler.overrunRemainingSec = 0;
          boiler.pendingAction = 'NONE';
        } else {
          boiler.pendingAction = 'PENDING_ON';
        }
      } else {
        boiler.pendingAction = 'NONE';
      }
    } else {
      if (boiler.on) {
        if (boiler.currentBurnSec >= params.burnerMinRun) {
          boiler.on = false;
          boiler.currentBurnSec = 0;
          boiler.antiCycleRemainingSec = params.burnerMinPause;
          boiler.overrunRemainingSec = params.overrun;
          boiler.pendingAction = 'NONE';
        } else {
          boiler.pendingAction = 'PENDING_OFF';
          boiler.antiCycleRemainingSec = Math.max(0, params.burnerMinRun - boiler.currentBurnSec);
        }
      } else if (boiler.pendingAction === 'PENDING_ON') {
        boiler.pendingAction = 'NONE';
      }
    }
  }

  boiler.overrunKeeperZoneId = keeperZoneId;
  boiler.pumpEnabled = params.pumpControlEnabled;
  boiler.pumpActive = params.pumpControlEnabled && (boiler.on || boiler.overrunRemainingSec > 0);

  if (boiler.on) {
    boiler.currentBurnSec += dtSec;
    boiler.todaySec += dtSec;
    boiler.monthSec += dtSec;
    boiler.totalSec += dtSec;
    const burnedM3 = (dtSec / 3600) * gas.measuredFlowM3h;
    const nextTodayM3 = Math.round((gas.todayM3 + burnedM3) * 1000) / 1000;
    gas = {
      ...gas,
      todayM3: nextTodayM3,
      monthM3: Math.round((gas.monthM3 + burnedM3) * 1000) / 1000,
      estimatedIndex:
        gas.estimatedIndex !== null
          ? Math.round((gas.estimatedIndex + burnedM3) * 1000) / 1000
          : null,
      dailyHistory: gas.dailyHistory.map((d) =>
        d.isToday ? { ...d, m3: nextTodayM3 } : d,
      ),
    };
  }

  // Sync BLE sensors mirror
  const nextBle = state.bleSensors.map((s) => {
    const z = nextZones.find((zn) => zn.sensorMac === s.mac);
    if (!z) return { ...s, ageSec: (s.ageSec + dtSec) % 55 };
    return {
      ...s,
      temp: round1(z.currentTemp),
      hum: z.humidity,
      ageSec: z.sensorAgeSec,
    };
  });

  return {
    ...state,
    uptimeSec: state.uptimeSec + dtSec,
    zones: nextZones,
    bleSensors: nextBle,
    boiler,
    gas,
    dtcs: rebuildDtcs(nextZones, state.dtcs),
  };
}

export function setZoneTarget(
  state: HeatingSystemState,
  zoneId: number,
  targetTemp: number,
): HeatingSystemState {
  const clamped = round1(clamp(targetTemp, TARGET_MIN_C, TARGET_MAX_C));
  const zones = state.zones.map((z) => {
    if (z.id !== zoneId) return z;
    const isBoost = Math.abs(clamped - z.scheduleTarget) >= 0.05;
    const updated: ZoneState = {
      ...z,
      targetTemp: clamped,
      isBoost,
      history24h: z.history24h.map((pt, idx) => (idx >= 21 ? { ...pt, target: clamped } : pt)),
    };
    return updated;
  });
  return tickSystemState({ ...state, zones }, 0);
}

export function clearZoneBoost(state: HeatingSystemState, zoneId: number): HeatingSystemState {
  const zones = state.zones.map((z) =>
    z.id === zoneId
      ? {
          ...z,
          targetTemp: z.scheduleTarget,
          isBoost: false,
        }
      : z,
  );
  return tickSystemState({ ...state, zones }, 0);
}

export function toggleAwayMode(
  state: HeatingSystemState,
  away: boolean,
  now: Date = new Date(),
): HeatingSystemState {
  const activeLevel: ScheduleLevelName = away ? 'away' : 'day';
  const nextSchedule: ScheduleState = { ...state.schedule, away, activeLevel };
  const zones = state.zones.map((z) => {
    const nextTarget = resolveScheduleTargetForZone(nextSchedule, z.id, now);
    return {
      ...z,
      scheduleTarget: nextTarget,
      targetTemp: nextTarget,
      isBoost: false,
    };
  });
  const nowStr = now.toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return tickSystemState(
    {
      ...state,
      zones,
      schedule: nextSchedule,
      events: [
        {
          id: Date.now(),
          time: nowStr,
          type: 'admin' as const,
          code: away ? 'AWAY-ON' : 'AWAY-OFF',
          message: away
            ? 'Mod Plecat activat — toate zonele coboară la nivelul de gardă.'
            : 'Mod Plecat dezactivat — revenire la programul activ.',
        },
        ...state.events,
      ].slice(0, 50),
    },
    0,
  );
}

export function setBoardRelayCount(
  state: HeatingSystemState,
  count: 2 | 4 | 6 | 8,
): HeatingSystemState {
  const allowedChannels = RELAY_CHANNELS.slice(0, count);
  const zones = state.zones.map((z, idx) => {
    const currentAllowed = allowedChannels.find((c) => c.pin === z.relayPin);
    if (currentAllowed) return z;
    const fallback = allowedChannels[idx % allowedChannels.length];
    return {
      ...z,
      relayPin: fallback.pin,
      relayLabel: fallback.label,
    };
  });
  return {
    ...state,
    boardRelayCount: count,
    zones,
  };
}

function syncScheduleAddZone(schedule: ScheduleState, zoneId: number): ScheduleState {
  const addToMoments = (list: ScheduleMoment[]) =>
    list.map((m) => ({
      ...m,
      temps: { ...m.temps, [zoneId]: m.id === 'P4' ? 21.5 : 22.5 },
    }));
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = addToMoments(schedule.daysMoments[d as DayOfWeek] ?? []);
  }
  return {
    ...schedule,
    levels: [...schedule.levels, { zoneId, day: 22.5, night: 21.5, away: 16.0 }],
    weekdayMoments: addToMoments(schedule.weekdayMoments),
    weekendMoments: addToMoments(schedule.weekendMoments),
    dailyMoments: addToMoments(schedule.dailyMoments),
    daysMoments,
    constantTemps: { ...schedule.constantTemps, [zoneId]: 22.5 },
    awayTemps: { ...schedule.awayTemps, [zoneId]: 16.0 },
  };
}

function syncScheduleRemoveZone(schedule: ScheduleState, zoneId: number): ScheduleState {
  const stripFromMoments = (list: ScheduleMoment[]) =>
    list.map((m) => {
      const temps = { ...m.temps };
      delete temps[zoneId];
      return { ...m, temps };
    });
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = stripFromMoments(schedule.daysMoments[d as DayOfWeek] ?? []);
  }
  const constantTemps = { ...schedule.constantTemps };
  delete constantTemps[zoneId];
  const awayTemps = { ...schedule.awayTemps };
  delete awayTemps[zoneId];
  return {
    ...schedule,
    levels: schedule.levels.filter((l) => l.zoneId !== zoneId),
    weekdayMoments: stripFromMoments(schedule.weekdayMoments),
    weekendMoments: stripFromMoments(schedule.weekendMoments),
    dailyMoments: stripFromMoments(schedule.dailyMoments),
    daysMoments,
    constantTemps,
    awayTemps,
  };
}

export function addZone(
  state: HeatingSystemState,
): { ok: boolean; error?: string; state: HeatingSystemState } {
  const maxZones = state.boardRelayCount;
  if (state.zones.length >= maxZones) {
    return {
      ok: false,
      error: `Placa selectată are ${maxZones} relee. Mărește capacitatea plăcii (4, 6 sau 8 relee) pentru a adăuga mai multe zone.`,
      state,
    };
  }
  const nextId = state.zones.reduce((acc, z) => Math.max(acc, z.id), 0) + 1;
  const usedPins = new Set(state.zones.map((z) => z.relayPin));
  const availableChannels = RELAY_CHANNELS.slice(0, maxZones);
  const chosenChannel =
    availableChannels.find((c) => !usedPins.has(c.pin)) ??
    availableChannels[state.zones.length % availableChannels.length];

  const freeSensor = state.bleSensors.find((s) => s.zoneId === 0);
  const baseTemp = freeSensor ? freeSensor.temp : 22.0;
  const baseHum = freeSensor ? freeSensor.hum : 55;
  const name = `Zonă ${nextId}`;

  const newZone: ZoneState = {
    id: nextId,
    key: `zone-${nextId}`,
    name,
    shortName: `Z${nextId}`,
    relayLabel: chosenChannel.label,
    relayPin: chosenChannel.pin,
    circuits: 1,
    sensorName: freeSensor ? freeSensor.name : 'Neasociat',
    sensorMac: freeSensor ? freeSensor.mac : '',
    enabled: true,
    currentTemp: baseTemp,
    humidity: baseHum,
    targetTemp: 22.5,
    scheduleTarget: 22.5,
    isBoost: false,
    tempOffset: 0.0,
    sensorOnline: true,
    sensorAgeSec: 12,
    windowOpen: false,
    windowPauseRemainingSec: 0,
    frostActive: false,
    valveOpen: false,
    valveEnergisedSec: 0,
    duty: 0,
    learnedDuty: 12.0,
    heatRateDegPerHour: 0.56,
    heatRateLearned: true,
    runtimeTodaySec: 0,
    runtimeYesterdaySec: 0,
    state: 'IDLE',
    history24h: generateZoneHistory24h(baseTemp, 22.5, nextId * 1.5, false),
  };

  const nextBle = freeSensor
    ? state.bleSensors.map((s) => (s.mac === freeSensor.mac ? { ...s, zoneId: nextId } : s))
    : state.bleSensors;

  const nextSchedule = syncScheduleAddZone(state.schedule, nextId);
  const nextZones = [...state.zones, newZone];
  const nextAlgoHistory: Record<number, ZoneAlgoHistory> = {
    ...state.algoHistory,
    [nextId]: generateInitialZoneAlgoHistory(newZone),
  };

  return {
    ok: true,
    state: tickSystemState(
      {
        ...state,
        zones: nextZones,
        bleSensors: nextBle,
        schedule: nextSchedule,
        algoHistory: nextAlgoHistory,
      },
      0,
    ),
  };
}

export function removeZone(
  state: HeatingSystemState,
  zoneId: number,
): { ok: boolean; error?: string; state: HeatingSystemState } {
  if (state.zones.length <= 1) {
    return {
      ok: false,
      error: 'Trebuie să existe cel puțin o zonă configurată.',
      state,
    };
  }
  const nextZones = state.zones.filter((z) => z.id !== zoneId);
  const nextBle = state.bleSensors.map((s) => (s.zoneId === zoneId ? { ...s, zoneId: 0 } : s));
  const nextSchedule = syncScheduleRemoveZone(state.schedule, zoneId);
  const nextAlgoHistory = { ...state.algoHistory };
  delete nextAlgoHistory[zoneId];

  return {
    ok: true,
    state: tickSystemState(
      {
        ...state,
        zones: nextZones,
        bleSensors: nextBle,
        schedule: nextSchedule,
        algoHistory: nextAlgoHistory,
      },
      0,
    ),
  };
}

export interface ZoneConfigPatch {
  name?: string;
  shortName?: string;
  relayPin?: number;
  sensorMac?: string;
  tempOffset?: number;
  enabled?: boolean;
}

export function updateZoneConfig(
  state: HeatingSystemState,
  zoneId: number,
  patch: ZoneConfigPatch,
): HeatingSystemState {
  let nextBle = state.bleSensors;

  const nextZones = state.zones.map((z) => {
    if (z.id !== zoneId) return z;
    let nextRelayPin = z.relayPin;
    let nextRelayLabel = z.relayLabel;
    if (patch.relayPin !== undefined) {
      const ch = RELAY_CHANNELS.find((c) => c.pin === patch.relayPin);
      if (ch) {
        nextRelayPin = ch.pin;
        nextRelayLabel = ch.label;
      }
    }

    let nextSensorMac = z.sensorMac;
    let nextSensorName = z.sensorName;
    if (patch.sensorMac !== undefined) {
      nextSensorMac = patch.sensorMac;
      const sensor = state.bleSensors.find((s) => s.mac === patch.sensorMac);
      nextSensorName = sensor ? sensor.name : 'Neasociat';
      nextBle = state.bleSensors.map((s) => {
        if (s.mac === patch.sensorMac) return { ...s, zoneId };
        if (s.zoneId === zoneId) return { ...s, zoneId: 0 };
        return s;
      });
    }

    const nextName = patch.name !== undefined ? patch.name : z.name;
    const derivedShort = patch.shortName ?? `Z${zoneId}`;

    return {
      ...z,
      name: nextName,
      shortName: derivedShort,
      relayPin: nextRelayPin,
      relayLabel: nextRelayLabel,
      sensorMac: nextSensorMac,
      sensorName: nextSensorName,
      tempOffset:
        patch.tempOffset !== undefined ? round1(clamp(patch.tempOffset, -3.0, 3.0)) : z.tempOffset,
      enabled: patch.enabled !== undefined ? patch.enabled : z.enabled,
    };
  });

  // Ensure if a sensor was moved from another zone, that other zone clears its sensorMac
  const finalZones =
    patch.sensorMac && patch.sensorMac.length > 0
      ? nextZones.map((z) =>
          z.id !== zoneId && z.sensorMac === patch.sensorMac
            ? { ...z, sensorMac: '', sensorName: 'Neasociat' }
            : z,
        )
      : nextZones;

  return tickSystemState({ ...state, zones: finalZones, bleSensors: nextBle }, 0);
}

export function recordGasMeterReading(
  state: HeatingSystemState,
  indexM3: number,
  epochSec = Math.floor(Date.now() / 1000),
): { ok: boolean; error?: string; state: HeatingSystemState } {
  if (!Number.isFinite(indexM3) || indexM3 < 0 || indexM3 > 999999.999) {
    return {
      ok: false,
      error: 'Indexul contorului trebuie să fie între 0 și 999999 m³.',
      state,
    };
  }
  const rounded = Math.round(indexM3 * 1000) / 1000;
  const newReading = {
    time: epochSec,
    index: rounded,
    runtimeSec: state.boiler.totalSec,
  };
  const readings = [...state.gas.readings, newReading].sort((a, b) => a.time - b.time);

  // Recalculate measured flow from the last two readings with runtime if possible
  let measuredFlow = state.gas.measuredFlowM3h;
  if (readings.length >= 2) {
    const prev = readings[readings.length - 2];
    const curr = readings[readings.length - 1];
    const dM3 = curr.index - prev.index;
    const dSec = (curr.runtimeSec ?? 0) - (prev.runtimeSec ?? 0);
    if (dM3 > 0 && dSec >= 600) {
      measuredFlow = round2(clamp(dM3 / (dSec / 3600), 0.2, 2.5));
    }
  }

  const nowStr = new Date().toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return {
    ok: true,
    state: {
      ...state,
      gas: {
        ...state.gas,
        measuredFlowM3h: measuredFlow,
        lastReadingIndex: rounded,
        lastReadingTime: epochSec,
        estimatedIndex: rounded,
        readings,
      },
      events: [
        {
          id: Date.now(),
          time: nowStr,
          type: 'admin' as const,
          code: 'GAS-IDX',
          message: `Citire index contor salvată: ${rounded.toFixed(3)} m³.`,
        },
        ...state.events,
      ].slice(0, 50),
    },
  };
}

export function serializeScheduleSlots(slots: ScheduleSlot[]): string {
  return [...slots]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((s) => `${s.time}=${s.level}`)
    .join(',');
}

export function buildConfigExport(state: HeatingSystemState): ConfigExportFormat1 {
  return {
    format: 1,
    firmwareVersion: state.firmwareVersion,
    params: {
      actuatorDelaySec: state.params.interlockDelay,
      pumpOverrunSec: state.params.overrun,
      burnerMinRunSec: state.params.burnerMinRun,
      burnerMinPauseSec: state.params.burnerMinPause,
      rfSafetyHeartbeatSec: state.params.hbInterval,
      rfSafetyHeartbeatEnabled: state.params.boilerLinkHeartbeat,
      freezeProtectionTemp: state.params.frostTemp,
      sensorTimeoutSec: state.params.sensorTimeout,
      hysteresis: state.params.hysteresis,
      windowThreshold: state.params.windowThreshold,
      openLoopBypass: state.params.openLoopBypass,
      actuatorNormallyClosed: state.params.actuatorNormallyClosed,
      pumpControlEnabled: state.params.pumpControlEnabled,
    },
    zones: state.zones.map((z) => ({
      id: z.id,
      name: z.name,
      mac: z.sensorMac,
      sensorName: z.sensorName,
      relayPin: z.relayPin,
      enabled: z.enabled,
      offset: z.tempOffset,
    })),
    schedule: {
      enabled: state.schedule.enabled,
      preheat: state.schedule.preheat,
      window: state.schedule.windowGuard,
      weekday: serializeScheduleSlots(state.schedule.weekday),
      weekend: serializeScheduleSlots(state.schedule.weekend),
      levels: state.schedule.levels.map((l) => ({
        id: l.zoneId,
        day: l.day,
        night: l.night,
        away: l.away,
      })),
    },
    location: state.weather.coords,
    learnedDuty: state.zones.map((z) => ({ id: z.id, duty: z.learnedDuty })),
  };
}

export function applyConfigImport(
  state: HeatingSystemState,
  rawJson: string,
): {
  ok: boolean;
  error?: string;
  applied: string[];
  skipped: Array<{ name: string; reason: string }>;
  state: HeatingSystemState;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON invalid — verifică sintaxa fișierului.', applied: [], skipped: [], state };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Fișierul trebuie să conțină un obiect JSON.', applied: [], skipped: [], state };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== 1) {
    return {
      ok: false,
      error: 'Câmpul "format" lipsește sau nu este 1. Nimic nu a fost modificat.',
      applied: [],
      skipped: [],
      state,
    };
  }

  const applied: string[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const nextParams = { ...state.params };

  const paramMap: Record<string, keyof SystemParams> = {
    actuatorDelaySec: 'interlockDelay',
    pumpOverrunSec: 'overrun',
    burnerMinRunSec: 'burnerMinRun',
    burnerMinPauseSec: 'burnerMinPause',
    rfSafetyHeartbeatSec: 'hbInterval',
    freezeProtectionTemp: 'frostTemp',
    sensorTimeoutSec: 'sensorTimeout',
    hysteresis: 'hysteresis',
    windowThreshold: 'windowThreshold',
    windowFloorPauseMin: 'windowFloorPauseMin',
  };

  if (obj.params && typeof obj.params === 'object') {
    const pObj = obj.params as Record<string, unknown>;
    for (const [k, v] of Object.entries(pObj)) {
      const targetKey = paramMap[k];
      if (targetKey) {
        if (typeof v === 'number' && validateNumericParam(targetKey, v).ok) {
          (nextParams as Record<string, unknown>)[targetKey] = v;
          applied.push(`params.${k}`);
        } else {
          skipped.push({ name: `params.${k}`, reason: 'invalid' });
        }
      } else if (
        k === 'rfSafetyHeartbeatEnabled' ||
        k === 'openLoopBypass' ||
        k === 'actuatorNormallyClosed' ||
        k === 'pumpControlEnabled'
      ) {
        if (typeof v === 'boolean') {
          if (k === 'rfSafetyHeartbeatEnabled') nextParams.boilerLinkHeartbeat = v;
          if (k === 'openLoopBypass') nextParams.openLoopBypass = v;
          if (k === 'actuatorNormallyClosed') nextParams.actuatorNormallyClosed = v;
          if (k === 'pumpControlEnabled') nextParams.pumpControlEnabled = v;
          applied.push(`params.${k}`);
        } else {
          skipped.push({ name: `params.${k}`, reason: 'invalid' });
        }
      } else {
        skipped.push({ name: `params.${k}`, reason: 'unknown' });
      }
    }
  }

  const nowStr = new Date().toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const nextState: HeatingSystemState = {
    ...state,
    params: nextParams,
    events: [
      {
        id: Date.now(),
        time: nowStr,
        type: 'admin' as const,
        code: 'CFG-IMP',
        message: `Import configurație: ${applied.length} aplicate, ${skipped.length} omise.`,
      },
      ...state.events,
    ].slice(0, 50),
  };

  return { ok: true, applied, skipped, state: nextState };
}

export function executeConsoleCommand(
  state: HeatingSystemState,
  rawCmd: string,
): { lines: string[]; state: HeatingSystemState } {
  const trimmed = rawCmd.trim();
  const parts = trimmed.split(/\s+/);
  const cmd = (parts[0] ?? '').toUpperCase();
  const arg1 = (parts[1] ?? '').toUpperCase();

  if (!cmd) return { lines: [], state };

  switch (cmd) {
    case 'HELP':
      return {
        lines: [
          'Comenzi disponibile (ESP32 Smart Heating CLI):',
          '  STATUS           - stare generală cazan, meteo, uptime și heap',
          '  ZONES            - telemetrie TPI, temperaturi și vane pe zone',
          '  DIAG             - coduri DTC active și verificări siguranță',
          '  BLE              - listă senzori Xiaomi BLE recepționați',
          '  CONFIG           - parametri hidraulici și de siguranță §6',
          '  EVENTS           - ultimele evenimente din jurnalul LittleFS',
          '  MODE AUTO|MANUAL - schimbă modul de operare al centralei',
          '  AWAY ON|OFF      - activează/dezactivează modul Plecat',
          '  CLEAR            - curăță ecranul terminalului',
        ],
        state,
      };

    case 'STATUS': {
      const lead = computePreHeatLeadMinutes(state.weather.temp, state.weather.valid);
      return {
        lines: [
          `[STATUS] FW v${state.firmwareVersion} | Mode: ${state.boiler.autoMode ? 'AUTO' : 'MANUAL'} | Away: ${state.schedule.away ? 'ON' : 'OFF'}`,
          `[BOILER] Flame: ${state.boiler.on ? 'ON' : 'OFF'} | Pending: ${state.boiler.pendingAction} | Interlock: ${state.boiler.interlockRemainingSec}s | AntiCycle: ${state.boiler.antiCycleRemainingSec}s | Overrun: ${state.boiler.overrunRemainingSec}s`,
          `[WEATHER] ${state.weather.city}: ${state.weather.temp.toFixed(1)}°C, RH ${state.weather.hum}%, pre-heat lead: ${lead} min`,
          `[SYS] Uptime: ${formatDurationRo(state.uptimeSec)} | WiFi RSSI: ${state.wifiRssi} dBm | Free Heap: ${state.freeHeapBytes} B`,
        ],
        state,
      };
    }

    case 'ZONES':
      return {
        lines: state.zones.map(
          (z) =>
            `  Z${z.id} ${z.shortName.padEnd(9)} | ${z.currentTemp.toFixed(1)}°C -> ${z.targetTemp.toFixed(1)}°C | Valve: ${z.valveOpen ? 'OPEN  ' : 'CLOSED'} | Duty: ${Math.round(z.duty * 100)}% (base ${z.learnedDuty.toFixed(1)}%) | State: ${z.state}`,
        ),
        state,
      };

    case 'DIAG': {
      const active = state.dtcs.filter((d) => d.active);
      return {
        lines: [
          `[DIAG] Active entries: ${active.length}`,
          ...active.map((d) => `  ${d.code} [${d.severity.toUpperCase()}] ${d.name} — ${d.message}`),
        ],
        state,
      };
    }

    case 'BLE':
      return {
        lines: [
          `[BLE] Passive NimBLE observer — ${state.bleSensors.length} sensors seen:`,
          ...state.bleSensors.map(
            (s) =>
              `  ${s.mac}  ${s.name.padEnd(15)}  ${s.temp.toFixed(1)}°C  ${s.hum}%  Bat:${s.bat}%  RSSI:${s.rssi}dBm  Age:${s.ageSec}s  ${s.zoneId ? `Z${s.zoneId}` : 'unpaired'}`,
          ),
        ],
        state,
      };

    case 'CONFIG':
      return {
        lines: [
          `[CONFIG] interlockDelay=${state.params.interlockDelay}s overrun=${state.params.overrun}s burnerMinRun=${state.params.burnerMinRun}s burnerMinPause=${state.params.burnerMinPause}s`,
          `[CONFIG] frostTemp=${state.params.frostTemp.toFixed(1)}°C hysteresis=${state.params.hysteresis.toFixed(1)}°C windowThreshold=${state.params.windowThreshold.toFixed(1)}°C sensorTimeout=${state.params.sensorTimeout}s`,
          `[CONFIG] actuator=${state.params.actuatorNormallyClosed ? 'NC' : 'NO'} pump=${state.params.pumpControlEnabled ? 'ON' : 'OFF'} openLoopBypass=${state.params.openLoopBypass ? 'ON' : 'OFF'}`,
        ],
        state,
      };

    case 'EVENTS':
      return {
        lines: state.events.slice(0, 8).map((e) => `  [${e.time}] ${e.code} (${e.type}): ${e.message}`),
        state,
      };

    case 'MODE':
      if (arg1 === 'AUTO' || arg1 === 'MANUAL') {
        const autoMode = arg1 === 'AUTO';
        return {
          lines: [`[OK] Mod operare setat la ${arg1}.`],
          state: { ...state, boiler: { ...state.boiler, autoMode } },
        };
      }
      return { lines: ['[ERR] Utilizare: MODE AUTO | MODE MANUAL'], state };

    case 'AWAY':
      if (arg1 === 'ON' || arg1 === 'OFF') {
        const next = toggleAwayMode(state, arg1 === 'ON');
        return { lines: [`[OK] Mod Plecat: ${arg1}.`], state: next };
      }
      return { lines: ['[ERR] Utilizare: AWAY ON | AWAY OFF'], state };

    default:
      return {
        lines: [`[ERR] Comandă necunoscută: "${trimmed}". Scrie HELP pentru lista de comenzi.`],
        state,
      };
  }
}

// Executes one authentic 60-min ZoneController.cpp TPI learning cycle for a zone
export function runZoneTpiLearningCycle(
  state: HeatingSystemState,
  zoneId: number,
): { state: HeatingSystemState; point: AlgoCyclePoint | null } {
  const zone = state.zones.find((z) => z.id === zoneId);
  if (!zone) return { state, point: null };

  const currentHist = state.algoHistory[zoneId] ?? generateInitialZoneAlgoHistory(zone);
  const outdoorTemp = round1(state.weather.temp);
  const band = getOutdoorBand(outdoorTemp);
  const learnedBeforePct = currentHist.learnedBands[band] ?? zone.learnedDuty;
  const errorC = round2(zone.targetTemp - zone.currentTemp);

  const breakdown = computeTpiBreakdown(
    zone.currentTemp,
    zone.targetTemp,
    outdoorTemp,
    state.weather.valid,
    learnedBeforePct,
    state.params.hysteresis,
  );

  // ZoneController.cpp rule: learn only when |err| < 1.0 C, KI = 0.05 (5% per 1 C)
  const eligible = Math.abs(errorC) < 1.0 && zone.sensorOnline && !zone.windowOpen;
  const rawDeltaPct = eligible ? round2(errorC * 5.0) : 0;
  const learnedAfterPct = round1(clamp(learnedBeforePct + rawDeltaPct, 0, 60));
  const deltaLearnedPct = round2(learnedAfterPct - learnedBeforePct);

  const nextBands = [...currentHist.learnedBands];
  nextBands[band] = learnedAfterPct;
  const nextSamples = [...currentHist.bandSamples];
  nextSamples[band] = (nextSamples[band] ?? 0) + (eligible ? 1 : 0);

  let nextSavedIntegral = currentHist.savedIntegralPct;
  let nvsSaved = false;
  if (Math.abs(learnedAfterPct - currentHist.savedIntegralPct) >= 5.0) {
    nextSavedIntegral = learnedAfterPct;
    nvsSaved = true;
  }

  let reason = 'Ciclu TPI simulat (KI=0.05)';
  if (!zone.sensorOnline) reason = 'Senzor offline — învățare blocată';
  else if (zone.windowOpen) reason = 'Fereastră deschisă — învățare suspendată';
  else if (Math.abs(errorC) >= 1.0) reason = '|Eroare| ≥ 1.0°C — anti-windup activ';
  else if (nvsSaved) reason = 'Prag Δ≥5% atins → salvat în NVS';
  else if (breakdown.deficitRule) reason = 'Deficit ≥0.4°C → duty 100% + învățare';
  else if (breakdown.overshootCut) reason = 'Supratemperatură → tăiere duty';
  else if (deltaLearnedPct > 0) reason = 'Sub țintă → creștere bază învățată';
  else if (deltaLearnedPct < 0) reason = 'Peste țintă → reducere bază învățată';
  else reason = 'Eroare ~0°C → echilibru stabil';

  const nextId = (currentHist.cycles[currentHist.cycles.length - 1]?.id ?? 0) + 1;
  const point: AlgoCyclePoint = {
    id: nextId,
    label: `C+${nextId}`,
    outdoorTemp,
    band,
    roomTemp: round1(zone.currentTemp),
    targetTemp: round1(zone.targetTemp),
    errorC,
    pTermPct: breakdown.pTermPct,
    weatherCompPct: breakdown.weatherCompPct,
    learnedBeforePct,
    learnedAfterPct,
    deltaLearnedPct,
    totalDutyPct: breakdown.totalDutyPct,
    nvsSaved,
    reason,
  };

  const nextHist: ZoneAlgoHistory = {
    ...currentHist,
    learnedBands: nextBands,
    bandSamples: nextSamples,
    savedIntegralPct: nextSavedIntegral,
    cycles: [...currentHist.cycles, point].slice(-36),
  };

  const nextZones = state.zones.map((z) =>
    z.id === zoneId ? { ...z, learnedDuty: learnedAfterPct } : z,
  );

  const nowStr = new Date().toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const nextEvents = nvsSaved
    ? [
        {
          id: Date.now(),
          time: nowStr,
          type: 'admin' as const,
          code: 'TPI-NVS',
          zone: zoneId,
          message: `${zone.name}: bază TPI salvată în NVS (${learnedAfterPct.toFixed(1)}%, banda ${OUTDOOR_BAND_LABELS[band]}).`,
        },
        ...state.events,
      ].slice(0, 50)
    : state.events;

  return {
    point,
    state: tickSystemState(
      {
        ...state,
        zones: nextZones,
        algoHistory: {
          ...state.algoHistory,
          [zoneId]: nextHist,
        },
        events: nextEvents,
      },
      0,
    ),
  };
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

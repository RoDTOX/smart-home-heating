import {
  APP_UI_LABEL,
  clamp,
  DEFAULT_PARAMS,
  FROST_HYSTERESIS_C,
  formatDurationRo,
  MAX_UI_ZONES,
  RELAY_CHANNELS,
  round1,
  round2,
  TARGET_MAX_C,
  TARGET_MIN_C,
} from './paramsSpec';
import {
  computePreHeatLeadMinutes,
  computeTpiBreakdown,
  computeTpiDuty,
  deriveZoneStateCode,
  evaluateFrostProtection,
  generateInitialZoneAlgoHistory,
  getOutdoorBand,
  OUTDOOR_BAND_LABELS,
} from './tpiMath';
import {
  buildTempMap,
  cloneMoments,
  createDefaultMoments,
  resolveScheduleTargetForZone,
  syncScheduleAddZone,
  syncScheduleRemoveZone,
} from './scheduleLogic';
import type { ZoneConfigPatch } from './configTransfer';
import type {
  AlgoCyclePoint,
  DayOfWeek,
  DtcItem,
  GlobalHistoryPoint,
  HeatingSystemState,
  ScheduleLevelName,
  ScheduleMoment,
  ScheduleState,
  ZoneAlgoHistory,
  ZoneHistoryPoint,
  ZoneState,
} from './types';

export * from './paramsSpec';
export * from './tpiMath';
export * from './scheduleLogic';
export * from './configTransfer';
export { createLiveSeedState } from './liveSeed';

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
    const humidity = Math.round(54 + Math.sin(((h + phaseShift) / 24) * Math.PI * 2) * 6);
    points.push({
      hourLabel: `${String(h).padStart(2, '0')}:00`,
      temp,
      target: slotTarget,
      outdoor,
      valve,
      humidity,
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
      zoneHumidities: {
        1: Math.round(58 + Math.sin(i * 0.35) * 6),
        2: Math.round(54 + Math.cos(i * 0.3) * 5),
        3: Math.round(51 + Math.sin(i * 0.25 + 1) * 4),
      },
      outdoor,
      boilerOn: burn,
    });
  }
  return pts;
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
    paramsLoaded: true,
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
      airQuality: { usAqi: 130, europeanAqi: 63, pm25: 55.4, pm10: 57.8, no2: 16.8 },
      hourly24: Array.from({ length: 25 }, (_, idx) => {
        const offset = idx - 12; // -12h .. Acum .. +12h
        const rawH = 14 + offset;
        const hh = ((rawH % 24) + 24) % 24;
        const dayTag: 'Ieri' | 'Azi' | 'Mâine' = rawH < 0 ? 'Ieri' : rawH >= 24 ? 'Mâine' : 'Azi';
        const temp = round1(1.5 + 4.2 * Math.sin(((hh - 7) / 24) * Math.PI * 2));
        const hum = Math.round(clamp(92 - (temp + 3.5) * 4.2, 58, 98));
        const aqi = Math.round(clamp(105 + 32 * Math.sin(((hh - 19) / 24) * Math.PI * 2), 62, 148));
        return {
          label: `${String(hh).padStart(2, '0')}:00`,
          dayTag,
          isNow: offset === 0,
          isFuture: offset > 0,
          temp,
          hum,
          aqi,
          pm25: round1(aqi * 0.42),
        };
      }),
      bestAiringWindow: { label: '13:00', aqi: 68 },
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

    // Monitor zones (PB-158): passive info-only, never demand heat or frost
    if (z.controlMode === 'monitor') {
      z.duty = 0;
      z.valveOpen = false;
      z.valveEnergisedSec = 0;
      z.frostActive = false;
      z.state = !z.enabled ? 'DISABLED' : !z.sensorOnline ? 'FAULT' : 'MONITOR';
      return z;
    }

    const isBypass = z.controlMode === 'bypass';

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
      if (isBypass) {
        // Safety: bypass zone without sensor never fires boiler blindly (DTC-101 only)
        z.duty = 0;
        wantsHeat = false;
      } else {
        // FR-51: sensor timeout fallback duty (capped at 30%)
        z.duty = Math.min(0.3, Math.max(0.2, z.learnedDuty / 100));
        wantsHeat = true;
      }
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
    if (isBypass) {
      // Bypass loop is always physically open: 0s interlock, never energises a relay or becomes keeper
      z.valveOpen = wantsHeat;
      z.valveEnergisedSec = 0;
      if (wantsHeat) {
        anyValveInterlockReady = true;
      }
    } else if (boiler.autoMode) {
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

export interface AddZoneOptions {
  allowRelayless?: boolean;
  controlMode?: 'valve' | 'monitor' | 'bypass';
}

export function addZone(
  state: HeatingSystemState,
  options?: AddZoneOptions,
): { ok: boolean; error?: string; state: HeatingSystemState } {
  const maxZones = options?.allowRelayless || (options?.controlMode && options.controlMode !== 'valve')
    ? MAX_UI_ZONES
    : state.boardRelayCount;
  if (state.zones.length >= maxZones) {
    return {
      ok: false,
      error: options?.allowRelayless
        ? `Limita maximă de ${MAX_UI_ZONES} zone a fost atinsă.`
        : `Placa selectată are ${maxZones} relee. Mărește capacitatea plăcii (4, 6 sau 8 relee) pentru a adăuga mai multe zone.`,
      state,
    };
  }
  const nextId = state.zones.reduce((acc, z) => Math.max(acc, z.id), 0) + 1;
  const usedPins = new Set(state.zones.filter((z) => z.relayPin > 0).map((z) => z.relayPin));
  const availableChannels = RELAY_CHANNELS.slice(0, state.boardRelayCount);
  const freeChannel = availableChannels.find((c) => !usedPins.has(c.pin)) ?? null;
  const requestedRelayless = options?.controlMode === 'monitor' || options?.controlMode === 'bypass';
  const useRelayless = requestedRelayless || !freeChannel;
  const controlMode: 'valve' | 'monitor' | 'bypass' = useRelayless
    ? (options?.controlMode === 'bypass' ? 'bypass' : 'monitor')
    : 'valve';
  const chosenPin = useRelayless ? 0 : (freeChannel?.pin ?? 0);
  const chosenLabel = useRelayless
    ? (controlMode === 'bypass' ? 'Bypass' : 'Monitorizare')
    : (freeChannel?.label ?? 'Monitorizare');

  const freeSensor = state.bleSensors.find((s) => s.zoneId === 0);
  const baseTemp = freeSensor ? freeSensor.temp : 22.0;
  const baseHum = freeSensor ? freeSensor.hum : 55;
  const name = `Zonă ${nextId}`;

  const newZone: ZoneState = {
    id: nextId,
    key: `zone-${nextId}`,
    name,
    shortName: `Z${nextId}`,
    relayLabel: chosenLabel,
    relayPin: chosenPin,
    controlMode,
    bypassNeedsPump: false,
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
    state: controlMode === 'monitor' ? 'MONITOR' : 'IDLE',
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
    let nextControlMode = patch.controlMode ?? z.controlMode ?? (z.relayPin === 0 ? 'monitor' : 'valve');
    let nextBypassNeedsPump = patch.bypassNeedsPump ?? z.bypassNeedsPump ?? false;
    if (nextControlMode === 'monitor' || nextControlMode === 'bypass') {
      nextRelayPin = 0;
      nextRelayLabel = nextControlMode === 'bypass' ? 'Bypass' : 'Monitorizare';
      if (nextControlMode === 'monitor') nextBypassNeedsPump = false;
    } else if (patch.relayPin !== undefined && patch.relayPin > 0) {
      const ch = RELAY_CHANNELS.find((c) => c.pin === patch.relayPin);
      if (ch) {
        nextRelayPin = ch.pin;
        nextRelayLabel = ch.label;
        nextControlMode = 'valve';
        nextBypassNeedsPump = false;
      }
    } else if (patch.controlMode === 'valve' && nextRelayPin === 0) {
      const ch = RELAY_CHANNELS.find((c) => c.pin > 0);
      if (ch) {
        nextRelayPin = ch.pin;
        nextRelayLabel = ch.label;
      }
      nextBypassNeedsPump = false;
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
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : z.enabled;

    return {
      ...z,
      name: nextName,
      shortName: derivedShort,
      relayPin: nextRelayPin,
      relayLabel: nextRelayLabel,
      controlMode: nextControlMode,
      bypassNeedsPump: nextBypassNeedsPump,
      sensorMac: nextSensorMac,
      sensorName: nextSensorName,
      tempOffset:
        patch.tempOffset !== undefined ? round1(clamp(patch.tempOffset, -3.0, 3.0)) : z.tempOffset,
      enabled: nextEnabled,
      state: (
        nextControlMode === 'monitor'
          ? (!nextEnabled ? 'DISABLED' : !z.sensorOnline ? 'FAULT' : 'MONITOR')
          : z.state === 'MONITOR'
            ? (nextEnabled ? 'IDLE' : 'DISABLED')
            : z.state
      ) as ZoneState['state'],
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


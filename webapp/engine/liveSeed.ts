import {
  APP_UI_LABEL,
  clamp,
  DEFAULT_PARAMS,
  RELAY_CHANNELS,
  round1,
  TARGET_MAX_C,
  TARGET_MIN_C,
} from './paramsSpec';
import {
  buildTempMap,
  cloneMoments,
  resolveScheduleTargetForZone,
  syncScheduleAddZone,
  syncScheduleRemoveZone,
} from './scheduleLogic';
import type { ZoneConfigPatch } from './configTransfer';
import type {
  DayOfWeek,
  HeatingSystemState,
  ScheduleLevelName,
  ScheduleMoment,
  ScheduleState,
  ZoneState,
} from './types';

function makeEmptyMoments(): {
  weekdayMoments: ScheduleMoment[];
  weekendMoments: ScheduleMoment[];
  daysMoments: Record<DayOfWeek, ScheduleMoment[]>;
} {
  const weekdayMoments: ScheduleMoment[] = [
    { id: 'P1', name: 'Trezire', time: '06:30', temps: {} },
    { id: 'P2', name: 'Munca', time: '09:00', temps: {} },
    { id: 'P3', name: 'Seară', time: '18:00', temps: {} },
    { id: 'P4', name: 'Noapte', time: '22:30', temps: {} },
  ];
  const weekendMoments: ScheduleMoment[] = [
    { id: 'P1', name: 'Trezire', time: '08:00', temps: {} },
    { id: 'P2', name: 'Munca', time: '12:00', temps: {} },
    { id: 'P3', name: 'Seară', time: '18:00', temps: {} },
    { id: 'P4', name: 'Noapte', time: '23:00', temps: {} },
  ];
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = cloneMoments(d >= 5 ? weekendMoments : weekdayMoments);
  }
  return { weekdayMoments, weekendMoments, daysMoments };
}

/**
 * Empty seed for a real board (LAN or Cloud). Simulator readings must never be visible as live data,
 * not even for the short time before the first heavy sync or when an optional request fails.
 */
export function createLiveSeedState(): HeatingSystemState {
  const { weekdayMoments, weekendMoments, daysMoments } = makeEmptyMoments();
  return {
    firmwareVersion: '—',
    uiVersion: APP_UI_LABEL,
    uptimeSec: 0,
    wifiRssi: 0,
    freeHeapBytes: 0,
    simSpeed: 1,
    boardRelayCount: 4,
    params: { ...DEFAULT_PARAMS },
    paramsLoaded: false,
    zones: [],
    bleSensors: [],
    boiler: {
      autoMode: true,
      on: false,
      pendingAction: 'NONE',
      interlockRemainingSec: 0,
      antiCycleRemainingSec: 0,
      overrunRemainingSec: 0,
      overrunKeeperZoneId: 0,
      currentBurnSec: 0,
      todaySec: 0,
      yesterdaySec: 0,
      monthSec: 0,
      totalSec: 0,
      pumpEnabled: false,
      pumpActive: false,
    },
    weather: {
      city: '',
      coords: '',
      temp: 0,
      forecast2h: undefined,
      effectiveTemp: undefined,
      hum: 0,
      wind: 0,
      code: 3,
      isDay: true,
      updatedAt: '',
      valid: false,
      detailsValid: false,
      forecast: [],
    },
    gas: {
      pricePerM3: 3.3,
      measuredFlowM3h: 0,
      todayM3: 0,
      yesterdayM3: 0,
      monthM3: 0,
      lastReadingIndex: 0,
      lastReadingTime: 0,
      estimatedIndex: 0,
      readings: [],
      dailyHistory: [],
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
      minsToNextSlot: 0,
      preHeatActive: false,
      weekday: [
        { time: '06:30', level: 'day' },
        { time: '22:30', level: 'night' },
      ],
      weekend: [
        { time: '08:00', level: 'day' },
        { time: '23:00', level: 'night' },
      ],
      levels: [],
      weekdayMoments,
      weekendMoments,
      dailyMoments: cloneMoments(weekdayMoments),
      daysMoments,
      constantTemps: {},
      awayTemps: {},
    },
    dtcs: [],
    events: [],
    history5d: [],
    algoHistory: {},
  };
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
  return { ...state, zones, schedule: nextSchedule };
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

export function setZoneTarget(
  state: HeatingSystemState,
  zoneId: number,
  targetTemp: number,
): HeatingSystemState {
  const clamped = round1(clamp(targetTemp, TARGET_MIN_C, TARGET_MAX_C));
  const zones = state.zones.map((z) => {
    if (z.id !== zoneId) return z;
    const isBoost = Math.abs(clamped - z.scheduleTarget) >= 0.05;
    return {
      ...z,
      targetTemp: clamped,
      isBoost,
      history24h: z.history24h.map((pt, idx) => (idx >= 21 ? { ...pt, target: clamped } : pt)),
    };
  });
  return { ...state, zones };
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
  return { ...state, zones };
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
  return {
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
    history24h: [],
  };

  const nextBle = freeSensor
    ? state.bleSensors.map((s) => (s.mac === freeSensor.mac ? { ...s, zoneId: nextId } : s))
    : state.bleSensors;

  return {
    ok: true,
    state: {
      ...state,
      zones: [...state.zones, newZone],
      bleSensors: nextBle,
      schedule: syncScheduleAddZone(state.schedule, nextId),
    },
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
  const nextAlgoHistory = { ...state.algoHistory };
  delete nextAlgoHistory[zoneId];
  return {
    ok: true,
    state: {
      ...state,
      zones: nextZones,
      bleSensors: nextBle,
      schedule: syncScheduleRemoveZone(state.schedule, zoneId),
      algoHistory: nextAlgoHistory,
    },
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

    return {
      ...z,
      name: patch.name !== undefined ? patch.name : z.name,
      shortName: patch.shortName ?? `Z${zoneId}`,
      relayPin: nextRelayPin,
      relayLabel: nextRelayLabel,
      sensorMac: nextSensorMac,
      sensorName: nextSensorName,
      tempOffset:
        patch.tempOffset !== undefined ? round1(clamp(patch.tempOffset, -3.0, 3.0)) : z.tempOffset,
      enabled: patch.enabled !== undefined ? patch.enabled : z.enabled,
    };
  });

  const finalZones =
    patch.sensorMac && patch.sensorMac.length > 0
      ? nextZones.map((z) =>
          z.id !== zoneId && z.sensorMac === patch.sensorMac
            ? { ...z, sensorMac: '', sensorName: 'Neasociat' }
            : z,
        )
      : nextZones;

  return { ...state, zones: finalZones, bleSensors: nextBle };
}

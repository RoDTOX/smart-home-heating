import {
  clamp,
  RELAY_CHANNELS,
  round2,
  validateNumericParam,
} from './paramsSpec';
import { serializeScheduleSlots } from './scheduleLogic';
import type { ConfigExportFormat1, HeatingSystemState, SystemParams } from './types';

export interface ZoneConfigPatch {
  name?: string;
  shortName?: string;
  relayPin?: number;
  controlMode?: 'valve' | 'monitor' | 'bypass';
  bypassNeedsPump?: boolean;
  sensorMac?: string;
  tempOffset?: number;
  enabled?: boolean;
}

export function setBoardRelayCount(
  state: HeatingSystemState,
  count: 2 | 4 | 6 | 8,
): HeatingSystemState {
  const allowedChannels = RELAY_CHANNELS.slice(0, count);
  const zones = state.zones.map((z, idx) => {
    if (z.relayPin === 0 || z.controlMode === 'monitor' || z.controlMode === 'bypass') {
      return z;
    }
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
      controlMode: z.controlMode === 'monitor' ? 1 : z.controlMode === 'bypass' ? 2 : 0,
      bypassNeedsPump: Boolean(z.bypassNeedsPump),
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

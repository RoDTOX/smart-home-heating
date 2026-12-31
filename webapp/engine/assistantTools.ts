import {
  formatDurationRo,
  formatMmSs,
  PARAM_SPECS,
  round1,
  round2,
  TARGET_MAX_C,
  TARGET_MIN_C,
  validateNumericParam,
} from './heatingEngine';
import type {
  HeatingSystemState,
  SystemParams,
  WeatherState,
  ZoneAlgoHistory,
  ZoneState,
} from './types';

export type AssistantViewTarget = 'dashboard' | 'schedule' | 'admin';

export interface ToolSchemaProperty {
  type: 'OBJECT' | 'STRING' | 'NUMBER' | 'BOOLEAN' | 'INTEGER';
  description: string;
  enum?: string[];
}

export interface AssistantToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, ToolSchemaProperty>;
    required?: string[];
  };
}

export const ASSISTANT_TOOL_DECLARATIONS: AssistantToolDeclaration[] = [
  {
    name: 'get_system_status',
    description:
      'Citește starea curentă completă a casei: temperaturi, ținte, duty TPI și starea vanelor pe fiecare zonă, starea centralei termice, meteo (temp + forecast 2h), consum gaz, program activ și erori DTC.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'get_tpi_diagnostics',
    description:
      'Analizează în detaliu algoritmul TPI (P + D + Meteo_trend, ciclu 60 min, prag MIN_ON_MS 10 min, deficit rule 0.4°C, eroare staționară, istoric cicluri și stare senzor/geam) pentru o zonă sau pentru toate zonele.',
    parameters: {
      type: 'OBJECT',
      properties: {
        zone: {
          type: 'STRING',
          description:
            'Opțional: ID-ul sau numele zonei (ex: "1", "3", "Living", "Kids", "Adults"). Dacă lipsește, analizează toate zonele.',
        },
      },
    },
  },
  {
    name: 'set_zone_target',
    description:
      'Modifică temperatura țintă pentru o zonă (între 5.0°C și 28.0°C, pas de 0.1°C). Folosește acest tool când utilizatorul cere explicit să schimbe temperatura într-o cameră.',
    parameters: {
      type: 'OBJECT',
      properties: {
        zone: {
          type: 'STRING',
          description: 'ID-ul sau numele zonei (ex: "1", "Living", "Kids", "Adults").',
        },
        targetC: {
          type: 'NUMBER',
          description: 'Temperatura țintă dorită în grade Celsius (5.0 - 28.0).',
        },
      },
      required: ['zone', 'targetC'],
    },
  },
  {
    name: 'clear_zone_boost',
    description:
      'Anulează suprascrierea manuală (Boost/Hold) pe o zonă și revine la temperatura din program.',
    parameters: {
      type: 'OBJECT',
      properties: {
        zone: {
          type: 'STRING',
          description: 'ID-ul sau numele zonei (ex: "1", "Living", "Kids", "Adults").',
        },
      },
      required: ['zone'],
    },
  },
  {
    name: 'set_away_mode',
    description:
      'Activează sau dezactivează Modul Plecat (Away) pentru toată casa, opțional cu temperatură de economisire și durată în ore.',
    parameters: {
      type: 'OBJECT',
      properties: {
        enabled: {
          type: 'BOOLEAN',
          description: 'true pentru activare Mod Plecat, false pentru dezactivare (revenire acasă).',
        },
        tempC: {
          type: 'NUMBER',
          description: 'Opțional (doar la activare): temperatura de economisire (5.0 - 25.0°C, implicit 16.0°C).',
        },
        hoursUntilReturn: {
          type: 'NUMBER',
          description: 'Opțional (doar la activare): peste câte ore revine utilizatorul (0 = fără dată fixă).',
        },
      },
      required: ['enabled'],
    },
  },
  {
    name: 'resume_window_pause',
    description:
      'Anulează pauza de „Fereastră deschisă” pe o zonă și reia încălzirea imediat.',
    parameters: {
      type: 'OBJECT',
      properties: {
        zone: {
          type: 'STRING',
          description: 'ID-ul sau numele zonei.',
        },
      },
      required: ['zone'],
    },
  },
  {
    name: 'set_schedule_flag',
    description:
      'Activează sau dezactivează o opțiune a programatorului: programul automat (enabled), pre-încălzirea (preheat) sau protecția fereastră deschisă (windowGuard).',
    parameters: {
      type: 'OBJECT',
      properties: {
        flag: {
          type: 'STRING',
          description: 'Opțiunea de modificat.',
          enum: ['enabled', 'preheat', 'windowGuard'],
        },
        value: {
          type: 'BOOLEAN',
          description: 'Noua stare (true = pornit, false = oprit).',
        },
      },
      required: ['flag', 'value'],
    },
  },
  {
    name: 'update_system_param',
    description:
      'Modifică un parametru de sistem sau siguranță §6 (validat automat în limitele de siguranță).',
    parameters: {
      type: 'OBJECT',
      properties: {
        key: {
          type: 'STRING',
          description: 'Cheia parametrului din SystemParams.',
          enum: [
            'interlockDelay',
            'overrun',
            'burnerMinRun',
            'burnerMinPause',
            'frostTemp',
            'sensorTimeout',
            'hysteresis',
            'windowThreshold',
            'hbInterval',
            'gasPrice',
            'gasFlameRate',
            'boilerLinkHeartbeat',
            'openLoopBypass',
            'actuatorNormallyClosed',
            'pumpControlEnabled',
          ],
        },
        value: {
          type: 'STRING',
          description: 'Noua valoare (număr ca string, ex. "180" sau "3.45", ori "true"/"false" pentru parametri booleeni).',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'run_console_command',
    description:
      'Rulează o comandă de diagnoză în consola de inginerie ESP32 (ex: STATUS, ZONES, DIAG, DTC, BOILER, SAFETY, VERSION, HELP) și returnează ieșirea.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: {
          type: 'STRING',
          description: 'Comanda CLI (ex: "STATUS", "DIAG", "DTC", "ZONES", "SAFETY").',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'navigate_view',
    description:
      'Navighează interfața aplicației la o pagină specifică: panoul principal (dashboard), program (schedule) sau admin/analitică algoritm (admin).',
    parameters: {
      type: 'OBJECT',
      properties: {
        view: {
          type: 'STRING',
          description: 'Pagina țintă.',
          enum: ['dashboard', 'schedule', 'admin'],
        },
        expandZone: {
          type: 'STRING',
          description: 'Opțional (doar pe dashboard): ID-ul sau numele zonei de expandat.',
        },
      },
      required: ['view'],
    },
  },
  {
    name: 'simulate_fault',
    description:
      'Doar în modul Simulator local: injectează sau curăță un scenariu de test/debug pe o zonă (fereastră deschisă, senzor BLE offline / DTC-101, sau test anti-îngheț FR-16.1). Refuză automat în modul Live ESP32.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fault: {
          type: 'STRING',
          description: 'Tipul scenariului de debug.',
          enum: ['open_window', 'sensor_offline', 'frost'],
        },
        zone: {
          type: 'STRING',
          description: 'ID-ul sau numele zonei.',
        },
        active: {
          type: 'BOOLEAN',
          description: 'true pentru activare defect/test, false pentru restabilire normală.',
        },
      },
      required: ['fault', 'zone', 'active'],
    },
  },
];

export interface AssistantToolResult {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
}

export interface AssistantToolContext {
  getState: () => HeatingSystemState;
  liveMode: boolean;
  liveFw: string | null;
  linkOffline?: boolean;
  onSetZoneTarget: (zoneId: number, targetC: number) => void;
  onClearZoneBoost: (zoneId: number) => void;
  onSetAwayMode: (enabled: boolean, tempC?: number, hoursUntilReturn?: number) => void;
  onResumeWindow: (zoneId: number) => void;
  onSetScheduleFlag: (flag: 'enabled' | 'preheat' | 'windowGuard', value: boolean) => void;
  onUpdateParam: (key: keyof SystemParams, value: number | boolean) => { ok: boolean; error?: string };
  onRunConsoleCommand: (cmd: string) => Promise<string[]> | string[];
  onNavigateView: (view: AssistantViewTarget, expandZoneId?: number) => void;
  onInjectWindow: (zoneId: number, open: boolean) => void;
  onInjectSensorFault: (zoneId: number, online: boolean) => void;
  onInjectFrostTest: (zoneId: number) => void;
}

const BOOLEAN_PARAM_KEYS = new Set<keyof SystemParams>([
  'boilerLinkHeartbeat',
  'openLoopBypass',
  'actuatorNormallyClosed',
  'pumpControlEnabled',
  'boilerRelayWired',
]);

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function resolveZone(zones: ZoneState[], query: string | number | undefined): ZoneState | null {
  if (query === undefined || query === null || query === '') return null;
  if (typeof query === 'number') {
    return zones.find((z) => z.id === query) ?? null;
  }
  const trimmed = String(query).trim();
  const numericMatch = trimmed.match(/^z?(\d+)$/i);
  if (numericMatch) {
    const id = Number(numericMatch[1]);
    const byId = zones.find((z) => z.id === id);
    if (byId) return byId;
  }
  const norm = normalizeText(trimmed);
  if (!norm) return null;

  // Exact match on key, shortName, or name
  const exact = zones.find(
    (z) =>
      normalizeText(z.key) === norm ||
      normalizeText(z.shortName) === norm ||
      normalizeText(z.name) === norm,
  );
  if (exact) return exact;

  // Bidirectional Romanian/English alias groups (works in both Live ESP32 and Simulator zone names)
  const aliasGroups: string[][] = [
    ['living', 'sufragerie', 'bucatarie', 'kitchen', 'parter', 'zi'],
    ['kids', 'copii', 'copil', 'camera copii', 'dormitor copii'],
    ['adults', 'adulti', 'matrimonial', 'dormitor mare', 'master', 'dormitor principal', 'dormitor parinti'],
  ];
  for (const z of zones) {
    const zNorm = `${normalizeText(z.name)} ${normalizeText(z.shortName)} ${normalizeText(z.key)}`;
    if (zNorm.includes(norm)) return z;
    for (const group of aliasGroups) {
      const zoneInGroup = group.some((term) => zNorm.includes(term));
      const queryInGroup = group.some((term) => norm.includes(term) || term.includes(norm));
      if (zoneInGroup && queryInGroup) {
        return z;
      }
    }
  }
  return null;
}

export interface ZoneTpiDiagnostic {
  zoneId: number;
  name: string;
  state: string;
  currentTempC: number;
  targetTempC: number;
  errorC: number;
  dutyPct: number;
  valveOpen: boolean;
  tpiOnMin: number;
  tpiCycleElapsedMin: number;
  effectiveOutdoorTempC: number;
  estimatedPTermPct: number;
  estimatedMeteoTermPct: number;
  lastCycleDTermPct: number | null;
  lastCycleITermPct: number | null;
  deficitRuleActive: boolean;
  riskFlags: string[];
  sensorOnline: boolean;
  sensorAgeSec: number;
  windowOpen: boolean;
  heatRateDegPerHour: number;
}

export function computeTpiDiagnostic(
  zone: ZoneState,
  weather: WeatherState,
  algo?: ZoneAlgoHistory,
): ZoneTpiDiagnostic {
  const err = round2(zone.targetTemp - zone.currentTemp);
  const tEff = weather.effectiveTemp ?? weather.temp;
  const bandC = 1.5;
  const pTermPct = round1(Math.max(0, Math.min(100, (err / bandC) * 100)));
  const meteoPct = round1(Math.max(0, Math.min(30, (15 - tEff) * 1.5)));
  const lastCycle = algo && algo.cycles.length > 0 ? algo.cycles[algo.cycles.length - 1] : undefined;
  const dTermPct = lastCycle?.dTermPct ?? null;
  const iTermPct = lastCycle?.iTermPct ?? null;
  const dutyPct = round1(zone.duty * 100);
  const tpiOnMin = round1((zone.tpiOnTimeSec ?? zone.duty * 3600) / 60);
  const tpiCycleElapsedMin = round1((zone.tpiCycleElapsedSec ?? 0) / 60);
  const deficitRuleActive = err >= 0.4;

  const riskFlags: string[] = [];
  if (zone.windowOpen) {
    riskFlags.push('Fereastră deschisă activă (încălzire suspendată)');
  }
  if (!zone.sensorOnline) {
    riskFlags.push('Senzor BLE offline (DTC-101, regim fallback)');
  }
  if (err > 0.05 && err < 0.4 && dutyPct < 16.7) {
    riskFlags.push(
      'Duty sub pragul MIN_ON_MS (10 min = 16.7% din ciclul de 60m) — TPI taie comanda la 0% o oră întreagă deși camera e sub țintă',
    );
  }
  if (err >= 0.15 && dTermPct !== null && dTermPct < -3) {
    riskFlags.push(
      `Termenul D negativ (${dTermPct.toFixed(1)}%) indică firmware vechi fără gating D la err >= 0.15°C`,
    );
  }
  if (tEff > 3.9 && err >= 0.05 && err <= 0.35 && (iTermPct === null || iTermPct < 1)) {
    riskFlags.push(
      `La T_eff=${tEff.toFixed(1)}°C (>3.9°C), componenta Meteo (${meteoPct.toFixed(1)}%) e sub 16.7% — termenul I (${(iTermPct ?? 0).toFixed(1)}%) compensează eroarea staționară în câteva cicluri`,
    );
  }

  return {
    zoneId: zone.id,
    name: zone.name,
    state: zone.state,
    currentTempC: round2(zone.currentTemp),
    targetTempC: round1(zone.targetTemp),
    errorC: err,
    dutyPct,
    valveOpen: zone.valveOpen,
    tpiOnMin,
    tpiCycleElapsedMin,
    effectiveOutdoorTempC: round1(tEff),
    estimatedPTermPct: pTermPct,
    estimatedMeteoTermPct: meteoPct,
    lastCycleDTermPct: dTermPct,
    lastCycleITermPct: iTermPct,
    deficitRuleActive,
    riskFlags,
    sensorOnline: zone.sensorOnline,
    sensorAgeSec: zone.sensorAgeSec,
    windowOpen: zone.windowOpen,
    heatRateDegPerHour: round2(zone.heatRateDegPerHour),
  };
}

export function buildSystemSnapshot(
  state: HeatingSystemState,
  liveMode: boolean,
  liveFw: string | null,
): Record<string, unknown> {
  const activeDtcs = state.dtcs.filter((d) => d.active);
  return {
    mode: liveMode ? 'LIVE_ESP32' : `SIMULATOR_x${state.simSpeed}`,
    firmware: liveFw ?? state.firmwareVersion,
    uptime: formatDurationRo(state.uptimeSec),
    weather: {
      city: state.weather.city,
      tempC: round1(state.weather.temp),
      forecast2hC: state.weather.forecast2h !== undefined ? round1(state.weather.forecast2h) : undefined,
      effectiveTempC: state.weather.effectiveTemp !== undefined ? round1(state.weather.effectiveTemp) : undefined,
      humidityPct: state.weather.hum,
      windKmh: state.weather.wind,
    },
    boiler: {
      on: state.boiler.on,
      autoMode: state.boiler.autoMode,
      pendingAction: state.boiler.pendingAction,
      interlockRemaining: formatMmSs(state.boiler.interlockRemainingSec),
      antiCycleRemaining: formatMmSs(state.boiler.antiCycleRemainingSec),
      overrunRemaining: formatMmSs(state.boiler.overrunRemainingSec),
      todayRuntime: formatDurationRo(state.boiler.todaySec),
      yesterdayRuntime: formatDurationRo(state.boiler.yesterdaySec),
    },
    gas: {
      todayM3: round2(state.gas.todayM3),
      todayCostLei: round2(state.gas.todayM3 * state.gas.pricePerM3),
      yesterdayM3: round2(state.gas.yesterdayM3),
      monthM3: round2(state.gas.monthM3),
      pricePerM3: state.gas.pricePerM3,
      flowM3h: round2(state.gas.measuredFlowM3h),
    },
    schedule: {
      enabled: state.schedule.enabled,
      mode: state.schedule.mode,
      away: state.schedule.away,
      preheat: state.schedule.preheat,
      windowGuard: state.schedule.windowGuard,
      activeLevel: state.schedule.activeLevel,
      nextSlotTime: state.schedule.nextSlotTime,
    },
    zones: state.zones.map((z) => ({
      id: z.id,
      name: z.name,
      shortName: z.shortName,
      state: z.state,
      currentTempC: round2(z.currentTemp),
      targetTempC: round1(z.targetTemp),
      scheduleTargetC: round1(z.scheduleTarget),
      humidityPct: z.humidity > 0 ? Math.round(z.humidity) : null,
      isBoost: z.isBoost,
      valveOpen: z.valveOpen,
      dutyPct: round1(z.duty * 100),
      sensorOnline: z.sensorOnline,
      sensorAgeSec: z.sensorAgeSec,
      windowOpen: z.windowOpen,
      frostActive: z.frostActive,
      runtimeToday: formatDurationRo(z.runtimeTodaySec),
    })),
    activeDtcs: activeDtcs.map((d) => ({
      code: d.code,
      name: d.name,
      severity: d.severity,
      zoneId: d.zoneId,
      message: d.message,
    })),
    recentEvents: state.events.slice(0, 6).map((e) => `${e.time} [${e.code}] ${e.message}`),
    params: state.params,
  };
}

const READ_ONLY_ASSISTANT_TOOLS = new Set([
  'get_system_status',
  'get_tpi_diagnostics',
  'navigate_view',
]);

export async function executeAssistantTool(
  name: string,
  args: Record<string, unknown> | undefined,
  ctx: AssistantToolContext,
): Promise<AssistantToolResult> {
  if (ctx.linkOffline && !READ_ONLY_ASSISTANT_TOOLS.has(name)) {
    return {
      ok: false,
      summary: 'Controlerul nu răspunde — comanda a fost blocată (doar citire).',
      error: 'Link offline: only read-only diagnostics and navigation are permitted.',
    };
  }
  const safeArgs = args ?? {};
  const state = ctx.getState();

  switch (name) {
    case 'get_system_status': {
      const snapshot = buildSystemSnapshot(state, ctx.liveMode, ctx.liveFw);
      return {
        ok: true,
        summary: `Status citit: ${state.zones.length} zone, centrală ${state.boiler.on ? 'ON' : 'OFF'}, afară ${state.weather.temp.toFixed(1)}°C.`,
        data: snapshot,
      };
    }

    case 'get_tpi_diagnostics': {
      const zoneArg = typeof safeArgs.zone === 'string' || typeof safeArgs.zone === 'number'
        ? safeArgs.zone
        : undefined;
      if (zoneArg !== undefined) {
        const z = resolveZone(state.zones, zoneArg);
        if (!z) {
          return {
            ok: false,
            summary: `Zona "${String(zoneArg)}" nu a fost găsită.`,
            error: `Zone disponibile: ${state.zones.map((x) => `${x.id}:${x.name}`).join(', ')}`,
          };
        }
        const diag = computeTpiDiagnostic(z, state.weather, state.algoHistory[z.id]);
        return {
          ok: true,
          summary: `Diagnoză TPI ${z.shortName}: ${diag.currentTempC}°C / ${diag.targetTempC}°C (duty ${diag.dutyPct}%).`,
          data: { diagnostic: diag, lastCycles: (state.algoHistory[z.id]?.cycles ?? []).slice(-6) },
        };
      }
      const diagnostics = state.zones.map((z) =>
        computeTpiDiagnostic(z, state.weather, state.algoHistory[z.id]),
      );
      return {
        ok: true,
        summary: `Diagnoză TPI calculată pentru toate cele ${diagnostics.length} zone.`,
        data: { diagnostics },
      };
    }

    case 'set_zone_target': {
      const z = resolveZone(state.zones, safeArgs.zone as string | number | undefined);
      if (!z) {
        return {
          ok: false,
          summary: `Zona "${String(safeArgs.zone ?? '')}" nu există.`,
          error: `Zone disponibile: ${state.zones.map((x) => `${x.id}:${x.name}`).join(', ')}`,
        };
      }
      const rawTarget = Number(safeArgs.targetC);
      if (!Number.isFinite(rawTarget)) {
        return { ok: false, summary: 'Temperatură invalidă.', error: 'targetC trebuie să fie un număr valid.' };
      }
      if (rawTarget < TARGET_MIN_C || rawTarget > TARGET_MAX_C) {
        return {
          ok: false,
          summary: `Temperatura ${rawTarget}°C este în afara limitelor (${TARGET_MIN_C}–${TARGET_MAX_C}°C).`,
          error: `Interval permis: ${TARGET_MIN_C}..${TARGET_MAX_C}°C.`,
        };
      }
      const clamped = round1(rawTarget);
      ctx.onSetZoneTarget(z.id, clamped);
      return {
        ok: true,
        summary: `${z.name}: țintă setată la ${clamped.toFixed(1)}°C.`,
        data: { zoneId: z.id, zoneName: z.name, previousTargetC: z.targetTemp, newTargetC: clamped },
      };
    }

    case 'clear_zone_boost': {
      const z = resolveZone(state.zones, safeArgs.zone as string | number | undefined);
      if (!z) {
        return {
          ok: false,
          summary: `Zona "${String(safeArgs.zone ?? '')}" nu există.`,
          error: `Zone disponibile: ${state.zones.map((x) => `${x.id}:${x.name}`).join(', ')}`,
        };
      }
      ctx.onClearZoneBoost(z.id);
      return {
        ok: true,
        summary: `${z.name}: boost anulat, revenit la program (${z.scheduleTarget.toFixed(1)}°C).`,
        data: { zoneId: z.id, zoneName: z.name, scheduleTargetC: z.scheduleTarget },
      };
    }

    case 'set_away_mode': {
      const enabled = Boolean(safeArgs.enabled);
      const tempC = safeArgs.tempC !== undefined ? Number(safeArgs.tempC) : undefined;
      const hoursUntilReturn =
        safeArgs.hoursUntilReturn !== undefined ? Number(safeArgs.hoursUntilReturn) : undefined;
      if (tempC !== undefined && (!Number.isFinite(tempC) || tempC < 5 || tempC > 25)) {
        return { ok: false, summary: 'Temperatură Away invalidă (5–25°C).', error: 'Interval permis: 5..25°C.' };
      }
      if (hoursUntilReturn !== undefined && (!Number.isFinite(hoursUntilReturn) || hoursUntilReturn < 0)) {
        return { ok: false, summary: 'Durată Away invalidă.', error: 'hoursUntilReturn trebuie să fie >= 0.' };
      }
      ctx.onSetAwayMode(enabled, tempC !== undefined ? round1(tempC) : undefined, hoursUntilReturn);
      return {
        ok: true,
        summary: enabled
          ? `Mod Plecat activat (${(tempC ?? 16).toFixed(1)}°C${hoursUntilReturn && hoursUntilReturn > 0 ? `, ${hoursUntilReturn}h` : ''}).`
          : 'Mod Plecat dezactivat — revenire la program normal.',
        data: { enabled, tempC: tempC ?? 16, hoursUntilReturn: hoursUntilReturn ?? 0 },
      };
    }

    case 'resume_window_pause': {
      const z = resolveZone(state.zones, safeArgs.zone as string | number | undefined);
      if (!z) {
        return {
          ok: false,
          summary: `Zona "${String(safeArgs.zone ?? '')}" nu există.`,
          error: `Zone disponibile: ${state.zones.map((x) => `${x.id}:${x.name}`).join(', ')}`,
        };
      }
      ctx.onResumeWindow(z.id);
      return {
        ok: true,
        summary: `${z.name}: pauza de fereastră deschisă a fost anulată.`,
        data: { zoneId: z.id, zoneName: z.name },
      };
    }

    case 'set_schedule_flag': {
      const flag = safeArgs.flag as 'enabled' | 'preheat' | 'windowGuard';
      if (flag !== 'enabled' && flag !== 'preheat' && flag !== 'windowGuard') {
        return { ok: false, summary: 'Opțiune program necunoscută.', error: 'Valori valide: enabled, preheat, windowGuard.' };
      }
      const value = Boolean(safeArgs.value);
      ctx.onSetScheduleFlag(flag, value);
      const labels = {
        enabled: 'Program automat',
        preheat: 'Pre-încălzire',
        windowGuard: 'Protecție fereastră deschisă',
      };
      return {
        ok: true,
        summary: `${labels[flag]}: ${value ? 'PORNIT' : 'OPRIT'}.`,
        data: { flag, value },
      };
    }

    case 'update_system_param': {
      const key = String(safeArgs.key ?? '') as keyof SystemParams;
      const rawVal = safeArgs.value;
      if (BOOLEAN_PARAM_KEYS.has(key)) {
        const parsedBool =
          typeof rawVal === 'boolean'
            ? rawVal
            : String(rawVal).toLowerCase() === 'true' || String(rawVal) === '1';
        const res = ctx.onUpdateParam(key, parsedBool);
        return res.ok
          ? { ok: true, summary: `Parametru ${key} = ${parsedBool}.`, data: { key, value: parsedBool } }
          : { ok: false, summary: res.error ?? 'Actualizare respinsă.', error: res.error };
      }
      const spec = PARAM_SPECS.find((p) => p.key === key);
      if (!spec) {
        return { ok: false, summary: `Parametru necunoscut: ${key}.`, error: 'Cheie inexistentă în SystemParams.' };
      }
      const numVal = Number(rawVal);
      const check = validateNumericParam(key, numVal);
      if (!check.ok) {
        return { ok: false, summary: check.error ?? 'Valoare în afara limitelor §6.', error: check.error };
      }
      const res = ctx.onUpdateParam(key, numVal);
      return res.ok
        ? {
            ok: true,
            summary: `${spec.label} (${key}) actualizat la ${numVal} ${spec.unit}.`,
            data: { key, value: numVal, unit: spec.unit, safetyCritical: spec.safetyCritical },
          }
        : { ok: false, summary: res.error ?? 'Actualizare respinsă.', error: res.error };
    }

    case 'run_console_command': {
      const cmd = String(safeArgs.command ?? '').trim();
      if (!cmd) {
        return { ok: false, summary: 'Comandă goală.', error: 'Specifică o comandă (ex: STATUS, DIAG, DTC).' };
      }
      const lines = await ctx.onRunConsoleCommand(cmd);
      return {
        ok: true,
        summary: `CLI „${cmd}” (${lines.length} linii).`,
        data: { command: cmd, output: lines.slice(0, 30) },
      };
    }

    case 'navigate_view': {
      const view = safeArgs.view as AssistantViewTarget;
      if (view !== 'dashboard' && view !== 'schedule' && view !== 'admin') {
        return { ok: false, summary: 'Pagină invalidă.', error: 'Valori valide: dashboard, schedule, admin.' };
      }
      const expandZone = safeArgs.expandZone
        ? resolveZone(state.zones, safeArgs.expandZone as string | number)
        : null;
      ctx.onNavigateView(view, expandZone?.id);
      const labels: Record<AssistantViewTarget, string> = {
        dashboard: 'Panou principal',
        schedule: 'Program temperaturi',
        admin: 'Admin & Analitică algoritm',
      };
      return {
        ok: true,
        summary: `Navigat la ${labels[view]}${expandZone ? ` (zona ${expandZone.shortName})` : ''}.`,
        data: { view, expandedZoneId: expandZone?.id ?? null },
      };
    }

    case 'simulate_fault': {
      if (ctx.liveMode) {
        return {
          ok: false,
          summary: 'Simularea defectelor este dezactivată în modul Live ESP32 pentru siguranță.',
          error: 'Disponibil doar în modul Simulator local (?sim=1).',
        };
      }
      const z = resolveZone(state.zones, safeArgs.zone as string | number | undefined);
      if (!z) {
        return {
          ok: false,
          summary: `Zona "${String(safeArgs.zone ?? '')}" nu există.`,
          error: `Zone disponibile: ${state.zones.map((x) => `${x.id}:${x.name}`).join(', ')}`,
        };
      }
      const fault = String(safeArgs.fault ?? '');
      const active = Boolean(safeArgs.active);
      if (fault === 'open_window') {
        ctx.onInjectWindow(z.id, active);
        return { ok: true, summary: `${z.shortName}: fereastră ${active ? 'deschisă (simulat)' : 'închisă'}.` };
      }
      if (fault === 'sensor_offline') {
        ctx.onInjectSensorFault(z.id, !active);
        return { ok: true, summary: `${z.shortName}: senzor BLE ${active ? 'offline / DTC-101' : 'online'}.` };
      }
      if (fault === 'frost') {
        if (!active) {
          return { ok: false, summary: 'Testul anti-îngheț se dezactivează automat când temperatura crește peste prag.' };
        }
        ctx.onInjectFrostTest(z.id);
        return { ok: true, summary: `${z.shortName}: temperatură scăzută la 10.5°C (FR-16.1 anti-îngheț).` };
      }
      return { ok: false, summary: `Scenariu necunoscut: ${fault}.`, error: 'Valori: open_window, sensor_offline, frost.' };
    }

    default:
      return { ok: false, summary: `Tool necunoscut: ${name}.`, error: `Funcția ${name} nu este implementată.` };
  }
}

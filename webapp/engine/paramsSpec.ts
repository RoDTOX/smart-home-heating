declare const __UI_VERSION__: string | undefined;
declare const __UI_COMMIT__: string | undefined;

export const APP_UI_VERSION = typeof __UI_VERSION__ !== 'undefined' ? __UI_VERSION__ : '2.0.0';
export const APP_UI_COMMIT = typeof __UI_COMMIT__ !== 'undefined' ? __UI_COMMIT__ : 'dev';
export const APP_UI_LABEL =
  APP_UI_COMMIT && APP_UI_COMMIT !== 'dev' ? `${APP_UI_VERSION} (${APP_UI_COMMIT})` : APP_UI_VERSION;

import type { ParamSpec, ScheduleMode, SystemParams } from './types';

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

export const MAX_UI_ZONES = 8;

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

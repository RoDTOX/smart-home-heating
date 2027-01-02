import type {
  AirQualityData,
  AlgoCyclePoint,
  BleSensorInfo,
  DiagnosticEvent,
  DtcItem,
  ForecastDay,
  GlobalHistoryPoint,
  HeatingSystemState,
  HeatUpSamplePoint,
  HourlyOutdoorPoint,
  ScheduleLevelName,
  ScheduleMode,
  ScheduleMoment,
  SystemParams,
  ZoneAlgoHistory,
  ZoneHistoryPoint,
  ZoneState,
  ZoneStateCode,
} from './types';
import { findBestAiringWindow } from './tpiMath';

const DAYS_SHORT_RO = ['Dum', 'Lun', 'Mar', 'Mie', 'Joi', 'Vin', 'Sâm'] as const;

let cachedOpenMeteo: {
  fetchedAtMs: number;
  coords: string;
  city: string;
  hum: number;
  wind: number;
  code: number;
  isDay: boolean;
  airQuality?: AirQualityData;
  hourly24?: HourlyOutdoorPoint[];
  bestAiringWindow?: { label: string; aqi: number };
  forecast: ForecastDay[];
} | null = null;
let cachedLocationCoords: string | null = null;

const WEATHER_TTL_MS = 15 * 60 * 1000;
/** After a failed forecast (no internet on the LAN, DNS block) wait before asking again. */
const WEATHER_RETRY_MS = 5 * 60 * 1000;
let weatherFailure: { coords: string; atMs: number } | null = null;

const pendingWriteListeners = new Set<(count: number) => void>();
let pendingWritesCount = 0;

function notifyPendingWrites(): void {
  for (const cb of pendingWriteListeners) cb(pendingWritesCount);
}

export function getPendingWritesCount(): number {
  return pendingWritesCount;
}

export function subscribePendingWrites(cb: (count: number) => void): () => void {
  pendingWriteListeners.add(cb);
  return () => {
    pendingWriteListeners.delete(cb);
  };
}

let cachedHeatUpRates: Record<number, { rateDegPerHour: number; learned: boolean }> = {};

export function invalidateWeatherCache(): void {
  cachedOpenMeteo = null;
  cachedLocationCoords = null;
  weatherFailure = null;
  cachedHeatUpRates = {};
}

/**
 * Loads the forecast in the background and reports whether the cache changed. Never blocks board telemetry:
 * the panel must stay fast when the phone or the LAN has no internet access.
 */
export async function refreshWeather(coords: string): Promise<boolean> {
  if (weatherFailure?.coords === coords && Date.now() - weatherFailure.atMs < WEATHER_RETRY_MS) return false;
  const before = cachedOpenMeteo;
  await fetchOpenMeteoForecast(coords);
  if (cachedOpenMeteo && cachedOpenMeteo !== before) {
    weatherFailure = null;
    return true;
  }
  if (!cachedOpenMeteo || cachedOpenMeteo.coords !== coords || Date.now() - cachedOpenMeteo.fetchedAtMs >= WEATHER_TTL_MS) {
    weatherFailure = { coords, atMs: Date.now() };
  }
  return false;
}

/** Applies the cached forecast to a live state; the outdoor temperature always stays the one read from the board. */
export function applyWeatherCache(state: HeatingSystemState): HeatingSystemState {
  const wx = cachedOpenMeteo;
  if (!wx || wx.coords !== state.weather.coords) return state;
  return {
    ...state,
    weather: {
      ...state.weather,
      city: wx.city,
      hum: wx.hum,
      wind: wx.wind,
      code: wx.code,
      isDay: wx.isDay,
      airQuality: wx.airQuality,
      hourly24: wx.hourly24,
      bestAiringWindow: wx.bestAiringWindow,
      forecast: wx.forecast,
      detailsValid: true,
    },
  };
}

async function fetchOpenMeteoForecast(coords: string): Promise<void> {
  if (cachedOpenMeteo && cachedOpenMeteo.coords === coords && Date.now() - cachedOpenMeteo.fetchedAtMs < WEATHER_TTL_MS) {
    return;
  }
  const parts = coords.split(',').map((s) => Number(s.trim()));
  const lat = Number.isFinite(parts[0]) ? parts[0] : 44.43;
  const lon = Number.isFinite(parts[1]) ? parts[1] : 26.1;
  try {
    const [wxRes, geoRes, aqRes] = await Promise.allSettled([
      fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
          '&current=relative_humidity_2m,wind_speed_10m,weather_code,is_day' +
          '&hourly=temperature_2m,relative_humidity_2m&past_hours=12&forecast_hours=13' +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto',
        { signal: AbortSignal.timeout(4000) },
      ),
      fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=12&accept-language=ro`,
        { signal: AbortSignal.timeout(4000) },
      ),
      fetch(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
          '&current=us_aqi,european_aqi,pm2_5,pm10,nitrogen_dioxide' +
          '&hourly=us_aqi,pm2_5&past_hours=12&forecast_hours=13&timezone=auto',
        { signal: AbortSignal.timeout(4000) },
      ),
    ]);

    const roundOpt = (v: unknown): number | undefined => {
      if (v === undefined || v === null) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? Math.round(n * 10) / 10 : undefined;
    };

    let airQuality: AirQualityData | undefined;
    const aqHourlyByTime = new Map<string, { aqi?: number; pm25?: number }>();
    let aqCurTime: string | undefined;
    if (aqRes.status === 'fulfilled' && aqRes.value.ok) {
      const aqJson = (await aqRes.value.json()) as Record<string, unknown>;
      const aqCur = (aqJson.current as Record<string, unknown>) ?? {};
      const rawUsAqi = aqCur.us_aqi;
      const rawEuAqi = aqCur.european_aqi;
      aqCurTime = typeof aqCur.time === 'string' ? aqCur.time : undefined;
      if (rawUsAqi !== undefined && rawUsAqi !== null && Number.isFinite(Number(rawUsAqi))) {
        airQuality = {
          usAqi: Math.round(Number(rawUsAqi)),
          europeanAqi:
            rawEuAqi !== undefined && rawEuAqi !== null && Number.isFinite(Number(rawEuAqi))
              ? Math.round(Number(rawEuAqi))
              : undefined,
          pm25: roundOpt(aqCur.pm2_5),
          pm10: roundOpt(aqCur.pm10),
          no2: roundOpt(aqCur.nitrogen_dioxide),
          updatedAt: aqCurTime,
        };
      }
      const aqHourly = (aqJson.hourly as Record<string, unknown>) ?? {};
      const aqTimes = Array.isArray(aqHourly.time) ? (aqHourly.time as string[]) : [];
      const aqVals = Array.isArray(aqHourly.us_aqi) ? (aqHourly.us_aqi as unknown[]) : [];
      const pmVals = Array.isArray(aqHourly.pm2_5) ? (aqHourly.pm2_5 as unknown[]) : [];
      for (let i = 0; i < aqTimes.length; i++) {
        const key = String(aqTimes[i]).slice(0, 13);
        const rawH = aqVals[i];
        const aqi = rawH !== undefined && rawH !== null && Number.isFinite(Number(rawH)) ? Math.round(Number(rawH)) : undefined;
        aqHourlyByTime.set(key, { aqi, pm25: roundOpt(pmVals[i]) });
      }
    }

    let resolvedCity = `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    if (geoRes.status === 'fulfilled' && geoRes.value.ok) {
      const geoJson = (await geoRes.value.json()) as Record<string, unknown>;
      const addr = (geoJson.address as Record<string, unknown>) ?? {};
      const candidate =
        addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? addr.suburb ?? addr.county ?? geoJson.name;
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        resolvedCity = candidate.trim();
      }
    }

    if (wxRes.status !== 'fulfilled' || !wxRes.value.ok) {
      if (cachedOpenMeteo && cachedOpenMeteo.coords === coords) {
        cachedOpenMeteo = {
          ...cachedOpenMeteo,
          city: resolvedCity,
          airQuality: airQuality ?? cachedOpenMeteo.airQuality,
        };
      }
      return;
    }
    const j = (await wxRes.value.json()) as Record<string, unknown>;
    const cur = (j.current as Record<string, unknown>) ?? {};
    const daily = (j.daily as Record<string, unknown>) ?? {};
    const times = Array.isArray(daily.time) ? (daily.time as string[]) : [];
    const codes = Array.isArray(daily.weather_code) ? (daily.weather_code as number[]) : [];
    const highs = Array.isArray(daily.temperature_2m_max) ? (daily.temperature_2m_max as number[]) : [];
    const lows = Array.isArray(daily.temperature_2m_min) ? (daily.temperature_2m_min as number[]) : [];
    const forecast: ForecastDay[] = times.slice(0, 4).map((iso, i) => {
      const d = new Date(`${iso}T12:00:00`);
      return {
        day: i === 0 ? 'Azi' : (DAYS_SHORT_RO[d.getDay()] ?? iso.slice(5)),
        code: Number(codes[i] ?? 0),
        hi: Math.round(Number(highs[i] ?? 0)),
        lo: Math.round(Number(lows[i] ?? 0)),
      };
    });

    const wxHourly = (j.hourly as Record<string, unknown>) ?? {};
    const wxTimes = Array.isArray(wxHourly.time) ? (wxHourly.time as string[]) : [];
    const wxTemps = Array.isArray(wxHourly.temperature_2m) ? (wxHourly.temperature_2m as unknown[]) : [];
    const wxHums = Array.isArray(wxHourly.relative_humidity_2m) ? (wxHourly.relative_humidity_2m as unknown[]) : [];
    const nowKey = (() => {
      if (typeof cur.time === 'string' && cur.time.length >= 13) return cur.time.slice(0, 13);
      if (aqCurTime && aqCurTime.length >= 13) return aqCurTime.slice(0, 13);
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
    })();
    const todayDate = nowKey.slice(0, 10);
    const dayTagFor = (dateStr: string): 'Ieri' | 'Azi' | 'Mâine' =>
      dateStr < todayDate ? 'Ieri' : dateStr > todayDate ? 'Mâine' : 'Azi';
    const hourly24: HourlyOutdoorPoint[] = [];
    if (wxTimes.length > 0) {
      for (let i = 0; i < wxTimes.length && hourly24.length < 25; i++) {
        const iso = String(wxTimes[i]);
        const hourKey = iso.slice(0, 13);
        const aqH = aqHourlyByTime.get(hourKey);
        const rawH = wxHums[i];
        const hum =
          rawH !== undefined && rawH !== null && Number.isFinite(Number(rawH))
            ? Math.round(Number(rawH))
            : undefined;
        hourly24.push({
          label: `${iso.slice(11, 13)}:00`,
          dayTag: dayTagFor(iso.slice(0, 10)),
          isNow: hourKey === nowKey,
          isFuture: hourKey > nowKey,
          temp: roundOpt(wxTemps[i]),
          ...(hum !== undefined ? { hum } : {}),
          aqi: aqH?.aqi,
          pm25: aqH?.pm25,
        });
      }
    } else if (aqHourlyByTime.size > 0) {
      for (const [k, v] of aqHourlyByTime.entries()) {
        hourly24.push({
          label: `${k.slice(11, 13)}:00`,
          dayTag: dayTagFor(k.slice(0, 10)),
          isNow: k === nowKey,
          isFuture: k > nowKey,
          aqi: v.aqi,
          pm25: v.pm25,
        });
        if (hourly24.length >= 25) break;
      }
    }
    if (hourly24.length > 0 && !hourly24.some((p) => p.isNow)) {
      const firstFuture = hourly24.findIndex((p) => p.isFuture);
      const fallbackNow = firstFuture > 0 ? firstFuture - 1 : 0;
      hourly24[fallbackNow] = { ...hourly24[fallbackNow], isNow: true, isFuture: false };
    }
    const bestAiringWindow = findBestAiringWindow(hourly24, airQuality?.usAqi, airQuality?.pm25);

    cachedOpenMeteo = {
      fetchedAtMs: Date.now(),
      coords,
      city: resolvedCity,
      hum: Math.round(Number(cur.relative_humidity_2m ?? 70)),
      wind: Math.round(Number(cur.wind_speed_10m ?? 10)),
      code: Number(cur.weather_code ?? 0),
      isDay: Number(cur.is_day ?? 1) === 1,
      airQuality,
      hourly24: hourly24.length > 0 ? hourly24 : undefined,
      bestAiringWindow,
      forecast,
    };
  } catch {
    // ignore offline / CORS timeout; keep previous forecast
  }
}

const ADMIN_AUTH_STORAGE_KEY = 'sh_admin_pass_v2';
type AuthPromptRequest = (retry: () => Promise<void>, cancel?: () => void) => void;
let authRequiredHandler: AuthPromptRequest | null = null;
let activeCloudDeviceId: string | null = null;

export function setCloudDeviceId(deviceId: string | null): void {
  activeCloudDeviceId = deviceId ? deviceId.trim() : null;
}

export function resolveEspPath(path: string): string {
  if (!activeCloudDeviceId) return path;
  const clean = path.replace(/^\/+/, '');
  if (clean.startsWith('api/')) {
    return `/api/devices/${encodeURIComponent(activeCloudDeviceId)}/${clean}`;
  }
  return path;
}

export function setAuthRequiredHandler(fn: AuthPromptRequest | null): void {
  authRequiredHandler = fn;
}

export function setAdminPassword(password: string): void {
  try {
    localStorage.setItem(ADMIN_AUTH_STORAGE_KEY, password);
    sessionStorage.setItem(ADMIN_AUTH_STORAGE_KEY, password);
  } catch {
    // ignore storage errors
  }
}

export function clearAdminPassword(): void {
  try {
    localStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
    sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasAdminPassword(): boolean {
  try {
    return Boolean(localStorage.getItem(ADMIN_AUTH_STORAGE_KEY) || sessionStorage.getItem(ADMIN_AUTH_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'X-Requested-With': 'fetch' };
  try {
    // Use X-SH-Pass instead of Authorization so reverse-proxy Basic Auth (e.g. nginx on hub.mysmarthome.cc) is never overwritten
    const pass = localStorage.getItem(ADMIN_AUTH_STORAGE_KEY) || sessionStorage.getItem(ADMIN_AUTH_STORAGE_KEY);
    if (pass) h['X-SH-Pass'] = pass;
  } catch {
    // ignore
  }
  return h;
}

// A socket that never answers (Wi-Fi drop, board restarting) must not block polling forever
const GET_TIMEOUT_LOCAL_MS = 20000;
/** Longer than the 32 s the hub waits for a command relayed to the board (CMD_WAIT_TIMEOUT_SEC). */
const GET_TIMEOUT_CLOUD_MS = 40000;
/** The polled snapshot answers fast (hub: from its database), so a dead link shows up quickly. */
const SNAPSHOT_TIMEOUT_MS = 8000;

/** Old WebViews on wall tablets have no AbortSignal.timeout: there the request simply has no limit, as before. */
function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
}

// Limit concurrent HTTP sockets to ESP32 (PB-134): prevents lwIP TCP burst dips below 60 KB heap
const MAX_CONCURRENT_ESP32_REQ = 2;
let esp32ActiveReq = 0;
const esp32ReqQueue: Array<() => void> = [];

async function withEsp32Slot<T>(fn: () => Promise<T>): Promise<T> {
  if (esp32ActiveReq >= MAX_CONCURRENT_ESP32_REQ) {
    await new Promise<void>((resolve) => esp32ReqQueue.push(resolve));
  }
  esp32ActiveReq++;
  try {
    return await fn();
  } finally {
    esp32ActiveReq--;
    const next = esp32ReqQueue.shift();
    if (next) next();
  }
}

export interface ApiTraceEntry {
  id: number;
  time: string;
  method: 'GET' | 'POST';
  path: string;
  payload?: string;
  status: number;
  ms: number;
  ok: boolean;
}

const MAX_API_TRACE = 80;
let apiTraceSeq = 1;
const apiTraceRing: ApiTraceEntry[] = [];
const apiTraceListeners = new Set<() => void>();

function formatNowHms(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function recordApiTrace(entry: Omit<ApiTraceEntry, 'id' | 'time'>): void {
  apiTraceRing.push({ id: apiTraceSeq++, time: formatNowHms(), ...entry });
  if (apiTraceRing.length > MAX_API_TRACE) apiTraceRing.shift();
  apiTraceListeners.forEach((fn) => fn());
}

export function getApiTrace(): ApiTraceEntry[] {
  return [...apiTraceRing];
}

export function clearApiTrace(): void {
  apiTraceRing.length = 0;
  apiTraceListeners.forEach((fn) => fn());
}

export function subscribeApiTrace(fn: () => void): () => void {
  apiTraceListeners.add(fn);
  return () => apiTraceListeners.delete(fn);
}

export async function apiGet<T = unknown>(path: string, timeoutMs?: number): Promise<T> {
  const target = resolveEspPath(path);
  return withEsp32Slot(async () => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const res = await fetch(target, {
        headers: authHeaders(),
        credentials: 'same-origin',
        signal: timeoutSignal(timeoutMs ?? (activeCloudDeviceId ? GET_TIMEOUT_CLOUD_MS : GET_TIMEOUT_LOCAL_MS)),
      });
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      recordApiTrace({ method: 'GET', path: target, status: res.status, ms, ok: res.ok });
      if (!res.ok) {
        throw new Error(`${path} HTTP ${res.status}`);
      }
      return res.json() as Promise<T>;
    } catch (err) {
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      if (!(err instanceof Error && err.message.startsWith(`${path} HTTP `))) {
        recordApiTrace({ method: 'GET', path: target, status: 0, ms, ok: false });
      }
      if (err instanceof Error && err.name === 'TimeoutError') throw new Error('Controlerul nu a răspuns la timp.');
      throw err;
    }
  });
}

export async function apiPost<T = unknown>(
  path: string,
  params?: Record<string, string | number | boolean> | unknown,
  isJson = false,
  skipAuthModal = false,
): Promise<T> {
  const trackPending =
    path !== 'api/auth/verify' &&
    path !== 'api/console/tail' &&
    path !== 'api/ota/check' &&
    path !== 'api/ota/pull' &&
    path !== 'api/ota/abort' &&
    path !== 'api/system/reboot' &&
    !path.startsWith('api/assistant/');
  if (trackPending) {
    pendingWritesCount++;
    notifyPendingWrites();
  }
  const target = resolveEspPath(path);
  let resPayload: { ok: boolean; status: number; text: string };
  try {
    resPayload = await withEsp32Slot(async () => {
      const headers: Record<string, string> = { ...authHeaders() };
      let body: string | undefined;
      if (params !== undefined) {
        if (isJson) {
          headers['Content-Type'] = 'application/json';
          body = JSON.stringify(params);
        } else {
          const usp = new URLSearchParams();
          for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
            if (v !== undefined && v !== null) usp.set(k, String(v));
          }
          body = usp.toString();
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
      }
      const payloadPreview = body ? (body.length > 120 ? `${body.slice(0, 120)}…` : body) : undefined;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const res = await fetch(target, { method: 'POST', headers, body, credentials: 'same-origin' });
        const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
        recordApiTrace({ method: 'POST', path: target, payload: payloadPreview, status: res.status, ms, ok: res.ok });
        const resText = await res.text();
        return { ok: res.ok, status: res.status, text: resText };
      } catch (err) {
        const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
        recordApiTrace({ method: 'POST', path: target, payload: payloadPreview, status: 0, ms, ok: false });
        throw err;
      }
    });
  } finally {
    if (trackPending) {
      pendingWritesCount = Math.max(0, pendingWritesCount - 1);
      notifyPendingWrites();
    }
  }
  const { ok, status, text } = resPayload;

  if (!ok) {
    if (
      !activeCloudDeviceId &&
      !skipAuthModal &&
      (status === 401 || status === 403) &&
      path !== 'api/auth/verify' &&
      path !== 'api/console/send' &&
      authRequiredHandler
    ) {
      return await new Promise<T>((resolve, reject) => {
        authRequiredHandler?.(
          async () => {
            try {
              resolve(await apiPost<T>(path, params, isJson, true));
            } catch (retryErr) {
              reject(retryErr);
            }
          },
          () => reject(new Error('Autentificare anulată.')),
        );
      });
    }
    let msg = `${path} HTTP ${status}`;
    if (text) {
      try {
        const j = JSON.parse(text) as { message?: string; error?: string };
        if (j.message) msg = j.message;
        else if (j.error) msg = j.error;
      } catch {
        // ignore non-json error body
      }
    }
    if (
      activeCloudDeviceId &&
      path.startsWith('api/schedule/') &&
      (msg.includes('response_too_large') || text.includes('response_too_large'))
    ) {
      return { status: 'ok' } as unknown as T;
    }
    throw new Error(msg);
  }

  if (!text) return {} as T;
  if (
    activeCloudDeviceId &&
    path.startsWith('api/schedule/') &&
    text.includes('response_too_large')
  ) {
    return { status: 'ok' } as unknown as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return { status: 'ok', raw: text } as unknown as T;
  }
}

function mapZoneStateCode(raw: string | undefined, enabled: boolean, frostActive: boolean, windowPause: boolean, sensorFault: boolean): ZoneStateCode {
  if (!enabled) return 'DISABLED';
  if (raw === 'MONITOR') return 'MONITOR';
  if (frostActive || raw === 'FROST') return 'FROST';
  if (windowPause || raw === 'WINDOW') return 'WINDOW';
  if (sensorFault || raw === 'FAULT') return 'FAULT';
  if (raw === 'ACQUIRING') return 'ACQUIRING';
  if (raw === 'HEATING') return 'HEATING';
  return 'IDLE';
}

function formatEpochHm(epochSec: number): string {
  if (!epochSec || epochSec < 1000000000) return '--:--';
  const d = new Date(epochSec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatEpochDateTimeSec(epochSec: number, timeValid = true): string {
  if (!timeValid || !epochSec || epochSec < 1000000000) {
    return epochSec > 0 ? `boot +${epochSec}s` : '--.-- --:--:--';
  }
  const d = new Date(epochSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${mi}:${ss}`;
}

function dtcLabel(code: string): string {
  const map: Record<string, string> = {
    'DTC-101': 'Senzor fără semnal',
    'DTC-102': 'Baterie slabă la senzor',
    'DTC-103': 'Temperatură în afara limitelor',
    'DTC-104': 'Senzor instabil (salturi)',
    'DTC-105': 'Semnal slab la senzor',
    'DTC-201': 'Pauză protecție comenzi centrală',
    'DTC-202': 'Zonă fără efect termic',
    'DTC-203': 'Supratemperatură zonă',
    'DTC-204': 'Centrală nu încălzește',
    'DTC-301': 'Calibrare termică resetată',
    'DTC-302': 'Ceas nesincronizat la internet',
    'DTC-303': 'Revenire automată la versiunea anterioară',
    'DTC-304': 'Autotest sistem eșuat',
    'DTC-401': 'Semnal Wi-Fi slab',
    'DTC-402': 'Memorie internă încărcată temporar',
    'DTC-403': 'Parolă implicită activă',
  };
  return map[code] ?? 'Atenționare sistem';
}

function formatShortEpochDateTime(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${mi}`;
}

function formatLeadMinutes(totalMin: number): string {
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${totalMin} min`;
}

export function mapRawDiagnosticEvents(
  rawEvents: Record<string, unknown>[],
  zones: Array<{ id: number; name: string }>,
): DiagnosticEvent[] {
  return rawEvents.slice(0, 15).map((ev, idx) => {
    const tRaw = String(ev.type ?? 'safety');
    const evType: DiagnosticEvent['type'] =
      tRaw === 'dtc-raised' ||
      tRaw === 'dtc-cleared' ||
      tRaw === 'restart' ||
      tRaw === 'away-on' ||
      tRaw === 'away-off' ||
      tRaw === 'away-preheat' ||
      tRaw === 'admin'
        ? tRaw
        : 'safety';
    const code = String(ev.code ?? '');
    const zId = Number(ev.zone ?? 0);
    const zObj = zId > 0 ? zones.find((z) => z.id === zId) : undefined;
    const zName =
      zId > 0
        ? `Z${zId}${zObj && zObj.name !== `Zona ${zId}` ? ` · ${zObj.name}` : ''}`
        : '';
    const desc = code ? dtcLabel(code) : 'Eveniment';
    let msg: string;
    let outCode = code;
    if (evType === 'restart') {
      msg = 'Repornire sistem finalizată.';
      outCode = code || 'SYS-REBOOT';
    } else if (evType === 'away-preheat') {
      const leadMin = Math.max(0, Math.round(Number(ev.value ?? 0)));
      msg =
        leadMin > 0
          ? `Mod Plecat încheiat — pre-încălzire pentru sosire (${formatLeadMinutes(leadMin)} înainte).`
          : 'Mod Plecat încheiat automat la ora de întoarcere.';
      outCode = 'AWAY-ARRIVAL';
    } else if (evType === 'away-on') {
      const untilEp = Number(ev.value ?? 0);
      msg =
        untilEp > 1700000000
          ? `Mod Plecat activat (întoarcere ${formatShortEpochDateTime(untilEp)}).`
          : 'Mod Plecat activat.';
      outCode = 'AWAY-ON';
    } else if (evType === 'away-off') {
      msg = 'Mod Plecat dezactivat manual.';
      outCode = 'AWAY-OFF';
    } else if (evType === 'dtc-raised') {
      msg = `${desc} · alertă activă${zName ? ` (${zName})` : ''}`;
      outCode = code || 'INFO';
    } else if (evType === 'dtc-cleared') {
      msg = `${desc} · rezolvat${zName ? ` (${zName})` : ''}`;
      outCode = code || 'INFO';
    } else {
      msg = `${desc} (${String(ev.value ?? '')})`;
      outCode = code || 'INFO';
    }
    return {
      id: idx + 1,
      time: formatEpochDateTimeSec(Number(ev.time ?? 0), ev.timeValid !== false),
      type: evType,
      code: outCode,
      zone: zId > 0 ? zId : undefined,
      message: msg,
    };
  });
}

/** Raw sections of GET /api/snapshot. */
export interface LiveSnapshot {
  zones?: Record<string, unknown>;
  boilerStatus?: Record<string, unknown>;
  diag?: Record<string, unknown>;
  ble?: Record<string, unknown>;
  schedule?: Record<string, unknown>;
}

export interface LiveFetchResult {
  snapshot: LiveSnapshot;
  state: HeatingSystemState;
  fwVersion: string;
  gitCommit: string;
}

export const ALL_ZONE_IDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export function decodeZoneMask(mask: unknown): number[] {
  const num = Number(mask);
  if (!Number.isFinite(num) || num <= 0) return [];
  const bits = Math.trunc(num);
  const ids: number[] = [];
  for (let bit = 0; bit < 12; bit++) {
    if ((bits & (1 << bit)) !== 0) ids.push(bit + 1);
  }
  return ids;
}

export function mapRawDtcItem(
  d: Record<string, unknown>,
  fallbackTime: string,
  resolveText: (s: string) => string = (s) => s,
): DtcItem {
  const code = String(d.code ?? 'DTC');
  const rawName = d.name ? String(d.name) : '';
  const friendly = dtcLabel(code);
  const s = String(d.severity ?? '').toUpperCase();
  const severity: 'ok' | 'warn' | 'danger' =
    s === 'DANGER' || s === 'ERROR' || s === 'CRITICAL'
      ? 'danger'
      : s === 'WARN' || s === 'WARNING'
        ? 'warn'
        : 'ok';
  const ff = d.freezeFrame ? resolveText(String(d.freezeFrame)) : '';
  const zoneIds = decodeZoneMask(d.zoneMask);
  const zoneId = zoneIds[0] ?? (d.zone ? Number(d.zone) : undefined);
  return {
    code,
    name: rawName && rawName !== code ? rawName : friendly,
    severity,
    active: Boolean(d.active ?? true),
    zoneId,
    zoneIds: zoneIds.length > 0 ? zoneIds : zoneId ? [zoneId] : undefined,
    at: String(d.at ?? fallbackTime ?? '--:--'),
    message: resolveText(String(d.message ?? '')),
    freezeFrame: ff || undefined,
    count: Number(d.count ?? 1),
  };
}

export const VALVE_BIT_BY_ZONE: Record<number, number> = {
  1: 0x04,
  2: 0x08,
  3: 0x10,
  4: 0x100,
  5: 0x200,
  6: 0x400,
  7: 0x800,
  8: 0x1000,
};

export function readPointZoneTemp(p: unknown[], zi: number): number {
  if (zi >= 1 && zi <= 3) return Number(p[zi] ?? 0);
  const extIdx = 5 + (zi - 3);
  return p.length > extIdx ? Number(p[extIdx] ?? 0) : 0;
}

function rotateHistoryRing(
  pts: unknown[][],
  currentSlot: number,
  companion?: unknown[][] | null,
): { ordered: unknown[][]; orderedCompanion: Array<unknown[] | undefined> | null } {
  const n = pts.length;
  if (n === 0) return { ordered: [], orderedCompanion: companion ? [] : null };
  const hasComp = Array.isArray(companion) && companion.length === n;
  const bySlot = new Map<number, { row: unknown[]; comp?: unknown[] }>();
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (Array.isArray(p) && p.length >= 6) {
      bySlot.set(Number(p[0]), { row: p, comp: hasComp ? (companion![i] as unknown[]) : undefined });
    }
  }
  const maxSlot = Math.max(n - 1, currentSlot);
  const out: unknown[][] = [];
  const outComp: Array<unknown[] | undefined> = [];
  for (let offset = 1; offset <= maxSlot + 1; offset++) {
    const s = (currentSlot + offset) % (maxSlot + 1);
    const entry = bySlot.get(s);
    if (entry) {
      out.push(entry.row);
      if (hasComp) outComp.push(entry.comp);
    }
  }
  if (out.length > 0) {
    return { ordered: out, orderedCompanion: hasComp ? outComp : null };
  }
  return { ordered: pts, orderedCompanion: hasComp ? (companion as unknown[][]) : null };
}

export function parseHist24Points(
  hist24Json: { points?: unknown; humidities?: unknown; stepSec?: unknown; currentSlot?: unknown },
  rawZones: Array<Record<string, unknown>>,
  nowSec = Math.floor(Date.now() / 1000),
): Record<number, ZoneHistoryPoint[]> {
  const histByZone: Record<number, ZoneHistoryPoint[]> = {};
  for (const rz of rawZones) {
    const zid = Number(rz.id ?? 0);
    if (zid > 0) histByZone[zid] = [];
  }
  for (const zi of ALL_ZONE_IDS) histByZone[zi] = [];

  if (!Array.isArray(hist24Json.points)) return histByZone;
  const rawPts = hist24Json.points as unknown[][];
  const stepSec = Number(hist24Json.stepSec ?? 300);
  const currentSlot = Number(hist24Json.currentSlot ?? Math.max(0, rawPts.length - 1));
  const { ordered, orderedCompanion: orderedHums } = rotateHistoryRing(
    rawPts,
    currentSlot,
    Array.isArray(hist24Json.humidities) ? (hist24Json.humidities as unknown[][]) : null,
  );

  // Keep only genuinely recorded readings (> 1.0°C for zones, > -90°C for outdoor);
  // never pre-seed or invent flat lines before a zone reports or across missing outdoor data.
  const hasValidZoneData: Record<number, boolean> = {};
  const cleanSlots: Array<{ epoch: number; z: Record<number, number>; h: Record<number, number>; out: number; flags: number }> = [];
  const total = ordered.length;
  for (let idx = 0; idx < total; idx++) {
    const p = ordered[idx];
    if (!Array.isArray(p) || p.length < 6) continue;
    const flags = Number(p[5] ?? 0);
    if ((flags & 0x80) === 0) continue;
    const zVals: Record<number, number> = {};
    const hVals: Record<number, number> = {};
    const hRow = orderedHums?.[idx];
    for (const zi of ALL_ZONE_IDS) {
      const rawT = readPointZoneTemp(p, zi);
      if (Number.isFinite(rawT) && rawT > 1.0) {
        hasValidZoneData[zi] = true;
        zVals[zi] = rawT;
      }
      if (Array.isArray(hRow)) {
        const rawH = Number(hRow[zi - 1] ?? 0);
        if (Number.isFinite(rawH) && rawH >= 1 && rawH <= 100) {
          hVals[zi] = Math.round(rawH);
        }
      }
    }
    const rawOut = p[4] === null || p[4] === undefined || p[4] === '' ? Number.NaN : Number(p[4]);
    const out = Number.isFinite(rawOut) && rawOut > -90 ? rawOut : Number.NaN;
    const tEpoch = nowSec - (total - 1 - idx) * stepSec;
    cleanSlots.push({ epoch: tEpoch, z: zVals, h: hVals, out, flags });
  }

  if (cleanSlots.length === 0) return histByZone;

  const byHour = new Map<number, typeof cleanSlots>();
  for (const s of cleanSlots) {
    const d = new Date(s.epoch * 1000);
    d.setMinutes(0, 0, 0);
    const hrKey = Math.floor(d.getTime() / 1000);
    const arr = byHour.get(hrKey);
    if (arr) arr.push(s);
    else byHour.set(hrKey, [s]);
  }
  const sortedHours = Array.from(byHour.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(-24);

  const expectedSlots = Math.max(1, Math.round(3600 / stepSec));
  const slotMin = stepSec / 60;

  for (let hIdx = 0; hIdx < sortedHours.length; hIdx++) {
    const [hrEpoch, slice] = sortedHours[hIdx];
    const isLastHour = hIdx === sortedHours.length - 1;
    const isPartialHour = isLastHour && slice.length < expectedSlots;
    const denom = isPartialHour ? expectedSlots : slice.length;
    const d = new Date(hrEpoch * 1000);
    const label = `${String(d.getHours()).padStart(2, '0')}:00`;
    const outVals = slice.map((s) => s.out).filter((v) => Number.isFinite(v) && v > -90);
    const avgOut =
      outVals.length > 0
        ? Math.round((outVals.reduce((a, v) => a + v, 0) / outVals.length) * 10) / 10
        : Number.NaN;
    const boilerOnCount = slice.filter((s) => (s.flags & 0x01) !== 0).length;
    const boilerDuty = boilerOnCount / denom;
    const boilerMinutesOn = isPartialHour
      ? Math.round(boilerOnCount * slotMin)
      : Math.round(boilerDuty * 60);
    const elapsedMinutes = Math.round(slice.length * slotMin);
    for (const zi of ALL_ZONE_IDS) {
      if (!hasValidZoneData[zi]) continue;
      const zVals = slice
        .map((s) => s.z[zi])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1.0);
      if (zVals.length === 0) continue;
      const avgZ = zVals.reduce((a, v) => a + v, 0) / zVals.length;
      const vBit = VALVE_BIT_BY_ZONE[zi] ?? 0x01;
      const onCount = slice.filter((s) => (s.flags & vBit) !== 0).length;
      const valve = onCount / denom;
      const minutesOn = isPartialHour ? Math.round(onCount * slotMin) : Math.round(valve * 60);
      const zMeta = rawZones.find((rz) => Number(rz.id) === zi);
      const zTarget = zMeta ? Number(zMeta.effectiveTarget ?? zMeta.targetTemp ?? 22) : 22;
      const hVals = slice
        .map((s) => s.h[zi])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100);
      const avgHum =
        hVals.length > 0
          ? Math.round(hVals.reduce((a, v) => a + v, 0) / hVals.length)
          : undefined;
      histByZone[zi].push({
        hourLabel: label,
        temp: Math.round(avgZ * 10) / 10,
        target: zTarget,
        outdoor: avgOut,
        valve,
        ...(avgHum !== undefined ? { humidity: avgHum } : {}),
        boilerDuty,
        slotsCount: slice.length,
        minutesOn,
        boilerMinutesOn,
        elapsedMinutes,
        isPartialHour,
      });
    }
  }

  return histByZone;
}

export function syncLatestHistory24Point(
  history: ZoneHistoryPoint[],
  live: { temp?: number; target?: number; outdoor?: number; humidity?: number; nowHourLabel?: string },
): ZoneHistoryPoint[] {
  if (history.length === 0) return history;
  const last = history[history.length - 1];
  const isCurrentHour =
    last.isPartialHour === true ||
    (live.nowHourLabel !== undefined && last.hourLabel === live.nowHourLabel);
  if (!isCurrentHour) return history;

  const round1 = (v: number) => Math.round(v * 10) / 10;
  const nextTemp =
    typeof live.temp === 'number' && Number.isFinite(live.temp) && live.temp > 1.0
      ? round1(live.temp)
      : last.temp;
  const nextTarget =
    typeof live.target === 'number' && Number.isFinite(live.target) && live.target > 1.0
      ? round1(live.target)
      : last.target;
  const nextOutdoor =
    typeof live.outdoor === 'number' && Number.isFinite(live.outdoor) && live.outdoor > -90
      ? round1(live.outdoor)
      : last.outdoor;
  const nextHum =
    typeof live.humidity === 'number' && Number.isFinite(live.humidity) && live.humidity >= 1 && live.humidity <= 100
      ? Math.round(live.humidity)
      : last.humidity;

  if (
    nextTemp === last.temp &&
    nextTarget === last.target &&
    nextOutdoor === last.outdoor &&
    nextHum === last.humidity
  ) {
    return history;
  }
  return [
    ...history.slice(0, -1),
    {
      ...last,
      temp: nextTemp,
      target: nextTarget,
      outdoor: nextOutdoor,
      ...(nextHum !== undefined ? { humidity: nextHum } : {}),
    },
  ];
}

export function parseHist5dPoints(
  hist5dJson: { points?: unknown; humidities?: unknown; stepSec?: unknown; currentSlot?: unknown },
  nowSec = Math.floor(Date.now() / 1000),
): GlobalHistoryPoint[] {
  if (!Array.isArray(hist5dJson.points)) return [];
  const rawPts = hist5dJson.points as unknown[][];
  const stepSec = Number(hist5dJson.stepSec ?? 1800);
  const currentSlot = Number(hist5dJson.currentSlot ?? Math.max(0, rawPts.length - 1));
  const { ordered, orderedCompanion: orderedHums } = rotateHistoryRing(
    rawPts,
    currentSlot,
    Array.isArray(hist5dJson.humidities) ? (hist5dJson.humidities as unknown[][]) : null,
  );

  const hasValidZoneData5d: Record<number, boolean> = {};
  const hasValidHumData5d: Record<number, boolean> = {};
  const valid5d: Array<GlobalHistoryPoint & { boilerDuty: number }> = [];
  const total = ordered.length;

  for (let idx = 0; idx < total; idx++) {
    const p = ordered[idx];
    if (!Array.isArray(p) || p.length < 6) continue;
    const flags = Number(p[5] ?? 0);
    if ((flags & 0x80) === 0) continue;
    const zoneTemps: Record<number, number> = {};
    const zoneHumidities: Record<number, number> = {};
    const hRow = orderedHums?.[idx];
    for (const zi of ALL_ZONE_IDS) {
      const rawT = readPointZoneTemp(p, zi);
      if (Number.isFinite(rawT) && rawT > 1.0) {
        hasValidZoneData5d[zi] = true;
        zoneTemps[zi] = Math.round(rawT * 10) / 10;
      }
      if (Array.isArray(hRow)) {
        const rawH = Number(hRow[zi - 1] ?? 0);
        if (Number.isFinite(rawH) && rawH >= 1 && rawH <= 100) {
          hasValidHumData5d[zi] = true;
          zoneHumidities[zi] = Math.round(rawH);
        }
      }
    }
    const rawOut = p[4] === null || p[4] === undefined || p[4] === '' ? Number.NaN : Number(p[4]);
    const out = Number.isFinite(rawOut) && rawOut > -90 ? Math.round(rawOut * 10) / 10 : Number.NaN;
    const tEpoch = nowSec - (total - 1 - idx) * stepSec;
    const d = new Date(tEpoch * 1000);
    const label = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}h`;
    const exactDuty =
      typeof p[11] === 'number' && Number.isFinite(p[11])
        ? Math.max(0, Math.min(1, p[11]))
        : undefined;
    const boilerDuty = exactDuty !== undefined ? exactDuty : (flags & 0x01) !== 0 ? 1 : 0;
    const boilerOn = (flags & 0x01) !== 0 || boilerDuty > 0;
    valid5d.push({
      label,
      z1: zoneTemps[1] ?? 0,
      z2: zoneTemps[2] ?? 0,
      z3: zoneTemps[3] ?? 0,
      zoneTemps,
      ...(Object.keys(zoneHumidities).length > 0 ? { zoneHumidities } : {}),
      outdoor: out,
      boilerOn,
      boilerDuty,
    });
  }

  if (valid5d.length === 0) return [];
  const targetBuckets = 40;
  if (valid5d.length <= targetBuckets) return valid5d;

  const bucketSize = Math.ceil(valid5d.length / targetBuckets);
  const aggregated: GlobalHistoryPoint[] = [];
  for (let i = 0; i < valid5d.length; i += bucketSize) {
    const slice = valid5d.slice(i, i + bucketSize);
    const len = slice.length;
    const zoneTemps: Record<number, number> = {};
    const zoneHumidities: Record<number, number> = {};
    for (const zi of ALL_ZONE_IDS) {
      if (hasValidZoneData5d[zi]) {
        const vals = slice
          .map((p) => p.zoneTemps?.[zi])
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1.0);
        if (vals.length > 0) {
          zoneTemps[zi] = Math.round((vals.reduce((a, v) => a + v, 0) / vals.length) * 10) / 10;
        }
      }
      if (hasValidHumData5d[zi]) {
        const hVals = slice
          .map((p) => p.zoneHumidities?.[zi])
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100);
        if (hVals.length > 0) {
          zoneHumidities[zi] = Math.round(hVals.reduce((a, v) => a + v, 0) / hVals.length);
        }
      }
    }
    const outVals = slice.map((p) => p.outdoor).filter((v) => Number.isFinite(v) && v > -90);
    const avgOut =
      outVals.length > 0
        ? Math.round((outVals.reduce((a, v) => a + v, 0) / outVals.length) * 10) / 10
        : Number.NaN;
    const avgDuty = slice.reduce((a, p) => a + p.boilerDuty, 0) / len;
    aggregated.push({
      label: slice[slice.length - 1].label,
      z1: zoneTemps[1] ?? 0,
      z2: zoneTemps[2] ?? 0,
      z3: zoneTemps[3] ?? 0,
      zoneTemps,
      ...(Object.keys(zoneHumidities).length > 0 ? { zoneHumidities } : {}),
      outdoor: avgOut,
      boilerOn: slice.some((p) => p.boilerOn),
      boilerDuty: avgDuty,
    });
  }
  return aggregated;
}

export function resolveParamsFromSysCfg(
  prevParams: SystemParams,
  prevLoaded: boolean | undefined,
  sysCfgJson: Record<string, unknown> | null,
): { params: SystemParams; paramsLoaded: boolean } {
  if (!sysCfgJson) {
    return { params: prevParams, paramsLoaded: Boolean(prevLoaded) };
  }
  return {
    paramsLoaded: true,
    params: {
      ...prevParams,
      interlockDelay: Number(sysCfgJson.actuatorDelaySec ?? prevParams.interlockDelay),
      overrun: Number(sysCfgJson.pumpOverrunSec ?? prevParams.overrun),
      burnerMinRun: Number(sysCfgJson.burnerMinRunSec ?? prevParams.burnerMinRun),
      burnerMinPause: Number(sysCfgJson.burnerMinPauseSec ?? prevParams.burnerMinPause),
      frostTemp: Number(sysCfgJson.freezeProtectionTemp ?? prevParams.frostTemp),
      sensorTimeout: Number(sysCfgJson.sensorTimeoutSec ?? prevParams.sensorTimeout),
      hysteresis: Number(sysCfgJson.hysteresis ?? prevParams.hysteresis),
      windowThreshold: Number(sysCfgJson.windowThreshold ?? prevParams.windowThreshold),
      windowFloorPauseMin:
        sysCfgJson.windowFloorPauseMin !== undefined
          ? Math.max(5, Math.min(180, Math.round(Number(sysCfgJson.windowFloorPauseMin))))
          : prevParams.windowFloorPauseMin,
      hbInterval: Number(sysCfgJson.rfSafetyHeartbeatSec ?? prevParams.hbInterval),
      boilerLinkHeartbeat: Boolean(sysCfgJson.rfSafetyHeartbeatEnabled ?? prevParams.boilerLinkHeartbeat),
      openLoopBypass: Boolean(sysCfgJson.openLoopBypass ?? prevParams.openLoopBypass),
      actuatorNormallyClosed: Boolean(sysCfgJson.actuatorNormallyClosed ?? prevParams.actuatorNormallyClosed),
      pumpControlEnabled: Boolean(sysCfgJson.pumpControlEnabled ?? prevParams.pumpControlEnabled),
      boilerRelayWired: Number(sysCfgJson.boilerLinkType ?? (prevParams.boilerRelayWired ? 1 : 0)) === 1,
      gasPrice: Number(sysCfgJson.gasPrice ?? prevParams.gasPrice),
      gasBillingDay:
        sysCfgJson.gasBillingDay !== undefined
          ? Math.max(1, Math.min(28, Math.round(Number(sysCfgJson.gasBillingDay))))
          : prevParams.gasBillingDay,
      gasFlameRate: Number(sysCfgJson.gasFlameRate ?? prevParams.gasFlameRate),
    },
  };
}

export async function fetchLiveSystemState(
  prev: HeatingSystemState,
  opts: {
    selectedZoneId: number;
    fetchHeavy: boolean;
    fetchAlgo?: boolean;
    /** Reuse the snapshot of a light fetch done moments ago, so the first heavy sync does not request it twice. */
    snapshot?: LiveSnapshot;
  },
): Promise<LiveFetchResult> {
  // Single consolidated snapshot request (falls back to 5 sequential GETs on older firmware returning 404)
  let zJson: Record<string, unknown>;
  let bJson: Record<string, unknown>;
  let dJson: Record<string, unknown>;
  let bleJson: Record<string, unknown>;
  let sJson: Record<string, unknown>;
  try {
    const snap: LiveSnapshot = opts.snapshot ?? (await apiGet<LiveSnapshot>('api/snapshot', SNAPSHOT_TIMEOUT_MS));
    zJson = (snap.zones as Record<string, unknown>) ?? {};
    bJson = (snap.boilerStatus as Record<string, unknown>) ?? {};
    dJson = (snap.diag as Record<string, unknown>) ?? {};
    bleJson = (snap.ble as Record<string, unknown>) ?? {};
    sJson = (snap.schedule as Record<string, unknown>) ?? {};
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (!msg.includes('404')) throw err;
    zJson = await apiGet<Record<string, unknown>>('api/zones');
    bJson = await apiGet<Record<string, unknown>>('api/boiler/status');
    dJson = await apiGet<Record<string, unknown>>('api/diag/status');
    bleJson = await apiGet<Record<string, unknown>>('api/ble/sensors');
    sJson = await apiGet<Record<string, unknown>>('api/schedule');
  }

  let hist24Json: Record<string, unknown> | null = null;
  let hist5dJson: Record<string, unknown> | null = null;
  let gasReadingsJson: Record<string, unknown> | null = null;
  const algoJsonList: Record<string, unknown>[] = [];
  let eventsJson: Record<string, unknown> | null = null;
  let sysCfgJson: Record<string, unknown> | null = null;

  if (opts.fetchHeavy) {
    try {
      hist24Json = await apiGet<Record<string, unknown>>('api/history?range=24h');
    } catch {
      // optional on transient error
    }
    try {
      hist5dJson = await apiGet<Record<string, unknown>>('api/history?range=5d');
    } catch {
      // optional
    }
    try {
      gasReadingsJson = await apiGet<Record<string, unknown>>('api/boiler/gas-readings');
    } catch {
      // optional
    }
    try {
      eventsJson = await apiGet<Record<string, unknown>>('api/diag/events');
    } catch {
      // optional
    }
    try {
      sysCfgJson = await apiGet<Record<string, unknown>>('api/config/system');
    } catch {
      // optional
    }
  } else if (!opts.snapshot && prev.paramsLoaded === false && prev.zones.length > 0) {
    // Self-heal on the next light poll after a transient api/config/system failure
    // (skip the very first light paint and explicit snapshot-reuse calls)
    try {
      sysCfgJson = await apiGet<Record<string, unknown>>('api/config/system');
    } catch {
      // still unavailable; keep paramsLoaded=false
    }
  }

  // Lazy load algo-history only when explicitly requested (e.g. user opens AlgoAnalyticsView)
  if (opts.fetchAlgo && opts.selectedZoneId > 0 && !activeCloudDeviceId) {
    try {
      const aj = await apiGet<Record<string, unknown>>(`api/algo-history?zone=${encodeURIComponent(opts.selectedZoneId)}`);
      algoJsonList.push(aj);
    } catch {
      // optional
    }
  }

  const rawSensors = Array.isArray(bleJson.sensors) ? (bleJson.sensors as Record<string, unknown>[]) : [];
  const hasZonesArray = Array.isArray(zJson.zones);
  const rawZones = hasZonesArray ? (zJson.zones as Record<string, unknown>[]) : [];

  const bleSensors: BleSensorInfo[] = rawSensors.map((s) => {
    const mac = String(s.mac ?? '');
    const matchedZone = rawZones.find((z) => String(z.sensorMac ?? '').toUpperCase() === mac.toUpperCase());
    const rawProto = String(s.protocol ?? 'unknown');
    const protocol =
      rawProto === 'pvvx' || rawProto === 'bthome2' || rawProto === 'mibeacon' ? rawProto : 'unknown';
    return {
      mac,
      name: String(s.name ?? mac),
      temp: Number(s.temp ?? 0),
      hum: Number(s.hum ?? 0),
      bat: Number(s.bat ?? 100),
      rssi: Number(s.rssi ?? -90),
      ageSec: Number(s.ageSec ?? 0),
      zoneId: matchedZone ? Number(matchedZone.id ?? 0) : 0,
      valid: s.valid !== undefined ? Boolean(s.valid) : true,
      protocol,
      productId: Number(s.productId ?? 0),
      model: String(s.model ?? ''),
      encrypted: Boolean(s.encrypted ?? false),
      hasKey: Boolean(s.hasKey ?? false),
      decryptFail: Boolean(s.decryptFail ?? false),
    };
  });

  // Never carry over simulator mock history24h/history5d when syncing with a live board (LAN or Cloud)
  let history5d: GlobalHistoryPoint[] = activeCloudDeviceId && opts.fetchHeavy ? [] : prev.history5d;
  const histByZone: Record<number, ZoneHistoryPoint[]> = {};
  const rawOutdoorTemp = zJson.outdoorTemp ?? bJson.outdoorTemp;
  const hasOutdoorTemp = typeof rawOutdoorTemp === 'number' && Number.isFinite(rawOutdoorTemp);
  const outdoorTempNow = Number(rawOutdoorTemp ?? prev.weather.temp);

  if (hist24Json && Array.isArray(hist24Json.points)) {
    Object.assign(histByZone, parseHist24Points(hist24Json, rawZones));
  }

  if (hist5dJson && Array.isArray(hist5dJson.points)) {
    history5d = parseHist5dPoints(hist5dJson);
  } else if (activeCloudDeviceId && opts.fetchHeavy) {
    history5d = [];
  }

  const nowDt = new Date();
  const nowHourLabel = `${String(nowDt.getHours()).padStart(2, '0')}:00`;

  const zones: ZoneState[] = rawZones.map((rz, idx) => {
    const id = Number(rz.id ?? idx + 1);
    const prevZone = prev.zones.find((pz) => pz.id === id);
    const mac = String(rz.sensorMac ?? '');
    const ble = bleSensors.find((s) => s.mac.toUpperCase() === mac.toUpperCase());
    const enabled = Boolean(rz.enabled ?? true);
    const frostActive = Boolean(rz.frostActive ?? false);
    const windowOpen = Boolean(rz.windowPauseActive ?? false);
    const windowDetected = Boolean(rz.windowDetected ?? windowOpen);
    const sensorFault = Boolean(rz.sensorFault ?? false);
    const rawName = String(rz.name ?? '').trim();
    const name = rawName || `Zona ${id}`;
    const duty = Number(rz.duty ?? 0);

    const zoneAlgo = algoJsonList.find((a) => Number(a.zone) === id);
    const sensorOnline = Boolean(rz.sensorValid ?? true) && !sensorFault;
    const rawCurrentTemp =
      typeof rz.currentTemp === 'number' && Number.isFinite(rz.currentTemp) && rz.currentTemp > 1.0
        ? rz.currentTemp
        : undefined;
    const currentTemp = rawCurrentTemp ?? prevZone?.currentTemp ?? 21.0;
    const targetTemp = Number(rz.effectiveTarget ?? rz.targetTemp ?? 22.0);
    const rawHistory24h = Object.prototype.hasOwnProperty.call(histByZone, id)
      ? histByZone[id]
      : (activeCloudDeviceId && opts.fetchHeavy ? [] : prevZone?.history24h ?? []);
    const relayPin = Number(rz.relayPin ?? 32);
    const controlModeStr = String(rz.controlModeStr ?? '');
    const controlModeNum = Number(rz.controlMode ?? -1);
    const controlMode: 'valve' | 'monitor' | 'bypass' =
      controlModeStr === 'monitor' || controlModeNum === 1
        ? 'monitor'
        : controlModeStr === 'bypass' || controlModeNum === 2
          ? 'bypass'
          : controlModeStr === 'valve' || controlModeNum === 0
            ? 'valve'
            : relayPin === 0
              ? 'monitor'
              : 'valve';
    const relayLabel =
      relayPin === 0
        ? (controlMode === 'bypass' ? 'Bypass' : 'Monitorizare')
        : `GPIO${relayPin}`;
    const humidity = sensorOnline ? (ble ? ble.hum : (mac && prevZone?.sensorMac === mac ? prevZone.humidity : 0)) : 0;
    return {
      id,
      key: `z${id}`,
      name,
      shortName: `Z${id}`,
      relayLabel,
      relayPin,
      controlMode,
      bypassNeedsPump: Boolean(rz.bypassNeedsPump ?? false),
      circuits: Number(rz.circuits ?? 2),
      sensorName: String(rz.sensor ?? `BLE-${id}`),
      sensorMac: mac,
      enabled,
      currentTemp,
      humidity,
      targetTemp,
      scheduleTarget: Number(rz.scheduleTarget ?? rz.targetTemp ?? 22.0),
      isBoost: Boolean(rz.isBoost ?? false),
      tempOffset: Number(rz.tempOffset ?? 0),
      sensorOnline,
      sensorAgeSec: ble ? ble.ageSec : 0,
      windowOpen,
      windowDetected,
      windowPauseRemainingSec: Number(rz.windowPauseRemainingSec ?? 0),
      lastWindowEpoch: Number(rz.lastWindowEpoch ?? 0),
      lastWindowDurationSec: Number(rz.lastWindowDurationSec ?? 0),
      frostActive,
      valveOpen: controlMode === 'bypass' ? Boolean(rz.demand ?? false) : Boolean(rz.relayEngaged ?? false),
      valveEnergisedSec: Number(rz.openSec ?? 0),
      duty,
      tpiOnTimeSec: Number(rz.onTimeSec ?? 0),
      tpiCycleElapsedSec: Number(rz.cycleElapsedSec ?? 0),
      learnedDuty: Number(rz.learnedDuty ?? 0),
      heatRateDegPerHour: zoneAlgo
        ? Number(zoneAlgo.heatRateDegPerHour ?? cachedHeatUpRates[id]?.rateDegPerHour ?? prevZone?.heatRateDegPerHour ?? 0)
        : cachedHeatUpRates[id]?.rateDegPerHour ?? prevZone?.heatRateDegPerHour ?? 0,
      heatRateLearned: zoneAlgo
        ? Boolean(zoneAlgo.heatRateLearned ?? cachedHeatUpRates[id]?.learned ?? prevZone?.heatRateLearned ?? false)
        : cachedHeatUpRates[id]?.learned ?? prevZone?.heatRateLearned ?? false,
      runtimeTodaySec: Number(rz.runtimeTodaySec ?? 0),
      runtimeYesterdaySec: Number(rz.runtimeYesterdaySec ?? 0),
      state: mapZoneStateCode(String(rz.state ?? ''), enabled, frostActive, windowOpen, sensorFault),
      history24h: syncLatestHistory24Point(rawHistory24h, {
        temp: sensorOnline ? rawCurrentTemp : undefined,
        target: Number.isFinite(targetTemp) && targetTemp > 1.0 ? targetTemp : undefined,
        outdoor: hasOutdoorTemp && outdoorTempNow > -90 ? outdoorTempNow : undefined,
        humidity: sensorOnline && humidity >= 1 && humidity <= 100 ? Math.round(humidity) : undefined,
        nowHourLabel,
      }),
    };
  });

  const boilerRuntime = (zJson.boilerRuntime as Record<string, unknown>) ?? {};
  const boilerStateStr = String(zJson.boiler ?? bJson.boiler ?? 'OFF');
  const rawPending = String(zJson.pendingAction ?? bJson.pendingAction ?? 'NONE').toUpperCase();
  const pendingStr: 'NONE' | 'PENDING_ON' | 'PENDING_OFF' =
    rawPending === 'ON' || rawPending === 'PENDING_ON'
      ? 'PENDING_ON'
      : rawPending === 'OFF' || rawPending === 'PENDING_OFF'
        ? 'PENDING_OFF'
        : 'NONE';
  const pendingWaitSec = Number(zJson.pendingWaitSec ?? bJson.pendingWaitSec ?? 0);
  const cooldownSec = Number(zJson.boilerCooldownSec ?? bJson.boilerCooldownSec ?? 0);

  const gasRaw = (bJson.gasMeter as Record<string, unknown>) ?? {};
  const rawReadings =
    gasReadingsJson && Array.isArray(gasReadingsJson.readings)
      ? (gasReadingsJson.readings as Record<string, unknown>[]).map((r) => ({
          time: Number(r.time ?? 0),
          index: Number(r.index ?? 0),
          runtimeSec: r.runtimeSec === null || r.runtimeSec === undefined ? null : Number(r.runtimeSec),
        }))
      : !opts.fetchHeavy
        ? prev.gas.readings
        : [];

  const resolveBleSensorsInText = (txt: string): string => {
    if (!txt) return txt;
    let out = txt;
    for (const z of zones) {
      const zLabel = `Z${z.id} (${z.name})`;
      if (z.sensorName && out.includes(z.sensorName) && !out.includes(zLabel)) {
        out = out.replace(z.sensorName, zLabel);
      }
    }
    out = out.replace(/Zon[aă]\s*\((Z\d+\s*\([^)]+\))\)/gi, '$1');
    out = out.replace(
      /RSSI degraded\s*\((-?\d+)\s*dBm\)/gi,
      'semnal slab ($1 dBm) — apropie senzorul de unitate',
    );
    return out;
  };

  const rawDtcs = Array.isArray(dJson.dtcs) ? (dJson.dtcs as Record<string, unknown>[]) : [];
  const dtcs: DtcItem[] = rawDtcs.map((d) =>
    mapRawDtcItem(d, String(bJson.time ?? '--:--'), resolveBleSensorsInText),
  );

  const events: DiagnosticEvent[] =
    eventsJson && Array.isArray(eventsJson.events)
      ? mapRawDiagnosticEvents(eventsJson.events as Record<string, unknown>[], zones)
      : !opts.fetchHeavy
        ? prev.events
        : [];

  const { params, paramsLoaded } = resolveParamsFromSysCfg(prev.params, prev.paramsLoaded, sysCfgJson);

  const rawModeApi = String(sJson.scheduleMode ?? '').toLowerCase();
  const rawMode: ScheduleMode =
    rawModeApi === 'unified' || rawModeApi === 'daily'
      ? 'daily'
      : rawModeApi === '7day' || rawModeApi === '7days'
        ? '7days'
        : rawModeApi === 'constant'
          ? 'constant'
          : rawModeApi === '5+2'
            ? '5+2'
            : prev.schedule.mode;
  const momentNames = Array.isArray(sJson.momentNames)
    ? (sJson.momentNames as string[])
    : ['Trezire', 'Muncă', 'Seară', 'Noapte'];
  const mapMoments = (arr: unknown): ScheduleMoment[] => {
    if (!Array.isArray(arr)) return [];
    return (arr as Record<string, unknown>[]).map((m, idx) => ({
      id: (['P1', 'P2', 'P3', 'P4'][idx] ?? 'P1') as ScheduleMoment['id'],
      name: momentNames[idx] ?? `Moment ${idx + 1}`,
      time: String(m.time ?? '00:00'),
      temps: (m.temps as Record<number, number>) ?? {},
    }));
  };
  const weekdayMomentsMapped = mapMoments(sJson.weekday_moments);
  const weekendMomentsMapped = mapMoments(sJson.weekend_moments);
  const daysMomentsMapped = { ...prev.schedule.daysMoments };
  if (Array.isArray(sJson.days) && sJson.days.length >= 7) {
    // ESP32 days[] is indexed 0=Sun..6=Sat; UI DayOfWeek is 0=Mon..6=Sun
    for (let uiDay = 0; uiDay < 7; uiDay += 1) {
      const espDayIdx = uiDay === 6 ? 0 : uiDay + 1;
      const mapped = mapMoments((sJson.days as unknown[])[espDayIdx]);
      if (mapped.length > 0) {
        daysMomentsMapped[uiDay as 0 | 1 | 2 | 3 | 4 | 5 | 6] = mapped;
      }
    }
  }
  const constantTempsMapped =
    sJson.constantTemps && typeof sJson.constantTemps === 'object'
      ? (sJson.constantTemps as Record<number, number>)
      : weekdayMomentsMapped.length > 0 && Object.keys(weekdayMomentsMapped[0].temps).length > 0
        ? weekdayMomentsMapped[0].temps
        : prev.schedule.constantTemps;
  const awayTempsMapped =
    sJson.awayTemps && typeof sJson.awayTemps === 'object'
      ? (sJson.awayTemps as Record<number, number>)
      : prev.schedule.awayTemps;

  let algoHistory: Record<number, ZoneAlgoHistory> = activeCloudDeviceId ? {} : prev.algoHistory;
  for (const algoJson of algoJsonList) {
    if (Number(algoJson.zone) <= 0) continue;
    const zid = Number(algoJson.zone);
    const rawCycles = Array.isArray(algoJson.cycles) ? (algoJson.cycles as Record<string, unknown>[]) : [];
    const rawHeat = Array.isArray(algoJson.heatUpSamples)
      ? (algoJson.heatUpSamples as Record<string, unknown>[])
      : [];
    const cycles: AlgoCyclePoint[] = rawCycles.map((c, idx) => {
      const lBefore = Number(c.learnedBefore ?? c.learnedBeforePct ?? 0);
      const dTerm = Number(c.dTerm ?? c.learnedAfter ?? c.learnedAfterPct ?? 0);
      const iTerm = Number(c.iTerm ?? lBefore ?? 0);
      const cFlags = Number(c.flags ?? 0);
      return {
        id: idx + 1,
        label: formatEpochHm(Number(c.epoch ?? 0)),
        outdoorTemp: Number(c.outdoor ?? c.outdoorTemp ?? outdoorTempNow),
        band: Number(c.band ?? 0),
        roomTemp: zones.find((z) => z.id === zid)?.currentTemp ?? 22,
        targetTemp: zones.find((z) => z.id === zid)?.targetTemp ?? 22,
        errorC: Number(c.error ?? c.errorC ?? 0),
        pTermPct: Number(c.pTerm ?? c.pTermPct ?? 0),
        dTermPct: dTerm,
        iTermPct: iTerm,
        weatherCompPct: Number(c.weatherComp ?? c.weatherCompPct ?? 0),
        learnedBeforePct: lBefore,
        learnedAfterPct: dTerm,
        deltaLearnedPct: Number((dTerm - lBefore).toFixed(2)),
        totalDutyPct: Number(c.duty ?? c.dutyPct ?? 0),
        nvsSaved: (cFlags & 0x01) !== 0,
        reason:
          (cFlags & 0x04) !== 0
            ? 'Oprire depășire (+hyst)'
            : (cFlags & 0x02) !== 0
              ? 'Deficit ≥0.4°C'
              : 'Ciclu TPI 60m',
      };
    });
    const heatUpSamples: HeatUpSamplePoint[] = rawHeat.map((h, idx) => ({
      id: idx + 1,
      label: formatEpochHm(Number(h.epoch ?? 0)),
      outdoorTemp: Number(h.outdoor ?? h.outdoorTemp ?? outdoorTempNow),
      durationMin: Number(h.durationMin ?? 0),
      riseC: Number(h.rise ?? h.riseC ?? 0),
      measuredRate: Number(h.measured ?? h.measuredRate ?? 0),
      emaRate: Number(h.ema ?? h.emaRate ?? 0),
    }));
    algoHistory = {
      ...algoHistory,
      [zid]: {
        learnedBands: Array.isArray(algoJson.learnedBands)
          ? (algoJson.learnedBands as number[]).map(Number)
          : algoHistory[zid]?.learnedBands ?? [0, 0, 0, 0, 0, 0, 0],
        bandSamples: Array.isArray(algoJson.bandSamples)
          ? (algoJson.bandSamples as number[]).map(Number)
          : algoHistory[zid]?.bandSamples ?? [0, 0, 0, 0, 0, 0, 0],
        savedIntegralPct: Number(algoJson.savedIntegralPct ?? algoHistory[zid]?.savedIntegralPct ?? 0),
        cycles,
        heatUpSamples,
      },
    };
  }

  if (!activeCloudDeviceId && opts.fetchHeavy) {
    try {
      const locJson = await apiGet<Record<string, unknown>>('api/setup/location');
      if (typeof locJson.coords === 'string' && locJson.coords.trim().length > 0) {
        cachedLocationCoords = locJson.coords.trim();
      }
    } catch {
      // optional on transient error
    }
    try {
      const huJson = await apiGet<{ zones?: Array<{ zone?: number; rateDegPerHour?: number; learned?: boolean }> }>(
        'api/heatup/status',
      );
      if (Array.isArray(huJson?.zones)) {
        const nextRates: Record<number, { rateDegPerHour: number; learned: boolean }> = {};
        for (const z of huJson.zones) {
          const zid = Number(z.zone ?? 0);
          const rate = Number(z.rateDegPerHour ?? 0);
          if (zid > 0 && Number.isFinite(rate) && rate > 0) {
            nextRates[zid] = { rateDegPerHour: rate, learned: Boolean(z.learned) };
          }
        }
        cachedHeatUpRates = nextRates;
      }
    } catch {
      // optional on older firmware
    }
  }

  const sysLoc =
    typeof sysCfgJson?.location === 'string' && sysCfgJson.location.trim().length > 0
      ? sysCfgJson.location.trim()
      : null;
  const wxCoords = activeCloudDeviceId
    ? sysLoc ?? prev.weather.coords ?? '44.43,26.10'
    : cachedLocationCoords ?? sysLoc ?? prev.weather.coords ?? '44.43,26.10';
  // The forecast is loaded separately (refreshWeather), only the cached copy is used here
  const wxCache = cachedOpenMeteo?.coords === wxCoords ? cachedOpenMeteo : null;

  const nextState: HeatingSystemState = {
    ...prev,
    firmwareVersion: String(bJson.firmwareVersion ?? prev.firmwareVersion),
    deviceName:
      sysCfgJson && typeof sysCfgJson.deviceName === 'string' && sysCfgJson.deviceName.trim()
        ? sysCfgJson.deviceName.trim()
        : prev.deviceName,
    zones: hasZonesArray ? zones : prev.zones,
    bleSensors,
    bleSearching:
      bleJson.searching !== undefined ? Boolean(bleJson.searching) : prev.bleSearching,
    bleSearchRemainingSec:
      bleJson.searchRemainingSec !== undefined
        ? Number(bleJson.searchRemainingSec)
        : prev.bleSearchRemainingSec,
    weather: {
      ...prev.weather,
      coords: wxCoords,
      city: wxCache?.city ?? prev.weather.city,
      temp: outdoorTempNow,
      hum: wxCache?.hum ?? prev.weather.hum,
      wind: wxCache?.wind ?? prev.weather.wind,
      forecast2h:
        bJson.outdoorForecast2h !== undefined ? Number(bJson.outdoorForecast2h) : prev.weather.forecast2h,
      effectiveTemp:
        bJson.outdoorEffective !== undefined ? Number(bJson.outdoorEffective) : prev.weather.effectiveTemp,
      isDay: wxCache?.isDay ?? (new Date().getHours() >= 7 && new Date().getHours() < 17),
      code: wxCache?.code ?? prev.weather.code,
      valid: hasOutdoorTemp && outdoorTempNow > -90,
      detailsValid: wxCache ? true : prev.weather.detailsValid === true && prev.weather.coords === wxCoords,
      updatedAt: 'live ESP32',
      forecast: wxCache?.forecast ?? prev.weather.forecast,
    },
    boiler: {
      autoMode: Boolean(zJson.autoMode ?? bJson.autoMode ?? true),
      on: boilerStateStr === 'ON',
      pendingAction: pendingStr,
      interlockRemainingSec: pendingStr === 'PENDING_ON' ? pendingWaitSec : 0,
      antiCycleRemainingSec: cooldownSec,
      overrunRemainingSec: pendingStr === 'PENDING_OFF' ? pendingWaitSec : 0,
      overrunKeeperZoneId: null,
      currentBurnSec: Number(boilerRuntime.currentBurnSec ?? 0),
      todaySec: Number(boilerRuntime.todaySec ?? 0),
      yesterdaySec: Number(boilerRuntime.yesterdaySec ?? 0),
      monthSec: Number(boilerRuntime.thisMonthSec ?? 0),
      totalSec: Number(boilerRuntime.totalSec ?? 0),
      pumpEnabled: Boolean(zJson.pumpEnabled ?? bJson.pumpEnabled ?? false),
      pumpActive: Boolean(zJson.pumpActive ?? bJson.pumpActive ?? false),
    },
    gas: {
      ...prev.gas,
      pricePerM3: Number(gasRaw.gasPrice ?? prev.gas.pricePerM3),
      measuredFlowM3h: Number(gasRaw.gasFlowMeasured ?? gasRaw.gasFlameRate ?? prev.gas.measuredFlowM3h),
      todayM3: Number(gasRaw.gasTodayM3 ?? prev.gas.todayM3),
      todayHeatM3: Number(gasRaw.gasTodayHeatM3 ?? gasRaw.gasTodayM3 ?? 0),
      todayDhwM3: Number(gasRaw.gasTodayDhwM3 ?? 0),
      dhwTotalM3: Number(gasRaw.gasDhwTotalM3 ?? 0),
      calibrated: Number(gasRaw.gasFlowMeasured ?? 0) > 0 && rawReadings.length >= 2,
      yesterdayM3: Number(gasRaw.gasYesterdayM3 ?? prev.gas.yesterdayM3),
      monthM3: Number(gasRaw.gasThisMonthM3 ?? prev.gas.monthM3),
      lastReadingIndex:
        gasRaw.lastReadingIndex !== undefined ? Number(gasRaw.lastReadingIndex) : prev.gas.lastReadingIndex,
      lastReadingTime:
        gasRaw.lastReadingTime !== undefined ? Number(gasRaw.lastReadingTime) : prev.gas.lastReadingTime,
      estimatedIndex:
        gasRaw.estimatedIndex !== undefined ? Number(gasRaw.estimatedIndex) : prev.gas.estimatedIndex,
      readings: rawReadings,
      dailyHistory: (() => {
        // Distribute each meter reading interval evenly across calendar days so every bar is a true daily value
        const dayMap = new Map<string, { ts: number; m3: number; interpolated: boolean }>();
        for (let i = 1; i < rawReadings.length; i += 1) {
          const r0 = rawReadings[i - 1];
          const r1 = rawReadings[i];
          const dm3 = Math.max(0, r1.index - r0.index);
          if (dm3 <= 0 || !r0.time || !r1.time || r1.time <= r0.time) continue;
          const d0 = new Date(r0.time * 1000);
          const d1 = new Date(r1.time * 1000);
          const startDay = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime();
          const endDay = new Date(d1.getFullYear(), d1.getMonth(), d1.getDate()).getTime();
          const spanDays = Math.max(1, Math.round((endDay - startDay) / 86400000) + 1);
          const perDay = dm3 / spanDays;
          const isInterp = spanDays > 2;
          for (let k = 0; k < spanDays; k += 1) {
            const dk = new Date(startDay + k * 86400000);
            const lbl = `${String(dk.getDate()).padStart(2, '0')}.${String(dk.getMonth() + 1).padStart(2, '0')}`;
            const cur = dayMap.get(lbl);
            dayMap.set(lbl, {
              ts: dk.getTime(),
              m3: (cur?.m3 ?? 0) + perDay,
              interpolated: cur ? (cur.interpolated && isInterp) : isInterp,
            });
          }
        }
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const yestStart = todayStart - 86400000;
        const pts: { dayLabel: string; m3: number; outdoorAvg: number; isToday?: boolean; interpolated?: boolean }[] = Array.from(dayMap.entries())
          .filter(([, v]) => v.ts < yestStart)
          .sort((a, b) => a[1].ts - b[1].ts)
          .slice(-12)
          .map(([dayLabel, v]) => ({
            dayLabel,
            m3: Number(v.m3.toFixed(2)),
            outdoorAvg: outdoorTempNow,
            interpolated: v.interpolated,
          }));
        pts.push({ dayLabel: 'Ieri', m3: Number(gasRaw.gasYesterdayM3 ?? 0), outdoorAvg: outdoorTempNow });
        pts.push({ dayLabel: 'Azi', m3: Number(gasRaw.gasTodayM3 ?? 0), outdoorAvg: outdoorTempNow, isToday: true });
        return pts;
      })(),
      monthlyHistory: (() => {
        const MONTHS_SHORT = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const now = new Date();
        const curM = now.getMonth();
        const prevM = (curM + 11) % 12;
        const prev2M = (curM + 10) % 12;
        const flow = Number(gasRaw.gasFlowMeasured ?? gasRaw.gasFlameRate ?? 0.6);
        const lastMonthM3 = Number(((Number(boilerRuntime.lastMonthSec ?? 0) / 3600) * flow).toFixed(2));
        const thisMonthM3 = Number(gasRaw.gasThisMonthM3 ?? 0);
        // Check if rawReadings has older month data (2 months ago, exact year match)
        const prev2Date = new Date(now.getFullYear(), curM - 2, 1);
        const prev2Year = prev2Date.getFullYear();
        let prev2M3 = 0;
        for (let i = 1; i < rawReadings.length; i += 1) {
          const r0 = rawReadings[i - 1];
          const r1 = rawReadings[i];
          const d = new Date(r1.time * 1000);
          if (d.getMonth() === prev2M && d.getFullYear() === prev2Year) {
            prev2M3 += Math.max(0, r1.index - r0.index);
          }
        }
        const out: { dayLabel: string; m3: number; outdoorAvg: number; isToday?: boolean }[] = [];
        if (prev2M3 > 0) {
          out.push({ dayLabel: MONTHS_SHORT[prev2M], m3: Number(prev2M3.toFixed(2)), outdoorAvg: outdoorTempNow });
        }
        out.push({ dayLabel: MONTHS_SHORT[prevM], m3: lastMonthM3, outdoorAvg: outdoorTempNow });
        out.push({ dayLabel: MONTHS_SHORT[curM], m3: thisMonthM3, outdoorAvg: outdoorTempNow, isToday: true });
        return out;
      })(),
    },
    params,
    paramsLoaded,
    dtcs,
    events,
    schedule: {
      ...prev.schedule,
      enabled: Boolean(sJson.enabled ?? zJson.scheduleEnabled ?? true),
      mode: rawMode,
      preheat: Boolean(sJson.preHeatEnabled ?? true),
      windowGuard: Boolean(sJson.windowDetectionEnabled ?? true),
      away: Boolean(sJson.away ?? zJson.away ?? false),
      awayUntilEpoch: Number(sJson.awayUntilEpoch ?? zJson.awayUntilEpoch ?? 0),
      activeLevel: (String(sJson.activeLevel ?? 'day') as ScheduleLevelName) || 'day',
      nextLevel: (String(sJson.nextLevel ?? 'night') as ScheduleLevelName) || 'night',
      minsToNextSlot: Number(sJson.minsToNextSlot ?? 0),
      preHeatActive: Boolean(sJson.preHeatActive ?? false),
      weekdayMoments: weekdayMomentsMapped.length
        ? weekdayMomentsMapped
        : prev.schedule.weekdayMoments,
      weekendMoments: weekendMomentsMapped.length
        ? weekendMomentsMapped
        : prev.schedule.weekendMoments,
      dailyMoments: weekdayMomentsMapped.length
        ? weekdayMomentsMapped
        : prev.schedule.dailyMoments,
      daysMoments: daysMomentsMapped,
      constantTemps: constantTempsMapped,
      awayTemps: awayTempsMapped,
    },
    history5d,
    algoHistory,
    freeHeapBytes: Number(bJson.freeHeap ?? 90000),
    loopStackFree: bJson.loopStackFree != null ? Number(bJson.loopStackFree) : undefined,
    controlStackFree: bJson.controlStackFree != null ? Number(bJson.controlStackFree) : undefined,
    longestTickDelayMs: bJson.longestTickDelayMs != null ? Number(bJson.longestTickDelayMs) : undefined,
    longestLoopPauseMs: bJson.longestLoopPauseMs != null ? Number(bJson.longestLoopPauseMs) : undefined,
    wifiRssi: Number(bJson.rssi ?? -60),
    uptimeSec: Number(bJson.uptimeSec ?? 0),
  };

  return {
    state: nextState,
    fwVersion: String(bJson.firmwareVersion ?? '1.12.01.01'),
    gitCommit: String(bJson.gitCommit ?? '3b71377'),
    snapshot: { zones: zJson, boilerStatus: bJson, diag: dJson, ble: bleJson, schedule: sJson },
  };
}

export async function fetchBleBatteryHistory(): Promise<Array<{ mac: string; month: string; pct: number }>> {
  const data = await apiGet<{ records?: Array<{ mac?: string; month?: string; pct?: number }> }>(
    'api/ble/battery-history',
  );
  if (!Array.isArray(data.records)) return [];
  return data.records
    .filter((r) => typeof r.mac === 'string' && typeof r.month === 'string' && typeof r.pct === 'number')
    .map((r) => ({ mac: r.mac!, month: r.month!, pct: r.pct! }));
}

export interface BleBindkeysResponse {
  count: number;
  max: number;
  keys: string[];
}

export async function fetchBleBindkeys(): Promise<BleBindkeysResponse> {
  const data = await apiGet<{ count?: number; max?: number; keys?: string[] }>('api/ble/bindkeys');
  const keys = Array.isArray(data.keys) ? data.keys.map((k) => String(k).toUpperCase()) : [];
  return {
    count: Number(data.count ?? keys.length),
    max: Number(data.max ?? 12),
    keys,
  };
}

export async function saveBleBindkey(
  mac: string,
  key: string,
): Promise<{ status: string; mac: string; configured: boolean; total: number }> {
  return apiPost('api/ble/bindkey', {
    mac: mac.trim().toUpperCase(),
    key: key.trim().toLowerCase(),
  });
}

export async function importBleBindkeysJson(
  map: Record<string, string>,
): Promise<{ status: string; imported: number; skipped: number; total: number }> {
  return apiPost('api/ble/bindkey', map, true);
}

export interface OtaPullStatus {
  currentVersion: string;
  uiVersion?: string;
  checkEnabled: boolean;
  autoInstall?: boolean;
  serverUrl: string;
  state: 'idle' | 'checking' | 'downloading' | 'rebooting' | 'error' | 'waiting_boiler_off';
  progressPct: number;
  updateAvailable: boolean;
  uiOnlyUpdate?: boolean;
  critical?: boolean;
  latestVersion: string;
  latestUiVersion?: string;
  fwSize: number;
  uiSize: number;
  releaseNotes: string;
  hasChecked: boolean;
  lastCheckSecAgo: number;
  lastError: string;
  canStartOta: boolean;
  quietReason: string;
  hubLatestVersion?: string;
  hubLatestUiVersion?: string;
  hubReleaseNotes?: string;
  hubCritical?: boolean;
  hubUpdateAvailable?: boolean;
  manifestStale?: boolean;
}

export interface ResolvedOtaDisplay {
  hasUpdate: boolean;
  targetVersion: string;
  releaseNotes: string;
  critical: boolean;
  needsRefreshBeforePull: boolean;
}

export function resolveOtaDisplay(status: OtaPullStatus | null): ResolvedOtaDisplay {
  if (!status) {
    return {
      hasUpdate: false,
      targetVersion: '',
      releaseNotes: '',
      critical: false,
      needsRefreshBeforePull: false,
    };
  }
  const useHub = Boolean(
    status.hubUpdateAvailable &&
      status.hubLatestVersion &&
      (status.manifestStale || !status.updateAvailable || status.hubLatestVersion !== status.latestVersion),
  );
  const hasUpdate = Boolean(status.updateAvailable || status.hubUpdateAvailable);
  const targetVersion = useHub
    ? status.hubLatestVersion || status.latestVersion
    : status.latestVersion || '';
  const releaseNotes = useHub
    ? status.hubReleaseNotes || status.releaseNotes
    : status.releaseNotes || '';
  const critical = useHub ? Boolean(status.hubCritical) : Boolean(status.critical);
  const needsRefreshBeforePull = Boolean(
    useHub || status.state === 'error' || !status.hasChecked,
  );
  return { hasUpdate, targetVersion, releaseNotes, critical, needsRefreshBeforePull };
}

export function friendlyOtaError(raw: string): string {
  const txt = (raw || '').trim();
  if (!txt) return 'Actualizarea a eșuat. Reîncearcă.';
  if (/SHA-256|descarcare incompleta/i.test(txt)) {
    return 'Pachetul de actualizare s-a schimbat sau descărcarea a fost întreruptă. Apasă Reîncearcă pentru reverificare și instalare.';
  }
  if (/Memorie RAM/i.test(txt)) {
    return 'Memorie temporar insuficientă pe placă. Reîncearcă peste câteva secunde.';
  }
  if (/Timeout oprire centrala/i.test(txt)) {
    return 'Centrala nu s-a putut opri în siguranță (posibil protecție anti-îngheț activă).';
  }
  if (/HTTP |conexiune/i.test(txt)) {
    return 'Conexiunea cu serverul de actualizări a eșuat. Reîncearcă.';
  }
  return txt;
}

export async function fetchOtaStatus(): Promise<OtaPullStatus> {
  return apiGet<OtaPullStatus>('api/ota/status');
}

export async function setOtaConfig(
  checkEnabled: boolean,
  serverUrl?: string,
  autoInstall?: boolean,
): Promise<OtaPullStatus> {
  const payload: Record<string, string | number> = { checkEnabled: checkEnabled ? 1 : 0 };
  if (serverUrl && serverUrl.trim()) payload.serverUrl = serverUrl.trim();
  if (autoInstall !== undefined) payload.autoInstall = autoInstall ? 1 : 0;
  return apiPost<OtaPullStatus>('api/ota/config', payload);
}

export async function triggerOtaCheck(): Promise<{ status: string; state: string }> {
  return apiPost<{ status: string; state: string }>('api/ota/check');
}

export async function triggerOtaPull(): Promise<{ status: string; state: string }> {
  return apiPost<{ status: string; state: string }>('api/ota/pull');
}

export interface HardwareLogEntry {
  time: string;
  timeValid: boolean;
  type: string;
  subject: number;
  zone: number;
  reason: string;
  old: number;
  new: number;
  boiler: boolean;
  overrun: boolean;
  pending: string;
  code?: string;
  source?: 'auto' | 'local' | 'cloud' | 'console' | string;
}

export interface HardwareLogResponse {
  count: number;
  stored: number;
  queued: number;
  events: HardwareLogEntry[];
  error?: string;
}

export async function fetchHardwareEventLog(n?: number): Promise<HardwareLogResponse> {
  if (activeCloudDeviceId) {
    const cap = Math.min(25, Math.max(1, n ?? 25));
    let res: HardwareLogResponse;
    try {
      res = await apiPost<HardwareLogResponse>(`api/diag/log?n=${cap}`, {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('502') || msg.includes('response_too_large')) {
        res = await apiPost<HardwareLogResponse>('api/diag/log?n=8', {});
      } else {
        throw err;
      }
    }
    if ((!Array.isArray(res?.events)) && res?.error === 'response_too_large') {
      res = await apiPost<HardwareLogResponse>('api/diag/log?n=8', {});
    }
    if (!Array.isArray(res?.events) && res?.error) {
      throw new Error(res.error);
    }
    return res;
  }
  const cap = Math.min(4096, Math.max(1, n ?? 300));
  return apiGet<HardwareLogResponse>(`api/diag/log?n=${cap}`);
}

const EV_REASON_RO: Record<string, string> = {
  none: '',
  boot: 'pornire',
  demand: 'cerere căldură',
  'no-demand': 'fără cerere',
  manual: 'manual',
  frost: 'protecție îngheț',
  'sensor-loss': 'pierdere senzor',
  'overrun-end': 'sfârșit overrun',
  exercise: 'exercițiu pompă/valve',
  config: 'configurare',
  safety: 'siguranță',
  user: 'utilizator',
  queue: 'coadă comenzi',
  heartbeat: 'menținere conexiune',
  'guard-run': 'timp minim pornire',
  'guard-pause': 'pauză minimă oprire',
  'guard-cooldown': 'protecție anti-spam',
  interlock: 'așteptare deschidere valve',
  'demand-lost': 'cerere oprită',
  'pump-guard': 'protecție pompă',
  wifi: 'Wi-Fi',
  arrival: 'pre-încălzire sosire',
};

function formatCompactEvTime(raw: string, timeValid: boolean): string {
  if (!timeValid || raw.length !== 12 || !/^\d{12}$/.test(raw)) {
    const sec = Number(raw);
    return Number.isFinite(sec) && sec > 0 ? `boot +${sec}s` : raw || '--';
  }
  const yy = raw.slice(0, 2);
  const mm = raw.slice(2, 4);
  const dd = raw.slice(4, 6);
  const hh = raw.slice(6, 8);
  const mi = raw.slice(8, 10);
  const ss = raw.slice(10, 12);
  return `${dd}.${mm}.20${yy} ${hh}:${mi}:${ss}`;
}

export function formatHardwareLogEntry(
  e: HardwareLogEntry,
  zones: Array<{ id: number; name: string }>,
): {
  timeLabel: string;
  category: 'boiler' | 'safety' | 'system';
  source: 'auto' | 'local' | 'cloud' | 'console';
  summary: string;
  detail: string;
} {
  const rawSrc = e.source;
  const source: 'auto' | 'local' | 'cloud' | 'console' =
    rawSrc === 'cloud' || rawSrc === 'local' || rawSrc === 'console' ? rawSrc : 'auto';
  const timeLabel = formatCompactEvTime(String(e.time ?? ''), Boolean(e.timeValid));
  const zObj = e.zone > 0 ? zones.find((z) => z.id === e.zone) : undefined;
  const zLabel = e.zone > 0 ? `Z${e.zone}${zObj && zObj.name !== `Zona ${e.zone}` ? ` (${zObj.name})` : ''}` : '';
  const rLabel = EV_REASON_RO[e.reason] ?? (e.reason && e.reason !== 'none' ? e.reason : '');
  const stateBits: string[] = [];
  if (e.boiler) stateBits.push('centrală ON');
  if (e.overrun) stateBits.push('overrun');
  if (e.pending && e.pending !== 'none') stateBits.push(`în așteptare ${e.pending.toUpperCase()}`);
  const tail = [rLabel, stateBits.join(', ')].filter(Boolean).join(' · ');

  let category: 'boiler' | 'safety' | 'system' = 'system';
  let summary = `${e.type}`;

  switch (e.type) {
    case 'out':
      category = 'boiler';
      summary = `Ieșire GPIO${e.subject}${zLabel ? ` · ${zLabel}` : ''}: ${e.new ? 'ON' : 'OFF'}`;
      break;
    case 'rf':
      category = 'boiler';
      summary = `Comandă centrală: ${e.new ? 'PORNIRE' : 'OPRIRE'}`;
      break;
    case 'refused':
      category = 'safety';
      summary = `Comandă centrală amânată (${e.new ? 'ON' : 'OFF'}, așteptare ${e.old}s)`;
      break;
    case 'pending':
      category = 'boiler';
      summary =
        e.new === 1
          ? 'Oprire centrală în așteptare'
          : e.new === 2
            ? 'Pornire centrală în așteptare'
            : 'Stare centrală în așteptare anulată';
      break;
    case 'interlock':
      category = 'safety';
      summary = e.new === 1 ? `Interlock valve pornit (${e.old}s)` : `Interlock valve finalizat (${e.old}s)`;
      break;
    case 'overrun':
      category = 'safety';
      summary =
        e.new === 1
          ? `Overrun pompă pornit (${e.old}s)`
          : e.new === 2
            ? 'Overrun pompă finalizat'
            : 'Ultima valvă menținută închisă';
      break;
    case 'frost':
      category = 'safety';
      summary = `Protecție îngheț${zLabel ? ` ${zLabel}` : ''}: ${e.new ? 'ACTIVĂ' : 'oprită'}`;
      break;
    case 'sensor':
      category = 'safety';
      summary = `Senzor${zLabel ? ` ${zLabel}` : ''}: ${e.new ? 'pierdut' : 'revenit'}`;
      break;
    case 'mode':
      category = 'system';
      summary = `Mod sistem: ${e.new ? 'AUTOMAT' : 'MANUAL'}`;
      break;
    case 'boot':
      category = 'system';
      summary = `Repornire controler (cod ${e.new})`;
      break;
    case 'warmup':
      category = 'system';
      summary = `Warm-up finalizat (${e.old}/${e.new} senzori)`;
      break;
    case 'time-sync':
      category = 'system';
      summary = 'Ceas sincronizat NTP';
      break;
    case 'dtc':
      category = 'safety';
      summary = `${e.code ? dtcLabel(e.code) : 'Cod eroare'}${e.code ? ` (${e.code})` : ''}${zLabel ? ` · ${zLabel}` : ''}: ${e.new ? 'ACTIV' : 'rezolvat'}`;
      break;
    case 'dropped':
      category = 'system';
      summary = `Evenimente pierdute din coadă: ${e.new}`;
      break;
    case 'away':
      category = 'system';
      summary = e.new
        ? 'Mod Plecat activat'
        : e.reason === 'arrival'
          ? `Mod Plecat încheiat — pre-încălzire (${e.subject} min înainte)`
          : 'Mod Plecat dezactivat manual';
      break;
    default:
      summary = `Eveniment ${e.type}${zLabel ? ` · ${zLabel}` : ''}`;
  }

  return { timeLabel, category, source, summary, detail: tail };
}

function csvEscapeCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildAuditCsv(
  rows: Array<Record<string, string | number | boolean | undefined>>,
  columns: string[],
): string {
  const header = columns.map(csvEscapeCell).join(',');
  const lines = rows.map((row) => columns.map((c) => csvEscapeCell(row[c])).join(','));
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

export async function triggerSystemReboot(): Promise<{
  status: string;
  rebooting?: boolean;
  delayMs?: number;
  error?: string;
}> {
  return apiPost('api/system/reboot', {});
}

export async function triggerFactoryReset(): Promise<{
  status: string;
  factoryResetting?: boolean;
  delayMs?: number;
  error?: string;
}> {
  return apiPost('api/system/factory-reset', { confirm: 'FACTORY_RESET' });
}

export async function clearAllHistoryData(): Promise<{
  status: string;
  cleared?: boolean;
  scope?: string;
  error?: string;
}> {
  return apiPost('api/history/clear?scope=all', {});
}

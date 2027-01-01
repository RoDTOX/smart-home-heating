import { buildSystemSnapshot } from './assistantTools';
import type { HeatingSystemState } from './types';

export interface AiLocalInsight {
  id?: string;
  severity: string;
  category?: string;
  priority?: number;
  badge?: string;
  title: string;
  detail: string;
}

export type AiFeedbackSeverity = 'action' | 'watch' | 'positive';

export interface AiFeedbackItem {
  severity: AiFeedbackSeverity;
  title: string;
  badge?: string;
  detail: string;
  checks?: string[];
}

export interface AiFeedbackReport {
  id?: number;
  deviceId?: string;
  userId?: string;
  createdAt: number; // unix seconds
  model: string;
  summary: string;
  items: AiFeedbackItem[];
}

export interface AiFeedbackQuota {
  used: number;
  limit: number;
  remaining: number;
  windowDays: number;
  nextResetAt: number | null; // unix seconds
}

export interface AiFeedbackState {
  configured: boolean;
  quota: AiFeedbackQuota;
  report: AiFeedbackReport | null;
}

export const WEEKLY_AI_FEEDBACK_LIMIT = 2;
const WINDOW_DAYS = 7;
const WINDOW_SEC = WINDOW_DAYS * 86400;
const GEMINI_KEY_STORAGE = 'shh-gemini-api-key';
const GEMINI_MODEL_STORAGE = 'shh-gemini-model';

const cacheKeyFor = (deviceKey: string): string => `shh-ai-feedback-v1:${deviceKey}`;
const tsKeyFor = (deviceKey: string): string => `shh-ai-feedback-ts-v1:${deviceKey}`;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function defaultQuota(): AiFeedbackQuota {
  return {
    used: 0,
    limit: WEEKLY_AI_FEEDBACK_LIMIT,
    remaining: WEEKLY_AI_FEEDBACK_LIMIT,
    windowDays: WINDOW_DAYS,
    nextResetAt: null,
  };
}

function readLocalTimestamps(deviceKey: string): number[] {
  try {
    const raw = localStorage.getItem(tsKeyFor(deviceKey));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  } catch {
    return [];
  }
}

function writeLocalTimestamps(deviceKey: string, timestamps: number[]): void {
  try {
    localStorage.setItem(tsKeyFor(deviceKey), JSON.stringify(timestamps));
  } catch {
    // ignore storage quota errors
  }
}

export function computeLocalWeeklyQuota(
  timestampsSec: number[],
  nowSec: number = Math.floor(Date.now() / 1000),
  limit: number = WEEKLY_AI_FEEDBACK_LIMIT,
): { quota: AiFeedbackQuota; activeTimestamps: number[] } {
  const cutoff = nowSec - WINDOW_SEC;
  const active = timestampsSec
    .filter((ts) => ts >= cutoff && ts <= nowSec + 60)
    .sort((a, b) => a - b);
  const used = active.length;
  const remaining = Math.max(0, limit - used);
  const nextResetAt = remaining === 0 && active.length > 0 ? active[0] + WINDOW_SEC : null;
  return {
    quota: {
      used,
      limit,
      remaining,
      windowDays: WINDOW_DAYS,
      nextResetAt,
    },
    activeTimestamps: active,
  };
}

export function buildHistorySummary(state: HeatingSystemState): Record<string, unknown> {
  const zones24h = state.zones.map((z) => {
    const pts = Array.isArray(z.history24h) ? z.history24h : [];
    const temps = pts.map((p) => p.temp).filter((t) => Number.isFinite(t) && t > -20 && t < 60);
    const valves = pts.map((p) => p.valve).filter((v) => Number.isFinite(v));
    const boilerDuties = pts
      .map((p) => p.boilerDuty)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const minTemp = temps.length ? round1(Math.min(...temps)) : null;
    const maxTemp = temps.length ? round1(Math.max(...temps)) : null;
    const avgTemp = temps.length ? round1(temps.reduce((a, b) => a + b, 0) / temps.length) : null;
    const avgValvePct = valves.length ? Math.round((valves.reduce((a, b) => a + b, 0) / valves.length) * 100) : null;
    const avgBoilerPct = boilerDuties.length
      ? Math.round((boilerDuties.reduce((a, b) => a + b, 0) / boilerDuties.length) * 100)
      : null;
    return {
      id: z.id,
      name: z.name,
      points24h: pts.length,
      minTempC: minTemp,
      maxTempC: maxTemp,
      avgTempC: avgTemp,
      avgValveDutyPct: avgValvePct,
      avgBoilerDutyPct: avgBoilerPct,
      runtimeTodayMin: Math.round((z.runtimeTodaySec ?? 0) / 60),
    };
  });

  const hist5 = Array.isArray(state.history5d) ? state.history5d : [];
  const out5 = hist5.map((p) => p.outdoor).filter((t) => Number.isFinite(t) && t > -40 && t < 60);
  const boilerOnBuckets = hist5.filter((p) => p.boilerOn || (typeof p.boilerDuty === 'number' && p.boilerDuty > 0.05)).length;

  return {
    zones24h,
    window5d: {
      points: hist5.length,
      outdoorMinC: out5.length ? round1(Math.min(...out5)) : null,
      outdoorMaxC: out5.length ? round1(Math.max(...out5)) : null,
      outdoorAvgC: out5.length ? round1(out5.reduce((a, b) => a + b, 0) / out5.length) : null,
      boilerActiveSharePct: hist5.length ? Math.round((boilerOnBuckets / hist5.length) * 100) : null,
    },
    gasDailyRecent: (state.gas?.dailyHistory ?? []).slice(-7).map((d) => ({
      day: d.dayLabel,
      m3: Math.round(d.m3 * 100) / 100,
      outdoorAvgC: round1(d.outdoorAvg),
    })),
  };
}

export function buildAiFeedbackPayload(
  state: HeatingSystemState,
  liveMode: boolean,
  liveFw: string | null,
  localInsights: AiLocalInsight[] = [],
): {
  systemSnapshot: Record<string, unknown>;
  historySummary: Record<string, unknown>;
  localInsights: Array<{ severity: string; title: string; badge?: string; detail: string }>;
} {
  return {
    systemSnapshot: buildSystemSnapshot(state, liveMode, liveFw),
    historySummary: buildHistorySummary(state),
    localInsights: localInsights.slice(0, 8).map((i) => ({
      severity: i.severity,
      title: i.title,
      badge: i.badge,
      detail: i.detail,
    })),
  };
}

export function parseAiFeedbackResponseText(rawText: string): { summary: string; items: AiFeedbackItem[] } | null {
  if (typeof rawText !== 'string') return null;
  let text = rawText.trim();
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    text = fence[1].trim();
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const rec = data as Record<string, unknown>;
  const summary = typeof rec.summary === 'string' ? rec.summary.trim().slice(0, 360) : '';
  const rawItems = Array.isArray(rec.items) ? rec.items : null;
  if (!summary || !rawItems) return null;
  const items: AiFeedbackItem[] = [];
  for (const rawItem of rawItems.slice(0, 4)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const it = rawItem as Record<string, unknown>;
    const title = typeof it.title === 'string' ? it.title.trim().slice(0, 90) : '';
    const detail = typeof it.detail === 'string' ? it.detail.trim().slice(0, 320) : '';
    if (!title || !detail) continue;
    const sevRaw = typeof it.severity === 'string' ? it.severity.trim().toLowerCase() : 'watch';
    const severity: AiFeedbackSeverity =
      sevRaw === 'action' || sevRaw === 'positive' || sevRaw === 'watch' ? sevRaw : 'watch';
    const badge = typeof it.badge === 'string' && it.badge.trim() ? it.badge.trim().slice(0, 40) : undefined;
    const checks = Array.isArray(it.checks)
      ? it.checks
          .map((c) => (typeof c === 'string' ? c.trim().slice(0, 140) : ''))
          .filter(Boolean)
          .slice(0, 3)
      : [];
    const parsed: AiFeedbackItem = { severity, title, detail };
    if (badge) parsed.badge = badge;
    if (checks.length > 0) parsed.checks = checks;
    items.push(parsed);
  }
  if (items.length === 0) return null;
  return { summary, items };
}

export function loadCachedAiFeedback(deviceKey: string): AiFeedbackState | null {
  try {
    const raw = localStorage.getItem(cacheKeyFor(deviceKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AiFeedbackState;
    if (!parsed || typeof parsed !== 'object' || !parsed.quota) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedAiFeedback(deviceKey: string, state: AiFeedbackState): void {
  try {
    localStorage.setItem(cacheKeyFor(deviceKey), JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function formatRelativeFeedbackAge(createdAtSec: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - Math.floor(createdAtSec));
  if (diffSec < 60) return 'acum câteva secunde';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `acum ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `acum ${diffH} ${diffH === 1 ? 'oră' : 'ore'}`;
  const diffD = Math.floor(diffH / 24);
  return `acum ${diffD} ${diffD === 1 ? 'zi' : 'zile'}`;
}

export function formatResetCountdown(nextResetAtSec: number | null, nowMs: number = Date.now()): string {
  if (!nextResetAtSec) return '';
  const diffSec = Math.max(0, Math.floor(nextResetAtSec) - Math.floor(nowMs / 1000));
  if (diffSec <= 0) return 'acum';
  const hours = Math.ceil(diffSec / 3600);
  if (hours < 24) return `în ${hours} ${hours === 1 ? 'oră' : 'ore'}`;
  const days = Math.ceil(diffSec / 86400);
  return `în ${days} ${days === 1 ? 'zi' : 'zile'}`;
}

export function hasBrowserGeminiKey(): boolean {
  try {
    return Boolean(localStorage.getItem(GEMINI_KEY_STORAGE)?.trim());
  } catch {
    return false;
  }
}

export function buildChatFollowupPrompt(report: AiFeedbackReport): string {
  const lines = [
    `Continuă analiza raportului AI generat (${formatRelativeFeedbackAge(report.createdAt)}):`,
    `Rezumat: ${report.summary}`,
    '',
    'Observații:',
    ...report.items.map((it, idx) => `${idx + 1}. [${it.badge ?? it.severity}] ${it.title} — ${it.detail}`),
    '',
    'Explică-mi prioritar ce merită ajustat prima dată și care este impactul estimat asupra confortului și consumului.',
  ];
  return lines.join('\n');
}

export async function fetchAiFeedbackState(
  cloudDeviceId: string | null,
  deviceKey: string,
): Promise<AiFeedbackState> {
  const cached = loadCachedAiFeedback(deviceKey);
  if (cloudDeviceId) {
    try {
      const resp = await fetch(`/api/devices/${encodeURIComponent(cloudDeviceId)}/ai-feedback`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as AiFeedbackState;
        if (data && data.quota) {
          saveCachedAiFeedback(deviceKey, data);
          return data;
        }
      }
    } catch {
      // fall through to cache
    }
    return (
      cached ?? {
        configured: true,
        quota: defaultQuota(),
        report: null,
      }
    );
  }

  // LAN mode: local cache + local 2/week quota
  const localTs = readLocalTimestamps(deviceKey);
  const { quota } = computeLocalWeeklyQuota(localTs);
  let hasKey = false;
  try {
    hasKey = Boolean(localStorage.getItem(GEMINI_KEY_STORAGE)?.trim());
  } catch {
    hasKey = false;
  }
  return {
    configured: hasKey,
    quota,
    report: cached?.report ?? null,
  };
}

export interface RequestAiFeedbackArgs {
  cloudDeviceId: string | null;
  deviceKey: string;
  state: HeatingSystemState;
  liveMode: boolean;
  liveFw: string | null;
  localInsights?: AiLocalInsight[];
}

export async function requestAiFeedbackAnalysis(
  args: RequestAiFeedbackArgs,
): Promise<{ ok: boolean; state?: AiFeedbackState; error?: string }> {
  const payload = buildAiFeedbackPayload(args.state, args.liveMode, args.liveFw, args.localInsights ?? []);

  if (args.cloudDeviceId) {
    try {
      const resp = await fetch(`/api/devices/${encodeURIComponent(args.cloudDeviceId)}/ai-feedback`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data && data.quota) {
        const next: AiFeedbackState = {
          configured: Boolean(data.configured ?? true),
          quota: data.quota,
          report: data.report ?? null,
        };
        saveCachedAiFeedback(args.deviceKey, next);
        return { ok: true, state: next };
      }
      if (data && data.quota) {
        const next: AiFeedbackState = {
          configured: Boolean(data.configured ?? true),
          quota: data.quota,
          report: data.report ?? loadCachedAiFeedback(args.deviceKey)?.report ?? null,
        };
        saveCachedAiFeedback(args.deviceKey, next);
        return {
          ok: false,
          state: next,
          error: typeof data.error === 'string' ? data.error : `Eroare HTTP ${resp.status}`,
        };
      }
      return {
        ok: false,
        error: typeof data.error === 'string' ? data.error : `Eroare HTTP ${resp.status}`,
      };
    } catch {
      return { ok: false, error: 'Nu s-a putut contacta serverul pentru analiza AI.' };
    }
  }

  // LAN direct-browser-key fallback
  const nowSec = Math.floor(Date.now() / 1000);
  const { quota, activeTimestamps } = computeLocalWeeklyQuota(readLocalTimestamps(args.deviceKey), nowSec);
  if (quota.remaining <= 0) {
    return {
      ok: false,
      state: { configured: true, quota, report: loadCachedAiFeedback(args.deviceKey)?.report ?? null },
      error: `Limita săptămânală (${quota.limit} analize/7 zile) a fost atinsă.`,
    };
  }
  let apiKey = '';
  let model = 'gemini-2.5-flash-lite';
  try {
    apiKey = localStorage.getItem(GEMINI_KEY_STORAGE)?.trim() ?? '';
    const savedModel = localStorage.getItem(GEMINI_MODEL_STORAGE)?.trim() ?? '';
    if (savedModel && savedModel !== 'auto') model = savedModel;
  } catch {
    apiKey = '';
  }
  if (!apiKey) {
    return {
      ok: false,
      error: 'În mod LAN este necesară o cheie Gemini configurată în Asistent AI, sau folosește conexiunea Cloud.',
    };
  }

  const sysPrompt =
    'Ești un inginer senior HVAC pentru încălzire în pardoseală (SmartHeat). ' +
    'Analizează datele primite și oferă recomandări concrete cu cifre reale. ' +
    'Răspunde STRICT în română și returnează EXCLUSIV JSON valid: ' +
    '{"summary":"...","items":[{"severity":"action"|"watch"|"positive","title":"...","badge":"...","detail":"...","checks":["..."]}]} (1-4 itemi).';
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: JSON.stringify(payload).slice(0, 24000) }],
            },
          ],
          systemInstruction: { parts: [{ text: sysPrompt }] },
          generationConfig: { responseMimeType: 'application/json', temperature: 0.25 },
        }),
      },
    );
    if (!resp.ok) {
      return { ok: false, error: `Eroare Gemini API (HTTP ${resp.status}).` };
    }
    const raw = await resp.json();
    const parts = raw?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .filter((p: Record<string, unknown>) => typeof p?.text === 'string' && !p?.thought)
          .map((p: Record<string, unknown>) => String(p.text))
          .join('')
      : '';
    const parsed = parseAiFeedbackResponseText(text);
    if (!parsed) {
      return { ok: false, error: 'Răspunsul AI nu a putut fi interpretat (nu s-a consumat cota).' };
    }
    const updatedTs = [...activeTimestamps, nowSec];
    writeLocalTimestamps(args.deviceKey, updatedTs);
    const nextQuota = computeLocalWeeklyQuota(updatedTs, nowSec).quota;
    const nextState: AiFeedbackState = {
      configured: true,
      quota: nextQuota,
      report: {
        createdAt: nowSec,
        model,
        summary: parsed.summary,
        items: parsed.items,
      },
    };
    saveCachedAiFeedback(args.deviceKey, nextState);
    return { ok: true, state: nextState };
  } catch {
    return { ok: false, error: 'Eroare rețea către Gemini API.' };
  }
}

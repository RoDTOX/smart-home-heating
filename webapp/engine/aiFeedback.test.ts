import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiFeedbackPayload,
  buildChatFollowupPrompt,
  buildHistorySummary,
  computeLocalWeeklyQuota,
  formatRelativeFeedbackAge,
  hasBrowserGeminiKey,
  parseAiFeedbackResponseText,
} from './aiFeedback';
import { createInitialSystemState } from './heatingEngine';

test('parseAiFeedbackResponseText parses clean and markdown-fenced JSON and rejects garbage', () => {
  const clean = parseAiFeedbackResponseText(
    JSON.stringify({
      summary: '  Sistem echilibrat cu mic deficit pe Z1.  ',
      items: [
        {
          severity: 'action',
          title: 'Z1 răspunde lent',
          badge: 'Z1',
          detail: 'Doar +0.1°C/h față de țintă.',
          checks: ['Verifică debitmetrul', 'Aerisește bucla', 'C3', 'C4'],
        },
        {
          severity: 'invalid_sev',
          title: 'Curbă meteo',
          detail: 'Panta poate scădea ușor.',
        },
      ],
    }),
  );
  assert.ok(clean);
  assert.equal(clean.summary, 'Sistem echilibrat cu mic deficit pe Z1.');
  assert.equal(clean.items.length, 2);
  assert.equal(clean.items[0].severity, 'action');
  assert.equal(clean.items[0].checks?.length, 3);
  assert.equal(clean.items[1].severity, 'watch');

  const fenced = parseAiFeedbackResponseText(
    '```json\n{"summary":"OK","items":[{"severity":"positive","title":"Bun","detail":"Consum mic."}]}\n```',
  );
  assert.ok(fenced);
  assert.equal(fenced.items[0].severity, 'positive');

  assert.equal(parseAiFeedbackResponseText('not json'), null);
  assert.equal(parseAiFeedbackResponseText('{"summary":"Only summary"}'), null);
  assert.equal(parseAiFeedbackResponseText('{"summary":"OK","items":[]}'), null);
});

test('computeLocalWeeklyQuota enforces 2/week rolling 7-day window', () => {
  const base = 1_800_000_000;
  const q0 = computeLocalWeeklyQuota([], base);
  assert.equal(q0.quota.remaining, 2);
  assert.equal(q0.quota.used, 0);
  assert.equal(q0.quota.nextResetAt, null);

  const q1 = computeLocalWeeklyQuota([base - 3600], base);
  assert.equal(q1.quota.remaining, 1);
  assert.equal(q1.quota.used, 1);

  const q2 = computeLocalWeeklyQuota([base - 7200, base - 60], base);
  assert.equal(q2.quota.remaining, 0);
  assert.equal(q2.quota.nextResetAt, base - 7200 + 7 * 86400);

  // One expired outside 7d window -> 1 remaining
  const q3 = computeLocalWeeklyQuota([base - 7 * 86400 - 10, base - 60], base);
  assert.equal(q3.quota.used, 1);
  assert.equal(q3.quota.remaining, 1);
  assert.equal(q3.quota.nextResetAt, null);
});

test('buildHistorySummary and buildAiFeedbackPayload produce compact structured context', () => {
  const state = createInitialSystemState();
  const hist = buildHistorySummary(state) as {
    zones24h: Array<{ id: number; name: string }>;
    window5d: { points: number };
  };
  assert.equal(hist.zones24h.length, state.zones.length);
  assert.equal(hist.window5d.points, state.history5d.length);

  const payload = buildAiFeedbackPayload(state, true, '26.12.29.02', [
    { id: 'i1', severity: 'watch', category: 'thermal', priority: 10, title: 'Test insight', detail: 'Detail text' },
  ]);
  assert.ok(payload.systemSnapshot);
  assert.ok(payload.historySummary);
  assert.equal(payload.localInsights.length, 1);
});

test('formatRelativeFeedbackAge and buildChatFollowupPrompt format Romanian text clearly', () => {
  const nowSec = 1_800_000_000;
  assert.equal(formatRelativeFeedbackAge(nowSec - 20, nowSec * 1000), 'acum câteva secunde');
  assert.equal(formatRelativeFeedbackAge(nowSec - 300, nowSec * 1000), 'acum 5 min');
  assert.equal(formatRelativeFeedbackAge(nowSec - 3600, nowSec * 1000), 'acum 1 oră');
  assert.equal(formatRelativeFeedbackAge(nowSec - 7200, nowSec * 1000), 'acum 2 ore');
  assert.equal(formatRelativeFeedbackAge(nowSec - 86400 * 3, nowSec * 1000), 'acum 3 zile');

  const prompt = buildChatFollowupPrompt({
    createdAt: nowSec - 7200,
    model: 'gemini-3.5-flash-lite',
    summary: 'Rezumat test.',
    items: [{ severity: 'action', badge: 'Z1', title: 'Ajustare debit', detail: 'Crește debitul.' }],
  });
  assert.match(prompt, /Rezumat test\./);
  assert.match(prompt, /\[Z1\] Ajustare debit/);
});

test('hasBrowserGeminiKey returns false cleanly when localStorage is empty or unavailable', () => {
  assert.equal(hasBrowserGeminiKey(), false);
  const prev = globalThis.localStorage;
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  try {
    assert.equal(hasBrowserGeminiKey(), false);
    store.set('shh-gemini-api-key', '   ');
    assert.equal(hasBrowserGeminiKey(), false);
    store.set('shh-gemini-api-key', 'AIzaTestKey');
    assert.equal(hasBrowserGeminiKey(), true);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prev });
  }
});

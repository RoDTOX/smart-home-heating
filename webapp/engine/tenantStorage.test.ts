import assert from 'node:assert/strict';
import test from 'node:test';
import {
  billingDayKeyFor,
  buildTenantDeviceKey,
  chatHistoryKeyFor,
  clearAllTenantClientCaches,
} from './tenantStorage';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('buildTenantDeviceKey isolates LAN, users, and devices deterministically', () => {
  assert.equal(buildTenantDeviceKey(false, 'u1', 'dev_a'), 'lan');
  assert.equal(buildTenantDeviceKey(false, null, null), 'lan');
  assert.equal(buildTenantDeviceKey(true, 'u1', null), 'cloud:none');
  assert.equal(buildTenantDeviceKey(true, 'u1', ''), 'cloud:none');
  assert.equal(buildTenantDeviceKey(true, 'u1', 'dev_a'), 'cloud:u1:dev_a');
  assert.equal(buildTenantDeviceKey(true, 'u2', 'dev_a'), 'cloud:u2:dev_a');
  assert.equal(buildTenantDeviceKey(true, 'u1', 'dev_b'), 'cloud:u1:dev_b');
  assert.equal(buildTenantDeviceKey(true, null, 'dev_a'), 'cloud:anon:dev_a');

  assert.notEqual(
    chatHistoryKeyFor(buildTenantDeviceKey(true, 'u1', 'dev_a')),
    chatHistoryKeyFor(buildTenantDeviceKey(true, 'u2', 'dev_a')),
  );
  assert.notEqual(
    billingDayKeyFor(buildTenantDeviceKey(true, 'u1', 'dev_a')),
    billingDayKeyFor(buildTenantDeviceKey(true, 'u1', 'dev_b')),
  );
});

test('clearAllTenantClientCaches clears tenant caches and preserves UI preferences', () => {
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();

  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: ss, configurable: true });

  try {
    // Tenant/device-scoped and legacy unscoped keys that MUST be removed
    ls.setItem('shh-cloud-device-v1', 'dev_a');
    ls.setItem('shh-assistant-chat-v1', '[]');
    ls.setItem('shh-assistant-chat-v1:cloud:u1:dev_a', '[]');
    ls.setItem('shh-live-cache-v2', '{}');
    ls.setItem('shh-billing-day', '25');
    ls.setItem('shh-billing-day:cloud:u1:dev_a', '25');
    ls.setItem('shh-ai-feedback-v1:cloud:u1:dev_a', '{}');
    ls.setItem('shh-ai-feedback-ts-v1:cloud:u1:dev_a', '[]');
    ls.setItem('sh_ota_last_success:dev_a', '{}');
    ls.setItem('sh_ota_pending:dev_a', '{}');
    ss.setItem('sh-insight-stability-v1:cloud:u1:dev_a', '[]');
    ss.setItem('sh-insight-stability-v1:lan', '[]');

    // Non-tenant UI prefs & browser-local LAN keys that MUST be preserved
    ls.setItem('shh-theme', 'smartiva-glass');
    ls.setItem('shh-tech-mode', '1');
    ls.setItem('shh-gemini-api-key', 'browser-lan-key');
    ls.setItem('shh-gemini-model', 'auto');
    ss.setItem('unrelated-session-key', 'keep');

    clearAllTenantClientCaches();

    assert.equal(ls.getItem('shh-cloud-device-v1'), null);
    assert.equal(ls.getItem('shh-assistant-chat-v1'), null);
    assert.equal(ls.getItem('shh-assistant-chat-v1:cloud:u1:dev_a'), null);
    assert.equal(ls.getItem('shh-live-cache-v2'), null);
    assert.equal(ls.getItem('shh-billing-day'), null);
    assert.equal(ls.getItem('shh-billing-day:cloud:u1:dev_a'), null);
    assert.equal(ls.getItem('shh-ai-feedback-v1:cloud:u1:dev_a'), null);
    assert.equal(ls.getItem('shh-ai-feedback-ts-v1:cloud:u1:dev_a'), null);
    assert.equal(ls.getItem('sh_ota_last_success:dev_a'), null);
    assert.equal(ls.getItem('sh_ota_pending:dev_a'), null);
    assert.equal(ss.getItem('sh-insight-stability-v1:cloud:u1:dev_a'), null);
    assert.equal(ss.getItem('sh-insight-stability-v1:lan'), null);

    assert.equal(ls.getItem('shh-theme'), 'smartiva-glass');
    assert.equal(ls.getItem('shh-tech-mode'), '1');
    assert.equal(ls.getItem('shh-gemini-api-key'), 'browser-lan-key');
    assert.equal(ls.getItem('shh-gemini-model'), 'auto');
    assert.equal(ss.getItem('unrelated-session-key'), 'keep');
  } finally {
    if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});

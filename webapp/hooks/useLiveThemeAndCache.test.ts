import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSystemState } from '../engine/heatingEngine';
import {
  LIVE_CACHE_KEY,
  LIVE_CACHE_TTL_MS,
  loadCachedLiveState,
  loadSavedTheme,
  saveCachedLiveState,
  tickLiveTimers1s,
} from './useLiveThemeAndCache';

function installStorageShim() {
  const store = new Map<string, string>();
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  const fakeStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };

  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage, configurable: true, writable: true });

  return {
    store,
    restore: () => {
      if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
      else delete (globalThis as { window?: unknown }).window;
      if (origStorage) Object.defineProperty(globalThis, 'localStorage', origStorage);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    },
  };
}

test('tickLiveTimers1s decrements countdowns, clamps at 0, and increments burn/tpi timers correctly', () => {
  const base = createInitialSystemState();
  const stateOn = {
    ...base,
    boiler: {
      ...base.boiler,
      on: true,
      interlockRemainingSec: 2,
      antiCycleRemainingSec: 1,
      overrunRemainingSec: 0,
      currentBurnSec: 100,
      todaySec: 500,
    },
    zones: base.zones.map((z, idx) => ({
      ...z,
      windowPauseRemainingSec: idx === 0 ? 1 : 0,
      tpiCycleElapsedSec: idx === 0 ? 3599 : idx === 1 ? 3600 : undefined,
    })),
  };

  const t1 = tickLiveTimers1s(stateOn);
  assert.equal(t1.boiler.interlockRemainingSec, 1);
  assert.equal(t1.boiler.antiCycleRemainingSec, 0);
  assert.equal(t1.boiler.overrunRemainingSec, 0);
  assert.equal(t1.boiler.currentBurnSec, 101);
  assert.equal(t1.boiler.todaySec, 501);
  assert.equal(t1.zones[0].windowPauseRemainingSec, 0);
  assert.equal(t1.zones[0].tpiCycleElapsedSec, 3600);
  assert.equal(t1.zones[1].tpiCycleElapsedSec, 3600);

  const t2 = tickLiveTimers1s({ ...t1, boiler: { ...t1.boiler, on: false } });
  assert.equal(t2.boiler.currentBurnSec, 0);
  assert.equal(t2.boiler.todaySec, 501);
  assert.equal(t2.boiler.interlockRemainingSec, 0);
  assert.equal(t2.zones[0].windowPauseRemainingSec, 0);
});

test('loadSavedTheme returns saved valid theme and falls back to smartiva-glass', () => {
  const shim = installStorageShim();
  try {
    assert.equal(loadSavedTheme(), 'smartiva-glass');
    shim.store.set('shh-theme', 'nonexistent-theme');
    assert.equal(loadSavedTheme(), 'smartiva-glass');
    shim.store.set('shh-theme', 'smartiva-glass');
    assert.equal(loadSavedTheme(), 'smartiva-glass');
  } finally {
    shim.restore();
  }
});

test('saveCachedLiveState and loadCachedLiveState enforce TTL and non-empty zones', () => {
  const shim = installStorageShim();
  try {
    const state = createInitialSystemState();
    saveCachedLiveState(state);
    const loaded = loadCachedLiveState();
    assert.ok(loaded);
    assert.equal(loaded.zones.length, state.zones.length);

    // Expired cache (> TTL) must be rejected
    shim.store.set(
      LIVE_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now() - LIVE_CACHE_TTL_MS - 5000, state }),
    );
    assert.equal(loadCachedLiveState(), null);

    // Empty zones snapshot must be rejected
    shim.store.set(
      LIVE_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), state: { ...state, zones: [] } }),
    );
    assert.equal(loadCachedLiveState(), null);

    // Corrupt JSON must fail safely to null
    shim.store.set(LIVE_CACHE_KEY, '{broken-json');
    assert.equal(loadCachedLiveState(), null);
  } finally {
    shim.restore();
  }
});

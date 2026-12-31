import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSystemState } from './heatingEngine';
import { computeSystemInsights, stabilizeSystemInsights } from './systemInsights';

function makeHealthyState() {
  const s = createInitialSystemState();
  s.weather.valid = true;
  s.weather.temp = 6.0;
  s.wifiRssi = -55;
  s.boiler.on = false;
  s.boiler.totalSec = 7200;
  s.gas.calibrated = true;
  s.gas.todayM3 = 3.0;
  s.gas.yesterdayM3 = 3.0;
  s.schedule.enabled = true;
  s.dtcs = [];
  s.bleSensors = s.bleSensors.map((b) => ({ ...b, bat: 80, rssi: -62 }));
  s.zones = s.zones.map((z) => ({
    ...z,
    enabled: true,
    sensorOnline: true,
    currentTemp: z.targetTemp,
    humidity: 48,
    windowOpen: false,
    windowDetected: false,
    valveOpen: false,
    duty: 0,
    isBoost: false,
    runtimeTodaySec: 3600,
    history24h: [],
  }));
  return s;
}

test('slow heat-up on Z1 emits high-priority action insight with actionable checks even during TPI pause', () => {
  const s = makeHealthyState();
  s.weather.temp = -1.4;
  s.boiler.on = false;
  s.zones[0] = {
    ...s.zones[0],
    currentTemp: 22.0,
    targetTemp: 22.5,
    valveOpen: false, // TPI pause must NOT make insight flicker out
    duty: 1.0,
    runtimeTodaySec: 9 * 3600,
  };
  const items = computeSystemInsights(s, false);
  const z1 = items.find((i) => i.id === 'slow-zone-1');
  assert.ok(z1, 'expected slow-zone-1 insight');
  assert.equal(z1.severity, 'action');
  assert.equal(z1.priority, 95);
  assert.ok(z1.checks && z1.checks.length >= 3, 'expected at least 3 checks');
  assert.ok(z1.checks.some((c) => /geam/i.test(c)));
  assert.ok(z1.checks.some((c) => /debitmetr/i.test(c)));
  assert.ok(z1.checks.some((c) => /turului/i.test(c)));
  // Should not emit duplicate hydraulic imbalance for Z1
  assert.equal(items.some((i) => i.id === 'hydraulic-1'), false);
});

test('slow heat-up and hydraulic insights are suppressed when DTC-202 is active on that zone (zero overlap)', () => {
  const s = makeHealthyState();
  s.zones[0] = {
    ...s.zones[0],
    currentTemp: 22.0,
    targetTemp: 22.5,
    valveOpen: false,
    duty: 0.2,
    runtimeTodaySec: 15 * 3600,
  };
  s.dtcs = [
    {
      code: 'DTC-202',
      name: 'Zonă fără efect termic',
      severity: 'danger',
      active: true,
      zoneId: 1,
      zoneIds: [1],
      at: '15:00',
      message: '',
      count: 1,
    },
  ];
  const items = computeSystemInsights(s, false);
  assert.equal(items.some((i) => i.id === 'slow-zone-1'), false);
  assert.equal(items.some((i) => i.id === 'hydraulic-1'), false);
  assert.equal(items.some((i) => i.id === 'system-optimal'), false);
});

test('hydraulic imbalance triggers when one zone runs >= 3h and >= 2.2x faster satisfied zones without Rule 1', () => {
  const s = makeHealthyState();
  s.zones[0] = {
    ...s.zones[0],
    currentTemp: 22.3,
    targetTemp: 22.5, // delta 0.2 (below Rule 1 threshold 0.3)
    valveOpen: false,
    duty: 0.5,
    runtimeTodaySec: 4 * 3600, // 14400s
  };
  s.zones[1] = {
    ...s.zones[1],
    currentTemp: 22.5,
    targetTemp: 22.5,
    runtimeTodaySec: 1800,
  };
  s.zones[2] = {
    ...s.zones[2],
    currentTemp: 22.5,
    targetTemp: 22.5,
    runtimeTodaySec: 1800,
  };
  const items = computeSystemInsights(s, false);
  const hyd = items.find((i) => i.id === 'hydraulic-1');
  assert.ok(hyd, 'expected hydraulic-1 insight');
  assert.equal(hyd.severity, 'action');
  assert.equal(hyd.category, 'hydraulic');
  assert.equal(items.some((i) => i.id === 'slow-zone-1'), false);
});

test('active open window emits watch insight while BLE/Wi-Fi RSSI are owned exclusively by Stare sistem', () => {
  const s = makeHealthyState();
  s.wifiRssi = -88;
  s.zones[0] = { ...s.zones[0], windowDetected: true };
  s.bleSensors = [
    {
      ...s.bleSensors[0],
      mac: 'AA:BB:CC:DD:EE:01',
      name: 'BLE-01',
      zoneId: 1,
      bat: 12,
      rssi: -88,
    },
  ];
  const items = computeSystemInsights(s, false);
  assert.equal(items.find((i) => i.id === 'window-active-1')?.severity, 'watch');
  assert.equal(items.some((i) => i.id.startsWith('ble-bat-')), false);
  assert.equal(items.some((i) => i.id.startsWith('ble-rssi-')), false);
  assert.equal(items.some((i) => i.id === 'wifi-weak'), false);
  assert.equal(items.some((i) => i.id === 'system-optimal'), false);
});

test('stabilizeSystemInsights holds non-positive insights for holdMs and expires them cleanly', () => {
  const tip = {
    id: 'humidity-low',
    severity: 'tip' as const,
    category: 'comfort' as const,
    title: 'Aer uscat',
    detail: '34%',
    priority: 48,
  };
  const optimal = {
    id: 'system-optimal',
    severity: 'positive' as const,
    category: 'system' as const,
    title: 'Sistem echilibrat și eficient',
    detail: 'OK',
    priority: 100,
  };
  const t0 = 1_000_000;
  const first = stabilizeSystemInsights([tip], [], t0, 600_000);
  assert.equal(first.items.length, 1);

  // 5 minutes later, tip momentarily disappears -> retained
  const held = stabilizeSystemInsights([optimal], first.nextEntries, t0 + 300_000, 600_000);
  assert.equal(held.items.some((i) => i.id === 'humidity-low'), true);

  // 11 minutes later -> expired cleanly
  const expired = stabilizeSystemInsights([optimal], held.nextEntries, t0 + 660_000, 600_000);
  assert.equal(expired.items.some((i) => i.id === 'humidity-low'), false);
  assert.equal(expired.items[0]?.id, 'system-optimal');
});

test('uncalibrated gas meter emits tip insight and calibrated healthy system emits positive baseline', () => {
  const s = makeHealthyState();
  s.gas.calibrated = false;
  s.gas.readings = [];
  const uncal = computeSystemInsights(s, false);
  assert.equal(uncal.find((i) => i.id === 'gas-calibration')?.severity, 'tip');
  assert.equal(uncal.find((i) => i.id === 'system-optimal')?.severity, 'positive');

  s.gas.calibrated = true;
  const cal = computeSystemInsights(s, false);
  assert.equal(cal.some((i) => i.id === 'gas-calibration'), false);
  assert.equal(cal[0]?.id, 'system-optimal');
  assert.equal(cal[0]?.title, 'Sistem echilibrat și eficient');
});

test('stale state returns only the temporary unavailable notice', () => {
  const s = makeHealthyState();
  s.zones[0] = { ...s.zones[0], currentTemp: 20.0, targetTemp: 23.0, runtimeTodaySec: 20000 };
  const items = computeSystemInsights(s, true);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'stale');
  assert.equal(items[0].severity, 'watch');
});

test('PB-153: house-wide recovery after Away suppresses slow-zone spam', () => {
  const s = makeHealthyState();
  s.boiler.on = true;
  s.boiler.currentBurnSec = 480; // 8 min burn after returning from Away
  s.zones = s.zones.map((z, idx) => ({
    ...z,
    targetTemp: 22.5,
    currentTemp: 19.3 + idx * 0.5, // all >= 2.2 C below target
    duty: 1.0,
    runtimeTodaySec: 6 * 3600, // cumulative overnight runtime
  }));
  const items = computeSystemInsights(s, false);
  assert.equal(items.some((i) => i.id.startsWith('slow-zone')), false);
});

test('PB-153: multi-zone slow heat-up, active windows, and long airings group into one card per category', () => {
  const s = makeHealthyState();
  const nowSec = Math.floor(Date.now() / 1000);
  s.zones = s.zones.map((z) => ({
    ...z,
    targetTemp: 22.5,
    currentTemp: 22.0, // delta 0.5 C (not deep recovery)
    duty: 1.0,
    runtimeTodaySec: 5 * 3600,
    windowDetected: z.id === 2 || z.id === 3,
    lastWindowEpoch: nowSec - 3600,
    lastWindowDurationSec: z.id === 1 || z.id === 2 ? 2100 : 300,
  }));
  const items = computeSystemInsights(s, false);
  assert.equal(items.filter((i) => i.id.startsWith('slow-zone')).length, 1);
  assert.equal(items.find((i) => i.id === 'slow-zones')?.badge, 'Z1, Z2, Z3');
  assert.equal(items.filter((i) => i.id.startsWith('window-active')).length, 1);
  assert.equal(items.find((i) => i.id === 'window-active-multi')?.badge, 'Z2, Z3 · Geam');
  // Z2 has an active window, so long airing only reports Z1 (no overlap on Z2)
  assert.equal(items.filter((i) => i.id.startsWith('window-long')).length, 1);
  assert.equal(items.find((i) => i.id === 'window-long-1')?.badge, 'Z1 · Aerisire');

  // With no active windows, Z1 and Z2 long airings group into one window-long-multi card
  s.zones = s.zones.map((z) => ({ ...z, windowDetected: false }));
  const groupedLong = computeSystemInsights(s, false);
  assert.equal(groupedLong.filter((i) => i.id.startsWith('window-long')).length, 1);
  assert.equal(groupedLong.find((i) => i.id === 'window-long-multi')?.badge, 'Z1, Z2 · Aerisire');
});

test('PB-153: stabilizeSystemInsights drops cleared window-active alerts immediately', () => {
  const winActive = {
    id: 'window-active-2',
    severity: 'watch' as const,
    category: 'window' as const,
    title: 'Geam deschis Z2',
    detail: 'alert',
    priority: 88,
  };
  const winLong = {
    id: 'window-long-2',
    severity: 'tip' as const,
    category: 'window' as const,
    title: 'Aerisire lungă Z2',
    detail: '32 min',
    priority: 55,
  };
  const t0 = 1_000_000;
  const first = stabilizeSystemInsights([winActive], [], t0, 600_000);
  const next = stabilizeSystemInsights([winLong], first.nextEntries, t0 + 60_000, 600_000);
  assert.equal(next.items.some((i) => i.id === 'window-active-2'), false);
  assert.equal(next.items.some((i) => i.id === 'window-long-2'), true);
});

test('PB-156: slow-zone does not false-fire after midnight with only 15 min runtime today unless >= 2h run or stagnating', () => {
  const s = makeHealthyState();
  s.boiler.on = true;
  s.boiler.currentBurnSec = 1560; // 26 min burn
  s.zones[0] = {
    ...s.zones[0],
    currentTemp: 22.2,
    targetTemp: 22.5, // delta 0.3
    valveOpen: true,
    duty: 1.0,
    runtimeTodaySec: 900, // 15 min today
    heatRateDegPerHour: 0.1,
    heatRateLearned: true,
    history24h: [
      { hourLabel: '22:00', temp: 22.0, target: 22.5, outdoor: 0.5, valve: 1 },
      { hourLabel: '23:00', temp: 22.1, target: 22.5, outdoor: 0.6, valve: 1 },
      { hourLabel: '00:00', temp: 22.2, target: 22.5, outdoor: 0.8, valve: 0.25, isPartialHour: true, elapsedMinutes: 15 },
    ],
  };
  const early = computeSystemInsights(s, false);
  assert.equal(early.some((i) => i.id === 'slow-zone-1'), false);

  // Once continuous burn hits >= 2h, the real slow heat-up insight fires
  s.boiler.currentBurnSec = 7200;
  const confirmed = computeSystemInsights(s, false);
  assert.equal(confirmed.some((i) => i.id === 'slow-zone-1'), true);
});

test('PB-156: system-optimal never prints "0/N zone active sunt aproape de țintă" while actively heating', () => {
  const s = makeHealthyState();
  s.boiler.on = true;
  s.boiler.currentBurnSec = 1200;
  s.zones = s.zones.map((z) => ({
    ...z,
    currentTemp: 22.0,
    targetTemp: 22.5,
    valveOpen: true,
    duty: 1.0,
    runtimeTodaySec: 1200,
    heatRateDegPerHour: 0.4,
    heatRateLearned: true,
  }));
  const items = computeSystemInsights(s, false);
  const opt = items.find((i) => i.id === 'system-optimal');
  assert.ok(opt, 'expected system-optimal baseline');
  assert.equal(/0\/\d+/.test(opt.detail), false);
  assert.match(opt.detail, /Încălzire în curs/);
});

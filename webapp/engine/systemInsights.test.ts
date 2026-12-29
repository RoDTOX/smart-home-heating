import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSystemState } from './heatingEngine';
import { computeSystemInsights } from './systemInsights';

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

test('slow heat-up on Z1 emits high-priority action insight with actionable checks', () => {
  const s = makeHealthyState();
  s.weather.temp = -1.4;
  s.boiler.on = true;
  s.zones[0] = {
    ...s.zones[0],
    currentTemp: 22.0,
    targetTemp: 22.5,
    valveOpen: true,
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

test('active open window and low BLE battery / weak RSSI emit proactive watch insights', () => {
  const s = makeHealthyState();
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
  assert.equal(items.find((i) => i.id === 'ble-bat-AA:BB:CC:DD:EE:01')?.severity, 'watch');
  assert.equal(items.find((i) => i.id === 'ble-rssi-AA:BB:CC:DD:EE:01')?.severity, 'watch');
  assert.equal(items.some((i) => i.id === 'system-optimal'), false);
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

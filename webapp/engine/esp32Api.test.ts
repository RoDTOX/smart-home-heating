import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyWeatherCache,
  buildAuditCsv,
  decodeZoneMask,
  fetchLiveSystemState,
  formatHardwareLogEntry,
  invalidateWeatherCache,
  friendlyOtaError,
  mapRawDtcItem,
  mapRawDiagnosticEvents,
  parseHist24Points,
  parseHist5dPoints,
  readPointZoneTemp,
  refreshWeather,
  resolveOtaDisplay,
  resolveParamsFromSysCfg,
  syncLatestHistory24Point,
  VALVE_BIT_BY_ZONE,
  type OtaPullStatus,
} from './esp32Api';
import { createLiveSeedState } from './heatingEngine';

test('readPointZoneTemp handles 6-element ESP32 and 12-element sh-hub rows', () => {
  const row6 = [0, 21.1, 22.2, 23.3, 5.0, 0x81];
  assert.equal(readPointZoneTemp(row6, 1), 21.1);
  assert.equal(readPointZoneTemp(row6, 2), 22.2);
  assert.equal(readPointZoneTemp(row6, 3), 23.3);
  for (let zi = 4; zi <= 8; zi++) {
    assert.equal(readPointZoneTemp(row6, zi), 0);
  }

  const row12 = [0, 20.1, 20.2, 20.3, 4.5, 0x81, 20.4, 20.5, 20.6, 20.7, 20.8, 0.35];
  for (let zi = 1; zi <= 8; zi++) {
    assert.equal(readPointZoneTemp(row12, zi), Number((20 + zi * 0.1).toFixed(1)));
  }
});

test('parseHist24Points emits only real recorded zones, never back-fills late zones, and decodes all 8 valve bits', () => {
  const baseNow = 1766656800; // aligned top-of-hour epoch (2025-12-25T10:00:00Z)
  const rawZones = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, targetTemp: 22.0 }));

  // 4 points across 4 hours (stepSec = 3600):
  // - slot 0,1: Z4 not yet reporting (0), outdoor missing (-127)
  // - slot 2,3: Z4 reports 21.4 and 21.6, Z5 always 0, Z8 valve bit 0x1000 ON in slot 3
  const allValveBits = Object.values(VALVE_BIT_BY_ZONE).reduce((a, b) => a | b, 0);
  const points = [
    [0, 21.0, 22.0, 23.0, -127, 0x80 | 0x04, 0, 0, 20.0, 20.5, 19.5],
    [1, 21.2, 22.1, 23.1, null, 0x80 | 0x08, 0, 0, 20.1, 20.6, 19.6],
    [2, 21.4, 22.2, 23.2, 3.0, 0x80 | 0x01 | 0x100, 21.4, 0, 20.2, 20.7, 19.7],
    [3, 21.6, 22.3, 23.3, 4.0, 0x80 | allValveBits, 21.6, 0, 20.3, 20.8, 19.8],
  ];

  const hist = parseHist24Points({ points, stepSec: 3600, currentSlot: 3 }, rawZones, baseNow);

  assert.equal(hist[1].length, 4);
  assert.equal(hist[2].length, 4);
  assert.equal(hist[3].length, 4);
  // Late-joining Z4 must have ONLY the 2 real hours — zero back-filled flat line
  assert.equal(hist[4].length, 2);
  assert.equal(hist[4][0].temp, 21.4);
  assert.equal(hist[4][1].temp, 21.6);
  // Dead Z5 must have 0 points
  assert.equal(hist[5].length, 0);
  assert.equal(hist[8].length, 4);

  // Outdoor missing in slots 0 and 1 must be NaN (never fake 0°C)
  assert.ok(Number.isNaN(hist[1][0].outdoor));
  assert.ok(Number.isNaN(hist[1][1].outdoor));
  assert.equal(hist[1][2].outdoor, 3.0);
  assert.equal(hist[1][3].outdoor, 4.0);

  // Valve bit decoding across all zones
  assert.equal(hist[1][0].valve, 1);
  assert.equal(hist[2][0].valve, 0);
  assert.equal(hist[2][1].valve, 1);
  assert.equal(hist[4][0].valve, 1);
  assert.equal(hist[4][1].valve, 1);
  assert.equal(hist[8][2].valve, 0);
  assert.equal(hist[8][3].valve, 1);
});

test('parseHist24Points on 6-element ESP32 rows never invents Z4..Z6 and handles empty/uninitialized rings', () => {
  const rawZones = [1, 2, 3, 4, 5, 6].map((id) => ({ id, targetTemp: 21.5 }));
  const points = [
    [0, 21.0, 22.0, 23.0, 5.0, 0x80 | 0x01],
    [1, 21.5, 22.5, 23.5, 6.0, 0x80],
    [2, 99.0, 99.0, 99.0, 99.0, 0x00], // uninitialized bit cleared -> ignored
  ];
  const hist = parseHist24Points({ points, stepSec: 3600, currentSlot: 2 }, rawZones, 1766656800);
  assert.equal(hist[1].length, 2);
  assert.equal(hist[2].length, 2);
  assert.equal(hist[3].length, 2);
  assert.equal(hist[4].length, 0);
  assert.equal(hist[5].length, 0);
  assert.equal(hist[6].length, 0);

  const emptyHist = parseHist24Points({ points: [] }, rawZones, 1766656800);
  for (let zi = 1; zi <= 8; zi++) {
    assert.deepEqual(emptyHist[zi], []);
  }
});

test('parseHist5dPoints averages exact p[11] duty, omits dead/unreported zones, and guards missing outdoor', () => {
  // 80 points -> aggregated into 40 buckets of size 2
  const points: unknown[][] = [];
  for (let i = 0; i < 80; i++) {
    const z4 = i < 40 ? 0 : 21.8; // Z4 only joins in second half
    const duty = i % 2 === 0 ? 0.2 : 0.6; // average per bucket = 0.4
    const out = i < 2 ? -127 : 2.5;
    points.push([i, 22.0, 21.0, 20.0, out, 0x80, z4, 0, 19.5, 20.5, 21.5, duty]);
  }
  const res = parseHist5dPoints({ points, stepSec: 1800, currentSlot: 79 }, 1766656800);
  assert.equal(res.length, 40);
  // First bucket has no valid outdoor (-127) -> NaN, not 0
  assert.ok(Number.isNaN(res[0].outdoor));
  assert.equal(res[1].outdoor, 2.5);
  // Exact duty average in every bucket is 0.4
  assert.ok(Math.abs((res[0].boilerDuty ?? 0) - 0.4) < 1e-9);
  assert.equal(res[0].boilerOn, true);
  // Late-joining Z4 must NOT exist in first 20 buckets, and MUST exist in last 20 buckets
  assert.equal(res[0].zoneTemps?.[4], undefined);
  assert.equal(res[19].zoneTemps?.[4], undefined);
  assert.equal(res[20].zoneTemps?.[4], 21.8);
  assert.equal(res[39].zoneTemps?.[4], 21.8);
  // Dead Z5 must never appear
  for (const b of res) {
    assert.equal(b.zoneTemps?.[5], undefined);
  }

  // Null p[11] falls back to flags & 0x01; empty ring returns []
  const nullDuty = parseHist5dPoints(
    { points: [[0, 22.0, 0, 0, 1.0, 0x81, 0, 0, 0, 0, 0, null]], stepSec: 1800, currentSlot: 0 },
    1766656800,
  );
  assert.equal(nullDuty[0].boilerDuty, 1);
  assert.equal(nullDuty[0].zoneTemps?.[2], undefined);
  assert.deepEqual(parseHist5dPoints({ points: [] }), []);
});

test('mapRawDiagnosticEvents formats away-preheat, away-on, away-off and preserves existing types', () => {
  const zones = [{ id: 1, name: 'Living' }];
  const untilEpoch = 1798300800;
  const d = new Date(untilEpoch * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const expectedUntil = `${dd}.${mm} ${hh}:${mi}`;

  const mapped = mapRawDiagnosticEvents(
    [
      { time: 1798280000, timeValid: true, type: 'away-preheat', code: '', zone: 0, value: 150 },
      { time: 1798280001, timeValid: true, type: 'away-preheat', code: '', zone: 0, value: 0 },
      { time: 1798280002, timeValid: true, type: 'away-on', code: '', zone: 0, value: 0 },
      { time: 1798280003, timeValid: true, type: 'away-on', code: '', zone: 0, value: untilEpoch },
      { time: 1798280004, timeValid: true, type: 'away-off', code: '', zone: 0, value: 0 },
      { time: 1798280005, timeValid: true, type: 'restart', code: '', zone: 0, value: 3 },
      { time: 1798280006, timeValid: true, type: 'dtc-raised', code: 'DTC-101', zone: 1, value: 0 },
    ],
    zones,
  );

  assert.equal(mapped.length, 7);
  assert.equal(mapped[0].type, 'away-preheat');
  assert.equal(mapped[0].code, 'AWAY-ARRIVAL');
  assert.equal(mapped[0].message, 'Mod Plecat încheiat — pre-încălzire pentru sosire (2h 30m înainte).');
  assert.equal(mapped[1].code, 'AWAY-ARRIVAL');
  assert.equal(mapped[1].message, 'Mod Plecat încheiat automat la ora de întoarcere.');
  assert.equal(mapped[2].type, 'away-on');
  assert.equal(mapped[2].code, 'AWAY-ON');
  assert.equal(mapped[2].message, 'Mod Plecat activat.');
  assert.equal(mapped[3].message, `Mod Plecat activat (întoarcere ${expectedUntil}).`);
  assert.equal(mapped[4].type, 'away-off');
  assert.equal(mapped[4].code, 'AWAY-OFF');
  assert.equal(mapped[4].message, 'Mod Plecat dezactivat manual.');
  assert.equal(mapped[5].code, 'SYS-REBOOT');
  assert.equal(mapped[5].message, 'Repornire sistem finalizată.');
  assert.equal(mapped[6].code, 'DTC-101');
  assert.ok(mapped[6].message.includes('· alertă activă (Z1 · Living)'));
});

test('formatHardwareLogEntry translates EventLog types and buildAuditCsv quotes RFC-4180 values with BOM', () => {
  const zones = [{ id: 1, name: 'Living' }];
  const out = formatHardwareLogEntry(
    { time: '261226143015', timeValid: true, type: 'out', subject: 32, zone: 1, reason: 'demand', old: 0, new: 1, boiler: true, overrun: false, pending: 'none' },
    zones,
  );
  assert.equal(out.timeLabel, '26.12.2026 14:30:15');
  assert.equal(out.category, 'boiler');
  assert.equal(out.summary, 'Ieșire GPIO32 · Z1 (Living): ON');
  assert.ok(out.detail.includes('cerere căldură'));
  assert.ok(out.detail.includes('centrală ON'));

  const rf = formatHardwareLogEntry(
    { time: '42', timeValid: false, type: 'rf', subject: 0, zone: 0, reason: 'guard-run', old: 0, new: 0, boiler: false, overrun: false, pending: 'off' },
    zones,
  );
  assert.equal(rf.timeLabel, 'boot +42s');
  assert.equal(rf.summary, 'Comandă centrală: OPRIRE');

  const away = formatHardwareLogEntry(
    { time: '261226120000', timeValid: true, type: 'away', subject: 95, zone: 0, reason: 'arrival', old: 1, new: 0, boiler: false, overrun: false, pending: 'none' },
    zones,
  );
  assert.equal(away.summary, 'Mod Plecat încheiat — pre-încălzire (95 min înainte)');

  const dtc = formatHardwareLogEntry(
    { time: '261226120500', timeValid: true, type: 'dtc', subject: 0, zone: 1, reason: 'none', old: 0, new: 1, boiler: false, overrun: false, pending: 'none', code: 'DTC-101' },
    zones,
  );
  assert.equal(dtc.category, 'safety');
  assert.ok(dtc.summary.includes('DTC-101'));

  const csv = buildAuditCsv(
    [{ timestamp: '26.12.2026 14:30:15', summary: 'A, "quoted"\nline', note: 'ok' }],
    ['timestamp', 'summary', 'note'],
  );
  assert.ok(csv.startsWith('\uFEFFtimestamp,summary,note\r\n'));
  assert.ok(csv.includes('"A, ""quoted""\nline"'));
});

test('resolveOtaDisplay prefers newer Hub manifest and flags refresh when stale or errored', () => {
  const base: OtaPullStatus = {
    currentVersion: '1.12.26.02',
    checkEnabled: true,
    serverUrl: 'http://heating.mysmarthome.cc',
    state: 'idle',
    progressPct: 0,
    updateAvailable: true,
    critical: false,
    latestVersion: '1.12.26.03',
    fwSize: 100,
    uiSize: 50,
    releaseNotes: 'Old notes',
    hasChecked: true,
    lastCheckSecAgo: 30,
    lastError: '',
    canStartOta: true,
    quietReason: '',
  };

  // Stale board manifest vs newer Hub
  const stale = resolveOtaDisplay({
    ...base,
    state: 'error',
    lastError: 'UI SHA-256 invalid sau descarcare incompleta',
    hubLatestVersion: '1.12.26.06',
    hubReleaseNotes: 'New notes',
    hubCritical: false,
    hubUpdateAvailable: true,
    manifestStale: true,
  });
  assert.equal(stale.hasUpdate, true);
  assert.equal(stale.targetVersion, '1.12.26.06');
  assert.equal(stale.releaseNotes, 'New notes');
  assert.equal(stale.needsRefreshBeforePull, true);

  // Fresh board manifest matching Hub
  const fresh = resolveOtaDisplay({
    ...base,
    latestVersion: '1.12.26.06',
    hubLatestVersion: '1.12.26.06',
    hubUpdateAvailable: true,
    manifestStale: false,
  });
  assert.equal(fresh.hasUpdate, true);
  assert.equal(fresh.targetVersion, '1.12.26.06');
  assert.equal(fresh.needsRefreshBeforePull, false);

  // Error on matching manifest still forces refresh before pull
  const errored = resolveOtaDisplay({
    ...base,
    latestVersion: '1.12.26.06',
    state: 'error',
    lastError: 'Memorie RAM insuficienta',
    hubLatestVersion: '1.12.26.06',
    hubUpdateAvailable: true,
    manifestStale: false,
  });
  assert.equal(errored.needsRefreshBeforePull, true);

  // Up-to-date board
  const upToDate = resolveOtaDisplay({
    ...base,
    currentVersion: '1.12.26.06',
    latestVersion: '1.12.26.06',
    updateAvailable: false,
    hubLatestVersion: '1.12.26.06',
    hubUpdateAvailable: false,
    manifestStale: false,
  });
  assert.equal(upToDate.hasUpdate, false);
  assert.equal(upToDate.needsRefreshBeforePull, false);
});

test('friendlyOtaError maps firmware error messages to clear Romanian text', () => {
  assert.ok(friendlyOtaError('UI SHA-256 invalid sau descarcare incompleta').includes('Pachetul de actualizare'));
  assert.ok(friendlyOtaError('Memorie RAM insuficienta pentru OTA').includes('Memorie temporar'));
  assert.ok(friendlyOtaError('Timeout oprire centrala pentru OTA').includes('anti-îngheț'));
  assert.ok(friendlyOtaError('Firmware HTTP 502').includes('Conexiunea cu serverul'));
  assert.equal(friendlyOtaError('Eroare custom'), 'Eroare custom');
  assert.equal(friendlyOtaError(''), 'Actualizarea a eșuat. Reîncearcă.');
});

test('live seed state holds no invented readings and an unknown forecast', () => {
  const seed = createLiveSeedState();
  assert.equal(seed.zones.length, 0);
  assert.equal(seed.dtcs.length, 0);
  assert.equal(seed.events.length, 0);
  assert.equal(seed.history5d.length, 0);
  assert.equal(seed.gas.readings.length, 0);
  assert.equal(seed.weather.valid, false);
  assert.equal(seed.weather.detailsValid, false);
  assert.equal(seed.weather.forecast.length, 0);
  assert.equal(applyWeatherCache(seed), seed);
});

test('first light fetch needs one request and its snapshot is reused by the next one', async () => {
  const urls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    urls.push(String(input));
    const body = {
      zones: { zones: [{ id: 1, name: 'Living', currentTemp: 21.4, targetTemp: 22, online: true }], outdoorTemp: 3.5 },
      boilerStatus: { boilerOn: false },
      diag: {},
      ble: {},
      schedule: {},
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const first = await fetchLiveSystemState(createLiveSeedState(), { selectedZoneId: 1, fetchHeavy: false });
    assert.equal(urls.length, 1);
    assert.ok(urls[0].endsWith('api/snapshot'));
    assert.equal(first.state.zones.length, 1);
    assert.equal(first.state.weather.valid, true);
    assert.equal(first.state.weather.temp, 3.5);
    assert.equal(first.state.weather.detailsValid, false);
    await fetchLiveSystemState(first.state, { selectedZoneId: 1, fetchHeavy: false, snapshot: first.snapshot });
    assert.equal(urls.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('forecast loaded in the background reaches the live state and survives the next sync', async () => {
  const realFetch = globalThis.fetch;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('open-meteo')) {
      return json({
        current: { relative_humidity_2m: 81, wind_speed_10m: 12, weather_code: 63, is_day: 1 },
        daily: {
          time: ['2026-12-27', '2026-12-28'],
          weather_code: [63, 3],
          temperature_2m_max: [6, 7],
          temperature_2m_min: [1, 2],
        },
      });
    }
    if (url.includes('nominatim')) return json({ address: { city: 'Cluj-Napoca' } });
    if (url.endsWith('api/setup/location')) return json({ coords: '46.77,23.60' });
    if (url.endsWith('api/snapshot')) {
      return json({
        zones: { zones: [{ id: 1, name: 'Living', currentTemp: 21, targetTemp: 22, online: true }], outdoorTemp: 4 },
        boilerStatus: {},
        diag: {},
        ble: {},
        schedule: {},
      });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    invalidateWeatherCache();
    const heavy = await fetchLiveSystemState(createLiveSeedState(), { selectedZoneId: 1, fetchHeavy: true });
    assert.equal(heavy.state.weather.detailsValid, false);
    assert.equal(await refreshWeather(heavy.state.weather.coords), true);
    const shown = applyWeatherCache(heavy.state);
    assert.equal(shown.weather.detailsValid, true);
    assert.equal(shown.weather.city, 'Cluj-Napoca');
    assert.equal(shown.weather.code, 63);
    assert.equal(shown.weather.temp, 4);
    assert.equal(shown.weather.forecast.length, 2);
    const light = await fetchLiveSystemState(shown, { selectedZoneId: 1, fetchHeavy: false });
    assert.equal(light.state.weather.detailsValid, true);
    assert.equal(light.state.weather.forecast.length, 2);
  } finally {
    globalThis.fetch = realFetch;
    invalidateWeatherCache();
  }
});

test('Open-Meteo air quality populates weather.airQuality and omits cleanly on failure', async () => {
  const realFetch = globalThis.fetch;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  let aqFail = false;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('air-quality-api.open-meteo.com')) {
      if (aqFail) return new Response('', { status: 503 });
      return json({
        current: {
          time: '2027-01-01T21:00',
          us_aqi: 130.4,
          european_aqi: 63.2,
          pm2_5: 55.44,
          pm10: 57.82,
          nitrogen_dioxide: 16.82,
        },
        hourly: {
          time: ['2026-12-31T20:00', '2027-01-01T21:00', '2027-01-02T08:00'],
          us_aqi: [95, 130, 82],
          pm2_5: [30.1, 55.4, 24.1],
        },
      });
    }
    if (url.includes('open-meteo')) {
      return json({
        current: { time: '2027-01-01T21:00', relative_humidity_2m: 85, wind_speed_10m: 5, weather_code: 45, is_day: 0 },
        hourly: {
          time: ['2026-12-31T20:00', '2027-01-01T21:00', '2027-01-02T08:00'],
          temperature_2m: [-1.1, 0.2, 3.7],
          relative_humidity_2m: [99.0, 98.2, 92.1],
        },
        daily: { time: ['2027-01-01'], weather_code: [45], temperature_2m_max: [2], temperature_2m_min: [-1] },
      });
    }
    if (url.includes('nominatim')) return json({ address: { city: 'Târgu Jiu' } });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    invalidateWeatherCache();
    const seed = createLiveSeedState();
    seed.weather.coords = '45.03,23.27';
    assert.equal(await refreshWeather('45.03,23.27'), true);
    const withAq = applyWeatherCache(seed);
    assert.deepEqual(withAq.weather.airQuality, {
      usAqi: 130,
      europeanAqi: 63,
      pm25: 55.4,
      pm10: 57.8,
      no2: 16.8,
      updatedAt: '2027-01-01T21:00',
    });
    assert.equal(withAq.weather.hourly24?.[0].dayTag, 'Ieri');
    assert.equal(withAq.weather.hourly24?.[0].isFuture, false);
    assert.equal(withAq.weather.hourly24?.[1].dayTag, 'Azi');
    assert.equal(withAq.weather.hourly24?.[1].isNow, true);
    assert.equal(withAq.weather.hourly24?.[1].hum, 98);
    assert.equal(withAq.weather.hourly24?.[2].dayTag, 'Mâine');
    assert.equal(withAq.weather.hourly24?.[2].isFuture, true);
    assert.equal(withAq.weather.hourly24?.[2].hum, 92);
    assert.equal(withAq.weather.hourly24?.[2].aqi, 82);

    invalidateWeatherCache();
    aqFail = true;
    assert.equal(await refreshWeather('45.03,23.27'), true);
    const withoutAq = applyWeatherCache(seed);
    assert.equal(withoutAq.weather.airQuality, undefined);
  } finally {
    globalThis.fetch = realFetch;
    invalidateWeatherCache();
  }
});

test('parseHist24Points, syncLatestHistory24Point, and parseHist5dPoints preserve zone humidity', () => {
  const nowSec = 1798840000;
  const h24 = parseHist24Points(
    {
      stepSec: 300,
      currentSlot: 1,
      points: [
        [0, 22.0, 23.0, 22.5, 0.5, 0x81, 21.8, 0, 0, 0, 0],
        [1, 22.2, 23.2, 22.6, 0.3, 0x81, 21.9, 0, 0, 0, 0],
      ],
      humidities: [
        [62, 60, 58, 66, 0, 0, 0, 0],
        [64, 62, 60, 68, 0, 0, 0, 0],
      ],
    },
    [{ id: 1, targetTemp: 22.5 }, { id: 2, targetTemp: 22.5 }],
    nowSec,
  );
  assert.equal(h24[1][0].humidity, 63);
  assert.equal(h24[2][0].humidity, 61);
  assert.equal(h24[4][0].humidity, 67);

  const unchanged = syncLatestHistory24Point(h24[1], { temp: h24[1][0].temp, target: 22.5, outdoor: h24[1][0].outdoor, humidity: 63 });
  assert.equal(unchanged, h24[1]);
  const updated = syncLatestHistory24Point(h24[1], { humidity: 69 });
  assert.equal(updated[0].humidity, 69);

  const h5d = parseHist5dPoints(
    {
      stepSec: 1800,
      currentSlot: 0,
      points: [[0, 22.1, 23.0, 22.5, 0.4, 0x81, 21.8, 0, 0, 0, 0, 0.5]],
      humidities: [[65, 61, 59, 70, 0, 0, 0, 0]],
    },
    nowSec,
  );
  assert.deepEqual(h5d[0].zoneHumidities, { 1: 65, 2: 61, 3: 59, 4: 70 });

  // Regression: 240-slot 5d buffer with sparse early 0% rows must keep recent RH% aligned at the right edge (latest buckets), never shifted to index 0
  const pts240 = Array.from({ length: 240 }, (_, i) => [i, 22.0, 22.5, 22.3, 2.0, 0x80, 21.9, 0, 0, 0, 0, 0.2]);
  const hums240 = Array.from({ length: 240 }, (_, i) => (i >= 220 ? [52, 51, 53, 54, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0, 0, 0]));
  const sparse5d = parseHist5dPoints({ stepSec: 1800, currentSlot: 239, points: pts240, humidities: hums240 }, nowSec);
  assert.equal(sparse5d[0].zoneHumidities, undefined);
  assert.deepEqual(sparse5d[sparse5d.length - 1].zoneHumidities, { 1: 52, 2: 51, 3: 53, 4: 54 });
});

test('decodeZoneMask and mapRawDtcItem extract zoneIds and primary zoneId from firmware bitmask', () => {
  assert.deepEqual(decodeZoneMask(1), [1]);
  assert.deepEqual(decodeZoneMask(5), [1, 3]);
  assert.deepEqual(decodeZoneMask(0), []);
  assert.deepEqual(decodeZoneMask(undefined), []);

  const dtc = mapRawDtcItem(
    { code: 'DTC-202', severity: 'ERROR', message: 'Zone heating without effect', zoneMask: 5, count: 2 },
    '15:08',
  );
  assert.deepEqual(dtc.zoneIds, [1, 3]);
  assert.equal(dtc.zoneId, 1);
  assert.equal(dtc.severity, 'danger');
  assert.equal(dtc.at, '15:08');
  assert.equal(dtc.count, 2);
});

test('parseHist24Points marks current incomplete hour honestly instead of fake 100% / 60m/h', () => {
  // 2025-12-25T10:08:00Z -> 2 slots in the 10:00 hour bucket (10:03 and 10:08)
  const nowSec = 1766656800 + 8 * 60;
  const rawZones = [{ id: 1, targetTemp: 22.5 }];
  // 12 completed slots in 09:00 hour (all ON -> 100%) + 2 slots in 10:00 hour (both ON -> 10m out of 60m!)
  const points: unknown[][] = [];
  for (let i = 0; i < 14; i++) {
    points.push([i, 22.1, 0, 0, 5.7, 0x80 | 0x01 | 0x04]);
  }
  const hist = parseHist24Points({ points, stepSec: 300, currentSlot: 13 }, rawZones, nowSec);
  const z1 = hist[1];
  assert.ok(z1.length >= 2);
  const last = z1[z1.length - 1];
  const prev = z1[z1.length - 2];
  assert.equal(prev.isPartialHour, false);
  assert.equal(last.isPartialHour, true);
  assert.equal(last.boilerMinutesOn, 10);
  assert.equal(last.minutesOn, 10);
  assert.equal(last.elapsedMinutes, 10);
  assert.ok(Math.abs((last.boilerDuty ?? 0) - 2 / 12) < 1e-6);
  assert.ok(Math.abs(last.valve - 2 / 12) < 1e-6);
});

test('formatHardwareLogEntry preserves command source and defaults older entries to auto', () => {
  const base = {
    time: '261231120000',
    timeValid: true,
    type: 'away',
    subject: 0,
    zone: 0,
    reason: 'user',
    old: 0,
    new: 1,
    boiler: false,
    overrun: false,
    pending: 'none',
  };
  assert.equal(formatHardwareLogEntry({ ...base, source: 'cloud' }, []).source, 'cloud');
  assert.equal(formatHardwareLogEntry({ ...base, source: 'local' }, []).source, 'local');
  assert.equal(formatHardwareLogEntry({ ...base, source: 'console' }, []).source, 'console');
  assert.equal(formatHardwareLogEntry({ ...base, source: 'auto' }, []).source, 'auto');
  assert.equal(formatHardwareLogEntry({ ...base }, []).source, 'auto');
  assert.equal(formatHardwareLogEntry({ ...base, source: 'unexpected' }, []).source, 'auto');
});

test('resolveParamsFromSysCfg keeps paramsLoaded false until api/config/system succeeds (PB-145)', () => {
  const seed = createLiveSeedState();
  assert.equal(seed.paramsLoaded, false);

  // Failed initial config fetch keeps paramsLoaded false and preserves seed params
  const miss = resolveParamsFromSysCfg(seed.params, seed.paramsLoaded, null);
  assert.equal(miss.paramsLoaded, false);
  assert.deepEqual(miss.params, seed.params);

  // Successful config fetch maps fields and flips paramsLoaded true
  const hit = resolveParamsFromSysCfg(seed.params, miss.paramsLoaded, {
    actuatorDelaySec: 210,
    windowThreshold: 1.4,
    windowFloorPauseMin: 45,
    gasPrice: 3.75,
    gasBillingDay: 15,
    boilerLinkType: 1,
    pumpControlEnabled: true,
  });
  assert.equal(hit.paramsLoaded, true);
  assert.equal(hit.params.interlockDelay, 210);
  assert.equal(hit.params.windowThreshold, 1.4);
  assert.equal(hit.params.windowFloorPauseMin, 45);
  assert.equal(hit.params.gasPrice, 3.75);
  assert.equal(hit.params.gasBillingDay, 15);
  assert.equal(hit.params.boilerRelayWired, true);
  assert.equal(hit.params.pumpControlEnabled, true);

  // Subsequent light polls without sysCfgJson preserve paramsLoaded true and mapped values
  const light = resolveParamsFromSysCfg(hit.params, hit.paramsLoaded, null);
  assert.equal(light.paramsLoaded, true);
  assert.equal(light.params.windowThreshold, 1.4);
});

test('syncLatestHistory24Point patches only trailing current-hour point and preserves referential equality (PB-155)', () => {
  const base = [
    { hourLabel: '23:00', temp: 22.2, target: 22.5, outdoor: 0.5, valve: 1, isPartialHour: false, elapsedMinutes: 60 },
    { hourLabel: '00:00', temp: 22.3, target: 22.5, outdoor: 0.7, valve: 0.25, isPartialHour: true, elapsedMinutes: 15 },
  ];

  // Partial hour live sync updates only the last point; penultimate point untouched
  const synced = syncLatestHistory24Point(base, { temp: 22.24, target: 23.04, outdoor: 0.94, nowHourLabel: '00:00' });
  assert.notEqual(synced, base);
  assert.deepEqual(synced[0], base[0]);
  assert.equal(synced[1].temp, 22.2);
  assert.equal(synced[1].target, 23.0);
  assert.equal(synced[1].outdoor, 0.9);
  assert.equal(synced[1].valve, 0.25);

  // Referential stability when rounded values already match
  const sameRef = syncLatestHistory24Point(synced, { temp: 22.21, target: 23.02, outdoor: 0.88, nowHourLabel: '00:00' });
  assert.equal(sameRef, synced);

  // Missing / offline sensor (temp undefined) preserves last temp while still updating valid target/outdoor
  const offlineSensor = syncLatestHistory24Point(base, { temp: undefined, target: 22.5, outdoor: 0.8, nowHourLabel: '00:00' });
  assert.equal(offlineSensor[1].temp, 22.3);
  assert.equal(offlineSensor[1].outdoor, 0.8);

  // Completed current hour matching nowHourLabel still syncs
  const completedCurrent = [
    { hourLabel: '23:00', temp: 22.2, target: 22.5, outdoor: 0.5, valve: 1, isPartialHour: false },
    { hourLabel: '00:00', temp: 22.3, target: 22.5, outdoor: 0.7, valve: 1, isPartialHour: false },
  ];
  const syncedCompleted = syncLatestHistory24Point(completedCurrent, { temp: 22.1, outdoor: 0.6, nowHourLabel: '00:00' });
  assert.equal(syncedCompleted[1].temp, 22.1);
  assert.equal(syncedCompleted[1].outdoor, 0.6);

  // Stale historical hour (neither partial nor matching nowHourLabel) stays untouched
  const stale = syncLatestHistory24Point(completedCurrent, { temp: 21.0, outdoor: -1.0, nowHourLabel: '01:00' });
  assert.equal(stale, completedCurrent);

  // Empty array returns itself
  const empty: typeof base = [];
  assert.equal(syncLatestHistory24Point(empty, { temp: 22.0, nowHourLabel: '00:00' }), empty);
});

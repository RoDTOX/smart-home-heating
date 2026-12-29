import assert from 'node:assert/strict';
import test from 'node:test';
import { getDtcGuide } from './dtcGuides';
import { createInitialSystemState } from './heatingEngine';

test('getDtcGuide resolves zone badge from zoneIds/zoneMask and uses calm warn tone for DTC-202', () => {
  const s = createInitialSystemState();
  const guide = getDtcGuide(
    {
      code: 'DTC-202',
      name: 'Zonă fără efect termic',
      severity: 'danger',
      active: true,
      zoneId: 1,
      zoneIds: [1],
      at: '15:00',
      message: 'Zone heating without effect',
      count: 1,
    },
    s.zones,
  );
  assert.equal(guide.tone, 'warn');
  assert.deepEqual(guide.zoneIds, [1]);
  assert.equal(guide.zoneBadges[0], `Z1 · ${s.zones[0].name}`);
  assert.match(guide.summary, /20%/);
  assert.ok(guide.checks.length >= 2);
});

test('getDtcGuide marks DTC-101/DTC-204 as critical and DTC-105/DTC-401 as warn', () => {
  const s = createInitialSystemState();
  const d101 = getDtcGuide(
    { code: 'DTC-101', name: '', severity: 'danger', active: true, zoneIds: [2], at: '12:00', message: '', count: 1 },
    s.zones,
  );
  const d204 = getDtcGuide(
    { code: 'DTC-204', name: '', severity: 'danger', active: true, zoneIds: [1, 3], at: '12:00', message: '', count: 1 },
    s.zones,
  );
  const d105 = getDtcGuide(
    { code: 'DTC-105', name: '', severity: 'warn', active: true, at: '12:00', message: '', freezeFrame: `Z3 (${s.zones[2].name}) -84 dBm`, count: 1 },
    s.zones,
  );
  const d401 = getDtcGuide(
    { code: 'DTC-401', name: '', severity: 'warn', active: true, at: '12:00', message: '', count: 1 },
    s.zones,
  );
  assert.equal(d101.tone, 'critical');
  assert.equal(d204.tone, 'critical');
  assert.equal(d204.zoneBadges.length, 2);
  assert.equal(d105.tone, 'warn');
  assert.deepEqual(d105.zoneIds, [3]);
  assert.equal(d401.tone, 'warn');
});

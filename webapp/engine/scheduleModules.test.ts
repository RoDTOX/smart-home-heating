import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildConfigExport as barrelBuildConfigExport,
  cloneMoments as barrelCloneMoments,
  computeTpiDuty as barrelComputeTpiDuty,
  createInitialSystemState,
  resolveScheduleTargetForZone as barrelResolveScheduleTargetForZone,
  validateNumericParam as barrelValidateNumericParam,
} from './heatingEngine';
import { validateNumericParam } from './paramsSpec';
import { computeTpiDuty } from './tpiMath';
import { cloneMoments, epochToLocalDatetimeValue, resolveScheduleTargetForZone } from './scheduleLogic';
import { buildConfigExport } from './configTransfer';
import type { DayOfWeek, ScheduleMoment } from './types';

test('heatingEngine barrel re-exports match split submodule functions identically', () => {
  assert.equal(barrelValidateNumericParam, validateNumericParam);
  assert.equal(barrelComputeTpiDuty, computeTpiDuty);
  assert.equal(barrelCloneMoments, cloneMoments);
  assert.equal(barrelResolveScheduleTargetForZone, resolveScheduleTargetForZone);
  assert.equal(barrelBuildConfigExport, buildConfigExport);
});

test('legacy daily schedule mode still resolves targets and migrates cleanly via cloneMoments', () => {
  const base = createInitialSystemState();
  const dailyMoments: ScheduleMoment[] = [
    { id: 'P1', name: 'Trezire', time: '06:00', temps: { 1: 21.5, 2: 20.0 } },
    { id: 'P2', name: 'Munca', time: '09:00', temps: { 1: 19.5, 2: 18.5 } },
    { id: 'P3', name: 'Seară', time: '18:00', temps: { 1: 22.5, 2: 21.0 } },
    { id: 'P4', name: 'Noapte', time: '22:30', temps: { 1: 20.0, 2: 19.0 } },
  ];
  const legacySched = {
    ...base.schedule,
    away: false,
    mode: 'daily' as const,
    dailyMoments,
  };

  // Resolve target mid-evening (19:15 local)
  const evening = new Date(2026, 11, 30, 19, 15, 0);
  assert.equal(resolveScheduleTargetForZone(legacySched, 1, evening), 22.5);
  assert.equal(resolveScheduleTargetForZone(legacySched, 2, evening), 21.0);

  // Migrate daily -> 5+2 without aliasing mutations
  const weekday = cloneMoments(dailyMoments);
  const weekend = cloneMoments(dailyMoments);
  weekday[2].temps[1] = 23.0;
  assert.equal(weekend[2].temps[1], 22.5);
  assert.equal(dailyMoments[2].temps[1], 22.5);

  // Migrate daily -> 7days
  const daysMoments = {} as Record<DayOfWeek, typeof dailyMoments>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = cloneMoments(dailyMoments);
  }
  const migrated7 = { ...legacySched, mode: '7days' as const, daysMoments };
  assert.equal(resolveScheduleTargetForZone(migrated7, 1, evening), 22.5);
});

test('epochToLocalDatetimeValue formats local datetime-local values and rejects invalid/zero epochs', () => {
  assert.equal(epochToLocalDatetimeValue(0), '');
  assert.equal(epochToLocalDatetimeValue(-10), '');
  assert.equal(epochToLocalDatetimeValue(Number.NaN), '');

  const local = new Date(2027, 0, 5, 18, 30, 0);
  const epochSec = Math.floor(local.getTime() / 1000);
  assert.equal(epochToLocalDatetimeValue(epochSec), '2027-01-05T18:30');
  assert.equal(new Date(epochToLocalDatetimeValue(epochSec)).getTime(), local.getTime());
});

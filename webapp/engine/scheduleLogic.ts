import { clamp, round1, TARGET_MAX_C, TARGET_MIN_C } from './paramsSpec';
import type { DayOfWeek, ScheduleMoment, ScheduleSlot, ScheduleState } from './types';

export function buildTempMap(zoneIds: number[], value: number): Record<number, number> {
  const map: Record<number, number> = {};
  for (const id of zoneIds) map[id] = value;
  return map;
}

export function createDefaultMoments(zoneIds: number[], isWeekend: boolean): ScheduleMoment[] {
  return [
    {
      id: 'P1',
      name: 'Trezire',
      time: isWeekend ? '08:00' : '06:30',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P2',
      name: 'Munca',
      time: isWeekend ? '12:00' : '09:00',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P3',
      name: 'Seară',
      time: '18:00',
      temps: buildTempMap(zoneIds, 23.0),
    },
    {
      id: 'P4',
      name: 'Noapte',
      time: isWeekend ? '23:00' : '22:30',
      temps: buildTempMap(zoneIds, 21.5),
    },
  ];
}

export function cloneMoments(moments: ScheduleMoment[]): ScheduleMoment[] {
  return moments.map((m) => ({
    ...m,
    temps: { ...m.temps },
  }));
}

export function getDayOfWeekMon0(now: Date = new Date()): DayOfWeek {
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  return ((jsDay + 6) % 7) as DayOfWeek;
}

function parseTimeToMinutes(timeStr: string): number {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return clamp(h, 0, 23) * 60 + clamp(m, 0, 59);
}

export function getActiveMomentId(
  moments: ScheduleMoment[],
  now: Date = new Date(),
): ScheduleMoment['id'] {
  if (moments.length === 0) return 'P1';
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const sorted = [...moments].sort(
    (a, b) => parseTimeToMinutes(a.time) - parseTimeToMinutes(b.time),
  );
  let active = sorted[sorted.length - 1];
  for (const m of sorted) {
    if (parseTimeToMinutes(m.time) <= nowMin) {
      active = m;
    }
  }
  return active.id;
}

export function getActiveMomentsForSchedule(
  schedule: ScheduleState,
  now: Date = new Date(),
): ScheduleMoment[] {
  const dow = getDayOfWeekMon0(now);
  if (schedule.mode === 'daily') return schedule.dailyMoments;
  if (schedule.mode === '7days') return schedule.daysMoments[dow] ?? schedule.dailyMoments;
  const isWeekend = dow >= 5;
  return isWeekend ? schedule.weekendMoments : schedule.weekdayMoments;
}

export function resolveScheduleTargetForZone(
  schedule: ScheduleState,
  zoneId: number,
  now: Date = new Date(),
): number {
  if (schedule.away) {
    const awayT = schedule.awayTemps[zoneId];
    if (typeof awayT === 'number') return round1(clamp(awayT, TARGET_MIN_C, TARGET_MAX_C));
    const lvl = schedule.levels.find((l) => l.zoneId === zoneId);
    return lvl ? lvl.away : 16.0;
  }
  if (schedule.mode === 'constant') {
    const c = schedule.constantTemps[zoneId];
    return typeof c === 'number' ? round1(clamp(c, TARGET_MIN_C, TARGET_MAX_C)) : 23.0;
  }
  const moments = getActiveMomentsForSchedule(schedule, now);
  const activeId = getActiveMomentId(moments, now);
  const activeMoment = moments.find((m) => m.id === activeId) ?? moments[0];
  const t = activeMoment?.temps[zoneId];
  return typeof t === 'number' ? round1(clamp(t, TARGET_MIN_C, TARGET_MAX_C)) : 23.0;
}

export function syncScheduleAddZone(schedule: ScheduleState, zoneId: number): ScheduleState {
  const addToMoments = (list: ScheduleMoment[]) =>
    list.map((m) => ({
      ...m,
      temps: { ...m.temps, [zoneId]: m.id === 'P4' ? 21.5 : 22.5 },
    }));
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = addToMoments(schedule.daysMoments[d as DayOfWeek] ?? []);
  }
  return {
    ...schedule,
    levels: [...schedule.levels, { zoneId, day: 22.5, night: 21.5, away: 16.0 }],
    weekdayMoments: addToMoments(schedule.weekdayMoments),
    weekendMoments: addToMoments(schedule.weekendMoments),
    dailyMoments: addToMoments(schedule.dailyMoments),
    daysMoments,
    constantTemps: { ...schedule.constantTemps, [zoneId]: 22.5 },
    awayTemps: { ...schedule.awayTemps, [zoneId]: 16.0 },
  };
}

export function syncScheduleRemoveZone(schedule: ScheduleState, zoneId: number): ScheduleState {
  const stripFromMoments = (list: ScheduleMoment[]) =>
    list.map((m) => {
      const temps = { ...m.temps };
      delete temps[zoneId];
      return { ...m, temps };
    });
  const daysMoments = {} as Record<DayOfWeek, ScheduleMoment[]>;
  for (let d = 0; d < 7; d++) {
    daysMoments[d as DayOfWeek] = stripFromMoments(schedule.daysMoments[d as DayOfWeek] ?? []);
  }
  const constantTemps = { ...schedule.constantTemps };
  delete constantTemps[zoneId];
  const awayTemps = { ...schedule.awayTemps };
  delete awayTemps[zoneId];
  return {
    ...schedule,
    levels: schedule.levels.filter((l) => l.zoneId !== zoneId),
    weekdayMoments: stripFromMoments(schedule.weekdayMoments),
    weekendMoments: stripFromMoments(schedule.weekendMoments),
    dailyMoments: stripFromMoments(schedule.dailyMoments),
    daysMoments,
    constantTemps,
    awayTemps,
  };
}

export function serializeScheduleSlots(slots: ScheduleSlot[]): string {
  return [...slots]
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((s) => `${s.time}=${s.level}`)
    .join(',');
}

/** Converts a Unix epoch (seconds) into a local `YYYY-MM-DDTHH:mm` value for `<input type="datetime-local">`. */
export function epochToLocalDatetimeValue(epochSec: number): string {
  if (!Number.isFinite(epochSec) || epochSec <= 0) return '';
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

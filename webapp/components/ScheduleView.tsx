import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  Flame,
  Plane,
  RotateCcw,
  Thermometer,
  Wind,
} from 'lucide-react';
import {
  clamp,
  cloneMoments,
  computePreHeatLeadMinutes,
  DAYS_OF_WEEK_RO,
  getActiveMomentId,
  getDayOfWeekMon0,
  round1,
  SCHEDULE_MODE_LABELS,
  TARGET_MAX_C,
  TARGET_MIN_C,
  ZONE_CHART_COLORS,
} from '../engine/heatingEngine';
import type {
  DayOfWeek,
  HeatingSystemState,
  ScheduleMode,
  ScheduleMoment,
  ScheduleState,
  ZoneState,
} from '../engine/types';

interface ScheduleViewProps {
  state: HeatingSystemState;
  onToggleFlag: (flag: 'enabled' | 'preheat' | 'windowGuard' | 'away') => void;
  onUpdateSchedule: (nextSchedule: ScheduleState, toastMsg?: string) => void;
  onFactoryReset: () => void;
}

const MODE_OPTIONS: Array<{ id: ScheduleMode; label: string; desc: string }> = [
  {
    id: '5+2',
    label: '5 + 2 Zile (L–V / S–D)',
    desc: 'Program diferențiat: 4 momente zilnice pentru Luni–Vineri și 4 momente pentru Weekend.',
  },
  {
    id: 'daily',
    label: 'Zilnic unificat (L–D)',
    desc: 'Același program cu 4 momente zilnice aplicat în toate cele 7 zile ale săptămânii.',
  },
  {
    id: '7days',
    label: '7 Zile individuale',
    desc: 'Program pe 7 zile: câte 4 momente configurabile independent pentru fiecare zi a săptămânii.',
  },
  {
    id: 'constant',
    label: 'Constant 24/7',
    desc: 'Temperatură constantă: o singură valoare țintă 24/7 menținută continuu pentru fiecare cameră.',
  },
];

interface TempInputProps {
  value: number;
  ariaLabel: string;
  onChange: (nextVal: number) => void;
}

const TempInput: React.FC<TempInputProps> = ({ value, ariaLabel, onChange }) => {
  const [draft, setDraft] = useState(value.toFixed(1));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value.toFixed(1));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setDraft(value.toFixed(1));
      return;
    }
    const clamped = round1(clamp(parsed, TARGET_MIN_C, TARGET_MAX_C));
    onChange(clamped);
    setDraft(clamped.toFixed(1));
  };

  return (
    <input
      type="number"
      step="0.1"
      min={TARGET_MIN_C}
      max={TARGET_MAX_C}
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = Number(nextRaw.replace(',', '.'));
        if (Number.isFinite(parsed) && parsed >= TARGET_MIN_C && parsed <= TARGET_MAX_C) {
          onChange(round1(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      className="font-mono-tabular w-[72px] rounded-xl border px-2.5 py-1.5 text-center text-xs font-bold focus:outline-none"
      style={{
        background: 'var(--elev)',
        borderColor: focused ? 'var(--heat)' : 'var(--border)',
        color: 'var(--fg)',
      }}
    />
  );
};

interface Time24InputProps {
  value: string;
  ariaLabel: string;
  onChange: (nextTime: string) => void;
}

const Time24Input: React.FC<Time24InputProps> = ({ value, ariaLabel, onChange }) => {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  const commit = (raw: string) => {
    const clean = raw.trim().replace('.', ':');
    const match = clean.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!match) {
      setDraft(value);
      return;
    }
    const h = clamp(Number(match[1]), 0, 23);
    const m = clamp(Number(match[2]), 0, 59);
    const formatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    onChange(formatted);
    setDraft(formatted);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      maxLength={5}
      placeholder="HH:MM"
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(nextRaw)) {
          onChange(nextRaw);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      className="font-mono-tabular w-[76px] rounded-xl border px-2.5 py-1.5 text-center text-xs font-bold focus:outline-none"
      style={{
        background: 'var(--elev)',
        borderColor: focused ? 'var(--heat)' : 'var(--border)',
        color: 'var(--fg)',
      }}
    />
  );
};

interface MomentsTableProps {
  title?: string;
  moments: ScheduleMoment[];
  zones: ZoneState[];
  activeMomentId: ScheduleMoment['id'] | null;
  onChangeMoment: (momentIndex: number, updater: (m: ScheduleMoment) => ScheduleMoment) => void;
}

const MomentsTable: React.FC<MomentsTableProps> = ({
  title,
  moments,
  zones,
  activeMomentId,
  onChangeMoment,
}) => {
  return (
    <div className="space-y-2">
      {title && <h3 className="text-xs font-bold tracking-tight">{title}</h3>}
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--border)' }}>
        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
          <thead>
            <tr
              className="border-b text-[10px] uppercase tracking-wider"
              style={{
                borderColor: 'var(--border)',
                color: 'var(--muted)',
                background: 'var(--elev)',
              }}
            >
              <th className="py-2.5 pr-3 pl-3 font-semibold">Moment</th>
              <th className="px-3 py-2.5 text-center font-semibold">Oră (24h)</th>
              {zones.map((z, idx) => (
                <th key={z.id} className="px-2.5 py-2.5 text-center font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <i
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                    />
                    <span className="max-w-[92px] truncate">{z.shortName}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {moments.map((m, idx) => {
              const isActive = activeMomentId === m.id;
              return (
                <tr key={m.id} style={{ borderColor: 'var(--border)' }}>
                  <td className="py-2.5 pr-3 pl-3">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                        style={
                          isActive
                            ? {
                                background: 'var(--ok)',
                                boxShadow: '0 0 8px var(--ok)',
                              }
                            : {
                                border: '1.5px solid var(--muted)',
                                opacity: 0.45,
                              }
                        }
                        title={isActive ? 'Perioadă activă acum' : undefined}
                      />
                      <span className="font-mono-tabular text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        {m.id}:
                      </span>
                      <input
                        type="text"
                        value={m.name}
                        aria-label={`Denumire moment ${m.id}`}
                        onChange={(e) =>
                          onChangeMoment(idx, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="w-28 rounded-xl border px-2.5 py-1.5 text-xs font-semibold sm:w-32"
                        style={{
                          background: 'var(--elev)',
                          borderColor: 'var(--border)',
                          color: 'var(--fg)',
                        }}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <Time24Input
                      value={m.time}
                      ariaLabel={`Oră pentru ${m.id} ${m.name}`}
                      onChange={(nextTime) =>
                        onChangeMoment(idx, (prev) => ({ ...prev, time: nextTime }))
                      }
                    />
                  </td>
                  {zones.map((z) => {
                    const temp = m.temps[z.id] ?? 23.0;
                    return (
                      <td key={z.id} className="px-2.5 py-2.5 text-center">
                        <TempInput
                          value={temp}
                          ariaLabel={`Temperatură ${m.name} pentru ${z.name}`}
                          onChange={(nextVal) =>
                            onChangeMoment(idx, (prev) => ({
                              ...prev,
                              temps: { ...prev.temps, [z.id]: nextVal },
                            }))
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  state,
  onToggleFlag,
  onUpdateSchedule,
  onFactoryReset,
}) => {
  const { schedule, zones, weather, params } = state;
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>(() => getDayOfWeekMon0());
  const preHeatLead = computePreHeatLeadMinutes(weather.temp, weather.valid);
  const todayDow = getDayOfWeekMon0();
  const isTodayWeekend = todayDow >= 5;

  const activeModeObj = MODE_OPTIONS.find((m) => m.id === schedule.mode) ?? MODE_OPTIONS[0];
  const activeWeekdayId =
    schedule.enabled && !schedule.away && !isTodayWeekend
      ? getActiveMomentId(schedule.weekdayMoments)
      : null;
  const activeWeekendId =
    schedule.enabled && !schedule.away && isTodayWeekend
      ? getActiveMomentId(schedule.weekendMoments)
      : null;
  const activeDailyId =
    schedule.enabled && !schedule.away ? getActiveMomentId(schedule.dailyMoments) : null;
  const active7DayId =
    schedule.enabled && !schedule.away && selectedDay === todayDow
      ? getActiveMomentId(schedule.daysMoments[selectedDay] ?? [])
      : null;

  const handleModeChange = (mode: ScheduleMode) => {
    onUpdateSchedule({ ...schedule, mode }, `Mod programare: ${SCHEDULE_MODE_LABELS[mode]}.`);
  };

  const handleUpdateWeekdayMoment = (
    idx: number,
    updater: (m: ScheduleMoment) => ScheduleMoment,
  ) => {
    const weekdayMoments = schedule.weekdayMoments.map((m, i) => (i === idx ? updater(m) : m));
    onUpdateSchedule({ ...schedule, weekdayMoments });
  };

  const handleUpdateWeekendMoment = (
    idx: number,
    updater: (m: ScheduleMoment) => ScheduleMoment,
  ) => {
    const weekendMoments = schedule.weekendMoments.map((m, i) => (i === idx ? updater(m) : m));
    onUpdateSchedule({ ...schedule, weekendMoments });
  };

  const handleUpdateDailyMoment = (
    idx: number,
    updater: (m: ScheduleMoment) => ScheduleMoment,
  ) => {
    const dailyMoments = schedule.dailyMoments.map((m, i) => (i === idx ? updater(m) : m));
    onUpdateSchedule({ ...schedule, dailyMoments });
  };

  const handleUpdateDayMoment = (
    day: DayOfWeek,
    idx: number,
    updater: (m: ScheduleMoment) => ScheduleMoment,
  ) => {
    const list = schedule.daysMoments[day] ?? [];
    const nextList = list.map((m, i) => (i === idx ? updater(m) : m));
    onUpdateSchedule({
      ...schedule,
      daysMoments: { ...schedule.daysMoments, [day]: nextList },
    });
  };

  const handleCopyWeekdayToWeekend = () => {
    onUpdateSchedule(
      { ...schedule, weekendMoments: cloneMoments(schedule.weekdayMoments) },
      'Programul Luni–Vineri a fost copiat în Weekend.',
    );
  };

  const handleCopyWeekendToWeekday = () => {
    onUpdateSchedule(
      { ...schedule, weekdayMoments: cloneMoments(schedule.weekendMoments) },
      'Programul de Weekend a fost copiat în Luni–Vineri.',
    );
  };

  const handleCopySelectedDay = (target: 'all' | 'weekdays' | 'weekend') => {
    const source = schedule.daysMoments[selectedDay] ?? schedule.dailyMoments;
    const nextDays = { ...schedule.daysMoments };
    const indices: DayOfWeek[] =
      target === 'all'
        ? [0, 1, 2, 3, 4, 5, 6]
        : target === 'weekdays'
          ? [0, 1, 2, 3, 4]
          : [5, 6];
    for (const d of indices) {
      nextDays[d] = cloneMoments(source);
    }
    const label =
      target === 'all'
        ? 'toate zilele'
        : target === 'weekdays'
          ? 'Luni–Vineri'
          : 'Weekend';
    onUpdateSchedule(
      { ...schedule, daysMoments: nextDays },
      `Programul de ${DAYS_OF_WEEK_RO[selectedDay]} a fost copiat la ${label}.`,
    );
  };

  const handleConstantTempChange = (zoneId: number, nextVal: number) => {
    onUpdateSchedule({
      ...schedule,
      constantTemps: { ...schedule.constantTemps, [zoneId]: nextVal },
    });
  };

  const handleAwayTempChange = (zoneId: number, nextVal: number) => {
    const levels = schedule.levels.map((l) =>
      l.zoneId === zoneId ? { ...l, away: nextVal } : l,
    );
    onUpdateSchedule({
      ...schedule,
      levels,
      awayTemps: { ...schedule.awayTemps, [zoneId]: nextVal },
    });
  };

  return (
    <div className="space-y-4">
      {/* Section 1.1: Mode & Daily Schedules (Honeywell-style) */}
      <section className="sh-card p-5" aria-label="Confort și Programare">
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b pb-3.5"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border"
              style={{ background: 'var(--elev)', borderColor: 'var(--heat)', color: 'var(--heat)' }}
            >
              <CalendarClock className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-extrabold tracking-tight sm:text-lg">
                1. Confort &amp; Programare
              </h1>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                Precizie 0.1°C pe toate cele {zones.length} zone configurate · Pre-încălzire meteo:{' '}
                <strong className="font-mono-tabular">{preHeatLead} min</strong> (FR-48)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className="font-mono-tabular inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold"
              style={{
                background: 'var(--elev)',
                color: schedule.enabled ? 'var(--ok)' : 'var(--muted)',
              }}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: schedule.enabled ? 'var(--ok)' : 'var(--muted)' }}
              />
              {schedule.enabled
                ? `Activ (${SCHEDULE_MODE_LABELS[schedule.mode]})`
                : 'Program dezactivat'}
            </span>
            <button
              type="button"
              onClick={onFactoryReset}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Resetare fabrică</span>
            </button>
          </div>
        </div>

        {/* 1.1 Header & switches */}
        <div className="mt-4">
          <div
            className="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: 'var(--muted)' }}
          >
            1.1 Mod programare &amp; programe zilnice
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              role="checkbox"
              aria-checked={schedule.enabled}
              onClick={() => onToggleFlag('enabled')}
              className="inline-flex items-center gap-2.5 text-sm font-bold"
            >
              <span
                className="flex h-5 w-5 items-center justify-center rounded-md border transition-colors"
                style={
                  schedule.enabled
                    ? { background: 'var(--heat)', borderColor: 'var(--heat)', color: '#16171b' }
                    : { background: 'var(--elev)', borderColor: 'var(--border)' }
                }
              >
                {schedule.enabled && <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden="true" />}
              </span>
              <span>Program activ</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={schedule.preheat}
                onClick={() => onToggleFlag('preheat')}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold"
                style={{
                  background: 'var(--elev)',
                  borderColor: schedule.preheat ? 'var(--heat)' : 'var(--border)',
                }}
              >
                <Flame
                  className="h-3.5 w-3.5"
                  style={{ color: schedule.preheat ? 'var(--heat)' : 'var(--muted)' }}
                  aria-hidden="true"
                />
                <span>Pre-încălzire meteo</span>
                <span
                  className="font-mono-tabular text-[10px] font-bold"
                  style={{ color: schedule.preheat ? 'var(--heat)' : 'var(--muted)' }}
                >
                  {schedule.preheat ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={schedule.windowGuard}
                onClick={() => onToggleFlag('windowGuard')}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold"
                style={{
                  background: 'var(--elev)',
                  borderColor: schedule.windowGuard ? 'var(--heat)' : 'var(--border)',
                }}
              >
                <Wind
                  className="h-3.5 w-3.5"
                  style={{ color: schedule.windowGuard ? 'var(--heat)' : 'var(--muted)' }}
                  aria-hidden="true"
                />
                <span>Fereastră (-{params.windowThreshold.toFixed(1)}°)</span>
                <span
                  className="font-mono-tabular text-[10px] font-bold"
                  style={{ color: schedule.windowGuard ? 'var(--heat)' : 'var(--muted)' }}
                >
                  {schedule.windowGuard ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          </div>

          {/* Mode selector buttons */}
          <div className="mt-4">
            <div className="mb-2 text-xs font-bold">Tip program:</div>
            <div
              role="radiogroup"
              aria-label="Tip program temperatură"
              className="flex flex-wrap items-center gap-2"
            >
              {MODE_OPTIONS.map((opt) => {
                const active = schedule.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleModeChange(opt.id)}
                    className="min-h-[38px] rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors"
                    style={
                      active
                        ? {
                            background: 'var(--heat)',
                            borderColor: 'transparent',
                            color: '#16171b',
                          }
                        : {
                            background: 'var(--elev)',
                            borderColor: 'var(--border)',
                            color: 'var(--fg)',
                          }
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>
              {activeModeObj.desc}
            </p>
          </div>

          {/* MODE 1: 5 + 2 Zile */}
          {schedule.mode === '5+2' && (
            <div className="mt-4 space-y-5">
              <MomentsTable
                title="Momente Luni – Vineri:"
                moments={schedule.weekdayMoments}
                zones={zones}
                activeMomentId={activeWeekdayId}
                onChangeMoment={handleUpdateWeekdayMoment}
              />
              <MomentsTable
                title="Momente Weekend (Sâmbătă – Duminică):"
                moments={schedule.weekendMoments}
                zones={zones}
                activeMomentId={activeWeekendId}
                onChangeMoment={handleUpdateWeekendMoment}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyWeekdayToWeekend}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază L–V în Weekend</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyWeekendToWeekday}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază Weekend în L–V</span>
                </button>
              </div>
            </div>
          )}

          {/* MODE 2: Zilnic unificat (L-D) */}
          {schedule.mode === 'daily' && (
            <div className="mt-4">
              <MomentsTable
                title="Momente zilnice (Luni – Duminică):"
                moments={schedule.dailyMoments}
                zones={zones}
                activeMomentId={activeDailyId}
                onChangeMoment={handleUpdateDailyMoment}
              />
            </div>
          )}

          {/* MODE 3: 7 Zile individuale */}
          {schedule.mode === '7days' && (
            <div className="mt-4 space-y-4">
              <div
                role="tablist"
                aria-label="Selector zi săptămână"
                className="flex flex-wrap items-center gap-1.5"
              >
                {DAYS_OF_WEEK_RO.map((dayName, idx) => {
                  const d = idx as DayOfWeek;
                  const active = selectedDay === d;
                  return (
                    <button
                      key={dayName}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedDay(d)}
                      className="min-h-[34px] rounded-xl border px-3 py-1 text-xs font-bold transition-colors"
                      style={
                        active
                          ? {
                              background: 'var(--heat)',
                              borderColor: 'transparent',
                              color: '#16171b',
                            }
                          : {
                              background: 'var(--elev)',
                              borderColor: 'var(--border)',
                              color: 'var(--fg)',
                            }
                      }
                    >
                      {dayName}
                    </button>
                  );
                })}
              </div>

              <MomentsTable
                moments={schedule.daysMoments[selectedDay] ?? schedule.dailyMoments}
                zones={zones}
                activeMomentId={active7DayId}
                onChangeMoment={(idx, updater) => handleUpdateDayMoment(selectedDay, idx, updater)}
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopySelectedDay('all')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază {DAYS_OF_WEEK_RO[selectedDay]} la toate zilele</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopySelectedDay('weekdays')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <span>Copiază la L–V</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopySelectedDay('weekend')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <span>Copiază la Weekend</span>
                </button>
              </div>
            </div>
          )}

          {/* MODE 4: Constant 24/7 */}
          {schedule.mode === 'constant' && (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {zones.map((z, idx) => {
                const cTemp = schedule.constantTemps[z.id] ?? 23.0;
                return (
                  <div
                    key={z.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                        />
                        <span className="truncate text-xs font-bold">{z.name}</span>
                      </div>
                      <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                        Actual {z.currentTemp.toFixed(1)}°C · 24/7
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Scade temperatura constantă 24/7 pentru ${z.name}`}
                        onClick={() =>
                          handleConstantTempChange(
                            z.id,
                            round1(clamp(cTemp - 0.1, TARGET_MIN_C, TARGET_MAX_C)),
                          )
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
                        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                      >
                        −
                      </button>
                      <TempInput
                        value={cTemp}
                        ariaLabel={`Temperatură constantă 24/7 ${z.name}`}
                        onChange={(v) => handleConstantTempChange(z.id, v)}
                      />
                      <button
                        type="button"
                        aria-label={`Crește temperatura constantă 24/7 pentru ${z.name}`}
                        onClick={() =>
                          handleConstantTempChange(
                            z.id,
                            round1(clamp(cTemp + 0.1, TARGET_MIN_C, TARGET_MAX_C)),
                          )
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
                        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Section 1.2: Away Temperatures */}
      <section className="sh-card p-5" aria-label="Temperaturi mod Plecat">
        <div
          className="text-[11px] font-bold uppercase tracking-wider"
          style={{ color: 'var(--muted)' }}
        >
          1.2 Temperaturi mod Plecat (Away)
        </div>
        <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
          Temperaturi menținute când este activat butonul „Plecat” din antet.
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-3">
          {zones.map((z, idx) => {
            const awayVal = schedule.awayTemps[z.id] ?? 16.0;
            return (
              <div
                key={z.id}
                className="inline-flex items-center gap-2 rounded-2xl border px-3 py-2"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                />
                <span className="text-xs font-bold">{z.shortName}:</span>
                <TempInput
                  value={awayVal}
                  ariaLabel={`Temperatură Mod Plecat pentru ${z.name}`}
                  onChange={(v) => handleAwayTempChange(z.id, v)}
                />
                <span className="font-mono-tabular text-xs" style={{ color: 'var(--muted)' }}>
                  °C
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onToggleFlag('away')}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition-colors"
            style={
              schedule.away
                ? { background: 'var(--frost)', borderColor: 'transparent', color: '#16171b' }
                : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }
            }
          >
            <Plane className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Pornește / oprește modul Plecat</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted)' }}>
            <Thermometer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cât e activ, antetul arată butonul „Plecat · revino”.</span>
          </span>
        </div>
      </section>
    </div>
  );
};

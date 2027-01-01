import React, { useState } from 'react';
import {
  CalendarClock,
  Copy,
  Flame,
  Loader2,
  Plane,
  RotateCcw,
} from 'lucide-react';
import { AutoScrollText, HoldToConfirmButton } from './controls';
import {
  cloneMoments,
  computePreHeatLeadMinutes,
  DAYS_OF_WEEK_RO,
  getActiveMomentId,
  getDayOfWeekMon0,
  SCHEDULE_MODE_LABELS,
  ZONE_CHART_COLORS,
} from '../engine/heatingEngine';
import type {
  DayOfWeek,
  HeatingSystemState,
  ScheduleMode,
  ScheduleMoment,
  ScheduleState,
} from '../engine/types';
import { AwayTempsCard } from './schedule/AwayTempsCard';
import { MomentsTable } from './schedule/MomentsTable';
import { TempStepper } from './schedule/TempStepper';

interface ScheduleViewProps {
  state: HeatingSystemState;
  awayBusy?: boolean;
  readOnly?: boolean;
  onToggleFlag: (flag: 'enabled' | 'preheat' | 'windowGuard' | 'away') => void;
  onEditAway?: () => void;
  onUpdateSchedule: (nextSchedule: ScheduleState, toastMsg?: string) => void;
  onFactoryReset: () => void;
}

const MODE_OPTIONS: Array<{ id: ScheduleMode; label: string; desc: string }> = [
  {
    id: '5+2',
    label: 'L–V + Weekend',
    desc: 'Program separat pentru zile lucrătoare (L–V) și weekend (S–D).',
  },
  {
    id: '7days',
    label: '7 Zile',
    desc: 'Program personalizat individual pentru fiecare zi a săptămânii.',
  },
  {
    id: 'constant',
    label: 'Constant 24/7',
    desc: 'Temperatură fixă non-stop pe fiecare cameră, fără trepte orare.',
  },
];

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  state,
  awayBusy = false,
  readOnly = false,
  onToggleFlag,
  onEditAway,
  onUpdateSchedule,
  onFactoryReset,
}) => {
  const { schedule, weather } = state;
  const zones = state.zones.filter((z) => z.controlMode !== 'monitor');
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

  const handleMigrateDailyTo52 = () => {
    onUpdateSchedule(
      {
        ...schedule,
        mode: '5+2',
        weekdayMoments: cloneMoments(schedule.dailyMoments),
        weekendMoments: cloneMoments(schedule.dailyMoments),
      },
      'Programul Zilnic a fost mutat în L–V + Weekend.',
    );
  };

  const handleMigrateDailyTo7Days = () => {
    const nextDays = { ...schedule.daysMoments };
    const allDays: DayOfWeek[] = [0, 1, 2, 3, 4, 5, 6];
    for (const d of allDays) {
      nextDays[d] = cloneMoments(schedule.dailyMoments);
    }
    onUpdateSchedule(
      {
        ...schedule,
        mode: '7days',
        daysMoments: nextDays,
      },
      'Programul Zilnic a fost mutat în 7 Zile.',
    );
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

  const returnLabel =
    schedule.awayUntilEpoch && schedule.awayUntilEpoch > 0
      ? new Date(schedule.awayUntilEpoch * 1000).toLocaleString('ro-RO', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

  return (
    <div className="space-y-4">
      {readOnly && (
        <div
          role="status"
          data-testid="schedule-readonly-banner"
          className="rounded-2xl border px-3.5 py-2.5 text-xs font-semibold"
          style={{
            background: 'color-mix(in srgb, var(--danger) 12%, var(--surface))',
            borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--border))',
            color: 'var(--danger)',
          }}
        >
          Mod doar citire — modificările programului sunt dezactivate până la restabilirea legăturii.
        </div>
      )}

      {/* Program & Confort */}
      <section className="sh-card p-4 sm:p-5" aria-label="Program și Confort">
        <div className="border-b pb-3" style={{ borderColor: 'var(--border)' }}>
          <div className="flex flex-nowrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
                style={{ background: 'var(--elev)', borderColor: 'var(--heat)', color: 'var(--heat)' }}
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
              </span>
              <h1 className="min-w-0 flex-1 text-base font-semibold tracking-tight sm:text-lg">
                <AutoScrollText>Program &amp; Confort</AutoScrollText>
              </h1>
            </div>
          </div>
          <p className="mt-1.5 text-xs" style={{ color: 'var(--muted)' }}>
            {zones.length} {zones.length === 1 ? 'cameră' : 'camere'}
            {schedule.preheat && (
              <>
                {' · '}Pre-încălzire{' '}
                <strong className="font-mono-tabular">~{preHeatLead} min</strong>
              </>
            )}
          </p>
        </div>

        {schedule.away && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
            style={{
              background: 'color-mix(in srgb, var(--frost) 14%, var(--elev))',
              borderColor: 'color-mix(in srgb, var(--frost) 45%, var(--border))',
            }}
          >
            <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-semibold">
              <Plane className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--frost)' }} aria-hidden="true" />
              <span>
                Mod Plecat activ{returnLabel ? ` până pe ${returnLabel}` : ''}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {onEditAway && (
                <button
                  type="button"
                  disabled={awayBusy || readOnly}
                  onClick={onEditAway}
                  className="sh-spring-tap inline-flex min-h-[30px] shrink-0 items-center rounded-lg border px-2.5 py-1 text-[11px] font-bold disabled:opacity-60"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'color-mix(in srgb, var(--frost) 55%, var(--border))',
                    color: 'var(--frost)',
                  }}
                >
                  Editează
                </button>
              )}
              <button
                type="button"
                disabled={awayBusy || readOnly}
                onClick={() => onToggleFlag('away')}
                className="sh-spring-tap inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold disabled:opacity-60"
                style={{ background: 'var(--frost)', color: 'var(--frost-fg)' }}
              >
                {awayBusy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                <span>{awayBusy ? 'Se aplică...' : 'Dezactivează'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="mt-3">
          <button
            type="button"
            role="switch"
            aria-checked={schedule.preheat}
            disabled={readOnly}
            onClick={() => onToggleFlag('preheat')}
            className="sh-spring-tap mb-3 flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
            style={{
              background: 'var(--elev)',
              borderColor: schedule.preheat ? 'var(--heat)' : 'var(--border)',
            }}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Flame
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: schedule.preheat ? 'var(--heat)' : 'var(--muted)' }}
                aria-hidden="true"
              />
              <AutoScrollText>
                Pre-încălzire predictivă
                {schedule.mode === 'constant' ? ' · la revenirea din Mod Plecat' : ''}
              </AutoScrollText>
            </span>
            <span
              className="shrink-0 text-[11px] font-bold"
              style={{ color: schedule.preheat ? 'var(--heat)' : 'var(--muted)' }}
            >
              {schedule.preheat ? 'Pornit' : 'Oprit'}
            </span>
          </button>

          {/* 3-mode segmented control on one row */}
          <div>
            <div
              role="radiogroup"
              aria-label="Tip program temperatură"
              className="grid grid-cols-3 gap-1 rounded-xl border p-1"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              {MODE_OPTIONS.map((opt) => {
                const active = schedule.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={readOnly}
                    onClick={() => handleModeChange(opt.id)}
                    className="sh-spring-tap min-h-[36px] rounded-lg px-1.5 py-1.5 text-center text-[11px] font-bold leading-tight transition-colors disabled:cursor-not-allowed disabled:opacity-55 sm:text-xs"
                    style={
                      active
                        ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <AutoScrollText>{opt.label}</AutoScrollText>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>
              {schedule.mode === 'daily'
                ? 'Modul Zilnic a fost unificat cu L–V + Weekend și 7 Zile.'
                : activeModeObj.desc}
            </p>
          </div>

          {/* Backward-compatible migration banner if board still uses legacy 'daily' mode */}
          {schedule.mode === 'daily' && (
            <div className="mt-3 space-y-3">
              <div
                className="rounded-xl border p-3 text-xs"
                style={{
                  background: 'color-mix(in srgb, var(--tint) 8%, var(--elev))',
                  borderColor: 'color-mix(in srgb, var(--tint) 30%, var(--border))',
                }}
              >
                <p className="font-semibold" style={{ color: 'var(--fg)' }}>
                  Modul Zilnic a fost unificat — alege L–V + Weekend sau 7 Zile
                </p>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Valorile curente sunt păstrate mai jos până alegi modul nou.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={handleMigrateDailyTo52}
                    className="sh-spring-tap min-h-[34px] rounded-lg px-3 py-1.5 text-[11px] font-bold disabled:cursor-not-allowed disabled:opacity-55"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    Folosește în L–V + Weekend
                  </button>
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={handleMigrateDailyTo7Days}
                    className="sh-spring-tap min-h-[34px] rounded-lg border px-3 py-1.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  >
                    Folosește în 7 Zile
                  </button>
                </div>
              </div>
              <MomentsTable
                title="Momente zilnice curente (până la migrare):"
                moments={schedule.dailyMoments}
                zones={zones}
                activeMomentId={activeDailyId}
                disabled={readOnly}
                onChangeMoment={handleUpdateDailyMoment}
              />
            </div>
          )}

          {/* MODE 1: 5 + 2 Zile */}
          {schedule.mode === '5+2' && (
            <div className="mt-4 space-y-5">
              <MomentsTable
                title="Momente Luni – Vineri:"
                moments={schedule.weekdayMoments}
                zones={zones}
                activeMomentId={activeWeekdayId}
                disabled={readOnly}
                onChangeMoment={handleUpdateWeekdayMoment}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={handleCopyWeekdayToWeekend}
                  className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază L–V în Weekend</span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={handleCopyWeekendToWeekday}
                  className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază Weekend în L–V</span>
                </button>
              </div>
              <MomentsTable
                title="Momente Sâmbătă – Duminică:"
                moments={schedule.weekendMoments}
                zones={zones}
                activeMomentId={activeWeekendId}
                disabled={readOnly}
                onChangeMoment={handleUpdateWeekendMoment}
              />
            </div>
          )}

          {/* MODE 2: 7 Zile */}
          {schedule.mode === '7days' && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Alege ziua săptămânii">
                {([0, 1, 2, 3, 4, 5, 6] as DayOfWeek[]).map((d) => {
                  const active = selectedDay === d;
                  const isToday = d === todayDow;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedDay(d)}
                      className="sh-spring-tap min-h-[34px] rounded-xl border px-2.5 py-1 text-xs font-bold"
                      style={
                        active
                          ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                          : {
                              background: 'var(--elev)',
                              borderColor: isToday ? 'var(--ok)' : 'var(--border)',
                              color: 'var(--fg)',
                            }
                      }
                    >
                      {DAYS_OF_WEEK_RO[d].slice(0, 3)}
                      {isToday ? ' •' : ''}
                    </button>
                  );
                })}
              </div>
              <MomentsTable
                title={`Momente ${DAYS_OF_WEEK_RO[selectedDay]}:`}
                moments={schedule.daysMoments[selectedDay] ?? schedule.dailyMoments}
                zones={zones}
                activeMomentId={active7DayId}
                disabled={readOnly}
                onChangeMoment={(idx, updater) => handleUpdateDayMoment(selectedDay, idx, updater)}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleCopySelectedDay('all')}
                  className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiază în toate zilele</span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleCopySelectedDay('weekdays')}
                  className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <span>În L–V</span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleCopySelectedDay('weekend')}
                  className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <span>În Weekend</span>
                </button>
              </div>
            </div>
          )}

          {/* MODE 3: Constant 24/7 */}
          {schedule.mode === 'constant' && (
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {zones.map((z, idx) => {
                const cTemp = schedule.constantTemps[z.id] ?? 23.0;
                return (
                  <div
                    key={z.id}
                    className="flex items-center justify-between gap-2.5 rounded-2xl border p-3"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                        />
                        <AutoScrollText className="min-w-0 flex-1 text-xs font-bold">{z.name}</AutoScrollText>
                      </div>
                      <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                        Actual {z.currentTemp.toFixed(1)}°C · 24/7
                      </div>
                    </div>
                    <TempStepper
                      value={cTemp}
                      step={0.1}
                      disabled={readOnly}
                      ariaLabelPrefix={`temperatura constantă 24/7 pentru ${z.name}`}
                      inputAriaLabel={`Temperatură constantă 24/7 ${z.name}`}
                      onChange={(v) => handleConstantTempChange(z.id, v)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="mt-4 flex flex-wrap items-center justify-end border-t pt-3"
          style={{ borderColor: 'var(--border)' }}
        >
          <HoldToConfirmButton
            disabled={readOnly}
            onConfirm={onFactoryReset}
            label="Resetează programul implicit"
            icon={<RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            className="inline-flex min-h-[38px] items-center justify-center rounded-xl border px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-55"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
          />
        </div>
      </section>

      <AwayTempsCard
        schedule={schedule}
        zones={zones}
        awayBusy={awayBusy}
        readOnly={readOnly}
        onToggleAway={() => onToggleFlag('away')}
        onUpdateSchedule={onUpdateSchedule}
      />
    </div>
  );
};

import React from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  ChevronDown,
  ChevronUp,
  Flame,
  Minus,
  Plus,
  Power,
  RotateCcw,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  computeHeatUpEta,
  TARGET_MAX_C,
  TARGET_MIN_C,
  formatDurationRo,
  formatMmSs,
  round1,
  ZONE_CHART_COLORS,
} from '../engine/heatingEngine';
import type { ZoneState } from '../engine/types';
import { ZoneMiniChart } from './Charts';
import { HoldRepeatButton } from './controls';

interface ZoneCardProps {
  zone: ZoneState;
  outdoorTemp: number;
  /** Where the target comes from when it is not a manual change ("Din program", "Mod Plecat") */
  targetSource: string;
  expanded: boolean;
  /** Board not answering: values are the last known ones, commands are blocked */
  stale?: boolean;
  historyLoading?: boolean;
  onToggleExpand: () => void;
  onSetTarget: (target: number) => void;
  onToggleEnabled?: () => void;
  onClearBoost: () => void;
  onResumeWindow: () => void;
}

const QUICK_PRESETS: Array<{ id: string; label: string; temp: number }> = [
  { id: 'eco', label: 'Eco 19°', temp: 19.0 },
  { id: 'comfort', label: 'Confort 22°', temp: 22.0 },
];

type StatusIconKind = 'flame' | 'wind' | 'alert' | 'snow' | 'clock' | 'check';

function getStatusVisual(zone: ZoneState): { accentVar: string; icon: StatusIconKind } {
  if (zone.frostActive) return { accentVar: 'var(--frost)', icon: 'snow' };
  if (!zone.enabled) return { accentVar: 'var(--muted)', icon: 'check' };
  if (!zone.sensorOnline) return { accentVar: 'var(--danger)', icon: 'alert' };
  if (zone.windowOpen) return { accentVar: 'var(--warn)', icon: 'wind' };
  if (zone.valveOpen) return { accentVar: 'var(--heat)', icon: 'flame' };
  return { accentVar: 'var(--idle)', icon: zone.targetTemp - zone.currentTemp > 0.05 ? 'clock' : 'check' };
}

const STATUS_ICONS = { flame: Flame, wind: Wind, alert: AlertTriangle, snow: Snowflake, clock: Clock, check: Check };

function StatusIcon({ kind, className }: { kind: StatusIconKind; className: string }) {
  const Icon = STATUS_ICONS[kind];
  return <Icon className={`${className} shrink-0`} strokeWidth={kind === 'check' ? 2.25 : 1.75} aria-hidden="true" />;
}

export const ZoneCard: React.FC<ZoneCardProps> = ({
  zone,
  outdoorTemp,
  targetSource,
  expanded,
  stale = false,
  historyLoading = false,
  onToggleExpand,
  onSetTarget,
  onToggleEnabled,
  onClearBoost,
  onResumeWindow,
}) => {
  const tempValid = zone.sensorOnline && zone.currentTemp > 1;
  const tempDisplay = tempValid ? zone.currentTemp.toFixed(1) : '--.-';
  const vis = getStatusVisual(zone);
  const eta = computeHeatUpEta(zone, outdoorTemp);
  const dutyPct = Math.round(zone.duty * 100);

  let remOnMin: number | null = null;
  let startHm: string | null = null;
  if (
    zone.valveOpen &&
    (zone.tpiOnTimeSec ?? 0) > 0 &&
    zone.tpiCycleElapsedSec !== undefined &&
    zone.tpiCycleElapsedSec < (zone.tpiOnTimeSec ?? 0)
  ) {
    const remSec = (zone.tpiOnTimeSec ?? 0) - zone.tpiCycleElapsedSec;
    remOnMin = Math.max(1, Math.ceil(remSec / 60));
  } else if (!zone.valveOpen && zone.duty > 0 && zone.tpiCycleElapsedSec !== undefined && zone.tpiCycleElapsedSec < 3600) {
    const remSec = 3600 - zone.tpiCycleElapsedSec;
    const d = new Date(Date.now() + remSec * 1000);
    startHm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  const isActivelyHeating = !stale && (zone.frostActive || (zone.valveOpen && zone.duty > 0));
  let ringFillPct = 0;
  if (!stale) {
    if (zone.frostActive || zone.windowOpen) ringFillPct = 100;
    else if (!zone.sensorOnline) ringFillPct = Math.max(15, dutyPct);
    else if (isActivelyHeating || startHm) ringFillPct = Math.max(8, dutyPct);
  }
  const ringCircumference = 135.09;
  const ringDashOffset = ringCircumference * (1 - ringFillPct / 100);
  const delta = Math.round((zone.targetTemp - zone.currentTemp) * 10) / 10;
  const steadyTone = !isActivelyHeating && !zone.frostActive && !zone.windowOpen && zone.sensorOnline;
  const statusColor = stale || !zone.enabled ? 'var(--muted)' : steadyTone ? 'var(--idle)' : vis.accentVar;
  let statusText = 'Temperatură atinsă';
  if (stale) statusText = 'Ultima stare cunoscută';
  else if (zone.frostActive) statusText = 'Protecție anti-îngheț';
  else if (!zone.enabled) statusText = 'Zonă dezactivată';
  else if (!zone.sensorOnline) statusText = 'Senzor fără semnal · regim de rezervă';
  else if (zone.windowOpen) statusText = `Fereastră deschisă · ${formatMmSs(zone.windowPauseRemainingSec)}`;
  else if (zone.valveOpen) statusText = remOnMin !== null ? `Încălzește · încă ~${remOnMin} min` : 'Încălzește';
  else if (delta > 0) statusText = startHm ? `Sub țintă · repornește la ${startHm}` : `Sub țintă · ${eta.label}`;
  const zoneColor = ZONE_CHART_COLORS[(Math.max(1, zone.id) - 1) % ZONE_CHART_COLORS.length];

  return (
    <section
      className={`sh-card relative overflow-hidden p-0 ${isActivelyHeating ? 'sh-zone-heating' : ''}`}
      style={{ '--zone-acc': isActivelyHeating ? vis.accentVar : 'var(--idle)' } as React.CSSProperties}
      aria-label={`Zonă ${zone.name}`}
    >
      {/* Collapsed / Accordion Header Button */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        aria-label={`${zone.name}, ${tempValid ? `${tempDisplay} grade Celsius` : 'senzor indisponibil'}, ${statusText}`}
        className="sh-wall-zone-btn sh-spring-tap relative z-10 flex min-h-[80px] w-full items-center justify-between gap-2 px-3 py-3 text-left sm:min-h-[88px] sm:gap-3 sm:px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Functional TPI Duty & Zone State Dial */}
          <div
            className="relative flex h-[48px] w-[48px] shrink-0 items-center justify-center sm:h-[52px] sm:w-[52px]"
            title={
              isActivelyHeating
                ? `Ciclu activ: ${dutyPct}% (${Math.round(zone.duty * 60)} min/h)`
                : statusText
            }
          >
            <svg
              viewBox="0 0 48 48"
              className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="24"
                cy="24"
                r="21.5"
                fill="var(--elev)"
                fillOpacity="0.5"
                stroke="var(--border)"
                strokeWidth="3"
                strokeDasharray={steadyTone || stale ? '2.7 2.7' : undefined}
              />
              {ringFillPct > 0 && (
                <circle
                  cx="24"
                  cy="24"
                  r="21.5"
                  fill="none"
                  stroke={vis.accentVar}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  style={{ transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              )}
            </svg>

            <span className="relative z-10 flex" style={{ color: statusColor }}>
              <StatusIcon kind={stale ? 'clock' : vis.icon} className="h-5 w-5" />
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <h3 className="flex min-w-0 items-center gap-1.5 text-[15px] leading-snug font-semibold tracking-[-0.015em] sm:text-[16px]">
              <span
                className="font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-bold"
                style={{ background: 'var(--elev)', color: 'var(--fg)' }}
              >
                <i
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ background: zoneColor }}
                  aria-hidden="true"
                />
                Z{zone.id}
              </span>
              <span className="truncate">{zone.name}</span>
            </h3>
            <div
              className="font-mono-tabular mt-0.5 truncate text-xs font-semibold sm:text-[13px]"
              style={{ color: statusColor }}
              title={statusText}
            >
              {statusText}
            </div>
            {(zone.humidity > 0 || isActivelyHeating) && (
              <div className="font-mono-tabular mt-0.5 truncate text-[11px]" style={{ color: 'var(--muted)' }}>
                {zone.humidity > 0 && `Umiditate ${Math.round(zone.humidity)}%`}
                {zone.humidity > 0 && isActivelyHeating && ' · '}
                {isActivelyHeating && `Ciclu ${dutyPct}%`}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div className="sh-display-num text-[30px] font-bold sm:text-[36px]" style={{ color: stale ? 'var(--muted)' : undefined }}>
            {tempDisplay}
            <span className="ml-0.5 align-top text-sm sm:text-base" style={{ color: 'var(--muted)' }}>
              °
            </span>
          </div>
          <span
            className="flex h-6 w-5 items-center justify-center sm:h-7 sm:w-6"
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          >
            {expanded ? (
              <ChevronUp className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
            )}
          </span>
        </div>
      </button>

      {/* Target control: always visible, no need to open the card first */}
      <div className="sh-wall-zone-ctl relative z-10 flex items-center justify-between gap-2 px-3 pb-3 sm:px-4">
        {zone.isBoost ? (
          <button
            type="button"
            onClick={onClearBoost}
            disabled={stale}
            aria-label={`Revino la program, ${zone.scheduleTarget.toFixed(1)} grade, pentru ${zone.name}`}
            className="sh-spring-tap inline-flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-[12px] border px-3 text-xs font-semibold disabled:opacity-50"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--heat)' }}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">
              Program <span className="font-mono-tabular">{zone.scheduleTarget.toFixed(1)}°</span>
            </span>
          </button>
        ) : (
          <span className="min-w-0 truncate text-xs" style={{ color: 'var(--muted)' }}>
            {targetSource}
          </span>
        )}

        <div
          role="group"
          aria-label={`Temperatură țintă ${zone.name}`}
          className="flex shrink-0 items-center rounded-[14px]"
          style={{ background: 'var(--elev)' }}
        >
          <HoldRepeatButton
            onStep={() => onSetTarget(round1(zone.targetTemp - 0.1))}
            disabled={stale || zone.targetTemp <= TARGET_MIN_C}
            label={`Scade temperatura țintă cu 0.1 grade pentru ${zone.name}`}
            className="flex h-11 w-12 items-center justify-center rounded-[14px] disabled:opacity-40"
            style={{ color: 'var(--fg)' }}
          >
            <Minus className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
          </HoldRepeatButton>
          <div className="w-[68px] text-center leading-none" aria-live="polite">
            <span className="block text-[11px]" style={{ color: 'var(--muted)' }}>
              Țintă
            </span>
            <strong className="sh-display-num mt-0.5 block text-[17px] font-bold">{zone.targetTemp.toFixed(1)}°</strong>
          </div>
          <HoldRepeatButton
            onStep={() => onSetTarget(round1(zone.targetTemp + 0.1))}
            disabled={stale || zone.targetTemp >= TARGET_MAX_C}
            label={`Crește temperatura țintă cu 0.1 grade pentru ${zone.name}`}
            className="flex h-11 w-12 items-center justify-center rounded-[14px] disabled:opacity-40"
            style={{ color: 'var(--fg)' }}
          >
            <Plus className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
          </HoldRepeatButton>
        </div>
      </div>

      {/* Expanded Body */}
      {expanded && (
        <div
          className="sh-wall-zone-body relative z-10 flex flex-col gap-3 border-t px-3 pt-3 pb-4 sm:px-4"
          style={{ borderColor: 'var(--border)' }}
        >
          {/* Open Window Radar Alert Banner */}
          {zone.windowOpen && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] px-3 py-2"
              style={{ background: 'var(--elev)', border: '1px solid var(--warn)' }}
            >
              <div className="flex items-center gap-2">
                <div
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center"
                  style={{ color: 'var(--warn)' }}
                >
                  <span
                    className="animate-sh-radar absolute inset-0 rounded-full border-2"
                    style={{ borderColor: 'var(--warn)' }}
                  />
                  <span
                    className="animate-sh-radar-delay absolute inset-0 rounded-full border"
                    style={{ borderColor: 'var(--warn)' }}
                  />
                  <Wind className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--warn)' }}>
                    Fereastră deschisă detectată
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                    Circuitul {zone.name} în pauză ({formatMmSs(zone.windowPauseRemainingSec)})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onResumeWindow}
                disabled={stale}
                className="sh-spring-tap min-h-[44px] rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                style={{ background: 'var(--warn)', color: 'var(--warn-fg)' }}
              >
                Reia încălzirea
              </button>
            </div>
          )}

          {/* Quick presets, Reset to Schedule (when Boost active) + room ON/OFF toggle */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[12px] px-2.5 py-2" style={{ background: 'var(--elev)' }}>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_PRESETS.map((p) => {
                const active = Math.abs(zone.targetTemp - p.temp) < 0.05;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={stale || !zone.enabled}
                    onClick={() => onSetTarget(p.temp)}
                    className="sh-spring-tap min-h-[36px] rounded-[8px] border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
                    style={
                      active
                        ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                        : { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }
                    }
                  >
                    {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={stale || !zone.enabled}
                onClick={() => onSetTarget(round1(Math.min(TARGET_MAX_C, zone.targetTemp + 1.0)))}
                className="sh-spring-tap min-h-[36px] rounded-[8px] border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--heat)' }}
              >
                Boost +1°
              </button>
              {zone.isBoost && (
                <button
                  type="button"
                  disabled={stale}
                  onClick={onClearBoost}
                  className="sh-spring-tap inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[8px] border px-2 py-1 text-[11px] font-semibold hover:opacity-85 disabled:opacity-45"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--heat)',
                  }}
                >
                  <RotateCcw className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>Program {zone.scheduleTarget.toFixed(1)}°</span>
                </button>
              )}
            </div>
            {onToggleEnabled && (
              <button
                type="button"
                role="switch"
                aria-checked={zone.enabled}
                disabled={stale}
                onClick={onToggleEnabled}
                className="sh-spring-tap inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
                style={
                  zone.enabled
                    ? { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--ok)' }
                    : { background: 'rgba(245,158,11,0.14)', borderColor: 'var(--warn)', color: 'var(--warn)' }
                }
              >
                <Power className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                <span>{zone.enabled ? 'Zonă ON' : 'Zonă oprită'}</span>
              </button>
            )}
          </div>
          {/* Integrated 24h Zone Mini Chart */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium" style={{ color: 'var(--muted)' }}>
                Ultimele 24 h
              </span>
              <span style={{ color: 'var(--muted)' }}>
                Azi:{' '}
                <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                  {formatDurationRo(zone.runtimeTodaySec)}
                </strong>
              </span>
            </div>
            {zone.history24h.length > 0 ? (
              <ZoneMiniChart zoneName={zone.name} data={zone.history24h} />
            ) : (
              <div
                className="sh-chart-zone flex items-center justify-center text-xs"
                style={{ color: 'var(--muted)' }}
                role="status"
              >
                {historyLoading ? 'Se încarcă istoricul…' : 'Încă nu există istoric.'}
              </div>
            )}
            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              <span className="flex items-center gap-1">
                <i className="inline-block h-0.5 w-3" style={{ background: 'var(--fg)' }} />
                Cameră
              </span>
              <span className="flex items-center gap-1">
                <i
                  className="inline-block w-3 border-t border-dashed"
                  style={{ borderColor: 'var(--heat)' }}
                />
                Țintă
              </span>
              <span className="flex items-center gap-1">
                <i
                  className="inline-block w-3 border-t border-dashed"
                  style={{ borderColor: 'var(--idle)' }}
                />
                Afară
              </span>
              <span className="flex items-center gap-1">
                <i className="inline-block h-2 w-1.5 rounded-xs" style={{ background: 'var(--heat)' }} />
                Încălzire
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

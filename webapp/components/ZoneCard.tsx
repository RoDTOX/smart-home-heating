import React from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Minus,
  Plus,
  RotateCcw,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  computeHeatUpEta,
  formatDurationRo,
  formatMmSs,
  round1,
  TARGET_MAX_C,
  TARGET_MIN_C,
} from '../engine/heatingEngine';
import type { ZoneState } from '../engine/types';
import { ZoneMiniChart } from './Charts';

interface ZoneCardProps {
  zone: ZoneState;
  outdoorTemp: number;
  expanded: boolean;
  onToggleExpand: () => void;
  onSetTarget: (target: number) => void;
  onClearBoost: () => void;
  onResumeWindow: () => void;
}

const PRESETS: Array<{ id: string; label: string; temp: number; frost?: boolean }> = [
  { id: 'comfort', label: 'Confort', temp: 24.0 },
  { id: 'sleep', label: 'Somn', temp: 21.5 },
  { id: 'eco', label: 'Eco', temp: 20.0 },
  { id: 'frost', label: 'Anti-îngheț', temp: 12.0, frost: true },
];


function getStatusVisual(zone: ZoneState): {
  accentVar: string;
  label: string;
  icon: 'flame' | 'wind' | 'alert' | 'snow' | 'check';
} {
  if (zone.frostActive) {
    return { accentVar: 'var(--frost)', label: 'Protecție anti-îngheț', icon: 'snow' };
  }
  if (!zone.enabled) {
    return { accentVar: 'var(--muted)', label: 'Zonă dezactivată', icon: 'check' };
  }
  if (!zone.sensorOnline) {
    return { accentVar: 'var(--danger)', label: 'Senzor fără semnal (fallback)', icon: 'alert' };
  }
  if (zone.windowOpen) {
    return { accentVar: 'var(--warn)', label: 'Fereastră deschisă', icon: 'wind' };
  }
  if (zone.valveOpen) {
    const dutyPct = Math.round(zone.duty * 100);
    const onMin = Math.round(zone.duty * 60);
    let suffix = '';
    if (
      (zone.tpiOnTimeSec ?? 0) > 0 &&
      zone.tpiCycleElapsedSec !== undefined &&
      zone.tpiCycleElapsedSec < (zone.tpiOnTimeSec ?? 0)
    ) {
      const remSec = (zone.tpiOnTimeSec ?? 0) - zone.tpiCycleElapsedSec;
      const remMin = Math.max(1, Math.ceil(remSec / 60));
      const d = new Date(Date.now() + remSec * 1000);
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      suffix = ` · mai stă ${remMin} min`;
    }
    return {
      accentVar: 'var(--heat)',
      label: `Încălzire TPI · ${onMin} min/h (${dutyPct}%)${suffix}`,
      icon: 'flame',
    };
  }
  if (zone.duty > 0 && zone.tpiCycleElapsedSec !== undefined && zone.tpiCycleElapsedSec < 3600) {
    const remSec = 3600 - zone.tpiCycleElapsedSec;
    const remMin = Math.max(1, Math.ceil(remSec / 60));
    const d = new Date(Date.now() + remSec * 1000);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { accentVar: 'var(--idle)', label: `Pauză TPI · pornește în ${remMin}m (la ${hm})`, icon: 'check' };
  }
  return { accentVar: 'var(--idle)', label: 'Temperatură atinsă', icon: 'check' };
}

function StatusIcon({ kind }: { kind: 'flame' | 'wind' | 'alert' | 'snow' | 'check' }) {
  switch (kind) {
    case 'flame':
      return <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'wind':
      return <Wind className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'alert':
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'snow':
      return <Snowflake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    default:
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
}

export const ZoneCard: React.FC<ZoneCardProps> = ({
  zone,
  outdoorTemp,
  expanded,
  onToggleExpand,
  onSetTarget,
  onClearBoost,
  onResumeWindow,
}) => {
  const tempValid = zone.sensorOnline && zone.currentTemp > 1;
  const tempDisplay = tempValid ? zone.currentTemp.toFixed(1) : '--.-';
  const vis = getStatusVisual(zone);
  const eta = computeHeatUpEta(zone, outdoorTemp);
  const dutyPct = Math.round(zone.duty * 100);

  let remOnMin: number | null = null;
  let stopHm: string | null = null;
  let remOffMin: number | null = null;
  let startHm: string | null = null;
  if (
    zone.valveOpen &&
    (zone.tpiOnTimeSec ?? 0) > 0 &&
    zone.tpiCycleElapsedSec !== undefined &&
    zone.tpiCycleElapsedSec < (zone.tpiOnTimeSec ?? 0)
  ) {
    const remSec = (zone.tpiOnTimeSec ?? 0) - zone.tpiCycleElapsedSec;
    remOnMin = Math.max(1, Math.ceil(remSec / 60));
    const d = new Date(Date.now() + remSec * 1000);
    stopHm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } else if (!zone.valveOpen && zone.duty > 0 && zone.tpiCycleElapsedSec !== undefined && zone.tpiCycleElapsedSec < 3600) {
    const remSec = 3600 - zone.tpiCycleElapsedSec;
    remOffMin = Math.max(1, Math.ceil(remSec / 60));
    const d = new Date(Date.now() + remSec * 1000);
    startHm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  const ringFillPct = zone.frostActive
    ? 100
    : zone.windowOpen
      ? 100
      : !zone.sensorOnline
        ? Math.max(15, dutyPct)
        : zone.valveOpen
          ? Math.max(8, dutyPct)
          : remOffMin !== null
            ? Math.max(8, dutyPct)
            : 0;
  const ringCircumference = 135.09;
  const ringDashOffset = ringCircumference * (1 - ringFillPct / 100);
  const marginAboveTarget = round1(zone.currentTemp - zone.targetTemp);

  // Adaptive read-only linear scale so Actual vs Target separation is clear without wasting space
  const scaleMin = Math.max(
    TARGET_MIN_C,
    Math.min(16, Math.floor(Math.min(zone.currentTemp, zone.targetTemp) - 2)),
  );
  const scaleMax = Math.min(
    TARGET_MAX_C,
    Math.max(26, Math.ceil(Math.max(zone.currentTemp, zone.targetTemp) + 1.5)),
  );
  const scaleSpan = Math.max(1, scaleMax - scaleMin);
  const toScalePct = (t: number) =>
    Math.max(0, Math.min(100, ((t - scaleMin) / scaleSpan) * 100));
  const currentPct = toScalePct(zone.currentTemp);
  const targetPct = toScalePct(zone.targetTemp);
  const delta = Math.round((zone.targetTemp - zone.currentTemp) * 10) / 10;
  const gapLeft = Math.min(currentPct, targetPct);
  const gapWidth = Math.abs(targetPct - currentPct);

  return (
    <section
      className={`sh-card relative overflow-hidden p-0 ${zone.valveOpen ? 'sh-zone-heating' : ''}`}
      style={{ '--zone-acc': vis.accentVar } as React.CSSProperties}
      aria-label={`Zonă ${zone.name}`}
    >
      {/* Subtle warm glow wave at card base while heating */}
      {zone.valveOpen && (
        <div
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-14 overflow-hidden opacity-45"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 800 80"
            preserveAspectRatio="none"
            className="animate-sh-wave block h-full w-[200%]"
          >
            <defs>
              <linearGradient id={`wv-${zone.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--heat)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--heat)" stopOpacity="0.48" />
              </linearGradient>
            </defs>
            <path
              d="M0,36 C100,10 200,62 300,36 C400,10 500,62 600,36 C700,10 750,50 800,36 L800,80 L0,80 Z"
              fill={`url(#wv-${zone.key})`}
            />
          </svg>
        </div>
      )}

      {/* Collapsed / Accordion Header Button */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        aria-label={`${zone.name}, ${tempValid ? `${tempDisplay} grade Celsius` : 'senzor indisponibil'}, ${vis.label}`}
        className="sh-wall-zone-btn sh-spring-tap relative z-10 flex min-h-[80px] w-full items-center justify-between gap-2 px-3 py-3 text-left sm:min-h-[88px] sm:gap-3 sm:px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Functional TPI Duty & Zone State Dial */}
          <div
            className="relative flex h-[48px] w-[48px] shrink-0 items-center justify-center sm:h-[52px] sm:w-[52px]"
            title={
              zone.valveOpen
                ? `Ciclu TPI activ: ${dutyPct}% (${Math.round(zone.duty * 60)} min/h)`
                : vis.label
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
                strokeDasharray={zone.valveOpen || zone.frostActive || zone.windowOpen || !zone.sensorOnline ? undefined : '2.7 2.7'}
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

            <div
              className="relative z-10 flex h-full w-full -translate-y-[0.5px] flex-col items-center justify-center gap-[1px] text-center leading-none"
              style={{ color: vis.accentVar }}
            >
              {zone.frostActive ? (
                <>
                  <Snowflake className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono-tabular block text-[8.5px] leading-none font-bold">GEL</span>
                </>
              ) : !zone.sensorOnline ? (
                <>
                  <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono-tabular block text-[8.5px] leading-none font-bold">{dutyPct}%</span>
                </>
              ) : zone.windowOpen ? (
                <>
                  <Wind className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono-tabular block text-[8px] leading-none font-bold">PAUZĂ</span>
                </>
              ) : zone.valveOpen ? (
                <>
                  <Flame className="h-3 w-3 shrink-0 animate-sh-flick" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono-tabular block text-[9.5px] leading-none font-bold sm:text-[10.5px]">
                    {remOnMin !== null ? `${remOnMin}m` : `${dutyPct}%`}
                  </span>
                </>
              ) : remOffMin !== null ? (
                <>
                  <span className="font-mono-tabular block text-[10px] leading-none font-bold sm:text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    {remOffMin}m
                  </span>
                  <span className="block text-[7.5px] leading-none uppercase" style={{ color: 'var(--muted)' }}>pauză</span>
                </>
              ) : (
                <>
                  <Check className="h-3 w-3 shrink-0" strokeWidth={2.25} aria-hidden="true" />
                  <span className="font-mono-tabular block text-[9px] leading-none font-semibold sm:text-[9.5px]">
                    {marginAboveTarget > 0 ? `+${marginAboveTarget.toFixed(1)}°` : 'OK'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] leading-snug font-semibold tracking-[-0.015em] sm:truncate sm:text-[16px]">
              {zone.name}
            </h3>
            <div
              className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs"
              style={{ color: 'var(--muted)' }}
            >
              <span className="whitespace-nowrap">Țintă {zone.targetTemp.toFixed(1)}°</span>
              {zone.isBoost && (
                <span
                  className="font-sans text-[11px] font-semibold"
                  style={{ color: 'var(--heat)' }}
                >
                  · Boost
                </span>
              )}
              {zone.humidity > 0 && (
                <span className="whitespace-nowrap">· {Math.round(zone.humidity)}% RH</span>
              )}
              {!zone.valveOpen && startHm && (
                <span className="whitespace-nowrap">· pornește {startHm}</span>
              )}
              {zone.frostActive && (
                <span className="font-semibold" style={{ color: 'var(--frost)' }}>· Anti-îngheț</span>
              )}
              {zone.windowOpen && (
                <span className="font-semibold" style={{ color: 'var(--warn)' }}>
                  · Fereastră {formatMmSs(zone.windowPauseRemainingSec)}
                </span>
              )}
              {!zone.sensorOnline && (
                <span className="font-semibold" style={{ color: 'var(--danger)' }}>· Senzor lipsă</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div className="sh-display-num text-[28px] font-bold sm:text-[34px]">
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
                    Circuitul {zone.relayLabel} în pauză ({formatMmSs(zone.windowPauseRemainingSec)})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onResumeWindow}
                className="sh-spring-tap min-h-[36px] rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
                style={{ background: 'var(--warn)', color: '#16171b' }}
              >
                Reia încălzirea
              </button>
            </div>
          )}

          {/* Unified Thermostat Control Module (Concentric 12px outer, 12px pad -> 8px/10px buttons) */}
          <div
            className="rounded-[12px] p-3"
            style={{ background: 'var(--elev)' }}
          >
            {/* Status strip + inline Reset to Schedule when Boost is active */}
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <span style={{ color: delta > 0 || zone.valveOpen ? vis.accentVar : 'var(--ok)' }}>
                  <StatusIcon kind={vis.icon} />
                </span>
                <span className="truncate font-semibold" style={{ color: delta > 0 || zone.valveOpen ? vis.accentVar : 'var(--ok)' }}>
                  {zone.windowOpen
                    ? 'Încălzire suspendată'
                    : !zone.sensorOnline
                      ? 'Fallback fără senzor'
                      : zone.valveOpen
                        ? remOnMin !== null
                          ? `${delta > 0 ? `+${delta.toFixed(1)}° · ` : ''}TPI activ · ${remOnMin} min rămase (${Math.round(zone.duty * 60)}m/h)`
                          : `Încălzire TPI · ${Math.round(zone.duty * 60)} min/h`
                        : delta > 0
                          ? remOffMin !== null
                            ? `+${delta.toFixed(1)}° · pauză TPI ${remOffMin} min`
                            : `+${delta.toFixed(1)}° · ${eta.label}`
                          : 'Temperatură atinsă'}
                </span>
              </div>

              {zone.isBoost && (
                <button
                  type="button"
                  onClick={onClearBoost}
                  className="sh-spring-tap inline-flex shrink-0 items-center gap-1 rounded-[8px] border px-2 py-1 text-[11px] font-semibold hover:opacity-85"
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

            {/* Symmetrical 0.1 °C Precision Stepper (44px touch targets) */}
            <div className="mt-2 grid grid-cols-[44px_1fr_44px] items-center gap-2">
              <button
                type="button"
                onClick={() => onSetTarget(round1(zone.targetTemp - 0.1))}
                aria-label={`Scade temperatura țintă cu 0.1 grade pentru ${zone.name}`}
                className="sh-spring-tap flex h-11 w-11 items-center justify-center rounded-[10px] border"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                <Minus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>

              <div className="text-center leading-tight">
                <strong
                  className="sh-display-num block text-[22px] font-bold"
                  style={{ color: vis.accentVar }}
                >
                  {zone.targetTemp.toFixed(1)}°C
                </strong>
                <span className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                  Țintă · pas 0.1°
                </span>
              </div>

              <button
                type="button"
                onClick={() => onSetTarget(round1(zone.targetTemp + 0.1))}
                aria-label={`Crește temperatura țintă cu 0.1 grade pentru ${zone.name}`}
                className="sh-spring-tap flex h-11 w-11 items-center justify-center rounded-[10px] border"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {/* Integrated Read-Only Linear Scale (Actual vs Setpoint) */}
            <div
              role="img"
              aria-label={`Temperatură actuală ${tempDisplay} grade Celsius față de ținta ${zone.targetTemp.toFixed(1)} grade Celsius`}
              className="pointer-events-none mt-2 select-none"
            >
              <div className="relative flex h-4 items-center">
                <div
                  className="relative h-1.5 w-full overflow-hidden rounded-full"
                  style={{ background: 'var(--border)' }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${currentPct}%`,
                      background: `linear-gradient(90deg, var(--frost) 0%, var(--idle) 55%, ${vis.accentVar} 100%)`,
                      opacity: 0.8,
                      transition: 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  />
                  {gapWidth > 0.4 && (
                    <div
                      className="absolute top-0 bottom-0"
                      style={{
                        left: `${gapLeft}%`,
                        width: `${gapWidth}%`,
                        background: delta > 0 ? vis.accentVar : 'var(--idle)',
                        opacity: delta > 0 ? 0.32 : 0.22,
                      }}
                    />
                  )}
                </div>

                <span
                  className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-xs"
                  style={{
                    left: `${currentPct}%`,
                    background: 'var(--fg)',
                    transition: 'left 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />

                <span
                  className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${targetPct}%`,
                    background: vis.accentVar,
                    transition: 'left 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                />
              </div>

              <div
                className="font-mono-tabular mt-0.5 flex items-center justify-between text-[10.5px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>{scaleMin}°</span>
                <span>{scaleMax}°</span>
              </div>
            </div>
          </div>

          {/* Integrated 24h Zone Mini Chart */}
          <div className="sh-wall-pt border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium" style={{ color: 'var(--muted)' }}>
                Ultimele 24 h · {zone.shortName}
              </span>
              <span style={{ color: 'var(--muted)' }}>
                Azi:{' '}
                <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                  {formatDurationRo(zone.runtimeTodaySec)}
                </strong>
              </span>
            </div>
            <ZoneMiniChart zoneName={zone.name} data={zone.history24h} />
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
                <i className="inline-block h-2 w-1.5 rounded-xs" style={{ background: '#f97316' }} />
                Încălzire (min/h)
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

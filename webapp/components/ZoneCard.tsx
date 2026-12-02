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
      suffix = ` · mai stă ${remMin}m (până la ${hm})`;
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
  const ringCircumference = 149.23;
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
        className="relative z-10 flex min-h-[92px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Functional TPI Duty & Zone State Dial */}
          <div
            className="relative flex h-[46px] w-[46px] shrink-0 items-center justify-center sm:h-[54px] sm:w-[54px]"
            title={
              zone.valveOpen
                ? `Ciclu TPI activ: ${dutyPct}% (${Math.round(zone.duty * 60)} min/h)`
                : vis.label
            }
          >
            <svg
              width="54"
              height="54"
              viewBox="0 0 52 52"
              className="absolute inset-0 -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="26"
                cy="26"
                r="23.75"
                fill="var(--elev)"
                fillOpacity="0.45"
                stroke="var(--border)"
                strokeWidth="3.5"
                strokeDasharray={zone.valveOpen || zone.frostActive || zone.windowOpen || !zone.sensorOnline ? undefined : '3 3'}
              />
              {ringFillPct > 0 && (
                <circle
                  cx="26"
                  cy="26"
                  r="23.75"
                  fill="none"
                  stroke={vis.accentVar}
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  style={{ transition: 'stroke-dashoffset 0.35s cubic-bezier(0.16, 1, 0.3, 1)' }}
                />
              )}
            </svg>

            <div
              className="relative z-10 flex flex-col items-center justify-center leading-none"
              style={{ color: vis.accentVar }}
            >
              {zone.frostActive ? (
                <>
                  <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular mt-0.5 text-[9px] font-bold">GEL</span>
                </>
              ) : !zone.sensorOnline ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular mt-0.5 text-[9px] font-bold">{dutyPct}%</span>
                </>
              ) : zone.windowOpen ? (
                <>
                  <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular mt-0.5 text-[8.5px] font-bold">PAUZĂ</span>
                </>
              ) : zone.valveOpen ? (
                <>
                  <Flame className="h-3 w-3 animate-sh-flick" aria-hidden="true" />
                  <span className="font-mono-tabular mt-0.5 text-[10.5px] font-bold">
                    {remOnMin !== null ? `${remOnMin}m` : `${dutyPct}%`}
                  </span>
                </>
              ) : remOffMin !== null ? (
                <>
                  <span className="font-mono-tabular text-[10.5px] font-bold" style={{ color: 'var(--muted)' }}>
                    {remOffMin}m
                  </span>
                  <span className="text-[8px] uppercase" style={{ color: 'var(--muted)' }}>pauză</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular mt-0.5 text-[9.5px] font-semibold">
                    {marginAboveTarget > 0 ? `+${marginAboveTarget.toFixed(1)}°` : 'OK'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-[17px] font-bold tracking-tight">{zone.name}</h3>
              {zone.isBoost && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  style={{ background: 'var(--elev)', color: 'var(--heat)' }}
                >
                  Boost
                </span>
              )}
            </div>
            <div
              className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs"
              style={{ color: 'var(--muted)' }}
            >
              <span className="whitespace-nowrap">Țintă {zone.targetTemp.toFixed(1)}°</span>
              <span className="whitespace-nowrap">{Math.round(zone.humidity)}% RH</span>
              {zone.valveOpen && stopHm && (
                <span className="whitespace-nowrap font-semibold" style={{ color: 'var(--heat)' }}>
                  până la {stopHm}
                </span>
              )}
              {!zone.valveOpen && startHm && (
                <span className="whitespace-nowrap">pornește {startHm}</span>
              )}
              {zone.frostActive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold" style={{ color: 'var(--frost)' }}>Anti-îngheț</span>
                </>
              )}
              {zone.windowOpen && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold" style={{ color: 'var(--frost)' }}>
                    Fereastră {formatMmSs(zone.windowPauseRemainingSec)}
                  </span>
                </>
              )}
              {!zone.sensorOnline && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold" style={{ color: 'var(--danger)' }}>Senzor lipsă</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="font-mono-tabular text-[30px] leading-none font-bold tracking-tight sm:text-[38px]">
            {tempDisplay}
            <span className="ml-0.5 align-top text-base sm:text-lg" style={{ color: 'var(--muted)' }}>
              °
            </span>
          </div>
          <span
            className="flex h-8 w-8 items-center justify-center"
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          >
            {expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
          </span>
        </div>
      </button>

      {/* Expanded Body */}
      {expanded && (
        <div
          className="relative z-10 flex flex-col gap-4 border-t px-4 pt-4 pb-5"
          style={{ borderColor: 'var(--border)' }}
        >
          {/* Open Window Radar Alert Banner */}
          {zone.windowOpen && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
              style={{ background: 'var(--elev)', border: '1px solid var(--warn)' }}
            >
              <div className="flex items-center gap-3">
                <div
                  className="relative flex h-10 w-10 shrink-0 items-center justify-center"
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
                  <Wind className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-sm font-bold" style={{ color: 'var(--warn)' }}>
                    Fereastră deschisă detectată
                  </div>
                  <div className="font-mono-tabular text-xs" style={{ color: 'var(--muted)' }}>
                    Circuitul {zone.relayLabel} în pauză ({formatMmSs(zone.windowPauseRemainingSec)})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onResumeWindow}
                className="min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap"
                style={{ background: 'var(--warn)', color: '#16171b' }}
              >
                Reia încălzirea
              </button>
            </div>
          )}

          {/* Compact Read-Only Linear Actual vs Target Bar + Fine Stepper Controls */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono-tabular rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      background: 'var(--elev)',
                      color: delta > 0 || zone.valveOpen ? vis.accentVar : 'var(--ok)',
                    }}
                  >
                    {delta > 0
                      ? `+${delta.toFixed(1)}° până la țintă`
                      : zone.valveOpen
                        ? `Menține TPI (${dutyPct}%)`
                        : 'Țintă atinsă'}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                  <span className="font-medium" style={{ color: vis.accentVar }}>
                    {zone.windowOpen
                      ? 'Încălzire suspendată'
                      : !zone.sensorOnline
                        ? 'Fallback fără senzor'
                        : delta <= 0 && zone.valveOpen
                          ? `Menținere automată · ${Math.round(zone.duty * 60)} min/h`
                          : delta <= 0
                            ? 'Încălzire oprită'
                            : eta.label}
                  </span>
                  <span style={{ color: 'var(--muted)' }} aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    Azi:{' '}
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--fg)' }}>
                      {formatDurationRo(zone.runtimeTodaySec)}
                    </span>{' '}
                    (ieri {formatDurationRo(zone.runtimeYesterdaySec)})
                  </span>
                </div>
              </div>

              {/* Fine Stepper Controls (0.1 °C precision matching ESP32 firmware FR-1.2) */}
              <div className="flex shrink-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onSetTarget(round1(zone.targetTemp - 0.1))}
                  aria-label={`Scade temperatura țintă cu 0.1 grade pentru ${zone.name}`}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border transition-transform active:scale-95"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="min-w-[82px] text-center">
                  <span className="block text-[10px] font-medium uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                    Țintă (±0.1°)
                  </span>
                  <strong className="font-mono-tabular block text-base font-bold" style={{ color: vis.accentVar }}>
                    {zone.targetTemp.toFixed(1)}°C
                  </strong>
                </div>
                <button
                  type="button"
                  onClick={() => onSetTarget(round1(zone.targetTemp + 0.1))}
                  aria-label={`Crește temperatura țintă cu 0.1 grade pentru ${zone.name}`}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border transition-transform active:scale-95"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Strictly Read-Only Linear Indicator (Actual vs Setpoint) */}
            <div
              role="img"
              aria-label={`Temperatură actuală ${tempDisplay} grade Celsius față de ținta ${zone.targetTemp.toFixed(1)} grade Celsius`}
              className="pointer-events-none select-none rounded-xl border px-3 py-2.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <div className="relative flex h-6 items-center">
                {/* Base Track */}
                <div
                  className="relative h-2 w-full overflow-hidden rounded-full"
                  style={{ background: 'var(--border)' }}
                >
                  {/* Filled progress up to Actual temperature */}
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${currentPct}%`,
                      background: `linear-gradient(90deg, var(--frost) 0%, var(--idle) 55%, ${vis.accentVar} 100%)`,
                      opacity: 0.78,
                      transition: 'width 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                  />
                  {/* Deficit band between Actual and Target when heating */}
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

                {/* Current room temperature tick (non-interactive indicator) */}
                <span
                  className="absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-xs"
                  style={{
                    left: `${currentPct}%`,
                    background: 'var(--fg)',
                    transition: 'left 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />

                {/* Setpoint (Target) vertical pin */}
                <span
                  className="absolute top-1/2 h-5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${targetPct}%`,
                    background: vis.accentVar,
                    boxShadow: `0 0 8px ${vis.accentVar}`,
                    transition: 'left 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />
              </div>

              <div
                className="font-mono-tabular mt-1 flex items-center justify-between text-[10px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>{scaleMin}°</span>
                <span className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <i
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ background: 'var(--fg)' }}
                    />
                    Actual {tempDisplay}°
                  </span>
                  <span className="inline-flex items-center gap-1" style={{ color: vis.accentVar }}>
                    <i
                      className="inline-block h-2.5 w-1 rounded-full"
                      style={{ background: vis.accentVar }}
                    />
                    Țintă {zone.targetTemp.toFixed(1)}°
                  </span>
                </span>
                <span>{scaleMax}°</span>
              </div>
            </div>
          </div>

          {zone.isBoost && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onClearBoost}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
                style={{
                  background: 'transparent',
                  borderColor: 'var(--heat)',
                  color: 'var(--heat)',
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Revino la program ({zone.scheduleTarget.toFixed(1)}°)</span>
              </button>
            </div>
          )}

          {/* Integrated 24h Zone Mini Chart */}
          <div className="border-t pt-3" style={{ borderColor: 'var(--border)' }}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium" style={{ color: 'var(--muted)' }}>
                Ultimele 24 h · {zone.shortName}
              </span>
              <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--muted)' }}>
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
                  <i className="inline-block h-2 w-1.5 rounded-xs" style={{ background: 'var(--heat)' }} />
                  Vană (% / oră)
                </span>
              </div>
            </div>
            <ZoneMiniChart zoneName={zone.name} data={zone.history24h} />
          </div>
        </div>
      )}
    </section>
  );
};

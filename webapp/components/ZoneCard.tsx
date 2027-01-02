import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  ChevronDown,
  ChevronUp,
  Droplets,
  Flame,
  Minus,
  Plus,
  Power,
  PowerOff,
  Radio,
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
import { formatZoneStatusText } from '../engine/tpiMath';
import type { ZoneState } from '../engine/types';
import { ZoneMiniChart } from './Charts';
import { AutoScrollText, FlameClockIcon, HoldRepeatButton } from './controls';

interface ZoneCardProps {
  zone: ZoneState;
  outdoorTemp: number;
  /** Where the target comes from when it is not a manual change ("Din program", "Mod Plecat") */
  targetSource: string;
  expanded: boolean;
  /** True when the boiler RF/relay is currently ON */
  boilerOn?: boolean;
  /** Board not answering: values are the last known ones, commands are blocked */
  stale?: boolean;
  noEffectActive?: boolean;
  /** True during post-reboot / initial BLE acquisition window (calm green, not an error/DTC) */
  sensorAcquiring?: boolean;
  historyLoading?: boolean;
  onToggleExpand: () => void;
  onSetTarget: (target: number) => void;
  onToggleEnabled?: () => void;
  onClearBoost: () => void;
  onResumeWindow: () => void;
}

type StatusIconKind = 'flame' | 'flame-clock' | 'wind' | 'alert' | 'acquiring' | 'snow' | 'clock' | 'check' | 'off';

function getStatusVisual(
  zone: ZoneState,
  boilerOn = false,
  sensorAcquiring = false,
): { accentVar: string; icon: StatusIconKind; isPassiveTpi: boolean; isWaitingBoiler: boolean } {
  if (zone.frostActive) return { accentVar: 'var(--frost)', icon: 'snow', isPassiveTpi: false, isWaitingBoiler: false };
  if (!zone.enabled) {
    if (zone.controlMode === 'bypass') {
      return boilerOn
        ? { accentVar: 'color-mix(in srgb, var(--heat) 74%, var(--fg))', icon: 'flame', isPassiveTpi: true, isWaitingBoiler: false }
        : { accentVar: 'var(--idle)', icon: 'clock', isPassiveTpi: false, isWaitingBoiler: false };
    }
    return { accentVar: 'var(--muted)', icon: 'off', isPassiveTpi: false, isWaitingBoiler: false };
  }
  if (!zone.sensorOnline) {
    return sensorAcquiring
      ? { accentVar: 'var(--ok)', icon: 'acquiring', isPassiveTpi: false, isWaitingBoiler: false }
      : { accentVar: 'var(--danger)', icon: 'alert', isPassiveTpi: false, isWaitingBoiler: false };
  }
  if (zone.windowOpen) return { accentVar: 'var(--warn)', icon: 'wind', isPassiveTpi: false, isWaitingBoiler: false };
  if (zone.valveOpen && zone.duty > 0) {
    if (boilerOn) {
      return { accentVar: 'var(--heat)', icon: 'flame', isPassiveTpi: false, isWaitingBoiler: false };
    }
    return {
      accentVar: 'color-mix(in srgb, var(--warn) 84%, var(--fg))',
      icon: 'flame-clock',
      isPassiveTpi: false,
      isWaitingBoiler: true,
    };
  }
  const delta = zone.targetTemp - zone.currentTemp;
  if (delta > 0.05 && zone.duty > 0) {
    return {
      accentVar: 'color-mix(in srgb, var(--warn) 78%, var(--fg))',
      icon: 'flame-clock',
      isPassiveTpi: true,
      isWaitingBoiler: false,
    };
  }
  if (delta > 0.05) {
    return { accentVar: 'var(--idle)', icon: 'clock', isPassiveTpi: false, isWaitingBoiler: false };
  }
  return { accentVar: 'var(--ok)', icon: 'check', isPassiveTpi: false, isWaitingBoiler: false };
}

const STATUS_ICONS = {
  flame: Flame,
  'flame-clock': FlameClockIcon,
  wind: Wind,
  alert: AlertTriangle,
  acquiring: Radio,
  snow: Snowflake,
  clock: Clock,
  check: Check,
  off: PowerOff,
};

function StatusIcon({ kind, className }: { kind: StatusIconKind; className: string }) {
  if (kind === 'flame-clock') {
    return <FlameClockIcon className={`${className} shrink-0`} />;
  }
  const Icon = STATUS_ICONS[kind];
  return <Icon className={`${className} shrink-0`} strokeWidth={kind === 'check' ? 2.25 : 1.75} aria-hidden="true" />;
}

export const ZoneCard: React.FC<ZoneCardProps> = ({
  zone,
  outdoorTemp,
  targetSource,
  expanded,
  boilerOn = false,
  stale = false,
  noEffectActive = false,
  sensorAcquiring = false,
  historyLoading = false,
  onToggleExpand,
  onSetTarget,
  onToggleEnabled,
  onClearBoost,
  onResumeWindow,
}) => {
  const [chartOpen, setChartOpen] = useState(false);
  const isMonitor = zone.controlMode === 'monitor';
  const isBypass = zone.controlMode === 'bypass';
  const tempValid = zone.sensorOnline && zone.currentTemp > 1;
  const tempDisplay = tempValid ? zone.currentTemp.toFixed(1) : '--.-';
  const vis = isMonitor
    ? {
        accentVar: !zone.enabled
          ? 'var(--muted)'
          : !zone.sensorOnline
            ? (sensorAcquiring ? 'var(--ok)' : 'var(--danger)')
            : 'var(--tint-text)',
        icon: (!zone.enabled ? 'off' : !zone.sensorOnline ? (sensorAcquiring ? 'acquiring' : 'alert') : 'clock') as StatusIconKind,
        isPassiveTpi: false,
        isWaitingBoiler: false,
      }
    : getStatusVisual(zone, boilerOn, sensorAcquiring);
  const eta = computeHeatUpEta(zone, outdoorTemp);
  const dutyPct = Math.round(zone.duty * 100);

  let remOnMin: number | null = null;
  let waitMin: number | null = null;
  if (
    !isMonitor &&
    zone.valveOpen &&
    (zone.tpiOnTimeSec ?? 0) > 0 &&
    zone.tpiCycleElapsedSec !== undefined &&
    zone.tpiCycleElapsedSec < (zone.tpiOnTimeSec ?? 0)
  ) {
    const remSec = (zone.tpiOnTimeSec ?? 0) - zone.tpiCycleElapsedSec;
    remOnMin = Math.max(1, Math.ceil(remSec / 60));
  } else if (!isMonitor && !zone.valveOpen && zone.duty > 0 && zone.tpiCycleElapsedSec !== undefined && zone.tpiCycleElapsedSec < 3600) {
    const remSec = 3600 - zone.tpiCycleElapsedSec;
    waitMin = Math.max(1, Math.ceil(remSec / 60));
  }

  const delta = Math.round((zone.targetTemp - zone.currentTemp) * 10) / 10;
  const isActivelyHeating = !isMonitor && !stale && zone.enabled && (zone.frostActive || (zone.valveOpen && zone.duty > 0));
  const isPassiveTpi = !isMonitor && !stale && vis.isPassiveTpi;
  const isWaitingBoiler = !isMonitor && !stale && vis.isWaitingBoiler;
  const isAtTarget =
    !isMonitor &&
    !stale &&
    zone.enabled &&
    zone.sensorOnline &&
    !zone.windowOpen &&
    !zone.frostActive &&
    !isActivelyHeating &&
    !isPassiveTpi &&
    delta <= 0.05;
  const isPassiveBypassFlow = isBypass && !stale && !zone.enabled && boilerOn;
  let ringFillPct = 0;
  if (!stale && zone.enabled) {
    if (sensorAcquiring) {
      ringFillPct = 30;
    } else if (zone.frostActive || zone.windowOpen || !zone.sensorOnline) {
      ringFillPct = 100;
    } else if (isActivelyHeating) {
      if (dutyPct >= 99) {
        ringFillPct = 100;
      } else if ((zone.tpiOnTimeSec ?? 0) > 0 && zone.tpiCycleElapsedSec !== undefined) {
        ringFillPct = Math.min(100, Math.max(6, Math.round((zone.tpiCycleElapsedSec / (zone.tpiOnTimeSec ?? 1)) * 100)));
      } else {
        ringFillPct = Math.max(8, dutyPct);
      }
    } else if (isPassiveTpi) {
      ringFillPct = Math.max(10, dutyPct);
    } else if (isAtTarget) {
      ringFillPct = 100;
    }
  } else if (isPassiveBypassFlow) {
    ringFillPct = 40;
  }
  const rectPathLen = 100;
  const rectDashOffset = rectPathLen * (1 - ringFillPct / 100);
  const steadyTone = !isActivelyHeating && !isPassiveTpi && !zone.frostActive && !zone.windowOpen && zone.sensorOnline;
  const statusColor =
    stale || (!zone.enabled && !isBypass)
      ? 'var(--muted)'
      : !zone.enabled && isBypass
        ? (boilerOn ? 'color-mix(in srgb, var(--heat) 74%, var(--fg))' : 'var(--idle)')
        : isAtTarget
        ? 'color-mix(in srgb, var(--ok) 82%, var(--fg))'
        : noEffectActive
          ? 'color-mix(in srgb, var(--warn) 86%, var(--fg))'
          : isPassiveTpi || isWaitingBoiler
            ? 'color-mix(in srgb, var(--warn) 82%, var(--fg))'
            : steadyTone
              ? 'var(--idle)'
              : isActivelyHeating && !zone.frostActive
                ? 'color-mix(in srgb, var(--heat) 76%, var(--fg))'
                : vis.accentVar;
  const strongStatusText = !isMonitor && (zone.frostActive || (noEffectActive && !isAtTarget) || (!zone.sensorOnline && !sensorAcquiring));
  const statusText = isMonitor
    ? stale
      ? 'Date vechi'
      : !zone.enabled
        ? 'Oprită'
        : !zone.sensorOnline
          ? (sensorAcquiring ? 'Caută senzor…' : 'Senzor offline')
          : 'Monitorizare'
    : formatZoneStatusText({
    stale,
    enabled: zone.enabled,
    isBypass,
    boilerOn,
    frostActive: zone.frostActive,
    sensorOnline: zone.sensorOnline,
    sensorAcquiring,
    windowOpen: zone.windowOpen,
    windowDetected: Boolean(zone.windowDetected),
    windowRemainingLabel: formatMmSs(zone.windowPauseRemainingSec),
    isActivelyHeating,
    isWaitingBoiler,
    isPassiveTpi,
    noEffectActive,
    dutyPct,
    delta,
    targetTemp: zone.targetTemp,
    eta,
    remOnMin,
    waitMin,
  });
  const zoneColor = ZONE_CHART_COLORS[(Math.max(1, zone.id) - 1) % ZONE_CHART_COLORS.length];

  return (
    <section
      className={`sh-card relative overflow-hidden p-0 ${
        isActivelyHeating && !isWaitingBoiler ? 'sh-zone-heating' : isPassiveTpi || isWaitingBoiler ? 'sh-zone-passive' : ''
      }`}
      style={{ '--zone-acc': isActivelyHeating ? vis.accentVar : isPassiveTpi ? 'var(--warn)' : 'var(--idle)' } as React.CSSProperties}
      aria-label={`Zonă ${zone.name}`}
    >
      {/* Collapsed / Accordion Header Button */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        aria-label={`${zone.name}, ${tempValid ? `${tempDisplay} grade Celsius` : sensorAcquiring ? 'se achiziționează datele' : 'senzor indisponibil'}, ${statusText}`}
        className="sh-wall-zone-btn sh-spring-tap relative z-10 flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left sm:gap-3 sm:px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Functional TPI Duty & Zone State Dial (rounded square, inner glow) */}
          <div
            className={`relative flex h-[42px] w-[42px] shrink-0 items-center justify-center overflow-hidden rounded-[12px] sm:h-[46px] sm:w-[46px] sm:rounded-[13px] ${
              isActivelyHeating && !isWaitingBoiler
                ? 'sh-zone-inner-glow'
                : isPassiveTpi || isWaitingBoiler
                  ? 'sh-zone-passive-glow'
                  : ''
            }`}
            style={{
              background:
                (isActivelyHeating && !isWaitingBoiler) || isPassiveTpi || isWaitingBoiler
                  ? undefined
                  : isAtTarget
                    ? 'color-mix(in srgb, var(--ok) 8%, var(--elev))'
                    : 'color-mix(in srgb, var(--elev) 55%, transparent)',
            }}
            title={
              isActivelyHeating
                ? `Ciclu activ: ${dutyPct}% (${Math.round(zone.duty * 60)} min/h)`
                : isPassiveTpi
                  ? `Pauză TPI: ${dutyPct}% (${Math.round(zone.duty * 60)} min/h)`
                  : statusText
            }
          >
            <svg
              viewBox="0 0 48 48"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <rect
                x="2.25"
                y="2.25"
                width="43.5"
                height="43.5"
                rx="12"
                ry="12"
                fill="none"
                stroke="var(--border)"
                strokeWidth="2.6"
                strokeDasharray={isPassiveTpi || (steadyTone && !isAtTarget) || stale ? '2.8 2.8' : undefined}
              />
              {ringFillPct > 0 && (
                <rect
                  x="2.25"
                  y="2.25"
                  width="43.5"
                  height="43.5"
                  rx="12"
                  ry="12"
                  pathLength={rectPathLen}
                  fill="none"
                  stroke={
                    isAtTarget
                      ? 'color-mix(in srgb, var(--ok) 48%, var(--border))'
                      : isPassiveTpi || isWaitingBoiler
                        ? 'color-mix(in srgb, var(--warn) 62%, var(--border))'
                        : isActivelyHeating && !zone.frostActive
                          ? 'color-mix(in srgb, var(--heat) 68%, var(--border))'
                          : vis.accentVar
                  }
                  strokeWidth={isActivelyHeating ? '2.5' : '2.2'}
                  strokeLinecap="round"
                  strokeDasharray={isPassiveTpi ? '4 2.5' : rectPathLen}
                  strokeDashoffset={isPassiveTpi ? 0 : rectDashOffset}
                  className={sensorAcquiring ? 'animate-pulse' : undefined}
                  style={{ transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              )}
            </svg>

            <span
              className={`relative z-10 flex ${sensorAcquiring ? 'animate-pulse' : ''}`}
              style={{ color: statusColor }}
            >
              <StatusIcon kind={stale ? 'clock' : vis.icon} className="h-[18px] w-[18px]" />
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
              <AutoScrollText className="min-w-0 flex-1">{zone.name}</AutoScrollText>
              {isMonitor && (
                <span
                  className="inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] leading-none font-bold"
                  style={{
                    background: 'color-mix(in srgb, var(--tint) 12%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                    color: 'var(--tint-text)',
                  }}
                >
                  Info
                </span>
              )}
              {isBypass && (
                <span
                  className="inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] leading-none font-bold"
                  style={{
                    background: 'color-mix(in srgb, var(--heat) 12%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--heat) 38%, var(--border))',
                    color: 'var(--heat)',
                  }}
                >
                  Bypass
                </span>
              )}
              {!isMonitor && !stale && !zone.windowOpen && zone.windowDetected && (
                <span
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] leading-none font-bold"
                  style={{
                    background: 'color-mix(in srgb, var(--warn) 14%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--warn) 55%, var(--border))',
                    color: 'var(--warn)',
                  }}
                  title="Fereastră deschisă detectată (alertă)"
                >
                  <Wind className="h-2.5 w-2.5" strokeWidth={2.2} aria-hidden="true" />
                  Geam
                </span>
              )}
            </h3>
            <AutoScrollText
              className={`font-mono-tabular mt-0.5 text-[11.5px] leading-snug sm:text-xs ${
                strongStatusText ? 'font-semibold' : 'font-medium'
              }`}
              style={{ color: statusColor }}
              title={statusText}
            >
              {statusText}
            </AutoScrollText>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div className="flex flex-col items-end leading-none">
            <div
              className="sh-display-num text-[28px] leading-none font-bold sm:text-[34px]"
              style={{ color: stale || (!zone.enabled && !isBypass) ? 'var(--muted)' : undefined }}
            >
              {tempDisplay}
              <span className="ml-0.5 align-top text-sm sm:text-base" style={{ color: 'var(--muted)' }}>
                °
              </span>
            </div>
            {!stale && zone.humidity > 0 && (
              <span
                className="font-mono-tabular mt-1 inline-flex items-center gap-0.5 text-[10.5px] leading-none font-medium"
                style={{ color: 'var(--muted)' }}
                title="Umiditate relativă"
              >
                <Droplets className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                {Math.round(zone.humidity)}%
              </span>
            )}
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
          className="sh-wall-zone-body relative z-10 flex flex-col gap-3 border-t px-3 pt-3 pb-3.5 sm:px-4"
          style={{ borderColor: 'var(--border)' }}
        >
          {/* Expanded controls: runtime + discreet power on the left, target stepper on the right */}
          <div className="sh-wall-zone-ctl flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col items-start gap-1 text-[11.5px]">
              {!isMonitor && (
                <AutoScrollText style={{ color: 'var(--muted)' }}>
                  Activ azi:{' '}
                  <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                    {formatDurationRo(zone.runtimeTodaySec)}
                  </strong>
                </AutoScrollText>
              )}
              {isMonitor && (
                <span style={{ color: 'var(--muted)' }}>
                  Zonă pasivă — doar monitorizare temperatură și umiditate.
                </span>
              )}
              <div className="flex flex-wrap items-center gap-2.5">
                {onToggleEnabled && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={zone.enabled}
                    disabled={stale}
                    onClick={onToggleEnabled}
                    title={
                      isBypass
                        ? (zone.enabled ? 'Oprește cererea proprie către centrală' : 'Activează cererea proprie către centrală')
                        : (zone.enabled ? 'Oprește zona (ignoră programul orar până la repornire)' : 'Pornește zona și revino la programul orar')
                    }
                    aria-label={zone.enabled ? `Dezactivează zona ${zone.name}` : `Activează zona ${zone.name}`}
                    className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-40"
                    style={{
                      background: zone.enabled
                        ? 'var(--elev)'
                        : 'color-mix(in srgb, var(--tint) 14%, var(--elev))',
                      borderColor: zone.enabled ? 'var(--border)' : 'var(--tint)',
                      color: zone.enabled ? 'var(--fg)' : 'var(--tint-text)',
                    }}
                  >
                    {zone.enabled ? (
                      <PowerOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Power className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>
                      {isBypass
                        ? (zone.enabled ? 'Oprește cererea' : 'Cere căldură')
                        : (zone.enabled ? 'Oprește zona' : 'Pornește zona')}
                    </span>
                  </button>
                )}
                {!isMonitor && zone.isBoost && (
                  <button
                    type="button"
                    onClick={onClearBoost}
                    disabled={stale}
                    aria-label={`Revino la program, ${zone.scheduleTarget.toFixed(1)} grade, pentru ${zone.name}`}
                    className="inline-flex min-h-[28px] items-center gap-1 font-semibold hover:opacity-80 disabled:opacity-45"
                    style={{ color: 'var(--heat)' }}
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="font-mono-tabular">{zone.scheduleTarget.toFixed(1)}°</span>
                  </button>
                )}
              </div>
            </div>

            {!isMonitor && (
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
            )}
          </div>

          {/* Open Window Radar Alert Banner (alert-only on floor heating until delay expires, or paused) */}
          {(zone.windowOpen || zone.windowDetected) && (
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
                    {zone.windowOpen ? 'Fereastră deschisă detectată' : 'Fereastră deschisă (alertă)'}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                    {zone.windowOpen
                      ? `Circuitul ${zone.name} în pauză (${formatMmSs(zone.windowPauseRemainingSec)})`
                      : `Vana rămâne deschisă · pauză în ${formatMmSs(zone.windowPauseRemainingSec)}`}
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
                {zone.windowOpen ? 'Reia încălzirea' : 'Închide alerta'}
              </button>
            </div>
          )}

          {!zone.windowOpen && !zone.windowDetected && (zone.lastWindowEpoch ?? 0) > 1700000000 && (() => {
            const d = new Date((zone.lastWindowEpoch ?? 0) * 1000);
            const now = new Date();
            const sameDay =
              d.getFullYear() === now.getFullYear() &&
              d.getMonth() === now.getMonth() &&
              d.getDate() === now.getDate();
            const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            const dayLabel = sameDay
              ? `azi ${hm}`
              : `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
            const durSec = zone.lastWindowDurationSec ?? 0;
            const durText = durSec >= 60 ? `${Math.round(durSec / 60)} min` : durSec > 0 ? `${durSec}s` : '';
            return (
              <div
                className="flex items-center gap-2 rounded-[10px] border px-2.5 py-1.5 text-[11px]"
                style={{
                  background: 'var(--elev)',
                  borderColor: 'var(--border)',
                  color: 'var(--muted)',
                }}
              >
                <Wind className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warn)' }} aria-hidden="true" />
                <AutoScrollText className="font-mono-tabular min-w-0 flex-1">
                  Ultima fereastră deschisă: <strong style={{ color: 'var(--fg)' }}>{dayLabel}</strong>
                  {durText ? ` · pauză ${durText}` : ''}
                </AutoScrollText>
              </div>
            );
          })()}

          {/* Integrated 24h Zone Mini Chart (collapsed until tapped) */}
          <div>
            <div className="flex items-center justify-center text-[11.5px]">
              <button
                type="button"
                onClick={() => setChartOpen((o) => !o)}
                aria-expanded={chartOpen}
                className="inline-flex min-h-[30px] items-center gap-1 font-semibold transition-opacity hover:opacity-80"
                style={{ color: chartOpen ? 'var(--fg)' : 'var(--muted)' }}
              >
                <span>Grafic 24 h</span>
                {chartOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
            {chartOpen && (
              <div className="mt-2">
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
                    <i
                      className="inline-block h-2.5 w-1.5 rounded-[1.5px]"
                      style={{ background: 'color-mix(in srgb, var(--heat) 62%, transparent)' }}
                    />
                    Activ %
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

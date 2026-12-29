import React, { useState } from 'react';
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
  PowerOff,
  Radio,
  RotateCcw,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  computeHeatUpEta,
  formatEtaRo,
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

type StatusIconKind = 'flame' | 'wind' | 'alert' | 'acquiring' | 'snow' | 'clock' | 'check' | 'off';

function getStatusVisual(zone: ZoneState, sensorAcquiring = false): { accentVar: string; icon: StatusIconKind } {
  if (zone.frostActive) return { accentVar: 'var(--frost)', icon: 'snow' };
  if (!zone.enabled) return { accentVar: 'var(--muted)', icon: 'off' };
  if (!zone.sensorOnline) {
    return sensorAcquiring
      ? { accentVar: 'var(--ok)', icon: 'acquiring' }
      : { accentVar: 'var(--danger)', icon: 'alert' };
  }
  if (zone.windowOpen) return { accentVar: 'var(--warn)', icon: 'wind' };
  if (zone.valveOpen) return { accentVar: 'var(--heat)', icon: 'flame' };
  return { accentVar: 'var(--idle)', icon: zone.targetTemp - zone.currentTemp > 0.05 ? 'clock' : 'check' };
}

const STATUS_ICONS = {
  flame: Flame,
  wind: Wind,
  alert: AlertTriangle,
  acquiring: Radio,
  snow: Snowflake,
  clock: Clock,
  check: Check,
  off: PowerOff,
};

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
  const tempValid = zone.sensorOnline && zone.currentTemp > 1;
  const tempDisplay = tempValid ? zone.currentTemp.toFixed(1) : '--.-';
  const vis = getStatusVisual(zone, sensorAcquiring);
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

  const delta = Math.round((zone.targetTemp - zone.currentTemp) * 10) / 10;
  const isActivelyHeating = !stale && zone.enabled && (zone.frostActive || (zone.valveOpen && zone.duty > 0));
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
    } else if (delta > 0 && startHm) {
      ringFillPct = Math.max(8, dutyPct);
    }
  }
  const ringCircumference = 135.09;
  const ringDashOffset = ringCircumference * (1 - ringFillPct / 100);
  const showLoadingTip = isActivelyHeating && ringFillPct > 0 && ringFillPct < 100;
  const isRingFullHeat = isActivelyHeating && ringFillPct >= 100;
  const tipAngle = (ringFillPct / 100) * Math.PI * 2;
  const tipX = 24 + 21.5 * Math.cos(tipAngle);
  const tipY = 24 + 21.5 * Math.sin(tipAngle);
  const steadyTone = !isActivelyHeating && !zone.frostActive && !zone.windowOpen && zone.sensorOnline;
  const statusColor = stale || !zone.enabled ? 'var(--muted)' : noEffectActive ? 'var(--warn)' : steadyTone ? 'var(--idle)' : vis.accentVar;
  let statusText = 'Temperatură atinsă';
  if (stale) statusText = 'Ultima stare cunoscută';
  else if (zone.frostActive) statusText = 'Protecție anti-îngheț';
  else if (!zone.enabled) statusText = 'Zonă dezactivată';
  else if (!zone.sensorOnline) {
    statusText = sensorAcquiring
      ? 'Se achiziționează datele senzorului…'
      : 'Senzor fără semnal · regim de rezervă';
  }
  else if (noEffectActive) statusText = 'Fără efect termic · fail-safe 20% (re-evaluare la 6h)';
  else if (zone.windowOpen) statusText = `Fereastră deschisă · ${formatMmSs(zone.windowPauseRemainingSec)}`;
  else if (zone.valveOpen) {
    if (eta.needed && (dutyPct >= 95 || (remOnMin !== null && eta.minutes > remOnMin + 5))) {
      statusText = eta.stagnating
        ? `Încălzește · creștere lentă (${formatEtaRo(eta.minutes)})`
        : `Încălzește · ${formatEtaRo(eta.minutes)} până la țintă`;
    } else if (remOnMin !== null) {
      statusText = `Încălzește · încă ~${remOnMin} min`;
    } else {
      statusText = 'Încălzește';
    }
  }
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
        aria-label={`${zone.name}, ${tempValid ? `${tempDisplay} grade Celsius` : sensorAcquiring ? 'se achiziționează datele' : 'senzor indisponibil'}, ${statusText}`}
        className="sh-wall-zone-btn sh-spring-tap relative z-10 flex w-full flex-col gap-1.5 px-3 py-3 text-left sm:px-4"
      >
        <div className="flex w-full items-center justify-between gap-2 sm:gap-3">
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
                fill={isActivelyHeating ? 'color-mix(in srgb, var(--heat) 10%, var(--surface))' : 'var(--elev)'}
                fillOpacity={isActivelyHeating ? '1' : '0.5'}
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
                  strokeWidth={isRingFullHeat ? '3.8' : '3.5'}
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  className={isRingFullHeat ? 'sh-ring-full-glow' : sensorAcquiring ? 'sh-ota-spin' : undefined}
                  style={
                    sensorAcquiring
                      ? {
                          transformOrigin: '24px 24px',
                          animationDuration: '1800ms',
                          transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                        }
                      : { transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)' }
                  }
                />
              )}
              {showLoadingTip && (
                <>
                  <circle
                    cx={tipX}
                    cy={tipY}
                    r="4.4"
                    fill={vis.accentVar}
                    className="sh-ring-dot-halo"
                  />
                  <circle
                    cx={tipX}
                    cy={tipY}
                    r="2.4"
                    fill="#fff"
                    stroke={vis.accentVar}
                    strokeWidth="1.2"
                  />
                </>
              )}
            </svg>

            <span
              className={`relative z-10 flex ${isRingFullHeat ? 'sh-ring-full-icon' : sensorAcquiring ? 'animate-pulse' : ''}`}
              style={{ color: statusColor }}
            >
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
            {((!stale && zone.humidity > 0) || isActivelyHeating) && (
              <div className="font-mono-tabular mt-0.5 truncate text-[11px]" style={{ color: 'var(--muted)' }}>
                {!stale && zone.humidity > 0 && `Umiditate ${Math.round(zone.humidity)}%`}
                {!stale && zone.humidity > 0 && isActivelyHeating && ' · '}
                {isActivelyHeating && `Ciclu ${dutyPct}%`}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div
            className="sh-display-num text-[30px] font-bold sm:text-[36px]"
            style={{ color: stale || !zone.enabled ? 'var(--muted)' : undefined }}
          >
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
        </div>
        <div
          className="font-mono-tabular w-full text-center text-xs leading-snug font-semibold sm:text-[12.5px]"
          style={{ color: statusColor }}
        >
          {statusText}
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
              <span className="truncate" style={{ color: 'var(--muted)' }}>
                Azi:{' '}
                <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                  {formatDurationRo(zone.runtimeTodaySec)}
                </strong>
              </span>
              <div className="flex flex-wrap items-center gap-2.5">
                {onToggleEnabled && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={zone.enabled}
                    disabled={stale}
                    onClick={onToggleEnabled}
                    title={zone.enabled ? 'Dezactivează zona' : 'Activează zona'}
                    aria-label={zone.enabled ? `Dezactivează zona ${zone.name}` : `Activează zona ${zone.name}`}
                    className="inline-flex min-h-[28px] items-center gap-1 font-semibold transition-opacity hover:opacity-100 disabled:opacity-40"
                    style={{ color: zone.enabled ? 'var(--muted)' : 'var(--tint-text)', opacity: zone.enabled ? 0.85 : 1 }}
                  >
                    {zone.enabled ? (
                      <PowerOff className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Power className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>{zone.enabled ? 'Oprește zona' : 'Pornește zona'}</span>
                  </button>
                )}
                {zone.isBoost && (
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
                <span className="font-mono-tabular truncate">
                  Ultima fereastră deschisă: <strong style={{ color: 'var(--fg)' }}>{dayLabel}</strong>
                  {durText ? ` · pauză ${durText}` : ''}
                </span>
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
                      className="inline-block h-2 w-3 rounded-t-full border-t"
                      style={{ background: 'color-mix(in srgb, var(--heat) 32%, transparent)', borderColor: 'var(--heat)' }}
                    />
                    Încălzire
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

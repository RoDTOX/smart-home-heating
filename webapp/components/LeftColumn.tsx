import React, { useState } from 'react';
import {
  ChevronDown,
  Clock,
  Cloud,
  CloudFog,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Flame,
  Fuel,
  Gauge,
  MapPin,
  Moon,
  PauseCircle,
  RefreshCw,
  Sun,
  Timer,
  Wind,
} from 'lucide-react';
import { formatDurationRo, formatMmSs } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';
import { GasConsumptionChart } from './Charts';

interface LeftColumnProps {
  state: HeatingSystemState;
  clockHm: string;
  clockSs: string;
  dateRo: string;
  isMeteoLive: boolean;
  onRefreshWeather: () => void;
  onSelectWeatherScene: (code: number, temp: number, isDay: boolean) => void;
  onOpenGasModal: () => void;
}

const WMO_RO: Record<number, string> = {
  0: 'Senin',
  1: 'Mai mult senin',
  2: 'Parțial noros',
  3: 'Noros',
  45: 'Ceață',
  48: 'Ceață densă',
  61: 'Ploaie',
  71: 'Ninsoare',
};

const METEO_PRESETS: Array<{ code: number; label: string; temp: number; isDay: boolean }> = [
  { code: 0, label: 'Soare', temp: 9.4, isDay: true },
  { code: 2, label: 'Nori', temp: 5.2, isDay: true },
  { code: 45, label: 'Ceață', temp: 2.8, isDay: true },
  { code: 61, label: 'Ploaie', temp: 3.6, isDay: true },
  { code: 71, label: 'Ninsoare', temp: -1.5, isDay: true },
];

function WeatherIcon({ code, isDay, className }: { code: number; isDay: boolean; className?: string }) {
  if (code === 0) {
    return isDay ? (
      <Sun className={className} style={{ color: 'var(--warn)' }} aria-hidden="true" />
    ) : (
      <Moon className={className} style={{ color: 'var(--idle)' }} aria-hidden="true" />
    );
  }
  if (code <= 2) {
    return isDay ? (
      <CloudSun className={className} style={{ color: 'var(--warn)' }} aria-hidden="true" />
    ) : (
      <Moon className={className} style={{ color: 'var(--idle)' }} aria-hidden="true" />
    );
  }
  if (code === 45 || code === 48) {
    return <CloudFog className={className} style={{ color: 'var(--muted)' }} aria-hidden="true" />;
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain className={className} style={{ color: 'var(--idle)' }} aria-hidden="true" />;
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <CloudSnow className={className} style={{ color: 'var(--frost)' }} aria-hidden="true" />;
  }
  return <Cloud className={className} style={{ color: 'var(--muted)' }} aria-hidden="true" />;
}

export const LeftColumn: React.FC<LeftColumnProps> = ({
  state,
  clockHm,
  clockSs,
  dateRo,
  isMeteoLive,
  onRefreshWeather,
  onSelectWeatherScene,
  onOpenGasModal,
}) => {
  const [gasMetric, setGasMetric] = useState<'cost' | 'm3'>('cost');
  const [gasRange, setGasRange] = useState<'days' | 'months'>('days');
  const [billingDay, setBillingDay] = useState<number>(() => {
    const remote = Number(state.params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) return remote;
    try {
      const saved = Number(localStorage.getItem('shh-billing-day'));
      return Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1;
    } catch {
      return 1;
    }
  });

  React.useEffect(() => {
    const remote = Number(state.params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) {
      setBillingDay(remote);
      try {
        localStorage.setItem('shh-billing-day', String(remote));
      } catch {
        // ignore
      }
    }
  }, [state.params.gasBillingDay]);

  React.useEffect(() => {
    const syncBillingDay = () => {
      try {
        const saved = Number(localStorage.getItem('shh-billing-day'));
        if (Number.isFinite(saved) && saved >= 1 && saved <= 28) setBillingDay(saved);
      } catch {
        // ignore
      }
    };
    window.addEventListener('shh-billing-day-change', syncBillingDay);
    window.addEventListener('storage', syncBillingDay);
    return () => {
      window.removeEventListener('shh-billing-day-change', syncBillingDay);
      window.removeEventListener('storage', syncBillingDay);
    };
  }, []);
  const [weatherOpen, setWeatherOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('shh-ui-weather-open');
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return typeof window !== 'undefined' && window.innerWidth >= 720 && window.innerHeight > 440;
  });
  const [gasOpen, setGasOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('shh-ui-gas-open');
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return typeof window !== 'undefined' && window.innerWidth >= 720 && window.innerHeight > 440;
  });
  React.useEffect(() => {
    try {
      localStorage.setItem('shh-ui-weather-open', weatherOpen ? '1' : '0');
    } catch {
      // ignore
    }
  }, [weatherOpen]);
  React.useEffect(() => {
    try {
      localStorage.setItem('shh-ui-gas-open', gasOpen ? '1' : '0');
    } catch {
      // ignore
    }
  }, [gasOpen]);
  const { weather, boiler, gas } = state;

  // Compute consumption since the last billing day (strict reset at billingDay)
  const billingM3 = React.useMemo(() => {
    if (billingDay === 1) {
      return gas.monthM3;
    }
    const now = new Date();
    const startDate =
      now.getDate() >= billingDay
        ? new Date(now.getFullYear(), now.getMonth(), billingDay, 0, 0, 0)
        : new Date(now.getFullYear(), now.getMonth() - 1, billingDay, 0, 0, 0);
    const startEpoch = Math.floor(startDate.getTime() / 1000);
    const sorted = [...gas.readings].sort((a, b) => a.time - b.time);
    if (gas.estimatedIndex && sorted.length > 0) {
      const before = [...sorted].reverse().find((r) => r.time <= startEpoch);
      const after = sorted.find((r) => r.time > startEpoch);
      if (before && after && after.time > before.time) {
        const frac = (startEpoch - before.time) / (after.time - before.time);
        const startIdx = before.index + frac * (after.index - before.index);
        return Math.max(0, Number((gas.estimatedIndex - startIdx).toFixed(2)));
      }
      if (after) {
        return Math.max(0, Number((gas.estimatedIndex - after.index).toFixed(2)));
      }
    }
    // No reading covering the billing reset date yet: sum daily entries from billingDay onward
    if (Array.isArray(gas.dailyHistory) && gas.dailyHistory.length > 0) {
      const daysElapsed = Math.max(
        1,
        Math.floor((now.getTime() - startDate.getTime()) / 86400000) + 1,
      );
      const recent = gas.dailyHistory.slice(-daysElapsed);
      const sum = recent.reduce((acc, d) => acc + (Number.isFinite(d.m3) ? d.m3 : 0), 0);
      return Math.max(0, Number(sum.toFixed(2)));
    }
    return 0;
  }, [billingDay, gas.dailyHistory, gas.estimatedIndex, gas.monthM3, gas.readings]);

  const guardLabel =
    boiler.interlockRemainingSec > 0
      ? 'Deschidere vane'
      : boiler.antiCycleRemainingSec > 0
        ? boiler.on
          ? 'Timp min. pornire'
          : 'Pauză min. arzător'
        : boiler.overrunRemainingSec > 0
          ? 'Post-circulare'
          : '';

  const guardValue =
    boiler.interlockRemainingSec > 0
      ? formatMmSs(boiler.interlockRemainingSec)
      : boiler.antiCycleRemainingSec > 0
        ? formatMmSs(boiler.antiCycleRemainingSec)
        : boiler.overrunRemainingSec > 0
          ? formatMmSs(boiler.overrunRemainingSec)
          : '';

  const anyValveOpen = state.zones.some((z) => z.valveOpen);
  const hasActiveGuard =
    boiler.interlockRemainingSec > 0 ||
    boiler.antiCycleRemainingSec > 0 ||
    boiler.overrunRemainingSec > 0;

  const formatClockAfterSec = (sec: number) => {
    const d = new Date(Date.now() + sec * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  let tpiTimingLabel = '';
  let tpiTimingValue = '';
  let tpiTimingSub = '';
  let tpiTimingTitle = '';
  if (boiler.autoMode) {
    if (boiler.on) {
      const activeZones = state.zones.filter(
        (z) =>
          z.valveOpen &&
          (z.tpiOnTimeSec ?? 0) > 0 &&
          z.tpiCycleElapsedSec !== undefined &&
          z.tpiCycleElapsedSec < (z.tpiOnTimeSec ?? 0),
      );
      if (activeZones.length > 0) {
        const hasContinuous = activeZones.some((z) => z.duty >= 0.995);
        const maxSec = Math.max(
          ...activeZones.map((z) => (z.tpiOnTimeSec ?? 0) - (z.tpiCycleElapsedSec ?? 0)),
        );
        const remMin = Math.max(1, Math.ceil(maxSec / 60));
        tpiTimingLabel = 'Mai funcționează';
        tpiTimingValue = hasContinuous && remMin >= 55 ? '>60 min' : `~${remMin} min`;
        tpiTimingSub = hasContinuous ? 'continuu' : `până la ${formatClockAfterSec(maxSec)}`;
        tpiTimingTitle = hasContinuous
          ? 'Recuperare continuă până la atingerea țintei'
          : `Oprire estimată la ${formatClockAfterSec(maxSec)}`;
      }
    } else {
      const waitingZones = state.zones
        .filter(
          (z) =>
            z.enabled &&
            !z.valveOpen &&
            z.duty > 0 &&
            z.tpiCycleElapsedSec !== undefined &&
            z.tpiCycleElapsedSec < 3600,
        )
        .map((z) => ({
          waitSec: 3600 - (z.tpiCycleElapsedSec ?? 0),
          estDurMin: Math.max(10, Math.round(z.duty * 60)),
          continuous: z.duty >= 0.995,
        }));
      if (waitingZones.length > 0) {
        waitingZones.sort((a, b) => a.waitSec - b.waitSec);
        const next = waitingZones[0];
        const waitMin = Math.max(1, Math.ceil(next.waitSec / 60));
        const durText = next.continuous ? '>60 min' : `~${next.estDurMin} min`;
        tpiTimingLabel = 'Următoarea pornire';
        tpiTimingValue = `în ${waitMin} min`;
        tpiTimingSub = `pt. ${durText}`;
        tpiTimingTitle = `Estimare pornire la ${formatClockAfterSec(next.waitSec)}, durată ${durText}`;
      }
    }
  }

  return (
    <div className="sh-wall-gap flex min-w-0 flex-col gap-3 md:gap-4">
      {/* System Clock + Quick Outdoor Summary */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Ceas sistem și temperatură exterioară">
        <button
          type="button"
          onClick={() => setWeatherOpen((v) => !v)}
          aria-expanded={weatherOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          {!weatherOpen ? (
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span className="font-mono-tabular font-bold">{clockHm}</span>
              <span style={{ color: 'var(--muted)' }}>·</span>
              <span className="truncate font-medium" style={{ color: 'var(--muted)' }}>
                Afară <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>{weather.temp.toFixed(1)}°C</strong> · {WMO_RO[weather.code] ?? 'Variabil'}
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold" style={{ color: 'var(--muted)' }}>
              <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span className="truncate">Ora sistem · {weather.city}</span>
            </div>
          )}
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${weatherOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </button>

        {weatherOpen && (
          <>
            <div className="sh-wall-mt mt-3 flex items-start justify-between gap-3">
              <div>
                <div className="sh-display-num flex items-baseline gap-1.5">
                  <span className="text-[28px] font-bold sm:text-[30px]">{clockHm}</span>
                  <span className="font-mono-tabular text-sm font-medium" style={{ color: 'var(--muted)' }}>
                    {clockSs}
                  </span>
                </div>
                <div className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                  {dateRo}
                </div>
              </div>

              <div className="text-right">
                <div className="sh-display-num text-[26px] font-bold sm:text-[28px]">
                  {weather.temp.toFixed(1)}°C
                </div>
                <div className="mt-1 flex items-center justify-end gap-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                  <MapPin className="h-3 w-3 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
                  <span>
                    {WMO_RO[weather.code] ?? 'Variabil'}
                    {weather.forecast2h !== undefined ? ` · +2h: ${weather.forecast2h.toFixed(1)}°` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Weather details & 4-day forecast */}
            <div className="sh-wall-mt sh-wall-pt mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <div className="flex items-center gap-3">
                  <span className="font-mono-tabular inline-flex items-center gap-1">
                    <Droplets className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    {weather.hum}%
                  </span>
                  <span className="font-mono-tabular inline-flex items-center gap-1">
                    <Wind className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    {weather.wind} km/h
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onRefreshWeather}
                  aria-label="Actualizează datele meteo"
                  className="sh-spring-tap flex h-7 w-7 items-center justify-center rounded-[8px] transition-opacity hover:opacity-85"
                  style={{ background: 'var(--elev)', color: 'var(--fg)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>

              {weather.forecast.length > 0 && (
                <div className="sh-wall-mt mt-3 grid grid-cols-4 gap-2">
                  {weather.forecast.map((d) => (
                    <div
                      key={d.day}
                      className="flex flex-col items-center rounded-[12px] py-1.5 text-center"
                      style={{ background: 'var(--elev)' }}
                    >
                      <span className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                        {d.day}
                      </span>
                      <WeatherIcon code={d.code} isDay className="my-1 h-4 w-4" />
                      <div className="font-mono-tabular text-[11px] font-semibold">
                        {d.hi}°{' '}
                        <span className="font-normal" style={{ color: 'var(--muted)' }}>
                          {d.lo}°
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Boiler Status Card */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Stare centrală termică">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border"
              style={{
                background: 'var(--elev)',
                borderColor: boiler.on ? 'var(--heat)' : 'var(--border)',
                color: boiler.on ? 'var(--heat)' : 'var(--idle)',
              }}
            >
              {boiler.on ? (
                <Flame className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              ) : anyValveOpen || hasActiveGuard ? (
                <Clock className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <PauseCircle className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 leading-snug">
              <div className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                Centrală termică
              </div>
              <div
                className="truncate text-base leading-tight font-bold tracking-[-0.015em]"
                style={{
                  color: boiler.on ? 'var(--heat)' : anyValveOpen || hasActiveGuard ? 'var(--warn)' : 'var(--fg)',
                }}
              >
                {boiler.on
                  ? 'Încălzește'
                  : boiler.interlockRemainingSec > 0
                    ? 'Se deschid circuitele'
                    : boiler.antiCycleRemainingSec > 0
                      ? 'Pauză protecție'
                      : boiler.overrunRemainingSec > 0
                        ? 'Post-circulare pompă'
                        : anyValveOpen
                          ? 'Se pregătește pornirea'
                          : 'Oprită'}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                <span className="truncate">{boiler.autoMode ? 'Automat' : 'Manual'}</span>
                {hasActiveGuard ? (
                  <span
                    className="font-mono-tabular whitespace-nowrap text-[10px] opacity-80"
                    title={
                      boiler.on
                        ? 'Protecție centrală: rămâne pornită minim 3 min'
                        : 'Protecție centrală activă'
                    }
                  >
                    · {guardLabel.toLowerCase()} ({guardValue})
                  </span>
                ) : (
                  !boiler.on &&
                  anyValveOpen && (
                    <span className="whitespace-nowrap text-[10px] opacity-80">
                      · deschidere circuite
                    </span>
                  )
                )}
              </div>
            </div>
          </div>

          {tpiTimingLabel && (
            <div
              className="shrink-0 rounded-[10px] px-2.5 py-1.5 text-right"
              style={{ background: 'var(--elev)' }}
              title={tpiTimingTitle}
            >
              <div
                className="flex items-center justify-end gap-1 text-[10px] leading-tight whitespace-nowrap"
                style={{ color: 'var(--muted)' }}
              >
                <Timer className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{tpiTimingLabel}</span>
              </div>
              <div
                className="font-mono-tabular mt-0.5 text-xs leading-tight font-bold whitespace-nowrap"
                style={{ color: boiler.on ? 'var(--heat)' : 'var(--fg)' }}
              >
                {tpiTimingValue}
              </div>
              {tpiTimingSub && (
                <div
                  className="font-mono-tabular text-[10.5px] leading-tight font-medium whitespace-nowrap"
                  style={{ color: 'var(--muted)' }}
                >
                  {tpiTimingSub}
                </div>
              )}
            </div>
          )}
        </div>

        <div
          className="sh-wall-mt sh-wall-pt mt-3 flex items-center justify-between gap-4 border-t pt-3"
          style={{ borderColor: 'var(--border)' }}
        >
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
              Pornită azi
            </div>
            <div className="font-mono-tabular mt-0.5 text-xs font-bold">
              {formatDurationRo(boiler.todaySec)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
              Ieri
            </div>
            <div className="font-mono-tabular mt-0.5 text-xs font-bold">
              {formatDurationRo(boiler.yesterdaySec)}
            </div>
          </div>
        </div>
      </section>

      {/* Streamlined Gas Consumption & Cost Card */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Consum gaz și cost în Lei">
        <button
          type="button"
          onClick={() => setGasOpen((v) => !v)}
          aria-expanded={gasOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold whitespace-nowrap">
              <Fuel className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Consum gaz</span>
            </h2>
            {!gasOpen && (
              <span
                className="font-mono-tabular text-right text-[11px] font-semibold whitespace-nowrap sm:text-xs"
                style={{ color: 'var(--muted)' }}
              >
                {gasMetric === 'cost' ? (
                  <>
                    <span>Azi </span>
                    <strong style={{ color: 'var(--fg)' }}>
                      {(gas.todayM3 * gas.pricePerM3).toFixed(1)} Lei
                    </strong>
                    <span className="mx-1">·</span>
                    <span>Factură {(billingM3 * gas.pricePerM3).toFixed(0)} Lei</span>
                  </>
                ) : (
                  <>
                    <span>Azi </span>
                    <strong style={{ color: 'var(--fg)' }}>{gas.todayM3.toFixed(2)} m³</strong>
                    <span className="mx-1">·</span>
                    <span>Factură {billingM3.toFixed(1)} m³</span>
                  </>
                )}
              </span>
            )}
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${gasOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </button>

        {gasOpen && (
          <>
            {/* Hero Metric + Compact Range/Unit Switchers */}
            <div className="sh-wall-mt mt-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  Factură curentă {billingDay > 1 ? `(din ${billingDay})` : ''}
                </div>
                <div className="sh-display-num mt-0.5 text-2xl font-bold">
                  {gasMetric === 'cost'
                    ? `${(billingM3 * gas.pricePerM3).toFixed(0)} Lei`
                    : `${billingM3.toFixed(1)} m³`}
                </div>
                {(gas.estimatedIndex ?? 0) > 0 && (
                  <div className="font-mono-tabular mt-0.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    Index estimat: ~{Math.round(gas.estimatedIndex ?? 0)} m³
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-1.5">
                  {gas.monthlyHistory && gas.monthlyHistory.length > 0 && (
                    <div
                      role="group"
                      aria-label="Interval grafic consum gaz"
                      className="flex items-center gap-0.5 rounded-[10px] p-0.5"
                      style={{ background: 'var(--elev)' }}
                    >
                      <button
                        type="button"
                        aria-pressed={gasRange === 'days'}
                        onClick={() => setGasRange('days')}
                        className="sh-spring-tap rounded-[8px] px-2 py-0.5 text-[11px] font-semibold"
                        style={
                          gasRange === 'days'
                            ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                            : { color: 'var(--muted)' }
                        }
                      >
                        Zile
                      </button>
                      <button
                        type="button"
                        aria-pressed={gasRange === 'months'}
                        onClick={() => setGasRange('months')}
                        className="sh-spring-tap rounded-[8px] px-2 py-0.5 text-[11px] font-semibold"
                        style={
                          gasRange === 'months'
                            ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                            : { color: 'var(--muted)' }
                        }
                      >
                        Luni
                      </button>
                    </div>
                  )}
                  <div
                    role="group"
                    aria-label="Unitate grafic consum gaz"
                    className="flex items-center gap-0.5 rounded-[10px] p-0.5"
                    style={{ background: 'var(--elev)' }}
                  >
                    <button
                      type="button"
                      aria-pressed={gasMetric === 'cost'}
                      onClick={() => setGasMetric('cost')}
                      className="sh-spring-tap rounded-[8px] px-2 py-0.5 text-[11px] font-semibold"
                      style={
                        gasMetric === 'cost'
                          ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      Lei
                    </button>
                    <button
                      type="button"
                      aria-pressed={gasMetric === 'm3'}
                      onClick={() => setGasMetric('m3')}
                      className="sh-spring-tap rounded-[8px] px-2 py-0.5 text-[11px] font-semibold"
                      style={
                        gasMetric === 'm3'
                          ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      m³
                    </button>
                  </div>
                </div>
                <div className="font-mono-tabular text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                  Ieri{' '}
                  {gasMetric === 'cost'
                    ? `${(gas.yesterdayM3 * gas.pricePerM3).toFixed(2)} Lei`
                    : `${gas.yesterdayM3.toFixed(2)} m³`}
                </div>
              </div>
            </div>

            {/* Gas Consumption / Cost Bar Chart + Estimated Index Curve */}
            <div className="sh-wall-mt mt-3">
              <GasConsumptionChart
                dailyHistory={
                  gasRange === 'months' && gas.monthlyHistory && gas.monthlyHistory.length > 0
                    ? gas.monthlyHistory
                    : gas.dailyHistory
                }
                pricePerM3={gas.pricePerM3}
                metric={gasMetric}
                estimatedIndex={gas.estimatedIndex}
              />
            </div>

            {/* DHW (ACM) Split + Citire index on clean single-line bottom strip */}
            <div
              className="sh-wall-mt sh-wall-pt mt-3 flex flex-nowrap items-center justify-between gap-2 border-t pt-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="min-w-0 truncate text-[11px]">
                <span style={{ color: 'var(--muted)' }}>ACM: </span>
                <strong className="font-mono-tabular" style={{ color: 'var(--idle)' }}>
                  {(gas.todayDhwM3 ?? 0).toFixed(2)} m³
                </strong>
                <span className="font-mono-tabular hidden xl:inline" style={{ color: 'var(--muted)' }}>
                  {' '}· {(gas.dhwTotalM3 ?? 0).toFixed(2)} total
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenGasModal}
                className="sh-spring-tap inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11.5px] font-semibold hover:opacity-90"
                style={{ background: 'var(--elev)', color: 'var(--fg)' }}
              >
                <Gauge className="h-3.5 w-3.5" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>Citire index</span>
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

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
    try {
      const saved = Number(localStorage.getItem('shh-billing-day'));
      return Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [weatherOpen, setWeatherOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const [gasOpen, setGasOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const { weather, boiler, gas } = state;

  // Compute consumption since the last billing day (if readings span that date)
  const billingM3 = React.useMemo(() => {
    if (billingDay === 1 || !gas.estimatedIndex || gas.readings.length === 0) {
      return gas.monthM3;
    }
    const now = new Date();
    const startDate =
      now.getDate() >= billingDay
        ? new Date(now.getFullYear(), now.getMonth(), billingDay, 0, 0, 0)
        : new Date(now.getFullYear(), now.getMonth() - 1, billingDay, 0, 0, 0);
    const startEpoch = Math.floor(startDate.getTime() / 1000);
    const sorted = [...gas.readings].sort((a, b) => a.time - b.time);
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
    return gas.monthM3;
  }, [billingDay, gas.estimatedIndex, gas.monthM3, gas.readings]);

  const guardLabel =
    boiler.interlockRemainingSec > 0
      ? 'Deschidere vane'
      : boiler.antiCycleRemainingSec > 0
        ? boiler.on
          ? 'Ardere minimă'
          : 'Pauză protecție'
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
  if (boiler.autoMode) {
    if (boiler.on) {
      const remOn = state.zones
        .filter(
          (z) =>
            z.valveOpen &&
            (z.tpiOnTimeSec ?? 0) > 0 &&
            z.tpiCycleElapsedSec !== undefined &&
            z.tpiCycleElapsedSec < (z.tpiOnTimeSec ?? 0),
        )
        .map((z) => (z.tpiOnTimeSec ?? 0) - (z.tpiCycleElapsedSec ?? 0));
      if (remOn.length > 0) {
        const maxSec = Math.max(...remOn);
        tpiTimingLabel = 'Oprire TPI estimată';
        tpiTimingValue = `~${Math.max(1, Math.ceil(maxSec / 60))} min (la ${formatClockAfterSec(maxSec)})`;
      }
    } else {
      const remOff = state.zones
        .filter(
          (z) =>
            z.enabled &&
            !z.valveOpen &&
            z.duty > 0 &&
            z.tpiCycleElapsedSec !== undefined &&
            z.tpiCycleElapsedSec < 3600,
        )
        .map((z) => 3600 - (z.tpiCycleElapsedSec ?? 0));
      if (remOff.length > 0) {
        const minSec = Math.min(...remOff);
        tpiTimingLabel = 'Următoarea pornire TPI';
        tpiTimingValue = `~${Math.max(1, Math.ceil(minSec / 60))} min (la ${formatClockAfterSec(minSec)})`;
      }
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      {/* System Clock + Quick Outdoor Summary */}
      <section className="sh-card p-4" aria-label="Ceas sistem și temperatură exterioară">
        {!weatherOpen ? (
          <button
            type="button"
            onClick={() => setWeatherOpen(true)}
            aria-expanded={false}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Clock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
              <span className="font-mono-tabular font-bold">{clockHm}</span>
              <span style={{ color: 'var(--muted)' }}>·</span>
              <span className="truncate font-medium" style={{ color: 'var(--muted)' }}>
                Afară <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>{weather.temp.toFixed(1)}°C</strong> · {WMO_RO[weather.code] ?? 'Variabil'}
              </span>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
          </button>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ora sistem</span>
                </div>
                <div className="font-mono-tabular mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-[30px] leading-none font-bold tracking-tight">{clockHm}</span>
                  <span className="text-base font-medium" style={{ color: 'var(--muted)' }}>
                    {clockSs}
                  </span>
                </div>
                <div className="mt-1.5 text-xs" style={{ color: 'var(--muted)' }}>
                  {dateRo}
                </div>
              </div>

              <div className="text-right">
                <div className="flex items-center justify-end gap-1.5 text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  <span>Temp. exterioară · {weather.city}</span>
                  <button
                    type="button"
                    onClick={() => setWeatherOpen(false)}
                    aria-expanded={true}
                    aria-label="Restrânge cardul meteo"
                    className="rounded p-0.5 transition-opacity hover:opacity-80"
                    style={{ color: 'var(--muted)' }}
                  >
                    <ChevronDown className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
                  </button>
                </div>
                <div className="font-mono-tabular mt-1 text-[28px] leading-none font-bold tracking-tight">
                  {weather.temp.toFixed(1)}°C
                </div>
                <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  <MapPin className="h-3 w-3" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                  <span>
                    {WMO_RO[weather.code] ?? 'Variabil'}
                    {weather.forecast2h !== undefined ? ` · +2h: ${weather.forecast2h.toFixed(1)}°` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Weather details & 4-day forecast */}
            <div className="mt-3.5 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <div className="flex items-center gap-3">
                  <span className="font-mono-tabular inline-flex items-center gap-1">
                    <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
                    {weather.hum}%
                  </span>
                  <span className="font-mono-tabular inline-flex items-center gap-1">
                    <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                    {weather.wind} km/h
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onRefreshWeather}
                  aria-label="Actualizează datele meteo"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border transition-opacity hover:opacity-85"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {weather.forecast.length > 0 && (
                <div className="mt-3 grid grid-cols-4 gap-2">
                  {weather.forecast.map((d) => (
                    <div
                      key={d.day}
                      className="flex flex-col items-center rounded-xl py-1.5 text-center"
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
      <section className="sh-card p-4" aria-label="Stare centrală termică">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
              style={{
                background: 'var(--elev)',
                borderColor: boiler.on ? 'var(--heat)' : 'var(--border)',
                color: boiler.on ? 'var(--heat)' : 'var(--idle)',
                boxShadow: boiler.on ? '0 0 24px -4px var(--glow)' : undefined,
              }}
            >
              {boiler.on ? (
                <Flame className="h-6 w-6 animate-sh-flick" aria-hidden="true" />
              ) : (
                <PauseCircle className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                Centrală termică
              </div>
              <div
                className="text-base font-bold"
                style={{
                  color: boiler.on ? 'var(--heat)' : anyValveOpen ? 'var(--warn)' : 'var(--fg)',
                }}
              >
                {boiler.on
                  ? 'Pornită'
                  : anyValveOpen
                    ? 'Pornire în așteptare'
                    : 'Oprită'}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>{boiler.autoMode ? 'Regim Automat (TPI)' : 'Regim Manual'}</span>
                {hasActiveGuard ? (
                  <span
                    className="font-mono-tabular inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                    style={{ background: 'var(--elev)', color: 'var(--warn)' }}
                  >
                    <Timer className="h-3 w-3" aria-hidden="true" />
                    {guardLabel}: {guardValue}
                  </span>
                ) : (
                  !boiler.on &&
                  anyValveOpen && (
                    <span
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--elev)', color: 'var(--warn)' }}
                    >
                      <Timer className="h-3 w-3" aria-hidden="true" />
                      Deschidere vane (interlock)
                    </span>
                  )
                )}
              </div>
            </div>
          </div>

          {tpiTimingLabel && (
            <div className="shrink-0 text-right">
              <div
                className="flex items-center justify-end gap-1 text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <Timer className="h-3 w-3" aria-hidden="true" />
                <span>{tpiTimingLabel}</span>
              </div>
              <div
                className="font-mono-tabular mt-0.5 text-xs font-bold sm:text-sm"
                style={{ color: boiler.on ? 'var(--heat)' : 'var(--fg)' }}
              >
                {tpiTimingValue}
              </div>
            </div>
          )}
        </div>

        <div
          className="mt-3.5 grid grid-cols-3 gap-2.5 border-t pt-3"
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
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
              Ieri
            </div>
            <div className="font-mono-tabular mt-0.5 text-xs font-bold">
              {formatDurationRo(boiler.yesterdaySec)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
              Activă de
            </div>
            <div className="font-mono-tabular mt-0.5 text-xs font-bold">
              {boiler.on ? formatMmSs(boiler.currentBurnSec) : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* Streamlined Gas Consumption & Cost Card */}
      <section className="sh-card p-4" aria-label="Consum gaz și cost în Lei">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setGasOpen((v) => !v)}
            aria-expanded={gasOpen}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
          >
            <h2 className="flex shrink-0 items-center gap-2 text-sm font-bold whitespace-nowrap">
              <Fuel className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Consum gaz</span>
            </h2>
            {!gasOpen && (
              <span className="font-mono-tabular truncate text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                {gas.estimatedIndex !== null
                  ? `~${gas.estimatedIndex.toFixed(1)} m³ · Azi ${(gas.todayM3 * gas.pricePerM3).toFixed(1)} Lei`
                  : gasMetric === 'cost'
                    ? `${(gas.monthM3 * gas.pricePerM3).toFixed(0)} Lei · Azi ${(gas.todayM3 * gas.pricePerM3).toFixed(1)} Lei`
                    : `${gas.monthM3.toFixed(1)} m³ · Azi ${gas.todayM3.toFixed(2)} m³`}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${gasOpen ? 'rotate-180' : ''}`}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </button>
          {gasOpen && (
            <div className="flex items-center gap-1.5">
              {gas.monthlyHistory && gas.monthlyHistory.length > 0 && (
                <div
                  role="group"
                  aria-label="Interval grafic consum gaz"
                  className="flex items-center gap-0.5 rounded-lg border p-0.5"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <button
                    type="button"
                    aria-pressed={gasRange === 'days'}
                    onClick={() => setGasRange('days')}
                    className="rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors"
                    style={
                      gasRange === 'days'
                        ? { background: 'var(--heat)', color: '#16171b' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    Zile
                  </button>
                  <button
                    type="button"
                    aria-pressed={gasRange === 'months'}
                    onClick={() => setGasRange('months')}
                    className="rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors"
                    style={
                      gasRange === 'months'
                        ? { background: 'var(--heat)', color: '#16171b' }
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
                className="flex items-center gap-0.5 rounded-lg border p-0.5"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <button
                  type="button"
                  aria-pressed={gasMetric === 'cost'}
                  onClick={() => setGasMetric('cost')}
                  className="rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors"
                  style={
                    gasMetric === 'cost'
                      ? { background: 'var(--heat)', color: '#16171b' }
                      : { color: 'var(--muted)' }
                  }
                >
                  Lei
                </button>
                <button
                  type="button"
                  aria-pressed={gasMetric === 'm3'}
                  onClick={() => setGasMetric('m3')}
                  className="rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors"
                  style={
                    gasMetric === 'm3'
                      ? { background: 'var(--heat)', color: '#16171b' }
                      : { color: 'var(--muted)' }
                  }
                >
                  m³
                </button>
              </div>
            </div>
          )}
        </div>

        {gasOpen && (
          <>
            {/* Clean Hero Metric (Current Billing Cycle) */}
            <div className="mt-3 flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  Factură curentă {billingDay > 1 ? `(din ${billingDay})` : ''}
                </div>
                <div className="font-mono-tabular mt-0.5 text-2xl leading-none font-bold tracking-tight">
                  {gasMetric === 'cost'
                    ? `${(billingM3 * gas.pricePerM3).toFixed(0)} Lei`
                    : `${billingM3.toFixed(1)} m³`}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  {gas.dailyHistory.length <= 2 ? 'Ieri vs. Azi' : `Ultimele ${gas.dailyHistory.length} zile`}
                </div>
                <div className="font-mono-tabular mt-0.5 text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Ieri{' '}
                  {gasMetric === 'cost'
                    ? `${(gas.yesterdayM3 * gas.pricePerM3).toFixed(2)} Lei`
                    : `${gas.yesterdayM3.toFixed(2)} m³`}
                </div>
              </div>
            </div>

            {/* Gas Consumption / Cost Bar Chart + Estimated Index Curve */}
            <div className="mt-3">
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

            {/* DHW (ACM) Split */}
            <div
              className="mt-2 flex items-center justify-between rounded-xl border px-2.5 py-1.5 text-[11px]"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <span style={{ color: 'var(--muted)' }}>Apă caldă (ACM)</span>
              <span className="font-mono-tabular font-bold" style={{ color: 'var(--idle)' }}>
                {(gas.todayDhwM3 ?? 0).toFixed(2)} m³ azi{' '}
                <span className="font-normal" style={{ color: 'var(--muted)' }}>
                  · total {(gas.dhwTotalM3 ?? 0).toFixed(2)} m³
                </span>
              </span>
            </div>

            <div
              className="mt-2.5 flex items-center justify-between gap-2 border-t pt-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>Zi factură:</span>
                <select
                  aria-label="Ziua de facturare a gazului"
                  value={billingDay}
                  onChange={(e) => {
                    const d = Number(e.target.value);
                    setBillingDay(d);
                    try {
                      localStorage.setItem('shh-billing-day', String(d));
                    } catch {
                      // ignore
                    }
                  }}
                  className="font-mono-tabular rounded-lg border px-1.5 py-1 text-[11px] font-bold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={onOpenGasModal}
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                <Gauge className="h-3.5 w-3.5" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>Citire index</span>
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

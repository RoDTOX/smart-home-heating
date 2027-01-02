import React, { useState } from 'react';
import {
  Briefcase,
  ChevronDown,
  Clock,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Flame,
  Fuel,
  Gauge,
  HelpCircle,
  MapPin,
  Moon,
  PauseCircle,
  RefreshCw,
  Sun,
  Thermometer,
  Wind,
} from 'lucide-react';
import { formatDurationRo, formatMmSs } from '../engine/heatingEngine';
import { classifyAirQuality, computeBillingCycleM3 } from '../engine/tpiMath';
import { billingDayKeyFor } from '../engine/tenantStorage';
import type { HeatingSystemState } from '../engine/types';
import { GasConsumptionChart, Outdoor24hMiniChart } from './Charts';
import { AutoScrollText, FlameClockIcon } from './controls';

interface WeatherIslandProps {
  state: HeatingSystemState;
  liveMode?: boolean;
  clockHm: string;
  clockSs: string;
  dateRo: string;
  isMeteoLive: boolean;
  onRefreshWeather: () => void;
  onSelectWeatherScene: (code: number, temp: number, isDay: boolean) => void;
  className?: string;
}

interface BoilerIslandProps {
  state: HeatingSystemState;
  /** Board not answering: never claim that the boiler is burning now */
  stale?: boolean;
  onEditAway?: () => void;
  className?: string;
}

interface GasIslandProps {
  state: HeatingSystemState;
  stale?: boolean;
  deviceKey?: string;
  onOpenGasModal: () => void;
  className?: string;
}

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
  48: 'Chiciură',
  51: 'Burniță slabă',
  53: 'Burniță',
  55: 'Burniță densă',
  56: 'Burniță înghețată',
  57: 'Burniță înghețată',
  61: 'Ploaie slabă',
  63: 'Ploaie',
  65: 'Ploaie puternică',
  66: 'Ploaie înghețată',
  67: 'Ploaie înghețată',
  71: 'Ninsoare slabă',
  73: 'Ninsoare',
  75: 'Ninsoare puternică',
  77: 'Ninsoare grăunțoasă',
  80: 'Averse slabe',
  81: 'Averse',
  82: 'Averse puternice',
  85: 'Averse de zăpadă',
  86: 'Averse de zăpadă',
  95: 'Furtună',
  96: 'Furtună cu grindină',
  99: 'Furtună cu grindină',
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
  if (code >= 95) {
    return <CloudLightning className={className} style={{ color: 'var(--warn)' }} aria-hidden="true" />;
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <CloudSnow className={className} style={{ color: 'var(--frost)' }} aria-hidden="true" />;
  }
  return <Cloud className={className} style={{ color: 'var(--muted)' }} aria-hidden="true" />;
}

export function isDesktopExpandedViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerHeight > 440;
}

export function getCollapsibleKey(baseKey: string): string {
  return isDesktopExpandedViewport() ? baseKey : `${baseKey}-m`;
}

export const WeatherIsland: React.FC<WeatherIslandProps> = ({
  state,
  liveMode = false,
  clockHm,
  clockSs,
  dateRo,
  isMeteoLive,
  onRefreshWeather,
  onSelectWeatherScene,
  className = '',
}) => {
  const [weatherOpen, setWeatherOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(getCollapsibleKey('shh-ui-weather-open'));
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return isDesktopExpandedViewport();
  });

  const handleToggleWeather = () => {
    setWeatherOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(getCollapsibleKey('shh-ui-weather-open'), next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const { weather } = state;
  // The board knows only the outdoor temperature; sky, humidity and forecast come from the internet and may be missing
  const hasDetails = weather.detailsValid !== false;
  const outdoorLabel = weather.valid ? `${weather.temp.toFixed(1)}°C` : '—';
  const skyLabel = hasDetails ? (WMO_RO[weather.code] ?? 'Variabil') : '';
  const aq = weather.airQuality;
  const aqInfo = aq ? classifyAirQuality(aq) : null;
  const aqicnMapUrl = (() => {
    const parts = (weather.coords || '').split(',').map((s) => Number(s.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return `https://waqi.info/#/c/${parts[0].toFixed(3)}/${parts[1].toFixed(3)}/12z`;
    }
    return 'https://aqicn.org/map/romania/';
  })();
  const skyIcon = (cls: string) =>
    hasDetails ? (
      <WeatherIcon code={weather.code} isDay={weather.isDay} className={cls} />
    ) : (
      <Thermometer className={cls} strokeWidth={1.75} style={{ color: 'var(--muted)' }} aria-hidden="true" />
    );

  return (
    <section
      className={`sh-card sh-wall-pad px-3.5 py-2.5 ${className}`}
      aria-label="Ceas sistem și temperatură exterioară"
    >
      <button
        type="button"
        onClick={handleToggleWeather}
        aria-expanded={weatherOpen}
        className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
      >
        {!weatherOpen ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
            {skyIcon('h-4 w-4 shrink-0')}
            <span className="font-mono-tabular shrink-0 font-bold">{clockHm}</span>
            <span style={{ color: 'var(--muted)' }}>·</span>
            <AutoScrollText className="min-w-0 flex-1 font-medium" style={{ color: 'var(--muted)' }}>
              Afară{' '}
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {outdoorLabel}
              </strong>
              {skyLabel && ` · ${skyLabel}`}
            </AutoScrollText>
            {aq && aqInfo && (
              <span
                className="font-mono-tabular shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none"
                style={{
                  color: aqInfo.colorVar,
                  borderColor: `color-mix(in srgb, ${aqInfo.colorVar} 45%, var(--border))`,
                  background: `color-mix(in srgb, ${aqInfo.colorVar} 12%, transparent)`,
                }}
                title={`US AQI ${aq.usAqi} · ${aqInfo.label} (Open-Meteo CAMS)`}
              >
                AQI {aq.usAqi}
              </span>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            <div className="flex min-w-0 items-center gap-2">
              {skyIcon('h-4 w-4 shrink-0')}
              <AutoScrollText>Ora sistem</AutoScrollText>
            </div>
            <div className="flex min-w-0 items-center gap-1 pr-1 text-right" style={{ color: 'var(--fg)' }}>
              {weather.city && (
                <>
                  <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} style={{ color: 'var(--heat)' }} aria-hidden="true" />
                  <AutoScrollText>{weather.city}</AutoScrollText>
                </>
              )}
            </div>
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
                {outdoorLabel}
              </div>
              <div className="mt-1 text-right text-[11px]" style={{ color: 'var(--muted)' }}>
                {skyLabel || 'Afară'}
                {hasDetails && weather.forecast2h !== undefined ? ` · +2h: ${weather.forecast2h.toFixed(1)}°` : ''}
              </div>
            </div>
          </div>

          <div className="sh-wall-mt sh-wall-pt mt-3 border-t pt-3 pb-1" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--muted)' }}>
              {!hasDetails && <span>Prognoză indisponibilă</span>}
              <div className={hasDetails ? 'flex items-center gap-3' : 'hidden'}>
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

            {aq && aqInfo && (
              <div
                className="sh-wall-mt mt-2.5 rounded-[10px] border px-2.5 py-1.5 text-[11px]"
                style={{
                  background: 'var(--elev)',
                  borderColor: 'var(--border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5" style={{ color: 'var(--muted)' }}>
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: aqInfo.colorVar }}
                      aria-hidden="true"
                    />
                    <AutoScrollText className="min-w-0">
                      {aqInfo.level === 'sensitive' ? (
                        <strong style={{ color: aqInfo.colorVar }}>Risc sensibili</strong>
                      ) : (
                        <>
                          Aer{' '}
                          <strong style={{ color: aqInfo.colorVar }}>{aqInfo.label.toLowerCase()}</strong>
                        </>
                      )}
                      <span className="font-mono-tabular"> · US AQI {aq.usAqi}</span>
                    </AutoScrollText>
                  </span>
                  {(aq.pm25 !== undefined || aq.pm10 !== undefined) && (
                    <span className="font-mono-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                      {aq.pm25 !== undefined && `PM2.5 ${Math.round(aq.pm25)}`}
                      {aq.pm25 !== undefined && aq.pm10 !== undefined && ' · '}
                      {aq.pm10 !== undefined && `PM10 ${Math.round(aq.pm10)}`}
                    </span>
                  )}
                </div>
                {(aqInfo.airingHint || weather.bestAiringWindow) && (
                  <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    <AutoScrollText className="min-w-0">
                      {aqInfo.airingHint && (
                        <span className="font-medium" style={{ color: aqInfo.avoidAiring ? aqInfo.colorVar : 'var(--muted)' }}>
                          {aqInfo.airingHint}
                        </span>
                      )}
                      {aqInfo.airingHint && weather.bestAiringWindow && ' · '}
                      {weather.bestAiringWindow && (
                        <span>
                          mai curat ~{weather.bestAiringWindow.label} (AQI {weather.bestAiringWindow.aqi})
                        </span>
                      )}
                    </AutoScrollText>
                  </div>
                )}
                <div className="mt-0.5 flex items-center justify-end">
                  <a
                    href={aqicnMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10px] opacity-75 transition-opacity hover:opacity-100"
                    style={{ color: 'var(--muted)' }}
                    aria-label="Verifică harta live AQICN"
                    title="Sursă date: Open-Meteo (Copernicus CAMS). Click pentru harta live AQICN / WAQI."
                  >
                    <span>Sursă: Open-Meteo (CAMS)</span>
                    <HelpCircle className="h-3 w-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}

            {weather.hourly24 && weather.hourly24.length >= 6 && (
              <Outdoor24hMiniChart data={weather.hourly24} />
            )}

            {hasDetails && weather.forecast.length > 0 && (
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

            {isMeteoLive && !liveMode && (
              <div className="sh-wall-mt mt-3 flex flex-wrap items-center gap-1.5">
                {METEO_PRESETS.map((p) => {
                  const active = weather.code === p.code;
                  return (
                    <button
                      key={p.code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectWeatherScene(p.code, p.temp, p.isDay)}
                      className="sh-spring-tap rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                      style={
                        active
                          ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                          : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }
                      }
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};

export const BoilerIsland: React.FC<BoilerIslandProps> = ({
  state,
  stale = false,
  onEditAway,
  className = '',
}) => {
  const { boiler, schedule } = state;
  const awayActive = schedule.away && !stale;
  const awayFirstTemp = Object.values(schedule.awayTemps)[0];
  const awayReturnText =
    awayActive && schedule.awayUntilEpoch && schedule.awayUntilEpoch > 0
      ? new Date(schedule.awayUntilEpoch * 1000).toLocaleString('ro-RO', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';

  let tpiTimingLabel = '';
  let tpiTimingValue = '';
  if (boiler.autoMode) {
    if (boiler.on) {
      const activeZones = state.zones.filter(
        (z) =>
          z.controlMode !== 'monitor' &&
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
      }
    } else {
      const waitingZones = state.zones
        .filter(
          (z) =>
            z.controlMode !== 'monitor' &&
            z.enabled &&
            z.sensorOnline &&
            !z.valveOpen &&
            !z.windowOpen &&
            z.duty > 0 &&
            z.targetTemp - z.currentTemp > 0.05 &&
            z.tpiCycleElapsedSec !== undefined &&
            z.tpiCycleElapsedSec < 3600,
        )
        .map((z) => ({
          name: z.name,
          waitSec: 3600 - (z.tpiCycleElapsedSec ?? 0),
        }));
      if (waitingZones.length > 0) {
        waitingZones.sort((a, b) => a.waitSec - b.waitSec);
        const waitMin = Math.max(1, Math.ceil(waitingZones[0].waitSec / 60));
        const who =
          waitingZones.length === 1
            ? waitingZones[0].name
            : `${waitingZones[0].name} (+${waitingZones.length - 1})`;
        tpiTimingLabel = `${who} · pornește`;
        tpiTimingValue = `în ${waitMin} min`;
      }
    }
  }

  const activeHeatZones = state.zones
    .filter((z) => z.enabled && (z.frostActive || (z.valveOpen && z.duty > 0)))
    .sort((a, b) => {
      if (a.frostActive !== b.frostActive) return a.frostActive ? -1 : 1;
      return b.duty - a.duty;
    });
  const passiveTpiZones = state.zones
    .filter(
      (z) =>
        z.enabled &&
        z.sensorOnline &&
        !z.valveOpen &&
        !z.windowOpen &&
        !z.frostActive &&
        z.duty > 0 &&
        z.targetTemp - z.currentTemp > 0.05,
    )
    .sort((a, b) => {
      const wa = a.tpiCycleElapsedSec !== undefined && a.tpiCycleElapsedSec < 3600 ? 3600 - a.tpiCycleElapsedSec : 9999;
      const wb = b.tpiCycleElapsedSec !== undefined && b.tpiCycleElapsedSec < 3600 ? 3600 - b.tpiCycleElapsedSec : 9999;
      if (wa !== wb) return wa - wb;
      return b.duty - a.duty;
    });
  const activeCount = activeHeatZones.length;
  const anyZoneCallingHeat = activeCount > 0;
  const zonesLabel = activeHeatZones.map((z) => `Z${z.id}`).join(', ');
  const manualPrefix = boiler.autoMode ? '' : 'Manual · ';

  const boilerTitle = 'Starea centralei';
  let subText = '';
  let iconKind: 'flame' | 'flame-clock' | 'clock' | 'pause' = 'pause';
  let badgeLabel: '—' | 'ON' | 'OFF' | 'AȘTEPTARE' | 'PAUZĂ' = 'OFF';
  let isTpiPause = false;

  if (stale) {
    subText = `Stare necunoscută · ultima: ${boiler.on ? 'pornită' : 'oprită'}`;
    badgeLabel = '—';
  } else if (boiler.on) {
    const burnNote =
      boiler.currentBurnSec >= 60
        ? `de ${formatDurationRo(boiler.currentBurnSec)}`
        : 'pornită acum';
    subText = `${manualPrefix}Arde · ${burnNote} · ${activeCount > 0 ? zonesLabel : 'manual'}`;
    iconKind = 'flame';
    badgeLabel = 'ON';
  } else if (boiler.overrunRemainingSec > 0 && !anyZoneCallingHeat) {
    subText = `Post-circulare · ${formatMmSs(boiler.overrunRemainingSec)}`;
    iconKind = 'clock';
    badgeLabel = 'OFF';
  } else if (anyZoneCallingHeat && boiler.interlockRemainingSec > 0) {
    subText = `Deschidere vane · ${formatMmSs(boiler.interlockRemainingSec)} · ${zonesLabel}`;
    iconKind = 'flame-clock';
    badgeLabel = 'AȘTEPTARE';
  } else if (anyZoneCallingHeat && boiler.antiCycleRemainingSec > 0) {
    subText = `Protecție arzător · ${formatMmSs(boiler.antiCycleRemainingSec)} · ${zonesLabel}`;
    iconKind = 'flame-clock';
    badgeLabel = 'AȘTEPTARE';
  } else if (anyZoneCallingHeat) {
    subText = `Pregătire pornire · ${zonesLabel}`;
    iconKind = 'flame-clock';
    badgeLabel = 'AȘTEPTARE';
  } else if (passiveTpiZones.length > 0 && boiler.autoMode) {
    const lead = passiveTpiZones[0];
    const more = passiveTpiZones.length > 1 ? ` +${passiveTpiZones.length - 1}` : '';
    const waitMin =
      lead.tpiCycleElapsedSec !== undefined && lead.tpiCycleElapsedSec < 3600
        ? Math.max(1, Math.ceil((3600 - lead.tpiCycleElapsedSec) / 60))
        : null;
    const waitPart = waitMin !== null ? ` · repornește ~${waitMin} min` : '';
    subText = `Pauză inerție${waitPart} · Z${lead.id}${more}`;
    iconKind = 'flame-clock';
    badgeLabel = 'PAUZĂ';
    isTpiPause = true;
  } else {
    subText = `${manualPrefix}Oprită · ${
      tpiTimingLabel && tpiTimingValue ? `${tpiTimingLabel} ${tpiTimingValue}` : 'fără cerere'
    }`;
    iconKind = 'pause';
    badgeLabel = 'OFF';
  }

  const isHeating = boiler.on && !stale;
  const isWaiting = !isHeating && !isTpiPause && iconKind === 'flame-clock' && !stale;
  return (
    <section
      className={`sh-card sh-wall-pad flex flex-col gap-2.5 px-3 py-3 ${
        isHeating ? 'sh-boiler-heating' : isTpiPause ? 'sh-boiler-tpi-pause' : ''
      } ${className}`}
      style={
        isHeating
          ? {
              background:
                'linear-gradient(135deg, color-mix(in srgb, var(--heat) 9%, var(--surface)) 0%, var(--surface) 64%)',
            }
          : awayActive
            ? {
                background:
                  'linear-gradient(135deg, color-mix(in srgb, var(--frost) 10%, var(--surface)) 0%, var(--surface) 68%)',
                borderColor: 'color-mix(in srgb, var(--frost) 48%, var(--border))',
              }
            : undefined
      }
      aria-label="Stare centrală termică"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="relative h-11 w-11 shrink-0">
            <div
              className={`flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 ${
                isHeating ? 'sh-heat-inner-glow' : ''
              }`}
              style={{
                background: isHeating
                  ? undefined
                  : awayActive && iconKind === 'pause'
                    ? 'color-mix(in srgb, var(--frost) 16%, var(--elev))'
                    : isTpiPause
                      ? 'color-mix(in srgb, var(--warn) 10%, var(--elev))'
                      : 'var(--elev)',
                borderColor: isHeating
                  ? 'var(--heat)'
                  : awayActive && iconKind === 'pause'
                    ? 'color-mix(in srgb, var(--frost) 72%, var(--border))'
                    : isWaiting
                      ? 'color-mix(in srgb, var(--warn) 65%, var(--border))'
                      : isTpiPause
                        ? 'color-mix(in srgb, var(--warn) 42%, var(--border))'
                        : iconKind === 'clock' && !stale
                          ? 'color-mix(in srgb, var(--warn) 55%, var(--border))'
                          : 'var(--border)',
                color: isHeating
                  ? 'var(--heat)'
                  : awayActive && iconKind === 'pause'
                    ? 'var(--frost)'
                    : isWaiting
                      ? 'var(--warn)'
                      : isTpiPause
                        ? 'color-mix(in srgb, var(--warn) 78%, var(--fg))'
                        : iconKind === 'clock'
                          ? 'var(--warn)'
                          : 'var(--idle)',
              }}
            >
              <span className={`flex ${isHeating ? 'sh-ring-full-icon' : ''}`}>
                {iconKind === 'flame' ? (
                  <Flame className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                ) : iconKind === 'flame-clock' ? (
                  <FlameClockIcon className="h-5 w-5" />
                ) : iconKind === 'clock' ? (
                  <Clock className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                ) : awayActive ? (
                  <Briefcase className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                ) : (
                  <PauseCircle className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                )}
              </span>
            </div>
            {awayActive && iconKind !== 'pause' && (
              <span
                className="absolute -right-0.5 -bottom-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full border"
                style={{
                  background: 'var(--frost)',
                  borderColor: 'var(--surface)',
                  color: 'var(--frost-fg)',
                }}
                aria-hidden="true"
              >
                <Briefcase className="h-2.5 w-2.5" strokeWidth={2.2} />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <AutoScrollText
              as="div"
              className="text-[13.5px] leading-tight font-bold tracking-[-0.015em]"
              title={`${boilerTitle} · ${subText}`}
            >
              {boilerTitle}
            </AutoScrollText>
            <AutoScrollText
              as="div"
              className="mt-0.5 text-[12px] leading-tight font-medium"
              style={{
                color: isHeating
                  ? 'color-mix(in srgb, var(--heat) 72%, var(--fg))'
                  : isTpiPause || isWaiting
                    ? 'color-mix(in srgb, var(--warn) 82%, var(--fg))'
                    : 'var(--muted)',
              }}
              title={subText}
            >
              {subText}
            </AutoScrollText>
          </div>
        </div>

        <span
          className="font-mono-tabular shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] leading-none font-bold tracking-[0.04em]"
          style={
            isHeating
              ? { background: 'var(--heat)', borderColor: 'var(--heat)', color: 'var(--heat-fg)' }
              : isWaiting
                ? {
                    background: 'color-mix(in srgb, var(--warn) 16%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--warn) 65%, var(--border))',
                    color: 'color-mix(in srgb, var(--warn) 88%, var(--fg))',
                  }
                : isTpiPause
                  ? {
                      background: 'color-mix(in srgb, var(--warn) 10%, var(--elev))',
                      borderColor: 'color-mix(in srgb, var(--warn) 42%, var(--border))',
                      color: 'color-mix(in srgb, var(--warn) 80%, var(--fg))',
                    }
                  : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }
          }
        >
          {badgeLabel}
        </span>
      </div>

      {awayActive && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11.5px]"
          style={{
            background: 'color-mix(in srgb, var(--frost) 14%, var(--elev))',
            borderColor: 'color-mix(in srgb, var(--frost) 45%, var(--border))',
          }}
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-semibold" style={{ color: 'var(--fg)' }}>
            <Briefcase className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--frost)' }} aria-hidden="true" />
            <AutoScrollText className="min-w-0">
              Plecat
              {typeof awayFirstTemp === 'number' ? ` · ${awayFirstTemp.toFixed(1)}°C` : ''}
              {awayReturnText ? ` · până ${awayReturnText}` : ' · fără dată fixă'}
            </AutoScrollText>
          </span>
          {onEditAway && (
            <button
              type="button"
              onClick={onEditAway}
              className="sh-spring-tap shrink-0 rounded-lg border px-2 py-0.5 text-[10.5px] font-bold"
              style={{
                background: 'var(--surface)',
                borderColor: 'color-mix(in srgb, var(--frost) 55%, var(--border))',
                color: 'var(--frost)',
              }}
            >
              Editează
            </button>
          )}
        </div>
      )}
    </section>
  );
};

export const GasIsland: React.FC<GasIslandProps> = ({
  state,
  stale = false,
  deviceKey = 'lan',
  onOpenGasModal,
  className = '',
}) => {
  const billingStorageKey = billingDayKeyFor(deviceKey);
  const [gasMetric, setGasMetric] = useState<'cost' | 'm3'>('cost');
  const [gasRange, setGasRange] = useState<'days' | 'months'>('days');
  const [billingDay, setBillingDay] = useState<number>(() => {
    const remote = Number(state.params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) return remote;
    try {
      const saved = Number(localStorage.getItem(billingStorageKey));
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
        localStorage.setItem(billingStorageKey, String(remote));
      } catch {
        // ignore
      }
      return;
    }
    try {
      const saved = Number(localStorage.getItem(billingStorageKey));
      setBillingDay(Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1);
    } catch {
      setBillingDay(1);
    }
  }, [state.params.gasBillingDay, billingStorageKey]);

  React.useEffect(() => {
    const syncBillingDay = () => {
      try {
        const saved = Number(localStorage.getItem(billingStorageKey));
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
  }, [billingStorageKey]);

  const [gasOpen, setGasOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(getCollapsibleKey('shh-ui-gas-open'));
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return isDesktopExpandedViewport();
  });

  const handleToggleGas = () => {
    setGasOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(getCollapsibleKey('shh-ui-gas-open'), next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const { gas } = state;

  // Compute consumption since the last billing day (strict reset at billingDay)
  const billingM3 = React.useMemo(
    () => computeBillingCycleM3(gas, billingDay),
    [billingDay, gas.dailyHistory, gas.estimatedIndex, gas.monthM3, gas.readings],
  );

  return (
    <section
      className={`sh-card sh-wall-pad px-3.5 py-3 ${className}`}
      aria-label="Consum gaz și cost în Lei"
    >
      <button
        type="button"
        onClick={handleToggleGas}
        aria-expanded={gasOpen}
        className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold whitespace-nowrap">
            <Fuel className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Consum gaz</span>
          </h2>
          {!gasOpen && (
            <AutoScrollText
              className="font-mono-tabular min-w-0 flex-1 text-right text-[11px] font-semibold sm:text-xs"
              style={{ color: 'var(--muted)' }}
            >
              {gasMetric === 'cost' ? (
                <>
                  <span>Azi </span>
                  <strong style={{ color: 'var(--fg)' }}>
                    {(gas.todayM3 * gas.pricePerM3).toFixed(1)} Lei
                  </strong>
                  <span className="mx-1">·</span>
                  <span>Ciclu {(billingM3 * gas.pricePerM3).toFixed(0)} Lei</span>
                </>
              ) : (
                <>
                  <span>Azi </span>
                  <strong style={{ color: 'var(--fg)' }}>{gas.todayM3.toFixed(2)} m³</strong>
                  <span className="mx-1">·</span>
                  <span>Ciclu {billingM3.toFixed(1)} m³</span>
                </>
              )}
            </AutoScrollText>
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
          <div className="sh-wall-mt mt-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Acumulat în ciclu {billingDay > 1 ? `(din ziua ${billingDay})` : '(luna în curs)'}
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
              <div className="font-mono-tabular mt-0.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                Centrală azi {formatDurationRo(state.boiler.todaySec)} · ieri {formatDurationRo(state.boiler.yesterdaySec)}
              </div>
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
                Azi{' '}
                <strong style={{ color: 'var(--fg)' }}>
                  {gasMetric === 'cost'
                    ? `${(gas.todayM3 * gas.pricePerM3).toFixed(1)} Lei`
                    : `${gas.todayM3.toFixed(2)} m³`}
                </strong>
                {' · Ieri '}
                {gasMetric === 'cost'
                  ? `${(gas.yesterdayM3 * gas.pricePerM3).toFixed(1)} Lei`
                  : `${gas.yesterdayM3.toFixed(2)} m³`}
              </div>
            </div>
          </div>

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
              range={gasRange}
            />
          </div>

          <div
            className="sh-wall-mt sh-wall-pt mt-3 flex flex-nowrap items-center justify-between gap-2 border-t pt-3"
            style={{ borderColor: 'var(--border)' }}
          >
            <AutoScrollText as="div" className="min-w-0 flex-1 text-[11px]">
              <span style={{ color: 'var(--muted)' }}>Apă caldă (ACM): </span>
              {gas.calibrated ? (
                <>
                  <strong className="font-mono-tabular" style={{ color: 'var(--idle)' }}>
                    {(gas.todayDhwM3 ?? 0).toFixed(2)} m³
                  </strong>
                  <span className="font-mono-tabular hidden xl:inline" style={{ color: 'var(--muted)' }}>
                    {' '}· {(gas.dhwTotalM3 ?? 0).toFixed(2)} total
                  </span>
                </>
              ) : (
                <span style={{ color: 'var(--muted)' }}>necesită 2 citiri</span>
              )}
            </AutoScrollText>
            <button
              type="button"
              onClick={onOpenGasModal}
              disabled={stale}
              className="sh-spring-tap inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11.5px] font-semibold hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--elev)', color: 'var(--fg)' }}
            >
              <Gauge className="h-3.5 w-3.5" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Citire index</span>
            </button>
          </div>
        </>
      )}
    </section>
  );
};

export const LeftColumn: React.FC<LeftColumnProps> = ({
  state,
  clockHm,
  clockSs,
  dateRo,
  isMeteoLive,
  onRefreshWeather,
  onSelectWeatherScene,
  onOpenGasModal,
}) => (
  <div className="sh-wall-gap flex min-w-0 flex-col gap-3 md:gap-4">
    <WeatherIsland
      state={state}
      clockHm={clockHm}
      clockSs={clockSs}
      dateRo={dateRo}
      isMeteoLive={isMeteoLive}
      onRefreshWeather={onRefreshWeather}
      onSelectWeatherScene={onSelectWeatherScene}
    />
    <BoilerIsland state={state} />
    <GasIsland state={state} onOpenGasModal={onOpenGasModal} />
  </div>
);

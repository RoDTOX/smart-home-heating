import React, { useMemo, useState } from 'react';
import {
  Activity,
  Database,
  Download,
  Droplets,
  Flame,
  Info,
  LineChart,
  Play,
  Sun,
  Thermometer,
} from 'lucide-react';
import {
  buildAlgoResearchCsv,
  computeHumidityCompReduction,
  computePreHeatLeadMinutes,
  computeTpiBreakdown,
  getOutdoorBand,
  OUTDOOR_BAND_LABELS,
  OUTDOOR_BAND_MIDPOINTS,
  ZONE_CHART_COLORS,
} from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';

interface AlgoAnalyticsViewProps {
  state: HeatingSystemState;
  liveMode?: boolean;
  onSelectZone?: (zoneId: number) => void;
  onRunTpiLearningCycle: (zoneId: number) => void;
}

export const AlgoAnalyticsView: React.FC<AlgoAnalyticsViewProps> = ({
  state,
  liveMode = false,
  onSelectZone,
  onRunTpiLearningCycle,
}) => {
  const [selectedZoneId, setSelectedZoneId] = useState<number>(state.zones[2]?.id ?? state.zones[0]?.id ?? 1);
  const [hoverCycleIdx, setHoverCycleIdx] = useState<number | null>(null);
  const [hoverBandIdx, setHoverBandIdx] = useState<number | null>(null);
  const [hoverStackIdx, setHoverStackIdx] = useState<number | null>(null);
  const [hoverHeatIdx, setHoverHeatIdx] = useState<number | null>(null);

  const zone = useMemo(
    () => state.zones.find((z) => z.id === selectedZoneId) ?? state.zones[0],
    [state.zones, selectedZoneId],
  );

  const hist = zone ? state.algoHistory[zone.id] : undefined;

  if (!zone || !hist) {
    return (
      <section className="sh-card p-6 text-xs" style={{ color: 'var(--muted)' }}>
        Nu există date algoritmice disponibile pentru zona selectată.
      </section>
    );
  }

  const activeBand = getOutdoorBand(state.weather.temp);
  const activeBandDuty = hist.learnedBands[activeBand] ?? zone.learnedDuty;
  const activeBandSamples = hist.bandSamples[activeBand] ?? 0;
  const breakdown = computeTpiBreakdown(
    zone.currentTemp,
    zone.targetTemp,
    state.weather.temp,
    state.weather.valid,
    activeBandDuty,
    state.params.hysteresis,
  );
  const preHeatMin = computePreHeatLeadMinutes(state.weather.temp, state.weather.valid);
  const rhReduction = computeHumidityCompReduction(zone.humidity);
  const solarActive = state.weather.isDay && (state.weather.code === 0 || state.weather.code === 1);

  const handleDownloadCsv = () => {
    const csv = buildAlgoResearchCsv(state, zone.id);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    a.href = url;
    a.download = `smart-heating-algo-z${zone.id}-${stamp}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Chart 1: TPI Auto-Calibration Evolution vs Outdoor Temp ---
  const cycles = hist.cycles;
  const c1W = 760;
  const c1H = 220;
  const c1PadL = 38;
  const c1PadR = 42;
  const c1PadT = 16;
  const c1PadB = 30;
  const c1PlotW = c1W - c1PadL - c1PadR;
  const c1PlotH = c1H - c1PadT - c1PadB;

  const dutyMax = Math.max(
    40,
    Math.ceil(
      Math.max(...cycles.map((c) => Math.max(c.learnedAfterPct, c.weatherCompPct))) / 10,
    ) * 10 + 10,
  );
  const tOutMin = Math.floor(Math.min(...cycles.map((c) => c.outdoorTemp), -4) / 2) * 2;
  const tOutMax = Math.ceil(Math.max(...cycles.map((c) => c.outdoorTemp), 12) / 2) * 2;
  const tOutSpan = Math.max(4, tOutMax - tOutMin);

  const c1X = (i: number) =>
    cycles.length <= 1 ? c1PadL + c1PlotW / 2 : c1PadL + (i / (cycles.length - 1)) * c1PlotW;
  const c1YDuty = (pct: number) => c1PadT + c1PlotH - (Math.min(dutyMax, Math.max(0, pct)) / dutyMax) * c1PlotH;
  const c1YOut = (t: number) => c1PadT + c1PlotH - ((t - tOutMin) / tOutSpan) * c1PlotH;

  const learnedPath = cycles
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c1X(i).toFixed(1)},${c1YDuty(c.learnedAfterPct).toFixed(1)}`)
    .join(' ');
  const weatherCompPath = cycles
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c1X(i).toFixed(1)},${c1YDuty(c.weatherCompPct).toFixed(1)}`)
    .join(' ');
  const outdoorPath = cycles
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c1X(i).toFixed(1)},${c1YOut(c.outdoorTemp).toFixed(1)}`)
    .join(' ');

  const activeC1Idx =
    hoverCycleIdx !== null && hoverCycleIdx < cycles.length ? hoverCycleIdx : cycles.length - 1;
  const activeC1 = cycles[activeC1Idx];

  // --- Chart 2: 7 Outdoor Bands Learned Curve (AR-12) ---
  const bandData = OUTDOOR_BAND_LABELS.map((label, idx) => {
    const mid = OUTDOOR_BAND_MIDPOINTS[idx];
    const learned = hist.learnedBands[idx] ?? 0;
    const meteo = mid < 15 ? Math.round(Math.min(30, Math.max(0, (15 - mid) * 1.5)) * 10) / 10 : 0;
    const samples = hist.bandSamples[idx] ?? 0;
    return {
      idx,
      label,
      mid,
      learned,
      meteo,
      combined: Math.round((learned + meteo) * 10) / 10,
      samples,
    };
  });
  const c2W = 760;
  const c2H = 196;
  const c2PadL = 36;
  const c2PadR = 16;
  const c2PadT = 18;
  const c2PadB = 34;
  const c2PlotW = c2W - c2PadL - c2PadR;
  const c2PlotH = c2H - c2PadT - c2PadB;
  const bandMaxY = Math.max(60, Math.ceil(Math.max(...bandData.map((b) => b.combined)) / 10) * 10);
  const activeB2 = bandData[hoverBandIdx ?? activeBand] ?? bandData[activeBand];

  // --- Chart 3: Stacked TPI Duty Breakdown (last 12 cycles) ---
  const recentCycles = cycles.slice(-12);
  const c3W = 420;
  const c3H = 182;
  const c3PadL = 32;
  const c3PadR = 10;
  const c3PadT = 14;
  const c3PadB = 28;
  const c3PlotW = c3W - c3PadL - c3PadR;
  const c3PlotH = c3H - c3PadT - c3PadB;
  const activeS3Idx =
    hoverStackIdx !== null && hoverStackIdx < recentCycles.length
      ? hoverStackIdx
      : recentCycles.length - 1;
  const activeS3 = recentCycles[activeS3Idx];

  // --- Chart 4: HeatUpModel EMA 80/20 (FR-48 / FR-67) ---
  const heatSamples = hist.heatUpSamples;
  const c4W = 420;
  const c4H = 182;
  const c4PadL = 36;
  const c4PadR = 14;
  const c4PadT = 14;
  const c4PadB = 28;
  const c4PlotW = c4W - c4PadL - c4PadR;
  const c4PlotH = c4H - c4PadT - c4PadB;
  const hasHeatSamples = heatSamples.length > 0;
  const rateMin = hasHeatSamples
    ? Math.max(
        0.1,
        Math.floor((Math.min(...heatSamples.map((h) => Math.min(h.measuredRate, h.emaRate))) - 0.1) * 10) / 10,
      )
    : 0.2;
  const rateMax = hasHeatSamples
    ? Math.ceil((Math.max(...heatSamples.map((h) => Math.max(h.measuredRate, h.emaRate))) + 0.1) * 10) / 10
    : 1.0;
  const rateSpan = Math.max(0.2, rateMax - rateMin);
  const c4X = (i: number) =>
    heatSamples.length <= 1
      ? c4PadL + c4PlotW / 2
      : c4PadL + (i / (heatSamples.length - 1)) * c4PlotW;
  const c4Y = (r: number) => c4PadT + c4PlotH - ((r - rateMin) / rateSpan) * c4PlotH;
  const emaPath = heatSamples
    .map((h, i) => `${i === 0 ? 'M' : 'L'}${c4X(i).toFixed(1)},${c4Y(h.emaRate).toFixed(1)}`)
    .join(' ');
  const activeH4Idx =
    hoverHeatIdx !== null && hoverHeatIdx < heatSamples.length
      ? hoverHeatIdx
      : heatSamples.length - 1;
  const activeH4 = heatSamples[activeH4Idx];

  return (
    <div className="space-y-4">
      {/* Header & Zone Selector + Actions */}
      <section className="sh-card p-5" aria-label="Control laborator algoritmi">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <LineChart className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Laborator Algoritmi &amp; Auto-Calibrare (Research)</span>
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              Vizualizare în timp real a modului în care TPI (<code className="font-mono-tabular">ZoneController</code>)
              și modelul de inerție (<code className="font-mono-tabular">HeatUpModel</code>) se calibrează în funcție de
              temperatura exterioară.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!liveMode && (
              <button
                type="button"
                onClick={() => onRunTpiLearningCycle(zone.id)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-opacity hover:opacity-90"
                style={{ background: 'var(--heat)', color: '#16171b' }}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Simulează ciclu 60m</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Zone selector */}
        <div
          role="radiogroup"
          aria-label="Selectează zona pentru analiza algoritmilor"
          className="mt-4 flex flex-wrap items-center gap-2"
        >
          {state.zones.map((z, idx) => {
            const active = z.id === zone.id;
            const color = ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length];
            return (
              <button
                key={z.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setSelectedZoneId(z.id);
                  onSelectZone?.(z.id);
                  setHoverCycleIdx(null);
                  setHoverBandIdx(null);
                  setHoverStackIdx(null);
                  setHoverHeatIdx(null);
                }}
                className="inline-flex min-h-[34px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors"
                style={
                  active
                    ? { background: 'var(--surface)', borderColor: 'var(--heat)', color: 'var(--fg)' }
                    : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }
                }
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                <span>{z.name}</span>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                  {z.sensorOnline && z.currentTemp > 1 ? `${z.currentTemp.toFixed(1)}°` : '--.-°'} → {z.targetTemp.toFixed(1)}°
                </span>
              </button>
            );
          })}
        </div>

        {/* 6 Live KPI Summary Tiles */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div
            className="rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <Thermometer className="h-3.5 w-3.5" style={{ color: 'var(--frost)' }} aria-hidden="true" />
              <span>Bandă meteo activă</span>
            </div>
            <div className="font-mono-tabular mt-1 text-base font-extrabold">
              B{activeBand} · {OUTDOOR_BAND_LABELS[activeBand]}
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              Ext {state.weather.temp.toFixed(1)}°C · {activeBandSamples} cicluri
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <Activity className="h-3.5 w-3.5" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Bază TPI învățată</span>
            </div>
            <div className="font-mono-tabular mt-1 text-base font-extrabold" style={{ color: 'var(--heat)' }}>
              {activeBandDuty.toFixed(1)}%
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              Salvat NVS: {activeBandDuty.toFixed(1)}% (prag Δ≥0.5%)
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <Flame className="h-3.5 w-3.5" style={{ color: 'var(--ok)' }} aria-hidden="true" />
              <span>Duty live TPI</span>
            </div>
            <div className="font-mono-tabular mt-1 text-base font-extrabold">
              {breakdown.totalDutyPct.toFixed(0)}%{' '}
              <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                ({breakdown.onMinutesPerHour}m/h)
              </span>
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              P {breakdown.pTermPct >= 0 ? '+' : ''}
              {breakdown.pTermPct.toFixed(0)}% · M +{breakdown.weatherCompPct.toFixed(0)}% · I +{breakdown.baseDutyPct.toFixed(0)}%
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <LineChart className="h-3.5 w-3.5" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>HeatUpModel EMA</span>
            </div>
            <div className="font-mono-tabular mt-1 text-base font-extrabold">
              {zone.heatRateDegPerHour.toFixed(2)} °C/h
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              Pre-încălzire: {preHeatMin} min ({heatSamples.length} probe)
            </div>
          </div>

          <div
            className="rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <span>Stare &amp; Precizie</span>
            </div>
            <div
              className="mt-1 text-base font-extrabold"
              style={{
                color:
                  Math.abs(zone.targetTemp - zone.currentTemp) <= 0.35
                    ? 'var(--ok)'
                    : zone.currentTemp < zone.targetTemp
                      ? 'var(--heat)'
                      : 'var(--frost)',
              }}
            >
              {!zone.sensorOnline || zone.currentTemp <= 1
                ? 'Senzor lipsă'
                : Math.abs(zone.targetTemp - zone.currentTemp) <= 0.35
                  ? 'În parametri (±0.3°)'
                  : zone.currentTemp < zone.targetTemp
                    ? 'Încălzește activ'
                    : 'Peste țintă'}
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              {cycles.length} cicluri în jurnal
            </div>
          </div>

          <div
            className="col-span-2 rounded-xl border p-3 sm:col-span-1"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              <Droplets className="h-3.5 w-3.5" style={{ color: 'var(--frost)' }} aria-hidden="true" />
              <span>Compensări secundare</span>
            </div>
            <div className="font-mono-tabular mt-1 flex items-center gap-2 text-xs font-bold">
              <span>RH {Math.round(zone.humidity)}%:</span>
              <span style={{ color: rhReduction > 0 ? 'var(--frost)' : 'var(--muted)' }}>
                {rhReduction > 0 ? `−${rhReduction.toFixed(2)}°C` : '0.00°C'}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px]" style={{ color: 'var(--muted)' }}>
              <Sun className="h-3 w-3" style={{ color: solarActive ? 'var(--warn)' : 'var(--muted)' }} aria-hidden="true" />
              <span>Compensare solară: {solarActive ? 'activă (senin)' : 'inactivă'}</span>
            </div>
          </div>
        </div>

        {/* Ghid pas cu pas pentru utilizator (zero jargon) */}
        <div
          className="mt-4 rounded-xl border p-3.5 text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold" style={{ color: 'var(--fg)' }}>
              Cum funcționează auto-calibrarea (pas cu pas)
            </span>
            <span className="text-[11px]" style={{ color: 'var(--ok)' }}>
              ✓ Nu necesită calibrare manuală — se ajustează automat la fiecare oră
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-3">
            <div className="rounded-lg border p-2.5" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
              <div className="font-bold" style={{ color: 'var(--frost)' }}>1. Eroarea camerei (P)</div>
              <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                Compară temperatura actuală cu ținta. Dacă e mai frig, cere mai multă căldură; dacă s-a atins ținta, reduce sau oprește.
              </p>
            </div>
            <div className="rounded-lg border p-2.5" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
              <div className="font-bold" style={{ color: 'var(--ok)' }}>2. Compensarea meteo (M)</div>
              <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                Când afară scade sub 15°C, adaugă automat un avans (+1.5%/°C) ca să compenseze pierderile prin pereți înainte să se răcească casa.
              </p>
            </div>
            <div className="rounded-lg border p-2.5" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
              <div className="font-bold" style={{ color: 'var(--heat)' }}>3. Memoria casei (Baza I)</div>
              <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                După fiecare oră, dacă eroarea nu e zero, ajustează fin baza pentru banda meteo curentă și o salvează în NVS pentru tot sezonul.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CHART 1: Auto-Calibration Evolution Over Time vs Outdoor Temp */}
      <section className="sh-card p-5" aria-label="Evoluție auto-calibrare TPI în timp versus temperatură exterioară">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">
              1. Evoluție TPI (P, Frână D &amp; Meteo) vs. Temperatură exterioară
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
              Cum combină controlerul eroarea (<code className="font-mono-tabular">P</code>), panta camerei (<code className="font-mono-tabular">D</code>) și tendința meteo pe 2 h (<code className="font-mono-tabular">T_ext_efectiv</code>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 rounded-full" style={{ background: 'var(--heat)' }} />
              <span>Frână D (%)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 rounded-full" style={{ background: 'var(--ok)' }} />
              <span>Comp. meteo (%)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3.5 border-t-2 border-dashed"
                style={{ borderColor: 'var(--frost)' }}
              />
              <span>Ext (°C)</span>
            </span>
          </div>
        </div>

        {/* Persistent zero-jump readout bar */}
        <div
          data-testid="algo-c1-readout"
          className="font-mono-tabular mt-3 flex h-[34px] items-center justify-between gap-3 overflow-hidden whitespace-nowrap rounded-xl border px-3 text-[11px]"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          {activeC1 ? (
            <>
              <div className="flex items-center gap-3 overflow-hidden">
                <span className="font-bold">{activeC1.label}</span>
                <span style={{ color: 'var(--frost)' }}>
                  Ext {activeC1.outdoorTemp.toFixed(1)}°C (B{activeC1.band})
                </span>
                <span>
                  Err {activeC1.errorC >= 0 ? '+' : ''}
                  {activeC1.errorC.toFixed(2)}°C
                </span>
                <span style={{ color: 'var(--heat)' }}>
                  Bază {activeC1.learnedBeforePct.toFixed(1)}% → {activeC1.learnedAfterPct.toFixed(1)}% (
                  {activeC1.deltaLearnedPct >= 0 ? '+' : ''}
                  {activeC1.deltaLearnedPct.toFixed(1)}%)
                </span>
                <span style={{ color: 'var(--ok)' }}>Meteo {activeC1.weatherCompPct.toFixed(1)}%</span>
              </div>
              <span
                className="shrink-0 truncate text-[10px] font-semibold"
                style={{ color: activeC1.nvsSaved ? 'var(--warn)' : 'var(--muted)' }}
              >
                {activeC1.nvsSaved ? '★ NVS salvat · ' : ''}
                {activeC1.reason}
              </span>
            </>
          ) : (
            <span style={{ color: 'var(--muted)' }}>Niciun ciclu înregistrat.</span>
          )}
        </div>

        <div className="mt-2.5 w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${c1W} ${c1H}`}
            className="h-auto w-full min-w-[540px] select-none"
            role="img"
            aria-label="Grafic evoluție auto-calibrare TPI în funcție de temperatura exterioară"
            onMouseLeave={() => setHoverCycleIdx(null)}
          >
            {/* Horizontal grid lines (Left Y: duty %) */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = c1PadT + c1PlotH * (1 - f);
              const valDuty = Math.round(dutyMax * f);
              const valOut = (tOutMin + tOutSpan * f).toFixed(0);
              return (
                <g key={f}>
                  <line
                    x1={c1PadL}
                    x2={c1W - c1PadR}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={c1PadL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="var(--muted)"
                    fontSize="10"
                    className="font-mono-tabular"
                  >
                    {valDuty}%
                  </text>
                  <text
                    x={c1W - c1PadR + 6}
                    y={y + 3.5}
                    textAnchor="start"
                    fill="var(--frost)"
                    fontSize="10"
                    className="font-mono-tabular"
                    opacity={0.85}
                  >
                    {valOut}°
                  </text>
                </g>
              );
            })}

            {/* Subtle error bars at bottom baseline */}
            {cycles.map((c, i) => {
              const x = c1X(i);
              const barH = Math.min(24, Math.abs(c.errorC) * 32);
              const positive = c.errorC >= 0;
              return (
                <rect
                  key={`err-${c.id}`}
                  x={x - 5}
                  y={c1PadT + c1PlotH - barH}
                  width={10}
                  height={barH}
                  rx={2}
                  fill={positive ? 'var(--heat)' : 'var(--frost)'}
                  opacity={i === activeC1Idx ? 0.36 : 0.16}
                />
              );
            })}

            {/* Outdoor temperature curve (dashed blue, right axis) */}
            <path
              d={outdoorPath}
              fill="none"
              stroke="var(--frost)"
              strokeWidth={1.75}
              strokeDasharray="5 4"
              opacity={0.9}
            />

            {/* Weather compensation curve (emerald, left axis) */}
            <path
              d={weatherCompPath}
              fill="none"
              stroke="var(--ok)"
              strokeWidth={1.75}
              opacity={0.85}
            />

            {/* Learned base duty curve (solid amber, left axis) */}
            <path d={learnedPath} fill="none" stroke="var(--heat)" strokeWidth={2.5} />

            {/* Active crosshair */}
            {activeC1 && (
              <line
                x1={c1X(activeC1Idx)}
                x2={c1X(activeC1Idx)}
                y1={c1PadT}
                y2={c1PadT + c1PlotH}
                stroke="var(--muted)"
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.6}
              />
            )}

            {/* Data point markers + NVS diamonds */}
            {cycles.map((c, i) => {
              const x = c1X(i);
              const yLearned = c1YDuty(c.learnedAfterPct);
              const yOut = c1YOut(c.outdoorTemp);
              const isSelected = i === activeC1Idx;
              return (
                <g key={c.id}>
                  <circle
                    cx={x}
                    cy={yOut}
                    r={isSelected ? 3.5 : 2}
                    fill="var(--frost)"
                    opacity={isSelected ? 1 : 0.75}
                  />
                  {c.nvsSaved ? (
                    <polygon
                      points={`${x},${yLearned - 5.5} ${x + 5.5},${yLearned} ${x},${yLearned + 5.5} ${x - 5.5},${yLearned}`}
                      fill="var(--warn)"
                      stroke="#16171b"
                      strokeWidth={1.2}
                    />
                  ) : (
                    <circle
                      cx={x}
                      cy={yLearned}
                      r={isSelected ? 4.5 : 2.8}
                      fill="var(--heat)"
                      stroke="#16171b"
                      strokeWidth={1}
                    />
                  )}
                </g>
              );
            })}

            {/* X-axis labels (every 3rd + last) */}
            {cycles.map((c, i) => {
              const step = cycles.length > 14 ? 3 : 2;
              if (i % step !== 0 && i !== cycles.length - 1) return null;
              return (
                <text
                  key={`xl-${c.id}`}
                  x={c1X(i)}
                  y={c1H - 8}
                  textAnchor="middle"
                  fill="var(--muted)"
                  fontSize="10"
                  className="font-mono-tabular"
                >
                  {c.label}
                </text>
              );
            })}

            {/* Hover hit columns */}
            {cycles.map((c, i) => {
              const colW = c1PlotW / Math.max(1, cycles.length);
              const x = c1X(i) - colW / 2;
              return (
                <rect
                  key={`hit-${c.id}`}
                  x={Math.max(c1PadL, x)}
                  y={c1PadT}
                  width={colW}
                  height={c1PlotH}
                  fill="transparent"
                  style={{ cursor: 'crosshair' }}
                  onMouseEnter={() => setHoverCycleIdx(i)}
                />
              );
            })}
          </svg>
        </div>
      </section>

      {/* CHART 2: 7 Outdoor Bands Learned Curve (AR-12) */}
      <section className="sh-card p-5" aria-label="Curbă învățată pe 7 benzi meteo AR-12">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">
              2. Curbă de auto-calibrare pe cele 7 benzi meteo
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
              Fiecare bandă de temperatură exterioară păstrează propria bază învățată (<code className="font-mono-tabular">learnedBands[0..6]</code>)
              peste care se adaugă compensarea meteo liniară. Benzile cu 0 eșantioane folosesc fallback din banda vecină.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--heat)' }} />
              <span>Bază învățată (%)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--ok)' }} />
              <span>Comp. meteo (%)</span>
            </span>
          </div>
        </div>

        {/* Persistent zero-jump readout bar */}
        <div
          data-testid="algo-c2-readout"
          className="font-mono-tabular mt-3 flex h-[34px] items-center justify-between gap-3 overflow-hidden whitespace-nowrap rounded-xl border px-3 text-[11px]"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-3 overflow-hidden">
            <span className="font-bold">
              Banda B{activeB2.idx} ({activeB2.label})
            </span>
            <span style={{ color: 'var(--heat)' }}>Bază: {activeB2.learned.toFixed(1)}%</span>
            <span style={{ color: 'var(--ok)' }}>Meteo: +{activeB2.meteo.toFixed(1)}%</span>
            <span>Total feedforward: {activeB2.combined.toFixed(1)}%</span>
          </div>
          <span
            className="shrink-0 text-[10px] font-semibold"
            style={{
              color:
                activeB2.idx === activeBand
                  ? 'var(--heat)'
                  : activeB2.samples === 0
                    ? 'var(--warn)'
                    : 'var(--muted)',
            }}
          >
            {activeB2.idx === activeBand ? 'ACTIV ACUM · ' : ''}
            {activeB2.samples > 0 ? `${activeB2.samples} cicluri învățate` : '0 probe (fallback bandă vecină)'}
          </span>
        </div>

        <div className="mt-2.5 w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${c2W} ${c2H}`}
            className="h-auto w-full min-w-[520px] select-none"
            role="img"
            aria-label="Curbă învățată pe cele 7 benzi de temperatură exterioară"
            onMouseLeave={() => setHoverBandIdx(null)}
          >
            {[0, 0.33, 0.66, 1].map((f) => {
              const y = c2PadT + c2PlotH * (1 - f);
              return (
                <g key={f}>
                  <line
                    x1={c2PadL}
                    x2={c2W - c2PadR}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={c2PadL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="var(--muted)"
                    fontSize="10"
                    className="font-mono-tabular"
                  >
                    {Math.round(bandMaxY * f)}%
                  </text>
                </g>
              );
            })}

            {bandData.map((b, i) => {
              const slotW = c2PlotW / 7;
              const cx = c2PadL + slotW * i + slotW / 2;
              const barW = Math.min(54, slotW * 0.56);
              const hLearned = (b.learned / bandMaxY) * c2PlotH;
              const hMeteo = (b.meteo / bandMaxY) * c2PlotH;
              const yLearned = c2PadT + c2PlotH - hLearned;
              const yMeteo = yLearned - hMeteo;
              const isLive = b.idx === activeBand;
              const isHover = (hoverBandIdx ?? activeBand) === b.idx;

              return (
                <g
                  key={b.label}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverBandIdx(i)}
                >
                  {isLive && (
                    <rect
                      x={cx - barW / 2 - 6}
                      y={c2PadT - 4}
                      width={barW + 12}
                      height={c2PlotH + 8}
                      rx={8}
                      fill="var(--heat)"
                      opacity={0.08}
                      stroke="var(--heat)"
                      strokeWidth={1}
                      strokeOpacity={0.55}
                    />
                  )}
                  {/* Learned base bar */}
                  <rect
                    x={cx - barW / 2}
                    y={yLearned}
                    width={barW}
                    height={Math.max(2, hLearned)}
                    rx={3}
                    fill="var(--heat)"
                    opacity={b.samples === 0 ? 0.35 : isHover ? 1 : 0.84}
                    strokeDasharray={b.samples === 0 ? '3 2' : undefined}
                    stroke={b.samples === 0 ? 'var(--heat)' : 'none'}
                  />
                  {/* Stacked linear weather compensation */}
                  {hMeteo > 0 && (
                    <rect
                      x={cx - barW / 2}
                      y={yMeteo}
                      width={barW}
                      height={hMeteo}
                      rx={3}
                      fill="var(--ok)"
                      opacity={isHover ? 0.92 : 0.7}
                    />
                  )}
                  {/* Value label above bar */}
                  <text
                    x={cx}
                    y={Math.max(11, yMeteo - 4)}
                    textAnchor="middle"
                    fill={isLive ? 'var(--heat)' : 'var(--fg)'}
                    fontSize="10"
                    fontWeight={isLive ? 700 : 600}
                    className="font-mono-tabular"
                  >
                    {b.combined.toFixed(0)}%
                  </text>
                  {/* Band label & sample count */}
                  <text
                    x={cx}
                    y={c2H - 15}
                    textAnchor="middle"
                    fill={isLive ? 'var(--heat)' : 'var(--fg)'}
                    fontSize="10"
                    fontWeight={isLive ? 700 : 500}
                    className="font-mono-tabular"
                  >
                    {b.label}
                  </text>
                  <text
                    x={cx}
                    y={c2H - 3}
                    textAnchor="middle"
                    fill={b.samples === 0 ? 'var(--warn)' : 'var(--muted)'}
                    fontSize="9"
                    className="font-mono-tabular"
                  >
                    {b.samples === 0 ? 'fallback' : `n=${b.samples}`}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* CHARTS 3 & 4: TPI Duty Breakdown + HeatUpModel EMA */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* CHART 3: Stacked TPI Duty Decomposition */}
        <section className="sh-card p-5" aria-label="Descompunere duty TPI P plus Meteo plus Învățat">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">3. Descompunere Duty TPI (P + Meteo + Învățat)</h3>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Formula live: <code className="font-mono-tabular">err / 1.5°C + D (−0.5×ΔT/h) + Meteo(T_ef)</code>
              </p>
            </div>
            <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--muted)' }}>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs" style={{ background: 'var(--frost)' }} />P
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs" style={{ background: 'var(--ok)' }} />Meteo
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs" style={{ background: 'var(--heat)' }} />Învățat
              </span>
            </div>
          </div>

          <div
            data-testid="algo-c3-readout"
            className="font-mono-tabular mt-3 flex h-[32px] items-center justify-between gap-2 overflow-hidden whitespace-nowrap rounded-xl border px-3 text-[11px]"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            {activeS3 && (
              <>
                <span className="font-bold">{activeS3.label}</span>
                <span style={{ color: 'var(--frost)' }}>
                  P {activeS3.pTermPct >= 0 ? '+' : ''}
                  {activeS3.pTermPct.toFixed(0)}%
                </span>
                <span style={{ color: 'var(--ok)' }}>M +{activeS3.weatherCompPct.toFixed(0)}%</span>
                <span style={{ color: 'var(--heat)' }}>I +{activeS3.learnedBeforePct.toFixed(0)}%</span>
                <span className="font-bold">Total {activeS3.totalDutyPct.toFixed(0)}%</span>
              </>
            )}
          </div>

          <div className="mt-2.5 w-full">
            <svg
              viewBox={`0 0 ${c3W} ${c3H}`}
              className="h-auto w-full select-none"
              role="img"
              aria-label="Descompunerea duty-ului TPI pe ultimele 12 cicluri"
              onMouseLeave={() => setHoverStackIdx(null)}
            >
              {[0, 50, 100].map((v) => {
                const y = c3PadT + c3PlotH * (1 - v / 100);
                return (
                  <g key={v}>
                    <line
                      x1={c3PadL}
                      x2={c3W - c3PadR}
                      y1={y}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={c3PadL - 5}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="var(--muted)"
                      fontSize="9.5"
                      className="font-mono-tabular"
                    >
                      {v}%
                    </text>
                  </g>
                );
              })}

              {recentCycles.map((c, i) => {
                const slotW = c3PlotW / Math.max(1, recentCycles.length);
                const barW = Math.min(20, slotW * 0.64);
                const x = c3PadL + i * slotW + (slotW - barW) / 2;
                const pPos = Math.max(0, c.pTermPct);
                const totalPos = Math.max(1, pPos + c.weatherCompPct + c.learnedBeforePct);
                const cap = Math.min(100, c.totalDutyPct);
                const scale = c.totalDutyPct > 0 ? cap / totalPos : 0;

                const hI = ((c.learnedBeforePct * scale) / 100) * c3PlotH;
                const hM = ((c.weatherCompPct * scale) / 100) * c3PlotH;
                const hP = ((pPos * scale) / 100) * c3PlotH;

                const yI = c3PadT + c3PlotH - hI;
                const yM = yI - hM;
                const yP = yM - hP;
                const isSel = i === activeS3Idx;

                return (
                  <g
                    key={c.id}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoverStackIdx(i)}
                  >
                    <rect
                      x={c3PadL + i * slotW}
                      y={c3PadT}
                      width={slotW}
                      height={c3PlotH}
                      fill={isSel ? 'var(--elev)' : 'transparent'}
                      opacity={isSel ? 0.5 : 0}
                    />
                    {hI > 0 && (
                      <rect
                        x={x}
                        y={yI}
                        width={barW}
                        height={hI}
                        rx={1.5}
                        fill="var(--heat)"
                        opacity={isSel ? 1 : 0.85}
                      />
                    )}
                    {hM > 0 && (
                      <rect
                        x={x}
                        y={yM}
                        width={barW}
                        height={hM}
                        rx={1.5}
                        fill="var(--ok)"
                        opacity={isSel ? 1 : 0.8}
                      />
                    )}
                    {hP > 0 && (
                      <rect
                        x={x}
                        y={yP}
                        width={barW}
                        height={hP}
                        rx={1.5}
                        fill="var(--frost)"
                        opacity={isSel ? 1 : 0.82}
                      />
                    )}
                    {(i % 3 === 0 || i === recentCycles.length - 1) && (
                      <text
                        x={x + barW / 2}
                        y={c3H - 8}
                        textAnchor="middle"
                        fill="var(--muted)"
                        fontSize="9"
                        className="font-mono-tabular"
                      >
                        {c.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        {/* CHART 4: HeatUpModel EMA 80/20 */}
        <section className="sh-card p-5" aria-label="Evoluție viteză încălzire HeatUpModel EMA">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">4. Viteză de încălzire HeatUpModel (EMA 80/20)</h3>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Probe valide (≥60 min, ΔT &gt; 0.2°C) față de curba mediată EMA folosită la estimarea timpului de încălzire.
              </p>
            </div>
            <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--muted)' }}>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--frost)' }} />
                Măsurat
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-3" style={{ background: 'var(--heat)' }} />
                EMA
              </span>
            </div>
          </div>

          <div
            data-testid="algo-c4-readout"
            className="font-mono-tabular mt-3 flex h-[32px] items-center justify-between gap-2 overflow-hidden whitespace-nowrap rounded-xl border px-3 text-[11px]"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            {activeH4 && (
              <>
                <span className="font-bold">{activeH4.label}</span>
                <span style={{ color: 'var(--frost)' }}>
                  Măsurat {activeH4.measuredRate.toFixed(2)} °C/h
                </span>
                <span style={{ color: 'var(--heat)' }}>EMA {activeH4.emaRate.toFixed(2)} °C/h</span>
                <span style={{ color: 'var(--muted)' }}>
                  +{activeH4.riseC.toFixed(2)}°C / {activeH4.durationMin}m
                </span>
              </>
            )}
          </div>

          <div className="mt-2.5 w-full">
            <svg
              viewBox={`0 0 ${c4W} ${c4H}`}
              className="h-auto w-full select-none"
              role="img"
              aria-label="Grafic evoluție viteză de încălzire HeatUpModel EMA"
              onMouseLeave={() => setHoverHeatIdx(null)}
            >
              {[0, 0.5, 1].map((f) => {
                const y = c4PadT + c4PlotH * (1 - f);
                const val = rateMin + rateSpan * f;
                return (
                  <g key={f}>
                    <line
                      x1={c4PadL}
                      x2={c4W - c4PadR}
                      y1={y}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={c4PadL - 5}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="var(--muted)"
                      fontSize="9.5"
                      className="font-mono-tabular"
                    >
                      {val.toFixed(2)}
                    </text>
                  </g>
                );
              })}

              {/* EMA convergence line */}
              <path d={emaPath} fill="none" stroke="var(--heat)" strokeWidth={2.25} />

              {/* Vertical connector between measured sample and EMA */}
              {heatSamples.map((h, i) => {
                const x = c4X(i);
                const ym = c4Y(h.measuredRate);
                const ye = c4Y(h.emaRate);
                const isSel = i === activeH4Idx;
                return (
                  <g
                    key={h.id}
                    style={{ cursor: 'crosshair' }}
                    onMouseEnter={() => setHoverHeatIdx(i)}
                  >
                    <line
                      x1={x}
                      x2={x}
                      y1={ym}
                      y2={ye}
                      stroke="var(--frost)"
                      strokeWidth={1}
                      opacity={isSel ? 0.85 : 0.35}
                    />
                    <circle
                      cx={x}
                      cy={ym}
                      r={isSel ? 4.5 : 3}
                      fill="var(--frost)"
                      stroke="#16171b"
                      strokeWidth={1}
                    />
                    <circle
                      cx={x}
                      cy={ye}
                      r={isSel ? 4 : 2.3}
                      fill="var(--heat)"
                    />
                    {(i % 2 === 0 || i === heatSamples.length - 1) && (
                      <text
                        x={x}
                        y={c4H - 8}
                        textAnchor="middle"
                        fill="var(--muted)"
                        fontSize="9"
                        className="font-mono-tabular"
                      >
                        S{h.id}
                      </text>
                    )}
                    <rect
                      x={x - c4PlotW / (heatSamples.length * 2)}
                      y={c4PadT}
                      width={c4PlotW / heatSamples.length}
                      height={c4PlotH}
                      fill="transparent"
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        </section>
      </div>

      {/* Audit Table + Firmware Persistence Status & Blueprint */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.55fr_1fr]">
        {/* Calibration Audit Table */}
        <section className="sh-card p-5" aria-label="Jurnal audit calibrare TPI">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Jurnal Cicluri TPI (Ultimele 10 cicluri)</h3>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Fiecare rând arată descompunerea exactă: P (eroare), D (frână pantă) și Meteo (tendință 2 h).
              </p>
            </div>
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
              Total: {cycles.length} cicluri
            </span>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                  <th className="py-2 pr-2">Ciclu</th>
                  <th className="px-2 py-2">Ext ef.</th>
                  <th className="px-2 py-2">Eroare</th>
                  <th className="px-2 py-2">P (%)</th>
                  <th className="px-2 py-2">Frână D</th>
                  <th className="px-2 py-2">Duty</th>
                  <th className="pl-2 py-2">Decizie algoritm</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {[...cycles]
                  .reverse()
                  .slice(0, 10)
                  .map((c) => (
                    <tr key={c.id} style={{ borderColor: 'var(--border)' }}>
                      <td className="font-mono-tabular py-2 pr-2 font-bold">{c.label}</td>
                      <td className="font-mono-tabular px-2 py-2 whitespace-nowrap">
                        <span style={{ color: 'var(--frost)' }}>{c.outdoorTemp.toFixed(1)}°</span>{' '}
                        <span style={{ color: 'var(--muted)' }}>(M {c.weatherCompPct.toFixed(0)}%)</span>
                      </td>
                      <td
                        className="font-mono-tabular px-2 py-2 font-semibold"
                        style={{ color: c.errorC >= 0 ? 'var(--heat)' : 'var(--frost)' }}
                      >
                        {c.errorC >= 0 ? '+' : ''}
                        {c.errorC.toFixed(2)}°
                      </td>
                      <td className="font-mono-tabular px-2 py-2 font-semibold" style={{ color: 'var(--idle)' }}>
                        {c.pTermPct >= 0 ? '+' : ''}
                        {c.pTermPct.toFixed(0)}%
                      </td>
                      <td
                        className="font-mono-tabular px-2 py-2 font-bold"
                        style={{
                          color:
                            (c.dTermPct ?? c.learnedAfterPct) > 0
                              ? 'var(--ok)'
                              : (c.dTermPct ?? c.learnedAfterPct) < 0
                                ? 'var(--warn)'
                                : 'var(--muted)',
                        }}
                      >
                        {(c.dTermPct ?? c.learnedAfterPct) >= 0 ? '+' : ''}
                        {(c.dTermPct ?? c.learnedAfterPct).toFixed(1)}%
                      </td>
                      <td className="font-mono-tabular px-2 py-2">{c.totalDutyPct.toFixed(0)}%</td>
                      <td className="pl-2 py-2 text-[11px]" style={{ color: 'var(--muted)' }}>
                        {c.nvsSaved && (
                          <span
                            className="mr-1.5 inline-block rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold"
                            style={{ background: 'var(--warn)', color: '#16171b' }}
                          >
                            NVS
                          </span>
                        )}
                        {c.reason}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Firmware Persistence Audit & Research Blueprint */}
        <section className="sh-card flex flex-col justify-between gap-3 p-5" aria-label="Stare persistență firmware ESP32">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold">
              <Database className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Memorie &amp; Retenție Sezonieră</span>
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              Datele învățate supraviețuiesc repornirilor și se păstrează pe tot sezonul rece.
            </p>

            <div className="mt-3 space-y-2.5 text-xs">
              <div
                className="rounded-xl border p-3"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <div className="font-bold" style={{ color: 'var(--ok)' }}>
                  Permanent în NVS (tot sezonul)
                </div>
                <ul className="mt-1 space-y-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                  <li>
                    • Cele 7 benzi <code className="font-mono-tabular">learnedBands[0..6]</code> + contoarele per zonă (salvate la Δ≥0.5% sau la fiecare 4 cicluri).
                  </li>
                  <li>
                    • Viteza de încălzire a șapei <code className="font-mono-tabular">HeatUpModel</code> EMA (°C/h).
                  </li>
                </ul>
              </div>

              <div
                className="rounded-xl border p-3"
                style={{ background: 'var(--elev)', borderColor: 'var(--ok)' }}
              >
                <div className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--ok)' }}>
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Jurnal circular în Flash (LittleFS)</span>
                </div>
                <ol className="mt-1 list-decimal space-y-1 pl-4 text-[11px]" style={{ color: 'var(--fg)' }}>
                  <li>
                    <code className="font-mono-tabular">/algo_log.bin</code>: ultimele 512 cicluri TPI (~7 zile pentru toate cele 3 zone).
                  </li>
                  <li>
                    <code className="font-mono-tabular">/heatup_log.bin</code>: ultimele 96 de porniri valide (≥60 min).
                  </li>
                  <li>
                    Endpoint live <code className="font-mono-tabular">GET /api/algo-history</code> + Export CSV.
                  </li>
                </ol>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* SECTION 5: Boiler Gas Flow Calibration & Heating vs DHW (ACM) Split */}
      {(() => {
        const gas = state.gas;
        const flowM3h = gas.measuredFlowM3h || state.params.gasFlameRate || 0.6;
        const flowLmin = (flowM3h * 1000) / 60;
        const isCalibrated = gas.calibrated ?? gas.readings.length >= 2;
        const todayHeat = gas.todayHeatM3 ?? gas.todayM3;
        const todayDhw = gas.todayDhwM3 ?? 0;

        // Build intervals from consecutive gas meter readings
        const intervals: Array<{
          label: string;
          totalM3: number;
          heatM3: number;
          dhwM3: number;
          runtimeMin: number | null;
          measuredRateH: number | null;
        }> = [];
        for (let i = 1; i < gas.readings.length; i++) {
          const r0 = gas.readings[i - 1];
          const r1 = gas.readings[i];
          const dM3 = Math.max(0, r1.index - r0.index);
          const dRunSec =
            r1.runtimeSec !== null && r0.runtimeSec !== null && r1.runtimeSec >= r0.runtimeSec
              ? r1.runtimeSec - r0.runtimeSec
              : null;
          const runMin = dRunSec !== null ? Math.round(dRunSec / 60) : null;
          const estHeat = dRunSec !== null ? Math.min(dM3, (dRunSec / 3600) * flowM3h) : dM3 * 0.7;
          const dhw = Math.max(0, dM3 - estHeat);
          const rateH = dRunSec !== null && dRunSec >= 600 ? dM3 / (dRunSec / 3600) : null;
          const dt = new Date(r1.time * 1000);
          const label =
            r1.time > 1000000000
              ? `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}`
              : `#${i}`;
          intervals.push({
            label,
            totalM3: Math.round(dM3 * 100) / 100,
            heatM3: Math.round(estHeat * 100) / 100,
            dhwM3: Math.round(dhw * 100) / 100,
            runtimeMin: runMin,
            measuredRateH: rateH !== null ? Math.round(rateH * 1000) / 1000 : null,
          });
        }
        const recentIntervals = intervals.slice(-8);
        const maxBarM3 = Math.max(1, ...recentIntervals.map((iv) => iv.totalM3));
        const gW = 760;
        const gH = 195;
        const gPadL = 44;
        const gPadR = 16;
        const gPadT = 22;
        const gPadB = 34;
        const gPlotW = gW - gPadL - gPadR;
        const gPlotH = gH - gPadT - gPadB;

        return (
          <section className="sh-card p-5" aria-label="Calibrare consum centrală și separare încălzire vs ACM">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold">
                  <Flame className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                  <span>5. Calibrarea Consumului Centralei (Încălzire vs. Apă Caldă Menajeră)</span>
                </h3>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Cum măsoară controller-ul consumul real în m³/min și cum separă gazul ars pentru podea față de ACM.
                </p>
              </div>
              <span
                className="rounded-lg border px-2.5 py-1 text-[11px] font-bold"
                style={{
                  background: 'var(--elev)',
                  borderColor: isCalibrated ? 'var(--ok)' : 'var(--warn)',
                  color: isCalibrated ? 'var(--ok)' : 'var(--warn)',
                }}
              >
                {isCalibrated ? '✓ Centrală calibrată (măsurare reală)' : 'Necalibrată (debit implicit)'}
              </span>
            </div>

            {/* 4 KPI cards + 2-step guide */}
            <div className="mt-3.5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              <div className="rounded-xl border p-3" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>Debit calibrat</div>
                <div className="font-mono-tabular mt-1 text-base font-extrabold" style={{ color: 'var(--heat)' }}>
                  {flowM3h.toFixed(3)} m³/h
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  {flowLmin.toFixed(1)} L/min ({(flowM3h / 60).toFixed(4)} m³/min)
                </div>
              </div>

              <div className="rounded-xl border p-3" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>Încălzire azi</div>
                <div className="font-mono-tabular mt-1 text-base font-extrabold" style={{ color: 'var(--fg)' }}>
                  {todayHeat.toFixed(2)} m³
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  ~{(todayHeat * gas.pricePerM3).toFixed(2)} Lei
                </div>
              </div>

              <div className="rounded-xl border p-3" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>ACM azi / total</div>
                <div className="font-mono-tabular mt-1 text-base font-extrabold" style={{ color: 'var(--frost)' }}>
                  {todayDhw.toFixed(2)} m³
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Total citit ACM: {(gas.dhwTotalM3 ?? 0).toFixed(2)} m³
                </div>
              </div>

              <div className="rounded-xl border p-3" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>Citiri contor salvate</div>
                <div className="font-mono-tabular mt-1 text-base font-extrabold">
                  {gas.readings.length} citiri
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Ultimul: {gas.lastReadingIndex !== null ? `${gas.lastReadingIndex.toFixed(3)} m³` : '—'}
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <div className="rounded-xl border p-3 text-[11px]" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="font-bold" style={{ color: 'var(--heat)' }}>Cum calibrezi în 2 pași (seara → dimineața)</div>
                <p className="mt-1 leading-relaxed" style={{ color: 'var(--muted)' }}>
                  Introduci indexul contorului <strong>seara</strong> (când nu se mai folosește apă caldă) și din nou{' '}
                  <strong>dimineața</strong>. Controller-ul împarte diferența de gaz la minutele exacte de ardere din
                  timpul nopții → obține consumul real per minut al centralei tale.
                </p>
              </div>
              <div className="rounded-xl border p-3 text-[11px]" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
                <div className="font-bold" style={{ color: 'var(--frost)' }}>Cum separă Încălzirea de ACM</div>
                <p className="mt-1 leading-relaxed" style={{ color: 'var(--muted)' }}>
                  Pe baza debitului calibrat, controller-ul știe exact cât gaz a ars pentru podea (<code className="font-mono-tabular">ore ardere × debit</code>).
                  Orice consum suplimentar față de indexul real citit pe contor este automat contabilizat ca{' '}
                  <strong>Apă Caldă Menajeră (ACM)</strong>.
                </p>
              </div>
            </div>

            {/* Stacked Interval Chart: Heating vs ACM per meter reading interval */}
            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>Consum măsurat între citirile contorului (m³)</span>
                <span className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block h-2 w-2 rounded-xs" style={{ background: 'var(--heat)' }} /> Încălzire (m³)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block h-2 w-2 rounded-xs" style={{ background: 'var(--frost)' }} /> ACM (m³)
                  </span>
                </span>
              </div>

              {recentIntervals.length === 0 ? (
                <div className="rounded-xl border p-4 text-center text-xs" style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}>
                  Adaugă cel puțin 2 citiri de contor (ex. seara și dimineața) din panoul „Consum gaz → Citire index” pentru a vedea graficul de calibrare.
                </div>
              ) : (
                <svg viewBox={`0 0 ${gW} ${gH}`} className="w-full overflow-visible" role="img" aria-label="Grafic calibrare gaz încălzire vs ACM">
                  {[0, 0.5, 1].map((f) => {
                    const y = gPadT + gPlotH * (1 - f);
                    return (
                      <g key={f}>
                        <line x1={gPadL} y1={y} x2={gW - gPadR} y2={y} stroke="var(--border)" strokeDasharray="3 3" />
                        <text x={gPadL - 6} y={y + 3} textAnchor="end" fill="var(--muted)" fontSize="10" className="font-mono-tabular">
                          {(maxBarM3 * f).toFixed(1)}
                        </text>
                      </g>
                    );
                  })}
                  {recentIntervals.map((iv, idx) => {
                    const slotW = gPlotW / recentIntervals.length;
                    const barW = Math.min(44, slotW * 0.55);
                    const x = gPadL + idx * slotW + (slotW - barW) / 2;
                    const hHeat = (iv.heatM3 / maxBarM3) * gPlotH;
                    const hDhw = (iv.dhwM3 / maxBarM3) * gPlotH;
                    const yHeat = gPadT + gPlotH - hHeat;
                    const yDhw = yHeat - hDhw;
                    return (
                      <g key={`${iv.label}-${idx}`}>
                        {hHeat > 0 && (
                          <rect x={x} y={yHeat} width={barW} height={hHeat} rx={3} fill="var(--heat)" opacity={0.9} />
                        )}
                        {hDhw > 0 && (
                          <rect x={x} y={yDhw} width={barW} height={hDhw} rx={3} fill="var(--frost)" opacity={0.85} />
                        )}
                        <text x={x + barW / 2} y={Math.max(11, yDhw - 4)} textAnchor="middle" fill="var(--fg)" fontSize="9.5" fontWeight="700" className="font-mono-tabular">
                          {iv.totalM3.toFixed(1)}m³
                        </text>
                        <text x={x + barW / 2} y={gH - 14} textAnchor="middle" fill="var(--muted)" fontSize="9.5" className="font-mono-tabular">
                          {iv.label}
                        </text>
                        {iv.measuredRateH !== null && (
                          <text x={x + barW / 2} y={gH - 3} textAnchor="middle" fill="var(--ok)" fontSize="8.5" className="font-mono-tabular">
                            {iv.measuredRateH.toFixed(2)}/h
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </section>
        );
      })()}
    </div>
  );
};

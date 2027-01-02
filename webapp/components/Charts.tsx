import React, { useMemo, useState } from 'react';
import { ZONE_CHART_COLORS } from '../engine/heatingEngine';
import { classifyAirQuality, effectiveChartDuty } from '../engine/tpiMath';
import { labelTicks, useBoxSize, useChartScrub } from './chartHooks';
import type {
  GasDailyPoint,
  GlobalHistoryPoint,
  HourlyOutdoorPoint,
  ZoneHistoryPoint,
  ZoneState,
} from '../engine/types';

function buildSmoothPath(points: Array<[number, number]>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i - 1] ?? points[i];
    const b = points[i];
    const c = points[i + 1];
    const e = points[i + 2] ?? c;
    const cp1x = b[0] + (c[0] - a[0]) / 6;
    const cp1y = b[1] + (c[1] - a[1]) / 6;
    const cp2x = c[0] - (e[0] - b[0]) / 6;
    const cp2y = c[1] - (e[1] - b[1]) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)} ${cp2x.toFixed(1)} ${cp2y.toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
  }
  return d;
}

function buildSmoothAreaWave(
  points: Array<[number, number]>,
  topY: number,
  baseY: number,
): { line: string; area: string } {
  if (points.length === 0) return { line: '', area: '' };
  const clampY = (y: number) => Math.max(topY, Math.min(baseY, y));
  if (points.length === 1) {
    const [px, py] = points[0];
    const p = `M ${px.toFixed(1)} ${py.toFixed(1)}`;
    return { line: p, area: `${p} V ${baseY.toFixed(1)} Z` };
  }
  let line = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i - 1] ?? points[i];
    const b = points[i];
    const c = points[i + 1];
    const e = points[i + 2] ?? c;
    const cp1x = b[0] + (c[0] - a[0]) / 6;
    const cp1y = clampY(b[1] + (c[1] - a[1]) / 6);
    const cp2x = c[0] - (e[0] - b[0]) / 6;
    const cp2y = clampY(c[1] - (e[1] - b[1]) / 6);
    line += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)} ${cp2x.toFixed(1)} ${cp2y.toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
  }
  const last = points[points.length - 1];
  const first = points[0];
  const area = `${line} L ${last[0].toFixed(1)} ${baseY.toFixed(1)} L ${first[0].toFixed(1)} ${baseY.toFixed(1)} Z`;
  return { line, area };
}

function buildStepPath(points: Array<[number, number]>): string {
  if (points.length === 0) return '';
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` H ${points[i][0].toFixed(1)} V ${points[i][1].toFixed(1)}`;
  }
  return d;
}

interface ZoneMiniChartProps {
  zoneName: string;
  data: ZoneHistoryPoint[];
}

// Memoised: the panel re-renders every second for the countdowns, the curves change only on a new sync
export const ZoneMiniChart: React.FC<ZoneMiniChartProps> = React.memo(({ zoneName, data }) => {
  const [metric, setMetric] = useState<'temp' | 'humidity'>('temp');
  const [boxRef, W, H] = useBoxSize(480, 120);
  const { hoverIdx: safeHoverIdx, overlayProps } = useChartScrub(data.length, 'slots');
  const L = 38;
  const R = 36;
  const T = 8;
  const B = 20;
  const pw = W - L - R;
  const ph = H - T - B;
  const n = Math.max(1, data.length);
  const hasHumidity = useMemo(
    () => data.some((d) => typeof d.humidity === 'number' && Number.isFinite(d.humidity) && d.humidity > 0),
    [data],
  );
  const activeMetric = metric === 'humidity' && hasHumidity ? 'humidity' : 'temp';

  const { minHum, maxHum } = useMemo(() => {
    const hs = data
      .map((d) => d.humidity)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const hMin = hs.length > 0 ? Math.min(30, Math.floor((Math.min(...hs) - 5) / 10) * 10) : 30;
    const hMax = hs.length > 0 ? Math.max(80, Math.ceil((Math.max(...hs) + 5) / 10) * 10) : 80;
    return { minHum: hMin, maxHum: Math.max(hMin + 20, hMax) };
  }, [data]);

  const { minRoom, maxRoom, minOut, maxOut, hasOutdoor } = useMemo(() => {
    const temps = data.flatMap((d) => [d.temp, d.target]).filter((v) => Number.isFinite(v) && v > 0);
    const outs = data.map((d) => d.outdoor).filter((v) => Number.isFinite(v) && v > -90);
    const tMin = temps.length > 0 ? Math.min(...temps) : 20;
    const tMax = temps.length > 0 ? Math.max(...temps) : 23;
    const rMin = Math.floor((tMin - 0.5) * 2) / 2;
    const rMax = Math.max(rMin + 2, Math.ceil((tMax + 0.5) * 2) / 2);
    const oMin = outs.length > 0 ? Math.floor(Math.min(...outs) - 1) : -5;
    const oMax = outs.length > 0 ? Math.max(oMin + 2, Math.ceil(Math.max(...outs) + 1)) : 10;
    return {
      minRoom: rMin,
      maxRoom: rMax,
      minOut: oMin,
      maxOut: oMax,
      hasOutdoor: outs.length > 0,
    };
  }, [data]);

  const x = (i: number) => L + ((i + 0.5) / n) * pw;
  const yRoom = (v: number) => T + ph - ((v - minRoom) / (maxRoom - minRoom)) * ph;
  const yOut = (v: number) => T + ph - ((v - minOut) / (maxOut - minOut)) * ph;
  const yHum = (v: number) => T + ph - ((v - minHum) / (maxHum - minHum)) * ph;
  const humPath = useMemo(() => {
    const pts: Array<[number, number]> = [];
    data.forEach((d, i) => {
      if (typeof d.humidity === 'number' && Number.isFinite(d.humidity) && d.humidity > 0) {
        pts.push([x(i), yHum(d.humidity)]);
      }
    });
    return buildSmoothPath(pts);
  }, [data, minHum, maxHum, W, H]);
  const humTicks = [minHum, Math.round((minHum + maxHum) / 2), maxHum];
  const waveGradId = `sh-zone-wave-${zoneName.replace(/[^a-zA-Z0-9]/g, '')}`;
  const dutyWave = useMemo(
    () =>
      buildSmoothAreaWave(
        data.map((d, i) => [
          x(i),
          T + ph - effectiveChartDuty(d.valve, d.isPartialHour, d.minutesOn, d.elapsedMinutes) * ph * 0.92,
        ]),
        T,
        T + ph,
      ),
    [data, W, H],
  );

  const tempPath = useMemo(
    () => buildSmoothPath(data.map((d, i) => [x(i), yRoom(d.temp)])),
    [data, minRoom, maxRoom, W, H],
  );
  const targetPath = useMemo(
    () => buildStepPath(data.map((d, i) => [x(i), yRoom(d.target)])),
    [data, minRoom, maxRoom, W, H],
  );
  const outPath = useMemo(() => {
    const pts: Array<[number, number]> = [];
    data.forEach((d, i) => {
      if (Number.isFinite(d.outdoor) && d.outdoor > -90) {
        pts.push([x(i), yOut(d.outdoor)]);
      }
    });
    return buildSmoothPath(pts);
  }, [data, minOut, maxOut, W, H]);

  const roomTicks = [minRoom, Math.round(((minRoom + maxRoom) / 2) * 10) / 10, maxRoom];
  const outTicks = [minOut, Math.round(((minOut + maxOut) / 2) * 10) / 10, maxOut];
  const activePoint = safeHoverIdx !== null ? data[safeHoverIdx] : data[data.length - 1];
  const isHovering = safeHoverIdx !== null;

  return (
    <div className="relative w-full">
      {hasHumidity && (
        <div className="mb-1.5 flex items-center justify-end">
          <div
            role="group"
            aria-label={`Metrică grafic ${zoneName}`}
            className="flex items-center gap-0.5 rounded-[8px] p-0.5"
            style={{ background: 'var(--elev)' }}
          >
            {(['temp', 'humidity'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={activeMetric === m}
                onClick={() => setMetric(m)}
                className="sh-spring-tap rounded-[6px] px-2 py-0.5 text-[10px] font-semibold"
                style={
                  activeMetric === m
                    ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {m === 'temp' ? 'Temp' : 'RH %'}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* Persistent, always-visible readout bar (zero layout shift on hover) */}
      <div
        className="font-mono-tabular mb-2 flex min-h-[28px] items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[10.5px] transition-colors duration-200 sm:px-2.5 sm:text-[11px]"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${isHovering ? (activeMetric === 'humidity' ? 'var(--ok)' : 'var(--heat)') : 'var(--border)'}`,
        }}
      >
        {activePoint ? (
          activeMetric === 'humidity' ? (
            <>
              <span className="shrink-0 font-semibold" style={{ color: isHovering ? 'var(--fg)' : 'var(--muted)' }}>
                {activePoint.hourLabel}
              </span>
              <span className="whitespace-nowrap">
                <span style={{ color: 'var(--muted)' }}>Umiditate </span>
                <strong style={{ color: 'var(--fg)' }}>
                  {activePoint.humidity !== undefined && activePoint.humidity > 0 ? `${activePoint.humidity}%` : '—'}
                </strong>
              </span>
              <span className="whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                Optim 40–60%
              </span>
            </>
          ) : (
            <>
              <span className="shrink-0 font-semibold" style={{ color: isHovering ? 'var(--fg)' : 'var(--muted)' }}>
                {activePoint.hourLabel}
              </span>
              <span className="whitespace-nowrap">
                <span className="hidden sm:inline">Cameră </span>
                <strong style={{ color: 'var(--fg)' }}>{activePoint.temp.toFixed(1)}°</strong>
              </span>
              <span className="whitespace-nowrap">
                <span style={{ color: 'var(--muted)' }}>Ț </span>
                <strong style={{ color: 'var(--heat)' }}>{activePoint.target.toFixed(1)}°</strong>
              </span>
              {Number.isFinite(activePoint.outdoor) && activePoint.outdoor > -90 && (
                <span className="whitespace-nowrap">
                  <span style={{ color: 'var(--muted)' }}>Ext </span>
                  <strong style={{ color: 'var(--idle)' }}>{activePoint.outdoor.toFixed(1)}°</strong>
                </span>
              )}
              <span className="whitespace-nowrap">
                <strong style={{ color: activePoint.valve > 0 ? 'var(--heat)' : 'var(--muted)' }}>
                  {`Activ ${Math.round(
                    effectiveChartDuty(
                      activePoint.valve,
                      activePoint.isPartialHour,
                      activePoint.minutesOn,
                      activePoint.elapsedMinutes,
                    ) * 100,
                  )}%${activePoint.isPartialHour ? ' (în curs)' : ''}`}
                </strong>
              </span>
            </>
          )
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără date istorice</span>
        )}
      </div>

      <div ref={boxRef} className="sh-chart-zone w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-full w-full"
        role="img"
        aria-label={`Istoric 24 de ore ${zoneName}${activeMetric === 'humidity' ? ' umiditate' : ''}`}
      >
        {activeMetric === 'humidity' ? (
          <>
            <rect
              x={L}
              y={yHum(60)}
              width={pw}
              height={Math.max(0, yHum(40) - yHum(60))}
              fill="var(--ok)"
              opacity={0.11}
            />
            {humTicks.map((v, idx) => (
              <g key={`ht-${idx}`}>
                <line x1={L} x2={W - R} y1={yHum(v)} y2={yHum(v)} stroke="var(--border)" strokeDasharray="3 3" />
                <text
                  x={L - 6}
                  y={yHum(v) + 3.5}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--muted)"
                  className="font-mono-tabular"
                >
                  {v}%
                </text>
              </g>
            ))}
            {labelTicks(data.length, pw, 5).map((idx) => {
              const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle';
              return (
                <text
                  key={`hx-${idx}`}
                  x={x(idx)}
                  y={H - 4}
                  textAnchor={anchor}
                  fontSize="11"
                  fill="var(--muted)"
                  className="font-mono-tabular"
                >
                  {data[idx]?.hourLabel}
                </text>
              );
            })}
            {humPath && <path d={humPath} fill="none" stroke="var(--idle)" strokeWidth={2.2} />}
            {safeHoverIdx !== null && data[safeHoverIdx]?.humidity !== undefined && (data[safeHoverIdx]?.humidity ?? 0) > 0 && (
              <circle
                cx={x(safeHoverIdx)}
                cy={yHum(data[safeHoverIdx].humidity ?? 50)}
                r={4}
                fill="var(--idle)"
                stroke="var(--surface)"
                strokeWidth={1.5}
              />
            )}
            {safeHoverIdx !== null && (
              <line
                x1={x(safeHoverIdx)}
                x2={x(safeHoverIdx)}
                y1={T}
                y2={T + ph}
                stroke="var(--fg)"
                strokeOpacity={0.35}
                strokeDasharray="2 2"
              />
            )}
            <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
          </>
        ) : (
        <>
        {roomTicks.map((v, idx) => {
          const yy = yRoom(v);
          return (
            <g key={`rt-${idx}`}>
              <line
                x1={L}
                x2={W - R}
                y1={yy}
                y2={yy}
                stroke="var(--border)"
                strokeDasharray="3 3"
              />
              <text
                x={L - 6}
                y={yy + 3.5}
                textAnchor="end"
                fontSize="11"
                fill="var(--muted)"
                className="font-mono-tabular"
              >
                {v.toFixed(1)}°
              </text>
            </g>
          );
        })}
        {hasOutdoor && outTicks.map((v, idx) => (
          <text
            key={`ot-${idx}`}
            x={W - R + 5}
            y={yOut(v) + 3.5}
            textAnchor="start"
            fontSize="11"
            fill="var(--idle)"
            opacity={0.85}
            className="font-mono-tabular"
          >
            {v.toFixed(1)}°
          </text>
        ))}

        {labelTicks(data.length, pw).map((i) => (
          <text
            key={`xl-${i}`}
            x={x(i)}
            y={H - 4}
            textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'}
            fontSize="11"
            fill="var(--muted)"
            className="font-mono-tabular"
          >
            {data[i]?.hourLabel ?? `${String(i).padStart(2, '0')}:00`}
          </text>
        ))}

        {/* Heating duty smooth wave area along bottom */}
        {dutyWave.area && (
          <>
            <defs>
              <linearGradient id={waveGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--heat)" stopOpacity={0.36} />
                <stop offset="70%" stopColor="var(--heat)" stopOpacity={0.12} />
                <stop offset="100%" stopColor="var(--heat)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <path d={dutyWave.area} fill={`url(#${waveGradId})`} />
            <path
              d={dutyWave.line}
              fill="none"
              stroke="var(--heat)"
              strokeWidth={1.2}
              strokeOpacity={0.48}
            />
          </>
        )}
        {(() => {
          const hoverPt = safeHoverIdx !== null ? data[safeHoverIdx] : undefined;
          const hoverValve = hoverPt
            ? effectiveChartDuty(hoverPt.valve, hoverPt.isPartialHour, hoverPt.minutesOn, hoverPt.elapsedMinutes)
            : 0;
          if (safeHoverIdx === null || hoverValve <= 0) return null;
          return (
            <circle
              cx={x(safeHoverIdx)}
              cy={T + ph - hoverValve * ph * 0.92}
              r={3}
              fill="var(--heat)"
              opacity={0.9}
            />
          );
        })()}

        {/* Outdoor curve */}
        {outPath && (
          <path
            d={outPath}
            fill="none"
            stroke="var(--idle)"
            strokeWidth={1.5}
            strokeDasharray="3 3"
            opacity={0.8}
          />
        )}

        {/* Target stepped dotted line */}
        <path
          d={targetPath}
          fill="none"
          stroke="var(--heat)"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          opacity={0.85}
        />

        {/* Room temperature smooth line */}
        <path d={tempPath} fill="none" stroke="var(--fg)" strokeWidth={2.2} />

        {safeHoverIdx !== null && data[safeHoverIdx] && (
          <circle
            cx={x(safeHoverIdx)}
            cy={yRoom(data[safeHoverIdx].temp)}
            r={4}
            fill="var(--fg)"
            stroke="var(--surface)"
            strokeWidth={1.5}
          />
        )}
        {safeHoverIdx !== null && (
          <line
            x1={x(safeHoverIdx)}
            x2={x(safeHoverIdx)}
            y1={T}
            y2={T + ph}
            stroke="var(--fg)"
            strokeOpacity={0.35}
            strokeDasharray="2 2"
          />
        )}
        <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
        </>
        )}
      </svg>
      </div>
    </div>
  );
});
ZoneMiniChart.displayName = 'ZoneMiniChart';

interface Outdoor24hMiniChartProps {
  data: HourlyOutdoorPoint[];
}

export const Outdoor24hMiniChart: React.FC<Outdoor24hMiniChartProps> = React.memo(({ data }) => {
  const [boxRef, W, H] = useBoxSize(340, 86);
  const { hoverIdx: safeHoverIdx, overlayProps } = useChartScrub(data.length, 'slots');
  const hasHum = useMemo(
    () => data.some((d) => typeof d.hum === 'number' && Number.isFinite(d.hum)),
    [data],
  );
  const L = 30;
  const R = hasHum ? 38 : 8;
  const T = 6;
  const B = 16;
  const pw = W - L - R;
  const ph = H - T - B;
  const n = Math.max(1, data.length);

  const { minT, maxT, hasTemp } = useMemo(() => {
    const temps = data
      .map((d) => d.temp)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (temps.length === 0) return { minT: -5, maxT: 10, hasTemp: false };
    const tMin = Math.floor(Math.min(...temps) - 1);
    const tMax = Math.max(tMin + 2, Math.ceil(Math.max(...temps) + 1));
    return { minT: tMin, maxT: tMax, hasTemp: true };
  }, [data]);

  const { minH, maxH } = useMemo(() => {
    const hs = data
      .map((d) => d.hum)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (hs.length === 0) return { minH: 40, maxH: 100 };
    return { minH: Math.min(40, Math.floor(Math.min(...hs) / 10) * 10), maxH: 100 };
  }, [data]);

  const x = (i: number) => L + ((i + 0.5) / n) * pw;
  const barW = Math.max(2, pw / n - 2);
  const yTemp = (v: number) => T + ph - ((v - minT) / (maxT - minT)) * ph;
  const yHum = (v: number) => T + ph - ((v - minH) / (maxH - minH)) * ph;
  const tempPath = useMemo(() => {
    const pts: Array<[number, number]> = [];
    data.forEach((d, i) => {
      if (typeof d.temp === 'number' && Number.isFinite(d.temp)) pts.push([x(i), yTemp(d.temp)]);
    });
    return buildSmoothPath(pts);
  }, [data, minT, maxT, W, H, R]);
  const humPath = useMemo(() => {
    if (!hasHum) return '';
    const pts: Array<[number, number]> = [];
    data.forEach((d, i) => {
      if (typeof d.hum === 'number' && Number.isFinite(d.hum)) pts.push([x(i), yHum(d.hum)]);
    });
    return buildSmoothPath(pts);
  }, [data, hasHum, minH, maxH, W, H, R]);

  const foundNow = data.findIndex((d) => d.isNow);
  const nowIdx = foundNow >= 0 ? foundNow : 0;
  const activeIdx = safeHoverIdx !== null ? safeHoverIdx : nowIdx;
  const activePt = data[activeIdx];
  const activeAq =
    activePt?.aqi !== undefined ? classifyAirQuality({ usAqi: activePt.aqi, pm25: activePt.pm25 }) : null;
  const phaseLabel = activeIdx === nowIdx ? 'Acum' : activeIdx < nowIdx ? 'Trecut' : 'Prognoză';
  const midnightIdx = data.findIndex((d, idx) => idx > 0 && d.label === '00:00');
  const tTicks = hasTemp ? [minT, maxT] : [];
  const xTicks =
    nowIdx > 0 && nowIdx < n - 1
      ? [0, nowIdx, n - 1]
      : labelTicks(data.length, pw, 4);

  return (
    <div className="sh-wall-mt mt-2.5 w-full">
      <div
        className="font-mono-tabular mb-1 flex min-h-[22px] items-center justify-between gap-1.5 rounded-lg px-2 py-0.5 text-[10.5px]"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${safeHoverIdx !== null ? 'var(--idle)' : 'var(--border)'}`,
        }}
      >
        {activePt ? (
          <>
            <span className="font-semibold" style={{ color: activeIdx === nowIdx ? 'var(--fg)' : 'var(--muted)' }}>
              {`${phaseLabel} · ${activePt.dayTag ? `${activePt.dayTag} ` : ''}${activePt.label}`}
            </span>
            <span className="flex items-center gap-2">
              {activePt.temp !== undefined && (
                <strong style={{ color: 'var(--idle)' }}>{activePt.temp.toFixed(1)}°</strong>
              )}
              {activePt.hum !== undefined && (
                <span style={{ color: 'color-mix(in srgb, var(--ok) 72%, var(--fg))' }}>{activePt.hum}%</span>
              )}
              {activePt.aqi !== undefined && activeAq && (
                <strong style={{ color: activeAq.colorVar }}>AQI {activePt.aqi}</strong>
              )}
            </span>
          </>
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără prognoză orară</span>
        )}
      </div>
      <div ref={boxRef} className="h-[86px] w-full">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-full w-full"
          role="img"
          aria-label="Evoluție -12h Acum +12h temperatură exterioară, umiditate și US AQI"
        >
          {nowIdx > 0 && nowIdx < n - 1 && (
            <rect
              x={x(nowIdx)}
              y={T}
              width={Math.max(0, W - R - x(nowIdx))}
              height={ph}
              fill="var(--fg)"
              opacity={0.045}
            />
          )}
          {tTicks.map((v, idx) => (
            <text
              key={`ot-${idx}`}
              x={L - 4}
              y={yTemp(v) + 3.5}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted)"
              className="font-mono-tabular"
            >
              {v}°
            </text>
          ))}
          {hasHum && [minH, maxH].map((v, idx) => (
            <text
              key={`oh-${idx}`}
              x={W - R + 5}
              y={yHum(v) + 3.5}
              textAnchor="start"
              fontSize="9.5"
              fill="color-mix(in srgb, var(--ok) 68%, var(--muted))"
              opacity={0.85}
              className="font-mono-tabular"
            >
              {v}%
            </text>
          ))}
          {midnightIdx > 0 && midnightIdx !== nowIdx && (
            <line
              x1={x(midnightIdx)}
              x2={x(midnightIdx)}
              y1={T}
              y2={T + ph}
              stroke="var(--border)"
              strokeDasharray="2 2"
              opacity={0.65}
            />
          )}
          {data.map((d, i) => {
            if (d.aqi === undefined || !Number.isFinite(d.aqi)) return null;
            const info = classifyAirQuality({ usAqi: d.aqi, pm25: d.pm25 });
            const hRatio = Math.max(0.08, Math.min(1, d.aqi / 200));
            const bh = hRatio * ph * 0.88;
            return (
              <rect
                key={`aq-${i}`}
                x={x(i) - barW / 2}
                y={T + ph - bh}
                width={barW}
                height={bh}
                rx={1.5}
                fill={info.colorVar}
                opacity={activeIdx === i ? 0.62 : 0.24}
              />
            );
          })}
          {humPath && (
            <path
              d={humPath}
              fill="none"
              stroke="color-mix(in srgb, var(--ok) 72%, var(--fg))"
              strokeWidth={1.35}
              strokeDasharray="3 2.5"
              opacity={0.78}
            />
          )}
          {tempPath && <path d={tempPath} fill="none" stroke="var(--idle)" strokeWidth={1.9} />}
          {nowIdx > 0 && nowIdx < n - 1 && (
            <line
              x1={x(nowIdx)}
              x2={x(nowIdx)}
              y1={T}
              y2={T + ph}
              stroke="var(--fg)"
              strokeOpacity={0.4}
              strokeDasharray="2 2"
            />
          )}
          {activePt?.hum !== undefined && (
            <circle
              cx={x(activeIdx)}
              cy={yHum(activePt.hum)}
              r={2.8}
              fill="var(--ok)"
              stroke="var(--surface)"
              strokeWidth={1.1}
            />
          )}
          {activePt?.temp !== undefined && (
            <circle
              cx={x(activeIdx)}
              cy={yTemp(activePt.temp)}
              r={3.2}
              fill="var(--idle)"
              stroke="var(--surface)"
              strokeWidth={1.2}
            />
          )}
          {xTicks.map((idx) => {
            const isCenterNow = nowIdx > 0 && nowIdx < n - 1 && idx === nowIdx;
            const label = isCenterNow ? 'Acum' : `${data[idx]?.label.slice(0, 2)}h`;
            return (
              <text
                key={`ox-${idx}`}
                x={x(idx)}
                y={H - 3}
                textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'}
                fontSize={isCenterNow ? '10' : '10'}
                fontWeight={isCenterNow ? '700' : '400'}
                fill={isCenterNow ? 'var(--fg)' : 'var(--muted)'}
                className="font-mono-tabular"
              >
                {label}
              </text>
            );
          })}
          <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
        </svg>
      </div>
      <div className="mt-1 flex items-center justify-center gap-3 text-[10px]" style={{ color: 'var(--muted)' }}>
        <span className="inline-flex items-center gap-1">
          <i className="inline-block h-0.5 w-3 rounded-full" style={{ background: 'var(--idle)' }} />
          Temp
        </span>
        {hasHum && (
          <span className="inline-flex items-center gap-1">
            <i
              className="inline-block h-0 w-3 border-t border-dashed"
              style={{ borderColor: 'color-mix(in srgb, var(--ok) 72%, var(--fg))' }}
            />
            Umiditate
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <i className="inline-block h-2 w-2 rounded-[2px]" style={{ background: 'var(--heat)', opacity: 0.65 }} />
          US AQI
        </span>
      </div>
    </div>
  );
});
Outdoor24hMiniChart.displayName = 'Outdoor24hMiniChart';

function parseHourMinute(label: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(label);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

/** Merge 24h zone label lists while preserving fast base order when labels already match. */
export function mergeTelemetry24hLabels(baseLabels: string[], zoneLabelLists: string[][]): string[] {
  const baseUnique: string[] = [];
  const baseSet = new Set<string>();
  for (const lbl of baseLabels) {
    if (!baseSet.has(lbl)) {
      baseSet.add(lbl);
      baseUnique.push(lbl);
    }
  }
  const hasNewLabels = zoneLabelLists.some((list) => list.some((lbl) => !baseSet.has(lbl)));
  if (!hasNewLabels) return baseUnique;

  const union: string[] = [...baseUnique];
  const unionSet = new Set<string>(baseUnique);
  for (const list of zoneLabelLists) {
    for (const lbl of list) {
      if (!unionSet.has(lbl)) {
        unionSet.add(lbl);
        union.push(lbl);
      }
    }
  }

  const parsed = new Map<string, number>();
  let allClockLabels = union.length > 0;
  for (const lbl of union) {
    const mins = parseHourMinute(lbl);
    if (mins === null) {
      allClockLabels = false;
      break;
    }
    parsed.set(lbl, mins);
  }

  if (allClockLabels && baseUnique.length > 0) {
    const baseLastMod = parsed.get(baseUnique[baseUnique.length - 1])!;
    let endMod = baseLastMod;
    const anchored = new Set<string>(baseUnique);
    const pending = zoneLabelLists.filter((list) => list.some((lbl) => !baseSet.has(lbl)));
    let madeProgress = true;
    while (madeProgress && pending.length > 0) {
      madeProgress = false;
      for (let idx = pending.length - 1; idx >= 0; idx -= 1) {
        const list = pending[idx];
        let lastSharedIdx = -1;
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (anchored.has(list[i])) {
            lastSharedIdx = i;
            break;
          }
        }
        if (lastSharedIdx < 0) continue;
        if (lastSharedIdx < list.length - 1) {
          const anchorMod = parsed.get(list[lastSharedIdx])!;
          const tailMod = parsed.get(list[list.length - 1])!;
          const tailDist = (tailMod - anchorMod + 1440) % 1440;
          const endDist = (endMod - anchorMod + 1440) % 1440;
          if (tailDist > endDist) endMod = tailMod;
        }
        for (const lbl of list) anchored.add(lbl);
        pending.splice(idx, 1);
        madeProgress = true;
      }
    }

    if (pending.length > 0) {
      // Disjoint components: sort on the 24h circle and break at the largest gap (tie -> endMod last).
      const asc = [...union].sort((a, b) => parsed.get(a)! - parsed.get(b)!);
      let bestEndIdx = asc.length - 1;
      let bestGap = -1;
      for (let i = 0; i < asc.length; i += 1) {
        const cur = parsed.get(asc[i])!;
        const nxt = parsed.get(asc[(i + 1) % asc.length])!;
        const gap = (nxt - cur + 1440) % 1440 || 1440;
        if (gap > bestGap || (gap === bestGap && cur === endMod)) {
          bestGap = gap;
          bestEndIdx = i;
        }
      }
      const startIdx = (bestEndIdx + 1) % asc.length;
      return [...asc.slice(startIdx), ...asc.slice(0, startIdx)];
    }

    return [...union].sort(
      (a, b) =>
        ((parsed.get(a)! - endMod - 1 + 1440) % 1440) -
        ((parsed.get(b)! - endMod - 1 + 1440) % 1440),
    );
  }

  // Non-clock fallback: anchor-based insertion preserving existing order.
  const labels = [...baseUnique];
  const labelSet = new Set<string>(baseUnique);
  for (const list of zoneLabelLists) {
    if (list.every((lbl) => labelSet.has(lbl))) continue;
    let lastAnchorIdx = -1;
    for (let i = 0; i < list.length; i += 1) {
      const lbl = list[i];
      if (labelSet.has(lbl)) {
        lastAnchorIdx = labels.indexOf(lbl);
        continue;
      }
      let insertIdx = lastAnchorIdx >= 0 ? lastAnchorIdx + 1 : labels.length;
      if (lastAnchorIdx < 0) {
        for (let j = i + 1; j < list.length; j += 1) {
          const nextIdx = labels.indexOf(list[j]);
          if (nextIdx >= 0) {
            insertIdx = nextIdx;
            break;
          }
        }
      }
      labels.splice(insertIdx, 0, lbl);
      labelSet.add(lbl);
      lastAnchorIdx = insertIdx;
    }
  }
  return labels;
}

interface GlobalTelemetryChartProps {
  range: '24h' | '5d';
  metric?: 'temp' | 'humidity';
  zones: ZoneState[];
  history5d: GlobalHistoryPoint[];
}

interface DynamicTelemetryPoint {
  label: string;
  zoneTemps: Record<number, number>;
  zoneHumidities: Record<number, number>;
  outdoor: number;
  boilerDuty: number; // 0..1 proportion of interval with boiler firing
  isPartialHour?: boolean;
  boilerMinutesOn?: number;
  elapsedMinutes?: number;
}

/** Zones get a new reference on every countdown tick; only the fields the chart draws matter. */
function sameTelemetryProps(a: GlobalTelemetryChartProps, b: GlobalTelemetryChartProps): boolean {
  return (
    a.range === b.range &&
    a.metric === b.metric &&
    a.history5d === b.history5d &&
    a.zones.length === b.zones.length &&
    a.zones.every((z, i) => {
      const o = b.zones[i];
      return z.id === o.id && z.shortName === o.shortName && z.name === o.name && z.history24h === o.history24h;
    })
  );
}

export const GlobalTelemetryChart: React.FC<GlobalTelemetryChartProps> = React.memo(({
  range,
  metric = 'temp',
  zones,
  history5d,
}) => {
  const [boxRef, W, H] = useBoxSize(400, 164);
  const L = 38;
  const R = 36;
  const T = 8;
  const B = 20;
  const pw = W - L - R;
  const ph = H - T - B;

  const series: DynamicTelemetryPoint[] = useMemo(() => {
    if (range === '5d') {
      return history5d.map((p) => {
        const zoneTemps: Record<number, number> = {};
        zones.forEach((z, idx) => {
          const fromMap = p.zoneTemps?.[z.id];
          if (typeof fromMap === 'number' && Number.isFinite(fromMap) && fromMap > 1) {
            zoneTemps[z.id] = fromMap;
          } else if (!p.zoneTemps) {
            // Simulator fallback only when no zoneTemps map is present (Z1..Z3)
            if (idx === 0 && Number.isFinite(p.z1) && p.z1 > 1) zoneTemps[z.id] = p.z1;
            else if (idx === 1 && Number.isFinite(p.z2) && p.z2 > 1) zoneTemps[z.id] = p.z2;
            else if (idx === 2 && Number.isFinite(p.z3) && p.z3 > 1) zoneTemps[z.id] = p.z3;
          }
        });
        const duty =
          typeof p.boilerDuty === 'number' && Number.isFinite(p.boilerDuty)
            ? Math.max(0, Math.min(1, p.boilerDuty))
            : p.boilerOn
              ? 1
              : 0;
        return {
          label: p.label,
          zoneTemps,
          zoneHumidities: p.zoneHumidities ?? {},
          outdoor: p.outdoor,
          boilerDuty: duty,
        };
      });
    }

    const baseHistory = zones.reduce<ZoneHistoryPoint[]>(
      (best, z) => (z.history24h.length > best.length ? z.history24h : best),
      [],
    );
    const byZoneLabel = zones.map((z) => {
      const m = new Map<string, ZoneHistoryPoint>();
      z.history24h.forEach((p) => m.set(p.hourLabel, p));
      return { z, byLabel: m };
    });
    const baseOutdoorByLabel = new Map<string, number>();
    for (const pt of baseHistory) {
      if (!baseOutdoorByLabel.has(pt.hourLabel) && Number.isFinite(pt.outdoor) && pt.outdoor > -90) {
        baseOutdoorByLabel.set(pt.hourLabel, pt.outdoor);
      }
    }
    const labels = mergeTelemetry24hLabels(
      baseHistory.map((pt) => pt.hourLabel),
      zones.filter((z) => z.history24h !== baseHistory).map((z) => z.history24h.map((p) => p.hourLabel)),
    );
    return labels.map((label) => {
      const zoneTemps: Record<number, number> = {};
      const zoneHumidities: Record<number, number> = {};
      let maxValveDuty = 0;
      let explicitBoilerDuty: number | undefined;
      let isPartialHour = false;
      let boilerMinutesOn: number | undefined;
      let elapsedMinutes: number | undefined;
      let outdoor = baseOutdoorByLabel.get(label) ?? Number.NaN;
      byZoneLabel.forEach(({ z, byLabel }) => {
        const zPt = byLabel.get(label);
        if (!zPt) return;
        if (Number.isFinite(zPt.temp) && zPt.temp > 1) {
          zoneTemps[z.id] = zPt.temp;
        }
        if (typeof zPt.humidity === 'number' && Number.isFinite(zPt.humidity) && zPt.humidity > 0) {
          zoneHumidities[z.id] = zPt.humidity;
        }
        if (!Number.isFinite(outdoor) && Number.isFinite(zPt.outdoor) && zPt.outdoor > -90) {
          outdoor = zPt.outdoor;
        }
        if (typeof zPt.boilerDuty === 'number' && Number.isFinite(zPt.boilerDuty)) {
          explicitBoilerDuty = zPt.boilerDuty;
        }
        if (zPt.isPartialHour) isPartialHour = true;
        if (typeof zPt.boilerMinutesOn === 'number' && Number.isFinite(zPt.boilerMinutesOn)) {
          boilerMinutesOn = zPt.boilerMinutesOn;
        }
        if (typeof zPt.elapsedMinutes === 'number' && Number.isFinite(zPt.elapsedMinutes)) {
          elapsedMinutes = Math.max(elapsedMinutes ?? 0, zPt.elapsedMinutes);
        }
        if ((zPt.valve ?? 0) > maxValveDuty) maxValveDuty = zPt.valve ?? 0;
      });
      const duty =
        typeof explicitBoilerDuty === 'number'
          ? Math.max(0, Math.min(1, explicitBoilerDuty))
          : Math.max(0, Math.min(1, maxValveDuty));
      return {
        label,
        zoneTemps,
        zoneHumidities,
        outdoor,
        boilerDuty: duty,
        isPartialHour,
        boilerMinutesOn,
        elapsedMinutes,
      };
    });
  }, [range, zones, history5d]);

  const n = Math.max(1, series.length);
  const { hoverIdx: safeHoverIdx, overlayProps } = useChartScrub(series.length, 'edges');

  const { minRoom, maxRoom, minOut, maxOut, hasOutdoor } = useMemo(() => {
    const rooms = series.flatMap((p) => Object.values(p.zoneTemps)).filter((v) => Number.isFinite(v) && v > 0);
    const outs = series.map((p) => p.outdoor).filter((v) => Number.isFinite(v) && v > -90);
    const tMin = rooms.length > 0 ? Math.min(...rooms) : 20;
    const tMax = rooms.length > 0 ? Math.max(...rooms) : 24;
    const rMin = Math.floor((tMin - 0.5) * 2) / 2;
    const rMax = Math.max(rMin + 2, Math.ceil((tMax + 0.5) * 2) / 2);
    const oMin = outs.length > 0 ? Math.floor(Math.min(...outs) - 1) : -5;
    const oMax = outs.length > 0 ? Math.max(oMin + 2, Math.ceil(Math.max(...outs) + 1)) : 10;
    return {
      minRoom: rMin,
      maxRoom: rMax,
      minOut: oMin,
      maxOut: oMax,
      hasOutdoor: outs.length > 0,
    };
  }, [series]);

  const x = (i: number) => L + (n > 1 ? (i / (n - 1)) * pw : pw / 2);
  const yRoom = (v: number) => T + ph - ((v - minRoom) / (maxRoom - minRoom)) * ph;
  const yOut = (v: number) => T + ph - ((v - minOut) / (maxOut - minOut)) * ph;

  const zonePaths = useMemo(
    () =>
      zones
        .map((z, idx) => {
          const pts: Array<[number, number]> = [];
          series.forEach((p, i) => {
            const val = p.zoneTemps[z.id];
            if (typeof val === 'number' && Number.isFinite(val)) {
              pts.push([x(i), yRoom(val)]);
            }
          });
          if (pts.length < 1) return null;
          return {
            zoneId: z.id,
            color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length],
            strokeWidth: idx === 0 ? 2.1 : 1.75,
            d: buildSmoothPath(pts),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [zones, series, minRoom, maxRoom, W, H],
  );

  const pathOut = useMemo(() => {
    const pts: Array<[number, number]> = [];
    series.forEach((p, i) => {
      if (Number.isFinite(p.outdoor) && p.outdoor > -90) {
        pts.push([x(i), yOut(p.outdoor)]);
      }
    });
    return buildSmoothPath(pts);
  }, [series, minOut, maxOut, W, H]);

  const { minHum, maxHum, hasHumidity } = useMemo(() => {
    const hs = series.flatMap((p) => Object.values(p.zoneHumidities)).filter((v) => Number.isFinite(v) && v > 0);
    if (hs.length === 0) return { minHum: 30, maxHum: 80, hasHumidity: false };
    const hMin = Math.min(30, Math.floor((Math.min(...hs) - 5) / 10) * 10);
    const hMax = Math.max(80, Math.ceil((Math.max(...hs) + 5) / 10) * 10);
    return { minHum: hMin, maxHum: Math.max(hMin + 20, hMax), hasHumidity: true };
  }, [series]);

  const yHum = (v: number) => T + ph - ((v - minHum) / (maxHum - minHum)) * ph;
  const humTicks = [minHum, Math.round((minHum + maxHum) / 2), maxHum];
  const zoneHumPaths = useMemo(
    () =>
      zones
        .map((z, idx) => {
          const pts: Array<[number, number]> = [];
          series.forEach((p, i) => {
            const val = p.zoneHumidities[z.id];
            if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
              pts.push([x(i), yHum(val)]);
            }
          });
          if (pts.length < 1) return null;
          return {
            zoneId: z.id,
            color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length],
            strokeWidth: idx === 0 ? 2.1 : 1.75,
            d: buildSmoothPath(pts),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [zones, series, minHum, maxHum, W, H],
  );

  const roomTicks = [minRoom, Math.round(((minRoom + maxRoom) / 2) * 10) / 10, maxRoom];
  const outTicks = [minOut, Math.round(((minOut + maxOut) / 2) * 10) / 10, maxOut];
  const labelIndices = labelTicks(series.length, pw, range === '24h' ? 5 : 4);
  const activePoint = safeHoverIdx !== null ? series[safeHoverIdx] : series[series.length - 1];
  const isHovering = safeHoverIdx !== null;

  if (metric === 'humidity' && !hasHumidity) {
    return (
      <div
        className="sh-chart-global flex items-center justify-center rounded-xl px-4 text-center text-xs"
        style={{ background: 'var(--elev)', color: 'var(--muted)' }}
        role="status"
      >
        Umiditatea pe camere se înregistrează pe Cloud (sh-hub) începând de acum.
      </div>
    );
  }

  return (
    <div className="relative w-full">
      {/* Persistent, always-visible readout bar (zero layout shift on hover) */}
      <div
        className="font-mono-tabular mb-2 flex min-h-[30px] flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2.5 py-1 text-[11px] transition-colors duration-200"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${isHovering ? (metric === 'humidity' ? 'var(--ok)' : 'var(--heat)') : 'var(--border)'}`,
        }}
      >
        {activePoint ? (
          metric === 'humidity' ? (
            <>
              <span className="font-semibold" style={{ color: isHovering ? 'var(--fg)' : 'var(--muted)' }}>
                {activePoint.label}
              </span>
              {zones.map((z, idx) => {
                const val = activePoint.zoneHumidities[z.id];
                if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
                return (
                  <span
                    key={z.id}
                    style={{ color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                  >
                    {z.shortName}: {val}%
                  </span>
                );
              })}
            </>
          ) : (
            <>
              <span className="font-semibold" style={{ color: isHovering ? 'var(--fg)' : 'var(--muted)' }}>
                {activePoint.label}
              </span>
              {zones.map((z, idx) => {
                const val = activePoint.zoneTemps[z.id];
                if (typeof val !== 'number' || !Number.isFinite(val)) return null;
                return (
                  <span
                    key={z.id}
                    style={{ color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                  >
                    {z.shortName}: {val.toFixed(1)}°
                  </span>
                );
              })}
              {Number.isFinite(activePoint.outdoor) && activePoint.outdoor > -90 && (
                <span style={{ color: 'var(--idle)' }}>Ext: {activePoint.outdoor.toFixed(1)}°</span>
              )}
              <span style={{ color: activePoint.boilerDuty > 0 ? 'var(--heat)' : 'var(--muted)' }}>
                {`Ardere: ${Math.round(
                  effectiveChartDuty(
                    activePoint.boilerDuty,
                    range === '24h' && activePoint.isPartialHour,
                    activePoint.boilerMinutesOn,
                    activePoint.elapsedMinutes,
                  ) * 100,
                )}%${range === '24h' && activePoint.isPartialHour ? ' (în curs)' : ''}`}
              </span>
            </>
          )
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără date telemetrie</span>
        )}
      </div>

      <div ref={boxRef} className="sh-chart-global w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-full w-full"
        role="img"
        aria-label={`Telemetrie ${range === '24h' ? '24 de ore' : '5 zile'}${metric === 'humidity' ? ' umiditate' : ''}, toate camerele`}
      >
        {metric === 'humidity' ? (
          <>
            <rect
              x={L}
              y={yHum(60)}
              width={pw}
              height={Math.max(0, yHum(40) - yHum(60))}
              fill="var(--ok)"
              opacity={0.11}
            />
            {humTicks.map((v, idx) => (
              <g key={`gh-${idx}`}>
                <line x1={L} x2={W - R} y1={yHum(v)} y2={yHum(v)} stroke="var(--border)" strokeDasharray="3 3" />
                <text
                  x={L - 6}
                  y={yHum(v) + 3.5}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--muted)"
                  className="font-mono-tabular"
                >
                  {v}%
                </text>
              </g>
            ))}
            {labelIndices.map((idx) => {
              const pt = series[idx];
              if (!pt) return null;
              const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle';
              return (
                <text
                  key={`ghx-${idx}`}
                  x={x(idx)}
                  y={H - 4}
                  textAnchor={anchor}
                  fontSize="11"
                  fill="var(--muted)"
                  className="font-mono-tabular"
                >
                  {pt.label}
                </text>
              );
            })}
            {[...zoneHumPaths].reverse().map((zp) => (
              <path key={`hp-${zp.zoneId}`} d={zp.d} fill="none" stroke={zp.color} strokeWidth={zp.strokeWidth} />
            ))}
            {safeHoverIdx !== null &&
              zones.map((z, idx) => {
                const val = series[safeHoverIdx]?.zoneHumidities[z.id];
                if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
                return (
                  <circle
                    key={`ghd-${z.id}`}
                    cx={x(safeHoverIdx)}
                    cy={yHum(val)}
                    r={3.8}
                    fill={ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length]}
                    stroke="var(--surface)"
                    strokeWidth={1.4}
                  />
                );
              })}
            {safeHoverIdx !== null && (
              <line
                x1={x(safeHoverIdx)}
                x2={x(safeHoverIdx)}
                y1={T}
                y2={T + ph}
                stroke="var(--fg)"
                strokeOpacity={0.3}
                strokeDasharray="2 2"
              />
            )}
            <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
          </>
        ) : (
        <>
        {roomTicks.map((v, idx) => {
          const yy = yRoom(v);
          return (
            <g key={`gr-${idx}`}>
              <line x1={L} x2={W - R} y1={yy} y2={yy} stroke="var(--border)" strokeDasharray="3 3" />
              <text
                x={L - 6}
                y={yy + 3.5}
                textAnchor="end"
                fontSize="11"
                fill="var(--muted)"
                className="font-mono-tabular"
              >
                {v.toFixed(1)}°
              </text>
            </g>
          );
        })}
        {hasOutdoor && outTicks.map((v, idx) => (
          <text
            key={`go-${idx}`}
            x={W - R + 6}
            y={yOut(v) + 3.5}
            textAnchor="start"
            fontSize="11"
            fill="var(--idle)"
            opacity={0.85}
            className="font-mono-tabular"
          >
            {v.toFixed(1)}°
          </text>
        ))}

        {labelIndices.map((idx) => {
          const pt = series[idx];
          if (!pt) return null;
          const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle';
          return (
            <text
              key={`gx-${idx}`}
              x={x(idx)}
              y={H - 4}
              textAnchor={anchor}
              fontSize="11"
              fill="var(--muted)"
              className="font-mono-tabular"
            >
              {pt.label}
            </text>
          );
        })}

        {/* Boiler firing duty smooth wave area */}
        {(() => {
          const gWave = buildSmoothAreaWave(
            series.map((p, i) => [
              x(i),
              T + ph - effectiveChartDuty(p.boilerDuty, p.isPartialHour, p.boilerMinutesOn, p.elapsedMinutes) * ph * 0.92,
            ]),
            T,
            T + ph,
          );
          if (!gWave.area) return null;
          const gId = `sh-global-wave-${range}`;
          const hoverPt = safeHoverIdx !== null ? series[safeHoverIdx] : undefined;
          const hoverDuty = hoverPt
            ? effectiveChartDuty(hoverPt.boilerDuty, hoverPt.isPartialHour, hoverPt.boilerMinutesOn, hoverPt.elapsedMinutes)
            : 0;
          return (
            <>
              <defs>
                <linearGradient id={gId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--heat)" stopOpacity={0.34} />
                  <stop offset="70%" stopColor="var(--heat)" stopOpacity={0.11} />
                  <stop offset="100%" stopColor="var(--heat)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <path d={gWave.area} fill={`url(#${gId})`} />
              <path d={gWave.line} fill="none" stroke="var(--heat)" strokeWidth={1.2} strokeOpacity={0.45} />
              {safeHoverIdx !== null && hoverDuty > 0 && (
                <circle
                  cx={x(safeHoverIdx)}
                  cy={T + ph - hoverDuty * ph * 0.92}
                  r={3}
                  fill="var(--heat)"
                  opacity={0.9}
                />
              )}
            </>
          );
        })()}

        {/* Outdoor dashed curve */}
        {pathOut && (
          <path
            d={pathOut}
            fill="none"
            stroke="var(--idle)"
            strokeWidth={1.4}
            strokeDasharray="3 3"
            opacity={0.85}
          />
        )}

        {/* Dynamic zone curves (1–8 zones; skip zones with no recorded history) */}
        {[...zonePaths].reverse().map((zp) => (
          <path
            key={zp.zoneId}
            d={zp.d}
            fill="none"
            stroke={zp.color}
            strokeWidth={zp.strokeWidth}
          />
        ))}

        {safeHoverIdx !== null &&
          zones.map((z, idx) => {
            const val = series[safeHoverIdx]?.zoneTemps[z.id];
            if (typeof val !== 'number' || !Number.isFinite(val)) return null;
            return (
              <circle
                key={`gd-${z.id}`}
                cx={x(safeHoverIdx)}
                cy={yRoom(val)}
                r={3.8}
                fill={ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length]}
                stroke="var(--surface)"
                strokeWidth={1.4}
              />
            );
          })}
        {safeHoverIdx !== null && (
          <line
            x1={x(safeHoverIdx)}
            x2={x(safeHoverIdx)}
            y1={T}
            y2={T + ph}
            stroke="var(--fg)"
            strokeOpacity={0.3}
            strokeDasharray="2 2"
          />
        )}
        <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
        </>
        )}
      </svg>
      </div>
    </div>
  );
}, sameTelemetryProps);
GlobalTelemetryChart.displayName = 'GlobalTelemetryChart';

interface GasConsumptionChartProps {
  dailyHistory: GasDailyPoint[];
  pricePerM3: number;
  metric: 'cost' | 'm3';
  estimatedIndex?: number | null;
  range?: 'days' | 'months';
}

export const GasConsumptionChart: React.FC<GasConsumptionChartProps> = React.memo(({
  dailyHistory,
  pricePerM3,
  metric,
  estimatedIndex = null,
  range = 'days',
}) => {
  const [boxRef, W, H] = useBoxSize(320, 108);
  const { hoverIdx: safeHoverIdx, overlayProps } = useChartScrub(dailyHistory.length, 'slots');
  const hasIndexCurve = estimatedIndex !== null && estimatedIndex > 0 && dailyHistory.length > 0;
  const L = hasIndexCurve ? 46 : 8;
  const R = 42;
  const T = 10;
  const B = 20;
  const pw = W - L - R;
  const ph = H - T - B;
  const n = Math.max(1, dailyHistory.length);

  const values = useMemo(
    () => dailyHistory.map((d) => (metric === 'cost' ? d.m3 * pricePerM3 : d.m3)),
    [dailyHistory, pricePerM3, metric],
  );

  const indexSeries = useMemo(() => {
    if (!hasIndexCurve || estimatedIndex === null) return null;
    const pts = new Array<number>(dailyHistory.length);
    let running = estimatedIndex;
    for (let i = dailyHistory.length - 1; i >= 0; i -= 1) {
      pts[i] = running;
      running -= dailyHistory[i]?.m3 ?? 0;
    }
    return pts;
  }, [hasIndexCurve, estimatedIndex, dailyHistory]);

  const { minIdxVal, maxIdxVal } = useMemo(() => {
    if (!indexSeries || indexSeries.length === 0) return { minIdxVal: 0, maxIdxVal: 1 };
    const rawMin = Math.min(...indexSeries);
    const rawMax = Math.max(...indexSeries);
    const pad = Math.max(0.5, (rawMax - rawMin) * 0.25);
    return {
      minIdxVal: rawMin - pad,
      maxIdxVal: rawMax + pad,
    };
  }, [indexSeries]);

  const maxVal = useMemo(() => {
    const raw = Math.max(...values, metric === 'cost' ? 2 : 0.6);
    if (metric === 'cost') return Math.ceil(raw);
    return Math.ceil(raw * 2) / 2;
  }, [values, metric]);

  const y = (v: number) => T + ph - (v / maxVal) * ph;
  const yIdx = (v: number) =>
    T + ph - ((v - minIdxVal) / Math.max(0.1, maxIdxVal - minIdxVal)) * ph;
  const slotW = pw / n;
  const barW = Math.min(22, Math.max(10, slotW * 0.56));
  const activePos = safeHoverIdx !== null ? safeHoverIdx : dailyHistory.length - 1;
  const activeDay = dailyHistory[activePos];
  const activeEstIdx = indexSeries ? indexSeries[activePos] : null;
  const isHovering = safeHoverIdx !== null;
  const ticks = [0, maxVal / 2, maxVal];

  const indexPath = useMemo(() => {
    if (!indexSeries || indexSeries.length === 0) return '';
    return indexSeries
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${(L + (i + 0.5) * slotW).toFixed(1)} ${yIdx(v).toFixed(1)}`)
      .join(' ');
  }, [indexSeries, slotW, minIdxVal, maxIdxVal, H]);

  return (
    <div className="relative w-full">
      {/* Persistent, always-visible readout bar (zero layout shift on hover) */}
      <div
        className="font-mono-tabular mb-2 flex min-h-[30px] flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-[11px] transition-colors duration-200"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${isHovering ? 'var(--heat)' : 'var(--border)'}`,
        }}
      >
        {activeDay ? (
          <>
            <span className="font-semibold" style={{ color: isHovering ? 'var(--fg)' : 'var(--muted)' }}>
              {activeDay.dayLabel}
              {activeDay.interpolated ? ' (medie)' : ''}
            </span>
            <span style={{ color: 'var(--heat)' }}>
              {(activeDay.m3 * pricePerM3).toFixed(2)} Lei
            </span>
            <span>{activeDay.m3.toFixed(2)} m³</span>
            {activeEstIdx !== null ? (
              <span style={{ color: 'var(--ok)' }}>Idx {activeEstIdx.toFixed(2)}</span>
            ) : (
              <span style={{ color: 'var(--idle)' }}>Ext {activeDay.outdoorAvg.toFixed(1)}°</span>
            )}
          </>
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără istoric gaz</span>
        )}
      </div>

      <div ref={boxRef} className="sh-chart-gas w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-full w-full"
        role="img"
        aria-label={`Consum gaz ultimele ${dailyHistory.length} ${range === 'months' ? 'luni' : 'zile'}`}
      >
        {ticks.map((v, idx) => {
          const yy = y(v);
          return (
            <g key={`gt-${idx}`}>
              <line
                x1={L}
                x2={W - R}
                y1={yy}
                y2={yy}
                stroke="var(--border)"
                strokeDasharray={idx === 0 ? undefined : '3 3'}
              />
              <text
                x={W - R + 5}
                y={yy + 3.5}
                textAnchor="start"
                fontSize="11"
                fill="var(--muted)"
                className="font-mono-tabular"
              >
                {idx === ticks.length - 1
                  ? metric === 'cost'
                    ? `${v.toFixed(0)} Lei`
                    : `${v.toFixed(1)} m³`
                  : metric === 'cost'
                    ? `${v.toFixed(0)}`
                    : v.toFixed(1)}
              </text>
            </g>
          );
        })}

        {hasIndexCurve && (
          <>
            <text
              x={L - 5}
              y={T + 6}
              textAnchor="end"
              fontSize="11"
              fill="var(--ok)"
              className="font-mono-tabular"
            >
              {maxIdxVal.toFixed(1)}
            </text>
            <text
              x={L - 5}
              y={T + ph / 2 + 3}
              textAnchor="end"
              fontSize="11"
              fill="var(--ok)"
              className="font-mono-tabular"
            >
              {((minIdxVal + maxIdxVal) / 2).toFixed(1)}
            </text>
            <text
              x={L - 5}
              y={T + ph + 2}
              textAnchor="end"
              fontSize="11"
              fill="var(--ok)"
              className="font-mono-tabular"
            >
              {minIdxVal.toFixed(1)}
            </text>
          </>
        )}

        {dailyHistory.map((d, i) => {
          const val = values[i] ?? 0;
          const bh = Math.max(3, (val / maxVal) * ph);
          const cx = L + (i + 0.5) * slotW;
          const bx = cx - barW / 2;
          const by = T + ph - bh;
          const active = safeHoverIdx === i;

          return (
            <g
              key={d.dayLabel}
            >
              <rect
                x={bx}
                y={by}
                width={barW}
                height={bh}
                rx={4}
                fill="var(--idle)"
                stroke={d.isToday ? 'var(--fg)' : undefined}
                strokeWidth={d.isToday ? 1 : undefined}
                strokeOpacity={d.isToday ? 0.45 : undefined}
                opacity={active ? 1 : d.isToday ? 0.95 : d.interpolated ? 0.34 : 0.72}
                style={{ transition: 'opacity 0.15s ease' }}
              />
              {(n <= 6 || i === 0 || i === n - 1 || (i % Math.ceil(n / 3) === 0 && i < n - 1)) && (
                <text
                  x={cx}
                  y={H - 5}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight={d.isToday || active ? 700 : 500}
                  fill={d.isToday || active ? 'var(--fg)' : 'var(--muted)'}
                  className="font-mono-tabular"
                >
                  {d.dayLabel}
                </text>
              )}
            </g>
          );
        })}

        {indexPath && indexSeries && (
          <g className="pointer-events-none">
            <path
              d={indexPath}
              fill="none"
              stroke="var(--ok)"
              strokeWidth="2"
              strokeDasharray="4 2.5"
              strokeLinecap="round"
            />
            {indexSeries.map((v, i) => {
              const cx = L + (i + 0.5) * slotW;
              const cy = yIdx(v);
              return (
                <circle
                  key={`idx-${i}`}
                  cx={cx}
                  cy={cy}
                  r={safeHoverIdx === i ? 4 : 3}
                  fill="var(--ok)"
                  stroke="var(--surface)"
                  strokeWidth="1.5"
                />
              );
            })}
          </g>
        )}
        <rect x={L} y={0} width={pw} height={H} {...overlayProps} />
      </svg>
      </div>

      <div
        className="mt-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px]"
        style={{ color: 'var(--muted)' }}
      >
        <span className="flex items-center gap-1">
          <i className="inline-block h-2 w-2 rounded-xs" style={{ background: 'var(--idle)', opacity: 0.78 }} />
          Consum zilnic ({metric === 'cost' ? 'Lei' : 'm³'} · dreapta)
        </span>
        {dailyHistory.some((d) => d.interpolated) && (
          <span className="flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-xs" style={{ background: 'var(--idle)', opacity: 0.36 }} />
            Medie interval
          </span>
        )}
        {hasIndexCurve && (
          <span className="flex items-center gap-1">
            <i className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: 'var(--ok)' }} />
            Index contor (stânga)
          </span>
        )}
      </div>
    </div>
  );
});
GasConsumptionChart.displayName = 'GasConsumptionChart';

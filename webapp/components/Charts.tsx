import React, { useMemo, useState } from 'react';
import { ZONE_CHART_COLORS } from '../engine/heatingEngine';
import type {
  GasDailyPoint,
  GlobalHistoryPoint,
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

export const ZoneMiniChart: React.FC<ZoneMiniChartProps> = ({ zoneName, data }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 520;
  const H = 124;
  const L = 36;
  const R = 34;
  const T = 8;
  const B = 20;
  const pw = W - L - R;
  const ph = H - T - B;
  const n = Math.max(1, data.length);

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

  const tempPath = useMemo(
    () => buildSmoothPath(data.map((d, i) => [x(i), yRoom(d.temp)])),
    [data, minRoom, maxRoom],
  );
  const targetPath = useMemo(
    () => buildStepPath(data.map((d, i) => [x(i), yRoom(d.target)])),
    [data, minRoom, maxRoom],
  );
  const outPath = useMemo(() => {
    const pts: Array<[number, number]> = [];
    data.forEach((d, i) => {
      if (Number.isFinite(d.outdoor) && d.outdoor > -90) {
        pts.push([x(i), yOut(d.outdoor)]);
      }
    });
    return buildSmoothPath(pts);
  }, [data, minOut, maxOut]);

  const roomTicks = [minRoom, Math.round(((minRoom + maxRoom) / 2) * 10) / 10, maxRoom];
  const outTicks = [minOut, Math.round(((minOut + maxOut) / 2) * 10) / 10, maxOut];
  const safeHoverIdx = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < data.length ? hoverIdx : null;
  const activePoint = safeHoverIdx !== null ? data[safeHoverIdx] : data[data.length - 1];
  const isHovering = safeHoverIdx !== null;

  return (
    <div className="relative w-full">
      {/* Persistent, always-visible readout bar (zero layout shift on hover) */}
      <div
        className="font-mono-tabular mb-2 flex min-h-[28px] items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[10.5px] transition-colors duration-200 sm:px-2.5 sm:text-[11px]"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${isHovering ? 'var(--heat)' : 'var(--border)'}`,
        }}
      >
        {activePoint ? (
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
                {Math.round(activePoint.valve * 100)}% ({Math.round(activePoint.valve * 60)}m/h)
              </strong>
            </span>
          </>
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără date istorice</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="sh-chart-zone block w-full"
        role="img"
        aria-label={`Istoric 24 de ore ${zoneName}`}
        onMouseLeave={() => setHoverIdx(null)}
      >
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
                fontSize="10"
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
            fontSize="10"
            fill="var(--idle)"
            opacity={0.85}
            className="font-mono-tabular"
          >
            {v.toFixed(1)}°
          </text>
        ))}

        {data.length > 0 && Array.from(new Set([0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), Math.max(0, n - 1)])).map((i) => (
          <text
            key={`xl-${i}`}
            x={x(i)}
            y={H - 4}
            textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'}
            fontSize="10"
            fill="var(--muted)"
            className="font-mono-tabular"
          >
            {data[i]?.hourLabel ?? `${String(i).padStart(2, '0')}:00`}
          </text>
        ))}

        {/* Valve open vertical bars along bottom */}
        {data.map((d, i) => {
          if (d.valve <= 0) return null;
          const bh = Math.max(4, Math.min(1, d.valve) * ph);
          return (
            <rect
              key={`bar-${i}`}
              x={x(i) - 4}
              y={T + ph - bh}
              width={8}
              height={bh}
              rx={2}
              fill="var(--heat)"
              opacity={safeHoverIdx === i ? 0.62 : 0.32}
            />
          );
        })}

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

        {/* Sample dots on room temperature */}
        {data.map((d, i) => (
          <circle
            key={`zdot-${i}`}
            cx={x(i)}
            cy={yRoom(d.temp)}
            r={safeHoverIdx === i ? 3.5 : 1.7}
            fill="var(--fg)"
            stroke="var(--surface)"
            strokeWidth={safeHoverIdx === i ? 1.5 : 0.7}
            opacity={safeHoverIdx === i ? 1 : 0.75}
          />
        ))}

        {/* Interactive hover columns */}
        {data.map((_, i) => (
          <rect
            key={`hit-${i}`}
            x={L + (i / n) * pw}
            y={T}
            width={pw / n}
            height={ph}
            fill="transparent"
            onMouseEnter={() => setHoverIdx(i)}
          />
        ))}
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
      </svg>
    </div>
  );
};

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
  zones: ZoneState[];
  history5d: GlobalHistoryPoint[];
}

interface DynamicTelemetryPoint {
  label: string;
  zoneTemps: Record<number, number>;
  outdoor: number;
  boilerDuty: number; // 0..1 proportion of interval with boiler firing
}

export const GlobalTelemetryChart: React.FC<GlobalTelemetryChartProps> = ({
  range,
  zones,
  history5d,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 420;
  const H = 168;
  const L = 36;
  const R = 34;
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
      let maxValveDuty = 0;
      let explicitBoilerDuty: number | undefined;
      let outdoor = baseOutdoorByLabel.get(label) ?? Number.NaN;
      byZoneLabel.forEach(({ z, byLabel }) => {
        const zPt = byLabel.get(label);
        if (!zPt) return;
        if (Number.isFinite(zPt.temp) && zPt.temp > 1) {
          zoneTemps[z.id] = zPt.temp;
        }
        if (!Number.isFinite(outdoor) && Number.isFinite(zPt.outdoor) && zPt.outdoor > -90) {
          outdoor = zPt.outdoor;
        }
        if (typeof zPt.boilerDuty === 'number' && Number.isFinite(zPt.boilerDuty)) {
          explicitBoilerDuty = zPt.boilerDuty;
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
        outdoor,
        boilerDuty: duty,
      };
    });
  }, [range, zones, history5d]);

  const n = Math.max(1, series.length);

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
    [zones, series, minRoom, maxRoom],
  );

  const pathOut = useMemo(() => {
    const pts: Array<[number, number]> = [];
    series.forEach((p, i) => {
      if (Number.isFinite(p.outdoor) && p.outdoor > -90) {
        pts.push([x(i), yOut(p.outdoor)]);
      }
    });
    return buildSmoothPath(pts);
  }, [series, minOut, maxOut]);

  const roomTicks = [minRoom, Math.round(((minRoom + maxRoom) / 2) * 10) / 10, maxRoom];
  const outTicks = [minOut, Math.round(((minOut + maxOut) / 2) * 10) / 10, maxOut];
  const labelIndices =
    range === '24h'
      ? Array.from(new Set([0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), Math.max(0, n - 1)]))
      : Array.from(new Set([0, Math.floor(n / 3), Math.floor((2 * n) / 3), Math.max(0, n - 1)]));
  const safeHoverIdx = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < series.length ? hoverIdx : null;
  const activePoint = safeHoverIdx !== null ? series[safeHoverIdx] : series[series.length - 1];
  const isHovering = safeHoverIdx !== null;

  return (
    <div className="relative w-full">
      {/* Persistent, always-visible readout bar (zero layout shift on hover) */}
      <div
        className="font-mono-tabular mb-2 flex min-h-[30px] flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2.5 py-1 text-[11px] transition-colors duration-200"
        style={{
          background: 'var(--elev)',
          border: `1px solid ${isHovering ? 'var(--heat)' : 'var(--border)'}`,
        }}
      >
        {activePoint ? (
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
              Ardere: {Math.round(activePoint.boilerDuty * 100)}%
              {range === '24h' ? ` (${Math.round(activePoint.boilerDuty * 60)}m/h)` : ''}
            </span>
          </>
        ) : (
          <span style={{ color: 'var(--muted)' }}>Fără date telemetrie</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="sh-chart-global block w-full"
        role="img"
        aria-label={`Telemetrie ${range === '24h' ? '24 de ore' : '5 zile'}, toate camerele`}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {roomTicks.map((v, idx) => {
          const yy = yRoom(v);
          return (
            <g key={`gr-${idx}`}>
              <line x1={L} x2={W - R} y1={yy} y2={yy} stroke="var(--border)" strokeDasharray="3 3" />
              <text
                x={L - 6}
                y={yy + 3.5}
                textAnchor="end"
                fontSize="10"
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
            fontSize="10"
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
              fontSize="10"
              fill="var(--muted)"
              className="font-mono-tabular"
            >
              {pt.label}
            </text>
          );
        })}

        {/* Boiler firing duty bars proportional to % of interval */}
        {series.map((p, i) => {
          if (p.boilerDuty <= 0) return null;
          const segW = Math.min(10, Math.max(4, (pw / n) * 0.62));
          const bx = Math.max(L, Math.min(W - R - segW, x(i) - segW / 2));
          const bh = Math.max(3, Math.min(1, p.boilerDuty) * ph);
          return (
            <rect
              key={`gb-${i}`}
              x={bx}
              y={T + ph - bh}
              width={segW}
              height={bh}
              rx={1.8}
              fill="var(--heat)"
              opacity={safeHoverIdx === i ? 0.58 : 0.28}
            />
          );
        })}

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

        {/* Sampling dots for each zone curve */}
        {series.map((p, i) =>
          zones.map((z, idx) => {
            const val = p.zoneTemps[z.id];
            if (typeof val !== 'number' || !Number.isFinite(val)) return null;
            return (
              <circle
                key={`gd-${z.id}-${i}`}
                cx={x(i)}
                cy={yRoom(val)}
                r={safeHoverIdx === i ? 3.4 : 1.5}
                fill={ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length]}
                stroke="var(--surface)"
                strokeWidth={safeHoverIdx === i ? 1.4 : 0.6}
                opacity={safeHoverIdx === i ? 1 : 0.72}
              />
            );
          }),
        )}

        {/* Hover overlay */}
        {series.map((_, i) => (
          <rect
            key={`gh-${i}`}
            x={L + (i / n) * pw}
            y={T}
            width={pw / n}
            height={ph}
            fill="transparent"
            onMouseEnter={() => setHoverIdx(i)}
          />
        ))}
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
      </svg>
    </div>
  );
};

interface GasConsumptionChartProps {
  dailyHistory: GasDailyPoint[];
  pricePerM3: number;
  metric: 'cost' | 'm3';
  estimatedIndex?: number | null;
}

export const GasConsumptionChart: React.FC<GasConsumptionChartProps> = ({
  dailyHistory,
  pricePerM3,
  metric,
  estimatedIndex = null,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hasIndexCurve = estimatedIndex !== null && estimatedIndex > 0 && dailyHistory.length > 0;
  const W = 340;
  const H = 108;
  const L = hasIndexCurve ? 44 : 8;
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
  const safeHoverIdx = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < dailyHistory.length ? hoverIdx : null;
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
  }, [indexSeries, slotW, minIdxVal, maxIdxVal]);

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

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="sh-chart-gas block w-full"
        role="img"
        aria-label={`Consum gaz ultimele ${dailyHistory.length} zile`}
        onMouseLeave={() => setHoverIdx(null)}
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
                fontSize="9"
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
              fontSize="8.5"
              fill="var(--ok)"
              className="font-mono-tabular"
            >
              {maxIdxVal.toFixed(1)}
            </text>
            <text
              x={L - 5}
              y={T + ph / 2 + 3}
              textAnchor="end"
              fontSize="8.5"
              fill="var(--ok)"
              className="font-mono-tabular"
            >
              {((minIdxVal + maxIdxVal) / 2).toFixed(1)}
            </text>
            <text
              x={L - 5}
              y={T + ph + 2}
              textAnchor="end"
              fontSize="8.5"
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
              onMouseEnter={() => setHoverIdx(i)}
              className="cursor-default"
            >
              <rect
                x={L + i * slotW}
                y={T}
                width={slotW}
                height={ph + B}
                fill="transparent"
              />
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
                  fontSize="9"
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
      </svg>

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
};

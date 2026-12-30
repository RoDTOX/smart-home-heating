import React from 'react';
import { Battery } from 'lucide-react';
import { ZONE_CHART_COLORS } from '../../engine/heatingEngine';
import type { BleBatteryRecord, BleSensorInfo, ZoneState } from '../../engine/types';

export interface AdminBatteryChartProps {
  batteryHistory: BleBatteryRecord[];
  zones: ZoneState[];
  bleSensors: BleSensorInfo[];
  techMode: boolean;
}

export const AdminBatteryChart: React.FC<AdminBatteryChartProps> = ({
  batteryHistory,
  zones,
  bleSensors,
  techMode,
}) => {
  const allMonths = Array.from(new Set(batteryHistory.map((r) => r.month))).sort();
  const byMac = new Map<string, Map<string, number>>();
  for (const r of batteryHistory) {
    if (!byMac.has(r.mac)) byMac.set(r.mac, new Map());
    byMac.get(r.mac)!.set(r.month, r.pct);
  }
  const series = Array.from(byMac.entries()).map(([mac, map], idx) => {
    const zone = zones.find((z) => z.sensorMac.toUpperCase() === mac.toUpperCase());
    const ble = bleSensors.find((s) => s.mac.toUpperCase() === mac.toUpperCase());
    const shortMac = mac.replace(/:/g, '').slice(-4);
    const label = zone ? `${zone.name} (${shortMac})` : ble ? `${ble.name} (${shortMac})` : `BLE-${shortMac}`;
    return { mac, label, color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length], map };
  });

  const W = 560;
  const H = 176;
  const padL = 36;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const yOf = (pct: number) => padT + ((100 - Math.min(100, Math.max(0, pct))) / 100) * plotH;
  const xOf = (i: number) => (allMonths.length <= 1 ? padL + plotW / 2 : padL + (i / (allMonths.length - 1)) * plotW);

  return (
    <section
      className="sh-card p-5 lg:col-span-2"
      aria-label={techMode ? 'Istoric baterie senzori BLE' : 'Istoric baterie senzori'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Battery className="h-4 w-4" style={{ color: 'var(--ok)' }} aria-hidden="true" />
            <span>
              {techMode
                ? 'Istoric baterie senzori BLE (1 dată / lună · max 36 luni)'
                : 'Istoric baterie senzori (1 dată / lună · max 36 luni)'}
            </span>
          </h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
            {techMode
              ? 'Evoluția lunară salvată în flash pentru fiecare senzor Xiaomi BLE. Prag avertizare baterie slabă: 20%.'
              : 'Evoluția lunară a bateriei pentru fiecare senzor wireless. Prag avertizare baterie slabă: 20%.'}
          </p>
        </div>
      </div>

      {allMonths.length === 0 ? (
        <div
          className="mt-4 rounded-xl border p-4 text-center text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
        >
          Încă nu există eșantioane lunare salvate. Primul eșantion se înregistrează automat după sincronizarea orei și recepția senzorilor{techMode ? ' BLE' : ' wireless'}.
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="block h-auto max-h-[210px] w-full min-w-[400px] sm:min-w-0 overflow-visible"
            role="img"
            aria-label={techMode ? 'Grafic evoluție baterie senzori BLE' : 'Grafic evoluție baterie senzori'}
          >
            {[100, 60, 20, 0].map((v) => {
              const y = yOf(v);
              return (
                <g key={v}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke={v === 20 ? 'var(--warn)' : 'var(--border)'}
                    strokeDasharray={v === 20 ? '4 4' : '2 3'}
                    strokeOpacity={v === 20 ? 0.75 : 0.6}
                  />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill={v === 20 ? 'var(--warn)' : 'var(--muted)'}
                    className="font-mono-tabular"
                  >
                    {v}%
                  </text>
                </g>
              );
            })}

            {allMonths.map((mo, i) => {
              const step = Math.max(1, Math.ceil(allMonths.length / 8));
              if (i % step !== 0 && i !== allMonths.length - 1) return null;
              const [yr, m] = mo.split('-');
              return (
                <text
                  key={mo}
                  x={xOf(i)}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--muted)"
                  className="font-mono-tabular"
                >
                  {m}.{yr?.slice(2)}
                </text>
              );
            })}

            {series.map((s) => {
              const pts = allMonths
                .map((m, i) => {
                  const v = s.map.get(m);
                  return v !== undefined ? { x: xOf(i), y: yOf(v), v, m } : null;
                })
                .filter((p): p is { x: number; y: number; v: number; m: string } => p !== null);
              const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
              return (
                <g key={s.mac}>
                  {pts.length > 1 && (
                    <path d={d} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  )}
                  {pts.map((p) => (
                    <circle key={p.m} cx={p.x} cy={p.y} r="3.2" fill={s.color}>
                      <title>{`${s.label} · ${p.m}: ${p.v}%`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}
          </svg>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-[11px]" style={{ color: 'var(--muted)' }}>
            {series.map((s) => {
              const lastMonth = allMonths[allMonths.length - 1];
              const lastPct = s.map.get(lastMonth);
              return (
                <span key={s.mac} className="inline-flex items-center gap-1.5 font-medium">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                  <span style={{ color: 'var(--fg)' }}>{s.label}</span>
                  {lastPct !== undefined && <span className="font-mono-tabular">({lastPct}%)</span>}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

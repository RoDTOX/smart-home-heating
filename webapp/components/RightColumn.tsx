import React, { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, Trash2 } from 'lucide-react';
import { ZONE_CHART_COLORS } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';
import { GlobalTelemetryChart } from './Charts';

interface RightColumnProps {
  state: HeatingSystemState;
  onClearEvents: () => void;
}

export const RightColumn: React.FC<RightColumnProps> = ({ state, onClearEvents }) => {
  const [range, setRange] = useState<'24h' | '5d'>('24h');
  const [chartOpen, setChartOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('shh-ui-chart-open');
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return typeof window !== 'undefined' && window.innerWidth >= 720 && window.innerHeight > 440;
  });
  const [systemOpen, setSystemOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('shh-ui-system-open');
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return typeof window !== 'undefined' && window.innerWidth >= 720 && window.innerHeight > 440;
  });
  React.useEffect(() => {
    try {
      localStorage.setItem('shh-ui-chart-open', chartOpen ? '1' : '0');
    } catch {
      // ignore
    }
  }, [chartOpen]);
  React.useEffect(() => {
    try {
      localStorage.setItem('shh-ui-system-open', systemOpen ? '1' : '0');
    } catch {
      // ignore
    }
  }, [systemOpen]);
  const hasDangerAlert = state.dtcs.some((d) => d.active && d.severity === 'danger');
  const hasWarnAlert = state.dtcs.some((d) => d.active && d.severity === 'warn');

  return (
    <div className="sh-right-col-inner sh-wall-gap grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-1">
      {/* Global 24h / 5d Telemetry Chart */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Telemetrie globală toate camerele">
        <button
          type="button"
          onClick={() => setChartOpen((v) => !v)}
          aria-expanded={chartOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span className="truncate">
              {chartOpen
                ? `Istoric ${range === '24h' ? '24 h' : '5 zile'} · camere`
                : 'Grafic camere (24 h / 5 zile)'}
            </span>
          </h2>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${chartOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </button>

        {chartOpen && (
          <>
            <div className="sh-wall-mt mt-3 flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Interval afișat
              </span>
              <div
                role="group"
                aria-label="Interval grafic telemetrie"
                className="flex items-center gap-0.5 rounded-[10px] p-0.5"
                style={{ background: 'var(--elev)' }}
              >
                {(['24h', '5d'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={range === r}
                    onClick={() => setRange(r)}
                    className="sh-spring-tap rounded-[8px] px-2.5 py-0.5 text-[11px] font-semibold"
                    style={
                      range === r
                        ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2">
              <GlobalTelemetryChart range={range} zones={state.zones} history5d={state.history5d} />
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              {state.zones.map((z, idx) => (
                <span key={z.id} className="flex items-center gap-1.5">
                  <i
                    className="inline-block h-1.5 w-3 rounded-xs"
                    style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                  />
                  {z.shortName}
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-1.5 w-3 rounded-xs" style={{ background: 'var(--idle)' }} />
                Afară
              </span>
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-xs" style={{ background: '#f97316' }} />
                Ardere
              </span>
            </div>
          </>
        )}
      </section>

      {/* System State & DTC Diagnostics */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Stare sistem și coduri diagnoză">
        <button
          type="button"
          onClick={() => setSystemOpen((v) => !v)}
          aria-expanded={systemOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {hasDangerAlert ? (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--danger)' }} aria-hidden="true" />
            ) : hasWarnAlert ? (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--warn)' }} aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--ok)' }} aria-hidden="true" />
            )}
            <span>Stare sistem</span>
          </h2>
          <div className="flex items-center gap-2">
            {!systemOpen && (
              <span
                className="font-mono-tabular text-xs font-semibold"
                style={{ color: hasDangerAlert ? 'var(--danger)' : hasWarnAlert ? 'var(--warn)' : 'var(--ok)' }}
              >
                {hasDangerAlert ? 'Alertă activă' : hasWarnAlert ? 'Atenționare' : 'OK · Fără alarme'}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${systemOpen ? 'rotate-180' : ''}`}
              strokeWidth={1.75}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </button>

        {systemOpen && (
          <>
            <ul className="sh-wall-mt mt-3 divide-y" style={{ borderColor: 'var(--border)' }}>
              {state.dtcs.length === 0 ? (
                <li className="py-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-xs font-bold" style={{ color: 'var(--ok)' }}>
                        OK
                      </span>
                      <span className="text-xs font-semibold">Fără alarme active</span>
                    </div>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                      Activ · Live
                    </span>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                    Toate zonele și senzorii răspund în parametri.
                  </p>
                </li>
              ) : (
                state.dtcs.map((d, idx) => (
                  <li
                    key={`${d.code}-${idx}`}
                    className="py-2 first:pt-0 last:pb-0"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="font-mono-tabular shrink-0 whitespace-nowrap text-xs font-bold"
                          style={{
                            color:
                              d.severity === 'danger'
                                ? 'var(--danger)'
                                : d.severity === 'warn'
                                  ? 'var(--warn)'
                                  : 'var(--ok)',
                          }}
                        >
                          {d.code}
                        </span>
                        <span className="truncate text-xs font-semibold">{d.name}</span>
                      </div>
                      <span className="font-mono-tabular shrink-0 whitespace-nowrap text-[11px]" style={{ color: 'var(--muted)' }}>
                        {d.active ? 'Activ' : 'Istoric'} · {d.at}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-snug" style={{ color: 'var(--muted)' }}>
                      {d.message}
                    </p>
                    {d.freezeFrame && (
                      <p
                        className="font-mono-tabular mt-1 rounded-[8px] px-2 py-1 text-[10.5px]"
                        style={{ background: 'var(--elev)', color: 'var(--fg)' }}
                      >
                        Snapshot: {d.freezeFrame}
                      </p>
                    )}
                  </li>
                ))
              )}
            </ul>

            {/* Persistent Event Log (scrollable, 2-row crisp layout) */}
            <div className="sh-wall-mt sh-wall-pt mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Jurnal evenimente ({state.events.length})
                </span>
                <button
                  type="button"
                  onClick={onClearEvents}
                  className="sh-spring-tap inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[11px] font-semibold hover:opacity-80"
                  style={{ color: 'var(--muted)', background: 'var(--elev)' }}
                  aria-label="Curăță jurnalul de evenimente"
                >
                  <Trash2 className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>Curăță</span>
                </button>
              </div>
              <ul className="sh-events-list divide-y overflow-y-auto pr-1 text-[11.5px]" style={{ borderColor: 'var(--border)' }}>
                {state.events.map((ev) => (
                  <li key={ev.id} className="py-1.5 first:pt-0 last:pb-0" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-bold tracking-tight" style={{ color: 'var(--heat)' }}>
                        {ev.code}
                      </span>
                      <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--muted)' }}>
                        {ev.time}
                      </span>
                    </div>
                    <p className="mt-0.5 leading-snug break-words" style={{ color: 'var(--fg)' }}>
                      {ev.message}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

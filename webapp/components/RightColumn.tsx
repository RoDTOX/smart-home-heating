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
  const [chartOpen, setChartOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const [systemOpen, setSystemOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024,
  );
  const hasActiveAlert = state.dtcs.some((d) => d.active && d.severity !== 'ok');

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      {/* Global 24h / 5d Telemetry Chart */}
      <section className="sh-card p-4" aria-label="Telemetrie globală toate camerele">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setChartOpen((v) => !v)}
            aria-expanded={chartOpen}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
          >
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Activity className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span className="truncate">
                {chartOpen
                  ? `Ultimele ${range === '24h' ? '24 h' : '5 zile'} · toate camerele`
                  : 'Grafic camere (24 h / 5 zile)'}
              </span>
            </h2>
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${chartOpen ? 'rotate-180' : ''}`}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </button>
          {chartOpen && (
            <div
              role="group"
              aria-label="Interval grafic telemetrie"
              className="flex items-center gap-0.5 rounded-lg border p-0.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              {(['24h', '5d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                  className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  style={
                    range === r
                      ? { background: 'var(--heat)', color: '#16171b' }
                      : { color: 'var(--muted)' }
                  }
                >
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>

        {chartOpen && (
          <>
            <div className="mt-2.5">
              <GlobalTelemetryChart range={range} zones={state.zones} history5d={state.history5d} />
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px]" style={{ color: 'var(--muted)' }}>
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
                Afară (dreapta)
              </span>
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-xs" style={{ background: '#f97316' }} />
                Ardere centrală
              </span>
            </div>
          </>
        )}
      </section>

      {/* System State & DTC Diagnostics */}
      <section className="sh-card p-4" aria-label="Stare sistem și coduri diagnoză">
        <button
          type="button"
          onClick={() => setSystemOpen((v) => !v)}
          aria-expanded={systemOpen}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <h2 className="flex items-center gap-2 text-sm font-bold">
            {hasActiveAlert ? (
              <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--ok)' }} aria-hidden="true" />
            )}
            <span>Stare sistem</span>
          </h2>
          <div className="flex items-center gap-2">
            {!systemOpen && (
              <span
                className="font-mono-tabular text-xs font-semibold"
                style={{ color: hasActiveAlert ? 'var(--danger)' : 'var(--ok)' }}
              >
                {hasActiveAlert ? 'Alertă activă' : 'OK · Fără alarme'}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${systemOpen ? 'rotate-180' : ''}`}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </button>

        {systemOpen && (
          <>
            <ul className="mt-3 divide-y" style={{ borderColor: 'var(--border)' }}>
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
              className="py-2.5 first:pt-0 last:pb-0"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="font-mono-tabular text-xs font-bold"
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
                  <span className="text-xs font-semibold">{d.name}</span>
                </div>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                  {d.active ? 'Activ' : 'Istoric'} · {d.at}
                </span>
              </div>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                {d.message}
              </p>
              {d.freezeFrame && (
                <p
                  className="font-mono-tabular mt-1 rounded-md px-2 py-1 text-[10.5px]"
                  style={{ background: 'var(--elev)', color: 'var(--fg)' }}
                >
                  Snapshot: {d.freezeFrame}
                </p>
              )}
            </li>
            ))
          )}
        </ul>

        {/* Persistent Event Log (scrollable, shows all entries) */}
        <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
              Jurnal evenimente ({state.events.length})
            </span>
            <button
              type="button"
              onClick={onClearEvents}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-opacity hover:opacity-80"
              style={{ color: 'var(--muted)', background: 'var(--elev)' }}
              aria-label="Curăță jurnalul de evenimente"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>Curăță</span>
            </button>
          </div>
          <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
            {state.events.map((ev) => (
              <li key={ev.id} className="flex items-start gap-2">
                <span className="font-mono-tabular shrink-0" style={{ color: 'var(--muted)' }}>
                  {ev.time}
                </span>
                <span className="font-mono-tabular shrink-0 font-semibold" style={{ color: 'var(--heat)' }}>
                  {ev.code}
                </span>
                <span className="min-w-0 break-words" style={{ color: 'var(--fg)' }}>
                  {ev.message}
                </span>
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

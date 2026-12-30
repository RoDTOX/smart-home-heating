import React from 'react';
import { ZONE_CHART_COLORS } from '../../engine/heatingEngine';
import type { ScheduleMoment, ZoneState } from '../../engine/types';
import { AutoScrollText } from '../controls';
import { TempInput, Time24Input } from './TempStepper';

interface MomentsTableProps {
  title?: string;
  moments: ScheduleMoment[];
  zones: ZoneState[];
  activeMomentId: ScheduleMoment['id'] | null;
  onChangeMoment: (momentIndex: number, updater: (m: ScheduleMoment) => ScheduleMoment) => void;
}

export const MomentsTable: React.FC<MomentsTableProps> = ({
  title,
  moments,
  zones,
  activeMomentId,
  onChangeMoment,
}) => {
  const mobileZoneCols = zones.length === 2 ? 'grid-cols-2' : zones.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-3';

  return (
    <div className="space-y-2.5">
      {title && <h3 className="text-xs font-bold tracking-tight">{title}</h3>}

      {/* Mobile card layout (< md): zero horizontal scroll, every zone temperature fully visible */}
      <div className="space-y-2.5 md:hidden">
        {moments.map((m, idx) => {
          const isActive = activeMomentId === m.id;
          return (
            <div
              key={m.id}
              className="rounded-2xl border p-3"
              style={{
                background: 'var(--elev)',
                borderColor: isActive ? 'var(--ok)' : 'var(--border)',
              }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={
                    isActive
                      ? { background: 'var(--ok)', boxShadow: '0 0 8px var(--ok)' }
                      : { border: '1.5px solid var(--muted)', opacity: 0.45 }
                  }
                  title={isActive ? 'Perioadă activă acum' : undefined}
                />
                <span className="font-mono-tabular shrink-0 text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                  {m.id}
                </span>
                <input
                  type="text"
                  value={m.name}
                  aria-label={`Denumire moment ${m.id}`}
                  onChange={(e) =>
                    onChangeMoment(idx, (prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <Time24Input
                  value={m.time}
                  ariaLabel={`Oră pentru ${m.id} ${m.name}`}
                  onChange={(nextTime) =>
                    onChangeMoment(idx, (prev) => ({ ...prev, time: nextTime }))
                  }
                  className="w-[70px] shrink-0"
                />
              </div>

              <div className={`mt-2.5 grid gap-2 ${mobileZoneCols}`}>
                {zones.map((z, zIdx) => {
                  const temp = m.temps[z.id] ?? 23.0;
                  return (
                    <div
                      key={z.id}
                      className="flex flex-col gap-1 rounded-xl border p-2"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold" style={{ color: 'var(--muted)' }} title={z.name}>
                        <i
                          className="inline-block h-2 w-2 shrink-0 rounded-full"
                          style={{ background: ZONE_CHART_COLORS[zIdx % ZONE_CHART_COLORS.length] }}
                        />
                        <AutoScrollText className="min-w-0 flex-1">{z.shortName}</AutoScrollText>
                      </div>
                      <TempInput
                        value={temp}
                        ariaLabel={`Temperatură ${m.name} pentru ${z.name}`}
                        onChange={(nextVal) =>
                          onChangeMoment(idx, (prev) => ({
                            ...prev,
                            temps: { ...prev.temps, [z.id]: nextVal },
                          }))
                        }
                        className="w-full"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Tablet / Desktop table (>= md) */}
      <div className="hidden overflow-x-auto rounded-xl border md:block" style={{ borderColor: 'var(--border)' }}>
        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
          <thead>
            <tr
              className="border-b text-[10px] uppercase tracking-wider"
              style={{
                borderColor: 'var(--border)',
                color: 'var(--muted)',
                background: 'var(--elev)',
              }}
            >
              <th className="py-2.5 pr-3 pl-3 font-semibold">Moment</th>
              <th className="px-3 py-2.5 text-center font-semibold">Oră (24h)</th>
              {zones.map((z, idx) => (
                <th key={z.id} className="px-2.5 py-2.5 text-center font-semibold">
                  <span className="inline-flex items-center gap-1.5" title={z.name}>
                    <i
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                    />
                    <AutoScrollText className="max-w-[120px]">{z.shortName}</AutoScrollText>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {moments.map((m, idx) => {
              const isActive = activeMomentId === m.id;
              return (
                <tr key={m.id} style={{ borderColor: 'var(--border)' }}>
                  <td className="py-2.5 pr-3 pl-3">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                        style={
                          isActive
                            ? {
                                background: 'var(--ok)',
                                boxShadow: '0 0 8px var(--ok)',
                              }
                            : {
                                border: '1.5px solid var(--muted)',
                                opacity: 0.45,
                              }
                        }
                        title={isActive ? 'Perioadă activă acum' : undefined}
                      />
                      <span className="font-mono-tabular text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        {m.id}:
                      </span>
                      <input
                        type="text"
                        value={m.name}
                        aria-label={`Denumire moment ${m.id}`}
                        onChange={(e) =>
                          onChangeMoment(idx, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="w-28 rounded-xl border px-2.5 py-1.5 text-xs font-semibold sm:w-32"
                        style={{
                          background: 'var(--elev)',
                          borderColor: 'var(--border)',
                          color: 'var(--fg)',
                        }}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <Time24Input
                      value={m.time}
                      ariaLabel={`Oră pentru ${m.id} ${m.name}`}
                      onChange={(nextTime) =>
                        onChangeMoment(idx, (prev) => ({ ...prev, time: nextTime }))
                      }
                    />
                  </td>
                  {zones.map((z) => {
                    const temp = m.temps[z.id] ?? 23.0;
                    return (
                      <td key={z.id} className="px-2.5 py-2.5 text-center">
                        <TempInput
                          value={temp}
                          ariaLabel={`Temperatură ${m.name} pentru ${z.name}`}
                          onChange={(nextVal) =>
                            onChangeMoment(idx, (prev) => ({
                              ...prev,
                              temps: { ...prev.temps, [z.id]: nextVal },
                            }))
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

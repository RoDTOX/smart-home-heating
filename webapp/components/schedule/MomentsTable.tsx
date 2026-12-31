import React from 'react';
import { ZONE_CHART_COLORS } from '../../engine/heatingEngine';
import type { ScheduleMoment, ZoneState } from '../../engine/types';
import { AutoScrollText } from '../controls';
import { TempInput, TempStepper, Time24Input } from './TempStepper';

interface MomentsTableProps {
  title?: string;
  moments: ScheduleMoment[];
  zones: ZoneState[];
  activeMomentId: ScheduleMoment['id'] | null;
  disabled?: boolean;
  onChangeMoment: (momentIndex: number, updater: (m: ScheduleMoment) => ScheduleMoment) => void;
}

function formatZoneHeadLabel(z: ZoneState): string {
  const cleanName = (z.name || '').trim();
  const prefix = `Z${z.id}`;
  if (!cleanName) return prefix;
  if (new RegExp(`^Z${z.id}\\b`, 'i').test(cleanName)) return cleanName;
  return `${prefix} · ${cleanName}`;
}

export const MomentsTable: React.FC<MomentsTableProps> = ({
  title,
  moments,
  zones,
  activeMomentId,
  disabled = false,
  onChangeMoment,
}) => {
  return (
    <div className="space-y-2.5">
      {title && <h3 className="text-xs font-bold tracking-tight">{title}</h3>}

      {/* Mobile card layout (< md): stacked full-width zone rows with 44x44px HoldRepeat steppers */}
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
                  disabled={disabled}
                  value={m.name}
                  aria-label={`Denumire moment ${m.id}`}
                  onChange={(e) =>
                    onChangeMoment(idx, (prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="min-h-[44px] min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <Time24Input
                  value={m.time}
                  disabled={disabled}
                  ariaLabel={`Oră pentru ${m.id} ${m.name}`}
                  onChange={(nextTime) =>
                    onChangeMoment(idx, (prev) => ({ ...prev, time: nextTime }))
                  }
                  className="w-[78px] shrink-0"
                />
              </div>

              <div className="mt-2.5 flex flex-col gap-2">
                {zones.map((z, zIdx) => {
                  const temp = m.temps[z.id] ?? 23.0;
                  const zoneLabel = formatZoneHeadLabel(z);
                  return (
                    <div
                      key={z.id}
                      className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--fg)' }} title={z.name}>
                        <i
                          className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: ZONE_CHART_COLORS[zIdx % ZONE_CHART_COLORS.length] }}
                        />
                        <AutoScrollText className="min-w-0 flex-1">{zoneLabel}</AutoScrollText>
                      </div>
                      <TempStepper
                        value={temp}
                        step={0.1}
                        disabled={disabled}
                        ariaLabelPrefix={`temperatura ${m.name} pentru ${z.name}`}
                        inputAriaLabel={`Temperatură ${m.name} pentru ${z.name}`}
                        onChange={(nextVal) =>
                          onChangeMoment(idx, (prev) => ({
                            ...prev,
                            temps: { ...prev.temps, [z.id]: nextVal },
                          }))
                        }
                        inputClassName="w-[62px]"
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
                    <AutoScrollText className="max-w-[140px]">{formatZoneHeadLabel(z)}</AutoScrollText>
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
                        disabled={disabled}
                        value={m.name}
                        aria-label={`Denumire moment ${m.id}`}
                        onChange={(e) =>
                          onChangeMoment(idx, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="w-28 rounded-xl border px-2.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55 sm:w-32"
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
                      disabled={disabled}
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
                          disabled={disabled}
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

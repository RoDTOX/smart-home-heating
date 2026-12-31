import React, { useEffect, useState } from 'react';
import { ChevronDown, Loader2, Plane, Thermometer } from 'lucide-react';
import { round1, ZONE_CHART_COLORS } from '../../engine/heatingEngine';
import type { ScheduleState, ZoneState } from '../../engine/types';
import { AutoScrollText } from '../controls';
import { TempStepper } from './TempStepper';

interface AwayTempsCardProps {
  schedule: ScheduleState;
  zones: ZoneState[];
  awayBusy: boolean;
  readOnly?: boolean;
  onToggleAway: () => void;
  onUpdateSchedule: (nextSchedule: ScheduleState, toastMsg?: string) => void;
}

export const AwayTempsCard: React.FC<AwayTempsCardProps> = ({
  schedule,
  zones,
  awayBusy,
  readOnly = false,
  onToggleAway,
  onUpdateSchedule,
}) => {
  const hasDivergentAway =
    zones.length > 1 &&
    new Set(zones.map((z) => round1(schedule.awayTemps[z.id] ?? 16.0))).size > 1;
  const [perRoomAway, setPerRoomAway] = useState<boolean>(hasDivergentAway);
  const [open, setOpen] = useState<boolean>(schedule.away);

  useEffect(() => {
    if (hasDivergentAway) setPerRoomAway(true);
  }, [hasDivergentAway]);

  useEffect(() => {
    if (schedule.away) setOpen(true);
  }, [schedule.away]);

  const globalAwayVal = round1(
    zones.length > 0 ? (schedule.awayTemps[zones[0].id] ?? 16.0) : 16.0,
  );

  const handleGlobalAwayTempChange = (nextVal: number) => {
    const nextAwayTemps: Record<number, number> = { ...schedule.awayTemps };
    for (const z of zones) {
      nextAwayTemps[z.id] = nextVal;
    }
    const levels = schedule.levels.map((l) => ({ ...l, away: nextVal }));
    onUpdateSchedule({
      ...schedule,
      levels,
      awayTemps: nextAwayTemps,
    });
  };

  const handleAwayTempChange = (zoneId: number, nextVal: number) => {
    const levels = schedule.levels.map((l) =>
      l.zoneId === zoneId ? { ...l, away: nextVal } : l,
    );
    onUpdateSchedule({
      ...schedule,
      levels,
      awayTemps: { ...schedule.awayTemps, [zoneId]: nextVal },
    });
  };

  const summaryText = hasDivergentAway ? 'Per cameră' : `${globalAwayVal.toFixed(1)}°C`;

  return (
    <section className="sh-card p-4 sm:p-5" aria-label="Temperaturi mod Plecat">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Plane
            className="h-4 w-4 shrink-0"
            style={{ color: schedule.away ? 'var(--frost)' : 'var(--muted)' }}
            aria-hidden="true"
          />
          <h2 className="min-w-0 flex-1 text-sm font-bold">
            <AutoScrollText>Mod Plecat (Vacanță)</AutoScrollText>
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {schedule.away && (
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-bold"
              style={{ background: 'var(--frost)', color: 'var(--frost-fg)' }}
            >
              Activ
            </span>
          )}
          <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            {summaryText}
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </div>
      </button>

      {open && (
        <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            O singură temperatură generală pentru toate zonele, sau personalizată per cameră.
          </p>

          {!perRoomAway ? (
            <div
              className="mt-3 flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 sm:max-w-sm"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <span className="text-xs font-bold">Temperatură generală</span>
              <TempStepper
                value={globalAwayVal}
                step={0.5}
                disabled={readOnly}
                ariaLabelPrefix="temperatura generală Plecat"
                inputAriaLabel="Temperatură generală Mod Plecat"
                onChange={handleGlobalAwayTempChange}
              />
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {zones.map((z, idx) => {
                const awayVal = schedule.awayTemps[z.id] ?? 16.0;
                return (
                  <div
                    key={z.id}
                    className="flex items-center justify-between gap-2.5 rounded-2xl border px-3 py-2.5"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                      />
                      <AutoScrollText className="min-w-0 flex-1 text-xs font-bold">{z.name}</AutoScrollText>
                    </div>
                    <TempStepper
                      value={awayVal}
                      step={0.5}
                      disabled={readOnly}
                      ariaLabelPrefix={`temperatura Plecat pentru ${z.name}`}
                      inputAriaLabel={`Temperatură Mod Plecat pentru ${z.name}`}
                      onChange={(v) => handleAwayTempChange(z.id, v)}
                    />
                  </div>
                );
              })}
            </div>
          )}

          <label
            className={`mt-3 flex w-fit items-center gap-2 text-xs font-medium ${readOnly ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}
            style={{ color: 'var(--muted)' }}
          >
            <input
              type="checkbox"
              disabled={readOnly}
              checked={perRoomAway}
              onChange={(e) => {
                const checked = e.target.checked;
                setPerRoomAway(checked);
                if (!checked && hasDivergentAway) {
                  handleGlobalAwayTempChange(globalAwayVal);
                }
              }}
              className="h-4 w-4 rounded disabled:cursor-not-allowed"
            />
            <span>Personalizează pe fiecare cameră</span>
          </label>

          <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <button
              type="button"
              disabled={awayBusy || readOnly}
              aria-busy={awayBusy}
              onClick={onToggleAway}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition-colors disabled:cursor-wait disabled:opacity-70 sm:w-auto"
              style={
                schedule.away
                  ? { background: 'var(--frost)', borderColor: 'transparent', color: 'var(--frost-fg)' }
                  : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }
              }
            >
              {awayBusy ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Plane className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {awayBusy
                  ? 'Se aplică...'
                  : schedule.away
                    ? 'Dezactivează modul Plecat'
                    : 'Activează modul Plecat'}
              </span>
            </button>
            <span className="inline-flex items-start gap-1.5 text-xs" style={{ color: 'var(--muted)' }}>
              <Thermometer className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Poți seta și ora de întoarcere pentru pre-încălzire automată.</span>
            </span>
          </div>
        </div>
      )}
    </section>
  );
};

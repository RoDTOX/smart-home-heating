import React from 'react';
import { AlertTriangle, Flame, Snowflake, Wind } from 'lucide-react';
import type { HeatingSystemState } from '../../engine/types';

interface AdminSimTabProps {
  state: HeatingSystemState;
  onSetSimSpeed: (speed: 1 | 10 | 60) => void;
  onInjectWindow: (zoneId: number, open: boolean) => void;
  onInjectSensorFault: (zoneId: number, online: boolean) => void;
  onInjectFrostTest: (zoneId: number) => void;
  onManualBoilerToggle: (on: boolean) => void;
}

export const AdminSimTab: React.FC<AdminSimTabProps> = ({
  state,
  onSetSimSpeed,
  onInjectWindow,
  onInjectSensorFault,
  onInjectFrostTest,
  onManualBoilerToggle,
}) => (
  <section className="sh-card p-4 sm:p-5" aria-label="Simulator termic și injecție defecte">
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div>
        <h2 className="text-sm font-bold">Simulator Fizic &amp; Fault Injector</h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
          Testează comportamentul protecțiilor hidraulice (interlock, overrun, DTC-101,
          fereastră deschisă, anti-îngheț) fără risc pe instalația reală.
        </p>
      </div>
      <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start">
        <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
          Viteză timp:
        </span>
        <div className="flex items-center gap-1.5">
          {([1, 10, 60] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              aria-pressed={state.simSpeed === sp}
              onClick={() => onSetSimSpeed(sp)}
              className="sh-spring-tap font-mono-tabular min-h-[36px] rounded-[10px] border px-3 py-1 text-xs font-semibold"
              style={
                state.simSpeed === sp
                  ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                  : { background: 'var(--elev)', borderColor: 'var(--border)' }
              }
            >
              ×{sp}
            </button>
          ))}
        </div>
      </div>
    </div>

    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
      {state.zones.map((z) => (
        <div
          key={z.id}
          className="flex flex-col gap-2.5 rounded-2xl border p-3.5"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold">{z.name}</span>
            <span className="font-mono-tabular text-xs font-bold">
              {z.currentTemp.toFixed(1)}°C
            </span>
          </div>

          <button
            type="button"
            onClick={() => onInjectWindow(z.id, !z.windowOpen)}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
            style={
              z.windowOpen
                ? { background: 'var(--warn)', borderColor: 'transparent', color: 'var(--warn-fg)' }
                : { background: 'var(--surface)', borderColor: 'var(--border)' }
            }
          >
            <Wind className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{z.windowOpen ? 'Închide fereastra' : 'Simulează fereastră deschisă'}</span>
          </button>

          <button
            type="button"
            onClick={() => onInjectSensorFault(z.id, !z.sensorOnline)}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
            style={
              !z.sensorOnline
                ? { background: 'var(--danger)', borderColor: 'transparent', color: '#ffffff' }
                : { background: 'var(--surface)', borderColor: 'var(--border)' }
            }
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {z.sensorOnline ? 'Simulează pierdere senzor' : 'Restabilește senzor'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onInjectFrostTest(z.id)}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--frost)' }}
          >
            <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test anti-îngheț (10.5°C)</span>
          </button>
        </div>
      ))}
    </div>

    <div
      className="mt-4 flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
    >
      <div className="flex items-center gap-2 text-xs">
        <Flame className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
        <span>
          Comandă directă centrală ({state.params.boilerRelayWired ? 'Releu 4 · contact uscat NO' : '433.92 MHz OOK'}):{' '}
          <strong>{state.boiler.on ? 'PORNITĂ' : 'OPRITĂ'}</strong>
        </span>
      </div>
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
        <button
          type="button"
          onClick={() => onManualBoilerToggle(true)}
          className="min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-bold"
          style={{ background: 'var(--heat)', color: 'var(--heat-fg)' }}
        >
          Comandă ON
        </button>
        <button
          type="button"
          onClick={() => onManualBoilerToggle(false)}
          className="min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-bold"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          Comandă OFF
        </button>
      </div>
    </div>
  </section>
);

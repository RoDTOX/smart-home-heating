import React, { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { PARAM_SPECS } from '../../engine/heatingEngine';
import { billingDayKeyFor } from '../../engine/tenantStorage';
import type { SystemParams } from '../../engine/types';

export interface AdminGasBillingCardProps {
  params: SystemParams;
  deviceKey?: string;
  includeHysteresis: boolean;
  disabled?: boolean;
  paramsUnavailable?: boolean;
  paramDraft: Record<string, string>;
  setParamDraft: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  paramError: string | null;
  setParamError: React.Dispatch<React.SetStateAction<string | null>>;
  openParamInfo: string | null;
  setOpenParamInfo: React.Dispatch<React.SetStateAction<string | null>>;
  onUpdateParam: (key: keyof SystemParams, value: number | boolean) => { ok: boolean; error?: string };
  handleParamSave: (key: keyof SystemParams) => void;
}

export const AdminGasBillingCard: React.FC<AdminGasBillingCardProps> = ({
  params,
  deviceKey = 'lan',
  includeHysteresis,
  disabled = false,
  paramsUnavailable = false,
  paramDraft,
  setParamDraft,
  paramError,
  setParamError,
  openParamInfo,
  setOpenParamInfo,
  onUpdateParam,
  handleParamSave,
}) => {
  const billingStorageKey = billingDayKeyFor(deviceKey);
  const [billingDay, setBillingDay] = useState<number>(() => {
    const remote = Number(params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) return remote;
    try {
      const saved = Number(localStorage.getItem(billingStorageKey));
      return Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1;
    } catch {
      return 1;
    }
  });

  useEffect(() => {
    const remote = Number(params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) {
      setBillingDay(remote);
      try {
        localStorage.setItem(billingStorageKey, String(remote));
      } catch {
        // ignore
      }
      return;
    }
    try {
      const saved = Number(localStorage.getItem(billingStorageKey));
      setBillingDay(Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1);
    } catch {
      setBillingDay(1);
    }
  }, [params.gasBillingDay, billingStorageKey]);

  const paramKeys: Array<keyof SystemParams> = includeHysteresis
    ? ['hysteresis', 'gasPrice', 'gasFlameRate']
    : ['gasPrice', 'gasFlameRate'];

  return (
    <section className="sh-card p-4" aria-label="Gaze și facturare">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold">Gaze &amp; Facturare</h2>
        {paramError && (
          <span role="alert" className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
            {paramError}
          </span>
        )}
      </div>

      <div className={`mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5 ${includeHysteresis ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <div
          className="flex flex-col justify-between gap-2 rounded-xl border p-2 sm:p-2.5"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div>
            <div className="text-xs font-bold">Zi factură gaz</div>
            <div className="text-[10.5px]" style={{ color: 'var(--muted)' }}>Ziua lunară (1–28)</div>
          </div>
          <select
            aria-label="Ziua de facturare a gazului"
            disabled={disabled}
            value={billingDay}
            onChange={(e) => {
              const d = Number(e.target.value);
              setBillingDay(d);
              try {
                localStorage.setItem(billingStorageKey, String(d));
                window.dispatchEvent(new Event('shh-billing-day-change'));
              } catch {
                // ignore
              }
              const res = onUpdateParam('gasBillingDay', d);
              if (!res.ok) setParamError(res.error ?? 'Valoare invalidă');
              else setParamError(null);
            }}
            className="font-mono-tabular w-full rounded-lg border px-2 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-60"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          >
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d} style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                Ziua {d}
              </option>
            ))}
          </select>
        </div>

        {PARAM_SPECS.filter((s) => paramKeys.includes(s.key)).map((spec) => {
          const currentVal = params[spec.key] as number;
          const draftVal = paramDraft[spec.key] ?? String(currentVal);
          const dirty = paramDraft[spec.key] !== undefined && Number(draftVal) !== currentVal;
          return (
            <div
              key={spec.key}
              className="flex flex-col justify-between gap-2 rounded-xl border p-2 sm:p-2.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <div>
                <div className="flex items-center gap-1.5">
                  <div className="text-xs font-bold">{spec.label}</div>
                  <button
                    type="button"
                    aria-label={`Detalii pentru ${spec.label}`}
                    aria-expanded={openParamInfo === `gas-${spec.key}`}
                    onClick={() => setOpenParamInfo((cur) => (cur === `gas-${spec.key}` ? null : `gas-${spec.key}`))}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                    style={{ color: openParamInfo === `gas-${spec.key}` ? 'var(--tint)' : 'var(--muted)' }}
                  >
                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--muted)' }}>
                  {spec.min}–{spec.max} {spec.unit}
                </div>
                {openParamInfo === `gas-${spec.key}` && (
                  <div
                    className="mt-1.5 rounded-lg border px-2 py-1.5 text-[11px] leading-snug"
                    style={{
                      background: 'var(--surface)',
                      borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                      color: 'var(--fg)',
                    }}
                  >
                    {spec.description}
                    <div className="mt-0.5 font-mono-tabular text-[10px]" style={{ color: 'var(--muted)' }}>
                      Implicit: {spec.defaultValue} {spec.unit}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 sm:gap-1.5">
                <input
                  type="number"
                  step={spec.step}
                  min={spec.min}
                  max={spec.max}
                  disabled={disabled}
                  placeholder={paramsUnavailable ? '—' : undefined}
                  value={paramsUnavailable ? '' : draftVal}
                  onChange={(e) => setParamDraft((prev) => ({ ...prev, [spec.key]: e.target.value }))}
                  aria-label={spec.label}
                  className="font-mono-tabular min-w-0 flex-1 rounded-lg border px-1.5 py-1.5 text-right text-xs font-bold disabled:cursor-not-allowed disabled:opacity-60 sm:px-2"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                />
                <button
                  type="button"
                  disabled={disabled || !dirty}
                  onClick={() => handleParamSave(spec.key)}
                  className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] font-bold disabled:opacity-40 sm:px-2.5"
                  style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                >
                  OK
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

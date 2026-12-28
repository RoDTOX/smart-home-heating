import React, { useEffect, useRef, useState } from 'react';
import { Gauge, X } from 'lucide-react';
import { useDialog } from './controls';
import type { GasMeterState } from '../engine/types';

interface GasReadingModalProps {
  open: boolean;
  gas: GasMeterState;
  onClose: () => void;
  onSubmit: (indexM3: number) => { ok: boolean; error?: string };
}

export const GasReadingModal: React.FC<GasReadingModalProps> = ({
  open,
  gas,
  onClose,
  onSubmit,
}) => {
  const [value, setValue] = useState(
    gas.estimatedIndex !== null ? gas.estimatedIndex.toFixed(3) : '',
  );
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setValue(gas.estimatedIndex !== null ? gas.estimatedIndex.toFixed(3) : '');
      setError(null);
    }
    wasOpenRef.current = open;
  }, [open, gas.estimatedIndex]);

  const dialogRef = useDialog(open, onClose);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(value.replace(',', '.'));
    if (!value.trim() || Number.isNaN(num)) {
      setError('Introdu un index numeric valid (ex: 4816.250).');
      return;
    }
    const res = onSubmit(num);
    if (!res.ok) {
      setError(res.error ?? 'Index invalid.');
      return;
    }
    setError(null);
    onClose();
  };

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gas-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sh-modal-in w-full max-w-md rounded-[24px] border p-5"
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--border)',
          color: 'var(--fg)',
          boxShadow: 'var(--glass-shadow)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="gas-modal-title" className="sh-heading flex items-center gap-2 text-base font-bold">
            <Gauge className="h-4 w-4" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Citire index contor gaz</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide fereastra citire index"
            className="sh-spring-tap flex h-11 w-11 items-center justify-center rounded-[10px]"
            style={{ background: 'var(--elev)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
          Introdu valoarea afișată pe contorul de gaz (m³, până la 3 zecimale). Sistemul recalibrează
          debitul măsurat și estimarea consumului.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="gas-index-input" className="mb-1 block text-xs font-semibold">
              Index contor (m³)
            </label>
            <input
              id="gas-index-input"
              type="text"
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              placeholder="ex: 4816.250"
              className="font-mono-tabular min-h-[44px] w-full rounded-[12px] border px-3 py-2 text-sm font-semibold"
              style={{
                background: 'var(--elev)',
                borderColor: error ? 'var(--danger)' : 'var(--border)',
                color: 'var(--fg)',
              }}
              autoFocus
            />
            {error && (
              <p role="alert" className="mt-1.5 text-xs font-medium" style={{ color: 'var(--danger)' }}>
                {error}
              </p>
            )}
          </div>

          <div
            className="rounded-[12px] p-3 text-xs"
            style={{ background: 'var(--elev)', color: 'var(--muted)' }}
          >
            <div className="flex justify-between">
              <span>Ultima citire salvată:</span>
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {gas.lastReadingIndex !== null ? `${gas.lastReadingIndex.toFixed(3)} m³` : '—'}
              </strong>
            </div>
            <div className="mt-1 flex justify-between">
              <span>Citiri înregistrate:</span>
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {gas.readings.length}
              </strong>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="sh-spring-tap min-h-[44px] rounded-[12px] px-4 py-2 text-xs font-semibold sm:min-h-[36px]"
              style={{ background: 'var(--elev)', color: 'var(--fg)' }}
            >
              Anulează
            </button>
            <button
              type="submit"
              className="sh-spring-tap min-h-[44px] rounded-[12px] px-4 py-2 text-xs font-semibold sm:min-h-[36px]"
              style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
            >
              Salvează index
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

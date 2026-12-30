import React from 'react';
import { RefreshCw } from 'lucide-react';

export interface AdminBleScanBannerProps {
  isBleScanning: boolean;
  remainingSec?: number;
  techMode: boolean;
  onStopBleScan?: () => void;
}

export const AdminBleScanBanner: React.FC<AdminBleScanBannerProps> = ({
  isBleScanning,
  remainingSec,
  techMode,
  onStopBleScan,
}) => {
  if (!isBleScanning) return null;
  const rem = Math.max(0, Math.round(remainingSec ?? 0));
  const mm = Math.floor(rem / 60);
  const ss = String(rem % 60).padStart(2, '0');

  return (
    <div
      role="status"
      className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
      style={{ background: 'var(--elev)', borderColor: 'var(--frost)', color: 'var(--fg)' }}
      data-testid="ble-scan-banner"
    >
      <div className="flex min-w-0 items-center gap-2">
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--frost)' }} aria-hidden="true" />
        <span className="leading-snug">
          {techMode ? (
            <>
              <strong>Scanare pasivă BLE activă</strong>
              {rem > 0 ? ` (${mm}:${ss})` : ''} — PVVX/BTHome apar în 15–60s, Xiaomi Mi3 Mini la 2–5 min. Lista se actualizează automat.
            </>
          ) : (
            <>
              <strong>Scanare senzori activă</strong>
              {rem > 0 ? ` (${mm}:${ss})` : ''} — senzorii noi apar în 15–60s (unele modele în 2–5 min). Lista se actualizează automat.
            </>
          )}
        </span>
      </div>
      {onStopBleScan && (
        <button
          type="button"
          onClick={onStopBleScan}
          className="shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          Oprește
        </button>
      )}
    </div>
  );
};

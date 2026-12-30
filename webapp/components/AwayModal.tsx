import React from 'react';
import { AutoScrollText } from './controls';
import { round1 } from '../engine/heatingEngine';
import type { ZoneState } from '../engine/types';

export interface AwayModalProps {
  open: boolean;
  dialogRef: React.RefObject<HTMLDivElement | null>;
  zones: ZoneState[];
  awayTempDraft: number;
  setAwayTempDraft: React.Dispatch<React.SetStateAction<number>>;
  awayPerRoomDraft: boolean;
  setAwayPerRoomDraft: React.Dispatch<React.SetStateAction<boolean>>;
  awayPerZoneDraft: Record<number, number>;
  setAwayPerZoneDraft: React.Dispatch<React.SetStateAction<Record<number, number>>>;
  awayNoReturnDate: boolean;
  setAwayNoReturnDate: React.Dispatch<React.SetStateAction<boolean>>;
  awayReturnLocal: string;
  setAwayReturnLocal: React.Dispatch<React.SetStateAction<string>>;
  awayBusy: boolean;
  isAwayActive?: boolean;
  onClose: () => void;
  onActivate: () => void;
  onDeactivate?: () => void;
}

export const AwayModal: React.FC<AwayModalProps> = ({
  open,
  dialogRef,
  zones,
  awayTempDraft,
  setAwayTempDraft,
  awayPerRoomDraft,
  setAwayPerRoomDraft,
  awayPerZoneDraft,
  setAwayPerZoneDraft,
  awayNoReturnDate,
  setAwayNoReturnDate,
  awayReturnLocal,
  setAwayReturnLocal,
  awayBusy,
  isAwayActive = false,
  onClose,
  onActivate,
  onDeactivate,
}) => {
  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Configurare Mod Plecat"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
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
        <h2 className="sh-heading text-lg font-bold">
          {isAwayActive ? 'Mod Plecat · Activ' : 'Mod Plecat'}
        </h2>
        <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
          Setează temperatura de economisire și când te întorci. Încălzirea va porni automat din timp
          (conform modelului termic), ca la sosire casa să fie deja la temperatura din program.
        </p>

        <div className="mt-4 space-y-4">
          <div>
            {!awayPerRoomDraft ? (
              <>
                <div className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Temperatură pe durata plecării (toate zonele)
                </div>
                <div
                  className="mt-2 flex items-center justify-between gap-3 rounded-[16px] p-2"
                  style={{ background: 'var(--elev)' }}
                >
                  <button
                    type="button"
                    aria-label="Scade temperatura de plecare"
                    onClick={() => setAwayTempDraft((t) => round1(Math.max(5, t - 0.5)))}
                    className="sh-spring-tap flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border text-base font-bold"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    −
                  </button>
                  <div className="sh-display-num text-center text-2xl font-bold" style={{ color: 'var(--frost)' }}>
                    {awayTempDraft.toFixed(1)}°C
                  </div>
                  <button
                    type="button"
                    aria-label="Crește temperatura de plecare"
                    onClick={() => setAwayTempDraft((t) => round1(Math.min(25, t + 0.5)))}
                    className="sh-spring-tap flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border text-base font-bold"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    +
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-2">
                <div className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Temperatură Plecat per cameră
                </div>
                <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {zones.map((z) => {
                    const zTemp = awayPerZoneDraft[z.id] ?? awayTempDraft;
                    return (
                      <div
                        key={z.id}
                        className="flex items-center justify-between gap-2 rounded-[12px] px-3 py-2"
                        style={{ background: 'var(--elev)' }}
                      >
                        <AutoScrollText className="min-w-0 flex-1 text-xs font-semibold">{z.name}</AutoScrollText>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Scade temperatura de plecare pentru ${z.name}`}
                            onClick={() =>
                              setAwayPerZoneDraft((prev) => ({
                                ...prev,
                                [z.id]: round1(Math.max(5, zTemp - 0.5)),
                              }))
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-lg border text-sm font-bold"
                            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-12 text-center text-xs font-bold" style={{ color: 'var(--frost)' }}>
                            {zTemp.toFixed(1)}°C
                          </span>
                          <button
                            type="button"
                            aria-label={`Crește temperatura de plecare pentru ${z.name}`}
                            onClick={() =>
                              setAwayPerZoneDraft((prev) => ({
                                ...prev,
                                [z.id]: round1(Math.min(25, zTemp + 0.5)),
                              }))
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-lg border text-sm font-bold"
                            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
              <input
                type="checkbox"
                checked={awayPerRoomDraft}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAwayPerRoomDraft(checked);
                  if (checked) {
                    const synced: Record<number, number> = {};
                    for (const z of zones) {
                      synced[z.id] = awayPerZoneDraft[z.id] ?? awayTempDraft;
                    }
                    setAwayPerZoneDraft(synced);
                  }
                }}
                className="h-4 w-4 rounded"
              />
              <span>Personalizează pe fiecare cameră</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
              Data și ora întoarcerii
            </label>
            <input
              type="datetime-local"
              disabled={awayNoReturnDate}
              value={awayReturnLocal}
              onChange={(e) => setAwayReturnLocal(e.target.value)}
              className="font-mono-tabular mt-2 min-h-[44px] w-full rounded-[12px] border px-3 py-2 text-xs font-semibold disabled:opacity-40"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
              <input
                type="checkbox"
                checked={awayNoReturnDate}
                onChange={(e) => setAwayNoReturnDate(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>Fără dată fixă (revin manual)</span>
            </label>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {isAwayActive && onDeactivate && (
            <button
              type="button"
              disabled={awayBusy}
              onClick={onDeactivate}
              className="sh-spring-tap mr-auto min-h-[44px] rounded-[12px] border px-3.5 py-2 text-xs font-semibold disabled:opacity-50 sm:min-h-[36px]"
              style={{
                background: 'color-mix(in srgb, var(--danger) 12%, var(--elev))',
                borderColor: 'color-mix(in srgb, var(--danger) 38%, var(--border))',
                color: 'var(--danger)',
              }}
            >
              Dezactivează Mod Plecat
            </button>
          )}
          <button
            type="button"
            disabled={awayBusy}
            onClick={onClose}
            className="sh-spring-tap min-h-[44px] rounded-[12px] px-4 py-2 text-xs font-semibold disabled:opacity-50 sm:min-h-[36px]"
            style={{ background: 'var(--elev)', color: 'var(--fg)' }}
          >
            {isAwayActive ? 'Închide' : 'Anulează'}
          </button>
          <button
            type="button"
            disabled={awayBusy}
            onClick={onActivate}
            className="sh-spring-tap min-h-[44px] rounded-[12px] px-4 py-2 text-xs font-semibold disabled:opacity-50 sm:min-h-[36px]"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            {awayBusy
              ? 'Se aplică...'
              : isAwayActive
                ? 'Salvează modificările'
                : 'Activează Mod Plecat'}
          </button>
        </div>
      </div>
    </div>
  );
};

import React from 'react';

export interface LanAuthModalProps {
  open: boolean;
  authPassInput: string;
  setAuthPassInput: React.Dispatch<React.SetStateAction<string>>;
  authError: string | null;
  authBusy: boolean;
  showForgotHint: boolean;
  setShowForgotHint: React.Dispatch<React.SetStateAction<boolean>>;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}

export const LanAuthModal: React.FC<LanAuthModalProps> = ({
  open,
  authPassInput,
  setAuthPassInput,
  authError,
  authBusy,
  showForgotHint,
  setShowForgotHint,
  onSubmit,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Autentificare Admin"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className="sh-card sh-modal-in w-full max-w-xs p-5"
      >
        <h2 className="text-base font-bold tracking-[-0.015em]">Acces Admin</h2>
        <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
          Această acțiune necesită parola de administrator. Se memorează doar pe acest dispozitiv.
        </p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={authPassInput}
          onChange={(e) => setAuthPassInput(e.target.value)}
          placeholder="Parolă Admin"
          className="mt-3 min-h-[44px] w-full rounded-[12px] border px-3 py-2 text-sm font-semibold outline-none"
          style={{
            background: 'var(--elev)',
            borderColor: authError ? 'var(--danger)' : 'var(--border)',
            color: 'var(--fg)',
          }}
        />
        {authError && (
          <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>
            {authError}
          </p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="sh-spring-tap min-h-[40px] rounded-[12px] px-3 py-2 text-xs font-semibold"
            style={{ background: 'var(--elev)', color: 'var(--fg)' }}
          >
            Anulează
          </button>
          <button
            type="submit"
            disabled={authBusy}
            className="sh-spring-tap min-h-[42px] rounded-[12px] px-3 py-2 text-xs font-semibold disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            {authBusy ? 'Verific…' : 'Deblochează'}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowForgotHint((v) => !v)}
          className="mt-3 w-full text-center text-[11px] font-medium underline opacity-75 hover:opacity-100"
          style={{ color: 'var(--muted)' }}
        >
          Ai uitat parola?
        </button>
        {showForgotHint && (
          <p
            className="mt-2 rounded-[10px] border p-2.5 text-[11px] leading-relaxed"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
          >
            Ține apăsat butonul fizic <strong style={{ color: 'var(--fg)' }}>BOOT</strong> de pe controler timp de{' '}
            <strong style={{ color: 'var(--fg)' }}>10 secunde</strong> (LED-ul clipește de 3 ori). Parola revine la{' '}
            <code className="font-code font-bold" style={{ color: 'var(--fg)' }}>smarthome</code> fără să șteargă zonele sau programul.
          </p>
        )}
      </form>
    </div>
  );
};

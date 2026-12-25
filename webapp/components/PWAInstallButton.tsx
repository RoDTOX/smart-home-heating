import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../engine/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Instalează aplicația"
        title="Instalează ca aplicație fără bară browser"
        className="sh-spring-tap inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center gap-1.5 rounded-[18px] px-2 py-1 text-xs font-semibold whitespace-nowrap sm:px-2.5"
        style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
      >
        <Download className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
        <span className="hidden lg:inline">Instalează</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Instalează pe ecranul principal"
          title="Adaugă pe ecranul principal (fără bară browser)"
          className="sh-spring-tap inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center gap-1.5 rounded-[18px] px-2 py-1 text-xs font-semibold whitespace-nowrap sm:px-2.5"
          style={{ background: 'var(--elev)', color: 'var(--fg)' }}
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span className="hidden lg:inline">Instalează</span>
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Instalare aplicație pe iPhone sau iPad"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowIOSGuide(false);
              }}
            >
              {/* Solid Layer 1 Modal Sheet (never nested inside glass) */}
              <div
                className="sh-modal-in w-full max-w-sm rounded-[24px] border p-5"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                  color: 'var(--fg)',
                  boxShadow: 'var(--glass-shadow)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="sh-heading text-base font-bold">Instalează pe ecranul principal</h3>
                  <button
                    type="button"
                    aria-label="Închide"
                    onClick={() => setShowIOSGuide(false)}
                    className="sh-spring-tap flex h-8 w-8 items-center justify-center rounded-[10px]"
                    style={{ background: 'var(--elev)', color: 'var(--muted)' }}
                  >
                    <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
                <ol className="mt-3 space-y-2 text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-tabular font-bold" style={{ color: 'var(--fg)' }}>1.</span>
                    <span>
                      Apasă butonul <strong style={{ color: 'var(--fg)' }}>Share</strong>{' '}
                      <Share className="inline h-3.5 w-3.5 align-text-bottom" strokeWidth={1.75} aria-hidden="true" /> din bara Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-tabular font-bold" style={{ color: 'var(--fg)' }}>2.</span>
                    <span>
                      Alege <strong style={{ color: 'var(--fg)' }}>Add to Home Screen</strong> pentru a deschide aplicația pe tot ecranul, fără bara de browser.
                    </span>
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="sh-spring-tap mt-4 min-h-[44px] w-full rounded-[12px] text-xs font-semibold sm:min-h-[36px]"
                  style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                >
                  Am înțeles
                </button>
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  }

  return null;
};

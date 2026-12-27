import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

interface LinkStatusBannerProps {
  lastSyncHm: string;
  isCloud: boolean;
  onRetry: () => void;
}

/** Shown when the board (or the hub) stops answering, so old readings are never mistaken for live ones. */
export const LinkStatusBanner: React.FC<LinkStatusBannerProps> = ({ lastSyncHm, isCloud, onRetry }) => (
  <div className="mx-auto w-full max-w-[1440px] px-3 pt-2 sm:px-4">
    <div
      role="alert"
      data-testid="link-lost-banner"
      className="flex items-center gap-3 rounded-2xl border px-3.5 py-2.5"
      style={{
        background: 'color-mix(in srgb, var(--danger) 12%, var(--surface))',
        borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--border))',
      }}
    >
      <WifiOff className="h-5 w-5 shrink-0" strokeWidth={1.75} style={{ color: 'var(--danger)' }} aria-hidden="true" />
      <div className="min-w-0 flex-1 leading-snug">
        <div className="text-[13px] font-semibold">
          {isCloud ? 'Fără legătură cu serverul Cloud' : 'Fără legătură cu controlerul'}
        </div>
        <div className="text-xs" style={{ color: 'var(--muted)' }}>
          Valorile afișate sunt din {lastSyncHm || 'ultima sincronizare'}. Reîncerc automat.
        </div>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="sh-spring-tap inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border px-3 text-xs font-semibold"
        style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
      >
        <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
        Reîncearcă
      </button>
    </div>
  </div>
);

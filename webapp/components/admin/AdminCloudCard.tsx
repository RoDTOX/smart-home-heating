import React from 'react';
import type { LocalCloudStatus } from '../../engine/cloudApi';

interface AdminCloudCardProps {
  localCloudStatus?: LocalCloudStatus | null;
  liveMode: boolean;
  disabled?: boolean;
  techMode: boolean;
  onCloudPair?: () => void;
  onCloudUnpair?: () => void;
}

export const AdminCloudCard: React.FC<AdminCloudCardProps> = ({
  localCloudStatus,
  liveMode,
  disabled = false,
  techMode,
  onCloudPair,
  onCloudUnpair,
}) => (
  <section className="sh-card p-4" aria-label={techMode ? 'Cloud Remote SaaS' : 'Acces de la distanță (Cloud)'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold">
            {techMode ? 'Cloud Remote (heating.mysmarthome.cc)' : 'Acces de la Distanță (Cloud)'}
          </h2>
          <span
            className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
            style={{
              background: 'var(--elev)',
              borderColor: localCloudStatus?.paired ? 'var(--ok)' : 'var(--border)',
              color: localCloudStatus?.paired ? 'var(--ok)' : 'var(--muted)',
            }}
          >
            {localCloudStatus?.paired ? 'Asociat' : 'Neasociat (Local)'}
          </span>
        </div>
        <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
          Asociere rapidă într-un click prin codul unic al unității (<code className="font-code">{localCloudStatus?.serial || 'SH-XXXXXX'}</code>). Fără activare, unitatea rămâne 100% offline.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!localCloudStatus?.paired && onCloudPair && (
          <button
            type="button"
            disabled={disabled || !liveMode || Boolean(localCloudStatus?.busy)}
            onClick={onCloudPair}
            className="min-h-[34px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
            style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
          >
            {localCloudStatus?.busy && !localCloudStatus.pairingActive ? 'Activez…' : 'Activează acces Cloud'}
          </button>
        )}
        {!localCloudStatus?.paired && localCloudStatus?.serial && (
          <a
            href={`https://heating.mysmarthome.cc/?claim=${encodeURIComponent(localCloudStatus.serial)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[34px] items-center rounded-lg border px-3 py-1 text-[11px] font-bold"
            style={{ background: 'var(--elev)', borderColor: 'var(--tint)', color: 'var(--tint)' }}
          >
            Asociază în Cloud →
          </a>
        )}
        {localCloudStatus?.paired && onCloudUnpair && (
          <button
            type="button"
            disabled={disabled || !liveMode || Boolean(localCloudStatus?.busy)}
            onClick={onCloudUnpair}
            className="min-h-[34px] rounded-lg border px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
            style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
          >
            Deconectează Cloud
          </button>
        )}
      </div>
    </div>

    {localCloudStatus?.pairingActive && localCloudStatus.pairCode && (
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
        style={{ background: 'var(--elev)', borderColor: 'var(--tint)' }}
      >
        <div>
          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
            Introdu acest cod pe <strong style={{ color: 'var(--fg)' }}>heating.mysmarthome.cc</strong>:
          </div>
          <div className="font-code mt-0.5 text-xl font-semibold tracking-[0.2em]" style={{ color: 'var(--tint)' }}>
            {localCloudStatus.pairCode.slice(0, 3)}-{localCloudStatus.pairCode.slice(3)}
          </div>
        </div>
        <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
          Expiră în {Math.floor(localCloudStatus.pairExpiresSec / 60)}m {localCloudStatus.pairExpiresSec % 60}s
        </span>
      </div>
    )}

    {localCloudStatus && (
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--muted)' }}>
        {localCloudStatus.serial && (
          <span>
            Serial: <strong className="font-code" style={{ color: 'var(--fg)' }}>{localCloudStatus.serial}</strong>
          </span>
        )}
        <span>
          IP Local:{' '}
          <strong className="font-code" style={{ color: 'var(--fg)' }}>
            {typeof window !== 'undefined' ? window.location.origin : 'http://192.168.1.20'}
          </strong>
          {' '}· mDNS:{' '}
          <strong className="font-code" style={{ color: 'var(--fg)' }}>
            {`http://${localCloudStatus.mdnsHost || 'smartheating'}.local`}
          </strong>
        </span>
        {localCloudStatus.paired && (
          <span>
            ID: <strong className="font-code" style={{ color: 'var(--fg)' }}>{localCloudStatus.deviceId}</strong>
          </span>
        )}
        {localCloudStatus.syncedOnce && (
          <span>
            Ultimul sync: acum {localCloudStatus.lastSyncSecAgo < 60 ? `${localCloudStatus.lastSyncSecAgo}s` : `${Math.round(localCloudStatus.lastSyncSecAgo / 60)}m`}
          </span>
        )}
        {localCloudStatus.lastError && (
          <span style={{ color: 'var(--danger)' }}>Eroare: {localCloudStatus.lastError}</span>
        )}
      </div>
    )}
  </section>
);

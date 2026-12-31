import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ExternalLink, Menu, Settings } from 'lucide-react';

export interface LanMenuButtonProps {
  deviceName?: string;
  fwLabel?: string | null;
  uiLabel?: string;
  onOpenGuide: () => void;
  onOpenSettings: () => void;
}

export const LanMenuButton: React.FC<LanMenuButtonProps> = ({
  deviceName,
  fwLabel,
  uiLabel,
  onOpenGuide,
  onOpenSettings,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Meniu local"
        className="sh-spring-tap flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors"
        style={{
          background: open ? 'var(--tint)' : 'var(--elev)',
          borderColor: open ? 'var(--tint)' : 'var(--border)',
          color: open ? 'var(--tint-fg)' : 'var(--fg)',
        }}
      >
        <Menu className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          className="sh-modal-in absolute top-11 right-0 z-50 w-60 rounded-2xl border p-2 shadow-xl backdrop-blur-xl"
          style={{
            background: 'color-mix(in srgb, var(--surface) 95%, transparent)',
            borderColor: 'var(--border)',
            color: 'var(--fg)',
          }}
        >
          <div className="border-b px-2.5 pb-2 mb-1.5" style={{ borderColor: 'var(--border)' }}>
            <div className="text-xs font-bold">{deviceName || 'Conexiune locală (LAN)'}</div>
            <div className="font-mono-tabular mt-0.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              {fwLabel ? `FW ${fwLabel}` : 'LAN direct'}
              {uiLabel ? ` · UI ${uiLabel}` : ''}
            </div>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenGuide();
            }}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold hover:brightness-110"
            style={{ background: 'transparent', color: 'var(--fg)' }}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <span>Ghid de utilizare &amp; Manual</span>
          </button>

          <a
            role="menuitem"
            href="https://heating.mysmarthome.cc"
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold hover:brightness-110"
            style={{ background: 'transparent', color: 'var(--tint-text)' }}
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Deschide în Cloud</span>
          </a>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold hover:brightness-110"
            style={{ background: 'transparent', color: 'var(--fg)' }}
          >
            <Settings className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <span>Setări sistem</span>
          </button>
        </div>
      )}
    </div>
  );
};

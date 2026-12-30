import React from 'react';
import { THEME_ORDER, THEMES, type ThemeId } from '../../engine/themes';
import { AutoScrollText } from '../controls';

interface ThemeSelectorCardProps {
  themeId: ThemeId;
  onThemeChange: (id: ThemeId) => void;
}

export const ThemeSelectorCard: React.FC<ThemeSelectorCardProps> = ({
  themeId,
  onThemeChange,
}) => (
  <section className="sh-card p-3.5" aria-label="Aspect și temă vizuală">
    <div className="flex items-center justify-between gap-2">
      <h2 className="min-w-0 text-sm font-bold">
        <AutoScrollText>Aspect &amp; Temă</AutoScrollText>
      </h2>
      <span className="shrink-0 text-[11px]" style={{ color: 'var(--muted)' }}>
        Salvat pe dispozitiv
      </span>
    </div>
    <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
      {THEME_ORDER.map((id) => {
        const t = THEMES[id];
        const selected = id === themeId;
        const shortLabel = id === 'smartiva-dark' ? 'OLED' : t.label;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            title={t.label}
            onClick={() => onThemeChange(id)}
            className="sh-spring-tap flex min-h-[38px] min-w-0 items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-1.5 text-[11px] sm:justify-start sm:text-xs"
            style={{
              background: selected ? 'color-mix(in srgb, var(--tint) 14%, var(--elev))' : 'var(--elev)',
              borderColor: selected ? 'var(--tint)' : 'var(--border)',
              color: 'var(--fg)',
              fontWeight: selected ? 700 : 600,
            }}
          >
            <span
              aria-hidden="true"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
              style={{
                background: `linear-gradient(135deg, ${t.bg} 50%, ${t.surface} 50%)`,
                borderColor: t.mode === 'light' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.24)',
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: id === 'meteo-live' ? t.tint : t.heat }}
              />
            </span>
            <AutoScrollText>{shortLabel}</AutoScrollText>
          </button>
        );
      })}
    </div>
  </section>
);

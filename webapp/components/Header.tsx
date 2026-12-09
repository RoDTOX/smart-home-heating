import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  ChevronDown,
  Flame,
  Home,
  PauseCircle,
  Settings,
  Sparkles,
  Thermometer,
} from 'lucide-react';
import { THEME_ORDER, THEMES, type ThemeId } from '../engine/themes';
import { formatMmSs } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveView = 'dashboard' | 'schedule' | 'admin';

interface HeaderProps {
  state: HeatingSystemState;
  themeId: ThemeId;
  activeView: ActiveView;
  clockHm: string;
  onThemeChange: (id: ThemeId) => void;
  onViewChange: (view: ActiveView) => void;
  onToggleAway: () => void;
  assistantOpen: boolean;
  voiceActive: boolean;
  onToggleAssistant: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  state,
  themeId,
  activeView,
  clockHm,
  onThemeChange,
  onViewChange,
  assistantOpen,
  voiceActive,
  onToggleAssistant,
}) => {
  const [themeOpen, setThemeOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!themeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setThemeOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [themeOpen]);

  const { boiler, weather, schedule } = state;
  const boilerLabel = boiler.on
    ? 'centrală pornită'
    : boiler.interlockRemainingSec > 0
      ? `interlock ${formatMmSs(boiler.interlockRemainingSec)}`
      : boiler.antiCycleRemainingSec > 0
        ? `pauză ${formatMmSs(boiler.antiCycleRemainingSec)}`
        : 'centrală oprită';

  const navItems: Array<{ id: ActiveView; label: string; icon: React.ReactNode; dot?: boolean }> = [
    { id: 'dashboard', label: 'Panou', icon: <Home className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" /> },
    {
      id: 'schedule',
      label: 'Program',
      icon: <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />,
      dot: schedule.away,
    },
    { id: 'admin', label: 'Admin', icon: <Settings className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" /> },
  ];

  return (
    <header className="sh-wall-header sticky top-0 z-30 px-3 pt-2 pb-1 sm:px-4 sm:pt-3">
      {/* LAYER 2: Floating Liquid Glass Navigation Island (Outer 24px - 6px pad = 18px inner) */}
      <div className="sh-glass-pill sh-wall-header-bar mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-2 py-1.5 sm:gap-3 sm:px-3">
        {/* Left: Brand Lockup + Live Ambient Strip (lg+) */}
        <div className="flex min-w-0 flex-1 items-center gap-3 md:flex-initial">
          <button
            type="button"
            onClick={() => onViewChange('dashboard')}
            className="sh-spring-tap flex min-w-0 items-center gap-2 rounded-[18px] pr-1 text-left"
            aria-label="Înapoi la panoul principal SmartHome Heating"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[16px]"
              style={{
                background: 'var(--elev)',
                color: 'var(--heat)',
              }}
            >
              <Thermometer className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <span className="truncate text-[14px] font-bold tracking-[-0.015em] sm:text-[15px]">
              <span className="sm:hidden">SmartHeat</span>
              <span className="hidden sm:inline">SmartHome Heating</span>
            </span>
          </button>

          {/* Compact live telemetry strip on desktop & tablet landscape */}
          <div className="hidden min-w-0 items-center gap-2 text-xs whitespace-nowrap xl:flex">
            <span className="h-3.5 w-px shrink-0" style={{ background: 'var(--border)' }} />
            <span className="font-mono-tabular font-semibold">{clockHm}</span>
            <span style={{ color: 'var(--muted)' }}>
              · afară{' '}
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {weather.temp.toFixed(1)}°
              </strong>
            </span>
            <span style={{ color: 'var(--muted)' }}>·</span>
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: boiler.on ? 'var(--heat)' : 'var(--idle)' }}
            >
              {boiler.on ? (
                <Flame className="h-3.5 w-3.5 animate-sh-flick" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span className="font-mono-tabular">{boilerLabel}</span>
            </span>
          </div>
        </div>

        {/* Center: Inline Segmented Nav (visible on md+ and short phone landscape) */}
        <nav
          aria-label="Navigare principală"
          className="sh-nav-inline shrink-0 items-center gap-1 rounded-[18px] p-1"
          style={{ background: 'var(--elev)' }}
        >
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onViewChange(item.id)}
                className="sh-spring-tap inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-[14px] px-3 py-1 text-xs font-semibold whitespace-nowrap"
                style={
                  active
                    ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {item.icon}
                <span>{item.label}</span>
                {item.dot && (
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: active ? 'var(--tint-fg)' : 'var(--frost)' }}
                    title="Mod Plecat activ"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Borderless Theme Selector + Minimal AI Action */}
        <div className="flex shrink-0 items-center justify-end gap-2">
          <div className="relative" ref={themeMenuRef}>
            <button
              type="button"
              aria-label="Temă vizuală"
              aria-expanded={themeOpen}
              aria-haspopup="listbox"
              onClick={() => setThemeOpen((o) => !o)}
              className="sh-spring-tap inline-flex min-h-[34px] max-w-[116px] items-center gap-1 rounded-[14px] px-2 py-1 text-xs font-semibold hover:opacity-80 sm:max-w-none"
              style={{ color: 'var(--fg)' }}
            >
              <span className="truncate">{THEMES[themeId].label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${themeOpen ? 'rotate-180' : ''}`}
                style={{ color: 'var(--muted)' }}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>

            {themeOpen && (
              <div
                role="listbox"
                aria-label="Temă vizuală"
                className="sh-popover-in absolute right-0 z-50 mt-3 min-w-[164px] rounded-[16px] border p-1"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                  boxShadow: 'var(--glass-shadow)',
                }}
              >
                {THEME_ORDER.map((id) => {
                  const selected = id === themeId;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onThemeChange(id);
                        setThemeOpen(false);
                      }}
                      className="sh-spring-tap flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[12px] px-3 py-1.5 text-left text-xs font-semibold"
                      style={
                        selected
                          ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                          : { color: 'var(--fg)' }
                      }
                    >
                      <span className="truncate">{THEMES[id].label}</span>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <PWAInstallButton />

          <button
            type="button"
            aria-expanded={assistantOpen}
            aria-label="Deschide asistentul AI"
            title="Asistent AI"
            onClick={onToggleAssistant}
            className="sh-spring-tap relative inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[18px] px-3 py-1 text-xs font-bold tracking-tight whitespace-nowrap"
            style={
              assistantOpen
                ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                : { background: 'var(--elev)', color: 'var(--fg)' }
            }
          >
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>AI</span>
            {voiceActive && (
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: assistantOpen ? 'var(--tint-fg)' : 'var(--ok)' }}
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

interface MobileTabBarProps {
  activeView: ActiveView;
  awayActive: boolean;
  onViewChange: (view: ActiveView) => void;
}

/**
 * LAYER 2: iOS 26 Floating Liquid Glass Bottom Tab Bar (Mobile Portrait Only)
 * Outer radius 24px - 4px padding = 20px concentric inner tab pills.
 */
export const MobileTabBar: React.FC<MobileTabBarProps> = ({
  activeView,
  awayActive,
  onViewChange,
}) => {
  const items: Array<{ id: ActiveView; label: string; icon: React.ReactNode; dot?: boolean }> = [
    { id: 'dashboard', label: 'Panou', icon: <Home className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" /> },
    {
      id: 'schedule',
      label: 'Program',
      icon: <CalendarClock className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />,
      dot: awayActive,
    },
    { id: 'admin', label: 'Admin', icon: <Settings className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" /> },
  ];

  return (
    <div className="sh-bottom-bar pointer-events-none fixed right-0 bottom-3 left-0 z-30 px-4">
      <nav
        aria-label="Navigare principală"
        className="sh-glass-pill pointer-events-auto mx-auto grid max-w-[344px] grid-cols-3 gap-1 p-1"
      >
        {items.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onViewChange(item.id)}
              className="sh-spring-tap inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[20px] px-3 text-xs font-semibold whitespace-nowrap"
              style={
                active
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { color: 'var(--fg)', opacity: 0.78 }
              }
            >
              {item.icon}
              <span>{item.label}</span>
              {item.dot && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: active ? 'var(--tint-fg)' : 'var(--frost)' }}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};

import React from 'react';
import {
  Bot,
  Briefcase,
  CalendarClock,
  Flame,
  Home,
  Loader2,
  PauseCircle,
  Settings,
  Thermometer,
} from 'lucide-react';
import { formatMmSs } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';
import { AutoScrollText } from './controls';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveView = 'dashboard' | 'schedule' | 'admin';

interface HeaderProps {
  state: HeatingSystemState;
  activeView: ActiveView;
  clockHm: string;
  awayBusy?: boolean;
  /** Board not answering: show the last state as unknown and block writes */
  stale?: boolean;
  /** Optional active Cloud board badge shown subtly under brand name */
  cloudDeviceLabel?: { name: string; online: boolean; readOnly?: boolean } | null;
  /** Optional Cloud menu trigger rendered inside the island's right action group */
  rightSlot?: React.ReactNode;
  onViewChange: (view: ActiveView) => void;
  onToggleAway: () => void;
  assistantOpen: boolean;
  voiceActive: boolean;
  onToggleAssistant: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  state,
  activeView,
  clockHm,
  awayBusy = false,
  stale = false,
  cloudDeviceLabel = null,
  rightSlot,
  onViewChange,
  onToggleAway,
  assistantOpen,
  voiceActive,
  onToggleAssistant,
}) => {
  const { boiler, weather, schedule } = state;
  const boilerLit = boiler.on && !stale;
  const boilerLabel = stale
    ? 'fără date live'
    : boiler.on
    ? 'centrală pornită'
    : boiler.interlockRemainingSec > 0
      ? `deschidere circuite ${formatMmSs(boiler.interlockRemainingSec)}`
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
    { id: 'admin', label: 'Setări', icon: <Settings className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" /> },
  ];

  return (
    <header className="sh-wall-header sticky top-0 z-30 px-3 pt-2 pb-1 sm:px-4 sm:pt-3">
      {/* LAYER 2: Floating Liquid Glass Navigation Island (Outer 24px - 6px pad = 18px inner) */}
      <div className="sh-glass-pill sh-wall-header-bar mx-auto flex max-w-[1440px] items-center justify-between gap-1.5 px-1.5 py-1.5 sm:gap-3 sm:px-3">
        {/* Left: Brand Lockup + Live Ambient Strip (lg+) */}
        <div className="flex min-w-0 flex-1 items-center gap-3 md:flex-initial">
          <button
            type="button"
            onClick={() => onViewChange('dashboard')}
            className="sh-spring-tap flex min-w-0 items-center gap-1.5 rounded-[18px] pr-0.5 text-left sm:gap-2 sm:pr-1"
            aria-label="Înapoi la panoul principal MySmartHome"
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
            <span className="flex min-w-0 flex-col leading-tight">
              <AutoScrollText className="text-[14px] font-bold tracking-[-0.015em] sm:text-[15px]">
                MySmartHome
              </AutoScrollText>
              {cloudDeviceLabel && (
                <span
                  className="flex min-w-0 items-center gap-1 text-[10.5px] font-semibold"
                  style={{ color: 'var(--muted)' }}
                  title="Nume locuință / placă (modificabil în Setări → Camere & Casă)"
                >
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: cloudDeviceLabel.online ? 'var(--ok)' : 'var(--warn)' }}
                    aria-hidden="true"
                  />
                  <AutoScrollText className="min-w-0 flex-1">{cloudDeviceLabel.name}</AutoScrollText>
                  {cloudDeviceLabel.readOnly && (
                    <span className="shrink-0 text-[9.5px]" style={{ color: 'var(--warn)' }}>
                      · RO
                    </span>
                  )}
                </span>
              )}
            </span>
          </button>

          {/* Compact live telemetry strip on desktop & tablet landscape */}
          <div className="hidden min-w-0 items-center gap-2 text-xs whitespace-nowrap xl:flex">
            <span className="h-3.5 w-px shrink-0" style={{ background: 'var(--border)' }} />
            <span className="font-mono-tabular font-semibold">{clockHm}</span>
            <span style={{ color: 'var(--muted)' }}>
              · afară{' '}
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {weather.valid ? `${weather.temp.toFixed(1)}°` : '—'}
              </strong>
            </span>
            <span style={{ color: 'var(--muted)' }}>·</span>
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: boilerLit ? 'var(--heat)' : stale ? 'var(--muted)' : 'var(--idle)' }}
            >
              {boilerLit ? (
                <Flame className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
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
                className="sh-spring-tap inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[14px] px-3.5 py-1 text-xs font-semibold whitespace-nowrap"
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

        {/* Right: Compact Icon-Only Away (Briefcase), PWA Install, AI Assistant (Bot), Cloud Menu */}
        <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled={awayBusy || stale}
            aria-pressed={schedule.away}
            aria-label={schedule.away ? 'Mod Plecat activ — apasă pentru Acasă' : 'Activează Modul Plecat'}
            title={schedule.away ? 'Mod Plecat activ — apasă pentru Acasă' : 'Activează Mod Plecat'}
            onClick={onToggleAway}
            className="sh-spring-tap inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[16px] disabled:opacity-60 sm:h-[44px] sm:w-[44px] sm:rounded-[18px]"
            style={
              schedule.away
                ? { background: 'var(--frost)', color: 'var(--frost-fg)' }
                : { background: 'var(--elev)', color: 'var(--fg)' }
            }
          >
            {awayBusy ? (
              <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Briefcase className="h-[18px] w-[18px]" strokeWidth={schedule.away ? 2.1 : 1.75} aria-hidden="true" />
            )}
          </button>

          <PWAInstallButton />

          {!(typeof __IS_ESP32_LITE__ !== 'undefined' && __IS_ESP32_LITE__) && (
            <button
              type="button"
              aria-expanded={assistantOpen}
              aria-label="Deschide asistentul AI MySmartHome"
              title="Asistent AI"
              onClick={onToggleAssistant}
              className="sh-spring-tap relative inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[16px] sm:h-[44px] sm:w-[44px] sm:rounded-[18px]"
              style={
                assistantOpen
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { background: 'var(--elev)', color: 'var(--fg)' }
              }
            >
              <Bot className="h-[19px] w-[19px]" strokeWidth={1.85} aria-hidden="true" />
              {voiceActive && (
                <span
                  className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full"
                  style={{ background: assistantOpen ? 'var(--tint-fg)' : 'var(--ok)' }}
                  aria-hidden="true"
                />
              )}
            </button>
          )}

          {rightSlot}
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
    { id: 'admin', label: 'Setări', icon: <Settings className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" /> },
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

import React from 'react';
import {
  CalendarClock,
  Flame,
  HelpCircle,
  Home,
  Loader2,
  MessageSquare,
  PauseCircle,
  Plane,
  Settings,
  Thermometer,
} from 'lucide-react';
import { formatMmSs } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveView = 'dashboard' | 'schedule' | 'admin';

interface HeaderProps {
  state: HeatingSystemState;
  activeView: ActiveView;
  clockHm: string;
  awayBusy?: boolean;
  /** Board not answering: show the last state as unknown and block writes */
  stale?: boolean;
  onViewChange: (view: ActiveView) => void;
  onToggleAway: () => void;
  assistantOpen: boolean;
  voiceActive: boolean;
  onToggleAssistant: () => void;
  onOpenGuide?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  state,
  activeView,
  clockHm,
  awayBusy = false,
  stale = false,
  onViewChange,
  onToggleAway,
  assistantOpen,
  voiceActive,
  onToggleAssistant,
  onOpenGuide,
}) => {
  const { boiler, weather, schedule } = state;
  const awayVals = Object.values(schedule.awayTemps ?? {}).filter((v) => Number.isFinite(v));
  const awayTempLabel =
    awayVals.length > 0 && awayVals.every((v) => Math.abs(v - awayVals[0]) < 0.05)
      ? `Plecat · ${awayVals[0].toFixed(1)}°`
      : 'Plecat';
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
            <span className="truncate text-[14px] font-bold tracking-[-0.015em] sm:text-[15px]">
              MySmartHome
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

        {/* Right: Quick Away/Home Pill + PWA Install + Minimal AI Action */}
        <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-2">
          <button
            type="button"
            disabled={awayBusy || stale}
            aria-pressed={schedule.away}
            aria-label={schedule.away ? 'Dezactivează Modul Plecat' : 'Activează Modul Plecat'}
            title={schedule.away ? 'Mod Plecat activ — apasă pentru Acasă' : 'Activează Mod Plecat'}
            onClick={onToggleAway}
            className="sh-spring-tap inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-[18px] px-2 py-1 text-xs font-semibold whitespace-nowrap disabled:opacity-60 min-[400px]:px-2.5 sm:px-3"
            style={
              schedule.away
                ? { background: 'var(--frost)', color: 'var(--frost-fg)' }
                : { background: 'var(--elev)', color: 'var(--fg)' }
            }
          >
            {awayBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} aria-hidden="true" />
            ) : schedule.away ? (
              <Plane className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Home className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="hidden min-[400px]:inline">
              {schedule.away ? (
                <>
                  <span className="md:hidden">Plecat</span>
                  <span className="hidden md:inline">{awayTempLabel}</span>
                </>
              ) : (
                'Acasă'
              )}
            </span>
          </button>

          <PWAInstallButton />

          {onOpenGuide && (
            <button
              type="button"
              onClick={onOpenGuide}
              aria-label="Deschide ghidul de utilizare"
              title="Ghid de utilizare"
              className="sh-spring-tap inline-flex min-h-[44px] min-w-[38px] shrink-0 items-center justify-center rounded-[18px] p-1.5 text-xs font-semibold sm:min-h-[34px] sm:min-w-[34px]"
              style={{ background: 'var(--elev)', color: 'var(--fg)' }}
            >
              <HelpCircle className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            aria-expanded={assistantOpen}
            aria-label="Deschide asistentul MySmartHome"
            title="Asistent MySmartHome"
            onClick={onToggleAssistant}
            className="sh-spring-tap relative inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[18px] px-2 py-1 text-xs font-semibold tracking-tight whitespace-nowrap sm:px-3"
            style={
              assistantOpen
                ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                : { background: 'var(--elev)', color: 'var(--fg)' }
            }
          >
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Asistent</span>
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

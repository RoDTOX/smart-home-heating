import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  Flame,
  Home,
  MessageSquare,
  PauseCircle,
  Plane,
  Settings,
  Thermometer,
} from 'lucide-react';
import { THEME_ORDER, THEMES, type ThemeId } from '../engine/themes';
import { formatMmSs, SCHEDULE_MODE_LABELS } from '../engine/heatingEngine';
import type { HeatingSystemState } from '../engine/types';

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
  onToggleAway,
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
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [themeOpen]);

  const { boiler, weather, schedule } = state;
  const boilerLabel = boiler.on
    ? 'centrală pornită'
    : boiler.interlockRemainingSec > 0
      ? `interlock ${formatMmSs(boiler.interlockRemainingSec)}`
      : boiler.antiCycleRemainingSec > 0
        ? `pauză ${formatMmSs(boiler.antiCycleRemainingSec)}`
        : 'centrală oprită';

  const modeLabel = SCHEDULE_MODE_LABELS[schedule.mode];

  return (
    <header
      className="sticky top-0 z-30 border-b px-3 py-2.5 sm:px-5"
      style={{
        background: 'var(--surface)',
        borderColor: 'var(--border)',
        backdropFilter: 'blur(var(--blur))',
        WebkitBackdropFilter: 'blur(var(--blur))',
      }}
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 lg:flex-nowrap">
        {/* Brand + Live status strip */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => onViewChange('dashboard')}
            className="flex shrink-0 items-center gap-2 text-left"
            aria-label="Înapoi la panoul principal Încălzire"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--border)',
                color: 'var(--heat)',
              }}
            >
              <Thermometer className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[15px] font-extrabold tracking-tight whitespace-nowrap">
              Încălzire
            </span>
          </button>

          {/* Compact live strip visible on md+ (never collides with compact theme select) */}
          <div className="hidden min-w-0 items-center gap-2.5 text-xs whitespace-nowrap md:flex">
            <span className="font-mono-tabular font-semibold">{clockHm}</span>
            <span style={{ color: 'var(--muted)' }}>
              afară{' '}
              <strong className="font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {weather.temp.toFixed(1)}°
              </strong>
            </span>
            <span className="h-3.5 w-px shrink-0" style={{ background: 'var(--border)' }} />
            <span
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: boiler.on ? 'var(--heat)' : 'var(--idle)' }}
            >
              {boiler.on ? (
                <Flame className="h-3.5 w-3.5 animate-sh-flick" aria-hidden="true" />
              ) : (
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="font-mono-tabular">{boilerLabel}</span>
            </span>
            <span className="hidden h-3.5 w-px shrink-0 2xl:block" style={{ background: 'var(--border)' }} />
            <span className="hidden truncate 2xl:inline" style={{ color: 'var(--muted)' }}>
              {schedule.away
                ? 'Mod Plecat activ'
                : schedule.enabled
                  ? `Program: ${modeLabel}`
                  : 'Program oprit'}
            </span>
          </div>
        </div>

        {/* Right controls: Compact Theme selector, Away toggle, View switcher */}
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1.5 sm:w-auto lg:shrink-0 lg:flex-nowrap">
          <div className="relative" ref={themeMenuRef}>
            <button
              type="button"
              aria-label="Temă vizuală"
              aria-expanded={themeOpen}
              aria-haspopup="listbox"
              onClick={() => setThemeOpen((o) => !o)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--border)',
                color: 'var(--fg)',
              }}
            >
              <span>{THEMES[themeId].label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${themeOpen ? 'rotate-180' : ''}`}
                style={{ color: 'var(--muted)' }}
                aria-hidden="true"
              />
            </button>
            {themeOpen && (
              <div
                role="listbox"
                aria-label="Temă vizuală"
                className="absolute right-0 z-50 mt-1.5 min-w-[148px] rounded-xl border p-1 shadow-xl"
                style={{
                  background: '#1f2025',
                  borderColor: 'var(--border)',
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
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold transition-colors hover:bg-white/10"
                      style={{
                        color: selected ? 'var(--heat)' : '#ececf1',
                        background: selected ? 'rgba(255,255,255,0.06)' : 'transparent',
                      }}
                    >
                      <span>{THEMES[id].label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* One-touch Away button */}
          <button
            type="button"
            aria-pressed={schedule.away}
            onClick={onToggleAway}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors"
            style={
              schedule.away
                ? {
                    background: 'var(--frost)',
                    borderColor: 'transparent',
                    color: '#16171b',
                  }
                : {
                    background: 'var(--elev)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }
            }
          >
            <Plane className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {schedule.away
                ? schedule.awayUntilEpoch && schedule.awayUntilEpoch > 0
                  ? `Plecat · ${new Date(schedule.awayUntilEpoch * 1000).toLocaleString('ro-RO', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })} · revino`
                  : 'Plecat · revino'
                : 'Plecat'}
            </span>
          </button>

          {/* AI Assistant (Text + Voice Live) button */}
          <button
            type="button"
            aria-expanded={assistantOpen}
            aria-label="Deschide Asistentul text și vocal"
            onClick={onToggleAssistant}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors"
            style={
              assistantOpen
                ? {
                    background: 'var(--heat)',
                    borderColor: 'transparent',
                    color: '#16171b',
                  }
                : {
                    background: 'var(--elev)',
                    borderColor: voiceActive ? 'var(--ok)' : 'var(--border)',
                    color: 'var(--fg)',
                  }
            }
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Asistent</span>
            {voiceActive && (
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: assistantOpen ? '#16171b' : 'var(--ok)' }}
                aria-hidden="true"
              />
            )}
          </button>

          {/* Navigation segmented control */}
          <nav
            aria-label="Navigare principală"
            className="flex items-center gap-0.5 rounded-xl border p-0.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <button
              type="button"
              aria-current={activeView === 'dashboard' ? 'page' : undefined}
              onClick={() => onViewChange('dashboard')}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
              style={
                activeView === 'dashboard'
                  ? { background: 'var(--surface)', color: 'var(--fg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Panou</span>
            </button>
            <button
              type="button"
              aria-current={activeView === 'schedule' ? 'page' : undefined}
              onClick={() => onViewChange('schedule')}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
              style={
                activeView === 'schedule'
                  ? { background: 'var(--surface)', color: 'var(--fg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Program</span>
            </button>
            <button
              type="button"
              aria-current={activeView === 'admin' ? 'page' : undefined}
              onClick={() => onViewChange('admin')}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
              style={
                activeView === 'admin'
                  ? { background: 'var(--surface)', color: 'var(--fg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Admin</span>
            </button>
          </nav>
        </div>
      </div>
    </header>
  );
};

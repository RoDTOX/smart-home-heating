import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertCircle, AlertTriangle, Bot, CheckCircle2, ChevronDown, Lightbulb, MessageSquare, RefreshCw, Sparkles, Trash2, WifiOff } from 'lucide-react';
import {
  buildChatFollowupPrompt,
  fetchAiFeedbackState,
  formatRelativeFeedbackAge,
  formatResetCountdown,
  hasBrowserGeminiKey,
  loadCachedAiFeedback,
  requestAiFeedbackAnalysis,
  type AiFeedbackState,
} from '../engine/aiFeedback';
import { getDtcGuide } from '../engine/dtcGuides';
import { ZONE_CHART_COLORS } from '../engine/heatingEngine';
import {
  computeSystemInsights,
  loadInsightStabilityCache,
  saveInsightStabilityCache,
  stabilizeSystemInsights,
} from '../engine/systemInsights';
import type { HeatingSystemState } from '../engine/types';
import { GlobalTelemetryChart } from './Charts';
import { AutoScrollText, HoldToConfirmButton } from './controls';
import { getCollapsibleKey, isDesktopExpandedViewport } from './LeftColumn';

interface SmartFeedbackIslandProps {
  state: HeatingSystemState;
  stale?: boolean;
  initialLoading?: boolean;
  deviceKey?: string;
  deviceSynced?: boolean;
  cloudDeviceId?: string | null;
  liveMode?: boolean;
  liveFw?: string | null;
  onOpenAssistant?: () => void;
  onContinueInChat?: (draftPrompt: string) => void;
  className?: string;
}

const emptyAiFeedbackState = (cloudDeviceId: string | null): AiFeedbackState => ({
  configured: Boolean(cloudDeviceId),
  quota: { used: 0, limit: 2, remaining: 2, windowDays: 7, nextResetAt: null },
  report: null,
});

export const SmartFeedbackIsland: React.FC<SmartFeedbackIslandProps> = ({
  state,
  stale = false,
  initialLoading = false,
  deviceKey = 'lan',
  deviceSynced = true,
  cloudDeviceId = null,
  liveMode = false,
  liveFw = null,
  onOpenAssistant,
  onContinueInChat,
  className = '',
}) => {
  const [aiState, setAiState] = useState<AiFeedbackState>(() => (
    loadCachedAiFeedback(deviceKey) ?? emptyAiFeedbackState(cloudDeviceId)
  ));
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const activeDeviceKeyRef = useRef(deviceKey);
  activeDeviceKeyRef.current = deviceKey;

  useEffect(() => {
    let cancelled = false;
    setAiLoading(false);
    setAiError(null);
    const cached = loadCachedAiFeedback(deviceKey);
    setAiState(cached ?? emptyAiFeedbackState(cloudDeviceId));
    if (stale) return;
    fetchAiFeedbackState(cloudDeviceId, deviceKey).then((fresh) => {
      if (!cancelled) setAiState(fresh);
    });
    return () => {
      cancelled = true;
    };
  }, [cloudDeviceId, deviceKey, stale]);

  const rawInsights = React.useMemo(() => computeSystemInsights(state, stale), [state, stale]);
  const [insights, setInsights] = useState(() => {
    if (!deviceSynced) return [];
    const cached = loadInsightStabilityCache(deviceKey);
    return stabilizeSystemInsights(rawInsights, cached, Date.now()).items;
  });
  useEffect(() => {
    if (!deviceSynced) {
      setInsights([]);
      return;
    }
    if (initialLoading) return;
    const cached = loadInsightStabilityCache(deviceKey);
    const { items, nextEntries } = stabilizeSystemInsights(rawInsights, cached, Date.now());
    setInsights(items);
    if (!stale) {
      saveInsightStabilityCache(deviceKey, nextEntries);
    }
  }, [rawInsights, initialLoading, deviceKey, stale, deviceSynced]);
  const actionCount = insights.filter((i) => i.severity === 'action').length;
  const watchCount = insights.filter((i) => i.severity === 'watch').length;
  const tipCount = insights.filter((i) => i.severity === 'tip').length;
  const alertInsightCount = actionCount + watchCount;
  const [insightsOpen, setInsightsOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(getCollapsibleKey('shh-ui-insights-open'));
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return alertInsightCount > 0 || isDesktopExpandedViewport();
  });
  const [showAllInsights, setShowAllInsights] = useState(false);
  const handleToggleInsights = () => {
    const next = !insightsOpen;
    setInsightsOpen(next);
    try {
      localStorage.setItem(getCollapsibleKey('shh-ui-insights-open'), next ? '1' : '0');
    } catch {
      // ignore
    }
  };
  const visibleInsights = showAllInsights ? insights : insights.slice(0, 3);
  const aiQuota = aiState.quota;
  const aiReport = aiState.report;
  const quotaExhausted = aiQuota.remaining <= 0;
  const resetHint = quotaExhausted ? formatResetCountdown(aiQuota.nextResetAt) : '';

  const isAiLanBlocked = !cloudDeviceId && !hasBrowserGeminiKey();
  const handleGenerateAiFeedback = async () => {
    if (aiLoading || stale || quotaExhausted || isAiLanBlocked) return;
    const reqDeviceKey = deviceKey;
    setAiLoading(true);
    setAiError(null);
    const res = await requestAiFeedbackAnalysis({
      cloudDeviceId,
      deviceKey: reqDeviceKey,
      state,
      liveMode,
      liveFw,
      localInsights: insights,
    });
    if (activeDeviceKeyRef.current !== reqDeviceKey) return;
    setAiLoading(false);
    if (res.state) {
      setAiState(res.state);
    }
    if (!res.ok) {
      setAiError(res.error ?? 'Nu s-a putut genera analiza AI.');
    }
  };

  const handleChatAction = () => {
    if (aiReport && onContinueInChat) {
      onContinueInChat(buildChatFollowupPrompt(aiReport));
      return;
    }
    if (onOpenAssistant) {
      onOpenAssistant();
    } else if (onContinueInChat) {
      onContinueInChat('');
    }
  };

  return (
    <section
      id="sh-smart-feedback"
      className={`sh-card sh-wall-pad p-4 ${className}`}
      aria-label="Feedback inteligent"
    >
      <button
        type="button"
        onClick={handleToggleInsights}
        aria-expanded={insightsOpen}
        className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
      >
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
          <Sparkles
            className="h-4 w-4 shrink-0"
            strokeWidth={1.75}
            style={{
              color: stale
                ? 'var(--muted)'
                : actionCount > 0
                  ? 'var(--warn)'
                  : watchCount > 0 || tipCount > 0
                    ? 'var(--tint)'
                    : 'var(--ok)',
            }}
            aria-hidden="true"
          />
          <AutoScrollText className="min-w-0 flex-1">Feedback inteligent</AutoScrollText>
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          {!insightsOpen && (
            <span
              className="font-mono-tabular text-xs font-semibold"
              style={{
                color: stale
                  ? 'var(--muted)'
                  : actionCount > 0
                    ? 'var(--warn)'
                    : watchCount > 0 || tipCount > 0
                      ? 'var(--tint-text)'
                      : 'var(--ok)',
              }}
            >
              {stale
                ? 'Offline'
                : alertInsightCount > 0
                  ? `${alertInsightCount} ${alertInsightCount === 1 ? 'sugestie' : 'sugestii'}`
                  : tipCount > 0
                    ? `${tipCount} ${tipCount === 1 ? 'sfat' : 'sfaturi'}`
                    : 'Optim'}
            </span>
          )}
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${insightsOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </div>
      </button>

      {insightsOpen && (
        <div className="sh-wall-mt mt-3 flex min-w-0 flex-col gap-2">
          {initialLoading ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Se analizează datele live">
              <div className="h-12 animate-pulse rounded-xl" style={{ background: 'var(--elev)' }} />
              <div className="h-10 animate-pulse rounded-xl" style={{ background: 'var(--elev)', opacity: 0.7 }} />
            </div>
          ) : (
            visibleInsights.map((item) => {
              const accent =
                item.severity === 'action'
                  ? 'var(--warn)'
                  : item.severity === 'positive'
                    ? 'var(--ok)'
                    : 'var(--tint)';
              const ItemIcon =
                item.severity === 'action'
                  ? AlertCircle
                  : item.severity === 'positive'
                    ? CheckCircle2
                    : Lightbulb;
              return (
                <article
                  key={item.id}
                  className="min-w-0 rounded-xl border px-3 py-2.5"
                  style={{
                    background: `color-mix(in srgb, ${accent} 6%, var(--elev))`,
                    borderColor: `color-mix(in srgb, ${accent} 24%, var(--border))`,
                  }}
                >
                  <div className="flex items-start gap-2">
                    <ItemIcon
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      strokeWidth={2}
                      style={{ color: accent }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12.5px] leading-snug font-semibold" style={{ color: 'var(--fg)' }}>
                          {item.title}
                        </span>
                        {item.badge && (
                          <span
                            className="font-mono-tabular shrink-0 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-semibold"
                            style={{
                              background: `color-mix(in srgb, ${accent} 14%, transparent)`,
                              color: accent === 'var(--tint)' ? 'var(--tint-text)' : accent,
                            }}
                          >
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11.5px] leading-snug" style={{ color: 'var(--muted)' }}>
                        {item.detail}
                      </p>
                      {item.checks && item.checks.length > 0 && (
                        <ul className="mt-1.5 flex flex-col gap-1 text-[11px] leading-snug" style={{ color: 'var(--fg)' }}>
                          {item.checks.map((chk) => (
                            <li key={chk} className="flex items-start gap-1.5">
                              <span
                                className="mt-[5px] inline-block h-1 w-1 shrink-0 rounded-full"
                                style={{ background: accent }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0">{chk}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
          {!initialLoading && insights.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllInsights((v) => !v)}
              className="sh-spring-tap self-start rounded-lg px-2 py-1 text-[11px] font-semibold"
              style={{ color: 'var(--tint-text)' }}
            >
              {showAllInsights ? 'Arată mai puține' : `Vezi toate (${insights.length})`}
            </button>
          )}
          {!stale && (
            <div
              className="mt-1 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5"
              style={{
                background: 'color-mix(in srgb, var(--tint) 5%, var(--elev))',
                borderColor: 'color-mix(in srgb, var(--tint) 22%, var(--border))',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  <Bot className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint-text)' }} aria-hidden="true" />
                  <AutoScrollText className="min-w-0">Analiză AI săptămânală</AutoScrollText>
                </span>
                <span className="font-mono-tabular shrink-0 text-[10.5px] font-semibold" style={{ color: quotaExhausted ? 'var(--warn)' : 'var(--muted)' }}>
                  {aiQuota.remaining}/{aiQuota.limit} rămase{resetHint ? ` · ${resetHint}` : ''}
                </span>
              </div>

              {aiLoading && (
                <div className="flex flex-col gap-1.5" role="status" aria-label="Se generează analiza AI">
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    Se analizează parametrii, istoricul 24h/5 zile și zonele cu AI…
                  </div>
                  <div className="h-9 animate-pulse rounded-lg" style={{ background: 'var(--surface)' }} />
                  <div className="h-9 animate-pulse rounded-lg" style={{ background: 'var(--surface)', opacity: 0.7 }} />
                </div>
              )}

              {!aiLoading && aiReport && (
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    <span>Actualizat {formatRelativeFeedbackAge(aiReport.createdAt)}</span>
                    {aiReport.model && (
                      <span className="font-mono-tabular rounded px-1.5 py-0.5" style={{ background: 'var(--surface)' }}>
                        {aiReport.model}
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] leading-snug font-medium" style={{ color: 'var(--fg)' }}>
                    {aiReport.summary}
                  </p>
                  {aiReport.items.map((item, idx) => {
                    const accent =
                      item.severity === 'action'
                        ? 'var(--warn)'
                        : item.severity === 'positive'
                          ? 'var(--ok)'
                          : 'var(--tint)';
                    const ItemIcon =
                      item.severity === 'action'
                        ? AlertCircle
                        : item.severity === 'positive'
                          ? CheckCircle2
                          : Lightbulb;
                    return (
                      <article
                        key={`${idx}-${item.title}`}
                        className="min-w-0 rounded-lg border px-2.5 py-2"
                        style={{
                          background: `color-mix(in srgb, ${accent} 6%, var(--surface))`,
                          borderColor: `color-mix(in srgb, ${accent} 24%, var(--border))`,
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <ItemIcon
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            strokeWidth={2}
                            style={{ color: accent }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <AutoScrollText className="min-w-0 text-[12px] leading-snug font-semibold" style={{ color: 'var(--fg)' }}>
                                {item.title}
                              </AutoScrollText>
                              {item.badge && (
                                <span
                                  className="font-mono-tabular shrink-0 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-semibold"
                                  style={{
                                    background: `color-mix(in srgb, ${accent} 14%, transparent)`,
                                    color: accent === 'var(--tint)' ? 'var(--tint-text)' : accent,
                                  }}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
                              {item.detail}
                            </p>
                            {item.checks && item.checks.length > 0 && (
                              <ul className="mt-1 flex flex-col gap-0.5 text-[11px] leading-snug" style={{ color: 'var(--fg)' }}>
                                {item.checks.map((chk) => (
                                  <li key={chk} className="flex items-start gap-1.5">
                                    <span
                                      className="mt-[5px] inline-block h-1 w-1 shrink-0 rounded-full"
                                      style={{ background: accent }}
                                      aria-hidden="true"
                                    />
                                    <span className="min-w-0">{chk}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {isAiLanBlocked && (
                <p className="text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
                  Analiza AI săptămânală este disponibilă în Cloud (cheia AI este protejată pe server, spre deosebire
                  de datele meteo publice).
                </p>
              )}

              {aiError && !isAiLanBlocked && (
                <p className="text-[11px] leading-snug" style={{ color: 'var(--warn)' }} role="alert">
                  {aiError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {isAiLanBlocked ? (
                  <>
                    <button
                      type="button"
                      disabled
                      className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold opacity-50"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--muted)',
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Generează analiză AI</span>
                    </button>
                    <a
                      href="https://heating.mysmarthome.cc"
                      target="_blank"
                      rel="noreferrer"
                      className="sh-spring-tap inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold"
                      style={{
                        background: 'color-mix(in srgb, var(--tint) 16%, var(--surface))',
                        borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                        color: 'var(--tint-text)',
                      }}
                    >
                      <span>Deschide în Cloud</span>
                    </a>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleGenerateAiFeedback}
                      disabled={aiLoading || quotaExhausted}
                      className="sh-spring-tap inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold transition-opacity disabled:opacity-50"
                      style={{
                        background: 'color-mix(in srgb, var(--tint) 16%, var(--surface))',
                        borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                        color: 'var(--tint-text)',
                      }}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${aiLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>
                        {aiLoading
                          ? 'Se analizează…'
                          : aiReport
                            ? 'Actualizează analiza AI'
                            : 'Generează analiză AI'}
                      </span>
                    </button>
                    {(onContinueInChat || onOpenAssistant) && (
                      <button
                        type="button"
                        onClick={handleChatAction}
                        className="sh-spring-tap inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold transition-colors hover:brightness-110"
                        style={{
                          background: 'var(--surface)',
                          borderColor: 'var(--border)',
                          color: 'var(--fg)',
                        }}
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--tint-text)' }} aria-hidden="true" />
                    <span>Continuă în chat</span>
                  </button>
                )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

interface RightColumnProps {
  state: HeatingSystemState;
  /** Board not answering: "no alarms" would be a false all-clear */
  stale?: boolean;
  historyLoading?: boolean;
  onClearEvents: () => void;
}

export const RightColumn: React.FC<RightColumnProps> = ({
  state,
  stale = false,
  historyLoading = false,
  onClearEvents,
}) => {
  const [range, setRange] = useState<'24h' | '5d'>('5d');
  const [chartOpen, setChartOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(getCollapsibleKey('shh-ui-chart-open'));
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return isDesktopExpandedViewport();
  });
  const [systemOpen, setSystemOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(getCollapsibleKey('shh-ui-system-open'));
      if (saved === '1' || saved === '0') return saved === '1';
    } catch {
      // ignore
    }
    return isDesktopExpandedViewport();
  });
  // The phone alert banner jumps here: a collapsed card would show no details
  useEffect(() => {
    const onOpen = () => {
      setSystemOpen(true);
      window.requestAnimationFrame(() =>
        document.getElementById('sh-system-state')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    };
    window.addEventListener('shh-open-system-state', onOpen);
    return () => window.removeEventListener('shh-open-system-state', onOpen);
  }, []);
  const handleToggleChart = () => {
    const next = !chartOpen;
    setChartOpen(next);
    try {
      localStorage.setItem(getCollapsibleKey('shh-ui-chart-open'), next ? '1' : '0');
    } catch {
      // ignore
    }
  };
  const handleToggleSystem = () => {
    const next = !systemOpen;
    setSystemOpen(next);
    try {
      localStorage.setItem(getCollapsibleKey('shh-ui-system-open'), next ? '1' : '0');
    } catch {
      // ignore
    }
  };
  const visibleDtcs = state.dtcs.filter((d) => !(d.code === 'DTC-402' && !d.active));
  const visibleEvents = state.events.filter((ev) => ev.code !== 'DTC-402').slice(0, 8);
  const eventsListRef = useRef<HTMLUListElement>(null);
  const [eventsFadeBottom, setEventsFadeBottom] = useState(false);

  const updateEventsFade = useCallback(() => {
    const el = eventsListRef.current;
    if (!el) {
      setEventsFadeBottom(false);
      return;
    }
    const moreBelow =
      el.scrollHeight > el.clientHeight + 2 &&
      el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setEventsFadeBottom(moreBelow);
  }, []);

  useEffect(() => {
    if (!systemOpen) {
      setEventsFadeBottom(false);
      return;
    }
    updateEventsFade();
    const el = eventsListRef.current;
    let ro: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateEventsFade);
      ro.observe(el);
    }
    window.addEventListener('resize', updateEventsFade);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateEventsFade);
    };
  }, [systemOpen, visibleEvents.length, updateEventsFade]);
  const hasDangerAlert = visibleDtcs.some((d) => d.active && d.severity === 'danger');
  const hasWarnAlert = visibleDtcs.some((d) => d.active && d.severity === 'warn');
  const chartEmpty =
    range === '24h' ? state.zones.every((z) => z.history24h.length === 0) : state.history5d.length === 0;

  return (
    <div className="sh-right-col-inner sh-wall-gap grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-1">
      {/* Global 24h / 5d Telemetry Chart */}
      <section className="sh-card sh-wall-pad p-4" aria-label="Telemetrie globală toate camerele">
        <button
          type="button"
          onClick={handleToggleChart}
          aria-expanded={chartOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <AutoScrollText className="min-w-0 flex-1">Comparație &amp; istoric</AutoScrollText>
          </h2>
          <div className="flex shrink-0 items-center gap-2">
            {!chartOpen && (
              <span className="font-mono-tabular text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                {range === '5d' ? '5 zile' : '24 h'}
                {state.zones.length > 0 ? ` · Z1–Z${state.zones.length}` : ''}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${chartOpen ? 'rotate-180' : ''}`}
              strokeWidth={1.75}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </button>

        {chartOpen && (
          <>
            <div className="sh-wall-mt mt-3 flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Interval afișat
              </span>
              <div
                role="group"
                aria-label="Interval grafic telemetrie"
                className="flex items-center gap-0.5 rounded-[10px] p-0.5"
                style={{ background: 'var(--elev)' }}
              >
                {(['5d', '24h'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={range === r}
                    onClick={() => setRange(r)}
                    className="sh-spring-tap min-h-[28px] rounded-[8px] px-3 py-0.5 text-[11px] font-semibold"
                    style={
                      range === r
                        ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {r === '24h' ? '24 h' : '5 zile'}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-2">
              {chartEmpty ? (
                <div
                  className="sh-chart-global flex items-center justify-center text-xs"
                  style={{ color: 'var(--muted)' }}
                  role="status"
                >
                  {historyLoading ? 'Se încarcă istoricul…' : 'Încă nu există istoric.'}
                </div>
              ) : (
                <GlobalTelemetryChart range={range} zones={state.zones} history5d={state.history5d} />
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              {state.zones.map((z, idx) => (
                <span key={z.id} className="flex items-center gap-1.5" title={z.name}>
                  <i
                    className="inline-block h-1.5 w-3 rounded-xs"
                    style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                  />
                  <span>{z.shortName}</span>
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-1.5 w-3 rounded-xs" style={{ background: 'var(--idle)' }} />
                Afară
              </span>
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-xs" style={{ background: 'var(--heat)' }} />
                Ardere
              </span>
            </div>
          </>
        )}
      </section>

      {/* System State (plain-language alerts for homeowners) */}
      <section id="sh-system-state" className="sh-card sh-wall-pad p-4" aria-label="Stare sistem">
        <button
          type="button"
          onClick={handleToggleSystem}
          aria-expanded={systemOpen}
          className="sh-spring-tap flex w-full items-center justify-between gap-2 text-left"
        >
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {stale ? (
              <WifiOff className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--muted)' }} aria-hidden="true" />
            ) : hasDangerAlert ? (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--danger)' }} aria-hidden="true" />
            ) : hasWarnAlert ? (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--warn)' }} aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--ok)' }} aria-hidden="true" />
            )}
            <span>Stare sistem</span>
          </h2>
          <div className="flex items-center gap-2">
            {!systemOpen && (
              <span
                className="font-mono-tabular text-xs font-semibold"
                style={{
                  color: stale
                    ? 'var(--muted)'
                    : hasDangerAlert
                      ? 'var(--danger)'
                      : hasWarnAlert
                        ? 'var(--warn)'
                        : 'var(--ok)',
                }}
              >
                {stale ? 'Fără date live' : hasDangerAlert ? 'Alertă activă' : hasWarnAlert ? 'Atenționare' : 'OK · Fără alarme'}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${systemOpen ? 'rotate-180' : ''}`}
              strokeWidth={1.75}
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </button>

        {systemOpen && (
          <>
            <ul className="sh-wall-mt mt-3 divide-y" style={{ borderColor: 'var(--border)' }}>
              {stale && (
                <li className="pb-2 text-xs" style={{ color: 'var(--muted)' }}>
                  Alarmele nu pot fi verificate acum. Mai jos este ultima stare primită.
                </li>
              )}
              {visibleDtcs.length === 0 ? (
                <li className="py-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: stale ? 'var(--muted)' : 'var(--ok)' }} aria-hidden="true" />
                      <span className="text-xs font-semibold">
                        {stale ? 'Fără alarme la ultima sincronizare' : 'Fără alarme active'}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                      {stale ? 'Neconfirmat' : 'Activ · Live'}
                    </span>
                  </div>
                  {!stale && (
                    <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                      Toate camerele și senzorii răspund în parametri.
                    </p>
                  )}
                </li>
              ) : (
                visibleDtcs.map((d, idx) => {
                  const guide = getDtcGuide(d, state.zones);
                  const accent =
                    !d.active
                      ? 'var(--muted)'
                      : guide.tone === 'critical'
                        ? 'color-mix(in srgb, var(--danger) 78%, var(--warn))'
                        : 'var(--warn)';
                  return (
                    <li
                      key={`${d.code}-${idx}`}
                      className="border-none py-1.5 first:pt-0 last:pb-0"
                    >
                      <article
                        className="min-w-0 rounded-xl border px-3 py-2.5"
                        style={{
                          background: `color-mix(in srgb, ${accent} ${d.active ? '6%' : '3%'}, var(--elev))`,
                          borderColor: `color-mix(in srgb, ${accent} ${d.active ? '28%' : '14%'}, var(--border))`,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full"
                              style={{ background: accent }}
                              aria-hidden="true"
                            />
                            <span className="text-[12.5px] leading-snug font-semibold" style={{ color: 'var(--fg)' }}>
                              {guide.title}
                            </span>
                            {guide.zoneBadges.map((zb) => (
                              <span
                                key={zb}
                                className="font-mono-tabular shrink-0 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-semibold"
                                style={{
                                  background: `color-mix(in srgb, ${accent} 14%, transparent)`,
                                  color: accent,
                                }}
                              >
                                {zb}
                              </span>
                            ))}
                          </div>
                          <span className="font-mono-tabular shrink-0 whitespace-nowrap text-[10.5px]" style={{ color: 'var(--muted)' }}>
                            {d.active ? 'Activ' : 'Istoric'} · {d.at}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11.5px] leading-snug" style={{ color: 'var(--muted)' }}>
                          {guide.summary}
                        </p>
                        {guide.checks.length > 0 && d.active && (
                          <ul className="mt-1.5 flex flex-col gap-1 text-[11px] leading-snug" style={{ color: 'var(--fg)' }}>
                            {guide.checks.map((chk) => (
                              <li key={chk} className="flex items-start gap-1.5">
                                <span
                                  className="mt-[5px] inline-block h-1 w-1 shrink-0 rounded-full"
                                  style={{ background: accent }}
                                  aria-hidden="true"
                                />
                                <span className="min-w-0">{chk}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {d.freezeFrame && (
                          <AutoScrollText
                            as="p"
                            className="mt-1.5 font-mono-tabular text-[10px]"
                            style={{ color: 'var(--muted)' }}
                            title={d.freezeFrame}
                          >
                            Detalii: {d.freezeFrame}
                          </AutoScrollText>
                        )}
                      </article>
                    </li>
                  );
                })
              )}
            </ul>

            {/* Persistent Event Log (plain language, no internal codes) */}
            <div className="sh-wall-mt sh-wall-pt mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Evenimente recente ({visibleEvents.length})
                </span>
                <HoldToConfirmButton
                  onConfirm={onClearEvents}
                  disabled={stale}
                  label="Curăță jurnalul"
                  icon={<Trash2 className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />}
                  className="inline-flex min-h-[32px] items-center rounded-[10px] px-2.5 py-1 text-[11px] font-semibold hover:opacity-80 disabled:opacity-50"
                  style={{ color: 'var(--muted)', background: 'var(--elev)' }}
                />
              </div>
              <ul
                ref={eventsListRef}
                onScroll={updateEventsFade}
                className={`sh-events-list divide-y overflow-y-auto pr-1 text-[11.5px]${eventsFadeBottom ? ' sh-events-list-fade' : ''}`}
                style={{ borderColor: 'var(--border)' }}
              >
                {visibleEvents.length === 0 ? (
                  <li className="py-1 text-xs" style={{ color: 'var(--muted)' }}>
                    Niciun eveniment recent.
                  </li>
                ) : (
                  visibleEvents.map((ev) => (
                    <li key={ev.id} className="flex items-start justify-between gap-2 py-1.5 first:pt-0 last:pb-0" style={{ borderColor: 'var(--border)' }}>
                      <p className="min-w-0 leading-snug break-words" style={{ color: 'var(--fg)' }}>
                        {ev.message}
                      </p>
                      <span className="font-mono-tabular shrink-0 whitespace-nowrap text-[10.5px]" style={{ color: 'var(--muted)' }}>
                        {ev.time}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

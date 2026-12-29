import React from 'react';

export type OtaModalStepId = 'check' | 'wait' | 'download' | 'reboot' | 'live';
export type OtaModalPhase = 'none' | 'installing' | 'loading_live' | 'done' | 'error';

export interface OtaInstallModalProps {
  open: boolean;
  boardName: string;
  fromVersion: string;
  targetVersion: string;
  phase: OtaModalPhase;
  /** Real backend state when phase === 'installing' | 'error' */
  otaState: 'idle' | 'checking' | 'waiting_boiler_off' | 'downloading' | 'rebooting' | 'error';
  progressPct: number;
  isCloudEst: boolean;
  cloudRebooting: boolean;
  elapsedSec: number;
  totalSec: number;
  sawBoilerWait: boolean;
  boilerOn: boolean;
  quietReason: string;
  errorText: string;
  releaseNotes: string;
  onMinimize: () => void;
  onCloseDone: () => void;
  onRetry: () => void;
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0 || sec > 86400) return '0s';
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function friendlyQuietReason(raw: string, boilerOn: boolean): string {
  const txt = (raw || '').trim();
  if (!txt) {
    return boilerOn
      ? 'Centrala e activă — se respectă timpul minim de funcționare și răcirea (overrun).'
      : 'Se pregătește sistemul și se închid vanele în siguranță.';
  }
  if (/boiler is actively firing|quietgate/i.test(txt)) {
    return 'Centrala e pornită — se așteaptă oprirea în siguranță și răcirea (overrun).';
  }
  if (/overrun/i.test(txt)) {
    return 'Se finalizează răcirea centralei (overrun) înainte de instalare.';
  }
  if (/valve|actuator/i.test(txt)) {
    return 'Se așteaptă închiderea vanelor și stabilizarea circuitelor.';
  }
  if (/frost|anti-inghet/i.test(txt)) {
    return 'Protecția anti-îngheț este activă — instalarea așteaptă stabilizarea.';
  }
  return txt;
}

type StepStatus = 'pending' | 'active' | 'done' | 'error';

interface StepDef {
  id: OtaModalStepId;
  title: string;
  status: StepStatus;
  subtitle: string;
  showProgress?: boolean;
  progressPct?: number;
  accent?: 'tint' | 'warn' | 'ok' | 'danger';
  showTimer?: boolean;
}

function StepIcon({ status, index, accent }: { status: StepStatus; index: number; accent?: StepDef['accent'] }) {
  if (status === 'done') {
    return (
      <div
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
        style={{
          background: 'var(--ok)',
          color: '#FFFFFF',
          boxShadow: '0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent)',
        }}
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
        </svg>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
        style={{
          background: 'var(--danger)',
          color: '#FFFFFF',
          boxShadow: '0 0 0 4px color-mix(in srgb, var(--danger) 22%, transparent)',
        }}
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M8 4.2v4.6M8 11.7h.01" />
        </svg>
      </div>
    );
  }
  if (status === 'active') {
    const color =
      accent === 'warn'
        ? 'var(--warn)'
        : accent === 'ok'
          ? 'var(--ok)'
          : 'var(--tint)';
    return (
      <div
        className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
        style={{
          background: `color-mix(in srgb, ${color} 16%, var(--elev))`,
          boxShadow: `0 0 0 4px color-mix(in srgb, ${color} 18%, transparent)`,
        }}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5 sh-ota-spin"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="12"
            cy="12"
            r="9"
            stroke={`color-mix(in srgb, ${color} 28%, transparent)`}
            strokeWidth="2.8"
          />
          <path
            d="M21 12a9 9 0 0 0-9-9"
            stroke={color}
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }
  return (
    <div
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
      style={{
        background: 'color-mix(in srgb, var(--muted) 12%, var(--surface))',
        color: 'var(--muted)',
        border: '1px solid var(--border)',
      }}
    >
      {index + 1}
    </div>
  );
}

export const OtaInstallModal: React.FC<OtaInstallModalProps> = ({
  open,
  boardName,
  fromVersion,
  targetVersion,
  phase,
  otaState,
  progressPct,
  isCloudEst,
  cloudRebooting,
  elapsedSec,
  totalSec,
  sawBoilerWait,
  boilerOn,
  quietReason,
  errorText,
  releaseNotes,
  onMinimize,
  onCloseDone,
  onRetry,
}) => {
  if (!open || phase === 'none') return null;

  // Determine the active step index (0..4)
  let activeIdx = 0;
  if (phase === 'done') {
    activeIdx = 5;
  } else if (phase === 'loading_live') {
    activeIdx = 4;
  } else if (otaState === 'rebooting' || cloudRebooting) {
    activeIdx = 3;
  } else if (otaState === 'downloading') {
    activeIdx = 2;
  } else if (otaState === 'waiting_boiler_off') {
    activeIdx = 1;
  } else if (otaState === 'checking') {
    activeIdx = 0;
  } else if (phase === 'error') {
    // Infer the most likely step where failure occurred
    if (progressPct > 0) activeIdx = 2;
    else if (sawBoilerWait) activeIdx = 1;
    else activeIdx = 2;
  }

  const getStatus = (idx: number): StepStatus => {
    if (phase === 'done') return 'done';
    if (phase === 'error') {
      if (idx < activeIdx) return 'done';
      if (idx === activeIdx) return 'error';
      return 'pending';
    }
    if (idx < activeIdx) return 'done';
    if (idx === activeIdx) return 'active';
    return 'pending';
  };

  const waitActiveDetail = friendlyQuietReason(quietReason, boilerOn);

  const steps: StepDef[] = [
    {
      id: 'check',
      title: 'Verificare date server',
      status: getStatus(0),
      subtitle:
        getStatus(0) === 'done'
          ? `Pachetul v${targetVersion} a fost confirmat și validat.`
          : getStatus(0) === 'active'
            ? 'Se verifică manifestul și semnătura pachetului pe server…'
            : getStatus(0) === 'error'
              ? errorText || 'Verificarea pe server a eșuat.'
              : 'Confirmă versiunea și integritatea fișierului.',
      accent: 'tint',
      showTimer: getStatus(0) === 'active',
    },
    {
      id: 'wait',
      title: 'Pregătire sistem și oprire centrală',
      status: getStatus(1),
      subtitle:
        getStatus(1) === 'done'
          ? sawBoilerWait
            ? 'Centrala a fost oprită în siguranță.'
            : 'Centrala era deja oprită — gata pentru instalare.'
          : getStatus(1) === 'active'
            ? waitActiveDetail
            : getStatus(1) === 'error'
              ? errorText || 'Sistemul nu a putut intra în modul de actualizare.'
              : 'Oprește în siguranță arzătorul și respectă răcirea (overrun).',
      accent: 'warn',
      showTimer: getStatus(1) === 'active',
    },
    {
      id: 'download',
      title: 'Descărcare și scriere pachet',
      status: getStatus(2),
      subtitle:
        getStatus(2) === 'done'
          ? 'Fișierul a fost descărcat și scris în memoria flash.'
          : getStatus(2) === 'active'
            ? isCloudEst
              ? `Se descarcă și se scrie v${targetVersion} în flash (~${Math.max(4, progressPct)}%)…`
              : `Se descarcă și se scrie v${targetVersion} (${progressPct}%)…`
            : getStatus(2) === 'error'
              ? errorText || 'Descărcarea sau scrierea în flash a eșuat.'
              : 'Descarcă firmware-ul și îl scrie în siguranță în placă.',
      showProgress: getStatus(2) === 'active',
      progressPct: Math.max(6, progressPct),
      accent: 'tint',
      showTimer: getStatus(2) === 'active',
    },
    {
      id: 'reboot',
      title: 'Instalare finalizată și restart',
      status: getStatus(3),
      subtitle:
        getStatus(3) === 'done'
          ? 'Placa a repornit cu noua versiune.'
          : getStatus(3) === 'active'
            ? `Se validează imaginea v${targetVersion} și placa repornește (~10–15s)…`
            : 'Validează instalarea și repornește controller-ul.',
      accent: 'ok',
      showTimer: getStatus(3) === 'active',
    },
    {
      id: 'live',
      title: 'Încărcare date placă live',
      status: getStatus(4),
      subtitle:
        getStatus(4) === 'done'
          ? 'Toate datele live au fost sincronizate cu serverul.'
          : getStatus(4) === 'active'
            ? 'Se reconectează la server și se încarcă datele live ale plăcii…'
            : 'Preia temperaturile, zonele și starea live după restart.',
      accent: 'ok',
    },
  ];

  const isDone = phase === 'done';
  const isError = phase === 'error';
  const isLoadingLive = phase === 'loading_live';
  const canDismissBackdrop = isDone || isError;

  const headerAccent = isError
    ? 'var(--danger)'
    : isDone || isLoadingLive
      ? 'var(--ok)'
      : otaState === 'waiting_boiler_off'
        ? 'var(--warn)'
        : 'var(--tint)';

  const headerTitle = isDone
    ? 'Actualizare finalizată!'
    : isError
      ? 'Actualizarea a eșuat'
      : isLoadingLive
        ? 'Se încarcă datele live…'
        : 'Actualizare în curs';

  const headerSub = isDone
    ? `${boardName} rulează acum versiunea v${targetVersion}${totalSec > 0 ? ` · ${fmtDuration(totalSec)}` : ''}`
    : isError
      ? `Instalarea pe ${boardName} a fost oprită. Versiunea anterioară rămâne activă.`
      : isLoadingLive
        ? `${boardName} s-a repornit cu v${targetVersion}. Sincronizăm panoul…`
        : `${boardName} · Nu întrerupe alimentarea electrică`;

  const verBadge =
    fromVersion && targetVersion && fromVersion !== targetVersion
      ? `v${fromVersion} → v${targetVersion}`
      : `v${targetVersion || fromVersion}`;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Actualizare sistem"
      style={{
        background: 'rgba(6, 9, 14, 0.62)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
      onClick={(e) => {
        if (canDismissBackdrop && e.target === e.currentTarget) onCloseDone();
      }}
    >
      <div
        className="sh-modal-in relative flex max-h-[88dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-3xl border shadow-2xl"
        style={{
          background: 'var(--elev)',
          borderColor: `color-mix(in srgb, ${headerAccent} 34%, var(--border))`,
          boxShadow: `0 24px 70px rgba(0,0,0,0.48), 0 0 0 1px color-mix(in srgb, ${headerAccent} 12%, transparent)`,
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Top subtle accent glow */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-28"
          style={{
            background: `radial-gradient(ellipse at 50% -20%, color-mix(in srgb, ${headerAccent} 22%, transparent), transparent 72%)`,
          }}
        />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border"
              style={{
                background: `color-mix(in srgb, ${headerAccent} 14%, var(--surface))`,
                borderColor: `color-mix(in srgb, ${headerAccent} 35%, var(--border))`,
                color: headerAccent,
              }}
            >
              {isDone ? (
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 13l4 4L19 7" />
                </svg>
              ) : isError ? (
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8v4M12 16h.01" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-6 w-6 sh-ota-spin" fill="none">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.6" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
                </svg>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-bold tracking-tight" style={{ color: 'var(--fg)' }}>
                  {headerTitle}
                </h2>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug" style={{ color: 'var(--muted)' }}>
                {headerSub}
              </p>
            </div>
          </div>

          {!isDone && !isError && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimizează în fundal"
              aria-label="Minimizează fereastra de actualizare"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm transition hover:opacity-100"
              style={{
                borderColor: 'var(--border)',
                background: 'var(--surface)',
                color: 'var(--muted)',
              }}
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M3.5 10.5h9" />
              </svg>
            </button>
          )}
        </div>

        {/* Version pill */}
        <div className="relative px-5 pb-3">
          <div
            className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-semibold"
            style={{
              background: 'var(--surface)',
              borderColor: 'var(--border)',
              color: 'var(--fg)',
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: headerAccent }}
            />
            <span className="font-mono-tabular">{verBadge}</span>
          </div>
        </div>

        {/* Vertical Stepper */}
        <div className="relative px-5 pb-4">
          <div className="flex flex-col">
            {steps.map((step, idx) => {
              const isLast = idx === steps.length - 1;
              const lineDone = step.status === 'done';
              const isActive = step.status === 'active';
              const isStepError = step.status === 'error';
              const stepAccentColor =
                step.accent === 'warn'
                  ? 'var(--warn)'
                  : step.accent === 'ok'
                    ? 'var(--ok)'
                    : 'var(--tint)';

              return (
                <div key={step.id} className="relative flex gap-3 pb-2 last:pb-0">
                  {/* Connector line */}
                  {!isLast && (
                    <div
                      className="pointer-events-none absolute top-7 bottom-0 left-[13px] w-[2px] rounded-full transition-colors duration-500"
                      style={{
                        background: lineDone
                          ? 'color-mix(in srgb, var(--ok) 65%, transparent)'
                          : 'var(--border)',
                      }}
                    />
                  )}

                  {/* Step icon */}
                  <div className="relative z-10 pt-2">
                    <StepIcon status={step.status} index={idx} accent={step.accent} />
                  </div>

                  {/* Step body */}
                  <div
                    className={`min-w-0 flex-1 rounded-2xl border px-3.5 py-2.5 transition-all duration-300 ${
                      isActive ? 'sh-ota-step-active' : ''
                    }`}
                    style={{
                      background: isActive
                        ? `color-mix(in srgb, ${stepAccentColor} 10%, var(--surface))`
                        : isStepError
                          ? 'color-mix(in srgb, var(--danger) 10%, var(--surface))'
                          : 'transparent',
                      borderColor: isActive
                        ? `color-mix(in srgb, ${stepAccentColor} 45%, var(--border))`
                        : isStepError
                          ? 'color-mix(in srgb, var(--danger) 48%, var(--border))'
                          : 'transparent',
                      opacity: step.status === 'pending' ? 0.5 : 1,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[13px] font-semibold leading-tight"
                        style={{
                          color: isStepError
                            ? 'var(--danger)'
                            : step.status === 'done'
                              ? 'var(--fg)'
                              : isActive
                                ? 'var(--fg)'
                                : 'var(--muted)',
                        }}
                      >
                        {step.title}
                      </span>
                      {step.showTimer && elapsedSec > 0 && (
                        <span
                          className="font-mono-tabular shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: `color-mix(in srgb, ${stepAccentColor} 14%, transparent)`,
                            color: stepAccentColor === 'var(--tint)' ? 'var(--tint-text)' : stepAccentColor,
                          }}
                        >
                          {fmtDuration(elapsedSec)}
                        </span>
                      )}
                    </div>

                    <p
                      className="mt-0.5 text-[11.5px] leading-snug"
                      style={{
                        color: isStepError ? 'color-mix(in srgb, var(--danger) 85%, var(--fg))' : 'var(--muted)',
                      }}
                    >
                      {step.subtitle}
                    </p>

                    {step.showProgress && (
                      <div className="mt-2">
                        <div
                          className="h-2 w-full overflow-hidden rounded-full"
                          style={{ background: 'color-mix(in srgb, var(--tint) 16%, var(--bg))' }}
                        >
                          <div
                            className="relative h-full overflow-hidden rounded-full transition-all duration-500"
                            style={{
                              width: `${step.progressPct ?? 8}%`,
                              background: 'var(--tint)',
                            }}
                          >
                            <div className="sh-sync-bar h-full w-full opacity-75" />
                          </div>
                        </div>
                      </div>
                    )}

                    {step.id === 'live' && step.status === 'active' && (
                      <div className="mt-2">
                        <div
                          className="h-1.5 w-full overflow-hidden rounded-full"
                          style={{ background: 'color-mix(in srgb, var(--ok) 16%, var(--bg))' }}
                        >
                          <div
                            className="sh-sync-bar h-full w-full"
                            style={{ background: 'color-mix(in srgb, var(--ok) 55%, transparent)' }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Release notes summary on done */}
        {isDone && releaseNotes && (
          <div className="px-5 pb-3">
            <div
              className="rounded-2xl border px-3.5 py-2.5 text-[11.5px] leading-relaxed"
              style={{
                background: 'var(--surface)',
                borderColor: 'var(--border)',
                color: 'var(--muted)',
              }}
            >
              <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--fg)' }}>
                Ce s-a actualizat
              </div>
              {releaseNotes}
            </div>
          </div>
        )}

        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between gap-2 border-t px-5 py-3.5"
          style={{
            borderColor: 'var(--border)',
            background: 'color-mix(in srgb, var(--surface) 75%, transparent)',
          }}
        >
          {isDone ? (
            <>
              <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Sistemul este activ și protejat.
              </span>
              <button
                type="button"
                onClick={onCloseDone}
                className="rounded-xl px-4 py-2 text-[12.5px] font-bold transition active:scale-[0.98]"
                style={{ background: 'var(--ok)', color: '#FFFFFF' }}
              >
                Gata
              </button>
            </>
          ) : isError ? (
            <>
              <button
                type="button"
                onClick={onCloseDone}
                className="rounded-xl border px-3.5 py-2 text-[12px] font-semibold"
                style={{ borderColor: 'var(--border)', color: 'var(--muted)', background: 'var(--elev)' }}
              >
                Închide
              </button>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-xl px-4 py-2 text-[12.5px] font-bold transition active:scale-[0.98]"
                style={{ background: 'var(--danger)', color: '#FFFFFF' }}
              >
                Reîncearcă
              </button>
            </>
          ) : (
            <div className="flex w-full items-center justify-between gap-3">
              <span className="text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
                Poți minimiza — instalarea continuă în siguranță pe placă.
              </span>
              <button
                type="button"
                onClick={onMinimize}
                className="shrink-0 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold"
                style={{
                  borderColor: 'var(--border)',
                  background: 'var(--elev)',
                  color: 'var(--fg)',
                }}
              >
                Ascunde
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

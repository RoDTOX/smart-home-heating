import React from 'react';
import { Download, RefreshCw } from 'lucide-react';
import {
  friendlyOtaError,
  resolveOtaDisplay,
  type OtaPullStatus,
} from '../../engine/esp32Api';
import { AutoScrollText } from '../controls';

interface AdminOtaCardProps {
  otaStatus?: OtaPullStatus | null;
  otaCheckBusy?: boolean;
  otaInstallingPending?: boolean;
  fallbackFwVersion?: string;
  fallbackUiVersion?: string;
  liveMode: boolean;
  disabled?: boolean;
  isCloudMode: boolean;
  techMode: boolean;
  onOtaCheck?: () => void;
  onOtaPull?: () => void;
  onOtaToggleEnabled?: (enabled: boolean) => void;
  onOtaToggleAutoInstall?: (enabled: boolean) => void;
}

export const AdminOtaCard: React.FC<AdminOtaCardProps> = ({
  otaStatus,
  otaCheckBusy = false,
  otaInstallingPending = false,
  fallbackFwVersion,
  fallbackUiVersion,
  liveMode,
  disabled = false,
  isCloudMode,
  techMode,
  onOtaCheck,
  onOtaPull,
  onOtaToggleEnabled,
  onOtaToggleAutoInstall,
}) => {
  const otaDisp = resolveOtaDisplay(otaStatus ?? null);
  const isChecking = Boolean(otaCheckBusy || otaStatus?.state === 'checking');
  const otaTargetVer = otaDisp.targetVersion || otaStatus?.latestVersion || '';
  const isCloudIndeterminate =
    isCloudMode && otaStatus?.state === 'downloading' && otaStatus.progressPct === 0;
  const pullLabel = otaInstallingPending
    ? 'Pregătesc instalarea…'
    : isChecking
      ? 'Se verifică…'
      : otaStatus?.state === 'waiting_boiler_off'
        ? 'Se oprește centrala…'
        : otaStatus?.state === 'downloading'
          ? isCloudIndeterminate
            ? 'Se instalează…'
            : `Se descarcă ${otaStatus.progressPct}%…`
          : otaStatus?.state === 'rebooting'
            ? 'Repornește…'
            : otaStatus?.state === 'error'
              ? 'Reverifică & Instalează'
              : `Instalează v${otaTargetVer}`;

  return (
    <section className="sh-card p-4" aria-label={techMode ? 'Update-uri OTA (Pull-OTA)' : 'Actualizare software'}>
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold whitespace-nowrap">
            {techMode ? 'Update-uri Firmware (Pull-OTA)' : 'Actualizare Software'}
          </h2>
          {otaStatus && !otaStatus.checkEnabled ? (
            <span
              className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap"
              style={{ background: 'var(--elev)', borderColor: 'var(--ok)', color: 'var(--ok)' }}
            >
              100% Local
            </span>
          ) : otaStatus?.state === 'error' ? (
            <span
              className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap"
              style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
            >
              Eroare actualizare
            </span>
          ) : otaDisp.hasUpdate ? (
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap"
              style={{
                background: otaDisp.critical ? 'var(--warn)' : 'var(--tint)',
                color: otaDisp.critical ? '#0b1018' : 'var(--tint-fg)',
              }}
            >
              {otaDisp.critical ? `Critic · v${otaTargetVer}` : `Disponibil v${otaTargetVer}`}
            </span>
          ) : otaStatus ? (
            <span
              className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap"
              style={{ background: 'var(--elev)', borderColor: 'var(--ok)', color: 'var(--ok)' }}
            >
              La zi
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onOtaCheck && (
            <button
              type="button"
              disabled={disabled || !liveMode || isChecking || otaStatus?.state === 'downloading' || otaStatus?.state === 'waiting_boiler_off'}
              onClick={onOtaCheck}
              className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap disabled:opacity-50"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isChecking ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isChecking ? 'Verific…' : 'Verifică acum'}</span>
            </button>
          )}
          {(otaDisp.hasUpdate || otaStatus?.uiOnlyUpdate || otaStatus?.state === 'error' || otaInstallingPending || otaStatus?.state === 'downloading' || otaStatus?.state === 'waiting_boiler_off' || otaStatus?.state === 'rebooting') && onOtaPull && (
            <button
              type="button"
              disabled={
                disabled ||
                !liveMode ||
                otaInstallingPending ||
                otaStatus?.state === 'checking' ||
                otaStatus?.state === 'downloading' ||
                otaStatus?.state === 'rebooting' ||
                otaStatus?.state === 'waiting_boiler_off'
              }
              onClick={onOtaPull}
              className="sh-spring-tap inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-bold whitespace-nowrap disabled:opacity-45"
              style={{
                background: otaStatus?.state === 'error' ? 'var(--danger)' : 'var(--tint)',
                color: otaStatus?.state === 'error' ? '#fff' : 'var(--tint-fg)',
              }}
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <AutoScrollText>{pullLabel}</AutoScrollText>
            </button>
          )}
        </div>
      </div>

      {otaStatus ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
          <span className="font-mono-tabular whitespace-nowrap" style={{ color: 'var(--fg)' }}>
            fw-{otaStatus.currentVersion}
          </span>
          {otaStatus.uiVersion && otaStatus.uiVersion !== 'unknown' && (
            <span className="font-mono-tabular whitespace-nowrap">
              · ui-{otaStatus.uiVersion}
            </span>
          )}
          {otaStatus.uiOnlyUpdate && (
            <span className="whitespace-nowrap font-semibold" style={{ color: 'var(--accent)' }}>
              · UI nou{otaStatus.latestUiVersion ? ` (ui-${otaStatus.latestUiVersion})` : ''}
            </span>
          )}
          {techMode && otaTargetVer && (
            <span className="whitespace-nowrap">· Hub fw-{otaTargetVer}</span>
          )}
          {otaStatus.hasChecked && (
            <span className="whitespace-nowrap">
              ·{' '}
              {otaStatus.lastCheckSecAgo < 5
                ? 'verificat chiar acum'
                : otaStatus.lastCheckSecAgo < 60
                  ? `verificat acum ${otaStatus.lastCheckSecAgo}s`
                  : `verificat acum ${Math.round(otaStatus.lastCheckSecAgo / 60)}m`}
            </span>
          )}
        </p>
      ) : (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
          {fallbackFwVersion && (
            <span className="font-mono-tabular whitespace-nowrap" style={{ color: 'var(--fg)' }}>
              fw-{fallbackFwVersion}
            </span>
          )}
          {fallbackUiVersion && fallbackUiVersion !== 'unknown' && (
            <span className="font-mono-tabular whitespace-nowrap">
              {fallbackFwVersion ? '· ' : ''}ui-{fallbackUiVersion}
            </span>
          )}
          <span>
            {fallbackFwVersion || (fallbackUiVersion && fallbackUiVersion !== 'unknown') ? '· ' : ''}
            {isChecking ? 'Se verifică ultima versiune…' : 'Se încarcă starea actualizărilor…'}
          </span>
        </p>
      )}

      {otaStatus && onOtaToggleEnabled && (
        <div
          className="mt-3 flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold">Verificare automată (la 10 min)</div>
            <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
              {techMode
                ? 'Semnat ECDSA · release-urile apar în 5–10 min'
                : 'Actualizările noi apar în 5–10 min pentru instalare manuală'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={otaStatus.checkEnabled}
            aria-label="Verificare automată la 10 min"
            disabled={disabled || !liveMode}
            onClick={() => onOtaToggleEnabled(!otaStatus.checkEnabled)}
            className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
            style={{
              background: otaStatus.checkEnabled ? 'var(--ok)' : 'var(--surface)',
              border: `1px solid ${otaStatus.checkEnabled ? 'var(--ok)' : 'var(--border)'}`,
            }}
          >
            <span
              className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                otaStatus.checkEnabled ? 'translate-x-[21px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      )}

      {otaStatus && onOtaToggleAutoInstall && (
        <div
          className="mt-2 flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold">Instalare automată (FW &amp; UI)</div>
            <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
              Noaptea (00:00–06:00) când centrala e în pauză · critic în max. 1h
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={otaStatus.autoInstall !== false}
            aria-label="Instalare automată FW și UI"
            disabled={disabled || !liveMode || !otaStatus.checkEnabled}
            onClick={() => onOtaToggleAutoInstall(otaStatus.autoInstall === false)}
            className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
            style={{
              background:
                otaStatus.checkEnabled && otaStatus.autoInstall !== false
                  ? 'var(--ok)'
                  : 'var(--surface)',
              border: `1px solid ${
                otaStatus.checkEnabled && otaStatus.autoInstall !== false
                  ? 'var(--ok)'
                  : 'var(--border)'
              }`,
            }}
          >
            <span
              className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                otaStatus.checkEnabled && otaStatus.autoInstall !== false
                  ? 'translate-x-[21px]'
                  : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      )}

      {otaStatus && (otaStatus.state === 'waiting_boiler_off' || (!otaStatus.canStartOta && otaStatus.quietReason) || otaStatus.lastError) && (
        <div className="mt-2.5 flex flex-col gap-1 text-[11px]">
          {otaStatus.state === 'waiting_boiler_off' ? (
            <span style={{ color: 'var(--warn)' }}>
              {techMode
                ? 'Se oprește centrala în siguranță (respectă timpul minim de funcționare), apoi pornește flash-ul automat.'
                : 'Se oprește centrala în siguranță (respectă timpul minim de funcționare), apoi pornește instalarea automată.'}
            </span>
          ) : !otaStatus.canStartOta && otaStatus.quietReason ? (
            <span style={{ color: 'var(--warn)' }}>
              {techMode
                ? 'Centrala activă — la apăsare se oprește în siguranță înainte de flash.'
                : 'Centrala activă — la apăsare se oprește în siguranță înainte de instalare.'}
            </span>
          ) : null}
          {otaStatus.lastError && (
            <span style={{ color: 'var(--danger)' }}>
              {friendlyOtaError(otaStatus.lastError)}
              {techMode && (
                <span className="ml-1 opacity-75" style={{ color: 'var(--muted)' }}>
                  ({otaStatus.lastError})
                </span>
              )}
            </span>
          )}
        </div>
      )}

      {otaStatus?.state === 'downloading' && (
        <div className="mt-2.5">
          <div className="mb-1 flex justify-between text-[11px] font-semibold">
            <span>
              {isCloudIndeterminate
                ? 'Se descarcă și se scrie pe placă (~30–45s)…'
                : techMode
                  ? 'Descărcare & scriere flash OTA…'
                  : 'Descărcare & instalare actualizare…'}
            </span>
            {!isCloudIndeterminate && <span>{otaStatus.progressPct}%</span>}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--elev)' }}>
            {isCloudIndeterminate ? (
              <div className="sh-sync-bar h-full w-full" />
            ) : (
              <div
                className="h-full transition-all"
                style={{ width: `${otaStatus.progressPct}%`, background: 'var(--tint)' }}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
};

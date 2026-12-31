import React from 'react';
import { Download, FileJson, FileText, Power, RefreshCw } from 'lucide-react';
import {
  formatHardwareLogEntry,
  type HardwareLogEntry,
  type OtaPullStatus,
} from '../../engine/esp32Api';
import type { CloudAuditEvent } from '../../engine/cloudApi';
import type { HeatingSystemState } from '../../engine/types';
import { SystemResourcesCard } from '../SystemResourcesCard';

interface AdminAuditTabProps {
  state: HeatingSystemState;
  techMode: boolean;
  liveMode: boolean;
  isCloudMode: boolean;
  otaStatus?: OtaPullStatus | null;
  auditSource: 'server' | 'hardware';
  setAuditSource: (s: 'server' | 'hardware') => void;
  auditCat: string;
  setAuditCat: (c: string) => void;
  auditBusy: boolean;
  auditErr: string | null;
  hwFallbackMsg: string | null;
  hwStoredCount: number;
  serverAuditRows: CloudAuditEvent[];
  hwLogRows: HardwareLogEntry[];
  loadAuditData: () => Promise<void>;
  handleExportAudit: (fmt: 'csv' | 'json') => void;
  rebootConfirm: boolean;
  setRebootConfirm: (v: boolean) => void;
  rebootBusy: boolean;
  setRebootBusy: (v: boolean) => void;
  onRebootBoard?: () => Promise<void> | void;
}

export const AdminAuditTab: React.FC<AdminAuditTabProps> = ({
  state,
  techMode,
  liveMode,
  isCloudMode,
  otaStatus,
  auditSource,
  setAuditSource,
  auditCat,
  setAuditCat,
  auditBusy,
  auditErr,
  hwFallbackMsg,
  hwStoredCount,
  serverAuditRows,
  hwLogRows,
  loadAuditData,
  handleExportAudit,
  rebootConfirm,
  setRebootConfirm,
  rebootBusy,
  setRebootBusy,
  onRebootBoard,
}) => (
  <div className="space-y-4">
    {techMode && (
      <SystemResourcesCard
        liveMode={liveMode}
        isCloudMode={isCloudMode}
        cloudSummary={{
          freeHeapBytes: state.freeHeapBytes,
          loopStackFree: state.loopStackFree,
          controlStackFree: state.controlStackFree,
          longestTickDelayMs: state.longestTickDelayMs,
          longestLoopPauseMs: state.longestLoopPauseMs,
          fwVersion: otaStatus?.currentVersion || state.firmwareVersion,
          uiVersion: otaStatus?.uiVersion || state.uiVersion,
          fwSize: otaStatus?.fwSize,
          uiSize: otaStatus?.uiSize,
        }}
      />
    )}

    <section className="sh-card p-4 sm:p-5" aria-label="Jurnal evenimente și audit">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Jurnal &amp; Audit</span>
          </h2>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
            {auditSource === 'server'
              ? 'Istoric comenzi, actualizări software și securitate (reținut 365 zile).'
              : `Jurnal persistent controler (${hwStoredCount > 0 ? `${hwStoredCount} intrări stocate` : 'ESP32 LittleFS'}).`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={auditBusy}
            onClick={() => void loadAuditData()}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <RefreshCw className={`h-3 w-3 ${auditBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Actualizează</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportAudit('csv')}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportAudit('json')}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <FileJson className="h-3 w-3" aria-hidden="true" />
            <span>JSON</span>
          </button>
          {techMode && onRebootBoard && (
            !rebootConfirm ? (
              <button
                type="button"
                disabled={rebootBusy}
                onClick={() => setRebootConfirm(true)}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--warn)', color: 'var(--warn)' }}
              >
                <Power className="h-3 w-3" aria-hidden="true" />
                <span>Restart placă</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={rebootBusy}
                  onClick={() => {
                    setRebootBusy(true);
                    void Promise.resolve(onRebootBoard()).finally(() => {
                      setRebootBusy(false);
                      setRebootConfirm(false);
                    });
                  }}
                  className="min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold"
                  style={{ background: 'var(--danger)', color: '#fff' }}
                >
                  Sigur?
                </button>
                <button
                  type="button"
                  onClick={() => setRebootConfirm(false)}
                  className="min-h-[30px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  Nu
                </button>
              </div>
            )
          )}
        </div>
      </div>

      {isCloudMode && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-1 rounded-lg border p-0.5 text-[11px]"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            {(
              [
                { id: 'server', label: 'Audit Server (Comenzi & SW)' },
                { id: 'hardware', label: 'Jurnal Hardware (ESP32)' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setAuditSource(s.id);
                  setAuditCat('all');
                }}
                className="rounded-md px-2.5 py-1 font-semibold transition-colors"
                style={
                  auditSource === s.id
                    ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {(auditSource === 'server'
          ? [
              { id: 'all', label: 'Toate' },
              { id: 'command', label: 'Comenzi' },
              { id: 'ota', label: 'OTA / SW' },
              { id: 'firmware', label: 'Firmware' },
              { id: 'device', label: 'Dispozitiv' },
              { id: 'security', label: 'Securitate' },
            ]
          : [
              { id: 'all', label: 'Toate' },
              { id: 'boiler', label: 'Centrală & Relee' },
              { id: 'safety', label: 'Siguranță' },
              { id: 'system', label: 'Sistem' },
            ]
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setAuditCat(c.id)}
            className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors"
            style={
              auditCat === c.id
                ? { background: 'var(--tint)', borderColor: 'var(--tint)', color: 'var(--tint-fg)' }
                : { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted)' }
            }
          >
            {c.label}
          </button>
        ))}
      </div>

      {auditErr && (
        <p className="mt-3 rounded-lg border p-2.5 text-xs" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          {auditErr}
        </p>
      )}
      {hwFallbackMsg && (
        <p className="mt-3 rounded-lg border p-2.5 text-[11px]" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
          {hwFallbackMsg}
        </p>
      )}

      <div className="mt-3 max-h-[420px] overflow-y-auto rounded-xl border" style={{ borderColor: 'var(--border)' }}>
        {auditSource === 'server' ? (
          serverAuditRows.length === 0 ? (
            <div className="p-4 text-center text-xs" style={{ color: 'var(--muted)' }}>
              {auditBusy ? 'Se încarcă…' : 'Nicio înregistrare de audit pentru acest filtru.'}
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {serverAuditRows.map((ev) => {
                const ts = (ev.createdAtIso || '').replace('T', ' ').replace('Z', '');
                const origin =
                  ev.actorRole === 'device' || ev.category === 'firmware'
                    ? { label: 'ESP32', color: 'var(--muted)', border: 'var(--border)' }
                    : ev.actorRole === 'admin'
                      ? { label: 'Admin Hub', color: 'var(--warn)', border: 'var(--warn)' }
                      : ev.actorEmail || ['owner', 'installer', 'member'].includes(ev.actorRole)
                        ? { label: 'Cloud UI', color: 'var(--tint)', border: 'var(--tint)' }
                        : { label: 'Server', color: 'var(--muted)', border: 'var(--border)' };
                const outcomeColor =
                  ev.outcome === 'ok' || ev.outcome === 'superseded'
                    ? 'var(--ok)'
                    : ev.outcome === 'denied' || ev.outcome === 'error' || ev.outcome === 'timeout'
                      ? 'var(--danger)'
                      : 'var(--muted)';
                return (
                  <div key={ev.id} className="grid grid-cols-1 gap-1 px-3 py-2 text-xs sm:grid-cols-[135px_90px_1fr_auto] sm:items-start sm:gap-2">
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                      {ts}
                    </span>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: 'var(--heat)' }}>
                      {ev.category}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold break-words">
                        <span>
                          {ev.action}
                          {ev.target ? <span className="font-normal" style={{ color: 'var(--muted)' }}> · {ev.target}</span> : null}
                        </span>
                        <span
                          className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] leading-none font-bold"
                          style={{ color: origin.color, borderColor: origin.border, background: 'var(--elev)' }}
                        >
                          {origin.label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10.5px] break-words" style={{ color: 'var(--muted)' }}>
                        {[ev.actorEmail || ev.actorRole, ev.actorIp, ev.detail].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-[10.5px] font-bold uppercase" style={{ color: outcomeColor }}>
                      {ev.outcome}
                    </span>
                  </div>
                );
              })}
            </div>
          )
        ) : (() => {
          const items = hwLogRows
            .map((e, i) => ({ key: i, ...formatHardwareLogEntry(e, state.zones) }))
            .filter((it) => auditCat === 'all' || it.category === auditCat);
          if (items.length > 0) {
            return (
              <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {items.map((it) => (
                  <div key={it.key} className="grid grid-cols-1 gap-1 px-3 py-2 text-xs sm:grid-cols-[145px_75px_1fr] sm:items-start sm:gap-2">
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                      {it.timeLabel}
                    </span>
                    <span
                      className="text-[10.5px] font-bold uppercase tracking-wide"
                      style={{ color: it.category === 'safety' ? 'var(--warn)' : it.category === 'boiler' ? 'var(--heat)' : 'var(--muted)' }}
                    >
                      {it.category === 'safety' ? 'siguranță' : it.category === 'boiler' ? 'centrală' : 'sistem'}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold break-words">
                        <span>{it.summary}</span>
                        {it.source === 'cloud' && (
                          <span
                            className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] leading-none font-bold"
                            style={{ color: 'var(--tint)', borderColor: 'var(--tint)', background: 'var(--elev)' }}
                          >
                            Cloud
                          </span>
                        )}
                        {it.source === 'local' && (
                          <span
                            className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] leading-none font-bold"
                            style={{ color: 'var(--ok)', borderColor: 'var(--ok)', background: 'var(--elev)' }}
                          >
                            Local (LAN)
                          </span>
                        )}
                        {it.source === 'console' && (
                          <span
                            className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] leading-none font-bold"
                            style={{ color: 'var(--muted)', borderColor: 'var(--border)', background: 'var(--elev)' }}
                          >
                            Consolă
                          </span>
                        )}
                      </div>
                      {it.detail && (
                        <div className="mt-0.5 text-[10.5px] break-words" style={{ color: 'var(--muted)' }}>
                          {it.detail}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            );
          }
          if (hwFallbackMsg && state.events.length > 0) {
            return (
              <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {state.events.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                    <span className="min-w-0 break-words font-medium">{ev.message}</span>
                    <span className="font-mono-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                      {ev.time}
                    </span>
                  </div>
                ))}
              </div>
            );
          }
          return (
            <div className="p-4 text-center text-xs" style={{ color: 'var(--muted)' }}>
              {auditBusy ? 'Se încarcă…' : 'Nicio intrare în jurnalul hardware.'}
            </div>
          );
        })()}
      </div>
    </section>
  </div>
);

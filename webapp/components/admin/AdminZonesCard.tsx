import React, { useEffect, useRef, useState } from 'react';
import { Layers, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatSensorShortTag } from './AdminBleTab';
import {
  ZONE_CHART_COLORS,
  type RelayChannelOption,
  type ZoneConfigPatch,
} from '../../engine/heatingEngine';
import type { HeatingSystemState } from '../../engine/types';

const ZoneNameInput: React.FC<{
  id: string;
  value: string;
  onCommit: (nextName: string) => void;
}> = ({ id, value, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const editingRef = useRef(false);

  useEffect(() => {
    if (!editingRef.current) setDraft(value);
  }, [value]);

  const commit = () => {
    editingRef.current = false;
    const cleaned = draft.trim();
    if (!cleaned) {
      setDraft(value);
      return;
    }
    if (cleaned !== value) {
      onCommit(cleaned);
    }
  };

  return (
    <input
      id={id}
      type="text"
      value={draft}
      onFocus={() => {
        editingRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          editingRef.current = false;
          e.currentTarget.blur();
        }
      }}
      className="w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
      style={{
        background: 'var(--surface)',
        borderColor: 'var(--border)',
        color: 'var(--fg)',
      }}
    />
  );
};

export interface AdminZonesCardProps {
  state: HeatingSystemState;
  techMode: boolean;
  liveMode: boolean;
  canManageDevice: boolean;
  cloudOffline: boolean;
  deviceDisplayName: string;
  onRenameDevice?: (name: string) => Promise<boolean>;
  isBleScanning: boolean;
  triggerBleScan: () => void;
  renderBleScanBanner: () => React.ReactNode;
  canAddZone: boolean;
  availableChannels: RelayChannelOption[];
  deletingZoneId: number | null;
  onSetBoardRelayCount: (count: 2 | 4 | 6 | 8) => void;
  onAddZone: () => void;
  onRemoveZone: (zoneId: number) => void;
  onUpdateZoneConfig: (zoneId: number, patch: ZoneConfigPatch) => void;
  onSwapZoneRelays?: (zoneAId: number, zoneBId: number) => void;
}

export const AdminZonesCard: React.FC<AdminZonesCardProps> = ({
  state,
  techMode,
  liveMode,
  canManageDevice,
  cloudOffline,
  deviceDisplayName,
  onRenameDevice,
  isBleScanning,
  triggerBleScan,
  renderBleScanBanner,
  canAddZone,
  availableChannels,
  deletingZoneId,
  onSetBoardRelayCount,
  onAddZone,
  onRemoveZone,
  onUpdateZoneConfig,
  onSwapZoneRelays,
}) => {
  const [deviceNameDraft, setDeviceNameDraft] = useState(deviceDisplayName);
  const [deviceNameSaving, setDeviceNameSaving] = useState(false);
  const [deviceNameMsg, setDeviceNameMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setDeviceNameDraft(deviceDisplayName);
  }, [deviceDisplayName]);

  return (
    <>
      {onRenameDevice && (
        <section className="sh-card mb-4 p-4 sm:p-5" aria-label="Nume locuință / placă">
          <div className="min-w-0">
            <h2 className="text-sm font-bold">Nume locuință / placă</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              Numele afișat sub MySmartHome în bara de sus (ex. Acasă, Olari 16, Mansardă).
            </p>
          </div>
          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = deviceNameDraft.trim();
              if (!trimmed || trimmed.length > 32) {
                setDeviceNameMsg({ ok: false, text: 'Introdu între 1 și 32 de caractere.' });
                return;
              }
              if (/["\\]/.test(trimmed)) {
                setDeviceNameMsg({ ok: false, text: 'Fără ghilimele sau backslash.' });
                return;
              }
              setDeviceNameSaving(true);
              setDeviceNameMsg(null);
              void onRenameDevice(trimmed)
                .then((ok) => {
                  setDeviceNameMsg(
                    ok
                      ? { ok: true, text: 'Numele a fost salvat.' }
                      : { ok: false, text: 'Nu am putut salva numele.' },
                  );
                })
                .finally(() => setDeviceNameSaving(false));
            }}
          >
            <input
              id="sh-device-name-input"
              type="text"
              maxLength={32}
              value={deviceNameDraft}
              disabled={deviceNameSaving || !canManageDevice || cloudOffline}
              onChange={(e) => {
                setDeviceNameDraft(e.target.value);
                if (deviceNameMsg) setDeviceNameMsg(null);
              }}
              placeholder="ex. Acasă / Olari 16"
              aria-label="Nume locuință sau placă"
              className="min-h-[38px] min-w-0 flex-1 rounded-xl border px-3 text-xs font-semibold outline-none disabled:opacity-50"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--border)',
                color: 'var(--fg)',
              }}
            />
            <button
              type="submit"
              disabled={
                deviceNameSaving ||
                !canManageDevice ||
                cloudOffline ||
                !deviceNameDraft.trim() ||
                deviceNameDraft.trim() === deviceDisplayName.trim()
              }
              className="sh-spring-tap inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-xl border px-4 text-xs font-semibold disabled:opacity-45"
              style={{
                background: 'var(--tint)',
                borderColor: 'var(--tint)',
                color: 'var(--tint-fg)',
              }}
            >
              {deviceNameSaving ? 'Se salvează…' : 'Salvează'}
            </button>
          </form>
          {deviceNameMsg && (
            <p
              role="status"
              className="mt-2 text-xs font-medium"
              style={{ color: deviceNameMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
            >
              {deviceNameMsg.text}
            </p>
          )}
        </section>
      )}

      <section className="sh-card p-4 sm:p-5" aria-label="Camere și senzori">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>{techMode ? 'Configurare Zone & Placă de Relee' : 'Camere & Senzori'}</span>
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              {techMode
                ? 'Numărul de zone este complet configurabil (1–8 zone), indiferent dacă folosești o placă cu 2, 4, 6 sau 8 relee. Zonele adăugate apar automat în Panou, Program și grafice.'
                : 'Redenumește camerele, asociază senzorii de temperatură și ajustează corecția (offset). Pentru modificarea numărului de relee sau a pinilor, activează Mod Tehnic.'}
            </p>
          </div>

          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={triggerBleScan}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold sm:w-auto"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isBleScanning ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>
                {isBleScanning
                  ? techMode ? 'Scanez BLE…' : 'Scanez senzori…'
                  : techMode ? 'Scanează BLE' : 'Scanează senzori'}
              </span>
            </button>
            {techMode && (
              <button
                type="button"
                disabled={!canAddZone}
                onClick={onAddZone}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-45 sm:w-auto"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                title={
                  canAddZone
                    ? state.zones.filter((z) => z.relayPin > 0).length >= state.boardRelayCount
                      ? 'Adaugă o zonă fără releu (Monitorizare / Bypass)'
                      : 'Adaugă o zonă nouă de încălzire'
                    : 'Limita maximă de 8 zone a fost atinsă'
                }
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Adaugă zonă ({state.zones.length}/8)</span>
              </button>
            )}
          </div>
        </div>

        {renderBleScanBanner()}

        {techMode && !liveMode && (
          <div
            className="mt-4 flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div>
              <div className="text-xs font-bold">Capacitate placă relee ESP32</div>
              <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Alege tipul plăcii instalate pentru a debloca canalele GPIO corespunzătoare.
              </div>
            </div>
            <div
              role="radiogroup"
              aria-label="Capacitate placă relee"
              className="grid w-full grid-cols-4 gap-1.5 sm:flex sm:w-auto sm:items-center"
            >
              {([2, 4, 6, 8] as const).map((cnt) => {
                const active = state.boardRelayCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onSetBoardRelayCount(cnt)}
                    className="font-mono-tabular min-h-[36px] whitespace-nowrap rounded-xl border px-2 py-1 text-center text-xs font-bold transition-colors sm:px-3"
                    style={
                      active
                        ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                        : { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }
                    }
                  >
                    {cnt} relee
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {state.zones.map((z, idx) => (
            <div
              key={z.id}
              className="flex flex-col gap-3 rounded-2xl border p-4"
              style={{
                background: 'var(--elev)',
                borderColor: z.enabled ? 'var(--border)' : 'var(--warn)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ background: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length] }}
                  />
                  <span className="font-mono-tabular text-xs font-bold" style={{ color: 'var(--muted)' }}>
                    Z{z.id}
                  </span>
                  <span className="font-mono-tabular text-xs font-bold">
                    {z.currentTemp.toFixed(1)}°C → {z.targetTemp.toFixed(1)}°C
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={z.enabled}
                    onClick={() => onUpdateZoneConfig(z.id, { enabled: !z.enabled })}
                    className="font-mono-tabular rounded-lg px-2.5 py-1 text-[11px] font-bold"
                    style={
                      z.enabled
                        ? { background: 'var(--ok)', color: 'var(--ok-fg)' }
                        : { background: 'var(--surface)', color: 'var(--muted)' }
                    }
                  >
                    {z.enabled ? 'ACTIVĂ' : 'OPRITĂ'}
                  </button>
                  {techMode && (
                    <button
                      type="button"
                      disabled={state.zones.length <= 1 || deletingZoneId === z.id}
                      onClick={() => onRemoveZone(z.id)}
                      aria-label={`Șterge zona ${z.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border disabled:opacity-35"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--danger)',
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={`zone-name-${z.id}`}
                    className="mb-1 block text-[11px] font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    Nume zonă
                  </label>
                  <ZoneNameInput
                    id={`zone-name-${z.id}`}
                    value={z.name}
                    onCommit={(nextName) => onUpdateZoneConfig(z.id, { name: nextName })}
                  />
                </div>

                {(techMode || z.relayPin === 0) && (
                  <div>
                    <label
                      htmlFor={`zone-relay-${z.id}`}
                      className="mb-1 block text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      Canal releu / Mod zonă
                    </label>
                    <select
                      id={`zone-relay-${z.id}`}
                      value={
                        z.controlMode === 'monitor'
                          ? 'monitor'
                          : z.controlMode === 'bypass'
                            ? 'bypass'
                            : z.relayPin === 0
                              ? 'monitor'
                              : String(z.relayPin)
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === 'monitor') {
                          onUpdateZoneConfig(z.id, {
                            relayPin: 0,
                            controlMode: 'monitor',
                            bypassNeedsPump: false,
                          });
                          return;
                        }
                        if (raw === 'bypass') {
                          onUpdateZoneConfig(z.id, {
                            relayPin: 0,
                            controlMode: 'bypass',
                          });
                          return;
                        }
                        const nextPin = Number(raw);
                        if (!Number.isFinite(nextPin) || nextPin <= 0) return;
                        if (nextPin === z.relayPin && z.controlMode === 'valve') return;
                        const other = state.zones.find((o) => o.id !== z.id && o.relayPin === nextPin);
                        if (other && z.relayPin > 0 && onSwapZoneRelays) {
                          onSwapZoneRelays(z.id, other.id);
                        } else {
                          onUpdateZoneConfig(z.id, {
                            relayPin: nextPin,
                            controlMode: 'valve',
                            bypassNeedsPump: false,
                          });
                        }
                      }}
                      className="font-code w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--fg)',
                      }}
                    >
                      <option value="monitor" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                        Fără releu — Monitorizare (doar info)
                      </option>
                      <option value="bypass" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                        Fără releu — Bypass (mereu deschis)
                      </option>
                      {techMode &&
                        availableChannels.map((ch) => {
                          const owner = state.zones.find((o) => o.id !== z.id && o.relayPin === ch.pin);
                          return (
                            <option
                              key={ch.pin}
                              value={String(ch.pin)}
                              style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                            >
                              {owner ? `${ch.label} (⇄ Z${owner.id})` : ch.label}
                            </option>
                          );
                        })}
                    </select>
                    {z.controlMode === 'bypass' && (
                      <div
                        className="mt-2 flex flex-col gap-2 rounded-xl border p-2.5 text-[11px]"
                        style={{
                          background: 'color-mix(in srgb, var(--warn) 8%, var(--surface))',
                          borderColor: 'color-mix(in srgb, var(--warn) 40%, var(--border))',
                        }}
                      >
                        <p className="leading-snug" style={{ color: 'var(--fg)' }}>
                          Folosește doar dacă acest circuit este fizic mereu deschis (fără actuator), altfel centrala poate porni fără debit.
                        </p>
                        <label className="flex cursor-pointer items-center justify-between gap-2 font-semibold">
                          <span>Pornește pompa GPA (buclă pe distribuitor)</span>
                          <input
                            type="checkbox"
                            checked={Boolean(z.bypassNeedsPump)}
                            onChange={(e) =>
                              onUpdateZoneConfig(z.id, { bypassNeedsPump: e.target.checked })
                            }
                            className="h-4 w-4 accent-[var(--tint)]"
                          />
                        </label>
                      </div>
                    )}
                    {techMode && z.relayPin > 0 && onSwapZoneRelays && (
                      <p className="mt-1 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                        Selectarea unui releu cu ⇄ face swap atomic (ambele vane trebuie închise).
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label
                    htmlFor={`zone-sensor-${z.id}`}
                    className="mb-1 block text-[11px] font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    {techMode ? 'Senzor Xiaomi BLE' : 'Senzor cameră'}
                  </label>
                  <select
                    id={`zone-sensor-${z.id}`}
                    value={z.sensorMac}
                    onChange={(e) => onUpdateZoneConfig(z.id, { sensorMac: e.target.value })}
                    className="w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'var(--surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--fg)',
                    }}
                  >
                    <option value="" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                      Neasociat (fără senzor)
                    </option>
                    {z.sensorMac &&
                      !state.bleSensors.some((s) => s.mac.toUpperCase() === z.sensorMac.toUpperCase()) && (
                        <option
                          value={z.sensorMac}
                          style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                        >
                          {z.sensorMac} (offline)
                        </option>
                      )}
                    {state.bleSensors.map((s) => {
                      const tag = formatSensorShortTag(s, techMode);
                      const reading =
                        s.valid === false
                          ? s.decryptFail
                            ? 'cheie invalidă'
                            : s.encrypted && !s.hasKey
                              ? 'necesită cheie'
                              : 'așteaptă pachet'
                          : `${s.temp.toFixed(1)}°C`;
                      return (
                        <option
                          key={s.mac}
                          value={s.mac}
                          style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                        >
                          {s.name} [{tag}] — {reading}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5 sm:block sm:pt-0">
                  <label
                    htmlFor={`zone-offset-${z.id}`}
                    className="text-[11px] font-semibold sm:mb-1 sm:block"
                    style={{ color: 'var(--muted)' }}
                  >
                    Offset senzor <span className="font-mono-tabular">(±3.0°C)</span>
                  </label>
                  <div className="inline-flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={`Scade offset pentru ${z.name}`}
                      onClick={() =>
                        onUpdateZoneConfig(z.id, {
                          tempOffset: Math.round((z.tempOffset - 0.1) * 10) / 10,
                        })
                      }
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border font-bold"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      −
                    </button>
                    <input
                      id={`zone-offset-${z.id}`}
                      type="number"
                      step="0.1"
                      min={-3.0}
                      max={3.0}
                      value={z.tempOffset}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          onUpdateZoneConfig(z.id, { tempOffset: v });
                        }
                      }}
                      className="font-mono-tabular w-16 rounded-xl border px-2 py-1.5 text-center text-xs font-bold"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--fg)',
                      }}
                    />
                    <button
                      type="button"
                      aria-label={`Crește offset pentru ${z.name}`}
                      onClick={() =>
                        onUpdateZoneConfig(z.id, {
                          tempOffset: Math.round((z.tempOffset + 0.1) * 10) / 10,
                        })
                      }
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border font-bold"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      +
                    </button>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                      °C
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
};

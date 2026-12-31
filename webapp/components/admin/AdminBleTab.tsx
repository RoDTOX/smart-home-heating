import React from 'react';
import { Bluetooth, KeyRound, Radio, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { BleSensorInfo, HeatingSystemState, SystemParams } from '../../engine/types';
import { AutoScrollText } from '../controls';

export function isMi3Mini(s: BleSensorInfo): boolean {
  return (
    s.protocol === 'mibeacon' &&
    (s.productId === 0x5bea || s.productId === 0x55b5 || (s.model ?? '').toUpperCase() === 'MJWSD06MMC')
  );
}

export function formatSensorTypeBadge(s: BleSensorInfo, techMode = true): string {
  if (!techMode) {
    if (s.protocol === 'pvvx') return 'Deschis (rapid)';
    if (s.protocol === 'bthome2') return 'Shelly BLU';
    if (s.protocol === 'mibeacon') {
      if (isMi3Mini(s)) return 'Xiaomi 3 Mini';
      if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') return 'Xiaomi 2';
      return 'Xiaomi';
    }
    return 'Wireless';
  }
  if (s.protocol === 'pvvx') return 'PVVX Custom';
  if (s.protocol === 'bthome2') return 'BTHome v2';
  if (s.protocol === 'mibeacon') {
    if (isMi3Mini(s)) return 'MiBeacon · 3 Mini';
    if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') return 'MiBeacon · Mi2 Stock';
    return 'MiBeacon v5';
  }
  return 'BLE';
}

export function formatSignalLabel(rssi: number): string {
  if (rssi >= -65) return 'Puternic';
  if (rssi >= -75) return 'Bun';
  if (rssi >= -85) return 'Mediu';
  return 'Slab';
}

export function formatSensorShortTag(s: BleSensorInfo, techMode = true): string {
  if (!techMode) {
    if (s.protocol === 'pvvx') return 'Deschis';
    if (s.protocol === 'bthome2') return 'Shelly BLU';
    if (s.protocol === 'mibeacon') {
      if (isMi3Mini(s)) return '3 Mini';
      if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') return 'Mi2';
      return 'Xiaomi';
    }
    return 'Wireless';
  }
  if (s.protocol === 'pvvx') return 'PVVX';
  if (s.protocol === 'bthome2') return 'BTHome';
  if (s.protocol === 'mibeacon') {
    if (isMi3Mini(s)) return '3 Mini';
    if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') return 'Mi2 Stock';
    return 'MiBeacon';
  }
  return 'BLE';
}

export function formatSensorKeyStatus(
  s: BleSensorInfo,
  hasSavedKey?: boolean,
): { label: string; color: string } | null {
  if (s.protocol !== 'mibeacon' && !s.encrypted) return null;
  if (s.decryptFail) return { label: 'Cheie invalidă', color: 'var(--danger)' };
  if (s.encrypted && !s.hasKey && !hasSavedKey) return { label: 'Cheie lipsă', color: 'var(--warn)' };
  if (s.valid === false) return { label: 'Așteaptă pachet', color: 'var(--muted)' };
  return { label: 'Decriptat OK', color: 'var(--ok)' };
}

interface AdminBleTabProps {
  state: HeatingSystemState;
  techMode: boolean;
  readOnly?: boolean;
  bleTypeFilter: 'all' | 'open' | 'mi3mini' | 'mi_other';
  setBleTypeFilter: (v: 'all' | 'open' | 'mi3mini' | 'mi_other') => void;
  filteredBleSensors: BleSensorInfo[];
  showBindkeyPanel: boolean;
  setShowBindkeyPanel: React.Dispatch<React.SetStateAction<boolean>>;
  bindkeyMacs: string[];
  bindkeyMax: number;
  isBleScanning: boolean;
  triggerBleScan: () => void;
  renderBleScanBanner: () => React.ReactNode;
  handleAssignSensorToZone: (mac: string, zoneVal: string) => void;
  handleQuickKeyClick: (mac: string, sensor: BleSensorInfo) => void;
  bkMac: string;
  setBkMac: (v: string) => void;
  bkModelType: 'mini3' | 'mi2' | 'other';
  setBkModelType: (v: 'mini3' | 'mi2' | 'other') => void;
  bkKey: string;
  setBkKey: (v: string) => void;
  bkBatch: string;
  setBkBatch: (v: string) => void;
  bkBusy: boolean;
  bkMsg: { ok: boolean; text: string } | null;
  handleSaveSingleBindkey: () => Promise<void>;
  handleImportBindkeys: () => Promise<void>;
  handleDeleteBindkey: (mac: string) => Promise<void>;
  onToggleAutoMode: (auto: boolean) => void;
  onManualRelayToggle: (zoneId: number) => void;
  renderBatteryChart: () => React.ReactNode;
  renderParamGrid: (keys: ReadonlyArray<keyof SystemParams>) => React.ReactNode;
  renderSwitch: (sw: {
    key: 'boilerLinkHeartbeat' | 'openLoopBypass' | 'pumpControlEnabled' | 'boilerRelayWired';
    label: string;
    val: boolean;
    disabled?: boolean;
    hint?: string;
  }) => React.ReactNode;
}

export const AdminBleTab: React.FC<AdminBleTabProps> = ({
  state,
  techMode,
  readOnly = false,
  bleTypeFilter,
  setBleTypeFilter,
  filteredBleSensors,
  showBindkeyPanel,
  setShowBindkeyPanel,
  bindkeyMacs,
  bindkeyMax,
  isBleScanning,
  triggerBleScan,
  renderBleScanBanner,
  handleAssignSensorToZone,
  handleQuickKeyClick,
  bkMac,
  setBkMac,
  bkModelType,
  setBkModelType,
  bkKey,
  setBkKey,
  bkBatch,
  setBkBatch,
  bkBusy,
  bkMsg,
  handleSaveSingleBindkey,
  handleImportBindkeys,
  handleDeleteBindkey,
  onToggleAutoMode,
  onManualRelayToggle,
  renderBatteryChart,
  renderParamGrid,
  renderSwitch,
}) => (
  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
    <section className="sh-card p-4 sm:p-5" aria-label={techMode ? 'Senzori Xiaomi BLE' : 'Senzori Wireless'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-bold">
          <Bluetooth className="h-4 w-4 shrink-0" style={{ color: 'var(--frost)' }} aria-hidden="true" />
          <span>{techMode ? 'Senzori Xiaomi BLE' : 'Senzori Wireless'}</span>
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={techMode ? 'Filtru tip senzor BLE' : 'Filtru tip senzor'}
            value={bleTypeFilter}
            onChange={(e) => setBleTypeFilter(e.target.value as 'all' | 'open' | 'mi3mini' | 'mi_other')}
            className="min-h-[34px] rounded-xl border px-2.5 py-1 text-xs font-semibold"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
          >
            <option value="all" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
              Toate tipurile ({state.bleSensors.length})
            </option>
            <option value="open" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
              {techMode ? 'PVVX / BTHome v2' : 'Shelly / Deschis'}
            </option>
            <option value="mi3mini" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
              {techMode ? 'MiBeacon · 3 Mini' : 'Xiaomi 3 Mini'}
            </option>
            <option value="mi_other" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
              {techMode ? 'MiBeacon · Mi2 / Altele' : 'Xiaomi 2 / Altele'}
            </option>
          </select>
          <button
            type="button"
            onClick={() => setShowBindkeyPanel((v) => !v)}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1 text-xs font-semibold"
            style={{
              background: showBindkeyPanel ? 'var(--surface)' : 'var(--elev)',
              borderColor: 'var(--border)',
            }}
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--warn)' }} />
            <span>{techMode ? `Chei MiBeacon (${bindkeyMacs.length})` : `Chei senzori (${bindkeyMacs.length})`}</span>
          </button>
          <button
            type="button"
            disabled={readOnly}
            onClick={triggerBleScan}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isBleScanning ? 'animate-spin' : ''}`} />
            <span>
              {isBleScanning
                ? techMode
                  ? 'Scanez BLE…'
                  : 'Scanez…'
                : techMode
                  ? 'Scanează BLE'
                  : 'Scanează senzori'}
            </span>
          </button>
        </div>
      </div>

      {renderBleScanBanner()}

      {/* Mobile sensor cards (< sm) */}
      <div className="mt-3 space-y-2 sm:hidden">
        {filteredBleSensors.map((s) => {
          const hasSaved = bindkeyMacs.includes(s.mac.toUpperCase());
          const keyStatus = formatSensorKeyStatus(s, hasSaved);
          return (
            <div
              key={s.mac}
              className="rounded-xl border px-3 py-2.5 text-xs"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <AutoScrollText as="div" className="font-bold">{s.name}</AutoScrollText>
                  <div className="font-code text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    {s.mac}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                    >
                      {formatSensorTypeBadge(s, techMode)}
                    </span>
                    {keyStatus && (
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{ background: 'var(--surface)', color: keyStatus.color }}
                      >
                        {keyStatus.label}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <select
                    aria-label={`Asociază senzor ${s.name} la zonă`}
                    disabled={readOnly}
                    value={s.zoneId > 0 ? String(s.zoneId) : ''}
                    onChange={(e) => handleAssignSensorToZone(s.mac, e.target.value)}
                    className="min-h-[28px] max-w-[130px] rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                    style={{
                      background: 'var(--surface)',
                      borderColor: s.zoneId > 0 ? 'var(--ok)' : 'var(--border)',
                      color: s.zoneId > 0 ? 'var(--ok)' : 'var(--fg)',
                    }}
                  >
                    <option value="" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                      Neasociat
                    </option>
                    {state.zones.map((z) => (
                      <option key={z.id} value={String(z.id)} style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                        Z{z.id} · {z.name}
                      </option>
                    ))}
                  </select>
                  {(s.protocol === 'mibeacon' || s.encrypted) && (
                    <button
                      type="button"
                      onClick={() => handleQuickKeyClick(s.mac, s)}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      <KeyRound className="h-2.5 w-2.5" />
                      <span>Cheie</span>
                    </button>
                  )}
                </div>
              </div>
              <div
                className="font-mono-tabular mt-1.5 flex items-center justify-between gap-2 border-t pt-1.5 text-[11px]"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="font-bold">{s.valid === false ? '—' : `${s.temp.toFixed(1)}°C`}</span>
                <span style={{ color: 'var(--muted)' }}>
                  {s.hum > 0 ? `${Math.round(s.hum)}%` : '—'}
                </span>
                <span style={{ color: 'var(--muted)' }}>Bat {s.bat}%</span>
                <span style={{ color: 'var(--muted)' }}>{techMode ? `${s.rssi} dBm` : `Semnal ${formatSignalLabel(s.rssi).toLowerCase()}`}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tablet / Desktop table (>= sm) */}
      <div className="mt-3 hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
              <th className="py-2 pr-3">Senzor / MAC</th>
              <th className="px-2 py-2 whitespace-nowrap">Tip / Stare</th>
              <th className="px-2 py-2 whitespace-nowrap">Temp</th>
              <th className="px-2 py-2 whitespace-nowrap">Bat</th>
              <th className="px-2 py-2 whitespace-nowrap">{techMode ? 'RSSI' : 'Semnal'}</th>
              <th className="px-2 py-2 whitespace-nowrap">Zonă</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {filteredBleSensors.map((s) => {
              const hasSaved = bindkeyMacs.includes(s.mac.toUpperCase());
              const keyStatus = formatSensorKeyStatus(s, hasSaved);
              return (
                <tr key={s.mac} style={{ borderColor: 'var(--border)' }}>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold">{s.name}</div>
                    <div className="font-code text-[11px]" style={{ color: 'var(--muted)' }}>
                      {s.mac}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{ background: 'var(--elev)', color: 'var(--fg)' }}
                      >
                        {formatSensorTypeBadge(s, techMode)}
                      </span>
                      {keyStatus && (
                        <span
                          className="rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{ background: 'var(--elev)', color: keyStatus.color }}
                        >
                          {keyStatus.label}
                        </span>
                      )}
                      {(s.protocol === 'mibeacon' || s.encrypted) && (
                        <button
                          type="button"
                          onClick={() => handleQuickKeyClick(s.mac, s)}
                          className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>Cheie</span>
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="font-mono-tabular whitespace-nowrap px-2 py-2.5 font-bold">
                    {s.valid === false ? '—' : `${s.temp.toFixed(1)}°C`}
                  </td>
                  <td className="font-mono-tabular whitespace-nowrap px-2 py-2.5">{s.bat}%</td>
                  <td className="font-mono-tabular whitespace-nowrap px-2 py-2.5">{techMode ? `${s.rssi} dBm` : formatSignalLabel(s.rssi)}</td>
                  <td className="whitespace-nowrap px-2 py-2.5">
                    <select
                      aria-label={`Asociază senzor ${s.name} la zonă`}
                      disabled={readOnly}
                      value={s.zoneId > 0 ? String(s.zoneId) : ''}
                      onChange={(e) => handleAssignSensorToZone(s.mac, e.target.value)}
                      className="min-h-[28px] max-w-[140px] rounded-md border px-1.5 py-0.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                      style={{
                        background: 'var(--elev)',
                        borderColor: s.zoneId > 0 ? 'var(--ok)' : 'var(--border)',
                        color: s.zoneId > 0 ? 'var(--ok)' : 'var(--fg)',
                      }}
                    >
                      <option value="" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                        Neasociat
                      </option>
                      {state.zones.map((z) => (
                        <option key={z.id} value={String(z.id)} style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                          Z{z.id} · {z.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showBindkeyPanel && (
        <div
          className="mt-4 space-y-3 rounded-xl border p-3 text-xs"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <KeyRound className="h-3.5 w-3.5" style={{ color: 'var(--warn)' }} />
              <span>{techMode ? 'Chei MiBeacon v5 (AES-128-CCM)' : 'Chei senzori criptați'}</span>
            </div>
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
              {techMode ? `${bindkeyMacs.length}/${bindkeyMax} salvate în NVS` : `${bindkeyMacs.length}/${bindkeyMax} salvate`}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={bkMac}
              onChange={(e) => setBkMac(e.target.value)}
              placeholder="MAC (AA:BB:CC:DD:EE:FF)"
              className="font-code rounded-lg border px-2.5 py-1.5 text-xs sm:col-span-3"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            <select
              aria-label={techMode ? 'Tip senzor MiBeacon' : 'Model senzor criptat'}
              value={bkModelType}
              onChange={(e) => setBkModelType(e.target.value as 'mini3' | 'mi2' | 'other')}
              className="rounded-lg border px-2 py-1.5 text-xs sm:col-span-3"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              <option value="mini3" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                Xiaomi 3 Mini (MJWSD06MMC)
              </option>
              <option value="mi2" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                Xiaomi 2 Stock (LYWSD03MMC)
              </option>
              <option value="other" style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                {techMode ? 'Alt MiBeacon v5' : 'Alt senzor Xiaomi'}
              </option>
            </select>
            <input
              type="text"
              value={bkKey}
              onChange={(e) => setBkKey(e.target.value)}
              placeholder={techMode ? 'Bindkey (32 caractere hex)' : 'Cheie senzor (32 caractere hex)'}
              className="font-code rounded-lg border px-2.5 py-1.5 text-xs sm:col-span-4"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            <button
              type="button"
              disabled={readOnly || bkBusy}
              onClick={() => void handleSaveSingleBindkey()}
              className="rounded-lg px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2"
              style={{ background: 'var(--ok)', color: 'var(--ok-fg)' }}
            >
              Salvează
            </button>
          </div>

          <div className="space-y-1.5 border-t pt-2.5" style={{ borderColor: 'var(--border)' }}>
            <label className="block text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              Import rapid (<code className="font-code">bindkeys.json</code> — <code className="font-code">{'{"AA:BB:...": "32hex"}'}</code>)
            </label>
            <textarea
              rows={3}
              value={bkBatch}
              onChange={(e) => setBkBatch(e.target.value)}
              placeholder='{"A4:C1:38:28:EF:67": "00112233445566778899aabbccddeeff"}'
              className="font-code w-full rounded-lg border p-2 text-[11px]"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            />
            <button
              type="button"
              disabled={readOnly || bkBusy || !bkBatch.trim()}
              onClick={() => void handleImportBindkeys()}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Importă toate</span>
            </button>
          </div>

          {bkMsg && (
            <div
              className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
              style={{ background: 'var(--surface)', color: bkMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
            >
              {bkMsg.text}
            </div>
          )}

          {bindkeyMacs.length > 0 && (
            <div className="space-y-1 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
              <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                Chei configurate (valorile brute nu sunt expuse din {techMode ? 'ESP32' : 'controler'}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bindkeyMacs.map((mac) => (
                  <span
                    key={mac}
                    className="font-code inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px]"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    <span>{mac}</span>
                    <button
                      type="button"
                      aria-label={`Șterge cheia pentru ${mac}`}
                      disabled={readOnly || bkBusy}
                      onClick={() => void handleDeleteBindkey(mac)}
                      className="opacity-70 hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-35"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>

    {techMode && (
      <section className="sh-card p-4 sm:p-5" aria-label="Matrice Relee și Test Manual">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Radio className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Relee ({state.boardRelayCount} canale) &amp; Test Manual</span>
          </h2>
          <span className="font-mono-tabular whitespace-nowrap text-[11px]" style={{ color: 'var(--muted)' }}>
            Actuatori: {state.params.actuatorNormallyClosed ? 'NC (230V)' : 'NO'}
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2.5 rounded-xl border p-3 text-xs sm:flex-row sm:items-center sm:justify-between" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
          <div className="min-w-0">
            <div className="font-bold">Mod operare controler</div>
            <div style={{ color: 'var(--muted)' }}>
              Testul manual al releelor este permis doar în modul MANUAL.
            </div>
          </div>
          <div className="grid w-full shrink-0 grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:gap-1">
            <button
              type="button"
              aria-pressed={state.boiler.autoMode}
              disabled={readOnly}
              onClick={() => onToggleAutoMode(true)}
              className="sh-spring-tap min-h-[36px] rounded-[10px] px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              style={
                state.boiler.autoMode
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { background: 'var(--surface)', color: 'var(--muted)' }
              }
            >
              AUTO
            </button>
            <button
              type="button"
              aria-pressed={!state.boiler.autoMode}
              disabled={readOnly}
              onClick={() => onToggleAutoMode(false)}
              className="sh-spring-tap min-h-[36px] rounded-[10px] px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              style={
                !state.boiler.autoMode
                  ? { background: 'var(--warn)', color: 'var(--warn-fg)' }
                  : { background: 'var(--surface)', color: 'var(--muted)' }
              }
            >
              MANUAL
            </button>
          </div>
        </div>

        <div className="mt-3 space-y-2">
          {state.zones.map((z) => (
            <div
              key={z.id}
              className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <div className="min-w-0">
                <AutoScrollText as="div" className="font-bold">
                  {z.name}{' '}
                  <span className="font-code font-normal" style={{ color: 'var(--muted)' }}>
                    ({z.relayLabel})
                  </span>
                </AutoScrollText>
                <AutoScrollText as="div" className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  Senzor: {z.sensorName || 'Neasociat'} · TPI {z.learnedDuty.toFixed(1)}%
                  {z.valveOpen && (state.boiler.on || state.boiler.overrunRemainingSec > 0) && (
                    <span style={{ color: 'var(--warn)' }}>
                      {' '}· Protecție centrală
                    </span>
                  )}
                </AutoScrollText>
              </div>
              <button
                type="button"
                disabled={readOnly || state.boiler.autoMode}
                onClick={() => onManualRelayToggle(z.id)}
                className="font-mono-tabular min-h-[34px] shrink-0 rounded-lg px-3 py-1 text-xs font-bold disabled:opacity-45"
                style={
                  z.valveOpen
                    ? { background: 'var(--heat)', color: 'var(--heat-fg)' }
                    : { background: 'var(--surface)', color: 'var(--fg)' }
                }
              >
                {z.valveOpen ? 'DESCHIS' : 'ÎNCHIS'}
              </button>
            </div>
          ))}
        </div>
      </section>
    )}

    {renderBatteryChart()}

    {techMode && (
      <section className="sh-card p-5 lg:col-span-2" aria-label="Parametri senzori și comunicație">
        <h2 className="text-sm font-bold">Parametri Senzori BLE &amp; Comunicație RF</h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
          Timeout-ul pentru pierderea semnalului BLE (DTC-101) și intervalul heartbeat RF 433 MHz.
        </p>
        {renderParamGrid(['sensorTimeout', 'hbInterval'])}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {renderSwitch({
            key: 'boilerLinkHeartbeat',
            label: 'Heartbeat RF 433 MHz',
            val: state.params.boilerLinkHeartbeat,
          })}
        </div>
      </section>
    )}
  </div>
);

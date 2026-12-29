import React, { useEffect, useRef, useState } from 'react';
import { AutoScrollText } from './controls';
import {
  AlertTriangle,
  Battery,
  Bluetooth,
  Cpu,
  Download,
  FileJson,
  FileText,
  Flame,
  HelpCircle,
  Info,
  KeyRound,
  Layers,
  LineChart,
  MapPin,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Snowflake,
  Trash2,
  Upload,
  Wifi,
  Wind,
  X,
} from 'lucide-react';
import { AlgoAnalyticsView } from './AlgoAnalyticsView';
import { SystemResourcesCard } from './SystemResourcesCard';
import {
  buildAuditCsv,
  clearAllHistoryData,
  fetchBleBatteryHistory,
  fetchBleBindkeys,
  fetchHardwareEventLog,
  formatHardwareLogEntry,
  friendlyOtaError,
  importBleBindkeysJson,
  resolveOtaDisplay,
  saveBleBindkey,
  triggerFactoryReset,
  type HardwareLogEntry,
  type OtaPullStatus,
} from '../engine/esp32Api';
import {
  cloudDeviceAuditExportUrl,
  cloudFetchDeviceAudit,
  type CloudAuditEvent,
  type LocalCloudStatus,
} from '../engine/cloudApi';
import { THEME_ORDER, THEMES, type ThemeId } from '../engine/themes';
import {
  buildConfigExport,
  PARAM_SPECS,
  RELAY_CHANNELS,
  validateNumericParam,
  ZONE_CHART_COLORS,
  type ZoneConfigPatch,
} from '../engine/heatingEngine';
import type { BleBatteryRecord, BleSensorInfo, HeatingSystemState, SystemParams } from '../engine/types';

function isMi3Mini(s: BleSensorInfo): boolean {
  return (
    s.protocol === 'mibeacon' &&
    (s.productId === 0x5bea || s.productId === 0x55b5 || (s.model ?? '').toUpperCase() === 'MJWSD06MMC')
  );
}

function formatSensorTypeBadge(s: BleSensorInfo, techMode = true): string {
  if (!techMode) {
    if (s.protocol === 'pvvx') return 'Deschis (rapid)';
    if (s.protocol === 'bthome2') return 'Shelly BLU';
    if (s.protocol === 'mibeacon') {
      if (isMi3Mini(s)) return 'Xiaomi 3 Mini';
      if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') {
        return 'Xiaomi 2';
      }
      return 'Xiaomi';
    }
    return 'Wireless';
  }
  if (s.protocol === 'pvvx') return 'PVVX Custom';
  if (s.protocol === 'bthome2') return 'BTHome v2';
  if (s.protocol === 'mibeacon') {
    if (isMi3Mini(s)) return 'MiBeacon · 3 Mini';
    if (s.productId === 0x055b || (s.model ?? '').toUpperCase() === 'LYWSD03MMC') {
      return 'MiBeacon · Mi2 Stock';
    }
    return 'MiBeacon v5';
  }
  return 'BLE';
}

function formatSignalLabel(rssi: number): string {
  if (rssi >= -65) return 'Puternic';
  if (rssi >= -75) return 'Bun';
  if (rssi >= -85) return 'Mediu';
  return 'Slab';
}

function formatSensorShortTag(s: BleSensorInfo, techMode = true): string {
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

function formatSensorKeyStatus(s: BleSensorInfo, hasSavedKey?: boolean): { label: string; color: string } | null {
  if (s.protocol !== 'mibeacon' && !s.encrypted) return null;
  if (s.decryptFail) return { label: 'Cheie invalidă', color: 'var(--danger)' };
  if (s.encrypted && !s.hasKey && !hasSavedKey) return { label: 'Cheie lipsă', color: 'var(--warn)' };
  if (s.valid === false) return { label: 'Așteaptă pachet', color: 'var(--muted)' };
  return { label: 'Decriptat OK', color: 'var(--ok)' };
}

type AdminTab = 'zones' | 'algo' | 'ble' | 'audit' | 'sim';

interface AdminViewProps {
  state: HeatingSystemState;
  liveMode?: boolean;
  onUpdateParam: (key: keyof SystemParams, value: number | boolean) => { ok: boolean; error?: string };
  onToggleWindowGuard?: () => void;
  onResetSafetyParams: () => void;
  onSetLocation?: (coords: string) => void;
  onImportConfig: (json: string) => {
    ok: boolean;
    error?: string;
    applied: string[];
    skipped: Array<{ name: string; reason: string }>;
  };
  onSetSimSpeed: (speed: 1 | 10 | 60) => void;
  onInjectWindow: (zoneId: number, open: boolean) => void;
  onInjectSensorFault: (zoneId: number, online: boolean) => void;
  onInjectFrostTest: (zoneId: number) => void;
  onToggleAutoMode: (auto: boolean) => void;
  onManualBoilerToggle: (on: boolean) => void;
  onManualRelayToggle: (zoneId: number) => void;
  onScanBle: () => void;
  onStopBleScan?: () => void;
  onRebootBoard?: () => Promise<void> | void;
  deletingZoneId?: number | null;
  onSetBoardRelayCount: (count: 2 | 4 | 6 | 8) => void;
  onAddZone: () => void;
  onRemoveZone: (zoneId: number) => void;
  onUpdateZoneConfig: (zoneId: number, patch: ZoneConfigPatch) => void;
  onSwapZoneRelays?: (zoneAId: number, zoneBId: number) => void;
  onRunTpiLearningCycle: (zoneId: number) => void;
  onSelectAlgoZone?: (zoneId: number) => void;
  onLogout?: () => void;
  onChangeAdminPassword?: (oldPass: string, newPass: string) => Promise<{ ok: boolean; error?: string }>;
  otaStatus?: OtaPullStatus | null;
  onOtaCheck?: () => void;
  onOtaPull?: () => void;
  otaInstallingPending?: boolean;
  onOtaToggleEnabled?: (enabled: boolean) => void;
  onOtaToggleAutoInstall?: (autoInstall: boolean) => void;
  isCloudMode?: boolean;
  canManageDevice?: boolean;
  cloudDeviceId?: string | null;
  cloudOffline?: boolean;
  localCloudStatus?: LocalCloudStatus | null;
  themeId?: ThemeId;
  onThemeChange?: (id: ThemeId) => void;
  onCloudPair?: () => void;
  onCloudUnpair?: () => void;
  onOpenGuide?: () => void;
  deviceDisplayName?: string;
  onRenameDevice?: (name: string) => Promise<boolean>;
}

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

export const AdminView: React.FC<AdminViewProps> = ({
  state,
  liveMode = false,
  onUpdateParam,
  onToggleWindowGuard,
  onResetSafetyParams,
  onSetLocation,
  onImportConfig,
  onSetSimSpeed,
  onInjectWindow,
  onInjectSensorFault,
  onInjectFrostTest,
  onToggleAutoMode,
  onManualBoilerToggle,
  onManualRelayToggle,
  onScanBle,
  onStopBleScan,
  onRebootBoard,
  deletingZoneId = null,
  onSetBoardRelayCount,
  onAddZone,
  onRemoveZone,
  onUpdateZoneConfig,
  onSwapZoneRelays,
  onRunTpiLearningCycle,
  onSelectAlgoZone,
  onLogout,
  onChangeAdminPassword,
  otaStatus,
  onOtaCheck,
  onOtaPull,
  otaInstallingPending = false,
  onOtaToggleEnabled,
  onOtaToggleAutoInstall,
  isCloudMode = false,
  canManageDevice = true,
  cloudDeviceId = null,
  cloudOffline = false,
  localCloudStatus,
  themeId,
  onThemeChange,
  onCloudPair,
  onCloudUnpair,
  onOpenGuide,
  deviceDisplayName = '',
  onRenameDevice,
}) => {
  const [deviceNameDraft, setDeviceNameDraft] = useState(deviceDisplayName);
  const [deviceNameSaving, setDeviceNameSaving] = useState(false);
  const [deviceNameMsg, setDeviceNameMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setDeviceNameDraft(deviceDisplayName);
  }, [deviceDisplayName]);
  const [techMode, setTechMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('shh-tech-mode') === '1';
    } catch {
      return false;
    }
  });
  const [tab, setTab] = useState<AdminTab>('zones');
  useEffect(() => {
    try {
      localStorage.setItem('shh-tech-mode', techMode ? '1' : '0');
    } catch {
      // ignore
    }
    if (!techMode && (tab === 'algo' || tab === 'sim')) {
      setTab('zones');
    }
  }, [techMode, tab]);
  const [paramDraft, setParamDraft] = useState<Record<string, string>>({});
  const [paramError, setParamError] = useState<string | null>(null);
  const [openParamInfo, setOpenParamInfo] = useState<string | null>(null);
  const [coordsDraft, setCoordsDraft] = useState<string | null>(null);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityLookupMsg, setCityLookupMsg] = useState<string | null>(null);
  const coordsDirty = coordsDraft !== null && coordsDraft.trim() !== state.weather.coords;

  const handleCitySearch = async () => {
    const q = cityQuery.trim();
    if (q.length < 2) {
      setCityLookupMsg('Introduceți minim 2 caractere.');
      return;
    }
    setCityLookupMsg('Caut...');
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=ro`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (!res.ok) throw new Error('HTTP');
      const data = (await res.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const hit = data.results?.[0];
      if (!hit) {
        setCityLookupMsg(`Orașul „${q}” nu a fost găsit.`);
        return;
      }
      setCoordsDraft(`${hit.latitude.toFixed(4)},${hit.longitude.toFixed(4)}`);
      setCityLookupMsg(`Găsit: ${hit.name}${hit.country ? `, ${hit.country}` : ''}`);
    } catch {
      setCityLookupMsg('Eroare la căutarea orașului.');
    }
  };
  const [batteryHistory, setBatteryHistory] = useState<BleBatteryRecord[]>([]);
  const [billingDay, setBillingDay] = useState<number>(() => {
    const remote = Number(state.params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) return remote;
    try {
      const saved = Number(localStorage.getItem('shh-billing-day'));
      return Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1;
    } catch {
      return 1;
    }
  });
  useEffect(() => {
    const remote = Number(state.params.gasBillingDay);
    if (Number.isFinite(remote) && remote >= 1 && remote <= 28) {
      setBillingDay(remote);
      try {
        localStorage.setItem('shh-billing-day', String(remote));
      } catch {
        // ignore
      }
    }
  }, [state.params.gasBillingDay]);
  const [importText, setImportText] = useState('');
  const [importReport, setImportReport] = useState<{
    ok: boolean;
    error?: string;
    applied: string[];
    skipped: Array<{ name: string; reason: string }>;
  } | null>(null);
  const [scanningBle, setScanningBle] = useState(false);
  const [bleTypeFilter, setBleTypeFilter] = useState<'all' | 'open' | 'mi3mini' | 'mi_other'>('all');
  const [bindkeyMacs, setBindkeyMacs] = useState<string[]>([]);
  const [bindkeyMax, setBindkeyMax] = useState<number>(12);
  const [showBindkeyPanel, setShowBindkeyPanel] = useState(false);
  const [bkMac, setBkMac] = useState('');
  const [bkModelType, setBkModelType] = useState<'mini3' | 'mi2' | 'other'>('mini3');
  const [bkKey, setBkKey] = useState('');
  const [bkBatch, setBkBatch] = useState('');
  const [bkBusy, setBkBusy] = useState(false);
  const [bkMsg, setBkMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [auditSource, setAuditSource] = useState<'server' | 'hardware'>(() =>
    isCloudMode ? 'server' : 'hardware',
  );
  const [auditCat, setAuditCat] = useState<string>('all');
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditErr, setAuditErr] = useState<string | null>(null);
  const [serverAuditRows, setServerAuditRows] = useState<CloudAuditEvent[]>([]);
  const [hwLogRows, setHwLogRows] = useState<HardwareLogEntry[]>([]);
  const [hwStoredCount, setHwStoredCount] = useState<number>(0);
  const [hwFallbackMsg, setHwFallbackMsg] = useState<string | null>(null);
  const [oldPass, setOldPass] = useState('');
  const [newPass1, setNewPass1] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [passMsg, setPassMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [passBusy, setPassBusy] = useState(false);
  const [lanLockEnabled, setLanLockEnabled] = useState(false);
  const [lanLockBusy, setLanLockBusy] = useState(false);
  const [showLanPassForm, setShowLanPassForm] = useState(false);
  const [lanNewPass, setLanNewPass] = useState('');
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [rebootConfirm, setRebootConfirm] = useState(false);
  const [rebootBusy, setRebootBusy] = useState(false);
  const [factoryStep, setFactoryStep] = useState<0 | 1 | 2>(0);
  const [factoryBusy, setFactoryBusy] = useState(false);
  const [factoryMsg, setFactoryMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dataResetStep, setDataResetStep] = useState<0 | 1>(0);
  const [dataResetBusy, setDataResetBusy] = useState(false);
  const [dataResetMsg, setDataResetMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isCloudMode) setAuditSource('hardware');
  }, [isCloudMode]);

  useEffect(() => {
    if (!liveMode || isCloudMode) return;
    let cancelled = false;
    (async () => {
      try {
        const headers: Record<string, string> = { 'X-Requested-With': 'fetch' };
        const saved = localStorage.getItem('sh_admin_pass_v2');
        if (saved) headers['X-SH-Pass'] = saved;
        const r = await fetch('api/auth/verify', { headers });
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled && typeof d?.lanAuthEnabled === 'boolean') {
          setLanLockEnabled(d.lanAuthEnabled);
        }
      } catch {
        // ignore network hiccup
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liveMode, isCloudMode]);

  const loadAuditData = async (srcOverride?: 'server' | 'hardware', catOverride?: string) => {
    const src = srcOverride ?? auditSource;
    const cat = catOverride ?? auditCat;
    setAuditBusy(true);
    setAuditErr(null);
    setHwFallbackMsg(null);
    try {
      if (src === 'server') {
        if (!isCloudMode || !cloudDeviceId) {
          setServerAuditRows([]);
          return;
        }
        const rows = await cloudFetchDeviceAudit(cloudDeviceId, { limit: 200, category: cat });
        setServerAuditRows(rows);
      } else {
        if (!liveMode) {
          setHwLogRows([]);
          setHwStoredCount(0);
          return;
        }
        const res = await fetchHardwareEventLog(isCloudMode ? 40 : 300);
        setHwLogRows(Array.isArray(res.events) ? res.events : []);
        setHwStoredCount(Number(res.stored ?? 0) + Number(res.queued ?? 0));
      }
    } catch (err) {
      if (src === 'hardware' && isCloudMode) {
        setHwLogRows([]);
        setHwFallbackMsg('Jurnalul hardware complet necesită actualizarea plăcii. Mai jos apar evenimentele recente.');
      } else {
        setAuditErr(err instanceof Error ? err.message : 'Nu am putut încărca jurnalul.');
      }
    } finally {
      setAuditBusy(false);
    }
  };

  useEffect(() => {
    if (tab !== 'audit') return;
    void loadAuditData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, auditSource, auditCat, isCloudMode, cloudDeviceId, liveMode]);

  const handleParamSave = (key: keyof SystemParams) => {
    const raw = paramDraft[key];
    if (raw === undefined) return;
    const parsed = Number(raw.replace(',', '.'));
    const check = validateNumericParam(key, parsed);
    if (!check.ok) {
      setParamError(check.error ?? 'Valoare în afara limitelor.');
      return;
    }
    const spec = PARAM_SPECS.find((p) => p.key === key);
    let num = parsed;
    if (spec && spec.step > 0) {
      const decimals = spec.step < 1 ? Math.max(0, Math.ceil(-Math.log10(spec.step))) : 0;
      const snapped = Number((Math.round(parsed / spec.step) * spec.step).toFixed(decimals));
      if (snapped >= spec.min && snapped <= spec.max) {
        num = snapped;
      }
    }
    const res = onUpdateParam(key, num);
    if (!res.ok) {
      setParamError(res.error ?? 'Eroare la salvare.');
      return;
    }
    setParamError(null);
    setParamDraft((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleExportDownload = () => {
    const data = JSON.stringify(buildConfigExport(state), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    a.href = url;
    a.download = `smart-home-config-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadExportIntoEditor = () => {
    setImportText(JSON.stringify(buildConfigExport(state), null, 2));
    setImportReport(null);
  };

  const handleRunImport = () => {
    const report = onImportConfig(importText);
    setImportReport(report);
  };

  const downloadBlobFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAudit = (fmt: 'csv' | 'json') => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    if (auditSource === 'server' && isCloudMode && cloudDeviceId) {
      const url = cloudDeviceAuditExportUrl(cloudDeviceId, fmt, auditCat);
      window.open(url, fmt === 'json' ? '_blank' : '_self', 'noopener');
      return;
    }
    const formatted = hwLogRows.map((e) => {
      const f = formatHardwareLogEntry(e, state.zones);
      return {
        timestamp: f.timeLabel,
        category: f.category,
        type: e.type,
        zone: e.zone > 0 ? `Z${e.zone}` : '',
        summary: f.summary,
        detail: f.detail,
        reason: e.reason,
        boiler: e.boiler ? 'ON' : 'OFF',
      };
    });
    if (fmt === 'json') {
      downloadBlobFile(
        JSON.stringify({ exportedAt: new Date().toISOString(), stored: hwStoredCount, events: formatted }, null, 2),
        `jurnal-hardware-${stamp}.json`,
        'application/json;charset=utf-8',
      );
    } else {
      const csv = buildAuditCsv(formatted, ['timestamp', 'category', 'type', 'zone', 'summary', 'detail', 'reason', 'boiler']);
      downloadBlobFile(csv, `jurnal-hardware-${stamp}.csv`, 'text/csv;charset=utf-8');
    }
  };

  const isBleScanning = !cloudOffline && (Boolean(state.bleSearching) || scanningBle);

  const triggerBleScan = () => {
    setScanningBle(true);
    onScanBle();
    // Clear optimistic launch flag once state.bleSearching catches up (or safety cap 4s if offline)
    setTimeout(() => setScanningBle(false), 4000);
  };

  const handleAssignSensorToZone = (mac: string, targetZoneIdStr: string) => {
    const upper = mac.toUpperCase();
    const currentZone = state.zones.find((z) => z.sensorMac.toUpperCase() === upper);
    if (!targetZoneIdStr) {
      if (currentZone) {
        onUpdateZoneConfig(currentZone.id, { sensorMac: '' });
      }
      return;
    }
    const targetZoneId = Number(targetZoneIdStr);
    if (!Number.isFinite(targetZoneId) || targetZoneId <= 0) return;
    if (currentZone && currentZone.id !== targetZoneId) {
      onUpdateZoneConfig(currentZone.id, { sensorMac: '' });
    }
    onUpdateZoneConfig(targetZoneId, { sensorMac: mac });
  };

  const renderBleScanBanner = () => {
    if (!isBleScanning) return null;
    const rem = Math.max(0, Math.round(state.bleSearchRemainingSec ?? 0));
    const mm = Math.floor(rem / 60);
    const ss = String(rem % 60).padStart(2, '0');
    return (
      <div
        role="status"
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
        style={{ background: 'var(--elev)', borderColor: 'var(--frost)', color: 'var(--fg)' }}
        data-testid="ble-scan-banner"
      >
        <div className="flex min-w-0 items-center gap-2">
          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--frost)' }} aria-hidden="true" />
          <span className="leading-snug">
            {techMode ? (
              <>
                <strong>Scanare pasivă BLE activă</strong>
                {rem > 0 ? ` (${mm}:${ss})` : ''} — PVVX/BTHome apar în 15–60s, Xiaomi Mi3 Mini la 2–5 min. Lista se actualizează automat.
              </>
            ) : (
              <>
                <strong>Scanare senzori activă</strong>
                {rem > 0 ? ` (${mm}:${ss})` : ''} — senzorii noi apar în 15–60s (unele modele în 2–5 min). Lista se actualizează automat.
              </>
            )}
          </span>
        </div>
        {onStopBleScan && (
          <button
            type="button"
            onClick={onStopBleScan}
            className="shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            Oprește
          </button>
        )}
      </div>
    );
  };

  const refreshBindkeys = async () => {
    if (!liveMode) return;
    try {
      const res = await fetchBleBindkeys();
      setBindkeyMacs(res.keys);
      setBindkeyMax(res.max);
    } catch {
      // ignore transient error
    }
  };

  const handleQuickKeyClick = (mac: string, s: BleSensorInfo) => {
    setBkMac(mac.toUpperCase());
    setBkKey('');
    setBkModelType(isMi3Mini(s) ? 'mini3' : s.productId === 0x055b ? 'mi2' : 'other');
    setBkMsg(null);
    setShowBindkeyPanel(true);
  };

  const handleSaveSingleBindkey = async () => {
    const mac = bkMac.trim().toUpperCase();
    const key = bkKey.trim().toLowerCase();
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) {
      setBkMsg({ ok: false, text: 'MAC invalid (format AA:BB:CC:DD:EE:FF).' });
      return;
    }
    if (!/^[0-9a-f]{32}$/.test(key)) {
      setBkMsg({ ok: false, text: 'Cheia trebuie să aibă exact 32 caractere hexadecimale.' });
      return;
    }
    if (!liveMode) {
      setBindkeyMacs((prev) => (prev.includes(mac) ? prev : [...prev, mac]));
      setBkKey('');
      setBkMsg({ ok: true, text: `Salvat demo pentru ${mac}.` });
      return;
    }
    setBkBusy(true);
    setBkMsg(null);
    try {
      await saveBleBindkey(mac, key);
      setBkKey('');
      setBkMsg({
        ok: true,
        text: techMode
          ? `Cheie salvată pentru ${mac}. Scanarea BLE este pornită.`
          : `Cheie salvată pentru ${mac}. Scanarea senzorilor este pornită.`,
      });
      await refreshBindkeys();
      onScanBle();
    } catch (err) {
      setBkMsg({ ok: false, text: err instanceof Error ? err.message : 'Eroare la salvare cheie.' });
    } finally {
      setBkBusy(false);
    }
  };

  const handleDeleteBindkey = async (mac: string) => {
    if (!liveMode) {
      setBindkeyMacs((prev) => prev.filter((m) => m !== mac));
      setBkMsg({ ok: true, text: `Șters demo pentru ${mac}.` });
      return;
    }
    setBkBusy(true);
    setBkMsg(null);
    try {
      await saveBleBindkey(mac, '');
      setBkMsg({ ok: true, text: `Cheie ștearsă pentru ${mac}.` });
      await refreshBindkeys();
    } catch (err) {
      setBkMsg({ ok: false, text: err instanceof Error ? err.message : 'Eroare la ștergere cheie.' });
    } finally {
      setBkBusy(false);
    }
  };

  const handleImportBindkeys = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(bkBatch.trim());
    } catch {
      setBkMsg({ ok: false, text: 'JSON invalid. Format așteptat: {"AA:BB:...": "32hex"}.' });
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setBkMsg({ ok: false, text: 'JSON trebuie să fie un obiect MAC -> cheie hex.' });
      return;
    }
    const cleanMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      cleanMap[k.trim().toUpperCase()] = String(v ?? '').trim().toLowerCase();
    }
    if (!liveMode) {
      const macs = Object.keys(cleanMap).filter((m) => /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(m));
      setBindkeyMacs((prev) => Array.from(new Set([...prev, ...macs])));
      setBkMsg({ ok: true, text: `Import demo: ${macs.length} chei.` });
      return;
    }
    setBkBusy(true);
    setBkMsg(null);
    try {
      const res = await importBleBindkeysJson(cleanMap);
      setBkMsg({
        ok: true,
        text: `Importate ${res.imported} chei (omise: ${res.skipped}, total: ${res.total}).`,
      });
      await refreshBindkeys();
      onScanBle();
    } catch (err) {
      setBkMsg({ ok: false, text: err instanceof Error ? err.message : 'Eroare la import chei.' });
    } finally {
      setBkBusy(false);
    }
  };

  const filteredBleSensors = state.bleSensors.filter((s) => {
    if (bleTypeFilter === 'all') return true;
    if (bleTypeFilter === 'open') return s.protocol === 'pvvx' || s.protocol === 'bthome2' || (!s.protocol && !s.encrypted);
    if (bleTypeFilter === 'mi3mini') return isMi3Mini(s);
    if (bleTypeFilter === 'mi_other') return s.protocol === 'mibeacon' && !isMi3Mini(s);
    return true;
  });

  useEffect(() => {
    if (tab !== 'ble') return;
    if (!liveMode) {
      // Demo synthetic 12-month battery trend for local simulator
      const now = new Date();
      const demo: BleBatteryRecord[] = [];
      state.bleSensors.forEach((s, idx) => {
        for (let m = 11; m >= 0; m--) {
          const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          const pct = Math.min(100, Math.max(12, Math.round(s.bat + m * (1.2 + idx * 0.3))));
          demo.push({ mac: s.mac, month: ym, pct });
        }
      });
      setBatteryHistory(demo);
      return;
    }
    let cancelled = false;
    void fetchBleBatteryHistory()
      .then((recs) => {
        if (!cancelled) setBatteryHistory(recs);
      })
      .catch(() => {
        // ignore transient offline
      });
    void fetchBleBindkeys()
      .then((res) => {
        if (!cancelled) {
          setBindkeyMacs(res.keys);
          setBindkeyMax(res.max);
        }
      })
      .catch(() => {
        // ignore if board runs older firmware
      });
    return () => {
      cancelled = true;
    };
  }, [tab, liveMode, state.bleSensors]);

  const allTabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode; simOnly?: boolean; techOnly?: boolean }> = [
    { id: 'zones', label: techMode ? 'Zone & Parametri' : 'Camere & Casă', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'algo', label: 'Algoritmi & Calibrare', icon: <LineChart className="h-3.5 w-3.5" />, techOnly: true },
    { id: 'ble', label: techMode ? 'Senzori BLE & Relee' : 'Senzori Wireless', icon: <Bluetooth className="h-3.5 w-3.5" /> },
    { id: 'sim', label: 'Simulare & Defecte', icon: <Cpu className="h-3.5 w-3.5" />, simOnly: true, techOnly: true },
    { id: 'audit', label: 'Jurnal & Audit', icon: <FileText className="h-3.5 w-3.5" /> },
  ];
  const tabs = allTabs.filter((t) => (!t.simOnly || !liveMode) && (!t.techOnly || techMode));

  const [settingsQuery, setSettingsQuery] = useState('');
  const normalizeSearch = (s: string) =>
    s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const settingsIndex: Array<{
    id: string;
    label: string;
    keywords: string;
    tab: AdminTab;
    matchText: string;
    inputId?: string;
    techOnly?: boolean;
    simOnly?: boolean;
  }> = [
    { id: 'theme', label: 'Aspect & Temă vizuală', keywords: 'tema culoare dark light mod intunecat deschis aspect', tab: 'zones', matchText: 'Aspect' },
    { id: 'device-name', label: 'Nume locuință / placă', keywords: 'nume placa locatie casa olari redenumeste denumire titlu header', tab: 'zones', matchText: 'Nume locuință', inputId: 'sh-device-name-input' },
    { id: 'zones', label: 'Camere, zone & offset senzori', keywords: 'camera zona relee offset calibrare sterge adauga redenumeste canal', tab: 'zones', matchText: 'Camere' },
    { id: 'window', label: 'Detecție fereastră / geam deschis', keywords: 'fereastra ferestre geam aerisire window prag scadere pauza', tab: 'zones', matchText: 'Siguranță', inputId: 'param-windowThreshold' },
    { id: 'gas', label: 'Gaze & facturare', keywords: 'gaz facturare ziua pret lei m3 putere centrala contor billing', tab: 'zones', matchText: 'Gaze' },
    { id: 'safety', label: 'Protecție îngheț, pompă & siguranță', keywords: 'inghet frost siguranta interlock overrun centrala pauza minim arzator pompa releu 4 bypass', tab: 'zones', matchText: 'Siguranță' },
    { id: 'cloud', label: 'Acces de la distanță (Cloud)', keywords: 'cloud remote mysmarthome pairing partajare wifi conexiune', tab: 'zones', matchText: 'Cloud' },
    { id: 'backup', label: 'Backup, export/import, OTA & restart', keywords: 'backup export import json ota firmware actualizare update restart reboot reset fabrica wifi parola', tab: 'zones', matchText: 'Dispozitiv' },
    { id: 'location', label: 'Locație meteo & ora sistem', keywords: 'locatie oras meteo open-meteo coordonate fus orar ceas', tab: 'zones', matchText: 'Locație' },
    { id: 'algo', label: 'Algoritmi & calibrare TPI', keywords: 'algoritm tpi calibrare coeficient inertia curba grafic histerezis', tab: 'algo', matchText: 'Algoritm', techOnly: true },
    { id: 'ble', label: 'Senzori wireless BLE & baterie', keywords: 'ble xiaomi senzor wireless bindkey mac baterie semnal rssi adauga', tab: 'ble', matchText: 'Senzori' },
    { id: 'ble-rf', label: 'Parametri senzori BLE & RF 433 MHz', keywords: 'rf 433 mhz timeout pierdere senzor comunicatie heartbeat', tab: 'ble', matchText: 'Parametri Senzori', techOnly: true },
    { id: 'battery', label: 'Istoric baterie senzori', keywords: 'baterie voltaj istoric grafic descarcare', tab: 'ble', matchText: 'baterie' },
    { id: 'resources', label: 'Resurse Sistem (RAM, Stack & Partiții Flash)', keywords: 'resurse ram heap stack flash partitii memorie littlefs ota', tab: 'audit', matchText: 'Resurse Sistem', techOnly: true },
    { id: 'audit', label: 'Jurnal & Audit', keywords: 'jurnal audit log evenimente csv export istoric erori dtc', tab: 'audit', matchText: 'Audit' },
    { id: 'sim', label: 'Simulator fizic & defecte', keywords: 'simulator defect fault inject test', tab: 'sim', matchText: 'Simulator', techOnly: true, simOnly: true },
    ...PARAM_SPECS.map((spec) => {
      const bleKeys: ReadonlyArray<keyof SystemParams> = ['sensorTimeout', 'hbInterval'];
      const isBle = bleKeys.includes(spec.key);
      const isBasic =
        spec.key === 'windowThreshold' ||
        spec.key === 'windowFloorPauseMin' ||
        spec.key === 'frostTemp' ||
        spec.key === 'gasPrice';
      return {
        id: `param-${spec.key}`,
        label: spec.label,
        keywords: `${spec.key} ${spec.description} ${spec.unit}`,
        tab: (isBle ? 'ble' : 'zones') as AdminTab,
        matchText: spec.label,
        inputId: `param-${spec.key}`,
        techOnly: !isBasic,
      };
    }),
  ];
  const qNorm = normalizeSearch(settingsQuery.trim());
  const searchMatches = qNorm
    ? settingsIndex
        .filter((item) => !item.simOnly || !liveMode)
        .filter((item) => normalizeSearch(`${item.label} ${item.keywords}`).includes(qNorm))
        .slice(0, 8)
    : [];
  const jumpToSetting = (item: (typeof settingsIndex)[number]) => {
    if (item.techOnly && !techMode) setTechMode(true);
    setTab(item.tab);
    setSettingsQuery('');
    window.setTimeout(() => {
      const inputEl = item.inputId ? document.getElementById(item.inputId) : null;
      if (inputEl instanceof HTMLElement) {
        inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        inputEl.focus();
        const box = inputEl.closest('div.rounded-2xl') as HTMLElement | null;
        if (box) {
          const prevShadow = box.style.boxShadow;
          box.style.boxShadow = '0 0 0 2px var(--tint)';
          window.setTimeout(() => {
            box.style.boxShadow = prevShadow;
          }, 1600);
        }
        return;
      }
      const needle = normalizeSearch(item.matchText);
      const headings = Array.from(document.querySelectorAll('section, h2, h3'));
      const target =
        headings.find((el) => el.tagName === 'H2' && normalizeSearch(el.textContent ?? '').includes(needle)) ??
        headings.find((el) => normalizeSearch(el.getAttribute('aria-label') ?? '').includes(needle));
      const card = target?.closest('section') ?? target;
      if (card instanceof HTMLElement) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const prevShadow = card.style.boxShadow;
        card.style.boxShadow = '0 0 0 2px var(--tint)';
        window.setTimeout(() => {
          card.style.boxShadow = prevShadow;
        }, 1600);
      }
    }, 90);
  };

  const availableChannels = RELAY_CHANNELS.slice(0, state.boardRelayCount);
  const canAddZone = state.zones.length < state.boardRelayCount;

  const renderParamGrid = (keys: ReadonlyArray<keyof SystemParams>) => (
    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
      {PARAM_SPECS.filter((spec) => keys.includes(spec.key)).map((spec) => {
        const currentVal = state.params[spec.key] as number;
        const draftVal = paramDraft[spec.key] ?? String(currentVal);
        const dirty = paramDraft[spec.key] !== undefined && Number(draftVal) !== currentVal;

        return (
          <div
            key={spec.key}
            className="flex flex-col justify-between gap-2 rounded-2xl border p-3"
            style={{
              background: 'var(--elev)',
              borderColor: dirty ? 'var(--heat)' : 'var(--border)',
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <label htmlFor={`param-${spec.key}`} className="text-xs font-bold">
                    {spec.label}
                  </label>
                  <button
                    type="button"
                    aria-label={`Detalii pentru ${spec.label}`}
                    aria-expanded={openParamInfo === spec.key}
                    onClick={() => setOpenParamInfo((cur) => (cur === spec.key ? null : spec.key))}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                    style={{ color: openParamInfo === spec.key ? 'var(--tint)' : 'var(--muted)' }}
                  >
                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {spec.safetyCritical && (
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase"
                    style={{ background: 'var(--surface)', color: 'var(--warn)' }}
                  >
                    Siguranță
                  </span>
                )}
              </div>
              {openParamInfo === spec.key && (
                <div
                  className="mt-1.5 rounded-lg border px-2.5 py-2 text-[11px] leading-snug"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                    color: 'var(--fg)',
                  }}
                >
                  {spec.description}
                  <div className="mt-1 font-mono-tabular text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    Interval: {spec.min}–{spec.max} {spec.unit} · Implicit: {spec.defaultValue} {spec.unit}
                  </div>
                </div>
              )}
              {openParamInfo !== spec.key && (
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  {spec.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="font-mono-tabular whitespace-nowrap text-[11px]" style={{ color: 'var(--muted)' }}>
                {spec.min}–{spec.max} {spec.unit}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  id={`param-${spec.key}`}
                  type="number"
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={draftVal}
                  onChange={(e) => {
                    setParamDraft((prev) => ({ ...prev, [spec.key]: e.target.value }));
                    setParamError(null);
                  }}
                  className="font-mono-tabular w-20 rounded-lg border px-2 py-1.5 text-right text-xs font-bold sm:w-24"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => handleParamSave(spec.key)}
                  className="sh-spring-tap min-h-[36px] shrink-0 rounded-[10px] px-3 py-1 text-xs font-semibold transition-opacity disabled:opacity-40"
                  style={
                    dirty
                      ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                      : { background: 'var(--surface)', color: 'var(--muted)', border: '1px solid var(--border)' }
                  }
                >
                  Aplică
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderSwitch = (sw: {
    key: 'boilerLinkHeartbeat' | 'openLoopBypass' | 'pumpControlEnabled' | 'boilerRelayWired';
    label: string;
    val: boolean;
    disabled?: boolean;
    hint?: string;
  }) => (
    <button
      key={sw.key}
      type="button"
      role="switch"
      aria-checked={sw.val}
      disabled={sw.disabled}
      onClick={() => onUpdateParam(sw.key, !sw.val)}
      className="flex items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
      style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
    >
      <span className="flex flex-col">
        <span>{sw.label}</span>
        {sw.hint && (
          <span className="mt-0.5 text-[10.5px] font-normal" style={{ color: 'var(--muted)' }}>
            {sw.hint}
          </span>
        )}
      </span>
      <span
        className="font-mono-tabular shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold"
        style={
          sw.val
            ? { background: 'var(--ok)', color: 'var(--ok-fg)' }
            : { background: 'var(--surface)', color: 'var(--muted)' }
        }
      >
        {sw.val ? 'ACTIV' : 'OPRIT'}
      </span>
    </button>
  );

  const renderBatteryChart = () => {
    // Group monthly records by MAC and sort months chronologically
    const allMonths = Array.from(new Set(batteryHistory.map((r) => r.month))).sort();
    const byMac = new Map<string, Map<string, number>>();
    for (const r of batteryHistory) {
      if (!byMac.has(r.mac)) byMac.set(r.mac, new Map());
      byMac.get(r.mac)!.set(r.month, r.pct);
    }
    const series = Array.from(byMac.entries()).map(([mac, map], idx) => {
      const zone = state.zones.find((z) => z.sensorMac.toUpperCase() === mac.toUpperCase());
      const ble = state.bleSensors.find((s) => s.mac.toUpperCase() === mac.toUpperCase());
      const shortMac = mac.replace(/:/g, '').slice(-4);
      const label = zone ? `${zone.name} (${shortMac})` : ble ? `${ble.name} (${shortMac})` : `BLE-${shortMac}`;
      return { mac, label, color: ZONE_CHART_COLORS[idx % ZONE_CHART_COLORS.length], map };
    });

    const W = 560;
    const H = 176;
    const padL = 36;
    const padR = 12;
    const padT = 12;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const yOf = (pct: number) => padT + ((100 - Math.min(100, Math.max(0, pct))) / 100) * plotH;
    const xOf = (i: number) => (allMonths.length <= 1 ? padL + plotW / 2 : padL + (i / (allMonths.length - 1)) * plotW);

    return (
      <section
        className="sh-card p-5 lg:col-span-2"
        aria-label={techMode ? 'Istoric baterie senzori BLE' : 'Istoric baterie senzori'}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Battery className="h-4 w-4" style={{ color: 'var(--ok)' }} aria-hidden="true" />
              <span>
                {techMode
                  ? 'Istoric baterie senzori BLE (1 dată / lună · max 36 luni)'
                  : 'Istoric baterie senzori (1 dată / lună · max 36 luni)'}
              </span>
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              {techMode
              ? 'Evoluția lunară salvată în flash pentru fiecare senzor Xiaomi BLE. Prag avertizare baterie slabă: 20%.'
              : 'Evoluția lunară a bateriei pentru fiecare senzor wireless. Prag avertizare baterie slabă: 20%.'}
            </p>
          </div>
        </div>

        {allMonths.length === 0 ? (
          <div
            className="mt-4 rounded-xl border p-4 text-center text-xs"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
          >
            Încă nu există eșantioane lunare salvate. Primul eșantion se înregistrează automat după sincronizarea orei și recepția senzorilor{techMode ? ' BLE' : ' wireless'}.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto max-h-[210px] w-full min-w-[400px] sm:min-w-0 overflow-visible" role="img" aria-label={techMode ? 'Grafic evoluție baterie senzori BLE' : 'Grafic evoluție baterie senzori'}>
              {[100, 60, 20, 0].map((v) => {
                const y = yOf(v);
                return (
                  <g key={v}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={W - padR}
                      y2={y}
                      stroke={v === 20 ? 'var(--warn)' : 'var(--border)'}
                      strokeDasharray={v === 20 ? '4 4' : '2 3'}
                      strokeOpacity={v === 20 ? 0.75 : 0.6}
                    />
                    <text
                      x={padL - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10"
                      fill={v === 20 ? 'var(--warn)' : 'var(--muted)'}
                      className="font-mono-tabular"
                    >
                      {v}%
                    </text>
                  </g>
                );
              })}

              {allMonths.map((mo, i) => {
                const step = Math.max(1, Math.ceil(allMonths.length / 8));
                if (i % step !== 0 && i !== allMonths.length - 1) return null;
                const [yr, m] = mo.split('-');
                return (
                  <text
                    key={mo}
                    x={xOf(i)}
                    y={H - 8}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--muted)"
                    className="font-mono-tabular"
                  >
                    {m}.{yr?.slice(2)}
                  </text>
                );
              })}

              {series.map((s) => {
                const pts = allMonths
                  .map((m, i) => {
                    const v = s.map.get(m);
                    return v !== undefined ? { x: xOf(i), y: yOf(v), v, m } : null;
                  })
                  .filter((p): p is { x: number; y: number; v: number; m: string } => p !== null);
                const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
                return (
                  <g key={s.mac}>
                    {pts.length > 1 && (
                      <path d={d} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    )}
                    {pts.map((p) => (
                      <circle key={p.m} cx={p.x} cy={p.y} r="3.2" fill={s.color}>
                        <title>{`${s.label} · ${p.m}: ${p.v}%`}</title>
                      </circle>
                    ))}
                  </g>
                );
              })}
            </svg>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-[11px]" style={{ color: 'var(--muted)' }}>
              {series.map((s) => {
                const lastMonth = allMonths[allMonths.length - 1];
                const lastPct = s.map.get(lastMonth);
                return (
                  <span key={s.mac} className="inline-flex items-center gap-1.5 font-medium">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                    <span style={{ color: 'var(--fg)' }}>{s.label}</span>
                    {lastPct !== undefined && <span className="font-mono-tabular">({lastPct}%)</span>}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </section>
    );
  };

  const renderGasBillingCard = (includeHysteresis: boolean) => {
    const paramKeys: Array<keyof SystemParams> = includeHysteresis
      ? ['hysteresis', 'gasPrice', 'gasFlameRate']
      : ['gasPrice', 'gasFlameRate'];
    return (
      <section className="sh-card p-4" aria-label="Gaze și facturare">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold">Gaze &amp; Facturare</h2>
          {paramError && (
            <span role="alert" className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
              {paramError}
            </span>
          )}
        </div>

        <div className={`mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5 ${includeHysteresis ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
          {/* Zi facturare */}
          <div
            className="flex flex-col justify-between gap-2 rounded-xl border p-2 sm:p-2.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div>
              <div className="text-xs font-bold">Zi factură gaz</div>
              <div className="text-[10.5px]" style={{ color: 'var(--muted)' }}>Ziua lunară (1–28)</div>
            </div>
            <select
              aria-label="Ziua de facturare a gazului"
              value={billingDay}
              onChange={(e) => {
                const d = Number(e.target.value);
                setBillingDay(d);
                try {
                  localStorage.setItem('shh-billing-day', String(d));
                  window.dispatchEvent(new Event('shh-billing-day-change'));
                } catch {
                  // ignore
                }
                const res = onUpdateParam('gasBillingDay', d);
                if (!res.ok) setParamError(res.error ?? 'Valoare invalidă');
                else setParamError(null);
              }}
              className="font-mono-tabular w-full rounded-lg border px-2 py-1.5 text-xs font-bold"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d} style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                  Ziua {d}
                </option>
              ))}
            </select>
          </div>

          {PARAM_SPECS.filter((s) => paramKeys.includes(s.key)).map((spec) => {
            const currentVal = state.params[spec.key] as number;
            const draftVal = paramDraft[spec.key] ?? String(currentVal);
            const dirty = paramDraft[spec.key] !== undefined && Number(draftVal) !== currentVal;
            return (
              <div
                key={spec.key}
                className="flex flex-col justify-between gap-2 rounded-xl border p-2 sm:p-2.5"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <div className="text-xs font-bold">{spec.label}</div>
                    <button
                      type="button"
                      aria-label={`Detalii pentru ${spec.label}`}
                      aria-expanded={openParamInfo === `gas-${spec.key}`}
                      onClick={() => setOpenParamInfo((cur) => (cur === `gas-${spec.key}` ? null : `gas-${spec.key}`))}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                      style={{ color: openParamInfo === `gas-${spec.key}` ? 'var(--tint)' : 'var(--muted)' }}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--muted)' }}>
                    {spec.min}–{spec.max} {spec.unit}
                  </div>
                  {openParamInfo === `gas-${spec.key}` && (
                    <div
                      className="mt-1.5 rounded-lg border px-2 py-1.5 text-[11px] leading-snug"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                        color: 'var(--fg)',
                      }}
                    >
                      {spec.description}
                      <div className="mt-0.5 font-mono-tabular text-[10px]" style={{ color: 'var(--muted)' }}>
                        Implicit: {spec.defaultValue} {spec.unit}
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <input
                    type="number"
                    step={spec.step}
                    min={spec.min}
                    max={spec.max}
                    value={draftVal}
                    onChange={(e) => setParamDraft((prev) => ({ ...prev, [spec.key]: e.target.value }))}
                    aria-label={spec.label}
                    className="font-mono-tabular min-w-0 flex-1 rounded-lg border px-1.5 py-1.5 text-right text-xs font-bold sm:px-2"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  />
                  <button
                    type="button"
                    disabled={!dirty}
                    onClick={() => handleParamSave(spec.key)}
                    className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] font-bold disabled:opacity-40 sm:px-2.5"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    OK
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  if (!canManageDevice) {
    return (
      <div className="space-y-4">
        <div className="sh-card p-4">
          <h1 className="text-base font-semibold tracking-tight sm:text-lg">Preferințe Aplicație</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
            Acces invitat (Membru) · temperaturile și orarul se pot modifica din <strong>Panou</strong> și <strong>Program</strong>.
          </p>
        </div>
        {themeId && onThemeChange && (
          <section className="sh-card p-3.5" aria-label="Aspect și temă vizuală">
            <div className="flex items-center justify-between gap-2">
              <h2 className="min-w-0 text-sm font-bold"><AutoScrollText>Aspect &amp; Temă</AutoScrollText></h2>
              <span className="shrink-0 text-[11px]" style={{ color: 'var(--muted)' }}>
                Salvat pe dispozitiv
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {THEME_ORDER.map((id) => {
                const t = THEMES[id];
                const selected = id === themeId;
                const shortLabel = id === 'smartiva-dark' ? 'OLED' : t.label;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    title={t.label}
                    onClick={() => onThemeChange(id)}
                    className="sh-spring-tap flex min-h-[38px] min-w-0 items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-1.5 text-[11px] sm:justify-start sm:text-xs"
                    style={{
                      background: selected ? 'color-mix(in srgb, var(--tint) 14%, var(--elev))' : 'var(--elev)',
                      borderColor: selected ? 'var(--tint)' : 'var(--border)',
                      color: 'var(--fg)',
                      fontWeight: selected ? 700 : 600,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                      style={{
                        background: `linear-gradient(135deg, ${t.bg} 50%, ${t.surface} 50%)`,
                        borderColor: t.mode === 'light' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.24)',
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: id === 'meteo-live' ? t.tint : t.heat }}
                      />
                    </span>
                    <AutoScrollText>{shortLabel}</AutoScrollText>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <section className="sh-card p-4" aria-label="Permisiuni administrare">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
            Configurarea senzorilor, a releelor, actualizările software și resetarea datelor sunt rezervate proprietarului sau instalatorului acestui controler.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <div className="sh-card flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-nowrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold tracking-tight sm:text-lg">
              <AutoScrollText>{techMode ? 'Setări & Inginerie Controler' : 'Setări Sistem'}</AutoScrollText>
            </h1>
            <AutoScrollText as="p" className="text-[11px] sm:text-xs" style={{ color: 'var(--muted)' }}>
              {techMode
                ? `FW v${state.firmwareVersion} · Placă ${state.boardRelayCount} relee · ${state.zones.length} ${state.zones.length === 1 ? 'zonă configurată' : 'zone configurate'}`
                : `${state.zones.length} ${state.zones.length === 1 ? 'cameră' : 'camere'} · v${state.firmwareVersion}`}
            </AutoScrollText>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenGuide && (
              <button
                type="button"
                onClick={onOpenGuide}
                aria-label="Deschide ghidul de utilizare"
                title="Ghid de utilizare"
                className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Ghid</span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={techMode}
              onClick={() => setTechMode((v) => !v)}
              className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap"
              style={
                techMode
                  ? { background: 'var(--warn)', borderColor: 'transparent', color: 'var(--warn-fg)' }
                  : { background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }
              }
            >
              <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Mod Tehnic</span>
            </button>
          </div>
        </div>
        <div
          role="tablist"
          aria-label="Secțiuni setări"
          className={`grid w-full grid-cols-2 gap-1 rounded-xl border p-1 ${techMode ? 'sm:grid-cols-3 lg:flex lg:w-auto lg:flex-wrap lg:items-center' : 'lg:flex lg:w-auto lg:items-center'}`}
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors sm:text-xs lg:justify-start lg:px-3"
                style={
                  active
                    ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                    : { color: 'var(--muted)' }
                }
              >
                <span className="shrink-0">{t.icon}</span>
                <span className="text-center leading-tight lg:text-left">{t.label}</span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full lg:w-64 lg:shrink-0">
          <div
            className="flex min-h-[38px] items-center gap-2 rounded-xl border px-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
            <input
              type="text"
              value={settingsQuery}
              onChange={(e) => setSettingsQuery(e.target.value)}
              placeholder="Caută setare (ex. fereastră, gaz, RAM, OTA)…"
              aria-label="Caută în setări"
              className="w-full min-w-0 bg-transparent text-xs outline-none"
              style={{ color: 'var(--fg)' }}
            />
            {settingsQuery && (
              <button
                type="button"
                onClick={() => setSettingsQuery('')}
                aria-label="Șterge căutarea"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:opacity-80"
                style={{ color: 'var(--muted)' }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {qNorm && (
            <div
              className="absolute right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border p-1 shadow-lg"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              role="listbox"
              aria-label="Rezultate căutare setări"
            >
              {searchMatches.length > 0 ? (
                searchMatches.map((item) => {
                  const tabMeta = allTabs.find((t) => t.id === item.tab);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => jumpToSetting(item)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:opacity-85"
                      style={{ color: 'var(--fg)' }}
                    >
                      <AutoScrollText className="min-w-0 flex-1 font-semibold">{item.label}</AutoScrollText>
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                        style={{ background: 'var(--elev)', color: 'var(--muted)' }}
                      >
                        {tabMeta?.label ?? item.tab}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="px-2.5 py-2 text-xs" style={{ color: 'var(--muted)' }}>
                  Nicio setare găsită pentru „{settingsQuery}”.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* TAB 0: Dynamic Zone Configuration (2 / 4 / 6 / 8 relay boards) */}
      {tab === 'zones' && (
        <>
        {themeId && onThemeChange && (
          <section className="sh-card p-3.5" aria-label="Aspect și temă vizuală">
            <div className="flex items-center justify-between gap-2">
              <h2 className="min-w-0 text-sm font-bold"><AutoScrollText>Aspect &amp; Temă</AutoScrollText></h2>
              <span className="shrink-0 text-[11px]" style={{ color: 'var(--muted)' }}>
                Salvat pe dispozitiv
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {THEME_ORDER.map((id) => {
                const t = THEMES[id];
                const selected = id === themeId;
                const shortLabel = id === 'smartiva-dark' ? 'OLED' : t.label;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    title={t.label}
                    onClick={() => onThemeChange(id)}
                    className="sh-spring-tap flex min-h-[38px] min-w-0 items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-1.5 text-[11px] sm:justify-start sm:text-xs"
                    style={{
                      background: selected ? 'color-mix(in srgb, var(--tint) 14%, var(--elev))' : 'var(--elev)',
                      borderColor: selected ? 'var(--tint)' : 'var(--border)',
                      color: 'var(--fg)',
                      fontWeight: selected ? 700 : 600,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                      style={{
                        background: `linear-gradient(135deg, ${t.bg} 50%, ${t.surface} 50%)`,
                        borderColor: t.mode === 'light' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.24)',
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: id === 'meteo-live' ? t.tint : t.heat }}
                      />
                    </span>
                    <AutoScrollText>{shortLabel}</AutoScrollText>
                  </button>
                );
              })}
            </div>
          </section>
        )}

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
                      ? 'Adaugă o zonă nouă de încălzire'
                      : `Limita plăcii de ${state.boardRelayCount} relee a fost atinsă`
                  }
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Adaugă zonă ({state.zones.length}/{state.boardRelayCount})</span>
                </button>
              )}
            </div>
          </div>

          {renderBleScanBanner()}

          {/* Relay board capacity selector (simulator only; real board topology is fixed in firmware) */}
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

          {/* Configured zones list */}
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

                  {techMode && (
                  <div>
                    <label
                      htmlFor={`zone-relay-${z.id}`}
                      className="mb-1 block text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      Canal releu / GPIO
                    </label>
                    <select
                      id={`zone-relay-${z.id}`}
                      value={z.relayPin}
                      onChange={(e) => {
                        const nextPin = Number(e.target.value);
                        if (nextPin === z.relayPin) return;
                        const other = state.zones.find((o) => o.id !== z.id && o.relayPin === nextPin);
                        if (other && onSwapZoneRelays) {
                          onSwapZoneRelays(z.id, other.id);
                        } else {
                          onUpdateZoneConfig(z.id, { relayPin: nextPin });
                        }
                      }}
                      className="font-code w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--fg)',
                      }}
                    >
                      {availableChannels.map((ch) => {
                        const owner = state.zones.find((o) => o.id !== z.id && o.relayPin === ch.pin);
                        return (
                          <option
                            key={ch.pin}
                            value={ch.pin}
                            style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                          >
                            {owner ? `${ch.label} (⇄ Z${owner.id})` : ch.label}
                          </option>
                        );
                      })}
                    </select>
                    {onSwapZoneRelays && (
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

        <section className="sh-card mt-4 p-4 sm:p-5" aria-label="Locație meteo și protecție ferestre">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold">
                {techMode ? 'Locație Meteo, Ferestre & Protecții Hidraulice' : 'Locație Meteo & Protecție Ferestre'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                {techMode
                  ? 'Valorile din afara limitelor de siguranță sunt respinse automat fără a modifica configurația activă.'
                  : 'Stabilește localitatea pentru prognoză și pragurile pentru fereastră deschisă și anti-îngheț.'}
              </p>
            </div>
            {techMode && (
            <button
              type="button"
              onClick={() => {
                setParamDraft({});
                setParamError(null);
                onResetSafetyParams();
              }}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold sm:w-auto"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Valori implicite §6</span>
            </button>
            )}
          </div>

          {paramError && (
            <div
              role="alert"
              className="mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--danger)',
                color: 'var(--danger)',
              }}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{paramError}</span>
            </div>
          )}

          {/* Outdoor Weather Location (FR-9.2) */}
          <div
            className="mt-3.5 space-y-2.5 rounded-2xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1 text-xs font-bold">
                  {techMode ? 'Locație meteo (Open-Meteo · lat, lon)' : 'Locație meteo'}
                </div>
                {techMode ? (
                  <span
                    className="font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  >
                    <MapPin className="h-3 w-3 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                    <span>{state.weather.city || 'Activă'} · {state.weather.temp.toFixed(1)}°C</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-expanded={showManualCoords}
                    title="Apasă pentru editare manuală coordonate"
                    onClick={() => setShowManualCoords((v) => !v)}
                    className="sh-spring-tap font-mono-tabular inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
                    style={{ background: 'var(--surface)', borderColor: showManualCoords ? 'var(--tint)' : 'var(--border)', color: 'var(--fg)' }}
                  >
                    <MapPin className="h-3 w-3 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                    <span>{state.weather.city || 'Activă'} · {state.weather.temp.toFixed(1)}°C</span>
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                Temperatură exterioară, tendință +2 h și prognoză pe 4 zile.
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Caută oraș meteo"
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCitySearch();
                  }
                }}
                placeholder="Caută oraș (ex. Cluj)"
                className="min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                  color: 'var(--fg)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleCitySearch()}
                className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg border px-3 text-xs font-semibold"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                Caută
              </button>
              {typeof window !== 'undefined' && window.isSecureContext && 'geolocation' in navigator && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        setCoordsDraft(`${pos.coords.latitude.toFixed(4)},${pos.coords.longitude.toFixed(4)}`);
                        setCityLookupMsg('Coordonate GPS preluate');
                      },
                      () => {
                        setCityLookupMsg('GPS indisponibil; folosiți căutarea după oraș.');
                      },
                      { timeout: 5000 },
                    );
                  }}
                  className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg border px-3 text-xs font-semibold"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  GPS
                </button>
              )}
            </div>

            {!techMode && coordsDirty && !showManualCoords && (
              <div
                className="flex flex-col gap-2 rounded-xl border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                style={{ background: 'var(--surface)', borderColor: 'var(--tint)' }}
              >
                <span className="min-w-0 font-semibold" style={{ color: 'var(--fg)' }}>
                  {cityLookupMsg ?? `Coordonate noi: ${coordsDraft?.trim()}`}
                </span>
                <div className="flex shrink-0 items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const val = (coordsDraft ?? state.weather.coords).trim();
                      onSetLocation?.(val);
                      setCoordsDraft(null);
                      setCityLookupMsg(null);
                    }}
                    className="sh-spring-tap min-h-[32px] rounded-lg px-3 text-xs font-bold"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    Salvează locația
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCoordsDraft(null);
                      setCityLookupMsg(null);
                    }}
                    className="sh-spring-tap min-h-[32px] rounded-lg border px-2.5 text-xs font-semibold"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
                  >
                    Anulează
                  </button>
                </div>
              </div>
            )}

            {(techMode || showManualCoords) && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="Coordonate locație meteo (lat,lon)"
                  value={coordsDraft ?? state.weather.coords}
                  onChange={(e) => setCoordsDraft(e.target.value)}
                  placeholder="44.43,26.10"
                  className="font-mono-tabular min-h-[36px] min-w-0 flex-1 rounded-lg border px-2.5 text-xs font-bold"
                  style={{
                    background: 'var(--surface)',
                    borderColor: coordsDirty ? 'var(--tint)' : 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <button
                  type="button"
                  disabled={!coordsDirty}
                  onClick={() => {
                    const val = (coordsDraft ?? state.weather.coords).trim();
                    onSetLocation?.(val);
                    setCoordsDraft(null);
                    setCityLookupMsg(null);
                  }}
                  className="sh-spring-tap min-h-[36px] shrink-0 rounded-lg px-3 text-xs font-bold transition-opacity disabled:opacity-45"
                  style={
                    coordsDirty
                      ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                      : { background: 'var(--surface)', color: 'var(--muted)', border: '1px solid var(--border)' }
                  }
                >
                  Salvează
                </button>
              </div>
            )}

            {cityLookupMsg && (!coordsDirty || techMode || showManualCoords) && (
              <p className="text-[11px] font-semibold" style={{ color: 'var(--heat)' }}>
                {cityLookupMsg}
              </p>
            )}
          </div>

          {onToggleWindowGuard && (
            <div className="mb-3">
              <button
                type="button"
                role="switch"
                aria-checked={state.schedule.windowGuard}
                onClick={onToggleWindowGuard}
                className="flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <span className="flex flex-col">
                  <span>Detecție geam deschis</span>
                  <span className="mt-0.5 text-[10.5px] font-normal" style={{ color: 'var(--muted)' }}>
                    Pune automat camera în pauză 30 min când temperatura scade brusc.
                  </span>
                </span>
                <span
                  className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                  style={{ background: state.schedule.windowGuard ? 'var(--ok)' : 'var(--border)' }}
                >
                  <span
                    className="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform"
                    style={{ transform: state.schedule.windowGuard ? 'translateX(18px)' : 'translateX(3px)' }}
                  />
                </span>
              </button>
            </div>
          )}

          {renderParamGrid(
            techMode
              ? ['windowThreshold', 'windowFloorPauseMin', 'frostTemp', 'interlockDelay', 'overrun', 'burnerMinRun', 'burnerMinPause']
              : ['windowThreshold', 'windowFloorPauseMin', 'frostTemp'],
          )}

          {techMode && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {renderSwitch({
              key: 'openLoopBypass',
              label: 'Bypass buclă deschisă',
              val: state.params.openLoopBypass,
            })}
            {renderSwitch({
              key: 'pumpControlEnabled',
              label: 'Pompă auxiliară (Releu 4)',
              val: state.params.pumpControlEnabled,
              disabled: state.params.boilerRelayWired,
              hint: state.params.boilerRelayWired ? 'Blocat: Releul 4 este alocat centralei.' : undefined,
            })}
            <div className="sm:col-span-2 grid grid-cols-1">
              {renderSwitch({
                key: 'boilerRelayWired',
                label: 'Centrală pe ultimul releu (Releu 4 — contact uscat NO)',
                val: state.params.boilerRelayWired,
                hint: 'Când e activ, oprește RF 433 MHz și rezervă ultimul releu (GPIO26) pentru pornire/oprire centrală.',
              })}
            </div>
          </div>
          )}
        </section>

        {!techMode && renderGasBillingCard(false)}

        {/* Compact Security & Config Backup (replaces standalone Config JSON tab) */}
        <section className="sh-card p-4" aria-label="Securitate și backup configurație">
          <div>
            <h2 className="text-sm font-bold">
              {techMode ? 'Securitate & Backup Configurație' : 'Dispozitiv, Backup & Acces'}
            </h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              {techMode ? (
                <>
                  Parolă acces local (fallback: buton fizic <strong>BOOT</strong> 10s pe ESP32) și export/import rapid JSON.
                </>
              ) : (
                'Copie de siguranță a setărilor și administrare conexiune locală.'
              )}
            </p>
          </div>

          <div
            className={`mt-3 grid gap-2 ${
              !isCloudMode && onLogout
                ? 'grid-cols-2 sm:grid-cols-4'
                : !isCloudMode || onLogout
                  ? 'grid-cols-3'
                  : 'grid-cols-2'
            }`}
          >
            {!isCloudMode && (
              <a
                href="wifi"
                target="_blank"
                rel="noopener noreferrer"
                className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Configurare Wi-Fi</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleExportDownload}
              className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{techMode ? 'Export JSON' : 'Salvează backup'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowJsonImport((v) => !v)}
              className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <FileJson className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{techMode ? 'Import JSON' : 'Încarcă backup'}</span>
            </button>
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="sh-spring-tap inline-flex min-h-[38px] w-full items-center justify-center rounded-xl border px-2 py-1.5 text-center text-[11px] font-semibold leading-tight sm:text-xs"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--danger)' }}
              >
                Deconectare
              </button>
            )}
          </div>

          {liveMode && onRebootBoard && (
            <div
              className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 sm:flex-nowrap sm:gap-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
                Repornire controler (permisă doar cu centrala oprită)
              </span>
              {!rebootConfirm ? (
                <button
                  type="button"
                  disabled={rebootBusy}
                  onClick={() => setRebootConfirm(true)}
                  className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Repornește placa</span>
                </button>
              ) : (
                <div className="inline-flex shrink-0 items-center gap-1.5">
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
                    className="min-h-[32px] rounded-lg px-2.5 py-1 text-[11px] font-bold disabled:opacity-50"
                    style={{ background: 'var(--warn)', color: '#111' }}
                  >
                    {rebootBusy ? 'Repornesc…' : 'Da, repornește'}
                  </button>
                  <button
                    type="button"
                    disabled={rebootBusy}
                    onClick={() => setRebootConfirm(false)}
                    className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                  >
                    Anulează
                  </button>
                </div>
              )}
            </div>
          )}

          {liveMode && (
            <div
              className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 sm:flex-nowrap sm:gap-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
                Grafice, gaz, index și evenimente
              </span>
              <button
                type="button"
                disabled={dataResetBusy}
                onClick={() => {
                  setDataResetMsg(null);
                  setDataResetStep((s) => (s === 0 ? 1 : 0));
                }}
                className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--warn)' }}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Resetează date</span>
              </button>
            </div>
          )}

          {liveMode && dataResetStep === 1 && (
            <div
              className="mt-3 rounded-xl border p-3 text-xs"
              style={{ background: 'rgba(245,158,11,0.08)', borderColor: 'var(--warn)' }}
            >
              <p className="font-semibold" style={{ color: 'var(--warn)' }}>
                Șterge istoricul de temperaturi (24h/5d), citirile și indexul contorului de gaz, timpii de ardere, calibrările și evenimentele. Zonele, senzorii, Wi-Fi-ul și contul Cloud rămân intacte.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={dataResetBusy}
                  onClick={() => {
                    setDataResetBusy(true);
                    setDataResetMsg(null);
                    void clearAllHistoryData()
                      .then((r) => {
                        if (r?.status === 'ok') {
                          setDataResetMsg({
                            ok: true,
                            text:
                              r.scope === 'all'
                                ? 'Istoricul, consumul, indexul de gaz și calibrările au fost resetate.'
                                : 'Graficele și istoricul cloud au fost șterse. Pentru ștergerea completă a indexului de gaz și a calibrărilor este necesar update de firmware.',
                          });
                          setDataResetStep(0);
                        } else {
                          setDataResetMsg({
                            ok: false,
                            text: r?.error || 'Eroare la resetarea istoricului.',
                          });
                        }
                      })
                      .catch((e: unknown) => {
                        setDataResetMsg({
                          ok: false,
                          text: e instanceof Error ? e.message : 'Eroare de rețea.',
                        });
                      })
                      .finally(() => setDataResetBusy(false));
                  }}
                  className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
                  style={{ background: 'var(--warn)', color: '#111' }}
                >
                  {dataResetBusy ? 'Se resetează...' : 'Da, resetează datele'}
                </button>
                <button
                  type="button"
                  disabled={dataResetBusy}
                  onClick={() => setDataResetStep(0)}
                  className="min-h-[32px] rounded-lg border px-3 py-1 text-[11px] font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  Anulează
                </button>
              </div>
            </div>
          )}

          {dataResetMsg && (
            <p
              className="mt-2 text-[11px] font-semibold"
              style={{ color: dataResetMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
            >
              {dataResetMsg.text}
            </p>
          )}

          {liveMode && (
            <div
              className="mt-3 flex items-center justify-between gap-3 border-t pt-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <span className="min-w-0 text-[11px]" style={{ color: 'var(--muted)' }}>
                Ștergere completă setări și Wi-Fi
              </span>
              <button
                type="button"
                disabled={factoryBusy}
                onClick={() => {
                  setFactoryMsg(null);
                  setFactoryStep((s) => (s === 0 ? 1 : 0));
                }}
                className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Resetare la fabrică</span>
              </button>
            </div>
          )}

          {liveMode && factoryStep > 0 && (
            <div
              className="mt-3 rounded-xl border p-3 text-xs"
              style={{ background: 'rgba(239,68,68,0.08)', borderColor: 'var(--danger)' }}
            >
              <p className="font-semibold" style={{ color: 'var(--danger)' }}>
                {factoryStep === 1
                  ? isCloudMode
                    ? 'ATENȚIE (Acces Cloud): șterge definitiv Wi-Fi-ul și deconectează placa din Cloud! Vei avea nevoie de acces fizic lângă placă (rețeaua Wi-Fi SmartHeating-Setup) pentru reconectare.'
                    : 'Atenție: șterge definitiv Wi-Fi, Cloud, zone, senzori, cheile senzorilor și istoricul. Pagina locală rămâne intactă.'
                  : 'Confirmare finală: placa va intra în modul SmartHeating-Setup după restart.'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {factoryStep === 1 ? (
                  <button
                    type="button"
                    disabled={factoryBusy}
                    onClick={() => setFactoryStep(2)}
                    className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold"
                    style={{ background: 'var(--danger)', color: '#fff' }}
                  >
                    Da, continuă
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={factoryBusy}
                    onClick={() => {
                      setFactoryBusy(true);
                      setFactoryMsg(null);
                      void triggerFactoryReset()
                        .then((r) => {
                          if (r?.status === 'ok') {
                            setFactoryMsg({
                              ok: true,
                              text: 'Resetare la fabrică pornită. Placa repornește în modul SmartHeating-Setup.',
                            });
                            setFactoryStep(0);
                          } else {
                            setFactoryMsg({
                              ok: false,
                              text: r?.error || 'Eroare la resetarea la fabrică.',
                            });
                          }
                        })
                        .catch((e: unknown) => {
                          setFactoryMsg({
                            ok: false,
                            text: e instanceof Error ? e.message : 'Eroare de rețea.',
                          });
                        })
                        .finally(() => setFactoryBusy(false));
                    }}
                    className="min-h-[32px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
                    style={{ background: 'var(--danger)', color: '#fff' }}
                  >
                    {factoryBusy ? 'Se resetează...' : 'ȘTERGE DEFINITIV'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={factoryBusy}
                  onClick={() => setFactoryStep(0)}
                  className="min-h-[32px] rounded-lg border px-3 py-1 text-[11px] font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  Anulează
                </button>
              </div>
            </div>
          )}

          {factoryMsg && (
            <p
              className="mt-2 text-[11px] font-semibold"
              style={{ color: factoryMsg.ok ? 'var(--ok)' : 'var(--danger)' }}
            >
              {factoryMsg.text}
            </p>
          )}

          {!isCloudMode && liveMode && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
              <div className="text-xs">
                <span className="font-semibold">Acces LAN: </span>
                <span style={{ color: lanLockEnabled ? 'var(--tint)' : 'var(--ok)' }}>
                  {lanLockEnabled ? 'Protejat cu parolă' : 'Deschis în rețeaua locală (fără parolă)'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!lanLockEnabled ? (
                  <button
                    type="button"
                    disabled={lanLockBusy}
                    onClick={() => {
                      setShowLanPassForm((v) => !v);
                      setPassMsg(null);
                    }}
                    className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    {showLanPassForm ? 'Anulează' : 'Activează parolă LAN (opțional)'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={lanLockBusy}
                      onClick={() => {
                        setShowLanPassForm((v) => !v);
                        setPassMsg(null);
                      }}
                      className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                    >
                      {showLanPassForm ? 'Ascunde formular' : 'Schimbă parola'}
                    </button>
                    <button
                      type="button"
                      disabled={lanLockBusy}
                      onClick={async () => {
                        setLanLockBusy(true);
                        setPassMsg(null);
                        try {
                          const headers: Record<string, string> = {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'X-Requested-With': 'fetch',
                          };
                          const saved = localStorage.getItem('sh_admin_pass_v2');
                          if (saved) headers['X-SH-Pass'] = saved;
                          const r = await fetch('api/auth/lan-lock', {
                            method: 'POST',
                            headers,
                            body: 'enabled=0',
                          });
                          const d = await r.json().catch(() => ({}));
                          if (r.ok) {
                            setLanLockEnabled(false);
                            setShowLanPassForm(false);
                            setPassMsg({ ok: true, text: 'Parola LAN a fost dezactivată (acces liber în rețeaua locală).' });
                          } else {
                            setPassMsg({ ok: false, text: d.error || 'Nu s-a putut dezactiva parola LAN.' });
                          }
                        } catch {
                          setPassMsg({ ok: false, text: 'Eroare de rețea.' });
                        } finally {
                          setLanLockBusy(false);
                        }
                      }}
                      className="min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                      style={{ background: 'var(--surface)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                    >
                      Dezactivează parola LAN
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {!isCloudMode && liveMode && !lanLockEnabled && showLanPassForm && (
            <form
              className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const pw = lanNewPass.trim();
                if (pw.length < 8) {
                  setPassMsg({ ok: false, text: 'Parola LAN trebuie să aibă minim 8 caractere.' });
                  return;
                }
                setLanLockBusy(true);
                setPassMsg(null);
                try {
                  const body = new URLSearchParams({ enabled: '1', pass: pw }).toString();
                  const r = await fetch('api/auth/lan-lock', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/x-www-form-urlencoded',
                      'X-Requested-With': 'fetch',
                    },
                    body,
                  });
                  const d = await r.json().catch(() => ({}));
                  if (r.ok) {
                    try {
                      localStorage.setItem('sh_admin_pass_v2', pw);
                    } catch {
                      // ignore storage error
                    }
                    setLanLockEnabled(true);
                    setLanNewPass('');
                    setShowLanPassForm(false);
                    setPassMsg({ ok: true, text: 'Parola LAN a fost activată și salvată pe controler.' });
                  } else {
                    setPassMsg({ ok: false, text: d.error || 'Eroare la activare.' });
                  }
                } catch {
                  setPassMsg({ ok: false, text: 'Eroare de rețea.' });
                } finally {
                  setLanLockBusy(false);
                }
              }}
            >
              <input
                type="password"
                autoComplete="new-password"
                value={lanNewPass}
                onChange={(e) => setLanNewPass(e.target.value)}
                placeholder="Parolă nouă LAN (min. 8 caractere)"
                className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:col-span-2"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <button
                type="submit"
                disabled={lanLockBusy}
                className="min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
              >
                {lanLockBusy ? 'Salvez…' : 'Activează & salvează'}
              </button>
            </form>
          )}

          {onChangeAdminPassword && lanLockEnabled && showLanPassForm && (
            <form
              className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!oldPass.trim()) {
                  setPassMsg({ ok: false, text: 'Introdu parola curentă.' });
                  return;
                }
                if (newPass1.trim().length < 8) {
                  setPassMsg({ ok: false, text: 'Parola nouă: minim 8 caractere.' });
                  return;
                }
                if (newPass1 !== newPass2) {
                  setPassMsg({ ok: false, text: 'Parolele noi nu coincid.' });
                  return;
                }
                setPassBusy(true);
                setPassMsg(null);
                const r = await onChangeAdminPassword(oldPass, newPass1);
                setPassBusy(false);
                if (r.ok) {
                  setOldPass('');
                  setNewPass1('');
                  setNewPass2('');
                  setShowLanPassForm(false);
                  setPassMsg({ ok: true, text: 'Parolă actualizată pe controler.' });
                } else {
                  setPassMsg({ ok: false, text: r.error ?? 'Eroare.' });
                }
              }}
            >
              <input
                type="password"
                autoComplete="current-password"
                value={oldPass}
                onChange={(e) => setOldPass(e.target.value)}
                placeholder="Parola curentă"
                className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <input
                type="password"
                autoComplete="new-password"
                value={newPass1}
                onChange={(e) => setNewPass1(e.target.value)}
                placeholder="Parolă nouă (min. 8)"
                className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <input
                type="password"
                autoComplete="new-password"
                value={newPass2}
                onChange={(e) => setNewPass2(e.target.value)}
                placeholder="Confirmă parola nouă"
                className="min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <button
                type="submit"
                disabled={passBusy}
                className="min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
              >
                {passBusy ? 'Verific…' : 'Schimbă parola'}
              </button>
            </form>
          )}
          {passMsg && (
            <p className="mt-2 text-xs font-semibold" style={{ color: passMsg.ok ? 'var(--ok)' : 'var(--danger)' }}>
              {passMsg.text}
            </p>
          )}

          {showJsonImport && (
            <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  {techMode ? 'Import Configurație JSON (format 1)' : 'Import configurație JSON'}
                </span>
                <button
                  type="button"
                  onClick={handleLoadExportIntoEditor}
                  className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  Încarcă curent
                </button>
              </div>
              <textarea
                rows={6}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='Lipește aici un fișier JSON format 1...'
                className="font-code w-full rounded-xl border p-2.5 text-xs"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImportReport(onImportConfig(importText))}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold"
                  style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Aplică importul</span>
                </button>
                {importReport && (
                  <span className="text-xs font-semibold" style={{ color: importReport.ok ? 'var(--ok)' : 'var(--danger)' }}>
                    {importReport.ok
                      ? `Import aplicat: ${importReport.applied.length} setări actualizate.`
                      : importReport.error}
                  </span>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Pull-OTA Remote Updates & 100% Local Opt-Out */}
        {(() => {
          const otaDisp = resolveOtaDisplay(otaStatus ?? null);
          const otaTargetVer = otaDisp.targetVersion || otaStatus?.latestVersion || '';
          const isCloudIndeterminate =
            isCloudMode && otaStatus?.state === 'downloading' && otaStatus.progressPct === 0;
          const pullLabel = otaInstallingPending
            ? 'Pregătesc instalarea…'
            : otaStatus?.state === 'checking'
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
                      disabled={!liveMode || otaStatus?.state === 'checking' || otaStatus?.state === 'downloading' || otaStatus?.state === 'waiting_boiler_off'}
                      onClick={onOtaCheck}
                      className="sh-spring-tap inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap disabled:opacity-50"
                      style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${otaStatus?.state === 'checking' ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>{otaStatus?.state === 'checking' ? 'Verific…' : 'Verifică acum'}</span>
                    </button>
                  )}
                  {(otaDisp.hasUpdate || otaStatus?.uiOnlyUpdate || otaStatus?.state === 'error' || otaInstallingPending || otaStatus?.state === 'downloading' || otaStatus?.state === 'waiting_boiler_off' || otaStatus?.state === 'rebooting') && onOtaPull && (
                    <button
                      type="button"
                      disabled={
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

              {otaStatus && (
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
                    disabled={!liveMode}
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
                    disabled={!liveMode || !otaStatus.checkEnabled}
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
        })()}

        {/* Cloud Remote SaaS Pairing (local ESP32 mode only) */}
        {!isCloudMode && (
          <section className="sh-card p-4" aria-label={techMode ? 'Cloud Remote SaaS' : 'Acces de la distanță (Cloud)'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold">{techMode ? 'Cloud Remote (heating.mysmarthome.cc)' : 'Acces de la Distanță (Cloud)'}</h2>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                    style={{
                      background: 'var(--elev)',
                      borderColor: localCloudStatus?.paired ? 'var(--ok)' : 'var(--border)',
                      color: localCloudStatus?.paired ? 'var(--ok)' : 'var(--muted)',
                    }}
                  >
                    {localCloudStatus?.paired ? 'Asociat' : 'Neasociat (Local)'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Asociere rapidă într-un click prin codul unic al unității (<code className="font-code">{localCloudStatus?.serial || 'SH-XXXXXX'}</code>). Fără activare, unitatea rămâne 100% offline.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!localCloudStatus?.paired && onCloudPair && (
                  <button
                    type="button"
                    disabled={!liveMode || Boolean(localCloudStatus?.busy)}
                    onClick={onCloudPair}
                    className="min-h-[34px] rounded-lg px-3 py-1 text-[11px] font-bold disabled:opacity-50"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    {localCloudStatus?.busy && !localCloudStatus.pairingActive ? 'Activez…' : 'Activează acces Cloud'}
                  </button>
                )}
                {!localCloudStatus?.paired && localCloudStatus?.serial && (
                  <a
                    href={`https://heating.mysmarthome.cc/?claim=${encodeURIComponent(localCloudStatus.serial)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[34px] items-center rounded-lg border px-3 py-1 text-[11px] font-bold"
                    style={{ background: 'var(--elev)', borderColor: 'var(--tint)', color: 'var(--tint)' }}
                  >
                    Asociază în Cloud →
                  </a>
                )}
                {localCloudStatus?.paired && onCloudUnpair && (
                  <button
                    type="button"
                    disabled={!liveMode || Boolean(localCloudStatus?.busy)}
                    onClick={onCloudUnpair}
                    className="min-h-[34px] rounded-lg border px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{ background: 'var(--elev)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                  >
                    Deconectează Cloud
                  </button>
                )}
              </div>
            </div>

            {localCloudStatus?.pairingActive && localCloudStatus.pairCode && (
              <div
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{ background: 'var(--elev)', borderColor: 'var(--tint)' }}
              >
                <div>
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    Introdu acest cod pe <strong style={{ color: 'var(--fg)' }}>heating.mysmarthome.cc</strong>:
                  </div>
                  <div className="font-code mt-0.5 text-xl font-semibold tracking-[0.2em]" style={{ color: 'var(--tint)' }}>
                    {localCloudStatus.pairCode.slice(0, 3)}-{localCloudStatus.pairCode.slice(3)}
                  </div>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  Expiră în {Math.floor(localCloudStatus.pairExpiresSec / 60)}m {localCloudStatus.pairExpiresSec % 60}s
                </span>
              </div>
            )}

            {localCloudStatus && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                {localCloudStatus.serial && (
                  <span>
                    Serial: <strong className="font-code" style={{ color: 'var(--fg)' }}>{localCloudStatus.serial}</strong>
                  </span>
                )}
                <span>
                  IP Local:{' '}
                  <strong className="font-code" style={{ color: 'var(--fg)' }}>
                    {typeof window !== 'undefined' ? window.location.origin : 'http://192.168.1.20'}
                  </strong>
                  {' '}· mDNS:{' '}
                  <strong className="font-code" style={{ color: 'var(--fg)' }}>
                    {`http://${localCloudStatus.mdnsHost || 'smartheating'}.local`}
                  </strong>
                </span>
                {localCloudStatus.paired && (
                  <span>
                    ID: <strong className="font-code" style={{ color: 'var(--fg)' }}>{localCloudStatus.deviceId}</strong>
                  </span>
                )}
                {localCloudStatus.syncedOnce && (
                  <span>
                    Ultimul sync: acum {localCloudStatus.lastSyncSecAgo < 60 ? `${localCloudStatus.lastSyncSecAgo}s` : `${Math.round(localCloudStatus.lastSyncSecAgo / 60)}m`}
                  </span>
                )}
                {localCloudStatus.lastError && (
                  <span style={{ color: 'var(--danger)' }}>Eroare: {localCloudStatus.lastError}</span>
                )}
              </div>
            )}
          </section>
        )}
        </>
      )}

      {/* TAB 0.5: Algorithm Research & Auto-Calibration Lab */}
      {tab === 'algo' && (
        <div className="space-y-4">
          <AlgoAnalyticsView
            state={state}
            liveMode={liveMode}
            onSelectZone={onSelectAlgoZone}
            onRunTpiLearningCycle={onRunTpiLearningCycle}
          />

          {renderGasBillingCard(true)}
        </div>
      )}

      {/* TAB 2: BLE Sensors & Relays */}
      {tab === 'ble' && (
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
                  onClick={triggerBleScan}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1 text-xs font-semibold"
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

            {/* Mobile sensor cards (< sm): zero clipped columns */}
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
                          value={s.zoneId > 0 ? String(s.zoneId) : ''}
                          onChange={(e) => handleAssignSensorToZone(s.mac, e.target.value)}
                          className="min-h-[28px] max-w-[130px] rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold"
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
                                className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold"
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
                            value={s.zoneId > 0 ? String(s.zoneId) : ''}
                            onChange={(e) => handleAssignSensorToZone(s.mac, e.target.value)}
                            className="min-h-[28px] max-w-[140px] rounded-md border px-1.5 py-0.5 text-[11px] font-semibold"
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
                    disabled={bkBusy}
                    onClick={() => void handleSaveSingleBindkey()}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold sm:col-span-2"
                    style={{ background: 'var(--ok)', color: 'var(--ok-fg)', opacity: bkBusy ? 0.6 : 1 }}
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
                    disabled={bkBusy || !bkBatch.trim()}
                    onClick={() => void handleImportBindkeys()}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', opacity: bkBusy ? 0.6 : 1 }}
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
                            disabled={bkBusy}
                            onClick={() => void handleDeleteBindkey(mac)}
                            className="opacity-70 hover:opacity-100"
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
                  onClick={() => onToggleAutoMode(true)}
                  className="sh-spring-tap min-h-[36px] rounded-[10px] px-3 py-1 text-xs font-semibold"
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
                  onClick={() => onToggleAutoMode(false)}
                  className="sh-spring-tap min-h-[36px] rounded-[10px] px-3 py-1 text-xs font-semibold"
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
                    disabled={state.boiler.autoMode}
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
      )}

      {/* TAB 3: Simulator & Fault Injector */}
      {tab === 'sim' && (
        <section className="sh-card p-4 sm:p-5" aria-label="Simulator termic și injecție defecte">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold">Simulator Fizic &amp; Fault Injector</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                Testează comportamentul protecțiilor hidraulice (interlock, overrun, DTC-101,
                fereastră deschisă, anti-îngheț) fără risc pe instalația reală.
              </p>
            </div>
            <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start">
              <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                Viteză timp:
              </span>
              <div className="flex items-center gap-1.5">
                {([1, 10, 60] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    aria-pressed={state.simSpeed === sp}
                    onClick={() => onSetSimSpeed(sp)}
                    className="sh-spring-tap font-mono-tabular min-h-[36px] rounded-[10px] border px-3 py-1 text-xs font-semibold"
                    style={
                      state.simSpeed === sp
                        ? { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                        : { background: 'var(--elev)', borderColor: 'var(--border)' }
                    }
                  >
                    ×{sp}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            {state.zones.map((z) => (
              <div
                key={z.id}
                className="flex flex-col gap-2.5 rounded-2xl border p-3.5"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">{z.name}</span>
                  <span className="font-mono-tabular text-xs font-bold">
                    {z.currentTemp.toFixed(1)}°C
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onInjectWindow(z.id, !z.windowOpen)}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
                  style={
                    z.windowOpen
                      ? { background: 'var(--warn)', borderColor: 'transparent', color: 'var(--warn-fg)' }
                      : { background: 'var(--surface)', borderColor: 'var(--border)' }
                  }
                >
                  <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{z.windowOpen ? 'Închide fereastra' : 'Simulează fereastră deschisă'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onInjectSensorFault(z.id, !z.sensorOnline)}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
                  style={
                    !z.sensorOnline
                      ? { background: 'var(--danger)', borderColor: 'transparent', color: '#ffffff' }
                      : { background: 'var(--surface)', borderColor: 'var(--border)' }
                  }
                >
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {z.sensorOnline ? 'Simulează pierdere senzor' : 'Restabilește senzor'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onInjectFrostTest(z.id)}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--frost)' }}
                >
                  <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Test anti-îngheț (10.5°C)</span>
                </button>
              </div>
            ))}
          </div>

          {/* Direct Boiler Control (Manual mode) */}
          <div
            className="mt-4 flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-2 text-xs">
              <Flame className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>
                Comandă directă centrală ({state.params.boilerRelayWired ? 'Releu 4 · contact uscat NO' : '433.92 MHz OOK'}):{' '}
                <strong>{state.boiler.on ? 'PORNITĂ' : 'OPRITĂ'}</strong>
              </span>
            </div>
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
              <button
                type="button"
                onClick={() => onManualBoilerToggle(true)}
                className="min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-bold"
                style={{ background: 'var(--heat)', color: 'var(--heat-fg)' }}
              >
                Comandă ON
              </button>
              <button
                type="button"
                onClick={() => onManualBoilerToggle(false)}
                className="min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-bold"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                Comandă OFF
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: Jurnal & Audit (Server Audit Trail + ESP32 Hardware EventLog) */}
      {tab === 'audit' && (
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
                            <div className="font-semibold break-words">
                              {ev.action}
                              {ev.target ? <span className="font-normal" style={{ color: 'var(--muted)' }}> · {ev.target}</span> : null}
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
                            <div className="font-semibold break-words">{it.summary}</div>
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
      )}
    </div>
  );
};

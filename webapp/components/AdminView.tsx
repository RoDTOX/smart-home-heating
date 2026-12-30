import React, { useEffect, useRef, useState } from 'react';
import { AutoScrollText } from './controls';
import {
  AlertTriangle,
  Battery,
  Bluetooth,
  Cpu,
  FileText,
  HelpCircle,
  Info,
  Layers,
  LineChart,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AlgoAnalyticsView } from './AlgoAnalyticsView';
import { AdminAuditTab } from './admin/AdminAuditTab';
import {
  AdminBleTab,
  formatSensorShortTag,
  isMi3Mini,
} from './admin/AdminBleTab';
import { AdminCloudCard } from './admin/AdminCloudCard';
import { AdminOtaCard } from './admin/AdminOtaCard';
import { AdminSecurityBackupCard } from './admin/AdminSecurityBackupCard';
import { AdminSimTab } from './admin/AdminSimTab';
import { ThemeSelectorCard } from './admin/ThemeSelectorCard';
import {
  buildAuditCsv,
  fetchBleBatteryHistory,
  fetchBleBindkeys,
  fetchHardwareEventLog,
  formatHardwareLogEntry,
  importBleBindkeysJson,
  saveBleBindkey,
  type HardwareLogEntry,
  type OtaPullStatus,
} from '../engine/esp32Api';
import {
  cloudDeviceAuditExportUrl,
  cloudFetchDeviceAudit,
  type CloudAuditEvent,
  type LocalCloudStatus,
} from '../engine/cloudApi';
import { type ThemeId } from '../engine/themes';
import {
  buildConfigExport,
  PARAM_SPECS,
  RELAY_CHANNELS,
  validateNumericParam,
  ZONE_CHART_COLORS,
  type ZoneConfigPatch,
} from '../engine/heatingEngine';
import type { BleBatteryRecord, BleSensorInfo, HeatingSystemState, SystemParams } from '../engine/types';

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
    { id: 'window', label: 'Detecție fereastră / geam deschis', keywords: 'fereastra ferestre geam aerisire window prag scadere pauza', tab: 'zones', matchText: 'Siguranță', inputId: 'param-windowThreshold', techOnly: true },
    { id: 'gas', label: 'Gaze & facturare', keywords: 'gaz facturare ziua pret lei m3 putere centrala contor billing', tab: 'zones', matchText: 'Gaze' },
    { id: 'safety', label: 'Protecție îngheț, pompă & siguranță', keywords: 'inghet frost siguranta interlock overrun centrala pauza minim arzator pompa releu 4 bypass', tab: 'zones', matchText: 'Siguranță', techOnly: true },
    { id: 'cloud', label: 'Acces de la distanță (Cloud)', keywords: 'cloud remote mysmarthome pairing partajare wifi conexiune', tab: 'zones', matchText: 'Cloud' },
    { id: 'backup', label: 'Backup, export/import, restart & parolă', keywords: 'backup export import json restart reboot reset fabrica wifi parola', tab: 'zones', matchText: 'Dispozitiv', techOnly: true },
    { id: 'ota', label: 'Actualizare software (OTA)', keywords: 'ota firmware actualizare update versiune', tab: 'zones', matchText: 'Actualizare' },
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
      const isBasic = spec.key === 'gasPrice';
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
          <ThemeSelectorCard themeId={themeId} onThemeChange={onThemeChange} />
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
                      <span className="flex shrink-0 items-center gap-1">
                        {item.techOnly && !techMode && (
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[9.5px] font-bold"
                            style={{ background: 'color-mix(in srgb, var(--tint) 18%, transparent)', color: 'var(--tint-text)' }}
                          >
                            Tehnic
                          </span>
                        )}
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{ background: 'var(--elev)', color: 'var(--muted)' }}
                        >
                          {tabMeta?.label ?? item.tab}
                        </span>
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
          <ThemeSelectorCard themeId={themeId} onThemeChange={onThemeChange} />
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

        <section className="sh-card mt-4 p-4 sm:p-5" aria-label={techMode ? 'Locație meteo și protecție ferestre' : 'Locație meteo'}>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold">
                {techMode ? 'Locație Meteo, Ferestre & Protecții Hidraulice' : 'Locație Meteo'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                {techMode
                  ? 'Valorile din afara limitelor de siguranță sunt respinse automat fără a modifica configurația activă.'
                  : 'Stabilește localitatea pentru prognoza exterioară și compensarea meteo.'}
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

          {techMode && onToggleWindowGuard && (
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

          {techMode && renderParamGrid(['windowThreshold', 'windowFloorPauseMin', 'frostTemp', 'interlockDelay', 'overrun', 'burnerMinRun', 'burnerMinPause'])}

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

        {techMode && (
          <AdminSecurityBackupCard
            techMode={techMode}
            liveMode={liveMode}
            isCloudMode={isCloudMode}
            onLogout={onLogout}
            onRebootBoard={onRebootBoard}
            onChangeAdminPassword={onChangeAdminPassword}
            onImportConfig={onImportConfig}
            handleExportDownload={handleExportDownload}
            handleLoadExportIntoEditor={handleLoadExportIntoEditor}
            showJsonImport={showJsonImport}
            setShowJsonImport={setShowJsonImport}
            importText={importText}
            setImportText={setImportText}
            importReport={importReport}
            setImportReport={setImportReport}
            rebootConfirm={rebootConfirm}
            setRebootConfirm={setRebootConfirm}
            rebootBusy={rebootBusy}
            setRebootBusy={setRebootBusy}
            dataResetStep={dataResetStep}
            setDataResetStep={setDataResetStep}
            dataResetBusy={dataResetBusy}
            setDataResetBusy={setDataResetBusy}
            dataResetMsg={dataResetMsg}
            setDataResetMsg={setDataResetMsg}
            factoryStep={factoryStep}
            setFactoryStep={setFactoryStep}
            factoryBusy={factoryBusy}
            setFactoryBusy={setFactoryBusy}
            factoryMsg={factoryMsg}
            setFactoryMsg={setFactoryMsg}
            lanLockEnabled={lanLockEnabled}
            setLanLockEnabled={setLanLockEnabled}
            lanLockBusy={lanLockBusy}
            setLanLockBusy={setLanLockBusy}
            showLanPassForm={showLanPassForm}
            setShowLanPassForm={setShowLanPassForm}
            lanNewPass={lanNewPass}
            setLanNewPass={setLanNewPass}
            oldPass={oldPass}
            setOldPass={setOldPass}
            newPass1={newPass1}
            setNewPass1={setNewPass1}
            newPass2={newPass2}
            setNewPass2={setNewPass2}
            passBusy={passBusy}
            setPassBusy={setPassBusy}
            passMsg={passMsg}
            setPassMsg={setPassMsg}
          />
        )}

        <AdminOtaCard
          otaStatus={otaStatus}
          otaInstallingPending={otaInstallingPending}
          liveMode={liveMode}
          isCloudMode={isCloudMode}
          techMode={techMode}
          onOtaCheck={onOtaCheck}
          onOtaPull={onOtaPull}
          onOtaToggleEnabled={onOtaToggleEnabled}
          onOtaToggleAutoInstall={onOtaToggleAutoInstall}
        />

        {!isCloudMode && (
          <AdminCloudCard
            localCloudStatus={localCloudStatus}
            liveMode={liveMode}
            techMode={techMode}
            onCloudPair={onCloudPair}
            onCloudUnpair={onCloudUnpair}
          />
        )}

        {!techMode && (
          <section className="sh-card p-4" aria-label="Setări avansate">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-sm font-bold">Setări avansate</h2>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Siguranță hidraulică, fereastră deschisă, Backup/JSON, Wi-Fi/Parolă, RF 433 MHz și Algoritmi TPI.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTechMode(true)}
                className="sh-spring-tap inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border px-3.5 py-1.5 text-xs font-bold whitespace-nowrap"
                style={{
                  background: 'color-mix(in srgb, var(--tint) 14%, var(--elev))',
                  borderColor: 'color-mix(in srgb, var(--tint) 38%, var(--border))',
                  color: 'var(--tint-text)',
                }}
              >
                Activează Mod Tehnic
              </button>
            </div>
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
        <AdminBleTab
          state={state}
          techMode={techMode}
          bleTypeFilter={bleTypeFilter}
          setBleTypeFilter={setBleTypeFilter}
          filteredBleSensors={filteredBleSensors}
          showBindkeyPanel={showBindkeyPanel}
          setShowBindkeyPanel={setShowBindkeyPanel}
          bindkeyMacs={bindkeyMacs}
          bindkeyMax={bindkeyMax}
          isBleScanning={isBleScanning}
          triggerBleScan={triggerBleScan}
          renderBleScanBanner={renderBleScanBanner}
          handleAssignSensorToZone={handleAssignSensorToZone}
          handleQuickKeyClick={handleQuickKeyClick}
          bkMac={bkMac}
          setBkMac={setBkMac}
          bkModelType={bkModelType}
          setBkModelType={setBkModelType}
          bkKey={bkKey}
          setBkKey={setBkKey}
          bkBatch={bkBatch}
          setBkBatch={setBkBatch}
          bkBusy={bkBusy}
          bkMsg={bkMsg}
          handleSaveSingleBindkey={handleSaveSingleBindkey}
          handleImportBindkeys={handleImportBindkeys}
          handleDeleteBindkey={handleDeleteBindkey}
          onToggleAutoMode={onToggleAutoMode}
          onManualRelayToggle={onManualRelayToggle}
          renderBatteryChart={renderBatteryChart}
          renderParamGrid={renderParamGrid}
          renderSwitch={renderSwitch}
        />
      )}

      {/* TAB 3: Simulator & Fault Injector */}
      {tab === 'sim' && (
        <AdminSimTab
          state={state}
          onSetSimSpeed={onSetSimSpeed}
          onInjectWindow={onInjectWindow}
          onInjectSensorFault={onInjectSensorFault}
          onInjectFrostTest={onInjectFrostTest}
          onManualBoilerToggle={onManualBoilerToggle}
        />
      )}

      {/* TAB 4: Jurnal & Audit (Server Audit Trail + ESP32 Hardware EventLog) */}
      {tab === 'audit' && (
        <AdminAuditTab
          state={state}
          techMode={techMode}
          liveMode={liveMode}
          isCloudMode={isCloudMode}
          otaStatus={otaStatus}
          auditSource={auditSource}
          setAuditSource={setAuditSource}
          auditCat={auditCat}
          setAuditCat={setAuditCat}
          auditBusy={auditBusy}
          auditErr={auditErr}
          hwFallbackMsg={hwFallbackMsg}
          hwStoredCount={hwStoredCount}
          serverAuditRows={serverAuditRows}
          hwLogRows={hwLogRows}
          loadAuditData={loadAuditData}
          handleExportAudit={handleExportAudit}
          rebootConfirm={rebootConfirm}
          setRebootConfirm={setRebootConfirm}
          rebootBusy={rebootBusy}
          setRebootBusy={setRebootBusy}
          onRebootBoard={onRebootBoard}
        />
      )}
    </div>
  );
};

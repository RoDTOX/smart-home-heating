import React, { useEffect, useState } from 'react';
import { AutoScrollText } from './controls';
import {
  Bluetooth,
  Cpu,
  FileText,
  HelpCircle,
  Info,
  Layers,
  LineChart,
  Search,
  X,
} from 'lucide-react';
import { AlgoAnalyticsView } from './AlgoAnalyticsView';
import { AdminAuditTab } from './admin/AdminAuditTab';
import { AdminBatteryChart } from './admin/AdminBatteryChart';
import { AdminBleScanBanner } from './admin/AdminBleScanBanner';
import { AdminBleTab, isMi3Mini } from './admin/AdminBleTab';
import { AdminCloudCard } from './admin/AdminCloudCard';
import { AdminGasBillingCard } from './admin/AdminGasBillingCard';
import { AdminOtaCard } from './admin/AdminOtaCard';
import { AdminSecurityBackupCard } from './admin/AdminSecurityBackupCard';
import { AdminSimTab } from './admin/AdminSimTab';
import { AdminWeatherSafetyCard } from './admin/AdminWeatherSafetyCard';
import { AdminZonesCard } from './admin/AdminZonesCard';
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
  MAX_UI_ZONES,
  PARAM_SPECS,
  RELAY_CHANNELS,
  validateNumericParam,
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
  otaCheckBusy?: boolean;
  otaInstallingPending?: boolean;
  onOtaToggleEnabled?: (enabled: boolean) => void;
  onOtaToggleAutoInstall?: (autoInstall: boolean) => void;
  isCloudMode?: boolean;
  canManageDevice?: boolean;
  cloudDeviceId?: string | null;
  deviceKey?: string;
  cloudOffline?: boolean;
  linkOffline?: boolean;
  onRetryParams?: () => void;
  localCloudStatus?: LocalCloudStatus | null;
  themeId?: ThemeId;
  onThemeChange?: (id: ThemeId) => void;
  onCloudPair?: () => void;
  onCloudUnpair?: () => void;
  onOpenGuide?: () => void;
  deviceDisplayName?: string;
  onRenameDevice?: (name: string) => Promise<boolean>;
}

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
  otaCheckBusy = false,
  otaInstallingPending = false,
  onOtaToggleEnabled,
  onOtaToggleAutoInstall,
  isCloudMode = false,
  canManageDevice = true,
  cloudDeviceId = null,
  deviceKey = 'lan',
  cloudOffline = false,
  linkOffline = false,
  onRetryParams,
  localCloudStatus,
  themeId,
  onThemeChange,
  onCloudPair,
  onCloudUnpair,
  onOpenGuide,
  deviceDisplayName = '',
  onRenameDevice,
}) => {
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
  const [batteryHistory, setBatteryHistory] = useState<BleBatteryRecord[]>([]);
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
        const res = await fetchHardwareEventLog(isCloudMode ? 25 : 300);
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
        source: f.source,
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
      const csv = buildAuditCsv(formatted, ['timestamp', 'category', 'source', 'type', 'zone', 'summary', 'detail', 'reason', 'boiler']);
      downloadBlobFile(csv, `jurnal-hardware-${stamp}.csv`, 'text/csv;charset=utf-8');
    }
  };

  const isOffline = Boolean(linkOffline || cloudOffline);
  const paramsUnavailable = liveMode && state.paramsLoaded === false;
  const paramsLocked = isOffline || paramsUnavailable;

  const isBleScanning = !isOffline && (Boolean(state.bleSearching) || scanningBle);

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

  const renderBleScanBanner = () => (
    <AdminBleScanBanner
      isBleScanning={isBleScanning}
      remainingSec={state.bleSearchRemainingSec}
      techMode={techMode}
      onStopBleScan={onStopBleScan}
    />
  );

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

  const isEsp32Lite = typeof __IS_ESP32_LITE__ !== 'undefined' && __IS_ESP32_LITE__;
  const simEnabled = typeof __SIM_ENABLED__ === 'undefined' || __SIM_ENABLED__;
  const allTabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode; simOnly?: boolean; techOnly?: boolean; cloudOnly?: boolean }> = [
    { id: 'zones', label: techMode ? 'Zone & Parametri' : 'Camere & Casă', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'algo', label: 'Algoritmi & Calibrare', icon: <LineChart className="h-3.5 w-3.5" />, techOnly: true, cloudOnly: true },
    { id: 'ble', label: techMode ? 'Senzori BLE & Relee' : 'Senzori Wireless', icon: <Bluetooth className="h-3.5 w-3.5" /> },
    { id: 'sim', label: 'Simulare & Defecte', icon: <Cpu className="h-3.5 w-3.5" />, simOnly: true, techOnly: true },
    { id: 'audit', label: 'Jurnal & Audit', icon: <FileText className="h-3.5 w-3.5" /> },
  ];
  const tabs = allTabs.filter(
    (t) =>
      (!t.simOnly || (!liveMode && simEnabled)) &&
      (!t.techOnly || techMode) &&
      (!t.cloudOnly || !isEsp32Lite),
  );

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
    cloudOnly?: boolean;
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
    { id: 'algo', label: 'Algoritmi & calibrare TPI', keywords: 'algoritm tpi calibrare coeficient inertia curba grafic histerezis', tab: 'algo', matchText: 'Algoritm', techOnly: true, cloudOnly: true },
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
        .filter((item) => (!item.simOnly || (!liveMode && simEnabled)) && (!item.cloudOnly || !isEsp32Lite))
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
  const canAddZone = state.zones.length < MAX_UI_ZONES;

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
                  disabled={paramsLocked}
                  placeholder={paramsUnavailable ? '—' : undefined}
                  value={paramsUnavailable ? '' : draftVal}
                  onChange={(e) => {
                    setParamDraft((prev) => ({ ...prev, [spec.key]: e.target.value }));
                    setParamError(null);
                  }}
                  className="font-mono-tabular w-20 rounded-lg border px-2 py-1.5 text-right text-xs font-bold disabled:cursor-not-allowed disabled:opacity-60 sm:w-24"
                  style={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <button
                  type="button"
                  disabled={paramsLocked || !dirty}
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
      disabled={paramsLocked || sw.disabled}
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

  const renderBatteryChart = () => (
    <AdminBatteryChart
      batteryHistory={batteryHistory}
      zones={state.zones}
      bleSensors={state.bleSensors}
      techMode={techMode}
    />
  );

  const renderGasBillingCard = (includeHysteresis: boolean) => (
    <AdminGasBillingCard
      params={state.params}
      deviceKey={deviceKey}
      includeHysteresis={includeHysteresis}
      disabled={paramsLocked}
      paramsUnavailable={paramsUnavailable}
      paramDraft={paramDraft}
      setParamDraft={setParamDraft}
      paramError={paramError}
      setParamError={setParamError}
      openParamInfo={openParamInfo}
      setOpenParamInfo={setOpenParamInfo}
      onUpdateParam={onUpdateParam}
      handleParamSave={handleParamSave}
    />
  );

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
      {isOffline && (
        <div
          role="status"
          data-testid="admin-readonly-banner"
          className="rounded-2xl border px-3.5 py-2.5 text-xs font-semibold"
          style={{
            background: 'color-mix(in srgb, var(--danger) 12%, var(--surface))',
            borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--border))',
            color: 'var(--danger)',
          }}
        >
          Mod doar citire — modificările de configurare sunt dezactivate până la restabilirea legăturii.
        </div>
      )}
      {paramsUnavailable && !isOffline && (
        <div
          role="status"
          data-testid="admin-params-unavailable-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold"
          style={{
            background: 'color-mix(in srgb, var(--warn) 12%, var(--surface))',
            borderColor: 'color-mix(in srgb, var(--warn) 45%, var(--border))',
            color: 'var(--warn)',
          }}
        >
          <span className="min-w-0 flex-1">
            Nu am putut citi parametrii sistemului de pe controler. Câmpurile sunt blocate până la reîncărcare.
          </span>
          {onRetryParams && (
            <button
              type="button"
              onClick={onRetryParams}
              className="sh-spring-tap inline-flex min-h-[34px] shrink-0 items-center rounded-xl border px-3 py-1 text-xs font-bold"
              style={{ background: 'var(--surface)', borderColor: 'var(--warn)', color: 'var(--fg)' }}
            >
              Reîncearcă
            </button>
          )}
        </div>
      )}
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

        <AdminZonesCard
          state={state}
          techMode={techMode}
          liveMode={liveMode}
          canManageDevice={canManageDevice}
          cloudOffline={isOffline}
          deviceDisplayName={deviceDisplayName}
          onRenameDevice={onRenameDevice}
          isBleScanning={isBleScanning}
          triggerBleScan={triggerBleScan}
          renderBleScanBanner={renderBleScanBanner}
          canAddZone={canAddZone}
          availableChannels={availableChannels}
          deletingZoneId={deletingZoneId}
          onSetBoardRelayCount={onSetBoardRelayCount}
          onAddZone={onAddZone}
          onRemoveZone={onRemoveZone}
          onUpdateZoneConfig={onUpdateZoneConfig}
          onSwapZoneRelays={onSwapZoneRelays}
        />

        <AdminWeatherSafetyCard
          state={state}
          techMode={techMode}
          readOnly={isOffline}
          paramsLocked={paramsLocked}
          paramError={paramError}
          setParamError={setParamError}
          setParamDraft={setParamDraft}
          onResetSafetyParams={onResetSafetyParams}
          onSetLocation={onSetLocation}
          onToggleWindowGuard={onToggleWindowGuard}
          renderParamGrid={renderParamGrid}
          renderSwitch={renderSwitch}
        />

        {!techMode && renderGasBillingCard(false)}

        {techMode && (
          <AdminSecurityBackupCard
            techMode={techMode}
            liveMode={liveMode}
            isCloudMode={isCloudMode}
            readOnly={isOffline}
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
          otaCheckBusy={otaCheckBusy}
          otaInstallingPending={otaInstallingPending}
          fallbackFwVersion={state.firmwareVersion}
          fallbackUiVersion={state.uiVersion}
          liveMode={liveMode}
          disabled={isOffline}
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
            disabled={isOffline}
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
      {tab === 'algo' && !isEsp32Lite && (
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
          readOnly={isOffline}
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
      {tab === 'sim' && simEnabled && (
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

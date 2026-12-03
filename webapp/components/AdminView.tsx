import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  Bluetooth,
  Cpu,
  Download,
  FileJson,
  Flame,
  Layers,
  LineChart,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Snowflake,
  Terminal,
  Trash2,
  Upload,
  Wind,
} from 'lucide-react';
import { AlgoAnalyticsView } from './AlgoAnalyticsView';
import { fetchBleBatteryHistory } from '../engine/esp32Api';
import {
  buildConfigExport,
  PARAM_SPECS,
  RELAY_CHANNELS,
  validateNumericParam,
  ZONE_CHART_COLORS,
  type ZoneConfigPatch,
} from '../engine/heatingEngine';
import type { BleBatteryRecord, HeatingSystemState, SystemParams } from '../engine/types';

type AdminTab = 'zones' | 'algo' | 'ble' | 'config' | 'console' | 'sim';

interface AdminViewProps {
  state: HeatingSystemState;
  liveMode?: boolean;
  consoleLog: string[];
  onRunConsoleCommand: (cmd: string) => void;
  onClearConsole: () => void;
  onUpdateParam: (key: keyof SystemParams, value: number | boolean) => { ok: boolean; error?: string };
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
  onSetBoardRelayCount: (count: 2 | 4 | 6 | 8) => void;
  onAddZone: () => void;
  onRemoveZone: (zoneId: number) => void;
  onUpdateZoneConfig: (zoneId: number, patch: ZoneConfigPatch) => void;
  onRunTpiLearningCycle: (zoneId: number) => void;
  onSelectAlgoZone?: (zoneId: number) => void;
}

export const AdminView: React.FC<AdminViewProps> = ({
  state,
  liveMode = false,
  consoleLog,
  onRunConsoleCommand,
  onClearConsole,
  onUpdateParam,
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
  onSetBoardRelayCount,
  onAddZone,
  onRemoveZone,
  onUpdateZoneConfig,
  onRunTpiLearningCycle,
  onSelectAlgoZone,
}) => {
  const [tab, setTab] = useState<AdminTab>('zones');
  const [paramDraft, setParamDraft] = useState<Record<string, string>>({});
  const [paramError, setParamError] = useState<string | null>(null);
  const [coordsDraft, setCoordsDraft] = useState<string | null>(null);
  const [cityQuery, setCityQuery] = useState('');
  const [cityLookupMsg, setCityLookupMsg] = useState<string | null>(null);
  const [batteryHistory, setBatteryHistory] = useState<BleBatteryRecord[]>([]);
  const [billingDay, setBillingDay] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('shh-billing-day'));
      return Number.isFinite(saved) && saved >= 1 && saved <= 28 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [importText, setImportText] = useState('');
  const [importReport, setImportReport] = useState<{
    ok: boolean;
    error?: string;
    applied: string[];
    skipped: Array<{ name: string; reason: string }>;
  } | null>(null);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState<number>(-1);
  const [scanningBle, setScanningBle] = useState(false);

  const handleParamSave = (key: keyof SystemParams) => {
    const raw = paramDraft[key];
    if (raw === undefined) return;
    const num = Number(raw.replace(',', '.'));
    const check = validateNumericParam(key, num);
    if (!check.ok) {
      setParamError(check.error ?? 'Valoare în afara limitelor.');
      return;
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

  const handleConsoleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    if (trimmed.toUpperCase() === 'CLEAR') {
      onClearConsole();
    } else {
      onRunConsoleCommand(trimmed);
    }
    setCmdHistory((prev) => [trimmed, ...prev].slice(0, 30));
    setHistIdx(-1);
    setCmdInput('');
  };

  const handleConsoleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(cmdHistory.length - 1, histIdx + 1);
      setHistIdx(nextIdx);
      setCmdInput(cmdHistory[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setCmdInput('');
      } else {
        const nextIdx = histIdx - 1;
        setHistIdx(nextIdx);
        setCmdInput(cmdHistory[nextIdx] ?? '');
      }
    }
  };

  const triggerBleScan = () => {
    setScanningBle(true);
    onScanBle();
    setTimeout(() => setScanningBle(false), 1200);
  };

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
    return () => {
      cancelled = true;
    };
  }, [tab, liveMode, state.bleSensors]);

  const allTabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode; simOnly?: boolean }> = [
    { id: 'zones', label: 'Zone & Parametri', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'algo', label: 'Algoritmi & Calibrare', icon: <LineChart className="h-3.5 w-3.5" /> },
    { id: 'ble', label: 'Senzori BLE & Relee', icon: <Bluetooth className="h-3.5 w-3.5" /> },
    { id: 'sim', label: 'Simulare & Defecte', icon: <Cpu className="h-3.5 w-3.5" />, simOnly: true },
    { id: 'console', label: 'Terminal CLI', icon: <Terminal className="h-3.5 w-3.5" /> },
    { id: 'config', label: 'Config JSON', icon: <FileJson className="h-3.5 w-3.5" /> },
  ];
  const tabs = liveMode ? allTabs.filter((t) => !t.simOnly) : allTabs;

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
            className="flex flex-col justify-between gap-2 rounded-2xl border p-3.5"
            style={{
              background: 'var(--elev)',
              borderColor: dirty ? 'var(--heat)' : 'var(--border)',
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`param-${spec.key}`} className="text-xs font-bold">
                  {spec.label}
                </label>
                {spec.safetyCritical && (
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase"
                    style={{ background: 'var(--surface)', color: 'var(--warn)' }}
                  >
                    Siguranță
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                {spec.description}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                Interval: {spec.min} – {spec.max} {spec.unit}
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  id={`param-${spec.key}`}
                  type="number"
                  step={spec.step}
                  value={draftVal}
                  onChange={(e) => {
                    setParamDraft((prev) => ({ ...prev, [spec.key]: e.target.value }));
                    setParamError(null);
                  }}
                  className="font-mono-tabular w-24 rounded-lg border px-2.5 py-1.5 text-right text-xs font-bold"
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
                  className="min-h-[32px] rounded-lg px-3 py-1 text-xs font-bold transition-opacity disabled:opacity-40"
                  style={
                    dirty
                      ? { background: 'var(--heat)', color: '#16171b' }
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

  const renderSwitch = (sw: { key: 'boilerLinkHeartbeat' | 'openLoopBypass' | 'pumpControlEnabled'; label: string; val: boolean }) => (
    <button
      key={sw.key}
      type="button"
      role="switch"
      aria-checked={sw.val}
      onClick={() => onUpdateParam(sw.key, !sw.val)}
      className="flex items-center justify-between rounded-xl border p-3 text-left text-xs font-semibold"
      style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
    >
      <span>{sw.label}</span>
      <span
        className="font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-bold"
        style={
          sw.val
            ? { background: 'var(--ok)', color: '#16171b' }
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

    const W = 720;
    const H = 200;
    const padL = 38;
    const padR = 14;
    const padT = 14;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const yOf = (pct: number) => padT + ((100 - Math.min(100, Math.max(0, pct))) / 100) * plotH;
    const xOf = (i: number) => (allMonths.length <= 1 ? padL + plotW / 2 : padL + (i / (allMonths.length - 1)) * plotW);

    return (
      <section className="sh-card p-5 lg:col-span-2" aria-label="Istoric baterie senzori BLE">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Battery className="h-4 w-4" style={{ color: 'var(--ok)' }} aria-hidden="true" />
              <span>Istoric baterie senzori BLE (1 dată / lună · max 36 luni)</span>
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              Evoluția lunară salvată în flash pentru fiecare senzor Xiaomi BLE. Prag avertizare baterie slabă: 20%.
            </p>
          </div>
        </div>

        {allMonths.length === 0 ? (
          <div
            className="mt-4 rounded-xl border p-4 text-center text-xs"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
          >
            Încă nu există eșantioane lunare salvate. Primul eșantion se înregistrează automat după sincronizarea orei și recepția senzorilor BLE.
          </div>
        ) : (
          <div className="mt-4">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img" aria-label="Grafic evoluție baterie senzori BLE">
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

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <div className="sh-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight">
            Admin &amp; Inginerie Controler
          </h1>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            FW v{state.firmwareVersion} · Placă {state.boardRelayCount} relee · {state.zones.length}{' '}
            {state.zones.length === 1 ? 'zonă configurată' : 'zone configurate'}
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Secțiuni administrare"
          className="flex flex-wrap items-center gap-1 rounded-xl border p-1"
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
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                style={
                  active
                    ? { background: 'var(--heat)', color: '#16171b' }
                    : { color: 'var(--muted)' }
                }
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 0: Dynamic Zone Configuration (2 / 4 / 6 / 8 relay boards) */}
      {tab === 'zones' && (
        <>
        <section className="sh-card p-5" aria-label="Configurare zone și placă de relee">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold">
                <Layers className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>Configurare Zone &amp; Placă de Relee</span>
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                Numărul de zone este complet configurabil (1–8 zone), indiferent dacă folosești o
                placă cu 2, 4, 6 sau 8 relee. Zonele adăugate apar automat în Panou, Program și grafice.
              </p>
            </div>

            <button
              type="button"
              disabled={!canAddZone}
              onClick={onAddZone}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-45"
              style={{ background: 'var(--heat)', color: '#16171b' }}
              title={
                canAddZone
                  ? 'Adaugă o zonă nouă de încălzire'
                  : `Limita plăcii de ${state.boardRelayCount} relee a fost atinsă`
              }
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Adaugă zonă ({state.zones.length}/{state.boardRelayCount})</span>
            </button>
          </div>

          {/* Relay board capacity selector */}
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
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
              className="flex flex-wrap items-center gap-1.5"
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
                    className="font-mono-tabular min-h-[34px] rounded-xl border px-3 py-1 text-xs font-bold transition-colors"
                    style={
                      active
                        ? { background: 'var(--heat)', borderColor: 'transparent', color: '#16171b' }
                        : { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }
                    }
                  >
                    {cnt} relee
                  </button>
                );
              })}
            </div>
          </div>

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
                          ? { background: 'var(--ok)', color: '#16171b' }
                          : { background: 'var(--surface)', color: 'var(--muted)' }
                      }
                    >
                      {z.enabled ? 'ACTIVĂ' : 'OPRITĂ'}
                    </button>
                    <button
                      type="button"
                      disabled={state.zones.length <= 1}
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
                    <input
                      id={`zone-name-${z.id}`}
                      type="text"
                      value={z.name}
                      onChange={(e) => onUpdateZoneConfig(z.id, { name: e.target.value })}
                      className="w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--fg)',
                      }}
                    />
                  </div>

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
                      onChange={(e) =>
                        onUpdateZoneConfig(z.id, { relayPin: Number(e.target.value) })
                      }
                      className="font-mono-tabular w-full rounded-xl border px-3 py-1.5 text-xs font-semibold"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--fg)',
                      }}
                    >
                      {availableChannels.map((ch) => (
                        <option
                          key={ch.pin}
                          value={ch.pin}
                          style={{ background: '#1f2025', color: '#ececf1' }}
                        >
                          {ch.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`zone-sensor-${z.id}`}
                      className="mb-1 block text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      Senzor Xiaomi BLE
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
                      <option value="" style={{ background: '#1f2025', color: '#ececf1' }}>
                        Neasociat (fără senzor)
                      </option>
                      {state.bleSensors.map((s) => (
                        <option
                          key={s.mac}
                          value={s.mac}
                          style={{ background: '#1f2025', color: '#ececf1' }}
                        >
                          {s.name} ({s.temp.toFixed(1)}°C)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`zone-offset-${z.id}`}
                      className="mb-1 block text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      Calibrare offset (-3.0 … +3.0 °C)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Scade offset pentru ${z.name}`}
                        onClick={() =>
                          onUpdateZoneConfig(z.id, {
                            tempOffset: Math.round((z.tempOffset - 0.1) * 10) / 10,
                          })
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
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
                        className="font-mono-tabular flex-1 rounded-xl border px-2 py-1.5 text-center text-xs font-bold"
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
                        className="flex h-8 w-8 items-center justify-center rounded-lg border font-bold"
                        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="sh-card mt-4 p-5" aria-label="Locație, ferestre și protecții hidraulice">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">Locație Meteo, Ferestre &amp; Protecții Hidraulice</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                Valorile din afara limitelor de siguranță sunt respinse automat fără a modifica configurația activă.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setParamDraft({});
                setParamError(null);
                onResetSafetyParams();
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Valori implicite §6</span>
            </button>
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
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div>
              <div className="text-xs font-bold">Locație meteo (Open-Meteo · lat, lon)</div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                Folosită pentru temperatura exterioară, tendința pe +2 h și prognoza pe 4 zile.
                {cityLookupMsg && (
                  <span className="ml-1.5 font-semibold" style={{ color: 'var(--heat)' }}>
                    {cityLookupMsg}
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Caută oraș meteo"
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const btn = e.currentTarget.nextElementSibling as HTMLButtonElement | null;
                    btn?.click();
                  }
                }}
                placeholder="Caută oraș (ex. Otopeni)"
                className="w-40 rounded-lg border px-2.5 py-1.5 text-xs"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                  color: 'var(--fg)',
                }}
              />
              <button
                type="button"
                onClick={async () => {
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
                    setCityLookupMsg(`Găsit: ${hit.name}${hit.country ? `, ${hit.country}` : ''} — apăsați Salvează.`);
                  } catch {
                    setCityLookupMsg('Eroare la căutarea orașului.');
                  }
                }}
                className="min-h-[32px] rounded-lg border px-2.5 py-1 text-xs font-semibold"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
              >
                Caută
              </button>
              <input
                type="text"
                aria-label="Coordonate locație meteo (lat,lon)"
                value={coordsDraft ?? state.weather.coords}
                onChange={(e) => setCoordsDraft(e.target.value)}
                placeholder="44.43,26.10"
                className="font-mono-tabular w-36 rounded-lg border px-2.5 py-1.5 text-xs font-bold"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                  color: 'var(--fg)',
                }}
              />
              {typeof window !== 'undefined' && window.isSecureContext && 'geolocation' in navigator && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        setCoordsDraft(`${pos.coords.latitude.toFixed(4)},${pos.coords.longitude.toFixed(4)}`);
                        setCityLookupMsg('Coordonate GPS preluate — apăsați Salvează.');
                      },
                      () => {
                        setCityLookupMsg('GPS indisponibil; folosiți căutarea după oraș.');
                      },
                      { timeout: 5000 },
                    );
                  }}
                  className="min-h-[32px] rounded-lg border px-2.5 py-1 text-xs font-semibold"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  GPS
                </button>
              )}
              <button
                type="button"
                disabled={coordsDraft === null || coordsDraft.trim() === state.weather.coords}
                onClick={() => {
                  const val = (coordsDraft ?? state.weather.coords).trim();
                  onSetLocation?.(val);
                  setCoordsDraft(null);
                  setCityLookupMsg(null);
                }}
                className="min-h-[32px] rounded-lg px-3 py-1 text-xs font-bold transition-opacity disabled:opacity-40"
                style={{ background: 'var(--heat)', color: '#16171b' }}
              >
                Salvează locația
              </button>
            </div>
          </div>

          {renderParamGrid([
            'windowThreshold',
            'frostTemp',
            'interlockDelay',
            'overrun',
            'burnerMinRun',
            'burnerMinPause',
          ])}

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
            })}
          </div>
        </section>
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

          <section className="sh-card p-5" aria-label="Gaze, facturare și reglare TPI">
            <h2 className="text-sm font-bold">Gaze, Facturare &amp; Reglare TPI</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
              Tariful gazului, ziua de facturare lunară și parametrii de reglare ai algoritmului.
            </p>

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

            <div
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
            >
              <div>
                <div className="text-xs font-bold">Ziua de facturare lunară a gazului</div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Folosită în panou pentru calculul consumului și costului pe factura curentă (ziua 1–28).
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <span style={{ color: 'var(--muted)' }}>Zi factură:</span>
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
                  }}
                  className="font-mono-tabular rounded-lg border px-2.5 py-1.5 text-xs font-bold"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d} style={{ background: '#1f2025', color: '#ececf1' }}>
                      Ziua {d}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {renderParamGrid(['gasPrice', 'gasFlameRate', 'hysteresis'])}
          </section>
        </div>
      )}

      {/* TAB 2: BLE Sensors & Relays */}
      {tab === 'ble' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="sh-card p-5" aria-label="Senzori Xiaomi BLE">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold">
                <Bluetooth className="h-4 w-4" style={{ color: 'var(--frost)' }} aria-hidden="true" />
                <span>Senzori Xiaomi BLE (NimBLE Passive Scan)</span>
              </h2>
              <button
                type="button"
                onClick={triggerBleScan}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanningBle ? 'animate-spin' : ''}`} />
                <span>{scanningBle ? 'Scanez...' : 'Scanează BLE'}</span>
              </button>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                    <th className="py-2 pr-3">Senzor / MAC</th>
                    <th className="px-2 py-2">Temp</th>
                    <th className="px-2 py-2">Bat</th>
                    <th className="px-2 py-2">RSSI</th>
                    <th className="px-2 py-2">Zonă</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {state.bleSensors.map((s) => (
                    <tr key={s.mac} style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{s.name}</div>
                        <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                          {s.mac}
                        </div>
                      </td>
                      <td className="font-mono-tabular px-2 py-2.5 font-bold">
                        {s.temp.toFixed(1)}°C
                      </td>
                      <td className="font-mono-tabular px-2 py-2.5">{s.bat}%</td>
                      <td className="font-mono-tabular px-2 py-2.5">{s.rssi} dBm</td>
                      <td className="px-2 py-2.5">
                        {s.zoneId > 0 ? (
                          <span
                            className="font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-bold"
                            style={{ background: 'var(--elev)', color: 'var(--ok)' }}
                          >
                            Z{s.zoneId}
                          </span>
                        ) : (
                          <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            Neasociat
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="sh-card p-5" aria-label="Matrice Relee și Test Manual">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold">
                <Radio className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                <span>Relee ({state.boardRelayCount} canale) &amp; Test Manual</span>
              </h2>
              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                Actuatori: {state.params.actuatorNormallyClosed ? 'NC (230V)' : 'NO'}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between rounded-xl border p-3 text-xs" style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}>
              <div>
                <div className="font-bold">Mod operare controler</div>
                <div style={{ color: 'var(--muted)' }}>
                  Testul manual al releelor este permis doar în modul MANUAL.
                </div>
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-pressed={state.boiler.autoMode}
                  onClick={() => onToggleAutoMode(true)}
                  className="rounded-lg px-2.5 py-1 text-xs font-bold"
                  style={
                    state.boiler.autoMode
                      ? { background: 'var(--heat)', color: '#16171b' }
                      : { background: 'var(--surface)', color: 'var(--muted)' }
                  }
                >
                  AUTO
                </button>
                <button
                  type="button"
                  aria-pressed={!state.boiler.autoMode}
                  onClick={() => onToggleAutoMode(false)}
                  className="rounded-lg px-2.5 py-1 text-xs font-bold"
                  style={
                    !state.boiler.autoMode
                      ? { background: 'var(--warn)', color: '#16171b' }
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
                  className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  <div>
                    <div className="font-bold">
                      {z.name}{' '}
                      <span className="font-mono-tabular font-normal" style={{ color: 'var(--muted)' }}>
                        ({z.relayLabel})
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      Senzor: {z.sensorName || 'Neasociat'} · TPI bază {z.learnedDuty.toFixed(1)}%
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={state.boiler.autoMode}
                    onClick={() => onManualRelayToggle(z.id)}
                    className="font-mono-tabular min-h-[34px] rounded-lg px-3 py-1 text-xs font-bold disabled:opacity-45"
                    style={
                      z.valveOpen
                        ? { background: 'var(--heat)', color: '#16171b' }
                        : { background: 'var(--surface)', color: 'var(--fg)' }
                    }
                  >
                    {z.valveOpen ? 'DESCHIS' : 'ÎNCHIS'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {renderBatteryChart()}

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
        </div>
      )}

      {/* TAB 3: Simulator & Fault Injector */}
      {tab === 'sim' && (
        <section className="sh-card p-5" aria-label="Simulator termic și injecție defecte">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">Simulator Fizic &amp; Fault Injector</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                Testează comportamentul protecțiilor hidraulice (interlock, overrun, DTC-101,
                fereastră deschisă, anti-îngheț) fără risc pe instalația reală.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                Viteză timp:
              </span>
              {([1, 10, 60] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  aria-pressed={state.simSpeed === sp}
                  onClick={() => onSetSimSpeed(sp)}
                  className="font-mono-tabular min-h-[34px] rounded-lg border px-3 py-1 text-xs font-bold"
                  style={
                    state.simSpeed === sp
                      ? { background: 'var(--heat)', borderColor: 'transparent', color: '#16171b' }
                      : { background: 'var(--elev)', borderColor: 'var(--border)' }
                  }
                >
                  ×{sp}
                </button>
              ))}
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
                      ? { background: 'var(--warn)', borderColor: 'transparent', color: '#16171b' }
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
                    {z.sensorOnline ? 'Simulează pierdere senzor (DTC-101)' : 'Restabilește senzor'}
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
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-2 text-xs">
              <Flame className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>
                Comandă directă centrală (433.92 MHz OOK):{' '}
                <strong>{state.boiler.on ? 'PORNITĂ' : 'OPRITĂ'}</strong>
              </span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onManualBoilerToggle(true)}
                className="min-h-[36px] rounded-xl px-3.5 py-1.5 text-xs font-bold"
                style={{ background: 'var(--heat)', color: '#16171b' }}
              >
                Comandă ON
              </button>
              <button
                type="button"
                onClick={() => onManualBoilerToggle(false)}
                className="min-h-[36px] rounded-xl border px-3.5 py-1.5 text-xs font-bold"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                Comandă OFF
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: Virtual Firmware Console CLI */}
      {tab === 'console' && (
        <section className="sh-card p-5" aria-label="Terminal virtual consolă firmware">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Terminal className="h-4 w-4" style={{ color: 'var(--heat)' }} aria-hidden="true" />
              <span>Consolă Virtuală ESP32 (Telnet :23 / HTTP CLI)</span>
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {['HELP', 'STATUS', 'ZONES', 'DIAG', 'BLE', 'CONFIG', 'EVENTS'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onRunConsoleCommand(c)}
                  className="font-mono-tabular rounded-lg border px-2 py-1 text-[11px] font-semibold"
                  style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                >
                  {c}
                </button>
              ))}
              <button
                type="button"
                onClick={onClearConsole}
                className="font-mono-tabular rounded-lg border px-2 py-1 text-[11px] font-semibold"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                CLEAR
              </button>
            </div>
          </div>

          <div
            className="font-mono-tabular mt-3 h-72 overflow-y-auto rounded-xl border p-3.5 text-xs leading-relaxed"
            style={{
              background: '#0b0c10',
              borderColor: 'var(--border)',
              color: '#d9e3f0',
            }}
            aria-live="polite"
          >
            {consoleLog.map((line, i) => (
              <div
                key={i}
                style={{
                  color: line.startsWith('>')
                    ? 'var(--heat)'
                    : line.startsWith('[ERR]')
                      ? 'var(--danger)'
                      : line.startsWith('[OK]')
                        ? 'var(--ok)'
                        : undefined,
                }}
              >
                {line}
              </div>
            ))}
          </div>

          <form onSubmit={handleConsoleSubmit} className="mt-3 flex gap-2">
            <label htmlFor="cli-input" className="sr-only">
              Comandă consolă
            </label>
            <input
              id="cli-input"
              type="text"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={handleConsoleKeyDown}
              placeholder="Scrie o comandă (ex: STATUS, ZONES, DIAG, HELP)..."
              className="font-mono-tabular flex-1 rounded-xl border px-3.5 py-2.5 text-xs font-medium"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--border)',
                color: 'var(--fg)',
              }}
            />
            <button
              type="submit"
              className="min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold"
              style={{ background: 'var(--heat)', color: '#16171b' }}
            >
              Trimite
            </button>
          </form>
        </section>
      )}

      {/* TAB 5: Config JSON Export / Import */}
      {tab === 'config' && (
        <section className="sh-card p-5" aria-label="Export și import configurație JSON">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">Export / Import Configurație (JSON)</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                Credențialele, contoarele și stările runtime nu sunt incluse niciodată în export.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleLoadExportIntoEditor}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
              >
                <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Încarcă configurația curentă</span>
              </button>
              <button
                type="button"
                onClick={handleExportDownload}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                style={{ background: 'var(--heat)', color: '#16171b' }}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Descarcă JSON</span>
              </button>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="config-json-area" className="mb-1.5 block text-xs font-semibold">
              JSON pentru import (validat pe limite §6)
            </label>
            <textarea
              id="config-json-area"
              rows={10}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='Lipește aici un fișier JSON format 1 (sau apasă "Încarcă configurația curentă" pentru test)...'
              className="font-mono-tabular w-full rounded-xl border p-3 text-xs"
              style={{
                background: 'var(--elev)',
                borderColor: 'var(--border)',
                color: 'var(--fg)',
              }}
            />
            <div className="mt-2.5 flex items-center justify-end">
              <button
                type="button"
                disabled={!importText.trim()}
                onClick={handleRunImport}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40"
                style={{ background: 'var(--heat)', color: '#16171b' }}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Validează și aplică import</span>
              </button>
            </div>
          </div>

          {importReport && (
            <div
              role="status"
              className="mt-3 rounded-xl border p-3.5 text-xs"
              style={{
                background: 'var(--elev)',
                borderColor: importReport.ok ? 'var(--ok)' : 'var(--danger)',
              }}
            >
              {!importReport.ok ? (
                <div className="font-semibold" style={{ color: 'var(--danger)' }}>
                  {importReport.error}
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="font-bold" style={{ color: 'var(--ok)' }}>
                    Import aplicat: {importReport.applied.length} setări actualizate,{' '}
                    {importReport.skipped.length} omise.
                  </div>
                  {importReport.skipped.length > 0 && (
                    <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--warn)' }}>
                      Omise:{' '}
                      {importReport.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

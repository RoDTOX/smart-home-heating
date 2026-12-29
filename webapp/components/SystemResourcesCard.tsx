import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, HardDrive, RefreshCw } from 'lucide-react';
import { apiGet } from '../engine/esp32Api';
import { AutoScrollText } from './controls';

interface TaskStackInfo {
  name: string;
  stackFree: number;
  stackFreeMin: number;
}

interface HeapHourPoint {
  h: number;
  min: number;
  avg: number;
  max: number;
}

interface MemDiagResponse {
  free: number;
  minFreeEver: number;
  largestBlock: number;
  internalFree: number;
  heapSize: number;
  uptime: number;
  fsTotal: number;
  fsUsed: number;
  appUsed?: number;
  appTotal?: number;
  nextTotal?: number;
  nvsUsed?: number;
  nvsTotal?: number;
  appVer?: string;
  nextVer?: string;
  partRunning: string;
  partNext: string;
  chipTemp?: number;
  tasks: TaskStackInfo[];
  heapHistory?: HeapHourPoint[];
}

const SIM_MEM_DATA: MemDiagResponse = {
  free: 98844,
  minFreeEver: 58100,
  largestBlock: 81908,
  internalFree: 99408,
  heapSize: 227244,
  uptime: 130200,
  fsTotal: 1441792,
  fsUsed: 307200,
  appUsed: 1305360,
  appTotal: 1310720,
  nextTotal: 1310720,
  nvsUsed: 112,
  nvsTotal: 630,
  appVer: '1.12.14.01',
  nextVer: '1.12.11.03',
  partRunning: 'app0',
  partNext: 'app1',
  chipTemp: 62.5,
  tasks: [
    { name: 'loopTask', stackFree: 3272, stackFreeMin: 3272 },
    { name: 'ctl', stackFree: 2116, stackFreeMin: 2116 },
    { name: 'wifi', stackFree: 4448, stackFreeMin: 4448 },
    { name: 'tiT', stackFree: 1376, stackFreeMin: 1376 },
    { name: 'btController', stackFree: 2116, stackFreeMin: 2116 },
    { name: 'nimble_host', stackFree: 1960, stackFreeMin: 1960 },
    { name: 'wx', stackFree: 852, stackFreeMin: 852 },
  ],
  heapHistory: [
    { h: 22, min: 76, avg: 95, max: 102 },
    { h: 23, min: 82, avg: 97, max: 103 },
    { h: 0, min: 88, avg: 99, max: 103 },
    { h: 1, min: 89, avg: 99, max: 103 },
    { h: 2, min: 90, avg: 99, max: 103 },
    { h: 3, min: 86, avg: 98, max: 103 },
    { h: 4, min: 88, avg: 99, max: 103 },
    { h: 5, min: 87, avg: 99, max: 103 },
    { h: 6, min: 74, avg: 96, max: 102 },
    { h: 7, min: 68, avg: 93, max: 101 },
    { h: 8, min: 79, avg: 96, max: 102 },
    { h: 9, min: 85, avg: 98, max: 102 },
  ],
};

function fmtKb(bytes: number): string {
  return (bytes / 1024).toFixed(1);
}

function fmtStack(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

export interface CloudResourcesSummary {
  freeHeapBytes: number;
  loopStackFree?: number;
  controlStackFree?: number;
  longestTickDelayMs?: number;
  longestLoopPauseMs?: number;
  fwVersion?: string;
  uiVersion?: string;
  fwSize?: number;
  uiSize?: number;
}

export const SystemResourcesCard: React.FC<{
  liveMode?: boolean;
  isCloudMode?: boolean;
  cloudSummary?: CloudResourcesSummary;
}> = ({
  liveMode,
  isCloudMode = false,
  cloudSummary,
}) => {
  const [mem, setMem] = useState<MemDiagResponse | null>(liveMode ? null : SIM_MEM_DATA);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMem = useCallback(async () => {
    if (isCloudMode) {
      setError(null);
      return;
    }
    if (!liveMode) {
      setMem(SIM_MEM_DATA);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const data = await apiGet<MemDiagResponse>('api/diag/mem');
      setMem(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la citirea api/diag/mem');
    } finally {
      setLoading(false);
    }
  }, [liveMode, isCloudMode]);

  useEffect(() => {
    if (isCloudMode) return;
    void loadMem();
    if (!liveMode) return;
    const id = window.setInterval(() => {
      void loadMem();
    }, 15000);
    return () => window.clearInterval(id);
  }, [liveMode, isCloudMode, loadMem]);

  const totalHeap = mem?.heapSize || 1;
  const freeHeap = mem?.free ?? 0;
  const usedHeap = Math.max(0, totalHeap - freeHeap);
  const usedHeapPct = Math.min(100, Math.max(0, Math.round((usedHeap / totalHeap) * 100)));
  const freeHeapPct = Math.max(0, 100 - usedHeapPct);
  const heapBarColor =
    freeHeap >= 75000 ? 'var(--ok)' : freeHeap >= 60000 ? 'var(--warn)' : 'var(--danger)';

  const appTotal = mem?.appTotal || 1310720;
  const appUsed = mem?.appUsed ?? 0;
  const appPct = appTotal > 0 ? Math.min(100, Math.round((appUsed / appTotal) * 1000) / 10) : 0;
  const appMarginBytes = Math.max(0, appTotal - appUsed);
  const nextTotal = mem?.nextTotal || 1310720;

  const fsTotal = mem?.fsTotal || 1;
  const fsUsed = mem?.fsUsed ?? 0;
  const fsFree = Math.max(0, fsTotal - fsUsed);
  const fsPct = Math.min(100, Math.round((fsUsed / fsTotal) * 1000) / 10);

  const nvsUsed = mem?.nvsUsed ?? 0;
  const nvsTotal = mem?.nvsTotal ?? 0;
  const nvsPct = nvsTotal > 0 ? Math.min(100, Math.round((nvsUsed / nvsTotal) * 1000) / 10) : 0;

  const buildOtaSlot = (slotName: 'app0' | 'app1', label: string) => {
    const isActive = mem?.partRunning === slotName;
    if (isActive) {
      const barColor = appPct >= 95 ? 'var(--warn)' : 'var(--tint)';
      return {
        name: `${slotName} (${label})`,
        badge: 'ACTIV',
        badgeColor: 'var(--ok)',
        role: 'Firmware curent în execuție',
        usageText: `${Math.round(appUsed / 1024)} / ${Math.round(appTotal / 1024)} KB (${appPct}%)`,
        subText: `Marjă liberă: ${appMarginBytes >= 1024 ? `${fmtKb(appMarginBytes)} KB` : `${appMarginBytes} B`}`,
        pct: appPct,
        barColor,
        version: mem?.appVer ? `FW v${mem.appVer}` : '—',
      };
    }
    return {
      name: `${slotName} (${label})`,
      badge: 'REZERVĂ OTA',
      badgeColor: 'var(--muted)',
      role: 'Slot pereche pentru următorul update Wi-Fi',
      usageText: `${Math.round(nextTotal / 1024)} KB disponibili`,
      subText: mem?.partNext === slotName ? 'Țintă la următorul OTA flash' : 'Inactiv',
      pct: 0,
      barColor: 'var(--tint)',
      version: mem?.nextVer ? `Anterior: ${mem.nextVer}` : 'Fără header',
    };
  };

  const partitions = mem
    ? [
        {
          name: 'Boot + NVS',
          badge: 'SISTEM',
          badgeColor: 'var(--tint)',
          role: 'Bootloader & setări salvate (Wi-Fi, parole, zone, TPI)',
          usageText:
            nvsTotal > 0
              ? `${nvsUsed} / ${nvsTotal} intrări NVS (${nvsPct}%)`
              : '64 KB rezervați',
          subText: '64 KB alocați (Bootloader + tabelă partiții + NVS 20 KB)',
          pct: nvsPct,
          barColor: 'var(--tint)',
          version: 'ESP-IDF / NVS',
        },
        buildOtaSlot('app0', 'OTA 1'),
        buildOtaSlot('app1', 'OTA 2'),
        {
          name: 'LittleFS (Fișiere)',
          badge: 'DATE / UI',
          badgeColor: 'var(--ok)',
          role: 'UI Web (index.html.gz), istoric 24h/5d, loguri TPI & DTC',
          usageText: `${Math.round(fsUsed / 1024)} / ${Math.round(fsTotal / 1024)} KB (${fsPct}%)`,
          subText: `Liber: ${Math.round(fsFree / 1024)} KB (${Math.max(0, 100 - fsPct).toFixed(1)}%)`,
          pct: fsPct,
          barColor: 'var(--ok)',
          version: 'UI v2.0.0',
        },
      ]
    : [];

  // SVG chart dimensions aligned with AdminView / Charts (520x176, fontSize 10)
  const W = 520;
  const H = 176;
  const padL = 36;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxY = Math.max(120, Math.ceil((totalHeap / 1024) / 20) * 20);
  const toY = (kb: number) => padT + plotH - (Math.min(maxY, Math.max(0, kb)) / maxY) * plotH;
  const history = mem?.heapHistory ?? [];

  if (isCloudMode) {
    const cFree = cloudSummary?.freeHeapBytes ?? 0;
    const cTotalHeap = 278528; // ESP32-WROOM-32E typical runtime heap pool
    const cUsedHeap = Math.max(0, cTotalHeap - cFree);
    const cUsedPct = Math.min(100, Math.max(0, Math.round((cUsedHeap / cTotalHeap) * 100)));
    const cHeapColor =
      cFree >= 75000 ? 'var(--ok)' : cFree >= 60000 ? 'var(--warn)' : 'var(--danger)';

    const cFwTotal = 1835008; // 1.75 MB OTA app slot (partitions_sh.csv)
    const cFwUsed = cloudSummary?.fwSize ?? 0;
    const cFwPct = cFwUsed > 0 ? Math.min(100, Math.round((cFwUsed / cFwTotal) * 1000) / 10) : 0;

    const cFsTotal = 458752; // 448 KB LittleFS partition
    const cUiUsed = cloudSummary?.uiSize ?? 0;
    const cUiPct = cUiUsed > 0 ? Math.min(100, Math.round((cUiUsed / cFsTotal) * 1000) / 10) : 0;

    const cloudTasks: Array<{ name: string; free?: number }> = [
      { name: 'loopTask', free: cloudSummary?.loopStackFree },
      { name: 'ctl (Control)', free: cloudSummary?.controlStackFree },
    ].filter((t) => typeof t.free === 'number' && t.free > 0);

    return (
      <section className="sh-card p-4 sm:p-5" aria-label="Resurse sistem ESP32">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Cpu className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Resurse Sistem (RAM, Stack &amp; Partiții Flash)</span>
          </h2>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
            style={{ background: 'var(--elev)', color: 'var(--muted)' }}
          >
            Cloud · Snapshot live
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {/* RAM Heap */}
          <div
            className="rounded-2xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold" style={{ color: 'var(--muted)' }}>RAM (Heap liber)</span>
              <span className="font-mono-tabular font-bold" style={{ color: cHeapColor }}>
                {cFree > 0 ? `${fmtKb(cFree)} KB` : '—'}
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface)' }}>
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${cFree > 0 ? cUsedPct : 0}%`, background: cHeapColor }}
              />
            </div>
            <p className="mt-1.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              Prag alarmă DTC-402: ≥ 60 KB · ocupat ~{cUsedPct}%
            </p>
          </div>

          {/* Stack tasks */}
          <div
            className="rounded-2xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              Stack task-uri critice
            </div>
            {cloudTasks.length > 0 ? (
              <div className="mt-1.5 space-y-1 text-xs">
                {cloudTasks.map((t) => (
                  <div key={t.name} className="flex items-center justify-between">
                    <span className="font-mono-tabular text-[11px]">{t.name}</span>
                    <span
                      className="font-mono-tabular text-[11px] font-bold"
                      style={{ color: (t.free ?? 0) >= 1500 ? 'var(--ok)' : 'var(--warn)' }}
                    >
                      {fmtStack(t.free ?? 0)} liber
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px]" style={{ color: 'var(--muted)' }}>—</p>
            )}
            {(cloudSummary?.longestTickDelayMs != null || cloudSummary?.longestLoopPauseMs != null) && (
              <p className="mt-1.5 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                Max tick: {cloudSummary.longestTickDelayMs ?? 0} ms
                {cloudSummary.longestLoopPauseMs != null ? ` · loop: ${cloudSummary.longestLoopPauseMs} ms` : ''}
              </p>
            )}
          </div>

          {/* Flash partitions */}
          <div
            className="rounded-2xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
              Partiții Flash (OTA &amp; LittleFS)
            </div>
            <div className="mt-1.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <AutoScrollText className="min-w-0 flex-1">
                  OTA {cloudSummary?.fwVersion ? `fw-${cloudSummary.fwVersion}` : ''}
                </AutoScrollText>
                <span className="font-mono-tabular shrink-0 font-bold">
                  {cFwUsed > 0 ? `${Math.round(cFwUsed / 1024)} / 1792 KB (${cFwPct}%)` : '1792 KB'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <AutoScrollText className="min-w-0 flex-1">
                  LittleFS {cloudSummary?.uiVersion && cloudSummary.uiVersion !== 'unknown' ? `ui-${cloudSummary.uiVersion}` : ''}
                </AutoScrollText>
                <span className="font-mono-tabular shrink-0 font-bold">
                  {cUiUsed > 0 ? `${Math.round(cUiUsed / 1024)} / 448 KB (${cUiPct}%)` : '448 KB'}
                </span>
              </div>
            </div>
            <p className="mt-1.5 text-[10px]" style={{ color: 'var(--muted)' }}>
              Istoric RAM &amp; toate task-urile FreeRTOS disponibile pe LAN.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sh-card p-4 sm:p-5" aria-label="Resurse sistem ESP32">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Cpu className="h-4 w-4 shrink-0" style={{ color: 'var(--heat)' }} aria-hidden="true" />
            <span>Resurse Sistem (RAM, Stack & Partiții Flash)</span>
          </h2>
          {mem && (
            <p className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
              Uptime {Math.floor(mem.uptime / 3600)}h {Math.floor((mem.uptime % 3600) / 60)}m
              {mem.chipTemp !== undefined ? ` · Chip ${mem.chipTemp.toFixed(1)}°C` : ''}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadMem()}
          disabled={loading}
          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
          style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Actualizează</span>
        </button>
      </div>

      {error && (
        <p className="mt-2 rounded-lg border px-3 py-1.5 text-xs" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      {mem && (
        <>
          {/* RAM (Heap) Summary Bar */}
          <div
            className="mt-3.5 rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
              <span>RAM (Heap) ocupat</span>
              <span className="font-mono-tabular" style={{ color: heapBarColor }}>
                {usedHeapPct}% ocupat · {freeHeapPct}% liber
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-mono-tabular text-sm font-bold">
                {fmtKb(usedHeap)}{' '}
                <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                  / {fmtKb(totalHeap)} KB
                </span>
              </div>
              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--muted)' }}>
                Liber: {fmtKb(freeHeap)} KB · Bloc max: {fmtKb(mem.largestBlock)} KB
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface)' }}>
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${usedHeapPct}%`, background: heapBarColor }}
              />
            </div>
          </div>

          {/* 4-Partition Flash Table (4 MB) */}
          <div
            className="mt-3 rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold">
                <HardDrive className="h-3.5 w-3.5" style={{ color: 'var(--tint)' }} aria-hidden="true" />
                Partiții Flash (4 MB = 4096 KB)
              </span>
              <span className="text-[10.5px]" style={{ color: 'var(--muted)' }}>
                OTA alternează între app0 și app1 · LittleFS păstrează UI și loguri
              </span>
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {partitions.map((p) => (
                <div
                  key={p.name}
                  className="rounded-lg border p-2.5"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-code font-semibold">{p.name}</span>
                    <span className="font-mono-tabular text-[10.5px] font-bold" style={{ color: p.badgeColor }}>
                      {p.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                    {p.role}
                  </p>
                  <div className="font-mono-tabular mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold">{p.usageText}</span>
                    <span style={{ color: 'var(--muted)' }}>{p.version}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--elev)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${Math.min(100, p.pct)}%`, background: p.barColor }}
                    />
                  </div>
                  <p className="font-mono-tabular mt-1 text-[10px]" style={{ color: 'var(--muted)' }}>
                    {p.subText}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 12h Min/Avg/Max Free RAM SVG Chart */}
          <div
            className="mt-3 rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold">Istoric RAM liber pe 12 ore (Min / Medie / Max)</span>
              <div className="flex flex-wrap items-center gap-3 text-[10.5px]" style={{ color: 'var(--muted)' }}>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-2.5 w-2 rounded-xs" style={{ background: 'var(--tint)', opacity: 0.55 }} />
                  Min–Max
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-2 w-2 rounded-full" style={{ background: 'var(--heat)' }} />
                  Medie
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="inline-block h-0.5 w-3" style={{ background: 'var(--danger)' }} />
                  60 KB (DTC-402)
                </span>
              </div>
            </div>

            {history.length === 0 ? (
              <p className="py-6 text-center text-xs" style={{ color: 'var(--muted)' }}>
                Se colectează primul eșantion orar (așteaptă 10s sau apasă Actualizează).
              </p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="block max-h-[210px] w-full min-w-[380px] sm:min-w-0"
                  role="img"
                  aria-label="Istoric RAM liber Min Medie Max pe 12 ore"
                >
                  {/* Y gridlines */}
                  {[0, 60, 120, 180, maxY]
                    .filter((v, idx, arr) => v <= maxY && arr.indexOf(v) === idx)
                    .map((tick) => {
                      const y = toY(tick);
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={W - padR}
                            y2={y}
                            stroke="var(--border)"
                            strokeWidth="0.8"
                          />
                          <text
                            x={padL - 5}
                            y={y + 3}
                            textAnchor="end"
                            fill="var(--muted)"
                            fontSize="10"
                            className="font-mono-tabular"
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                  {/* Reference threshold 75 KB (recovery) & 60 KB (DTC-402) */}
                  <line
                    x1={padL}
                    y1={toY(75)}
                    x2={W - padR}
                    y2={toY(75)}
                    stroke="var(--warn)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.7"
                  />
                  <line
                    x1={padL}
                    y1={toY(60)}
                    x2={W - padR}
                    y2={toY(60)}
                    stroke="var(--danger)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />

                  {/* Bars */}
                  {(() => {
                    const cols = Math.max(history.length, 6);
                    const step = plotW / cols;
                    const barW = Math.min(22, Math.max(10, step * 0.48));
                    const offset = (cols - history.length) * step;

                    return history.map((pt, idx) => {
                      const cx = padL + offset + idx * step + step / 2;
                      const yMax = toY(pt.max);
                      const yMin = toY(pt.min);
                      const yAvg = toY(pt.avg);
                      const barH = Math.max(4, yMin - yMax);
                      const dipDanger = pt.min < 60;
                      const hourLabel = pt.h >= 0 ? `${String(pt.h).padStart(2, '0')}h` : `-${history.length - 1 - idx}h`;

                      return (
                        <g key={`${idx}-${pt.h}`}>
                          <rect
                            x={cx - barW / 2}
                            y={yMax}
                            width={barW}
                            height={barH}
                            rx="3"
                            fill={dipDanger ? 'var(--danger)' : 'var(--tint)'}
                            opacity="0.55"
                          />
                          <line
                            x1={cx - barW / 2 - 2}
                            y1={yAvg}
                            x2={cx + barW / 2 + 2}
                            y2={yAvg}
                            stroke="var(--heat)"
                            strokeWidth="2"
                          />
                          <circle cx={cx} cy={yAvg} r="2.6" fill="var(--heat)" />
                          <text
                            x={cx}
                            y={Math.max(10, yMax - 4)}
                            textAnchor="middle"
                            fill="var(--fg)"
                            fontSize="10"
                            className="font-mono-tabular"
                          >
                            {pt.avg}
                          </text>
                          <text
                            x={cx}
                            y={H - 8}
                            textAnchor="middle"
                            fill="var(--muted)"
                            fontSize="10"
                            className="font-mono-tabular"
                          >
                            {hourLabel}
                          </text>
                        </g>
                      );
                    });
                  })()}
                </svg>
              </div>
            )}
          </div>

          {/* Stack per Task */}
          <div
            className="mt-3 rounded-xl border p-3"
            style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold">Stack liber per Task (FreeRTOS)</span>
              <span className="text-[10.5px]" style={{ color: 'var(--muted)' }}>
                Rezervă privată minimă rămasă (critic &lt; 400 B)
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {mem.tasks.map((t) => {
                const badgeColor =
                  t.stackFree >= 800
                    ? 'var(--ok)'
                    : t.stackFree >= 400
                      ? 'var(--warn)'
                      : 'var(--danger)';
                const badgeLabel = t.stackFree >= 800 ? 'OK' : t.stackFree >= 400 ? 'Strâns' : 'Critic';
                return (
                  <div
                    key={t.name}
                    className="rounded-lg border px-2.5 py-2"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px]">
                      <AutoScrollText className="font-code min-w-0 flex-1 font-semibold">{t.name}</AutoScrollText>
                      <span className="font-mono-tabular font-bold" style={{ color: badgeColor }}>
                        {badgeLabel}
                      </span>
                    </div>
                    <div className="font-mono-tabular mt-0.5 text-xs font-bold">
                      {fmtStack(t.stackFree)}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[10.5px]" style={{ color: 'var(--muted)' }}>
              Heap = RAM comun · Stack = RAM privat per task · Flash = stocare permanentă (Boot/NVS + app0/app1 OTA + LittleFS)
            </p>
          </div>
        </>
      )}
    </section>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { AdminView } from './components/AdminView';
import { AssistantDrawer } from './components/AssistantDrawer';
import { AwayModal } from './components/AwayModal';
import { CloudAuthScreen, CloudEmptyDevices, CloudOfflineBanner, CloudTopBar, CloudVerifyBanner, fmtErr as fmtCloudErr } from './components/CloudShell';
import { useDialog } from './components/controls';
import { GasReadingModal } from './components/GasReadingModal';
import { Header, MobileTabBar, type ActiveView } from './components/Header';
import { LanAuthModal } from './components/LanAuthModal';
import { LanMenuButton } from './components/LanMenuButton';
import { BoilerIsland, GasIsland, WeatherIsland } from './components/LeftColumn';
import { LinkStatusBanner } from './components/LinkStatusBanner';
import { RightColumn } from './components/RightColumn';
import { ScheduleView } from './components/ScheduleView';
import { UserGuideModal } from './components/UserGuideModal';
import { WeatherBackdrop } from './components/WeatherBackdrop';
import { ZoneCard } from './components/ZoneCard';
import { OtaInstallModal } from './components/OtaInstallModal';
import {
  loadCachedLiveState,
  saveCachedLiveState,
  tickLiveTimers1s,
  useThemeSync,
} from './hooks/useLiveThemeAndCache';
import { useOtaManager } from './hooks/useOtaManager';
import type { AssistantToolContext } from './engine/assistantTools';
import {
  APP_UI_LABEL,
  addZone,
  applyConfigImport,
  epochToLocalDatetimeValue,
  applyScheduleToZones,
  clearZoneBoost,
  createInitialSystemState,
  createLiveSeedState,
  DEFAULT_PARAMS,
  executeConsoleCommand,
  OUTDOOR_BAND_LABELS,
  recordGasMeterReading,
  removeZone,
  resetScheduleFactory,
  round1,
  runZoneTpiLearningCycle,
  setBoardRelayCount,
  setZoneTarget,
  tickSystemState,
  toggleAwayMode,
  updateZoneConfig,
  validateNumericParam,
  type ZoneConfigPatch,
} from './engine/heatingEngine';
import {
  apiGet,
  apiPost,
  applyWeatherCache,
  clearAdminPassword,
  fetchLiveSystemState,
  friendlyOtaError,
  getPendingWritesCount,
  hasAdminPassword,
  invalidateWeatherCache,
  refreshWeather,
  resolveOtaDisplay,
  subscribePendingWrites,
  setAdminPassword,
  setAuthRequiredHandler,
  setCloudDeviceId,
  triggerSystemReboot,
  type LiveFetchResult,
  type LiveSnapshot,
} from './engine/esp32Api';
import {
  cloudClaimDevice,
  cloudListDevices,
  cloudLogout,
  cloudMe,
  cloudRenameDevice,
  cloudVerifyEmail,
  detectHubMode,
  fetchLocalCloudStatus,
  startLocalCloudPair,
  unpairLocalCloud,
  type CloudDevice,
  type CloudUser,
  type LocalCloudStatus,
} from './engine/cloudApi';
import {
  buildTenantDeviceKey,
  clearAllTenantClientCaches,
} from './engine/tenantStorage';
import type {
  HeatingSystemState,
  ScheduleMode,
  ScheduleMoment,
  ScheduleState,
  SystemParams,
} from './engine/types';

const DAYS_RO = ['Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă'];
const MONTHS_RO = [
  'Ianuarie',
  'Februarie',
  'Martie',
  'Aprilie',
  'Mai',
  'Iunie',
  'Iulie',
  'August',
  'Septembrie',
  'Octombrie',
  'Noiembrie',
  'Decembrie',
];

const SYNC_MAX_AGE_MS = 45 * 1000;

const IS_ESP32_LITE = typeof __IS_ESP32_LITE__ !== 'undefined' && __IS_ESP32_LITE__;
const SIM_ENABLED = typeof __SIM_ENABLED__ === 'undefined' || __SIM_ENABLED__;

const isSimForced = (): boolean =>
  SIM_ENABLED && typeof window !== 'undefined' && window.location.search.includes('sim=1');



export const App: React.FC = () => {
  const [initialCache] = useState<HeatingSystemState | null>(() =>
    isSimForced() ? null : loadCachedLiveState(),
  );
  const [themeId, setThemeId] = useThemeSync();
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [expandedZoneId, setExpandedZoneId] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem('shh-ui-expanded-zone');
      // First visit: keep all zone charts collapsed until tapped for a cleaner dashboard
      if (saved === null || saved === 'none') return null;
      const n = Number(saved);
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('shh-ui-expanded-zone', expandedZoneId === null ? 'none' : String(expandedZoneId));
    } catch {
      // ignore storage errors
    }
  }, [expandedZoneId]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [lanBannerDismissed, setLanBannerDismissed] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('shh-lan-cloud-banner-dismissed') === '1';
    } catch {
      return false;
    }
  });
  const openGuide = () => {
    if (IS_ESP32_LITE) {
      window.open('https://heating.mysmarthome.cc/guide', '_blank', 'noopener,noreferrer');
      return;
    }
    setGuideOpen(true);
  };
  const [voiceActive, setVoiceActive] = useState(false);
  const [gasModalOpen, setGasModalOpen] = useState(false);
  const [awayModalOpen, setAwayModalOpen] = useState(false);
  const [awayBusy, setAwayBusy] = useState(false);
  const [pendingWrites, setPendingWrites] = useState(() => getPendingWritesCount());
  const [syncPhase, setSyncPhase] = useState<'idle' | 'saving' | 'saved'>('idle');
  const syncPhaseRef = React.useRef<'idle' | 'saving' | 'saved'>('idle');
  const syncShowTimerRef = React.useRef<number | null>(null);
  const syncHideTimerRef = React.useRef<number | null>(null);

  const setSyncPhaseSafe = (next: 'idle' | 'saving' | 'saved') => {
    syncPhaseRef.current = next;
    setSyncPhase(next);
  };

  useEffect(() => subscribePendingWrites(setPendingWrites), []);

  useEffect(() => {
    if (syncShowTimerRef.current) {
      window.clearTimeout(syncShowTimerRef.current);
      syncShowTimerRef.current = null;
    }
    if (pendingWrites > 0) {
      if (syncHideTimerRef.current) {
        window.clearTimeout(syncHideTimerRef.current);
        syncHideTimerRef.current = null;
      }
      if (syncPhaseRef.current === 'idle' || syncPhaseRef.current === 'saved') {
        syncShowTimerRef.current = window.setTimeout(() => {
          syncShowTimerRef.current = null;
          setSyncPhaseSafe('saving');
        }, 180);
      }
    } else if (syncPhaseRef.current === 'saving') {
      setSyncPhaseSafe('saved');
      if (syncHideTimerRef.current) window.clearTimeout(syncHideTimerRef.current);
      syncHideTimerRef.current = window.setTimeout(() => {
        syncHideTimerRef.current = null;
        setSyncPhaseSafe('idle');
      }, 1100);
    }
  }, [pendingWrites]);

  useEffect(() => {
    return () => {
      if (syncShowTimerRef.current) window.clearTimeout(syncShowTimerRef.current);
      if (syncHideTimerRef.current) window.clearTimeout(syncHideTimerRef.current);
    };
  }, []);
  const [awayTempDraft, setAwayTempDraft] = useState(16.0);
  const [awayPerRoomDraft, setAwayPerRoomDraft] = useState(false);
  const [awayPerZoneDraft, setAwayPerZoneDraft] = useState<Record<number, number>>({});
  const [deletingZoneId, setDeletingZoneId] = useState<number | null>(null);
  const [awayNoReturnDate, setAwayNoReturnDate] = useState(false);
  const [awayReturnLocal, setAwayReturnLocal] = useState(() => {
    const d = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    d.setHours(18, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const toastSeqRef = React.useRef(0);
  const [authUnlocked, setAuthUnlocked] = useState<boolean>(() => isSimForced() || hasAdminPassword());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPassInput, setAuthPassInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [showForgotHint, setShowForgotHint] = useState(false);
  const pendingAuthQueueRef = React.useRef<Array<{ retry: () => Promise<void>; cancel?: () => void }>>([]);
  const zoneConfigTimerRef = React.useRef<Record<number, number>>({});
  const zoneConfigPatchRef = React.useRef<Record<number, ZoneConfigPatch>>({});

  useEffect(() => {
    setAuthRequiredHandler((retry, cancel) => {
      pendingAuthQueueRef.current.push({ retry, cancel });
      setAuthError(null);
      setAuthModalOpen(true);
    });
    return () => setAuthRequiredHandler(null);
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pass = authPassInput.trim();
    if (!pass) {
      setAuthError('Introdu parola de acces.');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    setAdminPassword(pass);
    try {
      await apiPost('api/auth/verify');
      setAuthUnlocked(true);
      setAuthModalOpen(false);
      setAuthPassInput('');
      setShowForgotHint(false);
      const queue = pendingAuthQueueRef.current.splice(0);
      if (queue.length > 0) {
        await Promise.all(queue.map((item) => item.retry()));
      } else {
        showToast('Acces autorizat și salvat pe acest dispozitiv.');
      }
    } catch {
      clearAdminPassword();
      setAuthError('Parolă incorectă.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    clearAdminPassword();
    setAuthUnlocked(false);
    setAuthPassInput('');
    setAuthError(null);
    showToast('Deconectat de pe acest dispozitiv.');
  };

  const handleChangeAdminPassword = async (
    oldPass: string,
    newPass: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const oldTrim = oldPass.trim();
    const newTrim = newPass.trim();
    if (!oldTrim) return { ok: false, error: 'Introdu parola curentă.' };
    if (newTrim.length < 8) {
      return { ok: false, error: 'Parola nouă trebuie să aibă minim 8 caractere.' };
    }
    if (!liveMode) {
      setAdminPassword(newTrim);
      showToast('Parolă salvată (mod simulator).');
      return { ok: true };
    }
    try {
      // Verify current password first via X-SH-Pass (never overwrites reverse-proxy Authorization)
      const verifyRes = await fetch('api/auth/verify', {
        method: 'POST',
        headers: { 'X-SH-Pass': oldTrim, 'X-Requested-With': 'fetch' },
      });
      if (!verifyRes.ok) {
        return { ok: false, error: 'Parola curentă este incorectă.' };
      }
      setAdminPassword(oldTrim);
      await apiPost('api/config/credentials', { user: 'admin', pass: newTrim });
      setAdminPassword(newTrim);
      showToast('Parola locală a fost actualizată.');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Eroare la salvarea parolei.' };
    }
  };
  const [now, setNow] = useState(() => new Date());
  const [liveReady, setLiveReady] = useState<boolean>(() => isSimForced());
  const [liveMode, setLiveMode] = useState<boolean>(false);
  const [liveConnectError, setLiveConnectError] = useState<string | null>(null);
  const [liveFw, setLiveFw] = useState<string | null>(null);
  // Link health: when the board stops answering the panel must say so instead of showing old values as live
  const [lastSyncAt, setLastSyncAt] = useState<number>(0);
  const [pollFailures, setPollFailures] = useState(0);
  const [historyReady, setHistoryReady] = useState<boolean>(() => isSimForced());
  const livePullRef = useRef<(forceHeavy?: boolean) => Promise<void>>(async () => {});
  const [hubModeChecked, setHubModeChecked] = useState<boolean>(() => isSimForced());
  const [isCloudMode, setIsCloudMode] = useState(false);
  const [cloudSmtpConfigured, setCloudSmtpConfigured] = useState(true);
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);
  const [cloudDevices, setCloudDevices] = useState<CloudDevice[]>([]);
  const [cloudSelectedId, setCloudSelectedId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('shh-cloud-device-v1');
    } catch {
      return null;
    }
  });
  const [cloudWaitingHeartbeat, setCloudWaitingHeartbeat] = useState(false);
  const [loadedCloudDeviceId, setLoadedCloudDeviceId] = useState<string | null>(null);
  const tenantDeviceKey = buildTenantDeviceKey(isCloudMode, cloudUser?.id, cloudSelectedId);
  const selectCloudDevice = (id: string | null) => {
    setLoadedCloudDeviceId(null);
    setCloudSelectedId(id);
    setCloudDeviceId(id);
    setCloudWaitingHeartbeat(false);
  };
  const [localCloudStatus, setLocalCloudStatus] = useState<LocalCloudStatus | null>(null);
  const [system, setSystem] = useState<HeatingSystemState>(
    () => initialCache ?? (isSimForced() ? createInitialSystemState() : createLiveSeedState()),
  );
  const [consoleLog, setConsoleLog] = useState<string[]>([
    '[BOOT] Smart Home Heating ESP32 Simulator (FW v1.11.13.10)',
    '[BOOT] NimBLE passive observer ready — 4 sensors detected, 3 zones mapped.',
    '[BOOT] Scrie HELP pentru lista de comenzi disponibile.',
  ]);

  const showToast = (msg: string) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, msg });
  };

  const {
    otaStatus,
    otaDismissedVer,
    setOtaDismissedVer,
    otaNotesOpen,
    setOtaNotesOpen,
    otaLastSuccess,
    setOtaLastSuccess,
    otaAutoPullRef,
    otaFromVerRef,
    otaElapsedSec,
    otaModalPhase,
    setOtaModalPhase,
    otaModalMinimized,
    setOtaModalMinimized,
    otaModalTotalSec,
    otaModalTargetVerRef,
    otaModalNotesRef,
    otaSawBoilerWait,
    otaCheckBusy,
    otaBusy,
    handleOtaCheck,
    handleOtaPull,
    handleOtaToggleEnabled,
    handleOtaToggleAutoInstall,
  } = useOtaManager({
    liveMode,
    isCloudMode,
    cloudSelectedId,
    boilerOn: system.boiler.on,
    livePullRef,
    showToast,
  });

  useEffect(() => {
    if (!toast) return;
    const isErr = /eroare|eșuat|nu pot|invalid|expirat|refuz|blocat/i.test(toast.msg);
    const t = setTimeout(() => setToast(null), isErr ? 4500 : 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Automatic single-screen proportional fit for ALL tablet landscape viewports (720px–1366px wide, 441px–770px tall)
  const [wallZoom, setWallZoom] = useState<number>(1);
  useEffect(() => {
    const updateZoom = () => {
      if (typeof window === 'undefined' || activeView !== 'dashboard') {
        setWallZoom(1);
        return;
      }
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw >= 720 && vh >= 441 && vw > vh && (vw < 1040 || vh < 770)) {
        const scaleW = vw / 1040;
        const scaleH = vh / 768;
        const raw = Math.min(1, scaleW, scaleH);
        setWallZoom(Math.max(0.55, Math.floor(raw * 100) / 100));
      } else {
        setWallZoom(1);
      }
    };
    updateZoom();
    window.addEventListener('resize', updateZoom);
    window.addEventListener('orientationchange', updateZoom);
    window.visualViewport?.addEventListener('resize', updateZoom);
    return () => {
      window.removeEventListener('resize', updateZoom);
      window.removeEventListener('orientationchange', updateZoom);
      window.visualViewport?.removeEventListener('resize', updateZoom);
    };
  }, [activeView]);

  // 1-second real-time clock, simulator loop, and smooth live countdown tick (re-synced every 5s from ESP32)
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
      setSystem((prev) =>
        liveMode
          ? linkStaleRef.current
            ? prev // frozen: countdowns must not run on values the board no longer confirms
            : tickLiveTimers1s(prev)
          : isSimForced() ? tickSystemState(prev, prev.simSpeed) : prev,
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [liveMode]);

  const linkStaleRef = React.useRef(false);
  const visibleSinceRef = React.useRef(0);
  const systemRef = React.useRef(system);
  systemRef.current = system;
  const expandedZoneRef = React.useRef(expandedZoneId);
  expandedZoneRef.current = expandedZoneId;
  const writeEpochRef = React.useRef(0);
  const pendingTargetsRef = React.useRef<Record<number, { target: number; holdUntil: number }>>({});
  const pendingZoneEnabledRef = React.useRef<Record<number, { enabled: boolean; holdUntil: number }>>({});
  const pendingScheduleModeRef = React.useRef<{ mode: ScheduleMode; holdUntil: number } | null>(null);
  const pendingAwayRef = React.useRef<{ away: boolean; untilEpoch: number; holdUntil: number } | null>(null);
  const pendingFlagsRef = React.useRef<
    Partial<Record<'enabled' | 'preheat' | 'windowGuard', { value: boolean; holdUntil: number }>>
  >({});
  const pendingParamsRef = React.useRef<
    Partial<Record<keyof SystemParams, { value: number | boolean; holdUntil: number }>>
  >({});
  const setpointTimerRef = React.useRef<Record<number, number>>({});
  const setpointSeqRef = React.useRef<Record<number, number>>({});

  const applyPendingLocks = (nextState: HeatingSystemState): HeatingSystemState => {
    const nowMs = Date.now();
    const pending = pendingTargetsRef.current;
    const pendingEn = pendingZoneEnabledRef.current;
    let changed = false;
    const zones = nextState.zones.map((z) => {
      let nextZ = z;
      const lock = pending[z.id];
      if (lock) {
        if (nowMs >= lock.holdUntil || Math.abs(z.targetTemp - lock.target) < 0.05) {
          delete pending[z.id];
        } else {
          changed = true;
          nextZ = {
            ...nextZ,
            targetTemp: lock.target,
            isBoost: Math.abs(lock.target - z.scheduleTarget) > 0.05,
          };
        }
      }
      const enLock = pendingEn[z.id];
      if (enLock) {
        if (nowMs >= enLock.holdUntil || z.enabled === enLock.enabled) {
          delete pendingEn[z.id];
        } else {
          changed = true;
          nextZ = {
            ...nextZ,
            enabled: enLock.enabled,
            valveOpen: enLock.enabled ? nextZ.valveOpen : false,
          };
        }
      }
      return nextZ;
    });
    let out = changed ? { ...nextState, zones } : nextState;
    const mLock = pendingScheduleModeRef.current;
    if (mLock) {
      if (nowMs >= mLock.holdUntil || out.schedule.mode === mLock.mode) {
        pendingScheduleModeRef.current = null;
      } else {
        out = { ...out, schedule: { ...out.schedule, mode: mLock.mode } };
      }
    }
    const aLock = pendingAwayRef.current;
    if (aLock) {
      if (nowMs >= aLock.holdUntil || out.schedule.away === aLock.away) {
        pendingAwayRef.current = null;
      } else {
        out = {
          ...out,
          schedule: { ...out.schedule, away: aLock.away, awayUntilEpoch: aLock.untilEpoch },
        };
      }
    }
    for (const flag of ['enabled', 'preheat', 'windowGuard'] as const) {
      const fLock = pendingFlagsRef.current[flag];
      if (!fLock) continue;
      if (nowMs >= fLock.holdUntil || out.schedule[flag] === fLock.value) {
        delete pendingFlagsRef.current[flag];
      } else {
        out = { ...out, schedule: { ...out.schedule, [flag]: fLock.value } };
      }
    }
    const pLocks = pendingParamsRef.current;
    let paramsChanged = false;
    let nextParams = out.params;
    for (const pKey of Object.keys(pLocks) as Array<keyof SystemParams>) {
      const pLock = pLocks[pKey];
      if (!pLock) continue;
      const curVal = out.params[pKey];
      const matches =
        typeof pLock.value === 'number' && typeof curVal === 'number'
          ? Math.abs(curVal - pLock.value) < 0.005
          : curVal === pLock.value;
      if (nowMs >= pLock.holdUntil || matches) {
        delete pLocks[pKey];
      } else {
        if (!paramsChanged) {
          nextParams = { ...out.params };
          paramsChanged = true;
        }
        (nextParams as unknown as Record<string, unknown>)[pKey] = pLock.value;
      }
    }
    if (paramsChanged) {
      out = { ...out, params: nextParams };
    }
    return out;
  };

  // Detect Cloud Hub vs local ESP32 once on startup
  useEffect(() => {
    if (isSimForced()) return;
    if (IS_ESP32_LITE) {
      setIsCloudMode(false);
      setHubModeChecked(true);
      return;
    }
    let cancelled = false;
    const initMode = async () => {
      const info = await detectHubMode();
      if (cancelled) return;
      if (info.mode === 'cloud') {
        setIsCloudMode(true);
        setCloudSmtpConfigured(info.smtpConfigured !== false);
        setLiveMode(false);
        let u: CloudUser | null = null;
        try {
          const urlParams = new URLSearchParams(window.location.search);
          const verifyTok = urlParams.get('verify');
          if (verifyTok) {
            try {
              u = await cloudVerifyEmail(verifyTok);
              if (!cancelled) showToast('Email confirmat cu succes!');
            } catch (ex) {
              if (!cancelled) {
                showToast(
                  ex instanceof Error && ex.message === 'invalid_or_expired_token'
                    ? 'Link-ul de confirmare este invalid sau a expirat.'
                    : 'Nu am putut confirma emailul.',
                );
              }
            } finally {
              const cleanUrl = new URL(window.location.href);
              cleanUrl.searchParams.delete('verify');
              window.history.replaceState({}, '', cleanUrl.toString());
            }
          }
        } catch {
          // ignore invalid URL search params
        }
        if (!u) {
          u = await cloudMe();
        }
        if (cancelled) return;
        setCloudUser(u);
        if (u) {
          let devs = await cloudListDevices().catch(() => [] as CloudDevice[]);
          let autoClaimedId: string | null = null;
          try {
            const claimParam = (new URLSearchParams(window.location.search).get('claim') || '').trim();
            if (claimParam) {
              const claimed = await cloudClaimDevice(claimParam, '').catch((ex: unknown) => {
                if (!cancelled) showToast(fmtCloudErr(ex));
                return null;
              });
              if (claimed) {
                autoClaimedId = claimed.id;
                devs = [...devs.filter((d) => d.id !== claimed.id), claimed];
                if (!cancelled) {
                  setCloudWaitingHeartbeat(true);
                  showToast(`Placa „${claimed.name}” a fost asociată automat!`);
                }
                const cleanUrl = new URL(window.location.href);
                cleanUrl.searchParams.delete('claim');
                window.history.replaceState({}, '', cleanUrl.toString());
              }
            }
          } catch {
            // ignore URL parse issues
          }
          if (!cancelled) {
            setCloudDevices(devs);
            const pick =
              autoClaimedId ??
              (cloudSelectedId && devs.some((d) => d.id === cloudSelectedId)
                ? cloudSelectedId
                : (devs[0]?.id ?? null));
            selectCloudDevice(pick);
          }
        } else {
          selectCloudDevice(null);
        }
        setLiveReady(true);
      }
      setHubModeChecked(true);
    };
    void initMode();
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh cloud device list every 20s while authenticated in cloud mode
  useEffect(() => {
    if (!isCloudMode || !cloudUser) return;
    const id = setInterval(() => {
      void cloudListDevices()
        .then((devs) => {
          setCloudDevices(devs);
          setCloudSelectedId((prev) => {
            if (prev && devs.some((d) => d.id === prev)) return prev;
            const next = devs[0]?.id ?? null;
            setLoadedCloudDeviceId(null);
            setCloudDeviceId(next);
            try {
              if (next) localStorage.setItem('shh-cloud-device-v1', next);
              else localStorage.removeItem('shh-cloud-device-v1');
            } catch {
              // ignore
            }
            return next;
          });
        })
        .catch(() => {});
    }, 20000);
    return () => clearInterval(id);
  }, [isCloudMode, cloudUser?.id]);

  // Auto-detect & poll live ESP32 REST API or Cloud snapshots (unless ?sim=1 is forced)
  useEffect(() => {
    if (isSimForced() || !hubModeChecked) return;
    if (isCloudMode && (!cloudUser || !cloudSelectedId)) {
      setCloudDeviceId(null);
      return;
    }
    if (isCloudMode && cloudSelectedId) {
      setLoadedCloudDeviceId(null);
      setCloudDeviceId(cloudSelectedId);
      invalidateWeatherCache();
      pendingTargetsRef.current = {};
      pendingScheduleModeRef.current = null;
      pendingAwayRef.current = null;
      pendingFlagsRef.current = {};
      // Also reset the ref: the first pull below runs before React re-renders and must not see the previous board
      const seed = createLiveSeedState();
      systemRef.current = seed;
      setSystem(seed);
      setHistoryReady(false);
      setLastSyncAt(0);
      try {
        localStorage.setItem('shh-cloud-device-v1', cloudSelectedId);
      } catch {
        // ignore
      }
    }

    let cancelled = false;
    let inFlight = false;
    let pollCount = 0;
    let heavyDue = true;
    setPollFailures(0);

    // True when the result was applied, false when a local write made it obsolete
    const commit = (res: LiveFetchResult, startEpoch: number): boolean => {
      if (cancelled) return false;
      setLastSyncAt(Date.now());
      setPollFailures(0);
      setLiveConnectError(null);
      if (writeEpochRef.current !== startEpoch || getPendingWritesCount() > 0) return false;
      const nextState = applyPendingLocks(res.state);
      setCloudWaitingHeartbeat(false);
      if (isCloudMode && cloudSelectedId) {
        setLoadedCloudDeviceId(cloudSelectedId);
      }
      setLiveMode(true);
      setLiveReady(true);
      setLiveFw(`${res.fwVersion} (${res.gitCommit})`);
      setSystem(nextState);
      systemRef.current = nextState;
      return true;
    };

    const pull = async (forceHeavy = false) => {
      if (cancelled || inFlight) return;
      if (Object.keys(setpointTimerRef.current).length > 0) return;
      inFlight = true;
      const startEpoch = writeEpochRef.current;
      try {
        const isFirst = pollCount === 0;
        if (forceHeavy || pollCount % 12 === 0) heavyDue = true;
        pollCount++;
        const selectedZoneId = expandedZoneRef.current ?? 1;
        let snapshot: LiveSnapshot | undefined;
        if (isFirst) {
          // Show temperatures and controls after one request; history, gas and events follow
          const light = await fetchLiveSystemState(systemRef.current, { selectedZoneId, fetchHeavy: false });
          commit(light, startEpoch);
          snapshot = light.snapshot;
        }
        if (cancelled) return;
        const fetchHeavy = heavyDue;
        const res = await fetchLiveSystemState(systemRef.current, { selectedZoneId, fetchHeavy, snapshot });
        if (commit(res, startEpoch)) {
          if (!isCloudMode) saveCachedLiveState(systemRef.current);
          if (fetchHeavy) {
            heavyDue = false;
            setHistoryReady(true);
          }
        }
        if (fetchHeavy && !cancelled) loadWeather();
      } catch (err) {
        if (!cancelled) {
          setPollFailures((c) => c + 1);
          const errMsg = err instanceof Error ? err.message : '';
          if (isCloudMode) {
            if (errMsg.includes('HTTP 503')) {
              setCloudWaitingHeartbeat(true);
              setLiveConnectError(null);
            } else if (!liveMode) {
              setLiveConnectError('Nu am putut încărca telemetria din Cloud. Reîncerc automat…');
            }
            setLiveReady(true);
          } else if (!liveMode) {
            setLiveConnectError(
              errMsg.includes('401') || errMsg.includes('403')
                ? 'Autentificare necesară pentru accesarea panoului.'
                : 'Nu mă pot conecta la controller. Reîncerc automat…',
            );
          }
        }
      } finally {
        inFlight = false;
      }
    };

    livePullRef.current = pull;
    void pull(true);
    const intervalMs = isCloudMode ? 10000 : 5000;
    // A hidden tab or a locked phone does not need data: leave the ESP32 web server free
    const id = setInterval(() => {
      if (!document.hidden) void pull(false);
    }, intervalMs);
    const onVisible = () => {
      if (document.hidden) return;
      visibleSinceRef.current = Date.now();
      void pull(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hubModeChecked, isCloudMode, cloudUser?.id, cloudSelectedId]);

  // Poll local ESP32 Cloud pairing/sync status
  const localCloudPolling = Boolean(localCloudStatus?.pairingActive || localCloudStatus?.busy);
  useEffect(() => {
    if (!liveMode || isCloudMode) return;
    let cancelled = false;
    const loadCloud = async () => {
      try {
        const st = await fetchLocalCloudStatus();
        if (!cancelled) setLocalCloudStatus(st);
      } catch {
        // ignore older FW without /api/cloud/status
      }
    };
    void loadCloud();
    const id = setInterval(() => void loadCloud(), localCloudPolling ? 3000 : 15000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [liveMode, isCloudMode, localCloudPolling]);

  const handleLocalCloudPair = () => {
    if (!liveMode || isCloudMode) return;
    void startLocalCloudPair()
      .then(() => {
        showToast('Solicit cod de asociere de pe hub...');
        return fetchLocalCloudStatus().then((st) => setLocalCloudStatus(st));
      })
      .catch((err) => showToast(err instanceof Error ? err.message : 'Eroare generare cod cloud.'));
  };

  const handleLocalCloudUnpair = () => {
    if (!liveMode || isCloudMode) return;
    void unpairLocalCloud()
      .then((st) => {
        setLocalCloudStatus(st);
        showToast('Placa a fost deconectată de la Cloud.');
      })
      .catch((err) => showToast(err instanceof Error ? err.message : 'Eroare deconectare cloud.'));
  };

  const handleCloudAuthed = async (u: CloudUser) => {
    clearAllTenantClientCaches();
    invalidateWeatherCache();
    setLoadedCloudDeviceId(null);
    setCloudUser(u);
    let devs = await cloudListDevices().catch(() => [] as CloudDevice[]);
    let autoClaimedId: string | null = null;
    try {
      const claimParam = (new URLSearchParams(window.location.search).get('claim') || '').trim();
      if (claimParam) {
        const claimed = await cloudClaimDevice(claimParam, '').catch((ex: unknown) => {
          showToast(fmtCloudErr(ex));
          return null;
        });
        if (claimed) {
          autoClaimedId = claimed.id;
          devs = [...devs.filter((d) => d.id !== claimed.id), claimed];
          setCloudWaitingHeartbeat(true);
          showToast(`Placa „${claimed.name}” a fost asociată automat!`);
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('claim');
          window.history.replaceState({}, '', cleanUrl.toString());
        }
      }
    } catch {
      // ignore URL parse issues
    }
    setCloudDevices(devs);
    const pick = autoClaimedId ?? (devs[0]?.id ?? null);
    selectCloudDevice(pick);
    if (autoClaimedId) setCloudWaitingHeartbeat(true);
  };

  const handleCloudLogout = () => {
    void cloudLogout().finally(() => {
      clearAllTenantClientCaches();
      invalidateWeatherCache();
      setCloudUser(null);
      setCloudDevices([]);
      selectCloudDevice(null);
      const seed = createLiveSeedState();
      systemRef.current = seed;
      setSystem(seed);
      setHistoryReady(false);
      setLastSyncAt(0);
      setLiveFw(null);
      setLiveMode(false);
      setCloudWaitingHeartbeat(false);
      setAssistantOpen(false);
    });
  };

  const clockHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const clockSs = String(now.getSeconds()).padStart(2, '0');
  const dateRo = `${DAYS_RO[now.getDay()]}, ${now.getDate()} ${MONTHS_RO[now.getMonth()]} ${now.getFullYear()}`;

  const awayDialogRef = useDialog(awayModalOpen, () => setAwayModalOpen(false));

  const loadWeather = () => {
    void refreshWeather(systemRef.current.weather.coords).then((changed) => {
      if (changed) setSystem((prev) => applyWeatherCache(prev));
    });
  };

  const triggerLiveRefresh = (fetchHeavy = false, algoZoneId?: number, fetchAlgo = false) => {
    const startEpoch = writeEpochRef.current;
    void fetchLiveSystemState(systemRef.current, {
      selectedZoneId: algoZoneId ?? expandedZoneId ?? 1,
      fetchHeavy,
      fetchAlgo,
    })
      .then((res) => {
        setLastSyncAt(Date.now());
        setPollFailures(0);
        if (writeEpochRef.current !== startEpoch || getPendingWritesCount() > 0) return;
        const nextState = applyPendingLocks(res.state);
        setLiveMode(true);
        setLiveReady(true);
        setLiveFw(`${res.fwVersion} (${res.gitCommit})`);
        setSystem(nextState);
        saveCachedLiveState(nextState);
        if (fetchHeavy) loadWeather();
      })
      .catch(() => {});
  };

  const handleSetZoneTarget = (zoneId: number, target: number) => {
    const clamped = Math.max(5, Math.min(28, round1(target)));
    if (!liveMode) {
      setSystem((prev) => setZoneTarget(prev, zoneId, clamped));
      return;
    }
    writeEpochRef.current++;
    const seq = (setpointSeqRef.current[zoneId] ?? 0) + 1;
    setpointSeqRef.current[zoneId] = seq;
    const holdMs = isCloudMode ? 12000 : 5000;
    const debounceMs = isCloudMode ? 900 : 600;
    pendingTargetsRef.current[zoneId] = { target: clamped, holdUntil: Date.now() + holdMs };
    // Optimistic UI update ONLY on targetTemp & isBoost (never simulate fake duty/valveOpen)
    setSystem((prev) => ({
      ...prev,
      zones: prev.zones.map((z) =>
        z.id === zoneId
          ? {
              ...z,
              targetTemp: clamped,
              isBoost: Math.abs(clamped - z.scheduleTarget) > 0.05,
            }
          : z,
      ),
    }));
    const prevTimer = setpointTimerRef.current[zoneId];
    if (prevTimer) window.clearTimeout(prevTimer);
    setpointTimerRef.current[zoneId] = window.setTimeout(() => {
      delete setpointTimerRef.current[zoneId];
      if (setpointSeqRef.current[zoneId] !== seq) return;
      pendingTargetsRef.current[zoneId] = { target: clamped, holdUntil: Date.now() + holdMs };
      void apiPost('api/zones/setpoint', { id: zoneId, target: clamped.toFixed(1) })
        .then(() => {
          if (setpointSeqRef.current[zoneId] !== seq) return;
          pendingTargetsRef.current[zoneId] = { target: clamped, holdUntil: Date.now() + (isCloudMode ? 2500 : 1000) };
          triggerLiveRefresh();
        })
        .catch((e) => {
          if (setpointSeqRef.current[zoneId] !== seq) return;
          delete pendingTargetsRef.current[zoneId];
          showToast(`Eroare setpoint: ${e instanceof Error ? e.message : String(e)}`);
          triggerLiveRefresh();
        });
    }, debounceMs);
  };

  const handleClearZoneBoost = (zoneId: number) => {
    if (!liveMode) {
      setSystem((prev) => clearZoneBoost(prev, zoneId));
    } else {
      writeEpochRef.current++;
      setpointSeqRef.current[zoneId] = (setpointSeqRef.current[zoneId] ?? 0) + 1;
      delete pendingTargetsRef.current[zoneId];
      const prevTimer = setpointTimerRef.current[zoneId];
      if (prevTimer) {
        window.clearTimeout(prevTimer);
        delete setpointTimerRef.current[zoneId];
      }
      setSystem((prev) => ({
        ...prev,
        zones: prev.zones.map((z) =>
          z.id === zoneId ? { ...z, targetTemp: z.scheduleTarget, isBoost: false } : z,
        ),
      }));
      void apiPost('api/zones/hold/clear', { id: zoneId })
        .then(() => triggerLiveRefresh())
        .catch((e) => showToast(`Eroare revenire program: ${e instanceof Error ? e.message : String(e)}`));
    }
    showToast('Revenire la temperatura din program.');
  };

  const handleResumeWindow = (zoneId: number) => {
    if (!liveMode) {
      setSystem((prev) =>
        tickSystemState(
          {
            ...prev,
            zones: prev.zones.map((z) =>
              z.id === zoneId ? { ...z, windowOpen: false, windowPauseRemainingSec: 0 } : z,
            ),
          },
          0,
        ),
      );
    } else {
      setSystem((prev) => ({
        ...prev,
        zones: prev.zones.map((z) =>
          z.id === zoneId ? { ...z, windowOpen: false, windowPauseRemainingSec: 0 } : z,
        ),
      }));
      void apiPost(`api/zones/window/clear?id=${encodeURIComponent(zoneId)}`)
        .then(() => triggerLiveRefresh())
        .catch((e) => showToast(`Eroare reluare: ${e instanceof Error ? e.message : String(e)}`));
    }
    showToast('Încălzirea zonei a fost reluată.');
  };

  const handleDeactivateAway = () => {
    if (awayBusy) return;
    setAwayModalOpen(false);
    if (!liveMode) {
      setSystem((prev) => ({
        ...toggleAwayMode(prev, false),
        schedule: { ...toggleAwayMode(prev, false).schedule, awayUntilEpoch: 0 },
      }));
      showToast('Mod Plecat dezactivat.');
      return;
    }
    const prevAway = system.schedule.away;
    const prevUntil = system.schedule.awayUntilEpoch ?? 0;
    writeEpochRef.current++;
    pendingAwayRef.current = { away: false, untilEpoch: 0, holdUntil: Date.now() + 8000 };
    setAwayBusy(true);
    setSystem((prev) => ({
      ...prev,
      schedule: { ...prev.schedule, away: false, awayUntilEpoch: 0 },
    }));
    void apiPost('api/schedule/enable', { away: 0, until: 0 })
      .then(() => {
        showToast('Mod Plecat dezactivat.');
        triggerLiveRefresh();
      })
      .catch((e) => {
        pendingAwayRef.current = null;
        setSystem((prev) => ({
          ...prev,
          schedule: { ...prev.schedule, away: prevAway, awayUntilEpoch: prevUntil },
        }));
        showToast(`Eroare Mod Plecat: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        setTimeout(() => setAwayBusy(false), 600);
      });
  };

  const openAwayModal = () => {
    if (awayBusy) return;
    const firstAway = Object.values(system.schedule.awayTemps)[0];
    setAwayTempDraft(typeof firstAway === 'number' ? firstAway : 16.0);
    const zAwayMap: Record<number, number> = {};
    for (const z of system.zones) {
      zAwayMap[z.id] = round1(system.schedule.awayTemps[z.id] ?? (typeof firstAway === 'number' ? firstAway : 16.0));
    }
    setAwayPerZoneDraft(zAwayMap);
    const divergent =
      system.zones.length > 1 && new Set(Object.values(zAwayMap)).size > 1;
    setAwayPerRoomDraft(divergent);
    if (system.schedule.away) {
      const existingUntil = system.schedule.awayUntilEpoch ?? 0;
      if (existingUntil > 0) {
        setAwayNoReturnDate(false);
        setAwayReturnLocal(epochToLocalDatetimeValue(existingUntil));
      } else {
        setAwayNoReturnDate(true);
      }
    } else {
      const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
      tomorrow.setHours(18, 0, 0, 0);
      setAwayNoReturnDate(false);
      setAwayReturnLocal(epochToLocalDatetimeValue(Math.floor(tomorrow.getTime() / 1000)));
    }
    setAwayModalOpen(true);
  };

  const handleToggleAway = () => {
    openAwayModal();
  };

  const handleActivateAway = () => {
    if (awayBusy) return;
    const wasAway = system.schedule.away;
    const verb = wasAway ? 'actualizat' : 'activat';
    const clampedTemp = round1(Math.min(25, Math.max(5, awayTempDraft)));
    let untilEpoch = 0;
    if (!awayNoReturnDate && awayReturnLocal) {
      const ms = new Date(awayReturnLocal).getTime();
      if (Number.isFinite(ms) && ms > Date.now()) {
        untilEpoch = Math.floor(ms / 1000);
      }
    }
    if (awayPerRoomDraft && system.zones.length > 0) {
      const nextAwayTemps: Record<number, number> = {};
      for (const z of system.zones) {
        nextAwayTemps[z.id] = round1(Math.min(25, Math.max(5, awayPerZoneDraft[z.id] ?? clampedTemp)));
      }
      if (!liveMode) {
        setSystem((prev) => {
          const withTemps: HeatingSystemState = {
            ...prev,
            schedule: {
              ...prev.schedule,
              awayTemps: { ...prev.schedule.awayTemps, ...nextAwayTemps },
              awayUntilEpoch: untilEpoch,
              levels: prev.schedule.levels.map((l) => ({
                ...l,
                away: nextAwayTemps[l.zoneId] ?? l.away,
              })),
            },
          };
          return toggleAwayMode(withTemps, true);
        });
      } else {
        const prevAway = system.schedule.away;
        const prevUntil = system.schedule.awayUntilEpoch ?? 0;
        writeEpochRef.current++;
        pendingAwayRef.current = { away: true, untilEpoch, holdUntil: Date.now() + 8000 };
        setAwayBusy(true);
        setSystem((prev) => ({
          ...prev,
          schedule: {
            ...prev.schedule,
            away: true,
            awayUntilEpoch: untilEpoch,
            awayTemps: { ...prev.schedule.awayTemps, ...nextAwayTemps },
          },
        }));
        setAwayModalOpen(false);
        void (async () => {
          try {
            for (const z of system.zones) {
              const t = nextAwayTemps[z.id];
              if (round1(system.schedule.awayTemps[z.id] ?? -1) !== t) {
                await apiPost('api/schedule/level', {
                  zone: z.id,
                  level: 'away',
                  temp: t.toFixed(1),
                });
              }
            }
            await apiPost('api/schedule/enable', { away: 1, until: untilEpoch });
            triggerLiveRefresh();
            showToast(
              untilEpoch > 0
                ? `Mod Plecat ${verb} (temperaturi per cameră) până la întoarcere.`
                : `Mod Plecat ${verb} (temperaturi per cameră).`,
            );
          } catch (e) {
            pendingAwayRef.current = null;
            setSystem((prev) => ({
              ...prev,
              schedule: { ...prev.schedule, away: prevAway, awayUntilEpoch: prevUntil },
            }));
            showToast(`Eroare Mod Plecat: ${e instanceof Error ? e.message : String(e)}`);
          } finally {
            setTimeout(() => setAwayBusy(false), 600);
          }
        })();
        return;
      }
      setAwayModalOpen(false);
      showToast(
        untilEpoch > 0
          ? `Mod Plecat ${verb} (temperaturi per cameră) până la întoarcere.`
          : `Mod Plecat ${verb} (temperaturi per cameră).`,
      );
      return;
    }
    if (!liveMode) {
      setSystem((prev) => {
        const nextAwayTemps = { ...prev.schedule.awayTemps };
        for (const z of prev.zones) nextAwayTemps[z.id] = clampedTemp;
        const withTemps: HeatingSystemState = {
          ...prev,
          schedule: {
            ...prev.schedule,
            awayTemps: nextAwayTemps,
            awayUntilEpoch: untilEpoch,
            levels: prev.schedule.levels.map((l) => ({ ...l, away: clampedTemp })),
          },
        };
        return toggleAwayMode(withTemps, true);
      });
      setAwayModalOpen(false);
      showToast(
        untilEpoch > 0
          ? `Mod Plecat ${verb} (${clampedTemp.toFixed(1)}°C) până la întoarcere.`
          : `Mod Plecat ${verb} (${clampedTemp.toFixed(1)}°C).`,
      );
    } else {
      const prevAway = system.schedule.away;
      const prevUntil = system.schedule.awayUntilEpoch ?? 0;
      writeEpochRef.current++;
      pendingAwayRef.current = { away: true, untilEpoch, holdUntil: Date.now() + 8000 };
      setAwayBusy(true);
      setSystem((prev) => ({
        ...prev,
        schedule: { ...prev.schedule, away: true, awayUntilEpoch: untilEpoch },
      }));
      setAwayModalOpen(false);
      void apiPost('api/schedule/enable', {
        away: 1,
        temp: clampedTemp.toFixed(1),
        until: untilEpoch,
      })
        .then(() => {
          triggerLiveRefresh();
          showToast(
            untilEpoch > 0
              ? `Mod Plecat ${verb} (${clampedTemp.toFixed(1)}°C) până la întoarcere.`
              : `Mod Plecat ${verb} (${clampedTemp.toFixed(1)}°C).`,
          );
        })
        .catch((e) => {
          pendingAwayRef.current = null;
          setSystem((prev) => ({
            ...prev,
            schedule: { ...prev.schedule, away: prevAway, awayUntilEpoch: prevUntil },
          }));
          showToast(`Eroare Mod Plecat: ${e instanceof Error ? e.message : String(e)}`);
        })
        .finally(() => {
          setTimeout(() => setAwayBusy(false), 600);
        });
    }
  };

  const handleRefreshWeather = () => {
    if (liveMode) {
      const coords = systemRef.current.weather.coords;
      invalidateWeatherCache();
      triggerLiveRefresh();
      void refreshWeather(coords).then((changed) => {
        if (changed) setSystem((prev) => applyWeatherCache(prev));
        showToast(changed ? 'Prognoza meteo a fost actualizată.' : 'Prognoza nu este disponibilă acum (fără internet).');
      });
      return;
    }
    setSystem((prev) => ({
      ...prev,
      weather: {
        ...prev.weather,
        temp: round1(prev.weather.temp + (Math.random() > 0.5 ? 0.1 : -0.1)),
        updatedAt: 'acum',
      },
    }));
    showToast('Date meteo Open-Meteo actualizate.');
  };

  const handleSelectWeatherScene = (code: number, temp: number, isDay: boolean) => {
    setSystem((prev) => ({
      ...prev,
      weather: {
        ...prev.weather,
        code,
        temp,
        isDay,
        updatedAt: 'simulat live',
      },
    }));
  };

  const handleGasReadingSubmit = (indexM3: number) => {
    const res = recordGasMeterReading(system, indexM3);
    if (res.ok) {
      setSystem(res.state);
      if (liveMode) {
        void apiPost('api/boiler/gas-meter', { index: indexM3.toFixed(3) })
          .then(() => triggerLiveRefresh(true))
          .catch((e) => showToast(`Eroare index gaz: ${e instanceof Error ? e.message : String(e)}`));
      }
      showToast(`Index contor ${indexM3.toFixed(3)} m³ salvat.`);
    }
    return { ok: res.ok, error: res.error };
  };

  const handleClearEvents = () => {
    if (liveMode) {
      void apiPost('api/diag/clear', { events: 1 })
        .then(() => {
          triggerLiveRefresh(true);
          showToast('Evenimente și alarme curățate (se păstrează ultima repornire).');
        })
        .catch((e) => showToast(`Eroare curățare jurnal: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    setSystem((prev) => {
      const lastReboot = prev.events.find((e) => e.type === 'restart') ?? {
        id: Date.now(),
        time: clockHm + ':' + clockSs,
        type: 'restart' as const,
        code: 'SYS-REBOOT',
        message: 'Pornire sigură păstrată.',
      };
      return { ...prev, events: [lastReboot] };
    });
    showToast('Evenimente și alarme curățate (se păstrează ultima repornire).');
  };

  useEffect(() => {
    if (activeView === 'admin' && liveMode && systemRef.current.paramsLoaded === false) {
      triggerLiveRefresh(true);
    }
  }, [activeView, liveMode]);

  const handleScheduleFlag = (flag: 'enabled' | 'preheat' | 'windowGuard' | 'away') => {
    if (linkStaleRef.current) {
      showToast('Controlerul nu răspunde — mod doar citire.');
      return;
    }
    if (flag === 'away') {
      handleToggleAway();
      return;
    }
    const prevVal = system.schedule[flag];
    const nextVal = !prevVal;
    setSystem((prev) => ({
      ...prev,
      schedule: { ...prev.schedule, [flag]: nextVal },
    }));
    if (liveMode) {
      writeEpochRef.current++;
      pendingFlagsRef.current[flag] = { value: nextVal, holdUntil: Date.now() + 8000 };
      const payload =
        flag === 'enabled'
          ? { enabled: nextVal ? 1 : 0 }
          : flag === 'preheat'
            ? { preheat: nextVal ? 1 : 0 }
            : { window: nextVal ? 1 : 0 };
      void apiPost('api/schedule/enable', payload)
        .then(() => triggerLiveRefresh())
        .catch((e) => {
          delete pendingFlagsRef.current[flag];
          setSystem((prev) => ({
            ...prev,
            schedule: { ...prev.schedule, [flag]: prevVal },
          }));
          showToast(`Eroare program: ${e instanceof Error ? e.message : String(e)}`);
        });
    }
    showToast('Setare program actualizată.');
  };

  const handleUpdateSchedule = (nextSchedule: ScheduleState, toastMsg?: string) => {
    if (linkStaleRef.current) {
      showToast('Controlerul nu răspunde — mod doar citire.');
      return;
    }
    const prevSchedule = system.schedule;
    setSystem((prev) => applyScheduleToZones(prev, nextSchedule));
    if (liveMode) {
      writeEpochRef.current++;
      const toApiMode = (m: ScheduleMode): string =>
        m === 'daily' ? 'unified' : m === '7days' ? '7day' : m;
      const momentsDiffer = (a?: ScheduleMoment, b?: ScheduleMoment): boolean => {
        if (!a || !b) return true;
        if (a.time !== b.time) return true;
        const keysA = Object.keys(a.temps);
        const keysB = Object.keys(b.temps);
        if (keysA.length !== keysB.length) return true;
        return keysA.some((k) => a.temps[Number(k)] !== b.temps[Number(k)]);
      };
      const tempsDiffer = (a?: Record<number, number>, b?: Record<number, number>): boolean => {
        if (!a || !b) return true;
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return true;
        return keysA.some((k) => a[Number(k)] !== b[Number(k)]);
      };
      void (async () => {
        try {
          if (nextSchedule.mode !== prevSchedule.mode) {
            pendingScheduleModeRef.current = { mode: nextSchedule.mode, holdUntil: Date.now() + 12000 };
            await apiPost('api/schedule/mode', { mode: toApiMode(nextSchedule.mode) });
          }
          if (nextSchedule.enabled !== prevSchedule.enabled) {
            await apiPost('api/schedule/enable', { enabled: nextSchedule.enabled ? 1 : 0 });
          }
          if (
            nextSchedule.mode === 'constant' &&
            Object.keys(nextSchedule.constantTemps ?? {}).length > 0 &&
            (nextSchedule.mode !== prevSchedule.mode ||
              tempsDiffer(nextSchedule.constantTemps, prevSchedule.constantTemps))
          ) {
            await apiPost(
              'api/schedule/constant',
              { temps: nextSchedule.constantTemps },
              true,
            );
          }
          for (let i = 0; i < nextSchedule.weekdayMoments.length; i += 1) {
            const m = nextSchedule.weekdayMoments[i];
            if (momentsDiffer(m, prevSchedule.weekdayMoments[i])) {
              await apiPost('api/schedule/moment', { day: 'weekday', moment: i + 1, time: m.time, temps: m.temps }, true);
            }
          }
          for (let i = 0; i < nextSchedule.weekendMoments.length; i += 1) {
            const m = nextSchedule.weekendMoments[i];
            if (momentsDiffer(m, prevSchedule.weekendMoments[i])) {
              await apiPost('api/schedule/moment', { day: 'weekend', moment: i + 1, time: m.time, temps: m.temps }, true);
            }
          }
          for (let i = 0; i < nextSchedule.dailyMoments.length; i += 1) {
            const m = nextSchedule.dailyMoments[i];
            if (momentsDiffer(m, prevSchedule.dailyMoments[i])) {
              await apiPost('api/schedule/moment', { day: 'all', moment: i + 1, time: m.time, temps: m.temps }, true);
            }
          }
          const dayNames = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
          for (let d = 0; d < 7; d += 1) {
            const dayKey = d as 0 | 1 | 2 | 3 | 4 | 5 | 6;
            const nextList = nextSchedule.daysMoments[dayKey] ?? [];
            const prevList = prevSchedule.daysMoments[dayKey] ?? [];
            for (let i = 0; i < nextList.length; i += 1) {
              const m = nextList[i];
              if (momentsDiffer(m, prevList[i])) {
                await apiPost('api/schedule/moment', { day: dayNames[d], moment: i + 1, time: m.time, temps: m.temps }, true);
              }
            }
          }
          const changedAwayLevels = nextSchedule.levels.filter((lvl) => {
            const prevLvl = prevSchedule.levels.find((p) => p.zoneId === lvl.zoneId);
            return !prevLvl || prevLvl.away !== lvl.away;
          });
          if (changedAwayLevels.length > 0) {
            const uniqueNextAway = new Set(
              nextSchedule.levels.map((l) => round1(l.away)),
            );
            if (uniqueNextAway.size === 1 && changedAwayLevels.length > 1) {
              const globalVal = Array.from(uniqueNextAway)[0];
              await apiPost('api/schedule/level', {
                zone: 'all',
                level: 'away',
                temp: globalVal.toFixed(1),
              });
            } else {
              for (const lvl of changedAwayLevels) {
                await apiPost('api/schedule/level', {
                  zone: lvl.zoneId,
                  level: 'away',
                  temp: lvl.away.toFixed(1),
                });
              }
            }
          }
          triggerLiveRefresh();
        } catch (e) {
          showToast(`Eroare salvare program: ${e instanceof Error ? e.message : String(e)}`);
        }
      })();
    }
    if (toastMsg) {
      showToast(toastMsg);
    }
  };

  const handleScheduleFactoryReset = () => {
    if (linkStaleRef.current) {
      showToast('Controlerul nu răspunde — mod doar citire.');
      return;
    }
    setSystem((prev) => resetScheduleFactory(prev));
    if (liveMode) {
      void apiPost('api/schedule/reset')
        .then(() => triggerLiveRefresh())
        .catch((e) => showToast(`Eroare reset program: ${e instanceof Error ? e.message : String(e)}`));
    }
    showToast('Program resetat la valorile din fabrică (5+2 · 22 / 21 / 20 / 16 °C).');
  };

  const handleSetBoardRelayCount = (count: 2 | 4 | 6 | 8) => {
    setSystem((prev) => setBoardRelayCount(prev, count));
    showToast(`Placă configurată pentru ${count} relee.`);
  };

  const handleAddZone = () => {
    const res = addZone(system, { allowRelayless: true });
    if (!res.ok) {
      showToast(res.error ?? 'Nu se poate adăuga zona.');
      return;
    }
    setSystem(res.state);
    const created = res.state.zones[res.state.zones.length - 1];
    if (liveMode) {
      writeEpochRef.current++;
      void apiPost('api/setup/zone-add', {
        name: created?.name ?? 'Zonă nouă',
        mode: created?.controlMode ?? 'valve',
      })
        .then(() => {
          triggerLiveRefresh(true);
          showToast(`Zonă adăugată: ${created?.name ?? 'Zonă nouă'} (${created?.relayLabel ?? ''}).`);
        })
        .catch((e) => {
          triggerLiveRefresh(true);
          showToast(`Eroare adăugare zonă: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }
    showToast(`Zonă adăugată: ${created?.name ?? 'Zonă nouă'} (${created?.relayLabel ?? ''}).`);
  };

  const handleRemoveZone = (zoneId: number) => {
    if (deletingZoneId !== null) return;
    const targetName = system.zones.find((z) => z.id === zoneId)?.name ?? `Z${zoneId}`;
    const zoneNum = Math.max(1, system.zones.findIndex((z) => z.id === zoneId) + 1);
    const res = removeZone(system, zoneId);
    if (!res.ok) {
      showToast(res.error ?? 'Nu se poate șterge zona.');
      return;
    }
    if (liveMode) {
      writeEpochRef.current++;
      setDeletingZoneId(zoneId);
      void apiPost('api/setup/zone-delete', { zone: zoneNum })
        .then(() => {
          if (expandedZoneId === zoneId) {
            setExpandedZoneId(res.state.zones[0]?.id ?? null);
          }
          triggerLiveRefresh(true);
          showToast(`Zona „${targetName}” a fost ștearsă.`);
        })
        .catch((e) => {
          const msg = e instanceof Error ? e.message : String(e);
          const friendly = /409|valve is open/i.test(msg)
            ? 'Vana zonei este deschisă — închide zona și așteaptă închiderea vanei înainte de ștergere.'
            : /504|timeout|timed out/i.test(msg)
              ? 'Comanda a expirat spre placă — reîncearcă.'
              : msg;
          triggerLiveRefresh(true);
          showToast(`Eroare ștergere zonă: ${friendly}`);
        })
        .finally(() => setDeletingZoneId(null));
      return;
    }
    setSystem(res.state);
    if (expandedZoneId === zoneId) {
      setExpandedZoneId(res.state.zones[0]?.id ?? null);
    }
    showToast(`Zona „${targetName}” a fost ștearsă.`);
  };

  const handleSwapZoneRelays = (zoneAId: number, zoneBId: number) => {
    const a = system.zones.find((z) => z.id === zoneAId);
    const b = system.zones.find((z) => z.id === zoneBId);
    if (!a || !b || a.id === b.id || a.relayPin === b.relayPin) return;
    if (!liveMode) {
      setSystem((prev) => ({
        ...prev,
        zones: prev.zones.map((z) =>
          z.id === a.id ? { ...z, relayPin: b.relayPin } : z.id === b.id ? { ...z, relayPin: a.relayPin } : z,
        ),
      }));
      showToast(`Relee inversate: Z${a.id} ↔ Z${b.id}.`);
      return;
    }
    if (a.valveOpen || b.valveOpen) {
      showToast('Nu se poate face swap cât o vană (Z' + (a.valveOpen ? a.id : b.id) + ') este deschisă.');
      return;
    }
    writeEpochRef.current++;
    void apiPost('api/config/import', {
      format: 1,
      zones: [
        { id: a.id, relayPin: b.relayPin },
        { id: b.id, relayPin: a.relayPin },
      ],
    })
      .then((res) => {
        const parsed = res && typeof res === 'object' ? (res as { skipped?: unknown[] }) : null;
        if (Array.isArray(parsed?.skipped) && parsed.skipped.length > 0) {
          showToast('Swap respins de placă (verifică starea vanelor).');
        } else {
          showToast(`Relee inversate: Z${a.id} ↔ Z${b.id} (GPIO${b.relayPin} / GPIO${a.relayPin}).`);
        }
        triggerLiveRefresh(true);
      })
      .catch((e) => {
        triggerLiveRefresh(true);
        showToast(`Eroare swap relee: ${e instanceof Error ? e.message : String(e)}`);
      });
  };

  const handleUpdateZoneConfig = (zoneId: number, patch: ZoneConfigPatch) => {
    const zoneIdx = system.zones.findIndex((z) => z.id === zoneId);
    setSystem((prev) => updateZoneConfig(prev, zoneId, patch));
    if (!liveMode || zoneIdx < 0) return;

    writeEpochRef.current++;
    if (patch.enabled !== undefined && Object.keys(patch).length === 1) {
      pendingZoneEnabledRef.current[zoneId] = {
        enabled: patch.enabled,
        holdUntil: Date.now() + (isCloudMode ? 25000 : 6000),
      };
      void apiPost('api/zones/toggle', { id: zoneIdx + 1 })
        .then(() => {
          if (!isCloudMode) triggerLiveRefresh(true);
        })
        .catch((e) => {
          delete pendingZoneEnabledRef.current[zoneId];
          triggerLiveRefresh(true);
          showToast(`Eroare activare zonă: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }

    const pushMapZone = (pending: ZoneConfigPatch) => {
      const payload: Record<string, string | number> = { zone: zoneIdx };
      if (pending.name !== undefined) {
        const trimmed = pending.name.trim();
        if (trimmed.length === 0) return;
        payload.name = trimmed;
      }
      if (pending.sensorMac !== undefined) {
        payload.mac = pending.sensorMac;
        const ble = system.bleSensors.find((s) => s.mac === pending.sensorMac);
        if (ble) payload.sname = ble.name;
      }
      if (pending.controlMode !== undefined) {
        payload.controlMode =
          pending.controlMode === 'monitor' ? 1 : pending.controlMode === 'bypass' ? 2 : 0;
        if (pending.controlMode !== 'valve') payload.pin = 0;
      }
      if (pending.bypassNeedsPump !== undefined) {
        payload.bypassNeedsPump = pending.bypassNeedsPump ? 1 : 0;
      }
      if (pending.relayPin !== undefined) payload.pin = pending.relayPin;
      if (pending.tempOffset !== undefined) payload.offset = pending.tempOffset.toFixed(1);
      if (pending.enabled !== undefined) payload.enabled = pending.enabled ? 1 : 0;
      void apiPost('api/setup/map-zone', payload)
        .then(() => triggerLiveRefresh(true))
        .catch((e) => {
          triggerLiveRefresh(true);
          showToast(`Eroare salvare zonă: ${e instanceof Error ? e.message : String(e)}`);
        });
    };

    const isTextOrNumericEdit =
      (patch.name !== undefined || patch.tempOffset !== undefined) &&
      patch.relayPin === undefined &&
      patch.controlMode === undefined &&
      patch.bypassNeedsPump === undefined &&
      patch.sensorMac === undefined &&
      patch.enabled === undefined;

    if (isTextOrNumericEdit) {
      zoneConfigPatchRef.current[zoneId] = { ...zoneConfigPatchRef.current[zoneId], ...patch };
      if (zoneConfigTimerRef.current[zoneId]) {
        window.clearTimeout(zoneConfigTimerRef.current[zoneId]);
      }
      zoneConfigTimerRef.current[zoneId] = window.setTimeout(() => {
        const merged = zoneConfigPatchRef.current[zoneId];
        delete zoneConfigPatchRef.current[zoneId];
        delete zoneConfigTimerRef.current[zoneId];
        if (merged) pushMapZone(merged);
      }, 450);
    } else {
      pushMapZone(patch);
    }
  };

  const handleRunTpiLearningCycle = (zoneId: number) => {
    const res = runZoneTpiLearningCycle(system, zoneId);
    if (!res.point) return;
    setSystem(res.state);
    const zName = system.zones.find((z) => z.id === zoneId)?.shortName ?? `Z${zoneId}`;
    const p = res.point;
    const sign = p.deltaLearnedPct >= 0 ? '+' : '';
    showToast(
      `Ciclu 60m (${zName} · ${OUTDOOR_BAND_LABELS[p.band]}): bază ${p.learnedBeforePct.toFixed(1)}% → ${p.learnedAfterPct.toFixed(1)}% (${sign}${p.deltaLearnedPct.toFixed(1)}%).`,
    );
  };

  const handleUpdateParam = (key: keyof SystemParams, value: number | boolean) => {
    if (linkStaleRef.current) {
      showToast('Controlerul nu răspunde — mod doar citire.');
      return { ok: false, error: 'Controlerul nu răspunde — mod doar citire.' };
    }
    if (liveMode && systemRef.current.paramsLoaded === false) {
      return { ok: false, error: 'Parametrii nu au fost încărcați de pe controler.' };
    }
    if (typeof value === 'number') {
      const check = validateNumericParam(key, value);
      if (!check.ok) return check;
    }
    setSystem((prev) => {
      const nextParams = { ...prev.params, [key]: value };
      if (key === 'boilerRelayWired' && value === true) {
        nextParams.pumpControlEnabled = false;
      }
      const nextGas =
        key === 'gasPrice' && typeof value === 'number'
          ? { ...prev.gas, pricePerM3: value }
          : prev.gas;
      return {
        ...prev,
        params: nextParams,
        gas: nextGas,
        events: [
          {
            id: Date.now(),
            time: `${clockHm}:${clockSs}`,
            type: 'admin' as const,
            code: 'PARAM',
            message: `Parametru ${key} actualizat la ${String(value)}.`,
          },
          ...prev.events,
        ].slice(0, 50),
      };
    });
    if (liveMode) {
      writeEpochRef.current++;
      pendingParamsRef.current[key] = { value, holdUntil: Date.now() + 25000 };
      const apiKeyMap: Partial<Record<keyof SystemParams, string>> = {
        interlockDelay: 'actuatorDelaySec',
        overrun: 'pumpOverrunSec',
        burnerMinRun: 'burnerMinRunSec',
        burnerMinPause: 'burnerMinPauseSec',
        frostTemp: 'freezeProtectionTemp',
        sensorTimeout: 'sensorTimeoutSec',
        hysteresis: 'hysteresis',
        windowThreshold: 'windowThreshold',
        hbInterval: 'rfSafetyHeartbeatSec',
        boilerLinkHeartbeat: 'rfSafetyHeartbeatEnabled',
        openLoopBypass: 'openLoopBypass',
        actuatorNormallyClosed: 'actuatorNormallyClosed',
        pumpControlEnabled: 'pumpControlEnabled',
        boilerRelayWired: 'boilerLinkType',
        gasPrice: 'gasPrice',
        gasBillingDay: 'gasBillingDay',
        gasFlameRate: 'gasFlameRate',
      };
      const apiKey = apiKeyMap[key];
      if (apiKey) {
        const apiVal = typeof value === 'boolean' ? (value ? 1 : 0) : value;
        void apiPost('api/config/system', { [apiKey]: apiVal })
          .then(() => triggerLiveRefresh(true))
          .catch((e) => {
            delete pendingParamsRef.current[key];
            void triggerLiveRefresh(true);
            showToast(`Eroare la salvare: ${e instanceof Error ? e.message : String(e)}`);
          });
      }
    }
    showToast('Parametru salvat cu succes.');
    return { ok: true };
  };

  const handleResetSafetyParams = () => {
    setSystem((prev) => ({
      ...prev,
      params: {
        ...prev.params,
        interlockDelay: DEFAULT_PARAMS.interlockDelay,
        overrun: DEFAULT_PARAMS.overrun,
        burnerMinRun: DEFAULT_PARAMS.burnerMinRun,
        burnerMinPause: DEFAULT_PARAMS.burnerMinPause,
        frostTemp: DEFAULT_PARAMS.frostTemp,
        sensorTimeout: DEFAULT_PARAMS.sensorTimeout,
        hysteresis: DEFAULT_PARAMS.hysteresis,
        windowThreshold: DEFAULT_PARAMS.windowThreshold,
        hbInterval: DEFAULT_PARAMS.hbInterval,
        boilerLinkHeartbeat: DEFAULT_PARAMS.boilerLinkHeartbeat,
        openLoopBypass: DEFAULT_PARAMS.openLoopBypass,
      },
    }));
    if (liveMode) {
      writeEpochRef.current++;
      void apiPost('api/config/system', {
        actuatorDelaySec: DEFAULT_PARAMS.interlockDelay,
        pumpOverrunSec: DEFAULT_PARAMS.overrun,
        burnerMinRunSec: DEFAULT_PARAMS.burnerMinRun,
        burnerMinPauseSec: DEFAULT_PARAMS.burnerMinPause,
        freezeProtectionTemp: DEFAULT_PARAMS.frostTemp,
        sensorTimeoutSec: DEFAULT_PARAMS.sensorTimeout,
        hysteresis: DEFAULT_PARAMS.hysteresis,
        windowThreshold: DEFAULT_PARAMS.windowThreshold,
        rfSafetyHeartbeatSec: DEFAULT_PARAMS.hbInterval,
        boilerLinkHeartbeat: DEFAULT_PARAMS.boilerLinkHeartbeat ? 1 : 0,
      })
        .then(() => {
          showToast('Parametrii de protecție §6 au fost resetați pe controler.');
          triggerLiveRefresh(true);
        })
        .catch((e) => showToast(`Eroare reset parametri: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    showToast('Parametrii au fost resetați la valorile implicite.');
  };

  const handleRunConsoleCommand = (cmd: string) => {
    if (liveMode) {
      void apiPost<{ status?: string; logs?: string }>('api/console/tail')
        .then((res) => {
          const lines = (res?.logs ?? '').split(/\r?\n/).filter(Boolean).slice(-40);
          const note =
            cmd.trim().toUpperCase() !== 'TAIL' && cmd.trim().toUpperCase() !== 'LOGS'
              ? ['[INFO] În modul live HTTP este disponibil jurnalul consolei (comenzile directe necesită Telnet LAN).']
              : [];
          setConsoleLog([`> ${cmd}`, ...note, ...lines]);
        })
        .catch((e) =>
          setConsoleLog((logs) => [
            ...logs,
            `> ${cmd}`,
            `[ERR] ${e instanceof Error ? e.message : String(e)}`,
          ]),
        );
      return;
    }
    const res = executeConsoleCommand(system, cmd);
    setSystem(res.state);
    setConsoleLog((logs) => [...logs, `> ${cmd}`, ...res.lines].slice(-500));
  };

  const handleImportConfig = (json: string) => {
    const res = applyConfigImport(system, json);
    if (res.ok) {
      setSystem(res.state);
      if (liveMode) {
        try {
          const parsed = JSON.parse(json) as unknown;
          writeEpochRef.current++;
          void apiPost<{ status?: string; applied?: string[]; message?: string }>('api/config/import', parsed, true)
            .then((r) => {
              const count = Array.isArray(r?.applied) ? r.applied.length : res.applied.length;
              showToast(`Import salvat pe controler (${count} setări).`);
              triggerLiveRefresh(true);
            })
            .catch((e) =>
              showToast(`Eroare salvare import pe controler: ${e instanceof Error ? e.message : String(e)}`),
            );
        } catch {
          // already validated by applyConfigImport
        }
      } else {
        showToast(`Import aplicat (${res.applied.length} setări).`);
      }
    }
    return { ok: res.ok, error: res.error, applied: res.applied, skipped: res.skipped };
  };

  const handleInjectWindow = (zoneId: number, open: boolean) => {
    setSystem((prev) =>
      tickSystemState(
        {
          ...prev,
          zones: prev.zones.map((z) =>
            z.id === zoneId
              ? { ...z, windowOpen: open, windowPauseRemainingSec: open ? 900 : 0 }
              : z,
          ),
        },
        0,
      ),
    );
    showToast(open ? 'Fereastră deschisă simulată — circuit suspendat.' : 'Fereastră închisă.');
  };

  const handleInjectSensorFault = (zoneId: number, online: boolean) => {
    setSystem((prev) =>
      tickSystemState(
        {
          ...prev,
          zones: prev.zones.map((z) =>
            z.id === zoneId
              ? { ...z, sensorOnline: online, sensorAgeSec: online ? 5 : prev.params.sensorTimeout + 30 }
              : z,
          ),
        },
        0,
      ),
    );
    showToast(
      online
        ? 'Semnal senzor restabilit.'
        : 'Protecție la oprirea senzorului activată (regim de rezervă).',
    );
  };

  const handleInjectFrostTest = (zoneId: number) => {
    setSystem((prev) =>
      tickSystemState(
        {
          ...prev,
          zones: prev.zones.map((z) => (z.id === zoneId ? { ...z, currentTemp: 10.5 } : z)),
        },
        0,
      ),
    );
    showToast('Temperatură coborâtă la 10.5°C — protecția anti-îngheț a pornit.');
  };

  const handleToggleAutoMode = (auto: boolean) => {
    setSystem((prev) => ({
      ...prev,
      boiler: { ...prev.boiler, autoMode: auto },
    }));
    if (liveMode) {
      writeEpochRef.current++;
      void apiPost('api/mode', { mode: auto ? 'auto' : 'manual' })
        .then(() => {
          triggerLiveRefresh(true);
          showToast(auto ? 'Regim automat activat.' : 'Regim manual activat.');
        })
        .catch((e) => {
          triggerLiveRefresh(true);
          showToast(`Eroare schimbare regim: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }
    showToast(auto ? 'Regim automat activat.' : 'Regim manual activat.');
  };

  const handleManualBoilerToggle = (on: boolean) => {
    if (on && !system.zones.some((z) => z.valveOpen)) {
      showToast('Deschide cel puțin un circuit înainte de pornirea centralei.');
      return;
    }
    if (liveMode) {
      writeEpochRef.current++;
      void apiPost(on ? 'api/boiler/on' : 'api/boiler/off')
        .then(() => {
          triggerLiveRefresh(true);
          showToast(on ? 'Comandă radio 433 MHz: Centrală ON.' : 'Comandă radio 433 MHz: Centrală OFF.');
        })
        .catch((e) => {
          triggerLiveRefresh(true);
          showToast(`Eroare comandă centrală: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }
    setSystem((prev) => {
      if (on && !prev.zones.some((z) => z.valveOpen)) {
        return prev;
      }
      return {
        ...prev,
        boiler: {
          ...prev.boiler,
          autoMode: false,
          on,
          currentBurnSec: on ? prev.boiler.currentBurnSec : 0,
          overrunRemainingSec: !on && prev.boiler.on ? prev.params.overrun : 0,
        },
      };
    });
    showToast(on ? 'Comandă radio 433 MHz: Centrală ON.' : 'Comandă radio 433 MHz: Centrală OFF.');
  };

  const handleManualRelayToggle = (zoneId: number) => {
    const z = system.zones.find((item) => item.id === zoneId);
    if (!z) return;
    if (liveMode) {
      if (system.boiler.autoMode) {
        showToast('Trece controlerul în regim manual pentru a testa releele.');
        return;
      }
      const nextOn = !z.valveOpen;
      writeEpochRef.current++;
      setSystem((prev) => ({
        ...prev,
        zones: prev.zones.map((item) =>
          item.id === zoneId ? { ...item, valveOpen: nextOn } : item,
        ),
      }));
      void apiPost<{ status?: string; relayEngaged?: boolean; heldOpen?: boolean; autoOffSec?: number }>(
        'api/zones/relay-test',
        { id: zoneId, state: nextOn ? 'on' : 'off' },
      )
        .then((res) => {
          triggerLiveRefresh();
          if (res?.heldOpen) {
            showToast('Circuitul rămâne deschis cât timp centrala este pornită sau în post-circulare.');
          } else if (res?.relayEngaged) {
            showToast(`Releu Zona ${zoneId} PORNIT (oprire automată după 10 min).`);
          } else {
            showToast(`Releu Zona ${zoneId} OPRIT.`);
          }
        })
        .catch((e) => {
          triggerLiveRefresh();
          showToast(`Eroare test releu: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }
    setSystem((prev) =>
      tickSystemState(
        {
          ...prev,
          zones: prev.zones.map((z) =>
            z.id === zoneId
              ? {
                  ...z,
                  valveOpen: !z.valveOpen,
                  valveEnergisedSec: !z.valveOpen ? prev.params.interlockDelay : 0,
                }
              : z,
          ),
        },
        0,
      ),
    );
  };

  const handleScanBle = () => {
    if (liveMode) {
      setSystem((prev) => ({
        ...prev,
        bleSearching: true,
        bleSearchRemainingSec: prev.bleSearchRemainingSec && prev.bleSearchRemainingSec > 0 ? prev.bleSearchRemainingSec : 600,
      }));
      void apiPost('api/setup/sensor-search', { action: 'start' })
        .then(() => {
          triggerLiveRefresh(true);
          showToast('Scanare senzori pornită — senzorii noi apar automat în 15–60s (unele modele în 2–5 min).');
        })
        .catch((e) => {
          setSystem((prev) => ({ ...prev, bleSearching: false }));
          showToast(`Eroare căutare senzori: ${e instanceof Error ? e.message : String(e)}`);
        });
      return;
    }
    setSystem((prev) => ({
      ...prev,
      bleSensors: prev.bleSensors.map((s) => ({
        ...s,
        ageSec: Math.floor(Math.random() * 12) + 1,
        rssi: Math.max(-88, Math.min(-52, s.rssi + (Math.random() > 0.5 ? 1 : -1))),
      })),
    }));
    showToast('Scanarea senzorilor s-a încheiat.');
  };

  const handleStopBleScan = () => {
    if (liveMode) {
      setSystem((prev) => ({ ...prev, bleSearching: false, bleSearchRemainingSec: 0 }));
      void apiPost('api/setup/sensor-search', { action: 'stop' })
        .then(() => {
          triggerLiveRefresh(true);
          showToast('Căutare senzori oprită.');
        })
        .catch((e) => showToast(`Eroare oprire căutare senzori: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    setSystem((prev) => ({ ...prev, bleSearching: false, bleSearchRemainingSec: 0 }));
  };

  const handleRebootBoard = async () => {
    if (!liveMode) {
      showToast('Restart simulat (mod demo).');
      return;
    }
    try {
      await triggerSystemReboot();
      showToast('Controlerul se repornește (~10s)...');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showToast(msg);
    }
  };

  useEffect(() => {
    if (!liveMode || !system.bleSearching) return;
    const id = setInterval(() => {
      triggerLiveRefresh();
    }, 5000);
    return () => clearInterval(id);
  }, [liveMode, system.bleSearching]);

  const handleSetAwayDirect = (enabled: boolean, tempC?: number, hoursUntilReturn?: number) => {
    if (!enabled) {
      if (!liveMode) {
        setSystem((prev) => ({
          ...toggleAwayMode(prev, false),
          schedule: { ...toggleAwayMode(prev, false).schedule, awayUntilEpoch: 0 },
        }));
      } else {
        writeEpochRef.current++;
        setSystem((prev) => ({
          ...prev,
          schedule: { ...prev.schedule, away: false, awayUntilEpoch: 0 },
        }));
        void apiPost('api/schedule/enable', { away: 0, until: 0 })
          .then(() => triggerLiveRefresh())
          .catch((e) => showToast(`Eroare Mod Plecat: ${e instanceof Error ? e.message : String(e)}`));
      }
      showToast('Mod Plecat dezactivat.');
      return;
    }

    const clampedTemp = round1(Math.min(25, Math.max(5, tempC ?? 16.0)));
    const untilEpoch =
      hoursUntilReturn && hoursUntilReturn > 0
        ? Math.floor((Date.now() + hoursUntilReturn * 3600 * 1000) / 1000)
        : 0;
    if (!liveMode) {
      setSystem((prev) => {
        const nextAwayTemps = { ...prev.schedule.awayTemps };
        for (const z of prev.zones) nextAwayTemps[z.id] = clampedTemp;
        const withTemps: HeatingSystemState = {
          ...prev,
          schedule: {
            ...prev.schedule,
            awayTemps: nextAwayTemps,
            awayUntilEpoch: untilEpoch,
            levels: prev.schedule.levels.map((l) => ({ ...l, away: clampedTemp })),
          },
        };
        return toggleAwayMode(withTemps, true);
      });
    } else {
      writeEpochRef.current++;
      setSystem((prev) => ({
        ...prev,
        schedule: { ...prev.schedule, away: true, awayUntilEpoch: untilEpoch },
      }));
      void apiPost('api/schedule/enable', {
        away: 1,
        temp: clampedTemp.toFixed(1),
        until: untilEpoch,
      })
        .then(() => triggerLiveRefresh())
        .catch((e) => showToast(`Eroare Mod Plecat: ${e instanceof Error ? e.message : String(e)}`));
    }
    showToast(`Mod Plecat activat (${clampedTemp.toFixed(1)}°C).`);
  };

  const handleSetScheduleFlagDirect = (
    flag: 'enabled' | 'preheat' | 'windowGuard',
    value: boolean,
  ) => {
    setSystem((prev) => ({
      ...prev,
      schedule: { ...prev.schedule, [flag]: value },
    }));
    if (liveMode) {
      writeEpochRef.current++;
      const payload =
        flag === 'enabled'
          ? { enabled: value ? 1 : 0 }
          : flag === 'preheat'
            ? { preheat: value ? 1 : 0 }
            : { window: value ? 1 : 0 };
      void apiPost('api/schedule/enable', payload)
        .then(() => triggerLiveRefresh())
        .catch((e) => showToast(`Eroare program: ${e instanceof Error ? e.message : String(e)}`));
    }
    showToast('Setare program actualizată.');
  };

  const handleRunConsoleCommandForAssistant = async (cmd: string): Promise<string[]> => {
    if (liveMode) {
      const res = await apiPost<{ status?: string; logs?: string }>('api/console/tail');
      const lines = (res?.logs ?? '').split(/\r?\n/).filter(Boolean).slice(-30);
      setConsoleLog([`> ${cmd}`, ...lines]);
      return lines;
    }
    const res = executeConsoleCommand(systemRef.current, cmd);
    setSystem(res.state);
    setConsoleLog((logs) => [...logs, `> ${cmd}`, ...res.lines].slice(-500));
    return res.lines;
  };

  const cloudDevice = isCloudMode ? cloudDevices.find((d) => d.id === cloudSelectedId) : undefined;
  const cloudBoardOffline = cloudDevice?.online === false;
  // One lost packet is normal on Wi-Fi; two failed polls in a row are not
  // A request can also hang without an error, so an old last sync counts too (time spent in a hidden tab does not)
  const syncTooOld =
    lastSyncAt > 0 && now.getTime() - Math.max(lastSyncAt, visibleSinceRef.current) > SYNC_MAX_AGE_MS;
  const linkLost = liveMode && (pollFailures >= 2 || syncTooOld) && otaStatus?.state !== 'rebooting';
  const dataStale = linkLost || (liveMode && cloudBoardOffline);
  linkStaleRef.current = dataStale;

  const assistantToolContext: AssistantToolContext = {
    getState: () => systemRef.current,
    liveMode,
    liveFw,
    linkOffline: dataStale,
    onSetZoneTarget: handleSetZoneTarget,
    onClearZoneBoost: handleClearZoneBoost,
    onSetAwayMode: handleSetAwayDirect,
    onResumeWindow: handleResumeWindow,
    onSetScheduleFlag: handleSetScheduleFlagDirect,
    onUpdateParam: handleUpdateParam,
    onRunConsoleCommand: handleRunConsoleCommandForAssistant,
    onNavigateView: (view, expandZoneId) => {
      setActiveView(view);
      if (expandZoneId !== undefined) setExpandedZoneId(expandZoneId);
    },
    onInjectWindow: handleInjectWindow,
    onInjectSensorFault: handleInjectSensorFault,
    onInjectFrostTest: handleInjectFrostTest,
  };
  const lastSyncHm = lastSyncAt
    ? new Date(lastSyncAt).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';

  const zoneTargetSource = system.schedule.away
    ? 'Mod Plecat'
    : system.schedule.enabled
      ? 'Din program'
      : 'Program oprit';

  const showDashboardChrome =
    liveReady &&
    (isSimForced() || liveMode) &&
    (!isCloudMode || (Boolean(cloudUser) && cloudDevices.length > 0 && !cloudWaitingHeartbeat));

  return (
    <div className="sh-wall-shell relative flex min-h-dvh flex-col">
      {showDashboardChrome && themeId === 'meteo-live' && (
        <WeatherBackdrop code={system.weather.code} isDay={system.weather.isDay} />
      )}

      <div
        className="relative z-10 flex min-h-dvh flex-col"
        style={
          wallZoom < 1
            ? {
                zoom: wallZoom,
                minHeight: 'auto',
              }
            : undefined
        }
      >
        {isCloudMode && cloudUser && !showDashboardChrome && (
          <CloudTopBar
            user={cloudUser}
            devices={cloudDevices}
            selectedId={cloudSelectedId}
            onSelectDevice={(id) => {
              selectCloudDevice(id);
            }}
            onDevicesChanged={(devs, selectId) => {
              setCloudDevices(devs);
              if (selectId) {
                selectCloudDevice(selectId);
              }
            }}
            onLogout={handleCloudLogout}
            onToast={showToast}
            onOpenGuide={openGuide}
          />
        )}
        {isCloudMode && cloudUser && <CloudVerifyBanner user={cloudUser} onToast={showToast} />}

        {showDashboardChrome && (() => {
          const activeCloudDev = isCloudMode
            ? cloudDevices.find((d) => d.id === cloudSelectedId) ?? cloudDevices[0] ?? null
            : null;
          return (
            <Header
              state={system}
              activeView={activeView}
              clockHm={clockHm}
              awayBusy={awayBusy}
              stale={dataStale}
              cloudDeviceLabel={
                activeCloudDev
                  ? {
                      name: activeCloudDev.name,
                      online: activeCloudDev.online,
                      readOnly: !activeCloudDev.supportsCommands,
                    }
                  : liveMode && system.deviceName
                    ? {
                        name: system.deviceName,
                        online: !dataStale,
                        readOnly: false,
                      }
                    : null
              }
              rightSlot={
                isCloudMode && cloudUser ? (
                  <CloudTopBar
                    inline
                    user={cloudUser}
                    devices={cloudDevices}
                    selectedId={cloudSelectedId}
                    onSelectDevice={(id) => {
                      selectCloudDevice(id);
                    }}
                    onDevicesChanged={(devs, selectId) => {
                      setCloudDevices(devs);
                      if (selectId) {
                        selectCloudDevice(selectId);
                      }
                    }}
                    onLogout={handleCloudLogout}
                    onToast={showToast}
                    onOpenGuide={openGuide}
                  />
                ) : (
                  <LanMenuButton
                    deviceName={system.deviceName}
                    fwLabel={liveFw}
                    uiLabel={APP_UI_LABEL}
                    onOpenGuide={openGuide}
                    onOpenSettings={() => setActiveView('admin')}
                  />
                )
              }
              onViewChange={setActiveView}
              onToggleAway={handleToggleAway}
              assistantOpen={assistantOpen}
              voiceActive={voiceActive}
              onToggleAssistant={() => setAssistantOpen((o) => !o)}
            />
          );
        })()}

        {showDashboardChrome && IS_ESP32_LITE && !lanBannerDismissed && (
          <div
            role="status"
            className="mx-auto mt-2 flex max-w-[1440px] items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-[11.5px] sm:px-4"
            style={{
              background: 'color-mix(in srgb, var(--surface) 88%, transparent)',
              borderColor: 'var(--border)',
              color: 'var(--muted)',
            }}
          >
            <span className="min-w-0 leading-snug">
              Interfață locală (LAN) ·{' '}
              <a
                href="https://heating.mysmarthome.cc"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline underline-offset-2"
                style={{ color: 'var(--tint-text)' }}
              >
                Deschide versiunea completă în Cloud &rarr;
              </a>
            </span>
            <button
              type="button"
              aria-label="Ascunde bannerul Cloud"
              onClick={() => {
                setLanBannerDismissed(true);
                try {
                  sessionStorage.setItem('shh-lan-cloud-banner-dismissed', '1');
                } catch {
                  // ignore
                }
              }}
              className="shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold"
              style={{ color: 'var(--muted)' }}
            >
              ×
            </button>
          </div>
        )}

        {showDashboardChrome && isCloudMode && cloudUser && (
          <CloudOfflineBanner
            device={cloudDevices.find((d) => d.id === cloudSelectedId) ?? cloudDevices[0] ?? null}
          />
        )}

        {showDashboardChrome && linkLost && (
          <LinkStatusBanner
            lastSyncHm={lastSyncHm}
            isCloud={isCloudMode}
            onRetry={() => void livePullRef.current(false)}
          />
        )}

        {liveMode && syncPhase === 'saving' && (
          <div
            aria-hidden="true"
            className="sh-sync-bar pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px]"
          />
        )}

        <main className={`sh-wall-main sh-main-pad mx-auto w-full max-w-[1440px] flex-1 px-3 pt-2 sm:px-4 sm:pt-3 ${showDashboardChrome ? 'pb-36 md:pb-10' : 'pb-6'}`}>
          {!liveReady || (!isSimForced() && !isCloudMode && !liveMode) ? (
            <div className="flex min-h-[60dvh] items-center justify-center px-3">
              <div className="sh-card w-full max-w-sm p-6 text-center">
                {!liveConnectError && (
                  <div
                    className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-t-transparent"
                    style={{ borderColor: 'var(--tint)', borderTopColor: 'transparent' }}
                    aria-hidden="true"
                  />
                )}
                <div className="text-sm font-bold">
                  {liveConnectError ?? 'Se încarcă datele live…'}
                </div>
                <div className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                  {liveConnectError
                    ? 'Verifică autentificarea sau conexiunea cu controllerul.'
                    : 'Conectare la controllerul de încălzire'}
                </div>
                {liveConnectError && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="mt-4 min-h-[38px] rounded-xl px-4 text-xs font-bold"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    Reîncearcă
                  </button>
                )}
              </div>
            </div>
          ) : isCloudMode && !cloudUser ? (
            <CloudAuthScreen onAuthed={(u) => void handleCloudAuthed(u)} />
          ) : isCloudMode && cloudDevices.length === 0 ? (
            <CloudEmptyDevices
              onClaimed={(dev) => {
                setCloudDevices([dev]);
                selectCloudDevice(dev.id);
                setCloudWaitingHeartbeat(true);
                showToast(`Dispozitivul „${dev.name}” a fost adăugat!`);
              }}
            />
          ) : isCloudMode && cloudWaitingHeartbeat ? (
            <div className="sh-card mx-auto mt-12 max-w-md p-6 text-center">
              <div className="text-sm font-bold">Aștept primul pachet de date de la placă…</div>
              <div className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                Controlerul confirmă asocierea și trimite primele date în ~15–25 secunde.
              </div>
            </div>
          ) : isCloudMode && !liveMode ? (
            <div className="flex min-h-[60dvh] items-center justify-center px-3">
              <div className="sh-card w-full max-w-sm p-6 text-center">
                {!liveConnectError && (
                  <div
                    className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-t-transparent"
                    style={{ borderColor: 'var(--tint)', borderTopColor: 'transparent' }}
                    aria-hidden="true"
                  />
                )}
                <div className="text-sm font-bold">
                  {liveConnectError ?? 'Se încarcă datele live din Cloud…'}
                </div>
                {liveConnectError && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="mt-4 min-h-[38px] rounded-xl px-4 text-xs font-bold"
                    style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                  >
                    Reîncearcă
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {liveMode && otaStatus && (() => {
                const cloudRole = isCloudMode
                  ? (cloudDevices.find((d) => d.id === cloudSelectedId)?.role ?? 'member')
                  : 'owner';
                if (isCloudMode && cloudRole !== 'owner' && cloudRole !== 'installer') return null;
                const otaDisp = resolveOtaDisplay(otaStatus);
                const otaTargetVer = otaDisp.targetVersion || otaStatus.latestVersion;
                const showBanner =
                  (otaDisp.hasUpdate ||
                    otaStatus.state === 'checking' ||
                    otaStatus.state === 'waiting_boiler_off' ||
                    otaStatus.state === 'downloading' ||
                    otaStatus.state === 'rebooting' ||
                    (otaStatus.state === 'error' && Boolean(otaStatus.lastError))) &&
                  otaDismissedVer !== otaTargetVer;
                if (!showBanner) {
                  const showSuccess =
                    otaLastSuccess !== null && Date.now() - otaLastSuccess.ts < 86_400_000;
                  if (!showSuccess) return null;
                  const devKey = isCloudMode && cloudSelectedId ? cloudSelectedId : 'lan';
                  const updatedAtStr = new Date(otaLastSuccess.ts).toLocaleTimeString('ro-RO', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const verText =
                    otaLastSuccess.fromVer && otaLastSuccess.fromVer !== otaLastSuccess.toVer
                      ? `v${otaLastSuccess.fromVer} → v${otaLastSuccess.toVer}`
                      : `v${otaLastSuccess.toVer}`;
                  return (
                    <div
                      className="mb-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                      style={{
                        background: 'color-mix(in srgb, var(--ok) 10%, var(--elev))',
                        borderColor: 'color-mix(in srgb, var(--ok) 55%, var(--border))',
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-bold" style={{ color: 'var(--ok)' }}>
                          Actualizare instalată cu succes
                        </span>
                        <span className="ml-1.5 font-mono-tabular font-semibold" style={{ color: 'var(--fg)' }}>
                          {verText}
                        </span>
                        <span className="ml-1.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                          · {updatedAtStr}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label="Închide notificarea de actualizare"
                        onClick={() => {
                          setOtaLastSuccess(null);
                          try {
                            localStorage.removeItem(`sh_ota_last_success:${devKey}`);
                          } catch {
                            // ignore storage errors
                          }
                        }}
                        className="shrink-0 rounded-lg px-2 py-0.5 text-sm font-bold"
                        style={{ color: 'var(--muted)' }}
                      >
                        ×
                      </button>
                    </div>
                  );
                }
                const borderCol =
                  otaStatus.state === 'error'
                    ? 'var(--danger)'
                    : otaDisp.critical
                      ? 'var(--warn)'
                      : 'var(--tint)';
                const activeCloudOnline = !isCloudMode || (cloudDevices.find((d) => d.id === cloudSelectedId)?.online ?? true);
                const fmtOtaSec = (s: number) => {
                  if (!Number.isFinite(s) || s < 0 || s > 86400) return '0s';
                  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
                };
                const cloudRebooting =
                  isCloudMode &&
                  otaStatus.state === 'downloading' &&
                  otaStatus.progressPct === 0 &&
                  (!activeCloudOnline || otaElapsedSec >= 48);
                const estCloudPct =
                  otaElapsedSec <= 5
                    ? Math.min(14, 4 + otaElapsedSec * 2)
                    : otaElapsedSec < 48
                      ? Math.min(89, Math.round(14 + ((otaElapsedSec - 5) / 43) * 75))
                      : 95;
                const isCloudEst =
                  isCloudMode && otaStatus.state === 'downloading' && otaStatus.progressPct === 0;
                const shownPct = isCloudEst ? estCloudPct : otaStatus.progressPct;
                const cloudStageText = cloudRebooting
                  ? `Placa repornește cu v${otaTargetVer}… (${fmtOtaSec(otaElapsedSec)})`
                  : otaElapsedSec <= 5
                    ? `Se pornește descărcarea pachetului v${otaTargetVer}… (${fmtOtaSec(otaElapsedSec)})`
                    : `Se descarcă și se scrie v${otaTargetVer}… ~${shownPct}% (${fmtOtaSec(otaElapsedSec)})`;
                const waitDetail =
                  otaStatus.quietReason && otaStatus.quietReason.trim()
                    ? otaStatus.quietReason.trim()
                    : system.boiler.on
                      ? 'Centrala e activă — se respectă timpul minim de funcționare și răcirea (overrun).'
                      : 'Se așteaptă închiderea vanelor și stabilizarea sistemului.';
                return (
                  <div
                    className="mb-3 rounded-xl border px-3 py-2 text-xs"
                    style={{ background: 'var(--elev)', borderColor: borderCol }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {otaStatus.state === 'rebooting' ? (
                          <div className="w-full">
                            <span className="font-bold" style={{ color: 'var(--ok)' }}>
                              Actualizare v{otaTargetVer} instalată! Sistemul repornește (~10s)…
                            </span>
                            <div
                              className="mt-1.5 h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--surface)' }}
                            >
                              <div className="h-full w-full" style={{ background: 'var(--ok)' }} />
                            </div>
                          </div>
                        ) : otaStatus.state === 'checking' ? (
                          <div className="w-full">
                            <span className="font-bold">Se verifică ultima versiune…</span>
                            <div
                              className="mt-1.5 h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--surface)' }}
                            >
                              <div className="sh-sync-bar h-full w-full" />
                            </div>
                          </div>
                        ) : otaStatus.state === 'waiting_boiler_off' ? (
                          <div className="w-full">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold" style={{ color: 'var(--warn)' }}>
                                1/2 · Oprire sigură centrală…
                              </span>
                              <span className="font-mono-tabular shrink-0 text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                                {fmtOtaSec(otaElapsedSec)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
                              {waitDetail} Apoi începe automat descărcarea.
                            </p>
                            <div
                              className="mt-1.5 h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'color-mix(in srgb, var(--warn) 18%, var(--surface))' }}
                            >
                              <div
                                className="sh-sync-bar h-full w-full"
                                style={{ background: 'color-mix(in srgb, var(--warn) 38%, transparent)' }}
                              />
                            </div>
                          </div>
                        ) : otaStatus.state === 'downloading' ? (
                          <div className="w-full">
                            <span className="font-bold">
                              {isCloudEst
                                ? `2/2 · ${cloudStageText}`
                                : `2/2 · Se descarcă actualizarea v${otaTargetVer}… ${shownPct}%`}
                            </span>
                            <div
                              className="mt-1.5 h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--surface)' }}
                            >
                              <div
                                className="relative h-full overflow-hidden rounded-full transition-all duration-500"
                                style={{
                                  width: `${Math.max(8, shownPct)}%`,
                                  background: cloudRebooting ? 'var(--ok)' : 'var(--tint)',
                                }}
                              >
                                <div className="sh-sync-bar h-full w-full opacity-75" />
                              </div>
                            </div>
                          </div>
                        ) : otaStatus.state === 'error' ? (
                          <div className="flex flex-col gap-0.5">
                            <strong style={{ color: 'var(--danger)' }}>
                              Instalarea v{otaTargetVer} a eșuat
                            </strong>
                            <span className="text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
                              {friendlyOtaError(otaStatus.lastError)}
                            </span>
                          </div>
                        ) : (
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <strong style={{ color: otaDisp.critical ? 'var(--warn)' : 'var(--tint)' }}>
                              {otaDisp.critical ? 'Actualizare critică' : 'Actualizare'} v{otaTargetVer}
                            </strong>
                            {otaDisp.critical && (
                              <span className="text-[10.5px] opacity-80" style={{ color: 'var(--muted)' }}>
                                Se instalează automat
                              </span>
                            )}
                            {otaDisp.releaseNotes && (
                              <button
                                type="button"
                                aria-expanded={otaNotesOpen}
                                onClick={() => setOtaNotesOpen((v) => !v)}
                                className="text-[11px] underline underline-offset-2 opacity-80 hover:opacity-100"
                                style={{ color: 'var(--muted)' }}
                              >
                                {otaNotesOpen ? 'Ascunde' : 'Ce e nou?'}
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {otaModalMinimized &&
                          (otaStatus.state === 'checking' ||
                            otaStatus.state === 'downloading' ||
                            otaStatus.state === 'rebooting' ||
                            otaStatus.state === 'waiting_boiler_off') && (
                            <button
                              type="button"
                              onClick={() => setOtaModalMinimized(false)}
                              className="rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap"
                              style={{
                                borderColor: 'var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--fg)',
                              }}
                            >
                              Vezi pașii
                            </button>
                          )}
                        {otaStatus.state !== 'checking' &&
                          otaStatus.state !== 'downloading' &&
                          otaStatus.state !== 'rebooting' &&
                          otaStatus.state !== 'waiting_boiler_off' && (
                            <button
                              type="button"
                              onClick={handleOtaPull}
                              className="rounded-lg px-2.5 py-1 text-[11px] font-bold whitespace-nowrap"
                              style={{
                                background: otaStatus.state === 'error' ? 'var(--danger)' : 'var(--tint)',
                                color: otaStatus.state === 'error' ? '#fff' : 'var(--tint-fg)',
                              }}
                            >
                              {otaStatus.state === 'error' ? 'Reîncearcă' : 'Instalează'}
                            </button>
                          )}
                        {!otaDisp.critical &&
                          otaStatus.state !== 'checking' &&
                          otaStatus.state !== 'downloading' &&
                          otaStatus.state !== 'rebooting' &&
                          otaStatus.state !== 'waiting_boiler_off' && (
                            <button
                              type="button"
                              onClick={() => {
                                setOtaNotesOpen(false);
                                setOtaDismissedVer(otaTargetVer);
                              }}
                              aria-label="Ascunde notificare actualizare"
                              className="rounded-lg px-1.5 py-0.5 text-sm font-bold opacity-70 hover:opacity-100"
                            >
                              ×
                            </button>
                          )}
                      </div>
                    </div>
                    {otaNotesOpen && otaDisp.releaseNotes && otaStatus.state !== 'error' && (
                      <p
                        className="mt-2 border-t pt-2 text-[11px] leading-relaxed"
                        style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
                      >
                        {otaDisp.releaseNotes}
                      </p>
                    )}
                  </div>
                );
              })()}
              {activeView === 'dashboard' && (
                    <div className="sh-dashboard-grid sh-wall-gap grid grid-cols-1 items-start gap-3 md:grid-cols-[1fr_1.18fr] md:gap-4 lg:grid-cols-[1fr_1.48fr_1fr] lg:gap-4">
                      <div className="sh-left-col sh-wall-gap gap-3 md:gap-4">
                        <WeatherIsland
                          state={system}
                          liveMode={liveMode}
                          clockHm={clockHm}
                          clockSs={clockSs}
                          dateRo={dateRo}
                          isMeteoLive={themeId === 'meteo-live'}
                          onRefreshWeather={handleRefreshWeather}
                          onSelectWeatherScene={handleSelectWeatherScene}
                          className="order-1"
                        />
                        <BoilerIsland state={system} stale={dataStale} onEditAway={openAwayModal} className="order-2" />
                        <GasIsland
                          key={tenantDeviceKey}
                          state={system}
                          stale={dataStale}
                          deviceKey={tenantDeviceKey}
                          onOpenGasModal={() => setGasModalOpen(true)}
                          className="order-5"
                        />
                      </div>

                      <div className="sh-wall-gap order-4 flex min-w-0 flex-col gap-3 md:order-2 md:gap-4">
                        {system.zones.map((zone) => (
                          <ZoneCard
                            key={zone.id}
                            zone={zone}
                            outdoorTemp={system.weather.temp}
                            targetSource={zoneTargetSource}
                            expanded={expandedZoneId === zone.id}
                            boilerOn={system.boiler.on}
                            stale={dataStale}
                            noEffectActive={system.dtcs.some(
                              (d) =>
                                d.active &&
                                d.code === 'DTC-202' &&
                                (d.zoneId === zone.id || (d.freezeFrame ? d.freezeFrame.includes(zone.name) : false)),
                            )}
                            sensorAcquiring={
                              !zone.sensorOnline &&
                              !system.dtcs.some(
                                (d) =>
                                  d.active &&
                                  d.code === 'DTC-101' &&
                                  (d.zoneId === zone.id || (d.freezeFrame ? d.freezeFrame.includes(zone.name) : false)),
                              ) &&
                              (system.uptimeSec < Math.max(300, system.params.sensorTimeout || 900) ||
                                (otaLastSuccess !== null && Date.now() - otaLastSuccess.ts < 300_000))
                            }
                            historyLoading={!historyReady}
                            onToggleExpand={() =>
                              setExpandedZoneId((cur) => (cur === zone.id ? null : zone.id))
                            }
                            onSetTarget={(t) => handleSetZoneTarget(zone.id, t)}
                            onToggleEnabled={() => handleUpdateZoneConfig(zone.id, { enabled: !zone.enabled })}
                            onClearBoost={() => handleClearZoneBoost(zone.id)}
                            onResumeWindow={() => handleResumeWindow(zone.id)}
                          />
                        ))}
                      </div>

                      <div className="sh-right-col-span order-6 min-w-0 md:order-3 md:col-span-2 lg:col-span-1">
                        <RightColumn
                          state={system}
                          stale={dataStale}
                          historyLoading={!historyReady}
                          deviceKey={tenantDeviceKey}
                          cloudDeviceId={isCloudMode ? cloudSelectedId : null}
                          liveMode={liveMode}
                          liveFw={liveFw}
                          onClearEvents={handleClearEvents}
                          onOpenAssistant={() => setAssistantOpen(true)}
                          onContinueInChat={(prompt) => {
                            if (prompt) setAssistantDraft(prompt);
                            setAssistantOpen(true);
                          }}
                        />
                      </div>
                    </div>
              )}

              {activeView === 'schedule' && (
                <ScheduleView
                  state={system}
                  awayBusy={awayBusy}
                  readOnly={dataStale}
                  onToggleFlag={handleScheduleFlag}
                  onEditAway={openAwayModal}
                  onUpdateSchedule={handleUpdateSchedule}
                  onFactoryReset={handleScheduleFactoryReset}
                />
              )}

              {activeView === 'admin' && (
                liveMode && !authUnlocked && !isCloudMode ? (
                  <div className="mx-auto my-8 w-full max-w-xs">
                    <form
                      onSubmit={(e) => void handleAuthSubmit(e)}
                      className="sh-card sh-modal-in p-5"
                    >
                      <h2 className="text-base font-bold tracking-[-0.015em]">Acces Admin</h2>
                      <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                        Introdu parola de administrator. Se memorează doar pe acest dispozitiv.
                      </p>
                      <input
                        type="password"
                        autoFocus
                        autoComplete="current-password"
                        value={authPassInput}
                        onChange={(e) => setAuthPassInput(e.target.value)}
                        placeholder="Parolă Admin"
                        className="mt-3 min-h-[44px] w-full rounded-[12px] border px-3 py-2 text-sm font-semibold outline-none"
                        style={{ background: 'var(--elev)', borderColor: authError ? 'var(--danger)' : 'var(--border)', color: 'var(--fg)' }}
                      />
                      {authError && (
                        <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>
                          {authError}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={authBusy}
                        className="sh-spring-tap mt-4 min-h-[42px] w-full rounded-[12px] px-3 py-2 text-xs font-semibold disabled:opacity-50"
                        style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                      >
                        {authBusy ? 'Verific…' : 'Deblochează Admin'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowForgotHint((v) => !v)}
                        className="mt-3 w-full text-center text-[11px] font-medium underline opacity-75 hover:opacity-100"
                        style={{ color: 'var(--muted)' }}
                      >
                        Ai uitat parola?
                      </button>
                      {showForgotHint && (
                        <p
                          className="mt-2 rounded-[10px] border p-2.5 text-[11px] leading-relaxed"
                          style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
                        >
                          Ține apăsat butonul fizic <strong style={{ color: 'var(--fg)' }}>BOOT</strong> de pe controler timp de{' '}
                          <strong style={{ color: 'var(--fg)' }}>10 secunde</strong> (LED-ul clipește de 3 ori). Parola revine la{' '}
                          <code className="font-code font-bold" style={{ color: 'var(--fg)' }}>smarthome</code> fără să șteargă zonele sau programul.
                        </p>
                      )}
                    </form>
                  </div>
                ) : (
                <AdminView
                  state={system}
                  deviceKey={tenantDeviceKey}
                  liveMode={liveMode}
                  onUpdateParam={handleUpdateParam}
                  onToggleWindowGuard={() => handleScheduleFlag('windowGuard')}
                  onResetSafetyParams={handleResetSafetyParams}
                  onSetLocation={(coords) => {
                    const trimmed = coords.trim();
                    setSystem((prev) => ({
                      ...prev,
                      weather: { ...prev.weather, coords: trimmed },
                    }));
                    if (liveMode) {
                      invalidateWeatherCache();
                      void apiPost('api/setup/location', { coords: trimmed })
                        .then(() => {
                          showToast(`Locație meteo salvată (${trimmed}).`);
                          triggerLiveRefresh(true);
                        })
                        .catch((err) => showToast(err instanceof Error ? err.message : 'Format invalid: folosește lat,lon'));
                    } else {
                      showToast(`Locație simulată: ${trimmed}`);
                    }
                  }}
                  onImportConfig={handleImportConfig}
                  onSetSimSpeed={(sp) => setSystem((prev) => ({ ...prev, simSpeed: sp }))}
                  onInjectWindow={handleInjectWindow}
                  onInjectSensorFault={handleInjectSensorFault}
                  onInjectFrostTest={handleInjectFrostTest}
                  onToggleAutoMode={handleToggleAutoMode}
                  onManualBoilerToggle={handleManualBoilerToggle}
                  onManualRelayToggle={handleManualRelayToggle}
                  onScanBle={handleScanBle}
                  onStopBleScan={handleStopBleScan}
                  onRebootBoard={handleRebootBoard}
                  deletingZoneId={deletingZoneId}
                  onSetBoardRelayCount={handleSetBoardRelayCount}
                  onAddZone={handleAddZone}
                  onRemoveZone={handleRemoveZone}
                  onUpdateZoneConfig={handleUpdateZoneConfig}
                  onSwapZoneRelays={handleSwapZoneRelays}
                  onRunTpiLearningCycle={handleRunTpiLearningCycle}
                  onSelectAlgoZone={(zid) => {
                    if (liveMode) triggerLiveRefresh(false, zid, true);
                  }}
                  onLogout={!isCloudMode ? handleLogout : undefined}
                  onChangeAdminPassword={handleChangeAdminPassword}
                  otaStatus={
                    otaStatus && isCloudMode && otaStatus.state === 'downloading' && otaStatus.progressPct === 0
                      ? {
                          ...otaStatus,
                          progressPct:
                            otaElapsedSec <= 5
                              ? Math.min(14, 4 + otaElapsedSec * 2)
                              : otaElapsedSec < 48
                                ? Math.min(89, Math.round(14 + ((otaElapsedSec - 5) / 43) * 75))
                                : 95,
                        }
                      : otaStatus
                  }
                  onOtaCheck={handleOtaCheck}
                  onOtaPull={handleOtaPull}
                  otaCheckBusy={otaCheckBusy}
                  otaInstallingPending={Boolean(otaAutoPullRef.current?.active)}
                  onOtaToggleEnabled={handleOtaToggleEnabled}
                  onOtaToggleAutoInstall={handleOtaToggleAutoInstall}
                  isCloudMode={isCloudMode}
                  canManageDevice={
                    !isCloudMode ||
                    ['owner', 'installer'].includes(
                      cloudDevices.find((d) => d.id === cloudSelectedId)?.role ?? 'member',
                    )
                  }
                  cloudDeviceId={isCloudMode ? cloudSelectedId : null}
                  cloudOffline={Boolean(isCloudMode && cloudDevices.find((d) => d.id === cloudSelectedId)?.online === false)}
                  linkOffline={dataStale}
                  onRetryParams={() => triggerLiveRefresh(true)}
                  localCloudStatus={localCloudStatus}
                  themeId={themeId}
                  onThemeChange={setThemeId}
                  onCloudPair={handleLocalCloudPair}
                  onCloudUnpair={handleLocalCloudUnpair}
                  onOpenGuide={openGuide}
                  deviceDisplayName={
                    isCloudMode
                      ? (cloudDevices.find((d) => d.id === cloudSelectedId)?.name ?? '')
                      : (system.deviceName ?? '')
                  }
                  onRenameDevice={async (newName: string) => {
                    const trimmed = newName.trim();
                    if (!trimmed) return false;
                    if (isCloudMode) {
                      const devId = cloudSelectedId;
                      if (!devId) return false;
                      try {
                        const updated = await cloudRenameDevice(devId, trimmed);
                        setCloudDevices((prev) =>
                          prev.map((d) => (d.id === devId ? { ...d, name: updated.name } : d)),
                        );
                        setSystem((prev) => ({ ...prev, deviceName: updated.name }));
                        // Mirror rename onto the ESP32 NVS for 1:1 LAN<->Cloud parity
                        void apiPost('api/config/system', { deviceName: updated.name }).catch(() => {});
                        showToast(`Nume actualizat: ${updated.name}`);
                        return true;
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Eroare la redenumire.');
                        return false;
                      }
                    }
                    if (!liveMode) {
                      setSystem((prev) => ({ ...prev, deviceName: trimmed }));
                      showToast(`Nume simulat: ${trimmed}`);
                      return true;
                    }
                    try {
                      await apiPost('api/config/system', { deviceName: trimmed });
                      setSystem((prev) => ({ ...prev, deviceName: trimmed }));
                      showToast(`Nume salvat: ${trimmed}`);
                      return true;
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Eroare la salvarea numelui.');
                      return false;
                    }
                  }}
                />
                )
              )}
            </>
          )}
        </main>

        {/* Quiet, hairline footer (never competes with primary dashboard) */}
        {showDashboardChrome && (
          <footer
            className="sh-wall-footer mx-auto mt-1 hidden w-full max-w-[1440px] flex-col items-center justify-between gap-1 border-t px-4 py-2 text-center text-[11px] md:flex md:flex-row md:text-left"
            style={{ color: 'var(--muted)', borderColor: 'var(--border)' }}
          >
            <div className="font-mono-tabular flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 md:justify-start">
              <span className="whitespace-nowrap font-semibold" style={{ color: 'var(--fg)', opacity: 0.78 }}>
                FW v{liveFw ?? system.firmwareVersion}
              </span>
              <span className="whitespace-nowrap">UI v{APP_UI_LABEL}</span>
              <span className="whitespace-nowrap">
                {isCloudMode
                  ? cloudDevices.find((d) => d.id === cloudSelectedId)?.supportsCommands
                    ? 'Cloud Conectat'
                    : 'Cloud (Doar citire)'
                  : liveMode
                    ? 'Local Conectat'
                    : `Simulator ×${system.simSpeed}`}
              </span>
            </div>
            <div className="opacity-80">
              Controler încălzire ({system.zones.length} {system.zones.length === 1 ? 'zonă' : 'zone'})
            </div>
          </footer>
        )}

        {/* LAYER 2: iOS 26 Floating Liquid Glass Bottom Tab Bar (Mobile Portrait) */}
        {showDashboardChrome && (
          <MobileTabBar
            activeView={activeView}
            awayActive={system.schedule.away}
            onViewChange={setActiveView}
          />
        )}
      </div>

      {/* Modals, AI Drawer & Toast rendered outside zoomed dashboard shell for full native touch sizing */}
      <GasReadingModal
          open={gasModalOpen}
          gas={system.gas}
          onClose={() => setGasModalOpen(false)}
          onSubmit={handleGasReadingSubmit}
        />

        {awayModalOpen && (
          <AwayModal
            open
            dialogRef={awayDialogRef}
            zones={system.zones}
            awayTempDraft={awayTempDraft}
            setAwayTempDraft={setAwayTempDraft}
            awayPerRoomDraft={awayPerRoomDraft}
            setAwayPerRoomDraft={setAwayPerRoomDraft}
            awayPerZoneDraft={awayPerZoneDraft}
            setAwayPerZoneDraft={setAwayPerZoneDraft}
            awayNoReturnDate={awayNoReturnDate}
            setAwayNoReturnDate={setAwayNoReturnDate}
            awayReturnLocal={awayReturnLocal}
            setAwayReturnLocal={setAwayReturnLocal}
            awayBusy={awayBusy}
            isAwayActive={system.schedule.away}
            onClose={() => setAwayModalOpen(false)}
            onActivate={handleActivateAway}
            onDeactivate={handleDeactivateAway}
          />
        )}

        {!IS_ESP32_LITE && (
          <UserGuideModal
            open={guideOpen}
            onClose={() => setGuideOpen(false)}
            isCloudMode={isCloudMode}
          />
        )}

        <LanAuthModal
          open={authModalOpen}
          authPassInput={authPassInput}
          setAuthPassInput={setAuthPassInput}
          authError={authError}
          authBusy={authBusy}
          showForgotHint={showForgotHint}
          setShowForgotHint={setShowForgotHint}
          onSubmit={(e) => void handleAuthSubmit(e)}
          onCancel={() => {
            setAuthModalOpen(false);
            setAuthPassInput('');
            setAuthError(null);
            setShowForgotHint(false);
            const queue = pendingAuthQueueRef.current.splice(0);
            queue.forEach((item) => item.cancel?.());
          }}
        />

        {!IS_ESP32_LITE && showDashboardChrome && (
          <AssistantDrawer
            key={tenantDeviceKey}
            storageKey={tenantDeviceKey}
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            toolContext={assistantToolContext}
            onVoiceActiveChange={setVoiceActive}
            initialDraft={assistantDraft}
            onInitialDraftConsumed={() => setAssistantDraft(null)}
          />
        )}

        {/* LAYER 2: Floating Liquid Glass Toast Notification */}
        {(toast || (liveMode && syncPhase !== 'idle')) && (() => {
          const isToast = Boolean(toast);
          const msg = toast
            ? toast.msg
            : syncPhase === 'saving'
              ? pendingWrites > 1
                ? `Se salvează modificările (${pendingWrites})…`
                : 'Se salvează…'
              : 'Salvat';
          const isErr = isToast && /eroare|eșuat|nu pot|invalid|expirat|refuz|blocat/i.test(msg);
          const isOk =
            (!isToast && syncPhase === 'saved') ||
            (isToast && /salvat|actualizat|succes|activat|instalat|confirmat|asociat|oprită în siguranță/i.test(msg));
          const accent = isErr ? 'var(--danger)' : isOk ? 'var(--ok)' : 'var(--tint)';
          return (
            <div
              key={toast ? `t-${toast.id}` : `s-${syncPhase}`}
              role="status"
              aria-live="polite"
              data-testid="status-toast-card"
              className="sh-toast-card fixed inset-x-3 bottom-[76px] z-50 mx-auto flex max-w-[420px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold shadow-xl backdrop-blur-xl md:inset-x-auto md:right-5 md:bottom-5 md:mx-0 md:w-[360px]"
              style={{
                background: 'color-mix(in srgb, var(--surface) 92%, transparent)',
                borderColor: `color-mix(in srgb, ${accent} 45%, var(--border))`,
                color: 'var(--fg)',
              }}
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                style={{
                  background: `color-mix(in srgb, ${accent} 16%, transparent)`,
                  color: accent,
                }}
                aria-hidden="true"
              >
                {!isToast && syncPhase === 'saving' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isErr ? (
                  <AlertTriangle className="h-3.5 w-3.5" />
                ) : isOk ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Info className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1 leading-snug">{msg}</span>
              {isToast && (
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  aria-label="Închide notificarea"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--elev)]"
                  style={{ color: 'var(--muted)' }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })()}
      {liveMode && otaModalPhase !== 'none' && !otaModalMinimized && otaStatus && (() => {
        const disp = resolveOtaDisplay(otaStatus);
        const activeBoardName = isCloudMode
          ? (cloudDevices.find((d) => d.id === cloudSelectedId)?.name ?? 'Placă')
          : 'Controller local';
        const activeCloudOnline =
          !isCloudMode || (cloudDevices.find((d) => d.id === cloudSelectedId)?.online ?? true);
        const cloudRebooting =
          isCloudMode &&
          otaStatus.state === 'downloading' &&
          otaStatus.progressPct === 0 &&
          (!activeCloudOnline || otaElapsedSec >= 48);
        const estCloudPct =
          otaElapsedSec <= 5
            ? Math.min(14, 4 + otaElapsedSec * 2)
            : otaElapsedSec < 48
              ? Math.min(89, Math.round(14 + ((otaElapsedSec - 5) / 43) * 75))
              : 95;
        const isCloudEst =
          isCloudMode && otaStatus.state === 'downloading' && otaStatus.progressPct === 0;
        return (
          <OtaInstallModal
            open
            boardName={activeBoardName}
            fromVersion={otaFromVerRef.current || otaStatus.currentVersion}
            targetVersion={otaModalTargetVerRef.current || disp.targetVersion || otaStatus.latestVersion || otaStatus.currentVersion}
            phase={otaModalPhase}
            otaState={otaStatus.state}
            progressPct={isCloudEst ? estCloudPct : otaStatus.progressPct}
            isCloudEst={isCloudEst}
            cloudRebooting={cloudRebooting}
            elapsedSec={otaElapsedSec}
            totalSec={otaModalTotalSec}
            sawBoilerWait={otaSawBoilerWait}
            boilerOn={system.boiler.on}
            quietReason={otaStatus.quietReason || ''}
            errorText={otaStatus.lastError ? friendlyOtaError(otaStatus.lastError) : 'Actualizarea nu a putut fi finalizată.'}
            releaseNotes={otaModalNotesRef.current || disp.releaseNotes || ''}
            onMinimize={() => setOtaModalMinimized(true)}
            onCloseDone={() => {
              setOtaModalPhase('none');
              setOtaModalMinimized(false);
            }}
            onRetry={handleOtaPull}
          />
        );
      })()}
    </div>
  );
};

export default App;

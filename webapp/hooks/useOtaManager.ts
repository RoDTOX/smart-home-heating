import { useEffect, useRef, useState } from 'react';
import {
  fetchOtaStatus,
  friendlyOtaError,
  resolveOtaDisplay,
  setOtaConfig,
  triggerOtaCheck,
  triggerOtaPull,
  type OtaPullStatus,
} from '../engine/esp32Api';
import type { OtaModalPhase } from '../components/OtaInstallModal';

export interface UseOtaManagerParams {
  liveMode: boolean;
  isCloudMode: boolean;
  cloudSelectedId: string | null;
  boilerOn: boolean;
  livePullRef: React.MutableRefObject<(forceHeavy?: boolean) => Promise<void>>;
  showToast: (msg: string) => void;
}

export function useOtaManager({
  liveMode,
  isCloudMode,
  cloudSelectedId,
  boilerOn,
  livePullRef,
  showToast,
}: UseOtaManagerParams) {
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const [otaStatus, setOtaStatus] = useState<OtaPullStatus | null>(null);
  const [otaDismissedVer, setOtaDismissedVer] = useState<string | null>(null);
  const [otaNotesOpen, setOtaNotesOpen] = useState<boolean>(false);
  const [otaLastSuccess, setOtaLastSuccess] = useState<{ fromVer: string; toVer: string; ts: number } | null>(null);
  const otaAutoPullRef = useRef<{ active: boolean; targetVer: string; startedAt: number } | null>(null);
  const otaWasInstallingRef = useRef<string | null>(null);
  const otaFromVerRef = useRef<string>('');
  const otaInstallStartedAtRef = useRef<number>(0);
  const [otaElapsedSec, setOtaElapsedSec] = useState(0);
  const [otaCheckBusy, setOtaCheckBusy] = useState(false);
  const otaManualCheckRef = useRef<{ startedAt: number } | null>(null);
  const [otaModalPhase, setOtaModalPhase] = useState<OtaModalPhase>('none');
  const [otaModalMinimized, setOtaModalMinimized] = useState(false);
  const [otaModalTotalSec, setOtaModalTotalSec] = useState(0);
  const otaModalStartMsRef = useRef<number>(0);
  const otaModalTargetVerRef = useRef<string>('');
  const otaModalNotesRef = useRef<string>('');
  const [otaSawBoilerWait, setOtaSawBoilerWait] = useState<boolean>(false);

  // Reset OTA UI state when switching Cloud board or mode
  useEffect(() => {
    setOtaStatus(null);
    setOtaDismissedVer(null);
    setOtaNotesOpen(false);
    otaAutoPullRef.current = null;
    otaWasInstallingRef.current = null;
    otaManualCheckRef.current = null;
    setOtaCheckBusy(false);
    setOtaModalPhase('none');
    setOtaModalMinimized(false);
    setOtaModalTotalSec(0);
    setOtaSawBoilerWait(false);
    otaModalTargetVerRef.current = '';
    otaModalNotesRef.current = '';
  }, [isCloudMode, cloudSelectedId]);

  const otaBusy =
    otaCheckBusy ||
    otaStatus?.state === 'checking' ||
    otaStatus?.state === 'downloading' ||
    otaStatus?.state === 'waiting_boiler_off' ||
    otaStatus?.state === 'rebooting' ||
    Boolean(otaAutoPullRef.current?.active);

  useEffect(() => {
    if (!liveMode) return;
    let cancelled = false;
    const loadOta = async () => {
      try {
        const st = await fetchOtaStatus();
        if (cancelled) return;
        if (otaAutoPullRef.current?.active) {
          const elapsedMs = Date.now() - otaAutoPullRef.current.startedAt;
          if (elapsedMs > 35000) {
            otaAutoPullRef.current = null;
            setOtaStatus(st);
            showToastRef.current('Verificarea actualizării a expirat. Reîncearcă.');
          } else if (st.state === 'checking' || (st.state === 'idle' && elapsedMs < 3500 && st.lastCheckSecAgo > 10)) {
            setOtaStatus({ ...st, state: 'checking', lastError: '' });
          } else {
            otaAutoPullRef.current = null;
            if (st.state === 'error') {
              setOtaStatus(st);
              setOtaModalPhase('error');
            } else if (st.updateAvailable || st.uiOnlyUpdate) {
              const nextTarget =
                st.uiOnlyUpdate && st.latestUiVersion
                  ? st.latestUiVersion
                  : st.hubLatestUiVersion && (!st.latestVersion || st.latestVersion === st.currentVersion)
                    ? st.hubLatestUiVersion
                    : st.latestVersion || st.latestUiVersion || 'nouă';
              otaWasInstallingRef.current = nextTarget;
              if (!otaModalTargetVerRef.current || st.uiOnlyUpdate) {
                otaModalTargetVerRef.current = nextTarget;
              }
              otaModalNotesRef.current = otaModalNotesRef.current || st.hubReleaseNotes || st.releaseNotes;
              otaInstallStartedAtRef.current = Date.now();
              setOtaElapsedSec(0);
              const preWait = Boolean(!st.canStartOta || st.quietReason);
              if (preWait) setOtaSawBoilerWait(true);
              setOtaStatus({ ...st, state: preWait ? 'waiting_boiler_off' : 'downloading', progressPct: 0, lastError: '' });
              void triggerOtaPull()
                .then((res) => {
                  if (res.state === 'waiting_boiler_off') setOtaSawBoilerWait(true);
                  const nextState =
                    res.state === 'waiting_boiler_off' ? 'waiting_boiler_off' : 'downloading';
                  setOtaStatus((prev) =>
                    prev ? { ...prev, state: nextState, progressPct: 0, lastError: '' } : prev,
                  );
                })
                .catch((err) => {
                  otaWasInstallingRef.current = null;
                  setOtaStatus((prev) =>
                    prev
                      ? { ...prev, state: 'error', lastError: err instanceof Error ? err.message : 'Nu pot porni actualizarea acum.' }
                      : prev,
                  );
                  setOtaModalPhase('error');
                });
            } else {
              setOtaStatus(st);
              setOtaModalPhase('none');
              showToastRef.current('Placa este deja la ultima versiune.');
            }
          }
          return;
        }
        if (otaManualCheckRef.current) {
          const elapsedMs = Date.now() - otaManualCheckRef.current.startedAt;
          if (
            elapsedMs <= 25000 &&
            (st.state === 'checking' || (st.state === 'idle' && elapsedMs < 3000 && st.lastCheckSecAgo > 10))
          ) {
            setOtaStatus({ ...st, state: 'checking', lastError: '' });
            return;
          }
          otaManualCheckRef.current = null;
          setOtaCheckBusy(false);
          setOtaStatus(st);
          if (st.state === 'error') {
            showToastRef.current(`Eroare verificare: ${friendlyOtaError(st.lastError)}`);
          } else {
            const disp = resolveOtaDisplay(st);
            if (disp.hasUpdate || st.uiOnlyUpdate) {
              const ver = disp.targetVersion || st.latestUiVersion || st.latestVersion || 'nouă';
              showToastRef.current(`Actualizare disponibilă: v${ver}`);
            } else {
              const uiPart = st.uiVersion && st.uiVersion !== 'unknown' ? ` · ui-${st.uiVersion}` : '';
              showToastRef.current(`Placa este la zi (fw-${st.currentVersion}${uiPart}).`);
            }
          }
          return;
        }
        if (st.state === 'waiting_boiler_off') {
          setOtaSawBoilerWait(true);
        }
        if (
          st.state === 'waiting_boiler_off' ||
          st.state === 'downloading' ||
          st.state === 'rebooting'
        ) {
          if (!otaModalTargetVerRef.current) {
            otaModalTargetVerRef.current =
              st.uiOnlyUpdate && st.latestUiVersion
                ? st.latestUiVersion
                : st.latestVersion || st.latestUiVersion || st.currentVersion;
          }
          if (!otaModalNotesRef.current && (st.hubReleaseNotes || st.releaseNotes)) {
            otaModalNotesRef.current = st.hubReleaseNotes || st.releaseNotes;
          }
          if (!otaModalStartMsRef.current) {
            otaModalStartMsRef.current = Date.now();
          }
          setOtaModalPhase((prev) => (prev === 'none' ? 'installing' : prev));
        }
        if (otaWasInstallingRef.current) {
          const elapsedSec = otaInstallStartedAtRef.current
            ? Math.floor((Date.now() - otaInstallStartedAtRef.current) / 1000)
            : 0;
          if (st.state === 'error') {
            otaWasInstallingRef.current = null;
            setOtaStatus(st);
            setOtaModalPhase('error');
            return;
          }
          if (st.state === 'idle' && !resolveOtaDisplay(st).hasUpdate && !st.uiOnlyUpdate) {
            const devKey = isCloudMode && cloudSelectedId ? cloudSelectedId : 'lan';
            const finalVer = otaModalTargetVerRef.current || st.uiVersion || st.currentVersion;
            const info = {
              fromVer: otaFromVerRef.current || st.currentVersion,
              toVer: finalVer,
              ts: Date.now(),
            };
            const durSec = otaModalStartMsRef.current
              ? Math.max(1, Math.round((Date.now() - otaModalStartMsRef.current) / 1000))
              : 0;
            otaModalTargetVerRef.current = finalVer;
            otaWasInstallingRef.current = null;
            otaFromVerRef.current = '';
            setOtaModalTotalSec(durSec);
            setOtaStatus(st);
            setOtaLastSuccess(info);
            setOtaModalPhase('loading_live');
            setOtaModalMinimized(false);
            void livePullRef.current(true).finally(() => {
              setTimeout(() => {
                setOtaModalPhase((prev) => (prev === 'loading_live' ? 'done' : prev));
              }, 900);
            });
            try {
              localStorage.setItem(`sh_ota_last_success:${devKey}`, JSON.stringify(info));
            } catch {
              // ignore storage errors
            }
            return;
          }
          if (st.state === 'idle' && elapsedSec < 150) {
            setOtaStatus((prev) =>
              prev
                ? {
                    ...st,
                    state: prev.state === 'waiting_boiler_off' ? 'waiting_boiler_off' : 'downloading',
                    progressPct: Math.max(prev.progressPct, st.progressPct),
                    lastError: '',
                  }
                : { ...st, state: 'downloading', lastError: '' },
            );
            return;
          }
          if (st.state === 'idle' && elapsedSec >= 150) {
            otaWasInstallingRef.current = null;
            setOtaStatus(st);
            setOtaModalPhase('error');
            return;
          }
        }
        setOtaStatus(st);
      } catch {
        // ignore transient network errors during reboot/offline
      }
    };
    if (!otaBusy) {
      void loadOta();
      const idleId = setInterval(() => void loadOta(), 30_000);
      const onVis = () => {
        if (document.visibilityState === 'visible') void loadOta();
      };
      document.addEventListener('visibilitychange', onVis);
      return () => {
        cancelled = true;
        clearInterval(idleId);
        document.removeEventListener('visibilitychange', onVis);
      };
    }
    const id = setInterval(() => void loadOta(), 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [liveMode, otaBusy, isCloudMode, cloudSelectedId, livePullRef]);

  useEffect(() => {
    const devKey = isCloudMode && cloudSelectedId ? cloudSelectedId : 'lan';
    const lsKey = `sh_ota_phase_ts:${devKey}`;
    if (!otaStatus) return;
    const stateName = otaStatus.state;
    if (!otaBusy) {
      otaInstallStartedAtRef.current = 0;
      setOtaElapsedSec(0);
      try {
        localStorage.removeItem(lsKey);
      } catch {
        // ignore storage errors
      }
      return;
    }
    let startedAt = otaInstallStartedAtRef.current;
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { state?: string; ts?: number };
        const now = Date.now();
        if (
          parsed.state === stateName &&
          typeof parsed.ts === 'number' &&
          parsed.ts > 1_000_000_000_000 &&
          parsed.ts <= now
        ) {
          startedAt = parsed.ts;
        } else {
          startedAt = now;
        }
      } else if (!startedAt || startedAt < 1_000_000_000_000) {
        startedAt = Date.now();
      }
      localStorage.setItem(lsKey, JSON.stringify({ state: stateName, ts: startedAt }));
    } catch {
      if (!startedAt || startedAt < 1_000_000_000_000) startedAt = Date.now();
    }
    otaInstallStartedAtRef.current = startedAt;
    const phaseStart = startedAt;
    setOtaElapsedSec(Math.max(0, Math.floor((Date.now() - phaseStart) / 1000)));
    const tick = setInterval(() => {
      const ts = otaInstallStartedAtRef.current;
      if (!ts || ts < 1_000_000_000_000) {
        setOtaElapsedSec(0);
        return;
      }
      setOtaElapsedSec(Math.max(0, Math.floor((Date.now() - ts) / 1000)));
    }, 1000);
    return () => clearInterval(tick);
  }, [otaBusy, otaStatus?.state, isCloudMode, cloudSelectedId]);

  useEffect(() => {
    const devKey = isCloudMode && cloudSelectedId ? cloudSelectedId : 'lan';
    const lsKey = `sh_ota_last_success:${devKey}`;
    try {
      const raw = localStorage.getItem(lsKey);
      if (!raw) {
        setOtaLastSuccess(null);
        return;
      }
      const parsed = JSON.parse(raw) as { fromVer?: string; toVer?: string; ts?: number };
      if (
        typeof parsed.toVer === 'string' &&
        typeof parsed.ts === 'number' &&
        Date.now() - parsed.ts < 86_400_000 &&
        parsed.ts <= Date.now()
      ) {
        setOtaLastSuccess({
          fromVer: typeof parsed.fromVer === 'string' ? parsed.fromVer : parsed.toVer,
          toVer: parsed.toVer,
          ts: parsed.ts,
        });
      } else {
        localStorage.removeItem(lsKey);
        setOtaLastSuccess(null);
      }
    } catch {
      setOtaLastSuccess(null);
    }
  }, [isCloudMode, cloudSelectedId]);

  const handleOtaCheck = () => {
    if (!liveMode) return;
    otaManualCheckRef.current = { startedAt: Date.now() };
    setOtaCheckBusy(true);
    setOtaStatus((prev) => (prev ? { ...prev, state: 'checking', lastError: '' } : prev));
    void triggerOtaCheck()
      .then(() => {
        void fetchOtaStatus()
          .then((st) => {
            if (!st) return;
            const startedAt = otaManualCheckRef.current?.startedAt ?? 0;
            const stillWaiting =
              Boolean(otaManualCheckRef.current) &&
              st.state === 'idle' &&
              st.lastCheckSecAgo > 10 &&
              Date.now() - startedAt < 2500;
            setOtaStatus(stillWaiting ? { ...st, state: 'checking', lastError: '' } : st);
          })
          .catch(() => {
            // polling loop retries
          });
      })
      .catch((err) => {
        otaManualCheckRef.current = null;
        setOtaCheckBusy(false);
        setOtaStatus((prev) => (prev ? { ...prev, state: 'idle' } : prev));
        showToast(err instanceof Error ? err.message : 'Eroare verificare actualizare.');
      });
  };

  const handleOtaPull = () => {
    if (!liveMode) return;
    const disp = resolveOtaDisplay(otaStatus);
    otaModalTargetVerRef.current = disp.targetVersion || otaStatus?.latestVersion || 'nouă';
    otaFromVerRef.current = otaStatus?.currentVersion || '';
    otaModalNotesRef.current = disp.releaseNotes || otaStatus?.hubReleaseNotes || otaStatus?.releaseNotes || '';
    setOtaSawBoilerWait(Boolean(boilerOn || (otaStatus && (!otaStatus.canStartOta || otaStatus.quietReason))));
    otaModalStartMsRef.current = Date.now();
    setOtaModalTotalSec(0);
    setOtaModalMinimized(false);
    setOtaModalPhase('installing');
    if (disp.needsRefreshBeforePull) {
      otaAutoPullRef.current = {
        active: true,
        targetVer: disp.targetVersion,
        startedAt: Date.now(),
      };
      setOtaStatus((prev) =>
        prev ? { ...prev, state: 'checking', progressPct: 0, lastError: '' } : prev,
      );
      void triggerOtaCheck().catch((err) => {
        otaAutoPullRef.current = null;
        setOtaStatus((prev) =>
          prev
            ? { ...prev, state: 'error', lastError: err instanceof Error ? err.message : 'Eroare verificare actualizare.' }
            : prev,
        );
        setOtaModalPhase('error');
      });
      return;
    }
    otaWasInstallingRef.current = disp.targetVersion || otaStatus?.latestVersion || 'nouă';
    otaInstallStartedAtRef.current = Date.now();
    setOtaElapsedSec(0);
    setOtaStatus((prev) =>
      prev ? { ...prev, state: 'downloading', progressPct: 0, lastError: '' } : prev,
    );
    void triggerOtaPull()
      .then((res) => {
        if (res.state === 'waiting_boiler_off') setOtaSawBoilerWait(true);
        const nextState = res.state === 'waiting_boiler_off' ? 'waiting_boiler_off' : 'downloading';
        setOtaStatus((prev) =>
          prev ? { ...prev, state: nextState, progressPct: 0, lastError: '' } : prev,
        );
      })
      .catch((err) => {
        otaWasInstallingRef.current = null;
        setOtaStatus((prev) =>
          prev
            ? { ...prev, state: 'error', lastError: err instanceof Error ? err.message : 'Nu pot porni actualizarea acum.' }
            : prev,
        );
        setOtaModalPhase('error');
      });
  };

  const handleOtaToggleEnabled = (enabled: boolean) => {
    if (!liveMode) return;
    void setOtaConfig(enabled, undefined, otaStatus?.autoInstall)
      .then((st) => {
        setOtaStatus(st);
        showToast(
          enabled
            ? 'Verificare automată a actualizărilor activată (1x/zi).'
            : 'Mod 100% local activat (fără verificări automate).',
        );
      })
      .catch((err) => showToast(err instanceof Error ? err.message : 'Eroare salvare configurare actualizări.'));
  };

  const handleOtaToggleAutoInstall = (autoInstall: boolean) => {
    if (!liveMode) return;
    void setOtaConfig(otaStatus?.checkEnabled ?? true, undefined, autoInstall)
      .then((st) => {
        setOtaStatus(st);
        showToast(
          autoInstall
            ? 'Instalare automată activată (FW & UI, când centrala e oprită).'
            : 'Instalare automată dezactivată (doar manual).',
        );
      })
      .catch((err) => showToast(err instanceof Error ? err.message : 'Eroare salvare configurare actualizări.'));
  };

  return {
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
  };
}

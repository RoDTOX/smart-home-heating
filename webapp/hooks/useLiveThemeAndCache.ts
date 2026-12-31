import { useEffect, useState } from 'react';
import { applyThemeTokens, THEMES, type ThemeId } from '../engine/themes';
import type { HeatingSystemState } from '../engine/types';

export const LIVE_CACHE_KEY = 'shh-live-cache-v2';
export const LIVE_CACHE_TTL_MS = 2 * 60 * 1000;

export function loadSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem('shh-theme') as ThemeId | null;
    if (raw && THEMES[raw]) return raw;
  } catch {
    // ignore storage errors
  }
  return 'smartiva-glass';
}

export function loadCachedLiveState(): HeatingSystemState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LIVE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; state?: HeatingSystemState };
    if (!parsed?.savedAt || Date.now() - parsed.savedAt > LIVE_CACHE_TTL_MS) return null;
    if (!parsed.state || !Array.isArray(parsed.state.zones) || parsed.state.zones.length === 0) return null;
    return { ...parsed.state, paramsLoaded: false };
  } catch {
    return null;
  }
}

export function saveCachedLiveState(state: HeatingSystemState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), state }));
  } catch {
    // ignore storage quota errors
  }
}

// Smooth 1 Hz client-side interpolation for live countdowns/elapsed timers between 5s ESP32 syncs
export function tickLiveTimers1s(prev: HeatingSystemState): HeatingSystemState {
  const b = prev.boiler;
  const boiler = {
    ...b,
    interlockRemainingSec: b.interlockRemainingSec > 0 ? b.interlockRemainingSec - 1 : 0,
    antiCycleRemainingSec: b.antiCycleRemainingSec > 0 ? b.antiCycleRemainingSec - 1 : 0,
    overrunRemainingSec: b.overrunRemainingSec > 0 ? b.overrunRemainingSec - 1 : 0,
    currentBurnSec: b.on ? b.currentBurnSec + 1 : 0,
    todaySec: b.on ? b.todaySec + 1 : b.todaySec,
  };
  let zonesChanged = false;
  const zones = prev.zones.map((z) => {
    const nextWin = z.windowPauseRemainingSec > 0 ? z.windowPauseRemainingSec - 1 : 0;
    const nextElap =
      z.tpiCycleElapsedSec !== undefined && z.tpiCycleElapsedSec < 3600
        ? z.tpiCycleElapsedSec + 1
        : z.tpiCycleElapsedSec;
    if (nextWin !== z.windowPauseRemainingSec || nextElap !== z.tpiCycleElapsedSec) {
      zonesChanged = true;
      return { ...z, windowPauseRemainingSec: nextWin, tpiCycleElapsedSec: nextElap };
    }
    return z;
  });
  return { ...prev, boiler, zones: zonesChanged ? zones : prev.zones };
}

export function useThemeSync(): [ThemeId, React.Dispatch<React.SetStateAction<ThemeId>>] {
  const [themeId, setThemeId] = useState<ThemeId>(loadSavedTheme);

  useEffect(() => {
    applyThemeTokens(themeId);
    try {
      localStorage.setItem('shh-theme', themeId);
    } catch {
      // ignore storage errors
    }
  }, [themeId]);

  return [themeId, setThemeId];
}

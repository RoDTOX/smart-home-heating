import type {
  AlgoCyclePoint,
  DtcItem,
  GlobalHistoryPoint,
  HeatingSystemState,
  ZoneHistoryPoint,
  ZoneState,
} from './types';
import { createLiveSeedState } from './liveSeed';

export * from './paramsSpec';
export * from './tpiMath';
export * from './scheduleLogic';
export * from './configTransfer';
export * from './liveSeed';

export function generateZoneHistory24h(
  _currentTemp: number,
  _targetTemp: number,
  _phaseShift: number,
  _currentlyHeating: boolean,
): ZoneHistoryPoint[] {
  return [];
}

export function generateHistory5d(_zones: ZoneState[]): GlobalHistoryPoint[] {
  return [];
}

export function createInitialSystemState(): HeatingSystemState {
  return createLiveSeedState();
}

export function rebuildDtcs(_zones: ZoneState[], prevDtcs: DtcItem[]): DtcItem[] {
  return prevDtcs;
}

export function tickSystemState(state: HeatingSystemState, _dtSec: number): HeatingSystemState {
  return state;
}

export function executeConsoleCommand(
  state: HeatingSystemState,
  _rawCmd: string,
): { lines: string[]; state: HeatingSystemState } {
  return { lines: [], state };
}

export function runZoneTpiLearningCycle(
  state: HeatingSystemState,
  _zoneId: number,
): { state: HeatingSystemState; point: AlgoCyclePoint | null } {
  return { state, point: null };
}

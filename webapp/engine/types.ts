export type ZoneControlMode = 'valve' | 'monitor' | 'bypass';

export type ZoneStateCode =
  | 'FROST'
  | 'DISABLED'
  | 'FAULT'
  | 'ACQUIRING'
  | 'WINDOW'
  | 'HEATING'
  | 'MONITOR'
  | 'IDLE';

export type ScheduleLevelName = 'day' | 'night' | 'away';

export type ScheduleMode = '5+2' | 'daily' | '7days' | 'constant';

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Luni .. 6 = Duminică

export interface ScheduleMoment {
  id: 'P1' | 'P2' | 'P3' | 'P4';
  name: string;
  time: string; // HH:MM
  temps: Record<number, number>; // zoneId -> target C
}

export interface ZoneHistoryPoint {
  hourLabel: string;
  temp: number;
  target: number;
  outdoor: number;
  valve: number; // 0..1 duty proportion
  humidity?: number; // 1..100 %RH (recorded by sh-hub)
  boilerDuty?: number; // 0..1 boiler firing proportion in this hour
  slotsCount?: number;
  minutesOn?: number;
  boilerMinutesOn?: number;
  elapsedMinutes?: number;
  isPartialHour?: boolean;
}

export interface ZoneState {
  id: number;
  key: string;
  name: string;
  shortName: string;
  relayLabel: string;
  relayPin: number;
  controlMode?: ZoneControlMode;
  bypassNeedsPump?: boolean;
  circuits: number;
  sensorName: string;
  sensorMac: string;
  enabled: boolean;
  currentTemp: number;
  humidity: number;
  targetTemp: number;
  scheduleTarget: number;
  isBoost: boolean;
  tempOffset: number;
  sensorOnline: boolean;
  sensorAgeSec: number;
  windowOpen: boolean;
  windowDetected?: boolean;
  windowPauseRemainingSec: number;
  lastWindowEpoch?: number;
  lastWindowDurationSec?: number;
  frostActive: boolean;
  valveOpen: boolean;
  valveEnergisedSec: number;
  duty: number; // 0..1
  tpiOnTimeSec?: number; // total ON seconds in current 60-min TPI cycle
  tpiCycleElapsedSec?: number; // elapsed seconds in current 60-min TPI cycle
  learnedDuty: number; // 0..60 %
  heatRateDegPerHour: number;
  heatRateLearned: boolean;
  runtimeTodaySec: number;
  runtimeYesterdaySec: number;
  state: ZoneStateCode;
  history24h: ZoneHistoryPoint[];
}

export type BleSensorProtocol = 'pvvx' | 'bthome2' | 'mibeacon' | 'unknown';

export interface BleSensorInfo {
  mac: string;
  name: string;
  temp: number;
  forecast2h?: number;
  effectiveTemp?: number;
  hum: number;
  bat: number;
  rssi: number;
  ageSec: number;
  zoneId: number; // 0 if unassigned
  valid?: boolean;
  protocol?: BleSensorProtocol;
  productId?: number;
  model?: string;
  encrypted?: boolean;
  hasKey?: boolean;
  decryptFail?: boolean;
}

export interface ForecastDay {
  day: string;
  code: number;
  lo: number;
  hi: number;
}

export interface AirQualityData {
  usAqi: number;
  europeanAqi?: number;
  pm25?: number;
  pm10?: number;
  no2?: number;
  updatedAt?: string;
}

export interface HourlyOutdoorPoint {
  label: string;
  dayTag?: 'Ieri' | 'Azi' | 'Mâine';
  isNow?: boolean;
  isFuture?: boolean;
  temp?: number;
  hum?: number;
  aqi?: number;
  pm25?: number;
}

export interface WeatherState {
  city: string;
  coords: string;
  temp: number;
  forecast2h?: number;
  effectiveTemp?: number;
  hum: number;
  wind: number;
  code: number;
  isDay: boolean;
  updatedAt: string;
  valid: boolean;
  /** False until city / humidity / wind / sky code come from a real forecast (never show placeholders as live). */
  detailsValid?: boolean;
  airQuality?: AirQualityData;
  hourly24?: HourlyOutdoorPoint[];
  bestAiringWindow?: { label: string; aqi: number };
  forecast: ForecastDay[];
}

export interface BoilerState {
  autoMode: boolean;
  on: boolean;
  pendingAction: 'NONE' | 'PENDING_ON' | 'PENDING_OFF';
  interlockRemainingSec: number;
  antiCycleRemainingSec: number;
  overrunRemainingSec: number;
  overrunKeeperZoneId: number | null;
  currentBurnSec: number;
  todaySec: number;
  yesterdaySec: number;
  monthSec: number;
  totalSec: number;
  pumpEnabled: boolean;
  pumpActive: boolean;
}

export interface GasReading {
  time: number; // epoch sec
  index: number; // m3
  runtimeSec: number | null;
}

export interface GasDailyPoint {
  dayLabel: string;
  m3: number;
  outdoorAvg: number;
  isToday?: boolean;
  interpolated?: boolean;
}

export interface GasMeterState {
  pricePerM3: number;
  measuredFlowM3h: number;
  todayM3: number;
  todayHeatM3?: number;
  todayDhwM3?: number;
  dhwTotalM3?: number;
  calibrated?: boolean;
  yesterdayM3: number;
  monthM3: number;
  lastReadingIndex: number | null;
  lastReadingTime: number | null;
  estimatedIndex: number | null;
  readings: GasReading[];
  dailyHistory: GasDailyPoint[];
  monthlyHistory?: GasDailyPoint[];
}

export interface DtcItem {
  code: string;
  name: string;
  severity: 'ok' | 'warn' | 'danger';
  active: boolean;
  zoneId?: number;
  zoneIds?: number[];
  at: string;
  message: string;
  freezeFrame?: string;
  count: number;
}

export interface DiagnosticEvent {
  id: number;
  time: string;
  type: 'dtc-raised' | 'dtc-cleared' | 'restart' | 'away-on' | 'away-off' | 'away-preheat' | 'admin' | 'safety';
  code: string;
  zone?: number;
  message: string;
}

export interface ScheduleSlot {
  time: string; // HH:MM
  level: ScheduleLevelName;
}

export interface ZoneScheduleLevels {
  zoneId: number;
  day: number;
  night: number;
  away: number;
}

export interface ScheduleState {
  enabled: boolean;
  mode: ScheduleMode;
  preheat: boolean;
  windowGuard: boolean;
  away: boolean;
  awayUntilEpoch?: number;
  activeLevel: ScheduleLevelName;
  nextLevel: ScheduleLevelName;
  nextSlotTime: string;
  minsToNextSlot: number;
  preHeatActive: boolean;
  weekday: ScheduleSlot[];
  weekend: ScheduleSlot[];
  levels: ZoneScheduleLevels[];
  weekdayMoments: ScheduleMoment[];
  weekendMoments: ScheduleMoment[];
  dailyMoments: ScheduleMoment[];
  daysMoments: Record<DayOfWeek, ScheduleMoment[]>;
  constantTemps: Record<number, number>;
  awayTemps: Record<number, number>;
}

export interface BleBatteryRecord {
  mac: string;
  month: string;
  pct: number;
}

export interface SystemParams {
  interlockDelay: number; // 120..600 s
  overrun: number; // 180..600 s
  burnerMinRun: number; // 120..600 s
  burnerMinPause: number; // 120..600 s
  frostTemp: number; // 8..16 C
  sensorTimeout: number; // 60..3600 s
  hysteresis: number; // 0.1..1.0 C
  windowThreshold: number; // 0.2..2.0 C
  windowFloorPauseMin: number; // 5..180 min (floor heating alert-only delay before valve pause)
  hbInterval: number; // 30..900 s
  boilerLinkHeartbeat: boolean;
  openLoopBypass: boolean;
  actuatorNormallyClosed: boolean;
  pumpControlEnabled: boolean;
  boilerRelayWired: boolean;
  gasPrice: number; // 1.0..10.0 Lei/m3
  gasBillingDay?: number; // 1..28 day of month for gas billing cycle
  gasFlameRate: number; // 0.2..2.5 m3/h
}

export interface ParamSpec {
  key: keyof SystemParams;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  safetyCritical: boolean;
  description: string;
}

export interface GlobalHistoryPoint {
  label: string;
  z1: number;
  z2: number;
  z3: number;
  zoneTemps?: Record<number, number>;
  zoneHumidities?: Record<number, number>;
  outdoor: number;
  boilerOn: boolean;
  boilerDuty?: number; // 0..1 boiler firing proportion in this bucket
}

export interface AlgoCyclePoint {
  id: number;
  label: string;
  outdoorTemp: number;
  band: number; // 0..6 (AR-12)
  roomTemp: number;
  targetTemp: number;
  errorC: number; // target - room
  pTermPct: number;
  dTermPct?: number;
  iTermPct?: number;
  weatherCompPct: number;
  learnedBeforePct: number;
  learnedAfterPct: number;
  deltaLearnedPct: number;
  totalDutyPct: number;
  nvsSaved: boolean;
  reason: string;
}

export interface HeatUpSamplePoint {
  id: number;
  label: string;
  outdoorTemp: number;
  durationMin: number;
  riseC: number;
  measuredRate: number; // C/h
  emaRate: number; // C/h (0.8 * prior + 0.2 * measured)
}

export interface ZoneAlgoHistory {
  learnedBands: number[]; // 7 outdoor bands, 0..60 %
  bandSamples: number[]; // sample count per band
  savedIntegralPct: number; // last NVS-persisted value %
  cycles: AlgoCyclePoint[];
  heatUpSamples: HeatUpSamplePoint[];
}

export interface HeatingSystemState {
  firmwareVersion: string;
  uiVersion: string;
  deviceName?: string;
  uptimeSec: number;
  wifiRssi: number;
  freeHeapBytes: number;
  loopStackFree?: number;
  controlStackFree?: number;
  longestTickDelayMs?: number;
  longestLoopPauseMs?: number;
  simSpeed: 1 | 10 | 60;
  boardRelayCount: 2 | 4 | 6 | 8;
  params: SystemParams;
  paramsLoaded?: boolean;
  zones: ZoneState[];
  bleSensors: BleSensorInfo[];
  bleSearching?: boolean;
  bleSearchRemainingSec?: number;
  boiler: BoilerState;
  weather: WeatherState;
  gas: GasMeterState;
  schedule: ScheduleState;
  dtcs: DtcItem[];
  events: DiagnosticEvent[];
  history5d: GlobalHistoryPoint[];
  algoHistory: Record<number, ZoneAlgoHistory>;
}

export interface ConfigExportFormat1 {
  format: 1;
  firmwareVersion: string;
  params: {
    actuatorDelaySec: number;
    pumpOverrunSec: number;
    burnerMinRunSec: number;
    burnerMinPauseSec: number;
    rfSafetyHeartbeatSec: number;
    rfSafetyHeartbeatEnabled: boolean;
    freezeProtectionTemp: number;
    sensorTimeoutSec: number;
    hysteresis: number;
    windowThreshold: number;
    openLoopBypass: boolean;
    actuatorNormallyClosed: boolean;
    pumpControlEnabled: boolean;
  };
  zones: Array<{
    id: number;
    name: string;
    mac: string;
    sensorName: string;
    relayPin: number;
    enabled: boolean;
    offset: number;
  }>;
  schedule: {
    enabled: boolean;
    preheat: boolean;
    window: boolean;
    weekday: string;
    weekend: string;
    levels: Array<{ id: number; day: number; night: number; away: number }>;
  };
  location: string;
  learnedDuty: Array<{ id: number; duty: number }>;
}

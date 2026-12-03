/**
 * End-to-end typed domain models and API/IPC contracts for ApexTelemetry.
 * Shared across @apextelemetry/ui, @apextelemetry/web (Cloudflare Workers),
 * and mirrored in Rust (@apextelemetry/desktop Tauri v2 backend).
 */

export type TireCompound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTERMEDIATE' | 'WET' | 'UNKNOWN';

export type SectorStatus = 'purple' | 'green' | 'yellow' | 'none';

export type TrackFlagStatus =
  | 'GREEN'
  | 'YELLOW'
  | 'DOUBLE_YELLOW'
  | 'VSC'
  | 'SC'
  | 'RED'
  | 'CHEQUERED';

export type SessionType =
  | 'Practice 1'
  | 'Practice 2'
  | 'Practice 3'
  | 'Sprint Qualifying'
  | 'Sprint'
  | 'Qualifying'
  | 'Race';

export type DataSourceMode = 'live' | 'cached' | 'replay';

export interface DriverInfo {
  driverNumber: number;
  code: string;
  firstName: string;
  lastName: string;
  fullName: string;
  teamId: string;
  teamName: string;
  teamColor: string; // Hex without or with # (normalized to #RRGGBB)
  countryCode: string;
  headshotUrl?: string;
}

export interface ConstructorInfo {
  constructorId: string;
  name: string;
  nationality: string;
  color: string;
}

export interface SessionInfo {
  sessionKey: number;
  meetingKey: number;
  year: number;
  round?: number;
  sessionName: string;
  sessionType: string;
  circuitKey: number;
  circuitId: string;
  circuitShortName: string;
  countryName: string;
  countryCode: string;
  location: string;
  dateStart: string; // ISO-8601
  dateEnd: string;   // ISO-8601
  gmtOffset: string;
  totalLaps?: number;
}

export interface SectorTiming {
  timeSeconds: number | null;
  status: SectorStatus;
}

export interface TimingTowerEntry {
  position: number;
  driverNumber: number;
  driverCode: string;
  fullName: string;
  teamName: string;
  teamColor: string;
  gapToLeader: string;     // e.g. "LEADER", "+1.428", "+1 LAP"
  intervalToAhead: string; // e.g. "—", "+0.612"
  gapSeconds: number | null;
  intervalSeconds: number | null;
  lastLapSeconds: number | null;
  bestLapSeconds: number | null;
  lastLapStatus: SectorStatus;
  sectors: [SectorTiming, SectorTiming, SectorTiming];
  tireCompound: TireCompound;
  tireAgeLaps: number;
  isNewTire: boolean;
  pitStops: number;
  inPit: boolean;
  drsActive: boolean;
  speedTrapKph: number | null;
  lapNumber: number;
  retired: boolean;
  headshotUrl?: string;
  miniSectors?: Array<'purple' | 'green' | 'yellow' | 'pit' | 'none'>;
}

export interface RaceControlMessage {
  id: string;
  timestamp: string;
  lapNumber: number | null;
  category: 'Flag' | 'SafetyCar' | 'Drs' | 'CarEvent' | 'TrackLimits' | 'Penalty' | 'Other';
  flag?: string;
  scope?: string;
  sector?: number | null;
  driverNumber?: number | null;
  message: string;
}

export interface WeatherSnapshot {
  timestamp: string;
  airTemperatureC: number;
  trackTemperatureC: number;
  humidityPct: number;
  pressureHpa: number;
  windSpeedMs: number;
  windDirectionDeg: number;
  rainfall: boolean;
  /** False when upstream weather telemetry is missing or temporarily unavailable */
  available?: boolean;
  /** True if rainfall was detected at any point during the session window */
  hadRainInSession?: boolean;
  /** Session [min, max] track temperature in °C */
  trackTempRangeC?: [number, number];
  /** Session [min, max] air temperature in °C */
  airTempRangeC?: [number, number];
  /** Total weather sensor samples recorded during the session */
  sampleCount?: number;
}

export interface LiveSessionSnapshot {
  mode: DataSourceMode;
  fetchedAt: string;
  session: SessionInfo;
  currentLap: number;
  totalLaps: number;
  trackStatus: TrackFlagStatus;
  fastestLapDriverCode: string | null;
  fastestLapSeconds: number | null;
  timingTower: TimingTowerEntry[];
  raceControl: RaceControlMessage[];
  weather: WeatherSnapshot;
  replayProgress?: {
    frameIndex: number;
    totalFrames: number;
    elapsedSeconds: number;
  };
}

export interface TelemetryPoint {
  /** Normalized distance along lap in meters (0..circuitLengthMeters) */
  distanceM: number;
  /** Elapsed time from lap start in seconds */
  timeS: number;
  speedKph: number;
  throttlePct: number; // 0-100
  brakePct: number;    // 0-100
  gear: number;        // 0-8
  rpm: number;
  drs: boolean;
}

export interface TelemetryDriverTrace {
  driverNumber: number;
  driverCode: string;
  fullName: string;
  teamName: string;
  teamColor: string;
  lapNumber: number;
  lapTimeSeconds: number;
  tireCompound: TireCompound;
  tireAgeLaps: number;
  sectorTimes: [number | null, number | null, number | null];
  maxSpeedKph: number;
  avgSpeedKph: number;
  fullThrottlePct: number;
  points: TelemetryPoint[];
}

export interface DeltaPoint {
  distanceM: number;
  /** Positive means driverB is slower (driverA ahead); negative means driverB is faster */
  deltaSeconds: number;
}

export interface TelemetryComparisonResponse {
  mode: DataSourceMode;
  sessionKey: number;
  sessionName: string;
  circuitId: string;
  circuitName: string;
  circuitLengthM: number;
  driverA: TelemetryDriverTrace;
  driverB: TelemetryDriverTrace;
  deltaCurve: DeltaPoint[];
  availableDrivers: Array<{
    driverNumber: number;
    code: string;
    fullName: string;
    teamColor: string;
    availableLaps: number[];
    bestLap: number;
  }>;
}

export interface LapRecord {
  driverNumber: number;
  driverCode: string;
  teamColor: string;
  lapNumber: number;
  lapTimeSeconds: number;
  sector1Seconds: number | null;
  sector2Seconds: number | null;
  sector3Seconds: number | null;
  tireCompound: TireCompound;
  tireAgeLaps: number;
  stintNumber: number;
  isPitOutLap: boolean;
  isPitInLap: boolean;
  isSafetyCarLap: boolean;
}

export interface TireStintSummary {
  driverNumber: number;
  driverCode: string;
  teamColor: string;
  stintNumber: number;
  compound: TireCompound;
  lapStart: number;
  lapEnd: number;
  stintLength: number;
  avgLapSeconds: number;
  /** Estimated degradation slope in seconds per lap */
  degradationPerLapSeconds: number;
  laps: LapRecord[];
}

export interface StintAnalysisResponse {
  mode: DataSourceMode;
  sessionKey: number;
  sessionName: string;
  stints: TireStintSummary[];
  allLaps: LapRecord[];
}

export interface DriverStanding {
  position: number;
  driverId: string;
  code: string;
  driverNumber: number;
  firstName: string;
  lastName: string;
  nationality: string;
  constructorId: string;
  constructorName: string;
  teamColor: string;
  points: number;
  wins: number;
  podiums: number;
  dnfs: number;
  avgFinish: number;
}

export interface ConstructorStanding {
  position: number;
  constructorId: string;
  name: string;
  nationality: string;
  color: string;
  points: number;
  wins: number;
  podiums: number;
}

export interface RoundPointsSnapshot {
  round: number;
  raceName: string;
  shortName: string;
  driverPoints: Record<string, number>;      // driver code -> cumulative points
  constructorPoints: Record<string, number>; // constructorId -> cumulative points
}

export interface HeadToHeadRecord {
  constructorId: string;
  constructorName: string;
  teamColor: string;
  driver1Code: string;
  driver2Code: string;
  raceHeadToHead: [number, number];
  qualiHeadToHead: [number, number];
  pointsDelta: number;
}

export interface RaceClassificationEntry {
  position: number;
  positionText: string;
  grid: number;
  positionsGained: number;
  driverId: string;
  code: string;
  driverName: string;
  constructorId: string;
  constructorName: string;
  teamColor: string;
  laps: number;
  status: string;
  time: string;
  points: number;
  fastestLap?: boolean;
  fastestLapTime?: string;
}

export interface RoundRaceResult {
  round: number;
  raceName: string;
  circuitId: string;
  circuitName: string;
  country: string;
  date: string;
  results: RaceClassificationEntry[];
}

export interface StandingsResponse {
  mode: DataSourceMode;
  season: number;
  completedRounds: number;
  totalRounds: number;
  drivers: DriverStanding[];
  constructors: ConstructorStanding[];
  progression: RoundPointsSnapshot[];
  headToHead: HeadToHeadRecord[];
  roundResults?: RoundRaceResult[];
  remainingRaces: Array<{
    round: number;
    raceName: string;
    hasSprint: boolean;
  }>;
}

export interface CalendarSessionTime {
  type: SessionType;
  startIso: string;
}

export interface RaceWeekend {
  season: number;
  round: number;
  raceName: string;
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  date: string;
  timeUtc: string;
  hasSprint: boolean;
  completed: boolean;
  winner?: {
    driverCode: string;
    driverName: string;
    constructorName: string;
    teamColor: string;
    time: string;
  };
  sessions: CalendarSessionTime[];
}

export interface CircuitMetadata {
  circuitId: string;
  name: string;
  shortName: string;
  locality: string;
  country: string;
  countryCode: string;
  lengthKm: number;
  laps: number;
  raceDistanceKm: number;
  corners: number;
  drsZones: number;
  topSpeedKph: number;
  downforceLevel: 'Low' | 'Medium-Low' | 'Medium' | 'Medium-High' | 'High';
  tireStress: 1 | 2 | 3 | 4 | 5;
  brakingSeverity: 1 | 2 | 3 | 4 | 5;
  firstGrandPrix: number;
  lapRecord: {
    time: string;
    driver: string;
    year: number;
  };
  recentWinners: Array<{
    year: number;
    driver: string;
    team: string;
  }>;
  /** Normalized SVG path within viewBox 0 0 320 200 */
  svgPath: string;
  /** Start/finish marker [x, y] in 320x200 coordinate space */
  startFinishPoint: [number, number];
  /** Sector split markers in 320x200 coordinate space */
  sectorMarkers: Array<{ label: string; x: number; y: number }>;
  /** Notable named corners with normalized distance ratio (0..1) */
  keyCorners?: Array<{ number: number; name: string; distanceRatio: number }>;
}

export interface CalendarResponse {
  mode: DataSourceMode;
  season: number;
  races: RaceWeekend[];
  nextSession: {
    round: number;
    raceName: string;
    circuitId: string;
    sessionType: SessionType;
    startIso: string;
  } | null;
}

export interface UserPreferences {
  favoriteDriverCode: string;
  favoriteConstructorId: string;
  timezoneMode: 'local' | 'utc' | 'track';
  notifyBeforeSessionMinutes: number;
  notifyRedFlag: boolean;
  enabledReminders: string[]; // `${season}-${round}-${sessionType}`
}

export interface CacheStats {
  backend: 'memory' | 'cloudflare-kv-d1' | 'tauri-sqlite';
  entryCount: number;
  persistedLaps: number;
  dbSizeBytes?: number;
  lastUpdatedAt: string | null;
}

export interface WhatIfRaceInput {
  round: number;
  raceName: string;
  /** Ordered top 10 driver codes (P1..P10) */
  top10: string[];
  fastestLapDriverCode?: string;
  /** Ordered top 8 sprint driver codes (P1..P8) if sprint weekend */
  sprintTop8?: string[];
}

export interface WhatIfProjection {
  drivers: Array<DriverStanding & { projectedPoints: number; deltaPoints: number; projectedPosition: number; positionDelta: number }>;
  constructors: Array<ConstructorStanding & { projectedPoints: number; deltaPoints: number; projectedPosition: number; positionDelta: number }>;
}

/** Shared IPC / Worker query contracts */
export interface TelemetryCompareParams {
  sessionKey: number;
  driver1: number;
  driver2: number;
  lap1?: number;
  lap2?: number;
}

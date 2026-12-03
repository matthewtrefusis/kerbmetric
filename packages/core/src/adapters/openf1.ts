import { type CacheStore, MemoryCacheStore, withCache } from '../cache.js';
import { RateLimitedHttpClient } from '../http.js';
import type {
  DeltaPoint,
  LapRecord,
  LiveSessionSnapshot,
  RaceControlMessage,
  SectorStatus,
  SessionInfo,
  StintAnalysisResponse,
  TelemetryComparisonResponse,
  TelemetryDriverTrace,
  TelemetryPoint,
  TimingTowerEntry,
  TireCompound,
  TireStintSummary,
  TrackFlagStatus,
  WeatherSnapshot,
} from '../types.js';

export const OPENF1_BASE_URL = 'https://api.openf1.org/v1';

// --- Raw OpenF1 DTOs ---

export interface OpenF1Session {
  session_key: number;
  meeting_key: number;
  year: number;
  session_name: string;
  session_type: string;
  circuit_key: number;
  circuit_short_name: string;
  country_name: string;
  country_code: string;
  location: string;
  date_start: string;
  date_end: string;
  gmt_offset: string;
}

export interface OpenF1Driver {
  driver_number: number;
  name_acronym: string;
  first_name?: string;
  last_name?: string;
  full_name: string;
  team_name: string;
  team_colour: string | null;
  country_code?: string | null;
  headshot_url?: string | null;
}

export interface OpenF1Position {
  driver_number: number;
  position: number;
  date: string;
}

export interface OpenF1Interval {
  driver_number: number;
  gap_to_leader: number | string | null;
  interval: number | string | null;
  date: string;
}

export interface OpenF1Lap {
  driver_number: number;
  lap_number: number;
  date_start: string | null;
  lap_duration: number | null;
  duration_sector_1: number | null;
  duration_sector_2: number | null;
  duration_sector_3: number | null;
  i1_speed?: number | null;
  i2_speed?: number | null;
  st_speed?: number | null;
  is_pit_out_lap?: boolean;
}

export interface OpenF1Stint {
  driver_number: number;
  stint_number: number;
  lap_start: number;
  lap_end: number;
  compound: string | null;
  tyre_age_at_start: number;
}

export interface OpenF1Pit {
  driver_number: number;
  lap_number: number;
  pit_duration: number | null;
  date: string;
}

export interface OpenF1CarData {
  driver_number: number;
  date: string;
  speed: number;
  throttle: number;
  brake: number;
  n_gear: number;
  rpm: number;
  drs: number;
}

export interface OpenF1RaceControl {
  date: string;
  lap_number: number | null;
  category: string;
  flag: string | null;
  scope: string | null;
  sector: number | null;
  driver_number: number | null;
  message: string;
}

export interface OpenF1Weather {
  date: string;
  air_temperature: number;
  track_temperature: number;
  humidity: number;
  pressure: number;
  wind_speed: number;
  wind_direction: number;
  rainfall: number;
}

// --- Pure Normalization & Computation Helpers ---

export function normalizeCompound(raw: string | null | undefined): TireCompound {
  if (!raw) return 'UNKNOWN';
  const upper = raw.toUpperCase().trim();
  if (upper === 'SOFT' || upper === 'S') return 'SOFT';
  if (upper === 'MEDIUM' || upper === 'M') return 'MEDIUM';
  if (upper === 'HARD' || upper === 'H') return 'HARD';
  if (upper === 'INTERMEDIATE' || upper === 'INTER' || upper === 'I') return 'INTERMEDIATE';
  if (upper === 'WET' || upper === 'W') return 'WET';
  return 'UNKNOWN';
}

export function normalizeTeamColor(raw: string | null | undefined, fallback = '#94A3B8'): string {
  if (!raw) return fallback;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return fallback;
}

export function parseOpenF1Session(raw: OpenF1Session): SessionInfo {
  const circuitId = raw.circuit_short_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  return {
    sessionKey: raw.session_key,
    meetingKey: raw.meeting_key,
    year: raw.year,
    sessionName: raw.session_name,
    sessionType: raw.session_type,
    circuitKey: raw.circuit_key,
    circuitId,
    circuitShortName: raw.circuit_short_name,
    countryName: raw.country_name,
    countryCode: raw.country_code,
    location: raw.location,
    dateStart: raw.date_start,
    dateEnd: raw.date_end,
    gmtOffset: raw.gmt_offset,
  };
}

function classifyTimeStatus(
  value: number | null,
  personalBest: number | null,
  overallBest: number | null
): SectorStatus {
  if (value === null || !Number.isFinite(value) || value <= 0) return 'none';
  if (overallBest !== null && Math.abs(value - overallBest) < 0.0005) return 'purple';
  if (personalBest !== null && Math.abs(value - personalBest) < 0.0005) return 'green';
  return 'yellow';
}

function formatGap(value: number | string | null, isLeader: boolean): { text: string; seconds: number | null } {
  if (isLeader) return { text: 'LEADER', seconds: 0 };
  if (value === null || value === undefined) return { text: '—', seconds: null };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { text: `+${value.toFixed(3)}`, seconds: value };
  }
  const str = String(value).trim();
  const parsed = Number(str);
  if (!Number.isNaN(parsed)) {
    return { text: `+${parsed.toFixed(3)}`, seconds: parsed };
  }
  return { text: str || '—', seconds: null };
}

/**
 * Combines OpenF1 streams (drivers, positions, intervals, laps, stints, pits)
 * into a sorted, fully-annotated TimingTowerEntry array with purple/green/yellow indicators.
 */
export function buildTimingTowerFromOpenF1(input: {
  drivers: OpenF1Driver[];
  positions: OpenF1Position[];
  intervals: OpenF1Interval[];
  laps: OpenF1Lap[];
  stints: OpenF1Stint[];
  pits: OpenF1Pit[];
}): {
  timingTower: TimingTowerEntry[];
  currentLap: number;
  fastestLapDriverCode: string | null;
  fastestLapSeconds: number | null;
} {
  const driverMap = new Map<number, OpenF1Driver>();
  for (const d of input.drivers) {
    driverMap.set(d.driver_number, d);
  }

  // Latest position per driver
  const latestPos = new Map<number, OpenF1Position>();
  for (const p of input.positions) {
    const prev = latestPos.get(p.driver_number);
    if (!prev || p.date >= prev.date) {
      latestPos.set(p.driver_number, p);
    }
  }

  // Latest interval per driver
  const latestInterval = new Map<number, OpenF1Interval>();
  for (const iv of input.intervals) {
    const prev = latestInterval.get(iv.driver_number);
    if (!prev || iv.date >= prev.date) {
      latestInterval.set(iv.driver_number, iv);
    }
  }

  // Group laps per driver and compute overall & personal bests
  const lapsByDriver = new Map<number, OpenF1Lap[]>();
  let overallBestLap: number | null = null;
  let overallBestLapDriver: number | null = null;
  let overallS1: number | null = null;
  let overallS2: number | null = null;
  let overallS3: number | null = null;
  let maxLapNumber = 0;

  for (const lap of input.laps) {
    const arr = lapsByDriver.get(lap.driver_number) ?? [];
    arr.push(lap);
    lapsByDriver.set(lap.driver_number, arr);

    if (lap.lap_number > maxLapNumber) maxLapNumber = lap.lap_number;
    if (lap.lap_duration && lap.lap_duration > 0) {
      if (overallBestLap === null || lap.lap_duration < overallBestLap) {
        overallBestLap = lap.lap_duration;
        overallBestLapDriver = lap.driver_number;
      }
    }
    if (lap.duration_sector_1 && lap.duration_sector_1 > 0) {
      if (overallS1 === null || lap.duration_sector_1 < overallS1) overallS1 = lap.duration_sector_1;
    }
    if (lap.duration_sector_2 && lap.duration_sector_2 > 0) {
      if (overallS2 === null || lap.duration_sector_2 < overallS2) overallS2 = lap.duration_sector_2;
    }
    if (lap.duration_sector_3 && lap.duration_sector_3 > 0) {
      if (overallS3 === null || lap.duration_sector_3 < overallS3) overallS3 = lap.duration_sector_3;
    }
  }

  // Latest stint per driver
  const latestStint = new Map<number, OpenF1Stint>();
  for (const s of input.stints) {
    const prev = latestStint.get(s.driver_number);
    if (!prev || s.stint_number >= prev.stint_number) {
      latestStint.set(s.driver_number, s);
    }
  }

  // Pit stop counts per driver
  const pitCounts = new Map<number, number>();
  for (const p of input.pits) {
    pitCounts.set(p.driver_number, (pitCounts.get(p.driver_number) ?? 0) + 1);
  }

  const allDriverNums = new Set<number>([
    ...driverMap.keys(),
    ...latestPos.keys(),
    ...lapsByDriver.keys(),
  ]);

  const entries: TimingTowerEntry[] = [];

  for (const driverNumber of allDriverNums) {
    const drv = driverMap.get(driverNumber);
    const pos = latestPos.get(driverNumber)?.position ?? 99;
    const iv = latestInterval.get(driverNumber);
    const dLaps = (lapsByDriver.get(driverNumber) ?? []).sort((a, b) => a.lap_number - b.lap_number);
    const lastLap = dLaps[dLaps.length - 1];

    let pbLap: number | null = null;
    let pbS1: number | null = null;
    let pbS2: number | null = null;
    let pbS3: number | null = null;

    for (const l of dLaps) {
      if (l.lap_duration && l.lap_duration > 0 && (pbLap === null || l.lap_duration < pbLap)) {
        pbLap = l.lap_duration;
      }
      if (l.duration_sector_1 && l.duration_sector_1 > 0 && (pbS1 === null || l.duration_sector_1 < pbS1)) {
        pbS1 = l.duration_sector_1;
      }
      if (l.duration_sector_2 && l.duration_sector_2 > 0 && (pbS2 === null || l.duration_sector_2 < pbS2)) {
        pbS2 = l.duration_sector_2;
      }
      if (l.duration_sector_3 && l.duration_sector_3 > 0 && (pbS3 === null || l.duration_sector_3 < pbS3)) {
        pbS3 = l.duration_sector_3;
      }
    }

    const stint = latestStint.get(driverNumber);
    const driverLapNum = lastLap?.lap_number ?? maxLapNumber;
    const tireAge = stint
      ? Math.max(0, stint.tyre_age_at_start + Math.max(0, driverLapNum - stint.lap_start))
      : 0;

    const isLeader = pos === 1;
    const gap = formatGap(iv?.gap_to_leader ?? null, isLeader);
    const interval = isLeader
      ? { text: '—', seconds: 0 }
      : formatGap(iv?.interval ?? null, false);

    const lastS1 = lastLap?.duration_sector_1 ?? null;
    const lastS2 = lastLap?.duration_sector_2 ?? null;
    const lastS3 = lastLap?.duration_sector_3 ?? null;
    const lastLapDur = lastLap?.lap_duration ?? null;

    entries.push({
      position: pos,
      driverNumber,
      driverCode: drv?.name_acronym ?? `D${driverNumber}`,
      fullName: drv?.full_name ?? `Driver #${driverNumber}`,
      teamName: drv?.team_name ?? 'Unknown Constructor',
      teamColor: normalizeTeamColor(drv?.team_colour),
      gapToLeader: gap.text,
      intervalToAhead: interval.text,
      gapSeconds: gap.seconds,
      intervalSeconds: interval.seconds,
      lastLapSeconds: lastLapDur,
      bestLapSeconds: pbLap,
      lastLapStatus: classifyTimeStatus(lastLapDur, pbLap, overallBestLap),
      sectors: [
        { timeSeconds: lastS1, status: classifyTimeStatus(lastS1, pbS1, overallS1) },
        { timeSeconds: lastS2, status: classifyTimeStatus(lastS2, pbS2, overallS2) },
        { timeSeconds: lastS3, status: classifyTimeStatus(lastS3, pbS3, overallS3) },
      ],
      tireCompound: normalizeCompound(stint?.compound),
      tireAgeLaps: tireAge,
      isNewTire: (stint?.tyre_age_at_start ?? 0) === 0,
      pitStops: pitCounts.get(driverNumber) ?? Math.max(0, (stint?.stint_number ?? 1) - 1),
      inPit: Boolean(lastLap?.is_pit_out_lap),
      drsActive: interval.seconds !== null && interval.seconds > 0 && interval.seconds <= 1.0,
      speedTrapKph: lastLap?.st_speed ?? null,
      lapNumber: driverLapNum,
      retired: false,
    });
  }

  entries.sort((a, b) => a.position - b.position || a.driverNumber - b.driverNumber);

  const fastestDriver =
    overallBestLapDriver !== null ? driverMap.get(overallBestLapDriver)?.name_acronym ?? null : null;

  return {
    timingTower: entries,
    currentLap: maxLapNumber,
    fastestLapDriverCode: fastestDriver,
    fastestLapSeconds: overallBestLap,
  };
}

export function parseRaceControlMessages(raw: OpenF1RaceControl[]): RaceControlMessage[] {
  return raw
    .map((msg, idx) => {
      const upperMsg = msg.message.toUpperCase();
      let category: RaceControlMessage['category'] = 'Other';
      if (msg.category === 'SafetyCar' || upperMsg.includes('SAFETY CAR')) {
        category = 'SafetyCar';
      } else if (upperMsg.includes('TRACK LIMITS')) {
        category = 'TrackLimits';
      } else if (upperMsg.includes('PENALTY') || upperMsg.includes('INVESTIGAT')) {
        category = 'Penalty';
      } else if (msg.category === 'Drs' || upperMsg.includes('DRS')) {
        category = 'Drs';
      } else if (msg.category === 'Flag' || msg.flag) {
        category = 'Flag';
      } else if (msg.category === 'CarEvent') {
        category = 'CarEvent';
      }

      return {
        id: `rc-${msg.date}-${idx}`,
        timestamp: msg.date,
        lapNumber: msg.lap_number,
        category,
        flag: msg.flag ?? undefined,
        scope: msg.scope ?? undefined,
        sector: msg.sector,
        driverNumber: msg.driver_number,
        message: msg.message,
      };
    })
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function deriveTrackStatus(messages: RaceControlMessage[]): TrackFlagStatus {
  for (const m of messages) {
    const flag = (m.flag ?? '').toUpperCase();
    const text = m.message.toUpperCase();
    if (flag === 'CHEQUERED' || text.includes('CHEQUERED')) return 'CHEQUERED';
    if (flag === 'RED' || text.includes('RED FLAG')) return 'RED';
    if (text.includes('VIRTUAL SAFETY CAR DEPLOYED')) return 'VSC';
    if (text.includes('SAFETY CAR DEPLOYED')) return 'SC';
    if (flag === 'DOUBLE YELLOW') return 'DOUBLE_YELLOW';
    if (flag === 'YELLOW') return 'YELLOW';
    if (flag === 'GREEN' || flag === 'CLEAR' || text.includes('TRACK CLEAR') || text.includes('SAFETY CAR IN THIS LAP') || text.includes('VIRTUAL SAFETY CAR ENDING')) {
      return 'GREEN';
    }
  }
  return 'GREEN';
}

export function parseWeatherSnapshot(raw: OpenF1Weather | undefined): WeatherSnapshot {
  if (!raw) {
    return {
      timestamp: new Date().toISOString(),
      airTemperatureC: 24.0,
      trackTemperatureC: 36.5,
      humidityPct: 48,
      pressureHpa: 1013.2,
      windSpeedMs: 2.8,
      windDirectionDeg: 185,
      rainfall: false,
    };
  }
  return {
    timestamp: raw.date,
    airTemperatureC: raw.air_temperature,
    trackTemperatureC: raw.track_temperature,
    humidityPct: raw.humidity,
    pressureHpa: raw.pressure,
    windSpeedMs: raw.wind_speed,
    windDirectionDeg: raw.wind_direction,
    rainfall: raw.rainfall > 0,
  };
}

/**
 * Integrates speed over time from raw OpenF1 car_data samples and resamples
 * onto a uniform distance grid [0 .. circuitLengthM] with `numSamples` points.
 */
export function normalizeTelemetryTrace(
  rawSamples: OpenF1CarData[],
  circuitLengthM: number,
  numSamples = 240
): TelemetryPoint[] {
  if (rawSamples.length < 2) return [];

  const sorted = [...rawSamples].sort((a, b) => a.date.localeCompare(b.date));
  const t0 = Date.parse(sorted[0]!.date);

  const integrated: Array<{
    dist: number;
    timeS: number;
    sample: OpenF1CarData;
  }> = [];

  let cumulativeDist = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    const tCur = (Date.parse(cur.date) - t0) / 1000;
    if (i > 0) {
      const prev = sorted[i - 1]!;
      const tPrev = (Date.parse(prev.date) - t0) / 1000;
      const dt = Math.max(0, tCur - tPrev);
      const avgSpeedMs = ((prev.speed + cur.speed) * 0.5) / 3.6;
      cumulativeDist += avgSpeedMs * dt;
    }
    integrated.push({ dist: cumulativeDist, timeS: tCur, sample: cur });
  }

  const totalDist = integrated[integrated.length - 1]?.dist ?? 0;
  if (totalDist <= 0) return [];

  const scale = circuitLengthM / totalDist;
  for (const pt of integrated) {
    pt.dist *= scale;
  }

  const result: TelemetryPoint[] = [];
  let cursor = 0;

  for (let i = 0; i < numSamples; i += 1) {
    const targetDist = (i / (numSamples - 1)) * circuitLengthM;
    while (cursor < integrated.length - 2 && integrated[cursor + 1]!.dist < targetDist) {
      cursor += 1;
    }
    const p0 = integrated[cursor]!;
    const p1 = integrated[Math.min(cursor + 1, integrated.length - 1)]!;
    const span = p1.dist - p0.dist;
    const ratio = span > 0 ? Math.max(0, Math.min(1, (targetDist - p0.dist) / span)) : 0;

    const lerp = (a: number, b: number) => a + (b - a) * ratio;

    result.push({
      distanceM: Number(targetDist.toFixed(1)),
      timeS: Number(lerp(p0.timeS, p1.timeS).toFixed(4)),
      speedKph: Number(lerp(p0.sample.speed, p1.sample.speed).toFixed(1)),
      throttlePct: Number(lerp(p0.sample.throttle, p1.sample.throttle).toFixed(1)),
      brakePct: Number(lerp(p0.sample.brake, p1.sample.brake).toFixed(1)),
      gear: Math.round(lerp(p0.sample.n_gear, p1.sample.n_gear)),
      rpm: Math.round(lerp(p0.sample.rpm, p1.sample.rpm)),
      drs: (ratio < 0.5 ? p0.sample.drs : p1.sample.drs) >= 10,
    });
  }

  return result;
}

/**
 * Computes delta time curve (traceB.timeS - traceA.timeS) along matching distance samples.
 * Positive values mean driver B is behind driver A; negative values mean driver B is ahead.
 */
export function computeDeltaCurve(
  traceA: TelemetryPoint[],
  traceB: TelemetryPoint[]
): DeltaPoint[] {
  const count = Math.min(traceA.length, traceB.length);
  const delta: DeltaPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = traceA[i]!;
    const b = traceB[i]!;
    delta.push({
      distanceM: a.distanceM,
      deltaSeconds: Number((b.timeS - a.timeS).toFixed(4)),
    });
  }
  return delta;
}

/**
 * Computes linear regression tire degradation slope (seconds/lap) for a stint,
 * ignoring pit-out/pit-in/safety-car outlier laps.
 */
export function computeDegradationSlope(laps: LapRecord[]): number {
  const clean = laps.filter((l) => !l.isPitOutLap && !l.isPitInLap && !l.isSafetyCarLap && l.lapTimeSeconds > 0);
  if (clean.length < 3) return 0;

  const n = clean.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (const lap of clean) {
    const x = lap.tireAgeLaps;
    const y = lap.lapTimeSeconds;
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-9) return 0;
  return Number(((n * sumXY - sumX * sumY) / denom).toFixed(4));
}

export function buildStintSummaries(
  drivers: OpenF1Driver[],
  laps: OpenF1Lap[],
  stints: OpenF1Stint[]
): { stints: TireStintSummary[]; allLaps: LapRecord[] } {
  const driverMap = new Map(drivers.map((d) => [d.driver_number, d]));
  const stintsByDriver = new Map<number, OpenF1Stint[]>();
  for (const s of stints) {
    const arr = stintsByDriver.get(s.driver_number) ?? [];
    arr.push(s);
    stintsByDriver.set(s.driver_number, arr);
  }

  // Median lap time across session to flag safety car outliers (>112% of median)
  const validDurations = laps
    .map((l) => l.lap_duration)
    .filter((d): d is number => d !== null && d > 0)
    .sort((a, b) => a - b);
  const medianLap = validDurations[Math.floor(validDurations.length / 2)] ?? 90;
  const scThreshold = medianLap * 1.12;

  const allLaps: LapRecord[] = [];
  const stintLapBuckets = new Map<string, LapRecord[]>();

  for (const lap of laps) {
    if (!lap.lap_duration || lap.lap_duration <= 0) continue;
    const drv = driverMap.get(lap.driver_number);
    const dStints = stintsByDriver.get(lap.driver_number) ?? [];
    const matchedStint = dStints.find(
      (s) => lap.lap_number >= s.lap_start && lap.lap_number <= s.lap_end
    );
    const stintNumber = matchedStint?.stint_number ?? 1;
    const compound = normalizeCompound(matchedStint?.compound);
    const tireAge = matchedStint
      ? matchedStint.tyre_age_at_start + (lap.lap_number - matchedStint.lap_start)
      : lap.lap_number;

    const record: LapRecord = {
      driverNumber: lap.driver_number,
      driverCode: drv?.name_acronym ?? `D${lap.driver_number}`,
      teamColor: normalizeTeamColor(drv?.team_colour),
      lapNumber: lap.lap_number,
      lapTimeSeconds: lap.lap_duration,
      sector1Seconds: lap.duration_sector_1,
      sector2Seconds: lap.duration_sector_2,
      sector3Seconds: lap.duration_sector_3,
      tireCompound: compound,
      tireAgeLaps: Math.max(0, tireAge),
      stintNumber,
      isPitOutLap: Boolean(lap.is_pit_out_lap),
      isPitInLap: matchedStint ? lap.lap_number === matchedStint.lap_end && dStints.some((s) => s.stint_number === stintNumber + 1) : false,
      isSafetyCarLap: lap.lap_duration > scThreshold,
    };

    allLaps.push(record);
    const bucketKey = `${lap.driver_number}:${stintNumber}`;
    const arr = stintLapBuckets.get(bucketKey) ?? [];
    arr.push(record);
    stintLapBuckets.set(bucketKey, arr);
  }

  const summaries: TireStintSummary[] = [];
  for (const s of stints) {
    const drv = driverMap.get(s.driver_number);
    const bucket = (stintLapBuckets.get(`${s.driver_number}:${s.stint_number}`) ?? []).sort(
      (a, b) => a.lapNumber - b.lapNumber
    );
    const clean = bucket.filter((l) => !l.isPitOutLap && !l.isPitInLap && !l.isSafetyCarLap);
    const avgLap =
      clean.length > 0
        ? clean.reduce((acc, l) => acc + l.lapTimeSeconds, 0) / clean.length
        : bucket.length > 0
          ? bucket.reduce((acc, l) => acc + l.lapTimeSeconds, 0) / bucket.length
          : 0;

    summaries.push({
      driverNumber: s.driver_number,
      driverCode: drv?.name_acronym ?? `D${s.driver_number}`,
      teamColor: normalizeTeamColor(drv?.team_colour),
      stintNumber: s.stint_number,
      compound: normalizeCompound(s.compound),
      lapStart: s.lap_start,
      lapEnd: s.lap_end,
      stintLength: Math.max(1, s.lap_end - s.lap_start + 1),
      avgLapSeconds: Number(avgLap.toFixed(3)),
      degradationPerLapSeconds: computeDegradationSlope(bucket),
      laps: bucket,
    });
  }

  return { stints: summaries, allLaps };
}

// --- OpenF1 API Client ---

export class OpenF1Adapter {
  private readonly http: RateLimitedHttpClient;
  private readonly cache: CacheStore;
  private readonly baseUrl: string;

  constructor(options?: {
    http?: RateLimitedHttpClient;
    cache?: CacheStore;
    baseUrl?: string;
  }) {
    this.http =
      options?.http ??
      new RateLimitedHttpClient({
        maxRequests: 3,
        windowMs: 1000,
        maxRetries: 2,
        timeoutMs: 7000,
      });
    this.cache = options?.cache ?? new MemoryCacheStore();
    this.baseUrl = options?.baseUrl ?? OPENF1_BASE_URL;
  }

  async getLatestSessions(year?: number): Promise<SessionInfo[]> {
    const y = year ?? new Date().getUTCFullYear();
    const key = `openf1:sessions:${y}`;
    const res = await withCache(this.cache, key, 'schedule', () =>
      this.http.getJson<OpenF1Session[]>(`${this.baseUrl}/sessions?year=${y}`)
    );
    return res.data.map(parseOpenF1Session);
  }

  async getLatestLiveSnapshot(sessionKey?: number): Promise<LiveSessionSnapshot | null> {
    const sessions = await this.getLatestSessions();
    const targetSession = sessionKey
      ? sessions.find((s) => s.sessionKey === sessionKey)
      : [...sessions]
          .filter((s) => Date.parse(s.dateStart) <= Date.now())
          .sort((a, b) => b.dateStart.localeCompare(a.dateStart))[0];

    if (!targetSession) return null;

    const sk = targetSession.sessionKey;
    const [drivers, positions, intervals, laps, stints, pits, rc, weather] = await Promise.all([
      withCache(this.cache, `openf1:drivers:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:pos:${sk}`, 'live-timing', () =>
        this.http.getJson<OpenF1Position[]>(`${this.baseUrl}/position?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:iv:${sk}`, 'live-timing', () =>
        this.http.getJson<OpenF1Interval[]>(`${this.baseUrl}/intervals?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:laps:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:stints:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Stint[]>(`${this.baseUrl}/stints?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:pit:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Pit[]>(`${this.baseUrl}/pit?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:rc:${sk}`, 'live-timing', () =>
        this.http.getJson<OpenF1RaceControl[]>(`${this.baseUrl}/race_control?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:weather:${sk}`, 'live-weather', () =>
        this.http.getJson<OpenF1Weather[]>(`${this.baseUrl}/weather?session_key=${sk}`)
      ),
    ]);

    const tower = buildTimingTowerFromOpenF1({
      drivers: drivers.data,
      positions: positions.data,
      intervals: intervals.data,
      laps: laps.data,
      stints: stints.data,
      pits: pits.data,
    });

    const raceControl = parseRaceControlMessages(rc.data);
    const latestWeather = weather.data[weather.data.length - 1];
    const now = Date.now();
    const isCurrentlyLive =
      now >= Date.parse(targetSession.dateStart) && now <= Date.parse(targetSession.dateEnd) + 3600_000;

    return {
      mode: isCurrentlyLive ? 'live' : 'cached',
      fetchedAt: new Date().toISOString(),
      session: targetSession,
      currentLap: tower.currentLap,
      totalLaps: targetSession.totalLaps ?? Math.max(tower.currentLap, 52),
      trackStatus: deriveTrackStatus(raceControl),
      fastestLapDriverCode: tower.fastestLapDriverCode,
      fastestLapSeconds: tower.fastestLapSeconds,
      timingTower: tower.timingTower,
      raceControl: raceControl.slice(0, 40),
      weather: parseWeatherSnapshot(latestWeather),
    };
  }

  async getTelemetryComparison(params: {
    sessionKey: number;
    driver1: number;
    driver2: number;
    lap1?: number;
    lap2?: number;
    circuitLengthM?: number;
  }): Promise<TelemetryComparisonResponse | null> {
    const sk = params.sessionKey;
    const circuitLengthM = params.circuitLengthM ?? 5412;

    const [driversRes, lapsRes, stintsRes] = await Promise.all([
      withCache(this.cache, `openf1:drivers:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:laps:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sk}`)
      ),
      withCache(this.cache, `openf1:stints:${sk}`, 'session-laps', () =>
        this.http.getJson<OpenF1Stint[]>(`${this.baseUrl}/stints?session_key=${sk}`)
      ),
    ]);

    const driverMap = new Map(driversRes.data.map((d) => [d.driver_number, d]));

    const findBestOrTargetLap = (driverNumber: number, requestedLap?: number): OpenF1Lap | undefined => {
      const dLaps = lapsRes.data.filter(
        (l) => l.driver_number === driverNumber && l.date_start && l.lap_duration && l.lap_duration > 0
      );
      if (requestedLap !== undefined) {
        const exact = dLaps.find((l) => l.lap_number === requestedLap);
        if (exact) return exact;
      }
      return dLaps.sort((a, b) => (a.lap_duration ?? 999) - (b.lap_duration ?? 999))[0];
    };

    const lapObjA = findBestOrTargetLap(params.driver1, params.lap1);
    const lapObjB = findBestOrTargetLap(params.driver2, params.lap2);
    if (!lapObjA?.date_start || !lapObjB?.date_start || !lapObjA.lap_duration || !lapObjB.lap_duration) {
      return null;
    }

    const fetchCarDataForLap = async (lap: OpenF1Lap): Promise<OpenF1CarData[]> => {
      const startIso = lap.date_start!;
      const endIso = new Date(Date.parse(startIso) + (lap.lap_duration! + 1.5) * 1000).toISOString();
      const cacheKey = `openf1:car:${sk}:${lap.driver_number}:${lap.lap_number}`;
      const res = await withCache(this.cache, cacheKey, 'telemetry-lap', () =>
        this.http.getJson<OpenF1CarData[]>(
          `${this.baseUrl}/car_data?session_key=${sk}&driver_number=${lap.driver_number}&date>=${encodeURIComponent(startIso)}&date<=${encodeURIComponent(endIso)}`
        )
      );
      return res.data;
    };

    const [rawCarA, rawCarB] = await Promise.all([
      fetchCarDataForLap(lapObjA),
      fetchCarDataForLap(lapObjB),
    ]);

    const pointsA = normalizeTelemetryTrace(rawCarA, circuitLengthM);
    const pointsB = normalizeTelemetryTrace(rawCarB, circuitLengthM);
    if (pointsA.length === 0 || pointsB.length === 0) return null;

    const buildDriverTrace = (lap: OpenF1Lap, points: TelemetryPoint[]): TelemetryDriverTrace => {
      const drv = driverMap.get(lap.driver_number);
      const stint = stintsRes.data.find(
        (s) => s.driver_number === lap.driver_number && lap.lap_number >= s.lap_start && lap.lap_number <= s.lap_end
      );
      const maxSpeed = Math.max(...points.map((p) => p.speedKph));
      const avgSpeed = points.reduce((acc, p) => acc + p.speedKph, 0) / points.length;
      const fullThrottlePct =
        (points.filter((p) => p.throttlePct >= 95).length / points.length) * 100;

      return {
        driverNumber: lap.driver_number,
        driverCode: drv?.name_acronym ?? `D${lap.driver_number}`,
        fullName: drv?.full_name ?? `Driver #${lap.driver_number}`,
        teamName: drv?.team_name ?? 'Unknown',
        teamColor: normalizeTeamColor(drv?.team_colour),
        lapNumber: lap.lap_number,
        lapTimeSeconds: lap.lap_duration!,
        tireCompound: normalizeCompound(stint?.compound),
        tireAgeLaps: stint ? stint.tyre_age_at_start + (lap.lap_number - stint.lap_start) : 1,
        sectorTimes: [lap.duration_sector_1, lap.duration_sector_2, lap.duration_sector_3],
        maxSpeedKph: Number(maxSpeed.toFixed(1)),
        avgSpeedKph: Number(avgSpeed.toFixed(1)),
        fullThrottlePct: Number(fullThrottlePct.toFixed(1)),
        points,
      };
    };

    const driverA = buildDriverTrace(lapObjA, pointsA);
    const driverB = buildDriverTrace(lapObjB, pointsB);

    const availableDrivers = driversRes.data.map((d) => {
      const dLaps = lapsRes.data
        .filter((l) => l.driver_number === d.driver_number && l.lap_duration && l.lap_duration > 0)
        .sort((a, b) => a.lap_number - b.lap_number);
      const best = [...dLaps].sort((a, b) => (a.lap_duration ?? 999) - (b.lap_duration ?? 999))[0];
      return {
        driverNumber: d.driver_number,
        code: d.name_acronym,
        fullName: d.full_name,
        teamColor: normalizeTeamColor(d.team_colour),
        availableLaps: dLaps.map((l) => l.lap_number),
        bestLap: best?.lap_number ?? 1,
      };
    });

    return {
      mode: 'cached',
      sessionKey: sk,
      sessionName: `Session #${sk}`,
      circuitId: 'generic',
      circuitName: `Session #${sk}`,
      circuitLengthM,
      driverA,
      driverB,
      deltaCurve: computeDeltaCurve(pointsA, pointsB),
      availableDrivers,
    };
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse | null> {
    const [driversRes, lapsRes, stintsRes] = await Promise.all([
      withCache(this.cache, `openf1:drivers:${sessionKey}`, 'session-laps', () =>
        this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sessionKey}`)
      ),
      withCache(this.cache, `openf1:laps:${sessionKey}`, 'session-laps', () =>
        this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sessionKey}`)
      ),
      withCache(this.cache, `openf1:stints:${sessionKey}`, 'session-laps', () =>
        this.http.getJson<OpenF1Stint[]>(`${this.baseUrl}/stints?session_key=${sessionKey}`)
      ),
    ]);

    if (lapsRes.data.length === 0) return null;
    const { stints, allLaps } = buildStintSummaries(
      driversRes.data,
      lapsRes.data,
      stintsRes.data
    );

    return {
      mode: 'cached',
      sessionKey,
      sessionName: `Session #${sessionKey}`,
      stints,
      allLaps,
    };
  }
}

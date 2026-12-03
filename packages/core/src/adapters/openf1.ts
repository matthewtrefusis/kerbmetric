import { type CacheStore, MemoryCacheStore, withCache } from '../cache.js';
import { getCircuitMetadata, resolveCircuitId } from '../data/circuits.js';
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
  segments_sector_1?: Array<number | null>;
  segments_sector_2?: Array<number | null>;
  segments_sector_3?: Array<number | null>;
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
  drs: number | null;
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

function mapSegmentCode(code: number | null | undefined): 'purple' | 'green' | 'yellow' | 'pit' | 'none' {
  if (code === 2051) return 'purple';
  if (code === 2049) return 'green';
  if (code === 2048) return 'yellow';
  if (code === 2064) return 'pit';
  return 'none';
}

export function parseOpenF1Session(raw: OpenF1Session): SessionInfo {
  const circuitId = resolveCircuitId(raw.circuit_short_name || raw.location);
  const meta = getCircuitMetadata(circuitId);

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
    totalLaps: raw.session_name === 'Race' ? meta.laps : undefined,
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

function parseTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Combines OpenF1 streams (drivers, positions, intervals, laps, stints, pits)
 * into a sorted, fully-annotated TimingTowerEntry array with purple/green/yellow
 * sector indicators, mini-sector segments, and optional lap-by-lap cutoff filtering.
 */
export function buildTimingTowerFromOpenF1(input: {
  drivers: OpenF1Driver[];
  positions: OpenF1Position[];
  intervals: OpenF1Interval[];
  laps: OpenF1Lap[];
  stints: OpenF1Stint[];
  pits: OpenF1Pit[];
  targetLap?: number;
}): {
  timingTower: TimingTowerEntry[];
  currentLap: number;
  maxAvailableLap: number;
  cutoffTimestamp: string | null;
  lastLapEndTimestamp: string | null;
  fastestLapDriverCode: string | null;
  fastestLapSeconds: number | null;
} {
  const driverMap = new Map<number, OpenF1Driver>();
  for (const d of input.drivers) {
    driverMap.set(d.driver_number, d);
  }

  // Determine max completed lap (preferring laps with valid lap_duration to avoid cooldown lap artifacts)
  let maxCompletedLap = 0;
  let maxRawLap = 0;
  let maxCompletedLapEndMs: number | null = null;
  for (const l of input.laps) {
    if (l.lap_number > maxRawLap) maxRawLap = l.lap_number;
    if (l.lap_duration && l.lap_duration > 0) {
      if (l.lap_number > maxCompletedLap) maxCompletedLap = l.lap_number;
      const startMs = parseTimestampMs(l.date_start);
      if (startMs !== null) {
        const endMs = startMs + l.lap_duration * 1000;
        if (maxCompletedLapEndMs === null || endMs > maxCompletedLapEndMs) {
          maxCompletedLapEndMs = endMs;
        }
      }
    }
  }
  const maxAvailableLap = maxCompletedLap > 0 ? maxCompletedLap : maxRawLap;
  const effectiveTargetLap =
    input.targetLap !== undefined && maxAvailableLap > 0
      ? Math.max(1, Math.min(maxAvailableLap, Math.round(input.targetLap)))
      : undefined;

  // Filter laps up to effectiveTargetLap
  const scopedLaps = effectiveTargetLap
    ? input.laps.filter((l) => l.lap_number <= effectiveTargetLap)
    : input.laps;

  // Compute timestamp cutoff corresponding to effectiveTargetLap (front-runner end timestamp on targetLap)
  let cutoffTimestamp: string | null = null;
  let cutoffMs: number | null = null;
  if (effectiveTargetLap !== undefined && effectiveTargetLap < maxAvailableLap) {
    const lapEndTimes: number[] = [];
    for (const l of scopedLaps) {
      if (l.lap_number === effectiveTargetLap && l.date_start) {
        const startMs = parseTimestampMs(l.date_start);
        if (startMs !== null) {
          lapEndTimes.push(startMs + (l.lap_duration ?? 88) * 1000);
        }
      }
    }
    if (lapEndTimes.length > 0) {
      lapEndTimes.sort((a, b) => a - b);
      // Use P1/front-runner finish timestamp for crisp lap snapshot
      cutoffMs = lapEndTimes[Math.min(2, lapEndTimes.length - 1)]!;
      cutoffTimestamp = new Date(cutoffMs).toISOString();
    }
  }

  // Latest position per driver (respecting cutoffMs when scrubbing)
  const latestPos = new Map<number, { item: OpenF1Position; ms: number }>();
  for (const p of input.positions) {
    const ms = parseTimestampMs(p.date) ?? 0;
    if (cutoffMs !== null && ms > cutoffMs) continue;
    const prev = latestPos.get(p.driver_number);
    if (!prev || ms >= prev.ms) {
      latestPos.set(p.driver_number, { item: p, ms });
    }
  }

  // Latest interval per driver (respecting cutoffMs)
  const latestInterval = new Map<number, { item: OpenF1Interval; ms: number }>();
  for (const iv of input.intervals) {
    const ms = parseTimestampMs(iv.date) ?? 0;
    if (cutoffMs !== null && ms > cutoffMs) continue;
    const prev = latestInterval.get(iv.driver_number);
    if (!prev || ms >= prev.ms) {
      latestInterval.set(iv.driver_number, { item: iv, ms });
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

  for (const lap of scopedLaps) {
    const arr = lapsByDriver.get(lap.driver_number) ?? [];
    arr.push(lap);
    lapsByDriver.set(lap.driver_number, arr);

    if (lap.lap_duration && lap.lap_duration > 0) {
      if (lap.lap_number > maxLapNumber) maxLapNumber = lap.lap_number;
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

  if (maxLapNumber === 0) {
    maxLapNumber = effectiveTargetLap ?? maxRawLap;
  }

  // Active stint per driver at maxLapNumber
  const latestStint = new Map<number, OpenF1Stint>();
  for (const s of input.stints) {
    if (effectiveTargetLap !== undefined && s.lap_start > effectiveTargetLap) continue;
    const prev = latestStint.get(s.driver_number);
    if (!prev || s.stint_number >= prev.stint_number) {
      latestStint.set(s.driver_number, s);
    }
  }

  // Pit stop counts per driver up to maxLapNumber
  const pitCounts = new Map<number, number>();
  for (const p of input.pits) {
    if (effectiveTargetLap !== undefined && p.lap_number > effectiveTargetLap) continue;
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
    const pos = latestPos.get(driverNumber)?.item.position ?? 99;
    const iv = latestInterval.get(driverNumber)?.item;
    const dLaps = (lapsByDriver.get(driverNumber) ?? []).sort((a, b) => a.lap_number - b.lap_number);

    // Pick the most recent COMPLETED lap with timing (skipping cooldown laps with null durations)
    const lastTimedLap =
      [...dLaps].reverse().find(
        (l) =>
          (l.lap_duration !== null && l.lap_duration > 0) ||
          (l.duration_sector_1 !== null && l.duration_sector_2 !== null)
      ) ?? dLaps[dLaps.length - 1];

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
    const driverLapNum = lastTimedLap?.lap_number ?? maxLapNumber;
    const tireAge = stint
      ? Math.max(0, stint.tyre_age_at_start + Math.max(0, driverLapNum - stint.lap_start))
      : 0;

    const isLeader = pos === 1;
    const gap = formatGap(iv?.gap_to_leader ?? null, isLeader);
    const interval = isLeader
      ? { text: '—', seconds: 0 }
      : formatGap(iv?.interval ?? null, false);

    const lastS1 = lastTimedLap?.duration_sector_1 ?? null;
    const lastS2 = lastTimedLap?.duration_sector_2 ?? null;
    const lastS3 = lastTimedLap?.duration_sector_3 ?? null;
    const lastLapDur = lastTimedLap?.lap_duration ?? null;

    const rawSegments = [
      ...(lastTimedLap?.segments_sector_1 ?? []),
      ...(lastTimedLap?.segments_sector_2 ?? []),
      ...(lastTimedLap?.segments_sector_3 ?? []),
    ];
    const miniSectors =
      rawSegments.length > 0 ? rawSegments.map((c) => mapSegmentCode(c)) : undefined;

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
      inPit: Boolean(lastTimedLap?.is_pit_out_lap),
      drsActive: interval.seconds !== null && interval.seconds > 0 && interval.seconds <= 1.0,
      speedTrapKph: lastTimedLap?.st_speed ?? lastTimedLap?.i2_speed ?? null,
      lapNumber: driverLapNum,
      retired: maxLapNumber > 10 && driverLapNum < maxLapNumber - 5,
      headshotUrl: drv?.headshot_url ?? undefined,
      miniSectors,
    });
  }

  entries.sort((a, b) => a.position - b.position || (a.bestLapSeconds ?? 9999) - (b.bestLapSeconds ?? 9999) || a.driverNumber - b.driverNumber);

  // For Qualifying / Practice sessions where OpenF1 /intervals is empty,
  // derive accurate Gap to Pole and Interval to Ahead from best lap times.
  const hasAnyIntervalGaps = entries.some((e) => e.position > 1 && e.gapSeconds !== null);
  if (!hasAnyIntervalGaps && overallBestLap !== null && entries.length > 1) {
    // Re-order by bestLapSeconds if positions were missing (99)
    if (entries.every((e) => e.position === 99)) {
      entries.sort((a, b) => (a.bestLapSeconds ?? 9999) - (b.bestLapSeconds ?? 9999));
      entries.forEach((e, i) => {
        e.position = i + 1;
      });
    }
    const poleLap = entries[0]?.bestLapSeconds ?? overallBestLap;
    entries.forEach((entry, idx) => {
      if (idx === 0) {
        entry.gapToLeader = 'POLE';
        entry.intervalToAhead = '—';
        entry.gapSeconds = 0;
        entry.intervalSeconds = 0;
      } else if (entry.bestLapSeconds !== null && poleLap !== null) {
        const diffPole = Math.max(0, entry.bestLapSeconds - poleLap);
        const prevBest = entries[idx - 1]?.bestLapSeconds;
        const diffPrev = prevBest !== null && prevBest !== undefined ? Math.max(0, entry.bestLapSeconds - prevBest) : diffPole;
        entry.gapSeconds = Number(diffPole.toFixed(3));
        entry.intervalSeconds = Number(diffPrev.toFixed(3));
        entry.gapToLeader = `+${diffPole.toFixed(3)}`;
        entry.intervalToAhead = `+${diffPrev.toFixed(3)}`;
      }
    });
  }

  const fastestDriver =
    overallBestLapDriver !== null ? driverMap.get(overallBestLapDriver)?.name_acronym ?? null : null;

  return {
    timingTower: entries,
    currentLap: maxLapNumber,
    maxAvailableLap,
    cutoffTimestamp,
    lastLapEndTimestamp:
      maxCompletedLapEndMs !== null ? new Date(maxCompletedLapEndMs).toISOString() : null,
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
    .sort((a, b) => (parseTimestampMs(b.timestamp) ?? 0) - (parseTimestampMs(a.timestamp) ?? 0));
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
    if (
      flag === 'GREEN' ||
      flag === 'CLEAR' ||
      text.includes('TRACK CLEAR') ||
      text.includes('SAFETY CAR IN THIS LAP') ||
      text.includes('VIRTUAL SAFETY CAR ENDING')
    ) {
      return 'GREEN';
    }
  }
  return 'GREEN';
}

export interface WeatherSummaryMeta {
  hadRainInSession: boolean;
  trackTempRangeC?: [number, number];
  airTempRangeC?: [number, number];
  sampleCount: number;
}

export function parseWeatherSnapshot(
  raw: OpenF1Weather | undefined,
  summary?: WeatherSummaryMeta,
  fallbackTimestamp?: string
): WeatherSnapshot {
  if (!raw) {
    return {
      timestamp: fallbackTimestamp ?? new Date().toISOString(),
      airTemperatureC: 0,
      trackTemperatureC: 0,
      humidityPct: 0,
      pressureHpa: 0,
      windSpeedMs: 0,
      windDirectionDeg: 0,
      rainfall: false,
      available: false,
      sampleCount: 0,
    };
  }
  return {
    timestamp: raw.date,
    airTemperatureC: Number(raw.air_temperature.toFixed(1)),
    trackTemperatureC: Number(raw.track_temperature.toFixed(1)),
    humidityPct: Number(raw.humidity.toFixed(1)),
    pressureHpa: Number(raw.pressure.toFixed(1)),
    windSpeedMs: Number(raw.wind_speed.toFixed(1)),
    windDirectionDeg: ((Math.round(raw.wind_direction) % 360) + 360) % 360,
    rainfall: raw.rainfall > 0,
    available: true,
    hadRainInSession: summary?.hadRainInSession ?? raw.rainfall > 0,
    trackTempRangeC: summary?.trackTempRangeC,
    airTempRangeC: summary?.airTempRangeC,
    sampleCount: summary?.sampleCount ?? 1,
  };
}

function isPlausibleWeatherSample(w: OpenF1Weather): boolean {
  if (!Number.isFinite(w.track_temperature) || w.track_temperature <= 1 || w.track_temperature >= 85) {
    return false;
  }
  if (!Number.isFinite(w.air_temperature) || w.air_temperature <= -15 || w.air_temperature >= 65) {
    return false;
  }
  if (!Number.isFinite(w.pressure) || w.pressure < 650 || w.pressure > 1100) {
    return false;
  }
  if (!Number.isFinite(w.humidity) || w.humidity < 0 || w.humidity > 100) {
    return false;
  }
  return true;
}

/**
 * Selects the chronologically accurate weather reading for either a scrubbed lap cutoff
 * or the active/completed session window (excluding pre-grid and post-podium cooldown drift
 * as well as OpenF1 track-sensor 0°C dropout glitches), and computes session-wide rain
 * & temperature range metadata.
 */
export function selectWeatherSnapshot(input: {
  samples: OpenF1Weather[];
  sessionStart?: string;
  sessionEnd?: string;
  lastLapEndTimestamp?: string | null;
  cutoffTimestamp?: string | null;
  isLive?: boolean;
}): WeatherSnapshot {
  const allDated = input.samples
    .map((sample) => ({ sample, ms: parseTimestampMs(sample.date) }))
    .filter((entry): entry is { sample: OpenF1Weather; ms: number } => entry.ms !== null)
    .sort((a, b) => a.ms - b.ms);

  const cleanDated = allDated.filter(({ sample }) => isPlausibleWeatherSample(sample));
  const dated = cleanDated.length > 0 ? cleanDated : allDated;

  if (dated.length === 0) {
    return parseWeatherSnapshot(undefined, undefined, input.sessionStart);
  }

  const startMs = parseTimestampMs(input.sessionStart);
  const lastLapMs = parseTimestampMs(input.lastLapEndTimestamp);
  const declaredEndMs = parseTimestampMs(input.sessionEnd);
  const effectiveEndMs = lastLapMs ?? declaredEndMs;

  // Scope session summary to the actual racing window (5m before start to 2m after finish)
  const inSessionWindow = dated.filter(({ ms }) => {
    if (startMs !== null && ms < startMs - 5 * 60_000) return false;
    if (!input.isLive && effectiveEndMs !== null && ms > effectiveEndMs + 2 * 60_000) return false;
    return true;
  });
  const summaryPool = inSessionWindow.length > 0 ? inSessionWindow : dated;

  const cutoffMs = parseTimestampMs(input.cutoffTimestamp);
  let chosen: OpenF1Weather;
  if (cutoffMs !== null) {
    // Find latest clean weather sample at or before the scrubbed lap cutoff
    let match: OpenF1Weather | undefined;
    for (const entry of dated) {
      if (entry.ms <= cutoffMs) {
        match = entry.sample;
      } else {
        break;
      }
    }
    chosen = match ?? summaryPool[0]!.sample;
  } else if (input.isLive) {
    chosen = dated[dated.length - 1]!.sample;
  } else {
    chosen = summaryPool[summaryPool.length - 1]!.sample;
  }

  // Compute summary stats up to cutoffMs (when scrubbing) or across the full session window
  const activeSummaryPool =
    cutoffMs !== null
      ? summaryPool.filter((e) => e.ms <= cutoffMs)
      : summaryPool;
  const statsPool = activeSummaryPool.length > 0 ? activeSummaryPool : [{ sample: chosen, ms: 0 }];

  let minTrack = Infinity;
  let maxTrack = -Infinity;
  let minAir = Infinity;
  let maxAir = -Infinity;
  let hadRain = false;
  for (const { sample } of statsPool) {
    if (sample.track_temperature < minTrack) minTrack = sample.track_temperature;
    if (sample.track_temperature > maxTrack) maxTrack = sample.track_temperature;
    if (sample.air_temperature < minAir) minAir = sample.air_temperature;
    if (sample.air_temperature > maxAir) maxAir = sample.air_temperature;
    if (sample.rainfall > 0) hadRain = true;
  }

  return parseWeatherSnapshot(chosen, {
    hadRainInSession: hadRain,
    trackTempRangeC: [Number(minTrack.toFixed(1)), Number(maxTrack.toFixed(1))],
    airTempRangeC: [Number(minAir.toFixed(1)), Number(maxAir.toFixed(1))],
    sampleCount: summaryPool.length,
  });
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
    const rawDrs = ratio < 0.5 ? p0.sample.drs : p1.sample.drs;

    result.push({
      distanceM: Number(targetDist.toFixed(1)),
      timeS: Number(lerp(p0.timeS, p1.timeS).toFixed(4)),
      speedKph: Number(lerp(p0.sample.speed, p1.sample.speed).toFixed(1)),
      throttlePct: Number(lerp(p0.sample.throttle, p1.sample.throttle).toFixed(1)),
      brakePct: Number(lerp(p0.sample.brake, p1.sample.brake).toFixed(1)),
      gear: Math.round(lerp(p0.sample.n_gear, p1.sample.n_gear)),
      rpm: Math.round(lerp(p0.sample.rpm, p1.sample.rpm)),
      drs: typeof rawDrs === 'number' && rawDrs >= 10,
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
      isPitInLap: matchedStint
        ? lap.lap_number === matchedStint.lap_end && dStints.some((s) => s.stint_number === stintNumber + 1)
        : false,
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

function formatOpenF1DateParam(iso: string): string {
  // OpenF1 filters reliably on ISO timestamps without milliseconds/Z suffix
  const d = new Date(iso);
  return d.toISOString().slice(0, 19);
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
        windowMs: 1100,
        maxRetries: 3,
        timeoutMs: 10000,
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

  async getSessionByKey(sessionKey: number): Promise<SessionInfo | null> {
    const key = `openf1:session:${sessionKey}`;
    const res = await withCache(this.cache, key, 'historical-season', () =>
      this.http.getJson<OpenF1Session[]>(`${this.baseUrl}/sessions?session_key=${sessionKey}`)
    );
    const raw = res.data[0];
    return raw ? parseOpenF1Session(raw) : null;
  }

  async getLatestLiveSnapshot(
    sessionKey?: number,
    targetLap?: number
  ): Promise<LiveSessionSnapshot | null> {
    let targetSession: SessionInfo | null = null;
    if (sessionKey) {
      targetSession = await this.getSessionByKey(sessionKey);
    }
    if (!targetSession) {
      const sessions = await this.getLatestSessions();
      const now = Date.now();
      const started = sessions
        .filter((s) => Date.parse(s.dateStart) <= now)
        .sort((a, b) => b.dateStart.localeCompare(a.dateStart));
      // Prefer the most recent started Race or Qualifying session
      targetSession =
        started.find((s) => s.sessionType === 'Race') ??
        started[0] ??
        null;
    }

    if (!targetSession) return null;

    const sk = targetSession.sessionKey;
    const now = Date.now();
    const isCurrentlyLive =
      now >= Date.parse(targetSession.dateStart) && now <= Date.parse(targetSession.dateEnd) + 3600_000;
    const tier = isCurrentlyLive ? 'live-timing' : 'historical-season';

    const emptyResult = <T,>() => ({ data: [] as T[], hit: false, stale: false });

    const isRaceOrSprint =
      targetSession.sessionType === 'Race' ||
      targetSession.sessionName.toLowerCase().includes('sprint');

    // OpenF1 /intervals returns ~35,000 rows (~4 MB) per Grand Prix (every 4s per car).
    // Downsampling to 1 sample per driver per 30s + each driver's final reading reduces
    // KV/D1 payload & Worker CPU by ~25x while keeping lap-by-lap scrubbing accurate.
    const downsampleIntervals = (raw: OpenF1Interval[], bucketMs = 30_000): OpenF1Interval[] => {
      if (raw.length <= 1500) return raw;
      const keptByDriverBucket = new Map<string, OpenF1Interval>();
      const latestByDriver = new Map<number, { item: OpenF1Interval; ms: number }>();
      for (const iv of raw) {
        const ms = parseTimestampMs(iv.date) ?? 0;
        const bucket = Math.floor(ms / bucketMs);
        keptByDriverBucket.set(`${iv.driver_number}:${bucket}`, iv);
        const prev = latestByDriver.get(iv.driver_number);
        if (!prev || ms >= prev.ms) {
          latestByDriver.set(iv.driver_number, { item: iv, ms });
        }
      }
      const dedup = new Set<OpenF1Interval>(keptByDriverBucket.values());
      for (const { item } of latestByDriver.values()) {
        dedup.add(item);
      }
      return [...dedup];
    };

    // Catch transient upstream errors OUTSIDE withCache so failed/429 requests
    // never poison L1/KV/D1 caches with empty arrays for 7 days.
    const [drivers, positions, intervals, laps, stints, pits, rc, weather] = await Promise.all([
      withCache(
        this.cache,
        `openf1:drivers:${sk}`,
        tier,
        () => this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(
        this.cache,
        `openf1:pos:${sk}`,
        tier,
        () => this.http.getJson<OpenF1Position[]>(`${this.baseUrl}/position?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      isRaceOrSprint
        ? withCache(
            this.cache,
            `openf1:iv:v2:${sk}`,
            tier,
            async () =>
              downsampleIntervals(
                await this.http.getJson<OpenF1Interval[]>(`${this.baseUrl}/intervals?session_key=${sk}`)
              ),
            { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
          ).catch(() => emptyResult<OpenF1Interval>())
        : Promise.resolve(emptyResult<OpenF1Interval>()),
      withCache(
        this.cache,
        `openf1:laps:${sk}`,
        tier,
        () => this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(
        this.cache,
        `openf1:stints:${sk}`,
        tier,
        () => this.http.getJson<OpenF1Stint[]>(`${this.baseUrl}/stints?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(this.cache, `openf1:pit:${sk}`, tier, () =>
        this.http.getJson<OpenF1Pit[]>(`${this.baseUrl}/pit?session_key=${sk}`)
      ).catch(() => emptyResult<OpenF1Pit>()),
      withCache(
        this.cache,
        `openf1:rc:${sk}`,
        tier,
        () => this.http.getJson<OpenF1RaceControl[]>(`${this.baseUrl}/race_control?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ).catch(() => emptyResult<OpenF1RaceControl>()),
      withCache(
        this.cache,
        `openf1:weather:v2:${sk}`,
        isCurrentlyLive ? 'live-weather' : 'historical-season',
        () => this.http.getJson<OpenF1Weather[]>(`${this.baseUrl}/weather?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ).catch(() => emptyResult<OpenF1Weather>()),
    ]);

    const tower = buildTimingTowerFromOpenF1({
      drivers: drivers.data,
      positions: positions.data,
      intervals: intervals.data,
      laps: laps.data,
      stints: stints.data,
      pits: pits.data,
      targetLap,
    });

    const cutoffMs = parseTimestampMs(tower.cutoffTimestamp);
    const filteredRc =
      cutoffMs !== null
        ? rc.data.filter((m) => {
            const ms = parseTimestampMs(m.date);
            return ms === null || ms <= cutoffMs;
          })
        : rc.data;
    const raceControl = parseRaceControlMessages(filteredRc);

    const weatherSnapshot = selectWeatherSnapshot({
      samples: weather.data,
      sessionStart: targetSession.dateStart,
      sessionEnd: targetSession.dateEnd,
      lastLapEndTimestamp: tower.lastLapEndTimestamp,
      cutoffTimestamp: tower.cutoffTimestamp,
      isLive: isCurrentlyLive,
    });

    const totalLaps = Math.max(
      tower.maxAvailableLap,
      targetSession.totalLaps ?? tower.currentLap,
      1
    );

    return {
      mode: isCurrentlyLive ? 'live' : 'cached',
      fetchedAt: new Date().toISOString(),
      session: targetSession,
      currentLap: tower.currentLap,
      totalLaps,
      trackStatus: deriveTrackStatus(raceControl),
      fastestLapDriverCode: tower.fastestLapDriverCode,
      fastestLapSeconds: tower.fastestLapSeconds,
      timingTower: tower.timingTower,
      raceControl: raceControl.slice(0, 50),
      weather: weatherSnapshot,
    };
  }

  async getTelemetryComparison(params: {
    sessionKey?: number;
    driver1?: number;
    driver2?: number;
    lap1?: number;
    lap2?: number;
    circuitLengthM?: number;
  }): Promise<TelemetryComparisonResponse | null> {
    let targetSession: SessionInfo | null = null;
    if (params.sessionKey) {
      targetSession = await this.getSessionByKey(params.sessionKey);
    }
    if (!targetSession) {
      const sessions = await this.getLatestSessions();
      const now = Date.now();
      targetSession =
        sessions
          .filter((s) => Date.parse(s.dateStart) <= now && s.sessionType === 'Race')
          .sort((a, b) => b.dateStart.localeCompare(a.dateStart))[0] ?? null;
    }
    if (!targetSession) return null;

    const sk = targetSession.sessionKey;
    const circuit = getCircuitMetadata(targetSession.circuitId);
    const circuitLengthM = params.circuitLengthM ?? Math.round(circuit.lengthKm * 1000);

    const [driversRes, lapsRes, stintsRes, posRes] = await Promise.all([
      withCache(
        this.cache,
        `openf1:drivers:${sk}`,
        'historical-season',
        () => this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(
        this.cache,
        `openf1:laps:${sk}`,
        'historical-season',
        () => this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(
        this.cache,
        `openf1:stints:${sk}`,
        'historical-season',
        () => this.http.getJson<OpenF1Stint[]>(`${this.baseUrl}/stints?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ),
      withCache(
        this.cache,
        `openf1:pos:${sk}`,
        'historical-season',
        () => this.http.getJson<OpenF1Position[]>(`${this.baseUrl}/position?session_key=${sk}`),
        { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
      ).catch(() => ({ data: [] as OpenF1Position[], hit: false, stale: false })),
    ]);

    const driverMap = new Map(driversRes.data.map((d) => [d.driver_number, d]));

    // Determine finishing order so default driver selection picks P1 vs P2
    const latestPos = new Map<number, { item: OpenF1Position; ms: number }>();
    for (const p of posRes.data) {
      const ms = parseTimestampMs(p.date) ?? 0;
      const prev = latestPos.get(p.driver_number);
      if (!prev || ms >= prev.ms) latestPos.set(p.driver_number, { item: p, ms });
    }
    const orderedDrivers = [...driversRes.data].sort(
      (a, b) =>
        (latestPos.get(a.driver_number)?.item.position ?? 99) -
        (latestPos.get(b.driver_number)?.item.position ?? 99)
    );

    const validDriver1 =
      params.driver1 && driverMap.has(params.driver1)
        ? params.driver1
        : orderedDrivers[0]?.driver_number;
    const validDriver2 =
      params.driver2 && driverMap.has(params.driver2) && params.driver2 !== validDriver1
        ? params.driver2
        : orderedDrivers.find((d) => d.driver_number !== validDriver1)?.driver_number;

    if (!validDriver1 || !validDriver2) return null;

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

    const lapObjA = findBestOrTargetLap(validDriver1, params.lap1);
    const lapObjB = findBestOrTargetLap(validDriver2, params.lap2);
    if (!lapObjA?.date_start || !lapObjB?.date_start || !lapObjA.lap_duration || !lapObjB.lap_duration) {
      return null;
    }

    const fetchCarDataForLap = async (lap: OpenF1Lap): Promise<OpenF1CarData[]> => {
      const startParam = formatOpenF1DateParam(lap.date_start!);
      const endMs = Date.parse(lap.date_start!) + (lap.lap_duration! + 2.0) * 1000;
      const endParam = formatOpenF1DateParam(new Date(endMs).toISOString());
      const cacheKey = `openf1:car:${sk}:${lap.driver_number}:${lap.lap_number}`;
      const res = await withCache(this.cache, cacheKey, 'telemetry-lap', () =>
        this.http.getJson<OpenF1CarData[]>(
          `${this.baseUrl}/car_data?session_key=${sk}&driver_number=${lap.driver_number}&date>=${startParam}&date<=${endParam}`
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

    const availableDrivers = orderedDrivers.map((d) => {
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
      sessionName: `${targetSession.year} ${targetSession.countryName} GP — ${targetSession.sessionName}`,
      circuitId: circuit.circuitId,
      circuitName: circuit.name,
      circuitLengthM,
      driverA,
      driverB,
      deltaCurve: computeDeltaCurve(pointsA, pointsB),
      availableDrivers,
    };
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse | null> {
    const [session, driversRes, lapsRes, stintsRes] = await Promise.all([
      this.getSessionByKey(sessionKey),
      withCache(this.cache, `openf1:drivers:${sessionKey}`, 'historical-season', () =>
        this.http.getJson<OpenF1Driver[]>(`${this.baseUrl}/drivers?session_key=${sessionKey}`)
      ),
      withCache(this.cache, `openf1:laps:${sessionKey}`, 'historical-season', () =>
        this.http.getJson<OpenF1Lap[]>(`${this.baseUrl}/laps?session_key=${sessionKey}`)
      ),
      withCache(this.cache, `openf1:stints:${sessionKey}`, 'historical-season', () =>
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
      sessionName: session
        ? `${session.year} ${session.countryName} GP — ${session.sessionName}`
        : `Session #${sessionKey}`,
      stints,
      allLaps,
    };
  }
}

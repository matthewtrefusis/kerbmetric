import { computeDegradationSlope, computeDeltaCurve } from '../adapters/openf1.js';
import type {
  CalendarResponse,
  ConstructorStanding,
  DriverStanding,
  HeadToHeadRecord,
  LapRecord,
  LiveSessionSnapshot,
  RaceControlMessage,
  RaceWeekend,
  RoundPointsSnapshot,
  SessionInfo,
  StandingsResponse,
  StintAnalysisResponse,
  TelemetryComparisonResponse,
  TelemetryDriverTrace,
  TelemetryPoint,
  TimingTowerEntry,
  TireCompound,
  TireStintSummary,
  TrackFlagStatus,
} from '../types.js';
import { getCircuitMetadata } from './circuits.js';

interface ReplayDriverSeed {
  number: number;
  code: string;
  firstName: string;
  lastName: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  nationality: string;
  basePaceS: number; // Relative to 89.200s Silverstone base
  tyreDegFactor: number;
  strategy: Array<{ compound: TireCompound; startLap: number; endLap: number }>;
  points: number;
  wins: number;
  podiums: number;
  dnfs: number;
}

const GRID_2026: ReplayDriverSeed[] = [
  {
    number: 4, code: 'NOR', firstName: 'Lando', lastName: 'Norris', teamId: 'mclaren',
    teamName: 'McLaren', teamColor: '#FF8000', nationality: 'British',
    basePaceS: 88.62, tyreDegFactor: 0.041,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 21 }, { compound: 'HARD', startLap: 22, endLap: 41 }, { compound: 'SOFT', startLap: 42, endLap: 52 }],
    points: 386, wins: 7, podiums: 16, dnfs: 1,
  },
  {
    number: 1, code: 'VER', firstName: 'Max', lastName: 'Verstappen', teamId: 'red_bull',
    teamName: 'Red Bull Racing', teamColor: '#3671C6', nationality: 'Dutch',
    basePaceS: 88.68, tyreDegFactor: 0.039,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 23 }, { compound: 'HARD', startLap: 24, endLap: 43 }, { compound: 'SOFT', startLap: 44, endLap: 52 }],
    points: 374, wins: 6, podiums: 15, dnfs: 1,
  },
  {
    number: 81, code: 'PIA', firstName: 'Oscar', lastName: 'Piastri', teamId: 'mclaren',
    teamName: 'McLaren', teamColor: '#FF8000', nationality: 'Australian',
    basePaceS: 88.74, tyreDegFactor: 0.043,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 20 }, { compound: 'HARD', startLap: 21, endLap: 52 }],
    points: 358, wins: 5, podiums: 14, dnfs: 0,
  },
  {
    number: 16, code: 'LEC', firstName: 'Charles', lastName: 'Leclerc', teamId: 'ferrari',
    teamName: 'Ferrari', teamColor: '#E8002D', nationality: 'Monégasque',
    basePaceS: 88.79, tyreDegFactor: 0.044,
    strategy: [{ compound: 'SOFT', startLap: 1, endLap: 15 }, { compound: 'HARD', startLap: 16, endLap: 39 }, { compound: 'MEDIUM', startLap: 40, endLap: 52 }],
    points: 332, wins: 3, podiums: 12, dnfs: 1,
  },
  {
    number: 44, code: 'HAM', firstName: 'Lewis', lastName: 'Hamilton', teamId: 'ferrari',
    teamName: 'Ferrari', teamColor: '#E8002D', nationality: 'British',
    basePaceS: 88.85, tyreDegFactor: 0.037,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 24 }, { compound: 'HARD', startLap: 25, endLap: 52 }],
    points: 298, wins: 2, podiums: 10, dnfs: 2,
  },
  {
    number: 63, code: 'RUS', firstName: 'George', lastName: 'Russell', teamId: 'mercedes',
    teamName: 'Mercedes', teamColor: '#27F4D2', nationality: 'British',
    basePaceS: 88.91, tyreDegFactor: 0.042,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 22 }, { compound: 'HARD', startLap: 23, endLap: 42 }, { compound: 'SOFT', startLap: 43, endLap: 52 }],
    points: 276, wins: 1, podiums: 8, dnfs: 1,
  },
  {
    number: 12, code: 'ANT', firstName: 'Kimi', lastName: 'Antonelli', teamId: 'mercedes',
    teamName: 'Mercedes', teamColor: '#27F4D2', nationality: 'Italian',
    basePaceS: 89.08, tyreDegFactor: 0.046,
    strategy: [{ compound: 'SOFT', startLap: 1, endLap: 14 }, { compound: 'MEDIUM', startLap: 15, endLap: 34 }, { compound: 'HARD', startLap: 35, endLap: 52 }],
    points: 184, wins: 0, podiums: 3, dnfs: 2,
  },
  {
    number: 55, code: 'SAI', firstName: 'Carlos', lastName: 'Sainz', teamId: 'williams',
    teamName: 'Williams', teamColor: '#64C4FF', nationality: 'Spanish',
    basePaceS: 89.24, tyreDegFactor: 0.043,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 23 }, { compound: 'HARD', startLap: 24, endLap: 52 }],
    points: 128, wins: 0, podiums: 1, dnfs: 2,
  },
  {
    number: 14, code: 'ALO', firstName: 'Fernando', lastName: 'Alonso', teamId: 'aston_martin',
    teamName: 'Aston Martin', teamColor: '#229971', nationality: 'Spanish',
    basePaceS: 89.31, tyreDegFactor: 0.040,
    strategy: [{ compound: 'HARD', startLap: 1, endLap: 31 }, { compound: 'MEDIUM', startLap: 32, endLap: 52 }],
    points: 112, wins: 0, podiums: 0, dnfs: 2,
  },
  {
    number: 23, code: 'ALB', firstName: 'Alexander', lastName: 'Albon', teamId: 'williams',
    teamName: 'Williams', teamColor: '#64C4FF', nationality: 'Thai',
    basePaceS: 89.39, tyreDegFactor: 0.044,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 21 }, { compound: 'HARD', startLap: 22, endLap: 52 }],
    points: 96, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 30, code: 'LAW', firstName: 'Liam', lastName: 'Lawson', teamId: 'red_bull',
    teamName: 'Red Bull Racing', teamColor: '#3671C6', nationality: 'New Zealander',
    basePaceS: 89.44, tyreDegFactor: 0.047,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 19 }, { compound: 'HARD', startLap: 20, endLap: 52 }],
    points: 92, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 10, code: 'GAS', firstName: 'Pierre', lastName: 'Gasly', teamId: 'alpine',
    teamName: 'Alpine', teamColor: '#0093CC', nationality: 'French',
    basePaceS: 89.56, tyreDegFactor: 0.045,
    strategy: [{ compound: 'SOFT', startLap: 1, endLap: 14 }, { compound: 'HARD', startLap: 15, endLap: 52 }],
    points: 68, wins: 0, podiums: 0, dnfs: 2,
  },
  {
    number: 22, code: 'TSU', firstName: 'Yuki', lastName: 'Tsunoda', teamId: 'rb',
    teamName: 'Racing Bulls', teamColor: '#6692FF', nationality: 'Japanese',
    basePaceS: 89.62, tyreDegFactor: 0.046,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 22 }, { compound: 'HARD', startLap: 23, endLap: 52 }],
    points: 61, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 27, code: 'HUL', firstName: 'Nico', lastName: 'Hülkenberg', teamId: 'audi',
    teamName: 'Audi', teamColor: '#F50537', nationality: 'German',
    basePaceS: 89.71, tyreDegFactor: 0.045,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 20 }, { compound: 'HARD', startLap: 21, endLap: 52 }],
    points: 52, wins: 0, podiums: 0, dnfs: 2,
  },
  {
    number: 31, code: 'OCO', firstName: 'Esteban', lastName: 'Ocon', teamId: 'haas',
    teamName: 'Haas F1 Team', teamColor: '#B6BABD', nationality: 'French',
    basePaceS: 89.78, tyreDegFactor: 0.048,
    strategy: [{ compound: 'HARD', startLap: 1, endLap: 30 }, { compound: 'MEDIUM', startLap: 31, endLap: 52 }],
    points: 44, wins: 0, podiums: 0, dnfs: 2,
  },
  {
    number: 87, code: 'BEA', firstName: 'Oliver', lastName: 'Bearman', teamId: 'haas',
    teamName: 'Haas F1 Team', teamColor: '#B6BABD', nationality: 'British',
    basePaceS: 89.86, tyreDegFactor: 0.049,
    strategy: [{ compound: 'SOFT', startLap: 1, endLap: 13 }, { compound: 'HARD', startLap: 14, endLap: 52 }],
    points: 38, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 18, code: 'STR', firstName: 'Lance', lastName: 'Stroll', teamId: 'aston_martin',
    teamName: 'Aston Martin', teamColor: '#229971', nationality: 'Canadian',
    basePaceS: 89.94, tyreDegFactor: 0.050,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 21 }, { compound: 'HARD', startLap: 22, endLap: 52 }],
    points: 34, wins: 0, podiums: 0, dnfs: 4,
  },
  {
    number: 6, code: 'HAD', firstName: 'Isack', lastName: 'Hadjar', teamId: 'rb',
    teamName: 'Racing Bulls', teamColor: '#6692FF', nationality: 'French',
    basePaceS: 90.02, tyreDegFactor: 0.051,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 20 }, { compound: 'HARD', startLap: 21, endLap: 52 }],
    points: 26, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 5, code: 'BOR', firstName: 'Gabriel', lastName: 'Bortoleto', teamId: 'audi',
    teamName: 'Audi', teamColor: '#F50537', nationality: 'Brazilian',
    basePaceS: 90.12, tyreDegFactor: 0.051,
    strategy: [{ compound: 'HARD', startLap: 1, endLap: 29 }, { compound: 'MEDIUM', startLap: 30, endLap: 52 }],
    points: 18, wins: 0, podiums: 0, dnfs: 3,
  },
  {
    number: 43, code: 'COL', firstName: 'Franco', lastName: 'Colapinto', teamId: 'alpine',
    teamName: 'Alpine', teamColor: '#0093CC', nationality: 'Argentine',
    basePaceS: 90.21, tyreDegFactor: 0.052,
    strategy: [{ compound: 'MEDIUM', startLap: 1, endLap: 22 }, { compound: 'HARD', startLap: 23, endLap: 52 }],
    points: 14, wins: 0, podiums: 0, dnfs: 4,
  },
];

export const REPLAY_SESSIONS: SessionInfo[] = [
  {
    sessionKey: 99101,
    meetingKey: 1291,
    year: 2026,
    round: 12,
    sessionName: 'Race — British Grand Prix (Replay)',
    sessionType: 'Race',
    circuitKey: 2,
    circuitId: 'silverstone',
    circuitShortName: 'Silverstone',
    countryName: 'United Kingdom',
    countryCode: 'GBR',
    location: 'Silverstone',
    dateStart: '2026-07-05T14:00:00Z',
    dateEnd: '2026-07-05T15:42:00Z',
    gmtOffset: '+01:00',
    totalLaps: 52,
  },
  {
    sessionKey: 99102,
    meetingKey: 1295,
    year: 2026,
    round: 16,
    sessionName: 'Qualifying — Italian Grand Prix (Replay)',
    sessionType: 'Qualifying',
    circuitKey: 39,
    circuitId: 'monza',
    circuitShortName: 'Monza',
    countryName: 'Italy',
    countryCode: 'ITA',
    location: 'Monza',
    dateStart: '2026-09-05T14:00:00Z',
    dateEnd: '2026-09-05T15:00:00Z',
    gmtOffset: '+02:00',
    totalLaps: 53,
  },
  {
    sessionKey: 99103,
    meetingKey: 1287,
    year: 2026,
    round: 8,
    sessionName: 'Race — Monaco Grand Prix (Replay)',
    sessionType: 'Race',
    circuitKey: 22,
    circuitId: 'monaco',
    circuitShortName: 'Monaco',
    countryName: 'Monaco',
    countryCode: 'MON',
    location: 'Monte-Carlo',
    dateStart: '2026-05-24T13:00:00Z',
    dateEnd: '2026-05-24T14:55:00Z',
    gmtOffset: '+02:00',
    totalLaps: 78,
  },
];

function deterministicNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function compoundDelta(compound: TireCompound): number {
  switch (compound) {
    case 'SOFT':
      return -0.52;
    case 'MEDIUM':
      return 0;
    case 'HARD':
      return 0.44;
    case 'INTERMEDIATE':
      return 3.8;
    case 'WET':
      return 7.5;
    default:
      return 0.2;
  }
}

function computeDriverLapTime(drv: ReplayDriverSeed, lap: number, totalLaps: number): {
  lapTime: number;
  s1: number;
  s2: number;
  s3: number;
  compound: TireCompound;
  tireAge: number;
  stintNumber: number;
  isPitIn: boolean;
  isPitOut: boolean;
  isSc: boolean;
} {
  const stintIdx = drv.strategy.findIndex((s) => lap >= s.startLap && lap <= s.endLap);
  const stint = drv.strategy[stintIdx === -1 ? drv.strategy.length - 1 : stintIdx]!;
  const stintNumber = (stintIdx === -1 ? drv.strategy.length - 1 : stintIdx) + 1;
  const tireAge = lap - stint.startLap + 1;
  const isPitIn = lap === stint.endLap && stintNumber < drv.strategy.length;
  const isPitOut = lap === stint.startLap && stintNumber > 1;
  const isSc = lap === 28 || lap === 29; // Safety Car period on laps 28-29

  // Fuel burn improves lap time by ~0.055s/lap over the race
  const fuelEffect = (totalLaps - lap) * 0.048;
  const deg = tireAge * drv.tyreDegFactor * (stint.compound === 'SOFT' ? 1.45 : stint.compound === 'HARD' ? 0.72 : 1.0);
  const noise = (deterministicNoise(drv.number * 100 + lap) - 0.5) * 0.34;
  let lapTime = drv.basePaceS + compoundDelta(stint.compound) + fuelEffect + deg + noise;

  if (isSc) lapTime += 19.5;
  if (isPitIn) lapTime += 4.2;
  if (isPitOut) lapTime += 17.8;

  const s1 = Number((lapTime * 0.312 + (deterministicNoise(drv.number + lap * 3) - 0.5) * 0.08).toFixed(3));
  const s2 = Number((lapTime * 0.398 + (deterministicNoise(drv.number + lap * 7) - 0.5) * 0.09).toFixed(3));
  const s3 = Number((lapTime - s1 - s2).toFixed(3));

  return {
    lapTime: Number(lapTime.toFixed(3)),
    s1,
    s2,
    s3,
    compound: stint.compound,
    tireAge,
    stintNumber,
    isPitIn,
    isPitOut,
    isSc,
  };
}

/**
 * Generates a realistic, frame-accurate LiveSessionSnapshot at a given lap (1..52)
 * for smooth simulated replay playback when no live session is running.
 */
export function buildReplayLiveSnapshot(lap = 38, sessionKey = 99101): LiveSessionSnapshot {
  const session = REPLAY_SESSIONS.find((s) => s.sessionKey === sessionKey) ?? REPLAY_SESSIONS[0]!;
  const totalLaps = session.totalLaps ?? 52;
  const clampedLap = Math.max(1, Math.min(totalLaps, Math.round(lap)));

  // Accumulate cumulative race time up to clampedLap to derive authentic positions & gaps
  const driverStates = GRID_2026.map((drv) => {
    let totalTime = 0;
    let bestLap = Infinity;
    let bestS1 = Infinity;
    let bestS2 = Infinity;
    let bestS3 = Infinity;
    let pitStops = 0;
    let current = computeDriverLapTime(drv, 1, totalLaps);

    for (let l = 1; l <= clampedLap; l += 1) {
      current = computeDriverLapTime(drv, l, totalLaps);
      totalTime += current.lapTime;
      if (current.isPitOut) pitStops += 1;
      if (!current.isSc && !current.isPitIn && !current.isPitOut) {
        if (current.lapTime < bestLap) bestLap = current.lapTime;
        if (current.s1 < bestS1) bestS1 = current.s1;
        if (current.s2 < bestS2) bestS2 = current.s2;
        if (current.s3 < bestS3) bestS3 = current.s3;
      }
    }

    return {
      drv,
      totalTime,
      bestLap: Number.isFinite(bestLap) ? bestLap : current.lapTime,
      bestS1: Number.isFinite(bestS1) ? bestS1 : current.s1,
      bestS2: Number.isFinite(bestS2) ? bestS2 : current.s2,
      bestS3: Number.isFinite(bestS3) ? bestS3 : current.s3,
      pitStops,
      current,
    };
  }).sort((a, b) => a.totalTime - b.totalTime);

  // Overall bests
  let overallBestLap = Infinity;
  let overallBestDriver = 'NOR';
  let overallS1 = Infinity;
  let overallS2 = Infinity;
  let overallS3 = Infinity;

  for (const st of driverStates) {
    if (st.bestLap < overallBestLap) {
      overallBestLap = st.bestLap;
      overallBestDriver = st.drv.code;
    }
    if (st.bestS1 < overallS1) overallS1 = st.bestS1;
    if (st.bestS2 < overallS2) overallS2 = st.bestS2;
    if (st.bestS3 < overallS3) overallS3 = st.bestS3;
  }

  const leaderTime = driverStates[0]!.totalTime;

  const timingTower: TimingTowerEntry[] = driverStates.map((st, idx) => {
    const gapSec = idx === 0 ? 0 : st.totalTime - leaderTime;
    const prevSec = idx === 0 ? 0 : st.totalTime - driverStates[idx - 1]!.totalTime;
    const classify = (val: number, pb: number, ob: number) => {
      if (Math.abs(val - ob) < 0.005) return 'purple' as const;
      if (Math.abs(val - pb) < 0.005) return 'green' as const;
      return 'yellow' as const;
    };

    const isLapped = gapSec > 89;
    return {
      position: idx + 1,
      driverNumber: st.drv.number,
      driverCode: st.drv.code,
      fullName: `${st.drv.firstName} ${st.drv.lastName}`,
      teamName: st.drv.teamName,
      teamColor: st.drv.teamColor,
      gapToLeader: idx === 0 ? 'LEADER' : isLapped ? '+1 LAP' : `+${gapSec.toFixed(3)}`,
      intervalToAhead: idx === 0 ? '—' : `+${prevSec.toFixed(3)}`,
      gapSeconds: Number(gapSec.toFixed(3)),
      intervalSeconds: Number(prevSec.toFixed(3)),
      lastLapSeconds: st.current.lapTime,
      bestLapSeconds: st.bestLap,
      lastLapStatus: classify(st.current.lapTime, st.bestLap, overallBestLap),
      sectors: [
        { timeSeconds: st.current.s1, status: classify(st.current.s1, st.bestS1, overallS1) },
        { timeSeconds: st.current.s2, status: classify(st.current.s2, st.bestS2, overallS2) },
        { timeSeconds: st.current.s3, status: classify(st.current.s3, st.bestS3, overallS3) },
      ],
      tireCompound: st.current.compound,
      tireAgeLaps: st.current.tireAge,
      isNewTire: st.current.tireAge <= 3,
      pitStops: st.pitStops,
      inPit: st.current.isPitOut,
      drsActive: idx > 0 && prevSec <= 1.0 && !st.current.isSc,
      speedTrapKph: Math.round(318 + deterministicNoise(st.drv.number + clampedLap) * 16),
      lapNumber: clampedLap,
      retired: false,
    };
  });

  const allRaceControl: RaceControlMessage[] = [
    {
      id: 'rc-1',
      timestamp: '2026-07-05T14:00:05Z',
      lapNumber: 1,
      category: 'Flag',
      flag: 'GREEN',
      scope: 'Track',
      message: 'GREEN LIGHT — PIT EXIT OPEN — LIGHTS OUT AT SILVERSTONE',
    },
    {
      id: 'rc-2',
      timestamp: '2026-07-05T14:03:18Z',
      lapNumber: 2,
      category: 'Drs',
      scope: 'Track',
      message: 'DRS ENABLED',
    },
    {
      id: 'rc-3',
      timestamp: '2026-07-05T14:19:42Z',
      lapNumber: 13,
      category: 'TrackLimits',
      driverNumber: 16,
      message: 'CAR 16 (LEC) LAP TIME DELETED — TRACK LIMITS AT TURN 9 (COPSE)',
    },
    {
      id: 'rc-4',
      timestamp: '2026-07-05T14:31:09Z',
      lapNumber: 21,
      category: 'CarEvent',
      driverNumber: 4,
      message: 'CAR 4 (NOR) PIT ENTRY — 2.1s STATIONARY STOP (MEDIUM -> HARD)',
    },
    {
      id: 'rc-5',
      timestamp: '2026-07-05T14:41:55Z',
      lapNumber: 28,
      category: 'SafetyCar',
      flag: 'SC',
      scope: 'Track',
      message: 'SAFETY CAR DEPLOYED — DEBRIS AT STOWE CORNER (SECTOR 3)',
    },
    {
      id: 'rc-6',
      timestamp: '2026-07-05T14:46:12Z',
      lapNumber: 30,
      category: 'Flag',
      flag: 'GREEN',
      scope: 'Track',
      message: 'SAFETY CAR IN THIS LAP — TRACK CLEAR — GREEN FLAG',
    },
    {
      id: 'rc-7',
      timestamp: '2026-07-05T14:54:20Z',
      lapNumber: 35,
      category: 'Penalty',
      driverNumber: 30,
      message: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 30 (LAW) — FORCING ANOTHER DRIVER OFF TRACK',
    },
    {
      id: 'rc-8',
      timestamp: '2026-07-05T15:06:11Z',
      lapNumber: 42,
      category: 'CarEvent',
      driverNumber: 4,
      message: 'CAR 4 (NOR) BOXES FOR FRESH SOFT TIRES — FINAL 10-LAP SPRINT TO FLAG',
    },
    {
      id: 'rc-9',
      timestamp: '2026-07-05T15:18:45Z',
      lapNumber: 52,
      category: 'Flag',
      flag: 'CHEQUERED',
      scope: 'Track',
      message: 'CHEQUERED FLAG — BRITISH GRAND PRIX COMPLETE',
    },
  ];

  const activeRc = allRaceControl
    .filter((m) => (m.lapNumber ?? 1) <= clampedLap)
    .reverse();

  let trackStatus: TrackFlagStatus = 'GREEN';
  if (clampedLap === totalLaps) trackStatus = 'CHEQUERED';
  else if (clampedLap === 28 || clampedLap === 29) trackStatus = 'SC';
  else if (clampedLap === 27) trackStatus = 'YELLOW';

  const replayStartMs = Date.parse(session.dateStart);
  const weatherTimestamp = Number.isFinite(replayStartMs)
    ? new Date(replayStartMs + clampedLap * 90_000).toISOString()
    : new Date().toISOString();

  // Circuit-specific baseline climate for offline replay sessions
  const climate =
    session.circuitId === 'monza'
      ? { baseAir: 26.8, baseTrack: 41.2, baseHumidity: 44, pressure: 1016.8, windMs: 2.1, windDir: 175 }
      : session.circuitId === 'monaco'
        ? { baseAir: 23.4, baseTrack: 38.6, baseHumidity: 58, pressure: 1018.2, windMs: 2.9, windDir: 145 }
        : { baseAir: 21.4, baseTrack: 33.2, baseHumidity: 56, pressure: 1014.6, windMs: 4.2, windDir: 225 };

  const airTemp = Number((climate.baseAir + Math.sin(clampedLap * 0.12) * 0.8).toFixed(1));
  const trackTemp = Number((climate.baseTrack - clampedLap * 0.06 + Math.cos(clampedLap * 0.1) * 0.9).toFixed(1));

  return {
    mode: 'replay',
    fetchedAt: new Date().toISOString(),
    session,
    currentLap: clampedLap,
    totalLaps,
    trackStatus,
    fastestLapDriverCode: overallBestDriver,
    fastestLapSeconds: Number(overallBestLap.toFixed(3)),
    timingTower,
    raceControl: activeRc,
    weather: {
      timestamp: weatherTimestamp,
      airTemperatureC: airTemp,
      trackTemperatureC: trackTemp,
      humidityPct: Number((climate.baseHumidity + clampedLap * 0.12).toFixed(1)),
      pressureHpa: climate.pressure,
      windSpeedMs: Number((climate.windMs + Math.sin(clampedLap * 0.25) * 0.9).toFixed(1)),
      windDirectionDeg: (climate.windDir + clampedLap * 2) % 360,
      rainfall: false,
      available: true,
      hadRainInSession: false,
      trackTempRangeC: [
        Number(Math.min(trackTemp, climate.baseTrack - totalLaps * 0.06 - 0.8).toFixed(1)),
        Number(Math.max(trackTemp, climate.baseTrack + 0.9).toFixed(1)),
      ],
      airTempRangeC: [
        Number((climate.baseAir - 0.8).toFixed(1)),
        Number((climate.baseAir + 0.8).toFixed(1)),
      ],
      sampleCount: totalLaps,
    },
    replayProgress: {
      frameIndex: clampedLap,
      totalFrames: totalLaps,
      elapsedSeconds: Math.round(clampedLap * 90),
    },
  };
}

/**
 * Generates realistic distance-aligned telemetry traces (240 points) for a Silverstone-like
 * high-speed circuit with braking zones, Maggotts-Becketts high-speed esses, Hangar Straight DRS,
 * and Vale/Club chicane.
 */
function synthesizeDriverTelemetryTrace(
  drv: ReplayDriverSeed,
  lapNumber: number,
  circuitLengthM: number
): TelemetryDriverTrace {
  const numSamples = 240;
  const lapEval = computeDriverLapTime(drv, lapNumber, 52);

  // Corner profile waypoints: [distanceRatio, targetSpeedKph, brakingZoneWidth]
  const corners: Array<[number, number, number]> = [
    [0.09, 245, 0.02], // Abbey
    [0.16, 118, 0.04], // Village / The Loop
    [0.29, 132, 0.04], // Brooklands / Luffield
    [0.44, 272, 0.02], // Copse
    [0.54, 238, 0.03], // Maggotts
    [0.59, 178, 0.03], // Becketts
    [0.64, 152, 0.03], // Chapel exit
    [0.80, 146, 0.045], // Stowe (end of Hangar Straight)
    [0.91, 96, 0.045], // Vale / Club Chicane
  ];

  // Driver-specific subtle driving style signature (later braking vs higher min speed)
  const brakeShift = (deterministicNoise(drv.number * 17) - 0.5) * 0.008;
  const topSpeedBias = (deterministicNoise(drv.number * 31) - 0.5) * 6.5;
  const cornerSpeedBias = (89.2 - drv.basePaceS) * 5.2;

  const rawPoints: TelemetryPoint[] = [];
  let elapsedS = 0;

  for (let i = 0; i < numSamples; i += 1) {
    const ratio = i / (numSamples - 1);
    const distanceM = ratio * circuitLengthM;

    // Base straightline speed profile (up to ~330 kph)
    let speed = 326 + topSpeedBias;
    let brake = 0;
    let throttle = 100;

    for (const [cRatio, minSpd, width] of corners) {
      const shifted = cRatio + brakeShift;
      const dist = ratio - shifted;
      if (Math.abs(dist) < width * 2.8) {
        const bell = Math.exp(-((dist / width) ** 2));
        const cornerTarget = Math.max(78, minSpd + cornerSpeedBias);
        speed = Math.min(speed, speed - (speed - cornerTarget) * bell);
        if (dist < 0 && dist > -width * 1.45 && minSpd < 220) {
          brake = Math.max(brake, Math.min(100, (1 - Math.abs(dist + width * 0.6) / (width * 1.0)) * 100));
        }
      }
    }

    // Smooth throttle modulation inversely tied to braking & apex
    if (brake > 8) {
      throttle = Math.max(0, 18 - brake * 0.2);
    } else if (speed < 165) {
      throttle = Math.min(100, 45 + (speed - 80) * 0.65);
    } else {
      throttle = 100;
    }

    // DRS zones: Wellington Straight (0.20..0.27) and Hangar Straight (0.68..0.78)
    const drs = (ratio >= 0.2 && ratio <= 0.27) || (ratio >= 0.68 && ratio <= 0.78);
    if (drs) speed += 11.5;

    speed = Math.max(76, Math.min(344, speed));

    const gear =
      speed < 105 ? 2 :
      speed < 140 ? 3 :
      speed < 178 ? 4 :
      speed < 218 ? 5 :
      speed < 258 ? 6 :
      speed < 296 ? 7 : 8;

    const rpm = Math.round(9200 + ((speed % 42) / 42) * 2800 + (throttle / 100) * 600);

    if (i > 0) {
      const stepDist = circuitLengthM / (numSamples - 1);
      const prevSpeed = rawPoints[i - 1]!.speedKph;
      const avgMs = ((prevSpeed + speed) * 0.5) / 3.6;
      elapsedS += stepDist / Math.max(15, avgMs);
    }

    rawPoints.push({
      distanceM: Number(distanceM.toFixed(1)),
      timeS: Number(elapsedS.toFixed(4)),
      speedKph: Number(speed.toFixed(1)),
      throttlePct: Number(Math.max(0, Math.min(100, throttle)).toFixed(1)),
      brakePct: Number(Math.max(0, Math.min(100, brake)).toFixed(1)),
      gear,
      rpm,
      drs,
    });
  }

  // Normalize elapsed timestamps so final point matches exact lapTime
  const rawTotal = rawPoints[rawPoints.length - 1]!.timeS || 1;
  const timeScale = lapEval.lapTime / rawTotal;
  for (const pt of rawPoints) {
    pt.timeS = Number((pt.timeS * timeScale).toFixed(4));
  }

  const maxSpeedKph = Math.max(...rawPoints.map((p) => p.speedKph));
  const avgSpeedKph = rawPoints.reduce((acc, p) => acc + p.speedKph, 0) / rawPoints.length;
  const fullThrottlePct = (rawPoints.filter((p) => p.throttlePct >= 95).length / rawPoints.length) * 100;

  return {
    driverNumber: drv.number,
    driverCode: drv.code,
    fullName: `${drv.firstName} ${drv.lastName}`,
    teamName: drv.teamName,
    teamColor: drv.teamColor,
    lapNumber,
    lapTimeSeconds: lapEval.lapTime,
    tireCompound: lapEval.compound,
    tireAgeLaps: lapEval.tireAge,
    sectorTimes: [lapEval.s1, lapEval.s2, lapEval.s3],
    maxSpeedKph: Number(maxSpeedKph.toFixed(1)),
    avgSpeedKph: Number(avgSpeedKph.toFixed(1)),
    fullThrottlePct: Number(fullThrottlePct.toFixed(1)),
    points: rawPoints,
  };
}

export function buildReplayTelemetryComparison(params: {
  sessionKey?: number;
  driver1?: number;
  driver2?: number;
  lap1?: number;
  lap2?: number;
}): TelemetryComparisonResponse {
  const session = REPLAY_SESSIONS.find((s) => s.sessionKey === params.sessionKey) ?? REPLAY_SESSIONS[0]!;
  const circuit = getCircuitMetadata(session.circuitId);
  const circuitLengthM = Math.round(circuit.lengthKm * 1000);

  const d1 = GRID_2026.find((d) => d.number === params.driver1) ?? GRID_2026[0]!;
  const d2 = GRID_2026.find((d) => d.number === params.driver2) ?? GRID_2026[1]!;

  const lap1 = params.lap1 ?? 46;
  const lap2 = params.lap2 ?? 47;

  const driverA = synthesizeDriverTelemetryTrace(d1, lap1, circuitLengthM);
  const driverB = synthesizeDriverTelemetryTrace(d2, lap2, circuitLengthM);

  const availableLaps = Array.from({ length: 52 }, (_, i) => i + 1);

  return {
    mode: 'replay',
    sessionKey: session.sessionKey,
    sessionName: session.sessionName,
    circuitId: circuit.circuitId,
    circuitName: circuit.name,
    circuitLengthM,
    driverA,
    driverB,
    deltaCurve: computeDeltaCurve(driverA.points, driverB.points),
    availableDrivers: GRID_2026.map((d) => ({
      driverNumber: d.number,
      code: d.code,
      fullName: `${d.firstName} ${d.lastName}`,
      teamColor: d.teamColor,
      availableLaps,
      bestLap: 46,
    })),
  };
}

export function buildReplayStintAnalysis(sessionKey = 99101): StintAnalysisResponse {
  const session = REPLAY_SESSIONS.find((s) => s.sessionKey === sessionKey) ?? REPLAY_SESSIONS[0]!;
  const totalLaps = session.totalLaps ?? 52;

  const allLaps: LapRecord[] = [];
  const stints: TireStintSummary[] = [];

  for (const drv of GRID_2026.slice(0, 10)) {
    drv.strategy.forEach((strat, idx) => {
      const stintLaps: LapRecord[] = [];
      for (let l = strat.startLap; l <= Math.min(strat.endLap, totalLaps); l += 1) {
        const evalLap = computeDriverLapTime(drv, l, totalLaps);
        const rec: LapRecord = {
          driverNumber: drv.number,
          driverCode: drv.code,
          teamColor: drv.teamColor,
          lapNumber: l,
          lapTimeSeconds: evalLap.lapTime,
          sector1Seconds: evalLap.s1,
          sector2Seconds: evalLap.s2,
          sector3Seconds: evalLap.s3,
          tireCompound: evalLap.compound,
          tireAgeLaps: evalLap.tireAge,
          stintNumber: idx + 1,
          isPitOutLap: evalLap.isPitOut,
          isPitInLap: evalLap.isPitIn,
          isSafetyCarLap: evalLap.isSc,
        };
        allLaps.push(rec);
        stintLaps.push(rec);
      }

      const clean = stintLaps.filter((l) => !l.isPitInLap && !l.isPitOutLap && !l.isSafetyCarLap);
      const avg =
        clean.length > 0
          ? clean.reduce((acc, l) => acc + l.lapTimeSeconds, 0) / clean.length
          : 90;

      stints.push({
        driverNumber: drv.number,
        driverCode: drv.code,
        teamColor: drv.teamColor,
        stintNumber: idx + 1,
        compound: strat.compound,
        lapStart: strat.startLap,
        lapEnd: Math.min(strat.endLap, totalLaps),
        stintLength: Math.min(strat.endLap, totalLaps) - strat.startLap + 1,
        avgLapSeconds: Number(avg.toFixed(3)),
        degradationPerLapSeconds: computeDegradationSlope(stintLaps),
        laps: stintLaps,
      });
    });
  }

  return {
    mode: 'replay',
    sessionKey: session.sessionKey,
    sessionName: session.sessionName,
    stints,
    allLaps,
  };
}

const SEASON_2026_SCHEDULE: Array<{
  round: number;
  raceName: string;
  short: string;
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  date: string;
  timeUtc: string;
  hasSprint: boolean;
  winnerCode?: string;
}> = [
  { round: 1, raceName: 'Australian Grand Prix', short: 'AUS', circuitId: 'albert_park', circuitName: 'Albert Park Grand Prix Circuit', locality: 'Melbourne', country: 'Australia', countryCode: 'AUS', lat: -37.8497, lon: 144.968, date: '2026-03-08', timeUtc: '04:00:00Z', hasSprint: false, winnerCode: 'NOR' },
  { round: 2, raceName: 'Chinese Grand Prix', short: 'CHN', circuitId: 'shanghai', circuitName: 'Shanghai International Circuit', locality: 'Shanghai', country: 'China', countryCode: 'CHN', lat: 31.3389, lon: 121.22, date: '2026-03-15', timeUtc: '07:00:00Z', hasSprint: true, winnerCode: 'PIA' },
  { round: 3, raceName: 'Japanese Grand Prix', short: 'JPN', circuitId: 'suzuka', circuitName: 'Suzuka International Racing Course', locality: 'Suzuka', country: 'Japan', countryCode: 'JPN', lat: 34.8431, lon: 136.541, date: '2026-03-29', timeUtc: '05:00:00Z', hasSprint: false, winnerCode: 'VER' },
  { round: 4, raceName: 'Bahrain Grand Prix', short: 'BHR', circuitId: 'bahrain', circuitName: 'Bahrain International Circuit', locality: 'Sakhir', country: 'Bahrain', countryCode: 'BHR', lat: 26.0325, lon: 50.5106, date: '2026-04-12', timeUtc: '15:00:00Z', hasSprint: false, winnerCode: 'PIA' },
  { round: 5, raceName: 'Saudi Arabian Grand Prix', short: 'KSA', circuitId: 'jeddah', circuitName: 'Jeddah Corniche Circuit', locality: 'Jeddah', country: 'Saudi Arabia', countryCode: 'KSA', lat: 21.6319, lon: 39.1044, date: '2026-04-19', timeUtc: '17:00:00Z', hasSprint: false, winnerCode: 'VER' },
  { round: 6, raceName: 'Miami Grand Prix', short: 'MIA', circuitId: 'miami', circuitName: 'Miami International Autodrome', locality: 'Miami', country: 'USA', countryCode: 'USA', lat: 25.9581, lon: -80.2389, date: '2026-05-03', timeUtc: '20:00:00Z', hasSprint: true, winnerCode: 'NOR' },
  { round: 7, raceName: 'Emilia Romagna Grand Prix', short: 'IMO', circuitId: 'imola', circuitName: 'Autodromo Enzo e Dino Ferrari', locality: 'Imola', country: 'Italy', countryCode: 'ITA', lat: 44.3439, lon: 11.7167, date: '2026-05-17', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'LEC' },
  { round: 8, raceName: 'Monaco Grand Prix', short: 'MON', circuitId: 'monaco', circuitName: 'Circuit de Monaco', locality: 'Monte-Carlo', country: 'Monaco', countryCode: 'MON', lat: 43.7347, lon: 7.42056, date: '2026-05-24', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'NOR' },
  { round: 9, raceName: 'Spanish Grand Prix', short: 'ESP', circuitId: 'catalunya', circuitName: 'Circuit de Barcelona-Catalunya', locality: 'Montmeló', country: 'Spain', countryCode: 'ESP', lat: 41.57, lon: 2.26111, date: '2026-06-07', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'PIA' },
  { round: 10, raceName: 'Canadian Grand Prix', short: 'CAN', circuitId: 'villeneuve', circuitName: 'Circuit Gilles Villeneuve', locality: 'Montreal', country: 'Canada', countryCode: 'CAN', lat: 45.5, lon: -73.5228, date: '2026-06-14', timeUtc: '18:00:00Z', hasSprint: false, winnerCode: 'RUS' },
  { round: 11, raceName: 'Austrian Grand Prix', short: 'AUT', circuitId: 'red_bull_ring', circuitName: 'Red Bull Ring', locality: 'Spielberg', country: 'Austria', countryCode: 'AUT', lat: 47.2197, lon: 14.7647, date: '2026-06-28', timeUtc: '13:00:00Z', hasSprint: true, winnerCode: 'NOR' },
  { round: 12, raceName: 'British Grand Prix', short: 'GBR', circuitId: 'silverstone', circuitName: 'Silverstone Circuit', locality: 'Silverstone', country: 'United Kingdom', countryCode: 'GBR', lat: 52.0786, lon: -1.01694, date: '2026-07-05', timeUtc: '14:00:00Z', hasSprint: false, winnerCode: 'NOR' },
  { round: 13, raceName: 'Belgian Grand Prix', short: 'BEL', circuitId: 'spa', circuitName: 'Circuit de Spa-Francorchamps', locality: 'Spa', country: 'Belgium', countryCode: 'BEL', lat: 50.4372, lon: 5.97139, date: '2026-07-26', timeUtc: '13:00:00Z', hasSprint: true, winnerCode: 'PIA' },
  { round: 14, raceName: 'Hungarian Grand Prix', short: 'HUN', circuitId: 'hungaroring', circuitName: 'Hungaroring', locality: 'Budapest', country: 'Hungary', countryCode: 'HUN', lat: 47.5789, lon: 19.2486, date: '2026-08-02', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'HAM' },
  { round: 15, raceName: 'Dutch Grand Prix', short: 'NED', circuitId: 'zandvoort', circuitName: 'Circuit Park Zandvoort', locality: 'Zandvoort', country: 'Netherlands', countryCode: 'NED', lat: 52.3888, lon: 4.54092, date: '2026-08-30', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'VER' },
  { round: 16, raceName: 'Italian Grand Prix', short: 'ITA', circuitId: 'monza', circuitName: 'Autodromo Nazionale Monza', locality: 'Monza', country: 'Italy', countryCode: 'ITA', lat: 45.6156, lon: 9.28111, date: '2026-09-06', timeUtc: '13:00:00Z', hasSprint: false, winnerCode: 'LEC' },
  { round: 17, raceName: 'Azerbaijan Grand Prix', short: 'AZE', circuitId: 'baku', circuitName: 'Baku City Circuit', locality: 'Baku', country: 'Azerbaijan', countryCode: 'AZE', lat: 40.3725, lon: 49.8533, date: '2026-09-20', timeUtc: '11:00:00Z', hasSprint: false, winnerCode: 'PIA' },
  { round: 18, raceName: 'Singapore Grand Prix', short: 'SGP', circuitId: 'marina_bay', circuitName: 'Marina Bay Street Circuit', locality: 'Marina Bay', country: 'Singapore', countryCode: 'SGP', lat: 1.2914, lon: 103.864, date: '2026-10-04', timeUtc: '12:00:00Z', hasSprint: false, winnerCode: 'NOR' },
  { round: 19, raceName: 'United States Grand Prix', short: 'USA', circuitId: 'americas', circuitName: 'Circuit of the Americas', locality: 'Austin', country: 'USA', countryCode: 'USA', lat: 30.1328, lon: -97.6411, date: '2026-10-18', timeUtc: '19:00:00Z', hasSprint: true, winnerCode: 'VER' },
  { round: 20, raceName: 'Mexico City Grand Prix', short: 'MEX', circuitId: 'rodriguez', circuitName: 'Autódromo Hermanos Rodríguez', locality: 'Mexico City', country: 'Mexico', countryCode: 'MEX', lat: 19.4042, lon: -99.0907, date: '2026-10-25', timeUtc: '20:00:00Z', hasSprint: false, winnerCode: 'LEC' },
  { round: 21, raceName: 'São Paulo Grand Prix', short: 'BRA', circuitId: 'interlagos', circuitName: 'Autódromo José Carlos Pace', locality: 'São Paulo', country: 'Brazil', countryCode: 'BRA', lat: -23.7036, lon: -46.6997, date: '2026-11-08', timeUtc: '17:00:00Z', hasSprint: true, winnerCode: 'HAM' },
  { round: 22, raceName: 'Las Vegas Grand Prix', short: 'LVG', circuitId: 'vegas', circuitName: 'Las Vegas Strip Circuit', locality: 'Las Vegas', country: 'USA', countryCode: 'USA', lat: 36.1147, lon: -115.173, date: '2026-11-21', timeUtc: '06:00:00Z', hasSprint: false, winnerCode: 'VER' },
  { round: 23, raceName: 'Qatar Grand Prix', short: 'QAT', circuitId: 'losail', circuitName: 'Lusail International Circuit', locality: 'Lusail', country: 'Qatar', countryCode: 'QAT', lat: 25.49, lon: 51.4542, date: '2026-11-29', timeUtc: '16:00:00Z', hasSprint: true, winnerCode: 'NOR' },
  { round: 24, raceName: 'Abu Dhabi Grand Prix', short: 'UAE', circuitId: 'yas_marina', circuitName: 'Yas Marina Circuit', locality: 'Abu Dhabi', country: 'UAE', countryCode: 'UAE', lat: 24.4672, lon: 54.6031, date: '2026-12-06', timeUtc: '13:00:00Z', hasSprint: false },
];

export function buildReplayCalendar(season = 2026): CalendarResponse {
  const nowMs = Date.now();

  const races: RaceWeekend[] = SEASON_2026_SCHEDULE.map((r) => {
    const raceStartMs = Date.parse(`${r.date}T${r.timeUtc}`);
    const dayMs = 86_400_000;
    const hourMs = 3_600_000;

    const sessions = r.hasSprint
      ? [
          { type: 'Practice 1' as const, startIso: new Date(raceStartMs - 2 * dayMs - 3 * hourMs).toISOString() },
          { type: 'Sprint Qualifying' as const, startIso: new Date(raceStartMs - 2 * dayMs + 1 * hourMs).toISOString() },
          { type: 'Sprint' as const, startIso: new Date(raceStartMs - 1 * dayMs - 3 * hourMs).toISOString() },
          { type: 'Qualifying' as const, startIso: new Date(raceStartMs - 1 * dayMs + 1 * hourMs).toISOString() },
          { type: 'Race' as const, startIso: new Date(raceStartMs).toISOString() },
        ]
      : [
          { type: 'Practice 1' as const, startIso: new Date(raceStartMs - 2 * dayMs - 2.5 * hourMs).toISOString() },
          { type: 'Practice 2' as const, startIso: new Date(raceStartMs - 2 * dayMs + 1 * hourMs).toISOString() },
          { type: 'Practice 3' as const, startIso: new Date(raceStartMs - 1 * dayMs - 2.5 * hourMs).toISOString() },
          { type: 'Qualifying' as const, startIso: new Date(raceStartMs - 1 * dayMs + 1 * hourMs).toISOString() },
          { type: 'Race' as const, startIso: new Date(raceStartMs).toISOString() },
        ];

    const winnerDriver = r.winnerCode ? GRID_2026.find((d) => d.code === r.winnerCode) : undefined;
    const completed = raceStartMs + 2 * hourMs < nowMs;

    return {
      season,
      round: r.round,
      raceName: r.raceName,
      circuitId: r.circuitId,
      circuitName: r.circuitName,
      locality: r.locality,
      country: r.country,
      countryCode: r.countryCode,
      latitude: r.lat,
      longitude: r.lon,
      date: r.date,
      timeUtc: r.timeUtc,
      hasSprint: r.hasSprint,
      completed,
      winner:
        completed && winnerDriver
          ? {
              driverCode: winnerDriver.code,
              driverName: `${winnerDriver.firstName} ${winnerDriver.lastName}`,
              constructorName: winnerDriver.teamName,
              teamColor: winnerDriver.teamColor,
              time: '1:28:14.412',
            }
          : undefined,
      sessions,
    };
  });

  let nextSession: CalendarResponse['nextSession'] = null;
  for (const race of races) {
    for (const s of race.sessions) {
      if (Date.parse(s.startIso) > nowMs) {
        if (!nextSession || s.startIso < nextSession.startIso) {
          nextSession = {
            round: race.round,
            raceName: race.raceName,
            circuitId: race.circuitId,
            sessionType: s.type,
            startIso: s.startIso,
          };
        }
      }
    }
  }

  // Ensure countdown always has an upcoming session even if clock is past Dec 6
  if (!nextSession) {
    const finale = races[races.length - 1]!;
    const fallbackStart = new Date(nowMs + 3 * 86_400_000 + 4 * 3_600_000).toISOString();
    nextSession = {
      round: finale.round,
      raceName: finale.raceName,
      circuitId: finale.circuitId,
      sessionType: 'Race',
      startIso: fallbackStart,
    };
  }

  return {
    mode: 'replay',
    season,
    races,
    nextSession,
  };
}

export function buildReplayStandings(season = 2026): StandingsResponse {
  const drivers: DriverStanding[] = GRID_2026.map((d, idx) => ({
    position: idx + 1,
    driverId: d.lastName.toLowerCase(),
    code: d.code,
    driverNumber: d.number,
    firstName: d.firstName,
    lastName: d.lastName,
    nationality: d.nationality,
    constructorId: d.teamId,
    constructorName: d.teamName,
    teamColor: d.teamColor,
    points: d.points,
    wins: d.wins,
    podiums: d.podiums,
    dnfs: d.dnfs,
    avgFinish: Number((idx * 0.72 + 2.4).toFixed(1)),
  }));

  const constructorBuckets = new Map<string, ConstructorStanding>();
  for (const d of drivers) {
    const existing = constructorBuckets.get(d.constructorId);
    if (!existing) {
      constructorBuckets.set(d.constructorId, {
        position: 0,
        constructorId: d.constructorId,
        name: d.constructorName,
        nationality: d.nationality,
        color: d.teamColor,
        points: d.points,
        wins: d.wins,
        podiums: d.podiums,
      });
    } else {
      existing.points += d.points;
      existing.wins += d.wins;
      existing.podiums += d.podiums;
    }
  }

  const constructors = [...constructorBuckets.values()]
    .sort((a, b) => b.points - a.points)
    .map((c, idx) => ({ ...c, position: idx + 1 }));

  const completedRounds = 23;
  const progression: RoundPointsSnapshot[] = [];

  for (let r = 1; r <= completedRounds; r += 1) {
    const raceMeta = SEASON_2026_SCHEDULE[r - 1]!;
    const frac = r / completedRounds;
    const driverPoints: Record<string, number> = {};
    const constructorPoints: Record<string, number> = {};

    for (const d of drivers) {
      // Smooth non-linear seasonal progression curve ending at exact season total
      const wobble = Math.sin(r * 0.45 + d.driverNumber) * (1 - frac) * 14;
      const pts = r === completedRounds ? d.points : Math.max(0, Math.round(d.points * frac + wobble));
      driverPoints[d.code] = pts;
      constructorPoints[d.constructorId] = (constructorPoints[d.constructorId] ?? 0) + pts;
    }

    progression.push({
      round: r,
      raceName: raceMeta.raceName,
      shortName: raceMeta.short,
      driverPoints,
      constructorPoints,
    });
  }

  // Head-to-head teammate matrix
  const byTeam = new Map<string, DriverStanding[]>();
  for (const d of drivers) {
    const arr = byTeam.get(d.constructorId) ?? [];
    arr.push(d);
    byTeam.set(d.constructorId, arr);
  }

  const headToHead: HeadToHeadRecord[] = [];
  for (const [cid, pair] of byTeam.entries()) {
    if (pair.length >= 2) {
      const [d1, d2] = pair as [DriverStanding, DriverStanding];
      const w1 = Math.min(completedRounds - 1, Math.max(11, Math.round(completedRounds * (d1.points / Math.max(1, d1.points + d2.points)))));
      const w2 = completedRounds - w1;
      headToHead.push({
        constructorId: cid,
        constructorName: d1.constructorName,
        teamColor: d1.teamColor,
        driver1Code: d1.code,
        driver2Code: d2.code,
        raceHeadToHead: [w1, w2],
        qualiHeadToHead: [Math.max(1, w1 - 1), Math.min(completedRounds - 1, w2 + 1)],
        pointsDelta: d1.points - d2.points,
      });
    }
  }

  return {
    mode: 'replay',
    season,
    completedRounds,
    totalRounds: 24,
    drivers,
    constructors,
    progression,
    headToHead,
    remainingRaces: [
      { round: 24, raceName: 'Abu Dhabi Grand Prix', hasSprint: false },
    ],
  };
}

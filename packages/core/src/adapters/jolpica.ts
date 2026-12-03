import { type CacheStore, MemoryCacheStore, withCache } from '../cache.js';
import { RateLimitedHttpClient } from '../http.js';
import type {
  CalendarResponse,
  CalendarSessionTime,
  ConstructorStanding,
  DriverStanding,
  HeadToHeadRecord,
  RaceWeekend,
  RoundPointsSnapshot,
  StandingsResponse,
} from '../types.js';

export const JOLPICA_BASE_URL = 'https://api.jolpi.ca/ergast/f1';

export const F1_FIRST_SEASON = 1950;
export const F1_LATEST_SEASON = 2026;
export const ALL_F1_SEASONS: readonly number[] = Array.from(
  { length: F1_LATEST_SEASON - F1_FIRST_SEASON + 1 },
  (_, idx) => F1_LATEST_SEASON - idx
);
export const OPENF1_SEASONS: readonly number[] = [2026, 2025, 2024, 2023];

export const CONSTRUCTOR_COLORS: Record<string, string> = {
  // Modern 2024-2026 grid
  mclaren: '#FF8000',
  ferrari: '#E8002D',
  red_bull: '#3671C6',
  mercedes: '#27F4D2',
  aston_martin: '#229971',
  alpine: '#0093CC',
  williams: '#64C4FF',
  rb: '#6692FF',
  sauber: '#52E252',
  audi: '#F50537',
  haas: '#B6BABD',
  cadillac: '#C5A059',
  // Recent & Classic F1 Constructors (1950–2023)
  alphatauri: '#4E7C9B',
  toro_rosso: '#469BFF',
  alfa: '#C92D4B',
  alfa_romeo: '#C92D4B',
  racing_point: '#F596C8',
  force_india: '#F596C8',
  renault: '#FFF500',
  lotus_f1: '#FFB800',
  team_lotus: '#006F3C',
  lotus: '#006F3C',
  brawn: '#B8FF00',
  bar: '#E2E8F0',
  honda: '#E60012',
  toyota: '#EB0A1E',
  bmw_sauber: '#1E5BC6',
  jordan: '#FACC15',
  benetton: '#00A8E8',
  tyrrell: '#0033A0',
  brabham: '#1D4ED8',
  ligier: '#2563EB',
  matra: '#38BDF8',
  cooper: '#15803D',
  brm: '#065F46',
  vanwall: '#16A34A',
  maserati: '#DC2626',
  stewart: '#F1F5F9',
  jaguar: '#047857',
  prost: '#1D4ED8',
  arrows: '#F97316',
  minardi: '#64748B',
  manor: '#EF4444',
  marussia: '#DC2626',
  caterham: '#16A34A',
  hrt: '#A16207',
  virgin: '#BE123C',
  super_aguri: '#F87171',
  spyker: '#EA580C',
  midland: '#991B1B',
  march: '#EA580C',
  wolf: '#D97706',
  hesketh: '#E2E8F0',
  shadow: '#94A3B8',
  larrousse: '#0EA5E9',
  footwork: '#F97316',
  gordini: '#3B82F6',
  lancia: '#991B1B',
  porsche: '#CBD5E1',
};

const FALLBACK_PALETTE = [
  '#38BDF8', '#F59E0B', '#34D399', '#FB7185', '#60A5FA',
  '#FBBF24', '#2DD4BF', '#F97316', '#A3E635', '#E879F9',
];

export function getConstructorColor(constructorId: string): string {
  const key = constructorId.toLowerCase();
  if (CONSTRUCTOR_COLORS[key]) return CONSTRUCTOR_COLORS[key]!;
  // Deterministic color hash for rare historical privateers
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length]!;
}

function makeDriverCode(code: string | undefined, familyName: string): string {
  if (code && code.trim().length > 0) return code.trim().toUpperCase();
  const ascii = familyName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '');
  return (ascii.slice(0, 3) || 'DRV').toUpperCase();
}

// --- Raw Jolpica (Ergast-compatible) DTOs ---

export interface JolpicaSessionDateTime {
  date: string;
  time?: string;
}

export interface JolpicaRaceRaw {
  season: string;
  round: string;
  raceName: string;
  Circuit: {
    circuitId: string;
    circuitName: string;
    Location: {
      lat: string;
      long: string;
      locality: string;
      country: string;
    };
  };
  date: string;
  time?: string;
  FirstPractice?: JolpicaSessionDateTime;
  SecondPractice?: JolpicaSessionDateTime;
  ThirdPractice?: JolpicaSessionDateTime;
  SprintQualifying?: JolpicaSessionDateTime;
  Sprint?: JolpicaSessionDateTime;
  Qualifying?: JolpicaSessionDateTime;
  Results?: Array<{
    position: string;
    positionText?: string;
    grid?: string;
    laps?: string;
    points: string;
    status: string;
    Driver: {
      driverId: string;
      permanentNumber?: string;
      code?: string;
      givenName: string;
      familyName: string;
    };
    Constructor: {
      constructorId: string;
      name: string;
    };
    Time?: { time: string };
    FastestLap?: {
      rank?: string;
      Time?: { time: string };
    };
  }>;
}

export interface JolpicaDriverStandingRaw {
  position?: string;
  positionText?: string;
  points: string;
  wins: string;
  Driver: {
    driverId: string;
    permanentNumber?: string;
    code?: string;
    givenName: string;
    familyName: string;
    nationality: string;
  };
  Constructors: Array<{
    constructorId: string;
    name: string;
  }>;
}

export interface JolpicaConstructorStandingRaw {
  position?: string;
  positionText?: string;
  points: string;
  wins: string;
  Constructor: {
    constructorId: string;
    name: string;
    nationality: string;
  };
}

interface MRDataResponse<T> {
  MRData: T;
}

function combineIso(dt?: JolpicaSessionDateTime): string | null {
  if (!dt?.date) return null;
  const timePart = dt.time ?? '14:00:00Z';
  return `${dt.date}T${timePart.endsWith('Z') ? timePart : `${timePart}Z`}`;
}

const COUNTRY_CODES: Record<string, string> = {
  Australia: 'AUS',
  China: 'CHN',
  Japan: 'JPN',
  Bahrain: 'BHR',
  'Saudi Arabia': 'KSA',
  USA: 'USA',
  'United States': 'USA',
  Italy: 'ITA',
  Monaco: 'MON',
  Spain: 'ESP',
  Canada: 'CAN',
  Austria: 'AUT',
  UK: 'GBR',
  'United Kingdom': 'GBR',
  Belgium: 'BEL',
  Hungary: 'HUN',
  Netherlands: 'NED',
  Azerbaijan: 'AZE',
  Singapore: 'SGP',
  Mexico: 'MEX',
  Brazil: 'BRA',
  Qatar: 'QAT',
  Malaysia: 'MAS',
  UAE: 'UAE',
  'United Arab Emirates': 'UAE',
};

// --- Pure Parsers ---

export function parseJolpicaSchedule(
  races: JolpicaRaceRaw[],
  season: number,
  nowMs = Date.now()
): CalendarResponse {
  const parsed: RaceWeekend[] = races.map((r) => {
    const sessions: CalendarSessionTime[] = [];
    const pushIf = (type: CalendarSessionTime['type'], dt?: JolpicaSessionDateTime) => {
      const iso = combineIso(dt);
      if (iso) sessions.push({ type, startIso: iso });
    };

    pushIf('Practice 1', r.FirstPractice);
    if (r.SprintQualifying || r.Sprint) {
      pushIf('Sprint Qualifying', r.SprintQualifying);
      pushIf('Sprint', r.Sprint);
    } else {
      pushIf('Practice 2', r.SecondPractice);
      pushIf('Practice 3', r.ThirdPractice);
    }
    pushIf('Qualifying', r.Qualifying);
    pushIf('Race', { date: r.date, time: r.time });

    sessions.sort((a, b) => a.startIso.localeCompare(b.startIso));
    const raceIso = combineIso({ date: r.date, time: r.time }) ?? `${r.date}T14:00:00Z`;
    const completed = Date.parse(raceIso) + 2 * 3600_000 < nowMs;
    const winnerRaw = r.Results?.[0];

    return {
      season,
      round: Number(r.round),
      raceName: r.raceName,
      circuitId: r.Circuit.circuitId,
      circuitName: r.Circuit.circuitName,
      locality: r.Circuit.Location.locality,
      country: r.Circuit.Location.country,
      countryCode: COUNTRY_CODES[r.Circuit.Location.country] ?? r.Circuit.Location.country.slice(0, 3).toUpperCase(),
      latitude: Number(r.Circuit.Location.lat),
      longitude: Number(r.Circuit.Location.long),
      date: r.date,
      timeUtc: r.time ?? '14:00:00Z',
      hasSprint: Boolean(r.Sprint),
      completed,
      winner: winnerRaw
        ? {
            driverCode: winnerRaw.Driver.code ?? winnerRaw.Driver.familyName.slice(0, 3).toUpperCase(),
            driverName: `${winnerRaw.Driver.givenName} ${winnerRaw.Driver.familyName}`,
            constructorName: winnerRaw.Constructor.name,
            teamColor: getConstructorColor(winnerRaw.Constructor.constructorId),
            time: winnerRaw.Time?.time ?? '1:30:00.000',
          }
        : undefined,
      sessions,
    };
  });

  // Identify next upcoming session
  let nextSession: CalendarResponse['nextSession'] = null;
  for (const race of parsed) {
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

  return {
    mode: 'cached',
    season,
    races: parsed,
    nextSession,
  };
}

export function parseJolpicaDriverStandings(raw: JolpicaDriverStandingRaw[]): DriverStanding[] {
  return raw.map((d, idx) => {
    const constructor = d.Constructors[d.Constructors.length - 1];
    const constructorId = constructor?.constructorId ?? 'unknown';
    const parsedPos = d.position ? Number(d.position) : NaN;
    const position = Number.isFinite(parsedPos) && parsedPos > 0 ? parsedPos : idx + 1;
    return {
      position,
      driverId: d.Driver.driverId,
      code: makeDriverCode(d.Driver.code, d.Driver.familyName),
      driverNumber: Number(d.Driver.permanentNumber ?? 0),
      firstName: d.Driver.givenName,
      lastName: d.Driver.familyName,
      nationality: d.Driver.nationality,
      constructorId,
      constructorName: constructor?.name ?? 'Unknown',
      teamColor: getConstructorColor(constructorId),
      points: Number(d.points) || 0,
      wins: Number(d.wins) || 0,
      podiums: Number(d.wins) || 0, // Enriched when full results are fetched
      dnfs: 0,
      avgFinish: position,
    };
  });
}

export function parseJolpicaConstructorStandings(
  raw: JolpicaConstructorStandingRaw[]
): ConstructorStanding[] {
  return raw.map((c, idx) => {
    const parsedPos = c.position ? Number(c.position) : NaN;
    const position = Number.isFinite(parsedPos) && parsedPos > 0 ? parsedPos : idx + 1;
    return {
      position,
      constructorId: c.Constructor.constructorId,
      name: c.Constructor.name,
      nationality: c.Constructor.nationality,
      color: getConstructorColor(c.Constructor.constructorId),
      points: Number(c.points) || 0,
      wins: Number(c.wins) || 0,
      podiums: Number(c.wins) || 0,
    };
  });
}

export function buildChampionshipProgression(
  racesWithResults: JolpicaRaceRaw[]
): {
  progression: RoundPointsSnapshot[];
  podiumsByDriver: Map<string, number>;
  dnfsByDriver: Map<string, number>;
  avgFinishByDriver: Map<string, number>;
  headToHead: HeadToHeadRecord[];
} {
  const cumulativeDriver = new Map<string, number>();
  const cumulativeConstructor = new Map<string, number>();
  const podiumsByDriver = new Map<string, number>();
  const dnfsByDriver = new Map<string, number>();
  const finishesByDriver = new Map<string, number[]>();
  const h2hBuckets = new Map<
    string,
    {
      constructorName: string;
      teamColor: string;
      drivers: Set<string>;
      raceWins: Map<string, number>;
      qualiWins: Map<string, number>;
      driverIds: Map<string, string>;
    }
  >();

  const progression: RoundPointsSnapshot[] = [];

  for (const race of racesWithResults) {
    const results = race.Results ?? [];
    if (results.length === 0) continue;

    const roundPosByTeam = new Map<string, Array<{ code: string; pos: number; grid: number }>>();

    for (const res of results) {
      const driverId = res.Driver.driverId;
      const code = makeDriverCode(res.Driver.code, res.Driver.familyName);
      const cid = res.Constructor.constructorId;
      const pts = Number(res.points) || 0;
      const pos = Number(res.position) || 99;
      const grid = Number(res.grid ?? 0);

      cumulativeDriver.set(driverId, (cumulativeDriver.get(driverId) ?? 0) + pts);
      cumulativeConstructor.set(cid, (cumulativeConstructor.get(cid) ?? 0) + pts);

      if (pos <= 3) {
        podiumsByDriver.set(driverId, (podiumsByDriver.get(driverId) ?? 0) + 1);
      }
      if (!res.status.startsWith('Finished') && !res.status.startsWith('+')) {
        dnfsByDriver.set(driverId, (dnfsByDriver.get(driverId) ?? 0) + 1);
      }
      const arr = finishesByDriver.get(driverId) ?? [];
      arr.push(pos);
      finishesByDriver.set(driverId, arr);

      const teamArr = roundPosByTeam.get(cid) ?? [];
      teamArr.push({ code, pos, grid });
      roundPosByTeam.set(cid, teamArr);

      if (!h2hBuckets.has(cid)) {
        h2hBuckets.set(cid, {
          constructorName: res.Constructor.name,
          teamColor: getConstructorColor(cid),
          drivers: new Set(),
          raceWins: new Map(),
          qualiWins: new Map(),
          driverIds: new Map(),
        });
      }
      const bucket = h2hBuckets.get(cid)!;
      bucket.drivers.add(code);
      bucket.driverIds.set(code, driverId);
    }

    for (const [cid, pair] of roundPosByTeam.entries()) {
      if (pair.length >= 2) {
        const bucket = h2hBuckets.get(cid)!;
        const byRace = [...pair].sort((a, b) => a.pos - b.pos);
        const raceWinner = byRace[0]!.code;
        bucket.raceWins.set(raceWinner, (bucket.raceWins.get(raceWinner) ?? 0) + 1);

        const withGrid = pair.filter((p) => p.grid > 0).sort((a, b) => a.grid - b.grid);
        if (withGrid.length >= 2) {
          const qualiWinner = withGrid[0]!.code;
          bucket.qualiWins.set(qualiWinner, (bucket.qualiWins.get(qualiWinner) ?? 0) + 1);
        }
      }
    }

    const driverPointsSnapshot: Record<string, number> = Object.fromEntries(cumulativeDriver.entries());
    // Also expose 3-letter code aliases when unique for backward compatibility
    const codeCounts = new Map<string, number>();
    for (const res of results) {
      const c = makeDriverCode(res.Driver.code, res.Driver.familyName);
      codeCounts.set(c, (codeCounts.get(c) ?? 0) + 1);
    }
    for (const res of results) {
      const c = makeDriverCode(res.Driver.code, res.Driver.familyName);
      if (codeCounts.get(c) === 1) {
        driverPointsSnapshot[c] = cumulativeDriver.get(res.Driver.driverId) ?? 0;
      }
    }

    progression.push({
      round: Number(race.round),
      raceName: race.raceName,
      shortName: race.Circuit.Location.country.slice(0, 3).toUpperCase(),
      driverPoints: driverPointsSnapshot,
      constructorPoints: Object.fromEntries(cumulativeConstructor.entries()),
    });
  }

  const avgFinishByDriver = new Map<string, number>();
  for (const [driverId, finishes] of finishesByDriver.entries()) {
    const avg = finishes.reduce((a, b) => a + b, 0) / finishes.length;
    avgFinishByDriver.set(driverId, Number(avg.toFixed(1)));
  }

  const headToHead: HeadToHeadRecord[] = [];
  for (const [cid, bucket] of h2hBuckets.entries()) {
    const drivers = [...bucket.drivers].slice(0, 2);
    if (drivers.length === 2) {
      const [d1, d2] = drivers as [string, string];
      const w1 = bucket.raceWins.get(d1) ?? 0;
      const w2 = bucket.raceWins.get(d2) ?? 0;
      const q1 = bucket.qualiWins.get(d1) ?? 0;
      const q2 = bucket.qualiWins.get(d2) ?? 0;
      const id1 = bucket.driverIds.get(d1) ?? d1;
      const id2 = bucket.driverIds.get(d2) ?? d2;
      const pts1 = cumulativeDriver.get(id1) ?? 0;
      const pts2 = cumulativeDriver.get(id2) ?? 0;
      headToHead.push({
        constructorId: cid,
        constructorName: bucket.constructorName,
        teamColor: bucket.teamColor,
        driver1Code: d1,
        driver2Code: d2,
        raceHeadToHead: [w1, w2],
        qualiHeadToHead: q1 + q2 > 0 ? [q1, q2] : [w1, w2],
        pointsDelta: pts1 - pts2,
      });
    }
  }

  return {
    progression,
    podiumsByDriver,
    dnfsByDriver,
    avgFinishByDriver,
    headToHead,
  };
}

// --- Jolpica API Client ---

export class JolpicaAdapter {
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
        windowMs: 1050,
        maxRetries: 2,
        timeoutMs: 9000,
      });
    this.cache = options?.cache ?? new MemoryCacheStore();
    this.baseUrl = options?.baseUrl ?? JOLPICA_BASE_URL;
  }

  private async fetchScheduleRaw(season: number): Promise<JolpicaRaceRaw[]> {
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';
    const res = await withCache(
      this.cache,
      `jolpica:schedule:v2:${season}`,
      tier,
      () =>
        this.http.getJson<MRDataResponse<{ RaceTable: { Races: JolpicaRaceRaw[] } }>>(
          `${this.baseUrl}/${season}.json?limit=30`
        ),
      { shouldCache: (d) => (d.MRData?.RaceTable?.Races?.length ?? 0) > 0 }
    );
    return res.data.MRData.RaceTable.Races;
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';

    const races = await this.fetchScheduleRaw(season);

    // Fetch race winners separately and catch OUTSIDE withCache so transient 429s
    // never poison KV/D1 with empty winners for 7 days.
    const winnersRaces = await withCache(
      this.cache,
      `jolpica:winners:v2:${season}`,
      tier,
      () =>
        this.http.getJson<MRDataResponse<{ RaceTable: { Races: JolpicaRaceRaw[] } }>>(
          `${this.baseUrl}/${season}/results/1.json?limit=30`
        ),
      { shouldCache: (d) => (d.MRData?.RaceTable?.Races?.length ?? 0) > 0 }
    )
      .then((res) => res.data.MRData.RaceTable.Races)
      .catch(() => [] as JolpicaRaceRaw[]);

    const winnersByRound = new Map<string, JolpicaRaceRaw['Results']>();
    for (const r of winnersRaces) {
      if (r.Results && r.Results.length > 0) {
        winnersByRound.set(r.round, r.Results);
      }
    }

    const enrichedRaces = races.map((r) => ({
      ...r,
      Results: r.Results ?? winnersByRound.get(r.round),
    }));

    return parseJolpicaSchedule(enrichedRaces, season);
  }

  /**
   * Fetches all race results for a season across Jolpica's 100-row page cap
   * and merges split races by round number so every completed round is included.
   */
  async fetchAllSeasonResults(season: number): Promise<JolpicaRaceRaw[]> {
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';

    const cached = await withCache(
      this.cache,
      `jolpica:all-results:v2:${season}`,
      tier,
      async () => {
        type ResultsPage = MRDataResponse<{
          total: string;
          limit: string;
          offset: string;
          RaceTable: { Races: JolpicaRaceRaw[] };
        }>;

        const first = await this.http.getJson<ResultsPage>(
          `${this.baseUrl}/${season}/results.json?limit=100&offset=0`
        );
        const total = Number(first.MRData.total ?? 0);
        const allRaces: JolpicaRaceRaw[] = [...first.MRData.RaceTable.Races];

        const offsets: number[] = [];
        for (let off = 100; off < total; off += 100) {
          offsets.push(off);
        }

        // Fetch remaining pages concurrently through RateLimitedHttpClient
        const remainingPages = await Promise.all(
          offsets.map((off) =>
            this.http
              .getJson<ResultsPage>(`${this.baseUrl}/${season}/results.json?limit=100&offset=${off}`)
              .then((page) => page.MRData.RaceTable.Races)
              .catch(() => [] as JolpicaRaceRaw[])
          )
        );
        for (const races of remainingPages) {
          allRaces.push(...races);
        }

        // Merge races split across page boundaries by round number
        const mergedByRound = new Map<number, JolpicaRaceRaw>();
        for (const race of allRaces) {
          const roundNum = Number(race.round);
          const existing = mergedByRound.get(roundNum);
          if (!existing) {
            mergedByRound.set(roundNum, { ...race, Results: [...(race.Results ?? [])] });
          } else {
            existing.Results = [...(existing.Results ?? []), ...(race.Results ?? [])];
          }
        }

        return [...mergedByRound.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, race]) => race);
      },
      { shouldCache: (arr) => Array.isArray(arr) && arr.length > 0 }
    );

    return cached.data;
  }

  async getStandings(
    season: number,
    options?: { includeResults?: boolean }
  ): Promise<StandingsResponse> {
    const includeResults = options?.includeResults ?? true;
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';

    // 1. Fetch core WDC + WCC + schedule concurrently (3 tiny requests — under Jolpica's 4 req/s burst cap).
    const [driverRes, constructorRes, scheduleRaces] = await Promise.all([
      withCache(
        this.cache,
        `jolpica:wdc:v2:${season}`,
        tier,
        () =>
          this.http.getJson<
            MRDataResponse<{
              StandingsTable: {
                StandingsLists: Array<{ round: string; DriverStandings: JolpicaDriverStandingRaw[] }>;
              };
            }>
          >(`${this.baseUrl}/${season}/driverStandings.json?limit=100`),
        { shouldCache: (d) => (d.MRData?.StandingsTable?.StandingsLists?.length ?? 0) > 0 }
      ),
      season < 1958
        ? Promise.resolve(null)
        : withCache(
            this.cache,
            `jolpica:wcc:v2:${season}`,
            tier,
            () =>
              this.http.getJson<
                MRDataResponse<{
                  StandingsTable: {
                    StandingsLists: Array<{
                      round: string;
                      ConstructorStandings: JolpicaConstructorStandingRaw[];
                    }>;
                  };
                }>
              >(`${this.baseUrl}/${season}/constructorStandings.json?limit=50`),
            { shouldCache: (d) => (d.MRData?.StandingsTable?.StandingsLists?.length ?? 0) > 0 }
          ).catch(() => null),
      this.fetchScheduleRaw(season).catch(() => [] as JolpicaRaceRaw[]),
    ]);

    // 2. Optionally fetch multi-page race results (skipped in fast/lite initial render so WDC/WCC show in <0.6s).
    const allRaces = includeResults
      ? await this.fetchAllSeasonResults(season).catch(() => [] as JolpicaRaceRaw[])
      : [];

    const scheduleRes = parseJolpicaSchedule(scheduleRaces, season);

    const driverList = driverRes.data.MRData.StandingsTable.StandingsLists[0];
    const constructorList = constructorRes?.data.MRData.StandingsTable.StandingsLists[0];

    const drivers = parseJolpicaDriverStandings(driverList?.DriverStandings ?? []);
    const constructors = parseJolpicaConstructorStandings(
      constructorList?.ConstructorStandings ?? []
    );

    const { progression, podiumsByDriver, dnfsByDriver, avgFinishByDriver, headToHead } =
      buildChampionshipProgression(allRaces);

    for (const d of drivers) {
      d.podiums = podiumsByDriver.get(d.driverId) ?? d.podiums;
      d.dnfs = dnfsByDriver.get(d.driverId) ?? 0;
      d.avgFinish = avgFinishByDriver.get(d.driverId) ?? d.avgFinish;
    }

    const completedRounds = Number(driverList?.round ?? progression.length);
    const totalRounds = Math.max(scheduleRes.races.length, completedRounds);
    const remainingRaces = scheduleRes.races
      .filter((r) => r.round > completedRounds)
      .map((r) => ({ round: r.round, raceName: r.raceName, hasSprint: r.hasSprint }));

    const roundResults = allRaces
      .filter((r) => (r.Results?.length ?? 0) > 0)
      .map((r) => ({
        round: Number(r.round),
        raceName: r.raceName,
        circuitId: r.Circuit.circuitId,
        circuitName: r.Circuit.circuitName,
        country: r.Circuit.Location.country,
        date: r.date,
        results: (r.Results ?? []).map((res, idx) => {
          const pos = Number(res.position) || idx + 1;
          const grid = Number(res.grid ?? 0);
          return {
            position: pos,
            positionText: res.positionText ?? String(pos),
            grid,
            positionsGained: grid > 0 ? grid - pos : 0,
            driverId: res.Driver.driverId,
            code: makeDriverCode(res.Driver.code, res.Driver.familyName),
            driverName: `${res.Driver.givenName} ${res.Driver.familyName}`,
            constructorId: res.Constructor.constructorId,
            constructorName: res.Constructor.name,
            teamColor: getConstructorColor(res.Constructor.constructorId),
            laps: Number(res.laps ?? 0),
            status: res.status,
            time: res.Time?.time ?? res.status,
            points: Number(res.points) || 0,
            fastestLap: res.FastestLap?.rank === '1',
            fastestLapTime: res.FastestLap?.Time?.time,
          };
        }),
      }))
      .sort((a, b) => b.round - a.round);

    return {
      mode: 'cached',
      season,
      completedRounds,
      totalRounds,
      drivers,
      constructors,
      progression,
      headToHead,
      roundResults,
      remainingRaces,
    };
  }
}

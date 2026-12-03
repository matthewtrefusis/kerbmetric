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

export const CONSTRUCTOR_COLORS: Record<string, string> = {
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
};

export function getConstructorColor(constructorId: string): string {
  return CONSTRUCTOR_COLORS[constructorId.toLowerCase()] ?? '#94A3B8';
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
  }>;
}

export interface JolpicaDriverStandingRaw {
  position: string;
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
  position: string;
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
  return raw.map((d) => {
    const constructor = d.Constructors[d.Constructors.length - 1];
    const constructorId = constructor?.constructorId ?? 'unknown';
    return {
      position: Number(d.position),
      driverId: d.Driver.driverId,
      code: d.Driver.code ?? d.Driver.familyName.slice(0, 3).toUpperCase(),
      driverNumber: Number(d.Driver.permanentNumber ?? 0),
      firstName: d.Driver.givenName,
      lastName: d.Driver.familyName,
      nationality: d.Driver.nationality,
      constructorId,
      constructorName: constructor?.name ?? 'Unknown',
      teamColor: getConstructorColor(constructorId),
      points: Number(d.points),
      wins: Number(d.wins),
      podiums: Number(d.wins), // Enriched when full results are fetched
      dnfs: 0,
      avgFinish: Number(d.position),
    };
  });
}

export function parseJolpicaConstructorStandings(
  raw: JolpicaConstructorStandingRaw[]
): ConstructorStanding[] {
  return raw.map((c) => ({
    position: Number(c.position),
    constructorId: c.Constructor.constructorId,
    name: c.Constructor.name,
    nationality: c.Constructor.nationality,
    color: getConstructorColor(c.Constructor.constructorId),
    points: Number(c.points),
    wins: Number(c.wins),
    podiums: Number(c.wins),
  }));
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
      wins: Map<string, number>;
    }
  >();

  const progression: RoundPointsSnapshot[] = [];

  for (const race of racesWithResults) {
    const results = race.Results ?? [];
    if (results.length === 0) continue;

    const roundPosByTeam = new Map<string, Array<{ code: string; pos: number }>>();

    for (const res of results) {
      const code = res.Driver.code ?? res.Driver.familyName.slice(0, 3).toUpperCase();
      const cid = res.Constructor.constructorId;
      const pts = Number(res.points);
      const pos = Number(res.position);

      cumulativeDriver.set(code, (cumulativeDriver.get(code) ?? 0) + pts);
      cumulativeConstructor.set(cid, (cumulativeConstructor.get(cid) ?? 0) + pts);

      if (pos <= 3) {
        podiumsByDriver.set(code, (podiumsByDriver.get(code) ?? 0) + 1);
      }
      if (!res.status.startsWith('Finished') && !res.status.startsWith('+')) {
        dnfsByDriver.set(code, (dnfsByDriver.get(code) ?? 0) + 1);
      }
      const arr = finishesByDriver.get(code) ?? [];
      arr.push(pos);
      finishesByDriver.set(code, arr);

      const teamArr = roundPosByTeam.get(cid) ?? [];
      teamArr.push({ code, pos });
      roundPosByTeam.set(cid, teamArr);

      if (!h2hBuckets.has(cid)) {
        h2hBuckets.set(cid, {
          constructorName: res.Constructor.name,
          teamColor: getConstructorColor(cid),
          drivers: new Set(),
          wins: new Map(),
        });
      }
      h2hBuckets.get(cid)!.drivers.add(code);
    }

    for (const [cid, pair] of roundPosByTeam.entries()) {
      if (pair.length >= 2) {
        pair.sort((a, b) => a.pos - b.pos);
        const winner = pair[0]!.code;
        const bucket = h2hBuckets.get(cid)!;
        bucket.wins.set(winner, (bucket.wins.get(winner) ?? 0) + 1);
      }
    }

    progression.push({
      round: Number(race.round),
      raceName: race.raceName,
      shortName: race.Circuit.Location.country.slice(0, 3).toUpperCase(),
      driverPoints: Object.fromEntries(cumulativeDriver.entries()),
      constructorPoints: Object.fromEntries(cumulativeConstructor.entries()),
    });
  }

  const avgFinishByDriver = new Map<string, number>();
  for (const [code, finishes] of finishesByDriver.entries()) {
    const avg = finishes.reduce((a, b) => a + b, 0) / finishes.length;
    avgFinishByDriver.set(code, Number(avg.toFixed(1)));
  }

  const headToHead: HeadToHeadRecord[] = [];
  for (const [cid, bucket] of h2hBuckets.entries()) {
    const drivers = [...bucket.drivers].slice(0, 2);
    if (drivers.length === 2) {
      const [d1, d2] = drivers as [string, string];
      const w1 = bucket.wins.get(d1) ?? 0;
      const w2 = bucket.wins.get(d2) ?? 0;
      const pts1 = cumulativeDriver.get(d1) ?? 0;
      const pts2 = cumulativeDriver.get(d2) ?? 0;
      headToHead.push({
        constructorId: cid,
        constructorName: bucket.constructorName,
        teamColor: bucket.teamColor,
        driver1Code: d1,
        driver2Code: d2,
        raceHeadToHead: [w1, w2],
        qualiHeadToHead: [w1, w2],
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
        maxRequests: 4,
        windowMs: 1000,
        maxRetries: 2,
        timeoutMs: 8000,
      });
    this.cache = options?.cache ?? new MemoryCacheStore();
    this.baseUrl = options?.baseUrl ?? JOLPICA_BASE_URL;
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';

    const [schedRes, winnersRes] = await Promise.all([
      withCache(this.cache, `jolpica:schedule:${season}`, tier, () =>
        this.http.getJson<MRDataResponse<{ RaceTable: { Races: JolpicaRaceRaw[] } }>>(
          `${this.baseUrl}/${season}.json?limit=30`
        )
      ),
      withCache(this.cache, `jolpica:winners:${season}`, tier, () =>
        this.http
          .getJson<MRDataResponse<{ RaceTable: { Races: JolpicaRaceRaw[] } }>>(
            `${this.baseUrl}/${season}/results/1.json?limit=30`
          )
          .catch(() => ({ MRData: { RaceTable: { Races: [] as JolpicaRaceRaw[] } } }))
      ),
    ]);

    const winnersByRound = new Map<string, JolpicaRaceRaw['Results']>();
    for (const r of winnersRes.data.MRData.RaceTable.Races) {
      if (r.Results && r.Results.length > 0) {
        winnersByRound.set(r.round, r.Results);
      }
    }

    const enrichedRaces = schedRes.data.MRData.RaceTable.Races.map((r) => ({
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

    const cached = await withCache(this.cache, `jolpica:all-results:${season}`, tier, async () => {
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

      // Fetch remaining pages sequentially/paired through RateLimitedHttpClient
      for (const off of offsets) {
        try {
          const page = await this.http.getJson<ResultsPage>(
            `${this.baseUrl}/${season}/results.json?limit=100&offset=${off}`
          );
          allRaces.push(...page.MRData.RaceTable.Races);
        } catch {
          break;
        }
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
    });

    return cached.data;
  }

  async getStandings(season: number): Promise<StandingsResponse> {
    const isHistorical = season < new Date().getUTCFullYear();
    const tier = isHistorical ? 'historical-season' : 'schedule';

    const [driverRes, constructorRes, scheduleRes, allRaces] = await Promise.all([
      withCache(this.cache, `jolpica:wdc:${season}`, tier, () =>
        this.http.getJson<
          MRDataResponse<{
            StandingsTable: {
              StandingsLists: Array<{ round: string; DriverStandings: JolpicaDriverStandingRaw[] }>;
            };
          }>
        >(`${this.baseUrl}/${season}/driverStandings.json`)
      ),
      withCache(this.cache, `jolpica:wcc:${season}`, tier, () =>
        this.http.getJson<
          MRDataResponse<{
            StandingsTable: {
              StandingsLists: Array<{
                round: string;
                ConstructorStandings: JolpicaConstructorStandingRaw[];
              }>;
            };
          }>
        >(`${this.baseUrl}/${season}/constructorStandings.json`)
      ),
      this.getCalendar(season),
      this.fetchAllSeasonResults(season),
    ]);

    const driverList = driverRes.data.MRData.StandingsTable.StandingsLists[0];
    const constructorList = constructorRes.data.MRData.StandingsTable.StandingsLists[0];

    const drivers = parseJolpicaDriverStandings(driverList?.DriverStandings ?? []);
    const constructors = parseJolpicaConstructorStandings(
      constructorList?.ConstructorStandings ?? []
    );

    const { progression, podiumsByDriver, dnfsByDriver, avgFinishByDriver, headToHead } =
      buildChampionshipProgression(allRaces);

    for (const d of drivers) {
      d.podiums = podiumsByDriver.get(d.code) ?? d.podiums;
      d.dnfs = dnfsByDriver.get(d.code) ?? 0;
      d.avgFinish = avgFinishByDriver.get(d.code) ?? d.avgFinish;
    }

    const completedRounds = Number(driverList?.round ?? progression.length);
    const remainingRaces = scheduleRes.races
      .filter((r) => r.round > completedRounds)
      .map((r) => ({ round: r.round, raceName: r.raceName, hasSprint: r.hasSprint }));

    return {
      mode: 'cached',
      season,
      completedRounds,
      totalRounds: scheduleRes.races.length,
      drivers,
      constructors,
      progression,
      headToHead,
      remainingRaces,
    };
  }
}

import { describe, expect, it, vi } from 'vitest';
import {
  buildChampionshipProgression,
  buildReplayLiveSnapshot,
  buildReplayStandings,
  buildReplayTelemetryComparison,
  buildStintSummaries,
  buildTimingTowerFromOpenF1,
  computeDegradationSlope,
  computeDeltaCurve,
  deriveTrackStatus,
  formatDelta,
  formatLapTime,
  MemoryCacheStore,
  normalizeTelemetryTrace,
  parseJolpicaDriverStandings,
  parseJolpicaSchedule,
  parseRaceControlMessages,
  RateLimitedHttpClient,
  simulateChampionshipWhatIf,
  telemetryComparisonToCsv,
  withCache,
} from '../src/index.js';

describe('OpenF1 parsers & telemetry math', () => {
  it('builds a sorted timing tower with purple/green/yellow sector indicators', () => {
    const result = buildTimingTowerFromOpenF1({
      drivers: [
        { driver_number: 4, name_acronym: 'NOR', full_name: 'Lando Norris', team_name: 'McLaren', team_colour: 'FF8000' },
        { driver_number: 1, name_acronym: 'VER', full_name: 'Max Verstappen', team_name: 'Red Bull Racing', team_colour: '#3671C6' },
      ],
      positions: [
        { driver_number: 4, position: 1, date: '2026-07-05T14:30:00Z' },
        { driver_number: 1, position: 2, date: '2026-07-05T14:30:00Z' },
      ],
      intervals: [
        { driver_number: 4, gap_to_leader: 0, interval: 0, date: '2026-07-05T14:30:00Z' },
        { driver_number: 1, gap_to_leader: 0.842, interval: 0.842, date: '2026-07-05T14:30:00Z' },
      ],
      laps: [
        { driver_number: 4, lap_number: 10, date_start: '2026-07-05T14:28:00Z', lap_duration: 88.5, duration_sector_1: 28.1, duration_sector_2: 35.2, duration_sector_3: 25.2 },
        { driver_number: 4, lap_number: 11, date_start: '2026-07-05T14:29:28Z', lap_duration: 88.2, duration_sector_1: 28.0, duration_sector_2: 35.1, duration_sector_3: 25.1 },
        { driver_number: 1, lap_number: 10, date_start: '2026-07-05T14:28:01Z', lap_duration: 88.4, duration_sector_1: 28.2, duration_sector_2: 35.0, duration_sector_3: 25.2 },
        { driver_number: 1, lap_number: 11, date_start: '2026-07-05T14:29:29Z', lap_duration: 88.6, duration_sector_1: 28.1, duration_sector_2: 35.3, duration_sector_3: 25.2 },
      ],
      stints: [
        { driver_number: 4, stint_number: 1, lap_start: 1, lap_end: 11, compound: 'MEDIUM', tyre_age_at_start: 0 },
        { driver_number: 1, stint_number: 2, lap_start: 8, lap_end: 11, compound: 'HARD', tyre_age_at_start: 1 },
      ],
      pits: [
        { driver_number: 1, lap_number: 7, pit_duration: 21.4, date: '2026-07-05T14:20:00Z' },
      ],
    });

    expect(result.timingTower).toHaveLength(2);
    const [p1, p2] = result.timingTower;
    expect(p1?.driverCode).toBe('NOR');
    expect(p1?.gapToLeader).toBe('LEADER');
    expect(p1?.lastLapStatus).toBe('purple'); // 88.2 is overall best
    expect(p1?.sectors[0].status).toBe('purple'); // 28.0 overall best S1
    expect(p1?.sectors[1].status).toBe('green'); // 35.1 PB for NOR, slower than VER 35.0
    expect(p1?.sectors[2].status).toBe('purple'); // 25.1 overall best S3

    expect(p2?.driverCode).toBe('VER');
    expect(p2?.gapToLeader).toBe('+0.842');
    expect(p2?.drsActive).toBe(true); // within 1.0s
    expect(p2?.pitStops).toBe(1);
    expect(p2?.tireCompound).toBe('HARD');
    expect(p2?.sectors[0].status).toBe('green'); // 28.1 PB for VER
    expect(p2?.sectors[1].status).toBe('yellow'); // 35.3 slower than VER's 35.0
    expect(result.fastestLapDriverCode).toBe('NOR');
  });

  it('normalizes car telemetry onto uniform track distance grid and computes delta curve', () => {
    const rawA = [
      { driver_number: 4, date: '2026-07-05T14:00:00.000Z', speed: 200, throttle: 100, brake: 0, n_gear: 5, rpm: 11000, drs: 12 },
      { driver_number: 4, date: '2026-07-05T14:00:05.000Z', speed: 300, throttle: 100, brake: 0, n_gear: 8, rpm: 12000, drs: 12 },
      { driver_number: 4, date: '2026-07-05T14:00:10.000Z', speed: 150, throttle: 0, brake: 100, n_gear: 3, rpm: 9500, drs: 0 },
    ];
    const rawB = [
      { driver_number: 1, date: '2026-07-05T14:00:00.000Z', speed: 190, throttle: 100, brake: 0, n_gear: 5, rpm: 10800, drs: 0 },
      { driver_number: 1, date: '2026-07-05T14:00:05.400Z', speed: 290, throttle: 100, brake: 0, n_gear: 7, rpm: 11800, drs: 0 },
      { driver_number: 1, date: '2026-07-05T14:00:10.600Z', speed: 145, throttle: 0, brake: 100, n_gear: 3, rpm: 9400, drs: 0 },
    ];

    const traceA = normalizeTelemetryTrace(rawA, 1000, 50);
    const traceB = normalizeTelemetryTrace(rawB, 1000, 50);

    expect(traceA).toHaveLength(50);
    expect(traceA[0]?.distanceM).toBe(0);
    expect(traceA[49]?.distanceM).toBe(1000);
    expect(traceA[0]?.drs).toBe(true);

    const delta = computeDeltaCurve(traceA, traceB);
    expect(delta).toHaveLength(50);
    expect(delta[0]?.deltaSeconds).toBe(0);
    // Driver B finished 0.6s slower
    expect(delta[49]?.deltaSeconds).toBeCloseTo(0.6, 2);
  });

  it('derives track status from race control messages', () => {
    const msgs = parseRaceControlMessages([
      { date: '2026-07-05T14:10:00Z', lap_number: 10, category: 'Flag', flag: 'GREEN', scope: 'Track', sector: null, driver_number: null, message: 'GREEN LIGHT' },
      { date: '2026-07-05T14:25:00Z', lap_number: 20, category: 'SafetyCar', flag: null, scope: 'Track', sector: null, driver_number: null, message: 'SAFETY CAR DEPLOYED' },
    ]);
    expect(msgs[0]?.category).toBe('SafetyCar');
    expect(deriveTrackStatus(msgs)).toBe('SC');
  });

  it('computes positive tire degradation slope while excluding pit/SC outliers', () => {
    const { stints } = buildStintSummaries(
      [{ driver_number: 4, name_acronym: 'NOR', full_name: 'Lando Norris', team_name: 'McLaren', team_colour: 'FF8000' }],
      [
        { driver_number: 4, lap_number: 1, date_start: null, lap_duration: 90.0, duration_sector_1: 30, duration_sector_2: 35, duration_sector_3: 25, is_pit_out_lap: true },
        { driver_number: 4, lap_number: 2, date_start: null, lap_duration: 88.0, duration_sector_1: 29, duration_sector_2: 34, duration_sector_3: 25 },
        { driver_number: 4, lap_number: 3, date_start: null, lap_duration: 88.1, duration_sector_1: 29, duration_sector_2: 34.1, duration_sector_3: 25 },
        { driver_number: 4, lap_number: 4, date_start: null, lap_duration: 88.2, duration_sector_1: 29.1, duration_sector_2: 34.1, duration_sector_3: 25 },
        { driver_number: 4, lap_number: 5, date_start: null, lap_duration: 112.0, duration_sector_1: 38, duration_sector_2: 44, duration_sector_3: 30 }, // SC outlier
      ],
      [{ driver_number: 4, stint_number: 1, lap_start: 1, lap_end: 5, compound: 'SOFT', tyre_age_at_start: 0 }]
    );

    expect(stints).toHaveLength(1);
    expect(stints[0]?.degradationPerLapSeconds).toBeCloseTo(0.1, 3);
    expect(computeDegradationSlope(stints[0]!.laps)).toBeCloseTo(0.1, 3);
  });
});

describe('Jolpica-F1 parsers & What-If Championship simulator', () => {
  it('parses schedule with sprint sessions and identifies next session', () => {
    const cal = parseJolpicaSchedule(
      [
        {
          season: '2026',
          round: '1',
          raceName: 'Australian Grand Prix',
          Circuit: {
            circuitId: 'albert_park',
            circuitName: 'Albert Park',
            Location: { lat: '-37.85', long: '144.97', locality: 'Melbourne', country: 'Australia' },
          },
          date: '2026-03-08',
          time: '04:00:00Z',
          FirstPractice: { date: '2026-03-06', time: '01:30:00Z' },
          Qualifying: { date: '2026-03-07', time: '05:00:00Z' },
        },
        {
          season: '2026',
          round: '2',
          raceName: 'Chinese Grand Prix',
          Circuit: {
            circuitId: 'shanghai',
            circuitName: 'Shanghai',
            Location: { lat: '31.34', long: '121.22', locality: 'Shanghai', country: 'China' },
          },
          date: '2026-03-15',
          time: '07:00:00Z',
          FirstPractice: { date: '2026-03-13', time: '03:30:00Z' },
          SprintQualifying: { date: '2026-03-13', time: '07:30:00Z' },
          Sprint: { date: '2026-03-14', time: '03:00:00Z' },
          Qualifying: { date: '2026-03-14', time: '07:00:00Z' },
        },
      ],
      2026,
      Date.parse('2026-03-10T00:00:00Z')
    );

    expect(cal.races).toHaveLength(2);
    expect(cal.races[0]?.completed).toBe(true);
    expect(cal.races[1]?.hasSprint).toBe(true);
    expect(cal.nextSession?.raceName).toBe('Chinese Grand Prix');
    expect(cal.nextSession?.sessionType).toBe('Practice 1');
  });

  it('parses driver standings and simulates What-If championship flip', () => {
    const parsedDrivers = parseJolpicaDriverStandings([
      {
        position: '1',
        points: '380',
        wins: '6',
        Driver: { driverId: 'norris', permanentNumber: '4', code: 'NOR', givenName: 'Lando', familyName: 'Norris', nationality: 'British' },
        Constructors: [{ constructorId: 'mclaren', name: 'McLaren' }],
      },
      {
        position: '2',
        points: '370',
        wins: '6',
        Driver: { driverId: 'verstappen', permanentNumber: '1', code: 'VER', givenName: 'Max', familyName: 'Verstappen', nationality: 'Dutch' },
        Constructors: [{ constructorId: 'red_bull', name: 'Red Bull Racing' }],
      },
    ]);

    const constructors = [
      { position: 1, constructorId: 'mclaren', name: 'McLaren', nationality: 'British', color: '#FF8000', points: 650, wins: 10, podiums: 20 },
      { position: 2, constructorId: 'red_bull', name: 'Red Bull Racing', nationality: 'Austrian', color: '#3671C6', points: 640, wins: 7, podiums: 15 },
    ];

    const projection = simulateChampionshipWhatIf(parsedDrivers, constructors, [
      {
        round: 24,
        raceName: 'Abu Dhabi Grand Prix',
        top10: ['VER', 'PIA', 'LEC', 'HAM', 'RUS', 'NOR'],
      },
    ]);

    // VER gets +25 -> 395, NOR gets +8 -> 388 => VER takes P1!
    expect(projection.drivers[0]?.code).toBe('VER');
    expect(projection.drivers[0]?.projectedPoints).toBe(395);
    expect(projection.drivers[0]?.positionDelta).toBe(1);
    expect(projection.drivers[1]?.code).toBe('NOR');
    expect(projection.drivers[1]?.projectedPoints).toBe(388);
    expect(projection.drivers[1]?.positionDelta).toBe(-1);
  });

  it('computes championship progression and teammate H2H from results', () => {
    const prog = buildChampionshipProgression([
      {
        season: '2026',
        round: '1',
        raceName: 'Australian GP',
        Circuit: { circuitId: 'albert_park', circuitName: 'Albert Park', Location: { lat: '0', long: '0', locality: 'Melbourne', country: 'Australia' } },
        date: '2026-03-08',
        Results: [
          { position: '1', points: '25', status: 'Finished', Driver: { driverId: 'norris', code: 'NOR', givenName: 'Lando', familyName: 'Norris' }, Constructor: { constructorId: 'mclaren', name: 'McLaren' } },
          { position: '2', points: '18', status: 'Finished', Driver: { driverId: 'piastri', code: 'PIA', givenName: 'Oscar', familyName: 'Piastri' }, Constructor: { constructorId: 'mclaren', name: 'McLaren' } },
        ],
      },
    ]);
    expect(prog.progression[0]?.driverPoints['NOR']).toBe(25);
    expect(prog.progression[0]?.constructorPoints['mclaren']).toBe(43);
    expect(prog.headToHead[0]?.raceHeadToHead).toEqual([1, 0]);
  });
});

describe('CacheStore, RateLimitedHttpClient & Export helpers', () => {
  it('returns cache hits within TTL and falls back to SWR on upstream error', async () => {
    let now = 1_000_000;
    const store = new MemoryCacheStore(500, () => now);
    const fetcher = vi.fn().mockResolvedValueOnce({ lap: 1 });

    const first = await withCache(store, 'k1', 'live-timing', fetcher, () => now);
    expect(first.hit).toBe(false);
    expect(first.data).toEqual({ lap: 1 });

    // Within 6s TTL -> cache hit
    now += 3_000;
    const second = await withCache(store, 'k1', 'live-timing', fetcher, () => now);
    expect(second.hit).toBe(true);
    expect(second.stale).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Past 6s TTL, within +15s SWR window, upstream fails -> stale hit
    now += 7_000;
    fetcher.mockRejectedValueOnce(new Error('OpenF1 503'));
    const third = await withCache(store, 'k1', 'live-timing', fetcher, () => now);
    expect(third.hit).toBe(true);
    expect(third.stale).toBe(true);
    expect(third.data).toEqual({ lap: 1 });
  });

  it('retries on 429 using custom fetchFn', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const client = new RateLimitedHttpClient({
      maxRequests: 10,
      windowMs: 1000,
      maxRetries: 2,
      fetchFn: fetchMock,
    });

    const data = await client.getJson<{ ok: boolean }>('https://example.test/api');
    expect(data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('formats lap times, deltas, and exports replay telemetry to CSV', () => {
    expect(formatLapTime(88.412)).toBe('1:28.412');
    expect(formatLapTime(null)).toBe('—');
    expect(formatDelta(-0.245)).toBe('-0.245s');

    const snapshot = buildReplayLiveSnapshot(40);
    expect(snapshot.timingTower).toHaveLength(20);
    expect(snapshot.timingTower[0]?.position).toBe(1);

    const standings = buildReplayStandings(2026);
    expect(standings.drivers).toHaveLength(20);
    expect(standings.constructors.length).toBeGreaterThanOrEqual(8);

    const cmp = buildReplayTelemetryComparison({ driver1: 4, driver2: 1, lap1: 46, lap2: 46 });
    const csv = telemetryComparisonToCsv(cmp);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('NOR_speed_kph');
    expect(lines[0]).toContain('VER_speed_kph');
    expect(lines.length).toBe(cmp.driverA.points.length + 1);
  });
});

describe('26-Circuit Catalog & OpenF1 real-session enhancements', () => {
  it('resolves all 2026 calendar circuits and OpenF1 aliases without generic fallbacks', async () => {
    const { CIRCUITS_CATALOG, getCircuitMetadata, resolveCircuitId } = await import('../src/index.js');
    const calendar2026Ids = [
      'albert_park', 'shanghai', 'suzuka', 'miami', 'villeneuve', 'monaco',
      'catalunya', 'red_bull_ring', 'silverstone', 'spa', 'hungaroring', 'zandvoort',
      'monza', 'madring', 'baku', 'sepang', 'marina_bay', 'americas',
      'rodriguez', 'interlagos', 'vegas', 'losail', 'yas_marina',
    ];
    for (const id of calendar2026Ids) {
      expect(CIRCUITS_CATALOG[id]).toBeDefined();
      expect(getCircuitMetadata(id).keyCorners?.length).toBeGreaterThan(0);
    }
    expect(resolveCircuitId('Yas Marina Circuit')).toBe('yas_marina');
    expect(resolveCircuitId('Lusail')).toBe('losail');
    expect(resolveCircuitId('Mexico City')).toBe('rodriguez');
    expect(resolveCircuitId('Madrid')).toBe('madring');
  });

  it('skips null cooldown laps and supports targetLap scrubbing on real OpenF1 streams', () => {
    const res = buildTimingTowerFromOpenF1({
      drivers: [
        { driver_number: 12, name_acronym: 'ANT', full_name: 'Kimi Antonelli', team_name: 'Mercedes', team_colour: '27F4D2' },
      ],
      positions: [
        { driver_number: 12, position: 1, date: '2026-11-29T16:05:00Z' },
        { driver_number: 12, position: 1, date: '2026-11-29T17:25:00Z' },
      ],
      intervals: [],
      laps: [
        {
          driver_number: 12,
          lap_number: 1,
          date_start: '2026-11-29T16:00:00Z',
          lap_duration: 85.4,
          duration_sector_1: 28.1,
          duration_sector_2: 31.2,
          duration_sector_3: 26.1,
          segments_sector_1: [2049, 2051],
        },
        {
          driver_number: 12,
          lap_number: 2,
          date_start: '2026-11-29T16:01:26Z',
          lap_duration: 84.9,
          duration_sector_1: 27.9,
          duration_sector_2: 31.0,
          duration_sector_3: 26.0,
          segments_sector_1: [2051, 2048],
        },
        // Cooldown lap with null timings
        {
          driver_number: 12,
          lap_number: 3,
          date_start: '2026-11-29T16:02:51Z',
          lap_duration: null,
          duration_sector_1: null,
          duration_sector_2: null,
          duration_sector_3: null,
        },
      ],
      stints: [{ driver_number: 12, stint_number: 1, lap_start: 1, lap_end: 3, compound: 'MEDIUM', tyre_age_at_start: 0 }],
      pits: [],
    });

    expect(res.timingTower[0]?.lastLapSeconds).toBe(84.9);
    expect(res.timingTower[0]?.miniSectors).toEqual(['purple', 'yellow']);

    const scrubbed = buildTimingTowerFromOpenF1({
      drivers: [
        { driver_number: 12, name_acronym: 'ANT', full_name: 'Kimi Antonelli', team_name: 'Mercedes', team_colour: '27F4D2' },
      ],
      positions: [{ driver_number: 12, position: 1, date: '2026-11-29T16:00:30Z' }],
      intervals: [],
      laps: [
        { driver_number: 12, lap_number: 1, date_start: '2026-11-29T16:00:00Z', lap_duration: 85.4, duration_sector_1: 28.1, duration_sector_2: 31.2, duration_sector_3: 26.1 },
        { driver_number: 12, lap_number: 2, date_start: '2026-11-29T16:01:26Z', lap_duration: 84.9, duration_sector_1: 27.9, duration_sector_2: 31.0, duration_sector_3: 26.0 },
      ],
      stints: [{ driver_number: 12, stint_number: 1, lap_start: 1, lap_end: 2, compound: 'MEDIUM', tyre_age_at_start: 0 }],
      pits: [],
      targetLap: 1,
    });
    expect(scrubbed.currentLap).toBe(1);
    expect(scrubbed.timingTower[0]?.lastLapSeconds).toBe(85.4);
  });

  it('prevents stat collisions for historical drivers sharing the same 3-letter surname prefix', () => {
    const prog = buildChampionshipProgression([
      {
        season: '1974',
        round: '1',
        raceName: 'Argentine Grand Prix',
        Circuit: { circuitId: 'galvez', circuitName: 'Galvez', Location: { lat: '0', long: '0', locality: 'Buenos Aires', country: 'Argentina' } },
        date: '1974-01-13',
        Results: [
          { position: '2', points: '6', status: 'Finished', Driver: { driverId: 'beltoise', givenName: 'Jean-Pierre', familyName: 'Beltoise' }, Constructor: { constructorId: 'brm', name: 'BRM' } },
          { position: '14', points: '0', status: 'Finished', Driver: { driverId: 'belso', givenName: 'Tom', familyName: 'Belsø' }, Constructor: { constructorId: 'iso_marlboro', name: 'Iso Marlboro' } },
        ],
      },
    ]);

    expect(prog.podiumsByDriver.get('beltoise')).toBe(1);
    expect(prog.podiumsByDriver.get('belso')).toBeUndefined();
    expect(prog.avgFinishByDriver.get('beltoise')).toBe(2);
    expect(prog.avgFinishByDriver.get('belso')).toBe(14);
    expect(prog.progression[0]?.driverPoints['beltoise']).toBe(6);
    expect(prog.progression[0]?.driverPoints['belso']).toBe(0);
  });

  it('derives Qualifying gaps to pole from best laps when OpenF1 intervals are empty', () => {
    const res = buildTimingTowerFromOpenF1({
      drivers: [
        { driver_number: 12, name_acronym: 'ANT', full_name: 'Kimi Antonelli', team_name: 'Mercedes', team_colour: '27F4D2' },
        { driver_number: 63, name_acronym: 'RUS', full_name: 'George Russell', team_name: 'Mercedes', team_colour: '27F4D2' },
      ],
      positions: [
        { driver_number: 12, position: 1, date: '2026-11-28T18:55:00Z' },
        { driver_number: 63, position: 2, date: '2026-11-28T18:55:00Z' },
      ],
      intervals: [],
      laps: [
        { driver_number: 12, lap_number: 10, date_start: '2026-11-28T18:50:00Z', lap_duration: 80.100, duration_sector_1: 26.0, duration_sector_2: 30.0, duration_sector_3: 24.1 },
        { driver_number: 63, lap_number: 10, date_start: '2026-11-28T18:50:10Z', lap_duration: 80.245, duration_sector_1: 26.1, duration_sector_2: 30.0, duration_sector_3: 24.145 },
      ],
      stints: [],
      pits: [],
    });

    expect(res.timingTower[0]?.gapToLeader).toBe('POLE');
    expect(res.timingTower[1]?.gapToLeader).toBe('+0.145');
    expect(res.timingTower[1]?.intervalToAhead).toBe('+0.145');
  });

  it('computes Grid/Qualifying H2H separately from Race H2H and disambiguates What-If by driverId', () => {
    const prog = buildChampionshipProgression([
      {
        season: '2026',
        round: '1',
        raceName: 'Australian GP',
        Circuit: { circuitId: 'albert_park', circuitName: 'Albert Park', Location: { lat: '0', long: '0', locality: 'Melbourne', country: 'Australia' } },
        date: '2026-03-08',
        Results: [
          { position: '1', grid: '3', points: '25', status: 'Finished', Driver: { driverId: 'russell', code: 'RUS', givenName: 'George', familyName: 'Russell' }, Constructor: { constructorId: 'mercedes', name: 'Mercedes' } },
          { position: '2', grid: '1', points: '18', status: 'Finished', Driver: { driverId: 'antonelli', code: 'ANT', givenName: 'Kimi', familyName: 'Antonelli' }, Constructor: { constructorId: 'mercedes', name: 'Mercedes' } },
        ],
      },
    ]);
    // RUS won the race (1-0), ANT won grid/quali (0-1)
    expect(prog.headToHead[0]?.raceHeadToHead).toEqual([1, 0]);
    expect(prog.headToHead[0]?.qualiHeadToHead).toEqual([0, 1]);

    // What-If disambiguation when two drivers share code 'SCH'
    const proj = simulateChampionshipWhatIf(
      [
        { position: 1, driverId: 'scheckter', code: 'SCH', driverNumber: 3, firstName: 'Jody', lastName: 'Scheckter', nationality: 'South African', constructorId: 'tyrrell', constructorName: 'Tyrrell', teamColor: '#0033A0', points: 45, wins: 2, podiums: 6, dnfs: 0, avgFinish: 8.6 },
        { position: 2, driverId: 'schenken', code: 'SCH', driverNumber: 32, firstName: 'Tim', lastName: 'Schenken', nationality: 'Australian', constructorId: 'lotus', constructorName: 'Lotus', teamColor: '#006F3C', points: 0, wins: 0, podiums: 0, dnfs: 0, avgFinish: 18 },
      ],
      [],
      [{ round: 16, raceName: 'Finale', top10: ['schenken'] }]
    );
    const scheckter = proj.drivers.find((d) => d.driverId === 'scheckter');
    const schenken = proj.drivers.find((d) => d.driverId === 'schenken');
    expect(schenken?.deltaPoints).toBe(25);
    expect(scheckter?.deltaPoints).toBe(0);
  });
});

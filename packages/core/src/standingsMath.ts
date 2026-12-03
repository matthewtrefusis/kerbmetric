import type {
  ConstructorStanding,
  DriverStanding,
  WhatIfProjection,
  WhatIfRaceInput,
} from './types.js';

export const RACE_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] as const;
export const SPRINT_POINTS_TABLE = [8, 7, 6, 5, 4, 3, 2, 1] as const;

/**
 * Calculates projected WDC & WCC standings given current standings and
 * hypothetical remaining race/sprint outcomes.
 */
export function simulateChampionshipWhatIf(
  currentDrivers: DriverStanding[],
  currentConstructors: ConstructorStanding[],
  simulatedRaces: WhatIfRaceInput[],
  awardFastestLapPoint = false
): WhatIfProjection {
  const driverBonus = new Map<string, number>();
  const constructorBonus = new Map<string, number>();
  const tokenToDriverId = new Map<string, string>();
  const driverIdToConstructor = new Map<string, string>();

  for (const d of currentDrivers) {
    driverBonus.set(d.driverId, 0);
    tokenToDriverId.set(d.driverId, d.driverId);
    // Only register code alias if not already claimed by a higher-ranked driver
    if (!tokenToDriverId.has(d.code)) {
      tokenToDriverId.set(d.code, d.driverId);
    }
    driverIdToConstructor.set(d.driverId, d.constructorId);
  }
  for (const c of currentConstructors) {
    constructorBonus.set(c.constructorId, 0);
  }

  const resolveId = (token: string): string | undefined => tokenToDriverId.get(token);

  for (const race of simulatedRaces) {
    const resolvedTop10 = race.top10.slice(0, 10).map(resolveId);
    resolvedTop10.forEach((driverId, idx) => {
      if (!driverId) return;
      const pts = RACE_POINTS_TABLE[idx] ?? 0;
      driverBonus.set(driverId, (driverBonus.get(driverId) ?? 0) + pts);
      const cid = driverIdToConstructor.get(driverId);
      if (cid) {
        constructorBonus.set(cid, (constructorBonus.get(cid) ?? 0) + pts);
      }
    });

    if (awardFastestLapPoint && race.fastestLapDriverCode) {
      const flId = resolveId(race.fastestLapDriverCode);
      if (flId && resolvedTop10.includes(flId)) {
        driverBonus.set(flId, (driverBonus.get(flId) ?? 0) + 1);
        const cid = driverIdToConstructor.get(flId);
        if (cid) {
          constructorBonus.set(cid, (constructorBonus.get(cid) ?? 0) + 1);
        }
      }
    }

    if (race.sprintTop8) {
      race.sprintTop8.slice(0, 8).forEach((token, idx) => {
        const driverId = resolveId(token);
        if (!driverId) return;
        const pts = SPRINT_POINTS_TABLE[idx] ?? 0;
        driverBonus.set(driverId, (driverBonus.get(driverId) ?? 0) + pts);
        const cid = driverIdToConstructor.get(driverId);
        if (cid) {
          constructorBonus.set(cid, (constructorBonus.get(cid) ?? 0) + pts);
        }
      });
    }
  }

  const projectedDrivers = currentDrivers
    .map((d) => {
      const deltaPoints = driverBonus.get(d.driverId) ?? 0;
      return {
        ...d,
        deltaPoints,
        projectedPoints: d.points + deltaPoints,
        projectedPosition: d.position,
        positionDelta: 0,
      };
    })
    .sort((a, b) => b.projectedPoints - a.projectedPoints || b.wins - a.wins || a.position - b.position)
    .map((d, idx) => ({
      ...d,
      projectedPosition: idx + 1,
      positionDelta: d.position - (idx + 1),
    }));

  const projectedConstructors = currentConstructors
    .map((c) => {
      const deltaPoints = constructorBonus.get(c.constructorId) ?? 0;
      return {
        ...c,
        deltaPoints,
        projectedPoints: c.points + deltaPoints,
        projectedPosition: c.position,
        positionDelta: 0,
      };
    })
    .sort((a, b) => b.projectedPoints - a.projectedPoints || b.wins - a.wins || a.position - b.position)
    .map((c, idx) => ({
      ...c,
      projectedPosition: idx + 1,
      positionDelta: c.position - (idx + 1),
    }));

  return {
    drivers: projectedDrivers,
    constructors: projectedConstructors,
  };
}

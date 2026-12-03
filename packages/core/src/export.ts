import type { TelemetryComparisonResponse, TimingTowerEntry } from './types.js';

/**
 * Formats seconds (e.g. 88.412) into standard F1 lap time string ("1:28.412").
 */
export function formatLapTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  if (mins === 0) {
    return rem.toFixed(3);
  }
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(3)}`;
}

/**
 * Formats sector duration in seconds ("28.412").
 */
export function formatSectorTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  return seconds.toFixed(3);
}

/**
 * Formats a time delta with explicit sign ("+0.241s" or "-0.118s").
 */
export function formatDelta(seconds: number): string {
  const sign = seconds > 0 ? '+' : seconds < 0 ? '-' : '±';
  return `${sign}${Math.abs(seconds).toFixed(3)}s`;
}

const FIA_TO_ISO2: Record<string, string> = {
  AUS: 'AU', CHN: 'CN', JPN: 'JP', BHR: 'BH', BRN: 'BH', KSA: 'SA',
  USA: 'US', ITA: 'IT', MON: 'MC', ESP: 'ES', CAN: 'CA', AUT: 'AT',
  GBR: 'GB', BEL: 'BE', HUN: 'HU', NED: 'NL', AZE: 'AZ', SGP: 'SG',
  MEX: 'MX', BRA: 'BR', QAT: 'QA', UAE: 'AE', MAS: 'MY', FRA: 'FR',
  GER: 'DE', POR: 'PT', TUR: 'TR', RSA: 'ZA', ARG: 'AR', SWE: 'SE',
  SUI: 'CH', IND: 'IN', KOR: 'KR', RUS: 'RU',
};

export function countryCodeToFlag(code: string | undefined): string {
  if (!code) return '🏁';
  const iso2 = FIA_TO_ISO2[code.toUpperCase()] ?? (code.length === 2 ? code.toUpperCase() : undefined);
  if (!iso2) return '🏁';
  const base = 0x1f1e6;
  return String.fromCodePoint(base + iso2.charCodeAt(0) - 65, base + iso2.charCodeAt(1) - 65);
}

/**
 * Serializes a telemetry comparison into a downloadable CSV string.
 */
export function telemetryComparisonToCsv(comparison: TelemetryComparisonResponse): string {
  const header = [
    'distance_m',
    `${comparison.driverA.driverCode}_speed_kph`,
    `${comparison.driverA.driverCode}_throttle_pct`,
    `${comparison.driverA.driverCode}_brake_pct`,
    `${comparison.driverA.driverCode}_gear`,
    `${comparison.driverA.driverCode}_drs`,
    `${comparison.driverB.driverCode}_speed_kph`,
    `${comparison.driverB.driverCode}_throttle_pct`,
    `${comparison.driverB.driverCode}_brake_pct`,
    `${comparison.driverB.driverCode}_gear`,
    `${comparison.driverB.driverCode}_drs`,
    'delta_b_vs_a_s',
  ].join(',');

  const rows: string[] = [header];
  const len = Math.min(
    comparison.driverA.points.length,
    comparison.driverB.points.length,
    comparison.deltaCurve.length
  );

  for (let i = 0; i < len; i += 1) {
    const a = comparison.driverA.points[i]!;
    const b = comparison.driverB.points[i]!;
    const d = comparison.deltaCurve[i]!;
    rows.push(
      [
        a.distanceM.toFixed(1),
        a.speedKph.toFixed(1),
        a.throttlePct.toFixed(1),
        a.brakePct.toFixed(1),
        a.gear,
        a.drs ? 1 : 0,
        b.speedKph.toFixed(1),
        b.throttlePct.toFixed(1),
        b.brakePct.toFixed(1),
        b.gear,
        b.drs ? 1 : 0,
        d.deltaSeconds.toFixed(4),
      ].join(',')
    );
  }

  return rows.join('\n');
}

export function telemetryComparisonToJson(comparison: TelemetryComparisonResponse): string {
  return JSON.stringify(comparison, null, 2);
}

export function timingTowerToCsv(entries: TimingTowerEntry[]): string {
  const header = [
    'pos',
    'driver_number',
    'code',
    'team',
    'gap',
    'interval',
    'last_lap',
    'best_lap',
    's1',
    's2',
    's3',
    'tire',
    'tire_age',
    'pits',
  ].join(',');

  const rows = entries.map((e) =>
    [
      e.position,
      e.driverNumber,
      e.driverCode,
      `"${e.teamName.replace(/"/g, '""')}"`,
      e.gapToLeader,
      e.intervalToAhead,
      formatLapTime(e.lastLapSeconds),
      formatLapTime(e.bestLapSeconds),
      formatSectorTime(e.sectors[0].timeSeconds),
      formatSectorTime(e.sectors[1].timeSeconds),
      formatSectorTime(e.sectors[2].timeSeconds),
      e.tireCompound,
      e.tireAgeLaps,
      e.pitStops,
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

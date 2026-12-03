import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { F1_FIRST_SEASON, F1_LATEST_SEASON } from '@apextelemetry/core';

interface EraGroup {
  label: string;
  start: number;
  end: number;
}

const F1_ERAS: EraGroup[] = [
  { label: '2020s — Ground Effect & 2026 Active Aero', start: 2020, end: F1_LATEST_SEASON },
  { label: '2010s — V6 Turbo-Hybrid Era', start: 2010, end: 2019 },
  { label: '2000s — V10 / V8 Era', start: 2000, end: 2009 },
  { label: '1990s — V10 / V12 Era', start: 1990, end: 1999 },
  { label: '1980s — First Turbo Era', start: 1980, end: 1989 },
  { label: '1970s — Ground Effect Pioneers', start: 1970, end: 1979 },
  { label: '1960s — Rear-Engine Classic Era', start: 1960, end: 1969 },
  { label: '1950s — Inaugural Decade (1950–1959)', start: F1_FIRST_SEASON, end: 1959 },
];

export function SeasonPicker({
  id,
  season,
  onChange,
  suffix = 'Season',
}: {
  id?: string;
  season: number;
  onChange: (nextSeason: number) => void;
  suffix?: string;
}) {
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        disabled={season <= F1_FIRST_SEASON}
        onClick={() => onChange(Math.max(F1_FIRST_SEASON, season - 1))}
        title={`Previous season (${season - 1})`}
        aria-label="Previous season"
      >
        <ChevronLeft size={13} />
      </button>

      <select
        id={id}
        className="select-input mono"
        value={season}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {F1_ERAS.map((era) => {
          const years: number[] = [];
          for (let y = era.end; y >= era.start; y -= 1) {
            years.push(y);
          }
          return (
            <optgroup key={era.label} label={era.label}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y} {suffix}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>

      <button
        type="button"
        className="btn btn-sm btn-icon"
        disabled={season >= F1_LATEST_SEASON}
        onClick={() => onChange(Math.min(F1_LATEST_SEASON, season + 1))}
        title={`Next season (${season + 1})`}
        aria-label="Next season"
      >
        <ChevronRight size={13} />
      </button>
    </div>
  );
}

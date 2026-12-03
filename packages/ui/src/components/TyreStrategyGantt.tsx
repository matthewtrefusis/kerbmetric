import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import {
  formatLapTime,
  type StintAnalysisResponse,
  type TimingTowerEntry,
  type TireCompound,
  type TireStintSummary,
} from '@apextelemetry/core';

const COMPOUND_BG: Record<TireCompound, { bg: string; text: string; short: string }> = {
  SOFT: { bg: '#E11D48', text: '#FFFFFF', short: 'S' },
  MEDIUM: { bg: '#EAB308', text: '#090B0F', short: 'M' },
  HARD: { bg: '#E5E7EB', text: '#090B0F', short: 'H' },
  INTERMEDIATE: { bg: '#16A34A', text: '#FFFFFF', short: 'I' },
  WET: { bg: '#2563EB', text: '#FFFFFF', short: 'W' },
  UNKNOWN: { bg: '#475569', text: '#F8FAFC', short: '?' },
};

interface TyreStrategyGanttProps {
  stintsData: StintAnalysisResponse | null;
  timingTower: TimingTowerEntry[];
  totalLaps: number;
  currentLap: number;
  onSelectDriver?: (driverNumber: number) => void;
}

/**
 * Broadcast-style horizontal Tyre Strategy Gantt timeline displaying every driver's
 * compound stints and pit stop windows across the Grand Prix distance.
 */
export function TyreStrategyGantt({
  stintsData,
  timingTower,
  totalLaps,
  currentLap,
  onSelectDriver,
}: TyreStrategyGanttProps) {
  const rows = useMemo(() => {
    if (!stintsData || stintsData.stints.length === 0) return [];
    const byDriver = new Map<number, TireStintSummary[]>();
    for (const s of stintsData.stints) {
      const arr = byDriver.get(s.driverNumber) ?? [];
      arr.push(s);
      byDriver.set(s.driverNumber, arr);
    }

    // Order rows by current race classification
    const ordered: Array<{
      pos: number;
      driverNumber: number;
      code: string;
      teamColor: string;
      stints: TireStintSummary[];
    }> = [];

    for (const entry of timingTower) {
      const list = byDriver.get(entry.driverNumber);
      if (list && list.length > 0) {
        ordered.push({
          pos: entry.position,
          driverNumber: entry.driverNumber,
          code: entry.driverCode,
          teamColor: entry.teamColor,
          stints: [...list].sort((a, b) => a.stintNumber - b.stintNumber),
        });
      }
    }
    return ordered;
  }, [stintsData, timingTower]);

  if (rows.length === 0) {
    return null;
  }

  const maxLap = Math.max(totalLaps, currentLap, 1);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">
          <Layers size={15} color="#FACC15" />
          Tyre Strategy Timeline (All Stints)
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {(['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'] as const).map((c) => (
            <span key={c} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: 'var(--text-secondary)' }}>
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 2,
                  background: COMPOUND_BG[c].bg,
                  display: 'inline-block',
                }}
              />
              {c.slice(0, 1) + c.slice(1).toLowerCase()}
            </span>
          ))}
        </div>
      </div>

      <div className="panel-body" style={{ padding: '10px 14px', overflowX: 'auto' }}>
        <div style={{ minWidth: 640, display: 'flex', flexDirection: 'column', gap: 5 }}>
          {/* Lap Scale Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 4, borderBottom: '1px solid var(--border-subtle)' }}>
            <div style={{ width: 92, fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-display)' }}>
              DRIVER
            </div>
            <div style={{ flex: 1, display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)' }} className="mono">
              <span>L1</span>
              <span>L{Math.round(maxLap * 0.25)}</span>
              <span>L{Math.round(maxLap * 0.5)}</span>
              <span>L{Math.round(maxLap * 0.75)}</span>
              <span>L{maxLap}</span>
            </div>
            <div style={{ width: 46, textAlign: 'right', fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-display)' }}>
              STINTS
            </div>
          </div>

          {/* Driver Gantt Rows */}
          {rows.map((row) => (
            <div
              key={row.driverNumber}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                height: 22,
                cursor: onSelectDriver ? 'pointer' : 'default',
              }}
              onClick={() => onSelectDriver?.(row.driverNumber)}
            >
              <div style={{ width: 92, display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span className="mono" style={{ width: 20, fontSize: 10.5, color: 'var(--text-muted)' }}>
                  P{row.pos}
                </span>
                <span className="team-stripe" style={{ background: row.teamColor, height: 14 }} />
                <strong className="display-font" style={{ fontSize: 12 }}>
                  {row.code}
                </strong>
              </div>

              <div
                style={{
                  flex: 1,
                  height: 18,
                  position: 'relative',
                  background: 'var(--bg-inset)',
                  borderRadius: 3,
                  overflow: 'hidden',
                }}
              >
                {row.stints.map((st) => {
                  const leftPct = ((Math.max(1, st.lapStart) - 1) / maxLap) * 100;
                  const endClamped = Math.min(maxLap, Math.max(st.lapStart, st.lapEnd));
                  const widthPct = Math.max(1.5, ((endClamped - Math.max(1, st.lapStart) + 1) / maxLap) * 100);
                  const style = COMPOUND_BG[st.compound];
                  return (
                    <div
                      key={st.stintNumber}
                      title={`${row.code} Stint ${st.stintNumber}: ${st.compound} · L${st.lapStart}–L${st.lapEnd} (${st.stintLength} laps) · Avg ${formatLapTime(st.avgLapSeconds)} · Deg ${st.degradationPerLapSeconds >= 0 ? '+' : ''}${st.degradationPerLapSeconds.toFixed(3)}s/L`}
                      style={{
                        position: 'absolute',
                        left: `${leftPct}%`,
                        width: `calc(${widthPct}% - 1.5px)`,
                        top: 1,
                        bottom: 1,
                        background: style.bg,
                        color: style.text,
                        borderRadius: 2.5,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 9.5,
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 700,
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {widthPct >= 9 ? `${style.short} · ${st.stintLength}L` : style.short}
                    </div>
                  );
                })}
                {/* Current Scrubbed Lap Cursor */}
                {currentLap < maxLap && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${(currentLap / maxLap) * 100}%`,
                      top: 0,
                      bottom: 0,
                      width: 1.5,
                      background: '#38BDF8',
                    }}
                  />
                )}
              </div>

              <div className="mono" style={{ width: 46, textAlign: 'right', fontSize: 10.5, color: 'var(--text-secondary)' }}>
                {row.stints.length} ({Math.max(0, row.stints.length - 1)}P)
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

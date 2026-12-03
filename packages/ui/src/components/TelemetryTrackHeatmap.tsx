import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flame } from 'lucide-react';
import {
  formatDelta,
  getCircuitMetadata,
  type TelemetryComparisonResponse,
} from '@apextelemetry/core';

interface TelemetryTrackHeatmapProps {
  comparison: TelemetryComparisonResponse;
  hoverRatio: number | null;
}

function speedToColor(speedKph: number): string {
  // Smooth motorsport heatmap scale: 90 kph (deep blue) -> 180 (cyan) -> 255 (amber) -> 325+ (crimson)
  const t = Math.max(0, Math.min(1, (speedKph - 90) / 240));
  if (t < 0.35) return '#38BDF8';
  if (t < 0.65) return '#22C55E';
  if (t < 0.85) return '#F59E0B';
  return '#E10600';
}

/**
 * Interactive circuit track heatmap synced with TelemetryCanvas hover distance.
 * Supports Driver Advantage mode (who is faster at every micro-sector) and Speed Heatmap mode.
 */
export function TelemetryTrackHeatmap({
  comparison,
  hoverRatio,
}: TelemetryTrackHeatmapProps) {
  const pathRef = useRef<SVGPathElement | null>(null);
  const [mode, setMode] = useState<'advantage' | 'speed'>('advantage');
  const [segments, setSegments] = useState<
    Array<{ x1: number; y1: number; x2: number; y2: number; color: string }>
  >([]);
  const [cursorPt, setCursorPt] = useState<{ x: number; y: number } | null>(null);

  const circuit = useMemo(
    () => getCircuitMetadata(comparison.circuitId),
    [comparison.circuitId]
  );

  const colorA = comparison.driverA.teamColor;
  const colorB =
    comparison.driverB.teamColor.toLowerCase() === colorA.toLowerCase()
      ? '#38BDF8'
      : comparison.driverB.teamColor;

  useEffect(() => {
    const pathEl = pathRef.current;
    if (!pathEl) return;
    const totalLen = pathEl.getTotalLength();
    if (totalLen <= 0) return;

    const numSegs = 64;
    const ptsA = comparison.driverA.points;
    const ptsB = comparison.driverB.points;
    const n = Math.min(ptsA.length, ptsB.length);
    if (n < 2) return;

    const built: Array<{ x1: number; y1: number; x2: number; y2: number; color: string }> = [];
    for (let i = 0; i < numSegs; i += 1) {
      const f0 = i / numSegs;
      const f1 = (i + 1) / numSegs;
      const p0 = pathEl.getPointAtLength(f0 * totalLen);
      const p1 = pathEl.getPointAtLength(f1 * totalLen);

      const sampleIdx = Math.min(n - 1, Math.floor(((f0 + f1) / 2) * (n - 1)));
      const sA = ptsA[sampleIdx]!.speedKph;
      const sB = ptsB[sampleIdx]!.speedKph;

      const color =
        mode === 'speed'
          ? speedToColor((sA + sB) * 0.5)
          : sA >= sB
            ? colorA
            : colorB;

      built.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y, color });
    }
    setSegments(built);
  }, [circuit.svgPath, comparison, mode, colorA, colorB]);

  useEffect(() => {
    const pathEl = pathRef.current;
    if (!pathEl || hoverRatio === null) {
      setCursorPt(null);
      return;
    }
    const totalLen = pathEl.getTotalLength();
    if (totalLen <= 0) return;
    const pt = pathEl.getPointAtLength(Math.max(0, Math.min(1, hoverRatio)) * totalLen);
    setCursorPt({ x: pt.x, y: pt.y });
  }, [hoverRatio, circuit.svgPath]);

  // Extract braking & corner apex performance metrics
  const analytics = useMemo(() => {
    const ptsA = comparison.driverA.points;
    const ptsB = comparison.driverB.points;
    const n = Math.min(ptsA.length, ptsB.length);
    if (n === 0) return null;

    let slowWinsA = 0;
    let fastWinsA = 0;
    let slowTotal = 0;
    let fastTotal = 0;
    let brakePtsA = 0;
    let brakePtsB = 0;
    let minSpeedA = Infinity;
    let minSpeedB = Infinity;

    for (let i = 0; i < n; i += 1) {
      const a = ptsA[i]!;
      const b = ptsB[i]!;
      if (a.speedKph < minSpeedA) minSpeedA = a.speedKph;
      if (b.speedKph < minSpeedB) minSpeedB = b.speedKph;
      if (a.brakePct > 15) brakePtsA += 1;
      if (b.brakePct > 15) brakePtsB += 1;

      const avg = (a.speedKph + b.speedKph) * 0.5;
      if (avg < 190) {
        slowTotal += 1;
        if (a.speedKph >= b.speedKph) slowWinsA += 1;
      } else {
        fastTotal += 1;
        if (a.speedKph >= b.speedKph) fastWinsA += 1;
      }
    }

    const finalDelta =
      comparison.deltaCurve[comparison.deltaCurve.length - 1]?.deltaSeconds ?? 0;

    return {
      minSpeedA: Math.round(minSpeedA),
      minSpeedB: Math.round(minSpeedB),
      brakingPctA: Number(((brakePtsA / n) * 100).toFixed(1)),
      brakingPctB: Number(((brakePtsB / n) * 100).toFixed(1)),
      cornerDominanceA: slowTotal > 0 ? Math.round((slowWinsA / slowTotal) * 100) : 50,
      straightDominanceA: fastTotal > 0 ? Math.round((fastWinsA / fastTotal) * 100) : 50,
      finalDelta,
    };
  }, [comparison]);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">
          <Flame size={15} color="#E10600" />
          Track Dominance & Corner Analysis
        </h2>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'advantage' ? 'btn-primary' : ''}`}
            onClick={() => setMode('advantage')}
          >
            Dominance
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'speed' ? 'btn-primary' : ''}`}
            onClick={() => setMode('speed')}
          >
            Speed Heatmap
          </button>
        </div>
      </div>

      <div className="panel-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 1.05fr) minmax(240px, 1fr)', gap: 14, alignItems: 'center' }}>
        {/* Synchronized Circuit Heatmap */}
        <div style={{ background: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', borderRadius: 6, padding: 10 }}>
          <svg viewBox="0 0 320 200" style={{ width: '100%', height: 185, display: 'block' }}>
            <path ref={pathRef} d={circuit.svgPath} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
            {segments.map((seg, idx) => (
              <line
                key={idx}
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke={seg.color}
                strokeWidth="4.5"
                strokeLinecap="round"
              />
            ))}
            <circle cx={circuit.startFinishPoint[0]} cy={circuit.startFinishPoint[1]} r="4" fill="#FFFFFF" stroke="#090B0F" strokeWidth="1.5" />
            {cursorPt && (
              <g>
                <circle cx={cursorPt.x} cy={cursorPt.y} r="8" fill="rgba(255,255,255,0.22)" />
                <circle cx={cursorPt.x} cy={cursorPt.y} r="4.2" fill="#FFFFFF" stroke="#E10600" strokeWidth="2" />
              </g>
            )}
          </svg>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-muted)', marginTop: 4 }}>
            {mode === 'advantage' ? (
              <>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: colorA }} />
                  <strong style={{ color: 'var(--text-primary)' }}>{comparison.driverA.driverCode}</strong> faster
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: colorB }} />
                  <strong style={{ color: 'var(--text-primary)' }}>{comparison.driverB.driverCode}</strong> faster
                </span>
              </>
            ) : (
              <span>Slow (&lt;170) · Med (170–240) · Fast (240–295) · Top (&gt;295 kph)</span>
            )}
          </div>
        </div>

        {/* Braking & Apex Delta Cards */}
        {analytics && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div className="metric-box">
              <div className="metric-label">Slowest Apex Speed</div>
              <div className="metric-value" style={{ fontSize: 15 }}>
                <span style={{ color: colorA }}>{analytics.minSpeedA}</span>
                {' / '}
                <span style={{ color: colorB }}>{analytics.minSpeedB}</span>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}> kph</span>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                Minimum cornering speed
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">Braking Zone %</div>
              <div className="metric-value" style={{ fontSize: 15 }}>
                <span style={{ color: colorA }}>{analytics.brakingPctA}%</span>
                {' / '}
                <span style={{ color: colorB }}>{analytics.brakingPctB}%</span>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                Share of lap under braking
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">Cornering Advantage (&lt;190 kph)</div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 700, marginTop: 4 }}>
                <span style={{ color: colorA }}>{comparison.driverA.driverCode} {analytics.cornerDominanceA}%</span>
                {' · '}
                <span style={{ color: colorB }}>{comparison.driverB.driverCode} {100 - analytics.cornerDominanceA}%</span>
              </div>
              <div style={{ marginTop: 6, height: 5, borderRadius: 3, background: colorB, overflow: 'hidden' }}>
                <div style={{ width: `${analytics.cornerDominanceA}%`, height: '100%', background: colorA }} />
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">High-Speed & Straights (&ge;190 kph)</div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 700, marginTop: 4 }}>
                <span style={{ color: colorA }}>{comparison.driverA.driverCode} {analytics.straightDominanceA}%</span>
                {' · '}
                <span style={{ color: colorB }}>{comparison.driverB.driverCode} {100 - analytics.straightDominanceA}%</span>
              </div>
              <div style={{ marginTop: 6, height: 5, borderRadius: 3, background: colorB, overflow: 'hidden' }}>
                <div style={{ width: `${analytics.straightDominanceA}%`, height: '100%', background: colorA }} />
              </div>
            </div>

            <div className="metric-box" style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="metric-label">Finish Line Delta ({comparison.driverB.driverCode} vs {comparison.driverA.driverCode})</span>
              <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: analytics.finalDelta <= 0 ? colorB : colorA }}>
                {formatDelta(analytics.finalDelta)}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

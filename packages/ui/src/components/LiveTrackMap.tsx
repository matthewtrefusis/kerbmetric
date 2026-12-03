import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import { getCircuitMetadata, type LiveSessionSnapshot, type TimingTowerEntry } from '@apextelemetry/core';

interface LiveTrackMapProps {
  snapshot: LiveSessionSnapshot;
  selectedDriver: number | null;
  isPlaying: boolean;
  onSelectDriver: (entry: TimingTowerEntry) => void;
}

/**
 * Interactive circuit track map plotting live/replay driver positions along the
 * exact SVG track path using SVGPathElement.getPointAtLength().
 */
export function LiveTrackMap({
  snapshot,
  selectedDriver,
  isPlaying,
  onSelectDriver,
}: LiveTrackMapProps) {
  const pathRef = useRef<SVGPathElement | null>(null);
  const [pathLength, setPathLength] = useState<number>(0);
  const [lapPhase, setLapPhase] = useState<number>(0.18);
  const [hoveredDriver, setHoveredDriver] = useState<number | null>(null);

  const circuit = useMemo(
    () => getCircuitMetadata(snapshot.session.circuitId),
    [snapshot.session.circuitId]
  );

  // Measure SVG path length whenever circuit changes
  useEffect(() => {
    if (pathRef.current) {
      setPathLength(pathRef.current.getTotalLength());
    }
  }, [circuit.svgPath]);

  // Smooth orbital progression around the track when Replay is playing or Live
  useEffect(() => {
    if (!isPlaying && snapshot.mode !== 'live') {
      // Deterministic track phase per lap so scrubbing laps visibly advances the field
      setLapPhase(((snapshot.currentLap * 0.27) % 1 + 1) % 1);
      return;
    }
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setLapPhase((p) => (p + dt * 0.085) % 1);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, snapshot.mode, snapshot.currentLap]);

  const refLapTime = snapshot.fastestLapSeconds && snapshot.fastestLapSeconds > 50
    ? snapshot.fastestLapSeconds
    : 88;

  const markers = useMemo(() => {
    const pathEl = pathRef.current;
    if (!pathEl || pathLength <= 0) return [];

    return snapshot.timingTower
      .filter((entry) => !entry.retired)
      .map((entry, idx) => {
        const gapS = entry.gapSeconds !== null ? entry.gapSeconds : idx * 1.4;
        // Convert time gap behind leader into fractional distance behind leader on circuit
        const fracBehind = (gapS / refLapTime) % 1;
        const progress = ((lapPhase - fracBehind) % 1 + 1) % 1;
        const pt = pathEl.getPointAtLength(progress * pathLength);
        return {
          entry,
          x: pt.x,
          y: pt.y,
        };
      })
      .reverse(); // Draw P20 first so P1 renders cleanly on top
  }, [snapshot.timingTower, pathLength, lapPhase, refLapTime]);

  const flagStroke =
    snapshot.trackStatus === 'RED'
      ? '#E10600'
      : snapshot.trackStatus === 'SC' || snapshot.trackStatus === 'VSC'
        ? '#F59E0B'
        : snapshot.trackStatus === 'YELLOW' || snapshot.trackStatus === 'DOUBLE_YELLOW'
          ? '#FACC15'
          : 'rgba(255, 255, 255, 0.26)';

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">
          <Compass size={15} color="#E10600" />
          Live Track Map
        </h2>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
          {circuit.shortName} · {circuit.lengthKm} km
        </span>
      </div>

      <div style={{ padding: '10px 12px', background: 'linear-gradient(180deg, #0d1119 0%, #090c12 100%)' }}>
        <svg viewBox="0 0 320 200" style={{ width: '100%', height: 204, display: 'block' }}>
          <defs>
            <pattern id="live-track-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="rgba(148, 163, 184, 0.05)"
                strokeWidth="0.7"
              />
            </pattern>
          </defs>

          <rect width="320" height="200" fill="url(#live-track-grid)" />

          {/* Hidden measurement reference path */}
          <path ref={pathRef} d={circuit.svgPath} fill="none" stroke="none" />

          {/* Track outer asphalt casing */}
          <path
            d={circuit.svgPath}
            fill="none"
            stroke="#1e293b"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Inner dark track bed */}
          <path
            d={circuit.svgPath}
            fill="none"
            stroke="#0b0f17"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Track racing surface colored subtly by flag status */}
          <path
            d={circuit.svgPath}
            fill="none"
            stroke={flagStroke}
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Start / Finish line */}
          <circle
            cx={circuit.startFinishPoint[0]}
            cy={circuit.startFinishPoint[1]}
            r="4.4"
            fill="#FFFFFF"
            stroke="#090B0F"
            strokeWidth="1.6"
          />

          {/* Sector split indicators */}
          {circuit.sectorMarkers.map((s) => (
            <text
              key={s.label}
              x={s.x}
              y={s.y - 10}
              textAnchor="middle"
              fill="#647084"
              fontSize="7.5"
              fontFamily="monospace"
              fontWeight="700"
            >
              {s.label}
            </text>
          ))}

          {/* Live Car Position Dots */}
          {markers.map(({ entry, x, y }) => {
            const isHighlighted =
              entry.driverNumber === selectedDriver ||
              entry.driverNumber === hoveredDriver ||
              entry.position <= 3;

            return (
              <g
                key={entry.driverNumber}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredDriver(entry.driverNumber)}
                onMouseLeave={() => setHoveredDriver(null)}
                onClick={() => onSelectDriver(entry)}
              >
                <circle
                  cx={x}
                  cy={y}
                  r={entry.position === 1 ? 6 : isHighlighted ? 5.2 : 3.8}
                  fill={entry.teamColor}
                  stroke="#090B0F"
                  strokeWidth={entry.position === 1 ? 2 : 1.3}
                />
                {isHighlighted && (
                  <g transform={`translate(${x + 7}, ${y - 6})`}>
                    <rect
                      x="-2"
                      y="-8"
                      width="30"
                      height="12"
                      rx="2.5"
                      fill="rgba(9, 11, 15, 0.88)"
                      stroke={entry.teamColor}
                      strokeWidth="0.9"
                    />
                    <text
                      x="13"
                      y="0.5"
                      textAnchor="middle"
                      fill="#F2F5F9"
                      fontSize="7.2"
                      fontFamily="monospace"
                      fontWeight="700"
                    >
                      {entry.driverCode}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: 4,
            fontSize: 10.5,
            color: 'var(--text-muted)',
          }}
        >
          <span>{markers.length} active cars on track</span>
          <span className="mono">Click any car to compare</span>
        </div>
      </div>
    </section>
  );
}

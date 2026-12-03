import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CircuitMetadata } from '@apextelemetry/core';

interface CircuitMapSvgProps {
  circuit: CircuitMetadata;
  highlightedCorner?: number | null;
  onHoverCorner?: (cornerNumber: number | null) => void;
  height?: number;
}

/**
 * Broadcast-style Formula 1 circuit map rendered from real GPS-projected SVG paths:
 *  - Pit-wall blueprint grid + subtle radial glow
 *  - Multi-layer asphalt casing + kerb outline
 *  - Color-coded FIA Sectors (S1 Red · S2 Cyan · S3 Amber)
 *  - Tangent-aligned Start/Finish bar + direction-of-travel arrow
 *  - Interactive numbered corner pins synced with Signature Corners
 */
export function CircuitMapSvg({
  circuit,
  highlightedCorner = null,
  onHoverCorner,
  height = 224,
}: CircuitMapSvgProps) {
  const uid = useId().replace(/:/g, '');
  const pathRef = useRef<SVGPathElement | null>(null);
  const [pathLength, setPathLength] = useState(0);

  useEffect(() => {
    if (pathRef.current) {
      setPathLength(pathRef.current.getTotalLength());
    }
  }, [circuit.svgPath]);

  const geometry = useMemo(() => {
    const el = pathRef.current;
    if (!el || pathLength <= 0) {
      return {
        sfX: circuit.startFinishPoint[0],
        sfY: circuit.startFinishPoint[1],
        sfAngleDeg: 0,
        arrowX: circuit.startFinishPoint[0],
        arrowY: circuit.startFinishPoint[1],
        arrowAngleDeg: 0,
        cornerPins: [] as Array<{ number: number; name: string; x: number; y: number }>,
      };
    }

    const p0 = el.getPointAtLength(0);
    const pNext = el.getPointAtLength(Math.min(pathLength, 6));
    const sfAngleDeg = (Math.atan2(pNext.y - p0.y, pNext.x - p0.x) * 180) / Math.PI;

    const arrowDist = Math.min(pathLength * 0.045, 22);
    const pArrow = el.getPointAtLength(arrowDist);
    const pArrowAhead = el.getPointAtLength(Math.min(pathLength, arrowDist + 5));
    const arrowAngleDeg =
      (Math.atan2(pArrowAhead.y - pArrow.y, pArrowAhead.x - pArrow.x) * 180) / Math.PI;

    const cornerPins = (circuit.keyCorners ?? []).map((c) => {
      const pt = el.getPointAtLength(Math.max(0, Math.min(1, c.distanceRatio)) * pathLength);
      return { number: c.number, name: c.name, x: pt.x, y: pt.y };
    });

    return {
      sfX: p0.x,
      sfY: p0.y,
      sfAngleDeg,
      arrowX: pArrow.x,
      arrowY: pArrow.y,
      arrowAngleDeg,
      cornerPins,
    };
  }, [circuit, pathLength]);

  const activePin =
    highlightedCorner !== null
      ? geometry.cornerPins.find((p) => p.number === highlightedCorner) ?? null
      : null;

  return (
    <div
      style={{
        background: 'linear-gradient(180deg, #0d1119 0%, #090c12 100%)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <svg
        viewBox="0 0 320 200"
        style={{ width: '100%', height, display: 'block' }}
        role="img"
        aria-label={`${circuit.name} Formula 1 circuit layout`}
      >
        <defs>
          <pattern id={`grid-${uid}`} width="20" height="20" patternUnits="userSpaceOnUse">
            <path
              d="M 20 0 L 0 0 0 20"
              fill="none"
              stroke="rgba(148, 163, 184, 0.055)"
              strokeWidth="0.7"
            />
          </pattern>
          <radialGradient id={`glow-${uid}`} cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="rgba(56, 189, 248, 0.09)" />
            <stop offset="65%" stopColor="rgba(225, 6, 0, 0.04)" />
            <stop offset="100%" stopColor="rgba(9, 11, 15, 0)" />
          </radialGradient>
          <filter id={`track-shadow-${uid}`} x="-12%" y="-12%" width="124%" height="124%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#000000" floodOpacity="0.7" />
          </filter>
        </defs>

        {/* Blueprint grid + subtle radial ambience */}
        <rect width="320" height="200" fill={`url(#grid-${uid})`} />
        <rect width="320" height="200" fill={`url(#glow-${uid})`} />

        {/* Subtle circuit spec watermark */}
        <text
          x="12"
          y="16"
          fill="rgba(148, 163, 184, 0.45)"
          fontSize="7.5"
          fontFamily="monospace"
          fontWeight="600"
          letterSpacing="0.8"
        >
          {circuit.shortName.toUpperCase()} · {circuit.lengthKm.toFixed(3)} KM · {circuit.corners} TURNS
        </text>

        {/* Hidden measurement path */}
        <path ref={pathRef} d={circuit.svgPath} fill="none" stroke="none" />

        {/* Layer 1: Outer asphalt casing with soft drop shadow */}
        <path
          d={circuit.svgPath}
          fill="none"
          stroke="#1e293b"
          strokeWidth="10.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          filter={`url(#track-shadow-${uid})`}
        />

        {/* Layer 2: Inner dark track bed */}
        <path
          d={circuit.svgPath}
          fill="none"
          stroke="#0b0f17"
          strokeWidth="6.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Layer 3: FIA Color-Coded Sectors (S1 Red, S2 Cyan, S3 Amber) */}
        <path
          d={circuit.svgPath}
          pathLength={300}
          fill="none"
          stroke="#E10600"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="100 200"
          strokeDashoffset={0}
        />
        <path
          d={circuit.svgPath}
          pathLength={300}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="100 200"
          strokeDashoffset={-100}
        />
        <path
          d={circuit.svgPath}
          pathLength={300}
          fill="none"
          stroke="#F59E0B"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="100 200"
          strokeDashoffset={-200}
        />

        {/* Layer 4: Fine center racing-line highlight */}
        <path
          d={circuit.svgPath}
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="0.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Direction-of-travel chevron just past Start/Finish */}
        <g transform={`translate(${geometry.arrowX}, ${geometry.arrowY}) rotate(${geometry.arrowAngleDeg})`}>
          <polygon points="4.5,0 -2.5,-3 -1,0 -2.5,3" fill="#F8FAFC" opacity="0.92" />
        </g>

        {/* Tangent-aligned Chequered Start / Finish Gate */}
        <g transform={`translate(${geometry.sfX}, ${geometry.sfY}) rotate(${geometry.sfAngleDeg})`}>
          <rect x="-2.2" y="-7" width="4.4" height="14" rx="1" fill="#090B0F" stroke="#F8FAFC" strokeWidth="0.9" />
          <rect x="-1.5" y="-6" width="1.5" height="3" fill="#FFFFFF" />
          <rect x="0" y="-3" width="1.5" height="3" fill="#FFFFFF" />
          <rect x="-1.5" y="0" width="1.5" height="3" fill="#FFFFFF" />
          <rect x="0" y="3" width="1.5" height="3" fill="#FFFFFF" />
        </g>

        {/* Interactive Key Corner Pins */}
        {geometry.cornerPins.map((pin) => {
          const isHot = pin.number === highlightedCorner;
          return (
            <g
              key={pin.number}
              style={{ cursor: onHoverCorner ? 'pointer' : 'default' }}
              onMouseEnter={() => onHoverCorner?.(pin.number)}
              onMouseLeave={() => onHoverCorner?.(null)}
            >
              {isHot && (
                <circle
                  cx={pin.x}
                  cy={pin.y}
                  r="9.5"
                  fill="rgba(225, 6, 0, 0.28)"
                  stroke="#E10600"
                  strokeWidth="1"
                />
              )}
              <circle
                cx={pin.x}
                cy={pin.y}
                r={isHot ? 5.8 : 4.2}
                fill={isHot ? '#E10600' : '#111827'}
                stroke={isHot ? '#FFFFFF' : 'rgba(248, 250, 252, 0.65)'}
                strokeWidth={isHot ? 1.4 : 1}
              />
              <text
                x={pin.x}
                y={pin.y + 2.1}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize={isHot ? '5.8' : '4.8'}
                fontFamily="monospace"
                fontWeight="700"
                style={{ pointerEvents: 'none' }}
              >
                {pin.number}
              </text>
            </g>
          );
        })}

        {/* Active corner callout badge */}
        {activePin && (
          <g>
            <rect
              x="12"
              y="175"
              width={Math.min(200, 32 + activePin.name.length * 5.2)}
              height="16"
              rx="3"
              fill="rgba(15, 23, 42, 0.92)"
              stroke="rgba(225, 6, 0, 0.7)"
              strokeWidth="0.9"
            />
            <text
              x="18"
              y="185.8"
              fill="#F8FAFC"
              fontSize="7.5"
              fontFamily="monospace"
              fontWeight="700"
            >
              T{activePin.number} · {activePin.name}
            </text>
          </g>
        )}
      </svg>

      {/* Compact Broadcast Sector Legend Footer */}
      <div
        className="mono"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          borderTop: '1px solid rgba(255,255,255,0.06)',
          background: 'rgba(11, 14, 20, 0.85)',
          fontSize: 10,
          color: 'var(--text-muted)',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 3, borderRadius: 2, background: '#E10600' }} />
            S1
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 3, borderRadius: 2, background: '#38BDF8' }} />
            S2
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 3, borderRadius: 2, background: '#F59E0B' }} />
            S3
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 6, height: 6, borderRadius: 1, background: '#FFFFFF' }} />
            S/F
          </span>
        </div>
        <span>
          {circuit.drsZones} DRS {circuit.drsZones === 1 ? 'Zone' : 'Zones'} · Top ~{circuit.topSpeedKph} km/h
        </span>
      </div>
    </div>
  );
}

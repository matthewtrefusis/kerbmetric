import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';
import {
  formatDelta,
  getCircuitMetadata,
  type TelemetryComparisonResponse,
} from '@apextelemetry/core';

interface TelemetryCanvasProps {
  comparison: TelemetryComparisonResponse;
  onHoverDistanceRatio?: (ratio: number | null) => void;
}

const CHANNEL_LAYOUT = [
  { id: 'speed', title: 'SPEED (KM/H)', top: 14, height: 170, min: 60, max: 350 },
  { id: 'delta', title: 'DELTA TIME (B vs A, s)', top: 204, height: 108, min: -1.2, max: 1.2 },
  { id: 'pedals', title: 'THROTTLE % (SOLID) / BRAKE % (DASHED)', top: 332, height: 112, min: 0, max: 100 },
  { id: 'gear', title: 'GEAR (1–8) & DRS ZONES', top: 464, height: 96, min: 1, max: 8 },
] as const;

const TOTAL_CANVAS_HEIGHT = 592;
const PAD_LEFT = 56;
const PAD_RIGHT = 20;

export function TelemetryCanvas({ comparison, onHoverDistanceRatio }: TelemetryCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [width, setWidth] = useState(960);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [zoomRange, setZoomRange] = useState<[number, number]>([0, 1]);

  // Reset zoom when drivers or laps change
  useEffect(() => {
    setZoomRange([0, 1]);
  }, [
    comparison.sessionKey,
    comparison.driverA.driverNumber,
    comparison.driverB.driverNumber,
    comparison.driverA.lapNumber,
    comparison.driverB.lapNumber,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const nextWidth = Math.max(360, Math.floor(entries[0]?.contentRect.width ?? 960));
      setWidth(nextWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { visibleA, visibleB, visibleDelta, minDist, maxDist, deltaBound } = useMemo(() => {
    const ptsA = comparison.driverA.points;
    const ptsB = comparison.driverB.points;
    const deltas = comparison.deltaCurve;
    const n = Math.min(ptsA.length, ptsB.length, deltas.length);
    const startIdx = Math.max(0, Math.floor(zoomRange[0] * (n - 1)));
    const endIdx = Math.min(n - 1, Math.max(startIdx + 4, Math.ceil(zoomRange[1] * (n - 1))));

    const vA = ptsA.slice(startIdx, endIdx + 1);
    const vB = ptsB.slice(startIdx, endIdx + 1);
    const vD = deltas.slice(startIdx, endIdx + 1);
    const maxAbsDelta = Math.max(
      0.25,
      ...vD.map((d) => Math.abs(d.deltaSeconds))
    );
    const roundedBound = Math.ceil(maxAbsDelta * 5) / 5;

    return {
      visibleA: vA,
      visibleB: vB,
      visibleDelta: vD,
      minDist: vA[0]?.distanceM ?? 0,
      maxDist: vA[vA.length - 1]?.distanceM ?? comparison.circuitLengthM,
      deltaBound: roundedBound,
    };
  }, [comparison, zoomRange]);

  const colorA = comparison.driverA.teamColor;
  const colorB =
    comparison.driverB.teamColor.toLowerCase() === colorA.toLowerCase()
      ? '#38BDF8'
      : comparison.driverB.teamColor;

  // High-DPI 60fps canvas rendering
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleA.length < 2) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    canvas.width = width * dpr;
    canvas.height = TOTAL_CANVAS_HEIGHT * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${TOTAL_CANVAS_HEIGHT}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear canvas
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, width, TOTAL_CANVAS_HEIGHT);

    const plotW = Math.max(100, width - PAD_LEFT - PAD_RIGHT);
    const distSpan = Math.max(1, maxDist - minDist);
    const xOf = (dist: number) => PAD_LEFT + ((dist - minDist) / distSpan) * plotW;

    // Sector vertical markers (at 33% & 66% of full track distance)
    const s1Dist = comparison.circuitLengthM * 0.33;
    const s2Dist = comparison.circuitLengthM * 0.66;
    for (const [label, sd] of [
      ['S1/S2', s1Dist],
      ['S2/S3', s2Dist],
    ] as const) {
      if (sd > minDist && sd < maxDist) {
        const sx = xOf(sd);
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx, 14);
        ctx.lineTo(sx, TOTAL_CANVAS_HEIGHT - 24);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#647084';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillText(label, sx + 4, 24);
      }
    }

    // Circuit signature corner annotations along top of Speed channel
    const circuitMeta = getCircuitMetadata(comparison.circuitId);
    if (circuitMeta.keyCorners) {
      for (const corner of circuitMeta.keyCorners) {
        const cDist = corner.distanceRatio * comparison.circuitLengthM;
        if (cDist > minDist + distSpan * 0.03 && cDist < maxDist - distSpan * 0.03) {
          const cx = xOf(cDist);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, 28);
          ctx.lineTo(cx, 184);
          ctx.stroke();
          ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
          ctx.font = '500 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`T${corner.number}`, cx, 180);
        }
      }
      ctx.textAlign = 'left';
    }

    // Draw each channel frame & traces
    for (const ch of CHANNEL_LAYOUT) {
      const yMin = ch.id === 'delta' ? -deltaBound : ch.min;
      const yMax = ch.id === 'delta' ? deltaBound : ch.max;
      const yOf = (val: number) =>
        ch.top + ch.height - ((Math.max(yMin, Math.min(yMax, val)) - yMin) / (yMax - yMin)) * ch.height;

      // Channel background box
      ctx.fillStyle = 'rgba(255,255,255,0.015)';
      ctx.fillRect(PAD_LEFT, ch.top, plotW, ch.height);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.strokeRect(PAD_LEFT, ch.top, plotW, ch.height);

      // Horizontal grid lines & Y axis labels
      const ticks =
        ch.id === 'speed'
          ? [100, 175, 250, 325]
          : ch.id === 'delta'
            ? [-deltaBound, 0, deltaBound]
            : ch.id === 'pedals'
              ? [0, 50, 100]
              : [2, 4, 6, 8];

      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      for (const tick of ticks) {
        const ty = yOf(tick);
        ctx.strokeStyle = tick === 0 && ch.id === 'delta' ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, ty);
        ctx.lineTo(PAD_LEFT + plotW, ty);
        ctx.stroke();

        ctx.fillStyle = '#7e8ca3';
        const text = ch.id === 'delta' ? `${tick > 0 ? '+' : ''}${tick.toFixed(1)}` : String(tick);
        ctx.fillText(text, PAD_LEFT - 7, ty + 3);
      }

      // Channel title
      ctx.textAlign = 'left';
      ctx.fillStyle = '#98a4b8';
      ctx.font = '600 10px "Chakra Petch", sans-serif';
      ctx.fillText(ch.title, PAD_LEFT + 8, ch.top + 13);

      // Channel-specific traces
      if (ch.id === 'speed') {
        drawLine(ctx, visibleA, (p) => xOf(p.distanceM), (p) => yOf(p.speedKph), colorA, 2.1);
        drawLine(ctx, visibleB, (p) => xOf(p.distanceM), (p) => yOf(p.speedKph), colorB, 2.0);
      } else if (ch.id === 'delta') {
        const zeroY = yOf(0);
        // Shaded advantage fill
        for (let i = 1; i < visibleDelta.length; i += 1) {
          const prev = visibleDelta[i - 1]!;
          const cur = visibleDelta[i]!;
          ctx.fillStyle = cur.deltaSeconds >= 0 ? `${colorA}2A` : `${colorB}2A`;
          ctx.beginPath();
          ctx.moveTo(xOf(prev.distanceM), zeroY);
          ctx.lineTo(xOf(prev.distanceM), yOf(prev.deltaSeconds));
          ctx.lineTo(xOf(cur.distanceM), yOf(cur.deltaSeconds));
          ctx.lineTo(xOf(cur.distanceM), zeroY);
          ctx.closePath();
          ctx.fill();
        }
        drawLine(ctx, visibleDelta, (p) => xOf(p.distanceM), (p) => yOf(p.deltaSeconds), '#F3F5F8', 1.8);
      } else if (ch.id === 'pedals') {
        // Throttle solid
        drawLine(ctx, visibleA, (p) => xOf(p.distanceM), (p) => yOf(p.throttlePct), colorA, 1.8);
        drawLine(ctx, visibleB, (p) => xOf(p.distanceM), (p) => yOf(p.throttlePct), colorB, 1.8);
        // Brake dashed
        ctx.save();
        ctx.setLineDash([4, 3]);
        drawLine(ctx, visibleA, (p) => xOf(p.distanceM), (p) => yOf(p.brakePct), '#FF5B57', 1.4);
        drawLine(ctx, visibleB, (p) => xOf(p.distanceM), (p) => yOf(p.brakePct), '#FACC15', 1.4);
        ctx.restore();
      } else if (ch.id === 'gear') {
        // DRS active background bands
        for (let i = 1; i < visibleA.length; i += 1) {
          const prev = visibleA[i - 1]!;
          const cur = visibleA[i]!;
          if (cur.drs || visibleB[i]?.drs) {
            ctx.fillStyle = 'rgba(0, 210, 106, 0.12)';
            ctx.fillRect(
              xOf(prev.distanceM),
              ch.top + 1,
              Math.max(1, xOf(cur.distanceM) - xOf(prev.distanceM)),
              ch.height - 2
            );
          }
        }
        drawStepLine(ctx, visibleA, (p) => xOf(p.distanceM), (p) => yOf(p.gear), colorA, 1.9);
        drawStepLine(ctx, visibleB, (p) => xOf(p.distanceM), (p) => yOf(p.gear), colorB, 1.7);
      }
    }

    // Distance X axis labels at bottom
    ctx.fillStyle = '#7e8ca3';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const xTicks = 8;
    for (let i = 0; i <= xTicks; i += 1) {
      const dist = minDist + (i / xTicks) * distSpan;
      ctx.fillText(`${Math.round(dist)}m`, xOf(dist), TOTAL_CANVAS_HEIGHT - 8);
    }

    // Interactive hover crosshair
    if (hoverIdx !== null && visibleA[hoverIdx] && visibleB[hoverIdx]) {
      const hx = xOf(visibleA[hoverIdx]!.distanceM);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, 14);
      ctx.lineTo(hx, TOTAL_CANVAS_HEIGHT - 24);
      ctx.stroke();

      // Speed highlight dots
      const speedCh = CHANNEL_LAYOUT[0];
      const ySpeed = (v: number) =>
        speedCh.top + speedCh.height - ((v - speedCh.min) / (speedCh.max - speedCh.min)) * speedCh.height;
      drawDot(ctx, hx, ySpeed(visibleA[hoverIdx]!.speedKph), colorA);
      drawDot(ctx, hx, ySpeed(visibleB[hoverIdx]!.speedKph), colorB);
    }

    ctx.restore();
  }, [width, visibleA, visibleB, visibleDelta, minDist, maxDist, deltaBound, colorA, colorB, hoverIdx, comparison.circuitLengthM]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const plotW = Math.max(100, width - PAD_LEFT - PAD_RIGHT);
    const ratio = (x - PAD_LEFT) / plotW;
    if (ratio < 0 || ratio > 1) {
      setHoverIdx(null);
      onHoverDistanceRatio?.(null);
      return;
    }
    const idx = Math.min(visibleA.length - 1, Math.max(0, Math.round(ratio * (visibleA.length - 1))));
    setHoverIdx(idx);
    const dist = visibleA[idx]?.distanceM ?? 0;
    onHoverDistanceRatio?.(comparison.circuitLengthM > 0 ? dist / comparison.circuitLengthM : ratio);
  };

  const zoomIn = () => {
    const [a, b] = zoomRange;
    const span = b - a;
    if (span <= 0.16) return;
    const center = hoverIdx !== null && visibleA.length > 1
      ? a + (hoverIdx / (visibleA.length - 1)) * span
      : (a + b) / 2;
    const nextSpan = Math.max(0.15, span * 0.6);
    const nextA = Math.max(0, Math.min(1 - nextSpan, center - nextSpan / 2));
    setZoomRange([nextA, nextA + nextSpan]);
  };

  const zoomOut = () => {
    const [a, b] = zoomRange;
    const span = Math.min(1, (b - a) * 1.5);
    const center = (a + b) / 2;
    const nextA = Math.max(0, Math.min(1 - span, center - span / 2));
    setZoomRange([nextA, nextA + span]);
  };

  const activeIdx = hoverIdx ?? Math.floor(visibleA.length * 0.5);
  const ptA = visibleA[activeIdx];
  const ptB = visibleB[activeIdx];
  const ptD = visibleDelta[activeIdx];

  return (
    <div className="telemetry-canvas-wrap" ref={containerRef}>
      {/* Live Synchronized HUD Readout */}
      <div className="telemetry-hud-bar">
        <span style={{ color: 'var(--text-muted)' }}>
          DIST <strong style={{ color: 'var(--text-primary)' }}>{ptA ? `${Math.round(ptA.distanceM)}m` : '—'}</strong>
        </span>

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: colorA, display: 'inline-block' }} />
          <strong>{comparison.driverA.driverCode}</strong>
          <span>{ptA ? `${ptA.speedKph.toFixed(0)} kph` : '—'}</span>
          <span style={{ color: 'var(--text-muted)' }}>
            T:{ptA?.throttlePct.toFixed(0)}% B:{ptA?.brakePct.toFixed(0)}% G{ptA?.gear}
            {ptA?.drs ? ' DRS' : ''}
          </span>
        </span>

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: colorB, display: 'inline-block' }} />
          <strong>{comparison.driverB.driverCode}</strong>
          <span>{ptB ? `${ptB.speedKph.toFixed(0)} kph` : '—'}</span>
          <span style={{ color: 'var(--text-muted)' }}>
            T:{ptB?.throttlePct.toFixed(0)}% B:{ptB?.brakePct.toFixed(0)}% G{ptB?.gear}
            {ptB?.drs ? ' DRS' : ''}
          </span>
        </span>

        <span
          style={{
            color:
              ptD && ptD.deltaSeconds > 0
                ? colorA
                : ptD && ptD.deltaSeconds < 0
                  ? colorB
                  : 'var(--text-primary)',
            fontWeight: 700,
          }}
        >
          Δ {ptD ? formatDelta(ptD.deltaSeconds) : '—'}
        </span>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 5 }}>
          <button type="button" className="btn btn-sm btn-icon" onClick={zoomIn} title="Zoom in track segment">
            <ZoomIn size={13} />
          </button>
          <button type="button" className="btn btn-sm btn-icon" onClick={zoomOut} title="Zoom out">
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => setZoomRange([0, 1])}
            title="Reset zoom"
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setHoverIdx(null);
          onHoverDistanceRatio?.(null);
        }}
        style={{ display: 'block', cursor: 'crosshair' }}
      />
    </div>
  );
}

function drawLine<T>(
  ctx: CanvasRenderingContext2D,
  pts: T[],
  xOf: (p: T) => number,
  yOf: (p: T) => number,
  stroke: string,
  lineWidth: number
) {
  if (pts.length < 2) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(p);
    const y = yOf(p);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function drawStepLine<T>(
  ctx: CanvasRenderingContext2D,
  pts: T[],
  xOf: (p: T) => number,
  yOf: (p: T) => number,
  stroke: string,
  lineWidth: number
) {
  if (pts.length < 2) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(p);
    const y = yOf(p);
    if (idx === 0) {
      ctx.moveTo(x, y);
    } else {
      const prevY = yOf(pts[idx - 1]!);
      ctx.lineTo(x, prevY);
      ctx.lineTo(x, y);
    }
  });
  ctx.stroke();
}

function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#090b0f';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

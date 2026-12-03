import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileJson,
  Layers,
  Link2,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  formatDelta,
  formatLapTime,
  formatSectorTime,
  telemetryComparisonToCsv,
  telemetryComparisonToJson,
  type SessionInfo,
  type StintAnalysisResponse,
  type TelemetryComparisonResponse,
  type TireCompound,
} from '@apextelemetry/core';
import { useApex } from '../context/ApexContext.js';
import { PanelLoadingOverlay, TableSkeleton } from './LoadingState.js';
import { SessionSelector } from './SessionSelector.js';
import { TelemetryCanvas } from './TelemetryCanvas.js';
import { TelemetryTrackHeatmap } from './TelemetryTrackHeatmap.js';
import { VirtualList } from './VirtualTable.js';

const COMPOUND_COLORS: Record<TireCompound, string> = {
  SOFT: '#FF3B30',
  MEDIUM: '#FACC15',
  HARD: '#E5E7EB',
  INTERMEDIATE: '#22C55E',
  WET: '#3B82F6',
  UNKNOWN: '#94A3B8',
};

export function TelemetryStudioView() {
  const { client, platform, telemetryParams, openTelemetryComparison, buildShareUrl, showToast, startLoading } = useApex();

  const [sessionYear, setSessionYear] = useState<number>(telemetryParams.sessionYear ?? 2026);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [comparison, setComparison] = useState<TelemetryComparisonResponse | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(true);
  const [stintsData, setStintsData] = useState<StintAnalysisResponse | null>(null);
  const [loadingStints, setLoadingStints] = useState(true);
  const [hideOutliers, setHideOutliers] = useState(true);
  const [stintDriverFilter, setStintDriverFilter] = useState<'COMPARED' | 'ALL'>('COMPARED');
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);

  useEffect(() => {
    if (telemetryParams.sessionYear) {
      setSessionYear(telemetryParams.sessionYear);
    }
  }, [telemetryParams.sessionYear]);

  useEffect(() => {
    let active = true;
    const stop = startLoading(`Loading ${sessionYear} telemetry sessions…`);
    client
      .getSessions(sessionYear)
      .then((list) => {
        if (!active) return;
        setSessions(list);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, sessionYear, startLoading]);

  useEffect(() => {
    let active = true;
    setLoadingTelemetry(true);
    const stop = startLoading('Fetching OpenF1 car telemetry…');
    client
      .getTelemetryComparison(telemetryParams)
      .then((res) => {
        if (!active) return;
        setComparison(res);
        const yearMatch = /^(\d{4})\b/.exec(res.sessionName);
        if (yearMatch) {
          const parsedYear = Number(yearMatch[1]);
          if (parsedYear >= 2023 && parsedYear <= 2026) {
            setSessionYear(parsedYear);
          }
        }
        setLoadingTelemetry(false);
      })
      .catch(() => {
        if (active) setLoadingTelemetry(false);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, telemetryParams, startLoading]);

  const activeSessionKey = comparison?.sessionKey ?? telemetryParams.sessionKey;
  const activeDriver1 = comparison?.driverA.driverNumber ?? telemetryParams.driver1;
  const activeDriver2 = comparison?.driverB.driverNumber ?? telemetryParams.driver2;
  const activeLap1 = comparison?.driverA.lapNumber ?? telemetryParams.lap1;
  const activeLap2 = comparison?.driverB.lapNumber ?? telemetryParams.lap2;

  // Defer stints fetch until comparison resolves a real sessionKey so cold loads don't contend on OpenF1
  const resolvedComparisonSessionKey = comparison?.sessionKey;
  useEffect(() => {
    if (!resolvedComparisonSessionKey) return;
    let active = true;
    setLoadingStints(true);
    const stop = startLoading('Analyzing tire stints & laps…');
    client
      .getStintAnalysis(resolvedComparisonSessionKey)
      .then((res) => {
        if (!active) return;
        setStintsData(res);
        setLoadingStints(false);
      })
      .catch(() => {
        if (active) setLoadingStints(false);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, resolvedComparisonSessionKey, startLoading]);

  const handleCopyDeepLink = async () => {
    const url = buildShareUrl('telemetry', {
      sessionKey: activeSessionKey,
      driver1: activeDriver1,
      driver2: activeDriver2,
      lap1: activeLap1,
      lap2: activeLap2,
    });
    await platform.copyDeepLink(url);
    showToast(`Copied shareable deep link: ${comparison?.driverA.driverCode} vs ${comparison?.driverB.driverCode}`);
  };

  const handleExportCsv = async () => {
    if (!comparison) return;
    const csv = telemetryComparisonToCsv(comparison);
    await platform.exportFile(
      `apextelemetry-${comparison.driverA.driverCode}-vs-${comparison.driverB.driverCode}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    showToast('Exported telemetry traces as CSV');
  };

  const handleExportJson = async () => {
    if (!comparison) return;
    const json = telemetryComparisonToJson(comparison);
    await platform.exportFile(
      `apextelemetry-${comparison.driverA.driverCode}-vs-${comparison.driverB.driverCode}.json`,
      json,
      'application/json'
    );
    showToast('Exported full telemetry dataset as JSON');
  };

  const visibleStints = useMemo(() => {
    if (!stintsData) return [];
    if (stintDriverFilter === 'ALL') return stintsData.stints;
    return stintsData.stints.filter(
      (s) => s.driverNumber === activeDriver1 || s.driverNumber === activeDriver2
    );
  }, [stintsData, stintDriverFilter, activeDriver1, activeDriver2]);

  const filteredLaps = useMemo(() => {
    if (!stintsData) return [];
    return stintsData.allLaps
      .filter((l) => {
        if (
          stintDriverFilter === 'COMPARED' &&
          l.driverNumber !== activeDriver1 &&
          l.driverNumber !== activeDriver2
        ) {
          return false;
        }
        if (hideOutliers && (l.isPitInLap || l.isPitOutLap || l.isSafetyCarLap)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.lapNumber - b.lapNumber || a.lapTimeSeconds - b.lapTimeSeconds);
  }, [stintsData, stintDriverFilter, hideOutliers, activeDriver1, activeDriver2]);

  const lapDelta = comparison
    ? comparison.driverB.lapTimeSeconds - comparison.driverA.lapTimeSeconds
    : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Driver & Lap Comparison Toolbar */}
      <div className="telemetry-toolbar">
        <div className="telemetry-controls-group">
          <SlidersHorizontal size={15} color="#E10600" />
          <span className="display-font" style={{ fontWeight: 700, fontSize: 13 }}>
            TELEMETRY STUDIO
          </span>

          <SessionSelector
            idPrefix="telemetry"
            year={sessionYear}
            onYearChange={(nextYear) => {
              setSessionYear(nextYear);
              client.getSessions(nextYear).then((list) => {
                if (list.length > 0) {
                  openTelemetryComparison({
                    sessionKey: list[0]!.sessionKey,
                    sessionYear: nextYear,
                    driver1: 0,
                    driver2: 0,
                    lap1: undefined,
                    lap2: undefined,
                  });
                }
              });
            }}
            sessions={sessions}
            selectedSessionKey={activeSessionKey || undefined}
            onSessionChange={(sk) =>
              openTelemetryComparison({
                sessionKey: sk,
                driver1: 0,
                driver2: 0,
                lap1: undefined,
                lap2: undefined,
              })
            }
          />

          {/* Driver A */}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>DRIVER A</span>
            <select
              id="telemetry-driver-a"
              className="select-input"
              value={activeDriver1 || ''}
              onChange={(e) =>
                openTelemetryComparison({
                  sessionKey: activeSessionKey,
                  driver1: Number(e.target.value),
                  driver2: activeDriver2,
                  lap1: undefined,
                })
              }
            >
              {(comparison?.availableDrivers ?? []).map((d) => (
                <option key={d.driverNumber} value={d.driverNumber}>
                  #{d.driverNumber} {d.code} — {d.fullName}
                </option>
              ))}
            </select>
          </label>

          <select
            aria-label="Driver A Lap"
            className="select-input mono"
            value={activeLap1 ?? ''}
            onChange={(e) =>
              openTelemetryComparison({
                sessionKey: activeSessionKey,
                driver1: activeDriver1,
                driver2: activeDriver2,
                lap1: Number(e.target.value),
              })
            }
          >
            {(
              comparison?.availableDrivers.find((d) => d.driverNumber === activeDriver1)
                ?.availableLaps ?? (activeLap1 ? [activeLap1] : [])
            ).map((l) => (
              <option key={l} value={l}>
                Lap {l}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-sm btn-icon"
            title="Swap drivers"
            onClick={() =>
              openTelemetryComparison({
                sessionKey: activeSessionKey,
                driver1: activeDriver2,
                driver2: activeDriver1,
                lap1: activeLap2,
                lap2: activeLap1,
              })
            }
          >
            <ArrowLeftRight size={13} />
          </button>

          {/* Driver B */}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>DRIVER B</span>
            <select
              id="telemetry-driver-b"
              className="select-input"
              value={activeDriver2 || ''}
              onChange={(e) =>
                openTelemetryComparison({
                  sessionKey: activeSessionKey,
                  driver1: activeDriver1,
                  driver2: Number(e.target.value),
                  lap2: undefined,
                })
              }
            >
              {(comparison?.availableDrivers ?? []).map((d) => (
                <option key={d.driverNumber} value={d.driverNumber}>
                  #{d.driverNumber} {d.code} — {d.fullName}
                </option>
              ))}
            </select>
          </label>

          <select
            aria-label="Driver B Lap"
            className="select-input mono"
            value={activeLap2 ?? ''}
            onChange={(e) =>
              openTelemetryComparison({
                sessionKey: activeSessionKey,
                driver1: activeDriver1,
                driver2: activeDriver2,
                lap2: Number(e.target.value),
              })
            }
          >
            {(
              comparison?.availableDrivers.find((d) => d.driverNumber === activeDriver2)
                ?.availableLaps ?? (activeLap2 ? [activeLap2] : [])
            ).map((l) => (
              <option key={l} value={l}>
                Lap {l}
              </option>
            ))}
          </select>

          {loadingTelemetry && (
            <span className="mono" style={{ fontSize: 11, color: 'var(--accent-cyan)' }}>
              Loading car telemetry…
            </span>
          )}
        </div>

        <div className="telemetry-controls-group">
          <button id="share-telemetry-link" type="button" className="btn btn-sm" onClick={handleCopyDeepLink}>
            <Link2 size={13} />
            Share Link
          </button>
          <button id="export-telemetry-csv" type="button" className="btn btn-sm" onClick={handleExportCsv}>
            <Download size={13} />
            Export CSV
          </button>
          <button id="export-telemetry-json" type="button" className="btn btn-sm" onClick={handleExportJson}>
            <FileJson size={13} />
            Export JSON
          </button>
        </div>
      </div>

      {/* KPI Comparison Ribbon */}
      {comparison && (
        <div className="kpi-strip">
          <div className="metric-box">
            <div className="metric-label">Lap Time Delta ({comparison.driverB.driverCode} vs {comparison.driverA.driverCode})</div>
            <div className="metric-value" style={{ color: lapDelta <= 0 ? 'var(--timing-green)' : 'var(--accent-amber)' }}>
              {formatDelta(lapDelta)}
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
              {comparison.driverA.driverCode} {formatLapTime(comparison.driverA.lapTimeSeconds)} ·{' '}
              {comparison.driverB.driverCode} {formatLapTime(comparison.driverB.lapTimeSeconds)}
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Top Speed (Speed Trap)</div>
            <div className="metric-value">
              {comparison.driverA.maxSpeedKph} / {comparison.driverB.maxSpeedKph} <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>kph</span>
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
              Avg {comparison.driverA.avgSpeedKph} vs {comparison.driverB.avgSpeedKph} kph
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Full Throttle %</div>
            <div className="metric-value">
              {comparison.driverA.fullThrottlePct}% / {comparison.driverB.fullThrottlePct}%
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
              {comparison.circuitName} · {(comparison.circuitLengthM / 1000).toFixed(3)} km
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Sector Breakdown (S1 / S2 / S3)</div>
            <div className="mono" style={{ fontSize: 11.5, marginTop: 4 }}>
              <div>
                <strong style={{ color: comparison.driverA.teamColor }}>{comparison.driverA.driverCode}</strong>:{' '}
                {comparison.driverA.sectorTimes.map((s) => formatSectorTime(s)).join(' · ')}
              </div>
              <div>
                <strong style={{ color: comparison.driverB.teamColor }}>{comparison.driverB.driverCode}</strong>:{' '}
                {comparison.driverB.sectorTimes.map((s) => formatSectorTime(s)).join(' · ')}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Synchronized Multi-Channel Telemetry Canvas */}
      <section className="panel panel-loadable">
        <div className="panel-header">
          <h2 className="panel-title">
            <Layers size={15} color="#38BDF8" />
            Synchronized Car Telemetry Traces
          </h2>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {comparison?.sessionName ?? 'Fetching session telemetry…'}
          </span>
        </div>
        {comparison ? (
          <div className="panel-loadable">
            {loadingTelemetry && (
              <PanelLoadingOverlay
                label="Downloading Car Telemetry Traces"
                sublabel="Aligning speed, delta-time, throttle, brake & gear across track distance…"
              />
            )}
            <TelemetryCanvas comparison={comparison} onHoverDistanceRatio={setHoverRatio} />
          </div>
        ) : (
          <TableSkeleton
            rows={12}
            label="Downloading OpenF1 Car Telemetry"
            sublabel="Fetching high-frequency speed, throttle, brake, gear & RPM channels…"
          />
        )}
      </section>

      {/* Circuit Dominance / Speed Heatmap & Corner Braking Analysis */}
      {comparison && (
        <TelemetryTrackHeatmap comparison={comparison} hoverRatio={hoverRatio} />
      )}

      {/* Lap Time Distribution & Tire Degradation Studio */}
      <div className="split-grid">
        <section className="panel panel-loadable">
          {loadingStints && (
            <PanelLoadingOverlay
              label="Computing Tire Degradation Curves"
              sublabel="Analyzing stint pace and excluding Pit/SC outliers…"
            />
          )}
          <div className="panel-header">
            <h2 className="panel-title">
              <TrendingUp size={15} color="#FACC15" />
              Lap Time & Tire Degradation Curves
            </h2>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className={`btn btn-sm ${stintDriverFilter === 'COMPARED' ? 'btn-primary' : ''}`}
                onClick={() => setStintDriverFilter('COMPARED')}
              >
                A vs B
              </button>
              <button
                type="button"
                className={`btn btn-sm ${stintDriverFilter === 'ALL' ? 'btn-primary' : ''}`}
                onClick={() => setStintDriverFilter('ALL')}
              >
                Top 10
              </button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hideOutliers}
                  onChange={(e) => setHideOutliers(e.target.checked)}
                />
                Exclude Pit/SC
              </label>
            </div>
          </div>

          <div className="panel-body">
            <TireDegradationSvg laps={filteredLaps} />

            {/* Stint Degradation Summary Cards */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                gap: 8,
                marginTop: 12,
              }}
            >
              {visibleStints.slice(0, 6).map((st) => (
                <div key={`${st.driverNumber}-${st.stintNumber}`} className="metric-box">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className="display-font" style={{ fontWeight: 700, color: st.teamColor }}>
                      {st.driverCode} · S{st.stintNumber}
                    </span>
                    <span className={`tire-badge tire-${st.compound}`} style={{ width: 19, height: 19, fontSize: 9.5 }}>
                      {st.compound[0]}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>
                    Avg {formatLapTime(st.avgLapSeconds)}
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    L{st.lapStart}–L{st.lapEnd} ({st.stintLength}L) · Deg{' '}
                    <span style={{ color: st.degradationPerLapSeconds > 0.05 ? 'var(--accent-amber)' : 'var(--timing-green)' }}>
                      {st.degradationPerLapSeconds >= 0 ? '+' : ''}
                      {st.degradationPerLapSeconds.toFixed(3)}s/L
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Virtualized Session Lap Table */}
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Lap Distribution Ledger ({filteredLaps.length} Laps)</h2>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Virtualized</span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '52px 66px 90px 68px 68px 68px 1fr',
              padding: '7px 12px',
              background: 'var(--bg-inset)',
              borderBottom: '1px solid var(--border-subtle)',
              fontSize: 10.5,
              fontFamily: 'var(--font-display)',
              color: 'var(--text-muted)',
              textTransform: 'uppercase',
            }}
          >
            <div>LAP</div>
            <div>DRV</div>
            <div>TIME</div>
            <div>S1</div>
            <div>S2</div>
            <div>S3</div>
            <div>TIRE</div>
          </div>

          <VirtualList
            items={filteredLaps}
            rowHeight={32}
            height={360}
            getKey={(l) => `${l.driverNumber}-${l.lapNumber}`}
            renderRow={(lap) => (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '52px 66px 90px 68px 68px 68px 1fr',
                  alignItems: 'center',
                  height: 32,
                  padding: '0 12px',
                  borderBottom: '1px solid rgba(255,255,255,0.04)',
                  fontSize: 11.5,
                }}
                className="mono"
              >
                <div style={{ color: 'var(--text-muted)' }}>L{lap.lapNumber}</div>
                <div style={{ fontWeight: 700, color: lap.teamColor }}>{lap.driverCode}</div>
                <div>{formatLapTime(lap.lapTimeSeconds)}</div>
                <div style={{ color: 'var(--text-secondary)' }}>{formatSectorTime(lap.sector1Seconds)}</div>
                <div style={{ color: 'var(--text-secondary)' }}>{formatSectorTime(lap.sector2Seconds)}</div>
                <div style={{ color: 'var(--text-secondary)' }}>{formatSectorTime(lap.sector3Seconds)}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: COMPOUND_COLORS[lap.tireCompound],
                      display: 'inline-block',
                    }}
                  />
                  <span style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    {lap.tireCompound.slice(0, 3)} {lap.tireAgeLaps}L
                  </span>
                </div>
              </div>
            )}
          />
        </section>
      </div>
    </div>
  );
}

function TireDegradationSvg({ laps }: { laps: StintAnalysisResponse['allLaps'] }) {
  const width = 620;
  const height = 220;
  const pad = { top: 14, right: 16, bottom: 28, left: 52 };

  if (laps.length === 0) {
    return (
      <div style={{ height, display: 'grid', placeItems: 'center', color: 'var(--text-muted)' }}>
        No clean laps available for degradation plot.
      </div>
    );
  }

  const maxLap = Math.max(...laps.map((l) => l.lapNumber), 10);
  const times = laps.map((l) => l.lapTimeSeconds);
  const minT = Math.floor((Math.min(...times) - 0.5) * 2) / 2;
  const maxT = Math.ceil((Math.max(...times) + 0.5) * 2) / 2;
  const spanT = Math.max(1, maxT - minT);

  const xOf = (lapNum: number) =>
    pad.left + ((lapNum - 1) / Math.max(1, maxLap - 1)) * (width - pad.left - pad.right);
  const yOf = (t: number) =>
    pad.top + (1 - (t - minT) / spanT) * (height - pad.top - pad.bottom);

  // Group into continuous driver-stint polylines
  const groups = new Map<string, typeof laps>();
  for (const l of laps) {
    const k = `${l.driverNumber}-${l.stintNumber}`;
    const arr = groups.get(k) ?? [];
    arr.push(l);
    groups.set(k, arr);
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const val = minT + f * spanT;
        const y = yOf(val);
        return (
          <g key={f}>
            <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="rgba(255,255,255,0.06)" />
            <text x={pad.left - 6} y={y + 3} textAnchor="end" fill="#7e8ca3" fontSize="9.5" fontFamily="monospace">
              {formatLapTime(val)}
            </text>
          </g>
        );
      })}

      {[...groups.entries()].map(([key, pts]) => {
        const sorted = [...pts].sort((a, b) => a.lapNumber - b.lapNumber);
        const compound = sorted[0]?.tireCompound ?? 'UNKNOWN';
        const stroke = COMPOUND_COLORS[compound];
        const pathD = sorted
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xOf(p.lapNumber).toFixed(1)} ${yOf(p.lapTimeSeconds).toFixed(1)}`)
          .join(' ');
        return (
          <g key={key}>
            <path d={pathD} fill="none" stroke={stroke} strokeWidth="1.6" opacity="0.82" />
            {sorted.map((p) => (
              <circle
                key={`${p.driverNumber}-${p.lapNumber}`}
                cx={xOf(p.lapNumber)}
                cy={yOf(p.lapTimeSeconds)}
                r="2.6"
                fill={p.teamColor}
                stroke={stroke}
                strokeWidth="1"
              >
                <title>
                  {p.driverCode} Lap {p.lapNumber}: {formatLapTime(p.lapTimeSeconds)} ({p.tireCompound}, {p.tireAgeLaps}L old)
                </title>
              </circle>
            ))}
          </g>
        );
      })}

      {[1, Math.round(maxLap * 0.25), Math.round(maxLap * 0.5), Math.round(maxLap * 0.75), maxLap].map((l) => (
        <text key={l} x={xOf(l)} y={height - 8} textAnchor="middle" fill="#7e8ca3" fontSize="9.5" fontFamily="monospace">
          L{l}
        </text>
      ))}
    </svg>
  );
}

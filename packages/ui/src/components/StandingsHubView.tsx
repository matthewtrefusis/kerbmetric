import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, RefreshCw, Trophy, Users } from 'lucide-react';
import {
  RACE_POINTS_TABLE,
  simulateChampionshipWhatIf,
  type StandingsResponse,
  type WhatIfRaceInput,
} from '@apextelemetry/core';
import { useApex } from '../context/ApexContext.js';
import { PanelLoadingOverlay, TableSkeleton } from './LoadingState.js';
import { SeasonPicker } from './SeasonPicker.js';

export function StandingsHubView() {
  const { client, startLoading } = useApex();
  const [season, setSeason] = useState<number>(2026);
  const [standings, setStandings] = useState<StandingsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'wdc' | 'wcc' | 'matrix' | 'whatif'>('wdc');
  const [hoverRound, setHoverRound] = useState<number | null>(null);

  // What-If simulator state: ordered top 10 driver codes for next remaining race
  const [whatIfOrder, setWhatIfOrder] = useState<string[]>([
    'VER', 'PIA', 'LEC', 'HAM', 'RUS', 'NOR', 'ANT', 'SAI', 'ALO', 'ALB',
  ]);
  const [awardFastestLap, setAwardFastestLap] = useState(false);
  const [fastestLapCode, setFastestLapCode] = useState('VER');

  useEffect(() => {
    let active = true;
    setLoading(true);
    const stop = startLoading(`Loading ${season} standings…`);
    client
      .getStandings(season)
      .then((data) => {
        if (!active) return;
        setStandings(data);
        setLoading(false);
        if (data.drivers.length >= 10) {
          const defaultTop10 = data.drivers.slice(0, 10).map((d) => d.code);
          setWhatIfOrder(defaultTop10);
          setFastestLapCode(defaultTop10[0] ?? 'NOR');
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, season, startLoading]);

  const whatIfProjection = useMemo(() => {
    if (!standings) return null;
    const targetRace = standings.remainingRaces[0] ?? {
      round: standings.completedRounds + 1,
      raceName: 'Season Finale Simulation',
      hasSprint: false,
    };
    const simInput: WhatIfRaceInput = {
      round: targetRace.round,
      raceName: targetRace.raceName,
      top10: whatIfOrder,
      fastestLapDriverCode: fastestLapCode,
    };
    return simulateChampionshipWhatIf(
      standings.drivers,
      standings.constructors,
      [simInput],
      awardFastestLap
    );
  }, [standings, whatIfOrder, fastestLapCode, awardFastestLap]);

  const setPositionDriver = (posIdx: number, newCode: string) => {
    setWhatIfOrder((prev) => {
      const next = [...prev];
      const existingIdx = next.indexOf(newCode);
      const displaced = next[posIdx];
      next[posIdx] = newCode;
      if (existingIdx !== -1 && existingIdx !== posIdx && displaced) {
        next[existingIdx] = displaced;
      }
      return next;
    });
  };

  const applyPreset = (preset: 'ver_comeback' | 'mclaren_12' | 'ferrari_12') => {
    if (!standings) return;
    const allCodes = standings.drivers.map((d) => d.code);
    const fillRest = (lead: string[]) => [
      ...lead,
      ...allCodes.filter((c) => !lead.includes(c)),
    ].slice(0, 10);

    if (preset === 'ver_comeback') {
      setWhatIfOrder(fillRest(['VER', 'PIA', 'LEC', 'HAM', 'RUS', 'NOR']));
      setFastestLapCode('VER');
    } else if (preset === 'mclaren_12') {
      setWhatIfOrder(fillRest(['NOR', 'PIA', 'LEC', 'VER', 'HAM', 'RUS']));
      setFastestLapCode('NOR');
    } else {
      setWhatIfOrder(fillRest(['LEC', 'HAM', 'NOR', 'PIA', 'VER', 'RUS']));
      setFastestLapCode('LEC');
    }
  };

  const leaderPts = standings?.drivers[0]?.points ?? 0;
  const wccLeaderPts = standings?.constructors[0]?.points ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header Toolbar */}
      <div className="telemetry-toolbar">
        <div className="telemetry-controls-group">
          <Trophy size={16} color="#FACC15" />
          <span className="display-font" style={{ fontWeight: 700, fontSize: 13.5 }}>
            CHAMPIONSHIP HUB
          </span>

          <SeasonPicker
            id="standings-season-select"
            season={season}
            onChange={setSeason}
            suffix="Season"
          />

          {standings && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              ROUND {standings.completedRounds}/{standings.totalRounds}
            </span>
          )}
        </div>

        <div className="telemetry-controls-group">
          {(
            [
              ['wdc', 'WDC Drivers'],
              ['wcc', 'WCC Constructors'],
              ['matrix', 'Teammate Matrix'],
              ['whatif', 'What-If Simulator'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`btn btn-sm ${activeTab === id ? 'btn-primary' : ''}`}
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      {!standings ? (
        <section className="panel">
          <TableSkeleton
            rows={12}
            label={`Loading ${season} Championship Standings`}
            sublabel="Fetching WDC, WCC & full round-by-round results from Jolpica-F1…"
          />
        </section>
      ) : (
        <div className="panel-loadable">
          {loading && (
            <PanelLoadingOverlay
              label={`Loading ${season} Season Standings`}
              sublabel="Aggregating all completed Grand Prix rounds…"
            />
          )}
          {activeTab === 'whatif' && whatIfProjection ? (
        <div className="split-grid">
          {/* Simulator Controls */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Calculator size={15} color="#E10600" />
                What-If Race Outcome Builder
              </h2>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => applyPreset('ver_comeback')}>
                  Title Flip (VER P1 / NOR P6)
                </button>
                <button type="button" className="btn btn-sm" onClick={() => applyPreset('mclaren_12')}>
                  McLaren 1-2
                </button>
                <button type="button" className="btn btn-sm" onClick={() => applyPreset('ferrari_12')}>
                  Ferrari 1-2
                </button>
              </div>
            </div>
            <div className="panel-body">
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
                Simulating{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {standings.remainingRaces[0]?.raceName ?? 'Season Finale'}
                </strong>{' '}
                — assign P1 to P10 finishing order to project instant WDC & WCC flips.
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                {whatIfOrder.map((code, idx) => (
                  <div
                    key={idx}
                    className="metric-box"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
                  >
                    <span className="mono" style={{ fontWeight: 700, minWidth: 56 }}>
                      P{idx + 1}{' '}
                      <span style={{ color: 'var(--timing-green)', fontSize: 10.5 }}>
                        +{RACE_POINTS_TABLE[idx]}
                      </span>
                    </span>
                    <select
                      className="select-input"
                      style={{ flex: 1 }}
                      value={code}
                      onChange={(e) => setPositionDriver(idx, e.target.value)}
                    >
                      {standings.drivers.map((d) => (
                        <option key={`${standings.season}-${d.driverId}`} value={d.code}>
                          {d.code} — {d.firstName} {d.lastName} ({d.constructorName})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div
                style={{
                  marginTop: 12,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={awardFastestLap}
                    onChange={(e) => setAwardFastestLap(e.target.checked)}
                  />
                  Include +1 Fastest Lap Bonus Point (legacy rule)
                </label>

                {awardFastestLap && (
                  <select
                    className="select-input"
                    value={fastestLapCode}
                    onChange={(e) => setFastestLapCode(e.target.value)}
                  >
                    {whatIfOrder.map((c, idx) => (
                      <option key={`${c}-${idx}`} value={c}>
                        FL: {c}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setWhatIfOrder(standings.drivers.slice(0, 10).map((d) => d.code))}
                >
                  <RefreshCw size={12} /> Reset Order
                </button>
              </div>
            </div>
          </section>

          {/* Live Projected WDC & WCC Tables */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Projected Championship Standings</h2>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>POS</th>
                  <th>MOVE</th>
                  <th>DRIVER</th>
                  <th>NOW</th>
                  <th>SIM</th>
                  <th>PROJECTED</th>
                </tr>
              </thead>
              <tbody>
                {whatIfProjection.drivers.slice(0, 10).map((d) => (
                  <tr key={`${standings.season}-proj-${d.driverId}`}>
                    <td className="mono" style={{ fontWeight: 700 }}>{d.projectedPosition}</td>
                    <td
                      className="mono"
                      style={{
                        fontSize: 11,
                        color:
                          d.positionDelta > 0
                            ? 'var(--timing-green)'
                            : d.positionDelta < 0
                              ? '#FF5B57'
                              : 'var(--text-muted)',
                      }}
                    >
                      {d.positionDelta > 0 ? `▲${d.positionDelta}` : d.positionDelta < 0 ? `▼${Math.abs(d.positionDelta)}` : '—'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span className="team-stripe" style={{ background: d.teamColor, height: 16 }} />
                        <strong>{d.code}</strong>
                        <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{d.constructorName}</span>
                      </div>
                    </td>
                    <td className="mono" style={{ color: 'var(--text-secondary)' }}>{d.points}</td>
                    <td className="mono" style={{ color: d.deltaPoints > 0 ? 'var(--timing-green)' : 'var(--text-muted)' }}>
                      {d.deltaPoints > 0 ? `+${d.deltaPoints}` : '0'}
                    </td>
                    <td className="mono" style={{ fontWeight: 700 }}>{d.projectedPoints}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="panel-header" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <h3 className="panel-title" style={{ fontSize: 12 }}>Projected Constructors (Top 5)</h3>
            </div>
            <table className="data-table">
              <tbody>
                {whatIfProjection.constructors.slice(0, 5).map((c) => (
                  <tr key={c.constructorId}>
                    <td className="mono" style={{ fontWeight: 700, width: 34 }}>{c.projectedPosition}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span className="team-stripe" style={{ background: c.color, height: 15 }} />
                        <strong>{c.name}</strong>
                      </div>
                    </td>
                    <td className="mono" style={{ color: 'var(--timing-green)' }}>
                      {c.deltaPoints > 0 ? `+${c.deltaPoints}` : '0'}
                    </td>
                    <td className="mono" style={{ fontWeight: 700, textAlign: 'right' }}>{c.projectedPoints} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      ) : activeTab === 'matrix' ? (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Users size={15} color="#38BDF8" />
              Teammate Head-to-Head Comparison Matrix
            </h2>
          </div>
          <div
            className="panel-body"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10 }}
          >
            {standings.headToHead.map((h) => {
              const total = Math.max(1, h.raceHeadToHead[0] + h.raceHeadToHead[1]);
              const pct1 = (h.raceHeadToHead[0] / total) * 100;
              return (
                <div key={h.constructorId} className="metric-box">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <span className="display-font" style={{ fontWeight: 700, fontSize: 13 }}>
                      {h.constructorName}
                    </span>
                    <span style={{ width: 22, height: 4, borderRadius: 2, background: h.teamColor }} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <div>
                      <strong className="display-font" style={{ fontSize: 15 }}>{h.driver1Code}</strong>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        Race {h.raceHeadToHead[0]} · Quali {h.qualiHeadToHead[0]}
                      </div>
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Δ {h.pointsDelta >= 0 ? `+${h.pointsDelta}` : h.pointsDelta} pts
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong className="display-font" style={{ fontSize: 15 }}>{h.driver2Code}</strong>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        Race {h.raceHeadToHead[1]} · Quali {h.qualiHeadToHead[1]}
                      </div>
                    </div>
                  </div>
                  <div
                    style={{
                      marginTop: 8,
                      height: 6,
                      borderRadius: 3,
                      background: 'rgba(255,255,255,0.09)',
                      overflow: 'hidden',
                      display: 'flex',
                    }}
                  >
                    <div style={{ width: `${pct1}%`, background: h.teamColor }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="split-grid">
          {/* WDC or WCC Standings Table */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                {activeTab === 'wdc' ? 'World Drivers Championship (WDC)' : 'World Constructors Championship (WCC)'}
              </h2>
            </div>

            {activeTab === 'wdc' ? (
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>POS</th>
                      <th>DRIVER</th>
                      <th>TEAM</th>
                      <th>WINS</th>
                      <th>POD</th>
                      <th>AVG</th>
                      <th>PTS</th>
                      <th>GAP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {standings.drivers.map((d) => (
                      <tr key={`${standings.season}-${d.driverId}`}>
                        <td className="mono" style={{ fontWeight: 700 }}>{d.position}</td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="team-stripe" style={{ background: d.teamColor, height: 18 }} />
                            <div>
                              <strong className="display-font">{d.code}</strong>{' '}
                              <span style={{ color: 'var(--text-secondary)' }}>
                                {d.firstName} {d.lastName}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td style={{ color: 'var(--text-secondary)' }}>{d.constructorName}</td>
                        <td className="mono">{d.wins}</td>
                        <td className="mono">{d.podiums}</td>
                        <td className="mono" style={{ color: 'var(--text-muted)' }}>{d.avgFinish}</td>
                        <td className="mono" style={{ fontWeight: 700 }}>{d.points}</td>
                        <td className="mono" style={{ color: 'var(--text-muted)' }}>
                          {d.position === 1 ? '—' : `-${leaderPts - d.points}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : standings.constructors.length === 0 ? (
              <div className="panel-body" style={{ color: 'var(--text-secondary)', padding: 28, textAlign: 'center' }}>
                <strong className="display-font" style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 6 }}>
                  No Constructors’ Championship in {season}
                </strong>
                The Formula 1 World Constructors’ Championship was first awarded in 1958. Switch to <strong>WDC Drivers</strong> to view the {season} championship standings.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>POS</th>
                      <th>CONSTRUCTOR</th>
                      <th>WINS</th>
                      <th>PODIUMS</th>
                      <th>PTS</th>
                      <th>GAP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {standings.constructors.map((c) => (
                      <tr key={`${standings.season}-${c.constructorId}`}>
                        <td className="mono" style={{ fontWeight: 700 }}>{c.position}</td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="team-stripe" style={{ background: c.color, height: 18 }} />
                            <strong>{c.name}</strong>
                          </div>
                        </td>
                        <td className="mono">{c.wins}</td>
                        <td className="mono">{c.podiums}</td>
                        <td className="mono" style={{ fontWeight: 700 }}>{c.points}</td>
                        <td className="mono" style={{ color: 'var(--text-muted)' }}>
                          {c.position === 1 ? '—' : `-${wccLeaderPts - c.points}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Interactive Round-by-Round Points Progression Chart */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Round-by-Round Points Progression</h2>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {hoverRound ? `Round ${hoverRound}` : 'Hover rounds to inspect'}
              </span>
            </div>
            <div className="panel-body">
              <PointsProgressionChart
                standings={standings}
                mode={activeTab === 'wcc' ? 'wcc' : 'wdc'}
                hoverRound={hoverRound}
                onHoverRound={setHoverRound}
              />
            </div>
          </section>
        </div>
          )}
        </div>
      )}
    </div>
  );
}

function PointsProgressionChart({
  standings,
  mode,
  hoverRound,
  onHoverRound,
}: {
  standings: StandingsResponse;
  mode: 'wdc' | 'wcc';
  hoverRound: number | null;
  onHoverRound: (r: number | null) => void;
}) {
  const width = 580;
  const height = 310;
  const pad = { top: 18, right: 18, bottom: 32, left: 44 };

  const series =
    mode === 'wdc'
      ? standings.drivers.slice(0, 6).map((d) => ({
          id: `${standings.season}-${d.driverId}`,
          lookupKey: d.driverId,
          fallbackKey: d.code,
          label: d.code,
          color: d.teamColor,
          values: standings.progression.map(
            (p) => p.driverPoints[d.driverId] ?? p.driverPoints[d.code] ?? 0
          ),
        }))
      : standings.constructors.slice(0, 6).map((c) => ({
          id: `${standings.season}-${c.constructorId}`,
          lookupKey: c.constructorId,
          fallbackKey: c.constructorId,
          label: c.name,
          color: c.color,
          values: standings.progression.map((p) => p.constructorPoints[c.constructorId] ?? 0),
        }));

  const rounds = standings.progression;
  if (rounds.length === 0) {
    return <div style={{ color: 'var(--text-muted)' }}>No progression rounds available yet.</div>;
  }

  const maxPts = Math.max(50, ...series.flatMap((s) => s.values));
  const xOf = (idx: number) =>
    pad.left + (idx / Math.max(1, rounds.length - 1)) * (width - pad.left - pad.right);
  const yOf = (val: number) =>
    pad.top + (1 - val / maxPts) * (height - pad.top - pad.bottom);

  const activeIdx =
    hoverRound !== null ? rounds.findIndex((r) => r.round === hoverRound) : rounds.length - 1;
  const inspectedRound = rounds[activeIdx >= 0 ? activeIdx : rounds.length - 1];

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        onMouseLeave={() => onHoverRound(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const val = Math.round(maxPts * f);
          const y = yOf(val);
          return (
            <g key={f}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="rgba(255,255,255,0.06)" />
              <text x={pad.left - 6} y={y + 3} textAnchor="end" fill="#7e8ca3" fontSize="9.5" fontFamily="monospace">
                {val}
              </text>
            </g>
          );
        })}

        {series.map((s, sIdx) => {
          const d = s.values
            .map((v, idx) => `${idx === 0 ? 'M' : 'L'} ${xOf(idx).toFixed(1)} ${yOf(v).toFixed(1)}`)
            .join(' ');
          return (
            <path
              key={s.id}
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth={sIdx < 2 ? 2.4 : 1.7}
              strokeDasharray={sIdx % 2 === 1 && mode === 'wdc' ? '5 2' : undefined}
            />
          );
        })}

        {/* Hover capture columns */}
        {rounds.map((r, idx) => {
          const cx = xOf(idx);
          const isHovered = hoverRound === r.round;
          return (
            <g key={r.round}>
              {isHovered && (
                <line x1={cx} y1={pad.top} x2={cx} y2={height - pad.bottom} stroke="rgba(255,255,255,0.35)" />
              )}
              <rect
                x={cx - 10}
                y={pad.top}
                width={20}
                height={height - pad.top - pad.bottom}
                fill="transparent"
                onMouseEnter={() => onHoverRound(r.round)}
              />
              {(idx % Math.max(1, Math.floor(rounds.length / 8)) === 0 || idx === rounds.length - 1) && (
                <text x={cx} y={height - 10} textAnchor="middle" fill="#7e8ca3" fontSize="9" fontFamily="monospace">
                  {r.shortName}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {/* Legend & Round Snapshot */}
      {inspectedRound && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
            After R{inspectedRound.round} · <strong style={{ color: 'var(--text-primary)' }}>{inspectedRound.raceName}</strong>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {series.map((s) => {
              const pts =
                mode === 'wdc'
                  ? inspectedRound.driverPoints[s.lookupKey] ??
                    inspectedRound.driverPoints[s.fallbackKey] ??
                    0
                  : inspectedRound.constructorPoints[s.lookupKey] ?? 0;
              return (
                <span key={s.id} className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: s.color }} />
                  <strong>{s.label}</strong>
                  <span style={{ color: 'var(--text-secondary)' }}>{pts}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

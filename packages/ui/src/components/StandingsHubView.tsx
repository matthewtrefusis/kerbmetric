import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Flag, Plus, RefreshCw, Search, Trash2, Trophy, Users } from 'lucide-react';
import {
  RACE_POINTS_TABLE,
  simulateChampionshipWhatIf,
  SPRINT_POINTS_TABLE,
  type StandingsResponse,
  type WhatIfRaceInput,
} from '@apextelemetry/core';
import { useApex } from '../context/ApexContext.js';
import { PanelLoadingOverlay, TableSkeleton } from './LoadingState.js';
import { SeasonPicker } from './SeasonPicker.js';

interface SimRaceDraft {
  id: string;
  label: string;
  /** Unique driverIds */
  top10: string[];
  hasSprint: boolean;
  sprintTop8: string[];
  fastestLapDriverId: string;
}

export function StandingsHubView() {
  const { client, startLoading, selectedSeason: season, setSelectedSeason: setSeason } = useApex();
  const [standings, setStandings] = useState<StandingsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [enrichingResults, setEnrichingResults] = useState<boolean>(false);
  const [retryTick, setRetryTick] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<'wdc' | 'wcc' | 'results' | 'matrix' | 'whatif'>('wdc');
  const [hoverRound, setHoverRound] = useState<number | null>(null);
  const [selectedResultRound, setSelectedResultRound] = useState<number | null>(null);
  const [driverSearch, setDriverSearch] = useState<string>('');

  // Multi-race What-If simulator state
  const [simRaces, setSimRaces] = useState<SimRaceDraft[]>([]);
  const [activeSimIdx, setActiveSimIdx] = useState<number>(0);
  const [awardFastestLap, setAwardFastestLap] = useState(false);

  useEffect(() => {
    let active = true;
    let phase2Timer: ReturnType<typeof setTimeout> | null = null;
    setLoading(true);
    setEnrichingResults(false);
    setDriverSearch('');
    const stop = startLoading(`Loading ${season} standings…`);

    const applyStandings = (data: StandingsResponse, initSim: boolean) => {
      setStandings(data);
      setSelectedResultRound((prev) => prev ?? data.roundResults?.[0]?.round ?? null);

      if (initSim && data.drivers.length >= 10) {
        const defaultTop10 = data.drivers.slice(0, 10).map((d) => d.driverId);
        const initialRaces =
          data.remainingRaces.length > 0
            ? data.remainingRaces.slice(0, 4).map((r) => ({
                id: `r-${r.round}`,
                label: `R${r.round} · ${r.raceName}`,
                top10: [...defaultTop10],
                hasSprint: r.hasSprint,
                sprintTop8: defaultTop10.slice(0, 8),
                fastestLapDriverId: defaultTop10[0] ?? '',
              }))
            : [
                {
                  id: 'sim-1',
                  label: 'Hypothetical Finale',
                  top10: [...defaultTop10],
                  hasSprint: false,
                  sprintTop8: defaultTop10.slice(0, 8),
                  fastestLapDriverId: defaultTop10[0] ?? '',
                },
              ];
        setSimRaces(initialRaces);
        setActiveSimIdx(0);
      }
    };

    // Phase 1: fast WDC + WCC + schedule (~0.4-0.8s) so standings render immediately
    client
      .getStandings(season, { lite: true })
      .then((liteData) => {
        if (!active) return;
        applyStandings(liteData, true);
        setLoading(false);
        stop();

        // Phase 2: debounce 450ms so rapid season browsing doesn't waste Jolpica rate quota
        const hasResults = (liteData.roundResults?.length ?? 0) > 0;
        if (!hasResults && liteData.mode !== 'replay') {
          setEnrichingResults(true);
          phase2Timer = setTimeout(() => {
            if (!active) return;
            client
              .getStandings(season)
              .then((fullData) => {
                if (!active) return;
                if (fullData.mode !== 'replay' && fullData.drivers.length > 0) {
                  applyStandings(fullData, false);
                }
              })
              .catch(() => {})
              .finally(() => {
                if (active) setEnrichingResults(false);
              });
          }, 450);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
          stop();
        }
      });

    return () => {
      active = false;
      if (phase2Timer) clearTimeout(phase2Timer);
      stop();
    };
  }, [client, season, startLoading, retryTick]);

  const currentSim = simRaces[activeSimIdx] ?? simRaces[0];

  const whatIfProjection = useMemo(() => {
    if (!standings || simRaces.length === 0) return null;
    const inputs: WhatIfRaceInput[] = simRaces.map((r, idx) => ({
      round: standings.completedRounds + idx + 1,
      raceName: r.label,
      top10: r.top10,
      fastestLapDriverCode: r.fastestLapDriverId,
      sprintTop8: r.hasSprint ? r.sprintTop8 : undefined,
    }));
    return simulateChampionshipWhatIf(
      standings.drivers,
      standings.constructors,
      inputs,
      awardFastestLap
    );
  }, [standings, simRaces, awardFastestLap]);

  const updateCurrentSim = (updater: (draft: SimRaceDraft) => SimRaceDraft) => {
    setSimRaces((prev) =>
      prev.map((item, idx) => (idx === activeSimIdx ? updater(item) : item))
    );
  };

  const setPositionDriver = (posIdx: number, newDriverId: string) => {
    updateCurrentSim((draft) => {
      const next = [...draft.top10];
      const existingIdx = next.indexOf(newDriverId);
      const displaced = next[posIdx];
      next[posIdx] = newDriverId;
      if (existingIdx !== -1 && existingIdx !== posIdx && displaced) {
        next[existingIdx] = displaced;
      }
      return { ...draft, top10: next };
    });
  };

  const addHypotheticalRace = () => {
    if (!standings || simRaces.length >= 5) return;
    const defaultTop10 = standings.drivers.slice(0, 10).map((d) => d.driverId);
    const nextIdx = simRaces.length + 1;
    setSimRaces((prev) => [
      ...prev,
      {
        id: `sim-${Date.now()}`,
        label: `Extra Race #${nextIdx}`,
        top10: [...defaultTop10],
        hasSprint: false,
        sprintTop8: defaultTop10.slice(0, 8),
        fastestLapDriverId: defaultTop10[0] ?? '',
      },
    ]);
    setActiveSimIdx(simRaces.length);
  };

  const removeSimRace = (idx: number) => {
    if (simRaces.length <= 1) return;
    setSimRaces((prev) => prev.filter((_, i) => i !== idx));
    setActiveSimIdx((cur) => Math.max(0, Math.min(cur, simRaces.length - 2)));
  };

  const applyPreset = (preset: 'title_flip' | 'p1_sweep' | 'reverse_top6') => {
    if (!standings) return;
    const allIds = standings.drivers.map((d) => d.driverId);
    const fillRest = (lead: string[]) => [
      ...lead,
      ...allIds.filter((id) => !lead.includes(id)),
    ].slice(0, 10);

    if (preset === 'title_flip' && allIds.length >= 6) {
      const lead = [allIds[1]!, allIds[2]!, allIds[3]!, allIds[4]!, allIds[5]!, allIds[0]!];
      updateCurrentSim((d) => ({ ...d, top10: fillRest(lead), fastestLapDriverId: allIds[1]! }));
    } else if (preset === 'p1_sweep') {
      updateCurrentSim((d) => ({ ...d, top10: allIds.slice(0, 10), fastestLapDriverId: allIds[0]! }));
    } else if (allIds.length >= 6) {
      const reversed = [...allIds.slice(0, 6)].reverse();
      updateCurrentSim((d) => ({ ...d, top10: fillRest(reversed), fastestLapDriverId: reversed[0]! }));
    }
  };

  const filteredWdcDrivers = useMemo(() => {
    if (!standings) return [];
    const q = driverSearch.trim().toLowerCase();
    if (!q) return standings.drivers;
    return standings.drivers.filter(
      (d) =>
        d.code.toLowerCase().includes(q) ||
        `${d.firstName} ${d.lastName}`.toLowerCase().includes(q) ||
        d.constructorName.toLowerCase().includes(q)
    );
  }, [standings, driverSearch]);

  const activeRoundResult = useMemo(() => {
    if (!standings?.roundResults || standings.roundResults.length === 0) return null;
    return (
      standings.roundResults.find((r) => r.round === selectedResultRound) ??
      standings.roundResults[0]!
    );
  }, [standings, selectedResultRound]);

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
              ['results', 'Race Results'],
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
          {enrichingResults && (
            <span
              className="mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 10.5,
                color: 'var(--accent-cyan)',
                padding: '3px 8px',
                borderRadius: 999,
                background: 'rgba(56, 189, 248, 0.08)',
                border: '1px solid rgba(56, 189, 248, 0.22)',
              }}
            >
              <span className="spinner-ring" style={{ width: 10, height: 10, borderWidth: 1.5 }} />
              Syncing race results…
            </span>
          )}
        </div>
      </div>

      {/* Main Content */}
      {!standings ? (
        <section className="panel">
          <TableSkeleton
            rows={12}
            label={`Loading ${season} Championship Standings`}
            sublabel="Fetching WDC & WCC tables from Jolpica-F1…"
          />
        </section>
      ) : standings.mode === 'replay' && season < 2025 ? (
        <section className="panel">
          <div
            className="panel-body"
            style={{
              padding: '36px 24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Trophy size={26} color="#F59E0B" />
            <div className="display-font" style={{ fontSize: 16, fontWeight: 700 }}>
              {season} Championship Archive Temporarily Rate-Limited
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', maxWidth: 460 }}>
              Jolpica-F1 briefly throttled requests while browsing seasons. Wait a second and retry to load the official {season} World Championship standings.
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setRetryTick((t) => t + 1)}
              style={{ marginTop: 4 }}
            >
              <RefreshCw size={13} />
              Retry {season} Standings
            </button>
          </div>
        </section>
      ) : (
        <div className="panel-loadable">
          {standings.mode === 'replay' && (
            <div
              className="panel"
              style={{
                marginBottom: 12,
                padding: '8px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                background: 'rgba(245, 158, 11, 0.08)',
                borderColor: 'rgba(245, 158, 11, 0.3)',
              }}
            >
              <span style={{ fontSize: 12, color: '#FDE68A' }}>
                Showing offline sample standings (Jolpica-F1 temporarily rate-limited).
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setRetryTick((t) => t + 1)}
              >
                <RefreshCw size={12} />
                Retry {season}
              </button>
            </div>
          )}
          {loading && (
            <PanelLoadingOverlay
              label={`Loading ${season} Season Standings`}
              sublabel="Fetching WDC & WCC championship tables…"
            />
          )}
          {activeTab === 'results' ? (
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Flag size={15} color="#E10600" />
                  Grand Prix Classification ({season})
                </h2>
                {standings.roundResults && standings.roundResults.length > 0 && (
                  <select
                    id="standings-round-select"
                    className="select-input"
                    value={activeRoundResult?.round ?? ''}
                    onChange={(e) => setSelectedResultRound(Number(e.target.value))}
                  >
                    {standings.roundResults.map((r) => (
                      <option key={r.round} value={r.round}>
                        R{String(r.round).padStart(2, '0')} · {r.raceName} ({r.date})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {!activeRoundResult ? (
                <div className="panel-body" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 28 }}>
                  {enrichingResults
                    ? `Loading round-by-round race classifications for ${season}…`
                    : 'No round classification results available for this season.'}
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <div
                    style={{
                      padding: '8px 14px',
                      background: 'var(--bg-inset)',
                      borderBottom: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>
                      <strong style={{ color: 'var(--text-primary)' }}>
                        Round {activeRoundResult.round} — {activeRoundResult.raceName}
                      </strong>{' '}
                      · {activeRoundResult.circuitName}
                    </span>
                    <span className="mono">{activeRoundResult.date}</span>
                  </div>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>POS</th>
                        <th>GRID</th>
                        <th>+/-</th>
                        <th>DRIVER</th>
                        <th>CONSTRUCTOR</th>
                        <th>LAPS</th>
                        <th>TIME / STATUS</th>
                        <th>PTS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRoundResult.results.map((r) => (
                        <tr key={`${season}-r${activeRoundResult.round}-${r.driverId}`}>
                          <td className="mono" style={{ fontWeight: 700 }}>{r.positionText}</td>
                          <td className="mono" style={{ color: 'var(--text-muted)' }}>
                            {r.grid > 0 ? `P${r.grid}` : 'PL'}
                          </td>
                          <td
                            className="mono"
                            style={{
                              fontSize: 11,
                              color:
                                r.positionsGained > 0
                                  ? 'var(--timing-green)'
                                  : r.positionsGained < 0
                                    ? '#FF5B57'
                                    : 'var(--text-muted)',
                            }}
                          >
                            {r.positionsGained > 0
                              ? `▲${r.positionsGained}`
                              : r.positionsGained < 0
                                ? `▼${Math.abs(r.positionsGained)}`
                                : '—'}
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span className="team-stripe" style={{ background: r.teamColor, height: 16 }} />
                              <strong className="display-font">{r.code}</strong>
                              <span style={{ color: 'var(--text-secondary)' }}>{r.driverName}</span>
                              {r.fastestLap && (
                                <span
                                  className="mono"
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 5px',
                                    borderRadius: 3,
                                    background: 'rgba(181, 53, 246, 0.2)',
                                    color: 'var(--timing-purple)',
                                    border: '1px solid rgba(181, 53, 246, 0.45)',
                                    fontWeight: 700,
                                  }}
                                >
                                  FL {r.fastestLapTime ?? ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ color: 'var(--text-secondary)' }}>{r.constructorName}</td>
                          <td className="mono" style={{ color: 'var(--text-muted)' }}>{r.laps}</td>
                          <td className="mono" style={{ fontSize: 11.5 }}>{r.time}</td>
                          <td className="mono" style={{ fontWeight: 700, color: r.points > 0 ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                            {r.points > 0 ? `+${r.points}` : '0'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : activeTab === 'whatif' && whatIfProjection && currentSim ? (
        <div className="split-grid">
          {/* Multi-Race Simulator Controls */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Calculator size={15} color="#E10600" />
                Multi-Race What-If Builder ({simRaces.length} {simRaces.length === 1 ? 'Race' : 'Races'})
              </h2>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => applyPreset('title_flip')}>
                  Title Flip (P2 Wins / P1 P6)
                </button>
                <button type="button" className="btn btn-sm" onClick={() => applyPreset('reverse_top6')}>
                  Reverse Top 6
                </button>
                {simRaces.length < 5 && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={addHypotheticalRace}>
                    <Plus size={12} /> Add Race
                  </button>
                )}
              </div>
            </div>
            <div className="panel-body">
              {/* Race Tabs */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {simRaces.map((r, idx) => (
                  <div key={r.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${idx === activeSimIdx ? 'btn-primary' : ''}`}
                      onClick={() => setActiveSimIdx(idx)}
                    >
                      {r.label} {r.hasSprint ? '(Sprint)' : ''}
                    </button>
                    {simRaces.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        onClick={() => removeSimRace(idx)}
                        title="Remove simulated race"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                {currentSim.top10.map((driverId, idx) => (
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
                      value={driverId}
                      onChange={(e) => setPositionDriver(idx, e.target.value)}
                    >
                      {standings.drivers.map((d) => (
                        <option key={`${standings.season}-${d.driverId}`} value={d.driverId}>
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
                    checked={currentSim.hasSprint}
                    onChange={(e) =>
                      updateCurrentSim((d) => ({
                        ...d,
                        hasSprint: e.target.checked,
                        sprintTop8: d.top10.slice(0, 8),
                      }))
                    }
                  />
                  Include Sprint Weekend (+{SPRINT_POINTS_TABLE[0]}..+{SPRINT_POINTS_TABLE[7]})
                </label>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={awardFastestLap}
                    onChange={(e) => setAwardFastestLap(e.target.checked)}
                  />
                  +1 Fastest Lap (legacy)
                </label>

                {awardFastestLap && (
                  <select
                    className="select-input"
                    value={currentSim.fastestLapDriverId}
                    onChange={(e) =>
                      updateCurrentSim((d) => ({ ...d, fastestLapDriverId: e.target.value }))
                    }
                  >
                    {currentSim.top10.map((id, idx) => {
                      const drv = standings.drivers.find((d) => d.driverId === id);
                      return (
                        <option key={`${id}-${idx}`} value={id}>
                          FL: {drv ? `${drv.code} (${drv.lastName})` : id}
                        </option>
                      );
                    })}
                  </select>
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyPreset('p1_sweep')}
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
                  <tr key={`${standings.season}-proj-c-${c.constructorId}`}>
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
                <div key={`${standings.season}-h2h-${h.constructorId}`} className="metric-box">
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
                        Race {h.raceHeadToHead[0]} · Grid {h.qualiHeadToHead[0]}
                      </div>
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Δ {h.pointsDelta >= 0 ? `+${h.pointsDelta}` : h.pointsDelta} pts
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong className="display-font" style={{ fontSize: 15 }}>{h.driver2Code}</strong>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        Race {h.raceHeadToHead[1]} · Grid {h.qualiHeadToHead[1]}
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
            <div className="panel-header" style={{ flexWrap: 'wrap' }}>
              <h2 className="panel-title">
                {activeTab === 'wdc'
                  ? `World Drivers Championship (${filteredWdcDrivers.length})`
                  : 'World Constructors Championship (WCC)'}
              </h2>
              {activeTab === 'wdc' && (
                <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                  <Search size={12} color="#647084" style={{ position: 'absolute', left: 8, pointerEvents: 'none' }} />
                  <input
                    type="text"
                    className="text-input"
                    style={{ paddingLeft: 25, width: 165, fontSize: 11.5 }}
                    placeholder="Search driver or team…"
                    value={driverSearch}
                    onChange={(e) => setDriverSearch(e.target.value)}
                  />
                </div>
              )}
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
                    {filteredWdcDrivers.map((d) => (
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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CloudRain,
  Download,
  Flag,
  Gauge,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Search,
  Star,
  Thermometer,
  Wind,
} from 'lucide-react';
import {
  formatLapTime,
  formatSectorTime,
  timingTowerToCsv,
  type LiveSessionSnapshot,
  type RaceControlMessage,
  type SessionInfo,
  type StintAnalysisResponse,
  type TimingTowerEntry,
  type TireCompound,
} from '@apextelemetry/core';
import { useApex } from '../context/ApexContext.js';
import { LiveTrackMap } from './LiveTrackMap.js';
import { PanelLoadingOverlay, TableSkeleton } from './LoadingState.js';
import { SessionSelector } from './SessionSelector.js';
import { TyreStrategyGantt } from './TyreStrategyGantt.js';
import { VirtualList } from './VirtualTable.js';

function tireLetter(c: TireCompound): string {
  switch (c) {
    case 'SOFT': return 'S';
    case 'MEDIUM': return 'M';
    case 'HARD': return 'H';
    case 'INTERMEDIATE': return 'I';
    case 'WET': return 'W';
    default: return '?';
  }
}

function flagLabel(status: LiveSessionSnapshot['trackStatus']): string {
  switch (status) {
    case 'GREEN': return 'TRACK CLEAR';
    case 'YELLOW': return 'YELLOW FLAG';
    case 'DOUBLE_YELLOW': return 'DOUBLE YELLOW';
    case 'VSC': return 'VIRTUAL SAFETY CAR';
    case 'SC': return 'SAFETY CAR DEPLOYED';
    case 'RED': return 'RED FLAG — SESSION STOPPED';
    case 'CHEQUERED': return 'CHEQUERED FLAG';
  }
}

const MINI_SECTOR_COLORS: Record<'purple' | 'green' | 'yellow' | 'pit' | 'none', string> = {
  purple: '#B535F6',
  green: '#00D26A',
  yellow: '#FACC15',
  pit: '#38BDF8',
  none: 'rgba(255,255,255,0.12)',
};

const COMPASS_POINTS = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
] as const;

function windDirectionToCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(norm / 22.5) % 16] ?? 'N';
}

function formatUtcTime(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

export function TimingTowerView() {
  const {
    client,
    platform,
    openTelemetryComparison,
    preferences,
    updatePreferences,
    showToast,
    startLoading,
  } = useApex();

  const [sessionYear, setSessionYear] = useState<number>(2026);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [selectedSessionKey, setSelectedSessionKey] = useState<number | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<LiveSessionSnapshot | null>(null);
  const [stintsData, setStintsData] = useState<StintAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedDriver, setSelectedDriver] = useState<number | null>(null);

  // Driver / compound filtering
  const [driverQuery, setDriverQuery] = useState<string>('');
  const [compoundFilter, setCompoundFilter] = useState<TireCompound | 'ALL'>('ALL');

  // Replay simulation / real-GP lap scrubber controls
  const [scrubLap, setScrubLap] = useState<number | undefined>(undefined);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  const [rcFilter, setRcFilter] = useState<'ALL' | 'FLAGS' | 'PENALTIES'>('ALL');
  const prevTrackStatus = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const stop = startLoading(`Loading ${sessionYear} sessions…`);
    client
      .getSessions(sessionYear)
      .then((list) => {
        if (!active) return;
        setSessions(list);
        if (list.length > 0) {
          setSelectedSessionKey(list[0]!.sessionKey);
          setScrubLap(undefined);
        }
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, sessionYear, startLoading]);

  // Fetch snapshot ONLY after selectedSessionKey resolves (eliminates initial double-fetch!)
  useEffect(() => {
    if (selectedSessionKey === undefined) return;
    let active = true;
    setLoading(true);
    const stop = startLoading(
      scrubLap ? `Loading Lap ${scrubLap} timing…` : 'Fetching OpenF1 timing tower…'
    );
    client
      .getLiveSnapshot({ sessionKey: selectedSessionKey, replayLap: scrubLap })
      .then((snap) => {
        if (!active) return;
        setSnapshot(snap);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, selectedSessionKey, scrubLap, startLoading]);

  // Clear stale stints & driver selection whenever switching to a different Grand Prix session
  useEffect(() => {
    setStintsData(null);
    setSelectedDriver(null);
  }, [selectedSessionKey]);

  // Fetch tyre stints AFTER the main timing snapshot finishes for this session
  // so cold session loads don't compete for OpenF1's 3 req/s rate limit and stints hits warm cache.
  const loadedSnapshotKey = snapshot?.session.sessionKey;
  useEffect(() => {
    if (selectedSessionKey === undefined || loadedSnapshotKey !== selectedSessionKey) return;
    let active = true;
    client
      .getStintAnalysis(selectedSessionKey)
      .then((res) => {
        if (active) setStintsData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, selectedSessionKey, loadedSnapshotKey]);

  // Subscribe to SSE live updates when on Web and session is live
  useEffect(() => {
    if (snapshot?.mode !== 'live') return;
    const unsubscribe = client.subscribeLiveStream(selectedSessionKey, (next) => {
      setSnapshot(next);
    });
    return unsubscribe;
  }, [client, selectedSessionKey, snapshot?.mode]);

  const isQualifyingSession =
    snapshot?.session.sessionType === 'Qualifying' ||
    (snapshot?.session.sessionName.toLowerCase().includes('qualifying') ?? false);

  // Spacebar shortcut to play/pause Race replay
  useEffect(() => {
    if (isQualifyingSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      e.preventDefault();
      setIsPlaying((p) => {
        if (!p && (scrubLap === undefined || scrubLap >= (snapshot?.totalLaps ?? 52))) {
          setScrubLap(1);
        }
        return !p;
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isQualifyingSession, scrubLap, snapshot?.totalLaps]);

  // Replay playback ticker (works for both real OpenF1 races and offline replay!)
  useEffect(() => {
    if (!isPlaying || !snapshot || isQualifyingSession) return;
    const intervalMs = Math.max(350, Math.round(1400 / playSpeed));
    const timer = setInterval(() => {
      setScrubLap((prev) => {
        const total = snapshot.totalLaps || 52;
        const cur = prev ?? 1;
        if (cur >= total) {
          setIsPlaying(false);
          return total;
        }
        return cur + 1;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPlaying, playSpeed, snapshot, isQualifyingSession]);

  // Sync Desktop System Tray & fire native alert on Red Flag / Safety Car transitions
  useEffect(() => {
    if (!snapshot) return;
    const leader = snapshot.timingTower[0];
    if (leader && platform.updateTrayStatus) {
      platform
        .updateTrayStatus({
          leader: `P1 ${leader.driverCode} (${leader.teamName})`,
          lapText: `LAP ${snapshot.currentLap}/${snapshot.totalLaps}`,
          trackStatus: snapshot.trackStatus,
        })
        .catch(() => {});
    }

    if (
      prevTrackStatus.current &&
      prevTrackStatus.current !== snapshot.trackStatus &&
      (snapshot.trackStatus === 'RED' || snapshot.trackStatus === 'SC') &&
      preferences.notifyRedFlag
    ) {
      platform
        .notify(
          `ApexTelemetry — ${flagLabel(snapshot.trackStatus)}`,
          `${snapshot.session.sessionName} · Lap ${snapshot.currentLap}/${snapshot.totalLaps}`
        )
        .catch(() => {});
    }
    prevTrackStatus.current = snapshot.trackStatus;
  }, [snapshot, platform, preferences.notifyRedFlag]);

  const filteredTimingTower = useMemo<TimingTowerEntry[]>(() => {
    if (!snapshot) return [];
    const q = driverQuery.trim().toLowerCase();
    return snapshot.timingTower.filter((e) => {
      if (compoundFilter !== 'ALL' && e.tireCompound !== compoundFilter) return false;
      if (!q) return true;
      return (
        e.driverCode.toLowerCase().includes(q) ||
        e.fullName.toLowerCase().includes(q) ||
        e.teamName.toLowerCase().includes(q) ||
        String(e.driverNumber) === q
      );
    });
  }, [snapshot, driverQuery, compoundFilter]);

  const sessionInsights = useMemo(() => {
    if (!snapshot || snapshot.timingTower.length === 0) return null;
    const totalPits = snapshot.timingTower.reduce((acc, e) => acc + e.pitStops, 0);
    const compoundCounts = new Map<TireCompound, number>();
    for (const e of snapshot.timingTower) {
      compoundCounts.set(e.tireCompound, (compoundCounts.get(e.tireCompound) ?? 0) + 1);
    }
    const leader = snapshot.timingTower[0]!;
    const runnerUp = snapshot.timingTower[1];
    return {
      leader,
      runnerUp,
      totalPits,
      softCount: compoundCounts.get('SOFT') ?? 0,
      mediumCount: compoundCounts.get('MEDIUM') ?? 0,
      hardCount: compoundCounts.get('HARD') ?? 0,
      wetCount: (compoundCounts.get('INTERMEDIATE') ?? 0) + (compoundCounts.get('WET') ?? 0),
    };
  }, [snapshot]);

  const filteredRaceControl = useMemo<RaceControlMessage[]>(() => {
    if (!snapshot) return [];
    if (rcFilter === 'ALL') return snapshot.raceControl;
    if (rcFilter === 'FLAGS') {
      return snapshot.raceControl.filter(
        (m) => m.category === 'Flag' || m.category === 'SafetyCar' || Boolean(m.flag)
      );
    }
    return snapshot.raceControl.filter(
      (m) => m.category === 'Penalty' || m.category === 'TrackLimits'
    );
  }, [snapshot, rcFilter]);

  const handleExportTiming = async () => {
    if (!snapshot) return;
    const csv = timingTowerToCsv(snapshot.timingTower);
    await platform.exportFile(
      `apextelemetry-timing-lap${snapshot.currentLap}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    showToast('Exported timing tower snapshot to CSV');
  };

  const handleRowCompare = (entry: TimingTowerEntry) => {
    setSelectedDriver(entry.driverNumber);
    const leaderNum = snapshot?.timingTower[0]?.driverNumber ?? 12;
    const secondNum = snapshot?.timingTower[1]?.driverNumber ?? 1;
    const compareAgainst = entry.driverNumber === leaderNum ? secondNum : leaderNum;
    openTelemetryComparison({
      sessionKey: snapshot?.session.sessionKey ?? selectedSessionKey ?? 0,
      sessionYear: snapshot?.session.year ?? sessionYear,
      driver1: entry.driverNumber,
      driver2: compareAgainst,
      lap1: undefined,
      lap2: undefined,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top Session Selector & Replay Control Panel */}
      <div className="panel">
        {/* Row 1: Grand Prix & Session Picker + Track Status */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '10px 14px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span
              className={`status-chip ${
                snapshot?.mode === 'live'
                  ? 'status-live'
                  : snapshot?.mode === 'replay'
                    ? 'status-replay'
                    : 'status-cached'
              }`}
            >
              <Radio size={11} />
              {snapshot?.mode === 'live'
                ? 'LIVE TELEMETRY'
                : snapshot?.mode === 'replay'
                  ? 'OFFLINE REPLAY'
                  : 'RACE ARCHIVE'}
            </span>

            <SessionSelector
              idPrefix="timing"
              year={sessionYear}
              onYearChange={(y) => {
                setIsPlaying(false);
                setScrubLap(undefined);
                setSessionYear(y);
              }}
              sessions={sessions}
              selectedSessionKey={selectedSessionKey ?? snapshot?.session.sessionKey}
              onSessionChange={(sk) => {
                setIsPlaying(false);
                setScrubLap(undefined);
                setSelectedSessionKey(sk);
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {snapshot && (
              <span className={`flag-banner flag-${snapshot.trackStatus}`}>
                <Flag size={13} />
                {flagLabel(snapshot.trackStatus)}
              </span>
            )}
            <button
              id="export-timing-csv"
              type="button"
              className="btn btn-sm"
              onClick={handleExportTiming}
            >
              <Download size={13} />
              CSV
            </button>
          </div>
        </div>

        {/* Row 2: Dedicated Lap-by-Lap Replay Playback Bar (Race/Sprint) or Qualifying Info Strip */}
        {isQualifyingSession ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 14px',
              background: 'rgba(255, 255, 255, 0.015)',
              fontSize: 11.5,
              color: 'var(--text-secondary)',
            }}
          >
            <span>
              <strong className="display-font" style={{ color: 'var(--text-primary)', marginRight: 8 }}>
                QUALIFYING CLASSIFICATION
              </strong>
              Sorted by fastest session lap · Gaps computed directly against Pole Position
            </span>
            {snapshot?.fastestLapDriverCode && (
              <span className="mono" style={{ color: 'var(--timing-purple)', fontWeight: 700 }}>
                POLE: {snapshot.fastestLapDriverCode} · {formatLapTime(snapshot.fastestLapSeconds)}
              </span>
            )}
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 10,
              padding: '8px 14px',
              background: 'rgba(255, 255, 255, 0.015)',
            }}
          >
            <span
              className="display-font"
              style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em' }}
            >
              LAP REPLAY
            </span>

            <button
              id="replay-play-btn"
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                setIsPlaying((p) => {
                  if (!p && (scrubLap === undefined || scrubLap >= (snapshot?.totalLaps ?? 52))) {
                    setScrubLap(1);
                  }
                  return !p;
                });
              }}
              title={isPlaying ? 'Pause Replay (Space)' : 'Play Lap-by-Lap Replay (Space)'}
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => {
                setIsPlaying(false);
                setScrubLap(1);
              }}
              title="Jump to Lap 1"
            >
              <RotateCcw size={13} />
            </button>

            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>L1</span>
            <input
              id="replay-lap-slider"
              type="range"
              className="range-slider"
              min={1}
              max={snapshot?.totalLaps ?? 52}
              value={scrubLap ?? snapshot?.currentLap ?? 1}
              onChange={(e) => {
                setIsPlaying(false);
                setScrubLap(Number(e.target.value));
              }}
            />
            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              L{snapshot?.totalLaps ?? 52}
            </span>

            <span
              className="mono"
              style={{
                fontSize: 12,
                fontWeight: 700,
                minWidth: 82,
                textAlign: 'center',
                padding: '3px 8px',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 4,
              }}
            >
              LAP {snapshot?.currentLap ?? scrubLap ?? 1}/{snapshot?.totalLaps ?? 52}
            </span>

            <select
              aria-label="Replay speed"
              className="select-input mono"
              value={playSpeed}
              onChange={(e) => setPlaySpeed(Number(e.target.value))}
            >
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={5}>5×</option>
              <option value={10}>10×</option>
            </select>

            {scrubLap !== undefined && snapshot && scrubLap < snapshot.totalLaps && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setIsPlaying(false);
                  setScrubLap(undefined);
                }}
              >
                Final Result
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quick Session Insights Ribbon */}
      {sessionInsights && (
        <div className="kpi-strip">
          <div className="metric-box">
            <div className="metric-label">{isQualifyingSession ? 'Pole Position' : 'Race Leader'}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 3 }}>
              <span className="team-stripe" style={{ background: sessionInsights.leader.teamColor, height: 18 }} />
              <strong className="display-font" style={{ fontSize: 16 }}>
                {sessionInsights.leader.driverCode}
              </strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {sessionInsights.runnerUp ? `P2 ${sessionInsights.runnerUp.driverCode} (${sessionInsights.runnerUp.gapToLeader})` : ''}
              </span>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Session Fastest Lap</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: 'var(--timing-purple)', marginTop: 2 }}>
              {snapshot?.fastestLapDriverCode ?? '—'} · {formatLapTime(snapshot?.fastestLapSeconds)}
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Current Compound Split</div>
            <div className="mono" style={{ fontSize: 12.5, marginTop: 4, display: 'flex', gap: 10 }}>
              <span style={{ color: 'var(--tire-soft)' }}>S:{sessionInsights.softCount}</span>
              <span style={{ color: 'var(--tire-medium)' }}>M:{sessionInsights.mediumCount}</span>
              <span style={{ color: 'var(--tire-hard)' }}>H:{sessionInsights.hardCount}</span>
              {sessionInsights.wetCount > 0 && (
                <span style={{ color: 'var(--tire-inter)' }}>W:{sessionInsights.wetCount}</span>
              )}
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-label">Total Pit Stops</div>
            <div className="metric-value" style={{ fontSize: 16 }}>
              {sessionInsights.totalPits} <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>stops across {snapshot?.timingTower.length} cars</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Pit-Wall Command Grid */}
      <div className="command-grid">
        {/* Left: Virtualized Live Timing Tower */}
        <section className="panel">
          <div className="panel-header" style={{ flexWrap: 'wrap' }}>
            <h2 className="panel-title">
              <Activity size={15} color="#E10600" />
              Live Timing Tower
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500 }}>
                ({filteredTimingTower.length}/{snapshot?.timingTower.length ?? 0})
              </span>
            </h2>

            {/* Driver Search & Compound Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <Search size={12} color="#647084" style={{ position: 'absolute', left: 8, pointerEvents: 'none' }} />
                <input
                  type="text"
                  className="text-input"
                  style={{ paddingLeft: 25, width: 148, fontSize: 11.5 }}
                  placeholder="Filter driver / team…"
                  value={driverQuery}
                  onChange={(e) => setDriverQuery(e.target.value)}
                />
              </div>

              {(['ALL', 'SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn btn-sm ${compoundFilter === c ? 'btn-primary' : ''}`}
                  onClick={() => setCompoundFilter(c)}
                  style={{ padding: '3px 7px', fontSize: 10.5 }}
                >
                  {c === 'ALL' ? 'All' : c === 'INTERMEDIATE' ? 'Int' : c[0]}
                </button>
              ))}
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 920 }}>
              <div className="tower-header-row">
                <div>POS</div>
                <div>DRIVER</div>
                <div>GAP</div>
                <div>INT</div>
                <div>LAST LAP</div>
                <div>BEST LAP</div>
                <div>S1</div>
                <div>S2</div>
                <div>S3</div>
                <div>TIRE</div>
                <div>PITS</div>
                <div>STATUS</div>
              </div>

              {loading && !snapshot ? (
                <TableSkeleton
                  rows={16}
                  label="Fetching Live Timing Tower"
                  sublabel="Pulling OpenF1 positions, intervals, sectors & stints…"
                />
              ) : (
                <div className="panel-loadable">
                  {loading && !isPlaying && (
                    <PanelLoadingOverlay
                      label={scrubLap ? `Seeking to Lap ${scrubLap}…` : 'Switching Grand Prix Session…'}
                      sublabel="Syncing positions, intervals, tyres & race control"
                    />
                  )}
                  <VirtualList
                    items={filteredTimingTower}
                    rowHeight={44}
                    height={Math.min(792, Math.max(260, Math.max(filteredTimingTower.length, 6) * 44))}
                    getKey={(item) => item.driverNumber}
                    renderRow={(entry) => {
                      const isFavorite = entry.driverCode === preferences.favoriteDriverCode;
                      return (
                    <div
                      className={`tower-row ${selectedDriver === entry.driverNumber ? 'selected' : ''}`}
                      style={{
                        height: 44,
                        background: isFavorite ? 'rgba(250, 204, 21, 0.06)' : undefined,
                      }}
                      onClick={() => handleRowCompare(entry)}
                    >
                      <div className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                        {entry.position}
                      </div>

                      <div className="driver-cell">
                        <span
                          className="team-stripe"
                          style={{ backgroundColor: entry.teamColor }}
                        />
                        {entry.headshotUrl && (
                          <img
                            src={entry.headshotUrl}
                            alt={entry.driverCode}
                            loading="lazy"
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: '50%',
                              objectFit: 'cover',
                              background: 'var(--bg-inset)',
                              border: `1px solid ${entry.teamColor}66`,
                              flexShrink: 0,
                            }}
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span className="driver-code">{entry.driverCode}</span>
                            <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                              #{entry.driverNumber}
                            </span>
                            <button
                              type="button"
                              aria-label={`Favorite ${entry.driverCode}`}
                              title={isFavorite ? 'Favorite driver' : 'Set as favorite driver'}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                updatePreferences({ favoriteDriverCode: entry.driverCode });
                                showToast(`Pinned ${entry.driverCode} as favorite driver`);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                color: isFavorite ? '#FACC15' : 'rgba(255,255,255,0.18)',
                              }}
                            >
                              <Star size={11} fill={isFavorite ? '#FACC15' : 'none'} />
                            </button>
                          </div>
                          <div className="driver-sub">{entry.teamName}</div>
                        </div>
                      </div>

                      <div
                        className="mono"
                        style={{
                          fontSize: 12,
                          fontWeight: entry.position === 1 ? 700 : 500,
                          color: entry.position === 1 ? 'var(--accent-amber)' : 'var(--text-primary)',
                        }}
                      >
                        {entry.gapToLeader}
                      </div>

                      <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {entry.intervalToAhead}
                      </div>

                      <div className={`mono sector-${entry.lastLapStatus}`} style={{ fontSize: 12 }}>
                        {formatLapTime(entry.lastLapSeconds)}
                      </div>

                      <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {formatLapTime(entry.bestLapSeconds)}
                      </div>

                      {entry.sectors.map((sec, sIdx) => {
                        const segSlice = entry.miniSectors
                          ? entry.miniSectors.slice(
                              Math.floor((sIdx / 3) * entry.miniSectors.length),
                              Math.floor(((sIdx + 1) / 3) * entry.miniSectors.length)
                            )
                          : null;
                        return (
                          <div key={sIdx} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <div className={`mono sector-${sec.status}`} style={{ fontSize: 11.5 }}>
                              {formatSectorTime(sec.timeSeconds)}
                            </div>
                            <div style={{ display: 'flex', gap: 1.5, height: 3 }}>
                              {segSlice && segSlice.length > 0 ? (
                                segSlice.slice(0, 7).map((st, mIdx) => (
                                  <span
                                    key={mIdx}
                                    style={{
                                      flex: 1,
                                      borderRadius: 1,
                                      background: MINI_SECTOR_COLORS[st],
                                    }}
                                  />
                                ))
                              ) : (
                                <span
                                  style={{
                                    flex: 1,
                                    borderRadius: 1,
                                    background:
                                      sec.status === 'purple'
                                        ? '#B535F6'
                                        : sec.status === 'green'
                                          ? '#00D26A'
                                          : sec.status === 'yellow'
                                            ? '#FACC15'
                                            : 'rgba(255,255,255,0.08)',
                                    opacity: 0.75,
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}

                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span className={`tire-badge tire-${entry.tireCompound}`}>
                          {tireLetter(entry.tireCompound)}
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          {entry.tireAgeLaps}L
                        </span>
                      </div>

                      <div className="mono" style={{ fontSize: 12, textAlign: 'center' }}>
                        {entry.pitStops}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {entry.inPit ? (
                          <span className="pit-pill">PIT</span>
                        ) : entry.drsActive ? (
                          <span className="drs-pill">DRS</span>
                        ) : (
                          <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            {entry.speedTrapKph ? `${entry.speedTrapKph}` : '—'}
                          </span>
                        )}
                      </div>
                    </div>
                      );
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Pit-Wall Sidebar: Live Track Map + Weather + Race Control */}
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {snapshot && (
            <LiveTrackMap
              snapshot={snapshot}
              selectedDriver={selectedDriver}
              isPlaying={isPlaying}
              onSelectDriver={handleRowCompare}
            />
          )}
          {/* Track Weather Telemetry */}
          <section className="panel">
            {(() => {
              const w = snapshot?.weather;
              const weatherAvailable = Boolean(w && w.available !== false);
              const windDeg = w?.windDirectionDeg ?? 0;
              const windKph = w ? w.windSpeedMs * 3.6 : 0;
              const cardinal = windDirectionToCardinal(windDeg);
              const statusText = !w
                ? '—'
                : !weatherAvailable
                  ? 'UNAVAILABLE'
                  : w.rainfall
                    ? 'WET · RAIN'
                    : w.hadRainInSession
                      ? 'DRY · RAIN EARLIER'
                      : 'DRY';
              const statusColor = !weatherAvailable
                ? 'var(--text-muted)'
                : w?.rainfall
                  ? '#38BDF8'
                  : w?.hadRainInSession
                    ? '#F59E0B'
                    : 'var(--timing-green)';
              const readingContext = snapshot
                ? scrubLap !== undefined
                  ? `Lap ${snapshot.currentLap}`
                  : snapshot.mode === 'live'
                    ? 'Live'
                    : 'Chequered'
                : '';
              const readingUtc = formatUtcTime(w?.timestamp);

              return (
                <>
                  <div className="panel-header">
                    <h2 className="panel-title">
                      <Thermometer size={15} color="#38BDF8" />
                      Track Weather
                    </h2>
                    <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: statusColor }}>
                      {statusText}
                    </span>
                  </div>
                  <div className="panel-body">
                    {snapshot && !weatherAvailable ? (
                      <div
                        className="metric-box"
                        style={{
                          padding: '14px 12px',
                          textAlign: 'center',
                          color: 'var(--text-muted)',
                          fontSize: 12,
                        }}
                      >
                        Trackside weather sensor data is currently unavailable from OpenF1 for this session.
                      </div>
                    ) : (
                      <>
                        <div className="weather-grid">
                          <div className="metric-box">
                            <div className="metric-label">Track Temp</div>
                            <div className="metric-value">
                              {w ? `${w.trackTemperatureC.toFixed(1)}°C` : '—'}
                            </div>
                            {w?.trackTempRangeC &&
                              w.trackTempRangeC[1] - w.trackTempRangeC[0] >= 0.2 && (
                                <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                  {w.trackTempRangeC[0].toFixed(1)}–{w.trackTempRangeC[1].toFixed(1)}°C
                                </div>
                              )}
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Air Temp</div>
                            <div className="metric-value">
                              {w ? `${w.airTemperatureC.toFixed(1)}°C` : '—'}
                            </div>
                            {w?.airTempRangeC &&
                              w.airTempRangeC[1] - w.airTempRangeC[0] >= 0.2 && (
                                <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                  {w.airTempRangeC[0].toFixed(1)}–{w.airTempRangeC[1].toFixed(1)}°C
                                </div>
                              )}
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Humidity</div>
                            <div className="metric-value">
                              {w ? `${w.humidityPct.toFixed(1)}%` : '—'}
                            </div>
                          </div>
                          <div className="metric-box">
                            <div className="metric-label">Pressure</div>
                            <div className="metric-value" style={{ fontSize: 14 }}>
                              {w ? `${w.pressureHpa.toFixed(1)} hPa` : '—'}
                            </div>
                          </div>
                        </div>

                        <div
                          className="metric-box"
                          style={{
                            marginTop: 8,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div>
                            <div className="metric-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <Wind size={11} /> Wind Vector
                            </div>
                            <div className="metric-value" style={{ fontSize: 14.5 }}>
                              {w ? `${w.windSpeedMs.toFixed(1)} m/s` : '—'}
                              {w && (
                                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500 }}>
                                  {' '}({windKph.toFixed(1)} km/h)
                                </span>
                              )}
                            </div>
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                              {w ? `From ${cardinal} (${windDeg}°)` : '—'}
                            </div>
                          </div>
                          <svg
                            width="48"
                            height="48"
                            viewBox="0 0 48 48"
                            aria-label={`Wind blowing from ${cardinal} (${windDeg}°)`}
                          >
                            <circle cx="24" cy="24" r="20" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
                            <text x="24" y="10" textAnchor="middle" fill="#94A3B8" fontSize="6.5" fontFamily="monospace" fontWeight="700">N</text>
                            <text x="39" y="26.5" textAnchor="middle" fill="#647084" fontSize="6" fontFamily="monospace">E</text>
                            <text x="24" y="42.5" textAnchor="middle" fill="#647084" fontSize="6" fontFamily="monospace">S</text>
                            <text x="9" y="26.5" textAnchor="middle" fill="#647084" fontSize="6" fontFamily="monospace">W</text>
                            {/* Meteorological wind direction: dot at origin bearing (FROM), arrow pointing downwind (TO) */}
                            <g transform={`rotate(${windDeg} 24 24)`}>
                              <circle cx="24" cy="12" r="2.2" fill="#38BDF8" />
                              <line x1="24" y1="14" x2="24" y2="33" stroke="#38BDF8" strokeWidth="1.9" strokeLinecap="round" />
                              <polygon points="24,37 20.5,30.5 27.5,30.5" fill="#38BDF8" />
                            </g>
                          </svg>
                        </div>
                      </>
                    )}

                    <div
                      style={{
                        marginTop: 8,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                        fontSize: 11,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <CloudRain size={12} /> Rain Sensor:{' '}
                        {!weatherAvailable
                          ? '—'
                          : w?.rainfall
                            ? 'Rain Detected'
                            : w?.hadRainInSession
                              ? 'Dry (Wet Earlier)'
                              : 'Dry'}
                      </span>
                      {readingUtc && weatherAvailable && (
                        <span className="mono" style={{ fontSize: 10.5 }}>
                          {readingContext} · {readingUtc}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        marginTop: 6,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(255,255,255,0.06)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 10.5,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Gauge size={12} /> Sector Legend
                      </span>
                      <span className="mono">
                        <span className="sector-purple">OB</span> Best ·{' '}
                        <span className="sector-green">PB</span> Personal ·{' '}
                        <span className="sector-yellow">SL</span> Slower
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}
          </section>

          {/* Live Race Control Feed */}
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Flag size={15} color="#F59E0B" />
                Race Control
              </h2>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['ALL', 'FLAGS', 'PENALTIES'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`btn btn-sm ${rcFilter === tab ? 'btn-primary' : ''}`}
                    onClick={() => setRcFilter(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="rc-list">
              {filteredRaceControl.length === 0 ? (
                <div style={{ padding: 18, color: 'var(--text-muted)', textAlign: 'center' }}>
                  No race control bulletins matching filter.
                </div>
              ) : (
                filteredRaceControl.map((msg) => (
                  <div key={msg.id} className="rc-item">
                    <div className="rc-meta">
                      <span>
                        {msg.lapNumber ? `LAP ${msg.lapNumber}` : 'SESSION'} · {msg.category.toUpperCase()}
                      </span>
                      <span>
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="rc-message">{msg.message}</div>
                  </div>
                ))
              )}
            </div>
          </section>
        </aside>
      </div>

      {/* Full-Width Tyre Strategy Gantt Timeline */}
      {snapshot && (
        <TyreStrategyGantt
          stintsData={stintsData}
          timingTower={snapshot.timingTower}
          totalLaps={snapshot.totalLaps}
          currentLap={snapshot.currentLap}
          onSelectDriver={(driverNumber) => {
            const found = snapshot.timingTower.find((e) => e.driverNumber === driverNumber);
            if (found) handleRowCompare(found);
          }}
        />
      )}
    </div>
  );
}

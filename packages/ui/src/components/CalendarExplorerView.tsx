import React, { useEffect, useMemo, useState } from 'react';
import { Bell, BellRing, Calendar, Clock, Compass, MapPin, RefreshCw, Trophy } from 'lucide-react';
import {
  countryCodeToFlag,
  getCircuitMetadata,
  type CalendarResponse,
  type CircuitMetadata,
  type RaceWeekend,
} from '@apextelemetry/core';
import { useApex } from '../context/ApexContext.js';
import { PanelLoadingOverlay, TableSkeleton } from './LoadingState.js';
import { SeasonPicker } from './SeasonPicker.js';

function formatSessionTime(iso: string, mode: 'local' | 'utc' | 'track'): string {
  const date = new Date(iso);
  if (mode === 'utc') {
    return `${date.toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short', day: 'numeric' })} · ${date.toLocaleTimeString('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} UTC`;
  }
  return `${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

export function CalendarExplorerView() {
  const {
    client,
    platform,
    preferences,
    updatePreferences,
    showToast,
    startLoading,
    selectedSeason: season,
    setSelectedSeason: setSeason,
    setActiveView,
  } = useApex();
  const [calendar, setCalendar] = useState<CalendarResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [retryTick, setRetryTick] = useState<number>(0);
  const [selectedRace, setSelectedRace] = useState<RaceWeekend | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const stop = startLoading(`Loading ${season} calendar…`);
    client
      .getCalendar(season)
      .then((data) => {
        if (!active) return;
        setCalendar(data);
        setLoading(false);
        const nextRound = data.nextSession?.round;
        const picked =
          data.races.find((r) => r.round === nextRound) ??
          data.races[data.races.length - 1] ??
          null;
        setSelectedRace(picked);
      })
      .catch(() => {
        if (active) setLoading(false);
      })
      .finally(() => stop());
    return () => {
      active = false;
      stop();
    };
  }, [client, season, startLoading, retryTick]);

  const circuitMeta: CircuitMetadata | null = useMemo(() => {
    if (!selectedRace) return null;
    return getCircuitMetadata(selectedRace.circuitId, {
      name: selectedRace.circuitName,
      locality: selectedRace.locality,
      country: selectedRace.country,
      countryCode: selectedRace.countryCode,
    });
  }, [selectedRace]);

  const countdown = useMemo(() => {
    if (!calendar?.nextSession) return null;
    const diff = Math.max(0, Date.parse(calendar.nextSession.startIso) - nowMs);
    const days = Math.floor(diff / 86_400_000);
    const hours = Math.floor((diff % 86_400_000) / 3_600_000);
    const mins = Math.floor((diff % 3_600_000) / 60_000);
    const secs = Math.floor((diff % 60_000) / 1000);
    return { days, hours, mins, secs };
  }, [calendar, nowMs]);

  const toggleReminder = async (race: RaceWeekend, sessionType: string, startIso: string) => {
    const key = `${race.season}-${race.round}-${sessionType}`;
    const enabled = preferences.enabledReminders.includes(key);
    const nextList = enabled
      ? preferences.enabledReminders.filter((k) => k !== key)
      : [...preferences.enabledReminders, key];
    updatePreferences({ enabledReminders: nextList });

    if (!enabled) {
      if (platform.scheduleReminder) {
        await platform.scheduleReminder({
          id: key,
          title: `${race.raceName} — ${sessionType}`,
          startIso,
          minutesBefore: preferences.notifyBeforeSessionMinutes,
        });
      }
      await platform.notify(
        'Session Reminder Armed',
        `Alert set ${preferences.notifyBeforeSessionMinutes} min before ${race.raceName} (${sessionType})`
      );
      showToast(
        `Reminder set ${preferences.notifyBeforeSessionMinutes} min before ${race.raceName} ${sessionType}`
      );
    } else {
      showToast(`Removed reminder for ${race.raceName} ${sessionType}`);
    }
  };

  const isHistoricalRateLimited = Boolean(calendar && calendar.mode === 'replay' && season < 2025);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Live Countdown Hero (Current Season) or Historical Season Archive Banner */}
      {!isHistoricalRateLimited && calendar?.nextSession && countdown ? (
        <div className="countdown-hero">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span className="status-chip status-live">NEXT SESSION · ROUND {calendar.nextSession.round}</span>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {calendar.nextSession.sessionType.toUpperCase()}
              </span>
            </div>
            <h2 className="display-font" style={{ margin: 0, fontSize: 21, fontWeight: 700 }}>
              {calendar.nextSession.raceName}
            </h2>
            <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
              <Clock size={12} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {formatSessionTime(calendar.nextSession.startIso, preferences.timezoneMode)}
            </div>
          </div>

          <div className="countdown-digits">
            {(
              [
                [countdown.days, 'DAYS'],
                [countdown.hours, 'HRS'],
                [countdown.mins, 'MIN'],
                [countdown.secs, 'SEC'],
              ] as const
            ).map(([val, lbl]) => (
              <div key={lbl} className="countdown-unit">
                <div className="countdown-num">{String(val).padStart(2, '0')}</div>
                <div className="countdown-lbl">{lbl}</div>
              </div>
            ))}
          </div>
        </div>
      ) : !isHistoricalRateLimited && calendar ? (
        <div className="countdown-hero">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span className="status-chip status-cached">HISTORICAL ARCHIVE · {season}</span>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {calendar.races.length} GRANDS PRIX COMPLETED
              </span>
            </div>
            <h2 className="display-font" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
              {season} Formula 1 World Championship Calendar
            </h2>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
              {calendar.races[0]?.date ?? ''} → {calendar.races[calendar.races.length - 1]?.date ?? ''} · Click any round to inspect circuit profile & winner
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setActiveView('standings')}
          >
            <Trophy size={14} />
            View {season} Standings →
          </button>
        </div>
      ) : null}

      {/* Controls */}
      <div className="telemetry-toolbar">
        <div className="telemetry-controls-group">
          <Calendar size={15} color="#E10600" />
          <span className="display-font" style={{ fontWeight: 700, fontSize: 13 }}>
            SEASON CALENDAR & CIRCUIT EXPLORER
          </span>
          <SeasonPicker
            id="calendar-season-select"
            season={season}
            onChange={setSeason}
            suffix="Calendar"
          />
        </div>

        <div className="telemetry-controls-group">
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>TIMEZONE</span>
          {(['local', 'utc'] as const).map((tz) => (
            <button
              key={tz}
              type="button"
              className={`btn btn-sm ${preferences.timezoneMode === tz ? 'btn-primary' : ''}`}
              onClick={() => updatePreferences({ timezoneMode: tz })}
            >
              {tz === 'local'
                ? `Local (${Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop()})`
                : 'UTC'}
            </button>
          ))}
        </div>
      </div>

      {isHistoricalRateLimited ? (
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
            <Calendar size={26} color="#F59E0B" />
            <div className="display-font" style={{ fontSize: 16, fontWeight: 700 }}>
              {season} Race Calendar Temporarily Rate-Limited
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', maxWidth: 460 }}>
              Jolpica-F1 briefly throttled requests while browsing seasons. Wait a second and retry to load the official {season} Grand Prix schedule.
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setRetryTick((t) => t + 1)}
              style={{ marginTop: 4 }}
            >
              <RefreshCw size={13} />
              Retry {season} Calendar
            </button>
          </div>
        </section>
      ) : (
      <div className="split-grid">
        {/* Left: Full Season Calendar */}
        <section className="panel panel-loadable">
          <div className="panel-header">
            <h2 className="panel-title">Grand Prix Schedule ({calendar?.races.length ?? 0} Rounds)</h2>
          </div>
          {loading && !calendar ? (
            <TableSkeleton
              rows={12}
              label={`Loading ${season} Race Calendar`}
              sublabel="Fetching session timetables & Grand Prix winners from Jolpica-F1…"
            />
          ) : (
            <div className="panel-loadable" style={{ maxHeight: 620, overflowY: 'auto' }}>
              {loading && (
                <PanelLoadingOverlay
                  label={`Loading ${season} Calendar…`}
                  sublabel="Fetching schedule & winners"
                />
              )}
              <table className="data-table">
              <thead>
                <tr>
                  <th>RND</th>
                  <th>GRAND PRIX</th>
                  <th>DATE</th>
                  <th>FORMAT</th>
                  <th>RESULT / STATUS</th>
                </tr>
              </thead>
              <tbody>
                {(calendar?.races ?? []).map((race) => {
                  const isSelected = selectedRace?.round === race.round;
                  return (
                    <tr
                      key={`${season}-r${race.round}`}
                      onClick={() => setSelectedRace(race)}
                      style={{
                        cursor: 'pointer',
                        background: isSelected ? 'rgba(56, 189, 248, 0.11)' : undefined,
                      }}
                    >
                      <td className="mono" style={{ fontWeight: 700, color: 'var(--text-muted)' }}>
                        R{String(race.round).padStart(2, '0')}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          <span style={{ marginRight: 6 }}>{countryCodeToFlag(race.countryCode)}</span>
                          {race.raceName}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {race.locality}, {race.country}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>{race.date}</td>
                      <td>
                        {race.hasSprint ? (
                          <span className="status-chip status-replay" style={{ fontSize: 9.5 }}>SPRINT</span>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Standard</span>
                        )}
                      </td>
                      <td>
                        {race.winner ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span className="team-stripe" style={{ background: race.winner.teamColor, height: 14 }} />
                            <strong className="mono">{race.winner.driverCode}</strong>
                          </span>
                        ) : (
                          <span className="status-chip status-live" style={{ fontSize: 9.5 }}>UPCOMING</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </section>

        {/* Right: Circuit Layout, Technical Profile & Session Times */}
        {selectedRace && circuitMeta && (
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Compass size={15} color="#38BDF8" />
                {circuitMeta.name}
              </h2>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {selectedRace.locality}, {selectedRace.countryCode}
              </span>
            </div>

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Procedural SVG Circuit Layout */}
              <div
                style={{
                  background: 'var(--bg-inset)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: 12,
                }}
              >
                <svg viewBox="0 0 320 200" style={{ width: '100%', height: 195, display: 'block' }}>
                  {/* Track casing */}
                  <path
                    d={circuitMeta.svgPath}
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Racing line */}
                  <path
                    d={circuitMeta.svgPath}
                    fill="none"
                    stroke="#E10600"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Start/Finish Line */}
                  <circle
                    cx={circuitMeta.startFinishPoint[0]}
                    cy={circuitMeta.startFinishPoint[1]}
                    r="5.5"
                    fill="#FFFFFF"
                    stroke="#090B0F"
                    strokeWidth="2"
                  />
                  <text
                    x={circuitMeta.startFinishPoint[0]}
                    y={circuitMeta.startFinishPoint[1] + 17}
                    textAnchor="middle"
                    fill="#F2F5F9"
                    fontSize="8.5"
                    fontFamily="monospace"
                    fontWeight="700"
                  >
                    START/FIN
                  </text>

                  {/* Sector Markers */}
                  {circuitMeta.sectorMarkers.map((s) => (
                    <g key={s.label}>
                      <circle cx={s.x} cy={s.y} r="9" fill="#161C27" stroke="rgba(255,255,255,0.35)" strokeWidth="1.2" />
                      <text
                        x={s.x}
                        y={s.y + 3}
                        textAnchor="middle"
                        fill="#38BDF8"
                        fontSize="8"
                        fontFamily="monospace"
                        fontWeight="700"
                      >
                        {s.label}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>

              {/* Track Technical Metrics */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <div className="metric-box">
                  <div className="metric-label">Length</div>
                  <div className="metric-value" style={{ fontSize: 15 }}>{circuitMeta.lengthKm} km</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Race Laps</div>
                  <div className="metric-value" style={{ fontSize: 15 }}>{circuitMeta.laps}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Corners / DRS</div>
                  <div className="metric-value" style={{ fontSize: 15 }}>
                    {circuitMeta.corners} / {circuitMeta.drsZones}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Downforce</div>
                  <div className="metric-value" style={{ fontSize: 13 }}>{circuitMeta.downforceLevel}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Tire Stress</div>
                  <div style={{ marginTop: 6 }}>
                    <SeverityBars value={circuitMeta.tireStress} />
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Braking Load</div>
                  <div style={{ marginTop: 6 }}>
                    <SeverityBars value={circuitMeta.brakingSeverity} />
                  </div>
                </div>
              </div>

              {/* Key Named Corners */}
              {circuitMeta.keyCorners && circuitMeta.keyCorners.length > 0 && (
                <div>
                  <div className="metric-label" style={{ marginBottom: 6 }}>
                    SIGNATURE CORNERS
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {circuitMeta.keyCorners.map((c) => (
                      <span
                        key={`${c.number}-${c.name}`}
                        className="mono"
                        style={{
                          fontSize: 10.5,
                          padding: '3px 8px',
                          borderRadius: 4,
                          background: 'var(--bg-inset)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <strong style={{ color: 'var(--text-primary)' }}>T{c.number}</strong> · {c.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Weekend Session Timetable + Reminders */}
              <div>
                <div className="metric-label" style={{ marginBottom: 6 }}>
                  WEEKEND SESSIONS ({preferences.timezoneMode.toUpperCase()})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {selectedRace.sessions.map((s) => {
                    const key = `${selectedRace.season}-${selectedRace.round}-${s.type}`;
                    const armed = preferences.enabledReminders.includes(key);
                    return (
                      <div
                        key={s.type}
                        className="metric-box"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '7px 10px',
                        }}
                      >
                        <div>
                          <strong className="display-font" style={{ fontSize: 12.5 }}>{s.type}</strong>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {formatSessionTime(s.startIso, preferences.timezoneMode)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`btn btn-sm ${armed ? 'btn-primary' : ''}`}
                          onClick={() => toggleReminder(selectedRace, s.type, s.startIso)}
                          title="Toggle 15-minute pre-session reminder"
                        >
                          {armed ? <BellRing size={12} /> : <Bell size={12} />}
                          {armed ? 'Armed' : 'Remind'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Lap Record & Recent Winners */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="metric-box">
                  <div className="metric-label">Official Lap Record</div>
                  <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: 'var(--timing-purple)', marginTop: 3 }}>
                    {circuitMeta.lapRecord.time}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {circuitMeta.lapRecord.driver} ({circuitMeta.lapRecord.year})
                  </div>
                </div>

                <div className="metric-box">
                  <div className="metric-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Trophy size={11} /> Recent Winners
                  </div>
                  <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {circuitMeta.recentWinners.slice(0, 3).map((w) => (
                      <div key={w.year} style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between' }}>
                        <span className="mono" style={{ color: 'var(--text-muted)' }}>{w.year}</span>
                        <span>{w.driver}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>
      )}
    </div>
  );
}

function SeverityBars({ value }: { value: number }) {
  return (
    <div className="severity-bars" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`severity-bar ${i <= value ? 'filled' : ''}`} />
      ))}
    </div>
  );
}

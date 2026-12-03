import React, { useMemo } from 'react';
import { countryCodeToFlag, OPENF1_SEASONS, type SessionInfo } from '@apextelemetry/core';

interface MeetingGroup {
  meetingKey: number;
  roundIndex: number;
  label: string;
  dateStart: string;
  sessions: SessionInfo[];
}

function formatGrandPrixLabel(s: SessionInfo): string {
  const flag = countryCodeToFlag(s.countryCode);
  const country = s.countryName;
  const circuit = s.circuitShortName;
  // Avoid redundant "Monaco (Monaco)" or "Mexico (Mexico City)"
  const cLow = country.toLowerCase();
  const sLow = circuit.toLowerCase();
  if (sLow.includes(cLow) || cLow.includes(sLow)) {
    return `${flag} ${circuit}`;
  }
  return `${flag} ${country} — ${circuit}`;
}

function shortSessionLabel(name: string): string {
  const low = name.toLowerCase();
  if (low === 'race' || low.startsWith('race ')) return 'Race';
  if (low === 'qualifying' || low.startsWith('qualifying ')) return 'Quali';
  if (low === 'sprint') return 'Sprint';
  if (low.includes('sprint') && (low.includes('qual') || low.includes('shoot'))) return 'Sprint Q';
  return name;
}

const SESSION_ORDER = ['Race', 'Quali', 'Sprint', 'Sprint Q'];

/**
 * Clean 3-part motorsport session picker:
 *   [ Year (2023–2026) ]  [ Grand Prix Weekend ]  [ Race | Quali | Sprint ]
 */
export function SessionSelector({
  year,
  onYearChange,
  sessions,
  selectedSessionKey,
  onSessionChange,
  idPrefix = 'session',
}: {
  year: number;
  onYearChange: (year: number) => void;
  sessions: SessionInfo[];
  selectedSessionKey: number | undefined;
  onSessionChange: (sessionKey: number) => void;
  idPrefix?: string;
}) {
  const meetings = useMemo<MeetingGroup[]>(() => {
    const byMeeting = new Map<number, SessionInfo[]>();
    for (const s of sessions) {
      const arr = byMeeting.get(s.meetingKey) ?? [];
      arr.push(s);
      byMeeting.set(s.meetingKey, arr);
    }

    // Order chronologically first to assign accurate round indices (R01..R24), then reverse for newest-first
    const chronological = [...byMeeting.entries()]
      .map(([meetingKey, list]) => {
        const sortedSessions = [...list].sort((a, b) => {
          const ia = SESSION_ORDER.indexOf(shortSessionLabel(a.sessionName));
          const ib = SESSION_ORDER.indexOf(shortSessionLabel(b.sessionName));
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        const rep = sortedSessions[0]!;
        return {
          meetingKey,
          label: formatGrandPrixLabel(rep),
          dateStart: rep.dateStart,
          sessions: sortedSessions,
        };
      })
      .sort((a, b) => a.dateStart.localeCompare(b.dateStart));

    return chronological
      .map((m, idx) => ({ ...m, roundIndex: idx + 1 }))
      .reverse();
  }, [sessions]);

  const activeMeeting = useMemo(() => {
    if (meetings.length === 0) return null;
    if (selectedSessionKey !== undefined) {
      const found = meetings.find((m) =>
        m.sessions.some((s) => s.sessionKey === selectedSessionKey)
      );
      if (found) return found;
    }
    return meetings[0]!;
  }, [meetings, selectedSessionKey]);

  const handleMeetingChange = (meetingKey: number) => {
    const target = meetings.find((m) => m.meetingKey === meetingKey);
    if (!target || target.sessions.length === 0) return;
    // Prefer Race session by default when switching Grand Prix
    const race = target.sessions.find((s) => shortSessionLabel(s.sessionName) === 'Race');
    onSessionChange((race ?? target.sessions[0]!).sessionKey);
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {/* Year Picker */}
      <select
        id={`${idPrefix}-year-selector`}
        aria-label="Season Year"
        className="select-input mono"
        value={year}
        onChange={(e) => onYearChange(Number(e.target.value))}
      >
        {OPENF1_SEASONS.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>

      {/* Grand Prix Weekend Picker */}
      <select
        id={`${idPrefix}-gp-selector`}
        aria-label="Grand Prix Weekend"
        className="select-input"
        style={{ minWidth: 210, maxWidth: 280 }}
        value={activeMeeting?.meetingKey ?? ''}
        onChange={(e) => handleMeetingChange(Number(e.target.value))}
        disabled={meetings.length === 0}
      >
        {meetings.length === 0 ? (
          <option value="">Loading Grands Prix…</option>
        ) : (
          meetings.map((m) => (
            <option key={m.meetingKey} value={m.meetingKey}>
              R{String(m.roundIndex).padStart(2, '0')} · {m.label}
            </option>
          ))
        )}
      </select>

      {/* Session Type Segmented Pills */}
      {activeMeeting && activeMeeting.sessions.length > 0 && (
        <div
          role="group"
          aria-label="Session Type"
          style={{
            display: 'inline-flex',
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-medium)',
            borderRadius: 'var(--radius-sm)',
            padding: 2,
            gap: 2,
          }}
        >
          {activeMeeting.sessions.map((s) => {
            const isSelected = s.sessionKey === (selectedSessionKey ?? activeMeeting.sessions[0]!.sessionKey);
            return (
              <button
                key={s.sessionKey}
                type="button"
                onClick={() => onSessionChange(s.sessionKey)}
                style={{
                  border: 'none',
                  borderRadius: 3,
                  padding: '4px 9px',
                  fontSize: 11,
                  fontFamily: 'var(--font-display)',
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                  cursor: 'pointer',
                  background: isSelected ? 'var(--accent-red)' : 'transparent',
                  color: isSelected ? '#fff' : 'var(--text-secondary)',
                  transition: 'background 100ms ease, color 100ms ease',
                }}
              >
                {shortSessionLabel(s.sessionName)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

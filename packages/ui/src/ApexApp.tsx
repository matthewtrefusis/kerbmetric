import React from 'react';
import { Activity, Calendar, Cpu, Database, Loader2, SlidersHorizontal, Trophy } from 'lucide-react';
import type { ApexDataClient } from '@apextelemetry/core';
import { ApexProvider, type AppView, type PlatformBridge, useApex } from './context/ApexContext.js';
import { TimingTowerView } from './components/TimingTowerView.js';
import { TelemetryStudioView } from './components/TelemetryStudioView.js';
import { StandingsHubView } from './components/StandingsHubView.js';
import { CalendarExplorerView } from './components/CalendarExplorerView.js';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'live', label: 'Command Center', icon: Activity },
  { id: 'telemetry', label: 'Telemetry Studio', icon: SlidersHorizontal },
  { id: 'standings', label: 'Championship Hub', icon: Trophy },
  { id: 'calendar', label: 'Schedule & Circuits', icon: Calendar },
];

function ApexShell() {
  const { activeView, setActiveView, platform, cacheStats, toast, activeLoadingLabel } = useApex();

  return (
    <div className="apex-shell">
      <header className="apex-topbar">
        <div className="apex-brand">
          <div className="apex-logo-mark">AT</div>
          <div>
            <h1 className="apex-brand-title">ApexTelemetry</h1>
            <div className="apex-brand-sub">Formula 1 Pit-Wall Suite</div>
          </div>
        </div>

        <nav className="apex-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`nav-${id}`}
              type="button"
              className={`apex-nav-btn ${activeView === id ? 'active' : ''}`}
              onClick={() => setActiveView(id)}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </nav>

        <div className="apex-topbar-meta">
          {activeLoadingLabel && (
            <span className="apex-loading-pill" role="status" aria-live="polite">
              <Loader2 size={12} className="apex-spin" />
              {activeLoadingLabel}
            </span>
          )}
          <span className="apex-platform-tag" title="Active runtime target">
            <Cpu size={12} color="#E10600" />
            {platform.label}
          </span>
          {cacheStats && (
            <span className="apex-platform-tag" title="Local/Edge cache inventory">
              <Database size={12} color="#38BDF8" />
              {cacheStats.entryCount} cached
            </span>
          )}
        </div>
      </header>

      {activeLoadingLabel && (
        <div className="apex-top-progress" aria-hidden="true">
          <div className="apex-top-progress-bar" />
        </div>
      )}

      <main className="apex-main">
        {activeView === 'live' && <TimingTowerView />}
        {activeView === 'telemetry' && <TelemetryStudioView />}
        {activeView === 'standings' && <StandingsHubView />}
        {activeView === 'calendar' && <CalendarExplorerView />}
      </main>

      {toast && (
        <div className="apex-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export function ApexApp({
  client,
  platform,
}: {
  client: ApexDataClient;
  platform?: PlatformBridge;
}) {
  return (
    <ApexProvider client={client} platform={platform}>
      <ApexShell />
    </ApexProvider>
  );
}

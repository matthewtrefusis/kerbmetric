import React, { useEffect, useState } from 'react';
import { Activity, Calendar, Cpu, Database, Download, Loader2, SlidersHorizontal, Trophy } from 'lucide-react';
import type { ApexDataClient } from '@apextelemetry/core';
import { ApexProvider, type AppView, type PlatformBridge, useApex } from './context/ApexContext.js';
import { TimingTowerView } from './components/TimingTowerView.js';
import { TelemetryStudioView } from './components/TelemetryStudioView.js';
import { StandingsHubView } from './components/StandingsHubView.js';
import { CalendarExplorerView } from './components/CalendarExplorerView.js';
import { DesktopDownloadModal } from './components/DesktopDownloadModal.js';

const NAV_ITEMS: Array<{ id: AppView; label: string; shortcut: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'live', label: 'Command Center', shortcut: '1', icon: Activity },
  { id: 'telemetry', label: 'Telemetry Studio', shortcut: '2', icon: SlidersHorizontal },
  { id: 'standings', label: 'Championship Hub', shortcut: '3', icon: Trophy },
  { id: 'calendar', label: 'Schedule & Circuits', shortcut: '4', icon: Calendar },
];

function ApexShell() {
  const { activeView, setActiveView, platform, cacheStats, toast, activeLoadingLabel } = useApex();
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);

  useEffect(() => {
    const viewTitles: Record<AppView, string> = {
      live: 'ApexTelemetry — Command Center & Live F1 Timing Tower',
      telemetry: 'ApexTelemetry — F1 Telemetry Studio & Lap Comparison',
      standings: 'ApexTelemetry — F1 Championship Hub (1950–2026)',
      calendar: 'ApexTelemetry — F1 Schedule & 26-Circuit Explorer',
    };
    document.title = viewTitles[activeView];
  }, [activeView]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const matched = NAV_ITEMS.find((item) => item.shortcut === e.key);
      if (matched) {
        setActiveView(matched.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveView]);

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
          {NAV_ITEMS.map(({ id, label, shortcut, icon: Icon }) => (
            <button
              key={id}
              id={`nav-${id}`}
              type="button"
              className={`apex-nav-btn ${activeView === id ? 'active' : ''}`}
              onClick={() => setActiveView(id)}
              title={`${label} (Press ${shortcut})`}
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
          {platform.target === 'web' && (
            <button
              id="download-desktop-app-btn"
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setDownloadModalOpen(true)}
              title="Download native ApexTelemetry Desktop app (Windows, macOS, Linux)"
            >
              <Download size={12} />
              Desktop App
            </button>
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

      {platform.target === 'web' && (
        <DesktopDownloadModal
          open={downloadModalOpen}
          onClose={() => setDownloadModalOpen(false)}
        />
      )}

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

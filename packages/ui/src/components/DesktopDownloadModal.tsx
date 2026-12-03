import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Laptop,
  Monitor,
  Terminal,
  X,
} from 'lucide-react';

const REPO_URL = 'https://github.com/matthewtrefusis/apex-telemetry';
const RELEASES_LATEST_URL = `${REPO_URL}/releases/latest`;
const RELEASES_ALL_URL = `${REPO_URL}/releases`;

type DetectedOs = 'windows' | 'macos' | 'linux';

function detectVisitorOs(): DetectedOs {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = `${navigator.userAgent} ${navigator.platform ?? ''}`.toLowerCase();
  if (ua.includes('mac') || ua.includes('darwin')) return 'macos';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return 'windows';
}

const PLATFORM_CARDS: Array<{
  id: DetectedOs;
  name: string;
  arch: string;
  formats: string;
  notes: string;
}> = [
  {
    id: 'windows',
    name: 'Windows',
    arch: 'Windows 10 / 11 (x64)',
    formats: '.msi / .exe Setup',
    notes: 'Native WebView2 + System Tray live race leader ticker',
  },
  {
    id: 'macos',
    name: 'macOS',
    arch: 'Apple Silicon & Intel',
    formats: '.dmg Universal',
    notes: 'Menu bar telemetry ticker + native Notification Center alerts',
  },
  {
    id: 'linux',
    name: 'Linux',
    arch: 'x86_64 AppImage & Debian',
    formats: '.AppImage / .deb',
    notes: 'Portable AppImage or Debian/Ubuntu package with SQLite cache',
  },
];

const BUILD_COMMAND = `git clone ${REPO_URL}.git
cd apex-telemetry
pnpm install && pnpm build && pnpm build:desktop`;

export function DesktopDownloadModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const detectedOs = useMemo(() => detectVisitorOs(), []);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const recommended = PLATFORM_CARDS.find((p) => p.id === detectedOs) ?? PLATFORM_CARDS[0]!;

  const handleCopyBuildCmd = async () => {
    try {
      await navigator.clipboard?.writeText(BUILD_COMMAND);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2200);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      className="apex-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="desktop-download-title"
      onClick={onClose}
    >
      <div className="apex-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header" style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="apex-logo-mark" style={{ width: 26, height: 26, fontSize: 12 }}>
              AT
            </div>
            <div>
              <h2
                id="desktop-download-title"
                className="display-font"
                style={{ margin: 0, fontSize: 16, fontWeight: 700, letterSpacing: '0.04em' }}
              >
                DOWNLOAD APEXTELEMETRY DESKTOP
              </h2>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Native Tauri v2 Pit-Wall App · Rust + SQLite
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={onClose}
            aria-label="Close download modal"
          >
            <X size={14} />
          </button>
        </div>

        <div className="panel-body" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Primary Recommended Download CTA */}
          <div
            className="metric-box"
            style={{
              padding: '14px 16px',
              background:
                'linear-gradient(135deg, rgba(225, 6, 0, 0.14) 0%, rgba(16, 20, 28, 0.96) 65%)',
              borderColor: 'rgba(225, 6, 0, 0.38)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div className="mono" style={{ fontSize: 10.5, color: '#FCA5A5', fontWeight: 700 }}>
                RECOMMENDED FOR YOUR SYSTEM · {recommended.name.toUpperCase()}
              </div>
              <div className="display-font" style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>
                ApexTelemetry Desktop ({recommended.formats})
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {recommended.arch} · {recommended.notes}
              </div>
            </div>

            <a
              href={RELEASES_LATEST_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary"
              style={{ textDecoration: 'none', padding: '9px 15px', fontSize: 12.5 }}
            >
              <Download size={14} />
              Download for {recommended.name}
              <ExternalLink size={12} />
            </a>
          </div>

          {/* All Platforms Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 10,
            }}
          >
            {PLATFORM_CARDS.map((p) => {
              const isDetected = p.id === detectedOs;
              const Icon = p.id === 'windows' ? Monitor : p.id === 'macos' ? Laptop : Terminal;
              return (
                <a
                  key={p.id}
                  href={RELEASES_ALL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="metric-box"
                  style={{
                    textDecoration: 'none',
                    color: 'inherit',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    borderColor: isDetected ? 'rgba(56, 189, 248, 0.45)' : undefined,
                    transition: 'border-color 120ms ease, background 120ms ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span
                      className="display-font"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}
                    >
                      <Icon size={13} color={isDetected ? '#38BDF8' : '#98A4B8'} />
                      {p.name}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--accent-cyan)' }}>
                      {p.formats.split(' ')[0]}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.arch}</div>
                </a>
              );
            })}
          </div>

          {/* Desktop-Exclusive Perks */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 8,
            }}
          >
            <div className="metric-box" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <Database size={14} color="#38BDF8" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>Local SQLite Archive</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  Persistent offline telemetry &amp; race session cache
                </div>
              </div>
            </div>
            <div className="metric-box" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <Bell size={14} color="#F59E0B" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>Native OS Alerts &amp; Tray</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  Red Flag / Safety Car notifications &amp; live P1 tray ticker
                </div>
              </div>
            </div>
            <div className="metric-box" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <HardDrive size={14} color="#00D26A" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>Direct Exports</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  Saves CSV &amp; JSON traces straight to Downloads/ApexTelemetry
                </div>
              </div>
            </div>
          </div>

          {/* Build from Source fallback */}
          <div className="metric-box" style={{ background: 'var(--bg-inset)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 6,
              }}
            >
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                OR BUILD INSTALLER LOCALLY FROM SOURCE
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCopyBuildCmd}
                style={{ padding: '2px 8px', fontSize: 10.5 }}
              >
                {copiedCmd ? <Check size={11} color="#00D26A" /> : <Copy size={11} />}
                {copiedCmd ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre
              className="mono"
              style={{
                margin: 0,
                fontSize: 11,
                color: 'var(--text-secondary)',
                overflowX: 'auto',
                lineHeight: 1.5,
              }}
            >
              {BUILD_COMMAND}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

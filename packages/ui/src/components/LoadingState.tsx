import React from 'react';
import { Loader2 } from 'lucide-react';

export function PanelLoadingOverlay({
  label,
  sublabel,
}: {
  label: string;
  sublabel?: string;
}) {
  return (
    <div className="panel-loading-overlay" role="status" aria-live="polite">
      <div className="panel-loading-card">
        <Loader2 size={18} color="#E10600" className="apex-spin" />
        <div style={{ textAlign: 'left' }}>
          <div className="display-font" style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
            {label}
          </div>
          {sublabel && (
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 1 }}>
              {sublabel}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function TableSkeleton({
  rows = 12,
  label,
  sublabel,
}: {
  rows?: number;
  label: string;
  sublabel?: string;
}) {
  return (
    <div className="panel-loadable" style={{ minHeight: Math.min(rows * 38, 460) }}>
      <PanelLoadingOverlay label={label} sublabel={sublabel} />
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="skeleton-row">
          <div className="skeleton-line" style={{ width: 26 }} />
          <div className="skeleton-line" style={{ width: 120 }} />
          <div className="skeleton-line" style={{ width: 64 }} />
          <div className="skeleton-line" style={{ width: 64 }} />
          <div className="skeleton-line" style={{ flex: 1 }} />
          <div className="skeleton-line" style={{ width: 52 }} />
        </div>
      ))}
    </div>
  );
}

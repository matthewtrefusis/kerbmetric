import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ApexDataClient,
  DEFAULT_PREFERENCES,
  type CacheStats,
  type UserPreferences,
} from '@apextelemetry/core';

export type AppView = 'live' | 'telemetry' | 'standings' | 'calendar';

export interface TelemetryRouteParams {
  sessionKey: number;
  sessionYear?: number;
  driver1: number;
  driver2: number;
  lap1?: number;
  lap2?: number;
}

export interface PlatformBridge {
  readonly target: 'web' | 'desktop';
  readonly label: string;
  exportFile(filename: string, content: string, mimeType: string): Promise<void>;
  copyDeepLink(url: string): Promise<void>;
  notify(title: string, body: string): Promise<void>;
  updateTrayStatus?(status: { leader: string; lapText: string; trackStatus: string }): Promise<void>;
  scheduleReminder?(payload: { id: string; title: string; startIso: string; minutesBefore: number }): Promise<void>;
}

interface ApexContextValue {
  client: ApexDataClient;
  platform: PlatformBridge;
  activeView: AppView;
  setActiveView: (view: AppView) => void;
  selectedSeason: number;
  setSelectedSeason: (season: number) => void;
  telemetryParams: TelemetryRouteParams;
  openTelemetryComparison: (params: Partial<TelemetryRouteParams>) => void;
  preferences: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  cacheStats: CacheStats | null;
  refreshCacheStats: () => Promise<void>;
  toast: string | null;
  showToast: (msg: string) => void;
  buildShareUrl: (overrideView?: AppView, overrideTelemetry?: Partial<TelemetryRouteParams>) => string;
  activeLoadingLabel: string | null;
  startLoading: (label: string) => () => void;
}

const ApexContext = createContext<ApexContextValue | null>(null);

function readInitialRoute(): { view: AppView; telemetry: TelemetryRouteParams } {
  const defaultTelemetry: TelemetryRouteParams = {
    sessionKey: 0,
    driver1: 0,
    driver2: 0,
  };

  if (typeof window === 'undefined') {
    return { view: 'live', telemetry: defaultTelemetry };
  }

  const sp = new URLSearchParams(window.location.search);
  const rawView = sp.get('view');
  const view: AppView =
    rawView === 'telemetry' || rawView === 'standings' || rawView === 'calendar' || rawView === 'live'
      ? rawView
      : 'live';

  const num = (key: string, fallback?: number) => {
    const v = sp.get(key);
    if (!v) return fallback;
    const parsed = Number(v);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  return {
    view,
    telemetry: {
      sessionKey: num('session', defaultTelemetry.sessionKey)!,
      driver1: num('d1', defaultTelemetry.driver1)!,
      driver2: num('d2', defaultTelemetry.driver2)!,
      lap1: num('l1', defaultTelemetry.lap1),
      lap2: num('l2', defaultTelemetry.lap2),
    },
  };
}

export const defaultWebPlatformBridge: PlatformBridge = {
  target: 'web',
  label: 'CLOUDFLARE EDGE',
  async exportFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async copyDeepLink(url) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
    }
  },
  async notify(title, body) {
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') {
        new Notification(title, { body });
      } else if (Notification.permission !== 'denied') {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') new Notification(title, { body });
      }
    }
  },
};

export function ApexProvider({
  client,
  platform = defaultWebPlatformBridge,
  children,
}: {
  client: ApexDataClient;
  platform?: PlatformBridge;
  children: React.ReactNode;
}) {
  const initial = useMemo(() => readInitialRoute(), []);
  const [activeView, setActiveViewState] = useState<AppView>(initial.view);
  const [selectedSeason, setSelectedSeason] = useState<number>(2026);
  const [telemetryParams, setTelemetryParams] = useState<TelemetryRouteParams>(initial.telemetry);
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
    try {
      const saved = window.localStorage.getItem('apextelemetry:prefs');
      return saved ? { ...DEFAULT_PREFERENCES, ...(JSON.parse(saved) as Partial<UserPreferences>) } : DEFAULT_PREFERENCES;
    } catch {
      return DEFAULT_PREFERENCES;
    }
  });
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loadingTasks, setLoadingTasks] = useState<Array<{ id: number; label: string }>>([]);

  const startLoading = useCallback((label: string) => {
    const id = Date.now() + Math.random();
    setLoadingTasks((prev) => [...prev, { id, label }]);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      setLoadingTasks((prev) => prev.filter((t) => t.id !== id));
    };
  }, []);

  const activeLoadingLabel = loadingTasks.length > 0 ? loadingTasks[loadingTasks.length - 1]!.label : null;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const syncUrl = useCallback((view: AppView, tel: TelemetryRouteParams) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', view);
    if (view === 'telemetry') {
      url.searchParams.set('session', String(tel.sessionKey));
      url.searchParams.set('d1', String(tel.driver1));
      url.searchParams.set('d2', String(tel.driver2));
      if (tel.lap1) url.searchParams.set('l1', String(tel.lap1));
      else url.searchParams.delete('l1');
      if (tel.lap2) url.searchParams.set('l2', String(tel.lap2));
      else url.searchParams.delete('l2');
    } else {
      url.searchParams.delete('d1');
      url.searchParams.delete('d2');
      url.searchParams.delete('l1');
      url.searchParams.delete('l2');
    }
    window.history.replaceState({}, '', url.toString());
  }, []);

  const setActiveView = useCallback(
    (view: AppView) => {
      setActiveViewState(view);
      syncUrl(view, telemetryParams);
    },
    [syncUrl, telemetryParams]
  );

  const telemetryParamsRef = React.useRef<TelemetryRouteParams>(telemetryParams);
  telemetryParamsRef.current = telemetryParams;

  const openTelemetryComparison = useCallback(
    (patch: Partial<TelemetryRouteParams>) => {
      const next = { ...telemetryParamsRef.current, ...patch };
      telemetryParamsRef.current = next;
      setTelemetryParams(next);
      setActiveViewState('telemetry');
      syncUrl('telemetry', next);
    },
    [syncUrl]
  );

  const updatePreferences = useCallback(
    (patch: Partial<UserPreferences>) => {
      setPreferences((prev) => {
        const next = { ...prev, ...patch };
        try {
          window.localStorage.setItem('apextelemetry:prefs', JSON.stringify(next));
        } catch {
          // ignore storage quota
        }
        client.transport.savePreferences?.(next).catch(() => {});
        return next;
      });
    },
    [client]
  );

  const refreshCacheStats = useCallback(async () => {
    try {
      const stats = await client.getCacheStats();
      setCacheStats(stats);
    } catch {
      // ignore
    }
  }, [client]);

  useEffect(() => {
    refreshCacheStats();
  }, [refreshCacheStats]);

  const buildShareUrl = useCallback(
    (overrideView?: AppView, overrideTelemetry?: Partial<TelemetryRouteParams>) => {
      const targetView = overrideView ?? activeView;
      const tel = { ...telemetryParams, ...overrideTelemetry };
      const base =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : 'https://apextelemetry.workers.dev/';
      const sp = new URLSearchParams({ view: targetView });
      if (targetView === 'telemetry') {
        sp.set('session', String(tel.sessionKey));
        sp.set('d1', String(tel.driver1));
        sp.set('d2', String(tel.driver2));
        if (tel.lap1) sp.set('l1', String(tel.lap1));
        if (tel.lap2) sp.set('l2', String(tel.lap2));
      }
      return `${base}?${sp.toString()}`;
    },
    [activeView, telemetryParams]
  );

  const value = useMemo<ApexContextValue>(
    () => ({
      client,
      platform,
      activeView,
      setActiveView,
      selectedSeason,
      setSelectedSeason,
      telemetryParams,
      openTelemetryComparison,
      preferences,
      updatePreferences,
      cacheStats,
      refreshCacheStats,
      toast,
      showToast,
      buildShareUrl,
      activeLoadingLabel,
      startLoading,
    }),
    [
      client,
      platform,
      activeView,
      setActiveView,
      selectedSeason,
      telemetryParams,
      openTelemetryComparison,
      preferences,
      updatePreferences,
      cacheStats,
      refreshCacheStats,
      toast,
      showToast,
      buildShareUrl,
      activeLoadingLabel,
      startLoading,
    ]
  );

  return <ApexContext.Provider value={value}>{children}</ApexContext.Provider>;
}

export function useApex(): ApexContextValue {
  const ctx = useContext(ApexContext);
  if (!ctx) throw new Error('useApex must be used inside <ApexProvider>');
  return ctx;
}

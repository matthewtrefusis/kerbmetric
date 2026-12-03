import { getCircuitMetadata } from './data/circuits.js';
import {
  buildReplayCalendar,
  buildReplayLiveSnapshot,
  buildReplayStandings,
  buildReplayStintAnalysis,
  buildReplayTelemetryComparison,
  REPLAY_SESSIONS,
} from './data/replay.js';
import type {
  CacheStats,
  CalendarResponse,
  CircuitMetadata,
  LiveSessionSnapshot,
  SessionInfo,
  StandingsResponse,
  StintAnalysisResponse,
  TelemetryCompareParams,
  TelemetryComparisonResponse,
  UserPreferences,
} from './types.js';

export interface TransportAdapter {
  readonly platform: 'web' | 'desktop' | 'replay';
  getSessions(year?: number): Promise<SessionInfo[]>;
  getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }): Promise<LiveSessionSnapshot>;
  subscribeLiveStream?(
    sessionKey: number | undefined,
    onSnapshot: (snapshot: LiveSessionSnapshot) => void,
    onError?: (err: Error) => void
  ): () => void;
  getTelemetryComparison(params: TelemetryCompareParams): Promise<TelemetryComparisonResponse>;
  getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse>;
  getStandings(season: number): Promise<StandingsResponse>;
  getCalendar(season: number): Promise<CalendarResponse>;
  getCircuit(circuitId: string): Promise<CircuitMetadata>;
  getCacheStats?(): Promise<CacheStats>;
  clearCache?(): Promise<void>;
  getPreferences?(): Promise<UserPreferences>;
  savePreferences?(prefs: UserPreferences): Promise<void>;
}

/**
 * Web transport speaking to the Cloudflare Workers Hono API (`/api/*`) + SSE stream,
 * with automatic graceful fallback to local replay data if offline or unreachable.
 */
export class WorkerHttpTransport implements TransportAdapter {
  readonly platform = 'web' as const;
  private readonly apiBase: string;
  private readonly fetchFn: typeof fetch;

  constructor(apiBase = '', fetchFn?: typeof fetch) {
    this.apiBase = apiBase.replace(/\/$/, '');
    this.fetchFn = fetchFn ?? ((input, init) => fetch(input, init));
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${this.apiBase}${path}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Worker API ${path} responded ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async getSessions(year?: number): Promise<SessionInfo[]> {
    try {
      const qs = year ? `?year=${year}` : '';
      return await this.getJson<SessionInfo[]>(`/api/sessions${qs}`);
    } catch {
      return REPLAY_SESSIONS;
    }
  }

  async getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }): Promise<LiveSessionSnapshot> {
    try {
      const params = new URLSearchParams();
      if (options?.sessionKey) params.set('sessionKey', String(options.sessionKey));
      if (options?.replayLap) params.set('replayLap', String(options.replayLap));
      const qs = params.toString() ? `?${params.toString()}` : '';
      return await this.getJson<LiveSessionSnapshot>(`/api/live/snapshot${qs}`);
    } catch {
      return buildReplayLiveSnapshot(options?.replayLap ?? 38, options?.sessionKey ?? 99101);
    }
  }

  subscribeLiveStream(
    sessionKey: number | undefined,
    onSnapshot: (snapshot: LiveSessionSnapshot) => void,
    onError?: (err: Error) => void
  ): () => void {
    if (typeof EventSource === 'undefined') {
      return () => {};
    }
    const qs = sessionKey ? `?sessionKey=${sessionKey}` : '';
    const source = new EventSource(`${this.apiBase}/api/live/stream${qs}`);
    source.addEventListener('snapshot', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data) as LiveSessionSnapshot;
        onSnapshot(parsed);
      } catch (e) {
        onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    });
    source.onerror = () => {
      onError?.(new Error('SSE stream disconnected'));
    };
    return () => source.close();
  }

  async getTelemetryComparison(params: TelemetryCompareParams): Promise<TelemetryComparisonResponse> {
    try {
      const qs = new URLSearchParams({
        sessionKey: String(params.sessionKey),
        driver1: String(params.driver1),
        driver2: String(params.driver2),
      });
      if (params.lap1 !== undefined) qs.set('lap1', String(params.lap1));
      if (params.lap2 !== undefined) qs.set('lap2', String(params.lap2));
      return await this.getJson<TelemetryComparisonResponse>(`/api/telemetry/compare?${qs.toString()}`);
    } catch {
      return buildReplayTelemetryComparison(params);
    }
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse> {
    try {
      return await this.getJson<StintAnalysisResponse>(`/api/telemetry/stints?sessionKey=${sessionKey}`);
    } catch {
      return buildReplayStintAnalysis(sessionKey);
    }
  }

  async getStandings(season: number): Promise<StandingsResponse> {
    try {
      return await this.getJson<StandingsResponse>(`/api/standings/${season}`);
    } catch {
      return buildReplayStandings(season);
    }
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    try {
      return await this.getJson<CalendarResponse>(`/api/calendar/${season}`);
    } catch {
      return buildReplayCalendar(season);
    }
  }

  async getCircuit(circuitId: string): Promise<CircuitMetadata> {
    try {
      return await this.getJson<CircuitMetadata>(`/api/circuits/${encodeURIComponent(circuitId)}`);
    } catch {
      return getCircuitMetadata(circuitId);
    }
  }

  async getCacheStats(): Promise<CacheStats> {
    try {
      return await this.getJson<CacheStats>('/api/cache/stats');
    } catch {
      return {
        backend: 'cloudflare-kv-d1',
        entryCount: 0,
        persistedLaps: 0,
        lastUpdatedAt: null,
      };
    }
  }

  async getPreferences(): Promise<UserPreferences> {
    try {
      return await this.getJson<UserPreferences>('/api/preferences');
    } catch {
      return DEFAULT_PREFERENCES;
    }
  }

  async savePreferences(prefs: UserPreferences): Promise<void> {
    try {
      await this.fetchFn(`${this.apiBase}/api/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs),
      });
    } catch {
      // Ignore if offline; UI also mirrors to localStorage
    }
  }
}

export type TauriInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/**
 * Desktop transport backed by Tauri v2 IPC commands & local SQLite cache.
 */
export class TauriIpcTransport implements TransportAdapter {
  readonly platform = 'desktop' as const;
  private readonly invoke: TauriInvokeFn;

  constructor(invoke: TauriInvokeFn) {
    this.invoke = invoke;
  }

  async getSessions(year?: number): Promise<SessionInfo[]> {
    try {
      return await this.invoke<SessionInfo[]>('get_sessions', { year });
    } catch {
      return REPLAY_SESSIONS;
    }
  }

  async getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }): Promise<LiveSessionSnapshot> {
    try {
      return await this.invoke<LiveSessionSnapshot>('get_live_snapshot', {
        sessionKey: options?.sessionKey,
        replayLap: options?.replayLap,
      });
    } catch {
      return buildReplayLiveSnapshot(options?.replayLap ?? 38, options?.sessionKey ?? 99101);
    }
  }

  async getTelemetryComparison(params: TelemetryCompareParams): Promise<TelemetryComparisonResponse> {
    try {
      return await this.invoke<TelemetryComparisonResponse>('get_telemetry_compare', {
        sessionKey: params.sessionKey,
        driver1: params.driver1,
        driver2: params.driver2,
        lap1: params.lap1,
        lap2: params.lap2,
      });
    } catch {
      return buildReplayTelemetryComparison(params);
    }
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse> {
    try {
      return await this.invoke<StintAnalysisResponse>('get_stints_analysis', { sessionKey });
    } catch {
      return buildReplayStintAnalysis(sessionKey);
    }
  }

  async getStandings(season: number): Promise<StandingsResponse> {
    try {
      return await this.invoke<StandingsResponse>('get_standings', { season });
    } catch {
      return buildReplayStandings(season);
    }
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    try {
      return await this.invoke<CalendarResponse>('get_calendar', { season });
    } catch {
      return buildReplayCalendar(season);
    }
  }

  async getCircuit(circuitId: string): Promise<CircuitMetadata> {
    return getCircuitMetadata(circuitId);
  }

  async getCacheStats(): Promise<CacheStats> {
    return await this.invoke<CacheStats>('get_cache_stats');
  }

  async clearCache(): Promise<void> {
    await this.invoke<void>('clear_cache');
  }
}

/**
 * Pure offline replay transport (useful for deterministic tests or standalone offline demos).
 */
export class ReplayTransport implements TransportAdapter {
  readonly platform = 'replay' as const;

  async getSessions(): Promise<SessionInfo[]> {
    return REPLAY_SESSIONS;
  }

  async getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }): Promise<LiveSessionSnapshot> {
    return buildReplayLiveSnapshot(options?.replayLap ?? 38, options?.sessionKey ?? 99101);
  }

  async getTelemetryComparison(params: TelemetryCompareParams): Promise<TelemetryComparisonResponse> {
    return buildReplayTelemetryComparison(params);
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse> {
    return buildReplayStintAnalysis(sessionKey);
  }

  async getStandings(season: number): Promise<StandingsResponse> {
    return buildReplayStandings(season);
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    return buildReplayCalendar(season);
  }

  async getCircuit(circuitId: string): Promise<CircuitMetadata> {
    return getCircuitMetadata(circuitId);
  }
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  favoriteDriverCode: 'NOR',
  favoriteConstructorId: 'mclaren',
  timezoneMode: 'local',
  notifyBeforeSessionMinutes: 15,
  notifyRedFlag: true,
  enabledReminders: [],
};

/**
 * Facade used by @apextelemetry/ui across both Web and Desktop.
 */
export class ApexDataClient {
  readonly transport: TransportAdapter;

  constructor(transport: TransportAdapter) {
    this.transport = transport;
  }

  getSessions(year?: number) {
    return this.transport.getSessions(year);
  }

  getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }) {
    return this.transport.getLiveSnapshot(options);
  }

  subscribeLiveStream(
    sessionKey: number | undefined,
    onSnapshot: (snapshot: LiveSessionSnapshot) => void,
    onError?: (err: Error) => void
  ): () => void {
    if (this.transport.subscribeLiveStream) {
      return this.transport.subscribeLiveStream(sessionKey, onSnapshot, onError);
    }
    return () => {};
  }

  getTelemetryComparison(params: TelemetryCompareParams) {
    return this.transport.getTelemetryComparison(params);
  }

  getStintAnalysis(sessionKey: number) {
    return this.transport.getStintAnalysis(sessionKey);
  }

  getStandings(season: number) {
    return this.transport.getStandings(season);
  }

  getCalendar(season: number) {
    return this.transport.getCalendar(season);
  }

  getCircuit(circuitId: string) {
    return this.transport.getCircuit(circuitId);
  }

  getCacheStats() {
    return this.transport.getCacheStats?.() ?? Promise.resolve({
      backend: 'memory' as const,
      entryCount: 0,
      persistedLaps: 0,
      lastUpdatedAt: null,
    });
  }

  clearCache() {
    return this.transport.clearCache?.() ?? Promise.resolve();
  }
}

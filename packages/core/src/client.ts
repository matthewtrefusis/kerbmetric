import { JolpicaAdapter } from './adapters/jolpica.js';
import { OpenF1Adapter } from './adapters/openf1.js';
import { MemoryCacheStore } from './cache.js';
import { getCircuitMetadata } from './data/circuits.js';
import {
  buildReplayCalendar,
  buildReplayLiveSnapshot,
  buildReplayStandings,
  buildReplayStintAnalysis,
  buildReplayTelemetryComparison,
  REPLAY_SESSIONS,
} from './data/replay.js';
import { RateLimitedHttpClient } from './http.js';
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
  getStandings(season: number, options?: { lite?: boolean }): Promise<StandingsResponse>;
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
  private readonly allowDirectBrowserFallback: boolean;
  private readonly directCache = new MemoryCacheStore(200);
  private readonly directJolpica: JolpicaAdapter;

  constructor(apiBase = '', fetchFn?: typeof fetch) {
    this.apiBase = apiBase.replace(/\/$/, '');
    this.fetchFn = fetchFn ?? ((input, init) => fetch(input, init));
    this.allowDirectBrowserFallback = !fetchFn && typeof window !== 'undefined';
    this.directJolpica = new JolpicaAdapter({
      cache: this.directCache,
      http: new RateLimitedHttpClient({
        maxRequests: 2,
        windowMs: 1050,
        maxRetries: 2,
        maxRetryAfterMs: 2500,
        timeoutMs: 9000,
      }),
    });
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

  async getStandings(season: number, options?: { lite?: boolean }): Promise<StandingsResponse> {
    const qs = options?.lite ? '?lite=1' : '';
    let workerResult: StandingsResponse | null = null;
    try {
      workerResult = await this.getJson<StandingsResponse>(`/api/standings/${season}${qs}`);
      if (workerResult.mode !== 'replay' && workerResult.drivers.length > 0) {
        return workerResult;
      }
    } catch {
      // Fall through to direct browser Jolpica fetch
    }

    // If the Cloudflare Edge IP was rate-limited by api.jolpi.ca, fetch directly from
    // the user's browser (api.jolpi.ca serves Access-Control-Allow-Origin: *).
    if (this.allowDirectBrowserFallback) {
      try {
        const direct = await this.directJolpica.getStandings(season, {
          includeResults: !options?.lite,
        });
        if (direct.drivers.length > 0) {
          return direct;
        }
      } catch {
        // Offline / upstream down -> degrade to replay
      }
    }

    return workerResult ?? buildReplayStandings(season);
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    let workerResult: CalendarResponse | null = null;
    try {
      workerResult = await this.getJson<CalendarResponse>(`/api/calendar/${season}`);
      if (workerResult.mode !== 'replay' && workerResult.races.length > 0) {
        return workerResult;
      }
    } catch {
      // Fall through to direct browser Jolpica fetch
    }

    if (this.allowDirectBrowserFallback) {
      try {
        const direct = await this.directJolpica.getCalendar(season);
        if (direct.races.length > 0) {
          return direct;
        }
      } catch {
        // Offline / upstream down -> degrade to replay
      }
    }

    return workerResult ?? buildReplayCalendar(season);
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
 * Desktop transport backed by Tauri v2 IPC commands & local SQLite cache,
 * with direct OpenF1 + Jolpica adapters on cache miss and offline replay fallback.
 */
export class TauriIpcTransport implements TransportAdapter {
  readonly platform = 'desktop' as const;
  private readonly invoke: TauriInvokeFn;
  private readonly cache = new MemoryCacheStore(400);
  private readonly openf1: OpenF1Adapter;
  private readonly jolpica: JolpicaAdapter;

  constructor(invoke: TauriInvokeFn) {
    this.invoke = invoke;
    this.openf1 = new OpenF1Adapter({ cache: this.cache });
    this.jolpica = new JolpicaAdapter({ cache: this.cache });
  }

  async getSessions(year?: number): Promise<SessionInfo[]> {
    const targetYear = year ?? new Date().getUTCFullYear();
    try {
      const ipcSessions = await this.invoke<SessionInfo[]>('get_sessions', { year: targetYear });
      if (Array.isArray(ipcSessions) && ipcSessions.length > 0) {
        const now = Date.now();
        const started = ipcSessions
          .filter(
            (s) =>
              Date.parse(s.dateStart) <= now &&
              (s.sessionType === 'Race' || s.sessionType === 'Qualifying' || s.sessionName.includes('Sprint'))
          )
          .sort((a, b) => b.dateStart.localeCompare(a.dateStart));
        if (started.length > 0) return started;
      }
    } catch {
      // Fall through to direct OpenF1 fetch
    }
    try {
      const liveSessions = await this.openf1.getLatestSessions(targetYear);
      const now = Date.now();
      const started = liveSessions
        .filter(
          (s) =>
            Date.parse(s.dateStart) <= now &&
            (s.sessionType === 'Race' || s.sessionType === 'Qualifying' || s.sessionName.includes('Sprint'))
        )
        .sort((a, b) => b.dateStart.localeCompare(a.dateStart));
      if (started.length > 0) return started;
    } catch {
      // Offline fallback
    }
    return REPLAY_SESSIONS;
  }

  async getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }): Promise<LiveSessionSnapshot> {
    const isSynthetic =
      options?.sessionKey !== undefined && options.sessionKey >= 99100 && options.sessionKey <= 99199;
    if (isSynthetic) {
      return buildReplayLiveSnapshot(options?.replayLap ?? 38, options?.sessionKey ?? 99101);
    }
    try {
      return await this.invoke<LiveSessionSnapshot>('get_live_snapshot', {
        sessionKey: options?.sessionKey,
        replayLap: options?.replayLap,
      });
    } catch {
      // Cache miss in Rust SQLite -> fetch live via OpenF1Adapter
    }
    try {
      const snap = await this.openf1.getLatestLiveSnapshot(options?.sessionKey, options?.replayLap);
      if (snap && snap.timingTower.length > 0) {
        return snap;
      }
    } catch {
      // Offline fallback
    }
    return buildReplayLiveSnapshot(options?.replayLap ?? 38, options?.sessionKey ?? 99101);
  }

  async getTelemetryComparison(params: TelemetryCompareParams): Promise<TelemetryComparisonResponse> {
    const isSynthetic = params.sessionKey >= 99100 && params.sessionKey <= 99199;
    if (isSynthetic) {
      return buildReplayTelemetryComparison(params);
    }
    try {
      return await this.invoke<TelemetryComparisonResponse>('get_telemetry_compare', {
        sessionKey: params.sessionKey,
        driver1: params.driver1,
        driver2: params.driver2,
        lap1: params.lap1,
        lap2: params.lap2,
      });
    } catch {
      // Cache miss -> fetch via OpenF1Adapter
    }
    try {
      const cmp = await this.openf1.getTelemetryComparison({
        sessionKey: params.sessionKey > 0 ? params.sessionKey : undefined,
        driver1: params.driver1 > 0 ? params.driver1 : undefined,
        driver2: params.driver2 > 0 ? params.driver2 : undefined,
        lap1: params.lap1,
        lap2: params.lap2,
      });
      if (cmp) return cmp;
    } catch {
      // Offline fallback
    }
    return buildReplayTelemetryComparison(params);
  }

  async getStintAnalysis(sessionKey: number): Promise<StintAnalysisResponse> {
    if (sessionKey >= 99100 && sessionKey <= 99199) {
      return buildReplayStintAnalysis(sessionKey);
    }
    try {
      return await this.invoke<StintAnalysisResponse>('get_stints_analysis', { sessionKey });
    } catch {
      // Cache miss -> fetch via OpenF1Adapter
    }
    try {
      const analysis = await this.openf1.getStintAnalysis(sessionKey);
      if (analysis) return analysis;
    } catch {
      // Offline fallback
    }
    return buildReplayStintAnalysis(sessionKey);
  }

  async getStandings(season: number, options?: { lite?: boolean }): Promise<StandingsResponse> {
    try {
      return await this.invoke<StandingsResponse>('get_standings', { season });
    } catch {
      // Cache miss -> fetch real 1950-2026 standings via JolpicaAdapter
    }
    try {
      const standings = await this.jolpica.getStandings(season, {
        includeResults: !options?.lite,
      });
      if (standings.drivers.length > 0) return standings;
    } catch {
      // Offline fallback
    }
    return buildReplayStandings(season);
  }

  async getCalendar(season: number): Promise<CalendarResponse> {
    try {
      return await this.invoke<CalendarResponse>('get_calendar', { season });
    } catch {
      // Cache miss -> fetch real 1950-2026 calendar via JolpicaAdapter
    }
    try {
      const cal = await this.jolpica.getCalendar(season);
      if (cal.races.length > 0) return cal;
    } catch {
      // Offline fallback
    }
    return buildReplayCalendar(season);
  }

  async getCircuit(circuitId: string): Promise<CircuitMetadata> {
    return getCircuitMetadata(circuitId);
  }

  async getCacheStats(): Promise<CacheStats> {
    try {
      return await this.invoke<CacheStats>('get_cache_stats');
    } catch {
      return {
        backend: 'tauri-sqlite',
        entryCount: this.cache.size(),
        persistedLaps: 0,
        lastUpdatedAt: null,
      };
    }
  }

  async clearCache(): Promise<void> {
    this.cache.clear();
    try {
      await this.invoke<void>('clear_cache');
    } catch {
      // Ignore outside Tauri runtime
    }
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
 * Facade used by @apextelemetry/ui across both Web and Desktop, with built-in
 * client-side in-memory caching & in-flight deduplication so switching tabs,
 * revisiting seasons, or scrubbing previously loaded laps is instant.
 */
export class ApexDataClient {
  readonly transport: TransportAdapter;
  private readonly cache = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(transport: TransportAdapter) {
    this.transport = transport;
  }

  private cached<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    shouldStore: (val: T) => boolean = () => true
  ): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now < hit.expiresAt) {
      return Promise.resolve(hit.value as T);
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }
    const req = loader()
      .then((val) => {
        if (ttlMs > 0 && shouldStore(val)) {
          if (this.cache.size > 180) {
            const oldest = this.cache.keys().next().value;
            if (oldest !== undefined) this.cache.delete(oldest);
          }
          this.cache.set(key, { value: val, expiresAt: Date.now() + ttlMs });
        }
        return val;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, req);
    return req;
  }

  getSessions(year?: number) {
    return this.cached(`sessions:${year ?? 'latest'}`, 5 * 60_000, () =>
      this.transport.getSessions(year)
    );
  }

  getLiveSnapshot(options?: { sessionKey?: number; replayLap?: number }) {
    const key = `snap:${options?.sessionKey ?? 'latest'}:${options?.replayLap ?? 'final'}`;
    return this.cached(
      key,
      5 * 60_000,
      () => this.transport.getLiveSnapshot(options),
      (snap) => snap.mode !== 'live' && snap.timingTower.length > 0
    );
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
    const key = `tel:${params.sessionKey}:${params.driver1}:${params.driver2}:${params.lap1 ?? 'best'}:${params.lap2 ?? 'best'}`;
    return this.cached(key, 10 * 60_000, () => this.transport.getTelemetryComparison(params));
  }

  getStintAnalysis(sessionKey: number) {
    return this.cached(`stints:${sessionKey}`, 10 * 60_000, () =>
      this.transport.getStintAnalysis(sessionKey)
    );
  }

  getStandings(season: number, options?: { lite?: boolean }) {
    // If full standings are already cached locally, return them immediately even for lite requests
    const fullHit = this.cache.get(`standings:full:${season}`);
    if (fullHit && Date.now() < fullHit.expiresAt) {
      return Promise.resolve(fullHit.value as StandingsResponse);
    }
    const cacheKey = options?.lite ? `standings:lite:${season}` : `standings:full:${season}`;
    return this.cached(
      cacheKey,
      10 * 60_000,
      () => this.transport.getStandings(season, options),
      (res) => res.mode !== 'replay' && res.drivers.length > 0
    );
  }

  getCalendar(season: number) {
    return this.cached(
      `calendar:${season}`,
      10 * 60_000,
      () => this.transport.getCalendar(season),
      (res) => res.mode !== 'replay' && res.races.length > 0
    );
  }

  getCircuit(circuitId: string) {
    return this.cached(`circuit:${circuitId}`, 30 * 60_000, () =>
      this.transport.getCircuit(circuitId)
    );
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
    this.cache.clear();
    return this.transport.clearCache?.() ?? Promise.resolve();
  }
}

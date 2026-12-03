/**
 * Multi-tier caching policies and CacheStore abstraction shared by
 * Cloudflare Workers (KV + D1), Tauri Desktop (SQLite), and in-memory runtimes.
 */

export type CacheTier =
  | 'live-timing'       // 5–10s TTL (live telemetry, intervals, race control)
  | 'live-weather'      // 15s TTL (track weather & conditions)
  | 'session-laps'      // 30s live / 24h completed
  | 'historical-season' // 7d–30d immutable historical seasons & results
  | 'schedule'          // 1h current season schedule
  | 'telemetry-lap';    // Immutable once lap is completed (30d)

export interface CachePolicy {
  tier: CacheTier;
  ttlSeconds: number;
  staleWhileRevalidateSeconds: number;
  persistLongTerm: boolean;
}

export const CACHE_POLICIES: Record<CacheTier, CachePolicy> = {
  'live-timing': {
    tier: 'live-timing',
    ttlSeconds: 6,
    staleWhileRevalidateSeconds: 15,
    persistLongTerm: false,
  },
  'live-weather': {
    tier: 'live-weather',
    ttlSeconds: 15,
    staleWhileRevalidateSeconds: 30,
    persistLongTerm: false,
  },
  'session-laps': {
    tier: 'session-laps',
    ttlSeconds: 30,
    staleWhileRevalidateSeconds: 120,
    persistLongTerm: true,
  },
  'schedule': {
    tier: 'schedule',
    ttlSeconds: 3600,
    staleWhileRevalidateSeconds: 86400,
    persistLongTerm: true,
  },
  'historical-season': {
    tier: 'historical-season',
    ttlSeconds: 86400 * 7,
    staleWhileRevalidateSeconds: 86400 * 30,
    persistLongTerm: true,
  },
  'telemetry-lap': {
    tier: 'telemetry-lap',
    ttlSeconds: 86400 * 30,
    staleWhileRevalidateSeconds: 86400 * 90,
    persistLongTerm: true,
  },
};

export interface CacheEntry<T> {
  value: T;
  storedAtMs: number;
  expiresAtMs: number;
  tier: CacheTier;
}

export interface CacheStore {
  get<T>(key: string): Promise<CacheEntry<T> | null>;
  set<T>(key: string, value: T, policy: CachePolicy): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemoryCacheStore implements CacheStore {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries: number;
  private readonly nowMs: () => number;

  constructor(maxEntries = 500, nowMs: () => number = Date.now) {
    this.maxEntries = maxEntries;
    this.nowMs = nowMs;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    return entry as CacheEntry<T>;
  }

  async set<T>(key: string, value: T, policy: CachePolicy): Promise<void> {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    const now = this.nowMs();
    this.store.set(key, {
      value,
      storedAtMs: now,
      expiresAtMs: now + policy.ttlSeconds * 1000,
      tier: policy.tier,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

export interface CachedResult<T> {
  data: T;
  hit: boolean;
  stale: boolean;
}

/**
 * Cache-aside helper with stale-while-revalidate fallback on upstream failures.
 */
export async function withCache<T>(
  store: CacheStore,
  key: string,
  tier: CacheTier,
  fetcher: () => Promise<T>,
  nowMs: () => number = Date.now
): Promise<CachedResult<T>> {
  const policy = CACHE_POLICIES[tier];
  const existing = await store.get<T>(key);
  const now = nowMs();

  if (existing && now < existing.expiresAtMs) {
    return { data: existing.value, hit: true, stale: false };
  }

  try {
    const fresh = await fetcher();
    await store.set(key, fresh, policy);
    return { data: fresh, hit: false, stale: false };
  } catch (err) {
    const swrDeadline = existing
      ? existing.expiresAtMs + policy.staleWhileRevalidateSeconds * 1000
      : 0;
    if (existing && now <= swrDeadline) {
      return { data: existing.value, hit: true, stale: true };
    }
    throw err;
  }
}

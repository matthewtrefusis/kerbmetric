import {
  MemoryCacheStore,
  type CacheEntry,
  type CachePolicy,
  type CacheStore,
  type CacheTier,
} from '@apextelemetry/core';
import type { WorkerEnv } from './types.js';

/**
 * Multi-tier Cloudflare edge cache:
 *  L1: In-isolate MemoryCacheStore (zero latency within hot isolate)
 *  L2: Cloudflare KV (`F1_CACHE`) with short TTLs for live endpoints (5-15s) & long TTLs for historical data
 *  L3: Cloudflare D1 (`F1_DB`) for long-term persistence of immutable historical seasons and completed telemetry laps
 */
export class CloudflareMultiTierCache implements CacheStore {
  private readonly l1: MemoryCacheStore;
  private readonly kv?: KVNamespace;
  private readonly db?: D1Database;
  private readonly waitUntil?: (promise: Promise<unknown>) => void;

  constructor(
    env: WorkerEnv,
    l1 = new MemoryCacheStore(250),
    waitUntil?: (promise: Promise<unknown>) => void
  ) {
    this.l1 = l1;
    this.kv = env.F1_CACHE;
    this.db = env.F1_DB;
    this.waitUntil = waitUntil;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    // L1: isolate memory
    const memHit = await this.l1.get<T>(key);
    if (memHit && Date.now() < memHit.expiresAtMs) {
      return memHit;
    }

    // L2: Cloudflare KV
    if (this.kv) {
      try {
        const raw = await this.kv.get<CacheEntry<T>>(key, 'json');
        if (raw) {
          // Backfill hot isolate L1 memory so subsequent requests skip KV deserialization
          const remainingSec = Math.max(1, Math.floor((raw.expiresAtMs - Date.now()) / 1000));
          await this.l1.set(key, raw.value, {
            tier: raw.tier,
            ttlSeconds: remainingSec,
            staleWhileRevalidateSeconds: 0,
            persistLongTerm: false,
          });
          return raw;
        }
      } catch {
        // Proceed to L3/origin on KV transient failure
      }
    }

    // L3: Cloudflare D1 (immutable historical / telemetry laps)
    if (this.db) {
      try {
        const row = await this.db
          .prepare(
            'SELECT tier, payload_json, stored_at_ms, expires_at_ms FROM f1_cache_entries WHERE cache_key = ?'
          )
          .bind(key)
          .first<{
            tier: CacheTier;
            payload_json: string;
            stored_at_ms: number;
            expires_at_ms: number;
          }>();
        if (row) {
          const entry: CacheEntry<T> = {
            value: JSON.parse(row.payload_json) as T,
            storedAtMs: row.stored_at_ms,
            expiresAtMs: row.expires_at_ms,
            tier: row.tier,
          };
          const remainingSec = Math.max(1, Math.floor((entry.expiresAtMs - Date.now()) / 1000));
          await this.l1.set(key, entry.value, {
            tier: entry.tier,
            ttlSeconds: remainingSec,
            staleWhileRevalidateSeconds: 0,
            persistLongTerm: false,
          });
          // Backfill L2 KV for fast subsequent reads
          if (this.kv && Date.now() < entry.expiresAtMs) {
            const putPromise = this.kv
              .put(key, JSON.stringify(entry), { expirationTtl: Math.max(60, remainingSec) })
              .catch(() => {});
            if (this.waitUntil) this.waitUntil(putPromise);
          }
          return entry;
        }
      } catch {
        // Ignore if table not yet migrated
      }
    }

    return memHit;
  }

  async set<T>(key: string, value: T, policy: CachePolicy): Promise<void> {
    const now = Date.now();
    const entry: CacheEntry<T> = {
      value,
      storedAtMs: now,
      expiresAtMs: now + policy.ttlSeconds * 1000,
      tier: policy.tier,
    };

    await this.l1.set(key, value, policy);

    // KV requires minimum expirationTtl of 60 seconds; we store exact expiresAtMs inside the JSON envelope
    // so short 6-15s live TTLs are enforced accurately while still retaining SWR payload in KV.
    const kvTtl = Math.max(60, policy.ttlSeconds + policy.staleWhileRevalidateSeconds);
    const persistWork = async () => {
      const tasks: Array<Promise<unknown>> = [];
      if (this.kv) {
        tasks.push(this.kv.put(key, JSON.stringify(entry), { expirationTtl: kvTtl }).catch(() => {}));
      }
      if (this.db && policy.persistLongTerm) {
        const serialized = JSON.stringify(value);
        // Cloudflare D1 enforces a 1 MB max row size; keep larger blobs in L1 + KV only
        if (serialized.length < 850_000) {
          tasks.push(
            this.db
              .prepare(
                `INSERT OR REPLACE INTO f1_cache_entries
                   (cache_key, tier, payload_json, stored_at_ms, expires_at_ms)
                 VALUES (?, ?, ?, ?, ?)`
              )
              .bind(key, policy.tier, serialized, now, entry.expiresAtMs)
              .run()
              .catch(() => {})
          );
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    };

    if (this.waitUntil) {
      this.waitUntil(persistWork());
    } else {
      await persistWork();
    }
  }

  async delete(key: string): Promise<void> {
    await this.l1.delete(key);
    if (this.kv) {
      await this.kv.delete(key).catch(() => {});
    }
    if (this.db) {
      await this.db.prepare('DELETE FROM f1_cache_entries WHERE cache_key = ?').bind(key).run().catch(() => {});
    }
  }

  async stats(): Promise<{ entryCount: number; persistedLaps: number }> {
    let entryCount = this.l1.size();
    let persistedLaps = 0;

    if (this.db) {
      try {
        const c1 = await this.db
          .prepare('SELECT COUNT(*) as cnt FROM f1_cache_entries')
          .first<{ cnt: number }>();
        const c2 = await this.db
          .prepare('SELECT COUNT(*) as cnt FROM telemetry_laps')
          .first<{ cnt: number }>();
        if (c1) entryCount = Math.max(entryCount, Number(c1.cnt));
        if (c2) persistedLaps = Number(c2.cnt);
      } catch {
        // fallback to L1 stats
      }
    }

    return { entryCount, persistedLaps };
  }
}

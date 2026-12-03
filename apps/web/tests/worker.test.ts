import { describe, expect, it } from 'vitest';
import { CACHE_POLICIES } from '@apextelemetry/core';
import { createWorkerApp } from '../src/worker/app.js';
import { CloudflareMultiTierCache } from '../src/worker/cache.js';
import type { WorkerEnv } from '../src/worker/types.js';

function createMockKv(): KVNamespace {
  const map = new Map<string, string>();
  return {
    get: async (key: string, type?: string) => {
      const val = map.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    put: async (key: string, value: string) => {
      map.set(key, value);
    },
    delete: async (key: string) => {
      map.delete(key);
    },
  } as unknown as KVNamespace;
}

describe('Cloudflare Worker Hono API routes', () => {
  const env: WorkerEnv = {
    ENVIRONMENT: 'test',
    DISABLE_UPSTREAM: 'true',
    F1_CACHE: createMockKv(),
  };

  const app = createWorkerApp();

  it('returns health status and binding metadata', async () => {
    const res = await app.fetch(new Request('http://localhost/api/health'), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; bindings: { kv: boolean } };
    expect(body.status).toBe('ok');
    expect(body.bindings.kv).toBe(true);
  });

  it('serves live/replay snapshot with 20 drivers and weather', async () => {
    const res = await app.fetch(
      new Request('http://localhost/api/live/snapshot?sessionKey=99101&replayLap=42'),
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      currentLap: number;
      timingTower: Array<{ position: number; driverCode: string }>;
      weather: { trackTemperatureC: number };
    };
    expect(body.currentLap).toBe(42);
    expect(body.timingTower).toHaveLength(20);
    expect(body.timingTower[0]?.position).toBe(1);
    expect(typeof body.weather.trackTemperatureC).toBe('number');
  });

  it('serves SSE stream with event: snapshot payload', async () => {
    const res = await app.fetch(new Request('http://localhost/api/live/stream?sessionKey=99101'), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    expect(text).toContain('event: snapshot');
    expect(text).toContain('"timingTower"');
  });

  it('serves telemetry comparison and stint analysis endpoints', async () => {
    const cmpRes = await app.fetch(
      new Request('http://localhost/api/telemetry/compare?sessionKey=99101&driver1=4&driver2=1&lap1=46&lap2=47'),
      env
    );
    expect(cmpRes.status).toBe(200);
    const cmp = (await cmpRes.json()) as {
      driverA: { driverCode: string; points: unknown[] };
      driverB: { driverCode: string; points: unknown[] };
      deltaCurve: unknown[];
    };
    expect(cmp.driverA.driverCode).toBe('NOR');
    expect(cmp.driverB.driverCode).toBe('VER');
    expect(cmp.driverA.points.length).toBeGreaterThan(100);
    expect(cmp.deltaCurve.length).toBe(cmp.driverA.points.length);

    const stintRes = await app.fetch(
      new Request('http://localhost/api/telemetry/stints?sessionKey=99101'),
      env
    );
    expect(stintRes.status).toBe(200);
    const stintBody = (await stintRes.json()) as { stints: unknown[]; allLaps: unknown[] };
    expect(stintBody.stints.length).toBeGreaterThan(10);
    expect(stintBody.allLaps.length).toBeGreaterThan(100);
  });

  it('serves standings, calendar, and circuit metadata endpoints', async () => {
    const standingsRes = await app.fetch(new Request('http://localhost/api/standings/2026'), env);
    expect(standingsRes.status).toBe(200);
    const standings = (await standingsRes.json()) as { drivers: unknown[]; constructors: unknown[] };
    expect(standings.drivers).toHaveLength(20);
    expect(standings.constructors.length).toBeGreaterThanOrEqual(8);

    const calRes = await app.fetch(new Request('http://localhost/api/calendar/2026'), env);
    expect(calRes.status).toBe(200);
    const cal = (await calRes.json()) as { races: unknown[]; nextSession: { raceName: string } | null };
    expect(cal.races).toHaveLength(24);
    expect(cal.nextSession).not.toBeNull();

    const circuitRes = await app.fetch(new Request('http://localhost/api/circuits/silverstone'), env);
    expect(circuitRes.status).toBe(200);
    const circuit = (await circuitRes.json()) as { circuitId: string; svgPath: string };
    expect(circuit.circuitId).toBe('silverstone');
    expect(circuit.svgPath.startsWith('M ')).toBe(true);
  });

  it('persists and reads entries through CloudflareMultiTierCache (KV)', async () => {
    const cache = new CloudflareMultiTierCache(env);
    await cache.set('test:key', { lap: 15, leader: 'NOR' }, CACHE_POLICIES['live-timing']);
    const hit = await cache.get<{ lap: number; leader: string }>('test:key');
    expect(hit?.value).toEqual({ lap: 15, leader: 'NOR' });
    await cache.delete('test:key');
    const afterDelete = await cache.get('test:key');
    expect(afterDelete).toBeNull();
  });

  it('injects deep-link OpenGraph tags for shared telemetry URLs', async () => {
    const envWithAssets: WorkerEnv = {
      ...env,
      ASSETS: {
        fetch: async () =>
          new Response('<html><head><title>KerbMetric</title></head><body></body></html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      } as unknown as Fetcher,
    };

    const res = await app.fetch(
      new Request('http://localhost/?view=telemetry&d1=4&d2=1'),
      envWithAssets
    );
    const html = await res.text();
    expect(html).toContain('Driver #4 vs #1 Telemetry Comparison');
    expect(html).toContain('og:description');
    expect(res.headers.get('X-Robots-Tag')).toBeNull();
  });

  it('blocks search indexing on dev (.workers.dev) environment', async () => {
    const devEnv: WorkerEnv = {
      ...env,
      ENVIRONMENT: 'dev',
      ASSETS: {
        fetch: async () =>
          new Response('<html><head><title>KerbMetric</title></head><body></body></html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      } as unknown as Fetcher,
    };

    const robotsRes = await app.fetch(new Request('https://kerbmetric-dev.workers.dev/robots.txt'), devEnv);
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toContain('Disallow: /');
    expect(robotsRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

    const rootRes = await app.fetch(new Request('https://kerbmetric-dev.workers.dev/'), devEnv);
    expect(rootRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

    const viewRes = await app.fetch(
      new Request('https://kerbmetric-dev.workers.dev/?view=standings'),
      devEnv
    );
    expect(viewRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });
});

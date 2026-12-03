import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  buildReplayCalendar,
  buildReplayLiveSnapshot,
  buildReplayStandings,
  buildReplayStintAnalysis,
  buildReplayTelemetryComparison,
  DEFAULT_PREFERENCES,
  getCircuitMetadata,
  JolpicaAdapter,
  MemoryCacheStore,
  OpenF1Adapter,
  RateLimitedHttpClient,
  REPLAY_SESSIONS,
  type CacheStats,
  type UserPreferences,
} from '@apextelemetry/core';
import { CloudflareMultiTierCache } from './cache.js';
import type { WorkerEnv } from './types.js';

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv }>();
  const isolateL1Cache = new MemoryCacheStore(350);
  // Share token buckets across concurrent Worker requests (e.g. snapshot + stints)
  // so cold-cache loads never burst past OpenF1's 3 req/s free-tier limit.
  const openf1Http = new RateLimitedHttpClient({
    maxRequests: 3,
    windowMs: 1100,
    maxRetries: 3,
    timeoutMs: 10000,
  });
  const jolpicaHttp = new RateLimitedHttpClient({
    maxRequests: 3,
    windowMs: 1050,
    maxRetries: 1,
    maxRetryAfterMs: 900,
    timeoutMs: 8000,
  });

  app.use('/api/*', cors());

  const getWaitUntil = (c: { executionCtx?: { waitUntil?: (p: Promise<unknown>) => void } }) => {
    try {
      const ctx = c.executionCtx;
      if (ctx && typeof ctx.waitUntil === 'function') {
        return (p: Promise<unknown>) => ctx.waitUntil!(p);
      }
    } catch {
      // Hono throws when accessing executionCtx in unit tests without CF runtime
    }
    return undefined;
  };

  // Cloudflare Edge Cache API middleware for read-only API endpoints:
  // serves hot PoP RAM responses in ~10-30ms without touching KV, D1, or upstream APIs.
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    const isCacheableGet =
      c.req.method === 'GET' &&
      (path === '/api/sessions' ||
        path === '/api/live/snapshot' ||
        path === '/api/telemetry/stints' ||
        path === '/api/telemetry/compare' ||
        path.startsWith('/api/standings/') ||
        path.startsWith('/api/calendar/'));

    const edgeCache =
      isCacheableGet && typeof caches !== 'undefined'
        ? (caches as unknown as { default?: Cache }).default
        : undefined;

    if (!edgeCache) {
      await next();
      return;
    }

    const cacheKey = new Request(c.req.url, { method: 'GET' });
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        return hit;
      }
    } catch {
      // Ignore edge cache lookup error in local dev
    }

    await next();

    const cc = c.res.headers.get('Cache-Control') ?? '';
    const isFallback = Boolean(c.res.headers.get('X-Apex-Fallback-Reason'));
    if (c.res.ok && !isFallback && cc.includes('max-age=') && !cc.includes('max-age=6')) {
      const toStore = c.res.clone();
      const putPromise = edgeCache.put(cacheKey, toStore).catch(() => {});
      const waitUntil = getWaitUntil(c);
      if (waitUntil) waitUntil(putPromise);
    }
  });

  const makeAdapters = (env: WorkerEnv, waitUntil?: (p: Promise<unknown>) => void) => {
    const cache = new CloudflareMultiTierCache(env, isolateL1Cache, waitUntil);
    return {
      cache,
      openf1: new OpenF1Adapter({ cache, http: openf1Http }),
      jolpica: new JolpicaAdapter({ cache, http: jolpicaHttp }),
    };
  };

  app.get('/api/health', (c) => {
    return c.json({
      service: 'KerbMetric Edge Worker',
      status: 'ok',
      environment: c.env?.ENVIRONMENT ?? 'development',
      bindings: {
        kv: Boolean(c.env?.F1_CACHE),
        d1: Boolean(c.env?.F1_DB),
        durableObject: Boolean(c.env?.LIVE_SESSION_HUB),
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/sessions', async (c) => {
    const yearParam = c.req.query('year');
    const year = yearParam ? Number(yearParam) : new Date().getUTCFullYear();
    if (c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { openf1 } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        const liveSessions = await openf1.getLatestSessions(year);
        const now = Date.now();
        // Keep started Race, Qualifying, and Sprint sessions (most recent first)
        const started = liveSessions
          .filter(
            (s) =>
              Date.parse(s.dateStart) <= now &&
              (s.sessionType === 'Race' || s.sessionType === 'Qualifying' || s.sessionName.includes('Sprint'))
          )
          .sort((a, b) => b.dateStart.localeCompare(a.dateStart));

        if (started.length > 0) {
          c.header('Cache-Control', 'public, max-age=300');
          return c.json(started);
        }
      } catch {
        // Fallback to replay sessions
      }
    }
    return c.json(REPLAY_SESSIONS);
  });

  app.get('/api/live/snapshot', async (c) => {
    const sessionKeyParam = c.req.query('sessionKey');
    const replayLapParam = c.req.query('replayLap');
    const sessionKey = sessionKeyParam ? Number(sessionKeyParam) : undefined;
    const replayLap = replayLapParam ? Number(replayLapParam) : undefined;

    // Explicit synthetic replay sessions (99100..99199)
    if (sessionKey && sessionKey >= 99100 && sessionKey <= 99199) {
      const snap = buildReplayLiveSnapshot(replayLap ?? 38, sessionKey);
      c.header('Cache-Control', 'public, max-age=5');
      return c.json(snap);
    }

    if (c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { cache, openf1 } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        const snapCacheKey = sessionKey
          ? `openf1:snapshot:v1:${sessionKey}:${replayLap ?? 'final'}`
          : null;
        if (snapCacheKey) {
          const cachedSnap = await cache.get<ReturnType<typeof buildReplayLiveSnapshot>>(snapCacheKey);
          if (cachedSnap && Date.now() < cachedSnap.expiresAtMs && cachedSnap.value.timingTower.length > 0) {
            c.header('Cache-Control', 'public, max-age=300');
            return c.json(cachedSnap.value);
          }
        }
        const snap = await openf1.getLatestLiveSnapshot(sessionKey, replayLap);
        if (snap && snap.timingTower.length > 0) {
          if (snapCacheKey && snap.mode !== 'live' && snap.weather.available !== false) {
            await cache.set(snapCacheKey, snap, {
              tier: 'historical-season',
              ttlSeconds: 86400,
              staleWhileRevalidateSeconds: 86400 * 7,
              persistLongTerm: false,
            });
          }
          c.header('Cache-Control', snap.mode === 'live' ? 'public, max-age=6' : 'public, max-age=300');
          return c.json(snap);
        }
      } catch (err) {
        c.header('X-Apex-Fallback-Reason', err instanceof Error ? err.message.slice(0, 120) : 'upstream-error');
      }
    }

    return c.json(buildReplayLiveSnapshot(replayLap ?? 38, 99101));
  });

  app.get('/api/live/stream', async (c) => {
    const sessionKey = c.req.query('sessionKey');

    // Delegate to LiveSessionHub Durable Object when bound on Cloudflare Workers
    if (c.env?.LIVE_SESSION_HUB) {
      const hubId = c.env.LIVE_SESSION_HUB.idFromName(sessionKey ? `session-${sessionKey}` : 'global-live');
      const stub = c.env.LIVE_SESSION_HUB.get(hubId);
      return stub.fetch(c.req.raw);
    }

    // Fallback single-shot SSE stream for local/test environments without DO binding
    const encoder = new TextEncoder();
    const snapshot = buildReplayLiveSnapshot(38, sessionKey ? Number(sessionKey) : 99101);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`));
        controller.close();
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  });

  app.get('/api/telemetry/compare', async (c) => {
    const rawSk = Number(c.req.query('sessionKey') ?? '0');
    const sessionKey = rawSk > 0 ? rawSk : undefined;
    const rawD1 = Number(c.req.query('driver1') ?? '0');
    const rawD2 = Number(c.req.query('driver2') ?? '0');
    const driver1 = rawD1 > 0 ? rawD1 : undefined;
    const driver2 = rawD2 > 0 ? rawD2 : undefined;
    const lap1 = c.req.query('lap1') ? Number(c.req.query('lap1')) : undefined;
    const lap2 = c.req.query('lap2') ? Number(c.req.query('lap2')) : undefined;

    const isSyntheticReplay = sessionKey !== undefined && sessionKey >= 99100 && sessionKey <= 99199;

    if (!isSyntheticReplay && c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { openf1 } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        const cmp = await openf1.getTelemetryComparison({ sessionKey, driver1, driver2, lap1, lap2 });
        if (cmp) {
          c.header('Cache-Control', 'public, max-age=3600');
          return c.json(cmp);
        }
      } catch {
        // Fallback to replay telemetry synthesizer
      }
    }

    c.header('Cache-Control', 'public, max-age=300');
    return c.json(
      buildReplayTelemetryComparison({
        sessionKey: sessionKey ?? 99101,
        driver1: driver1 ?? 4,
        driver2: driver2 ?? 1,
        lap1,
        lap2,
      })
    );
  });

  app.get('/api/telemetry/stints', async (c) => {
    const rawSk = Number(c.req.query('sessionKey') ?? '0');
    const isSyntheticReplay = rawSk >= 99100 && rawSk <= 99199;

    if (!isSyntheticReplay && c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { cache, openf1 } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        let targetKey = rawSk > 0 ? rawSk : undefined;
        if (!targetKey) {
          const sessions = await openf1.getLatestSessions();
          const now = Date.now();
          targetKey = sessions
            .filter((s) => Date.parse(s.dateStart) <= now && s.sessionType === 'Race')
            .sort((a, b) => b.dateStart.localeCompare(a.dateStart))[0]?.sessionKey;
        }
        if (targetKey) {
          const stintsKey = `openf1:stints:computed:v1:${targetKey}`;
          const cachedStints = await cache.get<ReturnType<typeof buildReplayStintAnalysis>>(stintsKey);
          if (cachedStints && Date.now() < cachedStints.expiresAtMs && cachedStints.value.stints.length > 0) {
            c.header('Cache-Control', 'public, max-age=3600');
            return c.json(cachedStints.value);
          }
          const analysis = await openf1.getStintAnalysis(targetKey);
          if (analysis) {
            await cache.set(stintsKey, analysis, {
              tier: 'historical-season',
              ttlSeconds: 86400,
              staleWhileRevalidateSeconds: 86400 * 7,
              persistLongTerm: false,
            });
            c.header('Cache-Control', 'public, max-age=3600');
            return c.json(analysis);
          }
        }
      } catch {
        // Fallback to replay stints
      }
    }

    return c.json(buildReplayStintAnalysis(rawSk > 0 ? rawSk : 99101));
  });

  app.get('/api/standings/:season', async (c) => {
    const season = Number(c.req.param('season')) || 2026;
    const lite = c.req.query('lite') === '1';
    const isHistorical = season < new Date().getUTCFullYear();

    if (c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { cache, jolpica } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        const computedKey = `jolpica:standings:computed:v2:${season}`;
        const cached = await cache.get<ReturnType<typeof buildReplayStandings>>(computedKey);
        if (cached && Date.now() < cached.expiresAtMs && cached.value.drivers.length > 0) {
          c.header('Cache-Control', isHistorical ? 'public, max-age=86400' : 'public, max-age=600');
          return c.json(cached.value);
        }
        const standings = await jolpica.getStandings(season, { includeResults: !lite });
        if (standings.drivers.length > 0) {
          const hasFullDetails = (standings.roundResults?.length ?? 0) > 0;
          if (!lite || hasFullDetails) {
            await cache.set(computedKey, standings, {
              tier: isHistorical && hasFullDetails ? 'historical-season' : 'schedule',
              ttlSeconds: isHistorical && hasFullDetails ? 86400 * 7 : hasFullDetails ? 600 : 120,
              staleWhileRevalidateSeconds: 86400,
              persistLongTerm: isHistorical && hasFullDetails,
            });
          }
          c.header(
            'Cache-Control',
            lite ? 'public, max-age=120' : isHistorical ? 'public, max-age=86400' : 'public, max-age=600'
          );
          return c.json(standings);
        }
      } catch (err) {
        c.header('X-Apex-Fallback-Reason', err instanceof Error ? err.message.slice(0, 120) : 'jolpica-error');
      }
    }

    return c.json(buildReplayStandings(season));
  });

  app.get('/api/calendar/:season', async (c) => {
    const season = Number(c.req.param('season')) || 2026;
    const isHistorical = season < new Date().getUTCFullYear();

    if (c.env?.DISABLE_UPSTREAM !== 'true') {
      try {
        const { cache, jolpica } = makeAdapters(c.env ?? {}, getWaitUntil(c));
        const computedKey = `jolpica:calendar:computed:v2:${season}`;
        const cached = await cache.get<ReturnType<typeof buildReplayCalendar>>(computedKey);
        if (cached && Date.now() < cached.expiresAtMs && cached.value.races.length > 0) {
          c.header('Cache-Control', isHistorical ? 'public, max-age=86400' : 'public, max-age=3600');
          return c.json(cached.value);
        }
        const cal = await jolpica.getCalendar(season);
        if (cal.races.length > 0) {
          await cache.set(computedKey, cal, {
            tier: isHistorical ? 'historical-season' : 'schedule',
            ttlSeconds: isHistorical ? 86400 * 7 : 3600,
            staleWhileRevalidateSeconds: 86400,
            persistLongTerm: isHistorical,
          });
          c.header('Cache-Control', isHistorical ? 'public, max-age=86400' : 'public, max-age=3600');
          return c.json(cal);
        }
      } catch (err) {
        c.header('X-Apex-Fallback-Reason', err instanceof Error ? err.message.slice(0, 120) : 'jolpica-error');
      }
    }

    return c.json(buildReplayCalendar(season));
  });

  app.get('/api/circuits/:circuitId', (c) => {
    const circuitId = c.req.param('circuitId');
    c.header('Cache-Control', 'public, max-age=86400');
    return c.json(getCircuitMetadata(circuitId));
  });

  app.get('/api/cache/stats', async (c) => {
    const { cache } = makeAdapters(c.env ?? {});
    const { entryCount, persistedLaps } = await cache.stats();
    const payload: CacheStats = {
      backend: 'cloudflare-kv-d1',
      entryCount,
      persistedLaps,
      lastUpdatedAt: new Date().toISOString(),
    };
    return c.json(payload);
  });

  app.get('/api/preferences', async (c) => {
    const userId = c.req.header('x-apex-user') ?? 'default';
    if (c.env?.F1_DB) {
      try {
        const row = await c.env.F1_DB.prepare(
          'SELECT preferences_json FROM user_preferences WHERE user_id = ?'
        )
          .bind(userId)
          .first<{ preferences_json: string }>();
        if (row) {
          return c.json(JSON.parse(row.preferences_json) as UserPreferences);
        }
      } catch {
        // Ignore if table not initialized
      }
    }
    return c.json(DEFAULT_PREFERENCES);
  });

  app.put('/api/preferences', async (c) => {
    const userId = c.req.header('x-apex-user') ?? 'default';
    const prefs = (await c.req.json()) as UserPreferences;
    if (c.env?.F1_DB) {
      try {
        await c.env.F1_DB.prepare(
          `INSERT OR REPLACE INTO user_preferences (user_id, preferences_json, updated_at_ms)
           VALUES (?, ?, ?)`
        )
          .bind(userId, JSON.stringify(prefs), Date.now())
          .run();
      } catch {
        // Ignore if table not initialized
      }
    }
    return c.json({ saved: true, preferences: prefs });
  });

  // Prevent search engines from indexing the dev .workers.dev deployment
  app.get('/robots.txt', async (c) => {
    if (c.env?.ENVIRONMENT === 'dev') {
      return c.text('User-agent: *\nDisallow: /\n', 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      });
    }
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('User-agent: *\nAllow: /\n', 200);
  });

  // Edge SPA fallback with dynamic per-view SEO, OpenGraph, and Twitter Card metadata
  app.get('*', async (c) => {
    if (!c.env?.ASSETS) {
      return c.text('KerbMetric API Worker running. Build frontend assets for SPA serving.', 200);
    }

    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    const contentType = assetResponse.headers.get('content-type') ?? '';
    const view = c.req.query('view');
    const isDevEnv = c.env?.ENVIRONMENT === 'dev';

    if (
      contentType.includes('text/html') &&
      (view === 'telemetry' || view === 'standings' || view === 'calendar' || view === 'live')
    ) {
      const origin = new URL(c.req.url).origin;
      let title = 'KerbMetric — Formula 1 Timing Replay, Telemetry & Championship Suite';
      let desc =
        'Interactive Formula 1 pit-wall analytics suite with lap-by-lap race replay timing tower, telemetry lap comparison, tire degradation curves, and 1950–2026 championship archive.';
      let canonical = `${origin}/?view=${view}`;

      if (view === 'telemetry') {
        const d1 = c.req.query('d1');
        const d2 = c.req.query('d2');
        if (d1 && d2 && d1 !== '0' && d2 !== '0') {
          title = `KerbMetric — Driver #${d1} vs #${d2} Telemetry Comparison`;
          desc = `Interactive Formula 1 speed trace, delta-time curve, throttle/brake, gear, DRS, and tire stint comparison for cars #${d1} and #${d2}.`;
        } else {
          title = 'KerbMetric — F1 Telemetry Studio & Lap Comparison';
          desc = 'Compare Formula 1 driver speed traces, delta-time curves, braking zones, circuit dominance heatmaps, and tire degradation slopes.';
        }
      } else if (view === 'standings') {
        title = 'KerbMetric — Formula 1 Championship Hub (1950–2026 WDC & WCC)';
        desc = 'Explore all 77 Formula 1 seasons (1950–2026) with WDC & WCC tables, teammate head-to-head matrices, race classifications, and a What-If title simulator.';
      } else if (view === 'calendar') {
        title = 'KerbMetric — Formula 1 Race Schedule & GPS Circuit Explorer';
        desc = 'Browse Formula 1 Grand Prix calendars from 1950 to 2026 with next-session countdowns, local/UTC timetables, and real GPS-projected circuit profiles.';
      } else if (view === 'live') {
        title = 'KerbMetric — Formula 1 Command Center & Race Replay Timing Tower';
        desc = 'Lap-by-lap Formula 1 race replay timing tower for completed sessions with sector splits, mini-sectors, SVG track map, track weather telemetry, and Tyre Strategy Gantt.';
      }

      const upsertTag = (doc: string, pattern: RegExp, tag: string) =>
        pattern.test(doc) ? doc.replace(pattern, tag) : doc.replace('</head>', `${tag}</head>`);

      let enriched = await assetResponse.text();
      enriched = enriched.replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`);
      enriched = upsertTag(
        enriched,
        /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
        `<meta name="description" content="${desc}" />`
      );
      enriched = upsertTag(
        enriched,
        /<link\s+rel="canonical"\s+href="[^"]*"\s*\/>/,
        `<link rel="canonical" href="${canonical}" />`
      );
      enriched = upsertTag(
        enriched,
        /<meta\s+property="og:url"\s+content="[^"]*"\s*\/>/,
        `<meta property="og:url" content="${canonical}" />`
      );
      enriched = upsertTag(
        enriched,
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
        `<meta property="og:title" content="${title}" />`
      );
      enriched = upsertTag(
        enriched,
        /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
        `<meta property="og:description" content="${desc}" />`
      );
      enriched = upsertTag(
        enriched,
        /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
        `<meta name="twitter:title" content="${title}" />`
      );
      enriched = upsertTag(
        enriched,
        /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
        `<meta name="twitter:description" content="${desc}" />`
      );

      const headers = new Headers(assetResponse.headers);
      if (isDevEnv) {
        headers.set('X-Robots-Tag', 'noindex, nofollow');
      }

      return new Response(enriched, {
        status: assetResponse.status,
        headers,
      });
    }

    if (isDevEnv) {
      const headers = new Headers(assetResponse.headers);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        headers,
      });
    }

    return assetResponse;
  });

  return app;
}

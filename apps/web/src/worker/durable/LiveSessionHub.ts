import {
  buildReplayLiveSnapshot,
  OpenF1Adapter,
  type LiveSessionSnapshot,
} from '@apextelemetry/core';
import type { WorkerEnv } from '../types.js';

interface Subscriber {
  writer: WritableStreamDefaultWriter<Uint8Array>;
  sessionKey?: number;
}

/**
 * Durable Object that coordinates single-flight OpenF1 live polling and
 * fans out Server-Sent Events (SSE) snapshots to all connected web clients,
 * preventing upstream rate-limit exhaustion under concurrent load.
 */
export class LiveSessionHub implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly env: WorkerEnv;
  private readonly openf1 = new OpenF1Adapter();
  private readonly subscribers = new Set<Subscriber>();
  private readonly encoder = new TextEncoder();
  private lastSnapshot: LiveSessionSnapshot | null = null;
  private replayLapCursor = 36;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(state: DurableObjectState, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const sessionKeyParam = url.searchParams.get('sessionKey');
    const sessionKey = sessionKeyParam ? Number(sessionKeyParam) : undefined;

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const subscriber: Subscriber = { writer, sessionKey };
    this.subscribers.add(subscriber);

    // Send initial snapshot immediately
    const initial = await this.fetchFreshSnapshot(sessionKey);
    await this.pushEvent(subscriber, 'snapshot', initial);

    this.ensurePolling();

    // Clean up when client disconnects
    request.signal?.addEventListener('abort', () => {
      this.subscribers.delete(subscriber);
      writer.close().catch(() => {});
      if (this.subscribers.size === 0 && this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
    });

    return new Response(readable, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Apex-Hub': this.state.id.toString().slice(0, 12),
      },
    });
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    const intervalMs = Math.max(4000, Number(this.env.LIVE_POLL_INTERVAL_MS ?? '6000'));
    this.pollTimer = setInterval(() => {
      void this.broadcastTick();
    }, intervalMs);
  }

  private async broadcastTick(): Promise<void> {
    if (this.subscribers.size === 0) return;
    const firstSub = this.subscribers.values().next().value;
    const snapshot = await this.fetchFreshSnapshot(firstSub?.sessionKey);

    for (const sub of [...this.subscribers]) {
      try {
        await this.pushEvent(sub, 'snapshot', snapshot);
      } catch {
        this.subscribers.delete(sub);
      }
    }
  }

  private async fetchFreshSnapshot(sessionKey?: number): Promise<LiveSessionSnapshot> {
    if (this.env.DISABLE_UPSTREAM !== 'true') {
      try {
        const live = await this.openf1.getLatestLiveSnapshot(sessionKey);
        if (live && live.mode === 'live' && live.timingTower.length > 0) {
          this.lastSnapshot = live;
          return live;
        }
      } catch {
        // Fall through to simulated replay stream
      }
    }

    this.replayLapCursor = this.replayLapCursor >= 52 ? 1 : this.replayLapCursor + 1;
    this.lastSnapshot = buildReplayLiveSnapshot(this.replayLapCursor, sessionKey ?? 99101);
    return this.lastSnapshot;
  }

  private async pushEvent(sub: Subscriber, eventName: string, payload: unknown): Promise<void> {
    const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    await sub.writer.write(this.encoder.encode(chunk));
  }
}

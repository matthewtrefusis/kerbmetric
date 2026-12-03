/**
 * Rate-limited HTTP client with token-bucket throttling, retries,
 * Retry-After handling, and request timeouts for OpenF1 & Jolpica-F1.
 */

export interface RateLimitConfig {
  /** Max requests allowed per windowMs */
  maxRequests: number;
  /** Sliding window length in ms */
  windowMs: number;
  /** Max automatic retries on 429 / 5xx */
  maxRetries?: number;
  /** Max Retry-After wait in ms; longer 429 windows fail fast instead of stalling */
  maxRetryAfterMs?: number;
  /** Request timeout in ms */
  timeoutMs?: number;
  /** Custom fetch implementation for testing or Worker bindings */
  fetchFn?: typeof fetch;
}

export class RateLimitError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = 'RateLimitError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export class RateLimitedHttpClient {
  private readonly timestamps: number[] = [];
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxRetries: number;
  private readonly maxRetryAfterMs: number;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: RateLimitConfig) {
    this.maxRequests = config.maxRequests;
    this.windowMs = config.windowMs;
    this.maxRetries = config.maxRetries ?? 2;
    this.maxRetryAfterMs = config.maxRetryAfterMs ?? 2000;
    this.timeoutMs = config.timeoutMs ?? 8000;
    this.fetchFn = config.fetchFn ?? ((input, init) => fetch(input, init));
  }

  private async acquireSlot(): Promise<void> {
    while (true) {
      const now = Date.now();
      while (this.timestamps.length > 0 && now - (this.timestamps[0] ?? 0) >= this.windowMs) {
        this.timestamps.shift();
      }
      if (this.timestamps.length < this.maxRequests) {
        this.timestamps.push(now);
        return;
      }
      const earliest = this.timestamps[0] ?? now;
      const waitMs = Math.max(25, this.windowMs - (now - earliest) + 10);
      await sleep(waitMs);
    }
  }

  async getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
    let attempt = 0;

    while (true) {
      await this.acquireSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const isBrowser = typeof window !== 'undefined';
        const reqHeaders: Record<string, string> = isBrowser
          ? { Accept: 'application/json', ...headers }
          : { Accept: 'application/json', 'User-Agent': 'ApexTelemetry/1.0', ...headers };

        const response = await this.fetchFn(url, {
          method: 'GET',
          headers: reqHeaders,
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (response.ok) {
          return (await response.json()) as T;
        }

        const retryAfterHeader = response.headers.get('Retry-After');
        const retryAfterMs = parseRetryAfterMs(retryAfterHeader);

        // If upstream explicitly tells us to wait longer than maxRetryAfterMs (e.g. IP quota ban),
        // fail fast so the caller can immediately use cache or direct browser fallback.
        const retryWindowTooLong =
          response.status === 429 &&
          retryAfterMs !== undefined &&
          retryAfterMs > this.maxRetryAfterMs;

        if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries && !retryWindowTooLong) {
          attempt += 1;
          const backoffMs = Math.min(
            this.maxRetryAfterMs,
            retryAfterMs ?? 350 * 2 ** attempt
          );
          await sleep(backoffMs);
          continue;
        }

        throw new RateLimitError(
          `HTTP ${response.status} from ${url}`,
          response.status,
          retryAfterMs
        );
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof RateLimitError) {
          throw err;
        }
        if (attempt < this.maxRetries) {
          attempt += 1;
          await sleep(300 * attempt);
          continue;
        }
        throw err;
      }
    }
  }
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

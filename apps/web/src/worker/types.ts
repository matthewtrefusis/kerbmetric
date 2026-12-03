export interface WorkerEnv {
  F1_CACHE?: KVNamespace;
  F1_DB?: D1Database;
  LIVE_SESSION_HUB?: DurableObjectNamespace;
  ASSETS?: Fetcher;
  ENVIRONMENT?: string;
  LIVE_POLL_INTERVAL_MS?: string;
  DISABLE_UPSTREAM?: string;
}

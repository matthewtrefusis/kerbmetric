-- Cloudflare D1 initial schema for ApexTelemetry
-- Stores immutable historical seasons, telemetry laps, and edge user preferences.

CREATE TABLE IF NOT EXISTS f1_cache_entries (
  cache_key TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  stored_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_f1_cache_tier ON f1_cache_entries(tier);
CREATE INDEX IF NOT EXISTS idx_f1_cache_expires ON f1_cache_entries(expires_at_ms);

CREATE TABLE IF NOT EXISTS telemetry_laps (
  session_key INTEGER NOT NULL,
  driver_number INTEGER NOT NULL,
  lap_number INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  stored_at_ms INTEGER NOT NULL,
  PRIMARY KEY (session_key, driver_number, lap_number)
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  preferences_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

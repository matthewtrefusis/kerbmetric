use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};
use thiserror::Error;

use crate::models::{CacheStats, SessionReminder};

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Storage lock poisoned")]
    LockPoisoned,
}

pub type StorageResult<T> = Result<T, StorageError>;

#[derive(Debug, Clone)]
pub struct CachedPayload<T> {
    pub value: T,
    pub stored_at_ms: i64,
    pub expires_at_ms: i64,
    pub is_expired: bool,
}

/// High-performance local SQLite store for offline historical F1 data,
/// telemetry laps, API response caching, and session reminders.
pub struct SqliteTelemetryStore {
    conn: Mutex<Connection>,
    path: Option<PathBuf>,
}

impl SqliteTelemetryStore {
    pub fn open<P: AsRef<Path>>(path: P) -> StorageResult<Self> {
        let p = path.as_ref().to_path_buf();
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(&p)?;
        let store = Self {
            conn: Mutex::new(conn),
            path: Some(p),
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> StorageResult<Self> {
        let conn = Connection::open_in_memory()?;
        let store = Self {
            conn: Mutex::new(conn),
            path: None,
        };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS api_cache (
                cache_key TEXT PRIMARY KEY,
                tier TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                stored_at_ms INTEGER NOT NULL,
                expires_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_api_cache_tier ON api_cache(tier);

            CREATE TABLE IF NOT EXISTS telemetry_laps (
                session_key INTEGER NOT NULL,
                driver_number INTEGER NOT NULL,
                lap_number INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                stored_at_ms INTEGER NOT NULL,
                PRIMARY KEY (session_key, driver_number, lap_number)
            );

            CREATE TABLE IF NOT EXISTS session_reminders (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                start_iso TEXT NOT NULL,
                minutes_before INTEGER NOT NULL,
                fired INTEGER NOT NULL DEFAULT 0
            );
            ",
        )?;
        Ok(())
    }

    pub fn get_cache<T: DeserializeOwned>(&self, key: &str) -> StorageResult<Option<CachedPayload<T>>> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let row = conn
            .query_row(
                "SELECT payload_json, stored_at_ms, expires_at_ms FROM api_cache WHERE cache_key = ?1",
                params![key],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)),
            )
            .optional()?;

        if let Some((json, stored_at_ms, expires_at_ms)) = row {
            let value: T = serde_json::from_str(&json)?;
            let now_ms = Utc::now().timestamp_millis();
            Ok(Some(CachedPayload {
                value,
                stored_at_ms,
                expires_at_ms,
                is_expired: now_ms >= expires_at_ms,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn set_cache<T: Serialize>(&self, key: &str, tier: &str, value: &T, ttl_seconds: i64) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let now_ms = Utc::now().timestamp_millis();
        let expires_at_ms = now_ms + ttl_seconds * 1000;
        let json = serde_json::to_string(value)?;

        conn.execute(
            "INSERT OR REPLACE INTO api_cache (cache_key, tier, payload_json, stored_at_ms, expires_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![key, tier, json, now_ms, expires_at_ms],
        )?;
        Ok(())
    }

    pub fn save_telemetry_lap<T: Serialize>(
        &self,
        session_key: i64,
        driver_number: i32,
        lap_number: i32,
        payload: &T,
    ) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let now_ms = Utc::now().timestamp_millis();
        let json = serde_json::to_string(payload)?;
        conn.execute(
            "INSERT OR REPLACE INTO telemetry_laps (session_key, driver_number, lap_number, payload_json, stored_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![session_key, driver_number, lap_number, json, now_ms],
        )?;
        Ok(())
    }

    pub fn get_telemetry_lap<T: DeserializeOwned>(
        &self,
        session_key: i64,
        driver_number: i32,
        lap_number: i32,
    ) -> StorageResult<Option<T>> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT payload_json FROM telemetry_laps WHERE session_key = ?1 AND driver_number = ?2 AND lap_number = ?3",
                params![session_key, driver_number, lap_number],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(Some(serde_json::from_str(&json)?)),
            None => Ok(None),
        }
    }

    pub fn upsert_reminder(&self, reminder: &SessionReminder) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT OR REPLACE INTO session_reminders (id, title, start_iso, minutes_before, fired)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                reminder.id,
                reminder.title,
                reminder.start_iso,
                reminder.minutes_before,
                if reminder.fired { 1 } else { 0 }
            ],
        )?;
        Ok(())
    }

    pub fn due_reminders(&self, now_iso: &str) -> StorageResult<Vec<SessionReminder>> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, title, start_iso, minutes_before, fired FROM session_reminders WHERE fired = 0",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SessionReminder {
                id: r.get(0)?,
                title: r.get(1)?,
                start_iso: r.get(2)?,
                minutes_before: r.get(3)?,
                fired: r.get::<_, i32>(4)? != 0,
            })
        })?;

        let now = chrono::DateTime::parse_from_rfc3339(now_iso)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        let mut due = Vec::new();
        for item in rows {
            let rem = item?;
            if let Ok(start) = chrono::DateTime::parse_from_rfc3339(&rem.start_iso) {
                let trigger_at = start.with_timezone(&Utc) - chrono::Duration::minutes(rem.minutes_before);
                if now >= trigger_at && now <= start.with_timezone(&Utc) + chrono::Duration::minutes(15) {
                    due.push(rem);
                }
            }
        }
        Ok(due)
    }

    pub fn mark_reminder_fired(&self, id: &str) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("UPDATE session_reminders SET fired = 1 WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn clear_cache(&self) -> StorageResult<()> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("DELETE FROM api_cache", [])?;
        conn.execute("DELETE FROM telemetry_laps", [])?;
        Ok(())
    }

    pub fn stats(&self) -> StorageResult<CacheStats> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let entry_count: i64 = conn.query_row("SELECT COUNT(*) FROM api_cache", [], |r| r.get(0))?;
        let persisted_laps: i64 =
            conn.query_row("SELECT COUNT(*) FROM telemetry_laps", [], |r| r.get(0))?;
        let latest_ms: Option<i64> =
            conn.query_row("SELECT MAX(stored_at_ms) FROM api_cache", [], |r| r.get(0))?;

        let db_size_bytes = self
            .path
            .as_ref()
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| m.len());

        let last_updated_at = latest_ms.and_then(|ms| {
            chrono::DateTime::from_timestamp_millis(ms).map(|dt| dt.to_rfc3339())
        });

        Ok(CacheStats {
            backend: "tauri-sqlite".to_string(),
            entry_count: entry_count as usize,
            persisted_laps: persisted_laps as usize,
            db_size_bytes,
            last_updated_at,
        })
    }
}

use std::sync::Arc;
use std::time::Duration;

use reqwest::Client;
use serde_json::Value;
use thiserror::Error;

use crate::db::{SqliteTelemetryStore, StorageError};
use crate::models::{OpenF1SessionDto, SessionInfoDto};

pub const OPENF1_BASE: &str = "https://api.openf1.org/v1";
pub const JOLPICA_BASE: &str = "https://api.jolpi.ca/ergast/f1";

#[derive(Debug, Error)]
pub enum F1ClientError {
    #[error("HTTP error: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Storage error: {0}")]
    Storage(#[from] StorageError),
    #[error("Upstream returned non-success status {0}")]
    Status(u16),
}

/// Read-through / write-through F1 API client backed by local SQLite.
/// Serves stale cached entries immediately when offline or rate-limited.
pub struct F1DesktopClient {
    http: Client,
    store: Arc<SqliteTelemetryStore>,
}

impl F1DesktopClient {
    pub fn new(store: Arc<SqliteTelemetryStore>) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(7))
            .user_agent("ApexTelemetry-Desktop/1.0")
            .build()
            .expect("reqwest client build");
        Self { http, store }
    }

    pub fn store(&self) -> &Arc<SqliteTelemetryStore> {
        &self.store
    }

    /// Fetches JSON from a URL with SQLite caching and offline stale fallback.
    pub async fn get_cached_json(
        &self,
        cache_key: &str,
        tier: &str,
        ttl_seconds: i64,
        url: &str,
    ) -> Result<Value, F1ClientError> {
        if let Some(cached) = self.store.get_cache::<Value>(cache_key)? {
            if !cached.is_expired {
                return Ok(cached.value);
            }
            // Attempt network refresh; fall back to offline SQLite copy on error
            match self.fetch_raw_json(url).await {
                Ok(fresh) => {
                    let _ = self.store.set_cache(cache_key, tier, &fresh, ttl_seconds);
                    return Ok(fresh);
                }
                Err(_) => return Ok(cached.value),
            }
        }

        let fresh = self.fetch_raw_json(url).await?;
        let _ = self.store.set_cache(cache_key, tier, &fresh, ttl_seconds);
        Ok(fresh)
    }

    async fn fetch_raw_json(&self, url: &str) -> Result<Value, F1ClientError> {
        let resp = self.http.get(url).send().await?;
        if !resp.status().is_success() {
            return Err(F1ClientError::Status(resp.status().as_u16()));
        }
        Ok(resp.json::<Value>().await?)
    }

    pub async fn get_openf1_sessions(&self, year: i32) -> Result<Vec<SessionInfoDto>, F1ClientError> {
        let key = format!("openf1:sessions:{year}");
        let url = format!("{OPENF1_BASE}/sessions?year={year}");
        let val = self.get_cached_json(&key, "schedule", 3600, &url).await?;
        let raw: Vec<OpenF1SessionDto> = serde_json::from_value(val).unwrap_or_default();
        Ok(raw.into_iter().map(SessionInfoDto::from).collect())
    }

    pub async fn get_jolpica_raw(&self, path: &str, season: i32) -> Result<Value, F1ClientError> {
        let current_year = chrono::Utc::now().format("%Y").to_string().parse::<i32>().unwrap_or(2026);
        let ttl = if season < current_year { 86_400 * 30 } else { 3600 };
        let tier = if season < current_year { "historical-season" } else { "schedule" };
        let key = format!("jolpica:{season}:{path}");
        let url = format!("{JOLPICA_BASE}/{season}{path}");
        self.get_cached_json(&key, tier, ttl, &url).await
    }
}

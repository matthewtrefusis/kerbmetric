use std::path::PathBuf;
use std::sync::Arc;

use apex_storage::client::F1DesktopClient;
use apex_storage::models::{CacheStats, SessionInfoDto, SessionReminder, TrayStatusPayload};
use tauri::{AppHandle, Manager, State};

use crate::notifications::send_os_notification;
use crate::tray::refresh_tray;

pub struct AppState {
    pub f1: Arc<F1DesktopClient>,
}

#[tauri::command]
pub async fn get_sessions(
    state: State<'_, AppState>,
    year: Option<i32>,
) -> Result<Vec<SessionInfoDto>, String> {
    let target_year = year.unwrap_or(2026);
    state
        .f1
        .get_openf1_sessions(target_year)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    state.f1.store().stats().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clear_cache(state: State<'_, AppState>) -> Result<(), String> {
    state.f1.store().clear_cache().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_tray_status(
    app: AppHandle,
    status: TrayStatusPayload,
) -> Result<(), String> {
    refresh_tray(&app, &status).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn schedule_session_reminder(
    state: State<'_, AppState>,
    reminder: SessionReminder,
) -> Result<(), String> {
    state
        .f1
        .store()
        .upsert_reminder(&reminder)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn send_native_alert(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    send_os_notification(&app, &title, &body)
}

/// Exports telemetry CSV or JSON directly into the user's Downloads/ApexTelemetry folder.
#[tauri::command]
pub async fn export_telemetry_file(
    app: AppHandle,
    filename: String,
    content: String,
) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();

    let base_dir: PathBuf = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;

    let export_dir = base_dir.join("ApexTelemetry");
    std::fs::create_dir_all(&export_dir).map_err(|e| e.to_string())?;
    let target = export_dir.join(safe_name);
    std::fs::write(&target, content).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

/// Cached proxy commands that read/write SQLite and allow the frontend TauriIpcTransport
/// to degrade seamlessly to deterministic replay when offline or between live races.
#[tauri::command]
pub async fn get_live_snapshot(
    state: State<'_, AppState>,
    session_key: Option<i64>,
    replay_lap: Option<i32>,
) -> Result<serde_json::Value, String> {
    if replay_lap.is_some() || session_key.map(|k| (99100..=99199).contains(&k)).unwrap_or(false) {
        return Err("replay-mode".to_string());
    }
    let key = format!("live:snapshot:{}", session_key.unwrap_or(0));
    if let Ok(Some(cached)) = state.f1.store().get_cache::<serde_json::Value>(&key) {
        if !cached.is_expired {
            return Ok(cached.value);
        }
    }
    Err("no-live-session".to_string())
}

#[tauri::command]
pub async fn get_telemetry_compare(
    state: State<'_, AppState>,
    session_key: i64,
    driver1: i32,
    driver2: i32,
    lap1: Option<i32>,
    lap2: Option<i32>,
) -> Result<serde_json::Value, String> {
    let key = format!(
        "telemetry:cmp:{session_key}:{driver1}:{driver2}:{}:{}",
        lap1.unwrap_or(0),
        lap2.unwrap_or(0)
    );
    if let Ok(Some(cached)) = state.f1.store().get_cache::<serde_json::Value>(&key) {
        return Ok(cached.value);
    }
    Err("replay-fallback".to_string())
}

#[tauri::command]
pub async fn get_stints_analysis(
    state: State<'_, AppState>,
    session_key: i64,
) -> Result<serde_json::Value, String> {
    let key = format!("telemetry:stints:{session_key}");
    if let Ok(Some(cached)) = state.f1.store().get_cache::<serde_json::Value>(&key) {
        return Ok(cached.value);
    }
    Err("replay-fallback".to_string())
}

#[tauri::command]
pub async fn get_standings(
    state: State<'_, AppState>,
    season: i32,
) -> Result<serde_json::Value, String> {
    let key = format!("standings:normalized:{season}");
    if let Ok(Some(cached)) = state.f1.store().get_cache::<serde_json::Value>(&key) {
        if !cached.is_expired {
            return Ok(cached.value);
        }
    }
    // Prefetch raw Jolpica payload into local SQLite for offline durability
    let _ = state.f1.get_jolpica_raw("/driverStandings.json", season).await;
    Err("use-client-replay-fallback".to_string())
}

#[tauri::command]
pub async fn get_calendar(
    state: State<'_, AppState>,
    season: i32,
) -> Result<serde_json::Value, String> {
    let key = format!("calendar:normalized:{season}");
    if let Ok(Some(cached)) = state.f1.store().get_cache::<serde_json::Value>(&key) {
        if !cached.is_expired {
            return Ok(cached.value);
        }
    }
    let _ = state.f1.get_jolpica_raw(".json?limit=30", season).await;
    Err("use-client-replay-fallback".to_string())
}

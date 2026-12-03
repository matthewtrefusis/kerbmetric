use std::sync::Arc;
use std::time::Duration;

use apex_storage::db::SqliteTelemetryStore;
use chrono::Utc;
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

/// Sends a native OS notification immediately (e.g., Red Flag, Safety Car, or reminder confirmation).
pub fn send_os_notification(app: &AppHandle, title: &str, body: &str) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

/// Spawns a background Tokio task checking SQLite every 30 seconds for
/// upcoming F1 sessions within their configured reminder window (default 15 minutes before lights out).
pub fn spawn_reminder_scheduler(app: AppHandle, store: Arc<SqliteTelemetryStore>) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(30));
        loop {
            ticker.tick().await;
            let now_iso = Utc::now().to_rfc3339();
            if let Ok(due_list) = store.due_reminders(&now_iso) {
                for reminder in due_list {
                    let body = format!(
                        "{} starts in {} minutes!",
                        reminder.title, reminder.minutes_before
                    );
                    let _ = send_os_notification(&app, "ApexTelemetry — Lights Out Soon", &body);
                    let _ = store.mark_reminder_fired(&reminder.id);
                }
            }
        }
    });
}

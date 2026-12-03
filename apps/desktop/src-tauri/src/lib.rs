mod commands;
mod notifications;
mod tray;

use std::sync::Arc;

use apex_storage::client::F1DesktopClient;
use apex_storage::db::SqliteTelemetryStore;
use tauri::Manager;

use crate::commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let db_path = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir())
                .join("apextelemetry.db");

            let store = Arc::new(
                SqliteTelemetryStore::open(&db_path)
                    .or_else(|_| SqliteTelemetryStore::open_in_memory())
                    .expect("failed to initialize SQLite telemetry database"),
            );

            let f1 = Arc::new(F1DesktopClient::new(Arc::clone(&store)));
            app.manage(AppState { f1 });

            tray::setup_tray(app.handle())?;
            notifications::spawn_reminder_scheduler(app.handle().clone(), store);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_sessions,
            commands::get_live_snapshot,
            commands::get_telemetry_compare,
            commands::get_stints_analysis,
            commands::get_standings,
            commands::get_calendar,
            commands::get_cache_stats,
            commands::clear_cache,
            commands::update_tray_status,
            commands::schedule_session_reminder,
            commands::send_native_alert,
            commands::export_telemetry_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ApexTelemetry desktop application");
}

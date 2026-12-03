use apex_storage::models::TrayStatusPayload;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager,
};

pub const TRAY_ID: &str = "apex-telemetry-tray";

/// Creates the native system tray mini-widget showing live race leader / track status.
pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let status_item = MenuItem::with_id(app, "tray_status", "ApexTelemetry — Pit Wall Ready", false, None::<&str>)?;
    let open_item = MenuItem::with_id(app, "tray_open", "Open Pit-Wall Window", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit ApexTelemetry", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&status_item, &open_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("ApexTelemetry — Formula 1 Pit-Wall Suite")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_open" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "tray_quit" => {
                app.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

/// Updates the system tray tooltip and status menu item with the live race leader & lap count.
pub fn refresh_tray(app: &AppHandle, status: &TrayStatusPayload) -> tauri::Result<()> {
    let summary = format!("{} · {} · {}", status.leader, status.lap_text, status.track_status);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(&summary));
        let status_item = MenuItem::with_id(app, "tray_status", &summary, false, None::<&str>)?;
        let open_item = MenuItem::with_id(app, "tray_open", "Open Pit-Wall Window", true, None::<&str>)?;
        let quit_item = MenuItem::with_id(app, "tray_quit", "Quit ApexTelemetry", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&status_item, &open_item, &quit_item])?;
        let _ = tray.set_menu(Some(menu));
    }
    Ok(())
}

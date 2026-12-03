pub mod client;
pub mod db;
pub mod models;

#[cfg(test)]
mod tests {
    use super::db::SqliteTelemetryStore;
    use super::models::{OpenF1SessionDto, SessionInfoDto, SessionReminder};
    use serde_json::json;

    #[test]
    fn sqlite_cache_stores_and_reads_entries() {
        let store = SqliteTelemetryStore::open_in_memory().expect("open memory sqlite");
        let payload = json!({ "leader": "NOR", "lap": 42 });
        store
            .set_cache("live:99101", "live-timing", &payload, 10)
            .expect("set cache");

        let hit = store
            .get_cache::<serde_json::Value>("live:99101")
            .expect("get cache")
            .expect("entry exists");

        assert!(!hit.is_expired);
        assert_eq!(hit.value["leader"], "NOR");
        assert_eq!(hit.value["lap"], 42);

        let stats = store.stats().expect("stats");
        assert_eq!(stats.entry_count, 1);
        assert_eq!(stats.backend, "tauri-sqlite");
    }

    #[test]
    fn sqlite_persists_offline_telemetry_laps() {
        let store = SqliteTelemetryStore::open_in_memory().expect("open memory sqlite");
        let lap_points = json!([
            { "distanceM": 0.0, "speedKph": 298.4, "throttlePct": 100.0, "brakePct": 0.0 },
            { "distanceM": 250.0, "speedKph": 324.1, "throttlePct": 100.0, "brakePct": 0.0 }
        ]);
        store
            .save_telemetry_lap(99101, 4, 46, &lap_points)
            .expect("save lap");

        let loaded = store
            .get_telemetry_lap::<serde_json::Value>(99101, 4, 46)
            .expect("load lap")
            .expect("lap exists");
        assert_eq!(loaded.as_array().unwrap().len(), 2);

        let stats = store.stats().expect("stats");
        assert_eq!(stats.persisted_laps, 1);

        store.clear_cache().expect("clear");
        let stats_after = store.stats().expect("stats after");
        assert_eq!(stats_after.persisted_laps, 0);
    }

    #[test]
    fn session_reminders_detect_15_min_window() {
        let store = SqliteTelemetryStore::open_in_memory().expect("open memory sqlite");
        store
            .upsert_reminder(&SessionReminder {
                id: "2026-24-Race".into(),
                title: "Abu Dhabi Grand Prix — Race".into(),
                start_iso: "2026-12-06T13:00:00Z".into(),
                minutes_before: 15,
                fired: false,
            })
            .expect("upsert reminder");

        // 30 minutes before: not due yet
        let not_due = store.due_reminders("2026-12-06T12:30:00Z").expect("due check");
        assert!(not_due.is_empty());

        // 10 minutes before: due!
        let due = store.due_reminders("2026-12-06T12:50:00Z").expect("due check");
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, "2026-24-Race");

        store.mark_reminder_fired("2026-24-Race").expect("mark fired");
        let after_fire = store.due_reminders("2026-12-06T12:55:00Z").expect("due check");
        assert!(after_fire.is_empty());
    }

    #[test]
    fn converts_openf1_session_dto() {
        let raw = OpenF1SessionDto {
            session_key: 9693,
            meeting_key: 1254,
            year: 2025,
            session_name: "Race".into(),
            session_type: "Race".into(),
            circuit_key: 10,
            circuit_short_name: "Albert Park".into(),
            country_name: "Australia".into(),
            country_code: "AUS".into(),
            location: "Melbourne".into(),
            date_start: "2025-03-16T04:00:00Z".into(),
            date_end: "2025-03-16T06:00:00Z".into(),
            gmt_offset: "+11:00".into(),
        };
        let converted: SessionInfoDto = raw.into();
        assert_eq!(converted.circuit_id, "albert_park");
        assert_eq!(converted.session_key, 9693);
    }
}

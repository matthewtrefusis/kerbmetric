use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub backend: String,
    pub entry_count: usize,
    pub persisted_laps: usize,
    pub db_size_bytes: Option<u64>,
    pub last_updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayStatusPayload {
    pub leader: String,
    pub lap_text: String,
    pub track_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionReminder {
    pub id: String,
    pub title: String,
    pub start_iso: String,
    pub minutes_before: i64,
    #[serde(default)]
    pub fired: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenF1SessionDto {
    pub session_key: i64,
    pub meeting_key: i64,
    pub year: i32,
    pub session_name: String,
    pub session_type: String,
    pub circuit_key: i64,
    pub circuit_short_name: String,
    pub country_name: String,
    pub country_code: String,
    pub location: String,
    pub date_start: String,
    pub date_end: String,
    pub gmt_offset: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfoDto {
    pub session_key: i64,
    pub meeting_key: i64,
    pub year: i32,
    pub session_name: String,
    pub session_type: String,
    pub circuit_key: i64,
    pub circuit_id: String,
    pub circuit_short_name: String,
    pub country_name: String,
    pub country_code: String,
    pub location: String,
    pub date_start: String,
    pub date_end: String,
    pub gmt_offset: String,
}

impl From<OpenF1SessionDto> for SessionInfoDto {
    fn from(raw: OpenF1SessionDto) -> Self {
        let circuit_id = raw
            .circuit_short_name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect::<String>()
            .trim_matches('_')
            .to_string();

        Self {
            session_key: raw.session_key,
            meeting_key: raw.meeting_key,
            year: raw.year,
            session_name: raw.session_name,
            session_type: raw.session_type,
            circuit_key: raw.circuit_key,
            circuit_id,
            circuit_short_name: raw.circuit_short_name,
            country_name: raw.country_name,
            country_code: raw.country_code,
            location: raw.location,
            date_start: raw.date_start,
            date_end: raw.date_end,
            gmt_offset: raw.gmt_offset,
        }
    }
}

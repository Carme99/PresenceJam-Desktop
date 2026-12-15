//! Listening-history commands (V6-11): read, clear and export the opt-in
//! local listening-history store.
//!
//! All three are main-window guarded (`commands::require_main_window`) —
//! they read or delete the user's private listening log, and a detached pane
//! has no reason to touch it. Every command offloads its file work to the
//! blocking pool, matching the repo's async-command discipline.

use std::sync::Arc;

use crate::listening_history::{
    export_csv, export_json, listening_history_path, ListeningHistorySnapshot,
    ListeningHistoryStore,
};
use crate::AppState;

/// Log tag prefix for this submodule (AGENTS.md §4).
const CMD: &str = "[CMD.LISTENING_HISTORY]";

/// Export format accepted by [`export_listening_history`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ExportFormat {
    Json,
    Csv,
}

/// Parse the `format` argument for `export_listening_history`:
/// case-insensitive, trimmed `"json"` or `"csv"`. Anything else is a
/// documented error (no dialog is opened here; the caller decides where the
/// returned string goes).
pub(crate) fn parse_export_format(format: &str) -> Result<ExportFormat, String> {
    match format.trim().to_ascii_lowercase().as_str() {
        "json" => Ok(ExportFormat::Json),
        "csv" => Ok(ExportFormat::Csv),
        _ => Err(format!(
            "Unsupported listening history export format '{format}': expected \"json\" or \"csv\""
        )),
    }
}

fn history_config(state: &Arc<AppState>) -> crate::config::HistoryConfig {
    state
        .config
        .get()
        .as_ref()
        .map(|c| c.history.clone())
        .unwrap_or_default()
}

/// Return the listening-history snapshot: entries **newest first**, limited
/// by `limit` when supplied, plus the post-prune total and the current
/// `enabled` flag. Missing/corrupt files load as an empty history; reading
/// works even while capture is disabled.
#[tauri::command]
pub async fn get_listening_history(
    window: tauri::Window,
    state: tauri::State<'_, Arc<AppState>>,
    limit: Option<u32>,
) -> Result<ListeningHistorySnapshot, String> {
    crate::commands::require_main_window(&window)?;
    let cfg = history_config(&state);
    let enabled = cfg.enabled;
    log::debug!("{CMD} get_listening_history: limit={limit:?} enabled={enabled}");
    tauri::async_runtime::spawn_blocking(move || {
        let store = ListeningHistoryStore::new(listening_history_path()?);
        store.snapshot(&cfg, limit, enabled, chrono::Utc::now())
    })
    .await
    .map_err(|e| format!("get_listening_history spawn_blocking panicked: {:?}", e))?
}

/// Remove the listening-history file (atomically; a missing file is a no-op).
/// Works while capture is disabled too, so the user can always clear what is
/// on disk.
#[tauri::command]
pub async fn clear_listening_history(window: tauri::Window) -> Result<(), String> {
    crate::commands::require_main_window(&window)?;
    log::debug!("{CMD} clear_listening_history");
    tauri::async_runtime::spawn_blocking(|| {
        let store = ListeningHistoryStore::new(listening_history_path()?);
        store.clear()
    })
    .await
    .map_err(|e| format!("clear_listening_history spawn_blocking panicked: {:?}", e))?
}

/// Export the stored history as a JSON array or RFC 4180 CSV string
/// (`format` is `"json"` or `"csv"`, case-insensitive). Oldest first, matching
/// storage order. No file dialog is opened here.
#[tauri::command]
pub async fn export_listening_history(
    window: tauri::Window,
    state: tauri::State<'_, Arc<AppState>>,
    format: String,
) -> Result<String, String> {
    crate::commands::require_main_window(&window)?;
    let kind = parse_export_format(&format)?;
    let cfg = history_config(&state);
    log::debug!("{CMD} export_listening_history: format={:?}", kind);
    tauri::async_runtime::spawn_blocking(move || {
        let store = ListeningHistoryStore::new(listening_history_path()?);
        let entries = store.load_pruned(&cfg, chrono::Utc::now())?;
        match kind {
            ExportFormat::Json => export_json(&entries),
            ExportFormat::Csv => Ok(export_csv(&entries)),
        }
    })
    .await
    .map_err(|e| format!("export_listening_history spawn_blocking panicked: {:?}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_format_accepts_json_and_csv_case_insensitively() {
        assert_eq!(parse_export_format("json").unwrap(), ExportFormat::Json);
        assert_eq!(parse_export_format("CSV").unwrap(), ExportFormat::Csv);
        assert_eq!(parse_export_format(" json ").unwrap(), ExportFormat::Json);
    }

    #[test]
    fn export_format_rejects_unknown_values_with_documented_error() {
        let err = parse_export_format("xml").unwrap_err();
        assert!(err.contains("Unsupported listening history export format 'xml'"));
        assert!(err.contains("expected \"json\" or \"csv\""));
    }
}

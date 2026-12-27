use lumetally_core::{now_ms, Frame, HistoryStore};
use serde::Serialize;
use tauri::Manager;

use crate::queries::{build_usage, DashboardQuery, UsageProjection};
use crate::{capture, desktop, filters, require_window, AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Dashboard {
    pub(crate) connected: bool,
    pub(crate) capture_status: capture::CaptureStatus,
    pub(crate) capture_revision: u64,
    pub(crate) frame: Option<Frame>,
    #[serde(flatten)]
    pub(crate) usage: UsageProjection,
    pub(crate) retention_days: u32,
    pub(crate) database_path: String,
    pub(crate) error: Option<String>,
}

#[tauri::command]
// Tauri injects the window/state handles and maps each public IPC field separately.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn get_dashboard(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    range: String,
    since: Option<u64>,
    until: Option<u64>,
    start_time: Option<u64>,
    end_time: Option<u64>,
    filters: Option<filters::TrafficFilters>,
) -> Result<Dashboard, String> {
    require_window(&window, "main")?;
    let capture = desktop::capture_snapshot(window.app_handle())?;
    let monitor = state.monitor.clone();
    let enrichment = state.enrichment.clone();
    let query = DashboardQuery {
        range,
        since,
        until,
        start_time,
        end_time,
        filters: filters.unwrap_or_default(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let (frame, error, database_path) = {
            let monitor = monitor.lock().map_err(|e| e.to_string())?;
            (
                monitor.frame.clone(),
                monitor.error.clone(),
                monitor.database_path.clone(),
            )
        };
        let history = HistoryStore::open_read_only(std::path::Path::new(&database_path))
            .map_err(|e| e.to_string())?;
        let (usage, retention_days) = history
            .snapshot(|history| {
                Ok((
                    build_usage(history, &enrichment, &query, now_ms())?,
                    history.retention_days()?,
                ))
            })
            .map_err(|e| e.to_string())?;
        Ok(Dashboard {
            connected: capture.connected,
            capture_status: capture.capture_status,
            capture_revision: capture.capture_revision,
            frame,
            usage,
            retention_days,
            database_path,
            error,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

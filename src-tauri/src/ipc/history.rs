use lumetally_core::{now_ms, HistoryStore};
use tauri::Manager;

use crate::queries::{build_usage, export_rows, DashboardQuery};
use crate::{desktop, filters, notifications, require_window, AppState};

#[tauri::command]
pub(crate) fn set_retention(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    days: u32,
) -> Result<(), String> {
    require_window(&window, "main")?;
    let result = (|| {
        let mut monitor = state.monitor.lock().map_err(|e| e.to_string())?;
        let previous = monitor
            .history
            .retention_days()
            .map_err(|e| e.to_string())?;
        monitor
            .history
            .set_retention_days(days)
            .map_err(|e| e.to_string())?;
        monitor
            .history
            .prune(now_ms().saturating_sub(u64::from(days) * 86_400_000))
            .map_err(|e| e.to_string())?;
        Ok::<_, String>(previous)
    })();
    let app = window.app_handle();
    match result {
        Ok(previous) => {
            desktop::resolve_error(app, "retention");
            if let Some(notice) = notifications::retention_notification(previous, days) {
                desktop::notify(app, notice);
            }
            Ok(())
        }
        Err(error) => {
            desktop::notify_error(app, "retention", &error);
            Err(error)
        }
    }
}

#[tauri::command]
// Tauri injects the app/state handles and maps each public IPC field separately.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn export_history(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    range: String,
    since: Option<u64>,
    until: Option<u64>,
    start_time: Option<u64>,
    end_time: Option<u64>,
    filters: Option<filters::TrafficFilters>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    require_window(&window, "main")?;
    let notification_app = app.clone();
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
    let result: Result<Option<String>, String> = tauri::async_runtime::spawn_blocking(move || {
        let database_path = monitor
            .lock()
            .map_err(|e| e.to_string())?
            .database_path
            .clone();
        let history = HistoryStore::open_read_only(std::path::Path::new(&database_path))
            .map_err(|e| e.to_string())?;
        let usage = history
            .snapshot(|history| build_usage(history, &enrichment, &query, now_ms()))
            .map_err(|e| e.to_string())?;
        let rows = export_rows(&usage.flows, &query.filters);
        let selected = app
            .dialog()
            .file()
            .add_filter("CSV", &["csv"])
            .set_file_name(format!("lumetally-{}.csv", query.range))
            .blocking_save_file();
        let Some(file) = selected else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        let field = |text: &str| {
            let prefix = if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
                "'"
            } else {
                ""
            };
            format!("\"{prefix}{}\"", text.replace('"', "\"\""))
        };
        let mut csv = String::from("application,pid,download_bytes,upload_bytes,executable\r\n");
        for row in rows {
            csv.push_str(&format!(
                "{},{},{},{},{}\r\n",
                field(&row.name),
                row.pid,
                row.download_bytes,
                row.upload_bytes,
                field(row.path.as_deref().unwrap_or(""))
            ));
        }
        std::fs::write(&path, csv).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?;
    match &result {
        Ok(path) => {
            desktop::resolve_error(&notification_app, "export");
            if let Some(notice) = notifications::export_notification(path.as_deref()) {
                desktop::notify(&notification_app, notice);
            }
        }
        Err(error) => desktop::notify_error(&notification_app, "export", error),
    }
    result
}

#[tauri::command]
pub(crate) async fn open_database_folder(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    require_window(&window, "main")?;
    let path = state
        .monitor
        .lock()
        .map_err(|error| error.to_string())?
        .database_path
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            crate::platform::open_export_folder(std::path::Path::new(&path))
                .map_err(|error| error.to_string())
        }
        #[cfg(not(windows))]
        {
            let _ = path;
            Err::<(), String>("Opening the database folder requires Windows.".into())
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

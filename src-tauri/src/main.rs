#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use lumetally_core::{now_ms, Frame, HistoryStore};
use queries::{build_usage, export_rows, DashboardQuery, UsageProjection};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::Manager;

mod capture;
#[cfg(windows)]
mod chrome;
mod desktop;
mod enrichment;
mod filters;
#[cfg(windows)]
mod icons;
mod metadata;
mod notifications;
#[cfg(windows)]
mod platform;
mod popup_menu;
mod ptr;
mod queries;
mod tray;

struct Monitor {
    history: HistoryStore,
    frame: Option<Frame>,
    error: Option<String>,
    database_path: String,
}
struct AppState {
    monitor: Arc<Mutex<Monitor>>,
    running: Arc<AtomicBool>,
    enrichment: Arc<enrichment::Enrichment>,
    workers: Mutex<Vec<std::thread::JoinHandle<()>>>,
}
struct BackdropState {
    mica: bool,
}

fn require_window(window: &tauri::WebviewWindow, label: &str) -> Result<(), String> {
    if window.label() == label {
        Ok(())
    } else {
        Err("This command is not allowed from this window.".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Dashboard {
    connected: bool,
    capture_status: capture::CaptureStatus,
    capture_revision: u64,
    frame: Option<Frame>,
    #[serde(flatten)]
    usage: UsageProjection,
    retention_days: u32,
    database_path: String,
    error: Option<String>,
}

#[tauri::command]
// Tauri injects the window/state handles and maps each public IPC field separately.
#[allow(clippy::too_many_arguments)]
async fn get_dashboard(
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

#[tauri::command]
async fn start_collector(window: tauri::WebviewWindow) -> Result<(), String> {
    require_window(&window, "main")?;
    desktop::change_capture(window.app_handle().clone(), capture::CaptureAction::Start).await
}

#[tauri::command]
async fn stop_collector(window: tauri::WebviewWindow) -> Result<(), String> {
    require_window(&window, "main")?;
    desktop::change_capture(window.app_handle().clone(), capture::CaptureAction::Stop).await
}

#[tauri::command]
async fn get_app_icon(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<Option<String>, String> {
    require_window(&window, "main")?;
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || icons::load(&path))
        .await
        .map_err(|e| e.to_string());
    #[cfg(not(windows))]
    Ok(None)
}

#[tauri::command]
fn set_retention(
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
async fn export_history(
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
fn get_capture_state(window: tauri::WebviewWindow) -> Result<capture::CaptureView, String> {
    require_window(&window, "main")?;
    desktop::capture_snapshot(window.app_handle())
}

#[tauri::command]
fn report_desktop_error(
    window: tauri::WebviewWindow,
    scope: String,
    message: Option<String>,
) -> Result<(), String> {
    require_window(&window, "main")?;
    if !matches!(
        scope.as_str(),
        "capture" | "export" | "retention" | "history-query" | "window-controls" | "settings"
    ) {
        return Err("Unknown desktop error scope.".into());
    }
    if let Some(message) = message {
        desktop::notify_error(window.app_handle(), &scope, &message);
    } else {
        desktop::resolve_error(window.app_handle(), &scope);
    }
    Ok(())
}

#[tauri::command]
fn notification_ready(
    window: tauri::WebviewWindow,
) -> Result<Option<notifications::DesktopNotification>, String> {
    require_window(&window, "notification")?;
    let state = window.app_handle().state::<desktop::DesktopState>();
    let payload = {
        let mut queue = state.notifications.lock().map_err(|e| e.to_string())?;
        queue.ready(state.now());
        queue.current().cloned()
    };
    desktop::sync_notification(window.app_handle());
    Ok(payload)
}

#[tauri::command]
fn dismiss_notification(window: tauri::WebviewWindow, id: u64) -> Result<(), String> {
    require_window(&window, "notification")?;
    let state = window.app_handle().state::<desktop::DesktopState>();
    let changed = state
        .notifications
        .lock()
        .map_err(|e| e.to_string())?
        .dismiss(id, state.now());
    if changed {
        desktop::sync_notification(window.app_handle());
    }
    Ok(())
}

#[tauri::command]
async fn notification_action(window: tauri::WebviewWindow, id: u64) -> Result<(), String> {
    require_window(&window, "notification")?;
    let action = window
        .app_handle()
        .state::<desktop::DesktopState>()
        .notifications
        .lock()
        .map_err(|e| e.to_string())?
        .action(id);
    let Some(notifications::NotificationAction::OpenFolder(path)) = action else {
        return Ok(());
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            platform::open_export_folder(&path).map_err(|error| error.to_string())
        }
        #[cfg(not(windows))]
        {
            let _ = path;
            Err::<(), String>("Opening the export folder requires Windows.".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Err(error) = &result {
        desktop::notify_error(window.app_handle(), "notification-action", error);
    }
    result
}

#[tauri::command]
fn window_backdrop(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, BackdropState>,
) -> Result<bool, String> {
    require_window(&window, "main")?;
    Ok(state.mica)
}

#[tauri::command]
fn system_text_scale(window: tauri::WebviewWindow) -> Result<f64, String> {
    require_window(&window, "main")?;
    Ok(desktop::system_text_scale())
}

#[tauri::command]
fn set_ui_scale(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    require_window(&window, "main")?;
    if !scale.is_finite() || !(0.75..=3.0).contains(&scale) {
        return Err("Invalid interface scale.".into());
    }
    window.set_zoom(scale).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_close_to_tray(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, desktop::DesktopState>,
    enabled: bool,
) -> Result<(), String> {
    require_window(&window, "main")?;
    state.close_to_tray.store(enabled, Ordering::Release);
    Ok(())
}

#[tauri::command]
async fn open_database_folder(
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
            platform::open_export_folder(std::path::Path::new(&path))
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

#[tauri::command]
fn set_window_controls(
    window: tauri::WebviewWindow,
    maximize: Option<serde_json::Value>,
) -> Result<(), String> {
    require_window(&window, "main")?;
    #[cfg(windows)]
    {
        let bounds = maximize
            .map(serde_json::from_value)
            .transpose()
            .map_err(|e| e.to_string())?;
        window
            .app_handle()
            .state::<desktop::DesktopState>()
            .chrome
            .set_bounds(bounds, window.scale_factor().map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = maximize;
        Ok(())
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            desktop::restore_main(app, false)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["notification"])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_dashboard,
            start_collector,
            stop_collector,
            set_retention,
            export_history,
            get_app_icon,
            get_capture_state,
            report_desktop_error,
            notification_ready,
            dismiss_notification,
            notification_action,
            set_window_controls,
            set_close_to_tray,
            open_database_folder,
            window_backdrop,
            system_text_scale,
            set_ui_scale,
            popup_menu::popup_menu
        ])
        .on_menu_event(popup_menu::on_menu_event)
        .setup(|app| {
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let database = directory.join("traffic.db");
            let monitor = Arc::new(Mutex::new(Monitor {
                history: HistoryStore::open(&database)?,
                frame: None,
                error: None,
                database_path: database.to_string_lossy().into_owned(),
            }));
            let running = Arc::new(AtomicBool::new(true));
            app.manage(AppState {
                monitor: monitor.clone(),
                running: running.clone(),
                enrichment: Arc::new(enrichment::Enrichment::new()?),
                workers: Mutex::new(Vec::new()),
            });
            app.manage(popup_menu::MenuState::default());
            let mica = desktop::mica_supported();
            app.manage(BackdropState { mica });
            desktop::install(app)?;
            // WebView2 can pump frontend IPC while another WebView is being
            // constructed. Register both managed states before building either.
            let window_configs = app.config().app.windows.clone();
            for label in ["main", "notification"] {
                let config = window_configs
                    .iter()
                    .find(|config| config.label == label)
                    .ok_or_else(|| anyhow::anyhow!("{label} window configuration missing"))?;
                let window = tauri::WebviewWindowBuilder::from_config(app, config)?.build()?;
                if window.label() == "main" {
                    #[cfg(windows)]
                    app.state::<desktop::DesktopState>()
                        .chrome
                        .install(&window)?;
                    if mica {
                        let _ = window.set_effects(
                            tauri::window::EffectsBuilder::new()
                                .effect(tauri::window::Effect::Mica)
                                .state(tauri::window::EffectState::Active)
                                .build(),
                        );
                    }
                }
            }
            *app.state::<AppState>()
                .workers
                .lock()
                .map_err(|e| anyhow::anyhow!(e.to_string()))? =
                desktop::start_workers(app.handle());
            desktop::sync_notification(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "notification" {
                    let state = window.app_handle().state::<desktop::DesktopState>();
                    if let Ok(mut queue) = state.notifications.lock() {
                        if let Some(id) = queue.current().map(|notice| notice.id) {
                            queue.dismiss(id, state.now());
                        }
                    }
                    desktop::sync_notification(window.app_handle());
                    return;
                }
                let state = window.app_handle().state::<desktop::DesktopState>();
                if state.close_to_tray.load(Ordering::Acquire) {
                    let _ = window.hide();
                } else {
                    desktop::request_quit(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not start Lumetally");
    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = event {
            if let Some(state) = handle.try_state::<desktop::DesktopState>() {
                if !state.shutdown_complete.load(Ordering::Acquire) {
                    api.prevent_exit();
                    desktop::request_quit(handle);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_title_bar_replaces_native_chrome_with_scoped_controls() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "main")
            .unwrap();
        assert_eq!(main["decorations"], false);
        assert_eq!(main["shadow"], true);
        assert_eq!(main["transparent"], true);
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        for permission in [
            "core:window:allow-minimize",
            "core:window:allow-toggle-maximize",
            "core:window:allow-close",
            "core:window:allow-start-dragging",
        ] {
            assert!(capability["permissions"]
                .as_array()
                .unwrap()
                .contains(&serde_json::json!(permission)));
        }
    }

    #[test]
    fn desktop_windows_are_deferred_until_host_state_is_registered() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for label in ["main", "notification"] {
            let window = config["app"]["windows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|window| window["label"] == label)
                .unwrap();
            assert_eq!(
                window["create"], false,
                "{label} must not execute IPC before the desktop state is installed"
            );
        }
    }

    #[test]
    fn desktop_notifications_have_their_own_hidden_nonactivating_window() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let notification = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "notification")
            .expect("Custom desktop notifications need a separate native window");
        assert_eq!(notification["url"], "notification.html");
        for field in ["visible", "decorations", "focus", "focusable", "resizable"] {
            assert_eq!(notification[field], false, "{field}");
        }
        assert_eq!(notification["skipTaskbar"], true);
        assert_eq!(notification["alwaysOnTop"], true);
    }

    #[test]
    fn dashboard_exposes_the_native_capture_lifecycle() {
        let history = history_fixture();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let dashboard = Dashboard {
            connected: true,
            capture_status: capture::CaptureStatus::Running,
            capture_revision: 1,
            frame: None,
            usage: build_usage(
                &history,
                &enrichment,
                &DashboardQuery {
                    range: "five".into(),
                    ..Default::default()
                },
                5000,
            )
            .unwrap(),
            retention_days: 7,
            database_path: "fixture.db".into(),
            error: None,
        };
        let value = serde_json::to_value(dashboard).unwrap();
        assert_eq!(value["captureStatus"], "running");
    }

    #[test]
    fn supports_observed_three_hour_and_thirty_day_ranges() {
        assert_eq!(queries::range_spec("three").unwrap(), (10_800_000, 30_000));
        assert_eq!(
            queries::range_spec("month").unwrap(),
            (2_592_000_000, 3_600_000)
        );
    }

    fn history_fixture() -> HistoryStore {
        use lumetally_core::{AppTraffic, FlowTraffic};
        let mut store = HistoryStore::memory().unwrap();
        for (sequence, timestamp, multiplier) in [(1, 1000, 1), (2, 3100, 2), (3, 4100, 3)] {
            let a = AppTraffic {
                id: "a".into(),
                name: "Browser.exe".into(),
                upload_bytes: 100 * multiplier,
                download_bytes: 900 * multiplier,
                ..Default::default()
            };
            let b = AppTraffic {
                id: "b".into(),
                name: "Other.exe".into(),
                upload_bytes: 400 * multiplier,
                download_bytes: 600 * multiplier,
                ..Default::default()
            };
            let endpoint = |id: &str, app, ip: &str, upload, download| FlowTraffic {
                id: id.into(),
                app,
                remote_ip: ip.into(),
                remote_port: 443,
                protocol: "TCP".into(),
                upload_bytes: upload,
                download_bytes: download,
            };
            store
                .record(&Frame {
                    session_id: "test".into(),
                    sequence,
                    timestamp,
                    apps: vec![a.clone(), b.clone()],
                    flows: vec![
                        endpoint("fa", a, "127.0.0.1", 100 * multiplier, 800 * multiplier),
                        endpoint("fb", b, "127.0.0.2", 300 * multiplier, 600 * multiplier),
                    ],
                    ..Default::default()
                })
                .unwrap();
        }
        store
    }

    #[test]
    fn native_projection_filters_history_but_retains_all_filter_options() {
        let store = history_fixture();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let query = DashboardQuery {
            range: "three".into(),
            end_time: Some(5000),
            since: Some(3050),
            until: Some(3150),
            filters: serde_json::from_value(serde_json::json!({"app":"a","direction":"incoming"}))
                .unwrap(),
            ..Default::default()
        };
        let usage = build_usage(&store, &enrichment, &query, 5000).unwrap();
        assert_eq!(usage.applications.len(), 2);
        assert_eq!(
            usage.flows.iter().map(|f| f.download_bytes).sum::<u64>(),
            1500
        );
        assert_eq!(
            usage.history.iter().map(|p| p.download_bytes).sum::<u64>(),
            2700
        );
        assert_eq!(usage.history.iter().map(|p| p.upload_bytes).sum::<u64>(), 0);
        assert_eq!(
            usage
                .selected_history
                .iter()
                .map(|p| p.download_bytes)
                .sum::<u64>(),
            900
        );
        assert_eq!(usage.selected_history[0].timestamp, 3000);
        assert_eq!((usage.selected_start, usage.selected_end), (3050, 3150));
        assert_eq!((usage.window_start, usage.window_end), (0, 5000));
        assert_eq!(
            store
                .applications(0)
                .unwrap()
                .iter()
                .map(|a| a.download_bytes)
                .sum::<u64>(),
            4500
        );
    }

    #[test]
    fn native_host_scope_excludes_unclassified_bytes_and_export_uses_same_scope() {
        let store = history_fixture();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let query = DashboardQuery {
            range: "five".into(),
            end_time: Some(5000),
            filters: serde_json::from_value(
                serde_json::json!({"host":"127.0.0.1","direction":"outgoing"}),
            )
            .unwrap(),
            ..Default::default()
        };
        let usage = build_usage(&store, &enrichment, &query, 5000).unwrap();
        assert_eq!(
            usage.history.iter().map(|p| p.upload_bytes).sum::<u64>(),
            300
        );
        assert!(usage.history.iter().all(|p| p.download_bytes == 0));
        let exported = export_rows(&usage.flows, &query.filters);
        assert_eq!(exported.len(), 1);
        assert_eq!(
            (exported[0].upload_bytes, exported[0].download_bytes),
            (300, 0)
        );
        let unfiltered = export_rows(&usage.flows, &filters::TrafficFilters::default());
        assert_eq!(
            unfiltered.iter().map(|a| a.download_bytes).sum::<u64>(),
            4500
        );
        assert_eq!(unfiltered.iter().map(|a| a.upload_bytes).sum::<u64>(), 1500);
    }

    #[test]
    fn calendar_and_unlimited_windows_have_real_absolute_bounds() {
        let store = history_fixture();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let unlimited = DashboardQuery {
            range: "unlimited".into(),
            ..Default::default()
        };
        let usage = build_usage(&store, &enrichment, &unlimited, 100_000).unwrap();
        assert_eq!((usage.window_start, usage.window_end), (1000, 100_000));
        for range in ["custom", "calendarDay", "calendarWeek", "calendarMonth"] {
            let query = DashboardQuery {
                range: range.into(),
                start_time: Some(2000),
                end_time: Some(4000),
                ..Default::default()
            };
            let usage = build_usage(&store, &enrichment, &query, 100_000).unwrap();
            assert_eq!((usage.window_start, usage.window_end), (2000, 4000));
            assert_eq!(
                usage.history.iter().map(|p| p.download_bytes).sum::<u64>(),
                1500
            );
            let missing = DashboardQuery {
                range: range.into(),
                ..Default::default()
            };
            assert!(build_usage(&store, &enrichment, &missing, 100_000).is_err());
        }
        let invalid = DashboardQuery {
            range: "custom".into(),
            start_time: Some(4000),
            end_time: Some(2000),
            ..Default::default()
        };
        assert!(build_usage(&store, &enrichment, &invalid, 100_000).is_err());
    }

    #[test]
    fn dns_enrichment_projection_never_applies_future_answers_to_an_old_selection() {
        use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
        let now = now_ms();
        let app = AppTraffic {
            id: "1:1".into(),
            name: "browser.exe".into(),
            upload_bytes: 100,
            download_bytes: 900,
            ..Default::default()
        };
        let mut store = HistoryStore::memory().unwrap();
        store
            .record(&Frame {
                session_id: "dns-selection".into(),
                sequence: 1,
                timestamp: now - 10_000,
                apps: vec![app.clone()],
                flows: vec![FlowTraffic {
                    id: "flow".into(),
                    app,
                    remote_ip: "192.0.2.1".into(),
                    remote_port: 443,
                    protocol: "TCP".into(),
                    upload_bytes: 100,
                    download_bytes: 900,
                }],
                ..Default::default()
            })
            .unwrap();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        enrichment.observe(&[DnsObservation {
            timestamp: now,
            hostname: "future.example.test".into(),
            address: "192.0.2.1".into(),
        }]);
        let mut query = DashboardQuery {
            range: "five".into(),
            end_time: Some(now - 5000),
            ..Default::default()
        };
        let usage = build_usage(&store, &enrichment, &query, now).unwrap();
        assert!(usage.flows[0].hostnames.is_empty());
        assert_eq!(
            export_rows(&usage.flows, &query.filters)[0].name,
            "browser.exe"
        );
        query.filters.query = Some("future.example.test".into());
        let filtered = build_usage(&store, &enrichment, &query, now).unwrap();
        assert_eq!(
            filtered
                .selected_history
                .iter()
                .map(|point| point.upload_bytes + point.download_bytes)
                .sum::<u64>(),
            0
        );
        assert_eq!(store.applications(0).unwrap()[0].download_bytes, 900);
    }

    #[test]
    fn persisted_dns_answers_name_long_lived_connections() {
        use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
        let now = now_ms();
        let app = AppTraffic {
            id: "1:1".into(),
            pid: 1,
            name: "browser.exe".into(),
            path: Some(r"C:\browser.exe".into()),
            ..Default::default()
        };
        let mut store = HistoryStore::memory().unwrap();
        store
            .record(&Frame {
                session_id: "dns-history".into(),
                sequence: 1,
                timestamp: now - 1_000,
                apps: vec![app.clone()],
                flows: vec![FlowTraffic {
                    id: "flow".into(),
                    app,
                    remote_ip: "192.0.2.1".into(),
                    remote_port: 443,
                    protocol: "TCP".into(),
                    upload_bytes: 100,
                    download_bytes: 900,
                }],
                dns: vec![DnsObservation {
                    timestamp: now - 1_500_000,
                    hostname: "app.example.test".into(),
                    address: "192.0.2.1".into(),
                }],
                ..Default::default()
            })
            .unwrap();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let usage = build_usage(
            &store,
            &enrichment,
            &DashboardQuery {
                range: "five".into(),
                end_time: Some(now),
                ..Default::default()
            },
            now,
        )
        .unwrap();
        assert_eq!(usage.flows[0].hostname.as_deref(), Some("app.example.test"));
        assert_eq!(usage.flows[0].hostname_source, Some("dns"));
        assert_eq!(
            (usage.flows[0].upload_bytes, usage.flows[0].download_bytes),
            (100, 900)
        );
    }

    #[test]
    fn persisted_dns_answers_never_apply_after_the_selected_window_end() {
        use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
        let now = now_ms();
        let app = AppTraffic {
            id: "1:1".into(),
            pid: 1,
            name: "browser.exe".into(),
            path: Some(r"C:\browser.exe".into()),
            ..Default::default()
        };
        let mut store = HistoryStore::memory().unwrap();
        store
            .record(&Frame {
                session_id: "dns-future".into(),
                sequence: 1,
                timestamp: now - 10_000,
                apps: vec![app.clone()],
                flows: vec![FlowTraffic {
                    id: "flow".into(),
                    app: app.clone(),
                    remote_ip: "192.0.2.1".into(),
                    remote_port: 443,
                    protocol: "TCP".into(),
                    upload_bytes: 100,
                    download_bytes: 900,
                }],
                ..Default::default()
            })
            .unwrap();
        store
            .record(&Frame {
                session_id: "dns-future".into(),
                sequence: 2,
                timestamp: now - 1_000,
                apps: vec![app],
                dns: vec![DnsObservation {
                    timestamp: now - 1_000,
                    hostname: "future.example.test".into(),
                    address: "192.0.2.1".into(),
                }],
                ..Default::default()
            })
            .unwrap();
        let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
        let usage = build_usage(
            &store,
            &enrichment,
            &DashboardQuery {
                range: "five".into(),
                end_time: Some(now - 5_000),
                ..Default::default()
            },
            now,
        )
        .unwrap();
        assert!(usage
            .flows
            .iter()
            .all(|flow| flow.hostname.as_deref() != Some("future.example.test")));
    }
}

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use lumetally_core::{Frame, HistoryStore};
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
mod ipc;
mod metadata;
mod notifications;
#[cfg(windows)]
mod platform;
mod popup_menu;
mod ptr;
mod queries;
mod tray;

use ipc::apps::get_app_icon;
use ipc::capture::{get_capture_state, start_collector, stop_collector};
use ipc::dashboard::get_dashboard;
use ipc::history::{export_history, open_database_folder, set_retention};
use ipc::notifications::{dismiss_notification, notification_action, notification_ready};
use ipc::settings::{
    report_desktop_error, set_close_to_tray, set_ui_scale, set_window_controls, system_text_scale,
    window_backdrop,
};

pub(crate) struct Monitor {
    pub(crate) history: HistoryStore,
    pub(crate) frame: Option<Frame>,
    pub(crate) error: Option<String>,
    pub(crate) database_path: String,
}
pub(crate) struct AppState {
    pub(crate) monitor: Arc<Mutex<Monitor>>,
    running: Arc<AtomicBool>,
    pub(crate) enrichment: Arc<enrichment::Enrichment>,
    workers: Mutex<Vec<std::thread::JoinHandle<()>>>,
}
pub(crate) struct BackdropState {
    pub(crate) mica: bool,
}

pub(crate) fn require_window(window: &tauri::WebviewWindow, label: &str) -> Result<(), String> {
    if window.label() == label {
        Ok(())
    } else {
        Err("This command is not allowed from this window.".into())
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
mod tests;

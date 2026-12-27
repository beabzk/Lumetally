use tauri::Manager;

use crate::{desktop, require_window};

#[tauri::command]
pub(crate) async fn start_collector(window: tauri::WebviewWindow) -> Result<(), String> {
    require_window(&window, "main")?;
    desktop::change_capture(
        window.app_handle().clone(),
        crate::capture::CaptureAction::Start,
    )
    .await
}

#[tauri::command]
pub(crate) async fn stop_collector(window: tauri::WebviewWindow) -> Result<(), String> {
    require_window(&window, "main")?;
    desktop::change_capture(
        window.app_handle().clone(),
        crate::capture::CaptureAction::Stop,
    )
    .await
}

#[tauri::command]
pub(crate) fn get_capture_state(
    window: tauri::WebviewWindow,
) -> Result<crate::capture::CaptureView, String> {
    require_window(&window, "main")?;
    desktop::capture_snapshot(window.app_handle())
}

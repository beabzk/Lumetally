use std::sync::atomic::Ordering;
use tauri::Manager;

use crate::{desktop, require_window, BackdropState};

#[tauri::command]
pub(crate) fn report_desktop_error(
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
pub(crate) fn window_backdrop(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, BackdropState>,
) -> Result<bool, String> {
    require_window(&window, "main")?;
    Ok(state.mica)
}

#[tauri::command]
pub(crate) fn system_text_scale(window: tauri::WebviewWindow) -> Result<f64, String> {
    require_window(&window, "main")?;
    Ok(desktop::system_text_scale())
}

#[tauri::command]
pub(crate) fn set_ui_scale(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    require_window(&window, "main")?;
    if !scale.is_finite() || !(0.75..=3.0).contains(&scale) {
        return Err("Invalid interface scale.".into());
    }
    window.set_zoom(scale).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn set_close_to_tray(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, desktop::DesktopState>,
    enabled: bool,
) -> Result<(), String> {
    require_window(&window, "main")?;
    state.close_to_tray.store(enabled, Ordering::Release);
    Ok(())
}

#[tauri::command]
pub(crate) fn set_window_controls(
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

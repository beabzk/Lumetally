use tauri::Manager;

use crate::{desktop, notifications, require_window};

#[tauri::command]
pub(crate) fn notification_ready(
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
pub(crate) fn dismiss_notification(window: tauri::WebviewWindow, id: u64) -> Result<(), String> {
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
pub(crate) async fn notification_action(
    window: tauri::WebviewWindow,
    id: u64,
) -> Result<(), String> {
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
            crate::platform::open_export_folder(&path).map_err(|error| error.to_string())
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

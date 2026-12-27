#[cfg(windows)]
use crate::icons;
use crate::require_window;

#[tauri::command]
pub(crate) async fn get_app_icon(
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

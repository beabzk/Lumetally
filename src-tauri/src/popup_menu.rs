use serde::Deserialize;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{LogicalPosition, Manager};

const PREFIX: &str = "lumetally-popup:";
// Menu dismissal produces no menu event; wait briefly so a selection dispatched
// right after the modal loop closes is not lost.
const SELECTION_TIMEOUT: Duration = Duration::from_millis(250);

fn enabled() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PopupMenuItem {
    Item {
        id: String,
        label: String,
        #[serde(default = "enabled")]
        enabled: bool,
        #[serde(default)]
        accelerator: Option<String>,
    },
    Check {
        id: String,
        label: String,
        #[serde(default = "enabled")]
        enabled: bool,
        #[serde(default)]
        checked: bool,
        #[serde(default)]
        accelerator: Option<String>,
    },
    Separator,
    Predefined {
        name: String,
    },
}

#[derive(Default)]
pub struct MenuState {
    pending: Mutex<Option<PendingMenu>>,
}

struct PendingMenu {
    token: String,
    sender: Sender<String>,
}

fn menu_id(token: &str, action: &str) -> String {
    format!("{PREFIX}{token}:{action}")
}

fn parse_menu_id(id: &str) -> Option<(&str, &str)> {
    id.strip_prefix(PREFIX)?.split_once(':')
}

pub fn on_menu_event(app: &tauri::AppHandle, event: tauri::menu::MenuEvent) {
    let Some((token, action)) = parse_menu_id(event.id.as_ref()) else {
        return;
    };
    let Some(state) = app.try_state::<MenuState>() else {
        return;
    };
    let Ok(pending) = state.pending.lock() else {
        return;
    };
    if let Some(pending) = pending.as_ref() {
        if pending.token == token {
            let _ = pending.sender.send(action.to_string());
        }
    }
}

fn clear_pending(state: &MenuState, token: &str) {
    if let Ok(mut pending) = state.pending.lock() {
        if pending.as_ref().is_some_and(|menu| menu.token == token) {
            *pending = None;
        }
    }
}

#[tauri::command]
pub async fn popup_menu(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, MenuState>,
    token: String,
    items: Vec<PopupMenuItem>,
    x: f64,
    y: f64,
) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("This command is not allowed from this window.".into());
    }
    if token.is_empty() || token.contains(':') || !x.is_finite() || !y.is_finite() {
        return Err("Invalid menu request.".into());
    }
    let app = window.app_handle().clone();
    let mut built: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::with_capacity(items.len());
    for item in items {
        let entry: Box<dyn IsMenuItem<tauri::Wry>> = match item {
            PopupMenuItem::Item {
                id,
                label,
                enabled,
                accelerator,
            } => Box::new(
                MenuItem::with_id(
                    &app,
                    menu_id(&token, &id),
                    label,
                    enabled,
                    accelerator.as_deref(),
                )
                .map_err(|error| error.to_string())?,
            ),
            PopupMenuItem::Check {
                id,
                label,
                enabled,
                checked,
                accelerator,
            } => Box::new(
                tauri::menu::CheckMenuItem::with_id(
                    &app,
                    menu_id(&token, &id),
                    label,
                    enabled,
                    checked,
                    accelerator.as_deref(),
                )
                .map_err(|error| error.to_string())?,
            ),
            PopupMenuItem::Separator => {
                Box::new(PredefinedMenuItem::separator(&app).map_err(|error| error.to_string())?)
            }
            PopupMenuItem::Predefined { name } => {
                let item = match name.as_str() {
                    "cut" => PredefinedMenuItem::cut(&app, None),
                    "copy" => PredefinedMenuItem::copy(&app, None),
                    "paste" => PredefinedMenuItem::paste(&app, None),
                    "selectAll" => PredefinedMenuItem::select_all(&app, None),
                    "undo" => PredefinedMenuItem::undo(&app, None),
                    "redo" => PredefinedMenuItem::redo(&app, None),
                    _ => return Err("Unknown predefined menu item.".into()),
                }
                .map_err(|error| error.to_string())?;
                Box::new(item)
            }
        };
        built.push(entry);
    }
    if built.is_empty() {
        return Ok(None);
    }
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = built.iter().map(|item| item.as_ref()).collect();
    let menu = Menu::with_items(&app, &refs).map_err(|error| error.to_string())?;
    let (sender, receiver) = channel();
    {
        let mut pending = state.pending.lock().map_err(|error| error.to_string())?;
        if pending.is_some() {
            return Err("Another menu is already open.".into());
        }
        *pending = Some(PendingMenu {
            token: token.clone(),
            sender,
        });
    }
    if let Err(error) = window.popup_menu_at(&menu, LogicalPosition::new(x, y)) {
        clear_pending(state.inner(), &token);
        return Err(error.to_string());
    }
    let selection = receiver.recv_timeout(SELECTION_TIMEOUT).ok();
    clear_pending(state.inner(), &token);
    Ok(selection)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn popup_menu_ids_round_trip_without_colliding() {
        let id = menu_id("tok-1", "filter");
        assert_eq!(parse_menu_id(&id), Some(("tok-1", "filter")));
        assert_eq!(parse_menu_id("show"), None);
        assert_eq!(parse_menu_id("lumetally-popup:missing"), None);
    }
}

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

const CAPTURE: &str = "CmdOrCtrl+Alt+Shift+N";

fn open(app: &AppHandle, label: &str) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        window.unminimize()?;
        return window.set_focus();
    }
    WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .title(if label == "capture" {
            "Quick capture"
        } else {
            "Beepky sticky"
        })
        .inner_size(328., 290.)
        .min_inner_size(260., if label == "capture" { 190. } else { 240. })
        .always_on_top(true)
        .build()?;
    Ok(())
}

#[tauri::command]
pub async fn open_note(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let label = match id {
        Some(id) => format!(
            "sticky-{}",
            uuid::Uuid::parse_str(&id).map_err(|e| e.to_string())?
        ),
        None => "capture".to_owned(),
    };
    open(&app, &label).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn note_window(window: WebviewWindow, pinned: Option<bool>) -> Result<(), String> {
    if window.label() == "main" {
        return Err("Not a sticky window".into());
    }
    match pinned {
        Some(value) => window.set_always_on_top(value),
        None => window.close(),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn capture_shortcut(app: AppHandle, enabled: bool) -> Result<(), String> {
    let keys = app
        .try_state::<GlobalShortcut<tauri::Wry>>()
        .ok_or("Global shortcuts are unavailable on this desktop")?;
    if enabled == keys.is_registered(CAPTURE) {
        return Ok(());
    }
    if enabled {
        keys.on_shortcut(CAPTURE, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = open(&app, "capture") {
                        eprintln!("Could not open quick capture: {error}");
                    }
                });
            }
        })
    } else {
        keys.unregister(CAPTURE)
    }
    .map_err(|e| e.to_string())
}

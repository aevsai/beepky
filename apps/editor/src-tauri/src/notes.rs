use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

const CAPTURE: &str = "CmdOrCtrl+Alt+Shift+N";
pub const NEW_NOTE: &str = "CmdOrCtrl+Alt+N";

pub fn open_shortcut(app: &AppHandle, floating: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = if floating {
            new_sticky(&app)
        } else {
            open(&app, "capture", WebviewUrl::default())
        };
        if let Err(error) = result {
            eprintln!("Could not open note window: {error}");
        }
    });
}

fn open(app: &AppHandle, label: &str, url: WebviewUrl) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        window.unminimize()?;
        return window.set_focus();
    }
    let builder = WebviewWindowBuilder::new(app, label, url);
    #[cfg(target_os = "macos")]
    let builder = if label.starts_with("sticky-") {
        builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(14., 22.))
    } else {
        builder
    };
    builder
        .title(if label == "capture" {
            "Quick capture"
        } else {
            "Beepky sticky"
        })
        .inner_size(328., 290.)
        .min_inner_size(260., if label == "capture" { 190. } else { 240. })
        .always_on_top(true)
        .build()?
        .set_focus()?;
    Ok(())
}

fn new_sticky(app: &AppHandle) -> tauri::Result<()> {
    let label = format!("sticky-{}", uuid::Uuid::new_v4());
    open(app, &label, WebviewUrl::App("index.html?new".into()))
}

#[tauri::command]
pub async fn open_note(
    app: AppHandle,
    id: Option<String>,
    fresh: Option<bool>,
) -> Result<(), String> {
    let label = match id {
        None if fresh == Some(true) => return new_sticky(&app).map_err(|e| e.to_string()),
        Some(id) => format!(
            "sticky-{}",
            uuid::Uuid::parse_str(&id).map_err(|e| e.to_string())?
        ),
        None => "capture".to_owned(),
    };
    open(&app, &label, WebviewUrl::default()).map_err(|e| e.to_string())
}

pub const DOCUMENT_PREFIX: &str = "sticky-document-";

#[tauri::command]
pub async fn open_document_note(window: WebviewWindow, id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the editor can float a document".into());
    }
    let id = uuid::Uuid::parse_str(&id).map_err(|e| e.to_string())?;
    open(
        window.app_handle(),
        &format!("{DOCUMENT_PREFIX}{id}"),
        WebviewUrl::default(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_note_in_editor(window: WebviewWindow, text: Option<String>) -> Result<(), String> {
    let action = if let Some(id) = window.label().strip_prefix(DOCUMENT_PREFIX) {
        format!("draft:{id}")
    } else if window.label().starts_with("sticky-") {
        format!("note:{}", text.ok_or("Missing note text")?)
    } else {
        return Err("Not a sticky window".into());
    };
    let main = window
        .get_webview_window("main")
        .ok_or("Editor unavailable")?;
    main.unminimize()
        .and_then(|_| main.show())
        .and_then(|_| main.set_focus())
        .and_then(|_| main.emit_to("main", "editor-action", action))
        .and_then(|_| window.minimize())
        .map_err(|e| e.to_string())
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
pub async fn note_shortcut(app: AppHandle, enabled: bool, floating: bool) -> Result<(), String> {
    let shortcut = if floating { NEW_NOTE } else { CAPTURE };
    let keys = app
        .try_state::<GlobalShortcut<tauri::Wry>>()
        .ok_or("Global shortcuts are unavailable on this desktop")?;
    if enabled == keys.is_registered(shortcut) {
        return Ok(());
    }
    if enabled {
        keys.on_shortcut(shortcut, move |app, _, event| {
            if event.state == ShortcutState::Pressed {
                open_shortcut(app, floating);
            }
        })
    } else {
        keys.unregister(shortcut)
    }
    .map_err(|e| e.to_string())
}

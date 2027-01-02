#![cfg(target_os = "ios")]

mod github;
mod incoming;

use incoming::Incoming;

use serde_json::{Value, json};
use std::{fs, path::Path};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const EXTENSIONS: &[&str] = &["md", "markdown", "mdx", "csv", "canvas"];

fn document_name(name: &str) -> Result<(), String> {
    let path = Path::new(name);
    if path.file_name() == Some(name.as_ref())
        && path
            .extension()
            .is_some_and(|ext| EXTENSIONS.iter().any(|kind| ext.eq_ignore_ascii_case(kind)))
    {
        Ok(())
    } else {
        Err("Choose a .md, .markdown, .mdx, .csv or .canvas file.".into())
    }
}

// WKWebView allows the software keyboard for native-initiated focus, but not
// for a page's autofocus on launch. Don't steal focus after navigation or a tap.
#[tauri::command]
fn focus_capture(webview: tauri::Webview) -> tauri::Result<()> {
    webview.eval(
        r#"if (document.activeElement === document.body && !document.hidden) {
            document.querySelector('.md-mobile-frame:not([inert]):has(.md-capture-actions) .rich-editor-surface[contenteditable=true]')?.focus({preventScroll: true});
        }"#,
    )
}

#[tauri::command]
async fn incoming_documents(
    incoming: tauri::State<'_, Incoming>,
    locations: tauri::State<'_, tauri::plugin::PluginHandle<tauri::Wry>>,
) -> Result<Value, String> {
    // Only the OS event queue supplies these paths, never the WebView.
    let paths: Vec<_> = incoming.take()?.into_iter().map(|(path, _)| path).collect();
    if paths.is_empty() {
        return Ok(json!({"files":[], "errors":[]}));
    }
    locations
        .run_mobile_plugin_async("incoming", json!({"paths": paths}))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn export_document(app: AppHandle, name: String, content: String) -> Result<bool, String> {
    document_name(&name)?;
    // On iOS dialog 2.7.1 exports Documents/<fileName> itself. Stage the actual
    // bytes before presenting Files, never write to the returned provider URL.
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let stage = tempfile::tempdir_in(&documents).map_err(|e| e.to_string())?;
    let path = stage.path().join(name);
    fs::write(&path, content).map_err(|e| e.to_string())?;
    let relative = path.strip_prefix(documents).map_err(|e| e.to_string())?;
    Ok(app
        .dialog()
        .file()
        .set_file_name(relative.to_string_lossy())
        .blocking_save_file()
        .is_some())
}

tauri::ios_plugin_binding!(init_beepky_locations);

// The WebView supplies only a typed operation and a location ID. REST paths are
// assembled in Rust; the native transport rechecks the grant on every call.
#[tauri::command]
async fn mobile_github(
    locations: tauri::State<'_, tauri::plugin::PluginHandle<tauri::Wry>>,
    id: String,
    request: github::Request,
) -> Result<Value, String> {
    let roots: Value = locations
        .run_mobile_plugin_async("location", json!({"action":"locations"}))
        .await
        .map_err(|e| e.to_string())?;
    let root = roots["entries"]
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find(|item| item["id"] == id && item["branch"].is_string())
        })
        .ok_or("Reconnect this GitHub branch.")?;
    let repo = root["name"].as_str().ok_or("Missing repository.")?;
    if let github::Request::Create { head, .. } = &request
        && root["branch"] != head.as_str()
    {
        return Err("Choose the connected branch as the source.".into());
    }
    let locations = locations.inner();
    github::request(repo, request, |endpoint, body| {
        let args = json!({"id": id, "endpoint":endpoint, "body":body.map(|data|data.to_string())});
        async move {
            let reply: Value = locations
                .run_mobile_plugin_async("review", args)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::from_str(
                reply["content"]
                    .as_str()
                    .ok_or("Missing GitHub response.")?,
            )
            .map_err(|e| e.to_string())
        }
    })
    .await
}

#[tauri::command]
async fn mobile_location(
    locations: tauri::State<'_, tauri::plugin::PluginHandle<tauri::Wry>>,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let title = request["action"] == "title";
    let filename = request["path"]
        .as_array()
        .and_then(|path| path.last())
        .and_then(|name| name.as_str())
        .unwrap_or_default()
        .to_owned();
    let query = if request["action"] == "match" {
        let query = request["query"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        if query.is_empty() || query.len() > 512 {
            return Err("Expected a search term up to 512 bytes.".into());
        }
        Some((query, request["titles"] == true))
    } else {
        None
    };
    let reply: serde_json::Value = locations
        .run_mobile_plugin_async("location", request)
        .await
        .map_err(|error| error.to_string())?;
    if title {
        // Use the desktop title rules without passing the document prefix to the WebView.
        let prefix = reply["content"].as_str().unwrap_or_default();
        let (title, date, icon) = beepky_folders::document_preview(&filename, prefix.as_bytes());
        // Only fetch a larger icon header when the preview could contain one.
        let mut lines = prefix.trim_start_matches('\u{feff}').trim_start().lines();
        let check_icon = lines.next().is_some_and(|line| line.trim_end() == "---")
            && (prefix.contains("beepky-icon:")
                || (prefix.len() >= 4096 && !lines.any(|l| matches!(l.trim_end(), "---" | "..."))));
        return Ok(serde_json::json!({
            "title": title, "date": date, "icon": icon, "checkIcon": check_icon
        }));
    }
    if let Some((query, titles)) = query {
        let body = reply["content"].as_str().ok_or("Missing file content")?;
        let snippet = beepky_folders::search_snippet(body, &query, true);
        let title = if titles && snippet.is_some() {
            beepky_folders::document_preview(&filename, body.as_bytes()).0
        } else {
            None
        };
        return Ok(serde_json::json!({"snippet":snippet, "title":title}));
    }
    Ok(reply)
}

#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .manage(Incoming::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("locations")
                .setup(|app, api| {
                    app.manage(api.register_ios_plugin(init_beepky_locations)?);
                    Ok(())
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            focus_capture,
            incoming_documents,
            export_document,
            mobile_github,
            mobile_location
        ])
        .build(tauri::generate_context!())
        .expect("Failed to build Beepky")
        .run(|app, event| {
            if app.state::<Incoming>().enqueue(&event)
                && let Err(error) = app.emit("editor-action", "incoming")
            {
                eprintln!("Could not signal file open: {error}");
            }
        });
}

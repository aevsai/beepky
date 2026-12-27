#![cfg(target_os = "ios")]

mod github;
mod incoming;

use incoming::Incoming;

use serde_json::{Value, json};
use std::{fs, io::Read, path::Path};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, FileAccessMode};

const EXTENSIONS: &[&str] = &["md", "markdown", "mdx", "csv"];

fn document_name(name: &str) -> Result<(), String> {
    let path = Path::new(name);
    if path.file_name() == Some(name.as_ref())
        && path
            .extension()
            .is_some_and(|ext| EXTENSIONS.iter().any(|kind| ext.eq_ignore_ascii_case(kind)))
    {
        Ok(())
    } else {
        Err("Choose a .md, .markdown, .mdx or .csv file.".into())
    }
}

#[tauri::command]
async fn import_documents(app: AppHandle) -> Result<Vec<(String, String)>, String> {
    let Some(files) = app
        .dialog()
        .file()
        .add_filter("Markdown, MDX and CSV", EXTENSIONS)
        .set_file_access_mode(FileAccessMode::Copy)
        .blocking_pick_files()
    else {
        return Ok(Vec::new());
    };
    if files.len() > 32 {
        return Err("Choose up to 32 files at a time.".into());
    }
    files
        .into_iter()
        .map(|file| read_document(&file.into_path().map_err(|e| e.to_string())?))
        .collect()
}

fn read_document(path: &Path) -> Result<(String, String), String> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Invalid file name")?;
    document_name(name)?;
    if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err("Choose a regular file.".into());
    }
    let mut text = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(512 * 1024 + 1).read_to_string(&mut text))
        .map_err(|e| e.to_string())?;
    if text.len() > 512 * 1024 || text.contains('\0') {
        return Err("Choose a UTF-8 text file up to 512 KB.".into());
    }
    Ok((name.to_owned(), text))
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
        let (title, date) = beepky_folders::page_preview(prefix.as_bytes());
        return Ok(serde_json::json!({"title": title, "date": date}));
    }
    if let Some((query, titles)) = query {
        let body = reply["content"].as_str().ok_or("Missing file content")?;
        let snippet = beepky_folders::search_snippet(body, &query, true);
        let title = if titles && snippet.is_some() {
            beepky_folders::page_title(body.as_bytes())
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
            tauri::plugin::Builder::<tauri::Wry>::new("locations")
                .setup(|app, api| {
                    app.manage(api.register_ios_plugin(init_beepky_locations)?);
                    Ok(())
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            import_documents,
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

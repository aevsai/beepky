pub mod mcp;
pub mod watch;

use beepky_folders::FolderStore;
use serde_json::{Value, json};
use std::{io::ErrorKind, path::PathBuf};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::platform::{Incoming, SmallWindow};

#[tauri::command]
pub async fn toggle_small_window(
    window: tauri::WebviewWindow,
    state: State<'_, SmallWindow>,
) -> Result<bool, String> {
    state.toggle(&window).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn markdown_default(set: bool) -> Result<bool, String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSError, ns_string};
    use objc2_uniform_type_identifiers::UTType;

    if !objc2::available!(macos = 12.0) {
        return Err("Use Finder → Get Info → Open with → Change All.".into());
    }
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    {
        let app = NSBundle::mainBundle().bundleURL();
        if app.pathExtension().as_deref() != Some(ns_string!("app")) {
            return Err("Open the installed Beepky app to set the default.".into());
        }
        let markdown = UTType::typeWithIdentifier(ns_string!("net.daringfireball.markdown"))
            .ok_or("macOS couldn't identify the Markdown file type.")?;
        let workspace = NSWorkspace::sharedWorkspace();
        if !set {
            return Ok(workspace
                .URLForApplicationToOpenContentType(&markdown)
                .as_deref()
                == Some(&app));
        }
        let completion = block2::RcBlock::new(move |error: *mut NSError| {
            // NSWorkspace supplies a nullable NSError valid for this callback.
            let result = match unsafe { error.as_ref() } {
                Some(error) => Err(error.localizedDescription().to_string()),
                None => Ok(true),
            };
            let _ = tx.try_send(result);
        });
        workspace.setDefaultApplicationAtURL_toOpenContentType_completionHandler(
            &app,
            &markdown,
            Some(&completion),
        );
    }
    rx.recv().await.ok_or("macOS didn't confirm the change.")?
}

fn document(path: &str) -> Result<(), String> {
    if beepky_folders::is_editor_file(path) {
        Ok(())
    } else {
        Err("Choose a .md, .markdown, .mdx or .csv file.".into())
    }
}

#[tauri::command]
pub async fn open_folder(
    app: AppHandle,
    store: State<'_, FolderStore>,
    reconnect: Option<String>,
) -> Result<Option<Value>, String> {
    let mut picker = app.dialog().file();
    // The saved path is a picker hint, never permission to open a folder.
    let expected = reconnect
        .as_deref()
        .map(beepky_folders::absolute_path)
        .transpose()
        .map_err(|e| e.to_string())?;
    if let Some(dir) = &expected {
        picker = picker.set_title("Reconnect location").set_directory(dir);
    }
    let Some(folder) = picker.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = folder.into_path().map_err(|e| e.to_string())?;
    if expected.is_some_and(|dir| dir != path) {
        return Err("Choose the original folder to reconnect it, or use Add location for a different folder.".into());
    }
    folder_target(&store, path).await.map(Some)
}

async fn folder_target(store: &FolderStore, path: PathBuf) -> Result<Value, String> {
    let path = path.to_str().ok_or("Choose a folder with a UTF-8 path.")?;
    let root = store
        .remember_folder(path.to_owned())
        .await
        .map_err(|e| e.to_string())?;
    let mut root = root.ok_or("Choose a folder, not a link.")?;
    root["id"] = root["path"].clone();
    Ok(root)
}

// Old development workspaces can outlive the app that registered their folders.
// Ask once for missing approvals, not once per restored sidebar entry.
#[tauri::command]
pub async fn restore_locations(
    app: AppHandle,
    store: State<'_, FolderStore>,
    paths: Vec<String>,
) -> Result<(), String> {
    let mut missing = Vec::new();
    for path in paths {
        // Leave ambiguous or oversized names to the native picker.
        if !std::path::Path::new(&path).is_absolute()
            || path.len() > 160
            || path.chars().any(|c| {
                c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            continue;
        }
        if store.root_path(&path).is_err() {
            missing.push(path);
        }
    }
    if missing.is_empty() || missing.len() > 8 {
        return Ok(());
    }
    let folders = missing.join("\n");
    if !app
        .dialog()
        .message(format!(
            "Allow Beepky to read and edit documents in these saved locations?\n\n{folders}"
        ))
        .title("Restore locations")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
        .blocking_show()
    {
        return Ok(());
    }
    for path in missing {
        // Missing or moved folders keep their individual reconnect action.
        if let Err(error) = store.remember_folder(path).await {
            eprintln!("Could not restore location: {error}");
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn disconnect_folder(store: State<'_, FolderStore>, id: String) -> Result<(), String> {
    store.disconnect_folder(id).await.map_err(|e| e.to_string())
}

async fn file_target(store: &FolderStore, file: PathBuf) -> Result<Value, String> {
    let path = file
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Choose a Markdown, MDX or CSV file.")?
        .to_owned();
    document(&path)?;
    let root = store.remember_file(file).await.map_err(|e| e.to_string())?;
    Ok(json!({"root":root,"path":path}))
}

#[tauri::command]
pub async fn incoming_files(
    app: AppHandle,
    store: State<'_, FolderStore>,
    incoming: State<'_, Incoming>,
) -> Result<Vec<Value>, String> {
    let files = incoming.take()?;
    let mut targets = Vec::new();
    for (path, position) in files {
        let target = if path.is_dir() {
            // A whole folder grants more access than opening a single document.
            if !app
                .dialog()
                .message(format!(
                    "Allow Beepky to read and edit documents in {}?",
                    path.display()
                ))
                .title("Add location")
                .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
                .blocking_show()
            {
                if let Some(point) = position {
                    targets.push(json!({"position": point, "cancelled": true}));
                }
                continue;
            }
            folder_target(&store, path)
                .await
                .map(|location| json!({"location": location}))
        } else {
            file_target(&store, path).await
        };
        // Consume one captured destination per dropped path, including errors and folders.
        let mut item = target.unwrap_or_else(|error| json!({"error": error}));
        if let Some(point) = position {
            item["position"] = json!(point);
        }
        targets.push(item);
    }
    Ok(targets)
}

#[tauri::command]
pub async fn open_file(
    app: AppHandle,
    store: State<'_, FolderStore>,
) -> Result<Vec<Value>, String> {
    let files = app
        .dialog()
        .file()
        .add_filter("Markdown, MDX and CSV", &["md", "markdown", "mdx", "csv"])
        .blocking_pick_files()
        .unwrap_or_default();
    let mut targets = Vec::with_capacity(files.len());
    for file in files {
        let target = match file.into_path() {
            Ok(path) => file_target(&store, path).await,
            Err(error) => Err(error.to_string()),
        };
        targets.push(target.unwrap_or_else(|error| json!({"error": error})));
    }
    Ok(targets)
}

#[tauri::command]
pub async fn save_destination(
    app: AppHandle,
    store: State<'_, FolderStore>,
    name: String,
    location: Option<String>,
    beside: Option<String>,
) -> Result<Option<Value>, String> {
    let lower = name.to_ascii_lowercase();
    let (label, extensions): (_, &[&str]) = if lower.ends_with(".csv") {
        ("CSV", &["csv"])
    } else if lower.ends_with(".mdx") {
        ("MDX", &["mdx"])
    } else {
        ("Markdown and MDX", &["md", "markdown", "mdx"])
    };
    let mut picker = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter(label, extensions);
    if let Some(id) = location {
        // A moved or disconnected origin must not prevent saving the new draft.
        let directory = match beside {
            Some(path) => store.document_directory(&id, &path),
            None => store.root_path(&id),
        };
        if let Ok(dir) = directory {
            picker = picker.set_directory(dir);
        }
    }
    let Some(file) = picker.blocking_save_file() else {
        return Ok(None);
    };
    let mut file = file.into_path().map_err(|e| e.to_string())?;
    if file.extension().is_none() {
        file.set_extension(extensions[0]);
    }
    if !file
        .extension()
        .is_some_and(|ext| extensions.iter().any(|kind| ext.eq_ignore_ascii_case(kind)))
    {
        return Err("Save using the original file format.".into());
    }
    let mut target = file_target(&store, file).await?;
    let id = target["root"]["id"].as_str().ok_or("Missing file grant")?;
    let path = target["path"].as_str().ok_or("Missing file name")?;
    // Approval in the app is bound to the exact version observed here. Creation
    // uses NOREPLACE and must never retry a failed read as an overwrite.
    match store
        .folder_files(id.to_owned(), path.to_owned(), None, true)
        .await
    {
        Ok(existing) => target["version"] = existing["version"].clone(),
        Err(error) if error.kind() == ErrorKind::NotFound => (),
        Err(error) => return Err(error.to_string()),
    }
    Ok(Some(target))
}

#[tauri::command]
pub async fn file_icon_header(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
) -> Result<Option<String>, String> {
    document(&path)?;
    store
        .file_icon_header(id, path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_title(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
) -> Result<Option<String>, String> {
    document(&path)?;
    store.file_title(id, path).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn find_files(
    store: State<'_, FolderStore>,
    id: String,
    query: String,
    titles: Option<bool>,
    wiki_from: Option<String>,
) -> Result<Value, String> {
    if let Some(from) = wiki_from {
        document(&from)?;
        return store
            .wiki_files(id, from, query)
            .await
            .map_err(|e| e.to_string());
    }
    store
        .find_files(id, query, titles.unwrap_or_default())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn folder_files(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    read: bool,
    query: Option<String>,
    titles: Option<bool>,
    hide_empty: Option<bool>,
) -> Result<Value, String> {
    if read {
        document(&path)?;
        store.folder_files(id, path, None, true).await
    } else {
        store
            .editor_entries(
                id,
                path,
                query,
                titles.unwrap_or_default(),
                hide_empty.unwrap_or(true),
            )
            .await
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn folder_images(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
) -> Result<Value, String> {
    store
        .folder_images(id, path)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn read_image(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    store
        .read_image(id, path)
        .await
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn move_folder_file(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    folder: String,
) -> Result<(), String> {
    store
        .move_folder_file(id, path, folder)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_folder_file(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    content: String,
    version: Option<String>,
) -> Result<Value, String> {
    document(&path)?;
    store
        .save_folder_file(id, path, content, version)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn git_repositories(
    store: State<'_, FolderStore>,
    ids: Vec<String>,
) -> Result<Vec<(String, bool)>, String> {
    Ok(ids
        .into_iter()
        .filter(|id| crate::platform::git::is_repository(&store, id))
        .map(|id| {
            let trusted = store.git_trusted(&id).unwrap_or(false);
            (id, trusted)
        })
        .collect())
}

#[tauri::command]
pub async fn set_git_trust(
    store: State<'_, FolderStore>,
    id: String,
    trusted: bool,
) -> Result<(), String> {
    if trusted && !crate::platform::git::is_repository(&store, &id) {
        return Err("Choose the Git repository root again.".into());
    }
    store.set_git_trust(&id, trusted).map_err(|e| e.to_string())
}

fn require_git_trust(store: &FolderStore, id: &str) -> Result<(), String> {
    if !store.git_trusted(id).map_err(|e| e.to_string())? {
        return Err("Trust this repository before using Git.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn project_git(
    store: State<'_, FolderStore>,
    id: String,
    action: crate::platform::git::Action,
) -> Result<Value, String> {
    require_git_trust(&store, &id)?;
    crate::platform::git::project(&store, &id, action).await
}

#[tauri::command]
pub async fn file_git(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    version: String,
    expected: crate::platform::git::Expected,
) -> Result<Value, String> {
    require_git_trust(&store, &id)?;
    crate::platform::git::review(&store, id, path, version, expected).await
}

#[tauri::command]
pub fn quit(app: AppHandle, restart: Option<bool>) {
    if restart == Some(true) {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

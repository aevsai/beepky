pub mod mcp;

use beepky_folders::FolderStore;
use serde_json::{Value, json};
use std::{
    io::ErrorKind,
    path::{Component, Path, PathBuf},
};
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

// macOS syncs ordinary files here. Never create a local stand-in for a missing Drive.
fn icloud_drive() -> Result<PathBuf, String> {
    let drive = dirs::home_dir()
        .ok_or("Missing home folder")?
        .join("Library/Mobile Documents/com~apple~CloudDocs");
    beepky_folders::open_absolute(&drive, true).map_err(|_| {
        "iCloud Drive is unavailable. Enable iCloud Drive in System Settings and check access in Finder."
    })?;
    Ok(drive)
}

// The native picker can navigate away from its starting directory.
fn check_destination(path: &Path, drive: Option<&Path>) -> Result<(), String> {
    if let Some(drive) = drive
        && (!path.starts_with(drive) || path.components().any(|c| c == Component::ParentDir))
    {
        return Err("Choose a destination inside iCloud Drive.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn open_folder(
    app: AppHandle,
    store: State<'_, FolderStore>,
    icloud: Option<bool>,
) -> Result<Option<Value>, String> {
    let drive = icloud.unwrap_or_default().then(icloud_drive).transpose()?;
    let mut picker = app.dialog().file();
    if let Some(dir) = &drive {
        picker = picker
            .set_directory(dir)
            .set_title("Add iCloud Drive Folder");
    }
    let Some(folder) = picker.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = folder.into_path().map_err(|e| e.to_string())?;
    check_destination(&path, drive.as_deref())?;
    let path = path.to_str().ok_or("Choose a folder with a UTF-8 path.")?;
    let root = store
        .remember_folder(path.to_owned())
        .await
        .map_err(|e| e.to_string())?;
    root.map(Some)
        .ok_or_else(|| "Choose a folder, not a link.".into())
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
    store: State<'_, FolderStore>,
    incoming: State<'_, Incoming>,
) -> Result<Vec<Value>, String> {
    let files = incoming.take()?;
    let mut targets = Vec::new();
    for path in files {
        targets.push(file_target(&store, path).await?);
    }
    Ok(targets)
}

#[tauri::command]
pub async fn open_file(
    app: AppHandle,
    store: State<'_, FolderStore>,
) -> Result<Option<Value>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Markdown, MDX and CSV", &["md", "markdown", "mdx", "csv"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    file_target(&store, file.into_path().map_err(|e| e.to_string())?)
        .await
        .map(Some)
}

#[tauri::command]
pub async fn save_destination(
    app: AppHandle,
    store: State<'_, FolderStore>,
    name: String,
    location: Option<String>,
    beside: Option<String>,
    icloud: Option<bool>,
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
    let drive = icloud.unwrap_or_default().then(icloud_drive).transpose()?;
    if let Some(dir) = &drive {
        picker = picker.set_directory(dir).set_title("Save to iCloud Drive");
    } else if let Some(id) = location {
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
    check_destination(&file, drive.as_deref())?;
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
pub async fn project_git(
    store: State<'_, FolderStore>,
    id: String,
    action: crate::platform::git::Action,
) -> Result<Value, String> {
    crate::platform::git::project(&store, &id, action).await
}

#[tauri::command]
pub async fn file_git(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    version: String,
    message: Option<String>,
    expected: crate::platform::git::Expected,
) -> Result<Value, String> {
    crate::platform::git::review(&store, id, path, version, message, expected).await
}

#[tauri::command]
pub fn quit(app: AppHandle, restart: Option<bool>) {
    if restart == Some(true) {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

#[test]
fn icloud_picker_stays_in_drive_without_restricting_local_pickers() {
    let drive = Some(Path::new("/Drive"));
    assert!(check_destination(Path::new("/Drive/Notes/a.md"), drive).is_ok());
    assert!(check_destination(Path::new("/Drive Copy/a.md"), drive).is_err());
    assert!(check_destination(Path::new("/Drive/../a.md"), drive).is_err());
    assert!(check_destination(Path::new("/Local/a.md"), None).is_ok());
}

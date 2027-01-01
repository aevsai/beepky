pub mod mcp;
pub mod watch;

use beepky_folders::FolderStore;
use serde_json::{Value, json};
use std::{io::ErrorKind, path::PathBuf};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::platform::Incoming;

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn file_default(extension: String, set: bool) -> Result<bool, String> {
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
        let content_type = match extension.as_str() {
            "md" => UTType::typeWithIdentifier(ns_string!("net.daringfireball.markdown")),
            // Finder prefers Obsidian’s exported type over our imported one when installed.
            "canvas" => UTType::typeWithFilenameExtension(ns_string!("canvas")),
            _ => return Err("Unsupported file type.".into()),
        }
        .filter(|ty| !ty.isDynamic())
        .ok_or_else(|| format!("macOS couldn't identify the .{extension} file type."))?;
        let workspace = NSWorkspace::sharedWorkspace();
        if !set {
            return Ok(workspace
                .URLForApplicationToOpenContentType(&content_type)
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
            &content_type,
            Some(&completion),
        );
    }
    rx.recv().await.ok_or("macOS didn't confirm the change.")?
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn show_in_finder(
    store: State<'_, FolderStore>,
    id: String,
    path: String,
) -> Result<(), String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;

    let selected = if path.is_empty() {
        store.root_path(&id)
    } else {
        store
            .document_directory(&id, &path)
            .map(|parent| parent.join(path.rsplit('/').next().unwrap()))
    }
    .map_err(|e| e.to_string())?;
    let name = NSString::from_str(selected.to_str().ok_or("Invalid path")?);
    if !NSWorkspace::sharedWorkspace()
        .selectFile_inFileViewerRootedAtPath(Some(&name), &NSString::new())
    {
        return Err("Couldn’t show this item in Finder.".into());
    }
    Ok(())
}

fn document(path: &str) -> Result<(), String> {
    if beepky_folders::is_editor_file(path) {
        Ok(())
    } else {
        Err("Choose a .md, .markdown, .mdx, .csv or .canvas file.".into())
    }
}

#[cfg(target_os = "macos")]
fn provider_drives(storage: &std::path::Path) -> Vec<PathBuf> {
    let mut drives = Vec::new();
    let Ok(entries) = std::fs::read_dir(storage) else {
        return drives;
    };
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        // macOS may allow discovery but deny opening a provider until the user picks it.
        if name.chars().any(char::is_control) || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let mut path = entry.path();
        match name.split(['-', ' ']).next() {
            Some("GoogleDrive") => {
                path.push("My Drive");
                match path.symlink_metadata() {
                    Ok(meta) if meta.is_dir() => (),
                    Err(error) if error.kind() == ErrorKind::PermissionDenied => (),
                    _ => continue,
                }
            }
            Some("OneDrive" | "Dropbox") => (),
            _ => continue,
        }
        drives.push(path);
    }
    drives.sort();
    drives
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn cloud_drives() -> Result<Vec<PathBuf>, String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let library = dirs::home_dir()
        .ok_or("Missing home directory")?
        .join("Library");
    let mut drives = provider_drives(&library.join("CloudStorage"));
    let icloud = library.join("Mobile Documents/com~apple~CloudDocs");
    let path = icloud.to_str().ok_or("Expected a UTF-8 home directory.")?;
    if NSFileManager::defaultManager().isUbiquitousItemAtURL(&NSURL::fileURLWithPath_isDirectory(
        &NSString::from_str(path),
        true,
    )) && icloud.symlink_metadata().is_ok_and(|meta| meta.is_dir())
    {
        drives.insert(0, icloud);
    }
    Ok(drives)
}

#[cfg(target_os = "macos")]
fn beepky_folder(drive: &std::path::Path) -> std::io::Result<PathBuf> {
    use rustix::fs::{Mode, mkdirat};

    // Pin the existing Drive directory. Never create a local imitation or follow a link.
    let dir = beepky_folders::open_absolute(drive, true)?;
    match mkdirat(&dir, "Beepky", Mode::RWXU) {
        Ok(()) | Err(rustix::io::Errno::EXIST) => (),
        Err(error) => return Err(error.into()),
    }
    let path = drive.join("Beepky");
    beepky_folders::open_absolute(&path, true)?;
    Ok(path)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn cloud_location(
    app: AppHandle,
    store: State<'_, FolderStore>,
    drive: PathBuf,
) -> Result<Option<Value>, String> {
    // Only a freshly discovered mount can be granted, never a path supplied by the WebView.
    let drive = cloud_drives()
        .await?
        .into_iter()
        .find(|mounted| *mounted == drive)
        .ok_or("Drive unavailable. Check Finder and try again.")?;
    if !app
        .dialog()
        .message(format!(
            "Allow Beepky to read and edit files in this folder? It will be created if needed and used by default for new files. Existing files won’t move.\n\n{}",
            drive.join("Beepky").display()
        ))
        .title("Use this cloud drive?")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
        .blocking_show()
    {
        return Ok(None);
    }
    let folder = match beepky_folder(&drive) {
        Err(error) if error.kind() == ErrorKind::PermissionDenied => {
            // A confirmation dialog alone doesn't give macOS File Provider access.
            let Some(picked) = app
                .dialog()
                .file()
                .set_title("Choose this drive folder to allow Beepky access")
                .set_directory(&drive)
                .blocking_pick_folder()
            else {
                return Ok(None);
            };
            let picked = picked.into_path().map_err(|e| e.to_string())?;
            if picked != drive && picked != drive.join("Beepky") {
                return Err("Choose the original drive folder or its Beepky folder.".into());
            }
            if picked == drive {
                beepky_folder(&drive)
            } else {
                Ok(picked)
            }
        }
        result => result,
    }
    .map_err(|error| match error.kind() {
        ErrorKind::PermissionDenied => "Allow drive access in System Settings → Privacy & Security → Files & Folders, then try again.".to_owned(),
        _ => format!("Couldn’t open the Beepky folder: {error}"),
    })?;
    folder_target(&store, folder).await.map(Some)
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn finds_mounted_accounts_without_creating_or_following_links() {
    let temp = tempfile::tempdir().unwrap();
    let storage = temp.path().canonicalize().unwrap();
    let expected = [
        "Dropbox",
        "GoogleDrive-personal/My Drive",
        "GoogleDrive-work/My Drive",
        "OneDrive-Company",
    ]
    .map(|name| storage.join(name));
    for path in &expected {
        std::fs::create_dir_all(path).unwrap();
    }
    use std::os::unix::fs::PermissionsExt;
    // Listing a provider is not required for discovery.
    std::fs::set_permissions(&expected[1], std::fs::Permissions::from_mode(0o000)).unwrap();
    std::fs::create_dir(storage.join("GoogleDrive-offline")).unwrap();
    std::fs::create_dir(storage.join("Other")).unwrap();
    std::os::unix::fs::symlink("Other", storage.join("Dropbox-link")).unwrap();
    let found = provider_drives(&storage);
    std::fs::set_permissions(&expected[1], std::fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(found, expected);
    assert!(!storage.join("GoogleDrive-offline/My Drive").exists());
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn cloud_creates_only_the_beepky_folder_and_never_follows_links() {
    let home = tempfile::tempdir().unwrap();
    let drive = home.path().canonicalize().unwrap().join("drive");
    assert!(beepky_folder(&drive).is_err());
    assert!(!drive.exists());
    std::fs::create_dir(&drive).unwrap();
    let folder = drive.join("Beepky");
    assert_eq!(beepky_folder(&drive).unwrap(), folder);
    std::fs::write(folder.join("note.md"), "synced").unwrap();
    assert_eq!(beepky_folder(&drive).unwrap(), folder);
    assert_eq!(std::fs::read(folder.join("note.md")).unwrap(), b"synced");
    std::fs::rename(&folder, drive.join("other")).unwrap();
    std::os::unix::fs::symlink("other", &folder).unwrap();
    assert!(beepky_folder(&drive).is_err());
}

// The location palette can see child directory names, never file contents or a grant.
#[cfg(target_os = "macos")]
fn child_folders(directory: &str) -> std::io::Result<Vec<String>> {
    use rustix::fs::{AtFlags, Dir, FileType, statat};

    let path = beepky_folders::absolute_path(directory)?;
    if path
        .iter()
        .any(|part| part.as_encoded_bytes().starts_with(b"."))
    {
        return Err(ErrorKind::PermissionDenied.into());
    }
    let folder = beepky_folders::open_absolute(&path, true)?;
    let mut names = Vec::new();
    for entry in Dir::read_from(&folder)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().to_str() else {
            continue;
        };
        if name.starts_with('.') || name.chars().any(char::is_control) {
            continue;
        }
        let directory = match entry.file_type() {
            FileType::Directory => true,
            FileType::Unknown => statat(&folder, name, AtFlags::SYMLINK_NOFOLLOW)
                .is_ok_and(|stat| FileType::from_raw_mode(stat.st_mode) == FileType::Directory),
            _ => false,
        };
        if directory {
            names.push(name.to_owned());
        }
    }
    Ok(names)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn location_folders(directory: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || child_folders(&directory))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn location_picker_lists_only_visible_immediate_folders() {
    let temp = tempfile::Builder::new().prefix("beepky").tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    std::fs::create_dir_all(root.join("My Notes/Trips")).unwrap();
    std::fs::create_dir(root.join(".hidden")).unwrap();
    std::fs::write(root.join("file.md"), "private").unwrap();
    std::os::unix::fs::symlink("My Notes", root.join("link")).unwrap();
    let list = |path: &str| child_folders(root.join(path).to_str().unwrap());
    assert_eq!(list("").unwrap(), ["My Notes"]);
    assert_eq!(list("My Notes").unwrap(), ["Trips"]);
    assert!(list("link").is_err());
    assert!(list(".hidden").is_err());
    assert!(list("..").is_err());
}

#[tauri::command]
pub async fn open_folder(
    app: AppHandle,
    store: State<'_, FolderStore>,
    reconnect: Option<String>,
    directory: Option<String>,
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
    } else if let Some(directory) = directory {
        let dir = beepky_folders::absolute_path(&directory).map_err(|e| e.to_string())?;
        picker = picker.set_directory(dir);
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
        .ok_or("Choose a Markdown, MDX, CSV or Canvas file.")?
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
        .add_filter(
            "Markdown, MDX, CSV and Canvas",
            &["md", "markdown", "mdx", "csv", "canvas"],
        )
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
    } else if lower.ends_with(".canvas") {
        ("JSON Canvas", &["canvas"])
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
    directory: Option<bool>,
    destination_id: Option<String>,
    new_name: Option<String>,
) -> Result<(), String> {
    store
        .move_folder_entry(
            id,
            path,
            folder,
            directory.unwrap_or(false),
            destination_id,
            new_name,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_folder_file(
    window: tauri::WebviewWindow,
    store: State<'_, FolderStore>,
    id: String,
    path: String,
    version: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Delete documents from the main window.".into());
    }
    store
        .delete_folder_file(id, path, version)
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

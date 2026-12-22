#![cfg(target_os = "ios")]

use std::{fs, io::Read, path::Path};
use tauri::{AppHandle, Manager};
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
    let mut text = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(512 * 1024 + 1).read_to_string(&mut text))
        .map_err(|e| e.to_string())?;
    if text.len() > 512 * 1024 {
        return Err("Choose a file up to 512 KB.".into());
    }
    Ok((name.to_owned(), text))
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

#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![import_documents, export_document])
        .run(tauri::generate_context!())
        .expect("Failed to run Beepky");
}

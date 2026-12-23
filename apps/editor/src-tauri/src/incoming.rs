use std::{path::PathBuf, sync::Mutex};
use tauri::RunEvent;

// File associations can open documents before the webview subscribes.
#[derive(Default)]
pub struct Incoming(Mutex<Vec<PathBuf>>);

impl Incoming {
    #[cfg(not(target_os = "ios"))]
    pub fn new(args: impl Iterator<Item = std::ffi::OsString>) -> Self {
        let files = args
            .filter(|arg| {
                !cfg!(target_os = "macos") && beepky_folders::is_editor_file(&arg.to_string_lossy())
            })
            .filter_map(|arg| std::path::absolute(arg).ok())
            .collect();
        Self(Mutex::new(files))
    }

    pub fn take(&self) -> Result<Vec<PathBuf>, String> {
        Ok(std::mem::take(
            &mut *self.0.lock().map_err(|e| e.to_string())?,
        ))
    }

    pub fn enqueue(&self, _event: &RunEvent) -> bool {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let RunEvent::Opened { urls } = _event {
            match self.0.lock() {
                Ok(mut files) => {
                    files.extend(urls.iter().filter_map(|url| url.to_file_path().ok()));
                    return !files.is_empty();
                }
                Err(error) => eprintln!("Could not receive documents: {error}"),
            }
        }
        false
    }
}

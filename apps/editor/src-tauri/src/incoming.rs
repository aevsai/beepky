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

    pub fn enqueue(&self, event: &RunEvent) -> bool {
        match event {
            #[cfg(not(target_os = "ios"))]
            RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::DragDrop(drop),
                ..
            } => self.enqueue_drop(label, drop),
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            RunEvent::Opened { urls } => {
                self.append(urls.iter().filter_map(|url| url.to_file_path().ok()))
            }
            _ => false,
        }
    }

    #[cfg(not(target_os = "ios"))]
    fn enqueue_drop(&self, label: &str, event: &tauri::DragDropEvent) -> bool {
        match event {
            tauri::DragDropEvent::Drop { paths, .. } if label == "main" => {
                self.append(paths.iter().cloned())
            }
            _ => false,
        }
    }

    fn append(&self, paths: impl Iterator<Item = PathBuf>) -> bool {
        match self.0.lock() {
            Ok(mut files) => {
                let before = files.len();
                files.extend(paths);
                files.len() > before
            }
            Err(error) => {
                eprintln!("Could not receive documents: {error}");
                false
            }
        }
    }
}

#[cfg(all(test, not(target_os = "ios")))]
#[test]
fn only_completed_main_window_drops_reach_the_open_queue() {
    use tauri::DragDropEvent;
    let incoming = Incoming::default();
    let paths = vec![PathBuf::from("note.md"), PathBuf::from("folder")];
    let position = tauri::PhysicalPosition::new(0., 0.);
    let drop = DragDropEvent::Drop {
        paths: paths.clone(),
        position,
    };
    assert!(!incoming.enqueue_drop(
        "main",
        &DragDropEvent::Enter {
            paths: paths.clone(),
            position
        }
    ));
    assert!(!incoming.enqueue_drop("capture", &drop));
    assert!(incoming.enqueue_drop("main", &drop));
    assert_eq!(incoming.take().unwrap(), paths);
    assert!(incoming.take().unwrap().is_empty());
}

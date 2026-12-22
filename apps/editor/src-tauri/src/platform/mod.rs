#[cfg(target_os = "macos")]
pub mod agent;
#[cfg(unix)]
pub mod draft;
pub mod git;
pub mod mcp_install;

use std::{path::PathBuf, sync::Mutex};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, RunEvent, WebviewWindow};

// Keep one webview and one writer for the file, including its live undo stack.
#[derive(Default)]
pub struct SmallWindow(Mutex<Option<Frame>>);

struct Frame {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
    on_top: bool,
}

impl Frame {
    fn capture(window: &WebviewWindow) -> tauri::Result<Self> {
        Ok(Self {
            position: window.outer_position()?,
            size: window.inner_size()?,
            maximized: window.is_maximized()?,
            on_top: window.is_always_on_top()?,
        })
    }

    fn restore(&self, window: &WebviewWindow) -> tauri::Result<()> {
        window.set_always_on_top(self.on_top)?;
        window.set_size(self.size)?;
        window.set_position(self.position)?;
        if self.maximized {
            window.maximize()?;
        }
        Ok(())
    }
}

impl SmallWindow {
    pub fn toggle(&self, window: &WebviewWindow) -> tauri::Result<bool> {
        let mut saved = self
            .0
            .lock()
            .map_err(|_| std::io::Error::other("Window state unavailable"))?;
        if window.is_fullscreen()? {
            return Err(std::io::Error::other(
                "Leave full screen before changing the window size.",
            )
            .into());
        }
        if let Some(frame) = saved.as_ref() {
            frame.restore(window)?;
            *saved = None;
            return Ok(false);
        }
        let frame = Frame::capture(window)?;
        let size = LogicalSize::new(420.0, 440.0);
        let mut position = frame.position;
        position.x += (frame.size.width as i32
            - size.to_physical::<i32>(window.scale_factor()?).width)
            .max(0);
        if frame.maximized {
            window.unmaximize()?;
        }
        let result = window
            .set_size(size)
            .and_then(|_| window.set_position(position))
            .and_then(|_| window.set_always_on_top(true));
        if let Err(error) = result {
            frame.restore(window)?;
            return Err(error);
        }
        *saved = Some(frame);
        Ok(true)
    }
}

// File associations can open documents before the webview subscribes.
pub struct Incoming(Mutex<Vec<PathBuf>>);

impl Incoming {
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
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = _event {
            match self.0.lock() {
                Ok(mut files) => {
                    files.extend(urls.iter().filter_map(|url| url.to_file_path().ok()))
                }
                Err(error) => eprintln!("Could not receive Finder files: {error}"),
            }
            return true;
        }
        false
    }
}

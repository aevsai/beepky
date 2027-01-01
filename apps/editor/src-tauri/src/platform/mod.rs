#[cfg(target_os = "macos")]
pub mod agent;
#[cfg(unix)]
pub mod draft;
pub mod git;
pub mod mcp_install;
pub mod mcp_sessions;

pub use crate::incoming::Incoming;

#[cfg(target_os = "macos")]
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

#[cfg(target_os = "macos")]
struct Frame {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
    on_top: bool,
}

#[cfg(target_os = "macos")]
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

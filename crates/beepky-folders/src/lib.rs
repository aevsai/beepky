//! Local folder operations. Each application supplies its own private grant directory.
#![cfg(unix)]

mod platform;
pub use platform::{FolderStore, absolute_path, open_absolute, update_text_file};

pub fn is_editor_file(path: &str) -> bool {
    path.rsplit_once('.').is_some_and(|(_, ext)| {
        ["md", "markdown", "csv"]
            .iter()
            .any(|kind| ext.eq_ignore_ascii_case(kind))
    })
}

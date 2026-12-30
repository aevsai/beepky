//! Local folder operations. Each application supplies its own private grant directory.

mod platform;
pub use platform::{
    FolderStore, absolute_path, document_preview, open_absolute, page_preview, page_title,
    search_snippet, update_text_file,
};

pub fn is_ignored_name(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "node_modules"
                | "target"
                | "dist"
                | "build"
                | "vendor"
                | "coverage"
                | "__pycache__"
                | "venv"
                | "out"
                | "deriveddata"
        )
}

pub fn is_editor_file(path: &str) -> bool {
    is_assistant_file(path)
        || path.rsplit_once('.').is_some_and(|(_, ext)| {
            ext.eq_ignore_ascii_case("mdx") || ext.eq_ignore_ascii_case("canvas")
        })
}

// Existing MCP location grants cover saved Markdown and CSV, not MDX or Canvas.
pub fn is_assistant_file(path: &str) -> bool {
    path.rsplit_once('.').is_some_and(|(_, ext)| {
        ["md", "markdown", "csv"]
            .iter()
            .any(|kind| ext.eq_ignore_ascii_case(kind))
    })
}

//! Each stdio server holds a shared lock for the lifetime of its MCP session.
use beepky_folders::open_absolute;
use std::{
    collections::BTreeSet,
    fs::{self, File, TryLockError},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub struct Session {
    path: PathBuf,
    _lock: File,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub fn announce(data: &Path, name: &str) -> io::Result<Session> {
    // Client names are self-reported display labels, never paths or permissions.
    let name = match name.trim().to_ascii_lowercase().as_str() {
        "claude" | "claude-ai" | "claude desktop" | "claude-desktop" => "Claude Desktop",
        "claude-code" | "claude code" => "Claude Code",
        "codex" | "codex-cli" | "codex-mcp-client" | "codex_cli_rs" => "Codex",
        n if n == "pi" || n.starts_with("pi-mcp-") => "Pi",
        _ => name.trim(),
    };
    let name: String = name.chars().filter(|c| !c.is_control()).take(60).collect();
    let dir = data.join(".mcp-sessions");
    fs::create_dir_all(&dir)?;
    open_absolute(&dir, true)?;
    let path = dir.join(Uuid::new_v4().to_string());
    let pending = path.with_extension("tmp");
    let mut file = File::create_new(&pending)?;
    file.write_all(if name.is_empty() {
        b"Unknown app"
    } else {
        name.as_bytes()
    })?;
    file.lock_shared()?;
    fs::rename(pending, &path)?;
    Ok(Session { path, _lock: file })
}

pub fn connected(data: &Path) -> io::Result<BTreeSet<String>> {
    let mut apps = BTreeSet::new();
    let dir = data.join(".mcp-sessions");
    match open_absolute(&dir, true) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(apps),
        result => result?,
    };
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if Uuid::parse_str(&entry.file_name().to_string_lossy()).is_err() {
            continue;
        }
        let path = entry.path();
        let file = match open_absolute(&path, false) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            result => result?,
        };
        match file.try_lock() {
            Err(TryLockError::WouldBlock) => {
                let mut name = String::new();
                file.take(240).read_to_string(&mut name)?;
                apps.insert(name);
            }
            // A killed server releases its lock without running Drop.
            Ok(()) => {
                drop(file);
                let _ = fs::remove_file(path);
            }
            Err(TryLockError::Error(e)) => return Err(e),
        }
    }
    Ok(apps)
}

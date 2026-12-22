use rustix::fs::{Mode, OFlags, open, openat};
use std::fs::File;
use std::io;
use std::path::{Component, Path, PathBuf};

pub fn absolute_path(raw: &str) -> io::Result<PathBuf> {
    let invalid = |reason| io::Error::new(io::ErrorKind::InvalidInput, reason);
    if raw.is_empty() || raw.len() > 4096 || raw.chars().any(char::is_control) {
        return Err(invalid("Invalid file path"));
    }
    let path = if let Some(rest) = raw.strip_prefix("~/") {
        let home = std::env::var_os("HOME").ok_or_else(|| invalid("No home directory"))?;
        PathBuf::from(home).join(rest.trim_start_matches('/'))
    } else {
        PathBuf::from(raw)
    };
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return Err(invalid("Use an absolute file path or ~/ without '..'"));
    }
    Ok(path)
}

/// Pin each directory before descending so a symlink swap cannot redirect a read.
pub fn open_absolute(path: &Path, directory: bool) -> io::Result<File> {
    let read = OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW;
    let mut components = path.components().peekable();
    if components.next() != Some(Component::RootDir) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected absolute path",
        ));
    }
    let mut parent = open("/", read | OFlags::DIRECTORY, Mode::empty())?;
    while let Some(component) = components.next() {
        let Component::Normal(name) = component else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Invalid path component",
            ));
        };
        if components.peek().is_none() {
            let flags = if directory {
                OFlags::DIRECTORY
            } else {
                OFlags::NONBLOCK
            };
            return Ok(openat(&parent, name, read | flags, Mode::empty())?.into());
        }
        parent = openat(&parent, name, read | OFlags::DIRECTORY, Mode::empty())?;
    }
    if directory {
        Ok(parent.into())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected file path",
        ))
    }
}

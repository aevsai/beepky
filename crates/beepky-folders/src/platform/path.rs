use rustix::fs::{Mode, OFlags, open, openat};
use std::fs::File;
use std::io;
use std::path::{Component, Path, PathBuf};

// macOS can reassign st_dev on reboot. Query the pinned descriptor, not a path
// that could have been replaced since open_absolute returned.
#[cfg(target_os = "macos")]
pub(super) fn volume_uuid(dir: &File) -> Option<String> {
    use std::os::fd::AsRawFd;

    let mut attrs = libc::attrlist {
        bitmapcount: libc::ATTR_BIT_MAP_COUNT,
        volattr: libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID,
        reserved: 0,
        commonattr: 0,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    #[repr(C)]
    struct Volume {
        length: u32,
        uuid: [u8; 16],
    }
    let mut result = Volume {
        length: 0,
        uuid: [0; 16],
    };
    // SAFETY: the single requested attribute follows the four-byte length.
    let status = unsafe {
        libc::fgetattrlist(
            dir.as_raw_fd(),
            (&raw mut attrs).cast(),
            (&raw mut result).cast(),
            size_of::<Volume>(),
            0,
        )
    };
    (status == 0 && result.length as usize == size_of::<Volume>() && result.uuid != [0; 16])
        .then(|| uuid::Uuid::from_bytes(result.uuid).to_string())
}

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
        // A macOS file picker grant covers the selection, not listings of its ancestors.
        #[cfg(target_os = "macos")]
        let traverse = read | OFlags::from_bits_retain(libc::O_SEARCH as u32);
        #[cfg(not(target_os = "macos"))]
        let traverse = read | OFlags::DIRECTORY;
        parent = openat(&parent, name, traverse, Mode::empty())?;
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

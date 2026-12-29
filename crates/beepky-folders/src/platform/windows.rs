use super::{MAX, text, version};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Component, Path, PathBuf, Prefix},
    ptr,
    sync::Arc,
};
use uuid::Uuid;
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE, GetFileInformationByHandle,
    MoveFileExW, MoveFileW, ReplaceFileW,
};

// Keep every ancestor open without FILE_SHARE_DELETE so it cannot be renamed
// or replaced with a junction between checking a grant and using it.
#[derive(Clone)]
pub(super) struct Directory {
    path: PathBuf,
    pins: Vec<Arc<File>>,
}

fn validate(path: &Path) -> io::Result<()> {
    let mut parts = path.components();
    if !matches!(parts.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        || parts.next() != Some(Component::RootDir)
        || !parts
            .all(|part| matches!(part, Component::Normal(s) if s.to_str().is_some_and(valid_name)))
    {
        return Err(io::Error::other("Choose an absolute path on a local drive"));
    }
    Ok(())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name.ends_with(['.', ' '])
        && !name.contains([':', '/', '\\'])
        && !name.chars().any(char::is_control)
}

pub fn absolute_path(raw: &str) -> io::Result<PathBuf> {
    let path = PathBuf::from(raw);
    validate(&path)?;
    Ok(path)
}

fn info(file: &File) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // Both the borrowed handle and the output buffer live through the call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(info)
}

pub(super) fn identity(dir: &Directory) -> io::Result<(u64, u64)> {
    let meta = info(dir.pins.last().unwrap())?;
    Ok((
        meta.dwVolumeSerialNumber.into(),
        (u64::from(meta.nFileIndexHigh) << 32) | u64::from(meta.nFileIndexLow),
    ))
}

fn checked(path: &Path, directory: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)?;
    let meta = file.metadata()?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || if directory {
            !meta.is_dir()
        } else {
            !meta.is_file() || info(&file)?.nNumberOfLinks != 1
        }
    {
        return Err(io::Error::other("Linked files and mounts aren't supported"));
    }
    Ok(file)
}

pub(super) fn open_dir(path: &Path) -> io::Result<Directory> {
    validate(path)?;
    let mut dir = Directory {
        path: PathBuf::new(),
        pins: Vec::new(),
    };
    for component in path.components() {
        dir.path.push(component);
        if !matches!(component, Component::Prefix(_)) {
            dir.pins.push(Arc::new(checked(&dir.path, true)?));
        }
    }
    Ok(dir)
}

pub fn open_absolute(path: &Path, directory: bool) -> io::Result<File> {
    if directory {
        return open_dir(path)?.pins.last().unwrap().try_clone();
    }
    validate(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Expected a file"))?;
    let _pins = open_dir(parent)?;
    checked(path, false)
}

fn child_path(dir: &Directory, name: &str) -> io::Result<PathBuf> {
    // Do not let DOS short aliases bypass hidden-name and ignore rules.
    if !valid_name(name)
        || name
            .as_bytes()
            .windows(2)
            .any(|s| s[0] == b'~' && s[1].is_ascii_digit())
    {
        return Err(io::Error::other("Invalid file name"));
    }
    Ok(dir.path.join(name))
}

pub(super) fn descend(dir: &Directory, name: &str) -> io::Result<Directory> {
    let path = child_path(dir, name)?;
    let mut pins = dir.pins.clone();
    pins.push(Arc::new(checked(&path, true)?));
    Ok(Directory { path, pins })
}

pub(super) fn child(dir: &Directory, name: &str, directory: bool) -> io::Result<File> {
    checked(&child_path(dir, name)?, directory)
}

pub(super) fn names(dir: &Directory) -> io::Result<impl Iterator<Item = io::Result<String>>> {
    Ok(fs::read_dir(&dir.path)?
        .map(|entry| Ok(entry?.file_name().into_string().unwrap_or_default())))
}

pub(super) fn status(dir: &Directory, name: &str) -> io::Result<Option<(bool, u64)>> {
    let path = child_path(dir, name)?;
    let meta = path.symlink_metadata()?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || (!meta.is_dir() && checked(&path, false).is_err())
    {
        return Ok(None);
    }
    Ok(Some((meta.is_dir(), meta.len())))
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

pub(super) fn delete_at(dir: &Directory, name: &str) -> io::Result<()> {
    fs::remove_file(child_path(dir, name)?)
}

pub(super) fn move_at(
    from: &Directory,
    original: &str,
    to: &Directory,
    name: &str,
) -> io::Result<()> {
    let source = wide(&child_path(from, original)?);
    let destination = wide(&child_path(to, name)?);
    // Both paths are pinned and NUL-terminated. No overwrite or copy/delete fallback.
    if unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(super) fn write_at(
    dir: &Directory,
    name: &str,
    body: &str,
    expected: Option<&str>,
) -> io::Result<()> {
    let path = child_path(dir, name)?;
    let temp = dir.path.join(format!(".beepky-{}", Uuid::new_v4()));
    let mut file = File::create_new(&temp)?;
    let result = (|| {
        file.write_all(body.as_bytes())?;
        file.sync_all()?;
        drop(file);
        let Some(expected) = expected else {
            // MoveFileW fails if the destination already exists. Both buffers
            // are NUL-terminated and live through the call.
            if unsafe { MoveFileW(wide(&temp).as_ptr(), wide(&path).as_ptr()) } == 0 {
                return Err(io::Error::last_os_error());
            }
            return Ok(());
        };
        let current = checked(&path, false)?;
        if current.metadata()?.permissions().readonly() || version(&text(current, MAX)?) != expected
        {
            return Err(io::Error::other(
                "File changed or read-only. Reload before saving.",
            ));
        }
        // ReplaceFile preserves the destination ACL and backs up the exact file
        // displaced, including an edit made after the preflight read.
        let backup = dir.path.join(format!(".beepky-{}", Uuid::new_v4()));
        let destination = wide(&path);
        let replace = |source: &Path, displaced: &Path| {
            // All three NUL-terminated buffers remain live for this call.
            unsafe {
                ReplaceFileW(
                    destination.as_ptr(),
                    wide(source).as_ptr(),
                    wide(displaced).as_ptr(),
                    0,
                    ptr::null(),
                    ptr::null(),
                ) != 0
            }
        };
        if !replace(&temp, &backup) {
            return Err(io::Error::last_os_error());
        }
        if !checked(&backup, false)
            .and_then(|f| text(f, MAX))
            .is_ok_and(|s| version(&s) == expected)
        {
            if !replace(&backup, &temp) {
                return Err(io::Error::other(format!(
                    "Concurrent edit. Original retained at {}",
                    backup.display()
                )));
            }
            return Err(io::Error::other(
                "File changed during save. Reload before saving.",
            ));
        }
        fs::remove_file(backup)
    })();
    let _ = fs::remove_file(temp);
    result
}

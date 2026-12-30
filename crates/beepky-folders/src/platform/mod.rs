//! Every descendant lookup is scoped to a pinned directory.
#[cfg(unix)]
mod path;
#[cfg(windows)]
#[path = "windows.rs"]
mod path;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
#[cfg(windows)]
use path::{Directory, child, descend, identity, names, open_dir, status, write_at};
pub use path::{absolute_path, open_absolute};
#[cfg(unix)]
use rustix::fs::{AtFlags, Dir, FileType, Mode, OFlags, openat, statat, unlinkat};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::{
    collections::{BTreeMap, HashMap},
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct FolderStore {
    grants: PathBuf,
    locations: Arc<Mutex<HashMap<String, String>>>,
}
const MAX: usize = 512 * 1024;
#[cfg(unix)]
const READ: OFlags = OFlags::RDONLY
    .union(OFlags::CLOEXEC)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::NONBLOCK);

#[derive(Serialize, Deserialize, PartialEq)]
struct Grant {
    path: PathBuf,
    #[cfg(target_os = "macos")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    volume: Option<String>,
    device: u64,
    inode: u64,
    // The grant pins the working directory. Also pin .git, which can be replaced independently.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    git: Option<GitDirectory>,
    // Single-file grants pin the parent directory across atomic file replacements,
    // but never authorize listing it or accessing another name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    only: Option<String>,
}

#[derive(Serialize, Deserialize, PartialEq)]
struct GitDirectory {
    inode: u64,
    created: Option<std::time::SystemTime>,
}

impl Grant {
    fn matches(&self, other: &Self) -> bool {
        self.path == other.path
            && self.same_volume(other)
            && self.inode == other.inode
            && self.only == other.only
    }

    fn same_volume(&self, other: &Self) -> bool {
        #[cfg(target_os = "macos")]
        if let (Some(a), Some(b)) = (&self.volume, &other.volume) {
            return a == b;
        }
        self.device == other.device
    }
}

impl FolderStore {
    pub fn new(grants: PathBuf) -> Self {
        Self {
            grants,
            locations: Default::default(),
        }
    }

    // Paths identify desktop locations. Keep the private grant token for revocation,
    // existing MCP clients and short draft socket names. Never promote a loose file.
    pub fn location_id(&self, location: &str) -> io::Result<String> {
        if !Path::new(location).is_absolute() {
            return Uuid::parse_str(location)
                .map(|id| id.to_string())
                .map_err(io::Error::other);
        }
        let cached = self.locations.lock().unwrap().get(location).cloned();
        if let Some(id) = cached
            && self.grants.join(&id).is_file()
        {
            return Ok(id);
        }
        for id in self.folder_grants(location)? {
            if self.authorized_grant(&id, None).is_ok() {
                self.locations
                    .lock()
                    .unwrap()
                    .insert(location.to_owned(), id.clone());
                return Ok(id);
            }
        }
        Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Choose this folder to allow access.",
        ))
    }

    fn register(&self, path: &str) -> io::Result<Option<Value>> {
        self.register_root(absolute_path(path)?, None)
    }

    fn register_root(&self, path: PathBuf, only: Option<String>) -> io::Result<Option<Value>> {
        if !path.symlink_metadata()?.is_dir() {
            return Ok(None);
        }
        let root = open_dir(&path)?;
        let (device, inode) = identity(&root)?;
        if path.parent().is_none() || path.starts_with(&self.grants) {
            return Err(io::Error::other("Choose a document folder"));
        }
        let grant = Grant {
            path,
            #[cfg(target_os = "macos")]
            volume: path::volume_uuid(&root),
            device,
            inode,
            git: None,
            only,
        };
        std::fs::create_dir_all(&self.grants)?;
        if grant.only.is_none() {
            self.locations
                .lock()
                .unwrap()
                .remove(&display_path(&grant.path));
        }
        if let Some(id) = self.matching_grants(|g| g.matches(&grant))?.first() {
            return Ok(Some(json!({"id":id,"path":display_path(&grant.path)})));
        }
        let id = Uuid::new_v4().to_string();
        let file = File::create_new(self.grants.join(&id))?;
        serde_json::to_writer(file, &grant)?;
        Ok(Some(json!({"id":id,"path":display_path(&grant.path)})))
    }

    fn folder_grants(&self, location: &str) -> io::Result<Vec<String>> {
        absolute_path(location)?;
        self.matching_grants(|g| g.only.is_none() && display_path(&g.path) == location)
    }

    fn matching_grants(&self, matches: impl Fn(&Grant) -> bool) -> io::Result<Vec<String>> {
        let mut ids = Vec::new();
        let entries = match std::fs::read_dir(&self.grants) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(ids),
            Err(e) => return Err(e),
        };
        for entry in entries {
            let id = entry?.file_name().to_string_lossy().into_owned();
            if self.grant(&id).is_ok_and(|g| matches(&g)) {
                ids.push(id);
            }
        }
        Ok(ids)
    }

    /// Recheck grants on each request so running clients follow additions and revocations.
    pub async fn connected_folders(&self) -> io::Result<BTreeMap<String, String>> {
        let store = self.clone();
        run(move || {
            let mut folders = BTreeMap::new();
            for id in store.matching_grants(|grant| grant.only.is_none())? {
                if let Ok(path) = store.root_path(&id) {
                    folders.insert(display_path(&path), id);
                }
            }
            Ok(folders)
        })
        .await
    }

    pub fn root_path(&self, id: &str) -> io::Result<PathBuf> {
        let (path, _) = self.authorized(id, None)?;
        Ok(path)
    }

    fn git_directory(&self, id: &str) -> io::Result<GitDirectory> {
        let (root, dir) = self.authorized(id, None)?;
        let git = descend(&dir, ".git")?;
        let (_, inode) = identity(&git)?;
        Ok(GitDirectory {
            inode,
            created: root.join(".git").symlink_metadata()?.created().ok(),
        })
    }

    pub fn git_trusted(&self, location: &str) -> io::Result<bool> {
        let id = self.location_id(location)?;
        let Some(saved) = self.grant(&id)?.git else {
            return Ok(false);
        };
        Ok(self.git_directory(&id)? == saved)
    }

    pub fn set_git_trust(&self, location: &str, trusted: bool) -> io::Result<()> {
        let id = self.location_id(location)?;
        let git = trusted.then(|| self.git_directory(&id)).transpose()?;
        let (name, original) = self.grant_text(&id)?;
        let mut grant: Grant = serde_json::from_str(&original)?;
        grant.git = git;
        write_at(
            &open_dir(&self.grants)?,
            &name,
            &serde_json::to_string(&grant)?,
            Some(&version(&original)),
        )
    }

    /// Starting point for a native picker only. A loose file grants no sibling access.
    pub fn document_directory(&self, id: &str, path: &str) -> io::Result<PathBuf> {
        let (root, dir) = self.authorized(id, Some(path))?;
        let (parent, _) = Folder::open(dir)?.parent(path)?;
        Ok(root.join(parent.path))
    }

    fn authorized(&self, id: &str, file: Option<&str>) -> io::Result<(PathBuf, Directory)> {
        if !Path::new(id).is_absolute() {
            return self.authorized_grant(id, file);
        }
        let folder = self.authorized_grant(&self.location_id(id)?, None)?;
        if display_path(&folder.0) != id {
            return Err(io::Error::other("Location changed. Open the folder again."));
        }
        Ok(folder)
    }

    fn authorized_grant(&self, id: &str, file: Option<&str>) -> io::Result<(PathBuf, Directory)> {
        #[cfg(target_os = "macos")]
        let (name, original) = self.grant_text(id)?;
        #[cfg(target_os = "macos")]
        let grant: Grant = serde_json::from_str(&original)?;
        #[cfg(not(target_os = "macos"))]
        let grant = self.grant(id)?;
        if grant.only.is_some() && grant.only.as_deref() != file {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Only the selected file is available",
            ));
        }
        let dir = open_dir(&grant.path)?;
        let (device, inode) = identity(&dir)?;
        #[cfg(not(target_os = "macos"))]
        let same_volume = device == grant.device;
        #[cfg(target_os = "macos")]
        let volume = path::volume_uuid(&dir);
        #[cfg(target_os = "macos")]
        let same_volume = match &grant.volume {
            Some(uuid) => volume.as_ref() == Some(uuid),
            None => device == grant.device,
        };
        if inode != grant.inode || !same_volume {
            return Err(io::Error::other("Folder changed. Open it again."));
        }
        // Only upgrade legacy records after the original device AND inode checks pass.
        #[cfg(target_os = "macos")]
        if grant.volume.is_none() && volume.is_some() {
            let upgraded = Grant { volume, ..grant };
            // Never recreate a revoked grant; another reader may have upgraded it first.
            if let Err(error) = write_at(
                &open_dir(&self.grants)?,
                &name,
                &serde_json::to_string(&upgraded)?,
                Some(&version(&original)),
            ) && self.grant(id)? != upgraded
            {
                return Err(error);
            }
            return Ok((upgraded.path, dir));
        }
        Ok((grant.path, dir))
    }
    fn folder(&self, id: &str, file: Option<&str>) -> io::Result<Folder> {
        let (_, dir) = self.authorized(id, file)?;
        Folder::open(dir)
    }
    fn grant_text(&self, id: &str) -> io::Result<(String, String)> {
        let name = Uuid::parse_str(id).map_err(io::Error::other)?.to_string();
        let file = open_absolute(&self.grants.join(&name), false).map_err(|error| {
            if error.kind() == io::ErrorKind::NotFound {
                io::Error::new(
                    error.kind(),
                    "Beepky has no saved permission for this file or folder.",
                )
            } else {
                error
            }
        })?;
        Ok((name, text(file, 16384)?))
    }
    fn grant(&self, id: &str) -> io::Result<Grant> {
        let (_, raw) = self.grant_text(id)?;
        Ok(serde_json::from_str(&raw)?)
    }
}

#[cfg(unix)]
type Directory = File;

#[cfg(unix)]
fn open_dir(path: &std::path::Path) -> io::Result<Directory> {
    open_absolute(path, true)
}

#[cfg(unix)]
fn identity(dir: &Directory) -> io::Result<(u64, u64)> {
    let meta = dir.metadata()?;
    Ok((meta.dev(), meta.ino()))
}

#[cfg(unix)]
fn descend(dir: &Directory, name: &str) -> io::Result<Directory> {
    child(dir, name, true)
}

#[cfg(unix)]
fn names(dir: &Directory) -> io::Result<impl Iterator<Item = io::Result<String>>> {
    Ok(Dir::read_from(dir)?
        .map(|entry| Ok(entry?.file_name().to_str().unwrap_or_default().to_owned())))
}

#[cfg(unix)]
fn status(dir: &Directory, name: &str) -> io::Result<Option<(bool, u64)>> {
    let stat = statat(dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
    Ok(match FileType::from_raw_mode(stat.st_mode) {
        FileType::Directory => Some((true, 0)),
        FileType::RegularFile if stat.st_nlink == 1 => Some((false, stat.st_size as u64)),
        _ => None,
    })
}

#[cfg(unix)]
fn child(dir: &File, name: &str, directory: bool) -> io::Result<File> {
    let flags = if directory {
        READ | OFlags::DIRECTORY
    } else {
        READ
    };
    let stat = statat(dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
    let expected = if directory {
        FileType::Directory
    } else {
        FileType::RegularFile
    };
    if FileType::from_raw_mode(stat.st_mode) != expected {
        return Err(io::Error::other("Not a regular entry"));
    }
    let file = File::from(openat(dir, name, flags, Mode::empty())?);
    let meta = file.metadata()?;
    if meta.dev() != dir.metadata()?.dev() || (!directory && (!meta.is_file() || meta.nlink() != 1))
    {
        return Err(io::Error::other("Linked files and mounts aren't supported"));
    }
    Ok(file)
}

fn text(file: File, max: usize) -> io::Result<String> {
    if file.metadata()?.len() > max as u64 {
        return Err(io::Error::other("File too large"));
    }
    let mut body = String::new();
    file.take(max as u64 + 1).read_to_string(&mut body)?;
    if body.len() > max || body.contains('\0') {
        return Err(io::Error::other("Expected a small UTF-8 text file"));
    }
    Ok(body)
}

struct Folder {
    dir: Directory,
    path: PathBuf,
    rules: Vec<Gitignore>,
}
impl Folder {
    fn open(dir: Directory) -> io::Result<Self> {
        Self::new(dir, PathBuf::new(), vec![])
    }
    fn new(dir: Directory, path: PathBuf, mut rules: Vec<Gitignore>) -> io::Result<Self> {
        match child(&dir, ".gitignore", false) {
            Ok(file) => {
                let mut builder = GitignoreBuilder::new(&path);
                builder.case_insensitive(true).map_err(io::Error::other)?;
                for line in text(file, 65536)?.lines() {
                    builder.add_line(None, line).map_err(io::Error::other)?;
                }
                rules.push(builder.build().map_err(io::Error::other)?);
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
        Ok(Self { dir, path, rules })
    }
    fn allowed(&self, name: &str, directory: bool) -> bool {
        if name.is_empty()
            || crate::is_ignored_name(name)
            || name.contains(['/', '\\'])
            || name.chars().any(char::is_control)
            || (cfg!(windows) && (name.contains(':') || name.ends_with(['.', ' '])))
        {
            return false;
        }
        let path = self.path.join(name);
        if path.as_os_str().len() > 2048 {
            return false;
        }
        for rule in self.rules.iter().rev() {
            let m = rule.matched(&path, directory);
            if !m.is_none() {
                return !m.is_ignore();
            }
        }
        true
    }
    fn descend(&self, name: &str) -> io::Result<Self> {
        if !self.allowed(name, true) || self.path.components().count() >= 24 {
            return Err(io::Error::other("Invalid or ignored directory"));
        }
        Self::new(
            descend(&self.dir, name)?,
            self.path.join(name),
            self.rules.clone(),
        )
    }
    fn resolve(mut self, path: &str) -> io::Result<Self> {
        if !path.is_empty() {
            for part in path.split('/') {
                self = self.descend(part)?;
            }
        }
        Ok(self)
    }
    fn parent(self, path: &str) -> io::Result<(Self, &str)> {
        let (prefix, name) = path.rsplit_once('/').unwrap_or(("", path));
        let dir = self.resolve(prefix)?;
        if path.starts_with('/') || !dir.allowed(name, false) {
            return Err(io::Error::other("Invalid or ignored file"));
        }
        Ok((dir, name))
    }
    fn read(self, path: &str) -> io::Result<Value> {
        let (dir, name) = self.parent(path)?;
        let body = text(child(&dir.dir, name, false)?, MAX)?;
        Ok(json!({"path":path,"content":body,"version":version(&body)}))
    }
    // Probes return the first folder with an editor file or multiple visible
    // branches. Empty subtrees contribute no row; no file bodies are read.
    fn scan(&self, scan: &mut Scan, probe: bool) -> io::Result<Option<PathBuf>> {
        let mut only_child = None;
        let (editor, titles, hide_empty) = match scan.kind {
            Listing::All => (false, false, false),
            Listing::FileNames { titles } => (true, titles, false),
            Listing::Wiki { .. } | Listing::Images => (true, false, false),
            Listing::Editor { titles, hide_empty } => (true, titles, hide_empty),
            Listing::Assistant { .. } => (true, true, scan.query.is_empty()),
        };
        let names_only = matches!(
            scan.kind,
            Listing::FileNames { .. }
                | Listing::Wiki { .. }
                | Listing::Assistant { filenames: true }
        );
        let allowed_file = match scan.kind {
            Listing::Images => |name: &str| {
                matches!(
                    name.rsplit_once('.')
                        .map(|(_, ext)| ext.to_ascii_lowercase())
                        .as_deref(),
                    Some("png" | "jpg" | "jpeg" | "webp")
                )
            },
            Listing::Assistant { .. } => crate::is_assistant_file,
            _ => crate::is_editor_file,
        };
        let limit = if editor && scan.query.is_empty() {
            1000
        } else {
            250
        };
        for entry in names(&self.dir)? {
            // Leave room for direct entries. An incomplete probe cannot prove emptiness.
            if probe && scan.remaining <= limit {
                scan.truncated = true;
                return Ok(Some(self.path.clone()));
            }
            if scan.remaining == 0 || scan.results.len() >= limit {
                scan.truncated = true;
                break;
            }
            scan.remaining -= 1;
            let entry = entry?;
            let name = entry.as_str();
            if name.is_empty() || name.starts_with('.') {
                continue;
            }
            let Ok(stat) = status(&self.dir, name) else {
                if probe {
                    scan.truncated = true;
                    return Ok(Some(self.path.clone()));
                }
                continue;
            };
            let Some((directory, size)) = stat else {
                continue;
            };
            if !self.allowed(name, directory) {
                continue;
            }
            if editor && !directory && !allowed_file(name) {
                continue;
            }
            let titles = titles && has_title(name);
            if probe && !directory {
                return Ok(Some(self.path.clone()));
            }
            let path = self.path.join(name);
            if let Listing::Wiki { from } = &scan.kind {
                // The climb from the source directory already scanned this branch.
                if directory && from.starts_with(&path) {
                    continue;
                }
                if !directory && !wiki_name(name, &scan.query) {
                    continue;
                }
            }
            let mut compact = None;
            if directory && hide_empty && scan.query.is_empty() {
                let child = match self.descend(name).and_then(|sub| sub.scan(scan, true)) {
                    Ok(None) => continue,
                    Ok(Some(child)) => child,
                    Err(_) => {
                        scan.truncated = true;
                        path.clone()
                    }
                };
                if probe {
                    if only_child.is_some() || scan.truncated {
                        return Ok(Some(self.path.clone()));
                    }
                    only_child = Some(child);
                    continue;
                }
                if child != path && !scan.truncated {
                    compact = Some(child);
                }
            }
            let mut snippet = None;
            let mut title = None;
            if !scan.query.is_empty() {
                if directory {
                    if self
                        .descend(name)
                        .and_then(|sub| sub.scan(scan, false))
                        .is_err()
                    {
                        scan.truncated = true;
                    }
                    if editor {
                        continue;
                    }
                } else if names_only {
                    if !display_path(&path).to_lowercase().contains(&scan.query) {
                        continue;
                    }
                } else if size <= MAX as u64 {
                    if size as usize > scan.bytes {
                        scan.truncated = true;
                    } else {
                        scan.bytes -= size as usize;
                        if let Ok(body) = child(&self.dir, name, false).and_then(|f| text(f, MAX)) {
                            snippet = search_snippet(&body, &scan.query, editor);
                            if titles && snippet.is_some() {
                                title = document_preview(name, body.as_bytes()).0;
                            }
                        }
                    }
                }
                if !names_only
                    && snippet.is_none()
                    && (editor || !name.to_lowercase().contains(&scan.query))
                {
                    continue;
                }
            }
            let mut entry =
                json!({"path":display_path(&path),"directory":directory,"snippet":snippet});
            if let Some(target) = compact {
                entry["compactPath"] = json!(display_path(&target));
            }
            // Only read previews for visible entries or matching paths.
            if titles
                && !directory
                && (scan.query.is_empty() || names_only)
                && size <= MAX as u64
                && let Ok(file) = child(&self.dir, name, false)
            {
                if scan.query.is_empty() {
                    if let Ok(modified) = file.metadata().and_then(|m| m.modified())
                        && let Ok(age) = modified.duration_since(std::time::UNIX_EPOCH)
                    {
                        entry["modified"] = json!(age.as_millis());
                    }
                    let (label, date, _) = document_preview(name, file);
                    title = label;
                    if let Some(date) = date {
                        entry["date"] = Value::String(date);
                    }
                } else {
                    title = document_preview(name, file).0;
                }
            }
            if let Some(title) = title {
                entry["title"] = Value::String(title);
            }
            scan.results.push(entry);
        }
        Ok(only_child)
    }
    fn save(self, path: &str, body: &str, expected: Option<&str>) -> io::Result<Value> {
        let (parent, name) = self.parent(path)?;
        let dir = &parent.dir;
        if body.len() > MAX
            || body.contains('\0')
            || !(crate::is_editor_file(name)
                || matches!(
                    name.rsplit_once('.')
                        .map(|(_, e)| e.to_ascii_lowercase())
                        .as_deref(),
                    Some("txt" | "html" | "htm" | "json")
                ))
        {
            return Err(io::Error::other(
                "Save a small Markdown, MDX, text, CSV, Canvas, HTML or JSON file",
            ));
        }
        write_at(dir, name, body, expected)?;
        Ok(json!({"path":path,"version":version(body)}))
    }
}

/// For trusted, host-selected paths only. Never pass an IPC-supplied path here.
/// Returning None leaves the file untouched, even its modification time.
pub fn update_text_file(
    path: &std::path::Path,
    update: impl FnOnce(Option<&str>) -> io::Result<Option<String>>,
) -> io::Result<bool> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| io::Error::other("Invalid file name"))?;
    let dir = open_dir(path.parent().unwrap())?;
    let original = match child(&dir, name, false) {
        Ok(file) => Some(text(file, MAX)?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let Some(body) = update(original.as_deref())? else {
        return Ok(false);
    };
    if body.len() > MAX || body.contains('\0') {
        return Err(io::Error::other("Expected a small UTF-8 text file"));
    }
    let expected = original.as_deref().map(version);
    write_at(&dir, name, &body, expected.as_deref())?;
    Ok(true)
}

fn display_path(path: &std::path::Path) -> String {
    let path = path.to_string_lossy();
    #[cfg(windows)]
    return path.trim_start_matches(r"\\?\").replace('\\', "/");
    #[cfg(unix)]
    path.into_owned()
}

#[cfg(unix)]
fn write_at(dir: &File, name: &str, body: &str, expected: Option<&str>) -> io::Result<()> {
    use rustix::fs::{RenameFlags, renameat_with};
    use std::io::Write;
    let temp = format!(".beepky-{}", Uuid::new_v4());
    let mut file = File::from(openat(
        dir,
        temp.as_str(),
        OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW,
        Mode::RUSR | Mode::WUSR,
    )?);
    let mut cleanup = true;
    let result = (|| -> io::Result<()> {
        file.write_all(body.as_bytes())?;
        file.sync_all()?;
        if let Some(expected) = expected {
            let current = child(dir, name, false)?;
            let permissions = current.metadata()?.permissions();
            if permissions.readonly() || version(&text(current, MAX)?) != expected {
                return Err(io::Error::other(
                    "File changed or read-only. Reload before saving.",
                ));
            }
            file.set_permissions(permissions)?;
            // Verify the exact displaced file, not just the preflight read.
            let swap = || renameat_with(dir, temp.as_str(), dir, name, RenameFlags::EXCHANGE);
            swap()?;
            if !child(dir, &temp, false)
                .and_then(|f| text(f, MAX))
                .is_ok_and(|s| version(&s) == expected)
            {
                cleanup = false;
                swap().map_err(|_| {
                    io::Error::other(format!("Concurrent edit. Original retained at {temp}"))
                })?;
                cleanup = true;
                return Err(io::Error::other(
                    "File changed during save. Reload before saving.",
                ));
            }
        } else {
            renameat_with(dir, temp.as_str(), dir, name, RenameFlags::NOREPLACE)?;
            cleanup = false;
        }
        Ok(())
    })();
    if cleanup {
        let _ = unlinkat(dir, temp.as_str(), AtFlags::empty());
    }
    result
}

fn version(body: &str) -> String {
    format!("{:x}", Sha256::digest(body))
}
// A 64px PNG icon can push the title beyond the usual 4 KiB preview.
fn page_prefix(mut file: impl Read) -> io::Result<String> {
    let mut prefix = Vec::new();
    file.by_ref().take(4096).read_to_end(&mut prefix)?;
    let text = String::from_utf8_lossy(&prefix);
    if prefix.len() == 4096
        && text
            .trim_start_matches('\u{feff}')
            .trim_start()
            .starts_with("---")
        && !text
            .lines()
            .skip(1)
            .any(|line| matches!(line.trim_end(), "---" | "..."))
    {
        file.take(32 * 1024 - 4096).read_to_end(&mut prefix)?;
    }
    Ok(String::from_utf8_lossy(&prefix).into_owned())
}

fn has_title(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    wiki_stem(&name).is_some() || name.ends_with(".canvas")
}

// Canvas titles and icons may follow drawings, so parse the bounded document once.
pub fn document_preview(
    name: &str,
    file: impl Read,
) -> (Option<String>, Option<String>, Option<String>) {
    if !name.to_ascii_lowercase().ends_with(".canvas") {
        let (title, date) = page_preview(file);
        return (title, date, None);
    }
    let Some(board) = canvas_board(file) else {
        return (None, None, None);
    };
    (canvas_title(&board), None, canvas_icon(&board))
}

fn canvas_board(file: impl Read) -> Option<Value> {
    let mut body = String::new();
    file.take(MAX as u64 + 1).read_to_string(&mut body).ok()?;
    if body.len() > MAX {
        return None;
    }
    serde_json::from_str(body.trim_start_matches('\u{feff}')).ok()
}

fn canvas_icon(board: &Value) -> Option<String> {
    board["beepkyIcon"]
        .as_str()
        .filter(|s| s.len() <= 32 * 1024)
        .map(str::to_owned)
}

fn canvas_title(board: &Value) -> Option<String> {
    let text = board["nodes"].as_array()?.iter().find_map(|node| {
        if node["type"] != "text"
            || !(node["beepkyShape"].is_null() || node["beepkyShape"] == "text")
        {
            return None;
        }
        node["text"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    })?;
    let mut line = text.split(['\r', '\n']).next()?.trim();
    let rest = line.trim_start_matches('#');
    if (1..=6).contains(&(line.len() - rest.len()))
        && (rest.is_empty() || rest.starts_with(char::is_whitespace))
    {
        line = rest.trim_start();
    }
    let rest = line.trim_end_matches('#');
    if rest.ends_with(char::is_whitespace) {
        line = rest.trim_end();
    }
    (!line.is_empty()).then(|| line.chars().take(160).collect())
}

// Book order uses the same bounded prefix as the title, never another file read.
pub fn page_preview(file: impl Read) -> (Option<String>, Option<String>) {
    let Ok(text) = page_prefix(file) else {
        return (None, None);
    };
    let mut lines = text.trim_start_matches('\u{feff}').trim_start().lines();
    let mut date = None;
    if lines.next().is_some_and(|line| line.trim_end() == "---") {
        for line in lines.take_while(|line| !matches!(line.trim_end(), "---" | "...")) {
            let Some((key, raw)) = line.split_once(':') else {
                continue;
            };
            if matches!(
                key,
                "pubDate" | "publishedAt" | "published" | "date" | "timestamp"
            ) {
                let value = raw
                    .split('#')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .trim_matches(['\'', '"']);
                if value.len() <= 64 && value.starts_with(|c: char| c.is_ascii_digit()) {
                    date = Some(value.to_owned());
                    break;
                }
            }
        }
    }
    (prefix_title(&text), date)
}

pub fn page_title(file: impl Read) -> Option<String> {
    prefix_title(&page_prefix(file).ok()?)
}

fn prefix_title(text: &str) -> Option<String> {
    let mut lines = text
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    let mut first = lines.next()?;
    if first == "---" {
        loop {
            let line = lines.next()?;
            if matches!(line, "---" | "...") {
                break;
            }
            if let Some(title) = line.strip_prefix("title:") {
                let title = title.trim().trim_matches(['\'', '"']);
                if !title.is_empty() {
                    return Some(title.chars().take(160).collect());
                }
            }
        }
        first = lines.next()?;
    }
    let title = first.strip_prefix("# ")?.trim();
    (!title.is_empty()).then(|| title.chars().take(160).collect())
}

/// The caller normalizes the query once per search, not once per line.
pub fn search_snippet(body: &str, lowercase_query: &str, editor: bool) -> Option<String> {
    body.lines().find_map(|line| {
        let line = if editor { line.trim() } else { line };
        let lower = line.to_lowercase();
        let at = lower.find(lowercase_query)?;
        let start = if editor {
            lower[..at].chars().count().saturating_sub(40)
        } else {
            0
        };
        Some(line.chars().skip(start).take(180).collect())
    })
}

fn wiki_stem(name: &str) -> Option<&str> {
    match name.rsplit_once('.') {
        Some((stem, "md" | "markdown" | "mdx")) => Some(stem),
        _ => None,
    }
}

fn wiki_name(name: &str, query: &str) -> bool {
    let name = name.to_lowercase();
    wiki_stem(&name)
        .is_some_and(|stem| name == query || (stem == query && wiki_stem(query).is_none()))
}

#[derive(PartialEq)]
enum Listing {
    All,
    Images,
    FileNames { titles: bool },
    Assistant { filenames: bool },
    Wiki { from: PathBuf },
    Editor { titles: bool, hide_empty: bool },
}

struct Scan {
    kind: Listing,
    query: String,
    remaining: usize,
    bytes: usize,
    results: Vec<Value>,
    truncated: bool,
}

impl Scan {
    fn new(kind: Listing, query: &str) -> io::Result<Self> {
        let query = query.trim().to_lowercase();
        if query.len() > 512 {
            return Err(io::Error::other("Search is too long"));
        }
        Ok(Self {
            kind,
            query,
            remaining: 10000,
            bytes: 32 * 1024 * 1024,
            results: vec![],
            truncated: false,
        })
    }
}

async fn run<T: Send + 'static>(
    work: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> io::Result<T> {
    static LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let permit = LIMIT.acquire().await.map_err(io::Error::other)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(io::Error::other)?
}
impl FolderStore {
    pub async fn remember_folder(&self, path: String) -> io::Result<Option<Value>> {
        let store = self.clone();
        run(move || store.register(&path)).await
    }
    /// Only call with a native picker result or an OS opening event.
    pub async fn remember_file(&self, file: PathBuf) -> io::Result<Value> {
        let store = self.clone();
        run(move || {
            let path = absolute_path(
                file.to_str()
                    .ok_or_else(|| io::Error::other("Expected a UTF-8 path"))?,
            )?;
            let name = path
                .file_name()
                .and_then(|part| part.to_str())
                .ok_or_else(|| io::Error::other("Expected a file"))?;
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("Missing parent directory"))?;
            store
                .register_root(parent.to_owned(), Some(name.to_owned()))?
                .ok_or_else(|| io::Error::other("Invalid file location"))
        })
        .await
    }

    pub async fn disconnect_folder(&self, id: String) -> io::Result<()> {
        let store = self.clone();
        run(move || {
            // Revocation must also work when the folder is offline or was replaced.
            let matches = if Path::new(&id).is_absolute() {
                store.locations.lock().unwrap().remove(&id);
                store.folder_grants(&id)?
            } else {
                let target = match store.grant(&id) {
                    Ok(grant) => grant,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
                    Err(error) => return Err(error),
                };
                store.matching_grants(|g| g.matches(&target))?
            };
            for matching in matches {
                std::fs::remove_file(store.grants.join(matching))?;
            }
            Ok(())
        })
        .await
    }
    pub async fn folder_files(
        &self,
        id: String,
        path: String,
        query: Option<String>,
        read: bool,
    ) -> io::Result<Value> {
        if !read {
            return self.entries(id, path, query, Listing::All).await;
        }
        let store = self.clone();
        run(move || store.folder(&id, Some(&path))?.read(&path)).await
    }

    pub async fn folder_images(&self, id: String, path: String) -> io::Result<Value> {
        self.entries(id, path, None, Listing::Images).await
    }

    /// Media previews require a folder grant, never a loose document grant.
    pub async fn read_image(&self, id: String, path: String) -> io::Result<Vec<u8>> {
        let store = self.clone();
        run(move || {
            let root = store.folder(&id, None)?;
            let (dir, name) = root.parent(&path)?;
            let (kind, mib) = match name
                .rsplit_once('.')
                .map(|(_, ext)| ext.to_ascii_lowercase())
                .as_deref()
            {
                Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg") => ("Image", 10),
                Some("mp4" | "mov" | "m4v" | "webm") => ("Video", 100),
                _ => return Err(io::Error::other("Unsupported media type")),
            };
            let limit = mib * 1024 * 1024;
            let file = child(&dir.dir, name, false)?;
            let mut bytes = Vec::new();
            if file.metadata()?.len() > limit
                || file.take(limit + 1).read_to_end(&mut bytes)? as u64 > limit
            {
                return Err(io::Error::other(format!("{kind} exceeds {mib} MiB")));
            }
            Ok(bytes)
        })
        .await
    }

    pub async fn file_icon_header(&self, id: String, path: String) -> io::Result<Option<String>> {
        let store = self.clone();
        run(move || {
            let root = store.folder(&id, Some(&path))?;
            let (dir, name) = root.parent(&path)?;
            let file = child(&dir.dir, name, false)?;
            if name.to_ascii_lowercase().ends_with(".canvas") {
                return Ok(canvas_board(file).as_ref().and_then(canvas_icon));
            }
            let text = page_prefix(file)?;
            let Some((opening, body)) = text.split_once('\n') else {
                return Ok(None);
            };
            if opening.trim_start_matches('\u{feff}').trim() != "---" {
                return Ok(None);
            }
            let mut has_icon = false;
            let mut end = opening.len() + 1;
            for line in body.split_inclusive('\n') {
                end += line.len();
                has_icon |= line.starts_with("beepky-icon:");
                if matches!(line.trim_end(), "---" | "...") {
                    return Ok(has_icon.then(|| text[..end].to_owned()));
                }
            }
            Ok(None)
        })
        .await
    }

    /// A pinned or recent document may have only a single-file grant.
    pub async fn file_title(&self, id: String, path: String) -> io::Result<Option<String>> {
        let store = self.clone();
        run(move || {
            let root = store.folder(&id, Some(&path))?;
            let (dir, name) = root.parent(&path)?;
            if !has_title(name) {
                return Ok(None);
            }
            Ok(document_preview(name, child(&dir.dir, name, false)?).0)
        })
        .await
    }

    pub async fn find_files(&self, id: String, query: String, titles: bool) -> io::Result<Value> {
        self.entries(
            id,
            String::new(),
            Some(query),
            Listing::FileNames { titles },
        )
        .await
    }

    pub async fn wiki_files(&self, id: String, from: String, query: String) -> io::Result<Value> {
        self.entries(
            id,
            String::new(),
            Some(query),
            Listing::Wiki { from: from.into() },
        )
        .await
    }

    pub async fn assistant_entries(
        &self,
        id: String,
        path: String,
        query: Option<String>,
        filenames: bool,
    ) -> io::Result<Value> {
        self.entries(id, path, query, Listing::Assistant { filenames })
            .await
    }

    pub async fn search_folders(
        &self,
        folders: BTreeMap<String, String>,
        query: String,
        filenames: bool,
    ) -> io::Result<Value> {
        let store = self.clone();
        run(move || {
            // Share the normal search budget across roots, not once per folder.
            let mut scan = Scan::new(Listing::Assistant { filenames }, &query)?;
            for (location, id) in folders {
                let start = scan.results.len();
                if store
                    .folder(&id, None)
                    .and_then(|root| root.scan(&mut scan, false))
                    .is_err()
                {
                    scan.truncated = true;
                }
                for entry in &mut scan.results[start..] {
                    entry["location"] = json!(location);
                }
            }
            Ok(json!({"entries":scan.results,"truncated":scan.truncated}))
        })
        .await
    }

    pub async fn editor_entries(
        &self,
        id: String,
        path: String,
        query: Option<String>,
        titles: bool,
        hide_empty: bool,
    ) -> io::Result<Value> {
        let kind = Listing::Editor { titles, hide_empty };
        self.entries(id, path, query, kind).await
    }

    async fn entries(
        &self,
        id: String,
        path: String,
        query: Option<String>,
        kind: Listing,
    ) -> io::Result<Value> {
        let store = self.clone();
        run(move || {
            let root = store.folder(&id, None)?;
            let original = query.unwrap_or_default();
            let mut scan = Scan::new(kind, &original)?;
            if let Listing::Wiki { from } = &scan.kind {
                if scan.query.is_empty() || scan.query.contains(['/', '\\']) || !from.is_relative()
                {
                    return Err(io::Error::other(
                        "Expected a wiki page name and relative source path",
                    ));
                }
                let mut folders = vec![root];
                for part in from.parent().into_iter().flatten() {
                    let next = folders
                        .last()
                        .unwrap()
                        .descend(part.to_str().unwrap_or_default())?;
                    folders.push(next);
                }
                // A sibling wins without scanning a large project. Otherwise search
                // nearest subtrees first, sharing the normal traversal budget.
                let dir = folders.last().unwrap();
                let sibling = if wiki_stem(&scan.query).is_some() {
                    original.trim().to_owned()
                } else {
                    format!("{}.md", original.trim())
                };
                if dir.allowed(&sibling, false) && child(&dir.dir, &sibling, false).is_ok() {
                    scan.results.push(
                        json!({"path": display_path(&dir.path.join(sibling)), "directory":false}),
                    );
                } else {
                    for folder in folders.iter().rev() {
                        folder.scan(&mut scan, false)?;
                        if !scan.results.is_empty() || scan.truncated {
                            break;
                        }
                    }
                }
            } else {
                root.resolve(&path)?.scan(&mut scan, false)?;
            }
            Ok(json!({"entries":scan.results,"truncated":scan.truncated}))
        })
        .await
    }
    pub async fn move_folder_entry(
        &self,
        id: String,
        path: String,
        folder: String,
        directory: bool,
        destination_id: Option<String>,
        new_name: Option<String>,
    ) -> io::Result<()> {
        let store = self.clone();
        run(move || {
            // Never use a loose-file grant for either side of a move.
            let (_, root) = store.authorized(&id, None)?;
            let destination = if let Some(other) = destination_id {
                if directory {
                    return Err(io::Error::other("Move folders within one location"));
                }
                store.authorized(&other, None)?.1
            } else {
                #[cfg(unix)]
                let same = root.try_clone()?;
                #[cfg(windows)]
                let same = root.clone();
                same
            };
            let (from, original) = Folder::open(root)?.parent(&path)?;
            let name = new_name.as_deref().unwrap_or(original);
            let to = Folder::open(destination)?.resolve(&folder)?;
            if directory {
                if Path::new(&folder).starts_with(&path)
                    || !from.allowed(original, true)
                    || !to.allowed(name, true)
                    || to.path.components().count() >= 24
                {
                    return Err(io::Error::other("Invalid or ignored folder destination"));
                }
            } else if !crate::is_editor_file(original)
                || !to.allowed(name, false)
                || Path::new(name).extension() != Path::new(original).extension()
            {
                return Err(io::Error::other(
                    "Invalid or ignored document. Keep the original extension.",
                ));
            }
            child(&from.dir, original, directory)?;
            #[cfg(unix)]
            let result = rustix::fs::renameat_with(
                &from.dir,
                original,
                &to.dir,
                name,
                rustix::fs::RenameFlags::NOREPLACE,
            )
            .map_err(io::Error::from);
            #[cfg(windows)]
            let result = path::move_at(&from.dir, original, &to.dir, name);
            result.map_err(|error| {
                if error.kind() == io::ErrorKind::AlreadyExists {
                    io::Error::new(
                        error.kind(),
                        format!("{name} already exists in that folder."),
                    )
                } else {
                    error
                }
            })
        })
        .await
    }

    pub async fn delete_folder_file(
        &self,
        id: String,
        path: String,
        expected: String,
    ) -> io::Result<()> {
        let store = self.clone();
        run(move || {
            let (_root, dir) = store.authorized(&id, None)?;
            let (parent, name) = Folder::open(dir)?.parent(&path)?;
            if !crate::is_editor_file(name) {
                return Err(io::Error::other("Expected a document"));
            }
            let file = child(&parent.dir, name, false)?;
            #[cfg(target_os = "macos")]
            let original = identity(&file)?;
            if version(&text(file, MAX)?) != expected {
                return Err(io::Error::other("File changed. Reload before deleting."));
            }
            #[cfg(target_os = "macos")]
            {
                use objc2_foundation::{NSFileManager, NSString, NSURL};
                // Bind Trash to the item rather than looking the name up again later.
                let absolute = _root.join(&path);
                let url = NSURL::fileURLWithPath_isDirectory(
                    &NSString::from_str(
                        absolute
                            .to_str()
                            .ok_or_else(|| io::Error::other("Invalid path"))?,
                    ),
                    false,
                )
                .fileReferenceURL()
                .ok_or_else(|| io::Error::other("File not found"))?;
                if url
                    .path()
                    .is_none_or(|p| Path::new(&p.to_string()) != absolute)
                    || identity(&open_absolute(&absolute, false)?)? != original
                {
                    return Err(io::Error::other("File moved. Reload before deleting."));
                }
                NSFileManager::defaultManager()
                    .trashItemAtURL_resultingItemURL_error(&url, None)
                    .map_err(|error| io::Error::other(error.localizedDescription().to_string()))
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                Ok(unlinkat(&parent.dir, name, AtFlags::empty())?)
            }
            #[cfg(windows)]
            path::delete_at(&parent.dir, name)
        })
        .await
    }

    pub async fn save_folder_file(
        &self,
        id: String,
        path: String,
        content: String,
        version: Option<String>,
    ) -> io::Result<Value> {
        let store = self.clone();
        run(move || {
            store
                .folder(&id, Some(&path))?
                .save(&path, &content, version.as_deref())
        })
        .await
    }
}

#[cfg(test)]
mod tests;

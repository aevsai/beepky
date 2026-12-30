use super::{git, github, repository};
use crate::github::oid;
use beepky_folders::{FolderStore, is_editor_file};
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::Path;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Status,
    Overview,
    History {
        path: String,
    },
    Snapshot {
        commit: String,
        path: String,
    },
    Authors {
        path: String,
        version: String,
        start: usize,
        end: usize,
    },
    Fetch,
    Commit {
        expected: Expected,
        files: Vec<CommitFile>,
        message: String,
    },
    ShareFiles {
        expected: Expected,
    },
    Publish {
        expected: Expected,
    },
    Update {
        expected: Expected,
    },
    FastForward {
        expected: Expected,
    },
    Branch {
        expected: Expected,
        name: String,
    },
    Resolve {
        expected: Expected,
        path: String,
        version: String,
        staged: Option<String>,
    },
    Finish {
        expected: Expected,
        tree: String,
        message: String,
    },
    Github {
        request: github::Request,
    },
}

#[derive(Deserialize)]
pub struct CommitFile {
    pub path: String,
    pub version: String,
    pub staged: Option<String>,
}

#[derive(Deserialize)]
pub struct Expected {
    pub branch: String,
    pub head: String,
    pub tip: String,
    pub merge: String,
}

fn visible(path: &str) -> bool {
    !path.contains('\\')
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.'))
}
fn document(path: &str) -> bool {
    visible(path) && is_editor_file(path)
}
pub(super) fn in_progress(root: &Path) -> bool {
    [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-apply",
        "rebase-merge",
        "sequencer",
        "BISECT_LOG",
    ]
    .iter()
    .any(|name| root.join(".git").join(name).exists())
}

// NUL-delimited paths are separate from commit fields, even for spaces and tabs.
async fn history(root: &Path, rev: &str, scope: &str) -> Result<Vec<Value>, String> {
    let mut args = vec![
        "log",
        "-80",
        "--no-show-signature",
        "--no-renames",
        "--diff-merges=first-parent",
        "--name-only",
        "-z",
        "--format=%x00%H%x00%an%x00%at%x00%s%x00%P",
        rev,
        "--",
    ];
    if !scope.is_empty() {
        args.push(scope);
    }
    let data = git(root, &args).await?;
    let mut fields = data.split_terminator('\0').peekable();
    let mut items = Vec::new();
    while fields.next() == Some("") {
        let mut field = || fields.next().ok_or("Incomplete Git history");
        let hash = field()?;
        let author = field()?;
        let time = field()?;
        let subject = field()?;
        let _parents = field()?;
        let mut paths = Vec::new();
        let mut total = 0;
        while let Some(path) = fields.next_if(|p| !p.is_empty()) {
            let path = if total == 0 {
                path.strip_prefix('\n').unwrap_or(path)
            } else {
                path
            };
            total += 1;
            if document(path) {
                paths.push(path);
            }
        }
        items.push(json!({"hash":hash,"author":author,"time":time,"subject":subject,"paths":paths,"total":total}));
    }
    Ok(items)
}

pub(super) async fn blob(root: &Path, commit: &str, path: &str) -> Result<Option<String>, String> {
    let entry = git(root, &["ls-tree", "-z", commit, "--", path]).await?;
    if entry.is_empty() {
        return Ok(None);
    }
    let (meta, name) = entry
        .trim_end_matches('\0')
        .split_once('\t')
        .ok_or("Invalid Git tree entry")?;
    if name != path || !(meta.starts_with("100644 blob ") || meta.starts_with("100755 blob ")) {
        return Err("Only regular document versions can be opened.".into());
    }
    let hash = meta.split_whitespace().last().ok_or("Missing blob")?;
    blob_text(root, hash).await.map(Some)
}

pub(super) async fn staged_oid(root: &Path, path: &str) -> Result<String, String> {
    let entry = git(root, &["ls-files", "--stage", "-z", "--", path]).await?;
    if let Some((meta, name)) = entry.trim_end_matches('\0').split_once('\t')
        && name == path
        && let ["100644" | "100755", hash, "0"] =
            meta.split_whitespace().collect::<Vec<_>>().as_slice()
        && oid(hash)
    {
        return Ok((*hash).into());
    }
    Err("Couldn’t verify the earlier copy of this document. Refresh and try again.".into())
}

pub(super) async fn blob_text(root: &Path, hash: &str) -> Result<String, String> {
    let content = git(root, &["cat-file", "blob", hash]).await?;
    if content.len() > 512 * 1024 || content.contains('\0') {
        return Err("This version is binary or exceeds 512 KiB.".into());
    }
    Ok(content)
}

async fn snapshot(root: &Path, commit: &str, path: &str) -> Result<Value, String> {
    if !oid(commit) || !document(path) {
        return Err("Choose a document and a version from history.".into());
    }
    let parents = git(root, &["rev-list", "--parents", "-1", commit, "--"]).await?;
    let before = if let Some(parent) = parents.split_whitespace().nth(1) {
        blob(root, parent, path).await?
    } else {
        None
    };
    let after = blob(root, commit, path).await?;
    Ok(json!({"before":before,"after":after}))
}

async fn authors(root: &Path, path: &str, start: usize, end: usize) -> Result<Value, String> {
    if start == 0 || end < start || end - start > 200 {
        return Err("Select up to 201 consecutive lines.".into());
    }
    let data = git(
        root,
        &[
            "blame",
            "--line-porcelain",
            "-L",
            &format!("{start},{end}"),
            "--",
            path,
        ],
    )
    .await?;
    let mut rows = Vec::new();
    let mut hash = "";
    let mut author = "";
    let mut time = "";
    let mut subject = "";
    for line in data.lines() {
        if let Some(text) = line.strip_prefix('\t') {
            let local = hash.bytes().all(|b| b == b'0');
            rows.push(json!({"hash":if local{""}else{hash},"author":if local{"Not yet committed"}else{author},"time":time,"subject":if local{""}else{subject},"text":text}));
        } else if let Some(name) = line.strip_prefix("author ") {
            author = name;
        } else if let Some(date) = line.strip_prefix("author-time ") {
            time = date;
        } else if let Some(title) = line.strip_prefix("summary ") {
            subject = title;
        } else if let Some(first) = line.split_whitespace().next().filter(|s| oid(s)) {
            hash = first;
        }
    }
    Ok(json!(rows))
}

// Only the matching origin branch is ever published or integrated. Never infer
// a push destination from push.default, or run pull with repository defaults.
async fn state(root: &Path) -> Result<Value, String> {
    let raw = git(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "--no-renames",
            "--untracked-files=all",
            "-z",
        ],
    )
    .await?;
    let mut head = "";
    let mut branch = "";
    let mut upstream = "";
    let mut changes = Vec::new();
    let merging = root.join(".git/MERGE_HEAD").exists();
    let mut dirty = false;
    for item in raw.split_terminator('\0') {
        if let Some(v) = item.strip_prefix("# branch.oid ") {
            if oid(v) {
                head = v;
            }
        } else if let Some(v) = item.strip_prefix("# branch.head ") {
            branch = v;
        } else if let Some(v) = item.strip_prefix("# branch.upstream ") {
            upstream = v;
        } else if !item.starts_with('#') {
            dirty = true;
            let (path, code) = if let Some(path) = item.strip_prefix("? ") {
                (path, "??")
            } else {
                let parts = if item.starts_with("u ") { 11 } else { 9 };
                (
                    item.splitn(parts, ' ').last().ok_or("Invalid Git status")?,
                    item.get(2..4).ok_or("Invalid Git status")?,
                )
            };
            let conflict = item.starts_with("u ");
            // A save after `git add` changes the worktree, not the staged merge tree.
            let unstaged = merging && !conflict && code != "??" && !code.ends_with('.');
            changes.push(json!({"path":path,"code":code,"conflict":conflict,"unstaged":unstaged,"document":document(path)}));
        }
    }
    let origin = git(root, &["remote"]).await?.lines().any(|s| s == "origin");
    let remote = format!("origin/{branch}");
    let supported = origin && branch != "(detached)" && (upstream.is_empty() || upstream == remote);
    let tip = if supported {
        git(
            root,
            &[
                "for-each-ref",
                "--format=%(refname) %(objectname)",
                &format!("refs/remotes/{remote}"),
            ],
        )
        .await?
        .lines()
        .find_map(|line| line.strip_prefix(&format!("refs/remotes/{remote} ")))
        .unwrap_or_default()
        .to_owned()
    } else {
        String::new()
    };
    let merge = if merging {
        git(root, &["rev-parse", "--verify", "MERGE_HEAD"])
            .await?
            .trim()
            .to_owned()
    } else {
        String::new()
    };
    Ok(
        json!({"head":head,"branch":branch,"upstream":upstream,"origin":origin,"supported":supported,"tip":tip,"merge":merge,"busy":in_progress(root),"dirty":dirty,"changes":changes}),
    )
}

// Compare trees, not the capped activity log: a change may be reverted,
// deleted or older than the 80 most recent incoming commits.
async fn new_versions(root: &Path, base: &str, tip: &str) -> Result<Vec<String>, String> {
    let paths = git(
        root,
        &[
            "diff",
            "--no-renames",
            "--name-only",
            "--diff-filter=AM",
            "-z",
            base,
            tip,
            "--",
        ],
    )
    .await?;
    Ok(paths
        .split_terminator('\0')
        .filter(|path| document(path))
        .map(str::to_owned)
        .collect())
}

async fn overview(root: &Path, include_history: bool) -> Result<Value, String> {
    let mut info = state(root).await?;
    let head = info["head"].as_str().unwrap_or_default();
    let tip = info["tip"].as_str().unwrap_or_default();
    let (mut ahead, mut behind) = (0usize, 0usize);
    if !head.is_empty() && !tip.is_empty() && head != tip {
        let counts = git(
            root,
            &[
                "rev-list",
                "--left-right",
                "--count",
                &format!("{head}...{tip}"),
            ],
        )
        .await?;
        let mut counts = counts.split_whitespace();
        ahead = counts
            .next()
            .and_then(|n| n.parse().ok())
            .ok_or("Invalid outgoing count")?;
        behind = counts
            .next()
            .and_then(|n| n.parse().ok())
            .ok_or("Invalid incoming count")?;
    }
    // Sidebar previews need local status, not commit history or a merge tree.
    if !include_history {
        info["ahead"] = json!(ahead);
        info["behind"] = json!(behind);
        return Ok(info);
    }
    let activity = if head.is_empty() {
        vec![]
    } else {
        history(root, head, "").await?
    };
    let (mut incoming, mut outgoing) = (vec![], vec![]);
    let mut incoming_files = vec![];
    if ahead > 0 {
        outgoing = history(root, &format!("{tip}..{head}"), "").await?;
    }
    if behind > 0 {
        incoming = history(root, &format!("{head}..{tip}"), "").await?;
        incoming_files = new_versions(root, head, tip).await?;
        if ahead > 0 {
            // Exclude paths changed only on our branch. Unrelated histories
            // have no common version to compare against.
            if let Ok(base) = git(root, &["merge-base", head, tip]).await {
                let remote: std::collections::HashSet<_> = new_versions(root, base.trim(), tip)
                    .await?
                    .into_iter()
                    .collect();
                incoming_files.retain(|path| remote.contains(path));
            } else {
                incoming_files.clear();
            }
        }
    }
    if info["merge"] != ""
        && !info["changes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["conflict"] == true)
    {
        info["tree"] = json!(git(root, &["write-tree"]).await?.trim());
    }
    info["activity"] = json!(activity);
    info["incomingFiles"] = json!(incoming_files);
    info["incoming"] = json!(incoming);
    info["outgoing"] = json!(outgoing);
    info["ahead"] = json!(ahead);
    info["behind"] = json!(behind);
    Ok(info)
}

pub(super) async fn checked(root: &Path, expected: &Expected) -> Result<Value, String> {
    let now = state(root).await?;
    if now["head"] != expected.head
        || now["branch"] != expected.branch
        || now["tip"] != expected.tip
        || now["merge"] != expected.merge
        || (!expected.head.is_empty() && !oid(&expected.head))
    {
        return Err("The branch changed. Refresh and review it again.".into());
    }
    Ok(now)
}

async fn saved(store: &FolderStore, id: &str, path: &str, version: &str) -> Result<Value, String> {
    if !document(path) {
        return Err("Choose a Markdown, MDX, CSV or Canvas document.".into());
    }
    let file = store
        .folder_files(id.into(), path.into(), None, true)
        .await
        .map_err(|e| e.to_string())?;
    if file["version"] != version {
        return Err("File changed. Reload it before continuing.".into());
    }
    Ok(file)
}

pub async fn project(store: &FolderStore, id: &str, action: Action) -> Result<Value, String> {
    let root = &repository(store, id)?;
    let fast_forward = matches!(&action, Action::FastForward { .. });
    match action {
        Action::Status => overview(root, false).await,
        Action::Overview => overview(root, true).await,
        Action::History { path } => {
            if !visible(&path) {
                return Err("Choose a project path.".into());
            }
            Ok(json!(history(root, "HEAD", &path).await?))
        }
        Action::Snapshot { commit, path } => snapshot(root, &commit, &path).await,
        Action::Authors {
            path,
            version,
            start,
            end,
        } => {
            saved(store, id, &path, &version).await?;
            authors(root, &path, start, end).await
        }
        Action::Fetch => {
            git(
                root,
                &["fetch", "--no-recurse-submodules", "--no-tags", "origin"],
            )
            .await?;
            Ok(json!("Checked origin for updates."))
        }
        Action::Branch { expected, name } => {
            let now = checked(root, &expected).await?;
            if !oid(&expected.head)
                || now["busy"] == true
                || name.starts_with(['-', '@'])
                || name.len() > 200
            {
                return Err("Finish any current operation and choose a new branch name.".into());
            }
            git(root, &["check-ref-format", &format!("refs/heads/{name}")]).await?;
            git(root, &["switch", "--no-track", "-c", &name, &expected.head]).await?;
            Ok(json!("Working branch created."))
        }
        Action::Commit {
            expected,
            files,
            message,
        } => {
            let message = message.trim();
            if files.is_empty() || message.is_empty() || message.len() > 4096 {
                return Err("Select saved documents and enter a commit message.".into());
            }
            let now = checked(root, &expected).await?;
            if now["busy"] == true {
                return Err("Finish the current Git operation before committing.".into());
            }
            let changes: std::collections::HashMap<_, _> = now["changes"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| (c["path"].as_str().unwrap(), c["code"].as_str().unwrap()))
                .collect();
            let mut add = vec!["add", "--intent-to-add", "--"];
            let mut commit = vec!["commit", "--only", "-m", message, "--"];
            // Validate every selected version before touching the index. One literal
            // pathspec commit keeps unrelated staged files out and runs hooks once.
            for file in &files {
                match (changes.get(file.path.as_str()).copied(), &file.staged) {
                    (Some("??"), None) => add.push(&file.path),
                    (Some(".M" | ".A"), None) => (),
                    (Some("M." | "A." | "MM" | "AM"), Some(hash))
                        if staged_oid(root, &file.path).await? == *hash =>
                    {
                        ()
                    }
                    _ => {
                        return Err(format!(
                            "{} changed since review. Refresh and review it again.",
                            file.path
                        ));
                    }
                }
                saved(store, id, &file.path, &file.version).await?;
                commit.push(&file.path);
            }
            if add.len() > 3 {
                git(root, &add).await?;
            }
            git(root, &commit).await?;
            // A hook can move HEAD. Only continue directly to push for the one
            // new commit built on the exact history shown before committing.
            let line = git(root, &["rev-list", "--parents", "-1", "HEAD", "--"]).await?;
            let mut ids = line.split_whitespace();
            let head = ids.next().unwrap_or_default();
            if !oid(head) || ids.next().unwrap_or_default() != expected.head || ids.next().is_some()
            {
                return Err(
                    "The branch changed during commit. Refresh and review the new history.".into(),
                );
            }
            Ok(json!(head))
        }
        Action::ShareFiles { expected } => {
            checked(root, &expected).await?;
            if !oid(&expected.head) {
                return Err("Commit a file before sharing this branch.".into());
            }
            // Include deleted files, earlier revisions and non-documents, even beyond
            // the timeline's 80 commits. No fetched tip means review all history.
            let range = if expected.tip.is_empty() {
                expected.head
            } else {
                format!("{}..{}", expected.tip, expected.head)
            };
            let raw = git(
                root,
                &[
                    "log",
                    "--format=",
                    "--name-only",
                    "--no-renames",
                    "--diff-merges=first-parent",
                    "-z",
                    &range,
                    "--",
                ],
            )
            .await?;
            let paths: std::collections::BTreeSet<_> = raw
                .split_terminator('\0')
                .filter(|p| !p.is_empty())
                .collect();
            Ok(json!(paths))
        }
        Action::Publish { expected } => {
            let now = checked(root, &expected).await?;
            if !oid(&expected.head) || now["supported"] != true || now["busy"] == true {
                return Err(
                    "Publishing requires an ordinary branch and matching origin branch.".into(),
                );
            }
            let target = format!("{}:refs/heads/{}", expected.head, expected.branch);
            git(
                root,
                &[
                    "-c",
                    "remote.origin.mirror=false",
                    "push",
                    "--no-follow-tags",
                    "--recurse-submodules=no",
                    "origin",
                    &target,
                ],
            )
            .await?;
            Ok(json!("Published this branch to origin."))
        }
        Action::Update { expected } | Action::FastForward { expected } => {
            let now = checked(root, &expected).await?;
            // Fast-forward only: Git refuses collisions with untracked files,
            // including ignored files via --no-overwrite-ignore. Never stash edits.
            let clean = now["dirty"] == false
                || (fast_forward
                    && now["changes"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .all(|change| change["code"] == "??"));
            if now["busy"] == true
                || !clean
                || now["supported"] != true
                || !oid(&expected.head)
                || !oid(&expected.tip)
            {
                return Err(
                    "Get latest requires a clean repository and matching origin branch.".into(),
                );
            }
            let base = git(root, &["merge-base", &expected.head, &expected.tip]).await?;
            let mode = if fast_forward || base.trim() == expected.head {
                "--ff-only"
            } else {
                "--no-ff"
            };
            let result = git(
                root,
                &[
                    "merge",
                    mode,
                    "--no-commit",
                    "--no-overwrite-ignore",
                    "--no-autostash",
                    "--no-edit",
                    &expected.tip,
                ],
            )
            .await;
            if let Err(e) = result {
                if root.join(".git/MERGE_HEAD").exists()
                    && !git(root, &["ls-files", "-u", "-z"]).await?.is_empty()
                {
                    return Ok(json!(
                        "Review conflicting changes before finishing the merge."
                    ));
                }
                return Err(e);
            }
            Ok(json!(if in_progress(root) {
                "Review the combined changes and finish the merge."
            } else {
                "Updated the working branch."
            }))
        }
        Action::Resolve {
            expected,
            path,
            version,
            staged,
        } => {
            let now = checked(root, &expected).await?;
            let change = now["changes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["path"] == path);
            let reviewed = match (change, staged) {
                (Some(c), None) => c["conflict"] == true,
                (Some(c), Some(hash)) if c["unstaged"] == true && document(&path) => {
                    staged_oid(root, &path).await? == hash
                }
                _ => false,
            };
            if expected.merge.is_empty() || !reviewed {
                return Err("Refresh to review the latest merge changes.".into());
            }
            let file = saved(store, id, &path, &version).await?;
            if file["content"]
                .as_str()
                .unwrap_or_default()
                .lines()
                .any(|line| line.starts_with("<<<<<<<") || line.starts_with(">>>>>>>"))
            {
                return Err("Remove the conflict markers and save first.".into());
            }
            git(root, &["add", "--", &path]).await?;
            Ok(json!("Marked this document as resolved."))
        }
        Action::Finish {
            expected,
            tree,
            message,
        } => {
            let now = checked(root, &expected).await?;
            if let Some(change) = now["changes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["unstaged"] == true)
            {
                return Err(format!(
                    "{} changed after staging. Refresh and review the saved changes before finishing the merge.",
                    change["path"]
                ));
            }
            if !oid(&expected.merge)
                || !oid(&tree)
                || message.trim().is_empty()
                || message.len() > 4096
                || git(root, &["write-tree"]).await?.trim() != tree
            {
                return Err("Refresh and review the staged merge before finishing.".into());
            }
            git(root, &["commit", "-m", message.trim()]).await?;
            Ok(json!("Merge committed locally."))
        }
        Action::Github { request } => github::request(root, request).await,
    }
}

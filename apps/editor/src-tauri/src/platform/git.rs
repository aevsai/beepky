use beepky_folders::{FolderStore, is_editor_file};
use serde_json::{Value, json};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};

mod github;
mod team;
#[cfg(test)]
mod tests;
pub use team::{Action, Expected, project};

fn repository(store: &FolderStore, id: &str) -> Result<std::path::PathBuf, String> {
    let root = store.root_path(id).map_err(|e| e.to_string())?;
    if !root
        .join(".git")
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir())
    {
        return Err(
            "Add the Git repository root as a location. Linked worktrees are not supported.".into(),
        );
    }
    Ok(root)
}

// Only a directly added repository root is eligible. Never discover a parent
// repository, interpret pathspec magic, start a pager or prompt for credentials.
async fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    #[cfg(unix)]
    let mut cmd = Command::new("/usr/bin/git");
    #[cfg(windows)]
    let mut cmd = Command::new(r"C:\Program Files\Git\cmd\git.exe");
    for (key, _) in std::env::vars_os() {
        if key.as_encoded_bytes().starts_with(b"GIT_") {
            cmd.env_remove(key);
        }
    }
    cmd.current_dir(root)
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "--no-optional-locks",
            "--git-dir=.git",
            "--work-tree=.",
            "-c",
            "core.fsmonitor=false",
        ])
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_MERGE_AUTOEDIT", "no");
    run(cmd, &format!("Git {}", args[0]), None).await
}

async fn run(mut cmd: Command, label: &str, input: Option<String>) -> Result<String, String> {
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = cmd
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Could not start {label}: {e}"))?;
    let stdin = child.stdin.take();
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    async fn capture(
        stream: impl tokio::io::AsyncRead + Unpin,
        output: &mut Vec<u8>,
        limit: u64,
    ) -> std::io::Result<()> {
        stream.take(limit + 1).read_to_end(output).await?;
        if output.len() as u64 > limit {
            return Err(std::io::Error::other(
                "Git output too large. Check the repository in a terminal.",
            ));
        }
        Ok(())
    }
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    let (status, _, _, _) = timeout(Duration::from_secs(30), async {
        tokio::try_join!(
            child.wait(),
            async {
                if let (Some(mut pipe), Some(text)) = (stdin, input) {
                    pipe.write_all(text.as_bytes()).await?;
                }
                Ok(())
            },
            capture(out, &mut stdout, 2 * 1024 * 1024),
            capture(err, &mut stderr, 65536)
        )
    })
    .await
    .map_err(|_| format!("{label} timed out. Check the repository before retrying."))?
    .map_err(|e| e.to_string())?;
    if !status.success() {
        let diagnostic = String::from_utf8_lossy(if stderr.is_empty() { &stdout } else { &stderr });
        let safe = diagnostic
            .split_whitespace()
            .map(|word| {
                if word.contains("://") && word.contains('@') {
                    "[remote]"
                } else {
                    word
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
        return Err(format!("{label} failed ({status}): {safe}"));
    }
    String::from_utf8(stdout).map_err(|e| format!("{label} returned non-UTF-8 data: {e}"))
}

pub async fn review(
    store: &FolderStore,
    id: String,
    path: String,
    version: String,
    message: Option<String>,
    expected: Expected,
) -> Result<Value, String> {
    if !is_editor_file(&path) {
        return Err("Choose a Markdown or CSV file.".into());
    }
    let root = repository(store, &id)?;
    if message.is_some() {
        team::checked(&root, &expected).await?;
    }
    let read = || store.folder_files(id.clone(), path.clone(), None, true);
    let file = read().await.map_err(|e| e.to_string())?;
    if file["version"] != version {
        return Err("The file changed on disk. Reload it before reviewing Git changes.".into());
    }
    let status = git(
        &root,
        &[
            "status",
            "--porcelain=v1",
            "--branch",
            "--no-renames",
            "--ignored=matching",
            "-z",
            "--",
            &path,
        ],
    )
    .await?;
    let mut lines = status.split('\0');
    let branch = lines.next().unwrap_or_default().trim_start_matches("## ");
    let code = lines
        .next()
        .unwrap_or_default()
        .get(..2)
        .unwrap_or_default();
    let new = code == "??";
    let can_commit = matches!(code, " M" | "M " | "A " | "??");
    if let Some(message) = message {
        let message = message.trim();
        if team::in_progress(&root) {
            return Err("Finish the operation in progress before saving a version.".into());
        }
        if !can_commit || message.is_empty() || message.len() > 4096 {
            return Err("Review the file status and enter a commit message first.".into());
        }
        if read().await.map_err(|e| e.to_string())?["version"] != version {
            return Err("File changed during review.".into());
        }
        if new {
            git(&root, &["add", "--intent-to-add", "--", &path]).await?;
        }
        // --only excludes all unrelated staged files. Never bypass repository hooks.
        let summary = git(&root, &["commit", "--only", "-m", message, "--", &path]).await?;
        return Ok(json!({"committed":summary}));
    }
    let unborn =
        branch.starts_with("No commits yet on ") || branch.starts_with("Initial commit on ");
    let previous = if code.is_empty() || code == "!!" {
        None
    } else if new || unborn {
        Some(String::new())
    } else {
        Some(team::blob(&root, "HEAD", &path).await?.unwrap_or_default())
    };
    Ok(json!({"status":code,"previous":previous,"canCommit":can_commit}))
}

#[cfg(test)]
#[tokio::test]
async fn commit_is_literal_versioned_and_excludes_unrelated_staged_changes() {
    use std::fs;
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().canonicalize().unwrap();
    let root = base.join("repo");
    fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q"]).await.unwrap();
    for (key, value) in [
        ("user.name", "Test"),
        ("user.email", "editor@example.invalid"),
        ("commit.gpgSign", "false"),
        ("core.hooksPath", "/dev/null"),
    ] {
        git(&root, &["config", "--local", key, value])
            .await
            .unwrap();
    }
    let path = "page [1].md";
    fs::write(root.join(path), "original").unwrap();
    fs::write(root.join("page 1.md"), "unrelated").unwrap();
    git(&root, &["add", "--", "page 1.md"]).await.unwrap();
    let store = FolderStore::new(base.join("grants"));
    let grant = store
        .remember_folder(root.to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap();
    let id = grant["id"].as_str().unwrap();
    let read = || store.folder_files(id.into(), path.into(), None, true);
    let version = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_owned();
    let initial = project(&store, id, Action::Overview).await.unwrap();
    let first = || serde_json::from_value(initial.clone()).unwrap();
    let result = review(
        &store,
        id.into(),
        path.into(),
        version.clone(),
        None,
        first(),
    )
    .await
    .unwrap();
    assert_eq!(result["status"], "??");
    review(
        &store,
        id.into(),
        path.into(),
        version.clone(),
        Some("First page".into()),
        first(),
    )
    .await
    .unwrap();
    assert_eq!(
        git(&root, &["diff", "--cached", "--name-only"])
            .await
            .unwrap()
            .trim(),
        "page 1.md"
    );
    fs::write(root.join(path), "revised").unwrap();
    let current = project(&store, id, Action::Overview).await.unwrap();
    let expected = || serde_json::from_value(current.clone()).unwrap();
    assert!(
        review(
            &store,
            id.into(),
            path.into(),
            version,
            Some("stale".into()),
            expected()
        )
        .await
        .is_err()
    );
    let version = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(
        review(
            &store,
            id.into(),
            path.into(),
            version.clone(),
            Some("stale branch".into()),
            first()
        )
        .await
        .is_err()
    );
    let result = review(
        &store,
        id.into(),
        path.into(),
        version.clone(),
        None,
        expected(),
    )
    .await
    .unwrap();
    assert_eq!(result["previous"], "original");
    assert!(result["canCommit"].as_bool().unwrap());
    let loose = store.remember_file(root.join(path)).await.unwrap();
    assert!(
        review(
            &store,
            loose["id"].as_str().unwrap().into(),
            path.into(),
            version,
            None,
            expected()
        )
        .await
        .is_err()
    );
}

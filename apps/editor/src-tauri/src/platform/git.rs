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

// Detection must not execute Git, load repository config, or search a parent.
pub fn is_repository(store: &FolderStore, id: &str) -> bool {
    repository(store, id).is_ok_and(|root| {
        root.join(".git/HEAD")
            .symlink_metadata()
            .is_ok_and(|m| m.is_file())
    })
}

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
    expected: Expected,
) -> Result<Value, String> {
    if !is_editor_file(&path) {
        return Err("Choose a Markdown, MDX, CSV or Canvas file.".into());
    }
    let root = repository(store, &id)?;
    let file = store
        .folder_files(id, path.clone(), None, true)
        .await
        .map_err(|e| e.to_string())?;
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
    // A rejected commit can leave our intent-to-add entry behind (" A").
    let new = matches!(code, "??" | " A");
    let staged_change = matches!(code, "M " | "A " | "MM" | "AM");
    let can_commit = new || code == " M" || staged_change;
    let unborn =
        branch.starts_with("No commits yet on ") || branch.starts_with("Initial commit on ");
    // Replacing a resolution must compare against the index, not pre-merge HEAD.
    if !expected.merge.is_empty() && code.ends_with('M') {
        let staged = team::staged_oid(&root, &path).await?;
        let previous = team::blob_text(&root, &staged).await?;
        return Ok(json!({"status":code,"previous":previous,"staged":staged,"canCommit":false}));
    }
    let previous = if code.is_empty() || code == "!!" {
        None
    } else if new || unborn {
        Some(String::new())
    } else {
        Some(team::blob(&root, "HEAD", &path).await?.unwrap_or_default())
    };
    let mut result =
        json!({"status":if new { "??" } else { code },"previous":previous,"canCommit":can_commit});
    if staged_change {
        // Saving an open draft can turn A/M into AM/MM after this review.
        let staged = team::staged_oid(&root, &path).await?;
        if code == "AM" {
            // A new document has no HEAD version. Show the writer their latest edits.
            result["stagedText"] = json!(team::blob_text(&root, &staged).await?);
        }
        result["indexVersion"] = json!(staged);
    }
    Ok(result)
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
    let result = review(&store, id.into(), path.into(), version.clone(), first())
        .await
        .unwrap();
    assert_eq!(result["status"], "??");
    git(&root, &["add", "--intent-to-add", "--", path])
        .await
        .unwrap();
    let retry = review(&store, id.into(), path.into(), version.clone(), first())
        .await
        .unwrap();
    assert_eq!(retry, result);
    let page = |version| team::CommitFile {
        path: path.into(),
        version,
        staged: None,
    };
    let commit = |expected, files| {
        project(
            &store,
            id,
            Action::Commit {
                expected,
                files,
                message: "Record changes".into(),
            },
        )
    };
    commit(first(), vec![page(version.clone())]).await.unwrap();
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
    assert!(commit(expected(), vec![page(version)]).await.is_err());
    let version = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(commit(first(), vec![page(version.clone())]).await.is_err());
    let result = review(&store, id.into(), path.into(), version.clone(), expected())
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
            version.clone(),
            expected()
        )
        .await
        .is_err()
    );
    let other = "second.md";
    fs::write(root.join(other), "new").unwrap();
    let second = |version| team::CommitFile {
        path: other.into(),
        version,
        staged: None,
    };
    assert!(
        commit(
            expected(),
            vec![page(version.clone()), second("stale".into())]
        )
        .await
        .is_err()
    );
    let read = store
        .folder_files(id.into(), other.into(), None, true)
        .await
        .unwrap();
    commit(
        expected(),
        vec![
            page(version),
            second(read["version"].as_str().unwrap().into()),
        ],
    )
    .await
    .unwrap();
    assert_eq!(
        git(&root, &["show", "--name-only", "--format=", "HEAD"])
            .await
            .unwrap(),
        "page [1].md\nsecond.md\n"
    );
    // Both a new and an existing document may be edited after git add.
    for (name, status) in [("draft.md", "AM"), (path, "MM")] {
        let current = project(&store, id, Action::Overview).await.unwrap();
        let expected = || serde_json::from_value(current.clone()).unwrap();
        fs::write(root.join(name), "earlier").unwrap();
        git(&root, &["add", "--", name]).await.unwrap();
        fs::write(root.join(name), "earlier\nnew line").unwrap();
        let saved = store
            .folder_files(id.into(), name.into(), None, true)
            .await
            .unwrap();
        let version = saved["version"].as_str().unwrap().to_owned();
        let result = review(&store, id.into(), name.into(), version.clone(), expected())
            .await
            .unwrap();
        assert_eq!(result["status"], status);
        assert_eq!(result["canCommit"], true);
        if status == "AM" {
            assert_eq!(result["stagedText"], "earlier");
        } else {
            assert_eq!(result["previous"], "revised");
        }
        let file = |staged| team::CommitFile {
            path: name.into(),
            version: version.clone(),
            staged,
        };
        assert!(commit(expected(), vec![file(None)]).await.is_err());
        assert!(
            commit(expected(), vec![file(Some("stale".into()))])
                .await
                .is_err()
        );
        commit(
            expected(),
            vec![file(Some(result["indexVersion"].as_str().unwrap().into()))],
        )
        .await
        .unwrap();
        assert_eq!(
            team::blob(&root, "HEAD", name).await.unwrap().as_deref(),
            Some("earlier\nnew line")
        );
    }
    assert_eq!(
        git(&root, &["diff", "--cached", "--name-only"])
            .await
            .unwrap()
            .trim(),
        "page 1.md"
    );
}

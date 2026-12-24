use super::{
    git,
    team::{Action, Expected, project},
};
use beepky_folders::FolderStore;
use serde_json::Value;
use std::{fs, path::Path};

fn expected(info: &Value) -> Expected {
    serde_json::from_value(info.clone()).unwrap()
}
async fn commit(root: &Path, text: &str) {
    fs::write(root.join("notes/page [1].md"), text).unwrap();
    git(root, &["add", "--", "notes/page [1].md"])
        .await
        .unwrap();
    git(root, &["commit", "-m", text.lines().next().unwrap()])
        .await
        .unwrap();
}

#[tokio::test]
async fn team_history_sync_and_reviewed_merge() {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().canonicalize().unwrap();
    let remote = base.join("remote");
    let repo = base.join("repo");
    for (root, author) in [(&remote, "Anna"), (&repo, "Bob")] {
        fs::create_dir_all(root.join("notes")).unwrap();
        git(root, &["init", "-q", "-b", "main"]).await.unwrap();
        for (key, value) in [
            ("user.name", author),
            ("user.email", "editor@example.invalid"),
            ("commit.gpgSign", "false"),
            ("core.hooksPath", "/dev/null"),
            ("core.autocrlf", "false"),
            ("merge.conflictStyle", "merge"),
        ] {
            git(root, &["config", "--local", key, value]).await.unwrap();
        }
    }
    let store = FolderStore::new(base.join("grants"));
    let grant = store
        .remember_folder(repo.to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap();
    let id = grant["id"].as_str().unwrap();
    assert!(super::is_repository(&store, repo.to_str().unwrap()));
    let nested = store
        .remember_folder(repo.join("notes").to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap();
    assert!(!super::is_repository(
        &store,
        nested["id"].as_str().unwrap()
    ));
    let act = |action| project(&store, id, action);
    let path = "notes/page [1].md";
    assert_eq!(act(Action::Overview).await.unwrap()["head"], "");
    git(
        &repo,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    )
    .await
    .unwrap();
    fs::write(remote.join("other.md"), "original").unwrap();
    git(&remote, &["add", "--", "other.md"]).await.unwrap();
    commit(&remote, "First\r\nBody\r\n").await;
    act(Action::Fetch).await.unwrap();
    git(&repo, &["merge", "--ff-only", "origin/main"])
        .await
        .unwrap();
    let start = act(Action::Overview).await.unwrap();
    assert_eq!(start["activity"][0]["paths"][0], path);
    commit(&remote, "Second\r\nBody\r\n").await;
    act(Action::Fetch).await.unwrap();
    let incoming = act(Action::Overview).await.unwrap();
    assert_eq!(incoming["behind"], 1);
    assert_eq!(incoming["incomingFiles"], serde_json::json!([path]));
    assert_eq!(incoming["incoming"][0]["author"], "Anna");
    assert!(
        act(Action::Update {
            expected: expected(&start)
        })
        .await
        .is_err()
    );
    fs::write(repo.join("work.md"), "untracked").unwrap();
    let status = act(Action::Status).await.unwrap();
    assert_eq!(status["behind"], 1);
    assert_eq!(status["changes"][0]["path"], "work.md");
    assert!(status.get("activity").is_none());
    assert!(
        act(Action::Update {
            expected: expected(&incoming)
        })
        .await
        .is_err()
    );
    let update = || {
        act(Action::FastForward {
            expected: expected(&incoming),
        })
    };
    fs::write(repo.join(path), "my edits").unwrap();
    assert!(update().await.is_err());
    assert_eq!(fs::read_to_string(repo.join(path)).unwrap(), "my edits");
    git(&repo, &["restore", "--", path]).await.unwrap();
    update().await.unwrap();
    assert_eq!(
        fs::read_to_string(repo.join("work.md")).unwrap(),
        "untracked"
    );
    fs::remove_file(repo.join("work.md")).unwrap();
    let entries = act(Action::History {
        path: "notes".into(),
    })
    .await
    .unwrap();
    assert_eq!(entries.as_array().unwrap().len(), 2);
    let hash = entries[0]["hash"].as_str().unwrap();
    let snap = act(Action::Snapshot {
        commit: hash.into(),
        path: path.into(),
    })
    .await
    .unwrap();
    assert_eq!(snap["before"], "First\r\nBody\r\n");
    assert_eq!(snap["after"], "Second\r\nBody\r\n");
    for (revision, name) in [
        ("--help", path),
        (hash, "../outside.md"),
        (hash, ".git/data.md"),
        (hash, "secret.txt"),
    ] {
        assert!(
            act(Action::Snapshot {
                commit: revision.into(),
                path: name.into()
            })
            .await
            .is_err()
        );
    }
    let read = || store.folder_files(id.into(), path.into(), None, true);
    let version = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_string();
    let rows = act(Action::Authors {
        path: path.into(),
        version,
        start: 1,
        end: 2,
    })
    .await
    .unwrap();
    assert_eq!(rows[0]["hash"], hash);
    assert_eq!(rows[1]["subject"], "First");
    commit(&remote, "Theirs\n").await;
    fs::write(repo.join("other.md"), "only here").unwrap();
    fs::write(repo.join("map.png"), "image").unwrap();
    git(&repo, &["add", "--", "other.md", "map.png"])
        .await
        .unwrap();
    commit(&repo, "Mine\n").await;
    act(Action::Fetch).await.unwrap();
    let divergent = act(Action::Overview).await.unwrap();
    assert!(
        act(Action::FastForward {
            expected: expected(&divergent)
        })
        .await
        .is_err()
    );
    assert!(!repo.join(".git/MERGE_HEAD").exists());
    assert_eq!(divergent["ahead"], 1);
    assert_eq!(
        act(Action::ShareFiles {
            expected: expected(&divergent)
        })
        .await
        .unwrap(),
        serde_json::json!(["map.png", path, "other.md"])
    );
    assert_eq!(divergent["behind"], 1);
    assert_eq!(divergent["incomingFiles"], serde_json::json!([path]));
    act(Action::Update {
        expected: expected(&divergent),
    })
    .await
    .unwrap();
    let conflict = act(Action::Overview).await.unwrap();
    assert_eq!(conflict["changes"][0]["path"], path);
    assert_eq!(conflict["changes"][0]["conflict"], true);
    let resolve = |version: String| {
        act(Action::Resolve {
            expected: expected(&conflict),
            path: path.into(),
            version,
            staged: None,
        })
    };
    let marker = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(resolve(marker.clone()).await.is_err());
    fs::write(repo.join(path), "Both\n").unwrap();
    assert!(resolve(marker).await.is_err());
    resolve(
        read().await.unwrap()["version"]
            .as_str()
            .unwrap()
            .to_string(),
    )
    .await
    .unwrap();
    let ready = act(Action::Overview).await.unwrap();
    let finish = || {
        act(Action::Finish {
            expected: expected(&ready),
            tree: ready["tree"].as_str().unwrap().into(),
            message: "Agreed text".into(),
        })
    };
    fs::write(repo.join("unrelated.txt"), "other").unwrap();
    git(&repo, &["add", "--", "unrelated.txt"]).await.unwrap();
    assert!(finish().await.is_err());
    git(&repo, &["restore", "--staged", "--", "unrelated.txt"])
        .await
        .unwrap();
    fs::write(repo.join(path), "Corrected\n").unwrap();
    assert!(finish().await.unwrap_err().contains(path));
    let changed = act(Action::Overview).await.unwrap();
    assert_eq!(changed["changes"][0]["unstaged"], true);
    let version = read().await.unwrap()["version"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(resolve(version.clone()).await.is_err());
    let review = super::review(
        &store,
        id.into(),
        path.into(),
        version.clone(),
        expected(&changed),
    )
    .await
    .unwrap();
    assert_eq!(review["previous"], "Both\n");
    act(Action::Resolve {
        expected: expected(&changed),
        path: path.into(),
        version,
        staged: Some(review["staged"].as_str().unwrap().to_string()),
    })
    .await
    .unwrap();
    assert!(finish().await.is_err());
    let revised = act(Action::Overview).await.unwrap();
    act(Action::Finish {
        expected: expected(&revised),
        tree: revised["tree"].as_str().unwrap().into(),
        message: "Updated resolution".into(),
    })
    .await
    .unwrap();
    let done = act(Action::Overview).await.unwrap();
    assert_eq!(done["merge"], "");
    assert_eq!(done["incomingFiles"], serde_json::json!([]));
    act(Action::Branch {
        expected: expected(&done),
        name: "docs/new".into(),
    })
    .await
    .unwrap();
    let branch = act(Action::Overview).await.unwrap();
    assert_eq!(branch["tip"], "");
    let files = act(Action::ShareFiles {
        expected: expected(&branch),
    })
    .await
    .unwrap();
    assert_eq!(files, serde_json::json!(["map.png", path, "other.md"]));
    act(Action::Publish {
        expected: expected(&branch),
    })
    .await
    .unwrap();
    assert_eq!(
        git(&remote, &["show", "docs/new:notes/page [1].md"])
            .await
            .unwrap(),
        "Corrected\n"
    );
    assert_eq!(fs::read_to_string(remote.join(path)).unwrap(), "Theirs\n");
    fs::rename(&repo, base.join("moved")).unwrap();
    fs::create_dir_all(repo.join(".git")).unwrap();
    assert!(
        act(Action::Overview)
            .await
            .unwrap_err()
            .contains("Folder changed")
    );
}

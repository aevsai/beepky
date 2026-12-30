use super::*;
use std::fs;
#[cfg(unix)]
use std::os::unix::fs::symlink;

#[tokio::test]
async fn git_trust_follows_the_grant_and_original_git_directory() -> io::Result<()> {
    let base = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let repo = base.join("repo");
    let git = repo.join(".git");
    fs::create_dir_all(&git)?;
    let path = display_path(&repo);
    let store = FolderStore::new(base.join("grants"));
    store.register(&path)?;
    assert!(!store.git_trusted(&path)?);
    store.set_git_trust(&path, true)?;
    fs::write(git.join("HEAD"), "ref: refs/heads/main")?;
    let store = FolderStore::new(base.join("grants"));
    assert!(store.git_trusted(&path)?);
    store.set_git_trust(&path, false)?;
    assert!(!store.git_trusted(&path)?);
    store.set_git_trust(&path, true)?;
    fs::rename(&git, base.join("previous"))?;
    fs::create_dir(&git)?;
    assert!(!store.git_trusted(&path)?);
    store.set_git_trust(&path, true)?;
    store.disconnect_folder(path.clone()).await?;
    store.register(&path)?;
    assert!(!store.git_trusted(&path)?);
    fs::remove_dir_all(base)
}

#[tokio::test]
async fn disconnect_revokes_duplicate_grants_without_touching_originals() {
    let root = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(&docs).unwrap();
    let store = FolderStore::new(root.join("grants"));
    let editor = FolderStore::new(root.join("editor"));
    let connect = || {
        store.register(docs.to_str().unwrap()).unwrap().unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let id = connect();
    assert_eq!(connect(), id);
    let duplicate = Uuid::new_v4().to_string();
    fs::copy(store.grants.join(&id), store.grants.join(&duplicate)).unwrap();
    let other = editor
        .remember_folder(docs.to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(store.grant(&other).is_err() && editor.grant(&id).is_err());
    // A stale sidebar entry can be removed without touching another app's grant.
    assert_eq!(
        store.root_path(&other).unwrap_err().kind(),
        io::ErrorKind::NotFound
    );
    store.disconnect_folder(other.clone()).await.unwrap();
    store.disconnect_folder(id.clone()).await.unwrap();
    assert!(store.grant(&id).is_err() && store.grant(&duplicate).is_err());
    assert_eq!(editor.root_path(&other).unwrap(), docs);
    assert!(docs.is_dir());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn mac_grants_survive_device_renumbering_but_not_replacement() -> io::Result<()> {
    let root = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(&docs)?;
    let store = FolderStore::new(root.join("grants"));
    let register = || store.register(docs.to_str().unwrap()).map(Option::unwrap);
    let location = register()?;
    let id = location["id"].as_str().unwrap();
    let record = store.grants.join(id);
    let mut grant = store.grant(id)?;
    let volume = grant.volume.clone().expect("test volume must have a UUID");
    let write = |g: &Grant| fs::write(&record, serde_json::to_vec(g).unwrap());

    grant.volume = None;
    grant.device ^= 1;
    write(&grant)?;
    assert!(store.root_path(id).is_err());
    assert!(store.grant(id)?.volume.is_none());
    grant.device ^= 1;
    write(&grant)?;
    assert_eq!(store.root_path(id)?, docs);
    assert_eq!(store.grant(id)?.volume.as_ref(), Some(&volume));

    grant.volume = Some(Uuid::new_v4().to_string());
    write(&grant)?;
    assert!(store.root_path(id).is_err());
    grant.volume = Some(volume);
    grant.device ^= 1;
    write(&grant)?;
    assert_eq!(store.root_path(id)?, docs);
    assert_eq!(register()?, location);
    let location = display_path(&docs);
    assert_eq!(store.root_path(&location)?, docs);
    fs::rename(&docs, root.join("old"))?;
    fs::create_dir(&docs)?;
    assert!(store.root_path(id).is_err());
    assert!(store.root_path(&location).is_err());
    store.disconnect_folder(location).await?;
    assert!(!record.exists());
    fs::remove_dir_all(root)
}

#[tokio::test]
async fn wiki_pages_prefer_siblings_then_the_nearest_matching_subtree() -> io::Result<()> {
    let root = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(docs.join("wiki/infra"))?;
    fs::create_dir_all(docs.join("wiki/technical/platform"))?;
    let from = "wiki/infra/architecture.md";
    let target = "wiki/technical/platform/data-flow-b2b.md";
    fs::write(docs.join(from), "[[data-flow-b2b]]")?;
    fs::write(docs.join(target), "# Data flow")?;
    fs::write(docs.join("wiki/infra/data-flow-b2b.csv"), "not,markdown")?;
    fs::write(docs.join("wiki/infra/old-data-flow-b2b.md"), "not exact")?;
    fs::write(docs.join("data-flow-b2b.md"), "farther")?;
    fs::write(docs.join("wiki/.gitignore"), "ignored/\n")?;
    fs::create_dir(docs.join("wiki/ignored"))?;
    fs::write(docs.join("wiki/ignored/data-flow-b2b.md"), "ignored")?;
    #[cfg(unix)]
    symlink(docs.join(target), docs.join("wiki/data-flow-b2b.md"))?;
    let store = FolderStore::new(root.join("grants"));
    let grant = store.register(docs.to_str().unwrap())?.unwrap();
    let id = grant["id"].as_str().unwrap();
    let find = || store.wiki_files(id.into(), from.into(), "data-flow-b2b".into());
    assert_eq!(
        find().await?["entries"],
        json!([{"path":target,"directory":false,"snippet":null}])
    );
    fs::write(
        docs.join("wiki/technical/data-flow-b2b.markdown"),
        "duplicate",
    )?;
    assert_eq!(find().await?["entries"].as_array().unwrap().len(), 2);
    fs::write(docs.join("wiki/infra/data-flow-b2b.md"), "sibling")?;
    assert_eq!(
        find().await?["entries"][0]["path"],
        "wiki/infra/data-flow-b2b.md"
    );
    assert!(
        store
            .wiki_files(id.into(), from.into(), "../outside".into())
            .await
            .is_err()
    );
    fs::remove_dir_all(root)
}

#[tokio::test]
async fn moves_stay_inside_a_folder_grant_and_never_replace_a_file() -> io::Result<()> {
    let base = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let docs = base.join("docs");
    fs::create_dir_all(docs.join("a/b"))?;
    fs::write(docs.join("note.md"), "original")?;
    fs::write(docs.join("a/note.md"), "existing")?;
    fs::write(docs.join("a/b/.gitignore"), "note.md\n")?;
    let store = FolderStore::new(base.join("grants"));
    let id = display_path(&docs);
    store.register(&id)?;
    let loose = store.remember_file(docs.join("note.md")).await?;
    let attempt = |id: &str, folder: &str| {
        store.move_folder_entry(
            id.into(),
            "note.md".into(),
            folder.into(),
            false,
            None,
            None,
        )
    };
    assert!(attempt(loose["id"].as_str().unwrap(), "a").await.is_err());
    assert_eq!(
        attempt(&id, "a").await.unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert!(attempt(&id, "..").await.is_err());
    assert!(attempt(&id, "a/b").await.is_err());
    #[cfg(unix)]
    {
        symlink(&base, docs.join("link"))?;
        assert!(attempt(&id, "link").await.is_err());
    }
    assert_eq!(fs::read_to_string(docs.join("a/note.md"))?, "existing");
    fs::remove_file(docs.join("a/b/.gitignore"))?;
    attempt(&id, "a/b").await?;
    assert!(!docs.join("note.md").exists());
    store
        .move_folder_entry(
            id.clone(),
            "a/b/note.md".into(),
            String::new(),
            false,
            None,
            None,
        )
        .await?;
    assert_eq!(fs::read_to_string(docs.join("note.md"))?, "original");
    let move_dir = |path: &str, folder: &str| {
        store.move_folder_entry(id.clone(), path.into(), folder.into(), true, None, None)
    };
    fs::create_dir_all(docs.join("archive/a"))?;
    assert!(move_dir("a", "a/b").await.is_err());
    assert!(move_dir("a", "archive").await.is_err());
    assert!(move_dir("note.md", "archive").await.is_err());
    assert!(move_dir("", "archive").await.is_err());
    fs::remove_dir(docs.join("archive/a"))?;
    move_dir("a", "archive").await?;
    assert!(docs.join("archive/a/b").is_dir());
    assert_eq!(
        fs::read_to_string(docs.join("archive/a/note.md"))?,
        "existing"
    );
    let rename = |from: &str, name: &str| {
        store.move_folder_entry(
            id.clone(),
            from.into(),
            String::new(),
            false,
            None,
            Some(name.into()),
        )
    };
    for invalid in ["../escape.md", "folder/name.md", ".hidden.md", "name.csv"] {
        assert!(rename("note.md", invalid).await.is_err());
    }
    fs::write(docs.join("existing.md"), "keep")?;
    assert!(rename("note.md", "existing.md").await.is_err());
    rename("note.md", "renamed.md").await?;
    assert_eq!(fs::read_to_string(docs.join("renamed.md"))?, "original");
    rename("renamed.md", "note.md").await?;
    for (grant, path, body) in [
        (loose["id"].as_str().unwrap(), "note.md", "original"),
        (&id, "../note.md", "original"),
        (&id, "note.md", "stale"),
    ] {
        assert!(
            store
                .delete_folder_file(grant.into(), path.into(), version(body))
                .await
                .is_err()
        );
    }
    assert_eq!(fs::read_to_string(docs.join("existing.md"))?, "keep");
    let transfer = |other: &str| {
        store.move_folder_entry(
            id.clone(),
            "note.md".into(),
            String::new(),
            false,
            Some(other.into()),
            None,
        )
    };
    let other = base.join("other");
    fs::create_dir(&other)?;
    assert!(transfer(&display_path(&other)).await.is_err());
    assert!(transfer(loose["id"].as_str().unwrap()).await.is_err());
    store.register(&display_path(&other))?;
    transfer(&display_path(&other)).await?;
    assert!(!docs.join("note.md").exists());
    assert_eq!(fs::read_to_string(other.join("note.md"))?, "original");
    fs::remove_dir_all(base)
}

#[tokio::test]
async fn loose_file_never_authorizes_its_parent_or_siblings() -> io::Result<()> {
    let root = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(&docs)?;
    let store = FolderStore::new(root.join("grants"));
    fs::write(docs.join("other.md"), "private")?;
    let id = store.remember_file(docs.join("one.md")).await?["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let location = display_path(&docs);
    assert!(store.root_path(&location).is_err());
    let folder = store.register(docs.to_str().unwrap())?.unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_ne!(id, folder);
    assert_eq!(store.root_path(&location)?, docs);
    assert!(store.root_path(&display_path(&root)).is_err());
    fs::create_dir(docs.join("images"))?;
    assert_eq!(store.document_directory(&id, "one.md")?, docs);
    assert!(store.document_directory(&id, "other.md").is_err());
    assert!(store.document_directory(&folder, "../one.md").is_err());
    assert_eq!(
        store.document_directory(&folder, "images/notes.md")?,
        docs.join("images")
    );
    fs::write(docs.join("images/photo.PNG"), [0, 255, 1])?;
    fs::write(docs.join("images/clip.MP4"), b"clip")?;
    assert_eq!(
        store
            .read_image(folder.clone(), "images/clip.MP4".into())
            .await?,
        b"clip"
    );
    assert!(
        store
            .read_image(id.clone(), "images/clip.MP4".into())
            .await
            .is_err()
    );
    File::create(docs.join("large.webm"))?.set_len(100 * 1024 * 1024 + 1)?;
    fs::write(docs.join("images/notes.md"), "not an icon")?;
    let images = store.folder_images(folder.clone(), "images".into()).await?;
    assert_eq!(images["entries"].as_array().unwrap().len(), 1);
    assert_eq!(images["entries"][0]["path"], "images/photo.PNG");
    assert!(
        store
            .folder_images(id.clone(), String::new())
            .await
            .is_err()
    );
    fs::write(docs.join(".gitignore"), "ignored.png\n")?;
    fs::write(docs.join("ignored.png"), "private")?;
    #[cfg(unix)]
    symlink("images/photo.PNG", docs.join("link.png"))?;
    File::create(docs.join("large.jpg"))?.set_len(10 * 1024 * 1024 + 1)?;
    assert_eq!(
        store
            .read_image(folder.clone(), "images/photo.PNG".into())
            .await?,
        [0, 255, 1]
    );
    assert!(
        store
            .read_image(id.clone(), "images/photo.PNG".into())
            .await
            .is_err()
    );
    for path in [
        "../images/photo.PNG",
        "ignored.png",
        "link.png",
        "other.md",
        "large.jpg",
        "large.webm",
    ] {
        assert!(
            store.read_image(folder.clone(), path.into()).await.is_err(),
            "{path}"
        );
    }
    assert!(store.root_path(&id).is_err());
    assert!(
        store
            .wiki_files(id.clone(), "one.md".into(), "other".into())
            .await
            .is_err()
    );
    assert!(
        store
            .editor_entries(id.clone(), String::new(), None, true, true)
            .await
            .is_err()
    );
    assert!(
        store
            .folder_files(id.clone(), "".into(), None, false)
            .await
            .is_err()
    );
    assert!(
        store
            .folder_files(id.clone(), "other.md".into(), None, true)
            .await
            .is_err()
    );
    assert!(
        store
            .save_folder_file(
                id.clone(),
                "other.md".into(),
                "no".into(),
                Some(version("private"))
            )
            .await
            .is_err()
    );
    let board = format!(
        r#"{{"nodes":[],"extra":"{}","beepkyIcon":"place:teal"}}"#,
        "x".repeat(33000)
    );
    fs::write(docs.join("Map.CANVAS"), &board)?;
    let icon = store
        .file_icon_header(folder.clone(), "Map.CANVAS".into())
        .await?;
    assert_eq!(icon.as_deref(), Some("place:teal"));
    assert_eq!(document_preview("Map.CANVAS", board.as_bytes()).2, icon);
    store.disconnect_folder(folder).await?;
    assert!(store.root_path(&location).is_err());
    store
        .save_folder_file(id.clone(), "one.md".into(), "first".into(), None)
        .await?;
    store
        .save_folder_file(
            id.clone(),
            "one.md".into(),
            "next".into(),
            Some(version("first")),
        )
        .await?;
    assert_eq!(
        store
            .folder_files(id.clone(), "one.md".into(), None, true)
            .await?["content"],
        "next"
    );
    assert_eq!(fs::read_to_string(docs.join("other.md"))?, "private");
    fs::write(docs.join("one.md"), "# My recent file\n")?;
    assert_eq!(
        store
            .file_title(id.clone(), "one.md".into())
            .await?
            .as_deref(),
        Some("My recent file")
    );
    let header = format!("---\nbeepky-icon: \"{}\"\n---\n", "x".repeat(8000));
    fs::write(docs.join("one.md"), format!("{header}# My recent file\n"))?;
    assert_eq!(
        store.file_icon_header(id.clone(), "one.md".into()).await?,
        Some(header)
    );
    assert_eq!(
        store
            .file_title(id.clone(), "one.md".into())
            .await?
            .as_deref(),
        Some("My recent file")
    );
    assert!(
        store
            .file_icon_header(id.clone(), "other.md".into())
            .await
            .is_err()
    );
    assert!(store.file_title(id, "other.md".into()).await.is_err());
    fs::remove_dir_all(root)
}

#[tokio::test]
async fn save_reopens_exact_bytes_and_rejects_external_changes() -> io::Result<()> {
    let root = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(&docs)?;
    let file = docs.join("README.md");
    let original = "---\r\ntitle: Test\r\n---\r\n\r\n# First\r\n\r\n<!-- keep -->\r\n";
    fs::write(&file, original)?;
    let store = FolderStore::new(root.join("grants"));
    let id = store
        .remember_folder(docs.to_string_lossy().into_owned())
        .await?
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let read = || store.folder_files(id.clone(), "README.md".into(), None, true);
    let save = |text: String, previous: &Value| {
        store.save_folder_file(
            id.clone(),
            "README.md".into(),
            text,
            Some(previous["version"].as_str().unwrap().to_owned()),
        )
    };
    let initial = read().await?;
    let edited = original.replace("First", "Second");
    save(edited.clone(), &initial).await?;
    let current = read().await?;
    assert_eq!(current["content"], edited);
    assert_eq!(fs::read(&file)?, edited.as_bytes());
    let mut permissions = fs::metadata(&file)?.permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&file, permissions)?;
    assert!(save("unwanted".into(), &current).await.is_err());
    #[cfg(windows)]
    {
        let mut permissions = fs::metadata(&file)?.permissions();
        permissions.set_readonly(false);
        fs::set_permissions(&file, permissions)?;
    }
    fs::remove_file(&file)?;
    assert!(save("unwanted".into(), &current).await.is_err());
    assert!(!file.exists());
    fs::write(&file, "external edit")?;
    assert!(save("unwanted".into(), &current).await.is_err());
    assert_eq!(fs::read_to_string(&file)?, "external edit");
    fs::remove_dir_all(root)
}

#[test]
fn folder_scope_ignores_links_and_saves_only_reviewed_versions() -> io::Result<()> {
    let root = std::env::temp_dir()
        .canonicalize()?
        .join(Uuid::new_v4().to_string());
    fs::create_dir(&root)?;
    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(root.clone());
    for dir in ["docs", "node_modules", "private"] {
        fs::create_dir(root.join(dir))?;
    }
    fs::write(root.join(".gitignore"), "private/\n*.tmp\n")?;
    fs::write(root.join("docs/.gitignore"), "/secret.txt\n!keep.tmp\n")?;
    for path in [
        "docs/visible.md",
        "docs/secret.txt",
        "docs/ignored.tmp",
        "docs/keep.tmp",
        "node_modules/hidden.md",
        "private/a.md",
    ] {
        fs::write(root.join(path), "Needle")?;
    }
    #[cfg(unix)]
    {
        symlink(root.join("docs"), root.join("alias"))?;
        symlink(root.join("docs/visible.md"), root.join("link.md"))?;
    }
    let open = || Folder::new(open_dir(&root)?, PathBuf::new(), vec![]);
    let mut scan = Scan {
        kind: Listing::All,
        query: "needle".into(),
        remaining: 100,
        bytes: 1024,
        results: vec![],
        truncated: false,
    };
    open()?.scan(&mut scan, false)?;
    let mut found: Vec<_> = scan
        .results
        .iter()
        .map(|v| v["path"].as_str().unwrap())
        .collect();
    found.sort();
    assert_eq!(found, ["docs/keep.tmp", "docs/visible.md"]);
    scan.kind = Listing::FileNames { titles: false };
    scan.results.clear();
    scan.bytes = 0;
    open()?.scan(&mut scan, false)?;
    assert!(scan.results.is_empty() && !scan.truncated);
    scan.query = "docs/vis".into();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results.len(), 1);
    assert_eq!(scan.results[0]["path"], "docs/visible.md");
    assert!(scan.results[0]["snippet"].is_null() && !scan.truncated);
    scan.bytes = 1024;
    scan.remaining = 10000;
    fs::write(
        root.join("docs/visible.md"),
        "---\ntitle: 'Start here'\npublished: true\npubDate: '2026-03-09' # post\n---\n\n# Other",
    )?;
    fs::write(root.join("docs/guide.markdown"), "# Getting started\r\n")?;
    scan.kind = Listing::Editor {
        titles: true,
        hide_empty: true,
    };
    scan.query = "visible".into();
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    assert!(scan.results.is_empty());
    scan.query = "getting".into();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results.len(), 1);
    assert_eq!(scan.results[0]["snippet"], "# Getting started");
    assert_eq!(scan.results[0]["title"], "Getting started");
    scan.results.clear();
    scan.kind = Listing::FileNames { titles: true };
    scan.query = "docs/vis".into();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["title"], "Start here");
    scan.kind = Listing::Editor {
        titles: true,
        hide_empty: true,
    };
    scan.query.clear();
    scan.results.clear();
    open()?.resolve("docs")?.scan(&mut scan, false)?;
    assert_eq!(scan.results.len(), 2);
    assert!(
        scan.results
            .iter()
            .any(|e| e["title"] == "Start here" && e["date"] == "2026-03-09")
    );
    assert!(scan.results.iter().all(|e| e["modified"].is_number()));
    assert!(scan.results.iter().any(|e| e["title"] == "Getting started"));
    scan.kind = Listing::Editor {
        titles: false,
        hide_empty: true,
    };
    scan.results.clear();
    open()?.resolve("docs")?.scan(&mut scan, false)?;
    assert_eq!(scan.results.len(), 2);
    assert!(scan.results.iter().all(|e| e.get("title").is_none()));
    fs::create_dir_all(root.join("manual/section"))?;
    fs::write(root.join("manual/section/Page.MARKDOWN"), "# Nested")?;
    fs::create_dir(root.join("empty"))?;
    fs::create_dir(root.join("assets"))?;
    fs::write(root.join("assets/image.png"), "image")?;
    fs::write(root.join("assets/.gitignore"), "ignored.md")?;
    fs::write(root.join("assets/ignored.md"), "ignored")?;
    fs::write(root.join("assets/.hidden.md"), "hidden")?;
    #[cfg(unix)]
    symlink(root.join("docs"), root.join("assets/link"))?;
    for (hide_empty, titles, expected) in [(true, false, 2), (true, true, 2), (false, false, 4)] {
        scan.kind = Listing::Editor { titles, hide_empty };
        scan.remaining = 10000;
        scan.results.clear();
        open()?.scan(&mut scan, false)?;
        assert!(!scan.truncated);
        assert_eq!(scan.results.len(), expected, "{:?}", scan.results);
        assert!(scan.results.iter().all(|e| e["directory"] == true));
        let manual = scan.results.iter().find(|e| e["path"] == "manual").unwrap();
        assert_eq!(
            manual["compactPath"].as_str(),
            hide_empty.then_some("manual/section")
        );
        assert!(scan.results.iter().any(|e| e["path"] == "docs"));
    }
    fs::create_dir_all(root.join("src/content/blog"))?;
    fs::create_dir_all(root.join("src/content/draft"))?;
    fs::create_dir(root.join("src/assets"))?;
    let post = "src/content/blog/post.MDX";
    let body = "---\ntitle: First post\n---\n\n<Map zoom={3} />\n";
    open()?.save(post, body, None)?;
    assert_eq!(open()?.read(post)?["content"], body);
    scan.results.clear();
    scan.query = "zoom".into();
    scan.kind = Listing::Editor {
        titles: true,
        hide_empty: false,
    };
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["path"], post);
    assert_eq!(scan.results[0]["title"], "First post");
    scan.query.clear();
    fs::write(root.join("src/content/draft/idea.md"), "idea")?;
    scan.kind = Listing::Editor {
        titles: false,
        hide_empty: true,
    };
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    let src = scan.results.iter().find(|e| e["path"] == "src").unwrap();
    assert_eq!(src["compactPath"], "src/content");
    fs::write(root.join("src/README.md"), "intro")?;
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    let src = scan.results.iter().find(|e| e["path"] == "src").unwrap();
    assert!(src.get("compactPath").is_none());
    // A partial scan must not hide an unverified branch.
    scan.remaining = 1000;
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    assert!(scan.truncated);
    assert!(scan.results.iter().all(|e| e.get("compactPath").is_none()));
    assert!(scan.results.iter().any(|e| e["path"] == "manual"));
    for path in [
        "/etc/hosts",
        "../outside.md",
        "docs/../outside.md",
        "docs/secret.txt",
        "private/a.md",
        "alias/visible.md",
        "link.md",
        ".env",
    ] {
        assert!(open()?.read(path).is_err(), "{path}");
        assert!(
            open()?.save(path, "bad", Some(&version("Needle"))).is_err(),
            "{path}"
        );
    }
    #[cfg(windows)]
    for path in [
        r"C:/other.md",
        "docs./visible.md",
        "docs/visible.md:stream.md",
        "DOCS~1/out.md",
        r"docs\visible.md",
    ] {
        assert!(open()?.save(path, "bad", None).is_err(), "{path}");
    }
    fs::hard_link(root.join("docs/visible.md"), root.join("linked.md"))?;
    assert!(open()?.read("linked.md").is_err());
    fs::remove_file(root.join("linked.md"))?;
    let canvas = "empty/Board.CANVAS";
    let board = json!({"nodes": [
        {"type":"text", "beepkyShape":"note", "text":"x".repeat(5000)},
        {"type":"text", "beepkyShape":"text", "text":"# Route / Map\nDay 1"}
    ]})
    .to_string();
    open()?.save(canvas, &board, None)?;
    assert_eq!(open()?.read(canvas)?["content"], board);
    assert!(crate::is_editor_file(canvas));
    assert!(!crate::is_assistant_file(canvas));
    let csv = "# Name,Total\r\nFerry,42\r\n";
    open()?.save("empty/list.CSV", csv, None)?;
    assert_eq!(open()?.read("empty/list.CSV")?["content"], csv);
    scan.kind = Listing::Editor {
        titles: true,
        hide_empty: true,
    };
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    assert!(scan.results.iter().any(|e| e["path"] == "empty"));
    scan.results.clear();
    scan.bytes = 32 * 1024;
    scan.query = "route".into();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["title"], "Route / Map");
    scan.results.clear();
    scan.query = "ferry".into();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["path"], "empty/list.CSV");
    assert!(scan.results[0].get("title").is_none());
    scan.kind = Listing::FileNames { titles: true };
    scan.query = ".canvas".into();
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["title"], "Route / Map");
    scan.query = ".csv".into();
    scan.results.clear();
    open()?.scan(&mut scan, false)?;
    assert_eq!(scan.results[0]["path"], "empty/list.CSV");
    let created = open()?.save("docs/new.md", "one", None)?;
    assert!(open()?.save("docs/new.md", "oops", None).is_err());
    open()?.save("docs/new.md", "two", created["version"].as_str())?;
    assert!(
        open()?
            .save("docs/new.md", "oops", created["version"].as_str())
            .is_err()
    );
    assert_eq!(open()?.read("docs/new.md")?["content"], "two");
    assert!(
        open()?
            .save("large.md", &"x".repeat(MAX + 1), None)
            .is_err()
    );
    Ok(())
}

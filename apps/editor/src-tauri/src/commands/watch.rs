use beepky_folders::{FolderStore, is_editor_file, is_ignored_name};
use notify::{
    Config, Event, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher,
    event::{CreateKind, ModifyKind, RemoveKind},
};
use std::{path::Path, time::Duration};
use tauri::{Manager, Resource, ResourceId, State, Webview, ipc::Channel};
use tokio::{sync::mpsc, time::timeout};

struct Locations {
    _watcher: RecommendedWatcher,
}
impl Resource for Locations {}

fn affects(root: &Path, event: &Event) -> bool {
    event.need_rescan()
        || event.paths.iter().any(|path| {
            let Ok(relative) = path.strip_prefix(root) else {
                return false;
            };
            if relative
                .iter()
                .any(|part| part != ".gitignore" && is_ignored_name(&part.to_string_lossy()))
            {
                return false;
            }
            // Renames (including atomic saves) and untyped directory events can change a whole subtree.
            match event.kind {
                EventKind::Create(CreateKind::File)
                | EventKind::Remove(RemoveKind::File)
                | EventKind::Modify(
                    ModifyKind::Data(_) | ModifyKind::Metadata(_) | ModifyKind::Any,
                ) => path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .is_some_and(|s| s == ".gitignore" || is_editor_file(s)),
                _ => true,
            }
        })
}

async fn debounce(mut changes: mpsc::Receiver<()>, channel: Channel<String>, id: String) {
    while changes.recv().await.is_some() {
        loop {
            match timeout(Duration::from_millis(250), changes.recv()).await {
                Ok(Some(())) => continue,
                Ok(None) => return,
                Err(_) => break,
            }
        }
        if channel.send(id.clone()).is_err() {
            return;
        }
    }
}

#[tauri::command]
pub async fn watch_locations(
    webview: Webview,
    store: State<'_, FolderStore>,
    ids: Vec<String>,
    channel: Channel<String>,
) -> Result<(ResourceId, Vec<String>), String> {
    let store = store.inner().clone();
    let (locations, watching) = tokio::task::spawn_blocking(move || watch(&store, ids, channel))
        .await
        .map_err(|e| e.to_string())??;
    Ok((webview.resources_table().add(locations), watching))
}

fn watch(
    store: &FolderStore,
    ids: Vec<String>,
    channel: Channel<String>,
) -> Result<(Locations, Vec<String>), String> {
    let mut roots = Vec::new();
    let mut paths = Vec::new();
    for id in ids {
        // Never watch the parent of a single-file grant or expose event paths to the webview.
        let Ok(root) = store.root_path(&id) else {
            continue;
        };
        paths.push((id.clone(), root.clone()));
        let (tx, rx) = mpsc::channel(1);
        tokio::spawn(debounce(rx, channel.clone(), id));
        roots.push((root, tx));
    }
    let mut watcher = RecommendedWatcher::new(
        move |result: notify::Result<Event>| match result {
            Ok(event) => {
                for (root, tx) in &roots {
                    if affects(root, &event) {
                        let _ = tx.try_send(());
                    }
                }
            }
            Err(error) => eprintln!("Location watch error: {error}"),
        },
        Config::default()
            .with_follow_symlinks(false)
            .with_event_kinds(EventKindMask::CORE),
    )
    .map_err(|e| e.to_string())?;
    let mut watching = Vec::new();
    for (id, path) in paths {
        match watcher.watch(&path, RecursiveMode::Recursive) {
            Ok(()) => watching.push(id),
            Err(error) => eprintln!("Could not watch location: {error}"),
        }
    }
    Ok((Locations { _watcher: watcher }, watching))
}

#[tokio::test]
async fn watches_nested_writes_and_atomic_replacements() {
    use std::fs;
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let store = FolderStore::new(base.join("grants"));
    let root = base.join("docs");
    let sub = root.join("guides");
    fs::create_dir_all(&sub).unwrap();
    let folder = store
        .remember_folder(root.to_str().unwrap().to_owned())
        .await
        .unwrap()
        .unwrap();
    let id = folder["path"].as_str().unwrap().to_owned();
    let loose = base.join("loose.md");
    fs::write(&loose, "private").unwrap();
    let single = store.remember_file(loose).await.unwrap();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let channel = Channel::new(move |_| {
        tx.send(()).unwrap();
        Ok(())
    });
    let (watcher, watching) = watch(
        &store,
        vec![id.clone(), single["id"].as_str().unwrap().to_owned()],
        channel,
    )
    .unwrap();
    assert_eq!(watching, [id]);
    let page = sub.join("page.md");
    fs::write(&page, "one").unwrap();
    fs::write(&page, "two").unwrap();
    let limit = Duration::from_secs(5);
    timeout(limit, rx.recv()).await.unwrap().unwrap();
    assert!(
        timeout(Duration::from_millis(350), rx.recv())
            .await
            .is_err()
    );
    let replacement = sub.join(".tmp");
    fs::write(&replacement, "agent edit").unwrap();
    fs::rename(replacement, &page).unwrap();
    timeout(limit, rx.recv()).await.unwrap().unwrap();
    drop(watcher);
    assert!(timeout(limit, rx.recv()).await.unwrap().is_none());
}

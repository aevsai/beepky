//! One local socket for the open draft’s location. Only the webview owns the draft.
use beepky_folders::FolderStore;
use serde_json::{Value, json};
use std::{
    fs, io,
    os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
    sync::oneshot,
    task::JoinHandle,
    time::timeout,
};
use uuid::Uuid;

// Keep the socket path below Darwin's 104-byte limit even for long home paths.
fn socket(id: &str, create: bool) -> io::Result<PathBuf> {
    let id = Uuid::parse_str(id).map_err(io::Error::other)?;
    let dir = PathBuf::from(format!("/tmp/markdown-editor-{id}"));
    if create
        && let Err(e) = fs::DirBuilder::new().mode(0o700).create(&dir)
        && e.kind() != io::ErrorKind::AlreadyExists
    {
        return Err(e);
    }
    let meta = dir.symlink_metadata()?;
    let home = dirs::home_dir().ok_or_else(|| io::Error::other("Missing home directory"))?;
    if !meta.is_dir() || meta.mode() & 0o077 != 0 || meta.uid() != home.metadata()?.uid() {
        return Err(io::Error::other("Unsafe draft socket directory"));
    }
    Ok(dir.join("draft.sock"))
}

pub fn is_shared(id: &str) -> bool {
    socket(id, false)
        .and_then(|path| path.symlink_metadata())
        .is_ok_and(|meta| meta.file_type().is_socket())
}

// One JSON message in each direction, delimited by a write-side shutdown.
async fn send(stream: &mut UnixStream, data: &Value) -> io::Result<()> {
    stream.write_all(&serde_json::to_vec(data)?).await?;
    stream.shutdown().await
}
async fn receive(stream: &mut UnixStream) -> io::Result<Value> {
    // Two 512 KiB edit strings can each expand sixfold in JSON.
    let mut bytes = vec![];
    stream.take(7 * 1024 * 1024).read_to_end(&mut bytes).await?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub async fn request(id: &str, data: Value) -> io::Result<Value> {
    timeout(Duration::from_secs(8), async {
        let mut stream = UnixStream::connect(socket(id, false)?).await?;
        send(&mut stream, &data).await?;
        receive(&mut stream).await
    })
    .await?
}

type Pending = Arc<Mutex<Option<(String, oneshot::Sender<Value>)>>>;
struct Session {
    key: String,
    path: PathBuf,
    task: JoinHandle<()>,
    pending: Pending,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.task.abort();
        if let Err(e) = fs::remove_file(&self.path) {
            eprintln!("Could not remove draft socket: {e}");
        }
        if let Err(e) = fs::remove_dir(self.path.parent().unwrap()) {
            eprintln!("Could not remove draft directory: {e}");
        }
    }
}

#[derive(Default)]
pub struct DraftBridge(Mutex<Option<Session>>);
impl DraftBridge {
    pub async fn start(
        &self,
        store: FolderStore,
        id: String,
        document: Option<String>,
        key: String,
        channel: Channel<Value>,
    ) -> io::Result<()> {
        let id = store.location_id(&id)?;
        store.root_path(&id)?;
        if let Some(path) = &document {
            if !beepky_folders::is_assistant_file(path) {
                return Err(io::Error::other("Unsupported document"));
            }
            store.file_title(id.clone(), path.clone()).await?;
        }
        let path = socket(&id, true)?;
        let listener = match UnixListener::bind(&path) {
            Ok(socket) => socket,
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => {
                // Only reclaim a socket left by a terminated editor.
                if !path.symlink_metadata()?.file_type().is_socket()
                    || !UnixStream::connect(&path)
                        .await
                        .is_err_and(|e| e.kind() == io::ErrorKind::ConnectionRefused)
                {
                    return Err(e);
                }
                fs::remove_file(&path)?;
                UnixListener::bind(&path)?
            }
            Err(e) => return Err(e),
        };
        let pending = Pending::default();
        let replies = pending.clone();
        let task = tokio::spawn(async move {
            // Serialize requests, including across simultaneous assistant clients.
            loop {
                let (mut stream, _) = match listener.accept().await {
                    Ok(pair) => pair,
                    Err(e) => {
                        eprintln!("Draft listener stopped: {e}");
                        break;
                    }
                };
                let result = timeout(Duration::from_secs(5), async {
                    let mut data = receive(&mut stream).await?;
                    if !data.is_object() {
                        return Err(io::Error::other("Invalid draft request"));
                    }
                    store.root_path(&id)?;
                    if let Some(path) = document.as_ref() {
                        store.file_title(id.clone(), path.clone()).await?;
                    }
                    let token = Uuid::new_v4().to_string();
                    let (tx, rx) = oneshot::channel();
                    data["token"] = json!(token);
                    *replies.lock().unwrap() = Some((token, tx));
                    channel.send(data).map_err(io::Error::other)?;
                    let response = rx.await.map_err(io::Error::other)?;
                    send(&mut stream, &response).await
                })
                .await;
                replies.lock().unwrap().take();
                match result {
                    Ok(Ok(())) => (),
                    Ok(Err(e)) => eprintln!("Draft request failed: {e}"),
                    Err(e) => eprintln!("Draft request timed out: {e}"),
                }
            }
        });
        *self.0.lock().unwrap() = Some(Session {
            key,
            path,
            task,
            pending,
        });
        Ok(())
    }

    pub fn stop(&self, key: &str) {
        self.0.lock().unwrap().take_if(|session| session.key == key);
    }

    pub fn reply(&self, token: &str, data: Value) -> Result<(), &'static str> {
        let sender = self.0.lock().unwrap().as_ref().and_then(|session| {
            session
                .pending
                .lock()
                .unwrap()
                .take_if(|(id, _)| id == token)
        });
        sender
            .ok_or("Draft request expired")?
            .1
            .send(data)
            .map_err(|_| "Draft client disconnected")
    }
}

#![cfg(unix)]

#[path = "../src/platform/draft.rs"]
mod draft;
#[path = "../src/platform/mcp_sessions.rs"]
mod mcp_sessions;
use beepky_folders::FolderStore;
use serde_json::{Value, json};
use std::{fs, os::unix::fs::symlink, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

#[tokio::test]
async fn stdio_follows_connected_folders() {
    check_stdio(false).await;
}

#[tokio::test]
async fn legacy_stdio_stays_pinned() {
    check_stdio(true).await;
}

async fn check_stdio(legacy: bool) {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().canonicalize().unwrap();
    let root = home.join("docs with spaces");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("note.md"), "# Arrival\n\nBlue ferry").unwrap();
    fs::write(root.join("Blue.MDX"), "<Blue />").unwrap();
    fs::write(root.join("ship.csv"), "name,count\nFerry,5").unwrap();
    fs::write(root.join("secrets.txt"), "private").unwrap();
    fs::write(root.join(".gitignore"), "ignored.md").unwrap();
    fs::write(root.join("ignored.md"), "private").unwrap();
    fs::write(home.join("outside.md"), "outside").unwrap();
    symlink(home.join("outside.md"), root.join("link.md")).unwrap();
    let data = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        home.join(".local/share")
    };
    let data = data.join("app.beepky.editor");
    let store = FolderStore::new(data.join(".folder-grants"));
    let grant = store
        .remember_folder(root.to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap();
    let id = grant["id"].as_str().unwrap();
    let path = grant["path"].as_str().unwrap();
    let loose = store.remember_file(home.join("outside.md")).await.unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_markdown-editor"))
        .env("HOME", &home)
        .env_remove("XDG_DATA_HOME")
        .arg("--mcp")
        .args(legacy.then_some(path))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    macro_rules! rpc {($method:literal,$params:expr) => {{
        let msg=json!({"jsonrpc":"2.0","id":1,"method":$method,"params":$params});
        input.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        let reply=timeout(Duration::from_secs(8),lines.next_line()).await.unwrap().unwrap().unwrap();
        serde_json::from_str::<Value>(&reply).unwrap()
    }}}
    let init = rpc!(
        "initialize",
        json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}})
    );
    assert_eq!(init["result"]["serverInfo"]["name"], "beepky");
    assert!(
        init["result"]["capabilities"]["tools"].is_object(),
        "{init}"
    );
    input
        .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
        .await
        .unwrap();
    let tools = rpc!("tools/list", json!({}));
    let second_session = mcp_sessions::announce(&data, "pi-mcp-beepky").unwrap();
    let stale = data
        .join(".mcp-sessions")
        .join(uuid::Uuid::new_v4().to_string());
    fs::write(&stale, "Closed app").unwrap();
    assert_eq!(
        mcp_sessions::connected(&data).unwrap(),
        ["Pi".to_owned(), "test".to_owned()].into()
    );
    assert!(!stale.exists());
    drop(second_session);
    let advertised = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| {
            (
                tool["name"].as_str().unwrap(),
                tool["annotations"]["readOnlyHint"].as_bool().unwrap(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        advertised,
        [
            ("list_documents", true),
            ("search_documents", true),
            ("read_document", true),
            ("current_document", true),
            ("create_document", false),
            ("write_document", false),
            ("append_document", false),
            ("edit_document", false)
        ]
    );
    let list = json!({"name":"list_documents","arguments":{}});
    macro_rules! result {
        ($call:expr) => {{
            let reply = rpc!("tools/call", $call);
            let text = reply["result"]["content"][0]["text"]
                .as_str()
                .unwrap_or_else(|| panic!("{reply}"));
            serde_json::from_str::<Value>(text).unwrap()
        }};
    }
    if !legacy {
        assert_eq!(result!(list), json!({"locations":[path]}));
    }
    for (name, args, expected) in [
        (
            "list_documents",
            if legacy {
                json!({})
            } else {
                json!({"location":path})
            },
            "note.md",
        ),
        ("search_documents", json!({"query":"Blue"}), "Blue ferry"),
        (
            "search_documents",
            json!({"query":".m", "filenames":true}),
            "note.md",
        ),
        ("read_document", json!({"path":"ship.csv"}), "Ferry,5"),
    ] {
        let reply = rpc!("tools/call", json!({"name":name,"arguments":args}));
        assert!(!reply.to_string().contains("Blue.MDX"));
        assert!(
            reply["result"]["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains(expected),
            "{reply}"
        );
    }
    for path in [
        "../outside.md",
        "link.md",
        "ignored.md",
        "secrets.txt",
        "Blue.MDX",
        ".hidden.md",
    ] {
        let reply = rpc!(
            "tools/call",
            json!({"name":"read_document","arguments":{"path":path}})
        );
        assert!(reply["error"].is_object(), "{reply}");
    }
    let second = home.join("other");
    fs::create_dir(&second).unwrap();
    fs::write(second.join("note.md"), "Blue train").unwrap();
    let other = store
        .remember_folder(second.to_str().unwrap().into())
        .await
        .unwrap()
        .unwrap();
    let search = json!({"name":"search_documents","arguments":{"query":"Blue"}});
    let read = |location: &Value| json!({"name":"read_document","arguments":{"location":location,"path":"note.md"}});
    let matches = result!(search);
    if legacy {
        assert!(!matches.to_string().contains("train"));
        assert!(rpc!("tools/call", read(&other["path"]))["error"].is_object());
    } else {
        assert_eq!(result!(list), json!({"locations":[path,second]}));
        assert_eq!(matches["entries"].as_array().unwrap().len(), 2);
        assert_eq!(matches["entries"][0]["location"], path);
        assert_eq!(matches["entries"][1]["location"], other["path"]);
        assert_eq!(result!(read(&other["path"]))["content"], "Blue train");
        assert_eq!(
            result!(read(&grant["path"]))["content"],
            "# Arrival\n\nBlue ferry"
        );
        let scoped = result!(
            json!({"name":"search_documents","arguments":{"location":path,"query":"Blue"}})
        );
        assert!(!scoped.to_string().contains("train"));
        for location in [&loose["id"], &loose["path"], &Value::Null] {
            let outside = json!({"name":"read_document","arguments":{"location":location,"path":"outside.md"}});
            assert!(rpc!("tools/call", outside)["error"].is_object());
        }
        assert!(
            rpc!(
                "tools/call",
                json!({"name":"read_document","arguments":{"path":"note.md"}})
            )["error"]
                .is_object()
        );
    }
    let current = json!({"name":"current_document","arguments":{}});
    assert!(rpc!("tools/call", current)["error"].is_object());
    // Use the real stdio child, private socket and Tauri channel with a test webview endpoint.
    let bridge = std::sync::Arc::new(draft::DraftBridge::default());
    let endpoint = std::sync::Arc::downgrade(&bridge);
    let channel = tauri::ipc::Channel::new(move |message| {
        let req: Value = message.deserialize().unwrap();
        let result = if req["name"] == "current_document" {
            json!({"content":"Unsaved ferry","revision":"1"})
        } else {
            json!({"received":req["name"],"args":req["args"]})
        };
        endpoint
            .upgrade()
            .unwrap()
            .reply(req["token"].as_str().unwrap(), result)
            .unwrap();
        Ok(())
    });
    bridge
        .start(
            store.clone(),
            path.into(),
            Some("note.md".into()),
            "session".into(),
            channel.clone(),
        )
        .await
        .unwrap();
    assert!(draft::is_shared(id));
    let snapshot = rpc!("tools/call", current);
    assert!(
        snapshot["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Unsaved ferry"),
        "{snapshot}"
    );
    if !legacy {
        assert_eq!(result!(current)["location"], path);
    }
    for (name, args) in [
        (
            "create_document",
            json!({"revision":"1","name":"second.md","content":"new"}),
        ),
        ("write_document", json!({"revision":"1","content":"first"})),
        (
            "append_document",
            json!({"revision":"2","content":" second"}),
        ),
        (
            "edit_document",
            json!({"revision":"3","old_text":"first","new_text":"third"}),
        ),
    ] {
        let reply = rpc!("tools/call", json!({"name":name,"arguments":args}));
        let ack: Value =
            serde_json::from_str(reply["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(ack["received"], name);
        assert_eq!(ack["args"], args);
    }
    assert_eq!(
        fs::read_to_string(root.join("note.md")).unwrap(),
        "# Arrival\n\nBlue ferry"
    );
    bridge.stop("old-session");
    assert!(
        draft::request(id, json!({"name":"current_document"}))
            .await
            .is_ok()
    );
    store.disconnect_folder(path.to_string()).await.unwrap();
    assert!(rpc!("tools/call", current)["error"].is_object());
    assert!(
        draft::request(id, json!({"name":"current_document"}))
            .await
            .is_err()
    );
    bridge.stop("session");
    assert!(!draft::is_shared(id));
    assert!(
        draft::request(id, json!({"name":"current_document"}))
            .await
            .is_err()
    );
    if legacy {
        let denied = rpc!(
            "tools/call",
            json!({"name":"read_document","arguments":{"path":"note.md"}})
        );
        assert!(denied["error"].is_object(), "{denied}");
    } else {
        assert!(rpc!("tools/call", read(&grant["path"]))["error"].is_object());
        assert_eq!(result!(list), json!({"locations":[second]}));
        assert!(!result!(search).to_string().contains("ferry"));
        bridge
            .start(
                store.clone(),
                other["id"].as_str().unwrap().into(),
                Some("note.md".into()),
                "second".into(),
                channel,
            )
            .await
            .unwrap();
        assert_eq!(result!(current)["location"], other["path"]);
        bridge.stop("second");
        store
            .disconnect_folder(second.to_str().unwrap().into())
            .await
            .unwrap();
        assert_eq!(result!(list), json!({"locations":[]}));
    }
    drop(input);
    assert!(
        timeout(Duration::from_secs(5), child.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    assert!(mcp_sessions::connected(&data).unwrap().is_empty());
}

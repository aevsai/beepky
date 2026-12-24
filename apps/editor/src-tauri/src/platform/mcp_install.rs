//! Add a location-scoped MCP connection and optionally install Beepky’s instruction-only skill.
use beepky_folders::{FolderStore, open_absolute, update_text_file};
use serde_json::{Value, json, value::RawValue};
#[cfg(unix)]
use std::os::unix::fs::DirBuilderExt;
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

const SKILL: &str = include_str!("../../../../../skills/beepky/SKILL.md");

// Only pass fixed, application-owned relative paths here, never a path from IPC.
fn install_path(home: &Path, relative: &str) -> io::Result<PathBuf> {
    let mut folder = home.to_owned();
    for component in Path::new(relative).parent().unwrap() {
        folder.push(component);
        #[cfg(unix)]
        let created = fs::DirBuilder::new().mode(0o700).create(&folder);
        #[cfg(windows)]
        let created = fs::create_dir(&folder);
        if let Err(e) = created
            && e.kind() != io::ErrorKind::AlreadyExists
        {
            return Err(e);
        }
        open_absolute(&folder, true)?;
    }
    Ok(home.join(relative))
}

fn install_skill(home: &Path, relative: &str) -> io::Result<bool> {
    let path = install_path(home, relative)?;
    update_text_file(&path, |source| match source {
        None => Ok(Some(SKILL.to_owned())),
        Some(SKILL) => Ok(None),
        Some(_) => Err(io::Error::other(
            "A different skill already exists. It was not overwritten.",
        )),
    })
}

pub fn install(
    store: &FolderStore,
    home: &Path,
    id: &str,
    client: &str,
    selected: Option<&Path>,
    skill: bool,
) -> io::Result<bool> {
    let token = store.location_id(id)?;
    store.root_path(&token)?;
    let relative = match client {
        #[cfg(target_os = "macos")]
        "Claude Desktop" => Some("Library/Application Support/Claude/claude_desktop_config.json"),
        #[cfg(windows)]
        "Claude Desktop" => Some("AppData/Roaming/Claude/claude_desktop_config.json"),
        #[cfg(target_os = "linux")]
        "Claude Desktop" => Some(".config/Claude/claude_desktop_config.json"),
        "Claude Code" => Some(".claude.json"),
        "Codex" => Some(".codex/config.toml"),
        "Pi" => Some(".pi/agent/mcp.json"),
        "Custom" => None,
        _ => return Err(io::Error::other("Unsupported MCP client")),
    };
    let skill_path = match (skill, client) {
        (false, _) => None,
        (true, "Claude Code") => Some(".claude/skills/beepky/SKILL.md"),
        (true, "Codex" | "Pi") => Some(".agents/skills/beepky/SKILL.md"),
        _ => {
            return Err(io::Error::other(
                "This client does not support skill installation.",
            ));
        }
    };
    let command = std::env::current_exe()?;
    let command = command
        .to_str()
        .ok_or_else(|| io::Error::other("Expected a UTF-8 application path"))?;
    let key = format!("documents-{}", &token[..8]);
    let path = if let Some(relative) = relative {
        install_path(home, relative)?
    } else {
        selected
            .ok_or_else(|| io::Error::other("Choose an MCP configuration file."))?
            .to_owned()
    };
    let custom = relative.is_none();
    let connected = update_text_file(&path, |source| {
        if custom && source.is_none() {
            return Err(io::Error::other(
                "The selected configuration no longer exists.",
            ));
        }
        match path.extension().and_then(|ext| ext.to_str()) {
            Some("toml") => add_toml(
                source.unwrap_or_default(),
                &key,
                command,
                id,
                &token,
                custom,
            ),
            Some("json") => add_json(source.unwrap_or("{}"), &key, command, id, &token, custom),
            _ => Err(io::Error::other(
                "Choose a .json or .toml MCP configuration.",
            )),
        }
    })?;
    let Some(relative) = skill_path else {
        return Ok(connected);
    };
    // Adding the skill must also work for clients that already have this connection.
    let installed = install_skill(home, relative).map_err(|error| {
        io::Error::other(format!(
            "MCP is configured, but the skill could not be installed at ~/{relative}. {error}"
        ))
    })?;
    Ok(connected || installed)
}

fn conflict() -> io::Error {
    io::Error::other(
        "A different or disabled connection already uses this name. Check the client settings. Nothing was changed.",
    )
}

fn add_json(
    source: &str,
    key: &str,
    command: &str,
    id: &str,
    token: &str,
    custom: bool,
) -> io::Result<Option<String>> {
    // Borrow the exact object so adding one entry doesn't rewrite other settings,
    // including opaque credentials, large numbers, or the user's formatting.
    let invalid = || {
        io::Error::other(
            "Expected a JSON settings object. Check the client configuration. Nothing was changed.",
        )
    };
    let root: BTreeMap<String, &RawValue> = serde_json::from_str(source).map_err(|_| invalid())?;
    if custom && !root.is_empty() && !root.contains_key("mcpServers") {
        return Err(io::Error::other(
            "This file has no mcpServers object. Copy the configuration instead.",
        ));
    }
    let entry = json!({"command":command,"args":["--mcp",id]});
    let (object, empty, addition) = if let Some(raw) = root.get("mcpServers") {
        let servers: BTreeMap<String, &RawValue> =
            serde_json::from_str(raw.get()).map_err(|_| invalid())?;
        if let Some(existing) = servers.get(key) {
            let current: Value = serde_json::from_str(existing.get()).map_err(|_| invalid())?;
            if current["command"] != command
                || (current["args"] != entry["args"] && current["args"] != json!(["--mcp", token]))
                || current["enabled"] == false
                || current["disabled"] == true
                || !current["url"].is_null()
            {
                return Err(conflict());
            }
            return Ok(None);
        }
        (raw.get(), servers.is_empty(), format!("\"{key}\": {entry}"))
    } else {
        (
            source.trim(),
            root.is_empty(),
            format!("\"mcpServers\": {}", json!({key:entry})),
        )
    };
    let offset = object.as_ptr() as usize - source.as_ptr() as usize + 1;
    let mut next = source.to_owned();
    let comma = if empty { "" } else { "," };
    next.insert_str(offset, &format!("\n  {addition}{comma}"));
    Ok(Some(next))
}

fn add_toml(
    source: &str,
    key: &str,
    command: &str,
    id: &str,
    token: &str,
    custom: bool,
) -> io::Result<Option<String>> {
    let invalid = || {
        io::Error::other(
            "Could not add an MCP table. Check the TOML configuration. Nothing was changed.",
        )
    };
    let config = source.parse::<toml::Table>().map_err(|_| invalid())?;
    if custom && !config.is_empty() && !config.contains_key("mcp_servers") {
        return Err(io::Error::other(
            "This file has no mcp_servers table. Copy the configuration instead.",
        ));
    }
    if let Some(servers) = config.get("mcp_servers") {
        let servers = servers.as_table().ok_or_else(invalid)?;
        if let Some(server) = servers.get(key) {
            let args = server.get("args").and_then(toml::Value::as_array);
            if server.get("command").and_then(toml::Value::as_str) != Some(command)
                || !args.is_some_and(|a| {
                    a.len() == 2
                        && a[0].as_str() == Some("--mcp")
                        && a[1].as_str().is_some_and(|arg| arg == id || arg == token)
                })
                || server.get("enabled").and_then(toml::Value::as_bool) == Some(false)
                || server.get("url").is_some()
            {
                return Err(conflict());
            }
            return Ok(None);
        }
    }
    let next = format!(
        "{source}\n[mcp_servers.{key}]\ncommand = {}\nargs = {}\n",
        json!(command),
        json!(["--mcp", id])
    );
    // Inline tables, for example, cannot be extended by appending another table.
    next.parse::<toml::Table>().map_err(|_| invalid())?;
    Ok(Some(next))
}

#[cfg(unix)]
#[tokio::test]
async fn install_is_scoped_additive_and_idempotent() -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, symlink};
    let tmp = tempfile::tempdir()?;
    let home = tmp.path().canonicalize()?;
    let root = home.join("notes");
    fs::create_dir(&root)?;
    let store = FolderStore::new(home.join("grants"));
    let grant = store
        .remember_folder(root.to_str().unwrap().into())
        .await?
        .unwrap();
    let id = grant["path"].as_str().unwrap();
    let key = format!("documents-{}", &grant["id"].as_str().unwrap()[..8]);
    let custom = |path: &Path| install(&store, &home, id, "Custom", Some(path), false);
    for (name, original, incompatible) in [
        (
            "client.json",
            r#"{"mcpServers":{"old":{"command":"other"}}}"#,
            r#"{"servers":{}}"#,
        ),
        (
            "client.toml",
            "[mcp_servers.old]\ncommand = 'other'",
            "title = 'Not an MCP config'",
        ),
    ] {
        let path = home.join(name);
        assert!(custom(&path).is_err());
        assert!(!path.exists());
        fs::write(&path, incompatible)?;
        assert!(custom(&path).is_err());
        assert_eq!(fs::read_to_string(&path)?, incompatible);
        fs::write(&path, original)?;
        assert!(custom(&path)?);
        assert!(!custom(&path)?);
        let updated = fs::read_to_string(path)?;
        assert!(updated.contains(id) && updated.contains("other"));
    }
    let setup = |id, client, skill| install(&store, &home, id, client, None, skill);
    let file = store.remember_file(root.join("one.md")).await?;
    assert!(setup(file["id"].as_str().unwrap(), "Pi", true).is_err());
    assert!(setup(id, "../not-a-client", false).is_err());
    assert!(setup(id, "Claude Desktop", true).is_err());
    assert!(!home.join(".pi").exists());
    let command = std::env::current_exe()?;
    let expected = json!({"command":command,"args":["--mcp",id]});
    for (client, path, original) in [
        (
            "Claude Desktop",
            if cfg!(target_os = "macos") {
                "Library/Application Support/Claude/claude_desktop_config.json"
            } else {
                ".config/Claude/claude_desktop_config.json"
            },
            r#"{"preferences": {"theme":"dark"}, "mcpServers": {"existing": {"command":"example"}}}"#,
        ),
        (
            "Claude Code",
            ".claude.json",
            r#"{"projects":{},"theme":"dark"}"#,
        ),
        ("Pi", ".pi/agent/mcp.json", ""),
        (
            "Codex",
            ".codex/config.toml",
            "# keep this comment\n[mcp_servers.existing]\ncommand = 'example'\n",
        ),
    ] {
        let path = home.join(path);
        if !original.is_empty() {
            fs::create_dir_all(path.parent().unwrap())?;
            fs::write(&path, original)?;
        }
        assert!(setup(id, client, false)?);
        let installed = fs::read_to_string(&path)?;
        let inode = path.metadata()?.ino();
        assert!(!setup(id, client, false)?);
        if client != "Claude Desktop" {
            let skill = home.join(if client == "Claude Code" {
                ".claude/skills/beepky/SKILL.md"
            } else {
                ".agents/skills/beepky/SKILL.md"
            });
            assert!(!skill.exists());
            assert!(setup(id, client, true)?);
            assert_eq!(fs::read_to_string(&skill)?, SKILL);
            assert!(!setup(id, client, true)?);
            fs::write(&skill, "personal instructions")?;
            assert!(
                setup(id, client, true)
                    .unwrap_err()
                    .to_string()
                    .contains("not overwritten")
            );
            assert_eq!(fs::read_to_string(&skill)?, "personal instructions");
            fs::remove_file(skill)?;
        }
        assert_eq!(path.metadata()?.ino(), inode);
        if client == "Codex" {
            assert!(installed.starts_with(original));
            let config = installed.parse::<toml::Table>().unwrap();
            let entry = &config["mcp_servers"][&key];
            assert_eq!(entry["command"].as_str(), command.to_str());
            assert_eq!(entry["args"][1].as_str(), Some(id));
        } else {
            let config: Value = serde_json::from_str(&installed)?;
            assert_eq!(config["mcpServers"][&key], expected);
            if client == "Claude Code" {
                assert_eq!(config["theme"], "dark");
                assert_eq!(config["projects"], json!({}));
            }
            if client == "Claude Desktop" {
                assert!(installed.contains(r#""preferences": {"theme":"dark"}"#));
                assert_eq!(config["mcpServers"]["existing"]["command"], "example");
            }
        }
        let legacy = installed.replace(id, grant["id"].as_str().unwrap());
        fs::write(&path, &legacy)?;
        assert!(!setup(id, client, false)?);
        assert_eq!(fs::read_to_string(&path)?, legacy);
        let conflict = installed.replace(id, "another-grant");
        for invalid in [conflict.as_str(), "{ invalid config"] {
            fs::write(&path, invalid)?;
            assert!(setup(id, client, client != "Claude Desktop").is_err());
            assert_eq!(fs::read_to_string(&path)?, invalid);
        }
        fs::remove_file(&path)?;
        let target = home.join("unrelated");
        fs::write(&target, original)?;
        symlink(&target, &path)?;
        assert!(setup(id, client, false).is_err());
        assert_eq!(fs::read_to_string(target)?, original);
    }
    let path = home.join("settings");
    fs::write(&path, "original")?;
    assert!(
        update_text_file(&path, |_| {
            fs::write(&path, "external")?;
            Ok(Some("stale".into()))
        })
        .is_err()
    );
    assert_eq!(fs::read_to_string(path)?, "external");
    Ok(())
}

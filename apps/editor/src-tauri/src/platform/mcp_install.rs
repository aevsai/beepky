//! Add one MCP connection for all Beepky folders and optionally install the agent skill.
use beepky_folders::{open_absolute, update_text_file};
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
        Some(old) if old == previous_skill() => Ok(Some(SKILL.to_owned())),
        Some(_) => Err(io::Error::other(
            "A different skill already exists. It was not overwritten.",
        )),
    })
}

// Upgrade only the unedited skill shipped with per-folder connections.
fn previous_skill() -> String {
    SKILL.replace(
        "The `beepky` connection covers all connected folders. Call `list_documents` without arguments for locations. Use the exact `location` with relative paths. Search spans all folders unless scoped. Verify the draft’s location before editing.",
        "Each `documents-…` connection covers one location. Use the same connection throughout.",
    )
}

pub fn install(
    home: &Path,
    client: &str,
    selected: Option<&Path>,
    skill: bool,
) -> io::Result<bool> {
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
            Some("toml") => add_toml(source.unwrap_or_default(), command, custom),
            Some("json") => add_json(source.unwrap_or("{}"), command, custom),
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

fn legacy_key(key: &str) -> bool {
    key.strip_prefix("documents-")
        .is_some_and(|id| id.len() == 8 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn add_json(source: &str, command: &str, custom: bool) -> io::Result<Option<String>> {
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
    let entry = json!({"command":command,"args":["--mcp"]});
    let mut next = source.to_owned();
    let (object, empty, addition) = if let Some(raw) = root.get("mcpServers") {
        let servers: BTreeMap<String, &RawValue> =
            serde_json::from_str(raw.get()).map_err(|_| invalid())?;
        if let Some(existing) = servers.get("beepky") {
            let current: Value = serde_json::from_str(existing.get()).map_err(|_| invalid())?;
            if current["command"] != command
                || current["args"] != entry["args"]
                || current["enabled"] == false
                || current["disabled"] == true
                || !current["url"].is_null()
            {
                return Err(conflict());
            }
            return Ok(None);
        }
        // Remove only plain per-folder entries from this executable. Keep customized
        // entries (including disabled ones) and unrelated settings byte-for-byte.
        let mut removed = Vec::new();
        for (key, value) in &servers {
            if !legacy_key(key) {
                continue;
            }
            let Ok(server) = serde_json::from_str::<Value>(value.get()) else {
                continue;
            };
            let Some(folder) = server["args"][1].as_str() else {
                continue;
            };
            if server != json!({"command":command,"args":["--mcp",folder]}) {
                continue;
            }
            let start = value.get().as_ptr() as usize - source.as_ptr() as usize;
            let Some(prefix) = source[..start]
                .trim_end()
                .strip_suffix(':')
                .and_then(|s| s.trim_end().strip_suffix(&format!("\"{key}\"")))
            else {
                continue;
            };
            let prefix = prefix.trim_end();
            // Every old entry except the first owns its preceding comma.
            let from = prefix.strip_suffix(',').unwrap_or(prefix).len();
            removed.push(from..start + value.get().len());
        }
        removed.sort_by_key(|range| range.start);
        let mut empty = servers.is_empty();
        for range in removed.into_iter().rev() {
            if source[..range.start].ends_with('{') {
                // The next entry already has a comma after the new beepky entry.
                empty = true;
            }
            next.replace_range(range, "");
        }
        (raw.get(), empty, format!("\"beepky\": {entry}"))
    } else {
        (
            source.trim(),
            root.is_empty(),
            format!("\"mcpServers\": {}", json!({"beepky":entry})),
        )
    };
    let offset = object.as_ptr() as usize - source.as_ptr() as usize + 1;
    let comma = if empty { "" } else { "," };
    next.insert_str(offset, &format!("\n  {addition}{comma}"));
    serde_json::from_str::<&RawValue>(&next).map_err(|_| invalid())?;
    Ok(Some(next))
}

fn add_toml(source: &str, command: &str, custom: bool) -> io::Result<Option<String>> {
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
    let mut next = source.to_owned();
    if let Some(servers) = config.get("mcp_servers") {
        let servers = servers.as_table().ok_or_else(invalid)?;
        if let Some(server) = servers.get("beepky") {
            let args = server.get("args").and_then(toml::Value::as_array);
            if server.get("command").and_then(toml::Value::as_str) != Some(command)
                || !args.is_some_and(|a| a.len() == 1 && a[0].as_str() == Some("--mcp"))
                || server.get("enabled").and_then(toml::Value::as_bool) == Some(false)
                || server.get("disabled").and_then(toml::Value::as_bool) == Some(true)
                || server.get("url").is_some()
            {
                return Err(conflict());
            }
            return Ok(None);
        }
        for (key, server) in servers {
            if !legacy_key(key) || server.as_table().is_none_or(|table| table.len() != 2) {
                continue;
            }
            let Some(folder) = server
                .get("args")
                .and_then(toml::Value::as_array)
                .and_then(|args| args.get(1))
                .and_then(toml::Value::as_str)
            else {
                continue;
            };
            // Only the exact table emitted by the old installer, never a user's custom table.
            let old = format!(
                "\n[mcp_servers.{key}]\ncommand = {}\nargs = {}\n",
                json!(command),
                json!(["--mcp", folder])
            );
            if let Some((before, after)) = next.split_once(&old) {
                let candidate = format!("{before}\n{after}");
                if candidate.parse::<toml::Table>().is_ok_and(|config| {
                    config
                        .get("mcp_servers")
                        .is_none_or(|t| t.get(key).is_none())
                }) {
                    next = candidate;
                }
            }
        }
    }
    next.push_str(&format!(
        "\n[mcp_servers.beepky]\ncommand = {}\nargs = [\"--mcp\"]\n",
        json!(command)
    ));
    // Inline tables, for example, cannot be extended by appending another table.
    next.parse::<toml::Table>().map_err(|_| invalid())?;
    Ok(Some(next))
}

#[test]
fn reinstall_consolidates_only_unmodified_beepky_entries() -> io::Result<()> {
    let source = r#"{"mcpServers":{
        "documents-12345678":{"args":["--mcp","/one"],"command":"editor"},
        "documents-12345679": {"command":"editor","args":["--mcp","/two"],"disabled":true},
        "documents-12345680": {"command":"other","args":["--mcp","/three"]},
        "documents-abcdef01": {"command":"editor","args":["--mcp","/four"]}
    }}"#;
    let next = add_json(source, "editor", false)?.unwrap();
    let config: Value = serde_json::from_str(&next)?;
    let servers = &config["mcpServers"];
    assert_eq!(servers.as_object().unwrap().len(), 3);
    assert_eq!(servers["beepky"]["args"], json!(["--mcp"]));
    assert_eq!(servers["documents-12345679"]["disabled"], true);
    assert_eq!(servers["documents-12345680"]["command"], "other");
    assert!(add_json(&next, "editor", false)?.is_none());

    let old =
        "\n[mcp_servers.documents-12345678]\ncommand = \"editor\"\nargs = [\"--mcp\",\"/one\"]\n";
    let custom = old.replace("12345678", "abcdef01") + "enabled = false\n";
    let next = add_toml(&format!("# keep\n{old}{custom}"), "editor", false)?.unwrap();
    assert!(next.starts_with("# keep") && next.contains(&custom));
    assert!(!next.contains("12345678"));
    assert!(add_toml(&next, "editor", false)?.is_none());
    Ok(())
}

#[cfg(unix)]
#[test]
fn install_is_additive_and_idempotent() -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, symlink};
    let tmp = tempfile::tempdir()?;
    let home = tmp.path().canonicalize()?;
    let custom = |path: &Path| install(&home, "Custom", Some(path), false);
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
        assert!(updated.contains("beepky") && updated.contains("other"));
    }
    let setup = |client, skill| install(&home, client, None, skill);
    assert!(setup("../not-a-client", false).is_err());
    assert!(setup("Claude Desktop", true).is_err());
    assert!(!home.join(".pi").exists());
    let command = std::env::current_exe()?;
    let expected = json!({"command":command,"args":["--mcp"]});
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
        assert!(setup(client, false)?);
        let installed = fs::read_to_string(&path)?;
        let inode = path.metadata()?.ino();
        assert!(!setup(client, false)?);
        if client != "Claude Desktop" {
            let skill = home.join(if client == "Claude Code" {
                ".claude/skills/beepky/SKILL.md"
            } else {
                ".agents/skills/beepky/SKILL.md"
            });
            assert!(!skill.exists());
            assert!(setup(client, true)?);
            assert_eq!(fs::read_to_string(&skill)?, SKILL);
            assert!(!setup(client, true)?);
            let previous = previous_skill();
            assert_ne!(previous, SKILL);
            fs::write(&skill, previous)?;
            assert!(setup(client, true)?);
            assert_eq!(fs::read_to_string(&skill)?, SKILL);
            fs::write(&skill, "personal instructions")?;
            assert!(
                setup(client, true)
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
            let entry = &config["mcp_servers"]["beepky"];
            assert_eq!(entry["command"].as_str(), command.to_str());
            assert_eq!(json!(entry["args"]), json!(["--mcp"]));
        } else {
            let config: Value = serde_json::from_str(&installed)?;
            assert_eq!(config["mcpServers"]["beepky"], expected);
            if client == "Claude Code" {
                assert_eq!(config["theme"], "dark");
                assert_eq!(config["projects"], json!({}));
            }
            if client == "Claude Desktop" {
                assert!(installed.contains(r#""preferences": {"theme":"dark"}"#));
                assert_eq!(config["mcpServers"]["existing"]["command"], "example");
            }
        }
        let conflict = installed.replace("--mcp", "--other");
        for invalid in [conflict.as_str(), "{ invalid config"] {
            fs::write(&path, invalid)?;
            assert!(setup(client, client != "Claude Desktop").is_err());
            assert_eq!(fs::read_to_string(&path)?, invalid);
        }
        fs::remove_file(&path)?;
        let target = home.join("unrelated");
        fs::write(&target, original)?;
        symlink(&target, &path)?;
        assert!(setup(client, false).is_err());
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

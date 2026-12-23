//! Desktop transport: use the authenticated GitHub CLI, never credentials from the editor.
use super::{git, run};
pub use crate::github::Request;
use serde_json::Value;
use std::path::Path;
use tokio::process::Command;

async fn api(endpoint: String, body: Option<Value>) -> Result<Value, String> {
    let gh = [
        #[cfg(windows)]
        r"C:\Program Files\GitHub CLI\gh.exe",
        #[cfg(unix)]
        "/usr/bin/gh",
        #[cfg(unix)]
        "/opt/homebrew/bin/gh",
        #[cfg(unix)]
        "/usr/local/bin/gh",
        #[cfg(unix)]
        "/opt/local/bin/gh",
    ]
    .into_iter()
    .find(|p| Path::new(p).is_file())
    .ok_or("Install GitHub CLI (gh), then run gh auth login for github.com.")?;
    let mut cmd = Command::new(gh);
    cmd.current_dir(Path::new(gh).parent().unwrap())
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env_remove("GH_DEBUG")
        .args(["api", "--hostname", "github.com", &endpoint]);
    if body.is_some() {
        cmd.args(["--method", "POST", "--input", "-"]);
    }
    let data = run(cmd, "GitHub", body.map(|v| v.to_string())).await?;
    serde_json::from_str(&data).map_err(|e| format!("Unexpected GitHub response: {e}"))
}

pub(super) async fn request(root: &Path, request: Request) -> Result<Value, String> {
    let url = git(root, &["remote", "get-url", "origin"]).await?;
    crate::github::request(crate::github::slug(&url)?, request, api).await
}

//! Optional GitHub.com REST calls through the user's authenticated GitHub CLI.
use super::{git, run, team::oid};
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::Path;
use tokio::process::Command;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    List,
    Profiles {
        head: String,
    },
    Read {
        number: u64,
    },
    Create {
        repo: String,
        head: String,
        base: String,
        title: String,
        body: String,
    },
    Comment {
        repo: String,
        number: u64,
        body: String,
    },
    Review {
        repo: String,
        number: u64,
        head: String,
        event: String,
        body: String,
    },
    Suggest {
        repo: String,
        number: u64,
        head: String,
        path: String,
        line: u32,
        body: String,
    },
}

fn slug(url: &str) -> Result<&str, String> {
    let url = url.trim().trim_end_matches('/');
    let name = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .into_iter()
    .find_map(|prefix| url.strip_prefix(prefix))
    .unwrap_or_default();
    let name = name.strip_suffix(".git").unwrap_or(name);
    if name.split('/').count() != 2
        || !name.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        })
    {
        return Err("GitHub reviews require a github.com origin (SSH or HTTPS).".into());
    }
    Ok(name)
}

async fn api(endpoint: &str, body: Option<Value>) -> Result<Value, String> {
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
        .args(["api", "--hostname", "github.com", endpoint]);
    if body.is_some() {
        cmd.args(["--method", "POST", "--input", "-"]);
    }
    let data = run(cmd, "GitHub", body.map(|v| v.to_string())).await?;
    serde_json::from_str(&data).map_err(|e| format!("Unexpected GitHub response: {e}"))
}

fn post(repo: &str, request: Request) -> Result<(String, Value), String> {
    let (reviewed, endpoint, body) = match request {
        Request::Create {
            repo,
            head,
            base,
            title,
            body,
        } if !title.trim().is_empty() && !head.is_empty() && !base.is_empty() => (
            repo,
            "pulls".into(),
            json!({"title":title,"head":head,"base":base,"body":body}),
        ),
        Request::Comment { repo, number, body } if !body.trim().is_empty() => (
            repo,
            format!("issues/{number}/comments"),
            json!({"body":body}),
        ),
        Request::Review {
            repo,
            number,
            head,
            event,
            body,
        } if oid(&head)
            && matches!(event.as_str(), "APPROVE" | "REQUEST_CHANGES" | "COMMENT")
            && (event == "APPROVE" || !body.trim().is_empty()) =>
        {
            (
                repo,
                format!("pulls/{number}/reviews"),
                json!({"commit_id":head,"event":event,"body":body}),
            )
        }
        Request::Suggest {
            repo,
            number,
            head,
            path,
            line,
            body,
        } if oid(&head) && line > 0 && !path.is_empty() && !body.contains("```") => (
            repo,
            format!("pulls/{number}/comments"),
            json!({"commit_id":head,"path":path,"line":line,"side":"RIGHT","body":format!("```suggestion\n{body}\n```")}),
        ),
        _ => {
            return Err(
                "Check the review fields. Suggestions cannot contain triple backticks.".into(),
            );
        }
    };
    if reviewed != repo || body.to_string().len() > 65536 {
        return Err("Check the GitHub destination and message size.".into());
    }
    Ok((endpoint, body))
}

pub(super) async fn request(root: &Path, request: Request) -> Result<Value, String> {
    let url = git(root, &["remote", "get-url", "origin"]).await?;
    let repo = slug(&url)?;
    let base = format!("repos/{repo}");
    match request {
        Request::List => {
            let list = format!("{base}/pulls?state=open&per_page=30");
            let (info, pulls) = tokio::try_join!(api(&base, None), api(&list, None))?;
            Ok(json!({"repo":repo,"base":info["default_branch"],"pulls":pulls}))
        }
        Request::Profiles { head } if head.is_empty() || oid(&head) => {
            // An unpublished working branch has no origin tip. Match its shared
            // history against GitHub's default branch instead of sending HEAD.
            let mut endpoint = format!("{base}/commits?per_page=80");
            if !head.is_empty() {
                endpoint.push_str(&format!("&sha={head}"));
            }
            let commits = api(&endpoint, None).await?;
            let mut profiles = json!({});
            for commit in commits.as_array().ok_or("Expected a list of commits")? {
                if let (Some(hash), Some(id), Some(login)) = (
                    commit["sha"].as_str(),
                    commit["author"]["id"].as_u64(),
                    commit["author"]["login"].as_str(),
                ) {
                    profiles[hash] = json!({"id":id,"login":login});
                }
            }
            Ok(profiles)
        }
        Request::Read { number } => {
            let pr = format!("{base}/pulls/{number}");
            let files = format!("{pr}/files?per_page=50");
            let comments = format!("{base}/issues/{number}/comments?per_page=50");
            let reviews = format!("{pr}/reviews?per_page=50");
            let inline = format!("{pr}/comments?per_page=50");
            let (before, files, comments, reviews, inline) = tokio::try_join!(
                api(&pr, None),
                api(&files, None),
                api(&comments, None),
                api(&reviews, None),
                api(&inline, None)
            )?;
            let after = api(&pr, None).await?;
            if before["head"]["sha"] != after["head"]["sha"] {
                return Err("Pull request changed. Refresh and review it again.".into());
            }
            Ok(
                json!({"repo":repo,"pr":after,"files":files,"comments":comments,"reviews":reviews,"inline":inline}),
            )
        }
        request => {
            let (endpoint, body) = post(repo, request)?;
            if let Some(head) = body.get("commit_id") {
                let pr = endpoint.split('/').take(2).collect::<Vec<_>>().join("/");
                let latest = api(&format!("{base}/{pr}"), None).await?;
                if &latest["head"]["sha"] != head || latest["state"] != "open" {
                    return Err("The pull request changed. Review the latest version first.".into());
                }
            }
            let result = api(&format!("{base}/{endpoint}"), Some(body)).await?;
            Ok(json!({"number":result["number"]}))
        }
    }
}

#[test]
fn reviews_pin_the_repository_and_commit() {
    assert_eq!(slug("git@github.com:team/docs.git").unwrap(), "team/docs");
    assert_eq!(slug("https://github.com/team/docs").unwrap(), "team/docs");
    for url in [
        "https://github.com.evil/team/docs",
        "https://github.com/../docs",
        "https://user@github.com/org/docs",
    ] {
        assert!(slug(url).is_err());
    }
    let suggestion = || Request::Suggest {
        repo: "team/docs".into(),
        number: 4,
        head: "1".repeat(40),
        path: "one.md".into(),
        line: 5,
        body: "Updated".into(),
    };
    assert!(post("other/docs", suggestion()).is_err());
    let (url, body) = post("team/docs", suggestion()).unwrap();
    assert_eq!(url, "pulls/4/comments");
    assert_eq!(body["side"], "RIGHT");
    assert_eq!(body["body"], "```suggestion\nUpdated\n```");
}

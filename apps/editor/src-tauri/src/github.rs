//! Shared GitHub request validation, review snapshots and publication checks.
use serde::Deserialize;
use serde_json::{Value, json};

pub fn oid(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
}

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
        base: String,
        event: String,
        body: String,
    },
    Suggest {
        repo: String,
        number: u64,
        head: String,
        base: String,
        path: String,
        line: u32,
        body: String,
    },
}

#[cfg(not(target_os = "ios"))]
pub fn slug(url: &str) -> Result<&str, String> {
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
            ..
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
            ..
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

pub async fn request<F: Future<Output = Result<Value, String>> + Send>(
    repo: &str,
    request: Request,
    api: impl Fn(String, Option<Value>) -> F,
) -> Result<Value, String> {
    let base = format!("repos/{repo}");
    match request {
        Request::List => {
            let list = format!("{base}/pulls?state=open&per_page=30");
            // Drain every native callback even when one request fails.
            let (info, pulls) = tokio::join!(api(base, None), api(list, None));
            Ok(json!({"repo":repo,"base":info?["default_branch"],"pulls":pulls?}))
        }
        Request::Profiles { head } if head.is_empty() || oid(&head) => {
            // An unpublished working branch has no origin tip. Match its shared
            // history against GitHub's default branch instead of sending HEAD.
            let mut endpoint = format!("{base}/commits?per_page=80");
            if !head.is_empty() {
                endpoint.push_str(&format!("&sha={head}"));
            }
            let commits = api(endpoint, None).await?;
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
            let before = api(pr.clone(), None).await?;
            let (files, comments, reviews, inline) = tokio::join!(
                api(files, None),
                api(comments, None),
                api(reviews, None),
                api(inline, None)
            );
            let (files, comments, reviews, inline) = (files?, comments?, reviews?, inline?);
            let after = api(pr, None).await?;
            if before["head"]["sha"] != after["head"]["sha"]
                || before["base"]["sha"] != after["base"]["sha"]
            {
                return Err("Pull request changed. Refresh and review it again.".into());
            }
            Ok(
                json!({"repo":repo,"pr":after,"files":files,"comments":comments,"reviews":reviews,"inline":inline}),
            )
        }
        request => {
            let reviewed = match &request {
                Request::Review { number, base, .. } | Request::Suggest { number, base, .. } => {
                    Some((*number, base.clone()))
                }
                _ => None,
            };
            let (endpoint, body) = post(repo, request)?;
            if let Some((number, base_sha)) = reviewed {
                let latest = api(format!("{base}/pulls/{number}"), None).await?;
                if latest["head"]["sha"] != body["commit_id"]
                    || latest["base"]["sha"] != base_sha
                    || latest["state"] != "open"
                {
                    return Err("The pull request changed. Review the latest version first.".into());
                }
            }
            let result = api(format!("{base}/{endpoint}"), Some(body)).await?;
            Ok(json!({"number":result["number"]}))
        }
    }
}

#[cfg(not(target_os = "ios"))]
#[tokio::test]
async fn review_rejects_changed_base_or_head_before_posting() {
    for (head, base) in [("3", "2"), ("1", "3"), ("1", "2")] {
        let review = Request::Review {
            repo: "team/docs".into(),
            number: 4,
            head: "1".repeat(40),
            base: "2".repeat(40),
            event: "APPROVE".into(),
            body: String::new(),
        };
        let result = request("team/docs", review, |endpoint, body| async move {
            if let Some(body) = body {
                assert_eq!((head, base), ("1", "2"));
                assert_eq!(endpoint, "repos/team/docs/pulls/4/reviews");
                assert_eq!(body["commit_id"], "1".repeat(40));
                return Ok(json!({}));
            }
            assert_eq!(endpoint, "repos/team/docs/pulls/4");
            Ok(json!({"state":"open", "head":{"sha":head.repeat(40)}, "base":{"sha":base.repeat(40)}}))
        }).await;
        assert_eq!(result.is_ok(), (head, base) == ("1", "2"));
    }
}

#[cfg(not(target_os = "ios"))]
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
        base: "2".repeat(40),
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

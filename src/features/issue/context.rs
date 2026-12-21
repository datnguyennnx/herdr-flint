use crate::features::problem::refs;
use crate::gh;
use crate::jsonval::{self, Value};
use crate::repo::{self, Failure, Repo};
use std::path::Path;

const ISSUE_FIELDS: &str = "number,title,body,author,labels,state,stateReason,url,createdAt,updatedAt,assignees,milestone,closedByPullRequestsReferences";
const TIMELINE_ISSUE_FIELDS: &str = "number,title,state,url";
const SHOW_BODY_CHARS: usize = 500;
const TIMELINE_BODY_CHARS: usize = 200;
const SHOW_BODY_MAX_CHARS: usize = 20_000;

pub fn show(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    show_for(&repo, gh, number)
}

fn show_for(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    let slug = repo.slug();
    let (issue, comments, timeline, mut warnings) = fetch(gh, &slug, number, ISSUE_FIELDS)?;
    let author = issue.get("author").and_then(|a| a.get_str("login"));
    let labels = issue.get("labels").cloned().unwrap_or_else(empty_array);
    let linked = issue
        .get("closedByPullRequestsReferences")
        .cloned()
        .unwrap_or_else(empty_array);
    let subject = jsonval::obj(vec![
        ("repo", jsonval::string(slug)),
        ("number", jsonval::number(number)),
        ("url", jsonval::opt_str(issue.get_str("url"))),
        ("title", jsonval::opt_str(issue.get_str("title"))),
        ("state", jsonval::opt_str(issue.get_str("state"))),
        (
            "stateReason",
            jsonval::opt_str(issue.get_str("stateReason")),
        ),
        ("author", jsonval::opt_str(author)),
        ("labels", labels),
        ("createdAt", jsonval::opt_str(issue.get_str("createdAt"))),
        ("updatedAt", jsonval::opt_str(issue.get_str("updatedAt"))),
    ]);
    let mut value = jsonval::obj(vec![
        ("schemaVersion", jsonval::string("flints.issue/v1")),
        ("kind", jsonval::string("issue")),
        ("subject", subject),
        ("workspace", workspace_json(repo)),
        ("issue", issue),
        (
            "conversation",
            jsonval::obj(vec![("comments", comments), ("timeline", timeline)]),
        ),
        ("links", jsonval::obj(vec![("linkedPullRequests", linked)])),
        ("capabilities", capabilities_json()),
    ]);
    let (references, reference_counts) = match refs::resolve(repo, gh, "issue", &value) {
        Ok(pair) => pair,
        Err(failure) => {
            warnings.push(format!("references unavailable: {}", failure.message));
            refs::empty()
        }
    };
    attach_references(&mut value, references, reference_counts);
    attach_warnings(&mut value, &warnings);
    Ok(value)
}

fn attach_references(value: &mut Value, references: Value, counts: Value) {
    if let Value::Obj(fields) = value {
        fields.push(("references".to_string(), references));
        fields.push(("referenceCounts".to_string(), counts));
    }
}

fn attach_warnings(value: &mut Value, warnings: &[String]) {
    if let Value::Obj(fields) = value {
        fields.push((
            "warnings".to_string(),
            jsonval::arr(
                warnings
                    .iter()
                    .map(|warning| jsonval::string(warning.as_str()))
                    .collect(),
            ),
        ));
    }
}

pub fn timeline(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    timeline_for(&repo, gh, number)
}

fn timeline_for(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    let slug = repo.slug();
    let (issue, comments, timeline, warnings) = fetch(gh, &slug, number, TIMELINE_ISSUE_FIELDS)?;
    let subject = jsonval::obj(vec![
        ("repo", jsonval::string(slug)),
        ("number", jsonval::number(number)),
        ("url", jsonval::opt_str(issue.get_str("url"))),
        ("title", jsonval::opt_str(issue.get_str("title"))),
        ("state", jsonval::opt_str(issue.get_str("state"))),
    ]);
    let mut value = jsonval::obj(vec![
        ("schemaVersion", jsonval::string("flints.issue.timeline/v1")),
        ("kind", jsonval::string("issue")),
        ("subject", subject),
        ("workspace", workspace_json(repo)),
        ("comments", comments),
        ("timeline", timeline),
        ("capabilities", capabilities_json()),
    ]);
    attach_warnings(&mut value, &warnings);
    Ok(value)
}

fn fetch(
    gh: &str,
    slug: &str,
    number: u64,
    issue_fields: &str,
) -> Result<(Value, Value, Value, Vec<String>), Failure> {
    let gh_path = Path::new(gh);
    let issue_args = view_args(slug, number, issue_fields);
    let comments_path = comments_endpoint(slug, number);
    let timeline_path = timeline_endpoint(slug, number);
    let (issue_result, comments_raw, timeline_raw) = std::thread::scope(|scope| {
        let issue = scope.spawn(|| {
            let raw = gh::object(gh_path, &issue_args).map_err(Failure::from)?;
            parse_value("issue", &raw)
        });
        let comments = scope.spawn(|| gh::api_pages(gh_path, &comments_path));
        let timeline = scope.spawn(|| gh::api_pages(gh_path, &timeline_path));
        let issue_result = join(issue).and_then(|result| result);
        let comments_raw = join(comments).and_then(|result| result.map_err(Failure::from));
        let timeline_raw = join(timeline).and_then(|result| result.map_err(Failure::from));
        (issue_result, comments_raw, timeline_raw)
    });
    let issue = issue_result?;
    let mut warnings = Vec::new();
    let comments = optional_array(comments_raw, "comments", &mut warnings);
    let timeline = optional_array(timeline_raw, "timeline", &mut warnings);
    Ok((issue, comments, timeline, warnings))
}

fn optional_array(
    result: Result<String, Failure>,
    label: &str,
    warnings: &mut Vec<String>,
) -> Value {
    match result.and_then(|raw| parse_array(label, &raw)) {
        Ok(value) => value,
        Err(failure) => {
            warnings.push(format!("{label} unavailable: {}", failure.message));
            empty_array()
        }
    }
}

fn join<T>(handle: std::thread::ScopedJoinHandle<'_, T>) -> Result<T, Failure> {
    handle
        .join()
        .map_err(|_| Failure::new("gh_failed", "gh request thread panicked"))
}

fn parse_value(label: &str, raw: &str) -> Result<Value, Failure> {
    Value::parse(raw).map_err(|error| Failure::new("parse", format!("{label}: {error}")))
}

fn parse_array(label: &str, raw: &str) -> Result<Value, Failure> {
    let value = parse_value(label, raw)?;
    if value.as_arr().is_some() {
        Ok(value)
    } else {
        Err(Failure::new(
            "parse",
            format!("{label}: expected a JSON array"),
        ))
    }
}

fn empty_array() -> Value {
    jsonval::arr(Vec::new())
}

fn view_args(slug: &str, number: u64, fields: &str) -> Vec<String> {
    vec![
        "issue".to_string(),
        "view".to_string(),
        number.to_string(),
        "--repo".to_string(),
        slug.to_string(),
        "--json".to_string(),
        fields.to_string(),
    ]
}

fn comments_endpoint(slug: &str, number: u64) -> String {
    format!("repos/{slug}/issues/{number}/comments?per_page=100")
}

fn timeline_endpoint(slug: &str, number: u64) -> String {
    format!("repos/{slug}/issues/{number}/timeline?per_page=100")
}

fn workspace_json(repo: &Repo) -> Value {
    jsonval::obj(vec![
        ("root", jsonval::string(repo.root.clone())),
        ("owner", jsonval::string(repo.owner.clone())),
        ("repo", jsonval::string(repo.name.clone())),
    ])
}

fn capabilities_json() -> Value {
    jsonval::obj(vec![
        ("read", Value::Bool(true)),
        ("write", Value::Bool(false)),
    ])
}

pub fn render_show_md(v: &Value) -> String {
    let subject = v.get("subject");
    let title = subject.map(|s| text(s, "title")).unwrap_or("");
    let number = subject.and_then(|s| s.get_u64("number")).unwrap_or(0);
    let state = subject.map(|s| text(s, "state")).unwrap_or("");
    let author = subject.map(|s| text(s, "author")).unwrap_or("");
    let labels = label_names(subject.and_then(|s| s.get("labels")));
    let labels = if labels.is_empty() {
        "none".to_string()
    } else {
        labels
    };

    let mut lines = vec![format!("# {title} (#{number})"), String::new()];
    lines.push(format!(
        "state: {} · author: {} · labels: {labels}",
        or_unknown(state),
        or_unknown(author)
    ));
    let url = subject.map(|s| text(s, "url")).unwrap_or("");
    if !url.is_empty() {
        lines.push(format!("url: {url}"));
    }
    let reason = subject.map(|s| text(s, "stateReason")).unwrap_or("");
    if !reason.is_empty() {
        lines.push(format!("stateReason: {reason}"));
    }
    lines.push(String::new());

    let body = v
        .get("issue")
        .and_then(|issue| issue.get_str("body"))
        .unwrap_or("")
        .trim();
    if body.is_empty() {
        lines.push("(no description)".to_string());
    } else {
        let (shown, truncated) = bound_text(body, SHOW_BODY_MAX_CHARS);
        lines.push(shown);
        if truncated {
            lines.push(format!(
                "(body truncated: showing {} of {} characters; use --json for full body)",
                SHOW_BODY_MAX_CHARS,
                body.chars().count()
            ));
        }
    }
    lines.push(String::new());

    lines.push("## Conversation".to_string());
    lines.push(String::new());
    let comments = v
        .get("conversation")
        .and_then(|c| c.get("comments"))
        .and_then(|c| c.as_arr());
    let comment_count = comments.map(|items| items.len()).unwrap_or(0);
    lines.push(count_label(comment_count, "comment"));
    if let Some(items) = comments {
        for item in items {
            lines.push(comment_line(item, SHOW_BODY_CHARS));
        }
    }
    let events = v
        .get("conversation")
        .and_then(|c| c.get("timeline"))
        .and_then(|c| c.as_arr());
    let event_count = events.map(|items| items.len()).unwrap_or(0);
    lines.push(String::new());
    lines.push(count_label(event_count, "timeline event"));

    let linked = v
        .get("links")
        .and_then(|l| l.get("linkedPullRequests"))
        .and_then(|l| l.as_arr());
    let linked_lines: Vec<String> = linked
        .map(|items| items.iter().filter_map(pr_line).collect())
        .unwrap_or_default();
    if !linked_lines.is_empty() {
        lines.push(String::new());
        lines.push("## Linked pull requests".to_string());
        lines.push(String::new());
        lines.extend(linked_lines);
    }

    push_warnings(&mut lines, v);
    lines.push(String::new());
    lines.push("capabilities: read-only".to_string());
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

pub fn render_timeline_md(v: &Value) -> String {
    let subject = v.get("subject");
    let title = subject.map(|s| text(s, "title")).unwrap_or("");
    let number = subject.and_then(|s| s.get_u64("number")).unwrap_or(0);
    let mut lines = vec![format!("# Timeline — {title} (#{number})")];
    let url = subject.map(|s| text(s, "url")).unwrap_or("");
    if !url.is_empty() {
        lines.push(format!("url: {url}"));
    }

    lines.push(String::new());
    lines.push("## Comments".to_string());
    lines.push(String::new());
    let comments = v.get("comments").and_then(|c| c.as_arr());
    let comment_count = comments.map(|items| items.len()).unwrap_or(0);
    lines.push(count_label(comment_count, "comment"));
    if let Some(items) = comments {
        for item in items {
            lines.push(comment_line(item, TIMELINE_BODY_CHARS));
        }
    }

    lines.push(String::new());
    lines.push("## Timeline".to_string());
    lines.push(String::new());
    let events = v.get("timeline").and_then(|t| t.as_arr());
    let event_count = events.map(|items| items.len()).unwrap_or(0);
    lines.push(count_label(event_count, "timeline event"));
    if let Some(items) = events {
        for item in items {
            if let Some(line) = timeline_line(item) {
                lines.push(line);
            }
        }
    }

    push_warnings(&mut lines, v);
    lines.push(String::new());
    lines.push("capabilities: read-only".to_string());
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn push_warnings(lines: &mut Vec<String>, v: &Value) {
    let Some(items) = v.get("warnings").and_then(Value::as_arr) else {
        return;
    };
    let warnings: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
    if warnings.is_empty() {
        return;
    }
    lines.push(String::new());
    lines.push("## Warnings".to_string());
    for warning in warnings {
        lines.push(format!("- {warning}"));
    }
}

fn bound_text(text: &str, max: usize) -> (String, bool) {
    if text.chars().count() <= max {
        (text.to_string(), false)
    } else {
        (text.chars().take(max).collect(), true)
    }
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get_str(key).unwrap_or("")
}

fn or_unknown(value: &str) -> &str {
    if value.is_empty() {
        "unknown"
    } else {
        value
    }
}

fn label_names(labels: Option<&Value>) -> String {
    let Some(items) = labels.and_then(|value| value.as_arr()) else {
        return String::new();
    };
    items
        .iter()
        .filter_map(|item| item.get_str("name").or_else(|| item.as_str()))
        .collect::<Vec<_>>()
        .join(", ")
}

fn login_of(value: Option<&Value>) -> Option<&str> {
    let value = value?;
    value.as_str().or_else(|| value.get_str("login"))
}

fn person<'a>(item: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| login_of(item.get(key)))
}

fn first_text<'a>(item: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| item.get_str(key))
}

fn summary(text: &str, limit: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= limit {
        return flat;
    }
    let cut: String = flat.chars().take(limit).collect();
    format!("{}…", cut.trim_end())
}

fn count_label(count: usize, noun: &str) -> String {
    if count == 1 {
        format!("1 {noun}")
    } else {
        format!("{count} {noun}s")
    }
}

fn comment_line(item: &Value, limit: usize) -> String {
    let author = person(item, &["author", "user"]).unwrap_or("unknown");
    let date = first_text(item, &["created_at", "createdAt"]).unwrap_or("");
    let body = first_text(item, &["body"])
        .map(|body| summary(body, limit))
        .unwrap_or_default();
    let stamp = if date.is_empty() {
        String::new()
    } else {
        format!(" ({date})")
    };
    let detail = if body.is_empty() {
        String::new()
    } else {
        format!(": {body}")
    };
    format!("- **{author}**{stamp}{detail}")
}

fn timeline_line(item: &Value) -> Option<String> {
    let event = first_text(item, &["event"]).unwrap_or("");
    let actor = person(item, &["actor", "user", "author"]).unwrap_or("");
    let date = first_text(item, &["created_at", "createdAt"]).unwrap_or("");
    let detail = first_text(item, &["body"])
        .filter(|body| !body.trim().is_empty())
        .map(|body| summary(body, TIMELINE_BODY_CHARS))
        .or_else(|| {
            item.get("label")
                .and_then(|label| label.get_str("name"))
                .map(str::to_string)
        })
        .or_else(|| item.get_str("label").map(str::to_string));
    let target = timeline_target(item);
    if event.is_empty()
        && actor.is_empty()
        && date.is_empty()
        && detail.is_none()
        && target.is_none()
    {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    if !date.is_empty() {
        parts.push(date.to_string());
    }
    if !actor.is_empty() {
        parts.push(actor.to_string());
    }
    if !event.is_empty() {
        parts.push(event.to_string());
    }
    if let Some(detail) = detail.as_deref() {
        if !detail.is_empty() {
            parts.push(detail.to_string());
        }
    }
    if let Some(target) = target {
        parts.push(target);
    }
    Some(format!("- {}", parts.join(" · ")))
}

fn timeline_target(item: &Value) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    if let Some(issue) = item.get("source").and_then(|source| source.get("issue")) {
        let repo = issue.get_str("repository_url").and_then(api_repo_slug);
        let number = issue.get_u64("number");
        let is_pr = issue
            .get("pull_request")
            .map(|value| !value.is_null())
            .unwrap_or(false);
        let target = match (repo, number) {
            (Some(repo), Some(number)) => format!("{repo}#{number}"),
            (None, Some(number)) => format!("#{number}"),
            (Some(repo), None) => repo,
            (None, None) => String::new(),
        };
        let mut text = String::new();
        if !target.is_empty() {
            text.push_str(if is_pr { "PR " } else { "issue " });
            text.push_str(&target);
        }
        if let Some(title) = issue
            .get_str("title")
            .filter(|title| !title.trim().is_empty())
        {
            if !text.is_empty() {
                text.push(' ');
            }
            text.push_str(&summary(title, 100));
        }
        if let Some(url) = issue
            .get_str("html_url")
            .or_else(|| issue.get_str("url"))
            .filter(|url| !url.is_empty())
        {
            if !text.is_empty() {
                text.push(' ');
            }
            text.push_str(url);
        }
        if !text.is_empty() {
            parts.push(text);
        }
    }
    if let Some(sha) = item
        .get_str("commit_id")
        .or_else(|| item.get_str("sha"))
        .filter(|sha| !sha.is_empty())
    {
        parts.push(format!("commit {sha}"));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" "))
    }
}

fn api_repo_slug(url: &str) -> Option<String> {
    let parts: Vec<&str> = url
        .trim_end_matches('/')
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() < 2 {
        return None;
    }
    let owner = parts[parts.len() - 2];
    let name = parts[parts.len() - 1];
    if owner.is_empty() || name.is_empty() {
        return None;
    }
    Some(format!("{owner}/{name}"))
}

fn pr_line(item: &Value) -> Option<String> {
    if let Some(url) = item.as_str() {
        return if url.is_empty() {
            None
        } else {
            Some(format!("- {url}"))
        };
    }
    let number = item.get_u64("number");
    let title = item.get_str("title").unwrap_or("");
    let url = item.get_str("url").unwrap_or("");
    if number.is_none() && title.is_empty() && url.is_empty() {
        return None;
    }
    let mut line = String::from("- ");
    if let Some(number) = number {
        line.push_str(&format!("#{number}"));
        if !title.is_empty() {
            line.push(' ');
        }
    }
    if !title.is_empty() {
        line.push_str(title);
    }
    if !url.is_empty() {
        if line.len() > 2 {
            line.push_str(" — ");
        }
        line.push_str(url);
    }
    Some(line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    const ISSUE_JSON: &str = r#"{"number":7,"title":"Fix","body":"Body","author":{"login":"ada"},"labels":[{"name":"bug"}],"state":"OPEN","stateReason":null,"url":"https://github.com/ada/herdr/issues/7","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","closedByPullRequestsReferences":[]}"#;
    const COMMENTS_JSON: &str = r#"[{"id":1,"user":{"login":"bob"},"created_at":"2026-01-02T03:00:00Z","body":"Looks good"}]"#;
    const TIMELINE_JSON: &str = r#"[{"event":"labeled","actor":{"login":"ada"},"created_at":"2026-01-03T00:00:00Z","label":{"name":"bug"}}]"#;

    fn fake_gh(name: &str) -> FakeGh {
        let script = format!(
            "#!/bin/sh\ncase \"$*\" in\n  *comments*) printf '%s' '{COMMENTS_JSON}' ;;\n  *timeline*) printf '%s' '{TIMELINE_JSON}' ;;\n  *--json*) printf '%s' '{ISSUE_JSON}' ;;\n  *) exit 1 ;;\nesac\n"
        );
        FakeGh::new(name, &script)
    }

    #[test]
    fn endpoints_and_view_args_target_the_issue() {
        assert_eq!(
            comments_endpoint("ada/herdr", 7),
            "repos/ada/herdr/issues/7/comments?per_page=100"
        );
        assert_eq!(
            timeline_endpoint("ada/herdr", 7),
            "repos/ada/herdr/issues/7/timeline?per_page=100"
        );
        let expected: Vec<String> = [
            "issue",
            "view",
            "7",
            "--repo",
            "ada/herdr",
            "--json",
            ISSUE_FIELDS,
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        assert_eq!(view_args("ada/herdr", 7, ISSUE_FIELDS), expected);
    }

    #[test]
    fn show_combines_issue_comments_and_timeline() {
        let gh = fake_gh("issue-show");
        let repo = repo::sample();
        let value = show_for(&repo, gh.path.to_str().unwrap(), 7).unwrap();
        assert_eq!(value.get_str("schemaVersion"), Some("flints.issue/v1"));
        assert_eq!(value.get_str("kind"), Some("issue"));
        let subject = value.get("subject").unwrap();
        assert_eq!(subject.get_str("repo"), Some("ada/herdr"));
        assert_eq!(subject.get_u64("number"), Some(7));
        assert_eq!(subject.get_str("title"), Some("Fix"));
        assert_eq!(subject.get_str("state"), Some("OPEN"));
        assert_eq!(subject.get_str("author"), Some("ada"));
        assert_eq!(
            subject.get_str("url"),
            Some("https://github.com/ada/herdr/issues/7")
        );
        assert_eq!(
            subject
                .get("labels")
                .and_then(|l| l.as_arr())
                .map(|l| l.len()),
            Some(1)
        );
        let workspace = value.get("workspace").unwrap();
        assert_eq!(workspace.get_str("root"), Some("/tmp/herdr-flints"));
        assert_eq!(workspace.get_str("owner"), Some("ada"));
        assert_eq!(workspace.get_str("repo"), Some("herdr"));
        assert_eq!(
            value.get("issue").and_then(|i| i.get_u64("number")),
            Some(7)
        );
        let conversation = value.get("conversation").unwrap();
        assert_eq!(
            conversation
                .get("comments")
                .and_then(|c| c.as_arr())
                .map(|a| a.len()),
            Some(1)
        );
        assert_eq!(
            conversation
                .get("timeline")
                .and_then(|c| c.as_arr())
                .map(|a| a.len()),
            Some(1)
        );
        let links = value
            .get("links")
            .and_then(|l| l.get("linkedPullRequests"))
            .and_then(|a| a.as_arr());
        assert_eq!(links.map(|a| a.len()), Some(0));
        let capabilities = value.get("capabilities").unwrap();
        assert_eq!(capabilities.get_bool("read"), Some(true));
        assert_eq!(capabilities.get_bool("write"), Some(false));
        assert_eq!(
            value
                .get("references")
                .and_then(|r| r.as_arr())
                .map(|a| a.len()),
            Some(0)
        );
        let counts = value.get("referenceCounts").unwrap();
        assert_eq!(counts.get_u64("total"), Some(0));
        assert_eq!(counts.get_bool("truncated"), Some(false));
    }

    #[test]
    fn show_fetches_issue_comments_and_timeline_concurrently() {
        let script = format!(
            r#"#!/bin/sh
dir="$0.barrier"
mkdir -p "$dir"
if [ -f "$dir/sequential" ]; then exit 1; fi
case "$*" in
  *comments*) tag=comments; body='{COMMENTS_JSON}' ;;
  *timeline*) tag=timeline; body='{TIMELINE_JSON}' ;;
  *--json*) tag=view; body='{ISSUE_JSON}' ;;
  *) exit 1 ;;
esac
: > "$dir/$tag.arrived"
i=0
while [ ! -f "$dir/view.arrived" ] || [ ! -f "$dir/comments.arrived" ] || [ ! -f "$dir/timeline.arrived" ]; do
  i=$((i+1))
  if [ "$i" -ge 40 ]; then
    : > "$dir/sequential"
    exit 1
  fi
  sleep 0.05
done
printf '%s' "$body"
"#
        );
        let gh = FakeGh::new("issue-concurrent", &script);
        let barrier = gh.path.with_extension("barrier");
        let repo = repo::sample();
        let value = show_for(&repo, gh.path.to_str().unwrap(), 7).unwrap();
        assert!(!barrier.join("sequential").exists(), "issue requests did not overlap");
        for tag in ["view", "comments", "timeline"] {
            assert!(barrier.join(format!("{tag}.arrived")).exists(), "{tag} never started");
        }
        assert_eq!(value.get_str("schemaVersion"), Some("flints.issue/v1"));
        assert_eq!(value.get_str("kind"), Some("issue"));
        let subject = value.get("subject").unwrap();
        assert_eq!(subject.get_str("repo"), Some("ada/herdr"));
        assert_eq!(subject.get_u64("number"), Some(7));
        assert_eq!(subject.get_str("title"), Some("Fix"));
        assert_eq!(subject.get_str("state"), Some("OPEN"));
        let conversation = value.get("conversation").unwrap();
        assert_eq!(conversation.get("comments").and_then(Value::as_arr).map(|a| a.len()), Some(1));
        assert_eq!(conversation.get("timeline").and_then(Value::as_arr).map(|a| a.len()), Some(1));
        assert!(value.get("warnings").and_then(Value::as_arr).unwrap().is_empty());
        assert_eq!(
            value.get("referenceCounts").and_then(|c| c.get_u64("total")),
            Some(0)
        );
    }

    #[test]
    fn timeline_combines_comments_and_timeline() {
        let gh = fake_gh("issue-timeline");
        let repo = repo::sample();
        let value = timeline_for(&repo, gh.path.to_str().unwrap(), 7).unwrap();
        assert_eq!(
            value.get_str("schemaVersion"),
            Some("flints.issue.timeline/v1")
        );
        assert_eq!(value.get_str("kind"), Some("issue"));
        let subject = value.get("subject").unwrap();
        assert_eq!(subject.get_str("repo"), Some("ada/herdr"));
        assert_eq!(subject.get_u64("number"), Some(7));
        assert_eq!(subject.get_str("title"), Some("Fix"));
        assert_eq!(subject.get_str("state"), Some("OPEN"));
        assert_eq!(
            value
                .get("comments")
                .and_then(|c| c.as_arr())
                .map(|a| a.len()),
            Some(1)
        );
        assert_eq!(
            value
                .get("timeline")
                .and_then(|c| c.as_arr())
                .map(|a| a.len()),
            Some(1)
        );
        assert!(value.get("workspace").is_some());
        assert_eq!(
            value.get("capabilities").and_then(|c| c.get_bool("write")),
            Some(false)
        );
    }

    const SHOW_FIXTURE: &str = r#"{
        "schemaVersion":"flints.issue/v1",
        "kind":"issue",
        "subject":{"repo":"ada/herdr","number":7,"url":"https://github.com/ada/herdr/issues/7","title":"Fix crash","state":"OPEN","stateReason":null,"author":"ada","labels":[{"name":"bug"},{"name":"help wanted"}],"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"},
        "workspace":{"root":"/w/herdr","owner":"ada","repo":"herdr"},
        "issue":{"number":7,"title":"Fix crash","body":"It crashes on start.\n\nSteps:\n1. run","author":{"login":"ada"},"labels":[{"name":"bug"}],"state":"OPEN","url":"https://github.com/ada/herdr/issues/7"},
        "conversation":{"comments":[{"user":{"login":"bob"},"created_at":"2026-01-02T03:00:00Z","body":"Still\nreproduces"}],"timeline":[{"event":"labeled","actor":{"login":"ada"},"created_at":"2026-01-03T00:00:00Z","label":{"name":"bug"}}]},
        "links":{"linkedPullRequests":[{"number":9,"url":"https://github.com/ada/herdr/pull/9","title":"Fix"}]},
        "capabilities":{"read":true,"write":false}
    }"#;

    #[test]
    fn render_show_md_summarizes_the_issue() {
        let md = render_show_md(&Value::parse(SHOW_FIXTURE).unwrap());
        assert!(md.starts_with("# Fix crash (#7)\n"));
        assert!(md.contains("state: OPEN · author: ada · labels: bug, help wanted"));
        assert!(md.contains("url: https://github.com/ada/herdr/issues/7"));
        assert!(md.contains("It crashes on start."));
        assert!(md.contains("1 comment\n- **bob** (2026-01-02T03:00:00Z): Still reproduces"));
        assert!(md.contains("1 timeline event"));
        assert!(md.contains("## Linked pull requests"));
        assert!(md.contains("- #9 Fix — https://github.com/ada/herdr/pull/9"));
        assert!(md.contains("capabilities: read-only"));
    }

    const TIMELINE_FIXTURE: &str = r#"{
        "schemaVersion":"flints.issue.timeline/v1",
        "kind":"issue",
        "subject":{"repo":"ada/herdr","number":7,"url":"https://github.com/ada/herdr/issues/7","title":"Fix crash","state":"OPEN"},
        "workspace":{"root":"/w/herdr","owner":"ada","repo":"herdr"},
        "comments":[{"user":{"login":"bob"},"created_at":"2026-01-02T03:00:00Z","body":"Looks good to me"}],
        "timeline":[
            {"event":"labeled","actor":{"login":"ada"},"created_at":"2026-01-03T00:00:00Z","label":{"name":"bug"}},
            {"event":"commented","actor":{"login":"bob"},"created_at":"2026-01-04T00:00:00Z","body":"One more thing"},
            {}
        ],
        "capabilities":{"read":true,"write":false}
    }"#;

    #[test]
    fn render_timeline_md_lists_comments_and_events() {
        let md = render_timeline_md(&Value::parse(TIMELINE_FIXTURE).unwrap());
        assert!(md.starts_with("# Timeline — Fix crash (#7)\n"));
        assert!(md.contains("url: https://github.com/ada/herdr/issues/7"));
        assert!(md.contains("1 comment\n- **bob** (2026-01-02T03:00:00Z): Looks good to me"));
        assert!(md.contains("3 timeline events"));
        assert!(md.contains("- 2026-01-03T00:00:00Z · ada · labeled · bug"));
        assert!(md.contains("- 2026-01-04T00:00:00Z · bob · commented · One more thing"));
        assert_eq!(md.lines().filter(|line| line.starts_with("- ")).count(), 3);
        assert!(md.contains("capabilities: read-only"));
    }

    #[test]
    fn renderers_survive_missing_fields() {
        let empty = Value::parse("{}").unwrap();
        let null = Value::parse("null").unwrap();
        assert!(render_show_md(&empty).contains("capabilities: read-only"));
        assert!(render_show_md(&null).contains("capabilities: read-only"));
        assert!(render_timeline_md(&empty).contains("capabilities: read-only"));
        assert!(render_timeline_md(&null).contains("capabilities: read-only"));
    }

    #[test]
    fn render_show_md_bounds_long_body_and_shows_warnings() {
        let long = "x".repeat(SHOW_BODY_MAX_CHARS + 500);
        let fixture = format!(
            r#"{{"subject":{{"number":7,"title":"Long"}},"issue":{{"body":"{long}"}},"warnings":["timeline unavailable: HTTP 500"]}}"#
        );
        let md = render_show_md(&Value::parse(&fixture).unwrap());
        assert!(md.contains("body truncated"));
        assert!(!md.contains(&"x".repeat(SHOW_BODY_MAX_CHARS + 1)));
        assert!(md.contains("timeline unavailable"));
    }

    #[test]
    fn render_timeline_md_enriches_cross_references_and_commits() {
        let value = Value::parse(
            r#"{"subject":{"number":7,"title":"Fix"},"comments":[],"timeline":[
              {"event":"cross-referenced","actor":{"login":"bob"},"created_at":"2026-01-05T00:00:00Z","commit_id":"deadbeef1234","source":{"issue":{"number":9,"title":"Fix crash","html_url":"https://github.com/ada/herdr/pull/9","repository_url":"https://api.github.com/repos/ada/herdr","pull_request":{"url":"https://api.github.com/repos/ada/herdr/pulls/9"}}}}
            ]}"#,
        )
        .unwrap();
        let md = render_timeline_md(&value);
        assert!(md.contains("PR ada/herdr#9 Fix crash https://github.com/ada/herdr/pull/9"));
        assert!(md.contains("commit deadbeef1234"));
    }

    #[test]
    fn show_surfaces_optional_and_reference_warnings() {
        let issue = r#"{"number":7,"title":"Fix","body":"see #9","author":{"login":"ada"},"labels":[],"state":"OPEN","url":"https://github.com/ada/herdr/issues/7","closedByPullRequestsReferences":[]}"#;
        let comments =
            r#"[{"user":{"login":"bob"},"created_at":"2026-01-02T03:00:00Z","body":"hi"}]"#;
        let script = format!(
            "#!/bin/sh\ncase \"$*\" in\n  *comments*) printf '%s' '{comments}' ;;\n  *timeline*) exit 1 ;;\n  *--json*) printf '%s' '{issue}' ;;\n  *) exit 1 ;;\nesac\n"
        );
        let gh = FakeGh::new("issue-warnings", &script);
        let repo = repo::sample();
        let value = show_for(&repo, gh.path.to_str().unwrap(), 7).unwrap();
        let warnings: Vec<&str> = value
            .get("warnings")
            .and_then(Value::as_arr)
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(warnings
            .iter()
            .any(|warning| warning.contains("timeline unavailable")));
        assert!(warnings
            .iter()
            .any(|warning| warning.contains("references unavailable")));
        assert_eq!(
            value
                .get("conversation")
                .and_then(|c| c.get("timeline"))
                .and_then(Value::as_arr)
                .map(|a| a.len()),
            Some(0)
        );
    }
}

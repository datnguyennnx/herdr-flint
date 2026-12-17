pub mod prompt;
pub mod refs;

use crate::jsonval::{self, Value};
use crate::repo::Failure;
use std::fmt::Write as _;
use std::path::Path;

const BODY_MAX_CHARS: usize = 6000;

pub fn context(repo_dir: &Path, gh: &str, kind: &str, number: u64) -> Result<Value, Failure> {
    let snapshot = match kind {
        "issue" => crate::features::issue::context::show(repo_dir, gh, number)?,
        "pr" => crate::features::pr::context::snapshot(repo_dir, gh, number)?,
        other => {
            return Err(Failure::new(
                "usage",
                format!("problem: unknown kind `{other}` (expected issue or pr)"),
            ))
        }
    };
    let is_issue = kind == "issue";
    let null = Value::Null;
    let workspace = snapshot
        .get("workspace")
        .cloned()
        .unwrap_or_else(|| {
            jsonval::obj(vec![
                ("root", Value::Null),
                ("owner", Value::Null),
                ("repo", Value::Null),
            ])
        });
    let subject = snapshot.get("subject").unwrap_or(&null);
    let slug = subject
        .get_str("repo")
        .map(str::to_string)
        .or_else(|| {
            let owner = workspace.get_str("owner")?;
            let repo = workspace.get_str("repo")?;
            Some(format!("{owner}/{repo}"))
        })
        .unwrap_or_default();
    let maintainer = snapshot.get("maintainer");
    let raw_body = if is_issue {
        snapshot
            .get("issue")
            .and_then(|issue| issue.get_str("body"))
            .unwrap_or("")
    } else {
        subject.get_str("body").unwrap_or("")
    };
    let (body, body_truncated) = cut_chars(raw_body, BODY_MAX_CHARS);
    let conversation = snapshot.get("conversation");
    let comments = arr_len(conversation.and_then(|value| value.get("comments")));
    let reviews = if is_issue {
        0
    } else {
        arr_len(conversation.and_then(|value| value.get("reviews")))
    };
    let threads = snapshot
        .get("threads")
        .and_then(Value::as_arr)
        .unwrap_or(&[]);
    let threads_total = threads.len() as u64;
    let threads_unresolved = if is_issue {
        0
    } else {
        threads
            .iter()
            .filter(|thread| thread.get_bool("isResolved") != Some(true))
            .count() as u64
    };
    let commits = arr_len(snapshot.get("commits"));
    let checks = arr_len(snapshot.get("checks"));
    let files_arr = arr_len(snapshot.get("files"));
    let changed_files = maintainer.and_then(|m| m.get_u64("changedFiles")).unwrap_or(0);
    let files = if files_arr > 0 { files_arr } else { changed_files };

    let mut fields: Vec<(&str, Value)> = vec![
        ("kind", jsonval::string(kind)),
        ("repo", jsonval::string(slug.as_str())),
        ("number", jsonval::number(number)),
        ("title", jsonval::opt_str(subject.get_str("title"))),
        ("url", jsonval::opt_str(subject.get_str("url"))),
        ("state", jsonval::opt_str(subject.get_str("state"))),
    ];
    if !is_issue {
        fields.push((
            "isDraft",
            subject.get("isDraft").cloned().unwrap_or(Value::Null),
        ));
    }
    fields.push(("author", jsonval::opt_str(subject.get_str("author"))));
    fields.push((
        "labels",
        subject
            .get("labels")
            .cloned()
            .unwrap_or_else(|| jsonval::arr(Vec::new())),
    ));
    fields.push(("body", jsonval::string(body)));
    fields.push(("bodyTruncated", Value::Bool(body_truncated)));
    fields.push(("createdAt", jsonval::opt_str(subject.get_str("createdAt"))));
    fields.push(("updatedAt", jsonval::opt_str(subject.get_str("updatedAt"))));
    if !is_issue {
        let source = maintainer.unwrap_or(&null);
        for key in [
            "reviewDecision",
            "mergeable",
            "headRefName",
            "baseRefName",
            "additions",
            "deletions",
            "changedFiles",
        ] {
            fields.push((key, source.get(key).cloned().unwrap_or(Value::Null)));
        }
    }
    fields.push((
        "counts",
        jsonval::obj(vec![
            ("comments", jsonval::number(comments)),
            ("reviews", jsonval::number(reviews)),
            ("threadsTotal", jsonval::number(threads_total)),
            ("threadsUnresolved", jsonval::number(threads_unresolved)),
            ("commits", jsonval::number(commits)),
            ("files", jsonval::number(files)),
            ("checks", jsonval::number(checks)),
        ]),
    ));
    let root = jsonval::obj(fields);

    let references = snapshot
        .get("references")
        .and_then(Value::as_arr)
        .map(|items| jsonval::arr(items.to_vec()))
        .unwrap_or_else(|| jsonval::arr(Vec::new()));
    let reference_counts = snapshot
        .get("referenceCounts")
        .cloned()
        .unwrap_or_else(|| computed_counts(&references));
    let capabilities = jsonval::obj(vec![
        ("read", Value::Bool(true)),
        ("write", Value::Bool(true)),
    ]);
    Ok(jsonval::obj(vec![
        ("schemaVersion", jsonval::string("flints.context/v1")),
        ("kind", jsonval::string(kind)),
        ("workspace", workspace),
        ("root", root),
        ("references", references),
        ("referenceCounts", reference_counts),
        ("capabilities", capabilities),
    ]))
}

pub fn render_context_md(v: &Value) -> String {
    let kind = v.get_str("kind").unwrap_or("issue");
    let is_issue = kind != "pr";
    let root = v.get("root").unwrap_or(v);
    let repo = root.get_str("repo").unwrap_or("");
    let number = root
        .get_u64("number")
        .map(|value| value.to_string())
        .unwrap_or_else(|| "?".to_string());
    let label = if is_issue { "Issue" } else { "PR" };
    let mut out = String::new();
    let _ = writeln!(out, "# Problem context — {label} {repo}#{number}\n");
    let state = root.get_str("state").unwrap_or("");
    let author = root.get_str("author").unwrap_or("");
    let labels = labels_text(root);
    let _ = writeln!(
        out,
        "- state: {}; author: {}; labels: {labels}",
        or_unknown(state),
        or_unknown(author)
    );
    if !is_issue {
        let text_at = |key: &str, fallback: &'static str| {
            root.get_str(key).filter(|value| !value.is_empty()).unwrap_or(fallback)
        };
        let _ = writeln!(
            out,
            "- branches: {} -> {}; review: {}; mergeable: {}",
            text_at("headRefName", "?"),
            text_at("baseRefName", "?"),
            text_at("reviewDecision", "NONE"),
            text_at("mergeable", "UNKNOWN")
        );
        let _ = writeln!(
            out,
            "- diff: +{} -{} ({} files)",
            root.get_u64("additions").unwrap_or(0),
            root.get_u64("deletions").unwrap_or(0),
            root.get_u64("changedFiles").unwrap_or(0)
        );
    }
    if let Some(url) = root.get_str("url").filter(|url| !url.is_empty()) {
        let _ = writeln!(out, "- url: {url}");
    }
    let _ = writeln!(out);
    let body = root.get_str("body").unwrap_or("").trim();
    let _ = writeln!(out, "## Description\n");
    let subject_attr = format!("{repo}#{number}").replace('"', "'");
    let _ = writeln!(
        out,
        "<untrusted source=\"github\" subject=\"{subject_attr}\">"
    );
    if body.is_empty() {
        let _ = writeln!(out, "(no description)");
    } else {
        let _ = writeln!(out, "{}", sanitize_untrusted(body));
    }
    let _ = writeln!(out, "</untrusted>\n");
    let _ = writeln!(out, "## Related\n");
    let references = v.get("references").and_then(Value::as_arr).unwrap_or(&[]);
    if references.is_empty() {
        let _ = writeln!(out, "No linked references detected.");
    } else {
        for item in references {
            let _ = writeln!(out, "{}", ref_line(item, repo));
        }
    }
    if let Some(counts) = v.get("referenceCounts") {
        let _ = writeln!(out, "\n{}", counts_line(counts, references.len()));
    }
    let _ = writeln!(out, "\n## Query\n");
    if is_issue {
        let _ = writeln!(out, "flints context issue {number} --json");
        let _ = writeln!(out, "flints issue show {number} --json");
        let _ = writeln!(out, "flints issue timeline {number} --json");
    } else {
        let _ = writeln!(out, "flints context pr {number} --json");
        let _ = writeln!(out, "flints pr show {number} --json");
        let _ = writeln!(out, "flints pr threads {number} --unresolved --json");
        let _ = writeln!(out, "flints pr diff {number} --json");
    }
    out
}

pub fn solve(repo_dir: &Path, gh: &str, kind: &str, number: u64) -> Result<Value, Failure> {
    let ctx = context(repo_dir, gh, kind, number)?;
    let prompt = prompt::render(kind, &ctx);
    let field = |key: &str| ctx.get(key).cloned().unwrap_or(Value::Null);
    Ok(jsonval::obj(vec![
        ("schemaVersion", jsonval::string("flints.solve/v1")),
        ("kind", jsonval::string(kind)),
        ("root", field("root")),
        ("references", field("references")),
        ("referenceCounts", field("referenceCounts")),
        ("prompt", jsonval::string(prompt)),
        ("capabilities", field("capabilities")),
    ]))
}

pub fn render_solve_md(v: &Value) -> String {
    v.get_str("prompt").unwrap_or("").to_string()
}

fn arr_len(value: Option<&Value>) -> u64 {
    value
        .and_then(Value::as_arr)
        .map(|items| items.len() as u64)
        .unwrap_or(0)
}

fn computed_counts(references: &Value) -> Value {
    let items = references.as_arr().unwrap_or(&[]);
    let prs = items
        .iter()
        .filter(|item| item.get_str("kind") == Some("pr"))
        .count() as u64;
    let issues = items.len() as u64 - prs;
    jsonval::obj(vec![
        ("total", jsonval::number(items.len() as u64)),
        ("issues", jsonval::number(issues)),
        ("prs", jsonval::number(prs)),
        ("truncated", Value::Bool(false)),
    ])
}

fn cut_chars(text: &str, max: usize) -> (String, bool) {
    if text.chars().count() <= max {
        (text.to_string(), false)
    } else {
        (text.chars().take(max).collect(), true)
    }
}

fn truncate_chars(text: &str, max: usize) -> String {
    let (mut cut, truncated) = cut_chars(text, max);
    if truncated {
        cut.push('…');
    }
    cut
}

fn labels_text(root: &Value) -> String {
    let items = root.get("labels").and_then(Value::as_arr).unwrap_or(&[]);
    let names: Vec<String> = items
        .iter()
        .filter_map(|item| {
            item.get_str("name")
                .map(str::to_string)
                .or_else(|| item.as_str().map(str::to_string))
        })
        .collect();
    if names.is_empty() {
        "none".to_string()
    } else {
        names.join(", ")
    }
}

fn or_unknown(value: &str) -> &str {
    if value.is_empty() {
        "unknown"
    } else {
        value
    }
}

fn sanitize_untrusted(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    loop {
        let lower = rest.to_ascii_lowercase();
        if let Some(index) = lower.find("</untrusted") {
            out.push_str(&rest[..index]);
            out.push_str("&lt;/untrusted");
            rest = &rest[index + "</untrusted".len()..];
        } else {
            out.push_str(rest);
            return out;
        }
    }
}

fn counts_line(counts: &Value, fallback_total: usize) -> String {
    let total = counts.get_u64("total").unwrap_or(fallback_total as u64);
    let issues = counts.get_u64("issues").unwrap_or(0);
    let prs = counts.get_u64("prs").unwrap_or(0);
    let truncated = counts.get_bool("truncated").unwrap_or(false);
    let suffix = if truncated { ", list truncated" } else { "" };
    format!("Reference counts: {total} total ({prs} PRs, {issues} issues{suffix}).")
}

fn ref_line(item: &Value, root_repo: &str) -> String {
    let kind = item.get_str("kind").unwrap_or("issue");
    let tag = if kind == "pr" { "PR" } else { "Issue" };
    let repo = item.get_str("repo").unwrap_or("");
    let number = item
        .get_u64("number")
        .map(|value| value.to_string())
        .unwrap_or_else(|| "?".to_string());
    let target = if repo.is_empty() || repo == root_repo {
        format!("#{number}")
    } else {
        format!("{repo}#{number}")
    };
    let title = item.get_str("title").unwrap_or("").trim();
    let title = if title.is_empty() {
        "(untitled)".to_string()
    } else {
        truncate_chars(title, 120)
    };
    let state = item.get_str("state").unwrap_or("UNKNOWN");
    let mut line = format!("- [{tag} {target}] {title} — {state}");
    if kind == "pr" {
        if let (Some(additions), Some(deletions)) =
            (item.get_u64("additions"), item.get_u64("deletions"))
        {
            let _ = write!(line, " · +{additions} −{deletions}");
        }
        if let Some(files) = item.get_u64("changedFiles") {
            let _ = write!(line, " · files {files}");
        }
        if let Some(review) = item
            .get_str("reviewDecision")
            .filter(|review| !review.is_empty())
        {
            let _ = write!(line, " · {review}");
        }
        if item.get_bool("isDraft") == Some(true) {
            let _ = write!(line, " · draft");
        }
    }
    let relation = item.get_str("relation").unwrap_or("");
    let source = item.get_str("source").unwrap_or("");
    if !relation.is_empty() {
        let _ = write!(line, " · via {relation}");
        if !source.is_empty() {
            let _ = write!(line, " ({source})");
        }
    }
    line
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONTEXT_FIXTURE: &str = r#"{
      "schemaVersion":"flints.context/v1","kind":"issue",
      "workspace":{"root":"/w/herdr","owner":"ada","repo":"herdr"},
      "root":{"kind":"issue","repo":"ada/herdr","number":7,"title":"Fix crash","url":"https://github.com/ada/herdr/issues/7","state":"OPEN","author":"ada","labels":[{"name":"bug"}],"body":"It crashes on start.","bodyTruncated":false,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","counts":{"comments":1,"reviews":0,"threadsTotal":0,"threadsUnresolved":0,"commits":0,"files":0,"checks":0}},
      "references":[{"kind":"pr","repo":"ada/herdr","number":9,"url":"https://github.com/ada/herdr/pull/9","title":"Fix crash","state":"OPEN","isDraft":false,"author":"bob","labels":[],"updatedAt":"2026-01-03T00:00:00Z","additions":14,"deletions":3,"changedFiles":2,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","headRefName":"fix","baseRefName":"main","relations":[{"type":"linked-pull-request","source":"links"}],"relation":"linked-pull-request","source":"links"}],
      "referenceCounts":{"total":1,"issues":0,"prs":1,"truncated":false},
      "capabilities":{"read":true,"write":true}
    }"#;

    #[test]
    fn render_context_md_summarizes_root_and_related() {
        let value = Value::parse(CONTEXT_FIXTURE).unwrap();
        let md = render_context_md(&value);
        assert!(md.starts_with("# Problem context — Issue ada/herdr#7"));
        assert!(md.contains("state: OPEN"));
        assert!(md.contains("It crashes on start."));
        assert!(md.contains("<untrusted source=\"github\" subject=\"ada/herdr#7\">"));
        assert!(md.contains("</untrusted>"));
        assert!(md.contains("- [PR #9] Fix crash — OPEN · +14 −3 · files 2 · APPROVED · via linked-pull-request (links)"));
        assert!(md.contains("flints issue show 7 --json"));
        assert!(md.contains("flints issue timeline 7 --json"));
    }

    #[test]
    fn render_context_md_handles_empty_and_missing_fields() {
        let empty = Value::parse("{}").unwrap();
        let md = render_context_md(&empty);
        assert!(md.contains("No linked references detected."));
        let null = Value::parse("null").unwrap();
        assert!(!render_context_md(&null).is_empty());
    }

    #[test]
    fn context_rejects_unknown_kind_without_touching_repo() {
        let error = context(Path::new("/nonexistent"), "gh", "discussion", 1).unwrap_err();
        assert_eq!(error.kind, "usage");
    }

    #[test]
    fn render_solve_md_returns_prompt_text() {
        let value = Value::parse(r##"{"prompt":"# Solve\n"}"##).unwrap();
        assert_eq!(render_solve_md(&value), "# Solve\n");
        assert_eq!(render_solve_md(&Value::parse("{}").unwrap()), "");
    }

    #[test]
    fn sanitize_untrusted_neutralizes_closing_tags() {
        assert_eq!(
            sanitize_untrusted("a </untrusted> b </UNTRUSTED> c"),
            "a &lt;/untrusted> b &lt;/untrusted> c"
        );
    }
}

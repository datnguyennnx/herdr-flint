use crate::gh;
use crate::jsonval::{self, opt_str, string, Value};
use crate::repo::{self, Failure};
use std::path::Path;

const PREVIEW_CHARS: usize = 400;
const MAX_BODY_CHARS: usize = 200_000;
const REPLY_QUERY: &str = "mutation($threadId:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$threadId,body:$body}){comment{id url}}}";

pub fn issue_comment(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    let body = read_body(body_file)?;
    let slug = repo::resolve(repo_dir)?.slug();
    issue_comment_for(&slug, gh, number, body_file, &body, apply)
}

fn issue_comment_for(
    slug: &str,
    gh: &str,
    number: u64,
    body_file: &Path,
    body: &str,
    apply: bool,
) -> Result<Value, Failure> {
    let url = if apply {
        let args = vec![
            "issue".to_string(),
            "comment".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--body-file".to_string(),
            path_text(body_file),
        ];
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        Some(trimmed_url(&output))
    } else {
        None
    };
    let mut extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
    ];
    if let Some(url) = url {
        extra.push(("url", url));
    }
    Ok(base_result("issue.comment", apply, body_file, body, extra))
}

pub fn issue_close(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    reason: &str,
    comment_file: Option<&Path>,
    apply: bool,
) -> Result<Value, Failure> {
    validate_reason(reason)?;
    let comment = match comment_file {
        Some(path) => Some(read_body(path)?),
        None => None,
    };
    let slug = repo::resolve(repo_dir)?.slug();
    issue_close_for(
        &slug,
        gh,
        number,
        reason,
        comment_file,
        comment.as_deref(),
        apply,
    )
}

fn issue_close_for(
    slug: &str,
    gh: &str,
    number: u64,
    reason: &str,
    comment_file: Option<&Path>,
    comment: Option<&str>,
    apply: bool,
) -> Result<Value, Failure> {
    let url = if apply {
        let mut args = vec![
            "issue".to_string(),
            "close".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--reason".to_string(),
            reason.to_string(),
        ];
        if let Some(text) = comment {
            args.push("--comment".to_string());
            args.push(text.to_string());
        }
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        Some(trimmed_url(&output))
    } else {
        None
    };
    let comment_path = comment_file.map(path_text);
    let comment_preview = comment.map(preview_body);
    let mut extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
        ("reason", string(reason)),
        ("commentFile", opt_str(comment_path.as_deref())),
        ("commentPreview", opt_str(comment_preview.as_deref())),
    ];
    if let Some(url) = url {
        extra.push(("url", url));
    }
    let body_file = comment_file.unwrap_or(Path::new(""));
    Ok(base_result(
        "issue.close",
        apply,
        body_file,
        comment.unwrap_or(""),
        extra,
    ))
}

pub fn pr_comment(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    let body = read_body(body_file)?;
    let slug = repo::resolve(repo_dir)?.slug();
    pr_comment_for(&slug, gh, number, body_file, &body, apply)
}

fn pr_comment_for(
    slug: &str,
    gh: &str,
    number: u64,
    body_file: &Path,
    body: &str,
    apply: bool,
) -> Result<Value, Failure> {
    let url = if apply {
        let args = vec![
            "pr".to_string(),
            "comment".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--body-file".to_string(),
            path_text(body_file),
        ];
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        Some(trimmed_url(&output))
    } else {
        None
    };
    let mut extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
    ];
    if let Some(url) = url {
        extra.push(("url", url));
    }
    Ok(base_result("pr.comment", apply, body_file, body, extra))
}

pub fn pr_review(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    event: &str,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    review_flag(event)?;
    let body = read_body(body_file)?;
    let slug = repo::resolve(repo_dir)?.slug();
    pr_review_for(&slug, gh, number, event, body_file, &body, apply)
}

fn pr_review_for(
    slug: &str,
    gh: &str,
    number: u64,
    event: &str,
    body_file: &Path,
    body: &str,
    apply: bool,
) -> Result<Value, Failure> {
    let url = if apply {
        let flag = review_flag(event)?;
        let args = vec![
            "pr".to_string(),
            "review".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            flag.to_string(),
            "--body-file".to_string(),
            path_text(body_file),
        ];
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        Some(trimmed_url(&output))
    } else {
        None
    };
    let mut extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
        ("event", string(event)),
    ];
    if let Some(url) = url {
        extra.push(("url", url));
    }
    Ok(base_result("pr.review", apply, body_file, body, extra))
}

pub fn pr_reply(
    gh: &str,
    thread_id: &str,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    let thread = thread_id.trim();
    if thread.is_empty() {
        return Err(Failure::new(
            "invalid_thread",
            "thread id must not be empty",
        ));
    }
    let body = read_body(body_file)?;
    let url = if apply {
        let args = vec![
            "api".to_string(),
            "graphql".to_string(),
            "-f".to_string(),
            format!("query={REPLY_QUERY}"),
            "-f".to_string(),
            format!("threadId={thread}"),
            "-f".to_string(),
            format!("body={body}"),
            "--jq".to_string(),
            ".data.addPullRequestReviewThreadReply.comment.url".to_string(),
        ];
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        let trimmed = output.trim();
        if trimmed.is_empty() {
            return Err(Failure::new("gh_failed", "empty response"));
        }
        Some(string(trimmed))
    } else {
        None
    };
    let mut extra = vec![("threadId", string(thread))];
    if let Some(url) = url {
        extra.push(("url", url));
    }
    Ok(base_result("pr.reply", apply, body_file, &body, extra))
}

fn validate_reason(reason: &str) -> Result<(), Failure> {
    match reason {
        "completed" | "not_planned" => Ok(()),
        _ => Err(Failure::new(
            "invalid_reason",
            "reason must be completed or not_planned",
        )),
    }
}

fn review_flag(event: &str) -> Result<&'static str, Failure> {
    match event {
        "approve" => Ok("--approve"),
        "request-changes" => Ok("--request-changes"),
        "comment" => Ok("--comment"),
        _ => Err(Failure::new(
            "invalid_event",
            "event must be approve, request-changes or comment",
        )),
    }
}

fn read_body(path: &Path) -> Result<String, Failure> {
    let body = std::fs::read_to_string(path).map_err(|error| {
        Failure::new(
            "io",
            format!("Cannot read body file {}: {}", path.display(), error),
        )
    })?;
    if body.trim().is_empty() {
        return Err(Failure::new("empty_body", "Body file is empty"));
    }
    if body.chars().count() > MAX_BODY_CHARS {
        return Err(Failure::new(
            "body_too_large",
            format!("Body file exceeds {MAX_BODY_CHARS} characters"),
        ));
    }
    Ok(body)
}

fn preview_body(body: &str) -> String {
    let mut chars = body.chars();
    let head: String = chars.by_ref().take(PREVIEW_CHARS).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

fn base_result(
    action: &str,
    applied: bool,
    body_file: &Path,
    body: &str,
    extra: Vec<(&str, Value)>,
) -> Value {
    let mut fields = vec![
        ("ok".to_string(), Value::Bool(true)),
        ("action".to_string(), string(action)),
        ("applied".to_string(), Value::Bool(applied)),
        ("dryRun".to_string(), Value::Bool(!applied)),
        ("bodyFile".to_string(), string(path_text(body_file))),
        (
            "bodyBytes".to_string(),
            jsonval::number(body.len() as u64),
        ),
        ("bodyPreview".to_string(), string(preview_body(body))),
    ];
    fields.extend(extra.into_iter().map(|(key, value)| (key.to_string(), value)));
    Value::Obj(fields)
}

fn path_text(path: &Path) -> String {
    path.display().to_string()
}

fn trimmed_url(output: &str) -> Value {
    let trimmed = output.trim();
    if trimmed.is_empty() {
        Value::Null
    } else {
        string(trimmed)
    }
}

pub fn render_md(v: &Value) -> String {
    let action = v.get_str("action").unwrap_or("action");
    let applied = v.get_bool("applied").unwrap_or(false);
    let status = if applied { "Applied" } else { "Dry run" };
    let mut lines = vec![format!("## {action} — {status}")];

    if let Some(thread) = v.get_str("threadId").filter(|text| !text.is_empty()) {
        lines.push(format!("- thread: {thread}"));
    } else if let Some(repo) = v.get_str("repo").filter(|text| !text.is_empty()) {
        match v.get_u64("number") {
            Some(number) => lines.push(format!("- repo: {repo}#{number}")),
            None => lines.push(format!("- repo: {repo}")),
        }
    }
    if let Some(reason) = v.get_str("reason").filter(|text| !text.is_empty()) {
        lines.push(format!("- reason: {reason}"));
    }
    if let Some(event) = v.get_str("event").filter(|text| !text.is_empty()) {
        lines.push(format!("- event: {event}"));
    }
    let body_file = v.get_str("bodyFile").unwrap_or("");
    if !body_file.is_empty() {
        let bytes = v.get_u64("bodyBytes").unwrap_or(0);
        lines.push(format!("- body file: {body_file} ({bytes} bytes)"));
    }
    if let Some(path) = v
        .get_str("commentFile")
        .filter(|text| !text.is_empty() && *text != body_file)
    {
        lines.push(format!("- comment file: {path}"));
    }
    let comment_preview = v.get_str("commentPreview").filter(|text| !text.is_empty());
    if let Some(preview) = comment_preview {
        push_preview(&mut lines, "comment preview", preview);
    }
    if let Some(preview) = v.get_str("bodyPreview").filter(|text| !text.is_empty()) {
        if Some(preview) != comment_preview {
            push_preview(&mut lines, "body preview", preview);
        }
    }
    if let Some(url) = v.get_str("url").filter(|text| !text.is_empty()) {
        lines.push(format!("- url: {url}"));
    }
    if !applied {
        lines.push(String::new());
        lines.push("Dry run only — re-run with --apply to send to GitHub.".to_string());
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn push_preview(lines: &mut Vec<String>, label: &str, preview: &str) {
    lines.push(format!("- {label}:"));
    lines.push("```".to_string());
    lines.push(preview.to_string());
    lines.push("```".to_string());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;
    use std::fs;
    use std::path::{Path, PathBuf};

    struct TempFile(PathBuf);

    impl TempFile {
        fn new(name: &str, content: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "herdr-flints-actions-test-{}-{name}.md",
                std::process::id()
            ));
            fs::write(&path, content).unwrap();
            Self(path)
        }
    }

    impl Drop for TempFile {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    fn missing_path(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "herdr-flints-actions-test-{}-missing-{name}.md",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        path
    }

    fn recorded_args(gh: &FakeGh) -> Vec<String> {
        fs::read_to_string(format!("{}.args", gh.path.display()))
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect()
    }

    fn recording_script(output: &str) -> String {
        format!(
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '%s' '{output}'\n"
        )
    }

    fn keys_of(value: &Value) -> Vec<&str> {
        value
            .as_obj()
            .unwrap()
            .iter()
            .map(|(key, _)| key.as_str())
            .collect()
    }

    #[test]
    fn dry_run_issue_comment_previews_without_calling_gh() {
        let file = TempFile::new("dry-issue-comment", "Hello dry run\n");
        let body = "Hello dry run\n";
        let value = issue_comment_for(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            7,
            &file.0,
            body,
            false,
        )
        .unwrap();
        assert_eq!(
            keys_of(&value),
            [
                "ok",
                "action",
                "applied",
                "dryRun",
                "bodyFile",
                "bodyBytes",
                "bodyPreview",
                "repo",
                "number"
            ]
        );
        assert_eq!(value.get_bool("ok"), Some(true));
        assert_eq!(value.get_str("action"), Some("issue.comment"));
        assert_eq!(value.get_bool("applied"), Some(false));
        assert_eq!(value.get_bool("dryRun"), Some(true));
        assert_eq!(
            value.get_str("bodyFile"),
            Some(file.0.display().to_string().as_str())
        );
        assert_eq!(value.get_u64("bodyBytes"), Some(body.len() as u64));
        assert_eq!(value.get_str("bodyPreview"), Some(body));
        assert_eq!(value.get_str("repo"), Some("ada/herdr"));
        assert_eq!(value.get_u64("number"), Some(7));
        assert!(value.get("url").is_none());
    }

    #[test]
    fn dry_run_pr_comment_review_and_reply_skip_gh() {
        let file = TempFile::new("dry-pr", "Looks good\n");
        let comment = pr_comment_for(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            12,
            &file.0,
            "Looks good\n",
            false,
        )
        .unwrap();
        assert_eq!(comment.get_str("action"), Some("pr.comment"));
        assert_eq!(comment.get_u64("number"), Some(12));
        assert_eq!(comment.get_bool("dryRun"), Some(true));
        assert!(comment.get("url").is_none());

        let review = pr_review_for(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            12,
            "request-changes",
            &file.0,
            "Please fix\n",
            false,
        )
        .unwrap();
        assert_eq!(review.get_str("action"), Some("pr.review"));
        assert_eq!(review.get_str("event"), Some("request-changes"));
        assert_eq!(review.get_str("bodyPreview"), Some("Please fix\n"));
        assert!(review.get("url").is_none());

        let reply = pr_reply(
            "/nonexistent/herdr-flints/gh",
            "PRRT_1",
            &file.0,
            false,
        )
        .unwrap();
        assert_eq!(keys_of(&reply), ["ok", "action", "applied", "dryRun", "bodyFile", "bodyBytes", "bodyPreview", "threadId"]);
        assert_eq!(reply.get_str("action"), Some("pr.reply"));
        assert_eq!(reply.get_str("threadId"), Some("PRRT_1"));
        assert!(reply.get("url").is_none());
    }

    #[test]
    fn apply_issue_comment_records_args_and_returns_url() {
        let file = TempFile::new("apply-issue-comment", "Applied body\n");
        let url = "https://github.com/ada/herdr/issues/7#issuecomment-1";
        let gh = FakeGh::new("actions-issue-comment", &recording_script(&format!("{url}\n")));
        let value = issue_comment_for(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            7,
            &file.0,
            "Applied body\n",
            true,
        )
        .unwrap();
        assert_eq!(value.get_bool("applied"), Some(true));
        assert_eq!(value.get_bool("dryRun"), Some(false));
        assert_eq!(value.get_str("url"), Some(url));
        assert_eq!(
            recorded_args(&gh),
            [
                "issue",
                "comment",
                "7",
                "--repo",
                "ada/herdr",
                "--body-file",
                file.0.to_str().unwrap(),
            ]
            .map(String::from)
        );
    }

    #[test]
    fn apply_pr_comment_review_and_close_pass_expected_flags() {
        let file = TempFile::new("apply-pr-comment", "PR comment\n");
        let gh = FakeGh::new(
            "actions-pr-comment",
            &recording_script("https://github.com/ada/herdr/pull/12#issuecomment-2\n"),
        );
        let value = pr_comment_for(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            12,
            &file.0,
            "PR comment\n",
            true,
        )
        .unwrap();
        assert_eq!(value.get_str("url"), Some("https://github.com/ada/herdr/pull/12#issuecomment-2"));
        assert_eq!(
            recorded_args(&gh),
            [
                "pr",
                "comment",
                "12",
                "--repo",
                "ada/herdr",
                "--body-file",
                file.0.to_str().unwrap(),
            ]
            .map(String::from)
        );

        let review = FakeGh::new(
            "actions-pr-review",
            &recording_script("https://github.com/ada/herdr/pull/12#pullrequestreview-3\n"),
        );
        for (event, flag) in [
            ("approve", "--approve"),
            ("request-changes", "--request-changes"),
            ("comment", "--comment"),
        ] {
            let value = pr_review_for(
                "ada/herdr",
                review.path.to_str().unwrap(),
                12,
                event,
                &file.0,
                "Review body\n",
                true,
            )
            .unwrap();
            assert_eq!(value.get_bool("applied"), Some(true));
            assert_eq!(value.get_str("event"), Some(event));
            assert_eq!(
                recorded_args(&review),
                [
                    "pr",
                    "review",
                    "12",
                    "--repo",
                    "ada/herdr",
                    flag,
                    "--body-file",
                    file.0.to_str().unwrap(),
                ]
                .map(String::from)
            );
        }

        let comment = TempFile::new("close-comment", "Closing note");
        let close = FakeGh::new("actions-issue-close", "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\n");
        let value = issue_close_for(
            "ada/herdr",
            close.path.to_str().unwrap(),
            9,
            "not_planned",
            Some(&comment.0),
            Some("Closing note"),
            true,
        )
        .unwrap();
        assert_eq!(value.get_bool("applied"), Some(true));
        assert_eq!(value.get("url"), Some(&Value::Null));
        assert_eq!(value.get_str("reason"), Some("not_planned"));
        assert_eq!(value.get_str("commentPreview"), Some("Closing note"));
        assert_eq!(
            recorded_args(&close),
            [
                "issue",
                "close",
                "9",
                "--repo",
                "ada/herdr",
                "--reason",
                "not_planned",
                "--comment",
                "Closing note",
            ]
            .map(String::from)
        );
    }

    #[test]
    fn dry_run_issue_close_has_null_comment_fields() {
        let value = issue_close_for(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            9,
            "completed",
            None,
            None,
            false,
        )
        .unwrap();
        assert_eq!(value.get_bool("dryRun"), Some(true));
        assert_eq!(value.get_str("bodyFile"), Some(""));
        assert_eq!(value.get_u64("bodyBytes"), Some(0));
        assert_eq!(value.get("commentFile"), Some(&Value::Null));
        assert_eq!(value.get("commentPreview"), Some(&Value::Null));
        assert!(value.get("url").is_none());
    }

    #[test]
    fn validations_reject_bad_reason_event_and_thread() {
        let repo_dir = Path::new("/nonexistent/repo");
        let bad_reason = issue_close(
            repo_dir,
            "/nonexistent/gh",
            1,
            "done",
            None,
            false,
        )
        .unwrap_err();
        assert_eq!(bad_reason.kind, "invalid_reason");
        assert_eq!(bad_reason.message, "reason must be completed or not_planned");

        let bad_event = pr_review(
            repo_dir,
            "/nonexistent/gh",
            1,
            "merge",
            Path::new("/nonexistent/body.md"),
            false,
        )
        .unwrap_err();
        assert_eq!(bad_event.kind, "invalid_event");

        let body = TempFile::new("valid-thread-body", "hi");
        let bad_thread = pr_reply("/nonexistent/gh", "   ", &body.0, false).unwrap_err();
        assert_eq!(bad_thread.kind, "invalid_thread");
    }

    #[test]
    fn body_errors_are_typed() {
        let missing = missing_path("body");
        let failure = read_body(&missing).unwrap_err();
        assert_eq!(failure.kind, "io");
        assert_eq!(
            failure.message,
            format!("Cannot read body file {}: {}", missing.display(), missing_error(&missing))
        );

        let empty = TempFile::new("empty-body", "  \n\t");
        let failure = read_body(&empty.0).unwrap_err();
        assert_eq!(failure.kind, "empty_body");
        assert_eq!(failure.message, "Body file is empty");

        let large = TempFile::new("large-body", &"a".repeat(MAX_BODY_CHARS + 1));
        let failure = read_body(&large.0).unwrap_err();
        assert_eq!(failure.kind, "body_too_large");

        let public_failure = issue_comment(
            Path::new("/nonexistent/repo"),
            "/nonexistent/gh",
            1,
            &missing,
            false,
        )
        .unwrap_err();
        assert_eq!(public_failure.kind, "io");
    }

    fn missing_error(path: &Path) -> String {
        fs::read_to_string(path).unwrap_err().to_string()
    }

    #[test]
    fn preview_body_is_char_safe() {
        assert_eq!(preview_body("short"), "short");
        let exact = "a".repeat(PREVIEW_CHARS);
        assert_eq!(preview_body(&exact), exact);
        let long = "é".repeat(PREVIEW_CHARS + 20);
        let preview = preview_body(&long);
        assert_eq!(preview.chars().count(), PREVIEW_CHARS + 1);
        assert!(preview.ends_with('…'));
    }

    #[test]
    fn apply_pr_reply_sends_graphql_mutation_and_requires_output() {
        let file = TempFile::new("reply-body", "Thanks for the note");
        let url = "https://github.com/ada/herdr/pull/7#discussion_r1";
        let gh = FakeGh::new("actions-pr-reply", &recording_script(&format!("{url}\n")));
        let value = pr_reply(gh.path.to_str().unwrap(), " PRRT_1 ", &file.0, true).unwrap();
        assert_eq!(value.get_bool("applied"), Some(true));
        assert_eq!(value.get_str("threadId"), Some("PRRT_1"));
        assert_eq!(value.get_str("url"), Some(url));
        assert_eq!(
            recorded_args(&gh),
            [
                "api",
                "graphql",
                "-f",
                &format!("query={REPLY_QUERY}"),
                "-f",
                "threadId=PRRT_1",
                "-f",
                "body=Thanks for the note",
                "--jq",
                ".data.addPullRequestReviewThreadReply.comment.url",
            ]
            .map(String::from)
        );

        let empty = FakeGh::new("actions-pr-reply-empty", "#!/bin/sh\nexit 0\n");
        let failure = pr_reply(empty.path.to_str().unwrap(), "PRRT_1", &file.0, true).unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "empty response");
    }

    #[test]
    fn render_md_surfaces_target_preview_url_and_dry_run_note() {
        let file = TempFile::new("render-md", "Body text\n");
        let dry = issue_comment_for(
            "ada/herdr",
            "/nonexistent/gh",
            7,
            &file.0,
            "Body text\n",
            false,
        )
        .unwrap();
        let md = render_md(&dry);
        assert!(md.starts_with("## issue.comment — Dry run\n"));
        assert!(md.contains("- repo: ada/herdr#7"));
        assert!(md.contains(&format!(
            "- body file: {} (10 bytes)",
            file.0.display()
        )));
        assert!(md.contains("- body preview:\n```\nBody text\n"));
        assert!(md.contains("Dry run only — re-run with --apply to send to GitHub."));
        assert!(!md.contains("- url:"));

        let gh = FakeGh::new(
            "actions-render-md",
            &recording_script("https://github.com/ada/herdr/issues/7#issuecomment-1\n"),
        );
        let applied = issue_comment_for(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            7,
            &file.0,
            "Body text\n",
            true,
        )
        .unwrap();
        let md = render_md(&applied);
        assert!(md.starts_with("## issue.comment — Applied\n"));
        assert!(md.contains("- url: https://github.com/ada/herdr/issues/7#issuecomment-1"));
        assert!(!md.contains("Dry run only"));

        let close = issue_close_for(
            "ada/herdr",
            "/nonexistent/gh",
            9,
            "completed",
            Some(&file.0),
            Some("Body text\n"),
            false,
        )
        .unwrap();
        let md = render_md(&close);
        assert!(md.contains("## issue.close — Dry run"));
        assert!(md.contains("- reason: completed"));
        assert!(md.contains("- comment preview:"));
        assert_eq!(md.matches("Body text").count(), 1);

        let reply = pr_reply("/nonexistent/gh", "PRRT_9", &file.0, false).unwrap();
        let md = render_md(&reply);
        assert!(md.contains("## pr.reply — Dry run"));
        assert!(md.contains("- thread: PRRT_9"));

        let empty = render_md(&Value::parse("{}").unwrap());
        assert!(empty.starts_with("## action — Dry run"));
        assert!(empty.contains("Dry run only"));
    }
}

use crate::gh;
use crate::jsonval::{self, arr, opt_str, string, Value};
use crate::repo::{self, Failure};
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

const PREVIEW_CHARS: usize = 400;
const MAX_BODY_BYTES: usize = 200_000;
const REPLY_QUERY: &str = "mutation($threadId:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$threadId,body:$body}){comment{id url}}}";
const THREAD_REPO_QUERY: &str = "query($threadId:ID!){node(id:$threadId){... on PullRequestReviewThread{pullRequest{repository{nameWithOwner}}}}}";
pub const CLOSE_REASON_EXPECTED: &str = "completed or not_planned";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseReason {
    Completed,
    NotPlanned,
}

const CLOSE_REASONS: [CloseReason; 2] = [CloseReason::Completed, CloseReason::NotPlanned];

impl CloseReason {
    fn spec(self) -> (&'static str, &'static str) {
        match self {
            Self::Completed => ("completed", "completed"),
            Self::NotPlanned => ("not_planned", "not planned"),
        }
    }

    pub fn parse(raw: &str) -> Result<Self, Failure> {
        CLOSE_REASONS
            .into_iter()
            .find(|reason| reason.spec().0 == raw)
            .ok_or_else(|| {
                Failure::new(
                    "invalid_reason",
                    format!("reason must be {CLOSE_REASON_EXPECTED}"),
                )
            })
    }

    pub fn as_str(self) -> &'static str {
        self.spec().0
    }

    pub fn gh_value(self) -> &'static str {
        self.spec().1
    }
}

#[derive(Default)]
struct Notes {
    messages: Vec<String>,
    warnings: Vec<String>,
}

impl Notes {
    fn merge(&mut self, other: Notes) {
        self.messages.extend(other.messages);
        self.warnings.extend(other.warnings);
    }

    fn message(&self) -> Option<String> {
        if self.messages.is_empty() {
            None
        } else {
            Some(self.messages.join("\n"))
        }
    }
}

#[derive(Default)]
struct Effect {
    url: Option<String>,
    url_source: Option<&'static str>,
    message: Option<String>,
    warnings: Vec<String>,
}

impl Effect {
    fn from_output(output: &str, derived_url: Option<&str>) -> Self {
        let trimmed = output.trim();
        if trimmed.is_empty() {
            return match derived_url {
                Some(url) => Effect {
                    url: Some(url.to_string()),
                    url_source: Some("derived"),
                    ..Effect::default()
                },
                None => Effect::default(),
            };
        }
        let mut notes = Notes::default();
        let mut url = None;
        let mut source = "derived";
        let mut non_url = Vec::new();
        for line in trimmed
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
        {
            if url.is_none() && is_github_url(line) {
                url = Some(line.to_string());
                source = "gh";
            } else {
                non_url.push(line);
            }
        }
        if !non_url.is_empty() {
            notes.messages.push(non_url.join("\n"));
        }
        if url.is_none() {
            match derived_url {
                Some(derived) => {
                    notes
                        .warnings
                        .push(format!("gh output was not a GitHub URL; derived {derived}"));
                    url = Some(derived.to_string());
                    source = "derived";
                }
                None => notes
                    .warnings
                    .push("gh output was not a GitHub URL".to_string()),
            }
        }
        Effect {
            url_source: url.as_ref().map(|_| source),
            url,
            message: notes.message(),
            warnings: notes.warnings,
        }
    }
}

fn is_github_url(text: &str) -> bool {
    if text.is_empty()
        || text.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '"' | '\'' | '<' | '>' | '\\')
        })
    {
        return false;
    }
    let Some(rest) = text.strip_prefix("https://") else {
        return false;
    };
    let Some((host, path)) = rest.split_once('/') else {
        return false;
    };
    host.eq_ignore_ascii_case("github.com")
        && !path.is_empty()
        && !path.starts_with('/')
        && path.contains('/')
        && !path.contains("//")
}

fn issue_url(slug: &str, number: u64) -> String {
    format!("https://github.com/{slug}/issues/{number}")
}

fn pr_url(slug: &str, number: u64) -> String {
    format!("https://github.com/{slug}/pull/{number}")
}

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
    let effect = if apply {
        let args = vec![
            "issue".to_string(),
            "comment".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--body-file".to_string(),
            "-".to_string(),
        ];
        let output = run_with_stdin(gh, &args, body)?;
        Effect::from_output(&output, Some(&issue_url(slug, number)))
    } else {
        Effect::default()
    };
    let extra = vec![("repo", string(slug)), ("number", jsonval::number(number))];
    Ok(base_result(
        "issue.comment",
        apply,
        body_file,
        body,
        extra,
        effect,
    ))
}

pub fn issue_close(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    reason: &str,
    comment_file: Option<&Path>,
    apply: bool,
) -> Result<Value, Failure> {
    let reason = CloseReason::parse(reason)?;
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
    reason: CloseReason,
    comment_file: Option<&Path>,
    comment: Option<&str>,
    apply: bool,
) -> Result<Value, Failure> {
    let mut comment_url = None;
    let effect = if apply {
        let args = vec![
            "issue".to_string(),
            "close".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--reason".to_string(),
            reason.gh_value().to_string(),
        ];
        let output = gh::run(Path::new(gh), &args).map_err(Failure::from)?;
        let close = Effect::from_output(&output, Some(&issue_url(slug, number)));
        let mut notes = Notes {
            messages: close.message.into_iter().collect(),
            warnings: close.warnings,
        };
        if let Some(text) = comment {
            let comment_args = vec![
                "issue".to_string(),
                "comment".to_string(),
                number.to_string(),
                "--repo".to_string(),
                slug.to_string(),
                "--body-file".to_string(),
                "-".to_string(),
            ];
            let output = run_with_stdin(gh, &comment_args, text)?;
            let comment_effect = Effect::from_output(&output, None);
            notes.merge(Notes {
                messages: comment_effect.message.into_iter().collect(),
                warnings: comment_effect.warnings,
            });
            comment_url = comment_effect.url;
        }
        Effect {
            url: close.url,
            url_source: close.url_source,
            message: notes.message(),
            warnings: notes.warnings,
        }
    } else {
        Effect::default()
    };
    let comment_path = comment_file.map(path_text);
    let comment_preview = comment.map(preview_body);
    let mut extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
        ("reason", string(reason.as_str())),
        ("ghReason", string(reason.gh_value())),
        ("commentFile", opt_str(comment_path.as_deref())),
        ("commentPreview", opt_str(comment_preview.as_deref())),
    ];
    if let Some(url) = comment_url {
        extra.push(("commentUrl", string(url)));
    }
    let body_file = comment_file.unwrap_or(Path::new(""));
    Ok(base_result(
        "issue.close",
        apply,
        body_file,
        comment.unwrap_or(""),
        extra,
        effect,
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
    let effect = if apply {
        let args = vec![
            "pr".to_string(),
            "comment".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            "--body-file".to_string(),
            "-".to_string(),
        ];
        let output = run_with_stdin(gh, &args, body)?;
        Effect::from_output(&output, Some(&pr_url(slug, number)))
    } else {
        Effect::default()
    };
    let extra = vec![("repo", string(slug)), ("number", jsonval::number(number))];
    Ok(base_result(
        "pr.comment",
        apply,
        body_file,
        body,
        extra,
        effect,
    ))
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
    let effect = if apply {
        let flag = review_flag(event)?;
        let args = vec![
            "pr".to_string(),
            "review".to_string(),
            number.to_string(),
            "--repo".to_string(),
            slug.to_string(),
            flag.to_string(),
            "--body-file".to_string(),
            "-".to_string(),
        ];
        let output = run_with_stdin(gh, &args, body)?;
        Effect::from_output(&output, Some(&pr_url(slug, number)))
    } else {
        Effect::default()
    };
    let extra = vec![
        ("repo", string(slug)),
        ("number", jsonval::number(number)),
        ("event", string(event)),
    ];
    Ok(base_result(
        "pr.review",
        apply,
        body_file,
        body,
        extra,
        effect,
    ))
}

pub fn pr_reply_in(
    repo_dir: &Path,
    gh: &str,
    thread_id: &str,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    let slug = repo::resolve(repo_dir)?.slug();
    reply_impl(&slug, gh, thread_id, body_file, apply)
}

fn reply_impl(
    slug: &str,
    gh: &str,
    thread_id: &str,
    body_file: &Path,
    apply: bool,
) -> Result<Value, Failure> {
    let thread = validate_thread_id(thread_id)?;
    let body = read_body(body_file)?;
    let effect = if apply {
        validate_thread_repo(slug, gh, thread)?;
        let response = graphql_request(
            gh,
            REPLY_QUERY,
            &[("threadId", string(thread)), ("body", string(&body))],
        )?;
        let url = reply_url(&response)?;
        Effect {
            url: Some(url),
            url_source: Some("gh"),
            message: None,
            warnings: Vec::new(),
        }
    } else {
        Effect::default()
    };
    let extra = vec![("repo", string(slug)), ("threadId", string(thread))];
    Ok(base_result(
        "pr.reply", apply, body_file, &body, extra, effect,
    ))
}

fn validate_thread_id(raw: &str) -> Result<&str, Failure> {
    let thread = raw.trim();
    if thread.is_empty() || thread.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(Failure::new(
            "invalid_thread",
            "thread id must be non-empty without whitespace",
        ));
    }
    Ok(thread)
}

fn validate_thread_repo(slug: &str, gh: &str, thread: &str) -> Result<(), Failure> {
    let response = graphql_request(gh, THREAD_REPO_QUERY, &[("threadId", string(thread))])?;
    let node = response
        .get("data")
        .and_then(|data| data.get("node"))
        .filter(|node| !node.is_null());
    let Some(node) = node else {
        return Err(Failure::new(
            "thread_not_found",
            format!("review thread `{thread}` was not found"),
        ));
    };
    let actual = node
        .get("pullRequest")
        .and_then(|pull| pull.get("repository"))
        .and_then(|repository| repository.get_str("nameWithOwner"));
    let Some(actual) = actual else {
        return Err(Failure::new(
            "thread_not_found",
            format!("could not verify repository for review thread `{thread}`"),
        ));
    };
    if !actual.eq_ignore_ascii_case(slug) {
        return Err(Failure::new(
            "thread_repo_mismatch",
            format!("review thread `{thread}` belongs to `{actual}`, not `{slug}`"),
        ));
    }
    Ok(())
}

fn reply_url(response: &Value) -> Result<String, Failure> {
    let url = response
        .get("data")
        .and_then(|data| data.get("addPullRequestReviewThreadReply"))
        .and_then(|reply| reply.get("comment"))
        .and_then(|comment| comment.get_str("url"));
    let Some(url) = url else {
        return Err(Failure::new(
            "gh_failed",
            "GitHub did not return a reply URL",
        ));
    };
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed == "null" || !is_github_url(trimmed) {
        return Err(Failure::new(
            "gh_failed",
            "GitHub did not return a valid reply URL",
        ));
    }
    Ok(trimmed.to_string())
}

fn graphql_payload(query: &str, variables: &[(&str, Value)]) -> String {
    let mut fields = vec![("query".to_string(), string(query))];
    if !variables.is_empty() {
        let vars = variables
            .iter()
            .map(|(key, value)| ((*key).to_string(), value.clone()))
            .collect();
        fields.push(("variables".to_string(), Value::Obj(vars)));
    }
    Value::Obj(fields).stringify()
}

fn graphql_request(gh: &str, query: &str, variables: &[(&str, Value)]) -> Result<Value, Failure> {
    let payload = graphql_payload(query, variables);
    let args = vec![
        "api".to_string(),
        "graphql".to_string(),
        "--input".to_string(),
        "-".to_string(),
    ];
    let output = run_with_stdin(gh, &args, &payload)?;
    let trimmed = output.trim();
    if trimmed.is_empty() {
        return Err(Failure::new("gh_failed", "empty response"));
    }
    let value = Value::parse(trimmed)
        .map_err(|_| Failure::new("gh_failed", "gh returned output that is not JSON"))?;
    if let Some(errors) = value.get("errors") {
        let failed = match errors {
            Value::Null => false,
            Value::Arr(items) => !items.is_empty(),
            _ => true,
        };
        if failed {
            let detail = errors
                .as_arr()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item.get_str("message"))
                        .collect::<Vec<_>>()
                        .join("; ")
                })
                .unwrap_or_default();
            let message = if detail.is_empty() {
                "GraphQL request failed".to_string()
            } else {
                detail
            };
            return Err(Failure::new("gh_failed", message));
        }
    }
    Ok(value)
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
    let metadata = std::fs::metadata(path).map_err(|error| io_failure(path, &error))?;
    if !metadata.is_file() {
        return Err(Failure::new(
            "invalid_body",
            format!("Body file is not a regular file: {}", path.display()),
        ));
    }
    if metadata.len() > MAX_BODY_BYTES as u64 {
        return Err(body_too_large());
    }
    let bytes = std::fs::read(path).map_err(|error| io_failure(path, &error))?;
    if bytes.len() > MAX_BODY_BYTES {
        return Err(body_too_large());
    }
    if bytes.contains(&0) {
        return Err(Failure::new(
            "invalid_body",
            format!("Body file contains a NUL byte: {}", path.display()),
        ));
    }
    let body = String::from_utf8(bytes).map_err(|_| {
        Failure::new(
            "invalid_body",
            format!("Body file is not valid UTF-8: {}", path.display()),
        )
    })?;
    if body.trim().is_empty() {
        return Err(Failure::new("empty_body", "Body file is empty"));
    }
    Ok(body)
}

fn io_failure(path: &Path, error: &std::io::Error) -> Failure {
    Failure::new(
        "io",
        format!("Cannot read body file {}: {}", path.display(), error),
    )
}

fn body_too_large() -> Failure {
    Failure::new(
        "body_too_large",
        format!("Body file exceeds {MAX_BODY_BYTES} bytes"),
    )
}

fn run_with_stdin(gh: &str, args: &[String], body: &str) -> Result<String, Failure> {
    let mut child = Command::new(gh)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| spawn_failure(gh, &error))?;
    let mut stdin = child.stdin.take();
    let bytes = body.as_bytes().to_vec();
    let writer = std::thread::spawn(move || -> std::io::Result<()> {
        if let Some(mut pipe) = stdin.take() {
            pipe.write_all(&bytes)?;
        }
        Ok(())
    });
    let output = child.wait_with_output().map_err(|error| {
        Failure::new(
            "gh_failed",
            error_text(&error.to_string()).unwrap_or("gh exited with a non-zero status"),
        )
    })?;
    let write_result = writer.join().unwrap_or(Ok(()));
    if output.status.success() {
        if let Err(error) = write_result {
            if error.kind() != std::io::ErrorKind::BrokenPipe {
                return Err(Failure::new(
                    "gh_failed",
                    format!("failed to send body to gh: {error}"),
                ));
            }
        }
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    if output.status.code() == Some(4) {
        return Err(Failure::new("auth", "Run gh auth login"));
    }
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    Err(Failure::new(
        "gh_failed",
        error_text(&stderr).unwrap_or("gh exited with a non-zero status"),
    ))
}

fn spawn_failure(gh: &str, error: &std::io::Error) -> Failure {
    if error.kind() == std::io::ErrorKind::NotFound {
        Failure::new(
            "gh_missing",
            format!("`{gh}` was not found; install the GitHub CLI"),
        )
    } else {
        Failure::new(
            "gh_failed",
            error_text(&error.to_string()).unwrap_or("gh exited with a non-zero status"),
        )
    }
}

fn error_text(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| !line.is_empty())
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
    effect: Effect,
) -> Value {
    let mut fields = vec![
        ("ok".to_string(), Value::Bool(true)),
        ("action".to_string(), string(action)),
        ("applied".to_string(), Value::Bool(applied)),
        ("dryRun".to_string(), Value::Bool(!applied)),
        ("commandOk".to_string(), Value::Bool(applied)),
        ("actionOk".to_string(), Value::Bool(applied)),
        ("bodyFile".to_string(), string(path_text(body_file))),
        ("bodyBytes".to_string(), jsonval::number(body.len() as u64)),
        ("bodyPreview".to_string(), string(preview_body(body))),
    ];
    fields.extend(
        extra
            .into_iter()
            .map(|(key, value)| (key.to_string(), value)),
    );
    if let Some(url) = effect.url {
        fields.push(("url".to_string(), string(url)));
        fields.push((
            "urlSource".to_string(),
            string(effect.url_source.unwrap_or("derived")),
        ));
    }
    fields.push(("message".to_string(), opt_str(effect.message.as_deref())));
    fields.push((
        "warnings".to_string(),
        arr(effect.warnings.into_iter().map(string).collect()),
    ));
    fields.push(("error".to_string(), Value::Null));
    Value::Obj(fields)
}

fn path_text(path: &Path) -> String {
    path.display().to_string()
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
    if let Some(message) = v.get_str("message").filter(|text| !text.is_empty()) {
        for line in message.lines() {
            lines.push(format!("- gh message: {line}"));
        }
    }
    if let Some(warnings) = v.get("warnings").and_then(Value::as_arr) {
        for warning in warnings.iter().filter_map(Value::as_str) {
            lines.push(format!("- warning: {warning}"));
        }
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
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\ncat > \"$0.stdin\"\nprintf '%s' '{output}'\n"
        )
    }

    fn recorded_stdin(gh: &FakeGh) -> String {
        fs::read_to_string(format!("{}.stdin", gh.path.display())).unwrap_or_default()
    }

    fn recorded_invocations(gh: &FakeGh) -> Vec<Vec<String>> {
        let text = fs::read_to_string(format!("{}.args", gh.path.display())).unwrap();
        text.split("---\n")
            .map(|block| block.lines().map(str::to_string).collect::<Vec<_>>())
            .filter(|args| !args.is_empty())
            .collect()
    }

    fn graphql_response(url: &str) -> String {
        format!(
            "{{\"data\":{{\"addPullRequestReviewThreadReply\":{{\"comment\":{{\"id\":\"C1\",\"url\":\"{url}\"}}}}}}}}"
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
                "commandOk",
                "actionOk",
                "bodyFile",
                "bodyBytes",
                "bodyPreview",
                "repo",
                "number",
                "message",
                "warnings",
                "error"
            ]
        );
        assert_eq!(value.get_bool("ok"), Some(true));
        assert_eq!(value.get_str("action"), Some("issue.comment"));
        assert_eq!(value.get_bool("applied"), Some(false));
        assert_eq!(value.get_bool("dryRun"), Some(true));
        assert_eq!(value.get_bool("commandOk"), Some(false));
        assert_eq!(value.get_bool("actionOk"), Some(false));
        assert_eq!(
            value.get_str("bodyFile"),
            Some(file.0.display().to_string().as_str())
        );
        assert_eq!(value.get_u64("bodyBytes"), Some(body.len() as u64));
        assert_eq!(value.get_str("bodyPreview"), Some(body));
        assert_eq!(value.get_str("repo"), Some("ada/herdr"));
        assert_eq!(value.get_u64("number"), Some(7));
        assert_eq!(value.get("message"), Some(&Value::Null));
        assert_eq!(
            value
                .get("warnings")
                .and_then(Value::as_arr)
                .map(<[Value]>::len),
            Some(0)
        );
        assert_eq!(value.get("error"), Some(&Value::Null));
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

        let reply = reply_impl(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            "PRRT_1",
            &file.0,
            false,
        )
        .unwrap();
        assert_eq!(
            keys_of(&reply),
            [
                "ok",
                "action",
                "applied",
                "dryRun",
                "commandOk",
                "actionOk",
                "bodyFile",
                "bodyBytes",
                "bodyPreview",
                "repo",
                "threadId",
                "message",
                "warnings",
                "error"
            ]
        );
        assert_eq!(reply.get_str("action"), Some("pr.reply"));
        assert_eq!(reply.get_str("repo"), Some("ada/herdr"));
        assert_eq!(reply.get_str("threadId"), Some("PRRT_1"));
        assert!(reply.get("url").is_none());
    }

    #[test]
    fn apply_issue_comment_records_args_and_returns_url() {
        let file = TempFile::new("apply-issue-comment", "Applied body\n");
        let url = "https://github.com/ada/herdr/issues/7#issuecomment-1";
        let gh = FakeGh::new(
            "actions-issue-comment",
            &recording_script(&format!("{url}\n")),
        );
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
        assert_eq!(value.get_bool("commandOk"), Some(true));
        assert_eq!(value.get_bool("actionOk"), Some(true));
        assert_eq!(value.get_str("url"), Some(url));
        assert_eq!(value.get_str("urlSource"), Some("gh"));
        assert_eq!(
            recorded_args(&gh),
            [
                "issue",
                "comment",
                "7",
                "--repo",
                "ada/herdr",
                "--body-file",
                "-",
            ]
            .map(String::from)
        );
        assert_eq!(recorded_stdin(&gh), "Applied body\n");
    }

    #[test]
    fn apply_pr_comment_and_review_use_stdin_body_transport() {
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
        assert_eq!(
            value.get_str("url"),
            Some("https://github.com/ada/herdr/pull/12#issuecomment-2")
        );
        assert_eq!(
            recorded_args(&gh),
            [
                "pr",
                "comment",
                "12",
                "--repo",
                "ada/herdr",
                "--body-file",
                "-",
            ]
            .map(String::from)
        );
        assert_eq!(recorded_stdin(&gh), "PR comment\n");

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
                    "-",
                ]
                .map(String::from)
            );
            assert_eq!(recorded_stdin(&review), "Review body\n");
        }
    }

    fn multi_recording_script() -> &'static str {
        "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done >> \"$0.args\"\nprintf '%s\\n' '---' >> \"$0.args\"\nif [ \"$2\" = \"comment\" ]; then cat > \"$0.stdin\"; fi\n"
    }

    #[test]
    fn issue_close_maps_reason_and_sends_comment_via_stdin() {
        let comment = TempFile::new("close-comment", "Closing note");
        let close = FakeGh::new("actions-issue-close", multi_recording_script());
        let value = issue_close_for(
            "ada/herdr",
            close.path.to_str().unwrap(),
            9,
            CloseReason::NotPlanned,
            Some(&comment.0),
            Some("Closing note"),
            true,
        )
        .unwrap();
        assert_eq!(value.get_bool("applied"), Some(true));
        assert_eq!(
            value.get_str("url"),
            Some("https://github.com/ada/herdr/issues/9")
        );
        assert_eq!(value.get_str("urlSource"), Some("derived"));
        assert_eq!(value.get_str("reason"), Some("not_planned"));
        assert_eq!(value.get_str("ghReason"), Some("not planned"));
        assert_eq!(value.get_str("commentPreview"), Some("Closing note"));
        assert_eq!(value.get_bool("commandOk"), Some(true));
        assert_eq!(value.get_bool("actionOk"), Some(true));
        assert_eq!(
            recorded_invocations(&close),
            vec![
                [
                    "issue",
                    "close",
                    "9",
                    "--repo",
                    "ada/herdr",
                    "--reason",
                    "not planned",
                ]
                .map(String::from),
                [
                    "issue",
                    "comment",
                    "9",
                    "--repo",
                    "ada/herdr",
                    "--body-file",
                    "-",
                ]
                .map(String::from),
            ]
        );
        assert_eq!(recorded_stdin(&close), "Closing note");
        let raw_args = fs::read_to_string(format!("{}.args", close.path.display())).unwrap();
        assert!(!raw_args.contains("Closing note"));

        let completed = FakeGh::new("actions-issue-close-completed", &recording_script(""));
        let value = issue_close_for(
            "ada/herdr",
            completed.path.to_str().unwrap(),
            10,
            CloseReason::Completed,
            None,
            None,
            true,
        )
        .unwrap();
        assert_eq!(
            recorded_args(&completed),
            [
                "issue",
                "close",
                "10",
                "--repo",
                "ada/herdr",
                "--reason",
                "completed",
            ]
            .map(String::from)
        );
        assert_eq!(value.get_str("reason"), Some("completed"));
        assert_eq!(value.get_str("ghReason"), Some("completed"));
        assert_eq!(
            value.get_str("url"),
            Some("https://github.com/ada/herdr/issues/10")
        );
        assert_eq!(value.get_str("urlSource"), Some("derived"));
    }

    #[test]
    fn status_line_output_is_not_treated_as_url() {
        let file = TempFile::new("status-output", "Applied body\n");
        let gh = FakeGh::new(
            "actions-status-output",
            &recording_script("✓ Commented on issue #7\n"),
        );
        let value = issue_comment_for(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            7,
            &file.0,
            "Applied body\n",
            true,
        )
        .unwrap();
        assert_eq!(
            value.get_str("url"),
            Some("https://github.com/ada/herdr/issues/7")
        );
        assert_eq!(value.get_str("urlSource"), Some("derived"));
        assert_eq!(value.get_str("message"), Some("✓ Commented on issue #7"));
        let warnings = value.get("warnings").and_then(Value::as_arr).unwrap();
        assert_eq!(warnings.len(), 1);
        assert!(warnings[0].as_str().unwrap().contains("not a GitHub URL"));

        let bad_url = FakeGh::new(
            "actions-bad-url",
            &recording_script("http://github.com/ada/herdr/issues/7\n"),
        );
        let value = issue_comment_for(
            "ada/herdr",
            bad_url.path.to_str().unwrap(),
            7,
            &file.0,
            "Applied body\n",
            true,
        )
        .unwrap();
        assert_eq!(
            value.get_str("url"),
            Some("https://github.com/ada/herdr/issues/7")
        );
        assert_eq!(value.get_str("urlSource"), Some("derived"));
        assert_eq!(
            value.get_str("message"),
            Some("http://github.com/ada/herdr/issues/7")
        );
    }

    #[test]
    fn dry_run_issue_close_has_null_comment_fields() {
        let value = issue_close_for(
            "ada/herdr",
            "/nonexistent/herdr-flints/gh",
            9,
            CloseReason::Completed,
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
        assert_eq!(value.get_str("reason"), Some("completed"));
        assert_eq!(value.get_str("ghReason"), Some("completed"));
        assert_eq!(value.get_bool("commandOk"), Some(false));
        assert_eq!(value.get_bool("actionOk"), Some(false));
        assert!(value.get("url").is_none());
    }

    #[test]
    fn close_reason_parses_and_maps_to_gh_values() {
        assert_eq!(
            CloseReason::parse("completed").unwrap().gh_value(),
            "completed"
        );
        assert_eq!(
            CloseReason::parse("not_planned").unwrap().gh_value(),
            "not planned"
        );
        assert_eq!(
            CloseReason::parse("not_planned").unwrap().as_str(),
            "not_planned"
        );
        assert!(CloseReason::parse("not planned").is_err());
        assert!(CloseReason::parse("duplicate").is_err());
    }

    #[test]
    fn validations_reject_bad_reason_event_and_thread() {
        let repo_dir = Path::new("/nonexistent/repo");
        let bad_reason =
            issue_close(repo_dir, "/nonexistent/gh", 1, "done", None, false).unwrap_err();
        assert_eq!(bad_reason.kind, "invalid_reason");
        assert_eq!(
            bad_reason.message,
            "reason must be completed or not_planned"
        );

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
        let bad_thread =
            reply_impl("ada/herdr", "/nonexistent/gh", "   ", &body.0, false).unwrap_err();
        assert_eq!(bad_thread.kind, "invalid_thread");
        let spaced_thread =
            reply_impl("ada/herdr", "/nonexistent/gh", "PRRT 1", &body.0, false).unwrap_err();
        assert_eq!(spaced_thread.kind, "invalid_thread");
    }

    #[test]
    fn body_errors_are_typed() {
        let missing = missing_path("body");
        let failure = read_body(&missing).unwrap_err();
        assert_eq!(failure.kind, "io");
        assert_eq!(
            failure.message,
            format!(
                "Cannot read body file {}: {}",
                missing.display(),
                missing_error(&missing)
            )
        );

        let empty = TempFile::new("empty-body", "  \n\t");
        let failure = read_body(&empty.0).unwrap_err();
        assert_eq!(failure.kind, "empty_body");
        assert_eq!(failure.message, "Body file is empty");

        let large = TempFile::new("large-body", &"a".repeat(MAX_BODY_BYTES + 1));
        let failure = read_body(&large.0).unwrap_err();
        assert_eq!(failure.kind, "body_too_large");
        assert!(failure.message.contains("200000 bytes"));

        let nul_path = temp_path("nul-body");
        fs::write(&nul_path, b"hello\0world").unwrap();
        let failure = read_body(&nul_path).unwrap_err();
        assert_eq!(failure.kind, "invalid_body");
        assert!(failure.message.contains("NUL"));
        let _ = fs::remove_file(&nul_path);

        let invalid_path = temp_path("invalid-utf8-body");
        fs::write(&invalid_path, [0xff, 0xfe, b'a']).unwrap();
        let failure = read_body(&invalid_path).unwrap_err();
        assert_eq!(failure.kind, "invalid_body");
        assert!(failure.message.contains("UTF-8"));
        let _ = fs::remove_file(&invalid_path);

        let directory = temp_path("body-directory");
        let _ = fs::remove_file(&directory);
        fs::create_dir_all(&directory).unwrap();
        let failure = read_body(&directory).unwrap_err();
        assert_eq!(failure.kind, "invalid_body");
        assert!(failure.message.contains("not a regular file"));
        let _ = fs::remove_dir_all(&directory);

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

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "herdr-flints-actions-test-{}-{name}.md",
            std::process::id()
        ))
    }

    fn missing_error(path: &Path) -> String {
        std::fs::metadata(path).unwrap_err().to_string()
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
    fn apply_pr_reply_sends_graphql_mutation_via_stdin_and_validates_response() {
        let file = TempFile::new("reply-body", "Thanks for the note");
        let owned = "{\"data\":{\"node\":{\"pullRequest\":{\"repository\":{\"nameWithOwner\":\"ada/herdr\"}}}}}";
        let url = "https://github.com/ada/herdr/pull/7#discussion_r1";
        let gh = FakeGh::new(
            "actions-pr-reply",
            &reply_repo_script(owned, &graphql_response(url)),
        );
        let value = reply_impl(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            " PRRT_1 ",
            &file.0,
            true,
        )
        .unwrap();
        assert_eq!(value.get_bool("applied"), Some(true));
        assert_eq!(value.get_str("repo"), Some("ada/herdr"));
        assert_eq!(value.get_str("threadId"), Some("PRRT_1"));
        assert_eq!(value.get_str("url"), Some(url));
        assert_eq!(value.get_str("urlSource"), Some("gh"));
        let invocations = recorded_invocations(&gh);
        assert_eq!(invocations.len(), 2);
        assert_eq!(
            invocations[1],
            ["api", "graphql", "--input", "-"].map(String::from)
        );
        let payload = Value::parse(&recorded_stdin(&gh)).unwrap();
        assert_eq!(payload.get_str("query"), Some(REPLY_QUERY));
        let variables = payload.get("variables").unwrap();
        assert_eq!(variables.get_str("threadId"), Some("PRRT_1"));
        assert_eq!(variables.get_str("body"), Some("Thanks for the note"));

        let empty = FakeGh::new("actions-pr-reply-empty", &reply_repo_script(owned, ""));
        let failure = reply_impl(
            "ada/herdr",
            empty.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "empty response");

        let null = FakeGh::new("actions-pr-reply-null", &reply_repo_script(owned, "null"));
        let failure = reply_impl(
            "ada/herdr",
            null.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert!(failure.message.contains("reply URL"), "{}", failure.message);

        let non_url = FakeGh::new(
            "actions-pr-reply-non-url",
            &reply_repo_script(owned, &graphql_response("null")),
        );
        let failure = reply_impl(
            "ada/herdr",
            non_url.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert!(
            failure.message.contains("valid reply URL"),
            "{}",
            failure.message
        );

        let bad_url = FakeGh::new(
            "actions-pr-reply-bad-url",
            &reply_repo_script(
                owned,
                &graphql_response("http://github.com/ada/herdr/pull/7"),
            ),
        );
        let failure = reply_impl(
            "ada/herdr",
            bad_url.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert!(
            failure.message.contains("valid reply URL"),
            "{}",
            failure.message
        );

        let errors = FakeGh::new(
            "actions-pr-reply-errors",
            &reply_repo_script(
                owned,
                "{\"data\":null,\"errors\":[{\"message\":\"Could not resolve thread\"}]}",
            ),
        );
        let failure = reply_impl(
            "ada/herdr",
            errors.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "Could not resolve thread");

        let junk = FakeGh::new(
            "actions-pr-reply-junk",
            &reply_repo_script(owned, "not json"),
        );
        let failure = reply_impl(
            "ada/herdr",
            junk.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert!(failure.message.contains("not JSON"), "{}", failure.message);
    }

    fn reply_repo_script(ownership: &str, mutation: &str) -> String {
        format!(
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done >> \"$0.args\"\nprintf '%s\\n' '---' >> \"$0.args\"\ninput=$(cat)\ncase \"$input\" in\n  *addPullRequestReviewThreadReply*) printf '%s' \"$input\" > \"$0.stdin\"; printf '%s' '{mutation}' ;;\n  *) printf '%s' '{ownership}' ;;\nesac\n"
        )
    }

    #[test]
    fn reply_with_repo_validates_thread_ownership() {
        let file = TempFile::new("reply-repo", "Reply");
        let url = "https://github.com/ada/herdr/pull/7#discussion_r2";
        let owned = "{\"data\":{\"node\":{\"pullRequest\":{\"repository\":{\"nameWithOwner\":\"ada/herdr\"}}}}}";
        let gh = FakeGh::new(
            "actions-reply-owned",
            &reply_repo_script(owned, &graphql_response(url)),
        );
        let value = reply_impl(
            "ada/herdr",
            gh.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap();
        assert_eq!(value.get_str("repo"), Some("ada/herdr"));
        assert_eq!(value.get_str("threadId"), Some("PRRT_1"));
        assert_eq!(value.get_str("url"), Some(url));
        assert_eq!(recorded_invocations(&gh).len(), 2);

        let other = "{\"data\":{\"node\":{\"pullRequest\":{\"repository\":{\"nameWithOwner\":\"bob/other\"}}}}}";
        let mismatch = FakeGh::new(
            "actions-reply-mismatch",
            &reply_repo_script(other, &graphql_response(url)),
        );
        let failure = reply_impl(
            "ada/herdr",
            mismatch.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "thread_repo_mismatch");
        assert!(failure.message.contains("bob/other"));
        assert_eq!(recorded_invocations(&mismatch).len(), 1);

        let missing = FakeGh::new(
            "actions-reply-missing",
            &reply_repo_script("{\"data\":{\"node\":null}}", &graphql_response(url)),
        );
        let failure = reply_impl(
            "ada/herdr",
            missing.path.to_str().unwrap(),
            "PRRT_1",
            &file.0,
            true,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "thread_not_found");
        assert_eq!(recorded_invocations(&missing).len(), 1);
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
        assert!(md.contains(&format!("- body file: {} (10 bytes)", file.0.display())));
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
            CloseReason::Completed,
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

        let reply = reply_impl("ada/herdr", "/nonexistent/gh", "PRRT_9", &file.0, false).unwrap();
        let md = render_md(&reply);
        assert!(md.contains("## pr.reply — Dry run"));
        assert!(md.contains("- thread: PRRT_9"));

        let empty = render_md(&Value::parse("{}").unwrap());
        assert!(empty.starts_with("## action — Dry run"));
        assert!(empty.contains("Dry run only"));
    }
}

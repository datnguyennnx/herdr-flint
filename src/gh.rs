use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use crate::jsonval::Value;

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const READ_JOIN_MS: u64 = 2_000;

#[derive(Debug)]
pub struct GhError {
    pub kind: &'static str,
    pub message: String,
    // Public error classification surface read by tests.
    #[allow(dead_code)]
    pub category: &'static str,
}

impl GhError {
    fn new(kind: &'static str, category: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            category,
        }
    }
}

enum ProcessResult {
    Completed {
        success: bool,
        code: Option<i32>,
        stdout: Vec<u8>,
        stderr: Vec<u8>,
    },
    TimedOut,
}

pub fn run(gh: &Path, args: &[String]) -> Result<String, GhError> {
    run_with_timeout(gh, args, timeout_duration())
}

fn run_with_timeout(gh: &Path, args: &[String], timeout: Duration) -> Result<String, GhError> {
    match execute(gh, args, timeout)? {
        ProcessResult::TimedOut => Err(GhError::new(
            "timeout",
            "timeout",
            format!(
                "gh timed out after {}ms and was killed",
                timeout.as_millis()
            ),
        )),
        ProcessResult::Completed {
            success,
            code,
            stdout,
            stderr,
        } => {
            let stdout = String::from_utf8_lossy(&stdout).into_owned();
            let stderr = String::from_utf8_lossy(&stderr).into_owned();
            if success {
                if let Some(message) = graphql_errors(&stdout).or_else(|| graphql_errors(&stderr)) {
                    return Err(GhError::new("graphql_error", "graphql_error", message));
                }
                Ok(stdout)
            } else {
                Err(classify_failure(code, &stderr, &stdout))
            }
        }
    }
}

fn execute(gh: &Path, args: &[String], timeout: Duration) -> Result<ProcessResult, GhError> {
    let mut child = match Command::new(gh)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(GhError::new(
                "gh_missing",
                "process_error",
                format!("`{}` was not found; install the GitHub CLI", gh.display()),
            ))
        }
        Err(error) => {
            return Err(GhError::new(
                "gh_failed",
                "process_error",
                clip(
                    first_line(&error.to_string()).unwrap_or("gh could not be started"),
                    500,
                ),
            ))
        }
    };
    let (out_tx, out_rx) = mpsc::channel();
    let (err_tx, err_rx) = mpsc::channel();
    match child.stdout.take() {
        Some(pipe) => {
            thread::spawn(move || {
                let _ = out_tx.send(read_bounded(pipe));
            });
        }
        None => {
            let _ = out_tx.send((Vec::new(), false));
        }
    }
    match child.stderr.take() {
        Some(pipe) => {
            thread::spawn(move || {
                let _ = err_tx.send(read_bounded(pipe));
            });
        }
        None => {
            let _ = err_tx.send((Vec::new(), false));
        }
    }
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(ProcessResult::TimedOut);
                }
                thread::sleep(Duration::from_millis(5));
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(GhError::new(
                    "gh_failed",
                    "process_error",
                    format!("could not wait for gh: {error}"),
                ));
            }
        }
    };
    let wait_read = Duration::from_millis(READ_JOIN_MS);
    let (stdout, _) = out_rx.recv_timeout(wait_read).unwrap_or_default();
    let (stderr, _) = err_rx.recv_timeout(wait_read).unwrap_or_default();
    Ok(ProcessResult::Completed {
        success: status.success(),
        code: status.code(),
        stdout,
        stderr,
    })
}

fn read_bounded(mut reader: impl Read) -> (Vec<u8>, bool) {
    let mut kept = Vec::new();
    let mut truncated = false;
    let mut chunk = [0u8; 8192];
    loop {
        match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => {
                let room = MAX_OUTPUT_BYTES.saturating_sub(kept.len());
                if room == 0 {
                    truncated = true;
                } else {
                    let take = room.min(count);
                    kept.extend_from_slice(&chunk[..take]);
                    truncated |= take < count;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    (kept, truncated)
}

fn classify_failure(code: Option<i32>, stderr: &str, stdout: &str) -> GhError {
    if code == Some(4) {
        return GhError::new("auth", "authentication", "Run gh auth login");
    }
    if let Some(message) = graphql_errors(stderr).or_else(|| graphql_errors(stdout)) {
        return GhError::new("graphql_error", "graphql_error", message);
    }
    let combined = if stderr.trim().is_empty() {
        stdout.to_string()
    } else {
        let mut text = stderr.to_string();
        if !stdout.trim().is_empty() {
            text.push('\n');
            text.push_str(stdout);
        }
        text
    };
    let lower = combined.to_ascii_lowercase();
    let detail = first_line(&combined)
        .map(|line| clip(line, 500))
        .unwrap_or_default();
    if is_rate_limited(&lower) {
        let hint = rate_limit_hint(&combined)
            .map(|hint| format!(" ({hint})"))
            .unwrap_or_default();
        let message = if detail.is_empty() {
            format!("GitHub rate limit exceeded{hint}")
        } else if detail.to_ascii_lowercase().contains("rate") {
            format!("{detail}{hint}")
        } else {
            format!("GitHub rate limit exceeded{hint}: {detail}")
        };
        return GhError::new("rate_limited", "rate_limited", message);
    }
    if contains_word(&lower, "sso")
        || contains_any(&lower, &["saml", "single sign-on", "single sign on"])
    {
        return GhError::new(
            "sso",
            "sso",
            first_or(&detail, "GitHub SSO authorization is required"),
        );
    }
    if contains_any(
        &lower,
        &[
            "not logged in",
            "gh auth login",
            "authentication",
            "bad credentials",
            "http 401",
            "unauthorized",
            "requires authentication",
            "invalid token",
            "token expired",
        ],
    ) {
        return GhError::new(
            "auth",
            "authentication",
            first_or(&detail, "Run gh auth login"),
        );
    }
    if contains_any(
        &lower,
        &[
            "permission",
            "not accessible",
            "forbidden",
            "http 403",
            "must have admin",
            "must have push",
            "insufficient",
        ],
    ) {
        return GhError::new(
            "permission_denied",
            "permission_denied",
            first_or(&detail, "GitHub permission denied"),
        );
    }
    if contains_any(
        &lower,
        &[
            "dial tcp",
            "no such host",
            "connection refused",
            "connection reset",
            "could not resolve host",
            "network is unreachable",
            "tls handshake",
            "i/o timeout",
            "timeout",
            "temporary failure in name resolution",
            "error connecting to",
            "failed to connect",
        ],
    ) {
        return GhError::new("network", "network", first_or(&detail, "gh network error"));
    }
    if contains_any(
        &lower,
        &[
            "http 404",
            "not found",
            "could not resolve to",
            "does not exist",
        ],
    ) {
        return GhError::new(
            "not_found",
            "not_found",
            first_or(&detail, "GitHub resource not found"),
        );
    }
    if lower.contains("graphql") && lower.contains("error") {
        return GhError::new(
            "graphql_error",
            "graphql_error",
            first_or(&detail, "GraphQL error"),
        );
    }
    if code.is_none() || code == Some(130) {
        return GhError::new("cancelled", "cancelled", "gh was cancelled");
    }
    GhError::new(
        "gh_failed",
        "process_error",
        first_or(&detail, "gh exited with a non-zero status"),
    )
}

fn is_rate_limited(lower: &str) -> bool {
    contains_any(
        lower,
        &[
            "rate limit",
            "rate_limit",
            "rate-limit",
            "ratelimit",
            "secondary rate",
            "abuse detection",
            "http 429",
            "status 429",
            "x-ratelimit-remaining: 0",
            "x-ratelimit-remaining:0",
        ],
    )
}

fn rate_limit_hint(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    for needle in ["retry-after:", "retry after "] {
        if let Some(start) = lower.find(needle) {
            let rest = &lower[start + needle.len()..];
            let digits: String = rest
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(seconds) = digits.parse::<u64>() {
                return Some(format!("retry after {seconds} seconds"));
            }
        }
    }
    for needle in ["x-ratelimit-reset:", "x-ratelimit-reset "] {
        if let Some(start) = lower.find(needle) {
            let rest = &lower[start + needle.len()..];
            let digits: String = rest
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(reset) = digits.parse::<u64>() {
                return Some(format!("rate limit resets at {reset}"));
            }
        }
    }
    if let Some(start) = lower.find("try again in ") {
        let rest = &lower[start + "try again in ".len()..];
        let mut parts = rest.split_whitespace();
        if let (Some(amount), Some(unit)) = (parts.next(), parts.next()) {
            if !amount.is_empty() && amount.chars().all(|c| c.is_ascii_digit()) {
                let unit = unit.trim_end_matches(|c: char| !c.is_ascii_alphabetic());
                if matches!(
                    unit,
                    "second" | "seconds" | "minute" | "minutes" | "hour" | "hours"
                ) {
                    return Some(format!("try again in {amount} {unit}"));
                }
            }
        }
    }
    None
}

fn graphql_errors(text: &str) -> Option<String> {
    if let Some(message) = graphql_errors_from_json(text.trim()) {
        return Some(message);
    }
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('{') {
            if let Some(message) = graphql_errors_from_json(line) {
                return Some(message);
            }
        }
    }
    None
}

fn graphql_errors_from_json(text: &str) -> Option<String> {
    if !text.starts_with('{') {
        return None;
    }
    let value = Value::parse(text).ok()?;
    let errors = value.get("errors")?.as_arr()?;
    if errors.is_empty() {
        return None;
    }
    let messages: Vec<String> = errors
        .iter()
        .take(5)
        .map(|error| {
            error
                .get_str("message")
                .map(str::to_string)
                .unwrap_or_else(|| clip(&error.stringify(), 200))
        })
        .collect();
    Some(format!("GraphQL error: {}", messages.join("; ")))
}

fn timeout_duration() -> Duration {
    timeout_from_raw(std::env::var("HERDR_FLINTS_GH_TIMEOUT_MS").ok().as_deref())
}

fn timeout_from_raw(raw: Option<&str>) -> Duration {
    raw.and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|ms| *ms > 0)
        .map(Duration::from_millis)
        .unwrap_or(Duration::from_millis(DEFAULT_TIMEOUT_MS))
}

pub fn array(gh: &Path, args: &[String]) -> Result<String, GhError> {
    shape(gh, args, '[')
}

pub fn object(gh: &Path, args: &[String]) -> Result<String, GhError> {
    shape(gh, args, '{')
}

pub fn graphql(gh: impl AsRef<Path>, query: &str, jq: &str) -> Result<String, GhError> {
    let args = vec![
        "api".to_string(),
        "graphql".to_string(),
        "-f".to_string(),
        format!("query={query}"),
        "--jq".to_string(),
        jq.to_string(),
    ];
    let stdout = run(gh.as_ref(), &args)?;
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err(GhError::new(
            "gh_failed",
            "invalid_response",
            "empty response",
        ));
    }
    if let Some(message) = graphql_errors(trimmed) {
        return Err(GhError::new("graphql_error", "graphql_error", message));
    }
    Ok(trimmed.to_string())
}

pub fn api_pages(gh: impl AsRef<Path>, endpoint: &str) -> Result<String, GhError> {
    let args = vec![
        "api".to_string(),
        "--paginate".to_string(),
        "--slurp".to_string(),
        endpoint.to_string(),
    ];
    let stdout = run(gh.as_ref(), &args)?;
    let value = Value::parse(&stdout).map_err(|error| {
        GhError::new(
            "gh_failed",
            "invalid_response",
            format!("gh returned output that is not JSON: {error}"),
        )
    })?;
    let Value::Arr(items) = value else {
        return Err(GhError::new(
            "gh_failed",
            "invalid_response",
            "gh returned output that is not a JSON array",
        ));
    };
    let mut pages = Vec::new();
    for item in items {
        match item {
            Value::Arr(inner) => pages.extend(inner),
            other => pages.push(other),
        }
    }
    Ok(Value::Arr(pages).stringify())
}

fn shape(gh: &Path, args: &[String], opening: char) -> Result<String, GhError> {
    let stdout = run(gh, args)?;
    let trimmed = stdout.trim();
    if trimmed.starts_with(opening) {
        Ok(trimmed.to_string())
    } else {
        Err(GhError::new(
            "gh_failed",
            "invalid_response",
            "gh returned output that is not JSON",
        ))
    }
}

fn first_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| !line.is_empty())
}

fn first_or<'a>(detail: &'a str, fallback: &'a str) -> &'a str {
    if detail.is_empty() {
        fallback
    } else {
        detail
    }
}

fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut clipped: String = text.chars().take(max_chars).collect();
    clipped.push('…');
    clipped
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

fn contains_word(lower: &str, word: &str) -> bool {
    lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|part| part == word)
}

#[cfg(test)]
pub(crate) mod fake {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    pub struct FakeGh {
        dir: PathBuf,
        pub path: PathBuf,
    }

    impl FakeGh {
        pub fn new(name: &str, script: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("herdr-flints-test-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join("gh");
            fs::write(&path, script).unwrap();
            let mut permissions = fs::metadata(&path).unwrap().permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&path, permissions).unwrap();
            Self { dir, path }
        }
    }

    impl Drop for FakeGh {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    fn args() -> Vec<String> {
        vec!["issue".to_string(), "list".to_string()]
    }

    #[test]
    fn gh_exit_4_maps_to_auth() {
        let gh = FakeGh::new(
            "auth",
            "#!/bin/sh\necho 'please run gh auth login' >&2\nexit 4\n",
        );
        let failure = run(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "auth");
        assert_eq!(failure.message, "Run gh auth login");
    }

    #[test]
    fn gh_failure_uses_the_first_stderr_line() {
        let gh = FakeGh::new(
            "failed",
            "#!/bin/sh\necho 'HTTP 500: broke' >&2\necho 'trace' >&2\nexit 1\n",
        );
        let failure = run(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "HTTP 500: broke");
    }

    #[test]
    fn missing_gh_maps_to_gh_missing() {
        let failure = run(Path::new("/nonexistent/herdr-flints/gh"), &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_missing");
    }

    #[test]
    fn gh_output_that_is_not_json_fails() {
        let gh = FakeGh::new("junk", "#!/bin/sh\necho 'not json'\n");
        let failure = array(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
    }

    fn recorded_args(gh: &FakeGh) -> Vec<String> {
        std::fs::read_to_string(format!("{}.args", gh.path.display()))
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn graphql_returns_trimmed_json_and_passes_arguments() {
        let gh = FakeGh::new(
            "graphql",
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '  {\"data\":{\"viewer\":{\"login\":\"octo\"}}}  \\n'\n",
        );
        let output = graphql(&gh.path, "{viewer{login}}", ".data").unwrap();
        assert_eq!(output, r#"{"data":{"viewer":{"login":"octo"}}}"#);
        assert_eq!(
            recorded_args(&gh),
            [
                "api",
                "graphql",
                "-f",
                "query={viewer{login}}",
                "--jq",
                ".data"
            ]
            .map(String::from)
        );
    }

    #[test]
    fn graphql_accepts_scalar_null_and_rejects_empty_output() {
        let null = FakeGh::new("graphql-null", "#!/bin/sh\necho null\n");
        assert_eq!(
            graphql(&null.path, "{viewer{login}}", ".data").unwrap(),
            "null"
        );
        let empty = FakeGh::new("graphql-empty", "#!/bin/sh\nprintf '  \\n'\n");
        let failure = graphql(&empty.path, "{viewer{login}}", ".data").unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "empty response");
    }

    #[test]
    fn api_pages_flattens_slurped_pages_and_passes_arguments() {
        let gh = FakeGh::new(
            "api-pages",
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf ' [[{\"number\":1}],[{\"number\":2}]] \\n'\n",
        );
        let output = api_pages(&gh.path, "repos/o/r/issues?state=all").unwrap();
        assert_eq!(output, r#"[{"number":1},{"number":2}]"#);
        assert_eq!(
            recorded_args(&gh),
            ["api", "--paginate", "--slurp", "repos/o/r/issues?state=all"].map(String::from)
        );
    }

    #[test]
    fn api_pages_handles_single_flat_and_empty_pages() {
        let single = FakeGh::new("api-pages-single", "#!/bin/sh\necho '[[{\"number\":1}]]'\n");
        assert_eq!(
            api_pages(&single.path, "repos/o/r/issues").unwrap(),
            r#"[{"number":1}]"#
        );
        let flat = FakeGh::new(
            "api-pages-flat",
            "#!/bin/sh\necho '[{\"number\":1},{\"number\":2}]'\n",
        );
        assert_eq!(
            api_pages(&flat.path, "repos/o/r/issues").unwrap(),
            r#"[{"number":1},{"number":2}]"#
        );
        let empty = FakeGh::new("api-pages-empty", "#!/bin/sh\necho '[]'\n");
        assert_eq!(api_pages(&empty.path, "repos/o/r/issues").unwrap(), "[]");
    }

    #[test]
    fn api_pages_rejects_non_array_output() {
        let object = FakeGh::new(
            "api-pages-junk",
            "#!/bin/sh\necho '{\"message\":\"oops\"}'\n",
        );
        let failure = api_pages(&object.path, "repos/o/r/issues").unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        let junk = FakeGh::new("api-pages-bad-json", "#!/bin/sh\necho 'not json'\n");
        let failure = api_pages(&junk.path, "repos/o/r/issues").unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.category, "invalid_response");
    }

    #[test]
    fn timeout_kills_the_child_and_reports_timeout() {
        let gh = FakeGh::new("timeout", "#!/bin/sh\nexec sleep 5\n");
        let started = std::time::Instant::now();
        let failure = run_with_timeout(&gh.path, &args(), Duration::from_millis(120)).unwrap_err();
        assert_eq!(failure.kind, "timeout");
        assert_eq!(failure.category, "timeout");
        assert!(failure.message.contains("timed out"), "{}", failure.message);
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn timeout_env_value_parses_with_a_sane_default() {
        assert_eq!(timeout_from_raw(Some("250")), Duration::from_millis(250));
        assert_eq!(timeout_from_raw(Some(" 75 ")), Duration::from_millis(75));
        assert_eq!(
            timeout_from_raw(Some("0")),
            Duration::from_millis(DEFAULT_TIMEOUT_MS)
        );
        assert_eq!(
            timeout_from_raw(Some("nope")),
            Duration::from_millis(DEFAULT_TIMEOUT_MS)
        );
        assert_eq!(
            timeout_from_raw(None),
            Duration::from_millis(DEFAULT_TIMEOUT_MS)
        );
    }

    #[test]
    fn gh_runs_with_prompt_and_color_disabled() {
        let gh = FakeGh::new(
            "env",
            "#!/bin/sh\nprintf '%s|%s' \"$GH_PROMPT_DISABLED\" \"$NO_COLOR\"\n",
        );
        let output = run(&gh.path, &args()).unwrap();
        assert_eq!(output, "1|1");
    }

    #[test]
    fn classifies_common_gh_failures() {
        let cases = [
            (
                "network",
                "#!/bin/sh\necho 'dial tcp: lookup api.github.com: no such host' >&2\nexit 1\n",
                "network",
                "network",
            ),
            (
                "rate",
                "#!/bin/sh\necho 'HTTP 403: API rate limit exceeded (Retry-After: 60)' >&2\nexit 1\n",
                "rate_limited",
                "rate_limited",
            ),
            (
                "sso",
                "#!/bin/sh\necho 'Resource protected by organization SAML enforcement' >&2\nexit 1\n",
                "sso",
                "sso",
            ),
            (
                "perm",
                "#!/bin/sh\necho 'HTTP 403: Resource not accessible by integration' >&2\nexit 1\n",
                "permission_denied",
                "permission_denied",
            ),
            (
                "notfound",
                "#!/bin/sh\necho 'HTTP 404: Not Found' >&2\nexit 1\n",
                "not_found",
                "not_found",
            ),
            (
                "auth401",
                "#!/bin/sh\necho 'HTTP 401: Bad credentials' >&2\nexit 1\n",
                "auth",
                "authentication",
            ),
            (
                "graphql",
                "#!/bin/sh\necho '{\"errors\":[{\"message\":\"boom\"}]}'\nexit 1\n",
                "graphql_error",
                "graphql_error",
            ),
        ];
        for (name, script, kind, category) in cases {
            let gh = FakeGh::new(name, script);
            let failure = run(&gh.path, &args()).unwrap_err();
            assert_eq!(failure.kind, kind, "{name}: {}", failure.message);
            assert_eq!(failure.category, category, "{name}");
            assert!(!failure.message.is_empty(), "{name}");
        }
    }

    #[test]
    fn rate_limit_hints_are_parsed() {
        assert_eq!(
            rate_limit_hint("Retry-After: 60"),
            Some("retry after 60 seconds".to_string())
        );
        assert_eq!(
            rate_limit_hint("X-RateLimit-Reset: 1700000000"),
            Some("rate limit resets at 1700000000".to_string())
        );
        assert_eq!(
            rate_limit_hint("try again in 2 minutes"),
            Some("try again in 2 minutes".to_string())
        );
    }

    #[test]
    fn graphql_errors_are_detected_even_on_success() {
        let gh = FakeGh::new(
            "graphql-errors-success",
            "#!/bin/sh\necho '{\"data\":null,\"errors\":[{\"message\":\"field failed\"}]}'\n",
        );
        let failure = graphql(&gh.path, "{viewer{login}}", ".data").unwrap_err();
        assert_eq!(failure.kind, "graphql_error");
        assert_eq!(failure.category, "graphql_error");
        assert!(
            failure.message.contains("field failed"),
            "{}",
            failure.message
        );
    }

    #[test]
    fn signal_termination_maps_to_cancelled() {
        let gh = FakeGh::new("cancelled", "#!/bin/sh\nkill -TERM $$\n");
        let failure = run(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "cancelled");
        assert_eq!(failure.category, "cancelled");
    }
}

use crate::features::pr::diff;
use crate::features::problem::refs;
use crate::gh;
use crate::json::escape;
use crate::jsonval::{arr, number as num, obj, opt_str, string, Value};
use crate::repo::{self, Failure};
use std::path::Path;

pub fn snapshot(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    let slug = repo.slug();
    let query = graphql_pr_query(&repo.owner, &repo.name, number);
    let comments_url = format!("repos/{slug}/issues/{number}/comments?per_page=100");
    let reviews_url = format!("repos/{slug}/pulls/{number}/reviews?per_page=100");
    let commits_url = format!("repos/{slug}/pulls/{number}/commits?per_page=100");
    let (pr, comments, reviews, commits_value, files) =
        std::thread::scope(|scope| -> Result<_, Failure> {
            let core = scope.spawn(|| {
                let body = gh::graphql(gh, &query, ".data.repository.pullRequest")
                    .map_err(Failure::from)?;
                parse_pr_json(&body, number, &slug)
            });
            let comments = scope.spawn(|| rest_array(gh, &comments_url, "comments"));
            let reviews = scope.spawn(|| rest_array(gh, &reviews_url, "reviews"));
            let commits_handle = scope.spawn(|| rest_array(gh, &commits_url, "commits"));
            let files_handle = scope.spawn(|| diff::files(&repo, gh, number));
            let pr = join(core, "pull request");
            let comments = join(comments, "comments");
            let reviews = join(reviews, "reviews");
            let commits = join(commits_handle, "commits");
            let files = join(files_handle, "files");
            Ok((pr?, comments?, reviews?, commits?, files?))
        })?;

    let subject = obj(vec![
        ("repo", string(slug.as_str())),
        ("number", num(number)),
        ("url", field(&pr, "url")),
        ("title", field(&pr, "title")),
        ("body", field(&pr, "body")),
        ("state", field(&pr, "state")),
        ("isDraft", field(&pr, "isDraft")),
        ("author", opt_str(pr.get("author").and_then(|a| a.get_str("login")))),
        ("labels", nodes_of(&pr, "labels")),
        ("createdAt", field(&pr, "createdAt")),
        ("updatedAt", field(&pr, "updatedAt")),
    ]);
    let workspace = obj(vec![
        ("root", string(repo.root.as_str())),
        ("owner", string(repo.owner.as_str())),
        ("repo", string(repo.name.as_str())),
    ]);
    let maintainer = obj([
        "reviewDecision", "mergeable", "mergeStateStatus", "headRefName", "baseRefName",
        "headRefOid", "baseRefOid", "additions", "deletions", "changedFiles",
    ]
    .into_iter()
    .map(|key| (key, field(&pr, key)))
    .collect());
    let mut value = obj(vec![
        ("schemaVersion", string("flints.pr/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("workspace", workspace),
        ("maintainer", maintainer),
        ("conversation", obj(vec![("comments", comments), ("reviews", reviews)])),
        ("threads", nodes_of(&pr, "reviewThreads")),
        ("commits", commits_value),
        ("files", files),
        ("checks", checks_nodes(&pr)),
        ("links", obj(vec![("closingIssues", nodes_of(&pr, "closingIssuesReferences"))])),
        ("capabilities", capabilities()),
    ]);
    let (references, reference_counts) =
        refs::resolve(&repo, gh, "pr", &value).unwrap_or_else(|_| refs::empty());
    if let Value::Obj(fields) = &mut value {
        fields.push(("references".to_string(), references));
        fields.push(("referenceCounts".to_string(), reference_counts));
    }
    Ok(value)
}

pub fn threads(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    unresolved_only: bool,
    outdated_only: bool,
) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    let slug = repo.slug();
    let query = graphql_threads_query(&repo.owner, &repo.name, number);
    let body = gh::graphql(gh, &query, ".data.repository.pullRequest").map_err(Failure::from)?;
    let pr = parse_pr_json(&body, number, &slug)?;
    let all_value = nodes_of(&pr, "reviewThreads");
    let all = all_value.as_arr().unwrap_or(&[]);
    let unresolved = count_threads(all, "isResolved", false);
    let outdated = count_threads(all, "isOutdated", true);
    let shown = filter_threads(all, unresolved_only, outdated_only);
    let subject = obj(vec![
        ("repo", string(slug.as_str())),
        ("number", num(number)),
        ("url", field(&pr, "url")),
    ]);
    let counts = obj(vec![
        ("total", num(all.len() as u64)),
        ("shown", num(shown.len() as u64)),
        ("unresolved", num(unresolved as u64)),
        ("outdated", num(outdated as u64)),
    ]);
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.threads/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("threads", arr(shown)),
        ("counts", counts),
        ("capabilities", capabilities()),
    ]))
}

pub fn commits(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    let slug = repo.slug();
    let url = format!("repos/{slug}/pulls/{number}/commits?per_page=100");
    let items = rest_array(gh, &url, "commits")?;
    let subject = obj(vec![("repo", string(slug.as_str())), ("number", num(number))]);
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.commits/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("commits", items),
        ("capabilities", capabilities()),
    ]))
}

pub fn checks(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    let slug = repo.slug();
    let query = graphql_checks_query(&repo.owner, &repo.name, number);
    let body = gh::graphql(gh, &query, ".data.repository.pullRequest").map_err(Failure::from)?;
    let pr = parse_pr_json(&body, number, &slug)?;
    let items = checks_nodes(&pr);
    let summary = checks_summary(items.as_arr().unwrap_or(&[]));
    let subject = obj(vec![
        ("repo", string(slug.as_str())),
        ("number", num(number)),
        ("url", field(&pr, "url")),
    ]);
    let summary = obj(vec![
        ("total", num(summary.total)),
        ("pass", num(summary.pass)),
        ("fail", num(summary.fail)),
        ("pending", num(summary.pending)),
        ("other", num(summary.other)),
    ]);
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.checks/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("checks", items),
        ("summary", summary),
        ("capabilities", capabilities()),
    ]))
}

fn graphql_pr_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  id number title body state isDraft url createdAt updatedAt mergedAt closedAt
  author {{ login }}
  labels(first: 50) {{ nodes {{ name color }} }}
  headRefName baseRefName headRefOid baseRefOid
  additions deletions changedFiles
  reviewDecision mergeable mergeStateStatus
  closingIssuesReferences(first: 50) {{ nodes {{ number url repository {{ nameWithOwner }} }} }}
  reviewThreads(first: 100) {{ nodes {{
    id isResolved isOutdated path line originalLine startLine diffSide
    comments(first: 50) {{ nodes {{ id author {{ login }} body createdAt updatedAt url authorAssociation diffHunk path line originalLine commit {{ oid }} replyTo {{ id }} pullRequestReview {{ id state }} }} }}
  }} }}
  statusCheckRollup {{ contexts(first: 100) {{ nodes {{
    __typename
    ... on CheckRun {{ name status conclusion detailsUrl startedAt completedAt }}
    ... on StatusContext {{ context state targetUrl description createdAt }}
  }} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number
    )
}

fn graphql_threads_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  url
  reviewThreads(first: 100) {{ nodes {{
    id isResolved isOutdated path line originalLine startLine diffSide
    comments(first: 50) {{ nodes {{ id author {{ login }} body createdAt updatedAt url authorAssociation diffHunk path line originalLine commit {{ oid }} replyTo {{ id }} pullRequestReview {{ id state }} }} }}
  }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number
    )
}

fn graphql_checks_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  url
  statusCheckRollup {{ contexts(first: 100) {{ nodes {{
    __typename
    ... on CheckRun {{ name status conclusion detailsUrl startedAt completedAt }}
    ... on StatusContext {{ context state targetUrl description createdAt }}
  }} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number
    )
}

fn join<T>(
    handle: std::thread::ScopedJoinHandle<'_, Result<T, Failure>>,
    what: &str,
) -> Result<T, Failure> {
    handle
        .join()
        .unwrap_or_else(|_| Err(Failure::new("internal", format!("the {what} worker panicked"))))
}

fn parse_pr_json(body: &str, number: u64, slug: &str) -> Result<Value, Failure> {
    let value = Value::parse(body)
        .map_err(|error| Failure::new("parse", format!("invalid JSON from gh: {error}")))?;
    if value.is_null() {
        return Err(Failure::new(
            "not_a_pull_request",
            format!("Number {number} is not a pull request in {slug}"),
        ));
    }
    Ok(value)
}

fn parse_array(body: &str, what: &str) -> Result<Value, Failure> {
    let value = Value::parse(body)
        .map_err(|error| Failure::new("parse", format!("invalid JSON from gh for {what}: {error}")))?;
    if value.as_arr().is_none() {
        return Err(Failure::new("parse", format!("gh returned a non-array for {what}")));
    }
    Ok(value)
}

fn rest_array(gh: &str, endpoint: &str, what: &str) -> Result<Value, Failure> {
    let body = gh::api_pages(gh, endpoint).map_err(Failure::from)?;
    parse_array(&body, what)
}

fn field(value: &Value, key: &str) -> Value {
    value.get(key).cloned().unwrap_or(Value::Null)
}

fn array_field(value: &Value, key: &str) -> Value {
    match value.get(key).and_then(Value::as_arr) {
        Some(items) => arr(items.to_vec()),
        None => arr(Vec::new()),
    }
}

fn nodes_of(value: &Value, key: &str) -> Value {
    value
        .get(key)
        .map(|container| array_field(container, "nodes"))
        .unwrap_or_else(|| arr(Vec::new()))
}

fn checks_nodes(pr: &Value) -> Value {
    match pr
        .get("statusCheckRollup")
        .and_then(|rollup| rollup.get("contexts"))
        .and_then(|contexts| contexts.get("nodes"))
    {
        Some(value) if value.as_arr().is_some() => value.clone(),
        _ => arr(Vec::new()),
    }
}

fn capabilities() -> Value {
    obj(vec![("read", Value::Bool(true)), ("write", Value::Bool(false))])
}

fn count_threads(threads: &[Value], key: &str, expected: bool) -> usize {
    threads.iter().filter(|thread| thread.get_bool(key) == Some(expected)).count()
}

fn filter_threads(threads: &[Value], unresolved_only: bool, outdated_only: bool) -> Vec<Value> {
    threads
        .iter()
        .filter(|thread| {
            let resolved = thread.get_bool("isResolved").unwrap_or(false);
            let outdated = thread.get_bool("isOutdated").unwrap_or(false);
            (!unresolved_only || !resolved) && (!outdated_only || outdated)
        })
        .cloned()
        .collect()
}

#[derive(Default)]
struct CheckSummary {
    total: u64,
    pass: u64,
    fail: u64,
    pending: u64,
    other: u64,
}

fn checks_summary(checks: &[Value]) -> CheckSummary {
    let mut summary = CheckSummary::default();
    for check in checks {
        summary.total += 1;
        match check_bucket(check) {
            "pass" => summary.pass += 1,
            "fail" => summary.fail += 1,
            "pending" => summary.pending += 1,
            _ => summary.other += 1,
        }
    }
    summary
}

fn check_bucket(check: &Value) -> &'static str {
    if check.get_str("__typename") == Some("StatusContext") {
        return token_bucket(check.get_str("state"));
    }
    match check.get_str("conclusion") {
        Some(conclusion) if !conclusion.is_empty() => token_bucket(Some(conclusion)),
        _ => token_bucket(check.get_str("status")),
    }
}

fn token_bucket(token: Option<&str>) -> &'static str {
    match token.unwrap_or("").to_ascii_uppercase().as_str() {
        "SUCCESS" | "PASS" | "PASSED" => "pass",
        "FAILURE" | "FAIL" | "FAILED" | "ERROR" | "TIMED_OUT" | "ACTION_REQUIRED"
        | "STARTUP_FAILURE" => "fail",
        "PENDING" | "EXPECTED" | "IN_PROGRESS" | "QUEUED" | "WAITING" | "REQUESTED" => "pending",
        _ => "other",
    }
}

pub fn render_show_md(v: &Value) -> String {
    let subject = v.get("subject").unwrap_or(v);
    let number = or_question(&scalar_text(subject, "number"));
    let title = subject.get_str("title").unwrap_or("(untitled)");
    let state = subject.get_str("state").unwrap_or("UNKNOWN");
    let draft = if subject.get_bool("isDraft").unwrap_or(false) { " (draft)" } else { "" };
    let maintainer = v.get("maintainer");
    let text = |key: &str, fallback: &'static str| {
        maintainer.and_then(|value| value.get_str(key)).unwrap_or(fallback)
    };
    let count = |key: &str| maintainer.and_then(|value| value.get_u64(key)).unwrap_or(0);
    let mut out = format!(
        "# {title} (#{number})\n\n\
         - state: {state}{draft}; author: {}; branches: {} -> {}\n\
         - review: {}; mergeable: {}; diff: +{} -{} ({} files)\n\
         - url: {}\n",
        subject.get_str("author").unwrap_or("unknown"),
        text("headRefName", "?"),
        text("baseRefName", "?"),
        text("reviewDecision", "NONE"),
        text("mergeable", "UNKNOWN"),
        count("additions"),
        count("deletions"),
        count("changedFiles"),
        subject.get_str("url").unwrap_or("")
    );
    let labels: Vec<&str> = subject
        .get("labels")
        .and_then(Value::as_arr)
        .unwrap_or(&[])
        .iter()
        .filter_map(|label| label.get_str("name").or_else(|| label.as_str()))
        .collect();
    if !labels.is_empty() {
        out.push_str(&format!("- labels: {}\n", labels.join(", ")));
    }

    let conversation = v.get("conversation");
    let comments = conversation.map(|c| array_at(c, "comments")).unwrap_or(&[]);
    let reviews = conversation.map(|c| array_at(c, "reviews")).unwrap_or(&[]);
    let threads = array_at(v, "threads");
    let unresolved: Vec<&Value> = threads
        .iter()
        .filter(|thread| !thread.get_bool("isResolved").unwrap_or(false))
        .collect();
    let summary = checks_summary(array_at(v, "checks"));
    out.push_str(&format!(
        "\n## Counts\n- comments: {}; reviews: {}; threads: {} ({} unresolved); commits: {}; files: {}\n\
         - checks: {} total ({} pass, {} fail, {} pending, {} other)\n",
        comments.len(),
        reviews.len(),
        threads.len(),
        unresolved.len(),
        array_at(v, "commits").len(),
        array_at(v, "files").len(),
        summary.total,
        summary.pass,
        summary.fail,
        summary.pending,
        summary.other
    ));
    if !unresolved.is_empty() {
        out.push_str("\n## Unresolved threads\n");
        for thread in unresolved {
            let thread_comments = nodes_at(thread, "comments");
            let (author, body) = match thread_comments.first() {
                Some(comment) => (login_of(comment), comment.get_str("body").unwrap_or("")),
                None => (
                    thread.get_str("author").unwrap_or("unknown"),
                    thread.get_str("body").unwrap_or(""),
                ),
            };
            out.push_str(&format!(
                "- {} — {author}: {}\n",
                thread_location(thread),
                excerpt(body, 200)
            ));
        }
    }
    if !comments.is_empty() {
        out.push_str("\n## Latest comments\n");
        for comment in &comments[comments.len().saturating_sub(3)..] {
            out.push_str(&format!(
                "- {}: {}\n",
                login_of(comment),
                excerpt(comment.get_str("body").unwrap_or(""), 200)
            ));
        }
    }
    let issues = v
        .get("links")
        .map(|links| array_at(links, "closingIssues"))
        .unwrap_or(&[]);
    if !issues.is_empty() {
        out.push_str("\n## Closing issues\n");
        for issue in issues {
            let issue_number = scalar_text(issue, "number");
            let repo_name = issue
                .get("repository")
                .and_then(|repository| repository.get_str("nameWithOwner"))
                .unwrap_or("");
            let label = if repo_name.is_empty() || issue_number.is_empty() {
                format!("#{issue_number}")
            } else {
                format!("{repo_name}#{issue_number}")
            };
            let url = issue.get_str("url").unwrap_or("");
            if url.is_empty() {
                out.push_str(&format!("- {label}\n"));
            } else {
                out.push_str(&format!("- {label} {url}\n"));
            }
        }
    }
    out
}

pub fn render_threads_md(v: &Value) -> String {
    let subject = v.get("subject").unwrap_or(v);
    let number = or_question(&scalar_text(subject, "number"));
    let mut out = header(
        subject.get_str("repo").unwrap_or(""),
        &format!("PR #{number} review threads"),
    );
    if let Some(url) = subject.get_str("url").filter(|url| !url.is_empty()) {
        out.push_str(&format!("- url: {url}\n"));
    }
    if let Some(counts) = v.get("counts") {
        out.push_str(&format!(
            "- threads: {} shown of {} total ({} unresolved, {} outdated)\n",
            scalar_text(counts, "shown"),
            scalar_text(counts, "total"),
            scalar_text(counts, "unresolved"),
            scalar_text(counts, "outdated")
        ));
    }
    let threads = array_at(v, "threads");
    if threads.is_empty() {
        out.push_str("\nNo threads.\n");
        return out;
    }
    out.push('\n');
    for thread in threads {
        let status = if thread.get_bool("isOutdated").unwrap_or(false) {
            "outdated"
        } else if thread.get_bool("isResolved").unwrap_or(false) {
            "resolved"
        } else {
            "unresolved"
        };
        out.push_str(&format!("- [{status}] {}\n", thread_location(thread)));
        for comment in nodes_at(thread, "comments") {
            out.push_str(&format!(
                "  - {}: {}\n",
                login_of(comment),
                excerpt(comment.get_str("body").unwrap_or(""), 200)
            ));
        }
    }
    out
}

pub fn render_commits_md(v: &Value) -> String {
    let subject = v.get("subject").unwrap_or(v);
    let number = or_question(&scalar_text(subject, "number"));
    let commits = array_at(v, "commits");
    let mut out = header(
        subject.get_str("repo").unwrap_or(""),
        &format!("PR #{number} commits ({})", commits.len()),
    );
    if commits.is_empty() {
        out.push_str("\nNo commits.\n");
        return out;
    }
    out.push('\n');
    for commit in commits {
        let sha = commit.get_str("sha").or_else(|| commit.get_str("oid")).unwrap_or("");
        let short: String = sha.chars().take(7).collect();
        let short = if short.is_empty() { "???????".to_string() } else { short };
        let inner = commit.get("commit");
        let message = inner
            .and_then(|commit| commit.get_str("message"))
            .or_else(|| commit.get_str("message"))
            .or_else(|| commit.get_str("messageHeadline"))
            .unwrap_or("");
        let headline = message
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("(no message)");
        let author = inner
            .and_then(|commit| commit.get("author"))
            .and_then(|author| author.get_str("name"))
            .or_else(|| commit.get("author").and_then(|author| author.get_str("login")))
            .or_else(|| commit.get("author").and_then(Value::as_str))
            .unwrap_or("unknown");
        let date = inner
            .and_then(|commit| commit.get("author"))
            .and_then(|author| author.get_str("date"))
            .unwrap_or("");
        out.push_str(&format!("- {short} {headline} — {author}"));
        if !date.is_empty() {
            out.push(' ');
            out.push_str(date);
        }
        out.push('\n');
    }
    out
}

pub fn render_checks_md(v: &Value) -> String {
    let subject = v.get("subject").unwrap_or(v);
    let number = or_question(&scalar_text(subject, "number"));
    let checks = array_at(v, "checks");
    let summary = checks_summary(checks);
    let mut out = header("", &format!("PR #{number} checks ({})", checks.len()));
    if let Some(url) = subject.get_str("url").filter(|url| !url.is_empty()) {
        out.push_str(&format!("- url: {url}\n"));
    }
    out.push_str(&format!(
        "- summary: {} total, {} pass, {} fail, {} pending, {} other\n",
        summary.total, summary.pass, summary.fail, summary.pending, summary.other
    ));
    if checks.is_empty() {
        out.push_str("\nNo checks.\n");
        return out;
    }
    out.push('\n');
    for check in checks {
        let name = check.get_str("name").or_else(|| check.get_str("context")).unwrap_or("(unnamed)");
        out.push_str(&format!("- [{}] {name}", check_bucket(check)));
        if let Some(status) = check.get_str("status").filter(|text| !text.is_empty()) {
            out.push(' ');
            out.push_str(status);
        }
        let detail = check
            .get_str("conclusion")
            .filter(|text| !text.is_empty())
            .or_else(|| check.get_str("state"));
        if let Some(detail) = detail.filter(|text| !text.is_empty()) {
            out.push(' ');
            out.push_str(detail);
        }
        out.push('\n');
    }
    out
}

fn header(repo_name: &str, title: &str) -> String {
    if repo_name.is_empty() {
        format!("# {title}\n")
    } else {
        format!("# {repo_name} {title}\n")
    }
}

fn or_question(text: &str) -> String {
    if text.is_empty() { "?".to_string() } else { text.to_string() }
}

fn scalar_text(value: &Value, key: &str) -> String {
    match value.get(key) {
        Some(Value::Str(text)) | Some(Value::Num(text)) => text.clone(),
        Some(Value::Bool(flag)) => flag.to_string(),
        _ => String::new(),
    }
}

fn array_at<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_arr).unwrap_or(&[])
}

fn nodes_at<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(|container| container.get("nodes")).and_then(Value::as_arr).unwrap_or(&[])
}

fn thread_location(thread: &Value) -> String {
    let path = thread.get_str("path").unwrap_or("(unknown)");
    let line = scalar_text(thread, "line");
    if line.is_empty() { path.to_string() } else { format!("{path}:{line}") }
}

fn login_of(value: &Value) -> &str {
    if let Some(login) = value.get_str("login") {
        return login;
    }
    if let Some(author) = value.get("author") {
        if let Some(login) = author.get_str("login") {
            return login;
        }
        if let Some(login) = author.as_str() {
            return login;
        }
    }
    value.get("user").and_then(|user| user.get_str("login")).unwrap_or("unknown")
}

fn excerpt(text: &str, max: usize) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= max {
        return collapsed;
    }
    let mut out: String = collapsed.chars().take(max.saturating_sub(3)).collect();
    out.push_str("...");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const THREADS_JSON: &str = r#"[
      {"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"nodes":[{"author":{"login":"ada"},"body":"first thread"}]}},
      {"id":"t2","isResolved":true,"isOutdated":false,"path":"src/b.rs","line":20,"comments":{"nodes":[{"author":{"login":"bob"},"body":"second thread"}]}},
      {"id":"t3","isResolved":false,"isOutdated":true,"path":"src/c.rs","line":30,"comments":{"nodes":[]}}
    ]"#;

    fn parsed(text: &str) -> Value { Value::parse(text).unwrap() }

    #[test]
    fn queries_escape_owner_and_repo() {
        let pr = graphql_pr_query("ada\"x", "re\\po", 12);
        assert!(pr.contains(r#"owner: "ada\"x""#));
        assert!(pr.contains(r#"name: "re\\po""#));
        assert!(pr.contains("pullRequest(number: 12)"));
        assert!(pr.contains("reviewThreads(first: 100)"));
        assert!(pr.contains("closingIssuesReferences"));
        assert!(pr.contains("statusCheckRollup"));
        let threads = graphql_threads_query("a\"b", "c\\d", 7);
        assert!(threads.contains(r#"owner: "a\"b""#));
        assert!(threads.contains(r#"name: "c\\d""#));
        assert!(threads.contains("pullRequest(number: 7)"));
        assert!(!threads.contains("statusCheckRollup"));
        let checks = graphql_checks_query("ada", "herdr", 3);
        assert!(checks.contains("CheckRun") && checks.contains("StatusContext"));
    }

    #[test]
    fn filter_threads_applies_flags() {
        let value = parsed(THREADS_JSON);
        let all = value.as_arr().unwrap();
        assert_eq!(filter_threads(all, false, false).len(), 3);
        assert_eq!(filter_threads(all, true, false).len(), 2);
        assert_eq!(filter_threads(all, false, true).len(), 1);
        let both = filter_threads(all, true, true);
        assert_eq!(both.len(), 1);
        assert_eq!(both[0].get_str("path"), Some("src/c.rs"));
        assert_eq!(count_threads(all, "isResolved", false), 2);
        assert_eq!(count_threads(all, "isOutdated", true), 1);
    }

    #[test]
    fn null_pull_request_is_typed_failure() {
        let failure = parse_pr_json("null", 7, "ada/herdr").unwrap_err();
        assert_eq!(failure.kind, "not_a_pull_request");
        assert_eq!(failure.message, "Number 7 is not a pull request in ada/herdr");
    }

    #[test]
    fn excerpt_collapses_and_truncates() {
        let cut = excerpt(&"word ".repeat(100), 200);
        assert!(cut.chars().count() <= 200);
        assert!(cut.ends_with("..."));
    }

    const SHOW_JSON: &str = r#"{
      "schemaVersion":"flints.pr/v1","kind":"pr",
      "subject":{"repo":"ada/herdr","number":12,"url":"https://github.com/ada/herdr/pull/12","title":"Fix bug","state":"OPEN","isDraft":false,"author":"ada","labels":[{"name":"bug","color":"ff0000"}],"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"},
      "workspace":{"root":"/tmp/herdr-flints","owner":"ada","repo":"herdr"},
      "maintainer":{"reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"fix/threads","baseRefName":"main","headRefOid":"abc","baseRefOid":"def","additions":14,"deletions":3,"changedFiles":2},
      "conversation":{"comments":[{"user":{"login":"ada"},"body":"old one"},{"user":{"login":"bob"},"body":"please rebase"},{"user":{"login":"ada"},"body":"done"},{"user":{"login":"bob"},"body":"ship it"}],"reviews":[{"user":{"login":"ada"},"state":"APPROVED"}]},
      "threads":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"nodes":[{"author":{"login":"ada"},"body":"first thread"}]}},{"id":"t2","isResolved":true,"isOutdated":false,"path":"src/b.rs","line":20,"comments":{"nodes":[{"author":{"login":"bob"},"body":"second thread"}]}}],
      "commits":[{"sha":"1234567890abcdef"}],"files":[{"filename":"src/a.rs"}],
      "checks":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"}],
      "links":{"closingIssues":[{"number":9,"url":"https://github.com/ada/herdr/issues/9","repository":{"nameWithOwner":"ada/herdr"}}]},
      "capabilities":{"read":true,"write":false}
    }"#;

    #[test]
    fn render_show_md_summarizes_the_pull_request() {
        let md = render_show_md(&parsed(SHOW_JSON));
        assert!(md.starts_with("# Fix bug (#12)"));
        assert!(md.contains("OPEN") && md.contains("fix/threads -> main"));
        assert!(md.contains("APPROVED") && md.contains("+14 -3"));
        assert!(md.contains("labels: bug"));
        assert!(md.contains("comments: 4"));
        assert!(md.contains("threads: 2 (1 unresolved)"));
        assert!(md.contains("- src/a.rs:10 — ada: first thread"));
        assert!(!md.contains("src/b.rs:20 —"));
        assert!(md.contains("Latest comments") && !md.contains("old one"));
        assert!(md.contains("please rebase"));
        assert!(md.contains("https://github.com/ada/herdr/pull/12"));
        assert!(md.contains("ada/herdr#9") && md.contains("1 pass"));
    }

    #[test]
    fn render_threads_md_lists_thread_states() {
        let value = parsed(&format!(
            r#"{{"schemaVersion":"flints.pr.threads/v1","kind":"pr","subject":{{"repo":"ada/herdr","number":12,"url":"https://github.com/ada/herdr/pull/12"}},"threads":{THREADS_JSON},"counts":{{"total":3,"shown":3,"unresolved":2,"outdated":1}}}}"#
        ));
        let md = render_threads_md(&value);
        assert!(md.contains("PR #12 review threads"));
        assert!(md.contains("- [unresolved] src/a.rs:10"));
        assert!(md.contains("- [resolved] src/b.rs:20"));
        assert!(md.contains("- [outdated] src/c.rs:30"));
        assert!(md.contains("ada: first thread"));
    }

    #[test]
    fn render_commits_md_uses_rest_commit_fields() {
        let value = parsed(r#"{"subject":{"repo":"ada/herdr","number":12},"commits":[
          {"sha":"1234567890abcdef","commit":{"message":"Fix the thing\n\nbody text","author":{"name":"Ada Lovelace","date":"2026-01-01T00:00:00Z"}},"author":{"login":"ada"}},
          {"sha":"abcdef1234567890","commit":{"message":"Second commit","author":{"date":"2026-01-02T00:00:00Z"}},"author":{"login":"bob"}}]}"#);
        let md = render_commits_md(&value);
        assert!(md.contains("- 1234567 Fix the thing — Ada Lovelace 2026-01-01T00:00:00Z"));
        assert!(md.contains("- abcdef1 Second commit — bob 2026-01-02T00:00:00Z"));
        assert!(!md.contains("body text"));
    }

    #[test]
    fn render_checks_md_classifies_checks() {
        let value = parsed(r#"{"subject":{"repo":"ada/herdr","number":12,"url":"https://github.com/ada/herdr/pull/12"},"checks":[
          {"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"},
          {"__typename":"CheckRun","name":"test","status":"IN_PROGRESS","conclusion":null},
          {"__typename":"StatusContext","context":"deploy","state":"FAILURE"},
          {"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"NEUTRAL"}]}"#);
        let md = render_checks_md(&value);
        assert!(md.contains("- [pass] build COMPLETED SUCCESS"));
        assert!(md.contains("- [pending] test IN_PROGRESS"));
        assert!(md.contains("- [fail] deploy FAILURE"));
        assert!(md.contains("- [other] lint COMPLETED NEUTRAL"));
        assert!(md.contains("4 total, 1 pass, 1 fail, 1 pending, 1 other"));
    }

    #[test]
    fn renderers_survive_missing_fields() {
        let empty = parsed("{}");
        assert!(!render_show_md(&empty).is_empty());
        assert!(!render_threads_md(&empty).is_empty());
        assert!(!render_commits_md(&empty).is_empty());
        assert!(!render_checks_md(&empty).is_empty());
    }
}

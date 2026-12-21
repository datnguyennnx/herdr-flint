use crate::features::pr::diff;
use crate::features::problem::refs;
use crate::gh;
use crate::json::escape;
use crate::jsonval::{arr, number as num, obj, opt_str, string, Value};
use crate::repo::{self, Failure, Repo};
use std::path::Path;

const MAX_PAGES: usize = 3;
const BODY_MAX_CHARS: usize = 20_000;
const THREAD_NODES: &str = r#"nodes {
    id isResolved isOutdated path line originalLine startLine diffSide
    comments(first: 50) { pageInfo { hasNextPage endCursor } nodes { id author { login } body createdAt updatedAt url authorAssociation diffHunk path line originalLine commit { oid } replyTo { id } pullRequestReview { id state } } }
  }"#;
const CHECK_NODES: &str = r#"nodes {
    __typename
    ... on CheckRun { name status conclusion detailsUrl startedAt completedAt }
    ... on StatusContext { context state targetUrl description createdAt }
  }"#;

pub fn snapshot(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    snapshot_for(&repo, gh, number)
}

fn snapshot_for(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    let slug = repo.slug();
    let query = graphql_pr_query(&repo.owner, &repo.name, number);
    let body = gh::graphql(gh, &query, ".data.repository.pullRequest").map_err(Failure::from)?;
    let pr = parse_pr_json(&body, number, &slug)?;

    let mut warnings: Vec<String> = Vec::new();
    let (labels_result, closing_result, threads_result, checks_result) =
        std::thread::scope(|scope| {
            let labels = scope.spawn(|| {
                let mut warnings = Vec::new();
                let (nodes, meta) = paginate_connection(
                    pr.get("labels").cloned(),
                    gh,
                    "labels",
                    &mut warnings,
                    |cursor| {
                        (
                            labels_page_query(&repo.owner, &repo.name, number, cursor),
                            ".data.repository.pullRequest.labels".to_string(),
                        )
                    },
                );
                Ok::<_, Failure>((nodes, meta, warnings))
            });
            let closing = scope.spawn(|| {
                let mut warnings = Vec::new();
                let (nodes, meta) = paginate_connection(
                    pr.get("closingIssuesReferences").cloned(),
                    gh,
                    "closing issues",
                    &mut warnings,
                    |cursor| {
                        (
                            closing_issues_page_query(&repo.owner, &repo.name, number, cursor),
                            ".data.repository.pullRequest.closingIssuesReferences".to_string(),
                        )
                    },
                );
                Ok::<_, Failure>((nodes, meta, warnings))
            });
            let threads = scope.spawn(|| {
                let mut warnings = Vec::new();
                let (nodes, meta) = paginate_connection(
                    pr.get("reviewThreads").cloned(),
                    gh,
                    "review threads",
                    &mut warnings,
                    |cursor| {
                        (
                            review_threads_page_query(&repo.owner, &repo.name, number, cursor),
                            ".data.repository.pullRequest.reviewThreads".to_string(),
                        )
                    },
                );
                Ok::<_, Failure>((nodes, meta, warnings))
            });
            let checks = scope.spawn(|| {
                let mut warnings = Vec::new();
                let (nodes, meta) = paginate_connection(
                    pr.get("statusCheckRollup")
                        .and_then(|rollup| rollup.get("contexts"))
                        .cloned(),
                    gh,
                    "checks",
                    &mut warnings,
                    |cursor| {
                        (
                            checks_page_query(&repo.owner, &repo.name, number, cursor),
                            ".data.repository.pullRequest.statusCheckRollup.contexts".to_string(),
                        )
                    },
                );
                Ok::<_, Failure>((nodes, meta, warnings))
            });
            (
                join(labels, "labels"),
                join(closing, "closing issues"),
                join(threads, "review threads"),
                join(checks, "checks"),
            )
        });
    let (labels_nodes, labels_meta, labels_warnings) = labels_result?;
    warnings.extend(labels_warnings);
    let (closing_nodes, closing_meta, closing_warnings) = closing_result?;
    warnings.extend(closing_warnings);
    let (mut thread_nodes, threads_meta, threads_warnings) = threads_result?;
    warnings.extend(threads_warnings);
    let comments_meta = paginate_thread_comments(gh, &mut thread_nodes, &mut warnings);
    let (check_nodes, checks_meta, checks_warnings) = checks_result?;
    warnings.extend(checks_warnings);

    let comments_url = format!("repos/{slug}/issues/{number}/comments?per_page=100");
    let reviews_url = format!("repos/{slug}/pulls/{number}/reviews?per_page=100");
    let commits_url = format!("repos/{slug}/pulls/{number}/commits?per_page=100");
    let timeline_url = format!("repos/{slug}/issues/{number}/timeline?per_page=100");
    let (comments_result, reviews_result, commits_result, files_result, timeline_result) =
        std::thread::scope(|scope| {
            let comments = scope.spawn(|| rest_array(gh, &comments_url, "comments"));
            let reviews = scope.spawn(|| rest_array(gh, &reviews_url, "reviews"));
            let commits = scope.spawn(|| rest_array(gh, &commits_url, "commits"));
            let files = scope.spawn(|| diff::files_summary(repo, gh, number));
            let timeline = scope.spawn(|| gh::api_pages(gh, &timeline_url).map_err(Failure::from));
            (
                join(comments, "comments"),
                join(reviews, "reviews"),
                join(commits, "commits"),
                join(files, "files"),
                join(timeline, "timeline"),
            )
        });
    let comments = optional_value(comments_result, "comments", &mut warnings);
    let reviews = optional_value(reviews_result, "reviews", &mut warnings);
    let commits_value = optional_value(commits_result, "commits", &mut warnings);
    let files = optional_value(files_result, "files", &mut warnings);

    let subject = obj(vec![
        ("repo", string(slug.as_str())),
        ("number", num(number)),
        ("url", field(&pr, "url")),
        ("title", field(&pr, "title")),
        ("body", field(&pr, "body")),
        ("state", field(&pr, "state")),
        ("isDraft", field(&pr, "isDraft")),
        (
            "author",
            opt_str(pr.get("author").and_then(|a| a.get_str("login"))),
        ),
        ("labels", arr(labels_nodes)),
        ("createdAt", field(&pr, "createdAt")),
        ("updatedAt", field(&pr, "updatedAt")),
    ]);
    let workspace = obj(vec![
        ("root", string(repo.root.as_str())),
        ("owner", string(repo.owner.as_str())),
        ("repo", string(repo.name.as_str())),
    ]);
    let maintainer = obj([
        "reviewDecision",
        "mergeable",
        "mergeStateStatus",
        "headRefName",
        "baseRefName",
        "headRefOid",
        "baseRefOid",
        "additions",
        "deletions",
        "changedFiles",
    ]
    .into_iter()
    .map(|key| (key, field(&pr, key)))
    .collect());
    let truncated = labels_meta.has_more
        || closing_meta.has_more
        || threads_meta.has_more
        || comments_meta.has_more
        || checks_meta.has_more;
    let pagination = obj(vec![
        ("labels", labels_meta.json()),
        ("closingIssues", closing_meta.json()),
        ("reviewThreads", threads_meta.json()),
        ("threadComments", comments_meta.json()),
        ("checks", checks_meta.json()),
        ("truncated", Value::Bool(truncated)),
    ]);
    let mut value = obj(vec![
        ("schemaVersion", string("flints.pr/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("workspace", workspace),
        ("maintainer", maintainer),
        (
            "conversation",
            obj(vec![("comments", comments), ("reviews", reviews)]),
        ),
        ("threads", arr(thread_nodes)),
        ("commits", commits_value),
        ("files", files),
        ("checks", arr(check_nodes)),
        ("links", obj(vec![("closingIssues", arr(closing_nodes))])),
        ("pagination", pagination),
        ("truncated", Value::Bool(truncated)),
        ("capabilities", capabilities()),
    ]);
    let (references, reference_counts) =
        match refs::resolve_with_timeline(repo, gh, "pr", &value, Some(timeline_result)) {
            Ok(pair) => pair,
            Err(failure) => {
                warnings.push(format!("references unavailable: {}", failure.message));
                refs::empty()
            }
        };
    if let Value::Obj(fields) = &mut value {
        fields.push(("references".to_string(), references));
        fields.push(("referenceCounts".to_string(), reference_counts));
        fields.push(("warnings".to_string(), warnings_json(&warnings)));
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
    let mut warnings = Vec::new();
    let (mut thread_nodes, threads_meta) = paginate_connection(
        pr.get("reviewThreads").cloned(),
        gh,
        "review threads",
        &mut warnings,
        |cursor| {
            (
                review_threads_page_query(&repo.owner, &repo.name, number, cursor),
                ".data.repository.pullRequest.reviewThreads".to_string(),
            )
        },
    );
    let comments_meta = paginate_thread_comments(gh, &mut thread_nodes, &mut warnings);
    let all_value = arr(thread_nodes);
    let all = all_value.as_arr().unwrap_or(&[]);
    let unresolved = count_threads(all, "isResolved", false);
    let outdated = count_threads(all, "isOutdated", true);
    let shown = filter_threads(all, unresolved_only, outdated_only);
    let truncated = threads_meta.has_more || comments_meta.has_more;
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
        ("pages", num(threads_meta.pages as u64)),
        ("hasMore", Value::Bool(truncated)),
        ("truncated", Value::Bool(truncated)),
    ]);
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.threads/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("threads", arr(shown)),
        ("counts", counts),
        ("warnings", warnings_json(&warnings)),
        ("capabilities", capabilities()),
    ]))
}

pub fn commits(repo_dir: &Path, gh: &str, number: u64) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    let slug = repo.slug();
    let url = format!("repos/{slug}/pulls/{number}/commits?per_page=100");
    let items = rest_array(gh, &url, "commits")?;
    let subject = obj(vec![
        ("repo", string(slug.as_str())),
        ("number", num(number)),
    ]);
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
    let mut warnings = Vec::new();
    let (check_nodes, meta) = paginate_connection(
        pr.get("statusCheckRollup")
            .and_then(|rollup| rollup.get("contexts"))
            .cloned(),
        gh,
        "checks",
        &mut warnings,
        |cursor| {
            (
                checks_page_query(&repo.owner, &repo.name, number, cursor),
                ".data.repository.pullRequest.statusCheckRollup.contexts".to_string(),
            )
        },
    );
    let items = arr(check_nodes);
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
        ("pages", num(meta.pages as u64)),
        ("hasMore", Value::Bool(meta.has_more)),
        ("truncated", Value::Bool(meta.has_more)),
    ]);
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.checks/v1")),
        ("kind", string("pr")),
        ("subject", subject),
        ("checks", items),
        ("summary", summary),
        ("warnings", warnings_json(&warnings)),
        ("capabilities", capabilities()),
    ]))
}

fn graphql_pr_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  id number title body state isDraft url createdAt updatedAt mergedAt closedAt
  author {{ login }}
  labels(first: 50) {{ pageInfo {{ hasNextPage endCursor }} nodes {{ name color }} }}
  headRefName baseRefName headRefOid baseRefOid
  additions deletions changedFiles
  reviewDecision mergeable mergeStateStatus
  closingIssuesReferences(first: 50) {{ pageInfo {{ hasNextPage endCursor }} nodes {{ number url repository {{ nameWithOwner }} }} }}
  reviewThreads(first: 100) {{ pageInfo {{ hasNextPage endCursor }} {threads} }}
  statusCheckRollup {{ contexts(first: 100) {{ pageInfo {{ hasNextPage endCursor }} {checks} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        threads = THREAD_NODES,
        checks = CHECK_NODES
    )
}

fn graphql_threads_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  url
  reviewThreads(first: 100) {{ pageInfo {{ hasNextPage endCursor }} {threads} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        threads = THREAD_NODES
    )
}

fn graphql_checks_query(owner: &str, name: &str, number: u64) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  url
  statusCheckRollup {{ contexts(first: 100) {{ pageInfo {{ hasNextPage endCursor }} {checks} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        checks = CHECK_NODES
    )
}

fn labels_page_query(owner: &str, name: &str, number: u64, after: &str) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  labels(first: 50, after: "{after}") {{ pageInfo {{ hasNextPage endCursor }} nodes {{ name color }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        after = escape(after)
    )
}

fn closing_issues_page_query(owner: &str, name: &str, number: u64, after: &str) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  closingIssuesReferences(first: 50, after: "{after}") {{ pageInfo {{ hasNextPage endCursor }} nodes {{ number url repository {{ nameWithOwner }} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        after = escape(after)
    )
}

fn review_threads_page_query(owner: &str, name: &str, number: u64, after: &str) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  reviewThreads(first: 100, after: "{after}") {{ pageInfo {{ hasNextPage endCursor }} {threads} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        after = escape(after),
        threads = THREAD_NODES
    )
}

fn checks_page_query(owner: &str, name: &str, number: u64, after: &str) -> String {
    format!(
        r#"query {{ repository(owner: "{owner}", name: "{name}") {{ pullRequest(number: {number}) {{
  statusCheckRollup {{ contexts(first: 100, after: "{after}") {{ pageInfo {{ hasNextPage endCursor }} {checks} }} }}
}} }} }}"#,
        owner = escape(owner),
        name = escape(name),
        number = number,
        after = escape(after),
        checks = CHECK_NODES
    )
}

fn thread_comments_page_query(thread_id: &str, after: &str) -> String {
    format!(
        r#"query {{ node(id: "{id}") {{ ... on PullRequestReviewThread {{
  comments(first: 50, after: "{after}") {{ pageInfo {{ hasNextPage endCursor }} nodes {{ id author {{ login }} body createdAt updatedAt url authorAssociation diffHunk path line originalLine commit {{ oid }} replyTo {{ id }} pullRequestReview {{ id state }} }} }}
}} }} }}"#,
        id = escape(thread_id),
        after = escape(after)
    )
}

#[derive(Clone, Copy, Default)]
struct PageMeta {
    pages: usize,
    has_more: bool,
}

impl PageMeta {
    fn json(self) -> Value {
        obj(vec![
            ("pages", num(self.pages as u64)),
            ("hasMore", Value::Bool(self.has_more)),
            ("truncated", Value::Bool(self.has_more)),
        ])
    }
}

fn page_info(container: &Value) -> (bool, Option<String>) {
    let Some(info) = container.get("pageInfo") else {
        return (false, None);
    };
    let more = info.get_bool("hasNextPage").unwrap_or(false);
    let cursor = info
        .get_str("endCursor")
        .filter(|cursor| !cursor.is_empty())
        .map(str::to_string);
    (more, cursor)
}

fn paginate_connection<F>(
    initial: Option<Value>,
    gh: &str,
    what: &str,
    warnings: &mut Vec<String>,
    page_query: F,
) -> (Vec<Value>, PageMeta)
where
    F: Fn(&str) -> (String, String),
{
    let mut nodes = Vec::new();
    let mut meta = PageMeta::default();
    let mut current = initial;
    while let Some(container) = current.take() {
        meta.pages += 1;
        if let Some(items) = container.get("nodes").and_then(Value::as_arr) {
            nodes.extend(items.iter().cloned());
        }
        let (more, cursor) = page_info(&container);
        if !more {
            break;
        }
        if meta.pages >= MAX_PAGES {
            meta.has_more = true;
            warnings.push(format!(
                "{what}: truncated at {MAX_PAGES} pages; more results available"
            ));
            break;
        }
        let Some(cursor) = cursor else {
            meta.has_more = true;
            warnings.push(format!(
                "{what}: hasNextPage is true but endCursor is missing"
            ));
            break;
        };
        let (query, jq) = page_query(&cursor);
        match gh::graphql(gh, &query, &jq)
            .map_err(Failure::from)
            .and_then(|body| {
                Value::parse(&body)
                    .map_err(|error| Failure::new("parse", format!("{what} page: {error}")))
            }) {
            Ok(next) => current = Some(next),
            Err(failure) => {
                meta.has_more = true;
                warnings.push(format!(
                    "{what}: next page unavailable: {}; later results are missing",
                    failure.message
                ));
                break;
            }
        }
    }
    (nodes, meta)
}

struct ThreadCommentsOutcome {
    pages: usize,
    truncated: bool,
    warnings: Vec<String>,
}

fn paginate_thread_comments(
    gh: &str,
    threads: &mut [Value],
    warnings: &mut Vec<String>,
) -> PageMeta {
    let outcomes: Vec<ThreadCommentsOutcome> = std::thread::scope(|scope| {
        let handles: Vec<_> = threads
            .iter_mut()
            .map(|thread| scope.spawn(move || paginate_thread_comment_pages(gh, thread)))
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle.join().unwrap_or(ThreadCommentsOutcome {
                    pages: 0,
                    truncated: false,
                    warnings: Vec::new(),
                })
            })
            .collect()
    });
    let mut meta = PageMeta::default();
    for outcome in outcomes {
        meta.pages = meta.pages.max(outcome.pages);
        meta.has_more |= outcome.truncated;
        warnings.extend(outcome.warnings);
    }
    meta
}

fn paginate_thread_comment_pages(gh: &str, thread: &mut Value) -> ThreadCommentsOutcome {
    let mut outcome = ThreadCommentsOutcome {
        pages: 0,
        truncated: false,
        warnings: Vec::new(),
    };
    let Some(container) = thread.get("comments").cloned() else {
        return outcome;
    };
    let thread_id = thread.get_str("id").unwrap_or("").to_string();
    let mut pages = 1usize;
    outcome.pages = pages;
    let (mut more, mut cursor) = page_info(&container);
    while more {
        if pages >= MAX_PAGES {
            outcome.truncated = true;
            outcome.warnings.push(format!(
                "review thread {thread_id}: comments truncated at {MAX_PAGES} pages; more comments exist"
            ));
            break;
        }
        let Some(after) = cursor.take() else {
            outcome.truncated = true;
            outcome.warnings.push(format!(
                "review thread {thread_id}: comments have more pages but no endCursor"
            ));
            break;
        };
        if thread_id.is_empty() {
            outcome.truncated = true;
            outcome
                .warnings
                .push("review thread without id: later comments unavailable".to_string());
            break;
        }
        let query = thread_comments_page_query(&thread_id, &after);
        match gh::graphql(gh, &query, ".data.node")
            .map_err(Failure::from)
            .and_then(|body| {
                Value::parse(&body).map_err(|error| {
                    Failure::new("parse", format!("review thread comments: {error}"))
                })
            }) {
            Ok(container) => {
                pages += 1;
                outcome.pages = pages;
                if let Some(items) = container.get("nodes").and_then(Value::as_arr) {
                    append_comment_nodes(thread, items);
                }
                let (next_more, next_cursor) = page_info(&container);
                more = next_more;
                cursor = next_cursor;
            }
            Err(failure) => {
                outcome.truncated = true;
                outcome.warnings.push(format!(
                    "review thread {thread_id}: comments unavailable: {}; later comments are missing",
                    failure.message
                ));
                break;
            }
        }
    }
    if outcome.truncated {
        if let Value::Obj(fields) = thread {
            fields.push(("commentsTruncated".to_string(), Value::Bool(true)));
        }
    }
    outcome
}

fn append_comment_nodes(thread: &mut Value, items: &[Value]) {
    let Value::Obj(fields) = thread else {
        return;
    };
    let Some((_, comments)) = fields.iter_mut().find(|(key, _)| key == "comments") else {
        return;
    };
    let Value::Obj(comment_fields) = comments else {
        return;
    };
    let Some((_, nodes)) = comment_fields.iter_mut().find(|(key, _)| key == "nodes") else {
        return;
    };
    let Value::Arr(nodes) = nodes else {
        return;
    };
    nodes.extend(items.iter().cloned());
}

fn optional_value(result: Result<Value, Failure>, what: &str, warnings: &mut Vec<String>) -> Value {
    match result {
        Ok(value) => value,
        Err(failure) => {
            warnings.push(format!("{what} unavailable: {}", failure.message));
            arr(Vec::new())
        }
    }
}

fn warnings_json(warnings: &[String]) -> Value {
    arr(warnings
        .iter()
        .map(|warning| string(warning.as_str()))
        .collect())
}

fn join<T>(
    handle: std::thread::ScopedJoinHandle<'_, Result<T, Failure>>,
    what: &str,
) -> Result<T, Failure> {
    handle.join().unwrap_or_else(|_| {
        Err(Failure::new(
            "internal",
            format!("the {what} worker panicked"),
        ))
    })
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
    let value = Value::parse(body).map_err(|error| {
        Failure::new("parse", format!("invalid JSON from gh for {what}: {error}"))
    })?;
    if value.as_arr().is_none() {
        return Err(Failure::new(
            "parse",
            format!("gh returned a non-array for {what}"),
        ));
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

fn capabilities() -> Value {
    obj(vec![
        ("read", Value::Bool(true)),
        ("write", Value::Bool(false)),
    ])
}

fn count_threads(threads: &[Value], key: &str, expected: bool) -> usize {
    threads
        .iter()
        .filter(|thread| thread.get_bool(key) == Some(expected))
        .count()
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
    let draft = if subject.get_bool("isDraft").unwrap_or(false) {
        " (draft)"
    } else {
        ""
    };
    let maintainer = v.get("maintainer");
    let text = |key: &str, fallback: &'static str| {
        maintainer
            .and_then(|value| value.get_str(key))
            .unwrap_or(fallback)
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
    let body = subject.get_str("body").unwrap_or("").trim();
    if !body.is_empty() {
        out.push_str("\n## Body\n");
        let (shown, truncated) = bound_text(body, BODY_MAX_CHARS);
        out.push_str(&shown);
        out.push('\n');
        if truncated {
            out.push_str(&format!(
                "(body truncated: showing {} of {} characters; use --json for full body)\n",
                BODY_MAX_CHARS,
                body.chars().count()
            ));
        }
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
    let mut truncated: Vec<&str> = Vec::new();
    let mut is_truncated = v.get_bool("truncated").unwrap_or(false);
    if let Some(pagination) = v.get("pagination") {
        is_truncated = is_truncated || pagination.get_bool("truncated").unwrap_or(false);
        truncated = [
            "labels",
            "closingIssues",
            "reviewThreads",
            "threadComments",
            "checks",
        ]
        .into_iter()
        .filter(|key| {
            pagination
                .get(key)
                .and_then(|meta| meta.get_bool("truncated"))
                .unwrap_or(false)
        })
        .collect();
    }
    if is_truncated || !truncated.is_empty() {
        let detail = if truncated.is_empty() {
            "some lists".to_string()
        } else {
            truncated.join(", ")
        };
        out.push_str(&format!(
            "- truncated: {detail} (more results available; counts are lower bounds)\n"
        ));
    }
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
                "- {} — {author}: {}",
                thread_location(thread),
                excerpt(body, 200)
            ));
            if let Some(id) = thread.get_str("id").filter(|id| !id.is_empty()) {
                out.push_str(&format!(" [id: {id}]"));
            }
            if let Some(url) = thread_url(thread).filter(|url| !url.is_empty()) {
                out.push_str(&format!(" ({url})"));
            }
            out.push('\n');
            if let Some(hunk) = thread_diff_hunk(thread).filter(|hunk| !hunk.is_empty()) {
                out.push_str(&format!("  - diffHunk: {}\n", excerpt(hunk, 160)));
            }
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
    if let Some(items) = v.get("warnings").and_then(Value::as_arr) {
        let warnings: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
        if !warnings.is_empty() {
            out.push_str("\n## Warnings\n");
            for warning in warnings {
                out.push_str(&format!("- {warning}\n"));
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
        if counts.get_bool("truncated").unwrap_or(false) {
            out.push_str("- note: thread list truncated; counts may be incomplete\n");
        }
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
        out.push_str(&format!("- [{status}] {}", thread_location(thread)));
        if let Some(id) = thread.get_str("id").filter(|id| !id.is_empty()) {
            out.push_str(&format!(" [id: {id}]"));
        }
        if let Some(url) = thread_url(thread).filter(|url| !url.is_empty()) {
            out.push_str(&format!(" ({url})"));
        }
        out.push('\n');
        if let Some(hunk) = thread_diff_hunk(thread).filter(|hunk| !hunk.is_empty()) {
            out.push_str(&format!("  - diffHunk: {}\n", excerpt(hunk, 160)));
        }
        for comment in nodes_at(thread, "comments") {
            out.push_str(&format!(
                "  - {}: {}",
                login_of(comment),
                excerpt(comment.get_str("body").unwrap_or(""), 200)
            ));
            if let Some(url) = comment.get_str("url").filter(|url| !url.is_empty()) {
                out.push_str(&format!(" ({url})"));
            }
            out.push('\n');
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
        let sha = commit
            .get_str("sha")
            .or_else(|| commit.get_str("oid"))
            .unwrap_or("");
        let short: String = sha.chars().take(7).collect();
        let short = if short.is_empty() {
            "???????".to_string()
        } else {
            short
        };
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
            .or_else(|| {
                commit
                    .get("author")
                    .and_then(|author| author.get_str("login"))
            })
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
    if v.get("summary")
        .and_then(|value| value.get_bool("truncated"))
        .unwrap_or(false)
    {
        out.push_str("- note: check list truncated; summary counts may be incomplete\n");
    }
    if checks.is_empty() {
        out.push_str("\nNo checks.\n");
        return out;
    }
    out.push('\n');
    for check in checks {
        let name = check
            .get_str("name")
            .or_else(|| check.get_str("context"))
            .unwrap_or("(unnamed)");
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
        if let Some(url) = check
            .get_str("detailsUrl")
            .or_else(|| check.get_str("targetUrl"))
            .filter(|url| !url.is_empty())
        {
            out.push_str(&format!(" ({url})"));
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
    if text.is_empty() {
        "?".to_string()
    } else {
        text.to_string()
    }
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
    value
        .get(key)
        .and_then(|container| container.get("nodes"))
        .and_then(Value::as_arr)
        .unwrap_or(&[])
}

fn thread_location(thread: &Value) -> String {
    let path = thread.get_str("path").unwrap_or("(unknown)");
    let line = scalar_text(thread, "line");
    if line.is_empty() {
        path.to_string()
    } else {
        format!("{path}:{line}")
    }
}

fn thread_url(thread: &Value) -> Option<&str> {
    thread.get_str("url").or_else(|| {
        nodes_at(thread, "comments")
            .iter()
            .find_map(|c| c.get_str("url"))
    })
}

fn thread_diff_hunk(thread: &Value) -> Option<&str> {
    thread.get_str("diffHunk").or_else(|| {
        nodes_at(thread, "comments")
            .iter()
            .find_map(|comment| comment.get_str("diffHunk"))
    })
}

fn bound_text(text: &str, max: usize) -> (String, bool) {
    if text.chars().count() <= max {
        (text.to_string(), false)
    } else {
        (text.chars().take(max).collect(), true)
    }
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
    value
        .get("user")
        .and_then(|user| user.get_str("login"))
        .unwrap_or("unknown")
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

    fn parsed(text: &str) -> Value {
        Value::parse(text).unwrap()
    }

    fn gh_script_prelude() -> &'static str {
        r#"#!/bin/sh
dir="$0.barrier"
mkdir -p "$dir"
if [ -f "$dir/sequential" ]; then exit 1; fi
jq=""
query=""
use=""
for arg in "$@"; do
  if [ "$use" = "jq" ]; then jq="$arg"; use=""; continue; fi
  case "$arg" in
    --jq) use="jq" ;;
    query=*) query="$arg" ;;
  esac
done
wait_all() {
  i=0
  while true; do
    missing=0
    for name in "$@"; do
      if [ ! -f "$dir/$name.arrived" ]; then missing=1; fi
    done
    if [ "$missing" = 0 ]; then return 0; fi
    i=$((i+1))
    if [ "$i" -ge 40 ]; then : > "$dir/sequential"; return 1; fi
    sleep 0.05
  done
}
"#
    }

    fn assert_scripts_overlapped(gh: &crate::gh::fake::FakeGh, tags: &[&str]) {
        let barrier = gh.path.with_extension("barrier");
        assert!(
            !barrier.join("sequential").exists(),
            "gh requests ran sequentially: {tags:?}"
        );
        for tag in tags {
            assert!(
                barrier.join(format!("{tag}.arrived")).exists(),
                "{tag} never started"
            );
        }
    }

    fn array_at_path<'a>(value: &'a Value, keys: &[&str]) -> &'a [Value] {
        let mut current = value;
        for key in keys {
            current = current.get(key).unwrap();
        }
        current.as_arr().unwrap()
    }

    fn warnings_of(value: &Value) -> Vec<&str> {
        array_at_path(value, &["warnings"])
            .iter()
            .filter_map(Value::as_str)
            .collect()
    }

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
        assert_eq!(
            failure.message,
            "Number 7 is not a pull request in ada/herdr"
        );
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
        let value = parsed(
            r#"{"subject":{"repo":"ada/herdr","number":12},"commits":[
          {"sha":"1234567890abcdef","commit":{"message":"Fix the thing\n\nbody text","author":{"name":"Ada Lovelace","date":"2026-01-01T00:00:00Z"}},"author":{"login":"ada"}},
          {"sha":"abcdef1234567890","commit":{"message":"Second commit","author":{"date":"2026-01-02T00:00:00Z"}},"author":{"login":"bob"}}]}"#,
        );
        let md = render_commits_md(&value);
        assert!(md.contains("- 1234567 Fix the thing — Ada Lovelace 2026-01-01T00:00:00Z"));
        assert!(md.contains("- abcdef1 Second commit — bob 2026-01-02T00:00:00Z"));
        assert!(!md.contains("body text"));
    }

    #[test]
    fn render_checks_md_classifies_checks() {
        let value = parsed(
            r#"{"subject":{"repo":"ada/herdr","number":12,"url":"https://github.com/ada/herdr/pull/12"},"checks":[
          {"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"},
          {"__typename":"CheckRun","name":"test","status":"IN_PROGRESS","conclusion":null},
          {"__typename":"StatusContext","context":"deploy","state":"FAILURE"},
          {"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"NEUTRAL"}]}"#,
        );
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

    #[test]
    fn pagination_stops_at_the_page_cap_and_reports_truncation() {
        let script = "#!/bin/sh\nprintf '%s' '{\"pageInfo\":{\"hasNextPage\":true,\"endCursor\":\"next\"},\"nodes\":[{\"id\":\"t\"}]}'\n";
        let gh = crate::gh::fake::FakeGh::new("pr-page-cap", script);
        let mut warnings = Vec::new();
        let initial = parsed(
            r#"{"pageInfo":{"hasNextPage":true,"endCursor":"start"},"nodes":[{"id":"t0"}]}"#,
        );
        let (nodes, meta) = paginate_connection(
            Some(initial),
            gh.path.to_str().unwrap(),
            "review threads",
            &mut warnings,
            |_| ("q".to_string(), ".x".to_string()),
        );
        assert_eq!(nodes.len(), MAX_PAGES);
        assert_eq!(meta.pages, MAX_PAGES);
        assert!(meta.has_more);
        assert_eq!(meta.json().get_bool("truncated"), Some(true));
        assert_eq!(meta.json().get_bool("hasMore"), Some(true));
        assert!(warnings.iter().any(|warning| warning.contains("truncated")));
    }

    #[test]
    fn snapshot_paginates_optional_data_and_strips_file_patches() {
        let main = r#"{"url":"https://github.com/ada/herdr/pull/12","title":"Fix","body":"Fixes the crash.","state":"OPEN","isDraft":false,"author":{"login":"ada"},"labels":{"pageInfo":{"hasNextPage":true,"endCursor":"L1"},"nodes":[{"name":"bug","color":"ff0000"}]},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"fix","baseRefName":"main","headRefOid":"abc","baseRefOid":"def","additions":1,"deletions":0,"changedFiles":1,"closingIssuesReferences":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]},"reviewThreads":{"pageInfo":{"hasNextPage":true,"endCursor":"T1"},"nodes":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"pageInfo":{"hasNextPage":true,"endCursor":"C1"},"nodes":[{"id":"c1","author":{"login":"ada"},"body":"first thread","url":"https://github.com/ada/herdr/pull/12#discussion_r1","diffHunk":"@@ -1 +1 @@\n-old\n+new"}]}}]},"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://ci.example/build"}]}}}"#;
        let labels = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"name":"docs","color":"00ff00"}]}"#;
        let threads = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"t2","isResolved":false,"isOutdated":false,"path":"src/b.rs","line":20,"comments":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}]}"#;
        let node = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"c2","author":{"login":"bob"},"body":"reply","diffHunk":"@@ -2 +2 @@\n-x\n+y"}]}"#;
        let files = r#"[{"filename":"src/a.rs","status":"modified","additions":1,"deletions":0,"patch":"@@ -1 +1 @@\n-old\n+new"}]"#;
        let script = format!(
            r#"#!/bin/sh
jq=""
rest=""
use=""
for arg in "$@"; do
  if [ "$use" = "jq" ]; then jq="$arg"; use=""; continue; fi
  case "$arg" in
    --jq) use="jq" ;;
    *files*) rest="files" ;;
    *comments*) rest="comments" ;;
    *reviews*) rest="reviews" ;;
    *commits*) rest="commits" ;;
    *timeline*) rest="timeline" ;;
  esac
done
case "$jq" in
  ".data.repository.pullRequest") printf '%s' '{main}' ;;
  ".data.repository.pullRequest.labels") printf '%s' '{labels}' ;;
  ".data.repository.pullRequest.reviewThreads") printf '%s' '{threads}' ;;
  ".data.node") printf '%s' '{node}' ;;
  "")
    case "$rest" in
      comments) exit 1 ;;
      reviews) printf '%s' '[[{{"user":{{"login":"bob"}},"body":"looks good"}}]]' ;;
      commits) printf '%s' '[[{{"sha":"abc1234"}}]]' ;;
      files) printf '%s' '{files}' ;;
      timeline) printf '%s' '[]' ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
"#
        );
        let gh = crate::gh::fake::FakeGh::new("pr-snapshot-pages", &script);
        let repo = repo::sample();
        let value = snapshot_for(&repo, gh.path.to_str().unwrap(), 12).unwrap();
        let labels = value
            .get("subject")
            .and_then(|subject| subject.get("labels"))
            .and_then(Value::as_arr)
            .unwrap();
        assert_eq!(labels.len(), 2);
        assert_eq!(
            value
                .get("threads")
                .and_then(Value::as_arr)
                .map(|a| a.len()),
            Some(2)
        );
        let thread = &value.get("threads").and_then(Value::as_arr).unwrap()[0];
        assert_eq!(nodes_at(thread, "comments").len(), 2);
        assert_eq!(
            value
                .get("pagination")
                .and_then(|p| p.get("labels"))
                .and_then(|m| m.get_u64("pages")),
            Some(2)
        );
        let threads_meta = value
            .get("pagination")
            .and_then(|p| p.get("reviewThreads"))
            .unwrap();
        assert_eq!(threads_meta.get_u64("pages"), Some(2));
        assert_eq!(threads_meta.get_bool("truncated"), Some(false));
        let comments_meta = value
            .get("pagination")
            .and_then(|p| p.get("threadComments"))
            .unwrap();
        assert_eq!(comments_meta.get_u64("pages"), Some(2));
        assert_eq!(value.get_bool("truncated"), Some(false));
        let files = value.get("files").and_then(Value::as_arr).unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].get("patch").is_none());
        assert_eq!(
            value
                .get("conversation")
                .and_then(|c| c.get("comments"))
                .and_then(Value::as_arr)
                .map(|a| a.len()),
            Some(0)
        );
        assert_eq!(
            value
                .get("conversation")
                .and_then(|c| c.get("reviews"))
                .and_then(Value::as_arr)
                .map(|a| a.len()),
            Some(1)
        );
        assert!(value
            .get("warnings")
            .and_then(Value::as_arr)
            .unwrap()
            .iter()
            .any(|warning| warning
                .as_str()
                .unwrap_or("")
                .contains("comments unavailable")));
        let md = render_show_md(&value);
        assert!(md.contains("## Body") && md.contains("Fixes the crash."));
        assert!(md.contains("[id: t1]"));
        assert!(md.contains("https://github.com/ada/herdr/pull/12#discussion_r1"));
        assert!(md.contains("diffHunk:"));
        assert!(md.contains("comments unavailable"));
    }

    #[test]
    fn snapshot_paginates_connections_in_parallel() {
        let prelude = gh_script_prelude();
        let main = r#"{"url":"https://github.com/ada/herdr/pull/12","title":"Fix","body":"Fixes the crash.","state":"OPEN","isDraft":false,"author":{"login":"ada"},"labels":{"pageInfo":{"hasNextPage":true,"endCursor":"L1"},"nodes":[{"name":"bug","color":"ff0000"}]},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"fix","baseRefName":"main","headRefOid":"abc","baseRefOid":"def","additions":1,"deletions":0,"changedFiles":1,"closingIssuesReferences":{"pageInfo":{"hasNextPage":true,"endCursor":"I1"},"nodes":[]},"reviewThreads":{"pageInfo":{"hasNextPage":true,"endCursor":"T1"},"nodes":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"c1","author":{"login":"ada"},"body":"first thread"}]}}]},"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":true,"endCursor":"C1"},"nodes":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}}}"#;
        let labels_page = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"name":"docs","color":"00ff00"}]}"#;
        let closing_page = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"number":9,"url":"https://github.com/ada/herdr/issues/9","repository":{"nameWithOwner":"ada/herdr"}}]}"#;
        let threads_page = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"t2","isResolved":false,"isOutdated":false,"path":"src/b.rs","line":20,"comments":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}]}"#;
        let checks_page = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"__typename":"CheckRun","name":"test","status":"COMPLETED","conclusion":"SUCCESS"}]}"#;
        let refs_response = r#"{"q0":{"item":{"__typename":"Issue","number":9,"title":"Related","state":"OPEN","stateReason":null,"url":"https://github.com/ada/herdr/issues/9","updatedAt":"2026-01-03T00:00:00Z","author":{"login":"bob"},"labels":{"nodes":[]}}}}"#;
        let rest_reviews = r#"[[{"user":{"login":"bob"},"body":"looks good"}]]"#;
        let rest_commits = r#"[[{"sha":"abc1234"}]]"#;
        let rest_files = r#"[{"filename":"src/a.rs","status":"modified","additions":1,"deletions":0,"patch":"@@ -1 +1 @@\n-old\n+new"}]"#;
        let script = format!(
            r#"{prelude}
case "$jq" in
  ".data.repository.pullRequest") printf '%s' '{main}'; exit 0 ;;
  ".data.repository.pullRequest.labels") tag=labels; body='{labels_page}' ;;
  ".data.repository.pullRequest.closingIssuesReferences") tag=closing; body='{closing_page}' ;;
  ".data.repository.pullRequest.reviewThreads") tag=threads; body='{threads_page}' ;;
  ".data.repository.pullRequest.statusCheckRollup.contexts") tag=checks; body='{checks_page}' ;;
  ".data") printf '%s' '{refs_response}'; exit 0 ;;
  "")
    case "$*" in
      *comments*|*timeline*) body='[]' ;;
      *reviews*) body='{rest_reviews}' ;;
      *commits*) body='{rest_commits}' ;;
      *files*) body='{rest_files}' ;;
      *) exit 1 ;;
    esac
    printf '%s' "$body"
    exit 0 ;;
  *) exit 1 ;;
esac
: > "$dir/$tag.arrived"
wait_all labels closing threads checks || exit 1
printf '%s' "$body"
"#
        );
        let gh = crate::gh::fake::FakeGh::new("pr-parallel-connections", &script);
        let repo = repo::sample();
        let value = snapshot_for(&repo, gh.path.to_str().unwrap(), 12).unwrap();
        assert_scripts_overlapped(&gh, &["labels", "closing", "threads", "checks"]);
        let pagination = value.get("pagination").unwrap();
        for key in ["labels", "closingIssues", "reviewThreads", "checks"] {
            assert_eq!(
                pagination.get(key).and_then(|meta| meta.get_u64("pages")),
                Some(2),
                "{key} pages"
            );
        }
        assert_eq!(array_at_path(&value, &["subject", "labels"]).len(), 2);
        assert_eq!(array_at_path(&value, &["links", "closingIssues"]).len(), 1);
        assert_eq!(array_at_path(&value, &["threads"]).len(), 2);
        assert_eq!(array_at_path(&value, &["checks"]).len(), 2);
        let files = array_at_path(&value, &["files"]);
        assert_eq!(files.len(), 1);
        assert!(files[0].get("patch").is_none());
        assert_eq!(array_at_path(&value, &["conversation", "reviews"]).len(), 1);
        assert!(warnings_of(&value).is_empty());
    }

    #[test]
    fn snapshot_paginates_thread_comments_in_parallel_in_thread_order() {
        let prelude = gh_script_prelude();
        let main = r#"{"url":"https://github.com/ada/herdr/pull/12","title":"Fix","body":"Fixes the crash.","state":"OPEN","isDraft":false,"author":{"login":"ada"},"labels":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"fix","baseRefName":"main","headRefOid":"abc","baseRefOid":"def","additions":1,"deletions":0,"changedFiles":1,"closingIssuesReferences":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]},"reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"pageInfo":{"hasNextPage":true,"endCursor":"C1"},"nodes":[{"id":"c1","author":{"login":"ada"},"body":"one"}]}},{"id":"t2","isResolved":false,"isOutdated":false,"path":"src/b.rs","line":20,"comments":{"pageInfo":{"hasNextPage":true,"endCursor":"C2"},"nodes":[{"id":"c2","author":{"login":"bob"},"body":"two"}]}},{"id":"t3","isResolved":false,"isOutdated":false,"path":"src/c.rs","line":30,"comments":{"pageInfo":{"hasNextPage":true,"endCursor":"C3"},"nodes":[{"id":"c3","author":{"login":"ada"},"body":"three"}]}}]},"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}"#;
        let t2_page = r#"{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"c2b","author":{"login":"bob"},"body":"two more"}]}"#;
        let script = format!(
            r#"{prelude}
if [ "$jq" = ".data.node" ]; then
  case "$query" in
    *'"t1"'*) tag=t1 ;;
    *'"t2"'*) tag=t2 ;;
    *'"t3"'*) tag=t3 ;;
    *) exit 1 ;;
  esac
  : > "$dir/$tag.arrived"
  wait_all t1 t2 t3 || exit 1
  case "$tag" in
    t2) printf '%s' '{t2_page}'; exit 0 ;;
    t3) : > "$dir/t3.done"; echo 't3 page failed' >&2; exit 1 ;;
  esac
  j=0
  while [ ! -f "$dir/t3.done" ]; do
    j=$((j+1))
    if [ "$j" -ge 40 ]; then break; fi
    sleep 0.01
  done
  sleep 0.1
  echo 't1 page failed' >&2
  exit 1
fi
case "$jq" in
  ".data.repository.pullRequest") printf '%s' '{main}'; exit 0 ;;
  "")
    case "$*" in
      *comments*|*reviews*|*commits*|*files*|*timeline*) printf '[]' ;;
      *) exit 1 ;;
    esac
    exit 0 ;;
  *) exit 1 ;;
esac
"#
        );
        let gh = crate::gh::fake::FakeGh::new("pr-parallel-thread-comments", &script);
        let repo = repo::sample();
        let value = snapshot_for(&repo, gh.path.to_str().unwrap(), 12).unwrap();
        assert_scripts_overlapped(&gh, &["t1", "t2", "t3"]);
        let threads = array_at_path(&value, &["threads"]);
        let ids: Vec<&str> = threads.iter().filter_map(|t| t.get_str("id")).collect();
        assert_eq!(ids, vec!["t1", "t2", "t3"]);
        let comment_ids = |thread: &Value| -> Vec<String> {
            nodes_at(thread, "comments")
                .iter()
                .filter_map(|c| c.get_str("id").map(str::to_string))
                .collect()
        };
        assert_eq!(comment_ids(&threads[0]), vec!["c1".to_string()]);
        assert_eq!(comment_ids(&threads[1]), vec!["c2".to_string(), "c2b".to_string()]);
        assert_eq!(comment_ids(&threads[2]), vec!["c3".to_string()]);
        assert_eq!(threads[0].get_bool("commentsTruncated"), Some(true));
        assert_eq!(threads[1].get_bool("commentsTruncated"), None);
        assert_eq!(threads[2].get_bool("commentsTruncated"), Some(true));
        let thread_comments = value
            .get("pagination")
            .and_then(|p| p.get("threadComments"))
            .unwrap();
        assert_eq!(thread_comments.get_u64("pages"), Some(2));
        assert_eq!(thread_comments.get_bool("truncated"), Some(true));
        assert_eq!(value.get_bool("truncated"), Some(true));
        assert_eq!(
            warnings_of(&value),
            vec![
                "review thread t1: comments unavailable: t1 page failed; later comments are missing",
                "review thread t3: comments unavailable: t3 page failed; later comments are missing",
            ]
        );
    }

    #[test]
    fn snapshot_runs_rest_and_timeline_in_one_scope_then_refs_graphql() {
        let prelude = gh_script_prelude();
        let main = r#"{"url":"https://github.com/ada/herdr/pull/12","title":"Fix","body":"Fixes the crash.","state":"OPEN","isDraft":false,"author":{"login":"ada"},"labels":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"name":"bug","color":"ff0000"}]},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefName":"fix","baseRefName":"main","headRefOid":"abc","baseRefOid":"def","additions":1,"deletions":0,"changedFiles":1,"closingIssuesReferences":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"number":9,"url":"https://github.com/ada/herdr/issues/9","repository":{"nameWithOwner":"ada/herdr"}}]},"reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"c1","author":{"login":"ada"},"body":"first thread"}]}}]},"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}}}"#;
        let refs_response = r#"{"q0":{"item":{"__typename":"Issue","number":9,"title":"Related","state":"OPEN","stateReason":null,"url":"https://github.com/ada/herdr/issues/9","updatedAt":"2026-01-03T00:00:00Z","author":{"login":"bob"},"labels":{"nodes":[]}}}}"#;
        let script = format!(
            r#"{prelude}
case "$jq" in
  ".data.repository.pullRequest") printf '%s' '{main}'; exit 0 ;;
  ".data")
    for name in rest-comments rest-reviews rest-commits rest-files rest-timeline; do
      if [ ! -f "$dir/done-$name" ]; then : > "$dir/graphql-early"; fi
    done
    printf '%s\n' graphql-refs >> "$dir/calls"
    printf '%s' '{refs_response}'
    exit 0 ;;
  "")
    case "$*" in
      *comments*) tag=rest-comments ;;
      *reviews*) tag=rest-reviews ;;
      *commits*) tag=rest-commits ;;
      *files*) tag=rest-files ;;
      *timeline*) tag=rest-timeline ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
: > "$dir/$tag.arrived"
wait_all rest-comments rest-reviews rest-commits rest-files rest-timeline || exit 1
: > "$dir/done-$tag"
printf '%s\n' "$tag" >> "$dir/calls"
case "$tag" in
  rest-comments) echo 'comments broke' >&2; exit 1 ;;
  rest-reviews) echo 'reviews broke' >&2; exit 1 ;;
  rest-commits) echo 'commits broke' >&2; exit 1 ;;
  rest-files) echo 'files broke' >&2; exit 1 ;;
  rest-timeline) printf '[]'; exit 0 ;;
esac
"#
        );
        let gh = crate::gh::fake::FakeGh::new("pr-rest-timeline-scope", &script);
        let repo = repo::sample();
        let value = snapshot_for(&repo, gh.path.to_str().unwrap(), 12).unwrap();
        let tags = ["rest-comments", "rest-reviews", "rest-commits", "rest-files", "rest-timeline"];
        assert_scripts_overlapped(&gh, &tags);
        let barrier = gh.path.with_extension("barrier");
        assert!(
            !barrier.join("graphql-early").exists(),
            "refs graphql started before the REST batch finished"
        );
        let calls: Vec<String> = std::fs::read_to_string(barrier.join("calls"))
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect();
        assert_eq!(calls.iter().filter(|c| c.as_str() == "graphql-refs").count(), 1);
        assert_eq!(calls.last().map(String::as_str), Some("graphql-refs"));
        for tag in tags {
            assert_eq!(calls.iter().filter(|c| c.as_str() == tag).count(), 1, "{tag} calls");
        }
        assert_eq!(
            warnings_of(&value),
            vec![
                "comments unavailable: comments broke",
                "reviews unavailable: reviews broke",
                "commits unavailable: commits broke",
                "files unavailable: files broke",
            ]
        );
        let references = array_at_path(&value, &["references"]);
        assert_eq!(references.len(), 1);
        assert_eq!(references[0].get_u64("number"), Some(9));
        assert_eq!(
            value.get("referenceCounts").and_then(|c| c.get_u64("total")),
            Some(1)
        );
        assert!(array_at_path(&value, &["conversation", "comments"]).is_empty());
    }

    #[test]
    fn render_markdown_shows_truncation_and_urls() {
        let value = parsed(
            r#"{"schemaVersion":"flints.pr.threads/v1","kind":"pr","subject":{"repo":"ada/herdr","number":12,"url":"https://github.com/ada/herdr/pull/12"},"threads":[{"id":"t1","isResolved":false,"isOutdated":false,"path":"src/a.rs","line":10,"comments":{"nodes":[{"author":{"login":"ada"},"body":"first thread","url":"https://example/comment","diffHunk":"@@ -1 +1 @@\n-a\n+b"}]}}],"counts":{"total":1,"shown":1,"unresolved":1,"outdated":0,"truncated":true}}"#,
        );
        let md = render_threads_md(&value);
        assert!(md.contains("[id: t1]"));
        assert!(md.contains("https://example/comment"));
        assert!(md.contains("diffHunk:"));
        assert!(md.contains("truncated"));
        let checks = parsed(
            r#"{"subject":{"number":12},"summary":{"truncated":true},"checks":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://ci.example/build"},{"__typename":"StatusContext","context":"deploy","state":"FAILURE","targetUrl":"https://deploy.example/run"}]}"#,
        );
        let md = render_checks_md(&checks);
        assert!(md.contains("https://ci.example/build"));
        assert!(md.contains("https://deploy.example/run"));
        assert!(md.contains("truncated"));
    }
}

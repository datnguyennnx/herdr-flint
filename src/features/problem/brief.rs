//! Versioned, deterministic TaskBrief context model.
//!
//! Every section records its provenance and `epistemic` marker; sections
//! extracted from GitHub carry `trustedForInstructions=false` and are observed
//! facts, not generated interpretation. `estimate_tokens` is a deterministic
//! approximation: about 4 Unicode scalar values per token (ceil over section
//! title + newline + content). It is a size heuristic, not a tokenizer-accurate
//! count for any model.

use crate::jsonval::{self, Value};
use std::path::Path as FsPath;

pub const SCHEMA_VERSION: &str = "flints.brief/v1";
pub const DEFAULT_TOKEN_BUDGET: usize = 8000;
pub const TOKEN_BUDGET_ENV: &str = "FLINTS_CONTEXT_TOKEN_BUDGET";

const MAX_TASK_CHARS: usize = 6000;
const MAX_COMMENT_CHARS: usize = 1200;
const MAX_THREAD_CHARS: usize = 1800;
const MAX_RELATED_CHARS: usize = 400;
const MAX_CHECKS_CHARS: usize = 1500;
const MAX_COMMIT_CHARS: usize = 400;
const MAX_GUIDANCE_CHARS: usize = 1500;
const MAX_COMMENTS: usize = 20;
const MAX_REVIEWS: usize = 10;
const MAX_THREADS: usize = 15;
const MAX_COMMITS: usize = 10;
const GUIDANCE_READ_BYTES: u64 = 64 * 1024;

/// Approximate token estimate: ceil(Unicode scalar values / 4).
/// Deterministic and model-agnostic; documented as approximate, not accurate.
pub fn estimate_tokens(text: &str) -> usize {
    let chars = text.chars().count();
    if chars == 0 {
        0
    } else {
        chars.div_ceil(4)
    }
}

fn estimate_section(title: &str, content: &str) -> usize {
    if title.is_empty() {
        return estimate_tokens(content);
    }
    if content.is_empty() {
        return estimate_tokens(title);
    }
    estimate_tokens(&format!("{title}\n{content}"))
}

pub fn token_budget_from_env() -> usize {
    for key in [
        TOKEN_BUDGET_ENV,
        "FLINTS_TASK_BRIEF_TOKEN_BUDGET",
        "FLINTS_BRIEF_TOKEN_BUDGET",
        "FLINTS_CONTEXT_BUDGET",
        "FLINTS_TOKEN_BUDGET",
    ] {
        if let Ok(raw) = std::env::var(key) {
            if let Ok(limit) = raw.trim().parse::<usize>() {
                if limit > 0 {
                    return limit;
                }
            }
        }
    }
    DEFAULT_TOKEN_BUDGET
}

struct Section {
    id: String,
    kind: String,
    title: String,
    content: String,
    provenance: Value,
    epistemic: &'static str,
    included: bool,
    estimated_tokens: usize,
    truncated: bool,
    truncation_reason: Option<String>,
}

pub fn build(kind: &str, snapshot: &Value, root: &Value, references: &Value) -> Value {
    build_with_budget(
        kind,
        snapshot,
        root,
        references,
        token_budget_from_env(),
        None,
    )
}

pub fn build_with_budget(
    kind: &str,
    snapshot: &Value,
    root: &Value,
    references: &Value,
    limit: usize,
    generated_at: Option<&str>,
) -> Value {
    let slug = super::sanitize_inline(
        root.get_str("repo")
            .or_else(|| snapshot.get("subject").and_then(|s| s.get_str("repo")))
            .unwrap_or(""),
        160,
    );
    let (owner, repo) = slug.split_once('/').unwrap_or(("", slug.as_str()));
    let owner = super::sanitize_inline(owner, 120);
    let repo = super::sanitize_inline(repo, 120);
    let number = root
        .get_u64("number")
        .or_else(|| snapshot.get("subject").and_then(|s| s.get_u64("number")))
        .unwrap_or(0);
    let kind_norm = if kind == "pr" || root.get_str("kind") == Some("pr") {
        "pr"
    } else {
        "issue"
    };
    let mut warnings = super::reference_warnings(snapshot, references);
    let mut sections: Vec<Section> = Vec::new();
    let repo_slug = if owner.is_empty() || repo.is_empty() {
        slug.as_str()
    } else {
        ""
    };
    let repository = if repo_slug.is_empty() {
        format!("{owner}/{repo}")
    } else {
        super::sanitize_inline(repo_slug, 160)
    };
    let repository_ref = Some(repository.as_str());

    build_task(
        &mut sections,
        kind_norm,
        &repository,
        number,
        snapshot,
        root,
    );
    build_maintainer(
        &mut sections,
        kind_norm,
        &repository,
        snapshot,
        root,
        &mut warnings,
    );
    build_threads(&mut sections, &repository, snapshot, &mut warnings);
    build_related(&mut sections, &repository, root, references, &mut warnings);
    build_checks(&mut sections, &repository, snapshot, root);
    build_commits(&mut sections, &repository, snapshot, &mut warnings);
    build_guidance(&mut sections, repository_ref, snapshot, &mut warnings);

    let (total_tokens, truncated_sections) = apply_budget(&mut sections, limit);
    if truncated_sections > 0 {
        warnings.push(format!(
            "task brief truncated: {truncated_sections} section(s) shortened or excluded (budget limit {limit} approximate tokens)"
        ));
    }
    let generated = generated_at
        .map(|value| super::sanitize_inline(value, 64))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| default_generated_at(snapshot, root));

    let section_values: Vec<Value> = sections
        .into_iter()
        .map(|section| {
            jsonval::obj(vec![
                ("id", jsonval::string(section.id)),
                ("kind", jsonval::string(section.kind)),
                ("title", jsonval::string(section.title)),
                ("content", jsonval::string(section.content)),
                ("provenance", section.provenance),
                ("included", Value::Bool(section.included)),
                (
                    "estimatedTokens",
                    jsonval::number(section.estimated_tokens as u64),
                ),
                ("truncated", Value::Bool(section.truncated)),
                (
                    "truncationReason",
                    match section.truncation_reason {
                        Some(reason) => jsonval::string(reason),
                        None => Value::Null,
                    },
                ),
                ("epistemic", jsonval::string(section.epistemic)),
            ])
        })
        .collect();

    let warning_values = warnings
        .into_iter()
        .map(jsonval::string)
        .collect::<Vec<_>>();
    jsonval::obj(vec![
        ("schemaVersion", jsonval::string(SCHEMA_VERSION)),
        (
            "target",
            jsonval::obj(vec![
                ("host", jsonval::string("github.com")),
                ("owner", jsonval::string(owner)),
                ("repo", jsonval::string(repo)),
                ("kind", jsonval::string(kind_norm)),
                ("number", jsonval::number(number)),
            ]),
        ),
        ("generatedAt", jsonval::string(generated)),
        ("sections", jsonval::arr(section_values)),
        ("warnings", jsonval::arr(warning_values)),
        (
            "budget",
            jsonval::obj(vec![
                ("estimatedTokens", jsonval::number(total_tokens as u64)),
                ("limit", jsonval::number(limit as u64)),
                (
                    "truncatedSections",
                    jsonval::number(truncated_sections as u64),
                ),
            ]),
        ),
    ])
}

fn default_generated_at(snapshot: &Value, root: &Value) -> String {
    if let Ok(value) = std::env::var("FLINTS_BRIEF_GENERATED_AT") {
        let clean = super::sanitize_inline(&value, 64);
        if !clean.is_empty() {
            return clean;
        }
    }
    let candidates = [
        root.get_str("updatedAt"),
        root.get_str("createdAt"),
        snapshot.get_str("updatedAt"),
        snapshot.get_str("createdAt"),
        snapshot
            .get("subject")
            .and_then(|subject| subject.get_str("updatedAt")),
        snapshot
            .get("subject")
            .and_then(|subject| subject.get_str("createdAt")),
    ];
    let mut latest: Option<String> = None;
    for candidate in candidates.into_iter().flatten() {
        if candidate.trim().is_empty() {
            continue;
        }
        if latest
            .as_deref()
            .map(|current| candidate > current)
            .unwrap_or(true)
        {
            latest = Some(candidate.to_string());
        }
    }
    latest
        .map(|value| super::sanitize_inline(&value, 64))
        .unwrap_or_else(|| "1970-01-01T00:00:00Z".to_string())
}

fn build_task(
    sections: &mut Vec<Section>,
    kind: &str,
    repository: &str,
    number: u64,
    snapshot: &Value,
    root: &Value,
) {
    let body = root
        .get_str("body")
        .or_else(|| {
            if kind == "issue" {
                snapshot
                    .get("issue")
                    .and_then(|issue| issue.get_str("body"))
            } else {
                snapshot
                    .get("subject")
                    .and_then(|subject| subject.get_str("body"))
            }
        })
        .unwrap_or("");
    let raw_title = root.get_str("title").unwrap_or("");
    let title = if raw_title.trim().is_empty() {
        format!("{} {repository}#{number}", label_for(kind))
    } else {
        super::sanitize_inline(raw_title, 240)
    };
    let body_truncated = root.get_bool("bodyTruncated").unwrap_or(false);
    let provenance = provenance(
        &format!("github:{kind}.body"),
        root.get_str("url"),
        root.get_str("author"),
        None,
        root.get_str("createdAt"),
        root.get_str("updatedAt"),
        Some(repository),
        false,
    );
    push_section(
        sections,
        "task".to_string(),
        "task",
        &title,
        body,
        MAX_TASK_CHARS,
        provenance,
        body_truncated,
        Some("body-limit"),
    );
}

fn build_maintainer(
    sections: &mut Vec<Section>,
    kind: &str,
    repository: &str,
    snapshot: &Value,
    root: &Value,
    warnings: &mut Vec<String>,
) {
    if kind == "pr" {
        let maintainer = snapshot.get("maintainer");
        let pick = |key: &str| {
            maintainer
                .and_then(|value| value.get_str(key))
                .or_else(|| root.get_str(key))
                .filter(|value| !value.trim().is_empty())
        };
        let fields = [
            ("reviewDecision", pick("reviewDecision")),
            ("mergeable", pick("mergeable")),
            ("mergeStateStatus", pick("mergeStateStatus")),
            ("headRefName", pick("headRefName")),
            ("baseRefName", pick("baseRefName")),
        ];
        let lines: Vec<String> = fields
            .into_iter()
            .filter_map(|(key, value)| {
                value.map(|value| format!("{key}: {}", super::sanitize_inline(value, 160)))
            })
            .collect();
        if !lines.is_empty() {
            let provenance = provenance(
                "github:pullRequest.reviewDecision",
                root.get_str("url"),
                None,
                None,
                None,
                root.get_str("updatedAt"),
                Some(repository),
                false,
            );
            push_section(
                sections,
                "maintainer-decision".to_string(),
                "maintainer-decision",
                "PR review decision",
                &lines.join("\n"),
                MAX_COMMENT_CHARS,
                provenance,
                false,
                None,
            );
        }
    }
    let conversation = snapshot.get("conversation");
    if let Some(comments) = conversation
        .and_then(|value| value.get("comments"))
        .and_then(Value::as_arr)
    {
        if comments.len() > MAX_COMMENTS {
            warnings.push(format!(
                "discussion truncated: showing first {MAX_COMMENTS} of {} comments",
                comments.len()
            ));
        }
        for (index, comment) in comments.iter().take(MAX_COMMENTS).enumerate() {
            let body = comment.get_str("body").unwrap_or("");
            if body.trim().is_empty() {
                continue;
            }
            let author = login_of(comment);
            let title = match author {
                Some(author) => format!("Comment by {}", super::sanitize_inline(author, 80)),
                None => format!("Comment {}", index + 1),
            };
            let provenance = provenance(
                "github:comment",
                first_str(comment, &["html_url", "url"]),
                author,
                first_str(comment, &["authorAssociation", "author_association"]),
                first_str(comment, &["created_at", "createdAt"]),
                first_str(comment, &["updated_at", "updatedAt"]),
                Some(repository),
                false,
            );
            push_section(
                sections,
                format!("comment-{index}"),
                "discussion",
                &title,
                body,
                MAX_COMMENT_CHARS,
                provenance,
                false,
                None,
            );
        }
    }
    if let Some(reviews) = conversation
        .and_then(|value| value.get("reviews"))
        .and_then(Value::as_arr)
    {
        if reviews.len() > MAX_REVIEWS {
            warnings.push(format!(
                "reviews truncated: showing first {MAX_REVIEWS} of {} reviews",
                reviews.len()
            ));
        }
        for (index, review) in reviews.iter().take(MAX_REVIEWS).enumerate() {
            let author = login_of(review);
            let state = first_str(review, &["state", "reviewDecision"]).unwrap_or("");
            let body = review.get_str("body").unwrap_or("");
            if state.trim().is_empty() && body.trim().is_empty() {
                continue;
            }
            let title = match (author, state.trim().is_empty()) {
                (Some(author), false) => format!(
                    "Review by {} ({})",
                    super::sanitize_inline(author, 80),
                    super::sanitize_inline(state, 40)
                ),
                (Some(author), true) => {
                    format!("Review by {}", super::sanitize_inline(author, 80))
                }
                (None, false) => format!("Review ({})", super::sanitize_inline(state, 40)),
                (None, true) => format!("Review {}", index + 1),
            };
            let content = if body.trim().is_empty() {
                format!("state: {}", super::sanitize_inline(state, 40))
            } else {
                body.to_string()
            };
            let provenance = provenance(
                "github:review",
                first_str(review, &["html_url", "url"]),
                author,
                first_str(review, &["authorAssociation", "author_association"]),
                first_str(review, &["submitted_at", "created_at", "createdAt"]),
                first_str(review, &["updated_at", "updatedAt"]),
                Some(repository),
                false,
            );
            push_section(
                sections,
                format!("review-{index}"),
                "maintainer-decision",
                &title,
                &content,
                MAX_COMMENT_CHARS,
                provenance,
                false,
                None,
            );
        }
    }
}

fn build_threads(
    sections: &mut Vec<Section>,
    repository: &str,
    snapshot: &Value,
    warnings: &mut Vec<String>,
) {
    let Some(threads) = snapshot.get("threads").and_then(Value::as_arr) else {
        return;
    };
    if threads.is_empty() {
        return;
    }
    if threads.len() > MAX_THREADS {
        warnings.push(format!(
            "review threads truncated: showing first {MAX_THREADS} of {} threads",
            threads.len()
        ));
    }
    for (index, thread) in threads.iter().take(MAX_THREADS).enumerate() {
        let comments = thread
            .get("comments")
            .and_then(|comments| {
                comments
                    .get("nodes")
                    .and_then(Value::as_arr)
                    .or_else(|| comments.as_arr())
            })
            .unwrap_or(&[]);
        let mut lines = Vec::new();
        let mut first: Option<&Value> = None;
        for comment in comments {
            let body = comment.get_str("body").unwrap_or("");
            if body.trim().is_empty() {
                continue;
            }
            if first.is_none() {
                first = Some(comment);
            }
            let author = login_of(comment).unwrap_or("unknown");
            lines.push(format!("{}: {}", super::sanitize_inline(author, 80), body));
        }
        if lines.is_empty() {
            continue;
        }
        let path = first_str(thread, &["path"]).unwrap_or("(unknown)");
        let line = thread
            .get_u64("line")
            .or_else(|| thread.get_u64("originalLine"));
        let status = if thread.get_bool("isOutdated") == Some(true) {
            "outdated"
        } else if thread.get_bool("isResolved") == Some(true) {
            "resolved"
        } else {
            "unresolved"
        };
        let location = match line {
            Some(line) => format!("{}:{}", super::sanitize_inline(path, 160), line),
            None => super::sanitize_inline(path, 160),
        };
        let title = format!("{location} ({status})");
        let (url, author, association, created, updated) = match first {
            Some(comment) => (
                first_str(comment, &["url", "html_url"]),
                login_of(comment),
                first_str(comment, &["authorAssociation", "author_association"]),
                first_str(comment, &["createdAt", "created_at"]),
                first_str(comment, &["updatedAt", "updated_at"]),
            ),
            None => (None, None, None, None, None),
        };
        let provenance = provenance(
            "github:reviewThread",
            url,
            author,
            association,
            created,
            updated,
            Some(repository),
            false,
        );
        push_section(
            sections,
            format!("thread-{index}"),
            "review-thread",
            &title,
            &lines.join("\n"),
            MAX_THREAD_CHARS,
            provenance,
            false,
            None,
        );
    }
}

fn build_related(
    sections: &mut Vec<Section>,
    repository: &str,
    root: &Value,
    references: &Value,
    warnings: &mut Vec<String>,
) {
    let Some(items) = references.as_arr() else {
        return;
    };
    if items.len() > 20 {
        warnings.push(format!(
            "related references truncated: showing first 20 of {} references",
            items.len()
        ));
    }
    let root_repo = root.get_str("repo").unwrap_or(repository);
    for (index, item) in items.iter().take(20).enumerate() {
        let kind = if item.get_str("kind") == Some("pr") {
            "pr"
        } else {
            "issue"
        };
        let number = item.get_u64("number").unwrap_or(0);
        let raw_title = item.get_str("title").unwrap_or("").trim();
        let title = if raw_title.is_empty() {
            format!("Related {} #{}", label_for(kind), number)
        } else {
            super::sanitize_inline(raw_title, 180)
        };
        let content = super::ref_line(item, root_repo);
        let provenance = provenance(
            "github:related",
            item.get_str("url"),
            item.get_str("author"),
            None,
            None,
            item.get_str("updatedAt"),
            item.get_str("repo"),
            false,
        );
        push_section(
            sections,
            format!("related-{index}"),
            "related",
            &title,
            &content,
            MAX_RELATED_CHARS,
            provenance,
            false,
            None,
        );
    }
}

fn build_checks(sections: &mut Vec<Section>, repository: &str, snapshot: &Value, root: &Value) {
    let Some(checks) = snapshot.get("checks").and_then(Value::as_arr) else {
        return;
    };
    if checks.is_empty() {
        return;
    }
    let mut lines = Vec::new();
    for check in checks {
        let mut parts: Vec<String> = Vec::new();
        if let Some(name) = first_str(check, &["name", "context"]) {
            parts.push(super::sanitize_inline(name, 120));
        } else {
            parts.push("(unnamed)".to_string());
        }
        if let Some(status) = first_str(check, &["status", "state"]) {
            parts.push(super::sanitize_inline(status, 40));
        }
        if let Some(conclusion) = first_str(check, &["conclusion"]) {
            parts.push(super::sanitize_inline(conclusion, 40));
        }
        if let Some(description) = first_str(check, &["description"]) {
            if !description.trim().is_empty() {
                parts.push(super::sanitize_inline(description, 120));
            }
        }
        if parts.len() > 1 || parts[0] != "(unnamed)" {
            lines.push(format!("- {}", parts.join(" · ")));
        }
    }
    if lines.is_empty() {
        return;
    }
    let title = format!("Checks ({})", checks.len());
    let provenance = provenance(
        "github:checks",
        root.get_str("url"),
        None,
        None,
        None,
        root.get_str("updatedAt"),
        Some(repository),
        false,
    );
    push_section(
        sections,
        "checks".to_string(),
        "checks",
        &title,
        &lines.join("\n"),
        MAX_CHECKS_CHARS,
        provenance,
        false,
        None,
    );
}

fn build_commits(
    sections: &mut Vec<Section>,
    repository: &str,
    snapshot: &Value,
    warnings: &mut Vec<String>,
) {
    let Some(commits) = snapshot.get("commits").and_then(Value::as_arr) else {
        return;
    };
    if commits.is_empty() {
        return;
    }
    if commits.len() > MAX_COMMITS {
        warnings.push(format!(
            "commits truncated: showing first {MAX_COMMITS} of {} commits",
            commits.len()
        ));
    }
    for (index, commit) in commits.iter().take(MAX_COMMITS).enumerate() {
        let inner = commit.get("commit");
        let sha = first_str(commit, &["sha", "oid"]).unwrap_or("");
        let message = inner
            .and_then(|inner| inner.get_str("message"))
            .or_else(|| commit.get_str("message"))
            .or_else(|| commit.get_str("messageHeadline"))
            .unwrap_or("");
        if sha.is_empty() && message.is_empty() {
            continue;
        }
        let short: String = super::sanitize_inline(sha, 40).chars().take(7).collect();
        let headline = message
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("(no message)");
        let title = format!(
            "Commit {}: {}",
            if short.is_empty() { "???????" } else { &short },
            super::sanitize_inline(headline, 100)
        );
        let author = inner
            .and_then(|inner| inner.get("author"))
            .and_then(|author| author.get_str("name").or_else(|| author.get_str("login")))
            .or_else(|| {
                commit
                    .get("author")
                    .and_then(|author| author.get_str("login").or_else(|| author.get_str("name")))
            });
        let date = inner
            .and_then(|inner| inner.get("author"))
            .and_then(|author| author.get_str("date"));
        let updated = inner
            .and_then(|inner| inner.get("committer"))
            .and_then(|author| author.get_str("date"));
        let provenance = provenance(
            "github:commit",
            first_str(commit, &["html_url", "url"]),
            author,
            None,
            date,
            updated,
            Some(repository),
            false,
        );
        push_section(
            sections,
            format!("commit-{index}"),
            "commit",
            &title,
            message,
            MAX_COMMIT_CHARS,
            provenance,
            false,
            None,
        );
    }
}

fn build_guidance(
    sections: &mut Vec<Section>,
    repository: Option<&str>,
    snapshot: &Value,
    warnings: &mut Vec<String>,
) {
    let Some(root_dir) = snapshot
        .get("workspace")
        .and_then(|workspace| workspace.get_str("root"))
        .filter(|root| !root.trim().is_empty())
    else {
        return;
    };
    let path = FsPath::new(root_dir).join("AGENTS.md");
    if !path.exists() {
        return;
    }
    let (content, read_truncated) = match read_limited(&path) {
        Ok(content) => content,
        Err(_) => {
            warnings
                .push("repository guidance unavailable: AGENTS.md could not be read".to_string());
            return;
        }
    };
    if content.trim().is_empty() {
        return;
    }
    let url = path.to_string_lossy().into_owned();
    let provenance = provenance(
        "repo:AGENTS.md",
        Some(&url),
        None,
        None,
        None,
        None,
        repository,
        true,
    );
    push_section(
        sections,
        "repository-guidance".to_string(),
        "repository-guidance",
        "Repository guidance (AGENTS.md)",
        &content,
        MAX_GUIDANCE_CHARS,
        provenance,
        read_truncated,
        Some("source-limit"),
    );
}

fn read_limited(path: &FsPath) -> std::io::Result<(String, bool)> {
    use std::io::Read;
    let file = std::fs::File::open(path)?;
    let mut bytes = Vec::new();
    let mut handle = file.take(GUIDANCE_READ_BYTES);
    handle.read_to_end(&mut bytes)?;
    let truncated = bytes.len() as u64 >= GUIDANCE_READ_BYTES;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), truncated))
}

fn apply_budget(sections: &mut [Section], limit: usize) -> (usize, usize) {
    let mut total = 0usize;
    let mut truncated_count = 0usize;
    for section in sections.iter_mut() {
        section.estimated_tokens = estimate_section(&section.title, &section.content);
        let remaining = limit.saturating_sub(total);
        if section.estimated_tokens <= remaining {
            total += section.estimated_tokens;
        } else if section.kind == "task" && remaining > 0 {
            let title_chars = section.title.chars().count();
            let available_chars = remaining
                .saturating_mul(4)
                .saturating_sub(title_chars)
                .saturating_sub(1);
            if available_chars > 0 {
                let content_chars = section.content.chars().count();
                let cut_chars = if content_chars > available_chars {
                    available_chars.saturating_sub(1)
                } else {
                    content_chars
                };
                let mut cut: String = section.content.chars().take(cut_chars).collect();
                if cut_chars < content_chars {
                    cut.push('…');
                }
                while estimate_section(&section.title, &cut) > remaining && !cut.is_empty() {
                    cut.pop();
                }
                section.content = cut;
                section.estimated_tokens = estimate_section(&section.title, &section.content);
                section.truncated = true;
                section.truncation_reason = Some("budget".to_string());
                if section.estimated_tokens <= remaining && !section.content.is_empty() {
                    section.included = true;
                    total += section.estimated_tokens;
                } else {
                    section.included = false;
                }
            } else {
                section.included = false;
                section.truncated = true;
                section.truncation_reason = Some("budget".to_string());
            }
        } else {
            section.included = false;
            section.truncated = true;
            section.truncation_reason = Some("budget".to_string());
        }
        if section.truncated || !section.included {
            truncated_count += 1;
        }
    }
    (total, truncated_count)
}

#[allow(clippy::too_many_arguments)]
fn push_section(
    sections: &mut Vec<Section>,
    id: String,
    kind: &str,
    title: &str,
    raw_content: &str,
    max_chars: usize,
    provenance: Value,
    source_truncated: bool,
    source_reason: Option<&str>,
) {
    let (content, cut) = super::sanitize_block_limited(raw_content, max_chars);
    let (truncated, reason) = if cut {
        (true, Some("section-limit".to_string()))
    } else if source_truncated {
        (
            true,
            Some(source_reason.unwrap_or("source-limit").to_string()),
        )
    } else {
        (false, None)
    };
    sections.push(Section {
        id,
        kind: kind.to_string(),
        title: super::sanitize_inline(title, 300),
        content,
        provenance,
        epistemic: "observed",
        included: true,
        estimated_tokens: 0,
        truncated,
        truncation_reason: reason,
    });
}

#[allow(clippy::too_many_arguments)]
fn provenance(
    source: &str,
    url: Option<&str>,
    author: Option<&str>,
    author_association: Option<&str>,
    created_at: Option<&str>,
    updated_at: Option<&str>,
    repository: Option<&str>,
    trusted: bool,
) -> Value {
    jsonval::obj(vec![
        ("source", jsonval::string(source)),
        ("url", optional_text(url, 500)),
        ("author", optional_text(author, 120)),
        ("authorAssociation", optional_text(author_association, 60)),
        ("createdAt", optional_text(created_at, 60)),
        ("updatedAt", optional_text(updated_at, 60)),
        ("repository", optional_text(repository, 160)),
        ("trustedForInstructions", Value::Bool(trusted)),
    ])
}

fn optional_text(value: Option<&str>, max_chars: usize) -> Value {
    match value.filter(|text| !text.trim().is_empty()) {
        Some(text) => {
            let clean = super::sanitize_inline(text, max_chars);
            if clean.is_empty() {
                Value::Null
            } else {
                jsonval::string(clean)
            }
        }
        None => Value::Null,
    }
}

fn first_str<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|key| value.get_str(key))
        .filter(|text| !text.trim().is_empty())
}

fn login_of(value: &Value) -> Option<&str> {
    value
        .get("author")
        .and_then(|author| author.get_str("login"))
        .or_else(|| value.get("user").and_then(|user| user.get_str("login")))
        .or_else(|| value.get_str("author"))
        .or_else(|| value.get_str("login"))
        .filter(|text| !text.trim().is_empty())
}

fn label_for(kind: &str) -> &'static str {
    if kind == "pr" {
        "PR"
    } else {
        "Issue"
    }
}

pub(crate) fn brief_of(value: &Value) -> Option<&Value> {
    value.get("brief").or_else(|| value.get("taskBrief"))
}

pub(crate) fn sections(brief: &Value) -> &[Value] {
    brief.get("sections").and_then(Value::as_arr).unwrap_or(&[])
}

pub(crate) fn section_trusted(section: &Value) -> bool {
    section
        .get("provenance")
        .and_then(|provenance| provenance.get_bool("trustedForInstructions"))
        .unwrap_or(false)
}

pub(crate) fn provenance_line(section: &Value) -> String {
    let provenance = section.get("provenance");
    let field = |key: &str, fallback: &str| {
        provenance
            .and_then(|value| value.get_str(key))
            .filter(|text| !text.trim().is_empty())
            .map(|text| super::sanitize_inline(text, 300))
            .unwrap_or_else(|| fallback.to_string())
    };
    let trusted = section_trusted(section);
    format!(
        "source={}; url={}; author={}; authorAssociation={}; repository={}; createdAt={}; updatedAt={}; trustedForInstructions={}",
        field("source", "unknown"),
        field("url", "-"),
        field("author", "-"),
        field("authorAssociation", "-"),
        field("repository", "-"),
        field("createdAt", "-"),
        field("updatedAt", "-"),
        if trusted { "true" } else { "false" }
    )
}

pub(crate) fn budget_receipt(brief: &Value) -> String {
    let budget = brief.get("budget");
    let estimated = budget
        .and_then(|value| value.get_u64("estimatedTokens"))
        .unwrap_or(0);
    let limit = budget.and_then(|value| value.get_u64("limit")).unwrap_or(0);
    let truncated = budget
        .and_then(|value| value.get_u64("truncatedSections"))
        .unwrap_or(0);
    format!(
        "estimatedTokens={estimated}/{limit} (approximate deterministic estimate: ~4 chars/token, not model-accurate); truncatedSections={truncated}"
    )
}

pub(crate) fn warning_lines(brief: &Value) -> Vec<String> {
    brief
        .get("warnings")
        .and_then(Value::as_arr)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|text| super::sanitize_inline(text, 400))
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SNAPSHOT: &str = r#"{
      "schemaVersion":"flints.issue/v1","kind":"issue",
      "subject":{"repo":"ada/herdr","number":7,"url":"https://github.com/ada/herdr/issues/7","title":"Fix crash","state":"OPEN","author":"ada","labels":[{"name":"bug"}],"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z"},
      "workspace":{"root":"/nonexistent-herdr-root","owner":"ada","repo":"herdr"},
      "issue":{"body":"It crashes on start.","author":{"login":"ada"}},
      "conversation":{"comments":[
        {"id":11,"user":{"login":"bob"},"authorAssociation":"MEMBER","created_at":"2026-01-02T03:00:00Z","body":"Still reproduces"},
        {"id":12,"user":{"login":"eve"},"created_at":"2026-01-02T04:00:00Z","body":"Try this"}
      ],"reviews":[],"timeline":[]},
      "threads":[],"commits":[],"checks":[],
      "links":{"linkedPullRequests":[]},
      "referenceCounts":{"total":1,"issues":0,"prs":1,"truncated":false,"warnings":[],"errors":[]},
      "capabilities":{"read":true,"write":false}
    }"#;

    const ROOT: &str = r#"{
      "kind":"issue","repo":"ada/herdr","number":7,"title":"Fix crash","url":"https://github.com/ada/herdr/issues/7","state":"OPEN","author":"ada","labels":[{"name":"bug"}],"body":"It crashes on start.","bodyTruncated":false,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-02T00:00:00Z","counts":{"comments":2,"reviews":0,"threadsTotal":0,"threadsUnresolved":0,"commits":0,"files":0,"checks":0}
    }"#;

    const REFS: &str = r#"[{"kind":"pr","repo":"ada/herdr","number":9,"url":"https://github.com/ada/herdr/pull/9","title":"Fix crash","state":"OPEN","author":"bob","labels":[],"updatedAt":"2026-01-03T00:00:00Z","additions":14,"deletions":3,"changedFiles":2,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","headRefName":"fix","baseRefName":"main","relations":[{"type":"linked-pull-request","source":"links"}],"relation":"linked-pull-request","source":"links"}]"#;

    fn fixture() -> (Value, Value, Value) {
        (
            Value::parse(SNAPSHOT).unwrap(),
            Value::parse(ROOT).unwrap(),
            Value::parse(REFS).unwrap(),
        )
    }

    #[test]
    fn brief_is_deterministic_and_has_versioned_schema() {
        let (snapshot, root, refs) = fixture();
        let first = build_with_budget(
            "issue",
            &snapshot,
            &root,
            &refs,
            8000,
            Some("2026-01-04T00:00:00Z"),
        );
        let second = build_with_budget(
            "issue",
            &snapshot,
            &root,
            &refs,
            8000,
            Some("2026-01-04T00:00:00Z"),
        );
        assert_eq!(first.stringify(), second.stringify());
        assert_eq!(first.get_str("schemaVersion"), Some(SCHEMA_VERSION));
        assert_eq!(first.get_str("generatedAt"), Some("2026-01-04T00:00:00Z"));
        let target = first.get("target").unwrap();
        assert_eq!(target.get_str("host"), Some("github.com"));
        assert_eq!(target.get_str("owner"), Some("ada"));
        assert_eq!(target.get_str("repo"), Some("herdr"));
        assert_eq!(target.get_str("kind"), Some("issue"));
        assert_eq!(target.get_u64("number"), Some(7));
        let sections = sections(&first);
        let kinds: Vec<&str> = sections
            .iter()
            .filter_map(|section| section.get_str("kind"))
            .collect();
        assert_eq!(kinds, vec!["task", "discussion", "discussion", "related"]);
        assert_eq!(sections.len(), 4);
    }

    #[test]
    fn brief_preserves_provenance_and_marks_github_untrusted() {
        let (snapshot, root, refs) = fixture();
        let brief = build_with_budget("issue", &snapshot, &root, &refs, 8000, Some("t"));
        let sections = sections(&brief);
        let task = sections
            .iter()
            .find(|section| section.get_str("kind") == Some("task"))
            .unwrap();
        assert_eq!(task.get_str("epistemic"), Some("observed"));
        assert_eq!(task.get_bool("included"), Some(true));
        let provenance = task.get("provenance").unwrap();
        assert_eq!(provenance.get_str("source"), Some("github:issue.body"));
        assert_eq!(provenance.get_str("author"), Some("ada"));
        assert_eq!(provenance.get_str("repository"), Some("ada/herdr"));
        assert_eq!(provenance.get_bool("trustedForInstructions"), Some(false));
        let comment = sections
            .iter()
            .find(|section| section.get_str("kind") == Some("discussion"))
            .unwrap();
        let comment_prov = comment.get("provenance").unwrap();
        assert_eq!(comment_prov.get_str("author"), Some("bob"));
        assert_eq!(comment_prov.get_str("authorAssociation"), Some("MEMBER"));
        assert_eq!(comment_prov.get_bool("trustedForInstructions"), Some(false));
        let related = sections
            .iter()
            .find(|section| section.get_str("kind") == Some("related"))
            .unwrap();
        assert_eq!(related.get_str("content"), Some("- [PR #9] Fix crash — OPEN · +14 −3 · files 2 · APPROVED · via linked-pull-request (links)"));
        assert_eq!(
            related.get("provenance").unwrap().get_str("url"),
            Some("https://github.com/ada/herdr/pull/9")
        );
    }

    #[test]
    fn brief_budget_excludes_sections_and_records_truncation() {
        let (snapshot, root, refs) = fixture();
        let brief = build_with_budget("issue", &snapshot, &root, &refs, 30, Some("t"));
        let sections = sections(&brief);
        let excluded: Vec<&Value> = sections
            .iter()
            .filter(|section| section.get_bool("included") == Some(false))
            .collect();
        assert!(!excluded.is_empty());
        for section in &excluded {
            assert_eq!(section.get_str("truncationReason"), Some("budget"));
            assert_eq!(section.get_bool("truncated"), Some(true));
        }
        let budget = brief.get("budget").unwrap();
        assert!(budget.get_u64("estimatedTokens").unwrap() <= 30);
        assert!(budget.get_u64("truncatedSections").unwrap() >= 1);
        assert!(brief
            .get("warnings")
            .unwrap()
            .as_arr()
            .unwrap()
            .iter()
            .any(|warning| warning.as_str().unwrap().contains("task brief truncated")));
    }

    #[test]
    fn brief_truncates_long_sections_and_records_reason() {
        let (snapshot, root, refs) = fixture();
        let long = "x".repeat(MAX_COMMENT_CHARS + 100);
        let mut value = snapshot.clone();
        if let Value::Obj(fields) = &mut value {
            for (key, field) in fields.iter_mut() {
                if key == "conversation" {
                    *field = Value::parse(&format!(
                        r#"{{"comments":[{{"user":{{"login":"bob"}},"body":"{long}"}}],"reviews":[]}}"#
                    ))
                    .unwrap();
                }
            }
        }
        let brief = build_with_budget("issue", &value, &root, &refs, 8000, Some("t"));
        let comment = sections(&brief)
            .iter()
            .find(|section| section.get_str("kind") == Some("discussion"))
            .unwrap();
        assert_eq!(comment.get_bool("truncated"), Some(true));
        assert_eq!(comment.get_str("truncationReason"), Some("section-limit"));
        assert!(comment.get_str("content").unwrap().chars().count() <= MAX_COMMENT_CHARS + 1);
    }

    #[test]
    fn repository_guidance_is_only_included_when_available_and_is_trusted() {
        let (snapshot, root, refs) = fixture();
        let brief = build_with_budget("issue", &snapshot, &root, &refs, 8000, Some("t"));
        assert!(!sections(&brief)
            .iter()
            .any(|section| section.get_str("kind") == Some("repository-guidance")));

        let dir = std::env::temp_dir().join(format!(
            "herdr-flints-brief-guidance-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let guidance = "x".repeat(MAX_GUIDANCE_CHARS + 50);
        std::fs::write(dir.join("AGENTS.md"), &guidance).unwrap();
        let mut value = snapshot.clone();
        if let Value::Obj(fields) = &mut value {
            for (key, field) in fields.iter_mut() {
                if key == "workspace" {
                    *field = jsonval::obj(vec![
                        ("root", jsonval::string(dir.to_string_lossy())),
                        ("owner", jsonval::string("ada")),
                        ("repo", jsonval::string("herdr")),
                    ]);
                }
            }
        }
        let brief = build_with_budget("issue", &value, &root, &refs, 8000, Some("t"));
        let guidance = sections(&brief)
            .iter()
            .find(|section| section.get_str("kind") == Some("repository-guidance"))
            .expect("guidance section");
        assert_eq!(guidance.get_bool("included"), Some(true));
        assert_eq!(guidance.get_bool("truncated"), Some(true));
        assert_eq!(guidance.get_str("truncationReason"), Some("section-limit"));
        assert_eq!(
            guidance
                .get("provenance")
                .unwrap()
                .get_bool("trustedForInstructions"),
            Some(true)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn warnings_include_reference_failures() {
        let (mut snapshot, root, refs) = fixture();
        if let Value::Obj(fields) = &mut snapshot {
            for (key, field) in fields.iter_mut() {
                if key == "referenceCounts" {
                    *field = Value::parse(
                        r#"{"total":0,"issues":0,"prs":0,"truncated":false,"warnings":[],"errors":[{"stage":"timeline","kind":"rate_limit","message":"API rate limit exceeded"}]}"#,
                    )
                    .unwrap();
                }
            }
        }
        let empty = jsonval::arr(Vec::new());
        let brief = build_with_budget("issue", &snapshot, &root, &empty, 8000, Some("t"));
        let warnings = warning_lines(&brief);
        assert!(warnings
            .iter()
            .any(|warning| warning.contains("incomplete-context")));
        assert!(warnings
            .iter()
            .any(|warning| warning.contains("rate_limit")));
        let _ = refs;
    }
}

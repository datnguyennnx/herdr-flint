use crate::gh;
use crate::json::escape;
use crate::jsonval::{self, Value};
use crate::repo::{Failure, Repo};

const MAX_REFS: usize = 20;
const MAX_CROSS_REPO_REFS: usize = 10;

pub fn empty() -> (Value, Value) {
    (
        jsonval::arr(Vec::new()),
        counts_json_with(0, 0, 0, false, Vec::new(), Vec::new()),
    )
}

fn counts_json_with(
    total: u64,
    issues: u64,
    prs: u64,
    truncated: bool,
    warnings: Vec<String>,
    errors: Vec<Value>,
) -> Value {
    jsonval::obj(vec![
        ("total", jsonval::number(total)),
        ("issues", jsonval::number(issues)),
        ("prs", jsonval::number(prs)),
        ("truncated", Value::Bool(truncated)),
        (
            "warnings",
            jsonval::arr(warnings.into_iter().map(jsonval::string).collect()),
        ),
        ("errors", jsonval::arr(errors)),
    ])
}

struct Edge {
    slug: String,
    number: u64,
    relation: String,
    source: String,
    relations: Vec<Value>,
}

struct Collector {
    edges: Vec<Edge>,
    truncated: bool,
    root_slug: String,
    root_number: u64,
    warnings: Vec<String>,
    errors: Vec<Value>,
}

impl Collector {
    fn new(root_slug: String, root_number: u64) -> Self {
        Self {
            edges: Vec::new(),
            truncated: false,
            root_slug,
            root_number,
            warnings: Vec::new(),
            errors: Vec::new(),
        }
    }

    fn record_error(&mut self, stage: &str, kind: &str, message: &str) {
        let classified = classify_error(kind, message);
        let clean = super::sanitize_inline(message, 300);
        self.errors.push(jsonval::obj(vec![
            ("stage", jsonval::string(stage)),
            ("kind", jsonval::string(classified)),
            ("message", jsonval::string(clean.clone())),
        ]));
        self.warnings.push(format!(
            "references: {stage} failed ({classified}): {clean}"
        ));
    }

    fn add(&mut self, slug: Option<String>, number: u64, relation: &str, source: &str) {
        if number == 0 {
            return;
        }
        let slug = slug.unwrap_or_else(|| self.root_slug.clone());
        if slug.is_empty()
            || (slug.eq_ignore_ascii_case(&self.root_slug) && number == self.root_number)
        {
            return;
        }
        let entry = jsonval::obj(vec![
            ("type", jsonval::string(relation)),
            ("source", jsonval::string(source)),
        ]);
        if let Some(edge) = self
            .edges
            .iter_mut()
            .find(|edge| edge.slug.eq_ignore_ascii_case(&slug) && edge.number == number)
        {
            let duplicate = edge.relations.iter().any(|existing| {
                existing.get_str("type") == Some(relation)
                    && existing.get_str("source") == Some(source)
            });
            if !duplicate {
                edge.relations.push(entry);
            }
            return;
        }
        if self.edges.len() >= MAX_REFS {
            self.truncated = true;
            return;
        }
        if !slug.eq_ignore_ascii_case(&self.root_slug) {
            let cross_repo = self
                .edges
                .iter()
                .filter(|edge| !edge.slug.eq_ignore_ascii_case(&self.root_slug))
                .count();
            if cross_repo >= MAX_CROSS_REPO_REFS {
                self.truncated = true;
                return;
            }
        }
        self.edges.push(Edge {
            slug,
            number,
            relation: relation.to_string(),
            source: source.to_string(),
            relations: vec![entry],
        });
    }
}

fn classify_error(kind: &str, message: &str) -> &'static str {
    if kind == "missing" || kind == "parse" {
        return if kind == "missing" {
            "missing"
        } else {
            "parse"
        };
    }
    let lower = message.to_ascii_lowercase();
    if lower.contains("rate limit") || lower.contains("secondary rate") || lower.contains("429") {
        return "rate_limit";
    }
    if kind == "auth"
        || lower.contains("auth")
        || lower.contains("permission")
        || lower.contains("forbidden")
        || lower.contains("401")
        || lower.contains("403")
    {
        return "permission";
    }
    if kind == "gh_missing"
        || lower.contains("not found")
        || lower.contains("404")
        || lower.contains("could not resolve")
        || lower.contains("no such")
    {
        return "missing";
    }
    "other"
}

pub fn resolve(repo: &Repo, gh: &str, kind: &str, root: &Value) -> Result<(Value, Value), Failure> {
    resolve_with_timeline(repo, gh, kind, root, None)
}

pub fn resolve_with_timeline(
    repo: &Repo,
    gh: &str,
    kind: &str,
    root: &Value,
    prefetched_timeline: Option<Result<String, Failure>>,
) -> Result<(Value, Value), Failure> {
    let root_slug = repo.slug();
    let root_number = root
        .get("subject")
        .and_then(|subject| subject.get_u64("number"))
        .unwrap_or(0);
    let mut collector = Collector::new(root_slug.clone(), root_number);
    if kind == "issue" {
        collect_issue_links(&mut collector, &root_slug, root);
        if let Some(events) = root
            .get("conversation")
            .and_then(|conversation| conversation.get("timeline"))
            .and_then(Value::as_arr)
        {
            collect_timeline(&mut collector, events, &root_slug);
        }
    } else if kind == "pr" {
        collect_pr_links(&mut collector, &root_slug, root);
        let timeline = match prefetched_timeline {
            Some(result) => result,
            None => {
                let endpoint = format!(
                    "repos/{}/issues/{}/timeline?per_page=100",
                    repo.slug(),
                    root_number
                );
                gh::api_pages(gh, &endpoint).map_err(Failure::from)
            }
        };
        match timeline {
            Ok(raw) => match Value::parse(&raw) {
                Ok(value) => {
                    if let Some(events) = value.as_arr() {
                        collect_timeline(&mut collector, events, &root_slug);
                    } else {
                        collector.record_error(
                            "timeline",
                            "parse",
                            "timeline response was not a JSON array",
                        );
                    }
                }
                Err(error) => collector.record_error("timeline", "parse", &error),
            },
            Err(error) => collector.record_error("timeline", error.kind, &error.message),
        }
    }
    collect_text_refs(&mut collector, root, kind);
    if collector.edges.is_empty() {
        if collector.truncated {
            collector
                .warnings
                .push("references: list truncated by reference limits".to_string());
        }
        return Ok((
            jsonval::arr(Vec::new()),
            counts_json_with(
                0,
                0,
                0,
                collector.truncated,
                collector.warnings,
                collector.errors,
            ),
        ));
    }
    let query = build_query(&collector.edges);
    let body = gh::graphql(gh, &query, ".data").map_err(Failure::from)?;
    let response = Value::parse(&body)
        .map_err(|error| Failure::new("parse", format!("references: {error}")))?;
    if response.as_obj().is_none() {
        return Err(Failure::new("parse", "references: expected a JSON object"));
    }
    let mut refs = Vec::new();
    let mut issues = 0u64;
    let mut prs = 0u64;
    let mut missing = Vec::new();
    for (index, edge) in collector.edges.iter().enumerate() {
        let alias = format!("q{index}");
        let Some(node) = response.get(&alias) else {
            missing.push(index);
            continue;
        };
        let Some(item) = node.get("item") else {
            missing.push(index);
            continue;
        };
        if item.as_obj().is_none() {
            missing.push(index);
            continue;
        }
        let kind = if item.get_str("__typename") == Some("PullRequest") {
            "pr"
        } else {
            "issue"
        };
        if kind == "pr" {
            prs += 1;
        } else {
            issues += 1;
        }
        refs.push(build_ref(kind, edge, item));
    }
    for index in missing {
        collector.record_error(
            "graphql",
            "missing",
            &format!("reference q{index} was not returned (missing or inaccessible)"),
        );
    }
    if collector.truncated {
        collector
            .warnings
            .push("references: list truncated by reference limits".to_string());
    }
    let total = refs.len() as u64;
    Ok((
        jsonval::arr(refs),
        counts_json_with(
            total,
            issues,
            prs,
            collector.truncated,
            collector.warnings,
            collector.errors,
        ),
    ))
}

fn collect_issue_links(collector: &mut Collector, root_slug: &str, root: &Value) {
    let Some(items) = root
        .get("links")
        .and_then(|links| links.get("linkedPullRequests"))
        .and_then(Value::as_arr)
    else {
        return;
    };
    for item in items {
        let number = item.get_u64("number").unwrap_or(0);
        let slug = item
            .get_str("url")
            .and_then(github_url_slug)
            .unwrap_or_else(|| root_slug.to_string());
        collector.add(Some(slug), number, "linked-pull-request", "links");
    }
}

fn collect_pr_links(collector: &mut Collector, root_slug: &str, root: &Value) {
    let Some(items) = root
        .get("links")
        .and_then(|links| links.get("closingIssues"))
        .and_then(Value::as_arr)
    else {
        return;
    };
    for item in items {
        let number = item.get_u64("number").unwrap_or(0);
        let slug = item
            .get("repository")
            .and_then(|repository| repository.get_str("nameWithOwner"))
            .map(str::to_string)
            .or_else(|| item.get_str("url").and_then(github_url_slug))
            .unwrap_or_else(|| root_slug.to_string());
        collector.add(Some(slug), number, "closing-issue", "links");
    }
}

fn collect_timeline(collector: &mut Collector, events: &[Value], root_slug: &str) {
    for event in events {
        if event.get_str("event") != Some("cross-referenced") {
            continue;
        }
        let Some(issue) = event.get("source").and_then(|source| source.get("issue")) else {
            continue;
        };
        let number = issue.get_u64("number").unwrap_or(0);
        let slug = issue
            .get_str("repository_url")
            .and_then(repository_url_slug)
            .unwrap_or_else(|| root_slug.to_string());
        collector.add(Some(slug), number, "cross-referenced", "timeline");
    }
}

fn collect_text_refs(collector: &mut Collector, root: &Value, kind: &str) {
    let body = if kind == "issue" {
        root.get("issue").and_then(|issue| issue.get_str("body"))
    } else {
        root.get("subject")
            .and_then(|subject| subject.get_str("body"))
    };
    if let Some(body) = body {
        scan_into(collector, body, "body");
    }
    if let Some(comments) = root
        .get("conversation")
        .and_then(|conversation| conversation.get("comments"))
        .and_then(Value::as_arr)
    {
        for comment in comments {
            if let Some(body) = comment.get_str("body") {
                let source = format!("comment:{}", id_text(comment));
                scan_into(collector, body, &source);
            }
        }
    }
    if kind != "pr" {
        return;
    }
    if let Some(reviews) = root
        .get("conversation")
        .and_then(|conversation| conversation.get("reviews"))
        .and_then(Value::as_arr)
    {
        for review in reviews {
            if let Some(body) = review.get_str("body") {
                let source = format!("review:{}", id_text(review));
                scan_into(collector, body, &source);
            }
        }
    }
    if let Some(threads) = root.get("threads").and_then(Value::as_arr) {
        for thread in threads {
            let source = format!("thread:{}", id_text(thread));
            let comments = thread
                .get("comments")
                .and_then(|comments| {
                    comments
                        .get("nodes")
                        .and_then(Value::as_arr)
                        .or_else(|| comments.as_arr())
                })
                .unwrap_or(&[]);
            for comment in comments {
                if let Some(body) = comment.get_str("body") {
                    scan_into(collector, body, &source);
                }
            }
        }
    }
}

fn scan_into(collector: &mut Collector, text: &str, source: &str) {
    for (slug, number) in scan_text_refs(text) {
        collector.add(slug, number, "mentioned", source);
    }
}

fn id_text(item: &Value) -> String {
    match item.get("id") {
        Some(Value::Num(value)) => value.clone(),
        Some(Value::Str(value)) => value.clone(),
        _ => item
            .get_u64("databaseId")
            .map(|value| value.to_string())
            .unwrap_or_else(|| "unknown".to_string()),
    }
}

fn build_query(edges: &[Edge]) -> String {
    let mut query = String::from("query {");
    for (index, edge) in edges.iter().enumerate() {
        let (owner, name) = edge.slug.split_once('/').unwrap_or((&edge.slug, ""));
        query.push_str(&format!(
            r#" q{index}: repository(owner: "{owner}", name: "{name}") {{ item: issueOrPullRequest(number: {number}) {{ __typename ... on Issue {{ number title state stateReason url updatedAt author {{ login }} labels(first: 10) {{ nodes {{ name color }} }} }} ... on PullRequest {{ number title state isDraft url updatedAt author {{ login }} labels(first: 10) {{ nodes {{ name color }} }} additions deletions changedFiles reviewDecision mergeable headRefName baseRefName }} }} }}"#,
            index = index,
            owner = escape(owner),
            name = escape(name),
            number = edge.number,
        ));
    }
    query.push_str(" }");
    query
}

fn build_ref(kind: &str, edge: &Edge, item: &Value) -> Value {
    let number = item.get_u64("number").unwrap_or(edge.number);
    let author = item
        .get("author")
        .and_then(|author| author.get_str("login"));
    let mut fields: Vec<(&str, Value)> = vec![
        ("kind", jsonval::string(kind)),
        ("repo", jsonval::string(edge.slug.as_str())),
        ("number", jsonval::number(number)),
        ("url", jsonval::opt_str(item.get_str("url"))),
        ("title", jsonval::opt_str(item.get_str("title"))),
        ("state", jsonval::opt_str(item.get_str("state"))),
    ];
    if kind == "pr" {
        fields.push((
            "isDraft",
            item.get("isDraft").cloned().unwrap_or(Value::Null),
        ));
    } else {
        fields.push(("stateReason", jsonval::opt_str(item.get_str("stateReason"))));
    }
    fields.push(("author", jsonval::opt_str(author)));
    fields.push(("labels", labels_of(item)));
    fields.push(("updatedAt", jsonval::opt_str(item.get_str("updatedAt"))));
    if kind == "pr" {
        for key in [
            "additions",
            "deletions",
            "changedFiles",
            "reviewDecision",
            "mergeable",
            "headRefName",
            "baseRefName",
        ] {
            fields.push((key, item.get(key).cloned().unwrap_or(Value::Null)));
        }
    }
    fields.push(("relations", jsonval::arr(edge.relations.clone())));
    fields.push(("relation", jsonval::string(edge.relation.as_str())));
    fields.push(("source", jsonval::string(edge.source.as_str())));
    jsonval::obj(fields)
}

fn labels_of(item: &Value) -> Value {
    item.get("labels")
        .and_then(|labels| labels.get("nodes"))
        .and_then(Value::as_arr)
        .map(|items| jsonval::arr(items.to_vec()))
        .unwrap_or_else(|| jsonval::arr(Vec::new()))
}

fn github_url_slug(url: &str) -> Option<String> {
    let rest = strip_prefix_ci(url, "https://github.com/")
        .or_else(|| strip_prefix_ci(url, "http://github.com/"))?;
    let mut parts = rest.split('/');
    let owner = parts.next()?;
    let name = parts.next()?;
    if owner.is_empty() || name.is_empty() {
        return None;
    }
    Some(format!("{owner}/{name}"))
}

fn repository_url_slug(url: &str) -> Option<String> {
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

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let bytes = text.as_bytes();
    let wanted = prefix.as_bytes();
    if bytes.len() >= wanted.len() && bytes[..wanted.len()].eq_ignore_ascii_case(wanted) {
        Some(&text[prefix.len()..])
    } else {
        None
    }
}

pub fn scan_text_refs(text: &str) -> Vec<(Option<String>, u64)> {
    let mut refs = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in text.lines() {
        let (indent_bytes, indent_cols) = leading_indent(line);
        let trimmed = &line[indent_bytes..];
        if let Some((marker, min_len)) = fence {
            if indent_cols <= 3 && fence_close(trimmed, marker, min_len) {
                fence = None;
            }
            continue;
        }
        if indent_cols >= 4 {
            continue;
        }
        if let Some(opening) = fence_open(trimmed) {
            fence = Some(opening);
            continue;
        }
        scan_line(line, &mut refs);
    }
    refs
}

fn leading_indent(line: &str) -> (usize, usize) {
    let mut bytes = 0usize;
    let mut cols = 0usize;
    for character in line.chars() {
        match character {
            ' ' => {
                bytes += 1;
                cols += 1;
            }
            '\t' => {
                bytes += 1;
                cols += 4;
            }
            _ => break,
        }
    }
    (bytes, cols)
}

fn fence_open(trimmed: &str) -> Option<(char, usize)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let run = trimmed
        .chars()
        .take_while(|character| *character == first)
        .count();
    if run < 3 {
        return None;
    }
    if first == '`' && trimmed[run..].contains('`') {
        return None;
    }
    Some((first, run))
}

fn fence_close(trimmed: &str, marker: char, min_len: usize) -> bool {
    let run = trimmed
        .chars()
        .take_while(|character| *character == marker)
        .count();
    run >= min_len && trimmed[run..].trim().is_empty()
}

fn scan_line(line: &str, refs: &mut Vec<(Option<String>, u64)>) {
    let bytes = line.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if (byte == b'h' || byte == b'H') && boundary_before(line, index) {
            if let Some((slug, number, end)) = match_url(line, index) {
                push_ref(refs, Some(slug), number);
                index = end;
                continue;
            }
        }
        if is_slug_char(byte) && boundary_before(line, index) {
            if let Some((slug, number, end)) = match_slug_ref(line, index) {
                push_ref(refs, Some(slug), number);
                index = end;
                continue;
            }
        }
        if (byte == b'g' || byte == b'G') && boundary_before(line, index) {
            if let Some((number, end)) = match_gh_ref(line, index) {
                push_ref(refs, None, number);
                index = end;
                continue;
            }
        }
        if byte == b'#' && boundary_before(line, index) {
            if let Some((number, end)) = match_hash_ref(line, index) {
                push_ref(refs, None, number);
                index = end;
                continue;
            }
        }
        index += 1;
    }
}

fn push_ref(refs: &mut Vec<(Option<String>, u64)>, slug: Option<String>, number: u64) {
    if number == 0 {
        return;
    }
    let duplicate = refs.iter().any(|(existing_slug, existing_number)| {
        *existing_number == number
            && match (existing_slug, &slug) {
                (None, None) => true,
                (Some(left), Some(right)) => left.eq_ignore_ascii_case(right),
                _ => false,
            }
    });
    if !duplicate {
        refs.push((slug, number));
    }
}

fn match_url(line: &str, index: usize) -> Option<(String, u64, usize)> {
    let rest = &line[index..];
    let after_scheme = strip_prefix_ci(rest, "https://github.com/")
        .or_else(|| strip_prefix_ci(rest, "http://github.com/"))?;
    let bytes = after_scheme.as_bytes();
    let mut owner_end = 0;
    while owner_end < bytes.len() && is_slug_char(bytes[owner_end]) {
        owner_end += 1;
    }
    if owner_end == 0 || owner_end >= bytes.len() || bytes[owner_end] != b'/' {
        return None;
    }
    let owner = &after_scheme[..owner_end];
    let rest = &after_scheme[owner_end + 1..];
    let bytes = rest.as_bytes();
    let mut repo_end = 0;
    while repo_end < bytes.len() && is_slug_char(bytes[repo_end]) {
        repo_end += 1;
    }
    if repo_end == 0 {
        return None;
    }
    let repo = &rest[..repo_end];
    let rest = &rest[repo_end..];
    let after = strip_prefix_ci(rest, "/issues/").or_else(|| strip_prefix_ci(rest, "/pull/"))?;
    let (number, digits) = leading_number(after)?;
    let end = line.len() - after.len() + digits;
    if !clean_end(line, end) {
        return None;
    }
    Some((format!("{owner}/{repo}"), number, end))
}

fn match_slug_ref(line: &str, index: usize) -> Option<(String, u64, usize)> {
    let rest = &line[index..];
    let bytes = rest.as_bytes();
    let mut owner_end = 0;
    while owner_end < bytes.len() && is_slug_char(bytes[owner_end]) {
        owner_end += 1;
    }
    if owner_end == 0 || owner_end >= bytes.len() || bytes[owner_end] != b'/' {
        return None;
    }
    let owner = &rest[..owner_end];
    let rest = &rest[owner_end + 1..];
    let bytes = rest.as_bytes();
    let mut repo_end = 0;
    while repo_end < bytes.len() && is_slug_char(bytes[repo_end]) {
        repo_end += 1;
    }
    if repo_end == 0 || repo_end >= bytes.len() || bytes[repo_end] != b'#' {
        return None;
    }
    let repo = &rest[..repo_end];
    let after = &rest[repo_end + 1..];
    let (number, digits) = leading_number(after)?;
    let end = line.len() - after.len() + digits;
    if !clean_end(line, end) {
        return None;
    }
    Some((format!("{owner}/{repo}"), number, end))
}

fn match_gh_ref(line: &str, index: usize) -> Option<(u64, usize)> {
    let rest = &line[index..];
    let after = strip_prefix_ci(rest, "gh-")?;
    let (number, digits) = leading_number(after)?;
    let end = line.len() - after.len() + digits;
    if !clean_end(line, end) {
        return None;
    }
    Some((number, end))
}

fn match_hash_ref(line: &str, index: usize) -> Option<(u64, usize)> {
    let after = &line[index + 1..];
    let (number, digits) = leading_number(after)?;
    let end = index + 1 + digits;
    if !clean_end(line, end) {
        return None;
    }
    Some((number, end))
}

fn leading_number(text: &str) -> Option<(u64, usize)> {
    let bytes = text.as_bytes();
    let mut index = 0;
    let mut value: u64 = 0;
    let mut overflow = false;
    while index < bytes.len() && bytes[index].is_ascii_digit() {
        let digit = u64::from(bytes[index] - b'0');
        match value
            .checked_mul(10)
            .and_then(|next| next.checked_add(digit))
        {
            Some(next) => value = next,
            None => overflow = true,
        }
        index += 1;
    }
    if index == 0 || overflow {
        return None;
    }
    Some((value, index))
}

fn is_slug_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-')
}

fn boundary_before(line: &str, index: usize) -> bool {
    match line[..index].chars().next_back() {
        None => true,
        Some(previous) => {
            !(previous.is_alphanumeric() || matches!(previous, '_' | '.' | '-' | '/' | '#' | '@'))
        }
    }
}

fn clean_end(line: &str, end: usize) -> bool {
    match line[end..].chars().next() {
        None => true,
        Some(next) => !(next.is_alphanumeric() || next == '_'),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;
    use crate::repo;

    #[test]
    fn scan_finds_url_slug_hash_and_gh_refs() {
        let text = "See https://github.com/ada/herdr/issues/7 and bob/other#42, plus #9 and gh-12.";
        assert_eq!(
            scan_text_refs(text),
            vec![
                (Some("ada/herdr".to_string()), 7),
                (Some("bob/other".to_string()), 42),
                (None, 9),
                (None, 12),
            ]
        );
    }

    #[test]
    fn scan_ignores_fences_zeros_duplicates_and_words() {
        let text = "```\n#1 ada/herdr#2\n```\n#3 #3 #0 GH-0 foo#4 abc#5 GH-99x\nhttps://github.com/ada/herdr/pull/6#discussion_r1";
        assert_eq!(
            scan_text_refs(text),
            vec![(None, 3), (Some("ada/herdr".to_string()), 6)]
        );
    }

    #[test]
    fn scan_handles_overflow_without_panicking() {
        let text = "https://github.com/ada/herdr/issues/999999999999999999999999 #999999999999999999999999";
        assert!(scan_text_refs(text).is_empty());
    }

    #[test]
    fn scan_requires_url_boundary_and_unicode_ref_boundary() {
        assert!(scan_text_refs("xhttps://github.com/ada/herdr/issues/1").is_empty());
        assert!(scan_text_refs("(https://github.com/ada/herdr/issues/1)").len() == 1);
        assert!(scan_text_refs("#12é").is_empty());
        assert!(scan_text_refs("é#12").is_empty());
        assert_eq!(scan_text_refs("see #12, please"), vec![(None, 12)]);
    }

    #[test]
    fn scan_skips_tilde_and_indented_fences_and_code_blocks() {
        let text = "~~~\n#1 ada/herdr#2\n~~~\n    #3\n\t#4\n   ```\n#5\n   ```\n#6";
        assert_eq!(scan_text_refs(text), vec![(None, 6)]);
    }

    #[test]
    fn scan_dedupes_slugs_case_insensitively() {
        assert_eq!(
            scan_text_refs("Ada/Herdr#7 ada/herdr#7 ADA/HERDR#7"),
            vec![(Some("Ada/Herdr".to_string()), 7)]
        );
    }

    #[test]
    fn collector_caps_cross_repo_refs() {
        let mut collector = Collector::new("ada/herdr".to_string(), 1);
        collector.add(Some("Ada/Herdr".to_string()), 2, "mentioned", "body");
        for number in 1..=30u64 {
            collector.add(
                Some(format!("other/repo{}", number % 3)),
                number,
                "mentioned",
                "body",
            );
            collector.add(Some("ADA/HERDR".to_string()), 2, "mentioned", "comment");
        }
        let cross_repo = collector
            .edges
            .iter()
            .filter(|edge| !edge.slug.eq_ignore_ascii_case("ada/herdr"))
            .count();
        assert!(cross_repo <= MAX_CROSS_REPO_REFS);
        assert!(collector.truncated);
        assert_eq!(
            collector
                .edges
                .iter()
                .find(|edge| edge.slug.eq_ignore_ascii_case("ada/herdr") && edge.number == 2)
                .unwrap()
                .relations
                .len(),
            2
        );
    }

    #[test]
    fn resolve_preserves_refs_when_timeline_fetch_fails() {
        let response = r#"{"q0":{"item":{"__typename":"Issue","number":9,"title":"Related","state":"OPEN","stateReason":null,"url":"https://github.com/ada/herdr/issues/9","updatedAt":"2026-01-03T00:00:00Z","author":{"login":"bob"},"labels":{"nodes":[]}}}}"#;
        let script = format!(
            "#!/bin/sh\ncase \"$*\" in\n  *graphql*) printf '%s' '{response}' ;;\n  *timeline*) echo 'API rate limit exceeded' >&2; exit 1 ;;\n  *) exit 1 ;;\nesac\n"
        );
        let gh = FakeGh::new("problem-refs-partial", &script);
        let repo = repo::sample();
        let root = Value::parse(
            r#"{"subject":{"repo":"ada/herdr","number":7,"body":"see #9"},"conversation":{"comments":[],"reviews":[]},"links":{"closingIssues":[]}}"#,
        )
        .unwrap();
        let (refs, counts) = resolve(&repo, gh.path.to_str().unwrap(), "pr", &root).unwrap();
        assert_eq!(refs.as_arr().map(|items| items.len()), Some(1));
        let errors = counts.get("errors").unwrap().as_arr().unwrap();
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].get_str("stage"), Some("timeline"));
        assert_eq!(errors[0].get_str("kind"), Some("rate_limit"));
        let warnings = counts.get("warnings").unwrap().as_arr().unwrap();
        assert!(warnings
            .iter()
            .any(|warning| warning.as_str().unwrap().contains("rate_limit")));
    }

    #[test]
    fn classify_error_distinguishes_missing_permission_and_rate_limit() {
        assert_eq!(classify_error("gh_missing", "gh not found"), "missing");
        assert_eq!(
            classify_error("gh_failed", "HTTP 404: Not Found"),
            "missing"
        );
        assert_eq!(classify_error("auth", "Run gh auth login"), "permission");
        assert_eq!(
            classify_error("gh_failed", "HTTP 403: Forbidden"),
            "permission"
        );
        assert_eq!(
            classify_error("gh_failed", "API rate limit exceeded"),
            "rate_limit"
        );
        assert_eq!(classify_error("gh_failed", "boom"), "other");
    }

    #[test]
    fn resolve_merges_edges_and_returns_previews() {
        let response = r#"{"q0":{"item":{"__typename":"PullRequest","number":9,"title":"Fix","state":"OPEN","isDraft":false,"url":"https://github.com/ada/herdr/pull/9","updatedAt":"2026-01-03T00:00:00Z","author":{"login":"bob"},"labels":{"nodes":[{"name":"bug","color":"ff0000"}]},"additions":14,"deletions":3,"changedFiles":2,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","headRefName":"fix","baseRefName":"main"}}}"#;
        let script = format!("#!/bin/sh\nprintf '%s' '{response}'\n");
        let gh = FakeGh::new("problem-refs-resolve", &script);
        let repo = repo::sample();
        let root = Value::parse(
            r#"{"subject":{"repo":"ada/herdr","number":7},"issue":{"body":"fixed in ada/herdr#9"},"links":{"linkedPullRequests":[{"number":9,"url":"https://github.com/ada/herdr/pull/9"}]},"conversation":{"comments":[],"timeline":[]}}"#,
        )
        .unwrap();
        let (refs, counts) = resolve(&repo, gh.path.to_str().unwrap(), "issue", &root).unwrap();
        let items = refs.as_arr().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].get_str("kind"), Some("pr"));
        assert_eq!(items[0].get_u64("number"), Some(9));
        assert_eq!(items[0].get_u64("additions"), Some(14));
        assert_eq!(items[0].get_str("relation"), Some("linked-pull-request"));
        assert_eq!(items[0].get_str("source"), Some("links"));
        assert_eq!(
            items[0].get("relations").unwrap().as_arr().unwrap().len(),
            2
        );
        assert_eq!(counts.get_u64("total"), Some(1));
        assert_eq!(counts.get_u64("prs"), Some(1));
        assert_eq!(counts.get_u64("issues"), Some(0));
    }

    #[test]
    fn resolve_returns_error_when_graphql_fails() {
        let gh = FakeGh::new("problem-refs-fail", "#!/bin/sh\nexit 1\n");
        let repo = repo::sample();
        let root = Value::parse(
            r#"{"subject":{"repo":"ada/herdr","number":7},"issue":{"body":"see #9"},"links":{"linkedPullRequests":[]},"conversation":{"comments":[],"timeline":[]}}"#,
        )
        .unwrap();
        let error = resolve(&repo, gh.path.to_str().unwrap(), "issue", &root).unwrap_err();
        assert_eq!(error.kind, "gh_failed");
    }
}

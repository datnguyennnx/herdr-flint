use crate::gh;
use crate::json::escape;
use crate::jsonval::{self, Value};
use crate::repo::{Failure, Repo};

const MAX_REFS: usize = 20;

pub fn empty() -> (Value, Value) {
    (jsonval::arr(Vec::new()), counts_json(0, 0, 0, false))
}

fn counts_json(total: u64, issues: u64, prs: u64, truncated: bool) -> Value {
    jsonval::obj(vec![
        ("total", jsonval::number(total)),
        ("issues", jsonval::number(issues)),
        ("prs", jsonval::number(prs)),
        ("truncated", Value::Bool(truncated)),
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
}

impl Collector {
    fn new(root_slug: String, root_number: u64) -> Self {
        Self {
            edges: Vec::new(),
            truncated: false,
            root_slug,
            root_number,
        }
    }

    fn add(&mut self, slug: Option<String>, number: u64, relation: &str, source: &str) {
        if number == 0 {
            return;
        }
        let slug = slug.unwrap_or_else(|| self.root_slug.clone());
        if slug.is_empty() || (slug == self.root_slug && number == self.root_number) {
            return;
        }
        let entry = jsonval::obj(vec![
            ("type", jsonval::string(relation)),
            ("source", jsonval::string(source)),
        ]);
        if let Some(edge) = self
            .edges
            .iter_mut()
            .find(|edge| edge.slug == slug && edge.number == number)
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
        self.edges.push(Edge {
            slug,
            number,
            relation: relation.to_string(),
            source: source.to_string(),
            relations: vec![entry],
        });
    }
}

pub fn resolve(
    repo: &Repo,
    gh: &str,
    kind: &str,
    root: &Value,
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
        let endpoint = format!(
            "repos/{}/issues/{}/timeline?per_page=100",
            repo.slug(),
            root_number
        );
        if let Ok(raw) = gh::api_pages(gh, &endpoint) {
            if let Ok(value) = Value::parse(&raw) {
                if let Some(events) = value.as_arr() {
                    collect_timeline(&mut collector, events, &root_slug);
                }
            }
        }
    }
    collect_text_refs(&mut collector, root, kind);
    if collector.edges.is_empty() {
        return Ok(empty());
    }
    let query = build_query(&collector.edges);
    let body = gh::graphql(gh, &query, ".data").map_err(Failure::from)?;
    let response = Value::parse(&body)
        .map_err(|error| Failure::new("parse", format!("references: {error}")))?;
    if response.as_obj().is_none() {
        return Err(Failure::new(
            "parse",
            "references: expected a JSON object",
        ));
    }
    let mut refs = Vec::new();
    let mut issues = 0u64;
    let mut prs = 0u64;
    for (index, edge) in collector.edges.iter().enumerate() {
        let alias = format!("q{index}");
        let Some(node) = response.get(&alias) else {
            continue;
        };
        let Some(item) = node.get("item") else {
            continue;
        };
        if item.as_obj().is_none() {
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
    let total = refs.len() as u64;
    Ok((
        jsonval::arr(refs),
        counts_json(total, issues, prs, collector.truncated),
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
        root.get("subject").and_then(|subject| subject.get_str("body"))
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
    let author = item.get("author").and_then(|author| author.get_str("login"));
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
    let mut in_fence = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        scan_line(line, &mut refs);
    }
    refs
}

fn scan_line(line: &str, refs: &mut Vec<(Option<String>, u64)>) {
    let bytes = line.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b'h' || byte == b'H' {
            if let Some((slug, number, end)) = match_url(line, index) {
                push_ref(refs, Some(slug), number);
                index = end;
                continue;
            }
        }
        if is_slug_char(byte) && boundary_before(bytes, index) {
            if let Some((slug, number, end)) = match_slug_ref(line, index) {
                push_ref(refs, Some(slug), number);
                index = end;
                continue;
            }
        }
        if (byte == b'g' || byte == b'G') && boundary_before(bytes, index) {
            if let Some((number, end)) = match_gh_ref(line, index) {
                push_ref(refs, None, number);
                index = end;
                continue;
            }
        }
        if byte == b'#' && boundary_before(bytes, index) {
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
    let entry = (slug, number);
    if !refs.contains(&entry) {
        refs.push(entry);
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
    if !clean_end(line.as_bytes(), end) {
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
    if !clean_end(line.as_bytes(), end) {
        return None;
    }
    Some((format!("{owner}/{repo}"), number, end))
}

fn match_gh_ref(line: &str, index: usize) -> Option<(u64, usize)> {
    let rest = &line[index..];
    let after = strip_prefix_ci(rest, "gh-")?;
    let (number, digits) = leading_number(after)?;
    let end = line.len() - after.len() + digits;
    if !clean_end(line.as_bytes(), end) {
        return None;
    }
    Some((number, end))
}

fn match_hash_ref(line: &str, index: usize) -> Option<(u64, usize)> {
    let after = &line[index + 1..];
    let (number, digits) = leading_number(after)?;
    let end = index + 1 + digits;
    if !clean_end(line.as_bytes(), end) {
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
        match value.checked_mul(10).and_then(|next| next.checked_add(digit)) {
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

fn boundary_before(bytes: &[u8], index: usize) -> bool {
    match index.checked_sub(1).and_then(|previous| bytes.get(previous)) {
        None => true,
        Some(&previous) => {
            !(previous.is_ascii_alphanumeric()
                || matches!(previous, b'_' | b'.' | b'-' | b'/' | b'#' | b'@'))
        }
    }
}

fn clean_end(bytes: &[u8], end: usize) -> bool {
    match bytes.get(end) {
        None => true,
        Some(&next) => !(next.is_ascii_alphanumeric() || next == b'_'),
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
    fn resolve_merges_edges_and_returns_previews() {
        let response = r#"{"q0":{"item":{"__typename":"PullRequest","number":9,"title":"Fix","state":"OPEN","isDraft":false,"url":"https://github.com/ada/herdr/pull/9","updatedAt":"2026-01-03T00:00:00Z","author":{"login":"bob"},"labels":{"nodes":[{"name":"bug","color":"ff0000"}]},"additions":14,"deletions":3,"changedFiles":2,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","headRefName":"fix","baseRefName":"main"}}}"#;
        let script = format!("#!/bin/sh\nprintf '%s' '{response}'\n");
        let gh = FakeGh::new("problem-refs-resolve", &script);
        let repo = repo::sample();
        let root = Value::parse(
            r#"{"subject":{"repo":"ada/herdr","number":7},"issue":{"body":"fixed in ada/herdr#9"},"links":{"linkedPullRequests":[{"number":9,"url":"https://github.com/ada/herdr/pull/9"}]},"conversation":{"comments":[],"timeline":[]}}"#,
        )
        .unwrap();
        let (refs, counts) =
            resolve(&repo, gh.path.to_str().unwrap(), "issue", &root).unwrap();
        let items = refs.as_arr().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].get_str("kind"), Some("pr"));
        assert_eq!(items[0].get_u64("number"), Some(9));
        assert_eq!(items[0].get_u64("additions"), Some(14));
        assert_eq!(items[0].get_str("relation"), Some("linked-pull-request"));
        assert_eq!(items[0].get_str("source"), Some("links"));
        assert_eq!(items[0].get("relations").unwrap().as_arr().unwrap().len(), 2);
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

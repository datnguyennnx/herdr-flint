use crate::gh;
use crate::jsonval::{self, Value};
use crate::repo::{self, Failure, Repo};
use std::path::Path;

const FIELDS: &str = "number,title,author,labels,updatedAt,url";

pub fn run(
    repo_dir: &Path,
    gh: &str,
    limit: usize,
    search: Option<&str>,
) -> Result<Value, Failure> {
    let repo = repo::resolve(repo_dir)?;
    run_for(&repo, gh, limit, search)
}

fn run_for(repo: &Repo, gh: &str, limit: usize, search: Option<&str>) -> Result<Value, Failure> {
    let raw = gh::array(Path::new(gh), &gh_args(repo, limit, search)).map_err(Failure::from)?;
    let items = parse_items(&raw)?;
    Ok(envelope(repo, items))
}

fn parse_items(raw: &str) -> Result<Value, Failure> {
    let value =
        Value::parse(raw).map_err(|error| Failure::new("parse", format!("issues: {error}")))?;
    if value.as_arr().is_none() {
        return Err(Failure::new("parse", "issues: expected a JSON array"));
    }
    Ok(value)
}

fn gh_args(repo: &Repo, limit: usize, search: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "issue".to_string(),
        "list".to_string(),
        "--repo".to_string(),
        repo.slug(),
        "--state".to_string(),
        "open".to_string(),
        "--limit".to_string(),
        limit.to_string(),
    ];
    if let Some(search) = search {
        args.push("--search".to_string());
        args.push(search.to_string());
    }
    args.push("--json".to_string());
    args.push(FIELDS.to_string());
    args
}

fn envelope(repo: &Repo, items: Value) -> Value {
    let workspace = jsonval::obj(vec![
        ("root", jsonval::string(repo.root.clone())),
        ("owner", jsonval::string(repo.owner.clone())),
        ("repo", jsonval::string(repo.name.clone())),
    ]);
    let capabilities = jsonval::obj(vec![
        ("read", Value::Bool(true)),
        ("write", Value::Bool(false)),
    ]);
    jsonval::obj(vec![
        ("schemaVersion", jsonval::string("flints.issue.list/v1")),
        ("kind", jsonval::string("issue")),
        ("workspace", workspace),
        ("items", items),
        ("capabilities", capabilities),
    ])
}

pub fn render_md(v: &Value) -> String {
    let items = v.get("items").and_then(Value::as_arr).unwrap_or(&[]);
    let mut lines = vec![format!("Open issues ({})", items.len())];
    if items.is_empty() {
        lines.push(String::new());
        lines.push("No open issues.".to_string());
    } else {
        lines.extend(items.iter().filter_map(issue_line));
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn issue_line(item: &Value) -> Option<String> {
    let mut head: Vec<String> = Vec::new();
    if let Some(number) = item.get_u64("number") {
        head.push(format!("#{number}"));
    }
    if let Some(title) = item.get_str("title").filter(|text| !text.is_empty()) {
        head.push(title.to_string());
    }
    let mut meta: Vec<&str> = Vec::new();
    if let Some(author) = item.get("author").and_then(login_of) {
        meta.push(author);
    }
    if let Some(updated) = item.get_str("updatedAt").filter(|text| !text.is_empty()) {
        meta.push(updated);
    }
    if head.is_empty() && meta.is_empty() {
        return None;
    }
    let mut line = String::from("- ");
    line.push_str(&head.join(" "));
    if !meta.is_empty() {
        if !head.is_empty() {
            line.push_str(" — ");
        }
        line.push_str(&meta.join(" · "));
    }
    Some(line)
}

fn login_of(value: &Value) -> Option<&str> {
    value.as_str().or_else(|| value.get_str("login"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;
    use crate::repo;

    const ISSUES_JSON: &str = r#"[{"number":7,"title":"Flaky test","author":{"login":"ada"},"labels":[],"updatedAt":"2026-01-01T00:00:00Z","url":"https://github.com/ada/herdr/issues/7"}]"#;

    #[test]
    fn list_args_request_open_issues() {
        let repo = repo::sample();
        let expected: Vec<String> = [
            "issue",
            "list",
            "--repo",
            "ada/herdr",
            "--state",
            "open",
            "--limit",
            "30",
            "--json",
            "number,title,author,labels,updatedAt,url",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        let args = gh_args(&repo, 30, None);
        assert_eq!(args, expected);
        assert!(!args.iter().any(|arg| arg == "--search"));
    }

    #[test]
    fn list_args_append_search_before_json() {
        let repo = repo::sample();
        let args = gh_args(&repo, 30, Some("fix crash"));
        let expected: Vec<String> = [
            "issue",
            "list",
            "--repo",
            "ada/herdr",
            "--state",
            "open",
            "--limit",
            "30",
            "--search",
            "fix crash",
            "--json",
            "number,title,author,labels,updatedAt,url",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        assert_eq!(args, expected);
        let search = args.iter().position(|arg| arg == "--search").unwrap();
        let json = args.iter().position(|arg| arg == "--json").unwrap();
        assert_eq!(args[search + 1], "fix crash");
        assert!(search < json);
        assert_eq!(args.iter().filter(|arg| arg.contains("fix")).count(), 1);
    }

    #[test]
    fn run_passes_the_exact_gh_arguments() {
        let script = format!(
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '%s' '{ISSUES_JSON}'\n"
        );
        let gh = FakeGh::new("issue-list-args", &script);
        let repo = repo::sample();
        run_for(&repo, gh.path.to_str().unwrap(), 30, None).unwrap();
        let recorded = std::fs::read_to_string(format!("{}.args", gh.path.display())).unwrap();
        let args: Vec<&str> = recorded.lines().collect();
        assert_eq!(
            args,
            [
                "issue",
                "list",
                "--repo",
                "ada/herdr",
                "--state",
                "open",
                "--limit",
                "30",
                "--json",
                "number,title,author,labels,updatedAt,url",
            ]
        );
    }

    #[test]
    fn run_for_passes_search_as_one_argument() {
        let script = format!(
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '%s' '{ISSUES_JSON}'\n"
        );
        let gh = FakeGh::new("issue-list-search-args", &script);
        let repo = repo::sample();
        run_for(&repo, gh.path.to_str().unwrap(), 30, Some("fix crash")).unwrap();
        let recorded = std::fs::read_to_string(format!("{}.args", gh.path.display())).unwrap();
        let args: Vec<&str> = recorded.lines().collect();
        let search = args.iter().position(|arg| *arg == "--search").unwrap();
        let json = args.iter().position(|arg| *arg == "--json").unwrap();
        assert_eq!(args[search], "--search");
        assert_eq!(args[search + 1], "fix crash");
        assert!(search < json);
        assert_eq!(args.iter().filter(|arg| arg.contains("fix")).count(), 1);
    }

    #[test]
    fn payload_has_the_issue_list_envelope() {
        let script = format!("#!/bin/sh\nprintf '%s' '{ISSUES_JSON}'\n");
        let gh = FakeGh::new("issue-list-payload", &script);
        let repo = repo::sample();
        let value = run_for(&repo, gh.path.to_str().unwrap(), 30, None).unwrap();
        let expected = format!(
            r#"{{"schemaVersion":"flints.issue.list/v1","kind":"issue","workspace":{{"root":"/tmp/herdr-flints","owner":"ada","repo":"herdr"}},"items":{ISSUES_JSON},"capabilities":{{"read":true,"write":false}}}}"#
        );
        assert_eq!(value.stringify(), expected);
        assert_eq!(value.get_str("schemaVersion"), Some("flints.issue.list/v1"));
        assert_eq!(value.get_str("kind"), Some("issue"));
        assert_eq!(
            value
                .get("items")
                .and_then(Value::as_arr)
                .map(|items| items.len()),
            Some(1)
        );
    }

    #[test]
    fn parse_items_rejects_non_arrays() {
        let failure = parse_items("{}").unwrap_err();
        assert_eq!(failure.kind, "parse");
    }

    #[test]
    fn render_md_lists_issues_and_handles_empty() {
        let items = Value::parse(
            r#"{"items":[{"number":7,"title":"Flaky test","author":{"login":"ada"},"updatedAt":"2026-01-01T00:00:00Z"},{"title":"No number","author":"bob"},{"number":9}]}"#,
        )
        .unwrap();
        assert_eq!(
            render_md(&items),
            "Open issues (3)\n- #7 Flaky test — ada · 2026-01-01T00:00:00Z\n- No number — bob\n- #9\n"
        );
        let empty = Value::parse(r#"{"items":[]}"#).unwrap();
        assert_eq!(render_md(&empty), "Open issues (0)\n\nNo open issues.\n");
        let missing = Value::parse("{}").unwrap();
        assert_eq!(render_md(&missing), "Open issues (0)\n\nNo open issues.\n");
        let null = Value::parse("null").unwrap();
        assert_eq!(render_md(&null), "Open issues (0)\n\nNo open issues.\n");
    }
}

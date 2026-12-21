use crate::gh;
use crate::jsonval::{self, Value};
use crate::repo::{self, Failure, Repo};
use std::path::Path;

const FIELDS: &str = "number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels";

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
    let value = Value::parse(raw)
        .map_err(|error| Failure::new("parse", format!("pull requests: {error}")))?;
    if value.as_arr().is_none() {
        return Err(Failure::new(
            "parse",
            "pull requests: expected a JSON array",
        ));
    }
    Ok(value)
}

fn gh_args(repo: &Repo, limit: usize, search: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "pr".to_string(),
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
        ("schemaVersion", jsonval::string("flints.pr.list/v1")),
        ("kind", jsonval::string("pr")),
        ("workspace", workspace),
        ("items", items),
        ("capabilities", capabilities),
    ])
}

pub fn render_md(v: &Value) -> String {
    let items = v.get("items").and_then(Value::as_arr).unwrap_or(&[]);
    let mut lines = vec![format!("Open pull requests ({})", items.len())];
    if items.is_empty() {
        lines.push(String::new());
        lines.push("No open pull requests.".to_string());
    } else {
        lines.extend(items.iter().filter_map(pr_line));
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn pr_line(item: &Value) -> Option<String> {
    let mut head: Vec<String> = Vec::new();
    if let Some(number) = item.get_u64("number") {
        head.push(format!("#{number}"));
    }
    if item.get_bool("isDraft").unwrap_or(false) {
        head.push("[Draft]".to_string());
    }
    if let Some(title) = item.get_str("title").filter(|text| !text.is_empty()) {
        head.push(title.to_string());
    }
    let branches = branch_pair(item.get_str("headRefName"), item.get_str("baseRefName"));
    let mut meta: Vec<&str> = Vec::new();
    if let Some(author) = item.get("author").and_then(login_of) {
        meta.push(author);
    }
    if !branches.is_empty() {
        meta.push(branches.as_str());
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

fn branch_pair(head: Option<&str>, base: Option<&str>) -> String {
    match (
        head.filter(|text| !text.is_empty()),
        base.filter(|text| !text.is_empty()),
    ) {
        (Some(head), Some(base)) => format!("{head} → {base}"),
        (Some(head), None) => head.to_string(),
        (None, Some(base)) => base.to_string(),
        (None, None) => String::new(),
    }
}

fn login_of(value: &Value) -> Option<&str> {
    value.as_str().or_else(|| value.get_str("login"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;
    use crate::repo;

    const PRS_JSON: &str = r#"[{"number":12,"title":"Add PR helpers","author":{"login":"ada"},"headRefName":"feat/prs","baseRefName":"main","updatedAt":"2026-02-01T00:00:00Z","url":"https://github.com/ada/herdr/pull/12","isDraft":false,"labels":[]}]"#;

    #[test]
    fn list_args_request_open_pull_requests() {
        let repo = repo::sample();
        let expected: Vec<String> = [
            "pr",
            "list",
            "--repo",
            "ada/herdr",
            "--state",
            "open",
            "--limit",
            "15",
            "--json",
            "number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        let args = gh_args(&repo, 15, None);
        assert_eq!(args, expected);
        assert!(!args.iter().any(|arg| arg == "--search"));
    }

    #[test]
    fn list_args_append_search_before_json() {
        let repo = repo::sample();
        let args = gh_args(&repo, 15, Some("fix crash"));
        let expected: Vec<String> = [
            "pr",
            "list",
            "--repo",
            "ada/herdr",
            "--state",
            "open",
            "--limit",
            "15",
            "--search",
            "fix crash",
            "--json",
            "number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels",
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
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '%s' '{PRS_JSON}'\n"
        );
        let gh = FakeGh::new("pr-list-args", &script);
        let repo = repo::sample();
        run_for(&repo, gh.path.to_str().unwrap(), 15, None).unwrap();
        let recorded = std::fs::read_to_string(format!("{}.args", gh.path.display())).unwrap();
        let args: Vec<&str> = recorded.lines().collect();
        assert_eq!(
            args,
            [
                "pr",
                "list",
                "--repo",
                "ada/herdr",
                "--state",
                "open",
                "--limit",
                "15",
                "--json",
                "number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels",
            ]
        );
    }

    #[test]
    fn run_for_passes_search_as_one_argument() {
        let script = format!(
            "#!/bin/sh\nfor arg in \"$@\"; do printf '%s\\n' \"$arg\"; done > \"$0.args\"\nprintf '%s' '{PRS_JSON}'\n"
        );
        let gh = FakeGh::new("pr-list-search-args", &script);
        let repo = repo::sample();
        run_for(&repo, gh.path.to_str().unwrap(), 15, Some("fix crash")).unwrap();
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
    fn payload_has_the_pr_list_envelope() {
        let script = format!("#!/bin/sh\nprintf '%s' '{PRS_JSON}'\n");
        let gh = FakeGh::new("pr-list-payload", &script);
        let repo = repo::sample();
        let value = run_for(&repo, gh.path.to_str().unwrap(), 15, None).unwrap();
        let expected = format!(
            r#"{{"schemaVersion":"flints.pr.list/v1","kind":"pr","workspace":{{"root":"/tmp/herdr-flints","owner":"ada","repo":"herdr"}},"items":{PRS_JSON},"capabilities":{{"read":true,"write":false}}}}"#
        );
        assert_eq!(value.stringify(), expected);
        assert_eq!(value.get_str("schemaVersion"), Some("flints.pr.list/v1"));
        assert_eq!(value.get_str("kind"), Some("pr"));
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
    fn render_md_lists_pull_requests_and_handles_empty() {
        let items = Value::parse(
            r#"{"items":[{"number":12,"title":"Add PR helpers","author":{"login":"ada"},"headRefName":"feat/prs","baseRefName":"main","isDraft":false},{"number":13,"title":"WIP","author":{"login":"bob"},"headRefName":"wip","isDraft":true},{"number":14}]}"#,
        )
        .unwrap();
        assert_eq!(
            render_md(&items),
            "Open pull requests (3)\n- #12 Add PR helpers — ada · feat/prs → main\n- #13 [Draft] WIP — bob · wip\n- #14\n"
        );
        let empty = Value::parse(r#"{"items":[]}"#).unwrap();
        assert_eq!(
            render_md(&empty),
            "Open pull requests (0)\n\nNo open pull requests.\n"
        );
        let missing = Value::parse("{}").unwrap();
        assert_eq!(
            render_md(&missing),
            "Open pull requests (0)\n\nNo open pull requests.\n"
        );
        let null = Value::parse("null").unwrap();
        assert_eq!(
            render_md(&null),
            "Open pull requests (0)\n\nNo open pull requests.\n"
        );
    }
}

use super::fail;
use crate::gh;
use crate::json;
use crate::repo::{self, Failure, Repo};
use std::path::Path;

pub fn run(repo_dir: &Path, gh_path: &Path, limit: u32) -> i32 {
    match repo::resolve(repo_dir).and_then(|repo| payload(&repo, gh_path, limit)) {
        Ok(line) => {
            json::emit(&line);
            0
        }
        Err(failure) => fail(&failure),
    }
}

fn payload(repo: &Repo, gh_path: &Path, limit: u32) -> Result<String, Failure> {
    let items = gh::array(gh_path, &gh_args(repo, limit)).map_err(Failure::from)?;
    Ok(format!(
        r#"{{"ok":true,"repo":{{{}}},"items":{items}}}"#,
        repo.fields()
    ))
}

fn gh_args(repo: &Repo, limit: u32) -> Vec<String> {
    vec![
        "pr".to_string(),
        "list".to_string(),
        "--repo".to_string(),
        repo.slug(),
        "--state".to_string(),
        "open".to_string(),
        "--limit".to_string(),
        limit.to_string(),
        "--json".to_string(),
        "number,title,author,headRefName,baseRefName,updatedAt,url,isDraft,labels".to_string(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    const PRS_JSON: &str = r#"[{"number":12,"title":"Add PR helpers","author":{"login":"ada"},"headRefName":"feat/prs","baseRefName":"main","updatedAt":"2026-02-01T00:00:00Z","url":"https://github.com/ada/herdr/pull/12","isDraft":false,"labels":[]}]"#;

    #[test]
    fn prs_args_request_the_open_pr_list() {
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
        assert_eq!(gh_args(&repo, 15), expected);
    }

    #[test]
    fn prs_payload_embeds_the_gh_array() {
        let script = format!("#!/bin/sh\nprintf '%s' '{PRS_JSON}'\n");
        let gh = FakeGh::new("prs", &script);
        let repo = repo::sample();
        let payload = payload(&repo, &gh.path, 30).unwrap();
        assert_eq!(
            payload,
            format!(
                r#"{{"ok":true,"repo":{{{}}},"items":{PRS_JSON}}}"#,
                repo.fields()
            )
        );
        assert!(!payload.contains('\n'));
    }
}

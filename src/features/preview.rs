use super::fail;
use crate::gh;
use crate::json;
use crate::repo::{self, Failure, Repo};
use std::path::Path;

pub fn run(repo_dir: &Path, gh_path: &Path, number: u64) -> i32 {
    match repo::resolve(repo_dir).and_then(|repo| payload(&repo, gh_path, number)) {
        Ok(line) => {
            json::emit(&line);
            0
        }
        Err(failure) => fail(&failure),
    }
}

fn payload(repo: &Repo, gh_path: &Path, number: u64) -> Result<String, Failure> {
    let issue = gh::object(gh_path, &gh_args(repo, number)).map_err(Failure::from)?;
    Ok(format!(
        r#"{{"ok":true,"repo":{{{}}},"issue":{issue}}}"#,
        repo.fields()
    ))
}

fn gh_args(repo: &Repo, number: u64) -> Vec<String> {
    vec![
        "issue".to_string(),
        "view".to_string(),
        number.to_string(),
        "--repo".to_string(),
        repo.slug(),
        "--json".to_string(),
        "number,title,body,author,labels,state,url,createdAt".to_string(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    const ISSUE_JSON: &str = r#"{"number":7,"title":"Fix","body":"","author":{"login":"ada"},"labels":[],"state":"OPEN","url":"https://github.com/ada/herdr/issues/7"}"#;

    #[test]
    fn preview_payload_embeds_the_gh_object() {
        let script = format!("#!/bin/sh\nprintf '%s' '{ISSUE_JSON}'\n");
        let gh = FakeGh::new("preview", &script);
        let repo = repo::sample();
        let payload = payload(&repo, &gh.path, 7).unwrap();
        assert_eq!(
            payload,
            format!(
                r#"{{"ok":true,"repo":{{{}}},"issue":{ISSUE_JSON}}}"#,
                repo.fields()
            )
        );
        assert!(!payload.contains('\n'));
    }
}

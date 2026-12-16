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
    let view_args = view_args(repo, number);
    let files_args = files_args(repo, number);
    let (pr, files) = std::thread::scope(|scope| {
        let view = scope.spawn(|| gh::object(gh_path, &view_args));
        let files = scope.spawn(|| gh::array(gh_path, &files_args));
        let pr = join(view)?.map_err(Failure::from)?;
        let files = join(files)?.map_err(Failure::from)?;
        Ok::<_, Failure>((pr, files))
    })?;
    Ok(format!(
        r#"{{"ok":true,"repo":{{{}}},"pr":{pr},"files":{files}}}"#,
        repo.fields()
    ))
}

fn join<T>(handle: std::thread::ScopedJoinHandle<'_, T>) -> Result<T, Failure> {
    handle
        .join()
        .map_err(|_| Failure::new("gh_failed", "gh request thread panicked"))
}

fn view_args(repo: &Repo, number: u64) -> Vec<String> {
    vec![
        "pr".to_string(),
        "view".to_string(),
        number.to_string(),
        "--repo".to_string(),
        repo.slug(),
        "--json".to_string(),
        "number,title,body,state,isDraft,author,labels,createdAt,updatedAt,mergedAt,closedAt,headRefName,baseRefName,additions,deletions,changedFiles,commits,comments,reviews,url".to_string(),
    ]
}

fn files_args(repo: &Repo, number: u64) -> Vec<String> {
    vec![
        "api".to_string(),
        format!("repos/{}/pulls/{number}/files?per_page=100", repo.slug()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    const PR_JSON: &str = r#"{"number":12,"title":"Add PR helpers","body":"","state":"OPEN","isDraft":false,"author":{"login":"ada"},"labels":[],"createdAt":"2026-02-01T00:00:00Z","updatedAt":"2026-02-01T00:00:00Z","mergedAt":null,"closedAt":null,"headRefName":"feat/prs","baseRefName":"main","additions":40,"deletions":2,"changedFiles":3,"commits":[{"oid":"abc"}],"comments":[],"reviews":[],"url":"https://github.com/ada/herdr/pull/12"}"#;
    const FILES_JSON: &str =
        r#"[{"path":"src/features/prs.rs","additions":40,"deletions":0}]"#;

    #[test]
    fn pr_preview_args_request_the_pr_and_its_files() {
        let repo = repo::sample();
        let view: Vec<String> = [
            "pr",
            "view",
            "12",
            "--repo",
            "ada/herdr",
            "--json",
            "number,title,body,state,isDraft,author,labels,createdAt,updatedAt,mergedAt,closedAt,headRefName,baseRefName,additions,deletions,changedFiles,commits,comments,reviews,url",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .collect();
        assert_eq!(view_args(&repo, 12), view);
        assert_eq!(
            files_args(&repo, 12),
            vec![
                "api".to_string(),
                "repos/ada/herdr/pulls/12/files?per_page=100".to_string(),
            ]
        );
    }

    #[test]
    fn pr_preview_payload_embeds_the_pr_and_files() {
        let script = format!(
            "#!/bin/sh\ncase \"$*\" in\n  *view*) printf '%s' '{PR_JSON}' ;;\n  *api*) printf '%s' '{FILES_JSON}' ;;\n  *) exit 1 ;;\nesac\n"
        );
        let gh = FakeGh::new("pr-preview", &script);
        let repo = repo::sample();
        let payload = payload(&repo, &gh.path, 12).unwrap();
        assert_eq!(
            payload,
            format!(
                r#"{{"ok":true,"repo":{{{}}},"pr":{PR_JSON},"files":{FILES_JSON}}}"#,
                repo.fields()
            )
        );
        assert!(payload.contains(r#""pr":"#));
        assert!(payload.contains(r#""files":"#));
        assert!(!payload.contains('\n'));
    }
}

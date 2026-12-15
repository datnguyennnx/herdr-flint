use super::fail;
use crate::json;
use crate::repo;
use std::path::Path;

pub fn run(repo_dir: &Path) -> i32 {
    match repo::resolve(repo_dir) {
        Ok(repo) => {
            json::emit(&repo_json(&repo));
            0
        }
        Err(failure) => fail(&failure),
    }
}

fn repo_json(repo: &repo::Repo) -> String {
    format!(r#"{{"ok":true,{}}}"#, repo.fields())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_json_reports_the_parsed_slug() {
        let repo = repo::Repo {
            root: "/w/herdr".to_string(),
            remote: "git@github.com:ada/herdr.git".to_string(),
            owner: "ada".to_string(),
            name: "herdr".to_string(),
        };
        assert_eq!(
            repo_json(&repo),
            r#"{"ok":true,"root":"/w/herdr","remote":"git@github.com:ada/herdr.git","owner":"ada","repo":"herdr"}"#
        );
    }
}

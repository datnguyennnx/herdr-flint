use crate::jsonval::{arr, obj, string, Value};
use crate::repo::{Failure, Repo};
use std::path::Path;

pub fn files(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    Ok(arr(fetch_files(repo, gh, number)?))
}

pub fn show(
    repo_dir: &Path,
    gh: &str,
    number: u64,
    file: Option<&str>,
) -> Result<Value, Failure> {
    let repo = crate::repo::resolve(repo_dir)?;
    show_repo(&repo, gh, number, file)
}

pub fn render_md(v: &Value) -> String {
    let items = entries(v);
    let number = v
        .get("subject")
        .map_or(0, |subject| number_field(subject, "number"));
    let additions = total(items, "additions");
    let deletions = total(items, "deletions");
    let mut out = format!(
        "# PR #{number} files changed ({} files, +{additions} -{deletions})\n",
        items.len()
    );
    for item in items {
        let status = item.get_str("status").unwrap_or("unknown");
        let filename = item.get_str("filename").unwrap_or("");
        let additions = number_field(item, "additions");
        let deletions = number_field(item, "deletions");
        let no_patch = if item.get_str("patch").is_some() {
            ""
        } else {
            " (no patch)"
        };
        out.push_str(&format!(
            "- {status} {filename} +{additions} -{deletions}{no_patch}\n"
        ));
    }
    out
}

pub fn render_patch(v: &Value) -> String {
    let mut out = String::new();
    for item in entries(v) {
        let filename = item.get_str("filename").unwrap_or("");
        match item.get_str("patch") {
            Some(patch) => {
                out.push_str(&format!("diff --git a/{filename} b/{filename}\n"));
                out.push_str(patch);
                if !patch.ends_with('\n') {
                    out.push('\n');
                }
                out.push('\n');
            }
            None => out.push_str(&format!(
                "# {filename}: no patch available (binary or too large)\n"
            )),
        }
    }
    out
}

fn show_repo(
    repo: &Repo,
    gh: &str,
    number: u64,
    file: Option<&str>,
) -> Result<Value, Failure> {
    let all = fetch_files(repo, gh, number)?;
    let selected = select_files(all, file, number)?;
    let additions = total(&selected, "additions");
    let deletions = total(&selected, "deletions");
    let count = selected.len() as u64;
    Ok(obj(vec![
        ("schemaVersion", string("flints.pr.diff/v1")),
        ("kind", string("pr")),
        (
            "subject",
            obj(vec![
                ("repo", string(repo.slug().as_str())),
                ("number", integer(number)),
            ]),
        ),
        ("files", arr(selected)),
        (
            "counts",
            obj(vec![
                ("files", integer(count)),
                ("additions", integer(additions)),
                ("deletions", integer(deletions)),
            ]),
        ),
        (
            "capabilities",
            obj(vec![
                ("read", Value::Bool(true)),
                ("write", Value::Bool(false)),
            ]),
        ),
    ]))
}

fn fetch_files(repo: &Repo, gh: &str, number: u64) -> Result<Vec<Value>, Failure> {
    let endpoint = format!("repos/{}/pulls/{number}/files?per_page=100", repo.slug());
    let raw = crate::gh::api_pages(Path::new(gh), &endpoint)?;
    let value = Value::parse(&raw)
        .map_err(|_| Failure::new("parse", "gh returned invalid JSON for PR files"))?;
    let items = value
        .as_arr()
        .ok_or_else(|| Failure::new("parse", "gh returned a non-array PR files payload"))?;
    Ok(items.to_vec())
}

fn select_files(
    all: Vec<Value>,
    file: Option<&str>,
    number: u64,
) -> Result<Vec<Value>, Failure> {
    let Some(wanted) = file else {
        return Ok(all);
    };
    let selected: Vec<Value> = all
        .into_iter()
        .filter(|entry| matches_file(entry, wanted))
        .collect();
    if selected.is_empty() {
        return Err(Failure::new(
            "file_not_found",
            format!("No file {wanted} in PR #{number}"),
        ));
    }
    Ok(selected)
}

fn matches_file(entry: &Value, wanted: &str) -> bool {
    entry.get_str("filename") == Some(wanted)
        || entry.get_str("previous_filename") == Some(wanted)
}

fn entries(v: &Value) -> &[Value] {
    v.get("files")
        .and_then(|files| files.as_arr())
        .map_or(&[][..], |items| &items[..])
}

fn total(items: &[Value], key: &str) -> u64 {
    items.iter().map(|item| number_field(item, key)).sum()
}

fn number_field(entry: &Value, key: &str) -> u64 {
    entry
        .get(key)
        .and_then(|value| Value::stringify(value).trim().parse::<u64>().ok())
        .unwrap_or(0)
}

fn integer(value: u64) -> Value {
    Value::parse(&value.to_string()).expect("an integer is valid JSON")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;
    use crate::repo;

    const FILES_JSON: &str = r#"[{"filename":"src/a.rs","status":"modified","additions":3,"deletions":1,"patch":"@@ -1,2 +1,4 @@\n-old\n+new\n"},{"filename":"src/old.rs","previous_filename":"src/renamed.rs","status":"renamed","additions":0,"deletions":0,"patch":null},{"filename":"assets/logo.png","status":"added","additions":0,"deletions":0}]"#;

    fn fake_gh(name: &str) -> FakeGh {
        let script = format!("#!/bin/sh\nprintf '%s' '{FILES_JSON}'\n");
        FakeGh::new(name, &script)
    }

    #[test]
    fn files_returns_the_parsed_array() {
        let gh = fake_gh("diff-files");
        let repo = repo::sample();
        let value = files(&repo, gh.path.to_str().unwrap(), 12).unwrap();
        let items = value.as_arr().unwrap();
        assert_eq!(items.len(), 3);
    }

    #[test]
    fn show_builds_the_envelope_for_all_files() {
        let gh = fake_gh("diff-show-all");
        let repo = repo::sample();
        let gh_path = gh.path.to_str().unwrap();
        let value = show_repo(&repo, gh_path, 12, None).unwrap();
        assert_eq!(value.get_str("schemaVersion"), Some("flints.pr.diff/v1"));
        assert_eq!(value.get_str("kind"), Some("pr"));
        let subject = value.get("subject").unwrap();
        assert_eq!(subject.get_str("repo"), Some("ada/herdr"));
        assert_eq!(
            Value::stringify(subject.get("number").unwrap()),
            "12"
        );
        assert_eq!(value.get("files").unwrap().as_arr().unwrap().len(), 3);
        let counts = value.get("counts").unwrap();
        assert_eq!(Value::stringify(counts.get("files").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("additions").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("deletions").unwrap()), "1");
        let capabilities = value.get("capabilities").unwrap();
        assert_eq!(
            Value::stringify(capabilities.get("read").unwrap()),
            "true"
        );
        assert_eq!(
            Value::stringify(capabilities.get("write").unwrap()),
            "false"
        );
    }

    #[test]
    fn show_filters_by_filename_or_previous_filename() {
        let gh = fake_gh("diff-show-file");
        let repo = repo::sample();
        let gh_path = gh.path.to_str().unwrap();
        let value = show_repo(&repo, gh_path, 12, Some("src/a.rs")).unwrap();
        assert_eq!(value.get("files").unwrap().as_arr().unwrap().len(), 1);
        let counts = value.get("counts").unwrap();
        assert_eq!(Value::stringify(counts.get("additions").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("deletions").unwrap()), "1");

        let renamed = show_repo(&repo, gh_path, 12, Some("src/renamed.rs")).unwrap();
        let items = renamed.get("files").unwrap().as_arr().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].get_str("filename"), Some("src/old.rs"));
    }

    #[test]
    fn show_rejects_a_file_missing_from_the_pr() {
        let gh = fake_gh("diff-show-missing");
        let repo = repo::sample();
        let failure =
            show_repo(&repo, gh.path.to_str().unwrap(), 12, Some("nope.rs")).unwrap_err();
        assert_eq!(failure.kind, "file_not_found");
        assert_eq!(failure.message, "No file nope.rs in PR #12");
    }

    #[test]
    fn show_fails_outside_a_repository() {
        let failure = show(
            Path::new("/nonexistent/herdr-flints-repo"),
            "gh",
            12,
            None,
        )
        .unwrap_err();
        assert_eq!(failure.kind, "not_git_repo");
    }

    fn fixture() -> Value {
        Value::parse(&format!(
            r#"{{"subject":{{"number":12}},"files":{FILES_JSON}}}"#
        ))
        .unwrap()
    }

    #[test]
    fn render_md_lists_counts_and_files() {
        let expected = concat!(
            "# PR #12 files changed (3 files, +3 -1)\n",
            "- modified src/a.rs +3 -1\n",
            "- renamed src/old.rs +0 -0 (no patch)\n",
            "- added assets/logo.png +0 -0 (no patch)\n",
        );
        assert_eq!(render_md(&fixture()), expected);
    }

    #[test]
    fn render_md_tolerates_missing_fields() {
        let value = Value::parse("{}").unwrap();
        assert_eq!(render_md(&value), "# PR #0 files changed (0 files, +0 -0)\n");
        assert_eq!(render_patch(&value), "");
    }

    #[test]
    fn render_patch_inlines_patches_and_notes_missing_ones() {
        let expected = concat!(
            "diff --git a/src/a.rs b/src/a.rs\n",
            "@@ -1,2 +1,4 @@\n",
            "-old\n",
            "+new\n",
            "\n",
            "# src/old.rs: no patch available (binary or too large)\n",
            "# assets/logo.png: no patch available (binary or too large)\n",
        );
        assert_eq!(render_patch(&fixture()), expected);
    }
}

use crate::jsonval::{arr, obj, string, Value};
use crate::repo::{Failure, Repo};
use std::path::Path;

// Full-file listing with patches retained for callers and tests.
#[allow(dead_code)]
pub fn files(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    Ok(arr(fetch_files(repo, gh, number)?))
}

pub fn files_summary(repo: &Repo, gh: &str, number: u64) -> Result<Value, Failure> {
    let items = fetch_files(repo, gh, number)?;
    Ok(arr(items.into_iter().map(without_patch).collect()))
}

fn without_patch(mut entry: Value) -> Value {
    if let Value::Obj(fields) = &mut entry {
        fields.retain(|(key, _)| key != "patch");
    }
    entry
}

pub fn show(repo_dir: &Path, gh: &str, number: u64, file: Option<&str>) -> Result<Value, Failure> {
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
        let previous = item
            .get_str("previous_filename")
            .filter(|path| !path.is_empty() && *path != filename);
        let status = item.get_str("status").unwrap_or("");
        match item.get_str("patch") {
            Some(patch) => {
                let old_path = previous.unwrap_or(filename);
                let new_path = filename;
                let added = old_path.is_empty() || status.eq_ignore_ascii_case("added");
                let deleted = new_path.is_empty()
                    || status.eq_ignore_ascii_case("removed")
                    || status.eq_ignore_ascii_case("deleted");
                out.push_str(&format!("diff --git a/{old_path} b/{new_path}\n"));
                if added {
                    out.push_str("new file mode 100644\n");
                }
                if deleted {
                    out.push_str("deleted file mode 100644\n");
                }
                if let Some(previous) = previous {
                    out.push_str(&format!("rename from {previous}\nrename to {filename}\n"));
                }
                if !patch.starts_with("--- ") {
                    let old_header = if added {
                        "/dev/null".to_string()
                    } else {
                        format!("a/{old_path}")
                    };
                    let new_header = if deleted {
                        "/dev/null".to_string()
                    } else {
                        format!("b/{new_path}")
                    };
                    out.push_str(&format!("--- {old_header}\n+++ {new_header}\n"));
                }
                out.push_str(patch);
                if !patch.ends_with('\n') {
                    out.push('\n');
                }
                out.push('\n');
            }
            None => {
                if let Some(previous) = previous {
                    out.push_str(&format!(
                        "diff --git a/{previous} b/{filename}\nsimilarity index 100%\nrename from {previous}\nrename to {filename}\n\n"
                    ));
                } else {
                    out.push_str(&format!(
                        "# {filename}: no patch available (binary or too large)\n"
                    ));
                }
            }
        }
    }
    out
}

fn show_repo(repo: &Repo, gh: &str, number: u64, file: Option<&str>) -> Result<Value, Failure> {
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

fn select_files(all: Vec<Value>, file: Option<&str>, number: u64) -> Result<Vec<Value>, Failure> {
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
    [
        entry.get_str("filename"),
        entry.get_str("previous_filename"),
    ]
    .into_iter()
    .flatten()
    .any(|path| matches_path(path, wanted))
}

fn matches_path(path: &str, wanted: &str) -> bool {
    if path == wanted {
        return true;
    }
    let glob = wanted.contains('*') || wanted.contains('?');
    if !wanted.contains('/') {
        let base = path.rsplit('/').next().unwrap_or(path);
        if base == wanted || (glob && glob_match(wanted, base)) {
            return true;
        }
    }
    glob && glob_match(wanted, path)
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let text: Vec<char> = text.chars().collect();
    let (mut p, mut t) = (0usize, 0usize);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        if p < pattern.len() && (pattern[p] == '?' || pattern[p] == text[t]) {
            p += 1;
            t += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star = Some((p, t));
            p += 1;
        } else if let Some((star_p, star_t)) = star {
            p = star_p + 1;
            t = star_t + 1;
            star = Some((star_p, star_t + 1));
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

fn entries(v: &Value) -> &[Value] {
    v.get("files").and_then(Value::as_arr).unwrap_or(&[])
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
    use crate::repo;
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    const FILES_JSON: &str = r#"[{"filename":"src/a.rs","status":"modified","additions":3,"deletions":1,"patch":"@@ -1,2 +1,4 @@\n-old\n+new\n"},{"filename":"src/old.rs","previous_filename":"src/renamed.rs","status":"renamed","additions":0,"deletions":0,"patch":null},{"filename":"assets/logo.png","status":"added","additions":0,"deletions":0}]"#;

    static NEXT_SCRIPT_ID: AtomicUsize = AtomicUsize::new(0);

    struct FakeGh {
        dir: PathBuf,
        path: PathBuf,
    }

    impl FakeGh {
        fn new(name: &str, script: &str) -> Self {
            let id = NEXT_SCRIPT_ID.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "herdr-flints-diff-test-{}-{id}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("gh");
            {
                let mut file = std::fs::File::create(&path).unwrap();
                file.write_all(script.as_bytes()).unwrap();
                file.sync_all().unwrap();
            }
            let mut permissions = std::fs::metadata(&path).unwrap().permissions();
            permissions.set_mode(0o755);
            std::fs::set_permissions(&path, permissions).unwrap();
            Self { dir, path }
        }
    }

    impl Drop for FakeGh {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn retry_exec_text_busy<T>(
        mut action: impl FnMut() -> Result<T, Failure>,
    ) -> Result<T, Failure> {
        const ATTEMPTS: usize = 8;
        let mut delay = Duration::from_millis(2);
        for attempt in 0..ATTEMPTS {
            match action() {
                Err(failure)
                    if attempt + 1 < ATTEMPTS
                        && failure.kind == "gh_failed"
                        && is_text_busy(&failure) =>
                {
                    std::thread::sleep(delay);
                    delay = (delay * 2).min(Duration::from_millis(50));
                }
                result => return result,
            }
        }
        unreachable!("retry loop returns on its final attempt")
    }

    fn is_text_busy(failure: &Failure) -> bool {
        let message = failure.message.to_ascii_lowercase();
        message.contains("text file busy") || message.contains("os error 26")
    }

    fn fake_gh(name: &str) -> FakeGh {
        let script = format!("#!/bin/sh\nprintf '%s' '{FILES_JSON}'\n");
        FakeGh::new(name, &script)
    }

    #[test]
    fn files_returns_the_parsed_array() {
        let gh = fake_gh("diff-files");
        let repo = repo::sample();
        let value = retry_exec_text_busy(|| files(&repo, gh.path.to_str().unwrap(), 12)).unwrap();
        let items = value.as_arr().unwrap();
        assert_eq!(items.len(), 3);
    }

    #[test]
    fn show_builds_the_envelope_for_all_files() {
        let gh = fake_gh("diff-show-all");
        let repo = repo::sample();
        let gh_path = gh.path.to_str().unwrap();
        let value = retry_exec_text_busy(|| show_repo(&repo, gh_path, 12, None)).unwrap();
        assert_eq!(value.get_str("schemaVersion"), Some("flints.pr.diff/v1"));
        assert_eq!(value.get_str("kind"), Some("pr"));
        let subject = value.get("subject").unwrap();
        assert_eq!(subject.get_str("repo"), Some("ada/herdr"));
        assert_eq!(Value::stringify(subject.get("number").unwrap()), "12");
        assert_eq!(value.get("files").unwrap().as_arr().unwrap().len(), 3);
        let counts = value.get("counts").unwrap();
        assert_eq!(Value::stringify(counts.get("files").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("additions").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("deletions").unwrap()), "1");
        let capabilities = value.get("capabilities").unwrap();
        assert_eq!(Value::stringify(capabilities.get("read").unwrap()), "true");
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
        let value =
            retry_exec_text_busy(|| show_repo(&repo, gh_path, 12, Some("src/a.rs"))).unwrap();
        assert_eq!(value.get("files").unwrap().as_arr().unwrap().len(), 1);
        let counts = value.get("counts").unwrap();
        assert_eq!(Value::stringify(counts.get("additions").unwrap()), "3");
        assert_eq!(Value::stringify(counts.get("deletions").unwrap()), "1");

        let renamed =
            retry_exec_text_busy(|| show_repo(&repo, gh_path, 12, Some("src/renamed.rs"))).unwrap();
        let items = renamed.get("files").unwrap().as_arr().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].get_str("filename"), Some("src/old.rs"));
    }

    #[test]
    fn show_rejects_a_file_missing_from_the_pr() {
        let gh = fake_gh("diff-show-missing");
        let repo = repo::sample();
        let failure = retry_exec_text_busy(|| {
            show_repo(&repo, gh.path.to_str().unwrap(), 12, Some("nope.rs"))
        })
        .unwrap_err();
        assert_eq!(failure.kind, "file_not_found");
        assert_eq!(failure.message, "No file nope.rs in PR #12");
    }

    #[test]
    fn show_fails_outside_a_repository() {
        let failure =
            show(Path::new("/nonexistent/herdr-flints-repo"), "gh", 12, None).unwrap_err();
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
        assert_eq!(
            render_md(&value),
            "# PR #0 files changed (0 files, +0 -0)\n"
        );
        assert_eq!(render_patch(&value), "");
    }

    #[test]
    fn render_patch_inlines_patches_with_unified_headers() {
        let expected = concat!(
            "diff --git a/src/a.rs b/src/a.rs\n",
            "--- a/src/a.rs\n",
            "+++ b/src/a.rs\n",
            "@@ -1,2 +1,4 @@\n",
            "-old\n",
            "+new\n",
            "\n",
            "diff --git a/src/renamed.rs b/src/old.rs\n",
            "similarity index 100%\n",
            "rename from src/renamed.rs\n",
            "rename to src/old.rs\n",
            "\n",
            "# assets/logo.png: no patch available (binary or too large)\n",
        );
        assert_eq!(render_patch(&fixture()), expected);
    }

    #[test]
    fn files_summary_omits_patches_but_files_keeps_them() {
        let gh = fake_gh("diff-files-summary");
        let repo = repo::sample();
        let gh_path = gh.path.to_str().unwrap();
        let summary = retry_exec_text_busy(|| files_summary(&repo, gh_path, 12)).unwrap();
        assert!(summary
            .as_arr()
            .unwrap()
            .iter()
            .all(|item| item.get("patch").is_none()));
        let full = retry_exec_text_busy(|| files(&repo, gh_path, 12)).unwrap();
        assert!(full.as_arr().unwrap()[0].get("patch").is_some());
    }

    #[test]
    fn show_filters_by_basename_and_glob() {
        let gh = fake_gh("diff-show-glob");
        let repo = repo::sample();
        let gh_path = gh.path.to_str().unwrap();
        let base = retry_exec_text_busy(|| show_repo(&repo, gh_path, 12, Some("a.rs"))).unwrap();
        assert_eq!(base.get("files").unwrap().as_arr().unwrap().len(), 1);
        let glob =
            retry_exec_text_busy(|| show_repo(&repo, gh_path, 12, Some("src/*.rs"))).unwrap();
        assert_eq!(glob.get("files").unwrap().as_arr().unwrap().len(), 2);
    }

    const APPLY_FILES_JSON: &str = r#"[
      {"filename":"src/a.txt","status":"modified","additions":1,"deletions":1,"patch":"@@ -1 +1 @@\n-old\n+new"},
      {"filename":"src/new.txt","status":"added","additions":1,"deletions":0,"patch":"@@ -0,0 +1 @@\n+hello"},
      {"filename":"src/deleted.txt","status":"removed","additions":0,"deletions":1,"patch":"@@ -1 +0,0 @@\n-bye"},
      {"filename":"src/new_name.txt","previous_filename":"src/old_name.txt","status":"renamed","additions":0,"deletions":0,"patch":null},
      {"filename":"src/mod_new.txt","previous_filename":"src/mod_old.txt","status":"renamed","additions":1,"deletions":1,"patch":"@@ -1 +1 @@\n-old\n+new"}
    ]"#;

    #[test]
    fn render_patch_passes_git_apply_check() {
        let value = Value::parse(&format!(
            r#"{{"subject":{{"number":12}},"files":{APPLY_FILES_JSON}}}"#
        ))
        .unwrap();
        let patch = render_patch(&value);
        assert!(patch.contains("--- a/src/a.txt\n+++ b/src/a.txt\n"));
        assert!(patch.contains("--- /dev/null\n+++ b/src/new.txt\n"));
        assert!(patch.contains("--- a/src/deleted.txt\n+++ /dev/null\n"));
        assert!(patch.contains("rename from src/old_name.txt\nrename to src/new_name.txt\n"));
        assert!(patch.contains("--- a/src/mod_old.txt\n+++ b/src/mod_new.txt\n"));
        let git_available = std::process::Command::new("git")
            .arg("--version")
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false);
        if !git_available {
            eprintln!("git unavailable; verified unified diff headers only");
            return;
        }
        let dir =
            std::env::temp_dir().join(format!("herdr-flints-patch-apply-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/a.txt"), "old\n").unwrap();
        std::fs::write(dir.join("src/deleted.txt"), "bye\n").unwrap();
        std::fs::write(dir.join("src/old_name.txt"), "moved\n").unwrap();
        std::fs::write(dir.join("src/mod_old.txt"), "old\n").unwrap();
        let init = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&dir)
            .output()
            .unwrap();
        assert!(
            init.status.success(),
            "git init failed: {}",
            String::from_utf8_lossy(&init.stderr)
        );
        let patch_path = dir.join("change.patch");
        std::fs::write(&patch_path, &patch).unwrap();
        let check = std::process::Command::new("git")
            .arg("apply")
            .arg("--check")
            .arg(&patch_path)
            .current_dir(&dir)
            .output()
            .unwrap();
        let stderr = String::from_utf8_lossy(&check.stderr).into_owned();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(
            check.status.success(),
            "git apply --check failed: {stderr}\n{patch}"
        );
    }
}

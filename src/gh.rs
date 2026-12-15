use std::path::Path;
use std::process::Command;

#[derive(Debug)]
pub struct GhError {
    pub kind: &'static str,
    pub message: String,
}

impl GhError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

pub fn run(gh: &Path, args: &[String]) -> Result<String, GhError> {
    let output = match Command::new(gh).args(args).output() {
        Ok(output) => output,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(GhError::new(
                "gh_missing",
                format!("`{}` was not found; install the GitHub CLI", gh.display()),
            ))
        }
        Err(error) => {
            return Err(GhError::new(
                "gh_failed",
                first_line(&error.to_string()).unwrap_or("gh exited with a non-zero status"),
            ))
        }
    };
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    if output.status.code() == Some(4) {
        return Err(GhError::new("auth", "Run gh auth login"));
    }
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    Err(GhError::new(
        "gh_failed",
        first_line(&stderr).unwrap_or("gh exited with a non-zero status"),
    ))
}

pub fn array(gh: &Path, args: &[String]) -> Result<String, GhError> {
    shape(gh, args, '[')
}

pub fn object(gh: &Path, args: &[String]) -> Result<String, GhError> {
    shape(gh, args, '{')
}

fn shape(gh: &Path, args: &[String], opening: char) -> Result<String, GhError> {
    let stdout = run(gh, args)?;
    let trimmed = stdout.trim();
    if trimmed.starts_with(opening) {
        Ok(trimmed.to_string())
    } else {
        Err(GhError::new("gh_failed", "gh returned output that is not JSON"))
    }
}

fn first_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| !line.is_empty())
}

#[cfg(test)]
pub(crate) mod fake {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    pub struct FakeGh {
        dir: PathBuf,
        pub path: PathBuf,
    }

    impl FakeGh {
        pub fn new(name: &str, script: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "herdr-flints-test-{}-{name}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join("gh");
            fs::write(&path, script).unwrap();
            let mut permissions = fs::metadata(&path).unwrap().permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&path, permissions).unwrap();
            Self { dir, path }
        }
    }

    impl Drop for FakeGh {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gh::fake::FakeGh;

    fn args() -> Vec<String> {
        vec!["issue".to_string(), "list".to_string()]
    }

    #[test]
    fn gh_exit_4_maps_to_auth() {
        let gh = FakeGh::new(
            "auth",
            "#!/bin/sh\necho 'please run gh auth login' >&2\nexit 4\n",
        );
        let failure = run(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "auth");
        assert_eq!(failure.message, "Run gh auth login");
    }

    #[test]
    fn gh_failure_uses_the_first_stderr_line() {
        let gh = FakeGh::new(
            "failed",
            "#!/bin/sh\necho 'HTTP 500: broke' >&2\necho 'trace' >&2\nexit 1\n",
        );
        let failure = run(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
        assert_eq!(failure.message, "HTTP 500: broke");
    }

    #[test]
    fn missing_gh_maps_to_gh_missing() {
        let failure =
            run(Path::new("/nonexistent/herdr-flints/gh"), &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_missing");
    }

    #[test]
    fn gh_output_that_is_not_json_fails() {
        let gh = FakeGh::new("junk", "#!/bin/sh\necho 'not json'\n");
        let failure = array(&gh.path, &args()).unwrap_err();
        assert_eq!(failure.kind, "gh_failed");
    }
}

use crate::git;
use crate::json;
use std::path::Path;

pub struct Repo {
    pub root: String,
    pub remote: String,
    pub owner: String,
    pub name: String,
}

impl Repo {
    pub fn fields(&self) -> String {
        format!(
            r#""root":"{}","remote":"{}","owner":"{}","repo":"{}""#,
            json::escape(&self.root),
            json::escape(&self.remote),
            json::escape(&self.owner),
            json::escape(&self.name)
        )
    }

    pub fn slug(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }
}

#[derive(Debug)]
pub struct Failure {
    pub kind: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn json(&self) -> String {
        json::error_json(self.kind, &self.message)
    }
}

impl From<crate::gh::GhError> for Failure {
    fn from(error: crate::gh::GhError) -> Self {
        Failure::new(error.kind, error.message)
    }
}

#[derive(Debug)]
pub struct RemoteError;

pub fn resolve(cwd: &Path) -> Result<Repo, Failure> {
    let root = git::line(cwd, &["rev-parse", "--show-toplevel"]).ok_or_else(|| {
        Failure::new(
            "not_git_repo",
            format!("`{}` is not inside a git repository", cwd.display()),
        )
    })?;
    let remote = git::remote_url(Path::new(&root)).ok_or_else(|| {
        Failure::new("no_remote", format!("`{root}` has no git remote to read"))
    })?;
    let (owner, name) = parse_remote(&remote)
        .map_err(|_| Failure::new("not_github", format!("`{remote}` is not a github.com remote")))?;
    Ok(Repo {
        root,
        remote,
        owner,
        name,
    })
}

pub fn parse_remote(remote: &str) -> Result<(String, String), RemoteError> {
    let remote = remote.trim();
    let path = match scheme_rest(remote) {
        Some(rest) => host_path(rest).ok_or(RemoteError)?,
        None => scp_path(remote).ok_or(RemoteError)?,
    };
    split_slug(path).ok_or(RemoteError)
}

fn scheme_rest(remote: &str) -> Option<&str> {
    ["https://", "http://", "ssh://"]
        .iter()
        .find_map(|scheme| remote.strip_prefix(scheme))
}

fn host_path(rest: &str) -> Option<&str> {
    let rest = rest.rsplit_once('@').map_or(rest, |(_, after)| after);
    let (host_port, path) = rest.split_once('/')?;
    let host = host_port.split_once(':').map_or(host_port, |(host, _)| host);
    if !host.eq_ignore_ascii_case("github.com") {
        return None;
    }
    Some(path)
}

fn scp_path(remote: &str) -> Option<&str> {
    let (user, rest) = remote.split_once('@')?;
    if user.is_empty() {
        return None;
    }
    let (host, path) = rest.split_once(':')?;
    if !host.eq_ignore_ascii_case("github.com") {
        return None;
    }
    Some(path)
}

fn split_slug(path: &str) -> Option<(String, String)> {
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let path = path.trim_end_matches('/');
    let (owner, repo) = path.split_once('/')?;
    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

#[cfg(test)]
pub(crate) fn sample() -> Repo {
    Repo {
        root: "/tmp/herdr-flints".to_string(),
        remote: "git@github.com:ada/herdr.git".to_string(),
        owner: "ada".to_string(),
        name: "herdr".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_https_remotes() {
        let expected = Some(("ada".to_string(), "herdr".to_string()));
        assert_eq!(parse_remote("https://github.com/ada/herdr").ok(), expected);
        assert_eq!(parse_remote("http://github.com/ada/herdr").ok(), expected);
    }

    #[test]
    fn parses_https_with_git_suffix_and_trailing_slash() {
        assert_eq!(
            parse_remote("https://github.com/ada/herdr.git/").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
        assert_eq!(
            parse_remote("https://github.com/ada/herdr.git").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
    }

    #[test]
    fn parses_ssh_scheme_remotes() {
        assert_eq!(
            parse_remote("ssh://git@github.com/ada/herdr.git").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
        assert_eq!(
            parse_remote("ssh://git@github.com:22/ada/herdr.git").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
    }

    #[test]
    fn parses_scp_style_remote() {
        assert_eq!(
            parse_remote("git@github.com:ada/herdr.git").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
        assert_eq!(
            parse_remote("git@github.com:ada/herdr").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
    }

    #[test]
    fn rejects_non_github_remotes() {
        assert!(parse_remote("https://gitlab.com/ada/herdr.git").is_err());
        assert!(parse_remote("git@bitbucket.org:ada/herdr.git").is_err());
        assert!(parse_remote("/srv/git/herdr.git").is_err());
        assert!(parse_remote("https://github.com/ada").is_err());
    }
}

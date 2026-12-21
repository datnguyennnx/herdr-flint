use crate::git;
use crate::json;
use std::path::Path;

const DEFAULT_GITHUB_HOSTS: &str = "github.com";

pub struct Repo {
    pub root: String,
    pub owner: String,
    pub name: String,
}

impl Repo {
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
    let root = match git::line_result(cwd, &["rev-parse", "--show-toplevel"]) {
        Ok(Some(root)) => root,
        Ok(None) => {
            return Err(Failure::new(
                "not_git_repo",
                format!("`{}` is not inside a git repository", cwd.display()),
            ))
        }
        Err(error) => return Err(git_failure(error)),
    };
    let root_path = Path::new(&root);
    let mut urls = remote_urls(root_path);
    if urls.is_empty() {
        if let Some(url) = git::remote_url(root_path) {
            urls.push(url);
        }
    }
    let mut first_remote = None;
    for url in urls {
        if let Ok((owner, name)) = parse_remote(&url) {
            return Ok(Repo { root, owner, name });
        }
        if first_remote.is_none() {
            first_remote = Some(url);
        }
    }
    let remote = first_remote
        .ok_or_else(|| Failure::new("no_remote", format!("`{root}` has no git remote to read")))?;
    Err(Failure::new(
        "not_github",
        format!("`{remote}` is not a github.com remote"),
    ))
}

fn git_failure(error: git::LineError) -> Failure {
    match error {
        git::LineError::Missing => Failure::new("git_missing", "`git` was not found; install git"),
        git::LineError::Timeout(ms) => {
            Failure::new("git_failed", format!("git timed out after {ms}ms"))
        }
        git::LineError::Io(message) => Failure::new("git_failed", message),
    }
}

fn remote_urls(root: &Path) -> Vec<String> {
    git::line(root, &["remote", "-v"])
        .map(|listing| parse_remote_listing(&listing))
        .unwrap_or_default()
}

fn parse_remote_listing(listing: &str) -> Vec<String> {
    let mut entries: Vec<(&str, &str)> = Vec::new();
    for line in listing.lines() {
        let Some((name, rest)) = line.split_once('\t') else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        let Some(url) = rest.trim_end().strip_suffix(" (fetch)") else {
            continue;
        };
        let url = url.trim();
        if url.is_empty() {
            continue;
        }
        entries.push((name, url));
    }
    entries.sort_by_key(|(name, _)| *name != "origin");
    let mut urls: Vec<String> = Vec::new();
    for (_, url) in entries {
        if !urls.iter().any(|existing| existing == url) {
            urls.push(url.to_string());
        }
    }
    urls
}

pub fn parse_remote(remote: &str) -> Result<(String, String), RemoteError> {
    parse_remote_with_hosts(remote, &trusted_hosts())
}

fn parse_remote_with_hosts(
    remote: &str,
    hosts: &[String],
) -> Result<(String, String), RemoteError> {
    let remote = remote.trim();
    let path = match scheme_rest(remote) {
        Some(rest) => host_path(rest, hosts).ok_or(RemoteError)?,
        None => scp_path(remote, hosts).ok_or(RemoteError)?,
    };
    split_slug(path).ok_or(RemoteError)
}

fn scheme_rest(remote: &str) -> Option<&str> {
    for prefix in ["https://", "http://", "ssh://"] {
        if remote.len() >= prefix.len()
            && remote.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
        {
            return Some(&remote[prefix.len()..]);
        }
    }
    None
}

fn host_path<'a>(rest: &'a str, hosts: &[String]) -> Option<&'a str> {
    let rest = rest.rsplit_once('@').map_or(rest, |(_, after)| after);
    let (host_port, path) = rest.split_once('/')?;
    let host = host_port
        .split_once(':')
        .map_or(host_port, |(host, _)| host);
    if !is_trusted_host(host, hosts) {
        return None;
    }
    Some(path)
}

fn scp_path<'a>(remote: &'a str, hosts: &[String]) -> Option<&'a str> {
    let (user, rest) = remote.split_once('@')?;
    if user.is_empty() {
        return None;
    }
    let (host, path) = rest.split_once(':')?;
    if !is_trusted_host(host, hosts) {
        return None;
    }
    Some(path)
}

fn trusted_hosts() -> Vec<String> {
    let raw = std::env::var("HERDR_FLINTS_GITHUB_HOSTS").unwrap_or_default();
    let hosts = parse_hosts(&raw);
    if hosts.is_empty() {
        parse_hosts(DEFAULT_GITHUB_HOSTS)
    } else {
        hosts
    }
}

fn parse_hosts(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|host| host.trim().trim_end_matches('/').to_ascii_lowercase())
        .filter(|host| !host.is_empty())
        .collect()
}

fn is_trusted_host(host: &str, hosts: &[String]) -> bool {
    let host = host.trim_end_matches('.');
    hosts
        .iter()
        .any(|trusted| host.eq_ignore_ascii_case(trusted))
}

fn split_slug(path: &str) -> Option<(String, String)> {
    let path = path.trim_end_matches('/');
    let bytes = path.as_bytes();
    let path = if bytes.len() >= 4
        && bytes[bytes.len() - 4..].eq_ignore_ascii_case(b".git")
        && path.is_char_boundary(bytes.len() - 4)
    {
        &path[..bytes.len() - 4]
    } else {
        path
    };
    let path = path.trim_end_matches('/');
    let (owner, repo) = path.split_once('/')?;
    if !valid_owner(owner) || !valid_repo(repo) {
        return None;
    }
    Some((owner.to_ascii_lowercase(), repo.to_ascii_lowercase()))
}

fn valid_owner(owner: &str) -> bool {
    !owner.is_empty()
        && owner.len() <= 100
        && owner
            .as_bytes()
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || *byte == b'-')
        && !owner.starts_with('-')
        && !owner.ends_with('-')
}

fn valid_repo(repo: &str) -> bool {
    !repo.is_empty()
        && repo.len() <= 100
        && repo != "."
        && repo != ".."
        && repo
            .as_bytes()
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
}

#[cfg(test)]
pub(crate) fn sample() -> Repo {
    Repo {
        root: "/tmp/herdr-flints".to_string(),
        owner: "ada".to_string(),
        name: "herdr".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
        assert!(parse_remote("git://github.com/ada/herdr.git").is_err());
        assert!(parse_remote("/srv/git/herdr.git").is_err());
        assert!(parse_remote("https://github.com/ada").is_err());
    }

    #[test]
    fn owner_and_repo_are_case_insensitive_and_normalized() {
        assert_eq!(
            parse_remote("https://github.com/Ada/Herdr.GIT").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
        assert_eq!(
            parse_remote("HTTPS://GITHUB.COM/ADA/HERDR").ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
    }

    #[test]
    fn rejects_invalid_slug_charset() {
        for remote in [
            "https://github.com/ada/her dr",
            "https://github.com/ada/her$dr",
            "https://github.com/-ada/herdr",
            "https://github.com/ada/..",
            "https://github.com/ada/herdr/extra",
            "https://github.com/ada/herdr?x=1",
            "https://github.com/ada/hérdr",
        ] {
            assert!(
                parse_remote(remote).is_err(),
                "expected error for {remote:?}"
            );
        }
    }

    #[test]
    fn trusted_hosts_can_be_configured() {
        let hosts = parse_hosts("github.com, GHE.Example.com/");
        assert_eq!(hosts, ["github.com", "ghe.example.com"]);
        assert!(parse_hosts(" , ").is_empty());
        let github_only = parse_hosts("github.com");
        assert_eq!(
            parse_remote_with_hosts("https://ghe.example.com/Ada/Herdr", &hosts).ok(),
            Some(("ada".to_string(), "herdr".to_string()))
        );
        assert!(
            parse_remote_with_hosts("https://ghe.example.com/Ada/Herdr", &github_only).is_err()
        );
        assert!(parse_remote_with_hosts("https://gitlab.com/ada/herdr", &hosts).is_err());
    }

    #[test]
    fn maps_missing_git_to_a_distinct_failure() {
        let failure = git_failure(git::LineError::Missing);
        assert_eq!(failure.kind, "git_missing");
        assert_ne!(failure.kind, "not_git_repo");
        let failure = git_failure(git::LineError::Timeout(50));
        assert_eq!(failure.kind, "git_failed");
        assert!(failure.message.contains("50ms"));
    }

    struct TempRepo(PathBuf);

    impl TempRepo {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "herdr-flints-repo-test-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            run_git(&dir, &["init", "--quiet"]);
            Self(dir)
        }

        fn remote(&self, name: &str, url: &str) {
            run_git(&self.0, &["remote", "add", name, url]);
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn run_git(dir: &Path, args: &[&str]) {
        let status = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    #[test]
    fn resolve_finds_a_github_remote_among_multiple() {
        if std::process::Command::new("git")
            .arg("--version")
            .output()
            .is_err()
        {
            return;
        }
        let repo = TempRepo::new("multi");
        repo.remote("origin", "https://gitlab.com/ada/herdr.git");
        repo.remote("upstream", "https://github.com/Ada/Herdr.git");
        let resolved = resolve(&repo.0).unwrap();
        assert_eq!(resolved.owner, "ada");
        assert_eq!(resolved.name, "herdr");
        assert_eq!(resolved.slug(), "ada/herdr");
    }

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }

    #[test]
    fn parse_remote_listing_keeps_fetch_urls_with_origin_first_and_deduped() {
        let listing = "\
upstream\tgit@github.com:Ada/Herdr.git (fetch)\n\
upstream\tgit@github.com:Ada/Herdr.git (push)\n\
mirror\thttps://github.com/mirror/herdr.git (fetch)\n\
origin\thttps://gitlab.com/ada/herdr.git (fetch)\n\
origin\thttps://push.example.com/ada/herdr.git (push)\n\
duplicate\thttps://github.com/mirror/herdr.git (fetch)\n";
        assert_eq!(
            parse_remote_listing(listing),
            strings(&[
                "https://gitlab.com/ada/herdr.git",
                "git@github.com:Ada/Herdr.git",
                "https://github.com/mirror/herdr.git",
            ])
        );
        assert!(parse_remote_listing("").is_empty());
        assert!(parse_remote_listing(" \n\n").is_empty());
        let push_only = "origin\thttps://github.com/ada/herdr.git (push)\n\
origin\thttps://github.com/ada/herdr.git (fetch)\n";
        assert_eq!(
            parse_remote_listing(push_only),
            strings(&["https://github.com/ada/herdr.git"])
        );
        let ordered = "zeta\thttps://github.com/zeta/herdr.git (fetch)\n\
alpha\tgit@github.com:alpha/herdr.git (fetch)\n";
        assert_eq!(
            parse_remote_listing(ordered),
            strings(&[
                "https://github.com/zeta/herdr.git",
                "git@github.com:alpha/herdr.git",
            ])
        );
    }

    #[test]
    fn remote_urls_uses_single_listing_and_orders_origin_first() {
        if std::process::Command::new("git")
            .arg("--version")
            .output()
            .is_err()
        {
            return;
        }
        let repo = TempRepo::new("remote-urls");
        repo.remote("upstream", "https://github.com/Ada/Herdr.git");
        repo.remote("mirror", "https://gitlab.com/ada/herdr.git");
        repo.remote("origin", "https://gitlab.com/ada/herdr.git");
        assert_eq!(
            remote_urls(&repo.0),
            strings(&[
                "https://gitlab.com/ada/herdr.git",
                "https://github.com/Ada/Herdr.git",
            ])
        );
    }
}

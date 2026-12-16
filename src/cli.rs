use crate::features;
use std::path::{Path, PathBuf};

pub const USAGE: &str = "\
Usage: herdr-flints <command> [--json]

Commands:
  status       Report the helper name, version and working directory
  greet        Greet a caller, e.g. herdr-flints greet --name Ada
  repo         Resolve the GitHub repository for a working directory
  issues       List open GitHub issues through gh
  preview      Show one GitHub issue through gh
  prs          List open GitHub pull requests through gh
  pr-preview   Show one GitHub pull request through gh
  help         Show this help (-h, --help)

Options:
  --json       Accepted for explicit callers; JSON is the only format
  --cwd PATH   Repository directory (default: the process working directory)
  --limit N    issues, prs: open items to fetch, 1-100 (default: 30)
  --number N   preview, pr-preview: number to show
  -h, --help   Show this help
";

pub fn run(mut args: impl Iterator<Item = String>, cwd: &Path, gh: &Path) -> i32 {
    let command = match args.next() {
        Some(command) => command,
        None => return usage_error("missing command"),
    };
    match command.as_str() {
        "-h" | "--help" | "help" => {
            print!("{USAGE}");
            0
        }
        "status" => match parse_status(args) {
            Ok(()) => features::status::status(cwd),
            Err(message) => usage_error(&message),
        },
        "greet" => match parse_greet(args) {
            Ok(name) => features::status::greet(&name),
            Err(message) => usage_error(&message),
        },
        "repo" => match parse_repo_args(args, cwd) {
            Ok(repo_dir) => features::repo::run(&repo_dir),
            Err(message) => usage_error(&message),
        },
        "issues" => match parse_issues_args(args, cwd) {
            Ok((repo_dir, limit)) => features::issues::run(&repo_dir, gh, limit),
            Err(message) => usage_error(&message),
        },
        "preview" => match parse_preview_args(args, cwd) {
            Ok((repo_dir, number)) => features::preview::run(&repo_dir, gh, number),
            Err(message) => usage_error(&message),
        },
        "prs" => match parse_prs_args(args, cwd) {
            Ok((repo_dir, limit)) => features::prs::run(&repo_dir, gh, limit),
            Err(message) => usage_error(&message),
        },
        "pr-preview" => match parse_pr_preview_args(args, cwd) {
            Ok((repo_dir, number)) => features::pr_preview::run(&repo_dir, gh, number),
            Err(message) => usage_error(&message),
        },
        other => usage_error(&format!("unknown command `{other}`")),
    }
}

fn usage_error(message: &str) -> i32 {
    eprintln!("herdr-flints: {message}");
    eprintln!("herdr-flints: run `herdr-flints --help` for usage");
    2
}

fn parse_status(args: impl Iterator<Item = String>) -> Result<(), String> {
    for arg in args {
        if arg != "--json" {
            return Err(format!("status: unexpected argument `{arg}`"));
        }
    }
    Ok(())
}

fn parse_greet(mut args: impl Iterator<Item = String>) -> Result<String, String> {
    let mut name: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--name" => {
                let value = args
                    .next()
                    .ok_or_else(|| "greet: --name needs a value".to_string())?;
                name = Some(value);
            }
            other => return Err(format!("greet: unexpected argument `{other}`")),
        }
    }
    name.ok_or_else(|| "greet: --name is required".to_string())
}

fn next_value(
    args: &mut impl Iterator<Item = String>,
    command: &str,
    flag: &str,
) -> Result<String, String> {
    args.next()
        .ok_or_else(|| format!("{command}: {flag} needs a value"))
}

fn parse_repo_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<PathBuf, String> {
    let mut repo_dir = base.to_path_buf();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--cwd" => repo_dir = PathBuf::from(next_value(&mut args, "repo", "--cwd")?),
            other => return Err(format!("repo: unexpected argument `{other}`")),
        }
    }
    Ok(repo_dir)
}

fn parse_issues_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<(PathBuf, u32), String> {
    let mut repo_dir = base.to_path_buf();
    let mut limit = 30;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--cwd" => repo_dir = PathBuf::from(next_value(&mut args, "issues", "--cwd")?),
            "--limit" => limit = parse_limit(&next_value(&mut args, "issues", "--limit")?)?,
            other => return Err(format!("issues: unexpected argument `{other}`")),
        }
    }
    Ok((repo_dir, limit))
}

fn parse_preview_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<(PathBuf, u64), String> {
    let mut repo_dir = base.to_path_buf();
    let mut number: Option<u64> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--cwd" => repo_dir = PathBuf::from(next_value(&mut args, "preview", "--cwd")?),
            "--number" => {
                number = Some(parse_number(&next_value(&mut args, "preview", "--number")?)?)
            }
            other => return Err(format!("preview: unexpected argument `{other}`")),
        }
    }
    match number {
        Some(number) => Ok((repo_dir, number)),
        None => Err("preview: --number is required".to_string()),
    }
}

fn parse_prs_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<(PathBuf, u32), String> {
    let mut repo_dir = base.to_path_buf();
    let mut limit = 30;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--cwd" => repo_dir = PathBuf::from(next_value(&mut args, "prs", "--cwd")?),
            "--limit" => limit = parse_limit_for("prs", &next_value(&mut args, "prs", "--limit")?)?,
            other => return Err(format!("prs: unexpected argument `{other}`")),
        }
    }
    Ok((repo_dir, limit))
}

fn parse_pr_preview_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<(PathBuf, u64), String> {
    let mut repo_dir = base.to_path_buf();
    let mut number: Option<u64> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => {}
            "--cwd" => repo_dir = PathBuf::from(next_value(&mut args, "pr-preview", "--cwd")?),
            "--number" => {
                number = Some(parse_number_for(
                    "pr-preview",
                    &next_value(&mut args, "pr-preview", "--number")?,
                )?)
            }
            other => return Err(format!("pr-preview: unexpected argument `{other}`")),
        }
    }
    match number {
        Some(number) => Ok((repo_dir, number)),
        None => Err("pr-preview: --number is required".to_string()),
    }
}

fn parse_limit(raw: &str) -> Result<u32, String> {
    parse_limit_for("issues", raw)
}

fn parse_limit_for(command: &str, raw: &str) -> Result<u32, String> {
    let value: u64 = raw.parse().map_err(|_| {
        format!("{command}: --limit wants a whole number between 1 and 100, got `{raw}`")
    })?;
    Ok(value.clamp(1, 100) as u32)
}

fn parse_number(raw: &str) -> Result<u64, String> {
    parse_number_for("preview", raw)
}

fn parse_number_for(command: &str, raw: &str) -> Result<u64, String> {
    let value: u64 = raw
        .parse()
        .map_err(|_| format!("{command}: --number wants a positive whole number, got `{raw}`"))?;
    if value == 0 {
        return Err(format!("{command}: --number starts at 1"));
    }
    Ok(value)
}

#[cfg(test)]
pub(crate) fn run_args(args: &[&str]) -> i32 {
    run(
        args.iter().map(|arg| arg.to_string()),
        Path::new("/tmp/herdr-flints"),
        Path::new("/nonexistent/herdr-flints/gh"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_command_exits_2() {
        assert_eq!(run_args(&["frobnicate"]), 2);
        assert_eq!(run_args(&[]), 2);
        assert_eq!(run_args(&["status", "--verbose"]), 2);
    }

    #[test]
    fn help_exits_0_and_lists_commands() {
        assert_eq!(run_args(&["--help"]), 0);
        assert_eq!(run_args(&["-h"]), 0);
        assert!(USAGE.contains("status"));
        assert!(USAGE.contains("greet"));
        assert!(USAGE.contains("repo"));
        assert!(USAGE.contains("issues"));
        assert!(USAGE.contains("preview"));
        assert!(USAGE.contains("prs"));
        assert!(USAGE.contains("pr-preview"));
    }

    #[test]
    fn greet_requires_a_name() {
        assert_eq!(run_args(&["greet", "--json"]), 2);
        assert_eq!(run_args(&["greet", "--name"]), 2);
    }

    #[test]
    fn limit_clamps_and_rejects_junk() {
        assert_eq!(parse_limit("0"), Ok(1));
        assert_eq!(parse_limit("30"), Ok(30));
        assert_eq!(parse_limit("1000"), Ok(100));
        assert!(parse_limit("-1").is_err());
        assert!(parse_limit("nope").is_err());
        assert_eq!(run_args(&["issues", "--limit", "nope"]), 2);
        assert_eq!(run_args(&["issues", "--limit"]), 2);
    }

    #[test]
    fn preview_requires_a_positive_number() {
        assert_eq!(run_args(&["preview"]), 2);
        assert_eq!(run_args(&["preview", "--number", "0"]), 2);
        assert_eq!(run_args(&["preview", "--number", "-3"]), 2);
        assert_eq!(run_args(&["preview", "--number", "abc"]), 2);
        assert_eq!(run_args(&["preview", "--number"]), 2);
    }

    #[test]
    fn prs_args_clamp_and_reject_junk() {
        let base = Path::new("/tmp/herdr-flints");
        let args = |raw: &[&str]| parse_prs_args(raw.iter().map(|arg| arg.to_string()), base);
        assert_eq!(args(&[]), Ok((base.to_path_buf(), 30)));
        assert_eq!(
            args(&["--limit", "0", "--cwd", "/srv/app"]),
            Ok((PathBuf::from("/srv/app"), 1))
        );
        assert_eq!(args(&["--limit", "1000"]), Ok((base.to_path_buf(), 100)));
        assert_eq!(args(&["--limit", "15"]), Ok((base.to_path_buf(), 15)));
        assert!(args(&["--limit", "nope"]).is_err());
        assert!(args(&["--limit"]).is_err());
        assert!(args(&["--json", "extra"]).is_err());
        assert_eq!(run_args(&["prs", "--limit", "nope"]), 2);
        assert_eq!(run_args(&["prs", "--limit"]), 2);
    }

    #[test]
    fn pr_preview_requires_a_positive_number() {
        let base = Path::new("/tmp/herdr-flints");
        let args =
            |raw: &[&str]| parse_pr_preview_args(raw.iter().map(|arg| arg.to_string()), base);
        assert_eq!(args(&["--number", "12"]), Ok((base.to_path_buf(), 12)));
        assert_eq!(
            args(&["--json", "--number", "7", "--cwd", "/srv/app"]),
            Ok((PathBuf::from("/srv/app"), 7))
        );
        assert!(args(&[]).is_err());
        assert!(args(&["--number", "0"]).is_err());
        assert!(args(&["--number", "-3"]).is_err());
        assert!(args(&["--number", "abc"]).is_err());
        assert_eq!(run_args(&["pr-preview"]), 2);
        assert_eq!(run_args(&["pr-preview", "--number", "0"]), 2);
        assert_eq!(run_args(&["pr-preview", "--number", "-3"]), 2);
        assert_eq!(run_args(&["pr-preview", "--number", "abc"]), 2);
        assert_eq!(run_args(&["pr-preview", "--number"]), 2);
    }
}

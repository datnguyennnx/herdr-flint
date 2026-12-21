use crate::features;
use crate::json;
use crate::jsonval::Value;
use crate::repo::Failure;
use std::path::{Path, PathBuf};

pub const USAGE: &str = "\
flints <command> [--json]
  issue list [--limit N] [--search TEXT] [--json] [--cwd PATH]
  issue show <REF> [--json] [--cwd PATH]
  issue timeline <REF> [--json] [--cwd PATH]
  issue comment <REF> --body-file PATH [--apply] [--json] [--cwd PATH]
  issue close <REF> --reason completed|not_planned [--comment-file PATH] [--apply] [--json] [--cwd PATH]
  pr list [--limit N] [--search TEXT] [--json] [--cwd PATH]
  pr show <REF> [--json] [--cwd PATH]
  pr threads <REF> [--unresolved] [--outdated] [--json] [--cwd PATH]
  pr diff <REF> [--file PATH] [--format patch|json] [--json] [--cwd PATH]
  pr commits <REF> [--json] [--cwd PATH]
  pr checks <REF> [--json] [--cwd PATH]
  pr comment <REF> --body-file PATH [--apply] [--json] [--cwd PATH]
  pr review <REF> --event approve|request-changes|comment --body-file PATH [--apply] [--json] [--cwd PATH]
  pr reply <THREAD_ID> --body-file PATH [--apply] [--json] [--cwd PATH]
  context <issue|pr> <REF> [--json] [--cwd PATH]
  solve <issue|pr> <REF> [--json] [--cwd PATH]
  skill                        Print the agent usage skill (comment tone, commands, report format)
  help
";

pub fn run(args: &[String], cwd: &Path, gh: &str) -> i32 {
    let Some(command) = args.first() else {
        return usage_error("missing command");
    };
    match command.as_str() {
        "-h" | "--help" | "help" => {
            if let Some(extra) = args.get(1) {
                return usage_error(&format!("help: unexpected argument `{extra}`"));
            }
            print!("{USAGE}");
            0
        }
        "issue" => run_issue(&args[1..], cwd, gh),
        "pr" => run_pr(&args[1..], cwd, gh),
        "context" => run_problem(&args[1..], cwd, gh, false),
        "solve" => run_problem(&args[1..], cwd, gh, true),
        "skill" => {
            if let Some(extra) = args.get(1) {
                return usage_error(&format!("skill: unexpected argument `{extra}`"));
            }
            print!("{}", features::problem::prompt::skill_md());
            0
        }
        other => usage_error(&format!("unknown command `{other}`")),
    }
}

fn run_issue(args: &[String], cwd: &Path, gh: &str) -> i32 {
    let Some(subcommand) = args.first() else {
        return usage_error("issue: missing subcommand (list, show, timeline, comment, close)");
    };
    match subcommand.as_str() {
        "list" => match parse_list_args(args[1..].iter().cloned(), "issue list", cwd) {
            Ok(parsed) => emit_value(
                features::issue::list::run(
                    &parsed.repo_dir,
                    gh,
                    parsed.limit,
                    parsed.search.as_deref(),
                ),
                parsed.json,
                features::issue::list::render_md,
            ),
            Err(message) => usage_error(&message),
        },
        "show" => match parse_ref_args(args[1..].iter().cloned(), "issue show", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
                    return code;
                }
                emit_value(
                    features::issue::show(&parsed.repo_dir, gh, parsed.number),
                    parsed.json,
                    features::issue::render_show_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "timeline" => match parse_ref_args(args[1..].iter().cloned(), "issue timeline", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
                    return code;
                }
                emit_value(
                    features::issue::timeline(&parsed.repo_dir, gh, parsed.number),
                    parsed.json,
                    features::issue::render_timeline_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "comment" => match parse_comment_args(args[1..].iter().cloned(), "issue comment", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo.repo_dir, &parsed.repo.slug) {
                    return code;
                }
                emit_value(
                    features::actions::issue_comment(
                        &parsed.repo.repo_dir,
                        gh,
                        parsed.repo.number,
                        &parsed.body_file,
                        parsed.apply,
                    ),
                    parsed.repo.json,
                    features::actions::render_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "close" => match parse_close_args(args[1..].iter().cloned(), "issue close", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo.repo_dir, &parsed.repo.slug) {
                    return code;
                }
                emit_value(
                    features::actions::issue_close(
                        &parsed.repo.repo_dir,
                        gh,
                        parsed.repo.number,
                        &parsed.reason,
                        parsed.comment_file.as_deref(),
                        parsed.apply,
                    ),
                    parsed.repo.json,
                    features::actions::render_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        other => usage_error(&format!("issue: unknown subcommand `{other}`")),
    }
}

fn run_pr(args: &[String], cwd: &Path, gh: &str) -> i32 {
    let Some(subcommand) = args.first() else {
        return usage_error(
            "pr: missing subcommand (list, show, threads, diff, commits, checks, comment, review, reply)",
        );
    };
    match subcommand.as_str() {
        "list" => match parse_list_args(args[1..].iter().cloned(), "pr list", cwd) {
            Ok(parsed) => emit_value(
                features::pr::list::run(
                    &parsed.repo_dir,
                    gh,
                    parsed.limit,
                    parsed.search.as_deref(),
                ),
                parsed.json,
                features::pr::list::render_md,
            ),
            Err(message) => usage_error(&message),
        },
        "show" => match parse_ref_args(args[1..].iter().cloned(), "pr show", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
                    return code;
                }
                emit_value(
                    features::pr::context::snapshot(&parsed.repo_dir, gh, parsed.number),
                    parsed.json,
                    features::pr::context::render_show_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "threads" => match parse_threads_args(args[1..].iter().cloned(), cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.parsed.repo_dir, &parsed.parsed.slug) {
                    return code;
                }
                emit_value(
                    features::pr::context::threads(
                        &parsed.parsed.repo_dir,
                        gh,
                        parsed.parsed.number,
                        parsed.unresolved,
                        parsed.outdated,
                    ),
                    parsed.parsed.json,
                    features::pr::context::render_threads_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "commits" => match parse_ref_args(args[1..].iter().cloned(), "pr commits", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
                    return code;
                }
                emit_value(
                    features::pr::context::commits(&parsed.repo_dir, gh, parsed.number),
                    parsed.json,
                    features::pr::context::render_commits_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "checks" => match parse_ref_args(args[1..].iter().cloned(), "pr checks", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
                    return code;
                }
                emit_value(
                    features::pr::context::checks(&parsed.repo_dir, gh, parsed.number),
                    parsed.json,
                    features::pr::context::render_checks_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "diff" => run_pr_diff(&args[1..], cwd, gh),
        "comment" => match parse_comment_args(args[1..].iter().cloned(), "pr comment", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo.repo_dir, &parsed.repo.slug) {
                    return code;
                }
                emit_value(
                    features::actions::pr_comment(
                        &parsed.repo.repo_dir,
                        gh,
                        parsed.repo.number,
                        &parsed.body_file,
                        parsed.apply,
                    ),
                    parsed.repo.json,
                    features::actions::render_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "review" => match parse_review_args(args[1..].iter().cloned(), "pr review", cwd) {
            Ok(parsed) => {
                if let Some(code) = check_slug(&parsed.repo.repo_dir, &parsed.repo.slug) {
                    return code;
                }
                emit_value(
                    features::actions::pr_review(
                        &parsed.repo.repo_dir,
                        gh,
                        parsed.repo.number,
                        &parsed.event,
                        &parsed.body_file,
                        parsed.apply,
                    ),
                    parsed.repo.json,
                    features::actions::render_md,
                )
            }
            Err(message) => usage_error(&message),
        },
        "reply" => match parse_reply_args(args[1..].iter().cloned(), "pr reply", cwd) {
            Ok(parsed) => emit_value(
                features::actions::pr_reply_in(
                    &parsed.repo_dir,
                    gh,
                    &parsed.thread_id,
                    &parsed.body_file,
                    parsed.apply,
                ),
                parsed.json,
                features::actions::render_md,
            ),
            Err(message) => usage_error(&message),
        },
        other => usage_error(&format!("pr: unknown subcommand `{other}`")),
    }
}

fn run_pr_diff(args: &[String], cwd: &Path, gh: &str) -> i32 {
    let parsed = match parse_diff_args(args.iter().cloned(), cwd) {
        Ok(parsed) => parsed,
        Err(message) => return usage_error(&message),
    };
    if let Some(code) = check_slug(&parsed.parsed.repo_dir, &parsed.parsed.slug) {
        return code;
    }
    let result = features::pr::diff::show(
        &parsed.parsed.repo_dir,
        gh,
        parsed.parsed.number,
        parsed.file.as_deref(),
    );
    match result {
        Ok(value) => {
            if parsed.parsed.json || parsed.format == DiffFormat::Json {
                json::emit(&value.stringify());
            } else if parsed.format == DiffFormat::Patch {
                print!("{}", features::pr::diff::render_patch(&value));
            } else {
                print!("{}", features::pr::diff::render_md(&value));
            }
            0
        }
        Err(failure) => features::fail(&failure),
    }
}

fn run_problem(args: &[String], cwd: &Path, gh: &str, solve: bool) -> i32 {
    let command = if solve { "solve" } else { "context" };
    let parsed = match parse_problem_args(args.iter().cloned(), command, cwd) {
        Ok(parsed) => parsed,
        Err(message) => return usage_error(&message),
    };
    if let Some(code) = check_slug(&parsed.repo_dir, &parsed.slug) {
        return code;
    }
    let (result, markdown) = if solve {
        (
            features::problem::solve(&parsed.repo_dir, gh, parsed.kind, parsed.number),
            features::problem::render_solve_md as fn(&Value) -> String,
        )
    } else {
        (
            features::problem::context(&parsed.repo_dir, gh, parsed.kind, parsed.number),
            features::problem::render_context_md as fn(&Value) -> String,
        )
    };
    emit_value(result, parsed.json, markdown)
}

fn emit_value(
    result: Result<Value, Failure>,
    json_output: bool,
    markdown: fn(&Value) -> String,
) -> i32 {
    match result {
        Ok(value) => {
            if json_output {
                json::emit(&value.stringify());
            } else {
                print!("{}", markdown(&value));
            }
            0
        }
        Err(failure) => features::fail(&failure),
    }
}

fn check_slug(repo_dir: &Path, slug: &Option<String>) -> Option<i32> {
    let slug = slug.as_deref()?;
    let repo = crate::repo::resolve(repo_dir).ok()?;
    if repo.slug() == slug {
        return None;
    }
    let failure = Failure::new(
        "repo_mismatch",
        format!(
            "ref targets `{slug}` but `{}` resolves to `{}`",
            repo_dir.display(),
            repo.slug()
        ),
    );
    Some(features::fail(&failure))
}

fn usage_error(message: &str) -> i32 {
    eprintln!("herdr-flints: {message}");
    eprintln!("herdr-flints: run `herdr-flints --help` for usage");
    2
}

fn next_value(
    args: &mut impl Iterator<Item = String>,
    command: &str,
    flag: &str,
) -> Result<String, String> {
    args.next()
        .ok_or_else(|| format!("{command}: {flag} needs a value"))
}

struct ListArgs {
    repo_dir: PathBuf,
    limit: usize,
    json: bool,
    search: Option<String>,
}

fn parse_list_args(
    mut args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<ListArgs, String> {
    let mut cwd: Option<PathBuf> = None;
    let mut limit: Option<usize> = None;
    let mut json = false;
    let mut search: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--cwd" => {
                let value = PathBuf::from(next_value(&mut args, command, "--cwd")?);
                set_once(&mut cwd, value, command, "--cwd")?;
            }
            "--limit" => {
                let raw = next_value(&mut args, command, "--limit")?;
                let value = parse_limit_for(command, &raw)?;
                set_once(&mut limit, value, command, "--limit")?;
            }
            "--search" => {
                let raw = next_value(&mut args, command, "--search")?;
                let value = parse_search_for(command, &raw)?;
                set_once(&mut search, value, command, "--search")?;
            }
            other => return Err(format!("{command}: unexpected argument `{other}`")),
        }
    }
    Ok(ListArgs {
        repo_dir: cwd.unwrap_or_else(|| base.to_path_buf()),
        limit: limit.unwrap_or(30),
        json,
        search,
    })
}

fn parse_search_for(command: &str, raw: &str) -> Result<String, String> {
    let value = raw.trim();
    let invalid = value.is_empty()
        || value.starts_with('-')
        || value.chars().any(char::is_control)
        || value.chars().count() > 256;
    if invalid {
        return Err(format!(
            "{command}: --search wants text up to 256 characters without control characters or a leading `-`"
        ));
    }
    Ok(value.to_string())
}

fn parse_limit_for(command: &str, raw: &str) -> Result<usize, String> {
    let message =
        || format!("{command}: --limit wants a whole number between 1 and 100, got `{raw}`");
    let value: u64 = raw.parse().map_err(|_| message())?;
    if !(1..=100).contains(&value) {
        return Err(message());
    }
    Ok(value as usize)
}

fn parse_ref(raw: &str) -> Result<(Option<String>, u64), String> {
    let text = raw.trim();
    let (slug, number_text) = match text.split_once('#') {
        Some((slug, number)) => {
            let slug = slug.trim();
            if slug.is_empty() {
                (None, number)
            } else if valid_slug(slug) {
                (Some(slug.to_string()), number)
            } else {
                return Err(bad_ref(raw));
            }
        }
        None => (None, text),
    };
    if number_text.is_empty() || !number_text.chars().all(|c| c.is_ascii_digit()) {
        return Err(bad_ref(raw));
    }
    let number: u64 = number_text.parse().map_err(|_| bad_ref(raw))?;
    if number == 0 {
        return Err(format!("invalid ref `{raw}`: number starts at 1"));
    }
    Ok((slug, number))
}

fn bad_ref(raw: &str) -> String {
    format!("invalid ref `{raw}`: want 123, #123 or owner/repo#123")
}

fn valid_slug(slug: &str) -> bool {
    let mut parts = slug.split('/');
    matches!(
        (parts.next(), parts.next(), parts.next()),
        (Some(owner), Some(repo), None) if !owner.is_empty() && !repo.is_empty()
    )
}

fn parse_ref_for(command: &str, raw: &str) -> Result<(Option<String>, u64), String> {
    parse_ref(raw).map_err(|message| format!("{command}: {message}"))
}

struct RefArgs {
    repo_dir: PathBuf,
    number: u64,
    slug: Option<String>,
    json: bool,
}

fn parse_ref_args(
    mut args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<RefArgs, String> {
    let mut cwd: Option<PathBuf> = None;
    let mut json = false;
    let mut raw_ref: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--cwd" => {
                let value = PathBuf::from(next_value(&mut args, command, "--cwd")?);
                set_once(&mut cwd, value, command, "--cwd")?;
            }
            other if other.starts_with('-') => {
                return Err(format!("{command}: unexpected argument `{other}`"))
            }
            other => {
                if raw_ref.replace(other.to_string()).is_some() {
                    return Err(format!("{command}: unexpected argument `{other}`"));
                }
            }
        }
    }
    let raw = raw_ref.ok_or_else(|| format!("{command}: REF is required"))?;
    let (slug, number) = parse_ref_for(command, &raw)?;
    Ok(RefArgs {
        repo_dir: cwd.unwrap_or_else(|| base.to_path_buf()),
        number,
        slug,
        json,
    })
}

struct ThreadsArgs {
    parsed: RefArgs,
    unresolved: bool,
    outdated: bool,
}

fn parse_threads_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<ThreadsArgs, String> {
    const COMMAND: &str = "pr threads";
    let mut cwd: Option<PathBuf> = None;
    let mut json = false;
    let mut unresolved = false;
    let mut outdated = false;
    let mut raw_ref: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--unresolved" => unresolved = true,
            "--outdated" => outdated = true,
            "--cwd" => {
                let value = PathBuf::from(next_value(&mut args, COMMAND, "--cwd")?);
                set_once(&mut cwd, value, COMMAND, "--cwd")?;
            }
            other if other.starts_with('-') => {
                return Err(format!("{COMMAND}: unexpected argument `{other}`"))
            }
            other => {
                if raw_ref.replace(other.to_string()).is_some() {
                    return Err(format!("{COMMAND}: unexpected argument `{other}`"));
                }
            }
        }
    }
    let raw = raw_ref.ok_or_else(|| format!("{COMMAND}: REF is required"))?;
    let (slug, number) = parse_ref_for(COMMAND, &raw)?;
    Ok(ThreadsArgs {
        parsed: RefArgs {
            repo_dir: cwd.unwrap_or_else(|| base.to_path_buf()),
            number,
            slug,
            json,
        },
        unresolved,
        outdated,
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum DiffFormat {
    Markdown,
    Patch,
    Json,
}

struct DiffArgs {
    parsed: RefArgs,
    file: Option<String>,
    format: DiffFormat,
}

fn parse_diff_args(
    mut args: impl Iterator<Item = String>,
    base: &Path,
) -> Result<DiffArgs, String> {
    const COMMAND: &str = "pr diff";
    let mut cwd: Option<PathBuf> = None;
    let mut json = false;
    let mut file: Option<String> = None;
    let mut format: Option<DiffFormat> = None;
    let mut raw_ref: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--cwd" => {
                let value = PathBuf::from(next_value(&mut args, COMMAND, "--cwd")?);
                set_once(&mut cwd, value, COMMAND, "--cwd")?;
            }
            "--file" => {
                let value = next_value(&mut args, COMMAND, "--file")?;
                set_once(&mut file, value, COMMAND, "--file")?;
            }
            "--format" => {
                let raw = next_value(&mut args, COMMAND, "--format")?;
                let value = match raw.as_str() {
                    "patch" => DiffFormat::Patch,
                    "json" => DiffFormat::Json,
                    other => {
                        return Err(format!(
                            "{COMMAND}: --format wants `patch` or `json`, got `{other}`"
                        ))
                    }
                };
                set_once(&mut format, value, COMMAND, "--format")?;
            }
            other if other.starts_with('-') => {
                return Err(format!("{COMMAND}: unexpected argument `{other}`"))
            }
            other => {
                if raw_ref.replace(other.to_string()).is_some() {
                    return Err(format!("{COMMAND}: unexpected argument `{other}`"));
                }
            }
        }
    }
    let raw = raw_ref.ok_or_else(|| format!("{COMMAND}: REF is required"))?;
    let format = format.unwrap_or(DiffFormat::Markdown);
    if json && format == DiffFormat::Patch {
        return Err(format!("{COMMAND}: --json conflicts with --format patch"));
    }
    let (slug, number) = parse_ref_for(COMMAND, &raw)?;
    Ok(DiffArgs {
        parsed: RefArgs {
            repo_dir: cwd.unwrap_or_else(|| base.to_path_buf()),
            number,
            slug,
            json,
        },
        file,
        format,
    })
}

#[derive(Clone, Copy)]
struct Allowed {
    cwd: bool,
    apply: bool,
    body_file: bool,
    comment_file: bool,
    reason: bool,
    event: bool,
}

impl Allowed {
    const NONE: Allowed = Allowed {
        cwd: false,
        apply: false,
        body_file: false,
        comment_file: false,
        reason: false,
        event: false,
    };
}

struct RawFlags {
    cwd: Option<PathBuf>,
    json: bool,
    apply: bool,
    body_file: Option<PathBuf>,
    comment_file: Option<PathBuf>,
    reason: Option<String>,
    event: Option<String>,
    positionals: Vec<String>,
}

fn set_once<T>(slot: &mut Option<T>, value: T, command: &str, flag: &str) -> Result<(), String> {
    if slot.is_some() {
        return Err(format!("{command}: {flag} given more than once"));
    }
    *slot = Some(value);
    Ok(())
}

fn scan_flags(
    mut args: impl Iterator<Item = String>,
    command: &str,
    allowed: Allowed,
) -> Result<RawFlags, String> {
    let mut raw = RawFlags {
        cwd: None,
        json: false,
        apply: false,
        body_file: None,
        comment_file: None,
        reason: None,
        event: None,
        positionals: Vec::new(),
    };
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => raw.json = true,
            "--apply" if allowed.apply => raw.apply = true,
            "--cwd" if allowed.cwd => {
                let value = PathBuf::from(next_value(&mut args, command, "--cwd")?);
                set_once(&mut raw.cwd, value, command, "--cwd")?;
            }
            "--body-file" if allowed.body_file => {
                let value = PathBuf::from(next_value(&mut args, command, "--body-file")?);
                set_once(&mut raw.body_file, value, command, "--body-file")?;
            }
            "--comment-file" if allowed.comment_file => {
                let value = PathBuf::from(next_value(&mut args, command, "--comment-file")?);
                set_once(&mut raw.comment_file, value, command, "--comment-file")?;
            }
            "--reason" if allowed.reason => {
                let value = next_value(&mut args, command, "--reason")?;
                set_once(&mut raw.reason, value, command, "--reason")?;
            }
            "--event" if allowed.event => {
                let value = next_value(&mut args, command, "--event")?;
                set_once(&mut raw.event, value, command, "--event")?;
            }
            other if other.starts_with('-') => {
                return Err(format!("{command}: unexpected argument `{other}`"))
            }
            other => raw.positionals.push(other.to_string()),
        }
    }
    Ok(raw)
}

fn one_positional(positionals: &[String], command: &str, label: &str) -> Result<String, String> {
    match positionals {
        [one] => Ok(one.clone()),
        [] => Err(format!("{command}: {label} is required")),
        [_, extra, ..] => Err(format!("{command}: unexpected argument `{extra}`")),
    }
}

fn repo_dir_for(raw: &RawFlags, base: &Path) -> PathBuf {
    raw.cwd.clone().unwrap_or_else(|| base.to_path_buf())
}

fn ref_from(raw: &RawFlags, command: &str, base: &Path) -> Result<RefArgs, String> {
    let text = one_positional(&raw.positionals, command, "REF")?;
    let (slug, number) = parse_ref_for(command, &text)?;
    Ok(RefArgs {
        repo_dir: repo_dir_for(raw, base),
        number,
        slug,
        json: raw.json,
    })
}

struct CommentArgs {
    repo: RefArgs,
    body_file: PathBuf,
    apply: bool,
}

fn parse_comment_args(
    args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<CommentArgs, String> {
    let raw = scan_flags(
        args,
        command,
        Allowed {
            cwd: true,
            apply: true,
            body_file: true,
            ..Allowed::NONE
        },
    )?;
    let repo = ref_from(&raw, command, base)?;
    let body_file = raw
        .body_file
        .ok_or_else(|| format!("{command}: --body-file is required"))?;
    Ok(CommentArgs {
        repo,
        body_file,
        apply: raw.apply,
    })
}

struct CloseArgs {
    repo: RefArgs,
    reason: String,
    comment_file: Option<PathBuf>,
    apply: bool,
}

fn parse_close_args(
    args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<CloseArgs, String> {
    let raw = scan_flags(
        args,
        command,
        Allowed {
            cwd: true,
            apply: true,
            comment_file: true,
            reason: true,
            ..Allowed::NONE
        },
    )?;
    let repo = ref_from(&raw, command, base)?;
    let raw_reason = raw
        .reason
        .ok_or_else(|| format!("{command}: --reason is required"))?;
    let reason = features::actions::CloseReason::parse(&raw_reason)
        .map_err(|failure| {
            format!(
                "{command}: --reason: {} (got `{raw_reason}`)",
                failure.message
            )
        })?
        .as_str()
        .to_string();
    Ok(CloseArgs {
        repo,
        reason,
        comment_file: raw.comment_file,
        apply: raw.apply,
    })
}

struct ReviewArgs {
    repo: RefArgs,
    event: String,
    body_file: PathBuf,
    apply: bool,
}

const REVIEW_EVENTS: [&str; 3] = ["approve", "request-changes", "comment"];

fn parse_review_args(
    args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<ReviewArgs, String> {
    let raw = scan_flags(
        args,
        command,
        Allowed {
            cwd: true,
            apply: true,
            body_file: true,
            event: true,
            ..Allowed::NONE
        },
    )?;
    let repo = ref_from(&raw, command, base)?;
    let event = raw
        .event
        .ok_or_else(|| format!("{command}: --event is required"))?;
    if !REVIEW_EVENTS.contains(&event.as_str()) {
        return Err(format!(
            "{command}: --event wants `approve`, `request-changes` or `comment`, got `{event}`"
        ));
    }
    let body_file = raw
        .body_file
        .ok_or_else(|| format!("{command}: --body-file is required"))?;
    Ok(ReviewArgs {
        repo,
        event,
        body_file,
        apply: raw.apply,
    })
}

struct ReplyArgs {
    repo_dir: PathBuf,
    thread_id: String,
    body_file: PathBuf,
    apply: bool,
    json: bool,
}

fn parse_reply_args(
    args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<ReplyArgs, String> {
    let raw = scan_flags(
        args,
        command,
        Allowed {
            cwd: true,
            apply: true,
            body_file: true,
            ..Allowed::NONE
        },
    )?;
    let thread_id = one_positional(&raw.positionals, command, "THREAD_ID")?;
    let repo_dir = repo_dir_for(&raw, base);
    let body_file = raw
        .body_file
        .ok_or_else(|| format!("{command}: --body-file is required"))?;
    Ok(ReplyArgs {
        repo_dir,
        thread_id,
        body_file,
        apply: raw.apply,
        json: raw.json,
    })
}

struct ProblemArgs {
    repo_dir: PathBuf,
    json: bool,
    kind: &'static str,
    number: u64,
    slug: Option<String>,
}

fn parse_problem_args(
    args: impl Iterator<Item = String>,
    command: &str,
    base: &Path,
) -> Result<ProblemArgs, String> {
    let raw = scan_flags(
        args,
        command,
        Allowed {
            cwd: true,
            ..Allowed::NONE
        },
    )?;
    let mut positionals = raw.positionals.iter();
    let kind_raw = positionals
        .next()
        .ok_or_else(|| format!("{command}: KIND is required (issue or pr)"))?;
    let kind = match kind_raw.as_str() {
        "issue" => "issue",
        "pr" => "pr",
        other => {
            return Err(format!(
                "{command}: KIND wants `issue` or `pr`, got `{other}`"
            ))
        }
    };
    let raw_ref = positionals
        .next()
        .ok_or_else(|| format!("{command}: REF is required"))?;
    if let Some(extra) = positionals.next() {
        return Err(format!("{command}: unexpected argument `{extra}`"));
    }
    let (slug, number) = parse_ref_for(command, raw_ref)?;
    Ok(ProblemArgs {
        repo_dir: repo_dir_for(&raw, base),
        json: raw.json,
        kind,
        number,
        slug,
    })
}

#[cfg(test)]
pub(crate) fn run_args(args: &[&str]) -> i32 {
    let owned: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    run(
        &owned,
        Path::new("/tmp/herdr-flints"),
        "/nonexistent/herdr-flints/gh",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_command_exits_2() {
        assert_eq!(run_args(&["bogus"]), 2);
        assert_eq!(run_args(&[]), 2);
    }

    #[test]
    fn help_exits_0_and_lists_commands() {
        assert_eq!(run_args(&["--help"]), 0);
        assert_eq!(run_args(&["-h"]), 0);
        assert_eq!(run_args(&["help"]), 0);
        assert_eq!(run_args(&["help", "extra"]), 2);
        assert_eq!(run_args(&["--help", "extra"]), 2);
        assert_eq!(run_args(&["-h", "extra"]), 2);
        assert!(USAGE.contains("issue list"));
        assert!(USAGE.contains("issue show <REF>"));
        assert!(USAGE.contains("issue timeline <REF>"));
        assert!(USAGE.contains("issue comment <REF>"));
        assert!(USAGE.contains("issue close <REF>"));
        assert!(USAGE.contains("pr list"));
        assert!(USAGE.contains("pr show <REF>"));
        assert!(USAGE.contains("pr threads <REF>"));
        assert!(USAGE.contains("pr diff <REF>"));
        assert!(USAGE.contains("pr commits <REF>"));
        assert!(USAGE.contains("pr checks <REF>"));
        assert!(USAGE.contains("pr comment <REF>"));
        assert!(USAGE.contains("pr review <REF>"));
        assert!(USAGE.contains("pr reply <THREAD_ID>"));
        assert!(USAGE.contains("context <issue|pr> <REF>"));
        assert!(USAGE.contains("solve <issue|pr> <REF>"));
        assert!(USAGE.contains("skill"));
        assert!(!USAGE.contains("pr delta"));
        assert!(!USAGE.contains("handoff"));
        assert!(!USAGE.contains("greet"));
        assert!(!USAGE.contains("status"));
        assert!(!USAGE.contains("preview"));
        assert!(!USAGE.contains("pr-preview"));
        assert!(!USAGE.contains("prs"));
        assert!(!USAGE.contains("issues"));
    }

    #[test]
    fn usage_mentions_search_for_issue_and_pr_list() {
        for prefix in ["issue list", "pr list"] {
            let line = USAGE
                .lines()
                .find(|line| line.trim_start().starts_with(prefix))
                .unwrap_or("");
            assert!(line.contains("--search"), "{prefix}: `{line}`");
        }
    }

    #[test]
    fn list_args_validate_limit_and_reject_junk() {
        let base = Path::new("/tmp/herdr-flints");
        let parse = |raw: &[&str], command: &str| {
            parse_list_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        let defaults = parse(&[], "issue list").unwrap();
        assert_eq!(defaults.repo_dir, base.to_path_buf());
        assert_eq!(defaults.limit, 30);
        assert!(!defaults.json);
        let parsed = parse(&["--limit", "1", "--cwd", "/srv/app", "--json"], "pr list").unwrap();
        assert_eq!(parsed.repo_dir, PathBuf::from("/srv/app"));
        assert_eq!(parsed.limit, 1);
        assert!(parsed.json);
        assert_eq!(parse(&["--limit", "100"], "issue list").unwrap().limit, 100);
        assert_eq!(parse(&["--limit", "15"], "pr list").unwrap().limit, 15);
        assert!(parse(&["--limit", "0"], "issue list").is_err());
        assert!(parse(&["--limit", "101"], "issue list").is_err());
        assert!(parse(&["--limit", "999"], "issue list").is_err());
        assert!(parse(&["--limit", "nope"], "issue list").is_err());
        assert!(parse(&["--limit", "-1"], "pr list").is_err());
        assert!(parse(&["--limit"], "issue list").is_err());
        assert!(parse(&["--limit", "5", "--limit", "6"], "issue list").is_err());
        assert!(parse(&["--cwd", "/a", "--cwd", "/b"], "issue list").is_err());
        assert!(parse(&["--bogus"], "pr list").is_err());
        assert_eq!(run_args(&["issue", "list", "--limit", "0"]), 2);
        assert_eq!(run_args(&["issue", "list", "--limit", "101"]), 2);
        assert_eq!(run_args(&["issue", "list", "--limit", "nope"]), 2);
        assert_eq!(run_args(&["issue", "list", "--limit"]), 2);
        assert_eq!(run_args(&["pr", "list", "--limit", "0"]), 2);
        assert_eq!(run_args(&["pr", "list", "--limit", "nope"]), 2);
        assert_eq!(run_args(&["pr", "list", "--limit"]), 2);
        assert_eq!(run_args(&["issue", "list", "--bogus"]), 2);
        assert_eq!(run_args(&["pr", "list", "--cwd"]), 2);
        assert_eq!(run_args(&["pr", "list", "--cwd", "/a", "--cwd", "/b"]), 2);
        let message = parse(&["--limit", "0"], "issue list").err().unwrap();
        assert!(message.contains("between 1 and 100"), "{message}");
    }

    #[test]
    fn list_args_parse_search_and_trim() {
        let base = Path::new("/tmp/herdr-flints");
        let parse = |raw: &[&str], command: &str| {
            parse_list_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        assert!(parse(&[], "issue list").unwrap().search.is_none());
        assert!(parse(&[], "pr list").unwrap().search.is_none());
        let issue = parse(&["--search", "  bug  "], "issue list").unwrap();
        assert_eq!(issue.search.as_deref(), Some("bug"));
        let pr = parse(&["--limit", "5", "--search", "fix crash"], "pr list").unwrap();
        assert_eq!(pr.search.as_deref(), Some("fix crash"));
        assert_eq!(pr.limit, 5);
        let longest = "a".repeat(256);
        let maxed = parse(&["--search", longest.as_str()], "issue list").unwrap();
        assert_eq!(maxed.search.as_deref(), Some(longest.as_str()));
        assert_ne!(run_args(&["issue", "list", "--search", "bug"]), 2);
        assert_ne!(run_args(&["pr", "list", "--search", "bug"]), 2);
    }

    #[test]
    fn list_args_reject_bad_search() {
        let base = Path::new("/tmp/herdr-flints");
        let parse = |raw: &[&str], command: &str| {
            parse_list_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        let bad: &[&[&str]] = &[
            &["--search", ""],
            &["--search", "   "],
            &["--search", "bug\nfix"],
            &["--search", "bug\rfix"],
            &["--search", "bug\u{0}fix"],
            &["--search", "-bug"],
            &["--search", "--json"],
            &["--search"],
            &["--search", "bug", "--search", "fix"],
        ];
        for raw in bad {
            assert!(parse(raw, "issue list").is_err(), "{raw:?}");
            assert!(parse(raw, "pr list").is_err(), "{raw:?}");
        }
        let too_long = "a".repeat(257);
        assert!(parse(&["--search", too_long.as_str()], "issue list").is_err());
        assert!(parse(&["--search", too_long.as_str()], "pr list").is_err());
        assert_eq!(run_args(&["issue", "list", "--search", ""]), 2);
        assert_eq!(run_args(&["issue", "list", "--search", "   "]), 2);
        assert_eq!(run_args(&["issue", "list", "--search"]), 2);
        assert_eq!(run_args(&["issue", "list", "--search", "-bug"]), 2);
        assert_eq!(run_args(&["issue", "list", "--search", "bug\nfix"]), 2);
        assert_eq!(
            run_args(&["issue", "list", "--search", too_long.as_str()]),
            2
        );
        assert_eq!(
            run_args(&["issue", "list", "--search", "bug", "--search", "fix"]),
            2
        );
        assert_eq!(run_args(&["pr", "list", "--search", ""]), 2);
        assert_eq!(run_args(&["pr", "list", "--search", "   "]), 2);
        assert_eq!(run_args(&["pr", "list", "--search"]), 2);
        assert_eq!(
            run_args(&["pr", "list", "--search", "bad\u{0}query"]),
            2
        );
    }

    #[test]
    fn ref_parser_accepts_number_and_slug_forms() {
        assert_eq!(parse_ref("123"), Ok((None, 123)));
        assert_eq!(parse_ref("#123"), Ok((None, 123)));
        assert_eq!(
            parse_ref("ada/herdr#7"),
            Ok((Some("ada/herdr".to_string()), 7))
        );
        assert!(parse_ref("").is_err());
        assert!(parse_ref("0").is_err());
        assert!(parse_ref("#0").is_err());
        assert!(parse_ref("-3").is_err());
        assert!(parse_ref("abc").is_err());
        assert!(parse_ref("ada/herdr").is_err());
        assert!(parse_ref("ada#7").is_err());
        assert!(parse_ref("ada/herdr#0").is_err());
        assert!(parse_ref("ada/herdr#x").is_err());
        assert!(parse_ref("a/b/c#7").is_err());
        assert!(parse_ref("123#7").is_err());
        assert!(parse_ref("+7").is_err());
    }

    #[test]
    fn ref_args_parse_ref_and_flags() {
        let base = Path::new("/tmp/herdr-flints");
        let args = |raw: &[&str], command: &str| {
            parse_ref_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        let parsed = args(&["#12", "--json", "--cwd", "/srv/app"], "issue show").unwrap();
        assert_eq!(parsed.number, 12);
        assert_eq!(parsed.slug, None);
        assert_eq!(parsed.repo_dir, PathBuf::from("/srv/app"));
        assert!(parsed.json);
        let parsed = args(&["ada/herdr#7"], "pr commits").unwrap();
        assert_eq!(parsed.slug, Some("ada/herdr".to_string()));
        assert_eq!(parsed.number, 7);
        assert!(args(&[], "pr show").is_err());
        assert!(args(&["12", "13"], "pr show").is_err());
        assert!(args(&["12", "--file", "x"], "pr show").is_err());
    }

    #[test]
    fn threads_flags_parse() {
        let base = Path::new("/tmp/herdr-flints");
        let parsed = parse_threads_args(
            ["#4", "--unresolved", "--outdated", "--json"]
                .iter()
                .map(|arg| arg.to_string()),
            base,
        )
        .unwrap();
        assert_eq!(parsed.parsed.number, 4);
        assert!(parsed.unresolved && parsed.outdated && parsed.parsed.json);
        assert!(parse_threads_args(["12"].iter().map(|arg| arg.to_string()), base).is_ok());
        assert!(
            parse_threads_args(["--outdated"].iter().map(|arg| arg.to_string()), base).is_err()
        );
        assert!(parse_threads_args(
            ["12", "--cwd", "/a", "--cwd", "/b"]
                .iter()
                .map(|arg| arg.to_string()),
            base
        )
        .is_err());
    }

    #[test]
    fn diff_flags_parse_and_validate_format() {
        let base = Path::new("/tmp/herdr-flints");
        let parse = |raw: &[&str]| parse_diff_args(raw.iter().map(|arg| arg.to_string()), base);
        let parsed = parse(&["ada/herdr#7", "--file", "src/main.rs", "--format", "patch"]).unwrap();
        assert_eq!(parsed.parsed.number, 7);
        assert_eq!(parsed.file, Some("src/main.rs".to_string()));
        assert_eq!(parsed.format, DiffFormat::Patch);
        let parsed = parse(&["#7", "--format", "json"]).unwrap();
        assert_eq!(parsed.format, DiffFormat::Json);
        let parsed = parse(&["7"]).unwrap();
        assert_eq!(parsed.format, DiffFormat::Markdown);
        let parsed = parse(&["7", "--json", "--format", "json"]).unwrap();
        assert!(parsed.parsed.json);
        assert_eq!(parsed.format, DiffFormat::Json);
        assert!(parse(&["7", "--format", "xml"]).is_err());
        assert!(parse(&["7", "--format", "patch", "--json"]).is_err());
        assert!(parse(&["7", "--format", "patch", "--format", "json"]).is_err());
        assert!(parse(&["7", "--file", "a", "--file", "b"]).is_err());
        assert!(parse(&["7", "--cwd", "/a", "--cwd", "/b"]).is_err());
        assert!(parse(&["7", "--format"]).is_err());
        assert!(parse(&["7", "--file"]).is_err());
        assert!(parse(&["7", "--unknown"]).is_err());
    }

    #[test]
    fn new_commands_reject_bad_refs_and_usage() {
        assert_eq!(run_args(&["issue"]), 2);
        assert_eq!(run_args(&["issue", "nope"]), 2);
        assert_eq!(run_args(&["issue", "show"]), 2);
        assert_eq!(run_args(&["issue", "show", "0"]), 2);
        assert_eq!(run_args(&["issue", "show", "abc"]), 2);
        assert_eq!(run_args(&["issue", "show", "12", "--bogus"]), 2);
        assert_eq!(run_args(&["issue", "timeline", "#0"]), 2);
        assert_eq!(run_args(&["pr"]), 2);
        assert_eq!(run_args(&["pr", "nope"]), 2);
        assert_eq!(run_args(&["pr", "show"]), 2);
        assert_eq!(run_args(&["pr", "threads", "#0"]), 2);
        assert_eq!(run_args(&["pr", "commits", "12", "--cwd"]), 2);
        assert_eq!(run_args(&["pr", "checks", "abc"]), 2);
        assert_eq!(run_args(&["pr", "diff", "12", "--format", "xml"]), 2);
        assert_eq!(run_args(&["pr", "diff", "12", "--format"]), 2);
        assert_eq!(run_args(&["pr", "diff", "0"]), 2);
    }

    #[test]
    fn problem_commands_reject_bad_usage() {
        assert_eq!(run_args(&["context"]), 2);
        assert_eq!(run_args(&["context", "issue"]), 2);
        assert_eq!(run_args(&["context", "bogus", "12"]), 2);
        assert_eq!(run_args(&["context", "issue", "0"]), 2);
        assert_eq!(run_args(&["context", "issue", "12", "--bogus"]), 2);
        assert_eq!(run_args(&["context", "issue", "12", "13"]), 2);
        assert_eq!(run_args(&["context", "issue", "12", "--cwd"]), 2);
        assert_eq!(run_args(&["context", "issue", "12", "--apply"]), 2);
        assert_eq!(run_args(&["solve"]), 2);
        assert_eq!(run_args(&["solve", "pr"]), 2);
        assert_eq!(run_args(&["solve", "nope", "#1"]), 2);
        assert_eq!(run_args(&["solve", "pr", "abc"]), 2);
        assert_eq!(run_args(&["solve", "pr", "1", "--body-file", "/tmp/b"]), 2);
        assert_eq!(run_args(&["skill", "--bogus"]), 2);
        assert_eq!(run_args(&["skill", "extra"]), 2);
        assert_eq!(run_args(&["skill"]), 0);
    }

    #[test]
    fn problem_args_parse_kind_ref_and_flags() {
        let base = Path::new("/tmp/herdr-flints");
        let parse = |raw: &[&str], command: &str| {
            parse_problem_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        let parsed = parse(
            &["pr", "ada/herdr#7", "--json", "--cwd", "/srv/app"],
            "context",
        )
        .unwrap();
        assert_eq!(parsed.kind, "pr");
        assert_eq!(parsed.number, 7);
        assert_eq!(parsed.slug, Some("ada/herdr".to_string()));
        assert_eq!(parsed.repo_dir, PathBuf::from("/srv/app"));
        assert!(parsed.json);
        let parsed = parse(&["issue", "12"], "solve").unwrap();
        assert_eq!(parsed.kind, "issue");
        assert_eq!(parsed.number, 12);
        assert_eq!(parsed.repo_dir, base.to_path_buf());
        assert!(!parsed.json);
        assert!(parse(&["issue"], "solve").is_err());
        assert!(parse(&["bogus", "12"], "solve").is_err());
        assert!(parse(&["pr", "0"], "solve").is_err());
        assert!(parse(&["pr", "1", "2"], "solve").is_err());
    }

    #[test]
    fn action_usage_errors_exit_2() {
        assert_eq!(run_args(&["issue", "comment"]), 2);
        assert_eq!(run_args(&["issue", "comment", "12"]), 2);
        assert_eq!(run_args(&["issue", "comment", "12", "--body-file"]), 2);
        assert_eq!(
            run_args(&["issue", "comment", "12", "--body-file", "/tmp/b", "--bogus"]),
            2
        );
        assert_eq!(run_args(&["issue", "close"]), 2);
        assert_eq!(run_args(&["issue", "close", "12"]), 2);
        assert_eq!(run_args(&["issue", "close", "12", "--reason", "done"]), 2);
        assert_eq!(run_args(&["pr", "comment"]), 2);
        assert_eq!(run_args(&["pr", "comment", "12"]), 2);
        assert_eq!(run_args(&["pr", "review"]), 2);
        assert_eq!(run_args(&["pr", "review", "12", "--event", "approve"]), 2);
        assert_eq!(
            run_args(&[
                "pr",
                "review",
                "12",
                "--event",
                "merge",
                "--body-file",
                "/tmp/b"
            ]),
            2
        );
        assert_eq!(
            run_args(&["pr", "review", "12", "--body-file", "/tmp/b"]),
            2
        );
        assert_eq!(run_args(&["pr", "reply"]), 2);
        assert_eq!(run_args(&["pr", "reply", "T1"]), 2);
        assert_eq!(
            run_args(&["pr", "reply", "T1", "--body-file", "/tmp/b", "--cwd"]),
            2
        );
        assert_eq!(run_args(&["pr", "delta"]), 2);
        assert_eq!(run_args(&["pr", "delta", "12"]), 2);
        assert_eq!(run_args(&["handoff"]), 2);
        assert_eq!(run_args(&["handoff", "inbox"]), 2);
    }

    #[test]
    fn action_parsers_parse_and_validate() {
        let base = Path::new("/tmp/herdr-flints");
        let parse_comment = |raw: &[&str], command: &str| {
            parse_comment_args(raw.iter().map(|arg| arg.to_string()), command, base)
        };
        let comment = parse_comment(
            &[
                "#7",
                "--body-file",
                "/tmp/body.md",
                "--apply",
                "--json",
                "--cwd",
                "/srv/app",
            ],
            "issue comment",
        )
        .unwrap();
        assert_eq!(comment.repo.number, 7);
        assert_eq!(comment.body_file, PathBuf::from("/tmp/body.md"));
        assert!(comment.apply && comment.repo.json);
        assert_eq!(comment.repo.repo_dir, PathBuf::from("/srv/app"));
        assert!(parse_comment(&["#7"], "issue comment").is_err());
        assert!(parse_comment(&["--body-file", "/tmp/b"], "pr comment").is_err());
        assert!(parse_comment(
            &["#7", "--body-file", "/tmp/b", "--body-file", "/tmp/c"],
            "pr comment"
        )
        .is_err());
        assert!(parse_comment(
            &["#7", "--body-file", "/tmp/b", "--reason", "completed"],
            "pr comment"
        )
        .is_err());

        let parse_close = |raw: &[&str]| {
            parse_close_args(raw.iter().map(|arg| arg.to_string()), "issue close", base)
        };
        let close = parse_close(&[
            "12",
            "--reason",
            "not_planned",
            "--comment-file",
            "/tmp/c.md",
        ])
        .unwrap();
        assert_eq!(close.repo.number, 12);
        assert_eq!(close.reason, "not_planned");
        assert_eq!(close.comment_file, Some(PathBuf::from("/tmp/c.md")));
        assert!(!close.apply);
        assert!(parse_close(&["12", "--reason", "done"]).is_err());
        assert!(parse_close(&["12", "--reason", "not planned"]).is_err());
        assert!(parse_close(&["12", "--reason", "duplicate"]).is_err());
        assert!(parse_close(&["12"]).is_err());
        assert!(parse_close(&["--reason", "completed"]).is_err());
        assert!(parse_close(&["12", "--reason", "completed", "--reason", "completed"]).is_err());
        assert!(parse_close(&["12", "--reason", "completed", "--body-file", "/tmp/b"]).is_err());
        assert!(
            parse_close(&["12", "--reason", "completed", "--cwd", "/a", "--cwd", "/b"]).is_err()
        );

        let parse_review = |raw: &[&str]| {
            parse_review_args(raw.iter().map(|arg| arg.to_string()), "pr review", base)
        };
        let review = parse_review(&[
            "#3",
            "--event",
            "request-changes",
            "--body-file",
            "/tmp/r.md",
            "--apply",
        ])
        .unwrap();
        assert_eq!(review.event, "request-changes");
        assert_eq!(review.body_file, PathBuf::from("/tmp/r.md"));
        assert!(review.apply);
        assert!(parse_review(&["#3", "--event", "approve"]).is_err());
        assert!(parse_review(&["#3", "--body-file", "/tmp/r.md"]).is_err());
        assert!(parse_review(&["#3", "--event", "merge", "--body-file", "/tmp/r.md"]).is_err());

        let parse_reply = |raw: &[&str]| {
            parse_reply_args(raw.iter().map(|arg| arg.to_string()), "pr reply", base)
        };
        let reply = parse_reply(&[
            "THREAD_1",
            "--body-file",
            "/tmp/x.md",
            "--apply",
            "--json",
            "--cwd",
            "/srv/app",
        ])
        .unwrap();
        assert_eq!(reply.thread_id, "THREAD_1");
        assert_eq!(reply.body_file, PathBuf::from("/tmp/x.md"));
        assert_eq!(reply.repo_dir, PathBuf::from("/srv/app"));
        assert!(reply.apply && reply.json);
        let defaulted = parse_reply(&["THREAD_1", "--body-file", "/tmp/x.md"]).unwrap();
        assert_eq!(defaulted.repo_dir, base.to_path_buf());
        assert!(parse_reply(&["THREAD_1"]).is_err());
        assert!(parse_reply(&["--body-file", "/tmp/x.md"]).is_err());
        assert!(parse_reply(&[
            "T",
            "--body-file",
            "/tmp/x.md",
            "--cwd",
            "/a",
            "--cwd",
            "/b"
        ])
        .is_err());
    }
}

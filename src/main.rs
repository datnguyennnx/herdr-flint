//! Std-only helper the `herdr-flints` JS app mod calls through `exec()`.
//!
//! Contract: one JSON line on stdout per successful command, diagnostics on
//! stderr, exit 0 on success and 2 on any usage error. `run` is pure with
//! respect to its arguments so unit tests never spawn a process.

use std::env;
use std::path::Path;
use std::process;

const NAME: &str = env!("CARGO_PKG_NAME");
const VERSION: &str = env!("CARGO_PKG_VERSION");

const USAGE: &str = "\
Usage: herdr-flints <command> [--json]

Commands:
  status       Report the helper name, version and working directory
  greet        Greet a caller, e.g. herdr-flints greet --name Ada
  help         Show this help (-h, --help)

Options:
  --json       Accepted for explicit callers; JSON is the only format
  -h, --help   Show this help
";

fn main() {
    let cwd = match env::current_dir() {
        Ok(cwd) => cwd,
        Err(error) => {
            eprintln!("herdr-flints: cannot read the working directory: {error}");
            process::exit(2);
        }
    };
    process::exit(run(env::args().skip(1), &cwd));
}

fn run(mut args: impl Iterator<Item = String>, cwd: &Path) -> i32 {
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
            Ok(()) => {
                println!("{}", status_json(cwd));
                0
            }
            Err(message) => usage_error(&message),
        },
        "greet" => match parse_greet(args) {
            Ok(name) => {
                println!("{}", greet_json(&name));
                0
            }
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

fn status_json(cwd: &Path) -> String {
    format!(
        r#"{{"ok":true,"name":"{}","version":"{}","cwd":"{}"}}"#,
        json_escape(NAME),
        json_escape(VERSION),
        json_escape(&cwd.display().to_string())
    )
}

fn greet_json(name: &str) -> String {
    format!(
        r#"{{"ok":true,"greeting":"{}"}}"#,
        json_escape(&format!("Hello, {name}."))
    )
}

fn json_escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
            '"' => escaped.push_str("\\\""),
            '\\' => escaped.push_str("\\\\"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            control if (control as u32) < 0x20 => {
                escaped.push_str(&format!("\\u{:04x}", control as u32));
            }
            other => escaped.push(other),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_args(args: &[&str]) -> i32 {
        run(
            args.iter().map(|arg| arg.to_string()),
            Path::new("/tmp/herdr-flints"),
        )
    }

    #[test]
    fn escape_quotes_and_backslashes() {
        assert_eq!(json_escape(r#"a"b\c"#), r#"a\"b\\c"#);
    }

    #[test]
    fn escape_control_characters() {
        assert_eq!(json_escape("a\nb\tc\rd"), r"a\nb\tc\rd");
        assert_eq!(json_escape("\u{1}"), r"\u0001");
        assert_eq!(json_escape("\u{1f}"), r"\u001f");
    }

    #[test]
    fn status_json_is_one_stable_line() {
        assert_eq!(
            status_json(Path::new("/tmp/herdr-flints/work")),
            r#"{"ok":true,"name":"herdr-flints","version":"0.1.0","cwd":"/tmp/herdr-flints/work"}"#
        );
        assert_eq!(run_args(&["status", "--json"]), 0);
    }

    #[test]
    fn greet_json_escapes_the_name() {
        assert_eq!(
            greet_json("Ada \"L\""),
            r#"{"ok":true,"greeting":"Hello, Ada \"L\"."}"#
        );
        assert_eq!(run_args(&["greet", "--name", "Ada", "--json"]), 0);
    }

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
    }

    #[test]
    fn greet_requires_a_name() {
        assert_eq!(run_args(&["greet", "--json"]), 2);
        assert_eq!(run_args(&["greet", "--name"]), 2);
    }
}

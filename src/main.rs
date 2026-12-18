//! Std-only helper the `herdr-flints` JS app mod calls through `exec()`.
//!
//! Contract: one JSON line on stdout per command, usage diagnostics on stderr
//! with exit 2. Repo and GitHub failures also print a JSON line, but exit 1 so
//! the app mod can render the reason. `cli::run` receives every external input
//! as an argument, so unit tests never read the real environment.

mod cli;
mod features;
mod gh;
mod git;
mod json;
mod jsonval;
mod repo;

use std::env;
use std::ffi::OsString;
use std::io::Write;
use std::process;

fn main() {
    let cwd = match env::current_dir() {
        Ok(cwd) => cwd,
        Err(error) => {
            eprintln!("herdr-flints: cannot read the working directory: {error}");
            exit_with(2);
        }
    };
    let gh = env::var_os("HERDR_FLINTS_GH")
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "gh".to_string());
    let args = match parse_args(env::args_os()) {
        Ok(args) => args,
        Err(message) => {
            eprintln!("{message}");
            exit_with(2);
        }
    };
    let code = cli::run(&args, &cwd, &gh);
    exit_with(code);
}

fn parse_args(raw: impl IntoIterator<Item = OsString>) -> Result<Vec<String>, String> {
    raw.into_iter()
        .skip(1)
        .map(|arg| {
            arg.into_string()
                .map_err(|_| "herdr-flints: arguments must be valid UTF-8".to_string())
        })
        .collect()
}

fn exit_with(code: i32) -> ! {
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().flush();
    process::exit(code);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_args_rejects_non_utf8_without_panicking() {
        use std::os::unix::ffi::OsStringExt;
        let raw = vec![
            OsString::from("herdr-flints"),
            OsString::from("issue"),
            OsString::from_vec(vec![b'b', 0xff, b'd']),
        ];
        let error = parse_args(raw).unwrap_err();
        assert!(error.contains("UTF-8"), "{error}");
    }

    #[test]
    fn parse_args_skips_program_name() {
        let raw = vec![OsString::from("herdr-flints"), OsString::from("--json")];
        assert_eq!(parse_args(raw).unwrap(), vec!["--json".to_string()]);
    }
}

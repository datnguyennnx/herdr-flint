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
mod repo;

use std::env;
use std::path::PathBuf;
use std::process;

fn main() {
    let cwd = match env::current_dir() {
        Ok(cwd) => cwd,
        Err(error) => {
            eprintln!("herdr-flints: cannot read the working directory: {error}");
            process::exit(2);
        }
    };
    let gh = env::var_os("HERDR_FLINTS_GH")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("gh"));
    process::exit(cli::run(env::args().skip(1), &cwd, &gh));
}

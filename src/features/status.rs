use crate::json;
use std::path::Path;

pub const NAME: &str = env!("CARGO_PKG_NAME");
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn status(cwd: &Path) -> i32 {
    json::emit(&status_json(cwd));
    0
}

pub fn greet(name: &str) -> i32 {
    json::emit(&greet_json(name));
    0
}

fn status_json(cwd: &Path) -> String {
    format!(
        r#"{{"ok":true,"name":"{}","version":"{}","cwd":"{}"}}"#,
        json::escape(NAME),
        json::escape(VERSION),
        json::escape(&cwd.display().to_string())
    )
}

fn greet_json(name: &str) -> String {
    format!(
        r#"{{"ok":true,"greeting":"{}"}}"#,
        json::escape(&format!("Hello, {name}."))
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::run_args;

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
}

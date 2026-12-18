use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const DEFAULT_TIMEOUT_MS: u64 = 10_000;

#[derive(Debug)]
pub enum LineError {
    Missing,
    Timeout(u64),
    Io(String),
}

pub fn line(dir: &Path, args: &[&str]) -> Option<String> {
    line_result(dir, args).ok().flatten()
}

pub fn line_result(dir: &Path, args: &[&str]) -> Result<Option<String>, LineError> {
    let timeout_ms = timeout_ms();
    let mut child = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(spawn_error)?;
    let stdout = child.stdout.take();
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = stdout {
            let _ = pipe.read_to_end(&mut bytes);
        }
        bytes
    });
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(LineError::Timeout(timeout_ms));
                }
                thread::sleep(Duration::from_millis(5));
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(LineError::Io(first_line(&error.to_string())));
            }
        }
    };
    let bytes = reader.join().unwrap_or_default();
    if !status.success() {
        return Ok(None);
    }
    let stdout = String::from_utf8_lossy(&bytes);
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(trimmed.to_string()))
    }
}

pub fn remote_url(root: &Path) -> Option<String> {
    if let Some(url) = line(root, &["remote", "get-url", "origin"]) {
        return Some(url);
    }
    let listing = line(root, &["remote"])?;
    let name = listing
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    line(root, &["remote", "get-url", name])
}

fn spawn_error(error: std::io::Error) -> LineError {
    if error.kind() == std::io::ErrorKind::NotFound {
        LineError::Missing
    } else {
        LineError::Io(first_line(&error.to_string()))
    }
}

fn first_line(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("git could not be started")
        .to_string()
}

fn timeout_ms() -> u64 {
    timeout_from_raw(std::env::var("HERDR_FLINTS_GIT_TIMEOUT_MS").ok().as_deref())
}

fn timeout_from_raw(raw: Option<&str>) -> u64 {
    raw.and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|ms| *ms > 0)
        .unwrap_or(DEFAULT_TIMEOUT_MS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spawn_errors_distinguish_missing_binary() {
        let missing = spawn_error(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"));
        assert!(matches!(missing, LineError::Missing));
        let other = spawn_error(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "denied",
        ));
        assert!(matches!(other, LineError::Io(_)));
    }

    #[test]
    fn timeout_override_parses_positive_values() {
        assert_eq!(timeout_from_raw(Some("250")), 250);
        assert_eq!(timeout_from_raw(Some("0")), DEFAULT_TIMEOUT_MS);
        assert_eq!(timeout_from_raw(Some("bad")), DEFAULT_TIMEOUT_MS);
        assert_eq!(timeout_from_raw(None), DEFAULT_TIMEOUT_MS);
    }
}

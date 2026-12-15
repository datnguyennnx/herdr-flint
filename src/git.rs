use std::path::Path;
use std::process::Command;

pub fn line(dir: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub fn remote_url(root: &Path) -> Option<String> {
    if let Some(url) = line(root, &["remote", "get-url", "origin"]) {
        return Some(url);
    }
    let listing = line(root, &["remote"])?;
    let name = listing.lines().map(str::trim).find(|line| !line.is_empty())?;
    line(root, &["remote", "get-url", name])
}

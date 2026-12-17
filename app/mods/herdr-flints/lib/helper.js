import { appHome, exec } from "herdr";

const HELPER_ERRORS = {
  not_git_repo: "This folder is not a git repo.",
  no_remote: "No git remote in this repo.",
  not_github: "This remote is not GitHub.",
  gh_missing: "gh is not installed.",
  auth: "Run `gh auth login`.",
  not_a_pull_request: "This number is not a pull request.",
};

export function cliPath() {
  return `${appHome()}/mods/herdr-flints/bin/herdr-flints`;
}

function reason(err) {
  return err && err.message ? err.message : String(err);
}

function errorReason(payload) {
  if (payload.error === "gh_failed") return payload.message || "gh failed.";
  return HELPER_ERRORS[payload.error] ?? (payload.message || payload.error || "Flint request failed");
}

function stderrLine(res) {
  return (
    String(res.stderr ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) || ""
  );
}

export async function callCli(args, cwd, timeoutMs = 15000) {
  if (!Array.isArray(args) || args.length === 0 || args.some((arg) => typeof arg !== "string" || !arg)) {
    return { ok: false, error: "usage", message: "Invalid CLI arguments." };
  }
  if (typeof cwd !== "string" || cwd.length === 0) {
    return { ok: false, error: "usage", message: "Missing working directory." };
  }

  let res;
  try {
    res = await exec(cliPath(), [...args, "--json", "--cwd", cwd], { timeout: timeoutMs });
  } catch (err) {
    return { ok: false, error: "exec", message: reason(err) };
  }

  let payload;
  try {
    payload = JSON.parse(String(res.stdout ?? "").trim());
  } catch {
    return { ok: false, error: "parse", message: stderrLine(res) || `exit ${res.code}` };
  }

  if (payload && payload.ok === false) {
    return { ok: false, error: payload.error || "error", message: errorReason(payload) };
  }
  if (res.code !== 0) {
    return {
      ok: false,
      error: "exec",
      message: stderrLine(res) || payload?.message || `exit ${res.code}`,
    };
  }
  return { ok: true, data: payload };
}

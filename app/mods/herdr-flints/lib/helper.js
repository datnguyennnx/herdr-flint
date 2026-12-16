import { appHome, exec } from "herdr";

const LIMIT = 30;
const TIMEOUT_MS = 15000;

export const HELPER_ERRORS = {
  not_git_repo: "This folder is not a git repo.",
  no_remote: "No git remote in this repo.",
  not_github: "This remote is not GitHub.",
  gh_missing: "gh is not installed.",
  auth: "Run `gh auth login`.",
};

const KIND_FLAGS = {
  issues: ["issues", "--json"],
  preview: ["preview", "--json"],
  prs: ["prs", "--json"],
  "pr-preview": ["pr-preview", "--json"],
};

export function helperPath() {
  return `${appHome()}/mods/herdr-flints/bin/herdr-flints`;
}

function helperArgs(kind, extra, cwd) {
  const base = KIND_FLAGS[kind] ?? [kind, "--json"];
  const limit = kind === "issues" || kind === "prs" ? ["--limit", String(LIMIT)] : [];
  return [...base, ...limit, ...extra, "--cwd", cwd];
}

export function reason(err) {
  return err && err.message ? err.message : String(err);
}

export function helperError(payload) {
  if (payload.error === "gh_failed") return payload.message || "gh failed.";
  return HELPER_ERRORS[payload.error] ?? payload.message ?? "Unknown helper error.";
}

function parse(res) {
  try {
    return JSON.parse(res.stdout);
  } catch {
    const first = (res.stderr || "").trim().split("\n")[0];
    return { ok: false, error: "parse", message: first || `helper exited ${res.code}` };
  }
}

export async function callHelper(kind, extra, cwd) {
  try {
    const res = await exec(helperPath(), helperArgs(kind, extra, cwd), { timeout: TIMEOUT_MS });
    return parse(res);
  } catch (err) {
    return { ok: false, error: "exec", message: reason(err) };
  }
}

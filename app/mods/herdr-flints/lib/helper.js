import { appHome, exec } from "herdr";

export const DEFAULT_TIMEOUT_MS = 15000;
export const COMMAND_TIMEOUTS = {
  "issue list": 15000,
  "issue show": 20000,
  "pr list": 15000,
  "pr show": 30000,
};

const HELPER_ERRORS = {
  not_git_repo: "This folder is not a git repo.",
  no_remote: "No git remote in this repo.",
  not_github: "This remote is not GitHub.",
  gh_missing: "gh is not installed.",
  auth: "Run `gh auth login`.",
  not_a_pull_request: "This number is not a pull request.",
  repo_mismatch: "That reference belongs to a different repository.",
  parse: "GitHub returned an unexpected response.",
  empty_body: "The body file is empty.",
  gh_failed: "GitHub CLI request failed.",
  internal: "Flint helper failed internally.",
  usage: "Invalid request to the Flint helper.",
  helper_missing: "Flint helper is not installed. Run `make install`.",
  timeout: "Flint helper timed out.",
};

export function cliPath() {
  return `${appHome()}/mods/herdr-flints/bin/herdr-flints`;
}

const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{8,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{10,}\b/g,
  /\b(authorization)\s*([:=])\s*(?:(?:token|bearer)\s+)?([^\s"',;]+)/gi,
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
  /\b(token|password|passwd|secret|api[_-]?key)\s*([:=])\s*([^\s"',;]+)/gi,
  /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
  /\b[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY)[A-Za-z0-9_]*\s*=\s*\S+/gi,
];

function redactSecrets(text) {
  let out = String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "");
  out = out.replace(SECRET_PATTERNS[0], "[redacted]");
  out = out.replace(SECRET_PATTERNS[1], "[redacted]");
  out = out.replace(SECRET_PATTERNS[2], "$1$2[redacted]");
  out = out.replace(SECRET_PATTERNS[3], "$1[redacted]");
  out = out.replace(SECRET_PATTERNS[4], "$1$2[redacted]");
  out = out.replace(SECRET_PATTERNS[5], "$1[redacted]@");
  out = out.replace(SECRET_PATTERNS[6], "[redacted]");
  return out;
}

function sanitize(text, maxLength = 400) {
  const redacted = redactSecrets(text).replace(/\s+/g, " ").trim();
  if (redacted.length <= maxLength) return redacted;
  return `${redacted.slice(0, maxLength - 1).trimEnd()}…`;
}

function reason(err) {
  if (!err) return "Unknown error";
  if (typeof err === "string") return sanitize(err);
  const parts = [];
  if (typeof err.code === "string" && err.code) parts.push(err.code);
  if (typeof err.message === "string" && err.message) parts.push(err.message);
  return sanitize(parts.join(": ") || String(err));
}

function errorReason(payload) {
  const code = typeof payload?.error === "string" && payload.error ? payload.error : "error";
  const message = sanitize(payload?.message);
  if (code === "gh_failed") return message || HELPER_ERRORS.gh_failed;
  if (HELPER_ERRORS[code]) return HELPER_ERRORS[code];
  return message || sanitize(code) || "Flint request failed";
}

function stderrLine(res) {
  const lines = String(res?.stderr ?? "").split(/\r?\n/);
  for (const line of lines) {
    const cleaned = sanitize(line);
    if (cleaned) return cleaned;
  }
  return "";
}

function parseJsonPayload(stdout) {
  const text = String(stdout ?? "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .trim();
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line || (line[0] !== "{" && line[0] !== "[")) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") return value;
    } catch {
      continue;
    }
  }
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function isPositiveNumber(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(n) && n > 0;
}

function resolveTimeout(args, timeout) {
  const opts =
    timeout && typeof timeout === "object" && !Array.isArray(timeout) ? timeout : {};
  const direct =
    typeof timeout === "number" || typeof timeout === "string"
      ? timeout
      : opts.timeoutMs ?? opts.timeout;
  if (isPositiveNumber(direct)) return Math.floor(Number(direct));
  const key = `${args[0] ?? ""} ${args[1] ?? ""}`.trim();
  const perCommand =
    opts.timeouts && typeof opts.timeouts === "object" ? opts.timeouts[key] : null;
  if (isPositiveNumber(perCommand)) return Math.floor(Number(perCommand));
  return COMMAND_TIMEOUTS[key] ?? DEFAULT_TIMEOUT_MS;
}

function isMissingError(err) {
  const code = String(err?.code ?? "").toUpperCase();
  const msg = String(err?.message ?? err ?? "");
  return code === "ENOENT" || /\bENOENT\b/.test(msg) || /no such file or directory/i.test(msg);
}

function isTimeoutError(err) {
  const code = String(err?.code ?? "").toUpperCase();
  const msg = String(err?.message ?? err ?? "");
  return code.includes("TIMEOUT") || /\btimed?\s*out\b|\btimeout\b/i.test(msg);
}

export async function callCli(args, cwd, timeoutMs) {
  if (
    !Array.isArray(args) ||
    args.length === 0 ||
    args.some((arg) => typeof arg !== "string" || !arg)
  ) {
    return { ok: false, error: "usage", message: "Invalid CLI arguments." };
  }
  if (typeof cwd !== "string" || cwd.length === 0) {
    return { ok: false, error: "usage", message: "Missing working directory." };
  }
  const timeout = resolveTimeout(args, timeoutMs);

  let res;
  try {
    res = await exec(cliPath(), [...args, "--json", "--cwd", cwd], { timeout });
  } catch (err) {
    if (isMissingError(err)) {
      return { ok: false, error: "helper_missing", message: HELPER_ERRORS.helper_missing };
    }
    if (isTimeoutError(err)) {
      return {
        ok: false,
        error: "timeout",
        message: `Flint helper timed out after ${Math.max(1, Math.round(timeout / 1000))}s.`,
      };
    }
    return { ok: false, error: "exec", message: reason(err) };
  }

  res = res && typeof res === "object" ? res : {};
  const codeNum = Number(res.code);
  const exitCode = Number.isFinite(codeNum) ? codeNum : 0;
  const payload = parseJsonPayload(res.stdout);

  if (payload && payload.ok === false) {
    return {
      ok: false,
      error: typeof payload.error === "string" && payload.error ? payload.error : "error",
      message: errorReason(payload),
    };
  }
  if (exitCode !== 0) {
    if (
      exitCode === 127 ||
      /\bENOENT\b/i.test(String(res.stderr ?? "")) ||
      /no such file or directory/i.test(String(res.stderr ?? ""))
    ) {
      return { ok: false, error: "helper_missing", message: HELPER_ERRORS.helper_missing };
    }
    if (exitCode === 124) {
      return {
        ok: false,
        error: "timeout",
        message: `Flint helper timed out after ${Math.max(1, Math.round(timeout / 1000))}s.`,
      };
    }
    return {
      ok: false,
      error: "exec",
      message:
        stderrLine(res) || sanitize(payload?.message) || `Flint helper exited with code ${exitCode}.`,
      exitCode,
    };
  }
  if (!payload) {
    return {
      ok: false,
      error: "parse",
      message: stderrLine(res) || "Flint helper returned invalid JSON.",
    };
  }
  return { ok: true, data: payload };
}

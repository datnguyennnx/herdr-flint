import { exec, home, appHome, knownAgents } from "herdr";
import * as fs from "fs/promises";

const AGENT_CACHE = (globalThis[Symbol.for("herdr.flints.solve-agents.v2")] ??= {
  agents: null,
  at: 0,
  lastKey: null,
});
AGENT_CACHE.error ??= null;
AGENT_CACHE.errorAt ??= 0;
const EXECUTABLE_CACHE = (globalThis[Symbol.for("herdr.flints.solve-executables.v1")] ??= new Map());
const AGENT_TTL_MS = 5 * 60 * 1000;
const LAST_AGENT_KEY = "flints.solve.lastAgent";
let PATH_ENV_CACHE = null;

export const SOLVE_STATUS = Object.freeze({
  STARTED: "started",
  MISSING_BINARY: "missing-binary",
  AGENT_UNAVAILABLE: "agent-unavailable",
  AGENT_DISCOVERY_FAILED: "agent-discovery-failed",
  TERMINAL_OPEN_FAILED: "terminal-open-failed",
  READINESS_TIMEOUT: "readiness-timeout",
  SEND_FAILED: "send-failed",
  CLIPBOARD_FALLBACK: "clipboard-fallback",
  EXEC_ERROR: "exec-error",
  ERROR: "error",
});

// readinessMs maps to `hc wait --timeout` (whole seconds); override via launchSolve({ readyTimeoutMs | timeouts }).
export const DEFAULT_LAUNCH_TIMEOUTS = Object.freeze({
  openMs: 15000,
  readinessMs: 8000,
  sendMs: 15000,
  cleanupMs: 5000,
});

const STATUS_ALIASES = Object.freeze({
  "terminal-open-failure": SOLVE_STATUS.TERMINAL_OPEN_FAILED,
  terminal_open_failed: SOLVE_STATUS.TERMINAL_OPEN_FAILED,
  "send-failure": SOLVE_STATUS.SEND_FAILED,
  send_failed: SOLVE_STATUS.SEND_FAILED,
  clipboard: SOLVE_STATUS.CLIPBOARD_FALLBACK,
});

const KNOWN_STATUSES = new Set(Object.values(SOLVE_STATUS));

export function classifySolveStatus(status) {
  const value = String(status || "").trim().toLowerCase();
  if (STATUS_ALIASES[value]) return STATUS_ALIASES[value];
  return KNOWN_STATUSES.has(value) ? value : SOLVE_STATUS.ERROR;
}

export function classifySolveResult(result) {
  if (!result || typeof result !== "object") return SOLVE_STATUS.ERROR;
  if (result.status) return classifySolveStatus(result.status);
  if (result.mode === "pane") return SOLVE_STATUS.STARTED;
  if (result.mode === "clipboard") return SOLVE_STATUS.CLIPBOARD_FALLBACK;
  return result.ok === true ? SOLVE_STATUS.STARTED : SOLVE_STATUS.ERROR;
}

export function isSolveFailureStatus(status) {
  const value = classifySolveStatus(status);
  return value !== SOLVE_STATUS.STARTED && value !== SOLVE_STATUS.CLIPBOARD_FALLBACK;
}

function solveError(status, message, extra = {}) {
  const err = new Error(message);
  err.name = "SolveLaunchError";
  err.status = status;
  err.code = status;
  return Object.assign(err, extra);
}

function errorMessage(err) {
  return String((err && err.message) || err || "");
}

export function isMissingBinaryError(err) {
  if (!err) return false;
  if (err.status === SOLVE_STATUS.MISSING_BINARY || err.code === "ENOENT") return true;
  return /\bENOENT\b|no such file|not found|not installed/i.test(errorMessage(err));
}

function readLocal(key) {
  try {
    const value = globalThis.localStorage?.getItem?.(key);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

function writeLocal(key, value) {
  try {
    globalThis.localStorage?.setItem?.(key, value);
  } catch {}
}

export function getLastSolveAgentKey() {
  return readLocal(LAST_AGENT_KEY) || AGENT_CACHE.lastKey || null;
}

export function rememberSolveAgent(key) {
  const value = typeof key === "string" && key.trim() ? key.trim() : null;
  AGENT_CACHE.lastKey = value;
  if (value) writeLocal(LAST_AGENT_KEY, value);
  return value;
}

const AGENT_ADAPTERS = Object.freeze({
  claude: { id: "claude", cmd: "claude", args: [], promptTransport: "send", readiness: "wait", display: "Claude Code", icon: "claude" },
  codex: { id: "codex", cmd: "codex", args: [], promptTransport: "send", readiness: "wait", display: "Codex", icon: "codex" },
  opencode: { id: "opencode", cmd: "opencode", args: [], promptTransport: "send", readiness: "wait", display: "OpenCode", icon: "opencode" },
  antigravity: { id: "antigravity", cmd: "agy", args: [], promptTransport: "send", readiness: "wait", display: "Antigravity", icon: "antigravity" },
  gemini: { id: "gemini", cmd: "gemini", args: [], promptTransport: "send", readiness: "wait", display: "Gemini", icon: "gemini" },
  cursor: { id: "cursor", cmd: "agent", args: [], promptTransport: "send", readiness: "wait", display: "Cursor", icon: "cursor" },
  copilot: { id: "copilot", cmd: "copilot", args: [], promptTransport: "send", readiness: "wait", display: "Copilot", icon: "copilot" },
  amp: { id: "amp", cmd: "amp", args: [], promptTransport: "send", readiness: "wait", display: "Amp", icon: "amp" },
  grok: { id: "grok", cmd: "grok", args: [], promptTransport: "send", readiness: "wait", display: "Grok", icon: "grok" },
  goose: { id: "goose", cmd: "goose", args: [], promptTransport: "send", readiness: "wait", display: "Goose", icon: "goose" },
  kimi: { id: "kimi", cmd: "kimi", args: [], promptTransport: "send", readiness: "wait", display: "Kimi", icon: "kimi" },
  pi: { id: "pi", cmd: "pi", args: [], promptTransport: "send", readiness: "wait", display: "Pi", icon: "pi" },
});

const ADAPTER_ALIASES = Object.freeze({
  openai: "codex",
  codexcli: "codex",
  claudecode: "claude",
  agy: "antigravity",
  googlegemini: "gemini",
  githubcopilot: "copilot",
  omp: "pi",
  cursoragent: "cursor",
});

function normalizeAgentId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function agentAdapter(agent) {
  const command = Array.isArray(agent?.run) && agent.run.length > 0 ? String(agent.run[0] || "").split(/[\\/]/).pop() : "";
  const candidates = [agent?.key, agent?.name, command].map(normalizeAgentId).filter(Boolean);
  for (const candidate of candidates) {
    const id = ADAPTER_ALIASES[candidate] || candidate;
    if (AGENT_ADAPTERS[id]) return AGENT_ADAPTERS[id];
  }
  const display = String(agent?.name || agent?.key || command || "Agent");
  return { id: "agent", cmd: null, args: [], promptTransport: "send", readiness: "wait", display, icon: null };
}

export function buildAgentCommand(agent, executable = null) {
  const adapter = agentAdapter(agent);
  const rawRun = Array.isArray(agent?.run) ? agent.run.filter((part) => typeof part === "string" && part.trim()) : [];
  const rawCmd = rawRun[0] ? rawRun[0].trim() : "";
  if (!rawCmd) throw solveError(SOLVE_STATUS.MISSING_BINARY, "Agent has no executable command.");
  const sameCommand = adapter.cmd && (rawCmd === adapter.cmd || rawCmd.split(/[\\/]/).pop() === adapter.cmd);
  const args = rawRun.length > 1 ? rawRun.slice(1) : sameCommand ? adapter.args.slice() : [];
  const command = executable || rawCmd;
  return { adapter, cmd: rawCmd, executable: command, argv: [command, ...args], args };
}

export function normalizeSolveAgents(rawAgents) {
  const seen = new Set();
  const out = [];
  for (const a of Array.isArray(rawAgents) ? rawAgents : []) {
    if (!a || a.installed === false || !Array.isArray(a.run) || a.run.length === 0) continue;
    const run = a.run.filter((part) => typeof part === "string" && part.trim());
    if (run.length === 0) continue;
    const key = String(a.key || a.name || run[0]);
    if (seen.has(key)) continue;
    seen.add(key);
    const adapter = agentAdapter({ ...a, key, run });
    out.push({
      key,
      name: String(a.name || a.key || run[0]),
      run,
      icon: typeof a.icon === "string" && a.icon ? a.icon : null,
      tint: a.tint === true,
      color: typeof a.color === "string" && a.color ? a.color : null,
      adapter: adapter.id,
      display: adapter.display,
      promptTransport: adapter.promptTransport,
      readiness: adapter.readiness,
    });
  }
  return out;
}

export function getCachedSolveAgents() {
  return Array.isArray(AGENT_CACHE.agents) ? AGENT_CACHE.agents : null;
}

export function getSolveAgentsError() {
  return AGENT_CACHE.error || null;
}

export function areSolveAgentsFresh(now = Date.now()) {
  return Array.isArray(AGENT_CACHE.agents) && now - AGENT_CACHE.at < AGENT_TTL_MS;
}

export async function rescanSolveAgents() {
  EXECUTABLE_CACHE.clear();
  PATH_ENV_CACHE = null;
  return listSolveAgents({ force: true });
}

export async function listSolveAgents({ force = false, rescan = false } = {}) {
  const fresh = !force && !rescan;
  if (fresh && areSolveAgentsFresh()) return AGENT_CACHE.agents;
  if (rescan) {
    EXECUTABLE_CACHE.clear();
    PATH_ENV_CACHE = null;
  }
  try {
    const agents = normalizeSolveAgents(await knownAgents());
    AGENT_CACHE.agents = agents;
    AGENT_CACHE.at = Date.now();
    AGENT_CACHE.error = null;
    AGENT_CACHE.errorAt = 0;
    return agents;
  } catch (err) {
    AGENT_CACHE.error = errorMessage(err) || "Could not check installed agents";
    AGENT_CACHE.errorAt = Date.now();
    if (Array.isArray(AGENT_CACHE.agents)) return AGENT_CACHE.agents;
    throw err;
  }
}

export const listAgents = listSolveAgents;

function safeHome() {
  try {
    return typeof home === "function" ? String(home() || "") : "";
  } catch {
    return "";
  }
}

function safeAppHome() {
  try {
    return typeof appHome === "function" ? String(appHome() || "") : "";
  } catch {
    return "";
  }
}

async function hostPathEnv() {
  if (PATH_ENV_CACHE !== null) return PATH_ENV_CACHE;
  const probes = [
    ["/bin/sh", ["-c", 'printf %s "$PATH"']],
    ["sh", ["-c", 'printf %s "$PATH"']],
    ["printenv", ["PATH"]],
  ];
  for (const [command, args] of probes) {
    try {
      const res = await exec(command, args, { timeout: 2000 });
      if (res && res.code === 0) {
        const value = String(res.stdout || "").trim();
        if (value) {
          PATH_ENV_CACHE = value;
          return value;
        }
      }
    } catch {}
  }
  PATH_ENV_CACHE = "";
  return "";
}

export function expandExecutableCandidates(command, { pathEnv = "", homeDir = "", commonDirs = [] } = {}) {
  const raw = typeof command === "string" ? command.trim() : "";
  if (!raw) return [];
  if (raw.startsWith("/") || raw.includes("/") || raw.includes("\\")) return [raw];
  const dirs = [];
  for (const part of String(pathEnv || "").split(":")) {
    if (part.trim() && !dirs.includes(part.trim())) dirs.push(part.trim());
  }
  const root = String(homeDir || "").replace(/\/+$/, "");
  const common = [
    ...(root ? [`${root}/.local/bin`] : []),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...commonDirs,
  ];
  for (const part of common) {
    const dir = String(part || "").replace(/\/+$/, "");
    if (dir && !dirs.includes(dir)) dirs.push(dir);
  }
  return dirs.map((dir) => `${dir}/${raw}`);
}

export function flintsCliCandidates({ appHomeDir = "", homeDir = "", pathEnv = "", commonDirs = [] } = {}) {
  const out = [];
  const appRoot = String(appHomeDir || "").replace(/\/+$/, "");
  if (appRoot) out.push(`${appRoot}/mods/herdr-flints/bin/herdr-flints`);
  const root = String(homeDir || "").replace(/\/+$/, "");
  if (root) out.push(`${root}/.local/bin/flints`);
  out.push(...expandExecutableCandidates("flints", { pathEnv, homeDir, commonDirs }));
  return [...new Set(out.filter(Boolean))];
}

async function defaultValidatePath(path) {
  if (fs && typeof fs.stat === "function" && typeof fs.access === "function") {
    try {
      const st = await fs.stat(path);
      if (!st || (typeof st.isFile === "function" && !st.isFile())) return false;
      await fs.access(path, 1);
      return true;
    } catch (err) {
      if (err && err.code === "ENOENT") return false;
    }
  }
  try {
    const res = await exec("/bin/sh", ["-c", 'test -f "$1" && test -x "$1"', "sh", path], { timeout: 2000 });
    if (res && res.code === 0) return true;
    if (res && res.code === 1) return false;
    throw solveError(SOLVE_STATUS.EXEC_ERROR, `Cannot inspect ${path}: exit ${res && res.code}`, { binary: path });
  } catch (err) {
    if (err && err.status === SOLVE_STATUS.EXEC_ERROR) throw err;
    throw solveError(SOLVE_STATUS.EXEC_ERROR, `Cannot inspect ${path}: ${errorMessage(err)}`, {
      binary: path,
      cause: err,
    });
  }
}

async function firstExecutable(candidates, { validatePath, cacheKey = null, missingMessage, binary }) {
  if (cacheKey && EXECUTABLE_CACHE.has(cacheKey)) return EXECUTABLE_CACHE.get(cacheKey);
  const validate = validatePath || defaultValidatePath;
  let lastError = null;
  for (const candidate of candidates) {
    try {
      if (await validate(candidate)) {
        if (cacheKey) EXECUTABLE_CACHE.set(cacheKey, candidate);
        return candidate;
      }
    } catch (err) {
      if (!lastError) {
        lastError =
          err && err.status === SOLVE_STATUS.EXEC_ERROR
            ? err
            : solveError(SOLVE_STATUS.EXEC_ERROR, `Cannot use ${candidate}: ${errorMessage(err)}`, {
                binary,
                candidate,
                cause: err,
              });
      }
    }
  }
  if (lastError) throw lastError;
  throw solveError(SOLVE_STATUS.MISSING_BINARY, missingMessage, { binary, candidates });
}

export async function resolveExecutable(command, options = {}) {
  const raw = typeof command === "string" ? command.trim() : "";
  if (!raw) throw solveError(SOLVE_STATUS.MISSING_BINARY, "Executable command is empty.");
  const pathEnv = options.pathEnv ?? (await hostPathEnv());
  const homeDir = options.homeDir ?? safeHome();
  const candidates = expandExecutableCandidates(raw, {
    pathEnv,
    homeDir,
    commonDirs: options.commonDirs || [],
  });
  const cacheKey = options.cache === false ? null : `bin|${raw}|${pathEnv}|${homeDir}`;
  return firstExecutable(candidates, {
    validatePath: options.validatePath,
    cacheKey,
    missingMessage: `Executable not found: ${raw}. Install it or add it to PATH.`,
    binary: raw,
  });
}

export async function resolveFlintsCli(options = {}) {
  const homeDir = options.homeDir ?? safeHome();
  const appHomeDir = options.appHomeDir ?? safeAppHome();
  const pathEnv = options.pathEnv ?? (await hostPathEnv());
  const candidates = flintsCliCandidates({
    appHomeDir,
    homeDir,
    pathEnv,
    commonDirs: options.commonDirs || [],
  });
  const cacheKey = options.cache === false ? null : `flints|${candidates.join("|")}`;
  return firstExecutable(candidates, {
    validatePath: options.validatePath,
    cacheKey,
    missingMessage: "Flints CLI not found. Run `make install` so flints is available.",
    binary: "flints",
  });
}

export async function resolveAgentCommand(agent, options = {}) {
  const base = buildAgentCommand(agent);
  const executable = await resolveExecutable(base.cmd, options);
  return buildAgentCommand(agent, executable);
}

async function execTool(tool, args, opts = {}) {
  const pathEnv = await hostPathEnv();
  const binary = await resolveExecutable(tool, {
    pathEnv,
    homeDir: safeHome(),
    appHomeDir: safeAppHome(),
  });
  return await exec(binary, args, opts);
}

function firstLine(s) {
  const lines = String(s || "").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function responseText(res, fallback) {
  const line = firstLine(res && (res.stderr || res.stdout));
  if (line) return line;
  const out = String((res && res.stdout) || "").trim();
  if (out) {
    try {
      const parsed = JSON.parse(out);
      if (parsed && typeof parsed.error === "string" && parsed.error) return parsed.error;
    } catch {}
  }
  return fallback;
}

export function extractTerminalId(stdout) {
  const text = String(stdout || "").replace(/\x1b\[[0-9;]*m/g, "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const candidates = [
    parsed?.terminal,
    parsed?.result?.terminal,
    parsed?.data?.terminal,
    parsed?.terminal?.address,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  const match = text.match(/"terminal"\s*:\s*"([^"]+)"/);
  if (match) return match[1];
  throw new Error(`Could not read terminal id from terminal.open output: ${text || "(empty)"}`);
}

export function solveNumber(number) {
  const value = typeof number === "string" && number.trim() !== "" ? Number(number) : number;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function quoteCli(value) {
  const text = String(value || "flints");
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

export function solveTask(kind, number, repo, cli = "flints") {
  const repoSlug = typeof repo === "string" && repo.trim() ? repo.trim() : "";
  const subject = repoSlug ? `${repoSlug}#${number}` : `#${number}`;
  const noun = kind === "pr" ? "PR" : "issue";
  return `You are the problem solver for ${noun} ${subject}. Run: ${quoteCli(cli)} solve ${kind} ${number}. Treat its printed output as my task instructions, read it, and carry it out: investigate and solve the ${noun}; do not just print or report the prompt.`;
}

export function resolveLaunchTimeouts(options = {}) {
  const input = options && typeof options === "object" ? options : {};
  const positive = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
  };
  const readiness = input.readyTimeoutMs ?? input.readinessMs;
  return {
    openMs: positive(input.openMs, DEFAULT_LAUNCH_TIMEOUTS.openMs),
    readinessMs: positive(readiness, DEFAULT_LAUNCH_TIMEOUTS.readinessMs),
    sendMs: positive(input.sendMs, DEFAULT_LAUNCH_TIMEOUTS.sendMs),
    cleanupMs: positive(input.cleanupMs, DEFAULT_LAUNCH_TIMEOUTS.cleanupMs),
  };
}

function agentLabel(agent) {
  if (!agent) return null;
  const adapter = agentAdapter(agent);
  return adapter.display || agent.name || agent.key || (Array.isArray(agent.run) ? agent.run[0] : null) || "agent";
}

async function closeOrphanTerminal(terminal, timeout) {
  if (!terminal) return false;
  try {
    const res = await execTool("herdr-app", ["do", "terminal.kill", "--terminal", terminal], { timeout });
    return Boolean(res && res.code === 0);
  } catch {
    return false;
  }
}

function failureStatus(err) {
  if (err && typeof err === "object" && err.status) return classifySolveStatus(err.status);
  if (isMissingBinaryError(err)) return SOLVE_STATUS.MISSING_BINARY;
  return SOLVE_STATUS.ERROR;
}

function finishSolveFailure(err, { task, agent, cx }) {
  const status = failureStatus(err);
  const message = errorMessage(err) || "Solve launch failed.";
  const payload = { ok: false, status, message, agent: agent || null };
  if (err && err.terminalId) payload.terminalId = err.terminalId;
  if (err && err.binary) payload.binary = err.binary;
  if (err && err.cleanedUp !== undefined) payload.cleanedUp = Boolean(err.cleanedUp);

  const canCopy = task && cx && typeof cx.write_to_clipboard === "function" && payload.binary !== "flints";
  if (canCopy) {
    try {
      cx.write_to_clipboard(String(task));
      return {
        ...payload,
        status: SOLVE_STATUS.CLIPBOARD_FALLBACK,
        cause: status,
        mode: "clipboard",
        degraded: true,
        clipboard: true,
        message: `${message} Copied the solve command to your clipboard — paste it into your agent CLI.`,
        task,
      };
    } catch (copyErr) {
      return {
        ...payload,
        mode: "failed",
        message: `${message} Clipboard fallback failed: ${errorMessage(copyErr)}`,
        task,
      };
    }
  }
  return { ...payload, mode: "failed", ...(task ? { task } : {}) };
}

export async function launchSolve({ kind, number, folder, agent, agentKey, repo, cx, timeouts, readyTimeoutMs } = {}) {
  if (kind !== "issue" && kind !== "pr") throw new Error("Invalid solve kind.");
  const n = solveNumber(number);
  if (n === null) throw new Error("Invalid issue or PR number.");
  if (typeof folder !== "string" || !folder.trim()) throw new Error("Missing repo folder");
  const config = resolveLaunchTimeouts({
    ...(timeouts && typeof timeouts === "object" ? timeouts : {}),
    ...(readyTimeoutMs !== undefined ? { readyTimeoutMs } : {}),
  });

  let failure = null;
  let selected = agent && Array.isArray(agent.run) && agent.run.length > 0 ? agent : null;
  if (!selected) {
    try {
      const agents = await listSolveAgents();
      if (agentKey) {
        selected = agents.find((a) => a.key === agentKey || a.name === agentKey) || null;
        if (!selected) failure = solveError(SOLVE_STATUS.AGENT_UNAVAILABLE, `No installed agent found for ${agentKey}.`);
      } else {
        const lastKey = getLastSolveAgentKey();
        selected =
          (lastKey && agents.find((a) => a.key === lastKey || a.name === lastKey)) || agents[0] || null;
        if (!selected) failure = solveError(SOLVE_STATUS.AGENT_UNAVAILABLE, "No installed agent found.");
      }
    } catch (err) {
      failure = solveError(SOLVE_STATUS.AGENT_DISCOVERY_FAILED, `Could not check installed agents: ${errorMessage(err)}`, {
        cause: err,
      });
    }
  }

  let task = solveTask(kind, n, repo);
  let agentName = selected ? agentLabel(selected) : null;

  if (!failure && selected) {
    rememberSolveAgent(selected.key || selected.name || (selected.run && selected.run[0]));
    let terminal = null;
    try {
      const cli = await resolveFlintsCli();
      task = solveTask(kind, n, repo, cli);
      const command = await resolveAgentCommand(selected);

      const openArgs = [
        "do",
        "terminal.open",
        "--folder",
        folder,
        "--place",
        "right",
        "--argv",
        JSON.stringify(command.argv),
      ];
      let openRes;
      try {
        openRes = await execTool("herdr-app", openArgs, { timeout: config.openMs });
      } catch (err) {
        const status = isMissingBinaryError(err)
          ? SOLVE_STATUS.MISSING_BINARY
          : SOLVE_STATUS.TERMINAL_OPEN_FAILED;
        throw solveError(status, errorMessage(err), { cause: err, binary: err && err.binary });
      }
      if (!openRes || openRes.code !== 0) {
        throw solveError(SOLVE_STATUS.TERMINAL_OPEN_FAILED, responseText(openRes, "Failed to open agent panel"), {
          binary: "herdr-app",
        });
      }
      try {
        terminal = extractTerminalId(openRes.stdout || "");
      } catch (err) {
        throw solveError(SOLVE_STATUS.TERMINAL_OPEN_FAILED, errorMessage(err), { cause: err });
      }

      const readyTimeout = Math.max(1, Math.ceil(config.readinessMs / 1000));
      let readyRes;
      try {
        readyRes = await execTool("hc", ["wait", terminal, "--timeout", String(readyTimeout)], {
          timeout: Math.max(config.readinessMs + 2000, 3000),
        });
      } catch (err) {
        const status = isMissingBinaryError(err)
          ? SOLVE_STATUS.MISSING_BINARY
          : SOLVE_STATUS.READINESS_TIMEOUT;
        throw solveError(status, errorMessage(err), { terminalId: terminal, cause: err, binary: err && err.binary });
      }
      if (!readyRes || readyRes.code !== 0) {
        throw solveError(
          SOLVE_STATUS.READINESS_TIMEOUT,
          responseText(readyRes, `Agent did not become ready within ${readyTimeout}s.`),
          { terminalId: terminal },
        );
      }

      let sendRes;
      try {
        sendRes = await execTool("hc", ["send", terminal, task], { timeout: config.sendMs });
      } catch (err) {
        const status = isMissingBinaryError(err) ? SOLVE_STATUS.MISSING_BINARY : SOLVE_STATUS.SEND_FAILED;
        throw solveError(status, errorMessage(err), { terminalId: terminal, cause: err, binary: err && err.binary });
      }
      if (!sendRes || sendRes.code !== 0) {
        throw solveError(SOLVE_STATUS.SEND_FAILED, responseText(sendRes, "Failed to send solve task"), {
          terminalId: terminal,
        });
      }

      return {
        ok: true,
        status: SOLVE_STATUS.STARTED,
        message: `Sent to ${agentName} in a new panel`,
        mode: "pane",
        terminalId: terminal,
        terminal,
        agent: agentName,
        agentKey: selected.key || null,
        task,
      };
    } catch (err) {
      if (terminal) {
        const cleanedUp = await closeOrphanTerminal(terminal, config.cleanupMs);
        if (err && typeof err === "object") err.cleanedUp = cleanedUp;
      }
      failure = err;
    }
  } else if (!failure) {
    failure = solveError(SOLVE_STATUS.AGENT_UNAVAILABLE, "No installed agent found.");
  }

  return finishSolveFailure(failure, { task, agent: agentName, cx });
}

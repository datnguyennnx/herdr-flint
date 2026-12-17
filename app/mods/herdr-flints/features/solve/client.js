import { exec, home, knownAgents } from "herdr";

const AGENT_CACHE = (globalThis[Symbol.for("herdr.flints.solve-agents.v2")] ??= {
  agents: null,
  at: 0,
  lastKey: null,
});
const AGENT_TTL_MS = 5 * 60 * 1000;

export function getCachedSolveAgents() {
  return Array.isArray(AGENT_CACHE.agents) ? AGENT_CACHE.agents : null;
}

export function areSolveAgentsFresh(now = Date.now()) {
  return Array.isArray(AGENT_CACHE.agents) && now - AGENT_CACHE.at < AGENT_TTL_MS;
}

export async function listSolveAgents({ force = false } = {}) {
  if (!force && areSolveAgentsFresh()) return AGENT_CACHE.agents;
  try {
    const agents = await knownAgents();
    const seen = new Set();
    const out = [];
    for (const a of Array.isArray(agents) ? agents : []) {
      if (!a || a.installed !== true || !Array.isArray(a.run) || a.run.length === 0) continue;
      const key = String(a.key || a.name || a.run[0]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        name: String(a.name || a.key || a.run[0]),
        run: a.run.slice(),
        icon: typeof a.icon === "string" && a.icon ? a.icon : null,
        tint: a.tint === true,
        color: typeof a.color === "string" && a.color ? a.color : null,
      });
    }
    AGENT_CACHE.agents = out;
    AGENT_CACHE.at = Date.now();
    return out;
  } catch (err) {
    if (Array.isArray(AGENT_CACHE.agents)) return AGENT_CACHE.agents;
    throw err;
  }
}

async function execTool(tool, args, opts) {
  try {
    return await exec(tool, args, opts);
  } catch (err) {
    let root = null;
    try {
      root = typeof home === "function" ? home() : null;
    } catch {
      root = null;
    }
    if (!root) throw err;
    try {
      return await exec(`${root}/.local/bin/${tool}`, args, opts);
    } catch {
      throw err;
    }
  }
}

function firstLine(s) {
  const lines = String(s || "").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function extractTerminalId(stdout) {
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

function solveNumber(number) {
  const value = typeof number === "string" && number.trim() !== "" ? Number(number) : number;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function solveTask(kind, number, repo) {
  const repoSlug = typeof repo === "string" && repo.trim() ? repo.trim() : "";
  const subject = repoSlug ? `${repoSlug}#${number}` : `#${number}`;
  const noun = kind === "pr" ? "PR" : "issue";
  return `You are the problem solver for ${noun} ${subject}. Run: flints solve ${kind} ${number}. Treat its printed output as my task instructions, read it, and carry it out: investigate and solve the ${noun}; do not just print or report the prompt.`;
}

export async function launchSolve({ kind, number, folder, agent, agentKey, repo, cx }) {
  if (kind !== "issue" && kind !== "pr") throw new Error("Invalid solve kind.");
  const n = solveNumber(number);
  if (n === null) throw new Error("Invalid issue or PR number.");
  if (typeof folder !== "string" || !folder.trim()) throw new Error("Missing repo folder");
  const task = solveTask(kind, n, repo);

  let failure = null;
  try {
    let selected = agent && Array.isArray(agent.run) && agent.run.length > 0 ? agent : null;
    if (!selected) {
      const agents = await listSolveAgents();
      if (agentKey) {
        selected = agents.find((a) => a.key === agentKey || a.name === agentKey) || null;
        if (!selected) failure = new Error("No installed agent found.");
      } else {
        selected = agents[0] || null;
        if (!selected) failure = new Error("No installed agent found.");
      }
    }
    if (selected) {
      AGENT_CACHE.lastKey = selected.key;
      const openArgs = [
        "do",
        "terminal.open",
        "--folder",
        folder,
        "--place",
        "right",
        "--argv",
        JSON.stringify(selected.run),
      ];
      const openRes = await execTool("herdr-app", openArgs, { timeout: 15000 });
      if (!openRes || openRes.code !== 0) {
        throw new Error(
          firstLine((openRes && (openRes.stderr || openRes.stdout)) || "") ||
            "Failed to open agent panel",
        );
      }
      const terminal = extractTerminalId(openRes.stdout || "");
      try {
        await execTool("hc", ["wait", terminal, "--timeout", "8"], { timeout: 15000 });
      } catch (_) {}
      const sendRes = await execTool("hc", ["send", terminal, task], { timeout: 15000 });
      if (!sendRes || sendRes.code !== 0) {
        throw new Error(
          firstLine((sendRes && (sendRes.stderr || sendRes.stdout)) || "") ||
            "Failed to send solve task",
        );
      }
      return {
        mode: "pane",
        agent: selected.name || selected.key || selected.run[0] || "agent",
        terminal,
        task,
      };
    }
  } catch (err) {
    failure = err;
  }

  if (cx && typeof cx.write_to_clipboard === "function") {
    cx.write_to_clipboard(String(task));
    return {
      mode: "clipboard",
      agent: null,
      message: failure ? String(failure.message || failure) : "No CLI agent available",
    };
  }
  throw failure || new Error("No CLI agent available");
}

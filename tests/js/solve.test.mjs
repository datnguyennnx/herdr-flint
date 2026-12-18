import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const stub = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const HERDR = stub(`
export const exec = async () => ({ code: 0, stdout: "", stderr: "" });
export const home = () => "/home/tester";
export const appHome = () => "/app";
export const knownAgents = async () => [];
export const theme = () => ({});
`);
const GPUI_KIT = stub("export const div = () => ({}); export const image = () => ({}); export const svg = () => ({});");
const GPUI_BASE = stub("export const h_flex = () => ({});");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "herdr") return { url: HERDR, shortCircuit: true };
    if (specifier === "gpui-kit") return { url: GPUI_KIT, shortCircuit: true };
    if (specifier === "gpui-base") return { url: GPUI_BASE, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const client = await import("../../app/mods/herdr-flints/features/solve/client.js");
const ui = await import("../../app/mods/herdr-flints/features/solve/ui.js");

test("solveNumber and solveTask build issue/pr prompts", () => {
  assert.equal(client.solveNumber(42), 42);
  assert.equal(client.solveNumber(" 7 "), 7);
  for (const bad of [0, -1, 1.5, "abc", "", "0", null, undefined, NaN]) {
    assert.equal(client.solveNumber(bad), null, String(bad));
  }
  const issue = client.solveTask("issue", 42, "acme/widgets");
  assert.match(issue, /^You are the problem solver for issue acme\/widgets#42\./);
  assert.match(issue, /Run: flints solve issue 42\./);
  assert.match(issue, /do not just print or report the prompt/);
  const pr = client.solveTask("pr", "9", "", "/Users/me/My Tools/flints");
  assert.match(pr, /PR #9/);
  assert.match(pr, /Run: '\/Users\/me\/My Tools\/flints' solve pr 9\./);
});

test("extractTerminalId reads nested JSON, ANSI output and raw fragments", () => {
  assert.equal(client.extractTerminalId('{"terminal":"t1"}'), "t1");
  assert.equal(client.extractTerminalId('\u001b[32m{"result":{"terminal":"t2"}}\u001b[0m'), "t2");
  assert.equal(client.extractTerminalId('{"data":{"terminal":"t3"}}'), "t3");
  assert.equal(client.extractTerminalId('{"terminal":{"address":"t4"}}'), "t4");
  assert.equal(client.extractTerminalId('noise "terminal": "t5" tail'), "t5");
  assert.throws(() => client.extractTerminalId(""), /Could not read terminal id/);
  assert.throws(() => client.extractTerminalId('{"other":1}'), /Could not read terminal id/);
});

test("normalizeSolveAgents filters invalid entries and accepts installed !== false", () => {
  const agents = client.normalizeSolveAgents([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "ghost", run: ["ghost"], installed: false },
    { key: "future", name: "Future", run: ["future"] },
    { key: "legacy", name: "Legacy", run: ["legacy"], installed: null },
    { key: "empty", run: [], installed: true },
    { key: "blank", run: ["  "], installed: true },
    { key: "claude", name: "Duplicate", run: ["claude"], installed: true },
  ]);
  assert.deepEqual(agents.map((a) => a.key), ["claude", "future", "legacy"]);
  assert.equal(agents[0].adapter, "claude");
  assert.equal(agents[0].promptTransport, "send");
  assert.equal(agents[1].adapter, "agent");
});

test("agent adapters and command building keep provider details thin", () => {
  const claude = client.buildAgentCommand({ key: "claude", name: "Claude Code", run: ["claude"] }, "/opt/homebrew/bin/claude");
  assert.deepEqual(
    [claude.adapter.id, claude.adapter.promptTransport, claude.adapter.readiness, claude.adapter.display, claude.adapter.icon],
    ["claude", "send", "wait", "Claude Code", "claude"],
  );
  assert.deepEqual(claude.argv, ["/opt/homebrew/bin/claude"]);
  const overridden = client.buildAgentCommand({ key: "claude", run: ["my-claude", "--flag", "x"] }, "/usr/local/bin/my-claude");
  assert.equal(overridden.adapter.id, "claude");
  assert.deepEqual(overridden.argv, ["/usr/local/bin/my-claude", "--flag", "x"]);
  assert.equal(client.agentAdapter({ key: "openai", run: ["codex"] }).id, "codex");
  assert.equal(client.agentAdapter({ name: "agy", run: ["agy"] }).id, "antigravity");
  const unknown = client.agentAdapter({ key: "custom-cli", name: "Custom CLI", run: ["custom"] });
  assert.equal(unknown.id, "agent");
  assert.equal(unknown.display, "Custom CLI");
  assert.throws(() => client.buildAgentCommand({ key: "empty", run: [] }), (err) => err.status === "missing-binary");
});

test("expandExecutableCandidates searches PATH then common directories", () => {
  assert.deepEqual(
    client.expandExecutableCandidates("claude", { pathEnv: "/custom/bin:/usr/bin", homeDir: "/Users/me" }),
    ["/custom/bin/claude", "/usr/bin/claude", "/Users/me/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
  );
  assert.deepEqual(client.expandExecutableCandidates("./bin/agent", { pathEnv: "/usr/bin" }), ["./bin/agent"]);
  assert.deepEqual(client.expandExecutableCandidates("/abs/agent", {}), ["/abs/agent"]);
});

test("resolveExecutable validates paths and separates missing from other failures", async () => {
  const seen = [];
  const hit = await client.resolveExecutable("claude", {
    pathEnv: "/custom/bin",
    homeDir: "/Users/me",
    cache: false,
    validatePath: async (path) => {
      seen.push(path);
      return path === "/opt/homebrew/bin/claude";
    },
  });
  assert.equal(hit, "/opt/homebrew/bin/claude");
  assert.deepEqual(seen, ["/custom/bin/claude", "/Users/me/.local/bin/claude", "/opt/homebrew/bin/claude"]);
  await assert.rejects(
    () => client.resolveExecutable("claude", { pathEnv: "/custom/bin", homeDir: "/Users/me", cache: false, validatePath: async () => false }),
    (err) => err.status === "missing-binary" && /claude/.test(err.message),
  );
  await assert.rejects(
    () =>
      client.resolveExecutable("claude", {
        pathEnv: "/custom/bin",
        homeDir: "/Users/me",
        cache: false,
        validatePath: async () => {
          throw Object.assign(new Error("permission denied"), { code: "EACCES" });
        },
      }),
    (err) => err.status === "exec-error",
  );
});

test("flintsCliCandidates and resolveFlintsCli prefer app home mod bin", async () => {
  const candidates = client.flintsCliCandidates({ appHomeDir: "/app", homeDir: "/Users/me", pathEnv: "/usr/bin" });
  assert.equal(candidates[0], "/app/mods/herdr-flints/bin/herdr-flints");
  for (const expected of ["/Users/me/.local/bin/flints", "/usr/bin/flints", "/opt/homebrew/bin/flints", "/usr/local/bin/flints"]) {
    assert.ok(candidates.includes(expected), expected);
  }
  const resolved = await client.resolveFlintsCli({
    appHomeDir: "/app",
    homeDir: "/Users/me",
    pathEnv: "/usr/bin",
    cache: false,
    validatePath: async (path) => path === "/app/mods/herdr-flints/bin/herdr-flints",
  });
  assert.equal(resolved, "/app/mods/herdr-flints/bin/herdr-flints");
  await assert.rejects(
    () => client.resolveFlintsCli({ appHomeDir: "/app", homeDir: "/Users/me", pathEnv: "/usr/bin", cache: false, validatePath: async () => false }),
    (err) => err.status === "missing-binary" && /Flints CLI/.test(err.message),
  );
});

test("agent icon validation and fallback specs", () => {
  assert.equal(ui.validateAgentIconPath("mods/herdr-flints/icons/agents/claude.svg"), "mods/herdr-flints/icons/agents/claude.svg");
  for (const bad of [
    "",
    "icons/claude.svg",
    "/mods/herdr-flints/icons/claude.svg",
    "~/.config/herdr-app/mods/herdr-flints/icons/claude.svg",
    "../claude.svg",
    "mods/herdr-flints/../evil.svg",
    "mods/other/icons/claude.svg",
    "https://evil.example/claude.svg",
    "data:image/svg+xml,<svg/>",
    "mods/herdr-flints/icons/claude.png",
    "mods/herdr-flints/icons/claude.svg?x=1",
    "mods/herdr-flints//icons/claude.svg",
    "mods\\herdr-flints\\icons\\claude.svg",
  ]) {
    assert.equal(ui.validateAgentIconPath(bad), null, bad);
  }
  const tinted = ui.agentIconSpec({ key: "claude", icon: "mods/herdr-flints/icons/agents/claude.svg", tint: true, color: "#fff" });
  assert.equal(tinted.kind, "svg");
  assert.equal(tinted.path, "mods/herdr-flints/icons/agents/claude.svg");
  assert.equal(tinted.color, "#fff");
  assert.equal(ui.agentIconSpec({ key: "claude", icon: "mods/herdr-flints/icons/agents/claude.svg" }).kind, "image");
  const rejected = ui.agentIconSpec({ key: "claude", icon: "../../etc/passwd.svg" });
  assert.equal(rejected.kind, "svg");
  assert.equal(rejected.path, "mods/herdr-flints/icons/agents/claude.svg");
  assert.equal(ui.agentIconSpec({ key: "unknown-agent" }).kind, "icon");
});

test("launch timeout configuration is explicit and overridable", () => {
  assert.equal(client.resolveLaunchTimeouts().readinessMs, 8000);
  assert.equal(client.resolveLaunchTimeouts({ readyTimeoutMs: 2500 }).readinessMs, 2500);
  const custom = client.resolveLaunchTimeouts({ readinessMs: 1000, sendMs: 5000 });
  assert.equal(custom.readinessMs, 1000);
  assert.equal(custom.sendMs, 5000);
});

test("result status classification and solveStatusView distinguish outcomes", () => {
  assert.equal(client.classifySolveResult({ ok: true, status: "started" }), "started");
  assert.equal(client.classifySolveResult({ ok: false, status: "missing-binary" }), "missing-binary");
  assert.equal(client.classifySolveResult({ ok: false, status: "terminal-open-failed" }), "terminal-open-failed");
  assert.equal(client.classifySolveResult({ ok: false, status: "readiness-timeout" }), "readiness-timeout");
  assert.equal(client.classifySolveResult({ ok: false, status: "send-failed" }), "send-failed");
  assert.equal(client.classifySolveResult({ ok: false, status: "clipboard-fallback", cause: "missing-binary" }), "clipboard-fallback");
  assert.equal(client.classifySolveResult({ ok: true }), "error");
  assert.equal(client.classifySolveResult({ mode: "pane" }), "error");
  assert.equal(client.classifySolveStatus("terminal-open-failure"), "error");
  assert.equal(client.classifySolveStatus("mystery"), "error");
  assert.equal(client.isSolveFailureStatus("started"), false);
  assert.equal(client.isSolveFailureStatus("clipboard-fallback"), false);
  assert.equal(client.isSolveFailureStatus("missing-binary"), true);
  assert.equal(client.isMissingBinaryError({ code: "ENOENT" }), true);
  assert.equal(client.isMissingBinaryError({ message: "Permission denied" }), false);

  const fallback = ui.solveStatusView({
    solveResult: { ok: false, status: "clipboard-fallback", cause: "missing-binary", message: "Claude Code not found. Copied the solve command to your clipboard." },
  });
  assert.equal(fallback.status, "clipboard-fallback");
  assert.equal(fallback.tone, "fallback");
  assert.match(fallback.text, /Copied/);
  const error = ui.solveStatusView({ solveResult: { ok: false, status: "missing-binary", message: "Executable not found: claude" } });
  assert.equal(error.tone, "error");
  assert.match(error.text, /claude/);
  assert.equal(ui.solveStatusView({ solveNote: "Sent to Claude in a new panel" }).tone, "muted");
  assert.equal(
    ui.solveStatusView({ solveLaunch: { ok: true, status: "started", message: "legacy fallback" } }),
    null,
  );
});

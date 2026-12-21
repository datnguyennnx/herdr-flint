import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const stub = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

const RECORDER = `
function makeElement() {
  const state = { calls: [], items: [] };
  const proxy = new Proxy(state, {
    get(target, prop) {
      if (prop === "calls") return target.calls;
      if (prop === "items") return target.items;
      if (prop === "when") {
        return (cond, branch) => {
          target.calls.push(["when", Boolean(cond)]);
          if (cond) {
            const out = branch(proxy);
            return out == null ? proxy : out;
          }
          return proxy;
        };
      }
      if (prop === "child") {
        return (item) => {
          target.calls.push(["child"]);
          target.items.push(item);
          return proxy;
        };
      }
      if (prop === "children") {
        return (items) => {
          const list = Array.from(items || []);
          target.calls.push(["children", list.length]);
          target.items.push(...list);
          return proxy;
        };
      }
      return (...args) => {
        target.calls.push([String(prop), ...args]);
        return proxy;
      };
    },
  });
  return proxy;
}
function makeInputState(options = {}) {
  let value = typeof options.value === "string" ? options.value : "";
  return {
    value() { return value; },
    set_value(next) { value = String(next ?? ""); },
    replace(text) { value = String(text ?? ""); },
    content() { return { text: value, tokens: [] }; },
    tokens() { return []; },
    selected_range() { return { start: value.length, end: value.length }; },
    set_selected_range() {},
    on() { return true; },
    focus() {},
    blur() {},
    release() { return true; },
    set_masked() {},
    set_loading() {},
    set_step() {},
    set_min() {},
    set_max() {},
    replace_with_token() {},
    replace_range_with_token() {},
  };
}
export class View {}
export function div() { return makeElement(); }
export function svg() { return makeElement(); }
export function image() { return makeElement(); }
export function input() { return makeElement(); }
export const Popup = {
  new(id, trigger) {
    const el = makeElement();
    el.id(id);
    el.trigger(trigger);
    return el;
  },
};
export const TextView = { markdown() { return makeElement(); } };
export const Editor = { new() { return makeElement(); } };
export const EditorState = { new() { return makeInputState(); } };
export const Input = { new() { return makeElement(); } };
export const InputState = { new(options) { return makeInputState(options); } };
`;

const GPUI_BASE = `
function makeElement() {
  const state = { calls: [], items: [] };
  const proxy = new Proxy(state, {
    get(target, prop) {
      if (prop === "calls") return target.calls;
      if (prop === "items") return target.items;
      if (prop === "when") {
        return (cond, branch) => {
          target.calls.push(["when", Boolean(cond)]);
          if (cond) {
            const out = branch(proxy);
            return out == null ? proxy : out;
          }
          return proxy;
        };
      }
      if (prop === "child") {
        return (item) => {
          target.calls.push(["child"]);
          target.items.push(item);
          return proxy;
        };
      }
      if (prop === "children") {
        return (items) => {
          const list = Array.from(items || []);
          target.calls.push(["children", list.length]);
          target.items.push(...list);
          return proxy;
        };
      }
      return (...args) => {
        target.calls.push([String(prop), ...args]);
        return proxy;
      };
    },
  });
  return proxy;
}
function makeInputState(options = {}) {
  let value = typeof options.value === "string" ? options.value : "";
  return {
    value() { return value; },
    set_value(next) { value = String(next ?? ""); },
    replace(text) { value = String(text ?? ""); },
    content() { return { text: value, tokens: [] }; },
    tokens() { return []; },
    selected_range() { return { start: value.length, end: value.length }; },
    set_selected_range() {},
    on() { return true; },
    focus() {},
    blur() {},
    release() { return true; },
    set_masked() {},
    set_loading() {},
    set_step() {},
    set_min() {},
    set_max() {},
    replace_with_token() {},
    replace_range_with_token() {},
  };
}
export function h_flex() { return makeElement(); }
export function v_flex() { return makeElement(); }
export const Popup = {
  new(id, trigger) {
    const el = makeElement();
    el.id(id);
    el.trigger(trigger);
    return el;
  },
};
export const TextView = { markdown() { return makeElement(); } };
export const Editor = { new() { return makeElement(); } };
export const EditorState = { new() { return makeInputState(); } };
export const Input = { new() { return makeElement(); } };
export const InputState = { new(options) { return makeInputState(options); } };
`;

const HERDR = `
const ctl = () => globalThis.__panelCtl || {};
export async function exec(command, args, options) {
  const handler = ctl().exec;
  if (typeof handler === "function") return handler(command, args, options);
  return { code: 0, stdout: "{}", stderr: "" };
}
export function home() { return "/home/tester"; }
export function appHome() { return "/app"; }
export async function knownAgents() { return []; }
export function theme() {
  const handler = ctl().theme;
  return typeof handler === "function" ? handler() : {};
}
export function run(name, payload) {
  const handler = ctl().run;
  if (typeof handler === "function") return handler(name, payload);
}
export function closeOverlay(id) {
  const handler = ctl().closeOverlay;
  if (typeof handler === "function") return handler(id);
}
export function focused() {
  const handler = ctl().focused;
  return typeof handler === "function" ? handler() : null;
}
export function window() {
  const handler = ctl().window;
  return typeof handler === "function" ? handler() : { visible: true, active: true };
}
export function checking() {
  const handler = ctl().checking;
  return typeof handler === "function" ? handler() : false;
}
export function settings() {
  const handler = ctl().settings;
  return typeof handler === "function" ? handler() : {};
}
export const nextCommand = null;
export function props() {
  const handler = ctl().props;
  return typeof handler === "function" ? handler() : {};
}
export function panes() {
  const handler = ctl().panes;
  return typeof handler === "function" ? handler() : [];
}
export function spaces() {
  const handler = ctl().spaces;
  return typeof handler === "function" ? handler() : [];
}
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "gpui-kit") return { url: stub(RECORDER), shortCircuit: true };
    if (specifier === "gpui-base") return { url: stub(GPUI_BASE), shortCircuit: true };
    if (specifier === "herdr") return { url: stub(HERDR), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const FlintsPanel = (await import("../../app/mods/herdr-flints/main.js")).default;
const listView = await import("../../app/mods/herdr-flints/views/list.js");
const { CACHE, cachePut, listCacheKey } = await import("../../app/mods/herdr-flints/core/cache.js");

const SAMPLE_THEME = {
  canvas: "#0d1117",
  background: "#0d1117",
  popover: "#161b22",
  surface: "#161b22",
  raised: "#21262d",
  hover: "#30363d",
  selected: "#3d444d",
  border: "#3d444d",
  foreground: "#e6edf3",
  muted: "#9198a1",
  dim: "#6e7681",
  accent: "#4493f8",
  ansi1: "#f85149",
  ansi2: "#3fb950",
  ansi3: "#d29922",
  ansi4: "#58a6ff",
  ansi5: "#bc8cff",
  idle: "#6e7681",
};

const REPO = { owner: "ada", repo: "herdr" };
const WORKSPACE = { owner: "ada", repo: "herdr", root: "/repo" };

const ctl = {
  exec: async () => ({ code: 0, stdout: "{}", stderr: "" }),
  props: () => ({}),
  checking: () => false,
  theme: () => SAMPLE_THEME,
  run: () => {},
  closeOverlay: () => {},
  focused: () => null,
  window: () => ({ visible: true, active: true }),
  settings: () => ({}),
  panes: () => [],
  spaces: () => [],
};
globalThis.__panelCtl = ctl;

function resetAll() {
  for (const map of [CACHE.list, CACHE.prs, CACHE.detail, CACHE.prDetail]) {
    if (map && typeof map.clear === "function") map.clear();
  }
  ctl.exec = async () => ({ code: 0, stdout: "{}", stderr: "" });
  ctl.props = () => ({});
  ctl.checking = () => false;
  ctl.theme = () => SAMPLE_THEME;
  ctl.run = () => {};
  ctl.closeOverlay = () => {};
  ctl.focused = () => null;
  ctl.window = () => ({ visible: true, active: true });
  ctl.settings = () => ({});
  ctl.panes = () => [];
  ctl.spaces = () => [];
}

function makeCx() {
  const cx = {
    notifications: 0,
    spawns: [],
    notify() {
      this.notifications += 1;
    },
    focus_handle() {
      return { focus() {}, release() {} };
    },
    spawn(fn) {
      const out = fn(cx);
      cx.spawns.push(Promise.resolve(out));
      return out;
    },
    sleep: async () => {},
    open_url() {},
  };
  return cx;
}

function makePanel(props = {}) {
  ctl.props = () => props;
  ctl.checking = () => true;
  const panel = new FlintsPanel();
  const cx = makeCx();
  panel.init({}, cx);
  panel.isChecking = false;
  return { panel, cx };
}

async function settle(cx) {
  while (cx.spawns.length) {
    const batch = cx.spawns.splice(0);
    await Promise.allSettled(batch);
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function issueItem(number, title, extra = {}) {
  return {
    number,
    title,
    author: { login: "ada" },
    labels: [],
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function prItem(number, title, extra = {}) {
  return {
    number,
    title,
    author: { login: "ada" },
    labels: [],
    isDraft: false,
    headRefName: "fix",
    baseRefName: "main",
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function listExec(payload) {
  return async () => ({
    code: 0,
    stdout: JSON.stringify(payload),
    stderr: "",
  });
}

function hasSearchArg(args, query) {
  const indices = args
    .map((arg, index) => (arg === "--search" ? index : -1))
    .filter((index) => index >= 0);
  assert.equal(indices.length, 1, "expected exactly one --search in " + JSON.stringify(args));
  assert.equal(args[indices[0] + 1], query);
  assert.deepEqual(args.slice(indices[0], indices[0] + 2), ["--search", query]);
}

function collectStrings(root, out = []) {
  if (typeof root === "string") {
    out.push(root);
    return out;
  }
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) {
    for (const entry of root) collectStrings(entry, out);
    return out;
  }
  if (Array.isArray(root.calls)) {
    for (const call of root.calls) {
      for (const arg of call) {
        if (typeof arg === "string") out.push(arg);
      }
    }
  }
  if (Array.isArray(root.items)) {
    for (const item of root.items) collectStrings(item, out);
  }
  return out;
}

const ACTIONS = new Proxy(
  {
    switchTab() {},
    setPrTab() {},
    refresh() {},
    open() {},
    openAuthor() {},
    openUrl() {},
    openSolveMenu() {},
    solve() {},
    rescanSolveAgents() {},
  },
  {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
  },
);

test("S-2 filtered visible list drives activeItems, movement, and open", async () => {
  resetAll();
  const runs = [];
  ctl.run = (name, payload) => runs.push({ name, payload });
  const { panel, cx } = makePanel({ cwd: "/repo" });
  panel.state = {
    ...panel.state,
    tab: "issues",
    repo: { owner: "ada", repo: "herdr", root: "/repo" },
    items: [
      issueItem(7, "Crash on start"),
      issueItem(8, "Docs update"),
      issueItem(9, "Crash again"),
    ],
    selected: 0,
    query: "crash",
    serverQuery: "",
  };

  assert.deepEqual(panel.activeItems().map((item) => item.number), [7, 9]);
  panel.move(5, cx);
  assert.equal(panel.state.selected, 1);

  panel.open(1, cx);
  await settle(cx);
  const split = runs.find((entry) => entry.name === "pane.split");
  assert.ok(split, "pane.split should be invoked for the filtered selection");
  assert.equal(split.payload.props.number, 9);

  panel.state = {
    ...panel.state,
    tab: "prs",
    prItems: [prItem(12, "Fix crash"), prItem(13, "Docs update")],
    selected: 0,
    query: "CRASH",
  };
  assert.deepEqual(panel.activeItems().map((item) => item.number), [12]);
});

test("S-2 rendered list shows query-specific empty states for issues and pull requests", () => {
  resetAll();
  const query = "zzz";
  const issueTree = listView.renderList({
    theme: SAMPLE_THEME,
    state: {
      tab: "issues",
      repo: REPO,
      items: [issueItem(7, "Fix")],
      prItems: [],
      selected: 0,
      loading: false,
      error: null,
      prLoading: false,
      prError: null,
      query,
      serverQuery: query,
      solveAgents: [],
      solveAgentsLoaded: true,
    },
    actions: ACTIONS,
  });
  const issueStrings = collectStrings(issueTree);
  assert.ok(
    issueStrings.includes(`No issues match \u201c${query}\u201d.`),
    "expected issues empty-match message",
  );

  const prTree = listView.renderList({
    theme: SAMPLE_THEME,
    state: {
      tab: "prs",
      repo: REPO,
      items: [],
      prItems: [prItem(12, "PR")],
      selected: 0,
      loading: false,
      error: null,
      prLoading: false,
      prError: null,
      query,
      serverQuery: query,
      solveAgents: [],
      solveAgentsLoaded: true,
    },
    actions: ACTIONS,
  });
  const prStrings = collectStrings(prTree);
  assert.ok(
    prStrings.includes(`No pull requests match \u201c${query}\u201d.`),
    "expected pull requests empty-match message",
  );
});

test("S-3 submitSearch reloads the active list with force and the query", () => {
  resetAll();
  const { panel, cx } = makePanel({ cwd: "/repo" });
  panel.state = { ...panel.state, tab: "issues" };
  const calls = [];
  panel.loadList = (kind, cxArg, opts) => {
    calls.push({ kind, cxArg, opts });
  };
  assert.equal(typeof panel.submitSearch, "function");
  panel.submitSearch("crash", cx);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, "issues");
  assert.equal(calls[0].cxArg, cx);
  assert.equal(calls[0].opts?.force, true);
  assert.equal(calls[0].opts?.search, "crash");
});

test("S-3 poll and tab switch keep the submitted search query", async () => {
  resetAll();
  const calls = [];
  ctl.exec = async (command, args) => {
    calls.push(args);
    if (args[0] === "pr") {
      return { code: 0, stdout: JSON.stringify({ workspace: WORKSPACE, items: [] }), stderr: "" };
    }
    return {
      code: 0,
      stdout: JSON.stringify({ workspace: WORKSPACE, items: [issueItem(7, "Crash")] }),
      stderr: "",
    };
  };
  const { panel, cx } = makePanel({ cwd: "/repo" });
  assert.equal(typeof panel.submitSearch, "function");

  panel.submitSearch("crash", cx);
  await settle(cx);
  assert.equal(calls.length, 1);
  hasSearchArg(calls[0], "crash");

  panel.lastGoodAt = 0;
  panel.nextPollAt = 0;
  panel.pollFailures = 0;
  panel.opening = false;
  panel.state = { ...panel.state, solveMenuOpen: false, solveBusy: false };
  panel.pollTick(cx);
  await settle(cx);
  assert.equal(calls.length, 2);
  hasSearchArg(calls[1], "crash");

  panel.switchTab("prs", cx);
  await settle(cx);
  assert.equal(calls.length, 3);
  assert.equal(calls[2][0], "pr");
  hasSearchArg(calls[2], "crash");
});

test("S-4 Clear restores the cached unfiltered list and resets serverQuery", async () => {
  resetAll();
  const cachedItem = issueItem(1, "Unfiltered issue");
  cachePut(CACHE.list, listCacheKey("issues", "/repo", REPO, ""), {
    repo: REPO,
    items: [cachedItem],
    at: Date.now(),
  });
  ctl.exec = listExec({ workspace: WORKSPACE, items: [cachedItem] });
  const { panel, cx } = makePanel({ cwd: "/repo" });
  panel.state = {
    ...panel.state,
    tab: "issues",
    repo: REPO,
    items: [issueItem(9, "Filtered issue")],
    query: "filtered",
    serverQuery: "filtered",
  };
  assert.equal(typeof panel.clearSearch, "function");
  panel.clearSearch(cx);
  await settle(cx);
  assert.equal(panel.state.serverQuery, "");
  assert.equal(panel.state.query, "");
  assert.deepEqual(panel.state.items.map((item) => item.number), [1]);
});

test("S-4 Escape with a query clears it without closing the overlay", async () => {
  resetAll();
  const closed = [];
  ctl.closeOverlay = (id) => closed.push(id);
  const cachedItem = issueItem(1, "Unfiltered issue");
  cachePut(CACHE.list, listCacheKey("issues", "/repo", REPO, ""), {
    repo: REPO,
    items: [cachedItem],
    at: Date.now(),
  });
  ctl.exec = listExec({ workspace: WORKSPACE, items: [cachedItem] });
  const { panel, cx } = makePanel({ cwd: "/repo", overlay: "ov-1" });
  panel.state = {
    ...panel.state,
    tab: "issues",
    repo: REPO,
    items: [issueItem(9, "Filtered issue")],
    selected: 0,
    query: "filtered",
    serverQuery: "filtered",
  };

  panel.onKey({ key: "escape" }, cx);
  await settle(cx);
  assert.deepEqual(closed, []);
  assert.equal(panel.state.query, "");
  assert.equal(panel.state.serverQuery, "");
  assert.deepEqual(panel.state.items.map((item) => item.number), [1]);
});

test("S-4 Escape blurs an empty focused search before a second Escape closes the overlay", () => {
  resetAll();
  const closed = [];
  ctl.closeOverlay = (id) => closed.push(id);
  const { panel, cx } = makePanel({ cwd: "/repo", overlay: "ov-2" });
  panel.state = {
    ...panel.state,
    query: "",
    serverQuery: "",
    searchFocused: true,
  };

  panel.onKey({ key: "escape" }, cx);
  assert.deepEqual(closed, []);
  assert.equal(panel.state.searchFocused, false);

  panel.onKey({ key: "escape" }, cx);
  assert.deepEqual(closed, ["ov-2"]);
});

test("S-4 onKey ignores j/k/enter while searchFocused is true", () => {
  resetAll();
  const { panel, cx } = makePanel({ cwd: "/repo" });
  panel.state = {
    ...panel.state,
    tab: "issues",
    repo: REPO,
    items: [issueItem(7, "One"), issueItem(8, "Two")],
    selected: 0,
    searchFocused: true,
  };
  let opened = 0;
  panel.open = () => {
    opened += 1;
  };

  panel.onKey({ key: "j" }, cx);
  assert.equal(panel.state.selected, 0);
  panel.onKey({ key: "k" }, cx);
  assert.equal(panel.state.selected, 0);
  panel.onKey({ key: "enter" }, cx);
  assert.equal(opened, 0);
});

test("S-6 list fetch is shared in-flight across panel copies", async () => {
  resetAll();
  const gate = deferred();
  let execCalls = 0;
  ctl.exec = async () => {
    execCalls += 1;
    return gate.promise;
  };
  const first = makePanel({ cwd: "/repo" });
  const second = makePanel({ cwd: "/repo" });

  first.panel.loadList("issues", first.cx, { force: true });
  second.panel.loadList("issues", second.cx, { force: true });
  assert.equal(execCalls, 1);

  gate.resolve({
    code: 0,
    stdout: JSON.stringify({ workspace: WORKSPACE, items: [issueItem(7, "Fix")] }),
    stderr: "",
  });
  await settle(first.cx);
  await settle(second.cx);
  assert.equal(execCalls, 1);
  assert.equal(first.panel.state.items.length, 1);
  assert.equal(second.panel.state.items.length, 1);
});

test("S-6 detail fetch is shared in-flight across panel copies", async () => {
  resetAll();
  const gate = deferred();
  let execCalls = 0;
  ctl.exec = async () => {
    execCalls += 1;
    return gate.promise;
  };
  const props = { cwd: "/repo", view: "detail", kind: "issue", number: 7 };
  const first = makePanel(props);
  const second = makePanel(props);

  first.panel.loadDetail(first.cx, { force: true });
  second.panel.loadDetail(second.cx, { force: true });
  assert.equal(execCalls, 1);

  gate.resolve({
    code: 0,
    stdout: JSON.stringify({
      workspace: WORKSPACE,
      issue: {
        number: 7,
        title: "Fix",
        body: "Body",
        state: "OPEN",
        author: { login: "ada" },
        labels: [],
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-02T00:00:00Z",
      },
      conversation: { comments: [], timeline: [] },
      references: [],
      links: { linkedPullRequests: [] },
    }),
    stderr: "",
  });
  await settle(first.cx);
  await settle(second.cx);
  assert.equal(execCalls, 1);
  assert.equal(first.panel.state.issue.number, 7);
  assert.equal(second.panel.state.issue.number, 7);
});

test("S-7 identical list payload skips setState/notify while refreshing cache and lastGoodAt", async () => {
  resetAll();
  const payload = { workspace: WORKSPACE, items: [issueItem(7, "Fix")] };
  let execCalls = 0;
  ctl.exec = async () => {
    execCalls += 1;
    return { code: 0, stdout: JSON.stringify(payload), stderr: "" };
  };
  const { panel, cx } = makePanel({ cwd: "/repo" });

  panel.loadList("issues", cx, { force: true });
  await settle(cx);
  assert.equal(panel.state.items.length, 1);

  CACHE.list.clear();
  panel.lastGoodAt = 1;
  const stateBefore = panel.state;
  let setStateCalls = 0;
  const originalSetState = panel.setState.bind(panel);
  panel.setState = (...args) => {
    setStateCalls += 1;
    return originalSetState(...args);
  };
  cx.notifications = 0;

  panel.loadList("issues", cx, { force: true });
  await settle(cx);
  assert.equal(execCalls, 2);
  assert.equal(setStateCalls, 0);
  assert.equal(cx.notifications, 0);
  assert.equal(panel.state, stateBefore);

  const key = listCacheKey("issues", "/repo", panel.state.repo, "");
  const entry = CACHE.list.get(key);
  assert.ok(entry, "identical payload should still refresh the list cache");
  assert.ok(entry.at > 1);
  assert.ok(panel.lastGoodAt > 1);
});

test("S-7 cached list is shown before an in-flight load early return", async () => {
  resetAll();
  const gate = deferred();
  let execCalls = 0;
  ctl.exec = async () => {
    execCalls += 1;
    return gate.promise;
  };
  const { panel, cx } = makePanel({ cwd: "/repo" });
  panel.state = { ...panel.state, tab: "issues", repo: REPO };

  panel.loadList("issues", cx, { force: true });
  assert.equal(execCalls, 1);

  const cachedItem = issueItem(42, "Cached issue");
  cachePut(CACHE.list, listCacheKey("issues", "/repo", REPO, ""), {
    repo: REPO,
    items: [cachedItem],
    at: Date.now(),
  });

  panel.loadList("issues", cx, { force: true });
  assert.equal(execCalls, 1);
  assert.deepEqual(panel.state.items.map((item) => item.number), [42]);

  gate.resolve({ code: 0, stdout: JSON.stringify({ workspace: WORKSPACE, items: [] }), stderr: "" });
  await settle(cx);
});

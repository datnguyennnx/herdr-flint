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
export class View {}
export function div() { return makeElement(); }
export function svg() { return makeElement(); }
export function image() { return makeElement(); }
export const Popup = {
  new(id, trigger) {
    const el = makeElement();
    el.id(id);
    el.trigger(trigger);
    return el;
  },
};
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
export const EditorState = { new() { return makeElement(); } };
export const InputState = {
  new(options = {}) {
    let current = typeof options.value === "string" ? options.value : "";
    const handlers = new Map();
    return {
      value() { return current; },
      set_value(next) { current = typeof next === "string" ? next : String(next ?? ""); },
      replace(next) { current = typeof next === "string" ? next : String(next ?? ""); },
      content() { return { text: current, tokens: [], source: null }; },
      tokens() { return []; },
      selected_range() { return { start: current.length, end: current.length }; },
      set_selected_range() {},
      replace_with_token() {},
      replace_range_with_token() {},
      on(event, handler) {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(handler);
        return true;
      },
      focus() {},
      blur() {},
      release() { return true; },
      set_step() {},
      set_min() {},
      set_max() {},
      set_masked() {},
      set_loading() {},
    };
  },
};
export const Input = {
  new(state) {
    const el = makeElement();
    el.calls.push(["input_state", state]);
    return el;
  },
};
`;
const HERDR = `
export const exec = async () => ({ code: 0, stdout: "", stderr: "" });
export const home = () => "/home/tester";
export const appHome = () => "/app";
export const knownAgents = async () => [];
export const theme = () => ({});
export const run = () => {};
export const closeOverlay = () => {};
export const focused = () => null;
export const window = () => null;
export const checking = () => false;
export const settings = () => ({});
export const nextCommand = null;
export const props = () => ({});
export const panes = () => [];
export const spaces = () => [];
`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "gpui-kit") return { url: stub(RECORDER), shortCircuit: true };
    if (specifier === "gpui-base") return { url: stub(GPUI_BASE), shortCircuit: true };
    if (specifier === "herdr") return { url: stub(HERDR), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const theme = await import("../../app/mods/herdr-flints/lib/theme.js");
const ui = await import("../../app/mods/herdr-flints/lib/ui.js");
const markdownLib = await import("../../app/mods/herdr-flints/lib/markdown.js");
const listView = await import("../../app/mods/herdr-flints/views/list.js");
const detailView = await import("../../app/mods/herdr-flints/views/detail.js");
const prDetailView = await import("../../app/mods/herdr-flints/views/pr_detail.js");
const prFilesView = await import("../../app/mods/herdr-flints/views/pr_files.js");
const prCommitsView = await import("../../app/mods/herdr-flints/views/pr_commits.js");
const relatedView = await import("../../app/mods/herdr-flints/views/related.js");
const solverReportView = await import("../../app/mods/herdr-flints/views/solver_report.js");
const solveUi = await import("../../app/mods/herdr-flints/features/solve/ui.js");
const mainPanel = await import("../../app/mods/herdr-flints/main.js");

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

const GRAPHITE_THEME = {
  canvas: "#131619",
  background: "#131619",
  popover: "#17191c",
  surface: "#17191c",
  raised: "#202225",
  hover: "#ffffff0d",
  selected: "#ffffff17",
  border: "#25282c",
  foreground: "#e8e9eb",
  muted: "#a9adb3",
  dim: "#8b8f95",
  accent: "#3b82f6",
  ansi1: "#f85149",
  ansi2: "#3fb950",
  ansi3: "#d29922",
  ansi4: "#58a6ff",
  ansi5: "#bc8cff",
  idle: "#8b8f95",
};

const LIGHT_THEME = {
  canvas: "#f6f8fa",
  background: "#f6f8fa",
  popover: "#ffffff",
  surface: "#ffffff",
  raised: "#f3f4f6",
  hover: "#0000000d",
  selected: "#00000017",
  border: "#d0d7de",
  foreground: "#1f2328",
  muted: "#57606a",
  dim: "#6e7781",
  accent: "#0969da",
  ansi1: "#cf222e",
  ansi2: "#1a7f37",
  ansi3: "#9a6700",
  ansi4: "#0969da",
  ansi5: "#8250df",
  idle: "#6e7781",
};

const ACTIONS = {
  switchTab() {},
  setPrTab() {},
  refresh() {},
  open() {},
  openAuthor() {},
  openUrl() {},
  openSolveMenu() {},
  solve() {},
  rescanSolveAgents() {},
};

function hasCall(el, name, value) {
  return el.calls.some((call) =>
    call[0] === name && (arguments.length < 3 || call[1] === value),
  );
}

test("design tokens expose a locked radius, spacing, and type scale", () => {
  assert.deepEqual(theme.RADIUS, { xs: 4, sm: 6, md: 8, lg: 11, pill: 999 });
  assert.deepEqual(ui.RADIUS, theme.RADIUS);
  assert.deepEqual(ui.SPACE, theme.SPACE);
  assert.deepEqual(ui.TYPE, theme.TYPE);
  assert.deepEqual(ui.CONTROL, theme.CONTROL);
  const allowedSpace = new Set([2, 4, 6, 8, 12, 16, 24]);
  for (const value of Object.values(theme.SPACE)) assert.ok(allowedSpace.has(value), String(value));
  for (const value of [2, 4, 6, 8, 12, 16, 24]) assert.ok(Object.values(theme.SPACE).includes(value));
  assert.equal(theme.TYPE.title, 20);
  assert.equal(theme.TYPE.rowTitle, 13);
  assert.ok(theme.TYPE.body >= 12 && theme.TYPE.body <= 12.5);
  assert.ok(theme.TYPE.meta >= 11 && theme.TYPE.meta <= 12);
  assert.equal(theme.TYPE.titleLineHeight, 1.25);
  assert.equal(theme.CONTROL.sm, 24);
  assert.equal(theme.CONTROL.md, 28);
  assert.equal(theme.CONTROL.header, 38);
});

test("theme tokens keep legacy keys and fix borders and surface contrast", () => {
  const c = theme.tokens(SAMPLE_THEME);
  const legacy = [
    "__themeTokens", "light", "bg", "canvas", "surface", "subtle", "inset", "raised",
    "hover", "selected", "border", "borderMuted", "fg", "muted", "dim", "accent",
    "accentBg", "onAccent", "success", "danger", "warning", "info", "merged", "neutral",
    "badgeBg", "tabUnderline", "additionBg", "deletionBg", "additionNumBg", "deletionNumBg",
    "hunkBg", "hunkText", "wordAddBg", "wordDelBg",
  ];
  for (const key of legacy) assert.ok(key in c, key);
  assert.equal(c.opaque, c.surface);
  assert.equal(c.tabUnderline, c.accent);
  assert.equal(c.light, false);
  assert.match(c.borderMuted, /^#[0-9a-f]{6}[0-9a-f]{2}$/);
  assert.equal(c.borderMuted.slice(0, 7), c.border);
  assert.notEqual(c.borderMuted, c.hover);
  assert.ok(theme.contrast(c.fg, c.bg) >= 4.5);
  assert.ok(theme.contrast(c.fg, c.surface) >= 4.5);
  assert.ok(theme.contrast(c.muted, c.bg) >= 3.5);
  assert.ok(theme.contrast(c.muted, c.surface) >= 3.5);
  assert.ok(theme.contrast(c.dim, c.surface) >= 3);
  assert.equal(theme.labelColors("ff0000", c).bg, "#ff0000");
  assert.equal(theme.diffColors(SAMPLE_THEME).additionBg, c.additionBg);
  assert.equal(theme.diffColors(SAMPLE_THEME).hunkText, c.info);
  assert.equal(theme.tokens(SAMPLE_THEME).success, c.success);
});

test("theme tokens preserve alpha parsing and composite translucent overlays", () => {
  assert.equal(theme.normalizeHex("#ffffff0d"), "#ffffff0d");
  assert.equal(theme.normalizeHex("#fff"), "#ffffff");
  assert.equal(theme.normalizeHex("#ffffff0d", "#000000"), "#ffffff0d");
  const parsed = theme.parseHex("#ffffff0d");
  assert.equal(parsed.r, 255);
  assert.ok(Math.abs(parsed.a - 13 / 255) < 1e-9);
  assert.equal(theme.compositeHex("#ffffff0d", "#000000"), "#0d0d0d");
  assert.equal(theme.withAlpha("#ffffff0d", 0.5), "#ffffff80");

  const g = theme.tokens(GRAPHITE_THEME);
  assert.equal(g.light, false);
  assert.equal(g.selected.length, 7);
  assert.notEqual(g.hover, "#ffffff");
  assert.notEqual(g.selected, "#ffffff");
  assert.ok(theme.luminance(g.selected) < 0.2);
  assert.ok(theme.contrast(g.selected, g.fg) >= 4.5);
  assert.ok(theme.contrast(g.hover, g.fg) >= 4.5);

  const l = theme.tokens(LIGHT_THEME);
  assert.equal(l.light, true);
  assert.equal(l.selected.length, 7);
  assert.ok(theme.luminance(l.selected) > 0.5);
  assert.ok(theme.contrast(l.selected, l.fg) >= 4.5);
  assert.ok(theme.contrast(l.hover, l.fg) >= 4.5);
});

test("markdown prose fills its column and code blocks scroll horizontally", () => {
  const prose = markdownLib.proseElement(SAMPLE_THEME, "md-1", "Body");
  assert.ok(hasCall(prose, "w_full"));
  assert.ok(hasCall(prose, "min_w", 0));
  const state = { value: () => "const value = " + "x".repeat(200) + ";" };
  const code = markdownLib.codeElement(SAMPLE_THEME, "code-1", "js", state, 1);
  assert.ok(hasCall(code, "w_full"));
  assert.ok(hasCall(code, "min_w", 0));
  assert.ok(code.items.some((item) => hasCall(item, "overflow_x_scrollbar")));
});

test("shared ui helpers use design tokens and accessible states", () => {
  const c = theme.tokens(SAMPLE_THEME);
  const card = ui.card(c);
  assert.ok(hasCall(card, "rounded", 8));
  assert.ok(hasCall(card, "border_1"));
  assert.ok(hasCall(card, "bg", c.surface));
  assert.ok(hasCall(card, "overflow_hidden"));

  const badge = ui.pill({ text: "Open", bg: c.success, fg: "#000000" });
  assert.ok(hasCall(badge, "rounded", 999));
  assert.ok(hasCall(badge, "h", 22));

  const copy = ui.copyButton(c, { id: "copy-x", label: "Copy diff", value: "patch" });
  assert.ok(hasCall(copy, "id", "copy-x"));
  assert.ok(hasCall(copy, "h", 24));
  assert.ok(hasCall(copy, "rounded", 6));
  assert.ok(hasCall(copy, "role", "button"));
  assert.ok(hasCall(copy, "accessibility_label", "Copy diff"));
  assert.equal(ui.copyButton(c, { value: "" }), null);

  const group = ui.segmented(c);
  assert.ok(hasCall(group, "p", 2));
  assert.ok(hasCall(group, "gap", 2));
  assert.ok(hasCall(group, "rounded", 8));
  assert.ok(hasCall(group, "role", "tab_list"));
  const active = ui.segment(c, true);
  assert.ok(hasCall(active, "h", 24));
  assert.ok(hasCall(active, "rounded", 6));
  assert.ok(hasCall(active, "role", "tab"));
  assert.ok(hasCall(active, "aria_selected", true));
  assert.ok(hasCall(active, "border_color", theme.withAlpha(c.border, 0)));
  assert.ok(hasCall(ui.segment(c, false), "aria_selected", false));

  const error = ui.stateMessage(c, "Boom", { tone: "error" });
  assert.ok(hasCall(error, "rounded", 8));
  assert.ok(hasCall(error, "border_1"));
  assert.ok(hasCall(error, "bg", c.dangerBg));
  assert.ok(hasCall(error, "text_color", c.fg));

  const control = ui.button(c, { text: "Retry", disabled: true });
  assert.ok(hasCall(control, "h", 28));
  assert.ok(hasCall(control, "rounded", 6));
  assert.ok(hasCall(control, "role", "button"));
  assert.ok(hasCall(control, "disabled", true));
  assert.ok(hasCall(control, "opacity", 0.5));
  assert.ok(hasCall(control, "hover"));
  assert.ok(hasCall(control, "active"));
  assert.ok(hasCall(control, "focus"));
  assert.ok(hasCall(control, "accessibility_label", "Retry"));

  const avatar = ui.avatarBadge(c, "ada", 24);
  assert.ok(hasCall(avatar, "rounded", 999));
  assert.ok(hasCall(avatar, "w", 24));
  assert.ok(hasCall(avatar, "h", 24));

  assert.ok(hasCall(ui.hDivider(c), "bg", c.borderMuted));
});

test("views and solve controls render with shared tokens and helpers", () => {
  const state = {
    tab: "issues",
    repo: { owner: "ada", repo: "herdr" },
    items: [{ number: 7, title: "Fix", author: "ada", labels: [], updatedAt: null }],
    selected: 0,
    solveAgents: [],
    solveAgentsLoaded: true,
  };
  const list = listView.renderList({ theme: SAMPLE_THEME, state, actions: ACTIONS });
  assert.ok(Array.isArray(list) && list.length > 1);
  assert.ok(hasCall(list[0], "gap", 8));

  const detail = detailView.renderDetail({
    theme: SAMPLE_THEME,
    state: {
      issue: { number: 7, title: "Fix", author: { login: "ada" }, state: "OPEN", labels: [] },
      blocks: [{ type: "prose", text: "Body" }],
      codeStates: [],
      comments: [],
      references: [],
      report: null,
    },
    actions: ACTIONS,
  });
  assert.ok(hasCall(detail[0], "id", "flints-detail"));
  assert.ok(hasCall(detail[0], "bg", theme.tokens(SAMPLE_THEME).bg));

  const pr = {
    number: 12,
    title: "PR",
    author: { login: "ada" },
    state: "OPEN",
    labels: [],
    comments: [],
    reviews: [],
    commits: [],
    createdAt: null,
    updatedAt: null,
  };
  const prState = {
    pr,
    prTab: "conversation",
    prepared: { bodyBlocks: [{ type: "prose", text: "Body" }], timeline: [] },
    references: [],
    files: [],
    report: null,
  };
  const prDetail = prDetailView.renderPrDetail({ theme: SAMPLE_THEME, state: prState, actions: ACTIONS });
  assert.ok(hasCall(prDetail[0], "id", "flints-pr-detail"));

  const commits = prCommitsView.renderCommitsTab({
    theme: SAMPLE_THEME,
    state: { pr: { commits: [{ oid: "abcdef1234", messageHeadline: "Commit", committedDate: null }] } },
    actions: ACTIONS,
  });
  assert.ok(hasCall(commits, "id", "pr-tab-commits"));

  const files = prFilesView.renderFilesTab({
    theme: SAMPLE_THEME,
    state: { files: [{ filename: "a.ts", status: "modified", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" }], pr: { changedFiles: 1 } },
    actions: ACTIONS,
  });
  assert.ok(hasCall(files, "id", "pr-tab-files"));

  const related = relatedView.relatedSection(
    SAMPLE_THEME,
    [{ kind: "issue", number: 3, title: "Rel", state: "OPEN", url: "https://github.com/ada/herdr/issues/3" }],
    ACTIONS,
  );
  assert.ok(hasCall(related, "id", "flints-related"));

  const report = solverReportView.solverReportCard(
    SAMPLE_THEME,
    { body: "Fixed", verified: true, author: "ada", createdAt: null },
    ACTIONS,
  );
  assert.ok(hasCall(report, "id", "flints-solver-report"));

  const solveButton = solveUi.solveButton(SAMPLE_THEME, {}, ACTIONS, {});
  assert.ok(hasCall(solveButton, "h", 28));
  assert.ok(hasCall(solveButton, "rounded", 6));
  assert.ok(hasCall(solveButton, "role", "button"));
  const menu = solveUi.agentMenu(SAMPLE_THEME, { solveAgents: [{ key: "claude", name: "Claude" }] }, () => {});
  assert.ok(hasCall(menu, "role", "menu"));
  assert.ok(hasCall(menu, "rounded", 8));
  assert.ok(hasCall(menu, "max_h", 240));
  assert.ok(hasCall(menu, "self_start"));
  assert.ok(hasCall(menu, "max_w", 260));
  assert.ok(!hasCall(menu, "w_full"));
  const status = solveUi.solveStatus(SAMPLE_THEME, { solveResult: { ok: false, status: "missing-binary", message: "missing" } }, { actions: ACTIONS });
  assert.ok(hasCall(status, "rounded", 8));
});

test("anchoredMenu renders through gpui-base Popup below content", () => {
  const trigger = { kind: "trigger" };
  const menu = solveUi.agentMenu(SAMPLE_THEME, { solveAgents: [{ key: "claude", name: "Claude" }] }, () => {});
  const popup = solveUi.anchoredMenu(trigger, menu, { id: "flints-solve-popup" });
  assert.ok(popup);
  assert.ok(hasCall(popup, "trigger", trigger));
  assert.ok(hasCall(popup, "id", "flints-solve-popup"));
  assert.ok(hasCall(popup, "flex_none"));
  assert.ok(hasCall(popup, "anchor", "top_right"));
  assert.ok(!hasCall(popup, "anchor", "bottom_right"));
  assert.ok(hasCall(popup, "content", menu));
  assert.ok(!hasCall(popup, "children"));
  assert.ok(!hasCall(popup, "child"));

  const explicit = solveUi.anchoredMenu(trigger, menu, { anchor: "top_right" });
  assert.ok(hasCall(explicit, "anchor", "top_right"));

  const closed = solveUi.anchoredMenu(trigger, null);
  assert.ok(hasCall(closed, "trigger", trigger));
  assert.ok(hasCall(closed, "id", "flints-solve-popup"));
  assert.ok(hasCall(closed, "anchor", "top_right"));
  assert.ok(!hasCall(closed, "content"));
  assert.ok(!hasCall(closed, "children"));
  assert.equal(solveUi.anchoredMenu(null, menu), null);
});

function collectElements(root, out = []) {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) {
    for (const item of root) collectElements(item, out);
    return out;
  }
  if (Array.isArray(root.calls)) {
    out.push(root);
    if (Array.isArray(root.items)) collectElements(root.items, out);
  }
  return out;
}

function collectText(root, out = []) {
  if (typeof root === "string") {
    out.push(root);
    return out;
  }
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) {
    for (const item of root) collectText(item, out);
    return out;
  }
  if (Array.isArray(root.items)) {
    for (const item of root.items) collectText(item, out);
  }
  return out;
}

function makeSearchInput(value = "") {
  let current = value;
  const handlers = new Map();
  return {
    value() { return current; },
    set_value(next) { current = String(next ?? ""); },
    replace(next) { current = String(next ?? ""); },
    content() { return { text: current, tokens: [], source: null }; },
    tokens() { return []; },
    selected_range() { return { start: current.length, end: current.length }; },
    set_selected_range() {},
    replace_with_token() {},
    replace_range_with_token() {},
    on(event, handler) {
      const list = handlers.get(event) || [];
      list.push(handler);
      handlers.set(event, list);
      return true;
    },
    focus() {},
    blur() {},
    release() { return true; },
    set_step() {},
    set_min() {},
    set_max() {},
    set_masked() {},
    set_loading() {},
  };
}

const SAMPLE_ISSUES = [
  { number: 7, title: "Fix login bug", author: "ada", labels: [], updatedAt: null },
  { number: 8, title: "Update docs", author: "bob", labels: [], updatedAt: null },
];

const SAMPLE_PRS = [
  {
    number: 12,
    title: "Add widget",
    author: "ada",
    labels: [],
    updatedAt: null,
    headRefName: "feat",
    baseRefName: "main",
  },
  {
    number: 13,
    title: "Fix docs",
    author: "bob",
    labels: [],
    updatedAt: null,
    headRefName: "fix",
    baseRefName: "main",
  },
];

function listFrame({
  tab = "issues",
  items = SAMPLE_ISSUES,
  prItems = SAMPLE_PRS,
  query,
  mode,
  searchFocused = false,
  searchInput,
  state: patch,
} = {}) {
  const input = searchInput || makeSearchInput(query ?? "");
  const effectiveQuery = query ?? input.value();
  const state = {
    tab,
    repo: { owner: "ada", repo: "herdr" },
    items,
    prItems,
    selected: 0,
    searchQuery: effectiveQuery,
    searchFocused,
    solveAgents: [],
    solveAgentsLoaded: true,
    ...patch,
  };
  return {
    theme: SAMPLE_THEME,
    state,
    actions: { ...ACTIONS },
    mode,
    searchInput: input,
    searchFocused,
  };
}

function renderShape(root) {
  if (typeof root === "string") return root;
  if (!root || typeof root !== "object") return null;
  if (Array.isArray(root)) return root.map(renderShape).filter((item) => item != null);
  if (!Array.isArray(root.calls)) return null;
  const calls = root.calls.map((call) => [
    call[0],
    ...call.slice(1).filter(
      (arg) => typeof arg === "string" || typeof arg === "number" || typeof arg === "boolean",
    ),
  ]);
  const items = Array.isArray(root.items)
    ? root.items.map(renderShape).filter((item) => item != null)
    : [];
  return { calls, items };
}

test("solver menus in detail, list, and PR detail anchor downward", () => {
  const state = {
    tab: "issues",
    repo: { owner: "ada", repo: "herdr" },
    items: [{ number: 7, title: "Fix", author: "ada", labels: [], updatedAt: null }],
    selected: 0,
    solveAgents: [],
    solveAgentsLoaded: true,
  };
  const list = listView.renderList({ theme: SAMPLE_THEME, state, actions: ACTIONS });
  const detail = detailView.renderDetail({
    theme: SAMPLE_THEME,
    state: {
      issue: { number: 7, title: "Fix", author: { login: "ada" }, state: "OPEN", labels: [] },
      blocks: [{ type: "prose", text: "Body" }],
      codeStates: [],
      comments: [],
      references: [],
      report: null,
    },
    actions: ACTIONS,
  });
  const prDetail = prDetailView.renderPrDetail({
    theme: SAMPLE_THEME,
    state: {
      pr: {
        number: 12,
        title: "PR",
        author: { login: "ada" },
        state: "OPEN",
        labels: [],
        comments: [],
        reviews: [],
        commits: [],
        createdAt: null,
        updatedAt: null,
      },
      prTab: "conversation",
      prepared: { bodyBlocks: [{ type: "prose", text: "Body" }], timeline: [] },
      references: [],
      files: [],
      report: null,
    },
    actions: ACTIONS,
  });
  for (const tree of [list, detail, prDetail]) {
    const anchored = collectElements(tree).filter((el) => hasCall(el, "anchor"));
    assert.ok(anchored.length > 0);
    for (const el of anchored) {
      assert.ok(hasCall(el, "anchor", "top_right"));
      assert.ok(!hasCall(el, "anchor", "bottom_right"));
    }
  }
});

test("solve button changes only its background on hover and focus", () => {
  const button = solveUi.solveButton(SAMPLE_THEME, {}, ACTIONS, {});
  assert.ok(hasCall(button, "border_color", theme.tokens(SAMPLE_THEME).border));
  for (const stateName of ["hover", "focus"]) {
    const call = button.calls.find((entry) => entry[0] === stateName);
    assert.ok(typeof call?.[1] === "function", stateName);
    const seen = [];
    const style = {
      bg(value) {
        seen.push(["bg", value]);
        return style;
      },
      border_color(value) {
        seen.push(["border_color", value]);
        return style;
      },
    };
    call[1](style);
    assert.ok(seen.some(([name]) => name === "bg"), stateName + " sets bg");
    assert.ok(!seen.some(([name]) => name === "border_color"), stateName + " leaves border stable");
  }
});

test("main shell rounds and clips itself without a focus border", () => {
  const handle = { id: "flints-focus" };
  const shell = mainPanel.default.prototype.shell.call({ handle, onKey() {} }, "flints");
  assert.ok(hasCall(shell, "id", "flints"));
  assert.ok(hasCall(shell, "track_focus", handle));
  assert.ok(hasCall(shell, "rounded", 8));
  assert.ok(hasCall(shell, "overflow_hidden"));
  assert.ok(hasCall(shell, "bg"));
  assert.ok(!hasCall(shell, "border_1"));
  assert.ok(!hasCall(shell, "border_color"));
  assert.ok(!hasCall(shell, "focus"));
});

test("list header exposes the shared search region across tabs and display modes", () => {
  const modes = [
    { label: "dropdown", mode: "dropdown" },
    { label: "dialog", mode: "dialog" },
    { label: "default", mode: undefined },
    { label: "palette", mode: "palette" },
  ];
  for (const tab of ["issues", "prs"]) {
    for (const { label, mode } of modes) {
      const searchInput = makeSearchInput("Fix");
      const tree = listView.renderList(
        listFrame({ tab, query: "Fix", mode, searchInput }),
      );
      const elements = collectElements(tree);
      const searchRegion = elements.find((el) => hasCall(el, "role", "search"));
      assert.ok(searchRegion, `${tab}/${label} renders a role=search region`);
      const input = elements.find((el) => hasCall(el, "input_state", searchInput));
      assert.ok(input, `${tab}/${label} uses Input.new(searchInput)`);
      assert.ok(
        hasCall(input, "accessibility_label", "Search issues and pull requests"),
        `${tab}/${label} labels the search input`,
      );
      assert.ok(
        collectElements(searchRegion).includes(input),
        `${tab}/${label} nests the search input inside the search region`,
      );
      const clear = elements.find((el) => hasCall(el, "id", "flints-search-clear"));
      assert.ok(clear, `${tab}/${label} renders a clear button for a non-empty query`);
      assert.ok(
        hasCall(clear, "accessibility_label", "Clear search"),
        `${tab}/${label} labels the clear button`,
      );
      assert.ok(hasCall(clear, "on_click"), `${tab}/${label} wires the clear button`);
    }
  }
});

test("list search clear button is visible only when the query is non-empty", () => {
  for (const tab of ["issues", "prs"]) {
    const empty = listView.renderList(listFrame({ tab, query: "", mode: "dropdown" }));
    assert.ok(
      !collectElements(empty).some((el) => hasCall(el, "id", "flints-search-clear")),
      `${tab} hides clear when query is empty`,
    );
    const active = listView.renderList(listFrame({ tab, query: "Fix", mode: "dropdown" }));
    assert.ok(
      collectElements(active).some((el) => hasCall(el, "id", "flints-search-clear")),
      `${tab} shows clear when query is present`,
    );
  }
});

test("list search filters rendered issues and pull requests by query", () => {
  const issueTree = listView.renderList(
    listFrame({ tab: "issues", query: "login", mode: "dropdown" }),
  );
  const issueLabels = collectElements(issueTree).flatMap((el) =>
    el.calls
      .filter((call) => call[0] === "accessibility_label")
      .map((call) => call[1]),
  );
  assert.ok(issueLabels.includes("Issue #7: Fix login bug"));
  assert.ok(!issueLabels.includes("Issue #8: Update docs"));

  const prTree = listView.renderList(
    listFrame({ tab: "prs", query: "widget", mode: "dropdown" }),
  );
  const prLabels = collectElements(prTree).flatMap((el) =>
    el.calls
      .filter((call) => call[0] === "accessibility_label")
      .map((call) => call[1]),
  );
  assert.ok(prLabels.includes("Pull request #12: Add widget"));
  assert.ok(!prLabels.includes("Pull request #13: Fix docs"));
});

test("list search shows empty-match messages and handles empty lists", () => {
  const issues = listView.renderList(
    listFrame({ tab: "issues", query: "zzz", mode: "dialog" }),
  );
  assert.ok(collectText(issues).includes("No issues match “zzz”."));

  const prs = listView.renderList(
    listFrame({ tab: "prs", query: "zzz", mode: "dialog" }),
  );
  assert.ok(collectText(prs).includes("No pull requests match “zzz”."));

  assert.doesNotThrow(() =>
    listView.renderList(listFrame({ tab: "issues", items: [], query: "zzz" })),
  );
  assert.doesNotThrow(() =>
    listView.renderList(listFrame({ tab: "prs", prItems: [], query: "zzz" })),
  );
  const empty = listView.renderList(listFrame({ tab: "issues", items: [], query: "" }));
  assert.ok(collectText(empty).includes("No open issues."));
});

test("list search header reflects the searchFocused state from the frame", () => {
  const base = { tab: "issues", query: "login", mode: "dropdown" };
  const focused = listView.renderList(listFrame({ ...base, searchFocused: true }));
  const blurred = listView.renderList(listFrame({ ...base, searchFocused: false }));
  for (const tree of [focused, blurred]) {
    const elements = collectElements(tree);
    assert.ok(elements.some((el) => hasCall(el, "role", "search")));
    assert.ok(elements.some((el) => hasCall(el, "id", "flints-search-clear")));
  }
  assert.notEqual(
    JSON.stringify(renderShape(focused)),
    JSON.stringify(renderShape(blurred)),
    "searchFocused changes the rendered list header",
  );
});

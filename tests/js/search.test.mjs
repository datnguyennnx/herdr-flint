import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const herdrStub = `
export async function exec(command, args, options) {
  const handler = globalThis.__flintsExec;
  if (typeof handler === "function") return handler(command, args, options);
  return { code: 0, stdout: "{}", stderr: "" };
}
export function appHome() { return "/tmp/flints-home"; }
export function home() { return "/tmp/flints-home"; }
export async function knownAgents() { return []; }
export function theme() { return {}; }
export function run() {}
export function closeOverlay() {}
export function focused() { return null; }
export function window() { return null; }
export function checking() { return false; }
export function settings() { return {}; }
export const nextCommand = null;
export function props() { return {}; }
export function panes() { return []; }
export function spaces() { return []; }
`;

const gpuiKitStub = `
export class View {}
export function div() { return {}; }
export function svg() { return {}; }
export function image() { return {}; }
export function input() { return {}; }
export const Popup = { new() { return {}; } };
export const TextView = { markdown() { return {}; } };
export const Editor = { new() { return {}; } };
export const EditorState = { new() { return {}; } };
export const Input = { new() { return {}; } };
export const InputState = { new() { return {}; } };
`;

const gpuiBaseStub = `
export function v_flex() { return {}; }
export function h_flex() { return {}; }
export const Popup = { new() { return {}; } };
export const TextView = { markdown() { return {}; } };
export const Editor = { new() { return {}; } };
export const EditorState = { new() { return {}; } };
export const Input = { new() { return {}; } };
export const InputState = { new() { return {}; } };
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "herdr") {
      return {
        url: `data:text/javascript,${encodeURIComponent(herdrStub)}`,
        shortCircuit: true,
      };
    }
    if (specifier === "gpui-kit") {
      return {
        url: `data:text/javascript,${encodeURIComponent(gpuiKitStub)}`,
        shortCircuit: true,
      };
    }
    if (specifier === "gpui-base") {
      return {
        url: `data:text/javascript,${encodeURIComponent(gpuiBaseStub)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const search = await import("../../app/mods/herdr-flints/lib/search.js");
const api = await import("../../app/mods/herdr-flints/lib/api.js");

function withExec(handler) {
  const previous = globalThis.__flintsExec;
  globalThis.__flintsExec = handler;
  return () => {
    if (previous === undefined) delete globalThis.__flintsExec;
    else globalThis.__flintsExec = previous;
  };
}

function sampleItems() {
  return [
    {
      number: 7,
      title: "Fix login crash",
      author: { login: "ada" },
      labels: [{ name: "bug" }, { name: "urgent" }],
    },
    {
      number: 12,
      title: "Docs cleanup",
      author: { login: "bob" },
      labels: [{ name: "documentation" }],
    },
    {
      number: 103,
      title: "Refactor parser",
      author: { login: "carol" },
      labels: [],
    },
  ];
}

function numbers(items) {
  return items.map((item) => item.number);
}

test("filterItems matches title, number, author login, and labels case-insensitively", () => {
  const items = sampleItems();
  assert.deepEqual(numbers(search.filterItems(items, "LOGIN")), [7]);
  assert.deepEqual(numbers(search.filterItems(items, "docs")), [12]);
  assert.deepEqual(numbers(search.filterItems(items, "ADA")), [7]);
  assert.deepEqual(numbers(search.filterItems(items, "URGENT")), [7]);
  assert.deepEqual(numbers(search.filterItems(items, "documentation")), [12]);
  assert.deepEqual(numbers(search.filterItems(items, "12")), [12]);
  assert.deepEqual(numbers(search.filterItems(items, "#12")), [12]);
  assert.deepEqual(numbers(search.filterItems(items, "#103")), [103]);
  assert.deepEqual(numbers(search.filterItems(items, "7")), [7]);
  assert.deepEqual(numbers(search.filterItems(items, "nomatch")), []);
});

test("filterItems trims queries, returns all on empty, and returns [] for non-arrays", () => {
  const items = sampleItems();
  assert.deepEqual(numbers(search.filterItems(items, "  docs  ")), [12]);
  assert.deepEqual(numbers(search.filterItems(items, "")), [7, 12, 103]);
  assert.deepEqual(numbers(search.filterItems(items, "   ")), [7, 12, 103]);
  assert.deepEqual(search.filterItems(null, "docs"), []);
  assert.deepEqual(search.filterItems(undefined, "docs"), []);
  assert.deepEqual(search.filterItems("not-an-array", "docs"), []);
  assert.deepEqual(search.filterItems({ items }, "docs"), []);
});

function listPayload() {
  return {
    code: 0,
    stdout: JSON.stringify({
      workspace: { owner: "ada", repo: "herdr", root: "/repo" },
      items: [],
    }),
    stderr: "",
  };
}

function searchArgs(args) {
  return args
    .map((arg, index) => (arg === "--search" ? index : -1))
    .filter((index) => index >= 0);
}

test("api list calls append --search as separate argv entries for non-empty queries", async () => {
  const calls = [];
  const restore = withExec(async (command, args, options) => {
    calls.push({ command, args, options });
    return listPayload();
  });
  try {
    await api.fetchIssueList("/repo", 30, { search: "fix crash" });
    await api.fetchIssueList("/repo", 30, { search: "   " });
    await api.fetchIssueList("/repo", 30, { search: "" });
    await api.fetchIssueList("/repo", 30);
    await api.fetchPrList("/repo", 30, { search: "fix crash" });
    await api.fetchPrList("/repo", 30, { search: "  " });
    await api.fetchPrList("/repo", 30, { search: "" });

    assert.equal(calls.length, 7);

    const issueArgs = calls[0].args;
    assert.equal(issueArgs[0], "issue");
    assert.equal(issueArgs[1], "list");
    const issueSearch = searchArgs(issueArgs);
    assert.equal(issueSearch.length, 1);
    assert.deepEqual(issueArgs.slice(issueSearch[0], issueSearch[0] + 2), ["--search", "fix crash"]);
    assert.equal(issueArgs.indexOf("fix crash"), issueSearch[0] + 1);
    assert.equal(issueArgs.filter((arg) => arg.includes("fix")).length, 1);

    for (const index of [1, 2, 3]) {
      assert.equal(searchArgs(calls[index].args).length, 0, "unexpected --search in call " + index);
    }

    const prArgs = calls[4].args;
    assert.equal(prArgs[0], "pr");
    assert.equal(prArgs[1], "list");
    const prSearch = searchArgs(prArgs);
    assert.equal(prSearch.length, 1);
    assert.deepEqual(prArgs.slice(prSearch[0], prSearch[0] + 2), ["--search", "fix crash"]);
    assert.equal(prArgs.indexOf("fix crash"), prSearch[0] + 1);

    for (const index of [5, 6]) {
      assert.equal(searchArgs(calls[index].args).length, 0, "unexpected --search in call " + index);
    }
  } finally {
    restore();
  }
});

import { div } from "gpui-kit";

const GITHUB_HOST = "github.com";
const LOGIN_RE = /^[A-Za-z0-9-]+$/;
const HOST_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function isValidGithubLogin(login) {
  return typeof login === "string" && LOGIN_RE.test(login);
}

function normalizeTrustedHost(value) {
  if (typeof value !== "string") return null;
  const host = value.trim().toLowerCase();
  if (!host || host.length > 253 || host.endsWith(".")) return null;
  return HOST_RE.test(host) ? host : null;
}

export function trustedHostsFromSettings(settingsValue) {
  const hosts = new Set([GITHUB_HOST]);
  const lists =
    settingsValue && typeof settingsValue === "object"
      ? [settingsValue.flints_trusted_hosts, settingsValue.flints?.trusted_hosts]
      : [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const value of list) {
      const host = normalizeTrustedHost(value);
      if (host) hosts.add(host);
    }
  }
  return [...hosts];
}

export function parseTrustedUrl(raw, extraHosts = []) {
  if (typeof raw !== "string") throw new Error("Invalid URL.");
  const text = raw.trim();
  if (!text || text.startsWith("-") || /[\u0000-\u001f\u007f\s]/.test(text)) {
    throw new Error("Invalid URL.");
  }
  if (!/^https:\/\//i.test(text)) throw new Error("Only HTTPS URLs are allowed.");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (url.protocol !== "https:") throw new Error("Only HTTPS URLs are allowed.");
  if (url.username || url.password) throw new Error("URL credentials are not allowed.");
  const authority = text.slice(text.indexOf("://") + 3).split(/[/?#]/, 1)[0];
  if (authority.includes("@")) throw new Error("URL credentials are not allowed.");
  if (url.port) throw new Error("Explicit URL ports are not allowed.");
  const host = normalizeTrustedHost(url.hostname);
  if (!host || url.hostname !== host) throw new Error("Invalid URL host.");
  const trusted = new Set([GITHUB_HOST]);
  for (const value of Array.isArray(extraHosts) ? extraHosts : []) {
    const allowed = normalizeTrustedHost(value);
    if (allowed) trusted.add(allowed);
  }
  if (!trusted.has(host)) throw new Error("Untrusted URL host.");
  return url.href;
}

function chip(t, label, onClick) {
  const base = div().px(10).py(4).rounded(6).bg(t.background).text_color(t.foreground);
  return base.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick).child(label);
}

function dim(t, label) {
  return div().text_color(t.dim).child(label);
}

export function createActions(widget, t) {
  return {
    switchTab: (tab, cx) => widget.switchTab(tab, cx),
    setPrTab: (tab, cx) => widget.setPrTab(tab, cx),
    refresh: (cx) => widget.load(cx, { force: true }),
    open: (indexOrTarget, cx) => widget.open(indexOrTarget, cx),
    openTarget: (target, cx) => widget.openTarget(target, cx),
    chip: (label, onClick) => chip(t, label, onClick),
    dim: (label) => dim(t, label),
    openAuthor: (login, cx) => {
      if (!isValidGithubLogin(login)) {
        if (typeof widget.fail === "function") widget.fail(new Error("Invalid GitHub login."), cx);
        return;
      }
      widget.openUrl("https://github.com/" + login, cx);
    },
    openUrl: (url, cx) => widget.openUrl(url, cx),
    openSolveMenu: (cx) => widget.openSolveMenu(cx),
    solve: (agentKey, cx) => widget.solve(agentKey, cx),
    toggleListSolveMenu: (indexOrTarget, cx) => widget.toggleListSolveMenu(indexOrTarget, cx),
    toggleListSolveTarget: (target, cx) => widget.toggleListSolveMenu(target, cx),
    solveListItem: (indexOrTarget, agentKey, cx) => widget.solveListItem(indexOrTarget, agentKey, cx),
    solveListTarget: (target, agentKey, cx) => widget.solveListItem(target, agentKey, cx),
    solveTargetFor: (item, kind) => widget.solveTargetFor(item, kind),
  };
}

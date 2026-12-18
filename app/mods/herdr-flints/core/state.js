const GITHUB_HOST = "github.com";
const OWNER_RE = /^[A-Za-z0-9-]+$/;
const REPO_RE = /^[A-Za-z0-9._-]+$/;

export function normalizeRepoInfo(repo) {
  if (!repo || typeof repo !== "object") return null;
  const owner = typeof repo.owner === "string" ? repo.owner.trim() : "";
  const name =
    typeof repo.repo === "string"
      ? repo.repo.trim()
      : typeof repo.name === "string"
        ? repo.name.trim()
        : "";
  const root = typeof repo.root === "string" && repo.root.trim() ? repo.root.trim() : null;
  if (!owner && !name && !root) return null;
  const host =
    typeof repo.host === "string" && repo.host.trim() ? repo.host.trim().toLowerCase() : GITHUB_HOST;
  return { root, owner, repo: name, name, host };
}

export function repoIdentityKey(repo) {
  const info = normalizeRepoInfo(repo);
  if (!info) return "";
  return `${info.host}|${info.owner}/${info.repo}|${info.root ?? ""}`;
}

export function sameRepoIdentity(a, b) {
  return repoIdentityKey(a) === repoIdentityKey(b);
}

function numberValue(value) {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

export function makeSolveTarget({ host, owner, repo, kind, number } = {}) {
  const k = kind === "pr" || kind === "issue" ? kind : null;
  const n = numberValue(number);
  const o = typeof owner === "string" ? owner.trim() : "";
  const r = typeof repo === "string" ? repo.trim() : "";
  if (!k || n === null || !OWNER_RE.test(o) || !REPO_RE.test(r)) return null;
  const h = typeof host === "string" && host.trim() ? host.trim().toLowerCase() : GITHUB_HOST;
  return Object.freeze({ host: h, owner: o, repo: r, kind: k, number: n });
}

export function solveTargetKey(target) {
  if (!target || typeof target !== "object") return "";
  const owner = typeof target.owner === "string" ? target.owner.trim().toLowerCase() : "";
  const repo = typeof target.repo === "string" ? target.repo.trim().toLowerCase() : "";
  const kind = target.kind === "pr" || target.kind === "issue" ? target.kind : "";
  const number = numberValue(target.number);
  if (!owner || !repo || !kind || number === null) return "";
  const host =
    typeof target.host === "string" && target.host.trim()
      ? target.host.trim().toLowerCase()
      : GITHUB_HOST;
  return `${host}/${owner}/${repo}#${kind}${number}`;
}

export function sameSolveTarget(a, b) {
  const key = solveTargetKey(a);
  return Boolean(key) && key === solveTargetKey(b);
}

export function parseSolveTargetKey(key) {
  if (typeof key !== "string") return null;
  const m = /^([^/]+)\/([^/]+)\/([^#]+)#(issue|pr)(\d+)$/.exec(key.trim());
  if (!m) return null;
  return makeSolveTarget({
    host: m[1],
    owner: m[2],
    repo: m[3],
    kind: m[4],
    number: Number(m[5]),
  });
}

function slugFromUrl(url) {
  if (typeof url !== "string") return null;
  const m = /^https?:\/\/([^/]+)\/([^/]+)\/([^/?#]+)/i.exec(url.trim());
  if (!m || m[1].toLowerCase() !== GITHUB_HOST) return null;
  const owner = m[2];
  const repo = m[3].replace(/\.git$/i, "");
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
  return { host: GITHUB_HOST, owner, repo };
}

export function targetFromItem(item, kind, repoInfo) {
  if (!item || typeof item !== "object") return null;
  const repo = normalizeRepoInfo(repoInfo);
  const slug = slugFromUrl(item.url);
  const host = repo?.host || slug?.host || GITHUB_HOST;
  const owner = repo?.owner || slug?.owner || "";
  const name = repo?.repo || slug?.repo || "";
  return makeSolveTarget({ host, owner, repo: name, kind, number: item.number });
}

export function isClosedItem(item) {
  if (!item || typeof item !== "object") return true;
  if (item.closed === true || item.merged === true) return true;
  const state = String(item.state ?? "").trim().toLowerCase();
  return state === "closed" || state === "merged";
}

export function listState() {
  return {
    tab: "issues",
    loading: true,
    error: null,
    repo: null,
    items: [],
    prLoading: false,
    prError: null,
    prItems: [],
    selected: 0,
    stale: false,
    staleAt: null,
    lastUpdatedAt: null,
    solveBusy: false,
    solveNote: null,
    solveWarning: null,
    solveError: null,
    solveTarget: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}

export function issueDetailState() {
  return {
    loading: true,
    error: null,
    repo: null,
    issue: null,
    blocks: [],
    codeStates: [],
    comments: [],
    references: [],
    report: null,
    stale: false,
    staleAt: null,
    lastUpdatedAt: null,
    solveBusy: false,
    solveNote: null,
    solveWarning: null,
    solveError: null,
    solveTarget: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}

export function prDetailState() {
  return {
    loading: true,
    error: null,
    repo: null,
    pr: null,
    files: [],
    prepared: null,
    prTab: "conversation",
    references: [],
    report: null,
    stale: false,
    staleAt: null,
    lastUpdatedAt: null,
    solveBusy: false,
    solveNote: null,
    solveWarning: null,
    solveError: null,
    solveTarget: null,
    solveMenuOpen: false,
    solveAgents: [],
    solveAgentsLoaded: false,
  };
}

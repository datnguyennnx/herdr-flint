import { repoIdentityKey } from "./state.js";

export const LIST_STALE_MS = 10000;
export const DETAIL_STALE_MS = 60000;
export const CACHE_CAP = 20;
export const CACHE = (globalThis[Symbol.for("herdr.flints.cache.v1")] ??= { list: new Map(), detail: new Map() });
CACHE.prs ??= new Map();
CACHE.prDetail ??= new Map();
CACHE.inflight ??= new Map();

function normCwd(cwd) {
  if (typeof cwd !== "string") return "";
  const text = cwd.trim();
  if (!text) return "";
  return text.length > 1 ? text.replace(/\/+$/, "") || "/" : text;
}

function listBucket(kind) {
  return kind === "pr" || kind === "prs" ? "prs" : "issues";
}

function detailBucket(kind) {
  return kind === "pr" || kind === "prs" ? "pr" : "issue";
}

function normQuery(query) {
  return typeof query === "string" ? query.trim() : "";
}

function querySuffix(query) {
  const q = normQuery(query);
  return q ? `|q=${encodeURIComponent(q)}` : "";
}

export function listCacheKey(kind, cwd, repo, query = "") {
  const base = `${listBucket(kind)}|${normCwd(cwd)}|${repoIdentityKey(repo)}`;
  return `${base}${querySuffix(query)}`;
}

export function detailCacheKey(kind, cwd, number, repo) {
  return `${detailBucket(kind)}|${normCwd(cwd)}|${repoIdentityKey(repo)}|#${number}`;
}

export function findListCache(map, kind, cwd, repo, query = "") {
  if (!map || typeof map.get !== "function") return null;
  const cwdKey = normCwd(cwd);
  if (!cwdKey) return null;
  const bucket = listBucket(kind);
  const identity = repoIdentityKey(repo);
  if (identity) return map.get(listCacheKey(kind, cwdKey, repo, query)) ?? null;
  let best = null;
  const prefix = `${bucket}|${cwdKey}|`;
  const suffix = querySuffix(query);
  for (const [key, value] of map) {
    if (typeof key !== "string" || !key.startsWith(prefix)) continue;
    if (suffix ? !key.endsWith(suffix) : key.includes("|q=")) continue;
    if (!value || typeof value !== "object") continue;
    if (!best || (value.at ?? 0) > (best.at ?? 0)) best = value;
  }
  return best;
}

export function findDetailCache(map, kind, cwd, number, repo) {
  if (!map || typeof map.get !== "function") return null;
  const cwdKey = normCwd(cwd);
  if (!cwdKey || number === null || number === undefined) return null;
  const bucket = detailBucket(kind);
  const identity = repoIdentityKey(repo);
  const suffix = `|#${number}`;
  if (identity) return map.get(`${bucket}|${cwdKey}|${identity}${suffix}`) ?? null;
  let best = null;
  const prefix = `${bucket}|${cwdKey}|`;
  for (const [key, value] of map) {
    if (typeof key !== "string" || !key.startsWith(prefix) || !key.endsWith(suffix)) continue;
    if (!value || typeof value !== "object") continue;
    if (!best || (value.at ?? 0) > (best.at ?? 0)) best = value;
  }
  return best;
}

export function cachePut(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_CAP) map.delete(map.keys().next().value);
}

export function sharedInflight(key, loader) {
  const inflight = (CACHE.inflight ??= new Map());
  const existing = inflight.get(key);
  if (existing) return existing;
  let pending;
  try {
    pending = Promise.resolve(loader());
  } catch (err) {
    pending = Promise.reject(err);
  }
  const tracked = pending.finally(() => {
    if (inflight.get(key) === tracked) inflight.delete(key);
  });
  inflight.set(key, tracked);
  return tracked;
}

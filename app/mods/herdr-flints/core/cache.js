import { repoIdentityKey } from "./state.js";

export const LIST_STALE_MS = 10000;
export const DETAIL_STALE_MS = 60000;
export const CACHE_CAP = 20;
export const CACHE = (globalThis[Symbol.for("herdr.flints.cache.v1")] ??= { list: new Map(), detail: new Map() });
CACHE.prs ??= new Map();
CACHE.prDetail ??= new Map();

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

export function listCacheKey(kind, cwd, repo) {
  return `${listBucket(kind)}|${normCwd(cwd)}|${repoIdentityKey(repo)}`;
}

export function detailCacheKey(kind, cwd, number, repo) {
  return `${detailBucket(kind)}|${normCwd(cwd)}|${repoIdentityKey(repo)}|#${number}`;
}

export function findListCache(map, kind, cwd, repo) {
  if (!map || typeof map.get !== "function") return null;
  const cwdKey = normCwd(cwd);
  if (!cwdKey) return null;
  const bucket = listBucket(kind);
  const identity = repoIdentityKey(repo);
  if (identity) return map.get(`${bucket}|${cwdKey}|${identity}`) ?? null;
  let best = null;
  const prefix = `${bucket}|${cwdKey}|`;
  for (const [key, value] of map) {
    if (typeof key !== "string" || !key.startsWith(prefix)) continue;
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

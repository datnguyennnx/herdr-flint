export const LIST_STALE_MS = 10000;
export const DETAIL_STALE_MS = 60000;
export const CACHE_CAP = 20;
export const CACHE = (globalThis[Symbol.for("herdr.flints.cache.v1")] ??= { list: new Map(), detail: new Map() });
CACHE.prs ??= new Map();
CACHE.prDetail ??= new Map();

export function cachePut(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_CAP) map.delete(map.keys().next().value);
}

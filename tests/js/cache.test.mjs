import test from "node:test";
import assert from "node:assert/strict";
import {
  CACHE,
  cachePut,
  listCacheKey,
  sharedInflight,
} from "../../app/mods/herdr-flints/core/cache.js";

const repo = { root: "/tmp/repo", owner: "ada", repo: "herdr" };

function clearCaches() {
  for (const map of [CACHE.list, CACHE.prs, CACHE.detail, CACHE.prDetail]) {
    if (map && typeof map.clear === "function") map.clear();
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

test("listCacheKey includes distinct queries and preserves the legacy key for empty queries", () => {
  const legacy = listCacheKey("issues", "/tmp/repo/", repo);
  assert.equal(listCacheKey("issues", "/tmp/repo/", repo, ""), legacy);
  assert.equal(listCacheKey("issues", "/tmp/repo/", repo, undefined), legacy);

  const crash = listCacheKey("issues", "/tmp/repo/", repo, "crash");
  const docs = listCacheKey("issues", "/tmp/repo/", repo, "docs");
  assert.notEqual(crash, legacy);
  assert.notEqual(crash, docs);
  assert.equal(listCacheKey("issues", "/tmp/repo/", repo, "crash"), crash);
  assert.equal(listCacheKey("issues", "/tmp/repo", repo, "crash"), crash);

  assert.equal(
    listCacheKey("pr", "/tmp/repo/", repo, "crash"),
    listCacheKey("prs", "/tmp/repo", repo, "crash"),
  );
  assert.notEqual(listCacheKey("issues", "/tmp/repo", repo, "crash"), listCacheKey("prs", "/tmp/repo", repo, "crash"));
  assert.notEqual(
    listCacheKey("issues", "/tmp/repo", repo, "crash"),
    listCacheKey("issues", "/tmp/other", repo, "crash"),
  );
});

test("sharedInflight dedupes concurrent loaders across callers and clears after success", async () => {
  clearCaches();
  const gate = deferred();
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return gate.promise;
  };

  const first = sharedInflight("list:success", loader);
  const second = sharedInflight("list:success", loader);
  const otherGate = deferred();
  let otherCalls = 0;
  const other = sharedInflight("list:other", async () => {
    otherCalls += 1;
    return otherGate.promise;
  });

  gate.resolve("shared-value");
  otherGate.resolve("other-value");
  const [a, b, c] = await Promise.all([first, second, other]);
  assert.equal(calls, 1);
  assert.equal(otherCalls, 1);
  assert.equal(a, "shared-value");
  assert.equal(b, "shared-value");
  assert.equal(c, "other-value");

  let nextCalls = 0;
  const afterSuccess = await sharedInflight("list:success", async () => {
    nextCalls += 1;
    return "new-value";
  });
  assert.equal(nextCalls, 1);
  assert.equal(afterSuccess, "new-value");
});

test("sharedInflight shares rejections and clears the in-flight entry after failure", async () => {
  clearCaches();
  const gate = deferred();
  let calls = 0;
  const loader = () => {
    calls += 1;
    return gate.promise;
  };

  const first = sharedInflight("list:failure", loader);
  const second = sharedInflight("list:failure", loader);
  gate.reject(new Error("boom"));

  const settled = await Promise.allSettled([first, second]);
  assert.equal(calls, 1);
  assert.equal(settled[0].status, "rejected");
  assert.equal(settled[1].status, "rejected");
  assert.match(settled[0].reason.message, /boom/);
  assert.match(settled[1].reason.message, /boom/);

  let retryCalls = 0;
  const recovered = await sharedInflight("list:failure", async () => {
    retryCalls += 1;
    return "recovered";
  });
  assert.equal(retryCalls, 1);
  assert.equal(recovered, "recovered");
});

test("cachePut stores query-keyed list entries without cross-query collisions", () => {
  clearCaches();
  const baseKey = listCacheKey("issues", "/tmp/repo", repo, "");
  const searchKey = listCacheKey("issues", "/tmp/repo", repo, "crash");
  cachePut(CACHE.list, baseKey, { items: [7], at: 1 });
  cachePut(CACHE.list, searchKey, { items: [12], at: 2 });
  assert.equal(CACHE.list.get(baseKey).items[0], 7);
  assert.equal(CACHE.list.get(searchKey).items[0], 12);
  assert.notEqual(baseKey, searchKey);
});

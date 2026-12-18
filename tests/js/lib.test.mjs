import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as normalize from "../../app/mods/herdr-flints/lib/normalize.js";
import * as format from "../../app/mods/herdr-flints/lib/format.js";
import * as github from "../../app/mods/herdr-flints/lib/github.js";

const herdrStub = `
export function appHome() { return "/tmp/flints-home"; }
export async function exec(command, args, options) {
  const handler = globalThis.__flintsExec;
  if (typeof handler === "function") return handler(command, args, options);
  return { code: 0, stdout: "{}", stderr: "" };
}
`;

const gpuiStub = `
export function v_flex() { return {}; }
export const TextView = { markdown() { return {}; } };
export const Editor = { new() { return {}; } };
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "herdr") {
      return {
        url: `data:text/javascript,${encodeURIComponent(herdrStub)}`,
        shortCircuit: true,
      };
    }
    if (specifier === "gpui-base") {
      return {
        url: `data:text/javascript,${encodeURIComponent(gpuiStub)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const markdown = await import("../../app/mods/herdr-flints/lib/markdown.js");
const helper = await import("../../app/mods/herdr-flints/lib/helper.js");
const api = await import("../../app/mods/herdr-flints/lib/api.js");

const workspace = { root: "/tmp/repo", owner: "ada", repo: "herdr" };

function withExec(handler) {
  const previous = globalThis.__flintsExec;
  globalThis.__flintsExec = handler;
  return () => {
    if (previous === undefined) delete globalThis.__flintsExec;
    else globalThis.__flintsExec = previous;
  };
}

function issueData(comments) {
  return {
    workspace,
    issue: {
      number: 7,
      title: "Fix",
      body: "Body",
      state: "CLOSED",
      stateReason: "COMPLETED",
      author: { login: "ada" },
      labels: [{ name: "bug", color: "ff0000" }],
      assignees: [{ login: "bob" }],
      milestone: { number: 2, title: "v1" },
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    },
    conversation: { comments, timeline: [] },
    references: [],
    links: { linkedPullRequests: [{ number: 9, url: "https://github.com/ada/herdr/pull/9" }] },
  };
}

test("normalize issue preserves stateReason, links, and original comments", () => {
  const marker = "<!-- flints:solve-report -->\n## Summary\nfixed";
  const data = issueData([
    {
      id: 1,
      user: { login: "ext" },
      body: marker,
      created_at: "2026-01-03T00:00:00Z",
      html_url: "https://github.com/ada/herdr/issues/7#issuecomment-1",
      author_association: "NONE",
    },
  ]);
  const result = normalize.normalizeIssueDetail(data);
  assert.equal(result.ok, true);
  assert.equal(result.issue.stateReason, "COMPLETED");
  assert.equal(result.issue.milestone.title, "v1");
  assert.equal(result.issue.assignees[0].login, "bob");
  assert.equal(result.links.linkedPullRequests.length, 1);
  assert.equal(result.comments.length, 1);
  assert.equal(result.comments[0].body, marker);
  assert.equal(result.report.verified, false);
  assert.equal(result.report.authorAssociation, "NONE");
  assert.equal(result.report.sourceId, 1);
  assert.equal(result.reports.length, 1);
});

test("normalize solver report trust policy covers maintainers, collaborators, bots, missing metadata, and spoofing", () => {
  const marker = "<!-- flints:solve-report -->\nreport";
  for (const association of ["OWNER", "MEMBER", "COLLABORATOR", " owner "]) {
    const result = normalize.normalizeIssueDetail(
      issueData([{ id: 2, user: { login: "ada" }, body: marker, author_association: association }]),
    );
    assert.equal(result.report.verified, true);
    assert.equal(result.report.authorAssociation, association.trim().toUpperCase());
    assert.equal(result.comments.length, 1);
  }

  const bot = normalize.normalizeIssueDetail(
    issueData([{ id: 3, user: { login: "dependabot[bot]" }, body: marker, author_association: "BOT" }]),
  );
  assert.equal(bot.report.verified, false);
  assert.equal(bot.comments.length, 1);

  const missing = normalize.normalizeIssueDetail(issueData([{ id: 4, body: marker }]));
  assert.equal(missing.report.verified, false);
  assert.equal(missing.report.author.login, null);
  assert.equal(missing.comments.length, 1);

  const spoof = "<!--   FLINTS :\n  SOLVE_REPORT   -->\nbody";
  const spoofed = normalize.normalizeIssueDetail(
    issueData([
      {
        id: 5,
        user: { login: "mallory" },
        body: spoof,
        author_association: "CONTRIBUTOR",
      },
    ]),
  );
  assert.equal(normalize.isSolverReportBody(spoof), true);
  assert.equal(spoofed.report.verified, false);
  assert.equal(spoofed.report.body, "body");
  assert.equal(spoofed.comments.length, 1);
  assert.equal(spoofed.comments[0].body, spoof);

  const explicit = normalize.normalizeIssueDetail(
    issueData([{ id: 6, user: { login: "Maintainer" }, body: marker, author_association: "NONE" }]),
    { maintainers: ["maintainer"] },
  );
  assert.equal(explicit.report.verified, true);
});

test("normalize PR preserves threads, checks, links, review metadata, and solver reports", () => {
  const data = {
    workspace,
    subject: {
      repo: "ada/herdr",
      number: 12,
      title: "PR",
      body: "Body",
      state: "OPEN",
      isDraft: false,
      author: "ada",
      labels: [{ name: "bug", color: "ff0000" }],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    },
    maintainer: {
      reviewDecision: "APPROVED",
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
      headRefName: "fix",
      baseRefName: "main",
      headRefOid: "abc",
      baseRefOid: "def",
      additions: 14,
      deletions: 3,
      changedFiles: 2,
    },
    conversation: {
      comments: [
        { id: 10, user: { login: "ada" }, body: "real comment", author_association: "OWNER" },
        {
          id: 11,
          user: { login: "ext" },
          body: "<!-- FLINTS:SOLVE-REPORT -->\nreport",
          author_association: "CONTRIBUTOR",
          created_at: "2026-01-03T00:00:00Z",
        },
      ],
      reviews: [
        {
          id: 20,
          user: { login: "ada" },
          state: "COMMENTED",
          body: "<!-- flints:solve-report -->\nreview report",
          submitted_at: "2026-01-04T00:00:00Z",
          author_association: "MEMBER",
        },
      ],
    },
    threads: [
      {
        id: "t1",
        isResolved: false,
        isOutdated: false,
        path: "src/a.rs",
        line: "10",
        originalLine: 10,
        diffSide: "RIGHT",
        comments: {
          nodes: [
            {
              id: "c1",
              author: { login: "bob" },
              body: "thread",
              authorAssociation: "NONE",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
        },
      },
    ],
    checks: [
      {
        __typename: "CheckRun",
        name: "build",
        status: "COMPLETED",
        conclusion: "SUCCESS",
        detailsUrl: "https://ci",
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:01:00Z",
      },
      {
        __typename: "StatusContext",
        context: "lint",
        state: "SUCCESS",
        targetUrl: "https://ci/lint",
      },
    ],
    links: {
      closingIssues: [
        {
          number: 9,
          url: "https://github.com/ada/herdr/issues/9",
          repository: { nameWithOwner: "ada/herdr" },
        },
      ],
    },
    commits: [],
    files: [{ filename: "src/a.rs", status: "modified", additions: "5", deletions: "1", patch: "@@ -1 +1 @@\n-a\n+b" }],
    references: [],
  };
  const result = normalize.normalizePrDetail(data);
  assert.equal(result.pr.reviewDecision, "APPROVED");
  assert.equal(result.pr.mergeable, "MERGEABLE");
  assert.equal(result.pr.author.login, "ada");
  assert.equal(result.pr.threads.length, 1);
  assert.equal(result.pr.threads[0].line, 10);
  assert.equal(result.pr.threads[0].comments.nodes[0].authorAssociation, "NONE");
  assert.equal(result.pr.checks.length, 2);
  assert.equal(result.pr.checks[0].name, "build");
  assert.equal(result.pr.checks[1].context, "lint");
  assert.equal(result.pr.links.closingIssues.length, 1);
  assert.equal(result.pr.links.closingIssues[0].number, 9);
  assert.equal(result.pr.comments.length, 2);
  assert.equal(result.pr.reviews.length, 1);
  assert.equal(result.reports.length, 2);
  assert.equal(result.report.verified, true);
  assert.equal(result.report.source, "review");
  assert.equal(result.report.sourceId, 20);
  assert.equal(result.files[0].additions, 5);
  assert.equal(result.pr.labels[0].name, "bug");
});

test("normalize PR prefers verified report over later unverified spoof", () => {
  const result = normalize.normalizePrDetail({
    workspace,
    subject: { number: 12, title: "PR" },
    maintainer: {},
    conversation: {
      comments: [
        {
          id: 1,
          user: { login: "ada" },
          body: "<!-- flints:solve-report -->\nreal",
          author_association: "OWNER",
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          id: 2,
          user: { login: "mallory" },
          body: "<!-- flints:solve-report -->\nspoof",
          author_association: "NONE",
          created_at: "2026-01-09T00:00:00Z",
        },
      ],
      reviews: [],
    },
  });
  assert.equal(result.reports.length, 2);
  assert.equal(result.report.body, "real");
  assert.equal(result.report.verified, true);
  assert.equal(result.pr.comments.length, 2);
});

test("normalize is defensive with malformed data and preserves repo identity on errors", () => {
  const list = normalize.normalizeIssueList({
    workspace: { owner: "ada", repo: "herdr" },
    items: [
      null,
      "bad",
      {
        number: "7",
        title: 123,
        author: "bob",
        labels: [null, { name: "bug", color: 5 }, "docs", { name: null }],
        updatedAt: "not-a-date",
        stateReason: "NOT_PLANNED",
      },
    ],
  });
  assert.equal(list.ok, true);
  assert.equal(list.repo.owner, "ada");
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].number, 7);
  assert.equal(list.items[0].title, "");
  assert.equal(list.items[0].author.login, "bob");
  assert.deepEqual(list.items[0].labels.map((label) => label.name), ["bug", "docs"]);
  assert.equal(list.items[0].updatedAt, null);
  assert.equal(list.items[0].stateReason, "NOT_PLANNED");

  const detail = normalize.normalizeIssueDetail({
    workspace: { owner: "ada", repo: "herdr" },
    issue: {
      number: "x",
      labels: "bad",
      author: 5,
      createdAt: "nope",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    conversation: {
      comments: [
        null,
        { body: 5, user: null, created_at: "bad", author_association: 7 },
      ],
    },
    references: null,
    links: null,
  });
  assert.equal(detail.ok, true);
  assert.equal(detail.issue.number, null);
  assert.deepEqual(detail.issue.labels, []);
  assert.equal(detail.issue.author, null);
  assert.equal(detail.issue.createdAt, null);
  assert.equal(detail.issue.updatedAt, "2026-01-01T00:00:00Z");
  assert.equal(detail.comments.length, 1);
  assert.equal(detail.comments[0].body, "");
  assert.equal(detail.comments[0].createdAt, null);
  assert.equal(detail.comments[0].authorAssociation, null);
  assert.deepEqual(detail.links, { closingIssues: [], linkedPullRequests: [] });

  const error = normalize.normalizeIssueList({
    ok: false,
    error: "auth",
    message: "Run gh auth login",
    workspace,
  });
  assert.equal(error.ok, false);
  assert.equal(error.error, "auth");
  assert.equal(error.repo.owner, "ada");
  assert.equal(error.repo.repo, "herdr");

  const fallback = normalize.normalizePrList({ subject: { repo: "ada/herdr" }, items: [] });
  assert.equal(fallback.repo.owner, "ada");
  assert.equal(fallback.repo.repo, "herdr");
});

test("normalize references preserves stateReason and dedupes related refs", () => {
  const refs = normalize.normalizeReferences([
    {
      kind: "pr",
      repo: "ada/herdr",
      number: 9,
      title: "Fix",
      stateReason: "COMPLETED",
      labels: [{ name: "bug" }],
      relations: [{ type: "linked-pull-request", source: "links" }],
      relation: "linked-pull-request",
      source: "links",
      additions: "14",
      author: { login: "bob" },
      updatedAt: "2026-01-03T00:00:00Z",
    },
    {
      kind: "pr",
      repo: "ada/herdr",
      number: "9",
      title: "Fix dup",
      labels: [{ name: "docs" }],
      relations: [
        { type: "mentioned", source: "comment:1" },
        { type: "linked-pull-request", source: "links" },
      ],
      relation: "mentioned",
      source: "comment:1",
      mergeable: "MERGEABLE",
    },
    { kind: "issue", repo: "ada/herdr", number: 10, title: "Other", stateReason: "COMPLETED" },
    { kind: "issue", repo: "ada/herdr", number: 0, title: "bad" },
  ]);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].number, 9);
  assert.equal(refs[0].title, "Fix");
  assert.equal(refs[0].stateReason, "COMPLETED");
  assert.equal(refs[0].additions, 14);
  assert.equal(refs[0].mergeable, "MERGEABLE");
  assert.equal(refs[0].author, "bob");
  assert.deepEqual(refs[0].relations.map((relation) => relation.type), ["linked-pull-request", "mentioned"]);
  assert.deepEqual(refs[0].labels.map((label) => label.name), ["bug", "docs"]);
  assert.equal(refs[1].stateReason, "COMPLETED");
});

test("format relativeTime handles boundaries, future, and invalid values", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const at = (secondsAgo) => new Date(now - secondsAgo * 1000).toISOString();
  assert.equal(format.relativeTime(at(0), now), "just now");
  assert.equal(format.relativeTime(at(59), now), "just now");
  assert.equal(format.relativeTime(at(60), now), "1m ago");
  assert.equal(format.relativeTime(at(59 * 60), now), "59m ago");
  assert.equal(format.relativeTime(at(60 * 60), now), "1h ago");
  assert.equal(format.relativeTime(at(23 * 3600), now), "23h ago");
  assert.equal(format.relativeTime(at(24 * 3600), now), "1d ago");
  assert.equal(format.relativeTime(at(6 * 86400), now), "6d ago");
  assert.equal(format.relativeTime(at(7 * 86400), now), "1w ago");
  assert.equal(format.relativeTime(at(29 * 86400), now), "4w ago");
  assert.equal(format.relativeTime(at(30 * 86400), now), "1mo ago");
  assert.equal(format.relativeTime(at(364 * 86400), now), "12mo ago");
  assert.equal(format.relativeTime(at(365 * 86400), now), "1y ago");
  assert.equal(format.relativeTime(at(-3600), now), "just now");
  assert.equal(format.relativeTime("not-a-date", now), "");
  assert.equal(format.relativeTime(null, now), "");
  assert.equal(format.relativeTime(undefined, now), "");
  assert.ok(!format.relativeTime(at(60), NaN).includes("NaN"));
});

test("format helpers tolerate malformed data", () => {
  assert.equal(format.issueMeta(null), "ghost");
  assert.equal(
    format.issueMeta({
      author: { login: "ada" },
      updatedAt: "2026-01-02T03:04:05Z",
      labels: [{ name: "bug" }, null, "docs", { name: "help wanted" }],
    }),
    "ada · 2026-01-02 · bug, docs",
  );
  assert.equal(format.issueMeta({ author: "bob", updatedAt: "bad", labels: null }), "bob");
  assert.equal(format.issueTitle({ number: 7, title: "Fix" }), "#7 Fix");
  assert.equal(format.issueTitle({ number: 7, title: null }), "#7");
  assert.equal(format.issueTitle(null), "Issue");
  assert.equal(format.prTitle({ number: 12, title: "PR" }), "#12 PR");
  assert.equal(format.prTitle({ title: "No number" }), "No number");
  assert.equal(format.prTitle(null), "Pull request");
  assert.equal(format.prTitle({ number: 12, title: null }), "#12");
  const meta = format.prMeta({
    isDraft: true,
    author: { login: "ada" },
    updatedAt: new Date().toISOString(),
    headRefName: "fix",
    baseRefName: "main",
  });
  assert.ok(meta.startsWith("Draft · ada · "));
  assert.ok(meta.includes("fix → main"));
  assert.equal(format.prMeta(null), "");
  assert.equal(format.labelNames(null), "");
  assert.equal(
    format.labelNames([null, { name: "bug" }, "docs", { name: null }, { name: "more" }]),
    "bug, docs",
  );
  assert.equal(format.labelNames([{ name: "a" }, { name: "b" }, { name: "c" }], 1), "a");
});

test("diffRows handles CRLF, hunk headers, no-newline markers, blank context, and pairing", () => {
  const patch = [
    "@@ -1,3 +1,3 @@ function",
    " context",
    "-old1",
    "-old2",
    "+new1",
    "+new2",
    "\\ No newline at end of file",
    "",
    "@@ -10,1 +10,2 @@",
    " keep",
    "+added",
    "",
  ].join("\r\n");
  const rows = github.diffRows(patch);
  assert.equal(rows[0].kind, "hunk");
  assert.equal(rows[0].text, "@@ -1,3 +1,3 @@ function");
  assert.equal(rows[1].left.text, "context");
  assert.equal(rows[1].left.num, 1);
  assert.equal(rows[1].right.num, 1);
  assert.equal(rows[2].left.text, "old1");
  assert.equal(rows[2].left.num, 2);
  assert.equal(rows[2].right.text, "new1");
  assert.equal(rows[2].right.num, 2);
  assert.equal(rows[3].left.text, "old2");
  assert.equal(rows[3].right.text, "new2");
  const hunk2 = rows.findIndex((row, index) => index > 0 && row.kind === "hunk");
  assert.equal(rows[hunk2].text, "@@ -10,1 +10,2 @@");
  assert.equal(rows[hunk2 + 1].left.text, "keep");
  assert.equal(rows[hunk2 + 1].right.num, 10);
  assert.equal(rows[hunk2 + 2].left, null);
  assert.equal(rows[hunk2 + 2].right.text, "added");
  assert.equal(rows[hunk2 + 2].right.num, 11);

  const blank = github.diffRows("@@ -1,3 +1,3 @@\n a\n\n c");
  assert.equal(blank.length, 4);
  assert.deepEqual(blank.slice(1).map((row) => row.left.text), ["a", "", "c"]);
  assert.deepEqual(blank.slice(1).map((row) => row.left.num), [1, 2, 3]);

  const unpaired = github.diffRows("@@ -1,2 +1,1 @@\n-a\n-b\n+c\n");
  assert.equal(unpaired[1].left.text, "a");
  assert.equal(unpaired[1].right.text, "c");
  assert.equal(unpaired[2].left.text, "b");
  assert.equal(unpaired[2].right, null);
  assert.deepEqual(github.diffRows(""), []);
  assert.deepEqual(github.diffRows(null), []);
});

test("markdown split handles fences robustly", () => {
  const blocks = markdown.splitMarkdown("Intro\n```ts\nconst x = 1;\n```\nOutro");
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, "prose");
  assert.equal(blocks[1].type, "code");
  assert.equal(blocks[1].lang, "ts");
  assert.equal(blocks[1].language, "js");
  assert.equal(blocks[1].value, "const x = 1;");
  assert.equal(blocks[1].lineCount, 1);
  assert.equal(blocks[2].type, "prose");
  assert.equal(blocks[2].text.trim(), "Outro");

  const tilde = markdown.splitMarkdown("~~~python extra info\nprint(1)\n~~~");
  assert.equal(tilde.length, 1);
  assert.equal(tilde[0].lang, "python");
  assert.equal(tilde[0].language, "python");
  assert.equal(tilde[0].value, "print(1)");

  const long = markdown.splitMarkdown("````md\n```js\ninner\n```\n````");
  assert.equal(long.length, 1);
  assert.equal(long[0].lang, "md");
  assert.equal(long[0].value, "```js\ninner\n```");

  const empty = markdown.splitMarkdown("```\n```");
  assert.equal(empty.length, 1);
  assert.equal(empty[0].value, "");
  assert.equal(empty[0].lineCount, 1);

  const unclosed = markdown.splitMarkdown("```js\nline1\nline2");
  assert.equal(unclosed.length, 1);
  assert.equal(unclosed[0].type, "code");
  assert.equal(unclosed[0].value, "line1\nline2");

  const inline = markdown.splitMarkdown("use ```inline``` here\nstill prose");
  assert.equal(inline.length, 1);
  assert.equal(inline[0].type, "prose");

  const tildeLong = markdown.splitMarkdown("~~~~\na ```\nb\n~~~~");
  assert.equal(tildeLong[0].value, "a ```\nb");

  assert.equal(markdown.languageFor("TS"), "js");
  assert.equal(markdown.languageFor(""), "text");
  assert.equal(markdown.languageFor(null), "text");
  assert.equal(markdown.languageFor("unknown"), "unknown");
});

test("markdown returns full long code blocks and supports explicit cap", () => {
  const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
  const source = "```js\n" + lines.join("\n") + "\n```";
  const blocks = markdown.splitMarkdown(source);
  assert.equal(blocks[0].lineCount, 40);
  assert.equal(blocks[0].value.split("\n").length, 40);
  assert.equal(blocks[0].value, lines.join("\n"));

  const capped = markdown.splitMarkdown(source, { maxCodeLines: 5 });
  assert.equal(capped[0].value.split("\n").length, 5);
  assert.equal(capped[0].lineCount, 5);

  const huge = "```\n" + "x\n".repeat(5000) + "```";
  const hugeBlocks = markdown.splitMarkdown(huge);
  assert.equal(hugeBlocks[0].type, "code");
  assert.equal(hugeBlocks[0].lineCount, 5000);
});

test("helper maps missing binary and timeout failures to friendly errors", async () => {
  let restore = withExec(async () => {
    const err = new Error("spawn /x ENOENT");
    err.code = "ENOENT";
    throw err;
  });
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "helper_missing");
    assert.match(res.message, /not installed/i);
    assert.doesNotMatch(res.message, /ENOENT/);
  } finally {
    restore();
  }

  restore = withExec(async () => {
    const err = new Error("timed out");
    err.code = "ETIMEDOUT";
    throw err;
  });
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "timeout");
    assert.match(res.message, /timed out/i);
  } finally {
    restore();
  }
});

test("helper supports per-command and explicit timeout configuration", async () => {
  const calls = [];
  const restore = withExec(async (command, args, options) => {
    calls.push({ command, args, options });
    return { code: 0, stdout: JSON.stringify({ ok: true, data: 1 }), stderr: "" };
  });
  try {
    await helper.callCli(["pr", "show", "12"], "/repo");
    await helper.callCli(["issue", "list", "--limit", "5"], "/repo", 1234);
    await helper.callCli(["pr", "list"], "/repo", { timeoutMs: 4321 });
    await helper.callCli(["pr", "show", "12"], "/repo", { timeouts: { "pr show": 2222 } });
    assert.equal(calls[0].options.timeout, 30000);
    assert.equal(calls[1].options.timeout, 1234);
    assert.equal(calls[2].options.timeout, 4321);
    assert.equal(calls[3].options.timeout, 2222);
    assert.deepEqual(calls[0].args, ["pr", "show", "12", "--json", "--cwd", "/repo"]);
  } finally {
    restore();
  }
});

test("helper parses JSON lines and maps errors without leaking secrets", async () => {
  let restore = withExec(async () => ({
    code: 1,
    stdout:
      'debug line\n{"ok":false,"error":"auth","message":"Run gh auth login with ghp_secretTOKEN123456"}\n',
    stderr: "",
  }));
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "auth");
    assert.equal(res.message, "Run `gh auth login`.");
    assert.doesNotMatch(res.message, /ghp_/);
  } finally {
    restore();
  }

  restore = withExec(async () => ({
    code: 1,
    stdout: JSON.stringify({
      ok: false,
      error: "gh_failed",
      message: "Authorization: Bearer ghp_secretTOKEN123456 failed",
    }),
    stderr: "",
  }));
  try {
    const res = await helper.callCli(["issue", "show", "7"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "gh_failed");
    assert.doesNotMatch(res.message, /ghp_/);
    assert.match(res.message, /\[redacted\]/);
  } finally {
    restore();
  }

  restore = withExec(async () => ({
    code: 1,
    stdout: "",
    stderr: "fatal: https://user:secretpass@github.com/ada/herdr.git denied\n",
  }));
  try {
    const res = await helper.callCli(["issue", "show", "7"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "exec");
    assert.equal(res.exitCode, 1);
    assert.doesNotMatch(res.message, /secretpass/);
    assert.match(res.message, /redacted/);
  } finally {
    restore();
  }
});

test("helper accepts JSON on a later line and rejects invalid JSON or failed exits", async () => {
  let restore = withExec(async () => ({
    code: 0,
    stdout: 'warning: something\n{"ok":true,"items":[1]}\n',
    stderr: "",
  }));
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, true);
    assert.deepEqual(res.data.items, [1]);
  } finally {
    restore();
  }

  restore = withExec(async () => ({ code: 0, stdout: "not json", stderr: "" }));
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "parse");
    assert.match(res.message, /invalid JSON/i);
  } finally {
    restore();
  }

  restore = withExec(async () => ({ code: 2, stdout: "", stderr: "herdr-flints: bad args" }));
  try {
    const res = await helper.callCli(["issue", "list"], "/repo");
    assert.equal(res.ok, false);
    assert.equal(res.error, "exec");
    assert.match(res.message, /bad args/);
  } finally {
    restore();
  }
});

test("api applies safe defaults and optional limits", async () => {
  const calls = [];
  const restore = withExec(async (command, args, options) => {
    calls.push({ command, args, options });
    if (args[0] === "issue" && args[1] === "list") {
      return {
        code: 0,
        stdout: JSON.stringify({
          workspace: { owner: "ada", repo: "herdr", root: "/r" },
          items: [
            {
              number: 7,
              title: "Fix",
              author: { login: "ada" },
              labels: [],
              updatedAt: "2026-01-01T00:00:00Z",
            },
          ],
        }),
        stderr: "",
      };
    }
    if (args[0] === "pr" && args[1] === "show") {
      return {
        code: 0,
        stdout: JSON.stringify({
          workspace: { owner: "ada", repo: "herdr" },
          subject: { number: 12, title: "PR" },
          maintainer: {},
          conversation: {},
          threads: [],
          checks: [],
          links: {},
        }),
        stderr: "",
      };
    }
    return { code: 0, stdout: "{}", stderr: "" };
  });
  try {
    const list = await api.fetchIssueList("/repo");
    assert.equal(list.ok, true);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].author.login, "ada");
    assert.equal(calls[0].args[3], "30");

    await api.fetchIssueList("/repo", 999);
    assert.equal(calls[1].args[3], "100");

    await api.fetchIssueList("/repo", "5");
    assert.equal(calls[2].args[3], "5");

    await api.fetchIssueList("/repo", { limit: 7, timeoutMs: 900 });
    assert.equal(calls[3].args[3], "7");
    assert.equal(calls[3].options.timeout, 900);

    const bad = await api.fetchIssueDetail("/repo", "nope");
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "usage");

    const pr = await api.fetchPrDetail("/repo", 12);
    assert.equal(pr.ok, true);
    assert.equal(pr.pr.number, 12);
    assert.deepEqual(pr.pr.threads, []);
    assert.deepEqual(pr.pr.checks, []);
  } finally {
    restore();
  }
});

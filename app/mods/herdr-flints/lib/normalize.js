function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function loginOf(value) {
  if (typeof value === "string") return value;
  const obj = asObject(value);
  return typeof obj.login === "string" ? obj.login : "";
}

export function repoFromWorkspace(workspace) {
  const w = asObject(workspace);
  const repo = w.repo ?? "";
  return {
    root: w.root ?? null,
    owner: w.owner ?? "",
    repo,
    name: repo,
  };
}

export function normalizeIssueList(data) {
  const d = asObject(data);
  return {
    ok: true,
    repo: repoFromWorkspace(d.workspace),
    items: asArray(d.items),
  };
}

export function normalizePrList(data) {
  const d = asObject(data);
  return {
    ok: true,
    repo: repoFromWorkspace(d.workspace),
    items: asArray(d.items),
  };
}

const SOLVE_REPORT_MARKER = /<!--\s*flints:solve-report\s*-->/i;
const SOLVE_REPORT_MARKER_ALL = /<!--\s*flints:solve-report\s*-->/gi;

export function isSolverReportBody(body) {
  if (typeof body !== "string" || !body) return false;
  if (SOLVE_REPORT_MARKER.test(body)) return true;
  return body.includes("## Why it happens") && body.includes("## Verification");
}

export function cleanReportBody(body) {
  return (typeof body === "string" ? body : "").replace(SOLVE_REPORT_MARKER_ALL, "").trim();
}

function reportAuthor(item) {
  const c = asObject(item);
  const author = asObject(c.author);
  if (typeof author.login === "string" && author.login) return author.login;
  const user = asObject(c.user);
  if (typeof user.login === "string" && user.login) return user.login;
  if (typeof c.author === "string" && c.author) return c.author;
  return null;
}

function makeReport(item, source) {
  const c = asObject(item);
  return {
    body: cleanReportBody(c.body),
    author: { login: reportAuthor(c) },
    createdAt: c.createdAt || c.created_at || c.submittedAt || c.submitted_at || null,
    url: c.url || c.html_url || "",
    source,
  };
}

function pickLatestReport(reports) {
  let best = null;
  let bestTime = NaN;
  for (const report of reports) {
    if (!report) continue;
    const time = Date.parse(report.createdAt || "");
    const finite = Number.isFinite(time);
    if (!best) {
      best = report;
      bestTime = finite ? time : NaN;
      continue;
    }
    if (finite && (!Number.isFinite(bestTime) || time >= bestTime)) {
      best = report;
      bestTime = time;
      continue;
    }
    if (!finite && !Number.isFinite(bestTime)) best = report;
  }
  return best;
}

function normalizeRelation(item) {
  const r = asObject(item);
  return {
    type: typeof r.type === "string" ? r.type : "",
    source: typeof r.source === "string" ? r.source : "",
  };
}

export function normalizeReferences(list) {
  const out = [];
  for (const item of asArray(list)) {
    const r = asObject(item);
    const number = typeof r.number === "number" ? r.number : Number(r.number);
    if (!Number.isInteger(number) || number <= 0) continue;
    const ref = {
      kind: r.kind === "pr" ? "pr" : "issue",
      repo: typeof r.repo === "string" ? r.repo : "",
      number,
      title: typeof r.title === "string" ? r.title : "",
      url: typeof r.url === "string" ? r.url : "",
      state: typeof r.state === "string" ? r.state : "",
      labels: asArray(r.labels),
      relations: asArray(r.relations).map(normalizeRelation),
      relation: typeof r.relation === "string" ? r.relation : "",
      source: typeof r.source === "string" ? r.source : "",
    };
    if (r.isDraft !== undefined) ref.isDraft = Boolean(r.isDraft);
    if (r.author !== undefined) ref.author = r.author;
    if (r.updatedAt !== undefined) ref.updatedAt = r.updatedAt;
    for (const key of [
      "additions",
      "deletions",
      "changedFiles",
      "reviewDecision",
      "mergeable",
      "headRefName",
      "baseRefName",
    ]) {
      if (r[key] !== undefined) ref[key] = r[key];
    }
    out.push(ref);
  }
  return out;
}

export function normalizeIssueDetail(data) {
  const d = asObject(data);
  const rawComments = asArray(asObject(d.conversation).comments);
  const reports = [];
  for (const item of rawComments) {
    const comment = asObject(item);
    if (isSolverReportBody(comment.body)) reports.push(makeReport(comment, "comment"));
  }
  const comments = normalizeComments(rawComments).filter((comment) => !isSolverReportBody(comment.body));
  return {
    ok: true,
    repo: repoFromWorkspace(d.workspace),
    issue: d.issue || null,
    comments,
    references: normalizeReferences(d.references),
    report: pickLatestReport(reports),
  };
}

function authorLogin(item) {
  const c = asObject(item);
  return loginOf(c.user) || loginOf(c.author);
}

function normalizeComment(item) {
  const c = asObject(item);
  return {
    id: c.id ?? null,
    author: { login: authorLogin(c) },
    body: typeof c.body === "string" ? c.body : "",
    createdAt: c.created_at || c.createdAt || null,
    url: c.html_url || c.url || "",
    authorAssociation: c.author_association || c.authorAssociation || null,
  };
}

function normalizeComments(list) {
  return asArray(list).map(normalizeComment);
}

function normalizeReview(item) {
  const c = asObject(item);
  return {
    id: c.id ?? null,
    author: { login: authorLogin(c) },
    state: typeof c.state === "string" ? c.state : "",
    body: typeof c.body === "string" ? c.body : "",
    submittedAt: c.submitted_at || c.submittedAt || null,
    url: c.html_url || c.url || "",
    authorAssociation: c.author_association || c.authorAssociation || null,
  };
}

function normalizeReviews(list) {
  return asArray(list).map(normalizeReview);
}

function splitMessage(message) {
  const lines = (typeof message === "string" ? message : "").split("\n");
  return {
    headline: (lines[0] || "").trim(),
    body: lines.slice(1).join("\n").trim(),
  };
}

function normalizeCommit(item) {
  const c = asObject(item);
  const commit = asObject(c.commit);
  const author = asObject(commit.author);
  const committer = asObject(commit.committer);
  const message = typeof commit.message === "string" ? commit.message : "";
  const { headline, body } = splitMessage(message);
  const restLogin = loginOf(c.author) || null;
  const authors =
    Array.isArray(c.authors) && c.authors.length
      ? c.authors
      : [{ login: restLogin, name: author.name || restLogin || null }];
  return {
    oid: c.oid || c.sha || "",
    messageHeadline: c.messageHeadline || headline,
    messageBody: c.messageBody || body,
    authors,
    committedDate: c.committedDate || committer.date || author.date || null,
    authoredDate: c.authoredDate || author.date || null,
    url: c.url || c.html_url || null,
  };
}

function normalizeCommits(list) {
  return asArray(list).map(normalizeCommit);
}

export function normalizePrDetail(data) {
  const d = asObject(data);
  const subject = asObject(d.subject);
  const maintainer = asObject(d.maintainer);
  const conversation = asObject(d.conversation);
  const files = asArray(d.files);
  const login = loginOf(subject.author);
  const allComments = normalizeComments(conversation.comments);
  const allReviews = normalizeReviews(conversation.reviews);
  const reports = [];
  for (const comment of allComments) {
    if (isSolverReportBody(comment.body)) reports.push(makeReport(comment, "comment"));
  }
  for (const review of allReviews) {
    if (isSolverReportBody(review.body)) reports.push(makeReport(review, "review"));
  }
  const report = pickLatestReport(reports);
  const comments = allComments.filter((comment) => !isSolverReportBody(comment.body));
  const reviews = allReviews.filter((review) => !isSolverReportBody(review.body));
  const pr = {
    number: subject.number ?? null,
    title: subject.title ?? "",
    body: subject.body ?? "",
    state: subject.state ?? "",
    isDraft: Boolean(subject.isDraft),
    url: subject.url ?? "",
    createdAt: subject.createdAt ?? null,
    updatedAt: subject.updatedAt ?? null,
    author: login ? { login } : null,
    labels: asArray(subject.labels),
    headRefName: maintainer.headRefName ?? "",
    baseRefName: maintainer.baseRefName ?? "",
    headRefOid: maintainer.headRefOid ?? null,
    baseRefOid: maintainer.baseRefOid ?? null,
    additions: maintainer.additions ?? 0,
    deletions: maintainer.deletions ?? 0,
    changedFiles: maintainer.changedFiles ?? files.length,
    reviewDecision: maintainer.reviewDecision ?? null,
    mergeable: maintainer.mergeable ?? null,
    mergeStateStatus: maintainer.mergeStateStatus ?? null,
    comments,
    reviews,
    commits: normalizeCommits(d.commits),
    threads: asArray(d.threads),
  };
  return {
    ok: true,
    repo: repoFromWorkspace(d.workspace),
    pr,
    files,
    references: normalizeReferences(d.references),
    report,
  };
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text || null;
}

function toFiniteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function positiveInt(value) {
  const n = toFiniteNumber(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function nullableInt(value) {
  const n = toFiniteNumber(value);
  return Number.isInteger(n) ? n : null;
}

function nonNegInt(value, fallback = 0) {
  const n = toFiniteNumber(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function normalizeDate(value) {
  if (typeof value === "string") {
    const text = value.trim();
    return text && Number.isFinite(Date.parse(text)) ? text : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}

function loginOf(value) {
  if (typeof value === "string") return value.trim();
  const obj = asObject(value);
  return typeof obj.login === "string" ? obj.login.trim() : "";
}

function normalizeUser(value) {
  const login = loginOf(value);
  if (!login) return null;
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value, login }
    : { login };
}

function normalizeAuthor(value) {
  return normalizeUser(value);
}

function normalizeUsers(list) {
  const source = Array.isArray(list) ? list : asArray(asObject(list).nodes);
  return source.map(normalizeUser).filter(Boolean);
}

function normalizeLabel(value) {
  if (typeof value === "string") {
    const name = value.trim();
    return name ? { name } : null;
  }
  const label = asObject(value);
  if (typeof label.name !== "string" || !label.name.trim()) return null;
  const out = { ...label, name: label.name };
  if (out.color !== undefined) out.color = typeof out.color === "string" ? out.color : "";
  return out;
}

function normalizeLabels(value) {
  const source = Array.isArray(value) ? value : asArray(asObject(value).nodes);
  return source.map(normalizeLabel).filter(Boolean);
}

function normalizeMilestone(value) {
  if (typeof value === "string") {
    const title = value.trim();
    return title ? { title } : null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const milestone = { ...value };
  if (typeof milestone.title !== "string") {
    milestone.title = typeof milestone.name === "string" ? milestone.name : "";
  }
  if (milestone.number !== undefined) milestone.number = positiveInt(milestone.number);
  const hasTitle = typeof milestone.title === "string" && milestone.title.length > 0;
  const hasNumber = typeof milestone.number === "number" && milestone.number > 0;
  return hasTitle || hasNumber ? milestone : null;
}

function normalizeAssociation(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  return text || null;
}

function normalizeNested(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : null;
}

function parseSlug(value) {
  const text = asString(value).trim();
  if (!text) return { owner: "", repo: "" };
  const parts = text.split("/");
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { owner: parts[0], repo: parts[1] };
  }
  return { owner: "", repo: text };
}

export function repoFromWorkspace(workspace) {
  const w = asObject(workspace);
  const slug = parseSlug(w.repo ?? w.name ?? "");
  const owner = asString(w.owner).trim() || slug.owner;
  const repo = slug.repo || asString(w.repo).trim();
  return {
    root: typeof w.root === "string" && w.root ? w.root : null,
    owner,
    repo,
    name: repo,
  };
}

function resolveRepo(data) {
  const d = asObject(data);
  const workspace = repoFromWorkspace(d.workspace);
  const subject = asObject(d.subject);
  const slug = parseSlug(subject.repo ?? d.repo ?? d.slug ?? "");
  const repo = workspace.repo || slug.repo;
  return {
    root: workspace.root ?? (typeof d.root === "string" && d.root ? d.root : null),
    owner: workspace.owner || slug.owner,
    repo,
    name: repo,
  };
}

function errorResult(data) {
  const d = asObject(data);
  if (d.ok !== false) return null;
  return {
    ok: false,
    error: asString(d.error) || "error",
    message: asString(d.message),
    repo: resolveRepo(d),
  };
}

function normalizeListItem(raw, kind) {
  const item = asObject(raw);
  const out = {
    ...item,
    number: positiveInt(item.number),
    title: asString(item.title),
    state: asString(item.state),
    stateReason: asNullableString(item.stateReason),
    url: asString(item.url),
    author: normalizeAuthor(item.author ?? item.user),
    labels: normalizeLabels(item.labels),
    assignees: normalizeUsers(item.assignees),
    milestone: normalizeMilestone(item.milestone),
    createdAt: normalizeDate(item.createdAt ?? item.created_at),
    updatedAt: normalizeDate(item.updatedAt ?? item.updated_at),
  };
  if (item.body !== undefined) out.body = asString(item.body);
  if (kind === "pr") {
    out.isDraft = Boolean(item.isDraft);
    out.headRefName = asString(item.headRefName);
    out.baseRefName = asString(item.baseRefName);
    out.reviewDecision = asNullableString(item.reviewDecision);
    out.mergeable = asNullableString(item.mergeable);
  } else if (item.isDraft !== undefined) {
    out.isDraft = Boolean(item.isDraft);
  }
  for (const key of ["additions", "deletions", "changedFiles"]) {
    if (item[key] !== undefined) out[key] = nonNegInt(item[key], 0);
  }
  return out;
}

function normalizeListItems(list, kind) {
  return asArray(list)
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .map((item) => normalizeListItem(item, kind));
}

export function normalizeIssueList(data) {
  const failed = errorResult(data);
  if (failed) return failed;
  const d = asObject(data);
  return {
    ok: true,
    repo: resolveRepo(d),
    items: normalizeListItems(d.items, "issue"),
  };
}

export function normalizePrList(data) {
  const failed = errorResult(data);
  if (failed) return failed;
  const d = asObject(data);
  return {
    ok: true,
    repo: resolveRepo(d),
    items: normalizeListItems(d.items, "pr"),
  };
}

const MARKER_GAP = "[\\s_\\-\\u200b-\\u200d\\ufeff]*";
const SOLVE_REPORT_MARKER = new RegExp(
  `<!--${MARKER_GAP}flints${MARKER_GAP}:${MARKER_GAP}solve${MARKER_GAP}report${MARKER_GAP}-->`,
  "i",
);
const SOLVE_REPORT_MARKER_ALL = new RegExp(
  `<!--${MARKER_GAP}flints${MARKER_GAP}:${MARKER_GAP}solve${MARKER_GAP}report${MARKER_GAP}-->`,
  "gi",
);

export function isSolverReportBody(body) {
  if (typeof body !== "string" || !body) return false;
  if (SOLVE_REPORT_MARKER.test(body)) return true;
  return /##\s*why it happens/i.test(body) && /##\s*verification/i.test(body);
}

export function cleanReportBody(body) {
  SOLVE_REPORT_MARKER_ALL.lastIndex = 0;
  return asString(body).replace(SOLVE_REPORT_MARKER_ALL, "").trim();
}

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function maintainerLogins(options) {
  const opts = asObject(options);
  const raw = opts.maintainers ?? opts.trustedAuthors ?? opts.trustedLogins;
  return new Set(
    asArray(raw)
      .map((value) => loginOf(value).toLowerCase())
      .filter(Boolean),
  );
}

function isTrustedAuthor(comment, maintainers) {
  const association = normalizeAssociation(comment.authorAssociation);
  if (association && TRUSTED_ASSOCIATIONS.has(association)) return true;
  const login = loginOf(comment.author).toLowerCase();
  return Boolean(login && maintainers.has(login));
}

function makeReport(item, source, maintainers) {
  const c = asObject(item);
  const author = normalizeUser(c.author ?? c.user);
  const association = normalizeAssociation(c.authorAssociation ?? c.author_association);
  return {
    body: cleanReportBody(c.body),
    author: { login: author ? author.login : null },
    createdAt: normalizeDate(c.createdAt ?? c.created_at ?? c.submittedAt ?? c.submitted_at),
    url: asString(c.url ?? c.html_url),
    source,
    sourceId: c.id ?? null,
    authorAssociation: association,
    verified: isTrustedAuthor({ author, authorAssociation: association }, maintainers),
  };
}

function pickLatest(reports) {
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

function pickLatestReport(reports) {
  const list = reports.filter(Boolean);
  if (!list.length) return null;
  const verified = list.filter((report) => report.verified);
  return pickLatest(verified.length ? verified : list);
}

function normalizeRelation(item) {
  const r = asObject(item);
  return {
    type: asString(r.type).trim(),
    source: asString(r.source).trim(),
  };
}

function dedupeRelations(list) {
  const seen = new Set();
  const out = [];
  for (const relation of list) {
    const key = `${relation.type}\u0000${relation.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(relation);
  }
  return out;
}

function isNonEmpty(value) {
  if (value === "" || value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function mergeRef(target, source) {
  if (target.kind !== "pr" && source.kind === "pr") target.kind = "pr";
  for (const key of Object.keys(source)) {
    if (key === "relations") {
      target.relations = dedupeRelations([...target.relations, ...source.relations]);
      continue;
    }
    if (key === "labels") {
      const names = new Set(target.labels.map((label) => label.name));
      for (const label of source.labels) {
        if (names.has(label.name)) continue;
        names.add(label.name);
        target.labels.push(label);
      }
      continue;
    }
    if (!isNonEmpty(target[key]) && isNonEmpty(source[key])) target[key] = source[key];
  }
}

export function normalizeReferences(list) {
  const out = [];
  const seen = new Map();
  for (const raw of asArray(list)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = asObject(raw);
    const number = positiveInt(r.number);
    if (number === null) continue;
    const ref = {
      kind: r.kind === "pr" ? "pr" : "issue",
      repo: asString(r.repo).trim(),
      number,
      title: asString(r.title),
      url: asString(r.url),
      state: asString(r.state),
      stateReason: asNullableString(r.stateReason),
      labels: normalizeLabels(r.labels),
      relations: dedupeRelations(asArray(r.relations).map(normalizeRelation)),
      relation: asString(r.relation),
      source: asString(r.source),
    };
    if (r.isDraft !== undefined) ref.isDraft = Boolean(r.isDraft);
    if (r.author !== undefined) ref.author = loginOf(r.author) || null;
    if (r.updatedAt !== undefined) ref.updatedAt = normalizeDate(r.updatedAt);
    if (r.assignees !== undefined) ref.assignees = normalizeUsers(r.assignees);
    if (r.milestone !== undefined) ref.milestone = normalizeMilestone(r.milestone);
    for (const key of ["additions", "deletions", "changedFiles"]) {
      if (r[key] !== undefined) ref[key] = nonNegInt(r[key], 0);
    }
    for (const key of ["reviewDecision", "mergeable", "headRefName", "baseRefName"]) {
      if (r[key] !== undefined) ref[key] = asNullableString(r[key]);
    }
    const key = `${ref.repo.toLowerCase()}#${ref.number}`;
    const existing = seen.get(key);
    if (existing) {
      mergeRef(existing, ref);
      continue;
    }
    seen.set(key, ref);
    out.push(ref);
  }
  return out;
}

function normalizeComment(item) {
  const c = asObject(item);
  const author = normalizeUser(c.user ?? c.author) ?? { login: "" };
  return {
    id: c.id ?? null,
    author,
    body: asString(c.body),
    createdAt: normalizeDate(c.created_at ?? c.createdAt),
    updatedAt: normalizeDate(c.updated_at ?? c.updatedAt),
    url: asString(c.html_url ?? c.url),
    authorAssociation: normalizeAssociation(c.author_association ?? c.authorAssociation),
  };
}

function normalizeComments(list) {
  return asArray(list)
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .map(normalizeComment);
}

function normalizeReview(item) {
  const c = asObject(item);
  const author = normalizeUser(c.user ?? c.author) ?? { login: "" };
  return {
    id: c.id ?? null,
    author,
    state: asString(c.state),
    body: asString(c.body),
    submittedAt: normalizeDate(c.submitted_at ?? c.submittedAt),
    url: asString(c.html_url ?? c.url),
    authorAssociation: normalizeAssociation(c.author_association ?? c.authorAssociation),
  };
}

function normalizeReviews(list) {
  return asArray(list)
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .map(normalizeReview);
}

function normalizeTimeline(list) {
  return asArray(list)
    .filter((event) => event && typeof event === "object" && !Array.isArray(event))
    .map((event) => ({
      ...event,
      createdAt: normalizeDate(event.created_at ?? event.createdAt),
    }));
}

function normalizeThreadComment(raw) {
  const c = asObject(raw);
  return {
    ...c,
    id: c.id ?? null,
    author: normalizeUser(c.author ?? c.user) ?? { login: "" },
    body: asString(c.body),
    createdAt: normalizeDate(c.created_at ?? c.createdAt),
    updatedAt: normalizeDate(c.updated_at ?? c.updatedAt),
    url: asString(c.url ?? c.html_url),
    authorAssociation: normalizeAssociation(c.author_association ?? c.authorAssociation),
    diffHunk: asString(c.diffHunk),
    path: asString(c.path),
    line: nullableInt(c.line),
    originalLine: nullableInt(c.originalLine),
    commit: normalizeNested(c.commit),
    replyTo: normalizeNested(c.replyTo),
    pullRequestReview: normalizeNested(c.pullRequestReview),
  };
}

function normalizeThread(raw) {
  const t = asObject(raw);
  const rawComments = t.comments;
  let comments;
  if (Array.isArray(rawComments)) {
    comments = rawComments
      .filter((comment) => comment && typeof comment === "object" && !Array.isArray(comment))
      .map(normalizeThreadComment);
  } else {
    const container = asObject(rawComments);
    comments = {
      ...container,
      nodes: asArray(container.nodes)
        .filter((comment) => comment && typeof comment === "object" && !Array.isArray(comment))
        .map(normalizeThreadComment),
    };
  }
  return {
    ...t,
    id: t.id ?? null,
    isResolved: Boolean(t.isResolved),
    isOutdated: Boolean(t.isOutdated),
    path: asString(t.path),
    line: nullableInt(t.line),
    originalLine: nullableInt(t.originalLine),
    startLine: nullableInt(t.startLine),
    diffSide: asNullableString(t.diffSide),
    comments,
  };
}

function normalizeThreads(list) {
  return asArray(list)
    .filter((thread) => thread && typeof thread === "object" && !Array.isArray(thread))
    .map(normalizeThread);
}

function normalizeCheck(raw) {
  const c = asObject(raw);
  const out = {
    ...c,
    __typename: asString(c.__typename),
    name: asString(c.name),
    context: asString(c.context),
    status: asString(c.status),
    conclusion: asString(c.conclusion),
    state: asString(c.state),
    description: asString(c.description),
    detailsUrl: asString(c.detailsUrl),
    targetUrl: asString(c.targetUrl),
  };
  for (const key of ["startedAt", "completedAt", "createdAt"]) {
    if (c[key] !== undefined) out[key] = normalizeDate(c[key]);
  }
  return out;
}

function normalizeChecks(list) {
  return asArray(list)
    .filter((check) => check && typeof check === "object" && !Array.isArray(check))
    .map(normalizeCheck);
}

function normalizeLinkItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = asObject(raw);
  const out = {
    ...item,
    number: positiveInt(item.number),
    url: asString(item.url),
    title: typeof item.title === "string" ? item.title : "",
    repository: normalizeNested(item.repository),
  };
  if (item.state !== undefined) out.state = asString(item.state);
  if (item.stateReason !== undefined) out.stateReason = asNullableString(item.stateReason);
  if (item.isDraft !== undefined) out.isDraft = Boolean(item.isDraft);
  if (item.author !== undefined) out.author = loginOf(item.author) || null;
  if (item.labels !== undefined) out.labels = normalizeLabels(item.labels);
  return out;
}

function normalizeLinkList(value) {
  const source = Array.isArray(value) ? value : asArray(asObject(value).nodes);
  return source.map(normalizeLinkItem).filter(Boolean);
}

function normalizeLinks(value) {
  const links = asObject(value);
  return {
    ...links,
    closingIssues: normalizeLinkList(links.closingIssues),
    linkedPullRequests: normalizeLinkList(links.linkedPullRequests),
  };
}

function normalizeFile(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const f = asObject(raw);
  const out = {
    ...f,
    filename: asString(f.filename ?? f.name),
    status: asString(f.status),
    additions: nonNegInt(f.additions, 0),
    deletions: nonNegInt(f.deletions, 0),
    patch: typeof f.patch === "string" ? f.patch : null,
  };
  if (f.changes !== undefined) out.changes = nonNegInt(f.changes, 0);
  return out;
}

function splitMessage(message) {
  const lines = asString(message).split("\n");
  return {
    headline: (lines[0] || "").trim(),
    body: lines.slice(1).join("\n").trim(),
  };
}

function normalizeCommitAuthor(value) {
  if (typeof value === "string") {
    const login = value.trim();
    return login ? { login, name: login } : null;
  }
  const a = asObject(value);
  const login = loginOf(a) || null;
  const name = typeof a.name === "string" && a.name.trim() ? a.name : login;
  if (!login && !name) return null;
  return { ...a, login, name };
}

function normalizeCommit(item) {
  const c = asObject(item);
  const commit = asObject(c.commit);
  const author = asObject(commit.author);
  const committer = asObject(commit.committer);
  const message = asString(commit.message ?? c.message);
  const { headline, body } = splitMessage(message);
  const restLogin = loginOf(c.author) || null;
  let authors = [];
  if (Array.isArray(c.authors) && c.authors.length) {
    authors = c.authors.map(normalizeCommitAuthor).filter(Boolean);
  }
  if (authors.length === 0) {
    const name =
      typeof author.name === "string" && author.name.trim() ? author.name : restLogin || null;
    authors = [{ login: restLogin, name }];
  }
  return {
    ...c,
    oid: asString(c.oid ?? c.sha),
    messageHeadline: asString(c.messageHeadline) || headline,
    messageBody: asString(c.messageBody) || body,
    authors,
    committedDate:
      normalizeDate(c.committedDate) ??
      normalizeDate(committer.date) ??
      normalizeDate(author.date),
    authoredDate: normalizeDate(c.authoredDate) ?? normalizeDate(author.date),
    url: asNullableString(c.url ?? c.html_url),
  };
}

function normalizeCommits(list) {
  return asArray(list)
    .filter((commit) => commit && typeof commit === "object" && !Array.isArray(commit))
    .map(normalizeCommit);
}

function normalizeIssue(raw, subject) {
  const issue = asObject(raw);
  const s = asObject(subject);
  return {
    ...issue,
    number: positiveInt(issue.number ?? s.number),
    title: asString(issue.title ?? s.title),
    body: asString(issue.body),
    state: asString(issue.state ?? s.state),
    stateReason: asNullableString(issue.stateReason ?? s.stateReason),
    url: asString(issue.url ?? s.url),
    author: normalizeAuthor(issue.author ?? issue.user ?? s.author),
    labels: normalizeLabels(issue.labels ?? s.labels),
    assignees: normalizeUsers(issue.assignees ?? s.assignees),
    milestone: normalizeMilestone(issue.milestone ?? s.milestone),
    createdAt: normalizeDate(issue.createdAt ?? issue.created_at ?? s.createdAt),
    updatedAt: normalizeDate(issue.updatedAt ?? issue.updated_at ?? s.updatedAt),
    closedByPullRequestsReferences: asArray(issue.closedByPullRequestsReferences)
      .map(normalizeLinkItem)
      .filter(Boolean),
  };
}

export function normalizeIssueDetail(data, options = {}) {
  const failed = errorResult(data);
  if (failed) return failed;
  const d = asObject(data);
  const conversation = asObject(d.conversation);
  const maintainers = maintainerLogins(options);
  const comments = normalizeComments(conversation.comments);
  const reports = [];
  for (const comment of comments) {
    if (isSolverReportBody(comment.body)) reports.push(makeReport(comment, "comment", maintainers));
  }
  return {
    ok: true,
    repo: resolveRepo(d),
    issue: d.issue == null ? null : normalizeIssue(d.issue, d.subject),
    comments,
    references: normalizeReferences(d.references),
    links: normalizeLinks(d.links),
    timeline: normalizeTimeline(conversation.timeline),
    report: pickLatestReport(reports),
    reports,
  };
}

export function normalizePrDetail(data, options = {}) {
  const failed = errorResult(data);
  if (failed) return failed;
  const d = asObject(data);
  const subject = asObject(d.subject);
  const maintainer = asObject(d.maintainer);
  const conversation = asObject(d.conversation);
  const maintainers = maintainerLogins(options);
  const files = asArray(d.files).map(normalizeFile).filter(Boolean);
  const comments = normalizeComments(conversation.comments);
  const reviews = normalizeReviews(conversation.reviews);
  const reports = [];
  for (const comment of comments) {
    if (isSolverReportBody(comment.body)) reports.push(makeReport(comment, "comment", maintainers));
  }
  for (const review of reviews) {
    if (isSolverReportBody(review.body)) reports.push(makeReport(review, "review", maintainers));
  }
  const rawChangedFiles = toFiniteNumber(maintainer.changedFiles);
  const changedFiles =
    Number.isInteger(rawChangedFiles) && rawChangedFiles >= 0 ? rawChangedFiles : files.length;
  const pr = {
    ...subject,
    ...maintainer,
    number: positiveInt(subject.number),
    title: asString(subject.title),
    body: asString(subject.body),
    state: asString(subject.state),
    stateReason: asNullableString(subject.stateReason ?? maintainer.stateReason),
    isDraft: Boolean(subject.isDraft),
    url: asString(subject.url),
    createdAt: normalizeDate(subject.createdAt),
    updatedAt: normalizeDate(subject.updatedAt),
    author: normalizeAuthor(subject.author),
    authorAssociation: normalizeAssociation(
      subject.authorAssociation ?? maintainer.authorAssociation ?? d.authorAssociation,
    ),
    labels: normalizeLabels(subject.labels ?? maintainer.labels),
    assignees: normalizeUsers(subject.assignees ?? maintainer.assignees),
    milestone: normalizeMilestone(subject.milestone ?? maintainer.milestone),
    headRefName: asString(maintainer.headRefName),
    baseRefName: asString(maintainer.baseRefName),
    headRefOid: asNullableString(maintainer.headRefOid),
    baseRefOid: asNullableString(maintainer.baseRefOid),
    additions: nonNegInt(maintainer.additions, 0),
    deletions: nonNegInt(maintainer.deletions, 0),
    changedFiles,
    reviewDecision: asNullableString(maintainer.reviewDecision),
    mergeable: asNullableString(maintainer.mergeable),
    mergeStateStatus: asNullableString(maintainer.mergeStateStatus),
    comments,
    reviews,
    commits: normalizeCommits(d.commits),
    threads: normalizeThreads(d.threads),
    checks: normalizeChecks(d.checks),
    links: normalizeLinks(d.links),
  };
  return {
    ok: true,
    repo: resolveRepo(d),
    pr,
    files,
    references: normalizeReferences(d.references),
    report: pickLatestReport(reports),
    reports,
  };
}

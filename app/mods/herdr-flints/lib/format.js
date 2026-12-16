function authorName(login) {
  return login ?? "ghost";
}

function shortDate(value) {
  return (value || "").slice(0, 10);
}

export function relativeTime(iso, now = Date.now()) {
  if (typeof iso !== "string" || !iso) return "";
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function labelNames(labels) {
  return (labels || [])
    .slice(0, 2)
    .map((label) => label.name)
    .join(", ");
}

export function issueMeta(item) {
  return [authorName(item.author?.login), shortDate(item.updatedAt), labelNames(item.labels)]
    .filter(Boolean)
    .join(" · ");
}

export function detailMeta(issue) {
  return [authorName(issue.author?.login), issue.state, shortDate(issue.updatedAt)]
    .filter(Boolean)
    .join(" · ");
}

export function issueHeading(issue) {
  return issue ? `#${issue.number} ${issue.title}` : "Issue";
}

export function issueTitle(item) {
  return `#${item.number} ${item.title}`;
}

export function issueBody(issue) {
  return issue.body || "(no description)";
}

export function prTitle(pr) {
  const title = pr?.title ?? "";
  if (pr?.number == null) return title || "Pull request";
  return `#${pr.number} ${title}`.trim();
}

export function prMeta(pr) {
  const head = pr?.headRefName;
  const base = pr?.baseRefName;
  const branches = head && base ? `${head} → ${base}` : "";
  return [pr?.isDraft ? "Draft" : "", pr?.author?.login, relativeTime(pr?.updatedAt), branches]
    .filter(Boolean)
    .join(" · ");
}

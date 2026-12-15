function authorName(login) {
  return login ?? "ghost";
}

function shortDate(value) {
  return (value || "").slice(0, 10);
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

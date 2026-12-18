function authorName(login) {
  if (login && typeof login === "object") return authorName(login.login);
  if (typeof login === "string" && login.trim()) return login.trim();
  return "ghost";
}

function shortDate(value) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text) return "";
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return "";
  return text.length >= 10 ? text.slice(0, 10) : new Date(time).toISOString().slice(0, 10);
}

function nowMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export function relativeTime(iso, now = Date.now()) {
  let then;
  if (iso instanceof Date) then = iso.getTime();
  else if (typeof iso === "string" && iso.trim()) then = Date.parse(iso);
  else return "";
  if (!Number.isFinite(then)) return "";
  const current = nowMs(now);
  const seconds = Math.floor((current - then) / 1000);
  if (!Number.isFinite(seconds) || seconds < 60) return "just now";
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

export function labelNames(labels, limit = 2) {
  const max =
    typeof limit === "number" && Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 2;
  if (max === 0) return "";
  const source = Array.isArray(labels)
    ? labels
    : Array.isArray(labels?.nodes)
      ? labels.nodes
      : [];
  const names = [];
  for (const label of source) {
    const raw = typeof label === "string" ? label : label && typeof label === "object" ? label.name : "";
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name) continue;
    names.push(name);
    if (names.length >= max) break;
  }
  return names.join(", ");
}

export function issueMeta(item) {
  const it = item && typeof item === "object" ? item : {};
  const author = authorName(it.author?.login ?? it.author);
  return [author, shortDate(it.updatedAt), labelNames(it.labels)].filter(Boolean).join(" · ");
}

function displayNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return "";
}

export function issueTitle(item) {
  const it = item && typeof item === "object" ? item : {};
  const number = displayNumber(it.number);
  const title = typeof it.title === "string" ? it.title.trim() : "";
  if (!number) return title || "Issue";
  return title ? `#${number} ${title}` : `#${number}`;
}

export function prTitle(pr) {
  const item = pr && typeof pr === "object" ? pr : {};
  const title = typeof item.title === "string" ? item.title.trim() : "";
  const number = displayNumber(item.number);
  if (!number) return title || "Pull request";
  return title ? `#${number} ${title}` : `#${number}`;
}

export function prMeta(pr) {
  const item = pr && typeof pr === "object" ? pr : {};
  const head = typeof item.headRefName === "string" ? item.headRefName.trim() : "";
  const base = typeof item.baseRefName === "string" ? item.baseRefName.trim() : "";
  const branches = head && base ? `${head} → ${base}` : "";
  const rawLogin = item.author && typeof item.author === "object" ? item.author.login : item.author;
  const author = typeof rawLogin === "string" && rawLogin.trim() ? rawLogin.trim() : "";
  return [item.isDraft ? "Draft" : "", author, relativeTime(item.updatedAt), branches]
    .filter(Boolean)
    .join(" · ");
}

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { tokens } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function safeUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\//i.test(url) ? url : "";
}

function commitAuthorFields(commit) {
  const c = asObject(commit);
  const authors = Array.isArray(c.authors)
    ? c.authors
    : c.author
      ? [c.author]
      : [];
  const first = asObject(authors[0]);
  const author = typeof c.author === "string" ? { login: c.author } : asObject(c.author);
  const committer = asObject(c.committer);
  const login =
    first.login ||
    author.login ||
    first.name ||
    author.name ||
    committer.login ||
    committer.name ||
    "ghost";
  return { login: text(login, "ghost") };
}

function commitHeadline(commit) {
  const c = asObject(commit);
  const headline = text(c.messageHeadline || c.message_headline);
  if (headline) return headline;
  const body = text(c.messageBody || c.message_body || c.message);
  return body.split("\n")[0] || "(no message)";
}

function commitUrl(commit, state) {
  const c = asObject(commit);
  const direct = safeUrl(c.url || c.html_url);
  if (direct) return direct;
  const oid = text(c.oid || c.sha);
  if (!oid) return null;
  const repo = asObject(state && state.repo);
  let owner = text(repo.owner);
  let name = text(repo.repo || repo.name);
  if ((!owner || !name) && state && state.pr && state.pr.url) {
    const m = String(state.pr.url).match(/github\.com\/([^/]+)\/([^/]+)\/pull\//);
    if (m) {
      owner = owner || m[1];
      name = name || m[2];
    }
  }
  if (!owner || !name) return null;
  return `https://github.com/${owner}/${name}/commit/${oid}`;
}

function commitRow(theme, actions, commit, state, index) {
  const c = tokens(theme);
  const item = asObject(commit);
  const { login } = commitAuthorFields(item);
  const headline = commitHeadline(item);
  const date = item.committedDate || item.authoredDate;
  const shortOid = text(item.oid || item.sha).slice(0, 7);
  const url = commitUrl(item, state);
  const when = relativeTime(date);
  const clickable = Boolean(url) && actions && typeof actions.openUrl === "function";

  const middle = v_flex()
    .flex_1()
    .min_w(0)
    .gap(3)
    .child(
      div()
        .text_size(12.5)
        .font_semibold()
        .text_color(c.fg)
        .line_height(1.35)
        .min_w(0)
        .truncate()
        .child(headline),
    )
    .child(
      h_flex()
        .items_center()
        .gap(3)
        .child(div().text_size(11.5).text_color(c.muted).child(login))
        .child(
          div()
            .text_size(11.5)
            .text_color(c.muted)
            .child(when ? ` committed ${when}` : " committed"),
        ),
    );

  let row = h_flex()
    .w_full()
    .items_center()
    .gap(10)
    .px(14)
    .py(9)
    .child(
      h_flex()
        .w(24)
        .h(24)
        .rounded(12)
        .bg(c.badgeBg)
        .border_1()
        .border_color(c.borderMuted)
        .items_center()
        .justify_center()
        .flex_none()
        .child(icon("git-commit", 13, c.muted)),
    )
    .child(middle)
    .child(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(c.dim)
        .flex_none()
        .child(shortOid),
    );

  if (clickable) {
    row = row
      .id(`pr-commit-${shortOid || "commit"}-${index}`)
      .cursor_pointer()
      .hover((s) => s.bg(c.subtle))
      .focus((s) => s.bg(c.subtle))
      .role("link")
      .accessibility_label("Open commit " + (shortOid || "unknown") + " on GitHub")
      .on_click((_e, cx) => actions.openUrl(url, cx));
  }

  const parts = [row];
  if (index > 0) parts.unshift(div().h(1).bg(c.borderMuted));
  return parts;
}

export function renderCommitsTab({ theme, state, actions }) {
  const c = tokens(theme);
  const commits = Array.isArray(state?.pr?.commits) ? state.pr.commits : [];
  const root = v_flex()
    .id("pr-tab-commits")
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .py(14)
    .gap(10)
    .role("region")
    .accessibility_label("Commits");

  if (commits.length === 0) {
    return root.child(div().text_size(12.5).text_color(c.muted).child("No commits."));
  }

  const rows = [];
  commits.forEach((commit, index) => {
    rows.push(...commitRow(theme, actions, commit, state, index));
  });

  return root.child(
    v_flex()
      .border_1()
      .border_color(c.borderMuted)
      .rounded(6)
      .bg(c.bg)
      .overflow_hidden()
      .children(rows),
  );
}

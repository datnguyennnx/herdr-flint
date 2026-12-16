import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { GH } from "../lib/github.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";

function commitAuthorFields(commit) {
  const authors = Array.isArray(commit.authors)
    ? commit.authors
    : commit.author
      ? [commit.author]
      : [];
  const first = authors[0] || {};
  const login =
    first.login ||
    commit.author?.login ||
    first.name ||
    commit.author?.name ||
    commit.committer?.login ||
    commit.committer?.name ||
    "ghost";
  return { login };
}

function commitHeadline(commit) {
  return (
    commit.messageHeadline ||
    String(commit.messageBody || "").split("\n")[0] ||
    "(no message)"
  );
}

function commitUrl(commit, state) {
  if (commit && commit.url) return commit.url;
  const oid = commit && commit.oid;
  if (!oid) return null;
  let owner = state && state.repo && state.repo.owner;
  let repo = state && state.repo && (state.repo.repo || state.repo.name);
  if ((!owner || !repo) && state && state.pr && state.pr.url) {
    const m = String(state.pr.url).match(/github\.com\/([^/]+)\/([^/]+)\/pull\//);
    if (m) {
      owner = owner || m[1];
      repo = repo || m[2];
    }
  }
  if (!owner || !repo) return null;
  return `https://github.com/${owner}/${repo}/commit/${oid}`;
}

function commitRow(theme, actions, commit, state, index) {
  const { login } = commitAuthorFields(commit);
  const headline = commitHeadline(commit);
  const date = commit.committedDate || commit.authoredDate;
  const shortOid = String(commit.oid || "").slice(0, 7);
  const url = commitUrl(commit, state);
  const when = relativeTime(date);
  const clickable = Boolean(url) && typeof actions.openUrl === "function";

  const middle = v_flex()
    .flex_1()
    .min_w(0)
    .gap(3)
    .child(
      div()
        .text_size(12.5)
        .font_semibold()
        .text_color(GH.fgDefault)
        .line_height(1.35)
        .min_w(0)
        .child(headline),
    )
    .child(
      h_flex()
        .items_center()
        .gap(3)
        .child(div().text_size(11.5).text_color(GH.fgMuted).child(login))
        .child(
          div()
            .text_size(11.5)
            .text_color(GH.fgMuted)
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
        .bg(GH.timelineBadgeBg)
        .border_1()
        .border_color(GH.borderMuted)
        .items_center()
        .justify_center()
        .flex_none()
        .child(icon("git-commit", 13, GH.fgMuted)),
    )
    .child(middle)
    .child(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(GH.fgSubtle)
        .flex_none()
        .child(shortOid),
    );

  if (clickable) {
    row = row
      .id("pr-commit-" + shortOid)
      .cursor_pointer()
      .hover((s) => s.bg(GH.canvasSubtle))
      .accessibility_label("Open commit " + shortOid + " on GitHub")
      .on_click((_e, cx) => actions.openUrl(url, cx));
  }

  const parts = [row];
  if (index > 0) parts.unshift(div().h(1).bg(GH.borderMuted));
  return parts;
}

export function renderCommitsTab({ theme, state, actions }) {
  const commits = Array.isArray(state.pr?.commits) ? state.pr.commits : [];
  const root = v_flex()
    .id("pr-tab-commits")
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .py(14)
    .gap(10);

  if (commits.length === 0) {
    return root.child(
      div().text_size(12.5).text_color(GH.fgMuted).child("No commits."),
    );
  }

  const rows = [];
  commits.forEach((commit, index) => {
    rows.push(...commitRow(theme, actions, commit, state, index));
  });

  return root.child(
    v_flex()
      .border_1()
      .border_color(GH.borderMuted)
      .rounded(6)
      .bg(GH.canvasDefault)
      .overflow_hidden()
      .children(rows),
  );
}

import { div } from "gpui-kit";
import { v_flex, h_flex, EditorState } from "gpui-base";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
import { GH } from "../lib/github.js";
import { icon, avatar } from "../lib/github-ui.js";
import { renderCommitsTab } from "./pr_commits.js";
import { renderFilesTab } from "./pr_files.js";
import { solveButton, solveMenu, solveStatus } from "../features/solve/ui.js";
import { relatedSection } from "./related.js";
import { solverReportCard } from "./solver_report.js";

function syntaxFor(t) {
  return {
    keyword: t.ansi5,
    string: t.ansi2,
    comment: t.dim,
    function: t.ansi4,
    type: t.ansi3,
    number: t.ansi1,
    constant: t.ansi6,
  };
}

function prepareBlocks(t, text) {
  const blocks = splitMarkdown(text || "");
  const codeStates = [];
  for (const block of blocks) {
    if (block.type !== "code") continue;
    codeStates.push(
      EditorState.new({
        language: block.language ?? languageFor(block.lang),
        value: block.value,
        readonly: true,
        syntax: syntaxFor(t),
      }),
    );
  }
  return { blocks, codeStates };
}

function reviewState(review) {
  return String(review?.state || "").toUpperCase();
}

function timelineEntries(pr) {
  const entries = [];
  let order = 0;
  for (const commit of pr.commits || []) {
    entries.push({
      type: "commit",
      at: commit.committedDate || commit.authoredDate || "",
      item: commit,
      order: order++,
    });
  }
  for (const comment of pr.comments || []) {
    entries.push({
      type: "comment",
      at: comment.createdAt || "",
      item: comment,
      order: order++,
    });
  }
  for (const review of pr.reviews || []) {
    if (reviewState(review) === "PENDING") continue;
    entries.push({
      type: "review",
      at: review.submittedAt || "",
      item: review,
      order: order++,
    });
  }
  entries.sort((a, b) => {
    const ta = Date.parse(a.at);
    const tb = Date.parse(b.at);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
    const sa = String(a.at || "");
    const sb = String(b.at || "");
    if (sa !== sb) return sa < sb ? -1 : 1;
    return a.order - b.order;
  });
  return entries;
}

export function preparePrDetail(t, pr, files) {
  const body = prepareBlocks(t, pr.body || "");
  const timeline = timelineEntries(pr).map((entry) => {
    if (entry.type === "commit") {
      return { type: entry.type, at: entry.at, item: entry.item };
    }
    const content = prepareBlocks(t, entry.item.body || "");
    return {
      type: entry.type,
      at: entry.at,
      item: entry.item,
      blocks: content.blocks,
      codeStates: content.codeStates,
    };
  });
  return { bodyBlocks: body.blocks, bodyCodeStates: body.codeStates, timeline };
}

function labelColor(label) {
  const raw = String(label.color || "666666").replace(/^#/, "");
  const hex = raw.length === 3 ? raw.replace(/./g, (c) => c + c) : raw.padEnd(6, "0").slice(0, 6);
  return `#${hex}`;
}

function inkOn(hex) {
  const lin = (v) => {
    const n = v / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function labelPill(label) {
  const color = labelColor(label);
  return h_flex()
    .h(18)
    .px(7)
    .rounded(9)
    .items_center()
    .bg(color)
    .child(div().text_size(10).font_medium().text_color(inkOn(color)).child(label.name));
}

function statusInfo(pr) {
  const state = String(pr.state || "").toUpperCase();
  if (state === "MERGED") return { bg: GH.mergedBg, icon: "git-merge", label: "Merged" };
  if (state === "CLOSED") return { bg: GH.closedBg, icon: "x-circle", label: "Closed" };
  if (pr.isDraft) return { bg: GH.neutralBg, icon: "git-pull-request", label: "Draft" };
  return { bg: GH.openBg, icon: "git-pull-request", label: "Open" };
}

function statusPill(pr) {
  const info = statusInfo(pr);
  return h_flex()
    .h(24)
    .px(9)
    .gap(5)
    .rounded(12)
    .items_center()
    .flex_none()
    .bg(info.bg)
    .child(icon(info.icon, 12, GH.fgOnEmphasis))
    .child(div().text_size(11.5).font_semibold().text_color(GH.fgOnEmphasis).child(info.label));
}

function authorLink(login, actions, id, size) {
  return div()
    .id(id)
    .text_size(size || 12.5)
    .font_semibold()
    .text_color(GH.fgDefault)
    .cursor_pointer()
    .hover((s) => s.text_color(GH.accentFg))
    .accessibility_label("Open " + login + " on GitHub")
    .on_click((_e, cx) => actions.openAuthor(login, cx))
    .child(login);
}

function branchPill(ref) {
  return div()
    .px(5)
    .py(0)
    .rounded(4)
    .bg(GH.accentMutedBg)
    .child(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(GH.accentFg)
        .child(ref),
    );
}

function titleRow(pr) {
  return h_flex()
    .items_start()
    .gap(8)
    .w_full()
    .children([
      statusPill(pr),
      div().text_size(13).text_color(GH.fgMuted).child(`#${pr.number}`),
      div()
        .id("pr-title")
        .text_size(19)
        .font_semibold()
        .line_height(1.25)
        .text_color(GH.fgDefault)
        .min_w(0)
        .flex_1()
        .child(pr.title || ""),
    ]);
}

function sublineRow(pr, actions) {
  const login = pr.author?.login || "ghost";
  const count = Array.isArray(pr.commits) ? pr.commits.length : 0;
  const children = [
    authorLink(login, actions, "pr-author-" + login, 12),
    div()
      .text_size(12)
      .text_color(GH.fgMuted)
      .child(` wants to merge ${count} commit${count === 1 ? "" : "s"} into`),
  ];
  const base = pr.baseRefName || "";
  const head = pr.headRefName || "";
  if (base) children.push(branchPill(base));
  if (head) {
    children.push(div().text_size(12).text_color(GH.fgMuted).child(" from "));
    children.push(branchPill(head));
  }
  return h_flex().items_center().gap(5).children(children);
}

function actionRow(t, pr, state, actions) {
  const labels = Array.isArray(pr.labels) ? pr.labels.slice(0, 4) : [];
  const labelSlots = labels.length > 0 ? labels.map((label) => labelPill(label)) : [div().flex_1()];
  const children = [
    h_flex().items_center().gap(5).flex_wrap().flex_1().min_w(0).children(labelSlots),
  ];
  const button = solveButton(t, state, actions, {
    label: "Solve with agent",
    gh: true,
    icon: "git-pull-request",
  });
  if (button) children.push(button);
  return h_flex().items_center().justify_between().gap(8).w_full().children(children);
}

function tabSpecs(pr, state) {
  const comments = Array.isArray(pr.comments) ? pr.comments.length : 0;
  const reviews = Array.isArray(pr.reviews)
    ? pr.reviews.filter((review) => reviewState(review) !== "PENDING").length
    : 0;
  const commits = Array.isArray(pr.commits) ? pr.commits.length : 0;
  const files = (Array.isArray(state.files) && state.files.length) || pr.changedFiles || 0;
  return [
    {
      key: "conversation",
      label: "Conversation",
      icon: "comment-discussion",
      count: comments + reviews,
    },
    { key: "commits", label: "Commits", icon: "git-commit", count: commits },
    { key: "files", label: "Files changed", icon: "file-diff", count: files },
  ];
}

function tabButton(spec, active, actions) {
  const color = active ? GH.fgDefault : GH.fgMuted;
  let label = div().text_size(12).text_color(color).child(spec.label);
  label = active ? label.font_semibold() : label.hover((s) => s.text_color(GH.fgDefault));
  let row = h_flex()
    .items_center()
    .gap(5)
    .child(icon(spec.icon, 13, color))
    .child(label);
  if (spec.count > 0) {
    row = row.child(div().text_size(11).text_color(GH.fgMuted).child(String(spec.count)));
  }
  return v_flex()
    .id("pr-tab-" + spec.key)
    .px(8)
    .pt(6)
    .cursor_pointer()
    .gap(5)
    .on_click((_e, cx) => actions.setPrTab(spec.key, cx))
    .child(row)
    .child(div().h(2).rounded(1).bg(active ? GH.tabUnderline : GH.canvasDefault));
}

function tabsRow(pr, state, actions) {
  const active = state.prTab || "conversation";
  const children = tabSpecs(pr, state).map((spec) => tabButton(spec, spec.key === active, actions));
  children.push(div().flex_1());
  children.push(
    h_flex()
      .items_center()
      .gap(8)
      .flex_none()
      .child(div().text_size(11).text_color(GH.successFg).child(`+${pr.additions || 0}`))
      .child(div().text_size(11).text_color(GH.dangerFg).child(`−${pr.deletions || 0}`)),
  );
  return h_flex().items_center().gap(2).children(children);
}

function headerNode(t, pr, state, actions) {
  const rows = [titleRow(pr), sublineRow(pr, actions), actionRow(t, pr, state, actions)];
  const menu = solveMenu(t, state, actions, { gh: true });
  if (menu) rows.push(menu);
  const status = solveStatus(t, state, { gh: true });
  if (status) rows.push(status);
  rows.push(tabsRow(pr, state, actions));
  return v_flex().flex_none().px(16).pt(12).gap(8).bg(GH.canvasDefault).children(rows);
}

function markdownNodes(t, blocks, codeStates, idPrefix) {
  let codeIndex = 0;
  const nodes = blocks.map((block, index) => {
    if (block.type === "code") {
      const state = codeStates?.[codeIndex];
      const element = codeElement(t, `${idPrefix}-code-${index}`, block.lang, state, block.lineCount);
      codeIndex += 1;
      return element;
    }
    return proseElement(t, `${idPrefix}-md-${index}`, block.text);
  });
  return v_flex().gap(8).children(nodes);
}

function authorBadge() {
  return h_flex()
    .h(16)
    .px(5)
    .rounded(8)
    .bg(GH.canvasInset)
    .border_1()
    .border_color(GH.borderMuted)
    .items_center()
    .child(div().text_size(9.5).text_color(GH.fgMuted).child("Author"));
}

function isThreadAuthor(item, pr) {
  const association = String(item.authorAssociation || "").toUpperCase();
  if (association === "OWNER" || association === "MEMBER" || association === "COLLABORATOR") return true;
  const login = item.author?.login;
  return Boolean(login && pr.author?.login && login === pr.author.login);
}

function cardShell(children) {
  return v_flex()
    .border_1()
    .border_color(GH.borderMuted)
    .rounded(6)
    .bg(GH.canvasDefault)
    .overflow_hidden()
    .children(children);
}

function cardHeader(pr, actions, item, verb, when, idPrefix) {
  const login = item.author?.login || "ghost";
  const action = " " + verb + (when ? " " + when : "");
  const children = [
    avatar(login, 22),
    authorLink(login, actions, idPrefix + "-author", 12),
    div().text_size(11.5).text_color(GH.fgMuted).child(action),
  ];
  if (isThreadAuthor(item, pr)) children.push(authorBadge());
  return h_flex().h(38).px(12).gap(8).items_center().bg(GH.canvasSubtle).children(children);
}

function descriptionCard(t, pr, state, actions) {
  const prepared = state.prepared || {};
  const blocks = prepared.bodyBlocks || [];
  const codeStates = prepared.bodyCodeStates || [];
  const idPrefix = `flints-pr-${pr.number}-body`;
  const when = relativeTime(pr.createdAt || pr.updatedAt);
  const headerRow = cardHeader(pr, actions, pr, "opened", when, idPrefix);
  const body =
    blocks.length === 0
      ? div().text_size(12).text_color(GH.fgMuted).child("(no description)")
      : markdownNodes(t, blocks, codeStates, idPrefix);
  return cardShell([headerRow, div().h(1).bg(GH.borderMuted), v_flex().p(14).gap(8).child(body)]);
}

function reviewVerb(review) {
  const value = reviewState(review);
  if (value === "APPROVED") return "approved";
  if (value === "CHANGES_REQUESTED") return "requested changes";
  return "reviewed";
}

function reviewEventVerb(review) {
  const value = reviewState(review);
  if (value === "APPROVED") return "approved these changes";
  if (value === "CHANGES_REQUESTED") return "requested changes";
  return "reviewed";
}

function timelineCard(t, pr, actions, entry, index) {
  const item = entry.item;
  const type = entry.type;
  const when = relativeTime(type === "review" ? item.submittedAt : item.createdAt);
  const verb = type === "review" ? reviewVerb(item.state) : "commented";
  const idPrefix = `flints-pr-${pr.number}-${type}-${index}`;
  const parts = [cardHeader(pr, actions, item, verb, when, idPrefix)];
  const blocks = Array.isArray(entry.blocks) ? entry.blocks : [];
  if (blocks.length > 0) {
    parts.push(div().h(1).bg(GH.borderMuted));
    parts.push(
      v_flex()
        .p(14)
        .gap(8)
        .child(markdownNodes(t, blocks, entry.codeStates || [], idPrefix)),
    );
  }
  return cardShell(parts);
}

function marker(iconName, color) {
  return h_flex()
    .w(24)
    .h(24)
    .rounded(12)
    .bg(GH.timelineBadgeBg)
    .border_1()
    .border_color(GH.borderMuted)
    .items_center()
    .justify_center()
    .flex_none()
    .child(icon(iconName, 13, color));
}

function commitAuthor(commit) {
  const first = Array.isArray(commit.authors) ? commit.authors[0] : null;
  const author = first || commit.author || commit.committer || null;
  return author?.login || author?.name || "";
}

function commitHeadline(commit) {
  if (commit.messageHeadline) return commit.messageHeadline;
  return String(commit.messageBody || "").split("\n")[0] || "(no message)";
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

function commitEvent(t, state, actions, commit) {
  const author = commitAuthor(commit);
  const shortOid = String(commit.oid || "").slice(0, 7);
  const url = commitUrl(commit, state);
  const clickable = Boolean(url) && typeof actions.openUrl === "function";
  let headline = div()
    .text_size(12)
    .text_color(GH.fgDefault)
    .min_w(0)
    .flex_1()
    .truncate()
    .child(commitHeadline(commit));
  if (clickable) headline = headline.underline();
  const content = [headline];
  if (shortOid) {
    content.push(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(GH.fgMuted)
        .flex_none()
        .child(shortOid),
    );
  }
  if (author) {
    content.unshift(
      div().text_size(11.5).text_color(GH.fgMuted).flex_none().child(author),
    );
  }
  let row = h_flex()
    .items_start()
    .gap(8)
    .w_full()
    .child(marker("git-commit", GH.fgMuted))
    .child(h_flex().flex_1().min_w(0).items_center().gap(8).py(4).children(content));
  if (clickable) {
    row = row
      .id("pr-tl-commit-" + shortOid)
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(GH.canvasSubtle))
      .accessibility_label("Open commit " + shortOid + " on GitHub")
      .on_click((_e, cx) => actions.openUrl(url, cx));
  }
  return row;
}

function reviewEvent(pr, actions, entry, index) {
  const item = entry.item;
  const stateName = reviewState(item);
  const login = item.author?.login || "ghost";
  const when = relativeTime(item.submittedAt);
  let iconName = "eye";
  let iconColor = GH.fgMuted;
  if (stateName === "APPROVED") {
    iconName = "check";
    iconColor = GH.successFg;
  } else if (stateName === "CHANGES_REQUESTED") {
    iconName = "x-circle";
    iconColor = GH.dangerFg;
  }
  const action = " " + reviewEventVerb(item) + (when ? " " + when : "");
  const idPrefix = `flints-pr-${pr.number}-review-${index}`;
  return h_flex()
    .items_start()
    .gap(8)
    .child(marker(iconName, iconColor))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(0)
        .py(4)
        .child(authorLink(login, actions, idPrefix + "-author", 12))
        .child(div().text_size(12).text_color(GH.fgMuted).child(action)),
    );
}

function timelineEvent(t, pr, state, actions, entry, index) {
  if (entry.type === "commit") return commitEvent(t, state, actions, entry.item);
  const blocks = Array.isArray(entry.blocks) ? entry.blocks : [];
  if (entry.type === "review" && blocks.length === 0) {
    return reviewEvent(pr, actions, entry, index);
  }
  return timelineCard(t, pr, actions, entry, index);
}

function conversationTab(t, pr, state, actions) {
  const prepared = state.prepared || {};
  const timeline = Array.isArray(prepared.timeline) ? prepared.timeline : [];
  const children = [];
  const report = solverReportCard(t, state.report, actions, { gh: true });
  if (report) children.push(report);
  children.push(descriptionCard(t, pr, state, actions));
  const related = relatedSection(t, state.references, actions, { gh: true });
  if (related) children.push(related);
  timeline.forEach((entry, index) => {
    children.push(timelineEvent(t, pr, state, actions, entry, index));
  });
  return v_flex()
    .id("pr-tab-conversation")
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .py(14)
    .gap(10)
    .children(children);
}

function retryButton(actions) {
  return div()
    .px(10)
    .py(4)
    .rounded(6)
    .bg(GH.canvasSubtle)
    .border_1()
    .border_color(GH.borderMuted)
    .text_size(12)
    .font_medium()
    .text_color(GH.fgDefault)
    .cursor_pointer()
    .hover((s) => s.bg(GH.timelineBadgeBg))
    .on_click((_e, cx) => actions.refresh(cx))
    .child("Retry");
}

export function renderPrDetail({ theme: t, state, actions }) {
  const root = v_flex().id("flints-pr-detail").size_full().bg(GH.canvasDefault);
  if (!state.pr) {
    if (state.error) {
      return [
        root.p(16).gap(8).children([
          div().text_size(12).text_color(GH.fgDefault).child(state.error),
          retryButton(actions),
        ]),
      ];
    }
    if (state.loading) {
      return [
        root
          .p(16)
          .child(div().text_size(12).text_color(GH.fgMuted).child("Loading pull request…")),
      ];
    }
    return [
      root
        .p(16)
        .child(div().text_size(12).text_color(GH.fgMuted).child("Pull request not available.")),
    ];
  }
  const pr = state.pr;
  const tab = state.prTab || "conversation";
  let content;
  if (tab === "commits") content = renderCommitsTab({ theme: t, state, actions });
  else if (tab === "files") content = renderFilesTab({ theme: t, state, actions });
  else content = conversationTab(t, pr, state, actions);
  return [
    root.children([headerNode(t, pr, state, actions), div().h(1).bg(GH.borderDefault), content]),
  ];
}

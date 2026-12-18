import { div } from "gpui-kit";
import { v_flex, h_flex, EditorState, TextView } from "gpui-base";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
import { tokens, labelColors, inkOn } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import { renderCommitsTab } from "./pr_commits.js";
import { renderFilesTab } from "./pr_files.js";
import { solveButton, solveMenu, solveStatus } from "../features/solve/ui.js";
import { relatedSection } from "./related.js";
import { solverReportCard } from "./solver_report.js";

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function num(value, fallback = 0) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\//i.test(url) ? url : "";
}

function loginOf(value) {
  if (typeof value === "string") return value;
  return text(asObject(value).login);
}

function syntaxFor(t) {
  const c = tokens(t);
  return {
    keyword: t?.ansi5 ?? c.merged,
    string: t?.ansi2 ?? c.success,
    comment: t?.dim ?? c.dim,
    function: t?.ansi4 ?? c.info,
    type: t?.ansi3 ?? c.warning,
    number: t?.ansi1 ?? c.danger,
    constant: t?.ansi6 ?? c.accent,
  };
}

function prepareBlocks(t, value) {
  const blocks = splitMarkdown(text(value));
  const codeStates = [];
  for (const block of blocks) {
    if (block.type !== "code") continue;
    const state = EditorState.new({
      language: block.language ?? languageFor(block.lang),
      value: block.value,
      readonly: true,
      syntax: syntaxFor(t),
    });
    if (state && typeof state.set_soft_wrap === "function") state.set_soft_wrap(false);
    codeStates.push(state);
  }
  return { blocks, codeStates };
}

function reviewState(review) {
  return text(review?.state).toUpperCase();
}

function timelineEntries(pr) {
  const safePr = asObject(pr);
  const entries = [];
  let order = 0;
  for (const commit of asArray(safePr.commits)) {
    if (!commit || typeof commit !== "object") continue;
    entries.push({
      type: "commit",
      at: commit.committedDate || commit.authoredDate || "",
      item: commit,
      order: order++,
    });
  }
  for (const comment of asArray(safePr.comments)) {
    if (!comment || typeof comment !== "object") continue;
    entries.push({
      type: "comment",
      at: comment.createdAt || "",
      item: comment,
      order: order++,
    });
  }
  for (const review of asArray(safePr.reviews)) {
    if (!review || typeof review !== "object") continue;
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
  const safePr = asObject(pr);
  const body = prepareBlocks(t, safePr.body || "");
  const timeline = timelineEntries(safePr).map((entry) => {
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

function copyButton(t, label, value, id) {
  if (!value) return null;
  const c = tokens(t);
  return h_flex()
    .id(id)
    .h(20)
    .px(6)
    .rounded(4)
    .items_center()
    .gap(4)
    .cursor_pointer()
    .hover((s) => s.bg(c.hover))
    .focus((s) => s.bg(c.hover))
    .role("button")
    .accessibility_label(label)
    .on_click((_e, cx) => {
      if (cx && typeof cx.write_to_clipboard === "function") cx.write_to_clipboard(value);
    })
    .child(icon("copy", 11, c.muted));
}

function codeBlock(t, id, block, state) {
  const c = tokens(t);
  const lineCount = Math.max(1, num(block.lineCount, 1));
  const lang = text(block.lang || block.language, "text");
  const copy = copyButton(t, `Copy ${lang} code block`, text(block.value), `${id}-copy`);
  const header = h_flex()
    .px(10)
    .pt(6)
    .gap(6)
    .items_center()
    .child(div().text_size(10.5).text_color(c.muted).child(lang))
    .child(div().text_size(10).text_color(c.dim).child(`${lineCount} line${lineCount === 1 ? "" : "s"}`))
    .when(lineCount > 14, (el) => el.child(div().text_size(10).text_color(c.dim).child("· capped view, scroll or copy")))
    .child(div().flex_1())
    .when(Boolean(copy), (el) => el.child(copy));
  return v_flex().gap(2).child(header).child(codeElement(t, id, block.lang, state, block.lineCount));
}

function labelPill(label, t) {
  const item = asObject(label);
  const { bg, fg } = labelColors(typeof label === "string" ? label : item, t);
  return h_flex()
    .h(18)
    .px(7)
    .rounded(9)
    .items_center()
    .bg(bg)
    .child(
      div()
        .text_size(10)
        .font_medium()
        .text_color(fg)
        .child(typeof label === "string" ? label : text(item.name, "label")),
    );
}

function stateReasonLabel(pr) {
  const reason = text(pr.stateReason || pr.state_reason).toUpperCase();
  if (reason === "NOT_PLANNED") return "Closed as not planned";
  if (reason === "COMPLETED") return "Closed as completed";
  return "";
}

function statusInfo(pr, t) {
  const c = tokens(t);
  const state = text(pr.state).toUpperCase();
  if (state === "MERGED") return { bg: c.merged, icon: "git-merge", label: "Merged" };
  if (state === "CLOSED") return { bg: c.danger, icon: "x-circle", label: stateReasonLabel(pr) || "Closed" };
  if (pr.isDraft) return { bg: c.neutral, icon: "git-pull-request", label: "Draft" };
  return { bg: c.success, icon: "git-pull-request", label: "Open" };
}

function statusPill(pr, t) {
  const info = statusInfo(pr, t);
  const fg = inkOn(info.bg);
  return h_flex()
    .h(24)
    .px(9)
    .gap(5)
    .rounded(12)
    .items_center()
    .flex_none()
    .bg(info.bg)
    .child(icon(info.icon, 12, fg))
    .child(div().text_size(11.5).font_semibold().text_color(fg).child(info.label));
}

function authorLink(t, login, actions, id, size) {
  return div()
    .id(id)
    .text_size(size || 12.5)
    .font_semibold()
    .text_color(t.foreground)
    .cursor_pointer()
    .hover((s) => s.text_color(t.accent))
    .focus((s) => s.text_color(t.accent))
    .role("link")
    .accessibility_label("Open " + login + " on GitHub")
    .on_click((_e, cx) => {
      if (actions && typeof actions.openAuthor === "function") actions.openAuthor(login, cx);
    })
    .child(login);
}

function branchPill(t, ref) {
  const c = tokens(t);
  return div()
    .px(5)
    .py(0)
    .rounded(4)
    .bg(c.accentBg)
    .child(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(c.accent)
        .child(ref),
    );
}

function titleRow(pr, t) {
  const c = tokens(t);
  return h_flex()
    .items_start()
    .gap(8)
    .w_full()
    .children([
      statusPill(pr, t),
      div().text_size(13).text_color(c.muted).child(`#${pr.number ?? "?"}`),
      div()
        .id("pr-title")
        .text_size(19)
        .font_semibold()
        .line_height(1.25)
        .text_color(c.fg)
        .min_w(0)
        .flex_1()
        .child(text(pr.title, "")),
    ]);
}

function mergeWording(pr, count) {
  const state = text(pr.state).toUpperCase();
  const mergeable = text(pr.mergeable).toUpperCase();
  const commits = `${count} commit${count === 1 ? "" : "s"}`;
  if (state === "MERGED") return `merged ${commits} into`;
  if (state === "CLOSED") return `closed with ${commits} targeting`;
  if (pr.isDraft) return `draft with ${commits} targeting`;
  if (mergeable === "CONFLICTING") return `has ${commits} with merge conflicts into`;
  if (mergeable === "MERGEABLE") return `wants to merge ${commits} into`;
  return `${commits} into`;
}

function sublineRow(pr, actions, t) {
  const c = tokens(t);
  const login = loginOf(pr.author) || "ghost";
  const count = asArray(pr.commits).length;
  const children = [
    authorLink(t, login, actions, "pr-author-" + login, 12),
    div()
      .text_size(12)
      .text_color(c.muted)
      .child(" " + mergeWording(pr, count)),
  ];
  const base = text(pr.baseRefName);
  const head = text(pr.headRefName);
  if (base) children.push(branchPill(t, base));
  if (head) {
    children.push(div().text_size(12).text_color(c.muted).child(" from "));
    children.push(branchPill(t, head));
  }
  return h_flex().items_center().gap(5).flex_wrap().children(children);
}

function checkBucket(token) {
  const value = text(token).toUpperCase();
  if (value === "SUCCESS" || value === "PASS" || value === "PASSED") return "pass";
  if (
    value === "FAILURE" ||
    value === "FAIL" ||
    value === "FAILED" ||
    value === "ERROR" ||
    value === "TIMED_OUT" ||
    value === "ACTION_REQUIRED" ||
    value === "STARTUP_FAILURE"
  ) {
    return "fail";
  }
  if (
    value === "PENDING" ||
    value === "EXPECTED" ||
    value === "IN_PROGRESS" ||
    value === "QUEUED" ||
    value === "WAITING" ||
    value === "REQUESTED"
  ) {
    return "pending";
  }
  return "other";
}

function checksFor(pr, state) {
  const direct = asArray(pr?.checks);
  if (direct.length) return direct;
  const fromState = asArray(state?.checks);
  if (fromState.length) return fromState;
  const rollup = asObject(pr?.statusCheckRollup);
  return asArray(asObject(rollup.contexts).nodes);
}

function normalizeCheck(raw) {
  const check = asObject(raw);
  const token = text(check.conclusion || check.state || check.status).toUpperCase();
  const bucket = checkBucket(token);
  return {
    name: text(check.name || check.context, "check"),
    bucket,
    status: token ? token.replace(/_/g, " ").toLowerCase() : bucket,
    url: safeUrl(check.detailsUrl || check.targetUrl || check.url),
  };
}

function checksRow(pr, state, actions, t) {
  const items = checksFor(pr, state).map(normalizeCheck);
  if (items.length === 0) return null;
  const c = tokens(t);
  const counts = { pass: 0, fail: 0, pending: 0, other: 0 };
  for (const item of items) counts[item.bucket] += 1;
  const parts = [div().text_size(11).text_color(c.muted).child("Checks")];
  const specs = [
    ["pass", "passed", c.success],
    ["fail", "failed", c.danger],
    ["pending", "pending", c.warning],
    ["other", "other", c.muted],
  ];
  for (const [key, label, color] of specs) {
    if (counts[key] === 0) continue;
    parts.push(
      h_flex()
        .items_center()
        .gap(4)
        .child(div().w(6).h(6).rounded(3).bg(color))
        .child(div().text_size(11).text_color(color).child(`${counts[key]} ${label}`)),
    );
  }
  const notable = items.filter((item) => item.bucket === "fail" || item.bucket === "pending").slice(0, 3);
  for (const item of notable) {
    const color = item.bucket === "fail" ? c.danger : c.warning;
    const clickable = Boolean(item.url) && actions && typeof actions.openUrl === "function";
    parts.push(
      div()
        .text_size(11)
        .text_color(color)
        .when(clickable, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.text_color(c.fg))
            .focus((s) => s.text_color(c.fg))
            .role("link")
            .accessibility_label(`Open check ${item.name} on GitHub`)
            .on_click((_e, cx) => actions.openUrl(item.url, cx)),
        )
        .child(item.name),
    );
  }
  return h_flex().items_center().gap(8).flex_wrap().children(parts);
}

function chipBadge(t, label, color) {
  const c = tokens(t);
  return h_flex()
    .h(20)
    .px(7)
    .rounded(10)
    .bg(c.badgeBg)
    .border_1()
    .border_color(c.borderMuted)
    .items_center()
    .child(div().text_size(10.5).font_medium().text_color(color).child(label));
}

function metaRow(pr, state, actions, t) {
  const c = tokens(t);
  const children = [];
  const review = text(pr.reviewDecision).toUpperCase();
  if (review === "APPROVED") children.push(chipBadge(t, "Approved", c.success));
  else if (review === "CHANGES_REQUESTED") children.push(chipBadge(t, "Changes requested", c.danger));
  else if (review === "REVIEW_REQUIRED") children.push(chipBadge(t, "Review required", c.warning));
  else if (review && review !== "NONE") {
    children.push(chipBadge(t, review.replace(/_/g, " ").toLowerCase(), c.muted));
  }
  const mergeable = text(pr.mergeable).toUpperCase();
  if (mergeable === "MERGEABLE") children.push(chipBadge(t, "Mergeable", c.success));
  else if (mergeable === "CONFLICTING") children.push(chipBadge(t, "Merge conflicts", c.danger));
  else if (mergeable === "UNKNOWN") children.push(chipBadge(t, "Mergeability unknown", c.muted));
  const mergeState = text(pr.mergeStateStatus).toUpperCase();
  if (mergeState && mergeState !== "CLEAN" && mergeState !== "UNKNOWN") {
    const blocked =
      mergeState === "BLOCKED" ||
      mergeState === "BEHIND" ||
      mergeState === "DIRTY" ||
      mergeState === "UNSTABLE";
    children.push(
      chipBadge(t, mergeState.replace(/_/g, " ").toLowerCase(), blocked ? c.warning : c.muted),
    );
  }
  const checks = checksRow(pr, state, actions, t);
  if (checks) children.push(checks);
  if (children.length === 0) return null;
  return h_flex().items_center().gap(6).flex_wrap().children(children);
}

function actionRow(t, pr, state, actions) {
  const labels = asArray(pr.labels).slice(0, 4);
  const labelSlots = labels.length > 0 ? labels.map((label) => labelPill(label, t)) : [div().flex_1()];
  const children = [
    h_flex().items_center().gap(5).flex_wrap().flex_1().min_w(0).children(labelSlots),
  ];
  const button = solveButton(t, state, actions, {
    label: "Solve with agent",
    gh: false,
    icon: "git-pull-request",
  });
  if (button) children.push(button);
  return h_flex().items_center().justify_between().gap(8).w_full().children(children);
}

function tabSpecs(pr, state) {
  const comments = asArray(pr.comments).length;
  const reviews = asArray(pr.reviews).filter((review) => reviewState(review) !== "PENDING").length;
  const commits = asArray(pr.commits).length;
  const changed = num(pr.changedFiles, 0);
  const files = changed > 0 ? changed : asArray(state?.files).length;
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

function tabButton(spec, active, actions, t) {
  const c = tokens(t);
  const color = active ? c.fg : c.muted;
  let label = div().text_size(12).text_color(color).child(spec.label);
  label = active ? label.font_semibold() : label.hover((s) => s.text_color(c.fg));
  let row = h_flex()
    .items_center()
    .gap(5)
    .child(icon(spec.icon, 13, color))
    .child(label);
  if (spec.count > 0) {
    row = row.child(div().text_size(11).text_color(c.muted).child(String(spec.count)));
  }
  return v_flex()
    .id("pr-tab-" + spec.key)
    .px(8)
    .pt(6)
    .cursor_pointer()
    .gap(5)
    .role("tab")
    .aria_selected(active)
    .accessibility_label(spec.label)
    .focus((s) => s.bg(c.selected))
    .on_click((_e, cx) => actions.setPrTab(spec.key, cx))
    .child(row)
    .child(div().h(2).rounded(1).bg(active ? c.tabUnderline : c.bg));
}

function tabsRow(pr, state, actions, t) {
  const c = tokens(t);
  const active = state.prTab || "conversation";
  const children = tabSpecs(pr, state).map((spec) => tabButton(spec, spec.key === active, actions, t));
  children.push(div().flex_1());
  children.push(
    h_flex()
      .items_center()
      .gap(8)
      .flex_none()
      .child(div().text_size(11).text_color(c.success).child(`+${num(pr.additions, 0)}`))
      .child(div().text_size(11).text_color(c.danger).child(`−${num(pr.deletions, 0)}`)),
  );
  return h_flex().items_center().gap(2).role("tab_list").children(children);
}

function headerNode(t, pr, state, actions) {
  const c = tokens(t);
  const rows = [titleRow(pr, t), sublineRow(pr, actions, t)];
  const meta = metaRow(pr, state, actions, t);
  if (meta) rows.push(meta);
  rows.push(actionRow(t, pr, state, actions));
  const menu = solveMenu(t, state, actions, { gh: false });
  if (menu) rows.push(menu);
  const status = solveStatus(t, state, { gh: false });
  if (status) rows.push(status);
  rows.push(tabsRow(pr, state, actions, t));
  return v_flex().flex_none().px(16).pt(12).gap(8).bg(c.bg).children(rows);
}

function markdownNodes(t, blocks, codeStates, idPrefix) {
  let codeIndex = 0;
  const nodes = asArray(blocks).map((block, index) => {
    if (block && block.type === "code") {
      const state = asArray(codeStates)[codeIndex];
      const element = codeBlock(t, `${idPrefix}-code-${index}`, block, state);
      codeIndex += 1;
      return element;
    }
    return proseElement(t, `${idPrefix}-md-${index}`, text(block?.text));
  });
  return v_flex().gap(8).children(nodes);
}

function authorRole(item, pr) {
  const c = asObject(item);
  const login = loginOf(c.author);
  const subjectLogin = loginOf(pr?.author);
  const association = text(c.authorAssociation || c.author_association).toUpperCase();
  const type = text(asObject(c.author).type || c.type).toLowerCase();
  if (type === "bot" || association === "BOT" || /\[bot\]$/i.test(login)) return "Bot";
  if (login && subjectLogin && login === subjectLogin) return "Author";
  if (association === "OWNER" || association === "MEMBER") return "Maintainer";
  if (association === "COLLABORATOR") return "Collaborator";
  if (
    association === "CONTRIBUTOR" ||
    association === "FIRST_TIME_CONTRIBUTOR" ||
    association === "FIRST_TIMER"
  ) {
    return "Contributor";
  }
  return "";
}

function roleBadge(t, role) {
  if (!role) return null;
  const c = tokens(t);
  const bg = role === "Author" ? c.accentBg : c.badgeBg;
  const fg = role === "Author" ? c.accent : c.muted;
  return h_flex()
    .h(16)
    .px(5)
    .rounded(8)
    .bg(bg)
    .border_1()
    .border_color(c.borderMuted)
    .items_center()
    .child(div().text_size(9.5).text_color(fg).child(role));
}

function avatarFor(t, login, size = 22) {
  const c = tokens(t);
  const name = text(login, "ghost") || "ghost";
  const initial = (name.trim()[0] || "?").toUpperCase();
  return h_flex()
    .w(size)
    .h(size)
    .rounded(Math.floor(size / 2))
    .bg(c.badgeBg)
    .border_1()
    .border_color(c.borderMuted)
    .items_center()
    .justify_center()
    .flex_none()
    .child(
      div()
        .text_size(Math.max(10, Math.round(size * 0.42)))
        .font_semibold()
        .text_color(c.muted)
        .child(initial),
    );
}

function linkChip(t, label, url, actions, id) {
  const valid = safeUrl(url);
  if (!valid || !actions || typeof actions.openUrl !== "function") return null;
  const c = tokens(t);
  return div()
    .id(id)
    .text_size(11)
    .text_color(c.accent)
    .cursor_pointer()
    .hover((s) => s.text_color(c.fg))
    .focus((s) => s.text_color(c.fg))
    .role("link")
    .accessibility_label(label)
    .on_click((_e, cx) => actions.openUrl(valid, cx))
    .child("View on GitHub");
}

function cardShell(t, children) {
  const c = tokens(t);
  return v_flex()
    .border_1()
    .border_color(c.borderMuted)
    .rounded(6)
    .bg(c.bg)
    .overflow_hidden()
    .children(children);
}

function cardHeader(t, pr, actions, item, verb, when, idPrefix) {
  const c = tokens(t);
  const login = loginOf(item?.author) || "ghost";
  const action = " " + verb + (when ? " " + when : "");
  const children = [
    avatarFor(t, login, 22),
    authorLink(t, login, actions, idPrefix + "-author", 12),
    div().text_size(11.5).text_color(c.muted).child(action),
  ];
  const badge = roleBadge(t, authorRole(item, pr));
  if (badge) children.push(badge);
  children.push(div().flex_1());
  const link = linkChip(
    t,
    "Open " + (verb === "opened" ? "pull request" : "comment") + " on GitHub",
    item?.url || item?.html_url,
    actions,
    idPrefix + "-link",
  );
  if (link) children.push(link);
  return h_flex().h(38).px(12).gap(8).items_center().bg(c.subtle).children(children);
}

function descriptionCard(t, pr, state, actions) {
  const c = tokens(t);
  const prepared = asObject(state?.prepared);
  const blocks = asArray(prepared.bodyBlocks);
  const codeStates = asArray(prepared.bodyCodeStates);
  const idPrefix = `flints-pr-${pr.number ?? "unknown"}-body`;
  const when = relativeTime(pr.createdAt || pr.updatedAt);
  const headerRow = cardHeader(t, pr, actions, pr, "opened", when, idPrefix);
  const body =
    blocks.length === 0
      ? div().text_size(12).text_color(c.muted).child("(no description)")
      : markdownNodes(t, blocks, codeStates, idPrefix);
  return cardShell(t, [headerRow, div().h(1).bg(c.borderMuted), v_flex().p(14).gap(8).child(body)]);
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
  const c = tokens(t);
  const item = asObject(entry?.item);
  const type = entry?.type;
  const when = relativeTime(type === "review" ? item.submittedAt : item.createdAt);
  const verb = type === "review" ? reviewVerb(item) : "commented";
  const idPrefix = `flints-pr-${pr.number ?? "unknown"}-${type || "event"}-${index}`;
  const parts = [cardHeader(t, pr, actions, item, verb, when, idPrefix)];
  const blocks = asArray(entry?.blocks);
  if (blocks.length > 0) {
    parts.push(div().h(1).bg(c.borderMuted));
    parts.push(
      v_flex()
        .p(14)
        .gap(8)
        .child(markdownNodes(t, blocks, asArray(entry?.codeStates), idPrefix)),
    );
  }
  return cardShell(t, parts);
}

function marker(t, iconName, color) {
  const c = tokens(t);
  return h_flex()
    .w(24)
    .h(24)
    .rounded(12)
    .bg(c.badgeBg)
    .border_1()
    .border_color(c.borderMuted)
    .items_center()
    .justify_center()
    .flex_none()
    .child(icon(iconName, 13, color));
}

function commitAuthor(commit) {
  const c = asObject(commit);
  const first = asObject(asArray(c.authors)[0]);
  const author = typeof c.author === "string" ? { login: c.author } : asObject(c.author || c.committer);
  return text(first.login || first.name || author.login || author.name);
}

function commitHeadline(commit) {
  const c = asObject(commit);
  if (c.messageHeadline) return text(c.messageHeadline);
  return text(c.messageBody).split("\n")[0] || "(no message)";
}

function commitUrl(commit, state) {
  const c = asObject(commit);
  const direct = safeUrl(c.url || c.html_url);
  if (direct) return direct;
  const oid = text(c.oid || c.sha);
  if (!oid) return null;
  const repo = asObject(state?.repo);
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

function commitEvent(t, state, actions, commit, index) {
  const c = tokens(t);
  const item = asObject(commit);
  const author = commitAuthor(item);
  const shortOid = text(item.oid || item.sha).slice(0, 7);
  const url = commitUrl(item, state);
  const clickable = Boolean(url) && actions && typeof actions.openUrl === "function";
  let headline = div()
    .text_size(12)
    .text_color(c.fg)
    .min_w(0)
    .flex_1()
    .truncate()
    .child(commitHeadline(item));
  if (clickable) headline = headline.underline();
  const content = [headline];
  if (shortOid) {
    content.push(
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(c.muted)
        .flex_none()
        .child(shortOid),
    );
  }
  if (author) content.unshift(div().text_size(11.5).text_color(c.muted).flex_none().child(author));
  let row = h_flex()
    .items_start()
    .gap(8)
    .w_full()
    .child(marker(t, "git-commit", c.muted))
    .child(h_flex().flex_1().min_w(0).items_center().gap(8).py(4).children(content));
  if (clickable) {
    row = row
      .id(`pr-tl-commit-${shortOid || "commit"}-${index}`)
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(c.subtle))
      .focus((s) => s.bg(c.subtle))
      .role("link")
      .accessibility_label("Open commit " + (shortOid || "unknown") + " on GitHub")
      .on_click((_e, cx) => actions.openUrl(url, cx));
  }
  return row;
}

function reviewEvent(t, pr, actions, entry, index) {
  const c = tokens(t);
  const item = asObject(entry?.item);
  const stateName = reviewState(item);
  const login = loginOf(item.author) || "ghost";
  const when = relativeTime(item.submittedAt);
  let iconName = "eye";
  let iconColor = c.muted;
  if (stateName === "APPROVED") {
    iconName = "check";
    iconColor = c.success;
  } else if (stateName === "CHANGES_REQUESTED") {
    iconName = "x-circle";
    iconColor = c.danger;
  }
  const action = " " + reviewEventVerb(item) + (when ? " " + when : "");
  const idPrefix = `flints-pr-${pr.number ?? "unknown"}-review-${index}`;
  const children = [
    authorLink(t, login, actions, idPrefix + "-author", 12),
    div().text_size(12).text_color(c.muted).child(action),
  ];
  const badge = roleBadge(t, authorRole(item, pr));
  if (badge) children.push(badge);
  const link = linkChip(t, "Open review on GitHub", item.url || item.html_url, actions, idPrefix + "-link");
  if (link) children.push(link);
  return h_flex()
    .items_start()
    .gap(8)
    .child(marker(t, iconName, iconColor))
    .child(h_flex().flex_1().min_w(0).items_center().gap(8).flex_wrap().py(4).children(children));
}

function timelineEvent(t, pr, state, actions, entry, index) {
  if (entry?.type === "commit") return commitEvent(t, state, actions, entry.item, index);
  const blocks = asArray(entry?.blocks);
  if (entry?.type === "review" && blocks.length === 0) {
    return reviewEvent(t, pr, actions, entry, index);
  }
  return timelineCard(t, pr, actions, entry, index);
}

function threadComments(thread) {
  const th = asObject(thread);
  const raw = th.comments;
  if (Array.isArray(raw)) return raw;
  const container = asObject(raw);
  if (Array.isArray(container.nodes)) return container.nodes;
  if (Array.isArray(container.edges)) {
    return container.edges.map((edge) => asObject(edge).node).filter(Boolean);
  }
  return [];
}

function threadIsResolved(thread) {
  const th = asObject(thread);
  return th.isResolved === true || th.resolved === true;
}

function threadIsOutdated(thread) {
  const th = asObject(thread);
  return th.isOutdated === true || th.outdated === true;
}

function threadsFor(pr, state) {
  const fromPr = asArray(pr?.threads);
  if (fromPr.length) return fromPr;
  const reviewThreads = asArray(pr?.reviewThreads);
  if (reviewThreads.length) return reviewThreads;
  return asArray(state?.threads);
}

function closingRefs(pr) {
  const links = asObject(pr?.links);
  const list = asArray(links.closingIssues).length
    ? links.closingIssues
    : asArray(pr?.closingIssues);
  return list
    .map((raw) => {
      const item = asObject(raw);
      const number = num(item.number, NaN);
      if (!Number.isFinite(number)) return null;
      return {
        kind: "issue",
        repo: text(item.repository?.nameWithOwner || item.repo),
        number,
        title: text(item.title, `Issue #${number}`),
        url: safeUrl(item.url),
        state: text(item.state),
        labels: [],
        relation: "closing issue",
        source: "links",
      };
    })
    .filter(Boolean);
}

function reviewThreadsSection(t, pr, state, actions) {
  const c = tokens(t);
  const threads = threadsFor(pr, state).filter((item) => item && typeof item === "object");
  if (threads.length === 0) return null;
  const unresolved = threads.filter((thread) => !threadIsResolved(thread)).length;
  const shown = threads.slice(0, 40);
  const header = h_flex()
    .items_center()
    .gap(8)
    .child(icon("comment-discussion", 14, c.muted))
    .child(
      div()
        .text_size(12)
        .font_semibold()
        .text_color(c.fg)
        .child(`Review threads (${threads.length})`),
    )
    .child(
      h_flex()
        .h(18)
        .px(6)
        .rounded(9)
        .bg(unresolved > 0 ? c.danger : c.success)
        .items_center()
        .child(
          div()
            .text_size(9.5)
            .font_semibold()
            .text_color(inkOn(unresolved > 0 ? c.danger : c.success))
            .child(unresolved > 0 ? `${unresolved} unresolved` : "all resolved"),
        ),
    );
  const cards = shown.map((raw, index) => {
    const thread = asObject(raw);
    const comments = threadComments(thread);
    const first = asObject(comments[0]);
    const path = text(thread.path || first.path);
    const line = thread.line ?? thread.originalLine ?? first.line ?? first.originalLine;
    const location = path ? `${path}${line != null ? ":" + line : ""}` : "thread";
    const resolved = threadIsResolved(thread);
    const outdated = threadIsOutdated(thread);
    const idPrefix = `flints-pr-${pr.number ?? "unknown"}-thread-${index}`;
    const headChildren = [
      div()
        .text_size(11)
        .font_family("JetBrains Mono")
        .text_color(c.muted)
        .flex_1()
        .min_w(0)
        .truncate()
        .child(location),
    ];
    headChildren.push(chipBadge(t, resolved ? "Resolved" : "Unresolved", resolved ? c.success : c.danger));
    if (outdated) headChildren.push(chipBadge(t, "Outdated", c.warning));
    const parts = [
      h_flex().px(12).py(8).gap(6).items_center().bg(c.subtle).children(headChildren),
      div().h(1).bg(c.borderMuted),
    ];
    const list = comments.length
      ? comments.slice(0, 10)
      : thread.body
        ? [thread]
        : [];
    if (list.length === 0) {
      parts.push(
        v_flex().p(10).child(div().text_size(11.5).text_color(c.muted).child("No comments in this thread.")),
      );
    }
    list.forEach((rawComment, commentIndex) => {
      const comment = asObject(rawComment);
      const login = loginOf(comment.author) || "ghost";
      const when = relativeTime(comment.createdAt || comment.created_at);
      const ckey = `${comment.id ?? "c"}-${commentIndex}`;
      const rowChildren = [
        authorLink(t, login, actions, `${idPrefix}-c-${ckey}-author`, 11.5),
        div().text_size(11).text_color(c.muted).child(when ? "commented " + when : "commented"),
      ];
      const badge = roleBadge(t, authorRole(comment, pr));
      if (badge) rowChildren.push(badge);
      rowChildren.push(div().flex_1());
      const link = linkChip(
        t,
        "Open thread comment on GitHub",
        comment.url || comment.html_url,
        actions,
        `${idPrefix}-c-${ckey}-link`,
      );
      if (link) rowChildren.push(link);
      const bodyText = text(comment.body);
      parts.push(
        v_flex()
          .p(12)
          .gap(6)
          .child(h_flex().items_center().gap(6).flex_wrap().children(rowChildren))
          .when(Boolean(bodyText), (el) =>
            el.child(TextView.markdown(`${idPrefix}-c-${ckey}-md`, bodyText).selectable(true)),
          ),
      );
      if (commentIndex < list.length - 1) parts.push(div().h(1).bg(c.borderMuted));
    });
    if (comments.length > 10) {
      parts.push(
        div()
          .px(12)
          .py(6)
          .text_size(10.5)
          .text_color(c.muted)
          .child(`Showing first 10 of ${comments.length} comments — open on GitHub for the rest.`),
      );
    }
    return cardShell(t, parts).id(`${idPrefix}-card`);
  });
  const children = [header, ...cards];
  if (threads.length > shown.length) {
    children.push(
      div()
        .text_size(11)
        .text_color(c.muted)
        .child(`Showing first ${shown.length} of ${threads.length} threads — open on GitHub for the rest.`),
    );
  }
  return v_flex().id("flints-pr-threads").gap(8).children(children);
}

function conversationTab(t, pr, state, actions) {
  const prepared = asObject(state?.prepared);
  const timeline = asArray(prepared.timeline);
  const children = [];
  const report = solverReportCard(t, state.report, actions, { gh: false });
  if (report) children.push(report);
  children.push(descriptionCard(t, pr, state, actions));
  const refs = [...asArray(state.references), ...asArray(pr.references), ...closingRefs(pr)];
  const related = relatedSection(t, refs, actions, { gh: false });
  if (related) children.push(related);
  const threads = reviewThreadsSection(t, pr, state, actions);
  if (threads) children.push(threads);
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
    .role("region")
    .accessibility_label("Conversation")
    .children(children);
}

function retryButton(t, actions) {
  const c = tokens(t);
  return div()
    .px(10)
    .py(4)
    .rounded(6)
    .bg(c.subtle)
    .border_1()
    .border_color(c.borderMuted)
    .text_size(12)
    .font_medium()
    .text_color(c.fg)
    .cursor_pointer()
    .hover((s) => s.bg(c.hover))
    .focus((s) => s.bg(c.hover))
    .role("button")
    .on_click((_e, cx) => actions.refresh(cx))
    .child("Retry");
}

export function renderPrDetail({ theme: t, state, actions }) {
  const c = tokens(t);
  const root = v_flex().id("flints-pr-detail").size_full().bg(c.bg);
  if (!state.pr) {
    if (state.error) {
      return [
        root.p(16).gap(8).children([
          div().text_size(12).text_color(c.fg).child(text(state.error)),
          retryButton(t, actions),
        ]),
      ];
    }
    if (state.loading) {
      return [
        root
          .p(16)
          .child(div().text_size(12).text_color(c.muted).child("Loading pull request…")),
      ];
    }
    return [
      root
        .p(16)
        .child(div().text_size(12).text_color(c.muted).child("Pull request not available.")),
    ];
  }
  const pr = state.pr;
  const tab = state.prTab || "conversation";
  let content;
  if (tab === "commits") content = renderCommitsTab({ theme: t, state, actions });
  else if (tab === "files") content = renderFilesTab({ theme: t, state, actions });
  else content = conversationTab(t, pr, state, actions);
  return [
    root.children([headerNode(t, pr, state, actions), div().h(1).bg(c.borderMuted), content]),
  ];
}

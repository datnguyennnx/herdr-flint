import { div } from "gpui-kit";
import { v_flex, h_flex, EditorState } from "gpui-base";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
import { tokens, inkOn, withAlpha } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import {
  RADIUS, SPACE, TYPE, CONTROL, avatarBadge, button, card, cardHeader as cardHeaderBase, copyButton,
  hDivider, interactiveRow, labelPill, linkControl, pill, segmented, segment, stateMessage,
} from "../lib/ui.js";
import { renderCommitsTab } from "./pr_commits.js";
import { renderFilesTab } from "./pr_files.js";
import { anchoredMenu, solveButton, solveMenu, solveStatus } from "../features/solve/ui.js";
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
    keyword: c.merged,
    string: c.success,
    comment: c.dim,
    function: c.info,
    type: c.warning,
    number: c.danger,
    constant: c.accent,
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

function codeBlock(t, id, block, state) {
  const c = tokens(t);
  const lineCount = Math.max(1, num(block.lineCount, 1));
  const lang = text(block.lang || block.language, "text");
  const copy = copyButton(c, {
    id: `${id}-copy`,
    label: `Copy ${lang} code block`,
    value: text(block.value),
  });
  const header = h_flex()
    .h(32)
    .px(SPACE.lg)
    .gap(SPACE.sm)
    .items_center()
    .bg(c.subtle)
    .child(
      div().text_size(TYPE.meta).font_family("JetBrains Mono").text_color(c.muted).child(lang),
    )
    .child(
      div()
        .text_size(10.5)
        .text_color(c.dim)
        .child(`${lineCount} line${lineCount === 1 ? "" : "s"}`),
    )
    .when(lineCount > 14, (el) =>
      el.child(div().text_size(10.5).text_color(c.dim).child("· capped view, scroll or copy")),
    )
    .child(div().flex_1())
    .when(Boolean(copy), (el) => el.child(copy));
  return card(c, { bg: c.inset })
    .id(`${id}-block`)
    .child(header)
    .child(hDivider(c))
    .child(
      div()
        .w_full()
        .min_w(0)
        .p(SPACE.xs)
        .child(codeElement(t, id, block.lang, state, block.lineCount)),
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
  const c = tokens(t);
  const info = statusInfo(pr, t);
  const fg = inkOn(info.bg);
  return h_flex()
    .h(CONTROL.sm)
    .px(SPACE.lg)
    .gap(SPACE.sm)
    .rounded(RADIUS.pill)
    .items_center()
    .flex_none()
    .bg(info.bg)
    .child(icon(info.icon, 12, fg))
    .child(div().text_size(TYPE.label).font_semibold().text_color(fg).child(info.label));
}

function authorLink(t, login, actions, id, size) {
  const c = tokens(t);
  return linkControl(
    div().text_size(size || TYPE.body).font_semibold().text_color(c.fg).child(login),
    c,
    { id, label: "Open " + login + " on GitHub" },
  ).on_click((_e, cx) => {
    if (actions && typeof actions.openAuthor === "function") actions.openAuthor(login, cx);
  });
}

function branchPill(t, ref) {
  const c = tokens(t);
  return h_flex()
    .h(20)
    .px(SPACE.sm)
    .rounded(RADIUS.sm)
    .bg(c.accentBg)
    .border_1()
    .border_color(withAlpha(c.accent, 0.35))
    .items_center()
    .flex_none()
    .child(
      div()
        .text_size(TYPE.meta)
        .font_family("JetBrains Mono")
        .text_color(c.accent)
        .child(ref),
    );
}

function titleRow(pr, t) {
  const c = tokens(t);
  return h_flex()
    .items_start()
    .gap(SPACE.md)
    .w_full()
    .children([
      statusPill(pr, t),
      div().text_size(TYPE.bodySmall).text_color(c.muted).child(`#${pr.number ?? "?"}`),
      div()
        .id("pr-title")
        .text_size(TYPE.title)
        .font_semibold()
        .line_height(TYPE.titleLineHeight)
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
      .text_size(TYPE.bodySmall)
      .text_color(c.muted)
      .child(" " + mergeWording(pr, count)),
  ];
  const base = text(pr.baseRefName);
  const head = text(pr.headRefName);
  if (base) children.push(branchPill(t, base));
  if (head) {
    children.push(div().text_size(TYPE.bodySmall).text_color(c.muted).child(" from "));
    children.push(branchPill(t, head));
  }
  return h_flex().items_center().gap(SPACE.sm).flex_wrap().children(children);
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
  const parts = [div().text_size(TYPE.meta).text_color(c.muted).child("Checks")];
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
        .gap(SPACE.xs)
        .child(div().w(6).h(6).rounded(RADIUS.pill).bg(color))
        .child(div().text_size(TYPE.meta).text_color(color).child(`${counts[key]} ${label}`)),
    );
  }
  const notable = items.filter((item) => item.bucket === "fail" || item.bucket === "pending").slice(0, 3);
  for (const item of notable) {
    const color = item.bucket === "fail" ? c.danger : c.warning;
    const clickable = Boolean(item.url) && actions && typeof actions.openUrl === "function";
    let nameEl = div().text_size(TYPE.meta).text_color(color).child(item.name);
    if (clickable) {
      nameEl = linkControl(nameEl, c, {
        label: `Open check ${item.name} on GitHub`,
        hoverColor: c.fg,
      }).on_click((_e, cx) => actions.openUrl(item.url, cx));
    }
    parts.push(nameEl);
  }
  return h_flex().items_center().gap(SPACE.md).flex_wrap().children(parts);
}

function chipBadge(t, label, color) {
  const c = tokens(t);
  return pill({
    text: label,
    bg: c.badgeBg,
    fg: color,
    border: c.borderMuted,
    height: 22,
    px: SPACE.md,
    size: 10.5,
  });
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
  return h_flex().items_center().gap(SPACE.sm).flex_wrap().children(children);
}

function actionRow(t, pr, state, actions) {
  const c = tokens(t);
  const labels = asArray(pr.labels).slice(0, 4);
  const labelSlots = labels.length > 0 ? labels.map((label) => labelPill(c, label)) : [div().flex_1()];
  const children = [
    h_flex().items_center().gap(SPACE.sm).flex_wrap().flex_1().min_w(0).children(labelSlots),
  ];
  const menu = solveMenu(t, state, actions, { gh: false });
  const solveControl = solveButton(t, state, actions, {
    label: "Solve with agent",
    gh: false,
    icon: "git-pull-request",
  });
  if (solveControl) {
    children.push(
      anchoredMenu(solveControl, menu, { id: "flints-pr-solve-popup", anchor: "bottom_right" }),
    );
  }
  return h_flex().items_center().justify_between().gap(SPACE.md).w_full().children(children);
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

function tabButton(spec, active, actions, c) {
  const color = active ? c.fg : c.muted;
  let label = div().text_size(TYPE.bodySmall).text_color(color).child(spec.label);
  label = active ? label.font_semibold() : label.hover((s) => s.text_color(c.fg));
  let row = h_flex()
    .items_center()
    .gap(SPACE.xs)
    .child(icon(spec.icon, 13, color))
    .child(label);
  if (spec.count > 0) {
    row = row.child(div().text_size(TYPE.meta).text_color(c.muted).child(String(spec.count)));
  }
  return segment(c, active)
    .id("pr-tab-" + spec.key)
    .accessibility_label(spec.label)
    .on_click((_e, cx) => actions.setPrTab(spec.key, cx))
    .child(row);
}

function tabsRow(pr, state, actions, t) {
  const c = tokens(t);
  const active = state.prTab || "conversation";
  const children = tabSpecs(pr, state).map((spec) => tabButton(spec, spec.key === active, actions, c));
  return h_flex()
    .w_full()
    .items_center()
    .gap(SPACE.md)
    .children([
      segmented(c).children(children),
      div().flex_1(),
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .flex_none()
        .child(div().text_size(TYPE.meta).text_color(c.success).child(`+${num(pr.additions, 0)}`))
        .child(div().text_size(TYPE.meta).text_color(c.danger).child(`−${num(pr.deletions, 0)}`)),
    ]);
}

function headerNode(t, pr, state, actions) {
  const c = tokens(t);
  const rows = [titleRow(pr, t), sublineRow(pr, actions, t)];
  const meta = metaRow(pr, state, actions, t);
  if (meta) rows.push(meta);
  rows.push(actionRow(t, pr, state, actions));
  const status = solveStatus(t, state, { gh: false });
  if (status) rows.push(status);
  rows.push(tabsRow(pr, state, actions, t));
  return v_flex().w_full().min_w(0).flex_none().px(SPACE.xl).py(SPACE.lg).gap(SPACE.md).bg(c.bg).children(rows);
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
  return v_flex().w_full().min_w(0).gap(SPACE.lg).children(nodes);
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
  return pill({
    text: role,
    bg,
    fg,
    border: c.borderMuted,
    height: 18,
    px: SPACE.sm,
    size: 9.5,
  });
}

function avatarFor(t, login, size = 22) {
  return avatarBadge(tokens(t), login, size);
}

function linkChip(t, label, url, actions, id) {
  const valid = safeUrl(url);
  if (!valid || !actions || typeof actions.openUrl !== "function") return null;
  const c = tokens(t);
  return linkControl(
    div().text_size(TYPE.meta).text_color(c.accent).child("View on GitHub"),
    c,
    { id, label, hoverColor: c.fg },
  ).on_click((_e, cx) => actions.openUrl(valid, cx));
}

function cardShell(t, children) {
  const c = tokens(t);
  return card(c).children(children);
}

function cardHeader(t, pr, actions, item, verb, when, idPrefix) {
  const c = tokens(t);
  const login = loginOf(item?.author) || "ghost";
  const action = " " + verb + (when ? " " + when : "");
  const children = [
    avatarFor(t, login, 22),
    authorLink(t, login, actions, idPrefix + "-author", 12),
    div().text_size(TYPE.label).text_color(c.muted).child(action),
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
  return cardHeaderBase(c).children(children);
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
      ? div().text_size(TYPE.bodySmall).text_color(c.muted).child("(no description)")
      : markdownNodes(t, blocks, codeStates, idPrefix);
  return card(c).children([
    headerRow,
    hDivider(c),
    v_flex().w_full().min_w(0).p(SPACE.lg).gap(SPACE.md).child(body),
  ]);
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
    parts.push(hDivider(c));
    parts.push(
      v_flex()
        .w_full()
        .min_w(0)
        .p(SPACE.lg)
        .gap(SPACE.md)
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
    .rounded(RADIUS.pill)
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
    .text_size(TYPE.bodySmall)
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
        .text_size(TYPE.meta)
        .font_family("JetBrains Mono")
        .text_color(c.muted)
        .flex_none()
        .child(shortOid),
    );
  }
  if (author) {
    content.unshift(div().text_size(TYPE.label).text_color(c.muted).flex_none().child(author));
  }
  let row = h_flex()
    .items_start()
    .gap(SPACE.md)
    .w_full()
    .px(SPACE.sm)
    .py(SPACE.xs)
    .child(marker(t, "git-commit", c.muted))
    .child(h_flex().flex_1().min_w(0).items_center().gap(SPACE.md).py(SPACE.xs).children(content));
  if (clickable) {
    row = interactiveRow(row, c, {
      id: `pr-tl-commit-${shortOid || "commit"}-${index}`,
      role: "link",
      label: "Open commit " + (shortOid || "unknown") + " on GitHub",
    }).on_click((_e, cx) => actions.openUrl(url, cx));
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
    div().text_size(TYPE.bodySmall).text_color(c.muted).child(action),
  ];
  const badge = roleBadge(t, authorRole(item, pr));
  if (badge) children.push(badge);
  const link = linkChip(t, "Open review on GitHub", item.url || item.html_url, actions, idPrefix + "-link");
  if (link) children.push(link);
  return h_flex()
    .items_start()
    .gap(SPACE.md)
    .child(marker(t, iconName, iconColor))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(SPACE.md)
        .flex_wrap()
        .py(SPACE.xs)
        .children(children),
    );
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
    .gap(SPACE.md)
    .child(icon("comment-discussion", 14, c.muted))
    .child(
      div()
        .text_size(TYPE.bodySmall)
        .font_semibold()
        .text_color(c.fg)
        .child(`Review threads (${threads.length})`),
    )
    .child(
      pill({
        text: unresolved > 0 ? `${unresolved} unresolved` : "all resolved",
        bg: unresolved > 0 ? c.danger : c.success,
        fg: inkOn(unresolved > 0 ? c.danger : c.success),
        height: 20,
        px: SPACE.md,
        size: 9.5,
        weight: "semibold",
      }),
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
        .text_size(TYPE.meta)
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
      cardHeaderBase(c).children(headChildren),
      hDivider(c),
    ];
    const list = comments.length
      ? comments.slice(0, 10)
      : thread.body
        ? [thread]
        : [];
    if (list.length === 0) {
      parts.push(
        v_flex()
          .p(SPACE.lg)
          .child(stateMessage(c, "No comments in this thread.")),
      );
    }
    list.forEach((rawComment, commentIndex) => {
      const comment = asObject(rawComment);
      const login = loginOf(comment.author) || "ghost";
      const when = relativeTime(comment.createdAt || comment.created_at);
      const ckey = `${comment.id ?? "c"}-${commentIndex}`;
      const rowChildren = [
        authorLink(t, login, actions, `${idPrefix}-c-${ckey}-author`, 11.5),
        div().text_size(TYPE.meta).text_color(c.muted).child(when ? "commented " + when : "commented"),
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
          .w_full()
          .min_w(0)
          .p(SPACE.lg)
          .gap(SPACE.sm)
          .child(h_flex().items_center().gap(SPACE.sm).flex_wrap().children(rowChildren))
          .when(Boolean(bodyText), (el) =>
            el.child(proseElement(t, `${idPrefix}-c-${ckey}-md`, bodyText)),
          ),
      );
      if (commentIndex < list.length - 1) parts.push(hDivider(c));
    });
    if (comments.length > 10) {
      parts.push(
        div()
          .px(SPACE.lg)
          .py(SPACE.sm)
          .text_size(TYPE.meta)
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
        .text_size(TYPE.meta)
        .text_color(c.muted)
        .child(`Showing first ${shown.length} of ${threads.length} threads — open on GitHub for the rest.`),
    );
  }
  return v_flex().id("flints-pr-threads").gap(SPACE.md).children(children);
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
    .w_full()
    .flex_1()
    .min_w(0)
    .min_h(0)
    .overflow_y_scrollbar()
    .px(SPACE.xl)
    .py(SPACE.lg)
    .gap(SPACE.lg)
    .role("region")
    .accessibility_label("Conversation")
    .children(children);
}

function retryButton(t, actions) {
  const c = tokens(t);
  return button(c, {
    id: "flints-pr-retry",
    text: "Retry",
    ariaLabel: "Retry loading pull request",
  }).on_click((_e, cx) => actions.refresh(cx));
}

export function renderPrDetail({ theme: t, state, actions }) {
  const c = tokens(t);
  const root = v_flex().id("flints-pr-detail").size_full().bg(c.bg);
  if (!state.pr) {
    if (state.error) {
      return [
        root.p(SPACE.xl).gap(SPACE.md).children([
          stateMessage(c, text(state.error), {
            tone: "error",
            action: retryButton(t, actions),
          }),
        ]),
      ];
    }
    if (state.loading) {
      return [root.p(SPACE.xl).children([stateMessage(c, "Loading pull request…")])];
    }
    return [root.p(SPACE.xl).children([stateMessage(c, "Pull request not available.")])];
  }
  const pr = state.pr;
  const tab = state.prTab || "conversation";
  let content;
  if (tab === "commits") content = renderCommitsTab({ theme: t, state, actions });
  else if (tab === "files") content = renderFilesTab({ theme: t, state, actions });
  else content = conversationTab(t, pr, state, actions);
  return [
    root.children([headerNode(t, pr, state, actions), hDivider(c), content]),
  ];
}

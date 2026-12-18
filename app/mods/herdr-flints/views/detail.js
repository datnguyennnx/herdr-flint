import { div } from "gpui-kit";
import { v_flex, h_flex, TextView, EditorState } from "gpui-base";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
import { tokens, labelColors, inkOn } from "../lib/theme.js";
import { solveButton, solveMenu, solveStatus } from "../features/solve/ui.js";
import { relatedSection } from "./related.js";
import { solverReportCard } from "./solver_report.js";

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

function loginOf(value) {
  if (typeof value === "string") return value;
  const obj = asObject(value);
  return text(obj.login);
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

export function prepareDetail(t, issue) {
  const safe = asObject(issue);
  const blocks = splitMarkdown(typeof safe.body === "string" ? safe.body : "(no description)");
  const codeStates = blocks
    .filter((block) => block.type === "code")
    .map((block) => {
      const state = EditorState.new({
        language: block.language ?? languageFor(block.lang),
        value: block.value,
        readonly: true,
        syntax: syntaxFor(t),
      });
      if (state && typeof state.set_soft_wrap === "function") state.set_soft_wrap(false);
      return state;
    });
  return { blocks, codeStates };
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
  const lineCount = Math.max(1, Number(block.lineCount) || 1);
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

function labelPill(t, label) {
  const item = asObject(label);
  const { bg, fg } = labelColors(typeof label === "string" ? label : item, t);
  return h_flex()
    .h(20)
    .px(8)
    .rounded(10)
    .bg(bg)
    .items_center()
    .child(div().text_size(10.5).text_color(fg).child(typeof label === "string" ? label : text(item.name, "label")));
}

function isOpen(issue) {
  return text(issue?.state).toLowerCase() !== "closed";
}

function closedReasonLabel(issue) {
  const reason = text(issue?.stateReason || issue?.state_reason).toUpperCase();
  if (reason === "NOT_PLANNED") return "Closed as not planned";
  if (reason === "COMPLETED") return "Closed as completed";
  return "Closed";
}

function statusPill(t, issue) {
  const c = tokens(t);
  const open = isOpen(issue);
  const bg = open ? c.success : c.danger;
  const fg = inkOn(bg);
  return h_flex()
    .h(28)
    .px(11)
    .gap(6)
    .rounded(14)
    .bg(bg)
    .items_center()
    .child(div().w(6).h(6).rounded(3).bg(fg))
    .child(
      div()
        .text_size(12.5)
        .font_medium()
        .text_color(fg)
        .child(open ? "Open" : closedReasonLabel(issue)),
    );
}

function header(t, issue, state, actions) {
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  const labelPills = labels.slice(0, 4).map((label) => labelPill(t, label));
  const titleRow = h_flex()
    .items_start()
    .gap(8)
    .w_full()
    .children([
      h_flex()
        .items_center()
        .gap(8)
        .flex_none()
        .children([
          statusPill(t, issue),
          div().text_size(13).text_color(t.dim).child(`#${issue?.number ?? "?"}`),
        ]),
      div()
        .id("issue-title")
        .text_size(22)
        .font_semibold()
        .line_height(1.25)
        .text_color(t.foreground)
        .min_w(0)
        .flex_1()
        .child(text(issue?.title, "")),
    ]);
  const labelSlots = labelPills.length > 0 ? labelPills : [div().flex_1()];
  const actionChildren = [
    h_flex().items_center().gap(6).flex_wrap().flex_1().min_w(0).children(labelSlots),
  ];
  const button = solveButton(t, state, actions, {
    label: "Solve with agent",
    gh: false,
    icon: "comment-discussion",
  });
  if (button) actionChildren.push(button);
  const actionRow = h_flex()
    .items_center()
    .justify_between()
    .gap(8)
    .w_full()
    .children(actionChildren);
  const rows = [titleRow, actionRow];
  const menu = solveMenu(t, state, actions, { gh: false });
  if (menu) rows.push(menu);
  const status = solveStatus(t, state, { gh: false });
  if (status) rows.push(status);
  return v_flex().px(16).pt(12).pb(10).gap(8).children(rows);
}

function cardHeader(t, issue, actions) {
  const login = loginOf(issue?.author) || "ghost";
  const when = relativeTime(issue?.createdAt || issue?.updatedAt);
  const url = safeUrl(issue?.url || issue?.html_url);
  const children = [
    div()
      .id("author-" + login)
      .text_size(13)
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
      .child(login),
    div().text_size(12.5).text_color(t.dim).child(when ? " opened " + when : " opened"),
    div().flex_1(),
  ];
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      div()
        .id("flints-issue-link")
        .text_size(11)
        .text_color(t.accent)
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .focus((s) => s.text_color(t.foreground))
        .role("link")
        .accessibility_label("Open issue on GitHub")
        .on_click((_e, cx) => actions.openUrl(url, cx))
        .child("View on GitHub"),
    );
  }
  return h_flex().h(42).px(14).gap(6).items_center().bg(t.background).children(children);
}

function markdownNodes(t, state, actions) {
  const blocks = Array.isArray(state.blocks) ? state.blocks : [];
  if (blocks.length === 0) return [actions.dim("Loading issue…")];
  const idPrefix = `flints-issue-${state.issue?.number ?? "unknown"}`;
  const codeStates = Array.isArray(state.codeStates) ? state.codeStates : [];
  let codeIndex = 0;
  const nodes = blocks.map((block, index) => {
    if (block && block.type === "code") {
      const element = codeBlock(
        t,
        `${idPrefix}-code-${index}`,
        block,
        codeStates[codeIndex],
      );
      codeIndex += 1;
      return element;
    }
    return proseElement(t, `${idPrefix}-md-${index}`, text(block?.text));
  });
  return [v_flex().gap(10).children(nodes)];
}

function authorRole(item, subject) {
  const c = asObject(item);
  const login = loginOf(c.author);
  const subjectLogin = loginOf(subject?.author);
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

function commentHeader(t, issue, comment, index, actions) {
  const login = loginOf(comment?.author);
  const when = relativeTime(comment?.createdAt);
  const key = `${comment?.id ?? "c"}-${index}`;
  const children = [];
  if (login) {
    children.push(
      div()
        .id("flints-issue-comment-author-" + key)
        .text_size(12)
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
        .child(login),
    );
  }
  const badge = roleBadge(t, authorRole(comment, issue));
  if (badge) children.push(badge);
  children.push(
    div().text_size(11.5).text_color(t.dim).child(when ? "commented " + when : "commented"),
    div().flex_1(),
  );
  const url = safeUrl(comment?.url || comment?.html_url);
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      div()
        .id("flints-issue-comment-link-" + key)
        .text_size(11)
        .text_color(t.accent)
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .focus((s) => s.text_color(t.foreground))
        .role("link")
        .accessibility_label("Open comment on GitHub")
        .on_click((_e, cx) => actions.openUrl(url, cx))
        .child("View on GitHub"),
    );
  }
  return h_flex().h(38).px(12).gap(8).items_center().bg(t.background).children(children);
}

function commentCard(t, issue, comment, index, actions) {
  const key = `${comment?.id ?? "c"}-${index}`;
  return v_flex()
    .id("flints-issue-comment-" + key)
    .border_1()
    .border_color(t.hover)
    .rounded(8)
    .bg(t.popover)
    .overflow_hidden()
    .child(commentHeader(t, issue, comment, index, actions))
    .child(div().h(1).bg(t.hover))
    .child(
      div()
        .p(14)
        .child(
          TextView.markdown("flints-issue-comment-md-" + key, text(comment?.body)).selectable(true),
        ),
    );
}

function commentsSection(t, state, actions) {
  const comments = Array.isArray(state.comments) ? state.comments.filter((item) => item && typeof item === "object") : [];
  if (comments.length === 0) return null;
  return v_flex()
    .id("flints-issue-comments")
    .gap(8)
    .child(
      h_flex()
        .items_center()
        .gap(8)
        .child(icon("comment-discussion", 14, t.dim))
        .child(
          div()
            .text_size(12)
            .font_semibold()
            .text_color(t.foreground)
            .child(`Comments (${comments.length})`),
        ),
    )
    .child(
      v_flex()
        .gap(8)
        .children(comments.map((comment, index) => commentCard(t, state.issue, comment, index, actions))),
    );
}

function body(t, state, actions) {
  const issue = asObject(state.issue);
  const card = v_flex()
    .border_1()
    .border_color(t.hover)
    .rounded(8)
    .bg(t.popover)
    .child(cardHeader(t, issue, actions))
    .child(div().h(1).bg(t.hover))
    .child(v_flex().p(16).gap(10).children(markdownNodes(t, state, actions)));
  const children = [];
  const report = solverReportCard(t, state.report, actions, { gh: false });
  if (report) children.push(report);
  children.push(card);
  const comments = commentsSection(t, state, actions);
  if (comments) children.push(comments);
  const related = relatedSection(t, state.references, actions, { gh: false });
  if (related) children.push(related);
  return v_flex()
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .pb(16)
    .gap(12)
    .children(children);
}

function retry(t, actions) {
  return h_flex()
    .items_center()
    .gap(8)
    .child(actions.chip("Retry", (_event, cx) => actions.refresh(cx)));
}

export function renderDetail({ theme: t, state, actions }) {
  const c = tokens(t);
  const root = v_flex().id("flints-detail").size_full().bg(c.bg);
  if (state.issue) {
    return [root.children([header(t, state.issue, state, actions), body(t, state, actions)])];
  }
  const content = [];
  if (state.error) {
    content.push(div().text_size(12).text_color(c.fg).child(text(state.error)));
    content.push(retry(t, actions));
  } else if (state.loading) {
    content.push(actions.dim("Loading issue…"));
  } else {
    content.push(actions.dim("Issue not available."));
  }
  return [root.p(16).gap(8).children(content)];
}

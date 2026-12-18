import { div } from "gpui-kit";
import { v_flex, h_flex, TextView, EditorState } from "gpui-base";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
import { tokens, inkOn } from "../lib/theme.js";
import {
  RADIUS, SPACE, TYPE, CONTROL, button, card, cardHeader as cardHeaderBase, copyButton,
  hDivider, labelPill, linkControl, pill, stateMessage,
} from "../lib/ui.js";
import { anchoredMenu, solveButton, solveMenu, solveStatus } from "../features/solve/ui.js";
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
    keyword: c.merged,
    string: c.success,
    comment: c.dim,
    function: c.info,
    type: c.warning,
    number: c.danger,
    constant: c.accent,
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

function codeBlock(t, id, block, state) {
  const c = tokens(t);
  const lineCount = Math.max(1, Number(block.lineCount) || 1);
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
    .h(CONTROL.sm)
    .px(SPACE.lg)
    .gap(SPACE.sm)
    .rounded(RADIUS.pill)
    .bg(bg)
    .items_center()
    .flex_none()
    .child(div().w(6).h(6).rounded(RADIUS.pill).bg(fg))
    .child(
      div()
        .text_size(TYPE.label)
        .font_semibold()
        .text_color(fg)
        .child(open ? "Open" : closedReasonLabel(issue)),
    );
}

function header(t, issue, state, actions) {
  const c = tokens(t);
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  const labelPills = labels.slice(0, 4).map((label) => labelPill(c, label));
  const titleRow = h_flex()
    .items_start()
    .gap(SPACE.md)
    .w_full()
    .children([
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .flex_none()
        .children([
          statusPill(t, issue),
          div().text_size(TYPE.bodySmall).text_color(c.muted).child(`#${issue?.number ?? "?"}`),
        ]),
      div()
        .id("issue-title")
        .text_size(TYPE.title)
        .font_semibold()
        .line_height(TYPE.titleLineHeight)
        .text_color(c.fg)
        .min_w(0)
        .flex_1()
        .child(text(issue?.title, "")),
    ]);
  const labelSlots = labelPills.length > 0 ? labelPills : [div().flex_1()];
  const actionChildren = [
    h_flex().items_center().gap(SPACE.sm).flex_wrap().flex_1().min_w(0).children(labelSlots),
  ];
  const menu = solveMenu(t, state, actions, { gh: false });
  const solveControl = solveButton(t, state, actions, {
    label: "Solve with agent",
    gh: false,
    icon: "comment-discussion",
  });
  if (solveControl) {
    actionChildren.push(
      anchoredMenu(solveControl, menu, { id: "flints-solve-popup", anchor: "bottom_right" }),
    );
  }
  const actionRow = h_flex()
    .items_center()
    .justify_between()
    .gap(SPACE.md)
    .w_full()
    .children(actionChildren);
  const rows = [titleRow, actionRow];
  const status = solveStatus(t, state, { gh: false });
  if (status) rows.push(status);
  return v_flex().w_full().min_w(0).px(SPACE.xl).py(SPACE.lg).gap(SPACE.md).children(rows);
}

function cardHeader(t, issue, actions) {
  const c = tokens(t);
  const login = loginOf(issue?.author) || "ghost";
  const when = relativeTime(issue?.createdAt || issue?.updatedAt);
  const url = safeUrl(issue?.url || issue?.html_url);
  const children = [
    linkControl(
      div()
        .text_size(TYPE.rowTitle)
        .font_semibold()
        .text_color(c.fg)
        .child(login),
      c,
      { id: "author-" + login, label: "Open " + login + " on GitHub" },
    ).on_click((_e, cx) => {
      if (actions && typeof actions.openAuthor === "function") actions.openAuthor(login, cx);
    }),
    div().text_size(TYPE.body).text_color(c.muted).child(when ? " opened " + when : " opened"),
    div().flex_1(),
  ];
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      linkControl(
        div().text_size(TYPE.meta).text_color(c.accent).child("View on GitHub"),
        c,
        { id: "flints-issue-link", label: "Open issue on GitHub", hoverColor: c.fg },
      ).on_click((_e, cx) => actions.openUrl(url, cx)),
    );
  }
  return cardHeaderBase(c).children(children);
}

function markdownNodes(t, state, actions) {
  const c = tokens(t);
  const blocks = Array.isArray(state.blocks) ? state.blocks : [];
  if (blocks.length === 0) return [stateMessage(c, "Loading issue…")];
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
  return [v_flex().w_full().min_w(0).gap(SPACE.lg).children(nodes)];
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

function commentHeader(t, issue, comment, index, actions) {
  const c = tokens(t);
  const login = loginOf(comment?.author);
  const when = relativeTime(comment?.createdAt);
  const key = `${comment?.id ?? "c"}-${index}`;
  const children = [];
  if (login) {
    children.push(
      linkControl(
        div().text_size(TYPE.bodySmall).font_semibold().text_color(c.fg).child(login),
        c,
        {
          id: "flints-issue-comment-author-" + key,
          label: "Open " + login + " on GitHub",
        },
      ).on_click((_e, cx) => {
        if (actions && typeof actions.openAuthor === "function") actions.openAuthor(login, cx);
      }),
    );
  }
  const badge = roleBadge(t, authorRole(comment, issue));
  if (badge) children.push(badge);
  children.push(
    div()
      .text_size(TYPE.label)
      .text_color(c.muted)
      .child(when ? "commented " + when : "commented"),
    div().flex_1(),
  );
  const url = safeUrl(comment?.url || comment?.html_url);
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      linkControl(
        div().text_size(TYPE.meta).text_color(c.accent).child("View on GitHub"),
        c,
        {
          id: "flints-issue-comment-link-" + key,
          label: "Open comment on GitHub",
          hoverColor: c.fg,
        },
      ).on_click((_e, cx) => actions.openUrl(url, cx)),
    );
  }
  return cardHeaderBase(c).children(children);
}

function commentCard(t, issue, comment, index, actions) {
  const c = tokens(t);
  const key = `${comment?.id ?? "c"}-${index}`;
  return card(c)
    .id("flints-issue-comment-" + key)
    .child(commentHeader(t, issue, comment, index, actions))
    .child(hDivider(c))
    .child(
      div()
        .w_full()
        .min_w(0)
        .p(SPACE.lg)
        .child(
          TextView.markdown("flints-issue-comment-md-" + key, text(comment?.body))
            .selectable(true)
            .w_full()
            .min_w(0),
        ),
    );
}

function commentsSection(t, state, actions) {
  const c = tokens(t);
  const comments = Array.isArray(state.comments)
    ? state.comments.filter((item) => item && typeof item === "object")
    : [];
  if (comments.length === 0) return null;
  return v_flex()
    .id("flints-issue-comments")
    .w_full()
    .min_w(0)
    .gap(SPACE.md)
    .child(
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .child(icon("comment-discussion", 14, c.muted))
        .child(
          div()
            .text_size(TYPE.bodySmall)
            .font_semibold()
            .text_color(c.fg)
            .child(`Comments (${comments.length})`),
        ),
    )
    .child(
      v_flex()
        .w_full()
        .min_w(0)
        .gap(SPACE.md)
        .children(
          comments.map((comment, index) => commentCard(t, state.issue, comment, index, actions)),
        ),
    );
}

function body(t, state, actions) {
  const c = tokens(t);
  const issue = asObject(state.issue);
  const cardEl = card(c)
    .child(cardHeader(t, issue, actions))
    .child(hDivider(c))
    .child(
      v_flex()
        .w_full()
        .min_w(0)
        .p(SPACE.lg)
        .gap(SPACE.lg)
        .children(markdownNodes(t, state, actions)),
    );
  const children = [];
  const report = solverReportCard(t, state.report, actions, { gh: false });
  if (report) children.push(report);
  children.push(cardEl);
  const comments = commentsSection(t, state, actions);
  if (comments) children.push(comments);
  const related = relatedSection(t, state.references, actions, { gh: false });
  if (related) children.push(related);
  return v_flex()
    .w_full()
    .flex_1()
    .min_w(0)
    .min_h(0)
    .overflow_y_scrollbar()
    .px(SPACE.xl)
    .pb(SPACE.xl)
    .gap(SPACE.lg)
    .children(children);
}

function retry(t, actions) {
  const c = tokens(t);
  return button(c, {
    id: "flints-detail-retry",
    text: "Retry",
    ariaLabel: "Retry loading issue",
  }).on_click((_event, cx) => actions.refresh(cx));
}

export function renderDetail({ theme: t, state, actions }) {
  const c = tokens(t);
  const root = v_flex().id("flints-detail").size_full().bg(c.bg);
  if (state.issue) {
    return [root.children([header(t, state.issue, state, actions), body(t, state, actions)])];
  }
  const content = [];
  if (state.error) {
    content.push(
      stateMessage(c, text(state.error), {
        tone: "error",
        action: retry(t, actions),
      }),
    );
  } else if (state.loading) {
    content.push(stateMessage(c, "Loading issue…"));
  } else {
    content.push(stateMessage(c, "Issue not available."));
  }
  return [root.p(SPACE.xl).gap(SPACE.md).children(content)];
}

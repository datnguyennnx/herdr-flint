import { div } from "gpui-kit";
import { v_flex, h_flex, TextView, EditorState } from "gpui-base";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";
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

export function prepareDetail(t, issue) {
  const blocks = splitMarkdown(issue.body || "(no description)");
  const codeStates = blocks
    .filter((block) => block.type === "code")
    .map((block) =>
      EditorState.new({
        language: block.language ?? languageFor(block.lang),
        value: block.value,
        readonly: true,
        syntax: syntaxFor(t),
      }),
    );
  return { blocks, codeStates };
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

function isOpen(issue) {
  return String(issue.state ?? "").toLowerCase() !== "closed";
}

function statusPill(t, open) {
  return h_flex()
    .h(28)
    .px(11)
    .gap(6)
    .rounded(14)
    .bg(open ? t.done : t.blocked)
    .items_center()
    .child(div().w(6).h(6).rounded(3).bg(t.background))
    .child(
      div()
        .text_size(12.5)
        .font_medium()
        .text_color(t.background)
        .child(open ? "Open" : "Closed"),
    );
}

function labelPill(t, label) {
  const color = labelColor(label);
  return h_flex()
    .h(20)
    .px(8)
    .rounded(10)
    .bg(color)
    .items_center()
    .child(div().text_size(10.5).text_color(inkOn(color)).child(label.name));
}

function header(t, issue, state, actions) {
  const labelPills = (issue.labels || []).slice(0, 4).map((label) => labelPill(t, label));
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
          statusPill(t, isOpen(issue)),
          div().text_size(13).text_color(t.dim).child(`#${issue.number}`),
        ]),
      div()
        .id("issue-title")
        .text_size(22)
        .font_semibold()
        .line_height(1.25)
        .text_color(t.foreground)
        .min_w(0)
        .flex_1()
        .child(issue.title ?? ""),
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
  const login = issue.author?.login || "ghost";
  const when = relativeTime(issue.createdAt || issue.updatedAt);
  return h_flex()
    .h(42)
    .px(14)
    .gap(6)
    .items_center()
    .bg(t.background)
    .child(
      div()
        .id("author-" + login)
        .text_size(13)
        .font_semibold()
        .text_color(t.foreground)
        .cursor_pointer()
        .hover((s) => s.text_color(t.accent))
        .accessibility_label("Open " + login + " on GitHub")
        .on_click((_e, cx) => actions.openAuthor(login, cx))
        .child(login),
    )
    .child(div().text_size(12.5).text_color(t.dim).child(when ? " opened " + when : " opened"));
}

function markdownNodes(t, state, actions) {
  const blocks = state.blocks ?? [];
  if (blocks.length === 0) return [actions.dim("Loading issue…")];
  const idPrefix = `flints-issue-${state.issue.number}`;
  let codeIndex = 0;
  const nodes = blocks.map((block, index) => {
    if (block.type === "code") {
      const element = codeElement(
        t,
        `${idPrefix}-code-${index}`,
        block.lang,
        state.codeStates?.[codeIndex],
        block.lineCount,
      );
      codeIndex += 1;
      return element;
    }
    return proseElement(t, `${idPrefix}-md-${index}`, block.text);
  });
  return [v_flex().gap(10).children(nodes)];
}

function commentHeader(t, comment, index, actions) {
  const login = comment.author?.login || "";
  const when = relativeTime(comment.createdAt);
  const children = [];
  if (login) {
    children.push(
      div()
        .id("flints-issue-comment-author-" + (comment.id ?? index))
        .text_size(12)
        .font_semibold()
        .text_color(t.foreground)
        .cursor_pointer()
        .hover((s) => s.text_color(t.accent))
        .accessibility_label("Open " + login + " on GitHub")
        .on_click((_e, cx) => {
          if (actions && typeof actions.openAuthor === "function") actions.openAuthor(login, cx);
        })
        .child(login),
    );
  }
  children.push(
    div().text_size(11.5).text_color(t.dim).child(when ? "commented " + when : "commented"),
    div().flex_1(),
  );
  if (comment.url && actions && typeof actions.openUrl === "function") {
    children.push(
      div()
        .id("flints-issue-comment-link-" + (comment.id ?? index))
        .text_size(11)
        .text_color(t.accent)
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .accessibility_label("Open comment on GitHub")
        .on_click((_e, cx) => actions.openUrl(comment.url, cx))
        .child("View on GitHub"),
    );
  }
  return h_flex().h(38).px(12).gap(8).items_center().bg(t.background).children(children);
}

function commentCard(t, comment, index, actions) {
  const key = comment.id ?? index;
  return v_flex()
    .id("flints-issue-comment-" + key)
    .border_1()
    .border_color(t.hover)
    .rounded(8)
    .bg(t.popover)
    .overflow_hidden()
    .child(commentHeader(t, comment, index, actions))
    .child(div().h(1).bg(t.hover))
    .child(
      div()
        .p(14)
        .child(
          TextView.markdown("flints-issue-comment-md-" + key, comment.body || "").selectable(true),
        ),
    );
}

function commentsSection(t, state, actions) {
  if (!Array.isArray(state.comments) || state.comments.length === 0) return null;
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
            .child(`Comments (${state.comments.length})`),
        ),
    )
    .child(
      v_flex()
        .gap(8)
        .children(state.comments.map((comment, index) => commentCard(t, comment, index, actions))),
    );
}

function body(t, state, actions) {
  const card = v_flex()
    .border_1()
    .border_color(t.hover)
    .rounded(8)
    .bg(t.popover)
    .child(cardHeader(t, state.issue, actions))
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
  const root = v_flex().id("flints-detail").size_full().bg(t.background);
  if (state.issue) {
    return [root.children([header(t, state.issue, state, actions), body(t, state, actions)])];
  }
  const content = [];
  if (state.error) {
    content.push(div().text_size(12).text_color(t.foreground).child(state.error));
    content.push(retry(t, actions));
  } else if (state.loading) {
    content.push(actions.dim("Loading issue…"));
  } else {
    content.push(actions.dim("Issue not available."));
  }
  return [root.p(16).gap(8).children(content)];
}

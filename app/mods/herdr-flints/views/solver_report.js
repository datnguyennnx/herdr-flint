import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { GH } from "../lib/github.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";

function palette(t, gh) {
  if (gh) {
    return {
      accent: GH.successFg,
      border: GH.borderMuted,
      bg: GH.canvasDefault,
      subtle: GH.canvasSubtle,
      fg: GH.fgDefault,
      muted: GH.fgMuted,
      hoverBg: GH.canvasSubtle,
    };
  }
  return {
    accent: t.done,
    border: t.hover,
    bg: t.popover,
    subtle: t.background,
    fg: t.foreground,
    muted: t.dim,
    hoverBg: t.selected,
  };
}

function headerRow(report, actions, colors) {
  const children = [
    icon("check", 14, colors.accent),
    div().text_size(12).font_semibold().text_color(colors.fg).child("Solver report"),
    div()
      .px(6)
      .py(1)
      .rounded(4)
      .bg(colors.hoverBg)
      .child(
        div()
          .text_size(9.5)
          .font_medium()
          .text_color(colors.muted)
          .child("maintainer verification"),
      ),
    div().flex_1(),
  ];
  const login = report.author && report.author.login;
  if (login && actions && typeof actions.openAuthor === "function") {
    children.push(
      div()
        .id("flints-solver-report-author")
        .text_size(11.5)
        .font_medium()
        .text_color(colors.fg)
        .cursor_pointer()
        .hover((s) => s.text_color(colors.accent))
        .accessibility_label("Open " + login + " on GitHub")
        .on_click((_e, cx) => actions.openAuthor(login, cx))
        .child(login),
    );
  }
  const when = relativeTime(report.createdAt);
  if (when) {
    children.push(div().text_size(11.5).text_color(colors.muted).child(`· ${when}`));
  }
  if (report.url && actions && typeof actions.openUrl === "function") {
    children.push(
      div()
        .id("flints-solver-report-link")
        .text_size(11)
        .text_color(colors.accent)
        .cursor_pointer()
        .hover((s) => s.text_color(colors.fg))
        .accessibility_label("Open solver report on GitHub")
        .on_click((_e, cx) => actions.openUrl(report.url, cx))
        .child("View on GitHub"),
    );
  }
  return h_flex().h(38).px(12).gap(8).items_center().bg(colors.subtle).children(children);
}

export function solverReportCard(t, report, actions, opts = {}) {
  if (!report || !report.body) return null;
  const colors = palette(t, Boolean(opts.gh));
  return v_flex()
    .id("flints-solver-report")
    .border_1()
    .border_color(colors.accent)
    .rounded(8)
    .bg(colors.bg)
    .overflow_hidden()
    .child(headerRow(report, actions, colors))
    .child(div().h(1).bg(colors.border))
    .child(
      div()
        .p(14)
        .child(TextView.markdown("flints-solver-report-md", String(report.body)).selectable(true)),
    );
}

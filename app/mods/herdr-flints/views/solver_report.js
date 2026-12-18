import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { tokens } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";

function safeUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\//i.test(url) ? url : "";
}

function authorLogin(report) {
  const raw =
    typeof report.author === "string"
      ? report.author
      : report.author && typeof report.author === "object"
        ? report.author.login
        : "";
  return typeof raw === "string" ? raw.trim() : "";
}

function associationLabel(report) {
  const raw = typeof report.authorAssociation === "string" ? report.authorAssociation.trim() : "";
  return raw ? raw.toUpperCase().slice(0, 32) : "";
}

function sourceDetails(report) {
  const rawSource = typeof report.source === "string" ? report.source.trim().toLowerCase() : "";
  const source = rawSource ? rawSource.slice(0, 32) : "comment";
  const rawId = report.sourceId;
  const id =
    typeof rawId === "number" && Number.isFinite(rawId)
      ? String(rawId)
      : typeof rawId === "string" && rawId.trim()
        ? rawId.trim().slice(0, 48)
        : "";
  return id ? `${source} #${id}` : source;
}

function headerRow(report, actions, colors) {
  const verified = report.verified === true;
  const badgeColor = verified ? colors.success : colors.warning;
  const meta = [sourceDetails(report), associationLabel(report)].filter(Boolean).join(" · ");
  const children = [
    icon(verified ? "check" : "comment-discussion", 14, badgeColor),
    div().text_size(12).font_semibold().text_color(colors.fg).child("Solver report"),
    div()
      .px(6)
      .py(1)
      .rounded(4)
      .bg(colors.badgeBg)
      .border_1()
      .border_color(colors.borderMuted)
      .child(
        div()
          .text_size(9.5)
          .font_medium()
          .text_color(badgeColor)
          .child(verified ? "maintainer-verified" : "unverified"),
      ),
  ];
  if (meta) {
    children.push(
      div()
        .text_size(10)
        .text_color(colors.muted)
        .child(verified ? meta : `source: ${meta}`),
    );
  }
  children.push(div().flex_1());
  const login = authorLogin(report);
  if (login && actions && typeof actions.openAuthor === "function") {
    children.push(
      div()
        .id("flints-solver-report-author")
        .text_size(11.5)
        .font_medium()
        .text_color(colors.fg)
        .cursor_pointer()
        .hover((s) => s.text_color(colors.link))
        .focus((s) => s.text_color(colors.link))
        .role("link")
        .accessibility_label("Open " + login + " on GitHub")
        .on_click((_e, cx) => actions.openAuthor(login, cx))
        .child(login),
    );
  }
  const when = relativeTime(report.createdAt);
  if (when) {
    children.push(div().text_size(11.5).text_color(colors.muted).child(`· ${when}`));
  }
  const url = safeUrl(report.url || report.html_url);
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      div()
        .id("flints-solver-report-link")
        .text_size(11)
        .text_color(colors.link)
        .cursor_pointer()
        .hover((s) => s.text_color(colors.fg))
        .focus((s) => s.text_color(colors.fg))
        .role("link")
        .accessibility_label("Open solver report on GitHub")
        .on_click((_e, cx) => actions.openUrl(url, cx))
        .child("View on GitHub"),
    );
  }
  return h_flex().h(38).px(12).gap(8).items_center().bg(colors.subtle).children(children);
}

export function solverReportCard(t, report, actions, _opts = {}) {
  if (!report || typeof report.body !== "string" || !report.body) return null;
  const c = tokens(t);
  const verified = report.verified === true;
  const colors = {
    accent: verified ? c.success : c.warning,
    success: c.success,
    warning: c.warning,
    border: verified ? c.success : c.borderMuted,
    borderMuted: c.borderMuted,
    bg: c.bg,
    subtle: c.subtle,
    fg: c.fg,
    muted: c.muted,
    badgeBg: c.badgeBg,
    hoverBg: c.hover,
    link: c.accent,
  };
  return v_flex()
    .id("flints-solver-report")
    .border_1()
    .border_color(colors.border)
    .rounded(8)
    .bg(colors.bg)
    .overflow_hidden()
    .accessibility_label(verified ? "Solver report, maintainer-verified" : "Solver report, unverified")
    .child(headerRow(report, actions, colors))
    .child(div().h(1).bg(colors.borderMuted))
    .child(
      div()
        .p(14)
        .child(TextView.markdown("flints-solver-report-md", String(report.body)).selectable(true)),
    );
}

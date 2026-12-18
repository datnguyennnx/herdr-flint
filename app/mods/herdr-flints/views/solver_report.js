import { div } from "gpui-kit";
import { TextView } from "gpui-base";
import { tokens } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";
import {
  SPACE, TYPE, card, cardHeader, hDivider, linkControl, pill,
} from "../lib/ui.js";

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

function headerRow(report, actions, c) {
  const verified = report.verified === true;
  const badgeColor = verified ? c.success : c.warning;
  const meta = [sourceDetails(report), associationLabel(report)].filter(Boolean).join(" · ");
  const children = [
    icon(verified ? "check" : "comment-discussion", 14, badgeColor),
    div().text_size(TYPE.bodySmall).font_semibold().text_color(c.fg).child("Solver report"),
    pill({
      text: verified ? "maintainer-verified" : "unverified",
      bg: c.badgeBg,
      fg: badgeColor,
      border: c.borderMuted,
      height: 20,
      px: SPACE.md,
      size: 9.5,
    }),
  ];
  if (meta) {
    children.push(
      div()
        .text_size(10.5)
        .text_color(c.muted)
        .child(verified ? meta : `source: ${meta}`),
    );
  }
  children.push(div().flex_1());
  const login = authorLogin(report);
  if (login && actions && typeof actions.openAuthor === "function") {
    children.push(
      linkControl(
        div().text_size(TYPE.label).font_medium().text_color(c.fg).child(login),
        c,
        { id: "flints-solver-report-author", label: "Open " + login + " on GitHub" },
      ).on_click((_e, cx) => actions.openAuthor(login, cx)),
    );
  }
  const when = relativeTime(report.createdAt);
  if (when) {
    children.push(div().text_size(TYPE.label).text_color(c.muted).child(`· ${when}`));
  }
  const url = safeUrl(report.url || report.html_url);
  if (url && actions && typeof actions.openUrl === "function") {
    children.push(
      linkControl(
        div().text_size(TYPE.meta).text_color(c.accent).child("View on GitHub"),
        c,
        { id: "flints-solver-report-link", label: "Open solver report on GitHub", hoverColor: c.fg },
      ).on_click((_e, cx) => actions.openUrl(url, cx)),
    );
  }
  return cardHeader(c).children(children);
}

export function solverReportCard(t, report, actions, _opts = {}) {
  if (!report || typeof report.body !== "string" || !report.body) return null;
  const c = tokens(t);
  const verified = report.verified === true;
  return card(c, { border: verified ? c.success : c.borderMuted })
    .id("flints-solver-report")
    .accessibility_label(verified ? "Solver report, maintainer-verified" : "Solver report, unverified")
    .child(headerRow(report, actions, c))
    .child(hDivider(c))
    .child(
      div()
        .p(SPACE.lg)
        .child(TextView.markdown("flints-solver-report-md", String(report.body)).selectable(true)),
    );
}

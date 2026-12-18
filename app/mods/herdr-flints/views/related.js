import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { tokens, inkOn } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";
import {
  SPACE, TYPE, card, hDivider, interactiveRow, pill,
} from "../lib/ui.js";

function safeUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\//i.test(url) ? url : "";
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function authorName(value) {
  if (typeof value === "string") return value;
  return value && typeof value.login === "string" ? value.login : "";
}

function stateBadge(ref, colors) {
  const raw = text(ref.state).toUpperCase();
  const label = raw || "OPEN";
  const color =
    raw === "MERGED"
      ? colors.merged
      : raw === "CLOSED"
        ? colors.closed
        : colors.open;
  return pill({
    text: label,
    bg: color,
    fg: inkOn(color),
    height: 20,
    px: SPACE.md,
    size: 9.5,
    weight: "semibold",
  });
}

function reasonText(ref) {
  const reason = text(ref.stateReason || ref.state_reason).toUpperCase();
  if (reason === "NOT_PLANNED") return "not planned";
  if (reason === "COMPLETED") return "completed";
  return reason ? reason.replace(/_/g, " ").toLowerCase() : "";
}

function summaryText(ref) {
  const pieces = [];
  const author = authorName(ref.author);
  if (author) pieces.push(author);
  const updated = relativeTime(ref.updatedAt);
  if (updated) pieces.push(updated);
  if (ref.kind === "pr") {
    if (ref.additions != null || ref.deletions != null) {
      pieces.push(`+${ref.additions || 0} −${ref.deletions || 0}`);
    }
    if (ref.changedFiles != null) pieces.push(`${ref.changedFiles} files`);
    if (ref.reviewDecision) {
      pieces.push(String(ref.reviewDecision).replace(/_/g, " ").toLowerCase());
    }
    if (ref.mergeable) {
      pieces.push(String(ref.mergeable).replace(/_/g, " ").toLowerCase());
    }
    if (ref.headRefName && ref.baseRefName) {
      pieces.push(`${ref.headRefName} → ${ref.baseRefName}`);
    }
    if (text(ref.state).toUpperCase() === "CLOSED" && reasonText(ref)) {
      pieces.push(reasonText(ref));
    }
  } else if (reasonText(ref)) {
    pieces.push(reasonText(ref));
  }
  const relation = ref.relation || ref.relations?.[0]?.type || "reference";
  pieces.push(`via ${relation}${ref.source ? ` (${ref.source})` : ""}`);
  return pieces.filter(Boolean).slice(0, 8).join(" · ");
}

function referenceRow(ref, actions, colors, index) {
  const isPr = ref.kind === "pr";
  const kindLabel = isPr ? "PR" : "issue";
  const summary = summaryText(ref);
  const url = safeUrl(ref.url);
  const number = ref.number == null ? "?" : ref.number;
  const children = [
    h_flex()
      .items_center()
      .gap(SPACE.sm)
      .child(icon(isPr ? "git-pull-request" : "comment-discussion", 13, colors.muted))
      .child(div().text_size(10.5).font_semibold().text_color(colors.muted).child(isPr ? "PR" : "Issue"))
      .child(
        div()
          .text_size(TYPE.meta)
          .font_family("JetBrains Mono")
          .text_color(colors.muted)
          .child(`#${number}`),
      )
      .child(
        div()
          .text_size(TYPE.body)
          .font_semibold()
          .text_color(colors.fg)
          .flex_1()
          .min_w(0)
          .truncate()
          .child(text(ref.title, "(untitled)")),
      )
      .child(stateBadge(ref, colors)),
  ];
  if (summary) children.push(div().text_size(TYPE.meta).text_color(colors.muted).child(summary));
  const clickable = Boolean(url) && actions && typeof actions.openUrl === "function";
  const base = v_flex()
    .id(`flints-related-${ref.kind || "issue"}-${number}-${index}`)
    .w_full()
    .px(SPACE.lg)
    .py(SPACE.md)
    .gap(SPACE.xs)
    .children(children);
  if (!clickable) return base;
  return interactiveRow(base, colors, {
    role: "link",
    label: `Open related ${kindLabel} #${number} on GitHub`,
  }).on_click((_e, cx) => actions.openUrl(url, cx));
}

function uniqueRefs(references) {
  const seen = new Map();
  const out = [];
  for (const raw of Array.isArray(references) ? references : []) {
    const ref = asObject(raw);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    if (ref.number == null) continue;
    const key = `${ref.kind || "issue"}:${ref.repo || ""}:${ref.number}`;
    if (seen.has(key)) continue;
    seen.set(key, true);
    out.push(ref);
  }
  return out;
}

export function relatedSection(t, references, actions, _opts = {}) {
  const refs = uniqueRefs(references);
  if (refs.length === 0) return null;
  const c = tokens(t);
  const colors = {
    surface: c.surface,
    fg: c.fg,
    muted: c.muted,
    accent: c.accent,
    hover: c.hover,
    selected: c.selected,
    border: c.borderMuted,
    borderMuted: c.borderMuted,
    open: c.success,
    closed: c.danger,
    merged: c.merged,
  };
  const rowNodes = [];
  refs.forEach((ref, index) => {
    if (rowNodes.length > 0) rowNodes.push(hDivider(colors));
    rowNodes.push(referenceRow(ref, actions, colors, index));
  });
  return v_flex()
    .id("flints-related")
    .gap(SPACE.lg)
    .child(
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .child(icon("repo", 14, colors.muted))
        .child(
          div()
            .text_size(TYPE.bodySmall)
            .font_semibold()
            .text_color(colors.fg)
            .child(`Related issues & PRs (${refs.length})`),
        )
        .child(
          div().text_size(TYPE.meta).text_color(colors.muted).child("linked references & mentions"),
        ),
    )
    .child(card(colors).children(rowNodes));
}

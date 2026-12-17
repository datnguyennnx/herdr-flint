import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { GH } from "../lib/github.js";
import { icon } from "../lib/github-ui.js";
import { relativeTime } from "../lib/format.js";

function palette(t, gh) {
  if (gh) {
    return {
      border: GH.borderMuted,
      bg: GH.canvasDefault,
      subtle: GH.canvasSubtle,
      fg: GH.fgDefault,
      muted: GH.fgMuted,
      accent: GH.accentFg,
      hoverBg: GH.canvasSubtle,
      open: GH.openBg,
      closed: GH.closedBg,
      merged: GH.mergedBg,
      onEmphasis: GH.fgOnEmphasis,
    };
  }
  return {
    border: t.hover,
    bg: t.popover,
    subtle: t.background,
    fg: t.foreground,
    muted: t.dim,
    accent: t.accent,
    hoverBg: t.selected,
    open: t.done,
    closed: t.blocked,
    merged: t.accent,
    onEmphasis: t.background,
  };
}

function authorName(value) {
  if (typeof value === "string") return value;
  return value && typeof value.login === "string" ? value.login : "";
}

function stateBadge(ref, colors) {
  const raw = String(ref.state || "").toUpperCase();
  const label = raw || "OPEN";
  const color = raw === "MERGED" ? colors.merged : raw === "CLOSED" ? colors.closed : colors.open;
  return h_flex()
    .h(18)
    .px(6)
    .rounded(9)
    .items_center()
    .justify_center()
    .flex_none()
    .bg(color)
    .child(div().text_size(9.5).font_semibold().text_color(colors.onEmphasis).child(label));
}

function summaryText(ref) {
  const pieces = [];
  const author = authorName(ref.author);
  if (author) pieces.push(author);
  const updated = relativeTime(ref.updatedAt);
  if (updated) pieces.push(updated);
  if (ref.kind === "pr") {
    pieces.push(`+${ref.additions || 0} −${ref.deletions || 0}`);
    pieces.push(`${ref.changedFiles || 0} files`);
    if (ref.reviewDecision) {
      pieces.push(String(ref.reviewDecision).replace(/_/g, " ").toLowerCase());
    }
    if (ref.headRefName && ref.baseRefName) {
      pieces.push(`${ref.headRefName} → ${ref.baseRefName}`);
    }
  } else if (ref.stateReason) {
    pieces.push(String(ref.stateReason).replace(/_/g, " ").toLowerCase());
  }
  const relation = ref.relation || ref.relations?.[0]?.type || "reference";
  pieces.push(`via ${relation}${ref.source ? ` (${ref.source})` : ""}`);
  return pieces.filter(Boolean).slice(0, 8).join(" · ");
}

function referenceCard(ref, actions, colors) {
  const isPr = ref.kind === "pr";
  const kindLabel = isPr ? "PR" : "issue";
  const summary = summaryText(ref);
  const children = [
    h_flex()
      .items_center()
      .gap(6)
      .child(icon(isPr ? "git-pull-request" : "comment-discussion", 13, colors.muted))
      .child(div().text_size(10.5).font_semibold().text_color(colors.muted).child(isPr ? "PR" : "Issue"))
      .child(
        div()
          .text_size(11)
          .font_family("JetBrains Mono")
          .text_color(colors.muted)
          .child(`#${ref.number}`),
      )
      .child(
        div()
          .text_size(12.5)
          .font_semibold()
          .text_color(colors.fg)
          .flex_1()
          .min_w(0)
          .child(String(ref.title ?? "(untitled)")),
      )
      .child(stateBadge(ref, colors)),
  ];
  if (summary) children.push(div().text_size(11).text_color(colors.muted).child(summary));
  return v_flex()
    .id(`flints-related-${ref.kind || "issue"}-${ref.number}`)
    .border_1()
    .border_color(colors.border)
    .rounded(6)
    .bg(colors.bg)
    .p(10)
    .gap(5)
    .cursor_pointer()
    .hover((s) => s.bg(colors.hoverBg))
    .accessibility_label(`Open related ${kindLabel} #${ref.number}`)
    .on_click((_e, cx) => {
      if (ref.url && actions && typeof actions.openUrl === "function") {
        actions.openUrl(ref.url, cx);
      }
    })
    .children(children);
}

export function relatedSection(t, references, actions, opts = {}) {
  if (!Array.isArray(references) || references.length === 0) return null;
  const refs = references.filter((ref) => ref && typeof ref === "object");
  if (refs.length === 0) return null;
  const colors = palette(t, Boolean(opts.gh));
  return v_flex()
    .id("flints-related")
    .gap(8)
    .child(
      h_flex()
        .items_center()
        .gap(8)
        .child(icon("repo", 14, colors.muted))
        .child(
          div()
            .text_size(12)
            .font_semibold()
            .text_color(colors.fg)
            .child(`Related issues & PRs (${refs.length})`),
        )
        .child(
          div().text_size(10.5).text_color(colors.muted).child("linked references & mentions"),
        ),
    )
    .child(v_flex().gap(8).children(refs.map((ref) => referenceCard(ref, actions, colors))));
}

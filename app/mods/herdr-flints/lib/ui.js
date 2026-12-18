import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { icon } from "./github-ui.js";
import { RADIUS, SPACE, TYPE, CONTROL, labelColors, withAlpha } from "./theme.js";

export { RADIUS, SPACE, TYPE, CONTROL };

function openBorder(c) {
  return withAlpha(c.border, 0);
}

export function toneTokens(c, tone) {
  const key = tone === "fallback" ? "warning" : tone;
  if (key === "error") {
    return { color: c.danger, bg: c.dangerBg, border: withAlpha(c.danger, 0.4), text: c.fg };
  }
  if (key === "warning") {
    return { color: c.warning, bg: c.warningBg, border: withAlpha(c.warning, 0.4), text: c.fg };
  }
  if (key === "success") {
    return { color: c.success, bg: c.successBg, border: withAlpha(c.success, 0.4), text: c.fg };
  }
  if (key === "info") {
    return { color: c.info, bg: c.infoBg, border: withAlpha(c.info, 0.4), text: c.fg };
  }
  return { color: c.muted, bg: c.inset, border: c.borderMuted, text: c.muted };
}

export function card(c, opts = {}) {
  return div()
    .flex()
    .flex_col()
    .w_full()
    .min_w(0)
    .rounded(opts.radius ?? RADIUS.md)
    .border_1()
    .border_color(opts.border ?? c.borderMuted)
    .bg(opts.bg ?? c.surface)
    .overflow_hidden();
}

export function cardHeader(c, opts = {}) {
  return h_flex()
    .h(opts.height ?? CONTROL.header)
    .px(opts.px ?? SPACE.lg)
    .gap(opts.gap ?? SPACE.md)
    .items_center()
    .bg(opts.bg ?? c.subtle);
}

export function hDivider(c) {
  return div().h(1).w_full().bg(c.borderMuted);
}

export function vDivider(c) {
  return div().w(1).self_stretch().bg(c.borderMuted);
}

export function stateMessage(c, message, opts = {}) {
  const tones = toneTokens(c, opts.tone || "muted");
  const base = h_flex()
    .w_full()
    .min_w(0)
    .items_center()
    .gap(SPACE.md)
    .px(SPACE.lg)
    .py(SPACE.md)
    .rounded(opts.radius ?? RADIUS.md)
    .border_1()
    .border_color(tones.border)
    .bg(tones.bg)
    .text_size(TYPE.bodySmall)
    .text_color(tones.text);
  let el = opts.action
    ? base.child(div().flex_1().min_w(0).child(message)).child(opts.action)
    : base.child(message);
  if (opts.id) el = el.id(opts.id);
  return el;
}

export function pill(opts = {}) {
  let el = h_flex()
    .h(opts.height ?? 22)
    .px(opts.px ?? SPACE.md)
    .gap(opts.gap ?? SPACE.xs)
    .rounded(opts.radius ?? RADIUS.pill)
    .items_center()
    .justify_center()
    .flex_none();
  if (opts.bg) el = el.bg(opts.bg);
  if (opts.border) el = el.border_1().border_color(opts.border);
  if (opts.iconName) el = el.child(icon(opts.iconName, opts.iconSize ?? 12, opts.fg));
  let label = div().text_size(opts.size ?? 10.5).text_color(opts.fg).child(opts.text ?? "");
  if (opts.weight === "semibold") label = label.font_semibold();
  else if (opts.weight !== "none") label = label.font_medium();
  el = el.child(label);
  if (opts.id) el = el.id(opts.id);
  if (opts.ariaLabel) el = el.accessibility_label(opts.ariaLabel);
  return el;
}

export function labelPill(c, label, opts = {}) {
  const item = label && typeof label === "object" && !Array.isArray(label) ? label : {};
  const { bg, fg } = labelColors(typeof label === "string" ? label : item, c);
  const text = typeof label === "string" ? label : String(item.name ?? "label");
  return pill({
    text,
    bg,
    fg,
    height: opts.height ?? 22,
    px: opts.px ?? SPACE.md,
    size: opts.size ?? 10.5,
  });
}

export function copyButton(c, opts = {}) {
  if (!opts.value) return null;
  return h_flex()
    .id(opts.id || "flints-copy")
    .h(CONTROL.sm)
    .w(CONTROL.sm)
    .rounded(RADIUS.sm)
    .border_1()
    .border_color(c.borderMuted)
    .bg(c.surface)
    .items_center()
    .justify_center()
    .flex_none()
    .cursor_pointer()
    .role("button")
    .accessibility_label(opts.label || "Copy")
    .hover((s) => s.bg(c.hover))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent))
    .on_click((_e, cx) => {
      if (cx && typeof cx.write_to_clipboard === "function") cx.write_to_clipboard(opts.value);
    })
    .child(icon("copy", 12, c.muted));
}

export function button(c, opts = {}) {
  const disabled = Boolean(opts.disabled);
  let el = h_flex()
    .h(opts.height ?? CONTROL.md)
    .px(opts.px ?? SPACE.lg)
    .gap(opts.gap ?? SPACE.sm)
    .rounded(opts.radius ?? RADIUS.sm)
    .border_1()
    .border_color(opts.border ?? c.borderMuted)
    .bg(opts.bg ?? c.surface)
    .items_center()
    .justify_center()
    .flex_none()
    .cursor_pointer()
    .role(opts.role || "button")
    .accessibility_label(opts.ariaLabel || opts.text || "")
    .hover((s) => s.bg(c.hover))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent));
  if (opts.id) el = el.id(opts.id);
  if (disabled) el = el.disabled(true).opacity(0.5).cursor_not_allowed();
  if (opts.text !== undefined) {
    el = el.child(
      div()
        .text_size(opts.size ?? TYPE.label)
        .font_medium()
        .text_color(opts.fg ?? c.fg)
        .child(opts.text),
    );
  }
  return el;
}

export function chip(c, opts = {}) {
  let el = h_flex()
    .h(opts.height ?? CONTROL.sm)
    .px(opts.px ?? SPACE.md)
    .gap(SPACE.xs)
    .rounded(opts.radius ?? RADIUS.sm)
    .border_1()
    .border_color(opts.border ?? c.borderMuted)
    .bg(opts.bg ?? c.hover)
    .items_center()
    .justify_center()
    .flex_none()
    .cursor_pointer()
    .role(opts.role || "button")
    .accessibility_label(opts.ariaLabel || opts.text || "")
    .hover((s) => s.bg(c.hover))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent));
  if (opts.id) el = el.id(opts.id);
  if (opts.iconName) el = el.child(icon(opts.iconName, opts.iconSize ?? 12, opts.fg ?? c.muted));
  if (opts.text !== undefined) {
    el = el.child(
      div()
        .text_size(opts.size ?? TYPE.meta)
        .font_medium()
        .text_color(opts.fg ?? c.muted)
        .child(opts.text),
    );
  }
  return el;
}

export function iconButton(c, opts = {}) {
  const size = opts.size ?? CONTROL.sm;
  let el = h_flex()
    .h(size)
    .w(opts.width ?? size)
    .rounded(opts.radius ?? RADIUS.sm)
    .border_1()
    .border_color(opts.border ?? c.borderMuted)
    .bg(opts.bg ?? c.surface)
    .items_center()
    .justify_center()
    .flex_none()
    .cursor_pointer()
    .role("button")
    .accessibility_label(opts.label || opts.ariaLabel || "")
    .hover((s) => s.bg(c.hover))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent));
  if (opts.id) el = el.id(opts.id);
  if (opts.disabled) el = el.disabled(true).opacity(0.5).cursor_not_allowed();
  if (opts.child !== undefined) el = el.child(opts.child);
  return el;
}

export function interactiveRow(el, c, opts = {}) {
  let out = el
    .cursor_pointer()
    .rounded(opts.radius ?? RADIUS.sm)
    .border_1()
    .border_color(opts.borderColor ?? openBorder(c))
    .hover((s) => s.bg(opts.hoverBg ?? c.hover))
    .active((s) => s.bg(opts.activeBg ?? c.selected))
    .focus((s) => s.bg(opts.focusBg ?? c.selected).border_color(c.accent));
  if (opts.id) out = out.id(opts.id);
  if (opts.role) out = out.role(opts.role);
  if (opts.label) out = out.accessibility_label(opts.label);
  if (opts.selected !== undefined) out = out.aria_selected(Boolean(opts.selected));
  return out;
}

export function segmented(c, opts = {}) {
  return h_flex()
    .items_center()
    .gap(SPACE.xxs)
    .p(SPACE.xxs)
    .rounded(opts.radius ?? RADIUS.md)
    .border_1()
    .border_color(c.borderMuted)
    .bg(c.inset)
    .role("tab_list");
}

export function segment(c, active, opts = {}) {
  return h_flex()
    .h(opts.height ?? CONTROL.sm)
    .px(opts.px ?? SPACE.md)
    .gap(opts.gap ?? SPACE.sm)
    .rounded(opts.radius ?? RADIUS.sm)
    .border_1()
    .border_color(openBorder(c))
    .bg(active ? c.raised : openBorder(c))
    .items_center()
    .cursor_pointer()
    .role("tab")
    .aria_selected(Boolean(active))
    .hover((s) => s.bg(active ? c.raised : c.hover))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent));
}

export function linkControl(el, c, opts = {}) {
  let out = el
    .cursor_pointer()
    .rounded(RADIUS.xs)
    .border_1()
    .border_color(openBorder(c))
    .hover((s) => s.text_color(opts.hoverColor ?? c.accent))
    .active((s) => s.bg(c.selected))
    .focus((s) => s.text_color(c.fg).bg(c.selected).border_color(c.accent))
    .role("link");
  if (opts.id) out = out.id(opts.id);
  if (opts.label) out = out.accessibility_label(opts.label);
  return out;
}

export function avatarBadge(c, login, size = 24) {
  const name = String(login || "ghost");
  const initial = (name.trim()[0] || "?").toUpperCase();
  return h_flex()
    .w(size)
    .h(size)
    .rounded(RADIUS.pill)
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

import * as gpuiKit from "gpui-kit";
import { h_flex } from "gpui-base";
import { GH } from "../../lib/github.js";
import { icon } from "../../lib/github-ui.js";
import { tokens, withAlpha, RADIUS, SPACE, TYPE, CONTROL } from "../../lib/theme.js";
import { stateMessage } from "../../lib/ui.js";
import { classifySolveResult, classifySolveStatus, SOLVE_STATUS } from "./client.js";

const { div, image, svg } = gpuiKit;
const MOD_ICON_PREFIX = "mods/herdr-flints/";

const AGENT_LOGOS = {
  claude: "claude",
  codex: "codex",
  openai: "codex",
  opencode: "opencode",
  antigravity: "antigravity",
  agy: "antigravity",
  gemini: "gemini",
  googlegemini: "gemini",
  cursor: "cursor",
  copilot: "copilot",
  githubcopilot: "copilot",
  amp: "amp",
  grok: "grok",
  goose: "goose",
  kimi: "kimi",
  pi: "pi",
  omp: "pi",
};

export function validateAgentIconPath(iconPath) {
  const raw = typeof iconPath === "string" ? iconPath.trim() : "";
  if (!raw || raw.length > 240) return null;
  if (raw.startsWith("/") || raw.startsWith("\\") || raw.startsWith("~")) return null;
  if (raw.includes("\\") || raw.includes("?") || raw.includes("#") || raw.includes("://")) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return null;
  if (!raw.startsWith(MOD_ICON_PREFIX) || !raw.toLowerCase().endsWith(".svg")) return null;
  const parts = raw.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return raw;
}

export function agentIconSpec(a) {
  const shared = validateAgentIconPath(a?.icon);
  if (shared) {
    const tint = a.tint === true;
    return {
      kind: tint ? "svg" : "image",
      path: shared,
      size: 14,
      color: tint && typeof a.color === "string" ? a.color : null,
    };
  }
  const slug =
    AGENT_LOGOS[String(a?.key || "").trim().toLowerCase()] ||
    AGENT_LOGOS[String(a?.name || "").trim().toLowerCase()];
  if (!slug) return { kind: "icon", name: "code", size: 12 };
  const path = validateAgentIconPath(`${MOD_ICON_PREFIX}icons/agents/${slug}.svg`);
  if (!path) return { kind: "icon", name: "code", size: 12 };
  return slug === "amp"
    ? { kind: "svg", path, width: 20, height: 11, color: null }
    : { kind: "svg", path, size: 14, color: null };
}

function agentLogo(a, color) {
  const spec = agentIconSpec(a);
  if (spec.kind === "icon") return icon(spec.name, spec.size, color);
  if (spec.kind === "image") return image(spec.path).size(spec.size);
  const stroke = svg(spec.path).text_color(spec.color || color);
  if (spec.width && spec.height) return stroke.w(spec.width).h(spec.height);
  return stroke.size(spec.size || 14);
}

function canSolve(actions) {
  return (
    Boolean(actions) &&
    typeof actions.solve === "function" &&
    typeof actions.openSolveMenu === "function"
  );
}

function palette(t, gh) {
  if (gh) {
    return {
      bg: GH.canvasSubtle,
      raised: GH.timelineBadgeBg,
      inset: GH.canvasSubtle,
      border: GH.borderDefault,
      fg: GH.fgDefault,
      muted: GH.fgMuted,
      danger: GH.dangerFg,
      accent: GH.accentFg,
      warning: GH.attentionFg,
      success: GH.successFg,
      hoverBg: GH.timelineBadgeBg,
      activeBg: GH.accentMutedBg,
      accentBg: GH.accentMutedBg,
      dangerBg: GH.deletionBg,
    };
  }
  const c = tokens(t);
  return {
    bg: c.surface,
    raised: c.raised,
    inset: c.inset,
    border: c.border,
    fg: c.fg,
    muted: c.muted,
    danger: c.danger,
    accent: c.accent,
    warning: c.warning,
    success: c.success,
    hoverBg: c.hover,
    activeBg: c.selected,
    accentBg: c.accentBg,
    dangerBg: c.dangerBg,
  };
}

export function solveButton(t, state, actions, opts = {}) {
  if (!canSolve(actions)) return null;
  const colors = palette(t, Boolean(opts.gh));
  const label = opts.label || "Solve with agent";
  const busy = Boolean(state && state.solveBusy);
  return h_flex()
    .id("flints-solve")
    .h(CONTROL.md)
    .px(SPACE.lg)
    .gap(SPACE.sm)
    .rounded(RADIUS.sm)
    .border_1()
    .border_color(colors.border)
    .bg(colors.bg)
    .items_center()
    .justify_center()
    .cursor_pointer()
    .flex_none()
    .role("button")
    .accessibility_label(label)
    .disabled(busy)
    .opacity(busy ? 0.5 : 1)
    .hover((s) => s.bg(colors.hoverBg).border_color(colors.accent))
    .active((s) => s.bg(colors.activeBg))
    .focus((s) => s.bg(colors.hoverBg).border_color(colors.accent))
    .on_click((_e, cx) => {
      if (!busy) actions.openSolveMenu(cx);
    })
    .children([
      icon(opts.icon || "comment-discussion", 13, colors.muted),
      div()
        .text_size(TYPE.label)
        .font_medium()
        .text_color(colors.fg)
        .child(busy ? "Sending…" : label),
      icon("chevron-down", 12, colors.muted),
    ]);
}

function rescanButton(colors, label, onRescan, busy, id = "flints-solve-rescan") {
  return h_flex()
    .id(id)
    .h(CONTROL.sm)
    .px(SPACE.md)
    .gap(SPACE.xs)
    .rounded(RADIUS.sm)
    .border_1()
    .border_color(colors.border)
    .bg(colors.raised)
    .items_center()
    .justify_center()
    .flex_none()
    .self_start()
    .cursor_pointer()
    .role("button")
    .accessibility_label(label)
    .disabled(Boolean(busy))
    .opacity(busy ? 0.5 : 1)
    .hover((s) => s.bg(colors.hoverBg))
    .active((s) => s.bg(colors.activeBg))
    .focus((s) => s.bg(colors.hoverBg).border_color(colors.accent))
    .on_click((_e, cx) => {
      if (!busy) onRescan(cx);
    })
    .child(div().text_size(TYPE.meta).font_medium().text_color(colors.accent).child(label));
}

export function agentMenu(t, state, onSelect, opts = {}) {
  if (typeof onSelect !== "function") return null;
  const colors = palette(t, Boolean(opts.gh));
  const busy = Boolean(state && state.solveBusy);
  const agents = Array.isArray(state?.solveAgents) ? state.solveAgents : [];
  const onRescan =
    typeof opts.onRescan === "function"
      ? opts.onRescan
      : typeof opts.actions?.rescanSolveAgents === "function"
        ? (cx) => opts.actions.rescanSolveAgents(cx)
        : null;
  const lastKey = opts.lastAgentKey || state?.solveLastAgentKey || null;
  const error = state?.solveAgentsError ? String(state.solveAgentsError) : null;
  const loading = !error && state?.solveAgentsLoaded === false;
  const items =
    agents.length > 0
      ? agents.map((a) => {
          const last = Boolean(lastKey && a.key === lastKey);
          return h_flex()
            .id("solve-agent-" + a.key)
            .h(CONTROL.md)
            .px(SPACE.md)
            .gap(SPACE.md)
            .rounded(RADIUS.sm)
            .border_1()
            .border_color(withAlpha(colors.border, 0))
            .w_full()
            .max_w(260)
            .self_start()
            .items_center()
            .flex_none()
            .cursor_pointer()
            .bg(last ? colors.accentBg : colors.raised)
            .hover((s) => s.bg(colors.hoverBg))
            .active((s) => s.bg(colors.activeBg))
            .focus((s) => s.bg(colors.activeBg).border_color(colors.accent))
            .role("menu_item")
            .aria_selected(last)
            .accessibility_label("Solve with " + (a.name || a.key) + (last ? " (last used)" : ""))
            .on_click((_e, cx) => {
              if (!busy) onSelect(a.key, cx);
            })
            .children([
              h_flex()
                .w(18)
                .h(16)
                .items_center()
                .justify_center()
                .flex_none()
                .child(agentLogo(a, colors.fg)),
              div()
                .text_size(TYPE.label)
                .font_medium()
                .text_color(last ? colors.accent : colors.fg)
                .child(a.name || a.key),
            ]);
        })
      : [
          div()
            .px(SPACE.md)
            .py(SPACE.sm)
            .rounded(RADIUS.sm)
            .w_full()
            .max_w(260)
            .self_start()
            .border_1()
            .border_color(error ? withAlpha(colors.danger, 0.4) : colors.border)
            .bg(error ? colors.dangerBg : colors.inset)
            .text_size(TYPE.meta)
            .text_color(error ? colors.danger : colors.muted)
            .child(error ? `Couldn't load CLI agents: ${error}` : loading ? "Loading CLI agents…" : "No CLI agents installed"),
        ];
  if (error && agents.length > 0) {
    items.push(
      div()
        .px(SPACE.md)
        .py(SPACE.sm)
        .rounded(RADIUS.sm)
        .w_full()
        .max_w(260)
        .self_start()
        .bg(colors.dangerBg)
        .text_size(TYPE.meta)
        .text_color(colors.danger)
        .child(`Couldn't refresh CLI agents: ${error}`),
    );
  }
  if (onRescan && !busy && !loading) {
    items.push(
      rescanButton(
        colors,
        error || agents.length === 0 ? "Retry agent check" : "Rescan agents",
        onRescan,
        busy,
        "solve-agents-rescan",
      ),
    );
  }
  return div()
    .id(opts.id || "flints-solve-menu")
    .flex()
    .flex_col()
    .self_start()
    .w(240)
    .max_w(260)
    .max_h(CONTROL.menuMaxH)
    .overflow_y_scrollbar()
    .gap(SPACE.xxs)
    .p(SPACE.xs)
    .rounded(RADIUS.md)
    .border_1()
    .border_color(colors.border)
    .bg(colors.raised)
    .role("menu")
    .children(items);
}

export function solveMenu(t, state, actions, opts = {}) {
  if (!canSolve(actions)) return null;
  const busy = Boolean(state && state.solveBusy);
  if (!(state && state.solveMenuOpen) || busy) return null;
  const onRescan =
    typeof opts.onRescan === "function"
      ? opts.onRescan
      : typeof actions.rescanSolveAgents === "function"
        ? (cx) => actions.rescanSolveAgents(cx)
        : null;
  return agentMenu(t, state, (key, cx) => actions.solve(key, cx), {
    gh: Boolean(opts.gh),
    id: "flints-solve-menu",
    onRescan,
    lastAgentKey: opts.lastAgentKey || state?.solveLastAgentKey,
  });
}

export function anchoredMenu(trigger, menu, opts = {}) {
  if (!trigger) return null;
  const Popup = gpuiKit.Popup;
  if (Popup && typeof Popup.new === "function") {
    let popup = Popup.new(opts.id || "flints-solve-popup", trigger)
      .flex_none()
      .anchor(opts.anchor || "bottom_right");
    if (menu) popup = popup.content(menu);
    return popup;
  }
  if (!menu) return trigger;
  return h_flex().flex_col().items_start().gap(SPACE.xs).children([trigger, menu]);
}

export function solveStatusView(state) {
  if (!state) return null;
  const result = state.solveResult || state.solveLaunch;
  const warning = state.solveWarning ? String(state.solveWarning) : "";
  const error = state.solveError ? String(state.solveError) : "";
  if (result && typeof result === "object") {
    const status = classifySolveResult(result);
    const degraded = result.degraded === true || status === SOLVE_STATUS.CLIPBOARD_FALLBACK;
    const succeeded = !degraded && result.ok !== false && status === SOLVE_STATUS.STARTED;
    const tone = degraded ? "fallback" : succeeded ? "success" : "error";
    const base = String(result.message || result.error || status);
    const text = warning && warning !== base ? `${base} — ${warning}` : base;
    return {
      status,
      tone: warning && tone === "success" ? "warning" : tone,
      text,
      degraded,
      cause: result.cause || null,
      terminalId: result.terminalId || null,
    };
  }
  if (error) {
    const status = classifySolveStatus(state.solveStatus);
    const text = warning && warning !== error ? `${error} — ${warning}` : error;
    return { status, tone: "error", text, degraded: false, cause: null, terminalId: null };
  }
  if (warning) {
    const status = state.solveStatus
      ? classifySolveStatus(state.solveStatus)
      : SOLVE_STATUS.STARTED;
    const text = state.solveNote ? `${String(state.solveNote)} — ${warning}` : warning;
    return { status, tone: "warning", text, degraded: false, cause: null, terminalId: null };
  }
  if (state.solveNote) {
    return {
      status: SOLVE_STATUS.STARTED,
      tone: "muted",
      text: String(state.solveNote),
      degraded: false,
      cause: null,
      terminalId: null,
    };
  }
  return null;
}

export function solveStatus(t, state, opts = {}) {
  const view = solveStatusView(state);
  if (!view) return null;
  const c = tokens(t);
  const colors = palette(t, Boolean(opts.gh));
  const onRescan =
    typeof opts.onRescan === "function"
      ? opts.onRescan
      : typeof opts.actions?.rescanSolveAgents === "function"
        ? (cx) => opts.actions.rescanSolveAgents(cx)
        : null;
  const cause = view.cause ? classifySolveStatus(view.cause) : "";
  const retryStatuses = [
    SOLVE_STATUS.MISSING_BINARY,
    SOLVE_STATUS.AGENT_UNAVAILABLE,
    SOLVE_STATUS.AGENT_DISCOVERY_FAILED,
  ];
  const retryable =
    (view.tone === "error" || view.tone === "fallback") &&
    (retryStatuses.includes(view.status) || retryStatuses.includes(cause));
  const tone = view.tone === "fallback" ? "warning" : view.tone;
  const action =
    retryable && onRescan
      ? rescanButton(colors, "Retry agent check", onRescan, Boolean(state?.solveBusy))
      : null;
  return stateMessage(c, view.text, { tone, action, id: "flints-solve-status" });
}

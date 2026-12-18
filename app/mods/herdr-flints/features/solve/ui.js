import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { GH } from "../../lib/github.js";
import { icon } from "../../lib/github-ui.js";
import { classifySolveResult, classifySolveStatus, SOLVE_STATUS } from "./client.js";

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
  return gh
    ? {
        bg: GH.canvasSubtle,
        border: GH.borderDefault,
        fg: GH.fgDefault,
        muted: GH.fgMuted,
        danger: GH.dangerFg,
        accent: GH.accentFg,
        warning: GH.attentionFg,
        success: GH.successFg,
        hoverBg: GH.timelineBadgeBg,
      }
    : {
        bg: t.popover,
        border: t.hover,
        fg: t.foreground,
        muted: t.dim,
        danger: t.blocked,
        accent: t.accent,
        warning: t.working || t.blocked,
        success: t.done || t.accent,
        hoverBg: t.hover,
      };
}

export function solveButton(t, state, actions, opts = {}) {
  if (!canSolve(actions)) return null;
  const colors = palette(t, Boolean(opts.gh));
  const label = opts.label || "Solve with agent";
  const busy = Boolean(state && state.solveBusy);
  return h_flex()
    .id("flints-solve")
    .h(26)
    .px(10)
    .gap(6)
    .rounded(6)
    .border_1()
    .border_color(colors.border)
    .bg(colors.bg)
    .items_center()
    .cursor_pointer()
    .flex_none()
    .hover((s) => s.text_color(colors.accent))
    .accessibility_label(label)
    .on_click((_e, cx) => {
      if (!busy) actions.openSolveMenu(cx);
    })
    .children([
      icon(opts.icon || "comment-discussion", 13, colors.muted),
      div()
        .text_size(11.5)
        .font_semibold()
        .text_color(colors.fg)
        .child(busy ? "Sending…" : label),
      icon("chevron-down", 12, colors.muted),
    ]);
}

function rescanButton(colors, label, onRescan, busy, id = "flints-solve-rescan") {
  return h_flex()
    .id(id)
    .h(22)
    .px(7)
    .gap(4)
    .rounded(5)
    .border_1()
    .border_color(colors.border)
    .items_center()
    .cursor_pointer()
    .role("button")
    .hover((s) => s.bg(colors.hoverBg))
    .focus((s) => s.bg(colors.hoverBg))
    .accessibility_label(label)
    .on_click((_e, cx) => {
      if (!busy) onRescan(cx);
    })
    .child(div().text_size(10.5).font_medium().text_color(colors.accent).child(label));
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
            .h(26)
            .px(7)
            .gap(5)
            .rounded(5)
            .items_center()
            .cursor_pointer()
            .bg(last ? colors.hoverBg : colors.bg)
            .hover((s) => s.bg(colors.hoverBg))
            .focus((s) => s.bg(colors.hoverBg))
            .role("button")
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
                .text_size(11)
                .font_medium()
                .text_color(last ? colors.accent : colors.fg)
                .child(a.name || a.key),
            ]);
        })
      : [
          div()
            .px(4)
            .py(2)
            .text_size(11)
            .text_color(error ? colors.danger : colors.muted)
            .child(error ? `Couldn't load CLI agents: ${error}` : loading ? "Loading CLI agents…" : "No CLI agents installed"),
        ];
  if (error && agents.length > 0) {
    items.push(
      div()
        .px(4)
        .py(2)
        .text_size(10.5)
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
  return h_flex()
    .id(opts.id || "flints-solve-menu")
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(4)
    .p(4)
    .rounded(6)
    .border_1()
    .border_color(colors.border)
    .bg(colors.bg)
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

function toneColor(colors, tone) {
  if (tone === "error") return colors.danger;
  if (tone === "fallback" || tone === "warning") return colors.warning;
  if (tone === "success") return colors.success;
  return colors.muted;
}

export function solveStatus(t, state, opts = {}) {
  const view = solveStatusView(state);
  if (!view) return null;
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
  if (retryable && onRescan) {
    return h_flex()
      .w_full()
      .items_center()
      .gap(8)
      .flex_wrap()
      .children([
        div().text_size(11).text_color(toneColor(colors, view.tone)).child(view.text),
        rescanButton(colors, "Retry agent check", onRescan, Boolean(state?.solveBusy)),
      ]);
  }
  return div()
    .w_full()
    .text_size(11)
    .text_color(toneColor(colors, view.tone))
    .child(view.text);
}

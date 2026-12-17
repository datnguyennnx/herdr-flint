import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { GH } from "../../lib/github.js";
import { icon } from "../../lib/github-ui.js";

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

function agentLogo(a, color) {
  const shared = typeof a?.icon === "string" ? a.icon.trim() : "";
  if (shared) {
    return a.tint === true
      ? svg(shared).size(14).text_color(a.color || color)
      : image(shared).size(14);
  }
  const slug =
    AGENT_LOGOS[String(a?.key || "").trim().toLowerCase()] ||
    AGENT_LOGOS[String(a?.name || "").trim().toLowerCase()];
  if (!slug) return icon("code", 12, color);
  const path = `mods/herdr-flints/icons/agents/${slug}.svg`;
  return slug === "amp"
    ? svg(path).w(20).h(11).text_color(color)
    : svg(path).size(14).text_color(color);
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
        hoverBg: GH.timelineBadgeBg,
      }
    : {
        bg: t.popover,
        border: t.hover,
        fg: t.foreground,
        muted: t.dim,
        danger: t.blocked,
        accent: t.accent,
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

export function agentMenu(t, state, onSelect, opts = {}) {
  if (typeof onSelect !== "function") return null;
  const colors = palette(t, Boolean(opts.gh));
  const busy = Boolean(state && state.solveBusy);
  const agents = Array.isArray(state?.solveAgents) ? state.solveAgents : [];
  const items =
    agents.length > 0
      ? agents.map((a) =>
          h_flex()
            .id("solve-agent-" + a.key)
            .h(26)
            .px(7)
            .gap(5)
            .rounded(5)
            .items_center()
            .cursor_pointer()
            .hover((s) => s.bg(colors.hoverBg))
            .accessibility_label("Solve with " + (a.name || a.key))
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
                .text_color(colors.fg)
                .child(a.name || a.key),
            ]),
        )
      : [
          div()
            .px(4)
            .py(2)
            .text_size(11)
            .text_color(colors.muted)
            .child(
              state?.solveAgentsLoaded === false
                ? "Loading CLI agents…"
                : "No CLI agents installed",
            ),
        ];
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
  return agentMenu(t, state, (key, cx) => actions.solve(key, cx), {
    gh: Boolean(opts.gh),
    id: "flints-solve-menu",
  });
}

export function solveStatus(t, state, opts = {}) {
  const error = state?.solveError;
  const note = state?.solveNote;
  if (!error && !note) return null;
  const colors = palette(t, Boolean(opts.gh));
  return div()
    .w_full()
    .text_size(11)
    .text_color(error ? colors.danger : colors.muted)
    .child(String(error || note));
}

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { issueMeta, issueTitle, prMeta, prTitle } from "../lib/format.js";
import { tokens } from "../lib/theme.js";
import {
  RADIUS, SPACE, TYPE, CONTROL, button, chip, hDivider, iconButton, interactiveRow, segmented,
  segment, stateMessage,
} from "../lib/ui.js";
import { icon } from "../lib/github-ui.js";
import { filterItems } from "../lib/search.js";
import { sameSolveTarget, targetFromItem } from "../core/state.js";
import { agentMenu, anchoredMenu, solveStatus } from "../features/solve/ui.js";

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function queryOf(state) {
  const raw = state && typeof state === "object"
    ? (state.query ?? state.searchQuery ?? "")
    : "";
  return text(raw).trim();
}

function safeItem(item) {
  const obj = asObject(item);
  const author =
    typeof obj.author === "string" ? { login: obj.author } : asObject(obj.author);
  const labels = Array.isArray(obj.labels)
    ? obj.labels.filter((label) => label && typeof label === "object" && typeof label.name === "string")
    : [];
  return {
    ...obj,
    number: obj.number ?? "?",
    title: text(obj.title, "(untitled)"),
    author,
    labels,
    updatedAt: obj.updatedAt ?? obj.updated_at ?? null,
    headRefName: text(obj.headRefName),
    baseRefName: text(obj.baseRefName),
    isDraft: Boolean(obj.isDraft),
  };
}

function uniqueKey(prefix, value, index, seen) {
  const base = `${prefix}-${value ?? index}`;
  const count = seen.get(base) || 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

function itemTarget(item, kind, state) {
  try {
    return targetFromItem(item, kind === "pr" ? "pr" : "issue", state?.repo ?? null);
  } catch {
    return null;
  }
}

function isSolveMenuActive(state, target) {
  if (!state || !state.solveMenuOpen || state.solveBusy) return false;
  return Boolean(target && sameSolveTarget(state.solveTarget, target));
}

function toggleSolveFor(actions, target, cx) {
  if (!target) return;
  actions.toggleListSolveTarget(target, cx);
}

function solveFor(actions, target, agentKey, cx) {
  if (!target) return;
  actions.solveListTarget(target, agentKey, cx);
}

function tabButton(c, actions, tab, label, active) {
  let caption = div().text_size(TYPE.bodySmall).text_color(active ? c.fg : c.muted);
  caption = active ? caption.font_semibold() : caption.hover((s) => s.text_color(c.fg));
  return segment(c, active)
    .id(`tab-${tab}`)
    .accessibility_label(label)
    .on_click((_event, cx) => actions.switchTab(tab, cx))
    .child(caption.child(label));
}

function searchRegion(c, state, actions, searchInput, query) {
  const focused = Boolean(state.searchFocused);
  let region = h_flex()
    .id("flints-search")
    .role("search")
    .w_full()
    .min_w(0)
    .items_center()
    .gap(SPACE.sm)
    .px(SPACE.sm)
    .h(CONTROL.md)
    .rounded(RADIUS.sm)
    .border_1()
    .border_color(focused ? c.accent : c.borderMuted)
    .bg(focused ? c.raised : c.inset);
  if (searchInput) {
    region = region.child(
      div()
        .flex_1()
        .min_w(0)
        .child(
          Input.new(searchInput)
            .id("flints-search-input")
            .accessibility_label("Search issues and pull requests")
            .w_full(),
        ),
    );
  }
  if (query) {
    region = region.child(
      button(c, {
        id: "flints-search-clear",
        text: "Clear",
        ariaLabel: "Clear search",
        height: CONTROL.sm,
        px: SPACE.md,
      }).on_click((_event, cx) => {
        if (actions && typeof actions.clearSearch === "function") actions.clearSearch(cx);
      }),
    );
  }
  return region;
}

function header(c, state, actions, tab, searchInput, query) {
  const repo = asObject(state.repo);
  const owner = text(repo.owner);
  const name = text(repo.repo || repo.name);
  const repoLabel = owner && name ? `${owner}/${name}` : "Flints";
  return v_flex()
    .gap(SPACE.md)
    .child(
      div()
        .min_w(0)
        .text_size(TYPE.rowTitle)
        .font_semibold()
        .text_color(c.fg)
        .truncate()
        .child(repoLabel),
    )
    .child(searchRegion(c, state, actions, searchInput, query))
    .child(
      segmented(c).children([
        tabButton(c, actions, "issues", "Issue", tab === "issues"),
        tabButton(c, actions, "prs", "PR", tab === "prs"),
      ]),
    );
}

function previewChip(c, actions, item, index, idPrefix, label) {
  return chip(c, {
    id: `${idPrefix}-${item.number ?? "x"}-${index}`,
    height: CONTROL.sm,
    px: SPACE.md,
    radius: RADIUS.sm,
    bg: c.hover,
    fg: c.muted,
    text: "↗",
    ariaLabel: label,
  })
    .hover((s) => s.bg(c.selected))
    .focus((s) => s.bg(c.selected).border_color(c.accent))
    .on_click((event, cx) => {
      cx.stop_propagation();
      actions.open(index, cx);
    });
}

function cardShell(c, state, id, index) {
  const selected = index === state.selected;
  const base = h_flex()
    .id(id)
    .w_full()
    .items_center()
    .gap(SPACE.md)
    .px(SPACE.lg)
    .py(SPACE.md)
    .rounded(RADIUS.md)
    .bg(selected ? c.selected : c.surface)
    .role("list_item")
    .aria_selected(selected);
  return interactiveRow(base, c, {
    radius: RADIUS.md,
    borderColor: c.borderMuted,
    hoverBg: selected ? c.selected : c.hover,
    activeBg: c.selected,
    focusBg: selected ? c.selected : c.hover,
  });
}

function cardBody(c, title, meta) {
  return v_flex()
    .flex_1()
    .min_w(0)
    .gap(SPACE.xs)
    .child(
      div()
        .min_w(0)
        .text_size(TYPE.rowTitle)
        .font_semibold()
        .text_color(c.fg)
        .truncate()
        .child(title),
    )
    .child(div().text_size(TYPE.meta).text_color(c.muted).truncate().child(meta));
}

function solveChip(c, state, actions, index, item, kind, target, menu) {
  const active = isSolveMenuActive(state, target);
  const label =
    kind === "pr"
      ? `Triage pull request #${item.number} with agent`
      : `Triage issue #${item.number} with agent`;
  const trigger = iconButton(c, {
    id: `list-triage-${kind}-${item.number ?? "x"}-${index}`,
    size: CONTROL.sm,
    label,
    border: active ? c.accent : c.borderMuted,
    bg: active ? c.selected : c.surface,
    child: icon("triage", 13, active ? c.accent : c.muted),
  })
    .hover((s) => s.bg(c.hover))
    .focus((s) => s.bg(c.selected).border_color(c.accent))
    .on_click((event, cx) => {
      cx.stop_propagation();
      toggleSolveFor(actions, target, cx);
    });
  return anchoredMenu(trigger, menu, {
    id: `flints-list-solve-popup-${index}`,
    anchor: "top_right",
  });
}

function cardTrailing(c, state, actions, item, index, idPrefix, label, kind, target, menu) {
  return h_flex()
    .flex_none()
    .items_center()
    .gap(SPACE.xs)
    .child(previewChip(c, actions, item, index, idPrefix, label))
    .child(solveChip(c, state, actions, index, item, kind, target, menu));
}

function issueCard(c, state, actions, item, index, key, target, menu) {
  const safe = safeItem(item);
  return cardShell(c, state, key, index)
    .accessibility_label(`Issue #${safe.number}: ${safe.title}`)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(c, issueTitle(safe), issueMeta(safe)))
    .child(
      cardTrailing(c, state, actions, safe, index, "preview", "Preview issue", "issue", target, menu),
    );
}

function prCard(c, state, actions, item, index, key, target, menu) {
  const safe = safeItem(item);
  return cardShell(c, state, key, index)
    .accessibility_label(`Pull request #${safe.number}: ${safe.title}`)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(c, prTitle(safe), prMeta(safe)))
    .child(
      cardTrailing(
        c, state, actions, safe, index, "pr-preview", "Preview pull request", "pr", target, menu,
      ),
    );
}

function rows(t, c, state, actions, items, isPr) {
  const seen = new Map();
  const kind = isPr ? "pr" : "issue";
  return v_flex()
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .gap(SPACE.xs)
    .role("list")
    .accessibility_label(isPr ? "Pull requests" : "Issues")
    .children(
      items.map((raw, index) => {
        const item = safeItem(raw);
        const key = uniqueKey(isPr ? "pr" : "issue", item.number, index, seen);
        const target = itemTarget(item, kind, state);
        const menu = isSolveMenuActive(state, target)
          ? agentMenu(
              t,
              state,
              (keyName, cx) => solveFor(actions, target, keyName, cx),
              {
                id: "flints-list-solve-menu-" + index,
                actions,
                lastAgentKey: state.solveLastAgentKey || null,
              },
            )
          : null;
        return isPr
          ? prCard(c, state, actions, item, index, key, target, menu)
          : issueCard(c, state, actions, item, index, key, target, menu);
      }),
    );
}

function retry(c, actions) {
  return button(c, {
    id: "flints-list-retry",
    text: "Retry",
    ariaLabel: "Retry loading",
  }).on_click((_event, cx) => actions.refresh(cx));
}

export function renderList({ theme: t, state, actions, searchInput }) {
  const c = tokens(t);
  const tab = state.tab === "prs" ? "prs" : "issues";
  const isPr = tab === "prs";
  const query = queryOf(state);
  const source = isPr ? state.prItems : state.items;
  const allItems = Array.isArray(source) ? source : [];
  const items = filterItems(allItems, query);
  const error = isPr ? state.prError : state.error;
  const loading = isPr ? state.prLoading : state.loading;
  const nodes = [header(c, state, actions, tab, searchInput, query), hDivider(c)];
  const status = solveStatus(t, state, { actions });
  if (status) nodes.push(status);
  const hasItems = items.length > 0;
  if (hasItems) nodes.push(rows(t, c, state, actions, items, isPr));
  if (error) {
    nodes.push(
      stateMessage(c, text(error), {
        tone: "error",
        action: retry(c, actions),
      }),
    );
  } else if (loading) {
    nodes.push(stateMessage(c, isPr ? "Loading pull requests…" : "Loading issues…"));
  } else if (!hasItems) {
    const message = query
      ? isPr ? `No pull requests match “${query}”.` : `No issues match “${query}”.`
      : isPr ? "No open pull requests." : "No open issues.";
    nodes.push(stateMessage(c, message));
  }
  return nodes;
}

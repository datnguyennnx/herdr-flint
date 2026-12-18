import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { issueMeta, issueTitle, prMeta, prTitle } from "../lib/format.js";
import { icon } from "../lib/github-ui.js";
import { solveTargetKey, sameSolveTarget, targetFromItem } from "../core/state.js";
import { agentMenu, solveStatus } from "../features/solve/ui.js";

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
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

function isSolveMenuActive(state, target, index) {
  if (!state || !state.solveMenuOpen || state.solveBusy) return false;
  const selected = state.solveTarget;
  if (selected && typeof selected === "object") {
    return Boolean(target && sameSolveTarget(selected, target));
  }
  if (typeof selected === "string") {
    return Boolean(target && solveTargetKey(target) === selected.trim());
  }
  if (typeof selected === "number") return selected === index;
  return false;
}

function toggleSolveFor(actions, target, index, cx) {
  if (target && typeof actions.toggleListSolveTarget === "function") {
    return actions.toggleListSolveTarget(target, cx);
  }
  return actions.toggleListSolveMenu(index, cx);
}

function solveFor(actions, target, index, agentKey, cx) {
  if (target && typeof actions.solveListTarget === "function") {
    return actions.solveListTarget(target, agentKey, cx);
  }
  return actions.solveListItem(index, agentKey, cx);
}

function tabButton(t, actions, tab, label, active) {
  let caption = div().text_size(13).text_color(active ? t.foreground : t.dim);
  caption = active ? caption.font_semibold() : caption.hover((s) => s.text_color(t.foreground));
  return v_flex()
    .id(`tab-${tab}`)
    .gap(4)
    .py(2)
    .cursor_pointer()
    .role("tab")
    .aria_selected(active)
    .accessibility_label(label)
    .focus((s) => s.bg(t.selected))
    .on_click((_event, cx) => actions.switchTab(tab, cx))
    .child(caption.child(label))
    .child(div().h(2).rounded(1).bg(active ? t.accent : t.hover));
}

function header(t, state, actions, tab) {
  const repo = asObject(state.repo);
  const owner = text(repo.owner);
  const name = text(repo.repo || repo.name);
  const repoLabel = owner && name ? `${owner}/${name}` : "Flints";
  return v_flex()
    .gap(8)
    .child(
      div()
        .min_w(0)
        .text_size(13.5)
        .font_semibold()
        .text_color(t.foreground)
        .truncate()
        .child(repoLabel),
    )
    .child(
      h_flex()
        .items_center()
        .gap(14)
        .role("tab_list")
        .child(tabButton(t, actions, "issues", "Issue", tab === "issues"))
        .child(tabButton(t, actions, "prs", "PR", tab === "prs")),
    );
}

function previewChip(t, actions, item, index, idPrefix, label) {
  return div()
    .id(`${idPrefix}-${item.number ?? "x"}-${index}`)
    .h(24)
    .px(8)
    .rounded(6)
    .bg(t.hover)
    .text_color(t.muted)
    .hover((s) => s.bg(t.selected).text_color(t.foreground))
    .focus((s) => s.bg(t.selected).text_color(t.foreground))
    .role("button")
    .on_click((event, cx) => {
      cx.stop_propagation();
      actions.open(index, cx);
    })
    .accessibility_label(label)
    .child("↗");
}

function cardShell(t, state, id, index) {
  const base = h_flex()
    .id(id)
    .items_center()
    .gap(10)
    .py(9)
    .px(10)
    .rounded(10)
    .cursor_pointer()
    .role("list_item")
    .aria_selected(index === state.selected)
    .focus((s) => s.bg(t.selected));
  return index === state.selected ? base.bg(t.selected) : base.hover((s) => s.bg(t.hover));
}

function cardBody(t, title, meta) {
  return v_flex()
    .flex_1()
    .min_w(0)
    .gap(2)
    .child(
      div()
        .min_w(0)
        .text_size(13)
        .font_semibold()
        .text_color(t.foreground)
        .truncate()
        .child(title),
    )
    .child(div().text_size(11).text_color(t.dim).truncate().child(meta));
}

function solveChip(t, state, actions, index, item, kind, target) {
  const active = isSolveMenuActive(state, target, index);
  const label =
    kind === "pr"
      ? `Triage pull request #${item.number} with agent`
      : `Triage issue #${item.number} with agent`;
  return h_flex()
    .id(`list-triage-${kind}-${item.number ?? "x"}-${index}`)
    .h(24)
    .w(24)
    .rounded(6)
    .items_center()
    .justify_center()
    .cursor_pointer()
    .role("button")
    .bg(active ? t.selected : t.hover)
    .hover((s) => s.bg(t.selected))
    .focus((s) => s.bg(t.selected))
    .accessibility_label(label)
    .on_click((event, cx) => {
      cx.stop_propagation();
      toggleSolveFor(actions, target, index, cx);
    })
    .child(icon("triage", 13, active ? t.accent : t.dim));
}

function cardTrailing(t, state, actions, item, index, idPrefix, label, kind, target) {
  return h_flex()
    .flex_none()
    .items_center()
    .gap(4)
    .child(previewChip(t, actions, item, index, idPrefix, label))
    .child(solveChip(t, state, actions, index, item, kind, target));
}

function issueCard(t, state, actions, item, index, key, target) {
  const safe = safeItem(item);
  return cardShell(t, state, key, index)
    .accessibility_label(`Issue #${safe.number}: ${safe.title}`)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(t, issueTitle(safe), issueMeta(safe)))
    .child(cardTrailing(t, state, actions, safe, index, "preview", "Preview issue", "issue", target));
}

function prCard(t, state, actions, item, index, key, target) {
  const safe = safeItem(item);
  return cardShell(t, state, key, index)
    .accessibility_label(`Pull request #${safe.number}: ${safe.title}`)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(t, prTitle(safe), prMeta(safe)))
    .child(
      cardTrailing(t, state, actions, safe, index, "pr-preview", "Preview pull request", "pr", target),
    );
}

function rows(t, state, actions, items, isPr) {
  const seen = new Map();
  const kind = isPr ? "pr" : "issue";
  return v_flex()
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .gap(2)
    .role("list")
    .accessibility_label(isPr ? "Pull requests" : "Issues")
    .children(
      items.map((raw, index) => {
        const item = safeItem(raw);
        const key = uniqueKey(isPr ? "pr" : "issue", item.number, index, seen);
        const target = itemTarget(item, kind, state);
        const card = isPr
          ? prCard(t, state, actions, item, index, key, target)
          : issueCard(t, state, actions, item, index, key, target);
        const menu = isSolveMenuActive(state, target, index)
          ? agentMenu(
              t,
              state,
              (keyName, cx) => solveFor(actions, target, index, keyName, cx),
              {
                gh: false,
                id: "flints-list-solve-menu-" + index,
                actions,
                lastAgentKey: state.solveLastAgentKey || null,
              },
            )
          : null;
        return v_flex().gap(4).children(menu ? [card, menu] : [card]);
      }),
    );
}

function retry(t, actions) {
  return h_flex()
    .items_center()
    .gap(8)
    .child(actions.chip("Retry", (_event, cx) => actions.refresh(cx)));
}

export function renderList({ theme: t, state, actions }) {
  const tab = state.tab === "prs" ? "prs" : "issues";
  const isPr = tab === "prs";
  const source = isPr ? state.prItems : state.items;
  const items = Array.isArray(source) ? source : [];
  const error = isPr ? state.prError : state.error;
  const loading = isPr ? state.prLoading : state.loading;
  const nodes = [header(t, state, actions, tab), div().h(1).bg(t.hover)];
  const status = solveStatus(t, state, { gh: false, actions });
  if (status) nodes.push(status);
  const hasItems = items.length > 0;
  if (hasItems) nodes.push(rows(t, state, actions, items, isPr));
  if (error) {
    nodes.push(div().text_size(12).text_color(t.foreground).child(text(error)));
    nodes.push(retry(t, actions));
  } else if (loading) {
    nodes.push(actions.dim(isPr ? "Loading pull requests…" : "Loading issues…"));
  } else if (!hasItems) {
    nodes.push(actions.dim(isPr ? "No open pull requests." : "No open issues."));
  }
  return nodes;
}

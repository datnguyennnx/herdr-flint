import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { issueMeta, issueTitle, prMeta, prTitle } from "../lib/format.js";
import { icon } from "../lib/github-ui.js";
import { agentMenu, solveStatus } from "../features/solve/ui.js";

function tabButton(t, actions, tab, label, active) {
  let caption = div().text_size(13).text_color(active ? t.foreground : t.dim);
  caption = active ? caption.font_semibold() : caption.hover((s) => s.text_color(t.foreground));
  return v_flex()
    .id(`tab-${tab}`)
    .gap(4)
    .py(2)
    .cursor_pointer()
    .on_click((_event, cx) => actions.switchTab(tab, cx))
    .child(caption.child(label))
    .child(div().h(2).rounded(1).bg(active ? t.accent : t.hover));
}

function header(t, state, actions, tab) {
  const repoLabel = state.repo ? `${state.repo.owner}/${state.repo.repo}` : "Flints";
  return v_flex()
    .gap(8)
    .child(
      div()
        .min_w(0)
        .text_size(13.5)
        .font_semibold()
        .text_color(t.foreground)
        .child(repoLabel),
    )
    .child(
      h_flex()
        .items_center()
        .gap(14)
        .child(tabButton(t, actions, "issues", "Issue", tab === "issues"))
        .child(tabButton(t, actions, "prs", "PR", tab === "prs")),
    );
}

function previewChip(t, actions, item, index, idPrefix, label) {
  return div()
    .id(`${idPrefix}-${item.number}`)
    .h(24)
    .px(8)
    .rounded(6)
    .bg(t.hover)
    .text_color(t.muted)
    .hover((s) => s.bg(t.selected).text_color(t.foreground))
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
    .cursor_pointer();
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
        .child(title),
    )
    .child(div().text_size(11).text_color(t.dim).child(meta));
}

function solveChip(t, state, actions, index, item, kind) {
  const active = Boolean(state.solveMenuOpen && state.solveTarget === index && !state.solveBusy);
  const label =
    kind === "pr"
      ? `Triage pull request #${item.number} with agent`
      : `Triage issue #${item.number} with agent`;
  return h_flex()
    .id(`list-triage-${kind}-${item.number}`)
    .h(24)
    .w(24)
    .rounded(6)
    .items_center()
    .justify_center()
    .cursor_pointer()
    .bg(active ? t.selected : t.hover)
    .hover((s) => s.bg(t.selected))
    .accessibility_label(label)
    .on_click((event, cx) => {
      cx.stop_propagation();
      actions.toggleListSolveMenu(index, cx);
    })
    .child(icon("triage", 13, active ? t.accent : t.dim));
}

function cardTrailing(t, state, actions, item, index, idPrefix, label, kind) {
  return h_flex()
    .flex_none()
    .items_center()
    .gap(4)
    .child(previewChip(t, actions, item, index, idPrefix, label))
    .child(solveChip(t, state, actions, index, item, kind));
}

function issueCard(t, state, actions, item, index) {
  return cardShell(t, state, `issue-${item.number}`, index)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(t, issueTitle(item), issueMeta(item)))
    .child(cardTrailing(t, state, actions, item, index, "preview", "Preview issue", "issue"));
}

function prCard(t, state, actions, item, index) {
  return cardShell(t, state, `pr-${item.number}`, index)
    .on_click((_event, cx) => actions.open(index, cx))
    .child(cardBody(t, prTitle(item), prMeta(item)))
    .child(
      cardTrailing(t, state, actions, item, index, "pr-preview", "Preview pull request", "pr"),
    );
}

function rows(t, state, actions, items, isPr) {
  return v_flex()
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .gap(2)
    .children(
      items.map((item, index) => {
        const card = isPr
          ? prCard(t, state, actions, item, index)
          : issueCard(t, state, actions, item, index);
        const menu =
          state.solveMenuOpen && state.solveTarget === index && !state.solveBusy
            ? agentMenu(t, state, (key, cx) => actions.solveListItem(index, key, cx), {
                gh: false,
                id: "flints-list-solve-menu-" + index,
              })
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
  const status = solveStatus(t, state, { gh: false });
  if (status) nodes.push(status);
  const hasItems = items.length > 0;
  if (hasItems) nodes.push(rows(t, state, actions, items, isPr));
  if (error) {
    nodes.push(div().text_size(12).text_color(t.foreground).child(error));
    nodes.push(retry(t, actions));
  } else if (loading) {
    nodes.push(actions.dim(isPr ? "Loading pull requests…" : "Loading issues…"));
  } else if (!hasItems) {
    nodes.push(actions.dim(isPr ? "No open pull requests." : "No open issues."));
  }
  return nodes;
}

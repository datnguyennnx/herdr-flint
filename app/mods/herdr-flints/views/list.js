import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { issueMeta, issueTitle } from "../lib/format.js";

function header(t, state, compact) {
  const nodes = [];
  if (!compact) nodes.push(div().text_size(14.5).font_semibold().child("Issues"));
  nodes.push(
    div()
      .min_w(0)
      .text_size(11)
      .text_color(t.dim)
      .child(state.repo ? `${state.repo.owner}/${state.repo.repo}` : ""),
  );
  return h_flex().items_center().gap(8).children(nodes);
}

function previewChip(t, actions, item, index) {
  return div()
    .id(`preview-${item.number}`)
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
    .accessibility_label("Preview issue")
    .child("↗");
}

function issueCard(t, state, actions, item, index) {
  const base = h_flex()
    .id(`issue-${item.number}`)
    .items_center()
    .gap(10)
    .py(9)
    .px(10)
    .rounded(10)
    .cursor_pointer();
  const card = index === state.selected ? base.bg(t.selected) : base.hover((s) => s.bg(t.hover));
  return card
    .on_click((_event, cx) => actions.open(index, cx))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(
          div()
            .min_w(0)
            .text_size(13)
            .font_semibold()
            .text_color(t.foreground)
            .child(issueTitle(item)),
        )
        .child(div().text_size(11).text_color(t.dim).child(issueMeta(item))),
    )
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .gap(4)
        .child(previewChip(t, actions, item, index)),
    );
}

function rows(t, state, actions) {
  return v_flex()
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .gap(2)
    .children(state.items.map((item, index) => issueCard(t, state, actions, item, index)));
}

function retry(t, actions) {
  return h_flex()
    .items_center()
    .gap(8)
    .child(actions.chip("Retry", (_event, cx) => actions.refresh(cx)));
}

export function renderList({ theme: t, state, actions, mode }) {
  const compact = mode === "dropdown";
  const nodes = [header(t, state, compact), div().h(1).bg(t.hover)];
  const hasItems = state.items.length > 0;
  if (hasItems) nodes.push(rows(t, state, actions));
  if (state.error) {
    nodes.push(div().text_size(12).text_color(t.foreground).child(state.error));
    nodes.push(retry(t, actions));
  } else if (state.loading) {
    nodes.push(actions.dim("Loading issues…"));
  } else if (!hasItems) {
    nodes.push(actions.dim("No open issues."));
  }
  nodes.push(
    div()
      .px(12)
      .py(10)
      .text_size(11)
      .text_color(t.muted)
      .child("↑↓ select · Enter preview · auto 30s"),
  );
  return nodes;
}

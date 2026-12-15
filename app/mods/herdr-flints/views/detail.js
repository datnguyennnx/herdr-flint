import { div } from "gpui-kit";
import { v_flex, h_flex, EditorState } from "gpui-base";
import { detailMeta, issueHeading } from "../lib/format.js";
import { splitMarkdown, proseElement, codeElement, languageFor } from "../lib/markdown.js";

function syntaxFor(t) {
  return {
    keyword: t.ansi5,
    string: t.ansi2,
    comment: t.dim,
    function: t.ansi4,
    type: t.ansi3,
    number: t.ansi1,
    constant: t.ansi6,
  };
}

export function prepareDetail(t, issue) {
  const blocks = splitMarkdown(issue.body || "(no description)");
  const codeStates = blocks
    .filter((block) => block.type === "code")
    .map((block) =>
      EditorState.new({
        language: block.language ?? languageFor(block.lang),
        value: block.value,
        readonly: true,
        syntax: syntaxFor(t),
      }),
    );
  return { blocks, codeStates };
}

function header(t, state) {
  const children = [
    div()
      .min_w(0)
      .text_size(15)
      .font_semibold()
      .child(issueHeading(state.issue)),
  ];
  if (state.issue) {
    children.push(div().text_size(11).text_color(t.dim).child(detailMeta(state.issue)));
  }
  return v_flex().p(16).gap(8).children(children);
}

function body(t, state, actions) {
  const blocks = state.blocks ?? [];
  const wrapper = v_flex().flex_1().min_h(0).overflow_y_scrollbar();
  if (blocks.length === 0) return wrapper.children([actions.dim("Loading issue…")]);
  const idPrefix = `flints-issue-${state.issue.number}`;
  let codeIndex = 0;
  const nodes = blocks.map((block, index) => {
    if (block.type === "code") {
      const element = codeElement(
        t,
        `${idPrefix}-code-${index}`,
        block.lang,
        state.codeStates?.[codeIndex],
        block.lineCount,
      );
      codeIndex += 1;
      return element;
    }
    return proseElement(t, `${idPrefix}-md-${index}`, block.text);
  });
  return wrapper.children([v_flex().gap(10).children(nodes)]);
}

function retry(t, actions) {
  return h_flex()
    .items_center()
    .gap(8)
    .child(actions.chip("Retry", (_event, cx) => actions.refresh(cx)));
}

export function renderDetail({ theme: t, state, actions }) {
  const nodes = [header(t, state), div().h(1).bg(t.hover)];
  const content = [];
  if (state.issue) {
    content.push(body(t, state, actions));
  }
  if (state.error) {
    content.push(div().text_size(12).text_color(t.foreground).child(state.error));
    content.push(retry(t, actions));
  } else if (state.loading && !state.issue) {
    content.push(actions.dim("Loading issue…"));
  } else if (!state.issue) {
    content.push(actions.dim("Issue not available."));
  }
  nodes.push(v_flex().flex_1().min_h(0).gap(8).p(16).children(content));
  return nodes;
}

import { div } from "gpui-kit";
import { v_flex, TextView, Editor } from "gpui-base";

const FENCE = /```([^\n]*)\n([\s\S]*?)(?:\n```|$)/g;

const LANG = {
  ts: "js",
  tsx: "js",
  mts: "js",
  cts: "js",
  jsx: "js",
  mjs: "js",
  toml: "yaml",
  jsonc: "json",
  svelte: "html",
  vue: "html",
};

export function languageFor(lang) {
  const key = String(lang ?? "").trim().toLowerCase();
  return LANG[key] ?? (key || "text");
}

export function splitMarkdown(text) {
  const source = String(text ?? "");
  const blocks = [];
  let cursor = 0;
  let match;
  FENCE.lastIndex = 0;
  while ((match = FENCE.exec(source)) !== null) {
    const before = source.slice(cursor, match.index);
    if (before.trim()) blocks.push({ type: "prose", text: before });
    const value = match[2];
    const lang = match[1].trim();
    blocks.push({
      type: "code",
      lang,
      language: languageFor(lang),
      value,
      lineCount: Math.max(1, value.replace(/\n+$/, "").split("\n").length),
    });
    cursor = FENCE.lastIndex;
  }
  const rest = source.slice(cursor);
  if (rest.trim()) blocks.push({ type: "prose", text: rest });
  return blocks;
}

export function proseElement(theme, id, text) {
  return TextView.markdown(id, text).selectable(true);
}

export function codeElement(theme, id, lang, state, lineCount) {
  const lines = Math.min(Math.max(1, lineCount), 14);
  return v_flex()
    .id(id)
    .gap(4)
    .p(10)
    .rounded(8)
    .bg(theme.background)
    .child(div().text_size(10).text_color(theme.dim).child(lang || "text"))
    .child(
      v_flex()
        .h(lines * 18 + 12)
        .child(Editor.new(state).flex_1().min_h(0).text_size(12)),
    );
}

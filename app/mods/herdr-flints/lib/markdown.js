import { v_flex, TextView, Editor } from "gpui-base";
import { tokens, RADIUS, SPACE } from "./theme.js";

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

function positiveLimit(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanLangToken(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const first = text.split(/\s+/)[0] || "";
  return first.replace(/^\{\.?/, "").replace(/\}$/, "");
}

export function languageFor(lang) {
  const key = cleanLangToken(lang).toLowerCase();
  return LANG[key] ?? (key || "text");
}

function parseFenceOpen(line) {
  const match = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1];
  const info = match[2].trim();
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0], length: marker.length, info };
}

function isFenceClose(line, char, minLength) {
  const match = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return false;
  return match[1][0] === char && match[1].length >= minLength;
}

function countLines(value) {
  const trimmed = value.replace(/\n+$/, "");
  return Math.max(1, trimmed.split("\n").length);
}

export function splitMarkdown(text, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const maxLines = positiveLimit(opts.maxCodeLines ?? opts.maxLines);
  const source = String(text ?? "").replace(/\r\n?/g, "\n");
  const blocks = [];
  let proseStart = 0;
  let pos = 0;
  const length = source.length;

  while (pos < length) {
    const newline = source.indexOf("\n", pos);
    const lineEnd = newline === -1 ? length : newline;
    const line = source.slice(pos, lineEnd);
    const open = parseFenceOpen(line);
    if (!open) {
      if (newline === -1) break;
      pos = newline + 1;
      continue;
    }

    const before = source.slice(proseStart, pos);
    if (before.trim()) blocks.push({ type: "prose", text: before });

    const contentStart = newline === -1 ? length : newline + 1;
    let scan = contentStart;
    let closeStart = -1;
    let afterClose = length;
    while (scan < length) {
      const innerNewline = source.indexOf("\n", scan);
      const innerEnd = innerNewline === -1 ? length : innerNewline;
      const inner = source.slice(scan, innerEnd);
      if (isFenceClose(inner, open.char, open.length)) {
        closeStart = scan;
        afterClose = innerNewline === -1 ? length : innerNewline + 1;
        break;
      }
      if (innerNewline === -1) break;
      scan = innerNewline + 1;
    }

    let value;
    if (closeStart === -1) {
      value = source.slice(contentStart);
      pos = length;
      proseStart = length;
    } else {
      value = source.slice(contentStart, closeStart);
      if (value.endsWith("\n")) value = value.slice(0, -1);
      pos = afterClose;
      proseStart = afterClose > 0 && source[afterClose - 1] === "\n" ? afterClose - 1 : afterClose;
    }

    const lang = cleanLangToken(open.info);
    const fullLineCount = countLines(value);
    let blockValue = value;
    let lineCount = fullLineCount;
    if (maxLines && fullLineCount > maxLines) {
      blockValue = value.split("\n").slice(0, maxLines).join("\n");
      lineCount = maxLines;
    }
    const block = {
      type: "code",
      lang,
      language: languageFor(lang),
      value: blockValue,
      lineCount,
    };
    if (open.info) block.info = open.info;
    if (blockValue !== value) block.truncated = true;
    blocks.push(block);
    if (closeStart === -1) break;
  }

  const rest = source.slice(proseStart);
  if (rest.trim()) blocks.push({ type: "prose", text: rest });
  return blocks;
}

export function proseElement(theme, id, text) {
  return TextView.markdown(id, text).selectable(true).w_full().min_w(0);
}

function longestCodeLine(state) {
  try {
    if (!state || typeof state.value !== "function") return 0;
    const value = state.value();
    if (typeof value !== "string") return 0;
    let longest = 0;
    let column = 0;
    for (const ch of value) {
      if (ch === "\n") {
        longest = Math.max(longest, column);
        column = 0;
      } else if (ch === "\t") {
        column += 4 - (column % 4);
      } else {
        column += 1;
      }
    }
    return Math.max(longest, column);
  } catch {
    return 0;
  }
}

function codeMinWidth(state) {
  const chars = longestCodeLine(state);
  if (chars <= 0) return 0;
  return Math.min(4000, Math.max(240, Math.round(96 + chars * 7.6)));
}

export function codeElement(theme, id, lang, state, lineCount, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const maxLines = positiveLimit(opts.maxLines ?? opts.maxCodeLines);
  const raw = Number(lineCount);
  const full = Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
  const lines = maxLines ? Math.min(full, maxLines) : full;
  const c = tokens(theme);
  return v_flex()
    .id(id)
    .w_full()
    .min_w(0)
    .gap(SPACE.md)
    .p(SPACE.md)
    .rounded(RADIUS.md)
    .bg(c.inset)
    .child(
      v_flex()
        .w_full()
        .min_w(0)
        .h(lines * 18 + 12)
        .overflow_x_scrollbar()
        .child(
          Editor.new(state)
            .w_full()
            .min_w(codeMinWidth(state))
            .flex_1()
            .min_h(0)
            .text_size(12),
        ),
    );
}

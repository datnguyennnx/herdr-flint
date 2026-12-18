import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { diffRows } from "../lib/github.js";
import { tokens, diffColors } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";

const MONO = "JetBrains Mono";
const LINE_H = 20;
const HUNK_H = 22;
const GUTTER = 40;
const CODE_PX = 8;
const CODE_SIZE = 11;
const NUM_SIZE = 10.5;
const MAX_ROWS = 300;

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function expandTabs(value) {
  const input = text(value);
  if (!input.includes("\t")) return input;
  let out = "";
  let col = 0;
  for (const ch of input) {
    if (ch === "\t") {
      const spaces = 4 - (col % 4);
      out += " ".repeat(spaces);
      col += spaces;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out;
}

function statusColorFor(status, colors) {
  if (status === "added") return colors.success;
  if (status === "removed") return colors.danger;
  if (status === "renamed") return colors.accent;
  return colors.muted;
}

function pathLabel(file) {
  const name = text(file.filename, "(unknown file)");
  const renamed = text(file.status).toLowerCase() === "renamed";
  if (renamed && file.previous_filename) return `${text(file.previous_filename)} → ${name}`;
  return name;
}

function copyButton(colors, label, value, id) {
  if (!value) return null;
  return h_flex()
    .id(id)
    .h(20)
    .px(6)
    .rounded(4)
    .items_center()
    .gap(4)
    .cursor_pointer()
    .hover((s) => s.bg(colors.hover))
    .focus((s) => s.bg(colors.hover))
    .role("button")
    .accessibility_label(label)
    .on_click((_e, cx) => {
      if (cx && typeof cx.write_to_clipboard === "function") cx.write_to_clipboard(value);
    })
    .child(icon("copy", 11, colors.muted));
}

function fileHeader(file, colors, index) {
  const status = text(file.status, "modified").toLowerCase();
  const color = statusColorFor(status, colors);
  const patch = typeof file.patch === "string" ? file.patch : "";
  const copy = copyButton(colors, `Copy diff for ${pathLabel(file)}`, patch, `pr-file-copy-${index}`);
  return h_flex()
    .items_center()
    .gap(7)
    .px(12)
    .py(7)
    .bg(colors.subtle)
    .child(icon("file-diff", 13, color))
    .child(div().text_size(10.5).text_color(color).child(status))
    .child(
      div()
        .text_size(11.5)
        .font_semibold()
        .font_family(MONO)
        .text_color(colors.fg)
        .flex_1()
        .min_w(0)
        .truncate()
        .child(pathLabel(file)),
    )
    .child(
      h_flex()
        .items_center()
        .gap(6)
        .flex_none()
        .child(div().text_size(11).text_color(colors.success).child(`+${Number(file.additions) || 0}`))
        .child(div().text_size(11).text_color(colors.danger).child(`-${Number(file.deletions) || 0}`))
        .when(Boolean(copy), (el) => el.child(copy)),
    );
}

function hunkRow(row, colors, diff) {
  return h_flex()
    .w_full()
    .min_h(HUNK_H)
    .px(10)
    .py(2)
    .items_start()
    .bg(diff.hunkBg)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(10.5)
        .font_family(MONO)
        .line_height("18px")
        .text_color(diff.hunkText)
        .whitespace_nowrap()
        .child(text(row.text)),
    );
}

function sideCell(side, colors, diff) {
  if (!side) {
    return div().flex_1().min_w(0).bg(colors.bg);
  }
  const kind = side.kind;
  const numBg =
    kind === "add" ? diff.additionNumBg : kind === "del" ? diff.deletionNumBg : colors.bg;
  const lineBg =
    kind === "add" ? diff.additionBg : kind === "del" ? diff.deletionBg : colors.bg;
  const numColor = kind === "context" ? colors.dim : colors.fg;
  return h_flex()
    .flex_1()
    .min_w(0)
    .bg(colors.bg)
    .items_stretch()
    .children([
      h_flex()
        .w(GUTTER)
        .flex_none()
        .px(6)
        .py(1)
        .items_start()
        .justify_end()
        .bg(numBg)
        .child(
          div()
            .text_size(NUM_SIZE)
            .font_family(MONO)
            .line_height(`${LINE_H}px`)
            .text_color(numColor)
            .child(String(side.num)),
        ),
      div()
        .flex_1()
        .min_w(0)
        .px(CODE_PX)
        .py(1)
        .bg(lineBg)
        .child(
          div()
            .text_size(CODE_SIZE)
            .font_family(MONO)
            .line_height(`${LINE_H}px`)
            .text_color(colors.fg)
            .whitespace_nowrap()
            .child(expandTabs(side.text) || " "),
        ),
    ]);
}

function splitRow(row, colors, diff) {
  return h_flex()
    .w_full()
    .items_stretch()
    .children([
      sideCell(row.left, colors, diff),
      div().w(1).flex_none().self_stretch().bg(colors.borderMuted),
      sideCell(row.right, colors, diff),
    ]);
}

function diffView(rows, colors, diff) {
  let maxLen = 0;
  for (const row of rows) {
    if (row.kind === "hunk") {
      maxLen = Math.max(maxLen, text(row.text).length);
      continue;
    }
    if (row.left) maxLen = Math.max(maxLen, expandTabs(row.left.text).length);
    if (row.right) maxLen = Math.max(maxLen, expandTabs(row.right.text).length);
  }
  const width = Math.min(4000, Math.max(320, maxLen * 6.4 + 140));
  return v_flex()
    .w_full()
    .overflow_x_scrollbar()
    .child(
      v_flex()
        .w(width)
        .gap(0)
        .children(rows.map((row) => (row.kind === "hunk" ? hunkRow(row, colors, diff) : splitRow(row, colors, diff)))),
    );
}

function fileCard(rawFile, colors, diff, index) {
  const file = asObject(rawFile);
  const children = [fileHeader(file, colors, index), div().h(1).bg(colors.borderMuted)];
  if (typeof file.patch !== "string" || !file.patch) {
    children.push(
      v_flex()
        .p(12)
        .child(div().text_size(11.5).text_color(colors.muted).child("No diff available (binary or too large).")),
    );
  } else {
    const rows = diffRows(file.patch);
    const shown = rows.slice(0, MAX_ROWS);
    if (shown.length === 0) {
      children.push(
        v_flex()
          .p(12)
          .child(div().text_size(11.5).text_color(colors.muted).child("No diff rows available.")),
      );
    } else {
      children.push(diffView(shown, colors, diff));
    }
    if (rows.length > MAX_ROWS) {
      children.push(
        h_flex()
          .px(12)
          .py(7)
          .gap(6)
          .items_center()
          .bg(colors.subtle)
          .child(
            div()
              .text_size(11)
              .text_color(colors.warning)
              .child(`Showing first ${MAX_ROWS} of ${rows.length} diff rows — copy diff or open on GitHub for the rest.`),
          ),
      );
    }
  }
  return v_flex()
    .id(`pr-file-${index}`)
    .border_1()
    .border_color(colors.borderMuted)
    .rounded(6)
    .bg(colors.bg)
    .overflow_hidden()
    .children(children);
}

export function renderFilesTab({ theme, state, actions: _actions }) {
  const c = tokens(theme);
  const d = diffColors(theme);
  const colors = {
    bg: c.bg,
    subtle: c.subtle,
    hover: c.hover,
    borderMuted: c.borderMuted,
    fg: c.fg,
    muted: c.muted,
    dim: c.dim,
    accent: c.accent,
    success: c.success,
    danger: c.danger,
    warning: c.warning,
  };
  const files = Array.isArray(state?.files)
    ? state.files
    : Array.isArray(state?.pr?.files)
      ? state.pr.files
      : [];
  const changed = Number(state?.pr?.changedFiles);
  const total = Number.isFinite(changed) && changed > 0 ? changed : files.length;
  const root = v_flex()
    .id("pr-tab-files")
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .py(14)
    .gap(10)
    .role("region")
    .accessibility_label("Files changed");

  if (files.length === 0) {
    return root.child(div().text_size(12.5).text_color(colors.muted).child("No file changes."));
  }

  const children = [];
  if (total > files.length) {
    children.push(
      div()
        .text_size(11.5)
        .text_color(colors.muted)
        .child(`Showing ${files.length} of ${total} files`),
    );
  }
  files.forEach((file, index) => children.push(fileCard(file, colors, d, index)));
  return root.children(children);
}

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { diffRows } from "../lib/github.js";
import { tokens, diffColors } from "../lib/theme.js";
import { icon } from "../lib/github-ui.js";
import {
  SPACE, TYPE, card, copyButton, hDivider, stateMessage, vDivider,
} from "../lib/ui.js";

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

function statusColorFor(status, c) {
  if (status === "added") return c.success;
  if (status === "removed") return c.danger;
  if (status === "renamed") return c.accent;
  return c.muted;
}

function pathLabel(file) {
  const name = text(file.filename, "(unknown file)");
  const renamed = text(file.status).toLowerCase() === "renamed";
  if (renamed && file.previous_filename) return `${text(file.previous_filename)} → ${name}`;
  return name;
}

function fileHeader(file, c, index) {
  const status = text(file.status, "modified").toLowerCase();
  const color = statusColorFor(status, c);
  const patch = typeof file.patch === "string" ? file.patch : "";
  const copy = copyButton(c, {
    id: `pr-file-copy-${index}`,
    label: `Copy diff for ${pathLabel(file)}`,
    value: patch,
  });
  return h_flex()
    .h(38)
    .px(SPACE.lg)
    .gap(SPACE.md)
    .items_center()
    .bg(c.subtle)
    .child(icon("file-diff", 13, color))
    .child(div().text_size(TYPE.meta).text_color(color).child(status))
    .child(
      div()
        .text_size(TYPE.label)
        .font_semibold()
        .font_family(MONO)
        .text_color(c.fg)
        .flex_1()
        .min_w(0)
        .truncate()
        .child(pathLabel(file)),
    )
    .child(
      h_flex()
        .items_center()
        .gap(SPACE.sm)
        .flex_none()
        .child(div().text_size(TYPE.meta).text_color(c.success).child(`+${Number(file.additions) || 0}`))
        .child(div().text_size(TYPE.meta).text_color(c.danger).child(`-${Number(file.deletions) || 0}`))
        .when(Boolean(copy), (el) => el.child(copy)),
    );
}

function hunkRow(row, c, diff) {
  return h_flex()
    .w_full()
    .min_h(HUNK_H)
    .px(SPACE.md)
    .py(SPACE.xxs)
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

function sideCell(side, c, diff) {
  if (!side) {
    return div().flex_1().min_w(0).bg(c.inset);
  }
  const kind = side.kind;
  const numBg =
    kind === "add" ? diff.additionNumBg : kind === "del" ? diff.deletionNumBg : c.inset;
  const lineBg =
    kind === "add" ? diff.additionBg : kind === "del" ? diff.deletionBg : c.inset;
  const numColor = kind === "context" ? c.dim : c.fg;
  return h_flex()
    .flex_1()
    .min_w(0)
    .bg(c.inset)
    .items_stretch()
    .children([
      h_flex()
        .w(GUTTER)
        .flex_none()
        .px(SPACE.sm)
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
            .text_color(c.fg)
            .whitespace_nowrap()
            .child(expandTabs(side.text) || " "),
        ),
    ]);
}

function splitRow(row, c, diff) {
  return h_flex()
    .w_full()
    .items_stretch()
    .children([
      sideCell(row.left, c, diff),
      vDivider(c),
      sideCell(row.right, c, diff),
    ]);
}

function diffView(rows, c, diff) {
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
    .min_w(0)
    .bg(c.inset)
    .overflow_x_scrollbar()
    .child(
      v_flex()
        .w(width)
        .gap(0)
        .children(rows.map((row) => (row.kind === "hunk" ? hunkRow(row, c, diff) : splitRow(row, c, diff)))),
    );
}

function fileCard(rawFile, c, diff, index) {
  const file = asObject(rawFile);
  const children = [fileHeader(file, c, index), hDivider(c)];
  if (typeof file.patch !== "string" || !file.patch) {
    children.push(
      v_flex()
        .p(SPACE.lg)
        .bg(c.inset)
        .child(
          div()
            .text_size(TYPE.label)
            .text_color(c.muted)
            .child("No diff available (binary or too large)."),
        ),
    );
  } else {
    const rows = diffRows(file.patch);
    const shown = rows.slice(0, MAX_ROWS);
    if (shown.length === 0) {
      children.push(
        v_flex()
          .p(SPACE.lg)
          .bg(c.inset)
          .child(div().text_size(TYPE.label).text_color(c.muted).child("No diff rows available.")),
      );
    } else {
      children.push(diffView(shown, c, diff));
    }
    if (rows.length > MAX_ROWS) {
      children.push(hDivider(c));
      children.push(
        h_flex()
          .px(SPACE.lg)
          .py(SPACE.sm)
          .gap(SPACE.sm)
          .items_center()
          .bg(c.warningBg)
          .child(
            div()
              .text_size(TYPE.meta)
              .text_color(c.warning)
              .child(
                `Showing first ${MAX_ROWS} of ${rows.length} diff rows — copy diff or open on GitHub for the rest.`,
              ),
          ),
      );
    }
  }
  return card(c).id(`pr-file-${index}`).children(children);
}

export function renderFilesTab({ theme, state, actions: _actions }) {
  const c = tokens(theme);
  const d = diffColors(theme);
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
    .px(SPACE.xl)
    .py(SPACE.lg)
    .gap(SPACE.lg)
    .role("region")
    .accessibility_label("Files changed");

  if (files.length === 0) {
    return root.child(stateMessage(c, "No file changes."));
  }

  const children = [];
  if (total > files.length) {
    children.push(stateMessage(c, `Showing ${files.length} of ${total} files`));
  }
  files.forEach((file, index) => children.push(fileCard(file, c, d, index)));
  return root.children(children);
}

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { GH, diffRows } from "../lib/github.js";
import { icon } from "../lib/github-ui.js";

const MONO = "JetBrains Mono";
const LINE_H = 20;
const HUNK_H = 22;
const GUTTER = 40;
const CODE_PX = 8;
const CODE_SIZE = 11;
const NUM_SIZE = 10.5;

function expandTabs(text) {
  if (!text.includes("\t")) return text;
  let out = "";
  let col = 0;
  for (const ch of text) {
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

function statusColorFor(status) {
  if (status === "added") return GH.successFg;
  if (status === "removed") return GH.dangerFg;
  if (status === "renamed") return GH.accentFg;
  return GH.fgMuted;
}

function pathLabel(file) {
  const name = file.filename || "";
  const renamed = String(file.status || "").toLowerCase() === "renamed";
  if (renamed && file.previous_filename) return `${file.previous_filename} → ${name}`;
  return name;
}

function fileHeader(file) {
  const status = String(file.status || "modified").toLowerCase();
  const color = statusColorFor(status);
  return h_flex()
    .items_center()
    .gap(7)
    .px(12)
    .py(7)
    .bg(GH.canvasSubtle)
    .child(icon("file-diff", 13, color))
    .child(div().text_size(10.5).text_color(color).child(status))
    .child(
      div()
        .text_size(11.5)
        .font_semibold()
        .font_family(MONO)
        .text_color(GH.fgDefault)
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
        .child(div().text_size(11).text_color(GH.successFg).child(`+${file.additions || 0}`))
        .child(div().text_size(11).text_color(GH.dangerFg).child(`-${file.deletions || 0}`)),
    );
}

function hunkRow(row) {
  return h_flex()
    .w_full()
    .min_h(HUNK_H)
    .px(10)
    .py(2)
    .items_start()
    .bg(GH.hunkBg)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(10.5)
        .font_family(MONO)
        .line_height("18px")
        .text_color(GH.hunkText)
        .child(row.text),
    );
}

function sideCell(side) {
  if (!side) {
    return div().flex_1().min_w(0).bg(GH.canvasDefault);
  }
  const kind = side.kind;
  const numBg = kind === "add" ? GH.additionNumBg : kind === "del" ? GH.deletionNumBg : GH.canvasDefault;
  const lineBg = kind === "add" ? GH.additionBg : kind === "del" ? GH.deletionBg : GH.canvasDefault;
  const numColor = kind === "context" ? GH.fgSubtle : GH.fgDefault;
  return h_flex()
    .flex_1()
    .min_w(0)
    .bg(GH.canvasDefault)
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
            .text_color(GH.fgDefault)
            .child(expandTabs(side.text) || " "),
        ),
    ]);
}

function splitRow(row) {
  return h_flex()
    .w_full()
    .items_stretch()
    .children([
      sideCell(row.left),
      div().w(1).flex_none().self_stretch().bg(GH.borderMuted),
      sideCell(row.right),
    ]);
}

function diffView(rows) {
  return v_flex()
    .w_full()
    .gap(0)
    .children(rows.map((row) => (row.kind === "hunk" ? hunkRow(row) : splitRow(row))));
}

function fileCard(file) {
  const children = [fileHeader(file), div().h(1).bg(GH.borderMuted)];
  if (!file.patch) {
    children.push(
      v_flex()
        .p(12)
        .child(div().text_size(11.5).text_color(GH.fgMuted).child("No diff available (binary or too large).")),
    );
  } else {
    children.push(diffView(diffRows(file.patch)));
  }
  return v_flex()
    .border_1()
    .border_color(GH.borderMuted)
    .rounded(6)
    .bg(GH.canvasDefault)
    .overflow_hidden()
    .children(children);
}

export function renderFilesTab({ theme, state, actions }) {
  const files = Array.isArray(state.files)
    ? state.files
    : Array.isArray(state.pr?.files)
      ? state.pr.files
      : [];
  const total = state.pr?.changedFiles || files.length;
  const root = v_flex()
    .id("pr-tab-files")
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .px(16)
    .py(14)
    .gap(10);

  if (files.length === 0) {
    return root.child(div().text_size(12.5).text_color(GH.fgMuted).child("No file changes."));
  }

  const children = [];
  if (total > files.length) {
    children.push(
      div()
        .text_size(11.5)
        .text_color(GH.fgMuted)
        .child(`Showing ${files.length} of ${total} files`),
    );
  }
  files.forEach((file) => children.push(fileCard(file)));
  return root.children(children);
}

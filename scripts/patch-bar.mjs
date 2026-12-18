import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

function fail(message) {
  console.error(`patch-bar: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length !== 1) fail("usage: node patch-bar.mjs <flints-tabs/main.js>");
const filePath = args[0];

let raw;
try {
  raw = readFileSync(filePath, "utf8");
} catch (err) {
  fail(`cannot read ${filePath}: ${err.message}`);
}
if (!raw.trim()) fail(`${filePath} is empty`);

const expression = ".child(h_flex().id(\"panel-flints\").h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover)).on_mouse_down(\"left\", stop).on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: \"herdr-flints\", kind: \"popup\", width: 480, height: 0.7, at: \"pointer\", props: { mode: \"dropdown\" } }); }).child(svg(\"mods/flints-tabs/flints.svg\").size(14)).child(\"Flints\"))";
const panelIdPattern = /\.id\s*\(\s*["']panel-flints["']\s*\)/;
const anchorPattern = /\.when\s*\(\s*panelIcons\s*&&\s*enabled\.includes\(\s*["']changes["']\s*\)/;
const relaxedAnchorPattern = /enabled\.includes\(\s*["']changes["']\s*\)/;

const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const lines = raw.split(/\r?\n/);
const linesWith = (needle) => lines.flatMap((line, i) => (line.includes(needle) ? [i] : []));
const indentOf = (i) => lines[i].match(/^[ \t]*/)[0];

let idx;
let action;
const existing = linesWith("panel-flints");
if (existing.length > 0) {
  if (existing.length !== 1) {
    fail(`unsupported shape in ${filePath}: expected at most 1 panel-flints line, found ${existing.length}`);
  }
  if (!panelIdPattern.test(lines[existing[0]])) {
    fail(
      `unsupported shape in ${filePath}: panel-flints reference on line ${existing[0] + 1} has no .id("panel-flints") marker`,
    );
  }
  idx = existing[0];
  lines[idx] = indentOf(idx) + expression;
  action = "updated";
} else {
  let anchors = lines.flatMap((line, i) => (anchorPattern.test(line) ? [i] : []));
  if (anchors.length === 0) {
    anchors = lines.flatMap((line, i) => (relaxedAnchorPattern.test(line) && line.includes("panelIcons") ? [i] : []));
  }
  if (anchors.length === 0) {
    anchors = linesWith('.when(panelIcons && enabled.includes("changes"');
  }
  if (anchors.length !== 1) {
    fail(
      `unsupported shape in ${filePath}: expected exactly 1 panelIcons changes anchor, found ${anchors.length}`,
    );
  }
  idx = anchors[0] + 1;
  lines.splice(idx, 0, indentOf(anchors[0]) + expression);
  action = "inserted";
}

const output = lines.join(eol);
const tmpPath = `${filePath}.flints-tmp-${process.pid}`;
let mode = 0o644;
try {
  mode = statSync(filePath).mode & 0o777;
  writeFileSync(tmpPath, output, { encoding: "utf8", mode });
  chmodSync(tmpPath, mode);
  renameSync(tmpPath, filePath);
} catch (err) {
  try {
    rmSync(tmpPath, { force: true });
  } catch {}
  fail(`cannot write ${filePath}: ${err.message}`);
}

console.log(`${action} panel-flints in ${filePath} (line ${idx + 1})`);

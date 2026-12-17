import { readFileSync, writeFileSync } from "node:fs";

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

const marker = '.when(panelIcons && enabled.includes("changes")';
const expression = '.child(h_flex().id("panel-flints").h(28).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "herdr-flints", kind: "popup", width: 480, height: 0.7, at: "pointer", props: { mode: "dropdown" } }); }).child(svg("mods/flints-tabs/flints.svg").size(14)).child("Flints"))';

const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const lines = raw.split(/\r?\n/);
const linesWith = needle => lines.flatMap((line, i) => (line.includes(needle) ? [i] : []));
const indentOf = i => lines[i].match(/^[ \t]*/)[0];

let idx;
let action;
const patched = linesWith("panel-flints");
if (patched.length > 0) {
  if (patched.length !== 1) fail(`expected exactly 1 panel-flints line, found ${patched.length}`);
  idx = patched[0];
  lines[idx] = indentOf(idx) + expression;
  action = "updated";
} else {
  const matches = linesWith(marker);
  if (matches.length !== 1) fail(`expected exactly 1 line matching ${marker}, found ${matches.length}`);
  idx = matches[0] + 1;
  lines.splice(idx, 0, indentOf(matches[0]) + expression);
  action = "inserted";
}

try {
  writeFileSync(filePath, lines.join(eol), "utf8");
} catch (err) {
  fail(`cannot write ${filePath}: ${err.message}`);
}

console.log(`${action} panel-flints in ${filePath} (line ${idx + 1})`);

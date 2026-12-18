import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

function fail(message) {
  console.error(`patch-layout: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length !== 1) fail("usage: node patch-layout.mjs <layouts/flints.json>");
const filePath = args[0];

let raw;
try {
  raw = readFileSync(filePath, "utf8");
} catch (err) {
  fail(`cannot read ${filePath}: ${err.message}`);
}

let root;
try {
  root = JSON.parse(raw);
} catch (err) {
  fail(`invalid JSON in ${filePath}: ${err.message}`);
}
if (!root || typeof root !== "object" || Array.isArray(root)) {
  fail(`unsupported layout shape in ${filePath}: expected a JSON object`);
}

const sheetTabs = [];
const flintsTabs = [];
function walk(node) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item);
    return;
  }
  if (!node || typeof node !== "object") return;
  if (node.content && typeof node.content === "object") {
    if (node.content.mod === "sheet-tabs") sheetTabs.push(node.content);
    if (node.content.mod === "flints-tabs") flintsTabs.push(node.content);
  }
  for (const key of Object.keys(node)) walk(node[key]);
}
walk(root);

if (flintsTabs.length === 1 && sheetTabs.length === 0) {
  console.log("already patched");
  process.exit(0);
}
if (sheetTabs.length !== 1) {
  fail(`expected exactly 1 content.mod === "sheet-tabs", found ${sheetTabs.length} (flints-tabs: ${flintsTabs.length})`);
}
if (flintsTabs.length > 0) {
  fail(`found ${flintsTabs.length} existing flints-tabs entry alongside sheet-tabs; refusing to patch`);
}

sheetTabs[0].mod = "flints-tabs";
if (typeof root.title === "string") {
  root.title = "Herdr (Flints)";
}

const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const output = JSON.stringify(root, null, 2).replace(/\n/g, eol) + eol;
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

console.log(`patched layout ${filePath}: content.mod -> flints-tabs`);

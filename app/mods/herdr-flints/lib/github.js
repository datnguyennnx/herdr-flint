export const GH = {
  canvasDefault: "#0d1117",
  canvasSubtle: "#151b23",
  canvasInset: "#010409",
  borderDefault: "#3d444d",
  borderMuted: "#30363d",
  fgDefault: "#f0f6fc",
  fgMuted: "#9198a1",
  fgSubtle: "#6e7681",
  fgOnEmphasis: "#ffffff",
  accentFg: "#4493f8",
  accentEmphasis: "#1f6feb",
  accentMutedBg: "#1f6feb33",
  successFg: "#3fb950",
  successEmphasis: "#238636",
  openBg: "#238636",
  mergedFg: "#ab7df8",
  mergedBg: "#8957e5",
  closedBg: "#da3633",
  dangerFg: "#f85149",
  dangerEmphasis: "#da3633",
  attentionFg: "#d29922",
  neutralBg: "#6e7681",
  timelineBadgeBg: "#212830",
  tabUnderline: "#f78166",
  additionBg: "#2ea04326",
  deletionBg: "#f851491a",
  additionNumBg: "#3fb9504d",
  deletionNumBg: "#f851494d",
  emptyBg: "#151b23",
  emptyNumBg: "#151b23",
  hunkBg: "#388bfd1a",
  hunkNumBg: "#0c2d6b",
  hunkText: "#4493f8",
  wordAddBg: "#2ea04366",
  wordDelBg: "#f8514966",
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function diffRows(patch) {
  if (typeof patch !== "string" || patch === "") return [];
  const lines = patch.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();

  const rows = [];
  const delQueue = [];
  const addQueue = [];
  let oldNum = 0;
  let newNum = 0;
  let inHunk = false;

  const flushPairs = () => {
    while (delQueue.length || addQueue.length) {
      rows.push({
        kind: "row",
        left: delQueue.shift() || null,
        right: addQueue.shift() || null,
      });
    }
  };

  for (const line of lines) {
    if (line.startsWith("\\")) continue;

    const header = HUNK_HEADER.exec(line);
    if (header) {
      flushPairs();
      rows.push({ kind: "hunk", text: line });
      oldNum = Number(header[1]);
      newNum = Number(header[3]);
      inHunk = true;
      continue;
    }

    if (!inHunk) continue;

    if (line === "" || line.startsWith(" ")) {
      flushPairs();
      const text = line === "" ? "" : line.slice(1);
      rows.push({
        kind: "row",
        left: { num: oldNum++, text, kind: "context" },
        right: { num: newNum++, text, kind: "context" },
      });
    } else if (line.startsWith("-")) {
      delQueue.push({ num: oldNum++, text: line.slice(1), kind: "del" });
    } else if (line.startsWith("+")) {
      addQueue.push({ num: newNum++, text: line.slice(1), kind: "add" });
    }
  }

  flushPairs();
  return rows;
}

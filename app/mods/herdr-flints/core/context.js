import { props, panes, focused, spaces } from "herdr";

export function viewProps() {
  return props() ?? {};
}

export function resolveCwd(p) {
  const list = panes() ?? [];
  const f = focused() ?? {};
  const ownPane = p.pane ? list.find((x) => x.pane === p.pane) : null;
  const focusedPane =
    (f.pane && list.find((x) => x.pane === f.pane)) || list.find((x) => x.focused) || null;
  const nonEmpty = (value) => (typeof value === "string" && value.length > 0 ? value : null);
  const direct =
    nonEmpty(p.cwd) ?? nonEmpty(ownPane?.cwd) ?? nonEmpty(f.cwd) ?? nonEmpty(focusedPane?.cwd);
  if (direct) return direct;

  // A focused mod pane has no cwd; resolve via a terminal sibling in the same tab, never another tab/space.
  const tab = focusedPane?.tab ?? f.tab ?? null;
  if (tab) {
    const sibling = list.find(
      (x) => x.tab === tab && typeof x.cwd === "string" && x.cwd.length > 0,
    );
    if (sibling) return sibling.cwd;
  }

  const spacesList = spaces() ?? [];
  const active =
    spacesList.find((s) => s.active) ??
    spacesList.find((s) => f.space && s.id === f.space) ??
    null;
  if (active) {
    if (Array.isArray(active.tabs)) {
      const tabs = new Set(active.tabs.map((c) => c && c.id));
      const inSpace = list.find(
        (x) => tabs.has(x.tab) && typeof x.cwd === "string" && x.cwd.length > 0,
      );
      if (inSpace) return inSpace.cwd;
    }
    if (typeof active.folder === "string" && active.folder) return active.folder;
  }
  return null;
}

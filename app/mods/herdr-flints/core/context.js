import { props, panes, focused, spaces } from "herdr";

function listOfPanels() {
  try {
    const value = typeof panes === "function" ? panes() : null;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function currentFocus() {
  try {
    return (typeof focused === "function" ? focused() : null) ?? {};
  } catch {
    return {};
  }
}

function listOfSpaces() {
  try {
    const value = typeof spaces === "function" ? spaces() : null;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function viewProps() {
  try {
    return props() ?? {};
  } catch {
    return {};
  }
}

export function resolveCwd(p) {
  const list = listOfPanels();
  const f = currentFocus();
  const ownPane = p && p.pane ? list.find((x) => x && x.pane === p.pane) : null;
  const focusedPane =
    (f.pane && list.find((x) => x && x.pane === f.pane)) || list.find((x) => x && x.focused) || null;
  const nonEmpty = (value) => (typeof value === "string" && value.length > 0 ? value : null);
  const direct =
    nonEmpty(p?.cwd) ?? nonEmpty(ownPane?.cwd) ?? nonEmpty(f.cwd) ?? nonEmpty(focusedPane?.cwd);
  if (direct) return direct;

  // A focused mod pane has no cwd; resolve via a terminal sibling in the same tab, never another tab/space.
  const tab = focusedPane?.tab ?? f.tab ?? null;
  if (tab) {
    const sibling = list.find(
      (x) => x && x.tab === tab && typeof x.cwd === "string" && x.cwd.length > 0,
    );
    if (sibling) return sibling.cwd;
  }

  const spacesList = listOfSpaces();
  const active =
    spacesList.find((s) => s && s.active) ??
    spacesList.find((s) => s && f.space && s.id === f.space) ??
    null;
  if (active) {
    if (Array.isArray(active.tabs)) {
      const tabs = new Set(active.tabs.map((c) => c && c.id).filter(Boolean));
      const inSpace = list.find(
        (x) => x && tabs.has(x.tab) && typeof x.cwd === "string" && x.cwd.length > 0,
      );
      if (inSpace) return inSpace.cwd;
    }
    if (typeof active.folder === "string" && active.folder) return active.folder;
  }
  return null;
}

export function isOwnPaneFocused(paneId) {
  if (!paneId) return false;
  if (currentFocus().pane === paneId) return true;
  const own = listOfPanels().find((x) => x && x.pane === paneId);
  return Boolean(own && own.focused);
}

export function isPaneInActiveTab(paneId) {
  if (!paneId) return true;
  const own = listOfPanels().find((x) => x && x.pane === paneId);
  if (!own || !own.tab) return true;
  const activeSpace = listOfSpaces().find((s) => s && s.active);
  if (!activeSpace) return true;
  const tabs = Array.isArray(activeSpace.tabs) ? activeSpace.tabs : [];
  const activeTab = tabs.find((t) => t && t.active);
  if (!activeTab || !activeTab.id) return true;
  return own.tab === activeTab.id;
}

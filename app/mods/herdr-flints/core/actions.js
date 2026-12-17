import { div } from "gpui-kit";

function chip(t, label, onClick) {
  const base = div().px(10).py(4).rounded(6).bg(t.background).text_color(t.foreground);
  return base.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick).child(label);
}

function dim(t, label) {
  return div().text_color(t.dim).child(label);
}

export function createActions(widget, t) {
  return {
    switchTab: (tab, cx) => widget.switchTab(tab, cx),
    setPrTab: (tab, cx) => widget.setPrTab(tab, cx),
    refresh: (cx) => widget.load(cx, { force: true }),
    open: (index, cx) => widget.open(index, cx),
    chip: (label, onClick) => chip(t, label, onClick),
    dim: (label) => dim(t, label),
    openAuthor: (login, cx) => {
      if (!login) return;
      widget.openUrl("https://github.com/" + login, cx);
    },
    openUrl: (url, cx) => widget.openUrl(url, cx),
    openSolveMenu: (cx) => widget.openSolveMenu(cx),
    solve: (agentKey, cx) => widget.solve(agentKey, cx),
    toggleListSolveMenu: (index, cx) => widget.toggleListSolveMenu(index, cx),
    solveListItem: (index, agentKey, cx) => widget.solveListItem(index, agentKey, cx),
  };
}

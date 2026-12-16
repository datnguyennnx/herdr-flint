import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, props, panes, run, closeOverlay, focused, window, exec, spaces } from "herdr";
import { callHelper, helperError, reason } from "./lib/helper.js";
import { renderList } from "./views/list.js";
import { renderDetail, prepareDetail } from "./views/detail.js";
import { renderPrDetail, preparePrDetail } from "./views/pr_detail.js";

const NO_PANE = "Open this panel next to a terminal pane.";
const DOWN_KEYS = new Set(["down", "arrowdown", "j"]);
const UP_KEYS = new Set(["up", "arrowup", "k"]);
const LIST_STALE_MS = 10000;
const DETAIL_STALE_MS = 60000;
const CACHE_CAP = 20;
const CACHE = (globalThis[Symbol.for("herdr.flints.cache.v1")] ??= { list: new Map(), detail: new Map() });
CACHE.prs ??= new Map();
CACHE.prDetail ??= new Map();

function cachePut(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_CAP) map.delete(map.keys().next().value);
}

function listState() {
  return {
    tab: "issues",
    loading: true,
    error: null,
    repo: null,
    items: [],
    prLoading: false,
    prError: null,
    prItems: [],
    selected: 0,
  };
}

function issueDetailState() {
  return { loading: true, error: null, repo: null, issue: null, blocks: [], codeStates: [] };
}

function prDetailState() {
  return { loading: true, error: null, repo: null, pr: null, files: [], prepared: null, prTab: "conversation" };
}

function viewProps() {
  return props() ?? {};
}

function chip(t, label, onClick) {
  const base = div().px(10).py(4).rounded(6).bg(t.background).text_color(t.foreground);
  return base.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick).child(label);
}

function dim(t, label) {
  return div().text_color(t.dim).child(label);
}

export default class FlintsPanel extends View {
  init(_props, cx) {
    const p = viewProps();
    this.handle = cx.focus_handle();
    this.generation = 0;
    this.issueGen = 0;
    this.prGen = 0;
    const detailView = p.view === "detail";
    this.isPrKind = detailView && p.kind === "pr";
    this.isPr = this.isPrKind && Boolean(p.number);
    this.isDetail = detailView && (Boolean(p.number) || this.isPrKind);
    this.number = p.number ?? null;
    this.cwdValue = p.cwd ?? this.resolveCwd(p);
    this.state = this.isPrKind ? prDetailState() : this.isDetail ? issueDetailState() : listState();
    this.load(cx);
    this.poll = cx.timer.every(30000, (tick) => {
      if (window()?.visible === false) return;
      const busy = this.isDetail
        ? this.state.loading
        : this.state.tab === "prs"
          ? this.state.prLoading
          : this.state.loading;
      if (!busy) this.load(tick, { force: true });
    });
  }

  resolveCwd(p) {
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

  request() {
    if (!this.cwdValue) return null;
    if (!this.isDetail) return [this.state.tab === "prs" ? "prs" : "issues", [], this.cwdValue];
    if (!this.number) return null;
    if (this.isPr) return ["pr-preview", ["--number", String(this.number)], this.cwdValue];
    return ["preview", ["--number", String(this.number)], this.cwdValue];
  }

  load(cx, { force = false } = {}) {
    if (this.isDetail) return this.loadDetail(cx, { force });
    return this.loadList(this.state.tab, cx, { force });
  }

  loadList(kind, cx, { force = false } = {}) {
    const isPrs = kind === "prs";
    const generation = isPrs ? (this.prGen += 1) : (this.issueGen += 1);
    const cwd = this.cwdValue;
    const cache = isPrs ? CACHE.prs : CACHE.list;
    const cached = cwd ? cache.get(cwd) : null;
    const request = cwd ? [kind, [], cwd] : null;

    if (cached) {
      this.showCachedList(kind, cached);
      cx.notify();
      if (!force && Date.now() - cached.at < LIST_STALE_MS) return;
    }

    if (!request) {
      if (cached) return;
      this.state = isPrs
        ? { ...this.state, prLoading: false, prError: NO_PANE }
        : { ...this.state, loading: false, error: NO_PANE };
      cx.notify();
      return;
    }

    if (!cached) {
      this.state = isPrs
        ? { ...this.state, prLoading: true, prError: null }
        : { ...this.state, loading: true, error: null };
      cx.notify();
    }

    cx.spawn(async (spawned) => {
      const payload = await callHelper(...request);
      if (generation !== (isPrs ? this.prGen : this.issueGen)) return;
      if (!payload.ok && cached) return;
      const items = payload.ok && Array.isArray(payload.items) ? payload.items : [];
      const active = this.state.tab === kind;
      const selected = active ? Math.min(this.state.selected, Math.max(items.length - 1, 0)) : this.state.selected;
      const error = payload.ok ? null : helperError(payload);
      if (isPrs) {
        const repo = payload.ok ? (payload.repo ?? null) : this.state.repo;
        this.state = { ...this.state, prLoading: false, prError: error, repo, prItems: items, selected };
        if (payload.ok) cachePut(cache, cwd, { repo, items, at: Date.now() });
      } else {
        const repo = payload.ok ? (payload.repo ?? null) : null;
        this.state = { ...this.state, loading: false, error, repo, items, selected };
        if (payload.ok) cachePut(cache, cwd, { repo, items, at: Date.now() });
      }
      spawned.notify();
    });
  }

  showCachedList(kind, cached) {
    const items = Array.isArray(cached.items) ? cached.items : [];
    const active = this.state.tab === kind;
    const selected = active ? Math.min(this.state.selected, Math.max(items.length - 1, 0)) : this.state.selected;
    const repo = cached.repo ?? null;
    if (kind === "prs") {
      this.state = { ...this.state, prLoading: false, prError: null, repo, prItems: items, selected };
      return;
    }
    this.state = { ...this.state, loading: false, error: null, repo, items, selected };
  }

  switchTab(tab, cx) {
    if (tab !== "issues" && tab !== "prs") return;
    if (this.isDetail || this.state.tab === tab) return;
    this.state = { ...this.state, tab, selected: 0 };
    this.loadList(tab, cx);
  }

  setPrTab(tab, cx) {
    if (tab !== "conversation" && tab !== "commits" && tab !== "files") return;
    if (this.state.prTab === tab) return;
    this.state = { ...this.state, prTab: tab };
    cx.notify();
  }

  loadDetail(cx, { force = false } = {}) {
    const generation = (this.generation += 1);
    const cwd = this.cwdValue;
    const isPr = this.isPrKind;
    const cache = isPr ? CACHE.prDetail : CACHE.detail;
    const key = `${cwd}#${this.number}`;
    const cached = cwd ? cache.get(key) : null;
    const request = this.request();

    if (cached) {
      this.showCachedDetail(cached);
      cx.notify();
      if (!force && Date.now() - cached.at < DETAIL_STALE_MS) return;
    }

    if (!request) {
      if (cached) return;
      const error = isPr ? "This pane lost its PR number." : "This pane lost its issue number.";
      this.state = { ...this.state, loading: false, error };
      cx.notify();
      return;
    }

    if (!cached) {
      this.state = { ...this.state, loading: true, error: null };
      cx.notify();
    }

    cx.spawn(async (spawned) => {
      const payload = await callHelper(...request);
      if (generation !== this.generation) return;
      if (!payload.ok && cached) return;
      if (isPr) this.applyPrDetail(payload, cache, key);
      else this.applyIssueDetail(payload, cache, key);
      spawned.notify();
    });
  }

  showCachedDetail(cached) {
    if (this.isPrKind) {
      const files = Array.isArray(cached.files) ? cached.files : [];
      this.state = {
        ...this.state,
        loading: false,
        error: null,
        repo: cached.repo ?? this.state.repo,
        pr: cached.pr,
        files,
        prepared: preparePrDetail(theme(), cached.pr, files),
      };
      return;
    }
    const content = prepareDetail(theme(), cached.issue);
    this.state = { ...this.state, loading: false, error: null, issue: cached.issue, ...content };
  }

  applyPrDetail(payload, cache, key) {
    if (!payload.ok) {
      this.state = {
        ...this.state,
        loading: false,
        error: helperError(payload),
        pr: null,
        files: [],
        prepared: null,
      };
      return;
    }
    const repo = payload.repo ?? null;
    const pr = payload.pr ?? null;
    const files = Array.isArray(payload.files) ? payload.files : [];
    const prepared = pr ? preparePrDetail(theme(), pr, files) : null;
    this.state = { ...this.state, loading: false, error: null, repo, pr, files, prepared };
    if (pr) cachePut(cache, key, { pr, files, repo, at: Date.now() });
  }

  applyIssueDetail(payload, cache, key) {
    if (!payload.ok) {
      this.state = {
        ...this.state,
        loading: false,
        error: helperError(payload),
        issue: null,
        blocks: [],
        codeStates: [],
      };
      return;
    }
    const repo = payload.repo ?? null;
    const issue = payload.issue ?? null;
    if (issue) cachePut(cache, key, { issue, at: Date.now() });
    const content = issue ? prepareDetail(theme(), issue) : { blocks: [], codeStates: [] };
    this.state = { ...this.state, loading: false, error: null, repo, issue, ...content };
  }

  fail(err, cx) {
    this.state = { ...this.state, error: reason(err) };
    cx.notify();
  }

  activeItems() {
    return this.state.tab === "prs" ? this.state.prItems : this.state.items;
  }

  move(delta, cx) {
    const last = this.activeItems().length - 1;
    if (last < 0) return;
    const selected = Math.min(Math.max(this.state.selected + delta, 0), last);
    if (selected === this.state.selected) return;
    this.state = { ...this.state, selected };
    cx.notify();
  }

  open(index, cx) {
    const item = this.activeItems()[index];
    if (!item) return;
    this.state = { ...this.state, selected: index };
    cx.notify();
    this.openSelected(item, cx);
  }

  async focusRightmost(cx) {
    for (let step = 0; step < 10; step += 1) {
      const before = focused()?.pane;
      try {
        run("pane.go", { direction: "right" });
      } catch {
        return;
      }
      await cx.sleep(120);
      if (focused()?.pane === before) return;
    }
  }

  openSelected(item, cx) {
    if (!item) return;
    const kind = this.state.tab === "prs" ? "pr" : "issue";
    cx.spawn(async (spawned) => {
      try {
        await this.focusRightmost(spawned);
        run("pane.split", {
          direction: "right",
          mod: "herdr-flints",
          props: { view: "detail", kind, number: item.number, cwd: this.cwdValue },
        });
        const p = viewProps();
        if (p.overlay) closeOverlay(p.overlay);
      } catch (err) {
        this.fail(err, spawned);
        spawned.notify();
      }
    });
  }

  closePane(cx) {
    const pane = viewProps().pane;
    if (!pane) return;
    try {
      run("pane.close", { pane });
    } catch (err) {
      this.fail(err, cx);
    }
  }

  onKey(event, cx) {
    const key = String(event?.key ?? "").toLowerCase();
    if (this.isDetail) {
      if (key === "escape") this.closePane(cx);
      return;
    }
    if (DOWN_KEYS.has(key)) return this.move(1, cx);
    if (UP_KEYS.has(key)) return this.move(-1, cx);
    if (key === "enter") return this.openSelected(this.activeItems()[this.state.selected], cx);
    const overlay = key === "escape" ? viewProps().overlay : null;
    if (overlay) closeOverlay(overlay);
  }

  openUrl(url, cx) {
    if (!url) return;
    cx.spawn(async (spawned) => {
      try {
        await exec("open", [url]);
      } catch (err) {
        this.fail(err, spawned);
        spawned.notify();
      }
    });
  }

  actions(t) {
    return {
      switchTab: (tab, cx) => this.switchTab(tab, cx),
      setPrTab: (tab, cx) => this.setPrTab(tab, cx),
      refresh: (cx) => this.load(cx, { force: true }),
      open: (index, cx) => this.open(index, cx),
      chip: (label, onClick) => chip(t, label, onClick),
      dim: (label) => dim(t, label),
      openAuthor: (login, cx) => {
        if (!login) return;
        this.openUrl("https://github.com/" + login, cx);
      },
      openUrl: (url, cx) => this.openUrl(url, cx),
    };
  }

  shell(id) {
    return v_flex()
      .id(id)
      .track_focus(this.handle)
      .size_full()
      .bg(theme().popover)
      .text_size(12.5)
      .on_key_down((event, cx) => this.onKey(event, cx));
  }

  render(_cx) {
    const t = theme();
    const frame = { theme: t, state: this.state, actions: this.actions(t), mode: viewProps().mode };
    if (this.isDetail) {
      const detail = this.isPrKind ? renderPrDetail(frame) : renderDetail(frame);
      return this.shell("flints-detail").children(detail);
    }
    return this.shell("flints").p(14).gap(10).children(renderList(frame));
  }
}

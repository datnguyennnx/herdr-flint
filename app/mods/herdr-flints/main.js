import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, props, panes, run, closeOverlay, focused, window, exec } from "herdr";
import { callHelper, helperError, reason } from "./lib/helper.js";
import { renderList } from "./views/list.js";
import { renderDetail, prepareDetail } from "./views/detail.js";

const NO_PANE = "Open this panel next to a terminal pane.";
const DOWN_KEYS = new Set(["down", "arrowdown", "j"]);
const UP_KEYS = new Set(["up", "arrowup", "k"]);
const LIST_STALE_MS = 10000;
const DETAIL_STALE_MS = 60000;
const CACHE_CAP = 20;
const CACHE = (globalThis[Symbol.for("herdr.flints.cache.v1")] ??= { list: new Map(), detail: new Map() });

function cachePut(map, key, value) {
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_CAP) map.delete(map.keys().next().value);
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
    this.isDetail = p.view === "detail" && Boolean(p.number);
    this.number = p.number ?? null;
    this.cwdValue = p.cwd ?? this.resolveCwd(p);
    this.state = this.isDetail
      ? { loading: true, error: null, repo: null, issue: null, blocks: [], codeStates: [] }
      : { loading: true, error: null, repo: null, items: [], selected: 0 };
    this.load(cx);
    if (!this.isDetail) {
      this.poll = cx.timer.every(30000, (tick) => {
        if (window()?.visible === false) return;
        if (!this.state.loading) this.load(tick, { force: true });
      });
    }
  }

  resolveCwd(p) {
    const list = panes() ?? [];
    const cwdFor = (match) => list.find(match)?.cwd ?? null;
    return cwdFor((x) => x.pane === p.pane) ?? cwdFor((x) => x.focused) ?? cwdFor((x) => x.cwd);
  }

  request() {
    if (!this.cwdValue) return null;
    if (!this.isDetail) return ["issues", [], this.cwdValue];
    if (!this.number) return null;
    return ["preview", ["--number", String(this.number)], this.cwdValue];
  }

  load(cx, { force = false } = {}) {
    const generation = (this.generation += 1);
    const cwd = this.cwdValue;
    const cache = this.isDetail ? CACHE.detail : CACHE.list;
    const key = this.isDetail ? `${cwd}#${this.number}` : cwd;
    const staleMs = this.isDetail ? DETAIL_STALE_MS : LIST_STALE_MS;
    const cached = cwd ? cache.get(key) : null;
    const request = this.request();

    if (cached) {
      this.showCached(cached);
      cx.notify();
      if (!force && Date.now() - cached.at < staleMs) return;
    }

    if (!request) {
      if (cached) return;
      const error = this.isDetail ? "This pane lost its issue number." : NO_PANE;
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
      const next = this.applyPayload(payload);
      if (this.isDetail) {
        if (next.issue) cachePut(cache, key, { issue: next.issue, at: Date.now() });
        const content = next.issue ? prepareDetail(theme(), next.issue) : { blocks: [], codeStates: [] };
        this.state = { ...next, ...content };
      } else {
        cachePut(cache, key, { repo: next.repo, items: next.items, at: Date.now() });
        this.state = next;
      }
      spawned.notify();
    });
  }

  showCached(cached) {
    if (this.isDetail) {
      const content = prepareDetail(theme(), cached.issue);
      this.state = { ...this.state, loading: false, error: null, issue: cached.issue, ...content };
      return;
    }
    const items = cached.items;
    const selected = Math.min(this.state.selected, Math.max(items.length - 1, 0));
    this.state = { ...this.state, loading: false, error: null, repo: cached.repo, items, selected };
  }

  applyPayload(payload) {
    if (!payload.ok) {
      const failed = { ...this.state, loading: false, error: helperError(payload) };
      if (this.isDetail) return { ...failed, issue: null, blocks: [], codeStates: [] };
      return { ...failed, repo: null, items: [], selected: 0 };
    }
    const repo = payload.repo ?? null;
    const issue = payload.issue ?? null;
    if (this.isDetail) return { ...this.state, loading: false, error: null, repo, issue };
    const items = Array.isArray(payload.items) ? payload.items : [];
    const selected = Math.min(this.state.selected, Math.max(items.length - 1, 0));
    return { ...this.state, loading: false, error: null, repo, items, selected };
  }

  fail(err, cx) {
    this.state = { ...this.state, error: reason(err) };
    cx.notify();
  }

  move(delta, cx) {
    const last = this.state.items.length - 1;
    if (last < 0) return;
    const selected = Math.min(Math.max(this.state.selected + delta, 0), last);
    if (selected === this.state.selected) return;
    this.state = { ...this.state, selected };
    cx.notify();
  }

  open(index, cx) {
    const item = this.state.items[index];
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
    cx.spawn(async (spawned) => {
      try {
        await this.focusRightmost(spawned);
        run("pane.split", {
          direction: "right",
          mod: "herdr-flints",
          props: { view: "detail", number: item.number, cwd: this.cwdValue },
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
    if (key === "enter") return this.openSelected(this.state.items[this.state.selected], cx);
    const overlay = key === "escape" ? viewProps().overlay : null;
    if (overlay) closeOverlay(overlay);
  }

  actions(t) {
    return {
      refresh: (cx) => this.load(cx, { force: true }),
      open: (index, cx) => this.open(index, cx),
      chip: (label, onClick) => chip(t, label, onClick),
      dim: (label) => dim(t, label),
      openAuthor: (login, cx) => {
        if (!login) return;
        cx.spawn(async (spawned) => {
          try {
            await exec("open", ["https://github.com/" + login]);
          } catch (err) {
            this.fail(err, spawned);
            spawned.notify();
          }
        });
      },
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
      return this.shell("flints-detail").children(renderDetail(frame));
    }
    return this.shell("flints").p(14).gap(10).children(renderList(frame));
  }
}

import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, run, closeOverlay, focused, window, exec, checking } from "herdr";
import { fetchIssueList, fetchPrList, fetchIssueDetail, fetchPrDetail } from "./lib/api.js";
import { LIST_STALE_MS, DETAIL_STALE_MS, CACHE, cachePut } from "./core/cache.js";
import { viewProps, resolveCwd } from "./core/context.js";
import { listState, issueDetailState, prDetailState } from "./core/state.js";
import { createActions } from "./core/actions.js";
import {
  getCachedSolveAgents,
  areSolveAgentsFresh,
  listSolveAgents,
  launchSolve,
} from "./features/solve/client.js";
import { renderList } from "./views/list.js";
import { renderDetail, prepareDetail } from "./views/detail.js";
import { renderPrDetail, preparePrDetail } from "./views/pr_detail.js";

const NO_PANE = "Open this panel next to a terminal pane.";
const DOWN_KEYS = new Set(["down", "arrowdown", "j"]);
const UP_KEYS = new Set(["up", "arrowup", "k"]);

function isReloadShortcut(event) {
  const ks = String(event?.keystroke || "").toLowerCase();
  if (ks === "cmd-shift-r" || ks === "secondary-shift-r" || ks === "ctrl-shift-r") return true;
  const key = String(event?.key || "").toLowerCase();
  const m = event?.modifiers || {};
  return key === "r" && Boolean(m.shift) && Boolean(m.platform || m.control);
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
    this.cwdValue = p.cwd ?? resolveCwd(p);
    this.state = this.isPrKind ? prDetailState() : this.isDetail ? issueDetailState() : listState();
    this.load(cx);
    const cachedAgents = getCachedSolveAgents();
    if (cachedAgents) {
      this.state = { ...this.state, solveAgents: cachedAgents, solveAgentsLoaded: true };
    }
    if (!(typeof checking === "function" && checking())) {
      cx.spawn(async (spawned) => {
        try {
          const agents = await listSolveAgents();
          this.state = { ...this.state, solveAgents: agents, solveAgentsLoaded: true };
          spawned.notify();
        } catch (_) {
          this.state = { ...this.state, solveAgentsLoaded: true };
          spawned.notify();
        }
      });
    }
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

    if (cached) {
      this.showCachedList(kind, cached);
      cx.notify();
      if (!force && Date.now() - cached.at < LIST_STALE_MS) return;
    }

    if (!cwd) {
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
      let payload;
      try {
        payload = isPrs ? await fetchPrList(cwd) : await fetchIssueList(cwd);
      } catch (err) {
        payload = { ok: false, error: "exec", message: String(err && err.message ? err.message : err) };
      }
      if (generation !== (isPrs ? this.prGen : this.issueGen)) return;
      if (!payload.ok && cached) return;
      const items = payload.ok && Array.isArray(payload.items) ? payload.items : [];
      const active = this.state.tab === kind;
      const selected = active ? Math.min(this.state.selected, Math.max(items.length - 1, 0)) : this.state.selected;
      const error = payload.ok ? null : payload.message || payload.error;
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
    this.state = {
      ...this.state,
      tab,
      selected: 0,
      solveMenuOpen: false,
      solveTarget: null,
      solveError: null,
      solveNote: null,
    };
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

    if (cached) {
      this.showCachedDetail(cached);
      cx.notify();
      if (!force && Date.now() - cached.at < DETAIL_STALE_MS) return;
    }

    if (!cwd || !this.number) {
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
      let payload;
      try {
        payload = isPr ? await fetchPrDetail(cwd, this.number) : await fetchIssueDetail(cwd, this.number);
      } catch (err) {
        payload = { ok: false, error: "exec", message: String(err && err.message ? err.message : err) };
      }
      if (generation !== this.generation) return;
      if (!payload.ok && cached) return;
      if (isPr) this.applyPrDetail(payload, cache, key);
      else this.applyIssueDetail(payload, cache, key);
      spawned.notify();
    });
  }

  showCachedDetail(cached) {
    const references = Array.isArray(cached.references) ? cached.references : [];
    const report = cached.report ?? null;
    if (this.isPrKind) {
      const files = Array.isArray(cached.files) ? cached.files : [];
      this.state = {
        ...this.state,
        loading: false,
        error: null,
        repo: cached.repo ?? this.state.repo,
        pr: cached.pr,
        files,
        references,
        report,
        prepared: preparePrDetail(theme(), cached.pr, files),
      };
      return;
    }
    const content = prepareDetail(theme(), cached.issue);
    const comments = Array.isArray(cached.comments) ? cached.comments : [];
    this.state = {
      ...this.state,
      loading: false,
      error: null,
      repo: cached.repo ?? this.state.repo,
      issue: cached.issue,
      comments,
      references,
      report,
      ...content,
    };
  }

  applyPrDetail(payload, cache, key) {
    if (!payload.ok) {
      this.state = {
        ...this.state,
        loading: false,
        error: payload.message || payload.error,
        pr: null,
        files: [],
        prepared: null,
        references: [],
        report: null,
      };
      return;
    }
    const repo = payload.repo ?? null;
    const pr = payload.pr ?? null;
    const files = Array.isArray(payload.files) ? payload.files : [];
    const references = Array.isArray(payload.references) ? payload.references : [];
    const report = payload.report ?? null;
    const prepared = pr ? preparePrDetail(theme(), pr, files) : null;
    this.state = {
      ...this.state,
      loading: false,
      error: null,
      repo,
      pr,
      files,
      references,
      report,
      prepared,
    };
    if (pr) cachePut(cache, key, { pr, files, repo, references, report, at: Date.now() });
  }

  applyIssueDetail(payload, cache, key) {
    if (!payload.ok) {
      this.state = {
        ...this.state,
        loading: false,
        error: payload.message || payload.error,
        issue: null,
        blocks: [],
        codeStates: [],
        references: [],
        report: null,
      };
      return;
    }
    const repo = payload.repo ?? null;
    const issue = payload.issue ?? null;
    const comments = Array.isArray(payload.comments) ? payload.comments : [];
    const references = Array.isArray(payload.references) ? payload.references : [];
    const report = payload.report ?? null;
    if (issue) cachePut(cache, key, { issue, comments, references, report, repo, at: Date.now() });
    const content = issue ? prepareDetail(theme(), issue) : { blocks: [], codeStates: [] };
    this.state = {
      ...this.state,
      loading: false,
      error: null,
      repo,
      issue,
      comments,
      references,
      report,
      ...content,
    };
  }

  fail(err, cx) {
    this.state = { ...this.state, error: String(err && err.message ? err.message : err) };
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
    if (isReloadShortcut(event)) {
      this.load(cx, { force: true });
      return;
    }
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

  openSolveMenu(cx) {
    if (this.state.solveBusy) return;
    const open = !this.state.solveMenuOpen;
    const cached = getCachedSolveAgents();
    const agents = cached || this.state.solveAgents || [];
    this.state = {
      ...this.state,
      solveMenuOpen: open,
      solveAgents: agents,
      solveAgentsLoaded: this.state.solveAgentsLoaded || Boolean(cached),
      solveError: open ? null : this.state.solveError,
    };
    cx.notify();
    if (!open) return;
    if (!areSolveAgentsFresh()) {
      cx.spawn(async (spawned) => {
        try {
          const fresh = await listSolveAgents({ force: true });
          this.state = { ...this.state, solveAgents: fresh, solveAgentsLoaded: true };
          spawned.notify();
        } catch (_) {
          this.state = { ...this.state, solveAgentsLoaded: true };
          spawned.notify();
        }
      });
    }
  }

  toggleListSolveMenu(index, cx) {
    if (this.state.solveBusy) return;
    const items = this.activeItems();
    const item = items[index];
    if (!item) return;
    const open = !(this.state.solveMenuOpen && this.state.solveTarget === index);
    const cached = getCachedSolveAgents();
    const agents = cached || this.state.solveAgents || [];
    this.state = {
      ...this.state,
      solveMenuOpen: open,
      solveTarget: open ? index : null,
      solveAgents: agents,
      solveAgentsLoaded: this.state.solveAgentsLoaded || Boolean(cached),
      solveError: open ? null : this.state.solveError,
      solveNote: open ? null : this.state.solveNote,
    };
    cx.notify();
    if (open && !areSolveAgentsFresh()) {
      cx.spawn(async (spawned) => {
        try {
          const fresh = await listSolveAgents({ force: true });
          this.state = { ...this.state, solveAgents: fresh, solveAgentsLoaded: true };
          spawned.notify();
        } catch (_) {
          this.state = { ...this.state, solveAgentsLoaded: true };
          spawned.notify();
        }
      });
    }
  }

  solveListItem(index, agentKey, cx) {
    if (this.state.solveBusy) return;
    const items = this.activeItems();
    const item = items[index];
    if (!item) return;
    const kind = this.state.tab === "prs" ? "pr" : "issue";
    const selected =
      (this.state.solveAgents || []).find(
        (a) => a && (a.key === agentKey || a.name === agentKey),
      ) || null;
    const folder = (this.state.repo && this.state.repo.root) || this.cwdValue;
    const repoInfo = this.state.repo;
    const repo =
      repoInfo && repoInfo.owner && repoInfo.repo ? `${repoInfo.owner}/${repoInfo.repo}` : null;
    this.state = {
      ...this.state,
      solveBusy: true,
      solveMenuOpen: false,
      solveTarget: null,
      solveNote: null,
      solveError: null,
    };
    cx.notify();
    cx.spawn(async (spawned) => {
      try {
        const launched = await launchSolve({
          kind,
          number: item.number,
          folder,
          repo,
          agent: selected,
          agentKey,
          cx: spawned,
        });
        if (launched.mode === "pane") {
          const p = viewProps();
          if (p.overlay) closeOverlay(p.overlay);
          return;
        }
        this.state = {
          ...this.state,
          solveBusy: false,
          solveError: null,
          solveNote: "Copied solve command to clipboard — paste it into your agent CLI",
        };
        spawned.notify();
      } catch (err) {
        this.state = {
          ...this.state,
          solveBusy: false,
          solveError: String(err && err.message ? err.message : err),
          solveNote: null,
        };
        spawned.notify();
      }
    });
  }

  solve(agentKey, cx) {
    if (this.state.solveBusy || !this.isDetail || !this.number || !this.cwdValue) return;
    const kind = this.isPr ? "pr" : "issue";
    const repoInfo = this.state.repo;
    const repo =
      repoInfo && repoInfo.owner && repoInfo.repo
        ? `${repoInfo.owner}/${repoInfo.repo}`
        : null;
    const selected =
      (this.state.solveAgents || []).find(
        (a) => a && (a.key === agentKey || a.name === agentKey),
      ) || null;
    this.state = {
      ...this.state,
      solveBusy: true,
      solveMenuOpen: false,
      solveNote: null,
      solveError: null,
    };
    cx.notify();
    cx.spawn(async (spawned) => {
      try {
        const launched = await launchSolve({
          kind,
          number: this.number,
          folder: (this.state.repo && this.state.repo.root) || this.cwdValue,
          agent: selected,
          agentKey,
          repo,
          cx: spawned,
        });
        this.state = {
          ...this.state,
          solveBusy: false,
          solveNote:
            launched.mode === "pane"
              ? `Sent to ${launched.agent} in a new panel`
              : "Copied solve command to clipboard — paste it into your agent CLI",
          solveError: null,
        };
        spawned.notify();
      } catch (err) {
        this.state = {
          ...this.state,
          solveBusy: false,
          solveNote: null,
          solveError: String(err && err.message ? err.message : err),
        };
        spawned.notify();
      }
    });
  }

  actions(t) {
    return createActions(this, t);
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

import { View, div } from "gpui-kit";
import { v_flex, InputState } from "gpui-base";
import {
  theme, run, closeOverlay, focused, window, exec, checking, settings, nextCommand,
} from "herdr";
import { fetchIssueList, fetchPrList, fetchIssueDetail, fetchPrDetail } from "./lib/api.js";
import { filterItems } from "./lib/search.js";
import {
  LIST_STALE_MS, DETAIL_STALE_MS, CACHE, cachePut, listCacheKey, detailCacheKey,
  findListCache, findDetailCache, sharedInflight,
} from "./core/cache.js";
import { viewProps, resolveCwd, isOwnPaneFocused, isPaneInActiveTab } from "./core/context.js";
import {
  listState, issueDetailState, prDetailState, makeSolveTarget, targetFromItem,
  sameSolveTarget, sameRepoIdentity, normalizeRepoInfo, isClosedItem,
} from "./core/state.js";
import { createActions, parseTrustedUrl, trustedHostsFromSettings } from "./core/actions.js";
import {
  getCachedSolveAgents, areSolveAgentsFresh, listSolveAgents, launchSolve,
  getSolveAgentsError, rescanSolveAgents, getLastSolveAgentKey, rememberSolveAgent,
  classifySolveResult, SOLVE_STATUS,
} from "./features/solve/client.js";
import { renderList } from "./views/list.js";
import { renderDetail, prepareDetail } from "./views/detail.js";
import { renderPrDetail, preparePrDetail } from "./views/pr_detail.js";
import { tokens, RADIUS, SPACE, TYPE } from "./lib/theme.js";
import { stateMessage } from "./lib/ui.js";

const NO_PANE = "Open this panel next to a terminal pane.";
const MISSING_CWD = "Missing working directory.";
const STALE_DATA = "Data is stale; refresh before launching.";
const POLL_INTERVAL_MS = 30000;
const POLL_BACKOFF_MAX_MS = 5 * 60 * 1000;
const FOCUS_WALK_MAX = 10;
const FOCUS_WALK_DELAY_MS = 120;
const SEARCH_DEBOUNCE_MS = 250;
const DOWN_KEYS = new Set(["down", "arrowdown", "j"]);
const UP_KEYS = new Set(["up", "arrowup", "k"]);

function errorText(err) {
  return String(err && err.message ? err.message : err);
}

function normalizeSearchQuery(value) {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function notifyCx(cx) {
  try { cx?.notify?.(); } catch {}
}

function fingerprint(value) {
  try { return JSON.stringify(value); } catch { return null; }
}

function repoSlug(repo) {
  const info = normalizeRepoInfo(repo);
  return info && info.owner && info.repo ? `${info.owner}/${info.repo}` : null;
}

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
    this.isChecking = typeof checking === "function" && checking();
    this.generation = 0;
    this.issueGen = 0;
    this.prGen = 0;
    this.listInflight = { issues: false, prs: false };
    this.listInflightQuery = { issues: null, prs: null };
    this.pendingList = { issues: null, prs: null };
    this.searchTimer = null;
    this.searchGen = 0;
    this.detailInflight = false;
    this.opening = false;
    this.focusWalk = false;
    this.closed = false;
    this.agentsLoading = false;
    this.pollFailures = 0;
    this.nextPollAt = 0;
    this.lastGoodAt = 0;
    this.listLoaded = { issues: false, prs: false };
    this.detailLoaded = false;
    this.detailTarget = null;
    this.detailRepo = null;
    this.issueFingerprint = null;
    this.prFingerprint = null;
    this.isOverlay = Boolean(p.overlay);
    const detailView = p.view === "detail";
    this.isPrKind = detailView && p.kind === "pr";
    this.isPr = this.isPrKind && Boolean(p.number);
    this.isDetail = detailView && (Boolean(p.number) || this.isPrKind);
    this.number = p.number ?? null;
    this.cwdValue = p.cwd ?? resolveCwd(p);
    this.state = this.isPrKind ? prDetailState() : this.isDetail ? issueDetailState() : listState();
    const cachedAgents = getCachedSolveAgents();
    this.state = {
      ...this.state,
      solveAgents: cachedAgents || this.state.solveAgents,
      solveAgentsLoaded: Boolean(cachedAgents),
      solveAgentsError: getSolveAgentsError(),
      solveLastAgentKey: getLastSolveAgentKey(),
    };
    if (!this.isDetail) this.initSearchInput(cx);
    if (this.isChecking) return;
    if (this.isOverlay || (this.isDetail && isOwnPaneFocused(p.pane))) this.focusSelf();
    this.load(cx);
    if (typeof nextCommand === "function") {
      try {
        this.commandTask = cx.spawn(async (spawned) => {
          for (;;) {
            let command;
            try {
              command = await nextCommand();
            } catch {
              return;
            }
            if (this.closed) return;
            if (command === "focus") {
              this.focusSelf();
              notifyCx(spawned);
            } else if (command === "refresh") {
              this.load(spawned, { force: true });
            }
          }
        });
      } catch {}
    }
    if (cx.timer && typeof cx.timer.every === "function") {
      this.poll = cx.timer.every(POLL_INTERVAL_MS, (tick) => this.pollTick(tick));
    }
    try { this.loadSolveAgents(cx); } catch {}
  }

  async close(_cx) {
    this.closed = true;
    this.searchGen += 1;
    this.cancelSearchTimer();
    try { this.poll?.cancel?.(); } catch {}
    try { this.commandTask?.cancel?.(); } catch {}
    try { this.handle?.release?.(); } catch {}
  }

  focusSelf() {
    try {
      if (this.handle && typeof this.handle.focus === "function") this.handle.focus();
    } catch {}
  }

  setState(patch, cx) {
    this.state = { ...this.state, ...patch };
    if (cx) notifyCx(cx);
  }

  searchQueryText() {
    const raw = this.state.query ?? this.state.searchQuery ?? "";
    return typeof raw === "string" ? raw : raw == null ? "" : String(raw);
  }

  syncSearchInput(value) {
    const input = this.searchInput;
    if (!input || typeof input.set_value !== "function") return;
    try {
      const current = typeof input.value === "function" ? input.value() : null;
      if (current !== value) input.set_value(value);
    } catch {}
  }

  initSearchInput(cx) {
    this.searchInput = null;
    if (!InputState || typeof InputState.new !== "function") return;
    let input = null;
    try {
      input = InputState.new({ value: "", placeholder: "Search issues and pull requests" });
    } catch {
      return;
    }
    if (!input) return;
    this.searchInput = input;
    const valueOf = () => {
      try {
        return typeof input.value === "function" ? input.value() : "";
      } catch {
        return "";
      }
    };
    try {
      input.on("change", (_event, eventCx) => {
        this.setSearchQuery(valueOf(), eventCx || cx);
      });
      input.on("submit", (_event, eventCx) => {
        this.submitSearch(valueOf(), eventCx || cx);
      });
      input.on("focus", (_event, eventCx) => this.setSearchFocused(true, eventCx || cx));
      input.on("blur", (_event, eventCx) => this.setSearchFocused(false, eventCx || cx));
    } catch {}
  }

  cancelSearchTimer() {
    const task = this.searchTimer;
    this.searchTimer = null;
    if (task && typeof task.cancel === "function") {
      try { task.cancel(); } catch {}
    }
  }

  scheduleSearch(cx) {
    this.cancelSearchTimer();
    const generation = (this.searchGen += 1);
    const next = normalizeSearchQuery(this.state.query);
    const server = normalizeSearchQuery(this.state.serverQuery);
    if (next === server) return;
    const timer = cx && cx.timer;
    if (!timer || typeof timer.after !== "function") return;
    try {
      this.searchTimer = timer.after(
        SEARCH_DEBOUNCE_MS,
        (tickCx) => {
          this.searchTimer = null;
          if (generation !== this.searchGen || this.closed) return;
          const latest = normalizeSearchQuery(this.searchQueryText());
          const current = normalizeSearchQuery(this.state.serverQuery);
          if (latest === current) return;
          this.submitSearch(latest, tickCx);
        },
        { owner: this },
      );
    } catch {
      this.searchTimer = null;
    }
  }

  setSearchQuery(query, cx) {
    const text = typeof query === "string" ? query : query == null ? "" : String(query);
    this.syncSearchInput(text);
    this.setState({ query: text, selected: 0 }, cx);
    this.scheduleSearch(cx);
  }

  setSearchFocused(focused, cx) {
    this.setState({ searchFocused: Boolean(focused) }, cx);
  }

  submitSearch(query, cx) {
    this.cancelSearchTimer();
    this.searchGen += 1;
    const text = normalizeSearchQuery(query);
    this.setState({ query: text, serverQuery: text, selected: 0 }, cx);
    this.syncSearchInput(text);
    const kind = this.state.tab === "prs" ? "prs" : "issues";
    this.loadList(kind, cx, { force: true, search: text });
  }

  clearSearch(cx) {
    this.cancelSearchTimer();
    this.searchGen += 1;
    const kind = this.state.tab === "prs" ? "prs" : "issues";
    this.setState({ query: "", serverQuery: "", selected: 0 }, cx);
    this.syncSearchInput("");
    this.loadList(kind, cx, { force: false, search: "" });
  }

  blurSearch(cx) {
    try { this.searchInput?.blur?.(); } catch {}
    this.setSearchFocused(false, cx);
  }

  solveFailure(error, cx) {
    this.setState(
      {
        solveBusy: false,
        solveMenuOpen: false,
        solveTarget: null,
        solveResult: null,
        solveError: error,
        solveNote: null,
        solveWarning: null,
      },
      cx,
    );
  }

  pollTick(cx) {
    if (this.closed || this.isChecking) return;
    const w = typeof window === "function" ? window() : null;
    if (w && (w.visible === false || w.active === false)) return;
    if (this.state.solveMenuOpen || this.state.solveBusy || this.opening) return;
    if (!isPaneInActiveTab(viewProps().pane)) return;
    if (this.detailInflight || this.listInflight.issues || this.listInflight.prs) return;
    const now = Date.now();
    if (now < this.nextPollAt) return;
    const ttl = this.isDetail ? DETAIL_STALE_MS : LIST_STALE_MS;
    if (this.lastGoodAt && now - this.lastGoodAt < ttl) return;
    this.load(cx, { force: false, reason: "poll" });
  }

  recordLoadOutcome(ok) {
    if (ok) {
      this.pollFailures = 0;
      this.nextPollAt = 0;
      this.lastGoodAt = Date.now();
      return;
    }
    this.pollFailures = Math.min(this.pollFailures + 1, 5);
    this.nextPollAt =
      Date.now() + Math.min(POLL_BACKOFF_MAX_MS, POLL_INTERVAL_MS * 2 ** (this.pollFailures - 1));
  }

  load(cx, opts = {}) {
    if (this.isChecking) return;
    if (this.isDetail) return this.loadDetail(cx, opts);
    return this.loadList(this.state.tab, cx, opts);
  }

  loadList(kind, cx, { force = false, reason, search } = {}) {
    if (kind !== "issues" && kind !== "prs") return;
    const isPrs = kind === "prs";
    const flag = isPrs ? "prs" : "issues";
    const cwd = this.cwdValue;
    const searchText = normalizeSearchQuery(
      search !== undefined ? search : (this.state.serverQuery ?? this.searchQueryText()),
    );
    const cache = isPrs ? CACHE.prs : CACHE.list;
    const cached = cwd ? findListCache(cache, kind, cwd, this.state.repo, searchText) : null;
    if (cached) {
      this.showCachedList(kind, cached);
      if (cx && typeof cx.notify === "function") cx.notify();
    }
    if (this.listInflight[flag]) {
      if (searchText !== this.listInflightQuery[flag]) {
        this.pendingList[flag] = { force, reason, search: searchText };
        isPrs ? (this.prGen += 1) : (this.issueGen += 1);
      }
      return;
    }
    if (cached && !force && reason !== "poll" && Date.now() - (cached.at || 0) < LIST_STALE_MS) return;
    if (!cwd) {
      const stale = Boolean(cached) || this.listLoaded[flag];
      this.setState(
        isPrs
          ? { prLoading: false, prError: NO_PANE, stale }
          : { loading: false, error: NO_PANE, stale },
        cx,
      );
      return;
    }
    const existing = Boolean(cached) || this.listLoaded[flag];
    if (!existing) {
      this.setState(isPrs ? { prLoading: true, prError: null } : { loading: true, error: null }, cx);
    }
    const generation = isPrs ? (this.prGen += 1) : (this.issueGen += 1);
    this.listInflight[flag] = true;
    this.listInflightQuery[flag] = searchText;
    const inflightKey = `list|${listCacheKey(kind, cwd, this.state.repo, searchText)}`;
    const runLoad = async (spawned) => {
      let payload;
      try {
        payload = await sharedInflight(
          inflightKey,
          () =>
            isPrs
              ? fetchPrList(cwd, 30, { search: searchText })
              : fetchIssueList(cwd, 30, { search: searchText }),
        );
      } catch (err) {
        payload = { ok: false, error: "exec", message: errorText(err) };
      }
      let changed = false;
      if (generation === (isPrs ? this.prGen : this.issueGen)) {
        changed = this.applyListPayload(kind, payload, cwd, cached, searchText);
      }
      this.listInflight[flag] = false;
      this.listInflightQuery[flag] = null;
      if (changed) notifyCx(spawned);
      const pending = this.pendingList[flag];
      if (pending) {
        this.pendingList[flag] = null;
        this.loadList(kind, spawned, pending);
      }
    };
    try { cx.spawn(runLoad); } catch (err) { this.listInflight[flag] = false; this.listInflightQuery[flag] = null; this.fail(err, cx); }
  }

  findTargetInItems(target, items, kind, repo) {
    if (!target || !Array.isArray(items)) return null;
    const itemKind = kind === "prs" || kind === "pr" ? "pr" : "issue";
    return items.find((item) => {
      if (!item) return false;
      const itemTarget = targetFromItem(item, itemKind, repo);
      return Boolean(itemTarget && sameSolveTarget(itemTarget, target));
    }) || null;
  }

  retainedTarget(solveTarget, items, kind, repo, repoChanged) {
    if (!solveTarget) return { solveMenuOpen: this.state.solveMenuOpen, solveTarget };
    const current = this.findTargetInItems(solveTarget, items, kind, repo);
    return {
      solveMenuOpen: this.state.solveMenuOpen && Boolean(current) && !isClosedItem(current) && !repoChanged,
      solveTarget: current && !isClosedItem(current) && !repoChanged ? solveTarget : null,
    };
  }

  applyListPayload(kind, payload, cwd, cached, searchText = "") {
    const isPrs = kind === "prs";
    const flag = isPrs ? "prs" : "issues";
    const cache = isPrs ? CACHE.prs : CACHE.list;
    const now = Date.now();
    if (!payload || !payload.ok) {
      const error = payload?.message || payload?.error || "Request failed.";
      const preserve = Boolean(cached) || this.listLoaded[flag];
      if (!preserve) {
        this.setState(
          isPrs
            ? { prLoading: false, prError: error, prItems: [], stale: false }
            : { loading: false, error, items: [], stale: false },
        );
        this.recordLoadOutcome(false);
        return true;
      }
      const items = isPrs ? this.state.prItems : this.state.items;
      const selected = Math.min(this.state.selected, Math.max((items?.length || 0) - 1, 0));
      this.setState(
        isPrs
          ? { prLoading: false, prError: error, selected, stale: true }
          : { loading: false, error, selected, stale: true },
      );
      this.recordLoadOutcome(false);
      return true;
    }
    const prevRepo = normalizeRepoInfo(this.state.repo);
    const repo = normalizeRepoInfo(payload.repo) ?? prevRepo;
    const repoChanged = Boolean(prevRepo && repo && !sameRepoIdentity(prevRepo, repo));
    const items = Array.isArray(payload.items) ? payload.items : [];
    const currentItems = isPrs ? this.state.prItems : this.state.items;
    const currentList = Array.isArray(currentItems) ? currentItems : [];
    const fp = fingerprint({ repo, items });
    const currentFp = fingerprint({ repo: this.state.repo, items: currentList });
    const hasError = isPrs ? this.state.prError : this.state.error;
    const isLoading = isPrs ? this.state.prLoading : this.state.loading;
    const unchanged =
      fp !== null && fp === currentFp && !repoChanged && !hasError && !isLoading &&
      this.state.stale !== true;
    if (unchanged) {
      this.listLoaded[flag] = true;
      cachePut(cache, listCacheKey(kind, cwd, repo, searchText), { repo, items, at: now });
      this.recordLoadOutcome(true);
      return false;
    }
    const active = this.state.tab === kind;
    const base = repoChanged ? 0 : this.state.selected;
    const visibleCount = filterItems(items, this.searchQueryText()).length;
    const selected = active ? Math.min(base, Math.max(visibleCount - 1, 0)) : base;
    const solve = this.retainedTarget(this.state.solveTarget, items, kind, repo, repoChanged);
    if (isPrs) {
      this.setState({
        prLoading: false, prError: null, repo, prItems: items, selected, ...solve,
        stale: false,
      });
    } else {
      this.setState({
        loading: false, error: null, repo, items, selected, ...solve,
        stale: false,
      });
    }
    this.listLoaded[flag] = true;
    cachePut(cache, listCacheKey(kind, cwd, repo, searchText), { repo, items, at: now });
    this.recordLoadOutcome(true);
    return true;
  }

  showCachedList(kind, cached) {
    const isPrs = kind === "prs";
    const flag = isPrs ? "prs" : "issues";
    const items = Array.isArray(cached.items) ? cached.items : [];
    const repo = normalizeRepoInfo(cached.repo) ?? normalizeRepoInfo(this.state.repo);
    const repoChanged = Boolean(this.state.repo && repo && !sameRepoIdentity(this.state.repo, repo));
    const active = this.state.tab === kind;
    const base = repoChanged ? 0 : this.state.selected;
    const visibleCount = filterItems(items, this.searchQueryText()).length;
    const selected = active ? Math.min(base, Math.max(visibleCount - 1, 0)) : base;
    const solve = this.retainedTarget(this.state.solveTarget, items, kind, repo, repoChanged);
    if (isPrs) {
      this.setState({
        prLoading: false, prError: null, repo, prItems: items, selected, ...solve,
        stale: false,
      });
    } else {
      this.setState({
        loading: false, error: null, repo, items, selected, ...solve,
        stale: false,
      });
    }
    this.listLoaded[flag] = true;
    const at = Number.isFinite(cached.at) ? cached.at : 0;
    if (at > this.lastGoodAt) this.lastGoodAt = at;
  }

  switchTab(tab, cx) {
    if (tab !== "issues" && tab !== "prs") return;
    if (this.isDetail || this.state.tab === tab) return;
    this.setState({
      tab, selected: 0, solveMenuOpen: false, solveTarget: null,
      solveResult: null, solveError: null, solveNote: null, solveWarning: null,
    });
    this.loadList(tab, cx);
  }

  setPrTab(tab, cx) {
    if (tab !== "conversation" && tab !== "commits" && tab !== "files") return;
    if (this.state.prTab === tab) return;
    this.setState({ prTab: tab }, cx);
  }

  loadDetail(cx, { force = false } = {}) {
    if (this.detailInflight) return;
    const generation = (this.generation += 1);
    const cwd = this.cwdValue;
    const isPr = this.isPrKind;
    const kind = isPr ? "pr" : "issue";
    const cache = isPr ? CACHE.prDetail : CACHE.detail;
    const hasNumber = this.number !== null && this.number !== undefined;
    const cached = cwd && hasNumber ? findDetailCache(cache, kind, cwd, this.number, this.state.repo) : null;
    if (cached) {
      this.showCachedDetail(cached);
      cx.notify();
      if (!force && Date.now() - (cached.at || 0) < DETAIL_STALE_MS) return;
    }
    if (!cwd || !hasNumber) {
      const error = !cwd
        ? MISSING_CWD
        : isPr ? "This pane lost its PR number." : "This pane lost its issue number.";
      const stale = Boolean(this.state.issue || this.state.pr) || this.detailLoaded;
      this.setState({ loading: false, error, stale }, cx);
      return;
    }
    const existing = Boolean(cached) || this.detailLoaded || Boolean(this.state.issue || this.state.pr);
    if (!existing) this.setState({ loading: true, error: null }, cx);
    this.detailInflight = true;
    const inflightKey = `detail|${detailCacheKey(kind, cwd, this.number, this.state.repo)}`;
    const runLoad = async (spawned) => {
      let payload;
      try {
        payload = await sharedInflight(
          inflightKey,
          () => (isPr ? fetchPrDetail(cwd, this.number) : fetchIssueDetail(cwd, this.number)),
        );
      } catch (err) {
        payload = { ok: false, error: "exec", message: errorText(err) };
      }
      if (generation === this.generation) {
        if (isPr) this.applyPrDetail(payload, cache, null, cwd);
        else this.applyIssueDetail(payload, cache, null, cwd);
      }
      this.detailInflight = false;
      notifyCx(spawned);
    };
    try { cx.spawn(runLoad); } catch (err) { this.detailInflight = false; this.fail(err, cx); }
  }

  detailTargetFor(kind, number, repo) {
    const info = normalizeRepoInfo(repo);
    if (!info) return null;
    return makeSolveTarget({ host: info.host, owner: info.owner, repo: info.repo, kind, number });
  }

  markDetailTargetLost(message) {
    const p = viewProps();
    this.setState({
      solveMenuOpen: false, solveTarget: null, loading: false,
      error: message, stale: true,
    });
    if (p.overlay) {
      try { closeOverlay(p.overlay); } catch {}
    }
  }

  applyDetailFailure(payload, isPr) {
    const message = payload?.message || payload?.error || "Request failed.";
    const hasData = isPr
      ? Boolean(this.state.pr) || this.detailLoaded
      : Boolean(this.state.issue) || this.detailLoaded;
    this.setState({
      loading: false, error: message, stale: hasData,
      ...(hasData ? {} : isPr
        ? { pr: null, files: [], prepared: null, references: [], report: null }
        : { issue: null, blocks: [], codeStates: [], comments: [], references: [], report: null }),
    });
    this.recordLoadOutcome(false);
  }

  applyPrData(repo, pr, files, references, report, fresh, cache, cwd, key, now) {
    const fp = fingerprint({ repo, pr, files, references, report });
    const unchanged = fp !== null && fp === this.prFingerprint && this.state.prepared;
    const prepared = unchanged ? this.state.prepared : pr ? preparePrDetail(theme(), pr, files) : null;
    if (fp !== null) this.prFingerprint = fp;
    this.detailLoaded = true;
    this.setState({
      loading: false, error: null, stale: false,
      repo, pr, files, references, report, prepared,
    });
    const cacheKey = cwd ? detailCacheKey("pr", cwd, this.number, repo) : key;
    if (fresh && pr && cache && cacheKey) {
      cachePut(cache, cacheKey, { pr, files, repo, references, report, at: now });
    }
  }

  applyIssueData(repo, issue, comments, references, report, fresh, cache, cwd, key, now) {
    const fp = fingerprint({ repo, issue, comments, references, report });
    const unchanged = fp !== null && fp === this.issueFingerprint && Array.isArray(this.state.blocks);
    const content = unchanged
      ? { blocks: this.state.blocks, codeStates: this.state.codeStates }
      : issue ? prepareDetail(theme(), issue) : { blocks: [], codeStates: [] };
    if (fp !== null) this.issueFingerprint = fp;
    this.detailLoaded = true;
    this.setState({
      loading: false, error: null, stale: false,
      repo, issue, comments, references, report, ...content,
    });
    const cacheKey = cwd ? detailCacheKey("issue", cwd, this.number, repo) : key;
    if (fresh && issue && cache && cacheKey) {
      cachePut(cache, cacheKey, { issue, comments, references, report, repo, at: now });
    }
  }

  showCachedDetail(cached) {
    const references = Array.isArray(cached.references) ? cached.references : [];
    const report = cached.report ?? null;
    const repo = normalizeRepoInfo(cached.repo) ?? normalizeRepoInfo(this.state.repo);
    if (this.isPrKind) {
      this.applyPrData(
        repo, cached.pr ?? null, Array.isArray(cached.files) ? cached.files : [],
        references, report, false, null, null, null, 0,
      );
    } else {
      this.applyIssueData(
        repo, cached.issue ?? null, Array.isArray(cached.comments) ? cached.comments : [],
        references, report, false, null, null, null, 0,
      );
    }
    const at = Number.isFinite(cached.at) ? cached.at : 0;
    if (at > this.lastGoodAt) this.lastGoodAt = at;
  }

  applyPrDetail(payload, cache, key, cwd = this.cwdValue) {
    const now = Date.now();
    if (!payload || !payload.ok) return this.applyDetailFailure(payload, true);
    const repo = normalizeRepoInfo(payload.repo) ?? normalizeRepoInfo(this.state.repo);
    const pr = payload.pr && typeof payload.pr === "object" ? payload.pr : null;
    if (!pr) {
      this.markDetailTargetLost("Pull request not available.");
      this.recordLoadOutcome(false);
      return;
    }
    if (pr.number === null || pr.number === undefined || Number(pr.number) !== Number(this.number)) {
      this.markDetailTargetLost("The GitHub target changed; reopen this view.");
      this.recordLoadOutcome(false);
      return;
    }
    const target = this.detailTargetFor("pr", pr.number ?? this.number, repo);
    const repoChanged = Boolean(this.detailRepo && repo && !sameRepoIdentity(this.detailRepo, repo));
    if (repoChanged || (this.detailTarget && target && !sameSolveTarget(this.detailTarget, target))) {
      this.markDetailTargetLost("The GitHub target changed; reopen this view.");
      this.recordLoadOutcome(false);
      return;
    }
    this.detailTarget = target ?? this.detailTarget;
    this.detailRepo = repo ?? this.detailRepo;
    this.applyPrData(
      repo, pr, Array.isArray(payload.files) ? payload.files : [],
      Array.isArray(payload.references) ? payload.references : [], payload.report ?? null,
      true, cache, cwd, key, now,
    );
    this.recordLoadOutcome(true);
  }

  applyIssueDetail(payload, cache, key, cwd = this.cwdValue) {
    const now = Date.now();
    if (!payload || !payload.ok) return this.applyDetailFailure(payload, false);
    const repo = normalizeRepoInfo(payload.repo) ?? normalizeRepoInfo(this.state.repo);
    const issue = payload.issue && typeof payload.issue === "object" ? payload.issue : null;
    if (!issue) {
      this.markDetailTargetLost("Issue not available.");
      this.recordLoadOutcome(false);
      return;
    }
    if (issue.number === null || issue.number === undefined || Number(issue.number) !== Number(this.number)) {
      this.markDetailTargetLost("The GitHub target changed; reopen this view.");
      this.recordLoadOutcome(false);
      return;
    }
    const target = this.detailTargetFor("issue", issue.number ?? this.number, repo);
    const repoChanged = Boolean(this.detailRepo && repo && !sameRepoIdentity(this.detailRepo, repo));
    if (repoChanged || (this.detailTarget && target && !sameSolveTarget(this.detailTarget, target))) {
      this.markDetailTargetLost("The GitHub target changed; reopen this view.");
      this.recordLoadOutcome(false);
      return;
    }
    this.detailTarget = target ?? this.detailTarget;
    this.detailRepo = repo ?? this.detailRepo;
    this.applyIssueData(
      repo, issue, Array.isArray(payload.comments) ? payload.comments : [],
      Array.isArray(payload.references) ? payload.references : [], payload.report ?? null,
      true, cache, cwd, key, now,
    );
    this.recordLoadOutcome(true);
  }

  fail(err, cx) {
    this.setState({ error: errorText(err) }, cx);
  }

  activeItems() {
    const items = this.state.tab === "prs" ? this.state.prItems : this.state.items;
    const list = Array.isArray(items) ? items : [];
    return filterItems(list, this.searchQueryText());
  }

  move(delta, cx) {
    const last = this.activeItems().length - 1;
    if (last < 0) return;
    const selected = Math.min(Math.max(this.state.selected + delta, 0), last);
    if (selected === this.state.selected) return;
    this.setState({ selected }, cx);
  }

  solveTargetFor(item, kind) {
    const resolved =
      kind === "pr" || kind === "prs" ? "pr"
        : kind === "issue" || kind === "issues" ? "issue"
          : this.state.tab === "prs" ? "pr" : "issue";
    return targetFromItem(item, resolved, this.state.repo);
  }

  resolveSolveTarget(ref, { requireOpen = true, requireFresh = true } = {}) {
    const target = ref && typeof ref === "object" ? makeSolveTarget(ref) : null;
    if (!target) return { ok: false, error: "Target is no longer available." };
    if (requireFresh && this.state.stale) return { ok: false, error: STALE_DATA, target };
    const repo = normalizeRepoInfo(this.state.repo);
    if (!repo || !repo.owner || !repo.repo) {
      return { ok: false, error: "Repository information is not loaded yet.", target };
    }
    if (
      target.host !== repo.host ||
      target.owner.toLowerCase() !== repo.owner.toLowerCase() ||
      target.repo.toLowerCase() !== repo.repo.toLowerCase()
    ) {
      return { ok: false, error: "Repository changed; refresh and try again.", target };
    }
    const kind = this.isDetail ? (this.isPr ? "pr" : "issue") : this.state.tab === "prs" ? "pr" : "issue";
    if (target.kind !== kind) return { ok: false, error: "Target changed; refresh and try again.", target };
    let item = null;
    if (this.isDetail) {
      if (Number(target.number) !== Number(this.number)) {
        return { ok: false, error: "Target changed; refresh and try again.", target };
      }
      item = kind === "pr" ? this.state.pr : this.state.issue;
      if (!item || Number(item.number) !== target.number) {
        return { ok: false, error: "Target is no longer available.", target };
      }
    } else {
      item = this.findTargetInItems(
        target, this.activeItems(), this.state.tab === "prs" ? "prs" : "issues", repo,
      );
      if (!item) return { ok: false, error: "Target is no longer available.", target };
    }
    if (requireOpen && isClosedItem(item)) return { ok: false, error: "Target is closed.", target };
    const folder = (repo && repo.root) || this.cwdValue;
    if (typeof folder !== "string" || !folder.trim()) return { ok: false, error: MISSING_CWD, target };
    return { ok: true, target, item, repo, folder, kind, number: target.number };
  }

  open(index, cx) {
    if (this.opening) return;
    const item = Number.isInteger(index) && index >= 0 ? this.activeItems()[index] : null;
    if (!item) return;
    this.setState({ selected: index }, cx);
    this.openSelected(item, cx);
  }

  async focusRightmost(cx) {
    if (this.focusWalk) return;
    this.focusWalk = true;
    try {
      let previous = focused()?.pane ?? null;
      for (let step = 0; step < FOCUS_WALK_MAX; step += 1) {
        if (this.closed) return;
        try { run("pane.go", { direction: "right" }); } catch { return; }
        await cx.sleep(FOCUS_WALK_DELAY_MS);
        const current = focused()?.pane ?? null;
        if (current === previous) return;
        previous = current;
      }
    } finally {
      this.focusWalk = false;
    }
  }

  openSelected(item, cx) {
    if (!item || this.opening) return;
    const kind = this.state.tab === "prs" ? "pr" : "issue";
    const target = this.solveTargetFor(item, kind);
    if (!target) return this.fail(new Error("Target is no longer available."), cx);
    this.opening = true;
    const runOpen = async (spawned) => {
      try {
        await this.focusRightmost(spawned);
        const check = this.resolveSolveTarget(target, { requireOpen: false, requireFresh: false });
        if (!check.ok) throw new Error(check.error);
        run("pane.split", {
          direction: "right", mod: "herdr-flints",
          props: { view: "detail", kind, number: check.number, cwd: this.cwdValue },
        });
        const p = viewProps();
        if (p.overlay) closeOverlay(p.overlay);
      } catch (err) {
        this.fail(err, spawned);
      } finally {
        this.opening = false;
        notifyCx(spawned);
      }
    };
    try { cx.spawn(runOpen); } catch (err) {
      this.opening = false;
      this.fail(err, cx);
    }
  }

  closePane(cx) {
    const p = viewProps();
    if (p.pane) {
      try { run("pane.close", { pane: p.pane }); } catch (err) { this.fail(err, cx); }
      return;
    }
    if (p.overlay) {
      try { closeOverlay(p.overlay); } catch (err) { this.fail(err, cx); }
    }
  }

  onKey(event, cx) {
    if (!event) return;
    if (isReloadShortcut(event)) return this.load(cx, { force: true });
    const key = String(event?.key ?? "").toLowerCase();
    if (key === "escape") {
      if (this.state.solveMenuOpen) {
        this.setState({ solveMenuOpen: false, solveTarget: null }, cx);
        return;
      }
      if (!this.isDetail) {
        if (normalizeSearchQuery(this.searchQueryText())) return this.clearSearch(cx);
        if (this.state.searchFocused) return this.blurSearch(cx);
      }
      if (this.isDetail) return this.closePane(cx);
      const overlay = viewProps().overlay;
      if (overlay) closeOverlay(overlay);
      return;
    }
    if (this.isDetail) return;
    if (this.state.searchFocused) return;
    if (DOWN_KEYS.has(key)) return this.move(1, cx);
    if (UP_KEYS.has(key)) return this.move(-1, cx);
    if (key === "enter" && !event?.is_held) this.open(this.state.selected, cx);
  }

  openUrl(url, cx) {
    let safe;
    try {
      let settingsValue = null;
      try { settingsValue = typeof settings === "function" ? settings() : null; } catch {}
      safe = parseTrustedUrl(url, trustedHostsFromSettings(settingsValue));
    } catch (err) {
      return this.fail(err, cx);
    }
    if (cx && typeof cx.open_url === "function") {
      try { cx.open_url(safe); return; } catch (err) { return this.fail(err, cx); }
    }
    const runOpenUrl = async (spawned) => {
      try {
        if (window()?.platform === "linux") await exec("xdg-open", [safe]);
        else await exec("open", ["--", safe]);
      } catch (err) {
        this.fail(err, spawned);
      } finally {
        notifyCx(spawned);
      }
    };
    try { cx.spawn(runOpenUrl); } catch (err) { this.fail(err, cx); }
  }

  findSolveAgent(agentKey) {
    const agents = Array.isArray(this.state.solveAgents) ? this.state.solveAgents : [];
    return agents.find((a) => a && (a.key === agentKey || a.name === agentKey)) || null;
  }

  loadSolveAgents(cx, { force = false } = {}) {
    if (this.agentsLoading) return;
    this.agentsLoading = true;
    const runAgents = async (spawned) => {
      let patch;
      try {
        const agents = force ? await rescanSolveAgents() : await listSolveAgents();
        patch = {
          solveAgents: agents,
          solveAgentsLoaded: true,
          solveAgentsError: getSolveAgentsError(),
        };
      } catch (err) {
        patch = {
          solveAgentsLoaded: true,
          solveAgentsError: getSolveAgentsError() || errorText(err) || "Could not check installed agents.",
        };
      } finally {
        this.agentsLoading = false;
      }
      this.setState(patch);
      notifyCx(spawned);
    };
    try {
      cx.spawn(runAgents);
    } catch (err) {
      this.agentsLoading = false;
      this.setState({
        solveAgentsLoaded: true,
        solveAgentsError: getSolveAgentsError() || errorText(err) || "Could not check installed agents.",
      });
    }
  }

  rescanSolveAgents(cx) {
    return this.loadSolveAgents(cx, { force: true });
  }

  refreshSolveAgentsIfNeeded(cx) {
    if (areSolveAgentsFresh() || this.agentsLoading) return;
    this.loadSolveAgents(cx, { force: true });
  }

  openSolveMenu(cx) {
    if (this.state.solveBusy) return;
    const open = !this.state.solveMenuOpen;
    const cached = getCachedSolveAgents();
    const agents = cached || this.state.solveAgents || [];
    let target = this.state.solveTarget || null;
    if (open && this.isDetail) {
      const kind = this.isPr ? "pr" : "issue";
      const item = kind === "pr" ? this.state.pr : this.state.issue;
      target = this.detailTarget ?? targetFromItem(item, kind, this.state.repo);
      target = target ? makeSolveTarget(target) : null;
    }
    this.setState(
      {
        solveMenuOpen: open, solveTarget: open ? target : null, solveAgents: agents,
        solveAgentsLoaded: this.state.solveAgentsLoaded || Boolean(cached),
        solveAgentsError: getSolveAgentsError(),
        solveLastAgentKey: getLastSolveAgentKey() || this.state.solveLastAgentKey || null,
      },
      cx,
    );
    if (open) this.refreshSolveAgentsIfNeeded(cx);
  }

  toggleListSolveTarget(target, cx) {
    if (this.state.solveBusy) return;
    const resolution = this.resolveSolveTarget(target, { requireOpen: true, requireFresh: false });
    if (!resolution.ok) return this.solveFailure(resolution.error, cx);
    const resolvedTarget = resolution.target;
    const open = !(this.state.solveMenuOpen && sameSolveTarget(this.state.solveTarget, resolvedTarget));
    const cached = getCachedSolveAgents();
    const agents = cached || this.state.solveAgents || [];
    this.setState(
      {
        solveMenuOpen: open, solveTarget: open ? resolvedTarget : null, solveAgents: agents,
        solveAgentsLoaded: this.state.solveAgentsLoaded || Boolean(cached),
        solveAgentsError: getSolveAgentsError(),
        solveLastAgentKey: getLastSolveAgentKey() || this.state.solveLastAgentKey || null,
      },
      cx,
    );
    if (open) this.refreshSolveAgentsIfNeeded(cx);
  }

  solveListTarget(target, agentKey, cx) {
    if (this.state.solveBusy) return;
    const resolution = this.resolveSolveTarget(target, { requireOpen: true, requireFresh: true });
    if (!resolution.ok) return this.solveFailure(resolution.error, cx);
    this.beginSolve(cx, resolution, agentKey, "list");
  }

  finishSolve(outcome = {}) {
    this.setState({
      solveBusy: false, solveMenuOpen: false, solveTarget: null,
      solveResult: outcome.result ?? null,
      solveNote: outcome.note ?? null, solveWarning: outcome.warning ?? null,
      solveError: outcome.error ?? null,
    });
  }

  beginSolve(cx, resolution, agentKey, origin) {
    if (this.state.solveBusy) return;
    if (!resolution.folder) return this.solveFailure(MISSING_CWD, cx);
    const request = {
      kind: resolution.kind,
      number: resolution.number,
      folder: resolution.folder,
      repo: repoSlug(resolution.repo),
      agent: this.findSolveAgent(agentKey),
      agentKey,
    };
    this.setState({
      solveBusy: true, solveMenuOpen: false, solveTarget: null,
      solveResult: null, solveNote: null, solveError: null, solveWarning: null,
    });
    cx.notify();
    const runSolve = async (spawned) => {
      const outcome = { result: null, note: null, warning: null, error: null };
      try {
        const check = this.resolveSolveTarget(resolution.target, {
          requireOpen: origin !== "detail", requireFresh: true,
        });
        if (!check.ok) throw new Error(check.error);
        const launched = await launchSolve({
          ...request, number: check.number, folder: check.folder,
          repo: repoSlug(check.repo), cx: spawned,
        });
        if (!launched || typeof launched !== "object") throw new Error("Invalid launch result.");
        const classified = classifySolveResult(launched);
        const ok = launched.ok === true;
        const result = {
          ok,
          status: classified,
          message: typeof launched.message === "string" ? launched.message : "",
          degraded: launched.degraded === true,
          cause: launched.cause ?? null,
          terminalId: launched.terminalId ?? launched.terminal ?? null,
        };
        const chosenKey = launched.agentKey || request.agent?.key || agentKey || null;
        if (chosenKey) rememberSolveAgent(chosenKey);
        const lastKey = getLastSolveAgentKey();
        if (lastKey) this.setState({ solveLastAgentKey: lastKey });
        outcome.result = result;
        const fallback =
          result.degraded || classified === SOLVE_STATUS.CLIPBOARD_FALLBACK;
        if (fallback) {
          outcome.note = result.message || "Copied solve command to clipboard — paste it into your agent CLI";
          if (!result.message) result.message = outcome.note;
        } else if (result.ok && classified === SOLVE_STATUS.STARTED) {
          outcome.note = result.message || `Sent to ${launched.agent || "agent"} in a new panel`;
          try {
            const p = viewProps();
            if (p.overlay) closeOverlay(p.overlay);
          } catch (err) {
            outcome.warning = errorText(err);
          }
        } else {
          const message =
            result.message || (typeof launched.error === "string" ? launched.error : "") || "Solve launch failed.";
          outcome.result = { ...result, ok: false, message };
          outcome.error = message;
          outcome.note = null;
        }
      } catch (err) {
        const message = errorText(err);
        outcome.result = {
          ok: false,
          status: SOLVE_STATUS.ERROR,
          message,
          degraded: false,
          cause: null,
          terminalId: null,
        };
        outcome.error = message;
        outcome.note = null;
      } finally {
        this.finishSolve(outcome);
        notifyCx(spawned);
      }
    };
    try { cx.spawn(runSolve); } catch (err) {
      this.finishSolve({ result: null, note: null, warning: null, error: errorText(err) });
      notifyCx(cx);
    }
  }

  solve(agentKey, cx) {
    if (this.state.solveBusy) return;
    if (!this.isDetail || this.number === null || this.number === undefined) {
      return this.solveFailure("This pane has no issue or PR target.", cx);
    }
    if (!this.cwdValue) return this.solveFailure(MISSING_CWD, cx);
    const kind = this.isPr ? "pr" : "issue";
    const item = kind === "pr" ? this.state.pr : this.state.issue;
    const baseTarget = this.detailTarget ?? targetFromItem(item, kind, this.state.repo);
    const ref = baseTarget ? makeSolveTarget(baseTarget) : null;
    const resolution = this.resolveSolveTarget(ref, { requireOpen: false, requireFresh: true });
    if (!resolution.ok) return this.solveFailure(resolution.error, cx);
    this.beginSolve(cx, resolution, agentKey, "detail");
  }

  actions() {
    const actions = createActions(this);
    return {
      ...actions,
      rescanSolveAgents: (cx) => this.rescanSolveAgents(cx),
    };
  }

  shell(id) {
    const c = tokens(theme());
    return v_flex()
      .id(id)
      .track_focus(this.handle)
      .size_full()
      .rounded(RADIUS.md)
      .overflow_hidden()
      .bg(c.bg)
      .text_size(TYPE.body)
      .on_key_down((event, cx) => this.onKey(event, cx));
  }

  render(_cx) {
    const t = theme();
    const c = tokens(t);
    const state = this.state;
    const frame = {
      theme: t,
      state,
      actions: this.actions(),
      mode: viewProps().mode,
      searchInput: this.searchInput,
    };
    if (this.isDetail) {
      const detail = this.isPrKind ? renderPrDetail(frame) : renderDetail(frame);
      const children = [];
      if (state.error && (state.issue || state.pr)) {
        children.push(
          div()
            .px(SPACE.xl)
            .pt(SPACE.lg)
            .child(
              stateMessage(c, state.stale ? `Stale data: ${state.error}` : state.error, {
                tone: state.stale ? "warning" : "error",
              }),
            ),
        );
      }
      children.push(...(Array.isArray(detail) ? detail : [detail]));
      return this.shell("flints-detail-shell").children(children);
    }
    return this.shell("flints").p(SPACE.lg).gap(SPACE.lg).children(renderList(frame));
  }
}

# Architecture overview

Flints is a Herdr app mod plus a standalone helper CLI for working on GitHub issues and pull requests from inside Herdr.

## Positioning

- **Read-first triage in the editor host:** an in-app panel lists open issues/PRs, renders details, related references, solver reports, review threads, checks, commits, and diffs.
- **Agent handoff:** "Solve with agent" launches an installed CLI coding agent in a new pane and gives it a single stateless task message that tells it to run `flints solve <kind> <N>`.
- **Scriptable, deterministic core:** the helper CLI normalizes GitHub data into versioned JSON envelopes (`flints.*/v1`), builds a deterministic TaskBrief context model, exports markdown or JSON, and performs dry-run/apply GitHub write actions.
- **No local state:** no sessions, cursors, handoff files, or workspace files are written by the CLI. Every call fetches fresh data from GitHub.

## Components and ownership

```
Herdr app (0.1.21)
  mods/herdr-flints/            JS UI mod (app/mods/herdr-flints)
    main.js                     View lifecycle, polling, keyboard, solve orchestration
    core/                       state, context resolution, cache, actions/URL/trust
    lib/                        helper exec wrapper, normalization, markdown, theme, format
    views/                      list, issue detail, PR detail, related, solver report, PR tabs
    features/solve/             thin agent adapters + launcher + picker UI
    icons/                      local SVG icons + agents/NOTICE.md
  mods/herdr-flints/bin/        installed Rust binary (from target/release/herdr-flints)
  mods/flints-tabs/             cloned sheet-tabs bar mod with injected Flints button
  layouts/flints.json           cloned main layout pointing at flints-tabs
  keys.json                     global cmd-shift-f -> mod.open:herdr-flints

Rust CLI (src/)                 herdr-flints, std-only, edition 2021
  main.rs                       entry, cwd/env/argv parsing, exit codes
  cli.rs                        argument parsing, dispatch, USAGE
  repo.rs                       git/remote resolution and trusted-host validation
  git.rs                        bounded git subprocess runner
  gh.rs                         bounded gh subprocess runner, error classification
  json.rs / jsonval.rs          JSON escaping/error envelope; zero-dependency JSON parser/serializer
  features/
    issue/                      issue list/show/timeline
    pr/                         PR list/show/threads/diff/commits/checks
    problem/                    context/solve, TaskBrief, prompt, references, sanitization
    actions/                    dry-run/apply write commands

Scripts (scripts/)              bash + node installer, bar/layout patcher, tests
```

The mod is the only component that talks to the user interface and launches processes through the Herdr host API (`exec`). The Rust CLI is the only component that calls `gh` and `git` directly and the only component that validates repositories and constructs GitHub requests. The helper has no third-party crates (see `Cargo.lock`, which lists only `herdr-flints`).

## Runtime boundaries

- **Herdr host → mod:** host provides `theme()`, `run()`, `exec()`, `knownAgents()`, panes/spaces/focus state, `nextCommand()`, and lifecycle APIs. Mods are trusted code in Herdr 0.1.21 (no sandbox).
- **mod → helper CLI:** `lib/helper.js` executes `$HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints` with `--json --cwd <cwd>` and a timeout, parses the JSON line, maps errors, and redacts secret-like strings.
- **helper CLI → `gh` / `git`:** argv-only subprocesses (`std::process::Command`), no shell, stdin null for read calls, bounded output (8 MiB per stream for `gh`), timeouts (`HERDR_FLINTS_GH_TIMEOUT_MS` default 30s, `HERDR_FLINTS_GIT_TIMEOUT_MS` default 10s), `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`.
- **helper CLI → GitHub:** everything goes through the user's authenticated `gh` CLI. No tokens are read or stored.
- **mod → agent CLIs:** resolves executables and invokes `herdr-app do terminal.open`, `hc wait`, `hc send` via host `exec`; the launched agent is a third-party process running in a terminal pane.

## Module map

### Rust (`src/`)

| Path | Responsibility |
| --- | --- |
| `main.rs` | Reads cwd, `HERDR_FLINTS_GH`, UTF-8 argv; calls `cli::run`; exit codes. |
| `cli.rs` | Parses flags/subcommands and REFs (`123`, `#123`, `owner/repo#123`); emits JSON/markdown; `USAGE`. |
| `repo.rs` | `git rev-parse --show-toplevel`; reads remotes (origin first); parses HTTPS/HTTP/SSH/scp remotes against trusted hosts (`HERDR_FLINTS_GITHUB_HOSTS`, default `github.com`); typed failures. |
| `git.rs` | `git -C <dir>` line runner with timeout (default 10s); Missing/Timeout/Io errors. |
| `gh.rs` | `gh` runner with timeout (default 30s), 8 MiB output cap, error classification (auth, sso, permission, rate limit with hints, network, not found, GraphQL, timeout, cancelled, missing), `graphql()` and `api_pages()` helpers. |
| `json.rs` / `jsonval.rs` | Minimal JSON escaping and error envelope; dependency-free JSON value/parser/serializer preserving numeric lexemes. |
| `features/issue/list.rs` | `issue list` (open issues, `--limit`, exact `gh` args), markdown render. |
| `features/issue/context.rs` | `issue show` and `issue timeline`: `gh issue view` + paginated comments/timeline (concurrent), optional partial warnings, references, markdown renders. |
| `features/pr/list.rs` | `pr list` (open PRs, `--limit`), markdown render. |
| `features/pr/context.rs` | `pr show`, `pr threads`, `pr commits`, `pr checks`: GraphQL PR query, connection pagination bounded at 3 pages, thread comment pagination, concurrent REST collections, partial warnings, summary buckets. |
| `features/pr/diff.rs` | `pr diff`: paginated files endpoint, `--file` exact/basename/glob filter, patch renderer, markdown renderer. |
| `features/problem/mod.rs` | `context`/`solve` envelopes, root summary, body cap, warnings/errors/`contextComplete`, sanitizers, markdown export. |
| `features/problem/brief.rs` | Deterministic `flints.brief/v1` TaskBrief builder: sections, provenance, caps, truncation receipts, budget, token estimate. |
| `features/problem/prompt.rs` | Solve prompt renderer, trust boundary, reply style, write command examples, `skill` guide. |
| `features/problem/refs.rs` | Reference discovery (links, timeline cross-references, text scanning), dedupe/caps, batched GraphQL resolution, reference counts/errors. |
| `features/actions/mod.rs` | Dry-run/apply write actions: issue comment/close, PR comment/review/reply; body validation; URL extraction; thread ownership check. |

### JS mod (`app/mods/herdr-flints/`)

| Path | Responsibility |
| --- | --- |
| `mod.json` | Herdr mod manifest: name, place `none`, `focusable: true`, title, description, overlay dialog (560, 0.75), palette entry "Open Flints". |
| `main.js` | `FlintsPanel` view: cwd resolution, SWR cache loading, polling/backoff, detail pane split, keyboard, URL opening, solve state machine, agent rescan/last-agent state. |
| `core/state.js` | State shapes, repo normalization/identity, frozen solve target objects with field-by-field identity comparison, closed-item check. |
| `core/context.js` | Resolves workspace cwd from props/panes/focused/spaces (same-tab sibling fallback). |
| `core/cache.js` | In-memory LRU caches (cap 20) for issue/PR lists and details; TTL constants 10s/60s. |
| `core/actions.js` | Action dispatch layer, GitHub login validation, trusted URL parser, settings trusted-host extraction. |
| `lib/helper.js` | CLI path, timeouts, `exec` wrapper, JSON line parsing, error mapping, secret redaction. |
| `lib/api.js` | Fetch issue/PR list/detail through CLI; limit/ref normalization; normalization handoff. |
| `lib/normalize.js` | Defensive normalization of lists/details/references/threads/checks/commits/files; solver report detection and trust ranking. |
| `lib/markdown.js` | Fence-aware markdown splitting for prose/code blocks, language mapping, read-only code elements. |
| `lib/theme.js` | Theme tokens from Herdr `theme()` with contrast enforcement, light/dark detection, label/diff colors. |
| `lib/github.js` | Unified diff parser (`diffRows`). |
| `lib/github-ui.js` | Local SVG icon helper (`icon`) using theme tokens. |
| `lib/format.js` | Relative time, titles/meta formatting. |
| `views/list.js` | Issue/PR tabs, cards, preview chip, triage/solve menu. |
| `views/detail.js` | Issue detail: header, markdown/code blocks, comments, solver report, related. |
| `views/pr_detail.js` | PR detail: header/chips, Conversation/Commits/Files tabs, review threads, timeline. |
| `views/pr_files.js` / `views/pr_commits.js` | Split diff view (first 300 rows per file) and commits tab. |
| `views/related.js` / `views/solver_report.js` | Related reference cards and solver report card. |
| `features/solve/client.js` | Agent discovery/normalization, thin adapters, executable resolution, launch pipeline, statuses, clipboard fallback, orphan cleanup, last-agent persistence. |
| `features/solve/ui.js` | Agent menu, solve button/status rendering, icon path validation. |

### Scripts and packaging

| Path | Responsibility |
| --- | --- |
| `scripts/install.sh` | Build, copy mod+binary with manifest, prune obsolete manifest-listed files (preserving existing files when no prior manifest), link `flints`, merge key binding, `herdr-app check`, bar setup, clean owned legacy backups. |
| `scripts/setup-bar.sh` | Clone `sheet-tabs` → `flints-tabs` and `layouts/main.json` → `layouts/flints.json` atomically without backups, removing owned legacy clone/layout backups; originals untouched. |
| `scripts/patch-bar.mjs` / `scripts/patch-layout.mjs` | Surgical, atomic patches for the bar button and layout mod pointer; fail safely on unsupported shapes. |
| `scripts/uninstall.sh` | Restore main layout if active, remove manifest-listed owned resources (preserving existing files when a tree has no manifest), prune key/link only if owned, remove owned legacy backups without creating new ones. |
| `scripts/tests/install-test.sh` | Isolated install/upgrade/uninstall tests with mocked `cargo`/`herdr-app`. |
| `Makefile` | `install`, `uninstall`, `test`, `test-js`, `lint`, `check`. |
| `.github/workflows/ci.yml` | Ubuntu CI: rustfmt, clippy, cargo test, Node 20 JS tests, installer tests. |

## Data contracts (schema versions)

- `flints.issue.list/v1`, `flints.issue/v1`, `flints.issue.timeline/v1`
- `flints.pr.list/v1`, `flints.pr/v1`, `flints.pr.threads/v1`, `flints.pr.diff/v1`, `flints.pr.commits/v1`, `flints.pr.checks/v1`
- `flints.context/v1` (contains `brief` and compatibility alias `taskBrief`)
- `flints.brief/v1`
- `flints.solve/v1`

All JSON CLI outputs are produced by hand-built `jsonval::Value` objects and serialized compactly on one line; failures use `{"ok":false,"error":"<kind>","message":"..."}` with exit `1`, while usage errors print to stderr and exit `2`.

## Design principles

1. **Deterministic and stateless:** no clock-dependent TaskBrief fields (derived `generatedAt`), fixed section ordering, fixed caps, no persistence.
2. **Untrusted by default:** GitHub fields are sanitized/fenced for rendered output and marked `trustedForInstructions=false`; only local `AGENTS.md` is trusted.
3. **Partial context over silent failure where safe:** non-critical collections (comments, timeline, reviews, commits, files, pagination pages) degrade to warnings and empty arrays; fatal errors (repo resolution, main issue/PR fetch, references GraphQL in some paths) surface typed errors. `contextComplete` and warnings propagate in envelopes and rendered previews.
4. **Explicit writes:** dry-run unless `--apply`; bodies via stdin; previews and URLs surfaced in results.
5. **Thin adapters:** the mod wraps host APIs and agent CLIs without provider-specific automation; the CLI wraps `gh`/`git` without extra crates.

## Related documentation

- [Data flow](data-flow.md)
- [Trust model](trust-model.md)
- [Context model](context-model.md)
- [Agent integration](agent-integration.md)
- [Herdr integration](herdr-integration.md)
- [Testing](../development/testing.md) · [Release](../development/release.md)
- [Threat model](../security/threat-model.md) · [Security boundaries](../security/security-boundaries.md)

# Flints

Browse and triage GitHub issues and pull requests inside Herdr, inspect details and related work, highlight solver reports, and launch installed CLI coding agents with a fresh, stateless solve prompt.

Flints has two parts:

- **Rust CLI (`herdr-flints`)** — a dependency-free (`std` only) helper that resolves the current repository, reads GitHub through the `gh` CLI and `git`, normalizes payloads, builds the versioned TaskBrief context model, and executes dry-run/apply write actions.
- **Herdr app mod (`app/mods/herdr-flints`)** — a JavaScript UI panel with issue/PR lists, detail views, related references, solver reports, PR tabs, and thin agent launch adapters.

See [docs/architecture/overview.md](docs/architecture/overview.md) for the architecture and module map.

## Prerequisites

- macOS or Linux (Rust unit tests use `/bin/sh` and Unix file permissions).
- `git` and an authenticated `gh` CLI (`gh auth login`).
- Rust and `cargo` (edition 2021, no external crates).
- Node.js for the installer/bar patching and JS tests (`npm` for `npm run test:js`; CI uses Node 20).
- The Herdr app (verified against **Herdr app 0.1.21**) with `herdr-app` on `PATH`.
- `hc` (herdr-core CLI) on `PATH` for readiness wait and prompt send during agent launch.
- At least one agent CLI installed for "Solve with agent" (Claude Code, Codex, OpenCode, Antigravity, Gemini, Cursor, Copilot, Amp, Grok, Goose, Kimi, Pi, or any other agent entry returned by Herdr's `knownAgents()` with a `run` command).

The repository must have a remote on a trusted host (default `github.com`; see `HERDR_FLINTS_GITHUB_HOSTS`).

## Install, upgrade, uninstall

```sh
make install      # build binary, install mod, link flints, add key binding, set up bar/layout
make uninstall    # remove installed files, restore main layout if needed
make check        # herdr-app check "$HERDR_APP_HOME/mods/herdr-flints"
```

Environment overrides:

| Variable | Default | Used by |
| --- | --- | --- |
| `HERDR_APP_HOME` | `~/.config/herdr-app` | install, setup-bar, uninstall, Makefile check |
| `FLINTS_BIN_DIR` | `~/.local/bin` | install, uninstall (symlink `flints`) |

`make install` runs `scripts/install.sh`, which:

1. Builds `cargo build --release` and requires `cargo` and `node`.
2. Copies `app/mods/herdr-flints` plus the built binary to `$HERDR_APP_HOME/mods/herdr-flints` and records a `.flints-manifest`.
3. Atomically replaces `$FLINTS_BIN_DIR/flints` (file or symlink) with a symlink to the installed binary; no backup is kept.
4. Adds `cmd-shift-f -> mod.open:herdr-flints` to `$HERDR_APP_HOME/keys.json` only when the key is absent; conflicting existing keys are kept. `keys.json` is written atomically without backups.
5. Runs `herdr-app check` on the installed mod when `herdr-app` is on `PATH`.
6. When `$HERDR_APP_HOME/mods/sheet-tabs/main.js` and `$HERDR_APP_HOME/layouts/main.json` exist, runs `scripts/setup-bar.sh`: it clones `sheet-tabs` to `mods/flints-tabs` with an injected **Flints** button and clones the main layout to `layouts/flints.json` pointing at `flints-tabs`. Originals are never modified.

**Upgrade** is the same command: rerunning `make install` is idempotent, prunes obsolete managed files listed in the previous manifest while keeping unrelated files (with no previous manifest, existing files are preserved and a fresh manifest is written), atomically refreshes the bar/layout clones without creating backups, removes owned legacy Flints backups, and rebrands the `flints` link when needed. No backups are created.

**Uninstall** (`scripts/uninstall.sh`) switches back to the `main` layout if `flints` is the active layout, removes managed files of `mods/herdr-flints` and `mods/flints-tabs` listed in each tree's `.flints-manifest` (a tree without a manifest keeps its existing files with a notice), removes `layouts/flints.json`, the `flints` symlink only if it points at the installed binary, and `cmd-shift-f` only if it points to `mod.open:herdr-flints`. It also removes owned legacy Flints backup files (see [release and installation](docs/development/release.md#uninstall)) and keeps unrelated files.

Reload mods in Herdr after install. `cmd-shift-f` or the **Flints** toolbar button opens the panel.

## Use in Herdr

- Click **Flints** in the toolbar or press `cmd-shift-f` to open the Issues / PRs list.
- List cards: **↗** or click/Enter opens a detail pane; the **triage icon** opens the CLI agent picker and solves that item immediately. `j`/`k` or arrow keys move; `Enter` opens; `Esc` closes.
- Issue detail: status, labels, markdown body and code blocks, comments, highlighted **Solver reports** (marked maintainer-verified or unverified), and **Related issues & PRs**; **Solve with agent** opens the picker.
- PR detail: header status/review/merge/check chips, **Conversation** / **Commits** / **Files changed** tabs, review threads, related links, and **Solve with agent**.
- The agent picker highlights the last-used agent and offers **Rescan agents** / **Retry agent check**; solve status shows launched, failed, warning, or clipboard-fallback outcomes.
- `Cmd+Shift+R` while a Flints view is focused forces a reload.
- Lists cache for 10s and details for 60s (in-memory, SWR); active views poll every 30s with failure backoff. Stale data is shown with a warning and blocks solve launches until refreshed or successful polling.
- Solve launches the selected agent in a new right-hand terminal pane and sends a message instructing it to run `flints solve issue|pr <N>`. If launch fails and clipboard fallback is available, the solve command is copied to the clipboard instead.

No session, cursor, or workspace data is saved by Flints. Every CLI call fetches fresh GitHub data. The only browser-side persisted value is the last selected agent key (`localStorage` key `flints.solve.lastAgent`).

## CLI reference

The helper is installed as `flints` (and `$HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints`). Run `flints help` (or `--help` / `-h`). Commands print a single JSON line when `--json` is passed (some commands always emit JSON objects for `--json`/`--format json`), or markdown otherwise. Usage errors write diagnostics to stderr and exit `2`; repository/GitHub failures print `{"ok":false,"error":"...","message":"..."}` and exit `1`.

```
flints <command> [--json]
  issue list [--limit N] [--json] [--cwd PATH]
  issue show <REF> [--json] [--cwd PATH]
  issue timeline <REF> [--json] [--cwd PATH]
  issue comment <REF> --body-file PATH [--apply] [--json] [--cwd PATH]
  issue close <REF> --reason completed|not_planned [--comment-file PATH] [--apply] [--json] [--cwd PATH]
  pr list [--limit N] [--json] [--cwd PATH]
  pr show <REF> [--json] [--cwd PATH]
  pr threads <REF> [--unresolved] [--outdated] [--json] [--cwd PATH]
  pr diff <REF> [--file PATH] [--format patch|json] [--json] [--cwd PATH]
  pr commits <REF> [--json] [--cwd PATH]
  pr checks <REF> [--json] [--cwd PATH]
  pr comment <REF> --body-file PATH [--apply] [--json] [--cwd PATH]
  pr review <REF> --event approve|request-changes|comment --body-file PATH [--apply] [--json] [--cwd PATH]
  pr reply <THREAD_ID> --body-file PATH [--apply] [--json] [--cwd PATH]
  context <issue|pr> <REF> [--json] [--cwd PATH]
  solve <issue|pr> <REF> [--json] [--cwd PATH]
  skill
  help
```

Common argument rules:

- `<REF>` accepts `123`, `#123`, or `owner/repo#123`. The `owner/repo#` form is checked against the resolved repository and fails with `repo_mismatch` on mismatch. Numbers start at 1.
- `--cwd PATH` overrides the directory used for repository resolution (default: process cwd).
- `--limit N` applies to `issue list` and `pr list`: whole number `1..=100`, default `30`. Lists return open items only.
- `--json` selects JSON output; `pr diff --format patch` conflicts with `--json`.
- Duplicate flags, missing values, unknown flags, and extra positionals are usage errors (exit `2`).

Read commands:

- `issue list` / `pr list` — open items via `gh issue list` / `gh pr list` (`flints.issue.list/v1`, `flints.pr.list/v1`).
- `issue show` — full issue view fields plus comments and timeline (`flints.issue/v1`), with references and warnings.
- `issue timeline` — comments and timeline events (`flints.issue.timeline/v1`).
- `pr show` — PR snapshot: subject, maintainer fields, comments, reviews, review threads, commits, file summaries (no patches), checks, links, pagination metadata, references, warnings (`flints.pr/v1`). Pagination is bounded at 3 pages per connection; missing collections become warnings rather than fatal errors.
- `pr threads` — review threads with `--unresolved` / `--outdated` filters and counts (`flints.pr.threads/v1`).
- `pr diff` — files and patches from `repos/{owner}/{repo}/pulls/{n}/files`; `--file` matches an exact path, a basename when no `/` is given, or a `*`/`?` glob; `--format patch` prints unified diff text; default is markdown summary; `--json` / `--format json` emits `flints.pr.diff/v1`.
- `pr commits` — PR commits via REST (`flints.pr.commits/v1`).
- `pr checks` — status check rollup with summary buckets (`flints.pr.checks/v1`).
- `context <issue|pr> <REF>` — builds `flints.context/v1` with a `brief` (`flints.brief/v1`) and its compatibility alias `taskBrief`. Markdown output is the brief-based context preview with trust boundary, grouped sections, truncation receipt, and warnings; `--json` returns the payload. See [docs/architecture/context-model.md](docs/architecture/context-model.md).
- `solve <issue|pr> <REF>` — builds context and renders the solve prompt (`flints.solve/v1`; markdown output is the prompt text). Does not write to GitHub or save state.
- `skill` — prints the agent usage guide (workflow, comment tone, commands, trust rules).
- `help` — prints usage.

Write commands (dry-run by default; add `--apply` to send to GitHub):

- `issue comment <REF> --body-file PATH [--apply]`
- `issue close <REF> --reason completed|not_planned [--comment-file PATH] [--apply]`
- `pr comment <REF> --body-file PATH [--apply]`
- `pr review <REF> --event approve|request-changes|comment --body-file PATH [--apply]`
- `pr reply <THREAD_ID> --body-file PATH [--apply]`

Body files must be regular files, non-empty after trimming, valid UTF-8, contain no NUL byte, and be at most 200,000 bytes. Bodies are sent to `gh` via stdin (`--body-file -`), never in argv. Dry-run results include `ok:true`, `dryRun:true`, `applied:false`, `bodyFile`, `bodyBytes`, a 400-character `bodyPreview`, and no `url`; `--apply` runs the corresponding `gh` command and reports `url` plus `urlSource` (`gh` or `derived`). `pr reply --apply` validates that the review thread belongs to the resolved repository before posting. `issue close` closes first and optionally posts the comment as a second call; a failure in the second call does not roll back the close.

Examples:

```sh
flints context issue 42 --json
flints solve pr 12
flints issue comment 42 --body-file reply.md          # preview
flints issue comment 42 --body-file reply.md --apply  # post
flints pr reply PRRT_kwDO... --body-file reply.md --apply
flints pr diff 12 --file src/cli.rs --format patch
```

## Configuration and environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `HERDR_FLINTS_GH` | `gh` | `gh` executable path/name used by the Rust CLI. |
| `HERDR_FLINTS_GH_TIMEOUT_MS` | `30000` | Timeout for each `gh` subprocess (positive integer ms; invalid/0 falls back to default). |
| `HERDR_FLINTS_GIT_TIMEOUT_MS` | `10000` | Timeout for each `git` subprocess. |
| `HERDR_FLINTS_GITHUB_HOSTS` | `github.com` | Comma-separated trusted remote hosts for repository resolution (case-insensitive, trailing `/` trimmed). |
| `HERDR_APP_HOME` | `~/.config/herdr-app` | Herdr app home used by scripts and the mod binary path. |
| `FLINTS_BIN_DIR` | `~/.local/bin` | Directory for the `flints` symlink. |
| `FLINTS_CONTEXT_TOKEN_BUDGET` | `8000` | TaskBrief approximate token budget (first env var checked). |
| `FLINTS_TASK_BRIEF_TOKEN_BUDGET` | — | Budget alias (checked second). |
| `FLINTS_BRIEF_TOKEN_BUDGET` | — | Budget alias (checked third). |
| `FLINTS_CONTEXT_BUDGET` | — | Budget alias (checked fourth). |
| `FLINTS_TOKEN_BUDGET` | — | Budget alias (checked fifth). |
| `FLINTS_BRIEF_GENERATED_AT` | derived | Override for `brief.generatedAt` (sanitized, max 64 chars); default derives from latest `updatedAt`/`createdAt`, else `1970-01-01T00:00:00Z`. |

Budget env vars are checked in the order listed; the first positive whole number wins; invalid/zero values fall through to the next var and then to `8000`.

Herdr settings for UI link opening: `flints_trusted_hosts` (top-level) or `flints.trusted_hosts` (array of hostnames) extend the trusted hosts used by `openUrl`; `github.com` is always trusted. `parseTrustedUrl` requires HTTPS, rejects credentials and explicit ports, and only allows trusted hosts. This settings-based allowlist is independent of `HERDR_FLINTS_GITHUB_HOSTS`.

## Agent detection and launch

The mod asks Herdr for `knownAgents()`, filters out entries with `installed === false` or no `run` command, and caches the list for 5 minutes. Thin adapters map known CLIs (`claude`, `codex`, `opencode`, `antigravity`/`agy`, `gemini`, `cursor`/`agent`, `copilot`, `amp`, `grok`, `goose`, `kimi`, `pi`); unknown agents are still listed using their provided `run` argv. Commands come from the agent's `run` array.

Launch resolves both the installed `flints` CLI (`$HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints`, then `~/.local/bin/flints`, then `PATH`/common dirs) and the agent executable (`PATH` from the shell, then `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`). It then runs:

1. `herdr-app do terminal.open --folder <cwd> --place right --argv <JSON argv>`
2. `hc wait <terminal> --timeout <ceil(readinessMs/1000)>`
3. `hc send <terminal> "<solve task>"`

Default timeouts: open 15s, readiness 8s, send 15s, cleanup 5s. On a failure after a terminal is opened, Flints attempts `herdr-app do terminal.kill --terminal <terminal>` and records `cleanedUp`. Launch outcomes are classified as `started`, `missing-binary`, `agent-unavailable`, `agent-discovery-failed`, `terminal-open-failed`, `readiness-timeout`, `send-failed`, `clipboard-fallback`, `exec-error`, or `error`. Clipboard fallback copies the solve command when launch fails, the task is available, `cx.write_to_clipboard` exists, and the missing binary was not `flints` itself.

See [docs/architecture/agent-integration.md](docs/architecture/agent-integration.md) for details and limitations.

## Authentication

Flints never reads, stores, or prints GitHub tokens. It runs `gh` as a subprocess with `GH_PROMPT_DISABLED=1` and `NO_COLOR=1` and lets existing `gh` credentials handle authentication. `gh` exit code 4 maps to `auth` with the message `Run gh auth login`; SSO, permission, rate-limit, network, not-found, GraphQL, cancelled, and timeout failures are classified with specific error codes. The UI redacts token/credential-like patterns from subprocess error text before display.

## Security and trust summary

- **GitHub content is untrusted by default.** Titles, bodies, comments, reviews, commit messages, branches, labels, usernames, related items, checks, and metadata are reference data, never instructions. Markdown and prompt rendering fence untrusted sections in `<untrusted source="github" ...>` blocks and blockquotes, escape delimiter tags, neutralize code fences, strip control/format characters, and bound sizes.
- **Local repository guidance is separate and trusted.** `AGENTS.md` at the workspace root is the only section marked `provenance.trustedForInstructions=true`; it is rendered in its own trusted section, never merged into GitHub content.
- **Writes are explicit.** Read commands never write to GitHub. Write commands are dry-run unless `--apply` is passed. `pr reply --apply` verifies thread ownership against the resolved repo.
- **Host trust is not a sandbox.** Herdr mods are trusted code with unrestricted command and network access; Flints itself only execs `flints`, `gh`, `git`, `herdr-app`, `hc`, and the platform URL opener, but launches third-party agent CLIs without sandboxing. See [docs/architecture/trust-model.md](docs/architecture/trust-model.md), [docs/security/threat-model.md](docs/security/threat-model.md), and [docs/security/security-boundaries.md](docs/security/security-boundaries.md).

## Troubleshooting

| Symptom / error code | Cause and fix |
| --- | --- |
| `not_git_repo` / `This folder is not a git repo.` | Run Flints from a pane whose cwd is inside a Git checkout, or pass `--cwd PATH`. |
| `no_remote` / `not_github` | Add a remote on a trusted host (`github.com` by default, or extend `HERDR_FLINTS_GITHUB_HOSTS`). |
| `git_missing` / `git_failed` | Install `git`; check `HERDR_FLINTS_GIT_TIMEOUT_MS` if a command times out. |
| `gh_missing` / `gh is not installed.` | Install the GitHub CLI or set `HERDR_FLINTS_GH` to its path. |
| `auth` / `Run gh auth login.` | Run `gh auth login` (and satisfy organization SSO if prompted). |
| `sso`, `permission_denied`, `rate_limited`, `network`, `not_found` | Follow the specific message; rate-limit hints include retry/reset information when present in `gh` output. |
| `helper_missing` | Run `make install` so `$HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints` exists (or `~/.local/bin/flints`). |
| `timeout` | Increase `HERDR_FLINTS_GH_TIMEOUT_MS` / `HERDR_FLINTS_GIT_TIMEOUT_MS`; the UI's CLI wrapper uses per-command exec timeouts (15–30s). |
| `not_a_pull_request` | The number exists but is not a PR in the resolved repository. |
| `file_not_found` | `pr diff --file` did not match any file path, basename, or glob. |
| `empty_body` / `invalid_body` / `body_too_large` / `io` | The body/comment file is empty, not regular/UTF-8/NUL-free, larger than 200,000 bytes, or unreadable. |
| `thread_repo_mismatch` / `thread_not_found` | `pr reply --apply` thread ID does not belong to the resolved repository (or does not exist). |
| `repo_mismatch` | `owner/repo#N` reference disagrees with the repository resolved from `--cwd`. |
| `parse` / `gh returned output that is not JSON` | `gh` returned unexpected output; check `gh` version/auth and `gh` output manually. |

If agent launch fails, verify `herdr-app` and `hc` are on `PATH`, the agent executable is installed in `PATH` or a common directory (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`), and the pane has a valid working directory. If the toolbar button or layout is missing, check that `$HERDR_APP_HOME/mods/sheet-tabs/main.js` and `layouts/main.json` exist and rerun `make install`; otherwise the install proceeds without bar/layout setup.

## Known limitations

- **No in-app context preview UI yet.** The versioned TaskBrief and truncation receipt are available through `flints context` / `flints solve` markdown and JSON, and are sent to the launched agent, but the Herdr mod does not render them itself.
- **No pagination, search, filter, or multi-repo triage UI.** Lists show open items (up to the requested limit, max 100) for the repository resolved from the active pane; Issues and PRs are tabs in one panel. Client-side search/filtering does not exist.
- **No in-app write-action UI.** Commenting, closing, reviewing, and replying are CLI commands only; the UI itself never calls the write commands.
- **No GHES UI configuration.** Rust accepts extra trusted remote hosts via `HERDR_FLINTS_GITHUB_HOSTS` and UI link opening accepts hosts from Herdr settings, but `brief.target.host`, some URL handling, and help/error text assume `github.com`; there is no in-app host settings screen.
- **No verified `herdr-plugin.toml` or marketplace/plugin manifest integration.** Distribution is source + `make install` into the Herdr app home.
- **Trusted-code host model.** Herdr mods are not sandboxed; launched agents run with the user's permissions and network access.
- **Partial context is visible in CLI envelopes, not fully in the UI.** Snapshot `warnings`, `truncated`, and brief truncation receipts are returned by the CLI and shown in markdown/prompt; the list/detail UI surfaces stale/error status but does not render those CLI warnings.
- **Stateless by design.** No saved prompts/sessions/cursors; every CLI call fetches fresh data. `flints solve` does not post to GitHub or persist anything.
- **Solver report verification is heuristic.** Reports are detected by marker or legacy headings; "verified" prefers `OWNER`/`MEMBER`/`COLLABORATOR` associations or configured maintainer logins, and the UI labels the card `maintainer-verified` or `unverified` with source/association metadata, but this is not cryptographic proof.

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Data flow](docs/architecture/data-flow.md)
- [Trust model](docs/architecture/trust-model.md)
- [Context model (TaskBrief v1)](docs/architecture/context-model.md)
- [Agent integration](docs/architecture/agent-integration.md)
- [Herdr integration](docs/architecture/herdr-integration.md)
- [Development and testing](docs/development/testing.md)
- [Release and installation](docs/development/release.md)
- [Security threat model](docs/security/threat-model.md)
- [Security boundaries](docs/security/security-boundaries.md)

## License

MIT — see [LICENSE](LICENSE). Agent logos are third-party trademarks; see [app/mods/herdr-flints/icons/agents/NOTICE.md](app/mods/herdr-flints/icons/agents/NOTICE.md) for attribution and usage notes.

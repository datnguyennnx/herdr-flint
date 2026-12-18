# Security boundaries

Flints spans four trust zones: the Herdr host UI (trusted app + trusted mod code), the Rust helper CLI (local process), external subprocesses (`gh`, `git`, `herdr-app`, `hc`, agent CLIs), and GitHub (untrusted content, authenticated API). This document states what each boundary enforces and what it does not.

```
┌──────────────────────────────────────────────────────────────────────┐
│ Herdr app (0.1.21)                                                   │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │ mod JS: app/mods/herdr-flints (TRUSTED CODE, no sandbox)       │  │
│  │  - state, views, markdown/theme, URL validation, agent launch  │  │
│  │  - host APIs: exec, run, theme, knownAgents, nextCommand, ...  │  │
│  └───────────────┬───────────────────────────────┬────────────────┘  │
│                  │ exec(argv, cwd, timeout)      │ exec(herdr-app/hc/open)│
│                  v                               v                   │
│   ┌──────────────────────────────┐   ┌──────────────────────────┐    │
│   │ flints helper CLI (Rust)     │   │ terminal panes / agents  │    │
│   │ argv-only, std-only binary   │   │ (untrusted 3rd-party CLI)│    │
│   └──────┬───────────────┬───────┘   └──────────────────────────┘    │
└──────────┼───────────────┼───────────────────────────────────────────┘
           │ argv          │ argv
           v               v
      gh (user auth)    git (read-only queries)
           │
           v
       GitHub API / content (UNTRUSTED content, authenticated actions)
```

## Boundary matrix

| Boundary | Data crossing | Controls implemented | Not enforced / residual |
| --- | --- | --- | --- |
| GitHub content → context/prompt | Issue/PR titles, bodies, comments, reviews, commits, labels, branches, usernames, refs, checks, metadata | Untrusted-by-default classification; sanitization (control/format chars, delimiter escaping, fence neutralization); `<untrusted source="github">` fences + blockquotes in markdown/prompt; provenance `trustedForInstructions:false`; size caps/budget/excerpt; trust-boundary instructions + tests. JSON envelopes retain raw fields as structured data. | Model behavior can still follow injected instructions; JSON consumers must treat GitHub fields as untrusted; UI `TextView.markdown` renders detail markdown without Flints fencing. |
| Local repo guidance → context/prompt | Root `AGENTS.md` only | Separate `repository-guidance` section, provenance `repo:AGENTS.md`, `trustedForInstructions:true`; read ≤64 KiB, capped 1500 chars; rendered in trusted section, never mixed with GitHub sections. | Local repo content is trusted by design; nested/other instruction files are not read; agent has full workspace anyway. |
| Mod JS → helper CLI | Command argv (`--json --cwd ...`), cwd path, exec timeout | Fixed installed binary path (`<appHome>/mods/herdr-flints/bin/herdr-flints`); argv array (no shell); JSON line parsing; known error codes mapped; secret redaction of error text; timeouts (15–30s per command). | Helper binary and Herdr host are trusted; `exec` runs with user env/auth; helper output payload fields beyond errors are not redacted. |
| Helper CLI → `gh` | `HERDR_FLINTS_GH` (default `gh`), argv, stdin (write bodies) | No shell; `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`; stdin null for reads; fixed subcommands/arguments; repo/ref/thread validation; GraphQL escaped; 30s timeout configurable; 8 MiB output cap; error classification/clipping. | `gh` itself and its auth/config are trusted; `gh` may spawn helpers; output cap discards excess silently; error classification is heuristic string matching. |
| Helper CLI → `git` | `git -C <cwd> rev-parse --show-toplevel`, `remote`, `remote get-url` | No shell; argv array; stdin/stderr null; 10s timeout configurable; remote host allowlist (`github.com` default / `HERDR_FLINTS_GITHUB_HOSTS`); owner/repo validation. | `git` binary is trusted; local repo config can influence remote listing (host allowlist limits trust to allowed hosts); environment variables like `GIT_*` are inherited. |
| Helper CLI → local files | Body/comment files; `AGENTS.md` | Body files: regular file, ≤200 KB, no NUL, UTF-8, non-empty; no arbitrary walking; guidance only root `AGENTS.md` ≤64 KiB. No state files written. | File paths are user/agent supplied; flints reads whatever path they give if validations pass. |
| User/agent → GitHub writes | Comment/review/close/reply bodies + refs | Dry-run by default; `--apply` required; body via stdin; preview in result; applied URL validation/derivation; `pr reply` thread-id validation + ownership check when applying; no UI write actions. | Any caller with apply can act as the user's `gh` identity; close+comment not atomic; content can mention anyone. |
| Mod JS → links/browser | URLs from GitHub content/fields | `parseTrustedUrl`: HTTPS only, no credentials/ports, host allowlist `github.com` + Herdr settings `flints_trusted_hosts`/`flints.trusted_hosts`; login regex for author links; `open -- <url>` / `xdg-open` or `cx.open_url`. | Trusted-host URLs can be phishing paths; host markdown rendering may present links; settings allowlist is user-configured. |
| Mod JS → agent CLIs | `herdr-app do terminal.open --argv JSON`, `hc wait`, `hc send <task>` | Resolved executable paths; argv array (no shell); task string includes `flints solve` instruction; clipboard fallback suppressed when `flints` missing; orphan kill attempted on post-open failure. | Herdr `herdr-app`/`hc`/agent binaries and agent behavior trusted; agents run unsandboxed with user privileges/network; no prompt/permission mediation; pane persists after task; clipboard is system-visible. |
| Mod JS ↔ Herdr host | Theme tokens, panes/spaces/focus, settings, clipboard, localStorage | Uses documented host APIs; `checking()` early return avoids side effects during `herdr-app check`; icon paths restricted under `mods/herdr-flints/` and `.svg`; trusted-URL checks before `open_url`; last-agent value is just a key. | Host mods are trusted code with unrestricted exec/network per Herdr 0.1.21 docs; host API surface is not permission-mediated; localStorage is plain storage. |
| Installer scripts → filesystem | `$HERDR_APP_HOME`, `$FLINTS_BIN_DIR`, keys.json, layouts, mods | `set -euo pipefail`; path validation (absolute, no newlines, reject `/`); removal confined under `app_home`; manifest entries filtered for traversal/absolute; manifest-based pruning/removal with files preserved when no manifest exists; atomic temp+rename writes/replacements (no backups created); owned legacy Flints backup cleanup without following symlinked directories; `herdr-app check` gate; originals untouched; unsupported shapes fail safely. | Running with wrong valid home/bin paths modifies that location; PATH tools (`cargo`, `node`, `herdr-app`, `jq`) are trusted; owned legacy backups are removed while unrelated files remain; `rm`/`cp`/`mv` local filesystem permissions apply. |
| CI / tests | Source only | Tests use fake scripts/temp dirs; no network in unit tests; CI runs fmt/clippy/tests/installer fixtures. | CI does not run `herdr-app check` or live app tests; tests execute shell scripts/mock binaries as normal CI code. |

## Permission boundaries (explicit)

### What Flints can do without extra consent

- Read repository metadata via `git` (`rev-parse`, `remote`, `remote get-url`) inside the cwd passed by the user/host.
- Read GitHub data via `gh` with the user's existing `gh` authentication (`issue view`, `pr view`, `api graphql`, `api --paginate --slurp`).
- Read `AGENTS.md` at workspace root (≤64 KiB) when building context.
- Read body/comment files supplied to write commands.
- Open a detail pane, open trusted HTTPS URLs in the system browser, copy content to the clipboard (UI copy buttons and solve clipboard fallback).
- Launch a terminal pane with the selected agent via `herdr-app do terminal.open`, wait with `hc wait`, send the task via `hc send`.

### What requires an explicit action/flag

- **Mutating GitHub:** only write commands with `--apply` (`issue comment`, `issue close`, `pr comment`, `pr review`, `pr reply`). Dry-run results never call `gh` mutating commands (though the CLI still resolves the repo and reads body files).
- **Installer changes:** `make install`/`make uninstall`/`setup-bar.sh` write to `$HERDR_APP_HOME`/`$FLINTS_BIN_DIR`; run by the user explicitly.
- **URL opening:** only user clicks invoke `openUrl`/`openAuthor` (after validation); no automatic navigation from content.
- **Clipboard writes:** user-triggered copy buttons or solve clipboard fallback after a launch failure.

### What Flints never does

- Does not read, store, display, or transmit GitHub tokens itself; delegates auth entirely to `gh`.
- Does not execute a shell constructed from user/GitHub content (all subprocess calls use argv arrays; the only shell use is the fixed PATH probe and fixed validation `sh -c` helper in JS executable resolution, with data passed as positional `$1` or literals).
- Does not automatically post, comment, close, review, or reply to GitHub from read commands or the UI.
- Does not save sessions/cursors/workspace state; only `localStorage["flints.solve.lastAgent"]` persists in the host webview.
- Does not sandbox Herdr mods or launched agents; Herdr 0.1.21 documents mods as trusted code with unrestricted commands and network access.

## Trust assumptions to state clearly

1. The Herdr app/mod runtime, the installed `flints` binary, `gh`, `git`, `herdr-app`, `hc`, and selected agent CLIs are trusted executables.
2. The user's `gh` credentials authorize whatever the CLI/agent runs with `--apply`; Flints does not add scope checks beyond repo resolution and thread-ownership validation.
3. Local repository guidance (`AGENTS.md`) is trusted by design; a malicious checkout can influence the agent.
4. Model behavior remains probabilistic; prompt fencing and trust instructions are mitigations, not a guarantee.

## Related

- [Threat model](threat-model.md)
- [Trust model](../architecture/trust-model.md)
- [Context model](../architecture/context-model.md)
- [Herdr integration](../architecture/herdr-integration.md)

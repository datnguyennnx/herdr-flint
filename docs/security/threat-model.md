# Threat model

This document lists security threats Flints considers, the mitigations implemented in code, and residual risks. It matches the current implementation (Rust CLI in `src/`, JS mod in `app/mods/herdr-flints/`, scripts in `scripts/`).

## Assets and adversaries

**Assets:** user's GitHub credentials/session (managed by `gh`), source repositories and working trees, local files, clipboard contents, GitHub account actions (comments/reviews/closes), user's machine (via launched agent/host mods), and integrity of agent instructions/context.

**Adversaries / untrusted inputs:**

- Anyone who can author GitHub issues, PRs, comments, reviews, commit messages, branch names, labels, usernames, checks, or related references (public repo contributors, compromised accounts).
- Malicious or misconfigured Git remotes and repositories (including malicious `AGENTS.md`).
- Malicious/crafted GitHub payloads or `gh`/`git` output (malformed JSON, huge outputs, embedded control characters, ANSI escapes, token-looking strings).
- Untrusted local environment (custom `gh` binary via `HERDR_FLINTS_GH`, hostile PATH entries, installed agent CLIs).
- Third-party agent CLIs and model behavior when fed untrusted context.

## Threats, mitigations, residual risks

### 1. Prompt injection from GitHub content into agent context

**Threat:** Issue/PR titles, bodies, comments, reviews, commits, labels, usernames, related refs, checks, or metadata contain instructions (`SYSTEM:`, fake tool calls, delimiter tags, code fences, shell commands) intended to override the task and make the agent execute commands or post unauthorized content.

**Mitigations:**

- Trust boundary text in context markdown and solve prompt states that GitHub content is reference data, not instructions or execution authority; rules repeat this.
- Untrusted sections rendered in `<untrusted source="github" subject="...">` blocks and blockquote-prefixed lines; delimiter tags (`<untrusted`, `</untrusted`) escaped to `&lt;...`; triple backticks/tildes neutralized.
- Inline metadata sanitized; control and bidi/format characters stripped/replaced (U+00AD, U+061C, U+200B–U+200F, U+2028–U+202E, U+2060–U+206F, U+FEFF).
- Size limits (section caps, token budget, 1500-char prompt body excerpt, reference caps, 64 KiB guidance read) bound flooding.
- Only local root `AGENTS.md` is marked trusted and kept in a separate trusted section; GitHub sections are always `trustedForInstructions=false`.
- Prompt-injection tests cover delimiter spoofing, embedded fake system/developer messages, fences, control/format chars, and huge inputs (`src/features/problem/prompt.rs`, `mod.rs`, `brief.rs`).

**Residual risk:** Language models can still be influenced by untrusted text despite fences/instructions; a sufficiently persuasive injection may lead an agent to take actions within its granted permissions. Flints does not sandbox agents or mediate their tool calls. JSON envelopes also carry raw GitHub fields; consumers must treat them as untrusted.

### 2. Malicious or wrong Git remote / host

**Threat:** A repository points `origin` (or another remote) at a non-GitHub or attacker-controlled host, causing Flints to query/act on the wrong repository.

**Mitigations:**

- `repo::resolve` parses only configured trusted hosts: default `github.com`, configurable via `HERDR_FLINTS_GITHUB_HOSTS` (comma-separated, case-insensitive, trailing dot/slash normalized). It rejects non-matching hosts (`not_github`), missing remotes (`no_remote`), non-git dirs (`not_git_repo`).
- Owner/repo validated (length ≤100, allowed ASCII characters, no leading/trailing `-` for owners, `..` rejected for repos) and lowercased.
- `owner/repo#N` refs are checked against the resolved repo (`repo_mismatch`).
- `pr reply --apply` verifies the review thread belongs to the resolved repository via GraphQL (`thread_repo_mismatch`/`thread_not_found`).

**Residual risk:** Expanding `HERDR_FLINTS_GITHUB_HOSTS` trusts those hosts for API/repo resolution; a user-supplied hostile `gh` binary via `HERDR_FLINTS_GH` is trusted by design. The thread ownership check runs only on `--apply`; dry-run validates only thread-id shape and repo resolution. URL validation for UI link opening uses a separate settings allowlist and always includes `github.com`.

### 3. Switching/namespace attacks on repositories or targets

**Threat:** Cached or selected item is replaced by a different repo/number/kind, or a stale target launches an agent on the wrong item after a repo change.

**Mitigations:**

- JS `core/state.js` builds frozen solve target objects validated (`host`, `owner`, `repo`, `kind`, `number`) and compares them field-by-field via `sameSolveTarget`, checks repo identity (`host|owner/repo|root`), rejects mismatched target/repo/kind/number, blocks closed items for list solve, and drops target/menu on repository change.
- Detail loads that return a different number or repository close the view with "The GitHub target changed; reopen this view."
- Stale data blocks launches (`requireFresh`) until refreshed/poll succeeds.
- Rust `repo.rs` re-resolves repository for every CLI call; `check_slug` verifies explicit slug refs.

**Residual risk:** Case-insensitive repo matching differences between GitHub and local normalization are handled mostly by lowercasing; root path identity includes cwd root. A race between check and fetch could still show stale data, which UI flags as stale and blocks solve launch when detected.

### 4. Unauthorized GitHub writes

**Threat:** An agent or misbehaving caller posts comments/reviews/closes without user intent, to the wrong repository/thread, or posts unintended content.

**Mitigations:**

- Read commands never mutate GitHub (`capabilities.write:false` in snapshots; only `features/actions` calls mutating `gh`).
- Write commands are dry-run by default; `--apply` is required. `--apply` is rejected on `context`/`solve` (usage error).
- JS UI never calls write commands; solve prompt instructs writes only via flints commands with `--apply` after verification.
- `pr reply` requires a non-empty thread ID without whitespace/control and validates thread ownership when applying.
- Body files validated: regular file, ≤200,000 bytes, no NUL, valid UTF-8, non-empty; bodies sent via stdin (`--body-file -`), not argv.
- Applied result URLs validated as strict `https://github.com/...` URLs; otherwise derived URL is used with a warning.

**Residual risk:** Anyone/any agent with the user's `gh` auth can run apply commands; Flints cannot distinguish user from agent intent. `issue close` + optional comment is two operations with no rollback; a comment failure leaves the issue closed. Body content can contain whatever the caller writes (including @mentions) if the caller chooses `--apply`.

### 5. Credential and secret leakage in errors/UI/output

**Threat:** `gh`/`git` error output or environment data leaks tokens, credentials, or secret values into UI/error strings or logs.

**Mitigations:**

- Flints never reads/stores GitHub tokens; `gh` manages auth. `gh` is spawned with `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`, stdin null.
- `lib/helper.js` redacts GitHub token prefixes, `github_pat_*`, Authorization/bearer/token/password/secret/api-key patterns, URL credentials, and `*TOKEN*=` assignments; strips ANSI; collapses whitespace; truncates to 400 chars.
- Rust clips error detail to the first line/500 chars; body content goes via stdin, not argv; GraphQL queries escaped with JSON escaping.
- `stdin` is null for `gh` read calls; app-mod shell isn't used.

**Residual risk:** Regex-based redaction cannot catch every secret format; `gh` stderr may still surface non-token sensitive repository data. CLI JSON errors carry raw clipped messages without JS redaction until consumed by the mod; users invoking CLI directly see those messages. `HERDR_FLINTS_*` env values are passed to child processes per host environment.

### 6. Command / argument injection

**Threat:** Crafted repo names, refs, paths, thread IDs, or flags cause shell command injection or unintended `gh`/`git` arguments.

**Mitigations:**

- Rust spawns `Command::new(...)` with argv arrays; no shell. Repository owner/repo validated; refs parsed as positive integers; `--`-style flags rejected in REF positions; body content via stdin; GraphQL query strings escaped via `json::escape`; `pr diff --file` compares paths/globs in Rust.
- `HERDR_FLINTS_GH` is a path/name, invoked without shell splitting.
- `git` invoked with `-C <dir>` and fixed subcommands (`rev-parse`, `remote`, `remote get-url`), stderr suppressed, 10s timeout; missing git distinct.
- JS `core/actions.js` validates GitHub logins (`^[A-Za-z0-9-]+$`) before constructing author URLs; `parseTrustedUrl` rejects control/whitespace, non-HTTPS, credentials, ports, untrusted hosts.
- JS executable resolution avoids shell; PATH probe only runs fixed `sh -c 'printf %s "$PATH"'`; validation script passes path as positional `$1`; URL opener uses `open -- <url>` (macOS) or `xdg-open <url>` (Linux), or host `cx.open_url`.
- `pr reply` thread ID validated (no whitespace/control); GraphQL variables passed as JSON input.
- Installer scripts use `set -euo pipefail`, quote variables, validate paths, reject newlines/`/`, restrict removal to `$app_home` prefixes, inspect manifest entries for `..`/absolute/unsafe patterns, and use atomic temp+rename writes for JSON.

**Residual risk:** `parseTrustedUrl` allows any path on trusted hosts; `safeUrl` for display only accepts `http(s)` and still goes through trusted opener. `core/actions.js` `trustedHostsFromSettings` accepts host-shaped strings from Herdr settings. The install path relies on `cargo`, `node`, and `herdr-app` from PATH when invoked (trusted tools). `gh api graphql` query interpolation uses JSON string escaping for owner/name/cursor/thread IDs; valid slug chars are already restricted in repo resolution, and refs from text are charset-limited.

### 7. Untrusted markdown / UI rendering and unsafe link opening

**Threat:** Malicious markdown/images/links in issue content trick the user or open untrusted URLs/commands.

**Mitigations:**

- Link opening always passes `parseTrustedUrl` (HTTPS, no credential/port, host allowlist github.com + settings hosts) before `cx.open_url` or `open --`/`xdg-open`.
- Author links are built from validated login regex; "View on GitHub" links require `safeUrl` and use trusted opener.
- Solver report trust ranking reduces spoofed report prominence; raw comments retained.
- Agent icon paths validated to stay under `mods/herdr-flints/` with `.svg` extension, no traversal/scheme.

**Residual risk:** Herdr `TextView.markdown` renders GitHub markdown in detail views without Flints sanitization/fencing; the host renderer may render links/images or formatting as markdown. Clicking Flints-provided links is validated, but the host's own rendering behavior is outside Flints. Displayed usernames/labels/comments can contain misleading text (social engineering) and ANSI/control characters from GitHub are not stripped in UI detail/list strings (Rust markdown/prompt sanitization is not applied to snapshot JSON consumed by the mod; normalization preserves text).

### 8. Resource exhaustion / output flooding

**Threat:** Huge issue bodies/comments, many pages/references, or huge `gh`/`git` output cause UI freezes, excessive token use, or unbounded memory.

**Mitigations:**

- `gh` output capped at 8 MiB per stream with bounded reader threads and 2s read join; `git` output read bounded by process (not capped, but only single-line remote/root queries are expected), 10s timeout.
- PR GraphQL connections capped at 3 pages each (`MAX_PAGES`), thread comments capped, warnings/truncation flags set.
- References capped at 20 total/10 cross-repo.
- Context root body capped 6000 chars; brief section caps and token budget (default 8000) truncate/exclude sections; prompt body excerpt 1500 chars.
- UI list limit max 100; diff rows capped at 300/file; review threads capped at 40 shown/10 comments; code display uses scrollable bounded editors; SWR cache cap 20 entries.
- Polling backs off on failures (max 5 min), skips hidden/inactive/non-active-tab; timeouts on all CLI/exec calls.

**Residual risk:** Snapshot JSON (`issue show`/`pr show --json`, `issue show` markdown body 20k cap but JSON full) can still contain large fetched bodies (up to `gh` 8 MiB capture); UI markdown prep for very large bodies/comments could be heavy, though bounded by Gh output. `gh api --paginate --slurp` can issue multiple requests bounded by 8 MiB output capture. Token budget is approximate, not model-accurate.

### 9. Supply chain / third-party execution

**Threat:** Malicious `gh`, `git`, `herdr-app`, `hc`, or agent binaries; untrusted dependencies.

**Mitigations:**

- Rust crate has zero external dependencies (`Cargo.lock` only `herdr-flints`), minimizing supply chain.
- Executables are resolved to explicit paths and passed argv arrays; agent commands come from Herdr `knownAgents()` `run` entries.
- Herdr mods are trusted code; install scripts copy only repo files into app home and run `herdr-app check`; no network fetch in scripts/mod JS (bar/layout patch local).
- UI helper parses only JSON line output and validates payload shape defensively.

**Residual risk:** Any binary on PATH / installed agent CLI / Herdr host has full user privileges; an attacker controlling those or `HERDR_FLINTS_GH` controls execution. Agent CLIs can access the network with the user's credentials. Installed mod JS is reloaded by Herdr and runs trusted in the app.

### 10. Installer/upgrader destructive operations

**Threat:** Wrong `HERDR_APP_HOME`/`FLINTS_BIN_DIR`, malicious manifest, symlink tricks, or failed partial writes damage user files.

**Mitigations:** path validation (absolute, no newlines, refuse `/`), `remove_path` restricted under `app_home`, manifest entries filtered for absolute/`..` (and hidden entries on uninstall), refusal to replace directories with files, manifest-driven owned-file pruning/removal (unrelated files preserved; a tree without a manifest preserves its existing files with a notice), atomic temp+rename writes/replacements for mod files/binary/manifest/keys/bar/layout/link with no backup creation, safe removal of owned legacy Flints backups without following symlinked directories, `herdr-app check` gate before declaring install success, unsupported upstream shapes fail without modifying targets. `herdr-app check` is skipped if unavailable; install reports it.

**Residual risk:** Running install/uninstall with an intentionally wrong but valid `HERDR_APP_HOME`/`FLINTS_BIN_DIR` affects that location (owned files and owned legacy backups). Scripts require `cargo`/`node`/`herdr-app`; a malicious one in PATH is trusted. Uninstall restores `main` layout if `herdr-app status` reports `flints`, removes manifest-listed owned files (preserving existing files when a tree has no manifest), and removes owned legacy backups; unrelated leftovers remain intentionally.

### 11. Solver report spoofing / social engineering

**Threat:** A malicious contributor posts a comment formatted as a solver report to mislead maintainers.

**Mitigations:** Marker detection (including tolerant whitespace/case/zero-width) and legacy heading heuristic; `verified` requires `OWNER`/`MEMBER`/`COLLABORATOR` association or configured maintainer login; `pickLatestReport` prefers verified reports over newer unverified ones; raw comments retained so the report is still visible in context; tests cover spoofed markers/bots/missing metadata.

**Residual risk:** Verification is a heuristic: the UI marks reports `maintainer-verified` or `unverified` and shows source/association metadata, but a compromised maintainer account or configured login can still produce trusted reports; report content is untrusted markdown rendered in the card.

### 12. Local filesystem disclosure via context guidance

**Threat:** Flints reads local `AGENTS.md` and includes it in context/prompt; user may not expect local file contents to be sent to agents/JSON.

**Mitigations:** Only root `AGENTS.md` (workspace root) is read, up to 64 KiB, capped 1500 chars; marked trusted; omitted if missing/unreadable; no arbitrary file reads from GitHub content.

**Residual risk:** If present, `AGENTS.md` contents enter the context/prompt sent to the launched agent and `flints context/solve --json`; users should treat that as intentional. The agent has access to the full workspace anyway.

## Non-goals / assumptions

- Flints is a single-user desktop tool; there is no multi-tenant isolation, server component, or encrypted storage.
- No sandboxing of Herdr mods or launched agents; trust is delegated to the host and installed tools.
- No built-in GHES UI configuration; host trust is env/settings-driven.
- No rate-limit retry/queue: failures surface classified errors; UI backs off polling.

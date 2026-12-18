# Development and testing

## Prerequisites

- Rust toolchain with `cargo` (edition 2021; no third-party crates). `rustfmt` and `clippy` are used by CI and optional locally.
- Node.js (`node`) for JS tests, installer tests, and bar/layout patching (CI uses Node 20).
- `git` and an authenticated `gh` CLI for real usage; unit tests use fake `gh` scripts and temp git repos and do not need network access.
- Herdr app for `make check` / `herdr-app check`; not needed for Rust/JS/installer tests.

## Exact commands

```sh
# Rust unit tests (Makefile: make test)
cargo test --offline

# Formatting and lints (when rustfmt/clippy are installed; run in CI)
cargo fmt --all -- --check
cargo clippy --all-targets --offline

# JS tests (Makefile: make test-js, or npm run test:js)
node --test tests/js/lib.test.mjs tests/js/solve.test.mjs tests/js/design.test.mjs
node --test tests/js/*.test.mjs

# Installer/bar/uninstall tests (isolated temp fixtures, mocked cargo/herdr-app)
bash scripts/tests/install-test.sh

# Syntax checks (Makefile: make lint)
make lint
# equivalent to:
# bash -n scripts/install.sh scripts/uninstall.sh scripts/setup-bar.sh scripts/tests/install-test.sh
# node --check scripts/patch-bar.mjs
# node --check scripts/patch-layout.mjs
# find app/mods/herdr-flints -name '*.js' -type f -print0 | xargs -0 -n1 node --check

# Host load check for an installed mod (Makefile: make check)
herdr-app check "$HERDR_APP_HOME/mods/herdr-flints"
# default: herdr-app check "$HOME/.config/herdr-app/mods/herdr-flints"

# Whitespace/conflict check before returning work
git diff --check
```

Note: `git diff --check` only inspects tracked changes; untracked new files are not covered unless staged/intent-to-add. `make lint` covers shell and JS syntax but does not typecheck JS (the mod has hand-maintained `gpui-kit.d.ts`/`jsconfig.json` for editor help only).

## Test strategy

### Rust unit tests

Tests live in `#[cfg(test)] mod tests` inside each module and run with `cargo test --offline`:

- `src/cli.rs` — usage/help output, exit code 2 for bad commands/flags/refs, argument parsing for lists/refs/threads/diff/problem/actions, duplicate flag rejection, `--format patch` + `--json` conflict, `--limit` range 1..100.
- `src/gh.rs` — temp executable fake `gh` shell scripts verify argv, env (`GH_PROMPT_DISABLED=1`, `NO_COLOR=1`), JSON extraction, GraphQL argument shape, `api_pages` flattening, timeout kill, missing binary, failure classification (auth exit 4, SSO, permission, rate limit with hints, network, not found, GraphQL, cancelled), output validation.
- `src/git.rs` — spawn error classification and positive timeout override parsing.
- `src/repo.rs` — remote parsing (HTTPS/HTTP/SSH/scp, `.git` suffix, case folding, invalid owners/repos), trusted-host configuration, temp git repo multi-remote resolution (skips if `git` is unavailable), missing git vs timeout errors.
- `src/json.rs` / `src/jsonval.rs` — escaping/control chars and JSON parsing/serialization behavior.
- `src/features/issue/list.rs`, `pr/list.rs` — exact `gh` argv and envelope schema/markdown rendering.
- `src/features/issue/context.rs`, `src/features/pr/context.rs` — issue/PR snapshot assembly, pagination bounds/warnings, optional collection failures, thread filtering/counts, checks summary buckets, markdown renderers.
- `src/features/pr/diff.rs` — files fetch envelope, `--file` exact/basename/glob matching, patch/markdown rendering.
- `src/features/problem/*` — TaskBrief schema/determinism/provenance/trust flags, section caps and budget truncation, repository guidance trust, reference discovery/resolution/limits/error classification, context/solve envelope and markdown/prompt parity, injection resistance and huge-input bounding, sanitizer behavior, markdown renders.
- `src/features/actions/mod.rs` — dry-run skips `gh` and returns preview fields; apply records exact argv/stdin; close reason mapping (`not_planned` → `not planned`); GraphQL reply mutation/ownership checks; body file validations (missing/dir/empty/large/NUL/invalid UTF-8); URL extraction vs derived URL warning; markdown render.
- `src/main.rs` — UTF-8 argv rejection without panic, program-name skipping.

Tests use Unix-only constructs (shell fake `gh`, `std::os::unix::fs::PermissionsExt`); Windows is not supported by the test harness.

### JS tests

`node --test tests/js/*.test.mjs` uses `node:module` `registerHooks` to map host modules to data-URL stubs:

- `tests/js/lib.test.mjs` — normalization (`normalizeIssueList`, `normalizeIssueDetail`, `normalizePrList`, `normalizePrDetail`, references, solver report trust/spoofing, malformed data, error results preserving repo), formatting helpers (`relativeTime`, titles/meta/labels), `diffRows` (CRLF, hunk headers, pairing, blank context, no-newline markers), markdown fence splitting/language mapping/code caps, helper timeout/error/secret-redaction/JSON-line parsing, API defaults/limits/validation.
- `tests/js/solve.test.mjs` — solve number/task prompt quoting, terminal id extraction, agent normalization/adapters/command building, executable candidate expansion/resolution/error split (`missing-binary` vs `exec-error`), Flints CLI candidate resolution, icon path validation/fallback specs, launch timeout configuration, status classification and status view tones.
- `tests/js/design.test.mjs` — design token scales, theme token contrast/alpha behavior, markdown prose/code layout, shared UI helper states, view/solve control token rendering, and solve dropdown anchoring (`anchoredMenu` uses `Popup` with `top_right`, opening below the trigger).

Tests stub `herdr` (`appHome`, `exec`, `home`, `knownAgents`), `gpui-kit`, and `gpui-base`, and exercise view/solve render helpers through those stubs; they do not open a Herdr window or invoke real agent CLIs.

### Installer tests

`bash scripts/tests/install-test.sh` builds an isolated fixture under a temp dir and mocks `cargo` (creates a fake release binary) and `herdr-app` (`status`, `do`, `check`):

1. First install creates mod, binary, manifest, `flints` symlink, key binding, cloned bar with Flints button, `flints.svg`, `mods/flints-tabs/mod.json`, `layouts/flints.json`, removes seeded legacy Flints backups (no `.bak` files remain), leaves `main.json` and unrelated mods untouched.
2. Rerun is idempotent (no file modifications or new backups; no duplicate `panel-flints`).
3. Fresh install works into an empty app home and bin directory.
4. Upgrade prunes obsolete manifest-tracked files and keeps unrelated files/user tools.
5. Upgrade without a prior manifest preserves existing files and writes a fresh manifest that does not list them.
6. `setup-bar.sh` upgrade refreshes clones from updated upstream without backups and removes seeded legacy clone/layout backups.
7. Unsupported upstream shapes (broken `sheet-tabs/main.js`, invalid layout JSON) fail safely without modifying targets.
8. `patch-bar.mjs` rejects relaxed anchor shapes without the primary `panelIcons` changes anchor.
9. Uninstall restores `main` layout when active, removes owned resources, the owned key/symlink, and seeded legacy backups, keeps unrelated files, and reports each legacy backup removal.
10. Second uninstall is clean/idempotent and creates no backups.
11. Uninstall without manifests preserves unknown mod/tab files while still removing the owned layout, `flints` symlink, `cmd-shift-f` binding, and legacy backups.
12. `HERDR_APP_HOME=/` is refused by install and uninstall before changes.
13. Uninstall uses the `jq` fallback when `node` is absent (skipped if `jq` not installed).

### Host load check

`herdr-app check <mod-dir>` loads the mod once with `checking() === true` and reports initial-load errors. `install.sh` runs it automatically when `herdr-app` is on `PATH`; `make check` runs it against the installed mod. `setup-bar.sh` checks the cloned `flints-tabs` mod too. Flints' `FlintsPanel.init` returns early after creating its focus handle when `checking()` is true, so check mode does not spawn loads/timers.

## CI summary (`.github/workflows/ci.yml`)

Single `test` job on `ubuntu-latest`:

1. `actions/checkout@v4`
2. Install Rust stable minimal with `rustfmt`, `clippy`.
3. `cargo fmt --all -- --check`
4. `cargo clippy --all-targets --offline`
5. `cargo test --offline`
6. `actions/setup-node@v4` with Node 20
7. `npm run test:js` when `tests/js/*.test.mjs` exists (`node --test tests/js/*.test.mjs`)
8. `bash scripts/tests/install-test.sh`

CI does not run `herdr-app check`, JS view/UI tests, or end-to-end Herdr app tests.

## Manual verification checklist

- `make install` on a clean `HERDR_APP_HOME` and `FLINTS_BIN_DIR`; confirm output, no `.bak` files are created, `herdr-app check` pass, `mods/flints-tabs` and `layouts/flints.json` created when `sheet-tabs`/`main.json` exist.
- Open Herdr: `cmd-shift-f` / Flints button opens the panel; Issues/PRs tabs load; `↗` opens a detail pane `pane.split`; `Cmd+Shift+R` refreshes; `Esc` closes.
- Detail shows description, comments, related refs, solver reports (if present), PR tabs (Conversation/Commits/Files), review threads/diff rows.
- Solve menu lists agents; selecting one opens a right terminal, runs `hc wait` + `hc send`, and the agent starts `flints solve ...`. Verify failure status and clipboard fallback by temporarily hiding an agent binary.
- CLI smoke: `flints help`, `flints issue list --limit 5`, `flints context issue <n>`, `flints context pr <n> --json`, `flints solve pr <n>`, dry-run + `--apply` write commands against a test repository.
- Rerun `make install` (idempotency and no new backups), then `make uninstall` and confirm unrelated files remain, owned legacy backups are gone, and no `.bak` files remain.

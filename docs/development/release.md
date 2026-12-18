# Release and installation

## Versioning

- Current version: `0.1.0`.
- Version sources of truth: `Cargo.toml` (`[package] version`) and `package.json` (`version`); `Cargo.lock` records the same package version. `app/mods/herdr-flints/mod.json` and the install scripts carry no separate version field.
- No automated version bump, changelog generation, tag script, or release workflow exists in the repository; releases are manual from source. Keep `Cargo.toml` and `package.json` in sync and regenerate `Cargo.lock` (`cargo metadata`/`cargo test --offline` updates it) if the version changes.
- License: MIT (`LICENSE`, Copyright (c) 2026 datnguyennnx). The agent logo SVGs are third-party trademarks and are attributed separately in `app/mods/herdr-flints/icons/agents/NOTICE.md`; they are not claimed as MIT-licensed originals.

## Build

```sh
cargo build --release              # target/release/herdr-flints (strip = true)
```

No external crates are used (`Cargo.lock` lists only `herdr-flints`). The JS mod is plain ES modules; no JS build/bundling step exists. Node is used by the installer scripts and tests (`node --check`, `node -e` JSON updates, patch scripts).

## Install

```sh
make install                       # runs bash scripts/install.sh
```

Environment:

| Variable | Default | Meaning |
| --- | --- | --- |
| `HERDR_APP_HOME` | `$HOME/.config/herdr-app` | Herdr app home (mod destination, keys.json, layouts). |
| `FLINTS_BIN_DIR` | `$HOME/.local/bin` | Where the `flints` symlink is created. |

`install.sh` steps:

1. Validates paths are non-empty, relative paths are absolutized, no newlines, rejects `/` roots.
2. Requires `cargo` and `node`; verifies repo layout (`Cargo.toml`, `app/mods/herdr-flints`, `app/keys.json`, `scripts/setup-bar.sh`).
3. Preflights `$HERDR_APP_HOME/keys.json` (must parse as JSON object, `global` if present must be an object).
4. Runs `cargo build --release --manifest-path <repo>/Cargo.toml`; fails with cargo log on error.
5. Atomically copies (temp file + rename) `app/mods/herdr-flints/**` into `$HERDR_APP_HOME/mods/herdr-flints` and the built binary to `bin/herdr-flints`; skips unchanged files; writes `.flints-manifest` atomically listing all installed relative files.
6. Prunes obsolete managed files from the previous `.flints-manifest` (legacy fallback without manifest prunes stale files only under owned directories `core`, `features`, `icons`, `lib`, `views`); keeps unrelated files; removes empty directories; refuses unsafe manifest entries and unexpected directories.
7. Atomically replaces `$FLINTS_BIN_DIR/flints` (file or symlink) with a symlink to `$HERDR_APP_HOME/mods/herdr-flints/bin/herdr-flints`; no backup is created.
8. Merges `app/keys.json` (`global["cmd-shift-f"] = "mod.open:herdr-flints"`) into `$HERDR_APP_HOME/keys.json`: adds only when the key is absent; differing existing values are kept with a notice; writes atomically (temp file + rename) without backups.
9. Runs `herdr-app check <mod-dir>` when `herdr-app` is on `PATH` (failure aborts install); otherwise notes the check was skipped.
10. When both `$HERDR_APP_HOME/mods/sheet-tabs/main.js` and `$HERDR_APP_HOME/layouts/main.json` exist, runs `setup-bar.sh`. On success, removes owned legacy Flints backups using the patterns under Uninstall; no new backups are ever created.

## Upgrade

Rerun `make install` (newer checkout or same checkout). Behavior:

- Idempotent: unchanged files are not rewritten; no backups are ever created or retained.
- New/changed mod files are copied atomically; obsolete manifest-tracked files are removed.
- The release binary is replaced atomically and the `flints` symlink is replaced atomically if it points elsewhere; no backup is created.
- `setup-bar.sh` recopies and repatches clones from current upstream `sheet-tabs`/`main.json`, atomically replaces changed clone files and `layouts/flints.json` without backups, removes owned legacy clone/layout backups, refreshes the manifests; unsupported upstream shapes fail safely without partial changes.
- `herdr-app check` must pass for the installed mod and cloned bar mod when `herdr-app` is available.

## Uninstall

```sh
make uninstall                     # runs bash scripts/uninstall.sh
```

Behavior:

- Refuses unsafe paths (`/`, newlines, paths escaping `app_home`).
- If `herdr-app` is available and the active layout is `flints`, switches back to `main` (`herdr-app do layout.switch '{"name":"main"}'`).
- Removes managed files of `$HERDR_APP_HOME/mods/herdr-flints` listed in `.flints-manifest` (or fallback list `mod.json`, `main.js`, `bin/herdr-flints` plus owned dirs), `mods/flints-tabs` owned files (manifest or `mod.json`, `main.js`, `flints.svg`), and `layouts/flints.json`. Unrelated files are kept. Owned legacy Flints backups are removed and reported: `$HERDR_APP_HOME/keys.json.bak`, `keys.json.bak-install-*`, `keys.json.bak-uninstall-*`, `layouts/flints.json.bak*`, `mods/flints-tabs` `.bak`/`.bak-*` entries, manifest-managed `mods/herdr-flints` `.bak*` entries, and `$FLINTS_BIN_DIR/flints.bak*` files/symlinks; symlinked directories are not traversed and unrelated files are preserved.
- Removes `$FLINTS_BIN_DIR/flints` only if it is a symlink pointing at the expected installed binary.
- Removes `cmd-shift-f` from `$HERDR_APP_HOME/keys.json` only if its value is exactly `mod.open:herdr-flints` (node script with jq fallback; atomic temp+rename write, no backup). Other bindings are kept.
- Idempotent: rerunning prints `nothing to remove` and makes no changes.

## Release checklist

1. **Clean tree / scope:** confirm changes are limited to intended files; `git diff --check` clean; no stray build artifacts or temp files.
2. **Rust checks:** `cargo fmt --all -- --check`, `cargo clippy --all-targets --offline`, `cargo test --offline` pass.
3. **JS checks:** `node --test tests/js/*.test.mjs` (or `npm run test:js`) passes; `make lint` passes.
4. **Installer checks:** `bash scripts/tests/install-test.sh` passes (install, idempotent rerun, upgrade prune, bar upgrade without backups and legacy cleanup, unsupported shape failure, uninstall/restore/legacy backup cleanup, jq fallback).
5. **Host check:** `herdr-app check "$HERDR_APP_HOME/mods/herdr-flints"` passes locally (or verify install's check step on a fresh fixture/app home).
6. **Version:** bump `Cargo.toml` and `package.json` (and refresh `Cargo.lock`) for a release; confirm `LICENSE` and `app/mods/herdr-flints/icons/agents/NOTICE.md` are present and accurate.
7. **Documentation:** verify README CLI usage matches `src/cli.rs` `USAGE`, env var list matches code, and docs describe actual behavior/known gaps.
8. **Manual smoke:** install into a clean `HERDR_APP_HOME`/`FLINTS_BIN_DIR`, reload Herdr, open panel (key/button/palette), load lists/details, run a solve launch, dry-run and apply a write command on a test repo, rerun install, then uninstall and confirm no `.bak` files remain and layout/keys restore correctly.
9. **Publish:** commit and tag per repository policy (no release automation or artifact publishing exists in-repo; distribution is source + `make install`).

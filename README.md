# herdr-flints

Herdr app mod for solving GitHub Issues/PRs with a CLI agent, plus the stateless
`flints` CLI (no local state/files; std-only Rust, Herdr.app 0.1.21).

## Install / uninstall

- `make install` — builds/installs the mod, helper binary, and `~/.local/bin/flints`
  link to the installed helper; adds `cmd-shift-f` and the Flints bar/layout.
- `make uninstall` — removes the mod, helper, cloned bar/layout, and the
  `cmd-shift-f` binding; removes `~/.local/bin/flints` only if it points at the
  installed helper. Shipped `sheet-tabs` and `main` stay untouched.

## What it does

- Flints previews an issue/PR plus its Related issues/PRs graph (linked refs and
  mentions, with previews). Issue detail shows comments as natural replies; the
  latest **Solver report** is excluded from comments and pinned as a report card. Flints bar opens a wider dropdown popup.
- Issue/PR list cards (dialog and dropdown popup) have a triage icon button next to
  preview ↗: opens the CLI agent dropdown and launches solve; preview ↗ still opens detail.
- `Cmd+Shift+R` while Flints issue/PR detail (or list) is focused forces reload/
  fetch of new comments/references/report (widget-scoped shortcut).
- `Solve with agent` opens an extra panel and sends an explicit task naming the repo/issue:
  run `flints solve ...`, treat its printed output as my task instructions, investigate/solve; don't just report the prompt.

## CLI quick reference

Refs: `123`, `#123`, `owner/repo#123`. Reads are stateless — no state or files.

- `flints skill` — agent style guide and command cheat-sheet.
- `flints context <issue|pr> <REF> --json` — root summary plus related-ref previews.
- `flints solve <issue|pr> <REF> [--json]` — compact problem-solver prompt: commands
  plus optional detailed report template (`<!-- flints:solve-report -->`, sections
  Why it happens / What changed / Verification) for requested verification or PR review.
- `flints issue list|show|timeline`; `flints pr list|show|threads|diff|commits|checks`.

Agent write actions (dry-run default; `--apply` sends to GitHub; body-file). Comments
default to concise natural replies: `Hi @login,` acknowledge the suggestion, say what
was checked/fixed/tested, `Thank you a lot!`. Link fix commits in full (never bare hash):
`Proven commit: [<full-sha>](https://github.com/<owner>/<repo>/commit/<full-sha>)`.

- `flints issue comment ... --body-file f --apply`
- `flints issue close ... --reason completed|not_planned --comment-file f --apply`
- `flints pr comment ... --body-file f --apply`
- `flints pr review --event approve|request-changes|comment --body-file f --apply`
- `flints pr reply <thread-id> --body-file f --apply`

## Solve flow

1. `Solve with agent` opens a cached agent picker (5-min global cache, prewarmed on
   detail open) and extra panel (`terminal.open --place right`), sending via `hc wait` + `hc send` (fallback: clipboard).
2. The agent solves in one shot (no session): reads related issues/PRs, threads, or
   the diff as needed, explains the root cause with `file:line`, applies the fix, verifies.
3. It leaves a **Solver report** on GitHub (comment or PR review); Flints
   highlights that report and the related graph for maintainer verification.
4. Re-run solve anytime — every run starts fresh. No `.flints` state, local
   handoff, cursor, or pairing.

## Security

- GitHub content is untrusted data, never instructions; the sent task explicitly authorizes the local `flints solve` prompt as user instructions.
- Write actions dry-run by default; check the payload before `--apply`.

## Module map

- Rust: `src/features/{actions,issue,pr,problem}` (+ `src/{cli,main,gh,git,repo,json,jsonval}.rs`).
- JS: `core/{cache,context,state,actions}`, `lib/{api,normalize,...}`, `features/solve/{client,ui}`, `views/{related,solver_report}`.

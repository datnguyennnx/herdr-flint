# Herdr integration

This document records what Flints relies on from the Herdr host, verified against the installed **Herdr app 0.1.21**, and what is not implemented or verified.

## Verified host evidence

- Installed app bundle: `Herdr.app` `CFBundleShortVersionString` / `CFBundleVersion` = `0.1.21` (`~/Applications/Herdr.app/Contents/Info.plist`).
- Host documentation in `~/.config/herdr-app/AGENTS.md` and generated API types in `~/.config/herdr-app/herdr.d.ts`, `gpui-kit.d.ts`.
- Host docs describe mods as `~/.config/herdr-app/mods/<name>/` with `main.js`, optional `link.js`, `mod.json`, and other JS/SVG assets; `mod.json` fields used by the host include `place` (`right|left|top|bottom|none`), `size`, `focusable`, `palette`, and overlay sizing (the host docs note a mod's `mod.json` overlay width/height override defaults).
- Host docs on `focusable: true`: it lets `pane.go` give a shown copy the keyboard; the copy receives `"focus"` from `nextCommand()`, focuses its own handle, and handles keys with `on_key_down`; it gets `"focus"` again after a popup closes; leaving uses `run("pane.go", {direction})`.
- Host docs on trust: "Mods are trusted code: commands and network access (including `fetch`) are unrestricted."
- `herdr-app check <mod folder>` loads a mod once (`checking()` true) and checks initial behavior; install and Makefile use it as a load check.
- `herdr-app` CLI and `hc` (herdr-core) are invoked by the mod/scripts through host `exec`; `herdr.d.ts` documents `exec`, `run`, `knownAgents`, `theme`, `nextCommand`, `settings`, `appHome`, `home`, `panes`, `spaces`, `focused`, `props`, `window`, `checking`, `closeOverlay`, and `cx.open_url`/`write_to_clipboard`.

## What the mod declares (`app/mods/herdr-flints/mod.json`)

```json
{
  "name": "herdr-flints",
  "place": "none",
  "focusable": true,
  "title": "Flints",
  "description": "Preview GitHub issues/PRs with related refs, spot solver reports, and launch CLI agents to solve them.",
  "overlay": { "kind": "dialog", "width": 560, "height": 0.75 },
  "palette": [
    { "title": "Open Flints", "command": "mod.open", "args": { "name": "herdr-flints" } }
  ]
}
```

- `place: "none"` keeps the mod out of automatic docking; it opens via the palette entry, the injected toolbar button (`openOverlay({mod:"herdr-flints", kind:"popup", ...})`), or a `pane.split` detail pane with props `{view:"detail", kind, number, cwd}`.
- `focusable: true` enables keyboard navigation into shown mod panes (`pane.go`), with `nextCommand()` handling `"focus"`/`"refresh"`.
- The overlay dialog dimensions are used when opened as the list popup (the bar button also passes overlay size overrides).
- `palette` adds "Open Flints" to the command palette.

## Host APIs used by the mod

### From `"herdr"`

- `theme()` — token map converted by `lib/theme.js` into contrast-checked tokens.
- `run(name, args)` — `pane.split`, `pane.close`, `pane.go` (used for focus walking / detail pane lifecycle).
- `closeOverlay(id)` — closes popup/overlay list views.
- `focused()`, `panes()`, `spaces()` — resolve workspace cwd and active-tab checks (`core/context.js`).
- `window()` — visibility/activity checks for polling and platform (`linux` vs macOS) for URL opening fallback.
- `exec(command, args, options)` — runs helper CLI, `herdr-app`, `hc`, `/bin/sh`/`printenv` PATH probe, `open`/`xdg-open` URL fallback.
- `checking()` — skips load/focus/polling side effects during `herdr-app check`.
- `settings()` — reads optional `flints_trusted_hosts` / `flints.trusted_hosts` for URL opening.
- `nextCommand()` — receives `"focus"` and `"refresh"` commands for the shown copy.
- `appHome()`, `home()` — locate the installed helper binary and home-relative candidates.
- `knownAgents()` — agent discovery for the solve picker.

### From `gpui-kit` / `gpui-base` / view context

- UI primitives: `View`, `div`, `v_flex`, `h_flex`, `TextView.markdown`, `Editor`/`EditorState` (read-only code/syntax view), `image`, `svg`, `Popup` (`anchoredMenu` creates solve dropdowns with `anchor: "top_right"`, opening below their trigger), focus/scroll/accessibility node builders.
- `View` context: `cx.focus_handle()`, `cx.spawn()`, `cx.notify()`, `cx.timer.every()`, `cx.sleep()`, `cx.stop_propagation()`, `cx.write_to_clipboard()`, `cx.open_url()` (preferred; fallback `exec("open"/"xdg-open")`).
- Icons are referenced from the app home: `svg("mods/herdr-flints/icons/<name>.svg")` and agent logos under `icons/agents/`; assets are validated to stay under `mods/herdr-flints/` and end in `.svg`.

### Herdr CLI commands invoked

| Command | Caller | Purpose |
| --- | --- | --- |
| `herdr-app check <mod-dir>` | `install.sh`, `Makefile check` | Load-check installed mod / cloned bar mod. |
| `herdr-app do terminal.open --folder <cwd> --place right --argv <JSON argv>` | `features/solve/client.js` | Open agent pane. |
| `herdr-app do terminal.kill --terminal <id>` | `features/solve/client.js` | Clean up orphan pane on failed launch. |
| `herdr-app do layout.switch '{"name":"flints"}'` | `setup-bar.sh` | Switch to cloned Flints layout when available. |
| `herdr-app do layout.switch '{"name":"main"}'` | `uninstall.sh` | Restore main layout when uninstalling while Flints is active. |
| `herdr-app status` | `uninstall.sh` | Detect active layout before restore. |
| `hc wait <terminal> --timeout <seconds>` | `features/solve/client.js` | Wait for agent terminal readiness. |
| `hc send <terminal> <text>` | `features/solve/client.js` | Send the solve task to the agent. |

## Theme tokens

`lib/theme.js` converts `theme()` values (with fallback colors) into a normalized token set via `tokens(theme)`:

- Surfaces: `canvas`/`background`, `popover`/`surface`, `surface`/`subtle`, `raised`, `hover`, `selected`, `border`, `borderMuted`.
- Foreground: `foreground`/`terminal_foreground`, `muted`, `dim`, with contrast enforcement against background (4.5/3.5/3.0 targets).
- Semantic colors: `accent` (plus `ansi4`/`solid` fallbacks), `success` (`ansi2`/`done`), `danger` (`ansi1`/`blocked`), `warning` (`ansi3`/`working`), `info`, `merged` (`ansi5`/`unknown`), `neutral` (`idle`/`muted`), with contrast checks.
- Diff/label tokens: `additionBg`, `deletionBg`, `additionNumBg`, `deletionNumBg`, `hunkBg`, `hunkText`, `wordAddBg`, `wordDelBg`, `accentBg`, `badgeBg`, `tabUnderline`.
- Light/dark detection uses relative luminance (`> 0.42` treated as light); missing theme keys use fallback colors.
- Views render through the token APIs (`tokens()`, `diffColors()`, `labelColors()`); the solve UI builds its local color palette from `tokens()`, and `lib/github-ui.js` icon colors default to `tokens(theme()).muted`.

## Scripts and host configuration

- `install.sh` writes the mod to `$HERDR_APP_HOME/mods/herdr-flints`, records `.flints-manifest`, copies the binary to `bin/herdr-flints`, updates `$HERDR_APP_HOME/keys.json` (`global["cmd-shift-f"] = "mod.open:herdr-flints"` only if absent), runs `herdr-app check`, then runs `setup-bar.sh` when `mods/sheet-tabs/main.js` and `layouts/main.json` exist. Reruns prune obsolete files listed in the previous manifest while keeping unrelated files; when no previous manifest exists, existing files are preserved and a fresh manifest is written. Only owned legacy Flints backups are cleaned up; no new backups are created.
- `setup-bar.sh` clones `sheet-tabs` into `mods/flints-tabs`, writes `.flints-manifest`, and injects the **Flints** button into the cloned `main.js` via `patch-bar.mjs` (accepts only the unique `.when(panelIcons && enabled.includes("changes"), ...)` anchor; idempotent `panel-flints` marker; relaxed anchors and unsupported shapes fail safely). It clones `layouts/main.json` to `layouts/flints.json` via `patch-layout.mjs` (changes the single `content.mod: "sheet-tabs"` entry to `"flints-tabs"`, sets title `Herdr (Flints)`; refuses ambiguous shapes). Clone files/layout are replaced atomically without backups and owned legacy clone/layout backups are removed; obsolete manifest-listed clone files are pruned while unrelated files are preserved (without a prior manifest, existing clone files are preserved and a fresh manifest is written); originals are untouched.
- `uninstall.sh` restores `main` layout when active (via `herdr-app status` + `layout.switch`), removes only files listed in each tree's `.flints-manifest` and always removes `layouts/flints.json`, the owned `flints` symlink, and the owned `cmd-shift-f` binding. A mod tree without a manifest preserves its existing files with a notice and removes only empty directories; unrelated files are kept. Owned legacy Flints backups are removed without following symlinked directories, and `cmd-shift-f` is updated via node or the jq fallback with an atomic write without backups; refuses `/` or paths escaping `app_home`.
- Herdr reloads mod copies when files under `mods/` change; the installed copy is separate from the repository checkout. `herdr-app check` runs `init()` with `checking() === true`; the panel returns early in that case after setting up its handle to avoid side effects.

## Unsupported / not implemented (honest gaps)

- **No verified `herdr-plugin.toml` or marketplace/plugin manifest integration.** Neither the repository nor the verified Herdr 0.1.21 host docs describe such a manifest; distribution is source + `make install` copying into the app home. There is no marketplace publishing, registry install, or update channel.
- **No in-app context preview UI yet.** TaskBrief/markdown/JSON preview is CLI/domain-only (`flints context`), and the mod does not display warnings/truncation receipts from CLI payloads.
- **No in-app write-action UI.** Comment/close/review/reply exist as CLI commands; the mod never calls them.
- **No GHES UI configuration.** Rust trusted hosts are env-driven (`HERDR_FLINTS_GITHUB_HOSTS`); UI link opening reads Herdr settings allowlists; there is no settings screen, and `brief.target.host` remains hardcoded to `github.com`.
- **No pagination/search/filter/multi-repo triage UI.** The list shows open issues or PRs for one resolved repository (Issues/PRs tabs only), with a max limit of 100; detail pagination is bounded by the CLI.
- **No sandboxing.** Herdr 0.1.21 mods are trusted code with unrestricted commands/network; Flints launches third-party agent CLIs in normal terminal panes with user privileges and no permission mediation.
- **Host API dependency risk.** The mod relies on undocumented-in-repo details of the host (`cx.open_url`, `cx.write_to_clipboard`, exact `herdr-app`/`hc` CLI argument formats, `pane.split`/`pane.go` props, overlay API). These are verified against 0.1.21 only; there is no minimum/maximum Herdr version check. The `setup-bar` patch anchors on `sheet-tabs` source shape and fails safely if upstream changes.
- **No palette-independent toolbar guarantee.** The toolbar button exists only after `setup-bar.sh` successfully clones and patches `sheet-tabs`; otherwise the palette entry and `cmd-shift-f` still open Flints.

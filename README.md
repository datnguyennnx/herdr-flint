# herdr-flints

Herdr app mod: a std-only Rust helper plus the JavaScript panel that lists open
GitHub issues and previews them in a split pane (Herdr.app 0.1.21).

## Quick start

1. `make install` — builds the helper, installs the mod, adds the `cmd-shift-f`
   binding, and sets up the Flints layout with its toolbar button
   (`bash scripts/install.sh` is equivalent).
2. Press `cmd-shift-f` to open Issues: `↑/↓` select, `Enter` previews in a
   split pane, `Esc` closes. The toolbar **Flints** button opens the issue
   dropdown instead.

`make uninstall` removes the installed mod, the cloned `mods/flints-tabs` bar,
the cloned `layouts/flints.json`, and the `cmd-shift-f` binding when it points
at `mod.open:herdr-flints`; shipped `sheet-tabs` and `main` are untouched.

`src/` holds the Rust helper, `app/mods/herdr-flints/` the mod,
`app/assets/flints.svg` the bar icon, and `scripts/` the setup/removal. Run `herdr-app check` after editing.

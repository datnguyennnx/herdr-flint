# herdr-flints

Starter for a Herdr app mod: a std-only Rust helper plus the JavaScript panel
that displays its output (Herdr.app 0.1.21).

## Quick start

1. `bash install.sh`
2. Merge the entry in `keys.json` into `~/.config/herdr-app/keys.json`.
3. Press `cmd-shift-f` to open the panel.
4. The panel's "Open side panel" splits it to the right.

## Files

- `src/` — Rust helper; `status --json` prints one JSON line.
- `mods/herdr-flints/` — the mod: `mod.json` manifest and `main.js` panel UI.
- `install.sh` — installs the mod into `~/.config/herdr-app`.

Run `herdr-app check` after editing.

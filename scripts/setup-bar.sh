#!/usr/bin/env bash
# Clones sheet-tabs and layouts/main.json into flints-tabs and layouts/flints.json with a Flints button; originals are never modified.
# Safe to rerun; backups kept (.bak).
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "$here/.." && pwd -P)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

sheet_bar="$app_home/mods/sheet-tabs/main.js"
main_layout="$app_home/layouts/main.json"

if [ ! -f "$sheet_bar" ]; then
  echo "setup-bar: missing $sheet_bar (set HERDR_APP_HOME to your Herdr app home)" >&2
  exit 1
fi
if [ ! -f "$main_layout" ]; then
  echo "setup-bar: missing $main_layout (set HERDR_APP_HOME to your Herdr app home)" >&2
  exit 1
fi

mod_dir="$app_home/mods/flints-tabs"
if [ ! -d "$mod_dir" ]; then
  echo "==> cloning sheet-tabs -> mods/flints-tabs"
  mkdir -p "$mod_dir"
  cp -R "$app_home/mods/sheet-tabs/." "$mod_dir/"
fi
cp -f "$root/app/assets/flints.svg" "$mod_dir/flints.svg"

bar_file="$mod_dir/main.js"
if [ ! -f "$bar_file.bak" ]; then
  cp "$bar_file" "$bar_file.bak"
fi
node "$here/patch-bar.mjs" "$bar_file"

layout_file="$app_home/layouts/flints.json"
if [ ! -f "$layout_file" ]; then
  echo "==> cloning main.json -> layouts/flints.json"
  cp "$main_layout" "$layout_file"
fi
node "$here/patch-layout.mjs" "$layout_file"

if command -v herdr-app >/dev/null 2>&1; then
  echo "==> validating flints-tabs with herdr-app check"
  herdr-app check "$mod_dir"
  if herdr-app do layout.switch '{"name":"flints"}' >/dev/null 2>&1; then
    echo "==> switched Herdr to the Flints layout"
  else
    echo "==> Herdr is not running: switch to the Flints layout once it is"
  fi
else
  echo "==> herdr-app not on PATH: skipped herdr-app check and layout switch"
fi

cat <<NEXT

Done. If the Flints layout is not showing yet, switch to it:
  herdr-app do layout.switch '{"name":"flints"}'

The Flints button beside Files/Changes opens the issues dropdown; cmd-shift-f opens the dialog.
If the button or layout is not visible yet, switch layouts or restart Herdr.
NEXT

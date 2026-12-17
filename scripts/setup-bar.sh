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

run_patch() {
  local script="$1" target="$2" out
  if ! out="$(node "$script" "$target" 2>&1)"; then
    printf '%s\n' "$out" >&2
    exit 1
  fi
}

mod_dir="$app_home/mods/flints-tabs"
if [ ! -d "$mod_dir" ]; then
  mkdir -p "$mod_dir"
  cp -R "$app_home/mods/sheet-tabs/." "$mod_dir/"
fi
cp -f "$root/app/assets/flints.svg" "$mod_dir/flints.svg"

bar_file="$mod_dir/main.js"
if [ ! -f "$bar_file.bak" ]; then
  cp "$bar_file" "$bar_file.bak"
fi
run_patch "$here/patch-bar.mjs" "$bar_file"

layout_file="$app_home/layouts/flints.json"
if [ ! -f "$layout_file" ]; then
  cp "$main_layout" "$layout_file"
fi
run_patch "$here/patch-layout.mjs" "$layout_file"

if command -v herdr-app >/dev/null 2>&1; then
  check_out="$(herdr-app check "$mod_dir" 2>&1)" || {
    printf '%s\n' "$check_out" >&2
    exit 1
  }
  if ! herdr-app do layout.switch '{"name":"flints"}' >/dev/null 2>&1; then
    echo "setup-bar: switch to the Flints layout when Herdr is running" >&2
  fi
else
  echo "setup-bar: herdr-app not on PATH; skipped check and layout switch" >&2
fi

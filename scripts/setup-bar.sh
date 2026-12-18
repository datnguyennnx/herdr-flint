#!/usr/bin/env bash
# Clones sheet-tabs and layouts/main.json into flints-tabs and layouts/flints.json with a Flints button; originals are never modified.
# Safe to rerun; clones/layout are replaced atomically without backups and owned legacy backups are removed.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "$here/.." && pwd -P)"

fail() {
  echo "setup-bar: $*" >&2
  exit 1
}

strip_trailing_slash() {
  local path="$1"
  while [ "${#path}" -gt 1 ] && [ "${path%/}" != "$path" ]; do
    path="${path%/}"
  done
  printf '%s\n' "$path"
}

app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
[ -n "$app_home" ] || fail "app home path is empty (HOME unset?)"
case "$app_home" in *$'\n'*) fail "HERDR_APP_HOME must not contain newlines" ;; esac
case "$app_home" in /*) ;; *) app_home="$PWD/$app_home" ;; esac
app_home="$(strip_trailing_slash "$app_home")"
[ "$app_home" != "/" ] || fail "refusing to use app home '/'"
for cmd in node mktemp; do
  command -v "$cmd" >/dev/null 2>&1 || fail "required command not found: $cmd"
done
[ -d "$app_home" ] || fail "missing $app_home (set HERDR_APP_HOME to your Herdr app home)"

sheet_dir="$app_home/mods/sheet-tabs"
sheet_bar="$sheet_dir/main.js"
main_layout="$app_home/layouts/main.json"
svg_src="$root/app/assets/flints.svg"

[ -f "$sheet_bar" ] || fail "missing $sheet_bar (set HERDR_APP_HOME to your Herdr app home)"
[ -f "$main_layout" ] || fail "missing $main_layout (set HERDR_APP_HOME to your Herdr app home)"
[ -f "$svg_src" ] || fail "missing $svg_src"
[ -f "$here/patch-bar.mjs" ] || fail "missing $here/patch-bar.mjs"
[ -f "$here/patch-layout.mjs" ] || fail "missing $here/patch-layout.mjs"

tmpdir="$(mktemp -d)"
trap 'rm -rf -- "$tmpdir"' EXIT

run_patch() {
  local script="$1" target="$2" out
  if ! out="$(node "$script" "$target" 2>&1)"; then
    printf '%s\n' "$out" >&2
    exit 1
  fi
}

desired_bar="$tmpdir/main.js"
cp -p -- "$sheet_bar" "$desired_bar"
run_patch "$here/patch-bar.mjs" "$desired_bar"

desired_layout="$tmpdir/flints.json"
cp -p -- "$main_layout" "$desired_layout"
run_patch "$here/patch-layout.mjs" "$desired_layout"

atomic_copy() {
  local src="$1" dest="$2" dir tmp
  if [ -d "$dest" ] && [ ! -L "$dest" ]; then fail "cannot replace directory $dest with file"; fi
  dir="$(dirname -- "$dest")"
  mkdir -p "$dir"
  tmp="$(mktemp "$dir/.flints-tmp.XXXXXX")"
  cp -p -- "$src" "$tmp" || { rm -f -- "$tmp"; return 1; }
  mv -f -- "$tmp" "$dest"
}

mod_dir="$app_home/mods/flints-tabs"
if [ -e "$mod_dir" ] && [ ! -d "$mod_dir" ]; then
  fail "$mod_dir exists and is not a directory"
fi
mkdir -p "$mod_dir"

manifest_file="$mod_dir/.flints-manifest"
new_manifest="$tmpdir/bar-manifest"
: > "$new_manifest"

while IFS= read -r rel; do
  rel="${rel#./}"
  [ -n "$rel" ] || continue
  [ "$rel" = "main.js" ] && continue
  [ "$rel" = ".flints-manifest" ] && continue
  src="$sheet_dir/$rel"
  dest="$mod_dir/$rel"
  if [ -f "$dest" ] && [ ! -L "$dest" ] && cmp -s -- "$src" "$dest"; then
    :
  else
    atomic_copy "$src" "$dest"
    echo "==> modified $dest"
  fi
  printf '%s\n' "$rel" >> "$new_manifest"
done < <(cd -- "$sheet_dir" && find . -type f | LC_ALL=C sort)

bar_file="$mod_dir/main.js"
if [ -f "$bar_file" ] && [ ! -L "$bar_file" ] && cmp -s -- "$desired_bar" "$bar_file"; then
  :
else
  atomic_copy "$desired_bar" "$bar_file"
  echo "==> modified $bar_file"
fi
printf '%s\n' "main.js" >> "$new_manifest"

svg_dest="$mod_dir/flints.svg"
if [ -f "$svg_dest" ] && [ ! -L "$svg_dest" ] && cmp -s -- "$svg_src" "$svg_dest"; then
  :
else
  atomic_copy "$svg_src" "$svg_dest"
  echo "==> modified $svg_dest"
fi
printf '%s\n' "flints.svg" >> "$new_manifest"
LC_ALL=C sort "$new_manifest" -o "$new_manifest"

if [ -f "$manifest_file" ]; then
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    case "$rel" in
      /*|*..*) echo "setup-bar: ignoring unsafe manifest entry: $rel" >&2; continue ;;
    esac
    if ! grep -Fqx -- "$rel" "$new_manifest"; then
      stale="$mod_dir/$rel"
      if [ -e "$stale" ] || [ -L "$stale" ]; then
        if [ -d "$stale" ] && [ ! -L "$stale" ]; then
          continue
        fi
        rm -f -- "$stale"
        echo "==> removed obsolete $stale"
      fi
    fi
  done < "$manifest_file"
fi
find "$mod_dir" -mindepth 1 -type d -empty -delete 2>/dev/null || true

if [ -f "$manifest_file" ] && cmp -s -- "$new_manifest" "$manifest_file"; then
  :
else
  atomic_copy "$new_manifest" "$manifest_file"
  echo "==> modified $manifest_file"
fi

layout_file="$app_home/layouts/flints.json"
if [ -f "$layout_file" ] && [ ! -L "$layout_file" ] && cmp -s -- "$desired_layout" "$layout_file"; then
  :
else
  atomic_copy "$desired_layout" "$layout_file"
  echo "==> modified $layout_file"
fi

remove_legacy_backup() {
  local path="$1"
  case "$path" in "$app_home"/*) ;; *) echo "setup-bar: refusing legacy backup outside app home: $path" >&2; return 0 ;; esac
  [ -L "$path" ] || [ -f "$path" ] || return 0
  rm -f -- "$path" && echo "==> removed legacy backup $path"
}

cleanup_legacy_backups() {
  local path
  if [ -d "$app_home/layouts" ] && [ ! -L "$app_home/layouts" ]; then
    for path in "$app_home"/layouts/flints.json.bak*; do remove_legacy_backup "$path"; done
  fi
  if [ -d "$mod_dir" ] && [ ! -L "$app_home/mods" ] && [ ! -L "$mod_dir" ]; then
    while IFS= read -r -d '' path; do remove_legacy_backup "$path"; done < <(find "$mod_dir" -mindepth 1 \( -type f -o -type l \) \( -name '*.bak' -o -name '*.bak-*' \) -print0)
  fi
}
cleanup_legacy_backups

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

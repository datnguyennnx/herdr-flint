#!/usr/bin/env bash
# Removes herdr-flints, the cloned flints-tabs bar, the cloned flints layout, our keybinding, and owned legacy Flints backups; unrelated files are kept.
set -euo pipefail

fail() {
  echo "uninstall: $*" >&2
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
bin_dir="${FLINTS_BIN_DIR:-$HOME/.local/bin}"

[ -n "$app_home" ] || fail "app home path is empty (HOME unset?)"
[ -n "$bin_dir" ] || fail "bin dir path is empty (HOME unset?)"
case "$app_home$bin_dir" in *$'\n'*) fail "paths must not contain newlines" ;; esac
case "$app_home" in /*) ;; *) app_home="$PWD/$app_home" ;; esac
case "$bin_dir" in /*) ;; *) bin_dir="$PWD/$bin_dir" ;; esac
app_home="$(strip_trailing_slash "$app_home")"
bin_dir="$(strip_trailing_slash "$bin_dir")"
[ "$app_home" != "/" ] || fail "refusing to use app home '/'"
[ "$bin_dir" != "/" ] || fail "refusing to use bin dir '/'"

if [ ! -d "$app_home" ]; then
  echo "nothing to remove ($app_home does not exist)"
  exit 0
fi

removed_items=""
record_removed() {
  if [ -z "$removed_items" ]; then
    removed_items="$1"
  else
    removed_items="$removed_items, $1"
  fi
}

remove_path() {
  local target="$1" label="$2"
  case "$target" in
    "$app_home"/*) ;;
    *)
      fail "refusing path outside $app_home: $target"
      ;;
  esac
  if [ -e "$target" ] || [ -L "$target" ]; then
    rm -rf -- "$target"
    record_removed "$label"
  fi
}

status_layout_is_flints() {
  local status_json="$1"
  [ -n "$status_json" ] || return 1
  if command -v node >/dev/null 2>&1; then
    if printf '%s' "$status_json" | node -e '
const fs = require("node:fs");
let doc;
try {
  doc = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(2);
}
const layout = doc && typeof doc === "object" && !Array.isArray(doc) ? doc.layout : undefined;
const name = typeof layout === "string" ? layout : layout && typeof layout === "object" ? layout.name : undefined;
process.exit(name === "flints" ? 0 : 1);
' >/dev/null 2>&1; then
      return 0
    fi
    return 1
  fi
  if command -v jq >/dev/null 2>&1; then
    if printf '%s' "$status_json" | jq -e '(if (.layout | type) == "string" then .layout elif (.layout | type) == "object" then (.layout.name // empty) else empty end) == "flints"' >/dev/null 2>&1; then
      return 0
    fi
    return 1
  fi
  if printf '%s\n' "$status_json" | grep -Eq '"layout"[[:space:]]*:[[:space:]]*"flints"'; then
    return 0
  fi
  if printf '%s\n' "$status_json" | grep -Eq '"layout"[[:space:]]*:[[:space:]]*\{[^}]*"name"[[:space:]]*:[[:space:]]*"flints"'; then
    return 0
  fi
  return 1
}

restored_layout=0
if command -v herdr-app >/dev/null 2>&1; then
  status_json="$(herdr-app status 2>/dev/null || true)"
  if status_layout_is_flints "$status_json"; then
    if herdr-app do layout.switch '{"name":"main"}' >/dev/null 2>&1; then
      echo "==> restored main layout"
      restored_layout=1
    else
      echo "uninstall: could not switch layout back to main; switch manually" >&2
    fi
  fi
fi

remove_legacy_backup() {
  local path="$1"
  case "$path" in "$app_home"/*|"$bin_dir"/*) ;; *) echo "uninstall: refusing legacy backup outside app home/bin dir: $path" >&2; return 0 ;; esac
  [ -L "$path" ] || [ -f "$path" ] || return 0
  rm -f -- "$path" && echo "==> removed legacy backup $path"
}

cleanup_legacy_backups() {
  local path rel mod_manifest
  for path in "$app_home/keys.json.bak" "$app_home"/keys.json.bak-install-* "$app_home"/keys.json.bak-uninstall-* "$bin_dir"/flints.bak*; do remove_legacy_backup "$path"; done
  if [ -d "$app_home/layouts" ] && [ ! -L "$app_home/layouts" ]; then
    for path in "$app_home"/layouts/flints.json.bak*; do remove_legacy_backup "$path"; done
  fi
  if [ -d "$app_home/mods/herdr-flints" ] && [ ! -L "$app_home/mods" ] && [ ! -L "$app_home/mods/herdr-flints" ]; then
    mod_manifest="$app_home/mods/herdr-flints/.flints-manifest"
    while IFS= read -r rel; do
      [ -n "$rel" ] || continue
      case "$rel" in /*|*..*|.*) continue ;; esac
      for path in "$app_home/mods/herdr-flints/$rel".bak*; do remove_legacy_backup "$path"; done
    done < <(
      if [ -f "$mod_manifest" ] && [ ! -L "$mod_manifest" ]; then cat -- "$mod_manifest"; else printf '%s\n' mod.json main.js bin/herdr-flints; fi
    )
  fi
  if [ -d "$app_home/mods/flints-tabs" ] && [ ! -L "$app_home/mods" ] && [ ! -L "$app_home/mods/flints-tabs" ]; then
    while IFS= read -r -d '' path; do remove_legacy_backup "$path"; done < <(find "$app_home/mods/flints-tabs" -mindepth 1 \( -type f -o -type l \) \( -name '*.bak' -o -name '*.bak-*' \) -print0)
  fi
}

remove_mod_tree() {
  local dir="$1" label="$2" mode="$3"
  case "$dir" in
    "$app_home"/*) ;;
    *) fail "refusing path outside $app_home: $dir" ;;
  esac
  if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then
    return 0
  fi
  if [ -L "$dir" ] || [ ! -d "$dir" ]; then
    rm -f -- "$dir"
    record_removed "$label"
    return 0
  fi
  local manifest="$dir/.flints-manifest"
  local removed_any=0
  local target rel sub
  if [ -f "$manifest" ]; then
    while IFS= read -r rel; do
      [ -n "$rel" ] || continue
      case "$rel" in
        /*|*..*|.*) echo "uninstall: ignoring unsafe manifest entry: $rel" >&2; continue ;;
      esac
      target="$dir/$rel"
      if [ -d "$target" ] && [ ! -L "$target" ]; then
        continue
      fi
      if [ -e "$target" ] || [ -L "$target" ]; then
        rm -f -- "$target"
        removed_any=1
      fi
    done < "$manifest"
    rm -f -- "$manifest"
    removed_any=1
  elif [ "$mode" = "flints-mod" ]; then
    for rel in mod.json main.js bin/herdr-flints; do
      target="$dir/$rel"
      if [ -e "$target" ] || [ -L "$target" ]; then
        rm -f -- "$target"
        removed_any=1
      fi
    done
    for sub in core features icons lib views; do
      target="$dir/$sub"
      if [ -e "$target" ] || [ -L "$target" ]; then
        rm -rf -- "$target"
        removed_any=1
      fi
    done
  elif [ "$mode" = "flints-tabs" ]; then
    for rel in mod.json main.js flints.svg; do
      target="$dir/$rel"
      if [ -e "$target" ] || [ -L "$target" ]; then
        rm -f -- "$target"
        removed_any=1
      fi
    done
  fi
  find "$dir" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  if [ "$removed_any" -eq 1 ]; then
    record_removed "$label"
  fi
  if [ -d "$dir" ]; then
    if [ -n "$(ls -A "$dir" 2>/dev/null || true)" ]; then
      echo "==> kept unrelated files in $dir"
    else
      rmdir -- "$dir" 2>/dev/null || true
    fi
  fi
}

cleanup_legacy_backups

remove_mod_tree "$app_home/mods/herdr-flints" "Flints mod" "flints-mod"
remove_mod_tree "$app_home/mods/flints-tabs" "bar" "flints-tabs"
remove_path "$app_home/layouts/flints.json" "layout"

flints_link="$bin_dir/flints"
flints_expected="$app_home/mods/herdr-flints/bin/herdr-flints"
if [ -L "$flints_link" ]; then
  if [ "$(readlink "$flints_link" 2>/dev/null || true)" = "$flints_expected" ]; then
    rm -f -- "$flints_link"
    record_removed "flints CLI link"
  else
    echo "kept $flints_link (points elsewhere)"
  fi
elif [ -e "$flints_link" ]; then
  echo "kept $flints_link (not a symlink)"
fi

keys_file="$app_home/keys.json"
if [ -f "$keys_file" ]; then
  if command -v node >/dev/null 2>&1; then
    if ! key_result="$(node -e '
const fs = require("node:fs");
const file = process.argv[1];
let doc;
try {
  doc = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (err) {
  console.error(`uninstall: leaving ${file} untouched: ${err.message}`);
  process.exit(0);
}
const global = doc && typeof doc === "object" && !Array.isArray(doc) ? doc.global : null;
if (!global || typeof global !== "object" || Array.isArray(global)) process.exit(0);
if (!Object.prototype.hasOwnProperty.call(global, "cmd-shift-f")) process.exit(0);
if (global["cmd-shift-f"] !== "mod.open:herdr-flints") {
  console.log("kept cmd-shift-f binding (points elsewhere)");
  process.exit(0);
}
delete global["cmd-shift-f"];
const tmp = `${file}.flints-tmp-${process.pid}`;
const mode = fs.statSync(file).mode & 0o777;
try {
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n", { encoding: "utf8", mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
} catch (err) {
  try {
    fs.rmSync(tmp, { force: true });
  } catch {}
  console.error(`uninstall: cannot write ${file}: ${err.message}`);
  process.exit(1);
}
console.log("removed");
' "$keys_file")"; then
      fail "could not update $keys_file"
    fi
    key_changed=0
    while IFS= read -r line; do
      case "$line" in
        removed)
          key_changed=1
          ;;
        "")
          ;;
        *)
          printf '%s\n' "$line"
          ;;
      esac
    done <<< "$key_result"
    if [ "$key_changed" -eq 1 ]; then
      record_removed "cmd-shift-f binding"
    fi
  elif command -v jq >/dev/null 2>&1; then
    current_key="$(jq -r 'if (.global | type) == "object" then (.global["cmd-shift-f"] // empty) else empty end' "$keys_file" 2>/dev/null || true)"
    if [ "$current_key" = "mod.open:herdr-flints" ]; then
      tmp_file="${keys_file}.flints-tmp-$$"
      cp -p -- "$keys_file" "$tmp_file"
      if jq '.global |= (if (type == "object") then del(.["cmd-shift-f"]) else . end)' "$keys_file" >"$tmp_file" 2>/dev/null; then
        mv -f -- "$tmp_file" "$keys_file"
        record_removed "cmd-shift-f binding"
      else
        rm -f -- "$tmp_file"
        echo "uninstall: could not update $keys_file; left untouched" >&2
      fi
    elif [ -n "$current_key" ]; then
      echo "kept cmd-shift-f binding (points elsewhere)"
    fi
  else
    echo "uninstall: node/jq not available; leaving $keys_file untouched" >&2
  fi
fi

if [ -n "$removed_items" ]; then
  echo "==> removed $removed_items"
elif [ "$restored_layout" -eq 0 ]; then
  echo "nothing to remove"
fi
if [ -n "$removed_items" ] || [ "$restored_layout" -eq 1 ]; then
  echo "Done."
fi

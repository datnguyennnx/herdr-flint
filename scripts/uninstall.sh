#!/usr/bin/env bash
# Removes herdr-flints, the cloned flints-tabs bar, the cloned flints layout, and our keybinding; shipped files are left alone.
set -euo pipefail

app_home="${HERDR_APP_HOME-$HOME/.config/herdr-app}"

if [ -z "$app_home" ] || [ "$app_home" = "/" ]; then
  echo "uninstall: refusing to use app home '$app_home'" >&2
  exit 1
fi
if [ ! -d "$app_home" ]; then
  echo "nothing to remove ($app_home does not exist)"
  exit 0
fi
app_home="$(cd -- "$app_home" && pwd -P)"
if [ "$app_home" = "/" ]; then
  echo "uninstall: refusing to use app home '/'" >&2
  exit 1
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
      echo "uninstall: refusing path outside $app_home: $target" >&2
      exit 1
      ;;
  esac
  if [ -e "$target" ] || [ -L "$target" ]; then
    rm -rf -- "$target"
    record_removed "$label"
  fi
}

restored_layout=0
if command -v herdr-app >/dev/null 2>&1; then
  if herdr-app status 2>/dev/null | grep -q '"layout"[[:space:]]*:[[:space:]]*"flints"'; then
    if herdr-app do layout.switch '{"name":"main"}' >/dev/null 2>&1; then
      echo "==> restored main layout"
      restored_layout=1
    fi
  fi
fi

bin_dir="${FLINTS_BIN_DIR:-$HOME/.local/bin}"
flints_link="$bin_dir/flints"
flints_expected="$app_home/mods/herdr-flints/bin/herdr-flints"

remove_path "$app_home/mods/herdr-flints" "Flints mod"
remove_path "$app_home/mods/flints-tabs" "bar"
remove_path "$app_home/layouts/flints.json" "layout"

if [ -L "$flints_link" ]; then
  if [ "$(readlink "$flints_link" 2>/dev/null)" = "$flints_expected" ]; then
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
  key_result="$(node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      console.error(`uninstall: leaving ${file} untouched: ${err.message}`);
      process.exit(0);
    }
    const global = doc && typeof doc === "object" ? doc.global : null;
    if (!global || typeof global !== "object" || !Object.hasOwn(global, "cmd-shift-f")) {
      process.exit(0);
    }
    if (global["cmd-shift-f"] !== "mod.open:herdr-flints") {
      console.log("kept cmd-shift-f binding (points elsewhere)");
      process.exit(0);
    }
    delete global["cmd-shift-f"];
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n", "utf8");
    console.log("removed");
  ' "$keys_file")"
  case "$key_result" in
    removed) record_removed "cmd-shift-f binding" ;;
    "") ;;
    *) printf '%s\n' "$key_result" ;;
  esac
fi

if [ -n "$removed_items" ]; then
  echo "==> removed $removed_items"
elif [ "$restored_layout" -eq 0 ]; then
  echo "nothing to remove"
fi
if [ -n "$removed_items" ] || [ "$restored_layout" -eq 1 ]; then
  echo "Done."
fi

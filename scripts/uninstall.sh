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

remove_path() {
  local target="$1"
  case "$target" in
    "$app_home"/*) ;;
    *)
      echo "uninstall: refusing path outside $app_home: $target" >&2
      exit 1
      ;;
  esac
  if [ -e "$target" ] || [ -L "$target" ]; then
    rm -rf -- "$target"
    echo "removed $target"
  else
    echo "nothing to remove: $target"
  fi
}

if command -v herdr-app >/dev/null 2>&1; then
  if herdr-app status 2>/dev/null | grep -q '"layout"[[:space:]]*:[[:space:]]*"flints"'; then
    if herdr-app do layout.switch '{"name":"main"}' >/dev/null 2>&1; then
      echo "==> switched Herdr back to the main layout"
    fi
  fi
fi

remove_path "$app_home/mods/herdr-flints"
remove_path "$app_home/mods/flints-tabs"
remove_path "$app_home/layouts/flints.json"

keys_file="$app_home/keys.json"
if [ -f "$keys_file" ]; then
  node -e '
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
      console.log("nothing to remove: cmd-shift-f binding");
      process.exit(0);
    }
    if (global["cmd-shift-f"] !== "mod.open:herdr-flints") {
      console.log("kept cmd-shift-f binding (points elsewhere)");
      process.exit(0);
    }
    delete global["cmd-shift-f"];
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n", "utf8");
    console.log(`removed cmd-shift-f binding from ${file}`);
  ' "$keys_file"
else
  echo "nothing to remove: $keys_file"
fi

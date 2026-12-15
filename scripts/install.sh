#!/usr/bin/env bash
# Installs the herdr-flints app mod into the Herdr app home and sets up the Flints button/layout.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "$here/.." && pwd -P)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_dir="$app_home/mods/herdr-flints"

echo "==> building the helper (release)"
cargo build --release --manifest-path "$root/Cargo.toml"

echo "==> installing the mod into $mod_dir"
mkdir -p "$mod_dir/bin"
cp "$root/target/release/herdr-flints" "$mod_dir/bin/herdr-flints"
chmod +x "$mod_dir/bin/herdr-flints"
cp -R "$root/app/mods/herdr-flints/." "$mod_dir/"

echo "==> binding keys from app/keys.json in $app_home/keys.json"
keys_path="$app_home/keys.json"
if [ -f "$keys_path" ]; then
  cp "$keys_path" "$keys_path.bak-install-$(date +%s)"
fi
node -e '
  const fs = require("node:fs");
  const [target, fragmentPath] = process.argv.slice(1);
  const fragment = JSON.parse(fs.readFileSync(fragmentPath, "utf8"));
  const wanted = (fragment && typeof fragment === "object" && fragment.global) || {};
  const existed = fs.existsSync(target);
  let j = {};
  if (existed) {
    try {
      j = JSON.parse(fs.readFileSync(target, "utf8"));
    } catch (err) {
      console.error(`install: cannot parse ${target}: ${err.message}`);
      process.exit(1);
    }
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) j = {};
  if (j.global === undefined) j.global = {};
  if (!j.global || typeof j.global !== "object" || Array.isArray(j.global)) {
    console.error(`install: ${target} has a non-object "global"; leaving it untouched`);
    process.exit(1);
  }
  let changed = false;
  for (const [key, value] of Object.entries(wanted)) {
    const current = j.global[key];
    if (current === undefined) {
      j.global[key] = value;
      changed = true;
      console.log(`${key} -> ${value}`);
    } else if (current === value) {
      console.log(`${key} -> ${value} (already set)`);
    } else {
      console.error(`install: kept ${key} -> ${current}; not overwriting (wanted ${value})`);
    }
  }
  if (changed || !existed) fs.writeFileSync(target, JSON.stringify(j, null, 2) + "\n", "utf8");
' "$keys_path" "$root/app/keys.json"

if command -v herdr-app >/dev/null 2>&1; then
  echo "==> validating with herdr-app check"
  herdr-app check "$mod_dir"
else
  echo "==> herdr-app not on PATH: skipped herdr-app check"
fi

if [ -f "$app_home/mods/sheet-tabs/main.js" ] && [ -f "$app_home/layouts/main.json" ]; then
  echo "==> setting up the Flints bar and layout"
  HERDR_APP_HOME="$app_home" bash "$here/setup-bar.sh"
else
  echo "==> skipped Flints bar/layout setup: $app_home has no mods/sheet-tabs/main.js or layouts/main.json"
fi

cat <<NEXT

Next steps:
  1. Reload mods in Herdr, then press cmd-shift-f to open the panel, or use
     the Flints button in the toolbar.
  2. For a layout slot or a floating drawer, see README.md "Opening the panel".
NEXT

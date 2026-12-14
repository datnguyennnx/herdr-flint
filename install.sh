#!/usr/bin/env bash
# Installs the herdr-flints app mod into the Herdr app home.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_dir="$app_home/mods/herdr-flints"

echo "==> building the helper (release)"
cargo build --release --manifest-path "$here/Cargo.toml"

echo "==> installing the mod into $mod_dir"
mkdir -p "$mod_dir/bin"
cp "$here/target/release/herdr-flints" "$mod_dir/bin/herdr-flints"
chmod +x "$mod_dir/bin/herdr-flints"
cp "$here/mods/herdr-flints/mod.json" "$mod_dir/mod.json"
cp "$here/mods/herdr-flints/main.js" "$mod_dir/main.js"

if command -v herdr-app >/dev/null 2>&1; then
  echo "==> validating with herdr-app check"
  herdr-app check "$mod_dir"
else
  echo "==> herdr-app not on PATH: skipped herdr-app check"
fi

cat <<NEXT

Next steps:
  1. Merge the global entry from keys.json into $app_home/keys.json:
       "cmd-shift-f": "mod.open:herdr-flints"
  2. Reload mods in Herdr, then press cmd-shift-f to open the panel.
  3. For a layout slot or a floating drawer, see README.md "Opening the panel".
NEXT

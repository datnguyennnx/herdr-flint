#!/usr/bin/env bash
# Installs the herdr-flints app mod into the Herdr app home and sets up the Flints button/layout.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "$here/.." && pwd -P)"

fail() {
  echo "install: $*" >&2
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

for cmd in cargo node; do
  command -v "$cmd" >/dev/null 2>&1 || fail "required command not found: $cmd"
done

src_mod="$root/app/mods/herdr-flints"
keys_fragment="$root/app/keys.json"
[ -f "$root/Cargo.toml" ] || fail "missing $root/Cargo.toml"
[ -d "$src_mod" ] || fail "missing $src_mod"
[ -f "$keys_fragment" ] || fail "missing $keys_fragment"
[ -f "$here/setup-bar.sh" ] || fail "missing $here/setup-bar.sh"

keys_path="$app_home/keys.json"
if ! node -e '
const fs = require("node:fs");
const [target, fragmentPath] = process.argv.slice(1);
const readJson = (file, label) => {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    console.error(`install: cannot read ${label}: ${err.message}`);
    process.exit(1);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`install: cannot parse ${label}: ${err.message}`);
    process.exit(1);
  }
};
const fragment = readJson(fragmentPath, fragmentPath);
const wanted = fragment && typeof fragment === "object" && !Array.isArray(fragment) ? fragment.global : null;
if (!wanted || typeof wanted !== "object" || Array.isArray(wanted)) {
  console.error(`install: invalid key fragment in ${fragmentPath}`);
  process.exit(1);
}
if (fs.existsSync(target)) {
  const current = readJson(target, target);
  if (!current || typeof current !== "object" || Array.isArray(current)) {
    console.error(`install: ${target} must contain a JSON object`);
    process.exit(1);
  }
  if (current.global !== undefined && (!current.global || typeof current.global !== "object" || Array.isArray(current.global))) {
    console.error(`install: ${target} has a non-object "global"; leaving it untouched`);
    process.exit(1);
  }
}
' "$keys_path" "$keys_fragment"; then
  fail "preflight failed for $keys_path"
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf -- "$tmpdir"' EXIT
cargo_log="$tmpdir/cargo.log"

echo "==> installing Flints"
if ! cargo build --release --manifest-path "$root/Cargo.toml" >"$cargo_log" 2>&1; then
  cat "$cargo_log" >&2
  exit 1
fi
built_bin="$root/target/release/herdr-flints"
[ -x "$built_bin" ] || fail "cargo build did not produce $built_bin"

mkdir -p "$app_home" "$bin_dir"
mod_dir="$app_home/mods/herdr-flints"

if [ -e "$mod_dir" ] && [ ! -d "$mod_dir" ]; then
  fail "$mod_dir exists and is not a directory"
fi
mkdir -p "$mod_dir/bin"

atomic_copy() {
  local src="$1" dest="$2" dir tmp
  if [ -d "$dest" ] && [ ! -L "$dest" ]; then fail "cannot replace directory $dest with file"; fi
  dir="$(dirname -- "$dest")"
  mkdir -p "$dir"
  tmp="$(mktemp "$dir/.flints-tmp.XXXXXX")"
  cp -p -- "$src" "$tmp" || { rm -f -- "$tmp"; return 1; }
  mv -f -- "$tmp" "$dest"
}

sync_file() {
  local src="$1" dest="$2"
  if [ -f "$dest" ] && [ ! -L "$dest" ] && cmp -s -- "$src" "$dest"; then
    return 0
  fi
  atomic_copy "$src" "$dest"
  echo "==> modified $dest"
}

old_manifest="$mod_dir/.flints-manifest"
new_manifest="$tmpdir/mod-manifest"
: > "$new_manifest"

while IFS= read -r rel; do
  rel="${rel#./}"
  [ -n "$rel" ] || continue
  sync_file "$src_mod/$rel" "$mod_dir/$rel"
  printf '%s\n' "$rel" >> "$new_manifest"
done < <(cd -- "$src_mod" && find . -type f | LC_ALL=C sort)

bin_dest="$mod_dir/bin/herdr-flints"
if [ -f "$bin_dest" ] && [ ! -L "$bin_dest" ] && [ -x "$bin_dest" ] && cmp -s -- "$built_bin" "$bin_dest"; then
  :
else
  atomic_copy "$built_bin" "$bin_dest"
  echo "==> modified $bin_dest"
fi
printf '%s\n' "bin/herdr-flints" >> "$new_manifest"
LC_ALL=C sort "$new_manifest" -o "$new_manifest"

if [ -f "$old_manifest" ]; then
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    case "$rel" in
      /*|*..*) echo "install: ignoring unsafe manifest entry: $rel" >&2; continue ;;
    esac
    if ! grep -Fqx -- "$rel" "$new_manifest"; then
      stale="$mod_dir/$rel"
      if [ -e "$stale" ] || [ -L "$stale" ]; then
        if [ -d "$stale" ] && [ ! -L "$stale" ]; then
          fail "refusing to remove unexpected directory $stale"
        fi
        rm -f -- "$stale"
        echo "==> removed obsolete $stale"
      fi
    fi
  done < "$old_manifest"
else
  for owned in core features icons lib views; do
    owned_dir="$mod_dir/$owned"
    [ -d "$owned_dir" ] || continue
    while IFS= read -r stale; do
      rel="${stale#"$mod_dir"/}"
      if ! grep -Fqx -- "$rel" "$new_manifest"; then
        rm -f -- "$stale"
        echo "==> removed obsolete $stale"
      fi
    done < <(find "$owned_dir" -type f | LC_ALL=C sort)
  done
fi
find "$mod_dir" -mindepth 1 -type d -empty -delete 2>/dev/null || true

if [ -f "$old_manifest" ] && cmp -s -- "$new_manifest" "$old_manifest"; then
  :
else
  atomic_copy "$new_manifest" "$old_manifest"
  echo "==> modified $old_manifest"
fi
echo "==> built + copied mod"

flints_link="$bin_dir/flints"
flints_target="$mod_dir/bin/herdr-flints"
link_current=""
if [ -L "$flints_link" ]; then
  link_current="$(readlink "$flints_link" 2>/dev/null || true)"
fi
if [ -L "$flints_link" ] && [ "$link_current" = "$flints_target" ]; then
  :
else
  if [ -d "$flints_link" ] && [ ! -L "$flints_link" ]; then
    fail "cannot replace directory $flints_link with symlink"
  fi
  link_tmp="$bin_dir/.flints-link-$$"
  rm -f -- "$link_tmp"
  ln -s "$flints_target" "$link_tmp"
  mv -f -- "$link_tmp" "$flints_link"
  echo "==> modified $flints_link"
fi
echo "==> linked flints -> $flints_link"

if ! node -e '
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
    console.log(`==> keys: ${key} -> ${value}`);
  } else if (current !== value) {
    console.error(`install: kept ${key} -> ${current}; not overwriting (wanted ${value})`);
  }
}
if (!changed && existed) process.exit(0);
const tmp = `${target}.flints-tmp-${process.pid}`;
const mode = existed ? fs.statSync(target).mode & 0o777 : 0o644;
try {
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + "\n", { encoding: "utf8", mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, target);
} catch (err) {
  try {
    fs.rmSync(tmp, { force: true });
  } catch {}
  console.error(`install: cannot write ${target}: ${err.message}`);
  process.exit(1);
}
console.log(`==> modified ${target}`);
' "$keys_path" "$keys_fragment"; then
  fail "could not update $keys_path"
fi

if command -v herdr-app >/dev/null 2>&1; then
  check_out="$(herdr-app check "$mod_dir" 2>&1)" || {
    printf '%s\n' "$check_out" >&2
    exit 1
  }
  echo "==> check passed"
else
  echo "==> herdr-app not on PATH: skipped herdr-app check"
fi

if [ -f "$app_home/mods/sheet-tabs/main.js" ] && [ -f "$app_home/layouts/main.json" ]; then
  HERDR_APP_HOME="$app_home" bash "$here/setup-bar.sh"
  echo "==> bar + layout ready"
else
  echo "==> skipped Flints bar/layout setup: $app_home has no mods/sheet-tabs/main.js or layouts/main.json"
fi

remove_legacy_backup() {
  local path="$1"
  case "$path" in "$app_home"/*|"$bin_dir"/*) ;; *) echo "install: refusing legacy backup outside app home/bin dir: $path" >&2; return 0 ;; esac
  [ -L "$path" ] || [ -f "$path" ] || return 0
  rm -f -- "$path" && echo "==> removed legacy backup $path"
}

cleanup_legacy_backups() {
  local path rel
  for path in "$app_home/keys.json.bak" "$app_home"/keys.json.bak-install-* "$app_home"/keys.json.bak-uninstall-* "$bin_dir"/flints.bak*; do remove_legacy_backup "$path"; done
  if [ -d "$app_home/layouts" ] && [ ! -L "$app_home/layouts" ]; then
    for path in "$app_home"/layouts/flints.json.bak*; do remove_legacy_backup "$path"; done
  fi
  if [ -d "$app_home/mods/flints-tabs" ] && [ ! -L "$app_home/mods" ] && [ ! -L "$app_home/mods/flints-tabs" ]; then
    while IFS= read -r -d '' path; do remove_legacy_backup "$path"; done < <(find "$app_home/mods/flints-tabs" -mindepth 1 \( -type f -o -type l \) \( -name '*.bak' -o -name '*.bak-*' \) -print0)
  fi
  if [ -d "$mod_dir" ] && [ ! -L "$app_home/mods" ] && [ ! -L "$mod_dir" ] && [ -f "$new_manifest" ]; then
    while IFS= read -r rel; do
      [ -n "$rel" ] || continue
      for path in "$mod_dir/$rel".bak*; do remove_legacy_backup "$path"; done
    done < "$new_manifest"
  fi
}
cleanup_legacy_backups

echo "Done. Reload mods in Herdr; cmd-shift-f or the Flints button opens it."

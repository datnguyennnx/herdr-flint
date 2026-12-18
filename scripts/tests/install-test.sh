#!/usr/bin/env bash
# Exercises install.sh/setup-bar.sh/uninstall.sh in isolated fixtures with mocked cargo and herdr-app.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flints-install-test.XXXXXX")"
cleanup() {
  chmod -R u+w -- "$tmp" 2>/dev/null || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT

fail_test() {
  echo "FAIL: $*" >&2
  exit 1
}
ok() {
  echo "ok - $*"
}
assert_file() {
  [ -f "$1" ] || fail_test "${2:-missing file $1}"
}
assert_no_path() {
  if [ -e "$1" ] || [ -L "$1" ]; then
    fail_test "${2:-unexpected path $1}"
  fi
}
assert_contains() {
  grep -Fq -- "$2" "$1" || fail_test "${3:-$1 does not contain $2}"
}
assert_not_contains() {
  if grep -Fq -- "$2" "$1"; then
    fail_test "${3:-$1 unexpectedly contains $2}"
  fi
}
assert_eq() {
  [ "$1" = "$2" ] || fail_test "${3:-expected [$2], got [$1]}"
}
assert_link() {
  [ -L "$1" ] || fail_test "$1 is not a symlink"
  assert_eq "$(readlink "$1")" "$2" "$1 points to wrong target"
}
count_matches() {
  find "$1" -type f -name "$2" 2>/dev/null | wc -l | tr -d ' '
}
count_lines() {
  grep -Fc -- "$1" "$2" 2>/dev/null || true
}

src="$tmp/src"
mkdir -p "$src"
cp -R -- "$root/scripts" "$src/scripts"
cp -R -- "$root/app" "$src/app"
cp -- "$root/Cargo.toml" "$src/Cargo.toml"
if [ -f "$root/Cargo.lock" ]; then
  cp -- "$root/Cargo.lock" "$src/Cargo.lock"
fi

mock_bin="$tmp/mock-bin"
mkdir -p "$mock_bin"
cat > "$mock_bin/cargo" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
manifest=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --manifest-path)
      manifest="$2"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done
[ -n "$manifest" ] || { echo "mock cargo: missing --manifest-path" >&2; exit 1; }
root_dir="$(cd -- "$(dirname -- "$manifest")" && pwd)"
mkdir -p "$root_dir/target/release"
printf '%s\n' '#!/usr/bin/env bash' 'echo mock herdr-flints' > "$root_dir/target/release/herdr-flints"
chmod +x "$root_dir/target/release/herdr-flints"
EOF
cat > "$mock_bin/herdr-app" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  status)
    status="${FAKE_HERDR_STATUS:-}"
    if [ -z "$status" ]; then
      status='{"layout":"flints"}'
    fi
    printf '%s\n' "$status"
    ;;
  do)
    if [ -n "${FAKE_HERDR_LOG:-}" ]; then
      printf '%s\n' "$*" >> "$FAKE_HERDR_LOG"
    fi
    ;;
  check)
    ;;
esac
EOF
chmod +x "$mock_bin/cargo" "$mock_bin/herdr-app"

home_dir="$tmp/home"
mkdir -p "$home_dir"
app_home="$tmp/app-home"
bin_dir="$tmp/bin-dir"
mkdir -p "$app_home/mods/sheet-tabs" "$app_home/layouts" "$app_home/mods/other-mod" "$bin_dir"

cat > "$app_home/mods/sheet-tabs/main.js" <<'EOF'
export function toolbar(panelIcons, enabled, h_flex) {
  return h_flex()
    .when(panelIcons && enabled.includes("changes"), (b) => b)
    .when(panelIcons && enabled.includes("prs"), (b) => b);
}
EOF
cp -- "$app_home/mods/sheet-tabs/main.js" "$tmp/original-sheet-main.js"
cat > "$app_home/mods/sheet-tabs/mod.json" <<'EOF'
{"name":"sheet-tabs","title":"Sheet tabs"}
EOF
cat > "$app_home/layouts/main.json" <<'EOF'
{
  "version": 1,
  "title": "Herdr",
  "root": {
    "type": "split",
    "children": [
      { "content": { "mod": "sheet-tabs" } }
    ]
  }
}
EOF
cp -- "$app_home/layouts/main.json" "$tmp/original-main-layout.json"
printf 'keep me\n' > "$app_home/mods/other-mod/main.js"
cat > "$app_home/keys.json" <<'EOF'
{
  "global": {
    "cmd-shift-x": "mod.open:other"
  }
}
EOF
cp -- "$app_home/keys.json" "$tmp/original-keys.json"
printf '#!/usr/bin/env bash\necho user flints wrapper\n' > "$bin_dir/flints"

# Put an obsolete-owned fixture file into the first install so upgrade pruning is exercised.
printf 'export const obsolete = true;\n' > "$src/app/mods/herdr-flints/core/obsolete.js"

run_install() {
  local log="$1"
  shift
  PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="${HERDR_APP_HOME_OVERRIDE:-$app_home}" \
    FLINTS_BIN_DIR="${FLINTS_BIN_DIR_OVERRIDE:-$bin_dir}" FAKE_HERDR_LOG="$tmp/herdr.log" \
    /bin/bash "$src/scripts/install.sh" "$@" >"$log" 2>&1
}

# 1. First install
log1="$tmp/install1.log"
if ! run_install "$log1"; then
  cat "$log1" >&2
  fail_test "first install failed"
fi
mod_dir="$app_home/mods/herdr-flints"
bar_dir="$app_home/mods/flints-tabs"
assert_file "$mod_dir/bin/herdr-flints" "installed binary missing"
[ -x "$mod_dir/bin/herdr-flints" ] || fail_test "installed binary is not executable"
assert_file "$mod_dir/main.js"
assert_file "$mod_dir/.flints-manifest"
assert_contains "$mod_dir/.flints-manifest" "core/obsolete.js"
assert_contains "$mod_dir/.flints-manifest" "bin/herdr-flints"
assert_link "$bin_dir/flints" "$mod_dir/bin/herdr-flints"
assert_eq "$(count_matches "$bin_dir" 'flints.bak-install-*')" "1" "expected one flints link backup"
assert_contains "$(find "$bin_dir" -type f -name 'flints.bak-install-*' | head -n 1)" "user flints wrapper"
assert_contains "$app_home/keys.json" "cmd-shift-x"
assert_contains "$app_home/keys.json" "cmd-shift-f"
assert_eq "$(count_matches "$app_home" 'keys.json.bak-install-*')" "1" "expected one keys backup"
assert_file "$(find "$app_home" -maxdepth 1 -type f -name 'keys.json.bak-install-*' | head -n 1)"
assert_contains "$app_home/mods/flints-tabs/main.js" "panel-flints"
assert_contains "$app_home/mods/flints-tabs/main.js" 'enabled.includes("changes")'
assert_file "$bar_dir/main.js.bak"
cmp -s -- "$tmp/original-sheet-main.js" "$bar_dir/main.js.bak" || fail_test "bar baseline backup differs from sheet-tabs source"
assert_file "$bar_dir/flints.svg"
assert_file "$bar_dir/mod.json"
assert_contains "$app_home/layouts/flints.json" '"mod": "flints-tabs"'
assert_contains "$app_home/layouts/flints.json" '"title": "Herdr (Flints)"'
cmp -s -- "$tmp/original-main-layout.json" "$app_home/layouts/main.json" || fail_test "main layout was modified"
assert_file "$app_home/mods/other-mod/main.js"
assert_contains "$log1" "==> modified $mod_dir/main.js"
assert_contains "$log1" "==> modified $app_home/keys.json"
assert_contains "$log1" "==> backup $app_home/keys.json.bak-install-"
ok "first install creates mod, binary link, keys binding, bar clone, layout, and backups"

# 2. Idempotent rerun
keys_before="$(cat "$app_home/keys.json")"
bar_before="$(cat "$bar_dir/main.js")"
layout_before="$(cat "$app_home/layouts/flints.json")"
keys_backups_before="$(count_matches "$app_home" 'keys.json.bak-*')"
bar_backups_before="$(count_matches "$bar_dir" '*.bak*')"
log2="$tmp/install2.log"
if ! run_install "$log2"; then
  cat "$log2" >&2
  fail_test "reinstall failed"
fi
assert_eq "$(cat "$app_home/keys.json")" "$keys_before" "keys.json changed on rerun"
assert_eq "$(cat "$bar_dir/main.js")" "$bar_before" "bar main.js changed on rerun"
assert_eq "$(cat "$app_home/layouts/flints.json")" "$layout_before" "flints layout changed on rerun"
assert_eq "$(count_lines 'panel-flints' "$bar_dir/main.js")" "1" "panel-flints duplicated on rerun"
assert_eq "$(count_matches "$app_home" 'keys.json.bak-*')" "$keys_backups_before" "new keys backup on rerun"
assert_eq "$(count_matches "$bar_dir" '*.bak*')" "$bar_backups_before" "new bar backup on rerun"
assert_not_contains "$log2" "==> modified " "rerun modified files unexpectedly"
assert_not_contains "$log2" "==> backup " "rerun created backups unexpectedly"
ok "rerun is idempotent"

# 3. Upgrade prunes obsolete project files without deleting unrelated files
rm -f -- "$src/app/mods/herdr-flints/core/obsolete.js"
printf 'user note\n' > "$mod_dir/notes.txt"
printf '#!/usr/bin/env bash\necho user tool\n' > "$mod_dir/bin/user-tool"
log3="$tmp/install3.log"
if ! run_install "$log3"; then
  cat "$log3" >&2
  fail_test "upgrade install failed"
fi
assert_no_path "$mod_dir/core/obsolete.js" "obsolete file was not pruned"
assert_file "$mod_dir/notes.txt"
assert_file "$mod_dir/bin/user-tool"
assert_link "$bin_dir/flints" "$mod_dir/bin/herdr-flints"
assert_contains "$log3" "==> removed obsolete $mod_dir/core/obsolete.js"
ok "upgrade prunes obsolete managed files and keeps unrelated files"

# 3b. Legacy install without a manifest still prunes stale owned files
rm -f -- "$mod_dir/.flints-manifest"
printf 'legacy\n' > "$mod_dir/core/legacy.js"
log3b="$tmp/install3b.log"
if ! run_install "$log3b"; then
  cat "$log3b" >&2
  fail_test "legacy upgrade install failed"
fi
assert_no_path "$mod_dir/core/legacy.js" "legacy stale file was not pruned"
assert_file "$mod_dir/notes.txt"
assert_file "$mod_dir/.flints-manifest"
ok "manifest-less upgrade prunes stale files in owned directories"

# 4. Upgrade refreshes cloned bar/layout and backs up user changes
printf '\n// user tweak\n' >> "$bar_dir/main.js"
cat > "$app_home/mods/sheet-tabs/main.js" <<'EOF'
export function toolbar(panelIcons, enabled, h_flex) {
  const upstreamVersion = 2;
  return h_flex()
    .when(panelIcons && enabled.includes("changes"), (b) => b)
    .when(panelIcons && enabled.includes("prs"), (b) => b);
}
EOF
cat > "$app_home/mods/sheet-tabs/mod.json" <<'EOF'
{"name":"sheet-tabs","title":"Sheet tabs v2"}
EOF
cat > "$app_home/layouts/main.json" <<'EOF'
{
  "version": 1,
  "title": "Herdr",
  "updated": true,
  "root": {
    "type": "split",
    "children": [
      { "content": { "mod": "sheet-tabs" } }
    ]
  }
}
EOF
bar_backup_before="$(find "$bar_dir" -maxdepth 1 -type f -name 'main.js.bak-*' | wc -l | tr -d ' ')"
log4="$tmp/setup-bar-upgrade.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FAKE_HERDR_LOG="$tmp/herdr.log" \
  /bin/bash "$src/scripts/setup-bar.sh" >"$log4" 2>&1; then
  cat "$log4" >&2
  fail_test "setup-bar upgrade failed"
fi
assert_contains "$bar_dir/main.js" "upstreamVersion = 2"
assert_contains "$bar_dir/main.js" "panel-flints"
assert_eq "$(count_lines 'panel-flints' "$bar_dir/main.js")" "1" "panel-flints duplicated after upgrade"
assert_contains "$bar_dir/mod.json" "Sheet tabs v2"
assert_contains "$app_home/layouts/flints.json" '"updated": true'
assert_eq "$(find "$bar_dir" -maxdepth 1 -type f -name 'main.js.bak-*' | wc -l | tr -d ' ')" "$((bar_backup_before + 1))" "missing main.js upgrade backup"
upgraded_backup="$(find "$bar_dir" -maxdepth 1 -type f -name 'main.js.bak-*' | LC_ALL=C sort | tail -n 1)"
assert_contains "$upgraded_backup" "// user tweak"
assert_eq "$(count_matches "$bar_dir" 'mod.json.bak-*')" "1" "missing mod.json upgrade backup"
assert_eq "$(count_matches "$app_home/layouts" 'flints.json.bak-*')" "1" "missing layout upgrade backup"
assert_contains "$log4" "==> backup $upgraded_backup"
assert_contains "$log4" "==> modified $bar_dir/main.js"
assert_contains "$log4" "==> modified $app_home/layouts/flints.json"
ok "setup-bar refreshes clones on upgrade and preserves user changes in backups"

# 4b. Unsupported upstream shape fails safely without touching clones
cp -- "$bar_dir/main.js" "$tmp/bar-before-failure.js"
cp -- "$app_home/layouts/flints.json" "$tmp/layout-before-failure.json"
cat > "$app_home/mods/sheet-tabs/main.js" <<'EOF'
export const broken = true;
EOF
log_bad="$tmp/setup-bar-bad.log"
if PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FAKE_HERDR_LOG="$tmp/herdr.log" \
  /bin/bash "$src/scripts/setup-bar.sh" >"$log_bad" 2>&1; then
  cat "$log_bad" >&2
  fail_test "setup-bar accepted unsupported upstream shape"
fi
assert_contains "$log_bad" "unsupported shape"
cmp -s -- "$tmp/bar-before-failure.js" "$bar_dir/main.js" || fail_test "bar file partially changed after failed patch"
cmp -s -- "$tmp/layout-before-failure.json" "$app_home/layouts/flints.json" || fail_test "layout changed after failed patch"
printf '{"broken":\n' > "$tmp/bad-layout.json"
cp -- "$tmp/bad-layout.json" "$tmp/bad-layout-before.json"
log_bad_layout="$tmp/patch-layout-bad.log"
if node "$src/scripts/patch-layout.mjs" "$tmp/bad-layout.json" >"$log_bad_layout" 2>&1; then
  fail_test "patch-layout accepted invalid JSON"
fi
assert_contains "$log_bad_layout" "invalid JSON"
cmp -s -- "$tmp/bad-layout-before.json" "$tmp/bad-layout.json" || fail_test "invalid layout file was modified"
ok "unsupported upstream shapes fail safely with clear errors"

# 5. Uninstall removes owned resources, restores layout, keeps unrelated files and backups
keys_before_uninstall="$(cat "$app_home/keys.json")"
log5="$tmp/uninstall.log"
herdr_uninstall_log="$tmp/herdr-uninstall.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FLINTS_BIN_DIR="$bin_dir" \
  FAKE_HERDR_STATUS='{"layout":"flints"}' FAKE_HERDR_LOG="$herdr_uninstall_log" \
  /bin/bash "$src/scripts/uninstall.sh" >"$log5" 2>&1; then
  cat "$log5" >&2
  fail_test "uninstall failed"
fi
assert_no_path "$bin_dir/flints" "flints symlink was not removed"
assert_no_path "$mod_dir/main.js" "mod main.js was not removed"
assert_no_path "$mod_dir/mod.json" "mod.json was not removed"
assert_no_path "$mod_dir/bin/herdr-flints" "installed binary was not removed"
assert_file "$mod_dir/notes.txt"
assert_file "$mod_dir/bin/user-tool"
assert_no_path "$mod_dir/.flints-manifest" "mod manifest was not removed"
assert_no_path "$bar_dir/main.js" "bar main.js was not removed"
assert_no_path "$bar_dir/flints.svg" "bar svg was not removed"
assert_no_path "$bar_dir/mod.json" "bar mod.json was not removed"
assert_file "$bar_dir/main.js.bak"
assert_eq "$(find "$bar_dir" -maxdepth 1 -type f -name 'main.js.bak-*' | wc -l | tr -d ' ')" "1" "bar upgrade backup was deleted"
assert_contains "$(find "$bar_dir" -maxdepth 1 -type f -name 'main.js.bak-*' | head -n 1)" "// user tweak"
assert_no_path "$app_home/layouts/flints.json" "flints layout was not removed"
assert_eq "$(count_matches "$app_home/layouts" 'flints.json.bak-*')" "1" "layout backup was deleted"
assert_file "$app_home/mods/other-mod/main.js"
assert_contains "$app_home/keys.json" "cmd-shift-x"
assert_not_contains "$app_home/keys.json" "cmd-shift-f" "flints keybinding was not removed"
assert_eq "$(count_matches "$app_home" 'keys.json.bak-uninstall-*')" "1" "missing keys uninstall backup"
keys_backup="$(find "$app_home" -maxdepth 1 -type f -name 'keys.json.bak-uninstall-*' | head -n 1)"
assert_eq "$(cat "$keys_backup")" "$keys_before_uninstall" "uninstall keys backup differs from pre-uninstall keys"
assert_eq "$(count_matches "$bin_dir" 'flints.bak-install-*')" "1" "bin backup was deleted"
assert_contains "$herdr_uninstall_log" "layout.switch"
assert_contains "$herdr_uninstall_log" "main"
assert_contains "$log5" "restored main layout"
assert_contains "$log5" "==> backup $keys_backup"
assert_contains "$log5" "==> removed Flints mod, bar, layout, flints CLI link, cmd-shift-f binding"
assert_contains "$log5" "==> kept backup $keys_backup"
assert_contains "$log5" "==> kept backup"
ok "uninstall removes owned resources and reports retained backups"

# 5b. Uninstall rerun is clean
keys_after_uninstall="$(cat "$app_home/keys.json")"
keys_uninstall_backups="$(count_matches "$app_home" 'keys.json.bak-uninstall-*')"
log6="$tmp/uninstall2.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FLINTS_BIN_DIR="$bin_dir" \
  FAKE_HERDR_STATUS='{"layout":"main"}' FAKE_HERDR_LOG="$herdr_uninstall_log" \
  /bin/bash "$src/scripts/uninstall.sh" >"$log6" 2>&1; then
  cat "$log6" >&2
  fail_test "second uninstall failed"
fi
assert_contains "$log6" "nothing to remove"
assert_eq "$(cat "$app_home/keys.json")" "$keys_after_uninstall" "second uninstall changed keys.json"
assert_eq "$(count_matches "$app_home" 'keys.json.bak-uninstall-*')" "$keys_uninstall_backups" "second uninstall created keys backup"
ok "uninstall rerun is clean and idempotent"

# 6. Unsafe HERDR_APP_HOME is refused before changes
log_bad_home="$tmp/bad-home.log"
if PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="/" FLINTS_BIN_DIR="$bin_dir" \
  /bin/bash "$src/scripts/install.sh" >"$log_bad_home" 2>&1; then
  fail_test "install accepted HERDR_APP_HOME=/"
fi
assert_contains "$log_bad_home" "refusing to use app home"
if PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="/" FLINTS_BIN_DIR="$bin_dir" \
  /bin/bash "$src/scripts/uninstall.sh" >"$log_bad_home" 2>&1; then
  fail_test "uninstall accepted HERDR_APP_HOME=/"
fi
assert_contains "$log_bad_home" "refusing to use app home"
ok "invalid app home paths are refused"

# 7. Missing node falls back to jq
jq_path="$(command -v jq 2>/dev/null || true)"
if [ -n "$jq_path" ]; then
  no_node_bin="$tmp/no-node-bin"
  mkdir -p "$no_node_bin"
  for tool in bash cp date find grep jq ls readlink rm rmdir sort cat; do
    tool_path="$(command -v "$tool" 2>/dev/null || true)"
    if [ -n "$tool_path" ]; then
      ln -sf "$tool_path" "$no_node_bin/$tool"
    fi
  done
  if [ ! -x "$no_node_bin/bash" ] || [ ! -x "$no_node_bin/jq" ] || [ -e "$no_node_bin/node" ]; then
    echo "skip - could not build a node-free PATH"
  else
    jq_home="$tmp/jq-home"
    jq_bin="$tmp/jq-bin"
    mkdir -p "$jq_home" "$jq_bin"
    cat > "$jq_home/keys.json" <<'EOF'
{"global":{"cmd-shift-f":"mod.open:herdr-flints","cmd-shift-x":"mod.open:other"}}
EOF
    log_jq="$tmp/jq-uninstall.log"
    if ! PATH="$mock_bin:$no_node_bin" HOME="$home_dir" HERDR_APP_HOME="$jq_home" FLINTS_BIN_DIR="$jq_bin" \
      FAKE_HERDR_STATUS='{"layout":"main"}' /bin/bash "$src/scripts/uninstall.sh" >"$log_jq" 2>&1; then
      cat "$log_jq" >&2
      fail_test "jq fallback uninstall failed"
    fi
    assert_contains "$jq_home/keys.json" "cmd-shift-x"
    assert_not_contains "$jq_home/keys.json" "cmd-shift-f" "jq fallback did not remove key"
    assert_eq "$(count_matches "$jq_home" 'keys.json.bak-uninstall-*')" "1" "jq fallback did not back up keys"
    assert_contains "$log_jq" "==> backup "
    ok "uninstall uses jq fallback when node is missing"
  fi
else
  echo "skip - jq is not installed"
fi

echo "all installer tests passed"

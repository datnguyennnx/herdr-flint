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
assert_no_backups() {
  local found
  found="$(find "$@" \( -type f -o -type l \) -name '*.bak*' -print 2>/dev/null || true)"
  [ -z "$found" ] || fail_test "unexpected backup files: $found"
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
printf '#!/usr/bin/env bash\necho user flints wrapper\n' > "$bin_dir/flints"

# Put an obsolete-owned fixture file into the first install so upgrade pruning is exercised.
printf 'export const obsolete = true;\n' > "$src/app/mods/herdr-flints/core/obsolete.js"

# Seed legacy Flints backups to verify install removes them and never creates new ones.
mkdir -p "$app_home/mods/flints-tabs" "$app_home/mods/herdr-flints"
for p in "$app_home/keys.json.bak" "$app_home/keys.json.bak-install-old" \
  "$app_home/keys.json.bak-uninstall-old" "$app_home/layouts/flints.json.bak-old" \
  "$app_home/mods/flints-tabs/main.js.bak" "$app_home/mods/herdr-flints/main.js.bak" \
  "$bin_dir/flints.bak-install-old"; do printf 'legacy\n' > "$p"; done
ln -s /nonexistent "$bin_dir/flints.bak-link"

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
assert_contains "$app_home/keys.json" "cmd-shift-x"
assert_contains "$app_home/keys.json" "cmd-shift-f"
assert_contains "$app_home/mods/flints-tabs/main.js" "panel-flints"
assert_contains "$app_home/mods/flints-tabs/main.js" 'enabled.includes("changes")'
assert_file "$bar_dir/flints.svg"
assert_file "$bar_dir/mod.json"
assert_contains "$app_home/layouts/flints.json" '"mod": "flints-tabs"'
assert_contains "$app_home/layouts/flints.json" '"title": "Herdr (Flints)"'
cmp -s -- "$tmp/original-main-layout.json" "$app_home/layouts/main.json" || fail_test "main layout was modified"
assert_file "$app_home/mods/other-mod/main.js"
assert_no_backups "$app_home" "$bin_dir"
assert_contains "$log1" "==> modified $mod_dir/main.js"
assert_contains "$log1" "==> modified $app_home/keys.json"
assert_contains "$log1" "==> removed legacy backup $app_home/keys.json.bak"
assert_contains "$log1" "==> removed legacy backup $bin_dir/flints.bak-install-old"
assert_not_contains "$log1" "==> backup " "install created a backup"
ok "first install creates mod, binary link, keys binding, bar clone, layout, and removes legacy backups"

# 2. Idempotent rerun
keys_before="$(cat "$app_home/keys.json")"
bar_before="$(cat "$bar_dir/main.js")"
layout_before="$(cat "$app_home/layouts/flints.json")"
log2="$tmp/install2.log"
if ! run_install "$log2"; then
  cat "$log2" >&2
  fail_test "reinstall failed"
fi
assert_eq "$(cat "$app_home/keys.json")" "$keys_before" "keys.json changed on rerun"
assert_eq "$(cat "$bar_dir/main.js")" "$bar_before" "bar main.js changed on rerun"
assert_eq "$(cat "$app_home/layouts/flints.json")" "$layout_before" "flints layout changed on rerun"
assert_eq "$(count_lines 'panel-flints' "$bar_dir/main.js")" "1" "panel-flints duplicated on rerun"
assert_no_backups "$app_home" "$bin_dir"
assert_not_contains "$log2" "==> modified " "rerun modified files unexpectedly"
assert_not_contains "$log2" "==> backup " "rerun created backups unexpectedly"
ok "rerun is idempotent"

# 2b. Fresh install works into an empty app home and bin dir
empty_home="$tmp/empty-app-home"
empty_bin="$tmp/empty-bin-dir"
log_empty="$tmp/install-empty.log"
if ! HERDR_APP_HOME_OVERRIDE="$empty_home" FLINTS_BIN_DIR_OVERRIDE="$empty_bin" run_install "$log_empty"; then
  cat "$log_empty" >&2
  fail_test "fresh empty-dir install failed"
fi
assert_file "$empty_home/mods/herdr-flints/main.js"
assert_file "$empty_home/mods/herdr-flints/.flints-manifest"
assert_link "$empty_bin/flints" "$empty_home/mods/herdr-flints/bin/herdr-flints"
assert_contains "$empty_home/keys.json" "cmd-shift-f"
assert_no_path "$empty_home/mods/flints-tabs" "bar clone created without upstream sheet-tabs"
assert_contains "$log_empty" "skipped Flints bar/layout setup"
assert_no_backups "$empty_home" "$empty_bin"
ok "fresh install works on an empty app home"

# 3. Upgrade prunes obsolete project files without deleting unrelated files
rm -f -- "$src/app/mods/herdr-flints/core/obsolete.js"
printf 'user note\n' > "$mod_dir/notes.txt"
printf '#!/usr/bin/env bash\necho user tool\n' > "$mod_dir/bin/user-tool"
printf 'legacy upgrade key\n' > "$app_home/keys.json.bak-uninstall-upgrade"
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
assert_no_backups "$app_home" "$bin_dir"
ok "upgrade prunes obsolete managed files and keeps unrelated files"

# 3b. Manifest-less upgrade preserves existing files and writes a fresh manifest
rm -f -- "$mod_dir/.flints-manifest"
printf 'legacy\n' > "$mod_dir/core/legacy.js"
log3b="$tmp/install3b.log"
if ! run_install "$log3b"; then
  cat "$log3b" >&2
  fail_test "manifest-less upgrade install failed"
fi
assert_file "$mod_dir/core/legacy.js" "manifest-less upgrade deleted a file not known to be managed"
assert_file "$mod_dir/notes.txt"
assert_file "$mod_dir/.flints-manifest"
assert_not_contains "$mod_dir/.flints-manifest" "core/legacy.js" "unrelated file was added to manifest"
ok "manifest-less upgrade preserves existing files and writes a manifest"

# 4. Upgrade refreshes cloned bar/layout without backups and removes legacy backups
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
printf 'legacy bar upgrade\n' > "$bar_dir/main.js.bak"; printf 'legacy layout upgrade\n' > "$app_home/layouts/flints.json.bak-upgrade"
log4="$tmp/setup-bar-upgrade.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FAKE_HERDR_LOG="$tmp/herdr.log" \
  /bin/bash "$src/scripts/setup-bar.sh" >"$log4" 2>&1; then
  cat "$log4" >&2
  fail_test "setup-bar upgrade failed"
fi
assert_contains "$bar_dir/main.js" "upstreamVersion = 2"
assert_contains "$bar_dir/main.js" "panel-flints"
assert_eq "$(count_lines 'panel-flints' "$bar_dir/main.js")" "1" "panel-flints duplicated after upgrade"
assert_not_contains "$bar_dir/main.js" "// user tweak" "old user tweak unexpectedly retained"
assert_contains "$bar_dir/mod.json" "Sheet tabs v2"
assert_contains "$app_home/layouts/flints.json" '"updated": true'
assert_no_backups "$app_home" "$bin_dir"
assert_contains "$log4" "==> removed legacy backup $bar_dir/main.js.bak"
assert_contains "$log4" "==> modified $bar_dir/main.js"
assert_contains "$log4" "==> modified $app_home/layouts/flints.json"
ok "setup-bar refreshes clones on upgrade without backups and removes legacy backups"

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

# 4c. Relaxed anchor without the primary panelIcons changes shape is rejected
printf 'const x = enabled.includes("changes");\n' > "$tmp/relaxed-only.js"
cp -- "$tmp/relaxed-only.js" "$tmp/relaxed-only-before.js"
log_bad_relaxed="$tmp/patch-bar-relaxed.log"
if node "$src/scripts/patch-bar.mjs" "$tmp/relaxed-only.js" >"$log_bad_relaxed" 2>&1; then
  fail_test "patch-bar accepted a relaxed anchor without the primary shape"
fi
assert_contains "$log_bad_relaxed" "unsupported shape"
cmp -s -- "$tmp/relaxed-only-before.js" "$tmp/relaxed-only.js" || fail_test "relaxed fixture file was modified"
ok "patch-bar rejects relaxed anchor shapes without the primary panelIcons marker"

# 5. Uninstall removes owned resources, restores layout, removes owned backups, keeps unrelated files
for p in "$app_home/keys.json.bak" "$app_home/keys.json.bak-install-old" \
  "$app_home/keys.json.bak-uninstall-old" "$app_home/layouts/flints.json.bak-old" \
  "$bar_dir/main.js.bak" "$mod_dir/main.js.bak" "$bin_dir/flints.bak-install-old"; do printf 'legacy\n' > "$p"; done
ln -s /nonexistent "$bin_dir/flints.bak-link"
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
assert_no_path "$app_home/layouts/flints.json" "flints layout was not removed"
assert_file "$app_home/mods/other-mod/main.js"
assert_contains "$app_home/keys.json" "cmd-shift-x"
assert_not_contains "$app_home/keys.json" "cmd-shift-f" "flints keybinding was not removed"
assert_no_backups "$app_home" "$bin_dir"
assert_contains "$herdr_uninstall_log" "layout.switch"
assert_contains "$herdr_uninstall_log" "main"
assert_contains "$log5" "restored main layout"
assert_contains "$log5" "==> removed Flints mod, bar, layout, flints CLI link, cmd-shift-f binding"
assert_contains "$log5" "==> removed legacy backup $app_home/keys.json.bak"
assert_contains "$log5" "==> removed legacy backup $mod_dir/main.js.bak"
assert_not_contains "$log5" "==> kept backup" "uninstall kept a backup"
ok "uninstall removes owned resources and owned backups, keeps unrelated files"

# 5b. Uninstall rerun is clean
keys_after_uninstall="$(cat "$app_home/keys.json")"
log6="$tmp/uninstall2.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$app_home" FLINTS_BIN_DIR="$bin_dir" \
  FAKE_HERDR_STATUS='{"layout":"main"}' FAKE_HERDR_LOG="$herdr_uninstall_log" \
  /bin/bash "$src/scripts/uninstall.sh" >"$log6" 2>&1; then
  cat "$log6" >&2
  fail_test "second uninstall failed"
fi
assert_contains "$log6" "nothing to remove"
assert_eq "$(cat "$app_home/keys.json")" "$keys_after_uninstall" "second uninstall changed keys.json"
assert_no_backups "$app_home" "$bin_dir"
assert_not_contains "$log6" "==> removed legacy backup " "second uninstall removed backups"
ok "uninstall rerun is clean and idempotent"

# 5c. Uninstall without manifests preserves unknown files and still removes known resources
no_manifest_home="$tmp/no-manifest-home"
no_manifest_bin="$tmp/no-manifest-bin"
mkdir -p "$no_manifest_home/mods/herdr-flints/core" "$no_manifest_home/mods/flints-tabs" \
  "$no_manifest_home/layouts" "$no_manifest_bin"
printf 'unknown mod file\n' > "$no_manifest_home/mods/herdr-flints/main.js"
printf 'unknown core file\n' > "$no_manifest_home/mods/herdr-flints/core/keep.js"
printf 'unknown bar file\n' > "$no_manifest_home/mods/flints-tabs/main.js"
printf '{"version":1}\n' > "$no_manifest_home/layouts/flints.json"
printf 'legacy\n' > "$no_manifest_home/keys.json.bak"
cat > "$no_manifest_home/keys.json" <<'EOF'
{"global":{"cmd-shift-f":"mod.open:herdr-flints","cmd-shift-x":"mod.open:other"}}
EOF
ln -s "$no_manifest_home/mods/herdr-flints/bin/herdr-flints" "$no_manifest_bin/flints"
log_no_manifest="$tmp/uninstall-no-manifest.log"
if ! PATH="$mock_bin:$PATH" HOME="$home_dir" HERDR_APP_HOME="$no_manifest_home" FLINTS_BIN_DIR="$no_manifest_bin" \
  FAKE_HERDR_STATUS='{"layout":"main"}' /bin/bash "$src/scripts/uninstall.sh" >"$log_no_manifest" 2>&1; then
  cat "$log_no_manifest" >&2
  fail_test "manifest-less uninstall failed"
fi
assert_file "$no_manifest_home/mods/herdr-flints/main.js" "manifest-less uninstall deleted mod main.js"
assert_file "$no_manifest_home/mods/herdr-flints/core/keep.js" "manifest-less uninstall deleted mod core file"
assert_file "$no_manifest_home/mods/flints-tabs/main.js" "manifest-less uninstall deleted bar main.js"
assert_no_path "$no_manifest_home/layouts/flints.json" "flints layout was not removed"
assert_no_path "$no_manifest_bin/flints" "flints symlink was not removed"
assert_not_contains "$no_manifest_home/keys.json" "cmd-shift-f" "flints keybinding was not removed"
assert_contains "$no_manifest_home/keys.json" "cmd-shift-x"
assert_contains "$log_no_manifest" "no manifest in $no_manifest_home/mods/herdr-flints; preserving existing files"
assert_contains "$log_no_manifest" "no manifest in $no_manifest_home/mods/flints-tabs; preserving existing files"
assert_contains "$log_no_manifest" "==> removed layout, flints CLI link, cmd-shift-f binding"
assert_contains "$log_no_manifest" "==> removed legacy backup $no_manifest_home/keys.json.bak"
assert_no_backups "$no_manifest_home" "$no_manifest_bin"
ok "manifest-less uninstall preserves unknown files and removes known resources"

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
  for tool in bash cp date find grep jq ls readlink rm rmdir sort cat mv; do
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
    printf 'legacy jq key\n' > "$jq_home/keys.json.bak-install-old"
    log_jq="$tmp/jq-uninstall.log"
    if ! PATH="$mock_bin:$no_node_bin" HOME="$home_dir" HERDR_APP_HOME="$jq_home" FLINTS_BIN_DIR="$jq_bin" \
      FAKE_HERDR_STATUS='{"layout":"main"}' /bin/bash "$src/scripts/uninstall.sh" >"$log_jq" 2>&1; then
      cat "$log_jq" >&2
      fail_test "jq fallback uninstall failed"
    fi
    assert_contains "$jq_home/keys.json" "cmd-shift-x"
    assert_not_contains "$jq_home/keys.json" "cmd-shift-f" "jq fallback did not remove key"
    assert_no_backups "$jq_home" "$jq_bin"
    assert_contains "$log_jq" "==> removed legacy backup $jq_home/keys.json.bak-install-old"
    assert_not_contains "$log_jq" "==> backup " "jq fallback created a backup"
    ok "uninstall uses jq fallback when node is missing"
  fi
else
  echo "skip - jq is not installed"
fi

echo "all installer tests passed"

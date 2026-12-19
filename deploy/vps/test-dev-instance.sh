#!/usr/bin/env bash
# Exercise installed helper routing with a disposable copy of the VPS paths.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail() { printf '%s\n' "$*" >&2; exit 1; }

sha=0123456789abcdef0123456789abcdef01234567
id=$sha-12
export SSH_ORIGINAL_COMMAND="activate $id order=12"

# Copied helpers must refuse before handling a command, opening a lock, or
# reading stdin. Stubs ensure even the old behavior is safe to run here.
export EMOTIONA_LOCK_FILE=$tmp/unexpected-lock
export EMOTIONA_MANIFEST=$tmp/unexpected-manifest
export EMOTIONA_ROOT=$tmp/unexpected-root
mkdir -p "$tmp/bin" "$tmp/outside"
printf '#!/bin/sh\nexit 99\n' >"$tmp/bin/sudo"
chmod +x "$tmp/bin/sudo"
for helper in deploy-command activate-release; do
  cp "$here/$helper.sh" "$tmp/outside/$helper"
  rc=0
  PATH="$tmp/bin:$PATH" bash "$tmp/outside/$helper" "$id" order=12 </dev/null >"$tmp/out" 2>"$tmp/err" || rc=$?
  [ "$rc" -eq 64 ] || fail "$helper outside the installed directory returned $rc (expected 64)"
  [ ! -s "$tmp/out" ] || fail "$helper outside the installed directory wrote to stdout"
  [ ! -e "$EMOTIONA_LOCK_FILE" ] || fail "$helper outside the installed directory opened a lock"
  rc=0
  PATH="$tmp/bin:$PATH" bash "$tmp/outside/$helper" "$id" order=12 </dev/null >"$tmp/out" 2>&- || rc=$?
  [ "$rc" -eq 64 ] || fail "$helper outside the installed directory returned $rc with stderr closed (expected 64)"
done

# Translate only absolute filesystem roots in the fixture. The helper still
# chooses the instance itself and receives the other instance's old overrides.
mkdir -p "$tmp/run/lock" "$tmp/opt/emotiona" "$tmp/opt/emotiona-dev"
for instance in emotiona emotiona-dev; do
  lib=$tmp/usr/local/lib/$instance
  mkdir -p "$lib"
  sed -E "s#/(usr/local/lib|opt|var/lib|etc|run/lock)/#$tmp/\1/#g" \
    "$here/activate-release.sh" >"$lib/activate-release"
  printf '%s manifest\n' "$instance" >"$lib/installed.sha256"
  printf 'floor\n' >"$tmp/run/lock/$instance-activate.lock"
done

other_sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
printf '12 %s\n' "$other_sha" >"$tmp/opt/emotiona/active-order"
printf '40 %s\n' "$other_sha" >"$tmp/opt/emotiona-dev/active-order"

check_isolation() {
  local instance=$1 other=$2 order=$3 lib rc=0 other_lock
  lib=$tmp/usr/local/lib/$instance
  other_lock=$tmp/run/lock/$other-activate.lock
  # A symlink outside the install directory resolves to the installed instance.
  ln -sf "$lib/activate-release" "$tmp/link"
  EMOTIONA_ROOT="$tmp/opt/$other" EMOTIONA_LOCK_FILE="$other_lock" \
    EMOTIONA_MANIFEST="$tmp/usr/local/lib/$other/installed.sha256" \
    EMOTIONA_SERVICE="$other.service" \
    bash "$tmp/link" "$id" "order=$order" </dev/null >"$tmp/out" 2>"$tmp/err" || rc=$?
  [ "$rc" -eq 67 ] || fail "$instance did not use its own active-order (exit $rc)"
  grep -qxF "helper deploy-vps sha256=$(sha256sum "$lib/installed.sha256" | cut -d' ' -f1)" "$tmp/out"
  [ ! -s "$tmp/run/lock/$instance-activate.lock" ] || fail "$instance did not open its own lock"
  grep -qxF floor "$other_lock"
}

check_isolation emotiona emotiona-dev 12
printf 'floor\n' >"$tmp/run/lock/emotiona-activate.lock"
check_isolation emotiona-dev emotiona 40
grep -qxF "12 $other_sha" "$tmp/opt/emotiona/active-order"
grep -qxF "40 $other_sha" "$tmp/opt/emotiona-dev/active-order"

# Require the complete unit to remain equal apart from the instance's users,
# files and caps. Any extra sandbox or lifecycle change should fail this diff.
diff -u <(
  sed -e 's/^\(User\|Group\)=emotiona$/\1=emotiona-dev/' \
    -e 's#\(/etc\|/opt\|/var/lib\)/emotiona#\1/emotiona-dev#g' \
    -e 's/^CPUWeight=100$/CPUWeight=20\nCPUQuota=100%/' \
    -e 's/^MemoryMax=1G$/MemoryMax=768M\nMemorySwapMax=128M/' "$here/emotiona.service"
) "$here/emotiona-dev.service"
echo "installed helper isolation and dev unit checks passed"

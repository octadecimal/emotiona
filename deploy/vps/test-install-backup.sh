#!/usr/bin/env bash
# Tests for install-backup.sh, backup-prepare.sh and the shipped Litestream files.
#
# Needs bash, GNU coreutils and GNU tar. Runs as a normal user with stub curl,
# apt-get, id, uname, getent, useradd, systemctl, dd and mv, so it needs no
# root, network or systemd. Full runs execute a copy of the installer whose
# DESTDIR, ROOT_OWNER, BACKUP_OWNER, SQLITE3_CMD and pinned checksums point at a
# fixture.
# The sourced script reuses names such as f and dest inside its functions.
# shellcheck disable=SC2030,SC2031
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
INSTALL_BACKUP=$HERE/install-backup.sh
BACKUP_PREPARE=$HERE/backup-prepare.sh

TMP=$(mktemp -d)
FAILED_CASES=0
CASE_FAILS=0
ALL_OUTPUT=$TMP/all-output.log
: >"$ALL_OUTPUT"

cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Resolved before the stubs shadow them.
OWNER=$(id -un):$(id -gn)
REAL_ID=$(command -v id)
REAL_MV=$(command -v mv)
REAL_DD=$(command -v dd)
export REAL_ID REAL_MV REAL_DD
# The installer copy looks for this name instead of sqlite3, so the host's real
# sqlite3 never decides a test.
SQLITE3_FIXTURE=sqlite3-fixture
export SQLITE3_FIXTURE

# ---- stubs and fixtures -------------------------------------------------------

mkdir "$TMP/bin"
cat >"$TMP/bin/curl" <<'STUB'
#!/usr/bin/env bash
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then
    out=$2
    shift
  fi
  shift
done
echo called >>"$CURL_LOG"
cp "$CURL_FIXTURE" "$out"
STUB

cat >"$TMP/bin/id" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = "-u" ]; then
  echo 0
  exit 0
fi
exec "$REAL_ID" "$@"
STUB

cat >"$TMP/bin/uname" <<'STUB'
#!/usr/bin/env bash
echo x86_64
STUB

cat >"$TMP/bin/getent" <<'STUB'
#!/usr/bin/env bash
[ "$1" = passwd ] || exit 2
case "$2" in
  emotiona | emotiona-dev) echo "$2:x:990:990::/var/lib/$2:/usr/sbin/nologin" ;;
  emotiona-backup | emotiona-dev-backup)
    [ -f "${STUB_STATE:-/nonexistent}/user-$2" ] || exit 2
    echo "$2:x:991:991::/var/lib/$2:/usr/sbin/nologin"
    ;;
  *) exit 2 ;;
esac
STUB

cat >"$TMP/bin/useradd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_STATE/useradd"
touch "$STUB_STATE/user-${!#}"
STUB

# Stub systemctl: unit state lives in files under $STUB_STATE. STUB_FAIL holds
# "<verb>:<unit>" words that fail. STUB_SWAP_PENDING, when set, is replaced by a
# symlink to STUB_SWAP_TARGET at the restart of litestream.service.
cat >"$TMP/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
state=$STUB_STATE
printf '%s\n' "$*" >>"$state/calls"
verb=$1
unit=${!#}
[ "$verb" = show ] && unit=$2
case " ${STUB_FAIL:-} " in
  *" $verb:$unit "*) exit 1 ;;
esac
case "$verb" in
  daemon-reload) touch "$state/reloaded" ;;
  is-enabled)
    if [ -f "$state/enabled-$unit" ]; then
      echo enabled
    else
      echo disabled
      exit 1
    fi
    ;;
  enable) touch "$state/enabled-$unit" ;;
  is-active) [ -f "$state/active-$unit" ] ;;
  start | restart)
    if [ "$verb:$unit" = restart:litestream.service ] && [ -n "${STUB_SWAP_PENDING:-}" ]; then
      rm -f "$STUB_SWAP_PENDING"
      ln -s "$STUB_SWAP_TARGET" "$STUB_SWAP_PENDING"
    fi
    touch "$state/active-$unit"
    echo "@$(date +%s)" >"$state/start-$unit"
    ;;
  show)
    if [[ " $* " == *" NeedDaemonReload "* ]]; then
      # yes while an installed unit file is newer than the last successful reload.
      [[ " ${STUB_FAIL:-} " == *" show:NeedDaemonReload "* ]] && exit 1
      shift 4
      for u in "$@"; do
        if [ -f "$state/reloaded" ] && [ ! "$STUB_UNITS_DIR/$u" -nt "$state/reloaded" ]; then
          echo no
        else
          echo yes
        fi
        echo
      done
      exit 0
    fi
    cat "$state/start-$unit" 2>/dev/null || echo ""
    ;;
  *) exit 2 ;;
esac
STUB

# Stub apt-get: logs its environment and arguments; STUB_APT_FAIL makes it fail.
# On success it creates the sqlite3 fixture command.
cat >"$TMP/bin/apt-get" <<'STUB'
#!/usr/bin/env bash
printf '%s %s\n' "${DEBIAN_FRONTEND:-}" "$*" >>"$STUB_STATE/apt-get"
[ -z "${STUB_APT_FAIL:-}" ] || exit 100
printf '#!/bin/sh\n' >"$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
chmod +x "$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
STUB

# Stub dd: when STUB_DD_SWAP is set, replaces that path with a new regular file
# (a new inode) right after the copy.
cat >"$TMP/bin/dd" <<'STUB'
#!/usr/bin/env bash
"$REAL_DD" "$@" || exit
if [ -n "${STUB_DD_SWAP:-}" ]; then
  printf 'other\n' >"$STUB_DD_SWAP.new"
  "$REAL_MV" -f "$STUB_DD_SWAP.new" "$STUB_DD_SWAP"
fi
STUB

# Stub mv: fails when the destination (last argument) is STUB_FAIL_MV_DEST.
cat >"$TMP/bin/mv" <<'STUB'
#!/usr/bin/env bash
if [ -n "${STUB_FAIL_MV_DEST:-}" ] && [ "${!#}" = "$STUB_FAIL_MV_DEST" ]; then
  echo "mv: injected failure" >&2
  exit 1
fi
exec "$REAL_MV" "$@"
STUB

chmod +x "$TMP/bin/"*
export PATH="$TMP/bin:$PATH"

KEY_ID=0123456789abcdef0123456789abcdef
SECRET=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
ENDPOINT=https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com
CREDENTIALS="LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
"

# make_fixture <name> <kind>: builds $TMP/<name>.tar.gz; kind is file or symlink.
# Sets FIX_TARBALL, FIX_TARBALL_SHA and FIX_BINARY_SHA.
make_fixture() {
  local dir=$TMP/fixture-$1
  rm -rf "$dir"
  mkdir -p "$dir"
  if [ "$2" = symlink ]; then
    printf 'real' >"$dir/real"
    ln -s real "$dir/litestream"
  else
    printf '#!/bin/sh\necho fake litestream %s\n' "$1" >"$dir/litestream"
  fi
  tar -czf "$TMP/$1.tar.gz" -C "$dir" litestream
  FIX_TARBALL=$TMP/$1.tar.gz
  FIX_TARBALL_SHA=$(sha256sum "$FIX_TARBALL" | cut -d' ' -f1)
  FIX_BINARY_SHA=$(sha256sum "$dir/litestream" | cut -d' ' -f1)
}

setup() {
  CASE=$TMP/$1
  rm -rf "$CASE"
  mkdir -p "$CASE"
  CURL_LOG=$CASE/curl.log
  : >"$CURL_LOG"
  export CURL_LOG
  unset STUB_FAIL STUB_SWAP_PENDING STUB_SWAP_TARGET STUB_DD_SWAP STUB_FAIL_MV_DEST STUB_STATE STUB_APT_FAIL STUB_UNITS_DIR
}

check() {
  local description=$1
  shift
  if ! "$@"; then
    echo "    FAIL: $description"
    CASE_FAILS=$((CASE_FAILS + 1))
  fi
}

eq() { [ "$1" = "$2" ]; }
not() { ! "$@"; }
curl_calls() { wc -l <"$CURL_LOG" | tr -d ' '; }
mode() { stat -c %a "$1"; }
count_files() { find "$1" -mindepth 1 -maxdepth 1 -name "$2" | wc -l | tr -d ' '; }
is_symlink() { [ -L "$1" ]; }

# run <function and arguments...>: runs it in a subshell with install-backup.sh
# sourced and a work directory made. Sets OUT (stdout and stderr together) and RC.
run() {
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    "$@"
  ) 2>&1)
  RC=$?
}

# run_split <function and arguments...>: like run, but stderr alone goes to ERR.
run_split() {
  ERR=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    "$@"
  ) 2>&1 >/dev/null)
  RC=$?
}

write_file() { printf '%s' "$2" >"$1"; }
no_secrets_in() { ! grep -qE "$KEY_ID|$SECRET|0123456789abcdef|fedcba98765" <<<"$1"; }

# ---- full-run fixture -----------------------------------------------------------

# setup_full <name>: a fake root under $CASE/root with the database present, a
# patched installer in $CASE/src, stub state, an isolated TMPDIR and a valid
# pending credentials file at $PENDING.
setup_full() {
  setup "$1"
  ROOT=$CASE/root
  SRC=$CASE/src
  STUB_STATE=$CASE/state
  RUN_TMPDIR=$CASE/tmpdir
  export STUB_STATE
  # No var/lib/emotiona-backup here: the installer must create it itself.
  mkdir -p "$ROOT/etc/systemd/system" "$ROOT/usr/local/bin" "$ROOT/usr/local/lib" \
    "$ROOT/var/lib/emotiona/data" "$SRC" "$STUB_STATE" "$STUB_STATE/sqlbin" "$RUN_TMPDIR"
  : >"$STUB_STATE/calls"
  # sqlite3 is present unless a case removes it.
  printf '#!/bin/sh\n' >"$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
  chmod +x "$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
  STATE_DIR=$ROOT/var/lib/emotiona-backup
  export STUB_UNITS_DIR=$ROOT/etc/systemd/system
  ETC=$ROOT/etc/emotiona
  ENV_FILE=$ETC/litestream.env
  LIBDIR=$ROOT/usr/local/lib/emotiona
  UNITS=$ROOT/etc/systemd/system
  BIN=$ROOT/usr/local/bin/litestream
  DB=$ROOT/var/lib/emotiona/data/accounts.sqlite3
  : >"$DB"

  make_fixture full file
  export CURL_FIXTURE=$FIX_TARBALL
  local f
  for f in litestream.yml litestream.service litestream.path litestream-dev.yml litestream-dev.service litestream-dev.path backup-prepare.sh; do
    if [ -f "$HERE/$f" ]; then
      cp "$HERE/$f" "$SRC/$f"
    fi
  done
  if [ -f "$HERE/restore-backup.sh" ]; then
    cp "$HERE/restore-backup.sh" "$SRC/restore-backup.sh"
  else
    printf '#!/bin/sh\necho dummy restore\n' >"$SRC/restore-backup.sh"
  fi
  sed -e "s|^DESTDIR=\"\"\$|DESTDIR=\"$ROOT\"|" \
    -e "s|^ROOT_OWNER=root:root\$|ROOT_OWNER=$OWNER|" \
    -e "s|^BACKUP_OWNER=.*\$|BACKUP_OWNER=$OWNER|" \
    -e "s|^    BACKUP_OWNER=emotiona-dev-backup:emotiona-dev-backup$|    BACKUP_OWNER=$OWNER|" \
    -e "s|^SQLITE3_CMD=sqlite3\$|SQLITE3_CMD=$SQLITE3_FIXTURE|" \
    -e "s|^LITESTREAM_TARBALL_SHA256=.*|LITESTREAM_TARBALL_SHA256=$FIX_TARBALL_SHA|" \
    -e "s|^LITESTREAM_BINARY_SHA256=.*|LITESTREAM_BINARY_SHA256=$FIX_BINARY_SHA|" \
    "$INSTALL_BACKUP" >"$SRC/install-backup.sh"
  # Never run a copy that would touch the real system paths.
  PATCHED=0
  if grep -qx "DESTDIR=\"$ROOT\"" "$SRC/install-backup.sh" &&
    grep -qx "ROOT_OWNER=$OWNER" "$SRC/install-backup.sh" &&
    grep -qx "BACKUP_OWNER=$OWNER" "$SRC/install-backup.sh" &&
    grep -qx "SQLITE3_CMD=$SQLITE3_FIXTURE" "$SRC/install-backup.sh"; then
    PATCHED=1
  fi
  check "installer copy is patched for the fixture" eq "$PATCHED" 1

  PENDING=$CASE/pending.env
  write_file "$PENDING" "$CREDENTIALS"
  chmod 0600 "$PENDING"
  printf 'sentinel\n' >"$CASE/sentinel"
}

# run_full <installer arguments...>: runs the patched installer. Sets OUT and RC
# and checks that the output holds no credential.
run_full() {
  if [ "$PATCHED" -ne 1 ]; then
    OUT="installer copy not patched; not run"
    RC=99
    return
  fi
  OUT=$(PATH=$STUB_STATE/sqlbin:$PATH TMPDIR=$RUN_TMPDIR bash "$SRC/install-backup.sh" "$@" 2>&1)
  RC=$?
  printf '%s\n' "$OUT" >>"$ALL_OUTPUT"
  check "output leaks no credential" no_secrets_in "$OUT"
}

with_credentials() { run_full --credentials "$PENDING" --endpoint "$ENDPOINT"; }
calls_of() { grep -cx "$1" "$STUB_STATE/calls"; }
has_line() { grep -qxF -- "$1" <<<"$OUT"; }
holds_credentials() { cmp -s "$1" <(printf "%s" "$CREDENTIALS"); }

# ---- unit cases -------------------------------------------------------------------

case_endpoint() {
  setup endpoint
  run validate_endpoint "$ENDPOINT"
  check "valid endpoint accepted" eq "$RC" 0
  local bad
  for bad in \
    "http://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com" \
    "https://0123456789abcdef0123456789abcdef.example.com" \
    "https://0123456789ABCDEF0123456789abcdef.r2.cloudflarestorage.com" \
    "https://0123456789abcdef0123456789abcde.r2.cloudflarestorage.com" \
    "$ENDPOINT/" \
    "$ENDPOINT/bucket" \
    "$ENDPOINT
"; do
    run validate_endpoint "$bad"
    check "endpoint rejected: ${bad%%$'\n'*}" test "$RC" -ne 0
  done
}

case_credentials() {
  setup credentials
  local f=$CASE/cred id_line="LITESTREAM_ACCESS_KEY_ID=$KEY_ID" sec_line="LITESTREAM_SECRET_ACCESS_KEY=$SECRET"

  write_file "$f" "$id_line
$sec_line
"
  run read_credentials "$f"
  check "id then secret accepted" eq "$RC" 0
  write_file "$f" "$sec_line
$id_line"
  run read_credentials "$f"
  check "secret then id accepted" eq "$RC" 0

  # Success sets the globals; check from inside the same shell.
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    read_credentials "$f"
    printf '%s %s' "$LITESTREAM_ACCESS_KEY_ID" "$LITESTREAM_SECRET_ACCESS_KEY"
  ) 2>&1)
  check "globals are set" eq "$OUT" "$KEY_ID $SECRET"

  local name content
  local -A bad=(
    [missing]="$id_line
"
    [extra]="$id_line
$sec_line
EXTRA=1
"
    [duplicate]="$id_line
$id_line
"
    [upper_id]="LITESTREAM_ACCESS_KEY_ID=0123456789ABCDEF0123456789abcdef
$sec_line
"
    [short_secret]="$id_line
LITESTREAM_SECRET_ACCESS_KEY=${SECRET:0:63}
"
    [long_id]="LITESTREAM_ACCESS_KEY_ID=${KEY_ID}0
$sec_line
"
    [crlf]="$id_line"$'\r'"
$sec_line"$'\r'"
"
    [space]=" $id_line
$sec_line
"
    [empty]=""
    [blank_line]="$id_line

$sec_line
"
  )
  for name in "${!bad[@]}"; do
    content=${bad[$name]}
    write_file "$f" "$content"
    run_split read_credentials "$f"
    check "credentials rejected: $name" test "$RC" -ne 0
    check "credentials error leaks nothing: $name" no_secrets_in "$ERR"
  done

  write_file "$CASE/valid" "$id_line
$sec_line
"
  ln -s "$CASE/valid" "$CASE/link"
  run_split read_credentials "$CASE/link"
  check "symlinked credentials rejected" test "$RC" -ne 0
  check "symlink error leaks nothing" no_secrets_in "$ERR"
  run_split read_credentials "$CASE/missing"
  check "missing credentials file rejected" test "$RC" -ne 0
}

# take_credentials copies the pending file once; remove_pending_credentials
# removes it only while it is the same regular file.
case_take_credentials() {
  setup take_credentials
  local pending=$CASE/pending
  write_file "$pending" "$CREDENTIALS"
  printf 'sentinel\n' >"$CASE/sentinel"

  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    take_credentials "$pending"
    read_credentials "$WORK/credentials"
    [ "$(stat -c %a "$WORK")" = 700 ] || echo "work dir is not 0700"
    [ "$(stat -c %a "$WORK/credentials")" = 600 ] || echo "copy is not 0600"
    remove_pending_credentials "$pending"
    [ ! -e "$WORK/credentials" ] || echo "copy not shredded"
  ) 2>&1)
  RC=$?
  check "take and remove succeed" eq "$RC" 0
  check "pending file removed" test ! -e "$pending"
  check "reports removed" grep -qxF "$pending: removed" <<<"$OUT"
  check "no complaints" not grep -q "not" <<<"$OUT"
  check "leaks nothing" no_secrets_in "$OUT"

  # A symlink swapped in after the copy is refused and its target kept.
  write_file "$pending" "$CREDENTIALS"
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    take_credentials "$pending"
    rm -f "$pending"
    ln -s "$CASE/sentinel" "$pending"
    remove_pending_credentials "$pending"
  ) 2>&1)
  RC=$?
  check "swapped symlink refused" test "$RC" -ne 0
  check "error says the pending file was not removed" grep -q "not removed" <<<"$OUT"
  check "symlink left in place" is_symlink "$pending"
  check "sentinel unchanged" eq "$(cat "$CASE/sentinel")" sentinel
  rm -f "$pending"

  # A symlink given up front is refused before anything is read.
  ln -s "$CASE/sentinel" "$pending"
  run_split take_credentials "$pending"
  check "symlink up front refused" test "$RC" -ne 0
  check "sentinel still unchanged" eq "$(cat "$CASE/sentinel")" sentinel
  rm -f "$pending"

  # A file replaced while it was copied is refused.
  write_file "$pending" "$CREDENTIALS"
  export STUB_DD_SWAP=$pending
  run_split take_credentials "$pending"
  unset STUB_DD_SWAP
  check "file replaced during the copy refused" test "$RC" -ne 0
  check "replacement error leaks nothing" no_secrets_in "$ERR"

  run_split take_credentials "$CASE/absent"
  check "missing file refused" test "$RC" -ne 0
}

case_write_env() {
  setup write_env
  local dest=$CASE/litestream.env expected
  expected="LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=$ENDPOINT"

  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    LITESTREAM_ACCESS_KEY_ID=$KEY_ID
    LITESTREAM_SECRET_ACCESS_KEY=$SECRET
    LITESTREAM_R2_ENDPOINT=$ENDPOINT
    write_env "$dest" "$OWNER"
    write_env "$dest" "$OWNER"
  ) 2>&1)
  check "first run updates, second is unchanged" eq "$OUT" "$dest: updated
$dest: unchanged"
  check "mode is 600" eq "$(mode "$dest")" 600
  check "content is exactly the three lines" eq "$(cat "$dest")" "$expected"
  check "no temp files left" eq "$(count_files "$CASE" 'litestream.env.*')" 0

  printf 'target' >"$CASE/target"
  ln -s "$CASE/target" "$CASE/linked.env"
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    make_work_dir
    LITESTREAM_ACCESS_KEY_ID=$KEY_ID
    LITESTREAM_SECRET_ACCESS_KEY=$SECRET
    LITESTREAM_R2_ENDPOINT=$ENDPOINT
    write_env "$CASE/linked.env" "$OWNER"
  ) 2>&1)
  RC=$?
  check "symlinked destination refused" test "$RC" -ne 0
  check "symlink target untouched" eq "$(cat "$CASE/target")" target
}

# install_file must stop the run on its own, even when called from an if, where
# bash ignores set -e.
case_install_file_errexit_context() {
  setup errexit
  printf 'new' >"$CASE/source"
  export STUB_FAIL_MV_DEST=$CASE/dest
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    if install_file "$CASE/source" "$CASE/dest" 0644 "$OWNER"; then
      echo "returned success"
    fi
    echo "kept going"
  ) 2>&1)
  RC=$?
  unset STUB_FAIL_MV_DEST
  check "exits non-zero" test "$RC" -ne 0
  check "never prints updated" not grep -q "updated" <<<"$OUT"
  check "does not keep going" not grep -q "kept going" <<<"$OUT"
  check "dest absent" test ! -e "$CASE/dest"
  check "no temp file left" eq "$(count_files "$CASE" 'dest.*')" 0

  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    ensure_dir "$CASE/missing-parent/dir" 0755 "$OWNER" || true
    echo "kept going"
  ) 2>&1)
  RC=$?
  check "ensure_dir failure exits non-zero" test "$RC" -ne 0
  check "ensure_dir failure does not keep going" not grep -q "kept going" <<<"$OUT"
}

case_check_existing_env() {
  setup existing_env
  local f=$CASE/env content
  content="LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=$ENDPOINT
"
  write_file "$f" "$content"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "valid 0600 file accepted" eq "$RC" 0

  chmod 0644 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "mode 0644 rejected" test "$RC" -ne 0
  check "mode error leaks nothing" no_secrets_in "$ERR"
  check "error hints at --credentials" grep -q -- "--credentials" <<<"$ERR"

  chmod 0600 "$f"
  run_split check_existing_env "$f" nobody:nogroup
  check "wrong owner rejected" test "$RC" -ne 0

  ln -s "$f" "$CASE/link"
  run_split check_existing_env "$CASE/link" "$OWNER"
  check "symlink rejected" test "$RC" -ne 0
  check "symlink error leaks nothing" no_secrets_in "$ERR"

  run_split check_existing_env "$CASE/absent" "$OWNER"
  check "missing file rejected" test "$RC" -ne 0

  write_file "$f" "LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "missing endpoint line rejected" test "$RC" -ne 0
  check "content error leaks nothing" no_secrets_in "$ERR"

  write_file "$f" "LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=http://example.com
"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "bad endpoint rejected" test "$RC" -ne 0
  check "endpoint error leaks nothing" no_secrets_in "$ERR"
}

case_install_litestream() {
  setup install_litestream
  make_fixture good file
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL

  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "install succeeds" eq "$RC" 0
  check "reports updated" grep -q "$dest: updated" <<<"$OUT"
  check "binary installed" eq "$(sha256sum "$dest" | cut -d' ' -f1)" "$FIX_BINARY_SHA"
  check "binary is 0755" eq "$(mode "$dest")" 755
  check "curl called once" eq "$(curl_calls)" 1

  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "second call succeeds" eq "$RC" 0
  check "second call reports unchanged" eq "$OUT" "$dest: unchanged"
  check "no new curl call" eq "$(curl_calls)" 1
}

case_install_litestream_bad_tarball_sha() {
  setup bad_tarball_sha
  make_fixture good file
  local dest=$CASE/litestream wrong=0000000000000000000000000000000000000000000000000000000000000000
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$wrong" "$FIX_BINARY_SHA"
  check "tarball mismatch dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"

  printf 'old' >"$dest"
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$wrong" "$FIX_BINARY_SHA"
  check "tarball mismatch dies over an existing file" test "$RC" -ne 0
  check "existing dest untouched" eq "$(cat "$dest")" old
}

case_install_litestream_bad_binary_sha() {
  setup bad_binary_sha
  make_fixture good file
  local dest=$CASE/litestream wrong=0000000000000000000000000000000000000000000000000000000000000000
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$wrong"
  check "binary mismatch dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"
}

case_install_litestream_symlink_member() {
  setup symlink_member
  make_fixture linked symlink
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "symlink member dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"
}

case_install_litestream_symlink_dest() {
  setup symlink_dest
  make_fixture good file
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL
  printf 'target' >"$CASE/target"
  ln -s "$CASE/target" "$dest"
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "symlinked destination refused" test "$RC" -ne 0
  check "symlink target untouched" eq "$(cat "$CASE/target")" target
  check "curl not called" eq "$(curl_calls)" 0
}

case_backup_prepare() {
  setup backup_prepare
  local d=$CASE/data
  mkdir "$d"
  check "is POSIX sh" grep -qx '#!/bin/sh' "$BACKUP_PREPARE"
  check "uses set -eu" grep -qx 'set -eu' "$BACKUP_PREPARE"

  OUT=$(sh "$BACKUP_PREPARE" "$d" 2>&1)
  RC=$?
  check "succeeds without a database" eq "$RC" 0

  printf 'db' >"$d/accounts.sqlite3"
  printf 'wal' >"$d/accounts.sqlite3-wal"
  printf 'sentinel' >"$CASE/sentinel"
  chmod 0600 "$d/accounts.sqlite3" "$d/accounts.sqlite3-wal" "$CASE/sentinel"
  ln -s "$CASE/sentinel" "$d/accounts.sqlite3-shm"
  printf 'other' >"$d/other"
  chmod 0600 "$d/other"
  OUT=$(sh "$BACKUP_PREPARE" "$d" 2>&1)
  RC=$?
  check "succeeds" eq "$RC" 0
  check "database is 0660" eq "$(mode "$d/accounts.sqlite3")" 660
  check "wal is 0660" eq "$(mode "$d/accounts.sqlite3-wal")" 660
  check "symlinked shm target untouched" eq "$(mode "$CASE/sentinel")" 600
  check "other files untouched" eq "$(mode "$d/other")" 600
}

case_shipped_files() {
  setup shipped
  local yml=$HERE/litestream.yml svc=$HERE/litestream.service path_unit=$HERE/litestream.path script=$INSTALL_BACKUP
  check "yml has no access-key-id" not grep -qi "access-key-id" "$yml"
  check "yml has no secret-access-key" not grep -qi "secret-access-key" "$yml"
  check "yml retention" grep -qF "retention: 720h" "$yml"
  check "yml interval" grep -qF "interval: 24h" "$yml"
  check "yml db path" grep -qF "path: /var/lib/emotiona/data/accounts.sqlite3" "$yml"
  check "yml meta-path" grep -qE "^ +meta-path: /var/lib/emotiona-backup/accounts.sqlite3-litestream$" "$yml"
  check "yml monitor-interval is 10s" grep -qE "^ +monitor-interval: 10s( +#.*)?$" "$yml"
  check "yml sync-interval is 10s" grep -qE "^ +sync-interval: 10s( +#.*)?$" "$yml"
  check "yml bucket" grep -qF "bucket: emotiona-backups" "$yml"
  # shellcheck disable=SC2016 # the literal ${VAR} is what the file must hold
  check "yml endpoint" grep -qF 'endpoint: ${LITESTREAM_R2_ENDPOINT}' "$yml"

  local line
  for line in \
    "User=emotiona-backup" \
    "Group=emotiona-backup" \
    "SupplementaryGroups=emotiona" \
    "StateDirectory=emotiona-backup" \
    "StateDirectoryMode=0700" \
    "ConditionPathExists=/var/lib/emotiona/data/accounts.sqlite3" \
    "ExecStartPre=+/usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/setpriv --reuid=emotiona --regid=emotiona --clear-groups /usr/local/lib/emotiona/backup-prepare" \
    "EnvironmentFile=/etc/emotiona/litestream.env" \
    "Restart=always" \
    "RestartSec=5" \
    "MemoryMax=256M" \
    "ReadWritePaths=/var/lib/emotiona/data" \
    "After=network-online.target emotiona.service" \
    "NoNewPrivileges=yes" \
    "ProtectSystem=strict"; do
    check "unit line: $line" grep -qxF "$line" "$svc"
  done
  check "unit does not run as emotiona" not grep -qx "User=emotiona" "$svc"
  check "prepare step clears the environment first" grep -q '^ExecStartPre=+/usr/bin/env -i ' "$svc"
  check "unit exec" grep -qE "^ExecStart=/usr/local/bin/litestream .*/etc/emotiona/litestream.yml" "$svc"

  check "path unit description" grep -qE "^Description=." "$path_unit"
  check "path unit watches the database" grep -qxF "PathExists=/var/lib/emotiona/data/accounts.sqlite3" "$path_unit"
  check "path unit starts the service" grep -qxF "Unit=litestream.service" "$path_unit"
  check "path unit is wanted at boot" grep -qxF "WantedBy=multi-user.target" "$path_unit"

  check "installer keeps DESTDIR empty" grep -qx 'DESTDIR=""' "$script"
  check "installer owner is root" grep -qx 'ROOT_OWNER=root:root' "$script"
  check "installer backup owner" grep -qx 'BACKUP_OWNER=emotiona-backup:emotiona-backup' "$script"
  check "installer checks the real sqlite3" grep -qx 'SQLITE3_CMD=sqlite3' "$script"
  check "installer does not source install.sh" not grep -qE '^[^#]*source .*install\.sh' "$script"

  local hex_re='^[0-9a-f]{64}$' tar_sha bin_sha version url
  tar_sha=$(sed -n 's/^LITESTREAM_TARBALL_SHA256=//p' "$script")
  bin_sha=$(sed -n 's/^LITESTREAM_BINARY_SHA256=//p' "$script")
  version=$(sed -n 's/^LITESTREAM_VERSION=//p' "$script")
  url=$(sed -n 's/^LITESTREAM_URL=//p' "$script")
  check "tarball sha is 64 hex" grep -qE "$hex_re" <<<"$tar_sha"
  check "binary sha is 64 hex" grep -qE "$hex_re" <<<"$bin_sha"
  check "version is set" test -n "$version"
  check "url contains the version" grep -qF "v$version/litestream-$version-" <<<"$url"
}

# The prepare step runs as emotiona; the R2 credentials must not reach it.
case_unit_credential_isolation() {
  setup unit_isolation
  local svc=$HERE/litestream.service stub=$CASE/setpriv line i out
  local -a words control
  # Stands in for setpriv: skips its --options and prints the environment
  # instead of running the target.
  cat >"$stub" <<'STUB'
#!/bin/sh
while [ "$#" -gt 0 ]; do
  case "$1" in
    --*) shift ;;
    *) break ;;
  esac
done
exec /usr/bin/env
STUB
  chmod +x "$stub"
  line=$(sed -n 's/^ExecStartPre=+//p' "$svc")
  read -ra words <<<"$line"
  control=()
  for i in "${!words[@]}"; do
    if [ "${words[$i]}" = /usr/bin/setpriv ]; then
      words[i]=$stub
      control=("$stub" "${words[@]:i+1}")
    fi
  done
  check "the step runs setpriv" test "${#control[@]}" -gt 0

  out=$(
    export LITESTREAM_ACCESS_KEY_ID=dummy-id LITESTREAM_SECRET_ACCESS_KEY=dummy-secret \
      LITESTREAM_R2_ENDPOINT=https://dummy.invalid AWS_ACCESS_KEY_ID=dummy-aws
    "${words[@]}" 2>&1
  )
  check "the step's command ran" test -n "$out"
  check "no LITESTREAM_ or AWS_ variable reaches the step" not grep -qE '^(LITESTREAM_|AWS_)' <<<"$out"

  out=$(
    export LITESTREAM_ACCESS_KEY_ID=dummy-id LITESTREAM_SECRET_ACCESS_KEY=dummy-secret \
      LITESTREAM_R2_ENDPOINT=https://dummy.invalid AWS_ACCESS_KEY_ID=dummy-aws
    "${control[@]}" 2>&1
  )
  check "control: without env -i the stub prints the credentials" grep -q '^LITESTREAM_SECRET_ACCESS_KEY=' <<<"$out"
  check "control: and the AWS variable" grep -q '^AWS_ACCESS_KEY_ID=' <<<"$out"
}

case_main_arguments() {
  setup main_arguments
  run main --credentials "$CASE/x"
  check "--credentials alone fails" test "$RC" -ne 0
  run main --endpoint "$ENDPOINT"
  check "--endpoint alone fails" test "$RC" -ne 0
  run main --bogus
  check "unknown flag exits 2" eq "$RC" 2
  check "unknown flag prints usage" grep -q "usage" <<<"$OUT"
  run main stray
  check "stray argument exits 2" eq "$RC" 2
}

# ---- full-run cases -------------------------------------------------------------

case_full_first_install_and_rerun() {
  setup_full first_install
  with_credentials
  check "first run succeeds" eq "$RC" 0
  check "ends with done" eq "$(tail -n 1 <<<"$OUT")" "done"
  check "creates the backup user" has_line "user emotiona-backup: updated"
  check "useradd arguments" grep -qxF -- "--system --user-group --no-create-home --home-dir /var/lib/emotiona-backup --shell /usr/sbin/nologin emotiona-backup" "$STUB_STATE/useradd"
  check "env file updated" has_line "$ENV_FILE: updated"
  check "env file is 0600" eq "$(mode "$ENV_FILE")" 600
  check "env file content" eq "$(cat "$ENV_FILE")" "LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=$ENDPOINT"
  check "config dir is 0755" eq "$(mode "$ETC")" 755
  check "lib dir is 0755" eq "$(mode "$LIBDIR")" 755
  check "binary installed" eq "$(sha256sum "$BIN" | cut -d' ' -f1)" "$FIX_BINARY_SHA"
  check "binary is 0755" eq "$(mode "$BIN")" 755
  check "config installed" cmp -s "$SRC/litestream.yml" "$ETC/litestream.yml"
  check "config is 0644" eq "$(mode "$ETC/litestream.yml")" 644
  check "service unit installed" cmp -s "$SRC/litestream.service" "$UNITS/litestream.service"
  check "service unit is 0644" eq "$(mode "$UNITS/litestream.service")" 644
  check "path unit installed" cmp -s "$SRC/litestream.path" "$UNITS/litestream.path"
  check "path unit is 0644" eq "$(mode "$UNITS/litestream.path")" 644
  check "backup-prepare installed" cmp -s "$SRC/backup-prepare.sh" "$LIBDIR/backup-prepare"
  check "backup-prepare is 0755" eq "$(mode "$LIBDIR/backup-prepare")" 755
  check "restore-backup installed" cmp -s "$SRC/restore-backup.sh" "$LIBDIR/restore-backup"
  check "restore-backup is 0755" eq "$(mode "$LIBDIR/restore-backup")" 755
  check "pending credentials removed" test ! -e "$PENDING"
  check "reports the pending file removed" has_line "$PENDING: removed"
  check "daemon reloaded" eq "$(calls_of daemon-reload)" 1
  check "path unit enabled" eq "$(calls_of "enable litestream.path")" 1
  check "service enabled" eq "$(calls_of "enable litestream.service")" 1
  check "path unit restarted for the new units" eq "$(calls_of "restart litestream.path")" 1
  check "reports the path unit restarted" has_line "litestream.path: restarted"
  check "path unit left active" test -f "$STUB_STATE/active-litestream.path"
  check "path unit verified" grep -qx "is-active --quiet litestream.path" "$STUB_STATE/calls"
  check "path unit handled after the service restart" eq \
    "$(grep -x -e "restart litestream.service" -e "is-active --quiet litestream.path" "$STUB_STATE/calls" | tail -n 1)" \
    "is-active --quiet litestream.path"
  check "service restarted" eq "$(calls_of "restart litestream.service")" 1
  check "reports restarted" has_line "litestream.service: restarted"
  check "service verified" grep -qx "is-active --quiet litestream.service" "$STUB_STATE/calls"
  check "curl called once" eq "$(curl_calls)" 1
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0

  local unexpected
  run_full
  check "re-run succeeds" eq "$RC" 0
  unexpected=$(grep -v -e ': unchanged$' -e '^done$' <<<"$OUT")
  check "re-run reports only unchanged: $unexpected" eq "$unexpected" ""
  check "re-run downloads nothing" eq "$(curl_calls)" 1
  check "re-run does not restart" eq "$(calls_of "restart litestream.service")" 1
  check "re-run does not reload" eq "$(calls_of daemon-reload)" 1
  check "re-run does not restart the path unit" eq "$(calls_of "restart litestream.path")" 1
  check "re-run reports the path unit unchanged" has_line "litestream.path: unchanged"
  check "TMPDIR still empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0
}

case_full_mv_failure() {
  setup_full mv_failure
  export STUB_FAIL_MV_DEST=$ENV_FILE
  with_credentials
  unset STUB_FAIL_MV_DEST
  check "fails" test "$RC" -ne 0
  check "never reports the env file updated" not grep -qF "$ENV_FILE: updated" <<<"$OUT"
  check "env file absent" test ! -e "$ENV_FILE"
  check "no temp file next to the env file" eq "$(count_files "$ETC" 'litestream.env.*')" 0
  check "pending credentials kept" holds_credentials "$PENDING"
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0

  # The same for a later item: the unit.
  export STUB_FAIL_MV_DEST=$UNITS/litestream.service
  with_credentials
  unset STUB_FAIL_MV_DEST
  check "unit failure fails" test "$RC" -ne 0
  check "never reports the unit updated" not grep -qF "$UNITS/litestream.service: updated" <<<"$OUT"
  check "pending credentials still kept" holds_credentials "$PENDING"
  check "no restart attempted" eq "$(calls_of "restart litestream.service")" 0
}

case_full_symlink_swap() {
  setup_full symlink_swap
  export STUB_SWAP_PENDING=$PENDING STUB_SWAP_TARGET=$CASE/sentinel
  with_credentials
  unset STUB_SWAP_PENDING STUB_SWAP_TARGET
  check "fails" test "$RC" -ne 0
  check "says the pending file was not removed" grep -q "not removed" <<<"$OUT"
  check "does not print done" not has_line "done"
  check "symlink left in place" is_symlink "$PENDING"
  check "sentinel unchanged" eq "$(cat "$CASE/sentinel")" sentinel
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0
}

case_full_symlink_credentials() {
  setup_full symlink_credentials
  write_file "$CASE/real.env" "$CREDENTIALS"
  rm -f "$PENDING"
  ln -s "$CASE/real.env" "$PENDING"
  with_credentials
  check "symlink refused" test "$RC" -ne 0
  check "no env file written" test ! -e "$ENV_FILE"
  check "symlink kept" is_symlink "$PENDING"
  check "target kept" holds_credentials "$CASE/real.env"

  # A file replaced while it is copied is refused too.
  rm -f "$PENDING"
  write_file "$PENDING" "$CREDENTIALS"
  export STUB_DD_SWAP=$PENDING
  with_credentials
  unset STUB_DD_SWAP
  check "replaced file refused" test "$RC" -ne 0
  check "no env file written after the swap" test ! -e "$ENV_FILE"
  check "replacement kept" eq "$(cat "$PENDING")" other
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0
}

case_full_interrupted_rotation() {
  setup_full interrupted_rotation
  # A service that has been running since long before this rotation.
  touch "$STUB_STATE/active-litestream.service"
  echo "@1" >"$STUB_STATE/start-litestream.service"

  export STUB_FAIL=restart:litestream.service
  with_credentials
  unset STUB_FAIL
  check "failed restart fails the run" test "$RC" -ne 0
  check "pending credentials kept" holds_credentials "$PENDING"
  check "env file written" test -f "$ENV_FILE"
  check "does not print done" not has_line "done"

  run_full
  check "retry without credentials succeeds" eq "$RC" 0
  check "retry restarts" has_line "litestream.service: restarted"
  check "restart attempted twice in all" eq "$(calls_of "restart litestream.service")" 2
  check "pending file untouched by the retry" test -e "$PENDING"
}

case_full_failed_restart() {
  setup_full failed_restart
  export STUB_FAIL=restart:litestream.service
  with_credentials
  unset STUB_FAIL
  check "fails" test "$RC" -ne 0
  check "pending credentials kept" holds_credentials "$PENDING"
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0

  # Restart succeeds but the service is not active afterwards.
  export STUB_FAIL=is-active:litestream.service
  with_credentials
  unset STUB_FAIL
  check "inactive service fails" test "$RC" -ne 0
  check "pending credentials still kept" holds_credentials "$PENDING"
}

case_full_no_temp_leftovers() {
  setup_full no_temp_leftovers
  mkdir -p "$ETC"
  chmod 0755 "$ETC"
  ln -s "$CASE/sentinel" "$ENV_FILE"
  with_credentials
  check "symlinked env file refused" test "$RC" -ne 0
  check "sentinel unchanged" eq "$(cat "$CASE/sentinel")" sentinel
  check "TMPDIR left empty" eq "$(count_files "$RUN_TMPDIR" '*')" 0
  check "no temp next to the env file" eq "$(count_files "$ETC" 'litestream.env.*')" 0
  check "pending credentials kept" test -f "$PENDING"
  rm -f "$ENV_FILE"

  ln -s "$CASE/sentinel" "$ETC/litestream.yml"
  with_credentials
  check "symlinked config refused" test "$RC" -ne 0
  check "sentinel still unchanged" eq "$(cat "$CASE/sentinel")" sentinel
  check "TMPDIR empty after the config refusal" eq "$(count_files "$RUN_TMPDIR" '*')" 0
  check "no temp next to the config" eq "$(count_files "$ETC" 'litestream.yml.*')" 0
  check "no temp next to the binary" eq "$(count_files "$ROOT/usr/local/bin" 'litestream.*')" 0
}

case_full_no_database() {
  setup_full no_database
  rm -f "$DB"
  with_credentials
  check "succeeds" eq "$RC" 0
  check "path unit active" test -f "$STUB_STATE/active-litestream.path"
  check "path unit verified" grep -qx "is-active --quiet litestream.path" "$STUB_STATE/calls"
  check "service not started" eq "$(calls_of "start litestream.service")" 0
  check "service not restarted" eq "$(calls_of "restart litestream.service")" 0
  check "prints the waiting message" has_line "litestream.service: waiting for $DB"
  check "pending credentials removed" test ! -e "$PENDING"
  check "ends with done" eq "$(tail -n 1 <<<"$OUT")" "done"

  rm -f "$STUB_STATE/active-litestream.path"
  export STUB_FAIL=start:litestream.path
  run_full
  unset STUB_FAIL
  check "path unit start failure fails" test "$RC" -ne 0
}

case_full_path_unit() {
  setup_full path_unit
  with_credentials
  check "first install succeeds" eq "$RC" 0

  # A changed path unit is restarted so the running unit picks it up.
  printf '# local edit\n' >>"$UNITS/litestream.path"
  run_full
  check "re-run with a changed path unit succeeds" eq "$RC" 0
  check "reinstalls the path unit" has_line "$UNITS/litestream.path: updated"
  check "restarts the path unit" eq "$(calls_of "restart litestream.path")" 2
  check "reports the path unit restarted" has_line "litestream.path: restarted"

  # With the database present, an inactive path unit is started and verified.
  rm -f "$STUB_STATE/active-litestream.path"
  run_full
  check "inactive path unit run succeeds" eq "$RC" 0
  check "starts the path unit" eq "$(calls_of "start litestream.path")" 1
  check "reports the path unit started" has_line "litestream.path: started"
  check "path unit active again" test -f "$STUB_STATE/active-litestream.path"

  # A path unit that fails to start fails the run and keeps the credentials.
  rm -f "$STUB_STATE/active-litestream.path"
  write_file "$PENDING" "$CREDENTIALS"
  export STUB_FAIL=start:litestream.path
  with_credentials
  unset STUB_FAIL
  check "path unit start failure fails" test "$RC" -ne 0
  check "pending credentials kept" holds_credentials "$PENDING"
  check "does not print done" not has_line "done"
}

case_full_state_dir() {
  setup_full state_dir
  check "fixture starts without the state dir" test ! -e "$STATE_DIR"
  with_credentials
  check "fresh install succeeds" eq "$RC" 0
  check "state dir created" test -d "$STATE_DIR"
  check "state dir is 0700" eq "$(mode "$STATE_DIR")" 700
  check "state dir owner" eq "$(stat -c %U:%G "$STATE_DIR")" "$OWNER"
  check "reports the state dir updated" has_line "$STATE_DIR: updated"

  chmod 0755 "$STATE_DIR"
  run_full
  check "re-run succeeds" eq "$RC" 0
  check "wrong mode fixed" eq "$(mode "$STATE_DIR")" 700
  check "reports the fix" has_line "$STATE_DIR: updated"
  run_full
  check "correct dir is unchanged" has_line "$STATE_DIR: unchanged"

  rm -rf "$STATE_DIR"
  mkdir "$CASE/elsewhere"
  chmod 0755 "$CASE/elsewhere"
  ln -s "$CASE/elsewhere" "$STATE_DIR"
  write_file "$PENDING" "$CREDENTIALS"
  with_credentials
  check "symlinked state dir refused" test "$RC" -ne 0
  check "symlink target untouched" eq "$(mode "$CASE/elsewhere")" 755
  check "pending credentials kept" holds_credentials "$PENDING"

  rm -f "$STATE_DIR"
  printf 'x' >"$STATE_DIR"
  with_credentials
  check "a regular file in place of the state dir refused" test "$RC" -ne 0
  check "the file is left alone" eq "$(cat "$STATE_DIR")" x
  check "pending credentials still kept" holds_credentials "$PENDING"
}

case_full_sqlite3() {
  setup_full sqlite3_present
  with_credentials
  check "present: succeeds" eq "$RC" 0
  check "present: reports unchanged" has_line "sqlite3: unchanged"
  check "present: apt-get not called" test ! -e "$STUB_STATE/apt-get"

  setup_full sqlite3_missing
  rm -f "$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
  with_credentials
  check "missing: succeeds" eq "$RC" 0
  check "missing: reports installed" has_line "sqlite3: installed"
  check "missing: apt-get updates, then installs only sqlite3, non-interactively" eq \
    "$(cat "$STUB_STATE/apt-get")" "noninteractive update -q
noninteractive install -y --no-install-recommends sqlite3"
  check "missing: credentials removed" test ! -e "$PENDING"

  setup_full sqlite3_apt_fails
  rm -f "$STUB_STATE/sqlbin/$SQLITE3_FIXTURE"
  export STUB_APT_FAIL=1
  with_credentials
  unset STUB_APT_FAIL
  check "apt-get failure fails the run" test "$RC" -ne 0
  check "apt-get was tried" test -s "$STUB_STATE/apt-get"
  check "does not print done" not has_line "done"
  check "pending credentials kept" holds_credentials "$PENDING"
  check "nothing installed yet" test ! -e "$ENV_FILE"
  with_credentials
  check "repeat succeeds once apt-get works" eq "$RC" 0
  check "repeat removes the credentials" test ! -e "$PENDING"
}

# A reload that failed in an earlier run is not skipped because the files are
# now unchanged.
case_full_reload_retry() {
  setup_full reload_retry
  export STUB_FAIL=daemon-reload:daemon-reload
  with_credentials
  unset STUB_FAIL
  check "failed reload fails the run" test "$RC" -ne 0
  check "pending credentials kept" holds_credentials "$PENDING"
  check "does not print done" not has_line "done"
  check "service not restarted" eq "$(calls_of "restart litestream.service")" 0

  with_credentials
  check "retry succeeds" eq "$RC" 0
  check "retry reloads again" eq "$(calls_of daemon-reload)" 2
  check "retry reports the unit files unchanged" has_line "$UNITS/litestream.service: unchanged"
  check "retry restarts the path unit" eq "$(calls_of "restart litestream.path")" 1
  check "retry restarts the service" eq "$(calls_of "restart litestream.service")" 1
  check "retry removes the credentials" test ! -e "$PENDING"

  run_full
  check "plain re-run succeeds" eq "$RC" 0
  check "plain re-run does not reload" eq "$(calls_of daemon-reload)" 2
  check "plain re-run does not restart the path unit" eq "$(calls_of "restart litestream.path")" 1
  check "plain re-run does not restart the service" eq "$(calls_of "restart litestream.service")" 1

  # systemd reports an unloaded change although every file is unchanged.
  touch "$UNITS/litestream.service"
  run_full
  check "reported change succeeds" eq "$RC" 0
  check "reported change reloads" eq "$(calls_of daemon-reload)" 3
  check "reported change restarts the path unit" eq "$(calls_of "restart litestream.path")" 2
  check "reported change restarts the service" eq "$(calls_of "restart litestream.service")" 2

  # A changed config, backup-prepare or restore-backup restarts without a reload.
  local f restarts=2
  for f in "$ETC/litestream.yml" "$LIBDIR/backup-prepare" "$LIBDIR/restore-backup"; do
    printf '# local edit\n' >>"$f"
    run_full
    restarts=$((restarts + 1))
    check "reinstalls $f" has_line "$f: updated"
    check "restart after a change to $f" eq "$(calls_of "restart litestream.service")" "$restarts"
  done
  check "no reload for file changes" eq "$(calls_of daemon-reload)" 3

  export STUB_FAIL=show:NeedDaemonReload
  run_full
  unset STUB_FAIL
  check "a failing NeedDaemonReload query fails the run" test "$RC" -ne 0
  check "the failure is named" grep -q "NeedDaemonReload" <<<"$OUT"
}

# Runs last: every full run above appended its output.
case_no_secret_in_any_output() {
  setup no_secret_output
  check "some full runs were recorded" test -s "$ALL_OUTPUT"
  check "no credential in any full-run output" not grep -qE "$KEY_ID|$SECRET" "$ALL_OUTPUT"
}

# ---- run ----------------------------------------------------------------------

case_dev_install() {
  setup_full dev_install
  local dev_data=$ROOT/var/lib/emotiona-dev/data
  local dev_etc=$ROOT/etc/emotiona-dev
  local dev_lib=$ROOT/usr/local/lib/emotiona-dev
  mkdir -p "$dev_data"
  touch "$dev_data/accounts.sqlite3"
  cp "$SRC/litestream.yml" "$SRC/litestream-dev.yml"
  run_full --instance dev --credentials "$PENDING" --endpoint "$ENDPOINT"
  check "prod config rejected for dev" eq "$RC" 1
  check "rejection names the forbidden bucket" grep -q 'must never name emotiona-backups' <<<"$OUT"
  check "no mutations on rejection" test ! -s "$STUB_STATE/calls"
  check "credentials kept on rejection" test -f "$PENDING"

  cp "$HERE/litestream-dev.yml" "$SRC/litestream-dev.yml"
  run_full --instance dev --credentials "$PENDING" --endpoint "$ENDPOINT"
  check "dev install succeeded: $OUT" eq "$RC" 0
  check "dev env protected" eq "$(mode "$dev_etc/litestream.env")" 600
  check "pending credentials removed" test ! -e "$PENDING"
  check "dev state protected" eq "$(mode "$ROOT/var/lib/emotiona-dev-backup")" 700
  check "dev config targets dev bucket" grep -qx '      bucket: emotiona-dev-backups' "$dev_etc/litestream.yml"
  check "dev monitor interval" grep -q 'monitor-interval: 60s' "$dev_etc/litestream.yml"
  check "dev sync interval" grep -q 'sync-interval: 60s' "$dev_etc/litestream.yml"
  check "dev retention" grep -q 'retention: 168h' "$dev_etc/litestream.yml"
  check "dev backup identity" grep -qx 'User=emotiona-dev-backup' "$UNITS/litestream-dev.service"
  check "dev supplementary group" grep -qx 'SupplementaryGroups=emotiona-dev' "$UNITS/litestream-dev.service"
  check "dev memory cap" grep -qx 'MemoryMax=256M' "$UNITS/litestream-dev.service"
  check "dev path activates dev service" grep -qx 'Unit=litestream-dev.service' "$UNITS/litestream-dev.path"
  check "dev prepare gets dev data path" grep -q '/backup-prepare /var/lib/emotiona-dev/data$' "$UNITS/litestream-dev.service"
  check "dev restore helper installed" test -x "$dev_lib/restore-backup"
  check "dev prepare helper installed" test -x "$dev_lib/backup-prepare"
  check "prod env untouched" test ! -e "$ENV_FILE"
  check "prod units untouched" not grep -Eq 'litestream\.(service|path)' "$STUB_STATE/calls"

  run_full --instance dev
  check "dev reinstall reuses env: $OUT" eq "$RC" 0
  check "dev service unchanged" grep -qx 'litestream-dev.service: unchanged' <<<"$OUT"
}

CASES=(
  case_dev_install
  case_endpoint
  case_credentials
  case_take_credentials
  case_write_env
  case_install_file_errexit_context
  case_check_existing_env
  case_install_litestream
  case_install_litestream_bad_tarball_sha
  case_install_litestream_bad_binary_sha
  case_install_litestream_symlink_member
  case_install_litestream_symlink_dest
  case_backup_prepare
  case_shipped_files
  case_unit_credential_isolation
  case_main_arguments
  case_full_first_install_and_rerun
  case_full_mv_failure
  case_full_symlink_swap
  case_full_symlink_credentials
  case_full_interrupted_rotation
  case_full_failed_restart
  case_full_no_temp_leftovers
  case_full_no_database
  case_full_path_unit
  case_full_state_dir
  case_full_sqlite3
  case_full_reload_retry
  case_no_secret_in_any_output
)

for name in "${CASES[@]}"; do
  CASE_FAILS=0
  "$name"
  if [ "$CASE_FAILS" -eq 0 ]; then
    echo "PASS $name"
  else
    echo "FAIL $name ($CASE_FAILS checks)"
    FAILED_CASES=$((FAILED_CASES + 1))
  fi
done

if [ "$FAILED_CASES" -ne 0 ]; then
  echo "$FAILED_CASES of ${#CASES[@]} cases failed"
  exit 1
fi
echo "all ${#CASES[@]} cases passed"

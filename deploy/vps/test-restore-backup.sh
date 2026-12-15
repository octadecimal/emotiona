#!/usr/bin/env bash
# Tests for restore-backup.sh.
#
# Needs bash, python3, flock and GNU coreutils. Runs as a normal user with stub
# id, systemctl, systemd-run, litestream and chown, so it needs no root,
# systemd or network. Uses the real sqlite3 CLI when it is installed and a
# python3 stand-in otherwise.
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RESTORE=$HERE/restore-backup.sh

TMP=$(mktemp -d)
FAILED_CASES=0
CASE_FAILS=0

stop_holders() {
  local pid_file
  for pid_file in "$TMP"/*/lock-holder.pid; do
    [ -f "$pid_file" ] || continue
    kill "$(cat "$pid_file")" 2>/dev/null || true
    rm -f "$pid_file"
  done
}

cleanup() {
  stop_holders
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---- stubs --------------------------------------------------------------------

mkdir "$TMP/bin"

cat >"$TMP/bin/id" <<'STUB'
#!/usr/bin/env bash
if [ "$*" = "-u" ]; then
  echo "${STUB_UID:-0}"
  exit 0
fi
exec /usr/bin/id "$@"
STUB

# Units are active while $STUB_STATE/units/<unit> exists.
cat >"$TMP/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
verb=$1
unit=${!#}
echo "$verb $unit" >>"$STUB_STATE/calls"
case "$verb" in
  is-active)
    if [ -e "$STUB_STATE/units/$unit" ]; then
      [ "$2" = --quiet ] || echo active
      exit 0
    fi
    [ "$2" = --quiet ] || echo inactive
    exit 3
    ;;
  stop)
    if [ "${STUB_FAIL_STOP:-}" = "$unit" ]; then exit 1; fi
    if [ "${STUB_STILL_ACTIVE:-}" = "$unit" ]; then exit 0; fi
    rm -f "$STUB_STATE/units/$unit"
    ;;
  start)
    if [ "${STUB_FAIL_START:-}" = "$unit" ]; then exit 1; fi
    touch "$STUB_STATE/units/$unit"
    ;;
  *) exit 2 ;;
esac
STUB

# Runs the trailing command directly; records the -p properties.
cat >"$TMP/bin/systemd-run" <<'STUB'
#!/usr/bin/env bash
while [ "$#" -gt 0 ]; do
  case "$1" in
    --quiet | --pipe | --wait | --collect) shift ;;
    -p)
      echo "$2" >>"$STUB_STATE/systemd-run"
      shift 2
      ;;
    *) break ;;
  esac
done
exec "$@"
STUB

# litestream restore ... -o X: copies $STUB_FIXTURE to X, refusing an existing X.
cat >"$TMP/bin/litestream" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_STATE/litestream"
[ "$1" = restore ] || exit 2
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = -o ]; then
    out=$2
    shift
  fi
  shift
done
[ -n "$out" ] || exit 2
if [ -e "$out" ]; then
  echo "output file already exists: $out" >&2
  exit 1
fi
cp "$STUB_FIXTURE" "$out"
STUB

cat >"$TMP/bin/chown" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_STATE/chown"
STUB

# Fails a rename of the staged candidate when STUB_FAIL_MV_T is set.
cat >"$TMP/bin/mv" <<'STUB'
#!/usr/bin/env bash
if [ -n "${STUB_FAIL_MV_T:-}" ] && [ "$1" = -T ]; then
  for arg in "$@"; do
    case "$arg" in */.restore.*) exit 1 ;; esac
  done
fi
exec /usr/bin/mv "$@"
STUB

if ! command -v sqlite3 >/dev/null 2>&1; then
  cat >"$TMP/bin/sqlite3" <<'STUB'
#!/usr/bin/env bash
# Minimal stand-in for: sqlite3 [-readonly] <db or file: URI> <sql>
[ "$1" = -readonly ] && shift
exec python3 -I -c '
import sqlite3
import sys

db, sql = sys.argv[1:3]
uri = db if db.startswith("file:") else "file:" + db + "?mode=ro"
try:
    con = sqlite3.connect(uri, uri=True)
    rows = con.execute(sql).fetchall()
except sqlite3.Error as exc:
    print("Error: %s" % exc, file=sys.stderr)
    sys.exit(1)
for row in rows:
    print("|".join("" if v is None else str(v) for v in row))
' "$@"
STUB
fi
chmod +x "$TMP/bin"/*
export PATH="$TMP/bin:$PATH"

# ---- fixtures -----------------------------------------------------------------

# make_db <path> <tag>: an accounts database with two accounts.
make_db() {
  python3 -I - "$1" "$2" <<'PY'
import sqlite3
import sys

path, tag = sys.argv[1:3]
con = sqlite3.connect(path)
con.execute(
    "CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT NOT NULL,"
    " password_hash TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL,"
    " created_at TEXT NOT NULL)"
)
con.execute(
    "INSERT INTO accounts VALUES (1, ?, ?, 'admin', 0, '2026-01-01T00:00:00Z')",
    ("alice-" + tag, "$argon2id$v=19$m=19456,t=2,p=1$SECRETHASHONE" + tag),
)
con.execute(
    "INSERT INTO accounts VALUES (2, ?, ?, 'member', 1, '2026-01-02T00:00:00Z')",
    ("bob-" + tag, "$argon2id$v=19$m=19456,t=2,p=1$SECRETHASHTWO" + tag),
)
con.commit()
con.close()
PY
}

FIXTURE=$TMP/fixture.sqlite3
make_db "$FIXTURE" new
printf 'this is not a sqlite database at all, just some bytes\n%.0s' $(seq 1 100) >"$TMP/corrupt.sqlite3"
python3 -I -c 'import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute("CREATE TABLE other (x)"); c.commit()' "$TMP/noaccounts.sqlite3"

# ---- case plumbing ------------------------------------------------------------

setup() {
  stop_holders
  CASE=$TMP/$1
  rm -rf "$CASE"
  mkdir -p "$CASE/state/units" "$CASE/data" "$CASE/backup" "$CASE/proc" "$CASE/etc"
  STUB_STATE=$CASE/state
  STUB_FIXTURE=$FIXTURE
  EMOTIONA_DATA_DIR=$CASE/data
  EMOTIONA_BACKUP_STATE=$CASE/backup
  EMOTIONA_LOCK_FILE=$CASE/lock
  EMOTIONA_PROC_ROOT=$CASE/proc
  LITESTREAM_CONFIG=$CASE/etc/litestream.yml
  LITESTREAM_ENV=$CASE/etc/litestream.env
  LITESTREAM_BIN=$TMP/bin/litestream
  export STUB_STATE STUB_FIXTURE EMOTIONA_DATA_DIR EMOTIONA_BACKUP_STATE EMOTIONA_LOCK_FILE \
    EMOTIONA_PROC_ROOT LITESTREAM_CONFIG LITESTREAM_ENV LITESTREAM_BIN
  unset EMOTIONA_USER BACKUP_USER STUB_FAIL_STOP STUB_STILL_ACTIVE STUB_FAIL_START STUB_FAIL_MV_T STUB_UID
  : >"$STUB_STATE/calls"
  touch "$STUB_STATE/units/litestream.service" "$STUB_STATE/units/litestream.path" \
    "$STUB_STATE/units/emotiona.service"
}

# live_db: an old database, -wal, -shm and Litestream metadata dir in place.
live_db() {
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" old
  printf 'old wal bytes\n' >"$EMOTIONA_DATA_DIR/accounts.sqlite3-wal"
  printf 'old shm bytes\n' >"$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  mkdir "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  printf 'meta\n' >"$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream/position"
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  cp -a "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream" "$CASE/meta-before"
}

# run_restore <args...>: sets OUT, ERR, RC.
run_restore() {
  OUT=$(bash "$RESTORE" "$@" 2>"$CASE/stderr")
  RC=$?
  ERR=$(cat "$CASE/stderr")
}

# candidate: runs a preview and sets CAND to the restored file.
candidate() {
  run_restore preview
  CAND=$(sed -n 's/^restored: //p' <<<"$OUT")
  : >"$STUB_STATE/calls"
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
calls() { tr '\n' ';' <"$STUB_STATE/calls"; }
no_calls_matching() { ! grep -q "$1" "$STUB_STATE/calls"; }
replaced_dirs() { find "$EMOTIONA_BACKUP_STATE/replaced" -mindepth 1 -maxdepth 1 2>/dev/null; }
nothing_moved() {
  diff -r "$CASE/data-before" "$EMOTIONA_DATA_DIR" >/dev/null &&
    diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream" >/dev/null &&
    [ -z "$(replaced_dirs)" ]
}
no_tmp_left() { [ -z "$(find "$EMOTIONA_DATA_DIR" -name '.restore.*')" ]; }
unit_active() { [ -e "$STUB_STATE/units/$1" ]; }

ACCOUNT_LINES="alice-new|admin|0
bob-new|member|1
accounts: 2"

# ---- preview cases ------------------------------------------------------------

case_preview_happy_path() {
  setup preview
  run_restore preview --timestamp 2026-12-01T10:20:30Z
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  local path dir
  path=$(sed -n 's/^restored: //p' <<<"$OUT")
  dir=${path%/accounts.sqlite3}
  check "restored into a stamped dir ($path)" \
    grep -Eq "^$EMOTIONA_BACKUP_STATE/restore/[0-9]{8}T[0-9]{6}Z/accounts\.sqlite3\$" <<<"$path"
  check "restored file exists" test -f "$path"
  check "restored file is the fixture" cmp -s "$path" "$FIXTURE"
  check "stamped dir mode 700" eq "$(stat -c %a "$dir" 2>/dev/null)" 700
  check "restore dir mode 700" eq "$(stat -c %a "$EMOTIONA_BACKUP_STATE/restore")" 700
  check "output lists accounts and count" eq "$(sed 1d <<<"$OUT")" "$ACCOUNT_LINES"
  check "no password hashes printed" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "stamped dir chowned to emotiona-backup" grep -qx "emotiona-backup:emotiona-backup $dir" "$STUB_STATE/chown"
  check "restore dir chowned to emotiona-backup" \
    grep -qx "emotiona-backup:emotiona-backup $EMOTIONA_BACKUP_STATE/restore" "$STUB_STATE/chown"
  check "litestream args" eq "$(cat "$STUB_STATE/litestream")" \
    "restore -config $LITESTREAM_CONFIG -timestamp 2026-12-01T10:20:30Z -o $path $EMOTIONA_DATA_DIR/accounts.sqlite3"
  check "runs as emotiona-backup with credentials" eq "$(tr '\n' ' ' <"$STUB_STATE/systemd-run")" \
    "User=emotiona-backup Group=emotiona-backup SupplementaryGroups=emotiona UMask=0077 EnvironmentFile=$LITESTREAM_ENV "
  check "no services touched" eq "$(calls)" ""

  sleep 1.1
  run_restore preview --txid 00000000000000ab
  check "txid preview exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "txid passed through" grep -q -- "-txid 00000000000000ab -o" "$STUB_STATE/litestream"
  check "second preview uses a new dir" eq "$(find "$EMOTIONA_BACKUP_STATE/restore" -mindepth 1 -maxdepth 1 | wc -l)" 2
}

case_preview_bad_arguments() {
  setup preview-args
  local -a bad
  local args
  for args in "--timestamp 2026-12-01" "--timestamp 2026-12-01T10:20:30" "--timestamp 2026-12-01T10:20:30+00:00" \
    "--txid 00AB000000000000" "--txid 0123" "--timestamp" "--txid" "--other" \
    "--timestamp 2026-12-01T10:20:30Z --txid 0000000000000001" "--timestamp 2026-12-01T10:20:30Z extra"; do
    read -r -a bad <<<"$args"
    run_restore preview "${bad[@]}"
    check "preview $args exits 64 (got $RC)" eq "$RC" 64
  done
  check "nothing created" test ! -e "$EMOTIONA_BACKUP_STATE/restore"
  check "litestream not run" test ! -e "$STUB_STATE/litestream"
}

case_preview_corrupt() {
  setup preview-corrupt
  STUB_FIXTURE=$TMP/corrupt.sqlite3
  run_restore preview
  check "corrupt exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the integrity check" grep -qi "integrity" <<<"$ERR"
  check "no account lines" test -z "$OUT"
  STUB_FIXTURE=$TMP/noaccounts.sqlite3
  sleep 1.1
  run_restore preview
  check "no accounts table exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the accounts table" grep -q "accounts table" <<<"$ERR"
}

case_preview_refuses_symlinked_restore_dir() {
  setup preview-symlink
  mkdir "$CASE/elsewhere"
  ln -s "$CASE/elsewhere" "$EMOTIONA_BACKUP_STATE/restore"
  run_restore preview
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message mentions symlink" grep -q symlink <<<"$ERR"
  check "nothing written through the link" test -z "$(ls -A "$CASE/elsewhere")"
}

case_requires_root() {
  setup root
  export STUB_UID=1000
  run_restore preview
  check "non-root exits 1 (got $RC)" eq "$RC" 1
  check "message" grep -q root <<<"$ERR"
  check "nothing created" test ! -e "$EMOTIONA_BACKUP_STATE/restore"
}

case_usage() {
  setup usage
  run_restore
  check "no command exits 64" eq "$RC" 64
  run_restore bogus
  check "unknown command exits 64" eq "$RC" 64
  run_restore apply
  check "apply without a path exits 64" eq "$RC" 64
  run_restore apply a b
  check "apply with two paths exits 64" eq "$RC" 64
  check "usage message" grep -q "usage" <<<"$ERR"
  check "no services touched" eq "$(calls)" ""
}

# ---- apply cases --------------------------------------------------------------

case_apply_happy_path() {
  setup apply
  live_db
  candidate
  run_restore apply "$CAND"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  local rep
  rep=$(replaced_dirs)
  check "one replaced dir" eq "$(wc -l <<<"$rep")" 1
  check "replaced dir is stamped" grep -Eq "/replaced/[0-9]{8}T[0-9]{6}Z\$" <<<"$rep"
  check "replaced dir mode 700" eq "$(stat -c %a "$rep" 2>/dev/null)" 700
  local f
  for f in accounts.sqlite3 accounts.sqlite3-wal accounts.sqlite3-shm; do
    check "$f moved byte-identical" cmp -s "$CASE/data-before/$f" "$rep/$f"
  done
  check "metadata dir moved intact" diff -r "$CASE/meta-before" "$rep/accounts.sqlite3-litestream"
  check "metadata dir gone from state" test ! -e "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "new database mode 660" eq "$(stat -c %a "$EMOTIONA_DATA_DIR/accounts.sqlite3")" 660
  check "no -wal or -shm left" test ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal" -a ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  check "chown emotiona:emotiona" grep -q "^emotiona:emotiona $EMOTIONA_DATA_DIR/.restore." "$STUB_STATE/chown"
  check "systemctl order" eq "$(calls)" "is-active litestream.service;is-active litestream.path;is-active emotiona.service;\
stop litestream.path;stop litestream.service;stop emotiona.service;\
is-active litestream.path;is-active litestream.service;is-active emotiona.service;\
start litestream.service;start litestream.path;start emotiona.service;\
is-active litestream.service;is-active litestream.path;is-active emotiona.service;"
  check "summary names the replaced dir" grep -qx "replaced: $rep" <<<"$OUT"
  check "summary lists accounts" grep -qx "bob-new|member|1" <<<"$OUT"
  check "summary count" grep -qx "accounts: 2" <<<"$OUT"
  check "ends with done" eq "$(tail -n1 <<<"$OUT")" "done"
  check "no hashes printed" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "no temp files left" no_tmp_left
  check "lock released" flock -n "$EMOTIONA_LOCK_FILE" true
}

case_apply_emotiona_was_stopped() {
  setup apply-stopped
  live_db
  rm "$STUB_STATE/units/emotiona.service"
  candidate
  run_restore apply "$CAND"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "emotiona not started" no_calls_matching "start emotiona.service"
  check "litestream started" grep -qx "start litestream.service" "$STUB_STATE/calls"
  check "litestream.path started" grep -qx "start litestream.path" "$STUB_STATE/calls"
  check "emotiona still inactive" test ! -e "$STUB_STATE/units/emotiona.service"
}

case_apply_fresh_server() {
  setup apply-fresh
  candidate
  run_restore apply "$CAND"
  check "exit 0 with no previous database (got $RC: $ERR)" eq "$RC" 0
  check "new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
}

case_apply_lock_held() {
  setup apply-lock
  live_db
  candidate
  flock "$EMOTIONA_LOCK_FILE" sleep 30 &
  echo $! >"$CASE/lock-holder.pid"
  for _ in $(seq 1 50); do
    flock -n "$EMOTIONA_LOCK_FILE" true 2>/dev/null || break
    sleep 0.1
  done
  run_restore apply "$CAND"
  check "exit 75 (got $RC: $ERR)" eq "$RC" 75
  check "message" grep -q "an activation or restore is in progress" <<<"$ERR"
  check "nothing moved" nothing_moved
  check "no stop calls" no_calls_matching "^stop"
  stop_holders
}

case_apply_stop_fails() {
  local mode unit
  for mode in fail still; do
    for unit in litestream.path litestream.service emotiona.service; do
      setup "apply-stop-$mode-$unit"
      live_db
      candidate
      if [ "$mode" = fail ]; then export STUB_FAIL_STOP=$unit; else export STUB_STILL_ACTIVE=$unit; fi
      run_restore apply "$CAND"
      check "$mode $unit: exit 1 (got $RC: $ERR)" eq "$RC" 1
      check "$mode $unit: names the unit" grep -q "$unit" <<<"$ERR"
      check "$mode $unit: nothing moved" nothing_moved
      check "$mode $unit: says nothing was moved" grep -q "nothing was moved" <<<"$ERR"
      # Units stopped before the failure, or all others when stop "succeeded", start again.
      local u want="" stopped_before=1
      for u in litestream.path litestream.service emotiona.service; do
        if [ "$u" = "$unit" ]; then stopped_before=0; fi
        if [ "$u" != "$unit" ] && { [ "$mode" = still ] || [ "$stopped_before" = 1 ]; }; then
          want+="start $u;"
        fi
      done
      want=$(for u in litestream.service litestream.path emotiona.service; do
        if [[ $want == *"start $u;"* ]]; then printf 'start %s;' "$u"; fi
      done)
      check "$mode $unit: restarts exactly the stopped units (got $(grep '^start' "$STUB_STATE/calls" | tr '\n' ';'))" \
        eq "$(grep '^start' "$STUB_STATE/calls" | tr '\n' ';')" "$want"
      for u in litestream.service litestream.path emotiona.service; do
        check "$mode $unit: $u active again" unit_active "$u"
        check "$mode $unit: reports $u state" grep -q "$u is active now (was active)" <<<"$ERR"
      done
    done
  done

  setup apply-stop-emotiona-inactive
  live_db
  rm "$STUB_STATE/units/emotiona.service"
  candidate
  export STUB_STILL_ACTIVE=litestream.service
  run_restore apply "$CAND"
  check "inactive emotiona: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "inactive emotiona: nothing moved" nothing_moved
  check "inactive emotiona: only litestream.path restarted" eq "$(grep '^start' "$STUB_STATE/calls" | tr '\n' ';')" \
    "start litestream.path;"
  check "inactive emotiona: emotiona stays stopped" test ! -e "$STUB_STATE/units/emotiona.service"
  check "inactive emotiona: reports emotiona" grep -q "emotiona.service is inactive now (was inactive)" <<<"$ERR"
  check "inactive emotiona: reports litestream.path" grep -q "litestream.path is active now (was active)" <<<"$ERR"

  setup apply-stop-restart-fails
  live_db
  candidate
  export STUB_FAIL_STOP=emotiona.service STUB_FAIL_START=litestream.path
  run_restore apply "$CAND"
  check "restart fails: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "restart fails: nothing moved" nothing_moved
  check "restart fails: reports the start failure" grep -q "could not start litestream.path" <<<"$ERR"
  check "restart fails: reports the state" grep -q "litestream.path is inactive now (was active)" <<<"$ERR"
  check "restart fails: still starts litestream.service" unit_active litestream.service
  check "restart fails: emotiona still running" unit_active emotiona.service
}

case_apply_open_file() {
  setup apply-open
  live_db
  rm "$STUB_STATE/units/litestream.path"
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd" "$EMOTIONA_PROC_ROOT/77/fd" "$EMOTIONA_PROC_ROOT/self/fd"
  ln -s "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal" "$EMOTIONA_PROC_ROOT/4242/fd/3"
  ln -s /dev/null "$EMOTIONA_PROC_ROOT/77/fd/0"
  run_restore apply "$CAND"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "names the pid" grep -q 4242 <<<"$ERR"
  check "does not name an unrelated pid" test -z "$(grep -w 77 <<<"$ERR")"
  check "nothing moved" nothing_moved
  check "emotiona restarted" unit_active emotiona.service
  check "litestream restarted" unit_active litestream.service
  check "litestream.path not started (was inactive)" no_calls_matching "start litestream.path"
}

case_apply_bad_candidates() {
  setup apply-bad
  live_db
  candidate
  local stamp_dir=${CAND%/accounts.sqlite3}
  mkdir -p "$CASE/outside/20260101T000000Z"
  cp "$FIXTURE" "$CASE/outside/20260101T000000Z/accounts.sqlite3"
  mkdir -p "$EMOTIONA_BACKUP_STATE/restore/20260101T000001Z"
  ln -s "$CAND" "$EMOTIONA_BACKUP_STATE/restore/20260101T000001Z/accounts.sqlite3"
  ln -s "$stamp_dir" "$EMOTIONA_BACKUP_STATE/restore/20260101T000002Z"
  mkdir -p "$EMOTIONA_BACKUP_STATE/restore/notastamp"
  cp "$FIXTURE" "$EMOTIONA_BACKUP_STATE/restore/notastamp/accounts.sqlite3"
  cp "$FIXTURE" "$stamp_dir/other.sqlite3"
  mkdir -p "$EMOTIONA_BACKUP_STATE/restore/20260101T000003Z/accounts.sqlite3"
  mkdir -p "$EMOTIONA_BACKUP_STATE/restore/20260101T000004Z"
  cp "$TMP/corrupt.sqlite3" "$EMOTIONA_BACKUP_STATE/restore/20260101T000004Z/accounts.sqlite3"
  local path
  for path in \
    "$CASE/outside/20260101T000000Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/20260101T000001Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/20260101T000002Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/notastamp/accounts.sqlite3" \
    "$stamp_dir/other.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/20260101T000003Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/20260101T000004Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/20260101T000009Z/accounts.sqlite3" \
    "$EMOTIONA_BACKUP_STATE/restore/../restore/${stamp_dir##*/}/accounts.sqlite3" \
    "${CAND#/}"; do
    run_restore apply "$path"
    check "refused $path (got $RC: $ERR)" test "$RC" -eq 1 -o "$RC" -eq 64
    check "refused $path: nothing moved" nothing_moved
    check "refused $path: nothing stopped" no_calls_matching "^stop"
  done
}

case_apply_install_fails() {
  setup apply-install
  live_db
  candidate
  export STUB_FAIL_MV_T=true
  run_restore apply "$CAND"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "old files back in place, byte-identical" diff -r "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "metadata dir back" diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "no temp files left" no_tmp_left
  check "emotiona restarted" unit_active emotiona.service
  check "litestream restarted" unit_active litestream.service
  check "litestream.path restarted" unit_active litestream.path
  check "message says the old database is back" grep -qi "put back" <<<"$ERR"
}

case_apply_start_fails() {
  setup apply-start
  live_db
  candidate
  export STUB_FAIL_START=litestream.service
  run_restore apply "$CAND"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "restore not undone" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "names the failed unit" grep -q "litestream.service" <<<"$ERR"
  check "names the replaced copy" grep -q "$EMOTIONA_BACKUP_STATE/replaced/" <<<"$ERR"
  check "emotiona still started" unit_active emotiona.service
}

case_apply_refuses_symlinked_db_files() {
  setup apply-symlink
  live_db
  candidate
  printf 'elsewhere\n' >"$CASE/elsewhere"
  rm "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  ln -s "$CASE/elsewhere" "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  rm -rf "$CASE/data-before"
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  run_restore apply "$CAND"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message mentions symlink" grep -q symlink <<<"$ERR"
  check "data dir unchanged" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "metadata dir in place" diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "emotiona restarted" unit_active emotiona.service
}

CASES=(
  case_usage
  case_requires_root
  case_preview_happy_path
  case_preview_bad_arguments
  case_preview_corrupt
  case_preview_refuses_symlinked_restore_dir
  case_apply_happy_path
  case_apply_emotiona_was_stopped
  case_apply_fresh_server
  case_apply_lock_held
  case_apply_stop_fails
  case_apply_open_file
  case_apply_bad_candidates
  case_apply_install_fails
  case_apply_start_fails
  case_apply_refuses_symlinked_db_files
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

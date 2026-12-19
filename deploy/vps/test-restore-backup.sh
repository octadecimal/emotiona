#!/usr/bin/env bash
# Tests for restore-backup.sh.
#
# Needs bash, python3, flock and GNU coreutils. Runs as a normal user with stub
# id, systemctl, systemd-run, litestream and chown, so it needs no root,
# systemd or network. Uses the real sqlite3 CLI when it is installed and a
# python3 stand-in otherwise.
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RESTORE_SOURCE=$HERE/restore-backup.sh

TMP=$(mktemp -d)
mkdir "$TMP/prod" "$TMP/dev"
RESTORE=$TMP/prod/restore-backup
# Substitute fixture directories only in the two instance selectors.
sed -e "s|^  /usr/local/lib/emotiona)|  $TMP/prod)|" \
  -e "s|^  /usr/local/lib/emotiona-dev)|  $TMP/dev)|" \
  "$RESTORE_SOURCE" >"$RESTORE"
cp "$RESTORE" "$TMP/dev/restore-backup"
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
kill_unit_pid() {
  local pf="$STUB_STATE/unit-pids/$1" pid
  if [ -f "$pf" ]; then
    pid=$(cat "$pf")
    kill -KILL "$pid" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$pid" 2>/dev/null || break
      /usr/bin/sleep 0.05
    done
    rm -f "$pf"
  fi
}
case "$verb" in
  is-active)
    # A file in report/ makes the unit print its content (and fail), whatever it is doing.
    if [ -e "$STUB_STATE/report/$unit" ]; then
      cat "$STUB_STATE/report/$unit"
      exit 3
    fi
    if [ -f "$STUB_STATE/unit-pids/$unit" ] && kill -0 "$(cat "$STUB_STATE/unit-pids/$unit")" 2>/dev/null; then
      [ "$2" = --quiet ] || echo active
      exit 0
    fi
    if [ -e "$STUB_STATE/units/$unit" ]; then
      [ "$2" = --quiet ] || echo active
      exit 0
    fi
    [ "$2" = --quiet ] || echo inactive
    exit 3
    ;;
  reset-failed)
    rm -f "$STUB_STATE/report/$unit"
    ;;
  stop)
    if [ "${STUB_FAIL_STOP:-}" = "$unit" ]; then exit 1; fi
    if [ "${STUB_STILL_ACTIVE:-}" = "$unit" ]; then exit 0; fi
    rm -f "$STUB_STATE/units/$unit"
    kill_unit_pid "$unit"
    # STUB_STOP_REPORT=<unit>=<text>: after stopping, is-active reports <text>.
    if [ "${STUB_STOP_REPORT%%=*}" = "$unit" ]; then echo "${STUB_STOP_REPORT#*=}" >"$STUB_STATE/report/$unit"; fi
    # STUB_STOP_HOOK: a program run with the unit name after each stop.
    if [ -n "${STUB_STOP_HOOK:-}" ]; then "$STUB_STOP_HOOK" "$unit" || true; fi
    ;;
  kill)
    kill_unit_pid "$unit"
    rm -f "$STUB_STATE/units/$unit"
    ;;
  start)
    if [ "${STUB_FAIL_START:-}" = "$unit" ]; then exit 1; fi
    rm -f "$STUB_STATE/report/$unit"
    touch "$STUB_STATE/units/$unit"
    ;;
  *) exit 2 ;;
esac
STUB

# Runs the trailing command directly (or detached as a simulated transient unit
# when STUB_DETACH_RESTORE=1); records the -p properties.
cat >"$TMP/bin/systemd-run" <<'STUB'
#!/usr/bin/env bash
unit=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --quiet | --pipe | --wait | --collect) shift ;;
    --unit=*)
      unit=${1#--unit=}
      echo "unit=$unit" >>"$STUB_STATE/systemd-run"
      shift
      ;;
    -p)
      echo "$2" >>"$STUB_STATE/systemd-run"
      shift 2
      ;;
    *) break ;;
  esac
done
if [ -n "${STUB_DETACH_RESTORE:-}" ] && [ -n "$unit" ]; then
  mkdir -p "$STUB_STATE/unit-pids"
  setsid "$@" </dev/null &
  pid=$!
  echo "$pid" >"$STUB_STATE/unit-pids/$unit"
  wait "$pid"
  rc=$?
  rm -f "$STUB_STATE/unit-pids/$unit"
  exit "$rc"
fi
exec "$@"
STUB

# litestream restore ... -o X: copies $STUB_FIXTURE to X, refusing an existing X.
cat >"$TMP/bin/litestream" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_STATE/litestream"
if [ -n "${STUB_LITESTREAM_LOG_CALL:-}" ]; then
  echo "litestream $1" >>"$STUB_STATE/calls"
fi
if [ -n "${STUB_LITESTREAM_SIGNAL:-}" ]; then
  if [ -n "${STUB_DETACH_RESTORE:-}" ]; then
    for _ in $(seq 1 50); do
      [ -f "$STUB_STATE/unit-pids/emotiona-restore-drill.service" ] && break
      /usr/bin/sleep 0.02
    done
  fi
  # Find the restore-backup.sh parent PID if recorded, else PPID.
  target=${STUB_SIGNAL_TARGET:-$PPID}
  if [ -f "$STUB_STATE/drill-pid" ]; then target=$(cat "$STUB_STATE/drill-pid"); fi
  kill "-$STUB_LITESTREAM_SIGNAL" "$target" 2>/dev/null || true
  if [ -n "${STUB_LITESTREAM_LATE_WRITE:-}" ]; then
    # Simulates a detached Litestream that keeps running after client dies and
    # tries to recreate the output directory and write the DB if not stopped.
    /usr/bin/sleep 0.5
    out=""
    prev=""
    for arg in "$@"; do
      if [ "$prev" = -o ]; then out=$arg; fi
      prev=$arg
    done
    mkdir -p "$(dirname "$out")"
    cp "$STUB_FIXTURE" "$out"
    exit 0
  fi
  exec /usr/bin/sleep 30
fi
if [ -n "${STUB_LITESTREAM_HANG:-}" ]; then
  exec /usr/bin/sleep 30
fi
if [ -n "${STUB_LITESTREAM_FAIL:-}" ]; then
  echo "litestream: injected failure" >&2
  exit 1
fi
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

# Stub sleep for drill flush-wait ordering and signal-interruption tests.
real_sleep=$(command -v sleep)
cat >"$TMP/bin/sleep" <<STUB
#!/usr/bin/env bash
if [ -n "\${STUB_LOG_SLEEP:-}" ]; then
  echo "sleep \$*" >>"\$STUB_STATE/calls"
fi
if [ -n "\${STUB_SLEEP_SIGNAL:-}" ]; then
  kill "-\$STUB_SLEEP_SIGNAL" "\$PPID"
fi
if [ -n "\${STUB_FAST_SLEEP:-}" ]; then
  exec "$real_sleep" 0.05
fi
exec "$real_sleep" "\$@"
STUB

cat >"$TMP/bin/chown" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_STATE/chown"
STUB

# STUB_FAIL_MV_T: fails the rename of the previewed file onto the database.
# STUB_FAIL_MV_BACK: fails every `mv -T` out of a replaced/ dir (the undo).
# STUB_SIGNAL_AT=N [STUB_SIGNAL="TERM INT"]: after the Nth `mv -T` completes, sends
# the signal(s) to the script (this stub's parent).
cat >"$TMP/bin/mv" <<'STUB'
#!/usr/bin/env bash
if [ "$1" = -T ]; then
  if [ -n "${STUB_FAIL_MV_T:-}" ] && [ "${4:-}" = "$EMOTIONA_DATA_DIR/accounts.sqlite3" ] && [[ ${3:-} != */replaced/* ]]; then
    exit 1
  fi
  if [ -n "${STUB_FAIL_MV_BACK:-}" ] && [[ ${3:-} == */replaced/* ]]; then exit 1; fi
  if [ -n "${STUB_SIGNAL_AT:-}" ]; then
    n=$(($(cat "$STUB_STATE/mvcount" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$STUB_STATE/mvcount"
    /usr/bin/mv "$@"
    rc=$?
    if [ "$n" = "$STUB_SIGNAL_AT" ]; then
      for sig in ${STUB_SIGNAL:-TERM}; do kill -"$sig" "$PPID"; done
    fi
    exit "$rc"
  fi
fi
exec /usr/bin/mv "$@"
STUB

# STUB_STAT_FAIL=<path>: stat fails for that path. STUB_STAT_VANISH=<path>: the
# path is removed and stat fails, like an fd that closed during the scan.
# STUB_STAT_DEV=<path>: `stat -c %d <path>` reports another device.
cat >"$TMP/bin/stat" <<'STUB'
#!/usr/bin/env bash
if [ -n "${STUB_STAT_DEV:-}" ] && [ "$1" = -c ] && [ "$2" = %d ] && [ "${!#}" = "$STUB_STAT_DEV" ]; then
  echo 4242424
  exit 0
fi
for arg in "$@"; do
  if [ -n "${STUB_STAT_FAIL:-}" ] && [ "$arg" = "$STUB_STAT_FAIL" ]; then exit 1; fi
  if [ -n "${STUB_STAT_VANISH:-}" ] && [ "$arg" = "$STUB_STAT_VANISH" ]; then
    rm -f -- "$arg"
    exit 1
  fi
done
exec /usr/bin/stat "$@"
STUB

# STUB_FAIL_SHA: sha256sum fails.
cat >"$TMP/bin/sha256sum" <<'STUB'
#!/usr/bin/env bash
[ -z "${STUB_FAIL_SHA:-}" ] || exit 1
exec /usr/bin/sha256sum "$@"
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

STOP_ALL="stop emotiona.service;stop litestream.path;stop litestream.service;"
START_ALL="start litestream.service;start litestream.path;start emotiona.service;"
UNIT_LIST=(litestream.service litestream.path emotiona.service)

# setup <name>: a clean case. The backup state dir is deliberately not created
# (a fresh server has none; preview makes it); cases that need it make it.
setup() {
  stop_holders
  CASE=$TMP/$1
  rm -rf "$CASE"
  mkdir -p "$CASE/state/units" "$CASE/state/report" "$CASE/data" "$CASE/proc/1/fd" "$CASE/etc"
  ln -s /dev/null "$CASE/proc/1/fd/0" # the proc listing must not be empty
  STUB_STATE=$CASE/state
  STUB_FIXTURE=$FIXTURE
  EMOTIONA_DATA_DIR=$CASE/data
  EMOTIONA_BACKUP_STATE=$CASE/backup
  EMOTIONA_RESTORE_ROOT=$CASE/restore-root
  EMOTIONA_LOCK_FILE=$CASE/lock
  EMOTIONA_PROC_ROOT=$CASE/proc
  LITESTREAM_CONFIG=$CASE/etc/litestream.yml
  LITESTREAM_ENV=$CASE/etc/litestream.env
  LITESTREAM_BIN=$TMP/bin/litestream
  EMOTIONA_USER=app-fixture
  EMOTIONA_DRILL_FLUSH_SECONDS=0
  EMOTIONA_DRILL_RESTORE_TIMEOUT=30
  export EMOTIONA_USER EMOTIONA_DRILL_FLUSH_SECONDS EMOTIONA_DRILL_RESTORE_TIMEOUT STUB_STATE STUB_FIXTURE EMOTIONA_DATA_DIR EMOTIONA_BACKUP_STATE EMOTIONA_RESTORE_ROOT \
    EMOTIONA_LOCK_FILE EMOTIONA_PROC_ROOT LITESTREAM_CONFIG LITESTREAM_ENV LITESTREAM_BIN
  unset STUB_FAIL_STOP STUB_STILL_ACTIVE STUB_FAIL_START STUB_FAIL_MV_T STUB_UID \
    STUB_STOP_REPORT STUB_STOP_HOOK STUB_FAIL_MV_BACK STUB_SIGNAL_AT STUB_SIGNAL STUB_STAT_FAIL STUB_STAT_VANISH STUB_STAT_DEV STUB_FAIL_SHA \
    STUB_LOG_SLEEP STUB_FAST_SLEEP STUB_SLEEP_SIGNAL STUB_LITESTREAM_LOG_CALL STUB_LITESTREAM_FAIL STUB_LITESTREAM_SIGNAL \
    STUB_DETACH_RESTORE STUB_LITESTREAM_LATE_WRITE STUB_LITESTREAM_HANG
  : >"$STUB_STATE/calls"
  touch "$STUB_STATE/units/litestream.service" "$STUB_STATE/units/litestream.path" \
    "$STUB_STATE/units/emotiona.service"
}

# live_db: an old database, -wal, -shm and Litestream metadata dir in place.
live_db() {
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" old
  printf 'old wal bytes\n' >"$EMOTIONA_DATA_DIR/accounts.sqlite3-wal"
  printf 'old shm bytes\n' >"$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  mkdir -m 0700 "$EMOTIONA_BACKUP_STATE"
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

# candidate: runs a preview and sets CAND and SHA to what it printed.
candidate() {
  run_restore preview
  CAND=$(sed -n 's/^restored: //p' <<<"$OUT")
  SHA=$(sed -n 's/^sha256: //p' <<<"$OUT")
  : >"$STUB_STATE/calls"
}

# run_apply: applies CAND with SHA.
run_apply() { run_restore apply "$CAND" "$SHA"; }

check() {
  local description=$1
  shift
  if ! "$@"; then
    echo "    FAIL: $description"
    CASE_FAILS=$((CASE_FAILS + 1))
  fi
}

eq() { [ "$1" = "$2" ]; }
no_line() { ! grep -qx -- "$1" "$2"; }
calls() { tr '\n' ';' <"$STUB_STATE/calls"; }
stops() { grep '^stop' "$STUB_STATE/calls" | tr '\n' ';'; }
starts() { grep '^start' "$STUB_STATE/calls" | tr '\n' ';'; }
no_calls_matching() { ! grep -q "$1" "$STUB_STATE/calls"; }
replaced_dirs() { find "$EMOTIONA_RESTORE_ROOT" -mindepth 2 -maxdepth 2 -name replaced 2>/dev/null; }
journal_file() { find "$EMOTIONA_RESTORE_ROOT" -mindepth 2 -maxdepth 2 -name journal 2>/dev/null; }
files_intact() {
  diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR" >/dev/null &&
    diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream" >/dev/null
}
nothing_moved() { files_intact && [ -z "$(replaced_dirs)" ]; }
# Apply leaves no journal or replaced dir behind when it refuses.
nothing_left() {
  [ -z "$(find "$EMOTIONA_RESTORE_ROOT" -mindepth 2 \( -name journal -o -name replaced \) 2>/dev/null)" ]
}
unit_active() { [ -e "$STUB_STATE/units/$1" ]; }
all_units_active() {
  local u
  for u in "${UNIT_LIST[@]}"; do unit_active "$u" || return 1; done
}
# ordered <text>...: each text is on a stderr line, later than the one before.
ordered() {
  local prev=0 n pat
  for pat in "$@"; do
    n=$(grep -n -F -- "$pat" <<<"$ERR" | head -n1 | cut -d: -f1)
    if [ -z "$n" ] || [ "$n" -le "$prev" ]; then return 1; fi
    prev=$n
  done
}
# A refused apply: stopped nothing, moved nothing, left nothing, kept the file.
refused_cleanly() {
  no_calls_matching '^stop' && nothing_moved && nothing_left
}

ACCOUNT_LINES="alice-new|admin|0
bob-new|member|1
accounts: 2"

# ---- preview cases ------------------------------------------------------------

case_preview_happy_path() {
  setup preview
  check "no state dir (fresh server)" test ! -e "$EMOTIONA_BACKUP_STATE"
  check "no live database (fresh server)" test ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  run_restore preview --timestamp 2026-12-01T10:20:30Z
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  local path dir sha
  path=$(sed -n 's/^restored: //p' <<<"$OUT")
  sha=$(sed -n 's/^sha256: //p' <<<"$OUT")
  dir=${path%/accounts.sqlite3}
  check "restored into a stamped run dir under the restore root ($path)" \
    grep -Eq "^$EMOTIONA_RESTORE_ROOT/[0-9]{8}T[0-9]{6}Z/accounts\.sqlite3\$" <<<"$path"
  check "restored file exists" test -f "$path"
  check "restored file is the fixture" cmp -s "$path" "$FIXTURE"
  check "sha256 is 64 lowercase hex" grep -Eq '^[0-9a-f]{64}$' <<<"$sha"
  check "sha256 is the restored file's" eq "$sha" "$(sha256sum "$path" | cut -d' ' -f1)"
  check "run dir mode 700" eq "$(stat -c %a "$dir" 2>/dev/null)" 700
  check "restore root mode 700" eq "$(stat -c %a "$EMOTIONA_RESTORE_ROOT")" 700
  check "restore root created by the preview" test -d "$EMOTIONA_RESTORE_ROOT"
  check "the backup state dir is not used" test ! -e "$EMOTIONA_BACKUP_STATE"
  check "output lists accounts and count" eq "$(sed '1,2d;$d' <<<"$OUT")" "$ACCOUNT_LINES"
  check "first lines are restored and sha256" eq "$(head -n2 <<<"$OUT" | cut -d: -f1 | tr '\n' ' ')" "restored sha256 "
  check "last line is the exact apply command" eq "$(tail -n1 <<<"$OUT")" \
    "apply with: sudo /usr/local/lib/emotiona/restore-backup apply $path $sha"
  check "no password hashes printed" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "nothing chowned (root keeps everything)" test ! -e "$STUB_STATE/chown"
  check "litestream args" eq "$(cat "$STUB_STATE/litestream")" \
    "restore -config $LITESTREAM_CONFIG -timestamp 2026-12-01T10:20:30Z -o $path $EMOTIONA_DATA_DIR/accounts.sqlite3"
  check "runs as root with only the credentials file added" eq "$(tr '\n' ' ' <"$STUB_STATE/systemd-run")" \
    "UMask=0077 EnvironmentFile=$LITESTREAM_ENV "
  check "no services touched" eq "$(calls)" ""

  sleep 1.1
  run_restore preview --txid 00000000000000ab
  check "txid preview exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "txid passed through" grep -q -- "-txid 00000000000000ab -o" "$STUB_STATE/litestream"
  check "second preview uses a new dir" eq "$(find "$EMOTIONA_RESTORE_ROOT" -mindepth 1 -maxdepth 1 | wc -l)" 2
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
  check "nothing created" test ! -e "$EMOTIONA_RESTORE_ROOT"
  check "litestream not run" test ! -e "$STUB_STATE/litestream"
}

case_preview_corrupt() {
  setup preview-corrupt
  STUB_FIXTURE=$TMP/corrupt.sqlite3
  run_restore preview
  check "corrupt exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the integrity check" grep -qi "integrity" <<<"$ERR"
  check "no account lines" test -z "$OUT"
  check "run dir removed" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
  STUB_FIXTURE=$TMP/noaccounts.sqlite3
  sleep 1.1
  run_restore preview
  check "no accounts table exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the accounts table" grep -q "accounts table" <<<"$ERR"
  check "run dir removed again" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
}

# Any failure of a preview removes its run dir.
case_preview_failures_clean_up() {
  setup preview-cleanup
  STUB_FIXTURE=$CASE/missing.sqlite3
  run_restore preview
  check "litestream fails: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "litestream fails: run dir removed" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  STUB_FIXTURE=$FIXTURE
  export STUB_FAIL_SHA=1
  run_restore preview
  unset STUB_FAIL_SHA
  check "sha256sum fails: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "sha256sum fails: says so" grep -q "could not hash" <<<"$ERR"
  check "sha256sum fails: no output" test -z "$OUT"
  check "sha256sum fails: run dir removed" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
}

case_preview_refuses_bad_restore_root() {
  setup preview-root
  mkdir "$CASE/elsewhere"
  ln -s "$CASE/elsewhere" "$EMOTIONA_RESTORE_ROOT"
  run_restore preview
  check "symlink: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "symlink: message mentions symlink" grep -q symlink <<<"$ERR"
  check "symlink: nothing written through the link" test -z "$(ls -A "$CASE/elsewhere")"
  rm "$EMOTIONA_RESTORE_ROOT"

  mkdir -m 0755 "$EMOTIONA_RESTORE_ROOT"
  chmod 755 "$EMOTIONA_RESTORE_ROOT"
  run_restore preview
  check "mode 755: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "mode 755: message" grep -q "mode 700" <<<"$ERR"
  check "mode 755: nothing written" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
  rmdir "$EMOTIONA_RESTORE_ROOT"

  : >"$EMOTIONA_RESTORE_ROOT"
  run_restore preview
  check "a file: exit 1 (got $RC: $ERR)" eq "$RC" 1
  rm "$EMOTIONA_RESTORE_ROOT"

  if [ "$(/usr/bin/id -u)" != 0 ] && [ -d /root ]; then
    export EMOTIONA_RESTORE_ROOT=/root
    run_restore preview
    check "owned by someone else: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "owned by someone else: message" grep -q "not owned" <<<"$ERR"
  fi

  setup preview-root-ok
  mkdir -m 0700 "$EMOTIONA_RESTORE_ROOT"
  run_restore preview
  check "an existing 700 root is used (got $RC: $ERR)" eq "$RC" 0
}

case_requires_root() {
  setup root
  export STUB_UID=1000
  run_restore preview
  check "non-root exits 1 (got $RC)" eq "$RC" 1
  check "message" grep -q root <<<"$ERR"
  check "nothing created" test ! -e "$EMOTIONA_RESTORE_ROOT"
}

case_usage() {
  setup usage
  local zeros
  zeros=$(printf '0%.0s' $(seq 1 64))
  run_restore
  check "no command exits 64" eq "$RC" 64
  run_restore bogus
  check "unknown command exits 64" eq "$RC" 64
  run_restore apply
  check "apply without a path exits 64" eq "$RC" 64
  run_restore apply a
  check "apply without a digest exits 64" eq "$RC" 64
  run_restore apply a b
  check "apply with a non-hex digest exits 64" eq "$RC" 64
  run_restore apply a "${zeros:1}"
  check "apply with a 63-digit digest exits 64" eq "$RC" 64
  run_restore apply a "${zeros}0"
  check "apply with a 65-digit digest exits 64" eq "$RC" 64
  run_restore apply a "$(tr 0 A <<<"$zeros")"
  check "apply with an uppercase digest exits 64" eq "$RC" 64
  run_restore apply a "$zeros" extra
  check "apply with three arguments exits 64" eq "$RC" 64
  check "usage message" grep -q "usage" <<<"$ERR"
  check "no services touched" eq "$(calls)" ""
  check "nothing created" test ! -e "$EMOTIONA_RESTORE_ROOT"
}

# ---- apply cases --------------------------------------------------------------

case_apply_happy_path() {
  setup apply
  live_db
  candidate
  run_apply
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  local rep run f
  rep=$(replaced_dirs)
  run=${rep%/replaced}
  check "one replaced dir" eq "$(wc -l <<<"$rep")" 1
  check "replaced dir is in a stamped staging dir" grep -Eq "/restore-root/[0-9]{8}T[0-9]{6}Z/replaced\$" <<<"$rep"
  check "replaced dir mode 700" eq "$(stat -c %a "$rep" 2>/dev/null)" 700
  check "restore root mode 700" eq "$(stat -c %a "$EMOTIONA_RESTORE_ROOT")" 700
  check "run dir mode 700" eq "$(stat -c %a "$run")" 700
  check "the previewed file was renamed into place" test ! -e "$CAND"
  check "no copy left in the run dir" eq "$(find "$run" -mindepth 1 -maxdepth 1 -printf "%f\n" | sort | tr "\n" " ")" "journal replaced "
  check "nothing replaced under the backup state" test ! -e "$EMOTIONA_BACKUP_STATE/replaced"
  check "exact chown of the run file" grep -qx "app-fixture:app-fixture $CAND" "$STUB_STATE/chown"
  check "chown only that file" eq "$(wc -l <"$STUB_STATE/chown")" 1
  for f in accounts.sqlite3 accounts.sqlite3-wal accounts.sqlite3-shm; do
    check "$f moved byte-identical" cmp -s "$CASE/data-before/$f" "$rep/$f"
  done
  check "metadata dir moved intact" diff -r "$CASE/meta-before" "$rep/accounts.sqlite3-litestream"
  check "metadata dir gone from state" test ! -e "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "new database mode 660" eq "$(stat -c %a "$EMOTIONA_DATA_DIR/accounts.sqlite3")" 660
  check "no -wal or -shm left" test ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal" -a ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  check "systemctl order" eq "$(calls)" "is-active litestream.service;is-active litestream.path;is-active emotiona.service;\
stop emotiona.service;stop litestream.path;stop litestream.service;\
is-active emotiona.service;is-active litestream.path;is-active litestream.service;\
start litestream.service;start litestream.path;start emotiona.service;\
is-active litestream.service;is-active litestream.path;is-active emotiona.service;"
  check "exact stop sequence" eq "$(stops)" "$STOP_ALL"
  check "exact start sequence" eq "$(starts)" "$START_ALL"
  check "summary names the replaced dir" grep -qx "replaced: $rep" <<<"$OUT"
  check "summary lists accounts" grep -qx "bob-new|member|1" <<<"$OUT"
  check "summary count" grep -qx "accounts: 2" <<<"$OUT"
  check "ends with done" eq "$(tail -n1 <<<"$OUT")" "done"
  check "no hashes printed" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "lock released" flock -n "$EMOTIONA_LOCK_FILE" true
  local j
  j=$(journal_file)
  check "journal has four moved lines" eq "$(grep -c '^moved ' "$j")" 4
  check "journal names a move" grep -qx "moved accounts.sqlite3 $EMOTIONA_DATA_DIR/accounts.sqlite3 $rep/accounts.sqlite3" "$j"
  check "journal names the meta move" grep -qx \
    "moved accounts.sqlite3-litestream $EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream $rep/accounts.sqlite3-litestream" "$j"
  check "journal has installed" grep -qx installed "$j"
  check "journal ends with started" eq "$(tail -n1 "$j")" started
  check "journal order" eq "$(cut -d' ' -f1 "$j" | tr '\n' ' ')" "moved moved moved moved installed started "
}

case_apply_emotiona_was_stopped() {
  setup apply-stopped
  live_db
  rm "$STUB_STATE/units/emotiona.service"
  candidate
  run_apply
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "emotiona not started" no_calls_matching "start emotiona.service"
  check "litestream started first, then the path" eq "$(starts)" "start litestream.service;start litestream.path;"
  check "emotiona still inactive" test ! -e "$STUB_STATE/units/emotiona.service"
}

# A fresh server: no state dir, no database, nothing running. Preview, then apply
# with the printed path and digest.
case_apply_fresh_server() {
  setup apply-fresh
  rm -f "$STUB_STATE"/units/*
  check "no state dir" test ! -e "$EMOTIONA_BACKUP_STATE"
  check "no live database" test ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  run_restore preview
  check "preview exits 0 (got $RC: $ERR)" eq "$RC" 0
  local path sha cmd
  path=$(sed -n 's/^restored: //p' <<<"$OUT")
  sha=$(sed -n 's/^sha256: //p' <<<"$OUT")
  cmd=$(sed -n 's|^apply with: sudo /usr/local/lib/emotiona/restore-backup ||p' <<<"$OUT")
  : >"$STUB_STATE/calls"
  check "preview did not create a state dir" test ! -e "$EMOTIONA_BACKUP_STATE"
  check "printed command is apply <path> <sha>" eq "$cmd" "apply $path $sha"
  # shellcheck disable=SC2086 # the printed command is two plain words
  run_restore $cmd
  check "exit 0 with no previous database (got $RC: $ERR)" eq "$RC" 0
  check "new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "no -wal or -shm" test ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal" -a ! -e "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm"
  check "no metadata dir" test ! -e "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "apply did not create a state dir" test ! -e "$EMOTIONA_BACKUP_STATE"
  check "litestream.service and .path started, emotiona not" eq "$(starts)" "start litestream.service;start litestream.path;"
  check "litestream.service active" unit_active litestream.service
  check "litestream.path active" unit_active litestream.path
  check "emotiona.service still inactive" test ! -e "$STUB_STATE/units/emotiona.service"
  check "nothing was moved aside" eq "$(ls -A "$(replaced_dirs)")" ""
  check "ends with done" eq "$(tail -n1 <<<"$OUT")" "done"
  check "journal has no moves" eq "$(grep -c '^moved ' "$(journal_file)")" 0

  # The same, with the app and Litestream running before.
  setup apply-fresh-running
  candidate
  run_apply
  check "running: exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "running: all three started in order" eq "$(starts)" "$START_ALL"
  check "running: new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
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
  run_apply
  check "exit 75 (got $RC: $ERR)" eq "$RC" 75
  check "message" grep -q "an activation or restore is in progress" <<<"$ERR"
  check "nothing moved" nothing_moved
  check "no stop calls" no_calls_matching "^stop"
  check "nothing left behind" nothing_left
  stop_holders
}

case_apply_stop_fails() {
  local mode unit
  local -a stop_order=(emotiona.service litestream.path litestream.service)
  for mode in fail still; do
    for unit in "${stop_order[@]}"; do
      setup "apply-stop-$mode-$unit"
      live_db
      candidate
      if [ "$mode" = fail ]; then export STUB_FAIL_STOP=$unit; else export STUB_STILL_ACTIVE=$unit; fi
      run_apply
      check "$mode $unit: exit 1 (got $RC: $ERR)" eq "$RC" 1
      check "$mode $unit: names the unit" grep -q "$unit" <<<"$ERR"
      check "$mode $unit: nothing moved" nothing_moved
      check "$mode $unit: says nothing was moved" grep -q "nothing was moved" <<<"$ERR"
      # Units stopped before the failure (or all others when stop "succeeded") start again.
      local u want="" stopped=" " stopped_before=1 want_stops=""
      for u in "${stop_order[@]}"; do
        if [ "$u" = "$unit" ]; then stopped_before=0; fi
        if [ "$u" != "$unit" ] && { [ "$mode" = still ] || [ "$stopped_before" = 1 ]; }; then stopped+="$u "; fi
        if [ "$mode" = still ] || [ "$stopped_before" = 1 ] || [ "$u" = "$unit" ]; then want_stops+="stop $u;"; fi
      done
      for u in "${UNIT_LIST[@]}"; do
        if [[ $stopped == *" $u "* ]]; then want+="start $u;"; fi
      done
      check "$mode $unit: stops in order, up to the failure (got $(stops))" eq "$(stops)" "$want_stops"
      check "$mode $unit: restarts exactly the stopped units, in start order (got $(starts))" eq "$(starts)" "$want"
      for u in "${UNIT_LIST[@]}"; do
        check "$mode $unit: $u active again" unit_active "$u"
        check "$mode $unit: reports $u state" grep -q "$u is active now (was active)" <<<"$ERR"
      done
      check "$mode $unit: nothing left behind" nothing_left
      check "$mode $unit: the previewed file is still there" cmp -s "$CAND" "$FIXTURE"
      check "$mode $unit: the previewed file is not handed to the app, so a retry works" test ! -e "$STUB_STATE/chown"
    done
  done

  setup apply-stop-emotiona-inactive
  live_db
  rm "$STUB_STATE/units/emotiona.service"
  candidate
  export STUB_STILL_ACTIVE=litestream.service
  run_apply
  check "inactive emotiona: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "inactive emotiona: nothing moved" nothing_moved
  check "inactive emotiona: only litestream.path restarted" eq "$(starts)" "start litestream.path;"
  check "inactive emotiona: emotiona stays stopped" test ! -e "$STUB_STATE/units/emotiona.service"
  check "inactive emotiona: reports emotiona" grep -q "emotiona.service is inactive now (was inactive)" <<<"$ERR"
  check "inactive emotiona: reports litestream.path" grep -q "litestream.path is active now (was active)" <<<"$ERR"

  setup apply-stop-restart-fails
  live_db
  candidate
  export STUB_FAIL_STOP=litestream.service STUB_FAIL_START=litestream.path
  run_apply
  check "restart fails: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "restart fails: nothing moved" nothing_moved
  check "restart fails: reports the start failure" grep -q "could not start litestream.path" <<<"$ERR"
  check "restart fails: reports the state" grep -q "litestream.path is inactive now (was active)" <<<"$ERR"
  check "restart fails: litestream.service never stopped" unit_active litestream.service
  check "restart fails: still starts emotiona" unit_active emotiona.service
}

# Guards fail closed: only an explicit active/inactive/failed is believed.
case_apply_unit_state_unknown_at_record() {
  local content unit
  setup apply-record-state
  live_db
  candidate
  for content in "" unknown activating deactivating; do
    for unit in "${UNIT_LIST[@]}"; do
      rm -f "$STUB_STATE"/report/*
      printf '%s' "$content" >"$STUB_STATE/report/$unit"
      : >"$STUB_STATE/calls"
      run_apply
      check "'$content' for $unit: exit 1 (got $RC: $ERR)" eq "$RC" 1
      check "'$content' for $unit: nothing stopped" no_calls_matching '^stop'
      check "'$content' for $unit: nothing started" no_calls_matching '^start'
      check "'$content' for $unit: names the unit" grep -q "cannot tell whether $unit is running" <<<"$ERR"
      check "'$content' for $unit: nothing moved, nothing staged" refused_cleanly
    done
  done

  # failed counts as stopped.
  setup apply-record-failed
  live_db
  candidate
  printf 'failed\n' >"$STUB_STATE/report/emotiona.service"
  run_apply
  check "failed emotiona: exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "failed emotiona: not started" no_calls_matching "start emotiona.service"
  check "failed emotiona: litestream started" eq "$(starts)" "start litestream.service;start litestream.path;"
}

case_apply_unit_state_unknown_after_stop() {
  local rep
  for rep in activating unknown deactivating; do
    setup "apply-after-stop-$rep"
    live_db
    candidate
    export STUB_STOP_REPORT="litestream.path=$rep"
    run_apply
    check "$rep: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$rep: names the unit and state" grep -q "litestream.path is $rep after stop" <<<"$ERR"
    check "$rep: nothing moved" nothing_moved
    check "$rep: says nothing was moved" grep -q "nothing was moved" <<<"$ERR"
    check "$rep: exact stop sequence" eq "$(stops)" "$STOP_ALL"
    check "$rep: units start again in start order" eq "$(starts)" "$START_ALL"
    check "$rep: all units active" all_units_active
  done
}

case_apply_open_file() {
  setup apply-open
  live_db
  rm "$STUB_STATE/units/litestream.path"
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd" "$EMOTIONA_PROC_ROOT/77/fd" "$EMOTIONA_PROC_ROOT/self/fd"
  ln -s "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal" "$EMOTIONA_PROC_ROOT/4242/fd/3"
  ln -s /dev/null "$EMOTIONA_PROC_ROOT/77/fd/0"
  run_apply
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "names the pid" grep -q 4242 <<<"$ERR"
  check "does not name an unrelated pid" test -z "$(grep -w 77 <<<"$ERR")"
  check "nothing moved" nothing_moved
  check "stops in order" eq "$(stops)" "$STOP_ALL"
  check "units restart in start order, litestream.path stays off" eq "$(starts)" \
    "start litestream.service;start emotiona.service;"
  check "emotiona restarted" unit_active emotiona.service
  check "litestream restarted" unit_active litestream.service
  check "litestream.path not started (was inactive)" no_calls_matching "start litestream.path"
  check "nothing left behind" nothing_left
}

# The holder check compares device and inode, so another path to the same file counts.
case_apply_open_file_by_inode() {
  setup apply-open-inode
  live_db
  candidate
  ln "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$CASE/alias.sqlite3"
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd" "$EMOTIONA_PROC_ROOT/77/fd"
  ln -s "$CASE/alias.sqlite3" "$EMOTIONA_PROC_ROOT/4242/fd/3"
  ln -s /dev/null "$EMOTIONA_PROC_ROOT/77/fd/0"
  run_apply
  check "hard link: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "hard link: names the pid" grep -q 4242 <<<"$ERR"
  check "hard link: does not name an unrelated pid" test -z "$(grep -w 77 <<<"$ERR")"
  check "hard link: nothing moved" nothing_moved
  check "hard link: units restart in start order" eq "$(starts)" "$START_ALL"

  # Same inode through a symlink to the -shm.
  setup apply-open-inode-shm
  live_db
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
  ln "$EMOTIONA_DATA_DIR/accounts.sqlite3-shm" "$CASE/alias-shm"
  ln -s "$CASE/alias-shm" "$EMOTIONA_PROC_ROOT/4242/fd/9"
  run_apply
  check "shm hard link: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "shm hard link: names the pid" grep -q 4242 <<<"$ERR"
  check "shm hard link: nothing moved" nothing_moved
}

# An fd entry that exists but cannot be read means "cannot tell": refuse.
case_apply_unreadable_fd_refuses() {
  setup apply-fd-broken
  live_db
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
  ln -s /nonexistent/target "$EMOTIONA_PROC_ROOT/4242/fd/3"
  run_apply
  check "dangling fd: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "dangling fd: says it cannot tell" grep -q "cannot tell whether the database is open" <<<"$ERR"
  check "dangling fd: nothing moved" nothing_moved
  check "dangling fd: units restart in start order" eq "$(starts)" "$START_ALL"
  check "dangling fd: all units active" all_units_active

  setup apply-fd-stat-fails
  live_db
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
  ln -s /dev/null "$EMOTIONA_PROC_ROOT/4242/fd/3"
  export STUB_STAT_FAIL="$EMOTIONA_PROC_ROOT/4242/fd/3"
  run_apply
  check "stat fails: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "stat fails: names the entry" grep -q "$EMOTIONA_PROC_ROOT/4242/fd/3" <<<"$ERR"
  check "stat fails: nothing moved" nothing_moved
  check "stat fails: units restart in start order" eq "$(starts)" "$START_ALL"

  # An entry that is gone by the time stat fails is not a problem.
  setup apply-fd-vanishes
  live_db
  candidate
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
  ln -s /dev/null "$EMOTIONA_PROC_ROOT/4242/fd/3"
  export STUB_STAT_VANISH="$EMOTIONA_PROC_ROOT/4242/fd/3"
  run_apply
  check "fd vanishes: exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "fd vanishes: new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"

  # A pid whose fd dir cannot be listed while the pid still exists.
  if [ "$(/usr/bin/id -u)" != 0 ]; then
    setup apply-fd-unlistable
    live_db
    candidate
    mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
    chmod 000 "$EMOTIONA_PROC_ROOT/4242/fd"
    run_apply
    chmod 700 "$EMOTIONA_PROC_ROOT/4242/fd"
    check "unlistable fd dir: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "unlistable fd dir: says it cannot tell" grep -q "could not list" <<<"$ERR"
    check "unlistable fd dir: nothing moved" nothing_moved
    check "unlistable fd dir: units restart in start order" eq "$(starts)" "$START_ALL"
  fi
}

# Each link of the chain RESTORE_ROOT / <stamp> / accounts.sqlite3 must be
# private, ours and not a symlink; a failure stops nothing.
case_apply_path_chain() {
  setup apply-chain
  live_db
  candidate
  local root=$EMOTIONA_RESTORE_ROOT stamp_dir=${CAND%/accounts.sqlite3}
  mkdir -p "$CASE/outside/20260101T000000Z"
  chmod 700 "$CASE/outside/20260101T000000Z"
  cp "$FIXTURE" "$CASE/outside/20260101T000000Z/accounts.sqlite3"
  mkdir -m 0700 "$root/notastamp"
  cp "$FIXTURE" "$root/notastamp/accounts.sqlite3"
  cp "$FIXTURE" "$stamp_dir/other.sqlite3"
  ln -s "$stamp_dir" "$root/20260101T000002Z"
  mkdir "$root/20260101T000003Z"
  chmod 755 "$root/20260101T000003Z"
  cp "$FIXTURE" "$root/20260101T000003Z/accounts.sqlite3"
  mkdir -m 0700 "$root/20260101T000001Z"
  ln -s "$CAND" "$root/20260101T000001Z/accounts.sqlite3"
  mkdir -p "$root/20260101T000004Z/accounts.sqlite3"
  chmod 700 "$root/20260101T000004Z"
  mkdir -m 0700 "$root/20260101T000005Z"
  mkfifo "$root/20260101T000005Z/accounts.sqlite3"
  mkdir -m 0700 "$root/20260101T000006Z"
  local path desc
  for desc in \
    "outside the restore root|$CASE/outside/20260101T000000Z/accounts.sqlite3" \
    "not a stamp|$root/notastamp/accounts.sqlite3" \
    "another file name|$stamp_dir/other.sqlite3" \
    "stamp dir is a symlink|$root/20260101T000002Z/accounts.sqlite3" \
    "stamp dir mode 755|$root/20260101T000003Z/accounts.sqlite3" \
    "file is a symlink|$root/20260101T000001Z/accounts.sqlite3" \
    "file is a directory|$root/20260101T000004Z/accounts.sqlite3" \
    "file is a fifo|$root/20260101T000005Z/accounts.sqlite3" \
    "file is missing|$root/20260101T000006Z/accounts.sqlite3" \
    "unknown stamp|$root/20260101T000009Z/accounts.sqlite3" \
    "dot-dot|$root/../restore-root/${stamp_dir##*/}/accounts.sqlite3" \
    "relative|${CAND#/}"; do
    path=${desc#*|}
    timeout 20 bash "$RESTORE" apply "$path" "$SHA" >"$CASE/out" 2>"$CASE/stderr"
    RC=$?
    ERR=$(cat "$CASE/stderr")
    check "${desc%%|*}: refused (got $RC: $ERR)" eq "$RC" 1
    check "${desc%%|*}: nothing stopped, moved or left" refused_cleanly
  done
  check "the previewed file is untouched" cmp -s "$CAND" "$FIXTURE"

  run_restore apply "$root/20260101T000002Z/accounts.sqlite3" "$SHA"
  check "stamp symlink says symlink" grep -q symlink <<<"$ERR"
  run_restore apply "$root/20260101T000003Z/accounts.sqlite3" "$SHA"
  check "stamp mode says mode 700" grep -q "mode 700" <<<"$ERR"
  run_restore apply "$root/20260101T000001Z/accounts.sqlite3" "$SHA"
  check "file symlink says symlink" grep -q symlink <<<"$ERR"
  run_restore apply "$root/20260101T000005Z/accounts.sqlite3" "$SHA"
  check "fifo says not a regular file" grep -q "not a regular file" <<<"$ERR"
}

# The restore root itself: symlink, wrong mode, not ours, not a directory.
case_apply_root_chain() {
  setup apply-root
  live_db
  candidate
  local real=$EMOTIONA_RESTORE_ROOT stamp=${CAND#"$EMOTIONA_RESTORE_ROOT"/}

  ln -s "$real" "$CASE/rr-link"
  export EMOTIONA_RESTORE_ROOT=$CASE/rr-link
  run_restore apply "$CASE/rr-link/$stamp" "$SHA"
  check "symlinked root: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "symlinked root: message" grep -q symlink <<<"$ERR"
  check "symlinked root: nothing stopped" no_calls_matching '^stop'
  export EMOTIONA_RESTORE_ROOT=$real

  chmod 755 "$real"
  run_apply
  chmod 700 "$real"
  check "mode 755 root: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "mode 755 root: message" grep -q "mode 700" <<<"$ERR"
  check "mode 755 root: nothing stopped" no_calls_matching '^stop'
  check "mode 755 root: nothing left" nothing_left

  if [ "$(/usr/bin/id -u)" != 0 ] && [ -d /root ]; then
    export EMOTIONA_RESTORE_ROOT=/root
    run_restore apply "/root/${stamp}" "$SHA"
    check "root owned by someone else: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "root owned by someone else: message" grep -q "not owned" <<<"$ERR"
    check "root owned by someone else: nothing stopped" no_calls_matching '^stop'
    export EMOTIONA_RESTORE_ROOT=$real
  fi

  # The file or its run dir owned by someone else cannot be tested without root;
  # the dir chain above shares the same check.
  run_apply
  check "the untouched chain succeeds (got $RC: $ERR)" eq "$RC" 0
}

# RESTORE_ROOT and the data dir must be on one device so the install is a rename.
case_apply_different_device() {
  setup apply-device
  live_db
  candidate
  export STUB_STAT_DEV=$EMOTIONA_DATA_DIR
  run_apply
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the devices" grep -q "different devices" <<<"$ERR"
  check "nothing stopped, moved or left" refused_cleanly
  check "the previewed file is untouched" cmp -s "$CAND" "$FIXTURE"
  unset STUB_STAT_DEV
  run_apply
  check "the same device succeeds (got $RC: $ERR)" eq "$RC" 0
}

case_apply_bad_digest() {
  setup apply-digest
  live_db
  candidate
  local zeros
  zeros=$(printf '0%.0s' $(seq 1 64))
  run_restore apply "$CAND" "$zeros"
  check "wrong digest: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "wrong digest: names both digests" grep -q "$SHA" <<<"$ERR"
  check "wrong digest: nothing stopped, moved or left" refused_cleanly
  check "wrong digest: the file is untouched" cmp -s "$CAND" "$FIXTURE"
  check "wrong digest: lock released" flock -n "$EMOTIONA_LOCK_FILE" true
  check "wrong digest: nothing chowned" test ! -e "$STUB_STATE/chown"

  # The file is modified after preview.
  printf 'tampered' >>"$CAND"
  run_apply
  check "modified file: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "modified file: digest refusal" grep -q "sha256" <<<"$ERR"
  check "modified file: nothing stopped, moved or left" refused_cleanly
  check "modified file: nothing chowned" test ! -e "$STUB_STATE/chown"

  setup apply-digest-ok
  live_db
  candidate
  run_apply
  check "right digest succeeds (got $RC: $ERR)" eq "$RC" 0
}

# A failing sha256sum refuses, stops nothing, leaves the previewed file and
# nothing new behind.
case_apply_sha256sum_fails() {
  setup apply-sha-fails
  live_db
  candidate
  export STUB_FAIL_SHA=1
  run_apply
  unset STUB_FAIL_SHA
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "says it could not hash" grep -q "could not hash" <<<"$ERR"
  check "nothing stopped" no_calls_matching '^stop'
  check "nothing started" no_calls_matching '^start'
  check "the previewed file is still there, unchanged" cmp -s "$CAND" "$FIXTURE"
  check "no journal or replaced dir left" nothing_left
  check "the run dir holds only the previewed file" eq "$(ls -A "${CAND%/*}")" accounts.sqlite3
  check "live files untouched" nothing_moved
  check "lock released" flock -n "$EMOTIONA_LOCK_FILE" true
}

case_apply_install_fails() {
  setup apply-install
  live_db
  candidate
  export STUB_FAIL_MV_T=true
  run_apply
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "old files back in place, byte-identical" diff -r "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "metadata dir back" diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "the previewed file is still in the run dir" test -e "$CAND"
  check "journal says rolled back" grep -qx rolled-back "$(journal_file)"
  check "exact stop sequence" eq "$(stops)" "$STOP_ALL"
  check "units restart in start order" eq "$(starts)" "$START_ALL"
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
  run_apply
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "restore not undone" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "names the failed unit" grep -q "litestream.service" <<<"$ERR"
  check "names the replaced copy" grep -q "$EMOTIONA_RESTORE_ROOT/.*/replaced" <<<"$ERR"
  check "emotiona still started" unit_active emotiona.service
  check "started the rest in order" eq "$(starts)" "$START_ALL"
  check "journal records the failed unit" grep -qx "start-failed litestream.service" "$(journal_file)"
  check "journal has no started line" no_line started "$(journal_file)"
  check "journal has installed" grep -qx installed "$(journal_file)"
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
  run_apply
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message mentions symlink" grep -q symlink <<<"$ERR"
  check "data dir unchanged" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "metadata dir in place" diff -r "$CASE/meta-before" "$EMOTIONA_BACKUP_STATE/accounts.sqlite3-litestream"
  check "units restart in start order" eq "$(starts)" "$START_ALL"
  check "emotiona restarted" unit_active emotiona.service
}

# ---- interruption cases -------------------------------------------------------

# A TERM right after each move-aside (db, -wal, -shm, meta dir) is undone.
case_apply_signal_undo() {
  local n
  for n in 1 2 3 4; do
    setup "apply-signal-$n"
    live_db
    candidate
    export STUB_SIGNAL_AT=$n
    run_apply
    check "after move $n: exit 143 (got $RC: $ERR)" eq "$RC" 143
    check "after move $n: says it was interrupted" grep -q "interrupted by SIGTERM" <<<"$ERR"
    check "after move $n: live files and metadata byte-identical" files_intact
    check "after move $n: exact stop sequence" eq "$(stops)" "$STOP_ALL"
    check "after move $n: units restart in start order" eq "$(starts)" "$START_ALL"
    check "after move $n: all units active" all_units_active
    check "after move $n: journal lists $n moves" eq "$(grep -c '^moved ' "$(journal_file)")" "$n"
    check "after move $n: journal has no installed" no_line installed "$(journal_file)"
    check "after move $n: journal says rolled back" grep -qx rolled-back "$(journal_file)"
    check "after move $n: the previewed file is still in the run dir" test -e "$CAND"
    check "after move $n: lock released" flock -n "$EMOTIONA_LOCK_FILE" true
    check "after move $n: says the old database is back" grep -qi "put back" <<<"$ERR"
  done

  setup apply-signal-int
  live_db
  candidate
  export STUB_SIGNAL_AT=2 STUB_SIGNAL=INT
  run_apply
  check "INT: exit 130 (got $RC: $ERR)" eq "$RC" 130
  check "INT: files intact" files_intact
  check "INT: units restart in start order" eq "$(starts)" "$START_ALL"

  setup apply-signal-hup
  live_db
  candidate
  export STUB_SIGNAL_AT=2 STUB_SIGNAL=HUP
  run_apply
  check "HUP: exit 129 (got $RC: $ERR)" eq "$RC" 129
  check "HUP: files intact" files_intact
  check "HUP: units restart in start order" eq "$(starts)" "$START_ALL"

  setup apply-signal-repeated
  live_db
  candidate
  export STUB_SIGNAL_AT=3 STUB_SIGNAL="TERM INT HUP TERM"
  run_apply
  check "repeated: exits non-zero once (got $RC: $ERR)" test "$RC" -ge 129 -a "$RC" -le 143
  check "repeated: files intact" files_intact
  check "repeated: units start once, in order" eq "$(starts)" "$START_ALL"
}

# A TERM right after the install finishes by starting the units.
case_apply_signal_after_install() {
  setup apply-signal-installed
  live_db
  candidate
  export STUB_SIGNAL_AT=5
  run_apply
  check "exit 143 (got $RC: $ERR)" eq "$RC" 143
  check "new database stays in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "units start in start order" eq "$(starts)" "$START_ALL"
  check "all units active" all_units_active
  check "journal has installed" grep -qx installed "$(journal_file)"
  check "journal says it finished after the interruption" grep -qx finished-after-interruption "$(journal_file)"
  check "journal has all four moves" eq "$(grep -c '^moved ' "$(journal_file)")" 4
  check "old database kept in the replaced dir" cmp -s "$CASE/data-before/accounts.sqlite3" "$(replaced_dirs)/accounts.sqlite3"
  check "message says the new database is in place" grep -q "already in place" <<<"$ERR"

  # A fresh server: the install is the first and only move.
  setup apply-signal-installed-fresh
  rm -f "$STUB_STATE/units/emotiona.service"
  candidate
  export STUB_SIGNAL_AT=1
  run_apply
  check "fresh: exit 143 (got $RC: $ERR)" eq "$RC" 143
  check "fresh: new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "fresh: litestream starts, the app stays off" eq "$(starts)" "start litestream.service;start litestream.path;"
}

# When the undo cannot put a file back, the manual steps are printed.
case_apply_signal_undo_fails() {
  setup apply-signal-undo-fails
  live_db
  candidate
  export STUB_SIGNAL_AT=3 STUB_FAIL_MV_BACK=1
  run_apply
  local rep d=$EMOTIONA_DATA_DIR
  rep=$(replaced_dirs)
  check "exit 143 (got $RC: $ERR)" eq "$RC" 143
  check "says it could not put the files back" grep -q "could not be put back completely" <<<"$ERR"
  check "manual steps, in reverse order, then the starts, then the journal" ordered \
    "mv -T -- $rep/accounts.sqlite3-shm $d/accounts.sqlite3-shm" \
    "mv -T -- $rep/accounts.sqlite3-wal $d/accounts.sqlite3-wal" \
    "mv -T -- $rep/accounts.sqlite3 $d/accounts.sqlite3" \
    "systemctl start litestream.service" \
    "systemctl start litestream.path" \
    "systemctl start emotiona.service" \
    "progress journal: $(journal_file)"
  check "nothing started" eq "$(starts)" ""
  check "journal says the rollback was incomplete" grep -qx \
    "rollback-incomplete accounts.sqlite3-shm accounts.sqlite3-wal accounts.sqlite3" "$(journal_file)"
  check "the previewed file is still in the run dir" test -e "$CAND"
  check "the moved files are still in the replaced dir" test -e "$rep/accounts.sqlite3" -a -e "$rep/accounts.sqlite3-wal" -a -e "$rep/accounts.sqlite3-shm"
}

# ---- /proc must be readable and non-empty -------------------------------------

case_apply_proc_unavailable() {
  setup apply-proc-absent
  live_db
  candidate
  rm -rf "$EMOTIONA_PROC_ROOT"
  run_apply
  check "absent: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "absent: says it cannot tell" grep -q "cannot tell whether the database is open" <<<"$ERR"
  check "absent: nothing moved" nothing_moved
  check "absent: units restart in start order" eq "$(starts)" "$START_ALL"
  check "absent: all units active" all_units_active
  check "absent: nothing left" nothing_left

  setup apply-proc-empty
  live_db
  candidate
  rm -rf "$EMOTIONA_PROC_ROOT"
  mkdir "$EMOTIONA_PROC_ROOT"
  run_apply
  check "empty: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "empty: says it lists no processes" grep -q "lists no processes" <<<"$ERR"
  check "empty: nothing moved" nothing_moved
  check "empty: units restart in start order" eq "$(starts)" "$START_ALL"

  if [ "$(/usr/bin/id -u)" != 0 ]; then
    setup apply-proc-unreadable
    live_db
    candidate
    chmod 000 "$EMOTIONA_PROC_ROOT"
    run_apply
    chmod 700 "$EMOTIONA_PROC_ROOT"
    check "unreadable: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "unreadable: says it cannot tell" grep -q "could not read" <<<"$ERR"
    check "unreadable: nothing moved" nothing_moved
    check "unreadable: units restart in start order" eq "$(starts)" "$START_ALL"
  fi
}

# ---- recovery survives a closed stdout and stderr -----------------------------

# run_closed_pipe: apply with stdout and stderr on a pipe whose reader is gone.
# SIGPIPE is restored to its default for the child, as in a real shell.
run_closed_pipe() {
  python3 -I -c '
import os
import subprocess
import sys

r, w = os.pipe()
os.close(r)
sys.exit(subprocess.run(sys.argv[1:], stdout=w, stderr=w).returncode)
' bash "$RESTORE" apply "$CAND" "$SHA"
  RC=$?
}

case_apply_signal_with_closed_pipe() {
  setup apply-pipe-undo
  live_db
  candidate
  export STUB_SIGNAL_AT=2 STUB_SIGNAL=HUP
  run_closed_pipe
  check "undo: exit 129, not killed by SIGPIPE (got $RC)" eq "$RC" 129
  check "undo: live files and metadata byte-identical" files_intact
  check "undo: exact stop sequence" eq "$(stops)" "$STOP_ALL"
  check "undo: units restart in start order" eq "$(starts)" "$START_ALL"
  check "undo: all units active" all_units_active
  check "undo: journal says rolled back" grep -qx rolled-back "$(journal_file)"
  check "undo: the previewed file is still there" cmp -s "$CAND" "$FIXTURE"

  setup apply-pipe-installed
  live_db
  candidate
  export STUB_SIGNAL_AT=5 STUB_SIGNAL=HUP
  run_closed_pipe
  check "installed: exit 129, not killed by SIGPIPE (got $RC)" eq "$RC" 129
  check "installed: new database in place" cmp -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$FIXTURE"
  check "installed: units start in start order" eq "$(starts)" "$START_ALL"
  check "installed: all units active" all_units_active
  check "installed: journal says it finished" grep -qx finished-after-interruption "$(journal_file)"
}

# ---- drill cases --------------------------------------------------------------

# make_wal_db <dir> <include_extra_in_snapshot_path>: creates a WAL-mode database
# with two tables (including NULL, int, float, text, blob) where an extra row is
# committed ONLY in accounts.sqlite3-wal (not checkpointed into accounts.sqlite3).
# Writes full snapshot (including WAL row) to $2 and pre-WAL snapshot to $3.
make_wal_db() {
  python3 -I - "$1" "$2" "$3" <<'PY'
import shutil
import sqlite3
import sys

data_dir, full_out, stale_out = sys.argv[1:4]
db_path = data_dir + "/accounts.sqlite3"

con = sqlite3.connect(db_path)
con.execute("PRAGMA journal_mode=WAL;")
con.execute("PRAGMA wal_autocheckpoint=0;")
con.execute("PRAGMA user_version=2;")
con.execute(
    "CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT NOT NULL,"
    " password_hash TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL,"
    " created_at TEXT NOT NULL)"
)
con.execute(
    "CREATE TABLE sessions (token_hash BLOB PRIMARY KEY, account_id INTEGER NOT NULL,"
    " note TEXT, score REAL)"
)
con.execute(
    "INSERT INTO accounts VALUES (1, 'alice', '$argon2id$SECRETHASHWAL1', 'root', 0, '2026-01-01T00:00:00Z')"
)
con.execute(
    "INSERT INTO sessions VALUES (?, 1, NULL, 1.5)",
    (b"\x00\x01\x02\xff",),
)
con.commit()
con.execute("PRAGMA wal_checkpoint(TRUNCATE);")
con.close()

# Pre-WAL snapshot (missing the upcoming WAL-only row).
shutil.copy2(db_path, stale_out)

# Add a second row without checkpointing so it lives only in -wal.
con = sqlite3.connect(db_path)
con.execute("PRAGMA wal_autocheckpoint=0;")
con.execute(
    "INSERT INTO accounts VALUES (2, 'bob-wal', '$argon2id$SECRETHASHWAL2', 'member', 0, '2026-01-02T00:00:00Z')"
)
con.commit()

# Build the full restored snapshot using SQLite backup API (includes WAL rows).
dst = sqlite3.connect(full_out)
con.backup(dst)
dst.close()

# Keep the WAL file on disk by exiting cleanly? Closing the last connection
# checkpoints WAL automatically, so copy the uncheckpointed db+wal+shm while open!
shutil.copy2(db_path, data_dir + "/.snap.db")
shutil.copy2(db_path + "-wal", data_dir + "/.snap.wal")
shutil.copy2(db_path + "-shm", data_dir + "/.snap.shm")
con.close()

# Restore the uncheckpointed db + wal + shm into data_dir.
shutil.move(data_dir + "/.snap.db", db_path)
shutil.move(data_dir + "/.snap.wal", db_path + "-wal")
shutil.move(data_dir + "/.snap.shm", db_path + "-shm")
PY
}

case_dev_drill() {
  setup dev-drill
  local RESTORE=$TMP/dev/restore-backup
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  # Leave production units present as sentinels.
  touch "$STUB_STATE/units/"{litestream-dev.service,litestream-dev.path,emotiona-dev.service}
  export STUB_LOG_SLEEP=1 STUB_FAST_SLEEP=1 STUB_LITESTREAM_LOG_CALL=1
  EMOTIONA_DRILL_FLUSH_SECONDS='' run_restore drill
  check "dev drill succeeded: $ERR" eq "$RC" 0
  check "dev drill reports success" grep -qx 'drill: ok' <<<"$OUT"
  check "dev flush covers both 60-second intervals" grep -qx 'sleep 125' "$STUB_STATE/calls"
  check "dev drill has its own systemd unit" grep -qx 'unit=emotiona-dev-restore-drill.service' "$STUB_STATE/systemd-run"
  check "dev stopped and started only dev units" eq "$(grep -E '^(stop|start) ' "$STUB_STATE/calls" | paste -sd ';')" \
    'stop emotiona-dev.service;stop litestream-dev.path;stop litestream-dev.service;start litestream-dev.service;start litestream-dev.path;start emotiona-dev.service'

  RESTORE=$RESTORE_SOURCE
  run_restore drill
  check "unknown installation directory rejected" eq "$RC" 64
}

case_drill_happy_path() {
  setup drill-ok
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  local before_stat
  before_stat=$(stat -c '%i:%s:%Y' "$EMOTIONA_DATA_DIR/accounts.sqlite3")

  export STUB_LOG_SLEEP=1 STUB_FAST_SLEEP=1 STUB_LITESTREAM_LOG_CALL=1
  run_restore drill --flush-seconds 2
  unset STUB_LOG_SLEEP STUB_FAST_SLEEP STUB_LITESTREAM_LOG_CALL

  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  local live_sha rest_sha
  live_sha=$(sed -n 's/^live-sha256: //p' <<<"$OUT")
  rest_sha=$(sed -n 's/^restored-sha256: //p' <<<"$OUT")
  check "live-sha256 is 64 hex" grep -Eq '^[0-9a-f]{64}$' <<<"$live_sha"
  check "restored-sha256 matches live-sha256" eq "$rest_sha" "$live_sha"
  check "tables count printed" grep -qx 'tables: 1' <<<"$OUT"
  check "rows count printed" grep -qx 'rows: 2' <<<"$OUT"
  check "ends with drill: ok" eq "$(tail -n1 <<<"$OUT")" "drill: ok"
  check "no password hashes printed" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "exact stop-flush-stop-restore-start order" eq "$(calls)" \
    "is-active litestream.service;is-active litestream.path;is-active emotiona.service;\
is-active emotiona-restore-drill.service;reset-failed emotiona-restore-drill.service;\
stop emotiona.service;is-active emotiona.service;sleep 2;\
stop litestream.path;stop litestream.service;\
is-active emotiona.service;is-active litestream.path;is-active litestream.service;\
litestream restore;is-active emotiona-restore-drill.service;\
start litestream.service;start litestream.path;start emotiona.service;\
is-active litestream.service;is-active litestream.path;is-active emotiona.service;"
  check "systemd-run passed unit, UMask, EnvironmentFile, and RuntimeMaxSec" eq "$(tr '\n' ' ' <"$STUB_STATE/systemd-run")" \
    "unit=emotiona-restore-drill.service UMask=0077 EnvironmentFile=$LITESTREAM_ENV RuntimeMaxSec=30 "
  check "all units active after drill" all_units_active
  check "live data directory completely untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "live db inode, size, mtime unchanged" eq "$(stat -c '%i:%s:%Y' "$EMOTIONA_DATA_DIR/accounts.sqlite3")" "$before_stat"
  check "drill directory cleaned up" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
  check "lock released" flock -n "$EMOTIONA_LOCK_FILE" true
}

case_drill_type_fidelity_and_edge_cases() {
  setup drill-types
  # Build a database covering: NULL vs '', int vs real, TEXT vs BLOB, invalid
  # UTF-8 in TEXT (never leaked in error!), embedded NUL, -0.0 vs 0.0, duplicate
  # rows, WITHOUT ROWID, quoted table name, and a table named sqliteXt (must NOT
  # be skipped by the sqlite_ filter).
  python3 -I - "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$CASE/same.sqlite3" "$CASE/diff-type.sqlite3" "$CASE/diff-sqlitex.sqlite3" <<'PY'
import sqlite3
import sys

live_p, same_p, diff_type_p, diff_sx_p = sys.argv[1:5]


def populate(path, variant="base"):
    con = sqlite3.connect(path)
    con.execute("PRAGMA application_id=12345;")
    con.execute(
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT NOT NULL,"
        " password_hash TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL,"
        " created_at TEXT NOT NULL)"
    )
    con.execute(
        "INSERT INTO accounts VALUES (1, 'root', '$argon2id$SECRETHASH', 'root', 0, '2026-01-01T00:00:00Z')"
    )
    con.execute('CREATE TABLE "odd""name" (k TEXT, v BLOB, n INTEGER, f REAL)')
    con.execute('INSERT INTO "odd""name" VALUES (?, ?, ?, ?)', (None, b"", 1, -0.0))
    con.execute('INSERT INTO "odd""name" VALUES (?, ?, ?, ?)', ("", b"abc\x00def", 1, 0.0))
    # Duplicate rows in a keyless table.
    con.execute("CREATE TABLE dupes (x)")
    con.execute("INSERT INTO dupes VALUES (1)")
    con.execute("INSERT INTO dupes VALUES (1)")
    con.execute("INSERT INTO dupes VALUES (1.0)")
    # WITHOUT ROWID table.
    con.execute("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID")
    con.execute("INSERT INTO kv VALUES ('a', '1')")
    con.execute("INSERT INTO kv VALUES ('b', '2')")
    # Table starting with sqliteX (underscore must NOT act as wildcard).
    con.execute("CREATE TABLE sqliteXt (v TEXT)")
    con.execute("INSERT INTO sqliteXt VALUES (?)", ("changed" if variant == "sqlitex" else "same",))
    # Table with invalid UTF-8 stored as TEXT vs BLOB.
    con.execute("CREATE TABLE raw_text (id INTEGER PRIMARY KEY, v)")
    if variant == "blob":
        # Same raw bytes stored as BLOB instead of TEXT: must differ!
        con.execute("INSERT INTO raw_text VALUES (1, ?)", (b"$arg\xffSECRETHASH_RAW",))
    else:
        con.execute("INSERT INTO raw_text VALUES (1, CAST(? AS TEXT))", (b"$arg\xffSECRETHASH_RAW",))
    con.commit()
    con.close()


populate(live_p, "base")
populate(same_p, "base")
populate(diff_type_p, "blob")
populate(diff_sx_p, "sqlitex")
PY

  STUB_FIXTURE=$CASE/same.sqlite3
  run_restore drill
  check "identical complex DB with invalid UTF-8 TEXT exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "no secret printed on complex match" test -z "$(grep -i 'SECRETHASH' <<<"$OUT$ERR")"

  STUB_FIXTURE=$CASE/diff-type.sqlite3
  run_restore drill
  check "TEXT vs BLOB with identical invalid UTF-8 bytes fails (got $RC: $ERR)" eq "$RC" 1
  check "TEXT vs BLOB names raw_text table" grep -q "table raw_text:" <<<"$ERR"
  check "invalid UTF-8 TEXT never leaks secret" test -z "$(grep -i 'SECRETHASH' <<<"$OUT$ERR")"

  STUB_FIXTURE=$CASE/diff-sqlitex.sqlite3
  run_restore drill
  check "sqliteXt table difference is caught (got $RC: $ERR)" eq "$RC" 1
  check "sqliteXt table named in diff" grep -q "table sqliteXt:" <<<"$ERR"
}

case_drill_wal_uncheckpointed_rows() {
  setup drill-wal
  make_wal_db "$EMOTIONA_DATA_DIR" "$CASE/full.sqlite3" "$CASE/stale.sqlite3"
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  check "wal file exists and is non-empty" test -s "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal"

  # Restored backup includes the WAL-only row -> drill matches.
  STUB_FIXTURE=$CASE/full.sqlite3
  run_restore drill
  check "wal match exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "wal match reports 2 tables" grep -qx 'tables: 2' <<<"$OUT"
  check "wal match reports 3 rows (including WAL row)" grep -qx 'rows: 3' <<<"$OUT"
  check "wal match ends with drill: ok" eq "$(tail -n1 <<<"$OUT")" "drill: ok"
  check "wal match leaves live db, -wal and -shm untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "wal match cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
  check "wal match never prints hashes" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"

  # Restored backup misses the WAL-only row -> drill fails with mismatch.
  STUB_FIXTURE=$CASE/stale.sqlite3
  run_restore drill
  check "wal mismatch exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "wal mismatch reports mismatch" grep -q "drill mismatch" <<<"$ERR"
  check "wal mismatch names accounts table and row counts" grep -q "table accounts: live=2 rows.*, restored=1 rows" <<<"$ERR"
  check "wal mismatch never prints hashes" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  check "wal mismatch restarts all units" all_units_active
  check "wal mismatch leaves live files untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "wal mismatch cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
}

case_drill_mismatch_and_schema_drift() {
  setup drill-diff
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" old
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  # FIXTURE has tag "new" (same row count 2, different row values & password hashes).
  run_restore drill
  check "value mismatch exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "value mismatch says drill mismatch" grep -q "drill mismatch" <<<"$ERR"
  check "value mismatch names accounts table" grep -q "table accounts: live=2 rows.*, restored=2 rows" <<<"$ERR"
  check "value mismatch never prints hashes" test -z "$(grep -i 'SECRETHASH\|argon' <<<"$OUT$ERR")"
  # shellcheck disable=SC2016
  check "value mismatch prints no drill: ok" bash -c '! grep -q "^drill: ok$" <<<"$1"' _ "$OUT"
  check "value mismatch restarts all units" all_units_active
  check "value mismatch leaves live files untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "value mismatch cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Schema / user_version drift is caught even when rows match.
  cp "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$CASE/ver.sqlite3"
  python3 -I -c 'import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute("PRAGMA user_version=9;"); c.commit(); c.close()' "$CASE/ver.sqlite3"
  STUB_FIXTURE=$CASE/ver.sqlite3
  run_restore drill
  check "user_version drift exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "user_version drift reports schema differs" grep -q "schema differs" <<<"$ERR"

  # Corrupt restored backup fails cleanly and restarts units.
  STUB_FIXTURE=$TMP/corrupt.sqlite3
  run_restore drill
  check "corrupt restored exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "corrupt restored mentions integrity" grep -qi "integrity" <<<"$ERR"
  check "corrupt restored restarts all units" all_units_active
  check "corrupt restored cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Missing accounts table in restored backup fails cleanly.
  STUB_FIXTURE=$TMP/noaccounts.sqlite3
  run_restore drill
  check "missing accounts table exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "missing accounts table says so" grep -q "no accounts table" <<<"$ERR"
  check "missing accounts table restarts all units" all_units_active
}

case_drill_bad_arguments_and_preflight() {
  setup drill-args
  local args
  local -a bad
  for args in "--flush-seconds" "--flush-seconds -1" "--flush-seconds 01" "--flush-seconds abc" \
    "--flush-seconds 10000" "--other" "--flush-seconds 1 --flush-seconds 2" "extra"; do
    read -r -a bad <<<"$args"
    run_restore drill "${bad[@]}"
    check "drill $args exits 64 (got $RC)" eq "$RC" 64
  done
  EMOTIONA_DRILL_FLUSH_SECONDS=bad run_restore drill
  check "bad EMOTIONA_DRILL_FLUSH_SECONDS exits 64 (got $RC)" eq "$RC" 64
  check "no services touched on bad args" eq "$(calls)" ""

  # Non-root refused.
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  STUB_UID=1000 run_restore drill
  check "non-root drill exits 1 (got $RC)" eq "$RC" 1
  check "non-root touches no services" eq "$(calls)" ""

  # Missing live database refused before stopping anything.
  rm -f "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  run_restore drill
  check "missing live db exits 1 (got $RC)" eq "$RC" 1
  check "missing live db says not found" grep -q "live database not found" <<<"$ERR"
  check "missing live db touches no services" eq "$(calls)" ""

  # Symlinked live db or sidecar refused before stopping anything.
  ln -s "$FIXTURE" "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  run_restore drill
  check "symlink live db exits 1 (got $RC)" eq "$RC" 1
  check "symlink live db mentions symlink" grep -q "symlink" <<<"$ERR"
  check "symlink live db touches no services" eq "$(calls)" ""
  rm -f "$EMOTIONA_DATA_DIR/accounts.sqlite3"

  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  ln -s "$FIXTURE" "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal"
  run_restore drill
  check "symlink -wal exits 1 (got $RC)" eq "$RC" 1
  check "symlink -wal touches no services" eq "$(calls)" ""
  rm -f "$EMOTIONA_DATA_DIR/accounts.sqlite3-wal"

  # Lock contention exits 75 before stopping anything.
  flock -o "$EMOTIONA_LOCK_FILE" sleep 30 &
  echo $! >"$CASE/lock-holder.pid"
  for _ in $(seq 1 50); do
    flock -n "$EMOTIONA_LOCK_FILE" true 2>/dev/null || break
    sleep 0.1
  done
  run_restore drill
  check "lock held exits 75 (got $RC)" eq "$RC" 75
  check "lock held touches no services" eq "$(calls)" ""
  stop_holders

  # Fresh setup for remaining preflight checks (no lock-holder residue).
  setup drill-preflight-more
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new

  # Symlinked data directory refused.
  local real_data=$CASE/real-data
  mv "$EMOTIONA_DATA_DIR" "$real_data"
  ln -s "$real_data" "$EMOTIONA_DATA_DIR"
  run_restore drill
  check "symlink data dir exits 1 (got $RC)" eq "$RC" 1
  check "symlink data dir touches no services" eq "$(calls)" ""
  rm -f "$EMOTIONA_DATA_DIR"
  mv "$real_data" "$EMOTIONA_DATA_DIR"

  # FIFO in place of live database refused before stopping anything.
  rm -f "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  mkfifo "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  run_restore drill
  check "fifo live db exits 1 (got $RC)" eq "$RC" 1
  check "fifo live db touches no services" eq "$(calls)" ""
  rm -f "$EMOTIONA_DATA_DIR/accounts.sqlite3"
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new

  # Inactive litestream.service refused before stopping the app.
  rm -f "$STUB_STATE/units/litestream.service"
  run_restore drill
  check "inactive litestream exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "inactive litestream explains why" grep -q "litestream.service is not active" <<<"$ERR"
  check "inactive litestream stops nothing" no_calls_matching '^stop'
  touch "$STUB_STATE/units/litestream.service"

  # Unknown unit state refused before stopping anything.
  : >"$STUB_STATE/calls"
  printf 'activating\n' >"$STUB_STATE/report/litestream.service"
  run_restore drill
  check "unknown unit state exits 1 (got $RC)" eq "$RC" 1
  check "unknown unit state touches no stop" no_calls_matching '^stop'
  rm -f "$STUB_STATE/report/litestream.service"

  # Stale drill-* directory swept under lock while apply's stamped dir stays intact.
  mkdir -m 0700 "$EMOTIONA_RESTORE_ROOT" "$EMOTIONA_RESTORE_ROOT/drill-20260101T000000Z.stale1" \
    "$EMOTIONA_RESTORE_ROOT/20260101T000000Z"
  printf 'leftover\n' >"$EMOTIONA_RESTORE_ROOT/drill-20260101T000000Z.stale1/accounts.sqlite3"
  printf 'keep\n' >"$EMOTIONA_RESTORE_ROOT/20260101T000000Z/accounts.sqlite3"
  run_restore drill
  check "drill after stale sweep exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "stale drill dir removed" test ! -e "$EMOTIONA_RESTORE_ROOT/drill-20260101T000000Z.stale1"
  check "apply stamped dir untouched" test -f "$EMOTIONA_RESTORE_ROOT/20260101T000000Z/accounts.sqlite3"
}

case_drill_failures_and_inactive_units() {
  # Stop failure restarts previously stopped units.
  setup drill-stop-fail
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  export STUB_FAIL_STOP=litestream.service
  run_restore drill
  unset STUB_FAIL_STOP
  check "stop fail exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "stop fail restarts all units" all_units_active
  check "stop fail cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Unit still active after stop aborts and restarts units.
  setup drill-still-active
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  export STUB_STILL_ACTIVE=emotiona.service
  run_restore drill
  unset STUB_STILL_ACTIVE
  check "still active exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "still active restarts all units" all_units_active
  check "still active cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Open file holder aborts drill and restarts all units.
  setup drill-holder
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  mkdir -p "$EMOTIONA_PROC_ROOT/4242/fd"
  ln -s "$EMOTIONA_DATA_DIR/accounts.sqlite3" "$EMOTIONA_PROC_ROOT/4242/fd/3"
  run_restore drill
  check "open holder exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "open holder names pid" grep -q 4242 <<<"$ERR"
  check "open holder restarts all units" all_units_active
  check "open holder cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # litestream restore failure still restarts all units.
  setup drill-restore-fail
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  export STUB_LITESTREAM_FAIL=1
  run_restore drill
  unset STUB_LITESTREAM_FAIL
  check "litestream fail exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "litestream fail restarts all units" all_units_active
  check "litestream fail cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Hung litestream restore hits timeout, stops transient unit, restarts all units.
  setup drill-restore-timeout
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  export STUB_DETACH_RESTORE=1 STUB_LITESTREAM_HANG=1 EMOTIONA_DRILL_RESTORE_TIMEOUT=1
  local started=$SECONDS elapsed
  run_restore drill
  elapsed=$((SECONDS - started))
  unset STUB_DETACH_RESTORE STUB_LITESTREAM_HANG
  check "hung restore exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "hung restore timed out promptly (${elapsed}s)" test "$elapsed" -lt 6
  check "hung restore mentions timeout" grep -q "timed out" <<<"$ERR"
  check "hung restore stopped transient unit" grep -qx "stop emotiona-restore-drill.service" "$STUB_STATE/calls"
  check "hung restore restarts all units" all_units_active
  check "hung restore cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Restart failure fails the drill even when hashes match.
  setup drill-start-fail
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  export STUB_FAIL_START=emotiona.service
  run_restore drill
  unset STUB_FAIL_START
  check "start fail exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "start fail explains restart error" grep -q "failed to restart" <<<"$ERR"
  check "start fail cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Inactive emotiona.service stays inactive (while litestream.service is active).
  setup drill-emotiona-inactive
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  rm -f "$STUB_STATE/units/emotiona.service"
  run_restore drill
  check "inactive emotiona drill exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "emotiona not started" no_calls_matching "start emotiona.service"
  check "litestream units restarted" eq "$(starts)" "start litestream.service;start litestream.path;"
  check "emotiona stays inactive" test ! -e "$STUB_STATE/units/emotiona.service"
}

case_drill_signal_recovery() {
  local sig code
  for sig in TERM INT HUP; do
    case "$sig" in
      TERM) code=143 ;;
      INT) code=130 ;;
      HUP) code=129 ;;
    esac
    setup "drill-sig-sleep-$sig"
    make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
    cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
    export STUB_SLEEP_SIGNAL=$sig
    local started=$SECONDS elapsed
    run_restore drill --flush-seconds 30
    elapsed=$((SECONDS - started))
    unset STUB_SLEEP_SIGNAL
    check "$sig during flush exits $code (got $RC: $ERR)" eq "$RC" "$code"
    check "$sig during flush aborted promptly (${elapsed}s)" test "$elapsed" -lt 5
    check "$sig during flush restarts all units" all_units_active
    check "$sig during flush leaves live files untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
    check "$sig during flush cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
  done

  # Detached restore unit interrupted by SIGTERM: aborts promptly, stops the
  # detached transient unit BEFORE remove_run so it cannot recreate files later!
  setup drill-sig-restore-detached
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  export STUB_DETACH_RESTORE=1 STUB_LITESTREAM_SIGNAL=TERM STUB_LITESTREAM_LATE_WRITE=1
  local started=$SECONDS elapsed
  # shellcheck disable=SC2016
  bash -c 'echo $$ >"$STUB_STATE/drill-pid"; exec bash "$1" drill' _ "$RESTORE" >"$CASE/out" 2>"$CASE/stderr"
  RC=$?
  elapsed=$((SECONDS - started))
  ERR=$(cat "$CASE/stderr")
  unset STUB_DETACH_RESTORE STUB_LITESTREAM_SIGNAL STUB_LITESTREAM_LATE_WRITE
  # Wait past the detached unit's 0.5s late-write delay to verify it was truly killed.
  /usr/bin/sleep 0.8
  check "signal during detached restore exits 143 (got $RC: $ERR)" eq "$RC" 143
  check "signal during detached restore aborted promptly (${elapsed}s)" test "$elapsed" -lt 5
  check "detached transient unit was stopped" grep -qx "stop emotiona-restore-drill.service" "$STUB_STATE/calls"
  check "signal during restore restarts all units in order" eq "$(starts)" "$START_ALL"
  check "signal during restore leaves all units active" all_units_active
  check "signal during restore leaves live files untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "detached unit did not recreate files under restore root" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"

  # Closed stdout/stderr pipe during interrupted drill still restarts units and cleans up.
  setup drill-sig-closed-pipe
  make_db "$EMOTIONA_DATA_DIR/accounts.sqlite3" new
  cp -a "$EMOTIONA_DATA_DIR" "$CASE/data-before"
  export STUB_SLEEP_SIGNAL=HUP
  python3 -I -c '
import os, subprocess, sys
r, w = os.pipe()
os.close(r)
sys.exit(subprocess.run(sys.argv[1:], stdout=w, stderr=w).returncode)
' bash "$RESTORE" drill --flush-seconds 30
  RC=$?
  unset STUB_SLEEP_SIGNAL
  check "closed pipe exits 129 (got $RC)" eq "$RC" 129
  check "closed pipe restarts all units" all_units_active
  check "closed pipe leaves live files untouched" diff -r --no-dereference "$CASE/data-before" "$EMOTIONA_DATA_DIR"
  check "closed pipe cleans up drill dir" test -z "$(ls -A "$EMOTIONA_RESTORE_ROOT")"
}

CASES=(
  case_usage
  case_requires_root
  case_preview_happy_path
  case_preview_bad_arguments
  case_preview_corrupt
  case_preview_failures_clean_up
  case_preview_refuses_bad_restore_root
  case_apply_happy_path
  case_apply_emotiona_was_stopped
  case_apply_fresh_server
  case_apply_lock_held
  case_apply_stop_fails
  case_apply_unit_state_unknown_at_record
  case_apply_unit_state_unknown_after_stop
  case_apply_open_file
  case_apply_open_file_by_inode
  case_apply_unreadable_fd_refuses
  case_apply_proc_unavailable
  case_apply_path_chain
  case_apply_root_chain
  case_apply_different_device
  case_apply_bad_digest
  case_apply_sha256sum_fails
  case_apply_install_fails
  case_apply_start_fails
  case_apply_refuses_symlinked_db_files
  case_apply_signal_undo
  case_apply_signal_after_install
  case_apply_signal_undo_fails
  case_apply_signal_with_closed_pipe
  case_dev_drill
  case_drill_happy_path
  case_drill_type_fidelity_and_edge_cases
  case_drill_wal_uncheckpointed_rows
  case_drill_mismatch_and_schema_drift
  case_drill_bad_arguments_and_preflight
  case_drill_failures_and_inactive_units
  case_drill_signal_recovery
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

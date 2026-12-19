#!/usr/bin/env bash
# Restore the Emotiona accounts database from its Litestream backup.
#
# Installed as /usr/local/lib/emotiona/restore-backup and run as root.
#
# Design: the backup user takes no part in a restore. Everything root reads,
# checks, chowns or moves lives under $RESTORE_ROOT (root-only, mode 700), so
# nobody else can swap a path under root's feet.
#
# Usage:
#   restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]
#       Runs `litestream restore` as root (with only the credentials file added
#       to its environment) into a new root-only run dir
#       $RESTORE_ROOT/<stamp>/accounts.sqlite3, checks it, and prints
#       `restored: <path>`, `sha256: <hex>`, the accounts and their count, and
#       the exact apply command. Changes nothing that is live. Any failure
#       removes the run dir. Works on a fresh server (no live database).
#   restore-backup apply <path printed by preview> <sha256 printed by preview>
#       Refuses unless the path is $RESTORE_ROOT/<stamp>/accounts.sqlite3 in a
#       chain of non-symlink, root-owned, mode-700 dirs, RESTORE_ROOT and the
#       data dir are on one device, and the file has that sha256 and passes the
#       checks. Then it stops the app and backups, moves the live database aside
#       into <run dir>/replaced and renames the previewed file into place (no
#       copy), then starts the units again.
#   restore-backup drill [--flush-seconds <seconds>]
#       Non-destructive restore drill. Holds the deploy lock, requires
#       litestream.service to be active, stops emotiona.service, waits for
#       Litestream to flush (default 25 s), stops litestream.path and
#       litestream.service, verifies no open holders, copies the stopped live
#       database (+ -wal) into a root-only drill dir without touching live
#       files, restores the latest backup via a bounded transient systemd unit
#       (default 120 s timeout) into that drill dir, stops/confirms the
#       transient unit, restarts the previously active units, and compares
#       integrity and canonical schema + full-row SHA-256 between live and
#       restored copies. Sweeps stale drill-* dirs under lock, removes its own
#       drill dir on exit, and fails on any mismatch or restart error.
#
# Stop order: emotiona.service, litestream.path, litestream.service. The app
# stops writing first, then Litestream's shutdown sync flushes the final writes.
# Start order, on success and on every failure or rollback path:
# litestream.service, litestream.path, then emotiona.service if it was active.
# A rollback starts only the units that were active before; after the new
# database is installed, litestream.service and litestream.path are always
# started (a fresh server had them stopped).
#
# Once the first unit is stopped, SIGTERM, SIGINT and SIGHUP (and an unexpected
# exit) are handled, and SIGPIPE is ignored so a closed stdout or stderr cannot
# kill the recovery: before the new database is installed the moved files are
# put back and the previous units restart; after it, the units are started.
# Repeated signals are ignored while that runs. The progress is journalled in
# <run dir>/journal: moved, installed, start-failed <unit>, started,
# rolled-back, rollback-incomplete <names>, finished-after-interruption.
#
# Exit codes: 0 done, 1 failed, 64 bad usage, 75 an activation or restore holds
# the lock, 129/130/143 interrupted by SIGHUP/SIGINT/SIGTERM (128 + the signal,
# after the rollback or after finishing the start).
#
# The EMOTIONA_*, LITESTREAM_* variables exist only for the test harness (data
# dir, backup state dir, restore root, lock file, proc root, app user). In
# production sudo resets the environment, so the defaults always apply.
set -euo pipefail
umask 077

# Instance defaults, selected by the resolved installed helper directory.
case $(dirname "$(readlink -f "$0")") in
  /usr/local/lib/emotiona)
    APP=emotiona
    STREAM=litestream
    DEFAULT_RESTORE_ROOT=/var/lib/emotiona-restore
    DEFAULT_FLUSH_SECONDS=25
    ;;
  /usr/local/lib/emotiona-dev)
    APP=emotiona-dev
    STREAM=litestream-dev
    DEFAULT_RESTORE_ROOT=/var/lib/emotiona-restore-dev
    DEFAULT_FLUSH_SECONDS=125
    ;;
  *)
    printf 'restore-backup: unknown installation directory\n' >&2
    exit 64
    ;;
esac

HELPER=/usr/local/lib/$APP/restore-backup
APP_SERVICE=$APP.service
BACKUP_SERVICE=$STREAM.service
BACKUP_PATH=$STREAM.path
DATA=${EMOTIONA_DATA_DIR:-/var/lib/$APP/data}
STATE=${EMOTIONA_BACKUP_STATE:-/var/lib/$APP-backup}
RESTORE_ROOT=${EMOTIONA_RESTORE_ROOT:-$DEFAULT_RESTORE_ROOT}
LOCK_FILE=${EMOTIONA_LOCK_FILE:-/run/lock/$APP-activate.lock}
PROC_ROOT=${EMOTIONA_PROC_ROOT:-/proc}
CONFIG=${LITESTREAM_CONFIG:-/etc/$APP/litestream.yml}
CREDENTIALS=${LITESTREAM_ENV:-/etc/$APP/litestream.env}
LITESTREAM=${LITESTREAM_BIN:-/usr/local/bin/litestream}
APP_USER=${EMOTIONA_USER:-$APP}
DRILL_FLUSH_SECONDS=${EMOTIONA_DRILL_FLUSH_SECONDS:-$DEFAULT_FLUSH_SECONDS}
DRILL_RESTORE_TIMEOUT=${EMOTIONA_DRILL_RESTORE_TIMEOUT:-120}
DRILL_RESTORE_UNIT=${EMOTIONA_DRILL_RESTORE_UNIT:-$APP-restore-drill.service}

DB=$DATA/accounts.sqlite3
META=$STATE/accounts.sqlite3-litestream # apply moves it aside
UNITS=("$BACKUP_SERVICE" "$BACKUP_PATH" "$APP_SERVICE")      # start order
STOP_ORDER=("$APP_SERVICE" "$BACKUP_PATH" "$BACKUP_SERVICE") # stop order

TIMESTAMP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
TXID_RE='^[0-9a-f]{16}$'
STAMP_RE='^[0-9]{8}T[0-9]{6}Z$'
SHA_RE='^[0-9a-f]{64}$'
FLUSH_SECONDS_RE='^(0|[1-9][0-9]{0,3})$'
RESTORE_TIMEOUT_RE='^[1-9][0-9]{0,3}$'

log() { printf '%s\n' "$*" >&2 || true; }
die() {
  log "restore-backup: $*"
  exit 1
}

usage() {
  log "usage: restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]"
  log "       restore-backup apply <path printed by preview> <sha256 printed by preview>"
  log "       restore-backup drill [--flush-seconds <0..9999>]"
  exit 64
}

stamp() { date -u +%Y%m%dT%H%M%SZ; }

# The lock fd is closed so a started unit cannot inherit the lock.
sctl() { systemctl "$@" 9>&-; }

# unit_state <unit>: what `systemctl is-active` prints, whatever its exit status.
unit_state() {
  local out
  out=$(sctl is-active "$1" 2>/dev/null) || true
  printf '%s' "$out"
}

# sha_of <file>: the lowercase hex sha256.
sha_of() {
  local out
  out=$(sha256sum -- "$1") || die "could not hash $1"
  printf '%s' "${out%% *}"
}

# require_private_dir <dir>: not a symlink, a dir, owned by the running uid
# (-O, the same as comparing with `id -u`), mode 700.
require_private_dir() {
  local dir=$1
  if [ -L "$dir" ]; then die "$dir is a symlink; refusing to use it"; fi
  [ -d "$dir" ] || die "$dir is not a directory"
  [ -O "$dir" ] || die "$dir is not owned by uid $(id -u)"
  [ "$(stat -c %a -- "$dir")" = 700 ] || die "$dir must have mode 700"
}

# prepare_restore_root: the root-only dir that holds every run dir.
prepare_restore_root() {
  if [ -L "$RESTORE_ROOT" ]; then die "$RESTORE_ROOT is a symlink; refusing to use it"; fi
  if [ -e "$RESTORE_ROOT" ]; then
    require_private_dir "$RESTORE_ROOT"
  else
    mkdir -m 0700 -- "$RESTORE_ROOT" || die "could not create $RESTORE_ROOT"
  fi
}

# check_db <file>: integrity and the accounts table, read without touching the file.
check_db() {
  local file=$1 uri out
  uri="file:$file?immutable=1"
  out=$(sqlite3 -readonly "$uri" 'PRAGMA integrity_check;' 2>&1) || out="sqlite3 failed: $out"
  [ "$out" = ok ] || die "$file failed the integrity check: $out"
  out=$(sqlite3 -readonly "$uri" "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'accounts';" 2>&1) ||
    die "could not read $file: $out"
  [ "$out" = 1 ] || die "$file has no accounts table"
}

# list_accounts <file>: username|role|disabled lines and the count. Never hashes.
list_accounts() {
  local uri="file:$1?immutable=1" rows count
  rows=$(sqlite3 -readonly "$uri" 'SELECT username, role, disabled FROM accounts ORDER BY id;') ||
    die "could not list the accounts in $1"
  count=$(sqlite3 -readonly "$uri" 'SELECT count(*) FROM accounts;') || die "could not count the accounts in $1"
  if [ -n "$rows" ]; then printf '%s\n' "$rows"; fi
  printf 'accounts: %s\n' "$count"
}

require_root() {
  [ "$(id -u)" = 0 ] || die "must run as root"
}

RUN="" # the run dir: $RESTORE_ROOT/<stamp>

remove_run() {
  if [ -n "$RUN" ]; then rm -rf -- "$RUN" || log "restore-backup: could not remove $RUN"; fi
}

preview() {
  local -a pick=()
  while [ "$#" -gt 0 ]; do
    [ "${#pick[@]}" -eq 0 ] || usage
    case "$1" in
      --timestamp)
        if [ "$#" -lt 2 ] || [[ ! $2 =~ $TIMESTAMP_RE ]]; then usage; fi
        pick=(-timestamp "$2")
        ;;
      --txid)
        if [ "$#" -lt 2 ] || [[ ! $2 =~ $TXID_RE ]]; then usage; fi
        pick=(-txid "$2")
        ;;
      *) usage ;;
    esac
    shift 2
  done
  require_root

  prepare_restore_root
  RUN=$RESTORE_ROOT/$(stamp)
  mkdir -m 0700 -- "$RUN" || die "could not create $RUN"
  # Any failure from here on removes the run dir.
  trap remove_run EXIT
  local out=$RUN/accounts.sqlite3

  # Root runs litestream; only it gets the credentials file.
  systemd-run --quiet --pipe --wait --collect \
    -p UMask=0077 -p "EnvironmentFile=$CREDENTIALS" \
    "$LITESTREAM" restore -config "$CONFIG" "${pick[@]}" -o "$out" "$DB" ||
    die "litestream restore failed"
  if [ ! -f "$out" ] || [ -L "$out" ]; then die "litestream did not write a regular file at $out"; fi
  check_db "$out"

  local sha accounts
  sha=$(sha_of "$out")
  accounts=$(list_accounts "$out")
  trap - EXIT
  printf 'restored: %s\n' "$out"
  printf 'sha256: %s\n' "$sha"
  printf '%s\n' "$accounts"
  printf 'apply with: sudo %s apply %s %s\n' "$HELPER" "$out" "$sha"
}

# ---- apply --------------------------------------------------------------------

declare -A WAS_ACTIVE=()
CAND_FILE="" # the previewed file, installed by rename
JOURNAL=""   # progress journal
REPLACED=""  # where the replaced live files go
MOVED=()     # names moved into $REPLACED, in order
PENDING_NAME="" # a move that may have finished without being recorded yet
INSTALLED=0
IN_CRITICAL=0
HOLDERS=""
HOLD_PROBLEM=""

journal() {
  printf '%s\n' "$*" >>"$JOURNAL" || log "restore-backup: could not write $JOURNAL"
}

# cleanup_created: remove what apply made (never the previewed file) when it
# refuses or fails before anything has moved.
cleanup_created() {
  if [ -n "$JOURNAL" ]; then rm -f -- "$JOURNAL" || true; fi
  if [ -n "$REPLACED" ]; then rmdir -- "$REPLACED" 2>/dev/null || true; fi
}

# refuse <message>: nothing has been stopped; exit 1 (the EXIT trap cleans up).
refuse() {
  log "restore-backup: $*"
  exit 1
}

# start_previous: start the units that were active before, in start order.
start_previous() {
  local unit failed=0
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]}" = 1 ]; then
      sctl start "$unit" || {
        log "could not start $unit"
        journal "start-failed $unit"
        failed=1
      }
    fi
  done
  return "$failed"
}

# start_final: after the new database is installed. Litestream always starts;
# the app only if it was active.
start_final() {
  local unit failed=0
  for unit in "${UNITS[@]}"; do
    if [ "$unit" != "$APP_SERVICE" ] || [ "${WAS_ACTIVE[$unit]}" = 1 ]; then
      sctl start "$unit" || {
        log "could not start $unit"
        journal "start-failed $unit"
        failed=1
      }
    fi
  done
  return "$failed"
}

# leave_critical: stop handling signals and the exit trap (repeats are ignored).
leave_critical() {
  trap '' TERM INT HUP
  trap - EXIT
  IN_CRITICAL=0
}

# stop_failed <reason>: nothing has moved yet. Start every unit that was active
# before and is not now (best effort), report each unit's state, exit 1.
stop_failed() {
  local reason=$1 unit state before
  leave_critical
  log "restore-backup: $reason; nothing was moved"
  for unit in "${UNITS[@]}"; do
    state=$(unit_state "$unit")
    if [ "${WAS_ACTIVE[$unit]}" = 1 ] && [ "$state" != active ]; then
      sctl start "$unit" || log "restore-backup: could not start $unit"
    fi
  done
  for unit in "${UNITS[@]}"; do
    state=$(unit_state "$unit")
    before=inactive
    if [ "${WAS_ACTIVE[$unit]}" = 1 ]; then before=active; fi
    log "restore-backup: $unit is ${state:-unknown} now (was $before)"
  done
  cleanup_created
  exit 1
}

# back_out <reason>: units are stopped but nothing has moved. Start the previous
# units again and exit 1.
back_out() {
  leave_critical
  log "restore-backup: $1; nothing was changed"
  start_previous || log "restore-backup: some units did not start; check systemctl status"
  cleanup_created
  exit 1
}

source_of() {
  case "$1" in
    accounts.sqlite3-litestream) printf '%s' "$META" ;;
    *) printf '%s' "$DATA/$1" ;;
  esac
}

was_moved() {
  local n
  for n in "${MOVED[@]}"; do
    if [ "$n" = "$1" ]; then return 0; fi
  done
  return 1
}

record_moved() {
  local name=$1
  if ! was_moved "$name"; then
    MOVED+=("$name")
    journal "moved $name $(source_of "$name") $REPLACED/$name"
  fi
  PENDING_NAME=""
}

mark_installed() {
  INSTALLED=1
  journal installed
}

# reconcile_progress: a signal can be handled right after a mv returned, before
# the step was recorded. Look at the files to find out what really happened.
reconcile_progress() {
  if [ -n "$PENDING_NAME" ]; then
    local src dest
    src=$(source_of "$PENDING_NAME")
    dest=$REPLACED/$PENDING_NAME
    if [ ! -e "$src" ] && [ ! -L "$src" ] && { [ -e "$dest" ] || [ -L "$dest" ]; }; then
      record_moved "$PENDING_NAME"
    fi
    PENDING_NAME=""
  fi
  if [ "$INSTALLED" != 1 ] && [ ! -e "$CAND_FILE" ] && [ -e "$DB" ]; then
    mark_installed
  fi
}

# manual_recovery <pending names...>: exact commands, built from what the journal records.
manual_recovery() {
  local name unit
  log "restore-backup: put the rest back by hand, in this order, then start the units:"
  for name in "$@"; do
    log "  mv -T -- $(printf '%q' "$REPLACED/$name") $(printf '%q' "$(source_of "$name")")"
  done
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]}" = 1 ]; then log "  systemctl start $unit"; fi
  done
  log "restore-backup: progress journal: $JOURNAL"
}

# roll_back <reason> <exit code>: put the old files back in reverse order
# without overwriting anything, restart the previous units.
roll_back() {
  local reason=$1 code=$2 i name src dest
  local -a pending=()
  for ((i = ${#MOVED[@]} - 1; i >= 0; i--)); do
    name=${MOVED[i]}
    src=$(source_of "$name")
    dest=$REPLACED/$name
    if [ -e "$src" ] || [ -L "$src" ]; then
      log "$src exists again; leaving $dest where it is"
      pending+=("$name")
      continue
    fi
    mv -T -- "$dest" "$src" || {
      log "could not move $dest back to $src"
      pending+=("$name")
    }
  done
  log "restore-backup: $reason"
  if [ "${#pending[@]}" -ne 0 ]; then
    journal "rollback-incomplete ${pending[*]}"
    log "restore-backup: the old database could not be put back completely; nothing was started"
    manual_recovery "${pending[@]}"
    exit "$code"
  fi
  journal rolled-back
  log "restore-backup: the old database was put back unchanged"
  start_previous || log "restore-backup: some units did not start; check systemctl status"
  exit "$code"
}

# abort_critical <exit code> <reason>: a failure, a signal or an unexpected exit
# between the first stop and the units being started.
abort_critical() {
  local code=$1 reason=$2
  leave_critical
  reconcile_progress
  if [ "$INSTALLED" = 1 ]; then
    journal finished-after-interruption
    log "restore-backup: $reason; the restored database is already in place, so the units are being started"
    start_final || log "restore-backup: some units did not start; check systemctl status"
    log "restore-backup: the replaced files are in $REPLACED (journal $JOURNAL)"
    exit "$code"
  fi
  roll_back "$reason" "$code"
}

# undo <reason>: a failed step; same as an interruption with exit 1.
undo() { abort_critical 1 "$1"; }

on_signal() { abort_critical "$1" "interrupted by $2"; }

on_exit() {
  local rc=$?
  [ "$IN_CRITICAL" = 1 ] || return 0
  [ "$rc" -ne 0 ] || rc=1
  abort_critical "$rc" "stopped unexpectedly (status $rc)"
}

# enter_critical: from here to the units being started. A closed stdout or
# stderr must not kill the recovery, so SIGPIPE stays ignored to the end.
enter_critical() {
  IN_CRITICAL=1
  trap '' PIPE
  trap 'on_signal 143 SIGTERM' TERM
  trap 'on_signal 130 SIGINT' INT
  trap 'on_signal 129 SIGHUP' HUP
  trap on_exit EXIT
}

# scan_holders: sets HOLDERS to the PIDs that hold the database, -wal or -shm
# open (compared by device and inode, so another path or hard link counts too),
# and HOLD_PROBLEM when it cannot tell. The proc listing must work and be
# non-empty. A stat failure is fine only when the fd entry is gone; an fd dir
# that cannot be listed while the pid exists is not.
scan_holders() {
  HOLDERS=""
  HOLD_PROBLEM=""
  local -a ids=()
  local f id piddir pid fd fid seen=0
  for f in "$DB" "$DB-wal" "$DB-shm"; do
    if [ -e "$f" ]; then
      id=$(stat -L -c %d:%i -- "$f") || {
        HOLD_PROBLEM="could not stat $f"
        return 0
      }
      ids+=("$id")
    fi
  done
  # No database files: nothing can hold them.
  [ "${#ids[@]}" -gt 0 ] || return 0

  if [ ! -d "$PROC_ROOT" ] || ! ls -A -- "$PROC_ROOT" >/dev/null 2>&1; then
    HOLD_PROBLEM="could not read $PROC_ROOT"
    return 0
  fi
  shopt -s nullglob
  for piddir in "$PROC_ROOT"/[0-9]*; do
    pid=${piddir##*/}
    seen=$((seen + 1))
    case $pid in "$$" | "$BASHPID") continue ;; esac
    [ -e "$piddir" ] || continue
    if ! ls -A -- "$piddir/fd" >/dev/null 2>&1; then
      if [ -e "$piddir" ]; then
        HOLD_PROBLEM="could not list $piddir/fd"
        shopt -u nullglob
        return 0
      fi
      continue
    fi
    for fd in "$piddir"/fd/*; do
      if fid=$(stat -L -c %d:%i -- "$fd" 2>/dev/null); then
        for id in "${ids[@]}"; do
          if [ "$fid" = "$id" ]; then
            HOLDERS+=" $pid"
            break 2
          fi
        done
      elif [ -e "$fd" ] || [ -L "$fd" ]; then
        HOLD_PROBLEM="could not stat $fd"
        shopt -u nullglob
        return 0
      fi
    done
  done
  shopt -u nullglob
  if [ "$seen" -eq 0 ]; then HOLD_PROBLEM="$PROC_ROOT lists no processes"; fi
}

# move_aside <name>: move a live file or the metadata dir into $REPLACED.
move_aside() {
  local name=$1 src
  src=$(source_of "$name")
  if [ -L "$src" ]; then undo "$src is a symlink; refusing to move it"; fi
  [ -e "$src" ] || return 0
  if [ "$name" = accounts.sqlite3-litestream ]; then
    [ -d "$src" ] || undo "$src is not a directory"
  else
    [ -f "$src" ] || undo "$src is not a regular file"
  fi
  PENDING_NAME=$name
  mv -T -- "$src" "$REPLACED/$name" || undo "could not move $src to $REPLACED"
  record_moved "$name"
}

apply() {
  [ "$#" -eq 2 ] || usage
  local cand=$1 want_sha=$2 stamp_dir
  [[ $want_sha =~ $SHA_RE ]] || usage
  require_root

  [[ $cand == "$RESTORE_ROOT"/*/accounts.sqlite3 ]] || die "$cand is not $RESTORE_ROOT/<stamp>/accounts.sqlite3"
  stamp_dir=${cand#"$RESTORE_ROOT"/}
  stamp_dir=${stamp_dir%/accounts.sqlite3}
  [[ $stamp_dir =~ $STAMP_RE ]] || die "$cand is not $RESTORE_ROOT/<stamp>/accounts.sqlite3"
  # Every link of the chain must be ours and private, so nobody can swap one.
  require_private_dir "$RESTORE_ROOT"
  RUN=$RESTORE_ROOT/$stamp_dir
  require_private_dir "$RUN"
  if [ -L "$cand" ]; then die "$cand is a symlink; refusing to use it"; fi
  [ -f "$cand" ] || die "$cand is not a regular file"
  [ -O "$cand" ] || die "$cand is not owned by uid $(id -u)"
  # The final mv must be a rename, so both must be on one device.
  [ "$(stat -c %d -- "$RESTORE_ROOT")" = "$(stat -c %d -- "$DATA")" ] ||
    die "$RESTORE_ROOT and $DATA are on different devices; the install must be a rename"

  exec 9>"$LOCK_FILE" || die "could not open $LOCK_FILE"
  if ! flock -n 9; then
    log "an activation or restore is in progress"
    exit 75
  fi

  CAND_FILE=$cand
  JOURNAL=$RUN/journal
  REPLACED=$RUN/replaced
  # From here on a refusal or failure removes what apply made, never $cand.
  trap cleanup_created EXIT
  : >"$JOURNAL" || refuse "could not create $JOURNAL"

  local got
  got=$(sha_of "$cand")
  [ "$got" = "$want_sha" ] || refuse "$cand has sha256 $got, not $want_sha; nothing was changed"
  check_db "$cand"
  local accounts
  accounts=$(list_accounts "$cand")

  local unit state
  for unit in "${UNITS[@]}"; do
    state=$(unit_state "$unit")
    case "$state" in
      active) WAS_ACTIVE[$unit]=1 ;;
      inactive | failed) WAS_ACTIVE[$unit]=0 ;;
      *) refuse "cannot tell whether $unit is running (is-active said '$state'); nothing was stopped" ;;
    esac
  done

  # The app stops first; Litestream's shutdown sync then flushes the last writes.
  enter_critical
  for unit in "${STOP_ORDER[@]}"; do
    sctl stop "$unit" || stop_failed "could not stop $unit"
  done
  for unit in "${STOP_ORDER[@]}"; do
    state=$(unit_state "$unit")
    case "$state" in
      inactive | failed) ;;
      *) stop_failed "$unit is ${state:-in an unknown state} after stop" ;;
    esac
  done

  scan_holders
  if [ -n "$HOLD_PROBLEM" ]; then back_out "cannot tell whether the database is open ($HOLD_PROBLEM)"; fi
  if [ -n "$HOLDERS" ]; then back_out "the database is still open by PID(s):$HOLDERS"; fi

  mkdir -m 0700 -- "$REPLACED" || back_out "could not create $REPLACED"

  local name
  for name in accounts.sqlite3 accounts.sqlite3-wal accounts.sqlite3-shm accounts.sqlite3-litestream; do
    move_aside "$name"
  done

  # Hand the file to the app only now, still inside the root-only run dir, so
  # every refusal or rollback before this point leaves it root's and a retry
  # passes the ownership check above.
  chown "$APP_USER:$APP_USER" "$cand" || undo "could not set the owner of $cand"
  chmod 0660 "$cand" || undo "could not set the mode of $cand"
  mv -T -- "$cand" "$DB" || undo "could not move $cand to $DB"
  mark_installed

  local failed=0
  start_final || failed=1
  local -a want=("$BACKUP_SERVICE" "$BACKUP_PATH")
  if [ "${WAS_ACTIVE[$APP_SERVICE]}" = 1 ]; then want+=("$APP_SERVICE"); fi
  for unit in "${want[@]}"; do
    if [ "$(unit_state "$unit")" != active ]; then
      log "restore-backup: $unit is not active"
      journal "start-failed $unit"
      failed=1
    fi
  done
  if [ "$failed" -eq 0 ]; then journal started; fi
  trap - TERM INT HUP EXIT
  IN_CRITICAL=0

  printf 'replaced: %s\n' "$REPLACED"
  printf '%s\n' "$accounts"
  if [ "$failed" -ne 0 ]; then
    log "restore-backup: the restored database is in place, but a unit failed to start (see above)"
    log "restore-backup: the replaced database is in $REPLACED"
    exit 1
  fi
  printf 'done\n'
}

# ---- drill --------------------------------------------------------------------

DRILL_CRITICAL=0
DRILL_SLEEP_PID=""
DRILL_RESTORE_PID=""
DRILL_RESTORE_STARTED=0

# drill_stop_restore_unit: stops the drill's transient restore unit (escalating
# to SIGKILL if needed) and confirms it is inactive/failed so Litestream cannot
# recreate files under $RUN after remove_run.
drill_stop_restore_unit() {
  if [ "$DRILL_RESTORE_STARTED" != 1 ]; then return 0; fi
  if [ -n "$DRILL_RESTORE_PID" ]; then
    kill "$DRILL_RESTORE_PID" 2>/dev/null || true
    wait "$DRILL_RESTORE_PID" 2>/dev/null || true
    DRILL_RESTORE_PID=""
  fi
  local state
  state=$(unit_state "$DRILL_RESTORE_UNIT")
  if [ "$state" != inactive ] && [ "$state" != failed ]; then
    sctl stop "$DRILL_RESTORE_UNIT" 2>/dev/null || true
    state=$(unit_state "$DRILL_RESTORE_UNIT")
  fi
  if [ "$state" != inactive ] && [ "$state" != failed ]; then
    sctl kill --signal=SIGKILL "$DRILL_RESTORE_UNIT" 2>/dev/null || true
    sctl stop "$DRILL_RESTORE_UNIT" 2>/dev/null || true
    state=$(unit_state "$DRILL_RESTORE_UNIT")
  fi
  DRILL_RESTORE_STARTED=0
  if [ "$state" != inactive ] && [ "$state" != failed ]; then
    log "restore-backup: $DRILL_RESTORE_UNIT is still ${state:-unknown} after stop"
    return 1
  fi
  return 0
}

# Unconditionally start every unit that was active before the drill (systemd
# start is a no-op if already active, and avoids racing a queued stop).
drill_restart_previous() {
  local unit failed=0
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]:-0}" = 1 ]; then
      sctl start "$unit" || {
        log "restore-backup: could not start $unit"
        failed=1
      }
    fi
  done
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]:-0}" = 1 ] && [ "$(unit_state "$unit")" != active ]; then
      log "restore-backup: $unit is not active after restart"
      failed=1
    fi
  done
  return "$failed"
}

drill_leave_critical() {
  trap '' TERM INT HUP
  trap - EXIT
  DRILL_CRITICAL=0
}

drill_abort() {
  local code=$1 reason=$2
  drill_leave_critical
  if [ -n "$DRILL_SLEEP_PID" ]; then
    kill "$DRILL_SLEEP_PID" 2>/dev/null || true
    wait "$DRILL_SLEEP_PID" 2>/dev/null || true
    DRILL_SLEEP_PID=""
  fi
  drill_stop_restore_unit || true
  log "restore-backup: $reason; live files were not modified"
  drill_restart_previous || log "restore-backup: some units did not start; check systemctl status"
  remove_run
  exit "$code"
}

drill_on_signal() { drill_abort "$1" "drill interrupted by $2"; }

drill_on_exit() {
  local rc=$?
  [ "$DRILL_CRITICAL" = 1 ] || return 0
  [ "$rc" -ne 0 ] || rc=1
  drill_abort "$rc" "drill stopped unexpectedly (status $rc)"
}

drill_enter_critical() {
  DRILL_CRITICAL=1
  trap '' PIPE
  trap 'drill_on_signal 143 SIGTERM' TERM
  trap 'drill_on_signal 130 SIGINT' INT
  trap 'drill_on_signal 129 SIGHUP' HUP
  trap drill_on_exit EXIT
}

# sweep_stale_drills: remove any leftover drill-* directories from an earlier
# SIGKILL or power loss, once the deploy lock is held and $RESTORE_ROOT is
# verified root-only 0700. Never touches apply's stamped directories.
sweep_stale_drills() {
  local d
  shopt -s nullglob
  for d in "$RESTORE_ROOT"/drill-*; do
    if [ ! -L "$d" ] && [ -d "$d" ] && [ -O "$d" ]; then
      rm -rf -- "$d" || log "restore-backup: could not remove stale drill dir $d"
    fi
  done
  shopt -u nullglob
}

# copy_live_file <src> <dst>: copies a regular file from $DATA into the root-only
# drill dir without following symlinks or blocking on a FIFO, and never modifies $src.
copy_live_file() {
  local src=$1 dst=$2 before after
  if [ -L "$src" ]; then
    log "restore-backup: $src is a symlink; refusing to read it"
    return 1
  fi
  if [ ! -f "$src" ]; then
    log "restore-backup: $src is not a regular file"
    return 1
  fi
  before=$(stat -c '%F|%d:%i|%s|%Y|%Z' -- "$src") || return 1
  dd if="$src" of="$dst" iflag=nofollow,nonblock bs=65536 status=none 9>&- || return 1
  after=$(stat -c '%F|%d:%i|%s|%Y|%Z' -- "$src") || return 1
  if [ "$after" != "$before" ]; then
    log "restore-backup: $src changed while being copied"
    return 1
  fi
}

# compare_dbs <live copy> <restored copy>: verifies integrity and the accounts
# table on both copies and compares their canonical schema + full-row SHA-256.
# Uses a raw-bytes text_factory so invalid UTF-8 in TEXT cannot leak row values
# in Python exception messages and stays distinct from BLOB.
# Prints live-sha256, restored-sha256, tables, rows on stdout; logs only table
# names, row counts, and hashes on mismatch (never row contents or password hashes).
compare_dbs() {
  python3 -I - "$1" "$2" <<'PY'
import base64
import hashlib
import json
import sqlite3
import sys


class RawText:
    __slots__ = ("data",)

    def __init__(self, data):
        self.data = bytes(data)


def encode_value(value):
    if value is None:
        return ["N"]
    if isinstance(value, int):
        return ["I", value]
    if isinstance(value, float):
        return ["F", value.hex()]
    if isinstance(value, RawText):
        return ["T", base64.b64encode(value.data).decode("ascii")]
    if isinstance(value, str):
        return ["T", base64.b64encode(value.encode("utf-8")).decode("ascii")]
    if isinstance(value, (bytes, bytearray, memoryview)):
        return ["B", base64.b64encode(bytes(value)).decode("ascii")]
    raise TypeError("unsupported sqlite value type: %s" % type(value).__name__)


def quote_ident(name):
    return '"' + name.replace('"', '""') + '"'


def decode_meta(value):
    if isinstance(value, RawText):
        return value.data.decode("utf-8", errors="surrogateescape")
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="surrogateescape")
    return value


def digest_db(path, label):
    try:
        con = sqlite3.connect(path)
    except sqlite3.Error as exc:
        print(f"restore-backup: {label} database failed integrity check: {type(exc).__name__}", file=sys.stderr)
        sys.exit(1)
    try:
        try:
            integrity = con.execute("PRAGMA integrity_check;").fetchall()
        except sqlite3.Error as exc:
            print(f"restore-backup: {label} database failed integrity check: {exc}", file=sys.stderr)
            sys.exit(1)
        if integrity != [("ok",)]:
            detail = "; ".join(str(r[0]) for r in integrity)
            print(f"restore-backup: {label} database failed integrity check: {detail}", file=sys.stderr)
            sys.exit(1)

        has_accounts = con.execute(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'accounts';"
        ).fetchone()[0]
        if has_accounts != 1:
            print(f"restore-backup: {label} database has no accounts table", file=sys.stderr)
            sys.exit(1)

        user_version = con.execute("PRAGMA user_version;").fetchone()[0]
        app_id = con.execute("PRAGMA application_id;").fetchone()[0]
        schema_rows = con.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master "
            "WHERE substr(name, 1, 7) != 'sqlite_' ORDER BY type, name;"
        ).fetchall()
        schema_hasher = hashlib.sha256()
        schema_hasher.update(f"user_version={user_version}\napplication_id={app_id}\n".encode("ascii"))
        for row in schema_rows:
            schema_hasher.update(
                json.dumps([decode_meta(v) for v in row], separators=(",", ":"), ensure_ascii=True).encode("ascii")
            )
            schema_hasher.update(b"\n")
        schema_sha = schema_hasher.hexdigest()

        table_names = [
            row[0]
            for row in con.execute(
                "SELECT name FROM sqlite_master "
                "WHERE type = 'table' AND substr(name, 1, 7) != 'sqlite_' ORDER BY name;"
            ).fetchall()
        ]

        overall = hashlib.sha256()
        overall.update(b"schema\n")
        overall.update(schema_sha.encode("ascii"))
        overall.update(b"\n")

        # Keep raw bytes for TEXT columns during row reads so invalid UTF-8 never
        # raises a decoding error containing row values and stays distinct from BLOB.
        con.text_factory = RawText

        tables = {}
        total_rows = 0
        for tbl in table_names:
            qname = quote_ident(tbl)
            cols = con.execute(f"PRAGMA table_info({qname});").fetchall()
            t_hasher = hashlib.sha256()
            t_hasher.update(
                json.dumps(
                    [[encode_value(v) for v in c] for c in cols],
                    separators=(",", ":"),
                    ensure_ascii=True,
                ).encode("ascii")
            )
            t_hasher.update(b"\n")

            encoded_rows = []
            for row in con.execute(f"SELECT * FROM {qname};"):
                encoded = json.dumps(
                    [encode_value(v) for v in row],
                    separators=(",", ":"),
                    ensure_ascii=True,
                ).encode("ascii")
                encoded_rows.append(encoded)
            encoded_rows.sort()
            for encoded in encoded_rows:
                t_hasher.update(encoded)
                t_hasher.update(b"\n")

            t_sha = t_hasher.hexdigest()
            t_count = len(encoded_rows)
            tables[tbl] = (t_count, t_sha)
            total_rows += t_count

            overall.update(
                json.dumps([tbl, t_count, t_sha], separators=(",", ":"), ensure_ascii=True).encode("ascii")
            )
            overall.update(b"\n")

        return {
            "sha": overall.hexdigest(),
            "schema_sha": schema_sha,
            "tables": tables,
            "total_rows": total_rows,
        }
    except sqlite3.Error as exc:
        # Never print str(exc) here: SQLite/Python errors on row reads can contain column data.
        print(f"restore-backup: sqlite error reading {label} database ({type(exc).__name__})", file=sys.stderr)
        sys.exit(1)
    finally:
        con.close()


live = digest_db(sys.argv[1], "live")
restored = digest_db(sys.argv[2], "restored")

print(f"live-sha256: {live['sha']}")
print(f"restored-sha256: {restored['sha']}")
print(f"tables: {len(live['tables'])}")
print(f"rows: {live['total_rows']}")

if live["sha"] != restored["sha"]:
    print("restore-backup: drill mismatch: restored backup differs from live database", file=sys.stderr)
    if live["schema_sha"] != restored["schema_sha"]:
        print(
            f"  schema differs: live={live['schema_sha']} restored={restored['schema_sha']}",
            file=sys.stderr,
        )
    all_tables = sorted(set(live["tables"]) | set(restored["tables"]))
    for tbl in all_tables:
        lv = live["tables"].get(tbl)
        rv = restored["tables"].get(tbl)
        if lv != rv:
            lv_desc = "missing" if lv is None else f"{lv[0]} rows ({lv[1]})"
            rv_desc = "missing" if rv is None else f"{rv[0]} rows ({rv[1]})"
            print(f"  table {tbl}: live={lv_desc}, restored={rv_desc}", file=sys.stderr)
    sys.exit(1)
PY
}

drill() {
  local flush_seconds=$DRILL_FLUSH_SECONDS flush_set=0
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --flush-seconds)
        [ "$flush_set" -eq 0 ] || usage
        if [ "$#" -lt 2 ] || [[ ! $2 =~ $FLUSH_SECONDS_RE ]]; then usage; fi
        flush_seconds=$2
        flush_set=1
        shift 2
        ;;
      *) usage ;;
    esac
  done
  [[ $flush_seconds =~ $FLUSH_SECONDS_RE ]] || usage
  [[ $DRILL_RESTORE_TIMEOUT =~ $RESTORE_TIMEOUT_RE ]] || usage

  require_root
  command -v python3 >/dev/null 2>&1 || die "python3 is required for drill"
  prepare_restore_root

  if [ -L "$DATA" ]; then die "$DATA is a symlink; refusing to drill"; fi
  [ -d "$DATA" ] || die "data directory not found: $DATA"
  if [ -L "$DB" ]; then die "$DB is a symlink; refusing to drill"; fi
  [ -f "$DB" ] || die "live database not found: $DB"
  local side
  for side in "$DB-wal" "$DB-shm"; do
    if [ -L "$side" ]; then die "$side is a symlink; refusing to drill"; fi
    if [ -e "$side" ] && [ ! -f "$side" ]; then die "$side is not a regular file; refusing to drill"; fi
  done

  exec 9>"$LOCK_FILE" || die "could not open $LOCK_FILE"
  if ! flock -n 9; then
    log "an activation or restore is in progress"
    exit 75
  fi

  local unit state
  for unit in "${UNITS[@]}"; do
    state=$(unit_state "$unit")
    case "$state" in
      active) WAS_ACTIVE[$unit]=1 ;;
      inactive | failed) WAS_ACTIVE[$unit]=0 ;;
      *) die "cannot tell whether $unit is running (is-active said '$state'); nothing was stopped" ;;
    esac
  done

  if [ "${WAS_ACTIVE[$BACKUP_SERVICE]}" != 1 ]; then
    die "$BACKUP_SERVICE is not active; refusing to run a backup drill while backups are stopped"
  fi

  state=$(unit_state "$DRILL_RESTORE_UNIT")
  case "$state" in
    inactive | failed)
      sctl reset-failed "$DRILL_RESTORE_UNIT" 2>/dev/null || true
      ;;
    *)
      die "$DRILL_RESTORE_UNIT is ${state:-in an unknown state}; refusing to start another restore"
      ;;
  esac

  # Sweep leftover drill-* directories from any prior SIGKILL or power loss.
  sweep_stale_drills

  RUN=$(mktemp -d "$RESTORE_ROOT/drill-$(stamp).XXXXXX") || die "could not create drill run directory"
  trap remove_run EXIT
  chmod 0700 -- "$RUN" || die "could not restrict $RUN"
  mkdir -m 0700 -- "$RUN/live" "$RUN/restored" || die "could not create drill working directories in $RUN"

  local live_copy=$RUN/live/accounts.sqlite3
  local restored_copy=$RUN/restored/accounts.sqlite3

  # Critical section: any error or signal stops the transient restore unit,
  # restarts previously active units, and deletes the drill dir without ever
  # touching live files.
  drill_enter_critical

  sctl stop "$APP_SERVICE" || drill_abort 1 "could not stop $APP_SERVICE"
  state=$(unit_state "$APP_SERVICE")
  case "$state" in
    inactive | failed) ;;
    *) drill_abort 1 "$APP_SERVICE is ${state:-in an unknown state} after stop" ;;
  esac

  if [ "$flush_seconds" -gt 0 ]; then
    log "restore-backup: waiting ${flush_seconds}s for Litestream to flush"
    sleep "$flush_seconds" 9>&- &
    DRILL_SLEEP_PID=$!
    wait "$DRILL_SLEEP_PID" || true
    DRILL_SLEEP_PID=""
  fi

  for unit in "$BACKUP_PATH" "$BACKUP_SERVICE"; do
    sctl stop "$unit" || drill_abort 1 "could not stop $unit"
  done
  for unit in "${STOP_ORDER[@]}"; do
    state=$(unit_state "$unit")
    case "$state" in
      inactive | failed) ;;
      *) drill_abort 1 "$unit is ${state:-in an unknown state} after stop" ;;
    esac
  done

  scan_holders
  if [ -n "$HOLD_PROBLEM" ]; then drill_abort 1 "cannot tell whether the database is open ($HOLD_PROBLEM)"; fi
  if [ -n "$HOLDERS" ]; then drill_abort 1 "the database is still open by PID(s):$HOLDERS"; fi

  # Copy the database and any -wal (SQLite rebuilds -shm inside $RUN/live).
  copy_live_file "$DB" "$live_copy" || drill_abort 1 "could not copy live database for comparison"
  if [ -e "$DB-wal" ] || [ -L "$DB-wal" ]; then
    copy_live_file "$DB-wal" "$RUN/live/accounts.sqlite3-wal" || drill_abort 1 "could not copy $DB-wal for comparison"
  fi
  scan_holders
  if [ -n "$HOLD_PROBLEM" ]; then drill_abort 1 "cannot tell whether the database was opened during copy ($HOLD_PROBLEM)"; fi
  if [ -n "$HOLDERS" ]; then drill_abort 1 "the database was opened during copy by PID(s):$HOLDERS"; fi

  # Restore the latest backup while services remain stopped so new writes cannot
  # race ahead of the copied live snapshot. Run in a named, bounded transient
  # unit and wait in the foreground so signals interrupt promptly and the unit
  # can always be stopped before cleanup.
  local restore_ok=1 restore_rc=0
  DRILL_RESTORE_STARTED=1
  timeout "$DRILL_RESTORE_TIMEOUT" systemd-run --unit="$DRILL_RESTORE_UNIT" \
    --quiet --pipe --wait --collect \
    -p UMask=0077 -p "EnvironmentFile=$CREDENTIALS" \
    -p "RuntimeMaxSec=$DRILL_RESTORE_TIMEOUT" \
    "$LITESTREAM" restore -config "$CONFIG" -o "$restored_copy" "$DB" 9>&- &
  DRILL_RESTORE_PID=$!
  wait "$DRILL_RESTORE_PID" || restore_rc=$?
  DRILL_RESTORE_PID=""

  if ! drill_stop_restore_unit; then
    log "restore-backup: could not confirm $DRILL_RESTORE_UNIT stopped"
    restore_ok=0
  elif [ "$restore_rc" -eq 124 ] || [ "$restore_rc" -eq 137 ]; then
    log "restore-backup: litestream restore timed out after ${DRILL_RESTORE_TIMEOUT}s"
    restore_ok=0
  elif [ "$restore_rc" -ne 0 ]; then
    log "restore-backup: litestream restore failed"
    restore_ok=0
  elif [ ! -f "$restored_copy" ] || [ -L "$restored_copy" ]; then
    log "restore-backup: litestream did not write a regular file at $restored_copy"
    restore_ok=0
  fi

  # Restart previously active services immediately before hashing so downtime is minimal.
  local start_failed=0
  drill_restart_previous || start_failed=1
  drill_leave_critical
  exec 9>&-

  # Always remove the drill directory (which holds copies of password hashes) on exit.
  trap remove_run EXIT
  trap 'exit 143' TERM
  trap 'exit 130' INT
  trap 'exit 129' HUP

  if [ "$restore_ok" -ne 1 ]; then
    die "drill failed: could not restore latest backup"
  fi

  local compare_rc=0
  compare_dbs "$live_copy" "$restored_copy" || compare_rc=$?
  if [ "$compare_rc" -ne 0 ]; then
    exit 1
  fi
  if [ "$start_failed" -ne 0 ]; then
    die "drill matched, but one or more units failed to restart (see above)"
  fi
  printf 'drill: ok\n'
}

[ "$#" -ge 1 ] || usage
command=$1
shift
case "$command" in
  preview) preview "$@" ;;
  apply) apply "$@" ;;
  drill) drill "$@" ;;
  *) usage ;;
esac

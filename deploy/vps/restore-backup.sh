#!/usr/bin/env bash
# Restore the Emotiona accounts database from its Litestream backup.
#
# Installed as /usr/local/lib/emotiona/restore-backup and run as root.
#
# Usage:
#   restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]
#       Restores the backup into a new scratch directory as emotiona-backup,
#       checks it and lists its accounts. Prints the restored path, its sha256,
#       the accounts and the exact apply command. Changes nothing that is live.
#       Works on a fresh server (no state dir, no live database yet).
#   restore-backup apply <path printed by preview> <sha256 printed by preview>
#       Copies the previewed file into a root-only staging dir, refuses unless
#       the copy has that sha256 and passes the checks, then stops the app and
#       backups, moves the live database aside into the staging dir, installs
#       the staged copy and starts the units again. It never reads the previewed
#       path again, so emotiona-backup cannot change what gets installed.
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
# exit) are handled: before the new database is installed the moved files are put
# back and the previous units restart; after it, the units are started. Repeated
# signals are ignored while that runs. The progress is journalled in
# <staging dir>/journal.
#
# Exit codes: 0 done, 1 failed, 64 bad usage, 75 an activation or restore holds
# the lock, 129/130/143 interrupted by SIGHUP/SIGINT/SIGTERM (128 + the signal,
# after the rollback or after finishing the start).
#
# The EMOTIONA_*, LITESTREAM_* and BACKUP_USER variables exist only for the
# test harness. In production sudo resets the environment, so the defaults
# always apply.
set -euo pipefail
umask 077

DATA=${EMOTIONA_DATA_DIR:-/var/lib/emotiona/data}
STATE=${EMOTIONA_BACKUP_STATE:-/var/lib/emotiona-backup}
RESTORE_ROOT=${EMOTIONA_RESTORE_ROOT:-/var/lib/emotiona-restore}
LOCK_FILE=${EMOTIONA_LOCK_FILE:-/run/lock/emotiona-activate.lock}
PROC_ROOT=${EMOTIONA_PROC_ROOT:-/proc}
CONFIG=${LITESTREAM_CONFIG:-/etc/emotiona/litestream.yml}
CREDENTIALS=${LITESTREAM_ENV:-/etc/emotiona/litestream.env}
LITESTREAM=${LITESTREAM_BIN:-/usr/local/bin/litestream}
APP_USER=${EMOTIONA_USER:-emotiona}
BACKUP_USER=${BACKUP_USER:-emotiona-backup}

DB=$DATA/accounts.sqlite3
META=$STATE/accounts.sqlite3-litestream
RESTORE_DIR=$STATE/restore
UNITS=(litestream.service litestream.path emotiona.service)      # start order
STOP_ORDER=(emotiona.service litestream.path litestream.service) # stop order

TIMESTAMP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
TXID_RE='^[0-9a-f]{16}$'
STAMP_RE='^[0-9]{8}T[0-9]{6}Z$'
SHA_RE='^[0-9a-f]{64}$'

log() { printf '%s\n' "$*" >&2 || true; }
die() {
  log "restore-backup: $*"
  exit 1
}

usage() {
  log "usage: restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]"
  log "       restore-backup apply <path printed by preview> <sha256 printed by preview>"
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

# make_private_dir <dir> <owner>: a new 0700 dir; fails if it already exists.
make_private_dir() {
  local dir=$1 owner=$2
  if [ -L "$dir" ]; then die "$dir is a symlink; refusing to use it"; fi
  mkdir -m 0700 -- "$dir" || die "could not create $dir"
  chown "$owner:$owner" "$dir" || die "could not set the owner of $dir"
}

# ensure_private_dir <dir> <owner>: like make_private_dir, but keeps an existing dir.
ensure_private_dir() {
  local dir=$1 owner=$2
  if [ -L "$dir" ]; then die "$dir is a symlink; refusing to use it"; fi
  if [ -e "$dir" ]; then
    [ -d "$dir" ] || die "$dir is not a directory"
    return 0
  fi
  make_private_dir "$dir" "$owner"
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

  # A fresh server has no state dir yet.
  ensure_private_dir "$STATE" "$BACKUP_USER"
  ensure_private_dir "$RESTORE_DIR" "$BACKUP_USER"
  local dir
  dir=$RESTORE_DIR/$(stamp)
  make_private_dir "$dir" "$BACKUP_USER"
  local out=$dir/accounts.sqlite3

  systemd-run --quiet --pipe --wait --collect \
    -p "User=$BACKUP_USER" -p "Group=$BACKUP_USER" -p "SupplementaryGroups=$APP_USER" \
    -p UMask=0077 -p "EnvironmentFile=$CREDENTIALS" \
    "$LITESTREAM" restore -config "$CONFIG" "${pick[@]}" -o "$out" "$DB" ||
    die "litestream restore failed; scratch dir $dir"
  if [ ! -f "$out" ] || [ -L "$out" ]; then die "litestream did not write $out"; fi
  check_db "$out"

  local sha
  sha=$(sha_of "$out")
  printf 'restored: %s\n' "$out"
  printf 'sha256: %s\n' "$sha"
  list_accounts "$out"
  printf 'apply with: restore-backup apply %s %s\n' "$out" "$sha"
}

# ---- apply --------------------------------------------------------------------

declare -A WAS_ACTIVE=()
RUN=""      # per-run staging dir under $RESTORE_ROOT
STAGED=""   # the staged copy of the previewed database
JOURNAL=""  # progress journal
REPLACED="" # where the replaced live files go
MOVED=()    # names moved into $REPLACED, in order
PENDING_NAME="" # a move that may have finished without being recorded yet
TMP_DB=""
INSTALLED=0
IN_CRITICAL=0
HOLDERS=""
HOLD_PROBLEM=""

journal() {
  printf '%s\n' "$*" >>"$JOURNAL" || log "restore-backup: could not write $JOURNAL"
}

# drop_run: nothing was changed, so the staging dir is not needed.
drop_run() {
  if [ -n "$RUN" ]; then rm -rf -- "$RUN" || log "restore-backup: could not remove $RUN"; fi
}

# refuse <message>: nothing has been stopped; clean up and exit 1.
refuse() {
  log "restore-backup: $*"
  drop_run
  exit 1
}

# start_previous: start the units that were active before, in start order.
start_previous() {
  local unit failed=0
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]}" = 1 ]; then
      sctl start "$unit" || {
        log "could not start $unit"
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
    if [ "$unit" != emotiona.service ] || [ "${WAS_ACTIVE[$unit]}" = 1 ]; then
      sctl start "$unit" || {
        log "could not start $unit"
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
  drop_run
  exit 1
}

# back_out <reason>: units are stopped but nothing has moved. Start the previous
# units again and exit 1.
back_out() {
  leave_critical
  log "restore-backup: $1; nothing was changed"
  start_previous || log "restore-backup: some units did not start; check systemctl status"
  drop_run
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
  if [ "$INSTALLED" != 1 ] && [ -n "$TMP_DB" ] && [ ! -e "$TMP_DB" ] && [ -e "$DB" ]; then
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

# roll_back <reason> <exit code>: remove the temp copy, put the old files back
# in reverse order without overwriting anything, restart the previous units.
roll_back() {
  local reason=$1 code=$2 i name src dest
  local -a pending=()
  if [ -n "$TMP_DB" ]; then
    rm -f -- "$TMP_DB" || log "could not remove $TMP_DB"
    TMP_DB=""
  fi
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
    log "restore-backup: the old database could not be put back completely; nothing was started"
    manual_recovery "${pending[@]}"
    exit "$code"
  fi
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

enter_critical() {
  IN_CRITICAL=1
  trap 'on_signal 143 SIGTERM' TERM
  trap 'on_signal 130 SIGINT' INT
  trap 'on_signal 129 SIGHUP' HUP
  trap on_exit EXIT
}

# scan_holders: sets HOLDERS to the PIDs that hold the database, -wal or -shm
# open (compared by device and inode, so another path or hard link counts too),
# and HOLD_PROBLEM when it cannot tell. A stat failure is fine only when the fd
# entry is gone; an fd dir that cannot be listed while the pid exists is not.
scan_holders() {
  HOLDERS=""
  HOLD_PROBLEM=""
  local -a ids=()
  local f id piddir pid fd fid
  for f in "$DB" "$DB-wal" "$DB-shm"; do
    if [ -e "$f" ]; then
      id=$(stat -L -c %d:%i -- "$f") || {
        HOLD_PROBLEM="could not stat $f"
        return 0
      }
      ids+=("$id")
    fi
  done
  [ "${#ids[@]}" -gt 0 ] || return 0

  shopt -s nullglob
  for piddir in "$PROC_ROOT"/[0-9]*; do
    pid=${piddir##*/}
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

# prepare_staging_root: the root-only dir that holds every run's staged copy.
prepare_staging_root() {
  if [ -L "$RESTORE_ROOT" ]; then die "$RESTORE_ROOT is a symlink; refusing to use it"; fi
  if [ -e "$RESTORE_ROOT" ]; then
    [ -d "$RESTORE_ROOT" ] || die "$RESTORE_ROOT is not a directory"
    # -O: owned by the effective uid, the same check as comparing with `id -u`
    # (the tests do not run as root and stub id).
    [ -O "$RESTORE_ROOT" ] || die "$RESTORE_ROOT is not owned by uid $(id -u)"
    [ "$(stat -c %a -- "$RESTORE_ROOT")" = 700 ] || die "$RESTORE_ROOT must have mode 700"
  else
    mkdir -m 0700 -- "$RESTORE_ROOT" || die "could not create $RESTORE_ROOT"
  fi
}

apply() {
  [ "$#" -eq 2 ] || usage
  local cand=$1 want_sha=$2 real stamp_dir
  [[ $want_sha =~ $SHA_RE ]] || usage
  require_root

  [[ $cand == "$RESTORE_DIR"/*/accounts.sqlite3 ]] || die "$cand is not $RESTORE_DIR/<stamp>/accounts.sqlite3"
  stamp_dir=${cand#"$RESTORE_DIR"/}
  stamp_dir=${stamp_dir%/accounts.sqlite3}
  [[ $stamp_dir =~ $STAMP_RE ]] || die "$cand is not $RESTORE_DIR/<stamp>/accounts.sqlite3"
  real=$(realpath -e -- "$cand") || die "$cand does not exist"
  [ "$real" = "$cand" ] || die "$cand resolves to $real; symlinks are not allowed"
  if [ ! -f "$cand" ] || [ -L "$cand" ]; then die "$cand is not a regular file"; fi

  exec 9>"$LOCK_FILE" || die "could not open $LOCK_FILE"
  if ! flock -n 9; then
    log "an activation or restore is in progress"
    exit 75
  fi

  # Stage the candidate where emotiona-backup cannot reach it, then check the
  # copy. Everything from here on uses the copy and never $cand again.
  prepare_staging_root
  RUN=$RESTORE_ROOT/$(stamp)
  mkdir -m 0700 -- "$RUN" || die "could not create $RUN"
  JOURNAL=$RUN/journal
  STAGED=$RUN/candidate.sqlite3
  : >"$JOURNAL" || refuse "could not create $JOURNAL"
  dd if="$cand" of="$STAGED" bs=1M iflag=nofollow,nonblock status=none ||
    refuse "could not copy $cand (not a regular file?); nothing was changed"
  local got
  got=$(sha_of "$STAGED")
  [ "$got" = "$want_sha" ] ||
    refuse "$cand has sha256 $got, not $want_sha; nothing was changed"
  (check_db "$STAGED") || {
    drop_run
    exit 1
  }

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

  REPLACED=$RUN/replaced
  mkdir -m 0700 -- "$REPLACED" || back_out "could not create $REPLACED"

  TMP_DB=$(mktemp "$DATA/.restore.XXXXXX") || undo "could not create a temporary file in $DATA"
  cat -- "$STAGED" >"$TMP_DB" || undo "could not copy $STAGED"
  chown "$APP_USER:$APP_USER" "$TMP_DB" || undo "could not set the owner of the restored copy"
  chmod 0660 "$TMP_DB" || undo "could not set the mode of the restored copy"

  local name
  for name in accounts.sqlite3 accounts.sqlite3-wal accounts.sqlite3-shm accounts.sqlite3-litestream; do
    move_aside "$name"
  done

  mv -T -- "$TMP_DB" "$DB" || undo "could not move the restored copy to $DB"
  mark_installed
  TMP_DB=""

  local failed=0
  start_final || failed=1
  journal started
  trap - TERM INT HUP EXIT
  IN_CRITICAL=0

  local -a want=(litestream.service litestream.path)
  if [ "${WAS_ACTIVE[emotiona.service]}" = 1 ]; then want+=(emotiona.service); fi
  for unit in "${want[@]}"; do
    if [ "$(unit_state "$unit")" != active ]; then
      log "restore-backup: $unit is not active"
      failed=1
    fi
  done

  printf 'replaced: %s\n' "$REPLACED"
  list_accounts "$STAGED"
  if [ "$failed" -ne 0 ]; then
    log "restore-backup: the restored database is in place, but a unit failed to start (see above)"
    log "restore-backup: the replaced database is in $REPLACED"
    exit 1
  fi
  printf 'done\n'
}

[ "$#" -ge 1 ] || usage
command=$1
shift
case "$command" in
  preview) preview "$@" ;;
  apply) apply "$@" ;;
  *) usage ;;
esac

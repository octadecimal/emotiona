#!/usr/bin/env bash
# Restore the Emotiona accounts database from its Litestream backup.
#
# Installed as /usr/local/lib/emotiona/restore-backup and run as root.
#
# Usage:
#   restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]
#       Restores the backup into a new scratch directory as emotiona-backup,
#       checks it and lists its accounts. Changes nothing that is live.
#   restore-backup apply <path printed by preview>
#       Stops backups and the app, moves the live database aside and installs
#       the checked copy, then starts them again.
#
# Exit codes: 0 done, 1 failed, 64 bad usage, 75 an activation or restore holds
# the lock.
#
# The EMOTIONA_*, LITESTREAM_* and BACKUP_USER variables exist only for the
# test harness. In production sudo resets the environment, so the defaults
# always apply.
set -euo pipefail
umask 077

DATA=${EMOTIONA_DATA_DIR:-/var/lib/emotiona/data}
STATE=${EMOTIONA_BACKUP_STATE:-/var/lib/emotiona-backup}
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
REPLACED_ROOT=$STATE/replaced
UNITS=(litestream.service litestream.path emotiona.service)

TIMESTAMP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
TXID_RE='^[0-9a-f]{16}$'
STAMP_RE='^[0-9]{8}T[0-9]{6}Z$'

log() { printf '%s\n' "$*" >&2 || true; }
die() {
  log "restore-backup: $*"
  exit 1
}

usage() {
  log "usage: restore-backup preview [--timestamp <YYYY-MM-DDTHH:MM:SSZ> | --txid <16 hex digits>]"
  log "       restore-backup apply <path printed by preview>"
  exit 64
}

stamp() { date -u +%Y%m%dT%H%M%SZ; }

# The lock fd is closed so a started unit cannot inherit the lock.
sctl() { systemctl "$@" 9>&-; }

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

  printf 'restored: %s\n' "$out"
  list_accounts "$out"
}

require_root() {
  [ "$(id -u)" = 0 ] || die "must run as root"
}

# ---- apply --------------------------------------------------------------------

declare -A WAS_ACTIVE=()
REPLACED=""
MOVED=() # names moved into $REPLACED, in order
TMP_DB=""

# start_previous: start the units that were active before, in order.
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

# stop_failed <reason>: nothing has moved yet. Start every unit that was active
# before and is not now (best effort), report each unit's state, exit 1.
stop_failed() {
  local reason=$1 unit state before
  log "restore-backup: $reason; nothing was moved"
  for unit in "${UNITS[@]}"; do
    if [ "${WAS_ACTIVE[$unit]}" = 1 ] && ! sctl is-active --quiet "$unit"; then
      sctl start "$unit" || log "restore-backup: could not start $unit"
    fi
  done
  for unit in "${UNITS[@]}"; do
    state=$(sctl is-active "$unit") || true
    before=inactive
    if [ "${WAS_ACTIVE[$unit]}" = 1 ]; then before=active; fi
    log "restore-backup: $unit is ${state:-unknown} now (was $before)"
  done
  exit 1
}

source_of() {
  case "$1" in
    accounts.sqlite3-litestream) printf '%s' "$META" ;;
    *) printf '%s' "$DATA/$1" ;;
  esac
}

# put_back: return every moved file to its place. Fails without overwriting anything.
put_back() {
  local name src ok=0
  for name in "${MOVED[@]}"; do
    src=$(source_of "$name")
    if [ -e "$src" ] || [ -L "$src" ]; then
      log "$src exists again; leaving $REPLACED/$name where it is"
      ok=1
      continue
    fi
    mv -T -- "$REPLACED/$name" "$src" || {
      log "could not move $REPLACED/$name back to $src"
      ok=1
    }
  done
  return "$ok"
}

# undo <reason>: remove the staged copy, put the old files back, restart, exit 1.
undo() {
  local reason=$1
  if [ -n "$TMP_DB" ]; then rm -f -- "$TMP_DB" || log "could not remove $TMP_DB"; fi
  if ! put_back; then
    log "restore-backup: $reason"
    log "restore-backup: the old database could not be put back completely; it is in $REPLACED"
    log "restore-backup: nothing was started; move the files into $DATA and $STATE by hand, then start ${UNITS[*]}"
    exit 1
  fi
  log "restore-backup: $reason"
  log "restore-backup: the old database was put back unchanged"
  start_previous || log "restore-backup: some units did not start; check systemctl status"
  exit 1
}

open_holders() {
  local fd target pids=""
  shopt -s nullglob
  for fd in "$PROC_ROOT"/[0-9]*/fd/*; do
    target=$(readlink -- "$fd" 2>/dev/null) || continue
    case "$target" in
      "$DB" | "$DB-wal" | "$DB-shm")
        fd=${fd#"$PROC_ROOT"/}
        pids+=" ${fd%%/*}"
        ;;
    esac
  done
  shopt -u nullglob
  printf '%s' "$pids"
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
  mv -T -- "$src" "$REPLACED/$name" || undo "could not move $src to $REPLACED"
  MOVED+=("$name")
}

apply() {
  [ "$#" -eq 1 ] || usage
  local cand=$1 real stamp_dir
  require_root

  [[ $cand == "$RESTORE_DIR"/*/accounts.sqlite3 ]] || die "$cand is not $RESTORE_DIR/<stamp>/accounts.sqlite3"
  stamp_dir=${cand#"$RESTORE_DIR"/}
  stamp_dir=${stamp_dir%/accounts.sqlite3}
  [[ $stamp_dir =~ $STAMP_RE ]] || die "$cand is not $RESTORE_DIR/<stamp>/accounts.sqlite3"
  real=$(realpath -e -- "$cand") || die "$cand does not exist"
  [ "$real" = "$cand" ] || die "$cand resolves to $real; symlinks are not allowed"
  if [ ! -f "$cand" ] || [ -L "$cand" ]; then die "$cand is not a regular file"; fi
  check_db "$cand"

  exec 9>"$LOCK_FILE" || die "could not open $LOCK_FILE"
  if ! flock -n 9; then
    log "an activation or restore is in progress"
    exit 75
  fi

  local unit
  for unit in "${UNITS[@]}"; do
    if sctl is-active --quiet "$unit"; then WAS_ACTIVE[$unit]=1; else WAS_ACTIVE[$unit]=0; fi
  done

  # Backups first, so Litestream never sees the swap.
  for unit in litestream.path litestream.service emotiona.service; do
    sctl stop "$unit" || stop_failed "could not stop $unit"
  done
  for unit in litestream.path litestream.service emotiona.service; do
    if sctl is-active --quiet "$unit"; then
      stop_failed "$unit is still active after stop"
    fi
  done

  local holders
  holders=$(open_holders)
  if [ -n "$holders" ]; then
    log "restore-backup: the database is still open by PID(s):$holders; nothing was changed"
    start_previous || log "restore-backup: some units did not start; check systemctl status"
    exit 1
  fi

  REPLACED=$REPLACED_ROOT/$(stamp)
  if [ -L "$REPLACED_ROOT" ] || [ -L "$REPLACED" ] ||
    ! { [ -d "$REPLACED_ROOT" ] || mkdir -m 0700 -- "$REPLACED_ROOT"; } ||
    ! mkdir -m 0700 -- "$REPLACED"; then
    REPLACED=""
    log "restore-backup: could not create a private dir under $REPLACED_ROOT (or it is a symlink); nothing was changed"
    start_previous || log "restore-backup: some units did not start; check systemctl status"
    exit 1
  fi

  local name
  for name in accounts.sqlite3 accounts.sqlite3-wal accounts.sqlite3-shm accounts.sqlite3-litestream; do
    move_aside "$name"
  done

  TMP_DB=$(mktemp "$DATA/.restore.XXXXXX") || undo "could not create a temporary file in $DATA"
  cat -- "$cand" >"$TMP_DB" || undo "could not copy $cand"
  chown "$APP_USER:$APP_USER" "$TMP_DB" || undo "could not set the owner of the restored copy"
  chmod 0660 "$TMP_DB" || undo "could not set the mode of the restored copy"
  mv -T -- "$TMP_DB" "$DB" || undo "could not move the restored copy to $DB"
  TMP_DB=""

  local failed=0
  sctl start litestream.service || failed=1
  sctl start litestream.path || failed=1
  if [ "${WAS_ACTIVE[emotiona.service]}" = 1 ]; then sctl start emotiona.service || failed=1; fi
  local -a want=(litestream.service litestream.path)
  if [ "${WAS_ACTIVE[emotiona.service]}" = 1 ]; then want+=(emotiona.service); fi
  for unit in "${want[@]}"; do
    if ! sctl is-active --quiet "$unit"; then
      log "restore-backup: $unit is not active"
      failed=1
    fi
  done

  printf 'replaced: %s\n' "$REPLACED"
  list_accounts "$cand"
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

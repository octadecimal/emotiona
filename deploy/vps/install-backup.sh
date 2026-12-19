#!/usr/bin/env bash
# Install or refresh continuous backup of the accounts database to Cloudflare R2
# with Litestream.
#
# Run as root from a copy of deploy/vps/, after install.sh:
#   sudo ./install-backup.sh [--instance dev] [--credentials <file> --endpoint <url>]
#
# The credentials file holds exactly two lines, in either order:
#   LITESTREAM_ACCESS_KEY_ID=<32 lowercase hex>
#   LITESTREAM_SECRET_ACCESS_KEY=<64 lowercase hex>
# The endpoint is https://<32 hex>.r2.cloudflarestorage.com. Both are written to
# /etc/emotiona/litestream.env (0600). The credentials file is read once, into a
# root-only work directory, and removed only after the service runs with the new
# values and only if it is still the same regular file; a failed run keeps it so
# the run can be repeated. Without them, the existing env file is checked and kept.
# Safe to run again: every item prints "unchanged" or "updated" (the sqlite3
# command-line tool, which restore-backup needs, "unchanged" or "installed").
#
# Every step checks its own status and dies on failure, so a failure stops the
# run even inside an if or ||, where bash ignores set -e.
# The helpers live at top level so the test harness can source this file;
# the installation itself runs only when the script is executed.
set -euo pipefail
umask 022

# The tests run a copy with these two lines replaced to install into a fixture.
DESTDIR=""
ROOT_OWNER=root:root
BACKUP_OWNER=emotiona-backup:emotiona-backup
# The command whose presence is checked; the tests point it at a fixture name.
SQLITE3_CMD=sqlite3

here=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")

die() {
  printf 'install-backup.sh: %s\n' "$*" >&2
  exit 1
}

# shellcheck disable=SC2034 # documents the pinned version; the URL embeds it
LITESTREAM_VERSION=0.5.20
LITESTREAM_URL=https://github.com/benbjohnson/litestream/releases/download/v0.5.20/litestream-0.5.20-linux-x86_64.tar.gz
LITESTREAM_TARBALL_SHA256=4e1688865b0b3e064de9ca3c6b4145389c4835b05c416e584f034b9c3bf424f6
LITESTREAM_BINARY_SHA256=0ca229bea9eded73f715375a2785041e4a5d588860a12c44dd5a0901bcfe5e8c

ENDPOINT_RE='^https://[0-9a-f]{32}\.r2\.cloudflarestorage\.com$'
KEY_ID_RE='^LITESTREAM_ACCESS_KEY_ID=([0-9a-f]{32})$'
SECRET_RE='^LITESTREAM_SECRET_ACCESS_KEY=([0-9a-f]{64})$'
ENDPOINT_LINE_RE='^LITESTREAM_R2_ENDPOINT=(.*)$'
CREDENTIALS_RULE="credentials file must hold LITESTREAM_ACCESS_KEY_ID=<32 hex> and LITESTREAM_SECRET_ACCESS_KEY=<64 hex>"

# Globals, not locals: the EXIT trap runs after the functions return.
CHANGED=0
WORK=""
INSTALL_TMP=""
CREDENTIALS_ID=""

usage() {
  echo "usage: install-backup.sh [--instance dev] [--credentials <file> --endpoint <url>]" >&2
}

cleanup() {
  if [ -n "$INSTALL_TMP" ]; then
    rm -f -- "$INSTALL_TMP"
  fi
  if [ -n "$WORK" ]; then
    local f
    for f in "$WORK/credentials" "$WORK/env"; do
      if [ -f "$f" ]; then
        shred -u -- "$f" 2>/dev/null || true
      fi
    done
    rm -rf -- "$WORK"
  fi
}

# make_work_dir: one root-only (0700) directory for every temporary file,
# removed on exit.
make_work_dir() {
  [ -z "$WORK" ] || return 0
  WORK=$(mktemp -d) || die "could not create a work directory"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  chmod 0700 "$WORK" || die "could not restrict $WORK"
}

mode_of() { printf '%d' "$((8#$1))"; }

# has_mode_owner <path> <mode> <owner:group>: true when both match.
has_mode_owner() {
  local path=$1 mode=$2 owner=$3 cur_mode cur_owner
  cur_mode=$(stat -c %a -- "$path") || die "could not stat $path"
  cur_owner=$(stat -c %U:%G -- "$path") || die "could not stat $path"
  [ "$(mode_of "$cur_mode")" -eq "$(mode_of "$mode")" ] && [ "$cur_owner" = "$owner" ]
}

# ensure_dir <path> <mode> <owner:group>
# Refuses symlinks so a redirected path never receives a root chown or chmod.
ensure_dir() {
  local path=$1 mode=$2 owner=$3
  if [ -L "$path" ]; then
    die "$path is a symlink; refusing to follow it"
  fi
  if [ -e "$path" ] && [ ! -d "$path" ]; then
    die "$path exists and is not a directory"
  fi
  if [ -d "$path" ]; then
    if has_mode_owner "$path" "$mode" "$owner"; then
      printf '%s: unchanged\n' "$path"
      return 0
    fi
  else
    mkdir -- "$path" || die "could not create $path"
  fi
  chown -h -- "$owner" "$path" || die "could not chown $path"
  chmod -- "$mode" "$path" || die "could not chmod $path"
  printf '%s: updated\n' "$path"
}

# install_abort <message>: removes install_file's temporary file and dies.
install_abort() {
  rm -f -- "$INSTALL_TMP"
  INSTALL_TMP=""
  die "$1"
}

# install_file <source file> <dest> <mode> <owner:group>
# Sets CHANGED=1 when it replaced the destination, 0 when it left it alone.
# Writes a temporary file next to dest (created 0600) and renames it over dest.
install_file() {
  local src=$1 dest=$2 mode=$3 owner=$4
  if [ -L "$dest" ]; then
    die "$dest is a symlink; refusing to replace it"
  fi
  if [ -f "$dest" ] && cmp -s -- "$src" "$dest" && has_mode_owner "$dest" "$mode" "$owner"; then
    CHANGED=0
    printf '%s: unchanged\n' "$dest"
    return 0
  fi
  INSTALL_TMP=$(mktemp -- "$dest.XXXXXX") || {
    INSTALL_TMP=""
    die "could not create a temporary file next to $dest"
  }
  cat -- "$src" >"$INSTALL_TMP" || install_abort "could not copy $src for $dest"
  chown -- "$owner" "$INSTALL_TMP" || install_abort "could not chown the new $dest"
  chmod -- "$mode" "$INSTALL_TMP" || install_abort "could not chmod the new $dest"
  mv -f -T -- "$INSTALL_TMP" "$dest" || install_abort "could not move the new $dest into place"
  INSTALL_TMP=""
  CHANGED=1
  printf '%s: updated\n' "$dest"
}

validate_endpoint() {
  [[ $1 =~ $ENDPOINT_RE ]] || die "endpoint must look like https://<32 hex>.r2.cloudflarestorage.com"
}

# lstat_id <path>: prints "<file type>|<device>:<inode>" without following a symlink.
lstat_id() { stat -c '%F|%d:%i' -- "$1"; }

is_regular_id() {
  case ${1%%|*} in
    "regular file" | "regular empty file") return 0 ;;
    *) return 1 ;;
  esac
}

# take_credentials <file>
# Copies the pending credentials file once into $WORK/credentials and records
# its identity in CREDENTIALS_ID. It must be a regular file, not a symlink, and
# must still be the same file after the copy.
take_credentials() {
  local file=$1 after
  [ -n "$WORK" ] || die "no work directory"
  CREDENTIALS_ID=$(lstat_id "$file" 2>/dev/null) || die "credentials file not found: $file"
  is_regular_id "$CREDENTIALS_ID" || die "credentials file must be a regular file, not a symlink: $file"
  # nofollow refuses a symlink swapped in since the check; nonblock keeps a
  # swapped-in FIFO from hanging the run. Either way the identity check fails.
  (umask 077 && dd if="$file" of="$WORK/credentials" iflag=nofollow,nonblock status=none) ||
    die "could not read the credentials file: $file"
  after=$(lstat_id "$file" 2>/dev/null) || die "credentials file vanished while it was read: $file"
  if [ "$after" != "$CREDENTIALS_ID" ] || ! is_regular_id "$after"; then
    die "credentials file changed while it was read; refusing it: $file"
  fi
}

# read_credentials <file>
# Sets LITESTREAM_ACCESS_KEY_ID and LITESTREAM_SECRET_ACCESS_KEY. Error messages
# name the rule that failed and never include a value.
read_credentials() {
  local file=$1 line
  local -a lines
  local key_id="" secret="" key_ids=0 secrets=0
  if [ -L "$file" ] || [ ! -f "$file" ]; then
    die "credentials file must be a regular file, not a symlink: $file"
  fi
  mapfile -t lines <"$file" || die "could not read $file"
  [ "${#lines[@]}" -eq 2 ] || die "$CREDENTIALS_RULE"
  for line in "${lines[@]}"; do
    if [[ $line =~ $KEY_ID_RE ]]; then
      key_id=${BASH_REMATCH[1]}
      key_ids=$((key_ids + 1))
    elif [[ $line =~ $SECRET_RE ]]; then
      secret=${BASH_REMATCH[1]}
      secrets=$((secrets + 1))
    else
      die "$CREDENTIALS_RULE"
    fi
  done
  { [ "$key_ids" -eq 1 ] && [ "$secrets" -eq 1 ]; } || die "$CREDENTIALS_RULE"
  LITESTREAM_ACCESS_KEY_ID=$key_id
  LITESTREAM_SECRET_ACCESS_KEY=$secret
}

# remove_pending_credentials <file>
# Removes the pending file only while it is the regular file take_credentials
# read, then shreds the installer's own copy. rm never follows a symlink.
remove_pending_credentials() {
  local file=$1 now
  now=$(lstat_id "$file" 2>/dev/null) ||
    die "$file is gone since it was read; the pending file was not removed"
  if ! is_regular_id "$now" || [ "${now#*|}" != "${CREDENTIALS_ID#*|}" ]; then
    die "$file changed since it was read; refusing it, the pending file was not removed"
  fi
  rm -f -- "$file" || die "could not remove $file"
  { [ ! -e "$file" ] && [ ! -L "$file" ]; } || die "could not remove $file"
  printf '%s: removed\n' "$file"
  if [ -f "$WORK/credentials" ]; then
    shred -u -- "$WORK/credentials" || die "could not shred the installer's copy of the credentials"
  fi
}

# write_env <dest> <owner>
# Renders the three lines from the globals LITESTREAM_ACCESS_KEY_ID,
# LITESTREAM_SECRET_ACCESS_KEY and LITESTREAM_R2_ENDPOINT into the work
# directory, then installs them 0600.
write_env() {
  local dest=$1 owner=$2
  if [ -L "$dest" ]; then
    die "$dest is a symlink; refusing to replace it"
  fi
  [ -n "$WORK" ] || die "no work directory"
  (
    umask 077
    printf 'LITESTREAM_ACCESS_KEY_ID=%s\nLITESTREAM_SECRET_ACCESS_KEY=%s\nLITESTREAM_R2_ENDPOINT=%s\n' \
      "$LITESTREAM_ACCESS_KEY_ID" "$LITESTREAM_SECRET_ACCESS_KEY" "$LITESTREAM_R2_ENDPOINT" >"$WORK/env"
  ) || die "could not render $dest"
  install_file "$WORK/env" "$dest" 0600 "$owner"
  shred -u -- "$WORK/env" || die "could not shred the rendered $dest"
}

# check_existing_env <file> <owner>
check_existing_env() {
  local file=$1 owner=$2 line hint
  local -a lines
  local key_ids=0 secrets=0 endpoints=0
  hint="pass --credentials and --endpoint to create it"
  if [ -L "$file" ] || [ ! -f "$file" ]; then
    die "$file must be a regular file, not a symlink; $hint"
  fi
  has_mode_owner "$file" 0600 "$owner" || die "$file must be mode 0600 and owned by $owner; $hint"
  mapfile -t lines <"$file" || die "could not read $file"
  [ "${#lines[@]}" -eq 3 ] || die "$file must hold exactly the three litestream lines; $hint"
  for line in "${lines[@]}"; do
    if [[ $line =~ $KEY_ID_RE ]]; then
      key_ids=$((key_ids + 1))
    elif [[ $line =~ $SECRET_RE ]]; then
      secrets=$((secrets + 1))
    elif [[ $line =~ $ENDPOINT_LINE_RE ]] && [[ ${BASH_REMATCH[1]} =~ $ENDPOINT_RE ]]; then
      endpoints=$((endpoints + 1))
    else
      die "$file must hold exactly the three litestream lines; $hint"
    fi
  done
  { [ "$key_ids" -eq 1 ] && [ "$secrets" -eq 1 ] && [ "$endpoints" -eq 1 ]; } ||
    die "$file must hold exactly the three litestream lines; $hint"
}

# install_litestream <dest> <owner> <url> <tarball sha256> <binary sha256>
# Sets CHANGED like install_file. Downloads nothing when dest already matches.
install_litestream() {
  local dest=$1 owner=$2 url=$3 tarball_sha=$4 binary_sha=$5 bin sum
  if [ -L "$dest" ]; then
    die "$dest is a symlink; refusing to replace it"
  fi
  if [ -f "$dest" ]; then
    sum=$(sha256sum -- "$dest") || die "could not hash $dest"
    if [ "${sum%% *}" = "$binary_sha" ]; then
      CHANGED=0
      printf '%s: unchanged\n' "$dest"
      return 0
    fi
  fi
  [ -n "$WORK" ] || die "no work directory"
  rm -rf -- "$WORK/litestream.tar.gz" "$WORK/extract" || die "could not clear $WORK"
  curl -fsSL --proto '=https' --tlsv1.2 -o "$WORK/litestream.tar.gz" "$url" ||
    die "download failed: $url"
  sum=$(sha256sum -- "$WORK/litestream.tar.gz") || die "could not hash the tarball"
  [ "${sum%% *}" = "$tarball_sha" ] || die "downloaded tarball does not match the pinned sha256"
  mkdir -- "$WORK/extract" || die "could not create $WORK/extract"
  tar -xzf "$WORK/litestream.tar.gz" --no-same-owner -C "$WORK/extract" litestream ||
    die "could not extract litestream from the tarball"
  bin=$WORK/extract/litestream
  { [ -f "$bin" ] && [ ! -L "$bin" ]; } || die "the litestream member is not a regular file"
  sum=$(sha256sum -- "$bin") || die "could not hash the litestream binary"
  [ "${sum%% *}" = "$binary_sha" ] || die "the litestream binary does not match the pinned sha256"
  install_file "$bin" "$dest" 0755 "$owner"
}

# ensure_backup_user: Litestream runs as its own system user. Sets CHANGED.
ensure_backup_user() {
  if getent passwd "$backup_user" >/dev/null; then
    CHANGED=0
    echo "user $backup_user: unchanged"
    return 0
  fi
  useradd --system --user-group --no-create-home --home-dir "$state_home" \
    --shell /usr/sbin/nologin "$backup_user" || die "could not create user $backup_user"
  CHANGED=1
  echo "user $backup_user: updated"
}

# ensure_sqlite3: restore-backup needs the sqlite3 command-line tool.
ensure_sqlite3() {
  if command -v "$SQLITE3_CMD" >/dev/null 2>&1; then
    echo "sqlite3: unchanged"
    return 0
  fi
  # A fresh server may have a stale package index.
  DEBIAN_FRONTEND=noninteractive apt-get update -q || die "apt-get update failed"
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends sqlite3 ||
    die "could not install sqlite3 with apt-get"
  command -v "$SQLITE3_CMD" >/dev/null 2>&1 || die "sqlite3 is still missing after apt-get install"
  echo "sqlite3: installed"
}

# units_need_reload: true when systemd reports a changed unit file it has not
# loaded yet, for example after an earlier run failed at daemon-reload.
units_need_reload() {
  local out
  out=$(systemctl show -p NeedDaemonReload --value "$backup_service" "$backup_path") ||
    die "could not read NeedDaemonReload for the litestream units"
  grep -qx yes <<<"$out"
}

# enable_unit <unit>
enable_unit() {
  local unit=$1 state
  state=$(systemctl is-enabled "$unit" 2>/dev/null || true)
  if [ "$state" = enabled ]; then
    echo "$unit enable: unchanged"
    return 0
  fi
  systemctl enable "$unit" >/dev/null 2>&1 || die "could not enable $unit"
  echo "$unit enable: updated"
}

# ensure_path_active <restarted>: leaves litestream.path active, so the service
# is started again whenever the database exists. <restarted> is 1 when this run
# already restarted it and reported that.
ensure_path_active() {
  local restarted=$1
  if systemctl is-active --quiet "$backup_path"; then
    if [ "$restarted" -ne 1 ]; then
      echo "$backup_path: unchanged"
    fi
  else
    systemctl start "$backup_path" ||
      die "could not start $backup_path; any pending credentials file was kept"
    echo "$backup_path: started"
  fi
  systemctl is-active --quiet "$backup_path" || die "$backup_path is not active"
}

# env_newer_than_service <env file>: true when the env file changed after the
# service's main process last started, for example when an earlier run wrote
# new credentials but failed to restart.
env_newer_than_service() {
  local env_file=$1 started env_mtime
  started=$(systemctl show "$backup_service" -p ExecMainStartTimestamp --timestamp=unix --value) ||
    die "could not read the start time of $backup_service"
  started=${started#@}
  [[ $started =~ ^[0-9]+$ ]] || return 1
  env_mtime=$(stat -c %Y -- "$env_file") || die "could not stat $env_file"
  [ "$env_mtime" -gt "$started" ]
}

main() {
  local credentials="" endpoint="" any_changed=0 units_changed=0 needs_restart=0 f
  local instance=prod app_user=emotiona stream=litestream
  local etc env_file libdir data state db backup_user state_home backup_service backup_path
  local units=$DESTDIR/etc/systemd/system reload=0

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --instance)
        if [ "$#" -lt 2 ] || [ "$2" != dev ]; then
          usage
          exit 2
        fi
        instance=dev
        shift 2
        ;;
      --credentials)
        [ "$#" -ge 2 ] || {
          usage
          exit 2
        }
        credentials=$2
        shift 2
        ;;
      --endpoint)
        [ "$#" -ge 2 ] || {
          usage
          exit 2
        }
        endpoint=$2
        shift 2
        ;;
      *)
        usage
        exit 2
        ;;
    esac
  done
  if { [ -n "$credentials" ] && [ -z "$endpoint" ]; } || { [ -z "$credentials" ] && [ -n "$endpoint" ]; }; then
    die "--credentials and --endpoint must be given together"
  fi

  if [ "$instance" = dev ]; then
    app_user=emotiona-dev
    stream=litestream-dev
    BACKUP_OWNER=emotiona-dev-backup:emotiona-dev-backup
  fi
  backup_user=$app_user-backup
  state_home=/var/lib/$backup_user
  etc=$DESTDIR/etc/$app_user
  env_file=$etc/litestream.env
  libdir=$DESTDIR/usr/local/lib/$app_user
  data=$DESTDIR/var/lib/$app_user/data
  db=$data/accounts.sqlite3
  state=$DESTDIR$state_home
  backup_service=$stream.service
  backup_path=$stream.path

  [ "$(id -u)" = 0 ] || die "run as root"
  [ "$(uname -m)" = "x86_64" ] || die "this installer pins the x86_64 Litestream build"
  getent passwd "$app_user" >/dev/null || die "user $app_user is missing; run install.sh first"
  [ -d "$data" ] || die "$data is missing; run install.sh first"
  for f in "$stream.yml" "$backup_service" "$backup_path" backup-prepare.sh restore-backup.sh; do
    [ -f "$here/$f" ] || die "missing $here/$f"
  done

  if [ "$instance" = dev ]; then
    local config_text
    config_text=$(cat -- "$here/$stream.yml") || die "could not read $stream.yml"
    [[ $config_text != *emotiona-backups* ]] || die "dev config must never name emotiona-backups"
  fi

  # Before anything that removes pending credentials, so a failed run can be repeated.
  ensure_sqlite3

  make_work_dir

  # ---- credentials, read once -------------------------------------------------

  if [ -n "$credentials" ]; then
    validate_endpoint "$endpoint"
    take_credentials "$credentials"
    read_credentials "$WORK/credentials"
    LITESTREAM_R2_ENDPOINT=$endpoint
    needs_restart=1
  fi

  # ---- user and files -----------------------------------------------------------

  ensure_backup_user
  if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi

  # Litestream's metadata and the restore script's working files live here; a
  # fresh server must not depend on systemd creating it.
  ensure_dir "$state" 0700 "$BACKUP_OWNER"

  ensure_dir "$etc" 0755 "$ROOT_OWNER"

  if [ -n "$credentials" ]; then
    write_env "$env_file" "$ROOT_OWNER"
    if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi
  else
    check_existing_env "$env_file" "$ROOT_OWNER"
    echo "$env_file: unchanged"
  fi

  install_litestream "$DESTDIR/usr/local/bin/litestream" "$ROOT_OWNER" \
    "$LITESTREAM_URL" "$LITESTREAM_TARBALL_SHA256" "$LITESTREAM_BINARY_SHA256"
  if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi

  ensure_dir "$libdir" 0755 "$ROOT_OWNER"
  install_file "$here/backup-prepare.sh" "$libdir/backup-prepare" 0755 "$ROOT_OWNER"
  if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi
  install_file "$here/restore-backup.sh" "$libdir/restore-backup" 0755 "$ROOT_OWNER"
  if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi

  install_file "$here/$stream.yml" "$etc/litestream.yml" 0644 "$ROOT_OWNER"
  if [ "$CHANGED" -eq 1 ]; then any_changed=1; fi

  for f in "$backup_service" "$backup_path"; do
    install_file "$here/$f" "$units/$f" 0644 "$ROOT_OWNER"
    if [ "$CHANGED" -eq 1 ]; then units_changed=1; fi
  done

  # ---- units --------------------------------------------------------------------

  # Reload for a unit file written now, and also when systemd still reports an
  # unloaded change: an earlier run may have written it and failed at the reload.
  if [ "$units_changed" -eq 1 ]; then
    reload=1
  elif units_need_reload; then
    reload=1
  fi
  if [ "$reload" -eq 1 ]; then
    any_changed=1
    needs_restart=1
    systemctl daemon-reload || die "systemctl daemon-reload failed"
    # A running path unit keeps its old watch until it is restarted.
    systemctl restart "$backup_path" ||
      die "could not restart $backup_path; any pending credentials file was kept"
    echo "$backup_path: restarted"
  fi
  enable_unit "$backup_path"
  enable_unit "$backup_service"

  # Restart for new credentials or files, and also when the env file is newer
  # than the running service: an earlier run may have written it and then
  # failed before the restart.
  if [ "$any_changed" -eq 1 ] || { [ "$needs_restart" -eq 0 ] && env_newer_than_service "$env_file"; }; then
    needs_restart=1
  fi

  if [ -e "$db" ]; then
    if [ "$needs_restart" -eq 1 ]; then
      systemctl restart "$backup_service" ||
        die "could not restart $backup_service; any pending credentials file was kept"
      echo "$backup_service: restarted"
    elif ! systemctl is-active --quiet "$backup_service"; then
      systemctl start "$backup_service" ||
        die "could not start $backup_service; any pending credentials file was kept"
      echo "$backup_service: started"
    else
      echo "$backup_service: unchanged"
    fi
    systemctl is-active --quiet "$backup_service" ||
      die "$backup_service is not active; see journalctl -u $backup_service"
    ensure_path_active "$reload"
  else
    # litestream.path starts the service once emotiona-api creates the database.
    ensure_path_active "$reload"
    echo "$backup_service: waiting for $db"
  fi

  # Only after the service is verified, so a failed run can be repeated.
  if [ -n "$credentials" ]; then
    remove_pending_credentials "$credentials"
  fi

  echo "done"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi

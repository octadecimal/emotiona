#!/usr/bin/env bash
# Activate one Emotiona release.
#
# Installed as activate-release under /usr/local/lib/emotiona or
# /usr/local/lib/emotiona-dev and run as root through sudo.
#
# Usage: activate-release <sha>-<artifact id> (order=<n> [force] | force)   (gzip tar archive on stdin)
#
# Before it touches the running service, the new release must pass the server
# ordering guard and start. The ordering guard compares the monotonic order key
# against $ROOT/active-order and refuses older releases (or a retry of a
# manually rolled-back release) with exit 66, and refuses a different commit at
# the same order with exit 67, unless "force" is passed. A pre-flight then
# runs its binary as a transient systemd unit on a side port bound to 127.0.0.1,
# with the sandboxing of emotiona.service and the same environment, and requires
# /api/health and the signed-out / to be right, all within one deadline. The unit
# is always stopped, and the stop confirmed, before the switch. A release that
# fails the pre-flight never takes traffic: current, ready-release, active-order
# and the running service stay as they were. Only then does it swap current,
# restart the service, verify, and roll back on failure.
#
# Exit codes: 0 activated, 1 the release failed its pre-flight or had a corrupt
# or invalid active-order path (nothing changed), or activation failed and was
# rolled back (or there was nothing to roll back to), 2 rollback failed too, 64
# bad usage, 65 archive rejected, 66 older or rolled-back release refused by
# ordering guard, 67 different commit at the same order refused by ordering
# guard, 75 another activation holds the lock.
#
set -euo pipefail
umask 027

# Keep the instance lookup in the installed script. Its directory is fixed by
# install.sh and is root-owned. Resolve symlinks before checking that directory.
helper_dir=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")
case "$helper_dir" in
  /usr/local/lib/emotiona)
    instance=emotiona
    live_port=8080
    PREFLIGHT_PORT=8081
    resource_caps=(CPUWeight=100 MemoryMax=1G)
    ;;
  /usr/local/lib/emotiona-dev)
    instance=emotiona-dev
    live_port=8090
    PREFLIGHT_PORT=8091
    resource_caps=(CPUWeight=20 CPUQuota=100% MemoryMax=768M MemorySwapMax=128M)
    ;;
  *)
    (trap '' PIPE; printf 'activate-release: unsupported installation directory: %s\n' "$helper_dir" >&2) || true
    exit 64
    ;;
esac

ROOT=/opt/$instance
DATA_HOME=/var/lib/$instance
SERVICE=$instance.service
SERVICE_USER=$instance
SERVICE_GROUP=$instance
SYSTEMCTL=systemctl
SYSTEMD_RUN=systemd-run
ENV_FILE=/etc/$instance/env
SECRETS_FILE=/etc/$instance/secrets.env
PREFLIGHT_UNIT=$instance-preflight.service
PREFLIGHT_TIMEOUT=30
JOURNALCTL=journalctl
SS=ss
BASE_URL=http://127.0.0.1:$live_port
HEALTH_TIMEOUT=30
HEALTH_INTERVAL=1
LOCK_FILE=/run/lock/$instance-activate.lock
KEEP_RELEASES=5
MAX_ARCHIVE_BYTES=268435456
MANIFEST=$helper_dir/installed.sha256

ID_RE='^[0-9a-f]{40}-[0-9]{1,20}$'
ORDER_ARG_RE='^order=([1-9][0-9]{0,17})$'
ACTIVE_ORDER_LINE_RE='^([1-9][0-9]{0,17}) ([0-9a-f]{40})$'

# Output may go to a dropped SSH connection; a failed write must never abort the run.
log() { printf '%s\n' "$*" >&2 || true; }

# The very first output: the hash of the manifest install.sh wrote for the files
# in deploy/vps, so CI can tell whether the server setup matches Git. "missing"
# when there is no manifest. A failed write must not abort the run.
if [ -f "$MANIFEST" ]; then
  manifest_sha=$(sha256sum -- "$MANIFEST" | cut -d' ' -f1)
else
  manifest_sha=missing
fi
# SIGPIPE is ignored in a subshell so a closed stdout cannot kill the script here.
(trap '' PIPE; printf 'helper deploy-vps sha256=%s\n' "$manifest_sha") || true

usage() {
  log "usage: activate-release <sha>-<artifact id> (order=<n> [force] | force)  (gzip tar archive on stdin)"
  exit 64
}

req_order=""
force=false
if [ "$#" -eq 2 ]; then
  id=$1
  if [[ $2 =~ $ORDER_ARG_RE ]]; then
    req_order=${BASH_REMATCH[1]}
  elif [ "$2" = force ]; then
    force=true
  else
    usage
  fi
elif [ "$#" -eq 3 ]; then
  id=$1
  if [[ $2 =~ $ORDER_ARG_RE ]] && [ "$3" = force ]; then
    req_order=${BASH_REMATCH[1]}
    force=true
  else
    usage
  fi
else
  usage
fi
[[ $id =~ $ID_RE ]] || usage
sha=${id%%-*}

# One activation at a time, held until this process exits.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  log "another activation is in progress"
  exit 75
fi

RELEASES=$ROOT/releases
CURRENT=$ROOT/current
READY=$ROOT/ready-release
ACTIVE_ORDER=$ROOT/active-order

cur_target=$(readlink "$CURRENT" 2>/dev/null || true)
cur_sha=""
if [[ $cur_target =~ ^releases/([0-9a-f]{40})-[0-9]{1,20}$ ]]; then
  cur_sha=${BASH_REMATCH[1]}
fi

# Server-side ordering guard: refuse to replace a newer active release with an
# older one (exit 66), refuse a retry of a commit that was manually rolled back
# (exit 66), and refuse a different commit at the same order (exit 67), unless
# force was passed.
active_order=""
active_sha=""
if [ -L "$ACTIVE_ORDER" ] || { [ -e "$ACTIVE_ORDER" ] && [ ! -f "$ACTIVE_ORDER" ]; }; then
  log "active-order path $ACTIVE_ORDER is not a regular file; refusing activation"
  exit 1
fi
if [ -f "$ACTIVE_ORDER" ]; then
  order_lines=()
  if mapfile -t order_lines <"$ACTIVE_ORDER" &&
    [ "${#order_lines[@]}" -eq 1 ] &&
    [[ ${order_lines[0]} =~ $ACTIVE_ORDER_LINE_RE ]]; then
    active_order=${BASH_REMATCH[1]}
    active_sha=${BASH_REMATCH[2]}
  elif [ "$force" = true ]; then
    log "warning: ignoring corrupt active-order file $ACTIVE_ORDER because force was set (pass order=<n> force to repair it)"
  else
    log "active-order file $ACTIVE_ORDER is corrupt; refusing activation without force"
    exit 1
  fi
fi

if [ "$force" = false ] && [ -n "$active_order" ]; then
  if ((req_order < active_order)); then
    log "refused: release $id (order $req_order) is older than active release $active_sha (order $active_order)"
    exit 66
  fi
  if ((req_order == active_order)); then
    if [ "$sha" != "$active_sha" ]; then
      log "refused: release $id (order $req_order) conflicts with active release $active_sha at the same order ($active_order)"
      exit 67
    fi
    if [ "$cur_sha" != "$active_sha" ]; then
      log "refused: release $id (order $req_order) matches recorded floor $active_sha, but current release is ${cur_sha:-none}"
      exit 66
    fi
  fi
fi

mkdir -p "$RELEASES"

WORK=""
STAGING=""
READY_TMP=""
ORDER_TMP=""

# ---- pre-flight helpers: the side unit and its bounded shutdown -----------------

# pf_cap <max seconds>: the time left until PREFLIGHT_DEADLINE, at most <max> and
# at least 0.1 s, so no call can outlive the one pre-flight deadline.
pf_cap() {
  local left_ms max_ms=$(($1 * 1000))
  left_ms=$(((PREFLIGHT_DEADLINE - $(now_ns)) / 1000000))
  if [ "$left_ms" -gt "$max_ms" ]; then left_ms=$max_ms; fi
  if [ "$left_ms" -lt 100 ]; then left_ms=100; fi
  ms_to_seconds "$left_ms"
}

# unit_state <seconds>: prints the one word systemctl is-active says about the
# pre-flight unit, or nothing when the query fails or times out. Only that word
# is acted on, never the exit status.
unit_state() {
  local out
  out=$(timeout "$1" "$SYSTEMCTL" is-active "$PREFLIGHT_UNIT" 9>&- 2>/dev/null) || true
  printf '%s' "$out"
}

# pf_confirmed <seconds>: true when the unit is confirmed shut down. An unloaded
# unit (the unit is started with --collect) prints inactive, so that counts.
pf_confirmed() {
  local state
  state=$(unit_state "$1")
  [ "$state" = inactive ] || [ "$state" = failed ]
}

# Cleanup has its own fixed budget, apart from the pre-flight deadline: stop 25 s
# (above TimeoutStopSec=20), check 5 s, SIGKILL 5 s, check 5 s, stop 5 s, check
# 5 s, and 5 s for the journal on a failure. Keep PREFLIGHT_CLEANUP_BUDGET equal
# to that sum.
PREFLIGHT_CLEANUP_BUDGET=$((25 + 5 + 5 + 5 + 5 + 5 + 5))

# stop_preflight: stop the unit and confirm it, escalating on our own unit only:
# stop, then SIGKILL, then stop again, checking after each.
stop_preflight() {
  # Their stderr is dropped: a unit that already exited is unloaded (--collect), and
  # systemctl complains "not loaded". What counts is the confirmation after each.
  timeout 25 "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- 2>/dev/null || true
  if pf_confirmed 5; then return 0; fi
  timeout 5 "$SYSTEMCTL" kill --signal=SIGKILL "$PREFLIGHT_UNIT" 9>&- 2>/dev/null || true
  if pf_confirmed 5; then return 0; fi
  timeout 5 "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- 2>/dev/null || true
  pf_confirmed 5
}

# shut_down_preflight: the one place that stops the unit (EXIT cleanup, failure
# path and the stop before the switch). Only a unit systemd-run started is ever
# stopped. Fails, once and for good, when the stop cannot be confirmed.
shut_down_preflight() {
  if [ "$PREFLIGHT_STARTED" != true ]; then return 0; fi
  if [ "$PREFLIGHT_STUCK" = true ]; then return 1; fi
  if stop_preflight; then
    PREFLIGHT_STARTED=false
    return 0
  fi
  PREFLIGHT_STUCK=true
  log "pre-flight cleanup failed: $PREFLIGHT_UNIT is still running"
  return 1
}

PREFLIGHT_STARTED=false  # systemd-run succeeded and the unit is not yet confirmed stopped
PREFLIGHT_OURS=false     # the unit was started by this run, so its log is ours to show
PREFLIGHT_STUCK=false    # the unit could not be confirmed stopped
PREFLIGHT_NONCE=""       # tags this run's journal lines (LogExtraFields)
PREFLIGHT_DEADLINE=0
PREFLIGHT_SIGNAL=""
cleanup() {
  local rc=$?
  # The side process must be gone before anything else is removed or restarted.
  shut_down_preflight || if [ "$rc" -eq 0 ]; then rc=1; fi
  if [ -n "$STAGING" ]; then rm -rf "$STAGING"; fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  if [ -n "$READY_TMP" ]; then rm -f "$READY_TMP"; fi
  if [ -n "$ORDER_TMP" ]; then rm -f "$ORDER_TMP"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

WORK=$(mktemp -d "$RELEASES/.incoming.XXXXXX")
archive=$WORK/archive.tar.gz

# Read at most one byte more than the cap so oversized input is detected.
head -c "$((MAX_ARCHIVE_BYTES + 1))" >"$archive"
size=$(stat -c %s "$archive")
if [ "$size" -eq 0 ]; then
  log "archive rejected: empty input"
  exit 65
fi
if [ "$size" -gt "$MAX_ARCHIVE_BYTES" ]; then
  log "archive rejected: larger than $MAX_ARCHIVE_BYTES bytes"
  exit 65
fi

# The archive is fully read. From here a dropped client connection must not
# kill the script between the swap and a rollback.
trap '' HUP PIPE

# Validate and extract with the same parser so no tar differential exists.
STAGING=$(mktemp -d "$RELEASES/.staging.XXXXXX")
python3 -I - "$archive" "$STAGING" "$sha" <<'PY' || exit "$?"
import sys
import tarfile

archive, dest, sha = sys.argv[1:4]
MAX_TOTAL = 1 << 30
MAX_MEMBERS = 20000
TOP_LEVEL = {"bin", "web", "release.txt"}
REQUIRED = ("bin/emotiona-api", "web/index.html", "web/sign-in.html", "release.txt")


def reject(message):
    print("archive rejected: " + message, file=sys.stderr)
    sys.exit(65)


def check_name(name):
    if not name:
        reject("empty member name")
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        reject("member name is not valid UTF-8")
    if name.startswith("/"):
        reject("absolute member name %r" % name)
    if "\\" in name or any(ord(c) < 32 or 127 <= ord(c) < 160 for c in name):
        reject("member name %r has a backslash or control character" % name)
    for part in name.split("/"):
        if part in ("", ".", ".."):
            reject("member name %r has an empty, '.' or '..' component" % name)


def inspect():
    files = set()
    dirs = set()
    total = 0
    count = 0
    release_txt = None
    with tarfile.open(archive, "r:gz") as tf:
        for member in tf:
            count += 1
            if count > MAX_MEMBERS:
                reject("more than %d members" % MAX_MEMBERS)
            name = member.name
            check_name(name)
            if name in files or name in dirs:
                reject("duplicate member %r" % name)
            if name.split("/")[0] not in TOP_LEVEL:
                reject("unexpected top-level entry %r" % name)
            if member.type in (tarfile.REGTYPE, tarfile.AREGTYPE):
                total += member.size
                if total > MAX_TOTAL:
                    reject("uncompressed size is over %d bytes" % MAX_TOTAL)
                files.add(name)
                if name == "release.txt":
                    if member.size > 1024:
                        reject("release.txt is too large")
                    release_txt = tf.extractfile(member).read()
            elif member.type == tarfile.DIRTYPE:
                dirs.add(name)
            else:
                reject("%r is not a regular file or directory" % name)
    for name in sorted(files | dirs):
        parts = name.split("/")
        for i in range(1, len(parts)):
            if "/".join(parts[:i]) in files:
                reject("%r sits below a regular file" % name)
    for name in REQUIRED:
        if name not in files:
            reject("missing regular file %s" % name)
    if release_txt != sha.encode("ascii") + b"\n":
        reject("release.txt does not match %s followed by one newline" % sha)


def main():
    inspect()
    with tarfile.open(archive, "r:gz") as tf:
        tf.extractall(dest, filter="data")


try:
    main()
except SystemExit:
    raise
except Exception as exc:  # any parser failure is a rejection
    reject("%s: %s" % (type(exc).__name__, exc))
PY

# Ownership and modes. The unit reads release.env for EMOTIONA_RELEASE.
printf 'EMOTIONA_RELEASE=%s\n' "$sha" >"$STAGING/release.env"
if [ "$(id -u)" -eq 0 ]; then
  chown -R "root:$SERVICE_GROUP" "$STAGING"
else
  chgrp -R "$SERVICE_GROUP" "$STAGING"
fi
find "$STAGING" -type d -exec chmod 0750 {} +
find "$STAGING" -type f -exec chmod 0640 {} +
chmod 0750 "$STAGING/bin/emotiona-api"

# sha256_of <file>: prints the SHA-256, or fails when hashing fails or prints
# anything but 64 lowercase hex digits.
sha256_of() {
  local out
  out=$(sha256sum "$1") || return 1
  out=${out%% *}
  [[ $out =~ ^[0-9a-f]{64}$ ]] || return 1
  printf '%s' "$out"
}

now_ns() { date +%s%N; }

# ms_to_seconds <milliseconds>: decimal seconds for curl --max-time and sleep.
ms_to_seconds() { printf '%d.%03d' "$(($1 / 1000))" "$(($1 % 1000))"; }

# wait_for_health <base url> <sha> <deadline, ns since the epoch> [<unit to
# watch>]: poll /api/health until it reports <sha>. A poll counts only when curl
# exits 0 and the body is exactly the expected JSON. Never returns success after
# the deadline: every request is capped at the time left, and so is every sleep.
# With a unit to watch, it returns 2 at once when is-active confirms that unit
# is inactive or failed.
wait_for_health() {
  local base=$1 want=$2 deadline=$3 unit=${4:-}
  local expected body remaining_ms cap_ms interval_ms sleep_ms state
  expected=$(printf '{"status":"ok","release":"%s"}' "$want")
  interval_ms=$(awk -v s="$HEALTH_INTERVAL" 'BEGIN { printf "%d", s * 1000 }')
  while :; do
    remaining_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$remaining_ms" -le 0 ]; then
      return 1
    fi
    cap_ms=$((remaining_ms < 2000 ? remaining_ms : 2000))
    if body=$(curl -fsS --max-time "$(ms_to_seconds "$cap_ms")" "$base/api/health" 2>/dev/null) &&
      [ "$body" = "$expected" ] && [ "$(now_ns)" -le "$deadline" ]; then
      return 0
    fi
    if [ -n "$unit" ]; then
      state=$(unit_state "$(pf_cap 5)")
      if [ "$state" = inactive ] || [ "$state" = failed ]; then
        return 2
      fi
    fi
    remaining_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$remaining_ms" -le 0 ]; then
      return 1
    fi
    sleep_ms=$((remaining_ms < interval_ms ? remaining_ms : interval_ms))
    sleep "$(ms_to_seconds "$sleep_ms")"
  done
}

# verify <base url> <sha> <release dir> <seconds to wait for health> [<unit to
# watch> <deadline, ns>]: sets REASON on failure, INDEX_SHA on success.
# The request is signed out, so the server answers / with the release's
# web/sign-in.html; INDEX_SHA is the SHA-256 of that response. Without a deadline
# the wait starts now and the page fetch gets a flat 5 s; with one (the
# pre-flight) both share what is left of it.
REASON=""
INDEX_SHA=""
verify() {
  local base=$1 want=$2 dir=$3 timeout=$4 unit=${5:-} deadline=${6:-} served rc=0
  local fetch_ms=5000 shared_deadline=false served_sha release_sha
  if [ -z "$deadline" ]; then
    deadline=$(($(now_ns) + timeout * 1000000000))
  else
    shared_deadline=true
  fi
  wait_for_health "$base" "$want" "$deadline" "$unit" || rc=$?
  if [ "$rc" -eq 2 ]; then
    REASON="the release exited during pre-flight"
    return 1
  fi
  if [ "$rc" -ne 0 ]; then
    REASON="/api/health did not report release $want within ${timeout}s"
    return 1
  fi
  if [ "$shared_deadline" = true ]; then
    fetch_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$fetch_ms" -gt 5000 ]; then fetch_ms=5000; fi
    if [ "$fetch_ms" -le 0 ]; then
      REASON="could not fetch $base/ within ${timeout}s"
      return 1
    fi
  fi
  served=$WORK/served-signed-out.html
  if ! curl -fsS --max-time "$(ms_to_seconds "$fetch_ms")" -o "$served" "$base/" 2>/dev/null; then
    REASON="could not fetch $base/"
    return 1
  fi
  if ! served_sha=$(sha256_of "$served"); then
    REASON="could not hash the served signed-out page"
    return 1
  fi
  if ! release_sha=$(sha256_of "$dir/web/sign-in.html"); then
    REASON="could not hash the release's web/sign-in.html"
    return 1
  fi
  INDEX_SHA=$served_sha
  if [ "$served_sha" != "$release_sha" ]; then
    REASON="signed-out / differs from the release's web/sign-in.html"
    return 1
  fi
}

restart_service() {
  # Close the lock fd so a service started by systemctl cannot hold the lock.
  "$SYSTEMCTL" reset-failed "$SERVICE" 9>&- || true
  "$SYSTEMCTL" restart "$SERVICE" 9>&-
}

# Keep readiness absent for the full swap and verification, even when rechecking
# the same ID or rolling back to a release that was ready earlier.
invalidate_readiness() {
  if ! rm -f "$READY"; then
    REASON="could not remove the readiness marker"
    return 1
  fi
}

# Staging the marker beside its destination guarantees a same-filesystem rename.
publish_readiness() {
  local verified_id=$1
  if READY_TMP=$(mktemp "$ROOT/.ready-release.XXXXXX") &&
    printf '%s\n' "$verified_id" >"$READY_TMP" &&
    chgrp "$SERVICE_GROUP" "$READY_TMP" &&
    chmod 0640 "$READY_TMP" &&
    mv -T "$READY_TMP" "$READY"; then
    READY_TMP=""
    return 0
  fi
  if [ -n "$READY_TMP" ] && rm -f "$READY_TMP"; then READY_TMP=""; fi
  REASON="could not publish the readiness marker for $verified_id"
  return 1
}

# Publish the monotonic ordering floor atomically after verification succeeds.
# When force is used without order=, keep the existing floor intact so stale
# queued CI runs cannot overwrite a manual rollback.
publish_active_order() {
  local order_val=$1 verified_sha=$2
  if [ -z "$order_val" ]; then return 0; fi
  if ORDER_TMP=$(mktemp "$ROOT/.active-order.XXXXXX") &&
    printf '%s %s\n' "$order_val" "$verified_sha" >"$ORDER_TMP" &&
    chmod 0644 "$ORDER_TMP" &&
    python3 -I -c 'import os, sys
fd = os.open(sys.argv[1], os.O_RDONLY)
try:
    os.fsync(fd)
finally:
    os.close(fd)' "$ORDER_TMP" &&
    mv -T "$ORDER_TMP" "$ACTIVE_ORDER"; then
    ORDER_TMP=""
    return 0
  fi
  if [ -n "$ORDER_TMP" ] && rm -f "$ORDER_TMP"; then ORDER_TMP=""; fi
  REASON="could not publish the active order for $verified_sha"
  return 1
}

verify_and_publish() {
  local verified_id=$1
  verify "$BASE_URL" "${verified_id%%-*}" "$RELEASES/$verified_id" "$HEALTH_TIMEOUT" &&
    publish_readiness "$verified_id"
}

# Atomically point current at a release (relative link target).
swap_current() {
  rm -f "$CURRENT.new" || return 1
  ln -s "releases/$1" "$CURRENT.new" || return 1
  mv -T "$CURRENT.new" "$CURRENT"
}

report_success() {
  printf 'activated %s release=%s index-sha256=%s\n' "$id" "$sha" "$INDEX_SHA" || true
}

# Re-activating the running release only re-checks it.
if [ "$cur_target" = "releases/$id" ] && [ -d "$RELEASES/$id" ]; then
  log "release $id is already current; checking it without a restart"
  rm -rf "$STAGING"
  STAGING=""
  if invalidate_readiness && verify_and_publish "$id" && publish_active_order "$req_order" "$sha"; then
    report_success
    exit 0
  fi
  rm -f "$READY" || true
  log "activation of $id failed: $REASON"
  exit 1
fi

# RuntimeMaxSec is a safety net for a script killed too hard to stop the unit.
# It must exceed everything that can legitimately run: the pre-flight deadline,
# PREFLIGHT_TIMEOUT, plus the whole cleanup budget, plus 60 s of margin. With the
# default 30 s that is 30 + 55 + 60 = 145 s, well within deploy.sh's
# DEPLOY_SSH_TIMEOUT (300 s).
PREFLIGHT_RUNTIME_MAX=$((PREFLIGHT_TIMEOUT + PREFLIGHT_CLEANUP_BUDGET + 60))

# The sandboxing of the instance's service, line for line (a test compares them), so
# the pre-flight runs under the same restrictions as the live service.
PREFLIGHT_SANDBOX=(
  UMask=0027
  NoNewPrivileges=yes
  ProtectSystem=strict
  "ReadWritePaths=$DATA_HOME"
  PrivateTmp=yes
  ProtectHome=yes
  PrivateDevices=yes
  ProtectKernelTunables=yes
  ProtectKernelModules=yes
  ProtectKernelLogs=yes
  ProtectControlGroups=yes
  ProtectClock=yes
  ProtectHostname=yes
  RestrictSUIDSGID=yes
  RestrictRealtime=yes
  RestrictNamespaces=yes
  LockPersonality=yes
  SystemCallArchitectures=native
  CapabilityBoundingSet=
  AmbientCapabilities=
  "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX"
  "${resource_caps[@]}"
)

# preflight_fail <reason>: stop the unit if systemd-run started it, show the end
# of its log if the unit was ours, then say why as the very last line. Exits 1,
# also when the stop could not be confirmed (it says so first).
# The log is found by this run's nonce, a journal field the unit was started with,
# because a unit that crashed is unloaded (--collect) and has no invocation id left.
preflight_fail() {
  local reason=$1
  shut_down_preflight || true
  if [ "$PREFLIGHT_OURS" = true ]; then
    log "--- pre-flight log (last 20 lines) ---"
    timeout 5 "$JOURNALCTL" --sync 9>&- >/dev/null 2>&1 || true
    timeout 5 "$JOURNALCTL" "EMOTIONA_PREFLIGHT_RUN=$PREFLIGHT_NONCE" -n 20 --no-pager -o cat >&2 2>&1 9>&- || true
    log "--- end of pre-flight log ---"
  fi
  log "pre-flight of $id failed: $reason; nothing changed"
  exit 1
}

# bad_secrets_line <file>: prints the number of the first line of a secrets file that
# is not allowed, or nothing. Allowed are empty lines, comments that start with #, and
# NAME=value. All of it is plain ASCII with no backslash and no carriage return, and a
# value holds no space or quote. That is far less than systemd reads, so no line can
# run into the next one or end up in its log. install.sh has the same function.
bad_secrets_line() {
  LC_ALL=C awk '
    /[^ -~]/ || /\\/ { print NR; exit }
    /^$/ || /^#/ || /^[A-Za-z_][A-Za-z0-9_]*=[^ "\047]*$/ { next }
    { print NR; exit }
  ' "$1"
}

# Start the new binary on a side port and check it before it can take traffic.
# One deadline, PREFLIGHT_DEADLINE, covers every pre-flight call and the health
# and page checks; the shutdown has its own fixed budget. Any failure exits 1 with
# current, ready-release and the live service untouched. INT and TERM are still
# handled here, and also end in the shutdown.
preflight() {
  local -a args
  local property state out bad_line rc=0

  PREFLIGHT_DEADLINE=$(($(now_ns) + PREFLIGHT_TIMEOUT * 1000000000))

  # systemd logs the text of some lines it cannot use, and a failed pre-flight prints
  # that log into CI's public output. So check the file before systemd reads it, and
  # name only the line. Without the file there is nothing to check.
  if [ -e "$SECRETS_FILE" ] || [ -L "$SECRETS_FILE" ]; then
    if [ -L "$SECRETS_FILE" ] || [ ! -f "$SECRETS_FILE" ]; then
      preflight_fail "$SECRETS_FILE is not a regular file"
    fi
    if ! bad_line=$(bad_secrets_line "$SECRETS_FILE" 2>/dev/null); then
      preflight_fail "could not read $SECRETS_FILE"
    fi
    if [ -n "$bad_line" ]; then
      preflight_fail "line $bad_line of $SECRETS_FILE is not allowed; use NAME=value or # comment, in plain ASCII with no backslash or Windows line end, and no space or quote in a value"
    fi
  fi

  # Act only on a confirmed state. Inactive or failed leftovers are cleared; a
  # unit that may be running, or whose state is unknown, is not ours to touch.
  state=$(unit_state "$(pf_cap 5)")
  case $state in
    inactive | failed)
      timeout "$(pf_cap 5)" "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- 2>/dev/null || true
      timeout "$(pf_cap 5)" "$SYSTEMCTL" reset-failed "$PREFLIGHT_UNIT" 9>&- 2>/dev/null || true
      ;;
    active | activating | reloading | deactivating)
      preflight_fail "a pre-flight unit $PREFLIGHT_UNIT is already running"
      ;;
    *)
      preflight_fail "could not tell whether the pre-flight unit $PREFLIGHT_UNIT is running"
      ;;
  esac

  # Never touch whoever holds the side port; if it cannot be checked, fail closed.
  if ! out=$(timeout "$(pf_cap 5)" "$SS" -Hltn "sport = :$PREFLIGHT_PORT" 9>&- 2>/dev/null); then
    preflight_fail "could not check side port 127.0.0.1:$PREFLIGHT_PORT"
  fi
  if [ -n "${out//[[:space:]]/}" ]; then
    preflight_fail "side port 127.0.0.1:$PREFLIGHT_PORT is already in use"
  fi

  # Read last, so these win over the same names in the other files, the way
  # release.env does for the live unit.
  printf 'EMOTIONA_ADDR=127.0.0.1:%s\nEMOTIONA_STATIC_DIR=%s\nEMOTIONA_RELEASE=%s\n' \
    "$PREFLIGHT_PORT" "$STAGING/web" "$sha" >"$WORK/preflight.env"

  # A random tag on every journal line of this run, so the log can be found again
  # even after the unit is gone.
  if ! PREFLIGHT_NONCE=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n') || ! [[ $PREFLIGHT_NONCE =~ ^[0-9a-f]{32}$ ]]; then
    PREFLIGHT_NONCE=""
    preflight_fail "could not generate a run id for the pre-flight log"
  fi

  args=(--unit="$PREFLIGHT_UNIT" --quiet --collect --service-type=exec
    -p "User=$SERVICE_USER" -p "Group=$SERVICE_GROUP"
    -p "EnvironmentFile=-$SECRETS_FILE" -p "EnvironmentFile=$ENV_FILE" -p "EnvironmentFile=$WORK/preflight.env"
    -p "RuntimeMaxSec=$PREFLIGHT_RUNTIME_MAX" -p TimeoutStopSec=20
    -p "LogExtraFields=EMOTIONA_PREFLIGHT_RUN=$PREFLIGHT_NONCE")
  for property in "${PREFLIGHT_SANDBOX[@]}"; do
    args+=(-p "$property")
  done

  # Only a successful systemd-run makes the unit ours to stop; a failure such as
  # "Unit already exists" must never stop whatever holds that name. The exception
  # is a systemd-run that timeout killed (124, or 137 for KILL): systemd may have
  # created the unit already, and as the name was free or cleared just before,
  # under the lock, a unit with that name can only be ours. A signal that lands
  # as it returns is held until the flag is set, then handled.
  PREFLIGHT_SIGNAL=""
  trap 'PREFLIGHT_SIGNAL=130' INT
  trap 'PREFLIGHT_SIGNAL=143' TERM
  timeout "$(pf_cap "$PREFLIGHT_TIMEOUT")" "$SYSTEMD_RUN" "${args[@]}" -- "$STAGING/bin/emotiona-api" 9>&- || rc=$?
  if [ "$rc" -eq 0 ]; then
    PREFLIGHT_STARTED=true
    PREFLIGHT_OURS=true
  elif [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    state=$(unit_state 5)
    if [ "$state" != inactive ]; then
      PREFLIGHT_STARTED=true
      PREFLIGHT_OURS=true
    fi
  fi
  trap 'exit 130' INT
  trap 'exit 143' TERM
  if [ -n "$PREFLIGHT_SIGNAL" ]; then exit "$PREFLIGHT_SIGNAL"; fi
  if [ "$rc" -ne 0 ]; then
    if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
      preflight_fail "could not start the pre-flight unit $PREFLIGHT_UNIT (systemd-run timed out)"
    fi
    preflight_fail "could not start the pre-flight unit $PREFLIGHT_UNIT"
  fi

  if ! verify "http://127.0.0.1:$PREFLIGHT_PORT" "$sha" "$STAGING" "$PREFLIGHT_TIMEOUT" \
    "$PREFLIGHT_UNIT" "$PREFLIGHT_DEADLINE"; then
    preflight_fail "$REASON"
  fi

  # The side process must be gone, and the database closed, before the switch.
  if ! shut_down_preflight; then
    preflight_fail "the pre-flight unit could not be stopped"
  fi
  log "pre-flight of $id passed on 127.0.0.1:$PREFLIGHT_PORT"
}
preflight

prev_id=""
if [ -n "$cur_target" ]; then
  candidate=${cur_target##*/}
  if [[ $candidate =~ $ID_RE ]] && [ "$cur_target" = "releases/$candidate" ] &&
    [ "$candidate" != "$id" ] && [ -d "$RELEASES/$candidate" ]; then
    prev_id=$candidate
  fi
fi

# Point of no return: from here INT and TERM are ignored too, so verification
# and a rollback always finish and an unverified release is never left current.
trap '' INT TERM

if [ -e "$RELEASES/$id" ] || [ -L "$RELEASES/$id" ]; then
  rm -rf "${RELEASES:?}/$id"
fi
mv -T "$STAGING" "$RELEASES/$id"
STAGING=""

if ! invalidate_readiness; then
  rm -rf "${RELEASES:?}/$id"
  log "activation of $id failed: $REASON"
  exit 1
fi
if ! swap_current "$id"; then
  rm -f "$CURRENT.new"
  rm -rf "${RELEASES:?}/$id"
  log "activation of $id failed: could not swap current"
  if [ -n "$prev_id" ] && ! verify_and_publish "$prev_id"; then
    log "could not restore readiness for $prev_id: $REASON"
    exit 2
  fi
  exit 1
fi
touch "$RELEASES/$id"

fail_activation() {
  local reason=$1
  rm -f "$READY" || true
  if [ -z "$prev_id" ]; then
    rm -f "$CURRENT"
    "$SYSTEMCTL" stop "$SERVICE" 9>&- || true
    rm -rf "${RELEASES:?}/$id"
    log "activation of $id failed: $reason; no previous release"
    exit 1
  fi
  log "activation of $id failed: $reason; rolling back to $prev_id"
  if ! swap_current "$prev_id"; then
    rm -f "$CURRENT.new"
    log "activation of $id failed: could not swap current to $prev_id"
    exit 2
  fi
  REASON="systemctl restart $SERVICE failed"
  if restart_service && verify_and_publish "$prev_id"; then
    rm -rf "${RELEASES:?}/$id"
    log "activation of $id failed: $reason; rolled back to $prev_id"
    exit 1
  fi
  rm -rf "${RELEASES:?}/$id"
  log "activation of $id failed: $reason; rollback to $prev_id failed: $REASON"
  exit 2
}

if ! restart_service; then
  fail_activation "systemctl restart $SERVICE failed"
fi
if ! verify_and_publish "$id" || ! publish_active_order "$req_order" "$sha"; then
  fail_activation "$REASON"
fi

# Keep the newest releases by mtime; never remove the current or previous one.
prune() {
  local count=0 name
  while read -r _ name; do
    [[ $name =~ $ID_RE ]] || continue
    count=$((count + 1))
    if [ "$count" -le "$KEEP_RELEASES" ]; then continue; fi
    if [ "$name" = "$id" ] || [ "$name" = "$prev_id" ]; then continue; fi
    log "pruning old release $name"
    rm -rf "${RELEASES:?}/$name"
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' | sort -k1,1nr -k2,2r)
}
prune

report_success

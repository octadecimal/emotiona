#!/usr/bin/env bash
# Activate one Emotiona release.
#
# Installed as /usr/local/lib/emotiona/activate-release and run as root through
# sudo by the deploy forced command.
#
# Usage: activate-release <sha>-<artifact id>   (gzip tar archive on stdin)
#
# Before it touches the running service, the new release must start. A pre-flight
# runs its binary as a transient systemd unit on a side port bound to 127.0.0.1,
# with the sandboxing of emotiona.service and the same environment, and requires
# /api/health and the signed-out / to be right. The unit is always stopped before
# the switch. A release that fails the pre-flight never takes traffic and nothing
# changes. Only then does it swap current, restart the service, verify, and roll
# back on failure.
#
# Exit codes: 0 activated, 1 the release failed its pre-flight (nothing changed)
# or activation failed and was rolled back (or there was nothing to roll back
# to), 2 rollback failed too, 64 bad usage, 65 archive rejected, 75 another
# activation holds the lock.
#
# The EMOTIONA_* variables below exist only for the test harness. In production
# sudo resets the environment, so the defaults always apply.
set -euo pipefail
umask 027

ROOT=${EMOTIONA_ROOT:-/opt/emotiona}
SERVICE=${EMOTIONA_SERVICE:-emotiona.service}
SERVICE_USER=${EMOTIONA_SERVICE_USER:-emotiona}
SERVICE_GROUP=${EMOTIONA_SERVICE_GROUP:-emotiona}
SYSTEMCTL=${EMOTIONA_SYSTEMCTL:-systemctl}
SYSTEMD_RUN=${EMOTIONA_SYSTEMD_RUN:-systemd-run}
ENV_FILE=${EMOTIONA_ENV_FILE:-/etc/emotiona/env}
PREFLIGHT_PORT=${EMOTIONA_PREFLIGHT_PORT:-8081}
PREFLIGHT_UNIT=${EMOTIONA_PREFLIGHT_UNIT:-emotiona-preflight.service}
PREFLIGHT_TIMEOUT=${EMOTIONA_PREFLIGHT_TIMEOUT:-30}
JOURNALCTL=${EMOTIONA_JOURNALCTL:-journalctl}
BASE_URL=${EMOTIONA_BASE_URL:-http://127.0.0.1:8080}
HEALTH_TIMEOUT=${EMOTIONA_HEALTH_TIMEOUT:-30}
HEALTH_INTERVAL=${EMOTIONA_HEALTH_INTERVAL:-1}
LOCK_FILE=${EMOTIONA_LOCK_FILE:-/run/lock/emotiona-activate.lock}
KEEP_RELEASES=${EMOTIONA_KEEP_RELEASES:-5}
MAX_ARCHIVE_BYTES=${EMOTIONA_MAX_ARCHIVE_BYTES:-268435456}
MANIFEST=${EMOTIONA_MANIFEST:-/usr/local/lib/emotiona/installed.sha256}

ID_RE='^[0-9a-f]{40}-[0-9]{1,20}$'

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
  log "usage: activate-release <sha>-<artifact id>  (gzip tar archive on stdin)"
  exit 64
}

[ "$#" -eq 1 ] || usage
id=$1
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
mkdir -p "$RELEASES"

WORK=""
STAGING=""
READY_TMP=""
PREFLIGHT_STARTED=false
PREFLIGHT_ATTEMPTED=false
PREFLIGHT_SINCE=0
cleanup() {
  # The side process must be gone before anything else is removed or restarted.
  if [ "$PREFLIGHT_STARTED" = true ]; then
    "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- || true
  fi
  if [ -n "$STAGING" ]; then rm -rf "$STAGING"; fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  if [ -n "$READY_TMP" ]; then rm -f "$READY_TMP"; fi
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

sha256_of() { sha256sum "$1" | cut -d' ' -f1; }

now_ns() { date +%s%N; }

# ms_to_seconds <milliseconds>: decimal seconds for curl --max-time and sleep.
ms_to_seconds() { printf '%d.%03d' "$(($1 / 1000))" "$(($1 % 1000))"; }

# wait_for_health <base url> <sha> <seconds> [<unit to watch>]: poll /api/health
# until it reports <sha>. Never returns success after the deadline: every request
# is capped at the time left, and so is every sleep. With a unit to watch, it
# returns 2 at once when that unit is no longer active.
wait_for_health() {
  local base=$1 want=$2 timeout=$3 unit=${4:-}
  local expected body deadline remaining_ms cap_ms interval_ms sleep_ms
  expected=$(printf '{"status":"ok","release":"%s"}' "$want")
  interval_ms=$(awk -v s="$HEALTH_INTERVAL" 'BEGIN { printf "%d", s * 1000 }')
  deadline=$(($(now_ns) + timeout * 1000000000))
  while :; do
    remaining_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$remaining_ms" -le 0 ]; then
      return 1
    fi
    cap_ms=$((remaining_ms < 2000 ? remaining_ms : 2000))
    body=$(curl -fsS --max-time "$(ms_to_seconds "$cap_ms")" "$base/api/health" 2>/dev/null || true)
    if [ "$body" = "$expected" ] && [ "$(now_ns)" -le "$deadline" ]; then
      return 0
    fi
    if [ -n "$unit" ] && ! "$SYSTEMCTL" is-active --quiet "$unit" 9>&-; then
      return 2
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
# watch>]: sets REASON on failure, INDEX_SHA on success.
# The request is signed out, so the server answers / with the release's
# web/sign-in.html; INDEX_SHA is the SHA-256 of that response.
REASON=""
INDEX_SHA=""
verify() {
  local base=$1 want=$2 dir=$3 timeout=$4 unit=${5:-} served rc=0
  wait_for_health "$base" "$want" "$timeout" "$unit" || rc=$?
  if [ "$rc" -eq 2 ]; then
    REASON="the release exited during pre-flight"
    return 1
  fi
  if [ "$rc" -ne 0 ]; then
    REASON="/api/health did not report release $want within ${timeout}s"
    return 1
  fi
  served=$WORK/served-signed-out.html
  if ! curl -fsS --max-time 5 -o "$served" "$base/" 2>/dev/null; then
    REASON="could not fetch $base/"
    return 1
  fi
  INDEX_SHA=$(sha256_of "$served")
  if [ "$INDEX_SHA" != "$(sha256_of "$dir/web/sign-in.html")" ]; then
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

cur_target=$(readlink "$CURRENT" 2>/dev/null || true)

# Re-activating the running release only re-checks it.
if [ "$cur_target" = "releases/$id" ] && [ -d "$RELEASES/$id" ]; then
  log "release $id is already current; checking it without a restart"
  rm -rf "$STAGING"
  STAGING=""
  if invalidate_readiness && verify_and_publish "$id"; then
    report_success
    exit 0
  fi
  log "activation of $id failed: $REASON"
  exit 1
fi

# The sandboxing of emotiona.service, line for line (a test compares them), so
# the pre-flight runs under the same restrictions as the live service.
PREFLIGHT_SANDBOX=(
  UMask=0027
  NoNewPrivileges=yes
  ProtectSystem=strict
  ReadWritePaths=/var/lib/emotiona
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
  MemoryMax=1G
)

# preflight_fail <reason>: stop the unit if it was started, show the end of its
# log if systemd-run was tried, then say why as the very last line. Exits 1.
preflight_fail() {
  local reason=$1
  if [ "$PREFLIGHT_STARTED" = true ]; then
    "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- || true
    PREFLIGHT_STARTED=false
  fi
  if [ "$PREFLIGHT_ATTEMPTED" = true ]; then
    log "--- pre-flight log (last 20 lines) ---"
    "$JOURNALCTL" -u "$PREFLIGHT_UNIT" -n 20 --no-pager --since "@$PREFLIGHT_SINCE" >&2 2>&1 9>&- || true
    log "--- end of pre-flight log ---"
  fi
  log "pre-flight of $id failed: $reason; nothing changed"
  exit 1
}

# Start the new binary on a side port and check it before it can take traffic.
# Any failure exits 1 with nothing changed; the EXIT cleanup stops the unit.
# INT and TERM are still handled here, and also end in that cleanup.
preflight() {
  local -a args
  local property

  # A unit that is really running is not ours to stop; one that is failed or
  # left over from a killed run is cleared so it cannot confuse this one.
  if "$SYSTEMCTL" is-active --quiet "$PREFLIGHT_UNIT" 9>&-; then
    preflight_fail "a pre-flight unit $PREFLIGHT_UNIT is already running"
  fi
  "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&- || true
  "$SYSTEMCTL" reset-failed "$PREFLIGHT_UNIT" 9>&- || true

  # Never touch whoever holds the side port.
  # shellcheck disable=SC2016 # $1 is for the child shell
  if timeout 2 bash -c 'exec 3<>"/dev/tcp/127.0.0.1/$1"' _ "$PREFLIGHT_PORT" 9>&- 2>/dev/null; then
    preflight_fail "side port 127.0.0.1:$PREFLIGHT_PORT is already in use"
  fi

  # Read last, so these win over the same names in the environment file, the way
  # release.env does for the live unit.
  printf 'EMOTIONA_ADDR=127.0.0.1:%s\nEMOTIONA_STATIC_DIR=%s\nEMOTIONA_RELEASE=%s\n' \
    "$PREFLIGHT_PORT" "$STAGING/web" "$sha" >"$WORK/preflight.env"

  args=(--unit="$PREFLIGHT_UNIT" --quiet --collect --service-type=exec
    -p "User=$SERVICE_USER" -p "Group=$SERVICE_GROUP"
    -p "EnvironmentFile=$ENV_FILE" -p "EnvironmentFile=$WORK/preflight.env"
    # A safety net if this script is killed so hard that it cannot stop the unit.
    # PREFLIGHT_TIMEOUT + 60 exceeds the pre-flight deadline plus the 20 s stop
    # timeout, and stays well within deploy.sh's DEPLOY_SSH_TIMEOUT (300 s).
    -p "RuntimeMaxSec=$((PREFLIGHT_TIMEOUT + 60))" -p TimeoutStopSec=20)
  for property in "${PREFLIGHT_SANDBOX[@]}"; do
    args+=(-p "$property")
  done

  PREFLIGHT_ATTEMPTED=true
  PREFLIGHT_STARTED=true
  PREFLIGHT_SINCE=$(date +%s)
  if ! "$SYSTEMD_RUN" "${args[@]}" -- "$STAGING/bin/emotiona-api" 9>&-; then
    preflight_fail "could not start the pre-flight unit $PREFLIGHT_UNIT"
  fi

  if ! verify "http://127.0.0.1:$PREFLIGHT_PORT" "$sha" "$STAGING" "$PREFLIGHT_TIMEOUT" "$PREFLIGHT_UNIT"; then
    preflight_fail "$REASON"
  fi

  # The side process must be gone, and the database closed, before the switch.
  if ! "$SYSTEMCTL" stop "$PREFLIGHT_UNIT" 9>&-; then
    preflight_fail "could not stop the pre-flight unit $PREFLIGHT_UNIT"
  fi
  PREFLIGHT_STARTED=false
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
if ! verify_and_publish "$id"; then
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

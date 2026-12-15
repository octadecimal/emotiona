#!/usr/bin/env bash
# Activate one Emotiona release.
#
# Installed as /usr/local/lib/emotiona/activate-release and run as root through
# sudo by the deploy forced command.
#
# Usage: activate-release <sha>-<artifact id>   (gzip tar archive on stdin)
#
# Exit codes: 0 activated, 1 activation failed and was rolled back (or there was
# nothing to roll back to), 2 rollback failed too, 64 bad usage, 65 archive
# rejected, 75 another activation holds the lock.
#
# The EMOTIONA_* variables below exist only for the test harness. In production
# sudo resets the environment, so the defaults always apply.
set -euo pipefail
umask 027

ROOT=${EMOTIONA_ROOT:-/opt/emotiona}
SERVICE=${EMOTIONA_SERVICE:-emotiona.service}
SERVICE_GROUP=${EMOTIONA_SERVICE_GROUP:-emotiona}
SYSTEMCTL=${EMOTIONA_SYSTEMCTL:-systemctl}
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
cleanup() {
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

# Poll /api/health until it reports <sha>. Never returns success after the
# deadline: every request is capped at the time left, and so is every sleep.
wait_for_health() {
  local want=$1
  local expected body deadline remaining_ms cap_ms interval_ms sleep_ms
  expected=$(printf '{"status":"ok","release":"%s"}' "$want")
  interval_ms=$(awk -v s="$HEALTH_INTERVAL" 'BEGIN { printf "%d", s * 1000 }')
  deadline=$(($(now_ns) + HEALTH_TIMEOUT * 1000000000))
  while :; do
    remaining_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$remaining_ms" -le 0 ]; then
      return 1
    fi
    cap_ms=$((remaining_ms < 2000 ? remaining_ms : 2000))
    body=$(curl -fsS --max-time "$(ms_to_seconds "$cap_ms")" "$BASE_URL/api/health" 2>/dev/null || true)
    if [ "$body" = "$expected" ] && [ "$(now_ns)" -le "$deadline" ]; then
      return 0
    fi
    remaining_ms=$(((deadline - $(now_ns)) / 1000000))
    if [ "$remaining_ms" -le 0 ]; then
      return 1
    fi
    sleep_ms=$((remaining_ms < interval_ms ? remaining_ms : interval_ms))
    sleep "$(ms_to_seconds "$sleep_ms")"
  done
}

# verify <sha> <release dir>: sets REASON on failure, INDEX_SHA on success.
# The request is signed out, so the server answers / with the release's
# web/sign-in.html; INDEX_SHA is the SHA-256 of that response.
REASON=""
INDEX_SHA=""
verify() {
  local want=$1 dir=$2 served
  if ! wait_for_health "$want"; then
    REASON="/api/health did not report release $want within ${HEALTH_TIMEOUT}s"
    return 1
  fi
  served=$WORK/served-signed-out.html
  if ! curl -fsS --max-time 5 -o "$served" "$BASE_URL/" 2>/dev/null; then
    REASON="could not fetch $BASE_URL/"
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
  verify "${verified_id%%-*}" "$RELEASES/$verified_id" && publish_readiness "$verified_id"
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

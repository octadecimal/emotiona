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

ID_RE='^[0-9a-f]{40}-[0-9]{1,20}$'

# Output may go to a dropped SSH connection; a failed write must never abort the run.
log() { printf '%s\n' "$*" >&2 || true; }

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
mkdir -p "$RELEASES"

WORK=""
STAGING=""
cleanup() {
  if [ -n "$STAGING" ]; then rm -rf "$STAGING"; fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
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
REQUIRED = ("bin/emotiona-api", "web/index.html", "release.txt")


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
    first_line = release_txt.split(b"\n", 1)[0]
    if first_line != sha.encode("ascii"):
        reject("release.txt does not match %s" % sha)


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

wait_for_health() {
  local want=$1
  local expected body deadline
  expected=$(printf '{"status":"ok","release":"%s"}' "$want")
  deadline=$((SECONDS + HEALTH_TIMEOUT))
  while :; do
    body=$(curl -fsS --max-time 2 "$BASE_URL/api/health" 2>/dev/null || true)
    if [ "$body" = "$expected" ]; then
      return 0
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      return 1
    fi
    sleep "$HEALTH_INTERVAL"
  done
}

# verify <sha> <release dir>: sets REASON on failure, INDEX_SHA on success.
REASON=""
INDEX_SHA=""
verify() {
  local want=$1 dir=$2 served
  if ! wait_for_health "$want"; then
    REASON="/api/health did not report release $want within ${HEALTH_TIMEOUT}s"
    return 1
  fi
  served=$WORK/served-index.html
  if ! curl -fsS --max-time 5 -o "$served" "$BASE_URL/" 2>/dev/null; then
    REASON="could not fetch $BASE_URL/"
    return 1
  fi
  INDEX_SHA=$(sha256_of "$served")
  if [ "$INDEX_SHA" != "$(sha256_of "$dir/web/index.html")" ]; then
    REASON="served index.html differs from the release's web/index.html"
    return 1
  fi
}

restart_service() {
  # Close the lock fd so a service started by systemctl cannot hold the lock.
  "$SYSTEMCTL" reset-failed "$SERVICE" 9>&- || true
  "$SYSTEMCTL" restart "$SERVICE" 9>&-
}

# Atomically point current at a release (relative link target).
swap_current() {
  rm -f "$CURRENT.new"
  ln -s "releases/$1" "$CURRENT.new"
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
  if verify "$sha" "$RELEASES/$id"; then
    report_success
    exit 0
  fi
  log "activation of $id failed: $REASON"
  exit 1
fi

prev_id=""
if [ -n "$cur_target" ]; then
  candidate=${cur_target##*/}
  if [[ $candidate =~ $ID_RE ]] && [ "$candidate" != "$id" ] && [ -d "$RELEASES/$candidate" ]; then
    prev_id=$candidate
  fi
fi

if [ -e "$RELEASES/$id" ] || [ -L "$RELEASES/$id" ]; then
  rm -rf "${RELEASES:?}/$id"
fi
mv -T "$STAGING" "$RELEASES/$id"
STAGING=""

swap_current "$id"
touch "$RELEASES/$id"

fail_activation() {
  local reason=$1 prev_sha
  if [ -z "$prev_id" ]; then
    rm -f "$CURRENT"
    "$SYSTEMCTL" stop "$SERVICE" 9>&- || true
    rm -rf "${RELEASES:?}/$id"
    log "activation of $id failed: $reason; no previous release"
    exit 1
  fi
  log "activation of $id failed: $reason; rolling back to $prev_id"
  swap_current "$prev_id"
  prev_sha=$(head -n1 "$RELEASES/$prev_id/release.txt" 2>/dev/null || true)
  if [ -z "$prev_sha" ]; then prev_sha=${prev_id%%-*}; fi
  if restart_service && verify "$prev_sha" "$RELEASES/$prev_id"; then
    rm -rf "${RELEASES:?}/$id"
    log "activation of $id failed: $reason; rolled back to $prev_id"
    exit 1
  fi
  rm -rf "${RELEASES:?}/$id"
  log "activation of $id failed: $reason; rollback to $prev_id failed"
  exit 2
}

if ! restart_service; then
  fail_activation "systemctl restart $SERVICE failed"
fi
if ! verify "$sha" "$RELEASES/$id"; then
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

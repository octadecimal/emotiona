#!/usr/bin/env bash
# Tests for activate-release.sh, deploy-command.sh and the install.sh helpers.
#
# Needs bash, python3, curl, flock and GNU tar. Runs as a normal user with a
# stub systemctl and a stub HTTP server, so it needs neither root nor systemd.
# The bash -c snippets take their values as positional arguments, so their
# single-quoted "$1" is meant to expand in the child shell, not here.
# shellcheck disable=SC2016
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
INSTALL=$HERE/install.sh

TMP=$(mktemp -d)
STUB_SYSTEMCTL=$TMP/systemctl
FAILED_CASES=0
CASE_FAILS=0

stop_servers() {
  local pid_file pid
  for pid_file in "$TMP"/*/state/pid "$TMP"/*/state/preflight.pid "$TMP"/*/lock-holder.pid "$TMP"/*/listener.pid; do
    [ -f "$pid_file" ] || continue
    pid=$(cat "$pid_file")
    # KILL: activate-release ignores TERM after the swap and the stub inherits that.
    kill -KILL "$pid" 2>/dev/null || true
    rm -f "$pid_file"
  done
}

cleanup() {
  stop_servers
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---- stubs ------------------------------------------------------------------

# Stub systemctl: restart/stop manage a stub server that runs current/bin/emotiona-api.
# Calls for the pre-flight unit are logged with a "-preflight" suffix (stop-preflight,
# reset-failed-preflight), so the calls for the main service keep their plain names.
cat >"$STUB_SYSTEMCTL" <<'EOF'
#!/usr/bin/env bash
state=$STUB_STATE
preflight_unit=$STUB_INSTANCE-preflight.service
case "${!#}" in
  "$preflight_unit" | "$STUB_INSTANCE.service") ;;
  *) echo "unexpected unit: ${!#}" >>"$state/errors"; exit 2 ;;
esac
kill_and_wait() { # <pid file>
  if [ -f "$1" ]; then
    pid=$(cat "$1")
    # KILL: activate-release ignores TERM after the swap and the stub inherits that.
    kill -KILL "$pid" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    rm -f "$1"
  fi
}
if [ "${!#}" = "$preflight_unit" ]; then
  # is-active is not logged: the wait loop asks over and over.
  if [ "$1" = is-active ]; then
    # A failed query prints nothing and fails.
    if [ -f "$state/preflight-query-error" ]; then echo "Failed to connect to bus" >&2; exit 1; fi
    # A test can make a leftover report any word; an empty marker means active.
    if [ -f "$state/preflight-active" ]; then
      word=$(cat "$state/preflight-active")
      echo "${word:-active}"
      [ -z "$word" ] || [ "$word" = active ] || [ "$word" = reloading ]
      exit $(($? * 3))
    fi
    if [ -f "$state/preflight.pid" ] && kill -0 "$(cat "$state/preflight.pid")" 2>/dev/null; then
      echo active
      exit 0
    fi
    # A leftover failed unit says so until it is reset.
    if [ -f "$state/preflight-failed" ]; then echo failed; else echo inactive; fi
    exit 3
  fi
  echo "$1-preflight" >>"$state/calls"
  case "$1" in
    # A leftover failed unit: clearing it removes the marker.
    # An unloaded unit is an error, as with real systemd.
    reset-failed)
      if [ -f "$state/preflight-failed" ]; then
        rm -f "$state/preflight-failed"
      else
        echo "Failed to reset failed state of unit $preflight_unit: Unit $preflight_unit not loaded." >&2
        exit 1
      fi
      ;;
    # With the marker, stop and kill do nothing: the process stays.
    stop)
      if [ -f "$state/preflight-stop-fails" ]; then exit 0; fi
      if [ -f "$state/preflight.pid" ] && kill -0 "$(cat "$state/preflight.pid")" 2>/dev/null; then
        kill_and_wait "$state/preflight.pid"
      else
        rm -f "$state/preflight.pid"
        echo "Failed to stop $preflight_unit: Unit $preflight_unit not loaded." >&2
        exit 5
      fi
      ;;
    kill) [ -f "$state/preflight-kill-fails" ] || kill_and_wait "$state/preflight.pid" ;;
    *) exit 2 ;;
  esac
  exit 0
fi
echo "$1" >>"$state/calls"
case "$1" in
  reset-failed) ;;
  stop) kill_and_wait "$state/pid" ;;
  restart)
    # The pre-flight process must be gone before the switch.
    if [ -f "$state/preflight.pid" ] && kill -0 "$(cat "$state/preflight.pid")" 2>/dev/null; then
      echo "pre-flight process alive at restart" >>"$state/errors"
    fi
    kill_and_wait "$state/pid"
    [ -d "$EMOTIONA_ROOT/current" ] || exit 1
    set -a
    # shellcheck disable=SC1091
    . "$EMOTIONA_ROOT/current/release.env"
    set +a
    STUB_ROLE=live \
      EMOTIONA_STATIC_DIR=$EMOTIONA_ROOT/current/web \
      EMOTIONA_ADDR=127.0.0.1:$STUB_PORT \
      "$EMOTIONA_ROOT/current/bin/emotiona-api" >"$state/server.log" 2>&1 </dev/null &
    echo $! >"$state/pid"
    ;;
  *) exit 2 ;;
esac
EOF
chmod +x "$STUB_SYSTEMCTL"

# Stub systemd-run: records its argv (one argument per line), loads the
# EnvironmentFile= properties in order like systemd does, and starts the binary
# after "--" in the background with STUB_ROLE=preflight.
STUB_SYSTEMD_RUN=$TMP/systemd-run
cat >"$STUB_SYSTEMD_RUN" <<'EOF'
#!/usr/bin/env bash
state=$STUB_STATE
printf '%s\n' "$@" >"$state/preflight-args"
unit=""
nonce=""
env_files=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --unit=*) unit=${1#--unit=} ;;
    -p)
      shift
      case "$1" in
        EnvironmentFile=*) env_files+=("${1#EnvironmentFile=}") ;;
        LogExtraFields=EMOTIONA_PREFLIGHT_RUN=*) nonce=${1#LogExtraFields=EMOTIONA_PREFLIGHT_RUN=} ;;
      esac
      ;;
    --)
      shift
      break
      ;;
  esac
  shift
done
# Someone else already owns the unit name: fail and start nothing. The stub leaves
# their process behind in preflight.pid, so a wrongful stop would kill it.
# Hangs before it creates anything: the caller's timeout kills it.
if [ -f "$state/systemd-run-hang-early" ]; then exec sleep 600 </dev/null >/dev/null 2>&1; fi
if [ -f "$state/systemd-run-collision" ]; then
  sleep 600 >/dev/null 2>&1 </dev/null &
  echo $! >"$state/preflight.pid"
  echo "Failed to start transient service unit: Unit $unit already exists." >&2
  exit 1
fi
echo "start $unit" >>"$state/calls"
# Every start has its own run nonce (LogExtraFields) and so its own journal.
echo "$nonce" >"$state/preflight-nonce"
set -a
for f in "${env_files[@]}"; do
  # A leading "-" makes the file optional, as in a unit.
  if [[ $f == -* ]]; then
    f=${f#-}
    [ -e "$f" ] || continue
  fi
  # shellcheck disable=SC1090
  . "$f"
done
set +a
# setsid: the unit is systemd's child, not systemd-run's, so a timeout that kills
# systemd-run's process group must not kill it.
STUB_ROLE=preflight setsid "$@" >"$state/journal-$nonce" 2>&1 </dev/null 9>&- &
echo $! >"$state/preflight.pid"
# Creates the unit, then hangs: the caller's timeout kills it.
if [ -f "$state/systemd-run-hang" ]; then exec sleep 600 </dev/null >/dev/null 2>&1; fi
EOF
chmod +x "$STUB_SYSTEMD_RUN"

# Stub journalctl: --sync is only noted. A query records its arguments and prints
# the last -n lines of the run whose EMOTIONA_PREFLIGHT_RUN it matches, like a journal.
STUB_JOURNALCTL=$TMP/journalctl
cat >"$STUB_JOURNALCTL" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = --sync ]; then
  echo synced >>"$STUB_STATE/journalctl-sync"
  exit 0
fi
printf '%s\n' "$@" >"$STUB_STATE/journalctl-args"
nonce=""
lines=100000
while [ "$#" -gt 0 ]; do
  case "$1" in
    EMOTIONA_PREFLIGHT_RUN=*) nonce=${1#EMOTIONA_PREFLIGHT_RUN=} ;;
    -n)
      shift
      lines=$1
      ;;
  esac
  shift
done
[ -n "$nonce" ] && tail -n "$lines" "$STUB_STATE/journal-$nonce" 2>/dev/null
exit 0
EOF
chmod +x "$STUB_JOURNALCTL"

# Inject failures at the atomic rename for current or the marker.
mkdir "$TMP/bin"
cat >"$TMP/bin/mv" <<'EOF'
#!/usr/bin/env bash
if [ "${!#}" = "$EMOTIONA_ROOT/ready-release" ] && [ -n "${STUB_FAIL_MARKER_ID:-}" ]; then
  marker=$(cat "${@: -2:1}")
  if [ "$STUB_FAIL_MARKER_ID" = all ] || [ "$marker" = "$STUB_FAIL_MARKER_ID" ]; then
    exit 1
  fi
fi
if [ "${!#}" = "$EMOTIONA_ROOT/active-order" ] && [ "${STUB_FAIL_ORDER_PUBLISH:-}" = true ]; then
  exit 1
fi
if [ "${!#}" = "$EMOTIONA_ROOT/current" ] && [ "${STUB_FAIL_SWAP:-}" = true ]; then
  exit 1
fi
exec /usr/bin/mv "$@"
EOF
chmod +x "$TMP/bin/mv"

# Make sha256sum fail for files that match the glob STUB_FAIL_SHA256, every time or
# only for the STUB_FAIL_SHA256_ONLY-th match.
cat >"$TMP/bin/sha256sum" <<'EOF'
#!/usr/bin/env bash
if [ -n "${STUB_FAIL_SHA256:-}" ]; then
  for arg in "$@"; do
    # shellcheck disable=SC2254
    case "$arg" in
      $STUB_FAIL_SHA256)
        count=$(($(cat "$STUB_STATE/sha-matches" 2>/dev/null || echo 0) + 1))
        echo "$count" >"$STUB_STATE/sha-matches"
        if [ -z "${STUB_FAIL_SHA256_ONLY:-}" ] || [ "$count" -eq "$STUB_FAIL_SHA256_ONLY" ]; then
          # Garbage mode: succeed, but print something that is not a digest.
          if [ -n "${STUB_SHA256_GARBAGE:-}" ]; then echo "not-a-digest  $arg"; exit 0; fi
          echo "sha256sum: injected failure" >&2
          exit 1
        fi
        ;;
    esac
  done
fi
exec /usr/bin/sha256sum "$@"
EOF
chmod +x "$TMP/bin/sha256sum"

# An od that cannot read random bytes (the run nonce comes from it).
cat >"$TMP/bin/od" <<'EOF'
#!/usr/bin/env bash
if [ -n "${STUB_FAIL_OD:-}" ]; then exit 1; fi
exec /usr/bin/od "$@"
EOF
chmod +x "$TMP/bin/od"

# An ss that cannot answer.
STUB_SS_FAIL=$TMP/ss-fail
printf '#!/usr/bin/env bash\necho "ss: cannot open netlink socket" >&2\nexit 1\n' >"$STUB_SS_FAIL"
chmod +x "$STUB_SS_FAIL"

# Archive builder for malformed archives.
cat >"$TMP/bad_archive.py" <<'EOF'
import io
import sys
import tarfile

out, sha, flaw, binary_path = sys.argv[1:5]
binary = open(binary_path, "rb").read()
index = ("<html>%s %s</html>\n" % (sha, flaw)).encode()
signin = ("<html>sign-in %s %s</html>\n" % (sha, flaw)).encode()
release = (sha + "\n").encode()
if flaw == "badrelease":
    release = ("1" * 40 + "\n").encode()
elif flaw == "nonl":
    release = sha.encode()
elif flaw == "twonl":
    release = (sha + "\n\n").encode()
elif flaw == "extra":
    release = (sha + "\nextra\n").encode()
elif flaw == "nulnl":
    release = (sha + "\x00\n").encode()
prefix = "./" if flaw == "dotslash" else ""


def add(tf, name, data=b"", kind=tarfile.REGTYPE, linkname="", mode=0o640):
    info = tarfile.TarInfo(name)
    info.type = kind
    info.mode = mode
    info.linkname = linkname
    if kind == tarfile.REGTYPE:
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
    else:
        tf.addfile(info)


with tarfile.open(out, "w:gz") as tf:
    add(tf, prefix + "bin", kind=tarfile.DIRTYPE, mode=0o750)
    add(tf, prefix + "web", kind=tarfile.DIRTYPE, mode=0o750)
    if flaw != "nobin":
        add(tf, prefix + "bin/emotiona-api", binary, mode=0o750)
    if flaw != "noindex":
        add(tf, prefix + "web/index.html", index)
    if flaw != "nosignin":
        add(tf, prefix + "web/sign-in.html", signin)
    add(tf, prefix + "release.txt", release)
    if flaw == "abs":
        add(tf, "/tmp/emotiona-evil", b"evil")
    elif flaw == "dotdot":
        add(tf, "web/../evil", b"evil")
    elif flaw == "symlink":
        add(tf, "web/link", kind=tarfile.SYMTYPE, linkname="/etc/passwd")
    elif flaw == "hardlink":
        add(tf, "web/hard", kind=tarfile.LNKTYPE, linkname="bin/emotiona-api")
    elif flaw == "toplevel":
        add(tf, "etc/evil", b"evil")
    elif flaw == "dup":
        add(tf, "web/index.html", b"second")
    elif flaw == "ctrl":
        add(tf, "web/a\x01b", b"x")
    elif flaw == "backslash":
        add(tf, "web\\evil", b"x")
    elif flaw == "fifo":
        add(tf, "web/pipe", kind=tarfile.FIFOTYPE)
    elif flaw == "belowfile":
        add(tf, "web/index.html/child", b"x")
EOF

free_port() {
  python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'
}

# build_release <out.tgz> <n> <mode>
# mode: ok | bad-health | late-health | bad-index | serves-index | crash | chatty-crash (30 log
# lines, then exits) | short-health (health body cut short) | hang (never answers).
# A "-live" suffix (bad-health-live, crash-live, ...) makes the binary misbehave only when the
# main service runs it, so it passes the pre-flight and fails after the switch.
# The unpacked tree stays in <out>.d.
build_release() {
  local out=$1 n=$2 mode=$3 dir sha
  sha=$(sha_for "$n")
  dir=$out.d
  rm -rf "$dir"
  mkdir -p "$dir/bin" "$dir/web/assets"
  write_binary "$dir/bin/emotiona-api" "$mode"
  printf '<html>release %s %s</html>\n' "$sha" "$mode" >"$dir/web/index.html"
  printf '<html>sign-in %s %s</html>\n' "$sha" "$mode" >"$dir/web/sign-in.html"
  printf 'asset %s\n' "$n" >"$dir/web/assets/app.js"
  printf '%s\n' "$sha" >"$dir/release.txt"
  chmod 0750 "$dir/bin/emotiona-api"
  tar -czf "$out" -C "$dir" --sort=name --owner=0 --group=0 --numeric-owner bin web release.txt
}

# build_bad <out.tgz> <n> <flaw>
build_bad() {
  local out=$1 n=$2 flaw=$3
  write_binary "$out.bin" ok
  python3 -I "$TMP/bad_archive.py" "$out" "$(sha_for "$n")" "$flaw" "$out.bin"
}

sha_for() { printf '%040x' "$1"; }
id_for() { printf '%s-%s' "$(sha_for "$1")" "$((1000 + $1))"; }

write_binary() {
  local path=$1 mode=$2
  {
    printf '#!/usr/bin/env bash\nMODE=%s\n' "$mode"
    cat <<'EOF'
ROLE=${STUB_ROLE:-live}
printf "ADDR=%s\nSTATIC_DIR=%s\nRELEASE=%s\nDATA_DIR=%s\nSECRET=%s\n" "${EMOTIONA_ADDR:-}" "${EMOTIONA_STATIC_DIR:-}" \
  "${EMOTIONA_RELEASE:-}" "${EMOTIONA_DATA_DIR:-}" "${EMOTIONA_KEY_ENCRYPTION_SECRET-unset}" >"$STUB_STATE/$ROLE-env"
if [[ $MODE == *-live ]]; then
  if [ "$ROLE" = live ]; then MODE=${MODE%-live}; else MODE=ok; fi
fi
if [ "$MODE" = chatty-crash ]; then
  for i in $(seq 1 30); do echo "stub-log line $i" >&2; done
  exit 1
fi
if [ "$MODE" = crash ]; then echo "stub-binary: cannot start, giving up" >&2; exit 1; fi
if [ "$MODE" = hang ]; then exec sleep 600; fi
PY=$(cat <<'PYEOF'
import http.server
import time
import os
import sys

mode = sys.argv[1]
host, port = os.environ["EMOTIONA_ADDR"].rsplit(":", 1)
release = os.environ["EMOTIONA_RELEASE"]
if mode == "bad-health":
    release = "0" * 40
static_dir = os.environ["EMOTIONA_STATIC_DIR"]
start = time.time()
late = float(os.environ.get("STUB_LATE_SECONDS", "0"))


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/health" and mode == "short-health":
            # A prefix that looks right, then a connection that closes early.
            body = ('{"status":"ok","release":"%s"}' % release).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body) + 10))
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
            self.close_connection = True
            return
        if self.path == "/api/health":
            shown = "0" * 40 if mode == "late-health" and time.time() - start < late else release
            body = ('{"status":"ok","release":"%s"}' % shown).encode()
        elif self.path == "/":
            # Signed out, the real server serves the sign-in page here.
            if mode == "bad-index" or os.path.exists(os.path.join(os.environ["STUB_STATE"], "bad-sign-in")):
                body = b"<html>not the release sign-in page</html>\n"
            else:
                page = "index.html" if mode == "serves-index" else "sign-in.html"
                with open(os.path.join(static_dir, page), "rb") as f:
                    body = f.read()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer((host, int(port)), Handler).serve_forever()
PYEOF
)
exec python3 -I -c "$PY" "$MODE"
EOF
  } >"$path"
  chmod 0750 "$path"
}

# ---- case plumbing ----------------------------------------------------------

# Redirect only fixture copies. The installed helpers have no test switches.
cat >"$TMP/activation-fixture" <<'EOF'
# Check the real loopback targets before substituting disposable listener ports.
case "$STUB_INSTANCE $BASE_URL $PREFLIGHT_PORT" in
  'emotiona http://127.0.0.1:8080 8081' | 'emotiona-dev http://127.0.0.1:8090 8091') ;;
  *) echo "unexpected instance ports: $STUB_INSTANCE $BASE_URL $PREFLIGHT_PORT" >&2; exit 1 ;;
esac
[ "$SERVICE_GROUP" = "$STUB_INSTANCE" ] || exit 1
ROOT=$EMOTIONA_ROOT
SERVICE_GROUP=$EMOTIONA_SERVICE_GROUP
SYSTEMCTL=$EMOTIONA_SYSTEMCTL
SYSTEMD_RUN=$EMOTIONA_SYSTEMD_RUN
ENV_FILE=$EMOTIONA_ENV_FILE
[ "$SECRETS_FILE" = "/etc/$STUB_INSTANCE/secrets.env" ] || { echo "unexpected secrets file: $SECRETS_FILE" >&2; exit 1; }
SECRETS_FILE=$EMOTIONA_SECRETS_FILE
PREFLIGHT_PORT=$EMOTIONA_PREFLIGHT_PORT
PREFLIGHT_TIMEOUT=$EMOTIONA_PREFLIGHT_TIMEOUT
JOURNALCTL=$EMOTIONA_JOURNALCTL
SS=${EMOTIONA_SS:-ss}
BASE_URL=$EMOTIONA_BASE_URL
HEALTH_TIMEOUT=$EMOTIONA_HEALTH_TIMEOUT
HEALTH_INTERVAL=$EMOTIONA_HEALTH_INTERVAL
LOCK_FILE=$EMOTIONA_LOCK_FILE
KEEP_RELEASES=${EMOTIONA_KEEP_RELEASES:-5}
MAX_ARCHIVE_BYTES=${EMOTIONA_MAX_ARCHIVE_BYTES:-268435456}
MANIFEST=$EMOTIONA_MANIFEST
EOF

setup() {
  stop_servers
  CASE=$TMP/$1
  rm -rf "$CASE"
  mkdir -p "$CASE/state" "$CASE/root"
  export STUB_INSTANCE=${2:-emotiona}
  STUB_LIB=$CASE/usr/local/lib/$STUB_INSTANCE
  mkdir -p "$STUB_LIB"
  ACTIVATE=$STUB_LIB/activate-release
  DEPLOY_COMMAND=$STUB_LIB/deploy-command
  sed -e "s#/usr/local/lib/#$CASE/usr/local/lib/#g" -e "/^MANIFEST=/r $TMP/activation-fixture" \
    "$HERE/activate-release.sh" >"$ACTIVATE"
  sed "s#/usr/local/lib/#$CASE/usr/local/lib/#g" "$HERE/deploy-command.sh" >"$DEPLOY_COMMAND"
  EMOTIONA_ROOT=$CASE/root
  EMOTIONA_SERVICE_GROUP=$(id -gn)
  EMOTIONA_SYSTEMCTL=$STUB_SYSTEMCTL
  STUB_STATE=$CASE/state
  STUB_PORT=$(free_port)
  EMOTIONA_BASE_URL=http://127.0.0.1:$STUB_PORT
  EMOTIONA_HEALTH_TIMEOUT=6
  EMOTIONA_HEALTH_INTERVAL=0.2
  EMOTIONA_LOCK_FILE=$CASE/lock
  EMOTIONA_MANIFEST=$CASE/installed.sha256
  EMOTIONA_SYSTEMD_RUN=$STUB_SYSTEMD_RUN
  EMOTIONA_JOURNALCTL=$STUB_JOURNALCTL
  EMOTIONA_PREFLIGHT_PORT=$(free_port)
  while [ "$EMOTIONA_PREFLIGHT_PORT" = "$STUB_PORT" ]; do EMOTIONA_PREFLIGHT_PORT=$(free_port); done
  EMOTIONA_PREFLIGHT_TIMEOUT=6
  EMOTIONA_ENV_FILE=$CASE/env
  # The ADDR and STATIC_DIR here must lose against the pre-flight's own override.
  printf 'EMOTIONA_ADDR=127.0.0.1:%s\nEMOTIONA_STATIC_DIR=/nonexistent\nEMOTIONA_DATA_DIR=%s\n' \
    "$STUB_PORT" "$CASE/data" >"$EMOTIONA_ENV_FILE"
  # Absent unless a case writes it.
  EMOTIONA_SECRETS_FILE=$CASE/secrets.env
  export EMOTIONA_ROOT EMOTIONA_SERVICE_GROUP EMOTIONA_SYSTEMCTL STUB_STATE STUB_PORT \
    EMOTIONA_BASE_URL EMOTIONA_HEALTH_TIMEOUT EMOTIONA_HEALTH_INTERVAL EMOTIONA_LOCK_FILE EMOTIONA_MANIFEST \
    EMOTIONA_SYSTEMD_RUN EMOTIONA_JOURNALCTL EMOTIONA_PREFLIGHT_PORT EMOTIONA_PREFLIGHT_TIMEOUT EMOTIONA_ENV_FILE \
    EMOTIONA_SECRETS_FILE
  unset EMOTIONA_KEEP_RELEASES EMOTIONA_MAX_ARCHIVE_BYTES STUB_FAIL_MARKER_ID STUB_FAIL_ORDER_PUBLISH STUB_FAIL_SWAP STUB_LATE_SECONDS \
    STUB_FAIL_SHA256 STUB_FAIL_SHA256_ONLY STUB_SHA256_GARBAGE STUB_FAIL_OD EMOTIONA_SS
  : >"$STUB_STATE/calls"
}

# run_activate <id> <archive> [order/force args...]: sets OUT, ERR, RC.
# Defaults to order=<artifact id> when no ordering arguments are supplied.
run_activate() {
  local id=$1 archive=$2
  shift 2
  if [ "$#" -eq 0 ]; then
    set -- "order=${id##*-}"
  fi
  OUT=$(PATH="$TMP/bin:$PATH" bash "$ACTIVATE" "$id" "$@" <"$archive" 2>"$CASE/stderr")
  RC=$?
  ERR=$(cat "$CASE/stderr")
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
count_calls() { grep -c "^$1\$" "$STUB_STATE/calls" || true; }
current_target() { readlink "$EMOTIONA_ROOT/current" 2>/dev/null || echo none; }
release_dirs() { find "$EMOTIONA_ROOT/releases" -mindepth 1 -maxdepth 1 -printf "%f\n" 2>/dev/null | sort | tr "\n" " "; }
served_release() {
  curl -fsS --max-time 2 "$EMOTIONA_BASE_URL/api/health" 2>/dev/null |
    python3 -I -c 'import json, sys; print(json.load(sys.stdin)["release"])'
}
index_sha_of() { sha256sum "$1" | cut -d' ' -f1; }
no_dot_dirs() { [ -z "$(find "$EMOTIONA_ROOT/releases" -mindepth 1 -maxdepth 1 -name '.*' 2>/dev/null)" ]; }
ready_marker() { cat "$EMOTIONA_ROOT/ready-release" 2>/dev/null; }
active_order_file() { cat "$EMOTIONA_ROOT/active-order" 2>/dev/null; }
snapshot() { printf '%s|%s|%s' "$(current_target)" "$(release_dirs)" "$(count_calls restart)"; }

# ---- pre-flight helpers -------------------------------------------------------

# Calls for the main service only: the pre-flight unit and systemd-run are left out.
main_calls() { grep -Ev -- '-preflight$|^start ' "$STUB_STATE/calls" || true; }
# True when no pre-flight process is running.
preflight_dead() {
  [ ! -f "$STUB_STATE/preflight.pid" ] || ! kill -0 "$(cat "$STUB_STATE/preflight.pid")" 2>/dev/null
}
preflight_alive() { ! preflight_dead; }
# True when nothing accepts connections on 127.0.0.1:<port>.
port_free() { ! timeout 2 bash -c 'exec 3<>"/dev/tcp/127.0.0.1/$1"' _ "$1" 2>/dev/null; }
port_busy() { ! port_free "$1"; }
# The properties handed to systemd-run: every argument that follows a -p.
preflight_props() { awk 'prev == "-p" { print } { prev = $0 }' "$STUB_STATE/preflight-args"; }

# Kill whatever the pre-flight pid file points at (a stuck or foreign stub process)
# and wait until it is gone.
kill_preflight_process() {
  local pid
  [ -f "$STUB_STATE/preflight.pid" ] || return 0
  pid=$(cat "$STUB_STATE/preflight.pid")
  kill -KILL "$pid" 2>/dev/null || true
  for _ in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  rm -f "$STUB_STATE/preflight.pid"
}

# capture_state: remember what a failed pre-flight must leave exactly as it is.
capture_state() {
  BEFORE_SNAPSHOT=$(snapshot)
  BEFORE_CALLS=$(main_calls)
  BEFORE_READY=$(ready_marker)
}

# check_untouched [<sha of the release that must still be served>]: the checks
# every failed pre-flight shares. Without a sha, the main service never ran.
check_untouched() {
  check "nothing changed (current, releases, restarts)" eq "$(snapshot)" "$BEFORE_SNAPSHOT"
  check "readiness marker unchanged" eq "$(ready_marker)" "$BEFORE_READY"
  check "the main service saw no stop, restart or reset-failed" eq "$(main_calls)" "$BEFORE_CALLS"
  check "pre-flight process is dead" preflight_dead
  check "side port is free" port_free "$EMOTIONA_PREFLIGHT_PORT"
  check "no temp dirs left" no_dot_dirs
  check "lock is free" flock -n "$EMOTIONA_LOCK_FILE" true
  if [ -n "${1:-}" ]; then
    check "main service still serves the previous release" eq "$(served_release)" "$1"
  else
    check "main service never started" test ! -e "$STUB_STATE/pid"
  fi
}

# start_activate <id> <archive> [order/force args...]: run activate-release in
# the background with INT not ignored (a background job of a script ignores it,
# and it cannot be trapped). Sets ACT_PID; output goes to $CASE/out2 and $CASE/err2.
start_activate() {
  local id=$1 archive=$2
  shift 2
  if [ "$#" -eq 0 ]; then
    set -- "order=${id##*-}"
  fi
  python3 -I -c 'import os, signal, sys
signal.signal(signal.SIGINT, signal.SIG_DFL)
os.execvp("bash", ["bash"] + sys.argv[1:])' "$ACTIVATE" "$id" "$@" <"$archive" >"$CASE/out2" 2>"$CASE/err2" &
  ACT_PID=$!
}

# ---- cases --------------------------------------------------------------------

case_first_activation() {
  setup first
  local id sha
  id=$(id_for 1)
  sha=$(sha_for 1)
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$id" "$CASE/r1.tgz"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "last line" eq "$(tail -n1 <<<"$OUT")" \
    "activated $id release=$sha index-sha256=$(index_sha_of "$CASE/r1.tgz.d/web/sign-in.html")"
  check "health serves the release" eq "$(served_release)" "$sha"
  check "current symlink" eq "$(current_target)" "releases/$id"
  check "marker contains the exact release ID and newline" cmp -s \
    "$EMOTIONA_ROOT/ready-release" <(printf '%s\n' "$id")
  check "marker mode and service group" eq \
    "$(stat -c '%a %G' "$EMOTIONA_ROOT/ready-release" 2>/dev/null)" "640 $EMOTIONA_SERVICE_GROUP"
  local rel=$EMOTIONA_ROOT/releases/$id
  check "release dir 750" eq "$(stat -c %a "$rel")" 750
  check "bin dir 750" eq "$(stat -c %a "$rel/bin")" 750
  check "binary 750" eq "$(stat -c %a "$rel/bin/emotiona-api")" 750
  check "index 640" eq "$(stat -c %a "$rel/web/index.html")" 640
  check "sign-in 640" eq "$(stat -c %a "$rel/web/sign-in.html")" 640
  check "release.txt 640" eq "$(stat -c %a "$rel/release.txt")" 640
  check "release.env 640" eq "$(stat -c %a "$rel/release.env")" 640
  check "release.env content" eq "$(cat "$rel/release.env")" "EMOTIONA_RELEASE=$sha"
  check "group" eq "$(stat -c %G "$rel/web/index.html")" "$EMOTIONA_SERVICE_GROUP"
  check "no temp dirs left" no_dot_dirs
  check "lock is free after activation" flock -n "$EMOTIONA_LOCK_FILE" true
  check "no pre-flight process is left" preflight_dead
  check "side port is free" port_free "$EMOTIONA_PREFLIGHT_PORT"
}

case_second_release_and_bad_health() {
  setup second
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  build_release "$CASE/r3.tgz" 3 bad-health-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates" eq "$RC" 0
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "release 2 activates (got $RC: $ERR)" eq "$RC" 0
  check "current is release 2" eq "$(current_target)" "releases/$(id_for 2)"
  EMOTIONA_HEALTH_TIMEOUT=2
  run_activate "$(id_for 3)" "$CASE/r3.tgz"
  check "bad health exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message names the rollback" grep -q "rolled back to $(id_for 2)" <<<"$ERR"
  check "current is back on release 2" eq "$(current_target)" "releases/$(id_for 2)"
  check "stub serves release 2" eq "$(served_release)" "$(sha_for 2)"
  check "verified rollback restores readiness for release 2" eq "$(ready_marker)" "$(id_for 2)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 3)"
  check "no pre-flight process is left" preflight_dead
  check "no temp dirs left" no_dot_dirs
}

case_crashing_release_rolls_back() {
  setup crash
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 crash-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_HEALTH_TIMEOUT=2
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "crash exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
}

case_index_mismatch_rolls_back() {
  setup index
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 bad-index-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "index mismatch exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message mentions sign-in.html" grep -q "sign-in.html" <<<"$ERR"
  check "current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  check "no pre-flight process is left" preflight_dead
}

case_release_sha_mismatch() {
  setup mismatch
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local before
  before=$(snapshot)
  # Archive built for release 2 offered under release 1's sha.
  run_activate "$(sha_for 3)-1003" "$CASE/r2.tgz"
  check "mismatch exits 65 (got $RC: $ERR)" eq "$RC" 65
  check "message" grep -q "release.txt does not match $(sha_for 3)" <<<"$ERR"
  check "nothing changed" eq "$(snapshot)" "$before"
  check "no temp dirs left" no_dot_dirs
}

case_signed_out_index_rolls_back() {
  setup serves-index
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 serves-index-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "signed-out / serving index.html exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "message mentions sign-in.html" grep -q "sign-in.html" <<<"$ERR"
  check "current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  check "no pre-flight process is left" preflight_dead
}

case_unsafe_archives() {
  setup unsafe
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local before flaw n=10
  before=$(snapshot)
  for flaw in abs dotdot symlink hardlink toplevel nobin noindex nosignin dup ctrl backslash fifo belowfile badrelease nonl twonl extra nulnl dotslash; do
    n=$((n + 1))
    build_bad "$CASE/bad-$flaw.tgz" "$n" "$flaw"
    run_activate "$(id_for "$n")" "$CASE/bad-$flaw.tgz"
    if [ -n "${TEST_VERBOSE:-}" ]; then echo "    $flaw: $ERR"; fi
    check "$flaw rejected with 65 (got $RC: $ERR)" eq "$RC" 65
    check "$flaw changed nothing" eq "$(snapshot)" "$before"
  done
  check "no temp dirs left" no_dot_dirs
  check "absolute path not written" test ! -e /tmp/emotiona-evil

  printf 'not a gzip file' >"$CASE/garbage"
  run_activate "$(id_for 30)" "$CASE/garbage"
  check "garbage rejected with 65 (got $RC)" eq "$RC" 65
  run_activate "$(id_for 30)" /dev/null
  check "empty input rejected with 65 (got $RC)" eq "$RC" 65
  EMOTIONA_MAX_ARCHIVE_BYTES=100 run_activate "$(id_for 30)" "$CASE/r1.tgz"
  check "oversized rejected with 65 (got $RC)" eq "$RC" 65
  check "garbage, empty and oversized changed nothing" eq "$(snapshot)" "$before"
  check "no temp dirs left after rejects" no_dot_dirs
}

case_bad_arguments() {
  setup args
  local sha
  sha=$(sha_for 255) # contains letters so the uppercase variant differs
  local -a bad=(
    ""
    "${sha^^}-1"
    "${sha:0:39}-1"
    "$sha"
    "$sha-"
    "$sha-abc"
    "$sha-123456789012345678901"
  )
  local arg
  bash "$ACTIVATE" </dev/null >/dev/null 2>&1
  check "no argument exits 64" eq "$?" 64
  bash "$ACTIVATE" "$sha-1" </dev/null >/dev/null 2>&1
  check "missing order/force argument exits 64" eq "$?" 64
  for arg in "${bad[@]}"; do
    bash "$ACTIVATE" "$arg" order=1 </dev/null >/dev/null 2>&1
    check "argument '$arg' exits 64" eq "$?" 64
  done
  local -a bad_order=(
    ""
    "order="
    "order=0"
    "order=01"
    "order=-1"
    "order=abc"
    "order=1234567890123456789"
    "123"
    "extra"
  )
  for arg in "${bad_order[@]}"; do
    bash "$ACTIVATE" "$sha-1" "$arg" </dev/null >/dev/null 2>&1
    check "second argument '$arg' exits 64" eq "$?" 64
  done
  bash "$ACTIVATE" "$sha-1" order=1 extra </dev/null >/dev/null 2>&1
  check "invalid third argument exits 64" eq "$?" 64
  bash "$ACTIVATE" "$sha-1" force order=1 </dev/null >/dev/null 2>&1
  check "reversed force and order exits 64" eq "$?" 64
  bash "$ACTIVATE" "$sha-1" order=1 force extra </dev/null >/dev/null 2>&1
  check "extra fourth argument exits 64" eq "$?" 64
  check "nothing created" test ! -e "$EMOTIONA_ROOT/releases"
}

case_pruning() {
  setup prune
  local n
  for n in 1 2 3 4 5 6 7; do
    build_release "$CASE/r$n.tgz" "$n" ok
    run_activate "$(id_for "$n")" "$CASE/r$n.tgz"
    check "release $n activates (got $RC: $ERR)" eq "$RC" 0
    sleep 0.1
  done
  check "five release dirs" eq "$(release_dirs)" \
    "$(for n in 3 4 5 6 7; do printf '%s ' "$(id_for "$n")"; done)"
  check "current is the newest" eq "$(current_target)" "releases/$(id_for 7)"
}

case_lock_contention() {
  setup lock
  build_release "$CASE/r1.tgz" 1 ok
  flock "$EMOTIONA_LOCK_FILE" sleep 30 &
  echo $! >"$CASE/lock-holder.pid"
  for _ in $(seq 1 50); do
    flock -n "$EMOTIONA_LOCK_FILE" true 2>/dev/null || break
    sleep 0.1
  done
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 75 (got $RC: $ERR)" eq "$RC" 75
  check "message" grep -q "another activation is in progress" <<<"$ERR"
  check "nothing changed" eq "$(snapshot)" "none||0"
  kill "$(cat "$CASE/lock-holder.pid")" 2>/dev/null
  rm -f "$CASE/lock-holder.pid"
}

case_reactivate_current() {
  setup again
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local first=$OUT
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "same result line" eq "$OUT" "$first"
  check "no second restart" eq "$(count_calls restart)" 1
  check "current unchanged" eq "$(current_target)" "releases/$(id_for 1)"
  check "repeat publishes readiness" eq "$(ready_marker)" "$(id_for 1)"
  check "no temp dirs left" no_dot_dirs

  touch "$STUB_STATE/bad-sign-in"
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "failed same-ID verification exits 1" eq "$RC" 1
  check "failed same-ID verification invalidates readiness" test ! -e "$EMOTIONA_ROOT/ready-release"
  rm "$STUB_STATE/bad-sign-in"
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "same-ID retry restores readiness" eq "$(ready_marker)" "$(id_for 1)"
  check "same-ID retries do not restart" eq "$(count_calls restart)" 1
}

case_marker_publish_failure() {
  setup markerfailure
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  export STUB_FAIL_MARKER_ID=all
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "first marker failure exits 1" eq "$RC" 1
  check "first marker failure removes current" eq "$(current_target)" none
  check "first marker failure leaves no marker" test ! -e "$EMOTIONA_ROOT/ready-release"

  unset STUB_FAIL_MARKER_ID
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  export STUB_FAIL_MARKER_ID
  STUB_FAIL_MARKER_ID=$(id_for 2)
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "candidate marker failure exits 1" eq "$RC" 1
  check "candidate marker failure names the marker" grep -q "readiness marker" <<<"$ERR"
  check "candidate marker failure rolls back" eq "$(current_target)" "releases/$(id_for 1)"
  check "candidate marker failure restores previous marker" eq "$(ready_marker)" "$(id_for 1)"

  STUB_FAIL_MARKER_ID=all
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "same-ID marker failure exits 1" eq "$RC" 1
  check "same-ID marker failure leaves no marker" test ! -e "$EMOTIONA_ROOT/ready-release"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "rollback marker failure exits 2" eq "$RC" 2
  check "rollback marker failure leaves no marker" test ! -e "$EMOTIONA_ROOT/ready-release"
  check "failed publications clean up temporary markers" \
    test -z "$(find "$EMOTIONA_ROOT" -maxdepth 1 -name '.ready-release.*' -print)"
}

case_swap_failure_restores_readiness() {
  setup swapfailure
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  export STUB_FAIL_SWAP=true
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "swap failure exits 1" eq "$RC" 1
  check "current is still release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "readiness restored for release 1" eq "$(ready_marker)" "$(id_for 1)"
  check "swap failure does not restart the service" eq "$(count_calls restart)" 1
}

case_closed_output_still_rolls_back() {
  setup closed
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 bad-health-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_HEALTH_TIMEOUT=2
  # Stdout and stderr go to a pipe whose reader has already exited.
  bash "$ACTIVATE" "$(id_for 2)" order=1002 <"$CASE/r2.tgz" 2>&1 | true
  RC=${PIPESTATUS[0]}
  check "exit 1 despite closed output (got $RC)" eq "$RC" 1
  check "current is back on release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  check "no pre-flight process is left" preflight_dead
  check "no temp dirs left" no_dot_dirs
}

case_first_activation_fails() {
  setup firstfail
  build_release "$CASE/r1.tgz" 1 bad-health-live
  EMOTIONA_HEALTH_TIMEOUT=2
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message" grep -q "no previous release" <<<"$ERR"
  check "no current link" test ! -e "$EMOTIONA_ROOT/current" -a ! -L "$EMOTIONA_ROOT/current"
  check "stop was called" eq "$(count_calls stop)" 1
  check "failed dir removed" eq "$(release_dirs)" ""
}

case_deploy_command() {
  setup deploy "${1:-emotiona}"
  local id stub_bin
  id=$(id_for 255) # contains letters so the uppercase variant differs
  stub_bin=$CASE/bin
  mkdir -p "$stub_bin"
  cat >"$stub_bin/sudo" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$@" >"$CASE/args"
cat >"$CASE/stdin"
EOF
  chmod +x "$stub_bin/sudo"

  rm -f "$CASE/args" "$CASE/stdin"
  SSH_ORIGINAL_COMMAND="activate $id order=42" PATH=$stub_bin:$PATH bash "$DEPLOY_COMMAND" <<<"archive bytes" 2>/dev/null
  check "accepted order command exits 0 (got $?)" test -f "$CASE/args"
  check "sudo receives exact order command" eq "$(tr "\n" " " <"$CASE/args")" "-n $STUB_LIB/activate-release $id order=42 "
  check "stdin passes through" eq "$(cat "$CASE/stdin")" "archive bytes"

  rm -f "$CASE/args" "$CASE/stdin"
  SSH_ORIGINAL_COMMAND="activate $id order=42 force" PATH=$stub_bin:$PATH bash "$DEPLOY_COMMAND" <<<"archive bytes 2" 2>/dev/null
  check "accepted order+force command exits 0 (got $?)" test -f "$CASE/args"
  check "sudo receives exact order+force command" eq "$(tr "\n" " " <"$CASE/args")" "-n $STUB_LIB/activate-release $id order=42 force "
  check "stdin passes through for order+force" eq "$(cat "$CASE/stdin")" "archive bytes 2"

  rm -f "$CASE/args" "$CASE/stdin"
  SSH_ORIGINAL_COMMAND="activate $id force" PATH=$stub_bin:$PATH bash "$DEPLOY_COMMAND" <<<"archive bytes 3" 2>/dev/null
  check "accepted force command exits 0 (got $?)" test -f "$CASE/args"
  check "sudo receives exact force command" eq "$(tr "\n" " " <"$CASE/args")" "-n $STUB_LIB/activate-release $id force "
  check "stdin passes through for force" eq "$(cat "$CASE/stdin")" "archive bytes 3"

  local upper=${id^^}
  local -a refused=(
    ""
    "activate"
    "activate $id"
    "activate $upper order=1"
    "activate $id order=0"
    "activate $id order=01"
    "activate $id order=1234567890123456789"
    "activate $id order=1 extra"
    "activate $id force order=1"
    "activate $id order=1 force extra"
    "activate $id order=1; id"
    "activate $id order=1"$'\n'
    "activate $id order=1"$'\nid'
    "activate  $id order=1"
    " activate $id order=1"
    "activate ${id:0:39}-1 order=1"
    "activate $(sha_for 255)-123456789012345678901 order=1"
    "activate ${id}x order=1"
    "sh"
    "scp -t /tmp"
    "rsync --server -logDtpre.iLsfxCIvu . /tmp"
  )
  local command_line rc
  for command_line in "${refused[@]}"; do
    rm -f "$CASE/args"
    SSH_ORIGINAL_COMMAND=$command_line PATH=$stub_bin:$PATH bash "$DEPLOY_COMMAND" </dev/null 2>"$CASE/stderr"
    rc=$?
    check "refused (126) for '${command_line//$'\n'/\\n}' (got $rc)" eq "$rc" 126
    check "sudo not run for '${command_line//$'\n'/\\n}'" test ! -e "$CASE/args"
    check "refusal message" grep -q 'refused: only "activate <sha>-<artifact id> (order=<n> \[force\] | force)" is allowed' "$CASE/stderr"
  done
  rm -f "$CASE/args"
  (unset SSH_ORIGINAL_COMMAND; PATH=$stub_bin:$PATH bash "$DEPLOY_COMMAND" </dev/null 2>/dev/null)
  check "no command (interactive login) refused with 126 (got $?)" eq "$?" 126
  check "sudo not run without a command" test ! -e "$CASE/args"
}

case_dev_deploy_command() { case_deploy_command emotiona-dev; }

case_health_deadline_is_hard() {
  setup late
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 late-health-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_HEALTH_TIMEOUT=2
  # Reports a wrong release until HEALTH_TIMEOUT + 1 seconds after it starts.
  STUB_LATE_SECONDS=3
  export STUB_LATE_SECONDS
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  unset STUB_LATE_SECONDS
  check "late health exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "current is back on release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  check "no pre-flight process is left" preflight_dead
}

case_signals_after_swap_still_roll_back() {
  setup signals
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 bad-health-live
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_HEALTH_TIMEOUT=3
  bash "$ACTIVATE" "$(id_for 2)" order=1002 <"$CASE/r2.tgz" >"$CASE/out2" 2>"$CASE/err2" &
  local pid=$! _
  for _ in $(seq 1 200); do
    if [ "$(current_target)" = "releases/$(id_for 2)" ]; then break; fi
    sleep 0.05
  done
  check "swap happened" eq "$(current_target)" "releases/$(id_for 2)"
  check "no release is ready during verification" test ! -e "$EMOTIONA_ROOT/ready-release"
  kill -TERM "$pid" 2>/dev/null
  sleep 0.3
  kill -INT "$pid" 2>/dev/null
  wait "$pid"
  RC=$?
  check "exit 1 after TERM and INT (got $RC: $(cat "$CASE/err2"))" eq "$RC" 1
  check "current is back on release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
  check "failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  check "no pre-flight process is left" preflight_dead
  check "no temp dirs left" no_dot_dirs
}

case_term_before_swap_changes_nothing() {
  setup preswap
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local before pid
  before=$(snapshot)
  # The archive arrives slowly, so TERM lands while the script is still reading it.
  (
    sleep 1
    cat "$CASE/r2.tgz"
  ) | bash "$ACTIVATE" "$(id_for 2)" order=1002 >"$CASE/out2" 2>"$CASE/err2" &
  pid=$!
  sleep 0.4
  kill -TERM "$pid" 2>/dev/null
  wait "$pid"
  RC=$?
  check "exit 143 (got $RC)" eq "$RC" 143
  check "nothing changed" eq "$(snapshot)" "$before"
  check "no temp dirs left" no_dot_dirs
}

case_install_helpers_refuse_symlinks() {
  setup install
  local owner out rc before real=$CASE/real
  owner=$(id -un):$(id -gn)
  mkdir "$real"
  chmod 0711 "$real"
  ln -s "$real" "$CASE/link"
  before=$(stat -c '%a %U:%G' "$real")
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    ensure_dir "$CASE/link" 0750 "$owner"
  ) 2>&1)
  rc=$?
  check "ensure_dir refuses a symlink" test "$rc" -ne 0
  check "ensure_dir explains" grep -q "symlink" <<<"$out"
  check "ensure_dir left the target alone" eq "$(stat -c '%a %U:%G' "$real")" "$before"

  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    ensure_dir "$CASE/fresh" 0750 "$owner"
    ensure_dir "$CASE/fresh" 0750 "$owner"
  ) 2>&1)
  check "ensure_dir creates then reports unchanged" eq "$out" "$CASE/fresh: updated
$CASE/fresh: unchanged"

  printf 'original\n' >"$CASE/target"
  ln -s target "$CASE/dest-link"
  printf 'replacement\n' >"$CASE/src"
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    install_file "$CASE/src" "$CASE/dest-link" 0644 "$owner"
  ) 2>&1)
  rc=$?
  check "install_file refuses a symlinked destination" test "$rc" -ne 0
  check "install_file explains" grep -q "symlink" <<<"$out"
  check "link target unchanged" eq "$(cat "$CASE/target")" "original"
  check "link still a symlink" test -L "$CASE/dest-link"

  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    install_file "$CASE/src" "$CASE/plain" 0644 "$owner"
    install_file "$CASE/src" "$CASE/plain" 0644 "$owner"
  ) 2>&1)
  check "install_file installs then reports unchanged" eq "$out" "$CASE/plain: updated
$CASE/plain: unchanged"
}

case_helper_version_line() {
  setup helper
  local id sha want out_usage
  id=$(id_for 1)
  sha=$(sha_for 1)
  printf 'aaaa  activate-release.sh\nbbbb  install.sh\n' >"$EMOTIONA_MANIFEST"
  want="helper deploy-vps sha256=$(sha256sum "$EMOTIONA_MANIFEST" | cut -d' ' -f1)"
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$id" "$CASE/r1.tgz"
  check "success exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "first stdout line is the helper line" eq "$(head -n1 <<<"$OUT")" "$want"
  check "helper line has a 64 hex hash" grep -Eq '^helper deploy-vps sha256=[0-9a-f]{64}$' <<<"$(head -n1 <<<"$OUT")"
  check "result line is still last" eq "$(tail -n1 <<<"$OUT")" \
    "activated $id release=$sha index-sha256=$(index_sha_of "$CASE/r1.tgz.d/web/sign-in.html")"
  check "helper line appears once" eq "$(grep -c '^helper ' <<<"$OUT")" 1

  out_usage=$(bash "$ACTIVATE" not-an-id </dev/null 2>/dev/null)
  check "usage failure exits 64" eq "$?" 64
  check "usage failure prints the helper line first" eq "$(head -n1 <<<"$out_usage")" "$want"
  out_usage=$(bash "$ACTIVATE" </dev/null 2>/dev/null)
  check "no-argument failure prints only the helper line" eq "$out_usage" "$want"
  EMOTIONA_MAX_ARCHIVE_BYTES=100 run_activate "$id" "$CASE/r1.tgz"
  check "rejected archive exits 65" eq "$RC" 65
  check "rejected archive prints the helper line" eq "$(head -n1 <<<"$OUT")" "$want"

  rm -f "$EMOTIONA_MANIFEST"
  out_usage=$(bash "$ACTIVATE" </dev/null 2>/dev/null)
  check "a missing manifest prints sha256=missing" eq "$out_usage" "helper deploy-vps sha256=missing"
  run_activate "$id" "$CASE/r1.tgz"
  check "activation still works without a manifest" eq "$RC" 0
  check "first line says missing on success" eq "$(head -n1 <<<"$OUT")" "helper deploy-vps sha256=missing"
}

case_install_manifest() {
  setup manifest
  local want
  want=$(cd "$HERE" && sha256sum activate-release.sh deploy-command.sh emotiona.service install.sh)
  (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    write_manifest "$HERE" "$CASE/out.sha256"
  )
  check "manifest is sha256sum of the four files in order" eq "$(cat "$CASE/out.sha256")" "$want"
  check "manifest has four lines" eq "$(wc -l <"$CASE/out.sha256")" 4
  # shellcheck disable=SC2016
  check "manifest names carry no path" bash -c '! grep -q / "$1"' _ "$CASE/out.sha256"
  local owner
  owner=$(id -un):$(id -gn)
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    install_file "$CASE/out.sha256" "$CASE/installed.sha256" 0644 "$owner"
    install_file "$CASE/out.sha256" "$CASE/installed.sha256" 0644 "$owner"
  ) 2>&1)
  check "manifest installs then reports unchanged" eq "$out" "$CASE/installed.sha256: updated
$CASE/installed.sha256: unchanged"
  check "helper line hashes the installed manifest" eq \
    "$(bash "$ACTIVATE" </dev/null 2>/dev/null)" "helper deploy-vps sha256=$(sha256sum "$CASE/installed.sha256" | cut -d' ' -f1)"
}

case_install_helpers_fail_loudly() {
  setup failing
  local owner out rc d=$CASE/dest
  owner=$(id -un):$(id -gn)
  mkdir "$d"
  printf 'old\n' >"$d/file"
  printf 'new\n' >"$CASE/new"

  # mv fails; the call sits in an errexit-suppressing context (|| rc=$?).
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    mv() { return 1; }
    rc=0
    install_file "$CASE/new" "$d/file" 0644 "$owner" || rc=$?
    echo "after: $rc"
  ) 2>&1)
  rc=$?
  check "install_file with a failing mv ends non-zero" test "$rc" -ne 0
  check "install_file with a failing mv never reports updated" bash -c '! grep -q ": updated" <<<"$1"' _ "$out"
  check "install_file with a failing mv does not continue" bash -c '! grep -q "^after:" <<<"$1"' _ "$out"
  check "install_file explains the failure" grep -q "cannot replace" <<<"$out"
  check "destination unchanged after a failing mv" eq "$(cat "$d/file")" "old"
  check "no temporary file left after a failing mv" eq "$(ls -A "$d")" "file"

  # chmod of the temporary file fails.
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    chmod() { return 1; }
    install_file "$CASE/new" "$d/file" 0600 "$owner" || echo "after: $?"
  ) 2>&1)
  rc=$?
  check "install_file with a failing chmod ends non-zero" test "$rc" -ne 0
  check "install_file with a failing chmod never reports updated" bash -c '! grep -q ": updated" <<<"$1"' _ "$out"
  check "destination unchanged after a failing chmod" eq "$(cat "$d/file")" "old"
  check "no temporary file left after a failing chmod" eq "$(ls -A "$d")" "file"

  # ensure_dir: chmod fails after mkdir.
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    chmod() { return 1; }
    ensure_dir "$CASE/newdir" 0750 "$owner" || echo "after: $?"
  ) 2>&1)
  rc=$?
  check "ensure_dir with a failing chmod ends non-zero" test "$rc" -ne 0
  check "ensure_dir with a failing chmod never reports updated" bash -c '! grep -q ": updated" <<<"$1"' _ "$out"
  check "ensure_dir explains the failure" grep -q "cannot chmod" <<<"$out"

  # ensure_dir: chown fails.
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    chown() { return 1; }
    ensure_dir "$CASE/otherdir" 0750 "$owner" || echo "after: $?"
  ) 2>&1)
  rc=$?
  check "ensure_dir with a failing chown ends non-zero" test "$rc" -ne 0
  check "ensure_dir with a failing chown never reports updated" bash -c '! grep -q ": updated" <<<"$1"' _ "$out"

  # A destination that is a directory (or any non-regular file) is refused untouched.
  mkdir "$CASE/dirdest"
  printf 'keep\n' >"$CASE/dirdest/inside"
  mkfifo "$CASE/fifodest"
  for target in "$CASE/dirdest" "$CASE/fifodest"; do
    out=$( (
      # shellcheck source=deploy/vps/install.sh
      source "$INSTALL"
      install_file "$CASE/new" "$target" 0644 "$owner" || echo "after: $?"
    ) 2>&1)
    rc=$?
    check "install_file refuses ${target##*/} (non-zero)" test "$rc" -ne 0
    check "install_file explains for ${target##*/}" grep -q "not a regular file" <<<"$out"
    check "install_file continued nowhere for ${target##*/}" bash -c '! grep -q "^after:" <<<"$1"' _ "$out"
  done
  check "directory destination untouched" eq "$(ls -A "$CASE/dirdest")" "inside"
  check "no temp file beside the destinations" test -z "$(find "$CASE" -maxdepth 1 \( -name 'dirdest.*' -o -name 'fifodest.*' \) -print)"

  # The manifest writer fails when a listed file is missing.
  mkdir "$CASE/empty"
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    write_manifest "$CASE/empty" "$CASE/manifest-out" || echo "after: $?"
  ) 2>&1)
  rc=$?
  check "write_manifest with missing files ends non-zero" test "$rc" -ne 0
  check "write_manifest leaves no output file" test ! -e "$CASE/manifest-out"
}

# Runs a copy of install.sh against a fake root: every absolute path under /var,
# /opt, /usr and /etc, and /swapfile, point into $CASE/fake.
# Variables: INSTALL_FAIL=<systemctl subcommand> makes that subcommand fail.
prepare_fake_installer() {
  local fake=$CASE/fake bin=$CASE/bin f
  rm -rf "$fake" "$bin" "$CASE/pkg"
  mkdir -p "$bin" "$CASE/pkg" "$fake/var/lib" "$fake/opt" "$fake/usr/local/lib" \
    "$fake/etc/ssh/sshd_config.d" "$fake/etc/sudoers.d" "$fake/etc/systemd/system" "$fake/etc/sysctl.d"
  : >"$fake/etc/fstab"
  : >"$fake/swaps"
  printf '60\n' >"$fake/swappiness"
  for f in activate-release.sh deploy-command.sh emotiona.service emotiona-dev.service; do
    cp "$HERE/$f" "$CASE/pkg/$f"
  done
  sed -E -e "s#(^|[ \"=])/(var|opt|usr|etc)/#\\1$fake/\\2/#g" \
    -e "s#'/swapfile'#'$fake/swapfile'#g" "$INSTALL" >"$CASE/pkg/install.sh"
  cat >"$bin/id" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = -u ]; then echo 0; else exec /usr/bin/id "$@"; fi
EOF
  cat >"$bin/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "$1" >>"$FAKE_LOG"
[ "$1" = "${INSTALL_FAIL:-}" ] && exit 1
case $1 in is-active | is-enabled) exit 1 ;; esac
exit 0
EOF
  for f in useradd sshd visudo ssh-keygen chown; do printf '#!/usr/bin/env bash\nexit 0\n' >"$bin/$f"; done
  cat >"$bin/fallocate" <<'EOF'
#!/usr/bin/env bash
[ "$1" = -l ] && truncate -s "$2" "$3"
EOF
  cat >"$bin/mkswap" <<'EOF'
#!/usr/bin/env bash
[ "$(stat -c %a:%s "$1")" = 600:2147483648 ] && echo mkswap >>"$FAKE_LOG"
EOF
  cat >"$bin/swapon" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  '--show=NAME,TYPE --noheadings --raw') cat "$FAKE_ROOT/swaps" ;;
  -*)
    # An unrecognized query yields the default columns, as before the fix.
    while IFS= read -r swap; do
      printf '%s 2G 0B -1 fixture-uuid\n' "$swap"
    done <"$FAKE_ROOT/swaps" ;;
  "$FAKE_ROOT/swapfile")
    grep -qx mkswap "$FAKE_LOG" || exit 1
    printf '%s file\n' "$1" >"$FAKE_ROOT/swaps"
    echo swapon >>"$FAKE_LOG" ;;
  *) exit 1 ;;
esac
EOF
  cat >"$bin/sysctl" <<'EOF'
#!/usr/bin/env bash
case "$1 $2" in
  '-n vm.swappiness') cat "$FAKE_ROOT/swappiness" ;;
  "-p $FAKE_ROOT/etc/sysctl.d/90-shared-server-swap.conf")
    grep -qxF 'vm.swappiness=10' "$2" && printf '10\n' >"$FAKE_ROOT/swappiness" ;;
  *) exit 1 ;;
esac
EOF
  printf '#!/usr/bin/env bash\nexit 0\n' >"$bin/getent"
  chmod +x "$bin"/*
  printf 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests test\n' >"$CASE/key.pub"
  : >"$CASE/fake.log"
}
run_fake_installer() { # <env assignments...>
  local -a instance_args=()
  if [ "${1:-}" = --instance ]; then
    instance_args=("$1" "$2")
    shift 2
  fi
  env PATH="$CASE/bin:$PATH" FAKE_LOG="$CASE/fake.log" FAKE_ROOT="$CASE/fake" "$@" \
    timeout 20 bash "$CASE/pkg/install.sh" "${instance_args[@]}" "$CASE/key.pub" >"$CASE/install.out" 2>&1
}

case_installer_dev() {
  setup installer-dev
  local fake=$CASE/fake lib=$CASE/fake/usr/local/lib/emotiona-dev
  prepare_fake_installer
  printf '#!/bin/sh\nexit 2\n' >"$CASE/bin/getent"
  cat >"$CASE/bin/useradd" <<'EOF'
#!/bin/bash
printf 'useradd %s\n' "${!#}" >>"$FAKE_LOG"
EOF

  run_fake_installer --instance invalid
  check "unknown instance is refused" test "$?" -eq 1
  check "invalid instance makes no changes" test ! -s "$CASE/fake.log"
  run_fake_installer --instance dev
  check "dev installer succeeds" test "$?" -eq 0
  check "dev service user created" grep -qxF 'useradd emotiona-dev' "$CASE/fake.log"
  check "dev deploy user created" grep -qxF 'useradd emotiona-dev-deploy' "$CASE/fake.log"
  check "dev gets its own release and data directories" test -d "$fake/opt/emotiona-dev/releases" -a -d "$fake/var/lib/emotiona-dev/data"
  check "dev env selects 8090" grep -qxF 'EMOTIONA_ADDR=127.0.0.1:8090' "$fake/etc/emotiona-dev/env"
  check "dev env selects its files" grep -qxF "EMOTIONA_DATA_DIR=$fake/var/lib/emotiona-dev/data" "$fake/etc/emotiona-dev/env"
  check "dev unit installed verbatim" cmp "$HERE/emotiona-dev.service" "$fake/etc/systemd/system/emotiona-dev.service"
  check "sshd selects dev user" grep -qxF 'Match User emotiona-dev-deploy' "$fake/etc/ssh/sshd_config.d/20-emotiona-dev-deploy.conf"
  check "sshd forces dev helper" grep -qxF "    ForceCommand $lib/deploy-command" "$fake/etc/ssh/sshd_config.d/20-emotiona-dev-deploy.conf"
  check "dev key forces dev helper" grep -qxF "restrict,command=\"$lib/deploy-command\" $(cat "$CASE/key.pub")" \
    "$fake/var/lib/emotiona-dev-deploy/.ssh/authorized_keys"
  check "dev sudoers selects dev activation" grep -qxF "emotiona-dev-deploy ALL=(root) NOPASSWD: $lib/activate-release" "$fake/etc/sudoers.d/emotiona-dev-deploy"
  check "dev manifest selects dev unit in the expected order" diff -u \
    <(cd "$CASE/pkg" && sha256sum activate-release.sh deploy-command.sh emotiona-dev.service install.sh) "$lib/installed.sha256"
  check "dev install creates no production file, directory or user" bash -c '
    ! find "$1" \( -name emotiona -o -name emotiona.service -o -name emotiona-deploy -o -name 20-emotiona-deploy.conf \) | grep . &&
    ! grep -Eq "^useradd emotiona(-deploy)?$" "$2"
  ' _ "$fake" "$CASE/fake.log"

  run_fake_installer --instance dev
  check "dev installer can run again" test "$?" -eq 0
  check "dev reinstall keeps its manifest" diff -u \
    <(cd "$CASE/pkg" && sha256sum activate-release.sh deploy-command.sh emotiona-dev.service install.sh) "$lib/installed.sha256"
}

case_installer_shared_swap() {
  setup installer-swap
  local fake=$CASE/fake rc
  prepare_fake_installer

  run_fake_installer
  rc=$?
  check "fresh swap install succeeds" test "$rc" -eq 0
  check "2 GiB swapfile is private" eq "$(stat -c %a:%s "$fake/swapfile" 2>/dev/null)" "600:2147483648"
  check "swapfile enabled" grep -qxF "$fake/swapfile file" "$fake/swaps"
  check "swapfile persists at boot" grep -qxF "$fake/swapfile none swap sw 0 0" "$fake/etc/fstab"
  check "swappiness persists at boot" grep -qxF "vm.swappiness=10" "$fake/etc/sysctl.d/90-shared-server-swap.conf"
  check "swappiness was applied" eq "$(cat "$fake/swappiness")" 10

  : >"$CASE/fake.log"
  run_fake_installer
  rc=$?
  check "existing active 2 GiB swap is accepted" test "$rc" -eq 0
  check "existing swap is reported unchanged" grep -qxF "$fake/swapfile: unchanged" "$CASE/install.out"
  check "existing swap is neither formatted nor re-enabled" bash -c '! grep -Eq "^(mkswap|swapon)$" "$1"' _ "$CASE/fake.log"
  check "fstab has exactly one swap entry" eq "$(grep -cF "$fake/swapfile " "$fake/etc/fstab")" 1

  prepare_fake_installer
  printf '/dev/sda2 partition\n' >"$fake/swaps"
  run_fake_installer
  rc=$?
  check "other active swap stops the installer" test "$rc" -ne 0
  check "the conflict identifies existing swap" grep -qF "unsupported active swap" "$CASE/install.out"
  check "the conflict leaves the swapfile absent" test ! -e "$fake/swapfile"
}

case_installer_manifest_is_last() {
  setup installer
  local manifest rc
  manifest=$CASE/fake/usr/local/lib/emotiona/installed.sha256
  prepare_fake_installer

  run_fake_installer INSTALL_FAIL=none
  rc=$?
  check "the installer runs to the end on a fake root" test "$rc" -eq 0
  check "the manifest is written" test -f "$manifest"
  check "the manifest matches the copied files" eq "$(cat "$manifest")" \
    "$(cd "$CASE/pkg" && sha256sum activate-release.sh deploy-command.sh emotiona.service install.sh)"
  check "the sshd drop-in was installed" test -f "$CASE/fake/etc/ssh/sshd_config.d/20-emotiona-deploy.conf"

  # A failure in the service step leaves no manifest.
  for step in daemon-reload enable; do
    prepare_fake_installer
    run_fake_installer INSTALL_FAIL=$step
    rc=$?
    check "a failing systemctl $step ends the installer non-zero" test "$rc" -ne 0
    check "a failing systemctl $step leaves no manifest" test ! -e "$manifest"
    check "a failing systemctl $step says why" grep -q "install.sh:" "$CASE/install.out"
  done

  # An old manifest stays untouched when a later step fails.
  prepare_fake_installer
  mkdir -p "$CASE/fake/usr/local/lib/emotiona"
  printf 'old manifest\n' >"$manifest"
  run_fake_installer INSTALL_FAIL=enable
  check "a failing install leaves the old manifest untouched" eq "$(cat "$manifest")" "old manifest"

  # The manifest install is the very last install_file in main.
  check "the manifest is the last install_file call" bash -c \
    'grep -n "^  install_file" "$1" | tail -n 1 | grep -q installed.sha256' _ "$INSTALL"
  check "the manifest is written after every systemctl call" bash -c \
    '[ "$(grep -n "^  install_file\|^    systemctl\|^  write_manifest" "$1" | tail -n 2 | cut -d: -f2- | grep -c "write_manifest\|installed.sha256")" -eq 2 ]' _ "$INSTALL"
}

case_installer_refuses_odd_destinations() {
  setup installer-dest
  local conf rc
  conf=$CASE/fake/etc/ssh/sshd_config.d/20-emotiona-deploy.conf
  prepare_fake_installer

  # A fifo where the sshd drop-in goes: refused before any backup copy reads it.
  mkfifo "$conf"
  run_fake_installer INSTALL_FAIL=none
  rc=$?
  check "a fifo as the sshd drop-in ends the installer non-zero" test "$rc" -ne 0
  check "a fifo as the sshd drop-in is named as not a regular file" grep -q "not a regular file" "$CASE/install.out"
  check "the backup copy never ran on the fifo" bash -c '! grep -q "cannot back up" "$1"' _ "$CASE/install.out"
  rm -f "$conf"

  # A symlink too.
  prepare_fake_installer
  ln -s /etc/passwd "$conf"
  run_fake_installer INSTALL_FAIL=none
  rc=$?
  check "a symlink as the sshd drop-in ends the installer non-zero" test "$rc" -ne 0
  check "a symlink as the sshd drop-in is refused" grep -q "is a symlink" "$CASE/install.out"
  check "the symlink target was not touched" test -s /etc/passwd

  # A directory in place of an installed file.
  prepare_fake_installer
  mkdir -p "$CASE/fake/etc/sudoers.d/emotiona-deploy"
  run_fake_installer INSTALL_FAIL=none
  rc=$?
  check "a directory as the sudoers file ends the installer non-zero" test "$rc" -ne 0
  check "a directory as the sudoers file is refused" grep -q "not a regular file" "$CASE/install.out"
}

# install_file must replace a file with mv -fT: when something puts a directory
# at the destination between the checks and the move, plain mv would move the
# new file INTO that directory and report success.
case_install_file_uses_no_target_directory() {
  setup mvt
  local owner out rc d=$CASE/dest
  owner=$(id -un):$(id -gn)
  mkdir "$d"
  printf 'new\n' >"$CASE/new"
  out=$( (
    # shellcheck source=deploy/vps/install.sh
    source "$INSTALL"
    # chown runs after the destination checks and before the move.
    chown() { mkdir "$d/file"; }
    install_file "$CASE/new" "$d/file" 0644 "$owner" || echo "after: $?"
  ) 2>&1)
  rc=$?
  check "a directory that appears at the destination ends non-zero" test "$rc" -ne 0
  check "it never reports updated" bash -c '! grep -q ": updated" <<<"$1"' _ "$out"
  check "the directory stays empty" eq "$(ls -A "$d/file")" ""
  check "no temporary file is left" eq "$(ls -A "$d")" "file"
}

# ---- secrets file -------------------------------------------------------------

SECRET_LINE_RE='^EMOTIONA_KEY_ENCRYPTION_SECRET=[0-9a-f]{64}$'
secret_of() { sed -n 's/^EMOTIONA_KEY_ENCRYPTION_SECRET=//p' "$1"; }
# Files the pre-flight must refuse, as "<line> <printf format>": systemd would log
# part of the file, drop it all, or read a later line as part of an earlier value.
SECRETS_REFUSED=(
  '2 GOOD=1\nMY-NAME=hush\n' '2 GOOD=1\nexport NAME=hush\n' '1 1NAME=hush\n' '1 hush\n' '1 =hush\n'
  '1 # note\rMY-NAME=hush\nGOOD=1\n' '1 # note\rGOOD=1\rMY-NAME=hush\r' '1 GOOD=1\rMY-NAME=hush\n'
  '1 # hush\r\nGOOD=1\r\n' '2 # note\nGOOD=hush\r\n' '2 GOOD=1\n\r\n# hush\n'
  '2 GOOD=1\nOTHER="hush\nLATER=1\n' "2 GOOD=1\\nOTHER='hush\\nLATER=1\\n" "1 OTHER=abc'hush\\nLATER=1\\n" '1 OTHER="hush"\n'
  '1 OTHER=hush\\\nLATER=1\n' '1 OTHER=hu\\sh\n' '1 # hush\\\nLATER=1\n'
  '1 OTHER=hush\001\n' '1 OTHER=hush\377\n' '1 OTHER=hush\303\251\n' '1 OTHER=hush\000\n' '2 GOOD=1\n# hush\000\n'
  '1 \357\273\277OTHER=hush\n' '1 OTHER = hush\n' '1 OTHER=hush hush\n' '1  OTHER=hush\n' '3 GOOD=1\n\nMY-NAME=hush'
)
secrets_leftovers() { find "$1" -mindepth 1 -maxdepth 1 -name '*secrets.env*' ! -name secrets.env; }

# Without root nothing can really change owner. These stubs record the owner that
# chown sets for an inode and report it back, so the installer's checks see it.
# A new file belongs to nobody:nogroup until something changes that.
prepare_secrets_installer() {
  prepare_fake_installer
  rm -rf "$CASE/owners"
  mkdir "$CASE/owners"
  cat >"$CASE/bin/chown" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = -h ]; then shift; fi
if [ "${2##*/}" = secrets.env ]; then echo "chown secrets.env" >>"$FAKE_LOG"; fi
printf '%s\n' "$1" >"$FAKE_ROOT/../owners/$(/usr/bin/stat -c %i "$2")"
EOF
  cat >"$CASE/bin/stat" <<'EOF'
#!/usr/bin/env bash
if [ "$1 $2" = '-c %U:%G' ]; then
  cat "$FAKE_ROOT/../owners/$(/usr/bin/stat -c %i "$3")" 2>/dev/null || echo nobody:nogroup
else
  exec /usr/bin/stat "$@"
fi
EOF
  chmod +x "$CASE/bin/chown" "$CASE/bin/stat"
}
owner_of() { cat "$CASE/owners/$(stat -c %i "$1")" 2>/dev/null || echo nobody:nogroup; }

# stub_secrets_ln <code>: runs the code just before the secrets file gets its name.
stub_secrets_ln() {
  printf '#!/usr/bin/env bash\nif [ "${!#}" = "$FAKE_ROOT/etc/emotiona/secrets.env" ]; then\n%s\nfi\nexec /usr/bin/ln "$@"\n' "$1" >"$CASE/bin/ln"
  chmod +x "$CASE/bin/ln"
}

# A first install creates the file, and neither a loose nor a strict umask in the
# calling shell changes who can read it.
case_installer_creates_secrets_file() {
  setup secrets-new
  local file=$CASE/fake/etc/emotiona/secrets.env mask before
  for mask in 000 022 777; do
    prepare_secrets_installer
    # Record who could read each file in the folder while the random bytes are
    # drawn, and again when the finished file gets its name.
    cat >"$CASE/bin/od" <<'EOF'
#!/usr/bin/env bash
/usr/bin/stat -c 'od %a' "$FAKE_ROOT"/etc/emotiona/*secrets* "$FAKE_ROOT"/etc/emotiona/.*secrets* 2>/dev/null >>"$FAKE_LOG"
exec /usr/bin/od "$@"
EOF
    chmod +x "$CASE/bin/od"
    stub_secrets_ln '/usr/bin/stat -c "ln %a" "${@: -2:1}" >>"$FAKE_LOG"'
    # The mask applies to the installer alone, not to this test's own files.
    printf '#!/usr/bin/env bash\numask %s\nexec bash "%s" "$@"\n' "$mask" "$CASE/pkg/install.real.sh" >"$CASE/wrapper"
    mv "$CASE/pkg/install.sh" "$CASE/pkg/install.real.sh"
    mv "$CASE/wrapper" "$CASE/pkg/install.sh"
    run_fake_installer
    check "umask $mask: the installer succeeds" test "$?" -eq 0
    check "umask $mask: only root can read the file" eq "$(stat -c %a "$file" 2>/dev/null) $(owner_of "$file")" "600 root:root"
    check "umask $mask: it was private from the first byte" eq "$(grep -E '^(od|ln) ' "$CASE/fake.log" | tr '\n' ' ')" "od 600 ln 600 "
    check "umask $mask: it holds one secret of 32 bytes in hex" eq "$(grep -cE "$SECRET_LINE_RE" "$file")" 1
    check "umask $mask: every other line is a comment" bash -c '! grep -vE "$2" "$1" | grep -v "^#"' _ "$file" "$SECRET_LINE_RE"
    check "umask $mask: no temporary copy is left" eq "$(secrets_leftovers "${file%/*}")" ""
    check "umask $mask: the output says it was created" grep -qxF "$file: created" "$CASE/install.out"
    check "umask $mask: the output does not show it" bash -c '! grep -qF "$1" "$2"' _ "$(secret_of "$file")" "$CASE/install.out"
    check "umask $mask: secrets differ between installs" test "$(secret_of "$file")" != "${before:-}"
    before=$(secret_of "$file")
  done
  run_fake_installer
  check "the next run finds nothing wrong with the new file" bash -c '! grep -q "^note:.*secrets" "$1"' _ "$CASE/install.out"
}

# Another run keeps every byte: unknown names, comments, order, spacing and a last
# line without a newline.
case_installer_keeps_secrets_file() {
  setup secrets-keep
  local file=$CASE/fake/etc/emotiona/secrets.env before
  prepare_secrets_installer
  run_fake_installer
  check "the first install succeeds" test "$?" -eq 0
  {
    printf '# written by hand, it'"'"'s "fine"\n\nEMOTIONA_LATER=http://100.64.0.1:8787/a?b=c#d\n\n\n'
    sed '/^#/d' "$file"
    printf '#\nEMOTIONA_EMPTY=\n#end\nEMOTIONA_LAST=x'
  } >"$CASE/edited"
  cat "$CASE/edited" >"$file"
  before=$(stat -c '%i %a %y' "$file")
  : >"$CASE/fake.log"
  run_fake_installer
  check "another run succeeds" test "$?" -eq 0
  check "the content is the same, byte for byte" cmp "$CASE/edited" "$file"
  check "the file itself was not touched" eq "$(stat -c '%i %a %y' "$file")" "$before"
  check "its owner was not set again" bash -c '! grep -q "chown secrets.env" "$1"' _ "$CASE/fake.log"
  check "the output says unchanged" grep -qxF "$file: unchanged" "$CASE/install.out"
  check "there is nothing to note" bash -c '! grep -q "^note:.*secrets" "$1"' _ "$CASE/install.out"
}

# A file that lost its privacy gets it back, keeps its content, and the person is
# told when others could have seen it.
case_installer_repairs_secrets_permissions() {
  setup secrets-repair
  local file=$CASE/fake/etc/emotiona/secrets.env spec mode owner exposed
  prepare_secrets_installer
  run_fake_installer
  cp "$file" "$CASE/before"
  for spec in "644 root:root yes" "666 root:root yes" "640 root:emotiona yes" "600 emotiona:emotiona yes" \
    "600 root:emotiona no" "400 root:root no" "4600 root:root no" "0 root:root no"; do
    read -r mode owner exposed <<<"$spec"
    chmod "$mode" "$file"
    printf '%s\n' "$owner" >"$CASE/owners/$(stat -c %i "$file")"
    run_fake_installer
    check "$spec: the installer succeeds" test "$?" -eq 0
    check "$spec: repaired" eq "$(stat -c %a "$file") $(owner_of "$file")" "600 root:root"
    check "$spec: same content" cmp "$CASE/before" "$file"
    check "$spec: the output says what it was" grep -qxF "$file: repaired (was $mode $owner)" "$CASE/install.out"
    check "$spec: possible exposure is noted: $exposed" eq \
      "$(grep -c "^note: other accounts may have read or changed $file" "$CASE/install.out")" "$([ "$exposed" = yes ] && echo 1 || echo 0)"
  done
}

# Anything but one plain file at the path, or a linked folder, stops the installer
# before it changes the thing or writes the manifest.
case_installer_refuses_odd_secrets_path() {
  setup secrets-odd
  local dir=$CASE/fake/etc/emotiona file=$CASE/fake/etc/emotiona/secrets.env kind manifest rc
  manifest=$CASE/fake/usr/local/lib/emotiona/installed.sha256
  for kind in link dangling-link hard-link directory fifo linked-folder; do
    prepare_secrets_installer
    printf 'victim\n' >"$CASE/victim"
    chmod 0644 "$CASE/victim"
    rm -rf "$CASE/elsewhere"
    mkdir "$CASE/elsewhere"
    [ "$kind" = linked-folder ] || mkdir "$dir"
    case $kind in
      link) ln -s "$CASE/victim" "$file" ;;
      dangling-link) ln -s "$CASE/absent" "$file" ;;
      hard-link) ln "$CASE/victim" "$file" ;;
      directory) mkdir "$file" ;;
      fifo) mkfifo "$file" ;;
      linked-folder) ln -s "$CASE/elsewhere" "$dir" ;;
    esac
    run_fake_installer
    rc=$?
    check "$kind: the installer stops with an error (got $rc)" test "$rc" -eq 1
    check "$kind: it names the path" grep -q "^install.sh: $dir.*refusing" "$CASE/install.out"
    check "$kind: no manifest" test ! -e "$manifest"
    check "$kind: the other file is untouched" eq "$(stat -c %a "$CASE/victim") $(cat "$CASE/victim")" "644 victim"
    check "$kind: nothing was created behind the link" test ! -e "$CASE/absent" -a -z "$(ls -A "$CASE/elsewhere")"
    check "$kind: no temporary copy is left" eq "$(secrets_leftovers "$dir/")" ""
  done
}

# The two instances share nothing: own file, own secret, own unit line.
case_installer_separates_secrets() {
  setup secrets-apart
  local prod=$CASE/fake/etc/emotiona/secrets.env dev=$CASE/fake/etc/emotiona-dev/secrets.env other unit
  prepare_secrets_installer
  run_fake_installer --instance dev
  check "the dev installer succeeds" test "$?" -eq 0
  check "dev gets a secret" grep -Eq "$SECRET_LINE_RE" "$dev"
  check "dev creates none for production" test ! -e "$prod"
  cp "$dev" "$CASE/dev-before"
  run_fake_installer
  check "the production installer succeeds" test "$?" -eq 0
  check "production gets a secret" grep -Eq "$SECRET_LINE_RE" "$prod"
  check "it is not dev's" test "$(secret_of "$prod")" != "$(secret_of "$dev")"
  check "dev's file is unchanged" cmp "$CASE/dev-before" "$dev"
  for unit in emotiona emotiona-dev; do
    other=$([ "$unit" = emotiona ] && echo emotiona-dev || echo emotiona)
    check "$unit.service loads its own file, and only if it exists" grep -qxF "EnvironmentFile=-/etc/$unit/secrets.env" "$HERE/$unit.service"
    check "$unit.service names one secrets file" eq "$(grep -c 'secrets\.env' "$HERE/$unit.service")" 1
    check "$unit.service never names $other's settings" bash -c '! grep -q "/etc/$2/" "$1"' _ "$HERE/$unit.service" "$other"
  done
}

# Even a traced run shows no secret. The trace holds every argument the installer
# passes, so this covers process arguments too.
case_installer_never_shows_the_secret() {
  setup secrets-trace
  local file=$CASE/fake/etc/emotiona/secrets.env run
  prepare_secrets_installer
  sed -i '1a set -x' "$CASE/pkg/install.sh"
  for run in create keep repair; do
    if [ "$run" = repair ]; then chmod 0644 "$file"; fi
    run_fake_installer
    check "$run: the installer succeeds" test "$?" -eq 0
    check "$run: the trace covers the secrets step" grep -q '^+.*ensure_secrets_file' "$CASE/install.out"
    check "$run: the secret is not in the output or the trace" bash -c '! grep -qF "$1" "$2"' _ "$(secret_of "$file")" "$CASE/install.out"
    check "$run: the secret is in no other file" eq "$(grep -rlF "$(secret_of "$file")" "$CASE")" "$file"
  done
}

# A run killed at the worst moments: nothing half-written ever has the real name,
# and the next run cleans up and finishes.
case_installer_survives_a_kill() {
  setup secrets-kill
  local dir=$CASE/fake/etc/emotiona file=$CASE/fake/etc/emotiona/secrets.env when before
  for when in writing before-ln after-ln; do
    prepare_secrets_installer
    case $when in
      writing) printf '#!/usr/bin/env bash\nprintf " 01 02"\nkill -KILL "$(ps -o ppid= -p "$PPID")" "$PPID"\n' >"$CASE/bin/od" ;;
      before-ln) stub_secrets_ln 'kill -KILL "$PPID"; exit 1' ;;
      after-ln) stub_secrets_ln '/usr/bin/ln "$@"; kill -KILL "$PPID"; exit 1' ;;
    esac
    chmod +x "$CASE/bin"/*
    run_fake_installer 2>/dev/null
    check "$when: the killed run fails" test "$?" -ne 0
    check "$when: the kill left a temporary file, so this case tests the clean-up" test -n "$(secrets_leftovers "$dir")"
    before=""
    if [ "$when" = after-ln ]; then
      check "$when: the finished file is complete" grep -Eq "$SECRET_LINE_RE" "$file"
      before=$(secret_of "$file")
    else
      check "$when: there is no unfinished secrets file" test ! -e "$file"
    fi
    # The owner's own copy has a similar name and must survive.
    printf 'mine\n' >"$dir/secrets.env.backup"
    rm -f "$CASE/bin/od" "$CASE/bin/ln"
    run_fake_installer
    check "$when: the next run succeeds" test "$?" -eq 0
    check "$when: there is one complete secret" eq "$(grep -cE "$SECRET_LINE_RE" "$file")" 1
    check "$when: the leftover is gone and the owner's copy is not" eq "$(secrets_leftovers "$dir")" "$dir/secrets.env.backup"
    if [ -n "$before" ]; then check "$when: the secret is kept" eq "$(secret_of "$file")" "$before"; fi
  done
}

# Too few random bytes, or a file that turns up while the secret is made: an error,
# never a weak secret or an overwrite.
case_installer_never_writes_a_bad_secret() {
  setup secrets-bad
  local dir=$CASE/fake/etc/emotiona file=$CASE/fake/etc/emotiona/secrets.env od
  for od in 'exit 1' 'printf " 01 02"' 'printf "%064d" 0; exit 1' 'exit 0'; do
    prepare_secrets_installer
    printf '#!/usr/bin/env bash\n%s\n' "$od" >"$CASE/bin/od"
    chmod +x "$CASE/bin/od"
    run_fake_installer
    check "od '$od': the installer fails" test "$?" -eq 1
    check "od '$od': it says why" grep -q '^install.sh: cannot generate' "$CASE/install.out"
    check "od '$od': nothing is left" eq "$(find "$dir" -name '*secrets*')" ""
  done
  prepare_secrets_installer
  stub_secrets_ln 'echo theirs >"${!#}"'
  run_fake_installer
  check "a file that turns up meanwhile stops the installer" test "$?" -eq 1
  check "it keeps its content" eq "$(cat "$file")" theirs
  check "no temporary copy is left beside it" eq "$(secrets_leftovers "$dir")" ""
}

case_installers_at_once_make_one_secret() {
  setup secrets-race
  local dir=$CASE/etc n
  mkdir "$dir" "$CASE/slow"
  # Slow enough that every run would draw a secret if nothing kept them apart.
  printf '#!/usr/bin/env bash\necho drawn >>"%s"\nsleep 1\nexec /usr/bin/od "$@"\n' "$CASE/draws" >"$CASE/slow/od"
  chmod +x "$CASE/slow/od"
  for n in 1 2 3; do
    (
      PATH=$CASE/slow:$PATH
      # shellcheck source=deploy/vps/install.sh
      source "$INSTALL"
      ensure_secrets_file "$dir/secrets.env" "$(id -un):$(id -gn)"
    ) >"$CASE/race.$n" 2>&1 &
  done
  wait
  check "one run creates it and the others keep it" eq "$(cat "$CASE"/race.* | sort | tr '\n' '|')" \
    "$dir/secrets.env: created|$dir/secrets.env: unchanged|$dir/secrets.env: unchanged|"
  check "one secret was drawn" eq "$(wc -l <"$CASE/draws")" 1
  check "no temporary copy is left" eq "$(secrets_leftovers "$dir")" ""
}

# The installer never edits an existing file, not even to add a missing secret. It
# says so and finishes, because everything but connecting accounts works.
case_installer_notes_a_missing_secret() {
  setup secrets-none
  local file=$CASE/fake/etc/emotiona/secrets.env content good
  good=$(printf '%064d' 7)
  prepare_secrets_installer
  mkdir "${file%/*}"
  for content in '' 'OTHER=leave-me' '#EMOTIONA_KEY_ENCRYPTION_SECRET='"$good" 'EMOTIONA_KEY_ENCRYPTION_SECRET=' \
    "EMOTIONA_KEY_ENCRYPTION_SECRET=${good%0007}" "EMOTIONA_KEY_ENCRYPTION_SECRET=${good}00" \
    "EMOTIONA_KEY_ENCRYPTION_SECRET=$good"$'\n''EMOTIONA_KEY_ENCRYPTION_SECRET=oops'; do
    printf '%s' "$content" >"$file"
    cp "$file" "$CASE/before"
    chmod 0600 "$file"
    run_fake_installer
    check "'$content': the installer succeeds" test "$?" -eq 0
    check "'$content': the file is as it was" cmp "$CASE/before" "$file"
    check "'$content': the note names the file and the setting" \
      grep -q "^note: $file has no usable EMOTIONA_KEY_ENCRYPTION_SECRET" "$CASE/install.out"
    check "'$content': no value is shown" bash -c '! grep -Eq "leave-me|oops|0000000" "$1"' _ "$CASE/install.out"
  done
}

# A hand edit that the pre-flight would refuse is noted here, before the next deploy.
case_installer_notes_a_refused_line() {
  setup secrets-refused
  local file=$CASE/fake/etc/emotiona/secrets.env spec format
  prepare_secrets_installer
  run_fake_installer # creates the file as root's, so no note about its owner follows
  for spec in "${SECRETS_REFUSED[@]}"; do
    format=${spec#* }
    # shellcheck disable=SC2059
    printf "$format" >"$file"
    cp "$file" "$CASE/before"
    chmod 0600 "$file"
    run_fake_installer
    check "$format: the installer succeeds" test "$?" -eq 0
    check "$format: the file is as it was" cmp "$CASE/before" "$file"
    check "$format: one note names the line" eq "$(grep '^note:.*secrets' "$CASE/install.out" | cut -d';' -f1)" \
      "note: line ${spec%% *} of $file is not allowed, so the next activation will fail"
    check "$format: the text is not shown" bash -c '! grep -qa hush "$1"' _ "$CASE/install.out"
  done
  # The pre-flight applies the same rule: one function, copied word for word.
  check "both scripts hold the rule" grep -q '^bad_secrets_line()' "$INSTALL"
  check "the rule is the same in both scripts" diff \
    <(sed -n '/^bad_secrets_line()/,/^}/p' "$INSTALL") <(sed -n '/^bad_secrets_line()/,/^}/p' "$HERE/activate-release.sh")
}

# ---- pre-flight cases ---------------------------------------------------------

# A release that cannot start, or serves the wrong thing, fails the pre-flight:
# exit 1, nothing changed, and the previous release never stops serving.
case_preflight_failure_changes_nothing() {
  setup pfail
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0
  local n=2 spec mode reason
  for spec in bad-health:"did not report release" crash:"the release exited during pre-flight" \
    short-health:"did not report release" bad-index:"sign-in.html" serves-index:"sign-in.html"; do
    mode=${spec%%:*}
    reason=${spec#*:}
    build_release "$CASE/r$n.tgz" "$n" "$mode"
    capture_state
    # Short, so the modes that never get healthy do not wait long.
    EMOTIONA_PREFLIGHT_TIMEOUT=2
    run_activate "$(id_for "$n")" "$CASE/r$n.tgz"
    EMOTIONA_PREFLIGHT_TIMEOUT=6
    check "$mode: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$mode: one clear line" grep -q "^pre-flight of $(id_for "$n") failed: .*$reason.*; nothing changed$" <<<"$ERR"
    check "$mode: the log tail is shown" grep -qx -- '--- pre-flight log (last 20 lines) ---' <<<"$ERR"
    check "$mode: the log tail is closed" grep -qx -- '--- end of pre-flight log ---' <<<"$ERR"
    check "$mode: the failure line is the last one" grep -q "^pre-flight of $(id_for "$n") failed: .*; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
    check "$mode: no rollback talk" bash -c '! grep -q "rolling back\|rolled back" <<<"$1"' _ "$ERR"
    check "$mode: no result line on stdout" bash -c '! grep -q "^activated " <<<"$1"' _ "$OUT"
    check "$mode: dir was never installed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for "$n")"
    check_untouched "$(sha_for 1)"
    check "$mode: current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
    n=$((n + 1))
  done
  check "the pre-flight unit started for every attempt" eq "$(count_calls "start emotiona-preflight.service")" 6
}

case_preflight_failure_on_first_activation() {
  setup pfirst
  build_release "$CASE/r1.tgz" 1 crash
  capture_state
  EMOTIONA_PREFLIGHT_TIMEOUT=2
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "message" grep -q "^pre-flight of $(id_for 1) failed: .*; nothing changed$" <<<"$ERR"
  check "no current link" test ! -e "$EMOTIONA_ROOT/current" -a ! -L "$EMOTIONA_ROOT/current"
  check "the main service was not stopped" eq "$(count_calls stop)" 0
  check "the main service was not restarted" eq "$(count_calls restart)" 0
  check "no release dir" eq "$(release_dirs)" ""
  check_untouched
}

# A release that never reports healthy is cut off at the pre-flight deadline.
case_preflight_timeout() {
  setup ptimeout
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 late-health
  build_release "$CASE/r3.tgz" 3 hang
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_PREFLIGHT_TIMEOUT=2
  local n started elapsed
  for n in 2 3; do
    capture_state
    # Reports a wrong release for much longer than the pre-flight deadline.
    export STUB_LATE_SECONDS=30
    started=$SECONDS
    run_activate "$(id_for "$n")" "$CASE/r$n.tgz"
    elapsed=$((SECONDS - started))
    unset STUB_LATE_SECONDS
    check "release $n: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "release $n: the reason names the timeout" \
      grep -q "^pre-flight of $(id_for "$n") failed: .* within 2s; nothing changed$" <<<"$ERR"
    check "release $n: gave up near the deadline (took ${elapsed}s)" test "$elapsed" -lt 7
    check_untouched "$(sha_for 1)"
  done
}

# TERM or INT while the pre-flight waits: exit 143 or 130, and the cleanup still
# stops the side process.
case_preflight_signals_clean_up() {
  setup psignal
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 hang
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  EMOTIONA_PREFLIGHT_TIMEOUT=30
  local signal want
  for signal in TERM:143 INT:130; do
    want=${signal#*:}
    signal=${signal%%:*}
    rm -f "$STUB_STATE/preflight.pid"
    capture_state
    start_activate "$(id_for 2)" "$CASE/r2.tgz"
    for _ in $(seq 1 100); do
      [ -f "$STUB_STATE/preflight.pid" ] && break
      sleep 0.05
    done
    check "$signal: the pre-flight started" test -f "$STUB_STATE/preflight.pid"
    sleep 0.5
    kill -"$signal" "$ACT_PID" 2>/dev/null
    wait "$ACT_PID"
    RC=$?
    check "$signal: exit $want (got $RC: $(cat "$CASE/err2"))" eq "$RC" "$want"
    check_untouched "$(sha_for 1)"
  done
}

case_preflight_side_port_in_use() {
  setup pport
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  python3 -I -c 'import socket, sys, time
s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1])))
s.listen(5)
time.sleep(120)' "$EMOTIONA_PREFLIGHT_PORT" &
  echo $! >"$CASE/listener.pid"
  for _ in $(seq 1 100); do
    port_free "$EMOTIONA_PREFLIGHT_PORT" || break
    sleep 0.05
  done
  rm -f "$STUB_STATE/preflight-args"
  capture_state
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "the reason names the port" grep -q \
    "^pre-flight of $(id_for 2) failed: side port 127.0.0.1:$EMOTIONA_PREFLIGHT_PORT is already in use; nothing changed$" <<<"$ERR"
  check "systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
  check "no log tail without a started unit" bash -c '! grep -q "pre-flight log" <<<"$1"' _ "$ERR"
  check "the failure line is the last one" grep -q "; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
  check "no new pre-flight unit was started" eq "$(count_calls "start emotiona-preflight.service")" 1
  check "the listener is still alive" kill -0 "$(cat "$CASE/listener.pid")"
  check "the listener still holds the port" port_busy "$EMOTIONA_PREFLIGHT_PORT"
  kill "$(cat "$CASE/listener.pid")" 2>/dev/null
  wait "$(cat "$CASE/listener.pid")" 2>/dev/null
  rm -f "$CASE/listener.pid"
  check_untouched "$(sha_for 1)"
}

# A release that passes: the side process runs first and is gone before the switch.
case_preflight_pass_then_switch() {
  setup ppass
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  : >"$STUB_STATE/calls"
  rm -f "$STUB_STATE/preflight-args" "$STUB_STATE/preflight-env" "$STUB_STATE/live-env"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "result line unchanged" eq "$(tail -n1 <<<"$OUT")" \
    "activated $(id_for 2) release=$(sha_for 2) index-sha256=$(index_sha_of "$CASE/r2.tgz.d/web/sign-in.html")"
  check "the log says the pre-flight passed" grep -q \
    "^pre-flight of $(id_for 2) passed on 127.0.0.1:$EMOTIONA_PREFLIGHT_PORT$" <<<"$ERR"
  check "calls: pre-flight start, its stop, then the main restart" eq \
    "$(tr '\n' ',' <"$STUB_STATE/calls")" \
    "stop-preflight,reset-failed-preflight,start emotiona-preflight.service,stop-preflight,reset-failed,restart,"
  check "the pre-flight process was gone at the restart" test ! -e "$STUB_STATE/errors"
  check "no pre-flight process is left" preflight_dead
  check "side port is free" port_free "$EMOTIONA_PREFLIGHT_PORT"
  check "current is release 2" eq "$(current_target)" "releases/$(id_for 2)"
  check "main service serves release 2" eq "$(served_release)" "$(sha_for 2)"
  check "readiness published" eq "$(ready_marker)" "$(id_for 2)"
  check "no temp dirs left" no_dot_dirs

  local env=$STUB_STATE/preflight-env
  check "pre-flight ADDR is the side port" eq "$(grep '^ADDR=' "$env")" "ADDR=127.0.0.1:$EMOTIONA_PREFLIGHT_PORT"
  check "pre-flight STATIC_DIR is the staged web dir" grep -Eq "^STATIC_DIR=$EMOTIONA_ROOT/releases/\.staging\.[^/]+/web$" "$env"
  check "pre-flight RELEASE is the sha" eq "$(grep '^RELEASE=' "$env")" "RELEASE=$(sha_for 2)"
  check "pre-flight DATA_DIR comes from the env file" eq "$(grep '^DATA_DIR=' "$env")" "DATA_DIR=$CASE/data"
  check "the live service runs on the production address" eq "$(grep '^ADDR=' "$STUB_STATE/live-env")" "ADDR=127.0.0.1:$STUB_PORT"

  check "pre-flight runs without a secret when there is no secrets file" grep -qx 'SECRET=unset' "$env"

  local args=$STUB_STATE/preflight-args props
  props=$(preflight_props)
  check "argv names the unit" grep -qx -- '--unit=emotiona-preflight.service' "$args"
  check "argv is a one-off exec unit" grep -qx -- '--service-type=exec' "$args"
  check "argv runs as the service user" grep -qx 'User=emotiona' <<<"$props"
  check "argv runs as the service group" grep -qx "Group=$EMOTIONA_SERVICE_GROUP" <<<"$props"
  check "the environment files are the optional secrets, the settings and then the override" diff \
    <(printf 'EnvironmentFile=%s\n' "-$EMOTIONA_SECRETS_FILE" "$EMOTIONA_ENV_FILE" "$EMOTIONA_ROOT/releases/.incoming.X/preflight.env") \
    <(grep '^EnvironmentFile=' <<<"$props" | sed -E 's#/\.incoming\.[^/]+/#/.incoming.X/#')
  check "the runtime cap is the deadline plus the cleanup budget plus 60 s" \
    grep -qx "RuntimeMaxSec=$((6 + 55 + 60))" <<<"$props"
  check "the unit stop timeout matches the service" grep -qx 'TimeoutStopSec=20' <<<"$props"
  check "argv ends with -- and the staged binary" bash -c \
    '[ "$(tail -n2 "$1" | head -n1)" = -- ] && tail -n1 "$1" | grep -Eq "^$2/releases/\.staging\.[^/]+/bin/emotiona-api$"' _ "$args" "$EMOTIONA_ROOT"
}

# The pre-flight runs under the sandboxing of emotiona.service: every sandboxing
# line of the unit must be handed to systemd-run, and nothing else may be added.
case_preflight_sandbox_matches_unit() {
  setup psandbox "${1:-emotiona}"
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0
  local unit_lines props_lines unit_user unit
  unit=$HERE/$STUB_INSTANCE.service
  # In file order, no sorting: the properties must come in the unit's order.
  unit_lines=$(awk '/^\[/ { s = ($0 == "[Service]"); next } s && NF && !/^#/' "$unit" |
    grep -Ev '^(Type|User|Group|EnvironmentFile|ExecStart|Restart|RestartSec|TimeoutStopSec)=')
  props_lines=$(preflight_props | grep -Ev '^(User|Group|EnvironmentFile|RuntimeMaxSec|TimeoutStopSec|LogExtraFields)=')
  check "the unit file has sandboxing lines to compare" test "$(wc -l <<<"$unit_lines")" -ge 15
  check "the sandboxing handed to systemd-run equals the unit's, in order" diff <(printf '%s\n' "$unit_lines") <(printf '%s\n' "$props_lines")
  check "TimeoutStopSec equals the unit's" grep -qxF -- "$(grep '^TimeoutStopSec=' "$unit")" <<<"$(preflight_props)"
  check "the run tag is a LogExtraFields property with a 32-hex nonce" grep -Eqx 'LogExtraFields=EMOTIONA_PREFLIGHT_RUN=[0-9a-f]{32}' <<<"$(preflight_props)"
  check "it is the only extra property" eq "$(preflight_props | grep -c '^LogExtraFields=')" 1

  unit_user=$(grep '^User=' "$unit")
  check "the user handed to systemd-run is the unit's" grep -qxF -- "$unit_user" <<<"$(preflight_props)"
  check "the group handed to systemd-run is the configured one" grep -qxF -- "Group=$EMOTIONA_SERVICE_GROUP" <<<"$(preflight_props)"
  check "the pre-flight uses the selected instance's unit name" grep -qxF "start $STUB_INSTANCE-preflight.service" "$STUB_STATE/calls"
  check "the user and group come first" eq "$(preflight_props | head -n2 | tr '\n' ' ')" "$unit_user Group=$EMOTIONA_SERVICE_GROUP "
  # Pre-flight timeout 6, cleanup budget 25+5+5+5+5+5+5 = 55, margin 60.
  check "the exact runtime cap" grep -qx 'RuntimeMaxSec=121' <<<"$(preflight_props)"
}

case_dev_preflight_sandbox_matches_unit() { case_preflight_sandbox_matches_unit emotiona-dev; }

# With a secrets file, the pre-flight gets the secret and the settings still win.
case_preflight_loads_secrets() {
  setup psecrets "${1:-emotiona}"
  local secret
  secret=$(printf '%064x' 3735928559)
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 crash
  printf '# it'"'"'s a "note"\n\nEMOTIONA_LATER=http://100.64.0.1:8787/a?b=c#d\nEMOTIONA_KEY_ENCRYPTION_SECRET=%s\nEMOTIONA_DATA_DIR=/wrong\nEMOTIONA_RELEASE=wrong' \
    "$secret" >"$EMOTIONA_SECRETS_FILE"
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0
  check "the pre-flight has the secret" grep -qx "SECRET=$secret" "$STUB_STATE/preflight-env"
  check "the settings win over the secrets file" grep -qx "DATA_DIR=$CASE/data" "$STUB_STATE/preflight-env"
  check "the release wins over the secrets file" grep -qx "RELEASE=$(sha_for 1)" "$STUB_STATE/preflight-env"
  check "the secret is not in systemd-run's arguments" bash -c '! grep -qF "$1" "$2"' _ "$secret" "$STUB_STATE/preflight-args"
  check "the secret is not in the output" bash -c '! grep -qF "$1" <<<"$2"' _ "$secret" "$OUT$ERR"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "a crashing release fails (got $RC)" eq "$RC" 1
  check "the secret is not in the failure output either" bash -c '! grep -qF "$1" <<<"$2"' _ "$secret" "$OUT$ERR"
}

case_dev_preflight_loads_secrets() { case_preflight_loads_secrets emotiona-dev; }

# systemd can log the text of a file it cannot use, and a failed pre-flight prints
# that log into CI's public output. So such a file is refused before systemd reads it.
case_preflight_refuses_unreadable_secrets() {
  setup pbadsecrets
  local spec format
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0
  rm -f "$STUB_STATE/preflight-args"
  capture_state
  for spec in "${SECRETS_REFUSED[@]}"; do
    format=${spec#* }
    # shellcheck disable=SC2059
    printf "$format" >"$EMOTIONA_SECRETS_FILE"
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    check "$format: exit 1 (got $RC)" eq "$RC" 1
    check "$format: the reason names the line and the fix" grep -Eq \
      "^pre-flight of $(id_for 2) failed: line ${spec%% *} of $EMOTIONA_SECRETS_FILE is not allowed; use NAME=value .*; nothing changed$" <<<"$ERR"
    check "$format: the text is not shown" bash -c '! grep -qa hush <<<"$1"' _ "$OUT$ERR"
    check "$format: systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
  done
  check_untouched "$(sha_for 1)"
  chmod 0000 "$EMOTIONA_SECRETS_FILE"
  capture_state
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "a file that cannot be checked: exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "a file that cannot be checked: the reason says so" grep -qF "failed: could not read $EMOTIONA_SECRETS_FILE; nothing changed" <<<"$ERR"
  check_untouched "$(sha_for 1)"
  for spec in link directory fifo; do
    rm -rf "$EMOTIONA_SECRETS_FILE"
    case $spec in
      link) ln -s "$CASE/env" "$EMOTIONA_SECRETS_FILE" ;;
      directory) mkdir "$EMOTIONA_SECRETS_FILE" ;;
      fifo) mkfifo "$EMOTIONA_SECRETS_FILE" ;;
    esac
    capture_state
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    check "$spec: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$spec: the reason names the path" grep -qF "failed: $EMOTIONA_SECRETS_FILE is not a regular file; nothing changed" <<<"$ERR"
    check_untouched "$(sha_for 1)"
  done
}

# Re-activating the running release re-checks it; it has no use for a pre-flight.
case_reactivate_current_runs_no_preflight() {
  setup pagain
  build_release "$CASE/r1.tgz" 1 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0
  rm -f "$STUB_STATE/preflight-args"
  : >"$STUB_STATE/calls"
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
  check "no systemctl call at all, so no restart either" eq "$(cat "$STUB_STATE/calls")" ""
  check "no pre-flight message" bash -c '! grep -q "pre-flight" <<<"$1"' _ "$ERR"
}

# A release that dies during the pre-flight fails at once, not at the deadline,
# and the end of its log is shown above the one-line verdict.
case_preflight_crash_fails_fast() {
  setup pcrash
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 crash
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  capture_state
  local started=$SECONDS elapsed
  # EMOTIONA_PREFLIGHT_TIMEOUT stays 6.
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  elapsed=$((SECONDS - started))
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "failed well before the 6 s deadline (took ${elapsed}s)" test "$elapsed" -lt 3
  check "the reason says the release exited" grep -q \
    "^pre-flight of $(id_for 2) failed: the release exited during pre-flight; nothing changed$" <<<"$ERR"
  check "the log tail has the delimiters" grep -qx -- '--- pre-flight log (last 20 lines) ---' <<<"$ERR"
  check "the log tail has the binary's own line" grep -qx 'stub-binary: cannot start, giving up' <<<"$ERR"
  check "the log tail ends before the verdict" eq "$(tail -n2 <<<"$ERR" | head -n1)" '--- end of pre-flight log ---'
  check "the verdict is the last line" grep -q "^pre-flight of $(id_for 2) failed: .*; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
  check "the log is synced, then fetched by run nonce, capped at 20 lines" eq "$(tr '\n' ' ' <"$STUB_STATE/journalctl-args")" \
    "EMOTIONA_PREFLIGHT_RUN=$(cat "$STUB_STATE/preflight-nonce") -n 20 --no-pager -o cat "
  check "the journal was synced first" test -f "$STUB_STATE/journalctl-sync"
  check "the nonce is 32 hex digits" grep -Eqx '[0-9a-f]{32}' "$STUB_STATE/preflight-nonce"
  check "the harmless unloaded-unit errors are not shown" bash -c '! grep -q "not loaded" <<<"$1"' _ "$ERR"
  check_untouched "$(sha_for 1)"
}

# A leftover failed or inactive unit is cleared and the activation goes on.
case_preflight_clears_leftover_unit() {
  setup pleft
  build_release "$CASE/r1.tgz" 1 ok
  touch "$STUB_STATE/preflight-failed"
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  check "exit 0 (got $RC: $ERR)" eq "$RC" 0
  check "the leftover was reset" test ! -e "$STUB_STATE/preflight-failed"
  check "it was stopped and reset before the start" eq "$(head -n3 "$STUB_STATE/calls" | tr '\n' ',')" \
    "stop-preflight,reset-failed-preflight,start emotiona-preflight.service,"
  check "release 1 is current" eq "$(current_target)" "releases/$(id_for 1)"
  check "no pre-flight process is left" preflight_dead
}

# A leftover unit that is really running is left alone and the activation stops.
case_preflight_refuses_running_leftover() {
  setup prunning
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  rm -f "$STUB_STATE/preflight-args"
  : >"$STUB_STATE/calls"
  touch "$STUB_STATE/preflight-active"
  capture_state
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "the reason names the running unit" grep -q \
    "^pre-flight of $(id_for 2) failed: a pre-flight unit emotiona-preflight.service is already running; nothing changed$" <<<"$ERR"
  check "systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
  check "the leftover was not stopped or reset" eq "$(cat "$STUB_STATE/calls")" ""
  check "no log tail without a started unit" bash -c '! grep -q "pre-flight log" <<<"$1"' _ "$ERR"
  check "the failure line is the last one" grep -q "; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
  check_untouched "$(sha_for 1)"
}

# A leftover unit is only cleared when is-active says exactly inactive or failed.
# Anything else, including a failed query, is refused and nothing is stopped.
case_preflight_unconfirmed_leftover_states() {
  setup pstates
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local state
  for state in activating deactivating reloading weird query-error; do
    rm -f "$STUB_STATE/preflight-active" "$STUB_STATE/preflight-query-error" "$STUB_STATE/preflight-args"
    : >"$STUB_STATE/calls"
    if [ "$state" = query-error ]; then
      touch "$STUB_STATE/preflight-query-error"
    else
      printf '%s' "$state" >"$STUB_STATE/preflight-active"
    fi
    capture_state
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    check "$state: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$state: reason" grep -Eq \
      "^pre-flight of $(id_for 2) failed: (a pre-flight unit .* is already running|could not tell whether .*); nothing changed$" <<<"$ERR"
    check "$state: nothing was stopped, killed or reset" eq "$(cat "$STUB_STATE/calls")" ""
    check "$state: systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
    check "$state: no log block" bash -c '! grep -q "pre-flight log" <<<"$1"' _ "$ERR"
    check_untouched "$(sha_for 1)"
  done
}

# systemd-run failing, for example because someone else owns the unit name, never
# makes the activation stop that unit.
case_preflight_start_collision_stops_nothing() {
  setup pcollide
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  : >"$STUB_STATE/calls"
  touch "$STUB_STATE/systemd-run-collision"
  capture_state
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "the reason is the failed start" grep -q \
    "^pre-flight of $(id_for 2) failed: could not start the pre-flight unit emotiona-preflight.service; nothing changed$" <<<"$ERR"
  check "systemd-run was tried" test -f "$STUB_STATE/preflight-args"
  check "no stop or kill followed the failed start" eq "$(tr '\n' ',' <"$STUB_STATE/calls")" \
    "stop-preflight,reset-failed-preflight,"
  check "the other owner's process is still alive" kill -0 "$(cat "$STUB_STATE/preflight.pid")"
  check "journalctl was never asked about someone else's unit" test ! -e "$STUB_STATE/journalctl-args"
  check "no log block" bash -c '! grep -q -- "--- pre-flight log" <<<"$1"' _ "$ERR"
  check "the failure line is the last one" grep -q "; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
  kill_preflight_process
  check_untouched "$(sha_for 1)"
}

# Stop does nothing, so the cleanup escalates to SIGKILL on its own unit.
case_preflight_cleanup_escalates() {
  setup pescalate
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  build_release "$CASE/r3.tgz" 3 bad-index
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  touch "$STUB_STATE/preflight-stop-fails"
  : >"$STUB_STATE/calls"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "after a pass, the escalation lets the switch go ahead (got $RC: $ERR)" eq "$RC" 0
  check "calls: stop, SIGKILL, then the switch" eq "$(tr '\n' ',' <"$STUB_STATE/calls")" \
    "stop-preflight,reset-failed-preflight,start emotiona-preflight.service,stop-preflight,kill-preflight,reset-failed,restart,"
  check "the pre-flight process was gone at the restart" test ! -e "$STUB_STATE/errors"
  check "the pre-flight process is gone" preflight_dead
  check "release 2 is current" eq "$(current_target)" "releases/$(id_for 2)"

  : >"$STUB_STATE/calls"
  capture_state
  run_activate "$(id_for 3)" "$CASE/r3.tgz"
  check "after a failure, the escalation still cleans up (got $RC: $ERR)" eq "$RC" 1
  check "the SIGKILL ran once" eq "$(count_calls kill-preflight)" 1
  check "the verdict is the last line" grep -q "^pre-flight of $(id_for 3) failed: .*; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
  check_untouched "$(sha_for 2)"
}

# Neither stop nor SIGKILL works: say so, never switch, never retry forever.
case_preflight_cleanup_failure_never_switches() {
  setup pstuck
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  build_release "$CASE/r3.tgz" 3 hang
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local n
  for n in 2 3; do
    touch "$STUB_STATE/preflight-stop-fails" "$STUB_STATE/preflight-kill-fails"
    : >"$STUB_STATE/calls"
    capture_state
    EMOTIONA_PREFLIGHT_TIMEOUT=1
    run_activate "$(id_for "$n")" "$CASE/r$n.tgz"
    EMOTIONA_PREFLIGHT_TIMEOUT=6
    check "release $n: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "release $n: the cleanup failure is logged" grep -qx \
      "pre-flight cleanup failed: emotiona-preflight.service is still running" <<<"$ERR"
    check "release $n: logged once" eq "$(grep -c '^pre-flight cleanup failed' <<<"$ERR")" 1
    check "release $n: the verdict is the last line" grep -q \
      "^pre-flight of $(id_for "$n") failed: .*; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
    check "release $n: stop, SIGKILL and stop again, once" eq "$(tr '\n' ',' <"$STUB_STATE/calls")" \
      "stop-preflight,reset-failed-preflight,start emotiona-preflight.service,stop-preflight,kill-preflight,stop-preflight,"
    check "release $n: the stuck process is still there" preflight_alive
    check "release $n: no switch" eq "$(snapshot)" "$BEFORE_SNAPSHOT"
    check "release $n: readiness unchanged" eq "$(ready_marker)" "$BEFORE_READY"
    check "release $n: no main service call" eq "$(main_calls)" "$BEFORE_CALLS"
    check "release $n: main service still serves release 1" eq "$(served_release)" "$(sha_for 1)"
    check "release $n: no temp dirs left" no_dot_dirs
    check "release $n: lock is free" flock -n "$EMOTIONA_LOCK_FILE" true
    kill_preflight_process
    rm -f "$STUB_STATE/preflight-stop-fails" "$STUB_STATE/preflight-kill-fails"
  done
}

# One deadline covers the whole pre-flight, whatever the release does.
case_preflight_has_one_deadline() {
  setup pdeadline
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 hang
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  capture_state
  EMOTIONA_PREFLIGHT_TIMEOUT=1
  local started=$SECONDS elapsed
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  elapsed=$((SECONDS - started))
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "the reason names the 1 s deadline" grep -q "within 1s; nothing changed$" <<<"$ERR"
  check "it took about the deadline plus the cleanup (took ${elapsed}s)" test "$elapsed" -lt 4
  check_untouched "$(sha_for 1)"
}

# A failing sha256sum is a pre-flight failure, never a match.
case_preflight_hash_failures() {
  setup phash
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local spec name pattern reason
  for spec in 'served:*/served-signed-out.html:could not hash the served' \
    'signin:*/.staging.*/web/sign-in.html:could not hash the release' \
    'garbage:*/served-signed-out.html:could not hash the served'; do
    name=${spec%%:*}
    pattern=${spec#*:}
    reason=${pattern#*:}
    pattern=${pattern%%:*}
    rm -f "$STUB_STATE/sha-matches"
    capture_state
    export STUB_FAIL_SHA256=$pattern
    # A sha256sum that exits 0 but prints no digest must not count either.
    if [ "$name" = garbage ]; then export STUB_SHA256_GARBAGE=1; fi
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    unset STUB_FAIL_SHA256 STUB_SHA256_GARBAGE
    check "$name: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$name: reason" grep -q "^pre-flight of $(id_for 2) failed: $reason.*; nothing changed$" <<<"$ERR"
    check_untouched "$(sha_for 1)"
  done
}

# After the switch a failing sha256sum means a rollback, never a success.
case_hash_failure_after_switch_rolls_back() {
  setup phashlive
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local spec name pattern only reason
  for spec in "release:*/releases/$(id_for 2)/web/sign-in.html::could not hash the release" \
    "served:*/served-signed-out.html:2:could not hash the served"; do
    name=${spec%%:*}
    spec=${spec#*:}
    pattern=${spec%%:*}
    spec=${spec#*:}
    only=${spec%%:*}
    reason=${spec#*:}
    rm -f "$STUB_STATE/sha-matches"
    export STUB_FAIL_SHA256=$pattern STUB_FAIL_SHA256_ONLY=$only
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    unset STUB_FAIL_SHA256 STUB_FAIL_SHA256_ONLY
    check "$name: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$name: the pre-flight passed" grep -q "^pre-flight of $(id_for 2) passed" <<<"$ERR"
    check "$name: the reason is the hashing failure" grep -q "$reason" <<<"$ERR"
    check "$name: rolled back" grep -q "rolled back to $(id_for 1)" <<<"$ERR"
    check "$name: current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
    check "$name: release 1 is served" eq "$(served_release)" "$(sha_for 1)"
    check "$name: readiness is release 1" eq "$(ready_marker)" "$(id_for 1)"
    check "$name: failed dir removed" test ! -e "$EMOTIONA_ROOT/releases/$(id_for 2)"
  done
}

# If the listener check itself fails, the pre-flight fails closed.
case_preflight_side_port_check_fails_closed() {
  setup pss
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  rm -f "$STUB_STATE/preflight-args"
  capture_state
  export EMOTIONA_SS=$STUB_SS_FAIL
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "exit 1 (got $RC: $ERR)" eq "$RC" 1
  check "the reason" grep -q \
    "^pre-flight of $(id_for 2) failed: could not check side port 127.0.0.1:$EMOTIONA_PREFLIGHT_PORT; nothing changed$" <<<"$ERR"
  check "systemd-run never ran" test ! -e "$STUB_STATE/preflight-args"
  check "no log block" bash -c '! grep -q "pre-flight log" <<<"$1"' _ "$ERR"
  check_untouched "$(sha_for 1)"
}

# The journal is read by run nonce: an earlier failed run's lines never show,
# and the tail is capped at 20 lines.
case_preflight_journal_is_per_run() {
  setup pjournal
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 crash
  build_release "$CASE/r3.tgz" 3 chatty-crash
  build_release "$CASE/r4.tgz" 4 crash
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  run_activate "$(id_for 2)" "$CASE/r2.tgz"
  check "the first failure shows its own line" grep -qx 'stub-binary: cannot start, giving up' <<<"$ERR"

  run_activate "$(id_for 3)" "$CASE/r3.tgz"
  check "the second failure exits 1" eq "$RC" 1
  check "an earlier run's line is not shown" bash -c '! grep -q "cannot start" <<<"$1"' _ "$ERR"
  check "the tail is capped at 20 lines" eq "$(grep -c '^stub-log line' <<<"$ERR")" 20
  check "it is the last 20: line 30 is there" grep -qx 'stub-log line 30' <<<"$ERR"
  check "it is the last 20: line 11 is there" grep -qx 'stub-log line 11' <<<"$ERR"
  check "it is the last 20: line 10 is not" bash -c '! grep -qx "stub-log line 10" <<<"$1"' _ "$ERR"
  check "journalctl asked for this run" eq "$(sed -n 1p "$STUB_STATE/journalctl-args")" \
    "EMOTIONA_PREFLIGHT_RUN=$(cat "$STUB_STATE/preflight-nonce")"
  check "every run has its own nonce" eq "$(cat "$STUB_STATE"/journal-* | grep -c 'giving up\|stub-log line 30')" 2
  check "journalctl was not scoped by time" bash -c '! grep -q -- "--since" "$1"' _ "$STUB_STATE/journalctl-args"

  # No run nonce: fail closed, before anything is started.
  rm -f "$STUB_STATE/journalctl-args" "$STUB_STATE/preflight-args"
  export STUB_FAIL_OD=1
  run_activate "$(id_for 4)" "$CASE/r4.tgz"
  unset STUB_FAIL_OD
  check "without a nonce the pre-flight fails" eq "$RC" 1
  check "and says why" grep -q "^pre-flight of $(id_for 4) failed: could not generate a run id for the pre-flight log; nothing changed$" <<<"$ERR"
  check "and starts nothing" test ! -e "$STUB_STATE/preflight-args"
  check "and prints no block" bash -c '! grep -q -- "--- pre-flight log" <<<"$1"' _ "$ERR"
  check "and never calls journalctl" test ! -e "$STUB_STATE/journalctl-args"
}

# A systemd-run that timeout kills may already have created the unit: the unit
# is then ours to stop. If it was not created, nothing is stopped.
case_preflight_start_timeout_cleans_up() {
  setup pstart
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  run_activate "$(id_for 1)" "$CASE/r1.tgz"
  local marker
  for marker in systemd-run-hang systemd-run-hang-early; do
    rm -f "$STUB_STATE"/systemd-run-hang*
    touch "$STUB_STATE/$marker"
    : >"$STUB_STATE/calls"
    capture_state
    EMOTIONA_PREFLIGHT_TIMEOUT=1
    run_activate "$(id_for 2)" "$CASE/r2.tgz"
    EMOTIONA_PREFLIGHT_TIMEOUT=6
    check "$marker: exit 1 (got $RC: $ERR)" eq "$RC" 1
    check "$marker: the reason says the start timed out" grep -q \
      "^pre-flight of $(id_for 2) failed: could not start the pre-flight unit emotiona-preflight.service (systemd-run timed out); nothing changed$" <<<"$ERR"
    check "$marker: the verdict is the last line" grep -q "; nothing changed$" <<<"$(tail -n1 <<<"$ERR")"
    if [ "$marker" = systemd-run-hang ]; then
      check "$marker: the unit that was created is stopped" eq "$(tr '\n' ',' <"$STUB_STATE/calls")" \
        "stop-preflight,reset-failed-preflight,start emotiona-preflight.service,stop-preflight,"
      check "$marker: its log tail is shown" grep -qx -- '--- pre-flight log (last 20 lines) ---' <<<"$ERR"
    else
      check "$marker: a unit that was never created is not stopped" eq "$(tr '\n' ',' <"$STUB_STATE/calls")" \
        "stop-preflight,reset-failed-preflight,"
    fi
    check_untouched "$(sha_for 1)"
  done
}

# ---- server-side ordering guard -----------------------------------------------

case_ordering_guard_refuses_older_and_preserves_on_failure() {
  setup orderguard
  printf 'aaaa  activate-release.sh\n' >"$EMOTIONA_MANIFEST"
  local want_helper
  want_helper="helper deploy-vps sha256=$(sha256sum "$EMOTIONA_MANIFEST" | cut -d' ' -f1)"

  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  build_release "$CASE/r3.tgz" 3 ok
  build_release "$CASE/r4.tgz" 4 crash
  build_release "$CASE/r5.tgz" 5 bad-health-live

  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10
  check "release 1 activates at order 10 (got $RC: $ERR)" eq "$RC" 0
  check "active-order recorded for release 1" eq "$(active_order_file)" "10 $(sha_for 1)"
  check "active-order mode 644" eq "$(stat -c %a "$EMOTIONA_ROOT/active-order")" 644

  # Same commit at the same order with a new artifact ID is allowed (rerun of release/deploy).
  run_activate "$(sha_for 1)-9999" "$CASE/r1.tgz" order=10
  check "same commit at same order activates (got $RC: $ERR)" eq "$RC" 0
  check "active-order stays at order 10 for release 1" eq "$(active_order_file)" "10 $(sha_for 1)"

  # Newer release advances active-order.
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  check "release 2 activates at order 20 (got $RC: $ERR)" eq "$RC" 0
  check "active-order advances to release 2" eq "$(active_order_file)" "20 $(sha_for 2)"

  # Older release is refused with exit 66 before pre-flight or restart.
  capture_state
  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10
  check "older release exits 66 (got $RC: $ERR)" eq "$RC" 66
  check "older release prints helper line" eq "$(head -n1 <<<"$OUT")" "$want_helper"
  check "older release prints no activated line" bash -c '! grep -q "^activated " <<<"$1"' _ "$OUT"
  check "older release explains why" grep -q "is older than active release $(sha_for 2) (order 20)" <<<"$ERR"
  check "active-order unchanged after refusal" eq "$(active_order_file)" "20 $(sha_for 2)"
  check_untouched "$(sha_for 2)"

  # Different commit at the same order is refused with exit 67.
  capture_state
  run_activate "$(id_for 3)" "$CASE/r3.tgz" order=20
  check "different commit at same order exits 67 (got $RC: $ERR)" eq "$RC" 67
  check "same-order conflict explains why" grep -q "conflicts with active release $(sha_for 2) at the same order (20)" <<<"$ERR"
  check "active-order unchanged after conflict" eq "$(active_order_file)" "20 $(sha_for 2)"
  check_untouched "$(sha_for 2)"

  # Rechecking the current release initializes active-order when missing, and
  # fails cleanly (clearing readiness) if publishing active-order fails.
  rm -f "$EMOTIONA_ROOT/active-order"
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  check "recheck initializes missing active-order (got $RC: $ERR)" eq "$RC" 0
  check "active-order written by recheck" eq "$(active_order_file)" "20 $(sha_for 2)"

  export STUB_FAIL_ORDER_PUBLISH=true
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  unset STUB_FAIL_ORDER_PUBLISH
  check "recheck active-order publish failure exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "recheck active-order publish failure clears readiness" test ! -e "$EMOTIONA_ROOT/ready-release"
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  check "subsequent recheck restores readiness (got $RC: $ERR)" eq "$RC" 0
  check "readiness restored" eq "$(ready_marker)" "$(id_for 2)"

  # Failed pre-flight never advances active-order.
  capture_state
  run_activate "$(id_for 4)" "$CASE/r4.tgz" order=30
  check "failed pre-flight exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "active-order unchanged after failed pre-flight" eq "$(active_order_file)" "20 $(sha_for 2)"
  check_untouched "$(sha_for 2)"

  # Failed live health + automatic rollback never advances active-order.
  EMOTIONA_HEALTH_TIMEOUT=2
  run_activate "$(id_for 5)" "$CASE/r5.tgz" order=30
  EMOTIONA_HEALTH_TIMEOUT=6
  check "rolled-back release exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "current is back on release 2" eq "$(current_target)" "releases/$(id_for 2)"
  check "active-order unchanged after rollback" eq "$(active_order_file)" "20 $(sha_for 2)"

  # Failed publish of active-order rolls back and clears readiness for the failed release.
  export STUB_FAIL_ORDER_PUBLISH=true
  run_activate "$(id_for 3)" "$CASE/r3.tgz" order=30
  unset STUB_FAIL_ORDER_PUBLISH
  check "active-order publish failure exits 1 (got $RC: $ERR)" eq "$RC" 1
  check "active-order publish failure names active order" grep -q "could not publish the active order" <<<"$ERR"
  check "current rolled back to release 2" eq "$(current_target)" "releases/$(id_for 2)"
  check "readiness restored to release 2" eq "$(ready_marker)" "$(id_for 2)"
  check "active-order stayed at release 2" eq "$(active_order_file)" "20 $(sha_for 2)"
  check "no temp active-order files left" test -z "$(find "$EMOTIONA_ROOT" -maxdepth 1 -name '.active-order.*' -print)"
}

# The core failure mode behind Slice 10: SSH drops (closed stdout / SIGHUP)
# during a good activation before CI reads the result line. The server still
# finishes activating and records active-order, so an older queued run is
# refused with exit 66.
case_ordering_guard_after_closed_output_on_good_activation() {
  setup orderdrop
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok

  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0

  # Stdout and stderr go to a pipe whose reader exits immediately (simulating SSH drop).
  bash "$ACTIVATE" "$(id_for 2)" order=20 <"$CASE/r2.tgz" 2>&1 | true
  RC=${PIPESTATUS[0]}
  check "good activation succeeds despite closed output (got $RC)" eq "$RC" 0
  check "current switched to release 2" eq "$(current_target)" "releases/$(id_for 2)"
  check "active-order recorded release 2" eq "$(active_order_file)" "20 $(sha_for 2)"
  check "readiness recorded release 2" eq "$(ready_marker)" "$(id_for 2)"

  # An older queued run now connects and is refused with exit 66.
  capture_state
  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10
  check "older queued run refused with 66 after dropped activation (got $RC: $ERR)" eq "$RC" 66
  check_untouched "$(sha_for 2)"
}

case_ordering_guard_force_override() {
  setup orderforce
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok
  build_release "$CASE/r3.tgz" 3 ok
  build_release "$CASE/r4.tgz" 4 ok
  build_release "$CASE/r5.tgz" 5 ok

  # Plain force works even with no active-order file yet (leaves it absent).
  run_activate "$(id_for 1)" "$CASE/r1.tgz" force
  check "plain force on fresh server exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "plain force on fresh server creates no active-order" test ! -e "$EMOTIONA_ROOT/active-order"

  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  check "release 2 activates at order 20 (got $RC: $ERR)" eq "$RC" 0
  check "active-order is 20" eq "$(active_order_file)" "20 $(sha_for 2)"

  # Plain force rolls back to release 1 while preserving the floor at 20.
  run_activate "$(id_for 1)" "$CASE/r1.tgz" force
  check "force rollback exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "current is release 1" eq "$(current_target)" "releases/$(id_for 1)"
  check "stub serves release 1" eq "$(served_release)" "$(sha_for 1)"
  check "plain force preserves existing active-order floor" eq "$(active_order_file)" "20 $(sha_for 2)"

  # A stale queued CI run (order 15) is still blocked by the preserved floor.
  capture_state
  run_activate "$(id_for 3)" "$CASE/r3.tgz" order=15
  check "stale run after plain force still exits 66 (got $RC: $ERR)" eq "$RC" 66
  check_untouched "$(sha_for 1)"

  # A retry of the rolled-back bad commit (order 20, same SHA as floor, but
  # current is release 1) is ALSO refused with exit 66.
  capture_state
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
  check "retry of manually rolled-back commit exits 66 (got $RC: $ERR)" eq "$RC" 66
  check "message mentions current release mismatch" grep -q "matches recorded floor $(sha_for 2), but current release is $(sha_for 1)" <<<"$ERR"
  check_untouched "$(sha_for 1)"

  # A newer forward commit (order 21) deploys past the floor.
  run_activate "$(id_for 4)" "$CASE/r4.tgz" order=21
  check "newer commit after force rollback activates (got $RC: $ERR)" eq "$RC" 0
  check "active-order updated to 21" eq "$(active_order_file)" "21 $(sha_for 4)"

  # Explicit order=<n> force lowers the floor to 10.
  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10 force
  check "order+force rollback exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "active-order lowered to 10" eq "$(active_order_file)" "10 $(sha_for 1)"

  # Order 9 is now refused, while order 11 succeeds.
  capture_state
  run_activate "$(id_for 5)" "$CASE/r5.tgz" order=9
  check "order 9 refused after lowering floor to 10 (got $RC: $ERR)" eq "$RC" 66
  check_untouched "$(sha_for 1)"

  run_activate "$(id_for 3)" "$CASE/r3.tgz" order=11
  check "order 11 succeeds after lowering floor to 10 (got $RC: $ERR)" eq "$RC" 0
  check "active-order updated to 11" eq "$(active_order_file)" "11 $(sha_for 3)"
}

case_ordering_guard_corrupt_state_fails_closed() {
  setup ordercorrupt
  build_release "$CASE/r1.tgz" 1 ok
  build_release "$CASE/r2.tgz" 2 ok

  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=10
  check "release 1 activates (got $RC: $ERR)" eq "$RC" 0

  # Malformed content fails closed without force.
  local bad_content
  for bad_content in "garbage" "010 $(sha_for 1)" $'10 '"$(sha_for 1)"$'\nextra' ""; do
    printf '%s\n' "$bad_content" >"$EMOTIONA_ROOT/active-order"
    capture_state
    run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20
    check "corrupt active-order ('$bad_content') exits 1 (got $RC: $ERR)" eq "$RC" 1
    check "corrupt active-order explains refusal" grep -q "is corrupt; refusing activation without force" <<<"$ERR"
    check_untouched "$(sha_for 1)"
  done

  # Plain force succeeds on a corrupt active-order with a warning, leaving it corrupt until order=<n> force.
  printf 'garbage\n' >"$EMOTIONA_ROOT/active-order"
  run_activate "$(id_for 2)" "$CASE/r2.tgz" force
  check "plain force on corrupt active-order exits 0 (got $RC: $ERR)" eq "$RC" 0
  check "plain force warns about repair" grep -q "pass order=<n> force to repair it" <<<"$ERR"
  check "corrupt file still present after plain force" eq "$(active_order_file)" "garbage"

  # order=<n> force repairs a corrupt active-order file.
  run_activate "$(id_for 2)" "$CASE/r2.tgz" order=20 force
  check "order+force repairs corrupt active-order (got $RC: $ERR)" eq "$RC" 0
  check "repaired active-order holds 20" eq "$(active_order_file)" "20 $(sha_for 2)"

  # Symlink at active-order is always refused, even with force.
  printf 'victim\n' >"$CASE/victim"
  rm -f "$EMOTIONA_ROOT/active-order"
  ln -s "$CASE/victim" "$EMOTIONA_ROOT/active-order"
  capture_state
  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=30 force
  check "symlink active-order refused even with force (got $RC: $ERR)" eq "$RC" 1
  check "symlink target untouched" eq "$(cat "$CASE/victim")" "victim"
  check_untouched "$(sha_for 2)"

  # Directory at active-order is always refused, even with force.
  rm -f "$EMOTIONA_ROOT/active-order"
  mkdir "$EMOTIONA_ROOT/active-order"
  capture_state
  run_activate "$(id_for 1)" "$CASE/r1.tgz" order=30 force
  check "directory active-order refused even with force (got $RC: $ERR)" eq "$RC" 1
  check "directory still exists" test -d "$EMOTIONA_ROOT/active-order"
  check_untouched "$(sha_for 2)"
}

CASES=(
  case_installer_shared_swap
  case_installer_dev
  case_installer_manifest_is_last
  case_installer_refuses_odd_destinations
  case_installer_creates_secrets_file
  case_installer_keeps_secrets_file
  case_installer_repairs_secrets_permissions
  case_installer_refuses_odd_secrets_path
  case_installer_separates_secrets
  case_installer_never_shows_the_secret
  case_installer_survives_a_kill
  case_installer_never_writes_a_bad_secret
  case_installers_at_once_make_one_secret
  case_installer_notes_a_missing_secret
  case_installer_notes_a_refused_line
  case_install_file_uses_no_target_directory
  case_install_helpers_fail_loudly
  case_install_manifest
  case_helper_version_line
  case_first_activation
  case_second_release_and_bad_health
  case_crashing_release_rolls_back
  case_index_mismatch_rolls_back
  case_signed_out_index_rolls_back
  case_release_sha_mismatch
  case_unsafe_archives
  case_bad_arguments
  case_pruning
  case_lock_contention
  case_reactivate_current
  case_marker_publish_failure
  case_swap_failure_restores_readiness
  case_closed_output_still_rolls_back
  case_first_activation_fails
  case_deploy_command
  case_dev_deploy_command
  case_health_deadline_is_hard
  case_signals_after_swap_still_roll_back
  case_term_before_swap_changes_nothing
  case_install_helpers_refuse_symlinks
  case_preflight_failure_changes_nothing
  case_preflight_failure_on_first_activation
  case_preflight_timeout
  case_preflight_signals_clean_up
  case_preflight_side_port_in_use
  case_preflight_pass_then_switch
  case_preflight_sandbox_matches_unit
  case_dev_preflight_sandbox_matches_unit
  case_preflight_loads_secrets
  case_dev_preflight_loads_secrets
  case_preflight_refuses_unreadable_secrets
  case_reactivate_current_runs_no_preflight
  case_preflight_crash_fails_fast
  case_preflight_clears_leftover_unit
  case_preflight_refuses_running_leftover
  case_preflight_unconfirmed_leftover_states
  case_preflight_start_collision_stops_nothing
  case_preflight_start_timeout_cleans_up
  case_preflight_cleanup_escalates
  case_preflight_cleanup_failure_never_switches
  case_preflight_has_one_deadline
  case_preflight_hash_failures
  case_hash_failure_after_switch_rolls_back
  case_preflight_side_port_check_fails_closed
  case_preflight_journal_is_per_run
  case_ordering_guard_refuses_older_and_preserves_on_failure
  case_ordering_guard_after_closed_output_on_good_activation
  case_ordering_guard_force_override
  case_ordering_guard_corrupt_state_fails_closed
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

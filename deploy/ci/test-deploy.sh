#!/usr/bin/env bash
# Tests for deploy.sh, the script the CI deploy job runs.
#
# Needs only bash, coreutils, gzip and GNU tar. Stub gh, ssh and curl programs stand
# in for GitHub, the VPS and the public site, so nothing here touches a network.
#
# The bash -c snippets take their values as positional arguments, so their
# single-quoted "$1" is meant to expand in the child shell, not here.
# shellcheck disable=SC2016
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DEPLOY=$HERE/deploy.sh

TMP=$(mktemp -d)
STUB_BIN=$TMP/bin
STUB_LOG=$TMP/log
PASSED=0
FAILED=0
CASE=""

cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$STUB_BIN" "$STUB_LOG"

SHA=0123456789abcdef0123456789abcdef01234567
OTHER_SHA=fedcba9876543210fedcba9876543210fedcba98
NEW1=1111111111111111111111111111111111111111
NEW2=2222222222222222222222222222222222222222
ARTIFACT=42
HOST=100.69.210.5
REPO=owner/repo
KEY_TEXT=$'-----BEGIN OPENSSH PRIVATE KEY-----\nSENTINEL-KEY-DO-NOT-PRINT\n-----END OPENSSH PRIVATE KEY-----'
KNOWN_HOSTS="$HOST ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyForTestsOnly000000000000"

# ---- stubs ------------------------------------------------------------------

cat >"$STUB_BIN/gh" <<'EOF'
#!/usr/bin/env bash
# Stub of `gh api <endpoint> --jq <filter>`. There is no jq here, so each endpoint
# prints what its filter would print, taken from fixture variables. Paged
# endpoints print the page's item count first, then the lines:
#   .../actions/runs/<GITHUB_RUN_ID>                 STUB_WORKFLOW_ID
#   .../actions/workflows/<id>/runs?...&page=N       STUB_RUNS (page 1) or STUB_RUNS_P<N>
#                                                    ("id sha status updated_at" lines, this run left out);
#                                                    count: STUB_RUNCOUNT_<N>, default the line count
#   .../compare/<ours>...<head>                      STUB_COMPARE_<head> (a status, or 404)
#   .../compare/<ours>...<head>?per_page=300         STUB_FILES_<head> (count line, then paths; FAIL fails)
#   .../actions/runs/<id>/jobs?per_page=100&page=N   STUB_JOBS_<id> or STUB_JOBS_<id>_P<N> (deploy job statuses);
#                                                    count: STUB_JOBCOUNT_<id>_<N>
#   .../actions/runs/<id>/jobs?filter=all&...&page=N STUB_MARKERS_<id> or STUB_MARKERS_<id>_P<N>
#                                                    ("<conclusion> <completed_at>" lines; a bare time means success)
# STUB_GH_FAIL=1 fails every call; STUB_FAIL_OWN, _RUNS, _COMPARE and _JOBS fail one kind.
echo "gh" "$@" >>"$STUB_LOG/gh-calls"
[ "$1" = api ] || { echo "stub gh: unexpected arguments: $*" >&2; exit 2; }
endpoint=$2
r=repos/$GITHUB_REPOSITORY
bad() { echo "gh: HTTP 502: Bad Gateway" >&2; exit 1; }
# paged <fixture var> <count var> <convert markers: 0|1>
paged() {
  local value=${!1-} count=${!2-} line n=0
  if [ -n "$value" ]; then n=$(printf '%s\n' "$value" | grep -c .); fi
  printf '%s\n' "${count:-$n}"
  [ -z "$value" ] && return 0
  while IFS= read -r line; do
    if [ "$3" = 1 ]; then
      # Marker fixtures: a bare time is a finished marker in a finished job; two
      # words are "<step conclusion> <time>" for a finished step in a finished job;
      # five words are given in full: job status, job conclusion, step status,
      # step conclusion, time.
      case $line in
        *" "*" "*" "*" "*) printf "%s\n" "$line" ;;
        *" "*) printf "completed success completed %s\n" "$line" ;;
        *) printf "completed success completed success %s\n" "$line" ;;
      esac
    else
      # Job fixtures: a bare status gets its usual conclusion (success when
      # completed, null otherwise); two words are given in full.
      case $line in
        *" "*) printf "%s\n" "$line" ;;
        completed) printf "completed success\n" ;;
        *) printf "%s null\n" "$line" ;;
      esac
    fi
  done <<<"$value"
}
[ "${STUB_GH_FAIL:-0}" = 1 ] && bad
case $endpoint in
  "$r/actions/runs/$GITHUB_RUN_ID")
    [ "${STUB_FAIL_OWN:-0}" = 1 ] && bad
    printf '%s\n' "${STUB_WORKFLOW_ID-777}"
    ;;
  "$r/actions/workflows/"*"/runs?branch=main&event=push&per_page=100&page="*)
    [ "${STUB_FAIL_RUNS:-0}" = 1 ] && bad
    page=${endpoint##*page=}
    if [ "$page" = 1 ]; then var=STUB_RUNS; else var=STUB_RUNS_P$page; fi
    cvar=STUB_RUNCOUNT_$page
    paged "$var" "$cvar" 0
    ;;
  "$r/compare/"*"?per_page=300")
    head=${endpoint##*...}
    head=${head%%\?*}
    var=STUB_FILES_$head
    value=${!var-}
    if [ -z "$value" ] || [ "$value" = FAIL ]; then bad; fi
    printf '%s\n' "$value"
    ;;
  "$r/compare/"*)
    [ "${STUB_FAIL_COMPARE:-0}" = 1 ] && bad
    head=${endpoint##*...}
    var=STUB_COMPARE_$head
    value=${!var-}
    if [ -z "$value" ]; then
      echo "stub gh: no compare fixture for $head" >&2
      exit 2
    fi
    if [ "$value" = 404 ]; then
      echo "gh: Not Found (HTTP 404)" >&2
      exit 1
    fi
    printf '%s\n' "$value"
    ;;
  "$r/actions/runs/"*/jobs\?filter=all\&per_page=100\&page=*)
    [ "${STUB_FAIL_JOBS:-0}" = 1 ] && bad
    id=${endpoint#"$r/actions/runs/"}
    id=${id%%/*}
    page=${endpoint##*page=}
    case $4 in
      *".name == \"$STUB_JOB\""*) ;;
      *) bad ;;
    esac
    if [ "$page" = 1 ]; then var=STUB_MARKERS_$id; else var=STUB_MARKERS_${id}_P$page; fi
    paged "$var" "STUB_JOBCOUNT_${id}_$page" 1
    ;;
  "$r/actions/runs/"*/jobs\?per_page=100\&page=*)
    [ "${STUB_FAIL_JOBS:-0}" = 1 ] && bad
    id=${endpoint#"$r/actions/runs/"}
    id=${id%%/*}
    page=${endpoint##*page=}
    case $4 in
      *".name == \"$STUB_JOB\""*) ;;
      *) bad ;;
    esac
    if [ "$page" = 1 ]; then var=STUB_JOBS_$id; else var=STUB_JOBS_${id}_P$page; fi
    paged "$var" "STUB_JOBCOUNT_${id}_$page" 0
    ;;
  *)
    echo "stub gh: unexpected endpoint: $endpoint" >&2
    exit 2
    ;;
esac
EOF


cat >"$STUB_BIN/ssh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >>"$STUB_LOG/ssh-args"
cat >"$STUB_LOG/ssh-stdin"
key=""
prev=""
for arg in "$@"; do
  if [ "$prev" = -i ]; then key=$arg; fi
  prev=$arg
done
printf '%s\n' "$key" >"$STUB_LOG/key-path"
if [ ! -f "$key" ] || [ "$(stat -c %a "$key")" != 600 ] ||
  [ "$(stat -c %a "$(dirname "$key")")" != 700 ]; then
  echo "bad key or key dir mode" >>"$STUB_LOG/key-mode-failure"
fi
if [ -n "${STUB_SSH_SLEEP:-}" ]; then
  exec sleep "$STUB_SSH_SLEEP"
fi
if [ -n "${STUB_HELPER_LINE:-}" ]; then printf '%s\n' "$STUB_HELPER_LINE"; fi
printf '%s' "$STUB_SSH_STDOUT"
echo "${STUB_SSH_STDERR:-stub ssh: remote activation log line}" >&2
exit "${STUB_SSH_STATUS:-0}"
EOF
cat >"$STUB_BIN/curl" <<'EOF'
#!/usr/bin/env bash
# Stub of the public site. A call is the "active" read (before ssh ran, so no
# ssh-args file yet) unless STUB_PHASE=public. The active read serves
# STUB_ACTIVE_BODY and fails with STUB_ACTIVE_FAIL=1. The public phase serves
# health (a stale release for the first STUB_HEALTH_STALE_ATTEMPTS calls, then
# STUB_HEALTH_BODY) and the page, and fails with STUB_CURL_FAIL=1.
# Every call's arguments are logged, one per line.
printf '%s\n' "$@" >>"$STUB_LOG/curl-args"
out=""
url=""
prev=""
for arg in "$@"; do
  if [ "$prev" = -o ]; then out=$arg; fi
  case $arg in https://*) url=$arg ;; esac
  prev=$arg
done
printf '%s\n' "$url" >>"$STUB_LOG/curl-urls"
if [ "${STUB_PHASE:-}" != public ] && [ ! -e "$STUB_LOG/ssh-args" ]; then
  printf '%s\n' "$url" >>"$STUB_LOG/curl-active-urls"
  if [ "${STUB_ACTIVE_FAIL:-0}" = 1 ]; then
    echo "curl: (7) Failed to connect" >&2
    exit 7
  fi
  printf '%s' "${STUB_ACTIVE_BODY-$(printf '{"status":"ok","release":"%s"}' "$STUB_OLD_SHA")}"
  exit 0
fi
if [ "${STUB_CURL_FAIL:-0}" = 1 ]; then
  echo "curl: (22) The requested URL returned error: 502" >&2
  exit 22
fi
case $url in
  */api/health)
    n=$(($(cat "$STUB_LOG/health-count" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$STUB_LOG/health-count"
    if [ "$n" -le "${STUB_HEALTH_STALE_ATTEMPTS:-0}" ]; then
      body=$(printf '{"status":"ok","release":"%s"}' "$STUB_OLD_SHA")
    else
      body=${STUB_HEALTH_BODY:-$(printf '{"status":"ok","release":"%s"}' "$GITHUB_SHA")}
    fi
    printf '%s' "$body" >"${out:-/dev/stdout}"
    ;;
  *)
    [ -z "${STUB_PAGE_SLEEP:-}" ] || sleep "$STUB_PAGE_SLEEP"
    if [ -n "${STUB_PAGE_BODY:-}" ]; then
      printf '%s' "$STUB_PAGE_BODY" >"${out:-/dev/stdout}"
    else
      cat "$STUB_PAGE_FILE" >"${out:-/dev/stdout}"
    fi
    ;;
esac
EOF
real_sort=$(command -v sort)
cat >"$STUB_BIN/sort" <<EOF2
#!/usr/bin/env bash
[ "\${STUB_SORT_FAIL:-0}" = 1 ] && exit 1
exec "$real_sort" "\$@"
EOF2
real_git=$(command -v git)
cat >"$STUB_BIN/git" <<EOF2
#!/usr/bin/env bash
if [ "\${STUB_GIT_REAL:-0}" = 1 ]; then
  exec "$real_git" "\$@"
fi
echo "git" "\$@" >>"\$STUB_LOG/git-calls"
case "\$*" in
  "rev-parse --is-shallow-repository")
    [ "\${STUB_GIT_FAIL:-0}" = 1 ] && exit 1
    printf '%s\n' "\${STUB_GIT_SHALLOW:-false}"
    ;;
  "rev-list --count "*)
    [ "\${STUB_GIT_COUNT_FAIL:-0}" = 1 ] && exit 1
    printf '%s\n' "\${STUB_GIT_ORDER-100}"
    ;;
  *)
    echo "stub git: unexpected arguments: \$*" >&2
    exit 2
    ;;
esac
EOF2
chmod +x "$STUB_BIN/sort" "$STUB_BIN/git"
chmod +x "$STUB_BIN/gh" "$STUB_BIN/ssh" "$STUB_BIN/curl"


# ---- fixtures ---------------------------------------------------------------

# make_archive <file> <release.txt content (printf format)> [index-page text]
make_archive() {
  local file=$1 release=$2 index=${3:-index-page-content} src
  src=$(mktemp -d "$TMP/src.XXXXXX")
  mkdir -p "$src/bin" "$src/web"
  # shellcheck disable=SC2059
  printf "$release" >"$src/release.txt"
  printf '#!/bin/sh\n' >"$src/bin/emotiona-api"
  printf '%s\n' "$index" >"$src/web/index.html"
  printf 'sign-in-page-content\n' >"$src/web/sign-in.html"
  tar -czf "$file" -C "$src" release.txt bin/emotiona-api web/index.html web/sign-in.html
  rm -rf "$src"
}

ARCHIVE=$TMP/release.tar.gz
make_archive "$ARCHIVE" "$SHA\n"
make_archive "$TMP/other-sha.tar.gz" "$OTHER_SHA\n"
make_archive "$TMP/no-newline.tar.gz" "$SHA"
make_archive "$TMP/two-lines.tar.gz" "$SHA\n\n"

hash_of() {
  tar -xOzf "$ARCHIVE" "$1" | sha256sum | cut -d' ' -f1
}
# The fixture holds two different pages. Production configures web/sign-in.html,
# which a signed-out / serves, so SIGNIN_HASH is the hash a good run reports and
# INDEX_HASH (the signed-in page) is the wrong one.
INDEX_HASH=$(hash_of web/index.html)
SIGNIN_HASH=$(hash_of web/sign-in.html)
[[ $INDEX_HASH != "$SIGNIN_HASH" ]] || { echo "fixture pages must differ" >&2; exit 1; }

result_line() { # <id> <release> <hash>
  printf 'activated %s release=%s index-sha256=%s\n' "$1" "$2" "$3"
}
GOOD_LINE=$(result_line "$SHA-$ARTIFACT" "$SHA" "$SIGNIN_HASH")

# The stub ssh prints this helper line first, like the real helper does. It is
# the hash of the manifest install.sh writes for the real files in deploy/vps,
# which deploy.sh recomputes from the checkout.
INSTANCE=${1:-production}
case $INSTANCE in
  production) job=deploy; user=emotiona-deploy; unit=emotiona.service; PUBLIC_URL=https://emotiona.app ;;
  dev) job=deploy_dev; user=emotiona-dev-deploy; unit=emotiona-dev.service; PUBLIC_URL=https://dev.emotiona.app ;;
  *) exit 64 ;;
esac
HELPER_HASH=$(cd "$HERE/../vps" && sha256sum activate-release.sh deploy-command.sh "$unit" install.sh | sha256sum | cut -d' ' -f1)
GOOD_HELPER_LINE="helper deploy-vps sha256=$HELPER_HASH"
WRONG_HELPER_LINE="helper deploy-vps sha256=$(printf '%064d' 7)"

# The page the stub public site serves: the archive's sign-in page, byte for byte.
tar -xOzf "$ARCHIVE" web/sign-in.html >"$TMP/served-page"
tar -xOzf "$ARCHIVE" web/index.html >"$TMP/served-index-page"

# ---- helpers ----------------------------------------------------------------

OUT=$TMP/out
STATUS=0
SENTINEL_LEAKED=0

ok() {
  PASSED=$((PASSED + 1))
}

fail() {
  FAILED=$((FAILED + 1))
  printf 'FAIL [%s] %s\n' "$CASE" "$1" >&2
}

expect() { # <description> <command...>
  local description=$1
  shift
  if "$@"; then ok; else fail "$description"; fi
}

expect_status() { # <expected status>
  if [ "$STATUS" = "$1" ]; then ok; else
    fail "expected exit $1, got $STATUS"
    sed 's/^/    | /' "$OUT" >&2
  fi
}

expect_nonzero() {
  if [ "$STATUS" != 0 ]; then ok; else
    fail "expected a non-zero exit"
    sed 's/^/    | /' "$OUT" >&2
  fi
}

out_has() { grep -qF -- "$1" "$OUT"; }
log_has() { grep -qxF -- "$1" "$STUB_LOG/ssh-args" 2>/dev/null; }
ssh_called() { [ -e "$STUB_LOG/ssh-args" ]; }
output_has_ok() { grep -qx 'ok=true' "$GITHUB_OUTPUT"; }

expect_out() { expect "output mentions: $1" out_has "$1"; }
expect_no_ssh() { expect "ssh was not called" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/ssh-args"; }

expect_key_gone() {
  local key
  key=$(cat "$STUB_LOG/key-path" 2>/dev/null || true)
  if [ -n "$key" ] && [ ! -e "$(dirname "$key")" ]; then ok; else
    fail "key directory still exists or ssh never ran"
  fi
}

# fresh_tmpdir: a new empty directory for deploy.sh's TMPDIR, in TD.
TD=""
fresh_tmpdir() {
  TD=$(mktemp -d "$TMP/tmpdir.XXXXXX")
}
expect_tmpdir_empty() {
  expect "deploy.sh left nothing in its TMPDIR" bash -c '[ -d "$1" ] && [ -z "$(ls -A "$1")" ]' _ "$TD"
}

# start_case <name>: fresh logs and GITHUB_OUTPUT.
start_case() {
  CASE=$1
  rm -rf "$STUB_LOG"
  mkdir -p "$STUB_LOG"
  GITHUB_OUTPUT=$TMP/github-output
  : >"$GITHUB_OUTPUT"
  unset GITHUB_STEP_SUMMARY
}

# run_deploy [VAR=value ...] -- <deploy.sh arguments>
# Runs deploy.sh with a clean base environment; later VAR=value override it.
run_deploy() {
  local overrides=()
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    overrides+=("$1")
    shift
  done
  shift
  env -i \
    PATH="$STUB_BIN:$PATH" \
    HOME="$TMP" \
    STUB_LOG="$STUB_LOG" \
    GITHUB_OUTPUT="$GITHUB_OUTPUT" \
    GITHUB_SHA="$SHA" \
    GITHUB_REPOSITORY="$REPO" \
    ARTIFACT_ID="$ARTIFACT" \
    DEPLOY_HOST="$HOST" \
    DEPLOY_KNOWN_HOSTS="$KNOWN_HOSTS" \
    DEPLOY_SSH_KEY="$KEY_TEXT" \
    EMOTIONA_INDEX_PAGE=web/sign-in.html \
    GITHUB_RUN_ID=9000 \
    GITHUB_RUN_ATTEMPT=2 \
    STUB_COMPARE_$OTHER_SHA=behind \
    STUB_FILES_$NEW1="$(printf '1\napps/api/main.rs')" \
    STUB_FILES_$NEW2="$(printf '1\napps/api/main.rs')" \
    STUB_SSH_STDOUT="$GOOD_LINE" \
    STUB_HELPER_LINE="$GOOD_HELPER_LINE" \
    STUB_PAGE_FILE="$TMP/served-page" \
    STUB_OLD_SHA="$OTHER_SHA" \
    DEPLOY_INSTANCE="$INSTANCE" \
    STUB_JOB="$job" \
    PUBLIC_CHECK_TIMEOUT=2 \
    PUBLIC_CHECK_INTERVAL=1 \
    "${overrides[@]}" \
    bash "$DEPLOY" "$@" >"$OUT" 2>&1
  STATUS=$?
  if grep -q 'SENTINEL-KEY-DO-NOT-PRINT' "$OUT"; then
    SENTINEL_LEAKED=1
    fail "the key text appeared in the output"
  fi
}


declare -A MEANING=(
  [1]="Activation failed; the release failed its pre-flight check and never took traffic, active-order was corrupt or invalid, or the server rolled back to the previous release (or had none to return to). See the server log above."
  [2]="rollback failed"
  [64]="usage"
  [65]="rejected"
  [67]="same order"
  [75]="lock"
  [126]="refused"
  [255]="SSH connection"
)
for status in 1 2 64 65 67 75 126 255; do
  start_case "activate: remote status $status"
  fresh_tmpdir
  run_deploy TMPDIR="$TD" STUB_SSH_STATUS="$status" -- activate "$ARCHIVE"
  expect_status "$status"
  expect_tmpdir_empty
  expect_out "::error::"
  expect_out "${MEANING[$status]}"
  expect_key_gone
done

start_case "activate: status 1 with no previous release"
run_deploy STUB_SSH_STATUS=1 STUB_SSH_STDERR="no previous release; service stopped" -- activate "$ARCHIVE"
expect_status 1
expect_out "no previous release; service stopped"
expect_out "::error::Activation failed; the release failed its pre-flight check and never took traffic, active-order was corrupt or invalid, or the server rolled back to the previous release (or had none to return to). See the server log above."
expect "no standalone rollback claim" bash -c '! grep -qF "rolled back to the previous release." "$1"' _ "$OUT"

start_case "activate: ssh times out"
run_deploy DEPLOY_SSH_TIMEOUT=1 STUB_SSH_SLEEP=5 -- activate "$ARCHIVE"
expect_status 124
expect_out "timed out"
expect_key_gone

start_case "activate: invalid DEPLOY_SSH_TIMEOUT"
run_deploy DEPLOY_SSH_TIMEOUT=abc -- activate "$ARCHIVE"
expect_nonzero
expect_no_ssh

start_case "activate: unexpected remote status"
run_deploy STUB_SSH_STATUS=3 -- activate "$ARCHIVE"
expect_status 3
expect_out "Unexpected deploy status 3"

bad_result() { # <case name> <stdout>
  start_case "activate: $1"
  run_deploy STUB_SSH_STDOUT="$2" -- activate "$ARCHIVE"
  expect_nonzero
  expect_out "::error::"
  expect_key_gone
}
bad_result "release sha differs" "$(result_line "$SHA-$ARTIFACT" "$OTHER_SHA" "$SIGNIN_HASH")"
bad_result "index.html hash instead of sign-in.html" "$(result_line "$SHA-$ARTIFACT" "$SHA" "$INDEX_HASH")"
bad_result "id differs" "$(result_line "$SHA-43" "$SHA" "$SIGNIN_HASH")"
bad_result "no activated line" "something else"
bad_result "empty stdout" ""
bad_result "activated line not last" "$GOOD_LINE"$'\ntrailing line'

start_case "activate: result line followed by blank lines"
run_deploy STUB_SSH_STDOUT="$GOOD_LINE"$'\n\n' -- activate "$ARCHIVE"
expect_status 0

start_case "activate: another configured page hashes that page"
run_deploy EMOTIONA_INDEX_PAGE=web/index.html STUB_PAGE_FILE="$TMP/served-index-page" \
  STUB_SSH_STDOUT="$(result_line "$SHA-$ARTIFACT" "$SHA" "$INDEX_HASH")" -- activate "$ARCHIVE"
expect_status 0

start_case "activate: sign-in.html configured, index.html hash"
run_deploy STUB_SSH_STDOUT="$(result_line "$SHA-$ARTIFACT" "$SHA" "$INDEX_HASH")" -- activate "$ARCHIVE"
expect_nonzero
expect_out "differs from the archive's $SIGNIN_HASH"

start_case "activate: index page missing from archive"
run_deploy EMOTIONA_INDEX_PAGE=web/missing.html -- activate "$ARCHIVE"
expect_nonzero
expect_no_ssh

for archive in other-sha no-newline two-lines; do
  start_case "activate: release.txt mismatch ($archive)"
  run_deploy -- activate "$TMP/$archive.tar.gz"
  expect_nonzero
  expect_no_ssh
done

invalid() { # <case name> <archive> [VAR=value ...]
  local name=$1 archive=$2
  shift 2
  start_case "invalid input: $name"
  run_deploy "$@" -- activate "$archive"
  expect_nonzero
  expect_no_ssh
}
invalid "bad sha" "$ARCHIVE" GITHUB_SHA=0123
invalid "uppercase sha" "$ARCHIVE" GITHUB_SHA=0123456789ABCDEF0123456789abcdef01234567
invalid "artifact 0" "$ARCHIVE" ARTIFACT_ID=0
invalid "artifact abc" "$ARCHIVE" ARTIFACT_ID=abc
invalid "artifact 21 digits" "$ARCHIVE" ARTIFACT_ID=123456789012345678901
invalid "artifact empty" "$ARCHIVE" ARTIFACT_ID=
invalid "host with a space" "$ARCHIVE" "DEPLOY_HOST=bad host"
invalid "host with a leading dash" "$ARCHIVE" DEPLOY_HOST=-oProxyCommand=x
invalid "host empty" "$ARCHIVE" DEPLOY_HOST=
invalid "known hosts two lines" "$ARCHIVE" \
  "DEPLOY_KNOWN_HOSTS=$KNOWN_HOSTS"$'\n'"$KNOWN_HOSTS"
invalid "known hosts wrong host" "$ARCHIVE" \
  "DEPLOY_KNOWN_HOSTS=100.69.210.6 ssh-ed25519 AAAAfake"
invalid "known hosts not ed25519" "$ARCHIVE" \
  "DEPLOY_KNOWN_HOSTS=$HOST ssh-rsa AAAAfake"
invalid "known hosts empty" "$ARCHIVE" DEPLOY_KNOWN_HOSTS=
invalid "empty key" "$ARCHIVE" DEPLOY_SSH_KEY=
start_case "invalid input: index page message names the sign-in page"
run_deploy EMOTIONA_INDEX_PAGE=web/../x.html -- activate "$ARCHIVE"
expect_nonzero
expect_out "web/sign-in.html"
expect_no_ssh

invalid "index page with .." "$ARCHIVE" EMOTIONA_INDEX_PAGE=web/../x.html
invalid "index page outside web" "$ARCHIVE" EMOTIONA_INDEX_PAGE=bin/emotiona-api
invalid "missing archive" "$TMP/does-not-exist.tar.gz"

start_case "usage: unknown subcommand"
run_deploy -- frobnicate
expect_status 64

start_case "usage: activate without an archive"
run_deploy -- activate
expect_status 64

start_case "usage: no subcommand"
run_deploy --
expect_status 64

# ---- ordering rules and the public check -------------------------------------

T1=2026-01-01T01:00:00Z
T3=2026-01-01T03:00:00Z
T4=2026-01-01T04:00:00Z
T5=2026-01-01T05:00:00Z
T6=2026-01-01T06:00:00Z
T9=2026-01-01T09:00:00Z

curl_urls() { cat "$STUB_LOG/curl-urls" 2>/dev/null || true; }
curl_called() { [ -e "$STUB_LOG/curl-urls" ]; }
expect_no_curl() { expect "curl was not called" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/curl-urls"; }
curl_arg() { grep -qxF -- "$1" "$STUB_LOG/curl-args" 2>/dev/null; }
gh_asked() { grep -qF -- "$1" "$STUB_LOG/gh-calls" 2>/dev/null; }
ok_written() { grep -qx 'ok=true' "$GITHUB_OUTPUT"; }
activated_written() { grep -qx 'activated=true' "$GITHUB_OUTPUT"; }
expect_ok_written() { expect "ok=true written" ok_written; }
expect_no_ok() { expect "no ok=true" bash -c '! grep -q "^ok=" "$1"' _ "$GITHUB_OUTPUT"; }
expect_activated() { expect "activated=true written" activated_written; }
expect_not_activated() { expect "no activated=true" bash -c '! grep -q "^activated=" "$1"' _ "$GITHUB_OUTPUT"; }
now_ms() { printf '%s' "$(($(date +%s%N) / 1000000))"; }

run_public() { run_deploy STUB_PHASE=public "$@" -- public "$ARCHIVE"; }

start_case "activate: success"
fresh_tmpdir
run_deploy TMPDIR="$TD" GITHUB_STEP_SUMMARY="$TMP/summary" -- activate "$ARCHIVE"
expect_status 0
expect_tmpdir_empty
expect_out "Activated $SHA (artifact $ARTIFACT, index-sha256 $SIGNIN_HASH)."
expect "ssh target" log_has "$user@$HOST"
expect "ssh command" log_has "activate $SHA-$ARTIFACT order=100"
expect "strict host keys" log_has "StrictHostKeyChecking=yes"
expect "batch mode" log_has "BatchMode=yes"
expect "identities only" log_has "IdentitiesOnly=yes"
if ssh_called; then
  key_dir=$(dirname "$(cat "$STUB_LOG/key-path")")
  expect "known hosts file in the key dir" log_has "UserKnownHostsFile=$key_dir/known_hosts"
  expect "archive streamed byte for byte" cmp -s "$ARCHIVE" "$STUB_LOG/ssh-stdin"
  expect "key dir removed" bash -c '! [ -e "$1" ]' _ "$key_dir"
else
  fail "ssh was not called"
fi
expect "key and dir modes" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/key-mode-failure"
expect "ssh stderr passes through" out_has "stub ssh: remote activation log line"
expect "step summary written" bash -c 'grep -q "$1" "$2"' _ "$SHA" "$TMP/summary"
expect_activated
expect "no public check during activation" bash -c '[ "$(wc -l <"$1")" = 1 ]' _ "$STUB_LOG/curl-urls"
rm -f "$TMP/summary"

# ---- helper check -------------------------------------------------------------

start_case "helper: correct line"
run_deploy -- activate "$ARCHIVE"
expect_status 0
expect "no error" bash -c '! grep -q "::error::" "$1"' _ "$OUT"

start_case "helper: line missing on success"
run_deploy STUB_HELPER_LINE= -- activate "$ARCHIVE"
expect_status 3
expect_activated
expect_out "::error::"
expect_out "differs from the files in deploy/vps/"
expect_out "deploy/vps/install.sh"
expect_out "deploy/vps/README.md"
expect_out "from the PR head just before merging a PR that changes deploy/vps/"
expect_out "stays active"

start_case "helper: wrong hash on success"
run_deploy STUB_HELPER_LINE="$WRONG_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_activated
expect_out "differs from the files in deploy/vps/"
expect_out "from the PR head just before merging a PR that changes deploy/vps/"

start_case "helper: manifest missing on the server"
run_deploy STUB_HELPER_LINE="helper deploy-vps sha256=missing" -- activate "$ARCHIVE"
expect_status 3
expect_activated
expect_out "no installed manifest"

start_case "helper: old-style or malformed line on success"
run_deploy STUB_HELPER_LINE="helper deploy-vps sha256=abc" -- activate "$ARCHIVE"
expect_status 3
expect_activated
start_case "helper: line of the old format"
run_deploy STUB_HELPER_LINE="helper activate-release sha256=$HELPER_HASH" -- activate "$ARCHIVE"
expect_status 3
expect_activated

start_case "helper: malformed first line followed by a valid line"
run_deploy STUB_HELPER_LINE="garbage first line"$'\n'"$GOOD_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_activated

start_case "helper: valid line preceded by a blank line"
run_deploy STUB_HELPER_LINE=$'\n'"$GOOD_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_activated

start_case "helper: two helper lines with conflicting hashes"
run_deploy STUB_HELPER_LINE="$GOOD_HELPER_LINE"$'\n'"$WRONG_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_activated
expect_out "more than one helper line"

start_case "helper: wrong hash with remote status 1"
run_deploy STUB_HELPER_LINE="$WRONG_HELPER_LINE" STUB_SSH_STATUS=1 -- activate "$ARCHIVE"
expect_status 1
expect_out "differs from the files in deploy/vps/"
expect_out "Activation failed; the release failed its pre-flight check"
expect_out "from the PR head just before merging a PR that changes deploy/vps/"

start_case "helper: missing line with remote status 65"
run_deploy STUB_HELPER_LINE= STUB_SSH_STATUS=65 -- activate "$ARCHIVE"
expect_status 65
expect_out "differs from the files in deploy/vps/"
expect_out "The server rejected the release archive."

start_case "helper: no helper message when ssh itself failed"
run_deploy STUB_HELPER_LINE= STUB_SSH_STATUS=255 STUB_SSH_STDOUT="" -- activate "$ARCHIVE"
expect_status 255
expect_not_activated
expect "no stale-helper claim" bash -c '! grep -q "activation helper" "$1"' _ "$OUT"

# ---- server-side ordering guard -----------------------------------------------

start_case "order: server refuses older release (exit 66) skips cleanly with warning"
fresh_tmpdir
run_deploy TMPDIR="$TD" STUB_SSH_STATUS=66 STUB_SSH_STDOUT="" \
  STUB_SSH_STDERR="refused: release $SHA-$ARTIFACT (order 100) is older than active release $NEW1 (order 105)" \
  -- activate "$ARCHIVE"
expect_status 0
expect_tmpdir_empty
expect_not_activated
expect_key_gone
expect_out "::warning::Skipping $SHA: the server ordering guard refused order 100"
expect_out "Skipping $SHA: the server ordering guard refused order 100."
expect "no error annotation" bash -c '! grep -q "::error::" "$1"' _ "$OUT"

start_case "order: exit 66 with older helper hash does not fail with exit 3"
run_deploy STUB_SSH_STATUS=66 STUB_SSH_STDOUT="" STUB_HELPER_LINE="$WRONG_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 0
expect_not_activated
expect_out "Skipping $SHA: the server ordering guard refused order 100."
expect "no helper error on skip" bash -c '! grep -q "::error::" "$1"' _ "$OUT"

start_case "order: exit 66 and 67 never write activated=true even if stdout has a result line"
run_deploy STUB_SSH_STATUS=66 STUB_SSH_STDOUT="$GOOD_LINE" -- activate "$ARCHIVE"
expect_status 0
expect_not_activated
run_deploy STUB_SSH_STATUS=67 STUB_SSH_STDOUT="$GOOD_LINE" -- activate "$ARCHIVE"
expect_status 67
expect_not_activated
expect_out "::error::"

start_case "order: shallow git clone is refused before ssh"
run_deploy STUB_GIT_SHALLOW=true -- activate "$ARCHIVE"
expect_nonzero
expect_out "fetch-depth: 0"
expect_no_ssh

for bad_git in "STUB_GIT_FAIL=1" "STUB_GIT_COUNT_FAIL=1" "STUB_GIT_ORDER=0" "STUB_GIT_ORDER=012" "STUB_GIT_ORDER=abc" "STUB_GIT_ORDER="; do
  start_case "order: invalid git state ($bad_git)"
  run_deploy "$bad_git" -- activate "$ARCHIVE"
  expect_nonzero
  expect_no_ssh
done

start_case "order: real git reachable commit count is strictly monotonic across merges"
real_repo=$TMP/real-repo
mkdir -p "$real_repo"
(
  cd "$real_repo" || exit 1
  git init -q -b main
  git config user.name test
  git config user.email test@example.com
  printf '1\n' >f && git add f && git commit -q -m "c1"
  printf '2\n' >f && git commit -q -am "c2"
  git checkout -q -b side
  printf 's1\n' >s && git add s && git commit -q -m "s1"
  printf 's2\n' >s && git commit -q -am "s2"
  git checkout -q main
  printf '3\n' >f && git commit -q -am "c3"
  git merge -q --no-ff side -m "merge side"
)
real_sha=$(git -C "$real_repo" rev-parse HEAD)
make_archive "$TMP/real.tar.gz" "$real_sha\n"
orig_dir=$PWD
cd "$real_repo" || exit 1
run_deploy STUB_GIT_REAL=1 GITHUB_SHA="$real_sha" \
  STUB_SSH_STDOUT="$(result_line "$real_sha-$ARTIFACT" "$real_sha" "$SIGNIN_HASH")" \
  -- activate "$TMP/real.tar.gz"
cd "$orig_dir" || exit 1
expect_status 0
expect "real git reachable commit count is 6" log_has "activate $real_sha-$ARTIFACT order=6"

start_case "order: real shallow git clone is rejected"
shallow_repo=$TMP/shallow-repo
git clone -q --depth=1 "file://$real_repo" "$shallow_repo"
cd "$shallow_repo" || exit 1
run_deploy STUB_GIT_REAL=1 GITHUB_SHA="$real_sha" \
  STUB_SSH_STDOUT="$(result_line "$real_sha-$ARTIFACT" "$real_sha" "$SIGNIN_HASH")" \
  -- activate "$TMP/real.tar.gz"
cd "$orig_dir" || exit 1
expect_nonzero
expect_out "fetch-depth: 0"
expect_no_ssh

# ---- rule A: a newer pending deploy -------------------------------------------

start_case "current: nothing else running"
run_deploy -- current
expect_status 0
expect_ok_written
expect_out "No earlier activation found"

start_case "current: bad GITHUB_SHA"
run_deploy GITHUB_SHA=ABC -- current
expect_nonzero

start_case "stream of merges: newer runs still in check or release, no deploy job yet"
run_deploy \
  STUB_RUNS="103 $NEW2 queued $T6"$'\n'"102 $NEW1 in_progress $T5" \
  STUB_COMPARE_$NEW1=ahead STUB_COMPARE_$NEW2=ahead -- current
expect_status 0
expect_ok_written
start_case "stream of merges: activate deploys too"
run_deploy \
  STUB_RUNS="103 $NEW2 queued $T6"$'\n'"102 $NEW1 in_progress $T5" \
  STUB_COMPARE_$NEW1=ahead STUB_COMPARE_$NEW2=ahead -- activate "$ARCHIVE"
expect_status 0
expect "ssh called" ssh_called
expect_activated

# Three runs, each of which sees the later ones still in check: every one deploys.
SHAS=(x a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1 b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2 c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3)
for i in 1 2 3; do
  mine=${SHAS[$i]}
  make_archive "$TMP/s$i.tar.gz" "$mine\n"
  runs=""
  compare=()
  for j in 1 2 3; do
    other=${SHAS[$j]}
    if [ "$j" -gt "$i" ]; then
      runs+="1$j $other in_progress $T5"$'\n'
      compare+=("STUB_COMPARE_$other=ahead")
    fi
  done
  start_case "stream of merges: run $i of 3 deploys"
  run_deploy GITHUB_SHA="$mine" STUB_RUNS="${runs%$'\n'}" "${compare[@]}" \
    STUB_SSH_STDOUT="$(result_line "$mine-$ARTIFACT" "$mine" "$SIGNIN_HASH")" \
    -- activate "$TMP/s$i.tar.gz"
  expect_status 0
  expect "ssh called" ssh_called
  expect_activated
done

for pending in queued waiting pending requested in_progress; do
  start_case "pending: newer run with a $pending deploy job skips"
  run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
    STUB_JOBS_102="$pending" -- current
  expect_status 0
  expect_out "Skipping $SHA: run 102 for newer main commit $NEW1 has a pending deploy job."
  expect_no_ok
done

start_case "pending: activate skips without ssh, curl or activation"
run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
  STUB_JOBS_102=waiting -- activate "$ARCHIVE"
expect_status 0
expect_out "Skipping $SHA: run 102 for newer main commit $NEW1 has a pending deploy job."
expect_no_ssh
expect_no_curl
expect_not_activated

start_case "pending: only the deploy job counts, one of several statuses"
run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
  STUB_JOBS_102=$'completed\nqueued' -- current
expect_out "has a pending deploy job"
expect_no_ok

start_case "pending: newer run whose deploy job completed deploys"
run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
  STUB_JOBS_102=completed -- current
expect_status 0
expect_ok_written

start_case "pending: older run (behind) with a pending deploy is ignored"
run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=behind \
  STUB_JOBS_102=waiting -- current
expect_status 0
expect_ok_written
expect "its jobs were not asked for" bash -c '! grep -q "runs/102/jobs?per_page" "$1"' _ "$STUB_LOG/gh-calls"

for rel in identical diverged; do
  start_case "pending: $rel run with a pending deploy is ignored"
  run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=$rel \
    STUB_JOBS_102=waiting -- current
  expect_status 0
  expect_ok_written
done

# ---- rule A and documentation-only commits ------------------------------------

files_out() { printf '%s\n' "$#" "$@"; }

docs_case() { # <name> <deploy|skip> <STUB_FILES_<NEW1> value>
  local name=$1 want=$2 files=$3 sub
  for sub in current activate; do
    start_case "docs: $name ($sub)"
    if [ "$sub" = current ]; then
      run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
        STUB_JOBS_102=waiting STUB_FILES_$NEW1="$files" -- current
    else
      run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead \
        STUB_JOBS_102=waiting STUB_FILES_$NEW1="$files" -- activate "$ARCHIVE"
    fi
    if [ "$want" = error ]; then
      expect_status 5
      expect_out "GitHub API failed while checking deploy order"
      expect "not reported as a skip" bash -c '! grep -q "Skipping" "$1"' _ "$OUT"
      if [ "$sub" = current ]; then expect_no_ok; else expect_no_ssh; expect_not_activated; fi
      continue
    fi
    expect_status 0
    if [ "$want" = deploy ]; then
      if [ "$sub" = current ]; then expect_ok_written; else expect "ssh called" ssh_called; expect_activated; fi
      expect_out "only changes documentation"
    else
      if [ "$sub" = current ]; then expect_no_ok; else expect_no_ssh; expect_not_activated; fi
      expect_out "Skipping $SHA: run 102 for newer main commit $NEW1 has a pending deploy job."
    fi
  done
}
docs_case "AGENTS.md only" deploy "$(files_out AGENTS.md)"
docs_case "markdown, docs image and plan mockup" deploy \
  "$(files_out docs/a/b.md README.md docs/x/y.png docs/plans/mockups/01/page.html docs/deep/er/pic.svg)"
docs_case "docs and runtime changed" skip "$(files_out AGENTS.md apps/api/main.rs)"
docs_case "a rename from a runtime path to markdown" skip "$(files_out README.md apps/api/main.rs)"
docs_case "an image under apps is runtime" skip "$(files_out apps/emotiona/studio/public/a.png)"
docs_case "json under docs is runtime" skip "$(files_out docs/data.json)"
docs_case "a mockup page deeper than the mockup folder is runtime" skip "$(files_out docs/plans/mockups/01/sub/x.html)"
docs_case "markdown-like extension is runtime" skip "$(files_out notes.mdx)"
docs_case "compare for the file list fails" error FAIL
docs_case "the file list is missing" error MISSING
docs_case "the file list has a count but no paths" error "$(printf '2\n')"
docs_case "the file list has fewer paths than it counts" error "$(printf '3\nAGENTS.md')"
docs_case "the file list may be truncated (300 files)" skip "$(printf '300\nAGENTS.md')"
docs_case "no files listed" skip "$(files_out)"

start_case "docs: a docs-only candidate does not hide a runtime candidate"
run_deploy STUB_RUNS="103 $NEW2 in_progress $T6"$'\n'"102 $NEW1 in_progress $T5" \
  STUB_COMPARE_$NEW1=ahead STUB_COMPARE_$NEW2=ahead STUB_JOBS_102=waiting STUB_JOBS_103=queued \
  STUB_FILES_$NEW1="$(files_out apps/api/main.rs)" STUB_FILES_$NEW2="$(files_out AGENTS.md)" -- current
expect_status 0
expect_out "Skipping $SHA: run 102 for newer main commit $NEW1 has a pending deploy job."
expect_no_ok

start_case "docs: the file list is not read without a pending deploy job"
run_deploy STUB_RUNS="102 $NEW1 in_progress $T5" STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written
expect "no file list requested" bash -c '! grep -q "per_page=100" <<<"$(grep compare "$1")"' _ "$STUB_LOG/gh-calls"

for sub in current activate; do
  start_case "docs: an activation that is already ahead skips even for a docs-only change ($sub)"
  if [ "$sub" = current ]; then
    run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" STUB_COMPARE_$NEW1=ahead \
      STUB_FILES_$NEW1="$(files_out AGENTS.md)" -- current
    expect_no_ok
  else
    run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" STUB_COMPARE_$NEW1=ahead \
      STUB_FILES_$NEW1="$(files_out AGENTS.md)" -- activate "$ARCHIVE"
    expect_no_ssh
  fi
  expect_status 0
  expect_out "Skipping $SHA: the active release $NEW1 is newer."
done

start_case "docs: the pattern list matches the CI route table"
ci_globs=$(tr -d '\r' <"$HERE/../../scripts/ci/route-table.mjs" | sed -n "/^export const documentPaths = \[/,/^\];/p" | grep "^  '" | tr -d " ',")
deploy_globs=$(sed -n "/^DOCS_ONLY_GLOBS=(/,/^)/p" "$DEPLOY" | grep "^  '" | tr -d " '")
expect "the route table lists the document globs" test -n "$ci_globs"
expect "deploy.sh lists the same globs as the route table" test "$ci_globs" = "$deploy_globs"

# ---- rule B: the active release -----------------------------------------------

start_case "active: newer release (marker run ahead) skips"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect_no_ok

start_case "active: newer release skips activate without ssh"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" \
  STUB_COMPARE_$NEW1=ahead -- activate "$ARCHIVE"
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect_no_ssh
expect_not_activated

start_case "active: older release (behind) deploys"
run_deploy STUB_RUNS="201 $OTHER_SHA completed $T5" STUB_MARKERS_201="$T4" -- current
expect_status 0
expect_ok_written

start_case "active: the same release deploys"
run_deploy STUB_RUNS="201 $SHA completed $T5" STUB_MARKERS_201="$T4" \
  STUB_ACTIVE_BODY="{\"status\":\"ok\",\"release\":\"$SHA\"}" -- activate "$ARCHIVE"
expect_status 0
expect "ssh called" ssh_called
expect "no compare for the same sha" bash -c '! grep -q "compare/" "$1"' _ "$STUB_LOG/gh-calls"

start_case "active: no marker anywhere deploys with a notice"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" -- current
expect_status 0
expect_ok_written
expect_out "No earlier activation found"

start_case "active: marker step skipped or failed in a newer run is ignored"
run_deploy STUB_RUNS="301 $NEW1 completed $T9"$'\n'"302 $OTHER_SHA completed $T5" \
  STUB_MARKERS_302="$T4" -- current
expect_status 0
expect_ok_written
expect "walked past the run without a marker" bash -c 'grep -q "runs/301/jobs" "$1" && grep -q "runs/302/jobs" "$1"' _ "$STUB_LOG/gh-calls"
expect "the ignored run did not become active" bash -c '! grep -q "compare/$1...$2" "$3"' _ "$SHA" "$NEW1" "$STUB_LOG/gh-calls"

start_case "active: a rerun attempt that activated last wins, with a warning"
# Run 401 is the newer commit and activated at T4. Run 402 is an older commit
# whose rerun attempt activated at T9, so it is what is live.
run_deploy STUB_RUNS="401 $NEW1 completed $T9"$'\n'"402 $OTHER_SHA completed $T9" \
  STUB_MARKERS_401="$T4" STUB_MARKERS_402="$T1"$'\n'"$T9" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written
expect_out "not the newest commit among the recorded activations"
expect "compared with the rerun's commit" gh_asked "compare/$SHA...$OTHER_SHA"

start_case "active: malformed marker timestamp is a GitHub API failure"
run_deploy STUB_RUNS="402 $OTHER_SHA completed $T9" STUB_MARKERS_402=$'T0' -- current
expect_status 5
expect_no_ok

start_case "active: early stop by updated_at does not miss a later marker"
# The API lists runs by creation: 502 (newer commit, updated early) comes first,
# 501 (older commit, updated late) second and holds the latest marker.
run_deploy STUB_RUNS="502 $NEW1 completed $T5"$'\n'"501 $OTHER_SHA completed $T9" \
  STUB_MARKERS_502="$T4" STUB_MARKERS_501="$T9" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written
expect "the late-updated run was searched first" gh_asked "runs/501/jobs"
expect "the early-updated run was not searched" bash -c '! grep -q "runs/502/jobs" "$1"' _ "$STUB_LOG/gh-calls"
expect "the stale-looking marker did not win" bash -c '! grep -q "compare/$1...$2" "$3"' _ "$SHA" "$NEW1" "$STUB_LOG/gh-calls"

start_case "active: the search continues while runs updated at or after the best marker remain"
run_deploy STUB_RUNS="601 $OTHER_SHA completed $T5"$'\n'"602 $NEW1 completed $T6" \
  STUB_MARKERS_601="$T4" STUB_MARKERS_602="$T5" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."

start_case "active: diverged release deploys with a warning"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" \
  STUB_COMPARE_$NEW1=diverged -- current
expect_status 0
expect_ok_written
expect_out "::warning::The active release $NEW1"

start_case "active: release unknown to the repository (404) deploys with a warning"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T4" \
  STUB_COMPARE_$NEW1=404 -- current
expect_status 0
expect_ok_written
expect_out "::warning::The active release $NEW1"

# ---- rule B: cross-check with the public health ------------------------------

start_case "health: readable and newer skips"
run_deploy STUB_ACTIVE_BODY="{\"status\":\"ok\",\"release\":\"$NEW1\"}" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect_no_ok
expect "health URL read once" test "$(wc -l <"$STUB_LOG/curl-active-urls")" = 1
expect "health read with the check's flags" curl_arg 'Cache-Control: no-cache'
expect "health read with a 10 s cap" curl_arg 10

start_case "health: readable and older deploys"
run_deploy -- current
expect_status 0
expect_ok_written

start_case "health: the same release deploys"
run_deploy STUB_ACTIVE_BODY="{\"status\":\"ok\",\"release\":\"$SHA\"}" -- current
expect_status 0
expect_ok_written

start_case "health: unreachable warns and deploys"
run_deploy STUB_ACTIVE_FAIL=1 -- activate "$ARCHIVE"
expect_status 0
expect "ssh called" ssh_called
expect_out "::warning::Cannot read the release from $PUBLIC_URL/api/health"

start_case "health: malformed body warns and deploys"
run_deploy STUB_ACTIVE_BODY='{"status":"ok"}' -- current
expect_status 0
expect_ok_written
expect_out "::warning::Cannot read the release"

start_case "health: differs from the recorded activation, warns"
run_deploy STUB_RUNS="201 $OTHER_SHA completed $T5" STUB_MARKERS_201="$T4" \
  STUB_ACTIVE_BODY="{\"status\":\"ok\",\"release\":\"$NEW1\"}" STUB_COMPARE_$NEW1=behind -- current
expect_status 0
expect_ok_written
expect_out "::warning::$PUBLIC_URL/api/health reports $NEW1 but the last recorded activation is $OTHER_SHA"

start_case "health: compare failure during the cross-check is an API failure"
run_deploy STUB_ACTIVE_BODY="{\"status\":\"ok\",\"release\":\"$NEW1\"}" STUB_FAIL_COMPARE=1 -- current
expect_status 5
expect_no_ok

# ---- GitHub API failures and bad values ---------------------------------------

api_fail() { # <case name> <VAR=value ...>
  local name=$1
  shift
  start_case "api: $name (current)"
  run_deploy STUB_RUNS="102 $NEW1 in_progress $T5"$'\n'"201 $OTHER_SHA completed $T4" \
    STUB_MARKERS_201="$T3" STUB_COMPARE_$NEW1=ahead STUB_JOBS_102=completed "$@" -- current
  expect_status 5
  expect_out "GitHub API failed while checking deploy order"
  expect_no_ok
  expect "not reported as a skip" bash -c '! grep -q "Skipping" "$1"' _ "$OUT"
  start_case "api: $name (activate)"
  run_deploy STUB_RUNS="102 $NEW1 in_progress $T5"$'\n'"201 $OTHER_SHA completed $T4" \
    STUB_MARKERS_201="$T3" STUB_COMPARE_$NEW1=ahead STUB_JOBS_102=completed "$@" -- activate "$ARCHIVE"
  expect_status 5
  expect_no_ssh
  expect_not_activated
}
api_fail "every call fails" STUB_GH_FAIL=1
api_fail "own run" STUB_FAIL_OWN=1
api_fail "runs list" STUB_FAIL_RUNS=1
api_fail "jobs" STUB_FAIL_JOBS=1
api_fail "compare" STUB_FAIL_COMPARE=1
api_fail "workflow id is not a number" STUB_WORKFLOW_ID=abc
api_fail "workflow id empty" STUB_WORKFLOW_ID=
api_fail "malformed run line" STUB_RUNS="not a run"
api_fail "run with a bad sha" STUB_RUNS="102 XYZ in_progress $T5"
api_fail "run with a bad timestamp" STUB_RUNS="102 $NEW1 in_progress yesterday"
api_fail "unexpected compare status" STUB_COMPARE_$NEW1=sideways
api_fail "unexpected job status" STUB_JOBS_102="Not Valid"

start_case "api: bad GITHUB_RUN_ID"
run_deploy GITHUB_RUN_ID=abc -- current
expect_nonzero
expect "gh was not called" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/gh-calls"

start_case "api: missing GITHUB_OUTPUT"
run_deploy GITHUB_OUTPUT= -- current
expect_nonzero

# ---- activate output ------------------------------------------------------------

start_case "activated: only after the result line verified"
run_deploy -- activate "$ARCHIVE"
expect_activated
start_case "activated: not written on a bad result line"
run_deploy STUB_SSH_STDOUT="something else" -- activate "$ARCHIVE"
expect_nonzero
expect_not_activated
start_case "activated: not written on a failed activation"
run_deploy STUB_SSH_STATUS=1 STUB_SSH_STDOUT="" -- activate "$ARCHIVE"
expect_not_activated

start_case "activate: summary says Activated, not Deployed"
run_deploy GITHUB_STEP_SUMMARY="$TMP/summary" -- activate "$ARCHIVE"
expect_status 0
expect "summary has Activated" bash -c 'grep -q "^Activated $1 (artifact" "$2"' _ "$SHA" "$TMP/summary"
expect "summary never says Deployed" bash -c '! grep -q Deployed "$1"' _ "$TMP/summary"
rm -f "$TMP/summary"

# ---- the public subcommand ------------------------------------------------------

start_case "public: success, standalone"
fresh_tmpdir
run_public TMPDIR="$TD" GITHUB_STEP_SUMMARY="$TMP/summary"
expect_status 0
expect_tmpdir_empty
expect_no_ssh
expect_out "Public check passed: $PUBLIC_URL serves $SHA."
expect "health URL fetched" bash -c 'grep -qxF "$1/api/health" "$2"' _ "$PUBLIC_URL" "$STUB_LOG/curl-urls"
expect "page URL fetched" bash -c 'grep -qxF "$1/" "$2"' _ "$PUBLIC_URL" "$STUB_LOG/curl-urls"
expect "curl fails on HTTP errors" curl_arg -fsS
expect "curl has a request timeout" curl_arg --max-time
expect "curl names itself" curl_arg emotiona-deploy-check
expect "curl bypasses caches" curl_arg 'Cache-Control: no-cache'
expect "summary has the public check" bash -c 'grep -q "Public check passed" "$1"' _ "$TMP/summary"
rm -f "$TMP/summary"

start_case "public: health reports the old release until it propagates"
run_public PUBLIC_CHECK_TIMEOUT=10 PUBLIC_CHECK_INTERVAL=1 STUB_HEALTH_STALE_ATTEMPTS=2
expect_status 0
expect_out "Public check passed: $PUBLIC_URL serves $SHA."
expect "health polled three times" test "$(cat "$STUB_LOG/health-count")" = 3
expect "page fetched only once health matched" test "$(grep -c '/$' "$STUB_LOG/curl-urls")" = 1

start_case "public: health never matches"
run_public GITHUB_STEP_SUMMARY="$TMP/summary" STUB_HEALTH_BODY='{"status":"ok","release":"'"$OTHER_SHA"'"}'
expect_status 4
expect_out "::error::"
expect_out "$OTHER_SHA"
expect_out "stays active"
expect "more than one attempt" test "$(cat "$STUB_LOG/health-count")" -ge 2
expect "summary says activated, public failed" bash -c 'grep -q "^Activated $1, but public checks failed:" "$2"' _ "$SHA" "$TMP/summary"
expect "summary never says Deployed" bash -c '! grep -q Deployed "$1"' _ "$TMP/summary"
rm -f "$TMP/summary"

start_case "public: long health body is truncated"
run_public STUB_HEALTH_BODY="$(printf 'x%.0s' $(seq 1 300))"
expect_status 4
expect "no more than 200 chars of body" bash -c '! grep -q "x\{201\}" "$1"' _ "$OUT"
expect "200 chars of body shown" bash -c 'grep -q "x\{200\}" "$1"' _ "$OUT"

start_case "public: page hash differs"
run_public STUB_PAGE_BODY="<html>something else</html>"
expect_status 4
expect_out "::error::"
expect_out "differs"

start_case "public: curl fails throughout"
run_public STUB_CURL_FAIL=1
expect_status 4
expect_out "::error::"
expect_out "request failed"

start_case "public: never sleeps past the deadline"
began=$(now_ms)
run_public PUBLIC_CHECK_TIMEOUT=1 PUBLIC_CHECK_INTERVAL=30 STUB_CURL_FAIL=1
elapsed=$(($(now_ms) - began))
expect_status 4
expect "stopped at the deadline, not after an interval" test "$elapsed" -lt 2500
expect "waited for the deadline" test "$elapsed" -ge 900

start_case "public: a late match after the deadline is not a success"
# One stale answer, then a sleep that ends at the deadline: no second attempt.
began=$(now_ms)
run_public PUBLIC_CHECK_TIMEOUT=1 PUBLIC_CHECK_INTERVAL=5 STUB_HEALTH_STALE_ATTEMPTS=1
elapsed=$(($(now_ms) - began))
expect_status 4
expect "one health attempt only" test "$(cat "$STUB_LOG/health-count")" = 1
expect "ended at the deadline" test "$elapsed" -lt 2500

start_case "public: zero timeout makes no request and fails"
run_public PUBLIC_CHECK_TIMEOUT=0 PUBLIC_CHECK_INTERVAL=0
expect_status 4
expect_no_curl

start_case "public: tmpdir is clean after a public failure"
fresh_tmpdir
run_public TMPDIR="$TD" STUB_CURL_FAIL=1
expect_status 4
expect_tmpdir_empty

start_case "public: activation failure makes no public check"
run_deploy STUB_SSH_STATUS=1 -- activate "$ARCHIVE"
expect_status 1
expect "only the pre-ssh health read" bash -c '[ "$(wc -l <"$1")" = 1 ]' _ "$STUB_LOG/curl-urls"

start_case "public: wrong archive for the commit"
run_public GITHUB_SHA="$OTHER_SHA"
expect_nonzero
expect_no_curl

start_case "public: missing archive"
run_deploy STUB_PHASE=public -- public "$TMP/nope.tar.gz"
expect_nonzero
expect_no_curl

start_case "public: usage without an archive"
run_deploy -- public
expect_status 64

start_case "invalid deployment instance"
run_deploy DEPLOY_INSTANCE=unknown -- current
expect_status 64
expect_no_ok
expect_no_curl

# No octal: leading zeros and non-numbers are refused before any API call, ssh or activation.
for var in DEPLOY_SSH_TIMEOUT PUBLIC_CHECK_TIMEOUT PUBLIC_CHECK_INTERVAL; do
  for value in 08 007 abc -1 1.5 1000000; do
    start_case "invalid input: $var=$value (activate)"
    run_deploy "$var=$value" -- activate "$ARCHIVE"
    expect_nonzero
    expect_no_ssh
    expect_not_activated
    expect "no GitHub call" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/gh-calls"
    expect_out "whole number of seconds"
  done
done
for var in PUBLIC_CHECK_TIMEOUT PUBLIC_CHECK_INTERVAL; do
  start_case "invalid input: $var=08 (public)"
  run_public "$var=08"
  expect_nonzero
  expect_no_curl
  expect_out "without a leading zero"
done
start_case "valid numbers: 0 and 10 are accepted"
run_public PUBLIC_CHECK_TIMEOUT=10 PUBLIC_CHECK_INTERVAL=0
expect_status 0

# ---- activation is recorded before the later checks ------------------------------

start_case "activated: then index-hash mismatch still records the activation"
run_deploy STUB_SSH_STDOUT="$(result_line "$SHA-$ARTIFACT" "$SHA" "$INDEX_HASH")" -- activate "$ARCHIVE"
expect_nonzero
expect_activated
expect_out "differs from the archive's"

start_case "activated: then setup mismatch (exit 3) records it, and the public check is independent"
run_deploy STUB_HELPER_LINE="$WRONG_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_activated
run_public
expect_status 0

start_case "activated: the marker survives a failing public check"
run_deploy -- activate "$ARCHIVE"
expect_status 0
expect_activated
run_public STUB_CURL_FAIL=1
expect_status 4
expect_activated

start_case "activated: an ssh drop before the result line leaves no marker"
run_deploy STUB_SSH_STATUS=255 STUB_SSH_STDOUT="" -- activate "$ARCHIVE"
expect_status 255
expect_not_activated

start_case "activated: no marker for a result line of another release"
run_deploy STUB_SSH_STDOUT="$(result_line "$SHA-$ARTIFACT" "$OTHER_SHA" "$SIGNIN_HASH")" -- activate "$ARCHIVE"
expect_nonzero
expect_not_activated

start_case "activated: no marker for a result line of another artifact"
run_deploy STUB_SSH_STDOUT="$(result_line "$SHA-43" "$SHA" "$SIGNIN_HASH")" -- activate "$ARCHIVE"
expect_nonzero
expect_not_activated

start_case "activated: marker written when ssh returns 255 after the result line"
run_deploy STUB_SSH_STATUS=255 -- activate "$ARCHIVE"
expect_status 255
expect_activated

start_case "activated: marker written when ssh returns 1 after the result line"
run_deploy STUB_SSH_STATUS=1 -- activate "$ARCHIVE"
expect_status 1
expect_activated

start_case "activated: marker written when ssh returns 65 after the result line"
run_deploy STUB_SSH_STATUS=65 -- activate "$ARCHIVE"
expect_status 65
expect_activated

start_case "activated: no marker when ssh fails without a result line"
run_deploy STUB_SSH_STATUS=255 STUB_SSH_STDOUT="" -- activate "$ARCHIVE"
expect_status 255
expect_not_activated

# ---- helper lines: every later helper line is refused --------------------------------

start_case "helper: tab-separated duplicate"
run_deploy STUB_HELPER_LINE="$GOOD_HELPER_LINE"$'\n'"helper"$'\t'"deploy-vps sha256=$HELPER_HASH" -- activate "$ARCHIVE"
expect_status 3
expect_out "more than one helper line"
expect_activated

start_case "helper: bare helper line after the first"
run_deploy STUB_HELPER_LINE="$GOOD_HELPER_LINE"$'\n'"helper" -- activate "$ARCHIVE"
expect_status 3
expect_out "more than one helper line"

start_case "helper: a line that only starts with the letters is fine"
run_deploy STUB_SSH_STDOUT="helpers are welcome"$'\n'"$GOOD_LINE" -- activate "$ARCHIVE"
expect_status 0

# ---- rule B: history pagination and attempts ---------------------------------------------

start_case "history: a marker on the second page of runs is found"
run_deploy STUB_RUNCOUNT_1=100 STUB_RUNS="801 $OTHER_SHA completed $T9" \
  STUB_RUNS_P2="802 $NEW1 completed $T5" STUB_MARKERS_802="$T4" STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect "both pages were read" bash -c 'grep -q "page=1" "$1" && grep -q "page=2" "$1"' _ "$STUB_LOG/gh-calls"
expect "the workflow's own run list is used" gh_asked "actions/workflows/777/runs?branch=main&event=push&per_page=100"

start_case "history: paging stops when the pages run out"
run_deploy STUB_RUNS="801 $OTHER_SHA completed $T9" -- current
expect_status 0
expect "no second page" bash -c '! grep -q "page=2" "$1"' _ "$STUB_LOG/gh-calls"

start_case "history: a marker in the 101st job of a run is found"
run_deploy STUB_RUNS="701 $NEW1 completed $T9" STUB_JOBCOUNT_701_1=100 \
  STUB_MARKERS_701_P2="$T4" STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect "the jobs of page 2 were read" gh_asked "runs/701/jobs?filter=all&per_page=100&page=2"

start_case "history: a marker in an earlier attempt of the current run counts"
run_deploy STUB_RUNS="201 $NEW1 completed $T9" STUB_MARKERS_201="$T4" STUB_MARKERS_9000="$T6" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written
expect "own run's jobs were read with all attempts" gh_asked "runs/9000/jobs?filter=all&per_page=100&page=1"
expect "the current attempt is left out of the own run" gh_asked 'run_attempt != 2'
expect "other runs leave no attempt out" gh_asked 'run_attempt != 0'

# ---- docs-only: the 300-file limit -------------------------------------------------------

files_n() { # <n>: n documentation paths, with the count line
  local n=$1 i paths=()
  for ((i = 1; i <= n; i++)); do paths+=("docs/f$i.md"); done
  files_out "${paths[@]}"
}
docs_case "99 documentation files" deploy "$(files_n 99)"
docs_case "100 documentation files" deploy "$(files_n 100)"
docs_case "299 documentation files" deploy "$(files_n 299)"
docs_case "300 documentation files may be cut short" skip "$(files_n 300)"

# ---- every substitution in the ordering path is checked -------------------------------------

start_case "check: a failing sort is an API-level failure (current)"
run_deploy STUB_SORT_FAIL=1 STUB_RUNS="201 $OTHER_SHA completed $T4" -- current
expect_status 5
expect_no_ok
start_case "check: a failing sort is an API-level failure (activate)"
run_deploy STUB_SORT_FAIL=1 STUB_RUNS="201 $OTHER_SHA completed $T4" -- activate "$ARCHIVE"
expect_status 5
expect_no_ssh
expect_not_activated

# ---- status allowlists --------------------------------------------------------------------------

api_fail "run status null" STUB_RUNS="102 $NEW1 null $T5"
api_fail "run status unknown" STUB_RUNS="102 $NEW1 weird $T5"
api_fail "run updated_at null" STUB_RUNS="102 $NEW1 in_progress null"
api_fail "job status null" STUB_JOBS_102=null
api_fail "marker conclusion unknown" STUB_MARKERS_201="weird $T3"
api_fail "marker success without a time" STUB_MARKERS_201="success null"
api_fail "marker time without a conclusion" STUB_MARKERS_201="null $T3"

start_case "status: an unfinished marker step (in_progress, no conclusion) is ignored"
run_deploy STUB_RUNS="201 $OTHER_SHA completed $T4" STUB_MARKERS_201="in_progress null in_progress null null" -- current
expect_status 0
expect_ok_written
expect_out "No earlier activation found"

start_case "status: a failed or skipped marker step is ignored"
run_deploy STUB_RUNS="201 $NEW1 completed $T4" STUB_MARKERS_201=$'failure '"$T3"$'\nskipped '"$T3" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written

# ---- exact enums, job and step states ----------------------------------------------------------

api_fail "run status with two words" STUB_RUNS="102 $NEW1 queued in_progress $T5"
api_fail "run line with an extra field" STUB_RUNS="102 $NEW1 in_progress $T5 extra"
api_fail "job status with two words" STUB_JOBS_102="queued in_progress"
api_fail "job line with an extra field" STUB_JOBS_102="completed success extra"
api_fail "completed job without a conclusion" STUB_JOBS_102="completed null"
api_fail "completed job with an unknown conclusion" STUB_JOBS_102="completed weird"
api_fail "unfinished job with a conclusion" STUB_JOBS_102="waiting success"
api_fail "compare status with two words" STUB_COMPARE_$NEW1="ahead behind"
api_fail "marker line with an extra field" STUB_MARKERS_201="completed success completed success $T3 extra"
api_fail "marker step status with two words" STUB_MARKERS_201="completed success queued in_progress null $T3"
api_fail "marker step conclusion with two words" STUB_MARKERS_201="completed success completed success failure $T3"
api_fail "completed marker job without a conclusion" STUB_MARKERS_201="completed null completed success $T3"
api_fail "unfinished marker job with a conclusion" STUB_MARKERS_201="in_progress success completed success $T3"
api_fail "completed marker job with an unknown conclusion" STUB_MARKERS_201="completed weird completed success $T3"
api_fail "completed marker step without a conclusion" STUB_MARKERS_201="completed success completed null $T3"
api_fail "completed marker step with an unknown conclusion" STUB_MARKERS_201="completed success completed weird $T3"
api_fail "marker step without a status in a completed job" STUB_MARKERS_201="completed success null null null"
api_fail "unfinished marker step with a conclusion" STUB_MARKERS_201="in_progress null in_progress success null"
api_fail "marker step with a status that is not known" STUB_MARKERS_201="in_progress null started null null"

for unfinished in "in_progress null null null null" "in_progress null in_progress null null" \
  "completed success queued null null" "queued null pending null null"; do
  start_case "status: a provably unfinished marker step is ignored ($unfinished)"
  run_deploy STUB_RUNS="201 $OTHER_SHA completed $T4" STUB_MARKERS_201="$unfinished" -- current
  expect_status 0
  expect_ok_written
  expect_out "No earlier activation found"
done

start_case "status: a finished marker step in a job still running counts"
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="in_progress null completed success $T4" \
  STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."

# ---- the history is never cut short -------------------------------------------------------------

start_case "history: a marker on job page 11 of a run is found"
cnt=()
for i in 1 2 3 4 5 6 7 8 9 10; do cnt+=("STUB_JOBCOUNT_701_$i=100"); done
run_deploy STUB_RUNS="701 $NEW1 completed $T9" "${cnt[@]}" \
  STUB_MARKERS_701_P11="$T4" STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_out "Skipping $SHA: the active release $NEW1 is newer."
expect "page 11 was read" gh_asked "runs/701/jobs?filter=all&per_page=100&page=11"

start_case "history: a newer marker of this run's earlier attempt on job page 11 wins"
cnt=()
for i in 1 2 3 4 5 6 7 8 9 10; do cnt+=("STUB_JOBCOUNT_9000_$i=100"); done
run_deploy STUB_RUNS="201 $NEW1 completed $T5" STUB_MARKERS_201="$T3" "${cnt[@]}" \
  STUB_MARKERS_9000_P11="$T4" STUB_COMPARE_$NEW1=ahead -- current
expect_status 0
expect_ok_written
expect_out "not the newest commit among the recorded activations"

start_case "history: jobs that never run out of full pages are an API failure"
cnt=()
for i in $(seq 1 100); do cnt+=("STUB_JOBCOUNT_701_$i=100"); done
run_deploy STUB_RUNS="701 $NEW1 completed $T9" "${cnt[@]}" -- current
expect_status 5
expect_no_ok

start_case "history: the page cap of runs with fewer than 100 runs seen is exit 5 (current)"
cnt=()
for i in 1 2 3 4 5 6 7 8 9 10; do cnt+=("STUB_RUNCOUNT_$i=100"); done
run_deploy STUB_RUNS="801 $OTHER_SHA completed $T9" "${cnt[@]}" -- current
expect_status 5
expect_no_ok
expect "not reported as a skip" bash -c '! grep -q "Skipping" "$1"' _ "$OUT"
start_case "history: the page cap of runs with fewer than 100 runs seen is exit 5 (activate)"
run_deploy STUB_RUNS="801 $OTHER_SHA completed $T9" "${cnt[@]}" -- activate "$ARCHIVE"
expect_status 5
expect_no_ssh
expect_not_activated

start_case "history: 100 other runs on the first page need no more pages"
runs=""
for i in $(seq 1 100); do runs+="$((1000 + i)) $OTHER_SHA completed $T1"$'\n'; done
run_deploy STUB_RUNCOUNT_1=100 STUB_RUNS="${runs%$'\n'}" -- current
expect_status 0
expect_ok_written
expect "no second page" bash -c '! grep -q "page=2" "$1"' _ "$STUB_LOG/gh-calls"

# ---- the documentation glob helpers fail closed ---------------------------------------------------

glob_case() { # <name> <glob_regex body>
  start_case "docs: $1"
  bash -c '
    eval "$(sed -n "/^is_docs_path()/,/^}/p" "$1")"
    api_die() { echo "api_die: $*"; exit 5; }
    DOCS_ONLY_GLOBS=("**/*.md")
    '"$2"'
    is_docs_path README.md
  ' _ "$DEPLOY" >"$OUT" 2>&1
  STATUS=$?
  expect_status 5
  expect_out "api_die:"
}
glob_case "a glob_regex that fails is exit 5" 'glob_regex() { return 1; }'
glob_case "a glob_regex that prints nothing is exit 5" 'glob_regex() { :; }'

# ---- the workflow contract ---------------------------------------------------------------------

workflow="$HERE/../../.github/workflows/ci.yml"
start_case "workflow: main CI deploys only to dev"
if grep -Eq '^[[:space:]]+environment:.*production' "$workflow"; then
  fail "main CI uses the production environment"
else
  ok
fi
hygiene=$(tr -d '\r' <"$workflow" | sed -n '/^  hygiene:$/,/^  [A-Za-z0-9_-]*:$/p')
expect "hygiene reads the dev deploy switch" grep -qFx '          DEPLOY_ENABLED: ${{ vars.EMOTIONA_DEV_DEPLOY_ENABLED }}' <<<"$hygiene"
expect "hygiene reads dev health" grep -qFx '          PUBLIC_URL: https://dev.emotiona.app' <<<"$hygiene"

start_case "workflow: main release retention and verified dev provenance"
expect "main release is retained for 90 days, other releases for 7" \
  grep -qF "retention-days: \${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && 90 || 7 }}" "$workflow"

if [[ $INSTANCE == dev ]]; then
  # One "<name>|<id>|<if>" line for each step of the deploy job in ci.yml, in order.
  workflow_steps=$(tr -d '\r' <"$HERE/../../.github/workflows/ci.yml" | awk -v job="$job:" '
    /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { if (injob) exit; injob = ($1 == job); next }
    !injob { next }
    /^      - name:/ { if (name != "") print name "|" id "|" cond; name = $0; sub(/^      - name:[[:space:]]*/, "", name); id = ""; cond = ""; next }
    /^        id:/ && name != "" { id = $0; sub(/^        id:[[:space:]]*/, "", id); next }
    /^        if:/ && name != "" { cond = $0; sub(/^        if:[[:space:]]*/, "", cond); next }
    END { if (name != "") print name "|" id "|" cond }
  ')
  want_if="\${{ !cancelled() && steps.activate.outputs.activated == 'true' }}"
  step_at() { printf '%s\n' "$workflow_steps" | sed -n "${1}p"; }
  activate_line=$(printf '%s\n' "$workflow_steps" | grep -n '^Activate the release|' | cut -d: -f1)

  start_case "workflow: the deploy job's steps were parsed"
  expect "steps were found" test -n "$workflow_steps"
  expect "the activate step exists once" test -n "$activate_line" -a "$(printf '%s\n' "$workflow_steps" | grep -c '^Activate the release|')" = 1

  start_case "workflow: the activate step has id activate"
  expect "id is activate" test "$(step_at "$activate_line" | cut -d'|' -f2)" = activate

  start_case "workflow: Record the activation comes right after Activate the release"
  expect "next step is the marker" test "$(step_at $((activate_line + 1)) | cut -d'|' -f1)" = "Record the activation"
  expect "the marker step is named exactly as deploy.sh looks for it" \
    bash -c 'grep -q "^MARKER_STEP=.Record the activation.$" "$1"' _ "$DEPLOY"
  expect "the marker runs even after a failed step, unless cancelled" \
    test "$(step_at $((activate_line + 1)) | cut -d'|' -f3)" = "$want_if"

  start_case "workflow: Check dev.emotiona.app comes after the marker with the same condition"
  expect "next step is the public check" test "$(step_at $((activate_line + 2)) | cut -d'|' -f1)" = "Check ${PUBLIC_URL#https://}"
  expect "same condition" test "$(step_at $((activate_line + 2)) | cut -d'|' -f3)" = "$want_if"

  start_case "workflow: deploy checkout fetches full history for release order"
  deploy_checkout=$(tr -d '\r' <"$HERE/../../.github/workflows/ci.yml" | awk -v job="$job:" '
    /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { if (injob) exit; injob = ($1 == job); next }
    !injob { next }
    /^      - uses: actions\/checkout@/ { incheckout = 1; next }
    incheckout && /^      - / { exit }
    incheckout { print }
  ')
  expect "deploy checkout sets fetch-depth: 0" bash -c 'grep -Eq "^[[:space:]]+fetch-depth:[[:space:]]*0[[:space:]]*$" <<<"$1"' _ "$deploy_checkout"

  provenance_if="steps.activate.outcome == 'success' && steps.public.outcome == 'success'"
  expect "write and upload both require verified activation" \
    test "$(printf '%s\n' "$workflow_steps" | grep -cF "|$provenance_if")" = 2
  expect "provenance has a stable name" grep -qFx '          name: emotiona-dev-provenance' "$workflow"
  expect "provenance is retained for 90 days" bash -c 'grep -A4 -F "          name: emotiona-dev-provenance" "$1" | grep -qF "retention-days: 90"' _ "$workflow"
fi

# ---- the re-run workflow contract --------------------------------------------------------------

RERUN="$HERE/../../.github/workflows/rerun-main.yml"
rerun_yml=$(tr -d '\r' <"$RERUN")

start_case "rerun-main: reruns failed main push runs once"
expect "the workflow file exists" test -n "$rerun_yml"
expect "it follows the CI workflow, completed, on main" \
  bash -c 'printf "%s\n" "$1" | grep -q "^    workflows: \[CI\]$" && printf "%s\n" "$1" | grep -q "^    types: \[completed\]$" && printf "%s\n" "$1" | grep -q "^    branches: \[main\]$"' _ "$rerun_yml"
# names_match <rerun-main.yml text> <ci.yml path>: succeeds when the workflow that
# rerun-main follows (`workflows: [<name>]`) is the top-level `name:` of ci.yml.
# CRs are dropped, so a Windows checkout with CRLF endings compares the same.
names_match() {
  local followed name
  followed=$(printf '%s\n' "$1" | sed -n 's/^    workflows: \[\(.*\)\]$/\1/p')
  name=$(tr -d '\r' <"$2" | sed -n 's/^name: //p' | head -n 1)
  [ -n "$followed" ] && [ "$followed" = "$name" ]
}
CI_YML="$HERE/../../.github/workflows/ci.yml"
expect "the name it follows is the name in ci.yml" names_match "$rerun_yml" "$CI_YML"
renamed_ci=$(mktemp)
tr -d '\r' <"$CI_YML" | sed 's/^name: .*/name: Renamed/' >"$renamed_ci"
if names_match "$rerun_yml" "$renamed_ci"; then fail "a ci.yml with another name is not caught"; else ok; fi
rm -f "$renamed_ci"
if names_match "" "$CI_YML"; then fail "a missing workflows: line is not caught"; else ok; fi
expect "it needs a push, a failure and the first attempt" \
  bash -c 'for c in "workflow_run.event == .push." "workflow_run.conclusion == .failure." "workflow_run.run_attempt == 1"; do printf "%s\n" "$1" | grep -q "$c" || exit 1; done' _ "$rerun_yml"
expect "it re-runs only the failed jobs" \
  bash -c 'printf "%s\n" "$1" | grep -q "gh run rerun \"\$RUN_ID\" --failed"' _ "$rerun_yml"

start_case "rerun-main: minimal permissions and no secrets"
expect "actions: write is the only write permission" \
  bash -c 'test "$(printf "%s\n" "$1" | grep -c "^  [a-z-]*: write$")" = 1 && printf "%s\n" "$1" | grep -q "^  actions: write$" && printf "%s\n" "$1" | grep -q "^  contents: read$"' _ "$rerun_yml"
expect "no secrets and no environment" \
  bash -c '! printf "%s\n" "$1" | grep -Eq "secrets\.|^ *environment:"' _ "$rerun_yml"
expect "event values reach the script only through env" \
  bash -c '! printf "%s\n" "$1" | grep -E "^ *run:" | grep -qF "\${{"' _ "$rerun_yml"

# ---- the public deadline -------------------------------------------------------------------------

start_case "public: a good answer that arrives after the deadline is a failure"
run_public PUBLIC_CHECK_TIMEOUT=1 PUBLIC_CHECK_INTERVAL=0 STUB_PAGE_SLEEP=1.5
expect_status 4
expect_out "the deadline passed during the requests"

CASE="key secrecy"
expect "the key never appeared in any output" test "$SENTINEL_LEAKED" = 0

printf '%d passed, %d failed\n' "$PASSED" "$FAILED"
[ "$FAILED" = 0 ]

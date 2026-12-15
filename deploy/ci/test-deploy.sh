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
ARTIFACT=42
HOST=100.69.210.5
REPO=owner/repo
KEY_TEXT=$'-----BEGIN OPENSSH PRIVATE KEY-----\nSENTINEL-KEY-DO-NOT-PRINT\n-----END OPENSSH PRIVATE KEY-----'
KNOWN_HOSTS="$HOST ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyForTestsOnly000000000000"

# ---- stubs ------------------------------------------------------------------

cat >"$STUB_BIN/gh" <<'EOF'
#!/usr/bin/env bash
echo "gh" "$@" >>"$STUB_LOG/gh-calls"
if [ "$1" != api ] || [ "$2" != "repos/$GITHUB_REPOSITORY/git/ref/heads/main" ]; then
  echo "stub gh: unexpected arguments: $*" >&2
  exit 2
fi
if [ "${STUB_GH_FAIL:-0}" = 1 ]; then
  echo "gh: HTTP 502: Bad Gateway" >&2
  exit 1
fi
printf '%s\n' "$STUB_MAIN_SHA"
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
# Stub of the public site. Health is the first URL ending in /api/health; any
# other URL is the page. Every call's arguments are logged, one per line.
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
    if [ -n "${STUB_PAGE_BODY:-}" ]; then
      printf '%s' "$STUB_PAGE_BODY" >"${out:-/dev/stdout}"
    else
      cat "$STUB_PAGE_FILE" >"${out:-/dev/stdout}"
    fi
    ;;
esac
EOF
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
# the hash of the real deploy/vps/activate-release.sh, which deploy.sh checks.
HELPER_HASH=$(sha256sum "$HERE/../vps/activate-release.sh" | cut -d' ' -f1)
GOOD_HELPER_LINE="helper activate-release sha256=$HELPER_HASH"
WRONG_HELPER_LINE="helper activate-release sha256=$(printf '%064d' 7)"

# The page the stub public site serves: the archive's sign-in page, byte for byte.
tar -xOzf "$ARCHIVE" web/sign-in.html >"$TMP/served-page"
tar -xOzf "$ARCHIVE" web/index.html >"$TMP/served-index-page"
PUBLIC_URL=https://emotiona.example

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
    STUB_MAIN_SHA="$SHA" \
    STUB_SSH_STDOUT="$GOOD_LINE" \
    STUB_HELPER_LINE="$GOOD_HELPER_LINE" \
    STUB_PAGE_FILE="$TMP/served-page" \
    STUB_OLD_SHA="$OTHER_SHA" \
    PUBLIC_URL="$PUBLIC_URL" \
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

# ---- cases ------------------------------------------------------------------

start_case "current: main is this revision"
run_deploy -- current
expect_status 0
expect "ok=true written" output_has_ok

start_case "current: main moved"
run_deploy STUB_MAIN_SHA="$OTHER_SHA" -- current
expect_status 0
expect_out "Skipping superseded main revision $SHA; main is now $OTHER_SHA."
expect "no ok line" bash -c '! grep -q "^ok=" "$1"' _ "$GITHUB_OUTPUT"

start_case "current: gh fails"
run_deploy STUB_GH_FAIL=1 -- current
expect_nonzero
expect "no ok line" bash -c '! grep -q "^ok=" "$1"' _ "$GITHUB_OUTPUT"
expect "not reported as superseded" bash -c '! grep -q superseded "$1"' _ "$OUT"

start_case "current: gh returns garbage"
run_deploy STUB_MAIN_SHA=not-a-sha -- current
expect_nonzero
expect "no ok line" bash -c '! grep -q "^ok=" "$1"' _ "$GITHUB_OUTPUT"

start_case "current: bad GITHUB_SHA"
run_deploy GITHUB_SHA=ABC -- current
expect_nonzero

start_case "activate: success"
fresh_tmpdir
run_deploy TMPDIR="$TD" GITHUB_STEP_SUMMARY="$TMP/summary" -- activate "$ARCHIVE"
expect_status 0
expect_tmpdir_empty
expect_out "Deployed $SHA (artifact $ARTIFACT, index-sha256 $SIGNIN_HASH)."
expect "ssh target" log_has "emotiona-deploy@$HOST"
expect "ssh command" log_has "activate $SHA-$ARTIFACT"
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
rm -f "$TMP/summary"

start_case "activate: main moved before ssh"
fresh_tmpdir
run_deploy TMPDIR="$TD" STUB_MAIN_SHA="$OTHER_SHA" -- activate "$ARCHIVE"
expect_status 0
expect_out "Skipping superseded main revision $SHA; main is now $OTHER_SHA."
expect_no_ssh
expect_tmpdir_empty

start_case "activate: gh fails"
fresh_tmpdir
run_deploy TMPDIR="$TD" STUB_GH_FAIL=1 -- activate "$ARCHIVE"
expect_nonzero
expect_no_ssh
expect_tmpdir_empty

declare -A MEANING=(
  [1]="Activation failed; the server rolled back to the previous release or had none to return to. See the server log above."
  [2]="rollback failed"
  [64]="usage"
  [65]="rejected"
  [75]="lock"
  [126]="refused"
  [255]="SSH connection"
)
for status in 1 2 64 65 75 126 255; do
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
expect_out "::error::Activation failed; the server rolled back to the previous release or had none to return to. See the server log above."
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

curl_urls() { cat "$STUB_LOG/curl-urls" 2>/dev/null || true; }
curl_called() { [ -e "$STUB_LOG/curl-urls" ]; }
expect_no_curl() { expect "curl was not called" bash -c '! [ -e "$1" ]' _ "$STUB_LOG/curl-urls"; }
curl_arg() { grep -qxF -- "$1" "$STUB_LOG/curl-args" 2>/dev/null; }

start_case "helper: correct line"
run_deploy -- activate "$ARCHIVE"
expect_status 0
expect "helper line not an error" bash -c '! grep -q "::error::" "$1"' _ "$OUT"

start_case "helper: line missing on success"
run_deploy STUB_HELPER_LINE= -- activate "$ARCHIVE"
expect_status 3
expect_out "::error::"
expect_out "differs from deploy/vps/activate-release.sh"
expect_out "deploy/vps/install.sh"
expect_out "from the PR head just before merging a PR that changes deploy/vps/"
expect_out "deploy/vps/README.md"
expect_no_curl

start_case "helper: wrong hash on success"
run_deploy STUB_HELPER_LINE="$WRONG_HELPER_LINE" -- activate "$ARCHIVE"
expect_status 3
expect_out "differs from deploy/vps/activate-release.sh"
expect_out "from the PR head just before merging a PR that changes deploy/vps/"
expect_no_curl

start_case "helper: malformed line on success"
run_deploy STUB_HELPER_LINE="helper activate-release sha256=abc" -- activate "$ARCHIVE"
expect_status 3
expect_no_curl

start_case "helper: wrong hash with remote status 1"
run_deploy STUB_HELPER_LINE="$WRONG_HELPER_LINE" STUB_SSH_STATUS=1 -- activate "$ARCHIVE"
expect_status 1
expect_out "differs from deploy/vps/activate-release.sh"
expect_out "Activation failed; the server rolled back"
expect_no_curl

start_case "helper: missing line with remote status 65"
run_deploy STUB_HELPER_LINE= STUB_SSH_STATUS=65 -- activate "$ARCHIVE"
expect_status 65
expect_out "differs from deploy/vps/activate-release.sh"
expect_out "The server rejected the release archive."

start_case "helper: no helper message when ssh itself failed"
run_deploy STUB_HELPER_LINE= STUB_SSH_STATUS=255 -- activate "$ARCHIVE"
expect_status 255
expect "no stale-helper claim" bash -c '! grep -q "activation helper" "$1"' _ "$OUT"

start_case "public: success"
fresh_tmpdir
run_deploy TMPDIR="$TD" GITHUB_STEP_SUMMARY="$TMP/summary" -- activate "$ARCHIVE"
expect_status 0
expect_tmpdir_empty
expect_out "Public check passed: $PUBLIC_URL serves $SHA."
expect "health URL fetched" bash -c 'grep -qxF "$1/api/health" "$2"' _ "$PUBLIC_URL" "$STUB_LOG/curl-urls"
expect "page URL fetched" bash -c 'grep -qxF "$1/" "$2"' _ "$PUBLIC_URL" "$STUB_LOG/curl-urls"
expect "curl fails on HTTP errors" curl_arg -fsS
expect "curl has a request timeout" curl_arg --max-time
expect "curl names itself" curl_arg emotiona-deploy-check
expect "curl bypasses caches" curl_arg 'Cache-Control: no-cache'
expect "summary has the public check" bash -c 'grep -q "Public check passed" "$1"' _ "$TMP/summary"
expect "summary keeps the Deployed line" bash -c 'grep -q "^Deployed $1" "$2"' _ "$SHA" "$TMP/summary"
rm -f "$TMP/summary"

start_case "public: health reports the old release until it propagates"
run_deploy PUBLIC_CHECK_TIMEOUT=10 PUBLIC_CHECK_INTERVAL=1 STUB_HEALTH_STALE_ATTEMPTS=2 -- activate "$ARCHIVE"
expect_status 0
expect_out "Public check passed: $PUBLIC_URL serves $SHA."
expect "health polled three times" test "$(cat "$STUB_LOG/health-count")" = 3
expect "page fetched only once health matched" test "$(grep -c '/$' "$STUB_LOG/curl-urls")" = 1

start_case "public: health never matches"
run_deploy STUB_HEALTH_BODY='{"status":"ok","release":"'"$OTHER_SHA"'"}' -- activate "$ARCHIVE"
expect_status 4
expect_out "::error::"
expect_out "$OTHER_SHA"
expect "more than one attempt" test "$(cat "$STUB_LOG/health-count")" -ge 2

start_case "public: long health body is truncated"
run_deploy STUB_HEALTH_BODY="$(printf 'x%.0s' $(seq 1 300))" -- activate "$ARCHIVE"
expect_status 4
expect "no more than 200 chars of body" bash -c '! grep -q "x\{201\}" "$1"' _ "$OUT"
expect "200 chars of body shown" bash -c 'grep -q "x\{200\}" "$1"' _ "$OUT"

start_case "public: page hash differs"
run_deploy STUB_PAGE_BODY="<html>something else</html>" -- activate "$ARCHIVE"
expect_status 4
expect_out "::error::"
expect_out "differ"

start_case "public: curl fails throughout"
run_deploy STUB_CURL_FAIL=1 -- activate "$ARCHIVE"
expect_status 4
expect_out "::error::"
expect_out "request failed"

start_case "public: never sleeps past the deadline"
began=$SECONDS
run_deploy PUBLIC_CHECK_TIMEOUT=1 PUBLIC_CHECK_INTERVAL=30 STUB_CURL_FAIL=1 -- activate "$ARCHIVE"
expect_status 4
expect "finished well before one interval" test "$((SECONDS - began))" -lt 10

start_case "public: tmpdir is clean after a public failure"
fresh_tmpdir
run_deploy TMPDIR="$TD" STUB_CURL_FAIL=1 -- activate "$ARCHIVE"
expect_status 4
expect_tmpdir_empty

start_case "public: superseded run makes no public check"
run_deploy STUB_MAIN_SHA="$OTHER_SHA" -- activate "$ARCHIVE"
expect_status 0
expect_no_curl

start_case "public: failed activation makes no public check"
run_deploy STUB_SSH_STATUS=1 -- activate "$ARCHIVE"
expect_status 1
expect_no_curl

start_case "public: bad result line makes no public check"
run_deploy STUB_SSH_STDOUT="something else" -- activate "$ARCHIVE"
expect_nonzero
expect_no_curl

start_case "public: PUBLIC_CHECK_TIMEOUT and INTERVAL accept 0"
run_deploy PUBLIC_CHECK_TIMEOUT=0 PUBLIC_CHECK_INTERVAL=0 -- activate "$ARCHIVE"
expect_status 0
expect "one attempt was made" curl_called

for bad in "http://emotiona.example" "https://emotiona.example/" "" "https://emotiona.example/app" \
  "https://emotiona.example:8443" "https://-bad.example" "https://emotiona.example?x=1" "emotiona.example"; do
  invalid "PUBLIC_URL '$bad'" "$ARCHIVE" "PUBLIC_URL=$bad"
  expect_no_curl
done
invalid "PUBLIC_CHECK_TIMEOUT abc" "$ARCHIVE" PUBLIC_CHECK_TIMEOUT=abc
invalid "PUBLIC_CHECK_INTERVAL -1" "$ARCHIVE" PUBLIC_CHECK_INTERVAL=-1

CASE="key secrecy"
expect "the key never appeared in any output" test "$SENTINEL_LEAKED" = 0

printf '%d passed, %d failed\n' "$PASSED" "$FAILED"
[ "$FAILED" = 0 ]

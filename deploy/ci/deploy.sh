#!/usr/bin/env bash
# Deploys a release archive to the VPS from CI.
#
# Usage:
#   bash deploy/ci/deploy.sh current
#   bash deploy/ci/deploy.sh activate <emotiona-release.tar.gz>
#
# current   Checks that GITHUB_SHA is still the head of main. Appends ok=true to
#           GITHUB_OUTPUT when it is, and says so when main has moved on. A
#           failed GitHub API call is an error, never "superseded".
#           Needs GITHUB_SHA, GITHUB_REPOSITORY, GITHUB_OUTPUT and GH_TOKEN.
#
# activate  Streams the archive over SSH to the emotiona-deploy forced command
#           (deploy/vps/README.md) and checks the result line it prints. Needs
#           GITHUB_SHA, GITHUB_REPOSITORY, ARTIFACT_ID, DEPLOY_HOST,
#           DEPLOY_KNOWN_HOSTS, DEPLOY_SSH_KEY and EMOTIONA_INDEX_PAGE, and
#           optionally DEPLOY_SSH_TIMEOUT in seconds (default 300). The key is
#           written to a private temporary directory that is removed on exit
#           and is never printed. This script never enables shell tracing.
set -euo pipefail

SHA_PATTERN='^[0-9a-f]{40}$'

die() {
  printf '::error::%s\n' "$1" >&2
  exit "${2:-1}"
}

usage() {
  printf 'usage: deploy.sh current | deploy.sh activate <archive>\n' >&2
  exit 64
}

# Sets MAIN to the head of main, or exits when it cannot be determined.
MAIN=""
lookup_main() {
  local ref
  if ! ref=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha); then
    die "Could not read the head of main from the GitHub API."
  fi
  [[ $ref =~ $SHA_PATTERN ]] || die "The GitHub API returned an unexpected value for the head of main."
  MAIN=$ref
}

# Returns 0 when main is still GITHUB_SHA; prints the skip message otherwise.
main_is_current() {
  lookup_main
  if [[ $MAIN == "$GITHUB_SHA" ]]; then
    return 0
  fi
  printf 'Skipping superseded main revision %s; main is now %s.\n' "$GITHUB_SHA" "$MAIN"
  return 1
}

require_sha() {
  [[ ${GITHUB_SHA:-} =~ $SHA_PATTERN ]] || die "GITHUB_SHA must be 40 lowercase hex characters."
}

cmd_current() {
  require_sha
  [[ -n ${GITHUB_REPOSITORY:-} ]] || die "GITHUB_REPOSITORY is not set."
  if main_is_current; then
    printf 'ok=true\n' >>"$GITHUB_OUTPUT"
    printf 'Revision %s is the head of main.\n' "$GITHUB_SHA"
  fi
}

cmd_activate() {
  local archive=$1
  require_sha
  local sha=$GITHUB_SHA
  [[ -n ${GITHUB_REPOSITORY:-} ]] || die "GITHUB_REPOSITORY is not set."

  local artifact=${ARTIFACT_ID:-}
  [[ $artifact =~ ^[1-9][0-9]{0,19}$ ]] || die "ARTIFACT_ID must be a number of 1 to 20 digits without a leading zero."

  local host=${DEPLOY_HOST:-}
  [[ $host =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || die "DEPLOY_HOST is not a valid host name or address."

  local known_hosts=${DEPLOY_KNOWN_HOSTS:-}
  while [[ $known_hosts == *$'\n' ]]; do known_hosts=${known_hosts%$'\n'}; done
  [[ -n $known_hosts && $known_hosts != *$'\n'* ]] || die "DEPLOY_KNOWN_HOSTS must be exactly one line."
  local kh_host kh_type _rest
  read -r kh_host kh_type _rest <<<"$known_hosts"
  [[ $kh_host == "$host" ]] || die "DEPLOY_KNOWN_HOSTS must name the host $host."
  [[ $kh_type == ssh-ed25519 ]] || die "DEPLOY_KNOWN_HOSTS must hold an ssh-ed25519 key."

  [[ -n ${DEPLOY_SSH_KEY:-} ]] || die "DEPLOY_SSH_KEY is empty."

  local index_page=${EMOTIONA_INDEX_PAGE:-}
  [[ $index_page =~ ^web/[A-Za-z0-9._-]+\.html$ ]] || die "EMOTIONA_INDEX_PAGE must look like web/sign-in.html."

  local timeout_seconds=${DEPLOY_SSH_TIMEOUT:-300}
  [[ $timeout_seconds =~ ^[0-9]+$ ]] || die "DEPLOY_SSH_TIMEOUT must be a number of seconds."

  [[ -f $archive ]] || die "Release archive $archive does not exist."

  # The archive must be the release for this commit, byte for byte.
  if ! printf '%s\n' "$sha" | cmp -s - <(tar -xOzf "$archive" release.txt 2>/dev/null); then
    die "release.txt in the archive is not exactly $sha followed by a newline."
  fi
  local expected_index
  if ! expected_index=$(tar -xOzf "$archive" "$index_page" | sha256sum); then
    die "The archive has no $index_page."
  fi
  expected_index=${expected_index%% *}

  umask 077
  local dir
  dir=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf -- '$dir'" EXIT
  printf '%s\n' "$DEPLOY_SSH_KEY" >"$dir/key"
  unset DEPLOY_SSH_KEY
  printf '%s\n' "$known_hosts" >"$dir/known_hosts"

  # Last look before the release goes out: has a newer merge replaced it?
  if ! main_is_current; then
    return 0
  fi

  local status=0
  timeout --kill-after=10 "$timeout_seconds" ssh -F /dev/null -T \
    -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no \
    -o "UserKnownHostsFile=$dir/known_hosts" -o GlobalKnownHostsFile=/dev/null \
    -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
    -i "$dir/key" "emotiona-deploy@$host" "activate $sha-$artifact" \
    <"$archive" >"$dir/out" || status=$?
  cat "$dir/out"

  case $status in
    0) ;;
    1) die "Activation failed; the server rolled back to the previous release or had none to return to. See the server log above." 1 ;;
    2) die "Activation failed and the rollback failed too; the server needs attention." 2 ;;
    64) die "The server rejected the command as a usage error." 64 ;;
    65) die "The server rejected the release archive." 65 ;;
    75) die "Another activation holds the lock on the server." 75 ;;
    126) die "The forced command refused the request." 126 ;;
    124 | 137) die "The deploy timed out after ${timeout_seconds}s." "$status" ;;
    255) die "The SSH connection or host key check failed." 255 ;;
    *) die "Unexpected deploy status $status." "$status" ;;
  esac

  local last result_pattern
  last=$(grep -v '^[[:space:]]*$' "$dir/out" | tail -n 1 || true)
  result_pattern='^activated ([0-9a-f]{40}-[0-9]{1,20}) release=([0-9a-f]{40}) index-sha256=([0-9a-f]{64})$'
  [[ $last =~ $result_pattern ]] || die "The last line of the server output is not an activated result line."
  [[ ${BASH_REMATCH[1]} == "$sha-$artifact" ]] ||
    die "The server activated ${BASH_REMATCH[1]}, not $sha-$artifact."
  [[ ${BASH_REMATCH[2]} == "$sha" ]] ||
    die "The server reports release ${BASH_REMATCH[2]}, not $sha."
  [[ ${BASH_REMATCH[3]} == "$expected_index" ]] ||
    die "The served $index_page hash ${BASH_REMATCH[3]} differs from the archive's $expected_index."

  printf 'Deployed %s (artifact %s, index-sha256 %s).\n' "$sha" "$artifact" "$expected_index"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf 'Deployed %s (artifact %s, index-sha256 %s).\n' "$sha" "$artifact" "$expected_index" >>"$GITHUB_STEP_SUMMARY"
  fi
}

case ${1:-} in
  current)
    [[ $# -eq 1 ]] || usage
    cmd_current
    ;;
  activate)
    [[ $# -eq 2 ]] || usage
    cmd_activate "$2"
    ;;
  *) usage ;;
esac

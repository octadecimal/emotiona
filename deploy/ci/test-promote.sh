#!/usr/bin/env bash
# Exercise promotion without contacting GitHub, dev or the VPS.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/release/web"
git init -q --bare "$tmp/history"
export GIT_DIR="$tmp/history"
tree=$(git mktree </dev/null)
commit() {
  git -c user.name=Fixture -c user.email=fixture@example.invalid commit-tree "$tree" "$@"
}
export GITHUB_SHA PROMOTE_SHA REQUESTED_SHA
PROMOTE_SHA=$(commit -m target)
GITHUB_SHA=$(commit -p "$PROMOTE_SHA" -m dispatch)
REQUESTED_SHA=$PROMOTE_SHA
export GITHUB_REPOSITORY=owner/repo GITHUB_OUTPUT="$tmp/output"
export PROMOTE_RUN_ID=12 ARTIFACT_ID=42 DEPLOY_INSTANCE=production
export EMOTIONA_INDEX_PAGE=web/sign-in.html DEPLOY_HOST=example.invalid
export DEPLOY_KNOWN_HOSTS='example.invalid ssh-ed25519 fixture' DEPLOY_SSH_KEY=fixture
export CALL_LOG="$tmp/ssh" PATH="$tmp/bin:$PATH"
export DIGEST
printf -v DIGEST 'sha256:%064d' 0
printf '%s\n' "$PROMOTE_SHA" >"$tmp/release/release.txt"
printf 'sign in\n' >"$tmp/release/web/sign-in.html"
tar -czf "$tmp/release.tar.gz" -C "$tmp/release" release.txt web/sign-in.html
read -r PROMOTE_ARCHIVE_SHA256 _ < <(sha256sum "$tmp/release.tar.gz")
read -r INDEX_HASH _ < <(sha256sum "$tmp/release/web/sign-in.html")
export PROMOTE_ARCHIVE_SHA256 INDEX_HASH
helper=$(cd deploy/vps && sha256sum activate-release.sh deploy-command.sh emotiona.service install.sh | sha256sum)
export HELPER_HASH=${helper%% *}
jq -n --arg sha "$PROMOTE_SHA" --arg digest "$DIGEST" --arg hash "$PROMOTE_ARCHIVE_SHA256" \
  '{sha: $sha, artifact_id: "42", artifact_name: "emotiona-release-1", digest: $digest, archive_sha256: $hash}' >"$tmp/provenance.json"

cat >"$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  *"/workflows/ci.yml/runs?branch=main&event=push&head_sha=$PROMOTE_SHA&"*) printf '11\n12\n13\n' ;;
  *'/runs/11/jobs?'*)
    if [[ ${NO_ACTIVATION:-0} == 1 ]]; then printf '1\n'; else
      printf '1\ncompleted success completed success 2026-01-01T00:00:00Z\n'
    fi ;;
  *'/runs/12/jobs?'*)
    if [[ ${NO_ACTIVATION:-0} == 1 ]]; then printf '1\n'; else
      printf '1\ncompleted success completed success 2026-01-02T00:00:00Z\n'
    fi ;;
  *'/runs/13/jobs?'*) printf '1\ncompleted success completed skipped 2026-01-03T00:00:00Z\n' ;;
  *'/runs/12/artifacts?'*) if [[ ${NO_PROVENANCE:-0} == 0 ]]; then printf '123\n'; fi ;;
  *'/artifacts/42 '*) printf '%s\n' "${API_DIGEST:-$DIGEST}" ;;
  *) printf 'Unexpected gh call: %s\n' "$*" >&2; exit 2 ;;
esac
EOF
cat >"$tmp/bin/curl" <<'EOF'
#!/usr/bin/env bash
[[ ${!#} == https://dev.emotiona.app/api/health ]] || exit 2
printf '{"status":"ok","release":"%s"}\n' "$PROMOTE_SHA"
EOF
cat >"$tmp/bin/ssh" <<'EOF'
#!/usr/bin/env bash
set -eu
printf '%s\n' "${!#}" >>"$CALL_LOG"
cat >/dev/null
printf 'helper deploy-vps sha256=%s\n' "$HELPER_HASH"
[[ ${SSH_STATUS:-0} == 0 ]] || exit "$SSH_STATUS"
printf 'activated %s-%s release=%s index-sha256=%s\n' "$PROMOTE_SHA" "$ARTIFACT_ID" "$PROMOTE_SHA" "$INDEX_HASH"
EOF
chmod +x "$tmp/bin/gh" "$tmp/bin/curl" "$tmp/bin/ssh"

deploy() { bash deploy/ci/deploy.sh "$@"; }
reject() {
  local expected_status=$1 message=$2 status=0
  shift 2
  "$@" >"$tmp/result" 2>&1 || status=$?
  if [[ $status != "$expected_status" ]] || ! grep -Fq "$message" "$tmp/result"; then
    cat "$tmp/result" >&2
    printf 'Expected exit %s with %s, got exit %s\n' "$expected_status" "$message" "$status" >&2
    exit 1
  fi
}

REQUESTED_SHA='' deploy select-promotion
grep -Fx "sha=$PROMOTE_SHA" "$GITHUB_OUTPUT"
grep -Fx 'run-id=12' "$GITHUB_OUTPUT"
grep -Fx 'provenance-id=123' "$GITHUB_OUTPUT"
NO_PROVENANCE=1 reject 1 'Expected one unexpired dev provenance' deploy select-promotion
NO_ACTIVATION=1 reject 1 'Dev never activated' deploy select-promotion
REQUESTED_SHA='' ALLOW_OLDER=true reject 1 'allow_older requires an explicit SHA' deploy select-promotion

deploy promotion-artifact "$tmp/provenance.json"
grep -Fx 'artifact-id=42' "$GITHUB_OUTPUT"
grep -Fx "archive-sha256=$PROMOTE_ARCHIVE_SHA256" "$GITHUB_OUTPUT"
API_DIGEST="sha256:${DIGEST:8}1" reject 1 'metadata differs' deploy promotion-artifact "$tmp/provenance.json"
cp "$tmp/release.tar.gz" "$tmp/mismatch.tar.gz"
printf x | dd of="$tmp/mismatch.tar.gz" bs=1 seek=0 conv=notrunc status=none
reject 1 'Archive SHA-256 differs' deploy promote "$tmp/mismatch.tar.gz"
[[ ! -e $CALL_LOG ]]

: >"$GITHUB_OUTPUT"
SSH_STATUS=66 reject 66 'production ordering guard refused' deploy promote "$tmp/release.tar.gz"
[[ ! -s $GITHUB_OUTPUT ]]
target_order=$(git rev-list --count "$PROMOTE_SHA")
[[ $target_order != "$(git rev-list --count "$GITHUB_SHA")" ]]
grep -Fx "activate $PROMOTE_SHA-42 order=$target_order" "$CALL_LOG"
deploy promote "$tmp/release.tar.gz"
grep -Fx 'activated=true' "$GITHUB_OUTPUT"
ALLOW_OLDER=true deploy promote "$tmp/release.tar.gz"
grep -Fx "activate $PROMOTE_SHA-42 force" "$CALL_LOG"

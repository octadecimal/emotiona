#!/usr/bin/env bash
# Synthetic key and SSH stub only.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" RUNNER_TEMP="$tmp" GITHUB_STEP_SUMMARY="$tmp/summary"
mkdir "$tmp/release"
printf 'fixture' > "$tmp/release/scenaria-dev.zip"
export GITHUB_RUN_ID=31 ORDER=5 ATTEMPT=1 ARTIFACT=72 HOST=100.64.0.5
export GITHUB_SHA=0123456789abcdef0123456789abcdef01234567
export DIGEST=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
export DEPLOY_KNOWN_HOSTS="$HOST ssh-ed25519 fixture" DEPLOY_SSH_KEY=fixture
cat > "$tmp/ssh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ $* == *"StrictHostKeyChecking=yes"* && $* == *"GlobalKnownHostsFile=/dev/null"* ]]
[[ $* == *"scenaria-dev-deploy@$HOST activate" ]]
[[ -z ${DEPLOY_SSH_KEY-} ]]
read -r header
[[ $header == "$GITHUB_SHA $ORDER $ARTIFACT $GITHUB_RUN_ID $ATTEMPT $DIGEST" ]]
[[ $(cat) == fixture ]]
echo "${STATUS:-activated} releases/${REPLY_ORDER:-$ORDER}-$GITHUB_SHA-${REPLY_ID:-$ARTIFACT}-${REPLY_DIGEST:-$DIGEST}"
STUB
chmod 755 "$tmp/ssh"
bash deploy.sh
grep -Fq "$GITHUB_SHA" "$tmp/summary"
if REPLY_ID=77 bash deploy.sh; then exit 1; fi
old_digest=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
STATUS=already-active REPLY_ID=77 REPLY_DIGEST="$old_digest" bash deploy.sh
tail -1 "$tmp/summary" | grep -Fq "Already active $GITHUB_SHA (artifact 77, SHA-256 $old_digest)"
if STATUS=already-active REPLY_ORDER=6 bash deploy.sh; then exit 1; fi
if STATUS=already-active REPLY_DIGEST="$old_digest" bash deploy.sh; then exit 1; fi
if STATUS=already-active REPLY_ID=bad bash deploy.sh; then exit 1; fi
if ARTIFACT='' bash deploy.sh; then exit 1; fi
if DEPLOY_KNOWN_HOSTS='* ssh-ed25519 fixture' bash deploy.sh; then exit 1; fi
status=0
SSH_ORIGINAL_COMMAND='activate force' sh forced-command.sh || status=$?
[[ $status == 126 ]]
if env -u GITHUB_ACTIONS -u RUNNER_ENVIRONMENT bash test-install.sh 2>"$tmp/install-err"; then exit 1; fi
grep -Fq 'Refusing to run installer test' "$tmp/install-err"
if GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=self-hosted bash test-install.sh 2>"$tmp/install-err"; then exit 1; fi
grep -Fq 'Refusing to run installer test' "$tmp/install-err"

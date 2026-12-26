#!/usr/bin/env bash
# Rehearses the switch of www.scenaria.app on a disposable GitHub-hosted runner: the real installer,
# sshd, forced command, both receivers and one systemd unit, with an archive from each repository.
# The commands of the owner's runbook run exactly as they are written there.
# Use: rehearse-switch.sh <old checkout> <old archive> <new checkout> <new archive>
set -euo pipefail
[[ ${GITHUB_ACTIONS-} == true && ${RUNNER_ENVIRONMENT-} == github-hosted && $(uname -s) == Linux ]]
tools=$(cd "$(dirname "$0")" && pwd)
old=$(realpath "$1")/apps/hosted old_archive=$(realpath "$2")
new=$(realpath "$3")/apps/scenaria/hosted new_archive=$(realpath "$4")
work=$(mktemp -d)
root=/opt/scenaria-dev
address=100.64.0.1
step() { printf '\n== %s\n' "$*"; }
trap 'status=$?; ((status == 0)) || sudo journalctl --no-pager -n 60 -u scenaria-dev-api -u ssh; exit $status' EXIT

runbook() { python3 -B "$tools/rehearse_switch.py" runbook "$new/release/switch-to-slotbench.md" "$1" > "$work/$1.sh"; bash -euo pipefail "$work/$1.sh"; }
installed() { # old or new
  local folder=$new
  [[ $1 == new ]] || folder=$old
  sudo cmp "$folder/release/activate.py" /usr/local/lib/scenaria-dev/activate
}
healthy() {
  local answer
  answer=$(curl -fsS --max-time 5 http://127.0.0.1:3190/healthz)
  [[ $answer == "{\"sha\":\"$1\"}" ]] || { echo "live: $answer, expected $1" >&2; return 1; }
  [[ $(readlink "$root/current") == *"-$1-"* ]]
  node "$tools/rehearse-session.mjs" "$work/project"
}
# Runs the deploy script of a checkout as its CI job would.
deploy() { # <release folder> <archive> <key> <artifact ID>
  mkdir -p "$work/runner/release"
  cp "$2" "$work/runner/release/scenaria-dev.zip"
  (
    set -a
    eval "$(python3 -B "$tools/rehearse_switch.py" request "$2")"
    export ARTIFACT=$4 HOST=$address RUNNER_TEMP="$work/runner" GITHUB_STEP_SUMMARY="$work/summary"
    known=$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
    key=$(<"$3")
    export DEPLOY_KNOWN_HOSTS="$address $known" DEPLOY_SSH_KEY="$key"
    bash "$1/deploy.sh"
  )
}
refuses() { if deploy "$@" 2> "$work/refused"; then echo 'expected a refusal' >&2; return 1; fi; tail -n 1 "$work/refused"; }
# An empty request reaches the receiver only with a key that works.
key_works() {
  local answer
  answer=$(ssh -n -F /dev/null -i "$1" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no \
    -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "scenaria-dev-deploy@$address" activate 2>&1) || true
  [[ $answer == *'ValueError: invalid activation request'* ]] || { echo "$answer"; return 1; }
}

step 'Provision the server as the old guide says'
sudo install -d -m 0755 "$root"
sudo install -D -m 0755 "$(command -v node)" "$root/node/bin/node"
[[ $("$root/node/bin/node" --version) == v24.19.0 ]]
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin scenaria-dev-api
sudo install -d -m 0700 -o scenaria-dev-api -g scenaria-dev-api /var/lib/scenaria-dev
sudo install -d -m 0700 /etc/scenaria-dev
printf 'SCENARIA_ORIGIN=https://www.scenaria.app\nSCENARIA_SESSION_KEY=%s\n' "$(openssl rand -hex 32)" \
  | sudo install -m 0600 /dev/stdin /etc/scenaria-dev/api.env
for unit in scenaria-dev-api.service scenaria-dev-api.socket; do
  # The move leaves the service files alone.
  cmp "$old/dev/$unit" "$new/dev/$unit"
  sudo install -m 0644 "$old/dev/$unit" /etc/systemd/system/
done
sudo systemctl daemon-reload
for key in one two; do ssh-keygen -q -t ed25519 -N '' -C "$key" -f "$work/$key"; done
sudo bash "$old/release/install.sh" "$work/one.pub"
sudo ip address add "$address/32" dev lo
sudo systemctl start ssh
key_works "$work/one"

step 'The old repository deploys its release'
deploy "$old/release" "$old_archive" "$work/one" 11
old_sha=$(python3 -B "$tools/rehearse_switch.py" request "$old_archive" | sed -n 's/^GITHUB_SHA=//p')
new_sha=$(python3 -B "$tools/rehearse_switch.py" request "$new_archive" | sed -n 's/^GITHUB_SHA=//p')
(
  cd /
  printf 'test-test-test-test\n' | sudo -u scenaria-dev-api "$root/node/bin/node" \
    "$root/current/dist/node/apps/api/provision.js" /var/lib/scenaria-dev/scenaria.sqlite artist
)
healthy "$old_sha"
unit_before=$(systemctl cat scenaria-dev-api.service | sha256sum)

step 'A.3: add the new key'
sudo install -d -m 0700 /root/scenaria-switch
sudo install -m 0600 "$work/two.pub" /root/scenaria-switch/key.pub
if key_works "$work/two" > /dev/null; then echo 'the new key works too early' >&2; exit 1; fi
runbook add-key
key_works "$work/one"
key_works "$work/two"

step 'Undo A.3 and do it again'
runbook remove-key
key_works "$work/one"
if key_works "$work/two" > /dev/null; then echo 'the new key still works' >&2; exit 1; fi
runbook add-key
key_works "$work/two"

step 'B.2: install the new receiver'
refuses "$new/release" "$new_archive" "$work/two" 21
healthy "$old_sha"
sudo install -m 0600 "$new/release/activate.py" /root/scenaria-switch/activate.py
runbook install-receiver
installed new
healthy "$old_sha"

step 'Undo B.2 before any deploy, and do it again'
runbook restore-receiver
installed old
deploy "$old/release" "$old_archive" "$work/one" 11 > "$work/again"
grep -F 'Already active' "$work/again"
runbook install-receiver
installed new

step 'A first release from here that does not start: the server returns to the old one by itself'
python3 -B "$tools/rehearse_switch.py" change "$new_archive" "$work/broken.zip" "$(printf 'b%.0s' {1..40})" 1 broken
refuses "$new/release" "$work/broken.zip" "$work/two" 22
healthy "$old_sha"
[[ $(sudo ls "$root/releases" | wc -l) == 1 ]]

step 'The undo starts while the first deploy from here is finishing: it waits, and changes nothing'
fragile=$(printf 'f%.0s' {1..40})
python3 -B "$tools/rehearse_switch.py" change "$new_archive" "$work/fragile.zip" "$fragile" -1 fragile
deploy "$new/release" "$work/fragile.zip" "$work/two" 30 > "$work/race" 2>&1 &
race=$!
for ((attempt = 0; attempt < 200; attempt++)); do
  sudo flock --nonblock "$root/.activate.lock" true || break
  sleep 0.05
done
((attempt < 200)) || { echo 'the deploy never held the lock' >&2; exit 1; }
kill -0 "$race"
if runbook restore-receiver 2> "$work/undo"; then echo 'the undo went ahead' >&2; exit 1; fi
cat "$work/undo"
grep -F 'The live release is from octadecimal/slotbench. Nothing changed.' "$work/undo" > /dev/null
wait "$race"
cat "$work/race"
installed new
healthy "$fragile"

step 'That release crashes until systemd gives up, and strange entries lie in releases/'
sudo -u scenaria-dev-api touch /var/lib/scenaria-dev/crash
sudo systemctl kill --signal=KILL scenaria-dev-api.service
# systemd tries again after 100 ms, so three looks in a row without a start mean that it gave up.
for ((attempt = 0, still = 0; attempt < 60 && still < 3; attempt++)); do
  # Visitors keep coming, which wakes the socket.
  curl -fs --max-time 1 http://127.0.0.1:3190/healthz > /dev/null || true
  case $(systemctl show scenaria-dev-api.service --property=ActiveState --value) in
    failed | inactive) still=$((still + 1)) ;;
    *) still=0 ;;
  esac
  sleep 0.4
done
systemctl show scenaria-dev-api.service scenaria-dev-api.socket --property=Id,ActiveState,Result
((still == 3))
if sudo systemctl restart scenaria-dev-api.service 2> "$work/restart"; then
  echo 'systemd still starts it, so this rehearses nothing' >&2
  exit 1
fi
sudo mkdir "$root/releases/stray"
printf 'x\n' | sudo tee "$root/releases/notes.txt" > /dev/null
# Looks like an old release, but the receiver did not make it.
sudo mkdir "$root/releases/9-$(printf 'e%.0s' {1..40})-9-$(printf 'e%.0s' {1..64})"
runbook point-back
healthy "$old_sha"
[[ -d $root/releases/stray && -f $root/releases/notes.txt ]]
# A second run does no harm.
runbook point-back
healthy "$old_sha"

step 'From there, the old repository can deploy again'
runbook restore-receiver
installed old
deploy "$old/release" "$old_archive" "$work/one" 11 > "$work/again"
grep -F 'Already active' "$work/again"
runbook install-receiver
installed new
sudo rm /var/lib/scenaria-dev/crash

step 'The first release from here'
deploy "$new/release" "$new_archive" "$work/two" 23
healthy "$new_sha"

step 'The same job again changes nothing, and the old repository can no longer deploy'
deploy "$new/release" "$new_archive" "$work/two" 23 | grep -F 'Already active'
refuses "$old/release" "$old_archive" "$work/one" 12
healthy "$new_sha"

step 'A later release that does not start: the server returns to the first one from here'
refuses "$new/release" "$work/broken.zip" "$work/two" 24
healthy "$new_sha"

step "Point back to the old repository's last release"
runbook point-back
healthy "$old_sha"

step 'A later release from here deploys over it'
later=$(printf 'c%.0s' {1..40})
python3 -B "$tools/rehearse_switch.py" change "$new_archive" "$work/later.zip" "$later" 2
deploy "$new/release" "$work/later.zip" "$work/two" 25
healthy "$later"
[[ $(systemctl cat scenaria-dev-api.service | sha256sum) == "$unit_before" ]]

step 'After another deploy the old release is gone, and both ways back refuse without a change'
last=$(printf 'd%.0s' {1..40})
python3 -B "$tools/rehearse_switch.py" change "$new_archive" "$work/last.zip" "$last" 3
deploy "$new/release" "$work/last.zip" "$work/two" 26
if runbook restore-receiver 2> "$work/undo"; then echo 'the undo went ahead' >&2; exit 1; fi
installed new
if runbook point-back 2> "$work/undo"; then echo 'pointed back to nothing' >&2; exit 1; fi
tail -n 1 "$work/undo"
healthy "$last"

step 'Take the new key out'
runbook remove-key
key_works "$work/one"
if key_works "$work/two"; then echo 'the new key still works' >&2; exit 1; fi

step 'The worker entry of each release reaches its server'
for archive in "$old_archive" "$new_archive"; do
  mkdir "$work/worker"
  (cd "$work/worker" && python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall()' "$archive")
  status=0
  (cd "$work/worker" && env -i "$root/node/bin/node" dist/node/apps/worker/server.js) 2> "$work/worker.log" || status=$?
  [[ $status == 1 ]]
  grep -F 'Set SCENARIA_DATABASE and SCENARIA_COMFY_ORIGIN' "$work/worker.log" | head -n 1
  rm -r "$work/worker"
done
echo 'Every step of the switch and each way back worked.'

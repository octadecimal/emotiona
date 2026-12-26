#!/usr/bin/env bash
# Rehearses the switch of www.scenaria.app on a disposable GitHub-hosted runner: the real installer,
# sshd, forced command, both receivers and one systemd unit, with an archive from each repository.
# The commands of the owner's runbook run as they are written there, with the commits filled in.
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
trap 'status=$?; ((status == 0)) || sudo journalctl --no-pager -n 40 -u scenaria-dev-api -u ssh; exit $status' EXIT

runbook() { # <name> [commit]
  # Two steps may run at the same time, so each has a file of its own.
  python3 -B "$tools/rehearse_switch.py" runbook "$new/release/switch-to-slotbench.md" "$1" \
    | sed "s/<\(old\|merged\) commit>/${2-}/" > "$work/step-$1.sh"
  bash -euo pipefail "$work/step-$1.sh"
}
# What the steps may change. A step that stops must leave all of it alone.
things() {
  readlink "$root/current"
  sudo sha256sum /usr/local/lib/scenaria-dev/activate /usr/local/lib/scenaria-dev/.ssh/authorized_keys
  sudo find /root/scenaria-switch -type f -exec sha256sum {} + | sort
  sudo ls -A /usr/local/lib/scenaria-dev /usr/local/lib/scenaria-dev/.ssh
}
stops() { # <reason> <name> [commit]
  local before
  before=$(things)
  if runbook "${@:2}" > "$work/stopped" 2>&1; then cat "$work/stopped"; echo "$2 went ahead" >&2; exit 1; fi
  grep -E '^(Stopped: |Changed: |Nothing changed\.$)' "$work/stopped"
  grep -qF -- "$1" "$work/stopped" || { cat "$work/stopped"; echo "expected: $1" >&2; exit 1; }
  [[ $(things) == "$before" ]] || { echo "$2 stopped, but changed something" >&2; exit 1; }
}
installed() { # old or new
  local folder=$new
  [[ $1 == new ]] || folder=$old
  sudo cmp "$folder/release/activate.py" /usr/local/lib/scenaria-dev/activate
}
healthy() {
  local answer
  answer=$(curl -fsS --max-time 5 http://127.0.0.1:3190/healthz)
  [[ $answer == "{\"sha\":\"$1\"}" ]] || { echo "live: $answer, expected $1" >&2; exit 1; }
  [[ $(readlink "$root/current") == *"-$1-"* ]]
  node "$tools/rehearse-session.mjs" "$work/project"
}
copy() { python3 -B "$tools/rehearse_switch.py" change "$@"; }
sha() { head -c 40 /dev/zero | tr '\0' "$1"; }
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
refuses() { # <reason> and what deploy takes
  if deploy "${@:2}" > "$work/refused" 2>&1; then echo 'expected a refusal' >&2; exit 1; fi
  grep -F -- "$1" "$work/refused" | tail -n 1
}
again() { deploy "$@" > "$work/again"; grep -F 'Already active' "$work/again"; }
# An empty request reaches the receiver only with a key that works.
try_key() {
  ssh -n -F /dev/null -i "$work/$1" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=no \
    -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "scenaria-dev-deploy@$address" activate 2>&1 || true
}
keys() { # the keys that work, of old and new
  local key
  for key in old new; do
    if [[ " $* " == *" $key "* ]]; then
      [[ $(try_key "$key") == *'ValueError: invalid activation request'* ]] || { echo "the $key key does not work" >&2; exit 1; }
    else
      [[ $(try_key "$key") == *'Permission denied'* ]] || { echo "the $key key still works" >&2; exit 1; }
    fi
  done
  echo "Keys that work: $*"
}
switch_again() { # <live old commit>
  runbook add-key > /dev/null
  runbook install "$1" > /dev/null
  installed new
  keys old new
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
for key in old new; do ssh-keygen -q -t ed25519 -N '' -C "$key" -f "$work/$key"; done
sudo bash "$old/release/install.sh" "$work/old.pub"
sudo ip address add "$address/32" dev lo
sudo systemctl start ssh
unit_before=$(systemctl cat scenaria-dev-api.service | sha256sum)

step 'The old repository deploys two releases'
old_sha=$(python3 -B "$tools/rehearse_switch.py" request "$old_archive" | sed -n 's/^GITHUB_SHA=//p')
new_sha=$(python3 -B "$tools/rehearse_switch.py" request "$new_archive" | sed -n 's/^GITHUB_SHA=//p')
copy "$old_archive" "$work/older.zip" "$(sha 1)" -1
deploy "$old/release" "$work/older.zip" "$work/old" 10
(
  cd /
  printf 'test-test-test-test\n' | sudo -u scenaria-dev-api "$root/node/bin/node" \
    "$root/current/dist/node/apps/api/provision.js" /var/lib/scenaria-dev/scenaria.sqlite artist
)
healthy "$(sha 1)"
deploy "$old/release" "$old_archive" "$work/old" 11
healthy "$old_sha"

step 'A.3: look, add the new key, repeat it, undo it, add it again'
sudo install -d -m 0700 /root/scenaria-switch
sudo install -m 0600 "$new/release/switch.py" /root/scenaria-switch/switch.py
sudo install -m 0600 "$work/new.pub" /root/scenaria-switch/key.pub
runbook check
runbook undo > /dev/null
keys old
runbook add-key
runbook add-key > /dev/null
keys old new
runbook undo
keys old
runbook add-key > /dev/null

step 'B.2 stops before it replaces the receiver, and the way out works'
stops "the live release is $old_sha, not $(sha 9)" install "$(sha 9)"
receiver=/usr/local/lib/scenaria-dev/activate
sudo systemctl stop scenaria-dev-api.service
stops 'does not answer' add-key
sudo systemctl start scenaria-dev-api.service
runbook check > /dev/null
echo '# changed' | sudo tee -a "$receiver" > /dev/null
for name in check add-key undo point-back; do stops 'neither of the two reviewed ones' "$name"; done
stops 'neither of the two reviewed ones' install "$old_sha"

step 'The receiver is not a known one: back to normal with nothing but the runbook'
printf 'half a file' | sudo tee /root/scenaria-switch/activate.py > /dev/null
stops "the one of octadecimal/scenaria, with SHA-256 $(sha256sum "$old/release/activate.py" | cut -d' ' -f1)" repair
sudo install -m 0600 "$new/release/activate.py" /root/scenaria-switch/activate.py
stops 'the one of octadecimal/scenaria' repair
# What the runbook downloads is this file at the old commit.
sudo install -m 0600 "$old/release/activate.py" /root/scenaria-switch/activate.py
runbook repair
runbook repair > /dev/null
installed old
sudo sh -c 'tail -n 1 /root/scenaria-switch/unknown-receiver-*' | grep -x '# changed'
healthy "$old_sha"
runbook undo
installed old
keys old
again "$old/release" "$old_archive" "$work/old" 11

step 'B.2: install the new receiver, repeat it, undo it, install it again'
runbook add-key > /dev/null
refuses 'release provenance mismatch' "$new/release" "$new_archive" "$work/new" 21
runbook install "$old_sha"
runbook install "$old_sha" > /dev/null
installed new
healthy "$old_sha"
runbook undo
installed old
again "$old/release" "$old_archive" "$work/old" 11
switch_again "$old_sha"

step 'A first release from here that does not start: the server returns to the old one by itself'
copy "$new_archive" "$work/broken.zip" "$(sha b)" 1 broken
refuses 'did not become healthy' "$new/release" "$work/broken.zip" "$work/new" 22
healthy "$old_sha"

step 'The old release is linked but cannot start: the undo says so, and changes nothing until it answers'
sudo mv /etc/scenaria-dev/api.env /etc/scenaria-dev/api.env.away
sudo systemctl stop scenaria-dev-api.service scenaria-dev-api.socket
stops 'is linked, but does not answer' undo
installed new
sudo mv /etc/scenaria-dev/api.env.away /etc/scenaria-dev/api.env
runbook undo
installed old
healthy "$old_sha"
switch_again "$old_sha"

step 'The undo starts while the first deploy from here is finishing: it waits, and changes nothing'
copy "$new_archive" "$work/fragile.zip" "$(sha f)" -2 fragile
deploy "$new/release" "$work/fragile.zip" "$work/new" 30 > "$work/race" 2>&1 &
race=$!
for ((attempt = 0; attempt < 200; attempt++)); do
  sudo flock --nonblock "$root/.activate.lock" true || break
  sleep 0.05
done
((attempt < 200)) || { echo 'the deploy never held the lock' >&2; exit 1; }
kill -0 "$race"
runbook check > "$work/check" 2>&1 &
check=$!
if runbook undo > "$work/undo" 2>&1; then cat "$work/undo"; echo 'the undo went ahead' >&2; exit 1; fi
grep -F 'An activation is running. Waiting for it.' "$work/undo"
grep -F 'Run point-back first' "$work/undo"
wait "$race"
wait "$check"
# Never one release's link with another one's answer.
grep -F 'Waiting for it' "$work/check"
grep -F "Linked release: $(sha f)" "$work/check"
grep -F "The site answers as: $(sha f)" "$work/check"
cat "$work/race"
installed new
healthy "$(sha f)"

step 'That release crashes until systemd gives up, and strange entries lie in releases/'
sudo -u scenaria-dev-api touch /var/lib/scenaria-dev/crash-f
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
runbook point-back
healthy "$old_sha"
runbook point-back > /dev/null
healthy "$old_sha"
sudo rm /var/lib/scenaria-dev/crash-f

step 'From there, the undo works and the old repository deploys its next release'
runbook undo
installed old
keys old
next=$(sha 2)
copy "$old_archive" "$work/next.zip" "$next" 1 fragile
deploy "$old/release" "$work/next.zip" "$work/old" 12
healthy "$next"
switch_again "$next"

step 'The host loses the receiver after the first deploy went live, before it removes an old release'
copy "$new_archive" "$work/slow.zip" "$(sha 5)" -1 slow
deploy "$new/release" "$work/slow.zip" "$work/new" 31 > "$work/killed" 2>&1 &
killed=$!
for ((attempt = 0; attempt < 600; attempt++)); do
  if [[ $(readlink "$root/current") == *"-$(sha 5)-"* ]]; then break; fi
  sleep 0.05
done
# Only the receiver itself, and not the sudo that names it here.
sudo pkill --signal KILL --full "^/usr/bin/python3 -I $receiver\$"
if wait "$killed"; then echo 'the deploy survived' >&2; exit 1; fi
for ((attempt = 0; attempt < 60; attempt++)); do
  if curl -fs --max-time 1 http://127.0.0.1:3190/healthz | grep -qF "$(sha 5)"; then break; fi
  sleep 0.5
done
healthy "$(sha 5)"
sudo ls "$root/releases"
[[ $(sudo grep -l '"octadecimal/scenaria"' "$root"/releases/*/PROVENANCE.json | wc -l) == 2 ]]
stops 'Run point-back first' undo

step 'point-back is cut off after it changed the link, and the old release cannot start'
sudo -u scenaria-dev-api touch /var/lib/scenaria-dev/crash-2
runbook point-back > "$work/cut" 2>&1 &
cut=$!
for ((attempt = 0; attempt < 1200; attempt++)); do
  if [[ $(readlink "$root/current") == *"-$next-"* ]]; then break; fi
  sleep 0.05
done
sudo pkill --signal KILL --full '^python3 -I -B /root/scenaria-switch/switch.py'
if wait "$cut"; then echo 'point-back survived' >&2; exit 1; fi
[[ $(readlink "$root/current") == *"-$next-"* ]]
if runbook check > "$work/check" 2>&1; then echo 'the old release answers' >&2; exit 1; fi
cat "$work/check"
grep -F 'A point-back did not finish. Run it again.' "$work/check"
stops 'Run it again first' undo
if runbook point-back > "$work/cut" 2>&1; then echo 'the old release answers' >&2; exit 1; fi
tail -n 2 "$work/cut"
grep -F 'is linked again. It answers' "$work/cut" > /dev/null
healthy "$(sha 5)"
sudo rm /var/lib/scenaria-dev/crash-2

step 'Neither release can start: point-back says so, and links the same one as before'
sudo mv /etc/scenaria-dev/api.env /etc/scenaria-dev/api.env.away
stops 'does not answer either' point-back
sudo mv /etc/scenaria-dev/api.env.away /etc/scenaria-dev/api.env

step 'Then it goes back to exactly the release that was live, of the two old ones'
runbook point-back
healthy "$next"

step 'The first good release from here'
deploy "$new/release" "$new_archive" "$work/new" 23
healthy "$new_sha"
stops "the live release is $new_sha, not $(sha 9)" finish "$(sha 9)"

step 'A release from here is live: repair refuses the old receiver, and corrects a server that has it'
echo '# changed' | sudo tee -a "$receiver" > /dev/null
sudo install -m 0600 "$old/release/activate.py" /root/scenaria-switch/activate.py
stops "the one of octadecimal/slotbench, with SHA-256 $(sha256sum "$new/release/activate.py" | cut -d' ' -f1)" repair
# The state that an earlier repair would have left.
sudo install -m 0755 "$old/release/activate.py" "$receiver"
stops 'no old release is recorded' point-back
stops 'Run point-back first' undo
stops 'already from octadecimal/slotbench' install "$next"
stops 'the one of octadecimal/slotbench' repair
sudo install -m 0600 "$new/release/activate.py" /root/scenaria-switch/activate.py
runbook repair
runbook repair > /dev/null
installed new
healthy "$new_sha"

step 'The old key goes'
runbook finish "$new_sha"
runbook finish "$new_sha" > /dev/null
keys new
refuses 'Permission denied' "$old/release" "$work/next.zip" "$work/old" 12
healthy "$new_sha"
again "$new/release" "$new_archive" "$work/new" 23

step 'A later release that does not start: the server returns to the first one from here'
refuses 'did not become healthy' "$new/release" "$work/broken.zip" "$work/new" 24
healthy "$new_sha"

step 'All the way back after the old key went'
runbook point-back > /dev/null
healthy "$next"
runbook undo
installed old
keys old
again "$old/release" "$work/next.zip" "$work/old" 12
switch_again "$next"

step 'After the second deploy from here the old release is gone, and both ways back stop'
copy "$new_archive" "$work/later.zip" "$(sha c)" 2
copy "$new_archive" "$work/last.zip" "$(sha d)" 3
deploy "$new/release" "$work/later.zip" "$work/new" 25
deploy "$new/release" "$work/last.zip" "$work/new" 26
stops 'no longer on the server' point-back
stops 'Run point-back first' undo
runbook finish "$(sha d)"
keys new
healthy "$(sha d)"
[[ -d $root/releases/stray && -f $root/releases/notes.txt ]]
[[ $(systemctl cat scenaria-dev-api.service | sha256sum) == "$unit_before" ]]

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

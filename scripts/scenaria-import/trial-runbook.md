# Switch deployments to this repository

The owner's steps for checklists A and B of [Scenaria's move](../../../../docs/plans/scenaria-move.md#owner-checklist).
Only the owner takes them. The site stays up throughout. Replace every `<...>` on your own
machine, and keep the values out of files, chats and pull requests.

Run the `gh` commands in PowerShell or a shell on your computer. Run the server commands in an
administrator session on the server. A rehearsal on a disposable server runs the marked server
commands exactly as they are here, with an archive from each repository.

## A. Before the freeze

Nothing here changes the live site. To undo it, delete the environment, the identity and the new
key line.

### 1. The environment

```sh
gh api -X PUT repos/octadecimal/slotbench/environments/scenaria-dev -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"
gh api -X POST repos/octadecimal/slotbench/environments/scenaria-dev/deployment-branch-policies -f name=main -f type=branch
```

Expect one branch policy, `main`, under **Settings > Environments > scenaria-dev**. Leave Emotiona's
`dev` and `production` alone.

### 2. The Tailscale identity

1. Read the start of the subject. Expect `use_default` and `use_immutable_subject` to be `true`.
   Change nothing there.

   ```sh
   gh api repos/octadecimal/slotbench/actions/oidc/customization/sub
   ```

2. In the Tailscale console, create a federated identity for GitHub's issuer with these values:

   | Field | Value |
   | --- | --- |
   | Subject | `<sub_claim_prefix>:environment:scenaria-dev` |
   | Custom claim `ref` | `refs/heads/main` |
   | Tag | `tag:scenaria-dev-deploy`, as today |
   | Scope | The same as the old identity |

3. Save it, reopen it, and check the subject and the claim. The console has discarded a changed
   subject before.

### 3. The deploy key

1. On your computer, make a key without a passphrase in a private folder. Use Git Bash or another
   POSIX shell, because PowerShell's versions pass the empty passphrase differently:

   ```sh
   ssh-keygen -t ed25519 -N '' -C scenaria-dev-deploy -f "<private folder>/scenaria-dev-deploy"
   ssh-keygen -y -P '' -f "<private folder>/scenaria-dev-deploy"
   ```

   Expect the second command to print the public key.

2. Copy only `scenaria-dev-deploy.pub` to the server, as `/root/scenaria-switch/key.pub`. Make that
   folder with `sudo install -d -m 0700 /root/scenaria-switch`. Keep a second administrator session
   open while you change the file with the keys.

3. On the server, add the key as a second line. This keeps a copy of the old file, and takes
   everything before the key from the old line.

<!-- rehearsed: add-key -->
```sh
sudo bash -euo pipefail <<'EOF'
umask 077
keys=/usr/local/lib/scenaria-dev/.ssh/authorized_keys
work=/root/scenaria-switch
test "$(grep -c '' "$keys")" = 1
test ! -e "$work/authorized_keys.before"
limits=$(sed -n 's/^\(from=.*"\) ssh-ed25519 .*$/\1/p' "$keys")
key=$(tr -d '\r' < "$work/key.pub" | cut -d' ' -f1,2)
test -n "$limits"
[[ $key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]]
cp -p "$keys" "$work/authorized_keys.before"
{ cat "$keys"; printf '%s %s\n' "$limits" "$key"; } > "$work/authorized_keys.next"
install -m 0644 -o root -g root "$work/authorized_keys.next" "$keys"
ssh-keygen -lf "$keys"
sed 's/ ssh-ed25519 .*//' "$keys" | uniq -c
EOF
```

   Expect two fingerprints, and one last line that starts with `2`: both keys have the same limits.

4. Check that an administrator can still sign in, in a new session.

5. Try the new key from a computer that may reach the server's SSH port over the tailnet. An empty
   request changes nothing:

   ```sh
   ssh -n -i "<private folder>/scenaria-dev-deploy" -o IdentitiesOnly=yes "scenaria-dev-deploy@<server's Tailscale IP>" activate
   ```

   Expect `ValueError: invalid activation request`. `Permission denied` means that the key is wrong.

To take the key out again, on the server:

<!-- rehearsed: remove-key -->
```sh
sudo bash -euo pipefail <<'EOF'
keys=/usr/local/lib/scenaria-dev/.ssh/authorized_keys
before=/root/scenaria-switch/authorized_keys.before
install -m 0644 -o root -g root "$before" "$keys"
cmp "$before" "$keys"
rm "$before"
ssh-keygen -lf "$keys"
EOF
```

   Expect one fingerprint, the old key's.

### 4. The variables and the key

```sh
gh variable get SCENARIA_DEV_DEPLOY_HOST --repo octadecimal/scenaria --env dev
gh variable get SCENARIA_DEV_DEPLOY_KNOWN_HOSTS --repo octadecimal/scenaria --env dev
gh variable set SCENARIA_DEV_DEPLOY_HOST --repo octadecimal/slotbench --env scenaria-dev --body "<the first value>"
gh variable set SCENARIA_DEV_DEPLOY_KNOWN_HOSTS --repo octadecimal/slotbench --env scenaria-dev --body "<the second value>"
gh variable set TS_OIDC_CLIENT_ID --repo octadecimal/slotbench --env scenaria-dev --body "<the new identity's client ID>"
gh variable set TS_OIDC_AUDIENCE --repo octadecimal/slotbench --env scenaria-dev --body "<the new identity's audience>"
```

Set the private key in a POSIX shell, such as Git Bash, so that its line endings stay as they are:

```sh
gh secret set SCENARIA_DEV_DEPLOY_SSH_KEY --repo octadecimal/slotbench --env scenaria-dev < "<private folder>/scenaria-dev-deploy"
```

Then check:

```sh
gh variable list --repo octadecimal/slotbench --env scenaria-dev
gh secret list --repo octadecimal/slotbench --env scenaria-dev
gh variable list --repo octadecimal/slotbench
```

Expect four variables and one secret in the environment. `SCENARIA_DEV_DEPLOY_ENABLED` must not be in
the last list yet.

## B. During the freeze

Start when the build says that the final import is green, every comparison passes and no deploy is
running.

### 1. Turn off the old deploys

```sh
gh variable set SCENARIA_DEV_DEPLOY_ENABLED --repo octadecimal/scenaria --body false
gh run list --repo octadecimal/scenaria --branch master --limit 5
```

Expect every run to be `completed`.

### 2. Install the receiver

It differs from the installed file only in the repository name that it accepts. In Git Bash or another
POSIX shell, get the reviewed file from the pull request's final head, which the build names.
PowerShell can change its line endings.

```sh
gh api -H "Accept: application/vnd.github.raw" "repos/octadecimal/slotbench/contents/apps/scenaria/hosted/release/activate.py?ref=<head>" > activate.py
```

Copy it to the server as `/root/scenaria-switch/activate.py`. On the server:

<!-- rehearsed: install-receiver -->
```sh
sudo bash -euo pipefail <<'EOF'
umask 077
live=/usr/local/lib/scenaria-dev/activate
work=/root/scenaria-switch
sed 's|repository="octadecimal/scenaria"|repository="octadecimal/slotbench"|' "$live" | cmp - "$work/activate.py"
test ! -e "$work/activate.before"
cp -p "$live" "$work/activate.before"
install -m 0755 -o root -g root "$work/activate.py" "$live"
diff "$work/activate.before" "$live" || true
"$live" < /dev/null 2>&1 | tail -n 1 || true
EOF
```

Expect one changed line, and then `ValueError: invalid activation request`: the new receiver starts
and refuses an empty request. If `cmp` reports a difference, stop. Nothing was installed, and the
installed file is not the one that was reviewed.

### 3. Turn on deploys here

```sh
gh variable set SCENARIA_DEV_DEPLOY_ENABLED --repo octadecimal/slotbench --body true
```

Nothing deploys until the move merges.

## Going back

### Before the first deploy from here succeeds

1. Turn off deploys here. A job that has started does not read this switch again.

   ```sh
   gh variable set SCENARIA_DEV_DEPLOY_ENABLED --repo octadecimal/slotbench --body false
   ```

2. Look for a deploy that is still running:

   ```sh
   gh run list --repo octadecimal/slotbench --workflow CI --branch main --limit 10
   gh run view <run> --repo octadecimal/slotbench
   ```

   For each run that is not `completed`, wait until its `deploy_scenaria` job has ended or was skipped.
   Cancel a run with `gh run cancel <run> --repo octadecimal/slotbench` only if you cannot wait. That
   also stops Emotiona's deploy in the same run, and the server still finishes an activation that has
   begun.

3. On the server, put the old receiver back. This waits for an activation that is under way, and
   does nothing unless the old repository's release is live:

<!-- rehearsed: restore-receiver -->
```sh
sudo bash -euo pipefail <<'EOF'
live=/usr/local/lib/scenaria-dev/activate
before=/root/scenaria-switch/activate.before
exec 9>> /opt/scenaria-dev/.activate.lock
flock --wait 600 9 || { echo 'An activation is still running. Nothing changed.' >&2; exit 1; }
repository=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["repository"])' /opt/scenaria-dev/current/PROVENANCE.json)
if [[ $repository != octadecimal/scenaria ]]; then
  echo "The live release is from $repository. Nothing changed. Follow \"After the first deploy from here succeeded\" instead." >&2
  exit 1
fi
install -m 0755 -o root -g root "$before" "$live"
cmp "$before" "$live"
rm "$before"
echo 'The old receiver is back, and the old release is live.'
EOF
```

   Go on only after the last line says so.

4. Turn on the old deploys:

   ```sh
   gh variable set SCENARIA_DEV_DEPLOY_ENABLED --repo octadecimal/scenaria --body true
   ```

5. If the move has merged, revert it here with a pull request: use **Revert** on the merged one. Until
   that merges, leave the switch from step 1 off.

### After the first deploy from here succeeded

The server refuses the old repository's releases then, because their order is lower. Normally, go back
by reverting a change here, which deploys like any other.

In an emergency, the server can point back to the old repository's last release. It keeps that one until
the second deploy from here. Follow steps 1 and 2 above first, or the next deploy replaces it. Then, on
the server:

<!-- rehearsed: point-back -->
```sh
sudo python3 -I -B - <<'EOF'
import importlib.machinery, importlib.util, json, os
os.umask(0o022)
loader = importlib.machinery.SourceFileLoader("activate", "/usr/local/lib/scenaria-dev/activate")
activate = importlib.util.module_from_spec(importlib.util.spec_from_loader("activate", loader))
loader.exec_module(activate)
root = activate.ROOT

def is_old(path):
    # Only releases that the receiver made, as when it removes old ones.
    name, marker = f"releases/{path.name}", path / ".installed"
    return (activate.re.fullmatch(activate.TARGET, name) and not path.is_symlink()
            and marker.is_file() and marker.read_text() == name
            and json.loads((path / "PROVENANCE.json").read_bytes())["repository"] == "octadecimal/scenaria")

with activate.lock(root):
    old = [f"releases/{path.name}" for path in (root / "releases").iterdir() if is_old(path)]
    assert len(old) == 1, f"expected one release of the old repository: {old}"
    activate.check_schema(root / old[0], root / activate.current(root))
    activate.switch(root, old[0])
    # After too many crashes systemd refuses to start the service, and the socket that it needs, until
    # this. A unit that is not loaded has nothing to reset, which is no reason to stop.
    activate.subprocess.run(["/usr/bin/systemctl", "reset-failed", activate.UNIT, "scenaria-dev-api.socket"])
    activate.service("restart")
    assert activate.healthy((root / old[0] / "REVISION").read_text().strip()), "the old release is not healthy"
    print("live:", activate.current(root))
EOF
```

Expect `live:` and the old release. You can run it again if it stopped. `BlockingIOError` means that an
activation is under way: wait and run it again. To deploy from the old repository again, continue with
steps 3 to 5 above.

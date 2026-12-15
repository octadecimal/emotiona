# VPS deploy

These files install and run Emotiona releases on the VPS.
CI builds `emotiona-release.tar.gz` and sends it over SSH to the activation script.
The tunnel that carries `emotiona.app` to the API is described under [Cloudflare Tunnel](#cloudflare-tunnel).

## Files

| File                       | Installed as                                | Purpose                                                          |
| -------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `install.sh`               | run once from a copy of this folder         | Creates users, directories, sshd and sudo rules, and the unit.   |
| `activate-release.sh`      | `/usr/local/lib/emotiona/activate-release`  | Validates, installs, starts, and checks one release.             |
| `deploy-command.sh`        | `/usr/local/lib/emotiona/deploy-command`    | SSH forced command for `emotiona-deploy`.                        |
| `emotiona.service`         | `/etc/systemd/system/emotiona.service`      | Hardened systemd unit for `emotiona-api`.                        |
| `cloudflared.yml`          | `/etc/cloudflared/config.yml`               | Credential-free Cloudflare Tunnel config for `emotiona.app`.     |
| `test-activate-release.sh` | not installed                               | Tests both scripts with a stub service.                          |

## Install

Copy this folder to the server and run the installer as root with the deploy public key.
The key file must hold one `ssh-ed25519 <base64> [comment]` line.

```sh
scp -r deploy/vps emotiona:/tmp/emotiona-vps
ssh emotiona 'cd /tmp/emotiona-vps && sudo ./install.sh /path/to/deploy-key.pub'
```

Each item prints `unchanged` or `updated`, so the installer can run again safely.
It enables the service but never starts it, because activation does that.
If the unit changed while the service runs, restart the service to apply it.

### Before enabling release updates

Install the updated `activate-release.sh` with the installer above **before** enabling the changelog on the VPS.
The helper lives outside the archive, so shipping a new binary alone cannot update it.
If the release is already running, repeat activation with the same ID and archive to run verification and publish readiness.
Never create the marker by hand.

Configure the reverse proxy and CDN to bypass caching for `/api/changelog` on every status.
Forward cookies and preserve `Vary: Cookie` and `Cache-Control: private, no-store`.
Revalidate signed-in HTML on every navigation, including deep links, and never store the signed-out page.
Keep the one-year immutable cache for hashed assets under `/assets/`.

## Activation

`activate-release <sha>-<artifact id>` reads the gzip tar archive on stdin.
Its first stdout line is always `helper activate-release sha256=<64 hex>`, the SHA-256 of the installed script itself.
It is printed before the arguments are checked and before the lock, so CI can tell which helper version ran.

1. It takes a lock, so only one activation runs at a time.
   After the archive is read it ignores SIGHUP and SIGPIPE, and once the swap is about to happen it ignores SIGINT and SIGTERM too.
   A dropped SSH connection or a cancelled job therefore cannot leave an unverified release current.
2. It rejects archives over 256 MiB, then validates and extracts them with one Python `tarfile` parser.
   Only regular files and directories under `bin`, `web`, and `release.txt` are allowed.
   Absolute paths, `..`, links, duplicates, and a `release.txt` that is not exactly the sha plus one newline are rejected.
3. It sets root ownership with group `emotiona`, modes 0750 for directories and the binary, 0640 for files, and writes `release.env`.
4. It moves the release to `/opt/emotiona/releases/<id>`, clears the previous readiness marker before switching releases and swaps `/opt/emotiona/current` atomically.
5. It restarts the service and waits up to 30 seconds in total for `/api/health` to report the new SHA.
   Then it requires a signed-out `/` to match the release's `web/sign-in.html` byte for byte.
   The archive must therefore contain `web/sign-in.html` as well as `web/index.html`.
6. While still holding the lock, it atomically publishes `/opt/emotiona/ready-release` with the verified `<sha>-<artifact id>` and a newline.
   The service group can read the marker outside the web tree.
7. On failure, including a failure to publish the marker, it points `current` back at the previous release, restarts, and checks that release before restoring its readiness.
   With no previous release it stops the service and removes `current`.
8. On success it keeps the five newest releases, never removing the current or previous one.

Re-activating the current ID clears readiness and repeats the checks without a restart.
If verification or publication fails, the feed stays unavailable until a successful activation.
An older archive can still pass the health and page checks. Without the private snapshot and a supporting API it offers no update.

| Exit code | Meaning                                                    |
| --------- | ---------------------------------------------------------- |
| 0         | Activated, or the current release re-checked fine.         |
| 1         | Activation failed; rolled back, or no previous release.    |
| 2         | Activation failed and the rollback failed too.             |
| 64        | Bad usage or argument.                                     |
| 65        | Archive rejected; nothing changed.                         |
| 75        | Another activation holds the lock.                         |
| 126       | Forced command refused the SSH command.                    |

## Forced command

The `emotiona-deploy` key can only run `deploy-command`.
It accepts exactly one command, `activate <40 lowercase hex>-<1 to 20 digit artifact id>`, and runs `sudo -n /usr/local/lib/emotiona/activate-release <id>` with stdin passed through.
There is no environment override, so the command and paths are fixed.
Anything else is refused with exit 126.
The first line of stdout is the helper line, `helper activate-release sha256=<64 hex>`.
The last line of stdout on success is:

```text
activated <id> release=<sha> index-sha256=<hex>
```

`index-sha256` is the SHA-256 of the signed-out `/`, which equals the release's `web/sign-in.html` (not `web/index.html`).
The forced command accepts nothing else, so CI (hosting/4) cannot run its own health or page checks over SSH.
Instead it parses the last stdout line of the activation, checks `release` equals the commit sha, and compares `index-sha256` with the SHA-256 of the archive's own `web/sign-in.html`.
The activation has already checked `/api/health` and the signed-out `/` on the server, and rolled back if either failed, so a non-zero exit or a mismatch means the deploy failed.

## Updating the server setup

**Re-run install.sh from the PR head just before merging a PR that changes deploy/vps/.**

The deploy job compares the helper's hash with `deploy/vps/activate-release.sh` at the deploying commit and fails with exit 3 until the server runs that helper.
This covers `activate-release.sh`, `deploy-command.sh`, `emotiona.service`, and `install.sh` itself.
Install from the PR head, then merge, so the helper is already current when the release deploys.
This agrees with "Before enabling release updates" above: that section names the first install, and this rule applies to every later change.

The helper's first line is backward compatible.
An older `deploy.sh` reads only the last line, so installing a newer helper early does not break deploys driven by an older `deploy.sh`.

If the hash differs, or the helper prints no line, the job fails with exit 3 and says the helper is stale.
The helper still activates and verifies on its own, so the release is either live and healthy or rolled back.
If a deploy already failed with the stale-helper error, install and then re-run the failed deploy job.

To install again, reuse the deploy key already on the server, so nobody needs the public key file:

```sh
scp -r deploy/vps emotiona:/tmp/emotiona-vps
ssh emotiona 'sudo sed -n "s/^restrict,command=\"[^\"]*\" //p" /var/lib/emotiona-deploy/.ssh/authorized_keys > /tmp/emotiona-deploy.pub && cd /tmp/emotiona-vps && sudo ./install.sh /tmp/emotiona-deploy.pub && rm -rf /tmp/emotiona-vps /tmp/emotiona-deploy.pub'
```

Then check that the installed helper is the one in Git.
The two hashes must be equal:

```sh
ssh emotiona 'sha256sum /usr/local/lib/emotiona/activate-release'
sha256sum deploy/vps/activate-release.sh
```

## Cloudflare Tunnel

`cloudflared.yml` is the tunnel config, installed as `/etc/cloudflared/config.yml`.
It holds no credentials; the tunnel credentials file stays in `/etc/cloudflared` on the server and never goes into Git.
The service unit runs `cloudflared --no-autoupdate --config /etc/cloudflared/config.yml tunnel run`.

Apply a change by copying the file, validating it, installing it, and restarting the service:

```sh
scp deploy/vps/cloudflared.yml emotiona:/tmp/
ssh emotiona 'sudo cloudflared tunnel --config /tmp/cloudflared.yml ingress validate && sudo install -m 0644 -o root -g root /tmp/cloudflared.yml /etc/cloudflared/config.yml && sudo systemctl restart cloudflared && rm /tmp/cloudflared.yml'
```

Keep the catch-all `http_status:404` rule last, so any other host name gets a 404.
Do not set `originRequest.httpHostHeader`.
The API compares `Origin` with the original `Host`, and cloudflared forwards that header unchanged.

## Tests

```sh
deploy/vps/test-activate-release.sh
```

The tests need bash, python3, curl, flock, and GNU tar.
They run without root or systemd, using a stub `systemctl` and a stub HTTP server.
CI also runs `shellcheck deploy/vps/*.sh`.

## Out of scope

Host hardening (firewall, sshd settings beyond the drop-in, unattended upgrades) stays outside Git.
If sshd uses `AllowUsers` or `AllowGroups`, add `emotiona-deploy` yourself.

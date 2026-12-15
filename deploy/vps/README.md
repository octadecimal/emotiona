# VPS deploy

These files install and run Emotiona releases on the VPS.
CI builds `emotiona-release.tar.gz` and sends it over SSH to the activation script.
The Cloudflare Tunnel config is not touched.

## Files

| File                       | Installed as                                | Purpose                                                          |
| -------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `install.sh`               | run once from a copy of this folder         | Creates users, directories, sshd and sudo rules, and the unit.   |
| `activate-release.sh`      | `/usr/local/lib/emotiona/activate-release`  | Validates, installs, starts, and checks one release.             |
| `deploy-command.sh`        | `/usr/local/lib/emotiona/deploy-command`    | SSH forced command for `emotiona-deploy`.                        |
| `emotiona.service`         | `/etc/systemd/system/emotiona.service`      | Hardened systemd unit for `emotiona-api`.                        |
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

## Activation

`activate-release <sha>-<artifact id>` reads the gzip tar archive on stdin.

1. It takes a lock, so only one activation runs at a time.
   After the archive is read it ignores SIGHUP and SIGPIPE, and once the swap is about to happen it ignores SIGINT and SIGTERM too.
   A dropped SSH connection or a cancelled job therefore cannot leave an unverified release current.
2. It rejects archives over 256 MiB, then validates and extracts them with one Python `tarfile` parser.
   Only regular files and directories under `bin`, `web`, and `release.txt` are allowed.
   Absolute paths, `..`, links, duplicates, and a `release.txt` that is not exactly the sha plus one newline are rejected.
3. It sets root ownership with group `emotiona`, modes 0750 for directories and the binary, 0640 for files, and writes `release.env`.
4. It moves the release to `/opt/emotiona/releases/<id>` and swaps `/opt/emotiona/current` atomically.
5. It restarts the service and waits up to 30 seconds in total for `/api/health` to report the new sha; no request or sleep runs past that deadline.
   Then it requires a signed-out `/` to match the release's `web/sign-in.html` byte for byte; signed-out visitors get only the sign-in page.
   The archive must therefore contain `web/sign-in.html` as well as `web/index.html`.
6. On failure it points `current` back at the previous release, restarts, and checks that release.
   With no previous release it stops the service and removes `current`.
7. On success it keeps the five newest releases, never removing the current or previous one.

Re-activating the current id only re-runs the checks, without a restart.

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
The last line of stdout on success is:

```text
activated <id> release=<sha> index-sha256=<hex>
```

`index-sha256` is the SHA-256 of the signed-out `/`, which equals the release's `web/sign-in.html` (not `web/index.html`).
The forced command accepts nothing else, so CI (hosting/4) cannot run its own health or page checks over SSH.
Instead it parses the last stdout line of the activation, checks `release` equals the commit sha, and compares `index-sha256` with the SHA-256 of the archive's own `web/sign-in.html`.
The activation has already checked `/api/health` and the signed-out `/` on the server, and rolled back if either failed, so a non-zero exit or a mismatch means the deploy failed.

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

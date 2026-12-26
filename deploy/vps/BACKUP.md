# Accounts database backup

Litestream copies `accounts.sqlite3` to the private Cloudflare R2 bucket `emotiona-backups` as it changes.
A restore rebuilds the database on a fresh server, or recovers an earlier state from the last 30 days.

## Files

| File                     | Installed as                                 | Purpose                                                              |
| ------------------------ | -------------------------------------------- | -------------------------------------------------------------------- |
| `install-backup.sh`      | run from a copy of this folder               | Installs Litestream, its config, units, scripts and credentials.     |
| `litestream.yml`         | `/etc/emotiona/litestream.yml`               | What to replicate, where to, how often and for how long.             |
| `litestream.service`     | `/etc/systemd/system/litestream.service`     | Runs `litestream replicate` as `emotiona-backup`.                    |
| `litestream.path`        | `/etc/systemd/system/litestream.path`        | Starts the service once the database exists.                         |
| `backup-prepare.sh`      | `/usr/local/lib/emotiona/backup-prepare`     | Gives the database files group read and write before each start.     |
| `restore-backup.sh`      | `/usr/local/lib/emotiona/restore-backup`     | Restores into a root-only copy, swaps it in under guard, or drills restores. |
| `test-install-backup.sh` | not installed                                | Tests the installer with stubs and no network.                       |
| `test-restore-backup.sh` | not installed                                | Tests the restore script with stubs.                                 |

The installer also writes `/etc/emotiona/litestream.env` (mode 0600, root only).
That file is the only place the credentials live.
It holds `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` and `LITESTREAM_R2_ENDPOINT` (`https://<account id>.r2.cloudflarestorage.com`).
None of them belong in Git, GitHub, pull requests or logs.

## How it works

- The service opens the database in WAL mode, which Litestream needs.
- Litestream runs as its own system user, `emotiona-backup`, so the API cannot read the R2 credentials from Litestream's environment.
  The unit adds the group `emotiona`, and nobody else is in that group.
- The API creates the database with mode 0600.
  Before each start, `backup-prepare` runs as `emotiona` and sets the database, `-wal` and `-shm` to 0660.
  SQLite gives `-wal` and `-shm` files created later the database's mode, so they stay 0660 across API restarts and deploys.
  The data directory stays 0750, so Litestream can open the files but cannot create any; it waits for the API to create `-wal` and `-shm` if they are missing.
- The prepare step runs through `env -i`, so it starts with an empty environment.
  Without that, systemd would hand it the R2 credentials from the unit's `EnvironmentFile`, in a process running as the API's user.
- **Accepted risk:** `backup-prepare` checks that each file is a regular file and not a symlink, then runs `chmod`, so in between a symlink could be swapped in.
  Only `emotiona` can create entries in the 0750 data directory, and the chmod also runs as `emotiona`, so the race only lets `emotiona` change the mode of files it already owns.
  It gains nothing it could not already do, so the race is left in place rather than adding a helper with `O_NOFOLLOW` and `fchmod`.
- Litestream keeps its metadata in `/var/lib/emotiona-backup` (`meta-path`), outside the API's data directory.
  The installer creates that directory (0700, `emotiona-backup`) itself, rather than leaving it to systemd.
- `litestream.service` starts only when the database exists.
  On a new server, `litestream.path` starts it as soon as the API creates the file.
  To stop backups, stop `litestream.path` first and then `litestream.service`; otherwise the path unit starts the service again.
- It replicates the whole file, so new tables in `accounts.sqlite3` are backed up without changes here.
- The R2 token is an account API token named `emotiona-litestream`.
  It has Object Read & Write on `emotiona-backups` only.
  It cannot list buckets, reach another bucket, or change bucket settings.

## What is not backed up

`/etc/emotiona/secrets.env` and `/etc/emotiona-dev/secrets.env` are left out on purpose.
Each holds the secret that encrypts members' OpenRouter keys in that instance's database (see [Secrets file](README.md#secrets-file)).
The backups hold only the encrypted keys, so a leaked backup reveals none of them.

If the secret is lost, the stored keys can't be read and count as not connected. Each member connects OpenRouter again, and nothing else is lost.
That costs less than guarding a second copy.

- **A restore on the same server** keeps the secret, so keys in the restored database still work.
- **A fresh server** gets a new secret from `install.sh`, so members connect again after a restore.
- **Keys a member disconnected** stay encrypted in older backups until those expire, after up to 30 days.

## Settings and what they guarantee

| Setting                    | Value        | Effect                                                                                       |
| -------------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `monitor-interval`         | `10s`        | Litestream collects new WAL frames into one change file (L0) at most every 10 seconds.        |
| `sync-interval`            | `10s`        | It uploads pending change files at most every 10 seconds.                                   |
| `snapshot.interval`        | `24h`        | A full snapshot each day, so a restore needs one snapshot plus at most a day of changes.      |
| `snapshot.retention`       | `720h`       | Snapshots are kept for 30 days, the retention the owner chose.                              |
| Compaction levels          | defaults     | Change files are merged into 30-second, 5-minute and 1-hour files.                          |
| `l0-retention`             | default `5m` | The individual change files are kept for five minutes after they are merged.                |

**Data loss.** These figures assume healthy operation, with R2 reachable and uploads succeeding.
A crash or lost server then loses at most the changes not yet uploaded: about one monitor interval plus one sync interval, so roughly 20 seconds, plus upload time.
If uploads stall or fail, the window grows for as long as the stall lasts. Causes include an R2 or network outage, a revoked token, or the service being stopped.
Litestream keeps the changes on the server and retries, so watch the journal for upload errors (see [Check that backups run](#check-that-backups-run)).

**Point-in-time restores.** Litestream restores whole change files, and one file can hold several transactions.
A `-timestamp` restore therefore lands on the last file boundary at or before the time you ask for, never between two transactions in the same file.
For the last five minutes the boundaries are at most 10 seconds apart.
Further back they follow the compacted files: 30 seconds while the 30-second files remain, and otherwise 5 minutes or an hour.
`-txid` restores up to the end of the file holding that transaction.

## Cost

R2's free tier allows 10 GB-month of storage, 1 million Class A operations (writes and listings) and 10 million Class B operations (reads) a month, with no egress fees.
Deletes are free.

These are estimates for healthy operation.
Failed uploads are retried, and each retry is another request, so a long outage adds operations on top of them.
A 30-day month has 2,592,000 seconds, which is 14,400 periods of 180 seconds.

- **Storage:** 31 daily snapshots plus compacted files. This stays free while the database is under about 300 MB; today it is a few kilobytes.
- **Writes, measured:** on a scratch copy at these intervals, Litestream made 28 PUTs in 180 seconds with a sign-in every 5 seconds, and 4 PUTs in 180 seconds idle.
  If sign-ins never stopped, that is 28 × 14,400 = 403,200 PUTs a month; idle it is 4 × 14,400 = 57,600.
- **Writes, counted by level:** one L0 upload every 10 seconds (259,200 a month), one 30-second file (86,400), one 5-minute file (8,640), one hourly file (720) and one daily snapshot (30) add up to 354,990.
  The measured rate is higher than this count. The short scratch run likely included start-up uploads, but whatever the cause, the budget below uses the higher, measured 403,200.
- **Listings:** compaction and retention list the bucket at most once per tick. That is the 30-second, 5-minute and hourly compactions (86,400 + 8,640 + 720) plus a retention check every 15 seconds (172,800), or 268,560 a month.
- **Bound:** 403,200 PUTs + 268,560 listings = 671,760 Class A operations a month with nonstop writes, inside the free million.
- **Reads:** compaction reads back change files it merges, well under the 10 million Class B allowance.
- **Past the free tier:** Class A costs $4.50 per million. Even at a full extra million a month, the bill stays far below the $20 budget with the $5.35 VPS.

R2 counts operations across the Cloudflare account. One idle production instance is estimated at 326,160 Class A operations per 30 days (57,600 PUTs plus 268,560 listings). If Folkstead has the same idle profile and shares the account, three instances at that rate would use 978,480 operations. Emotiona dev uses 60-second monitor and sync intervals and keeps seven days of snapshots. If its idle PUT rate falls in proportion to the interval, budget about 9,600 PUTs for dev. Keeping the full listing allowance for dev gives a conservative planning estimate of about 930,480 operations across the three instances. Actual compaction, retention, traffic and retry rates determine the bill.

Check real usage in the R2 dashboard under `emotiona-backups` → Metrics.
Lengthen `monitor-interval` and `sync-interval` if operations ever approach the free tier, and shorten `snapshot.retention` or lengthen `snapshot.interval` if the database grows past a few hundred megabytes.

## Dev backup

Create an R2 token scoped only to `emotiona-dev-backups`. From the checked-out PR revision, refresh production first and then install dev:

```bash
sudo bash deploy/vps/install-backup.sh
sudo bash deploy/vps/install-backup.sh --instance dev --credentials /root/emotiona-dev-r2.pending.env --endpoint "https://<account-id>.r2.cloudflarestorage.com"
```

Replace the endpoint placeholder with the Cloudflare account's 32-character hex ID. The dev pending env file follows the same two-line credential format as production. The installer writes the root-only `/etc/emotiona-dev/litestream.env` and removes the pending file after verifying the installation. Subsequent runs can omit both credential options. The dev backup uses `litestream-dev.service`, `litestream-dev.path` and `/var/lib/emotiona-dev-backup`.

After signing in and changing a password on dev, run `sudo /usr/local/lib/emotiona-dev/restore-backup drill`. The drill locks dev activation, gives replication 125 seconds to flush, and uses `/var/lib/emotiona-restore-dev` and `emotiona-dev-restore-drill.service`. Expect matching hashes, table and row counts, and `drill: ok`. Confirm separately that a bucket listing with the dev token fails against `emotiona-backups`.

## Install

Make the token in the Cloudflare dashboard (R2 → API Tokens → Create Account API token, Object Read & Write, `emotiona-backups` only).
Put its two S3 values on the server in a file only you can read:

```sh
LITESTREAM_ACCESS_KEY_ID=<32 hex>
LITESTREAM_SECRET_ACCESS_KEY=<64 hex>
```

Then run the installer from a copy of this folder.
`install.sh` must have run first, because it creates the `emotiona` user and the data directory.

```sh
scp -r deploy/vps emotiona:/tmp/emotiona-vps
ssh emotiona 'cd /tmp/emotiona-vps && sudo ./install-backup.sh \
  --credentials /home/ubuntu/.litestream.env.pending \
  --endpoint https://<account id>.r2.cloudflarestorage.com'
```

The installer:

- reads the credentials file once into a root-only work directory and checks its shape without printing it;
- installs the `sqlite3` command-line tool with apt if it is missing, because `restore-backup` needs it;
- creates the `emotiona-backup` user and its 0700 state directory `/var/lib/emotiona-backup` if they are missing;
- installs Litestream 0.5.20 after checking both the release archive's and the binary's SHA-256;
- writes `/etc/emotiona/litestream.env` and the other files, each printing `unchanged` or `updated`;
- runs `systemctl daemon-reload` when it wrote a unit, or when systemd still reports an unloaded unit change from an earlier failed run;
- restarts Litestream when anything changed, when credentials were given, or when the env file is newer than the running service, and checks that it is active (or that `litestream.path` is waiting when there is no database yet);
- only then removes the credentials file you gave it, after checking it is still the same regular file.

A failed run keeps the credentials file, so you can run it again.
Run it without arguments to refresh the binary, config, units or scripts.
To rotate the token, make a new one, run the installer with `--credentials` and `--endpoint` again, then delete the old token in the dashboard.

## Check that backups run

```sh
systemctl status litestream.path litestream.service
journalctl -u litestream.service --since today
```

A healthy log shows `replicating to` once, then `compaction complete` lines after writes and a `snapshot complete` line each day.

## Restore

`restore-backup` does both kinds of restore. Run it as root.

1. Restore a scratch copy and look at it.
   Nothing live changes.

   ```sh
   sudo /usr/local/lib/emotiona/restore-backup preview
   sudo /usr/local/lib/emotiona/restore-backup preview --timestamp 2026-12-20T15:04:05Z
   sudo /usr/local/lib/emotiona/restore-backup preview --txid 00000000000000a1
   ```

   It runs `litestream restore` as root into a new root-only directory, `/var/lib/emotiona-restore/<stamp>/accounts.sqlite3` (0700, root), and runs `PRAGMA integrity_check`.
   The credentials reach only Litestream's environment, through systemd's `EnvironmentFile`.
   No other user can write to that directory, so the file root later changes and installs is exactly the one it checked.
   It prints:
   - the path and the file's SHA-256;
   - each account's username, role and disabled flag, and the count;
   - a last line with the exact `apply` command.

   Timestamps are UTC.

2. Make that copy live with the command `preview` printed:

   ```sh
   sudo /usr/local/lib/emotiona/restore-backup apply /var/lib/emotiona-restore/<stamp>/accounts.sqlite3 <sha256>
   ```

   Before it stops anything, `apply`:

   - refuses unless the restore directory, its `<stamp>` directory and the file are root-owned, private and not symlinks;
   - refuses unless the restore directory is on the same filesystem as the data directory, so the final step is an atomic rename;
   - takes the deploy lock (`/run/lock/emotiona-activate.lock`), so no activation can run during the swap, and exits 75 if one holds it;
   - refuses unless the file has the SHA-256 you gave it and passes the integrity check, then makes it `emotiona`'s with mode 0660 while it is still in the root-only directory;
   - refuses unless `systemctl is-active` reports each unit as plainly `active`, `inactive` or `failed`.

   Then it:

   - stops `emotiona.service` first, then `litestream.path` and `litestream.service`, so Litestream's shutdown sync uploads the app's last writes;
   - refuses unless every unit then reports `inactive` or `failed`, and no process holds the database, `-wal` or `-shm` open. It compares device and inode, so a hard link or other path counts. It also refuses if it cannot read `/proc`, finds no processes, or cannot read a process's open files;
   - on refusal, starts again whatever was running and moves nothing;
   - moves the old database with its `-wal` and `-shm` files and Litestream's metadata into `replaced/` beside the file, writing each step to a `journal` there;
   - renames the restored file into the data directory;
   - starts `litestream.service`, then `litestream.path`, then the app if it was running. Only after all of them are active does it record `started` in the journal.

   If a step fails, or the run is interrupted with Ctrl-C, SIGTERM or a dropped SSH session before the new database is in place, `apply` puts the old files back and starts the previous units.
   After the new database is in place, an interruption only finishes starting the units.
   It ignores SIGPIPE while it recovers, so a closed terminal cannot stop it halfway.
   If it cannot put a file back, it starts nothing and prints the exact `mv` and `systemctl start` commands to finish by hand, with the journal's path.
   It exits 0 when done, 1 on failure, 64 for bad usage, 75 when the lock is held, and 129, 130 or 143 after handling SIGHUP, SIGINT or SIGTERM.

   With its metadata moved aside, Litestream starts a fresh replication from the restored file.
   The replaced database stays in `/var/lib/emotiona-restore/<stamp>/replaced` until you delete it.

Delete old directories under `/var/lib/emotiona-restore` when you no longer need them, because they hold password hashes.

## Drill restores without touching live data

Run a non-destructive restore drill as root during a brief maintenance window:

```sh
sudo /usr/local/lib/emotiona/restore-backup drill
sudo /usr/local/lib/emotiona/restore-backup drill --flush-seconds 30
```

**Expected downtime:** `drill` stops `emotiona.service` for the flush wait (default 25 s), Litestream's shutdown sync (up to `TimeoutStopSec=45`), and the R2 download (bounded at 120 s by default). Active requests are drained/interrupted, and any CI deploy that runs while the drill holds `/run/lock/emotiona-activate.lock` exits 75.

`drill` verifies that the latest R2 backup matches the live database row for row without the drill itself modifying any live file (restarting Litestream runs `backup-prepare` as normal):

1. Checks root, `python3`, `/var/lib/emotiona-restore` (0700, root), that the data directory and `accounts.sqlite3` (plus any `-wal`/`-shm`) are not symlinks and are regular files, takes the deploy lock (`/run/lock/emotiona-activate.lock`, exiting 75 if held), requires `litestream.service` to be active, clears any inactive/failed leftover `emotiona-restore-drill.service` unit, and sweeps any stale `drill-*` directories left by a prior `SIGKILL` or power loss.
2. Stops `emotiona.service` first so writes stop, then waits `--flush-seconds` (default 25 s, covering `monitor-interval` 10 s + `sync-interval` 10 s plus margin) while `litestream.service` is still running so Litestream flushes final WAL frames.
3. Stops `litestream.path` and `litestream.service` (triggering Litestream's shutdown sync) and verifies no process holds the database, `-wal`, or `-shm` open.
4. Copies the stopped live database (and `-wal` if present; SQLite rebuilds `-shm` inside the private copy) into `/var/lib/emotiona-restore/drill-<stamp>.<rand>/live/` via `dd iflag=nofollow,nonblock`, checks metadata unchanged and re-checks holders, without opening the live files in SQLite.
5. Restores the latest backup from R2 via a named, bounded transient unit (`systemd-run --unit=emotiona-restore-drill.service`, root, `UMask=0077`, `EnvironmentFile=/etc/emotiona/litestream.env`, `RuntimeMaxSec=120`) into `.../restored/accounts.sqlite3`, and confirms the transient unit has stopped before cleanup.
6. Immediately restarts all previously active units in normal start order (`litestream.service`, `litestream.path`, `emotiona.service`), minimizing downtime; any failure, timeout, or signal (`SIGINT`, `SIGTERM`, `SIGHUP`) stops the transient restore unit, restarts the previously active units, and cleans up.
7. Runs `PRAGMA integrity_check` and compares a canonical SHA-256 of `PRAGMA user_version`, `PRAGMA application_id`, all non-`sqlite_` schema objects, and every row of every non-`sqlite_` table (preserving exact SQLite storage types and raw bytes for `TEXT`, including un-checkpointed WAL rows from the copied live DB). On mismatch, it prints only table names, row counts, and hashes (never row data or password hashes) and exits 1.
8. Removes its temporary drill directory on exit (after confirming the transient restore unit is stopped), and any leftover `drill-*` directories from a hard crash are swept on the next drill.

## Rebuild on a fresh server

Restore before the app starts for the first time.
Otherwise the API creates an empty database, `litestream.path` starts replicating it into the same bucket path, and you have to pick a `--timestamp` from before the rebuild.

1. Make an Ubuntu x86_64 VPS with key-only SSH, and apply the security updates.
2. Join the tailnet as `emotiona` with `sudo tailscale up --hostname=emotiona`, then allow SSH only there: `sudo ufw allow in on tailscale0 to any port 22 proto tcp`, `sudo ufw delete allow OpenSSH`, `sudo ufw enable`.
3. Run `install.sh` as the [VPS deploy README](README.md#install) describes.
   It creates the `emotiona` user and the data directory, and enables `emotiona.service` without starting it.
   It also creates a new [secrets file](README.md#secrets-file), so members connect OpenRouter again after the restore.
4. Run `install-backup.sh` as in [Install](#install).
   You can reuse the token if its values are at hand; otherwise make a new one and delete the old.
   With no database yet, it ends with `litestream.service: waiting for …`.
5. Run `restore-backup preview`, check the accounts, then run the `apply` command it printed.
   `apply` works with no database and with the app stopped. It starts Litestream and leaves the app stopped.
6. Point the Cloudflare Tunnel at the server: install `cloudflared`, run `cloudflared tunnel login`, `tunnel create` (or reuse the `emotiona` tunnel's credentials), `tunnel route dns` and `service install`, with the `emotiona.app` rule pointing at `http://localhost:8080`.
   Then delete `/root/.cloudflared/cert.pem`.
7. Deploy a release, which starts the app on the restored database.
   Sign in to check it, then confirm `journalctl -u litestream.service` shows replication.

## Run other Litestream commands

Litestream needs the credentials from the root-only file, and must run as `emotiona-backup`:

```sh
sudo systemd-run --quiet --pipe --wait --collect \
  -p User=emotiona-backup -p Group=emotiona-backup -p SupplementaryGroups=emotiona \
  -p EnvironmentFile=/etc/emotiona/litestream.env \
  /usr/local/bin/litestream ltx -config /etc/emotiona/litestream.yml /var/lib/emotiona/data/accounts.sqlite3
```

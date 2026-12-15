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
| `restore-backup.sh`      | `/usr/local/lib/emotiona/restore-backup`     | Restores into a scratch copy, then swaps it in under guard.          |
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
- Litestream keeps its metadata in `/var/lib/emotiona-backup` (`meta-path`), outside the API's data directory.
- `litestream.service` starts only when the database exists.
  On a new server, `litestream.path` starts it as soon as the API creates the file.
  To stop backups, stop `litestream.path` first and then `litestream.service`; otherwise the path unit starts the service again.
- It replicates the whole file, so new tables in `accounts.sqlite3` are backed up without changes here.
- The R2 token is an account API token named `emotiona-litestream`.
  It has Object Read & Write on `emotiona-backups` only.
  It cannot list buckets, reach another bucket, or change bucket settings.

## Settings and what they guarantee

| Setting                    | Value        | Effect                                                                                       |
| -------------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `monitor-interval`         | `10s`        | Litestream collects new WAL frames into one change file (L0) at most every 10 seconds.        |
| `sync-interval`            | `10s`        | It uploads pending change files at most every 10 seconds.                                   |
| `snapshot.interval`        | `24h`        | A full snapshot each day, so a restore needs one snapshot plus at most a day of changes.      |
| `snapshot.retention`       | `720h`       | Snapshots are kept for 30 days, the retention the owner chose.                              |
| Compaction levels          | defaults     | Change files are merged into 30-second, 5-minute and 1-hour files.                          |
| `l0-retention`             | default `5m` | The individual change files are kept for five minutes after they are merged.                |

**Data loss.** A crash or lost server loses at most the changes not yet uploaded: about one monitor interval plus one sync interval, so roughly 20 seconds, plus upload time.

**Point-in-time restores.** Litestream restores whole change files, and one file can hold several transactions.
A `-timestamp` restore therefore lands on the last file boundary at or before the time you ask for, never between two transactions in the same file.
For the last five minutes the boundaries are at most 10 seconds apart.
Further back they follow the compacted files: 30 seconds while the 30-second files remain, and otherwise 5 minutes or an hour.
`-txid` restores up to the end of the file holding that transaction.

## Cost

R2's free tier allows 10 GB-month of storage, 1 million Class A operations (writes and listings) and 10 million Class B operations (reads) a month, with no egress fees.
Deletes are free.

- **Storage:** 31 daily snapshots plus compacted files. This stays free while the database is under about 300 MB; today it is a few kilobytes.
- **Writes, measured:** on a scratch copy at these intervals, Litestream made 28 PUTs in 180 seconds with a sign-in every 5 seconds (about 400,000 a month if that never stopped), and 4 PUTs in 180 seconds idle.
- **Worst-case bound:** continuous writes produce at most one L0 upload every 10 seconds (259,200 a month), one 30-second file (86,400), one 5-minute file (8,640), one hourly file (720) and one snapshot (30): about 355,000 PUTs a month.
  Listing for compaction and retention adds at most one call per compaction tick and per 15-second retention check: about 275,000 a month.
  The total, about 630,000 Class A operations, is inside the free million.
- **Reads:** compaction reads back change files it merges, well under the 10 million Class B allowance.
- **Past the free tier:** Class A costs $4.50 per million. Even at a full extra million a month, the bill stays far below the $20 budget with the $5.35 VPS.

Check real usage in the R2 dashboard under `emotiona-backups` → Metrics.
Lengthen `monitor-interval` and `sync-interval` if operations ever approach the free tier, and shorten `snapshot.retention` or lengthen `snapshot.interval` if the database grows past a few hundred megabytes.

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
- creates the `emotiona-backup` user if it is missing;
- installs Litestream 0.5.20 after checking both the release archive's and the binary's SHA-256;
- writes `/etc/emotiona/litestream.env` and the other files, each printing `unchanged` or `updated`;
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

   It restores into `/var/lib/emotiona-backup/restore/<stamp>/accounts.sqlite3` as `emotiona-backup`, runs `PRAGMA integrity_check`, and prints the path, each account's username, role and disabled flag, and the count.
   Timestamps are UTC.

2. Make that copy live:

   ```sh
   sudo /usr/local/lib/emotiona/restore-backup apply /var/lib/emotiona-backup/restore/<stamp>/accounts.sqlite3
   ```

   `apply` checks the copy again, then:

   - takes the deploy lock (`/run/lock/emotiona-activate.lock`), so no activation can run during the swap, and exits 75 if one holds it;
   - stops `litestream.path`, `litestream.service` and `emotiona.service`, and refuses unless all three are stopped and no process has the database open; on refusal it starts again whatever was running and moves nothing;
   - moves the old database with its `-wal` and `-shm` files and Litestream's metadata to `/var/lib/emotiona-backup/replaced/<stamp>/`;
   - installs the copy as `emotiona`, mode 0660, putting the old files back if that fails;
   - starts Litestream, then the app if it was running, and checks they are active.

   With its metadata moved aside, Litestream starts a fresh replication from the restored file.
   The replaced database stays in `replaced/<stamp>` until you delete it.

**On a fresh server**, rebuild it as `infra/README.md` describes, run `install.sh`, then `install-backup.sh` with new credentials.
Then run `preview` and `apply` as above before the first deploy; `apply` works when no database exists yet.

Delete old directories under `/var/lib/emotiona-backup/restore` and `replaced` when you no longer need them, because they hold password hashes.

## Run other Litestream commands

Litestream needs the credentials from the root-only file, and must run as `emotiona-backup`:

```sh
sudo systemd-run --quiet --pipe --wait --collect \
  -p User=emotiona-backup -p Group=emotiona-backup -p SupplementaryGroups=emotiona \
  -p EnvironmentFile=/etc/emotiona/litestream.env \
  /usr/local/bin/litestream ltx -config /etc/emotiona/litestream.yml /var/lib/emotiona/data/accounts.sqlite3
```

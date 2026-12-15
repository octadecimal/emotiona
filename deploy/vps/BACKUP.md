# Accounts database backup

Litestream copies `accounts.sqlite3` to the private Cloudflare R2 bucket `emotiona-backups` as it changes.
A restore rebuilds the database on a fresh server, or recovers it as it stood at any moment in the last 30 days.

## Files

| File                     | Installed as                                | Purpose                                                        |
| ------------------------ | ------------------------------------------- | -------------------------------------------------------------- |
| `install-backup.sh`      | run from a copy of this folder              | Installs Litestream, its config, its unit and the credentials. |
| `litestream.yml`         | `/etc/emotiona/litestream.yml`              | Which database to replicate, where to, and for how long.       |
| `litestream.service`     | `/etc/systemd/system/litestream.service`    | Runs `litestream replicate` as `emotiona`.                     |
| `test-install-backup.sh` | not installed                               | Tests the installer with stubs and no network.                 |

The installer also writes `/etc/emotiona/litestream.env` (mode 0600, root only).
That file is the only place the credentials live.
It holds `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` and `LITESTREAM_R2_ENDPOINT` (`https://<account id>.r2.cloudflarestorage.com`).
None of them belong in Git, GitHub, pull requests or logs.

## How it works

- The service opens the database in WAL mode, which Litestream needs.
- `litestream.service` runs as `emotiona`, so the database, its `-wal` and `-shm` files and Litestream's `.accounts.sqlite3-litestream` metadata directory keep the service's ownership.
  systemd reads the root-only environment file before it drops privileges.
- Litestream may start before the database exists.
  It waits, creates nothing and starts replicating once the service creates the file.
- It replicates the whole file, so new tables in `accounts.sqlite3` are backed up without changes here.
- The R2 token is an account API token named `emotiona-litestream`.
  It has Object Read & Write on `emotiona-backups` only.
  It cannot list buckets or reach any other bucket.

## Retention

| Setting               | Value          | Why                                                                                     |
| --------------------- | -------------- | --------------------------------------------------------------------------------------- |
| `snapshot.interval`   | `24h`          | A restore needs the latest snapshot plus at most one day of compacted changes, so it stays fast. |
| `snapshot.retention`  | `720h`         | 30 days of snapshots, the retention the owner chose.                                    |
| Compaction levels     | defaults       | 30 s, 5 min and 1 h. Litestream keeps every level back to the oldest snapshot, so a point-in-time restore lands within about 30 seconds anywhere in the 30 days. |
| `l0-retention`        | default `5m`   | Exact, transaction-level restores cover the last five minutes.                            |

**Cost.** R2's free tier covers 10 GB-month of storage, 1 million Class A and 10 million Class B operations a month, with no egress fees.
Thirty-one daily snapshots of a database under about 300 MB stay inside the storage allowance; today's database is a few kilobytes.
An idle database uploads nothing.
Each burst of writes uploads small files, and compaction merges them.
Check usage in the R2 dashboard under `emotiona-backups` → Metrics.
Shorten `snapshot.retention` or lengthen `snapshot.interval` if the database ever grows past a few hundred megabytes.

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

The installer checks the credentials' shape without printing them.
It writes them to `/etc/emotiona/litestream.env` and then shreds the file you gave it.
It installs Litestream 0.5.20 after checking both the release archive's and the binary's SHA-256, and starts `litestream.service`.
Run it again without arguments to refresh the binary, config or unit; each item prints `unchanged` or `updated`.
To rotate the token, make a new one, run the installer with `--credentials` and `--endpoint` again, then delete the old token in the dashboard.

## Check that backups run

```sh
systemctl status litestream.service
journalctl -u litestream.service --since today
```

A healthy log shows `replicating to` once, and then `compaction complete` and `snapshot complete` lines after writes.

## Run Litestream commands by hand

Litestream needs the credentials from the root-only file, and must run as `emotiona`.
This shell function does both without copying the credentials anywhere:

```sh
ls_run() {
  sudo systemd-run --quiet --pipe --wait --collect \
    -p User=emotiona -p Group=emotiona -p UMask=0077 \
    -p EnvironmentFile=/etc/emotiona/litestream.env \
    /usr/local/bin/litestream "$@"
}
```

Restore output must go to a directory `emotiona` can write.
Use `/var/lib/emotiona/restore`:

```sh
sudo install -d -o emotiona -g emotiona -m 0750 /var/lib/emotiona/restore
```

## Restore on a fresh server

1. Rebuild the server as `infra/README.md` describes, run `install.sh`, then run `install-backup.sh` with new credentials as above.
2. Stop both services, so nothing creates or replicates an empty database first:

   ```sh
   sudo systemctl stop emotiona.service litestream.service
   ```

3. Restore the latest state into the live path, which must not exist yet:

   ```sh
   ls_run restore -config /etc/emotiona/litestream.yml /var/lib/emotiona/data/accounts.sqlite3
   ```

4. Check it:

   ```sh
   sudo -u emotiona sqlite3 /var/lib/emotiona/data/accounts.sqlite3 \
     'PRAGMA integrity_check; SELECT username, role, disabled FROM accounts ORDER BY id;'
   ```

5. Start Litestream, then the service, or let the next deploy's activation start the service:

   ```sh
   sudo systemctl start litestream.service emotiona.service
   ```

## Restore to a point in time

Restore into the scratch directory first and look before you replace anything.
`-timestamp` takes UTC in RFC 3339.

```sh
ls_run restore -config /etc/emotiona/litestream.yml \
  -timestamp 2026-12-20T15:04:05Z \
  -o /var/lib/emotiona/restore/accounts.sqlite3 \
  /var/lib/emotiona/data/accounts.sqlite3
sudo -u emotiona sqlite3 /var/lib/emotiona/restore/accounts.sqlite3 \
  'PRAGMA integrity_check; SELECT username, role, disabled FROM accounts ORDER BY id;'
```

`-dry-run` prints the restore plan without writing, and `-txid <hex>` restores up to one transaction instead of a time.

To make the restored copy live:

```sh
sudo systemctl stop emotiona.service litestream.service
stamp=$(date -u +%Y%m%dT%H%M%SZ)
sudo -u emotiona mkdir /var/lib/emotiona/restore/replaced-$stamp
sudo -u emotiona sh -c "cd /var/lib/emotiona/data && mv accounts.sqlite3* .accounts.sqlite3-litestream /var/lib/emotiona/restore/replaced-$stamp/"
sudo -u emotiona mv /var/lib/emotiona/restore/accounts.sqlite3 /var/lib/emotiona/data/accounts.sqlite3
sudo systemctl start litestream.service emotiona.service
```

Moving the metadata directory aside makes Litestream start a fresh replication from the restored file.
The replaced database stays in `replaced-<stamp>` until you delete it.
Remove scratch copies from `/var/lib/emotiona/restore` when you are done; they hold password hashes.

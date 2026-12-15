#!/bin/sh
# ExecStartPre for litestream.service, run as emotiona through setpriv.
#
# emotiona-api creates the accounts database 0600. Litestream runs as
# emotiona-backup with the supplementary group emotiona, so the database and
# its -wal and -shm files need group read and write. SQLite gives -wal and -shm
# files created later the database's mode.
#
# Usage: backup-prepare [data dir]   (default /var/lib/emotiona/data)
set -eu

data_dir=${1:-/var/lib/emotiona/data}

for f in "$data_dir/accounts.sqlite3" "$data_dir/accounts.sqlite3-wal" "$data_dir/accounts.sqlite3-shm"; do
  # Only regular files: never follow a symlink to chmod something else.
  if [ -f "$f" ] && [ ! -L "$f" ]; then
    chmod 0660 "$f"
  fi
done

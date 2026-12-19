use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(test)]
mod tests;

use emotiona_export::Kind;
use rusqlite::{Connection, OptionalExtension as _, Transaction, params};

use super::{Released, Selection};
use crate::jobs::{
    Error, Result,
    generation::DRIVER,
    input::{checkpoint_digest, digest, input_digest},
    retention,
    store::{authorize, read, source_game_id, write},
};
use crate::{Auth, auth::CurrentAccount};

const PACKAGE_SECONDS: i64 = 15 * 60;
const DOWNLOAD_SECONDS: i64 = 10 * 60;

pub(crate) fn migrate(db: &mut Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS export_packages (
            owner INTEGER NOT NULL,
            id TEXT NOT NULL,
            run TEXT NOT NULL,
            reservation_key TEXT NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('verified', 'development')),
            input_digest TEXT NOT NULL,
            result_digest TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('preparing', 'staged', 'released', 'revoked')),
            bytes BLOB,
            sha256 TEXT,
            binding TEXT,
            PRIMARY KEY (owner, id),
            UNIQUE (owner, reservation_key),
            FOREIGN KEY (owner, reservation_key) REFERENCES artifact_reservations(owner, key) ON DELETE CASCADE,
            CHECK (state <> 'preparing' OR bytes IS NULL),
            CHECK (state NOT IN ('staged', 'released') OR bytes IS NOT NULL),
            CHECK ((state = 'released') = (sha256 IS NOT NULL AND binding IS NOT NULL))
        ) STRICT;"
    )
}

pub(super) struct Source {
    pub(super) input: Vec<u8>,
    pub(super) result: Vec<u8>,
    pub(super) math_hash: String,
    pub(super) cursor: u32,
    pub(super) checkpoint: Vec<u8>,
    checkpoint_digest: String,
    pub(super) game_id: Option<String>,
}

pub(super) fn inspect(
    auth: &Auth,
    account: &CurrentAccount,
    run: &str,
    input_digest: &str,
    result_digest: &str,
) -> Result<Source> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        load_source(
            tx,
            account.account_id,
            run,
            input_digest,
            result_digest,
            now,
            None,
        )
    })
}

pub(super) struct Stage<'a> {
    auth: &'a Auth,
    account: &'a CurrentAccount,
    key: String,
    id: String,
    run: String,
    kind: Kind,
    input_digest: String,
    result_digest: String,
    expires_at: i64,
    pub(super) max_bytes: usize,
    pub(super) source: Source,
}

impl<'a> Stage<'a> {
    pub(super) fn begin(
        auth: &'a Auth,
        account: &'a CurrentAccount,
        run: &str,
        selection: &Selection,
    ) -> Result<Self> {
        let owner = account.account_id;
        let key = format!("export-{}", nonce()?);
        write(auth, |tx, now| {
            authorize(tx, account, now)?;
            retention::expire(tx, now)?;
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM export_packages WHERE owner = ?1 AND id = ?2)",
                (owner, &selection.id),
                |row| row.get(0),
            )?;
            if exists {
                return Err(Error::Conflict);
            }
            let expires_at = now.saturating_add(PACKAGE_SECONDS);
            let source = load_source(
                tx,
                owner,
                run,
                &selection.input_digest,
                &selection.result_digest,
                now,
                None,
            )?;
            retention::acquire_run_lease(tx, owner, run, &key, expires_at, now)?;
            let (own, total) = retention::reserved(tx, owner, retention::QuotaScope::Real)?;
            let allowance = (retention::OWNER_BYTES - own).min(retention::TOTAL_BYTES - total);
            if allowance <= 0 {
                return Err(Error::Limit("storage_bytes"));
            }
            retention::reserve(tx, owner, &key, allowance, expires_at, now)?;
            let stage = Self {
                auth,
                account,
                key,
                id: selection.id.clone(),
                run: run.to_owned(),
                kind: selection.kind,
                input_digest: selection.input_digest.clone(),
                result_digest: selection.result_digest.clone(),
                expires_at,
                max_bytes: allowance as usize,
                source,
            };
            stage.insert(tx, None)?;
            Ok(stage)
        })
    }

    fn insert(&self, tx: &Transaction<'_>, bytes: Option<&[u8]>) -> Result<()> {
        let state = if bytes.is_some() {
            "staged"
        } else {
            "preparing"
        };
        tx.execute(
            "INSERT INTO export_packages (owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![self.account.account_id, self.id, self.run, self.key, kind_name(self.kind),
                self.input_digest, self.result_digest, state, bytes],
        )?;
        Ok(())
    }

    pub(super) fn check_live(&self, cancelled: &AtomicBool) -> Result<()> {
        if cancelled.load(Ordering::Acquire) || self.expires_at <= self.auth.now_secs() {
            return Err(Error::Conflict);
        }
        Ok(())
    }

    pub(super) fn write(&self, bytes: &[u8]) -> Result<()> {
        if bytes.len() > self.max_bytes {
            return Err(Error::ExportSize);
        }
        write(self.auth, |tx, now| {
            authorize(tx, self.account, now)?;
            let owner = self.account.account_id;
            let preparing: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM export_packages p JOIN artifact_reservations a
                 ON a.owner = p.owner AND a.key = p.reservation_key WHERE p.owner = ?1 AND p.id = ?2
                 AND p.reservation_key = ?3 AND p.state = 'preparing' AND a.expires_at > ?4 AND a.bytes = ?5)",
                (owner, &self.id, &self.key, now, self.max_bytes as i64),
                |row| row.get(0),
            )?;
            if !preparing {
                return Err(Error::Conflict);
            }
            // Replacing the reservation and its dependent intent is atomic.
            retention::release_reservation(tx, owner, &self.key)?;
            let size = i64::try_from(bytes.len()).map_err(|_| Error::Limit("storage_bytes"))?;
            retention::reserve(tx, owner, &self.key, size, self.expires_at, now)?;
            self.insert(tx, Some(bytes))
        })
    }

    pub(super) fn reopen(&self) -> Result<Vec<u8>> {
        write(self.auth, |tx, now| {
            authorize(tx, self.account, now)?;
            tx.query_row(
                "SELECT p.bytes FROM export_packages p JOIN artifact_reservations a
                 ON a.owner = p.owner AND a.key = p.reservation_key WHERE p.owner = ?1 AND p.id = ?2
                 AND p.reservation_key = ?3 AND p.state = 'staged' AND a.expires_at > ?4
                 AND a.bytes = length(p.bytes)",
                (self.account.account_id, &self.id, &self.key, now),
                |row| row.get(0),
            )
            .optional()?
            .ok_or(Error::Conflict)
        })
    }

    pub(super) fn publish(&self, bytes: &[u8], cancelled: &AtomicBool) -> Result<Released> {
        let sha256 = digest(bytes);
        let owner = self.account.account_id;
        let binding = ReleaseBinding {
            owner,
            id: &self.id,
            run: &self.run,
            key: &self.key,
            kind: kind_name(self.kind),
            input: &self.input_digest,
            result: &self.result_digest,
            hash: &sha256,
            expires_at: self.expires_at,
        }
        .seal()?;
        write(self.auth, |tx, now| {
            authorize(tx, self.account, now)?;
            self.check_live(cancelled)?;
            let current = load_source(
                tx,
                owner,
                &self.run,
                &self.input_digest,
                &self.result_digest,
                now,
                Some(&self.key),
            )?;
            if current.checkpoint_digest != self.source.checkpoint_digest
                || current.math_hash != self.source.math_hash
            {
                return Err(Error::Conflict);
            }
            let changed = tx.execute(
                "UPDATE export_packages SET state = 'released', sha256 = ?1, binding = ?2
                 WHERE owner = ?3 AND id = ?4 AND reservation_key = ?5 AND state = 'staged'
                    AND bytes = ?6 AND run = ?7 AND kind = ?8 AND input_digest = ?9 AND result_digest = ?10
                    AND EXISTS (SELECT 1 FROM artifact_reservations a WHERE a.owner = ?3 AND a.key = ?5
                        AND a.expires_at = ?11 AND a.expires_at > ?12 AND a.bytes = length(?6))
                    AND EXISTS (SELECT 1 FROM generation_read_leases l
                        WHERE l.owner = ?3 AND l.job_id = ?7 AND l.lease_id = ?5 AND l.expires_at > ?12)",
                params![sha256, binding, owner, self.id, self.key, bytes, self.run, kind_name(self.kind),
                    self.input_digest, self.result_digest, self.expires_at, now],
            )?;
            if changed != 1 {
                return Err(Error::Conflict);
            }
            self.check_live(cancelled)?;
            retention::release_run_lease(tx, owner, &self.run, &self.key)?;
            Ok(Released {
                id: self.id.clone(),
                kind: self.kind,
                sha256,
                bytes: bytes.len(),
                expires_at: self.expires_at,
            })
        })
    }

    pub(super) fn discard(&self) {
        if let Err(error) = write(self.auth, |tx, _| {
            let owner = self.account.account_id;
            retention::release_run_lease(tx, owner, &self.run, &self.key)?;
            retention::release_reservation(tx, owner, &self.key)?;
            Ok(())
        }) {
            eprintln!("discard export staging: {error:?}");
        }
    }
}

fn load_source(
    tx: &Transaction<'_>,
    owner: i64,
    run: &str,
    input_hash: &str,
    result_hash: &str,
    now: i64,
    lease: Option<&str>,
) -> Result<Source> {
    let (mut source, bound_input, actual_input, actual_result): (Source, String, String, String) = tx
        .query_row(
            "SELECT j.snapshot_hash, j.cursor, j.retained, j.checkpoint_digest, j.input_digest,
                i.digest, i.bytes, o.digest, o.bytes, j.game_id
         FROM generation_jobs j
         JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
         LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
         JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
         JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
         WHERE j.owner = ?1 AND j.id = ?2 AND j.driver = ?3
           AND j.cursor > 0 AND j.cursor <= j.seed_count
           AND ((j.expires_at > ?4 AND i.expires_at > ?4 AND o.expires_at > ?4) OR b.job_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM generation_read_leases l WHERE l.owner = ?1 AND l.job_id = ?2
                    AND l.lease_id = ?5 AND l.expires_at > ?4))
           AND (j.state = 'succeeded' OR (j.state = 'failed' AND j.failure IN ('seed_budget', 'retained_outcomes')))",
        (owner, run, DRIVER, now, lease),
            |row| {
                Ok((
                    Source {
                        math_hash: row.get(0)?,
                        cursor: row.get(1)?,
                        checkpoint: row.get(2)?,
                        checkpoint_digest: row.get(3)?,
                        input: row.get(6)?,
                        result: row.get(8)?,
                        game_id: row.get(9)?,
                    },
                    row.get(4)?,
                    row.get(5)?,
                    row.get(7)?,
                ))
            },
        )
        .optional()?
        .ok_or(Error::Missing)?;
    if input_hash != actual_input || result_hash != actual_result {
        return Err(Error::Conflict);
    }
    if digest(&source.input) != input_hash
        || digest(&source.result) != result_hash
        || input_digest(owner, run, &source.input) != bound_input
        || checkpoint_digest(&bound_input, source.cursor, &source.checkpoint)
            != source.checkpoint_digest
    {
        return Err(Error::ExportBlocked(
            "The frozen run evidence is corrupt.".into(),
        ));
    }
    source.game_id = source_game_id(tx, owner, run, source.game_id.take())?;
    Ok(source)
}

pub(super) struct Download {
    bytes: Vec<u8>,
    auth: Auth,
    owner: i64,
    key: String,
    lease: String,
}

impl AsRef<[u8]> for Download {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}

impl Drop for Download {
    fn drop(&mut self) {
        let (auth, owner, key, lease) = (
            self.auth.clone(),
            self.owner,
            self.key.clone(),
            self.lease.clone(),
        );
        let release = move || {
            if let Err(error) = write(&auth, |tx, now| {
                retention::release_reservation_lease(tx, owner, &key, &lease)?;
                collect_revoked(tx, owner, &key)?;
                retention::expire(tx, now)?;
                Ok(())
            }) {
                eprintln!("release export download lease: {error:?}");
            }
        };
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn_blocking(release);
        } else {
            release();
        }
    }
}

pub(super) fn download(
    auth: &Auth,
    account: &CurrentAccount,
    run: &str,
    id: &str,
) -> Result<(String, Download)> {
    let owner = account.account_id;
    let lease = nonce()?;
    let (hash, key, bytes) = write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let row = tx.query_row(
            "SELECT p.reservation_key, p.kind, p.input_digest, p.result_digest, p.sha256, p.binding, p.bytes, a.expires_at
             FROM export_packages p JOIN artifact_reservations a ON a.owner = p.owner AND a.key = p.reservation_key
             WHERE p.owner = ?1 AND p.run = ?2 AND p.id = ?3 AND p.state = 'released'
               AND a.expires_at > ?4 AND length(p.bytes) = a.bytes",
            (owner, run, id, now),
            |row| Ok(StoredDownload {
                key: row.get(0)?, kind: row.get(1)?, input: row.get(2)?, result: row.get(3)?,
                hash: row.get(4)?, binding: row.get(5)?, bytes: row.get(6)?, expires_at: row.get(7)?,
            }),
        ).optional()?.ok_or(Error::Missing)?;
        let binding = ReleaseBinding {
            owner,
            id,
            run,
            key: &row.key,
            kind: &row.kind,
            input: &row.input,
            result: &row.result,
            hash: &row.hash,
            expires_at: row.expires_at,
        }
        .seal()?;
        if digest(&row.bytes) != row.hash || binding != row.binding {
            return Err(Error::Corrupt);
        }
        retention::acquire_reservation_lease(
            tx,
            owner,
            &row.key,
            &lease,
            now.saturating_add(DOWNLOAD_SECONDS),
            now,
        )?;
        Ok((row.hash, row.key, row.bytes))
    })?;
    Ok((
        hash,
        Download {
            bytes,
            owner,
            key,
            lease,
            auth: auth.clone(),
        },
    ))
}

pub(super) fn cancel(auth: &Auth, account: &CurrentAccount, run: &str, id: &str) -> Result<()> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let key: String = tx
            .query_row(
                "UPDATE export_packages SET state = 'revoked', sha256 = NULL, binding = NULL
             WHERE owner = ?1 AND run = ?2 AND id = ?3 RETURNING reservation_key",
                (owner, run, id),
                |row| row.get(0),
            )
            .optional()?
            .ok_or(Error::Missing)?;
        retention::release_run_lease(tx, owner, run, &key)?;
        collect_revoked(tx, owner, &key)
    })
}

fn collect_revoked(tx: &Transaction<'_>, owner: i64, key: &str) -> Result<()> {
    let removable: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM export_packages WHERE owner = ?1 AND reservation_key = ?2 AND state = 'revoked')
         AND NOT EXISTS (SELECT 1 FROM artifact_reservation_leases WHERE owner = ?1 AND reservation_key = ?2)",
        (owner, key), |row| row.get(0),
    )?;
    if removable {
        retention::release_reservation(tx, owner, key)?;
    }
    Ok(())
}

fn nonce() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|error| Error::Storage(error.to_string()))?;
    Ok(format!("{:032x}", u128::from_be_bytes(bytes)))
}

struct StoredDownload {
    key: String,
    kind: String,
    input: String,
    result: String,
    hash: String,
    binding: String,
    bytes: Vec<u8>,
    expires_at: i64,
}

#[derive(serde::Serialize)]
struct ReleaseBinding<'a> {
    owner: i64,
    id: &'a str,
    run: &'a str,
    key: &'a str,
    kind: &'a str,
    input: &'a str,
    result: &'a str,
    hash: &'a str,
    expires_at: i64,
}

impl ReleaseBinding<'_> {
    fn seal(&self) -> Result<String> {
        Ok(digest(&serde_json::to_vec(&(
            "emotiona-export-release-v2",
            self,
        ))?))
    }
}

fn kind_name(kind: Kind) -> &'static str {
    match kind {
        Kind::Verified => "verified",
        Kind::Development => "development",
    }
}

pub(super) fn is_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

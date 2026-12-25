//! Sessions: sign-in, lookup with expiry, and sign-out.

use super::{
    Auth, AuthError, Role,
    http::UNKNOWN_CLIENT,
    limits::{AuthFailureOutcome, AuthFailureRecord, AuthFailureScope, Key},
    normalize_username,
    store::{hash_password, valid_password, verify_password},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::{OptionalExtension as _, Transaction, TransactionBehavior, params};
use sha2::{Digest as _, Sha256};
use std::sync::OnceLock;

/// A session with no request for this long has ended.
pub(crate) const IDLE_SECONDS: i64 = 43_200;
/// A session ends this long after sign-in, whatever its activity.
pub(crate) const ABSOLUTE_SECONDS: i64 = 604_800;
/// `last_seen_at` is written at most this often.
const TOUCH_SECONDS: i64 = 60;
/// Returning to an existing session after at least this much idle time records
/// a new session event.
const RESUME_GAP_SECONDS: i64 = 1_800;
const TOKEN_BYTES: usize = 32;
const TOKEN_CHARS: usize = 43;
/// Longest username that is kept as a limiter key. Longer ones share a prefix key.
const KEY_CHARS: usize = 64;

/// The account behind a valid session.
#[derive(Clone, Debug)]
pub(crate) struct CurrentAccount {
    pub(crate) account_id: i64,
    pub(crate) username: String,
    pub(crate) role: Role,
    pub(crate) token_hash: [u8; 32],
}

impl CurrentAccount {
    /// Recheck the exact session in the transaction that authorizes workspace access.
    pub(crate) fn is_active(&self, db: &Transaction<'_>, now: i64) -> rusqlite::Result<bool> {
        let times = db
            .query_row(
                "SELECT s.created_at, s.last_seen_at
                 FROM sessions s JOIN accounts a ON a.id = s.account_id
                 WHERE s.token_hash = ?1 AND s.account_id = ?2 AND a.disabled = 0",
                params![&self.token_hash[..], self.account_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(times.is_some_and(|(created, seen)| !session_expired(now, created, seen)))
    }
}

fn session_expired(now: i64, created_at: i64, last_seen_at: i64) -> bool {
    now.saturating_sub(last_seen_at) >= IDLE_SECONDS
        || now.saturating_sub(created_at) >= ABSOLUTE_SECONDS
}

/// A session that was just created. `token` goes to the browser once.
pub(crate) struct NewSession {
    pub(crate) username: String,
    pub(crate) role: Role,
    pub(crate) token: String,
}

#[derive(Debug)]
pub(crate) enum SignInError {
    /// Too many failures; try again in this many seconds.
    Limited(u64),
    /// Unknown user, wrong password or disabled account, deliberately alike.
    InvalidCredentials,
    Storage(AuthError),
}

impl From<AuthError> for SignInError {
    fn from(error: AuthError) -> Self {
        Self::Storage(error)
    }
}

impl From<rusqlite::Error> for SignInError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.into())
    }
}

#[derive(Debug)]
pub(crate) enum ChangePasswordError {
    /// Too many failures; try again in this many seconds.
    Limited(u64),
    IncorrectPassword,
    InvalidPassword,
    /// The account changed after the current password was checked: another
    /// password change, a reset, a disable or a revoke won, or this session
    /// ended. Nothing was written.
    CredentialsChanged,
    Storage(AuthError),
}

impl From<AuthError> for ChangePasswordError {
    fn from(error: AuthError) -> Self {
        Self::Storage(error)
    }
}

impl From<rusqlite::Error> for ChangePasswordError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.into())
    }
}

fn token_hash(token: &str) -> Option<[u8; 32]> {
    if token.len() != TOKEN_CHARS {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(token).ok()?;
    // Reject encodings with stray trailing bits: one token, one spelling.
    if bytes.len() != TOKEN_BYTES || URL_SAFE_NO_PAD.encode(&bytes) != token {
        return None;
    }
    Some(Sha256::digest(&bytes).into())
}

/// A password hash that no password matches, so that an unknown username still
/// costs one argon2 verification.
fn dummy_hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| hash_password("no account has this password").unwrap_or_default())
}

fn limiter_name(raw: &str) -> String {
    normalize_username(raw).unwrap_or_else(|| {
        raw.chars()
            .take(KEY_CHARS)
            .collect::<String>()
            .to_lowercase()
    })
}

struct Account {
    id: i64,
    username: String,
    password_hash: String,
    role: Role,
    disabled: bool,
    credential_version: i64,
}

/// A sign-in whose password was right. It is not a session yet: `commit_sign_in`
/// starts one only if the account has not changed since.
pub(super) struct Verified {
    account_id: i64,
    username: String,
    role: Role,
    credential_version: i64,
    client: String,
}

pub(crate) fn parse_role(role: &str) -> Role {
    if role == "root" {
        Role::Root
    } else {
        Role::Member
    }
}

impl Auth {
    fn now_unsigned(&self) -> u64 {
        u64::try_from(self.clock.now_secs()).unwrap_or(0)
    }

    /// The account behind `token`, or `None` when the token is malformed,
    /// unknown, expired or belongs to a disabled account. Expired and disabled
    /// sessions are deleted. Blocking: call from `spawn_blocking`.
    #[cfg(test)]
    pub(crate) fn authenticate(&self, token: &str) -> Result<Option<CurrentAccount>, AuthError> {
        self.authenticate_with_activity(token, true, None)
    }

    /// Like `authenticate`, and records a new session entry when `client`
    /// resumes after an idle gap or from a different IP address.
    pub(crate) fn authenticate_from(
        &self,
        token: &str,
        client: &str,
    ) -> Result<Option<CurrentAccount>, AuthError> {
        self.authenticate_with_activity(token, true, Some(client))
    }

    /// Validates a session without counting a background poll as activity.
    pub(crate) fn authenticate_passive(
        &self,
        token: &str,
    ) -> Result<Option<CurrentAccount>, AuthError> {
        self.authenticate_with_activity(token, false, None)
    }

    fn authenticate_with_activity(
        &self,
        token: &str,
        touch: bool,
        client: Option<&str>,
    ) -> Result<Option<CurrentAccount>, AuthError> {
        let Some(hash) = token_hash(token) else {
            return Ok(None);
        };
        let now = self.clock.now_secs();
        let mut db = self.db();
        let row = db
            .query_row(
                "SELECT s.account_id, s.created_at, s.last_seen_at, s.client, a.username, a.role, a.disabled \
                 FROM sessions s JOIN accounts a ON a.id = s.account_id \
                 WHERE s.token_hash = ?1",
                params![&hash[..]],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, i64>(6)?,
                    ))
                },
            )
            .optional()?;
        let Some((account_id, created_at, last_seen_at, session_client, username, role, disabled)) =
            row
        else {
            return Ok(None);
        };
        let ended = disabled != 0 || session_expired(now, created_at, last_seen_at);
        if ended {
            db.execute(
                "DELETE FROM sessions WHERE token_hash = ?1",
                params![&hash[..]],
            )?;
            return Ok(None);
        }
        if touch {
            let idle_resumed =
                client.is_some() && now.saturating_sub(last_seen_at) >= RESUME_GAP_SECONDS;
            let ip_changed = client
                .is_some_and(|current| !session_client.is_empty() && session_client != current);
            if let Some(current_client) = client.filter(|_| idle_resumed || ip_changed) {
                let transaction = Transaction::new(&mut db, TransactionBehavior::Immediate)?;
                transaction.execute(
                    "UPDATE sessions SET last_seen_at = ?1, client = ?2 WHERE token_hash = ?3",
                    params![now, current_client, &hash[..]],
                )?;
                record_session_event(&transaction, account_id, now, current_client)?;
                transaction.commit()?;
            } else if now.saturating_sub(last_seen_at) >= TOUCH_SECONDS {
                if let Some(current_client) = client.filter(|_| session_client.is_empty()) {
                    db.execute(
                        "UPDATE sessions SET last_seen_at = ?1, client = ?2 WHERE token_hash = ?3",
                        params![now, current_client, &hash[..]],
                    )?;
                } else {
                    db.execute(
                        "UPDATE sessions SET last_seen_at = ?1 WHERE token_hash = ?2",
                        params![now, &hash[..]],
                    )?;
                }
            } else if let Some(current_client) = client.filter(|_| session_client.is_empty()) {
                db.execute(
                    "UPDATE sessions SET client = ?1 WHERE token_hash = ?2",
                    params![current_client, &hash[..]],
                )?;
            }
        }
        Ok(Some(CurrentAccount {
            account_id,
            username,
            role: parse_role(&role),
            token_hash: hash,
        }))
    }

    /// Ends one session. Blocking.
    pub(crate) fn sign_out(&self, token_hash: &[u8; 32]) -> Result<(), AuthError> {
        self.db().execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            params![&token_hash[..]],
        )?;
        Ok(())
    }

    /// Checks a password and starts a session. `client` names where the attempt
    /// came from. Blocking: it runs argon2.
    pub(crate) fn sign_in(
        &self,
        username: &str,
        password: &str,
        client: &str,
    ) -> Result<NewSession, SignInError> {
        let result = self
            .verify_sign_in(username, password, client)
            .and_then(|verified| self.commit_sign_in(verified));
        if let Err(ref error) = result {
            let outcome = match error {
                SignInError::Limited(_) => Some(AuthFailureOutcome::RateLimited),
                SignInError::InvalidCredentials => Some(AuthFailureOutcome::InvalidCredentials),
                SignInError::Storage(_) => None,
            };
            if let Some(outcome) = outcome {
                self.record_auth_failure(
                    AuthFailureScope::Login,
                    outcome,
                    normalize_username(username),
                    client,
                );
            }
        }
        result
    }

    /// The slow half of a sign-in: the attempt limit and the password check,
    /// with no session started. Blocking: it runs argon2.
    pub(super) fn verify_sign_in(
        &self,
        username: &str,
        password: &str,
        client: &str,
    ) -> Result<Verified, SignInError> {
        let now = self.now_unsigned();
        let keys = [
            Key::Username(limiter_name(username)),
            Key::Address(client.to_owned()),
        ];
        {
            // Count the attempt as a failure before the slow check, so that
            // concurrent guesses cannot all pass the limit together. A success
            // takes it back below.
            let mut limiter = self
                .shared
                .limiter
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            limiter.check(&keys, now).map_err(SignInError::Limited)?;
            limiter.fail(&keys, now);
        }

        let account = match normalize_username(username) {
            Some(name) => self.find_account(&name)?,
            None => None,
        };
        // Unknown and invalid names verify against a dummy hash, so every
        // failure costs the same.
        let hash = match &account {
            Some(account) => account.password_hash.as_str(),
            None => dummy_hash(),
        };
        let matches = verify_password(password, hash);
        let account = match account {
            Some(account) if matches && !account.disabled => account,
            _ => return Err(SignInError::InvalidCredentials),
        };

        {
            let mut limiter = self
                .shared
                .limiter
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            limiter.clear(&keys[0]);
            limiter.forgive(&keys[1], now);
        }
        Ok(Verified {
            account_id: account.id,
            username: account.username,
            role: account.role,
            credential_version: account.credential_version,
            client: client.to_owned(),
        })
    }

    /// The fast half: starts the session, but only if the account is still
    /// enabled and its credentials are the ones that were verified. A password
    /// reset, a disable or a revoke that landed in between makes this
    /// `InvalidCredentials`, the same answer as a wrong password.
    pub(super) fn commit_sign_in(&self, verified: Verified) -> Result<NewSession, SignInError> {
        let token = self
            .start_session(
                verified.account_id,
                verified.credential_version,
                &verified.client,
            )?
            .ok_or(SignInError::InvalidCredentials)?;
        Ok(NewSession {
            username: verified.username,
            role: verified.role,
            token,
        })
    }

    /// Changes the password of `current` after checking `current_password`, and
    /// deletes the account's other sessions. `client` names where the request
    /// came from. A wrong current password counts against the sign-in attempt
    /// limit for the username and the address; a new password that is empty or
    /// too long is refused before that and costs no attempt. Blocking: it runs
    /// argon2 twice.
    pub(crate) fn change_password(
        &self,
        current: &CurrentAccount,
        current_password: &str,
        new_password: &str,
        client: &str,
    ) -> Result<(), ChangePasswordError> {
        let result = self
            .verify_current_password(current, current_password, new_password, client)
            .and_then(|version| self.commit_password_change(current, new_password, version));
        if let Err(ref error) = result {
            let outcome = match error {
                ChangePasswordError::Limited(_) => Some(AuthFailureOutcome::RateLimited),
                ChangePasswordError::IncorrectPassword => {
                    Some(AuthFailureOutcome::IncorrectPassword)
                }
                ChangePasswordError::InvalidPassword
                | ChangePasswordError::CredentialsChanged
                | ChangePasswordError::Storage(_) => None,
            };
            if let Some(outcome) = outcome {
                self.record_auth_failure(
                    AuthFailureScope::PasswordChange,
                    outcome,
                    normalize_username(&current.username),
                    client,
                );
            }
        }
        result
    }

    fn record_auth_failure(
        &self,
        scope: AuthFailureScope,
        outcome: AuthFailureOutcome,
        normalized_username: Option<String>,
        client: &str,
    ) {
        let record = AuthFailureRecord {
            occurred_at: self.clock.now_secs(),
            scope,
            outcome,
            normalized_username,
            client: if client.is_empty() {
                UNKNOWN_CLIENT.to_owned()
            } else {
                client.to_owned()
            },
        };
        let mut limiter = self
            .shared
            .limiter
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        limiter.record_failure(record);
    }

    /// The slow half of a password change: validates the new password, applies
    /// the attempt limit and checks the current password. Returns the
    /// credential version it checked against.
    pub(super) fn verify_current_password(
        &self,
        current: &CurrentAccount,
        current_password: &str,
        new_password: &str,
        client: &str,
    ) -> Result<i64, ChangePasswordError> {
        if !valid_password(new_password) {
            return Err(ChangePasswordError::InvalidPassword);
        }
        let now = self.now_unsigned();
        let keys = [
            Key::Username(current.username.clone()),
            Key::Address(client.to_owned()),
        ];
        {
            // Counted as a failure before the slow check, as in `sign_in`.
            let mut limiter = self
                .shared
                .limiter
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            limiter
                .check(&keys, now)
                .map_err(ChangePasswordError::Limited)?;
            limiter.fail(&keys, now);
        }

        let stored: Option<(String, i64)> = self
            .db()
            .query_row(
                "SELECT password_hash, credential_version FROM accounts WHERE id = ?1",
                [current.account_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let matches = match &stored {
            Some((hash, _)) => verify_password(current_password, hash),
            None => verify_password(current_password, dummy_hash()),
        };
        let Some((_, version)) = stored.filter(|_| matches) else {
            return Err(ChangePasswordError::IncorrectPassword);
        };

        let mut limiter = self
            .shared
            .limiter
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        limiter.clear(&keys[0]);
        limiter.forgive(&keys[1], now);
        Ok(version)
    }

    /// The fast half: stores the new password and deletes the other sessions,
    /// but only if the acting session still exists and the credentials are still
    /// at `version`. Otherwise another change won, nothing is written and the
    /// answer is `CredentialsChanged`. Blocking: it runs argon2.
    pub(super) fn commit_password_change(
        &self,
        current: &CurrentAccount,
        new_password: &str,
        version: i64,
    ) -> Result<(), ChangePasswordError> {
        // Hash before taking the database lock: hashing is slow on purpose.
        let new_hash = hash_password(new_password)?;
        let mut db = self.db();
        let transaction = Transaction::new(&mut db, TransactionBehavior::Immediate)?;
        let session_exists: bool = transaction.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?1 AND account_id = ?2)",
            params![&current.token_hash[..], current.account_id],
            |row| row.get(0),
        )?;
        let changed = transaction.execute(
            "UPDATE accounts SET password_hash = ?1, credential_version = credential_version + 1 \
             WHERE id = ?2 AND credential_version = ?3",
            params![new_hash, current.account_id, version],
        )?;
        if !session_exists || changed == 0 {
            // Dropping the transaction rolls it back.
            return Err(ChangePasswordError::CredentialsChanged);
        }
        transaction.execute(
            "DELETE FROM sessions WHERE account_id = ?1 AND token_hash <> ?2",
            params![current.account_id, &current.token_hash[..]],
        )?;
        transaction.commit()?;
        Ok(())
    }

    fn find_account(&self, username: &str) -> Result<Option<Account>, AuthError> {
        Ok(self
            .db()
            .query_row(
                "SELECT id, username, password_hash, role, disabled, credential_version \
                 FROM accounts WHERE username = ?1",
                [username],
                |row| {
                    Ok(Account {
                        id: row.get(0)?,
                        username: row.get(1)?,
                        password_hash: row.get(2)?,
                        role: parse_role(&row.get::<_, String>(3)?),
                        disabled: row.get::<_, i64>(4)? != 0,
                        credential_version: row.get(5)?,
                    })
                },
            )
            .optional()?)
    }

    /// Deletes ended sessions, then stores a new one and returns its token.
    /// `None` when the account is disabled or its credentials are no longer at
    /// `credential_version`: the check and the insert are one statement.
    /// Records the login in `account_logins` and keeps only the last 10.
    fn start_session(
        &self,
        account_id: i64,
        credential_version: i64,
        client: &str,
    ) -> Result<Option<String>, AuthError> {
        let mut bytes = [0_u8; TOKEN_BYTES];
        getrandom::fill(&mut bytes).map_err(|error| AuthError::Storage(error.to_string()))?;
        let token = URL_SAFE_NO_PAD.encode(bytes);
        let hash: [u8; 32] = Sha256::digest(bytes).into();
        let now = self.clock.now_secs();
        let mut db = self.db();
        let transaction = Transaction::new(&mut db, TransactionBehavior::Immediate)?;
        transaction.execute(
            "DELETE FROM sessions WHERE last_seen_at <= ?1 OR created_at <= ?2",
            params![
                now.saturating_sub(IDLE_SECONDS),
                now.saturating_sub(ABSOLUTE_SECONDS)
            ],
        )?;
        let inserted = transaction.execute(
            "INSERT INTO sessions (token_hash, account_id, created_at, last_seen_at, client) \
             SELECT ?1, id, ?3, ?3, ?5 FROM accounts \
             WHERE id = ?2 AND disabled = 0 AND credential_version = ?4",
            params![&hash[..], account_id, now, credential_version, client],
        )?;
        if inserted > 0 {
            record_session_event(&transaction, account_id, now, client)?;
        }
        transaction.commit()?;
        Ok((inserted > 0).then_some(token))
    }
}

/// Records a session event (login, resumed visit, or IP change) in
/// `account_logins` and keeps only the last 10 entries per account.
fn record_session_event(
    transaction: &Transaction<'_>,
    account_id: i64,
    now: i64,
    client: &str,
) -> rusqlite::Result<()> {
    transaction.execute(
        "INSERT INTO account_logins (account_id, logged_in_at, client) \
         VALUES (?1, ?2, ?3)",
        params![account_id, now, client],
    )?;
    transaction.execute(
        "DELETE FROM account_logins \
         WHERE account_id = ?1 \
           AND id NOT IN ( \
             SELECT id FROM account_logins \
             WHERE account_id = ?1 \
             ORDER BY logged_in_at DESC, id DESC \
             LIMIT 10 \
           )",
        params![account_id],
    )?;
    Ok(())
}

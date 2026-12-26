//! Members' OpenRouter keys at rest. Each is encrypted with a secret the
//! database never holds, and tied to its account.

use crate::{Auth, AuthError};
use axum::http::HeaderValue;
use chacha20poly1305::{
    KeyInit as _, XChaCha20Poly1305,
    aead::{Aead as _, Payload},
};
use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior};
use std::fmt;

const VERSION: i64 = 1;
const NONCE_BYTES: usize = 24;
const MAX_KEY_BYTES: usize = 512;

const SCHEMA: &str = "
CREATE TABLE chat_key_schema (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
) STRICT;
INSERT INTO chat_key_schema VALUES (1, 1);
CREATE TABLE openrouter_keys (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    nonce BLOB NOT NULL CHECK (length(nonce) = 24),
    sealed BLOB NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
";

/// The secret the keys are encrypted with. It is never shown.
#[derive(Clone)]
pub struct KeySecret([u8; 32]);

impl KeySecret {
    /// Reads exactly 64 lowercase hex digits.
    pub fn parse(text: &str) -> Option<Self> {
        let digits = text.as_bytes();
        if digits.len() != 64 {
            return None;
        }
        let digit = |byte: u8| match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            _ => None,
        };
        let mut secret = [0; 32];
        for (byte, pair) in secret.iter_mut().zip(digits.chunks_exact(2)) {
            *byte = digit(pair[0])? << 4 | digit(pair[1])?;
        }
        Some(Self(secret))
    }
}

impl fmt::Debug for KeySecret {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("KeySecret(..)")
    }
}

/// A member's OpenRouter key. It is never shown.
pub(super) struct ApiKey(String);

impl ApiKey {
    /// Takes only text that can be sent in a header.
    pub(super) fn new(text: String) -> Option<Self> {
        let fits = (1..=MAX_KEY_BYTES).contains(&text.len());
        (fits && text.bytes().all(|byte| byte.is_ascii_graphic())).then_some(Self(text))
    }

    /// The key as OpenRouter takes it, marked so that it is never printed. There
    /// is no other way to its text.
    pub(super) fn authorization(&self) -> HeaderValue {
        let mut value = HeaderValue::from_str(&format!("Bearer {}", self.0))
            .expect("a key can be sent in a header");
        value.set_sensitive(true);
        value
    }
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("ApiKey(..)")
    }
}

/// Creates the table for the keys. It has a version of its own, apart from the
/// accounts', so a release from before it can still open the database.
pub(crate) fn migrate(connection: &mut Connection) -> Result<(), AuthError> {
    let transaction = Transaction::new(connection, TransactionBehavior::Immediate)?;
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'chat_key_schema')",
        [],
        |row| row.get(0),
    )?;
    if exists {
        let version: Option<i64> = transaction
            .query_row(
                "SELECT version FROM chat_key_schema WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if version != Some(VERSION) {
            return Err(AuthError::Storage(format!(
                "unsupported chat key version {version:?}"
            )));
        }
    } else {
        transaction.execute_batch(SCHEMA)?;
    }
    transaction.commit()?;
    Ok(())
}

/// Forgets the account's key, whether or not it can be read.
pub(crate) fn delete(db: &Connection, account_id: i64) -> rusqlite::Result<()> {
    db.execute(
        "DELETE FROM openrouter_keys WHERE account_id = ?1",
        [account_id],
    )
    .map(drop)
}

/// The stored keys and the secret that opens them.
#[derive(Debug)]
pub(super) struct Keys {
    auth: Auth,
    secret: KeySecret,
}

/// What a sealed key is tied to: this use of the secret, and one account.
fn context(account_id: i64) -> String {
    format!("emotiona openrouter key 1 account {account_id}")
}

impl Keys {
    pub(super) fn new(auth: Auth, secret: KeySecret) -> Self {
        Self { auth, secret }
    }

    /// The accounts that the keys belong to.
    pub(super) fn auth(&self) -> &Auth {
        &self.auth
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new(&self.secret.0.into())
    }

    /// Stores the account's key in place of an earlier one. Returns false, and
    /// stores nothing, when the account was disabled, had its password reset or
    /// otherwise changed its credentials since they had `credential_version`.
    /// Blocking.
    pub(super) fn save(
        &self,
        account_id: i64,
        credential_version: i64,
        key: &ApiKey,
    ) -> Result<bool, AuthError> {
        let failed = |error: &dyn fmt::Display| AuthError::Storage(error.to_string());
        let mut nonce = [0; NONCE_BYTES];
        getrandom::fill(&mut nonce).map_err(|error| failed(&error))?;
        let sealed = self
            .cipher()
            .encrypt(
                &nonce.into(),
                Payload {
                    msg: key.0.as_bytes(),
                    aad: context(account_id).as_bytes(),
                },
            )
            .map_err(|error| failed(&error))?;
        let saved = self.auth.db().execute(
            "INSERT OR REPLACE INTO openrouter_keys (account_id, nonce, sealed, created_at) \
             SELECT id, ?3, ?4, ?5 FROM accounts WHERE id = ?1 AND credential_version = ?2",
            (
                account_id,
                credential_version,
                &nonce[..],
                sealed,
                self.auth.now_secs(),
            ),
        )?;
        Ok(saved == 1)
    }

    /// The account's key. One that can't be read counts as none. Blocking.
    pub(super) fn load(&self, account_id: i64) -> Result<Option<ApiKey>, AuthError> {
        let row: Option<([u8; NONCE_BYTES], Vec<u8>)> = self
            .auth
            .db()
            .query_row(
                "SELECT nonce, sealed FROM openrouter_keys WHERE account_id = ?1",
                [account_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row.and_then(|(nonce, sealed)| {
            let context = context(account_id);
            let payload = Payload {
                msg: &sealed,
                aad: context.as_bytes(),
            };
            let key = self.cipher().decrypt(&nonce.into(), payload).ok()?;
            ApiKey::new(String::from_utf8(key).ok()?)
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

    fn keys(secret: &str) -> (tempfile::TempDir, Keys) {
        let data = tempfile::tempdir().unwrap();
        let auth = Auth::open(data.path()).unwrap();
        auth.create_member("alice", "test").unwrap();
        auth.create_member("bob", "test").unwrap();
        (data, Keys::new(auth, KeySecret::parse(secret).unwrap()))
    }

    fn key(text: &str) -> ApiKey {
        ApiKey::new(text.into()).unwrap()
    }

    fn row(keys: &Keys, account_id: i64) -> (Vec<u8>, Vec<u8>) {
        keys.auth
            .db()
            .query_row(
                "SELECT nonce, sealed FROM openrouter_keys WHERE account_id = ?1",
                [account_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    }

    #[test]
    fn a_secret_is_exactly_64_lowercase_hex_digits() {
        let secret = KeySecret::parse(SECRET).unwrap();
        assert_eq!(secret.0, std::array::from_fn(|byte| byte as u8));
        assert_eq!(format!("{secret:?}"), "KeySecret(..)");
        assert_eq!(format!("{:?}", key("sk-1")), "ApiKey(..)");
        assert_eq!(key("sk-1").authorization(), "Bearer sk-1");
        assert_eq!(format!("{:?}", key("sk-1").authorization()), "Sensitive");
        for text in [
            "",
            &SECRET[2..],
            &format!("{SECRET}00"),
            &format!("{}0A", &SECRET[2..]),
            &format!("{}0g", &SECRET[2..]),
            &format!("{}\n", &SECRET[1..]),
            &format!("{}\u{e9}", &SECRET[2..]),
        ] {
            assert!(KeySecret::parse(text).is_none(), "{text}");
        }
    }

    #[test]
    fn a_key_comes_back_for_its_account_alone() {
        let (_data, keys) = keys(SECRET);
        assert!(keys.save(1, 0, &key("sk-alice")).unwrap());
        assert!(keys.save(2, 0, &key("sk-bob")).unwrap());
        assert_eq!(keys.load(1).unwrap().unwrap().0, "sk-alice");
        assert_eq!(keys.load(2).unwrap().unwrap().0, "sk-bob");
        assert!(keys.save(1, 0, &key("sk-new")).unwrap());
        assert_eq!(keys.load(1).unwrap().unwrap().0, "sk-new");
        assert!(keys.load(3).unwrap().is_none());
    }

    /// A second key under one nonce would give both away.
    #[test]
    fn every_save_uses_its_own_nonce() {
        let (_data, keys) = keys(SECRET);
        keys.save(1, 0, &key("sk-alice")).unwrap();
        let first = row(&keys, 1);
        keys.save(1, 0, &key("sk-alice")).unwrap();
        let second = row(&keys, 1);
        assert_ne!(first.0, second.0);
        assert_ne!(first.1, second.1);
    }

    #[test]
    fn a_changed_row_or_secret_reads_as_no_key() {
        let (_data, mut keys) = keys(SECRET);
        keys.save(1, 0, &key("sk-alice")).unwrap();
        let (nonce, sealed) = row(&keys, 1);
        let mut broken = sealed.clone();
        broken[0] ^= 1;
        for (nonce, sealed) in [(&nonce, broken), (&nonce, vec![]), (&vec![0; 24], sealed)] {
            keys.auth
                .db()
                .execute(
                    "UPDATE openrouter_keys SET nonce = ?1, sealed = ?2 WHERE account_id = 1",
                    (nonce, sealed),
                )
                .unwrap();
            assert!(keys.load(1).unwrap().is_none());
        }
        keys.save(1, 0, &key("sk-alice")).unwrap();
        keys.secret.0[31] ^= 1;
        assert!(keys.load(1).unwrap().is_none());
    }

    #[test]
    fn a_later_version_of_the_table_is_refused() {
        let (data, keys) = keys(SECRET);
        keys.auth
            .db()
            .execute("UPDATE chat_key_schema SET version = 2", [])
            .unwrap();
        assert_eq!(
            Auth::open(data.path()).err(),
            Some(AuthError::Storage(
                "unsupported chat key version Some(2)".into()
            ))
        );
    }
}

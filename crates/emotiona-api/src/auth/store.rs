use super::{Auth, AuthError, Clock, Role, Shared, limits::AttemptLimiter, normalize_username};
use argon2::{
    Argon2, PasswordHash,
    password_hash::{PasswordHasher, PasswordVerifier, SaltString},
};
use rusqlite::{Connection, Transaction, TransactionBehavior, ffi};
use std::{
    fs::OpenOptions,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

const DATABASE_FILE: &str = "accounts.sqlite3";
const SCHEMA_VERSION: i64 = 1;
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_PASSWORD_BYTES: usize = 1024;
const SALT_BYTES: usize = 16;

/// Migration 1.
const SCHEMA_1: &str = "
CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('root', 'member')),
    disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
    created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
    token_hash BLOB PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);
";

impl Auth {
    /// Opens `accounts.sqlite3` in `data_dir`, creating or migrating it.
    pub fn open(data_dir: &Path) -> Result<Auth, AuthError> {
        let path = data_dir.join(DATABASE_FILE);
        create_private_file(&path)?;
        let mut connection = Connection::open(&path)?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        connection.execute_batch("PRAGMA foreign_keys = ON;")?;
        migrate(&mut connection)?;
        connection.execute_batch("PRAGMA journal_mode = WAL;")?;
        Ok(Auth {
            shared: Arc::new(Shared {
                db: Mutex::new(connection),
                limiter: Mutex::new(AttemptLimiter::default()),
            }),
            clock: Clock::system(),
        })
    }

    /// Creates the root account. Refuses when any root account exists.
    pub fn create_root(&self, username: &str, password: &str) -> Result<(), AuthError> {
        self.create(username, password, Role::Root)
    }

    pub fn create_member(&self, username: &str, password: &str) -> Result<(), AuthError> {
        self.create(username, password, Role::Member)
    }

    /// Disables or enables an account. Hosting slice 6 replaces this test hook.
    #[doc(hidden)]
    pub fn set_disabled(&self, username: &str, disabled: bool) -> Result<(), AuthError> {
        let username = normalize_username(username).ok_or(AuthError::NoSuchAccount)?;
        let changed = self.db().execute(
            "UPDATE accounts SET disabled = ?1 WHERE username = ?2",
            (i64::from(disabled), username),
        )?;
        if changed == 0 {
            return Err(AuthError::NoSuchAccount);
        }
        Ok(())
    }

    fn create(&self, username: &str, password: &str, role: Role) -> Result<(), AuthError> {
        let username = normalize_username(username).ok_or(AuthError::InvalidUsername)?;
        if password.is_empty() || password.len() > MAX_PASSWORD_BYTES {
            return Err(AuthError::InvalidPassword);
        }
        // Hash before taking the database lock: hashing is slow on purpose.
        let hash = hash_password(password)?;
        let created_at = self.clock.now_secs();
        let mut db = self.db();
        let transaction = Transaction::new(&mut db, TransactionBehavior::Immediate)?;
        if role == Role::Root && root_exists(&transaction)? {
            return Err(AuthError::RootExists);
        }
        let inserted = transaction.execute(
            "INSERT INTO accounts (username, password_hash, role, created_at) \
             VALUES (?1, ?2, ?3, ?4)",
            (username, hash, role.as_str(), created_at),
        );
        match inserted {
            Ok(_) => {}
            Err(rusqlite::Error::SqliteFailure(error, _))
                if error.extended_code.get() == ffi::SQLITE_CONSTRAINT_UNIQUE =>
            {
                return Err(AuthError::UsernameTaken);
            }
            Err(error) => return Err(error.into()),
        }
        transaction.commit()?;
        Ok(())
    }
}

fn root_exists(transaction: &Transaction<'_>) -> rusqlite::Result<bool> {
    transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM accounts WHERE role = 'root')",
        [],
        |row| row.get(0),
    )
}

pub(super) fn hash_password(password: &str) -> Result<String, AuthError> {
    let mut salt = [0_u8; SALT_BYTES];
    getrandom::fill(&mut salt).map_err(|error| AuthError::Storage(error.to_string()))?;
    let salt =
        SaltString::encode_b64(&salt).map_err(|error| AuthError::Storage(error.to_string()))?;
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|error| AuthError::Storage(error.to_string()))
}

/// Whether `password` matches the argon2 PHC string `hash`.
pub(super) fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|parsed| {
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok()
    })
}

/// Creates the database file when it is missing, readable only by its owner.
fn create_private_file(path: &Path) -> Result<(), AuthError> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    options
        .open(path)
        .map(drop)
        .map_err(|error| AuthError::Storage(format!("cannot open {}: {error}", path.display())))
}

fn migrate(connection: &mut Connection) -> Result<(), AuthError> {
    // Immediate, and read again inside, so two processes opening a new database
    // at once cannot both create the tables.
    let transaction = Transaction::new(connection, TransactionBehavior::Immediate)?;
    let version: i64 = transaction.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(AuthError::Storage(format!(
            "database version {version} is newer than this release"
        )));
    }
    if version < 1 {
        transaction.execute_batch(SCHEMA_1)?;
        transaction.pragma_update(None, "user_version", 1)?;
    }
    transaction.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use rusqlite::Connection;
    use std::{
        fs,
        path::Path,
        time::{Duration, SystemTime},
    };

    fn auth() -> (tempfile::TempDir, Auth) {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::open(dir.path()).unwrap();
        (dir, auth)
    }

    fn raw(dir: &Path) -> Connection {
        Connection::open(dir.join("accounts.sqlite3")).unwrap()
    }

    fn user_version(dir: &Path) -> i64 {
        raw(dir)
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn creates_schema_and_reopens() {
        let (dir, auth) = auth();
        assert_eq!(user_version(dir.path()), 1);
        let tables: Vec<String> = {
            let connection = raw(dir.path());
            let mut statement = connection
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
                .unwrap();
            statement
                .query_map([], |row| row.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        };
        assert!(tables.contains(&"accounts".to_owned()), "{tables:?}");
        assert!(tables.contains(&"sessions".to_owned()), "{tables:?}");

        auth.create_member("alice", "secret").unwrap();
        drop(auth);
        let reopened = Auth::open(dir.path()).unwrap();
        assert_eq!(user_version(dir.path()), 1);
        assert_eq!(
            reopened.create_member("alice", "secret"),
            Err(AuthError::UsernameTaken)
        );
    }

    #[test]
    fn refuses_newer_database_version() {
        let dir = tempfile::tempdir().unwrap();
        raw(dir.path())
            .execute_batch("PRAGMA user_version = 2")
            .unwrap();
        assert_eq!(
            Auth::open(dir.path()).err(),
            Some(AuthError::Storage(
                "database version 2 is newer than this release".into()
            ))
        );
    }

    #[test]
    fn stores_argon2id_hashes_not_passwords() {
        let (dir, auth) = auth();
        let password = "correct horse battery staple";
        auth.create_member("alice", password).unwrap();
        let hash: String = raw(dir.path())
            .query_row(
                "SELECT password_hash FROM accounts WHERE username = 'alice'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(hash.starts_with("$argon2id$"), "{hash}");
        for entry in fs::read_dir(dir.path()).unwrap() {
            let bytes = fs::read(entry.unwrap().path()).unwrap();
            assert!(
                !bytes
                    .windows(password.len())
                    .any(|window| window == password.as_bytes()),
                "a data file holds the plaintext password"
            );
        }
    }

    #[test]
    fn normalizes_and_validates_usernames() {
        assert_eq!(
            normalize_username("Studio-Root").as_deref(),
            Some("studio-root")
        );
        for valid in ["a", "0", "a.b_c-d", &"a".repeat(32)] {
            assert_eq!(normalize_username(valid).as_deref(), Some(valid));
        }
        for invalid in [
            "",
            &"a".repeat(33),
            "-x",
            ".x",
            "_x",
            "a b",
            "ü",
            "a/b",
            "a\n",
        ] {
            assert_eq!(normalize_username(invalid), None, "{invalid:?}");
        }
        let (_dir, auth) = auth();
        assert_eq!(
            auth.create_member("-x", "secret"),
            Err(AuthError::InvalidUsername)
        );
    }

    #[test]
    fn rejects_empty_and_oversized_passwords() {
        let (_dir, auth) = auth();
        assert_eq!(
            auth.create_member("alice", ""),
            Err(AuthError::InvalidPassword)
        );
        assert_eq!(
            auth.create_member("alice", &"p".repeat(1025)),
            Err(AuthError::InvalidPassword)
        );
        assert_eq!(
            auth.create_root("alice", &"p".repeat(1025)),
            Err(AuthError::InvalidPassword)
        );
        auth.create_member("alice", &"p".repeat(1024)).unwrap();
    }

    #[test]
    fn create_root_refuses_when_root_exists() {
        let (dir, auth) = auth();
        auth.create_root("Studio-Root", "secret").unwrap();
        assert_eq!(
            auth.create_root("studio-root", "secret"),
            Err(AuthError::RootExists)
        );
        assert_eq!(
            auth.create_root("another", "secret"),
            Err(AuthError::RootExists)
        );
        let (role, username): (String, String) = raw(dir.path())
            .query_row("SELECT role, username FROM accounts", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!((role.as_str(), username.as_str()), ("root", "studio-root"));
        auth.create_member("member", "secret").unwrap();
    }

    #[test]
    fn duplicate_usernames_are_refused() {
        let (_dir, auth) = auth();
        auth.create_member("alice", "one").unwrap();
        assert_eq!(
            auth.create_member("Alice", "two"),
            Err(AuthError::UsernameTaken)
        );
        assert_eq!(
            auth.create_root("ALICE", "two"),
            Err(AuthError::UsernameTaken)
        );
    }

    #[test]
    fn set_disabled_unknown_account_errors() {
        let (dir, auth) = auth();
        assert_eq!(
            auth.set_disabled("ghost", true),
            Err(AuthError::NoSuchAccount)
        );
        auth.create_member("alice", "secret").unwrap();
        auth.set_disabled("Alice", true).unwrap();
        let disabled = |dir: &Path| -> i64 {
            raw(dir)
                .query_row(
                    "SELECT disabled FROM accounts WHERE username = 'alice'",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(disabled(dir.path()), 1);
        auth.set_disabled("alice", false).unwrap();
        assert_eq!(disabled(dir.path()), 0);
    }

    #[test]
    fn records_creation_time_from_the_clock() {
        let (dir, auth) = auth();
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let auth = auth.with_clock(Clock::new(move || now));
        auth.create_member("alice", "secret").unwrap();
        let created: i64 = raw(dir.path())
            .query_row("SELECT created_at FROM accounts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(created, 1_700_000_000);
    }

    #[test]
    fn roles_have_stable_names() {
        assert_eq!(Role::Root.as_str(), "root");
        assert_eq!(Role::Member.as_str(), "member");
    }

    #[cfg(unix)]
    #[test]
    fn database_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, _auth) = auth();
        let mode = fs::metadata(dir.path().join("accounts.sqlite3"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}

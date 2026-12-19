//! Accounts and sign-in: the account store, sessions, the attempt limit and the
//! HTTP routes and middleware that enforce them.

use std::{
    error::Error,
    fmt,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) mod admin;
pub(crate) mod http;
pub(crate) mod limits;
pub(crate) mod sessions;
mod store;

pub(crate) use sessions::CurrentAccount;

const MAX_USERNAME_CHARS: usize = 32;

/// What an account may do. The root account manages the others.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Root,
    Member,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Root => "root",
            Self::Member => "member",
        }
    }
}

/// One recorded sign-in for an account.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoginRecord {
    /// Seconds since the Unix epoch.
    pub logged_in_at: i64,
    pub client: String,
}

/// One account as an administrator sees it. `sessions` counts the live ones:
/// not idle for 12 hours and not older than 7 days.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountSummary {
    pub username: String,
    pub role: Role,
    pub disabled: bool,
    /// Seconds since the Unix epoch.
    pub created_at: i64,
    pub sessions: i64,
    /// Up to the last 10 successful logins, newest first.
    pub recent_logins: Vec<LoginRecord>,
}

/// The source of the current time, so tests can move it.
#[derive(Clone)]
pub struct Clock(Arc<dyn Fn() -> SystemTime + Send + Sync>);

impl Clock {
    pub fn system() -> Self {
        Self::new(SystemTime::now)
    }

    pub fn new(now: impl Fn() -> SystemTime + Send + Sync + 'static) -> Self {
        Self(Arc::new(now))
    }

    /// Whole seconds since the Unix epoch.
    pub(crate) fn now_secs(&self) -> i64 {
        (self.0)().duration_since(UNIX_EPOCH).map_or(0, |elapsed| {
            i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
        })
    }
}

impl fmt::Debug for Clock {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Clock(..)")
    }
}

/// The account store. Cloning shares the same database.
#[derive(Clone)]
pub struct Auth {
    shared: Arc<Shared>,
    clock: Clock,
}

/// State shared by every clone of `Auth`.
struct Shared {
    db: Mutex<rusqlite::Connection>,
    limiter: Mutex<limits::AttemptLimiter>,
}

impl Auth {
    pub(crate) fn db(&self) -> MutexGuard<'_, rusqlite::Connection> {
        self.shared
            .db
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn now_secs(&self) -> i64 {
        self.clock.now_secs()
    }

    /// Read-only snapshot of active rate-limit buckets and recent auth failures.
    /// Must be called outside `self.db()` to avoid nesting locks.
    pub(crate) fn rate_limit_snapshot(&self, now: u64) -> limits::RateLimitSnapshot {
        self.shared
            .limiter
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .snapshot(now)
    }

    /// Replaces the clock. Tests use this to move time.
    #[doc(hidden)]
    #[must_use]
    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.clock = clock;
        self
    }
}

impl fmt::Debug for Auth {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Auth(..)")
    }
}

/// Why an account operation failed. `Display` is the message the CLI prints.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthError {
    InvalidUsername,
    InvalidPassword,
    RootExists,
    UsernameTaken,
    NoSuchAccount,
    /// An administrator tried to change the root account.
    RootProtected,
    Storage(String),
}

impl fmt::Display for AuthError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidUsername => formatter.write_str(
                "username must be 1-32 characters of a-z, 0-9, '.', '_' or '-' \
                 and start with a letter or digit",
            ),
            Self::InvalidPassword => formatter.write_str("password must be 1-1024 bytes"),
            Self::RootExists => formatter.write_str("a root account already exists"),
            Self::UsernameTaken => formatter.write_str("that username is already taken"),
            Self::NoSuchAccount => formatter.write_str("no such account"),
            Self::RootProtected => formatter.write_str("the root account cannot be changed"),
            Self::Storage(message) => formatter.write_str(message),
        }
    }
}

impl Error for AuthError {}

impl From<rusqlite::Error> for AuthError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

/// Lowercases `raw` and returns it when it is a valid username.
pub(crate) fn normalize_username(raw: &str) -> Option<String> {
    let name = raw.to_ascii_lowercase();
    let mut chars = name.chars();
    let first = chars.next()?;
    let valid = name.len() <= MAX_USERNAME_CHARS
        && (first.is_ascii_lowercase() || first.is_ascii_digit())
        && chars
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'));
    valid.then_some(name)
}

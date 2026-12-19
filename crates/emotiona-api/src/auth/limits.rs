//! A sliding-window limit on failed sign-ins.

use std::collections::{HashMap, VecDeque};

/// How long a failure counts against a key.
pub(crate) const WINDOW_SECONDS: u64 = 900;
pub(crate) const USERNAME_LIMIT: usize = 5;
pub(crate) const ADDRESS_LIMIT: usize = 20;
/// Above this many keys, keys with no failure in the window are dropped.
const PRUNE_ABOVE: usize = 1024;
/// Maximum number of recent auth failures retained in memory for ops telemetry.
pub(crate) const MAX_RECENT_FAILURES: usize = 50;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AuthFailureScope {
    Login,
    PasswordChange,
}

impl AuthFailureScope {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Login => "login",
            Self::PasswordChange => "password_change",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AuthFailureOutcome {
    InvalidCredentials,
    IncorrectPassword,
    RateLimited,
}

impl AuthFailureOutcome {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::InvalidCredentials => "invalid_credentials",
            Self::IncorrectPassword => "incorrect_password",
            Self::RateLimited => "rate_limited",
        }
    }
}

/// One recent failed authentication attempt kept in memory for ops telemetry.
/// `normalized_username` stores only `normalize_username(raw)` so raw invalid
/// inputs or mistyped passwords are never retained in RAM.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AuthFailureRecord {
    pub(crate) occurred_at: i64,
    pub(crate) scope: AuthFailureScope,
    pub(crate) outcome: AuthFailureOutcome,
    pub(crate) normalized_username: Option<String>,
    pub(crate) client: String,
}

/// Read-only view of one active sliding-window bucket at a point in time.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct BucketSnapshot {
    pub(crate) key: Key,
    pub(crate) failures: usize,
    pub(crate) limit: usize,
    pub(crate) locked: bool,
    pub(crate) retry_after_seconds: u64,
    pub(crate) last_failure_at: u64,
}

/// Point-in-time read-only snapshot of `AttemptLimiter` and recent auth failures.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct RateLimitSnapshot {
    pub(crate) buckets: Vec<BucketSnapshot>,
    pub(crate) recent_failures: Vec<AuthFailureRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Key {
    Username(String),
    Address(String),
}

impl Key {
    fn limit(&self) -> usize {
        match self {
            Self::Username(_) => USERNAME_LIMIT,
            Self::Address(_) => ADDRESS_LIMIT,
        }
    }
}

#[derive(Debug, Default)]
pub(crate) struct AttemptLimiter {
    /// Failure times in seconds, oldest first.
    failures: HashMap<Key, Vec<u64>>,
    /// Recent authentication failures, newest first, bounded by `MAX_RECENT_FAILURES`.
    recent_failures: VecDeque<AuthFailureRecord>,
}

impl AttemptLimiter {
    /// `Ok` when no key is at its limit, otherwise the seconds until the first
    /// key has room again (at least 1).
    pub(crate) fn check(&mut self, keys: &[Key], now: u64) -> Result<(), u64> {
        let mut wait = 0;
        for key in keys {
            let Some(times) = self.failures.get_mut(key) else {
                continue;
            };
            times.retain(|time| time.saturating_add(WINDOW_SECONDS) > now);
            let limit = key.limit();
            if times.len() >= limit {
                // Room returns when enough of the oldest failures leave the window.
                let frees_room = times[times.len() - limit];
                wait = wait.max(
                    frees_room
                        .saturating_add(WINDOW_SECONDS)
                        .saturating_sub(now),
                );
            }
        }
        if wait == 0 { Ok(()) } else { Err(wait.max(1)) }
    }

    /// Records a failure against every key.
    pub(crate) fn fail(&mut self, keys: &[Key], now: u64) {
        for key in keys {
            let times = self.failures.entry(key.clone()).or_default();
            times.push(now);
            times.sort_unstable();
        }
        if self.failures.len() > PRUNE_ABOVE {
            self.failures.retain(|_, times| {
                times
                    .iter()
                    .any(|time| time.saturating_add(WINDOW_SECONDS) > now)
            });
        }
    }

    /// Forgets every failure of `key`.
    pub(crate) fn clear(&mut self, key: &Key) {
        self.failures.remove(key);
    }

    /// Takes back one failure of `key` recorded at `time`.
    pub(crate) fn forgive(&mut self, key: &Key, time: u64) {
        if let Some(times) = self.failures.get_mut(key) {
            if let Some(index) = times.iter().position(|&recorded| recorded == time) {
                times.remove(index);
            }
            if times.is_empty() {
                self.failures.remove(key);
            }
        }
    }

    /// Appends a recent authentication failure to the bounded in-memory ring buffer.
    pub(crate) fn record_failure(&mut self, record: AuthFailureRecord) {
        self.recent_failures.push_front(record);
        self.recent_failures.truncate(MAX_RECENT_FAILURES);
    }

    /// Returns a read-only snapshot of active rate-limit buckets pruned against
    /// `now` (without mutating limiter state) and the bounded recent-failure ring.
    pub(crate) fn snapshot(&self, now: u64) -> RateLimitSnapshot {
        let mut buckets = Vec::new();
        for (key, times) in &self.failures {
            let active: Vec<u64> = times
                .iter()
                .copied()
                .filter(|time| time.saturating_add(WINDOW_SECONDS) > now)
                .collect();
            if active.is_empty() {
                continue;
            }
            let failures = active.len();
            let limit = key.limit();
            let locked = failures >= limit;
            let retry_after_seconds = if locked {
                let frees_room = active[failures - limit];
                frees_room
                    .saturating_add(WINDOW_SECONDS)
                    .saturating_sub(now)
                    .max(1)
            } else {
                0
            };
            let last_failure_at = *active.last().expect("active is non-empty");
            buckets.push(BucketSnapshot {
                key: key.clone(),
                failures,
                limit,
                locked,
                retry_after_seconds,
                last_failure_at,
            });
        }
        RateLimitSnapshot {
            buckets,
            recent_failures: self.recent_failures.iter().cloned().collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(name: &str) -> Key {
        Key::Username(name.into())
    }

    #[test]
    fn locks_a_key_at_its_limit_until_the_oldest_failure_leaves_the_window() {
        let mut limiter = AttemptLimiter::default();
        let keys = [user("a")];
        for second in 0..5 {
            assert_eq!(limiter.check(&keys, 100 + second), Ok(()));
            limiter.fail(&keys, 100 + second);
        }
        assert_eq!(limiter.check(&keys, 105), Err(895));
        assert_eq!(limiter.check(&keys, 999), Err(1));
        assert_eq!(limiter.check(&keys, 1000), Ok(()));
        assert_eq!(limiter.check(&[user("b")], 105), Ok(()));
    }

    #[test]
    fn clear_and_forgive_remove_failures() {
        let mut limiter = AttemptLimiter::default();
        let (name, address) = (user("a"), Key::Address("1.2.3.4".into()));
        for _ in 0..5 {
            limiter.fail(&[name.clone(), address.clone()], 10);
        }
        limiter.clear(&name);
        assert_eq!(limiter.check(std::slice::from_ref(&name), 11), Ok(()));
        assert_eq!(limiter.check(std::slice::from_ref(&address), 11), Ok(()));
        for _ in 0..15 {
            limiter.fail(std::slice::from_ref(&address), 10);
        }
        assert!(limiter.check(std::slice::from_ref(&address), 11).is_err());
        limiter.forgive(&address, 10);
        assert_eq!(limiter.check(&[address], 11), Ok(()));
    }

    #[test]
    fn drops_stale_keys_when_it_holds_many() {
        let mut limiter = AttemptLimiter::default();
        for index in 0..=PRUNE_ABOVE {
            limiter.fail(&[user(&format!("old{index}"))], 0);
        }
        limiter.fail(&[user("fresh")], 10_000);
        assert_eq!(limiter.failures.len(), 1);
    }

    #[test]
    fn snapshot_prunes_without_mutating_and_caps_recent_failures() {
        let mut limiter = AttemptLimiter::default();
        let locked_user = user("locked");
        let stale_user = user("stale");
        limiter.fail(std::slice::from_ref(&stale_user), 10);
        for offset in 0..5 {
            limiter.fail(std::slice::from_ref(&locked_user), 1000 + offset);
        }

        let snap = limiter.snapshot(1005);
        assert_eq!(snap.buckets.len(), 1);
        assert_eq!(snap.buckets[0].key, locked_user);
        assert!(snap.buckets[0].locked);
        assert_eq!(snap.buckets[0].failures, 5);
        assert_eq!(snap.buckets[0].limit, USERNAME_LIMIT);
        assert_eq!(snap.buckets[0].retry_after_seconds, 895);
        assert_eq!(snap.buckets[0].last_failure_at, 1004);
        // Snapshot must not mutate the underlying map.
        assert_eq!(limiter.failures.len(), 2);

        for i in 0..60_i64 {
            limiter.record_failure(AuthFailureRecord {
                occurred_at: 2000 + i,
                scope: AuthFailureScope::Login,
                outcome: AuthFailureOutcome::InvalidCredentials,
                normalized_username: Some(format!("user{i}")),
                client: "198.51.100.1".into(),
            });
        }
        let snap = limiter.snapshot(2100);
        assert_eq!(snap.recent_failures.len(), MAX_RECENT_FAILURES);
        assert_eq!(snap.recent_failures[0].occurred_at, 2059);
        assert_eq!(
            snap.recent_failures[MAX_RECENT_FAILURES - 1].occurred_at,
            2010
        );
    }
}

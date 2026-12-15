//! A sliding-window limit on failed sign-ins.

use std::collections::HashMap;

/// How long a failure counts against a key.
pub(crate) const WINDOW_SECONDS: u64 = 900;
const USERNAME_LIMIT: usize = 5;
const ADDRESS_LIMIT: usize = 20;
/// Above this many keys, keys with no failure in the window are dropped.
const PRUNE_ABOVE: usize = 1024;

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
}

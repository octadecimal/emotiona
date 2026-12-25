//! Who may send a message now, and until when it may wait.

use super::source::Failure;
use crate::RETRY_AFTER_SECONDS;
use emotiona_contract::chat::ChatError;
use sha2::{Digest as _, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};
use tokio::time::Instant;

/// How long one message may take, its retry included.
pub(super) const MESSAGE_TIME: Duration = Duration::from_secs(75);
const PER_MINUTE: usize = 10;
const MINUTE: Duration = Duration::from_secs(60);
const SERVER_SLOTS: usize = 8;
/// How long a message is remembered, so that a late retry of it is refused.
const REMEMBER: Duration = Duration::from_secs(600);

/// A message that was let through.
#[derive(Debug)]
struct Taken {
    /// When it was let through. It counts toward the limits from then.
    at: Instant,
    /// When its request arrived, which its time runs from.
    arrived: Instant,
    words: [u8; 32],
    retry: bool,
}

#[derive(Debug, Default)]
struct Accounts {
    /// Accounts with a message being answered: the server's slots in use.
    answering: HashSet<i64>,
    /// Each account's recent messages, in the order they were let through.
    recent: HashMap<i64, VecDeque<Taken>>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Limits(Arc<Mutex<Accounts>>);

/// Holds the account's slot and one of the server's until dropped, which also
/// happens when the message is cancelled or its source panics.
#[derive(Debug)]
pub(super) struct Slot {
    limits: Limits,
    account: i64,
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.limits.lock().answering.remove(&self.account);
    }
}

impl Limits {
    fn lock(&self) -> MutexGuard<'_, Accounts> {
        // Nothing panics while holding it, and a slot must always be freed.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Lets a message through, with its slot and the time it must end by. The
    /// time runs from when the request arrived, and the limits from now, after
    /// its body was read.
    ///
    /// A retry is a second request for the same words, so it ends when the
    /// account's latest message with those words would have. With no such
    /// message, after a restart for one, it has its own 75 seconds.
    pub(super) fn admit(
        &self,
        account: i64,
        message: &str,
        retry: bool,
        arrived: Instant,
    ) -> Result<(Slot, Instant), Failure> {
        let words: [u8; 32] = Sha256::digest(message.as_bytes()).into();
        let mut accounts = self.lock();
        // Read under the lock, so each account's list stays in order.
        let now = Instant::now();
        if accounts.answering.contains(&account) {
            return Err(ChatError::AlreadyAnswering.into());
        }
        let recent = accounts.recent.entry(account).or_default();
        while recent
            .front()
            .is_some_and(|taken| now.duration_since(taken.at) >= REMEMBER)
        {
            recent.pop_front();
        }
        let started = retry
            .then(|| {
                recent
                    .iter()
                    .rev()
                    .find(|taken| !taken.retry && taken.words == words)
                    .map(|taken| taken.arrived)
            })
            .flatten()
            .unwrap_or(arrived);
        let end = started + MESSAGE_TIME;
        if end <= now {
            return Err(ChatError::TimedOut.into());
        }
        let mut within_a_minute = recent
            .iter()
            .filter(|taken| now.duration_since(taken.at) < MINUTE);
        if let Some(oldest) = within_a_minute.next()
            && within_a_minute.count() + 1 >= PER_MINUTE
        {
            let wait = (oldest.at + MINUTE).duration_since(now);
            return Err(Failure {
                retry_after: Some(u32::try_from(wait.as_millis().div_ceil(1000)).unwrap_or(60)),
                ..ChatError::RateLimited.into()
            });
        }
        if accounts.answering.len() >= SERVER_SLOTS {
            return Err(Failure {
                retry_after: Some(RETRY_AFTER_SECONDS),
                ..ChatError::ServerBusy.into()
            });
        }
        accounts
            .recent
            .entry(account)
            .or_default()
            .push_back(Taken {
                at: now,
                arrived,
                words,
                retry,
            });
        accounts.answering.insert(account);
        let slot = Slot {
            limits: self.clone(),
            account,
        };
        Ok((slot, end))
    }
}

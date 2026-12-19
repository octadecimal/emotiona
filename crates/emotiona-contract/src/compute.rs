//! Bounded deterministic compute thread pool backed by a dedicated Rayon pool.
//!
//! `emotiona-contract` is the sole crate in the workspace that depends on `rayon`.
//! Downstream crates (`emotiona-export`, `emotiona-api`) execute parallel work strictly
//! through [`ComputePool`] so Rayon's unbounded global thread pool is never touched.

use std::{fmt, ops::Range};

/// Hard upper bound on compute worker threads per [`ComputePool`].
pub const MAX_COMPUTE_THREADS: usize = 64;

/// Pure core-count-to-thread-count sizing policy:
/// - `<= 1` cores -> `1`
/// - `2` cores -> `2` (maximizes single-job throughput on 2-vCPU hosts while Tokio preempts cleanly)
/// - `>= 3` cores -> `(cores - 1).min(16)` (leaves headroom for HTTP/SQLite/OS threads)
pub fn default_compute_threads_for_cores(cores: usize) -> usize {
    match cores {
        0 | 1 => 1,
        2 => 2,
        n => (n - 1).min(16),
    }
}

/// Default bounded compute thread count derived from `std::thread::available_parallelism`.
pub fn default_compute_threads() -> usize {
    let cores = std::thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .unwrap_or(1);
    default_compute_threads_for_cores(cores)
}

/// Error returned when constructing a [`ComputePool`] fails.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ComputePoolError {
    InvalidThreadCount { requested: usize, max: usize },
    Build(String),
}

impl fmt::Display for ComputePoolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidThreadCount { requested, max } => {
                write!(
                    f,
                    "compute thread count {requested} is outside the supported range 1..={max}"
                )
            }
            Self::Build(message) => write!(f, "failed to build compute thread pool: {message}"),
        }
    }
}

impl std::error::Error for ComputePoolError {}

/// Dedicated bounded thread pool for deterministic parallel engine execution.
///
/// When configured with `1` thread (via [`ComputePool::single_threaded`] or
/// `ComputePool::new(1)`), no OS worker threads are spawned and all operations
/// execute inline on the caller thread.
pub struct ComputePool {
    threads: usize,
    pool: Option<rayon::ThreadPool>,
}

impl fmt::Debug for ComputePool {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ComputePool")
            .field("threads", &self.threads)
            .field("dedicated_pool", &self.pool.is_some())
            .finish()
    }
}

impl ComputePool {
    /// Create a zero-overhead single-threaded pool that spawns no worker threads.
    pub fn single_threaded() -> Self {
        Self {
            threads: 1,
            pool: None,
        }
    }

    /// Create a bounded pool with `threads` workers (`1..=MAX_COMPUTE_THREADS`).
    ///
    /// Returns [`Self::single_threaded`] with zero spawned OS threads when `threads == 1`.
    pub fn new(threads: usize) -> Result<Self, ComputePoolError> {
        if threads == 0 || threads > MAX_COMPUTE_THREADS {
            return Err(ComputePoolError::InvalidThreadCount {
                requested: threads,
                max: MAX_COMPUTE_THREADS,
            });
        }
        if threads == 1 {
            return Ok(Self::single_threaded());
        }
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .thread_name(|i| format!("emotiona-compute-{i}"))
            .build()
            .map_err(|err| ComputePoolError::Build(err.to_string()))?;
        Ok(Self {
            threads,
            pool: Some(pool),
        })
    }

    /// Create a bounded pool sized to [`default_compute_threads`], falling back to
    /// [`Self::single_threaded`] if OS thread creation fails.
    pub fn default_bounded() -> Self {
        Self::new(default_compute_threads()).unwrap_or_else(|_| Self::single_threaded())
    }

    /// Configured thread count (`1..=MAX_COMPUTE_THREADS`).
    pub fn threads(&self) -> usize {
        self.threads
    }

    /// Execute `op` inside this pool (or inline on the caller thread when single-threaded).
    pub fn install<OP, R>(&self, op: OP) -> R
    where
        OP: FnOnce() -> R + Send,
        R: Send,
    {
        match &self.pool {
            None => op(),
            Some(pool) => pool.install(op),
        }
    }

    /// Map `f` over `items` in parallel while preserving exact input slice order.
    pub fn par_map_ordered<T, U, F>(&self, items: &[T], f: F) -> Vec<U>
    where
        T: Sync,
        U: Send,
        F: Fn(&T) -> U + Sync,
    {
        match &self.pool {
            Some(pool) if items.len() > 1 => {
                use rayon::prelude::*;
                let f = &f;
                pool.install(|| items.par_iter().map(f).collect())
            }
            _ => items.iter().map(f).collect(),
        }
    }

    /// Map `f` over `range` in parallel while preserving exact ascending index order.
    pub fn par_map_range<U, F>(&self, range: Range<u32>, f: F) -> Vec<U>
    where
        U: Send,
        F: Fn(u32) -> U + Sync,
    {
        match &self.pool {
            Some(pool) if range.len() > 1 => {
                use rayon::prelude::*;
                let f = &f;
                pool.install(|| range.into_par_iter().map(f).collect())
            }
            _ => range.map(f).collect(),
        }
    }
}

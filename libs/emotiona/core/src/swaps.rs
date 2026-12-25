//! Validate manual edits against a generated pool in sampling order.

use crate::{Quotas, RunError, RunResult, RunSpec, Volatility, bucket_for_seed, evaluate};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fmt::Write;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Swap {
    pub retained_seed: u32,
    pub replacement_seed: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct SwapResult {
    pub shuffled_seeds: Vec<u32>,
    pub fingerprint: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SwapError {
    Run(RunError),
    InvalidPair { index: usize },
}

/// Regenerate the original pool and apply the recorded swaps in sequence.
///
/// Each pair exchanges a currently retained seed with a currently discarded
/// draw in the same bucket, keeping its sampling slot. A failure returns the
/// first invalid pair's zero-based index and discards the staged result.
pub fn apply_swaps(spec: &RunSpec, swaps: &[Swap]) -> Result<SwapResult, SwapError> {
    let shuffled_seeds = evaluate(spec).map_err(SwapError::Run)?.shuffled_seeds;
    let shuffled_seeds = edited_order(spec, shuffled_seeds, swaps)?;
    Ok(SwapResult {
        shuffled_seeds,
        fingerprint: fingerprint(spec, swaps),
    })
}

/// Evaluate the run and apply its ordered edits, preserving pre-edit draw statistics.
pub fn evaluate_edited(spec: &RunSpec, swaps: &[Swap]) -> Result<RunResult, SwapError> {
    let mut run = evaluate(spec).map_err(SwapError::Run)?;
    run.shuffled_seeds = edited_order(spec, run.shuffled_seeds, swaps)?;
    Ok(run)
}

/// Apply the same ordered validation to the sampling order of an already
/// evaluated, unedited run of this spec.
pub fn edited_order(
    spec: &RunSpec,
    mut shuffled_seeds: Vec<u32>,
    swaps: &[Swap],
) -> Result<Vec<u32>, SwapError> {
    if !swaps.is_empty() {
        let mut slots: HashMap<_, _> = shuffled_seeds
            .iter()
            .enumerate()
            .map(|(slot, &seed)| (seed, slot))
            .collect();
        for (index, &pair) in swaps.iter().enumerate() {
            let invalid = SwapError::InvalidPair { index };
            let slot = *slots.get(&pair.retained_seed).ok_or(invalid)?;
            let offset = pair
                .replacement_seed
                .checked_sub(spec.seed)
                .ok_or(invalid)?;
            if offset >= spec.budget
                || slots.contains_key(&pair.replacement_seed)
                || bucket_for_seed(spec, pair.retained_seed)
                    != bucket_for_seed(spec, pair.replacement_seed)
            {
                return Err(invalid);
            }
            slots.remove(&pair.retained_seed);
            slots.insert(pair.replacement_seed, slot);
            shuffled_seeds[slot] = pair.replacement_seed;
        }
    }
    Ok(shuffled_seeds)
}

/// Lowercase SHA-256 of the typed generation inputs and ordered swaps.
///
/// The encoding starts with ASCII `emotiona/run-fingerprint/v1` and a NUL.
/// It follows with seed, budget, pool size (u32), RTP and hit percentages
/// (binary64), the volatility tag (0 low, 1 medium, 2 high), and the quota tag
/// (0 fitted, 1 fixed, followed by nine u32 counts for fixed). Then come nine
/// binary64 thresholds, the swap count (u64), and each retained and replacement
/// seed (u32). Integers and IEEE 754 bits use big-endian order. Both signs of zero
/// encode as positive zero. Callers validate the inputs separately.
pub fn fingerprint(spec: &RunSpec, swaps: &[Swap]) -> String {
    let mut digest = Sha256::new();
    digest.update(b"emotiona/run-fingerprint/v1\0");
    for value in [spec.seed, spec.budget, spec.pool_size] {
        digest.update(value.to_be_bytes());
    }
    for value in [spec.rtp_percent, spec.hit_percent] {
        digest.update(float_bytes(value));
    }
    digest.update([match spec.volatility {
        Volatility::Low => 0,
        Volatility::Medium => 1,
        Volatility::High => 2,
    }]);
    match spec.quotas {
        Quotas::Fitted => digest.update([0]),
        Quotas::Fixed(counts) => {
            digest.update([1]);
            for count in counts {
                digest.update(count.to_be_bytes());
            }
        }
    }
    for threshold in spec.thresholds {
        digest.update(float_bytes(threshold));
    }
    digest.update((swaps.len() as u64).to_be_bytes());
    for swap in swaps {
        digest.update(swap.retained_seed.to_be_bytes());
        digest.update(swap.replacement_seed.to_be_bytes());
    }
    let mut hex = String::with_capacity(64);
    for byte in digest.finalize() {
        write!(&mut hex, "{byte:02x}").expect("writing to a String cannot fail");
    }
    hex
}

fn float_bytes(value: f64) -> [u8; 8] {
    (if value == 0.0 { 0.0 } else { value }).to_be_bytes()
}

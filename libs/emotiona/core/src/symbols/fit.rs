use num_bigint::BigUint;

use crate::Volatility;

use super::metrics::Moments;
use super::planning::{MICROS, RATE_TOLERANCE, RunSpec, SignedFraction, TargetIssue};
use super::{
    Error, Forecast, ForecastEntry, ForecastMethod, Fraction, PayoutKey, RunError, Support,
};

#[cfg(test)]
#[path = "fit_tests.rs"]
mod tests;

const REPAIR_PASSES: usize = 8;

#[derive(Clone, Copy)]
pub(super) struct FitInput {
    pool: u32,
    stakes: u64,
    hits: u32,
    /// Target total in millionths of a raw award (one raw award is a hundredth of one stake).
    goal: u64,
    tolerance: u64,
}

impl FitInput {
    pub(super) fn new(spec: &RunSpec, stakes: u64) -> Self {
        let pool = u64::from(spec.pool_size);
        // N <= 500,000, r <= 15e9 and T <= 64, hence goal < 2^59.
        let hits = (pool * u64::from(spec.hit_micros) + 50 * MICROS) / (100 * MICROS);
        Self {
            pool: spec.pool_size,
            stakes,
            hits: hits as u32,
            goal: pool * spec.rtp_micros * stakes,
            tolerance: pool * RATE_TOLERANCE * stakes,
        }
    }

    fn residual(self, total: u64) -> i128 {
        // An admitted total is <= 3.2e15. Scaling by MICROS fits i128.
        i128::from(total) * i128::from(MICROS) - i128::from(self.goal)
    }

    pub(super) fn residual_in_stakes(self, total: u64) -> SignedFraction {
        SignedFraction::new(self.residual(total), MICROS * 100 * self.stakes)
    }

    fn range(self, minimum: u64, maximum: u64) -> TargetIssue {
        let endpoint = |award: u64| {
            Fraction::reduced(
                (u64::from(self.hits) * award).into(),
                (u64::from(self.pool) * self.stakes).into(),
            )
        };
        TargetIssue::RtpRange {
            minimum: endpoint(minimum),
            maximum: endpoint(maximum),
        }
    }
}

pub(super) struct Fit {
    pub(super) counts: Vec<u32>,
    pub(super) coincident: bool,
    pub(super) exhausted: bool,
}

pub(super) fn fit(
    forecast: &Forecast,
    raw: &[u64],
    volatility: Volatility,
    input: FitInput,
) -> Result<Fit, RunError> {
    let sampled = |issue| match forecast.method {
        ForecastMethod::Exact => RunError::InfeasibleTargets(issue),
        ForecastMethod::Estimated => RunError::InsufficientSampleSupport(issue),
    };
    let losses = input.pool - input.hits;
    if losses != 0 {
        match forecast.support(PayoutKey::ZERO) {
            Support::Supported { .. } => {}
            Support::Impossible => {
                return Err(RunError::InfeasibleTargets(TargetIssue::MissingLosses));
            }
            Support::Unseen => {
                return Err(RunError::InsufficientSampleSupport(
                    TargetIssue::MissingLosses,
                ));
            }
        }
    }
    if input.hits == 0 {
        if input.goal != 0 {
            return Err(RunError::InfeasibleTargets(TargetIssue::ReturnWithZeroHits));
        }
        let mut counts = vec![0; raw.len()];
        counts[0] = losses;
        return Ok(Fit {
            counts,
            coincident: true,
            exhausted: false,
        });
    }

    // Forecast always includes zero first and all subsequent entries have
    // positive mass. All keys map to raw awards on the same denominator.
    let positive = &raw[1..];
    let (Some(&minimum), Some(&maximum)) = (positive.first(), positive.last()) else {
        return Err(sampled(TargetIssue::MissingHits));
    };
    let denominator = u64::from(input.hits) * MICROS;
    // 6.4e9 hundredths * 500,000 hits * MICROS may exceed u64.
    let bound = |award| u128::from(denominator) * u128::from(award);
    let mean = u128::from(input.goal).clamp(bound(minimum), bound(maximum));
    if mean.abs_diff(u128::from(input.goal)) > u128::from(input.tolerance) {
        return Err(sampled(input.range(minimum, maximum)));
    }

    let shares = profile_shares(positive, &forecast.entries[1..], mean, denominator);
    let mut accepted = None;
    let mut profiles: Vec<Profile> = Vec::with_capacity(3);
    for share in shares {
        let mut counts = round_hits(share, input.hits)?;
        let exhausted = repair(positive, &mut counts, input);
        counts.insert(0, losses);
        let moments = Moments::from_counts(raw, &counts);
        let passes = input.residual(moments.total).unsigned_abs() <= u128::from(input.tolerance);
        let variance = moments.variance_numerator();
        if let Some(index) = accepted {
            let previous: &Profile = &profiles[index];
            if !passes || variance < previous.variance {
                profiles.push(previous.clone());
                continue;
            }
        }
        if passes {
            accepted = Some(profiles.len());
        }
        profiles.push(Profile {
            counts,
            exhausted,
            variance,
        });
    }
    let index = match volatility {
        Volatility::Low => 0,
        Volatility::Medium => 1,
        Volatility::High => 2,
    };
    let selected = profiles.remove(index);
    Ok(Fit {
        coincident: profiles
            .iter()
            .any(|profile| profile.counts == selected.counts),
        counts: selected.counts,
        exhausted: selected.exhausted,
    })
}

#[derive(Clone)]
struct Profile {
    counts: Vec<u32>,
    exhausted: bool,
    variance: u128,
}

#[derive(Clone)]
struct Shares {
    numerators: Vec<BigUint>,
    denominator: BigUint,
}

fn profile_shares(raw: &[u64], entries: &[ForecastEntry], mean: u128, unit: u64) -> [Shares; 3] {
    let scaled = |award| u128::from(award) * u128::from(unit);
    let below = raw.partition_point(|&award| scaled(award) < mean);
    let above = raw.partition_point(|&award| scaled(award) <= mean);
    // The caller clamps the mean to the supported range, so both indices exist.
    let lower = above - 1;
    let upper = below;
    let mut low = Shares {
        numerators: vec![BigUint::ZERO; raw.len()],
        denominator: 1u32.into(),
    };
    if lower == upper {
        low.numerators[lower] = 1u32.into();
    } else {
        let low_award = scaled(raw[lower]);
        let high_award = scaled(raw[upper]);
        low.numerators[lower] = (high_award - mean).into();
        low.numerators[upper] = (mean - low_award).into();
        low.denominator = (high_award - low_award).into();
    }

    if below == 0 || above == raw.len() {
        return [low.clone(), low.clone(), low];
    }

    // With side masses A,B and first moments U,V, the High shares over
    // Q*(V*A-U*B) are m*(V*Q-P*B) below P/Q and m*(P*A-U*Q) above it.
    // Each mass/first moment fits 768 bits by admission. Q fits 39 bits,
    // so each High integer fits 1575 bits. Low fits 72 bits. Combining
    // both common denominators and scaling by hits stays below 1670 bits.
    let (a, u) = side_totals(&raw[..below], &entries[..below]);
    let (b, v) = side_totals(&raw[above..], &entries[above..]);
    let lower_factor = &v * unit - &b * mean;
    let upper_factor = &a * mean - &u * unit;
    let high = Shares {
        numerators: entries
            .iter()
            .enumerate()
            .map(|(index, entry)| {
                if index < below {
                    &entry.mass * &lower_factor
                } else if index >= above {
                    &entry.mass * &upper_factor
                } else {
                    BigUint::ZERO
                }
            })
            .collect(),
        denominator: (v * a - u * b) * unit,
    };
    let medium = Shares {
        numerators: low
            .numerators
            .iter()
            .zip(&high.numerators)
            .map(|(l, h)| l * &high.denominator + h * &low.denominator)
            .collect(),
        denominator: &low.denominator * &high.denominator * 2u32,
    };
    [low, medium, high]
}

fn side_totals(raw: &[u64], entries: &[ForecastEntry]) -> (BigUint, BigUint) {
    let mass = entries.iter().map(|entry| &entry.mass).sum();
    let moment = raw
        .iter()
        .zip(entries)
        .map(|(&award, entry)| &entry.mass * award)
        .sum();
    (mass, moment)
}

fn round_hits(shares: Shares, hits: u32) -> Result<Vec<u32>, Error> {
    let mut counts = Vec::with_capacity(shares.numerators.len());
    let mut remainders = Vec::with_capacity(shares.numerators.len());
    let mut remaining = hits;
    for (index, mut wanted) in shares.numerators.into_iter().enumerate() {
        wanted *= hits;
        let count = u32::try_from(&wanted / &shares.denominator).map_err(|_| Error::Arithmetic)?;
        remaining = remaining.checked_sub(count).ok_or(Error::Arithmetic)?;
        counts.push(count);
        remainders.push((wanted % &shares.denominator, index));
    }
    if remaining as usize > remainders.len() {
        return Err(Error::Arithmetic);
    }
    remainders.sort_unstable_by(|(a, i), (b, j)| b.cmp(a).then(i.cmp(j)));
    for (_, index) in remainders.into_iter().take(remaining as usize) {
        counts[index] += 1;
    }
    Ok(counts)
}

fn repair(raw: &[u64], counts: &mut [u32], input: FitInput) -> bool {
    let mut residual = input.residual(Moments::from_counts(raw, counts).total);
    for _ in 0..REPAIR_PASSES {
        if residual == 0 {
            return false;
        }
        let mut best = None;
        for (source, (&from, &available)) in raw.iter().zip(counts.iter()).enumerate() {
            if available == 0 {
                continue;
            }
            for (destination, &to) in raw.iter().enumerate() {
                let delta = transfer_delta(from, to);
                if delta == 0 || delta.signum() == residual.signum() {
                    continue;
                }
                let distance = residual.unsigned_abs();
                let step = delta.unsigned_abs();
                let cap = u128::from(available);
                for moved in [(distance / step).min(cap), distance.div_ceil(step).min(cap)] {
                    if moved == 0 {
                        continue;
                    }
                    let error = (residual + moved as i128 * delta).unsigned_abs();
                    let candidate = (error, moved as u32, source, destination);
                    if error < distance && best.is_none_or(|previous| candidate < previous) {
                        best = Some(candidate);
                    }
                }
            }
        }
        let Some((_, moved, source, destination)) = best else {
            return false;
        };
        counts[source] -= moved;
        counts[destination] += moved;
        residual += i128::from(moved) * transfer_delta(raw[source], raw[destination]);
    }
    residual != 0
}

fn transfer_delta(from: u64, to: u64) -> i128 {
    (i128::from(to) - i128::from(from)) * i128::from(MICROS)
}

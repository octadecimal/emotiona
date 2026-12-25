use std::fmt;

use num_bigint::{BigInt, BigUint};

use super::fit::{self, FitInput};
use super::metrics::{Metrics, Moments};
use super::model::MAX_KEYS;
use super::{Error, Forecast, Fraction, PayoutKey, Support, ValidatedModel};

pub const FITTER_REVISION: u8 = 1;

const MAX_HIT_MICROS: u32 = 100_000_000;
const MAX_RTP_MICROS: u64 = 15_000_000_000;
pub(super) const MICROS: u64 = 1_000_000;
pub(super) const RATE_TOLERANCE: u64 = 100_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunSpec {
    pub seed: u32,
    pub budget: u32,
    pub pool_size: u32,
    pub rtp_micros: u64,
    pub hit_micros: u32,
    pub volatility: crate::Volatility,
    pub quotas: Quotas,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Quotas {
    Fitted,
    /// One entry for every forecast key, in ascending payout order.
    Explicit(Vec<Quota>),
    /// Keep the original resolved counts and derive the variance target from
    /// the original weights, supplied in canonical symbol ID order.
    Frozen {
        weights: Vec<u32>,
        counts: Vec<Quota>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    pub key: PayoutKey,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TargetIssue {
    MissingLosses,
    ReturnWithZeroHits,
    MissingHits,
    /// Exact RTP endpoints in percentage points at the rounded hit count.
    RtpRange {
        minimum: Fraction,
        maximum: Fraction,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunError {
    Model(Error),
    BudgetBelowPool,
    InvalidTarget { path: &'static str, maximum: u64 },
    InvalidQuotas,
    InvalidQuotaTotal { expected: u32, actual: u64 },
    InvalidFitBasis,
    UnsuppliedQuota { key: PayoutKey, support: Support },
    InfeasibleTargets(TargetIssue),
    InsufficientSampleSupport(TargetIssue),
    EstimateOverflow,
}

impl RunError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Model(error) => match error {
                Error::InvalidModel { .. } => "invalid_model",
                Error::Limit { .. } => "model_limit",
                Error::EmptyPool => "empty_pool",
                Error::SeedRangeOverflow => "seed_range_overflow",
                Error::RetryExhausted => "retry_exhausted",
                Error::InvalidGrid | Error::Arithmetic => "internal_error",
            },
            Self::InvalidTarget { .. } => "invalid_run_spec",
            Self::BudgetBelowPool => "budget_below_pool",
            Self::InvalidQuotas => "invalid_quotas",
            Self::InvalidQuotaTotal { .. } => "invalid_quota_total",
            Self::InvalidFitBasis => "invalid_fit_basis",
            Self::UnsuppliedQuota { .. } => "unsupplied_quota",
            Self::InfeasibleTargets(_) => "infeasible_targets",
            Self::InsufficientSampleSupport(_) => "insufficient_sample_support",
            Self::EstimateOverflow => "estimate_overflow",
        }
    }

    /// Pointer relative to the spec. Model-origin errors retain their model-relative pointer.
    pub fn path(&self) -> Option<&str> {
        match self {
            Self::Model(error) => match error {
                Error::InvalidModel { path, .. } => Some(path),
                Error::Limit { path, .. } => Some(path),
                Error::EmptyPool => Some("/poolSize"),
                Error::SeedRangeOverflow => Some("/budget"),
                Error::InvalidGrid | Error::RetryExhausted | Error::Arithmetic => None,
            },
            Self::InvalidTarget { path, .. } => Some(path),
            Self::BudgetBelowPool => Some("/budget"),
            Self::InvalidQuotas | Self::InvalidQuotaTotal { .. } => Some("/quotas/counts"),
            Self::InvalidFitBasis => Some("/fitBasis/weights"),
            Self::UnsuppliedQuota { .. } | Self::EstimateOverflow => Some("/quotas"),
            Self::InfeasibleTargets(issue) | Self::InsufficientSampleSupport(issue) => {
                match issue {
                    TargetIssue::MissingHits | TargetIssue::MissingLosses => Some("/hitMicros"),
                    TargetIssue::ReturnWithZeroHits | TargetIssue::RtpRange { .. } => {
                        Some("/rtpMicros")
                    }
                }
            }
        }
    }
}

impl From<Error> for RunError {
    fn from(error: Error) -> Self {
        Self::Model(error)
    }
}

impl fmt::Display for RunError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Model(Error::Arithmetic) => {
                formatter.write_str("The symbol calculation failed its exact arithmetic checks.")
            }
            Self::Model(error) => error.fmt(formatter),
            Self::BudgetBelowPool => {
                formatter.write_str("Raise the budget to at least the pool size before searching.")
            }
            Self::InvalidTarget { path, maximum } => {
                write!(
                    formatter,
                    "Choose a value from 0 through {maximum} for {path}."
                )
            }
            Self::InvalidQuotas => formatter
                .write_str("Supply each current forecast key exactly once in ascending order."),
            Self::InvalidQuotaTotal { expected, actual } => {
                write!(
                    formatter,
                    "Change the count total from {actual} to the pool size of {expected}."
                )
            }
            Self::InvalidFitBasis => {
                formatter.write_str("Supply the original valid weight for each symbol in ID order.")
            }
            Self::UnsuppliedQuota { key, support } => {
                let evidence = if *support == Support::Unseen {
                    "was unseen in the forecast sample"
                } else {
                    "is impossible for this model"
                };
                write!(
                    formatter,
                    "The return {key} {evidence}. Remove its quota or change the model and forecast again."
                )
            }
            Self::InfeasibleTargets(issue) | Self::InsufficientSampleSupport(issue) => {
                if matches!(self, Self::InsufficientSampleSupport(_)) {
                    formatter
                        .write_str("The forecast sample has insufficient payout evidence. ")?;
                }
                match issue {
                    TargetIssue::MissingLosses => formatter.write_str("Choose a hit target that rounds to all hits or change the paytable to supply losses."),
                    TargetIssue::ReturnWithZeroHits => formatter.write_str("Set RTP to zero or choose a hit target that rounds to at least one hit."),
                    TargetIssue::MissingHits => formatter.write_str("Choose zero hits and zero RTP or change the paytable to supply hits."),
                    TargetIssue::RtpRange { minimum, maximum } => write!(formatter,
                        "At the rounded hit count the supported RTP runs from {minimum} to {maximum} percentage points. Revise the targets or paytable."),
                }
            }
            Self::EstimateOverflow => formatter.write_str(
                "The supply estimate exceeds the arithmetic limit. Revise the counts or model.",
            ),
        }
    }
}

impl std::error::Error for RunError {}

/// An exact reduced signed rational. The denominator is always positive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedFraction {
    numerator: BigInt,
    denominator: BigUint,
}

impl SignedFraction {
    pub(super) fn new(numerator: i128, denominator: u64) -> Self {
        let magnitude = Fraction::reduced(numerator.unsigned_abs().into(), denominator.into());
        let signed = BigInt::from(magnitude.numerator().clone());
        Self {
            numerator: if numerator < 0 { -signed } else { signed },
            denominator: magnitude.denominator().clone(),
        }
    }

    pub fn numerator(&self) -> &BigInt {
        &self.numerator
    }

    pub fn denominator(&self) -> &BigUint {
        &self.denominator
    }
}

impl fmt::Display for SignedFraction {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}/{}", self.numerator, self.denominator)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Checks {
    pub rtp: bool,
    pub hit_rate: bool,
    pub volatility: bool,
    pub pool_size: bool,
    pub quotas: bool,
}

impl Checks {
    pub fn all_pass(self) -> bool {
        self.rtp && self.hit_rate && self.volatility && self.pool_size && self.quotas
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub forecast: Forecast,
    pub quotas: Vec<Quota>,
    /// Fitted population variance in stakes squared, including in explicit mode.
    pub target_variance: Fraction,
    pub keep_percent: Option<Fraction>,
    pub estimated_draws: BigUint,
    pub limiting_key: PayoutKey,
    pub projected: Metrics,
    /// Signed total payout error in stakes from the selected fitted counts.
    pub fit_residual: SignedFraction,
    /// Signed total payout error in stakes from the resolved counts.
    pub projected_residual: SignedFraction,
    pub coincident: bool,
    pub fit_exhausted: bool,
    pub projected_checks: Checks,
}

impl ValidatedModel {
    /// Resolve an ordinary plan without consuming any actual draws.
    pub fn plan(&self, spec: &RunSpec) -> Result<Plan, RunError> {
        self.admit(spec.seed, spec.budget, spec.pool_size)?;
        self.ordinary_plan(spec)
    }

    pub(super) fn ordinary_plan(&self, spec: &RunSpec) -> Result<Plan, RunError> {
        validate_targets(spec.rtp_micros, spec.hit_micros)?;
        let explicit = match &spec.quotas {
            Quotas::Fitted => None,
            Quotas::Explicit(quotas) => Some(quotas),
            Quotas::Frozen { weights, counts } => return self.frozen_plan(spec, weights, counts),
        };
        let forecast = self.forecast()?;
        resolve_plan(
            forecast,
            spec,
            explicit.map(Vec::as_slice),
            self.stakes() as u64,
        )
    }

    fn frozen_plan(
        &self,
        spec: &RunSpec,
        weights: &[u32],
        counts: &[Quota],
    ) -> Result<Plan, RunError> {
        let source = self
            .with_weights(weights)
            .map_err(|_| RunError::InvalidFitBasis)?;
        let mut plan = source.plan(&RunSpec {
            quotas: Quotas::Explicit(counts.to_vec()),
            ..*spec
        })?;
        let forecast = self.forecast()?;
        (plan.estimated_draws, plan.limiting_key) = estimate_supply(&plan.quotas, &forecast)?;

        // Only zero quotas can disappear or be added under new weights. This
        // changes alignment and supply while payout metrics and the variance
        // target stay tied to the original allocation and fitted counts.
        let quotas: Vec<_> = forecast
            .entries
            .iter()
            .map(|entry| Quota {
                key: entry.key,
                count: plan
                    .quotas
                    .binary_search_by_key(&entry.key, |quota| quota.key)
                    .map_or(0, |index| plan.quotas[index].count),
            })
            .collect();
        plan.projected.counts = quotas.iter().map(|quota| quota.count).collect();
        plan.forecast = forecast;
        plan.quotas = quotas;
        Ok(plan)
    }
}

pub(crate) fn validate_targets(rtp_micros: u64, hit_micros: u32) -> Result<(), RunError> {
    for (value, maximum, path) in [
        (rtp_micros, MAX_RTP_MICROS, "/rtpMicros"),
        (
            u64::from(hit_micros),
            u64::from(MAX_HIT_MICROS),
            "/hitMicros",
        ),
    ] {
        if value > maximum {
            return Err(RunError::InvalidTarget { path, maximum });
        }
    }
    Ok(())
}

pub(crate) fn raw_for_key(key: PayoutKey, stakes: u64) -> Option<u64> {
    let numerator = u128::from(key.numerator()) * (100 * u128::from(stakes));
    let denominator = u128::from(key.denominator());
    if !numerator.is_multiple_of(denominator) {
        return None;
    }
    (numerator / denominator).try_into().ok()
}

pub(crate) fn resolve_plan(
    forecast: Forecast,
    spec: &RunSpec,
    explicit: Option<&[Quota]>,
    stakes: u64,
) -> Result<Plan, RunError> {
    let raw = forecast
        .entries
        .iter()
        .map(|entry| raw_for_key(entry.key, stakes).ok_or(Error::Arithmetic))
        .collect::<Result<Vec<_>, _>>()?;
    let explicit = explicit
        .map(|quotas| validate_quotas(quotas, spec.pool_size, &forecast))
        .transpose()?;

    let fit_input = FitInput::new(spec, stakes);
    let fitted = fit::fit(&forecast, &raw, spec.volatility, fit_input)?;
    let fitted_moments = Moments::from_counts(&raw, &fitted.counts);
    let target_variance = fitted_moments
        .variance(100 * stakes)
        .ok_or(Error::Arithmetic)?;
    let counts = explicit.unwrap_or(fitted.counts);
    let quotas = forecast
        .entries
        .iter()
        .zip(&counts)
        .map(|(entry, &count)| Quota {
            key: entry.key,
            count,
        })
        .collect::<Vec<_>>();
    let (estimated_draws, limiting_key) = estimate_supply(&quotas, &forecast)?;
    let projected_moments = Moments::from_counts(&raw, &counts);
    let projected_checks = projected_moments.checks(stakes, spec, &target_variance, true);

    Ok(Plan {
        forecast,
        quotas,
        target_variance,
        keep_percent: (spec.budget > 0)
            .then(|| Fraction::reduced((100 * spec.pool_size).into(), spec.budget.into())),
        estimated_draws,
        limiting_key,
        projected: projected_moments.metrics(counts, stakes),
        fit_residual: fit_input.residual_in_stakes(fitted_moments.total),
        projected_residual: fit_input.residual_in_stakes(projected_moments.total),
        coincident: fitted.coincident,
        fit_exhausted: fitted.exhausted,
        projected_checks,
    })
}

pub(crate) fn validate_quotas(
    quotas: &[Quota],
    pool_size: u32,
    forecast: &Forecast,
) -> Result<Vec<u32>, RunError> {
    if quotas.len() as u64 > MAX_KEYS || !quotas.windows(2).all(|pair| pair[0].key < pair[1].key) {
        return Err(RunError::InvalidQuotas);
    }
    let total = quotas
        .iter()
        .map(|quota| u64::from(quota.count))
        .sum::<u64>();
    if total != u64::from(pool_size) {
        return Err(RunError::InvalidQuotaTotal {
            expected: pool_size,
            actual: total,
        });
    }
    require_support(quotas, forecast)?;
    if !quotas
        .iter()
        .map(|quota| quota.key)
        .eq(forecast.entries.iter().map(|e| e.key))
    {
        return Err(RunError::InvalidQuotas);
    }
    Ok(quotas.iter().map(|quota| quota.count).collect())
}

fn require_support(quotas: &[Quota], forecast: &Forecast) -> Result<(), RunError> {
    for quota in quotas.iter().filter(|quota| quota.count > 0) {
        let support = forecast.support(quota.key);
        if !matches!(support, Support::Supported { .. }) {
            return Err(RunError::UnsuppliedQuota {
                key: quota.key,
                support,
            });
        }
    }
    Ok(())
}

fn estimate_supply(
    quotas: &[Quota],
    forecast: &Forecast,
) -> Result<(BigUint, PayoutKey), RunError> {
    let (ratio, key) = supply_ratio(quotas, forecast)?;
    Ok((ceil_ratio(&ratio), key))
}

pub(crate) fn ceil_ratio(ratio: &Fraction) -> BigUint {
    (ratio.numerator() + ratio.denominator() - 1u32) / ratio.denominator()
}

pub(crate) fn supply_ratio(
    quotas: &[Quota],
    forecast: &Forecast,
) -> Result<(Fraction, PayoutKey), RunError> {
    // All probabilities have one denominator. Compare q/mass by cross product
    // (< 788 bits), then multiply by that denominator once for the winner.
    // Equal ratios keep the lowest key because the frozen quotas are sorted.
    let mut limiting = None;
    for quota in quotas.iter().filter(|quota| quota.count > 0) {
        let entry = forecast
            .entry(quota.key)
            .filter(|entry| entry.mass.bits() > 0)
            .ok_or_else(|| RunError::UnsuppliedQuota {
                key: quota.key,
                support: forecast.support(quota.key),
            })?;
        if limiting.is_none_or(|(best, mass, _): (u32, &BigUint, PayoutKey)| {
            mass * quota.count > &entry.mass * best
        }) {
            limiting = Some((quota.count, &entry.mass, quota.key));
        }
    }
    let (count, mass, key) = limiting.ok_or(Error::Arithmetic)?;
    let numerator = &forecast.denominator * count;
    if numerator.bits() > 2048 {
        return Err(RunError::EstimateOverflow);
    }
    Ok((Fraction::reduced(numerator, mass.clone()), key))
}

#[cfg(test)]
#[test]
fn fair_line_plan_allocates_two_losses_and_one_of_each_win() {
    use super::{Direction, Model, Rules, Symbol, Tier};

    let model = ValidatedModel::new(Model {
        columns: 3,
        rows: 1,
        rules: Rules::Lines {
            direction: Direction::Left,
            paths: vec![vec![0, 0, 0]],
        },
        symbols: [("a", 300), ("b", 100)]
            .map(|(id, award)| Symbol {
                id: id.into(),
                name: id.into(),
                art: id.into(),
                weight: 1,
                tiers: vec![Tier { count: 3, award }],
            })
            .into(),
    })
    .unwrap();
    let spec = RunSpec {
        seed: 0,
        budget: 36,
        pool_size: 4,
        rtp_micros: 100_000_000,
        hit_micros: 50_000_000,
        volatility: crate::Volatility::Low,
        quotas: Quotas::Fitted,
    };
    assert_eq!(
        model.plan(&spec).map(|plan| plan.projected.counts),
        Ok(vec![2, 1, 1])
    );
}

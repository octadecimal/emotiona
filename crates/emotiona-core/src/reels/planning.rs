use std::fmt;

use num_bigint::BigUint;

use crate::{
    Volatility,
    symbols::{
        self,
        planning::{ceil_ratio, resolve_plan, supply_ratio, validate_quotas, validate_targets},
    },
};

use super::{
    Admission, Checks, Error, Forecast, ForecastMethod, Fraction, Metrics, PayoutKey, Quota,
    SEARCH_TRIAL_SAMPLES, SignedFraction, Support, TrialStops, ValidatedModel,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunSpec {
    pub seed: u32,
    pub budget: u32,
    pub pool_size: u32,
    pub rtp_micros: u64,
    pub hit_micros: u32,
    pub volatility: Volatility,
    pub quotas: Quotas,
    pub fit_basis: Option<FitBasis>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Quotas {
    Fitted,
    Explicit(Vec<Quota>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuotaMode {
    Fitted,
    Explicit,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FitBasis {
    pub strips: Vec<Vec<u8>>,
    pub quota_mode: QuotaMode,
    pub quotas: Vec<Quota>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunError {
    Model(Error),
    Planning(symbols::RunError),
    InvalidFitBasis { path: &'static str },
}

impl RunError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Model(error) => error.code(),
            Self::Planning(error) => error.code(),
            Self::InvalidFitBasis { .. } => "invalid_fit_basis",
        }
    }

    pub fn path(&self) -> Option<&str> {
        match self {
            Self::Model(error) => error.path(),
            Self::Planning(error) => error.path(),
            Self::InvalidFitBasis { path } => Some(path),
        }
    }
}

impl From<Error> for RunError {
    fn from(error: Error) -> Self {
        Self::Model(error)
    }
}

impl From<symbols::RunError> for RunError {
    fn from(error: symbols::RunError) -> Self {
        match error {
            symbols::RunError::Model(error) => Self::Model(error.into()),
            _ => Self::Planning(error),
        }
    }
}

impl fmt::Display for RunError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Model(error) => error.fmt(formatter),
            Self::Planning(error) => error.fmt(formatter),
            Self::InvalidFitBasis {
                path: "/fitBasis/strips",
            } => formatter.write_str("Preserve each original reel's length and symbol counts."),
            Self::InvalidFitBasis { .. } => {
                formatter.write_str("Restore the original fit's complete keyed allocation.")
            }
        }
    }
}

impl std::error::Error for RunError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub forecast: Forecast,
    pub quotas: Vec<Quota>,
    pub target_variance: Fraction,
    pub keep_percent: Option<Fraction>,
    pub estimated_draws: BigUint,
    pub limiting_key: PayoutKey,
    pub projected: Metrics,
    pub fit_residual: SignedFraction,
    pub projected_residual: SignedFraction,
    pub coincident: bool,
    pub fit_exhausted: bool,
    pub projected_checks: Checks,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SupplyEntry {
    pub key: PayoutKey,
    pub quota: u32,
    pub mass: BigUint,
    pub support: Support,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Supply {
    pub method: ForecastMethod,
    pub sample_size: Option<u32>,
    pub denominator: BigUint,
    pub entries: Vec<SupplyEntry>,
    pub limiting_key: Option<PayoutKey>,
    pub limiting_ratio: Option<Fraction>,
    pub estimated_draws: Option<BigUint>,
    pub estimated_fill: u32,
}

impl ValidatedModel {
    pub fn plan(&self, spec: &RunSpec) -> Result<Plan, RunError> {
        self.plan_admitted(spec, self.admit_run(spec)?)
    }

    pub(super) fn plan_admitted(
        &self,
        spec: &RunSpec,
        admission: Admission,
    ) -> Result<Plan, RunError> {
        validate_targets(spec.rtp_micros, spec.hit_micros)?;
        self.resolve_forecast(spec, self.forecast_using(admission.algorithm)?)
    }

    pub(super) fn plan_with_forecast(
        &self,
        spec: &RunSpec,
        forecast: &Forecast,
    ) -> Result<Plan, RunError> {
        let admission = self.admit_run(spec)?;
        if admission.algorithm == forecast.algorithm {
            validate_targets(spec.rtp_micros, spec.hit_micros)?;
            self.resolve_forecast(spec, forecast.clone())
        } else {
            self.plan_admitted(spec, admission)
        }
    }

    fn resolve_forecast(&self, spec: &RunSpec, forecast: Forecast) -> Result<Plan, RunError> {
        let Forecast {
            algorithm,
            multi_line_hit_rate,
            unreachable_tiers,
            distribution,
        } = forecast;
        let inputs = spec.fit_inputs();
        let (resolved, current) = if let Some(basis) = &spec.fit_basis {
            let invalid = RunError::InvalidFitBasis {
                path: "/fitBasis/quotas",
            };
            if !matches!(&spec.quotas, Quotas::Explicit(counts) if *counts == basis.quotas) {
                return Err(invalid);
            }
            let source = if basis.strips == self.model().strips {
                distribution.clone()
            } else {
                self.rearranged(basis.strips.clone())
                    .map_err(|_| RunError::InvalidFitBasis {
                        path: "/fitBasis/strips",
                    })?
                    .forecast()?
                    .distribution
            };
            validate_quotas(&basis.quotas, spec.pool_size, &source).map_err(|_| invalid.clone())?;
            let explicit = match basis.quota_mode {
                QuotaMode::Fitted => None,
                QuotaMode::Explicit => Some(basis.quotas.as_slice()),
            };
            let mut original = resolve_plan(source, &inputs, explicit, self.stakes() as u64)?;
            if original.quotas != basis.quotas {
                return Err(invalid);
            }
            let (ratio, key) = supply_ratio(&original.quotas, &distribution)?;
            original.estimated_draws = ceil_ratio(&ratio);
            original.limiting_key = key;
            original.quotas = distribution
                .entries
                .iter()
                .map(|entry| Quota {
                    key: entry.key,
                    count: basis
                        .quotas
                        .binary_search_by_key(&entry.key, |quota| quota.key)
                        .map_or(0, |index| basis.quotas[index].count),
                })
                .collect();
            original.projected.counts = original.quotas.iter().map(|quota| quota.count).collect();
            (original, Some(distribution))
        } else {
            let explicit = match &spec.quotas {
                Quotas::Fitted => None,
                Quotas::Explicit(counts) => Some(counts.as_slice()),
            };
            (
                resolve_plan(distribution, &inputs, explicit, self.stakes() as u64)?,
                None,
            )
        };
        Ok(Plan {
            forecast: Forecast {
                algorithm,
                multi_line_hit_rate,
                unreachable_tiers,
                distribution: current.unwrap_or(resolved.forecast),
            },
            quotas: resolved.quotas,
            target_variance: resolved.target_variance,
            keep_percent: resolved.keep_percent,
            estimated_draws: resolved.estimated_draws,
            limiting_key: resolved.limiting_key,
            projected: resolved.projected,
            fit_residual: resolved.fit_residual,
            projected_residual: resolved.projected_residual,
            coincident: resolved.coincident,
            fit_exhausted: resolved.fit_exhausted,
            projected_checks: resolved.projected_checks,
        })
    }

    /// Reuse the first basis for an accepted arrangement or freeze an
    /// ordinary source's already resolved allocation for its first variant.
    pub fn freeze(&self, spec: &RunSpec, plan: &Plan) -> RunSpec {
        let basis = spec.fit_basis.clone().unwrap_or_else(|| FitBasis {
            strips: self.model().strips.clone(),
            quota_mode: match spec.quotas {
                Quotas::Fitted => QuotaMode::Fitted,
                Quotas::Explicit(_) => QuotaMode::Explicit,
            },
            quotas: plan.quotas.clone(),
        });
        RunSpec {
            quotas: Quotas::Explicit(basis.quotas.clone()),
            fit_basis: Some(basis),
            ..spec.clone()
        }
    }

    /// Estimate fixed quotas against the pinned 4,096-grid trial schedule.
    /// Each candidate's stops depend on reel lengths and trial index only.
    pub fn trial_supply(
        &self,
        stops: &TrialStops,
        quotas: &[Quota],
        budget: u32,
    ) -> Result<Supply, RunError> {
        let masses = self.trial_masses(stops)?;
        supply_from(
            ForecastMethod::Estimated,
            Some(SEARCH_TRIAL_SAMPLES),
            &SEARCH_TRIAL_SAMPLES.into(),
            quotas,
            budget,
            |key| {
                let mass = masses.get(&key).copied().unwrap_or(0);
                let support = if mass == 0 {
                    Support::Unseen
                } else {
                    Support::Supported { sparse: mass < 30 }
                };
                (mass.into(), support)
            },
        )
    }
}

impl RunSpec {
    pub(super) fn fit_inputs(&self) -> symbols::RunSpec {
        symbols::RunSpec {
            seed: self.seed,
            budget: self.budget,
            pool_size: self.pool_size,
            rtp_micros: self.rtp_micros,
            hit_micros: self.hit_micros,
            volatility: self.volatility,
            quotas: symbols::Quotas::Fitted,
        }
    }
}

/// Supply evidence for fixed quotas, including ineligible trial estimates.
/// The entry order and tie break use ascending exact payout keys.
pub fn supply(forecast: &Forecast, quotas: &[Quota], budget: u32) -> Result<Supply, RunError> {
    supply_from(
        forecast.method,
        forecast.sample_size,
        &forecast.denominator,
        quotas,
        budget,
        |key| {
            (
                forecast
                    .entry(key)
                    .map_or_else(BigUint::default, |entry| entry.mass.clone()),
                forecast.support(key),
            )
        },
    )
}

fn supply_from(
    method: ForecastMethod,
    sample_size: Option<u32>,
    denominator: &BigUint,
    quotas: &[Quota],
    budget: u32,
    evidence: impl Fn(PayoutKey) -> (BigUint, Support),
) -> Result<Supply, RunError> {
    if quotas.len() > 1024 || !quotas.windows(2).all(|pair| pair[0].key < pair[1].key) {
        return Err(symbols::RunError::InvalidQuotas.into());
    }
    if denominator.bits() == 0 || denominator > &BigUint::from(1u128 << 64) {
        return Err(symbols::RunError::EstimateOverflow.into());
    }
    let mut estimated_fill = 0u32;
    let mut entries = Vec::new();
    for quota in quotas.iter().filter(|quota| quota.count != 0) {
        let (mass, support) = evidence(quota.key);
        if &mass > denominator {
            return Err(symbols::RunError::EstimateOverflow.into());
        }
        let available = (&mass * budget) / denominator;
        let capped =
            u32::try_from(available.min(quota.count.into())).expect("fill is bounded by the quota");
        estimated_fill = estimated_fill
            .checked_add(capped)
            .ok_or(symbols::RunError::EstimateOverflow)?;
        entries.push(SupplyEntry {
            key: quota.key,
            quota: quota.count,
            mass,
            support,
        });
    }
    let limiting = if entries.iter().any(|entry| entry.mass.bits() == 0) {
        None
    } else {
        entries.iter().max_by(|a, b| {
            (&b.mass * a.quota)
                .cmp(&(&a.mass * b.quota))
                .then_with(|| b.key.cmp(&a.key))
        })
    };
    let limiting_ratio =
        limiting.map(|entry| Fraction::reduced(denominator * entry.quota, entry.mass.clone()));
    let limiting_key = limiting.map(|entry| entry.key);
    let estimated_draws = limiting_ratio.as_ref().map(ceil_ratio);
    Ok(Supply {
        method,
        sample_size,
        denominator: denominator.clone(),
        entries,
        limiting_key,
        limiting_ratio,
        estimated_draws,
        estimated_fill,
    })
}

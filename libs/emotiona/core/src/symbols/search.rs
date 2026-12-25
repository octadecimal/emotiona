use std::cmp::Ordering;

use num_bigint::BigUint;

use super::planning::{ceil_ratio, supply_ratio};
use super::{
    Error, Forecast, ForecastMethod, Fraction, PayoutKey, Quota, Quotas, RunError, RunSpec,
    ValidatedModel,
};

const FINALISTS: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchEstimate {
    pub method: ForecastMethod,
    pub estimated_draws: BigUint,
    pub limiting_key: PayoutKey,
    pub score: Fraction,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchTrial {
    /// Weights in ascending symbol ID order.
    pub weights: Vec<u32>,
    pub estimate: Option<SearchEstimate>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchStep {
    pub index: usize,
    pub estimate: Option<SearchEstimate>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Search {
    pub trials: Vec<SearchTrial>,
    pub source: SearchEstimate,
    pub finalists: Vec<SearchStep>,
    pub selected_index: usize,
    pub selected_estimate: SearchEstimate,
    pub selected_quotas: Quotas,
}

impl ValidatedModel {
    /// Evaluate neighboring integer weights and recheck finalists using the ordinary forecast.
    pub fn search(&self, spec: &RunSpec) -> Result<Search, RunError> {
        if spec.budget < spec.pool_size {
            return Err(RunError::BudgetBelowPool);
        }
        let plan = self.plan(spec)?;
        let weights: Vec<_> = self
            .model()
            .symbols
            .iter()
            .map(|symbol| symbol.weight)
            .collect();
        let quotas = match &spec.quotas {
            Quotas::Frozen { counts, .. } => counts,
            _ => &plan.quotas,
        };
        let (source_ratio, source) = estimate(spec.pool_size, quotas, &plan.forecast)?;
        let mut selected_index = 0;
        let mut selected_estimate = source.clone();
        let mut best_ratio = source_ratio;
        let mut ranked = Vec::new();
        let mut trials = Vec::with_capacity(1 + 2 * weights.len());
        trials.push(SearchTrial {
            weights: weights.clone(),
            estimate: optional_estimate(spec.pool_size, quotas, &self.search_trial_forecast()?)?
                .map(|(_, estimate)| estimate),
        });

        for (symbol, &weight) in weights.iter().enumerate() {
            let delta = weight.div_ceil(10);
            for next in [weight - delta, weight + delta] {
                if !(1..=10_000).contains(&next) {
                    continue;
                }
                let mut proposal = weights.clone();
                proposal[symbol] = next;
                let model = match self.with_weights(&proposal).and_then(|model| {
                    model.admit(spec.seed, spec.budget, spec.pool_size)?;
                    Ok(model)
                }) {
                    Ok(model) => model,
                    Err(Error::Limit { .. }) => continue,
                    Err(error) => return Err(error.into()),
                };
                let estimate =
                    optional_estimate(spec.pool_size, quotas, &model.search_trial_forecast()?)?
                        .map(|(ratio, estimate)| {
                            ranked.push((ratio, trials.len()));
                            estimate
                        });
                trials.push(SearchTrial {
                    weights: proposal,
                    estimate,
                });
            }
        }
        ranked.sort_by(|(a, i), (b, j)| compare(a, b).then_with(|| i.cmp(j)));
        let mut finalists = Vec::with_capacity(FINALISTS.min(ranked.len()));
        for (_, index) in ranked.into_iter().take(FINALISTS) {
            let model = self.with_weights(&trials[index].weights)?;
            let estimate = optional_estimate(spec.pool_size, quotas, &model.forecast()?)?.map(
                |(ratio, estimate)| {
                    if compare(&ratio, &best_ratio).then_with(|| index.cmp(&selected_index))
                        == Ordering::Less
                    {
                        best_ratio = ratio;
                        selected_index = index;
                        selected_estimate = estimate.clone();
                    }
                    estimate
                },
            );
            finalists.push(SearchStep { index, estimate });
        }

        let selected_quotas = match &spec.quotas {
            Quotas::Frozen { .. } => spec.quotas.clone(),
            _ => Quotas::Frozen {
                weights,
                counts: plan.quotas,
            },
        };
        Ok(Search {
            trials,
            source,
            finalists,
            selected_index,
            selected_estimate,
            selected_quotas,
        })
    }
}

fn estimate(
    pool_size: u32,
    quotas: &[Quota],
    forecast: &Forecast,
) -> Result<(Fraction, SearchEstimate), RunError> {
    let (ratio, limiting_key) = supply_ratio(quotas, forecast)?;
    let estimated_draws = ceil_ratio(&ratio);
    let score = Fraction::reduced(ratio.denominator() * pool_size, ratio.numerator().clone());
    let estimate = SearchEstimate {
        method: forecast.method,
        estimated_draws,
        limiting_key,
        score,
    };
    Ok((ratio, estimate))
}

fn optional_estimate(
    pool_size: u32,
    quotas: &[Quota],
    forecast: &Forecast,
) -> Result<Option<(Fraction, SearchEstimate)>, RunError> {
    match estimate(pool_size, quotas, forecast) {
        Ok(estimate) => Ok(Some(estimate)),
        Err(RunError::UnsuppliedQuota { .. } | RunError::EstimateOverflow) => Ok(None),
        Err(error) => Err(error),
    }
}

fn compare(a: &Fraction, b: &Fraction) -> Ordering {
    // A mass is at most 768 bits, and multiplying by a quota adds at
    // most 19 bits. Both cross products are within the 2,048-bit bound.
    (a.numerator() * b.denominator()).cmp(&(b.numerator() * a.denominator()))
}

#[cfg(test)]
#[test]
fn trial_joins_by_exact_key_and_requires_only_positive_counts() {
    use crate::symbols::ForecastEntry;
    use std::num::NonZeroU64;

    let key = |amount| PayoutKey::new(amount, NonZeroU64::MIN);
    let quotas = [
        Quota {
            key: key(0),
            count: 6,
        },
        Quota {
            key: key(1),
            count: 4,
        },
        Quota {
            key: key(2),
            count: 0,
        },
    ];
    let forecast = |amounts: [u64; 3]| Forecast {
        revision: 1,
        method: ForecastMethod::Estimated,
        sample_size: Some(25_000),
        denominator: 25_000u32.into(),
        entries: amounts
            .into_iter()
            .zip([15_000u32, 5_000, 5_000])
            .map(|(amount, mass)| ForecastEntry {
                key: key(amount),
                mass: mass.into(),
                sparse: false,
            })
            .collect(),
        expected_rtp: Fraction::reduced(100u32.into(), 1u32.into()),
        hit_rate: Fraction::reduced(40u32.into(), 1u32.into()),
        every_grid_pays: false,
    };
    let (_, good) = optional_estimate(10, &quotas, &forecast([0, 1, 3]))
        .unwrap()
        .unwrap();
    assert_eq!(good.limiting_key, key(1));
    assert_eq!(good.estimated_draws, 20u32.into());
    assert_eq!(
        optional_estimate(10, &quotas, &forecast([0, 2, 3])).unwrap(),
        None
    );
}

#[cfg(test)]
#[test]
fn full_trial_budget_uses_unrounded_improvement() {
    use crate::symbols::{Model, Rules, Symbol, Tier};

    let model = ValidatedModel::new(Model {
        columns: 3,
        rows: 1,
        symbols: (0..16)
            .rev()
            .map(|index| Symbol {
                id: format!("s{index:02}"),
                name: format!("Symbol {index}"),
                art: "a".into(),
                weight: 100,
                tiers: if index == 0 {
                    vec![Tier {
                        count: 3,
                        award: 100,
                    }]
                } else {
                    vec![]
                },
            })
            .collect(),
        rules: Rules::Any,
    })
    .unwrap();
    let search = model
        .search(&RunSpec {
            seed: 0,
            budget: 20,
            pool_size: 10,
            rtp_micros: 0,
            hit_micros: 0,
            volatility: crate::Volatility::Low,
            quotas: Quotas::Fitted,
        })
        .unwrap();

    assert_eq!(search.trials.len(), 33);
    assert_eq!(search.finalists.len(), 3);
    // Lowering the only paying symbol makes losses strictly more probable.
    // Both draw estimates ceil to 11, so comparison on rounded draws would
    // incorrectly return the unchanged source.
    assert_eq!(search.selected_index, 1);
    assert_eq!(search.trials[1].weights[0], 90);
    assert_eq!(search.source.estimated_draws, 11u32.into());
    assert_eq!(search.selected_estimate.estimated_draws, 11u32.into());
}

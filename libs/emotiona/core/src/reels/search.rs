use std::{collections::BTreeSet, num::NonZeroU64, ops::ControlFlow};

use super::{
    Domain, Forecast, Fraction, RunError, RunSpec, SAMPLE_SEED, Supply, ValidatedModel,
    sample_index, supply,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct ArrangementSwap {
    pub reel: usize,
    pub from: usize,
    pub to: usize,
}

pub struct SearchTrial {
    pub swap: Option<ArrangementSwap>,
    pub estimate: Supply,
}

pub struct SearchStep {
    pub index: usize,
    pub forecast: Forecast,
    pub estimate: Supply,
}

pub struct ArrangementSearch {
    pub trials: Vec<SearchTrial>,
    pub source: SearchStep,
    pub finalist: Option<SearchStep>,
    /// Absent when the source remains selected.
    pub variant: Option<(ValidatedModel, RunSpec)>,
}

impl ValidatedModel {
    /// Cancellation is checked around each bounded calculation. The caller
    /// gets the complete search or no result, even if some trials completed.
    pub fn search_arrangement(
        &self,
        spec: &RunSpec,
        cancelled: impl Fn() -> bool,
    ) -> Result<ControlFlow<(), ArrangementSearch>, RunError> {
        macro_rules! checkpoint {
            () => {
                if cancelled() {
                    return Ok(ControlFlow::Break(()));
                }
            };
        }

        checkpoint!();
        self.admit_search(spec)?;
        let plan = self.plan(spec)?;
        checkpoint!();
        let bank = self.trial_stops()?;
        checkpoint!();

        let mut trials = vec![SearchTrial {
            swap: None,
            estimate: self.trial_supply(&bank, &plan.quotas, spec.budget)?,
        }];
        let source_trial_ratio = trials[0].estimate.limiting_ratio.clone();
        let mut best = None::<(usize, Fraction, ValidatedModel)>;
        for swap in proposals(self)? {
            checkpoint!();
            let mut strips = self.model().strips.clone();
            strips[swap.reel].swap(swap.from, swap.to);
            let candidate = self.rearranged(strips)?;
            candidate.admit_forecast()?;
            let estimate = candidate.trial_supply(&bank, &plan.quotas, spec.budget)?;
            if let Some(ratio) = &estimate.limiting_ratio
                && beats(ratio, source_trial_ratio.as_ref())
                && beats(ratio, best.as_ref().map(|(_, ratio, _)| ratio))
            {
                best = Some((trials.len(), ratio.clone(), candidate));
            }
            trials.push(SearchTrial {
                swap: Some(swap),
                estimate,
            });
        }

        checkpoint!();
        let source = SearchStep {
            index: 0,
            estimate: supply(&plan.forecast, &plan.quotas, spec.budget)?,
            forecast: plan.forecast.clone(),
        };
        let (mut finalist, mut variant) = (None, None);
        if let Some((index, _, candidate)) = best {
            let forecast = candidate.forecast()?;
            checkpoint!();
            let estimate = supply(&forecast, &plan.quotas, spec.budget)?;
            if estimate
                .limiting_ratio
                .as_ref()
                .is_some_and(|ratio| beats(ratio, source.estimate.limiting_ratio.as_ref()))
            {
                let frozen = self.freeze(spec, &plan);
                candidate.plan_with_forecast(&frozen, &forecast)?;
                variant = Some((candidate, frozen));
            }
            finalist = Some(SearchStep {
                index,
                forecast,
                estimate,
            });
        }
        checkpoint!();
        Ok(ControlFlow::Continue(ArrangementSearch {
            trials,
            source,
            finalist,
            variant,
        }))
    }
}

fn beats(ratio: &Fraction, other: Option<&Fraction>) -> bool {
    other.is_none_or(|other| {
        ratio.numerator() * other.denominator() < other.numerator() * ratio.denominator()
    })
}

fn proposals(source: &ValidatedModel) -> Result<BTreeSet<ArrangementSwap>, RunError> {
    let strips = &source.model().strips;
    let mut proposals = BTreeSet::new();
    for offset in 0..128 {
        let select = |lane, length| {
            sample_index(
                Domain::Proposal,
                SAMPLE_SEED + offset,
                lane,
                NonZeroU64::new(length as u64).unwrap(),
            )
            .map(|index| index as usize)
        };
        let reel = select(0, strips.len())?;
        let strip = &strips[reel];
        let mut positions = [select(1, strip.len())?, select(2, strip.len())?];
        positions.sort_unstable();
        let [from, to] = positions;
        if strip[from] != strip[to] {
            proposals.insert(ArrangementSwap { reel, from, to });
            if proposals.len() == 15 {
                break;
            }
        }
    }
    Ok(proposals)
}

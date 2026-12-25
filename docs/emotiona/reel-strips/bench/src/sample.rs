use sha2::{Digest, Sha256};

use crate::admit::*;
use crate::exact::{Distribution, convolved, grouped, marginal};
use crate::model::*;

pub const STREAM_REVISION: u8 = 1;

#[derive(Clone, Copy, Debug)]
#[repr(u8)]
pub enum Domain {
    Generation,
    Forecast,
    Trial,
    Proposal,
    Shuffle,
}

fn select(bound: u64, word: impl Fn(u8) -> u64) -> Result<u64> {
    let reject_below = bound.wrapping_neg() % bound;
    for attempt in 0..ATTEMPTS {
        let product = u128::from(word(attempt)) * u128::from(bound);
        if product as u64 >= reject_below {
            return Ok((product >> 64) as u64);
        }
    }
    Err(Error::RetryExhausted)
}

fn counter(domain: Domain, seed: u64, lane: usize, bound: usize) -> Result<usize> {
    let mut message = [0; 32];
    message[..15].copy_from_slice(b"emotiona-reel-v");
    message[15] = STREAM_REVISION;
    message[16] = domain as u8;
    message[17..25].copy_from_slice(&seed.to_be_bytes());
    message[25..29].copy_from_slice(&(lane as u32).to_be_bytes());
    Ok(select(bound as u64, |attempt| {
        let mut block = message;
        block[31] = attempt;
        let bytes = Sha256::digest(block);
        u64::from_be_bytes(bytes[..8].try_into().unwrap())
    })? as usize)
}

pub fn stops(model: &Model, domain: Domain, seed: u64) -> Result<[usize; COLS]> {
    let mut indices = [0; COLS];
    for (lane, strip) in model.strips.iter().enumerate() {
        indices[lane] = counter(domain, seed, lane, strip.len())?;
    }
    Ok(indices)
}

pub fn sampled(scorer: &Scorer<'_>, domain: Domain, samples: u32) -> Result<Distribution> {
    let mut distribution = Distribution::default();
    for seed in SEED..SEED + u64::from(samples) {
        let grid = scorer.model.grid(&stops(scorer.model, domain, seed)?);
        distribution.record(scorer.total(&grid)?, 1)?;
    }
    Ok(distribution)
}

#[derive(Debug, PartialEq, Eq)]
pub struct Forecast {
    pub method: Method,
    pub dist: Distribution,
    pub moment: u128,
    pub denominator: u128,
    pub stakes: u128,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Support {
    Impossible,
    Unseen,
    Exact(u128),
    Sparse(u128),
    Observed(u128),
}

impl Forecast {
    pub fn support(&self, key: u128) -> Support {
        match (self.method, self.dist.masses.get(&key).copied()) {
            (Method::Sampled, None) => Support::Unseen,
            (Method::Sampled, Some(count @ 1..=29)) => Support::Sparse(count),
            (Method::Sampled, Some(count)) => Support::Observed(count),
            (_, None) => Support::Impossible,
            (_, Some(count)) => Support::Exact(count),
        }
    }
}

pub fn forecast(model: &Model, samples: u32) -> Result<Forecast> {
    let (admission, windows) = preflight(
        model,
        Job {
            samples,
            ..Job::default()
        },
    )?;
    let scorer = Scorer::new(model);
    let dist = match admission.method {
        Method::Grouped => grouped(&scorer, &windows)?,
        Method::Counts => convolved(&scorer, &windows)?.0,
        Method::Sampled => sampled(&scorer, Domain::Forecast, samples)?,
    };
    Ok(Forecast {
        method: admission.method,
        dist,
        moment: marginal(&scorer, &windows)?,
        denominator: model.raw_states()?,
        stakes: model.stakes(),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bottleneck {
    pub key: u128,
    pub numerator: u128,
    pub denominator: u128,
}

impl Bottleneck {
    fn compare(self, other: Self) -> Result<std::cmp::Ordering> {
        let numerators = gcd(self.numerator, other.numerator);
        let denominators = gcd(self.denominator, other.denominator);
        let left = mul(
            self.numerator / numerators,
            other.denominator / denominators,
        )?;
        let right = mul(
            other.numerator / numerators,
            self.denominator / denominators,
        )?;
        Ok(left.cmp(&right))
    }
}

fn strictly_improves(candidate: Option<Bottleneck>, source: Option<Bottleneck>) -> Result<bool> {
    match (candidate, source) {
        (Some(candidate), Some(source)) => Ok(candidate.compare(source)?.is_lt()),
        _ => Ok(false),
    }
}

pub fn score(dist: &Distribution, quotas: &Masses) -> Result<Option<Bottleneck>> {
    let mut limiting: Option<Bottleneck> = None;
    for (&key, &quota) in quotas {
        let Some(&observed) = dist.masses.get(&key).filter(|&&mass| mass > 0) else {
            return Ok(None);
        };
        let current = Bottleneck {
            key,
            numerator: mul(quota, dist.draws)?,
            denominator: observed,
        };
        if let Some(previous) = limiting
            && !current.compare(previous)?.is_gt()
        {
            continue;
        }
        limiting = Some(current);
    }
    Ok(limiting)
}

pub fn estimated_fill(dist: &Distribution, quotas: &Masses, budget: u32) -> Result<u128> {
    quotas.iter().try_fold(0, |total, (key, &quota)| {
        let mass = dist.masses.get(key).copied().unwrap_or(0);
        add(total, quota.min(mul(mass, budget.into())? / dist.draws))
    })
}

pub type Swap = (usize, usize, usize);

pub fn swapped(model: &Model, (reel, from, to): Swap) -> Model {
    let mut candidate = model.clone();
    candidate.strips[reel].swap(from, to);
    candidate
}

fn proposals(model: &Model, candidates: u32) -> Result<Vec<Swap>> {
    let mut swaps = Vec::new();
    for seed in SEED..SEED + u64::from(candidates) * 8 {
        if swaps.len() + 1 == candidates as usize {
            break;
        }
        let reel = counter(Domain::Proposal, seed, 0, model.width())?;
        let strip = &model.strips[reel];
        let a = counter(Domain::Proposal, seed, 1, strip.len())?;
        let b = counter(Domain::Proposal, seed, 2, strip.len())?;
        let proposal = (reel, a.min(b), a.max(b));
        if strip[a] != strip[b] && !swaps.contains(&proposal) {
            swaps.push(proposal);
        }
    }
    swaps.sort_unstable();
    Ok(swaps)
}

fn trial(model: &Model, shared: &[[usize; COLS]]) -> Result<Distribution> {
    let scorer = Scorer::new(model);
    let mut dist = Distribution::default();
    for indices in shared {
        dist.record(scorer.total(&model.grid(indices))?, 1)?;
    }
    Ok(dist)
}

#[derive(Debug, PartialEq, Eq)]
pub struct Search {
    pub evaluated: usize,
    pub eligible: usize,
    pub trial_source: Option<Bottleneck>,
    pub trial_finalist: Option<Bottleneck>,
    pub finalist: Option<Swap>,
    pub accepted: Option<Swap>,
    pub ordinary_source: Option<Bottleneck>,
    pub ordinary_finalist: Option<Bottleneck>,
    pub source_fill: u128,
    pub finalist_fill: Option<u128>,
}

pub fn search(model: &Model, job: Job, quotas: &Masses) -> Result<Search> {
    let (admission, _) = preflight(model, job)?;
    if job.candidates == 0
        || quotas.is_empty()
        || quotas.len() as u128 > admission.keys
        || quotas.values().any(|&quota| quota == 0)
        || quotas.values().try_fold(0, |sum, &quota| add(sum, quota))? != u128::from(job.pool)
    {
        return Err(Error::Search);
    }
    let ordinary_job = Job {
        samples: job.samples,
        ..Job::default()
    };
    let shared = (SEED..SEED + u64::from(job.trials))
        .map(|seed| stops(model, Domain::Trial, seed))
        .collect::<Result<Vec<_>>>()?;
    let source = score(&trial(model, &shared)?, quotas)?;
    let mut best = source;
    let mut finalist = None;
    let swaps = proposals(model, job.candidates)?;
    let mut eligible = usize::from(source.is_some());
    for &change in &swaps {
        let candidate = swapped(model, change);
        preflight(&candidate, ordinary_job)?;
        if let Some(candidate_score) = score(&trial(&candidate, &shared)?, quotas)? {
            eligible += 1;
            if best
                .map(|best| candidate_score.compare(best))
                .transpose()?
                .is_none_or(|order| order.is_lt())
            {
                best = Some(candidate_score);
                finalist = Some(change);
            }
        }
    }

    let baseline = forecast(model, job.samples)?;
    let ordinary_source = score(&baseline.dist, quotas)?;
    let source_fill = estimated_fill(&baseline.dist, quotas, job.trace)?;
    let mut ordinary_finalist = None;
    let mut finalist_fill = None;
    let mut accepted = None;
    if let Some(change) = finalist {
        let contender = forecast(&swapped(model, change), job.samples)?;
        finalist_fill = Some(estimated_fill(&contender.dist, quotas, job.trace)?);
        ordinary_finalist = score(&contender.dist, quotas)?;
        if strictly_improves(ordinary_finalist, ordinary_source)? {
            accepted = Some(change);
        }
    }
    Ok(Search {
        evaluated: swaps.len() + 1,
        eligible,
        trial_source: source,
        trial_finalist: finalist.and(best),
        finalist,
        accepted,
        ordinary_source,
        ordinary_finalist,
        source_fill,
        finalist_fill,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_recheck_requires_supported_strict_improvement() -> Result<()> {
        let mass = 1u128 << 64;
        let baseline = Bottleneck {
            key: 100,
            numerator: 2 * mass,
            denominator: mass,
        };
        let equivalent = Bottleneck {
            key: 100,
            numerator: 2,
            denominator: 1,
        };
        let better = Bottleneck {
            key: 100,
            numerator: mass,
            denominator: mass,
        };
        assert!(!strictly_improves(Some(baseline), Some(baseline))?);
        assert!(!strictly_improves(Some(equivalent), Some(baseline))?);
        assert!(strictly_improves(Some(better), Some(baseline))?);
        assert!(!strictly_improves(Some(better), None)?);
        assert!(!strictly_improves(None, Some(baseline))?);
        Ok(())
    }

    #[test]
    fn bounded_ticket_retries_without_modulo_bias() {
        assert_eq!(
            select(3, |attempt| if attempt == 0 { 0 } else { u64::MAX }),
            Ok(2)
        );
        assert_eq!(select(3, |_| 0), Err(Error::RetryExhausted));
    }
}

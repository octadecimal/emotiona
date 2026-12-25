//! Deterministic search over generator odds for a fixed set of quotas.

use crate::{BUCKETS, MIXER_RANGE, RunError, RunSpec, mix, plan};

const GENERATIONS: usize = 32;
const POPULATION: usize = 36;
const PARENT_LIMIT: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchError {
    BudgetBelowPool { budget: u32, pool_size: u32 },
    InvalidRun(RunError),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SearchCandidate {
    /// Pool size divided by the unrounded draw estimate.
    pub score: f64,
    /// Ceiling of the largest quota-to-probability ratio.
    pub estimated_draws: u64,
    /// Lowest bucket index among those tied for the highest ratio.
    pub limiting_bucket: usize,
    /// Cumulative odds suitable for replay through `evaluate`.
    pub thresholds: [f64; BUCKETS],
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GenerationResult {
    pub generation: usize,
    pub candidate: SearchCandidate,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SearchResult {
    /// Best candidate at each generation, starting with the baseline at zero.
    pub generations: Vec<GenerationResult>,
    /// Best candidate in the final generation.
    pub selected: GenerationResult,
    /// Theoretical optimum with odds proportional to quotas.
    pub proportional: SearchCandidate,
}

/// Search for improved odds using the source run's generation parameters and planned quotas.
pub fn search(spec: &RunSpec) -> Result<SearchResult, SearchError> {
    let baseline = plan(spec).map_err(SearchError::InvalidRun)?;
    if spec.budget < spec.pool_size {
        return Err(SearchError::BudgetBelowPool {
            budget: spec.budget,
            pool_size: spec.pool_size,
        });
    }

    let pool = f64::from(spec.pool_size);
    let quotas = baseline.quotas;
    let mut previous = 0.0;
    let probabilities = spec.thresholds.map(|threshold| {
        let probability = threshold - previous;
        previous = threshold;
        probability
    });
    let original = Candidate::new(probabilities, &quotas, pool);
    let mut population = Vec::with_capacity(POPULATION);
    population.push(original);
    let mut next = Vec::with_capacity(POPULATION);
    let mut generations = Vec::with_capacity(GENERATIONS + 1);
    generations.push(GenerationResult {
        generation: 0,
        candidate: original.result(spec.thresholds),
    });

    let mut random = Counter(spec.seed ^ 0x52ff);
    for generation in 1..=GENERATIONS {
        let parent_count = population.len().min(PARENT_LIMIT);
        let amplitude = 0.94 * (1.0 - generation as f64 / 34.0) + 0.03;
        next.push(population[0]);
        while next.len() < POPULATION {
            let first = &population[(random.draw() * parent_count as f64) as usize];
            let second = &population[(random.draw() * parent_count as f64) as usize];
            let child = std::array::from_fn(|bucket| {
                let probability = if random.draw() < 0.55 {
                    first.probabilities[bucket]
                } else {
                    second.probabilities[bucket]
                };
                if random.draw() < 0.32 {
                    probability * ((random.draw() - 0.5) * amplitude).exp()
                } else {
                    probability
                }
            });
            next.push(Candidate::new(child, &quotas, pool));
        }
        rank_population(&mut next);
        std::mem::swap(&mut population, &mut next);
        next.clear();
        let best = population[0];
        generations.push(GenerationResult {
            generation,
            candidate: best.result(thresholds(best.probabilities)),
        });
    }

    let mut cumulative_quota = 0;
    let proportional = SearchCandidate {
        score: 1.0,
        estimated_draws: u64::from(spec.pool_size),
        limiting_bucket: quotas.iter().position(|&quota| quota != 0).unwrap(),
        thresholds: quotas.map(|quota| {
            cumulative_quota += quota;
            f64::from(cumulative_quota) / pool
        }),
    };
    Ok(SearchResult {
        selected: generations[GENERATIONS],
        generations,
        proportional,
    })
}

#[derive(Clone, Copy)]
struct Candidate {
    probabilities: [f64; BUCKETS],
    score: f64,
    draws: f64,
    limiting_bucket: usize,
}

impl Candidate {
    fn new(probabilities: [f64; BUCKETS], quotas: &[u32; BUCKETS], pool: f64) -> Self {
        let sum: f64 = probabilities.iter().sum();
        let probabilities = probabilities.map(|p| p / sum);
        let mut draws = 0.0;
        let mut limiting_bucket = 0;
        for (bucket, (&quota, probability)) in quotas.iter().zip(probabilities).enumerate() {
            if quota == 0 {
                continue;
            }
            let ratio = f64::from(quota) / probability;
            if ratio > draws {
                draws = ratio;
                limiting_bucket = bucket;
            }
        }
        Self {
            probabilities,
            score: pool / draws,
            draws,
            limiting_bucket,
        }
    }

    fn result(self, thresholds: [f64; BUCKETS]) -> SearchCandidate {
        SearchCandidate {
            score: self.score,
            estimated_draws: self.draws.ceil() as u64,
            limiting_bucket: self.limiting_bucket,
            thresholds,
        }
    }
}

fn rank_population(population: &mut [Candidate]) {
    population.sort_by(|a, b| b.score.total_cmp(&a.score));
}

fn thresholds(probabilities: [f64; BUCKETS]) -> [f64; BUCKETS] {
    let last = probabilities.iter().rposition(|&p| p > 0.0).unwrap();
    let mut sum = 0.0;
    let mut cumulative = probabilities.map(|p| {
        sum += p;
        sum
    });
    cumulative[last..].fill(1.0);

    // Reserve one representable step for each positive bucket if cumulative
    // rounding would otherwise merge it with an adjacent threshold.
    for bucket in (0..last).rev() {
        let upper = cumulative[bucket + 1];
        let upper = if probabilities[bucket + 1] > 0.0 {
            upper.next_down()
        } else {
            upper
        };
        cumulative[bucket] = cumulative[bucket].min(upper);
    }
    let mut previous: f64 = 0.0;
    for (threshold, probability) in cumulative.iter_mut().zip(probabilities) {
        *threshold = if probability > 0.0 {
            threshold.max(previous.next_up())
        } else {
            previous
        };
        previous = *threshold;
    }
    cumulative
}

struct Counter(u32);

impl Counter {
    fn draw(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(1);
        f64::from(mix(self.0)) / MIXER_RANGE
    }
}

#[cfg(test)]
mod tests {
    use super::{Candidate, POPULATION, rank_population};

    #[test]
    fn equal_scores_keep_their_insertion_order() {
        let mut population: [Candidate; POPULATION] = std::array::from_fn(|index| Candidate {
            probabilities: [0.0; 9],
            score: if index % 2 == 0 { 0.5 } else { 0.75 },
            draws: 0.0,
            limiting_bucket: index,
        });
        rank_population(&mut population);
        let insertion_order = population.map(|candidate| candidate.limiting_bucket);
        assert!(
            insertion_order
                .into_iter()
                .eq((1..POPULATION).step_by(2).chain((0..POPULATION).step_by(2)))
        );
    }
}

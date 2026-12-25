use std::collections::BTreeMap;

use num_bigint::BigUint;
use sha2::{Digest, Sha256};

use crate::model::{Evaluator, MAX_CELLS, MAX_RETRY, Model, Rules, binomial, winner};

pub type Exact = BTreeMap<u64, BigUint>;
pub type Counts = BTreeMap<u64, u32>;

pub fn enumerate(model: &Model) -> Exact {
    let evaluator = Evaluator::new(model);
    let mut grid = vec![0; model.cells()];
    let mut counts = Exact::new();
    let mut visit = |grid: &[usize], mass| {
        *counts.entry(evaluator.evaluate(grid)).or_default() += mass;
    };
    enumerate_grids(
        &mut grid,
        0,
        &model.weights,
        &BigUint::from(1u32),
        &mut visit,
    );
    counts
}

fn enumerate_grids(
    grid: &mut [usize],
    cell: usize,
    weights: &[u32],
    mass: &BigUint,
    visit: &mut impl FnMut(&[usize], BigUint),
) {
    if cell == grid.len() {
        visit(grid, mass.clone());
        return;
    }
    for (symbol, &weight) in weights.iter().enumerate() {
        grid[cell] = symbol;
        enumerate_grids(grid, cell + 1, weights, &(mass * weight), visit);
    }
}

fn powers(base: u32, degree: usize) -> Vec<BigUint> {
    let mut result = Vec::with_capacity(degree + 1);
    result.push(BigUint::from(1u32));
    for i in 0..degree {
        result.push(&result[i] * base);
    }
    result
}

pub fn denominator(model: &Model) -> BigUint {
    BigUint::from(model.weights.iter().sum::<u32>()).pow(model.cells() as u32)
}

pub fn grouped(model: &Model) -> Exact {
    let evaluator = Evaluator::new(model);
    let weights: Vec<_> = model
        .weights
        .iter()
        .map(|&weight| powers(weight, model.cells()))
        .collect();
    fn descend(
        weights: &[Vec<BigUint>],
        evaluator: &Evaluator<'_>,
        left: usize,
        symbol: usize,
        award: u64,
        mass: BigUint,
        counts: &mut Exact,
    ) {
        if symbol + 1 == weights.len() {
            *counts
                .entry(award + evaluator.award(symbol, left))
                .or_default() += mass * &weights[symbol][left];
            return;
        }
        for count in 0..=left {
            let next = &mass * &weights[symbol][count] * binomial(left, count);
            descend(
                weights,
                evaluator,
                left - count,
                symbol + 1,
                award + evaluator.award(symbol, count),
                next,
                counts,
            );
        }
    }
    let mut counts = Exact::new();
    descend(
        &weights,
        &evaluator,
        model.cells(),
        0,
        0,
        BigUint::from(1u32),
        &mut counts,
    );
    counts
}

// Numerator of expected total award, with a common denominator W^cells.
pub fn marginal(model: &Model) -> BigUint {
    let evaluator = Evaluator::new(model);
    let sum = model.weights.iter().sum::<u32>();
    match &model.rules {
        Rules::Any => {
            let mut total = BigUint::default();
            let cells = model.cells();
            for (symbol, &weight) in model.weights.iter().enumerate() {
                let success = powers(weight, cells);
                let failure = powers(sum - weight, cells);
                for count in 0..=cells {
                    total += &success[count]
                        * &failure[cells - count]
                        * binomial(cells, count)
                        * evaluator.award(symbol, count);
                }
            }
            total
        }
        Rules::Both(paths) => {
            let (mass, award) = both_marginal(model, &evaluator);
            assert_eq!(mass, BigUint::from(sum).pow(model.cols as u32));
            award * paths.len() * BigUint::from(sum).pow((model.cells() - model.cols) as u32)
        }
    }
}

fn both_marginal(model: &Model, evaluator: &Evaluator<'_>) -> (BigUint, BigUint) {
    let cols = model.cols;
    let sum = model.weights.iter().sum::<u32>();
    let weights: Vec<_> = model
        .weights
        .iter()
        .map(|&weight| powers(weight, cols))
        .collect();
    let interior = powers(sum, cols);
    let mut total_mass = BigUint::default();
    let mut total_award = BigUint::default();
    for (left, &left_weight) in model.weights.iter().enumerate() {
        total_mass += &weights[left][cols];
        total_award += &weights[left][cols] * evaluator.award(left, cols);
        for (right, &right_weight) in model.weights.iter().enumerate() {
            for left_count in 1..cols {
                for right_count in 1..=cols - left_count {
                    // The cells immediately after either run must differ from
                    // its symbol. With one gap, both constraints apply to that cell.
                    let gap = cols - left_count - right_count;
                    let gap_mass = match gap {
                        0 => BigUint::from(u32::from(left != right)),
                        1 => BigUint::from(
                            sum - left_weight - if left == right { 0 } else { right_weight },
                        ),
                        _ => &interior[gap - 2] * (sum - left_weight) * (sum - right_weight),
                    };
                    let mass = &weights[left][left_count] * &weights[right][right_count] * gap_mass;
                    let award = winner(
                        (left_count, evaluator.award(left, left_count)),
                        (right_count, evaluator.award(right, right_count)),
                    );
                    total_award += &mass * award;
                    total_mass += mass;
                }
            }
        }
    }
    (total_mass, total_award)
}

#[derive(Clone, Copy)]
pub enum Domain {
    Draw = 0,
    Forecast = 1,
    Search = 2,
    OracleA = 3,
    OracleB = 4,
}

fn block(domain: Domain, seed: u64, cell_block: u32, retry: u32) -> [u8; 32] {
    let mut message = [0; 32];
    message[..15].copy_from_slice(b"emotiona-grid-v");
    message[15] = 1;
    message[16] = domain as u8;
    message[17..25].copy_from_slice(&seed.to_be_bytes());
    message[25..29].copy_from_slice(&cell_block.to_be_bytes());
    message[29..].copy_from_slice(&retry.to_be_bytes()[1..]);
    Sha256::digest(message).into()
}

fn ticket(word: u64, sum: u64, reject_below: u64) -> Option<u64> {
    let product = u128::from(word) * u128::from(sum);
    ((product as u64) >= reject_below).then_some((product >> 64) as u64)
}

fn lane(hash: &[u8; 32], lane: usize) -> u64 {
    let begin = lane * 8;
    u64::from_be_bytes(hash[begin..begin + 8].try_into().unwrap())
}

pub struct Sampler {
    endpoints: Vec<u64>,
    sum: u64,
    reject_below: u64,
}

impl Sampler {
    pub fn new(weights: &[u32]) -> Self {
        let mut sum = 0u64;
        let endpoints = weights
            .iter()
            .map(|&weight| {
                sum += u64::from(weight);
                sum
            })
            .collect();
        Self {
            endpoints,
            sum,
            reject_below: sum.wrapping_neg() % sum,
        }
    }

    pub fn grid(&self, domain: Domain, seed: u64, cells: &mut [usize]) -> Result<(), &'static str> {
        for (block_index, group) in cells.chunks_mut(4).enumerate() {
            let initial = block(domain, seed, block_index as u32, 0);
            for (index, cell) in group.iter_mut().enumerate() {
                let mut selected = ticket(lane(&initial, index), self.sum, self.reject_below);
                for retry in 1..MAX_RETRY {
                    if selected.is_some() {
                        break;
                    }
                    let retry_hash = block(domain, seed, block_index as u32, retry);
                    selected = ticket(lane(&retry_hash, index), self.sum, self.reject_below);
                }
                let selected = selected.ok_or("weighted draw retry limit")?;
                *cell = self.endpoints.partition_point(|&end| end <= selected);
            }
        }
        Ok(())
    }
}

pub fn draws(
    model: &Model,
    weights: &[u32],
    domain: Domain,
    seed: u32,
    count: u32,
    mut visit: impl FnMut(u32, u64),
) -> Result<(), &'static str> {
    let evaluator = Evaluator::new(model);
    let sampler = Sampler::new(weights);
    let mut cells = [0; MAX_CELLS];
    let grid = &mut cells[..model.cells()];
    for index in 0..count {
        let draw_seed = seed + index;
        sampler.grid(domain, draw_seed.into(), grid)?;
        visit(draw_seed, evaluator.evaluate(grid));
    }
    Ok(())
}

pub fn sampled(
    model: &Model,
    weights: &[u32],
    domain: Domain,
    count: u32,
) -> Result<Counts, &'static str> {
    let mut counts = Counts::new();
    draws(model, weights, domain, 0, count, |_, award| {
        *counts.entry(award).or_default() += 1;
    })?;
    assert_eq!(counts.values().sum::<u32>(), count);
    Ok(counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weighted_ticket_rejects_low_product_and_uses_high_bits() {
        assert_eq!(ticket(0, 3, 1), None);
        assert_eq!(ticket(1, 3, 1), Some(0));
        assert_eq!(ticket(u64::MAX, 3, 1), Some(2));
        assert_eq!(ticket(1 << 63, 3, 1), Some(1));
    }

    #[test]
    fn counter_blocks_match_independent_byte_vectors() {
        for (domain, seed, retry, expected) in [
            (
                Domain::Draw,
                1_000_000,
                0,
                "696416b3ae9650cd6b8c1b3ab7008c681209ab16fa39d7e57b512d4119e5099d",
            ),
            (
                Domain::Draw,
                1_000_000,
                1,
                "a9a3ea92206e1b9eb348bfad941448a20bc6874155a0ffb538aa01a35b03c303",
            ),
            (
                Domain::Forecast,
                0,
                0,
                "dfa59695e3c2e70cc31e28161267b3da12d3aa5451c7f5a77f75c7b8e6daf73a",
            ),
            (
                Domain::Search,
                0,
                0,
                "6a51d5074911900a14aeb50eed08905c66b7ee15ad8190ec4da5ec8a3221a6ac",
            ),
        ] {
            let hex: String = block(domain, seed, 0, retry)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            assert_eq!(hex, expected);
        }
    }
}

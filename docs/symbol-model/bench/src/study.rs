use std::cmp::Ordering;
use std::collections::BTreeMap;

use num_bigint::BigUint;
use sha2::{Digest, Sha256};

use crate::model::{
    BUDGET, Bounds, FINALISTS, MAX_REPAIR_PASSES, MAX_WEIGHT, Model, POOL, Rules, SAMPLES,
    SEARCH_SAMPLES, SEED, base64_bytes,
};
use crate::probability::{Counts, Domain, denominator, draws, marginal, sampled};

pub const RARE: u32 = 30;

pub fn fixture(name: &str) -> Option<Model> {
    const CLASSIC: &str = "22222 11111 33333 12321 32123 11233 33211 21112 23332 12221 32223 22122 22322 12121 32323 21212 23232 13131 31313 12333 32111 11123 33321 13231 31213";
    match name {
        "lines-5x3" => Some(Model {
            cols: 5,
            rows: 3,
            weights: vec![9_000; 6],
            tiers: (0..6)
                .map(|symbol| {
                    let base = 100 + 25 * symbol;
                    vec![(3, base), (4, 3 * base), (5, 4 * base)]
                })
                .collect(),
            rules: Rules::Both(
                CLASSIC
                    .split_whitespace()
                    .map(|path| {
                        path.bytes()
                            .enumerate()
                            .map(|(col, row)| usize::from(row - b'1') * 5 + col)
                            .collect()
                    })
                    .collect(),
            ),
        }),
        "lines-6x5" => Some(Model {
            cols: 6,
            rows: 5,
            weights: vec![4000, 5000, 6000, 7000, 8000, 9000],
            tiers: (0..6)
                .map(|symbol| {
                    let base = 100 + 25 * symbol;
                    vec![(3, base), (4, 2 * base), (5, 3 * base), (6, 3 * base)]
                })
                .collect(),
            rules: Rules::Both(
                (0..32)
                    .map(|path| {
                        let row = path % 5;
                        let slope = path / 5 % 5;
                        let step = path / 25;
                        (0..6)
                            .map(|col| ((row + slope * col + step * (col / 2)) % 5) * 6 + col)
                            .collect()
                    })
                    .collect(),
            ),
        }),
        "any-6x5" => Some(Model {
            cols: 6,
            rows: 5,
            weights: (0..16).map(|symbol| 1200 + 200 * symbol).collect(),
            tiers: (0..16)
                .map(|symbol| {
                    (3..=30)
                        .map(|count| {
                            let rate = 12 + (symbol % 7) * 3;
                            (count, 25 * rate * (count - 2) as u64)
                        })
                        .collect()
                })
                .collect(),
            rules: Rules::Any,
        }),
        _ => None,
    }
}

pub struct Repair {
    pub residual: u64,
    pub moved: u32,
    pub passes: usize,
}

pub fn repair(quotas: &mut [(u64, u32)], target: u64) -> Repair {
    let mut total = quotas
        .iter()
        .map(|&(award, count)| award * u64::from(count))
        .sum::<u64>();
    let mut moved = 0;
    let mut passes = 0;
    while total != target && passes < MAX_REPAIR_PASSES {
        let residual = total.abs_diff(target);
        let mut best = None;
        for (from, &(source, available)) in quotas.iter().enumerate() {
            if source == 0 || available == 0 {
                continue;
            }
            for (to, &(destination, _)) in quotas.iter().enumerate() {
                if destination == 0 || destination.cmp(&source) != target.cmp(&total) {
                    continue;
                }
                let delta = source.abs_diff(destination);
                for amount in [residual / delta, residual.div_ceil(delta)] {
                    let count = amount.min(u64::from(available)) as u32;
                    let new_residual = residual.abs_diff(delta * u64::from(count));
                    if new_residual < residual {
                        let candidate = (new_residual, count, source, destination, from, to);
                        if best.is_none_or(|previous| candidate < previous) {
                            best = Some(candidate);
                        }
                    }
                }
            }
        }
        let Some((_, count, source, destination, from, to)) = best else {
            break;
        };
        quotas[from].1 -= count;
        quotas[to].1 += count;
        total = total - source * u64::from(count) + destination * u64::from(count);
        moved += count;
        passes += 1;
    }
    Repair {
        residual: total.abs_diff(target),
        moved,
        passes,
    }
}

pub struct Plan {
    counts: Counts,
    quotas: Vec<(u64, u32)>,
    pub denominator: BigUint,
    pub award_numerator: BigUint,
    pub repair: Repair,
    pub target: u64,
}

impl Plan {
    pub fn rare(&self) -> usize {
        self.counts.values().filter(|&&mass| mass < RARE).count()
    }

    pub fn keys(&self) -> usize {
        self.counts.len()
    }

    pub fn positive_quotas(&self) -> usize {
        self.quotas.iter().filter(|(_, quota)| *quota > 0).count()
    }

    pub fn observed_quotas(&self) -> u32 {
        self.quotas.iter().map(|&(_, quota)| quota).sum()
    }
}

pub fn plan(model: &Model) -> Result<Plan, &'static str> {
    let denominator = denominator(model);
    let award_numerator = marginal(model);
    let counts = sampled(model, &model.weights, Domain::Forecast, SAMPLES)?;
    // A fixed, representative workload for studying supply and repair, with
    // positive quotas confined to sufficiently observed keys.
    let evidence = counts.values().filter(|&&mass| mass >= RARE).sum::<u32>();
    if evidence == 0 {
        return Err("no well-observed workload quotas");
    }
    let mut remainders = Vec::new();
    let mut quotas: Vec<_> = counts
        .iter()
        .enumerate()
        .map(|(index, (&award, &mass))| {
            if mass < RARE {
                return (award, 0);
            }
            let product = u64::from(mass) * u64::from(POOL);
            let evidence = u64::from(evidence);
            remainders.push((std::cmp::Reverse(product % evidence), award, index));
            (award, (product / evidence) as u32)
        })
        .collect();
    let floor_total = quotas.iter().map(|(_, count)| count).sum::<u32>();
    remainders.sort_unstable();
    for &(_, _, index) in remainders.iter().take((POOL - floor_total) as usize) {
        quotas[index].1 += 1;
    }
    let source = quotas
        .iter()
        .filter(|&&(award, quota)| award > 0 && quota >= 13)
        .max_by_key(|&&(award, quota)| (quota, std::cmp::Reverse(award)))
        .ok_or("no funded hit key for repair workload")?
        .0;
    let destination = quotas
        .iter()
        .filter(|&&(award, _)| award > source)
        .find(|&&(award, _)| counts[&award] >= RARE)
        .ok_or("no destination key for repair workload")?
        .0;
    let target = quotas
        .iter()
        .map(|&(award, count)| award * u64::from(count))
        .sum::<u64>()
        + 13 * (destination - source);
    let repair = repair(&mut quotas, target);
    Ok(Plan {
        counts,
        quotas,
        denominator,
        award_numerator,
        repair,
        target,
    })
}

#[derive(Clone, Copy, Debug)]
pub struct Ratio {
    pub award: u64,
    pub quota: u32,
    pub mass: u32,
}

impl Ratio {
    fn compare(self, other: Self) -> Ordering {
        let left = u64::from(self.quota) * u64::from(other.mass);
        let right = u64::from(other.quota) * u64::from(self.mass);
        left.cmp(&right)
    }
}

fn score(quotas: &[(u64, u32)], counts: &Counts) -> Option<Ratio> {
    let mut limiting: Option<Ratio> = None;
    for &(award, quota) in quotas {
        if quota == 0 {
            continue;
        }
        let candidate = Ratio {
            award,
            quota,
            mass: *counts.get(&award)?,
        };
        if limiting.is_none_or(|previous| {
            candidate
                .compare(previous)
                .then_with(|| previous.award.cmp(&candidate.award))
                .is_gt()
        }) {
            limiting = Some(candidate);
        }
    }
    limiting
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frozen_quota_score_ignores_new_keys_and_refuses_missing_positive_quota() {
        let quotas = [(0, 6), (100, 4), (200, 0)];
        let supported = Counts::from([(0, 12), (100, 8), (300, 6)]);
        let unsupported = Counts::from([(0, 12), (200, 8), (300, 6)]);
        assert_eq!(score(&quotas, &supported).unwrap().award, 0);
        assert!(score(&quotas, &unsupported).is_none());
    }
}

pub struct Search {
    pub weights: Vec<u32>,
    pub tested: usize,
    pub supported: usize,
    pub rechecks: usize,
    pub ordinary_supported: usize,
    pub trial_source: Option<Ratio>,
    pub trial_winner: Option<Ratio>,
    pub source: Ratio,
    pub winner: Ratio,
}

pub fn search(model: &Model, plan: &Plan) -> Result<Search, &'static str> {
    let trial_source = score(
        &plan.quotas,
        &sampled(model, &model.weights, Domain::Search, SEARCH_SAMPLES)?,
    );
    let source = score(&plan.quotas, &plan.counts).ok_or("source lacks quota support")?;
    let mut result = Search {
        weights: model.weights.clone(),
        tested: 1,
        supported: usize::from(trial_source.is_some()),
        rechecks: 0,
        ordinary_supported: 0,
        trial_source,
        trial_winner: trial_source,
        source,
        winner: source,
    };
    let mut candidates = Vec::new();
    for (symbol, &weight) in model.weights.iter().enumerate() {
        let delta = weight.div_ceil(10);
        for next in [weight.saturating_sub(delta), weight + delta] {
            if !(1..=MAX_WEIGHT).contains(&next) {
                continue;
            }
            let mut weights = model.weights.clone();
            weights[symbol] = next;
            result.tested += 1;
            let counts = sampled(model, &weights, Domain::Search, SEARCH_SAMPLES)?;
            if let Some(candidate) = score(&plan.quotas, &counts) {
                result.supported += 1;
                candidates.push((candidate, weights));
            }
        }
    }
    // Stable sort preserves proposal order for ties. The source is the fallback
    // and wins ordinary-forecast ties. No proposal can alter the quota vector.
    candidates.sort_by(|(left, _), (right, _)| left.compare(*right));
    for (trial_score, weights) in candidates.into_iter().take(FINALISTS) {
        result.rechecks += 1;
        let forecast = sampled(model, &weights, Domain::Forecast, SAMPLES)?;
        if let Some(ordinary_score) = score(&plan.quotas, &forecast) {
            result.ordinary_supported += 1;
            if ordinary_score.compare(result.winner).is_lt() {
                result.weights = weights;
                result.winner = ordinary_score;
                result.trial_winner = Some(trial_score);
            }
        }
    }
    Ok(result)
}

#[derive(Default)]
struct Bucket {
    index: u16,
    quota: u32,
    count: u32,
    kept: Vec<u32>,
    fill_at: Option<u32>,
}

pub struct Run {
    table: BTreeMap<u64, Bucket>,
    trace: Vec<u16>,
    pub retained: Vec<u32>,
    pub fill_at: Option<u32>,
    pub unseen: Vec<(u64, u32)>,
    pub cand_awards: u64,
    pub cand_hits: u32,
    pub retained_awards: u64,
    pub retained_hits: u32,
}

pub fn generate(model: &Model, plan: &Plan, bounds: &Bounds) -> Result<Run, &'static str> {
    let mut table: BTreeMap<_, _> = plan
        .quotas
        .iter()
        .enumerate()
        .map(|(index, &(award, quota))| {
            (
                award,
                Bucket {
                    index: index as u16,
                    quota,
                    ..Bucket::default()
                },
            )
        })
        .collect();
    let mut next_index = table.len() as u16;
    let mut trace = Vec::with_capacity(BUDGET as usize);
    draws(
        model,
        &model.weights,
        Domain::Draw,
        SEED,
        BUDGET,
        |seed, award| {
            let bucket = table.entry(award).or_insert_with(|| {
                let bucket = Bucket {
                    index: next_index,
                    ..Bucket::default()
                };
                next_index += 1;
                bucket
            });
            trace.push(bucket.index);
            bucket.count += 1;
            if bucket.kept.len() < bucket.quota as usize {
                bucket.kept.push(seed);
                if bucket.kept.len() == bucket.quota as usize {
                    bucket.fill_at = Some(seed - SEED + 1);
                }
            }
        },
    )?;
    assert!(table.len() <= bounds.key_slots as usize);
    assert_eq!(trace.len(), BUDGET as usize);
    let mut indices = vec![0; table.len()];
    let mut retained = Vec::with_capacity(POOL as usize);
    let mut unseen = Vec::new();
    let mut fill_at = Some(0);
    let mut cand_awards = 0;
    let mut cand_hits = 0;
    let mut retained_awards = 0;
    let mut retained_hits = 0;
    for (index, (&award, bucket)) in table.iter().enumerate() {
        let kept = bucket.kept.len() as u32;
        indices[usize::from(bucket.index)] = index as u16;
        retained.extend(&bucket.kept);
        if !plan.counts.contains_key(&award) {
            unseen.push((award, bucket.count));
        }
        if bucket.quota > 0 {
            fill_at = fill_at
                .zip(bucket.fill_at)
                .map(|(total, next)| total.max(next));
        }
        cand_awards += award * u64::from(bucket.count);
        cand_hits += if award == 0 { 0 } else { bucket.count };
        retained_awards += award * u64::from(kept);
        retained_hits += if award == 0 { 0 } else { kept };
    }
    for index in &mut trace {
        *index = indices[usize::from(*index)];
    }
    // Pinned Studio v1 Fisher-Yates shuffle for the benchmark's retained IDs.
    for index in (1..retained.len()).rev() {
        let mut mixed = index as u32 ^ SEED ^ 0xaaa45;
        mixed = (mixed ^ (mixed >> 16)).wrapping_mul(0x7feb352d);
        mixed = (mixed ^ (mixed >> 15)).wrapping_mul(0x846ca68b);
        mixed ^= mixed >> 16;
        let other = (u64::from(mixed) * (index as u64 + 1)) >> 32;
        retained.swap(index, other as usize);
    }
    Ok(Run {
        table,
        trace,
        retained,
        fill_at,
        unseen,
        cand_awards,
        cand_hits,
        retained_awards,
        retained_hits,
    })
}

pub struct Encoding {
    pub spec_bytes: usize,
    pub plan_bytes: usize,
    pub trace_bytes: usize,
    pub ordered_ids_bytes: usize,
    pub response_bytes: u64,
    pub bundle_json_ids_bytes: usize,
    pub digest: String,
}

pub fn encode(model: &Model, plan: &Plan, run: &Run, bounds: &Bounds) -> Encoding {
    let mut spec = vec![
        1,
        model.cols as u8,
        model.rows as u8,
        model.weights.len() as u8,
    ];
    for (&weight, tiers) in model.weights.iter().zip(&model.tiers) {
        spec.extend(weight.to_be_bytes());
        spec.push(tiers.len() as u8);
        for &(count, award) in tiers {
            spec.push(count as u8);
            spec.extend((award as u32).to_be_bytes());
        }
    }
    match &model.rules {
        Rules::Any => spec.extend([0, 0]),
        Rules::Both(paths) => {
            spec.extend([1, paths.len() as u8]);
            for path in paths {
                spec.extend(path.iter().map(|&cell| cell as u8));
            }
        }
    }
    spec.extend(SEED.to_be_bytes());
    spec.extend(BUDGET.to_be_bytes());
    spec.extend(POOL.to_be_bytes());
    let mut plan_bytes = Vec::new();
    plan_bytes.extend(SAMPLES.to_be_bytes());
    plan_bytes.extend(plan.target.to_be_bytes());
    plan_bytes.extend(plan.repair.residual.to_be_bytes());
    for integer in [&plan.denominator, &plan.award_numerator] {
        let decimal = integer.to_string();
        plan_bytes.extend((decimal.len() as u16).to_be_bytes());
        plan_bytes.extend(decimal.bytes());
    }
    plan_bytes.extend((plan.quotas.len() as u16).to_be_bytes());
    for &(award, quota) in &plan.quotas {
        let (numerator, denominator) = model.key(award);
        plan_bytes.extend(numerator.to_be_bytes());
        plan_bytes.extend(denominator.to_be_bytes());
        plan_bytes.extend(plan.counts[&award].to_be_bytes());
        plan_bytes.extend(quota.to_be_bytes());
    }

    let mut digest = Sha256::new();
    digest.update(b"emotiona-study-result-v1");
    digest.update(&spec);
    digest.update(&plan_bytes);
    digest.update((run.table.len() as u16).to_be_bytes());
    for (&award, bucket) in &run.table {
        let (numerator, denominator) = model.key(award);
        digest.update(numerator.to_be_bytes());
        digest.update(denominator.to_be_bytes());
        digest.update(bucket.count.to_be_bytes());
        digest.update((bucket.kept.len() as u32).to_be_bytes());
        digest.update(bucket.fill_at.unwrap_or_default().to_be_bytes());
    }
    digest.update((run.trace.len() as u32).to_be_bytes());
    for &index in &run.trace {
        digest.update(index.to_be_bytes());
    }
    digest.update((run.retained.len() as u32).to_be_bytes());
    for &seed in &run.retained {
        digest.update(seed.to_be_bytes());
    }

    let trace_bytes = run.trace.len() * 2;
    let ordered_ids_bytes = run.retained.len() * 4;
    // Three compact payloads and their JSON field envelope. Also report a
    // realistic decimal ID array size for a bundle that uses text IDs.
    let compact_run_bytes = 2 + run.table.len() * 22 + 4 + trace_bytes + 4 + ordered_ids_bytes;
    let response_bytes = 32
        + [spec.len(), plan_bytes.len(), compact_run_bytes]
            .into_iter()
            .map(|len| base64_bytes(len as u64))
            .sum::<u64>();
    let bundle_json_ids_bytes = 2 + run
        .retained
        .iter()
        .map(|&seed| (seed.ilog10() + 2) as usize)
        .sum::<usize>()
        - usize::from(!run.retained.is_empty());
    assert!(response_bytes <= bounds.response_bytes);
    assert!(response_bytes + bundle_json_ids_bytes as u64 <= bounds.bundle_bytes);
    Encoding {
        spec_bytes: spec.len(),
        plan_bytes: plan_bytes.len(),
        trace_bytes,
        ordered_ids_bytes,
        response_bytes,
        bundle_json_ids_bytes,
        digest: format!("{:x}", digest.finalize()),
    }
}

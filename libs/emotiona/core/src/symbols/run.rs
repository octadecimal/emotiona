use std::collections::{BTreeMap, btree_map::Entry};

use super::{Award, Checks, Error, Metrics, PayoutKey, Plan, RunError, RunSpec, ValidatedModel};
use super::{Fraction, Quota, metrics::Moments, planning::raw_for_key};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    pub plan: Plan,
    /// Ascending union of planned and actually drawn returns.
    pub keys: Vec<PayoutKey>,
    /// One index into keys per draw, in draw order.
    pub draw_keys: Vec<u16>,
    pub shuffled_seeds: Vec<u32>,
    /// One-based fill draw per run key, absent for zero or unfilled quotas.
    pub key_fill_at: Vec<Option<u32>>,
    pub last_fill_at: Option<u32>,
    pub candidates: Metrics,
    pub retained: Metrics,
    pub checks: Checks,
}

#[derive(Default)]
struct Bucket {
    quota: u32,
    drawn: u32,
    retained: Vec<u32>,
    fill_at: Option<u32>,
}

impl Bucket {
    fn observe(&mut self, seed: u32, draw: u32) {
        self.drawn += 1;
        if self.retained.len() < self.quota as usize {
            self.retained.push(seed);
            if self.retained.len() == self.quota as usize {
                self.fill_at = Some(draw);
            }
        }
    }
}

impl ValidatedModel {
    /// Simulate the entire admitted budget and keep the earliest seeds per quota.
    pub fn run(&self, spec: &RunSpec) -> Result<Run, RunError> {
        let admission = self.admit(spec.seed, spec.budget, spec.pool_size)?;
        let plan = self.ordinary_plan(spec)?;
        let trace = collect_trace(
            spec,
            &plan.quotas,
            &plan.target_variance,
            self.stakes(),
            admission.key_slots,
            |visit| self.draw_awards(spec.seed, spec.budget, visit),
            |seeds| {
                crate::shuffle(seeds, spec.seed);
                Ok::<_, Error>(())
            },
        )?;
        Ok(Run {
            plan,
            keys: trace.keys,
            draw_keys: trace.draw_keys,
            shuffled_seeds: trace.shuffled_seeds,
            key_fill_at: trace.key_fill_at,
            last_fill_at: trace.last_fill_at,
            candidates: trace.candidates,
            retained: trace.retained,
            checks: trace.checks,
        })
    }
}

pub(crate) struct Trace {
    pub keys: Vec<PayoutKey>,
    pub draw_keys: Vec<u16>,
    pub shuffled_seeds: Vec<u32>,
    pub key_fill_at: Vec<Option<u32>>,
    pub last_fill_at: Option<u32>,
    pub candidates: Metrics,
    pub retained: Metrics,
    pub checks: Checks,
}

pub(crate) fn collect_trace<E: From<Error>>(
    spec: &RunSpec,
    quotas: &[Quota],
    target_variance: &Fraction,
    stakes: usize,
    key_slots: usize,
    draw: impl FnOnce(&mut dyn FnMut(u32, Award)) -> Result<(), E>,
    shuffle: impl FnOnce(&mut [u32]) -> Result<(), E>,
) -> Result<Trace, E> {
    let mut slots = BTreeMap::new();
    let mut buckets = Vec::with_capacity(key_slots);
    for quota in quotas {
        let raw = raw_for_key(quota.key, stakes as u64).ok_or(Error::Arithmetic)?;
        slots.insert(raw, buckets.len() as u16);
        buckets.push(Bucket {
            quota: quota.count,
            ..Bucket::default()
        });
    }

    let mut draw_keys = Vec::with_capacity(spec.budget as usize);
    let mut exceeded = false;
    draw(&mut |seed, award| {
        let slot = match slots.entry(award.hundredths()) {
            Entry::Occupied(entry) => *entry.get(),
            Entry::Vacant(entry) => {
                if buckets.len() == key_slots {
                    exceeded = true;
                    return;
                }
                let slot = buckets.len() as u16; // Admission caps the union at 1,024.
                entry.insert(slot);
                buckets.push(Bucket::default());
                slot
            }
        };
        draw_keys.push(slot);
        buckets[usize::from(slot)].observe(seed, seed - spec.seed + 1);
    })?;
    if exceeded {
        return Err(Error::Arithmetic.into());
    }

    let mut final_indices = vec![0u16; buckets.len()];
    let mut keys = Vec::with_capacity(buckets.len());
    let mut raw_awards = Vec::with_capacity(buckets.len());
    let mut key_fill_at = Vec::with_capacity(buckets.len());
    let mut drawn_counts = Vec::with_capacity(buckets.len());
    let mut retained_counts = Vec::with_capacity(buckets.len());
    let retained_len = buckets.iter().map(|bucket| bucket.retained.len()).sum();
    let mut shuffled_seeds = Vec::with_capacity(retained_len);
    let mut quotas_met = true;
    for (raw, slot) in slots {
        let bucket = &mut buckets[usize::from(slot)];
        final_indices[usize::from(slot)] = keys.len() as u16;
        keys.push(Award::from_total(raw, stakes).key());
        raw_awards.push(raw);
        key_fill_at.push(bucket.fill_at);
        drawn_counts.push(bucket.drawn);
        retained_counts.push(bucket.retained.len() as u32);
        quotas_met &= bucket.retained.len() as u32 == bucket.quota;
        // Release each per-key list once it has entered the output order.
        shuffled_seeds.extend(std::mem::take(&mut bucket.retained));
    }
    for slot in &mut draw_keys {
        *slot = final_indices[usize::from(*slot)];
    }
    shuffle(&mut shuffled_seeds)?;

    let candidates =
        Moments::from_counts(&raw_awards, &drawn_counts).metrics(drawn_counts, stakes as u64);
    let retained_moments = Moments::from_counts(&raw_awards, &retained_counts);
    let checks = retained_moments.checks(stakes as u64, spec, target_variance, quotas_met);
    let retained = retained_moments.metrics(retained_counts, stakes as u64);
    let last_fill_at = if quotas_met {
        key_fill_at.iter().copied().flatten().max()
    } else {
        None
    };
    Ok(Trace {
        keys,
        draw_keys,
        shuffled_seeds,
        key_fill_at,
        last_fill_at,
        candidates,
        retained,
        checks,
    })
}

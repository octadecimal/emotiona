use super::{
    Bucket, DiversityFit, Error, FIT_UNITS, FULL_SHARE, FitPreferences, Metric, ppm, share,
};
use crate::{feasibility::Share, generation::pool::pin_shares};
use std::collections::BTreeMap;

pub(super) fn fit(
    bucket: &Bucket,
    rows: &[Vec<Metric>],
    reference: &BTreeMap<Metric, u32>,
    matching: u32,
    pins: &BTreeMap<String, u16>,
    preferences: &FitPreferences,
) -> Result<DiversityFit, Error> {
    let (pin_shares, remainder) = pin_shares(&bucket.outcomes, pins)?;
    let mut metrics = BTreeMap::new();
    let mut targets = Vec::new();
    let mut pinned_rows = Vec::new();
    let mut free_rows = Vec::new();
    let mut free_ordinals = Vec::new();
    let mut groups = Vec::new();
    let mut pin_mass = BTreeMap::new();
    let minima: BTreeMap<_, _> = preferences
        .experience_minima
        .keys()
        .enumerate()
        .map(|(index, id)| (id, index + 1))
        .collect();
    for (outcome, row) in bucket.outcomes.iter().zip(rows) {
        let mut indexed = row
            .iter()
            .filter_map(|metric| {
                let priority = preferences.priorities.get(&metric.0).copied().unwrap_or(0);
                if priority == 0 {
                    return None;
                }
                Some(*metrics.entry(metric).or_insert_with(|| {
                    let observed = reference.get(metric).copied().unwrap_or(0);
                    let target = i64::from(FIT_UNITS) * i64::from(observed) / i64::from(matching);
                    targets.push((-target * FULL_SHARE as i64, i64::from(priority)));
                    targets.len() - 1
                }))
            })
            .collect::<Vec<_>>();
        indexed.sort_unstable();
        let group = minima.get(&outcome.experience_hash).copied().unwrap_or(0);
        if let Some(weight) = pin_shares.get(&outcome.pattern_hash) {
            pinned_rows.push((indexed, weight));
            let mass = pin_mass.entry(group).or_insert_with(|| share(0, 1));
            *mass = &*mass + weight;
        } else {
            free_rows.push(indexed);
            free_ordinals.push(outcome.ordinal);
            groups.push(group);
        }
    }

    // Use exact pinned mass before rounding for the bounded optimization.
    let mut fixed = vec![share(0, 1); targets.len()];
    for (row, weight) in pinned_rows {
        for index in row {
            fixed[index] = &fixed[index] + weight;
        }
    }
    for ((residual, _), fixed) in targets.iter_mut().zip(&fixed) {
        *residual += i64::from(ppm(fixed)) * FULL_SHARE as i64;
    }

    let mut floors = vec![0; minima.len() + 1];
    for (id, group) in minima {
        let minimum = share(u64::from(preferences.experience_minima[id]), FULL_SHARE);
        let fixed = pin_mass.get(&group).cloned().unwrap_or_else(|| share(0, 1));
        floors[group] = minimum_units(&minimum, &fixed, remainder);
    }
    let units = optimize(&free_rows, &targets, &groups, &floors, remainder)?;
    Ok(DiversityFit {
        preferences: preferences.clone(),
        units: free_ordinals.into_iter().zip(units).collect(),
    })
}

fn minimum_units(minimum: &Share, pinned: &Share, remainder: u64) -> u32 {
    // Binary search the smallest integer that satisfies the exact inequality.
    let mut low = 0;
    let mut high = FIT_UNITS + 1;
    while low < high {
        let mid = low + (high - low) / 2;
        let added = share(
            remainder * u64::from(mid),
            FULL_SHARE * u64::from(FIT_UNITS),
        );
        if &(pinned + &added) < minimum {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    low
}

fn optimize(
    rows: &[Vec<usize>],
    targets: &[(i64, i64)],
    groups: &[usize],
    floors: &[u32],
    remainder: u64,
) -> Result<Vec<u32>, Error> {
    let conflict = || {
        Error::InvalidDiversityFit(
            "Mandatory experience minima compete for the available share, given the pins and positive mass of every seed.",
        )
    };
    let mut members = vec![Vec::new(); floors.len()];
    for (index, &group) in groups.iter().enumerate() {
        members[group].push(index);
    }
    let mut units = vec![1; rows.len()];
    let mut group_mass: Vec<_> = members.iter().map(|group| group.len() as u32).collect();
    for (group, &floor) in floors.iter().enumerate() {
        let extra = floor.saturating_sub(group_mass[group]);
        if extra > 0 {
            if members[group].is_empty() {
                return Err(conflict());
            }
            distribute(&mut units, members[group].iter().copied(), extra);
            group_mass[group] += extra;
        }
    }
    let total: u32 = group_mass.iter().sum();
    if total > FIT_UNITS || units.is_empty() {
        return Err(conflict());
    }
    distribute(&mut units, 0..rows.len(), FIT_UNITS - total);
    group_mass.fill(0);
    let mut residuals: Vec<_> = targets.iter().map(|&(start, _)| start).collect();
    let remainder = remainder as i64;
    for (index, row) in rows.iter().enumerate() {
        group_mass[groups[index]] += units[index];
        for &metric in row {
            residuals[metric] += i64::from(units[index]) * remainder;
        }
    }

    // Pairwise coordinate descent on weighted squared frequency error.
    // Each accepted transfer improves the objective and keeps all hard floors.
    // A fixed iteration budget bounds request cost and keeps results reproducible.
    for _ in 0..128 {
        let gradients: Vec<i64> = rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|&metric| residuals[metric] * targets[metric].1)
                    .sum()
            })
            .collect();
        let mut cheapest = vec![None; floors.len()];
        for (i, &group) in groups.iter().enumerate() {
            if cheapest[group].is_none_or(|best| gradients[i] < gradients[best]) {
                cheapest[group] = Some(i);
            }
        }
        let Some(best) = cheapest
            .iter()
            .flatten()
            .copied()
            .min_by_key(|&index| gradients[index])
        else {
            break;
        };
        let mut transfer: Option<(i128, usize, usize, u32)> = None;
        for (from, &group) in groups.iter().enumerate().filter(|(i, _)| units[*i] > 1) {
            let available = units[from] - 1;
            let unlocked = available.min(group_mass[group] - floors[group]);
            let same = cheapest[group].expect("group has a donor");
            for (to, bound) in [(same, available), (best, unlocked)] {
                let gap = gradients[from] - gradients[to];
                if gap <= 0 || bound == 0 {
                    continue;
                }
                let norm: i64 = rows[from]
                    .iter()
                    .filter(|metric| rows[to].binary_search(metric).is_err())
                    .chain(
                        rows[to]
                            .iter()
                            .filter(|metric| rows[from].binary_search(metric).is_err()),
                    )
                    .map(|&metric| targets[metric].1)
                    .sum();
                let curvature = norm * remainder;
                let amount = ((gap + curvature / 2) / curvature).min(i64::from(bound));
                let gain = i128::from(amount) * i128::from(2 * gap - amount * curvature);
                if gain > 0 && transfer.is_none_or(|(previous, ..)| gain > previous) {
                    transfer = Some((gain, from, to, amount as u32));
                }
            }
        }
        let Some((_, from, to, amount)) = transfer else {
            break;
        };
        units[from] -= amount;
        units[to] += amount;
        group_mass[groups[from]] -= amount;
        group_mass[groups[to]] += amount;
        for &metric in &rows[from] {
            residuals[metric] -= i64::from(amount) * remainder;
        }
        for &metric in &rows[to] {
            residuals[metric] += i64::from(amount) * remainder;
        }
    }
    Ok(units)
}

fn distribute(units: &mut [u32], indices: impl ExactSizeIterator<Item = usize>, mass: u32) {
    let count = indices.len() as u32;
    for (position, index) in indices.enumerate() {
        units[index] += mass / count + u32::from((position as u32) < mass % count);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeats_of_the_same_experience_do_not_count_as_distinct_grids() {
        // All four candidates pay zero. The first three show the same grid.
        // The independent reference shows each grid equally often.
        let rows = [vec![0], vec![0], vec![0], vec![1]];
        let half = -i64::from(FIT_UNITS / 2) * FULL_SHARE as i64;
        let units = optimize(&rows, &[(half, 1), (half, 1)], &[0; 4], &[0], FULL_SHARE).unwrap();
        assert_eq!(units.iter().sum::<u32>(), FIT_UNITS);
        assert_eq!(units[3], FIT_UNITS / 2);
        assert!(units.iter().all(|&units| units > 0));
    }

    #[test]
    fn competing_minima_fail_without_weakening_either_floor() {
        let rows = [vec![0], vec![1]];
        let weights = optimize(
            &rows,
            &[(0, 1), (0, 1)],
            &[1, 2],
            &[0, 600_000, 500_000],
            FULL_SHARE,
        );
        assert!(matches!(weights, Err(Error::InvalidDiversityFit(_))));
        let weights = optimize(
            &rows,
            &[(0, 1), (0, 1)],
            &[1, 2],
            &[0, 600_000, 0],
            FULL_SHARE,
        )
        .unwrap();
        assert_eq!(weights, [600_000, 400_000]);
    }
}

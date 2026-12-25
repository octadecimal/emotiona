use super::{
    Bucket, DiversityFit, Error, FIT_UNITS, FULL_SHARE, FitDiagnostics, FitPreferences, FitStop,
    Metric, ppm, share,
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
) -> Result<(DiversityFit, FitDiagnostics), Error> {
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
        if !pin_mass.contains_key(&group) && !groups.contains(&group) {
            return Err(Error::InvalidDiversityFit(
                "A mandatory experience has no retained seeds. Remove its minimum or search for more seeds.",
            ));
        }
        let minimum = share(u64::from(preferences.experience_minima[id]), FULL_SHARE);
        let fixed = pin_mass.get(&group).cloned().unwrap_or_else(|| share(0, 1));
        floors[group] = minimum_units(&minimum, &fixed, remainder);
    }
    let (units, diagnostics) = optimize(&free_rows, &targets, &groups, &floors, remainder)?;
    Ok((
        DiversityFit {
            preferences: preferences.clone(),
            units: free_ordinals.into_iter().zip(units).collect(),
        },
        diagnostics,
    ))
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
) -> Result<(Vec<u32>, FitDiagnostics), Error> {
    // Candidates with identical metrics and the same hard constraint can
    // transfer their mass together. Split the result evenly across them.
    let mut batches = BTreeMap::new();
    for (index, (row, &group)) in rows.iter().zip(groups).enumerate() {
        batches
            .entry((group, row.as_slice()))
            .or_insert_with(Vec::new)
            .push(index);
    }
    let (batch_groups, batch_rows): (Vec<_>, Vec<_>) = batches.keys().copied().unzip();
    let reserved: Vec<_> = batches
        .values()
        .map(|members| members.len() as u32)
        .collect();
    let work_per_transfer = batch_rows
        .iter()
        .map(|row| row.len() + 1)
        .sum::<usize>()
        .max(1);
    let transfer_budget = (batch_rows.len() * 4)
        .clamp(128, 4096)
        .min((24_000_000 / work_per_transfer).max(1)) as u32;
    let (fitted, diagnostics) = optimize_batches(
        &batch_rows,
        targets,
        &batch_groups,
        floors,
        reserved,
        remainder,
        transfer_budget,
    )?;
    let mut units = vec![0; rows.len()];
    for (indices, mass) in batches.into_values().zip(fitted) {
        distribute(&mut units, indices.into_iter(), mass);
    }
    Ok((units, diagnostics))
}

fn optimize_batches(
    rows: &[&[usize]],
    targets: &[(i64, i64)],
    groups: &[usize],
    floors: &[u32],
    reserved: Vec<u32>,
    remainder: u64,
    transfer_budget: u32,
) -> Result<(Vec<u32>, FitDiagnostics), Error> {
    let conflict = || {
        Error::InvalidDiversityFit(
            "Mandatory experience minima compete for the available share, given the pins and positive mass of every seed.",
        )
    };
    let mut members = vec![Vec::new(); floors.len()];
    for (index, &group) in groups.iter().enumerate() {
        members[group].push(index);
    }
    let mut units = reserved.clone();
    let mut group_mass: Vec<_> = members
        .iter()
        .map(|group| group.iter().map(|&index| reserved[index]).sum::<u32>())
        .collect();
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
    for (index, &row) in rows.iter().enumerate() {
        group_mass[groups[index]] += units[index];
        for &metric in row {
            residuals[metric] += i64::from(units[index]) * remainder;
        }
    }

    // Pairwise coordinate descent on weighted squared frequency error.
    // Each accepted transfer improves the objective and keeps all hard floors.
    // A fixed iteration budget bounds request cost and keeps results reproducible.
    let mut transfers = 0;
    while transfers < transfer_budget {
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
        for (from, &group) in groups
            .iter()
            .enumerate()
            .filter(|(i, _)| units[*i] > reserved[*i])
        {
            let available = units[from] - reserved[from];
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
        for &metric in rows[from] {
            residuals[metric] -= i64::from(amount) * remainder;
        }
        for &metric in rows[to] {
            residuals[metric] += i64::from(amount) * remainder;
        }
        transfers += 1;
    }
    let stop = if transfers == transfer_budget {
        FitStop::TransferBudget
    } else {
        FitStop::NoImprovingTransfer
    };
    Ok((
        units,
        FitDiagnostics {
            transfers,
            transfer_budget,
            stop,
        },
    ))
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
        let (units, diagnostics) =
            optimize(&rows, &[(half, 1), (half, 1)], &[0; 4], &[0], FULL_SHARE).unwrap();
        assert_eq!(units.iter().sum::<u32>(), FIT_UNITS);
        assert_eq!(units[3], FIT_UNITS / 2);
        assert!(units.iter().all(|&units| units > 0));
        assert_eq!(diagnostics.stop, FitStop::NoImprovingTransfer);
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
        let (weights, _) = optimize(
            &rows,
            &[(0, 1), (0, 1)],
            &[1, 2],
            &[0, 600_000, 0],
            FULL_SHARE,
        )
        .unwrap();
        assert_eq!(weights, [600_000, 400_000]);
    }

    #[test]
    fn a_large_pool_can_shift_mass_away_from_a_repeated_experience() {
        let distinct = 512;
        let mut rows: Vec<_> = (0..distinct).map(|metric| vec![metric]).collect();
        rows.extend(std::iter::repeat_n(vec![distinct], distinct));
        let mut groups = vec![0; distinct];
        groups.extend(std::iter::repeat_n(1, distinct));
        let mut targets = vec![(-(900_000 / distinct as i64) * FULL_SHARE as i64, 1); distinct];
        targets.push((-100_000 * FULL_SHARE as i64, 1));
        let (units, diagnostics) =
            optimize(&rows, &targets, &groups, &[0, 100_000], FULL_SHARE).unwrap();
        let repeated: u32 = units[distinct..].iter().sum();
        assert_eq!(units.iter().sum::<u32>(), FIT_UNITS);
        assert!(repeated >= 100_000);
        assert!(
            repeated <= 125_000,
            "repeated experience kept {repeated} units"
        );
        assert!(units.iter().all(|&units| units > 0));
        let error = |units: &[u32]| {
            let rare = units[..distinct]
                .iter()
                .map(|&units| (f64::from(units) / 1e6 - 0.9 / 512.0).powi(2))
                .sum::<f64>();
            let repeated = f64::from(units[distinct..].iter().sum::<u32>()) / 1e6;
            rare + (repeated - 0.1).powi(2)
        };
        let repeat = |units: &[u32]| {
            units[..distinct]
                .iter()
                .map(|&units| (f64::from(units) / 1e6).powi(2))
                .sum::<f64>()
                + (f64::from(units[distinct..].iter().sum::<u32>()) / 1e6).powi(2)
        };
        let uniform = vec![FIT_UNITS / 1024; 1024];
        assert!(error(&units) < error(&uniform) / 100.0);
        assert!(repeat(&units) < repeat(&uniform) / 10.0);
        assert!(diagnostics.transfers > 0);
    }

    #[test]
    fn a_spent_transfer_budget_is_reported_without_loosening_mass() {
        let (units, diagnostics) = optimize_batches(
            &[&[0], &[1], &[2]],
            &[
                (-200_000 * FULL_SHARE as i64, 1),
                (-300_000 * FULL_SHARE as i64, 1),
                (-500_000 * FULL_SHARE as i64, 1),
            ],
            &[0; 3],
            &[0],
            vec![1; 3],
            FULL_SHARE,
            1,
        )
        .unwrap();
        assert_eq!(units.iter().sum::<u32>(), FIT_UNITS);
        assert_eq!(
            diagnostics,
            FitDiagnostics {
                transfers: 1,
                transfer_budget: 1,
                stop: FitStop::TransferBudget
            }
        );
    }
}

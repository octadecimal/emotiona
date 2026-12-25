use std::collections::BTreeMap;

use crate::model::*;

pub type Windows = Vec<BTreeMap<[u8; ROWS], u128>>;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Distribution {
    pub masses: Masses,
    pub multiple_lines: u128,
    pub draws: u128,
}

impl Distribution {
    pub fn record(&mut self, (award, lines): (u128, usize), mass: u128) -> Result<()> {
        insert(&mut self.masses, award, mass)?;
        self.draws = add(self.draws, mass)?;
        if lines > 1 {
            self.multiple_lines = add(self.multiple_lines, mass)?;
        }
        Ok(())
    }

    pub fn moment(&self) -> Result<u128> {
        self.masses
            .iter()
            .try_fold(0, |sum, (&award, &mass)| add(sum, mul(award, mass)?))
    }
}

// The oracle reads every raw stop tuple and scores directly from strips.
pub fn brute(model: &Model) -> Result<Distribution> {
    let mut distribution = Distribution::default();
    let mut stops = [0; COLS];
    loop {
        let at = |col: usize, row| {
            let strip = &model.strips[col];
            strip[(stops[col] + row) % strip.len()]
        };
        let mut paying = 0;
        let mut total = 0;
        match &model.rules {
            Rules::Any => {
                for (id, tiers) in model.tiers.iter().enumerate() {
                    let count: usize = (0..model.width())
                        .map(|reel| {
                            (0..model.rows)
                                .filter(|&row| at(reel, row) as usize == id)
                                .count()
                        })
                        .sum();
                    for &(threshold, award) in tiers.iter().rev() {
                        if count >= threshold {
                            total = add(total, award)?;
                            break;
                        }
                    }
                }
            }
            Rules::Lines(direction, paths) => {
                for path in paths {
                    let edge = |reversed| {
                        let width = model.width();
                        let column = |index| if reversed { width - 1 - index } else { index };
                        let first = column(0);
                        let symbol = at(first, path[first]);
                        let mut matching = 0;
                        for index in 0..width {
                            let col = column(index);
                            if at(col, path[col]) != symbol {
                                break;
                            }
                            matching += 1;
                        }
                        model.tiers[symbol as usize]
                            .iter()
                            .rev()
                            .find(|&&(count, _)| count <= matching)
                            .map(|&(_, award)| (matching, award))
                    };
                    let winning = match direction {
                        Direction::Left => edge(false),
                        Direction::Right => edge(true),
                        Direction::Both => {
                            let left = edge(false);
                            let right = edge(true);
                            left.max(right)
                        }
                    };
                    if let Some((_, award)) = winning {
                        paying += 1;
                        total = add(total, award)?;
                    }
                }
            }
        }
        distribution.record((total, paying), 1)?;

        let mut advanced = false;
        for (stop, strip) in stops.iter_mut().zip(&model.strips) {
            *stop += 1;
            if *stop < strip.len() {
                advanced = true;
                break;
            }
            *stop = 0;
        }
        if !advanced {
            return Ok(distribution);
        }
    }
}

pub fn windows(model: &Model) -> Result<Windows> {
    model
        .strips
        .iter()
        .enumerate()
        .map(|(reel, strip)| {
            let mut windows = BTreeMap::new();
            for stop in 0..strip.len() {
                insert(&mut windows, model.window(reel, stop), 1)?;
            }
            Ok(windows)
        })
        .collect()
}

pub fn grouped(scorer: &Scorer<'_>, windows: &Windows) -> Result<Distribution> {
    fn visit(
        scorer: &Scorer<'_>,
        reels: &[BTreeMap<[u8; ROWS], u128>],
        grid: &mut Grid,
        mass: u128,
        distribution: &mut Distribution,
    ) -> Result<()> {
        if let [reel, rest @ ..] = reels {
            let column = scorer.model.width() - reels.len();
            for (&window, &multiplicity) in reel {
                grid[column] = window;
                visit(scorer, rest, grid, mul(mass, multiplicity)?, distribution)?;
            }
            Ok(())
        } else {
            distribution.record(scorer.total(grid)?, mass)
        }
    }
    let mut distribution = Distribution::default();
    visit(
        scorer,
        windows,
        &mut [[0; ROWS]; COLS],
        1,
        &mut distribution,
    )?;
    Ok(distribution)
}

fn reel_counts(
    windows: &BTreeMap<[u8; ROWS], u128>,
    rows: usize,
) -> Result<BTreeMap<Counts, u128>> {
    let mut counts = BTreeMap::new();
    for (window, &mass) in windows {
        let mut count = [0; SYMBOLS];
        for &symbol in &window[..rows] {
            count[symbol as usize] += 1;
        }
        insert(&mut counts, count, mass)?;
    }
    Ok(counts)
}

pub fn convolved(scorer: &Scorer<'_>, windows: &Windows) -> Result<(Distribution, Vec<usize>)> {
    let mut states = BTreeMap::from([([0; SYMBOLS], 1)]);
    let mut sizes = Vec::with_capacity(scorer.model.width());
    for reel in windows {
        let counts = reel_counts(reel, scorer.model.rows)?;
        let mut next = BTreeMap::new();
        for (prefix, &left) in &states {
            for (reel, &right) in &counts {
                let sum = std::array::from_fn(|symbol| prefix[symbol] + reel[symbol]);
                insert(&mut next, sum, mul(left, right)?)?;
            }
        }
        sizes.push(next.len());
        states = next;
    }
    let mut distribution = Distribution::default();
    for (counts, mass) in states {
        distribution.record((scorer.count_award(&counts)?, 0), mass)?;
    }
    Ok((distribution, sizes))
}

fn line_mass(
    frequencies: &[[u128; SYMBOLS]; COLS],
    width: usize,
    left: Option<(usize, usize)>,
    right: Option<(usize, usize)>,
) -> Result<u128> {
    let mut allowed = [u16::MAX; COLS];
    if let Some((symbol, count)) = left {
        let bit = 1 << symbol;
        for mask in &mut allowed[..count] {
            *mask &= bit;
        }
        if count < width {
            allowed[count] &= !bit;
        }
    }
    if let Some((symbol, count)) = right {
        let bit = 1 << symbol;
        for mask in &mut allowed[width - count..width] {
            *mask &= bit;
        }
        if count < width {
            allowed[width - count - 1] &= !bit;
        }
    }
    frequencies[..width]
        .iter()
        .zip(allowed)
        .try_fold(1, |mass, (freq, mask)| {
            let matching = freq
                .iter()
                .enumerate()
                .try_fold(0, |sum, (symbol, &count)| {
                    if mask & (1 << symbol) != 0 {
                        add(sum, count)
                    } else {
                        Ok(sum)
                    }
                })?;
            mul(mass, matching)
        })
}

fn line_moment(scorer: &Scorer<'_>, direction: Direction) -> Result<u128> {
    let model = scorer.model;
    let width = model.width();
    let mut frequencies = [[0; SYMBOLS]; COLS];
    for (frequency, strip) in frequencies.iter_mut().zip(&model.strips) {
        for &symbol in strip {
            frequency[symbol as usize] = add(frequency[symbol as usize], 1)?;
        }
    }

    let mut total = 0;
    for symbol in 0..model.tiers.len() {
        // A full-width run is one event even when both ends are eligible.
        let full = line_mass(&frequencies, width, Some((symbol, width)), None)?;
        total = add(total, mul(full, scorer.award(symbol, width))?)?;
        for count in 1..width {
            let left = scorer.award(symbol, count);
            let (prefix, suffix) = (Some((symbol, count)), Some((symbol, count)));
            match direction {
                Direction::Left => {
                    total = add(
                        total,
                        mul(line_mass(&frequencies, width, prefix, None)?, left)?,
                    )?;
                }
                Direction::Right => {
                    total = add(
                        total,
                        mul(line_mass(&frequencies, width, None, suffix)?, left)?,
                    )?;
                }
                Direction::Both => {
                    for other in 0..model.tiers.len() {
                        for end in 1..width {
                            let right = scorer.award(other, end);
                            if left == 0 && right == 0 {
                                continue;
                            }
                            let award = if right > 0 && (left == 0 || (end, right) > (count, left))
                            {
                                right
                            } else {
                                left
                            };
                            let mass = line_mass(&frequencies, width, prefix, Some((other, end)))?;
                            total = add(total, mul(mass, award)?)?;
                        }
                    }
                }
            }
        }
    }
    mul(total, model.stakes())
}

fn any_moment(scorer: &Scorer<'_>, windows: &Windows) -> Result<u128> {
    let mut total = 0;
    let model = scorer.model;
    for (symbol, tiers) in model.tiers.iter().enumerate() {
        if tiers.is_empty() {
            continue;
        }
        let mut counts = [0; CELLS + 1];
        counts[0] = 1;
        let mut seen_cells = 0;
        for reel in windows {
            let mut frequency = [0; ROWS + 1];
            for (window, &mass) in reel {
                let count = window[..model.rows]
                    .iter()
                    .filter(|&&cell| cell as usize == symbol)
                    .count();
                frequency[count] = add(frequency[count], mass)?;
            }
            let mut next = [0; CELLS + 1];
            for (prefix, &left) in counts[..=seen_cells].iter().enumerate() {
                for (local, &right) in frequency[..=model.rows].iter().enumerate() {
                    next[prefix + local] = add(next[prefix + local], mul(left, right)?)?;
                }
            }
            counts = next;
            seen_cells += model.rows;
        }
        for (count, &mass) in counts[..=seen_cells].iter().enumerate() {
            total = add(total, mul(mass, scorer.award(symbol, count))?)?;
        }
    }
    Ok(total)
}

pub fn marginal(scorer: &Scorer<'_>, windows: &Windows) -> Result<u128> {
    match scorer.model.rules {
        Rules::Any => any_moment(scorer, windows),
        Rules::Lines(direction, _) => line_moment(scorer, direction),
    }
}

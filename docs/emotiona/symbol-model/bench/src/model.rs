use std::collections::BTreeSet;

pub const SAMPLES: u32 = 100_000;
pub const SEARCH_SAMPLES: u32 = 25_000;
pub const BUDGET: u32 = 500_000;
pub const POOL: u32 = 100_000;
pub const MAX_POOL: u32 = 500_000;
pub const SEED: u32 = 1_000_000;
pub const FINALISTS: usize = 3;
pub const MAX_EXACT_STATES: u64 = 250_000;
pub const MAX_EXACT_WORK: u64 = 20_000_000;
pub const MAX_MARGINAL_WORK: u64 = 4_096;
pub const MAX_BITS: u32 = 768;
pub const MAX_KEYS: u64 = 1_024;
pub const MAX_WORK: u64 = 2_000_000_000;
pub const MAX_CELLS: usize = 40;
pub const MAX_SYMBOLS: usize = 16;
pub const MAX_RETRY: u32 = 8;
pub const MAX_WEIGHT: u32 = 10_000;
pub const MAX_LINES: usize = 64;
pub const MAX_AWARD: u64 = 100_000_000;
pub const MAX_REPAIR_PASSES: usize = 8;
pub const REQUEST_BYTES: u64 = 64 * 1024;
pub const RESPONSE_BYTES: u64 = 8 * 1024 * 1024;
pub const BUNDLE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Clone, Debug)]
pub enum Rules {
    Any,
    Both(Vec<Vec<usize>>),
}

#[derive(Clone, Debug)]
pub struct Model {
    pub cols: usize,
    pub rows: usize,
    pub weights: Vec<u32>,
    pub tiers: Vec<Vec<(usize, u64)>>,
    pub rules: Rules,
}

#[derive(Clone, Copy, Debug)]
pub enum ExactMethod {
    Grids,
    Counts,
}

#[derive(Debug)]
pub struct Bounds {
    pub key_slots: u64,
    pub exact_states: u64,
    pub exact_work: u64,
    pub exact_method: Option<ExactMethod>,
    pub marginal_work: u64,
    pub exact_bits: u32,
    pub draw_work: u64,
    pub request_bytes: u64,
    pub response_bytes: u64,
    pub bundle_bytes: u64,
}

pub fn gcd(mut left: u64, mut right: u64) -> u64 {
    while right != 0 {
        (left, right) = (right, left % right);
    }
    left
}

pub fn binomial(n: usize, k: usize) -> u64 {
    let k = k.min(n - k);
    (1..=k).fold(1, |result, i| result * (n + 1 - i) as u64 / i as u64)
}

pub fn base64_bytes(bytes: u64) -> u64 {
    bytes.div_ceil(3) * 4
}

impl Model {
    pub fn cells(&self) -> usize {
        self.cols * self.rows
    }

    pub fn stakes(&self) -> u64 {
        match &self.rules {
            Rules::Any => 1,
            Rules::Both(lines) => lines.len() as u64,
        }
    }

    pub fn key(&self, award: u64) -> (u64, u16) {
        let stake = 100 * self.stakes();
        let divisor = gcd(award, stake);
        (award / divisor, (stake / divisor) as u16)
    }

    pub fn preflight(&self, seed: u32, budget: u32, pool: u32) -> Result<Bounds, &'static str> {
        let cells = self
            .cols
            .checked_mul(self.rows)
            .ok_or("dimension overflow")?;
        if !(1..=8).contains(&self.cols)
            || !(1..=8).contains(&self.rows)
            || !(3..=MAX_CELLS).contains(&cells)
        {
            return Err("dimension limit");
        }
        let symbols = self.weights.len();
        if !(2..=MAX_SYMBOLS).contains(&symbols)
            || self.tiers.len() != symbols
            || self
                .weights
                .iter()
                .any(|weight| !(1..=MAX_WEIGHT).contains(weight))
        {
            return Err("symbol or weight limit");
        }
        if budget > BUDGET
            || !(1..=MAX_POOL).contains(&pool)
            || seed.checked_add(budget.saturating_sub(1)).is_none()
        {
            return Err("seed, budget or pool limit");
        }
        let (max_count, lines) = match &self.rules {
            Rules::Any => (cells, 0),
            Rules::Both(paths) => {
                if self.cols < 3 || !(1..=MAX_LINES).contains(&paths.len()) {
                    return Err("line limit");
                }
                let mut seen = BTreeSet::new();
                for path in paths {
                    if path.len() != self.cols
                        || path
                            .iter()
                            .enumerate()
                            .any(|(col, &cell)| cell >= cells || cell % self.cols != col)
                        || !seen.insert(path)
                    {
                        return Err("invalid or duplicate path");
                    }
                }
                (self.cols, paths.len())
            }
        };
        let mut lattice = 0;
        let mut peak_award = 0;
        let mut awards = 0;
        for tiers in &self.tiers {
            let mut previous = (2, 0);
            for &(count, award) in tiers {
                if count <= previous.0
                    || count > max_count
                    || award == 0
                    || award < previous.1
                    || award > MAX_AWARD
                {
                    return Err("invalid tier");
                }
                previous = (count, award);
                lattice = gcd(lattice, award);
                peak_award = peak_award.max(award);
                awards += 1;
            }
        }
        if lattice == 0 {
            return Err("missing tiers");
        }

        // Positive awards are multiples of the lattice. Any Pays cannot use
        // more cells than the grid contains, even when many symbols have tiers.
        let peak_lattice = if lines == 0 {
            let per_cell = self
                .tiers
                .iter()
                .flatten()
                .map(|&(count, award)| (award / lattice).div_ceil(count as u64))
                .max()
                .unwrap_or_default();
            per_cell.checked_mul(cells as u64)
        } else {
            (peak_award / lattice).checked_mul(lines as u64)
        }
        .ok_or("key bound overflow")?;
        let key_slots = peak_lattice.checked_add(1).ok_or("key bound overflow")?;
        if key_slots > MAX_KEYS {
            return Err("distinct key limit");
        }

        // Include the maximum one-weight proposal and the numerator of an
        // award moment; the next power of two is a conservative bound.
        let weight_sum = self.weights.iter().sum::<u32>();
        let max_increase = self
            .weights
            .iter()
            .map(|&weight| (MAX_WEIGHT - weight).min(weight.div_ceil(10)))
            .max()
            .unwrap_or_default();
        let weight_bits = (weight_sum + max_increase).ilog2() + 1;
        let amount_bits = (peak_lattice * lattice).ilog2() + 1;
        let exact_bits = weight_bits * cells as u32 + amount_bits;
        if exact_bits > MAX_BITS {
            return Err("exact bit limit");
        }

        let evaluation = if lines == 0 {
            cells as u64 + symbols as u64
        } else {
            2 * lines as u64 * self.cols as u64
        };
        let (exact_states, exact_work, method) = if lines == 0 {
            let states = binomial(cells + symbols - 1, symbols - 1);
            (states, states * symbols as u64, ExactMethod::Counts)
        } else {
            let states = (symbols as u64).saturating_pow(cells as u32);
            (
                states,
                states.saturating_mul(evaluation + cells as u64),
                ExactMethod::Grids,
            )
        };
        let exact_method =
            (exact_states <= MAX_EXACT_STATES && exact_work <= MAX_EXACT_WORK).then_some(method);
        let marginal_work = if lines == 0 {
            (cells + 1) as u64 * symbols as u64
        } else {
            // Each pair of partial edge lengths has at most this many states.
            (symbols + symbols * symbols * self.cols * (self.cols - 1) / 2) as u64
        };
        if marginal_work > MAX_MARGINAL_WORK {
            return Err("marginal work limit");
        }

        let all_samples = u64::from(budget)
            + u64::from(SAMPLES) * (1 + FINALISTS as u64)
            + u64::from(SEARCH_SAMPLES) * (1 + 2 * symbols as u64);
        // Logical work units: one per path comparison or Any Pays cell/symbol,
        // one per binary ticket lookup comparison, and one per maximum hash attempt.
        let sampling = cells as u64 * u64::from(MAX_RETRY + symbols.ilog2() + 1);
        let repair = MAX_REPAIR_PASSES as u64 * key_slots * key_slots;
        let draw_work = all_samples
            .checked_mul(sampling + evaluation)
            .and_then(|work| work.checked_add(repair))
            .ok_or("operation work overflow")?;
        if draw_work > MAX_WORK {
            return Err("operation work limit");
        }

        // Sizing envelope for compact traces and ordered IDs plus worst-case
        // decimal/object framing for explicit quotas and all v2 key metadata.
        let model_bytes = 256 + awards * 24 + lines as u64 * self.cols as u64 * 4;
        let request_bytes = model_bytes + key_slots * 40;
        let response_bytes = 512
            + model_bytes
            + key_slots * 256
            + base64_bytes(u64::from(budget) * 2)
            + base64_bytes(u64::from(pool) * 4);
        let bundle_bytes = response_bytes + u64::from(pool) * 11;
        if request_bytes > REQUEST_BYTES
            || response_bytes > RESPONSE_BYTES
            || bundle_bytes > BUNDLE_BYTES
        {
            return Err("encoded byte limit");
        }
        Ok(Bounds {
            key_slots,
            exact_states,
            exact_work,
            exact_method,
            marginal_work,
            exact_bits,
            draw_work,
            request_bytes,
            response_bytes,
            bundle_bytes,
        })
    }
}

pub struct Evaluator<'a> {
    model: &'a Model,
    lookup: [[u64; MAX_CELLS + 1]; MAX_SYMBOLS],
}

pub fn winner(left: (usize, u64), right: (usize, u64)) -> u64 {
    match (left.1, right.1) {
        (_, 0) => left.1,
        (0, _) => right.1,
        _ => left.max(right).1,
    }
}

impl<'a> Evaluator<'a> {
    pub fn new(model: &'a Model) -> Self {
        let mut lookup = [[0; MAX_CELLS + 1]; MAX_SYMBOLS];
        for (symbol, tiers) in model.tiers.iter().enumerate() {
            for &(count, value) in tiers {
                lookup[symbol][count..].fill(value);
            }
        }
        Self { model, lookup }
    }

    pub fn award(&self, symbol: usize, count: usize) -> u64 {
        self.lookup[symbol][count]
    }

    pub fn evaluate(&self, grid: &[usize]) -> u64 {
        match &self.model.rules {
            Rules::Any => {
                let mut counts = [0; MAX_SYMBOLS];
                for &symbol in grid {
                    counts[symbol] += 1;
                }
                counts
                    .iter()
                    .take(self.model.weights.len())
                    .enumerate()
                    .map(|(symbol, &count)| self.award(symbol, count))
                    .sum()
            }
            Rules::Both(paths) => paths
                .iter()
                .map(|path| {
                    let left = grid[path[0]];
                    let left_count = path.iter().take_while(|&&cell| grid[cell] == left).count();
                    if left_count == path.len() {
                        return self.award(left, left_count);
                    }
                    let right = grid[*path.last().unwrap()];
                    let right_count = path
                        .iter()
                        .rev()
                        .take_while(|&&cell| grid[cell] == right)
                        .count();
                    winner(
                        (left_count, self.award(left, left_count)),
                        (right_count, self.award(right, right_count)),
                    )
                })
                .sum(),
        }
    }
}

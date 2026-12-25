use std::{cmp::Ordering, collections::BTreeSet, fmt, num::NonZeroU64};

use super::stream::ATTEMPTS;

pub const MAX_BUDGET: u32 = 500_000;
pub const MAX_POOL: u32 = 500_000;
pub(crate) const MAX_CELLS: usize = 40;
pub(crate) const MAX_SYMBOLS: usize = 16;
const MAX_WEIGHT: u32 = 10_000;
const MAX_AWARD: u32 = 100_000_000;
pub(crate) const MAX_KEYS: u64 = 1_024;
const MAX_EXACT_STATES: u64 = 250_000;
const MAX_EXACT_WORK: u64 = 20_000_000;
pub(super) const MAX_MOMENT_BITS: u64 = 768;
const MAX_MARGINAL_WORK: u64 = 4_096;
const MAX_WORK: u64 = 2_000_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Left,
    Right,
    Both,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rules {
    Any,
    Lines {
        direction: Direction,
        /// One zero-based row per column, stored from left to right.
        paths: Vec<Vec<usize>>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tier {
    pub count: usize,
    /// Hundredths of one stake.
    pub award: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Symbol {
    pub id: String,
    pub name: String,
    pub art: String,
    pub weight: u32,
    pub tiers: Vec<Tier>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    pub columns: usize,
    pub rows: usize,
    pub symbols: Vec<Symbol>,
    pub rules: Rules,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExactMethod {
    JointGrids,
    MultinomialCounts,
}

/// Reservations and algorithm selection applied before any draw or forecast.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Admission {
    pub key_slots: usize,
    /// Full grid or count-vector states, saturated at u64::MAX.
    pub exact_states: u64,
    /// Enumeration work units, saturated at u64::MAX.
    pub exact_work: u64,
    pub exact_method: Option<ExactMethod>,
    pub marginal_work: u64,
    pub exact_bits: u64,
    pub draw_work: u64,
    pub request_bytes: u64,
    pub response_bytes: u64,
    pub bundle_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    InvalidModel {
        path: String,
        message: &'static str,
    },
    Limit {
        path: &'static str,
        bound: &'static str,
        required: u64,
        maximum: u64,
        repair: &'static str,
    },
    EmptyPool,
    SeedRangeOverflow,
    InvalidGrid,
    RetryExhausted,
    Arithmetic,
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidModel { path, message } => write!(formatter, "{path} {message}"),
            Self::Limit {
                path,
                bound,
                required,
                maximum,
                repair,
            } => {
                write!(
                    formatter,
                    "{path} requires {required} {bound} (limit {maximum}). {repair}"
                )
            }
            Self::EmptyPool => formatter.write_str("Choose a pool size of at least one."),
            Self::SeedRangeOverflow => formatter.write_str("Keep the final draw seed within u32."),
            Self::InvalidGrid => formatter.write_str("Supply one valid symbol index per cell."),
            Self::RetryExhausted => formatter.write_str("All eight weighted draw attempts failed."),
            Self::Arithmetic => {
                formatter.write_str("The forecast failed its exact arithmetic checks.")
            }
        }
    }
}

impl std::error::Error for Error {}

/// A reduced, nonnegative return in stakes, ordered by its exact value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PayoutKey {
    numerator: u64,
    denominator: NonZeroU64,
}

impl PayoutKey {
    pub const ZERO: Self = Self {
        numerator: 0,
        denominator: NonZeroU64::MIN,
    };

    pub fn new(numerator: u64, denominator: NonZeroU64) -> Self {
        let factor = gcd(numerator, denominator.get());
        Self {
            numerator: numerator / factor,
            denominator: NonZeroU64::new(denominator.get() / factor).unwrap(),
        }
    }

    pub fn numerator(self) -> u64 {
        self.numerator
    }

    pub fn denominator(self) -> u64 {
        self.denominator.get()
    }
}

impl Ord for PayoutKey {
    fn cmp(&self, other: &Self) -> Ordering {
        (u128::from(self.numerator) * u128::from(other.denominator()))
            .cmp(&(u128::from(other.numerator) * u128::from(self.denominator())))
    }
}

impl PartialOrd for PayoutKey {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Display for PayoutKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}/{}", self.numerator, self.denominator)
    }
}

pub(super) fn gcd(mut left: u64, mut right: u64) -> u64 {
    while right != 0 {
        (left, right) = (right, left % right);
    }
    left
}

// n <= 55 for admitted grids. Even the intermediate multiplication fits u64.
pub(crate) fn binomial(n: usize, k: usize) -> u64 {
    let k = k.min(n - k);
    (1..=k).fold(1, |result, i| result * (n + 1 - i) as u64 / i as u64)
}

pub(crate) fn invalid(path: impl Into<String>, message: &'static str) -> Error {
    Error::InvalidModel {
        path: path.into(),
        message,
    }
}

pub(crate) fn limit(
    path: &'static str,
    bound: &'static str,
    required: u64,
    maximum: u64,
    repair: &'static str,
) -> Result<(), Error> {
    if required > maximum {
        return Err(Error::Limit {
            path,
            bound,
            required,
            maximum,
            repair,
        });
    }
    Ok(())
}

fn stable_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    (1..=32).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

/// Canonical model with compiled tier lookups, overlapping row-major paths,
/// and the revision's deterministic work limits.
#[derive(Debug, Clone)]
pub struct ValidatedModel {
    model: Model,
    cells: usize,
    award_increment: u64,
    max_award: u64,
    tier_total: u64,
    forecast_admission: Admission,
    pub(super) endpoints: Vec<u32>,
    pub(super) paths: Vec<Vec<usize>>,
    pub(super) tiers: [[Option<Tier>; MAX_CELLS + 1]; MAX_SYMBOLS],
    pub(super) loss_possible: bool,
}

pub(crate) struct GridSymbol<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub art: &'a str,
    pub tiers: &'a [Tier],
    pub weight: Option<u32>,
}

pub(crate) struct CompiledGrid {
    pub cells: usize,
    pub paths: Vec<Vec<usize>>,
    pub tiers: [[Option<Tier>; MAX_CELLS + 1]; MAX_SYMBOLS],
    pub award_increment: u64,
    pub max_tier_award: u32,
    pub tier_total: u64,
}

pub(crate) fn compile_grid<'a>(
    columns: usize,
    rows: usize,
    rules: &Rules,
    symbols: impl ExactSizeIterator<Item = GridSymbol<'a>>,
) -> Result<CompiledGrid, Error> {
    let cells = columns.checked_mul(rows).ok_or_else(|| {
        invalid(
            "/columns",
            "Grid dimensions overflow. Choose dimensions from 1 through 8.",
        )
    })?;
    for (dimension, size) in [("/columns", columns), ("/rows", rows)] {
        if !(1..=8).contains(&size) {
            return Err(invalid(dimension, "Choose a dimension from 1 through 8."));
        }
    }
    if !(3..=MAX_CELLS).contains(&cells) {
        return Err(invalid("/rows", "Choose a grid with 3 through 40 cells."));
    }
    if !(2..=MAX_SYMBOLS).contains(&symbols.len()) {
        return Err(invalid("/symbols", "Choose 2 through 16 symbols."));
    }

    let max_count = match rules {
        Rules::Any => cells,
        Rules::Lines { paths, .. } => {
            if columns < 3 {
                return Err(invalid(
                    "/columns",
                    "Lines requires at least three columns.",
                ));
            }
            if !(1..=64).contains(&paths.len()) {
                return Err(invalid("/rules/paths", "Use 1 through 64 paths."));
            }
            let mut seen = BTreeSet::new();
            for (index, path) in paths.iter().enumerate() {
                if path.len() != columns {
                    return Err(invalid(
                        format!("/rules/paths/{index}"),
                        "Use one row per column.",
                    ));
                }
                for (column, &row) in path.iter().enumerate() {
                    if row >= rows {
                        return Err(invalid(
                            format!("/rules/paths/{index}/{column}"),
                            "Choose a row inside the grid.",
                        ));
                    }
                }
                if !seen.insert(path) {
                    return Err(invalid(
                        format!("/rules/paths/{index}"),
                        "Remove the duplicate path.",
                    ));
                }
            }
            columns
        }
    };

    let mut ids = BTreeSet::new();
    let mut names = BTreeSet::new();
    let mut award_increment = 0;
    let mut max_tier_award = 0;
    let mut tier_total = 0;
    let mut symbol_tiers = Vec::with_capacity(symbols.len());
    for (index, symbol) in symbols.enumerate() {
        if !stable_id(symbol.id) || !ids.insert(symbol.id) {
            return Err(invalid(
                format!("/symbols/{index}/id"),
                "Use a unique 1–32 character ASCII ID.",
            ));
        }
        if symbol.name.is_empty()
            || symbol.name.trim() != symbol.name
            || symbol.name.chars().count() > 64
            || !names.insert(symbol.name)
        {
            return Err(invalid(
                format!("/symbols/{index}/name"),
                "Use a unique trimmed name of 1–64 characters.",
            ));
        }
        if !stable_id(symbol.art) {
            return Err(invalid(
                format!("/symbols/{index}/art"),
                "Use a local artwork ID.",
            ));
        }
        if symbol
            .weight
            .is_some_and(|weight| !(1..=MAX_WEIGHT).contains(&weight))
        {
            return Err(invalid(
                format!("/symbols/{index}/weight"),
                "Use an integer weight from 1 through 10,000.",
            ));
        }
        let mut previous = Tier { count: 2, award: 0 };
        for (tier_index, &tier) in symbol.tiers.iter().enumerate() {
            if tier.count <= previous.count || tier.count > max_count {
                return Err(invalid(
                    format!("/symbols/{index}/tiers/{tier_index}/count"),
                    "Use an increasing match count within the grid or path.",
                ));
            }
            if !(1..=MAX_AWARD).contains(&tier.award) || tier.award < previous.award {
                return Err(invalid(
                    format!("/symbols/{index}/tiers/{tier_index}/award"),
                    "Use positive, nondecreasing hundredths through 100,000,000.",
                ));
            }
            previous = tier;
            award_increment = gcd(award_increment, u64::from(tier.award));
            max_tier_award = max_tier_award.max(tier.award);
            tier_total += 1;
        }
        symbol_tiers.push((symbol.id, symbol.tiers));
    }
    if award_increment == 0 {
        return Err(invalid("/symbols", "Enable at least one paying tier."));
    }

    let paths = match rules {
        Rules::Any => Vec::new(),
        Rules::Lines { paths, .. } => paths
            .iter()
            .map(|path| {
                path.iter()
                    .enumerate()
                    .map(|(column, row)| row * columns + column)
                    .collect()
            })
            .collect(),
    };
    symbol_tiers.sort_unstable_by_key(|&(id, _)| id);
    let mut tiers = [[None; MAX_CELLS + 1]; MAX_SYMBOLS];
    for ((_, symbol_tiers), table) in symbol_tiers.into_iter().zip(&mut tiers) {
        for &tier in symbol_tiers {
            table[tier.count..].fill(Some(tier));
        }
    }

    Ok(CompiledGrid {
        cells,
        paths,
        tiers,
        award_increment,
        max_tier_award,
        tier_total,
    })
}

impl ValidatedModel {
    pub fn new(mut model: Model) -> Result<Self, Error> {
        let CompiledGrid {
            cells,
            paths,
            tiers,
            award_increment,
            max_tier_award,
            tier_total,
        } = compile_grid(
            model.columns,
            model.rows,
            &model.rules,
            model.symbols.iter().map(|symbol| GridSymbol {
                id: &symbol.id,
                name: &symbol.name,
                art: &symbol.art,
                tiers: &symbol.tiers,
                weight: Some(symbol.weight),
            }),
        )?;
        model.symbols.sort_unstable_by(|a, b| a.id.cmp(&b.id));
        let (max_award, loss_possible) = match &model.rules {
            Rules::Any => {
                let per_cell = model
                    .symbols
                    .iter()
                    .flat_map(|symbol| &symbol.tiers)
                    .map(|tier| {
                        (u64::from(tier.award) / award_increment).div_ceil(tier.count as u64)
                    })
                    .max()
                    .unwrap();
                let losing_capacity: usize = model
                    .symbols
                    .iter()
                    .map(|symbol| symbol.tiers.first().map_or(cells, |tier| tier.count - 1))
                    .sum();
                (
                    cells as u64 * per_cell * award_increment,
                    losing_capacity >= cells,
                )
            }
            Rules::Lines { paths, .. } => {
                // Alternating symbols by column gives a losing grid for all paths.
                (u64::from(max_tier_award) * paths.len() as u64, true)
            }
        };

        let mut weight_sum = 0;
        let endpoints = model
            .symbols
            .iter()
            .map(|symbol| {
                weight_sum += symbol.weight;
                weight_sum
            })
            .collect();
        let forecast_admission = preflight(
            &model,
            max_award / award_increment,
            max_award,
            tier_total,
            0,
            0,
            0,
        )?;
        Ok(Self {
            model,
            cells,
            award_increment,
            max_award,
            tier_total,
            forecast_admission,
            endpoints,
            paths,
            tiers,
            loss_possible,
        })
    }

    /// Symbols are in ascending ASCII ID order. Path order matches the input.
    pub fn model(&self) -> &Model {
        &self.model
    }

    /// The index used by grids and weight variants.
    pub fn symbol_index(&self, id: &str) -> Option<u8> {
        self.model
            .symbols
            .binary_search_by(|symbol| symbol.id.as_str().cmp(id))
            .ok()
            .map(|index| index as u8)
    }

    pub fn cells(&self) -> usize {
        self.cells
    }

    pub fn stakes(&self) -> usize {
        self.paths.len().max(1)
    }

    pub fn weight_sum(&self) -> u32 {
        *self.endpoints.last().unwrap()
    }

    pub fn forecast_admission(&self) -> Admission {
        self.forecast_admission
    }

    pub fn admit(&self, seed: u32, budget: u32, pool_size: u32) -> Result<Admission, Error> {
        if pool_size == 0 {
            return Err(Error::EmptyPool);
        }
        self.preflight(seed, budget, pool_size)
    }

    pub(super) fn preflight(
        &self,
        seed: u32,
        budget: u32,
        pool_size: u32,
    ) -> Result<Admission, Error> {
        preflight(
            &self.model,
            self.max_award / self.award_increment,
            self.max_award,
            self.tier_total,
            seed,
            budget,
            pool_size,
        )
    }

    /// Create and revalidate a weight variant in canonical symbol order.
    pub fn with_weights(&self, weights: &[u32]) -> Result<Self, Error> {
        if weights.len() != self.model.symbols.len() {
            return Err(invalid(
                "/symbols",
                "Supply one weight per canonical symbol.",
            ));
        }
        let mut model = self.model.clone();
        for (symbol, &weight) in model.symbols.iter_mut().zip(weights) {
            symbol.weight = weight;
        }
        Self::new(model)
    }

    /// Recover raw hundredths from a key in this model's award lattice.
    /// Reachability is given by the forecast's support.
    pub fn raw_award(&self, key: PayoutKey) -> Option<u64> {
        let scaled = u128::from(key.numerator()) * (100 * self.stakes()) as u128;
        let denominator = u128::from(key.denominator());
        if !scaled.is_multiple_of(denominator) {
            return None;
        }
        let amount = u64::try_from(scaled / denominator).ok()?;
        (amount <= self.max_award && amount.is_multiple_of(self.award_increment)).then_some(amount)
    }
}

fn preflight(
    model: &Model,
    peak_lattice: u64,
    max_award: u64,
    tier_total: u64,
    seed: u32,
    budget: u32,
    pool_size: u32,
) -> Result<Admission, Error> {
    // All inputs except the run parameters have passed geometry, tier and weight
    // validation. This makes the fixed-width bounds below safe.
    limit(
        "/budget",
        "draws",
        budget.into(),
        MAX_BUDGET.into(),
        "Reduce the draw budget.",
    )?;
    limit(
        "/poolSize",
        "retained seeds",
        pool_size.into(),
        MAX_POOL.into(),
        "Reduce the pool size.",
    )?;
    seed.checked_add(budget.saturating_sub(1))
        .ok_or(Error::SeedRangeOverflow)?;

    let symbols = model.symbols.len() as u64;
    let cols = model.columns as u64;
    let cells = (model.columns * model.rows) as u64;
    let lines = match &model.rules {
        Rules::Any => 0,
        Rules::Lines { paths, .. } => paths.len() as u64,
    };
    let key_slots = 1 + peak_lattice;
    limit(
        "/symbols",
        "return key slots",
        key_slots,
        MAX_KEYS,
        "Use a common award increment or fewer paths.",
    )?;

    let weight_sum: u32 = model.symbols.iter().map(|symbol| symbol.weight).sum();
    let increase = model
        .symbols
        .iter()
        .map(|symbol| symbol.weight.div_ceil(10).min(MAX_WEIGHT - symbol.weight))
        .max()
        .unwrap();
    let exact_bits =
        cells * u64::from((weight_sum + increase).ilog2() + 1) + u64::from(max_award.ilog2() + 1);
    limit(
        "/symbols",
        "exact arithmetic bits",
        exact_bits,
        MAX_MOMENT_BITS,
        "Reduce grid size, weights or awards.",
    )?;

    let (states, evaluation, exact_work, marginal_work, method) = if lines == 0 {
        let states = binomial((cells + symbols - 1) as usize, (symbols - 1) as usize);
        (
            states,
            cells + symbols,
            states * symbols,
            symbols * (cells + 1),
            ExactMethod::MultinomialCounts,
        )
    } else {
        let states = symbols.saturating_pow(cells as u32);
        let evaluation = 2 * lines * cols;
        (
            states,
            evaluation,
            states.saturating_mul(cells + evaluation),
            symbols + symbols * symbols * cols * (cols - 1) / 2,
            ExactMethod::JointGrids,
        )
    };
    limit(
        "/symbols",
        "marginal terms",
        marginal_work,
        MAX_MARGINAL_WORK,
        "Reduce symbol count or columns.",
    )?;
    let exact_method =
        (states <= MAX_EXACT_STATES && exact_work <= MAX_EXACT_WORK).then_some(method);

    let grids = u64::from(budget) + 400_000 + (1 + 2 * symbols) * 25_000;
    let draw_work = grids
        * (cells * u64::from(u32::from(ATTEMPTS) + symbols.ilog2() + 1) + evaluation)
        + 8 * key_slots.pow(2);
    limit(
        "/budget",
        "draw work units",
        draw_work,
        MAX_WORK,
        "Reduce budget, grid size, paths or symbols.",
    )?;

    let model_bytes = 256 + 24 * tier_total + 4 * lines * cols;
    let base64_bytes = |bytes: u64| 4 * bytes.div_ceil(3);
    let request_bytes = model_bytes + 40 * key_slots;
    let response_bytes = 512
        + model_bytes
        + 256 * key_slots
        + base64_bytes(2 * u64::from(budget))
        + base64_bytes(4 * u64::from(pool_size));
    let bundle_bytes = response_bytes + 11 * u64::from(pool_size);
    limit(
        "",
        "request bytes",
        request_bytes,
        64 * 1024,
        "Use fewer tiers or return keys.",
    )?;
    limit(
        "",
        "response bytes",
        response_bytes,
        8 * 1024 * 1024,
        "Reduce budget or pool size.",
    )?;
    limit(
        "",
        "bundle bytes",
        bundle_bytes,
        16 * 1024 * 1024,
        "Reduce budget or pool size.",
    )?;

    Ok(Admission {
        key_slots: key_slots as usize,
        exact_states: states,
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

use std::{collections::BTreeMap, fmt, num::NonZeroU64};

use crate::symbols::{
    self,
    evaluate::GridScorer,
    model::{GridSymbol, MAX_CELLS, MAX_SYMBOLS, compile_grid, invalid, limit},
};

use super::{Award, Domain, Rules, Tier, Win, sample_index};

pub(super) const MAX_REELS: usize = 8;
pub(super) const MAX_ROWS: usize = 8;
pub(super) const MAX_STOPS: usize = 256;
pub(super) type Window = [u8; MAX_ROWS];
pub(super) type Windows = Vec<BTreeMap<Window, u128>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Symbol {
    pub id: String,
    pub name: String,
    pub art: String,
    pub tiers: Vec<Tier>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    pub columns: usize,
    pub rows: usize,
    pub symbols: Vec<Symbol>,
    pub rules: Rules,
    /// One ordered strip per column. Indices refer to the ASCII-ID-sorted symbols.
    pub strips: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    Model(symbols::Error),
    SeedOutOfRange,
}

impl From<symbols::Error> for Error {
    fn from(error: symbols::Error) -> Self {
        Self::Model(error)
    }
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Model(error) => symbols::RunError::Model(error.clone()).code(),
            Self::SeedOutOfRange => "seed_out_of_range",
        }
    }

    /// Model errors are relative to the model, except run range and pool errors.
    pub fn path(&self) -> Option<&str> {
        match self {
            Self::Model(symbols::Error::InvalidModel { path, .. }) => Some(path),
            Self::Model(symbols::Error::Limit { path, .. }) => Some(path),
            Self::Model(symbols::Error::EmptyPool) => Some("/poolSize"),
            Self::Model(symbols::Error::SeedRangeOverflow) => Some("/budget"),
            Self::SeedOutOfRange => Some("/seed"),
            Self::Model(_) => None,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Model(symbols::Error::RetryExhausted) => {
                formatter.write_str("All eight reel draw attempts failed.")
            }
            Self::Model(error) => error.fmt(formatter),
            Self::SeedOutOfRange => {
                formatter.write_str("Choose a seed within the submitted draw range.")
            }
        }
    }
}

impl std::error::Error for Error {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detail<'a> {
    pub seed: u32,
    pub stops: Vec<u8>,
    /// Symbol IDs in row-major order.
    pub cells: Vec<&'a str>,
    pub wins: Vec<Win<'a>>,
    pub award: Award,
}

#[derive(Debug, Clone)]
pub struct ValidatedModel {
    model: Model,
    pub(super) tiers: [[Option<Tier>; MAX_CELLS + 1]; MAX_SYMBOLS],
    paths: Vec<Vec<usize>>,
    pub(super) windows: Windows,
    pub(super) frequencies: [[u128; MAX_SYMBOLS]; MAX_REELS],
    pub(super) denominator: u128,
    pub(super) key_slots: usize,
}

impl ValidatedModel {
    pub fn new(model: Model) -> Result<Self, Error> {
        if !(2..=MAX_SYMBOLS).contains(&model.symbols.len()) {
            return Err(invalid("/symbols", "Choose 2 through 16 symbols.").into());
        }
        if model
            .symbols
            .windows(2)
            .any(|pair| pair[0].id >= pair[1].id)
        {
            return Err(invalid("/symbols", "Use strictly ascending ASCII symbol IDs.").into());
        }
        // Common grid structure is compiled independently of either draw model.
        let compiled = compile_grid(
            model.columns,
            model.rows,
            &model.rules,
            model.symbols.iter().map(|symbol| GridSymbol {
                id: &symbol.id,
                name: &symbol.name,
                art: &symbol.art,
                tiers: &symbol.tiers,
                weight: None,
            }),
        )?;
        if model.strips.len() != model.columns {
            return Err(invalid("/strips", "Use one ordered strip per column.").into());
        }
        let max_award = match &model.rules {
            Rules::Lines { paths, .. } => u64::from(compiled.max_tier_award) * paths.len() as u64,
            Rules::Any => model
                .symbols
                .iter()
                .filter_map(|symbol| symbol.tiers.last())
                .map(|tier| u64::from(tier.award))
                .sum(),
        };
        let key_slots = 1 + max_award / compiled.award_increment;
        limit(
            "",
            "payout keys",
            key_slots,
            1024,
            "Increase the common award increment or reduce the total award bound.",
        )?;

        let mut denominator = 1u128;
        let mut frequencies = [[0; MAX_SYMBOLS]; MAX_REELS];
        let mut windows = Vec::with_capacity(model.columns);
        for (column, strip) in model.strips.iter().enumerate() {
            if !(model.rows..=MAX_STOPS).contains(&strip.len()) {
                return Err(invalid(
                    format!("/strips/{column}"),
                    "Use at least one stop per row and at most 256 stops.",
                )
                .into());
            }
            for (stop, &symbol) in strip.iter().enumerate() {
                if usize::from(symbol) >= model.symbols.len() {
                    return Err(invalid(
                        format!("/strips/{column}/{stop}"),
                        "Choose an existing symbol index.",
                    )
                    .into());
                }
                frequencies[column][usize::from(symbol)] += 1;
            }
            denominator = denominator
                .checked_mul(strip.len() as u128)
                .ok_or(symbols::Error::Arithmetic)?;
            let mut grouped = BTreeMap::new();
            for top in 0..strip.len() {
                let mut window = Window::default();
                for (row, symbol) in window[..model.rows].iter_mut().enumerate() {
                    *symbol = strip[(top + row) % strip.len()];
                }
                *grouped.entry(window).or_default() += 1;
            }
            windows.push(grouped);
        }
        denominator
            .checked_mul(u128::from(max_award))
            .ok_or(symbols::Error::Arithmetic)?;
        denominator
            .checked_mul(100 * compiled.paths.len().max(1) as u128)
            .ok_or(symbols::Error::Arithmetic)?;
        Ok(Self {
            model,
            tiers: compiled.tiers,
            paths: compiled.paths,
            windows,
            frequencies,
            denominator,
            key_slots: key_slots as usize,
        })
    }

    pub fn model(&self) -> &Model {
        &self.model
    }

    pub fn cells(&self) -> usize {
        self.model.rows * self.model.columns
    }

    pub fn stakes(&self) -> usize {
        self.paths.len().max(1)
    }

    pub fn symbol_index(&self, id: &str) -> Option<u8> {
        self.model
            .symbols
            .binary_search_by(|symbol| symbol.id.as_str().cmp(id))
            .ok()
            .map(|index| index as u8)
    }

    pub fn rearranged(&self, strips: Vec<Vec<u8>>) -> Result<Self, Error> {
        validate_rearrangement(&self.model.strips, &strips)?;
        Self::new(Model {
            strips,
            ..self.model.clone()
        })
    }

    pub fn evaluate_grid(&self, grid: &[u8]) -> Result<Award, Error> {
        if grid.len() != self.cells()
            || grid
                .iter()
                .any(|&symbol| usize::from(symbol) >= self.model.symbols.len())
        {
            return Err(symbols::Error::InvalidGrid.into());
        }
        Ok(Award::from_total(self.scorer().total(grid), self.stakes()))
    }

    pub fn inspect_seed(&self, seed: u32) -> Result<Detail<'_>, Error> {
        let mut grid = [0; MAX_CELLS];
        let stops = self.sample(Domain::Generation, seed.into(), &mut grid)?;
        let detail = self.scorer().detail(&grid[..self.cells()], seed, |symbol| {
            self.model.symbols[symbol].id.as_str()
        });
        Ok(Detail {
            seed,
            stops: stops[..self.model.columns].to_vec(),
            cells: detail.cells,
            wins: detail.wins,
            award: detail.award,
        })
    }

    pub(super) fn scorer(&self) -> GridScorer<'_> {
        GridScorer {
            columns: self.model.columns,
            symbol_count: self.model.symbols.len(),
            rules: &self.model.rules,
            paths: &self.paths,
            tiers: &self.tiers,
        }
    }

    pub(super) fn sample(
        &self,
        domain: Domain,
        counter: u64,
        grid: &mut [u8; MAX_CELLS],
    ) -> Result<[u8; MAX_REELS], Error> {
        let stops = self.stops(domain, counter)?;
        self.grid_at(&stops, grid);
        Ok(stops)
    }

    pub(super) fn stops(&self, domain: Domain, counter: u64) -> Result<[u8; MAX_REELS], Error> {
        let mut stops = [0; MAX_REELS];
        for (column, (stop, strip)) in stops.iter_mut().zip(&self.model.strips).enumerate() {
            let bound = NonZeroU64::new(strip.len() as u64).unwrap();
            *stop = sample_index(domain, counter, column as u32, bound)? as u8;
        }
        Ok(stops)
    }

    pub(super) fn grid_at(&self, stops: &[u8; MAX_REELS], grid: &mut [u8; MAX_CELLS]) {
        for (column, (&stop, strip)) in stops.iter().zip(&self.model.strips).enumerate() {
            for row in 0..self.model.rows {
                grid[row * self.model.columns + column] =
                    strip[(usize::from(stop) + row) % strip.len()];
            }
        }
    }
}

pub(super) fn validate_rearrangement(
    source: &[Vec<u8>],
    candidate: &[Vec<u8>],
) -> Result<(), Error> {
    if source.len() != candidate.len() {
        return Err(invalid("/strips", "Preserve the original columns.").into());
    }
    for (column, (original, changed)) in source.iter().zip(candidate).enumerate() {
        if original.len() != changed.len() {
            return Err(invalid(
                format!("/strips/{column}"),
                "Preserve the original reel length.",
            )
            .into());
        }
        let mut difference = [0i16; MAX_SYMBOLS];
        for (&a, &b) in original.iter().zip(changed) {
            let Some(count) = difference.get_mut(usize::from(b)) else {
                return Err(invalid(
                    format!("/strips/{column}"),
                    "Choose existing symbol indices.",
                )
                .into());
            };
            *count += 1;
            difference[usize::from(a)] -= 1;
        }
        if difference != [0; MAX_SYMBOLS] {
            return Err(invalid(
                format!("/strips/{column}"),
                "Preserve the original reel symbol counts.",
            )
            .into());
        }
    }
    Ok(())
}

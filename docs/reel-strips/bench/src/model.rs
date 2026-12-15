use std::collections::BTreeMap;

pub const COLS: usize = 8;
pub const ROWS: usize = 8;
pub const SYMBOLS: usize = 16;
pub const CELLS: usize = 40;
pub const STOPS: usize = 256;
pub const ATTEMPTS: u8 = 8;
pub const SEED: u64 = 20261215;

pub type Counts = [u8; SYMBOLS];
pub type Grid = [[u8; ROWS]; COLS];
pub type Masses = BTreeMap<u128, u128>;
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Spec,
    Arithmetic,
    Keys,
    Exact,
    Samples,
    Work,
    Storage,
    Search,
    Pair,
    Trace,
    RequestBytes,
    ResponseBytes,
    ReplayBytes,
    RetryExhausted,
}

pub fn add(a: u128, b: u128) -> Result<u128> {
    a.checked_add(b).ok_or(Error::Arithmetic)
}

pub fn mul(a: u128, b: u128) -> Result<u128> {
    a.checked_mul(b).ok_or(Error::Arithmetic)
}

pub fn insert<K: Ord>(map: &mut BTreeMap<K, u128>, key: K, mass: u128) -> Result<()> {
    let entry = map.entry(key).or_default();
    *entry = add(*entry, mass)?;
    Ok(())
}

pub fn gcd(a: u128, b: u128) -> u128 {
    if b == 0 { a } else { gcd(b, a % b) }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Left,
    Right,
    Both,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
    Left,
    Right,
}

#[derive(Clone)]
pub enum Rules {
    Lines(Direction, Vec<Vec<usize>>),
    Any,
}

#[derive(Clone)]
pub struct Model {
    pub rows: usize,
    pub strips: Vec<Vec<u8>>,
    pub tiers: Vec<Vec<(usize, u128)>>,
    pub rules: Rules,
}

impl Model {
    pub fn width(&self) -> usize {
        self.strips.len()
    }

    pub fn stakes(&self) -> u128 {
        match &self.rules {
            Rules::Lines(_, paths) => paths.len() as u128,
            Rules::Any => 1,
        }
    }

    pub fn validate(&self) -> Result<()> {
        let width = self.width();
        if !(1..=COLS).contains(&width)
            || !(1..=ROWS).contains(&self.rows)
            || !(3..=CELLS).contains(&(width * self.rows))
            || !(2..=SYMBOLS).contains(&self.tiers.len())
            || self.strips.iter().any(|strip| {
                !(self.rows..=STOPS).contains(&strip.len())
                    || strip
                        .iter()
                        .any(|&symbol| symbol as usize >= self.tiers.len())
            })
        {
            return Err(Error::Spec);
        }
        let max_count = match &self.rules {
            Rules::Lines(_, paths) => {
                if width < 3 || !(1..=64).contains(&paths.len()) {
                    return Err(Error::Spec);
                }
                for (index, path) in paths.iter().enumerate() {
                    if path.len() != width
                        || path.iter().any(|&row| row >= self.rows)
                        || paths[..index].contains(path)
                    {
                        return Err(Error::Spec);
                    }
                }
                width
            }
            Rules::Any => width * self.rows,
        };
        if !self.tiers.iter().any(|tiers| !tiers.is_empty()) {
            return Err(Error::Spec);
        }
        for tiers in &self.tiers {
            let mut previous = (2, 0);
            for &(count, award) in tiers {
                if count <= previous.0
                    || count > max_count
                    || award == 0
                    || award > 100_000_000
                    || award < previous.1
                {
                    return Err(Error::Spec);
                }
                previous = (count, award);
            }
        }
        Ok(())
    }

    pub fn window(&self, reel: usize, stop: usize) -> [u8; ROWS] {
        let strip = &self.strips[reel];
        let mut window = [0; ROWS];
        for (row, symbol) in window[..self.rows].iter_mut().enumerate() {
            *symbol = strip[(stop + row) % strip.len()];
        }
        window
    }

    pub fn grid(&self, stops: &[usize; COLS]) -> Grid {
        let mut grid = [[0; ROWS]; COLS];
        for (reel, window) in grid[..self.width()].iter_mut().enumerate() {
            *window = self.window(reel, stops[reel]);
        }
        grid
    }

    pub fn score_work(&self) -> u128 {
        let cells = (self.width() * self.rows) as u128;
        match self.rules {
            Rules::Lines(direction, _) => {
                let edges = if direction == Direction::Both { 2 } else { 1 };
                cells + self.width() as u128 * self.stakes() * edges
            }
            Rules::Any => 2 * cells + SYMBOLS as u128,
        }
    }

    pub fn award_bound(&self) -> Result<(u128, u128)> {
        let tiers = self.tiers.iter().flatten();
        let unit = tiers.clone().fold(0, |unit, &(_, award)| gcd(unit, award));
        let maximum = match self.rules {
            Rules::Lines(..) => mul(self.stakes(), tiers.map(|&(_, award)| award).max().unwrap())?,
            Rules::Any => self.tiers.iter().try_fold(0, |bound, tiers| {
                add(bound, tiers.last().map_or(0, |&(_, award)| award))
            })?,
        };
        Ok((maximum, add(maximum / unit, 1)?))
    }

    pub fn raw_states(&self) -> Result<u128> {
        self.strips
            .iter()
            .try_fold(1, |mass, strip| mul(mass, strip.len() as u128))
    }
}

pub struct Scorer<'a> {
    pub model: &'a Model,
    awards: [[u128; CELLS + 1]; SYMBOLS],
}

impl<'a> Scorer<'a> {
    pub fn new(model: &'a Model) -> Self {
        let mut awards = [[0; CELLS + 1]; SYMBOLS];
        for (symbol, tiers) in model.tiers.iter().enumerate() {
            let mut tiers = tiers.iter().peekable();
            let mut current = 0;
            for (count, award) in awards[symbol].iter_mut().enumerate() {
                if tiers
                    .peek()
                    .is_some_and(|&&(threshold, _)| threshold == count)
                {
                    current = tiers.next().unwrap().1;
                }
                *award = current;
            }
        }
        Self { model, awards }
    }

    pub fn award(&self, symbol: usize, count: usize) -> u128 {
        self.awards[symbol][count]
    }

    pub fn count_award(&self, counts: &Counts) -> Result<u128> {
        counts
            .iter()
            .enumerate()
            .try_fold(0, |total, (symbol, &count)| {
                add(total, self.award(symbol, count as usize))
            })
    }

    fn edge(&self, line: impl Iterator<Item = u8>) -> (usize, u128) {
        let mut line = line.peekable();
        let symbol = *line.peek().unwrap();
        let count = line.take_while(|&cell| cell == symbol).count();
        (count, self.award(symbol as usize, count))
    }

    pub fn line(&self, grid: &Grid, path: &[usize], direction: Direction) -> (Edge, u128) {
        let symbols = path
            .iter()
            .enumerate()
            .map(|(column, &row)| grid[column][row]);
        if direction == Direction::Right {
            return (Edge::Right, self.edge(symbols.rev()).1);
        }
        let left = self.edge(symbols.clone());
        if direction == Direction::Left || left.0 == path.len() {
            return (Edge::Left, left.1);
        }
        let right = self.edge(symbols.rev());
        if right.1 > 0 && (left.1 == 0 || right > left) {
            (Edge::Right, right.1)
        } else {
            (Edge::Left, left.1)
        }
    }

    pub fn total(&self, grid: &Grid) -> Result<(u128, usize)> {
        match &self.model.rules {
            Rules::Lines(direction, paths) => {
                paths.iter().try_fold((0, 0), |(total, paying), path| {
                    let (_, award) = self.line(grid, path, *direction);
                    Ok((add(total, award)?, paying + usize::from(award > 0)))
                })
            }
            Rules::Any => {
                let mut counts = [0; SYMBOLS];
                for window in &grid[..self.model.width()] {
                    for &symbol in &window[..self.model.rows] {
                        counts[symbol as usize] += 1;
                    }
                }
                Ok((self.count_award(&counts)?, 0))
            }
        }
    }
}

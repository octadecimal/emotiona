use crate::exact::{Windows, windows};
use crate::model::*;

pub const EXACT_STATES: u128 = 250_000;
pub const EXACT_WORK: u128 = 20_000_000;
pub const SAMPLES: u32 = 131_072;
pub const TRACE: u32 = 500_000;
pub const KEYS: u128 = 1_024;
pub const WORK: u128 = 250_000_000;
pub const STORAGE: u128 = 72 * 1024 * 1024;
pub const CANDIDATES: u32 = 16;
pub const TRIALS: u32 = 4_096;
pub const PAIRS: u32 = 1;
pub const EDITS: u32 = 1_000;
pub const COMPACT_REVISION: u8 = 1;
pub const REQUEST: u128 = 64 * 1024;
pub const RESPONSE: u128 = 8 * 1024 * 1024;
pub const REPLAY: u128 = 16 * 1024 * 1024;

pub fn cap(actual: u128, maximum: u128, error: Error) -> Result<()> {
    if actual > maximum { Err(error) } else { Ok(()) }
}

#[derive(Clone, Copy)]
pub struct Job {
    pub samples: u32,
    pub candidates: u32,
    pub trials: u32,
    pub pairs: u32,
    pub trace: u32,
    pub pool: u32,
    pub edits: u32,
}

impl Default for Job {
    fn default() -> Self {
        Self {
            samples: 65_536,
            candidates: 0,
            trials: 0,
            pairs: 0,
            trace: 0,
            pool: 0,
            edits: 0,
        }
    }
}

impl Job {
    fn validate(self) -> Result<()> {
        if self.samples == 0 {
            return Err(Error::Samples);
        }
        cap(self.samples.into(), SAMPLES.into(), Error::Samples)?;
        cap(self.candidates.into(), CANDIDATES.into(), Error::Search)?;
        cap(self.trials.into(), TRIALS.into(), Error::Search)?;
        if (self.candidates > 0) != (self.trials > 0)
            || (self.candidates > 0 && self.trace < self.pool)
        {
            return Err(Error::Search);
        }
        cap(self.pairs.into(), PAIRS.into(), Error::Pair)?;
        cap(self.trace.into(), TRACE.into(), Error::Trace)?;
        cap(self.pool.into(), TRACE.into(), Error::Trace)?;
        cap(self.edits.into(), EDITS.into(), Error::Trace)?;
        Ok(())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct ExactCost {
    pub states: u128,
    pub work: u128,
    pub bytes: u128,
}

impl ExactCost {
    pub fn check(&self, common_bytes: u128) -> Result<()> {
        cap(self.states, EXACT_STATES, Error::Exact)?;
        cap(self.work, EXACT_WORK, Error::Exact)?;
        cap(add(self.bytes, common_bytes)?, STORAGE, Error::Storage)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Method {
    Grouped,
    Counts,
    Sampled,
}

#[derive(Debug)]
pub struct Wire {
    pub json_strips: u128,
    pub compact_strips: u128,
    pub request: u128,
    pub response: u128,
    pub replay: u128,
}

impl Wire {
    pub fn check(&self) -> Result<()> {
        cap(self.request, REQUEST, Error::RequestBytes)?;
        cap(self.response, RESPONSE, Error::ResponseBytes)?;
        cap(self.replay, REPLAY, Error::ReplayBytes)
    }
}

fn b64(bytes: u128) -> Result<u128> {
    mul(4, bytes.div_ceil(3))
}

pub fn strip_sizes(strips: &[Vec<u8>]) -> (u128, u128) {
    // One revision byte and one reel-count byte; every reel uses a BE u16
    // length followed by one symbol-table index byte per ordered stop.
    let mut compact = 2;
    let mut json = 2 + strips.len().saturating_sub(1) as u128;
    for strip in strips {
        compact += 2 + strip.len() as u128;
        json += 2 + strip.len().saturating_sub(1) as u128;
        for &symbol in strip {
            json += if symbol < 10 { 1 } else { 2 };
        }
    }
    (json, compact)
}

pub fn strip_wire_bytes(json: u128, compact: u128) -> Result<u128> {
    Ok(json.max(add(b64(compact)?, 2)?))
}

pub fn wire(model: &Model, job: Job, keys: u128) -> Result<Wire> {
    let (json_strips, compact_strips) = strip_sizes(&model.strips);
    let tiers = model.tiers.iter().map(Vec::len).sum::<usize>() as u128;
    let paths = if let Rules::Lines(_, paths) = &model.rules {
        paths.len() as u128
    } else {
        0
    };
    // Reserve the fixed wrapper, symbol metadata, expanded paths and tier
    // framing in addition to either strip representation.
    let spec =
        4096 + 768 * model.tiers.len() as u128 + 64 * tiers + 4 * paths * model.width() as u128;
    let strips = strip_wire_bytes(json_strips, compact_strips)?;
    let frozen = if job.candidates > 0 {
        add(2048, strips)?
    } else {
        0
    };
    let request = add(add(spec, strips)?, add(mul(40, keys)?, frozen)?)?;
    let metadata = add(16 * 1024, mul(2048, keys)?)?;
    let draw_bytes = b64(mul(2, job.trace.into())?)?;
    let retained_bytes = b64(mul(4, job.pool.min(job.trace).into())?)?;
    let response = add(metadata, add(draw_bytes, retained_bytes)?)?;
    // Allow a generation response, submitted spec, and 64 bytes per ordered
    // edit, whose count is bounded separately by the v2 edit limit.
    let replay = add(add(response, request)?, mul(64, job.edits.into())?)?;
    Ok(Wire {
        json_strips,
        compact_strips,
        request,
        response,
        replay,
    })
}

#[derive(Debug)]
pub struct Admission {
    pub raw: ExactCost,
    pub grouped: ExactCost,
    pub counts: Option<ExactCost>,
    pub method: Method,
    pub common_bytes: u128,
    pub reserved_work: u128,
    pub keys: u128,
    pub wire: Wire,
}

fn choose(n: u128, k: u128) -> Result<u128> {
    let mut value = 1;
    for i in 1..=k.min(n - k) {
        value = mul(value, n - i + 1)? / i;
    }
    Ok(value)
}

fn convolution(model: &Model, windows: &Windows) -> Result<ExactCost> {
    let mut active = 0u16;
    let mut current = 1;
    let mut peak = 1;
    let mut live = 1;
    let mut work = 0;
    for (index, (reel, strip)) in windows.iter().zip(&model.strips).enumerate() {
        for &symbol in strip {
            active |= 1 << symbol;
        }
        let symbols = u128::from(active.count_ones());
        let cells = ((index + 1) * model.rows) as u128;
        let expanded = mul(current, reel.len() as u128)?;
        work = add(work, mul(expanded, SYMBOLS as u128)?)?;
        let bound = expanded.min(choose(cells + symbols - 1, symbols - 1)?);
        live = live.max(add(current, bound)?);
        peak = peak.max(bound);
        current = bound;
    }
    work = add(work, mul(current, SYMBOLS as u128)?)?;
    // Reserve both B-tree layers plus space for the bounded source windows.
    Ok(ExactCost {
        states: peak,
        work,
        bytes: mul(live, 128)?,
    })
}

fn group_work(states: u128, score_work: u128, width: usize) -> Result<u128> {
    mul(states, add(score_work, width as u128)?)
}

pub fn sample_work(model: &Model, samples: u128) -> Result<u128> {
    let lane_work = model.width() as u128 * u128::from(ATTEMPTS);
    mul(samples, add(model.score_work(), lane_work)?)
}

fn marginal_work(model: &Model) -> u128 {
    let width = model.width() as u128;
    let symbols = model.tiers.len() as u128;
    match model.rules {
        Rules::Lines(direction, _) => {
            let terms = if direction == Direction::Both {
                symbols + (symbols * (width - 1)).pow(2)
            } else {
                symbols * width
            };
            terms * width * SYMBOLS as u128
        }
        Rules::Any => {
            symbols
                * width
                * (STOPS as u128 * model.rows as u128
                    + (CELLS + 1) as u128 * (model.rows + 1) as u128)
        }
    }
}

pub fn preflight(model: &Model, job: Job) -> Result<(Admission, Windows)> {
    model.validate()?;
    job.validate()?;
    let states = model.raw_states()?;
    let (award, keys) = model.award_bound()?;
    cap(keys, KEYS, Error::Keys)?;
    mul(states, award)?;
    mul(100 * model.stakes(), states)?;
    let wire = wire(model, job, keys)?;
    wire.check()?;

    let mut common_bytes = 128 * model.width() as u128 * STOPS as u128;
    common_bytes = add(common_bytes, mul(512, keys)?)?;
    common_bytes = add(common_bytes, mul(u128::from(job.trials), COLS as u128 * 8)?)?;
    common_bytes = add(common_bytes, mul(2, u128::from(job.trace))?)?;
    common_bytes = add(common_bytes, mul(8, u128::from(job.pool.min(job.trace)))?)?;
    cap(common_bytes, STORAGE, Error::Storage)?;

    let sampled = sample_work(model, job.samples.into())?;
    let trials = sample_work(model, mul(job.candidates.into(), job.trials.into())?)?;
    let common = add(
        add(trials, sample_work(model, job.trace.into())?)?,
        marginal_work(model),
    )?;
    let pairs = u128::from(job.pairs) * 2 + u128::from(job.candidates > 0) * 2;
    // The source's method need not be the same method after a swap. Reserve
    // both paired legs and both ordinary finalists at the costlier route.
    let rechecks = mul(pairs, add(sampled.max(EXACT_WORK), marginal_work(model))?)?;
    let fixed_work = add(common, rechecks)?;
    cap(fixed_work, WORK, Error::Work)?;

    // The only allocation before method admission is the small, bounded set
    // of at most COLS * STOPS windows. Large tables are allocated later.
    let windows = windows(model)?;
    let grouped_states = windows
        .iter()
        .try_fold(1, |n, reel| mul(n, reel.len() as u128))?;
    let grouped = ExactCost {
        states: grouped_states,
        work: group_work(grouped_states, model.score_work(), model.width())?,
        bytes: 0,
    };
    let brute_score = match model.rules {
        Rules::Lines(_, _) => model.score_work() + model.width() as u128 * model.stakes(),
        Rules::Any => {
            (model.width() * model.rows * model.tiers.len()) as u128
                + model.tiers.iter().map(Vec::len).sum::<usize>() as u128
        }
    };
    let raw = ExactCost {
        states,
        work: group_work(states, brute_score, model.width())?,
        bytes: 0,
    };
    let counts = if matches!(model.rules, Rules::Any) {
        Some(convolution(model, &windows)?)
    } else {
        None
    };

    let (method, ordinary_work) = if let Some(cost) = &counts
        && cost.check(common_bytes).is_ok()
        && (grouped.check(common_bytes).is_err() || cost.work <= grouped.work)
    {
        (Method::Counts, cost.work)
    } else if grouped.check(common_bytes).is_ok() {
        (Method::Grouped, grouped.work)
    } else {
        (Method::Sampled, sampled)
    };
    let reserved_work = add(fixed_work, ordinary_work)?;
    cap(reserved_work, WORK, Error::Work)?;
    Ok((
        Admission {
            raw,
            grouped,
            counts,
            method,
            common_bytes,
            reserved_work,
            keys,
            wire,
        },
        windows,
    ))
}

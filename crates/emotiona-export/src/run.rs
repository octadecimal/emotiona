use std::{
    collections::BTreeMap,
    io::{self, BufReader, Read},
};

use emotiona_contract::{
    Amount,
    feasibility::{CoverageScope, FrozenAllocation, Share},
    generation::{Discovery, Generation, Pool, Settings},
    resolution::{ResolvedSnapshot, read_canonical_lines},
    stream::Seed,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    archive, invalid, listed_entry, require,
    wire::{FILES, File, FileEvidence, MAX_RECORD, Record, canonical_json, next_record, valid_id},
};

#[cfg(test)]
mod tests;

const VERSION: u32 = 2;
const MANIFEST: File = File {
    path: "manifest.json",
    limit: 256 * 1024,
};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Verified,
    Development,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Origin {
    pub run_id: String,
    pub revision_id: Option<String>,
    pub input_digest: String,
    pub result_digest: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeedShortfall {
    pub scope: CoverageScope,
    pub lower: Amount,
    pub upper: Amount,
    pub required: Amount,
    pub actual: Amount,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunPoolRound {
    pub ordinal: u32,
    pub seed: Seed,
    pub payout: Amount,
    #[serde(deserialize_with = "Share::deserialize_archive")]
    pub weight: Share,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Odds {
    #[serde(deserialize_with = "Share::deserialize_archive")]
    total_mass: Share,
    #[serde(deserialize_with = "Share::deserialize_archive")]
    hit_rate: Share,
    #[serde(deserialize_with = "Share::deserialize_archive")]
    rtp: Share,
    round_count: u32,
    event_count: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    version: u32,
    kind: Kind,
    origin: Origin,
    math_hash: String,
    plan_hash: String,
    run_hash: String,
    files: [FileEvidence; FILES.len()],
    odds: Odds,
    seed_shortfalls: Vec<SeedShortfall>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Targets {
    allocation: FrozenAllocation,
    settings: Settings,
    checkpoint: Value,
}

impl Record for Manifest {
    fn object_fields(_: &Value) -> bool {
        true
    }
}
impl Record for Targets {
    fn object_fields(_: &Value) -> bool {
        true
    }
}
impl Record for RunPoolRound {
    fn object_fields(_: &Value) -> bool {
        true
    }
}
impl Record for Value {
    fn object_fields(_: &Value) -> bool {
        true
    }
}

#[derive(Debug)]
pub struct RunPackage {
    pub kind: Kind,
    pub origin: Origin,
    pub math_hash: String,
    pub plan_hash: String,
    pub run_hash: String,
    pub checkpoint: Vec<u8>,
    pub seed_shortfalls: Vec<SeedShortfall>,
    pub payout_weights: BTreeMap<Amount, Share>,
    pub total_mass: Share,
    pub hit_rate: Share,
    pub rtp: Share,
    pub event_count: u32,
    pub pool: Vec<RunPoolRound>,
    /// The selected round's complete serialized event ledger.
    pub round: Option<Value>,
}

/// Encode a candidate. The release gate must reopen the bytes and compare
/// the returned identities with its independently authorized run.
pub fn encode_run_package(
    kind: Kind,
    origin: Origin,
    run: &Generation<'_>,
    snapshot: &ResolvedSnapshot,
    discovery: &Discovery,
    max_bytes: usize,
) -> io::Result<Vec<u8>> {
    check_evaluator(snapshot.snapshot().evaluator_version)?;
    require(
        snapshot.math_hash() == run.allocation().identity().math_hash(),
        "definition identity disagrees with the frozen run",
    )?;
    let pool = run.build_pool(discovery).map_err(engine)?;
    let seed_shortfalls = verify_minima(kind, &pool)?;
    let targets = Targets {
        allocation: run.allocation().clone(),
        settings: run.settings(),
        checkpoint: serde_json::from_slice(&discovery.checkpoint().map_err(engine)?)
            .map_err(invalid)?,
    };
    let definition = [snapshot.canonical_math(), b"\n"].concat();
    let targets = encode(&targets)?;
    check_size(definition.len(), FILES[0].limit as usize)?;
    check_size(targets.len(), FILES[1].limit as usize)?;
    let fixed = definition.len() + targets.len();
    let mut rows = Vec::new();
    let mut events = Vec::new();
    let mut event_count = 0;
    for (row, outcome) in expected_rows(&pool) {
        let round = run.replay(outcome).map_err(engine)?;
        event_count += round.events().len() as u32;
        append_record(&mut rows, &row, FILES[2].limit)?;
        append_record(&mut events, &round, FILES[3].limit)?;
        check_size(fixed + rows.len() + events.len(), max_bytes)?;
    }
    let bodies = [definition, targets, rows, events];
    let manifest = encode(&Manifest {
        version: VERSION,
        kind,
        origin,
        math_hash: run.allocation().identity().math_hash().to_owned(),
        plan_hash: run.plan_hash().to_owned(),
        run_hash: run.run_hash().to_owned(),
        files: std::array::from_fn(|index| FileEvidence {
            path: FILES[index].path.to_owned(),
            bytes: Amount(bodies[index].len() as u64),
            sha256: sha256(&bodies[index]),
        }),
        odds: Odds {
            total_mass: share(1, 1),
            hit_rate: pool.assigned_hit_rate().clone(),
            rtp: pool.assigned_rtp().clone(),
            round_count: discovery.outcomes().len() as u32,
            event_count,
        },
        seed_shortfalls,
    })?;
    check_size(manifest.len(), MANIFEST.limit as usize)?;
    let entries = std::iter::once((&MANIFEST, manifest.as_slice()))
        .chain(FILES.iter().zip(bodies.iter().map(Vec::as_slice)))
        .collect::<Vec<_>>();
    let length = archive::encoded_size(entries.iter().map(|(_, bytes)| bytes.len()));
    check_size(length, max_bytes)?;
    let mut output = Vec::with_capacity(length);
    archive::write(&mut output, &entries)?;
    Ok(output)
}

fn check_size(size: usize, max_bytes: usize) -> io::Result<()> {
    if size > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::FileTooLarge,
            "archive exceeds the storage allowance",
        ));
    }
    Ok(())
}

fn check_evaluator(version: u32) -> io::Result<()> {
    // New evaluators need an explicit consumer contract for their events.
    require(
        matches!(version, 1 | 3 | 4),
        "evaluator is unsupported by run archive v2",
    )
}

/// Verify the delivered executable definition, exact odds, and every round.
/// The caller may select an ordinal for presentation from the verified ledger.
pub fn read_run_package(mut archive: impl Read, selected: Option<u32>) -> io::Result<RunPackage> {
    let mut entry = archive::entry(&mut archive, MANIFEST.path, MANIFEST.limit)?;
    let manifest: Manifest = typed_entry(&mut entry)?;
    entry.finish(None)?;
    require(
        manifest.version == VERSION,
        "unsupported run archive version",
    )?;
    require(
        valid_id(&manifest.origin.run_id)
            && manifest.origin.revision_id.as_deref().is_none_or(valid_id)
            && valid_digest(&manifest.origin.input_digest)
            && valid_digest(&manifest.origin.result_digest),
        "invalid run provenance",
    )?;
    for (file, evidence) in FILES.iter().zip(&manifest.files) {
        require(
            evidence.path == file.path && valid_digest(&evidence.sha256),
            "invalid file evidence",
        )?;
    }

    let mut entry = listed_entry(&mut archive, &FILES[0], &manifest.files[0])?;
    let mut math = Vec::new();
    entry.read_to_end(&mut math)?;
    entry.finish(Some(&manifest.files[0].sha256))?;
    let snapshot = read_canonical_lines(
        math.strip_suffix(b"\n")
            .ok_or_else(|| invalid("missing definition terminator"))?,
    )
    .map_err(invalid)?;
    check_evaluator(snapshot.snapshot().evaluator_version)?;
    require(
        snapshot.math_hash() == manifest.math_hash,
        "definition identity disagrees",
    )?;

    let mut entry = listed_entry(&mut archive, &FILES[1], &manifest.files[1])?;
    let targets: Targets = typed_entry(&mut entry)?;
    entry.finish(Some(&manifest.files[1].sha256))?;
    require(
        targets.allocation.exacts().len() <= 1024
            && targets
                .allocation
                .exacts()
                .windows(2)
                .all(|keys| keys[0].payout < keys[1].payout)
            && targets.allocation.ranges().len() <= 256
            && targets.allocation.ranges().iter().all(|range| {
                range.target().lower <= range.target().upper
                    && range.allocated_keys().len() <= 1024
                    && range
                        .allocated_keys()
                        .windows(2)
                        .all(|keys| keys[0] < keys[1])
            }),
        "invalid allocation bounds",
    )?;
    let run = Generation::from_allocation(&snapshot, targets.allocation, targets.settings)
        .map_err(engine)?;
    require(
        run.plan_hash() == manifest.plan_hash && run.run_hash() == manifest.run_hash,
        "run identity disagrees",
    )?;
    let checkpoint = serde_json::to_vec(&targets.checkpoint).map_err(invalid)?;
    let discovery = run.restore(&checkpoint).map_err(engine)?;
    let checkpoint = discovery.checkpoint().map_err(engine)?;
    require(
        matches!(discovery.scanned_ranges(), [range] if *range == (0..targets.settings.seed_budget))
            && serde_json::from_slice::<Value>(&checkpoint).map_err(invalid)? == targets.checkpoint,
        "incomplete or noncanonical checkpoint",
    )?;
    let expected = run.build_pool(&discovery).map_err(engine)?;
    let seed_shortfalls = verify_minima(manifest.kind, &expected)?;
    require(
        seed_shortfalls == manifest.seed_shortfalls,
        "inaccurate seed shortfall disclosure",
    )?;

    let mut entry = listed_entry(&mut archive, &FILES[2], &manifest.files[2])?;
    let mut reader = BufReader::new(&mut entry);
    let mut buffer = Vec::new();
    let expected = expected_rows(&expected);
    let mut pool = Vec::with_capacity(expected.len());
    let mut payout_weights = BTreeMap::<Amount, Share>::new();
    for (row, _) in &expected {
        let delivered: RunPoolRound = required_record(&mut reader, &mut buffer)?;
        require(
            &delivered == row,
            "pool row differs from frozen allocation and seed",
        )?;
        let mass = payout_weights
            .entry(delivered.payout)
            .or_insert_with(|| share(0, 1));
        *mass = &*mass + &delivered.weight;
        pool.push(delivered);
    }
    end_records(&mut reader)?;
    entry.finish(Some(&manifest.files[2].sha256))?;

    let mut entry = listed_entry(&mut archive, &FILES[3], &manifest.files[3])?;
    let mut reader = BufReader::new(&mut entry);
    let mut round = None;
    let mut event_count = 0;
    for (row, outcome) in expected {
        let delivered: Value = required_record(&mut reader, &mut buffer)?;
        let replay = run.replay(outcome).map_err(engine)?;
        require(
            encode(&replay)? == buffer,
            "delivered events differ from deterministic replay",
        )?;
        event_count += replay.events().len() as u32;
        if selected == Some(row.ordinal) {
            round = Some(delivered);
        }
    }
    end_records(&mut reader)?;
    entry.finish(Some(&manifest.files[3].sha256))?;
    archive::finish(archive)?;
    require(
        selected.is_none() || round.is_some(),
        "selected round is absent",
    )?;

    let mut odds = Odds {
        total_mass: share(0, 1),
        hit_rate: share(0, 1),
        rtp: share(0, 1),
        round_count: pool.len() as u32,
        event_count,
    };
    for (&payout, weight) in &payout_weights {
        odds.total_mass = &odds.total_mass + weight;
        if payout.0 != 0 {
            odds.hit_rate = &odds.hit_rate + weight;
            odds.rtp = &odds.rtp + &(weight * &share(payout.0, 1_000_000));
        }
    }
    require(
        odds == manifest.odds
            && odds.total_mass == share(1, 1)
            && &odds.hit_rate == run.allocation().hit_rate()
            && &odds.rtp == run.allocation().rtp(),
        "delivered odds differ from frozen targets or manifest",
    )?;
    Ok(RunPackage {
        kind: manifest.kind,
        origin: manifest.origin,
        math_hash: manifest.math_hash,
        plan_hash: manifest.plan_hash,
        run_hash: manifest.run_hash,
        checkpoint,
        seed_shortfalls,
        payout_weights,
        total_mass: odds.total_mass,
        rtp: odds.rtp,
        hit_rate: odds.hit_rate,
        event_count,
        pool,
        round,
    })
}

fn expected_rows(pool: &Pool) -> Vec<(RunPoolRound, &emotiona_contract::generation::Outcome)> {
    pool.buckets()
        .iter()
        .flat_map(|bucket| {
            bucket.outcomes.iter().map(move |outcome| {
                (
                    RunPoolRound {
                        ordinal: outcome.ordinal,
                        seed: outcome.seed,
                        payout: outcome.payout,
                        weight: &bucket.probability * &share(1, bucket.outcomes.len() as u64),
                    },
                    outcome,
                )
            })
        })
        .collect()
}

fn verify_minima(kind: Kind, pool: &Pool) -> io::Result<Vec<SeedShortfall>> {
    require(
        pool.missing_probability().is_zero(),
        "uncovered positive payout",
    )?;
    pool.shortfalls()
        .iter()
        .map(|gap| {
            require(
                gap.actual.grids >= gap.required.grids
                    && gap.actual.patterns >= gap.required.patterns
                    && gap.actual.experiences >= gap.required.experiences,
                "mandatory outcome diversity shortfall",
            )?;
            require(
                kind == Kind::Development
                    && gap.actual.distinct_seeds < gap.required.distinct_seeds,
                "mandatory distinct seed shortfall",
            )?;
            Ok(SeedShortfall {
                scope: gap.scope,
                lower: gap.lower,
                upper: gap.upper,
                required: Amount(gap.required.distinct_seeds),
                actual: Amount(gap.actual.distinct_seeds),
            })
        })
        .collect()
}

fn encode(value: &impl Serialize) -> io::Result<Vec<u8>> {
    let mut value = serde_json::to_value(value).map_err(invalid)?;
    value.sort_all_objects();
    let mut bytes = serde_json::to_vec(&value).map_err(invalid)?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn append_record(output: &mut Vec<u8>, value: &impl Serialize, limit: u64) -> io::Result<()> {
    let bytes = encode(value)?;
    check_size(bytes.len(), MAX_RECORD)?;
    check_size(output.len() + bytes.len(), limit as usize)?;
    output.extend(bytes);
    Ok(())
}

fn typed_entry<T: Record + Serialize>(entry: &mut archive::Entry<'_>) -> io::Result<T> {
    let mut bytes = Vec::new();
    entry.read_to_end(&mut bytes)?;
    let value = canonical_json(&bytes)?;
    require(encode(&value)? == bytes, "noncanonical typed record")?;
    Ok(value)
}

fn required_record<T: Record + Serialize>(
    reader: &mut impl io::BufRead,
    buffer: &mut Vec<u8>,
) -> io::Result<T> {
    let record = next_record(reader, buffer)?.ok_or_else(|| invalid("missing archive record"))?;
    require(encode(&record)? == *buffer, "noncanonical typed record")?;
    Ok(record)
}

fn end_records(reader: &mut impl io::BufRead) -> io::Result<()> {
    require(reader.fill_buf()?.is_empty(), "extra archive records")
}

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).expect("nonzero denominator")
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn engine(error: emotiona_contract::generation::Error) -> io::Error {
    invalid(format!("invalid generation evidence: {error:?}"))
}

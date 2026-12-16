mod exact;

use crate::stream::STREAM_VERSION;
use crate::{Award, Definition, Line, Snapshot, require};
use exact::Quantize;
use serde::{
    Deserialize, Deserializer,
    de::{Error, IgnoredAny, MapAccess, SeqAccess, Visitor, value::MapAccessDeserializer},
};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fmt, marker::PhantomData};

const MAX_BYTES: usize = 256 * 1024;
const MAX_MODES: usize = 32;
const MAX_CHAIN: usize = 16;
const MAX_SYMBOLS: usize = 128;
const MAX_STOPS: usize = 4096;
const MAX_LINES: usize = 243;
const MAX_AWARDS: usize = MAX_SYMBOLS * 5;
const MAX_TOKENS: usize = 31;

struct Bounded<T, const N: usize>(Vec<T>);

// Derived serde structs also accept positional arrays. This wire format only
// accepts objects, so enter their derived visitors through the map boundary.
struct Object<T>(T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Fields<T>(PhantomData<T>);

        impl<'de, T: Deserialize<'de>> Visitor<'de> for Fields<T> {
            type Value = Object<T>;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a resolution object")
            }

            fn visit_map<A: MapAccess<'de>>(self, input: A) -> Result<Self::Value, A::Error> {
                T::deserialize(MapAccessDeserializer::new(input)).map(Object)
            }
        }

        deserializer.deserialize_map(Fields(PhantomData))
    }
}

impl<'de, T: Deserialize<'de>, const N: usize> Deserialize<'de> for Bounded<T, N> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Sequence<T, const N: usize>(PhantomData<T>);

        impl<'de, T: Deserialize<'de>, const N: usize> Visitor<'de> for Sequence<T, N> {
            type Value = Bounded<T, N>;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(formatter, "an array of at most {N} entries")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut input: A) -> Result<Self::Value, A::Error> {
                let mut items = Vec::new();
                while items.len() < N {
                    let Some(item) = input.next_element()? else {
                        return Ok(Bounded(items));
                    };
                    items.push(item);
                }
                if input.next_element::<IgnoredAny>()?.is_some() {
                    return Err(A::Error::custom("array exceeds resolution limit"));
                }
                Ok(Bounded(items))
            }
        }

        deserializer.deserialize_seq(Sequence(PhantomData))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Draft {
    version: u32,
    evaluator_version: u32,
    stream_version: u32,
    id: String,
    mode_id: String,
    modes: Bounded<Object<Mode>, MAX_MODES>,
    presentation: Option<Object<Presentation>>,
    target_hash: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Presentation {
    pub label: String,
    pub layout: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Mode {
    id: String,
    parent: Option<String>,
    symbols: Option<Bounded<String, MAX_SYMBOLS>>,
    strips: Option<[Bounded<String, MAX_STOPS>; 5]>,
    lines: Option<Bounded<Object<AuthorLine>, MAX_LINES>>,
    awards: Option<Bounded<Object<AuthorAward>, MAX_AWARDS>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AuthorLine {
    id: String,
    rows: [u32; 5],
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AuthorAward {
    symbol_id: String,
    count: u32,
    amount: Bounded<String, MAX_TOKENS>,
    quantize: Quantize,
}

#[derive(Debug)]
pub struct ResolvedSnapshot {
    snapshot: Snapshot,
    stream_version: u32,
    canonical_math: Vec<u8>,
    math_hash: String,
    presentation: Option<Presentation>,
    target_hash: Option<String>,
}

impl ResolvedSnapshot {
    pub fn snapshot(&self) -> &Snapshot {
        &self.snapshot
    }

    pub fn stream_version(&self) -> u32 {
        self.stream_version
    }

    pub fn canonical_math(&self) -> &[u8] {
        &self.canonical_math
    }

    pub fn math_hash(&self) -> &str {
        &self.math_hash
    }

    pub fn presentation(&self) -> Option<&Presentation> {
        self.presentation.as_ref()
    }

    pub fn target_hash(&self) -> Option<&str> {
        self.target_hash.as_deref()
    }
}

pub(crate) fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
}

fn inheritance<'a>(
    id: &'a str,
    modes: &BTreeMap<&str, &'a Mode>,
) -> Result<Vec<&'a Mode>, &'static str> {
    let mut chain: Vec<&Mode> = Vec::new();
    let mut next = Some(id);
    while let Some(id) = next {
        require(
            !chain.iter().any(|mode| mode.id == id),
            "cyclic inheritance",
        )?;
        require(chain.len() < MAX_CHAIN, "inheritance exceeds depth limit")?;
        let mode = *modes.get(id).ok_or("unknown mode reference")?;
        chain.push(mode);
        next = mode.parent.as_deref();
    }
    Ok(chain)
}

fn inherited<'a, T>(
    chain: &[&'a Mode],
    field: impl Fn(&'a Mode) -> Option<&'a T>,
) -> Result<&'a T, &'static str> {
    chain
        .iter()
        .find_map(|mode| field(mode))
        .ok_or("missing inherited math")
}

fn definition(draft: &Draft) -> Result<Definition, &'static str> {
    let mut modes = BTreeMap::new();
    for Object(mode) in &draft.modes.0 {
        require(valid_id(&mode.id), "invalid mode ID")?;
        require(
            modes.insert(mode.id.as_str(), mode).is_none(),
            "duplicate mode ID",
        )?;
    }
    for &id in modes.keys() {
        inheritance(id, &modes)?;
    }
    let chain = inheritance(&draft.mode_id, &modes)?;
    let symbols = &inherited(&chain, |mode| mode.symbols.as_ref())?.0;
    let strips = inherited(&chain, |mode| mode.strips.as_ref())?;
    let lines = &inherited(&chain, |mode| mode.lines.as_ref())?.0;
    let awards = &inherited(&chain, |mode| mode.awards.as_ref())?.0;
    require(
        symbols.iter().all(|id| valid_id(id))
            && lines.iter().all(|Object(line)| valid_id(&line.id)),
        "invalid math ID",
    )?;

    let mut symbols = symbols.clone();
    symbols.sort_unstable();
    let mut lines: Vec<_> = lines
        .iter()
        .map(|Object(line)| Line {
            id: line.id.clone(),
            rows: line.rows.map(|row| row as usize),
        })
        .collect();
    lines.sort_unstable_by(|left, right| left.id.cmp(&right.id));
    let mut awards = awards
        .iter()
        .map(|Object(award)| {
            Ok(Award {
                symbol_id: award.symbol_id.clone(),
                count: award.count as usize,
                amount: exact::award(&award.amount.0, award.quantize)?,
            })
        })
        .collect::<Result<Vec<_>, &'static str>>()?;
    awards.sort_unstable_by(|left, right| {
        (&left.symbol_id, left.count).cmp(&(&right.symbol_id, right.count))
    });

    Ok(Definition {
        version: draft.version,
        id: draft.id.clone(),
        mode_id: draft.mode_id.clone(),
        symbols,
        strips: std::array::from_fn(|index| strips[index].0.clone()),
        lines,
        awards,
    })
}

fn canonical_math(snapshot: &Snapshot, stream: u32) -> serde_json::Result<Vec<u8>> {
    let definition = &snapshot.definition;
    let lines: Vec<_> = definition
        .lines
        .iter()
        .map(|line| (&line.id, line.rows))
        .collect();
    let awards: Vec<_> = definition
        .awards
        .iter()
        .map(|award| (&award.symbol_id, award.count, award.amount.0.to_string()))
        .collect();
    serde_json::to_vec(&(
        "emotiona-lines-math",
        snapshot.version,
        definition.version,
        snapshot.evaluator_version,
        stream,
        &definition.mode_id,
        &definition.symbols,
        &definition.strips,
        lines,
        awards,
    ))
}

/// Resolves bounded v1 Lines authoring JSON into executable math and an immutable identity.
pub fn resolve_lines(json: &str) -> Result<ResolvedSnapshot, String> {
    require(json.len() <= MAX_BYTES, "draft exceeds byte limit")?;
    let Object(draft): Object<Draft> =
        serde_json::from_str(json).map_err(|error| error.to_string())?;
    require(
        (draft.version, draft.evaluator_version, draft.stream_version) == (1, 1, STREAM_VERSION),
        "unsupported version",
    )?;
    require(valid_id(&draft.id), "invalid definition ID")?;
    if let Some(Object(value)) = &draft.presentation {
        require(
            value.label.len() <= 1024 && value.layout.len() <= 1024,
            "presentation exceeds byte limit",
        )?;
    }
    if let Some(hash) = &draft.target_hash {
        require(
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)),
            "invalid target hash",
        )?;
    }
    let mut snapshot = Snapshot {
        version: 1,
        id: draft.id.clone(),
        evaluator_version: draft.evaluator_version,
        definition: definition(&draft)?,
    };
    snapshot.validate()?;
    let canonical_math =
        canonical_math(&snapshot, draft.stream_version).map_err(|error| error.to_string())?;
    let math_hash = format!("{:x}", Sha256::digest(&canonical_math));
    snapshot.id = math_hash.clone();
    Ok(ResolvedSnapshot {
        snapshot,
        stream_version: draft.stream_version,
        canonical_math,
        math_hash,
        presentation: draft.presentation.map(|Object(value)| value),
        target_hash: draft.target_hash,
    })
}

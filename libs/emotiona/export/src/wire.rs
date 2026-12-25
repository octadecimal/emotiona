use crate::{invalid, require};
use emotiona_contract::{Amount, Round, Snapshot};
use serde::{Deserialize, Deserializer, de::DeserializeOwned};
use serde_json::Value;
use std::io::{self, BufRead, Read};

pub(crate) const MAX_ROUNDS: usize = 100_000;
pub(crate) const MAX_RECORD: usize = 256 * 1024;
pub(crate) const MAX_RECORD_V8: usize = 2 * 1024 * 1024;
pub(crate) const DEFINITION_V8: File = File {
    path: "definition.json",
    limit: 1024 * 1024 + 1,
};
const MAX_SYMBOLS: usize = 256;
const MAX_STOPS: usize = 8192;
pub(crate) const MAX_LINES: usize = 243; // 3 rows on each of 5 reels.

pub(crate) struct File {
    pub(crate) path: &'static str,
    pub(crate) limit: u64,
}

pub(crate) const MANIFEST: File = File {
    path: "manifest.json",
    limit: 16 * 1024,
};
pub(crate) const FILES: [File; 4] = [
    File {
        path: "definition.json",
        limit: 1024 * 1024,
    },
    File {
        path: "targets.json",
        limit: 1024 * 1024,
    },
    File {
        path: "pool.ndjson",
        limit: 16 * 1024 * 1024,
    },
    File {
        path: "events.ndjson",
        limit: 128 * 1024 * 1024,
    },
];

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Manifest {
    pub(crate) version: u32,
    pub(crate) kind: Kind,
    pub(crate) files: [FileEvidence; FILES.len()],
    pub(crate) provenance: Provenance,
    pub(crate) evidence: Evidence,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(try_from = "String")]
pub(crate) enum Kind {
    Illustrative,
}

impl TryFrom<String> for Kind {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "illustrative" => Ok(Self::Illustrative),
            _ => Err("unknown variant for package kind"),
        }
    }
}

#[derive(Debug, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct FileEvidence {
    pub(crate) path: String,
    pub(crate) bytes: Amount,
    pub(crate) sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Provenance {
    pub run_id: String,
    pub revision_id: String,
    pub definition_id: String,
    pub snapshot_id: String,
    pub definition_version: u32,
    pub snapshot_version: u32,
    pub evaluator_version: u32,
    pub stream_id: String,
    pub stream_version: u32,
    pub round_version: u32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Evidence {
    pub(crate) round_count: Amount,
    pub(crate) event_count: Amount,
    pub(crate) total_weight: Amount,
    pub(crate) hit_weight: Amount,
    #[serde(deserialize_with = "decimal_u128")]
    pub(crate) weighted_return: u128,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Targets {
    pub(crate) version: u32,
    pub(crate) kind: Kind,
    pub(crate) payouts: Vec<Payout>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Payout {
    #[serde(rename = "return")]
    pub(crate) gross_return: Amount,
    pub(crate) weight: Amount,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PoolRound {
    pub round_id: String,
    pub seed: Amount,
    pub weight: Amount,
    #[serde(rename = "return")]
    pub gross_return: Amount,
}

impl Manifest {
    pub(crate) fn validate(&self) -> io::Result<()> {
        let p = &self.provenance;
        require(
            self.version == 1
                && self.kind == Kind::Illustrative
                && [
                    p.definition_version,
                    p.snapshot_version,
                    p.evaluator_version,
                    p.round_version,
                    p.stream_version,
                ] == [1; 5]
                && p.stream_id == "fixture",
            "unsupported package or provenance version",
        )?;
        require(
            [&p.run_id, &p.revision_id, &p.definition_id, &p.snapshot_id]
                .into_iter()
                .all(|id| valid_id(id)),
            "invalid run provenance",
        )?;
        require(
            (1..=MAX_ROUNDS as u64).contains(&self.evidence.round_count.0)
                && self.evidence.total_weight.0 > 0,
            "invalid declared pool bounds",
        )?;
        for (expected, listed) in FILES.iter().zip(&self.files) {
            require(
                listed.path == expected.path
                    && (1..=expected.limit).contains(&listed.bytes.0)
                    && listed.sha256.len() == 64
                    && listed
                        .sha256
                        .bytes()
                        .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')),
                format!("invalid manifest entry for {}", expected.path),
            )?;
        }
        Ok(())
    }

    pub(crate) fn validate_snapshot(
        &self,
        snapshot: &emotiona_contract::Snapshot,
    ) -> io::Result<()> {
        let p = &self.provenance;
        let definition = &snapshot.definition;
        require(
            snapshot.version == p.snapshot_version
                && snapshot.evaluator_version == p.evaluator_version
                && definition.version == p.definition_version
                && definition.id == p.definition_id
                && snapshot.id == p.snapshot_id,
            "definition disagrees with provenance",
        )?;
        require(
            valid_id(&definition.mode_id)
                && (1..=MAX_SYMBOLS).contains(&definition.symbols.len())
                && definition.symbols.iter().all(|id| valid_id(id))
                && definition
                    .strips
                    .iter()
                    .all(|strip| strip.len() <= MAX_STOPS)
                && definition.lines.len() <= MAX_LINES
                && definition.lines.iter().all(|line| valid_id(&line.id))
                && definition.awards.len() <= 5 * MAX_SYMBOLS,
            "definition exceeds v1 bounds or contains invalid IDs",
        )?;
        snapshot.validate().map_err(invalid)
    }
}

pub(crate) fn valid_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

pub(crate) fn next_record<T: Record>(
    input: &mut impl BufRead,
    buffer: &mut Vec<u8>,
) -> io::Result<Option<T>> {
    next_record_with_limit(input, buffer, MAX_RECORD)
}

pub(crate) fn next_record_with_limit<T: Record>(
    input: &mut impl BufRead,
    buffer: &mut Vec<u8>,
    max_record: usize,
) -> io::Result<Option<T>> {
    buffer.clear();
    if input
        .take((max_record + 1) as u64)
        .read_until(b'\n', buffer)?
        == 0
    {
        return Ok(None);
    }
    require(buffer.len() <= max_record, "NDJSON record exceeds bounds")?;
    canonical_json(buffer).map(Some)
}

pub(crate) fn canonical_json<T: Record>(bytes: &[u8]) -> io::Result<T> {
    let record = bytes
        .strip_suffix(b"\n")
        .ok_or_else(|| invalid("missing JSON line terminator"))?;
    let mut value: Value = serde_json::from_slice(record).map_err(invalid)?;
    require(
        unsigned_integer_tokens(&value),
        "JSON numbers must be unsigned 32-bit integers",
    )?;
    value.sort_all_objects();
    // Equality with the unique encoding also rejects duplicate keys, including
    // keys whose different escape spellings decode to the same string.
    require(
        serde_json::to_vec(&value).map_err(invalid)? == record,
        "noncanonical JSON",
    )?;
    require(
        value.is_object() && T::object_fields(&value),
        "expected JSON objects for named records",
    )?;
    serde_json::from_value(value).map_err(invalid)
}

// Serde's derived struct visitors also accept positional arrays. The wire
// format only permits objects for records, including nested Foundation types.
pub(crate) trait Record: DeserializeOwned {
    fn object_fields(value: &Value) -> bool;
}

impl Record for Manifest {
    fn object_fields(value: &Value) -> bool {
        value["provenance"].is_object()
            && value["evidence"].is_object()
            && object_array(&value["files"], |_| true)
    }
}

impl Record for Snapshot {
    fn object_fields(value: &Value) -> bool {
        let definition = &value["definition"];
        definition.is_object()
            && object_array(&definition["lines"], |_| true)
            && object_array(&definition["awards"], |_| true)
    }
}

impl Record for PoolRound {
    fn object_fields(_: &Value) -> bool {
        true
    }
}

impl Record for Targets {
    fn object_fields(value: &Value) -> bool {
        object_array(&value["payouts"], |_| true)
    }
}

impl Record for Round {
    fn object_fields(value: &Value) -> bool {
        object_array(&value["events"], |event| {
            let payload = &event["payload"];
            payload.is_object()
                && (payload["kind"] != "wins-evaluated" || object_array(&payload["wins"], |_| true))
        })
    }
}

fn object_array(value: &Value, fields: impl Fn(&Value) -> bool) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.iter().all(|item| item.is_object() && fields(item)))
}

fn unsigned_integer_tokens(value: &Value) -> bool {
    match value {
        Value::Number(number) => number.as_u64().is_some_and(|n| u32::try_from(n).is_ok()),
        Value::Array(items) => items.iter().all(unsigned_integer_tokens),
        Value::Object(fields) => fields.values().all(unsigned_integer_tokens),
        _ => true,
    }
}

fn decimal_u128<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u128, D::Error> {
    let value = String::deserialize(deserializer)?;
    if value.is_empty()
        || !value.bytes().all(|byte| byte.is_ascii_digit())
        || (value.len() > 1 && value.starts_with('0'))
    {
        return Err(serde::de::Error::custom("noncanonical decimal"));
    }
    value.parse().map_err(serde::de::Error::custom)
}

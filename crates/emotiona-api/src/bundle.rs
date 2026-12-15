use crate::{
    ApiError, encode,
    request::{self, Fields},
    response, swap_error,
};
use axum::{http::StatusCode, response::Response};
use emotiona_core::{
    BUCKETS, Checks, Quotas, RunResult, RunSpec, Volatility, evaluate, evaluate_with_trace,
    swaps::{Swap, edited_order, fingerprint},
};
use serde::{Deserialize, Serialize};

pub(super) const SCHEMA_VERSION: u32 = 1;
pub(super) const ENGINE_VERSION: u32 = 1;
pub(super) const MAX_SWAPS: usize = 1_000;
const MAX_TITLE_UNITS: usize = 512;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Metadata {
    game_id: String,
    title: String,
}

struct Inputs {
    metadata: Metadata,
    spec: RunSpec,
    swaps: Vec<Swap>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WireInputs {
    #[serde(flatten)]
    metadata: Metadata,
    spec: WireSpec,
    swaps: Vec<WireSwap>,
}

impl From<Inputs> for WireInputs {
    fn from(inputs: Inputs) -> Self {
        Self {
            metadata: inputs.metadata,
            spec: inputs.spec.into(),
            swaps: inputs
                .swaps
                .into_iter()
                .map(|swap| WireSwap {
                    retained_seed: swap.retained_seed,
                    replacement_seed: swap.replacement_seed,
                })
                .collect(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WireSwap {
    retained_seed: u32,
    replacement_seed: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WireSpec {
    seed: u32,
    budget: u32,
    pool_size: u32,
    rtp_percent: f64,
    hit_percent: f64,
    volatility: &'static str,
    quotas: WireQuotas,
    thresholds: [f64; BUCKETS],
}

#[derive(Serialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
enum WireQuotas {
    Fitted,
    Fixed { counts: [u32; BUCKETS] },
}

impl From<RunSpec> for WireSpec {
    fn from(spec: RunSpec) -> Self {
        Self {
            seed: spec.seed,
            budget: spec.budget,
            pool_size: spec.pool_size,
            rtp_percent: spec.rtp_percent,
            hit_percent: spec.hit_percent,
            volatility: match spec.volatility {
                Volatility::Low => "low",
                Volatility::Medium => "medium",
                Volatility::High => "high",
            },
            quotas: match spec.quotas {
                Quotas::Fitted => WireQuotas::Fitted,
                Quotas::Fixed(counts) => WireQuotas::Fixed { counts },
            },
            thresholds: spec.thresholds,
        }
    }
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Kind {
    Pool,
    Diagnostic,
}

impl Kind {
    pub(super) fn as_str(&self) -> &'static str {
        match self {
            Self::Pool => "pool",
            Self::Diagnostic => "diagnostic",
        }
    }
}

pub(super) fn kind_for(checks: Checks) -> Kind {
    if checks.rtp && checks.hit_rate && checks.volatility && checks.pool_size && checks.quotas {
        Kind::Pool
    } else {
        Kind::Diagnostic
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bundle {
    schema_version: u32,
    engine_version: u32,
    kind: Kind,
    #[serde(flatten)]
    inputs: WireInputs,
    fingerprint: String,
    shuffled_seeds: Vec<u32>,
    checks: response::Checks,
}

#[derive(Serialize)]
struct Replay {
    #[serde(flatten)]
    inputs: WireInputs,
    fingerprint: String,
    run: response::Run,
}

fn read_inputs(fields: &mut Fields<'_, '_>) -> Result<Inputs, ApiError> {
    let game_id: String = serde_json::from_str(fields.take("gameId")?.get())
        .map_err(|_| ApiError::invalid_spec("/gameId"))?;
    if !request::valid_game_id(&game_id) {
        return Err(ApiError::invalid_spec("/gameId"));
    }
    let title: String = serde_json::from_str(fields.take("title")?.get())
        .map_err(|_| ApiError::invalid_spec("/title"))?;
    // Match the browser's String.trim whitespace and UTF-16 length rules.
    let blank = title
        .trim_matches(|value: char| {
            value == '\u{feff}' || (value.is_whitespace() && value != '\u{85}')
        })
        .is_empty();
    if blank || title.encode_utf16().count() > MAX_TITLE_UNITS {
        return Err(ApiError::invalid_spec("/title"));
    }
    let spec = request::run_spec(fields.take("spec")?).map_err(ApiError::under_spec)?;
    let swaps = request::swaps(fields.take("swaps")?, MAX_SWAPS)?;
    Ok(Inputs {
        metadata: Metadata { game_id, title },
        spec,
        swaps,
    })
}

fn lower_hex(byte: u8) -> bool {
    matches!(byte, b'0'..=b'9' | b'a'..=b'f')
}

pub(super) fn export(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = Fields::new(request::json_body(body)?, "")?;
    let inputs = read_inputs(&mut fields)?;
    fields.finish()?;
    let mut verified = Regenerated::evaluate(inputs.spec, false)?;
    verified.set_swaps(&inputs.swaps)?;
    encode(&Bundle {
        schema_version: SCHEMA_VERSION,
        engine_version: ENGINE_VERSION,
        kind: kind_for(verified.run.checks),
        inputs: inputs.into(),
        fingerprint: verified.fingerprint,
        shuffled_seeds: verified.edited_order.unwrap_or(verified.run.shuffled_seeds),
        checks: verified.run.checks.into(),
    })
}

/// The immutable playback and the verified sampling order share one simulation.
pub(super) struct Regenerated {
    pub(super) spec: RunSpec,
    pub(super) swaps: Vec<Swap>,
    pub(super) run: RunResult,
    pub(super) trace: Vec<u8>,
    edited_order: Option<Vec<u32>>,
    pub(super) fingerprint: String,
}

impl Regenerated {
    pub(super) fn new(spec: RunSpec, swaps: Vec<Swap>, traced: bool) -> Result<Self, ApiError> {
        let mut result = Self::evaluate(spec, traced)?;
        result.replace_swaps(swaps)?;
        Ok(result)
    }

    fn evaluate(spec: RunSpec, traced: bool) -> Result<Self, ApiError> {
        let mut trace = Vec::new();
        let run = if traced {
            trace.reserve(spec.budget as usize);
            evaluate_with_trace(&spec, |bucket| trace.push(bucket))
        } else {
            evaluate(&spec)
        }
        .map_err(|error| ApiError::from(error).under_spec())?;
        Ok(Self {
            spec,
            swaps: Vec::new(),
            run,
            trace,
            edited_order: None,
            fingerprint: String::new(),
        })
    }

    pub(super) fn replace_swaps(&mut self, swaps: Vec<Swap>) -> Result<(), ApiError> {
        self.set_swaps(&swaps)?;
        self.swaps = swaps;
        Ok(())
    }

    fn set_swaps(&mut self, swaps: &[Swap]) -> Result<(), ApiError> {
        self.edited_order = (!swaps.is_empty())
            .then(|| edited_order(&self.spec, self.run.shuffled_seeds.clone(), swaps))
            .transpose()
            .map_err(swap_error)?;
        self.fingerprint = fingerprint(&self.spec, swaps);
        Ok(())
    }

    pub(super) fn sampling_order(&self) -> &[u32] {
        self.edited_order
            .as_deref()
            .unwrap_or(&self.run.shuffled_seeds)
    }

    pub(super) fn wire_swaps(&self) -> Vec<WireSwap> {
        self.swaps
            .iter()
            .map(|swap| WireSwap {
                retained_seed: swap.retained_seed,
                replacement_seed: swap.replacement_seed,
            })
            .collect()
    }
}

fn read_order(fields: &mut Fields<'_, '_>, spec: &RunSpec) -> Result<Vec<u32>, ApiError> {
    const PATH: &str = "/shuffledSeeds";
    let raw: Vec<&serde_json::value::RawValue> =
        serde_json::from_str(fields.take("shuffledSeeds")?.get())
            .map_err(|_| ApiError::invalid_spec(PATH))?;
    if raw.len() > spec.pool_size.min(spec.budget) as usize {
        return Err(ApiError::invalid_spec(PATH));
    }
    let mut seen = vec![false; spec.budget as usize];
    raw.into_iter()
        .map(|value| {
            let seed = request::integer(value, u32::MAX, PATH)?;
            let slot = seed
                .checked_sub(spec.seed)
                .and_then(|offset| seen.get_mut(offset as usize))
                .filter(|slot| !**slot)
                .ok_or_else(|| ApiError::invalid_spec(PATH))?;
            *slot = true;
            Ok(seed)
        })
        .collect()
}

fn verify_file(
    raw: &serde_json::value::RawValue,
    game_id: Option<&str>,
    traced: bool,
) -> Result<(Metadata, Regenerated), ApiError> {
    let mut fields = Fields::new(raw, "")?;
    for (key, supported) in [
        ("schemaVersion", SCHEMA_VERSION),
        ("engineVersion", ENGINE_VERSION),
    ] {
        let path = format!("/{key}");
        if request::integer(fields.take(key)?, u32::MAX, &path)? != supported {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "unsupported_bundle_version",
                "Open an Emotiona bundle using the supported schema and engine versions.",
                Some(&path),
            ));
        }
    }
    let inputs = read_inputs(&mut fields)?;
    if game_id.is_some_and(|id| id != inputs.metadata.game_id) {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "mismatched_game_ids",
            "Choose a replay from this saved game.",
            Some("/gameId"),
        ));
    }
    let kind: Kind = serde_json::from_str(fields.take("kind")?.get())
        .map_err(|_| ApiError::invalid_spec("/kind"))?;
    let checks: response::Checks = serde_json::from_str(fields.take("checks")?.get())
        .map_err(|_| ApiError::invalid_spec("/checks"))?;
    let declared: String = serde_json::from_str(fields.take("fingerprint")?.get())
        .map_err(|_| ApiError::invalid_spec("/fingerprint"))?;
    if declared.len() != 64 || !declared.bytes().all(lower_hex) {
        return Err(ApiError::invalid_spec("/fingerprint"));
    }
    let shuffled_seeds = read_order(&mut fields, &inputs.spec)?;
    fields.finish()?;

    let fingerprint = fingerprint(&inputs.spec, &inputs.swaps);
    if declared != fingerprint {
        return Err(mismatch("/fingerprint"));
    }
    let mut verified = Regenerated::evaluate(inputs.spec, traced)?;
    if kind != kind_for(verified.run.checks) {
        return Err(mismatch("/kind"));
    }
    if checks != verified.run.checks.into() {
        return Err(mismatch("/checks"));
    }
    verified.replace_swaps(inputs.swaps)?;
    if shuffled_seeds != verified.sampling_order() {
        return Err(mismatch("/shuffledSeeds"));
    }
    Ok((inputs.metadata, verified))
}

pub(super) fn verify_same_game_file(
    body: &serde_json::value::RawValue,
    game_id: &str,
) -> Result<Regenerated, ApiError> {
    verify_file(body, Some(game_id), false).map(|(_, verified)| verified)
}

pub(super) fn replay(body: &[u8]) -> Result<Response, ApiError> {
    let (metadata, verified) = verify_file(request::json_body(body)?, None, true)?;
    encode(&Replay {
        inputs: Inputs {
            metadata,
            spec: verified.spec,
            swaps: verified.swaps,
        }
        .into(),
        fingerprint: verified.fingerprint,
        run: response::Run::new(verified.run, verified.trace),
    })
}

fn mismatch(path: &str) -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "bundle_mismatch",
        "The file does not match the regenerated Emotiona run.",
        Some(path),
    )
}

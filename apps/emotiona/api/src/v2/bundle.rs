use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use emotiona_core::{
    swaps::Swap,
    symbols::{Run, RunError, RunSpec, edited_order},
};
use serde::Serialize;
use serde_json::{Value, value::RawValue};
use sha2::{Digest as _, Sha256};

use super::{
    calculate, calculate_with_limit, edits, generation, request, request_error, response, run_error,
};
use crate::{
    ApiError, AppState, MAX_SYMBOL_FILE_BYTES,
    request::{Fields, valid_game_id, valid_title},
};

pub(crate) const BUNDLE_VERSION: u32 = 2;
pub(crate) const ENGINE_VERSION: u32 = super::VERSIONS.engine as u32;

pub(crate) struct Regenerated {
    pub(crate) raw_spec: Box<RawValue>,
    pub(crate) spec: RunSpec,
    pub(crate) run: Run,
    pub(crate) swaps: Vec<Swap>,
    pub(crate) fingerprint: String,
    edited: Option<Vec<u32>>,
}

impl Regenerated {
    pub(crate) fn new(raw_spec: &RawValue, swaps: Vec<Swap>) -> Result<Self, ApiError> {
        let (spec, run) = regenerate(raw_spec)?;
        let mut result = Self {
            raw_spec: raw_spec.to_owned(),
            spec,
            run,
            swaps: Vec::new(),
            fingerprint: String::new(),
            edited: None,
        };
        result.replace_swaps(swaps)?;
        Ok(result)
    }

    pub(crate) fn replace_swaps(&mut self, swaps: Vec<Swap>) -> Result<(), ApiError> {
        let edited = (!swaps.is_empty())
            .then(|| edited_order(&self.spec, &self.run, &swaps).map_err(edits::swap_error))
            .transpose()?;
        let fingerprint = edits::fingerprint(&self.raw_spec, &self.run.plan.quotas, &swaps)?;
        self.edited = edited;
        self.swaps = swaps;
        self.fingerprint = fingerprint;
        Ok(())
    }

    pub(crate) fn kind(&self) -> &'static str {
        kind(&self.run)
    }

    pub(crate) fn wire_swaps(&self) -> Vec<Value> {
        self.swaps
            .iter()
            .map(|swap| {
                serde_json::json!({
                    "retainedSeed": swap.retained_seed,
                    "replacementSeed": swap.replacement_seed,
                })
            })
            .collect()
    }

    pub(crate) fn summary(&self) -> Value {
        serde_json::json!({
            "poolSize": self.spec.pool_size,
            "retained": self.run.retained.count,
            "missingSeeds": self.spec.pool_size - self.run.retained.count,
            "drawBudget": self.spec.budget,
            "swapCount": self.swaps.len(),
            "checks": response::checks(self.run.checks),
        })
    }

    pub(crate) fn evidence(&self) -> Value {
        let mut order = Sha256::new();
        for seed in self.edited.as_deref().unwrap_or(&self.run.shuffled_seeds) {
            order.update(seed.to_be_bytes());
        }
        let plan = response::plan(&self.run.plan).to_string();
        serde_json::json!({
            "checks": response::checks(self.run.checks),
            "specDigest": format!("{:x}", Sha256::digest(self.raw_spec.get().as_bytes())),
            "planDigest": format!("{:x}", Sha256::digest(plan.as_bytes())),
            "editedOrderDigest": format!("{:x}", order.finalize()),
        })
    }

    pub(crate) fn wire_run(&self) -> Result<Value, ApiError> {
        response::run(&self.run)
    }
}

pub(crate) async fn export(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, export_file).await
}

pub(crate) async fn replay(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate_with_limit(state, request, MAX_SYMBOL_FILE_BYTES, replay_file).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WireInputs {
    game_id: String,
    title: String,
    spec: Value,
    swaps: Value,
}

struct Inputs<'a> {
    game_id: String,
    title: String,
    raw_spec: &'a RawValue,
    raw_swaps: &'a RawValue,
    swaps: Vec<Swap>,
}

impl<'a> Inputs<'a> {
    fn read(fields: &mut Fields<'a, '_>) -> Result<Self, ApiError> {
        let game_id: String = request::property(fields, "gameId")?;
        let title: String = request::property(fields, "title")?;
        if !valid_game_id(&game_id) {
            return Err(request_error(ApiError::invalid_spec("/gameId")));
        }
        if !valid_title(&title) {
            return Err(request_error(ApiError::invalid_spec("/title")));
        }
        let raw_spec = fields.take("spec")?;
        let raw_swaps = fields.take("swaps")?;
        Ok(Self {
            game_id,
            title,
            raw_spec,
            raw_swaps,
            swaps: request::swaps(raw_swaps, "/swaps")?,
        })
    }

    fn wire(self) -> Result<WireInputs, ApiError> {
        Ok(WireInputs {
            game_id: self.game_id,
            title: self.title,
            spec: serde_json::from_str(self.raw_spec.get()).map_err(|_| ApiError::internal())?,
            swaps: serde_json::from_str(self.raw_swaps.get()).map_err(|_| ApiError::internal())?,
        })
    }

    fn order(&self, spec: &RunSpec, run: &Run) -> Result<String, ApiError> {
        if self.swaps.is_empty() {
            return response::pack(run.shuffled_seeds.iter().copied().map(u32::to_be_bytes));
        }
        let order = edited_order(spec, run, &self.swaps).map_err(edits::swap_error)?;
        response::pack(order.into_iter().map(u32::to_be_bytes))
    }
}

fn regenerate(raw_spec: &RawValue) -> Result<(RunSpec, Run), ApiError> {
    let (model, spec) = generation(raw_spec.get().as_bytes()).map_err(ApiError::under_spec)?;
    let admission = model
        .admit(spec.seed, spec.budget, spec.pool_size)
        .map_err(RunError::from)
        .map_err(|error| run_error(error).under_spec())?;
    response::preflight(admission, spec.budget, spec.pool_size)?;
    let run = model
        .run(&spec)
        .map_err(|error| run_error(error).under_spec())?;
    Ok((spec, run))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bundle {
    #[serde(flatten)]
    inputs: WireInputs,
    bundle_version: u32,
    kind: &'static str,
    fingerprint: String,
    shuffled_seeds: String,
    checks: Value,
    plan: Value,
}

#[derive(Serialize)]
struct Replay {
    #[serde(flatten)]
    inputs: WireInputs,
    fingerprint: String,
    run: Value,
}

fn kind(run: &Run) -> &'static str {
    if run.checks.all_pass() {
        "pool"
    } else {
        "diagnostic"
    }
}

fn export_file(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body).map_err(request_error)?;
    let inputs = Inputs::read(&mut fields).map_err(request_error)?;
    fields.finish().map_err(request_error)?;
    let (spec, run) = regenerate(inputs.raw_spec)?;
    response::encode_file(&Bundle {
        kind: kind(&run),
        fingerprint: edits::fingerprint(inputs.raw_spec, &run.plan.quotas, &inputs.swaps)?,
        shuffled_seeds: inputs.order(&spec, &run)?,
        checks: response::checks(run.checks),
        plan: response::plan(&run.plan),
        inputs: inputs.wire()?,
        bundle_version: BUNDLE_VERSION,
    })
}

fn replay_file(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body).map_err(request_error)?;
    let version: u32 = request::property(&mut fields, "bundleVersion")?;
    if version != BUNDLE_VERSION {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unsupported_bundle_version",
            "Open an Emotiona symbol bundle with bundleVersion 2.",
            Some("/bundleVersion"),
        ));
    }
    let inputs = Inputs::read(&mut fields).map_err(request_error)?;
    let declared_kind: String = request::property(&mut fields, "kind")?;
    let declared_fingerprint: String = request::property(&mut fields, "fingerprint")?;
    let declared_order: String = request::property(&mut fields, "shuffledSeeds")?;
    let declared_checks: Value = request::property(&mut fields, "checks")?;
    let plan = fields.take("plan")?;
    let mut plan_fields = Fields::new(plan, "/plan")?;
    let mut forecast = Fields::new(plan_fields.take("forecast")?, "/plan/forecast")?;
    request::versions(forecast.take("versions")?, "/plan/forecast/versions")
        .map_err(request_error)?;
    let declared_plan: Value = serde_json::from_str(plan.get())
        .map_err(|_| request_error(ApiError::invalid_spec("/plan")))?;
    fields.finish().map_err(request_error)?;

    let (spec, run) = regenerate(inputs.raw_spec)?;
    let fingerprint = edits::fingerprint(inputs.raw_spec, &run.plan.quotas, &inputs.swaps)?;
    let order = inputs.order(&spec, &run)?;
    // The generated evidence has the closed schema and canonical number and
    // base64 encodings. Exact equality verifies its types, values and order.
    for (matches, path) in [
        (declared_fingerprint == fingerprint, "/fingerprint"),
        (declared_kind == kind(&run), "/kind"),
        (declared_checks == response::checks(run.checks), "/checks"),
        (declared_plan == response::plan(&run.plan), "/plan"),
        (declared_order == order, "/shuffledSeeds"),
    ] {
        if !matches {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "bundle_mismatch",
                "Open the original export whose stored evidence matches regeneration.",
                Some(path),
            ));
        }
    }

    response::encode(&Replay {
        inputs: inputs.wire()?,
        fingerprint,
        run: response::run(&run)?,
    })
}

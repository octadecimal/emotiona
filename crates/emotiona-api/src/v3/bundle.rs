use axum::{
    extract::{Request, State},
    response::Response,
};
use emotiona_core::reels::{BUNDLE_VERSION, Run, WireDocument};
use serde::Serialize;
use serde_json::{Value, value::RawValue};

use super::{calculate, edit, problem, regenerate, request, response};
use crate::{
    ApiError, AppState,
    request::{Fields, game_id, valid_title},
    v2::response::checks,
};

pub(crate) async fn export(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, export_file).await
}

pub(crate) async fn replay(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::ReplayRequest, replay_file).await
}

struct Inputs<'a> {
    game_id: String,
    title: String,
    spec: &'a RawValue,
    swaps: &'a RawValue,
}

impl<'a> Inputs<'a> {
    fn read(fields: &mut Fields<'a, '_>) -> Result<Self, ApiError> {
        let game_id = game_id(fields)?;
        let title: String = request::property(fields, "title")?;
        if !valid_title(&title) {
            return Err(problem(
                "invalid_run_spec",
                "Enter a nonblank title of at most 512 UTF-16 code units.",
                "/title",
            ));
        }
        Ok(Self {
            game_id,
            title,
            spec: fields.take("spec")?,
            swaps: fields.take("swaps")?,
        })
    }

    fn wire(self) -> Result<WireInputs, ApiError> {
        Ok(WireInputs {
            game_id: self.game_id,
            title: self.title,
            spec: serde_json::from_str(self.spec.get()).map_err(|_| ApiError::internal())?,
            swaps: serde_json::from_str(self.swaps.get()).map_err(|_| ApiError::internal())?,
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WireInputs {
    game_id: String,
    title: String,
    spec: Value,
    swaps: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bundle {
    #[serde(flatten)]
    inputs: WireInputs,
    bundle_version: u8,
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
    let mut fields = request::envelope(body)?;
    let inputs = Inputs::read(&mut fields)?;
    let fingerprint = request::fingerprint(&mut fields)?;
    fields.finish()?;
    let (model, spec) = request::checked_spec(inputs.spec)?;
    let run = regenerate(&model, &spec, fingerprint.as_deref())?;
    let swaps = request::swaps(inputs.swaps)?;
    let edit = edit(&model, &spec, &run, &swaps)?;
    let shuffled_seeds = response::packed_seeds(edit.order())?;
    response::encode(
        WireDocument::Export,
        &Bundle {
            inputs: inputs.wire()?,
            bundle_version: BUNDLE_VERSION,
            kind: kind(&run),
            fingerprint: edit.fingerprint,
            shuffled_seeds,
            checks: checks(run.checks),
            plan: response::plan(&run.plan),
        },
    )
}

fn replay_file(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body)?;
    const VERSION_CODE: &str = "unsupported_bundle_version";
    if fields
        .take_optional("bundleVersion")
        .and_then(|value| value.get().parse::<u8>().ok())
        != Some(BUNDLE_VERSION)
    {
        return Err(problem(
            VERSION_CODE,
            "Open an Emotiona reel bundle with bundleVersion 3.",
            "/bundleVersion",
        ));
    }
    let inputs = Inputs::read(&mut fields)?;
    let declared_fingerprint = fields.take("fingerprint")?;
    let declared_kind = fields.take("kind")?;
    let declared_checks = fields.take("checks")?;
    let declared_order = fields.take("shuffledSeeds")?;
    let declared_plan = fields.take("plan")?;
    fields.finish()?;
    let mut plan_fields =
        Fields::bounded(declared_plan, "/plan", 12).map_err(|_| mismatch("/plan"))?;
    let forecast = plan_fields
        .take("forecast")
        .map_err(|_| mismatch("/plan"))?;
    let mut forecast =
        Fields::bounded(forecast, "/plan/forecast", 11).map_err(|_| mismatch("/plan"))?;
    request::versions(
        forecast.take_optional("versions"),
        "/plan/forecast/versions",
        VERSION_CODE,
    )?;
    let (model, spec) = request::spec(inputs.spec, VERSION_CODE).map_err(ApiError::under_spec)?;

    let run = regenerate(&model, &spec, None)?;
    let swaps = request::swaps(inputs.swaps)?;
    let edit = edit(&model, &spec, &run, &swaps)?;
    let order = response::packed_seeds(edit.order())?;
    let checks = checks(run.checks);
    let plan = response::plan(&run.plan);
    let expected_kind = Value::from(kind(&run));
    let fingerprint = Value::from(edit.fingerprint.as_str());
    let order = Value::from(order);
    for (declared, expected, path) in [
        (declared_plan, &plan, "/plan"),
        (declared_fingerprint, &fingerprint, "/fingerprint"),
        (declared_kind, &expected_kind, "/kind"),
        (declared_checks, &checks, "/checks"),
        (declared_order, &order, "/shuffledSeeds"),
    ] {
        if !matches_evidence(declared, expected) {
            return Err(mismatch(path));
        }
    }

    response::ordinary(&Replay {
        inputs: inputs.wire()?,
        fingerprint: edit.fingerprint,
        run: response::run(&run)?,
    })
}

fn mismatch(path: &str) -> ApiError {
    problem(
        "bundle_mismatch",
        "Open the original export whose stored evidence matches regeneration.",
        path,
    )
}

/// Compare against the generated schema without allocating a second tree for
/// arbitrary submitted data. Scalars include the exact unsigned integer token
/// and canonical base64 string. Object property order and JSON escapes may vary.
fn matches_evidence(raw: &RawValue, expected: &Value) -> bool {
    match expected {
        Value::Array(items) => {
            let Ok(actual) = request::array::<&RawValue>(raw, items.len()) else {
                return false;
            };
            actual.len() == items.len()
                && actual
                    .into_iter()
                    .zip(items)
                    .all(|(raw, value)| matches_evidence(raw, value))
        }
        Value::Object(values) => {
            let Ok(mut fields) = Fields::bounded(raw, "", values.len()) else {
                return false;
            };
            values.iter().all(|(key, value)| {
                fields
                    .take(key)
                    .is_ok_and(|raw| matches_evidence(raw, value))
            }) && fields.finish().is_ok()
        }
        Value::String(value) => serde_json::from_str::<std::borrow::Cow<'_, str>>(raw.get())
            .is_ok_and(|actual| actual == value.as_str()),
        Value::Number(value) => value
            .as_u64()
            .is_some_and(|expected| raw.get().parse::<u64>().ok() == Some(expected)),
        Value::Bool(value) => raw.get() == if *value { "true" } else { "false" },
        Value::Null => raw.get() == "null",
    }
}

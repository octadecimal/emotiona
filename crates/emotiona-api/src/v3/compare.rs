use axum::{
    extract::{Request, State},
    response::Response,
};
use emotiona_core::{
    reels::{RunSpec, ValidatedModel, WireDocument, admit_comparison},
    swaps::Swap,
    symbols::{ComparisonRun, compare as align},
};
use serde_json::{Value, json, value::RawValue};

use super::{calculate, edit, problem, regenerate, request, response, run_error};
use crate::{
    ApiError, AppState,
    request::{Fields, game_id},
    v2::{compare as legacy, request as legacy_request},
};

pub(crate) async fn compare(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, kernel).await
}

fn kernel(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body)?;
    let mut active =
        Fields::bounded(fields.take("active")?, "", 5).map_err(|error| error.under("/active"))?;
    let mut baseline = Fields::bounded(fields.take("baseline")?, "", 5)
        .map_err(|error| error.under("/baseline"))?;
    fields.finish()?;
    if game_id(&mut active).map_err(|error| error.under("/active"))?
        != game_id(&mut baseline).map_err(|error| error.under("/baseline"))?
    {
        return Err(problem(
            "different_games",
            "Select two runs belonging to the same game.",
            "/active/gameId",
        ));
    }

    let active = Leg::read(active).map_err(|error| error.under("/active"))?;
    let baseline = Leg::read(baseline).map_err(|error| error.under("/baseline"))?;
    if let (Leg::Reels(active), Leg::Reels(baseline)) = (&active, &baseline) {
        baseline
            .model
            .admit_run(&baseline.spec)
            .map_err(|error| run_error(error).under("/baseline/spec"))?;
        admit_comparison(
            (&active.model, &active.spec),
            (&baseline.model, &baseline.spec),
        )
        .map_err(|error| run_error(error).under("/active/spec"))?;
    }
    let (active, active_forecast) = active.generate().map_err(|error| error.under("/active"))?;
    let (baseline, baseline_forecast) = baseline
        .generate()
        .map_err(|error| error.under("/baseline"))?;
    let compared = align(active, baseline);
    let mut active = legacy::population(compared.active);
    let mut baseline = legacy::population(compared.baseline);
    active["forecast"] = active_forecast;
    baseline["forecast"] = baseline_forecast;
    response::ordinary(&json!({
        "keys": compared.keys.iter().map(ToString::to_string).collect::<Vec<_>>(),
        "active": active,
        "baseline": baseline,
        "sharedSeeds": compared.shared_seeds,
        "sharedPercent": compared.shared_percent.map(|value| value.to_string()),
        "candidateRtpDelta": compared.candidate_rtp_delta.map(|value| value.to_string()),
        "retainedRtpDelta": compared.retained_rtp_delta.map(|value| value.to_string()),
    }))
}

struct ReelLeg {
    model: ValidatedModel,
    spec: RunSpec,
    fingerprint: Option<String>,
    swaps: Vec<Swap>,
}

enum Leg<'a> {
    Legacy {
        generate: fn(&RawValue, &[Swap]) -> Result<ComparisonRun, ApiError>,
        spec: &'a RawValue,
        swaps: Vec<Swap>,
    },
    Reels(Box<ReelLeg>),
}

impl<'a> Leg<'a> {
    fn read(mut fields: Fields<'a, '_>) -> Result<Self, ApiError> {
        let version = match fields.take_optional("apiVersion").map(RawValue::get) {
            Some(version @ ("1" | "2" | "3")) => version,
            _ => {
                return Err(problem(
                    "unsupported_api_version",
                    "Use comparison input version 1, 2 or 3.",
                    "/apiVersion",
                ));
            }
        };
        let raw_spec = fields.take("spec")?;
        let raw_swaps = fields.take("swaps")?;
        if version == "3" {
            let fingerprint = request::fingerprint(&mut fields)?;
            fields.finish()?;
            let (model, spec) = request::checked_spec(raw_spec)?;
            return Ok(Self::Reels(Box::new(ReelLeg {
                model,
                spec,
                fingerprint,
                swaps: request::swaps(raw_swaps)?,
            })));
        }
        fields.finish()?;
        let generate = if version == "1" {
            legacy::fixed
        } else {
            check_legacy_versions(raw_spec)?;
            legacy::symbols
        };
        Ok(Self::Legacy {
            generate,
            spec: raw_spec,
            swaps: request::swaps(raw_swaps)?,
        })
    }

    fn generate(self) -> Result<(ComparisonRun, Value), ApiError> {
        match self {
            Self::Legacy {
                generate,
                spec,
                swaps,
            } => Ok((generate(spec, &swaps)?, Value::Null)),
            Self::Reels(side) => {
                let mut run = regenerate(&side.model, &side.spec, side.fingerprint.as_deref())?;
                let edited = edit(&side.model, &side.spec, &run, &side.swaps)?;
                if let Some(order) = edited.order {
                    run.shuffled_seeds = order;
                }
                let forecast = response::forecast(&run.plan.forecast);
                Ok((run.into(), forecast))
            }
        }
    }
}

fn check_legacy_versions(raw: &RawValue) -> Result<(), ApiError> {
    let mut fields = Fields::new(raw, "/spec")?;
    let path = "/spec/versions";
    let valid = fields
        .take_optional("versions")
        .is_some_and(|versions| legacy_request::versions(versions, path).is_ok());
    if !valid {
        return Err(problem(
            "unsupported_api_version",
            "Submit versions api 2, engine 2, estimator 1 and fitter 1.",
            path,
        ));
    }
    Ok(())
}

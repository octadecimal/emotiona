use axum::{
    extract::{Request, State},
    http::{StatusCode, header::CONTENT_TYPE},
    response::Response,
};
use emotiona_core::{
    reels::{Error, Run, RunError, RunSpec, SwapError, ValidatedModel, WireDocument, edited_order},
    swaps::Swap,
    symbols,
};
use serde_json::{json, value::RawValue};

use crate::{ApiError, AppState, handle_with_limit, request::json_body, v2};

pub(crate) mod bundle;
mod compare;
pub(crate) mod request;
mod response;
mod search;

pub(super) use bundle::{export, replay};
pub(super) use compare::compare;
pub(super) use search::search;

pub(super) async fn forecast(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, |body| {
        let forecast = request::forecast(body)?.forecast().map_err(model_error)?;
        response::ordinary(&response::forecast(&forecast))
    })
    .await
}

pub(super) async fn plan(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, |body| {
        let (model, spec) = request::spec(root(body)?, "unsupported_api_version")?;
        let plan = model.plan(&spec).map_err(run_error)?;
        response::ordinary(&response::plan(&plan))
    })
    .await
}

pub(super) async fn run(State(state): State<AppState>, req: Request) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, |body| {
        let (model, spec) = request::spec(root(body)?, "unsupported_api_version")?;
        let run = model.run(&spec).map_err(run_error)?;
        response::ordinary(&response::run(&run)?)
    })
    .await
}

pub(super) async fn detail(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, |body| {
        let mut fields = request::envelope(body)?;
        let raw = fields.take("spec")?;
        let seed = request::property(&mut fields, "seed")?;
        let fingerprint = request::fingerprint(&mut fields)?;
        fields.finish()?;
        let (model, spec) = request::checked_spec(raw)?;
        let plan = model
            .plan(&spec)
            .map_err(|error| run_error(error).under_spec())?;
        verify_fingerprint(fingerprint.as_deref(), || {
            model.original_fingerprint(&spec, &plan)
        })?;
        let detail = model.inspect_draw(&spec, seed).map_err(|error| {
            let seed_out_of_range = error == Error::SeedOutOfRange;
            let problem = model_error(error);
            if seed_out_of_range {
                problem
            } else {
                problem.under_spec()
            }
        })?;
        response::ordinary(&response::detail(&detail))
    })
    .await
}

pub(super) async fn swaps(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, WireDocument::Request, |body| {
        let mut fields = request::envelope(body)?;
        let raw = fields.take("spec")?;
        let raw_swaps = fields.take("swaps")?;
        let fingerprint = request::fingerprint(&mut fields)?;
        fields.finish()?;
        let (model, spec) = request::checked_spec(raw)?;
        let run = regenerate(&model, &spec, fingerprint.as_deref())?;
        let swaps = request::swaps(raw_swaps)?;
        let edit = edit(&model, &spec, &run, &swaps)?;
        let order = response::packed_seeds(edit.order())?;
        response::ordinary(&json!({"fingerprint": edit.fingerprint, "shuffledSeeds": order}))
    })
    .await
}

async fn calculate(
    state: AppState,
    req: Request,
    document: WireDocument,
    kernel: impl FnOnce(&[u8]) -> Result<Response, ApiError> + Send + 'static,
) -> Result<Response, ApiError> {
    let content_type = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<mime::Mime>().ok());
    if content_type.is_some_and(|value| {
        value
            .params()
            .any(|(key, value)| key == mime::CHARSET && value != mime::UTF_8)
    }) {
        return Err(ApiError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "Send UTF-8 application/json.",
            None,
        ));
    }
    handle_with_limit(
        req,
        Some(state.run_limit),
        state.run_gate,
        document.max_bytes(),
        kernel,
    )
    .await
    .map_err(|mut error| {
        if error.body.code == "request_too_large" && error.body.path.is_none() {
            error.body.message = format!(
                "Send a JSON document of at most {} uncompressed UTF-8 bytes.",
                document.max_bytes()
            );
            error.body.path = Some(String::new());
        }
        if error.body.code == "invalid_run_spec" {
            error.body.message =
                "Correct the indicated field to match the submitted API specification.".into();
        }
        if let Some(path) = &mut error.body.path
            && let Some((offset, _)) = path.char_indices().nth(1024)
        {
            path.truncate(path[..offset].rfind('/').unwrap_or_default());
        }
        error
    })
}

fn root(body: &[u8]) -> Result<&RawValue, ApiError> {
    json_body(body).map_err(|mut error| {
        error.body.path = Some(String::new());
        error
    })
}

fn problem(code: &'static str, message: impl Into<String>, path: &str) -> ApiError {
    ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, code, message, Some(path))
}

fn run_error(error: RunError) -> ApiError {
    match error {
        RunError::Model(error) => model_error(error),
        RunError::Planning(error) => v2::run_error(error),
        error => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            error.code(),
            error.to_string(),
            error.path(),
        ),
    }
}

fn model_error(error: Error) -> ApiError {
    let code = error.code();
    let path = match &error {
        Error::Model(symbols::Error::Limit {
            path: "/budget" | "/poolSize",
            ..
        }) => error.path().map(str::to_owned),
        Error::Model(symbols::Error::Limit { .. }) => Some("/model".into()),
        Error::Model(symbols::Error::InvalidModel { path, .. }) => Some(format!("/model{path}")),
        _ => error.path().map(str::to_owned),
    };
    let status = match code {
        "retry_exhausted" | "internal_error" => StatusCode::INTERNAL_SERVER_ERROR,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    ApiError::new(status, code, error.to_string(), path.as_deref())
}

fn regenerate(
    model: &ValidatedModel,
    spec: &RunSpec,
    expected: Option<&str>,
) -> Result<Run, ApiError> {
    let run = model
        .run(spec)
        .map_err(|error| run_error(error).under_spec())?;
    verify_fingerprint(expected, || model.run_fingerprint(spec, &run, &[]))?;
    Ok(run)
}

fn verify_fingerprint(
    expected: Option<&str>,
    original: impl FnOnce() -> String,
) -> Result<(), ApiError> {
    if expected.is_some_and(|expected| expected != original()) {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "stale_run",
            "Reload the original submission before applying this request.",
            Some("/runFingerprint"),
        ));
    }
    Ok(())
}

struct Edited<'a> {
    original: &'a [u32],
    order: Option<Vec<u32>>,
    fingerprint: String,
}

impl Edited<'_> {
    fn order(&self) -> &[u32] {
        self.order.as_deref().unwrap_or(self.original)
    }
}

fn edit<'a>(
    model: &ValidatedModel,
    spec: &RunSpec,
    run: &'a Run,
    swaps: &[Swap],
) -> Result<Edited<'a>, ApiError> {
    let order = (!swaps.is_empty())
        .then(|| edited_order(spec, run, swaps))
        .transpose()
        .map_err(|error| {
            let path = match error {
                SwapError::InvalidPair { index } => format!("/swaps/{index}"),
                SwapError::Limit => "/swaps".into(),
            };
            problem("invalid_swap", error.to_string(), &path)
        })?;
    Ok(Edited {
        original: &run.shuffled_seeds,
        order,
        fingerprint: model.run_fingerprint(spec, run, swaps),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exhausting_reel_draw_retries_produces_a_typed_calculation_failure() {
        let error = run_error(Error::from(symbols::Error::RetryExhausted).into());
        assert_eq!(error.status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(error.body.code, "retry_exhausted");
        assert_eq!(error.body.path, None);
    }
}

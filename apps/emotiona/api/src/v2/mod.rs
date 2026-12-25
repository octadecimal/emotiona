use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use emotiona_core::symbols::{
    ESTIMATOR_REVISION, Error, FITTER_REVISION, RunError, RunSpec, Support, ValidatedModel,
};
use serde::Serialize;

use crate::{ApiError, AppState, MAX_REQUEST_BYTES, UnsupportedQuota, handle_with_limit};

pub(crate) mod bundle;
pub(super) mod compare;
pub(super) mod edits;
pub(crate) mod request;
pub(super) mod response;
mod search;

pub(super) use bundle::{export, replay};
pub(super) use compare::compare;
pub(super) use edits::{detail, swaps};
pub(super) use search::search;

#[derive(Serialize)]
struct Versions {
    api: u8,
    engine: u8,
    estimator: u8,
    fitter: u8,
}

const VERSIONS: Versions = Versions {
    api: 2,
    engine: 2,
    estimator: ESTIMATOR_REVISION,
    fitter: FITTER_REVISION,
};

impl Versions {
    fn fields(&self) -> [(&'static str, u8); 4] {
        [
            ("api", self.api),
            ("engine", self.engine),
            ("estimator", self.estimator),
            ("fitter", self.fitter),
        ]
    }
}

pub(super) async fn forecast(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, |body| {
        let model = ValidatedModel::new(request::forecast(body).map_err(request_error)?)
            .map_err(model_error)?;
        response::preflight(model.forecast_admission(), 0, 0)?;
        let forecast = model.forecast().map_err(model_error)?;
        response::encode(&response::forecast(&forecast))
    })
    .await
}

pub(super) async fn plan(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, |body| {
        let (model, spec) = generation(body)?;
        let plan = model.plan(&spec).map_err(run_error)?;
        response::encode(&response::plan(&plan))
    })
    .await
}

pub(super) async fn run(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, |body| {
        let (model, spec) = generation(body)?;
        let admission = model
            .admit(spec.seed, spec.budget, spec.pool_size)
            .map_err(RunError::from)
            .map_err(run_error)?;
        response::preflight(admission, spec.budget, spec.pool_size)?;
        let run = model.run(&spec).map_err(run_error)?;
        response::encode(&response::run(&run)?)
    })
    .await
}

async fn calculate(
    state: AppState,
    request: Request,
    kernel: impl FnOnce(&[u8]) -> Result<Response, ApiError> + Send + 'static,
) -> Result<Response, ApiError> {
    calculate_with_limit(state, request, MAX_REQUEST_BYTES, kernel).await
}

async fn calculate_with_limit(
    state: AppState,
    request: Request,
    limit: usize,
    kernel: impl FnOnce(&[u8]) -> Result<Response, ApiError> + Send + 'static,
) -> Result<Response, ApiError> {
    handle_with_limit(
        request,
        Some(state.run_limit),
        state.run_gate,
        limit,
        kernel,
    )
    .await
    .map_err(|mut error| {
        if let Some(path) = &mut error.body.path {
            while path.chars().count() > 1024 {
                path.truncate(path.rfind('/').unwrap_or_default());
            }
        }
        error
    })
}

fn generation(body: &[u8]) -> Result<(ValidatedModel, RunSpec), ApiError> {
    let (model, spec) = request::generation(body).map_err(request_error)?;
    Ok((ValidatedModel::new(model).map_err(model_error)?, spec))
}

fn request_error(mut error: ApiError) -> ApiError {
    if error.body.code == "invalid_run_spec" {
        error.body.message =
            "Correct the indicated field to match the v2 symbol specification.".into();
    }
    error
}

fn model_error(error: Error) -> ApiError {
    match error {
        Error::Limit { .. } => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "model_limit",
            error.to_string(),
            Some("/model"),
        ),
        Error::InvalidModel { .. } => run_error(error.into()).under("/model"),
        _ => run_error(error.into()),
    }
}

pub(crate) fn run_error(error: RunError) -> ApiError {
    let status = match error.code() {
        "retry_exhausted" | "internal_error" => StatusCode::INTERNAL_SERVER_ERROR,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    let mut api = ApiError::new(status, error.code(), error.to_string(), error.path());
    if let RunError::UnsuppliedQuota { key, support } = error {
        let support = match support {
            Support::Unseen => "unseen",
            Support::Impossible => "impossible",
            Support::Supported { .. } => return ApiError::internal(),
        };
        api.body.unsupported_quota = Some(Box::new(UnsupportedQuota {
            key: key.to_string(),
            support,
        }));
    }
    api
}

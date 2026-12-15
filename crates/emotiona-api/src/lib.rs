use axum::{
    Json, Router,
    body::to_bytes,
    extract::Request,
    http::{StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
    routing::{any, post},
};
use emotiona_core::{RunError, evaluate_with_trace, plan};
use serde::Serialize;
use std::error::Error as _;

mod request;
mod response;

const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

pub fn router() -> Router {
    Router::new()
        .route("/api/v1/plan", post(plan_request))
        .route("/api/v1/runs", post(run_request))
        .route("/api", any(unknown_api_route))
        .route("/api/", any(unknown_api_route))
        .route("/api/{*path}", any(unknown_api_route))
        .method_not_allowed_fallback(|| async {
            ApiError::new(
                StatusCode::METHOD_NOT_ALLOWED,
                "invalid_run_spec",
                "Send a POST request to this endpoint.",
                None,
            )
        })
}

async fn plan_request(request: Request) -> Result<Response, ApiError> {
    serve(request, |spec| encode(&response::Plan::from(plan(&spec)?))).await
}

async fn run_request(request: Request) -> Result<Response, ApiError> {
    serve(request, |spec| {
        let mut draw_buckets = Vec::with_capacity(spec.budget as usize);
        let run = evaluate_with_trace(&spec, |bucket| draw_buckets.push(bucket))?;
        encode(&response::Run::new(run, draw_buckets))
    })
    .await
}

async fn serve(
    request: Request,
    calculate: impl FnOnce(emotiona_core::RunSpec) -> Result<Response, ApiError> + Send + 'static,
) -> Result<Response, ApiError> {
    let mut content_types = request.headers().get_all(CONTENT_TYPE).iter();
    let content_type = content_types
        .next()
        .and_then(|header| header.to_str().ok())
        .and_then(|value| value.parse::<mime::Mime>().ok());
    if content_types.next().is_some()
        || !content_type.is_some_and(|value| value.essence_str() == "application/json")
    {
        return Err(ApiError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "Send application/json with a UTF-8 body.",
            None,
        ));
    }
    let body = to_bytes(request.into_body(), MAX_REQUEST_BYTES)
        .await
        .map_err(|error| {
            if error
                .source()
                .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
            {
                ApiError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "request_too_large",
                    "Send only the run inputs in a body of at most 64 KiB.",
                    None,
                )
            } else {
                ApiError::internal()
            }
        })?;

    tokio::task::spawn_blocking(move || calculate(request::decode(&body)?))
        .await
        .map_err(|_| ApiError::internal())?
}

fn encode(value: &impl Serialize) -> Result<Response, ApiError> {
    let bytes = serde_json::to_vec(value).map_err(|_| ApiError::internal())?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err(ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "response_too_large",
            "Retry with a smaller draw budget or pool size.",
            None,
        ));
    }
    Ok(([(CONTENT_TYPE, "application/json")], bytes).into_response())
}

async fn unknown_api_route(request: Request) -> ApiError {
    let mut segments = request.uri().path().split('/').skip(2);
    if let (Some(version), Some("plan" | "runs"), None) =
        (segments.next(), segments.next(), segments.next())
        && !version.is_empty()
        && version != "v1"
    {
        return ApiError::new(
            StatusCode::NOT_FOUND,
            "unsupported_api_version",
            "Use the corresponding /api/v1/ route.",
            None,
        );
    }
    ApiError::new(
        StatusCode::NOT_FOUND,
        "invalid_run_spec",
        "Use /api/v1/plan or /api/v1/runs.",
        None,
    )
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    body: ErrorBody,
}

#[derive(Debug, Serialize)]
struct ErrorBody {
    code: &'static str,
    message: &'static str,
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bucket: Option<usize>,
}

impl ApiError {
    fn new(
        status: StatusCode,
        code: &'static str,
        message: &'static str,
        path: Option<&str>,
    ) -> Self {
        Self {
            status,
            body: ErrorBody {
                code,
                message,
                path: path.map(str::to_owned),
                bucket: None,
            },
        }
    }

    fn malformed_json() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "malformed_json",
            "Send a single valid JSON value with unique property names.",
            None,
        )
    }

    fn invalid_spec(path: impl AsRef<str>) -> Self {
        Self::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_run_spec",
            "Correct the indicated field to match the v1 run specification.",
            Some(path.as_ref()),
        )
    }

    fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "Retry the request or report the failure if it persists.",
            None,
        )
    }
}

impl From<RunError> for ApiError {
    fn from(error: RunError) -> Self {
        let (code, message, path, bucket) = match error {
            RunError::EmptyPool => (
                "empty_pool",
                "Request at least one retained seed.",
                Some("/poolSize"),
                None,
            ),
            RunError::InfeasibleTargets => (
                "infeasible_targets",
                "Revise the RTP and hit targets or pool size.",
                None,
                None,
            ),
            RunError::InvalidQuotaTotal => (
                "invalid_quota_total",
                "Make the fixed counts total the pool size or use fitted quotas.",
                Some("/quotas/counts"),
                None,
            ),
            RunError::InvalidThresholds => (
                "invalid_thresholds",
                "Use nondecreasing probabilities in [0, 1] ending at 1.",
                Some("/thresholds"),
                None,
            ),
            RunError::UnsuppliedQuota { bucket } => (
                "unsupplied_quota",
                "Give the affected bucket positive probability or remove its quota.",
                Some("/thresholds"),
                Some(bucket),
            ),
            RunError::EstimateOverflow => (
                "estimate_overflow",
                "Increase the limiting bucket's probability or reduce its quota.",
                Some("/thresholds"),
                None,
            ),
            RunError::SeedRangeOverflow => (
                "seed_range_overflow",
                "Lower the starting seed or draw budget.",
                Some("/seed"),
                None,
            ),
        };
        let mut result = Self::new(StatusCode::UNPROCESSABLE_ENTITY, code, message, path);
        result.body.bucket = bucket;
        result
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(ErrorEnvelope { error: self.body })).into_response()
    }
}

#[derive(Serialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_serialized_response_inclusively() {
        // A valid v1 response fits under the cap even at both maximum array lengths.
        // Exercise the same encoder directly to cover the exact enforced boundary.
        let value = "a".repeat(MAX_RESPONSE_BYTES - 2);
        let response = encode(&value).unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CONTENT_TYPE], "application/json");
        let error = encode(&(value + "a")).unwrap_err();
        assert_eq!(error.status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(error.body.code, "response_too_large");
    }
}

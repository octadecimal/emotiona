use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{
        HeaderValue, StatusCode,
        header::{ALLOW, CACHE_CONTROL, CONTENT_TYPE, RETRY_AFTER},
    },
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use emotiona_core::{
    RunError,
    comparison::compare,
    evaluate_with_trace, plan,
    search::{SearchError, search},
    swaps::{SwapError, apply_swaps, evaluate_edited},
};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::{
    error::Error as _,
    fmt, io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpListener, sync::Semaphore};
use tower::ServiceExt as _;
use tower_http::services::{ServeDir, ServeFile};

mod request;
mod response;

const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
/// Seconds a client should wait before resending a request that got `service_busy`.
pub const RETRY_AFTER_SECONDS: u32 = 1;

/// How the service is assembled.
#[derive(Clone, Debug)]
pub struct Config {
    /// Directory holding the built Studio. `None` serves the API only.
    pub static_dir: Option<PathBuf>,
    /// Release label reported by `/api/health`.
    pub release: String,
    /// One permit per run that may compute at the same time.
    pub run_limit: Arc<Semaphore>,
    /// Test hook, called on the blocking thread once a run holds its permit and
    /// before it computes. Production never sets it.
    #[doc(hidden)]
    pub run_gate: Option<RunGate>,
}

/// A callback that tests use to hold a run at a known point.
#[derive(Clone)]
pub struct RunGate(Arc<dyn Fn() + Send + Sync>);

impl RunGate {
    pub fn new(gate: impl Fn() + Send + Sync + 'static) -> Self {
        Self(Arc::new(gate))
    }
}

impl fmt::Debug for RunGate {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("RunGate(..)")
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            static_dir: None,
            release: "dev".into(),
            run_limit: Arc::new(Semaphore::new(default_run_limit() as usize)),
            run_gate: None,
        }
    }
}

/// One fewer than the available cores, but at least one.
pub fn default_run_limit() -> u32 {
    std::thread::available_parallelism()
        .map_or(1, |cores| cores.get().saturating_sub(1).max(1))
        .try_into()
        .unwrap_or(u32::MAX)
}

#[derive(Clone)]
struct AppState {
    release: Arc<str>,
    run_limit: Arc<Semaphore>,
    run_gate: Option<RunGate>,
}

/// Serves `config` on `listener` until `shutdown` resolves, then drains.
///
/// Draining stops accepting connections, lets in-flight requests finish and
/// waits for every run to return its slot, including runs whose client has
/// gone. It counts the slots as `config.run_limit` holds them when this is
/// called, so pass a limit with no slot in use. Returns `Ok(true)` when the
/// drain finished within `drain` of the signal and `Ok(false)` when it did not.
pub async fn serve(
    listener: TcpListener,
    config: Config,
    shutdown: impl Future<Output = ()> + Send + 'static,
    drain: Duration,
) -> io::Result<bool> {
    let run_limit = config.run_limit.clone();
    let slots = u32::try_from(run_limit.available_permits()).unwrap_or(u32::MAX);
    let (stop_sent, stopped) = tokio::sync::oneshot::channel();
    let server = axum::serve(listener, app(config)).with_graceful_shutdown(async move {
        shutdown.await;
        eprintln!("draining");
        let _ = stop_sent.send(());
    });
    let drained = async {
        server.await?;
        let _all_runs = run_limit
            .acquire_many(slots)
            .await
            .map_err(io::Error::other)?;
        Ok::<(), io::Error>(())
    };
    let deadline = async {
        match stopped.await {
            Ok(()) => tokio::time::sleep(drain).await,
            Err(_) => std::future::pending().await,
        }
    };
    tokio::select! {
        result = drained => result.map(|()| true),
        () = deadline => Ok(false),
    }
}

/// The API alone, with the default release and run limit.
pub fn router() -> Router {
    app(Config::default())
}

pub fn app(config: Config) -> Router {
    let state = AppState {
        release: config.release.into(),
        run_limit: config.run_limit,
        run_gate: config.run_gate,
    };
    let router = Router::new()
        .route(
            "/api/health",
            get(health).fallback(|| async {
                let mut response = ApiError::new(
                    StatusCode::METHOD_NOT_ALLOWED,
                    "method_not_allowed",
                    "Send a GET request to this endpoint.",
                    None,
                )
                .into_response();
                response
                    .headers_mut()
                    .insert(ALLOW, HeaderValue::from_static("GET, HEAD"));
                response
            }),
        )
        .route("/api/v1/plan", post(plan_request))
        .route("/api/v1/runs", post(run_request))
        .route("/api/v1/search", post(search_request))
        .route("/api/v1/swaps", post(swap_request))
        .route("/api/v1/compare", post(compare_request))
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
        });
    match config.static_dir {
        Some(dir) => {
            let files = Arc::new(StaticFiles::new(&dir));
            router.fallback(move |request: Request| async move { files.serve(request).await })
        }
        None => router,
    }
    .with_state(state)
}

#[derive(Serialize)]
struct Health<'a> {
    status: &'static str,
    release: &'a str,
}

async fn health(State(state): State<AppState>) -> Result<Response, ApiError> {
    let mut response = encode(&Health {
        status: "ok",
        release: &state.release,
    })?;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

/// The built Studio. Hashed assets are immutable, everything else is
/// revalidated, and unknown client routes get the index page.
struct StaticFiles {
    assets: ServeDir,
    pages: ServeDir<ServeFile>,
}

impl StaticFiles {
    fn new(dir: &Path) -> Self {
        Self {
            assets: ServeDir::new(dir),
            pages: ServeDir::new(dir).fallback(ServeFile::new(dir.join("index.html"))),
        }
    }

    async fn serve(&self, request: Request) -> Response {
        // `ServeDir` decodes and normalizes the path, so an API prefix written as
        // `/%61pi`, `//api` or `/./api` must be caught here and kept off the disk.
        let decoded = percent_decode_str(request.uri().path()).decode_utf8_lossy();
        let segments: Vec<&str> = decoded
            .split('/')
            .filter(|segment| !segment.is_empty() && *segment != ".")
            .collect();
        if segments.first() == Some(&"api") {
            return unknown_api(&format!("/{}", segments.join("/"))).into_response();
        }
        let is_asset = request.uri().path().starts_with("/assets/");
        let served = if is_asset {
            self.assets
                .clone()
                .oneshot(request)
                .await
                .map(|r| r.map(Body::new))
        } else {
            self.pages
                .clone()
                .oneshot(request)
                .await
                .map(|r| r.map(Body::new))
        };
        let Ok(mut response) = served; // `ServeDir` never fails.
        let found = response.status().is_success() || response.status() == StatusCode::NOT_MODIFIED;
        let cache_control = match (found, is_asset) {
            (true, true) => Some("public, max-age=31536000, immutable"),
            (true, false) => Some("no-cache"),
            (false, true) => Some("no-store"),
            (false, false) => None,
        };
        if let Some(value) = cache_control {
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static(value));
        }
        response
    }
}

async fn plan_request(request: Request) -> Result<Response, ApiError> {
    handle(request, None, None, |body| {
        let spec = request::decode(body)?;
        encode(&response::Plan::from(plan(&spec)?))
    })
    .await
}

async fn run_request(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, |body| {
        let spec = request::decode(body)?;
        let mut draw_buckets = Vec::with_capacity(spec.budget as usize);
        let run = evaluate_with_trace(&spec, |bucket| draw_buckets.push(bucket))?;
        encode(&response::Run::new(run, draw_buckets))
    })
    .await
}

async fn search_request(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, |body| {
        let spec = request::decode(body)?;
        let result = search(&spec).map_err(|error| match error {
            SearchError::InvalidRun(error) => ApiError::from(error),
            SearchError::BudgetBelowPool { .. } => ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "budget_below_pool",
                "Raise the draw budget or reduce the retained pool size before testing changed odds.",
                Some("/budget"),
            ),
        })?;
        encode(&response::Search::from(result))
    })
    .await
}

async fn swap_request(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, |body| {
        let request::EditedSpec { spec, swaps } = request::decode_swaps(body)?;
        let result = apply_swaps(&spec, &swaps).map_err(|error| ApiError::from_swap(error, ""))?;
        encode(&response::Swaps {
            shuffled_seeds: result.shuffled_seeds,
            fingerprint: result.fingerprint,
        })
    })
    .await
}

async fn compare_request(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, |body| {
        let (active, baseline) = request::decode_compare(body)?;
        let active = evaluate_edited(&active.spec, &active.swaps)
            .map_err(|error| ApiError::from_swap(error, "/active"))?;
        let baseline = evaluate_edited(&baseline.spec, &baseline.swaps)
            .map_err(|error| ApiError::from_swap(error, "/baseline"))?;
        encode(&response::Comparison::new(
            compare(&active, &baseline),
            &active,
            &baseline,
        ))
    })
    .await
}

async fn handle(
    request: Request,
    run_limit: Option<Arc<Semaphore>>,
    run_gate: Option<RunGate>,
    calculate: impl FnOnce(&[u8]) -> Result<Response, ApiError> + Send + 'static,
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

    // The permit moves into the blocking task, so a run keeps its slot until it
    // finishes even if the client disconnects and this future is dropped.
    let permit = run_limit
        .map(|limit| limit.try_acquire_owned().map_err(|_| ApiError::busy()))
        .transpose()?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        if let Some(RunGate(gate)) = run_gate {
            gate();
        }
        calculate(&body)
    })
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
    unknown_api(request.uri().path())
}

fn unknown_api(path: &str) -> ApiError {
    let mut segments = path.split('/').skip(2);
    if let (Some(version), Some("plan" | "runs" | "search" | "swaps" | "compare"), None) =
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
        "Use /api/v1/plan, /api/v1/runs, /api/v1/search, /api/v1/swaps or /api/v1/compare.",
        None,
    )
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    body: ErrorBody,
    retry_after: Option<u32>,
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
            retry_after: None,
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

    fn under(mut self, prefix: &str) -> Self {
        self.body.path = self.body.path.map(|path| format!("{prefix}{path}"));
        self
    }

    fn from_swap(error: SwapError, path: &str) -> Self {
        match error {
            SwapError::Run(error) => Self::from(error).under(&format!("{path}/spec")),
            SwapError::InvalidPair { index } => Self::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_swap",
                "Choose a retained seed and a discarded seed from the same payout bucket.",
                Some(&format!("{path}/swaps/{index}")),
            ),
        }
    }

    fn mismatched_game_ids() -> Self {
        Self::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "mismatched_game_ids",
            "Choose a baseline run from the same game as the active run.",
            Some("/baseline/gameId"),
        )
    }

    fn busy() -> Self {
        let mut error = Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "service_busy",
            "The service is busy with other runs. Retry after a short wait.",
            None,
        );
        error.retry_after = Some(RETRY_AFTER_SECONDS);
        error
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
        let mut response = (self.status, Json(ErrorEnvelope { error: self.body })).into_response();
        if let Some(seconds) = self.retry_after {
            response.headers_mut().insert(RETRY_AFTER, seconds.into());
        }
        response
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

//! Root-only read-only operational telemetry (`GET /api/admin/ops`).

use std::{
    collections::{HashMap, HashSet},
    fs,
};

use axum::{
    Extension, Json,
    extract::State,
    response::{IntoResponse, Response},
    routing::{MethodRouter, get},
};
use emotiona_export::visual_kit::{
    MAX_ACCOUNT_ASSET_BYTES, MAX_ACCOUNT_ASSETS, MAX_GAME_ASSET_BYTES, MAX_GAME_ASSETS,
};
use rusqlite::{Transaction, TransactionBehavior};
use serde::Serialize;
use tokio::sync::Semaphore;

use crate::{
    ApiError, AppState, Auth,
    auth::{
        CurrentAccount,
        admin::{finish, require_root},
        http::UNKNOWN_CLIENT,
        limits::{ADDRESS_LIMIT, Key, RateLimitSnapshot, USERNAME_LIMIT, WINDOW_SECONDS},
        sessions::{ABSOLUTE_SECONDS, IDLE_SECONDS, parse_role},
    },
    jobs::{
        self, Checkpoints, EPHEMERAL_TOTAL_QUEUED, EPHEMERAL_TOTAL_ROWS, INSTALLATION_SLOTS,
        TOTAL_BATCHES_PER_MINUTE, TOTAL_INPUTS_PER_MINUTE, TOTAL_QUEUED, TOTAL_ROWS,
        WARM_CHECKPOINTS, retention,
    },
};

pub(crate) const PATH: &str = "/api/admin/ops";

const SCHEMA_VERSION: u32 = 1;
const MAX_JOBS: usize = 50;
const MAX_WORKER_FAILURES: usize = 50;
const MAX_SESSIONS: usize = 100;
const MAX_LOGIN_EVENTS: usize = 50;
const MAX_ACTIVE_BUCKETS: usize = 100;
const MAX_AUTH_FAILURES: usize = 50;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpsSnapshot {
    schema_version: u32,
    server: ServerSection,
    workers: WorkersSection,
    storage: StorageSection,
    auth: AuthSection,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerSection {
    release: String,
    started_at: i64,
    now: i64,
    uptime_seconds: u64,
    sqlite: SqliteMetrics,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SqliteMetrics {
    page_count: u64,
    page_size: u64,
    freelist_count: u64,
    database_bytes: u64,
    freelist_bytes: u64,
    wal_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkersSection {
    run_slots: RunSlots,
    worker_slots: WorkerSlots,
    budgets: WorkerBudgets,
    queue: QueueMetrics,
    counts_by_kind: CountsByKind,
    recent_failures: Vec<WorkerFailureSummary>,
    jobs: Vec<JobTelemetry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RunSlots {
    in_use: u32,
    capacity: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkerSlots {
    active: u64,
    cap: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkerBudgets {
    work_batches_per_minute: u64,
    work_batches_cap: u64,
    input_submissions_per_minute: u64,
    input_submissions_cap: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QueueMetrics {
    real_active: u64,
    real_cap: u64,
    real_retained_rows: u64,
    real_rows_cap: u64,
    ephemeral_active: u64,
    ephemeral_cap: u64,
    ephemeral_retained_rows: u64,
    ephemeral_rows_cap: u64,
    warm_checkpoints: u64,
    warm_checkpoints_cap: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct JobStateCounts {
    queued: u64,
    running: u64,
    paused: u64,
    succeeded: u64,
    failed: u64,
    cancelled: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct CountsByKind {
    generation: JobStateCounts,
    optimizer: JobStateCounts,
    sweep: JobStateCounts,
    stub: JobStateCounts,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkerFailureSummary {
    reason: String,
    count: u64,
    latest_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobTelemetry {
    id: String,
    owner: String,
    kind: &'static str,
    driver: Option<String>,
    ephemeral: bool,
    state: String,
    cursor: u32,
    seed_count: u32,
    reserved_bytes: u64,
    batches: u32,
    created_at: i64,
    last_claim_at: Option<i64>,
    lease_until: Option<i64>,
    expires_at: Option<i64>,
    failure: Option<String>,
    bookmarked: bool,
    rate_per_second: Option<u64>,
    rate_unit: Option<&'static str>,
    last_heartbeat_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageSection {
    real_quota: RealQuota,
    ephemeral_quota: EphemeralQuota,
    leases: LeaseMetrics,
    protected: ProtectedStorage,
    reclaimable: ReclaimableStorage,
    games: GameStorageCounts,
    assets: AssetStorageMetrics,
    accounts: Vec<AccountStorageLedger>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RealQuota {
    reserved_bytes: u64,
    actual_artifact_bytes: u64,
    cap_bytes: u64,
    owner_cap_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EphemeralQuota {
    reserved_bytes: u64,
    cap_bytes: u64,
    owner_cap_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LeaseMetrics {
    active_read_leases: u64,
    active_reservation_leases: u64,
    active_export_reservations: u64,
    staged_exports: u64,
    staged_export_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProtectedStorage {
    bookmarked_jobs: u64,
    bookmarked_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReclaimableStorage {
    expired_jobs: u64,
    expired_job_bytes: u64,
    expired_reservations: u64,
    expired_reservation_bytes: u64,
    deferred_by_lease_jobs: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameStorageCounts {
    active: u64,
    archived: u64,
    public_active: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetStorageMetrics {
    total_assets: u64,
    total_bytes: u64,
    template_assets: u64,
    template_bytes: u64,
    per_game_asset_cap: u64,
    per_game_byte_cap: u64,
    per_account_asset_cap: u64,
    per_account_byte_cap: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountStorageLedger {
    username: String,
    role: &'static str,
    disabled: bool,
    active_games: u64,
    archived_games: u64,
    asset_count: u64,
    asset_bytes: u64,
    live_jobs: u64,
    active_jobs: u64,
    bookmarked_jobs: u64,
    bookmarked_bytes: u64,
    reserved_bytes: u64,
    quota_cap_bytes: u64,
    actual_artifact_bytes: u64,
    ephemeral_reserved_bytes: u64,
    active_leases: u64,
    reclaimable_jobs: u64,
    reclaimable_bytes: u64,
    live_sessions: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthSection {
    active_sessions: u64,
    stale_sessions: u64,
    idle_timeout_seconds: u64,
    absolute_timeout_seconds: u64,
    sessions: Vec<SessionTelemetry>,
    recent_events: Vec<LoginEventTelemetry>,
    rate_limits: RateLimitsSection,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionTelemetry {
    username: String,
    role: &'static str,
    client: String,
    created_at: i64,
    last_seen_at: i64,
    idle_expires_at: i64,
    absolute_expires_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginEventTelemetry {
    username: String,
    role: &'static str,
    logged_in_at: i64,
    client: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RateLimitsSection {
    window_seconds: u64,
    username_limit: u64,
    address_limit: u64,
    active_bucket_count: u64,
    locked_bucket_count: u64,
    active_buckets: Vec<RateLimitBucketTelemetry>,
    recent_failures: Vec<AuthFailureTelemetry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RateLimitBucketTelemetry {
    key_type: &'static str,
    known_account: Option<bool>,
    username: Option<String>,
    address: Option<String>,
    failures: u64,
    limit: u64,
    locked: bool,
    retry_after_seconds: u64,
    last_failure_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthFailureTelemetry {
    occurred_at: i64,
    scope: &'static str,
    outcome: &'static str,
    known_account: bool,
    username: Option<String>,
    client: String,
}

struct AccountRow {
    id: i64,
    username: String,
    role: &'static str,
    disabled: bool,
}

pub(crate) fn route(started_at: i64, run_limit_capacity: u32) -> MethodRouter<AppState> {
    get(
        move |State(state): State<AppState>, Extension(current): Extension<CurrentAccount>| async move {
            snapshot(state, current, started_at, run_limit_capacity).await
        },
    )
    .fallback(crate::auth::admin::get_only)
}

async fn snapshot(
    state: AppState,
    current: CurrentAccount,
    started_at: i64,
    run_limit_capacity: u32,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let release = state.release.clone();
            let run_limit = state.run_limit.clone();
            let auth = state.auth.clone();
            let checkpoints = state.generation_checkpoints.clone();
            let data = tokio::task::spawn_blocking(move || {
                collect_snapshot(
                    &auth,
                    &checkpoints,
                    &run_limit,
                    &release,
                    started_at,
                    run_limit_capacity,
                )
            })
            .await
            .map_err(|_| ApiError::internal())?
            .map_err(|error| {
                eprintln!("ops snapshot failed: {error}");
                ApiError::internal()
            })?;
            Ok(Json(data).into_response())
        }
        .await,
    )
}

fn non_neg_u64(value: i64) -> u64 {
    u64::try_from(value.max(0)).unwrap_or(0)
}

fn normalize_client(raw: String) -> String {
    if raw.is_empty() {
        UNKNOWN_CLIENT.to_owned()
    } else {
        raw
    }
}

fn classify_job_kind(driver: Option<&str>, has_sweep: bool) -> &'static str {
    match driver {
        Some("seed-stub-v1") => "stub",
        Some("lines-optimizer-v1" | "lines-optimizer-v2") => "optimizer",
        Some("lines-generation-v1") | None => {
            if has_sweep {
                "sweep"
            } else {
                "generation"
            }
        }
        Some(_) => "generation",
    }
}

fn collect_snapshot(
    auth: &Auth,
    checkpoints: &Checkpoints,
    run_limit: &Semaphore,
    release: &str,
    started_at: i64,
    run_limit_capacity: u32,
) -> rusqlite::Result<OpsSnapshot> {
    let now = auth.now_secs();
    let now_u64 = u64::try_from(now.max(0)).unwrap_or(0);

    // Deadlock-free lock order: snapshot all in-memory telemetry BEFORE taking
    // `auth.db()`. `jobs::worker::publish_cached` locks `checkpoints.0` before
    // `auth.db()`, so never nest `checkpoints.0` or `limiter` inside `auth.db()`.
    let checkpoints_snapshot = checkpoints.telemetry_snapshot();
    let rate_limit_snapshot = auth.rate_limit_snapshot(now_u64);
    let available_permits = u32::try_from(run_limit.available_permits()).unwrap_or(u32::MAX);
    let run_slots = RunSlots {
        in_use: run_limit_capacity.saturating_sub(available_permits),
        capacity: run_limit_capacity,
    };

    let (main_db_path, page_count, page_size, freelist_count, workers, storage, auth_section) = {
        let mut db = auth.db();
        let tx = db.transaction_with_behavior(TransactionBehavior::Deferred)?;

        let (main_db_path, page_count, page_size, freelist_count) = read_sqlite_pragmas(&tx)?;
        let accounts = load_accounts(&tx)?;
        let known_usernames: HashSet<String> = accounts
            .iter()
            .map(|account| account.username.clone())
            .collect();

        let workers = read_workers(&tx, now, run_slots, &checkpoints_snapshot)?;
        let storage = read_storage(&tx, now, &accounts)?;
        let auth_section = read_auth(&tx, now, &known_usernames, rate_limit_snapshot)?;

        (
            main_db_path,
            page_count,
            page_size,
            freelist_count,
            workers,
            storage,
            auth_section,
        )
    };

    let wal_bytes = main_db_path
        .filter(|path| !path.is_empty())
        .and_then(|path| fs::metadata(format!("{path}-wal")).ok())
        .map_or(0, |meta| meta.len());

    let uptime_seconds = u64::try_from(now.saturating_sub(started_at).max(0)).unwrap_or(0);
    let server = ServerSection {
        release: release.to_owned(),
        started_at,
        now,
        uptime_seconds,
        sqlite: SqliteMetrics {
            page_count,
            page_size,
            freelist_count,
            database_bytes: page_count.saturating_mul(page_size),
            freelist_bytes: freelist_count.saturating_mul(page_size),
            wal_bytes,
        },
    };

    Ok(OpsSnapshot {
        schema_version: SCHEMA_VERSION,
        server,
        workers,
        storage,
        auth: auth_section,
    })
}

fn read_sqlite_pragmas(tx: &Transaction<'_>) -> rusqlite::Result<(Option<String>, u64, u64, u64)> {
    let page_count: i64 = tx.query_row("PRAGMA page_count", [], |row| row.get(0))?;
    let page_size: i64 = tx.query_row("PRAGMA page_size", [], |row| row.get(0))?;
    let freelist_count: i64 = tx.query_row("PRAGMA freelist_count", [], |row| row.get(0))?;

    let mut stmt = tx.prepare("PRAGMA database_list")?;
    let mut main_db_path = None;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(1)?, row.get::<_, String>(2)?))
    })?;
    for entry in rows {
        let (name, file) = entry?;
        if name == "main" {
            main_db_path = Some(file);
            break;
        }
    }

    Ok((
        main_db_path,
        non_neg_u64(page_count),
        non_neg_u64(page_size),
        non_neg_u64(freelist_count),
    ))
}

fn load_accounts(tx: &Transaction<'_>) -> rusqlite::Result<Vec<AccountRow>> {
    let mut stmt = tx.prepare(
        "SELECT id, username, role, disabled
         FROM accounts
         ORDER BY (role = 'root') DESC, username ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        let role: String = row.get(2)?;
        Ok(AccountRow {
            id: row.get(0)?,
            username: row.get(1)?,
            role: parse_role(&role).as_str(),
            disabled: row.get::<_, i64>(3)? != 0,
        })
    })?;
    rows.collect()
}

fn read_workers(
    tx: &Transaction<'_>,
    now: i64,
    run_slots: RunSlots,
    checkpoints: &jobs::CheckpointsSnapshot,
) -> rusqlite::Result<WorkersSection> {
    let active_worker_slots: i64 = tx.query_row(
        "SELECT count(*) FROM generation_jobs WHERE lease_until > ?1",
        [now],
        |row| row.get(0),
    )?;
    let minute = now / 60;
    let work_batches_per_minute: i64 = tx.query_row(
        "SELECT coalesce(sum(batches), 0) FROM generation_work_usage WHERE minute = ?1",
        [minute],
        |row| row.get(0),
    )?;
    let input_submissions_per_minute: i64 = tx.query_row(
        "SELECT coalesce(sum(submissions), 0) FROM generation_input_usage WHERE minute = ?1",
        [minute],
        |row| row.get(0),
    )?;

    let (real_active, real_retained_rows, ephemeral_active, ephemeral_retained_rows): (
        i64,
        i64,
        i64,
        i64,
    ) = tx.query_row(
        "SELECT
             count(*) FILTER (WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0 AND expires_at IS NULL),
             count(*) FILTER (WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0),
             count(*) FILTER (WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1 AND expires_at IS NULL),
             count(*) FILTER (WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1)
         FROM generation_jobs",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;

    let mut counts_by_kind = CountsByKind::default();
    {
        let mut stmt = tx.prepare(
            "SELECT
                 j.driver,
                 s.job_id IS NOT NULL AS has_sweep,
                 CASE WHEN r.paused = 1 AND j.expires_at IS NULL THEN 'paused' ELSE j.state END AS eff_state,
                 count(*)
             FROM generation_jobs j
             LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
             LEFT JOIN generation_sweep_points s ON s.owner = j.owner AND s.job_id = j.id
             WHERE j.purged = 0
             GROUP BY j.driver, has_sweep, eff_state",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })?;
        for entry in rows {
            let (driver, has_sweep, state, count) = entry?;
            let count = non_neg_u64(count);
            let target = match classify_job_kind(driver.as_deref(), has_sweep) {
                "sweep" => &mut counts_by_kind.sweep,
                "optimizer" => &mut counts_by_kind.optimizer,
                "stub" => &mut counts_by_kind.stub,
                _ => &mut counts_by_kind.generation,
            };
            match state.as_str() {
                "queued" => target.queued = target.queued.saturating_add(count),
                "running" => target.running = target.running.saturating_add(count),
                "paused" => target.paused = target.paused.saturating_add(count),
                "succeeded" => target.succeeded = target.succeeded.saturating_add(count),
                "failed" => target.failed = target.failed.saturating_add(count),
                "cancelled" => target.cancelled = target.cancelled.saturating_add(count),
                _ => {}
            }
        }
    }

    let recent_failures = {
        let mut stmt = tx.prepare(
            "SELECT reason, count(*) AS cnt, max(created_at) AS latest_at
             FROM (
                 SELECT coalesce(failure, 'unknown') AS reason, created_at
                 FROM generation_jobs
                 WHERE purged = 0 AND state = 'failed'
                 UNION ALL
                 SELECT coalesce(failure, 'unknown') AS reason, created_at
                 FROM generation_expired_history
                 WHERE state = 'failed'
             )
             GROUP BY reason
             ORDER BY latest_at DESC, reason ASC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([MAX_WORKER_FAILURES as i64], |row| {
            Ok(WorkerFailureSummary {
                reason: row.get(0)?,
                count: non_neg_u64(row.get(1)?),
                latest_at: row.get(2)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let jobs = {
        let mut stmt = tx.prepare(
            "SELECT
                 j.id,
                 a.username,
                 j.driver,
                 s.job_id IS NOT NULL AS has_sweep,
                 j.ephemeral,
                 CASE WHEN r.paused = 1 AND j.expires_at IS NULL THEN 'paused' ELSE j.state END AS eff_state,
                 j.cursor,
                 j.seed_count,
                 j.reserved_bytes,
                 j.batches,
                 j.created_at,
                 j.last_claim,
                 j.lease_until,
                 j.expires_at,
                 j.failure,
                 b.job_id IS NOT NULL AS bookmarked
             FROM generation_jobs j
             JOIN accounts a ON a.id = j.owner
             LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
             LEFT JOIN generation_sweep_points s ON s.owner = j.owner AND s.job_id = j.id
             LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
             WHERE j.purged = 0
             ORDER BY
                 CASE
                     WHEN r.paused = 1 AND j.expires_at IS NULL THEN 2
                     WHEN j.state = 'running' THEN 0
                     WHEN j.state = 'queued' THEN 1
                     ELSE 3
                 END ASC,
                 j.created_at DESC,
                 a.username ASC,
                 j.id ASC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([MAX_JOBS as i64], |row| {
            let id: String = row.get(0)?;
            let driver: Option<String> = row.get(2)?;
            let has_sweep: bool = row.get(3)?;
            let kind = classify_job_kind(driver.as_deref(), has_sweep);
            let rate_per_second = checkpoints.rates.get(&id).copied();
            let rate_unit = rate_per_second.map(|_| match kind {
                "optimizer" => "evals/s",
                _ => "rounds/s",
            });
            let last_heartbeat_at = checkpoints.heartbeats.get(&id).copied();
            Ok(JobTelemetry {
                id,
                owner: row.get(1)?,
                kind,
                driver,
                ephemeral: row.get::<_, i64>(4)? != 0,
                state: row.get(5)?,
                cursor: row.get(6)?,
                seed_count: row.get(7)?,
                reserved_bytes: non_neg_u64(row.get(8)?),
                batches: row.get(9)?,
                created_at: row.get(10)?,
                last_claim_at: row.get(11)?,
                lease_until: row.get(12)?,
                expires_at: row.get(13)?,
                failure: row.get(14)?,
                bookmarked: row.get(15)?,
                rate_per_second,
                rate_unit,
                last_heartbeat_at,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    Ok(WorkersSection {
        run_slots,
        worker_slots: WorkerSlots {
            active: non_neg_u64(active_worker_slots),
            cap: non_neg_u64(INSTALLATION_SLOTS),
        },
        budgets: WorkerBudgets {
            work_batches_per_minute: non_neg_u64(work_batches_per_minute),
            work_batches_cap: non_neg_u64(TOTAL_BATCHES_PER_MINUTE),
            input_submissions_per_minute: non_neg_u64(input_submissions_per_minute),
            input_submissions_cap: non_neg_u64(TOTAL_INPUTS_PER_MINUTE),
        },
        queue: QueueMetrics {
            real_active: non_neg_u64(real_active),
            real_cap: non_neg_u64(TOTAL_QUEUED),
            real_retained_rows: non_neg_u64(real_retained_rows),
            real_rows_cap: non_neg_u64(TOTAL_ROWS),
            ephemeral_active: non_neg_u64(ephemeral_active),
            ephemeral_cap: non_neg_u64(EPHEMERAL_TOTAL_QUEUED),
            ephemeral_retained_rows: non_neg_u64(ephemeral_retained_rows),
            ephemeral_rows_cap: non_neg_u64(EPHEMERAL_TOTAL_ROWS),
            warm_checkpoints: checkpoints.warm_checkpoints as u64,
            warm_checkpoints_cap: WARM_CHECKPOINTS as u64,
        },
        counts_by_kind,
        recent_failures,
        jobs,
    })
}

fn read_storage(
    tx: &Transaction<'_>,
    now: i64,
    accounts: &[AccountRow],
) -> rusqlite::Result<StorageSection> {
    let real_reserved_bytes: i64 = tx.query_row(
        "SELECT (
             SELECT coalesce(sum(reserved_bytes), 0)
             FROM generation_jobs
             WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0
         ) + (
             SELECT coalesce(sum(bytes), 0)
             FROM artifact_reservations
         )",
        [],
        |row| row.get(0),
    )?;

    let (staged_exports, staged_export_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(coalesce(length(p.bytes), 0)), 0)
         FROM export_packages p
         JOIN artifact_reservations a ON a.owner = p.owner AND a.key = p.reservation_key
         WHERE p.state IN ('preparing', 'staged', 'released')
           AND (
               a.expires_at > ?1
               OR EXISTS (
                   SELECT 1 FROM artifact_reservation_leases l
                   WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1
               )
           )",
        [now],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let real_job_actual_bytes: i64 = tx.query_row(
        "SELECT (
             SELECT coalesce(sum(a.size), 0)
             FROM generation_artifacts a
             JOIN generation_jobs j ON j.owner = a.owner AND j.id = a.job_id
             WHERE j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
         ) + (
             SELECT coalesce(sum(length(retained)), 0)
             FROM generation_jobs
             WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0
         ) + (
             SELECT coalesce(sum(length(s.details)), 0)
             FROM generation_sweep_points s
             JOIN generation_jobs j ON j.owner = s.owner AND j.id = s.job_id
             WHERE j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
         )",
        [],
        |row| row.get(0),
    )?;

    let ephemeral_reserved_bytes: i64 = tx.query_row(
        "SELECT coalesce(sum(reserved_bytes), 0)
         FROM generation_jobs
         WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1",
        [],
        |row| row.get(0),
    )?;

    let active_read_leases: i64 = tx.query_row(
        "SELECT count(*) FROM generation_read_leases WHERE expires_at > ?1",
        [now],
        |row| row.get(0),
    )?;
    let active_reservation_leases: i64 = tx.query_row(
        "SELECT count(*) FROM artifact_reservation_leases WHERE expires_at > ?1",
        [now],
        |row| row.get(0),
    )?;
    let active_export_reservations: i64 = tx.query_row(
        "SELECT count(*)
         FROM artifact_reservations a
         WHERE a.expires_at > ?1
            OR EXISTS (
                SELECT 1 FROM artifact_reservation_leases l
                WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1
            )",
        [now],
        |row| row.get(0),
    )?;

    let (bookmarked_jobs, bookmarked_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(j.reserved_bytes), 0)
         FROM generation_bookmarks b
         JOIN generation_jobs j ON j.owner = b.owner AND j.id = b.job_id",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let (expired_jobs, expired_job_bytes, deferred_by_lease_jobs): (i64, i64, i64) = tx.query_row(
        "SELECT
             count(*) FILTER (WHERE NOT blocked),
             coalesce(sum(reserved_bytes) FILTER (WHERE NOT blocked), 0),
             count(*) FILTER (WHERE blocked)
         FROM (
             SELECT
                 j.reserved_bytes,
                 (
                     (j.lease_until IS NOT NULL AND j.lease_until > ?1)
                     OR EXISTS (
                         SELECT 1 FROM generation_read_leases l
                         WHERE l.owner = j.owner AND l.job_id = j.id AND l.expires_at > ?1
                     )
                     OR EXISTS (
                         SELECT 1 FROM generation_artifacts a
                         WHERE a.owner = j.owner AND a.job_id = j.id
                           AND (a.expires_at IS NULL OR a.expires_at > ?1)
                     )
                 ) AS blocked
             FROM generation_jobs j
             WHERE j.expires_at IS NOT NULL
               AND j.expires_at <= ?1
               AND NOT EXISTS (
                   SELECT 1 FROM generation_bookmarks b
                   WHERE b.owner = j.owner AND b.job_id = j.id
               )
         )",
        [now],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;

    let (expired_reservations, expired_reservation_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(a.bytes), 0)
         FROM artifact_reservations a
         WHERE a.expires_at <= ?1
           AND NOT EXISTS (
               SELECT 1 FROM artifact_reservation_leases l
               WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1
           )",
        [now],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let (active_games, archived_games, public_active_games): (i64, i64, i64) = tx.query_row(
        "SELECT
             count(*) FILTER (WHERE archived_at IS NULL),
             count(*) FILTER (WHERE archived_at IS NOT NULL),
             count(*) FILTER (WHERE visibility = 'public' AND public_changed_at IS NOT NULL AND archived_at IS NULL)
         FROM workspace_games",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;

    let (game_assets, game_asset_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(bytes)), 0) FROM workspace_game_assets",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let (template_assets, template_asset_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(bytes)), 0) FROM workspace_template_assets",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let account_ledgers = read_account_ledgers(tx, now, accounts)?;

    Ok(StorageSection {
        real_quota: RealQuota {
            reserved_bytes: non_neg_u64(real_reserved_bytes),
            actual_artifact_bytes: non_neg_u64(real_job_actual_bytes)
                .saturating_add(non_neg_u64(staged_export_bytes)),
            cap_bytes: non_neg_u64(retention::TOTAL_BYTES),
            owner_cap_bytes: non_neg_u64(retention::OWNER_BYTES),
        },
        ephemeral_quota: EphemeralQuota {
            reserved_bytes: non_neg_u64(ephemeral_reserved_bytes),
            cap_bytes: non_neg_u64(retention::EPHEMERAL_TOTAL_BYTES),
            owner_cap_bytes: non_neg_u64(retention::EPHEMERAL_OWNER_BYTES),
        },
        leases: LeaseMetrics {
            active_read_leases: non_neg_u64(active_read_leases),
            active_reservation_leases: non_neg_u64(active_reservation_leases),
            active_export_reservations: non_neg_u64(active_export_reservations),
            staged_exports: non_neg_u64(staged_exports),
            staged_export_bytes: non_neg_u64(staged_export_bytes),
        },
        protected: ProtectedStorage {
            bookmarked_jobs: non_neg_u64(bookmarked_jobs),
            bookmarked_bytes: non_neg_u64(bookmarked_bytes),
        },
        reclaimable: ReclaimableStorage {
            expired_jobs: non_neg_u64(expired_jobs),
            expired_job_bytes: non_neg_u64(expired_job_bytes),
            expired_reservations: non_neg_u64(expired_reservations),
            expired_reservation_bytes: non_neg_u64(expired_reservation_bytes),
            deferred_by_lease_jobs: non_neg_u64(deferred_by_lease_jobs),
        },
        games: GameStorageCounts {
            active: non_neg_u64(active_games),
            archived: non_neg_u64(archived_games),
            public_active: non_neg_u64(public_active_games),
        },
        assets: AssetStorageMetrics {
            total_assets: non_neg_u64(game_assets).saturating_add(non_neg_u64(template_assets)),
            total_bytes: non_neg_u64(game_asset_bytes)
                .saturating_add(non_neg_u64(template_asset_bytes)),
            template_assets: non_neg_u64(template_assets),
            template_bytes: non_neg_u64(template_asset_bytes),
            per_game_asset_cap: MAX_GAME_ASSETS as u64,
            per_game_byte_cap: MAX_GAME_ASSET_BYTES as u64,
            per_account_asset_cap: MAX_ACCOUNT_ASSETS as u64,
            per_account_byte_cap: MAX_ACCOUNT_ASSET_BYTES as u64,
        },
        accounts: account_ledgers,
    })
}

fn collect_u64_map<P: rusqlite::Params>(
    tx: &Transaction<'_>,
    sql: &str,
    params: P,
) -> rusqlite::Result<HashMap<i64, u64>> {
    let mut stmt = tx.prepare(sql)?;
    let rows = stmt.query_map(params, |row| {
        Ok((row.get::<_, i64>(0)?, non_neg_u64(row.get(1)?)))
    })?;
    rows.collect()
}

fn collect_pair_map<P: rusqlite::Params>(
    tx: &Transaction<'_>,
    sql: &str,
    params: P,
) -> rusqlite::Result<HashMap<i64, (u64, u64)>> {
    let mut stmt = tx.prepare(sql)?;
    let rows = stmt.query_map(params, |row| {
        Ok((
            row.get::<_, i64>(0)?,
            (non_neg_u64(row.get(1)?), non_neg_u64(row.get(2)?)),
        ))
    })?;
    rows.collect()
}

fn read_account_ledgers(
    tx: &Transaction<'_>,
    now: i64,
    accounts: &[AccountRow],
) -> rusqlite::Result<Vec<AccountStorageLedger>> {
    let games_by_owner = collect_pair_map(
        tx,
        "SELECT
             owner_id,
             count(*) FILTER (WHERE archived_at IS NULL),
             count(*) FILTER (WHERE archived_at IS NOT NULL)
         FROM workspace_games
         GROUP BY owner_id",
        [],
    )?;

    let game_assets_by_owner = collect_pair_map(
        tx,
        "SELECT g.owner_id, count(*), coalesce(sum(length(a.bytes)), 0)
         FROM workspace_game_assets a
         JOIN workspace_games g ON g.id = a.game_id
         GROUP BY g.owner_id",
        [],
    )?;

    let template_assets_by_owner = collect_pair_map(
        tx,
        "SELECT account_id, count(*), coalesce(sum(length(bytes)), 0)
         FROM workspace_template_assets
         GROUP BY account_id",
        [],
    )?;

    let live_jobs_by_owner = collect_pair_map(
        tx,
        "SELECT
             owner,
             count(*),
             count(*) FILTER (WHERE expires_at IS NULL)
         FROM generation_jobs
         WHERE purged = 0 AND driver IS NOT 'seed-stub-v1'
         GROUP BY owner",
        [],
    )?;

    let bookmarked_by_owner = collect_pair_map(
        tx,
        "SELECT b.owner, count(*), coalesce(sum(j.reserved_bytes), 0)
         FROM generation_bookmarks b
         JOIN generation_jobs j ON j.owner = b.owner AND j.id = b.job_id
         GROUP BY b.owner",
        [],
    )?;

    let real_job_reserved_by_owner = collect_u64_map(
        tx,
        "SELECT owner, coalesce(sum(reserved_bytes), 0)
         FROM generation_jobs
         WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0
         GROUP BY owner",
        [],
    )?;

    let reservation_bytes_by_owner = collect_u64_map(
        tx,
        "SELECT owner, coalesce(sum(bytes), 0)
         FROM artifact_reservations
         GROUP BY owner",
        [],
    )?;

    let ephemeral_reserved_by_owner = collect_u64_map(
        tx,
        "SELECT owner, coalesce(sum(reserved_bytes), 0)
         FROM generation_jobs
         WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1
         GROUP BY owner",
        [],
    )?;

    let artifact_size_by_owner = collect_u64_map(
        tx,
        "SELECT a.owner, coalesce(sum(a.size), 0)
         FROM generation_artifacts a
         JOIN generation_jobs j ON j.owner = a.owner AND j.id = a.job_id
         WHERE j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
         GROUP BY a.owner",
        [],
    )?;

    let retained_bytes_by_owner = collect_u64_map(
        tx,
        "SELECT owner, coalesce(sum(length(retained)), 0)
         FROM generation_jobs
         WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0
         GROUP BY owner",
        [],
    )?;

    let sweep_bytes_by_owner = collect_u64_map(
        tx,
        "SELECT s.owner, coalesce(sum(length(s.details)), 0)
         FROM generation_sweep_points s
         JOIN generation_jobs j ON j.owner = s.owner AND j.id = s.job_id
         WHERE j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
         GROUP BY s.owner",
        [],
    )?;

    let export_bytes_by_owner = collect_u64_map(
        tx,
        "SELECT p.owner, coalesce(sum(coalesce(length(p.bytes), 0)), 0)
         FROM export_packages p
         JOIN artifact_reservations a ON a.owner = p.owner AND a.key = p.reservation_key
         WHERE p.state IN ('preparing', 'staged', 'released')
           AND (
               a.expires_at > ?1
               OR EXISTS (
                   SELECT 1 FROM artifact_reservation_leases l
                   WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1
               )
           )
         GROUP BY p.owner",
        [now],
    )?;

    let read_leases_by_owner = collect_u64_map(
        tx,
        "SELECT owner, count(*) FROM generation_read_leases WHERE expires_at > ?1 GROUP BY owner",
        [now],
    )?;

    let reservation_leases_by_owner = collect_u64_map(
        tx,
        "SELECT owner, count(*) FROM artifact_reservation_leases WHERE expires_at > ?1 GROUP BY owner",
        [now],
    )?;

    let reclaimable_jobs_by_owner = collect_pair_map(
        tx,
        "SELECT j.owner, count(*), coalesce(sum(j.reserved_bytes), 0)
         FROM generation_jobs j
         WHERE j.expires_at IS NOT NULL
           AND j.expires_at <= ?1
           AND NOT EXISTS (
               SELECT 1 FROM generation_bookmarks b
               WHERE b.owner = j.owner AND b.job_id = j.id
           )
           AND (j.lease_until IS NULL OR j.lease_until <= ?1)
           AND NOT EXISTS (
               SELECT 1 FROM generation_read_leases l
               WHERE l.owner = j.owner AND l.job_id = j.id AND l.expires_at > ?1
           )
           AND NOT EXISTS (
               SELECT 1 FROM generation_artifacts a
               WHERE a.owner = j.owner AND a.job_id = j.id
                 AND (a.expires_at IS NULL OR a.expires_at > ?1)
           )
         GROUP BY j.owner",
        [now],
    )?;

    let reclaimable_reservations_by_owner = collect_u64_map(
        tx,
        "SELECT a.owner, coalesce(sum(a.bytes), 0)
         FROM artifact_reservations a
         WHERE a.expires_at <= ?1
           AND NOT EXISTS (
               SELECT 1 FROM artifact_reservation_leases l
               WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1
           )
         GROUP BY a.owner",
        [now],
    )?;

    let idle_cutoff = now.saturating_sub(IDLE_SECONDS);
    let absolute_cutoff = now.saturating_sub(ABSOLUTE_SECONDS);
    let live_sessions_by_owner = collect_u64_map(
        tx,
        "SELECT s.account_id, count(*)
         FROM sessions s
         JOIN accounts a ON a.id = s.account_id
         WHERE a.disabled = 0 AND s.last_seen_at > ?1 AND s.created_at > ?2
         GROUP BY s.account_id",
        (idle_cutoff, absolute_cutoff),
    )?;

    let owner_cap = non_neg_u64(retention::OWNER_BYTES);
    let mut ledgers = Vec::with_capacity(accounts.len());
    for account in accounts {
        let id = account.id;
        let (active_games, archived_games) = games_by_owner.get(&id).copied().unwrap_or((0, 0));
        let (game_asset_count, game_asset_bytes) =
            game_assets_by_owner.get(&id).copied().unwrap_or((0, 0));
        let (template_asset_count, template_asset_bytes) =
            template_assets_by_owner.get(&id).copied().unwrap_or((0, 0));
        let asset_count = game_asset_count.saturating_add(template_asset_count);
        let asset_bytes = game_asset_bytes.saturating_add(template_asset_bytes);
        let (live_jobs, active_jobs) = live_jobs_by_owner.get(&id).copied().unwrap_or((0, 0));
        let (bookmarked_jobs, bookmarked_bytes) =
            bookmarked_by_owner.get(&id).copied().unwrap_or((0, 0));
        let reserved_bytes = real_job_reserved_by_owner
            .get(&id)
            .copied()
            .unwrap_or(0)
            .saturating_add(reservation_bytes_by_owner.get(&id).copied().unwrap_or(0));
        let actual_artifact_bytes = artifact_size_by_owner
            .get(&id)
            .copied()
            .unwrap_or(0)
            .saturating_add(retained_bytes_by_owner.get(&id).copied().unwrap_or(0))
            .saturating_add(sweep_bytes_by_owner.get(&id).copied().unwrap_or(0))
            .saturating_add(export_bytes_by_owner.get(&id).copied().unwrap_or(0));
        let ephemeral_reserved_bytes = ephemeral_reserved_by_owner.get(&id).copied().unwrap_or(0);
        let active_leases = read_leases_by_owner
            .get(&id)
            .copied()
            .unwrap_or(0)
            .saturating_add(reservation_leases_by_owner.get(&id).copied().unwrap_or(0));
        let (reclaimable_jobs, reclaimable_job_bytes) = reclaimable_jobs_by_owner
            .get(&id)
            .copied()
            .unwrap_or((0, 0));
        let reclaimable_bytes = reclaimable_job_bytes.saturating_add(
            reclaimable_reservations_by_owner
                .get(&id)
                .copied()
                .unwrap_or(0),
        );
        let live_sessions = live_sessions_by_owner.get(&id).copied().unwrap_or(0);

        ledgers.push(AccountStorageLedger {
            username: account.username.clone(),
            role: account.role,
            disabled: account.disabled,
            active_games,
            archived_games,
            asset_count,
            asset_bytes,
            live_jobs,
            active_jobs,
            bookmarked_jobs,
            bookmarked_bytes,
            reserved_bytes,
            quota_cap_bytes: owner_cap,
            actual_artifact_bytes,
            ephemeral_reserved_bytes,
            active_leases,
            reclaimable_jobs,
            reclaimable_bytes,
            live_sessions,
        });
    }

    Ok(ledgers)
}

fn read_auth(
    tx: &Transaction<'_>,
    now: i64,
    known_usernames: &HashSet<String>,
    rate_limit_snapshot: RateLimitSnapshot,
) -> rusqlite::Result<AuthSection> {
    let idle_cutoff = now.saturating_sub(IDLE_SECONDS);
    let absolute_cutoff = now.saturating_sub(ABSOLUTE_SECONDS);

    let (active_sessions, stale_sessions): (i64, i64) = tx.query_row(
        "SELECT
             count(*) FILTER (WHERE a.disabled = 0 AND s.last_seen_at > ?1 AND s.created_at > ?2),
             count(*) FILTER (WHERE a.disabled != 0 OR s.last_seen_at <= ?1 OR s.created_at <= ?2)
         FROM sessions s
         JOIN accounts a ON a.id = s.account_id",
        (idle_cutoff, absolute_cutoff),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let sessions = {
        let mut stmt = tx.prepare(
            "SELECT a.username, a.role, s.client, s.created_at, s.last_seen_at
             FROM sessions s
             JOIN accounts a ON a.id = s.account_id
             WHERE a.disabled = 0 AND s.last_seen_at > ?1 AND s.created_at > ?2
             ORDER BY s.last_seen_at DESC, s.created_at DESC, a.username ASC
             LIMIT ?3",
        )?;
        let rows = stmt.query_map((idle_cutoff, absolute_cutoff, MAX_SESSIONS as i64), |row| {
            let role: String = row.get(1)?;
            let client: String = row.get(2)?;
            let created_at: i64 = row.get(3)?;
            let last_seen_at: i64 = row.get(4)?;
            Ok(SessionTelemetry {
                username: row.get(0)?,
                role: parse_role(&role).as_str(),
                client: normalize_client(client),
                created_at,
                last_seen_at,
                idle_expires_at: last_seen_at.saturating_add(IDLE_SECONDS),
                absolute_expires_at: created_at.saturating_add(ABSOLUTE_SECONDS),
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let recent_events = {
        let mut stmt = tx.prepare(
            "SELECT a.username, a.role, l.logged_in_at, l.client
             FROM account_logins l
             JOIN accounts a ON a.id = l.account_id
             ORDER BY l.logged_in_at DESC, l.id DESC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([MAX_LOGIN_EVENTS as i64], |row| {
            let role: String = row.get(1)?;
            let client: String = row.get(3)?;
            Ok(LoginEventTelemetry {
                username: row.get(0)?,
                role: parse_role(&role).as_str(),
                logged_in_at: row.get(2)?,
                client: normalize_client(client),
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let active_bucket_count = rate_limit_snapshot.buckets.len() as u64;
    let locked_bucket_count = rate_limit_snapshot
        .buckets
        .iter()
        .filter(|bucket| bucket.locked)
        .count() as u64;

    let mut active_buckets: Vec<RateLimitBucketTelemetry> = rate_limit_snapshot
        .buckets
        .into_iter()
        .map(|bucket| {
            let (key_type, known_account, username, address) = match bucket.key {
                Key::Username(key) => {
                    if known_usernames.contains(&key) {
                        ("username", Some(true), Some(key), None)
                    } else {
                        ("username", Some(false), None, None)
                    }
                }
                Key::Address(addr) => ("address", None, None, Some(normalize_client(addr))),
            };
            RateLimitBucketTelemetry {
                key_type,
                known_account,
                username,
                address,
                failures: bucket.failures as u64,
                limit: bucket.limit as u64,
                locked: bucket.locked,
                retry_after_seconds: bucket.retry_after_seconds,
                last_failure_at: i64::try_from(bucket.last_failure_at).unwrap_or(i64::MAX),
            }
        })
        .collect();

    active_buckets.sort_by(|a, b| {
        b.locked
            .cmp(&a.locked)
            .then_with(|| b.failures.cmp(&a.failures))
            .then_with(|| b.last_failure_at.cmp(&a.last_failure_at))
            .then_with(|| a.key_type.cmp(b.key_type))
            .then_with(|| b.known_account.cmp(&a.known_account))
            .then_with(|| a.username.cmp(&b.username))
            .then_with(|| a.address.cmp(&b.address))
    });
    active_buckets.truncate(MAX_ACTIVE_BUCKETS);

    let mut recent_failures: Vec<AuthFailureTelemetry> = rate_limit_snapshot
        .recent_failures
        .into_iter()
        .take(MAX_AUTH_FAILURES)
        .map(|record| {
            let (known_account, username) = match record.normalized_username {
                Some(name) if known_usernames.contains(&name) => (true, Some(name)),
                _ => (false, None),
            };
            AuthFailureTelemetry {
                occurred_at: record.occurred_at,
                scope: record.scope.as_str(),
                outcome: record.outcome.as_str(),
                known_account,
                username,
                client: normalize_client(record.client),
            }
        })
        .collect();
    recent_failures.truncate(MAX_AUTH_FAILURES);

    Ok(AuthSection {
        active_sessions: non_neg_u64(active_sessions),
        stale_sessions: non_neg_u64(stale_sessions),
        idle_timeout_seconds: non_neg_u64(IDLE_SECONDS),
        absolute_timeout_seconds: non_neg_u64(ABSOLUTE_SECONDS),
        sessions,
        recent_events,
        rate_limits: RateLimitsSection {
            window_seconds: WINDOW_SECONDS,
            username_limit: USERNAME_LIMIT as u64,
            address_limit: ADDRESS_LIMIT as u64,
            active_bucket_count,
            locked_bucket_count,
            active_buckets,
            recent_failures,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::{
            Arc, Barrier,
            atomic::{AtomicBool, Ordering},
        },
        thread,
        time::{Duration, Instant},
    };

    #[test]
    fn snapshot_and_worker_publish_lock_order_cannot_deadlock() {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::open(dir.path()).unwrap();
        auth.create_root("root", "rootpw").unwrap();
        let checkpoints = Arc::new(Checkpoints::default());
        let run_limit = Arc::new(Semaphore::new(2));
        let done = Arc::new(AtomicBool::new(false));
        let start = Arc::new(Barrier::new(3));

        // Thread 1 simulates `jobs::worker::publish_cached`, which locks
        // `checkpoints.0` first and then `auth.db()`.
        let worker_handle = {
            let auth = auth.clone();
            let checkpoints = checkpoints.clone();
            let done = done.clone();
            let start = start.clone();
            thread::spawn(move || {
                start.wait();
                for _ in 0..200 {
                    checkpoints.with_lock(|| {
                        let db = auth.db();
                        let _: i64 = db
                            .query_row("SELECT count(*) FROM accounts", [], |row| row.get(0))
                            .unwrap();
                    });
                }
                done.store(true, Ordering::Release);
            })
        };

        // Thread 2 hammers `collect_snapshot` concurrently.
        let ops_handle = {
            let auth = auth.clone();
            let checkpoints = checkpoints.clone();
            let run_limit = run_limit.clone();
            let done = done.clone();
            let start = start.clone();
            thread::spawn(move || {
                start.wait();
                let mut snapshots = 0_u32;
                while !done.load(Ordering::Acquire) || snapshots < 50 {
                    let snap =
                        collect_snapshot(&auth, &checkpoints, &run_limit, "test", 0, 2).unwrap();
                    assert_eq!(snap.schema_version, 1);
                    snapshots += 1;
                }
            })
        };

        start.wait();
        let deadline = Instant::now() + Duration::from_secs(10);
        worker_handle.join().unwrap();
        ops_handle.join().unwrap();
        assert!(
            Instant::now() < deadline,
            "concurrent snapshot and publish lock-order test exceeded deadline"
        );
    }
}

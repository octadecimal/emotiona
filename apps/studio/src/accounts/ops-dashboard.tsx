import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAdminOps } from "./ops-client";
import type {
  AdminOpsSnapshot,
  OpsAccountStorageLedger,
  OpsAuthFailureOutcome,
  OpsAuthFailureScope,
  OpsAuthSection,
  OpsJobKind,
  OpsJobState,
  OpsJobStateCounts,
  OpsJobTelemetry,
  OpsRateLimitBucketTelemetry,
  OpsServerSection,
  OpsStorageSection,
  OpsWorkersSection,
} from "./ops-client";
import "./ops.css";

const AUTO_REFRESH_MS = 10_000;
const REDACTED_ACCOUNT = "Unknown account (redacted)";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const unit = units[unitIndex] ?? "TiB";
  const rounded =
    Number.isInteger(value) || value >= 100
      ? Math.round(value).toString()
      : value.toFixed(1).replace(/\.0$/u, "");
  return `${rounded} ${unit}`;
}

function formatDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return "0s";
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 && days === 0) parts.push(`${minutes}m`);
  if (seconds > 0 && days === 0 && hours === 0) parts.push(`${seconds}s`);
  return parts.length > 0 ? parts.join(" ") : "0s";
}

function formatTimestamp(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString();
}

function formatIso(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString();
}

function formatRelativeTime(targetUnix: number, nowUnix: number): string {
  const diff = targetUnix - nowUnix;
  if (diff === 0) return "now";
  if (diff > 0) return `in ${formatDuration(diff)}`;
  return `${formatDuration(-diff)} ago`;
}

function formatRelease(release: string): { label: string; title: string } {
  const trimmed = release.trim();
  if (trimmed === "") return { label: "unknown", title: "unknown" };
  if (/^[0-9a-f]{40}$/iu.test(trimmed)) {
    return { label: trimmed.slice(0, 7), title: trimmed };
  }
  if (trimmed.length > 16) {
    return { label: `${trimmed.slice(0, 12)}…`, title: trimmed };
  }
  return { label: trimmed, title: trimmed };
}

function fillPercent(used: number, cap: number): number {
  if (cap <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / cap) * 100)));
}

function jobKindLabel(kind: OpsJobKind): string {
  switch (kind) {
    case "generation":
      return "Generation";
    case "optimizer":
      return "Optimizer";
    case "sweep":
      return "Sweep";
    case "stub":
      return "Stub";
  }
}

function jobStateLabel(state: OpsJobState): string {
  switch (state) {
    case "queued":
      return "Queued";
    case "running":
      return "Running";
    case "paused":
      return "Paused";
    case "succeeded":
      return "Succeeded";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
  }
}

function failureScopeLabel(scope: OpsAuthFailureScope): string {
  return scope === "login" ? "Login" : "Password change";
}

function failureOutcomeLabel(outcome: OpsAuthFailureOutcome): string {
  switch (outcome) {
    case "invalid_credentials":
      return "Invalid credentials";
    case "incorrect_password":
      return "Incorrect password";
    case "rate_limited":
      return "Rate limited";
  }
}

function bucketTargetLabel(bucket: OpsRateLimitBucketTelemetry): string {
  if (bucket.keyType === "address") {
    return bucket.address ?? "unknown";
  }
  if (bucket.knownAccount === false) {
    return REDACTED_ACCOUNT;
  }
  return bucket.username ?? REDACTED_ACCOUNT;
}

export function OpsDashboard({ onForbidden }: { onForbidden: () => void }) {
  const [snapshot, setSnapshot] = useState<AdminOpsSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const onForbiddenRef = useRef(onForbidden);
  onForbiddenRef.current = onForbidden;

  const inflightRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const load = useCallback(() => {
    inflightRef.current?.abort();
    const controller = new AbortController();
    inflightRef.current = controller;
    setRefreshing(true);

    void fetchAdminOps(controller.signal).then((result) => {
      if (controller.signal.aborted || !mountedRef.current) return;
      if (inflightRef.current === controller) {
        inflightRef.current = null;
      }
      setRefreshing(false);
      if (result.ok) {
        setSnapshot(result.value);
        setError(null);
      } else if (result.error === "forbidden") {
        setAutoRefresh(false);
        onForbiddenRef.current();
      } else if (result.error === "unauthenticated") {
        setAutoRefresh(false);
        setError("Your session expired. Sign in again to view operations.");
      } else {
        setError("Operations telemetry could not be loaded.");
      }
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
      inflightRef.current?.abort();
      inflightRef.current = null;
    };
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    let timer: ReturnType<typeof setInterval> | null = null;

    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const start = () => {
      if (timer !== null || document.hidden) return;
      timer = setInterval(() => {
        if (!document.hidden) load();
      }, AUTO_REFRESH_MS);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [autoRefresh, load]);

  return (
    <div className="ops-dashboard">
      <OpsHeader
        server={snapshot?.server ?? null}
        refreshing={refreshing}
        autoRefresh={autoRefresh}
        onAutoRefreshChange={setAutoRefresh}
        onRefresh={load}
      />

      {snapshot === null && error === null && (
        <p className="account-placeholder" aria-busy="true">
          Loading operations telemetry…
        </p>
      )}

      {snapshot === null && error !== null && (
        <div className="account-load-failed">
          <p className="account-error" role="alert">
            {error}
          </p>
          <button
            className="button button-secondary"
            type="button"
            onClick={load}
          >
            Retry
          </button>
        </div>
      )}

      {snapshot !== null && error !== null && (
        <div className="ops-alert-bar" role="alert">
          <span className="ops-alert-text">
            {error} Showing last loaded snapshot.
          </span>
          <button
            className="button button-secondary"
            type="button"
            onClick={load}
          >
            Retry
          </button>
        </div>
      )}

      {snapshot !== null && (
        <div className="ops-sections">
          <WorkersSection
            workers={snapshot.workers}
            now={snapshot.server.now}
          />
          <StorageSection storage={snapshot.storage} />
          <AuthSection auth={snapshot.auth} now={snapshot.server.now} />
        </div>
      )}
    </div>
  );
}

function OpsHeader({
  server,
  refreshing,
  autoRefresh,
  onAutoRefreshChange,
  onRefresh,
}: {
  server: OpsServerSection | null;
  refreshing: boolean;
  autoRefresh: boolean;
  onAutoRefreshChange: (enabled: boolean) => void;
  onRefresh: () => void;
}) {
  const release = server ? formatRelease(server.release) : null;

  return (
    <header className="ops-header">
      <div className="ops-header-top">
        <h2>Operations</h2>
        <div className="ops-controls">
          <label className="ops-toggle">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(event) => onAutoRefreshChange(event.target.checked)}
            />
            <span>Auto-refresh (10s)</span>
          </label>
          <button
            className="button button-secondary ops-refresh-button"
            type="button"
            aria-label="Refresh"
            aria-busy={refreshing}
            onClick={onRefresh}
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {server !== null && release !== null && (
        <div className="ops-status-strip" aria-label="Server status">
          <span className="ops-status-chip" title={release.title}>
            <span className="ops-status-label">Release</span>
            <span className="ops-mono">{release.label}</span>
          </span>
          <span className="ops-status-chip">
            <span className="ops-status-label">Uptime</span>
            <span>{formatDuration(server.uptimeSeconds)}</span>
          </span>
          <span className="ops-status-chip">
            <span className="ops-status-label">SQLite</span>
            <span>
              {formatBytes(server.sqlite.databaseBytes)} DB ·{" "}
              {formatBytes(server.sqlite.walBytes)} WAL ·{" "}
              {formatBytes(server.sqlite.freelistBytes)} freelist
            </span>
          </span>
          <span className="ops-status-chip">
            <span className="ops-status-label">Updated</span>
            <time dateTime={formatIso(server.now)}>
              {formatTimestamp(server.now)}
            </time>
          </span>
        </div>
      )}
    </header>
  );
}

function CapacityGauge({
  label,
  used,
  cap,
  usedText,
  capText,
  detail,
}: {
  label: string;
  used: number;
  cap: number;
  usedText?: string;
  capText?: string;
  detail?: string;
}) {
  const pct = fillPercent(used, cap);
  const warn = cap > 0 && used >= cap;
  return (
    <div className="ops-card ops-gauge-card">
      <div className="ops-gauge-head">
        <span className="ops-card-label">{label}</span>
        <strong className="ops-gauge-value">
          {usedText ?? used.toLocaleString()} /{" "}
          {capText ?? cap.toLocaleString()}
        </strong>
      </div>
      <div
        className="ops-bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={Math.min(used, cap)}
      >
        <div
          className={`ops-bar-fill${warn ? " ops-bar-fill-warn" : ""}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {detail && <p className="ops-card-detail">{detail}</p>}
    </div>
  );
}

function WorkersSection({
  workers,
  now,
}: {
  workers: OpsWorkersSection;
  now: number;
}) {
  const kindEntries: readonly (readonly [OpsJobKind, OpsJobStateCounts])[] = [
    ["generation", workers.countsByKind.generation],
    ["optimizer", workers.countsByKind.optimizer],
    ["sweep", workers.countsByKind.sweep],
    ["stub", workers.countsByKind.stub],
  ];

  return (
    <section className="ops-section" aria-labelledby="ops-workers-heading">
      <h3 id="ops-workers-heading">Workers &amp; Queue</h3>

      <div className="ops-gauge-grid">
        <CapacityGauge
          label="Run slots"
          used={workers.runSlots.inUse}
          cap={workers.runSlots.capacity}
          detail="Shared compute & worker permits"
        />
        <CapacityGauge
          label="Worker slots"
          used={workers.workerSlots.active}
          cap={workers.workerSlots.cap}
          detail="Active leased workers"
        />
        <CapacityGauge
          label="Work batches / min"
          used={workers.budgets.workBatchesPerMinute}
          cap={workers.budgets.workBatchesCap}
        />
        <CapacityGauge
          label="Input submissions / min"
          used={workers.budgets.inputSubmissionsPerMinute}
          cap={workers.budgets.inputSubmissionsCap}
        />
        <CapacityGauge
          label="Real queue"
          used={workers.queue.realActive}
          cap={workers.queue.realCap}
          detail={`Retained rows: ${workers.queue.realRetainedRows} / ${workers.queue.realRowsCap}`}
        />
        <CapacityGauge
          label="Ephemeral queue"
          used={workers.queue.ephemeralActive}
          cap={workers.queue.ephemeralCap}
          detail={`Retained rows: ${workers.queue.ephemeralRetainedRows} / ${workers.queue.ephemeralRowsCap}`}
        />
        <CapacityGauge
          label="Warm checkpoints"
          used={workers.queue.warmCheckpoints}
          cap={workers.queue.warmCheckpointsCap}
        />
      </div>

      <div className="ops-subsection">
        <h4>Jobs by kind</h4>
        <div className="ops-kind-grid">
          {kindEntries.map(([kind, counts]) => (
            <div key={kind} className="ops-card ops-kind-card">
              <strong className="ops-kind-title">{jobKindLabel(kind)}</strong>
              <dl className="ops-dl-compact">
                <div>
                  <dt>Queued</dt>
                  <dd>{counts.queued}</dd>
                </div>
                <div>
                  <dt>Running</dt>
                  <dd
                    className={
                      counts.running > 0 ? "ops-accent-text" : undefined
                    }
                  >
                    {counts.running}
                  </dd>
                </div>
                <div>
                  <dt>Paused</dt>
                  <dd>{counts.paused}</dd>
                </div>
                <div>
                  <dt>Succeeded</dt>
                  <dd>{counts.succeeded}</dd>
                </div>
                <div>
                  <dt>Failed</dt>
                  <dd
                    className={counts.failed > 0 ? "ops-warn-text" : undefined}
                  >
                    {counts.failed}
                  </dd>
                </div>
                <div>
                  <dt>Cancelled</dt>
                  <dd>{counts.cancelled}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      </div>

      <div className="ops-subsection">
        <h4>Recent failure reasons</h4>
        {workers.recentFailures.length === 0 ? (
          <p className="ops-empty">No recent worker failures.</p>
        ) : (
          <ul
            className="ops-failure-chips"
            aria-label="Recent worker failure reasons"
          >
            {workers.recentFailures.map((failure) => (
              <li key={failure.reason} className="ops-failure-chip">
                <span className="ops-failure-reason">{failure.reason}</span>
                <span className="ops-pill ops-pill-warn">{failure.count}×</span>
                <time
                  className="ops-muted-meta"
                  dateTime={formatIso(failure.latestAt)}
                >
                  {formatTimestamp(failure.latestAt)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="ops-subsection">
        <h4>Recent &amp; active jobs ({workers.jobs.length})</h4>
        {workers.jobs.length === 0 ? (
          <p className="ops-empty">No retained jobs.</p>
        ) : (
          <ul className="ops-card-list" aria-label="Recent and active jobs">
            {workers.jobs.map((job) => (
              <JobRow key={`${job.owner}:${job.id}`} job={job} now={now} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function JobRow({ job, now }: { job: OpsJobTelemetry; now: number }) {
  const progressPct = fillPercent(job.cursor, job.seedCount);
  return (
    <li className="ops-card ops-job-row">
      <div className="ops-job-head">
        <div className="ops-job-identity">
          <strong className="ops-wrap">{job.owner}</strong>
          <span className="ops-mono ops-muted-meta ops-wrap">{job.id}</span>
        </div>
        <div className="ops-badges">
          <span className="ops-pill">{jobKindLabel(job.kind)}</span>
          <span className={`ops-pill ops-state-${job.state}`}>
            {jobStateLabel(job.state)}
          </span>
          {job.ephemeral && <span className="ops-pill">Ephemeral</span>}
          {job.bookmarked && (
            <span className="ops-pill ops-pill-accent">Bookmarked</span>
          )}
        </div>
      </div>

      <div className="ops-job-progress">
        <div
          className="ops-bar"
          role="progressbar"
          aria-label={`Progress for ${job.owner} ${job.id}`}
          aria-valuemin={0}
          aria-valuemax={job.seedCount}
          aria-valuenow={Math.min(job.cursor, job.seedCount)}
        >
          <div className="ops-bar-fill" style={{ width: `${progressPct}%` }} />
        </div>
        <span className="ops-job-progress-text">
          {job.cursor.toLocaleString()} / {job.seedCount.toLocaleString()} (
          {progressPct}%)
        </span>
      </div>

      <div className="ops-job-meta">
        <span>{job.batches} batches</span>
        <span>Reserved {formatBytes(job.reservedBytes)}</span>
        {job.ratePerSecond !== null && job.rateUnit !== null && (
          <span className="ops-accent-text">
            {job.ratePerSecond.toLocaleString()} {job.rateUnit}
          </span>
        )}
        {job.lastHeartbeatAt !== null && (
          <span>Heartbeat {formatRelativeTime(job.lastHeartbeatAt, now)}</span>
        )}
        {job.leaseUntil !== null && (
          <span>Lease {formatRelativeTime(job.leaseUntil, now)}</span>
        )}
        <span>Created {formatRelativeTime(job.createdAt, now)}</span>
        {job.expiresAt !== null && (
          <span>Expires {formatRelativeTime(job.expiresAt, now)}</span>
        )}
      </div>

      {job.failure !== null && (
        <p className="ops-job-failure">Failure: {job.failure}</p>
      )}
    </li>
  );
}

function StorageSection({ storage }: { storage: OpsStorageSection }) {
  const {
    realQuota,
    ephemeralQuota,
    leases,
    reclaimable,
    games,
    assets,
    accounts,
  } = storage;
  const protectedStorage = storage.protected;

  return (
    <section className="ops-section" aria-labelledby="ops-storage-heading">
      <h3 id="ops-storage-heading">Storage &amp; Retention</h3>

      <div className="ops-quota-grid">
        <CapacityGauge
          label="Real storage quota"
          used={realQuota.reservedBytes}
          cap={realQuota.capBytes}
          usedText={formatBytes(realQuota.reservedBytes)}
          capText={formatBytes(realQuota.capBytes)}
          detail={`Actual artifacts: ${formatBytes(realQuota.actualArtifactBytes)} · Per-account cap: ${formatBytes(realQuota.ownerCapBytes)}`}
        />
        <CapacityGauge
          label="Ephemeral storage quota"
          used={ephemeralQuota.reservedBytes}
          cap={ephemeralQuota.capBytes}
          usedText={formatBytes(ephemeralQuota.reservedBytes)}
          capText={formatBytes(ephemeralQuota.capBytes)}
          detail={`Per-account cap: ${formatBytes(ephemeralQuota.ownerCapBytes)}`}
        />
      </div>

      <div className="ops-metric-grid">
        <div className="ops-card">
          <span className="ops-card-label">Active leases &amp; exports</span>
          <dl className="ops-dl">
            <div>
              <dt>Read leases</dt>
              <dd>{leases.activeReadLeases}</dd>
            </div>
            <div>
              <dt>Reservation leases</dt>
              <dd>{leases.activeReservationLeases}</dd>
            </div>
            <div>
              <dt>Export reservations</dt>
              <dd>{leases.activeExportReservations}</dd>
            </div>
            <div>
              <dt>Staged exports</dt>
              <dd>
                {leases.stagedExports} ({formatBytes(leases.stagedExportBytes)})
              </dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Protected (bookmarked)</span>
          <dl className="ops-dl">
            <div>
              <dt>Bookmarked jobs</dt>
              <dd>{protectedStorage.bookmarkedJobs}</dd>
            </div>
            <div>
              <dt>Protected bytes</dt>
              <dd>{formatBytes(protectedStorage.bookmarkedBytes)}</dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Reclaimable</span>
          <dl className="ops-dl">
            <div>
              <dt>Expired jobs</dt>
              <dd>
                {reclaimable.expiredJobs} (
                {formatBytes(reclaimable.expiredJobBytes)})
              </dd>
            </div>
            <div>
              <dt>Expired reservations</dt>
              <dd>
                {reclaimable.expiredReservations} (
                {formatBytes(reclaimable.expiredReservationBytes)})
              </dd>
            </div>
            <div>
              <dt>Deferred by lease</dt>
              <dd>{reclaimable.deferredByLeaseJobs}</dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Saved games</span>
          <dl className="ops-dl">
            <div>
              <dt>Active</dt>
              <dd>{games.active}</dd>
            </div>
            <div>
              <dt>Archived</dt>
              <dd>{games.archived}</dd>
            </div>
            <div>
              <dt>Public active</dt>
              <dd>{games.publicActive}</dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Artwork assets</span>
          <dl className="ops-dl">
            <div>
              <dt>Total stored</dt>
              <dd>
                {assets.totalAssets} ({formatBytes(assets.totalBytes)})
              </dd>
            </div>
            <div>
              <dt>Template assets</dt>
              <dd>
                {assets.templateAssets} ({formatBytes(assets.templateBytes)})
              </dd>
            </div>
            <div>
              <dt>Per-game cap</dt>
              <dd>
                {assets.perGameAssetCap} / {formatBytes(assets.perGameByteCap)}
              </dd>
            </div>
            <div>
              <dt>Per-account cap</dt>
              <dd>
                {assets.perAccountAssetCap} /{" "}
                {formatBytes(assets.perAccountByteCap)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="ops-subsection">
        <h4>Per-account storage &amp; session ledger</h4>
        {accounts.length === 0 ? (
          <p className="ops-empty">No accounts found.</p>
        ) : (
          <div className="ops-table-wrap">
            <table
              className="ops-ledger-table"
              aria-label="Per-account storage and session ledger"
            >
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Games</th>
                  <th scope="col">Assets</th>
                  <th scope="col">Jobs</th>
                  <th scope="col">Reserved</th>
                  <th scope="col">Protected</th>
                  <th scope="col">Reclaimable</th>
                  <th scope="col">Leases</th>
                  <th scope="col">Sessions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((row) => (
                  <AccountLedgerRow key={row.username} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function AccountLedgerRow({ row }: { row: OpsAccountStorageLedger }) {
  return (
    <tr>
      <td data-label="Account" className="ops-ledger-account">
        <strong className="ops-wrap">{row.username}</strong>
        <span className="ops-badges">
          <span className="ops-pill">
            {row.role === "root" ? "Root" : "Member"}
          </span>
          {row.disabled && (
            <span className="ops-pill ops-pill-warn">Disabled</span>
          )}
        </span>
      </td>
      <td data-label="Games">
        {row.activeGames} active / {row.archivedGames} archived
      </td>
      <td data-label="Assets">
        {row.assetCount} ({formatBytes(row.assetBytes)})
      </td>
      <td data-label="Jobs">
        {row.liveJobs} live ({row.activeJobs} active)
      </td>
      <td data-label="Reserved">
        <div className="ops-ledger-stack">
          <div>
            {formatBytes(row.reservedBytes)} / {formatBytes(row.quotaCapBytes)}
          </div>
          <div className="ops-muted-meta">
            Actual {formatBytes(row.actualArtifactBytes)} · Ephemeral{" "}
            {formatBytes(row.ephemeralReservedBytes)}
          </div>
        </div>
      </td>
      <td data-label="Protected">
        {row.bookmarkedJobs} ({formatBytes(row.bookmarkedBytes)})
      </td>
      <td data-label="Reclaimable">
        {row.reclaimableJobs} ({formatBytes(row.reclaimableBytes)})
      </td>
      <td data-label="Leases">{row.activeLeases}</td>
      <td data-label="Sessions">{row.liveSessions}</td>
    </tr>
  );
}

function AuthSection({ auth, now }: { auth: OpsAuthSection; now: number }) {
  const { rateLimits } = auth;

  return (
    <section className="ops-section" aria-labelledby="ops-auth-heading">
      <h3 id="ops-auth-heading">Sessions &amp; Auth</h3>

      <div className="ops-metric-grid">
        <div className="ops-card">
          <span className="ops-card-label">Sessions</span>
          <dl className="ops-dl">
            <div>
              <dt>Active</dt>
              <dd>{auth.activeSessions}</dd>
            </div>
            <div>
              <dt>Stale</dt>
              <dd>{auth.staleSessions}</dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Session timeouts</span>
          <dl className="ops-dl">
            <div>
              <dt>Idle</dt>
              <dd>{formatDuration(auth.idleTimeoutSeconds)}</dd>
            </div>
            <div>
              <dt>Absolute</dt>
              <dd>{formatDuration(auth.absoluteTimeoutSeconds)}</dd>
            </div>
          </dl>
        </div>

        <div className="ops-card">
          <span className="ops-card-label">Rate limits</span>
          <dl className="ops-dl">
            <div>
              <dt>Active buckets</dt>
              <dd>{rateLimits.activeBucketCount}</dd>
            </div>
            <div>
              <dt>Locked buckets</dt>
              <dd
                className={
                  rateLimits.lockedBucketCount > 0 ? "ops-warn-text" : undefined
                }
              >
                {rateLimits.lockedBucketCount}
              </dd>
            </div>
            <div>
              <dt>Policy</dt>
              <dd>
                {rateLimits.usernameLimit} user / {rateLimits.addressLimit} addr
                per {formatDuration(rateLimits.windowSeconds)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="ops-two-col">
        <div className="ops-subsection">
          <h4>Active sessions ({auth.sessions.length})</h4>
          {auth.sessions.length === 0 ? (
            <p className="ops-empty">No active sessions.</p>
          ) : (
            <ul className="ops-card-list" aria-label="Active sessions">
              {auth.sessions.map((session, index) => (
                <li
                  key={`${session.username}-${session.createdAt}-${session.client}-${index}`}
                  className="ops-card ops-compact-row"
                >
                  <div className="ops-row-head">
                    <strong className="ops-wrap">{session.username}</strong>
                    <span className="ops-pill">
                      {session.role === "root" ? "Root" : "Member"}
                    </span>
                    <span className="ops-mono ops-muted-meta ops-wrap">
                      {session.client}
                    </span>
                  </div>
                  <div className="ops-row-meta">
                    <span>
                      Last seen{" "}
                      <time dateTime={formatIso(session.lastSeenAt)}>
                        {formatTimestamp(session.lastSeenAt)}
                      </time>
                    </span>
                    <span>
                      Idle expires{" "}
                      {formatRelativeTime(session.idleExpiresAt, now)}
                    </span>
                    <span>
                      Absolute expires{" "}
                      {formatRelativeTime(session.absoluteExpiresAt, now)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ops-subsection">
          <h4>Recent sign-ins ({auth.recentEvents.length})</h4>
          {auth.recentEvents.length === 0 ? (
            <p className="ops-empty">No recent sign-in events.</p>
          ) : (
            <ul className="ops-card-list" aria-label="Recent sign-ins">
              {auth.recentEvents.map((event, index) => (
                <li
                  key={`${event.username}-${event.loggedInAt}-${event.client}-${index}`}
                  className="ops-card ops-compact-row"
                >
                  <div className="ops-row-head">
                    <strong className="ops-wrap">{event.username}</strong>
                    <span className="ops-pill">
                      {event.role === "root" ? "Root" : "Member"}
                    </span>
                    <span className="ops-mono ops-muted-meta ops-wrap">
                      {event.client}
                    </span>
                  </div>
                  <div className="ops-row-meta">
                    <time dateTime={formatIso(event.loggedInAt)}>
                      {formatTimestamp(event.loggedInAt)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="ops-two-col">
        <div className="ops-subsection">
          <h4>
            Active rate-limit buckets ({rateLimits.activeBuckets.length} of{" "}
            {rateLimits.activeBucketCount})
          </h4>
          {rateLimits.activeBuckets.length === 0 ? (
            <p className="ops-empty">No active rate-limit buckets.</p>
          ) : (
            <ul
              className="ops-card-list"
              aria-label="Active rate-limit buckets"
            >
              {rateLimits.activeBuckets.map((bucket, index) => (
                <li
                  key={`${bucket.keyType}-${bucket.username ?? bucket.address ?? "unknown"}-${index}`}
                  className="ops-card ops-compact-row"
                >
                  <div className="ops-row-head">
                    <span className="ops-pill">
                      {bucket.keyType === "username" ? "Username" : "Address"}
                    </span>
                    <strong className="ops-wrap">
                      {bucketTargetLabel(bucket)}
                    </strong>
                    <span
                      className={`ops-pill${bucket.locked ? " ops-pill-warn" : ""}`}
                    >
                      {bucket.locked ? "Locked" : "Active"}
                    </span>
                  </div>
                  <div className="ops-row-meta">
                    <span>
                      {bucket.failures} / {bucket.limit} failures
                    </span>
                    {bucket.locked && (
                      <span className="ops-warn-text">
                        Retry in {formatDuration(bucket.retryAfterSeconds)}
                      </span>
                    )}
                    <span>
                      Last failure{" "}
                      <time dateTime={formatIso(bucket.lastFailureAt)}>
                        {formatTimestamp(bucket.lastFailureAt)}
                      </time>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ops-subsection">
          <h4>Recent auth failures ({rateLimits.recentFailures.length})</h4>
          {rateLimits.recentFailures.length === 0 ? (
            <p className="ops-empty">No recent authentication failures.</p>
          ) : (
            <ul className="ops-card-list" aria-label="Recent auth failures">
              {rateLimits.recentFailures.map((failure, index) => (
                <li
                  key={`${failure.occurredAt}-${failure.scope}-${failure.client}-${index}`}
                  className="ops-card ops-compact-row"
                >
                  <div className="ops-row-head">
                    <span className="ops-pill">
                      {failureScopeLabel(failure.scope)}
                    </span>
                    <span
                      className={`ops-pill${
                        failure.outcome === "rate_limited"
                          ? " ops-pill-warn"
                          : ""
                      }`}
                    >
                      {failureOutcomeLabel(failure.outcome)}
                    </span>
                    <strong className="ops-wrap">
                      {failure.knownAccount && failure.username !== null
                        ? failure.username
                        : REDACTED_ACCOUNT}
                    </strong>
                  </div>
                  <div className="ops-row-meta">
                    <time dateTime={formatIso(failure.occurredAt)}>
                      {formatTimestamp(failure.occurredAt)}
                    </time>
                    <span className="ops-mono ops-wrap">{failure.client}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

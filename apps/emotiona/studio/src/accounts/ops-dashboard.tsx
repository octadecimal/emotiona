import { Button } from "@slotbench/ui/button";
import { Panel, panelClassName } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import { createPortal } from "react-dom";
import type { MouseEvent, ReactNode } from "react";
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
import { AccountInspector } from "./inspector";
import { OpsRows } from "./ops-rows";
import {
  fullAccountQuota,
  isFull,
  isSearchShortfall,
  operationIssues,
  workerLimits,
} from "./ops-status";
import { Icon } from "./views";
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

function formatTimestamp(unixSeconds: number, now?: number): string {
  const date = new Date(unixSeconds * 1000);
  const today =
    now !== undefined &&
    date.toDateString() === new Date(now * 1000).toDateString();
  return today ? date.toLocaleTimeString() : date.toLocaleString();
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

type Reveal = { id: string };

type OpsSelection =
  | { type: "server" }
  | { type: "job"; id: string; owner: string }
  | { type: "ledger"; username: string };

export function OpsDashboard({
  onForbidden,
  phone = false,
  actionHost,
  inspectorHost,
}: {
  onForbidden: () => void;
  phone?: boolean;
  actionHost?: HTMLElement | null;
  inspectorHost?: HTMLElement | null;
}) {
  const [selection, setSelection] = useState<OpsSelection | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const trigger = useRef<HTMLElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);

  function select(event: MouseEvent<HTMLElement>, details: OpsSelection) {
    trigger.current = event.currentTarget;
    setSelection(details);
  }

  const [snapshot, setSnapshot] = useState<AdminOpsSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<"failed" | "expired" | null>(null);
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
        setSelection((current) => {
          if (
            current?.type === "job" &&
            !result.value.workers.jobs.some(
              ({ id, owner }) => current.id === id && current.owner === owner,
            )
          )
            return null;
          if (
            current?.type === "ledger" &&
            !result.value.storage.accounts.some(
              ({ username }) => current.username === username,
            )
          )
            return null;
          return current;
        });
        setError(null);
      } else if (result.error === "forbidden") {
        setAutoRefresh(false);
        onForbiddenRef.current();
      } else if (result.error === "unauthenticated") {
        setAutoRefresh(false);
        setSnapshot(null);
        setSelection(null);
        setError("expired");
      } else {
        setError("failed");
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

  const issues = snapshot ? operationIssues(snapshot) : null;
  const selectedJob =
    selection?.type === "job"
      ? snapshot?.workers.jobs.find(
          ({ id, owner }) => id === selection.id && owner === selection.owner,
        )
      : undefined;
  const selectedLedger =
    selection?.type === "ledger"
      ? snapshot?.storage.accounts.find(
          ({ username }) => username === selection.username,
        )
      : undefined;
  const inspectorTitle = selectedJob
    ? "Job"
    : selectedLedger
      ? "Account"
      : "Server";
  const inspectorContent =
    selectedJob && snapshot ? (
      <JobDetails job={selectedJob} now={snapshot.server.now} />
    ) : selectedLedger ? (
      <LedgerDetails row={selectedLedger} />
    ) : snapshot ? (
      <ServerFacts server={snapshot.server} />
    ) : null;

  function show(
    id: string,
    details?: Exclude<OpsSelection, { type: "server" }>,
  ) {
    setReveal({ id });
    requestAnimationFrame(() => {
      const section = document.getElementById(id);
      const target = details
        ? Array.from(
            section?.querySelectorAll<HTMLButtonElement>("[data-ops-row]") ??
              [],
          ).find(({ dataset }) =>
            details.type === "job"
              ? dataset["jobId"] === details.id &&
                dataset["jobOwner"] === details.owner
              : dataset["ledgerAccount"] === details.username,
          )
        : section?.querySelector<HTMLElement>("[data-ops-attention]");
      const destination = target ?? section;
      destination?.scrollIntoView?.({ block: "nearest" });
      if (details && target) {
        trigger.current = target;
        setSelection(details);
      } else {
        destination?.focus({ preventScroll: true });
      }
    });
  }

  const errorMessage = "Operations telemetry could not be loaded.";
  const hasAttention =
    issues &&
    (issues.workerLimitFull ||
      issues.storageLimitFull ||
      issues.fullLedgerAccount ||
      issues.lockedSignIn);
  const controls = (
    <OpsHeader
      refreshButton={refreshButton}
      refreshing={refreshing}
      autoRefresh={autoRefresh}
      onAutoRefreshChange={setAutoRefresh}
      onRefresh={load}
      phone={phone}
      serverButton={
        phone && snapshot ? (
          <Button
            type="button"
            variant="secondary"
            onClick={(event) => select(event, { type: "server" })}
          >
            Server
          </Button>
        ) : undefined
      }
    />
  );
  const inspector = snapshot ? (
    <AccountInspector
      title={inspectorTitle}
      phone={phone}
      trigger={trigger}
      fallbackTrigger={refreshButton}
      focusKey={selection}
      onClose={
        selectedJob || selectedLedger || selection?.type === "server"
          ? () => setSelection(null)
          : undefined
      }
    >
      {inspectorContent}
    </AccountInspector>
  ) : null;

  return (
    <div className="ops-layout">
      <div className="ops-dashboard">
        {error !== "expired" &&
          !phone &&
          (actionHost ? createPortal(controls, actionHost) : controls)}

        {error !== "expired" && phone && !snapshot && controls}
        {error === "expired" && (
          <p className="account-error" role="alert">
            Your session expired. Sign in again to view operations.
          </p>
        )}
        {snapshot === null && error === null && (
          <p className="account-placeholder" aria-busy="true">
            Loading operations telemetry…
          </p>
        )}

        {snapshot === null && error === "failed" && (
          <div className="account-load-failed">
            <p className="account-error" role="alert">
              {errorMessage}
            </p>
            <Button variant="secondary" type="button" onClick={load}>
              Try again
            </Button>
          </div>
        )}

        {snapshot !== null && error === "failed" && (
          <div className="ops-alert-bar" role="alert">
            <span className="ops-alert-text">
              {errorMessage} Showing last loaded snapshot.
            </span>
            <Button variant="secondary" type="button" onClick={load}>
              Try again
            </Button>
          </div>
        )}

        {snapshot !== null && issues !== null && (
          <div className="ops-sections">
            <Panel className="ops-verdict" aria-label="Operations status">
              <h2 className="ui-heading">
                <span
                  className="ui-status"
                  aria-hidden="true"
                  data-status={
                    issues.failedJob
                      ? "failed"
                      : hasAttention
                        ? "attention"
                        : "passed"
                  }
                />
                {issues.failedJob
                  ? "Failing"
                  : hasAttention
                    ? "Needs attention"
                    : "Healthy"}
              </h2>
              {!issues.failedJob && !hasAttention && (
                <p className="ui-label">
                  No limits are full and no jobs have failed.
                </p>
              )}
              {issues.failedJob && (
                <Issue
                  label="A job failed"
                  status="failed"
                  onShow={() => {
                    const job = issues.latestFailedJob;
                    if (job)
                      show("ops-jobs", {
                        type: "job",
                        id: job.id,
                        owner: job.owner,
                      });
                    else show("ops-reasons");
                  }}
                />
              )}
              {issues.workerLimitFull && (
                <Issue
                  label="A worker or queue limit is full"
                  onShow={() => show("ops-worker-limits")}
                />
              )}
              {issues.storageLimitFull && (
                <Issue
                  label="A storage limit is full"
                  onShow={() => show("ops-storage-limits")}
                />
              )}
              {issues.fullLedgerAccount && (
                <Issue
                  label={`Storage quota is full for ${issues.fullLedgerAccount.username}`}
                  onShow={() => {
                    const row = issues.fullLedgerAccount;
                    if (row)
                      show("ops-ledger", {
                        type: "ledger",
                        username: row.username,
                      });
                  }}
                />
              )}
              {issues.lockedSignIn && (
                <Issue
                  label="A sign-in is locked"
                  onShow={() => show("ops-rate-buckets")}
                />
              )}
            </Panel>
            {phone && controls}
            <WorkersSection
              workers={snapshot.workers}
              selected={selectedJob}
              now={snapshot.server.now}
              reveal={reveal}
              onSelect={select}
              phone={phone}
            />
            <StorageSection
              storage={snapshot.storage}
              selected={selectedLedger}
              reveal={reveal}
              onSelect={select}
              phone={phone}
            />
            <AuthSection
              auth={snapshot.auth}
              now={snapshot.server.now}
              reveal={reveal}
              phone={phone}
            />
          </div>
        )}
      </div>
      {inspectorHost ? createPortal(inspector, inspectorHost) : inspector}
    </div>
  );
}

function Issue({
  label,
  status = "attention",
  onShow,
}: {
  label: string;
  status?: "attention" | "failed";
  onShow: () => void;
}) {
  return (
    <div className="ui-row ops-issue">
      <span className="ui-status" aria-hidden="true" data-status={status} />
      <span>{label}</span>
      <Button
        type="button"
        className="button-quiet"
        aria-label={`Show: ${label}`}
        onClick={onShow}
      >
        Show
      </Button>
    </div>
  );
}

function OpsHeader({
  serverButton,
  refreshButton,
  phone,
  refreshing,
  autoRefresh,
  onAutoRefreshChange,
  onRefresh,
}: {
  serverButton?: ReactNode;
  refreshButton: React.RefObject<HTMLButtonElement | null>;
  phone: boolean;
  refreshing: boolean;
  autoRefresh: boolean;
  onAutoRefreshChange: (enabled: boolean) => void;
  onRefresh: () => void;
}) {
  return (
    <header className="ops-header">
      <div className="ops-header-top">
        <div className="ops-controls">
          {serverButton}
          <label className="ops-toggle">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(event) => onAutoRefreshChange(event.target.checked)}
            />
            <span>Auto-refresh (10s)</span>
          </label>
          <div className={phone ? "account-dock" : undefined}>
            <Button
              ref={refreshButton}
              variant="secondary"
              className="ops-refresh-button"
              type="button"
              aria-label="Refresh"
              aria-busy={refreshing}
              onClick={onRefresh}
            >
              <Icon size={14}>
                <path d="M20 5v5h-5M20 10a8 8 0 1 0 .3 4" />
              </Icon>
              {refreshing ? "Refreshing…" : "Refresh"}
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}

function ServerFacts({ server }: { server: OpsServerSection }) {
  const release = formatRelease(server.release);
  return (
    <div aria-label="Server status">
      <h3 className="ui-heading">Server</h3>
      <dl className="account-summary-stats">
        <div>
          <dt>Release</dt>
          <dd title={release.title} className="ops-mono">
            {release.label}
          </dd>
        </div>
        <div>
          <dt>Uptime</dt>
          <dd>{formatDuration(server.uptimeSeconds)}</dd>
        </div>
        <div>
          <dt>SQLite</dt>
          <dd>
            {formatBytes(server.sqlite.databaseBytes)} DB ·{" "}
            {formatBytes(server.sqlite.walBytes)} WAL ·{" "}
            {formatBytes(server.sqlite.freelistBytes)} freelist
          </dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>
            <time dateTime={formatIso(server.now)}>
              {formatTimestamp(server.now)}
            </time>
          </dd>
        </div>
      </dl>
    </div>
  );
}
function OpsDetails({
  phone,
  title,
  summary,
  children,
}: {
  phone: boolean;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!phone)
    return (
      <>
        <strong className="ops-kind-title">{title}</strong>
        {children}
      </>
    );
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ops-row-trigger"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span>
          <strong className="ops-wrap">{title}</strong>
          <br />
          <span className="ui-label">{summary}</span>
        </span>
        <Icon size={14}>
          <path d="m9 6 6 6-6 6" />
        </Icon>
      </button>
      {
        <AccountInspector
          phone
          title={title}
          trigger={trigger}
          onClose={open ? () => setOpen(false) : undefined}
        >
          {children}
        </AccountInspector>
      }
    </>
  );
}

function CapacityGauge({
  label,
  used,
  cap,
  usedText,
  capText,
  detail,
  retained,
}: {
  label: string;
  used: number;
  cap: number;
  usedText?: string;
  capText?: string;
  detail?: string | undefined;
  retained?: { used: number; cap: number } | undefined;
}) {
  const pct = fillPercent(used, cap);
  const warn = isFull(used, cap);
  const retainedFull =
    retained !== undefined && isFull(retained.used, retained.cap);
  const full = warn || retainedFull;
  return (
    <div
      className="ops-gauge-card"
      tabIndex={full ? -1 : undefined}
      data-ops-attention={full ? "" : undefined}
    >
      <strong className="ops-gauge-label">{label}</strong>
      <span className="ops-card-detail" data-full={retainedFull}>
        {retained
          ? `Retained rows: ${retained.used} / ${retained.cap}`
          : detail}
      </span>
      <strong className="ops-gauge-value" data-full={warn}>
        {usedText ?? used.toLocaleString()} / {capText ?? cap.toLocaleString()}
      </strong>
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
    </div>
  );
}

function WorkersSection({
  workers,
  selected,
  now,
  reveal,
  onSelect,
  phone,
}: {
  workers: OpsWorkersSection;
  selected: OpsJobTelemetry | undefined;
  now: number;
  reveal: Reveal | null;
  onSelect: (event: MouseEvent<HTMLElement>, selection: OpsSelection) => void;
  phone: boolean;
}) {
  const kindEntries: readonly (readonly [OpsJobKind, OpsJobStateCounts])[] = [
    ["generation", workers.countsByKind.generation],
    ["optimizer", workers.countsByKind.optimizer],
    ["sweep", workers.countsByKind.sweep],
    ["stub", workers.countsByKind.stub],
  ];
  const latestFailure = workers.recentFailures
    .filter(({ reason }) => !isSearchShortfall(reason))
    .reduce<(typeof workers.recentFailures)[number] | undefined>(
      (latest, reason) =>
        !latest || reason.latestAt > latest.latestAt ? reason : latest,
      undefined,
    );

  return (
    <section className="ops-section" aria-labelledby="ops-workers-heading">
      <h3 id="ops-workers-heading">Workers &amp; Queue</h3>

      <div
        id="ops-worker-limits"
        tabIndex={-1}
        className={panelClassName({ className: "ops-gauge-grid" })}
      >
        <h4
          className={panelClassName({
            part: "header",
            className: "ui-heading",
          })}
        >
          Limits
        </h4>
        {workerLimits(workers).map((limit) => (
          <CapacityGauge key={limit.label} {...limit} />
        ))}
      </div>

      <div className={panelClassName({ className: "ops-subsection" })}>
        <h4>Jobs by kind</h4>
        <div className="ops-kind-grid">
          {kindEntries.map(([kind, counts]) => (
            <div
              key={kind}
              className={panelClassName({
                className: "ops-card ops-kind-card",
              })}
            >
              <OpsDetails
                phone={phone}
                title={jobKindLabel(kind)}
                summary={`${counts.running} running · ${counts.queued} queued`}
              >
                <dl className="ops-dl-compact">
                  <div>
                    <dt>Queued</dt>
                    <dd>{counts.queued}</dd>
                  </div>
                  <div>
                    <dt>Running</dt>
                    <dd>{counts.running}</dd>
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
                    <dd>{counts.failed}</dd>
                  </div>
                  <div>
                    <dt>Cancelled</dt>
                    <dd>{counts.cancelled}</dd>
                  </div>
                </dl>
              </OpsDetails>
            </div>
          ))}
        </div>
      </div>

      <div
        className={panelClassName({ className: "ops-subsection" })}
        id="ops-reasons"
        tabIndex={-1}
      >
        <h4>Recent failure reasons</h4>
        {workers.recentFailures.length === 0 ? (
          <p className="ops-empty">No recent worker failures.</p>
        ) : (
          <OpsRows
            rows={workers.recentFailures}
            reveal={reveal?.id === "ops-reasons" ? reveal : undefined}
          >
            {(rows, id) => (
              <ul
                id={id}
                className="ops-failure-chips"
                aria-label="Recent worker failure reasons"
              >
                {rows.map((failure) => (
                  <li
                    key={failure.reason}
                    className="ops-failure-chip"
                    tabIndex={failure === latestFailure ? -1 : undefined}
                    data-ops-attention={
                      failure === latestFailure ? "" : undefined
                    }
                  >
                    <span
                      className="ui-status"
                      aria-hidden="true"
                      data-status={
                        isSearchShortfall(failure.reason)
                          ? "attention"
                          : "failed"
                      }
                    />
                    <span className="ops-failure-reason">{failure.reason}</span>
                    <Chip>{failure.count}×</Chip>
                    <time
                      className="ops-muted-meta"
                      dateTime={formatIso(failure.latestAt)}
                      title={formatTimestamp(failure.latestAt)}
                    >
                      {formatTimestamp(failure.latestAt, now)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </OpsRows>
        )}
      </div>

      <div
        className={panelClassName({ className: "ops-subsection" })}
        id="ops-jobs"
        tabIndex={-1}
      >
        <h4>Recent &amp; active jobs ({workers.jobs.length})</h4>
        {workers.jobs.length === 0 ? (
          <p className="ops-empty">No retained jobs.</p>
        ) : (
          <OpsRows
            rows={workers.jobs}
            reveal={reveal?.id === "ops-jobs" ? reveal : undefined}
          >
            {(rows, id) => (
              <ul
                id={id}
                className="ops-card-list"
                aria-label="Recent and active jobs"
              >
                {rows.map((job) => (
                  <JobRow
                    key={`${job.owner}:${job.id}`}
                    job={job}
                    selected={job === selected}
                    now={now}
                    onSelect={(event) =>
                      onSelect(event, {
                        type: "job",
                        id: job.id,
                        owner: job.owner,
                      })
                    }
                  />
                ))}
              </ul>
            )}
          </OpsRows>
        )}
      </div>
    </section>
  );
}

function JobRow({
  job,
  now,
  selected,
  onSelect,
}: {
  job: OpsJobTelemetry;
  now: number;
  selected: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <li className="ops-card ops-job-row">
      <button
        type="button"
        className="ops-row-trigger"
        data-ops-row=""
        aria-expanded={selected}
        data-job-id={job.id}
        data-job-owner={job.owner}
        onClick={onSelect}
        aria-label={`View job ${job.id} for ${job.owner}`}
      >
        <span>
          {job.owner} <span className="ops-mono ops-muted-meta">{job.id}</span>
        </span>
        <JobStatus job={job} />
        <Icon size={14}>
          <path d="m9 6 6 6-6 6" />
        </Icon>
      </button>
      <JobDetails job={job} now={now} summary />
    </li>
  );
}

function JobStatus({ job }: { job: OpsJobTelemetry }) {
  if (job.state === "running")
    return (
      <span className="ops-job-status">
        <span className="ui-status ops-live" aria-hidden="true">
          <Icon size={14}>
            <path d="m9 6 9 6-9 6z" />
          </Icon>
        </span>
        Running
      </span>
    );
  const shortfall = job.state === "failed" && isSearchShortfall(job.failure);
  const status = shortfall
    ? "attention"
    : job.state === "failed"
      ? "failed"
      : job.state === "succeeded"
        ? "passed"
        : "skipped";
  return (
    <span className="ops-job-status">
      <span className="ui-status" data-status={status} aria-hidden="true" />
      {shortfall
        ? job.failure === "seed_budget"
          ? "Seed limit reached"
          : "Retained outcomes limit reached"
        : jobStateLabel(job.state)}
    </span>
  );
}

function JobDetails({
  job,
  now,
  summary = false,
}: {
  job: OpsJobTelemetry;
  now: number;
  summary?: boolean;
}) {
  const progressPct = fillPercent(job.cursor, job.seedCount);
  return (
    <div className="ops-job-details">
      {!summary && (
        <div className="ops-job-head">
          <h3 className="ui-heading">
            {job.owner} · {job.id}
          </h3>
          <JobStatus job={job} />
        </div>
      )}
      <div className="ops-badges">
        <Chip>{jobKindLabel(job.kind)}</Chip>
        {job.ephemeral && <Chip>Ephemeral</Chip>}
        {job.bookmarked && <Chip>Bookmarked</Chip>}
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
          <div
            className={
              job.state === "running"
                ? "ops-bar-fill ops-bar-fill-live"
                : "ops-bar-fill"
            }
            style={{ width: `${progressPct}%` }}
          />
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
          <span>
            {job.ratePerSecond.toLocaleString()} {job.rateUnit}
          </span>
        )}
        {!summary && job.driver && <span>{job.driver}</span>}
        {!summary && job.lastClaimAt !== null && (
          <span>Claimed {formatRelativeTime(job.lastClaimAt, now)}</span>
        )}
        {!summary && job.lastHeartbeatAt !== null && (
          <span>Heartbeat {formatRelativeTime(job.lastHeartbeatAt, now)}</span>
        )}
        {!summary && job.leaseUntil !== null && (
          <span>Lease {formatRelativeTime(job.leaseUntil, now)}</span>
        )}
        {!summary && (
          <span>Created {formatRelativeTime(job.createdAt, now)}</span>
        )}
        {!summary && job.expiresAt !== null && (
          <span>Expires {formatRelativeTime(job.expiresAt, now)}</span>
        )}
      </div>

      {job.failure !== null && (
        <p className="ops-job-failure">Failure: {job.failure}</p>
      )}
    </div>
  );
}

function StorageSection({
  storage,
  selected,
  reveal,
  onSelect,
  phone,
}: {
  storage: OpsStorageSection;
  selected: OpsAccountStorageLedger | undefined;
  reveal: Reveal | null;
  onSelect: (event: MouseEvent<HTMLElement>, selection: OpsSelection) => void;
  phone: boolean;
}) {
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

      <div
        id="ops-storage-limits"
        tabIndex={-1}
        className={panelClassName({ className: "ops-quota-grid" })}
      >
        <h4
          className={panelClassName({
            part: "header",
            className: "ui-heading",
          })}
        >
          Quotas
        </h4>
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
        <div className={panelClassName({ className: "ops-card" })}>
          <OpsDetails
            phone={phone}
            title="Active leases &amp; exports"
            summary={`${leases.activeReadLeases + leases.activeReservationLeases + leases.activeExportReservations} active`}
          >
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
                  {leases.stagedExports} (
                  {formatBytes(leases.stagedExportBytes)})
                </dd>
              </div>
            </dl>
          </OpsDetails>
        </div>

        <div className={panelClassName({ className: "ops-card" })}>
          <OpsDetails
            phone={phone}
            title="Protected (bookmarked)"
            summary={`${protectedStorage.bookmarkedJobs} bookmarked`}
          >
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
          </OpsDetails>
        </div>

        <div className={panelClassName({ className: "ops-card" })}>
          <OpsDetails
            phone={phone}
            title="Reclaimable"
            summary={`${reclaimable.expiredJobs} expired jobs`}
          >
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
          </OpsDetails>
        </div>

        <div className={panelClassName({ className: "ops-card" })}>
          <OpsDetails
            phone={phone}
            title="Saved games"
            summary={`${games.active} active`}
          >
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
          </OpsDetails>
        </div>

        <div className={panelClassName({ className: "ops-card" })}>
          <OpsDetails
            phone={phone}
            title="Artwork assets"
            summary={`${assets.totalAssets} stored`}
          >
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
                  {assets.perGameAssetCap} /{" "}
                  {formatBytes(assets.perGameByteCap)}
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
          </OpsDetails>
        </div>
      </div>

      <div
        className={panelClassName({ className: "ops-subsection" })}
        id="ops-ledger"
        tabIndex={-1}
      >
        <h4>Per-account storage &amp; session ledger</h4>
        {accounts.length === 0 ? (
          <p className="ops-empty">No accounts found.</p>
        ) : (
          <div className="ops-table-wrap">
            <OpsRows
              rows={accounts}
              reveal={reveal?.id === "ops-ledger" ? reveal : undefined}
            >
              {(rows, id) => (
                <table
                  id={id}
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
                    {rows.map((row) => (
                      <AccountLedgerRow
                        key={row.username}
                        row={row}
                        selected={row === selected}
                        ephemeralCap={ephemeralQuota.ownerCapBytes}
                        onSelect={(event) =>
                          onSelect(event, {
                            type: "ledger",
                            username: row.username,
                          })
                        }
                      />
                    ))}
                  </tbody>
                </table>
              )}
            </OpsRows>
          </div>
        )}
      </div>
    </section>
  );
}

function AccountLedgerRow({
  row,
  selected,
  ephemeralCap,
  onSelect,
}: {
  row: OpsAccountStorageLedger;
  selected: boolean;
  ephemeralCap: number;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <tr data-selected={selected}>
      <td data-label="Account" className="ops-ledger-account">
        <Button
          className="button-quiet ops-wrap"
          data-ops-row=""
          data-ledger-account={row.username}
          aria-expanded={selected}
          type="button"
          onClick={onSelect}
        >
          {row.username}
        </Button>
        <span className="ops-badges">
          <Chip>{row.role === "root" ? "Root" : "Member"}</Chip>
          {row.disabled && <Chip>Disabled</Chip>}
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
          <div data-full={isFull(row.reservedBytes, row.quotaCapBytes)}>
            {formatBytes(row.reservedBytes)} / {formatBytes(row.quotaCapBytes)}
          </div>
          <div className="ops-muted-meta">
            Actual {formatBytes(row.actualArtifactBytes)} ·{" "}
            <span data-full={isFull(row.ephemeralReservedBytes, ephemeralCap)}>
              Ephemeral {formatBytes(row.ephemeralReservedBytes)}
            </span>
            {fullAccountQuota(row, ephemeralCap) && (
              <span className="ops-quota-full"> · Limit full</span>
            )}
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

function LedgerDetails({ row }: { row: OpsAccountStorageLedger }) {
  const facts = [
    [
      "Reserved",
      `${formatBytes(row.reservedBytes)} / ${formatBytes(row.quotaCapBytes)}`,
    ],
    ["Actual artifacts", formatBytes(row.actualArtifactBytes)],
    ["Ephemeral reserved", formatBytes(row.ephemeralReservedBytes)],
    ["Games", `${row.activeGames} active / ${row.archivedGames} archived`],
    ["Artwork", `${row.assetCount} (${formatBytes(row.assetBytes)})`],
    ["Jobs", `${row.liveJobs} live (${row.activeJobs} active)`],
    [
      "Protected",
      `${row.bookmarkedJobs} (${formatBytes(row.bookmarkedBytes)})`,
    ],
    [
      "Reclaimable",
      `${row.reclaimableJobs} (${formatBytes(row.reclaimableBytes)})`,
    ],
    ["Leases", row.activeLeases],
    ["Sessions", row.liveSessions],
  ];
  return (
    <div>
      <h3 className="ui-heading">{row.username}</h3>
      <dl className="account-summary-stats">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AuthSection({
  auth,
  now,
  reveal,
  phone,
}: {
  auth: OpsAuthSection;
  now: number;
  reveal: Reveal | null;
  phone: boolean;
}) {
  const { rateLimits } = auth;
  const latestLock = rateLimits.activeBuckets.reduce<
    (typeof rateLimits.activeBuckets)[number] | undefined
  >(
    (latest, bucket) =>
      bucket.locked && (!latest || bucket.lastFailureAt > latest.lastFailureAt)
        ? bucket
        : latest,
    undefined,
  );

  return (
    <section className="ops-section" aria-labelledby="ops-auth-heading">
      <h3 id="ops-auth-heading">Sessions &amp; Auth</h3>

      <div className="ops-metric-grid">
        <div className={panelClassName({ className: "ops-card" })}>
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

        <div className={panelClassName({ className: "ops-card" })}>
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

        <div className={panelClassName({ className: "ops-card" })}>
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
        <div className={panelClassName({ className: "ops-subsection" })}>
          <h4>Active sessions ({auth.sessions.length})</h4>
          {auth.sessions.length === 0 ? (
            <p className="ops-empty">No active sessions.</p>
          ) : (
            <OpsRows rows={auth.sessions}>
              {(rows, id) => (
                <ul
                  id={id}
                  className="ops-card-list"
                  aria-label="Active sessions"
                >
                  {rows.map((session, index) => (
                    <li
                      key={`${session.username}-${session.createdAt}-${session.client}-${index}`}
                      className="ops-card ops-compact-row"
                    >
                      <OpsDetails
                        phone={phone}
                        title={session.username}
                        summary={session.client}
                      >
                        <div className="ops-row-head">
                          <Chip>
                            {session.role === "root" ? "Root" : "Member"}
                          </Chip>
                          <span className="ops-mono ops-muted-meta ops-wrap">
                            {session.client}
                          </span>
                        </div>
                        <dl className="account-summary-stats">
                          <div>
                            <dt>Created</dt>
                            <dd>{formatTimestamp(session.createdAt)}</dd>
                          </div>
                          <div>
                            <dt>Last seen</dt>
                            <dd>{formatTimestamp(session.lastSeenAt)}</dd>
                          </div>
                          <div>
                            <dt>Idle expires</dt>
                            <dd>
                              {formatRelativeTime(session.idleExpiresAt, now)}
                            </dd>
                          </div>
                          <div>
                            <dt>Absolute expires</dt>
                            <dd>
                              {formatRelativeTime(
                                session.absoluteExpiresAt,
                                now,
                              )}
                            </dd>
                          </div>
                        </dl>
                      </OpsDetails>
                    </li>
                  ))}
                </ul>
              )}
            </OpsRows>
          )}
        </div>

        <div className={panelClassName({ className: "ops-subsection" })}>
          <h4>Recent sign-ins ({auth.recentEvents.length})</h4>
          {auth.recentEvents.length === 0 ? (
            <p className="ops-empty">No recent sign-in events.</p>
          ) : (
            <OpsRows rows={auth.recentEvents}>
              {(rows, id) => (
                <ul
                  id={id}
                  className="ops-card-list"
                  aria-label="Recent sign-ins"
                >
                  {rows.map((event, index) => (
                    <li
                      key={`${event.username}-${event.loggedInAt}-${event.client}-${index}`}
                      className="ops-card ops-compact-row"
                    >
                      <div className="ops-row-head">
                        <strong className="ops-wrap">{event.username}</strong>
                        <Chip>{event.role === "root" ? "Root" : "Member"}</Chip>
                        <span className="ops-mono ops-muted-meta ops-wrap">
                          {event.client}
                        </span>
                      </div>
                      <div className="ops-row-meta">
                        <time
                          dateTime={formatIso(event.loggedInAt)}
                          title={formatTimestamp(event.loggedInAt)}
                        >
                          {formatTimestamp(event.loggedInAt, now)}
                        </time>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </OpsRows>
          )}
        </div>
      </div>

      <div className="ops-two-col">
        <div
          className={panelClassName({ className: "ops-subsection" })}
          id="ops-rate-buckets"
          tabIndex={-1}
        >
          <h4>
            Active rate-limit buckets ({rateLimits.activeBuckets.length} of{" "}
            {rateLimits.activeBucketCount})
          </h4>
          {rateLimits.activeBuckets.length === 0 ? (
            <p className="ops-empty">No active rate-limit buckets.</p>
          ) : (
            <OpsRows
              rows={rateLimits.activeBuckets}
              reveal={reveal?.id === "ops-rate-buckets" ? reveal : undefined}
            >
              {(rows, id) => (
                <ul
                  id={id}
                  className="ops-card-list"
                  aria-label="Active rate-limit buckets"
                >
                  {rows.map((bucket, index) => (
                    <li
                      tabIndex={bucket === latestLock ? -1 : undefined}
                      data-ops-attention={
                        bucket === latestLock ? "" : undefined
                      }
                      key={`${bucket.keyType}-${bucket.username ?? bucket.address ?? "unknown"}-${index}`}
                      className="ops-card ops-compact-row"
                    >
                      <div className="ops-row-head">
                        <Chip>
                          {bucket.keyType === "username"
                            ? "Username"
                            : "Address"}
                        </Chip>
                        <strong className="ops-wrap">
                          {bucketTargetLabel(bucket)}
                        </strong>
                        <span className="ops-job-status">
                          <span
                            className="ui-status"
                            aria-hidden="true"
                            data-status={
                              bucket.locked ? "attention" : "skipped"
                            }
                          />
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
                          <time
                            dateTime={formatIso(bucket.lastFailureAt)}
                            title={formatTimestamp(bucket.lastFailureAt)}
                          >
                            {formatTimestamp(bucket.lastFailureAt, now)}
                          </time>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </OpsRows>
          )}
        </div>

        <div className={panelClassName({ className: "ops-subsection" })}>
          <h4>Recent auth failures ({rateLimits.recentFailures.length})</h4>
          {rateLimits.recentFailures.length === 0 ? (
            <p className="ops-empty">No recent authentication failures.</p>
          ) : (
            <OpsRows rows={rateLimits.recentFailures}>
              {(rows, id) => (
                <ul
                  id={id}
                  className="ops-card-list"
                  aria-label="Recent auth failures"
                >
                  {rows.map((failure, index) => (
                    <li
                      key={`${failure.occurredAt}-${failure.scope}-${failure.client}-${index}`}
                      className="ops-card ops-compact-row"
                    >
                      <div className="ops-row-head">
                        <Chip>{failureScopeLabel(failure.scope)}</Chip>
                        <span className="ops-job-status">
                          {failure.outcome === "rate_limited" && (
                            <span
                              className="ui-status"
                              aria-hidden="true"
                              data-status="attention"
                            />
                          )}
                          {failureOutcomeLabel(failure.outcome)}
                        </span>
                        <strong className="ops-wrap">
                          {failure.knownAccount && failure.username !== null
                            ? failure.username
                            : REDACTED_ACCOUNT}
                        </strong>
                      </div>
                      <div className="ops-row-meta">
                        <time
                          dateTime={formatIso(failure.occurredAt)}
                          title={formatTimestamp(failure.occurredAt)}
                        >
                          {formatTimestamp(failure.occurredAt, now)}
                        </time>
                        <span className="ops-mono ops-wrap">
                          {failure.client}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </OpsRows>
          )}
        </div>
      </div>
    </section>
  );
}

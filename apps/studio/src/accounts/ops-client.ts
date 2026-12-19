import { reportUnauthenticated } from "../auth/client";
import type { Role } from "../auth/client";

export type OpsJobKind = "generation" | "optimizer" | "sweep" | "stub";
export type OpsJobState =
  "queued" | "running" | "paused" | "succeeded" | "failed" | "cancelled";
export type OpsRateUnit = "rounds/s" | "evals/s";
export type OpsRateLimitKeyType = "username" | "address";
export type OpsAuthFailureScope = "login" | "password_change";
export type OpsAuthFailureOutcome =
  "invalid_credentials" | "incorrect_password" | "rate_limited";

export interface OpsSqliteMetrics {
  readonly pageCount: number;
  readonly pageSize: number;
  readonly freelistCount: number;
  readonly databaseBytes: number;
  readonly freelistBytes: number;
  readonly walBytes: number;
}

export interface OpsServerSection {
  readonly release: string;
  readonly startedAt: number;
  readonly now: number;
  readonly uptimeSeconds: number;
  readonly sqlite: OpsSqliteMetrics;
}

export interface OpsRunSlots {
  readonly inUse: number;
  readonly capacity: number;
}

export interface OpsWorkerSlots {
  readonly active: number;
  readonly cap: number;
}

export interface OpsWorkerBudgets {
  readonly workBatchesPerMinute: number;
  readonly workBatchesCap: number;
  readonly inputSubmissionsPerMinute: number;
  readonly inputSubmissionsCap: number;
}

export interface OpsQueueMetrics {
  readonly realActive: number;
  readonly realCap: number;
  readonly realRetainedRows: number;
  readonly realRowsCap: number;
  readonly ephemeralActive: number;
  readonly ephemeralCap: number;
  readonly ephemeralRetainedRows: number;
  readonly ephemeralRowsCap: number;
  readonly warmCheckpoints: number;
  readonly warmCheckpointsCap: number;
}

export interface OpsJobStateCounts {
  readonly queued: number;
  readonly running: number;
  readonly paused: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly cancelled: number;
}

export interface OpsCountsByKind {
  readonly generation: OpsJobStateCounts;
  readonly optimizer: OpsJobStateCounts;
  readonly sweep: OpsJobStateCounts;
  readonly stub: OpsJobStateCounts;
}

export interface OpsWorkerFailureSummary {
  readonly reason: string;
  readonly count: number;
  readonly latestAt: number;
}

export interface OpsJobTelemetry {
  readonly id: string;
  readonly owner: string;
  readonly kind: OpsJobKind;
  readonly driver: string | null;
  readonly ephemeral: boolean;
  readonly state: OpsJobState;
  readonly cursor: number;
  readonly seedCount: number;
  readonly reservedBytes: number;
  readonly batches: number;
  readonly createdAt: number;
  readonly lastClaimAt: number | null;
  readonly leaseUntil: number | null;
  readonly expiresAt: number | null;
  readonly failure: string | null;
  readonly bookmarked: boolean;
  readonly ratePerSecond: number | null;
  readonly rateUnit: OpsRateUnit | null;
  readonly lastHeartbeatAt: number | null;
}

export interface OpsWorkersSection {
  readonly runSlots: OpsRunSlots;
  readonly workerSlots: OpsWorkerSlots;
  readonly budgets: OpsWorkerBudgets;
  readonly queue: OpsQueueMetrics;
  readonly countsByKind: OpsCountsByKind;
  readonly recentFailures: readonly OpsWorkerFailureSummary[];
  readonly jobs: readonly OpsJobTelemetry[];
}

export interface OpsRealQuota {
  readonly reservedBytes: number;
  readonly actualArtifactBytes: number;
  readonly capBytes: number;
  readonly ownerCapBytes: number;
}

export interface OpsEphemeralQuota {
  readonly reservedBytes: number;
  readonly capBytes: number;
  readonly ownerCapBytes: number;
}

export interface OpsLeaseMetrics {
  readonly activeReadLeases: number;
  readonly activeReservationLeases: number;
  readonly activeExportReservations: number;
  readonly stagedExports: number;
  readonly stagedExportBytes: number;
}

export interface OpsProtectedStorage {
  readonly bookmarkedJobs: number;
  readonly bookmarkedBytes: number;
}

export interface OpsReclaimableStorage {
  readonly expiredJobs: number;
  readonly expiredJobBytes: number;
  readonly expiredReservations: number;
  readonly expiredReservationBytes: number;
  readonly deferredByLeaseJobs: number;
}

export interface OpsGameStorageCounts {
  readonly active: number;
  readonly archived: number;
  readonly publicActive: number;
}

export interface OpsAssetStorageMetrics {
  readonly totalAssets: number;
  readonly totalBytes: number;
  readonly templateAssets: number;
  readonly templateBytes: number;
  readonly perGameAssetCap: number;
  readonly perGameByteCap: number;
  readonly perAccountAssetCap: number;
  readonly perAccountByteCap: number;
}

export interface OpsAccountStorageLedger {
  readonly username: string;
  readonly role: Role;
  readonly disabled: boolean;
  readonly activeGames: number;
  readonly archivedGames: number;
  readonly assetCount: number;
  readonly assetBytes: number;
  readonly liveJobs: number;
  readonly activeJobs: number;
  readonly bookmarkedJobs: number;
  readonly bookmarkedBytes: number;
  readonly reservedBytes: number;
  readonly quotaCapBytes: number;
  readonly actualArtifactBytes: number;
  readonly ephemeralReservedBytes: number;
  readonly activeLeases: number;
  readonly reclaimableJobs: number;
  readonly reclaimableBytes: number;
  readonly liveSessions: number;
}

export interface OpsStorageSection {
  readonly realQuota: OpsRealQuota;
  readonly ephemeralQuota: OpsEphemeralQuota;
  readonly leases: OpsLeaseMetrics;
  readonly protected: OpsProtectedStorage;
  readonly reclaimable: OpsReclaimableStorage;
  readonly games: OpsGameStorageCounts;
  readonly assets: OpsAssetStorageMetrics;
  readonly accounts: readonly OpsAccountStorageLedger[];
}

export interface OpsSessionTelemetry {
  readonly username: string;
  readonly role: Role;
  readonly client: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly idleExpiresAt: number;
  readonly absoluteExpiresAt: number;
}

export interface OpsLoginEventTelemetry {
  readonly username: string;
  readonly role: Role;
  readonly loggedInAt: number;
  readonly client: string;
}

export interface OpsRateLimitBucketTelemetry {
  readonly keyType: OpsRateLimitKeyType;
  readonly knownAccount: boolean | null;
  readonly username: string | null;
  readonly address: string | null;
  readonly failures: number;
  readonly limit: number;
  readonly locked: boolean;
  readonly retryAfterSeconds: number;
  readonly lastFailureAt: number;
}

export interface OpsAuthFailureTelemetry {
  readonly occurredAt: number;
  readonly scope: OpsAuthFailureScope;
  readonly outcome: OpsAuthFailureOutcome;
  readonly knownAccount: boolean;
  readonly username: string | null;
  readonly client: string;
}

export interface OpsRateLimitsSection {
  readonly windowSeconds: number;
  readonly usernameLimit: number;
  readonly addressLimit: number;
  readonly activeBucketCount: number;
  readonly lockedBucketCount: number;
  readonly activeBuckets: readonly OpsRateLimitBucketTelemetry[];
  readonly recentFailures: readonly OpsAuthFailureTelemetry[];
}

export interface OpsAuthSection {
  readonly activeSessions: number;
  readonly staleSessions: number;
  readonly idleTimeoutSeconds: number;
  readonly absoluteTimeoutSeconds: number;
  readonly sessions: readonly OpsSessionTelemetry[];
  readonly recentEvents: readonly OpsLoginEventTelemetry[];
  readonly rateLimits: OpsRateLimitsSection;
}

export interface AdminOpsSnapshot {
  readonly schemaVersion: 1;
  readonly server: OpsServerSection;
  readonly workers: OpsWorkersSection;
  readonly storage: OpsStorageSection;
  readonly auth: OpsAuthSection;
}

export type OpsError = "unauthenticated" | "forbidden" | "failed";

export type OpsResult =
  | { readonly ok: true; readonly value: AdminOpsSnapshot }
  | { readonly ok: false; readonly error: OpsError };

export const OPS_LIMITS = {
  jobs: 50,
  workerFailures: 50,
  sessions: 100,
  loginEvents: 50,
  activeBuckets: 100,
  authFailures: 50,
} as const;

const ROOT_KEYS = ["auth", "schemaVersion", "server", "storage", "workers"];
const SERVER_KEYS = ["now", "release", "sqlite", "startedAt", "uptimeSeconds"];
const SQLITE_KEYS = [
  "databaseBytes",
  "freelistBytes",
  "freelistCount",
  "pageCount",
  "pageSize",
  "walBytes",
];
const WORKERS_KEYS = [
  "budgets",
  "countsByKind",
  "jobs",
  "queue",
  "recentFailures",
  "runSlots",
  "workerSlots",
];
const RUN_SLOTS_KEYS = ["capacity", "inUse"];
const WORKER_SLOTS_KEYS = ["active", "cap"];
const WORKER_BUDGETS_KEYS = [
  "inputSubmissionsCap",
  "inputSubmissionsPerMinute",
  "workBatchesCap",
  "workBatchesPerMinute",
];
const QUEUE_KEYS = [
  "ephemeralActive",
  "ephemeralCap",
  "ephemeralRetainedRows",
  "ephemeralRowsCap",
  "realActive",
  "realCap",
  "realRetainedRows",
  "realRowsCap",
  "warmCheckpoints",
  "warmCheckpointsCap",
];
const COUNTS_BY_KIND_KEYS = ["generation", "optimizer", "stub", "sweep"];
const JOB_STATE_COUNTS_KEYS = [
  "cancelled",
  "failed",
  "paused",
  "queued",
  "running",
  "succeeded",
];
const WORKER_FAILURE_KEYS = ["count", "latestAt", "reason"];
const JOB_KEYS = [
  "batches",
  "bookmarked",
  "createdAt",
  "cursor",
  "driver",
  "ephemeral",
  "expiresAt",
  "failure",
  "id",
  "kind",
  "lastClaimAt",
  "lastHeartbeatAt",
  "leaseUntil",
  "owner",
  "ratePerSecond",
  "rateUnit",
  "reservedBytes",
  "seedCount",
  "state",
];
const STORAGE_KEYS = [
  "accounts",
  "assets",
  "ephemeralQuota",
  "games",
  "leases",
  "protected",
  "realQuota",
  "reclaimable",
];
const REAL_QUOTA_KEYS = [
  "actualArtifactBytes",
  "capBytes",
  "ownerCapBytes",
  "reservedBytes",
];
const EPHEMERAL_QUOTA_KEYS = ["capBytes", "ownerCapBytes", "reservedBytes"];
const LEASES_KEYS = [
  "activeExportReservations",
  "activeReadLeases",
  "activeReservationLeases",
  "stagedExportBytes",
  "stagedExports",
];
const PROTECTED_KEYS = ["bookmarkedBytes", "bookmarkedJobs"];
const RECLAIMABLE_KEYS = [
  "deferredByLeaseJobs",
  "expiredJobBytes",
  "expiredJobs",
  "expiredReservationBytes",
  "expiredReservations",
];
const GAMES_KEYS = ["active", "archived", "publicActive"];
const ASSETS_KEYS = [
  "perAccountAssetCap",
  "perAccountByteCap",
  "perGameAssetCap",
  "perGameByteCap",
  "templateAssets",
  "templateBytes",
  "totalAssets",
  "totalBytes",
];
const ACCOUNT_LEDGER_KEYS = [
  "activeGames",
  "activeJobs",
  "activeLeases",
  "actualArtifactBytes",
  "archivedGames",
  "assetBytes",
  "assetCount",
  "bookmarkedBytes",
  "bookmarkedJobs",
  "disabled",
  "ephemeralReservedBytes",
  "liveJobs",
  "liveSessions",
  "quotaCapBytes",
  "reclaimableBytes",
  "reclaimableJobs",
  "reservedBytes",
  "role",
  "username",
];
const AUTH_KEYS = [
  "absoluteTimeoutSeconds",
  "activeSessions",
  "idleTimeoutSeconds",
  "rateLimits",
  "recentEvents",
  "sessions",
  "staleSessions",
];
const SESSION_KEYS = [
  "absoluteExpiresAt",
  "client",
  "createdAt",
  "idleExpiresAt",
  "lastSeenAt",
  "role",
  "username",
];
const LOGIN_EVENT_KEYS = ["client", "loggedInAt", "role", "username"];
const RATE_LIMITS_KEYS = [
  "activeBucketCount",
  "activeBuckets",
  "addressLimit",
  "lockedBucketCount",
  "recentFailures",
  "usernameLimit",
  "windowSeconds",
];
const RATE_LIMIT_BUCKET_KEYS = [
  "address",
  "failures",
  "keyType",
  "knownAccount",
  "lastFailureAt",
  "limit",
  "locked",
  "retryAfterSeconds",
  "username",
];
const AUTH_FAILURE_KEYS = [
  "client",
  "knownAccount",
  "occurredAt",
  "outcome",
  "scope",
  "username",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectObject(
  value: unknown,
  expectedKeys: readonly string[],
  label: string,
): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Expected ${label} object.`);
  const keys = Object.keys(value).sort();
  if (
    keys.length !== expectedKeys.length ||
    keys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new Error(`Invalid keys on ${label}.`);
  }
  return value;
}

function expectCount(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid count for ${label}.`);
  }
  return value;
}

function expectNullableCount(value: unknown, label: string): number | null {
  if (value === null) return null;
  return expectCount(value, label);
}

function expectString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`Invalid string for ${label}.`);
  }
  return value;
}

function expectNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Invalid non-empty string for ${label}.`);
  }
  return value;
}

function expectNullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return expectString(value, label);
}

function expectBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`Invalid boolean for ${label}.`);
  }
  return value;
}

function expectRole(value: unknown, label: string): Role {
  if (value !== "root" && value !== "member") {
    throw new Error(`Invalid role for ${label}.`);
  }
  return value;
}

function expectJobKind(value: unknown): OpsJobKind {
  switch (value) {
    case "generation":
    case "optimizer":
    case "sweep":
    case "stub":
      return value;
    default:
      throw new Error("Invalid job kind.");
  }
}

function expectJobState(value: unknown): OpsJobState {
  switch (value) {
    case "queued":
    case "running":
    case "paused":
    case "succeeded":
    case "failed":
    case "cancelled":
      return value;
    default:
      throw new Error("Invalid job state.");
  }
}

function expectNullableRateUnit(value: unknown): OpsRateUnit | null {
  if (value === null || value === "rounds/s" || value === "evals/s") {
    return value;
  }
  throw new Error("Invalid rate unit.");
}

function expectAuthFailureScope(value: unknown): OpsAuthFailureScope {
  if (value === "login" || value === "password_change") return value;
  throw new Error("Invalid auth failure scope.");
}

function expectAuthFailureOutcome(value: unknown): OpsAuthFailureOutcome {
  if (
    value === "invalid_credentials" ||
    value === "incorrect_password" ||
    value === "rate_limited"
  ) {
    return value;
  }
  throw new Error("Invalid auth failure outcome.");
}

function expectBoundedArray<T>(
  value: unknown,
  maxLength: number,
  decodeItem: (item: unknown) => T,
  label: string,
): readonly T[] {
  if (!Array.isArray(value) || value.length > maxLength) {
    throw new Error(`Invalid ${label} array.`);
  }
  return value.map(decodeItem);
}

function decodeSqlite(value: unknown): OpsSqliteMetrics {
  const obj = expectObject(value, SQLITE_KEYS, "server.sqlite");
  return {
    pageCount: expectCount(obj["pageCount"], "sqlite.pageCount"),
    pageSize: expectCount(obj["pageSize"], "sqlite.pageSize"),
    freelistCount: expectCount(obj["freelistCount"], "sqlite.freelistCount"),
    databaseBytes: expectCount(obj["databaseBytes"], "sqlite.databaseBytes"),
    freelistBytes: expectCount(obj["freelistBytes"], "sqlite.freelistBytes"),
    walBytes: expectCount(obj["walBytes"], "sqlite.walBytes"),
  };
}

function decodeServer(value: unknown): OpsServerSection {
  const obj = expectObject(value, SERVER_KEYS, "server");
  return {
    release: expectString(obj["release"], "server.release"),
    startedAt: expectCount(obj["startedAt"], "server.startedAt"),
    now: expectCount(obj["now"], "server.now"),
    uptimeSeconds: expectCount(obj["uptimeSeconds"], "server.uptimeSeconds"),
    sqlite: decodeSqlite(obj["sqlite"]),
  };
}

function decodeJobStateCounts(
  value: unknown,
  label: string,
): OpsJobStateCounts {
  const obj = expectObject(value, JOB_STATE_COUNTS_KEYS, label);
  return {
    queued: expectCount(obj["queued"], `${label}.queued`),
    running: expectCount(obj["running"], `${label}.running`),
    paused: expectCount(obj["paused"], `${label}.paused`),
    succeeded: expectCount(obj["succeeded"], `${label}.succeeded`),
    failed: expectCount(obj["failed"], `${label}.failed`),
    cancelled: expectCount(obj["cancelled"], `${label}.cancelled`),
  };
}

function decodeWorkerFailure(value: unknown): OpsWorkerFailureSummary {
  const obj = expectObject(value, WORKER_FAILURE_KEYS, "worker failure");
  return {
    reason: expectString(obj["reason"], "workerFailure.reason"),
    count: expectCount(obj["count"], "workerFailure.count"),
    latestAt: expectCount(obj["latestAt"], "workerFailure.latestAt"),
  };
}

function decodeJob(value: unknown): OpsJobTelemetry {
  const obj = expectObject(value, JOB_KEYS, "worker job");
  const ratePerSecond = expectNullableCount(
    obj["ratePerSecond"],
    "job.ratePerSecond",
  );
  const rateUnit = expectNullableRateUnit(obj["rateUnit"]);
  if ((ratePerSecond === null) !== (rateUnit === null)) {
    throw new Error("Inconsistent job ratePerSecond and rateUnit.");
  }
  return {
    id: expectNonEmptyString(obj["id"], "job.id"),
    owner: expectNonEmptyString(obj["owner"], "job.owner"),
    kind: expectJobKind(obj["kind"]),
    driver: expectNullableString(obj["driver"], "job.driver"),
    ephemeral: expectBoolean(obj["ephemeral"], "job.ephemeral"),
    state: expectJobState(obj["state"]),
    cursor: expectCount(obj["cursor"], "job.cursor"),
    seedCount: expectCount(obj["seedCount"], "job.seedCount"),
    reservedBytes: expectCount(obj["reservedBytes"], "job.reservedBytes"),
    batches: expectCount(obj["batches"], "job.batches"),
    createdAt: expectCount(obj["createdAt"], "job.createdAt"),
    lastClaimAt: expectNullableCount(obj["lastClaimAt"], "job.lastClaimAt"),
    leaseUntil: expectNullableCount(obj["leaseUntil"], "job.leaseUntil"),
    expiresAt: expectNullableCount(obj["expiresAt"], "job.expiresAt"),
    failure: expectNullableString(obj["failure"], "job.failure"),
    bookmarked: expectBoolean(obj["bookmarked"], "job.bookmarked"),
    ratePerSecond,
    rateUnit,
    lastHeartbeatAt: expectNullableCount(
      obj["lastHeartbeatAt"],
      "job.lastHeartbeatAt",
    ),
  };
}

function decodeWorkers(value: unknown): OpsWorkersSection {
  const obj = expectObject(value, WORKERS_KEYS, "workers");
  const runSlotsObj = expectObject(
    obj["runSlots"],
    RUN_SLOTS_KEYS,
    "workers.runSlots",
  );
  const workerSlotsObj = expectObject(
    obj["workerSlots"],
    WORKER_SLOTS_KEYS,
    "workers.workerSlots",
  );
  const budgetsObj = expectObject(
    obj["budgets"],
    WORKER_BUDGETS_KEYS,
    "workers.budgets",
  );
  const queueObj = expectObject(obj["queue"], QUEUE_KEYS, "workers.queue");
  const countsObj = expectObject(
    obj["countsByKind"],
    COUNTS_BY_KIND_KEYS,
    "workers.countsByKind",
  );

  return {
    runSlots: {
      inUse: expectCount(runSlotsObj["inUse"], "runSlots.inUse"),
      capacity: expectCount(runSlotsObj["capacity"], "runSlots.capacity"),
    },
    workerSlots: {
      active: expectCount(workerSlotsObj["active"], "workerSlots.active"),
      cap: expectCount(workerSlotsObj["cap"], "workerSlots.cap"),
    },
    budgets: {
      workBatchesPerMinute: expectCount(
        budgetsObj["workBatchesPerMinute"],
        "budgets.workBatchesPerMinute",
      ),
      workBatchesCap: expectCount(
        budgetsObj["workBatchesCap"],
        "budgets.workBatchesCap",
      ),
      inputSubmissionsPerMinute: expectCount(
        budgetsObj["inputSubmissionsPerMinute"],
        "budgets.inputSubmissionsPerMinute",
      ),
      inputSubmissionsCap: expectCount(
        budgetsObj["inputSubmissionsCap"],
        "budgets.inputSubmissionsCap",
      ),
    },
    queue: {
      realActive: expectCount(queueObj["realActive"], "queue.realActive"),
      realCap: expectCount(queueObj["realCap"], "queue.realCap"),
      realRetainedRows: expectCount(
        queueObj["realRetainedRows"],
        "queue.realRetainedRows",
      ),
      realRowsCap: expectCount(queueObj["realRowsCap"], "queue.realRowsCap"),
      ephemeralActive: expectCount(
        queueObj["ephemeralActive"],
        "queue.ephemeralActive",
      ),
      ephemeralCap: expectCount(queueObj["ephemeralCap"], "queue.ephemeralCap"),
      ephemeralRetainedRows: expectCount(
        queueObj["ephemeralRetainedRows"],
        "queue.ephemeralRetainedRows",
      ),
      ephemeralRowsCap: expectCount(
        queueObj["ephemeralRowsCap"],
        "queue.ephemeralRowsCap",
      ),
      warmCheckpoints: expectCount(
        queueObj["warmCheckpoints"],
        "queue.warmCheckpoints",
      ),
      warmCheckpointsCap: expectCount(
        queueObj["warmCheckpointsCap"],
        "queue.warmCheckpointsCap",
      ),
    },
    countsByKind: {
      generation: decodeJobStateCounts(
        countsObj["generation"],
        "countsByKind.generation",
      ),
      optimizer: decodeJobStateCounts(
        countsObj["optimizer"],
        "countsByKind.optimizer",
      ),
      sweep: decodeJobStateCounts(countsObj["sweep"], "countsByKind.sweep"),
      stub: decodeJobStateCounts(countsObj["stub"], "countsByKind.stub"),
    },
    recentFailures: expectBoundedArray(
      obj["recentFailures"],
      OPS_LIMITS.workerFailures,
      decodeWorkerFailure,
      "workers.recentFailures",
    ),
    jobs: expectBoundedArray(
      obj["jobs"],
      OPS_LIMITS.jobs,
      decodeJob,
      "workers.jobs",
    ),
  };
}

function decodeAccountLedger(value: unknown): OpsAccountStorageLedger {
  const obj = expectObject(value, ACCOUNT_LEDGER_KEYS, "storage.accounts[]");
  return {
    username: expectNonEmptyString(obj["username"], "ledger.username"),
    role: expectRole(obj["role"], "ledger.role"),
    disabled: expectBoolean(obj["disabled"], "ledger.disabled"),
    activeGames: expectCount(obj["activeGames"], "ledger.activeGames"),
    archivedGames: expectCount(obj["archivedGames"], "ledger.archivedGames"),
    assetCount: expectCount(obj["assetCount"], "ledger.assetCount"),
    assetBytes: expectCount(obj["assetBytes"], "ledger.assetBytes"),
    liveJobs: expectCount(obj["liveJobs"], "ledger.liveJobs"),
    activeJobs: expectCount(obj["activeJobs"], "ledger.activeJobs"),
    bookmarkedJobs: expectCount(obj["bookmarkedJobs"], "ledger.bookmarkedJobs"),
    bookmarkedBytes: expectCount(
      obj["bookmarkedBytes"],
      "ledger.bookmarkedBytes",
    ),
    reservedBytes: expectCount(obj["reservedBytes"], "ledger.reservedBytes"),
    quotaCapBytes: expectCount(obj["quotaCapBytes"], "ledger.quotaCapBytes"),
    actualArtifactBytes: expectCount(
      obj["actualArtifactBytes"],
      "ledger.actualArtifactBytes",
    ),
    ephemeralReservedBytes: expectCount(
      obj["ephemeralReservedBytes"],
      "ledger.ephemeralReservedBytes",
    ),
    activeLeases: expectCount(obj["activeLeases"], "ledger.activeLeases"),
    reclaimableJobs: expectCount(
      obj["reclaimableJobs"],
      "ledger.reclaimableJobs",
    ),
    reclaimableBytes: expectCount(
      obj["reclaimableBytes"],
      "ledger.reclaimableBytes",
    ),
    liveSessions: expectCount(obj["liveSessions"], "ledger.liveSessions"),
  };
}

function decodeStorage(value: unknown): OpsStorageSection {
  const obj = expectObject(value, STORAGE_KEYS, "storage");
  const realQuotaObj = expectObject(
    obj["realQuota"],
    REAL_QUOTA_KEYS,
    "storage.realQuota",
  );
  const ephemeralQuotaObj = expectObject(
    obj["ephemeralQuota"],
    EPHEMERAL_QUOTA_KEYS,
    "storage.ephemeralQuota",
  );
  const leasesObj = expectObject(obj["leases"], LEASES_KEYS, "storage.leases");
  const protectedObj = expectObject(
    obj["protected"],
    PROTECTED_KEYS,
    "storage.protected",
  );
  const reclaimableObj = expectObject(
    obj["reclaimable"],
    RECLAIMABLE_KEYS,
    "storage.reclaimable",
  );
  const gamesObj = expectObject(obj["games"], GAMES_KEYS, "storage.games");
  const assetsObj = expectObject(obj["assets"], ASSETS_KEYS, "storage.assets");
  if (!Array.isArray(obj["accounts"])) {
    throw new Error("Invalid storage.accounts array.");
  }

  return {
    realQuota: {
      reservedBytes: expectCount(
        realQuotaObj["reservedBytes"],
        "realQuota.reservedBytes",
      ),
      actualArtifactBytes: expectCount(
        realQuotaObj["actualArtifactBytes"],
        "realQuota.actualArtifactBytes",
      ),
      capBytes: expectCount(realQuotaObj["capBytes"], "realQuota.capBytes"),
      ownerCapBytes: expectCount(
        realQuotaObj["ownerCapBytes"],
        "realQuota.ownerCapBytes",
      ),
    },
    ephemeralQuota: {
      reservedBytes: expectCount(
        ephemeralQuotaObj["reservedBytes"],
        "ephemeralQuota.reservedBytes",
      ),
      capBytes: expectCount(
        ephemeralQuotaObj["capBytes"],
        "ephemeralQuota.capBytes",
      ),
      ownerCapBytes: expectCount(
        ephemeralQuotaObj["ownerCapBytes"],
        "ephemeralQuota.ownerCapBytes",
      ),
    },
    leases: {
      activeReadLeases: expectCount(
        leasesObj["activeReadLeases"],
        "leases.activeReadLeases",
      ),
      activeReservationLeases: expectCount(
        leasesObj["activeReservationLeases"],
        "leases.activeReservationLeases",
      ),
      activeExportReservations: expectCount(
        leasesObj["activeExportReservations"],
        "leases.activeExportReservations",
      ),
      stagedExports: expectCount(
        leasesObj["stagedExports"],
        "leases.stagedExports",
      ),
      stagedExportBytes: expectCount(
        leasesObj["stagedExportBytes"],
        "leases.stagedExportBytes",
      ),
    },
    protected: {
      bookmarkedJobs: expectCount(
        protectedObj["bookmarkedJobs"],
        "protected.bookmarkedJobs",
      ),
      bookmarkedBytes: expectCount(
        protectedObj["bookmarkedBytes"],
        "protected.bookmarkedBytes",
      ),
    },
    reclaimable: {
      expiredJobs: expectCount(
        reclaimableObj["expiredJobs"],
        "reclaimable.expiredJobs",
      ),
      expiredJobBytes: expectCount(
        reclaimableObj["expiredJobBytes"],
        "reclaimable.expiredJobBytes",
      ),
      expiredReservations: expectCount(
        reclaimableObj["expiredReservations"],
        "reclaimable.expiredReservations",
      ),
      expiredReservationBytes: expectCount(
        reclaimableObj["expiredReservationBytes"],
        "reclaimable.expiredReservationBytes",
      ),
      deferredByLeaseJobs: expectCount(
        reclaimableObj["deferredByLeaseJobs"],
        "reclaimable.deferredByLeaseJobs",
      ),
    },
    games: {
      active: expectCount(gamesObj["active"], "games.active"),
      archived: expectCount(gamesObj["archived"], "games.archived"),
      publicActive: expectCount(gamesObj["publicActive"], "games.publicActive"),
    },
    assets: {
      totalAssets: expectCount(assetsObj["totalAssets"], "assets.totalAssets"),
      totalBytes: expectCount(assetsObj["totalBytes"], "assets.totalBytes"),
      templateAssets: expectCount(
        assetsObj["templateAssets"],
        "assets.templateAssets",
      ),
      templateBytes: expectCount(
        assetsObj["templateBytes"],
        "assets.templateBytes",
      ),
      perGameAssetCap: expectCount(
        assetsObj["perGameAssetCap"],
        "assets.perGameAssetCap",
      ),
      perGameByteCap: expectCount(
        assetsObj["perGameByteCap"],
        "assets.perGameByteCap",
      ),
      perAccountAssetCap: expectCount(
        assetsObj["perAccountAssetCap"],
        "assets.perAccountAssetCap",
      ),
      perAccountByteCap: expectCount(
        assetsObj["perAccountByteCap"],
        "assets.perAccountByteCap",
      ),
    },
    accounts: obj["accounts"].map(decodeAccountLedger),
  };
}

function decodeSession(value: unknown): OpsSessionTelemetry {
  const obj = expectObject(value, SESSION_KEYS, "auth.sessions[]");
  return {
    username: expectNonEmptyString(obj["username"], "session.username"),
    role: expectRole(obj["role"], "session.role"),
    client: expectNonEmptyString(obj["client"], "session.client"),
    createdAt: expectCount(obj["createdAt"], "session.createdAt"),
    lastSeenAt: expectCount(obj["lastSeenAt"], "session.lastSeenAt"),
    idleExpiresAt: expectCount(obj["idleExpiresAt"], "session.idleExpiresAt"),
    absoluteExpiresAt: expectCount(
      obj["absoluteExpiresAt"],
      "session.absoluteExpiresAt",
    ),
  };
}

function decodeLoginEvent(value: unknown): OpsLoginEventTelemetry {
  const obj = expectObject(value, LOGIN_EVENT_KEYS, "auth.recentEvents[]");
  return {
    username: expectNonEmptyString(obj["username"], "loginEvent.username"),
    role: expectRole(obj["role"], "loginEvent.role"),
    loggedInAt: expectCount(obj["loggedInAt"], "loginEvent.loggedInAt"),
    client: expectNonEmptyString(obj["client"], "loginEvent.client"),
  };
}

function decodeRateLimitBucket(value: unknown): OpsRateLimitBucketTelemetry {
  const obj = expectObject(
    value,
    RATE_LIMIT_BUCKET_KEYS,
    "auth.rateLimits.activeBuckets[]",
  );
  const rawKeyType = obj["keyType"];
  if (rawKeyType !== "username" && rawKeyType !== "address") {
    throw new Error("Invalid rate-limit bucket keyType.");
  }
  const locked = expectBoolean(obj["locked"], "bucket.locked");
  const retryAfterSeconds = expectCount(
    obj["retryAfterSeconds"],
    "bucket.retryAfterSeconds",
  );
  if (locked ? retryAfterSeconds < 1 : retryAfterSeconds !== 0) {
    throw new Error("Inconsistent bucket locked and retryAfterSeconds.");
  }

  let knownAccount: boolean | null;
  let username: string | null;
  let address: string | null;

  if (rawKeyType === "address") {
    if (obj["knownAccount"] !== null || obj["username"] !== null) {
      throw new Error("Address bucket must not carry username metadata.");
    }
    knownAccount = null;
    username = null;
    address = expectNonEmptyString(obj["address"], "bucket.address");
  } else {
    if (obj["address"] !== null) {
      throw new Error("Username bucket must not carry address metadata.");
    }
    knownAccount = expectBoolean(obj["knownAccount"], "bucket.knownAccount");
    address = null;
    if (knownAccount) {
      username = expectNonEmptyString(obj["username"], "bucket.username");
    } else {
      if (obj["username"] !== null) {
        throw new Error("Unknown username bucket must redact username.");
      }
      username = null;
    }
  }

  return {
    keyType: rawKeyType,
    knownAccount,
    username,
    address,
    failures: expectCount(obj["failures"], "bucket.failures"),
    limit: expectCount(obj["limit"], "bucket.limit"),
    locked,
    retryAfterSeconds,
    lastFailureAt: expectCount(obj["lastFailureAt"], "bucket.lastFailureAt"),
  };
}

function decodeAuthFailure(value: unknown): OpsAuthFailureTelemetry {
  const obj = expectObject(
    value,
    AUTH_FAILURE_KEYS,
    "auth.rateLimits.recentFailures[]",
  );
  const knownAccount = expectBoolean(
    obj["knownAccount"],
    "authFailure.knownAccount",
  );
  let username: string | null;
  if (knownAccount) {
    username = expectNonEmptyString(obj["username"], "authFailure.username");
  } else {
    if (obj["username"] !== null) {
      throw new Error("Unknown auth failure must redact username.");
    }
    username = null;
  }
  return {
    occurredAt: expectCount(obj["occurredAt"], "authFailure.occurredAt"),
    scope: expectAuthFailureScope(obj["scope"]),
    outcome: expectAuthFailureOutcome(obj["outcome"]),
    knownAccount,
    username,
    client: expectNonEmptyString(obj["client"], "authFailure.client"),
  };
}

function decodeRateLimits(value: unknown): OpsRateLimitsSection {
  const obj = expectObject(value, RATE_LIMITS_KEYS, "auth.rateLimits");
  return {
    windowSeconds: expectCount(
      obj["windowSeconds"],
      "rateLimits.windowSeconds",
    ),
    usernameLimit: expectCount(
      obj["usernameLimit"],
      "rateLimits.usernameLimit",
    ),
    addressLimit: expectCount(obj["addressLimit"], "rateLimits.addressLimit"),
    activeBucketCount: expectCount(
      obj["activeBucketCount"],
      "rateLimits.activeBucketCount",
    ),
    lockedBucketCount: expectCount(
      obj["lockedBucketCount"],
      "rateLimits.lockedBucketCount",
    ),
    activeBuckets: expectBoundedArray(
      obj["activeBuckets"],
      OPS_LIMITS.activeBuckets,
      decodeRateLimitBucket,
      "auth.rateLimits.activeBuckets",
    ),
    recentFailures: expectBoundedArray(
      obj["recentFailures"],
      OPS_LIMITS.authFailures,
      decodeAuthFailure,
      "auth.rateLimits.recentFailures",
    ),
  };
}

function decodeAuth(value: unknown): OpsAuthSection {
  const obj = expectObject(value, AUTH_KEYS, "auth");
  return {
    activeSessions: expectCount(obj["activeSessions"], "auth.activeSessions"),
    staleSessions: expectCount(obj["staleSessions"], "auth.staleSessions"),
    idleTimeoutSeconds: expectCount(
      obj["idleTimeoutSeconds"],
      "auth.idleTimeoutSeconds",
    ),
    absoluteTimeoutSeconds: expectCount(
      obj["absoluteTimeoutSeconds"],
      "auth.absoluteTimeoutSeconds",
    ),
    sessions: expectBoundedArray(
      obj["sessions"],
      OPS_LIMITS.sessions,
      decodeSession,
      "auth.sessions",
    ),
    recentEvents: expectBoundedArray(
      obj["recentEvents"],
      OPS_LIMITS.loginEvents,
      decodeLoginEvent,
      "auth.recentEvents",
    ),
    rateLimits: decodeRateLimits(obj["rateLimits"]),
  };
}

export function decodeAdminOpsSnapshot(value: unknown): AdminOpsSnapshot {
  const obj = expectObject(value, ROOT_KEYS, "admin ops snapshot");
  if (obj["schemaVersion"] !== 1) {
    throw new Error("Unsupported admin ops schemaVersion.");
  }
  return {
    schemaVersion: 1,
    server: decodeServer(obj["server"]),
    workers: decodeWorkers(obj["workers"]),
    storage: decodeStorage(obj["storage"]),
    auth: decodeAuth(obj["auth"]),
  };
}

async function readErrorCode(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && isRecord(body["error"])) {
      return body["error"]["code"];
    }
  } catch {
    // An unreadable error body is treated as a generic failure.
  }
  return undefined;
}

export async function fetchAdminOps(signal?: AbortSignal): Promise<OpsResult> {
  try {
    const response = await fetch("/api/admin/ops", {
      method: "GET",
      ...(signal ? { signal } : {}),
    });
    if (response.status === 401) {
      reportUnauthenticated();
      return { ok: false, error: "unauthenticated" };
    }
    if (response.status === 403) {
      return (await readErrorCode(response)) === "forbidden"
        ? { ok: false, error: "forbidden" }
        : { ok: false, error: "failed" };
    }
    if (response.status !== 200) {
      return { ok: false, error: "failed" };
    }
    return { ok: true, value: decodeAdminOpsSnapshot(await response.json()) };
  } catch {
    return { ok: false, error: "failed" };
  }
}

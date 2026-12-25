import type {
  AdminOpsSnapshot,
  OpsAccountStorageLedger,
  OpsWorkersSection,
} from "./ops-client";

export function isSearchShortfall(reason: string | null): boolean {
  return reason === "seed_budget" || reason === "retained_outcomes";
}

export function isFull(used: number, cap: number): boolean {
  return cap > 0 && used >= cap;
}

export function workerLimits({
  queue,
  budgets,
  runSlots,
  workerSlots,
}: OpsWorkersSection) {
  return [
    {
      label: "Run slots",
      used: runSlots.inUse,
      cap: runSlots.capacity,
      detail: "Shared compute & worker permits",
    },
    {
      label: "Worker slots",
      used: workerSlots.active,
      cap: workerSlots.cap,
      detail: "Active leased workers",
    },
    {
      label: "Work batches / min",
      used: budgets.workBatchesPerMinute,
      cap: budgets.workBatchesCap,
    },
    {
      label: "Input submissions / min",
      used: budgets.inputSubmissionsPerMinute,
      cap: budgets.inputSubmissionsCap,
    },
    {
      label: "Real queue",
      used: queue.realActive,
      cap: queue.realCap,
      retained: { used: queue.realRetainedRows, cap: queue.realRowsCap },
    },
    {
      label: "Ephemeral queue",
      used: queue.ephemeralActive,
      cap: queue.ephemeralCap,
      retained: {
        used: queue.ephemeralRetainedRows,
        cap: queue.ephemeralRowsCap,
      },
    },
    {
      label: "Warm checkpoints",
      used: queue.warmCheckpoints,
      cap: queue.warmCheckpointsCap,
    },
  ];
}

export function fullAccountQuota(
  row: OpsAccountStorageLedger,
  ephemeralCap: number,
) {
  return (
    isFull(row.reservedBytes, row.quotaCapBytes) ||
    isFull(row.ephemeralReservedBytes, ephemeralCap)
  );
}

export function operationIssues({ workers, storage, auth }: AdminOpsSnapshot) {
  const workerLimitFull = workerLimits(workers).some(
    ({ used, cap, retained }) =>
      isFull(used, cap) || (retained && isFull(retained.used, retained.cap)),
  );
  const storageLimitFull = [storage.realQuota, storage.ephemeralQuota].some(
    ({ reservedBytes, capBytes }) => isFull(reservedBytes, capBytes),
  );
  const fullLedgerAccount = storage.accounts.find((row) =>
    fullAccountQuota(row, storage.ephemeralQuota.ownerCapBytes),
  );
  const latestFailedJob = workers.jobs.reduce<
    (typeof workers.jobs)[number] | undefined
  >(
    (latest, job) =>
      job.state === "failed" &&
      !isSearchShortfall(job.failure) &&
      (!latest || job.createdAt > latest.createdAt)
        ? job
        : latest,
    undefined,
  );
  const latestFailure = workers.recentFailures.some(
    ({ reason, count }) => count > 0 && !isSearchShortfall(reason),
  );
  return {
    workerLimitFull,
    storageLimitFull,
    fullLedgerAccount,
    lockedSignIn:
      auth.rateLimits.lockedBucketCount > 0 ||
      auth.rateLimits.activeBuckets.some(({ locked }) => locked),
    failedJob: latestFailedJob !== undefined || latestFailure,
    latestFailedJob,
  };
}

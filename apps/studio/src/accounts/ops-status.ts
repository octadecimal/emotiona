import type { AdminOpsSnapshot } from "./ops-client";

export function isSearchShortfall(reason: string | null): boolean {
  return reason === "seed_budget" || reason === "retained_outcomes";
}

export function isFull(used: number, cap: number): boolean {
  return cap > 0 && used >= cap;
}

export function operationIssues({ workers, storage, auth }: AdminOpsSnapshot) {
  const { queue, budgets, runSlots, workerSlots } = workers;
  const workerLimitFull = [
    [runSlots.inUse, runSlots.capacity],
    [workerSlots.active, workerSlots.cap],
    [budgets.workBatchesPerMinute, budgets.workBatchesCap],
    [budgets.inputSubmissionsPerMinute, budgets.inputSubmissionsCap],
    [queue.realActive, queue.realCap],
    [queue.realRetainedRows, queue.realRowsCap],
    [queue.ephemeralActive, queue.ephemeralCap],
    [queue.ephemeralRetainedRows, queue.ephemeralRowsCap],
    [queue.warmCheckpoints, queue.warmCheckpointsCap],
  ].some(([used = 0, cap = 0]) => isFull(used, cap));
  const storageLimitFull =
    [storage.realQuota, storage.ephemeralQuota].some(
      ({ reservedBytes, capBytes }) => isFull(reservedBytes, capBytes),
    ) ||
    storage.accounts.some(
      ({ reservedBytes, quotaCapBytes, ephemeralReservedBytes }) =>
        isFull(reservedBytes, quotaCapBytes) ||
        isFull(ephemeralReservedBytes, storage.ephemeralQuota.ownerCapBytes),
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
    lockedSignIn:
      auth.rateLimits.lockedBucketCount > 0 ||
      auth.rateLimits.activeBuckets.some(({ locked }) => locked),
    failedJob: latestFailedJob !== undefined || latestFailure,
    latestFailedJob,
  };
}

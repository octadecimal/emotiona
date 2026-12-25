import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import { fetchAdminOps, OPS_LIMITS } from "./ops-client";
import type { AdminOpsSnapshot } from "./ops-client";

function makeSnapshot(): AdminOpsSnapshot {
  return {
    schemaVersion: 1,
    server: {
      release: "cf10d9913ff464cdcf0b5cfeda55ba427fffdbf6",
      startedAt: 1700000000,
      now: 1700003665,
      uptimeSeconds: 3665,
      sqlite: {
        pageCount: 256,
        pageSize: 4096,
        freelistCount: 4,
        databaseBytes: 1048576,
        freelistBytes: 16384,
        walBytes: 65536,
      },
    },
    workers: {
      runSlots: { inUse: 1, capacity: 2 },
      workerSlots: { active: 1, cap: 2 },
      budgets: {
        workBatchesPerMinute: 12,
        workBatchesCap: 1024,
        inputSubmissionsPerMinute: 3,
        inputSubmissionsCap: 128,
      },
      queue: {
        realActive: 2,
        realCap: 32,
        realRetainedRows: 10,
        realRowsCap: 512,
        ephemeralActive: 1,
        ephemeralCap: 16,
        ephemeralRetainedRows: 2,
        ephemeralRowsCap: 128,
        warmCheckpoints: 3,
        warmCheckpointsCap: 8,
      },
      countsByKind: {
        generation: {
          queued: 1,
          running: 1,
          paused: 0,
          succeeded: 4,
          failed: 1,
          cancelled: 0,
        },
        optimizer: {
          queued: 0,
          running: 0,
          paused: 1,
          succeeded: 2,
          failed: 0,
          cancelled: 1,
        },
        sweep: {
          queued: 0,
          running: 0,
          paused: 0,
          succeeded: 1,
          failed: 0,
          cancelled: 0,
        },
        stub: {
          queued: 0,
          running: 0,
          paused: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
        },
      },
      recentFailures: [
        { reason: "worker_timeout", count: 2, latestAt: 1700003500 },
      ],
      jobs: [
        {
          id: "job-running",
          owner: "alice",
          kind: "optimizer",
          driver: "lines-optimizer-v2",
          ephemeral: false,
          state: "running",
          cursor: 500,
          seedCount: 1000,
          reservedBytes: 2097152,
          batches: 5,
          createdAt: 1700003000,
          lastClaimAt: 1700003600,
          leaseUntil: 1700003720,
          expiresAt: null,
          failure: null,
          bookmarked: true,
          ratePerSecond: 42,
          rateUnit: "evals/s",
          lastHeartbeatAt: 1700003660,
        },
        {
          id: "job-nullables",
          owner: "studio-root",
          kind: "generation",
          driver: null,
          ephemeral: true,
          state: "failed",
          cursor: 0,
          seedCount: 200,
          reservedBytes: 0,
          batches: 0,
          createdAt: 1700002000,
          lastClaimAt: null,
          leaseUntil: null,
          expiresAt: 1700005000,
          failure: "worker_timeout",
          bookmarked: false,
          ratePerSecond: null,
          rateUnit: null,
          lastHeartbeatAt: null,
        },
      ],
    },
    storage: {
      realQuota: {
        reservedBytes: 10485760,
        actualArtifactBytes: 4194304,
        capBytes: 536870912,
        ownerCapBytes: 67108864,
      },
      ephemeralQuota: {
        reservedBytes: 1048576,
        capBytes: 67108864,
        ownerCapBytes: 16777216,
      },
      leases: {
        activeReadLeases: 2,
        activeReservationLeases: 1,
        activeExportReservations: 1,
        stagedExports: 1,
        stagedExportBytes: 524288,
      },
      protected: {
        bookmarkedJobs: 1,
        bookmarkedBytes: 2097152,
      },
      reclaimable: {
        expiredJobs: 3,
        expiredJobBytes: 1572864,
        expiredReservations: 1,
        expiredReservationBytes: 262144,
        deferredByLeaseJobs: 1,
      },
      games: {
        active: 5,
        archived: 2,
        publicActive: 1,
      },
      assets: {
        totalAssets: 4,
        totalBytes: 24576,
        templateAssets: 1,
        templateBytes: 4096,
        perGameAssetCap: 32,
        perGameByteCap: 4194304,
        perAccountAssetCap: 256,
        perAccountByteCap: 33554432,
      },
      accounts: [
        {
          username: "studio-root",
          role: "root",
          disabled: false,
          activeGames: 3,
          archivedGames: 1,
          assetCount: 2,
          assetBytes: 12288,
          liveJobs: 2,
          activeJobs: 0,
          bookmarkedJobs: 0,
          bookmarkedBytes: 0,
          reservedBytes: 4194304,
          quotaCapBytes: 67108864,
          actualArtifactBytes: 1048576,
          ephemeralReservedBytes: 1048576,
          activeLeases: 1,
          reclaimableJobs: 1,
          reclaimableBytes: 524288,
          liveSessions: 1,
        },
        {
          username: "alice",
          role: "member",
          disabled: true,
          activeGames: 2,
          archivedGames: 1,
          assetCount: 2,
          assetBytes: 12288,
          liveJobs: 1,
          activeJobs: 1,
          bookmarkedJobs: 1,
          bookmarkedBytes: 2097152,
          reservedBytes: 6291456,
          quotaCapBytes: 67108864,
          actualArtifactBytes: 3145728,
          ephemeralReservedBytes: 0,
          activeLeases: 2,
          reclaimableJobs: 2,
          reclaimableBytes: 1310720,
          liveSessions: 0,
        },
      ],
    },
    auth: {
      activeSessions: 1,
      staleSessions: 2,
      idleTimeoutSeconds: 43200,
      absoluteTimeoutSeconds: 604800,
      sessions: [
        {
          username: "studio-root",
          role: "root",
          client: "198.51.100.10",
          createdAt: 1700000100,
          lastSeenAt: 1700003600,
          idleExpiresAt: 1700046800,
          absoluteExpiresAt: 1700604900,
        },
      ],
      recentEvents: [
        {
          username: "studio-root",
          role: "root",
          loggedInAt: 1700000100,
          client: "198.51.100.10",
        },
      ],
      rateLimits: {
        windowSeconds: 900,
        usernameLimit: 5,
        addressLimit: 20,
        activeBucketCount: 3,
        lockedBucketCount: 1,
        activeBuckets: [
          {
            keyType: "username",
            knownAccount: true,
            username: "alice",
            address: null,
            failures: 5,
            limit: 5,
            locked: true,
            retryAfterSeconds: 420,
            lastFailureAt: 1700003650,
          },
          {
            keyType: "username",
            knownAccount: false,
            username: null,
            address: null,
            failures: 2,
            limit: 5,
            locked: false,
            retryAfterSeconds: 0,
            lastFailureAt: 1700003640,
          },
          {
            keyType: "address",
            knownAccount: null,
            username: null,
            address: "198.51.100.99",
            failures: 7,
            limit: 20,
            locked: false,
            retryAfterSeconds: 0,
            lastFailureAt: 1700003650,
          },
        ],
        recentFailures: [
          {
            occurredAt: 1700003650,
            scope: "login",
            outcome: "rate_limited",
            knownAccount: true,
            username: "alice",
            client: "198.51.100.99",
          },
          {
            occurredAt: 1700003640,
            scope: "password_change",
            outcome: "incorrect_password",
            knownAccount: false,
            username: null,
            client: "unknown",
          },
        ],
      },
    },
  };
}

function stubFetch(response: Response | Error) {
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(
    () =>
      response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function apiError(code: string, status: number) {
  return Response.json({ error: { code, message: "x" } }, { status });
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchAdminOps", () => {
  it("decodes a full schemaVersion 1 snapshot via GET /api/admin/ops", async () => {
    const snapshot = makeSnapshot();
    const controller = new AbortController();
    const fetch = stubFetch(Response.json(snapshot));

    await expect(fetchAdminOps(controller.signal)).resolves.toEqual({
      ok: true,
      value: snapshot,
    });
    expect(fetch).toHaveBeenCalledWith("/api/admin/ops", {
      method: "GET",
      signal: controller.signal,
    });
  });

  it("reports 401 and returns unauthenticated", async () => {
    const listener = vi.fn();
    const off = onUnauthenticated(listener);
    stubFetch(apiError("unauthenticated", 401));

    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("maps 403 forbidden to forbidden, but other 403 codes to failed", async () => {
    stubFetch(apiError("forbidden", 403));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "forbidden",
    });

    stubFetch(apiError("forbidden_origin", 403));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "failed",
    });

    stubFetch(new Response("not json", { status: 403 }));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });

  it("returns failed on 500, 405, and network errors", async () => {
    stubFetch(new Response("", { status: 500 }));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "failed",
    });

    stubFetch(apiError("method_not_allowed", 405));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "failed",
    });

    stubFetch(new TypeError("offline"));
    await expect(fetchAdminOps()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });

  it("rejects unknown schemaVersion, extra/missing keys, bad types, and inconsistent fields", async () => {
    const base = makeSnapshot();
    const job0 = base.workers.jobs[0];
    const bucket0 = base.auth.rateLimits.activeBuckets[0];
    const bucket2 = base.auth.rateLimits.activeBuckets[2];
    const failure0 = base.auth.rateLimits.recentFailures[0];
    if (!job0 || !bucket0 || !bucket2 || !failure0) {
      throw new Error("fixture");
    }

    const malformed: unknown[] = [
      null,
      [],
      { ...base, schemaVersion: 2 },
      { ...base, schemaVersion: "1" },
      { ...base, extra: true },
      {
        schemaVersion: 1,
        server: base.server,
        workers: base.workers,
        storage: base.storage,
      },
      {
        ...base,
        server: {
          ...base.server,
          sqlite: { ...base.server.sqlite, walBytes: -1 },
        },
      },
      {
        ...base,
        server: { ...base.server, uptimeSeconds: 1.5 },
      },
      {
        ...base,
        workers: {
          ...base.workers,
          jobs: [{ ...job0, kind: "unknown" }],
        },
      },
      {
        ...base,
        workers: {
          ...base.workers,
          jobs: [{ ...job0, state: "pending" }],
        },
      },
      {
        ...base,
        workers: {
          ...base.workers,
          jobs: [{ ...job0, ratePerSecond: 10, rateUnit: null }],
        },
      },
      {
        ...base,
        workers: {
          ...base.workers,
          jobs: [{ ...job0, ratePerSecond: null, rateUnit: "rounds/s" }],
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            activeBuckets: [{ ...bucket0, locked: true, retryAfterSeconds: 0 }],
          },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            activeBuckets: [
              { ...bucket0, locked: false, retryAfterSeconds: 5 },
            ],
          },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            activeBuckets: [
              {
                ...bucket0,
                knownAccount: false,
                username: "leaked",
              },
            ],
          },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            activeBuckets: [{ ...bucket2, knownAccount: false }],
          },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            recentFailures: [{ ...failure0, scope: "signup" }],
          },
        },
      },
      {
        ...base,
        storage: {
          ...base.storage,
          assets: { ...base.storage.assets, totalAssets: -1 },
        },
      },
      {
        ...base,
        storage: {
          ...base.storage,
          assets: { ...base.storage.assets, extra: 1 },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            recentFailures: [
              { ...failure0, knownAccount: false, username: "secret" },
            ],
          },
        },
      },
    ];

    for (const body of malformed) {
      stubFetch(Response.json(body));
      await expect(fetchAdminOps()).resolves.toEqual({
        ok: false,
        error: "failed",
      });
    }
  });

  it("rejects arrays that exceed server caps", async () => {
    const base = makeSnapshot();
    const job0 = base.workers.jobs[0];
    const workerFailure0 = base.workers.recentFailures[0];
    const session0 = base.auth.sessions[0];
    const event0 = base.auth.recentEvents[0];
    const bucket0 = base.auth.rateLimits.activeBuckets[0];
    const authFailure0 = base.auth.rateLimits.recentFailures[0];
    if (
      !job0 ||
      !workerFailure0 ||
      !session0 ||
      !event0 ||
      !bucket0 ||
      !authFailure0
    ) {
      throw new Error("fixture");
    }

    const overCapPayloads = [
      {
        ...base,
        workers: {
          ...base.workers,
          jobs: Array.from({ length: OPS_LIMITS.jobs + 1 }, (_, i) => ({
            ...job0,
            id: `j-${i}`,
          })),
        },
      },
      {
        ...base,
        workers: {
          ...base.workers,
          recentFailures: Array.from(
            { length: OPS_LIMITS.workerFailures + 1 },
            (_, i) => ({ ...workerFailure0, reason: `err-${i}` }),
          ),
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          sessions: Array.from(
            { length: OPS_LIMITS.sessions + 1 },
            () => session0,
          ),
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          recentEvents: Array.from(
            { length: OPS_LIMITS.loginEvents + 1 },
            () => event0,
          ),
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            activeBuckets: Array.from(
              { length: OPS_LIMITS.activeBuckets + 1 },
              () => bucket0,
            ),
          },
        },
      },
      {
        ...base,
        auth: {
          ...base.auth,
          rateLimits: {
            ...base.auth.rateLimits,
            recentFailures: Array.from(
              { length: OPS_LIMITS.authFailures + 1 },
              () => authFailure0,
            ),
          },
        },
      },
    ];

    for (const payload of overCapPayloads) {
      stubFetch(Response.json(payload));
      await expect(fetchAdminOps()).resolves.toEqual({
        ok: false,
        error: "failed",
      });
    }
  });
});

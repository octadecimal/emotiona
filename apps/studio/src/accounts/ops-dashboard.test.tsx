import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import type { AdminOpsSnapshot } from "./ops-client";
import { OpsDashboard } from "./ops-dashboard";

function makeSnapshot(overrides?: Partial<AdminOpsSnapshot>): AdminOpsSnapshot {
  const base: AdminOpsSnapshot = {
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
          id: "job-opt-1",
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
          id: "job-opt-1",
          owner: "bob",
          kind: "generation",
          driver: "lines-generation-v1",
          ephemeral: true,
          state: "failed",
          cursor: 10,
          seedCount: 100,
          reservedBytes: 131072,
          batches: 1,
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
        totalAssets: 5,
        totalBytes: 32768,
        templateAssets: 2,
        templateBytes: 8192,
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
          assetCount: 3,
          assetBytes: 20480,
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
            client: "198.51.100.77",
          },
        ],
      },
    },
  };
  return { ...base, ...overrides };
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setDocumentHidden(false);
});

describe("OpsDashboard", () => {
  it("renders all operational telemetry sections and redacted vs address rate-limit buckets", async () => {
    const snapshot = makeSnapshot();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(snapshot))),
    );

    render(<OpsDashboard onForbidden={() => {}} />);

    expect(screen.getByText("Loading operations telemetry…")).toHaveAttribute(
      "aria-busy",
      "true",
    );

    expect(await screen.findByText("cf10d99")).toBeVisible();
    expect(
      screen.getByTitle("cf10d9913ff464cdcf0b5cfeda55ba427fffdbf6"),
    ).toBeVisible();
    expect(screen.getByText("1h 1m")).toBeVisible();
    expect(
      screen.getByText("1 MiB DB · 64 KiB WAL · 16 KiB freelist"),
    ).toBeVisible();

    // Workers & Queue
    expect(
      screen.getByRole("heading", { name: "Workers & Queue" }),
    ).toBeVisible();
    const jobsList = screen.getByRole("list", {
      name: "Recent and active jobs",
    });
    const jobItems = within(jobsList).getAllByRole("listitem");
    expect(jobItems).toHaveLength(2);
    const [aliceJob, bobJob] = jobItems;
    if (!aliceJob || !bobJob) throw new Error("jobs");
    expect(within(aliceJob).getByText("alice")).toBeVisible();
    expect(within(aliceJob).getByText("Bookmarked")).toBeVisible();
    expect(within(aliceJob).getByText("42 evals/s")).toBeVisible();
    expect(within(bobJob).getByText("bob")).toBeVisible();
    expect(within(bobJob).getByText("Ephemeral")).toBeVisible();
    expect(within(bobJob).getByText("Failure: worker_timeout")).toBeVisible();

    // Storage & Retention
    expect(
      screen.getByRole("heading", { name: "Storage & Retention" }),
    ).toBeVisible();
    expect(screen.getByText("Artwork assets")).toBeVisible();
    expect(screen.getByText("5 (32 KiB)")).toBeVisible();
    expect(screen.getByText("2 (8 KiB)")).toBeVisible();
    const ledger = screen.getByRole("table", {
      name: "Per-account storage and session ledger",
    });
    expect(within(ledger).getByText("studio-root")).toBeVisible();
    expect(within(ledger).getByText("3 (20 KiB)")).toBeVisible();
    expect(within(ledger).getByText("alice")).toBeVisible();
    expect(within(ledger).getByText("2 (12 KiB)")).toBeVisible();
    expect(within(ledger).getByText("Disabled")).toBeVisible();

    // Sessions & Auth — Rate-limit bucket redaction rules
    const bucketsList = screen.getByRole("list", {
      name: "Active rate-limit buckets",
    });
    const bucketItems = within(bucketsList).getAllByRole("listitem");
    expect(bucketItems).toHaveLength(3);
    const [knownUserBucket, unknownUserBucket, addressBucket] = bucketItems;
    if (!knownUserBucket || !unknownUserBucket || !addressBucket) {
      throw new Error("buckets");
    }
    expect(within(knownUserBucket).getByText("Username")).toBeVisible();
    expect(within(knownUserBucket).getByText("alice")).toBeVisible();
    expect(within(knownUserBucket).getByText("Locked")).toBeVisible();
    expect(within(knownUserBucket).getByText("Retry in 7m")).toBeVisible();

    expect(within(unknownUserBucket).getByText("Username")).toBeVisible();
    expect(
      within(unknownUserBucket).getByText("Unknown account (redacted)"),
    ).toBeVisible();
    expect(within(unknownUserBucket).getByText("Active")).toBeVisible();

    // Address bucket MUST show IP address and NEVER "Unknown account (redacted)"
    expect(within(addressBucket).getByText("Address")).toBeVisible();
    expect(within(addressBucket).getByText("198.51.100.99")).toBeVisible();
    expect(
      within(addressBucket).queryByText("Unknown account (redacted)"),
    ).toBeNull();

    // Recent auth failures
    const failuresList = screen.getByRole("list", {
      name: "Recent auth failures",
    });
    const failureItems = within(failuresList).getAllByRole("listitem");
    expect(failureItems).toHaveLength(2);
    const [firstFailure, secondFailure] = failureItems;
    if (!firstFailure || !secondFailure) throw new Error("failures");
    expect(within(firstFailure).getByText("Rate limited")).toBeVisible();
    expect(within(secondFailure).getByText("Password change")).toBeVisible();
    expect(
      within(secondFailure).getByText("Unknown account (redacted)"),
    ).toBeVisible();
  });

  it("keeps search shortfalls amber in the list and expands long lists on demand", async () => {
    const baseline = makeSnapshot();
    const jobs = Array.from({ length: 6 }, (_, index) => ({
      ...baseline.workers.jobs[1]!,
      id: `job-${index}`,
      failure: index % 2 === 0 ? "seed_budget" : "retained_outcomes",
    }));
    const locked = baseline.auth.rateLimits.activeBuckets[0]!;
    let snapshot = makeSnapshot({
      workers: {
        ...baseline.workers,
        jobs,
        recentFailures: [
          { reason: "seed_budget", latestAt: 1700003500, count: 3 },
        ],
      },
      auth: {
        ...baseline.auth,
        rateLimits: {
          ...baseline.auth.rateLimits,
          lockedBucketCount: 0,
          activeBuckets: [{ ...locked, locked: false, retryAfterSeconds: 0 }],
        },
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(snapshot))),
    );
    render(<OpsDashboard onForbidden={() => {}} />);
    const verdict = await screen.findByRole("region", {
      name: "Operations status",
    });
    expect(within(verdict).getByRole("heading")).toHaveTextContent("Healthy");
    const list = screen.getByRole("list", { name: "Recent and active jobs" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(
      within(list)
        .getAllByText("Seed limit reached")[0]
        ?.querySelector("[data-status=attention]"),
    ).not.toBeNull();
    await userEvent.click(
      within(list.parentElement!).getByRole("button", { name: "Show all" }),
    );
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
    await userEvent.click(
      within(list.parentElement!).getByRole("button", { name: "Show less" }),
    );
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);

    snapshot = {
      ...snapshot,
      storage: {
        ...snapshot.storage,
        realQuota: {
          ...snapshot.storage.realQuota,
          reservedBytes: snapshot.storage.realQuota.capBytes,
        },
      },
    };
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await within(verdict).findByRole("heading", { name: "Needs attention" }),
    ).toBeVisible();
  });

  it("handles initial failure with retry and preserves data on refresh failure", async () => {
    let calls = 0;
    const snapshot = makeSnapshot();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        calls += 1;
        if (calls === 1 || calls === 3) {
          return Promise.resolve(new Response("", { status: 500 }));
        }
        return Promise.resolve(Response.json(snapshot));
      }),
    );

    render(<OpsDashboard onForbidden={() => {}} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Operations telemetry could not be loaded.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("cf10d99")).toBeVisible();

    // Next manual refresh fails, but last loaded snapshot stays visible.
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Operations telemetry could not be loaded. Showing last loaded snapshot.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByText("cf10d99")).toBeVisible();
  });

  it("reveals a full account quota beyond five rows and clears the vanished selection", async () => {
    const baseline = makeSnapshot();
    const account = baseline.storage.accounts[0]!;
    const accounts = Array.from({ length: 6 }, (_, index) => ({
      ...account,
      username: `demo-${index}`,
      reservedBytes: index === 5 ? account.quotaCapBytes : 0,
    }));
    let snapshot = makeSnapshot({
      storage: { ...baseline.storage, accounts },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(snapshot))),
    );
    render(<OpsDashboard onForbidden={() => {}} />);

    const show = await screen.findByRole("button", {
      name: "Show: Storage quota is full for demo-5",
    });
    expect(screen.queryByRole("button", { name: "demo-5" })).toBeNull();
    await userEvent.click(show);
    const row = await screen.findByRole("button", { name: "demo-5" });
    const inspector = await screen.findByRole("complementary", {
      name: "Account",
    });
    expect(row.closest("tr")).toHaveAttribute("data-selected", "true");
    expect(row.closest("tr")).toHaveTextContent("Limit full");
    expect(inspector).toHaveTextContent("demo-5");

    snapshot = {
      ...snapshot,
      storage: { ...snapshot.storage, accounts: accounts.slice(0, 5) },
    };
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const server = await screen.findByRole("complementary", { name: "Server" });
    expect(
      within(server).queryByRole("button", { name: "Close details" }),
    ).toBeNull();
  });

  it("focuses a full retained-row limit even while its queue has room", async () => {
    const baseline = makeSnapshot();
    const snapshot = makeSnapshot({
      workers: {
        ...baseline.workers,
        queue: {
          ...baseline.workers.queue,
          realRetainedRows: baseline.workers.queue.realRowsCap,
        },
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(snapshot))),
    );
    render(<OpsDashboard onForbidden={() => {}} />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Show: A worker or queue limit is full",
      }),
    );
    const detail = screen.getByText(/Retained rows: 512 \/ 512/u);
    expect(detail).toHaveAttribute("data-full", "true");
    await waitFor(() =>
      expect(detail.closest(".ops-gauge-card")).toHaveFocus(),
    );
  });

  it("closes a phone job sheet when auto-refresh removes its row", async () => {
    vi.useFakeTimers();
    const baseline = makeSnapshot();
    let snapshot = baseline;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(snapshot))),
    );
    render(<OpsDashboard phone onForbidden={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByLabelText("Auto-refresh (10s)"));
    fireEvent.click(
      screen.getByRole("button", { name: "View job job-opt-1 for alice" }),
    );
    expect(screen.getByRole("dialog", { name: "Job" })).toBeVisible();
    snapshot = { ...baseline, workers: { ...baseline.workers, jobs: [] } };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_001);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveFocus();
  });

  it("calls onForbidden immediately on 403 forbidden", async () => {
    const onForbidden = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            { error: { code: "forbidden", message: "root only" } },
            { status: 403 },
          ),
        ),
      ),
    );

    render(<OpsDashboard onForbidden={onForbidden} />);
    await waitFor(() => expect(onForbidden).toHaveBeenCalledTimes(1));
  });

  it("cancels superseded requests on manual Refresh", async () => {
    const snapshot1 = makeSnapshot({
      server: { ...makeSnapshot().server, release: "rev-first" },
    });
    const snapshot2 = makeSnapshot({
      server: { ...makeSnapshot().server, release: "rev-second" },
    });
    const snapshot3 = makeSnapshot({
      server: { ...makeSnapshot().server, release: "rev-third" },
    });

    const signals: AbortSignal[] = [];
    let releaseSecond: (response: Response) => void = () => {};
    let calls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, init?: RequestInit) => {
        calls += 1;
        if (init?.signal) signals.push(init.signal);
        if (calls === 1) return Promise.resolve(Response.json(snapshot1));
        if (calls === 2) {
          return new Promise<Response>((resolve) => {
            releaseSecond = resolve;
          });
        }
        return Promise.resolve(Response.json(snapshot3));
      }),
    );

    render(<OpsDashboard onForbidden={() => {}} />);
    expect(await screen.findByText("rev-first")).toBeVisible();

    const refreshButton = screen.getByRole("button", { name: "Refresh" });
    await userEvent.click(refreshButton);
    expect(signals[1]?.aborted).toBe(false);

    // Click Refresh again while call 2 is still in flight.
    await userEvent.click(refreshButton);
    expect(signals[1]?.aborted).toBe(true);
    expect(await screen.findByText("rev-third")).toBeVisible();

    // Resolving the superseded response must NOT overwrite rev-third.
    releaseSecond(Response.json(snapshot2));
    await Promise.resolve();
    expect(screen.getByText("rev-third")).toBeVisible();
    expect(screen.queryByText("rev-second")).toBeNull();
  });

  it("auto-refreshes every 10s when enabled, pauses while hidden, and resumes when visible", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => Promise.resolve(Response.json(makeSnapshot())));
    vi.stubGlobal("fetch", fetch);

    render(<OpsDashboard onForbidden={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    const toggle = screen.getByLabelText("Auto-refresh (10s)");
    expect(toggle).not.toBeChecked();

    // Off by default: advancing 30s does not poll.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    // Enable auto-refresh: polls every 10s.
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);

    // Hide tab: pauses timer.
    setDocumentHidden(true);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);

    // Show tab again: resumes 10s polling.
    setDocumentHidden(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("stops auto-refresh deterministically on 401 unauthenticated", async () => {
    vi.useFakeTimers();
    const unauthListener = vi.fn();
    const off = onUnauthenticated(unauthListener);

    let calls = 0;
    const fetch = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(Response.json(makeSnapshot()));
      return Promise.resolve(
        Response.json(
          { error: { code: "unauthenticated", message: "expired" } },
          { status: 401 },
        ),
      );
    });
    vi.stubGlobal("fetch", fetch);

    render(<OpsDashboard onForbidden={() => {}} />);
    await act(async () => {
      await Promise.resolve();
    });

    const toggle = screen.getByLabelText("Auto-refresh (10s)");
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(unauthListener).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Auto-refresh (10s)")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session expired. Sign in again to view operations.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(
      screen.queryByText("Showing last loaded snapshot.", { exact: false }),
    ).toBeNull();

    // No further polling after 401.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    off();
  });

  it("stops auto-refresh deterministically on 403 forbidden", async () => {
    vi.useFakeTimers();
    const onForbidden = vi.fn();

    let calls = 0;
    const fetch = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(Response.json(makeSnapshot()));
      return Promise.resolve(
        Response.json(
          { error: { code: "forbidden", message: "root only" } },
          { status: 403 },
        ),
      );
    });
    vi.stubGlobal("fetch", fetch);

    render(<OpsDashboard onForbidden={onForbidden} />);
    await act(async () => {
      await Promise.resolve();
    });

    const toggle = screen.getByLabelText("Auto-refresh (10s)");
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(toggle).not.toBeChecked();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("clears the auto-refresh timer and visibility listener on unmount", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => Promise.resolve(Response.json(makeSnapshot())));
    vi.stubGlobal("fetch", fetch);

    const { unmount } = render(<OpsDashboard onForbidden={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText("Auto-refresh (10s)"));
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

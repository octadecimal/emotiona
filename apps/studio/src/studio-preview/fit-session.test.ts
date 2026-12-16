import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import { fitIdentity, resolveFitCandidate } from "./fit-candidate";
import { decodeFitReport } from "./fit-service";
import { fitSession } from "./fit-session";
import { fitSettings, supportsFit } from "./fit-settings";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";

const reelScope = { kind: "reel", reel: 0 } as const;
const metrics = {
  rounds: 128,
  totalUnits: "42000000",
  hits: 36,
  distinctPayouts: 7,
};

async function fixture() {
  const original = decodeLinesDraft({
    ...orchardLines,
    lockedStops: [{ reel: 0, stop: 9 }],
    reelConstraints: [
      { reel: 0, fixed: 10, counts: [{ symbolId: "lemon", count: 2 }] },
    ],
  });
  const settings = fitSettings(original, reelScope, Array<number>(32).fill(0));
  const identity = await fitIdentity(original);
  const changed = [
    "cherry",
    "bell",
    "diamond",
    "lemon",
    "cherry",
    "star",
    "bell",
    "lemon",
    "bell",
    "cherry",
  ];
  const definition = {
    ...original,
    strips: [changed, ...original.strips.slice(1)],
  };
  const candidate = {
    iteration: 1,
    snapshotHash: (await resolveLines(linesAuthoringJson(definition))).mathHash,
    metrics,
    edits: {
      awards: [],
      counts: [
        { reel: 0, symbolId: "seven", count: 0 },
        { reel: 0, symbolId: "bell", count: 3 },
      ],
    },
  };
  const changedAgain = [...changed];
  changedAgain[8] = "diamond";
  const second = {
    ...candidate,
    iteration: 2,
    snapshotHash: (
      await resolveLines(
        linesAuthoringJson({
          ...original,
          strips: [changedAgain, ...original.strips.slice(1)],
        }),
      )
    ).mathHash,
    edits: {
      awards: [],
      counts: [
        { reel: 0, symbolId: "seven", count: 0 },
        { reel: 0, symbolId: "diamond", count: 2 },
      ],
    },
  };
  const ranked = [candidate, second].sort((a, b) =>
    a.snapshotHash.localeCompare(b.snapshotHash),
  );
  const report = {
    version: 1,
    driver: "lines-optimizer-v1",
    snapshotHash: identity.mathHash,
    targetHash: identity.targetHash,
    method: "sampled",
    roundsPerCandidate: 128,
    iterationBudget: settings.iterations,
    maxSeconds: settings.maxSeconds,
    pointsInBudget: 3,
    iterationsEvaluated: 3,
    stopReason: "space-exhausted",
    baselineMetrics: { ...metrics, totalUnits: "28000000" },
    ranked,
    convergence: ranked
      .map((row) => ({
        afterIteration: row.iteration,
        snapshotHash: row.snapshotHash,
      }))
      .sort((a, b) => a.afterIteration - b.afterIteration),
    rejections: { "reel-count-bounds": 1 },
  };
  return {
    original,
    changed,
    changedAgain,
    identity,
    settings,
    candidate,
    second,
    report,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function mockJob(
  snapshotHash: string,
  result: () => Response | Promise<Response>,
) {
  const accessed = deferred<void>();
  const cancel = vi.fn();
  const fetchJob = vi.fn(async (path: string, request: RequestInit) => {
    if (path.endsWith("/cancel")) {
      cancel();
      return Response.json({});
    }
    if (path.endsWith("/result")) {
      accessed.resolve();
      return result();
    }
    if (typeof request.body !== "string") throw Error("Missing job input");
    const parsed: unknown = JSON.parse(request.body);
    if (!parsed || typeof parsed !== "object" || !("id" in parsed))
      throw Error("Missing ID");
    return Response.json({
      id: parsed.id,
      snapshotHash,
      seedCount: 3,
      cursor: 3,
      state: "succeeded",
      failure: null,
    });
  });
  vi.stubGlobal("fetch", fetchJob);
  return { accessed: accessed.promise, cancel, fetchJob };
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

it("can adopt either equal-return candidate by hash, then undo the exact prior draft", async () => {
  const {
    original,
    changed,
    changedAgain,
    identity,
    report,
    candidate,
    second,
  } = await fixture();
  mockJob(identity.mathHash, () => Response.json(report));
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  if (ready.kind !== "report") throw Error("Expected a comparison.");
  expect(
    ready.comparison.report.ranked.map((row) => row.metrics.totalUnits),
  ).toEqual(["42000000", "42000000"]);
  expect(ready.comparison.report.ranked.map((row) => row.snapshotHash)).toEqual(
    report.ranked.map((row) => row.snapshotHash),
  );
  for (const [expected, strip] of [
    [candidate, changed],
    [second, changedAgain],
  ] as const) {
    const row = ready.comparison.report.ranked.find(
      ({ snapshotHash }) => snapshotHash === expected.snapshotHash,
    );
    if (!row) throw Error("Missing candidate.");
    if (fit.state.get().kind !== "report") await fit.start("test");
    const current = fit.state.get();
    if (current.kind !== "report") throw Error("Expected a comparison.");
    const selected = current.comparison.report.ranked.find(
      ({ snapshotHash }) => snapshotHash === row.snapshotHash,
    );
    if (!selected) throw Error("Missing candidate.");
    fit.select(selected);
    await vi.waitFor(() =>
      expect(fit.state.get()).toMatchObject({
        preview: { strips: [strip, ...original.strips.slice(1)] },
      }),
    );
    expect(draft.revision.get().value).toBe(original);
    await fit.apply();
    expect(draft.history.get().labels).toEqual([
      "Opened draft",
      "Apply candidate fit",
    ]);
    expect(draft.revision.get().value).toEqual({
      ...original,
      strips: [strip, ...original.strips.slice(1)],
    });
    fit.undo();
    expect(draft.revision.get().value).toBe(original);
  }
});

it.each(["cancel", "change targets"] as const)(
  "discards an in-flight report after %s",
  async (action) => {
    const { original, identity, report } = await fixture();
    const response = deferred<Response>();
    const { accessed, cancel } = mockJob(
      identity.mathHash,
      () => response.promise,
    );
    const draft = createStudioDraft(original, decodeLinesDraft, "base");
    const fit = fitSession(draft);
    fit.setScope(reelScope);
    const search = fit.start("test");
    await accessed;
    if (action === "cancel") fit.cancel();
    else
      draft.edit("Set no-win diversity", (value) => ({
        ...value,
        targets: {
          ...value.targets,
          zero: {
            ...value.targets.zero,
            minima: { distinctSeeds: 45_001 },
          },
        },
      }));
    response.resolve(Response.json(report));
    await search;
    await fit.apply();
    expect(fit.state.get()).toEqual({
      kind: action === "cancel" ? "cancelled" : "stale",
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(draft.revision.get().value.strips).toEqual(original.strips);
  },
);

it("rechecks a target-only edit when applying an already verified candidate", async () => {
  const { original, identity, report } = await fixture();
  mockJob(identity.mathHash, () => Response.json(report));
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  expect(ready.kind === "report" && ready.preview !== undefined).toBe(true);
  draft.edit("Change cap", (value) => ({
    ...value,
    targets: {
      ...value.targets,
      cap: value.targets.cap + 1n,
      ranges: value.targets.ranges.map((range, i, ranges) =>
        i === ranges.length - 1 ? { ...range, upper: range.upper + 1n } : range,
      ),
    },
  }));
  await fit.apply();
  expect(fit.state.get()).toEqual({ kind: "stale" });
  expect(draft.history.get().labels).toEqual(["Opened draft", "Change cap"]);
});

it("blocks independent submissions and rejects a cyclic candidate after a source switch", async () => {
  const { original, identity, report } = await fixture();
  const { fetchJob } = mockJob(identity.mathHash, () => Response.json(report));
  const cyclic = { ...original, source: "cyclic" as const };
  const draft = createStudioDraft<LinesDraft>(
    cyclic,
    (input) => {
      const source =
        typeof input === "object" && input !== null && "source" in input
          ? input.source
          : undefined;
      return {
        ...decodeLinesDraft(input),
        source: source === "independent" ? "independent" : "cyclic",
      };
    },
    "base",
  );
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  expect(ready.kind === "report" && ready.preview !== undefined).toBe(true);
  draft.edit("Change draw source", (value) => ({
    ...value,
    source: "independent",
  }));
  await fit.apply();
  expect(fit.state.get()).toEqual({ kind: "stale" });
  fetchJob.mockClear();
  await fit.start("test");
  expect(fit.state.get()).toMatchObject({
    kind: "error",
    message: "Fitting is available for cyclic reel strips.",
  });
  expect(fetchJob).not.toHaveBeenCalled();
  expect(draft.history.get().labels).toEqual([
    "Opened draft",
    "Change draw source",
  ]);
});

it("shows an empty timeout without inferring a baseline", async () => {
  const { report, identity, settings } = await fixture();
  expect(
    decodeFitReport(
      {
        ...report,
        iterationsEvaluated: 0,
        stopReason: "time-limit",
        baselineMetrics: null,
        ranked: [],
        convergence: [],
        rejections: {},
      },
      { ...identity, settings },
      { cursor: 0, seedCount: 3, failure: "time_limit" },
    ),
  ).toMatchObject({ baseline: null, ranked: [], stopReason: "time-limit" });
});

it("rejects the wrong snapshot even when its delta fits the scope", async () => {
  const { original, candidate, identity, settings } = await fixture();
  await expect(
    resolveFitCandidate(
      original,
      { ...candidate, snapshotHash: identity.mathHash },
      settings,
    ),
  ).rejects.toThrow("The proposed snapshot could not be verified.");
  const independent = { ...original, source: "independent" };
  const cyclic = { ...original, source: "cyclic" };
  expect(supportsFit(independent)).toBe(false);
  expect(supportsFit(cyclic)).toBe(true);
});

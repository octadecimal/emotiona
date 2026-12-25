import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import type { WinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "../model/draft";
import { fitIdentity, resolveFitCandidate } from "./fit-candidate";
import {
  fitEvidence,
  fitGoals,
  fitLosses,
  fitPresets,
  fitScoring,
  rankFits,
  weightedFitLoss,
} from "./fit-ranking";
import { decodeFitReport, runFit } from "./fit-service";
import { fraction } from "../round-contract/allocation-fraction";
import { fitSession } from "./fit-session";
import { fitBlockReason, fitSettings } from "./fit-settings";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { reelWeightRows } from "../model/reel-weighting";
import { variantDraft } from "./fit-variants";

const reelScope = { kind: "reel", reel: 0 } as const;

it("blocks opt-in return policies in distribution and arrangement fitting", () => {
  const policy = { version: 1, kind: "natural-limit" } as const;
  const distribution = decodeLinesDraft({
    ...orchardLines,
    source: "independent",
  });
  const distributionScope = {
    kind: "distribution",
    feature: false,
    symbolId: "cherry",
  } as const;
  const arrangement = decodeLinesDraft(orchardLines);
  const arrangementScope = { kind: "arrangement", reel: 0 } as const;
  expect(fitBlockReason(distribution, distributionScope)).toBeUndefined();
  expect(fitBlockReason(arrangement, arrangementScope)).toBeUndefined();
  for (const [draft, scope] of [
    [distribution, distributionScope],
    [arrangement, arrangementScope],
  ] as const) {
    expect(
      fitBlockReason({ ...draft, maximumReturnPolicy: policy }, scope),
    ).toMatch(/Hard stop/u);
  }
});

it("fits order and length on a short reel while preserving stop, count and stack constraints", async () => {
  const original = decodeLinesDraft({
    ...orchardLines,
    strips: [
      ["cherry", "bell", "cherry", "lemon"],
      ...orchardLines.strips.slice(1),
    ],
    lockedStops: [{ reel: 0, stop: 0 }],
    reelConstraints: [
      { reel: 0, min: 3, max: 6, counts: [{ symbolId: "bell", count: 1 }] },
    ],
    reelWeights: [
      {
        reel: 0,
        rows: reelWeightRows(orchardLines, 0).map((row) =>
          row.symbolId === "cherry" ? { ...row, maxStack: 1 } : row,
        ),
      },
    ],
  });
  const settings = fitSettings(
    original,
    { kind: "arrangement", reel: 0 },
    Array<number>(32).fill(0),
  );
  const variants = settings.variants;
  if (variants?.kind !== "strip")
    throw new Error("Expected an arrangement search.");
  const candidates = variants.patches.map((_, index) =>
    variantDraft(original, variants, index + 1),
  );
  expect(candidates.some(({ strips }) => strips[0]?.length === 6)).toBe(true);
  expect(
    candidates.some(
      ({ strips }) => strips[0]?.length === 4 && strips[0][1] !== "bell",
    ),
  ).toBe(true);
  for (const next of candidates) {
    const strip = next.strips[0] ?? [];
    expect(strip[0]).toBe("cherry");
    expect(strip.filter((id) => id === "bell")).toHaveLength(1);
    expect(
      strip.some(
        (id, stop) =>
          id === "cherry" && strip[(stop + 1) % strip.length] === id,
      ),
    ).toBe(false);
    expect(next.strips.slice(1)).toEqual(original.strips.slice(1));
    expect(next.awards).toBe(original.awards);
  }
  const next = candidates[0];
  if (!next) throw new Error("Expected a bounded arrangement candidate.");
  const { mathHash } = await fitIdentity(next);
  await expect(
    resolveFitCandidate(
      original,
      {
        iteration: 1,
        snapshotHash: mathHash,
        edits: { awards: [], counts: [] },
      },
      settings,
    ),
  ).resolves.toEqual(next);
  await expect(
    resolveFitCandidate(
      original,
      {
        iteration: candidates.length + 1,
        snapshotHash: mathHash,
        edits: { awards: [], counts: [] },
      },
      settings,
    ),
  ).rejects.toThrow("outside the frozen reel search");
});
const winRules: WinRules = {
  between: "sum",
  stack: "highest",
  wilds: [],
  multipliers: [],
  rules: [
    {
      id: "line-both",
      kind: "line",
      direction: "both",
      minimum: 1,
      priority: 0,
      exclusive: false,
      overlap: true,
      within: "highest-per-path",
      symbols: [],
      awards: [],
    },
  ],
};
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
    reelWeights: [
      {
        reel: 0,
        rows: reelWeightRows(orchardLines, 0).map((row) =>
          row.symbolId === "bell" ? { ...row, weight: 37 } : row,
        ),
      },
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
  status = {
    seedCount: 3,
    cursor: 3,
    state: "succeeded",
    failure: null as string | null,
  },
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
      ...status,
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
  const applied: LinesDraft[] = [];
  expect(fit.appliedDrafts.get()).toEqual(applied);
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
    applied.push(draft.revision.get().value);
    // Undo keeps them, so a stage mark can recognize any applied candidate.
    expect(fit.appliedDrafts.get()).toEqual(applied);
    expect(draft.revision.get().value).toEqual({
      ...original,
      strips: [strip, ...original.strips.slice(1)],
    });
    fit.setScope({ kind: "paytable", symbolId: "cherry" });
    fit.undo();
    expect(draft.revision.get().value).toBe(original);
    fit.setScope(reelScope);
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

it("keeps the active search and its scope when another scope is requested", async () => {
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
  fit.setScope({ kind: "paytable", symbolId: "cherry" });
  const scope = fit.scope.get();
  const state = fit.state.get();
  response.resolve(Response.json(report));
  await search;
  expect(scope).toEqual(reelScope);
  expect(state.kind).toBe("running");
  expect(fit.state.get().kind).toBe("report");
  expect(cancel).not.toHaveBeenCalled();
});

it("discards a pending submit immediately and cancels the submitted job when the response arrives", async () => {
  const { original, identity } = await fixture();
  const submitted = deferred<{ id: string }>();
  const response = deferred<Response>();
  const requests: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
    if (typeof request.body !== "string") throw Error("Missing job input");
    const body: unknown = JSON.parse(request.body);
    requests.push({ path, body });
    if (path.endsWith("/cancel")) return Promise.resolve(Response.json({}));
    if (
      !body ||
      typeof body !== "object" ||
      !("id" in body) ||
      typeof body.id !== "string"
    )
      throw Error("Missing job ID");
    submitted.resolve({ id: body.id });
    return response.promise;
  });
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  const search = fit.start("test");
  const { id } = await submitted.promise;
  fit.cancel();
  const state = fit.state.get();
  response.resolve(
    Response.json({
      id,
      snapshotHash: identity.mathHash,
      seedCount: 3,
      cursor: 0,
      state: "queued",
      failure: null,
    }),
  );
  await search;
  expect(state).toEqual({ kind: "cancelled" });
  expect(fit.state.get()).toBe(state);
  expect(requests.map(({ path }) => path)).toEqual([
    "/api/generation/jobs",
    `/api/generation/jobs/${id}/cancel`,
  ]);
  expect(requests[1]?.body).toEqual({ owner: "test" });
  expect(draft.revision.get().value).toBe(original);
});

it("keeps verified candidate and baseline evidence from a partial time-limit result", async () => {
  const { original, identity, report, candidate, changed } = await fixture();
  const baseline = {
    iteration: 0,
    snapshotHash: identity.mathHash,
    edits: { awards: [], counts: [] },
    metrics: report.baselineMetrics,
  };
  const partial = {
    ...report,
    pointsInBudget: 64,
    iterationsEvaluated: 2,
    stopReason: "time-limit",
    ranked: [candidate, baseline],
    convergence: [
      { afterIteration: 0, snapshotHash: baseline.snapshotHash },
      { afterIteration: 1, snapshotHash: candidate.snapshotHash },
    ],
    rejections: {},
  };
  const { cancel } = mockJob(identity.mathHash, () => Response.json(partial), {
    seedCount: 64,
    cursor: 2,
    state: "failed",
    failure: "time_limit",
  });
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  expect(fit.state.get()).toMatchObject({
    kind: "report",
    comparison: {
      report: {
        stopReason: "time-limit",
        iterationsEvaluated: 2,
        pointsInBudget: 64,
        baseline: report.baselineMetrics,
        ranked: [candidate, baseline],
      },
    },
    ranking: [{ candidate: { snapshotHash: candidate.snapshotHash } }],
    preview: { strips: [changed, ...original.strips.slice(1)] },
  });
  expect(cancel).not.toHaveBeenCalled();
  expect(draft.revision.get().value).toBe(original);
});

it("budgets samples from enabled paylines only", () => {
  const lines = Array.from({ length: 200 }, (_, index) => ({
    id: `path-${index}`,
    rows: Array.from(
      { length: 5 },
      (_, reel) => Math.floor(index / 3 ** reel) % 3,
    ),
    enabled: index < 130,
  }));
  const draft = decodeLinesDraft({ ...orchardLines, lines });
  expect(fitSettings(draft, reelScope, Array<number>(32).fill(0)).samples).toBe(
    126,
  );
});

it.each(["rtp", "hit"] as const)(
  "prioritizes a 0.5 pp %s gap over three saved edits, and reverses for edit priority",
  async (goal) => {
    const { original, identity, settings, report, candidate, second } =
      await fixture();
    const scoring = {
      ...fitScoring(original, settings),
      rtp: fraction(1n, 2n),
      hit: fraction(1n, 4n),
      eligibleEdits: 4,
    };
    const close = {
      ...candidate,
      edits: {
        awards: [],
        counts: [
          ...candidate.edits.counts,
          { reel: 0, symbolId: "cherry", count: 4 },
          { reel: 0, symbolId: "diamond", count: 1 },
        ],
      },
      metrics: {
        rounds: 200,
        totalUnits: goal === "rtp" ? "101000000" : "100000000",
        hits: goal === "hit" ? 51 : 50,
        distinctPayouts: 16,
      },
    };
    const fewer = {
      ...second,
      edits: { awards: [], counts: second.edits.counts.slice(0, 1) },
      metrics: {
        ...close.metrics,
        totalUnits: goal === "rtp" ? "106000000" : "100000000",
        hits: goal === "hit" ? 56 : 50,
      },
    };
    const decoded = decodeFitReport(
      {
        ...report,
        method: "exact",
        roundsPerCandidate: 200,
        baselineMetrics: fewer.metrics,
        ranked: [fewer, close],
        convergence: [],
      },
      { ...identity, settings },
      { cursor: 3, seedCount: 3, failure: null },
    );
    const evidence = fitEvidence(decoded, identity.mathHash, scoring);
    const prioritized = rankFits(evidence, fitPresets[goal].weights);
    expect(prioritized.map(({ candidate: row }) => row.iteration)).toEqual([
      1, 2,
    ]);
    expect(prioritized.map(({ loss }) => loss)).toEqual(
      goal === "rtp"
        ? [fraction(37n, 260n), fraction(107n, 260n)]
        : [fraction(7n, 55n), fraction(221n, 440n)],
    );
    expect(
      rankFits(evidence, fitPresets.edits.weights).map(
        ({ candidate: row }) => row.iteration,
      ),
    ).toEqual([2, 1]);
  },
);

it("follows the new leader until a candidate is chosen, then preserves the choice while reranking", async () => {
  const { original, identity, report, candidate, second, changedAgain } =
    await fixture();
  const adjusted = {
    ...report,
    ranked: [
      {
        ...candidate,
        metrics: { ...metrics, totalUnits: "122880000", hits: 0 },
      },
      { ...second, metrics: { ...metrics, totalUnits: "64000000", hits: 52 } },
    ],
  };
  const { fetchJob } = mockJob(identity.mathHash, () =>
    Response.json(adjusted),
  );
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  if (ready.kind !== "report") throw Error("Expected a comparison.");
  expect(ready.ranking.map((row) => row.candidate.iteration)).toEqual([1, 2]);
  expect(ready.selected?.iteration).toBe(1);

  fit.setPreset("hit");
  await vi.waitFor(() =>
    expect(fit.state.get()).toMatchObject({
      ranking: [
        { candidate: { iteration: 2 } },
        { candidate: { iteration: 1 } },
      ],
      selected: { iteration: 2 },
      preview: { strips: [changedAgain, ...original.strips.slice(1)] },
    }),
  );

  const picked = ready.ranking[1]?.candidate;
  if (!picked) throw Error("Missing second candidate.");
  fit.select(picked);
  fit.setPreset("rtp");
  await vi.waitFor(() =>
    expect(fit.state.get()).toMatchObject({
      ranking: [
        { candidate: { iteration: 1 } },
        { candidate: { iteration: 2 } },
      ],
      selected: { iteration: 2 },
      preview: { strips: [changedAgain, ...original.strips.slice(1)] },
    }),
  );
  for (const { key } of fitGoals) fit.setWeight(key, 0);
  await fit.apply();
  expect(draft.revision.get().value).toBe(original);
  expect(fit.state.get()).toMatchObject({ ranking: [] });
  fit.setPreset("rtp");
  expect(fit.state.get()).toMatchObject({ selected: { iteration: 2 } });
  expect(
    fetchJob.mock.calls.filter(([path]) => path === "/api/generation/jobs"),
  ).toHaveLength(1);
});

it("finishes an Apply already in progress when the priority changes", async () => {
  const { original, identity, report } = await fixture();
  mockJob(identity.mathHash, () => Response.json(report));
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  if (ready.kind !== "report" || !ready.preview)
    throw Error("Expected a verified candidate.");
  const apply = fit.apply();
  fit.setPreset("hit");
  await apply;
  expect(draft.revision.get().value).toEqual(ready.preview);
  expect(draft.history.get().labels).toEqual([
    "Opened draft",
    "Apply candidate fit",
  ]);
});

it("ranks exact weighted losses, breaks a hand-scored tie by hash", async () => {
  const { original, identity, settings, report, candidate, second } =
    await fixture();
  const scoring = {
    ...fitScoring(original, settings),
    rtp: fraction(1n, 2n),
    hit: fraction(1n, 4n),
    eligibleEdits: 4,
  };
  const baseline = {
    rounds: 64,
    totalUnits: "32000000",
    hits: 16,
    distinctPayouts: 16,
  };
  const first = {
    ...candidate,
    snapshotHash: "f".repeat(64),
    edits: { counts: candidate.edits.counts.slice(0, 1), awards: [] },
    metrics: { ...baseline, totalUnits: "48000000", distinctPayouts: 8 },
  };
  const other = {
    ...second,
    snapshotHash: "a".repeat(64),
    edits: first.edits,
    metrics: { ...baseline, hits: 32, distinctPayouts: 8 },
  };
  const decoded = decodeFitReport(
    {
      ...report,
      roundsPerCandidate: 64,
      baselineMetrics: baseline,
      ranked: [first, other],
      convergence: [],
    },
    { ...identity, settings },
    { cursor: 3, seedCount: 3, failure: null },
  );
  const evidence = fitEvidence(decoded, identity.mathHash, scoring);
  const weights = { rtp: 1, hit: 1, edits: 1, diversity: 1 };
  const ranked = rankFits(evidence, weights);
  expect(weightedFitLoss(fitLosses(baseline, 0, scoring), weights)).toEqual(
    fraction(0n),
  );
  expect(ranked.map((row) => row.candidate.snapshotHash)).toEqual([
    other.snapshotHash,
    first.snapshotHash,
  ]);
  // Each has one 25 pp odds gap (loss 5), a 1/4 edit loss and a 1/2 diversity loss.
  expect(ranked.map((row) => row.loss)).toEqual([
    fraction(23n, 16n),
    fraction(23n, 16n),
  ]);
  expect(ranked[0]?.losses).toEqual({
    rtp: fraction(0n),
    hit: fraction(5n),
    edits: fraction(1n, 4n),
    diversity: fraction(1n, 2n),
  });
  expect(
    rankFits(evidence, { ...weights, rtp: 0 }).map((row) => row.loss),
  ).toEqual([fraction(1n, 4n), fraction(23n, 12n)]);
  expect(
    rankFits(evidence, { rtp: 0, hit: 0, edits: 0, diversity: 0 }),
  ).toEqual([]);
});

it("offers a retry when the fitting service times out", async () => {
  const { original, identity } = await fixture();
  mockJob(identity.mathHash, () => {
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  });
  const fit = fitSession(createStudioDraft(original, decodeLinesDraft, "base"));
  fit.setScope(reelScope);
  await fit.start("test");
  expect(fit.state.get()).toEqual({
    kind: "error",
    message:
      "The fitting service took too long to respond. Run a new comparison to retry.",
  });
});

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
  const draft = createStudioDraft<LinesDraft>(cyclic, decodeLinesDraft, "base");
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
    message:
      "In Reels, switch Draw source to Cyclic reel strips to use fitting.",
  });
  expect(fetchJob).not.toHaveBeenCalled();
  expect(draft.history.get().labels).toEqual([
    "Opened draft",
    "Change draw source",
  ]);
});

it.each(["cyclic", "independent"] as const)(
  "blocks %s win-rule drafts and restores cyclic fitting after restoring classic wins",
  async (source) => {
    const { original, identity, report } = await fixture();
    const { fetchJob } = mockJob(identity.mathHash, () =>
      Response.json(report),
    );
    const draft = createStudioDraft<LinesDraft>(
      decodeLinesDraft({ ...original, source, winRules }),
      decodeLinesDraft,
      "base",
    );
    const fit = fitSession(draft);
    fit.setScope(reelScope);
    await fit.start("test");
    expect(fetchJob).not.toHaveBeenCalled();
    const blocked = fit.state.get();
    expect(blocked.kind === "error" && blocked.message).toMatch(
      /Restore classic line wins/u,
    );

    draft.edit("Restore classic line wins", (value) => ({
      ...value,
      winRules: undefined,
    }));
    if (source === "independent") {
      await fit.start("test");
      expect(fetchJob).not.toHaveBeenCalled();
      const sourceBlocked = fit.state.get();
      expect(sourceBlocked.kind === "error" && sourceBlocked.message).toMatch(
        /switch Draw source/u,
      );
      draft.edit("Change draw source", (value) => ({
        ...value,
        source: "cyclic",
      }));
    }
    await fit.start("test");
    expect(fit.state.get()).toMatchObject({ kind: "report" });
    expect(draft.revision.get().value.reelWeights).toEqual(
      original.reelWeights,
    );
  },
);

it("discards a verified candidate when win rules are applied to the draft", async () => {
  const { original, identity, report } = await fixture();
  mockJob(identity.mathHash, () => Response.json(report));
  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setScope(reelScope);
  await fit.start("test");
  const ready = fit.state.get();
  expect(ready.kind === "report" && ready.preview !== undefined).toBe(true);
  draft.edit("Apply win rules", (value) => ({ ...value, winRules }));
  await fit.apply();
  expect(fit.state.get()).toEqual({ kind: "stale" });
  expect(draft.history.get().labels).toEqual([
    "Opened draft",
    "Apply win rules",
  ]);
  expect(draft.revision.get().value).toEqual({ ...original, winRules });
});

it("excludes reels with arrangement limits but includes reels with only saved weights", () => {
  const row = reelWeightRows(orchardLines, 0).find(
    ({ symbolId }) => symbolId === "seven",
  );
  if (!row) throw Error("Missing Seven frequency.");
  const draft = decodeLinesDraft({
    ...orchardLines,
    reelWeights: [
      { reel: 0, rows: [{ ...row, maxVisible: 1 }] },
      { reel: 1, rows: [{ ...row, weight: 17 }] },
    ],
  });
  const seed = Array<number>(32).fill(0);
  const all = fitSettings(
    draft,
    { kind: "all", awards: false, reels: true },
    seed,
  );
  expect([...new Set(all.counts.map(({ reel }) => reel))]).toEqual([
    1, 2, 3, 4,
  ]);
  expect(() => fitSettings(draft, reelScope, seed)).toThrow(
    /clear arrangement limits in Reels/iu,
  );
  const awardScope = fitSettings(
    draft,
    { kind: "paytable", symbolId: "cherry" },
    seed,
  );
  expect(awardScope.awards.length).toBeGreaterThan(0);
  expect(awardScope.counts).toEqual([]);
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
});

it("serializes ephemeral only when true on optimizer job submissions", async () => {
  const { original, identity, settings, report } = await fixture();
  const { fetchJob } = mockJob(identity.mathHash, () => Response.json(report));
  const authoring = linesAuthoringJson(original);
  const base = {
    id: "d".repeat(32),
    owner: "test",
    authoring,
    mathHash: identity.mathHash,
    targetHash: identity.targetHash,
    settings,
  };

  await runFit(
    base,
    () => true,
    () => {},
  );
  await runFit(
    { ...base, ephemeral: false },
    () => true,
    () => {},
  );
  await runFit(
    { ...base, ephemeral: true },
    () => true,
    () => {},
  );

  const submissions = fetchJob.mock.calls
    .filter(([path]) => path === "/api/generation/jobs")
    .map(([, init]) => {
      if (typeof init.body !== "string") throw new Error("Missing body");
      return JSON.parse(init.body) as Record<string, unknown>;
    });
  expect(submissions).toHaveLength(3);
  expect(submissions[0]).not.toHaveProperty("ephemeral");
  expect(submissions[1]).not.toHaveProperty("ephemeral");
  expect(submissions[2]?.ephemeral).toBe(true);
});

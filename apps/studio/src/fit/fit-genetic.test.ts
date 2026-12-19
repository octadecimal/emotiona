import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveLines, resolveLinesMath } from "../round-contract/resolution";
import { fullLayout } from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "../model/draft";
import { fitIdentity, resolveGeneticCandidate } from "./fit-candidate";
import { fitPresets } from "./fit-ranking";
import { decodeGeneticProgress, decodeGeneticReport } from "./fit-service";
import { fitSession } from "./fit-session";
import {
  defaultGeneticScope,
  defaultTargetStopFor,
  defaultWagerCostBounds,
  fitBlockReason,
  fitGeneticSettings,
  fitTargets,
  geneticBlockReason,
  geneticGeneSupport,
  geneticGeneSupportForResolved,
  geneticPresets,
  gridEffectsUsesRefill,
  priceDiscoveryGeneticScope,
  scopeCanChangeHitRate,
} from "./fit-settings";
import {
  fitHit,
  fitLosses,
  fitRtp,
  geneticScoring,
  priceDiscoveryWeights,
  weightedFitLoss,
} from "./fit-ranking";
import { defaultAnteBetMode, defaultBuyBonusMode } from "../model/wager-modes";
import {
  metricsToHitPct,
  metricsToRtpPct,
} from "../optimize/evolution-timeline";
import {
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
  holdSpinModeId,
  linesAuthoringJson,
} from "../model/lines-draft";
import {
  featureIndependentWeights,
  overrideSection,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

it("defaults Optimize to Genetic (lines-optimizer-v2) in Slice 3 while retaining Lattice (BFS)", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  expect(fit.strategy.get()).toBe("genetic");
  fit.setStrategy("lattice");
  expect(fit.strategy.get()).toBe("lattice");
});

it("exempts active Free Spins scatter from cross-tier order on Orchard Free Spins while preserving non-scatter tiers", () => {
  const original = decodeLinesDraft(orchardFreeSpins);
  const scope = defaultGeneticScope(original);
  expect(scope).toEqual({
    awards: true,
    reelCounts: true,
    baseWeights: false,
    featureWeights: true,
    stripArrangement: false,
    ruleAwards: false,
    gridRefillWeights: false,
    gridCollectWeights: false,
    freeSpinsRules: false,
  });

  const settings = fitGeneticSettings(
    original,
    scope,
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(1),
  );
  // All 18 award cells, 30 base reel counts, and 6 Free Spins weights unlocked!
  expect(settings.awards).toHaveLength(18);
  expect(settings.counts).toHaveLength(30);
  expect(settings.featureWeights?.bounds).toHaveLength(6);
  expect(settings.mirrorFeatureSource).toBe(false);

  // `star` is excluded from cross-tier order pairs, while non-scatter tier pairs (e.g. cherry -> bell) remain intact.
  expect(
    settings.awardOrder.some(
      ([low, high]) => low.symbolId === "star" || high.symbolId === "star",
    ),
  ).toBe(false);
  expect(
    settings.awardOrder.some(
      ([low, high]) =>
        low.symbolId === "cherry" &&
        high.symbolId === "bell" &&
        low.count === 3,
    ),
  ).toBe(true);
});

it("enforces the Gene × Evaluator support matrix and unblocks all MaximumReturnPolicy modes in v2 while keeping v1 Hard-Stop only", () => {
  const cyclic = decodeLinesDraft(orchardLines);
  expect(geneticGeneSupport(cyclic)).toMatchObject({
    awards: true,
    reelCounts: true,
    baseWeights: false,
    featureWeights: false,
    stripArrangement: true,
    ruleAwards: false,
    gridRefillWeights: false,
    gridCollectWeights: false,
    freeSpinsRules: false,
  });

  const indep = decodeLinesDraft({ ...orchardLines, source: "independent" });
  expect(geneticGeneSupport(indep)).toMatchObject({
    awards: true,
    reelCounts: false,
    baseWeights: true,
    featureWeights: false,
    stripArrangement: false,
  });

  const orchard = decodeLinesDraft(orchardFreeSpins);
  expect(geneticGeneSupport(orchard)).toMatchObject({
    awards: true,
    reelCounts: true,
    baseWeights: false,
    featureWeights: true,
    stripArrangement: true,
    freeSpinsRules: true,
  });

  for (const kind of [
    "capped-continuation",
    "natural-limit",
    "pool-exclusion",
  ] as const) {
    const mrp = decodeLinesDraft({
      ...orchardFreeSpins,
      maximumReturnPolicy: { version: 1, kind },
    });
    expect(geneticGeneSupport(mrp).blockedReason).toBeUndefined();
    expect(geneticBlockReason(mrp, defaultGeneticScope(mrp))).toBeUndefined();
    expect(fitBlockReason(mrp)).toMatch(/Hard stop/u);
  }
});

it("verifies full-genome multi-layer candidate hash before enabling Apply and rejects tampering", async () => {
  const original = decodeLinesDraft(orchardFreeSpins);
  const settings = fitGeneticSettings(
    original,
    defaultGeneticScope(original),
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(2),
  );

  // Apply multi-layer edits directly to construct expected mathHash.
  const expectedNext = decodeLinesDraft(
    withFeatureIndependentWeights(
      {
        ...original,
        awards: original.awards.map((award) =>
          award.symbolId === "seven" && award.count === 5
            ? { ...award, multiplier: "5" }
            : award,
        ),
      },
      featureIndependentWeights(original)?.map(([id, w]) =>
        id === "bell" ? ([id, 28] as const) : ([id, w] as const),
      ),
    ),
  );
  const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
    .mathHash;

  const edits = {
    awards: [{ symbolId: "seven", count: 5, amount: "5000000" }],
    counts: [],
    baseWeights: [],
    featureWeights: [{ symbolId: "bell", weight: 28 }],
    stripArrangements: [],
  };

  const resolved = await resolveGeneticCandidate(
    original,
    { snapshotHash: expectedHash, edits },
    settings,
  );
  expect(resolved.awards).toEqual(expectedNext.awards);
  expect(featureIndependentWeights(resolved)).toEqual(
    featureIndependentWeights(expectedNext),
  );

  // Tampered snapshotHash must be rejected.
  await expect(
    resolveGeneticCandidate(
      original,
      { snapshotHash: "0".repeat(64), edits },
      settings,
    ),
  ).rejects.toThrow(/could not be verified/u);
});

it("streams /progress?since=<gen>, retries transient 429/network failures without cancelling, discloses priority divergence, and applies + undoes", async () => {
  const original = decodeLinesDraft(orchardFreeSpins);
  const identity = await fitIdentity(original);

  const expectedNext = decodeLinesDraft(
    withFeatureIndependentWeights(
      {
        ...original,
        awards: original.awards.map((award) =>
          award.symbolId === "seven" && award.count === 5
            ? { ...award, multiplier: "5" }
            : award,
        ),
      },
      featureIndependentWeights(original)?.map(([id, w]) =>
        id === "bell" ? ([id, 28] as const) : ([id, w] as const),
      ),
    ),
  );
  const candidateHash = (await resolveLines(linesAuthoringJson(expectedNext)))
    .mathHash;

  const candidateEdits = {
    awards: [{ symbolId: "seven", count: 5, amount: "5000000" }],
    counts: [],
    baseWeights: [],
    featureWeights: [{ symbolId: "bell", weight: 28 }],
    stripArrangements: [],
  };
  const trainMetrics = {
    rounds: 256,
    hits: 88,
    totalUnits: "245000000",
    distinctPayouts: 16,
  };
  const holdoutMetrics = {
    rounds: 8192,
    hits: 2860,
    totalUnits: "7860000000",
    distinctPayouts: 20,
  };
  const holdoutConfidence = {
    rtpLowPpm: 940_000,
    rtpHighPpm: 980_000,
    rtpSePpm: 10_200,
    hitLowPpm: 338_000,
    hitHighPpm: 360_000,
  };

  const cancel = vi.fn();
  let pollAttempt = 0;
  const progressUrls: string[] = [];

  vi.stubGlobal("fetch", (path: string, request?: RequestInit) => {
    if (path.endsWith("/cancel")) {
      cancel();
      return Promise.resolve(Response.json({}));
    }
    if (path === "/api/generation/jobs") {
      if (typeof request?.body !== "string")
        throw new Error("Expected JSON body");
      const parsed = JSON.parse(request.body) as {
        id: string;
        driver: string;
      };
      expect(parsed.driver).toBe("lines-optimizer-v2");
      return Promise.resolve(
        Response.json({
          id: parsed.id,
          snapshotHash: identity.mathHash,
          seedCount: 3,
          cursor: 0,
          state: "queued",
          failure: null,
        }),
      );
    }
    if (path.includes("/progress")) {
      progressUrls.push(path);
      pollAttempt += 1;
      // Poll 1: transient 429 rate-limit response -> must retry without cancelling!
      if (pollAttempt === 1) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: "job_capacity" } }), {
            status: 429,
          }),
        );
      }
      // Poll 2: transient network error -> must retry without cancelling!
      if (pollAttempt === 2) {
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      const jobId = path.split("/")[4] ?? "";
      // Poll 3: Gen 0 streamed while evolving
      if (pollAttempt === 3) {
        return Promise.resolve(
          Response.json({
            version: 2,
            driver: "lines-optimizer-v2",
            id: jobId,
            state: "running",
            failure: null,
            phase: "evolving",
            snapshotHash: identity.mathHash,
            targetHash: identity.targetHash,
            cursor: 1,
            seedCount: 3,
            since: 0,
            method: "sampled",
            trainingRounds: 256,
            holdoutRounds: 8192,
            totalGenerations: 1,
            generationsCompleted: 0,
            holdoutSteps: 1,
            populationSize: 16,
            totalEvaluated: 16,
            uniqueEvaluated: 16,
            evalsPerSecond: 42,
            baselineTrainingMetrics: trainMetrics,
            rejections: {},
            generations: [
              {
                generation: 0,
                bestSnapshotHash: candidateHash,
                bestLoss: { numerator: "1", denominator: "10" },
                bestLossPpm: 100_000,
                medianLossPpm: 250_000,
                p25LossPpm: 150_000,
                p75LossPpm: 350_000,
                worstLossPpm: 500_000,
                bestMetrics: trainMetrics,
                bestEdits: candidateEdits,
                isBreakthrough: false,
                population: [
                  {
                    snapshotHash: candidateHash,
                    rtpPpm: 957_031,
                    hitPpm: 343_750,
                    lossPpm: 100_000,
                    editCount: 2,
                    distinctPayouts: 16,
                    origin: "seeded",
                  },
                ],
                rejectedCount: 0,
                rejections: {},
                uniqueEvaluated: 16,
                totalEvaluated: 16,
              },
            ],
          }),
        );
      }
      // Poll 4: succeeded after incremental `?since=1`
      return Promise.resolve(
        Response.json({
          version: 2,
          driver: "lines-optimizer-v2",
          id: jobId,
          state: "succeeded",
          failure: null,
          phase: "complete",
          snapshotHash: identity.mathHash,
          targetHash: identity.targetHash,
          cursor: 3,
          seedCount: 3,
          since: 1,
          method: "sampled",
          trainingRounds: 256,
          holdoutRounds: 8192,
          totalGenerations: 1,
          generationsCompleted: 1,
          holdoutSteps: 1,
          populationSize: 16,
          totalEvaluated: 32,
          uniqueEvaluated: 30,
          evalsPerSecond: 48,
          baselineTrainingMetrics: trainMetrics,
          rejections: {},
          generations: [],
        }),
      );
    }
    if (path.endsWith("/result")) {
      return Promise.resolve(
        Response.json({
          version: 2,
          driver: "lines-optimizer-v2",
          snapshotHash: identity.mathHash,
          targetHash: identity.targetHash,
          method: "sampled",
          support: {
            awards: true,
            reelCounts: true,
            baseWeights: false,
            featureWeights: true,
            stripArrangement: true,
          },
          trainingRounds: 256,
          holdoutRounds: 8192,
          totalGenerations: 1,
          generationsCompleted: 1,
          populationSize: 16,
          eligibleEdits: 54,
          priority: fitPresets.rtp.weights,
          totalEvaluated: 32,
          uniqueEvaluated: 30,
          holdoutVerified: true,
          stopReason: "iteration-limit",
          baselineMetrics: holdoutMetrics,
          baselineTrainingMetrics: trainMetrics,
          baselineHoldoutConfidence: holdoutConfidence,
          ranked: [
            {
              snapshotHash: candidateHash,
              genome: {
                awards: [],
                reelCounts: [],
                baseWeights: [],
                featureWeights: [],
                stripArrangements: [],
              },
              edits: candidateEdits,
              editCount: 2,
              firstGeneration: 0,
              origin: "seeded",
              trainingMetrics: trainMetrics,
              holdoutMetrics,
              holdoutConfidence,
              trainingLoss: { numerator: "1", denominator: "10" },
              holdoutLoss: { numerator: "1", denominator: "20" },
            },
          ],
          rejections: {},
          generations: [],
        }),
      );
    }
    return Promise.reject(new Error(`Unexpected path: ${path}`));
  });

  const draft = createStudioDraft(original, decodeLinesDraft, "base");
  const fit = fitSession(draft);
  fit.setStrategy("genetic");
  fit.setGeneticConfig(geneticPresets.quick);

  await fit.start("test", { sampleSeed: Array<number>(32).fill(3) });

  expect(cancel).not.toHaveBeenCalled();
  expect(progressUrls.some((url) => url.endsWith("/progress?since=0"))).toBe(
    true,
  );
  expect(progressUrls.some((url) => url.endsWith("/progress?since=1"))).toBe(
    true,
  );

  const ready = fit.geneticState.get();
  expect(ready.kind).toBe("report");
  if (ready.kind !== "report") throw new Error("Expected genetic report.");
  expect(ready.priorityDiverged).toBe(false);
  expect(ready.preview).toBeDefined();

  // Local re-ranking under a different priority goal discloses divergence.
  fit.setPreset("hit");
  const reranked = fit.geneticState.get();
  expect(reranked.kind === "report" && reranked.priorityDiverged).toBe(true);

  // Apply & Undo preserve exact draft history.
  await fit.apply();
  expect(draft.revision.get().value.awards).toEqual(expectedNext.awards);
  expect(featureIndependentWeights(draft.revision.get().value)).toEqual(
    featureIndependentWeights(expectedNext),
  );
  fit.undo();
  expect(draft.revision.get().value).toBe(original);
});

it("decodes zero-eligible unclassified baseline metrics and unverified holdout reports cleanly", () => {
  const original = decodeLinesDraft(orchardFreeSpins);
  const settings = fitGeneticSettings(
    original,
    defaultGeneticScope(original),
    {
      ...geneticPresets.quick,
      generations: 2,
      populationSize: 4,
      trainingRounds: 32,
      holdoutRounds: 256,
      holdoutTopK: 2,
    },
    fitPresets.rtp.weights,
    Array<number>(32).fill(1),
  );
  const baselineHash = "a".repeat(64);
  const targetHash = "b".repeat(64);
  const cap = BigInt(settings.cap);
  const zeroEligible = {
    rounds: 32,
    hits: 0,
    totalUnits: "0",
    distinctPayouts: 0,
    eligibleRounds: 0,
    unclassified: 32,
  };

  const progress = decodeGeneticProgress(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      id: "job-unclassified",
      state: "running",
      phase: "evolving",
      snapshotHash: baselineHash,
      cursor: 1,
      seedCount: 4,
      since: 0,
      method: "sampled",
      trainingRounds: 32,
      holdoutRounds: 256,
      totalGenerations: 2,
      generationsCompleted: 0,
      holdoutSteps: 1,
      populationSize: 4,
      totalEvaluated: 4,
      uniqueEvaluated: 4,
      baselineTrainingMetrics: zeroEligible,
      rejections: { "incomplete-natural-evidence": 4 },
      generations: [
        {
          generation: 0,
          bestSnapshotHash: baselineHash,
          bestLoss: { numerator: "0", denominator: "1" },
          bestLossPpm: 0,
          medianLossPpm: 0,
          p25LossPpm: 0,
          p75LossPpm: 0,
          worstLossPpm: 0,
          bestEdits: {
            awards: [],
            counts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
          },
          isBreakthrough: false,
          population: [],
          rejectedCount: 4,
          rejections: { "incomplete-natural-evidence": 4 },
          uniqueEvaluated: 4,
          totalEvaluated: 4,
        },
      ],
    },
    { id: "job-unclassified", mathHash: baselineHash, cap },
  );
  expect(progress.baselineTrainingMetrics?.distinctPayouts).toBe(0);
  expect(progress.generations[0]?.bestMetrics).toBeNull();

  const report = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: baselineHash,
      targetHash,
      method: "sampled",
      support: {
        awards: true,
        reelCounts: true,
        baseWeights: false,
        featureWeights: false,
        stripArrangement: true,
      },
      trainingRounds: 32,
      holdoutRounds: 256,
      totalGenerations: 2,
      generationsCompleted: 2,
      populationSize: 4,
      eligibleEdits: 2,
      priority: fitPresets.rtp.weights,
      totalEvaluated: 12,
      uniqueEvaluated: 6,
      holdoutVerified: false,
      stopReason: "iteration-limit",
      baselineMetrics: zeroEligible,
      baselineTrainingMetrics: zeroEligible,
      baselineHoldoutMetrics: {
        rounds: 256,
        hits: 0,
        totalUnits: "0",
        distinctPayouts: 0,
        eligibleRounds: 0,
        unclassified: 256,
      },
      ranked: [],
      rejections: { "incomplete-natural-evidence": 13 },
      generations: [],
    },
    { mathHash: baselineHash, targetHash, settings },
    { cursor: 4, seedCount: 4, failure: null },
  );
  expect(report.holdoutVerified).toBe(false);
  expect(report.ranked).toEqual([]);
  expect(report.baseline?.rounds).toBe(32);
  expect(report.baseline?.distinctPayouts).toBe(0);
  expect(report.baselineHoldout?.unclassified).toBe(256);
});

it("decodes NaturalLimit uncapped totals and scores PoolExclusion strictly over eligibleRounds", () => {
  const nlDraft = decodeLinesDraft({
    ...orchardFreeSpins,
    maximumReturnPolicy: { version: 1, kind: "natural-limit" },
  });
  const settings = fitGeneticSettings(
    nlDraft,
    defaultGeneticScope(nlDraft),
    {
      ...geneticPresets.quick,
      generations: 1,
      populationSize: 4,
      trainingRounds: 32,
      holdoutRounds: 64,
      holdoutTopK: 2,
    },
    fitPresets.rtp.weights,
    Array<number>(32).fill(4),
  );
  const cap = BigInt(settings.cap);
  const uncappedTotal = (cap * 64n + 5_000_000n).toString();
  const baselineHash = "c".repeat(64);
  const targetHash = "d".repeat(64);

  const progress = decodeGeneticProgress(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      id: "job-nl",
      state: "running",
      phase: "evolving",
      snapshotHash: baselineHash,
      cursor: 1,
      seedCount: 3,
      since: 0,
      method: "sampled",
      trainingRounds: 32,
      holdoutRounds: 64,
      totalGenerations: 1,
      generationsCompleted: 0,
      holdoutSteps: 1,
      populationSize: 4,
      totalEvaluated: 4,
      uniqueEvaluated: 4,
      baselineTrainingMetrics: {
        rounds: 32,
        hits: 10,
        totalUnits: (cap * 32n + 2_000_000n).toString(),
        distinctPayouts: 5,
        eligibleRounds: 32,
        overLimit: 2,
        maxPayout: (cap + 2_000_000n).toString(),
      },
      rejections: {},
      generations: [],
    },
    { id: "job-nl", mathHash: baselineHash, cap, allowUncapped: true },
  );
  expect(progress.baselineTrainingMetrics?.overLimit).toBe(2);

  const report = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: baselineHash,
      targetHash,
      method: "sampled",
      maximumReturnPolicy: { version: 1, kind: "natural-limit" },
      trainingRounds: 32,
      holdoutRounds: 64,
      totalGenerations: 1,
      generationsCompleted: 1,
      populationSize: 4,
      eligibleEdits: 2,
      priority: fitPresets.rtp.weights,
      totalEvaluated: 4,
      uniqueEvaluated: 4,
      holdoutVerified: true,
      stopReason: "iteration-limit",
      baselineMetrics: {
        rounds: 64,
        hits: 20,
        totalUnits: uncappedTotal,
        distinctPayouts: 8,
        eligibleRounds: 64,
        overLimit: 3,
        maxPayout: (cap + 5_000_000n).toString(),
      },
      ranked: [],
      rejections: {},
      generations: [],
    },
    { mathHash: baselineHash, targetHash, settings },
    { cursor: 3, seedCount: 3, failure: null },
  );
  expect(report.maximumReturnPolicy?.kind).toBe("natural-limit");
  expect(report.baseline?.overLimit).toBe(3);

  // PoolExclusion metrics score RTP and hit rate strictly over eligibleRounds (handling 0 cleanly).
  const poolMetrics = {
    rounds: 100,
    eligibleRounds: 80,
    excluded: 20,
    hits: 40,
    totalUnits: "80000000",
    distinctPayouts: 5,
  };
  expect(metricsToRtpPct(poolMetrics)).toBeCloseTo(100, 6);
  expect(metricsToHitPct(poolMetrics)).toBeCloseTo(50, 6);
  expect(fitRtp(poolMetrics)).toEqual({ numerator: 1n, denominator: 1n });
  expect(fitHit(poolMetrics)).toEqual({ numerator: 1n, denominator: 2n });

  const allExcluded = {
    rounds: 100,
    eligibleRounds: 0,
    excluded: 100,
    hits: 0,
    totalUnits: "0",
    distinctPayouts: 0,
  };
  expect(metricsToRtpPct(allExcluded)).toBe(0);
  expect(metricsToHitPct(allExcluded)).toBe(0);
  expect(fitRtp(allExcluded)).toEqual({ numerator: 0n, denominator: 1n });
  expect(fitHit(allExcluded)).toEqual({ numerator: 0n, denominator: 1n });
});

it("builds and verifies ruleAwards, gridRefillWeights, gridCollectWeights, and freeSpinsRules candidates with mathHash parity", async () => {
  const waysGridDraft = decodeLinesDraft({
    ...orchardLines,
    maximumReturnPolicy: { version: 1, kind: "pool-exclusion" },
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "scatter-star",
          kind: "scatter",
          direction: "left-to-right",
          minimum: 3,
          priority: 1,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["star"],
          awards: [
            { count: 3, amount: "2000000" },
            { count: 4, amount: "6000000" },
          ],
        },
      ],
    },
    gridEffects: {
      repeat: "cascade",
      limit: 2,
      refill: [
        ["bell", 2],
        ["cherry", 4],
        ["diamond", 2],
        ["lemon", 4],
        ["seven", 2],
        ["star", 2],
      ],
      actions: [
        {
          id: "coin-drop",
          kind: "collect",
          select: { kind: "symbol", id: "star" },
          values: [
            ["1000000", 6],
            ["5000000", 2],
          ],
        },
      ],
    },
  });

  const support = geneticGeneSupport(waysGridDraft);
  expect(support.ruleAwards).toBe(true);
  expect(support.gridRefillWeights).toBe(true);
  expect(support.gridCollectWeights).toBe(true);
  expect(support.freeSpinsRules).toBe(false);

  const scope = {
    ...defaultGeneticScope(waysGridDraft),
    gridCollectWeights: true,
  };
  const settings = fitGeneticSettings(
    waysGridDraft,
    scope,
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(7),
  );
  expect(settings.ruleAwards).toHaveLength(2);
  expect(settings.gridRefillWeights?.bounds.length).toBeGreaterThan(0);
  expect(settings.gridCollectWeights?.[0]?.actionId).toBe("coin-drop");

  const expectedGridNext = decodeLinesDraft({
    ...waysGridDraft,
    winRules: {
      ...waysGridDraft.winRules!,
      rules: waysGridDraft.winRules!.rules.map((rule) =>
        rule.id === "scatter-star"
          ? {
              ...rule,
              awards: rule.awards.map((a) =>
                a.count === 3 ? { ...a, amount: "2500000" } : a,
              ),
            }
          : rule,
      ),
    },
    gridEffects: {
      ...waysGridDraft.gridEffects!,
      refill: waysGridDraft.gridEffects!.refill!.map(([id, w]) =>
        id === "cherry"
          ? ([id, 5] as [string, number])
          : ([id, w] as [string, number]),
      ),
      actions: waysGridDraft.gridEffects!.actions.map((a) =>
        a.id === "coin-drop" && a.kind === "collect"
          ? {
              ...a,
              values: a.values!.map(([amt, w]) =>
                amt === "5000000"
                  ? ([amt, 3] as [string, number])
                  : ([amt, w] as [string, number]),
              ),
            }
          : a,
      ),
    },
  });
  const gridHash = (await resolveLines(linesAuthoringJson(expectedGridNext)))
    .mathHash;

  const resolvedGrid = await resolveGeneticCandidate(
    waysGridDraft,
    {
      snapshotHash: gridHash,
      edits: {
        awards: [],
        counts: [],
        baseWeights: [],
        featureWeights: [],
        stripArrangements: [],
        ruleAwards: [{ ruleId: "scatter-star", count: 3, amount: "2500000" }],
        gridRefillWeights: [{ symbolId: "cherry", weight: 5 }],
        gridCollectWeights: [
          { actionId: "coin-drop", amount: "5000000", weight: 3 },
        ],
      },
    },
    settings,
  );
  expect((await resolveLines(linesAuthoringJson(resolvedGrid))).mathHash).toBe(
    gridHash,
  );

  // Opt-in Free Spins rules
  const fsDraft = decodeLinesDraft(orchardFreeSpins);
  const fsSettings = fitGeneticSettings(
    fsDraft,
    { ...defaultGeneticScope(fsDraft), freeSpinsRules: true },
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(8),
  );
  expect(fsSettings.freeSpinsRules).toBeDefined();

  const expectedFsNext = decodeLinesDraft({
    ...fsDraft,
    freeSpins: {
      ...fsDraft.freeSpins!,
      initialSpins: fsDraft.freeSpins!.initialSpins + 2,
      initialMultiplier: fsDraft.freeSpins!.initialMultiplier + 1,
    },
  });
  const fsHash = (await resolveLines(linesAuthoringJson(expectedFsNext)))
    .mathHash;
  const resolvedFs = await resolveGeneticCandidate(
    fsDraft,
    {
      snapshotHash: fsHash,
      edits: {
        awards: [],
        counts: [],
        baseWeights: [],
        featureWeights: [],
        stripArrangements: [],
        freeSpinsRules: {
          initialSpins: fsDraft.freeSpins!.initialSpins + 2,
          initialMultiplier: fsDraft.freeSpins!.initialMultiplier + 1,
        },
      },
    },
    fsSettings,
  );
  expect(resolvedFs.freeSpins?.initialSpins).toBe(
    fsDraft.freeSpins!.initialSpins + 2,
  );
  expect(resolvedFs.freeSpins?.initialMultiplier).toBe(
    fsDraft.freeSpins!.initialMultiplier + 1,
  );

  // Out-of-bounds Free Spins rule edit must be rejected.
  await expect(
    resolveGeneticCandidate(
      fsDraft,
      {
        snapshotHash: fsHash,
        edits: {
          awards: [],
          counts: [],
          baseWeights: [],
          featureWeights: [],
          stripArrangements: [],
          freeSpinsRules: { initialSpins: 4096 },
        },
      },
      fsSettings,
    ),
  ).rejects.toThrow(/protected Free Spins rule/u);

  // openGeneticScope switches strategy from lattice to genetic and scopes cleanly.
  const studioDraft = createStudioDraft(fsDraft, decodeLinesDraft, "base");
  const session = fitSession(studioDraft);
  session.setStrategy("lattice");
  session.openGeneticScope({
    awards: true,
    reelCounts: false,
    baseWeights: false,
    featureWeights: false,
    stripArrangement: false,
    paytableSymbolId: "cherry",
  });
  expect(session.strategy.get()).toBe("genetic");
  expect(session.geneticScope.get().paytableSymbolId).toBe("cherry");

  // H2: Free Spins multiplier/increment baselines above 16 / 8 stay within emitted bounds.
  const highMultFs = decodeLinesDraft({
    ...fsDraft,
    freeSpins: {
      ...fsDraft.freeSpins!,
      initialMultiplier: 20,
      multiplierIncrement: 10,
    },
  });
  const highMultSettings = fitGeneticSettings(
    highMultFs,
    { ...defaultGeneticScope(highMultFs), freeSpinsRules: true },
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(9),
  );
  expect(highMultSettings.freeSpinsRules?.initialMultiplier.max).toBe(20);
  expect(highMultSettings.freeSpinsRules?.multiplierIncrement.max).toBe(10);

  // M3: Ways-only game with no line rule sets support.awards = false even when draft.awards is non-empty.
  expect(geneticGeneSupport(waysGridDraft).awards).toBe(false);

  // L3: Win-rule award order inversion is rejected by resolveGeneticCandidate.
  await expect(
    resolveGeneticCandidate(
      waysGridDraft,
      {
        snapshotHash: gridHash,
        edits: {
          awards: [],
          counts: [],
          baseWeights: [],
          featureWeights: [],
          stripArrangements: [],
          ruleAwards: [
            { ruleId: "scatter-star", count: 3, amount: "8000000" },
            { ruleId: "scatter-star", count: 4, amount: "2500000" },
          ],
        },
      },
      settings,
    ),
  ).rejects.toThrow(/Win Rule award order/u);
});

it("rejects tampered policy/metrics reports (L1) and decodes extreme NaturalLimit ppm telemetry (L2)", () => {
  const hardStop = decodeLinesDraft(orchardFreeSpins);
  const hsSettings = fitGeneticSettings(
    hardStop,
    defaultGeneticScope(hardStop),
    {
      ...geneticPresets.quick,
      generations: 1,
      populationSize: 4,
      trainingRounds: 32,
      holdoutRounds: 64,
      holdoutTopK: 2,
    },
    fitPresets.rtp.weights,
    Array<number>(32).fill(5),
  );
  const h = "e".repeat(64);
  const t = "f".repeat(64);
  const baseReport = {
    version: 2,
    driver: "lines-optimizer-v2",
    snapshotHash: h,
    targetHash: t,
    method: "sampled",
    trainingRounds: 32,
    holdoutRounds: 64,
    totalGenerations: 1,
    generationsCompleted: 1,
    populationSize: 4,
    eligibleEdits: 2,
    priority: fitPresets.rtp.weights,
    totalEvaluated: 4,
    uniqueEvaluated: 4,
    holdoutVerified: false,
    stopReason: "iteration-limit",
    baselineMetrics: {
      rounds: 32,
      hits: 10,
      totalUnits: "30000000",
      distinctPayouts: 5,
    },
    ranked: [],
    rejections: {},
    generations: [],
  };

  // Hard Stop draft must reject a report claiming natural-limit.
  expect(() =>
    decodeGeneticReport(
      {
        ...baseReport,
        maximumReturnPolicy: { version: 1, kind: "natural-limit" },
      },
      {
        mathHash: h,
        targetHash: t,
        settings: hsSettings,
        expectedPolicyKind: null,
      },
      { cursor: 2, seedCount: 2, failure: null },
    ),
  ).toThrow(/invalid evidence/u);

  // PoolExclusion draft must reject a report with its policy stripped.
  expect(() =>
    decodeGeneticReport(
      baseReport,
      {
        mathHash: h,
        targetHash: t,
        settings: hsSettings,
        expectedPolicyKind: "pool-exclusion",
      },
      { cursor: 2, seedCount: 2, failure: null },
    ),
  ).toThrow(/invalid evidence/u);

  // eligibleRounds: 0 with nonzero totalUnits must be rejected.
  expect(() =>
    decodeGeneticReport(
      {
        ...baseReport,
        baselineMetrics: {
          rounds: 32,
          eligibleRounds: 0,
          excluded: 32,
          hits: 0,
          totalUnits: "1000000",
          distinctPayouts: 0,
        },
      },
      {
        mathHash: h,
        targetHash: t,
        settings: hsSettings,
        expectedPolicyKind: null,
      },
      { cursor: 2, seedCount: 2, failure: null },
    ),
  ).toThrow(/invalid evidence/u);

  // eligibleRounds + unclassified > rounds must be rejected.
  expect(() =>
    decodeGeneticReport(
      {
        ...baseReport,
        baselineMetrics: {
          rounds: 32,
          eligibleRounds: 1,
          unclassified: 32,
          hits: 1,
          totalUnits: "1000000",
          distinctPayouts: 1,
        },
      },
      {
        mathHash: h,
        targetHash: t,
        settings: hsSettings,
        expectedPolicyKind: null,
      },
      { cursor: 2, seedCount: 2, failure: null },
    ),
  ).toThrow(/invalid evidence/u);

  // Total above u128::MAX must be rejected.
  expect(() =>
    decodeGeneticReport(
      {
        ...baseReport,
        maximumReturnPolicy: { version: 1, kind: "natural-limit" },
        baselineMetrics: {
          rounds: 32,
          hits: 1,
          totalUnits: "340282366920938463463374607431768211456",
          distinctPayouts: 1,
        },
      },
      {
        mathHash: h,
        targetHash: t,
        settings: hsSettings,
        expectedPolicyKind: "natural-limit",
      },
      { cursor: 2, seedCount: 2, failure: null },
    ),
  ).toThrow(/invalid evidence/u);

  // L2: NaturalLimit extreme ppm above MAX_SAFE_INTEGER decodes cleanly.
  const extreme = decodeGeneticReport(
    {
      ...baseReport,
      maximumReturnPolicy: { version: 1, kind: "natural-limit" },
      baselineHoldoutConfidence: {
        rtpLowPpm: 1e18,
        rtpHighPpm: 1.8e19,
        rtpSePpm: 1e17,
        hitLowPpm: 100_000,
        hitHighPpm: 500_000,
      },
    },
    {
      mathHash: h,
      targetHash: t,
      settings: hsSettings,
      expectedPolicyKind: "natural-limit",
    },
    { cursor: 2, seedCount: 2, failure: null },
  );
  expect(extreme.baselineHoldoutConfidence?.rtpHighPpm).toBe(1.8e19);
});

it("computes scope- and priority-aware default Until target tolerances and validates deep-confirmed reports", async () => {
  const orchard = decodeLinesDraft(orchardFreeSpins);
  const fullScope = defaultGeneticScope(orchard);
  expect(scopeCanChangeHitRate(orchard, fullScope)).toBe(true);

  const fullDefault = defaultTargetStopFor(
    orchard,
    fullScope,
    fitPresets.rtp.weights,
  );
  expect(fullDefault).toEqual({
    rtpTolerancePpm: 2_000,
    hitTolerancePpm: 5_000,
    confirmRounds: 256_000,
  });

  // Award-only scope cannot change hit rate -> Hit tolerance auto-disabled.
  const awardsOnly = {
    awards: true,
    reelCounts: false,
    baseWeights: false,
    featureWeights: false,
    stripArrangement: false,
  };
  expect(scopeCanChangeHitRate(orchard, awardsOnly)).toBe(false);
  expect(
    defaultTargetStopFor(orchard, awardsOnly, fitPresets.rtp.weights),
  ).toEqual({
    rtpTolerancePpm: 2_000,
    confirmRounds: 256_000,
  });

  // Zeroing RTP weight disables RTP tolerance when hit can still move.
  expect(
    defaultTargetStopFor(orchard, fullScope, {
      rtp: 0,
      hit: 90,
      edits: 5,
      diversity: 5,
    }),
  ).toEqual({
    hitTolerancePpm: 5_000,
    confirmRounds: 256_000,
  });

  // Settings builder forwards targetStop and soft safety-cap maxSeconds.
  const untilSettings = fitGeneticSettings(
    orchard,
    fullScope,
    geneticPresets["until-target"],
    fitPresets.rtp.weights,
    Array<number>(32).fill(5),
  );
  expect(untilSettings.maxSeconds).toBe(900);
  expect(untilSettings.config.preset).toBe("until-target");
  expect(untilSettings.config.generations).toBe(5_000);
  expect(untilSettings.config.targetStop).toEqual({
    rtpTolerancePpm: 2_000,
    hitTolerancePpm: 5_000,
    confirmRounds: 256_000,
  });

  // Decodes target-reached progress + 256,000-round deep-confirmed holdout metrics cleanly.
  const identity = await fitIdentity(orchard);
  const prog = decodeGeneticProgress(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      id: "until1",
      state: "running",
      phase: "evolving",
      snapshotHash: identity.mathHash,
      cursor: 48,
      seedCount: 502,
      since: 0,
      method: "sampled",
      trainingRounds: 512,
      holdoutRounds: 16_384,
      confirmRounds: 256_000,
      untilTarget: true,
      targetStop: {
        rtpTolerancePpm: 1_000,
        hitTolerancePpm: 2_500,
        confirmRounds: 256_000,
      },
      lastConfirmation: {
        checks: 3,
        generation: 47,
        roundsChecked: 64_000,
        rtpPpm: 958_500,
        hitPpm: 351_000,
        passed: false,
        trainingEpoch: 1,
        trainingRounds: 2_048,
      },
      trainingEpoch: 1,
      activeTrainingRounds: 2_048,
      totalGenerations: 500,
      generationsCompleted: 47,
      holdoutSteps: 1,
      populationSize: 24,
      totalEvaluated: 1_152,
      uniqueEvaluated: 980,
      rejections: {},
      generations: [],
    },
    {
      id: "until1",
      mathHash: identity.mathHash,
      cap: BigInt(untilSettings.cap),
    },
  );
  expect(prog.untilTarget).toBe(true);
  expect(prog.confirmRounds).toBe(256_000);
  expect(prog.lastConfirmation?.checks).toBe(3);

  const report = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: identity.mathHash,
      targetHash: identity.targetHash,
      method: "sampled",
      support: {
        awards: true,
        reelCounts: true,
        baseWeights: false,
        featureWeights: true,
        stripArrangement: true,
      },
      trainingRounds: 512,
      holdoutRounds: 16_384,
      confirmRounds: 256_000,
      targetStop: {
        rtpTolerancePpm: 1_000,
        hitTolerancePpm: 2_500,
        confirmRounds: 256_000,
      },
      confirmationChecks: 4,
      trainingEpoch: 1,
      totalGenerations: 500,
      generationsCompleted: 52,
      populationSize: 24,
      eligibleEdits: 54,
      priority: fitPresets.rtp.weights,
      totalEvaluated: 1_248,
      uniqueEvaluated: 1_050,
      holdoutVerified: true,
      stopReason: "target-reached",
      baselineMetrics: {
        rounds: 16_384,
        hits: 5_000,
        totalUnits: String(16_384 * 920_000),
        distinctPayouts: 12,
      },
      ranked: [
        {
          snapshotHash: "b".repeat(64),
          genome: {
            awards: [],
            reelCounts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
          },
          edits: {
            awards: [],
            counts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
          },
          editCount: 2,
          firstGeneration: 52,
          origin: "mutation",
          trainingMetrics: {
            rounds: 2_048,
            hits: 716,
            totalUnits: String(2_048 * 960_200),
            distinctPayouts: 16,
          },
          holdoutMetrics: {
            rounds: 256_000,
            hits: 89_600,
            totalUnits: String(256_000 * 960_400),
            distinctPayouts: 24,
          },
          holdoutConfidence: {
            rtpLowPpm: 955_000,
            rtpHighPpm: 965_800,
            rtpSePpm: 2_750,
            hitLowPpm: 348_000,
            hitHighPpm: 352_000,
          },
          trainingLoss: { numerator: "1", denominator: "100" },
          holdoutLoss: { numerator: "1", denominator: "120" },
        },
      ],
      rejections: {},
      generations: [],
    },
    {
      mathHash: identity.mathHash,
      targetHash: identity.targetHash,
      settings: untilSettings,
      expectedPolicyKind: null,
    },
    { cursor: 54, seedCount: 502, failure: null },
  );
  expect(report.stopReason).toBe("target-reached");
  expect(report.ranked[0]?.holdoutMetrics?.rounds).toBe(256_000);
});

it("recognizes v8 gene support, omits gridRefillWeights when repeat is none without mystery/refill, and serializes inheritedFromBase", async () => {
  const classicRules = {
    between: "sum",
    stack: "highest",
    rules: [
      {
        id: "lines",
        kind: "line",
        direction: "left-to-right",
        minimum: 3,
        priority: 10,
        exclusive: false,
        overlap: true,
        within: "highest-per-path",
        symbols: [],
        awards: [],
      },
    ],
    wilds: [],
    multipliers: [],
  };

  // 1. v8 Pocket Free Spins (independent base + independent additive feature)
  const pocketV8 = resolveLinesMath(
    JSON.stringify({
      version: 1,
      evaluatorVersion: 8,
      streamVersion: 1,
      id: "pocket-v8",
      modeId: "base",
      dimensions: { reels: 5, rows: 3 },
      winRules: classicRules,
      modes: [
        {
          id: "base",
          symbols: ["A", "B", "S"],
          independentWeights: [
            ["A", 2],
            ["B", 4],
            ["S", 2],
          ],
          lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
          awards: [
            { symbolId: "A", count: 3, amount: ["2"], quantize: "exact" },
            { symbolId: "B", count: 3, amount: ["1"], quantize: "exact" },
          ],
        },
        {
          id: "free-spins",
          parent: "base",
          independentWeights: [
            ["A", 4],
            ["B", 2],
            ["S", 2],
          ],
        },
      ],
      features: [
        {
          modeId: "free-spins",
          priority: 10,
          trigger: {
            symbolId: "S",
            from: ["base"],
            entryThreshold: 4,
            timing: "initial",
          },
          behavior: {
            kind: "additive",
            initialSpins: 5,
            retriggerThreshold: 5,
            retriggerSpins: 3,
            multiplier: {
              initial: 2,
              increment: 0,
              stepOn: "spin",
              resetPerSpin: false,
              multiplyCoins: false,
            },
          },
        },
      ],
    }),
  );
  expect(geneticGeneSupportForResolved(pocketV8)).toMatchObject({
    awards: true,
    reelCounts: false,
    baseWeights: true,
    featureWeights: true,
    stripArrangement: false,
    ruleAwards: false,
    gridRefillWeights: false,
    gridCollectWeights: false,
    freeSpinsRules: true,
  });

  // 2. v8 Grid Effects with repeat: "none" and NO mystery/refill strictly omits gridRefillWeights
  const repeatNoneCollect = resolveLinesMath(
    JSON.stringify({
      version: 1,
      evaluatorVersion: 8,
      streamVersion: 1,
      id: "none-collect-v8",
      modeId: "base",
      dimensions: { reels: 5, rows: 3 },
      winRules: classicRules,
      gridEffects: {
        repeat: "none",
        limit: 0,
        actions: [
          {
            id: "coin",
            kind: "collect",
            select: { kind: "symbol", id: "C" },
            values: [
              ["2000000", 1],
              ["5000000", 3],
            ],
          },
        ],
      },
      modes: [
        {
          id: "base",
          symbols: ["A", "B", "C"],
          strips: [
            ["A", "B", "C"],
            ["B", "A", "C"],
            ["C", "A", "B"],
            ["A", "C", "B"],
            ["B", "C", "A"],
          ],
          lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
          awards: [
            { symbolId: "A", count: 3, amount: ["1"], quantize: "exact" },
          ],
        },
      ],
    }),
  );
  expect(geneticGeneSupportForResolved(repeatNoneCollect)).toMatchObject({
    awards: true,
    reelCounts: true,
    stripArrangement: true,
    gridRefillWeights: false,
    gridCollectWeights: true,
    freeSpinsRules: false,
  });
  expect(
    gridEffectsUsesRefill({
      repeat: "none",
      refill: [["A", 1]],
      actions: [{ kind: "hold" }],
    }),
  ).toBe(false);
  expect(
    gridEffectsUsesRefill({
      repeat: "none",
      refill: [["A", 1]],
      actions: [{ kind: "mystery" }],
    }),
  ).toBe(true);

  // 3. v8 Hold & Spin (Reset feature only -> freeSpinsRules: false, featureWeights: false)
  const holdSpinV8 = resolveLinesMath(
    JSON.stringify({
      version: 1,
      evaluatorVersion: 8,
      streamVersion: 1,
      id: "hold-spin-v8",
      modeId: "base",
      dimensions: { reels: 5, rows: 3 },
      winRules: classicRules,
      modes: [
        {
          id: "base",
          symbols: ["A", "B", "C"],
          strips: [
            ["A", "B", "C"],
            ["B", "A", "C"],
            ["C", "A", "B"],
            ["A", "C", "B"],
            ["B", "C", "A"],
          ],
          lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
          awards: [
            { symbolId: "A", count: 3, amount: ["1"], quantize: "exact" },
          ],
        },
        {
          id: "hold-spin",
          parent: "base",
          independentWeights: [
            ["A", 4],
            ["B", 4],
            ["C", 2],
          ],
          gridEffects: {
            repeat: "none",
            limit: 0,
            actions: [
              {
                id: "lock-c",
                kind: "lock",
                select: { kind: "symbol", id: "C" },
                values: [["1000000", 1]],
                scope: "feature",
              },
            ],
          },
        },
      ],
      features: [
        {
          modeId: "hold-spin",
          priority: 10,
          trigger: {
            symbolId: "C",
            from: ["base"],
            entryThreshold: 3,
            timing: "initial",
          },
          behavior: {
            kind: "reset",
            initialSpins: 3,
            carryTriggerHolds: true,
            multiplier: {
              initial: 1,
              increment: 0,
              stepOn: "spin",
              resetPerSpin: false,
              multiplyCoins: false,
            },
          },
        },
      ],
    }),
  );
  expect(geneticGeneSupportForResolved(holdSpinV8)).toMatchObject({
    awards: true,
    reelCounts: true,
    baseWeights: false,
    featureWeights: false,
    stripArrangement: true,
    freeSpinsRules: false,
  });

  // 4. fitGeneticSettings serializes inheritedFromBase cleanly (both derived and explicit)
  const orchard = decodeLinesDraft(orchardFreeSpins);
  const derivedSettings = fitGeneticSettings(
    orchard,
    defaultGeneticScope(orchard),
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(7),
  );
  expect(derivedSettings.inheritedFromBase).toEqual({
    "free-spins": {
      source: false,
      awards: true,
      lines: true,
      winRules: true,
      gridEffects: true,
    },
  });

  const explicitSettings = fitGeneticSettings(
    orchard,
    defaultGeneticScope(orchard),
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(7),
    {
      inheritedFromBase: {
        "free-spins": {
          source: false,
          awards: false,
          lines: true,
          winRules: true,
          gridEffects: false,
        },
      },
    },
  );
  expect(explicitSettings.inheritedFromBase).toEqual({
    "free-spins": {
      source: false,
      awards: false,
      lines: true,
      winRules: true,
      gridEffects: false,
    },
  });

  // 5. decodeGeneticReport accepts v8 ranges (initialSpins <= 16_384, 6-reel counts, count <= 64 ruleAwards)
  const identity = await fitIdentity(orchard);
  const v8Decoded = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: identity.mathHash,
      targetHash: identity.targetHash,
      method: "sampled",
      support: {
        awards: true,
        reelCounts: true,
        baseWeights: false,
        featureWeights: true,
        stripArrangement: true,
        ruleAwards: true,
        freeSpinsRules: true,
      },
      trainingRounds: 256,
      holdoutRounds: 8_192,
      totalGenerations: 16,
      generationsCompleted: 16,
      populationSize: 16,
      eligibleEdits: 24,
      priority: fitPresets.rtp.weights,
      totalEvaluated: 256,
      uniqueEvaluated: 200,
      holdoutVerified: true,
      stopReason: "iteration-limit",
      baselineMetrics: {
        rounds: 8_192,
        hits: 2_500,
        totalUnits: String(8_192 * 940_000),
        distinctPayouts: 12,
      },
      ranked: [
        {
          snapshotHash: "c".repeat(64),
          genome: {
            awards: [],
            reelCounts: [
              [2, 2],
              [2, 2],
              [2, 2],
              [2, 2],
              [2, 2],
              [2, 2],
            ],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
            ruleAwards: ["1000000"],
            freeSpinsRules: { initialSpins: 16_384, retriggerSpins: 8_192 },
          },
          edits: {
            awards: [{ symbolId: "bell", count: 6, amount: "4000000" }],
            counts: [{ reel: 5, symbolId: "bell", count: 2 }],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [
              { reel: 5, patch: { length: 8, stops: [[0, "bell"]] } },
            ],
            ruleAwards: [{ ruleId: "cluster", count: 24, amount: "5000000" }],
            freeSpinsRules: { initialSpins: 16_384, retriggerSpins: 8_192 },
          },
          editCount: 4,
          firstGeneration: 2,
          origin: "mutation",
          trainingMetrics: {
            rounds: 256,
            hits: 80,
            totalUnits: String(256 * 960_000),
            distinctPayouts: 12,
          },
          holdoutMetrics: {
            rounds: 8_192,
            hits: 2_600,
            totalUnits: String(8_192 * 960_000),
            distinctPayouts: 14,
          },
          trainingLoss: { numerator: "1", denominator: "50" },
          holdoutLoss: { numerator: "1", denominator: "60" },
        },
      ],
      rejections: {},
      generations: [],
    },
    {
      mathHash: identity.mathHash,
      targetHash: identity.targetHash,
      settings: derivedSettings,
      expectedPolicyKind: null,
    },
    { cursor: 18, seedCount: 18, failure: null },
  );
  expect(v8Decoded.ranked[0]?.edits.freeSpinsRules?.initialSpins).toBe(16_384);
  expect(v8Decoded.ranked[0]?.edits.counts[0]?.reel).toBe(5);
  expect(v8Decoded.ranked[0]?.edits.ruleAwards?.[0]?.count).toBe(24);

  // 6. Byte-for-byte Rust snapshot_for(&genome) <-> Studio resolveLines mathHash parity
  //    when an evolved v8 featureWeights override matches base and gets canonically elided.
  const evolvedPocketV8 = JSON.stringify({
    version: 1,
    evaluatorVersion: 8,
    streamVersion: 1,
    id: "pocket-free-spins-v8",
    modeId: "base",
    dimensions: { reels: 5, rows: 3 },
    winRules: classicRules,
    modes: [
      {
        id: "base",
        symbols: ["A", "B", "S"],
        independentWeights: [
          ["A", 2],
          ["B", 4],
          ["S", 2],
        ],
        lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
        awards: [
          { symbolId: "A", count: 3, amount: ["3"], quantize: "exact" },
          { symbolId: "A", count: 4, amount: ["4"], quantize: "exact" },
          { symbolId: "A", count: 5, amount: ["8"], quantize: "exact" },
          { symbolId: "B", count: 3, amount: ["1"], quantize: "exact" },
          { symbolId: "B", count: 5, amount: ["3"], quantize: "exact" },
        ],
      },
      {
        id: "free-spins",
        parent: "base",
        independentWeights: [
          ["A", 2],
          ["B", 4],
          ["S", 2],
        ],
      },
    ],
    features: [
      {
        modeId: "free-spins",
        priority: 10,
        trigger: {
          symbolId: "S",
          from: ["base"],
          entryThreshold: 4,
          timing: "initial",
        },
        behavior: {
          kind: "additive",
          initialSpins: 5,
          retriggerThreshold: 5,
          retriggerSpins: 3,
          multiplier: {
            initial: 2,
            increment: 0,
            stepOn: "spin",
            resetPerSpin: false,
            multiplyCoins: false,
          },
        },
      },
    ],
  });
  const resolvedEvolvedV8 = await resolveLines(evolvedPocketV8);
  expect(resolvedEvolvedV8.mathHash).toBe(
    "7142734bba3799eb73ecd842661b6640f0148f05eee64872ace3610d8fe811ca",
  );
});

it("emits modeId-keyed per-mode genes, applies Hold & Spin and overridden Free Spins candidates with exact mathHash parity, and updates Hold & Spin copy", async () => {
  const base = decodeLinesDraft(orchardLines);
  const withBoth = decodeLinesDraft({
    ...base,
    winRules: { ...classicWinRules, layout: fullLayout },
    autoFreeSpinsWinRules: true,
    freeSpins: {
      modeId: "free-spins",
      priority: 100,
      symbolId: "star",
      entryThreshold: 3,
      initialSpins: 5,
      retriggerThreshold: 3,
      retriggerSpins: 3,
      initialMultiplier: 2,
      multiplierIncrement: 1,
    },
    holdSpin: {
      modeId: holdSpinModeId,
      priority: 50,
      symbolId: "bell",
      entryThreshold: 3,
      initialSpins: 3,
      carryTriggerHolds: true,
      fullGridBonus: "20000000",
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      [holdSpinModeId]: {
        gridEffects: defaultHoldSpinGridEffects("bell"),
      },
    },
  });

  // Override Free Spins paytable ONLY (reels remain inherited from base!)
  const draft = decodeLinesDraft(
    overrideSection(withBoth, "free-spins", "paytable"),
  );

  // Slice 8 #1: updated copy mentions Genetic optimization & Hold & Spin (not only Free Spins override).
  const distBlock = fitBlockReason(draft, {
    kind: "distribution",
    feature: false,
    symbolId: "cherry",
  });
  expect(distBlock).toMatch(/Genetic optimization/i);
  expect(distBlock).toMatch(/Hold & Spin/i);

  // Per-mode gene support exposes ONLY overridden sections + feature-specific rules.
  const support = geneticGeneSupport(draft);
  expect(support.modes["free-spins"]).toEqual({
    awards: true,
    reelCounts: false,
    weights: false,
    stripArrangement: false,
    gridRefillWeights: false,
    gridCoinWeights: false,
    freeSpinsRules: true,
    holdSpinRules: false,
  });
  expect(support.modes[holdSpinModeId]).toEqual({
    awards: false,
    reelCounts: false,
    weights: false,
    stripArrangement: false,
    gridRefillWeights: false,
    gridCoinWeights: true,
    freeSpinsRules: false,
    holdSpinRules: true,
  });

  // Resolved support mirrors Rust GeneSupport::for_snapshot (including modes map).
  const resolvedSupport = geneticGeneSupportForResolved(
    resolveLinesMath(linesAuthoringJson(draft)),
  );
  expect(resolvedSupport.modes["free-spins"]?.freeSpinsRules).toBe(true);
  expect(resolvedSupport.modes[holdSpinModeId]).toMatchObject({
    gridCoinWeights: true,
    holdSpinRules: true,
  });

  // Enable Hold & Spin rules alongside default per-mode genes (FS awards + Hold & Spin lock coin weights).
  const baseDefault = defaultGeneticScope(draft);
  const scope = {
    ...baseDefault,
    modeScopes: {
      ...baseDefault.modeScopes,
      [holdSpinModeId]: {
        ...baseDefault.modeScopes?.[holdSpinModeId],
        holdSpinRules: true,
      },
    },
  };
  expect(scopeCanChangeHitRate(draft, scope)).toBe(true);
  expect(geneticBlockReason(draft, scope)).toBeUndefined();

  const settings = fitGeneticSettings(
    draft,
    scope,
    geneticPresets.quick,
    fitPresets.rtp.weights,
    Array<number>(32).fill(9),
  );
  expect(settings.modeGenes?.["free-spins"]?.awards?.length).toBeGreaterThan(0);
  expect(settings.modeGenes?.["free-spins"]?.counts).toBeUndefined();
  expect(settings.modeGenes?.["free-spins"]?.gridRefillWeights).toBeUndefined();
  expect(
    settings.modeGenes?.[holdSpinModeId]?.gridCoinWeights?.[0]?.actionId,
  ).toBe("lock-coins");
  expect(
    settings.modeGenes?.[holdSpinModeId]?.holdSpinRules?.initialSpins,
  ).toEqual({ min: 2, max: 6 });
  expect(
    settings.modeGenes?.[holdSpinModeId]?.holdSpinRules?.fullGridBonus,
  ).toBeDefined();

  // Build expected candidate draft with per-mode edits (overridden FS award + Hold & Spin lock coin weight + Hold & Spin rules)
  const fsAwards = settings.modeGenes!["free-spins"]!.awards!;
  const fsAwardSpec = fsAwards[fsAwards.length - 1]!;
  const fsNextAmount = fsAwardSpec.max;
  const hsCoinSpec = settings.modeGenes![holdSpinModeId]!.gridCoinWeights![0]!;
  const hsBonusSpec =
    settings.modeGenes![holdSpinModeId]!.holdSpinRules!.fullGridBonus!;

  const expectedDraft = decodeLinesDraft({
    ...draft,
    holdSpin: {
      ...draft.holdSpin!,
      initialSpins: 4,
      fullGridBonus: hsBonusSpec.min,
    },
    modeOverrides: {
      ...draft.modeOverrides,
      "free-spins": {
        ...draft.modeOverrides!["free-spins"],
        paytable: {
          ...draft.modeOverrides!["free-spins"]!.paytable!,
          awards: draft.modeOverrides!["free-spins"]!.paytable!.awards.map(
            (award) =>
              award.symbolId === fsAwardSpec.symbolId &&
              award.count === fsAwardSpec.count
                ? {
                    ...award,
                    multiplier: (
                      Number(BigInt(fsNextAmount)) / 1_000_000
                    ).toString(),
                  }
                : award,
          ),
        },
      },
      [holdSpinModeId]: {
        ...draft.modeOverrides![holdSpinModeId],
        gridEffects: {
          ...draft.modeOverrides![holdSpinModeId]!.gridEffects!,
          actions: draft.modeOverrides![
            holdSpinModeId
          ]!.gridEffects!.actions.map((action) =>
            action.id === hsCoinSpec.actionId && action.kind === "lock"
              ? {
                  ...action,
                  values: hsCoinSpec.baseline.map(([amt, w]) =>
                    amt === hsCoinSpec.bounds[0]!.amount
                      ? ([amt, hsCoinSpec.bounds[0]!.max] as [string, number])
                      : ([amt, w] as [string, number]),
                  ),
                }
              : action,
          ),
        },
      },
    },
  });
  const expectedHash = (await resolveLines(linesAuthoringJson(expectedDraft)))
    .mathHash;

  const applied = await resolveGeneticCandidate(
    draft,
    {
      snapshotHash: expectedHash,
      edits: {
        awards: [],
        counts: [],
        baseWeights: [],
        featureWeights: [],
        stripArrangements: [],
        modes: {
          "free-spins": {
            awards: [
              {
                symbolId: fsAwardSpec.symbolId,
                count: fsAwardSpec.count,
                amount: fsNextAmount,
              },
            ],
          },
          [holdSpinModeId]: {
            gridCoinWeights: [
              {
                actionId: hsCoinSpec.actionId,
                amount: hsCoinSpec.bounds[0]!.amount,
                weight: hsCoinSpec.bounds[0]!.max,
              },
            ],
            holdSpinRules: {
              initialSpins: 4,
              fullGridBonus: hsBonusSpec.min,
            },
          },
        },
      },
    },
    settings,
  );
  expect(applied.holdSpin?.initialSpins).toBe(4);
  expect(applied.holdSpin?.fullGridBonus).toBe(hsBonusSpec.min);
  expect((await resolveLines(linesAuthoringJson(applied))).mathHash).toBe(
    expectedHash,
  );

  // Decode wire report containing per-mode edits.modes and genome.modes cleanly.
  const identity = await fitIdentity(draft);
  const decoded = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: identity.mathHash,
      targetHash: identity.targetHash,
      method: "sampled",
      support: {
        awards: true,
        reelCounts: true,
        baseWeights: false,
        featureWeights: false,
        stripArrangement: true,
        freeSpinsRules: true,
        modes: {
          "free-spins": { awards: true, freeSpinsRules: true },
          [holdSpinModeId]: { gridCoinWeights: true, holdSpinRules: true },
        },
      },
      trainingRounds: 256,
      holdoutRounds: 8_192,
      totalGenerations: 16,
      generationsCompleted: 16,
      populationSize: 16,
      eligibleEdits: 32,
      priority: fitPresets.rtp.weights,
      totalEvaluated: 256,
      uniqueEvaluated: 200,
      holdoutVerified: true,
      stopReason: "iteration-limit",
      baselineMetrics: {
        rounds: 8_192,
        hits: 2_500,
        totalUnits: String(8_192 * 940_000),
        distinctPayouts: 12,
      },
      ranked: [
        {
          snapshotHash: expectedHash,
          genome: {
            awards: [],
            reelCounts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
            modes: {
              "free-spins": { awards: [fsNextAmount] },
              [holdSpinModeId]: {
                gridCoinWeights: [[hsCoinSpec.bounds[0]!.max, 2, 1]],
                holdSpinRules: {
                  initialSpins: 4,
                  fullGridBonus: hsBonusSpec.min,
                },
              },
            },
          },
          edits: {
            awards: [],
            counts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
            modes: {
              "free-spins": {
                awards: [
                  {
                    symbolId: fsAwardSpec.symbolId,
                    count: fsAwardSpec.count,
                    amount: fsNextAmount,
                  },
                ],
              },
              [holdSpinModeId]: {
                gridCoinWeights: [
                  {
                    actionId: hsCoinSpec.actionId,
                    amount: hsCoinSpec.bounds[0]!.amount,
                    weight: hsCoinSpec.bounds[0]!.max,
                  },
                ],
                holdSpinRules: {
                  initialSpins: 4,
                  fullGridBonus: hsBonusSpec.min,
                },
              },
            },
          },
          editCount: 4,
          firstGeneration: 2,
          origin: "mutation",
          trainingMetrics: {
            rounds: 256,
            hits: 80,
            totalUnits: String(256 * 960_000),
            distinctPayouts: 12,
          },
          holdoutMetrics: {
            rounds: 8_192,
            hits: 2_560,
            totalUnits: String(8_192 * 960_000),
            distinctPayouts: 14,
          },
          trainingLoss: { numerator: "1", denominator: "100" },
          holdoutLoss: { numerator: "1", denominator: "100" },
        },
      ],
      rejections: {},
      generations: [],
    },
    {
      mathHash: identity.mathHash,
      targetHash: identity.targetHash,
      settings,
    },
    { cursor: 17, seedCount: 17, failure: null },
  );
  expect(
    decoded.ranked[0]?.edits.modes?.[holdSpinModeId]?.holdSpinRules
      ?.initialSpins,
  ).toBe(4);
  expect(
    decoded.ranked[0]?.genome.modes?.[holdSpinModeId]?.gridCoinWeights,
  ).toEqual([[hsCoinSpec.bounds[0]!.max, 2, 1]]);
});

it("blocks v1 Lattice BFS on alternate wager modes and wires wager-aware RTP, dual-denominator loss, Price discovery preset, and wagerCost decoding", async () => {
  const ante = defaultAnteBetMode();
  const buyFs = defaultBuyBonusMode("free-spins");
  const buyDraft = decodeLinesDraft({
    ...orchardFreeSpins,
    holdSpin: {
      modeId: holdSpinModeId,
      priority: 50,
      symbolId: "bell",
      entryThreshold: 3,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      ...orchardFreeSpins.modeOverrides,
      [holdSpinModeId]: {
        gridEffects: defaultHoldSpinGridEffects("bell"),
      },
    },
    wagerModes: [ante, buyFs],
    activeWagerModeId: buyFs.id,
  });

  // v1 Lattice BFS is blocked cleanly on alternate wager modes
  expect(fitBlockReason(buyDraft)).toMatch(/lines-optimizer-v2/u);

  // Gene support for Buy Free Spins scopes modes to ONLY "free-spins" (pruning Hold & Spin),
  // excludes base reel counts because Free Spins overrides reels, and sets wagerCost: true.
  const buySupport = geneticGeneSupport(buyDraft);
  expect(buySupport.wagerCost).toBe(true);
  expect(Object.keys(buySupport.modes)).toEqual(["free-spins"]);
  expect(buySupport.reelCounts).toBe(false);
  expect(buySupport.awards).toBe(true); // Free Spins inherits paytable

  // Price discovery only preset locks all mechanic genes and uses { rtp: 100, hit: 0, edits: 0, diversity: 0 }
  const studioDraft = createStudioDraft(buyDraft, decodeLinesDraft, "base");
  const session = fitSession(studioDraft);
  session.applyPriceDiscoveryPreset();
  expect(session.priority.get().weights).toEqual(priceDiscoveryWeights);
  expect(session.priority.get().weights).toEqual({
    rtp: 100,
    hit: 0,
    edits: 0,
    diversity: 0,
  });
  const priceScope = session.geneticScope.get();
  expect(priceScope.wagerCost).toBe(true);
  expect(priceScope.awards).toBe(false);
  expect(priceScope.featureWeights).toBe(false);
  expect(geneticBlockReason(buyDraft, priceScope)).toBeUndefined();

  // Dual-denominator exact RTP & weightedFitLoss at 100× wager:
  // 100 rounds at 100× wager (100_000_000), totalUnits = 9_100_000_000 -> RTP = 91% (not 9100%!)
  // hits = 40 / 100 -> hit rate = 40% (independent of 100× wager!)
  const m100x = {
    rounds: 100,
    hits: 40,
    totalUnits: "9100000000",
    distinctPayouts: 16,
    wager: "100000000",
  };
  expect(fitRtp(m100x)).toEqual({ numerator: 91n, denominator: 100n });
  expect(fitHit(m100x)).toEqual({ numerator: 2n, denominator: 5n });
  expect(metricsToRtpPct(m100x)).toBeCloseTo(91.0, 6);

  // Decode genetic report with wagerCost edits & metrics.wager
  const bounds = defaultWagerCostBounds(buyDraft)!;
  const settings = fitGeneticSettings(
    buyDraft,
    priceDiscoveryGeneticScope(buyDraft, bounds),
    geneticPresets.quick,
    priceDiscoveryWeights,
    Array<number>(32).fill(4),
  );
  expect(settings.wagerCost).toEqual(bounds);
  expect(Object.keys(settings.inheritedFromBase ?? {})).toEqual(["free-spins"]);

  const identity = await fitIdentity(buyDraft);
  const capPerRound = BigInt(settings.cap);
  const sampleAvg = capPerRound > 10_000_000n ? capPerRound / 2n : capPerRound;
  const decoded = decodeGeneticReport(
    {
      version: 2,
      driver: "lines-optimizer-v2",
      snapshotHash: identity.mathHash,
      targetHash: identity.targetHash,
      method: "sampled",
      trainingRounds: 256,
      holdoutRounds: 8_192,
      totalGenerations: 16,
      generationsCompleted: 16,
      populationSize: 16,
      eligibleEdits: 1,
      priority: priceDiscoveryWeights,
      totalEvaluated: 64,
      uniqueEvaluated: 32,
      holdoutVerified: true,
      stopReason: "iteration-limit",
      baselineMetrics: {
        rounds: 8_192,
        hits: 8_192,
        totalUnits: String(8_192n * sampleAvg),
        distinctPayouts: 16,
        wager: "100000000",
      },
      ranked: [
        {
          snapshotHash: "b".repeat(64),
          genome: {
            awards: [],
            reelCounts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
            wagerCost: "95000000",
          },
          edits: {
            awards: [],
            counts: [],
            baseWeights: [],
            featureWeights: [],
            stripArrangements: [],
            wagerCost: "95000000",
          },
          editCount: 1,
          firstGeneration: 1,
          origin: "mutation",
          trainingMetrics: {
            rounds: 256,
            hits: 256,
            totalUnits: String(256n * sampleAvg),
            distinctPayouts: 16,
            wager: "95000000",
          },
          holdoutMetrics: {
            rounds: 8_192,
            hits: 8_192,
            totalUnits: String(8_192n * sampleAvg),
            distinctPayouts: 16,
            wager: "95000000",
          },
          trainingLoss: { numerator: "0", denominator: "1" },
          holdoutLoss: { numerator: "0", denominator: "1" },
        },
      ],
      rejections: {},
      generations: [],
    },
    {
      mathHash: identity.mathHash,
      targetHash: identity.targetHash,
      settings,
    },
    { cursor: 17, seedCount: 17, failure: null },
  );
  expect(decoded.ranked[0]?.edits.wagerCost).toBe("95000000");
  expect(decoded.ranked[0]?.genome.wagerCost).toBe("95000000");
  expect(decoded.ranked[0]?.holdoutMetrics?.wager).toBe("95000000");
  const scoring = geneticScoring(buyDraft, decoded);
  const losses = fitLosses(decoded.ranked[0]!.holdoutMetrics!, 1, scoring);
  expect(weightedFitLoss(losses, priceDiscoveryWeights)).not.toBeNull();
});

it("normalizes fitTargets and fitGeneticSettings targetRtp by wager when wagerTargets is present", () => {
  const buy = defaultBuyBonusMode("free-spins", "Buy Free Spins");
  const cap = 5_000_000_000n;
  const buyDraft = decodeLinesDraft({
    ...orchardFreeSpins,
    wagerModes: [buy],
    activeWagerModeId: buy.id,
    wagerTargets: {
      [buy.id]: {
        cap,
        zero: {
          share: { kind: "locked", value: { numerator: 0n, denominator: 1n } },
        },
        ranges: [
          {
            lower: 1n,
            upper: cap,
            share: {
              kind: "flexible",
              value: { numerator: 1n, denominator: 1n },
            },
            exacts: [
              {
                payout: 96_000_000n,
                share: {
                  kind: "locked",
                  value: { numerator: 1n, denominator: 1n },
                },
              },
            ],
            remainder: {
              share: {
                kind: "flexible",
                value: { numerator: 0n, denominator: 1n },
              },
            },
          },
        ],
      },
    },
  });

  const targets = fitTargets(buyDraft);
  expect(targets.wager).toBe(100_000_000n);
  expect(targets.rtp).toEqual({ numerator: 24n, denominator: 25n });

  const settings = fitGeneticSettings(
    buyDraft,
    priceDiscoveryGeneticScope(buyDraft),
    geneticPresets.quick,
    priceDiscoveryWeights,
    Array<number>(32).fill(4),
  );
  expect(settings.targetRtp).toBe("960000");
});

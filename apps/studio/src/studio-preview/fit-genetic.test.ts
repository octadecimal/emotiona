import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import { fitIdentity, resolveGeneticCandidate } from "./fit-candidate";
import { fitPresets } from "./fit-ranking";
import { decodeGeneticProgress, decodeGeneticReport } from "./fit-service";
import { fitSession } from "./fit-session";
import {
  defaultGeneticScope,
  fitGeneticSettings,
  geneticBlockReason,
  geneticGeneSupport,
  geneticPresets,
} from "./fit-settings";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { orchardFreeSpins } from "./orchard-free-spins";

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

it("enforces the Gene × Evaluator support matrix and MaximumReturnPolicy block", () => {
  const cyclic = decodeLinesDraft(orchardLines);
  expect(geneticGeneSupport(cyclic)).toMatchObject({
    awards: true,
    reelCounts: true,
    baseWeights: false,
    featureWeights: false,
    stripArrangement: true,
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
  });

  const mrp = decodeLinesDraft({
    ...orchardFreeSpins,
    maximumReturnPolicy: { version: 1, kind: "natural-limit" },
  });
  expect(geneticGeneSupport(mrp).blockedReason).toMatch(/Hard stop/u);
  expect(geneticBlockReason(mrp, defaultGeneticScope(orchard))).toMatch(
    /Hard stop/u,
  );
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
  const expectedNext = decodeLinesDraft({
    ...original,
    awards: original.awards.map((award) =>
      award.symbolId === "seven" && award.count === 5
        ? { ...award, multiplier: "5" }
        : award,
    ),
    featureWeights: original.featureWeights?.map(([id, w]) =>
      id === "bell" ? ([id, 28] as const) : ([id, w] as const),
    ),
  });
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
  expect(resolved.featureWeights).toEqual(expectedNext.featureWeights);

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

  const expectedNext = decodeLinesDraft({
    ...original,
    awards: original.awards.map((award) =>
      award.symbolId === "seven" && award.count === 5
        ? { ...award, multiplier: "5" }
        : award,
    ),
    featureWeights: original.featureWeights?.map(([id, w]) =>
      id === "bell" ? ([id, 28] as const) : ([id, w] as const),
    ),
  });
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
  expect(draft.revision.get().value.featureWeights).toEqual(
    expectedNext.featureWeights,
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
});

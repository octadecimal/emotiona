import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import type { Analysis } from "./evidence";
import { seedPattern, type Draw } from "./sampling";
import { prepareSweep, sweepParameters } from "./sweep";

vi.mock("../runs/client", async () => {
  const actual =
    await vi.importActual<typeof import("../runs/client")>("../runs/client");
  return {
    ...actual,
    submitGeneration: vi.fn(),
    readGenerationJob: vi.fn(),
    readGenerationInput: vi.fn(),
    readGenerationResult: vi.fn(),
    requireGenerationOwner: vi.fn(),
    changeGenerationJob: vi.fn(),
    newGenerationId: vi.fn(() => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
  };
});

vi.mock("../runs/report", () => ({
  generationRunHash: vi.fn(() => "1".repeat(64)),
  jobReport: vi.fn(),
}));

vi.mock("../round-contract/resolution", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../round-contract/resolution")>();
  return {
    ...actual,
    resolveLines: vi.fn(() => Promise.resolve({ mathHash: "2".repeat(64) })),
  };
});

vi.mock("../runs/natural-evidence", () => ({
  readNaturalEvidence: vi.fn(),
}));

vi.mock("./evidence", () => ({
  decodeAnalysis: vi.fn(),
}));

vi.mock("./breakdown", () => ({
  loadBreakdown: vi.fn(),
}));

vi.mock("./sampling", async () => {
  const actual =
    await vi.importActual<typeof import("./sampling")>("./sampling");
  return {
    ...actual,
    readSample: vi.fn(),
  };
});

import {
  readGenerationInput,
  readGenerationResult,
  requireGenerationOwner,
  submitGeneration,
  type GenerationJob,
} from "../runs/client";
import { jobReport } from "../runs/report";
import { loadBreakdown } from "./breakdown";
import { decodeAnalysis } from "./evidence";
import { readNaturalEvidence } from "../runs/natural-evidence";
import { readSample } from "./sampling";
import {
  deriveSweepNaturalSeed,
  runSweepPoint,
  summarizeNaturalSample,
  sweepNaturalSampleRounds,
} from "./sweep-jobs";

const STUDY_ID = "0123456789abcdef0123456789abcdef";
const HASH = "2".repeat(64);
const INPUT_DIGEST = "3".repeat(64);
const RESULT_DIGEST = "4".repeat(64);

function makePreparedSweep() {
  const draft = createStudioDraft(
    decodeLinesDraft(orchardLines),
    decodeLinesDraft,
    "base",
  );
  const param = sweepParameters(draft.revision.get().value).find(
    (entry) => entry.kind === "paytable-award",
  );
  if (!param) throw new Error("Expected paytable parameter");
  return prepareSweep(
    draft.revision.get(),
    param,
    param.defaultLower,
    param.defaultUpper,
    3,
    64,
  );
}

function makeSucceededJob(): GenerationJob {
  return {
    id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    state: "succeeded",
    owner: "tester",
    cursor: 64,
    seedCount: 64,
    snapshotHash: HASH,
    inputDigest: INPUT_DIGEST,
    resultDigest: RESULT_DIGEST,
    expiresAt: 1_800_000_000,
    failure: null,
  } as unknown as GenerationJob;
}

function setupBasicMocks(analysis: Analysis) {
  vi.mocked(submitGeneration).mockResolvedValue(makeSucceededJob());
  vi.mocked(readGenerationInput).mockResolvedValue({
    digest: INPUT_DIGEST,
    data: { snapshotHash: HASH },
  });
  vi.mocked(readGenerationResult).mockResolvedValue({
    digest: RESULT_DIGEST,
    data: {},
  });
  vi.mocked(readNaturalEvidence).mockResolvedValue({});
  vi.mocked(requireGenerationOwner).mockResolvedValue(undefined);
  vi.mocked(jobReport).mockReturnValue({
    assignedRtp: 96.25,
    missingProbability: 0,
  } as never);
  vi.mocked(decodeAnalysis).mockReturnValue({
    ...analysis,
    final: { ...analysis.final, rtp: { numerator: 385n, denominator: 400n } },
    planned: { ...analysis.planned, rtp: { numerator: 24n, denominator: 25n } },
    retained: 2,
    outcomesByOrdinal: new Map([
      [
        0,
        {
          payout: 0n,
          traceHash: null,
          probability: { numerator: 3n, denominator: 4n },
        },
      ],
      [
        1,
        {
          payout: 3_850_000n,
          traceHash: null,
          probability: { numerator: 1n, denominator: 4n },
        },
      ],
    ]),
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("deriveSweepNaturalSeed", () => {
  it("derives a deterministic 64-hex CRN seed from studyId", async () => {
    const first = await deriveSweepNaturalSeed(STUDY_ID);
    const second = await deriveSweepNaturalSeed(STUDY_ID);
    const other = await deriveSweepNaturalSeed(
      "fedcba9876543210fedcba9876543210",
    );
    expect(first).toBe(second);
    expect(first).toMatch(seedPattern);
    expect(first).toHaveLength(64);
    expect(other).not.toBe(first);
  });
});

describe("summarizeNaturalSample", () => {
  it("computes exact RTP %, 95% CI half-width (pp), hit rate %, sample SD, and feature entry %", () => {
    const draws: Draw[] = [
      { payout: 0n, featureEntries: 0 },
      { payout: 2_000_000n, featureEntries: 1 },
      { payout: 0n, featureEntries: 0 },
      { payout: 2_000_000n, featureEntries: 3 },
    ];
    const summary = summarizeNaturalSample(draws);
    // Payouts in wager units: [0, 2, 0, 2], mean = 1 -> 100%
    // Sample variance = ((1+1+1+1)/3) = 4/3 -> SD = sqrt(4/3)
    // SE = SD / sqrt(4) = sqrt(1/3), 95% half-width = 1.96 * sqrt(1/3) * 100 pp
    expect(summary.naturalSource).toBe("sampled");
    expect(summary.naturalSampleRounds).toBe(4);
    expect(summary.naturalRtp).toBeCloseTo(100, 10);
    expect(summary.naturalHitRate).toBeCloseTo(50, 10);
    expect(summary.naturalFeatureEntryRate).toBeCloseTo(50, 10);
    expect(summary.naturalVolatility).toBeCloseTo(Math.sqrt(4 / 3), 10);
    expect(summary.naturalRtpHalfWidth).toBeCloseTo(
      1.96 * Math.sqrt(1 / 3) * 100,
      10,
    );
  });

  it("handles zero-variance, single-draw, empty-draw, and near-u64 payouts cleanly", () => {
    const constant = summarizeNaturalSample([
      { payout: 1_500_000n, featureEntries: 0 },
      { payout: 1_500_000n, featureEntries: 0 },
    ]);
    expect(constant.naturalRtp).toBeCloseTo(150, 10);
    expect(constant.naturalVolatility).toBe(0);
    expect(constant.naturalRtpHalfWidth).toBe(0);

    const single = summarizeNaturalSample([
      { payout: 500_000n, featureEntries: 1 },
    ]);
    expect(single.naturalRtp).toBeCloseTo(50, 10);
    expect(single.naturalHitRate).toBe(100);
    expect(single.naturalFeatureEntryRate).toBe(100);
    expect(single.naturalVolatility).toBeUndefined();
    expect(single.naturalRtpHalfWidth).toBeUndefined();

    const empty = summarizeNaturalSample([]);
    expect(empty.naturalSampleRounds).toBe(0);
    expect(empty.naturalRtp).toBe(0);

    const high = summarizeNaturalSample([
      { payout: (1n << 64n) - 2n, featureEntries: 0 },
      { payout: (1n << 64n) - 1n, featureEntries: 0 },
    ]);
    // Difference is 1e-6 wager -> sample variance = 0.5 * (1e-6)^2, SD = sqrt(0.5)*1e-6
    expect(high.naturalVolatility).toBeCloseTo(Math.SQRT1_2 * 1e-6, 12);
  });
});

describe("runSweepPoint sensitivity metrics pipeline", () => {
  it("extracts exact natural + final metrics and breakdown features without calling readSample when enumerated", async () => {
    const analysis = {
      cap: 50_000_000n,
      maximumReturn: undefined,
      final: {
        hit: { numerator: 1n, denominator: 4n },
        standardDeviation: { coefficient: 2.5, exponent: 0 },
      },
      natural: {
        method: "enumerated",
        summary: {
          rtp: { numerator: 95n, denominator: 100n },
          hit: { numerator: 3n, denominator: 10n },
          standardDeviation: { coefficient: 1.75, exponent: 0 },
        },
      },
    } as unknown as Analysis;
    setupBasicMocks(analysis);
    vi.mocked(loadBreakdown).mockResolvedValue({
      features: [
        {
          path: ["base", "free-spins"],
          entryProbability: { numerator: 1n, denominator: 20n },
          visitsPerRound: { numerator: 3n, denominator: 50n },
        },
      ],
    } as never);

    const sweep = makePreparedSweep();
    const controller = new AbortController();
    const result = await runSweepPoint({
      owner: "tester",
      sweep,
      point: sweep.points[0]!,
      index: 0,
      studyId: STUDY_ID,
      sourceMathHash: HASH,
      signal: controller.signal,
      publish: vi.fn(),
    });

    expect(result.status).toBe("succeeded");
    expect(result.assignedRtp).toBe(96.25);
    expect(result.targetRtp).toBe(96);
    expect(result.rtpTargetDelta).toBeCloseTo(0.25);
    expect(result.largestWeight).toBe(75);
    expect(result.coverage).toBe(100);
    expect(result.finalHitRate).toBeCloseTo(25, 10);
    expect(result.finalVolatility).toBeCloseTo(2.5, 10);
    expect(result.naturalSource).toBe("exact");
    expect(result.naturalRtp).toBeCloseTo(95, 10);
    expect(result.naturalHitRate).toBeCloseTo(30, 10);
    expect(result.naturalVolatility).toBeCloseTo(1.75, 10);
    expect(result.finalFeatures).toEqual([
      {
        path: ["base", "free-spins"],
        entryProbability: 5,
        visitsPerRound: 0.06,
      },
    ]);
    expect(readSample).not.toHaveBeenCalled();
    expect(loadBreakdown).toHaveBeenCalledTimes(1);
  });

  it("samples natural metrics with a deterministic shared CRN seed on non-enumerated Evaluator 8 runs and preserves per-feature breakdown rows", async () => {
    const analysis = {
      cap: 100_000_000n,
      maximumReturn: { policy: { version: 1, kind: "natural-limit" } },
      final: {
        hit: { numerator: 2n, denominator: 5n },
        standardDeviation: null, // incomplete pool
      },
      natural: {
        method: "unsupported",
        evaluatorVersion: 8,
      },
    } as unknown as Analysis;
    setupBasicMocks(analysis);
    vi.mocked(loadBreakdown).mockResolvedValue({
      features: [
        {
          path: ["base", "free-spins"],
          entryProbability: { numerator: 1n, denominator: 10n },
          visitsPerRound: { numerator: 12n, denominator: 100n },
        },
        {
          path: ["base", "hold-spin"],
          entryProbability: { numerator: 1n, denominator: 25n },
          visitsPerRound: { numerator: 1n, denominator: 25n },
        },
      ],
    } as never);
    vi.mocked(readSample).mockResolvedValue([
      { payout: 0n, featureEntries: 0 },
      { payout: 3_000_000n, featureEntries: 2 },
      { payout: 1_000_000n, featureEntries: 0 },
      { payout: 0n, featureEntries: 1 },
    ]);

    const sweep = makePreparedSweep();
    const expectedSeed = await deriveSweepNaturalSeed(STUDY_ID);
    const controller = new AbortController();
    const result = await runSweepPoint({
      owner: "tester",
      sweep,
      point: sweep.points[1]!,
      index: 1,
      studyId: STUDY_ID,
      sourceMathHash: HASH,
      signal: controller.signal,
      publish: vi.fn(),
    });

    expect(readSample).toHaveBeenCalledWith(
      {
        owner: "tester",
        run: {
          id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          inputDigest: INPUT_DIGEST,
          resultDigest: RESULT_DIGEST,
        },
      },
      "natural",
      expectedSeed,
      sweepNaturalSampleRounds,
      expect.any(AbortSignal),
      { cap: 100_000_000n, policy: { version: 1, kind: "natural-limit" } },
    );
    expect(result.finalVolatility).toBeUndefined();
    expect(result.finalHitRate).toBeCloseTo(40, 10);
    expect(result.naturalSource).toBe("sampled");
    expect(result.naturalSeed).toBe(expectedSeed);
    expect(result.naturalSampleRounds).toBe(4);
    expect(result.naturalRtp).toBeCloseTo(100, 10);
    expect(result.naturalHitRate).toBeCloseTo(50, 10);
    expect(result.naturalFeatureEntryRate).toBeCloseTo(50, 10);
    expect(result.naturalVolatility).toBeGreaterThan(0);
    expect(result.naturalRtpHalfWidth).toBeGreaterThan(0);
    expect(result.finalFeatures).toEqual([
      {
        path: ["base", "free-spins"],
        entryProbability: 10,
        visitsPerRound: 0.12,
      },
      {
        path: ["base", "hold-spin"],
        entryProbability: 4,
        visitsPerRound: 0.04,
      },
    ]);
  });

  it("degrades gracefully when /sample or /breakdown fails without discarding Final metrics", async () => {
    const analysis = {
      cap: 50_000_000n,
      maximumReturn: undefined,
      final: {
        hit: { numerator: 1n, denominator: 2n },
        standardDeviation: { coefficient: 3, exponent: 0 },
      },
      natural: {
        method: "unavailable",
        combinations: 50_000n,
        limit: 10_000,
      },
    } as unknown as Analysis;
    setupBasicMocks(analysis);
    vi.mocked(loadBreakdown).mockRejectedValue(
      new Error("Breakdown temporarily unavailable."),
    );
    vi.mocked(readSample).mockRejectedValue(
      new Error("Natural sampling budget exceeded."),
    );

    const sweep = makePreparedSweep();
    const result = await runSweepPoint({
      owner: "tester",
      sweep,
      point: sweep.points[0]!,
      index: 0,
      studyId: STUDY_ID,
      sourceMathHash: HASH,
      signal: new AbortController().signal,
      publish: vi.fn(),
    });

    expect(result.status).toBe("succeeded");
    expect(result.assignedRtp).toBe(96.25);
    expect(result.finalHitRate).toBeCloseTo(50, 10);
    expect(result.finalVolatility).toBeCloseTo(3, 10);
    expect(result.finalFeatures).toBeUndefined();
    expect(result.naturalRtp).toBeUndefined();
    expect(result.breakdownIssue).toContain(
      "Breakdown temporarily unavailable.",
    );
    expect(result.naturalSampleIssue).toContain(
      "Natural sampling budget exceeded.",
    );
  });

  it("propagates sweep cancellation AbortSignal immediately to /sample and /breakdown", async () => {
    const analysis = {
      cap: 50_000_000n,
      maximumReturn: undefined,
      final: {
        hit: { numerator: 1n, denominator: 2n },
        standardDeviation: { coefficient: 1, exponent: 0 },
      },
      natural: {
        method: "unsupported",
        evaluatorVersion: 8,
      },
    } as unknown as Analysis;
    setupBasicMocks(analysis);

    const controller = new AbortController();
    let sampleSignal: AbortSignal | undefined;
    let breakdownSignal: AbortSignal | undefined;

    vi.mocked(loadBreakdown).mockImplementation((_sel, _an, _pay, sig) => {
      breakdownSignal = sig;
      return new Promise((_resolve, reject) => {
        sig.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    });
    vi.mocked(readSample).mockImplementation(
      (_sel, _src, _seed, _rounds, sig) => {
        sampleSignal = sig;
        return new Promise((_resolve, reject) => {
          sig.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
          // Trigger cancellation once both requests are in flight
          queueMicrotask(() => controller.abort());
        });
      },
    );

    const sweep = makePreparedSweep();
    const result = await runSweepPoint({
      owner: "tester",
      sweep,
      point: sweep.points[0]!,
      index: 0,
      studyId: STUDY_ID,
      sourceMathHash: HASH,
      signal: controller.signal,
      publish: vi.fn(),
    });

    expect(breakdownSignal?.aborted).toBe(true);
    expect(sampleSignal?.aborted).toBe(true);
    expect(result.status).toBe("succeeded");
    expect(result.breakdownIssue).toBeUndefined();
    expect(result.naturalSampleIssue).toBeUndefined();
  });
});

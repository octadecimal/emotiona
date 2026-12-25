import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeGenerationProgress,
  decodeGenerationReport,
  lacksKeptSplits,
  withKeptSplits,
} from "./report";
import type { GenerationReport } from "./report";

const zero = { numerator: "0", denominator: "1" };
const report = {
  version: 1,
  driver: "lines-generation-v1",
  snapshotHash: "a".repeat(64),
  sourceJob: null,
  settings: { seedBudget: 4, maxRetained: 4 },
  allocation: { exacts: [], ranges: [] },
  pool: {
    searched: 4,
    seedBudget: 4,
    runHash: "b".repeat(64),
    buckets: [],
    shortfalls: [],
    missingProbability: { numerator: "1", denominator: "1" },
    assignedRtp: zero,
  },
};

it("reports unclassified attempts separately without changing the searched cursor", () => {
  expect(decodeGenerationReport(report)).toMatchObject({
    unclassifiedAttempts: 0,
    searched: 4,
  });
  const updated = {
    ...report,
    pool: { ...report.pool, unclassifiedAttempts: 2 },
  };
  expect(decodeGenerationReport(updated)).toMatchObject({
    unclassifiedAttempts: 2,
    searched: 4,
    retained: 0,
    assignedRtp: 0,
  });
  expect(() =>
    decodeGenerationReport({
      ...updated,
      pool: { ...updated.pool, unclassifiedAttempts: 5 },
    }),
  ).toThrow("Studio received invalid generation evidence.");
});

it("decodes slim per-bucket progress without outcomes while requiring outcomes on result", () => {
  const one = { numerator: "1", denominator: "1" };
  const slimProgress = {
    version: 1,
    driver: "lines-generation-v1",
    snapshotHash: "a".repeat(64),
    sourceJob: null,
    settings: {
      seedBudget: 500_000,
      maxRetained: 10_000,
      retentionPolicy: "per-bucket",
    },
    allocation: { exacts: [], ranges: [] },
    pool: {
      searched: 4096,
      seedBudget: 500_000,
      runHash: "b".repeat(64),
      buckets: [
        {
          payout: "0",
          probability: one,
          conditionalShare: { numerator: "1", denominator: "4000" },
          missingStatus: null,
          retentionCap: 4000,
          saturated: true,
          diversity: {
            distinctSeeds: 4000,
            grids: 100,
            patterns: 10,
            experiences: 100,
          },
        },
        {
          payout: "10000000",
          probability: one,
          conditionalShare: { numerator: "1", denominator: "96" },
          missingStatus: null,
          retentionCap: 6000,
          diversity: {
            distinctSeeds: 96,
            grids: 50,
            patterns: 5,
            experiences: 50,
          },
        },
      ],
      shortfalls: [],
      missingProbability: zero,
      assignedRtp: one,
    },
  };
  const decoded = decodeGenerationProgress(slimProgress);
  expect(decoded).toMatchObject({
    retentionPolicy: "per-bucket",
    saturated: false,
    seedBudget: 500_000,
    maxRetained: 10_000,
    retained: 4096,
  });
  expect(decoded.groups[0]).toMatchObject({
    retentionCap: 4000,
    saturated: true,
  });
  expect(decoded.groups[1]).toMatchObject({
    retentionCap: 6000,
    saturated: false,
  });
  // /result decoder must still require outcomes.
  expect(() => decodeGenerationReport(slimProgress)).toThrow(
    "Studio received invalid generation evidence.",
  );
  // Slim /progress must reject weightPins, diversityFits, or outcomes on per-bucket runs.
  expect(() =>
    decodeGenerationProgress({ ...slimProgress, weightPins: {} }),
  ).toThrow("Studio received invalid generation evidence.");
  expect(() =>
    decodeGenerationProgress({
      ...slimProgress,
      pool: {
        ...slimProgress.pool,
        buckets: slimProgress.pool.buckets.map((bucket) => ({
          ...bucket,
          outcomes: [],
        })),
      },
    }),
  ).toThrow("Studio received invalid generation evidence.");
  // Legacy global-limit runs remain capped at 4,096 seeds.
  expect(() =>
    decodeGenerationReport({
      ...report,
      settings: { seedBudget: 4097, maxRetained: 4096 },
      pool: { ...report.pool, searched: 4097, seedBudget: 4097 },
    }),
  ).toThrow("Studio received invalid generation evidence.");
});

it("decodes recentSeeds on both slim progress and terminal result and preserves retainedOutcomes", () => {
  const one = { numerator: "1", denominator: "1" };
  const recentSeeds = [
    { ordinal: 0, payout: "0", kept: true, reason: "kept" },
    { ordinal: 2, payout: "0", kept: false, reason: "saturated" },
    { ordinal: 3, kept: false, reason: "unclassified" },
  ];
  const progressWithTail = {
    version: 1,
    driver: "lines-generation-v1",
    snapshotHash: "a".repeat(64),
    sourceJob: null,
    settings: {
      seedBudget: 100,
      maxRetained: 10,
      retentionPolicy: "per-bucket",
    },
    allocation: { exacts: [], ranges: [] },
    pool: {
      searched: 4,
      seedBudget: 100,
      runHash: "b".repeat(64),
      saturated: true,
      buckets: [
        {
          payout: "0",
          probability: one,
          retentionCap: 2,
          saturated: true,
          diversity: {
            distinctSeeds: 2,
            grids: 1,
            patterns: 1,
            experiences: 1,
          },
        },
      ],
      shortfalls: [],
      missingProbability: zero,
      assignedRtp: zero,
      recentSeeds,
    },
  };
  const decodedProgress = decodeGenerationProgress(progressWithTail);
  expect(decodedProgress.recentSeeds).toEqual([
    { ordinal: 0, payout: 0n, kept: true, reason: "kept" },
    { ordinal: 2, payout: 0n, kept: false, reason: "saturated" },
    { ordinal: 3, payout: null, kept: false, reason: "unclassified" },
  ]);

  const decodedResult = decodeGenerationReport({
    ...progressWithTail,
    pool: {
      ...progressWithTail.pool,
      buckets: [
        {
          ...progressWithTail.pool.buckets[0],
          outcomes: [
            { ordinal: 0, seed: [0x12, 0x34, 0x56, 0x78] },
            { ordinal: 1, seed: [0xab, 0xcd, 0xef, 0x01] },
          ],
        },
      ],
    },
  });
  expect(decodedResult.recentSeeds).toEqual(decodedProgress.recentSeeds);
  expect(decodedResult.groups[0]?.retainedOutcomes).toEqual([
    { ordinal: 0, seedTag: "12345678" },
    { ordinal: 1, seedTag: "abcdef01" },
  ]);

  // Legacy saved result without recentSeeds remains valid.
  const legacyResult = decodeGenerationReport({
    ...progressWithTail,
    pool: {
      ...progressWithTail.pool,
      recentSeeds: undefined,
      buckets: [
        {
          ...progressWithTail.pool.buckets[0],
          outcomes: [
            { ordinal: 0, seed: [0x12, 0x34, 0x56, 0x78] },
            { ordinal: 1, seed: [0xab, 0xcd, 0xef, 0x01] },
          ],
        },
      ],
    },
  });
  expect(legacyResult.recentSeeds).toBeUndefined();
});

describe("the latest kept seeds of a run", () => {
  type Wire = Record<string, unknown>;
  type Run = { pool: Wire & { buckets: Wire[] } } & Wire;
  type Seed = {
    ordinal: number;
    seedTag: string;
    payout: string;
    split?: { base: string; feature: string };
  };
  type Document = {
    version: number;
    resultDigest: string;
    buckets: { payout: string; latestKept: Seed[] }[];
  };
  const fixture = (name: string): unknown =>
    JSON.parse(
      readFileSync(
        new URL(
          `../../../../../libs/emotiona/contract/tests/fixtures/${name}`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
  // A Free Spins run recorded before kept seeds were listed, and what the API
  // reports for the same run now. The Rust tests check both files.
  const saved = fixture("saved-free-spins-run.json") as Record<
    "progress" | "result",
    string
  >;
  const reported = fixture("kept-seeds-free-spins-run.json") as {
    progress: (Seed[] | null)[];
    keptSeeds: Document;
  };
  const savedRun = (part: "progress" | "result") =>
    JSON.parse(saved[part]) as Run;
  const progress = () => {
    const run = savedRun("progress");
    run.pool.buckets.forEach((bucket, index) => {
      const latestKept = reported.progress[index];
      if (latestKept) bucket.latestKept = structuredClone(latestKept);
    });
    return run;
  };
  const invalid = "Studio received invalid generation evidence.";
  const kept = (report: GenerationReport) =>
    report.groups.flatMap(({ buckets }) =>
      buckets.map(({ payout, latestKept }) => ({ payout, latestKept })),
    );
  const wire = (seeds: readonly Seed[]) =>
    seeds.map((seed) => ({
      ordinal: seed.ordinal,
      seedTag: seed.seedTag,
      payout: BigInt(seed.payout),
      split: seed.split && {
        base: BigInt(seed.split.base),
        feature: BigInt(seed.split.feature),
      },
    }));

  it("decodes each listed seed with its base and feature parts", () => {
    const decoded = decodeGenerationProgress(progress());
    expect(kept(decoded).map(({ latestKept }) => latestKept)).toEqual(
      reported.progress.map((seeds) => (seeds ? wire(seeds) : undefined)),
    );
    expect(lacksKeptSplits(decoded)).toBe(false);
  });

  it("still decodes progress and results saved before seeds were listed", () => {
    const older = decodeGenerationProgress(savedRun("progress"));
    expect(kept(older).every(({ latestKept }) => !latestKept)).toBe(true);
    expect(lacksKeptSplits(older)).toBe(false);

    const result = decodeGenerationReport(savedRun("result"));
    expect(
      kept(result).map(({ latestKept }) =>
        latestKept?.map(({ ordinal, seedTag }) => ({ ordinal, seedTag })),
      ),
    ).toEqual(
      reported.keptSeeds.buckets.map(({ latestKept }) =>
        latestKept.map(({ ordinal, seedTag }) => ({ ordinal, seedTag })),
      ),
    );
    expect(lacksKeptSplits(result)).toBe(true);
  });

  it("adds the splits to a finished result", () => {
    const { keptSeeds } = reported;
    const result = decodeGenerationReport(savedRun("result"));
    const complete = withKeptSplits(result, keptSeeds, keptSeeds.resultDigest);
    expect(lacksKeptSplits(complete)).toBe(false);
    expect(kept(complete).map(({ latestKept }) => latestKept)).toEqual(
      keptSeeds.buckets.map(({ latestKept }) => wire(latestKept)),
    );
    expect(complete.retained).toBe(result.retained);
  });

  const edits: [string, (seeds: Seed[]) => void][] = [
    ["a split that misses the payout", ([seed]) => (seed!.split!.base = "1")],
    ["another payout", ([seed]) => (seed!.payout = "2")],
    ["an unsearched seed", ([seed]) => (seed!.ordinal = 6_000)],
    ["an older seed first", (seeds) => seeds.reverse()],
    ["a repeated seed", (seeds) => (seeds[1] = seeds[0]!)],
    ["a malformed tag", ([seed]) => (seed!.seedTag = "2D2D2D2D")],
    ["a short list", (seeds) => seeds.pop()],
    ["a ninth seed", (seeds) => seeds.push({ ...seeds[7]!, ordinal: 0 })],
  ];
  it.each(edits)("rejects %s", (_, edit) => {
    const run = progress();
    edit(run.pool.buckets[0]!.latestKept as Seed[]);
    expect(() => decodeGenerationProgress(run)).toThrow(invalid);

    const document = structuredClone(reported.keptSeeds);
    edit(document.buckets[0]!.latestKept);
    const result = decodeGenerationReport(savedRun("result"));
    expect(() =>
      withKeptSplits(result, document, document.resultDigest),
    ).toThrow(invalid);
  });

  it("accepts a listed seed without a split, but not for a finished result", () => {
    const run = progress();
    const seeds = run.pool.buckets[0]!.latestKept as Seed[];
    delete seeds[0]!.split;
    expect(lacksKeptSplits(decodeGenerationProgress(run))).toBe(true);

    const result = decodeGenerationReport(savedRun("result"));
    const { resultDigest, buckets } = reported.keptSeeds;
    for (const document of [
      { ...reported.keptSeeds, resultDigest: "0".repeat(64) },
      { ...reported.keptSeeds, version: 2 },
      { ...reported.keptSeeds, buckets: buckets.slice(1) },
      { ...reported.keptSeeds, buckets: [{ payout: "1", latestKept: seeds }] },
    ])
      expect(() => withKeptSplits(result, document, resultDigest)).toThrow(
        invalid,
      );
  });

  const strays: [string, (buckets: Document["buckets"]) => void][] = [
    [
      "another tag for a seed",
      ([bucket]) => (bucket!.latestKept[0]!.seedTag = "00000000"),
    ],
    ["a repeated payout", (buckets) => buckets.push(buckets[0]!)],
    [
      "a repeated payout with other seeds first",
      (buckets) => buckets.unshift({ ...buckets[0]!, latestKept: [] }),
    ],
    [
      "a payout without kept seeds in the result",
      (buckets) => buckets.push({ payout: "1", latestKept: [] }),
    ],
  ];
  it.each(strays)("rejects a kept-seeds document with %s", (_, edit) => {
    const document = structuredClone(reported.keptSeeds);
    edit(document.buckets);
    const result = decodeGenerationReport(savedRun("result"));
    expect(() =>
      withKeptSplits(result, document, document.resultDigest),
    ).toThrow(invalid);
  });

  it("accepts a kept-seeds document that leaves out payouts without kept seeds", () => {
    const { keptSeeds } = reported;
    const run = savedRun("result");
    run.pool.buckets.push({
      ...run.pool.buckets[0]!,
      payout: "1",
      saturated: false,
      diversity: { distinctSeeds: 0, grids: 0, patterns: 0, experiences: 0 },
      outcomes: [],
    });
    run.pool.saturated = false;
    const complete = withKeptSplits(
      decodeGenerationReport(run),
      keptSeeds,
      keptSeeds.resultDigest,
    );
    expect(lacksKeptSplits(complete)).toBe(false);
    expect(
      kept(complete).find(({ payout }) => payout === 1n)?.latestKept,
    ).toBeUndefined();
  });

  it("rejects a result that lists its latest kept seeds", () => {
    const run = savedRun("result");
    run.pool.buckets[0]!.latestKept = reported.keptSeeds.buckets[0]!.latestKept;
    expect(() => decodeGenerationReport(run)).toThrow(invalid);
  });
});

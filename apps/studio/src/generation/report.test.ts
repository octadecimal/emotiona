import { expect, it } from "vitest";
import { decodeGenerationProgress, decodeGenerationReport } from "./report";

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

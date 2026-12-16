import { expect, it } from "vitest";
import { decodeGenerationReport } from "./report";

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

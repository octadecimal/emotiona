import { describe, expect, it } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import { sameValue } from "../model/live-mix";
import {
  noWin,
  starterMix,
  targetRtp,
  wagerUnits,
} from "../model/live-mix-starter";
import type { GenerationReport } from "../runs/report";
import {
  decodeGenerationProgress,
  decodeGenerationReport,
} from "../runs/report";
import {
  describeGenerationFailure,
  dropMissingPayoutsAndRebalance,
  firstMissingTargetGroup,
  inferredReportFailure,
  lowerMinimaToFoundCounts,
  quickExtendPlan,
  shortfallCount,
} from "./recovery";

const hash = "a".repeat(64);

function makeReport(
  overrides: Partial<GenerationReport> = {},
): GenerationReport {
  return {
    snapshotHash: hash,
    runHash: hash,
    sourceJob: null,
    retentionPolicy: "per-bucket",
    saturated: false,
    searched: 10_000,
    unclassifiedAttempts: 0,
    maximumReturn: undefined,
    seedBudget: 10_000,
    maxRetained: 2048,
    retained: 1200,
    missingKeys: 0,
    missingProbability: 0,
    assignedRtp: 96,
    shortfalls: [],
    groups: [],
    ...overrides,
  };
}

describe("generation recovery helpers", () => {
  it.each([
    ["exact", [], 2],
    ["remainder", ["500000"], 2],
    ["remainder", ["750000"], 3],
    ["remainder", undefined, 3],
  ] as const)(
    "counts an independent covered range beside a missing payout and its %s quota (remainder keys: %j)",
    (scope, allocatedKeys, expected) => {
      const empty = { distinctSeeds: 0, grids: 0, patterns: 0, experiences: 0 };
      const probability = { numerator: "1", denominator: "10" };
      const retained = {
        distinctSeeds: 1,
        grids: 1,
        patterns: 1,
        experiences: 1,
      };
      const target = {
        lower: "1",
        upper: "999999",
        rangeMinima: { ...empty, distinctSeeds: 8 },
      };
      const buckets = [
        { payout: "500000", probability, diversity: empty },
        { payout: "750000", probability, diversity: retained },
      ];
      const saved = {
        version: 1,
        driver: "lines-generation-v1",
        snapshotHash: hash,
        sourceJob: null,
        settings: { seedBudget: 512, maxRetained: 512 },
        allocation: {
          exacts:
            scope === "exact"
              ? [{ payout: "500000", minima: target.rangeMinima }]
              : [],
          ranges: [
            {
              target,
              ...(allocatedKeys === undefined ? {} : { allocatedKeys }),
            },
          ],
        },
        pool: {
          searched: 512,
          seedBudget: 512,
          runHash: hash,
          missingProbability: probability,
          assignedRtp: probability,
          buckets: [
            { ...buckets[0], outcomes: [] },
            { ...buckets[1], outcomes: [{ ordinal: 3 }] },
          ],
          shortfalls: [
            {
              scope,
              lower: scope === "exact" ? "500000" : target.lower,
              upper: scope === "exact" ? "500000" : target.upper,
              actual:
                scope === "remainder" && allocatedKeys?.[0] === "750000"
                  ? retained
                  : empty,
              required: target.rangeMinima,
            },
            {
              scope: "whole-range",
              lower: target.lower,
              upper: target.upper,
              actual: retained,
              required: target.rangeMinima,
            },
          ],
        },
      };
      const live = {
        ...saved,
        settings: { ...saved.settings, retentionPolicy: "per-bucket" },
        pool: {
          ...saved.pool,
          buckets: buckets.map((bucket) => ({ ...bucket, retentionCap: 8 })),
        },
      };

      expect(shortfallCount(decodeGenerationReport(saved))).toBe(expected);
      expect(shortfallCount(decodeGenerationProgress(live))).toBe(expected);
    },
  );
  it("describes seed_budget failures specifically for missing payouts vs diversity shortfalls", () => {
    expect(
      describeGenerationFailure("seed_budget", makeReport({ missingKeys: 1 })),
    ).toBe("Seed limit reached: 1 target payout has no seeds yet.");

    expect(
      describeGenerationFailure("seed_budget", makeReport({ missingKeys: 2 })),
    ).toBe("Seed limit reached: 2 target payouts have no seeds yet.");

    expect(
      describeGenerationFailure(
        "seed_budget",
        makeReport({
          missingKeys: 0,
          shortfalls: [
            {
              scope: "whole-range",
              lower: 20n * wagerUnits,
              upper: 100n * wagerUnits - 1n,
              required: {
                distinctSeeds: 6,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
              actual: {
                distinctSeeds: 4,
                grids: 4,
                patterns: 2,
                experiences: 4,
              },
            },
          ],
        }),
      ),
    ).toBe("Seed limit reached: all payouts found, 1 diversity quota unmet.");

    expect(describeGenerationFailure("seed_budget", makeReport())).toBe(
      "Seed limit reached before the pool was complete.",
    );
  });

  it("counts other missing payouts without warning that the game may be unable to pay them", () => {
    const empty = { distinctSeeds: 0, grids: 0, patterns: 0, experiences: 0 };
    const report = makeReport({
      searched: 100_000,
      seedBudget: 100_000,
      missingKeys: 2,
      groups: [
        {
          id: "1",
          name: "Below 1×",
          rangeSlot: 1,
          minimum: 8,
          retained: 0,
          covered: 0,
          chance: 12.002,
          retentionCap: 16,
          saturated: false,
          saturatedCount: 0,
          buckets: [
            {
              payout: 500_000n,
              probability: 12,
              diversity: empty,
              retentionCap: 8,
              saturated: false,
            },
            {
              payout: 750_000n,
              probability: 0.002,
              diversity: empty,
              retentionCap: 8,
              saturated: false,
            },
          ],
        },
      ],
    });
    const message = describeGenerationFailure("seed_budget", report);
    expect(message).toContain("The game may be unable to pay 0.5×.");
    expect(message).toContain("1 other payout is missing.");
    expect(message).not.toContain("0.75×");
  });

  it("infers failure kind for saved reports", () => {
    expect(inferredReportFailure(makeReport())).toBeNull();
    expect(inferredReportFailure(makeReport({ missingKeys: 1 }))).toBe(
      "seed_budget",
    );
    expect(
      inferredReportFailure(
        makeReport({
          saturated: true,
          shortfalls: [
            {
              scope: "exact",
              lower: 0n,
              upper: 0n,
              required: {
                distinctSeeds: 10,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
              actual: {
                distinctSeeds: 8,
                grids: 8,
                patterns: 1,
                experiences: 8,
              },
            },
          ],
        }),
      ),
    ).toBe("retained_outcomes");
  });

  it("computes quick-extend plans for per-bucket seed_budget, retained_outcomes, and ceilings", () => {
    const seedExt = quickExtendPlan(
      {
        id: "1".repeat(32),
        seedCount: 10_000,
        maxRetained: 2048,
        failure: "seed_budget",
        retentionPolicy: "per-bucket",
      },
      400,
      60,
    );
    expect(seedExt).toEqual({
      budget: { seedBudget: 20_000, maxRetained: 2048, seconds: 60 },
      label: "Extend to 20,000 seeds",
    });

    const retainedExt = quickExtendPlan(
      {
        id: "1".repeat(32),
        seedCount: 10_000,
        maxRetained: 2048,
        failure: "retained_outcomes",
        retentionPolicy: "per-bucket",
      },
      400,
      60,
    );
    expect(retainedExt).toEqual({
      budget: { seedBudget: 10_000, maxRetained: 4096, seconds: 60 },
      label: "Raise cap to 4,096",
    });

    expect(
      quickExtendPlan(
        {
          id: "1".repeat(32),
          seedCount: 500_000,
          maxRetained: 10_000,
          failure: "seed_budget",
          retentionPolicy: "per-bucket",
        },
        400,
        60,
      ),
    ).toBeNull();

    expect(
      quickExtendPlan(
        {
          id: "1".repeat(32),
          seedCount: 100_000,
          maxRetained: 10_000,
          failure: "retained_outcomes",
          retentionPolicy: "per-bucket",
        },
        400,
        60,
      ),
    ).toBeNull();
  });

  it("lowers unmet exact and whole-range minima to found counts while keeping exact probabilities and RTP", () => {
    const report = makeReport({
      shortfalls: [
        {
          scope: "exact",
          lower: 0n,
          upper: 0n,
          required: {
            distinctSeeds: 180,
            grids: 0,
            patterns: 0,
            experiences: 0,
          },
          actual: {
            distinctSeeds: 150,
            grids: 150,
            patterns: 1,
            experiences: 150,
          },
        },
        {
          scope: "whole-range",
          lower: 100n * wagerUnits,
          upper: 5000n * wagerUnits,
          required: { distinctSeeds: 2, grids: 0, patterns: 0, experiences: 0 },
          actual: { distinctSeeds: 1, grids: 1, patterns: 1, experiences: 1 },
        },
      ],
    });

    const plan = lowerMinimaToFoundCounts(starterMix, report);
    expect(plan).not.toBeNull();
    expect(plan?.adjustedCount).toBe(2);
    expect(plan?.targets.zero.minima?.distinctSeeds).toBe(150);
    expect(plan?.targets.ranges[4]?.minima?.distinctSeeds).toBe(1);
    // Unrelated ranges stay untouched.
    expect(plan?.targets.ranges[0]?.minima?.distinctSeeds).toBe(96);

    const ledger = buildAllocationLedger(plan!.targets);
    expect(sameValue(ledger.zero.probability, noWin)).toBe(true);
    expect(
      ledger.contribution && sameValue(ledger.contribution, targetRtp),
    ).toBe(true);
  });

  it("drops a missing single-payout locked band (100x in starterMix) and rebalances to exact 96% RTP and 35% hits", () => {
    const report = makeReport({
      missingKeys: 1,
      missingProbability: 0.05,
      shortfalls: [
        {
          scope: "whole-range",
          lower: 100n * wagerUnits,
          upper: 5000n * wagerUnits,
          required: { distinctSeeds: 2, grids: 0, patterns: 0, experiences: 0 },
          actual: { distinctSeeds: 0, grids: 0, patterns: 0, experiences: 0 },
        },
        {
          scope: "whole-range",
          lower: 20n * wagerUnits,
          upper: 100n * wagerUnits - 1n,
          required: { distinctSeeds: 6, grids: 0, patterns: 0, experiences: 0 },
          actual: { distinctSeeds: 4, grids: 4, patterns: 2, experiences: 4 },
        },
      ],
      groups: [
        {
          id: "100000000-5000000000",
          rangeSlot: 5,
          name: "100× to 5,000×",
          retained: 0,
          minimum: 2,
          covered: 0,
          chance: 0.05,
          retentionCap: 2,
          saturatedCount: 0,
          saturated: false,
          buckets: [
            {
              payout: 100n * wagerUnits,
              probability: 0.05,
              retentionCap: 2,
              saturated: false,
              diversity: {
                distinctSeeds: 0,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
            },
          ],
        },
      ],
    });

    expect(firstMissingTargetGroup(report)?.name).toBe("100× to 5,000×");

    const plan = dropMissingPayoutsAndRebalance(starterMix, report);
    expect(plan).not.toBeNull();
    expect(plan?.droppedPayouts).toEqual([100n * wagerUnits]);
    expect(plan?.adjustedMinimaCount).toBe(1);
    expect(plan?.targets.ranges[3]?.minima?.distinctSeeds).toBe(4);
    expect(plan?.targets.ranges[4]?.minima).toEqual({});

    const ledger = buildAllocationLedger(plan!.targets);
    expect(ledger.ranges[4]?.probability.numerator).toBe(0n);
    expect(sameValue(ledger.zero.probability, noWin)).toBe(true);
    expect(
      ledger.contribution && sameValue(ledger.contribution, targetRtp),
    ).toBe(true);
  });

  it("drops one missing payout inside a multi-payout range while keeping its sibling positive", () => {
    const report = makeReport({
      missingKeys: 1,
      missingProbability: 0.2,
      groups: [
        {
          id: "5000000-19999999",
          rangeSlot: 3,
          name: "5× to 20×",
          retained: 25,
          minimum: 36,
          covered: 1,
          chance: 1.45,
          retentionCap: 40,
          saturatedCount: 0,
          saturated: false,
          buckets: [
            {
              payout: 5n * wagerUnits,
              probability: 0.2,
              retentionCap: 15,
              saturated: false,
              diversity: {
                distinctSeeds: 0,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
            },
            {
              payout: 10n * wagerUnits,
              probability: 1.25,
              retentionCap: 25,
              saturated: false,
              diversity: {
                distinctSeeds: 25,
                grids: 25,
                patterns: 4,
                experiences: 25,
              },
            },
          ],
        },
      ],
    });

    const plan = dropMissingPayoutsAndRebalance(starterMix, report);
    expect(plan).not.toBeNull();
    expect(plan?.droppedPayouts).toEqual([5n * wagerUnits]);

    const ledger = buildAllocationLedger(plan!.targets);
    const fiveX = ledger.ranges[2]?.exacts.find(
      (exact) => exact.payout === 5n * wagerUnits,
    );
    const tenX = ledger.ranges[2]?.exacts.find(
      (exact) => exact.payout === 10n * wagerUnits,
    );
    expect(fiveX?.probability.numerator).toBe(0n);
    expect((tenX?.probability.numerator ?? 0n) > 0n).toBe(true);
    expect(
      ledger.contribution && sameValue(ledger.contribution, targetRtp),
    ).toBe(true);
  });

  it("returns null when 0x is missing since no-win stays locked", () => {
    const report = makeReport({
      missingKeys: 1,
      groups: [
        {
          id: "0",
          rangeSlot: 0,
          name: "No win",
          retained: 0,
          minimum: 180,
          covered: 0,
          chance: 65,
          retentionCap: 180,
          saturatedCount: 0,
          saturated: false,
          buckets: [
            {
              payout: 0n,
              probability: 65,
              retentionCap: 180,
              saturated: false,
              diversity: {
                distinctSeeds: 0,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
            },
          ],
        },
      ],
    });

    expect(dropMissingPayoutsAndRebalance(starterMix, report)).toBeNull();
  });

  it("drops multiple missing payouts across bands without pushing mass back onto earlier dropped bands", () => {
    const report = makeReport({
      missingKeys: 2,
      missingProbability: 1.55,
      groups: [
        {
          id: "20000000-99999999",
          rangeSlot: 4,
          name: "20× to 100×",
          retained: 0,
          minimum: 6,
          covered: 0,
          chance: 1.5,
          retentionCap: 10,
          saturatedCount: 0,
          saturated: false,
          buckets: [
            {
              payout: 25n * wagerUnits,
              probability: 1.5,
              retentionCap: 10,
              saturated: false,
              diversity: {
                distinctSeeds: 0,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
            },
          ],
        },
        {
          id: "100000000-5000000000",
          rangeSlot: 5,
          name: "100× to 5,000×",
          retained: 0,
          minimum: 2,
          covered: 0,
          chance: 0.05,
          retentionCap: 2,
          saturatedCount: 0,
          saturated: false,
          buckets: [
            {
              payout: 100n * wagerUnits,
              probability: 0.05,
              retentionCap: 2,
              saturated: false,
              diversity: {
                distinctSeeds: 0,
                grids: 0,
                patterns: 0,
                experiences: 0,
              },
            },
          ],
        },
      ],
    });

    const plan = dropMissingPayoutsAndRebalance(starterMix, report);
    expect(plan).not.toBeNull();
    expect(plan?.droppedPayouts).toEqual([25n * wagerUnits, 100n * wagerUnits]);
    const ledger = buildAllocationLedger(plan!.targets);
    expect(ledger.ranges[3]?.probability.numerator).toBe(0n);
    expect(ledger.ranges[4]?.probability.numerator).toBe(0n);
    expect(sameValue(ledger.zero.probability, noWin)).toBe(true);
    expect(
      ledger.contribution && sameValue(ledger.contribution, targetRtp),
    ).toBe(true);
  });
});

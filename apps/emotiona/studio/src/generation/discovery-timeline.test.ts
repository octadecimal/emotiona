import { describe, expect, it } from "vitest";
import {
  buildSeedTimeline,
  formatDecisionReason,
  formatSeedPayout,
  recentSeedActivity,
  reportAtDraw,
  sampleDiscoveryCurve,
} from "./discovery-timeline";
import type { GenerationReport, SeedDecision } from "../runs/report";

function makeReport(
  overrides: Partial<GenerationReport> = {},
): GenerationReport {
  return {
    snapshotHash: "a".repeat(64),
    runHash: "b".repeat(64),
    sourceJob: null,
    retentionPolicy: "per-bucket",
    saturated: false,
    searched: 10,
    unclassifiedAttempts: 0,
    maximumReturn: undefined,
    seedBudget: 10,
    maxRetained: 6,
    retained: 4,
    missingKeys: 0,
    missingProbability: 0,
    assignedRtp: 96,
    shortfalls: [],
    groups: [
      {
        id: "0",
        rangeSlot: 0,
        name: "No win",
        minimum: 1,
        retained: 2,
        covered: 1,
        chance: 65,
        retentionCap: 2,
        saturatedCount: 1,
        saturated: true,
        retainedOutcomes: [
          { ordinal: 0, seedTag: "00000001" },
          { ordinal: 2, seedTag: "00000003" },
        ],
        buckets: [
          {
            payout: 0n,
            probability: 65,
            retentionCap: 2,
            saturated: true,
            diversity: {
              distinctSeeds: 2,
              grids: 2,
              patterns: 1,
              experiences: 2,
            },
            outcomes: [
              { ordinal: 0, seedTag: "00000001" },
              { ordinal: 2, seedTag: "00000003" },
            ],
          },
        ],
      },
      {
        id: "1000000",
        rangeSlot: 1,
        name: "1× to <5×",
        minimum: 2,
        retained: 2,
        covered: 1,
        chance: 35,
        retentionCap: 4,
        saturatedCount: 0,
        saturated: false,
        retainedOutcomes: [
          { ordinal: 4, seedTag: "00000005" },
          { ordinal: 7, seedTag: "00000008" },
        ],
        buckets: [
          {
            payout: 2_000_000n,
            probability: 35,
            retentionCap: 4,
            saturated: false,
            diversity: {
              distinctSeeds: 2,
              grids: 2,
              patterns: 2,
              experiences: 2,
            },
            outcomes: [
              { ordinal: 4, seedTag: "00000005" },
              { ordinal: 7, seedTag: "00000008" },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("discovery-timeline", () => {
  it("computes quota and saturation milestones and slices report counts at any draw", () => {
    const report = makeReport();
    const timeline = buildSeedTimeline(report);
    expect(timeline).not.toBeNull();
    expect(timeline!.quotaMilestones).toEqual([
      { draw: 1, groupIds: ["0"] },
      { draw: 8, groupIds: ["1000000"] },
    ]);
    expect(timeline!.satMilestones).toEqual([{ draw: 3, groupIds: ["0"] }]);
    expect(timeline!.fillMilestones).toEqual([{ draw: 3, groupIds: ["0"] }]);
    expect(timeline!.groupMilestones.get("0")).toEqual({
      quotaDraw: 1,
      satDraw: 3,
    });
    expect(timeline!.groupMilestones.get("1000000")).toEqual({
      quotaDraw: 8,
      satDraw: null,
    });

    const atDraw1 = reportAtDraw(report, timeline!, 1);
    expect(
      atDraw1.groups[0]?.buckets[0]?.latestKept?.map((seed) => seed.ordinal),
    ).toEqual([0]);
    expect(atDraw1.groups[1]?.buckets[0]?.latestKept).toEqual([]);

    const atDraw3 = reportAtDraw(report, timeline!, 3);
    expect(atDraw3.searched).toBe(3);
    expect(atDraw3.retained).toBe(2);
    expect(atDraw3.missingKeys).toBe(1);
    expect(atDraw3.groups[0]?.saturated).toBe(true);
    expect(atDraw3.groups[1]?.retained).toBe(0);

    const atDraw8 = reportAtDraw(report, timeline!, 8);
    expect(atDraw8.searched).toBe(8);
    expect(atDraw8.retained).toBe(4);
    expect(atDraw8.missingKeys).toBe(0);
  });

  it("renders exact recentSeeds reasons and falls back cleanly on legacy saved results", () => {
    const recentSeeds: SeedDecision[] = [
      { ordinal: 6, payout: 0n, kept: false, reason: "saturated" },
      { ordinal: 7, payout: 2_000_000n, kept: true, reason: "kept" },
      { ordinal: 8, payout: 5_000_000n, kept: false, reason: "unweighted" },
      { ordinal: 9, payout: null, kept: false, reason: "unclassified" },
    ];
    const withRecent = makeReport({ recentSeeds });
    const timeline = buildSeedTimeline(withRecent)!;
    const activity = recentSeedActivity(withRecent, timeline, 10, 4);
    expect(activity).toEqual([
      {
        draw: 10,
        ordinal: 9,
        seedLabel: "#10",
        seedTag: null,
        payout: null,
        payoutLabel: "Unclassified",
        kept: false,
        kind: "other",
        reason: "unclassified",
        reasonLabel: "Discarded · unclassified",
      },
      {
        draw: 9,
        ordinal: 8,
        seedLabel: "#9",
        seedTag: null,
        payout: 5_000_000n,
        payoutLabel: "5×",
        kept: false,
        kind: "other",
        reason: "unweighted",
        reasonLabel: "Discarded · outside quota",
      },
      {
        draw: 8,
        ordinal: 7,
        seedLabel: "00000008 (#8)",
        seedTag: "00000008",
        payout: 2_000_000n,
        payoutLabel: "2×",
        kept: true,
        kind: "kept",
        reason: "kept",
        reasonLabel: "Selected (Kept)",
      },
      {
        draw: 7,
        ordinal: 6,
        seedLabel: "#7",
        seedTag: null,
        payout: 0n,
        payoutLabel: "No win",
        kept: false,
        kind: "sat",
        reason: "saturated",
        reasonLabel: "Discarded · bucket saturated",
      },
    ]);

    // Legacy saved result without recentSeeds marks non-retained ordinals unavailable.
    const legacy = makeReport();
    const legacyTimeline = buildSeedTimeline(legacy)!;
    const legacyActivity = recentSeedActivity(legacy, legacyTimeline, 10, 4);
    expect(legacyActivity.map((item) => [item.draw, item.reasonLabel])).toEqual(
      [
        [10, "Discarded · reason unavailable"],
        [9, "Discarded · reason unavailable"],
        [8, "Selected (Kept)"],
        [7, "Discarded · reason unavailable"],
      ],
    );
  });

  it("samples retained, missingKeys, and keepRate curve points across the timeline", () => {
    const report = makeReport();
    const timeline = buildSeedTimeline(report)!;
    const curve = sampleDiscoveryCurve(report, timeline, 10, 5);
    expect(curve).toHaveLength(6);
    expect(curve[0]).toEqual({
      draw: 0,
      retained: 0,
      missingKeys: 2,
      keepRate: 0,
    });
    expect(curve.at(-1)).toEqual({
      draw: 10,
      retained: 4,
      missingKeys: 0,
      keepRate: 40,
    });
  });

  it("formats payouts and reasons consistently", () => {
    expect(formatSeedPayout(null)).toBe("Unclassified");
    expect(formatSeedPayout(0n)).toBe("No win");
    expect(formatSeedPayout(2_500_000n)).toBe("2.5×");
    expect(formatDecisionReason("kept")).toBe("Selected (Kept)");
    expect(formatDecisionReason("saturated")).toBe(
      "Discarded · bucket saturated",
    );
    expect(formatDecisionReason("unweighted")).toBe(
      "Discarded · outside quota",
    );
    expect(formatDecisionReason("unclassified")).toBe(
      "Discarded · unclassified",
    );
  });
});

import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { LinesAllocationInput } from "../../model/lines-allocation";
import { starterMix, wagerUnits } from "../../model/live-mix-starter";
import { buildVolatilityMix } from "../../model/volatility-profiles";
import { fraction } from "../../round-contract/allocation-fraction";
import type { GenerationReport } from "../../runs/report";
import { buildRecoveryModel, RunShortfallBreakdown } from "./recovery-model";

const empty = { distinctSeeds: 0, grids: 0, patterns: 0, experiences: 0 };
const hash = "a".repeat(64);

// One payout was never found.
const reportMissing = (payout: bigint): GenerationReport => ({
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
  missingKeys: 1,
  missingProbability: 0.05,
  assignedRtp: 96,
  shortfalls: [],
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
          payout,
          probability: 0.05,
          retentionCap: 2,
          saturated: false,
          diversity: empty,
        },
      ],
    },
  ],
});

it.each<[string, LinesAllocationInput, bigint, string, string, bigint?]>([
  ["starter", starterMix, 100n * wagerUnits, "96%", "35%"],
  [
    "custom",
    buildVolatilityMix("low", fraction(9225n, 10_000n)),
    100n * wagerUnits,
    "92.25%",
    "44%",
  ],
  [
    "100× wager",
    buildVolatilityMix("low", fraction(9225n, 10_000n), {
      wager: 100n * wagerUnits,
    }),
    150n * wagerUnits,
    "92.25%",
    "44%",
    100n * wagerUnits,
  ],
])(
  "states the RTP and hit rate the drop recovery keeps for %s targets",
  (_, targets, payout, rtp, hits, wager) => {
    const report = reportMissing(payout);
    const { railRecovery, commandActions } = buildRecoveryModel({
      source: {
        id: "1".repeat(32),
        seedCount: 10_000,
        maxRetained: 2048,
        failure: "seed_budget",
        retentionPolicy: "per-bucket",
      },
      report,
      targets,
      wager,
      canEditDraft: true,
      retainedFloor: 400,
      busy: false,
      payoutOnly: false,
      onQuickExtend: () => {},
      onOpenExtension: () => {},
      onReclassify: () => {},
      onOpenDropConfirm: () => {},
    });
    const title = `Review unfound payouts to zero out and rebalance to ${rtp} RTP`;
    expect(commandActions?.map((action) => action.title)).toContain(title);
    const { rerender } = render(
      <RunShortfallBreakdown report={report} recovery={railRecovery} />,
    );
    expect(
      screen.getByRole("button", { name: "Drop unfound payouts" }),
    ).toHaveAttribute("title", title);

    rerender(
      <RunShortfallBreakdown
        report={report}
        recovery={railRecovery}
        confirmDropOpen
      />,
    );
    expect(
      screen.getByRole("region", { name: "Confirm target update" }),
    ).toHaveTextContent(
      `Flexible bands rebalance to keep ${rtp} RTP and ${hits} hits`,
    );
  },
);

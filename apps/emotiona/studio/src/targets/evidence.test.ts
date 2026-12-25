import { describe, expect, it } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { TargetRequest } from "../model/round-target-intent";
import { defaultBuyBonusMode } from "../model/wager-modes";
import { fraction } from "../round-contract/allocation-fraction";
import { targetsEvidence } from "./evidence";

const plain = decodeLinesDraft(orchardLines);
const featured = decodeLinesDraft(orchardFreeSpins);

/** Skips decoding, so a mix no edit could commit still reaches the check. */
const evidence = (value: LinesDraft) =>
  targetsEvidence(createStudioDraft(value, () => value, "base"));

function withFeatureTarget(value: LinesDraft, bonus: bigint): LinesDraft {
  const roundTargets: readonly TargetRequest[] = [
    {
      label: "Features",
      constraints: [
        { metric: "bonus", relation: "=", value: fraction(bonus, 100n) },
      ],
    },
  ];
  return { ...value, targets: { ...value.targets, roundTargets } };
}

const attention = (why: string) => ({
  done: false,
  note: "needs attention",
  tone: "attention",
  detail: `Not done: ${why}`,
});

describe("what Targets can prove", () => {
  it.each([
    ["untouched defaults", plain],
    ["a feature game without a feature target", featured],
    ["a feature target below the RTP", withFeatureTarget(featured, 40n)],
  ])("is done for %s", (_label, value) => {
    expect(evidence(value)).toEqual({
      done: true,
      detail: "Done: the payout mix adds up",
    });
  });

  it("names a feature target above the overall RTP", () => {
    expect(evidence(withFeatureTarget(featured, 120n))).toEqual(
      attention("the feature target is above the overall RTP"),
    );
  });

  it("names a feature target in a game without a feature", () => {
    expect(evidence(withFeatureTarget(plain, 40n))).toEqual(
      attention("the feature target has no feature"),
    );
  });

  it("names a wager whose default mix can't be built", () => {
    const buy = defaultBuyBonusMode("free-spins");
    // No payout under the 5,000× cap returns 96% of a 10,000× wager.
    const value = decodeLinesDraft({
      ...featured,
      wagerModes: [{ ...buy, cost: "10000000000" }],
      activeWagerModeId: buy.id,
    });
    expect(evidence(value)).toEqual(
      attention("this wager has no valid targets"),
    );
  });

  it.each([
    [
      "throws",
      {
        ...plain.targets,
        zero: {
          share: { kind: "locked" as const, value: fraction(2n) },
        },
      },
    ],
    [
      "leaves probability unresolved",
      {
        ...plain.targets,
        ranges: plain.targets.ranges.map((range) => ({
          ...range,
          share: { kind: "locked" as const, value: fraction(0n) },
        })),
      },
    ],
    [
      "has no contribution",
      {
        ...plain.targets,
        ranges: plain.targets.ranges.map((range) => ({
          ...range,
          exacts: [],
          remainder: {
            share: { kind: "flexible" as const, value: fraction(1n) },
          },
        })),
      },
    ],
  ])("says the mix does not add up when it %s", (_label, targets) => {
    expect(evidence({ ...plain, targets })).toEqual(
      attention("the payout mix does not add up"),
    );
  });
});

// What a rebalance says about the payouts of the game it returns, checked by
// an independent count of that same game.

import { describe, expect, it } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import { activeLines, decodeLinesDraft } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { generatePaths } from "../model/path-set";
import type { PaytableSettings } from "../model/paytable-model";
import { buildVolatilityMix } from "../model/volatility-profiles";
import { fraction } from "../round-contract/allocation-fraction";
import { synthesizeMatchingGame } from "./game-synthesizer";
import { countRounds } from "./test-rounds";
import { payoutNames } from "./unpaid-payouts";

type PayRule = PaytableSettings["rules"][number];

const starter = decodeLinesDraft(orchardLines);
const orchard: LinesDraft = {
  ...starter,
  targets: buildVolatilityMix("high", fraction(96n, 100n), {
    cap: starter.targets.cap,
  }),
};

/** Orchard Lines with some awards of its own and these rules. */
function orchardWith(
  awards: Readonly<Record<string, string>>,
  rules: readonly PayRule[],
): LinesDraft {
  return {
    ...orchard,
    awards: orchard.awards.map((award) => ({
      ...award,
      multiplier:
        awards[`${award.symbolId}:${award.count}`] ??
        awards[award.count] ??
        award.multiplier,
    })),
    paytable: { increment: "0.1", rules },
  };
}

/** The planned payouts that no round of the game pays. */
function impossible(draft: LinesDraft) {
  const { totals } = countRounds({
    ...draft,
    lines: activeLines(draft.lines),
    cap: Number(draft.targets.cap),
  });
  return buildAllocationLedger(draft.targets).ranges.flatMap(({ exacts }) =>
    exacts
      .filter(({ probability }) => probability.numerator > 0n)
      .map(({ payout }) => payout)
      .filter((payout) => !totals.has(Number(payout))),
  );
}

describe("the payouts a returned game is said to miss", () => {
  it("are right on many paylines, where no award wins alone", () => {
    // More stops than Studio counts, and few enough to count here.
    const { candidate, missing, unpaid } = synthesizeMatchingGame({
      ...orchard,
      strips: orchard.strips.map((strip) =>
        Array.from({ length: 12 }, (_, stop) => strip[stop % strip.length]!),
      ),
      lines: generatePaths(100),
    });
    expect(missing).toEqual(impossible(candidate));
    expect(unpaid, "a sample proves nothing").toBeNull();
  });

  it("follow the highest award when a shorter match pays more", () => {
    const draft = orchardWith(
      { 3: "10", "cherry:4": "0.5", "cherry:5": "1" },
      orchard.awards
        .filter(({ symbolId, count }) => symbolId !== "cherry" || count === 3)
        .map(({ symbolId, count }) => ({ symbolId, count, policy: "Locked" })),
    );
    const { candidate, missing, unpaid } = synthesizeMatchingGame(draft);
    expect(impossible(candidate)).not.toEqual([]);
    expect(missing).toEqual(impossible(candidate));
    expect(unpaid).toContain(`can't pay ${payoutNames(missing)} because`);
  });

  it("are those of the unchanged game when the new awards are rejected", () => {
    const range = (
      count: number,
      min: string,
      max: string,
      increment: string,
    ): PayRule => ({
      symbolId: "seven",
      count,
      policy: "Bounded",
      min,
      max,
      increment,
      independent: true,
    });
    const draft = orchardWith({ "seven:4": "10.5", "seven:5": "10.5" }, [
      range(4, "10.25", "11", "0.25"),
      range(5, "10.5", "11.1", "0.3"),
    ]);
    const { candidate, missing, unpaid, warnings } =
      synthesizeMatchingGame(draft);
    expect(warnings.join()).toContain("rejected by validation");
    expect(impossible(candidate)).not.toEqual([]);
    expect(missing).toEqual(impossible(candidate));
    expect(unpaid).toContain(`can't pay ${payoutNames(missing)} because`);
  });
});

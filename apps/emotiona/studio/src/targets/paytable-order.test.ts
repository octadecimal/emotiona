// Setting one award locks it, often above awards that should pay more. A
// rebalance then puts the paytable back in order, as the editor counts it.

import { describe, expect, it } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import { activeLines, decodeLinesDraft, tiers } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  minimalLines,
  orchardLines,
  orchardQuick,
} from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { editPay, payRowIssues } from "../model/paytable-model";
import { pocketFreeSpins, pocketLines } from "../model/pocket-lines";
import { cascadeTemple, vaultHoldSpin } from "../model/showcase-starters";
import {
  VOLATILITY_PROFILES,
  buildVolatilityMix,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { fraction } from "../round-contract/allocation-fraction";
import { synthesizeMatchingGame } from "./game-synthesizer";
import { countRounds } from "./test-rounds";

type Award = readonly [symbolId: string, count: number, multiplier: string];

const orchard = decodeLinesDraft(orchardLines);
const profiles = VOLATILITY_PROFILES.map(({ id }) => id);

function withProfile(draft: LinesDraft, profile: VolatilityProfileId) {
  const { cap } = draft.targets;
  return {
    ...draft,
    targets: buildVolatilityMix(profile, fraction(96n, 100n), { cap }),
  };
}

/** Sets and locks an award, as moving its slider or asking the chat does. */
const lock = (draft: LinesDraft, [symbolId, count, amount]: Award) =>
  editPay(
    draft,
    { symbolId, count },
    {
      policy: "Locked",
      amount,
      increment: "",
      min: "",
      max: "",
      preference: "amount",
    },
  );

const awardOf = (draft: LinesDraft, symbolId: string, count: number) =>
  Number(
    draft.awards.find(
      (award) => award.symbolId === symbolId && award.count === count,
    )?.multiplier,
  );

/** The pairs of awards of which the one that should pay less pays more. */
function outOfOrder({ symbols, awards }: LinesDraft) {
  const tierOf = (id: string) =>
    tiers.indexOf(symbols.find((symbol) => symbol.id === id)?.tier ?? "Low");
  return awards.flatMap((low) =>
    awards
      .filter(
        (high) =>
          (low.symbolId === high.symbolId
            ? low.count < high.count
            : low.count === high.count &&
              tierOf(low.symbolId) < tierOf(high.symbolId)) &&
          Number(low.multiplier) > Number(high.multiplier),
      )
      .map(
        (high) =>
          `${low.symbolId} ${low.count} above ${high.symbolId} ${high.count}`,
      ),
  );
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

const rows = (draft: LinesDraft) => [...payRowIssues(draft).keys()];

// Each breaks the order of a tier or of ties. The last starters stop at 10×.
const locked: readonly (readonly [string, LinesDraft, readonly Award[]])[] = [
  [
    "Orchard Lines",
    orchard,
    [
      ["cherry", 5, "10"],
      ["bell", 4, "12"],
    ],
  ],
  [
    "Orchard Quick",
    decodeLinesDraft(orchardQuick),
    [
      ["cherry", 5, "10"],
      ["bell", 4, "12"],
    ],
  ],
  [
    "Minimal Lines",
    decodeLinesDraft(minimalLines),
    [
      ["cherry", 5, "10"],
      ["bell", 4, "12"],
    ],
  ],
  ["Pocket Lines", decodeLinesDraft(pocketLines), [["cherry", 3, "4"]]],
  [
    "Orchard Free Spins",
    decodeLinesDraft(orchardFreeSpins),
    [
      ["cherry", 5, "10"],
      ["bell", 4, "5"],
    ],
  ],
  ["Pocket Free Spins", decodeLinesDraft(pocketFreeSpins), [["lemon", 3, "4"]]],
  [
    "Cascade Temple",
    decodeLinesDraft(cascadeTemple),
    [
      ["leaf", 5, "10"],
      ["chalice", 4, "5"],
    ],
  ],
  [
    "Vault Hold & Spin",
    decodeLinesDraft(vaultHoldSpin),
    [
      ["key", 5, "10"],
      ["vault", 4, "5"],
    ],
  ],
];

describe.each(
  locked.flatMap(([name, draft, awards]) =>
    awards.map((award) => ({ name, draft, award })),
  ),
)("$name with $award locked", ({ draft, award }) => {
  it.each(profiles)("comes back in order for %s volatility", (profile) => {
    const start = withProfile(lock(draft, award), profile);
    expect(outOfOrder(start)).not.toEqual([]);
    const { candidate, missing, warnings } = synthesizeMatchingGame(start);
    expect(outOfOrder(candidate)).toEqual([]);
    expect(rows(candidate)).toEqual([]);
    expect(warnings.join()).not.toContain("out of order");
    expect(awardOf(candidate, award[0], award[1])).toBe(Number(award[2]));
    // Order comes first, and what that costs is named.
    expect(missing).toEqual(impossible(candidate));
  });
});

describe("a rebalance without locks", () => {
  it.each(profiles)(
    "keeps the trigger symbol's row in order for %s volatility",
    (profile) => {
      const { candidate } = synthesizeMatchingGame(
        withProfile(decodeLinesDraft(orchardFreeSpins), profile),
      );
      expect(outOfOrder(candidate)).toEqual([]);
      expect(rows(candidate)).toEqual([]);
    },
  );

  it.each(profiles)(
    "keeps Seven above Diamond for %s volatility",
    (profile) => {
      const { candidate, missing } = synthesizeMatchingGame(
        withProfile(orchard, profile),
      );
      // Both are Premium, and Seven pays more to start with.
      for (const count of [3, 5])
        expect(awardOf(candidate, "seven", count)).toBeGreaterThanOrEqual(
          awardOf(candidate, "diamond", count),
        );
      expect(missing).toEqual([]);
    },
  );
});

describe("locks that no order allows", () => {
  it.each([
    [
      "two locks",
      orchard,
      [
        ["cherry", 5, "30"],
        ["seven", 5, "12"],
      ],
    ],
    [
      "a lock above the maximum win",
      decodeLinesDraft(orchardFreeSpins),
      [["bell", 4, "12"]],
    ],
  ] as const)("put no other row out of order with %s", (_, draft, awards) => {
    for (const profile of profiles) {
      const start = withProfile(awards.reduce(lock, draft), profile);
      const { candidate, warnings } = synthesizeMatchingGame(start);
      expect(rows(start)).toEqual(expect.arrayContaining(rows(candidate)));
      expect(outOfOrder(start)).toEqual(
        expect.arrayContaining(outOfOrder(candidate)),
      );
      expect(warnings).toContain(
        "The paytable's locks and limits keep some awards out of order. The rebalance put no others out of order.",
      );
    }
  });
});

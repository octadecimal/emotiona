import { fraction } from "../targets/allocation-fraction";
import { noWin, share, wagerUnits, zero } from "../targets/live-mix-starter";
import type { PayoutRangeInput } from "../targets/lines-allocation";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";

const symbols = orchardLines.symbols.filter(
  ({ id }) => id === "cherry" || id === "lemon",
);
const strip = ["cherry", "cherry", "lemon", "lemon"];

function range(
  lower: bigint,
  upper: bigint,
  points: readonly bigint[],
): PayoutRangeInput {
  const total = points.reduce((sum, value) => sum + value, 0n);
  return {
    lower: lower * wagerUnits,
    upper: upper * wagerUnits,
    share: share(fraction(total, 100n)),
    exacts: points.map((value, index) => ({
      payout: (lower + BigInt(index)) * wagerUnits,
      share: share(fraction(value, total)),
      minima: { distinctSeeds: 2 },
    })),
    remainder: { share: share(zero) },
  };
}

// Short cyclic strips make exact natural enumeration practical. Two enabled
// lines can each pay, including when their highest qualifying awards differ.
export const pocketLines: LinesDraft = {
  symbols,
  strips: Array.from({ length: 5 }, () => [...strip]),
  lines: orchardLines.lines.filter(({ id }) => id === "top" || id === "middle"),
  awards: symbols.flatMap(({ id }) =>
    ["1", "2", "3"].map((multiplier, index) => ({
      symbolId: id,
      count: index + 3,
      multiplier,
    })),
  ),
  targets: {
    cap: 8n * wagerUnits,
    zero: { share: share(noWin, "locked"), minima: { distinctSeeds: 2 } },
    ranges: [
      {
        lower: 1n,
        upper: wagerUnits,
        share: share(zero, "locked"),
        exacts: [],
        remainder: { share: share(zero) },
      },
      range(1n, 2n, [7n]),
      range(2n, 4n, [7n, 9n]),
      range(4n, 8n, [12n]),
    ],
  },
};

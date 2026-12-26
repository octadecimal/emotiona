import type { Problem } from "../contract/index.ts";
import { valuesOf, wholePath, type FoundBlock } from "../graph/index.ts";

const inTheMath = 52;

/** Where a recorded event has a symbol: a win's, or one cell of the grid. */
const symbol = /\.symbolId$|\.payload\.columns\.[^.]+\.[^.]+$/;

/** The symbols that conditions compare a recorded one with, and the math does not have. */
export function symbolProblems(
  blocks: readonly FoundBlock[],
  symbols: readonly string[],
): Problem[] {
  return blocks.flatMap(({ block, at, items }) => {
    if (block.block !== "if") return [];
    const sides = valuesOf(block);
    const compared = sides.some(
      ([, value]) =>
        "from" in value && symbol.test(wholePath(value.from, items)),
    );
    if (!compared) return [];
    return sides.flatMap(([where, value]): Problem[] =>
      "value" in value &&
      typeof value.value === "string" &&
      !symbols.includes(value.value)
        ? [
            {
              rule: inTheMath,
              at: `${at}/${where}`,
              message: `The math has no symbol "${value.value}". It has ${symbols.join(", ")}.`,
            },
          ]
        : [],
    );
  });
}

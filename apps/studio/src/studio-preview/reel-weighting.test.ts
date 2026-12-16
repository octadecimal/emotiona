import { expect, test } from "vitest";
import { decodeLinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { regenerateReel, reelWeightRows } from "./reel-weighting";

const alternating = ["cherry", "bell", "cherry", "bell", "cherry", "bell"];
const draft = decodeLinesDraft({
  ...orchardLines,
  strips: [alternating, ...orchardLines.strips.slice(1)],
  lockedStops: [
    { reel: 0, stop: 0 },
    { reel: 0, stop: 5 },
  ],
  reelConstraints: [{ reel: 0, counts: [{ symbolId: "bell", count: 3 }] }],
});

test("allocates counts with stable symbol-ID ties and preserves position and count locks", () => {
  const rows = reelWeightRows(draft, 0).map((row) => ({
    ...row,
    weight: ["cherry", "diamond"].includes(row.symbolId) ? 1 : 0,
  }));
  const strip = regenerateReel(draft, 0, rows).strips[0];
  expect(strip?.[0]).toBe("cherry");
  expect(strip?.[5]).toBe("bell");
  expect(strip?.filter((id) => id === "bell")).toHaveLength(3);
  expect(strip?.filter((id) => id === "cherry")).toHaveLength(2);
  expect(strip?.filter((id) => id === "diamond")).toHaveLength(1);
});

test("honors cyclic separation, stacks and every visible window", () => {
  const value = decodeLinesDraft({
    ...draft,
    strips: [
      ["cherry", "bell", "bell", "bell", "bell", "cherry"],
      ...draft.strips.slice(1),
    ],
    reelConstraints: [],
  });
  const rows = reelWeightRows(value, 0).map((row) => ({
    ...row,
    weight: row.symbolId === "cherry" ? 1 : row.symbolId === "bell" ? 2 : 0,
  }));
  const constrained = rows.map((row) =>
    row.symbolId === "cherry" ? { ...row, maxStack: 1 } : row,
  );
  expect(() => regenerateReel(value, 0, constrained)).toThrow(
    /no cyclic arrangement/i,
  );
  expect(() =>
    regenerateReel(
      value,
      0,
      constrained.map((row) =>
        row.symbolId === "cherry" ? { ...row, minSeparation: 3 } : row,
      ),
    ),
  ).toThrow(/infeasible/i);

  const unlocked = { ...value, lockedStops: [] };
  const visible = rows.map((row) =>
    row.symbolId === "cherry" ? { ...row, maxVisible: 1 } : row,
  );
  const strip = regenerateReel(unlocked, 0, visible).strips[0] ?? [];
  expect(strip.filter((id) => id === "cherry")).toHaveLength(2);
  const doubled = [...strip, ...strip];
  for (let start = 0; start < strip.length; start++) {
    expect(
      doubled.slice(start, start + 3).filter((id) => id === "cherry").length,
    ).toBeLessThanOrEqual(1);
  }
});

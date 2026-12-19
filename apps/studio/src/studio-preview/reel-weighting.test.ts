import { expect, test } from "vitest";
import { decodeLinesDraft, resizeDraftDimensions } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import {
  clearArrangementLimits,
  decodeReelWeights,
  hasArrangementLimits,
  regenerateReel,
  reelWeightRows,
} from "./reel-weighting";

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

test("bounds expensive separation scans and supports an easy long arrangement", () => {
  const length = 4096;
  const last = length - 1;
  const opposite = length / 2 - 1;
  const pinnedCherry = { reel: 0, stop: last };
  const stripWithCherries = (other: number) =>
    Array.from({ length }, (_, stop) =>
      stop === last || stop === other ? "cherry" : "bell",
    );
  const easy = decodeLinesDraft({
    ...draft,
    strips: [stripWithCherries(opposite), ...draft.strips.slice(1)],
    lockedStops: [pinnedCherry],
    reelConstraints: [{ reel: 0, counts: [{ symbolId: "cherry", count: 2 }] }],
  });
  const rows = reelWeightRows(easy, 0).map((row) => ({
    ...row,
    weight: Number(row.symbolId === "bell" || row.symbolId === "cherry"),
    minSeparation: row.symbolId === "cherry" ? opposite : 0,
  }));
  expect(regenerateReel(easy, 0, rows).strips[0]).toEqual(easy.strips[0]);

  // The pinned Cherry needs its only opposite stop, now pinned to Bell.
  const hard = decodeLinesDraft({
    ...easy,
    strips: [stripWithCherries(0), ...easy.strips.slice(1)],
    lockedStops: [pinnedCherry, { reel: 0, stop: opposite }],
  });
  expect(() => regenerateReel(hard, 0, rows)).toThrow(
    /arrangement search.*feasibility is unresolved/i,
  );
});

test("evaluates per-reel maxVisible limits and windows on tall and staggered grids", () => {
  const staggered = resizeDraftDimensions(
    decodeLinesDraft(orchardLines),
    { reels: 5, rows: 5 },
    { heights: [2, 4, 5, 4, 2], inactive: [] },
  );

  // Reel 0 (height 2): maxVisible=2 is unrestricted; Reel 2 (height 5): maxVisible=3 IS restricted
  const rowMax2 = {
    symbolId: "cherry",
    weight: 10,
    minSeparation: 0,
    maxStack: 4096,
    maxVisible: 2,
  };
  const rowMax3 = { ...rowMax2, maxVisible: 3 };
  const rowMax5 = { ...rowMax2, maxVisible: 5 };
  expect(hasArrangementLimits(rowMax2, 2)).toBe(false);
  expect(hasArrangementLimits(rowMax3, 3)).toBe(false);
  expect(hasArrangementLimits(rowMax3, 5)).toBe(true);
  expect(hasArrangementLimits(rowMax5, 5)).toBe(false);

  // reelWeightRows defaults maxVisible to each reel's actual height
  expect(reelWeightRows(staggered, 0)[0]?.maxVisible).toBe(2);
  expect(reelWeightRows(staggered, 2)[0]?.maxVisible).toBe(5);

  // decodeReelWeights rejects maxVisible > reelHeight on reel 0 (height 2) but accepts 5 on reel 2 (height 5)
  expect(() =>
    decodeReelWeights([{ reel: 0, rows: [rowMax3] }], staggered),
  ).toThrow(/visible limits/iu);
  expect(
    decodeReelWeights([{ reel: 2, rows: [rowMax5] }], staggered)[0]?.rows[0]
      ?.maxVisible,
  ).toBe(5);

  // regenerateReel enforces a 5-stop sliding window on reel 2 (height 5)
  const tallDraft = decodeLinesDraft({
    ...staggered,
    lockedStops: [],
    reelConstraints: [],
    strips: staggered.strips.map((strip, idx) =>
      idx === 2
        ? [
            "cherry",
            "bell",
            "bell",
            "bell",
            "bell",
            "cherry",
            "bell",
            "bell",
            "bell",
            "bell",
          ]
        : strip,
    ),
  });
  const tallRows = reelWeightRows(tallDraft, 2).map((row) => ({
    ...row,
    weight: row.symbolId === "cherry" ? 1 : row.symbolId === "bell" ? 4 : 0,
    maxVisible: row.symbolId === "cherry" ? 1 : 5,
  }));
  const regenerated = regenerateReel(tallDraft, 2, tallRows);
  const strip2 = regenerated.strips[2] ?? [];
  const doubled = [...strip2, ...strip2];
  for (let start = 0; start < strip2.length; start++) {
    expect(
      doubled.slice(start, start + 5).filter((id) => id === "cherry").length,
    ).toBeLessThanOrEqual(1);
  }

  // clearArrangementLimits resets reel 2 back to maxVisible = 5
  const cleared = clearArrangementLimits(regenerated, 2);
  expect(
    cleared.reelWeights
      ?.find((entry) => entry.reel === 2)
      ?.rows.some((row) => hasArrangementLimits(row, 5)),
  ).toBe(false);
});

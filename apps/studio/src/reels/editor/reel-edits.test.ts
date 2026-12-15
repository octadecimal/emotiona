import { describe, expect, it } from "vitest";
import { applyReelEdit } from "./reel-edits";
import type { ReelEdit, ReelStrips } from "./reel-edits";

const first = Object.freeze(["A", "A", "B", "B"]);
const second = Object.freeze(["B", "A"]);
const strips: ReelStrips = Object.freeze([first, second]);

describe("applyReelEdit", () => {
  it("moves a duplicate to its exact position and back without mutating either reel", () => {
    const moved = applyReelEdit(strips, 2, {
      type: "move",
      reel: 0,
      index: 0,
      to: 2,
    });
    expect(moved).toEqual([["A", "B", "A", "B"], second]);
    expect(moved[1]).toBe(second);
    expect(
      applyReelEdit(moved, 2, { type: "move", reel: 0, index: 2, to: 0 }),
    ).toEqual(strips);
    expect(first).toEqual(["A", "A", "B", "B"]);
  });

  it("preserves draft identity for invalid positions and edits with no change in order", () => {
    const invalid: ReelEdit[] = [
      { type: "move", reel: 0, index: 0, to: 4 },
      { type: "move", reel: 0, index: 0, to: 0 },
      { type: "move", reel: 0, index: 0, to: 1 },
      { type: "delete", reel: 2, index: 0 },
      { type: "delete", reel: 0, index: -1 },
      { type: "insert", reel: 0, index: 0.5, symbol: "B" },
      { type: "replace", reel: 0, index: 0, symbol: "A" },
    ];
    for (const edit of invalid)
      expect(applyReelEdit(strips, 2, edit)).toBe(strips);
  });

  it("permits deleting down to the visible row count and refuses a shorter reel", () => {
    const edit: ReelEdit = { type: "delete", reel: 1, index: 0 };
    expect(applyReelEdit(strips, 2, edit)).toBe(strips);
    const next = applyReelEdit(strips, 2, {
      type: "insert",
      reel: 1,
      index: 1,
      symbol: "A",
    });
    expect(next).toEqual([first, ["B", "A", "A"]]);
    expect(applyReelEdit(next, 2, edit)).toEqual([first, ["A", "A"]]);
  });
});

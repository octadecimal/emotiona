import { describe, expect, it } from "vitest";
import { maxComposedLines } from "../round-contract/composed";
import { isActive, type Layout } from "../round-contract/topology";
import {
  generatePaths,
  maxLineSetCount,
  mirrorPath,
  pathCoverage,
  pathPreset,
  possiblePathCount,
  unusedPath,
} from "./path-set";

describe("path-set variable dimensions and layout-aware generation", () => {
  it("preserves classic 5×3 presets, coverage, and limits", () => {
    expect(possiblePathCount()).toBe(243);
    expect(maxLineSetCount()).toBe(243);

    const five = pathPreset(5);
    expect(five).toHaveLength(5);
    expect(five.map((line) => line.id)).toEqual([
      "middle",
      "top",
      "bottom",
      "valley",
      "peak",
    ]);

    expect(pathPreset(10)).toHaveLength(10);
    expect(pathPreset(20)).toHaveLength(20);
    expect(pathCoverage(five)).toHaveLength(15);
    expect(mirrorPath([0, 1, 2, 1, 0])).toEqual([2, 1, 0, 1, 2]);
  });

  it("generates up to 1024 distinct paths on 7×7 and 8×8 without blocking", () => {
    const dim7 = { reels: 7, rows: 7 };
    const dim8 = { reels: 8, rows: 8 };
    expect(possiblePathCount(dim7)).toBe(7 ** 7);
    expect(possiblePathCount(dim8)).toBe(8 ** 8);
    expect(maxLineSetCount(dim8)).toBe(maxComposedLines);

    const start = performance.now();
    const lines7 = generatePaths(250, dim7);
    const lines8 = generatePaths(maxComposedLines, dim8);
    const elapsed = performance.now() - start;

    expect(lines7).toHaveLength(250);
    expect(new Set(lines7.map((line) => line.rows.join(","))).size).toBe(250);
    expect(lines7.every((line) => line.rows.length === 7)).toBe(true);

    expect(lines8).toHaveLength(maxComposedLines);
    expect(new Set(lines8.map((line) => line.rows.join(","))).size).toBe(
      maxComposedLines,
    );
    expect(lines8.every((line) => line.rows.length === 8)).toBe(true);
    expect(elapsed).toBeLessThan(2000);

    expect(() => generatePaths(maxComposedLines + 1, dim8)).toThrow(
      `Enter a whole number from 1 to ${maxComposedLines}.`,
    );

    const nextUnused = unusedPath(lines8, dim8);
    expect(nextUnused).toBeDefined();
    expect(nextUnused).toHaveLength(8);
    expect(
      lines8.some((line) => line.rows.join(",") === nextUnused?.join(",")),
    ).toBe(false);
  });

  it("snaps presets, generated paths, unusedPath, and Mirror ↕ to active layout cells", () => {
    const dimensions = { reels: 5, rows: 5 };
    const staggered: Layout = {
      heights: [3, 4, 5, 4, 3],
      inactive: [
        [2, 2],
        [0, 1],
      ],
    };

    expect(possiblePathCount(dimensions, staggered)).toBe(2 * 4 * 4 * 4 * 3);

    const preset = pathPreset(20, dimensions, staggered);
    expect(preset).toHaveLength(20);
    for (const line of preset) {
      expect(line.rows).toHaveLength(5);
      line.rows.forEach((row, reel) => {
        expect(isActive(staggered, [reel, row])).toBe(true);
      });
    }

    const generated = generatePaths(50, dimensions, staggered);
    expect(generated).toHaveLength(50);
    expect(new Set(generated.map((line) => line.rows.join(","))).size).toBe(50);
    for (const line of generated) {
      line.rows.forEach((row, reel) => {
        expect(isActive(staggered, [reel, row])).toBe(true);
      });
    }

    const mirrored = mirrorPath([0, 0, 2, 3, 2], dimensions, staggered);
    expect(mirrored).toHaveLength(5);
    mirrored.forEach((row, reel) => {
      expect(isActive(staggered, [reel, row])).toBe(true);
    });
    // Row 0 on reel 1 (height 4, active 0..3): 5 - 1 - 0 = 4 -> snapped to 3.
    expect(mirrored[1]).toBe(3);
    // Row 3 on reel 3 (height 4, active 0..3): 5 - 1 - 3 = 1 -> active 1.
    expect(mirrored[3]).toBe(1);

    const coverage = pathCoverage(generated, dimensions);
    expect(coverage).toHaveLength(25);
    expect(coverage[2 * 5 + 2]).toBe(0);
    expect(coverage[1 * 5 + 0]).toBe(0);
  });

  it("exhausts small grids cleanly in unusedPath and enforces max count", () => {
    const tiny = { reels: 2, rows: 2 };
    expect(possiblePathCount(tiny)).toBe(4);
    const allFour = generatePaths(4, tiny);
    expect(allFour).toHaveLength(4);
    expect(unusedPath(allFour, tiny)).toBeUndefined();
    expect(() => generatePaths(5, tiny)).toThrow(
      "Enter a whole number from 1 to 4.",
    );
  });
});

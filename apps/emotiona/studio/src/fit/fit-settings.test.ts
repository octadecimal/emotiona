import { describe, expect, it } from "vitest";
import {
  defaultGeneticScope,
  fitBlockReason,
  fitCountScope,
  geneticBlockReason,
} from "./fit-settings";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";

describe("fit-settings grid dimension support", () => {
  it("blocks legacy v1 lattice fitting on non-5x3 grids while allowing Genetic v2", () => {
    const starter = decodeLinesDraft(orchardLines);
    expect(fitBlockReason(starter)).toBeUndefined();

    for (const dims of [
      { reels: 3, rows: 3 },
      { reels: 6, rows: 4 },
      { reels: 7, rows: 7 },
    ]) {
      const resized = resizeDraftDimensions(starter, dims);
      expect(fitBlockReason(resized)).toMatch(
        /5×3.*Genetic|lines-optimizer-v2/iu,
      );
      expect(
        fitBlockReason(resized, {
          kind: "distribution",
          feature: false,
          symbolId: "cherry",
        }),
      ).toMatch(/5×3.*Genetic|lines-optimizer-v2/iu);
      expect(
        geneticBlockReason(resized, defaultGeneticScope(resized)),
      ).toBeUndefined();
    }
  });

  it("evaluates fitCountScope arrangement exclusions against per-reel layout heights", () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [2, 4, 5, 4, 2], inactive: [] },
    );
    const withWeights = decodeLinesDraft({
      ...staggered,
      reelWeights: [
        {
          // Reel 0 height is 2: maxVisible = 2 is unrestricted (should be included)
          reel: 0,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 2,
            },
          ],
        },
        {
          // Reel 2 height is 5: maxVisible = 3 IS a restriction (should be excluded)
          reel: 2,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 3,
            },
          ],
        },
      ],
    });

    const scope = fitCountScope(withWeights, {
      kind: "all",
      awards: false,
      reels: true,
    });
    expect(scope.included).toContain(0);
    expect(scope.excluded).toEqual([2]);
  });
});

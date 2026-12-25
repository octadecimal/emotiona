import { describe, expect, it } from "vitest";
import { stripArrangementSpec } from "./fit-variants";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";

describe("fit-variants per-reel arrangement limits", () => {
  it("preserves maxVisible >= 3 on tall reels and ignores unrestricted maxVisible on short staggered reels", () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [2, 4, 5, 4, 2], inactive: [] },
    );
    const configured = decodeLinesDraft({
      ...staggered,
      reelWeights: [
        {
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
          reel: 2,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 3,
            },
            {
              symbolId: "bell",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 5,
            },
          ],
        },
      ],
    });

    // Reel 0 (height 2): maxVisible = 2 is unrestricted -> omitted from limits
    expect(stripArrangementSpec(configured, 0).limits).toEqual([]);
    // Reel 2 (height 5): maxVisible = 3 IS active -> preserved; maxVisible = 5 is unrestricted -> omitted
    expect(stripArrangementSpec(configured, 2).limits).toEqual([
      {
        symbolId: "cherry",
        minSeparation: 0,
        maxStack: 4096,
        maxVisible: 3,
      },
    ]);
  });
});

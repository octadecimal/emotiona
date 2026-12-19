import { describe, expect, it } from "vitest";
import { createStudioDraft } from "./draft";
import { decodeLinesDraft, resizeDraftDimensions } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { reelViewing } from "./reel-viewing";

describe("reel-viewing dimension changes", () => {
  it("resizes centers and clamps activeReel when reel count shrinks or expands", () => {
    const starter = decodeLinesDraft(orchardLines);
    const draft = createStudioDraft(starter, decodeLinesDraft, "base");
    const view = reelViewing(draft);
    view.activeReel.set(4);
    expect(view.centers.get()).toHaveLength(5);

    // Shrink 5x3 -> 3x3 (same per-reel strip lengths, fewer reels)
    draft.edit("Resize to 3×3", (value) =>
      resizeDraftDimensions(value, { reels: 3, rows: 3 }),
    );
    expect(view.centers.get()).toHaveLength(3);
    expect(view.activeReel.get()).toBe(2);

    // Expand 3x3 -> 6x4
    draft.edit("Resize to 6×4", (value) =>
      resizeDraftDimensions(value, { reels: 6, rows: 4 }),
    );
    expect(view.centers.get()).toHaveLength(6);
    expect(view.activeReel.get()).toBe(2);
  });
});

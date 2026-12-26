import { describe, expect, it } from "vitest";
import { rtpNote } from "./copy";

const note = (target: string) =>
  `Natural RTP counts every reel stop as equally likely. The finished game is fitted to your ${target} target.`;

describe("the Natural RTP note", () => {
  it.each([
    [11.6, 96, "96%"],
    [97.2, 94.5, "94.5%"],
  ])("names the game's own target", (natural, target, shown) => {
    expect(rtpNote(natural, target)).toBe(note(shown));
  });

  it("says nothing when the figure is at the target", () => {
    expect(rtpNote(96.001, 96)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { connectedNote, defaultNote, rtpNote } from "./copy";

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

describe("the model that answers", () => {
  const notice = "Free models may log what you send or train on it.";

  it("is named for what it is once connected", () => {
    const paid = connectedNote(false, false);
    expect(paid).toContain("on the default paid model.");
    expect(paid).not.toContain(notice);
    expect(connectedNote(false, true)).toContain(
      "on the paid model you chose.",
    );
    for (const free of [connectedNote(true, false), connectedNote(true, true)])
      expect(free).toContain(`on a free model. Paid models`);
    expect(connectedNote(true, false)).toContain(notice);
    // Not known: nothing is claimed, and the notice stays.
    expect(connectedNote(undefined, true)).toMatch(
      /^Connected to OpenRouter\. /u,
    );
    expect(connectedNote(undefined, true)).toContain(notice);
  });

  it("is said to be paid before connecting, unless a free one stands in", () => {
    for (const free of [false, undefined])
      expect(defaultNote(free)).toBe(
        "The default model is paid from your own OpenRouter credit, about a tenth of a cent a message; free models are in the menu.",
      );
    expect(defaultNote(true)).toBe("The default model is free now.");
  });
});

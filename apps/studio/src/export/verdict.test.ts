import { describe, expect, it } from "vitest";
import { exportVerdict, type VerdictFacts } from "./verdict";

const ready: VerdictFacts = {
  checks: "verified",
  match: "matches",
  kind: "verified",
  blocked: false,
  blocker: undefined,
  unsaved: undefined,
  flow: "idle",
};
const verdict = (facts: Partial<VerdictFacts> = {}) =>
  exportVerdict({ ...ready, ...facts });

describe("exportVerdict", () => {
  it("offers the download when saved and matching", () => {
    const result = verdict();
    expect(result.heading).toBe("Verified");
    expect(result.mark).toBe("passed");
    expect(result.matches).toBe(true);
    expect(result.action).toEqual({
      intent: "download",
      label: "Verify and download",
    });
    expect(result.mismatch).toBeUndefined();
    expect(result.save).toBeUndefined();
  });

  it.each([
    ["never", "Never saved", "This game has never been saved."],
    ["edits", "Unsaved edits", "Your draft has unsaved edits."],
  ] as const)("asks to save a %s draft", (unsaved, reason, detail) => {
    const result = verdict({ unsaved });
    expect(result.action).toMatchObject({
      label: "Save and download",
      reason: { tone: "attention", text: reason },
    });
    expect(result.save).toMatchObject({ title: "Save to download", detail });
  });

  it.each([
    ["plan", "Verified for an earlier plan", "Payout plan changed"],
    ["version", "Verified for an earlier version", "Math changed"],
  ] as const)("marks a %s mismatch", (match, heading, title) => {
    const result = verdict({ match, unsaved: "edits" });
    expect(result.heading).toBe(heading);
    expect(result.mark).toBe("attention");
    expect(result.mismatch).toMatchObject({
      title: `${title} since this run`,
      detail: "You can still download this earlier result.",
      generate: true,
    });
    expect(result.save?.detail).toContain("the archive holds this run");
    expect(result.action.label).toBe("Save and download");
  });

  it.each(["unconfirmed", "checking"] as const)(
    "keeps the checks' heading while the match is %s",
    (match) => {
      const result = verdict({ match });
      expect(result.heading).toBe("Verified");
      expect(result.mark).toBe("passed");
      expect(result.mismatch?.tone).toBe("skipped");
    },
  );

  it("puts a blocker before the checks and the save", () => {
    const result = verdict({
      blocker: { kind: "conflict", reason: "Changed in another tab" },
      blocked: true,
      checks: "invalid",
      unsaved: "edits",
    });
    expect(result.action.label).toBe("Review save conflict");
    expect(result.save?.title).toBe("Resolve the save conflict");
  });

  it("reviews a pending edit and names archived games", () => {
    const pending = verdict({
      blocker: { kind: "pending", reason: "Unapplied Paytable award" },
    });
    expect(pending.action.label).toBe("Review edit");
    expect(pending.save?.title).toBe("Apply or discard your edit to download");
    expect(
      verdict({
        blocker: { kind: "archived", reason: "This game is archived" },
      }).save?.title,
    ).toBe("This game is archived");
  });

  it("sends blocked checks to Generate without repeating it", () => {
    const result = verdict({
      checks: "invalid",
      blocked: true,
      match: "plan",
      unsaved: "never",
    });
    expect(result.heading).toBe("Invalid for an earlier plan");
    expect(result.mark).toBe("failed");
    expect(result.action.label).toBe("Go to Generate");
    expect(result.mismatch).toMatchObject({ detail: "", generate: false });
    expect(result.save).toBeUndefined();
  });

  it("downloads the Development package of an Incomplete run", () => {
    const result = verdict({
      checks: "incomplete",
      kind: "development",
      unsaved: "never",
    });
    expect(result.heading).toBe("Incomplete");
    expect(result.action.label).toBe("Save and download");
  });

  it.each([
    ["saving", "Saving…", "Saving your draft…"],
    ["checking", "Verifying package…", "Checking the package…"],
    ["save-failed", "Save and download", "The draft did not save"],
    ["check-failed", "Retry download", "The package did not download"],
    ["done", "Verify and download", "Package download started"],
  ] as const)("reports %s in the save row", (flow, label, title) => {
    const result = verdict({
      flow,
      unsaved: flow === "save-failed" ? "edits" : undefined,
    });
    expect(result.action.label).toBe(label);
    expect(result.save?.title).toBe(title);
  });

  it("drops a failed save once the draft is saved another way", () => {
    expect(verdict({ flow: "save-failed" }).save).toBeUndefined();
  });
});

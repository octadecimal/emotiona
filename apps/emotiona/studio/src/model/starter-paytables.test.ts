import { describe, expect, it } from "vitest";
import { studioRegistry } from "../studio/production";
import { enabledModes, resolveModeDraft } from "./mode-overrides";
import { orchardFreeSpins } from "./orchard-free-spins";
import { editPay, payRowIssues } from "./paytable-model";

const starters = [
  ...(studioRegistry.blankSource ? [studioRegistry.blankSource] : []),
  ...studioRegistry.sources,
  ...(studioRegistry.tourSource ? [studioRegistry.tourSource] : []),
];

describe("starter paytables", () => {
  it.each(starters.map((source) => [source.id, source] as const))(
    "%s opens without progression warnings in any mode",
    (_, source) => {
      const draft = studioRegistry.decode(source.input());
      for (const { id } of enabledModes(draft))
        expect(
          [...payRowIssues(resolveModeDraft(draft, id).draft)],
          id,
        ).toEqual([]);
    },
  );

  it("still warns about an impossible row until it is corrected", () => {
    const cell = { symbolId: "diamond", count: 3 };
    const lock = {
      policy: "Locked",
      increment: "",
      amount: "4",
      min: "",
      max: "",
      preference: "amount",
    } as const;
    const broken = editPay(orchardFreeSpins, cell, lock);
    expect(payRowIssues(broken).get("diamond")?.message).toContain(
      "Diamond has no feasible progression at 3 matches",
    );
    const corrected = editPay(broken, cell, { ...lock, amount: "2" });
    expect(payRowIssues(corrected).has("diamond")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { fitSession } from "../../fit/fit-session";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { setUntilTarget } from "./optimize";

const open = () => createStudioDraft(orchardLines, decodeLinesDraft, "base");

describe("Run Optimize until", () => {
  it("chooses the until-target budget without starting or editing", () => {
    const draft = open();
    const fit = fitSession(draft);

    setUntilTarget(draft);

    expect(fit.geneticConfig.get().preset).toBe("until-target");
    expect(fit.strategy.get()).toBe("genetic");
    expect(fit.geneticState.get().kind).toBe("idle");
    expect(draft.history.get().position).toBe(0);
  });

  it("leaves a run that is going alone", () => {
    const draft = open();
    const fit = fitSession(draft);
    fit.strategy.set("lattice");
    fit.state.set({ kind: "running", cursor: 0 });

    setUntilTarget(draft);

    expect(fit.strategy.get()).toBe("lattice");
    expect(fit.geneticConfig.get().preset).toBe("standard");
    expect(fit.state.get().kind).toBe("running");
  });
});

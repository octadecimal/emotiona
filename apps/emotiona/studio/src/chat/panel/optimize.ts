import { fitSession } from "../../fit/fit-session";
import { geneticPresets } from "../../fit/fit-settings";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";

/**
 * Sets Optimize to run until the draft's target, and starts nothing. A run
 * that is going keeps the settings it has.
 */
export function setUntilTarget(draft: StudioDraft<LinesDraft>) {
  const fit = fitSession(draft);
  if (
    fit.state.get().kind === "running" ||
    fit.geneticState.get().kind === "running"
  )
    return;
  fit.strategy.set("genetic");
  fit.setGeneticConfig(geneticPresets["until-target"], {
    customTargetStop: false,
  });
}

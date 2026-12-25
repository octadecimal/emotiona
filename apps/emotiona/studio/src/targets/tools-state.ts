import { fitSession } from "../fit/fit-session";
import { geneticPresets } from "../fit/fit-settings";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";

export function prepareTargetOptimization(draft: StudioDraft<LinesDraft>) {
  const session = fitSession(draft);
  if (
    session.applying.get() ||
    session.state.get().kind === "running" ||
    session.geneticState.get().kind === "running"
  ) {
    return;
  }
  session.setStrategy("genetic");
  session.setGeneticConfig(geneticPresets["until-target"], {
    customTargetStop: false,
  });
}

import { fitSession } from "../fit/fit-session";
import { geneticPresets } from "../fit/fit-settings";
import { signal, type StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import type { StageAction } from "../model/registry";

const feasibilityByDraft = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<StageAction | undefined>>
>();

export function targetFeasibilityAction(draft: StudioDraft<LinesDraft>) {
  const existing = feasibilityByDraft.get(draft);
  if (existing) return existing;
  const action = signal<StageAction | undefined>(undefined);
  feasibilityByDraft.set(draft, action);
  return action;
}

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

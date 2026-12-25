import { signal } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import type { StageActions, StageHeading } from "../model/registry";

interface OptimizeState {
  readonly heading: StageHeading;
  readonly actions: StageActions;
  readonly subtitle: string;
}

const states = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<OptimizeState | undefined>>
>();

export function optimizeActionState(draft: StudioDraft<LinesDraft>) {
  let state = states.get(draft);
  if (!state) {
    state = signal<OptimizeState | undefined>(undefined);
    states.set(draft, state);
  }
  return state;
}

export const optimizeActions = {
  scrollWorkspace: true,
  heading: (draft: StudioDraft<LinesDraft>) =>
    optimizeActionState(draft).get()?.heading,
  actionState: optimizeActionState,
  actions: ({ draft }: { draft: StudioDraft<LinesDraft> }) =>
    optimizeActionState(draft).get()?.actions,
};

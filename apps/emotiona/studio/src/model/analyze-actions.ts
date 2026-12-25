import { useLayoutEffect } from "react";
import type { AnalyzeView } from "./analyze-view";
import { signal, type StudioDraft } from "./draft";
import type { EditorProps, StageActions } from "./registry";

interface AnalyzeActions {
  readonly activeView?: AnalyzeView | undefined;
  readonly fallback?: StageActions | undefined;
  readonly presentation?: Readonly<
    Partial<
      Record<
        AnalyzeView,
        { badge: string | undefined; subtitle: string | undefined } | undefined
      >
    >
  >;
  readonly views?: Readonly<
    Partial<Record<AnalyzeView, StageActions | undefined>>
  >;
}

const states = new WeakMap<
  StudioDraft<unknown>,
  ReturnType<typeof signal<AnalyzeActions>>
>();

export function analyzeActionState(draft: StudioDraft<unknown>) {
  const current = states.get(draft);
  if (current) return current;
  const state = signal<AnalyzeActions>({});
  states.set(draft, state);
  return state;
}

export function analyzeActions({
  draft,
}: EditorProps<unknown>): StageActions | undefined {
  const { activeView, fallback, views } = analyzeActionState(draft).get();
  const active = activeView ? views?.[activeView] : undefined;
  if (active && fallback?.accessory) {
    const fallbackAccessory = fallback.accessory;
    return {
      ...active,
      accessory: (props) =>
        active.accessory?.(props) ?? fallbackAccessory(props),
    };
  }
  return active ?? fallback;
}

/** A mounted view can own its next action while the run picker stays in the frame. */
export function useAnalyzeViewActions(
  draft: StudioDraft<unknown> | undefined,
  view: AnalyzeView,
  actions: StageActions | undefined,
  badge?: string,
  subtitle?: string,
) {
  useLayoutEffect(() => {
    if (!draft || !actions) return;
    const state = analyzeActionState(draft);
    state.set({
      ...state.get(),
      views: { ...state.get().views, [view]: actions },
      presentation: {
        ...state.get().presentation,
        [view]: { badge, subtitle },
      },
    });
    return () => {
      const current = state.get();
      if (current.views?.[view] === actions) {
        state.set({
          ...current,
          views: { ...current.views, [view]: undefined },
          presentation: { ...current.presentation, [view]: undefined },
        });
      }
    };
  }, [actions, badge, draft, subtitle, view]);
}

/**
 * A subtitle for a view without actions of its own. It leaves the views alone,
 * so the shared next action and run picker stay.
 */
export function useAnalyzeViewSubtitle(
  draft: StudioDraft<unknown> | undefined,
  view: AnalyzeView,
  subtitle: string | undefined,
) {
  useLayoutEffect(() => {
    if (!draft || !subtitle) return;
    const state = analyzeActionState(draft);
    const written = { badge: undefined, subtitle };
    state.set({
      ...state.get(),
      presentation: { ...state.get().presentation, [view]: written },
    });
    return () => {
      const current = state.get();
      if (current.presentation?.[view] === written) {
        state.set({
          ...current,
          presentation: { ...current.presentation, [view]: undefined },
        });
      }
    };
  }, [draft, subtitle, view]);
}

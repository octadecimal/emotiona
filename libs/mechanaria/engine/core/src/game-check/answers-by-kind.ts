import { answersIn, type ResolvedGroup } from "../graph/index.ts";
import type { EventKind } from "../wire/index.ts";

/** An orchestration that answers something. */
export interface Answering {
  readonly title: string;
  readonly phase: "before" | "main" | "after";
  /** Where the document has it, or could replace it. */
  readonly at: string;
}

/** What answers one kind of recorded event. */
export interface KindAnswers {
  readonly kind: EventKind;
  /** `nothing` is on purpose. `missing` is an error. */
  readonly answered: "answered" | "nothing" | "missing";
  readonly by: readonly Answering[];
  /**
   * Those that claim events of this kind when they follow directly. A claim is not an
   * answer, because an event of the kind may come where no claim reaches it.
   */
  readonly claimedBy: readonly Answering[];
}

export function answersByKind(
  top: ResolvedGroup,
  kinds: readonly EventKind[],
): KindAnswers[] {
  const answers = answersIn(top).map(({ orchestration, at }) => ({
    on: orchestration.on,
    nothing: "nothing" in orchestration,
    answering: {
      title: orchestration.title,
      phase: "phase" in orchestration ? orchestration.phase : "main",
      at,
    },
  }));
  return kinds.map((kind) => {
    const own = answers.filter(
      ({ on }) => on && "round" in on && on.round === kind,
    );
    const by = own.filter(({ nothing }) => !nothing);
    return {
      kind,
      answered:
        by.length > 0 ? "answered" : own.length > 0 ? "nothing" : "missing",
      by: by.map(({ answering }) => answering),
      claimedBy: answers
        .filter(({ on }) => on && "claims" in on && on.claims?.includes(kind))
        .map(({ answering }) => answering),
    };
  });
}

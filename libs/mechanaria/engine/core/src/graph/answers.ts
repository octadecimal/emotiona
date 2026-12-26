import type { Json, Orchestration } from "../contract/index.ts";
import type { Model } from "../model/index.ts";
import {
  stepsOf,
  type Given,
  type Scope,
  type Steps,
} from "../orchestration/index.ts";

/** An event of a recorded round. The math says what else is in it. */
export type RoundEvent = {
  readonly payload: { readonly kind: string; readonly [name: string]: Json };
  readonly [name: string]: Json;
};

/** An orchestration, with the group that holds it. */
export interface Owned {
  readonly name: string;
  readonly orchestration: Orchestration;
  readonly scope: Scope;
}

/** An orchestration that answers something, with what it is given. */
export interface Answer {
  readonly name: string;
  readonly scope: Scope;
  readonly given: Given;
}

/** The answers to one event: before, main and after. Those in one phase run together. */
export type Phases = readonly (readonly Answer[])[];

export interface RoundAnswers {
  readonly phases: Phases;
  /** How many of the events that follow are presented here too. */
  readonly claimed: number;
}

/** Puts orchestrations in phases. Within a phase, they keep their order. */
export function inPhases(
  owned: readonly Owned[],
  givenTo: (orchestration: Orchestration) => Given,
): Phases {
  return (["before", "main", "after"] as const).map((phase) =>
    owned.flatMap(({ name, orchestration, scope }) =>
      phase === ("phase" in orchestration ? orchestration.phase : "main")
        ? [{ name, scope, given: givenTo(orchestration) }]
        : [],
    ),
  );
}

/** What answers a recorded event, with the events that each answer claims. */
export function answersTo(
  event: RoundEvent,
  following: readonly RoundEvent[],
  owned: readonly Owned[],
): RoundAnswers {
  const claimedBy = ({ on }: Orchestration) => {
    const kinds = on && "claims" in on ? on.claims : undefined;
    if (!kinds) return undefined;
    const end = following.findIndex(
      ({ payload }) => !kinds.includes(payload.kind),
    );
    return end < 0 ? following : following.slice(0, end);
  };
  const phases = inPhases(
    owned.filter(
      ({ orchestration: { on } }) =>
        on && "round" in on && on.round === event.payload.kind,
    ),
    (orchestration) => {
      const claimed = claimedBy(orchestration);
      return { event, ...(claimed && { claimed }) };
    },
  );
  const claimed = Math.max(
    0,
    ...phases.flat().map(({ given }) => given.claimed?.length ?? 0),
  );
  return { phases, claimed };
}

/** The steps of all answers to one event, for a runner or for a jump to go through. */
export function* stepsOfAnswers(phases: Phases, model: Model): Steps {
  for (const phase of phases) {
    if (phase.length === 0) continue;
    yield {
      do: "together",
      branches: phase.map(({ name, scope, given }) =>
        stepsOf(name, scope, model, given),
      ),
    };
  }
}

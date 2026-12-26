import {
  fitsType,
  type Block,
  type Data,
  type Json,
  type Offer,
  type Orchestration,
  type Running,
} from "../contract/index.ts";
import { own } from "../document/index.ts";
import type { Model } from "../model/index.ts";
import { holds, needed, valueOf, type Sources } from "./values.ts";

/** Something an orchestration can name: a child, an exposed child or a system. */
export interface Target {
  readonly offer: Offer;
  readonly running: Running;
  /** Only for a group. */
  readonly behind?: Behind;
}

/**
 * What is behind the names that a group shows. A run goes straight to it, so that every
 * run knows a module by the same `Running`.
 */
export interface Behind {
  /** The triggers of its children that it exposes, by the name it gives them. */
  readonly triggers: Readonly<Record<string, Exposed>>;
  /** The events of its children that it shows. */
  readonly events: Readonly<Record<string, Exposed>>;
  /** The children that it exposes whole. */
  readonly children: Readonly<Record<string, Target>>;
  /** What one of its own triggers does. */
  answer(trigger: string, data: Data): Inside;
}

/** A trigger or an event of a child, by the name that the child gives it. */
export interface Exposed {
  readonly target: Target;
  readonly name: string;
}

/** A group's own trigger: the orchestrations that answer it. */
export interface Inside {
  /** Their steps, for going through them in another way than calling the trigger. */
  steps(): Steps;
  /**
   * Starts them. `before` gets the call before their first step, so that even that step
   * can stop it. The group announces the event that finishes the trigger.
   */
  begin(before: (begun: Begun) => void): void;
}

/** One call of a group's own trigger. */
export interface Begun {
  /** As `Running.call` resolves. */
  readonly done: Promise<Data>;
  /** Stops this call and no other, and draws what it touched from the model. */
  snap(): void;
}

/** Everything that the orchestrations of one group can reach. */
export interface Scope {
  /** By the name that blocks use, such as `reels`, `winPresentation.counter` or `audio`. */
  readonly targets: Readonly<Record<string, Target>>;
  /** The group's own, by name, with the overrides of a link in place. */
  readonly orchestrations: Readonly<Record<string, Orchestration>>;
}

/** What started an orchestration, for its paths to read. */
export interface Given {
  /** The recorded event, or what a module's event or a group's trigger carried. */
  readonly event?: Json;
  /** The recorded events that it claims. */
  readonly claimed?: readonly Json[];
}

/** One thing to do, with every value already worked out. */
export type Step =
  | { readonly do: "set"; readonly field: string; readonly value: Json }
  | {
      readonly do: "call";
      readonly running: Running;
      readonly trigger: string;
      readonly data: Data;
      /** The event that finishes the trigger. */
      readonly finishes: string;
      readonly wait: boolean;
      /** Only for a group's own trigger. It takes the place of calling it. */
      readonly inside: Inside | undefined;
    }
  | { readonly do: "hear"; readonly running: Running; readonly event: string }
  | { readonly do: "wait"; readonly ms: number }
  | {
      readonly do: "together" | "first-of";
      readonly branches: readonly Steps[];
    };

/**
 * An orchestration as a list of steps, worked out one at a time. It decides what comes
 * next and does nothing itself, so whoever goes through the steps decides how each is
 * done, and stops by not asking for the next. After a call or a wait for an event, pass
 * what the event carried. Pass nothing when there was no event: `into` is then skipped.
 */
export type Steps = Generator<Step, void, Data | undefined>;

/** The steps of one of the scope's orchestrations. "Answer with nothing" has none. */
export function* stepsOf(
  name: string,
  scope: Scope,
  model: Model,
  { event, claimed }: Given = {},
): Steps {
  yield* orchestrationSteps(name, scope, {
    model,
    local: {
      ...(event !== undefined && { event }),
      ...(claimed && { claimed }),
    },
  });
}

function* orchestrationSteps(
  name: string,
  scope: Scope,
  sources: Sources,
): Steps {
  const orchestration = own(scope.orchestrations, name);
  if (!orchestration) throw new Error(`There is no orchestration "${name}".`);
  if ("do" in orchestration)
    yield* blockSteps(orchestration.do, scope, sources);
}

function* blockSteps(
  blocks: readonly Block[],
  scope: Scope,
  sources: Sources,
): Steps {
  for (const block of blocks) {
    switch (block.block) {
      case "call": {
        const data = yield callStep(block, scope, sources);
        if (block.into && data) {
          yield { do: "set", field: block.into, value: data };
        }
        break;
      }
      case "wait-for-event": {
        const data = yield {
          do: "hear",
          ...eventOf(block.target, block.event, scope),
        };
        if (block.into && data) {
          yield { do: "set", field: block.into, value: data };
        }
        break;
      }
      case "wait-for-time":
        yield { do: "wait", ms: block.ms };
        break;
      case "set":
        yield {
          do: "set",
          field: block.field,
          value: needed(block.to, sources),
        };
        break;
      case "run": {
        const { event } = sources.local;
        yield* orchestrationSteps(block.orchestration, scope, {
          ...sources,
          local: event === undefined ? {} : { event },
        });
        break;
      }
      case "sequence":
        yield* blockSteps(block.do, scope, sources);
        break;
      case "together":
      case "first-of":
        yield {
          do: block.block,
          branches: block.do.map((branch) =>
            blockSteps([branch], scope, sources),
          ),
        };
        break;
      case "if":
        yield* blockSteps(
          holds(block.condition, sources) ? block.then : (block.else ?? []),
          scope,
          sources,
        );
        break;
      case "for-each": {
        const list = needed(block.in, sources);
        if (!Array.isArray(list)) {
          throw new Error(`"${block.item}" needs a list to go through.`);
        }
        for (const item of list as readonly Json[]) {
          yield* blockSteps(block.do, scope, {
            ...sources,
            local: { ...sources.local, [block.item]: item },
          });
        }
        break;
      }
    }
  }
}

function reach(name: string, { targets }: Scope): Target {
  const target = own(targets, name);
  if (!target) throw new Error(`There is no "${name}" to reach.`);
  return target;
}

/** Who announces an event that a target shows, and under what name. */
export function eventOf(
  target: string,
  event: string,
  scope: Scope,
): { readonly running: Running; readonly event: string } {
  const found = follow({ target: reach(target, scope), name: event }, "events");
  return { running: found.target.running, event: found.name };
}

/** Goes from a name that a group exposes to the child that has it, however deep. */
function follow(from: Exposed, kind: "triggers" | "events"): Exposed {
  const next = own(from.target.behind?.[kind], from.name);
  return next ? follow(next, kind) : from;
}

function callStep(
  { target, trigger, with: values, wait }: Extract<Block, { block: "call" }>,
  scope: Scope,
  sources: Sources,
): Step {
  const found = follow(
    { target: reach(target, scope), name: trigger },
    "triggers",
  );
  const { offer, running, behind } = found.target;
  const offered = own(offer.triggers, found.name);
  if (!offered) throw new Error(`${target} has no trigger "${trigger}".`);

  const data: Record<string, Json> = {};
  for (const [name, { type, optional }] of Object.entries(offered.with)) {
    const value = own(values, name);
    const given = value && valueOf(value, sources);
    if (given === undefined && optional) continue;
    if (given === undefined || !fitsType(type, given)) {
      throw new Error(
        `${target}.${trigger} needs "${name}" of the type ${type}, and got ${given === undefined ? "nothing" : JSON.stringify(given)}.`,
      );
    }
    data[name] = given;
  }
  return {
    do: "call",
    running,
    trigger: found.name,
    data,
    finishes: offered.finishes,
    wait,
    inside: behind?.answer(found.name, data),
  };
}

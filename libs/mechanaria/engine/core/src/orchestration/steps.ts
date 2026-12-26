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
        const { running } = reach(block.target, scope);
        const data = yield { do: "hear", running, event: block.event };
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

function callStep(
  { target, trigger, with: values, wait }: Extract<Block, { block: "call" }>,
  scope: Scope,
  sources: Sources,
): Step {
  const { offer, running } = reach(target, scope);
  const offered = own(offer.triggers, trigger);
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
  const { finishes } = offered;
  return { do: "call", running, trigger, data, finishes, wait };
}

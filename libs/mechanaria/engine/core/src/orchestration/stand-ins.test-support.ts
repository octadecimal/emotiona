import { expect } from "vitest";
import {
  createRunning,
  defineModule,
  groupSchema,
  type Data,
  type Fields,
  type Group,
  type Json,
  type Offer,
  type Problem,
  type Running,
} from "../contract/index.ts";
import { groupProblems } from "../document/index.ts";
import { engineFields } from "../engine/index.ts";
import { createModel, type Model } from "../model/index.ts";
import {
  createStandInClock,
  type StandInClock,
} from "../systems/clock/index.ts";
import { createRunner, type Scope, type Target } from "./index.ts";

/** What every stand-in module offers. */
const offer: Offer = {
  triggers: {
    move: {
      about: "Glides to a value. `passed` comes halfway.",
      with: {
        to: { type: "data", optional: false },
        ms: { type: "number", optional: true },
      },
      finishes: "moved",
    },
    fail: { with: {}, finishes: "moved" },
  },
  events: {
    moved: { with: { to: { type: "data", optional: false } } },
    passed: { with: {} },
    pressed: { with: {} },
  },
  reads: {},
};

/** A module that shows one model field, takes clock time to move, and notes it all. */
export interface StandIn extends Target {
  /** What is on screen: a value, or `moving`. */
  drawn(): Json;
  readonly calls: Data[];
  snaps(): number;
  readonly listeners: () => number;
  /** Announces `pressed`, as a button would. */
  press(): void;
}

function createStandIn(
  model: Model,
  clock: StandInClock,
  field: string,
): StandIn {
  let drawn = model.reader.read(field);
  let snaps = 0;
  let press = () => {};
  const calls: Data[] = [];
  const timers = new Set<() => void>();
  const later = (ms: number) =>
    new Promise<void>((resolve) => {
      const cancel = clock.system.after(ms, () => {
        timers.delete(cancel);
        resolve();
      });
      timers.add(cancel);
    });

  const running = createRunning(offer, (announce) => {
    press = () => announce("pressed");
    return {
      triggers: {
        async move({ to = null, ms = 10 }) {
          // A snap can come at any moment, also from whoever hears `passed`.
          const before = snaps;
          calls.push({ to });
          drawn = "moving";
          await later(Number(ms) / 2);
          if (snaps !== before) return {};
          announce("passed");
          if (snaps !== before) return {};
          await later(Number(ms) / 2);
          if (snaps !== before) return {};
          drawn = to;
          return { to };
        },
        async fail() {
          await later(10);
          throw new Error("it broke");
        },
      },
      snap() {
        snaps += 1;
        for (const cancel of timers) cancel();
        timers.clear();
        drawn = model.reader.read(field);
      },
    };
  });

  model.reader.subscribe([field], () => {
    if (drawn !== "moving") drawn = model.reader.read(field);
  });

  let listeners = 0;
  const counted: Running = {
    ...running,
    listen(listener) {
      const stop = running.listen(listener);
      let listening = true;
      listeners += 1;
      return () => {
        if (listening) listeners -= 1;
        listening = false;
        stop();
      };
    },
  };
  return {
    offer,
    running: counted,
    drawn: () => drawn,
    calls,
    snaps: () => snaps,
    listeners: () => listeners,
    press: () => press(),
  };
}

const fields: Fields = {
  "shown.grid": { type: "data", start: "old grid" },
  "shown.count": { type: "data", start: "0" },
  "shown.light": { type: "data", start: "off" },
  kept: { type: "data", start: {} },
  log: { type: "text", start: "" },
  won: { type: "money", start: "0" },
};

type Rules = readonly Problem["rule"][];

/** Reads a group with these orchestrations, and expects it to break these rules. */
function readGroup(
  orchestrations: Readonly<Record<string, unknown>>,
  breaks: Rules,
): Group {
  const library = { name: "stand-in", version: "0.1.0" };
  const link = { library: library.name, version: library.version };
  const group = groupSchema.parse({
    children: { reels: link, counter: link, light: link },
    fields,
    orchestrations,
  });
  const module = defineModule(
    { ...library, ...offer, title: "Stand-in", about: "Shows one field." },
    () => createRunning(offer, () => ({ triggers: {} })),
  );
  const world = { libraries: [module], systems: [], engineFields };
  const problems = groupProblems(group, "", world);
  expect(problems.map(({ rule }) => rule)).toEqual(breaks);
  return group;
}

/**
 * One flat scene of stand-ins for orchestrations to run against. They have to pass the
 * document check, except for a rule that a test breaks on purpose.
 */
export function createStage(
  orchestrations: Readonly<Record<string, unknown>>,
  breaks: Rules = [],
) {
  const group = readGroup(orchestrations, breaks);
  const model = createModel({ ...engineFields, ...group.fields });
  const clock = createStandInClock();
  const reported: unknown[] = [];
  const runner = createRunner({
    model,
    clock: clock.system,
    report: (failure) => reported.push(failure),
  });
  const modules = {
    reels: createStandIn(model, clock, "shown.grid"),
    counter: createStandIn(model, clock, "shown.count"),
    light: createStandIn(model, clock, "shown.light"),
  };
  const scope: Scope = {
    targets: modules,
    orchestrations: group.orchestrations,
  };
  const log: string[] = [];
  model.reader.subscribe(["log"], () => {
    log.push(`${clock.system.now()} ${model.reader.read("log") as string}`);
  });

  return {
    ...modules,
    model,
    clock,
    runner,
    scope,
    reported,
    /** Each value that `log` was set to, after the time it was. */
    log,
    /** Whether every module draws what the model holds. */
    allDrawn: () =>
      modules.reels.drawn() === model.reader.read("shown.grid") &&
      modules.counter.drawn() === model.reader.read("shown.count") &&
      modules.light.drawn() === model.reader.read("shown.light"),
    /** What is still set up to happen: waits on the clock and on events. */
    pending: () =>
      clock.waiting() +
      Object.values(modules).reduce(
        (sum, { listeners }) => sum + listeners(),
        0,
      ),
    async advance(ms: number) {
      for (let passed = 0; passed < ms; passed += 1) {
        await settle();
        clock.advance(1);
      }
      await settle();
    },
  };
}
export type Stage = ReturnType<typeof createStage>;

/** Lets everything that waits for no clock happen. */
export async function settle() {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

/** Runs the blocks as an orchestration of their own. */
export function run(
  blocks: readonly unknown[],
  given = {},
  breaks: Rules = [],
) {
  const stage = createStage({ it: { title: "It", do: blocks } }, breaks);
  return { ...stage, run: stage.runner.start("it", stage.scope, given) };
}

export const move = (target: string, to: Json, more = {}) => ({
  block: "call",
  target,
  trigger: "move",
  with: { to: { value: to } },
  ...more,
});
export const fail = (target: string, more = {}) => ({
  block: "call",
  target,
  trigger: "fail",
  ...more,
});
export const hear = (target: string, event: string, more = {}) => ({
  block: "wait-for-event",
  target,
  event,
  ...more,
});
export const wait = (ms: number) => ({ block: "wait-for-time", ms });
export const set = (field: string, value: Json) => ({
  block: "set",
  field,
  to: { value },
});
export const log = (value: string) => set("log", value);
export const all = (block: string, ...blocks: readonly unknown[]) => ({
  block,
  do: blocks,
});

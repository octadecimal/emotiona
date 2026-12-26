import type * as Graph from "mechanaria-engine-core/graph";
import { createStandInAssets } from "mechanaria-engine-core/systems/frontend/assets";
import { createStandInAudio } from "mechanaria-engine-core/systems/frontend/audio";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { createStandInStage } from "mechanaria-engine-core/systems/frontend/stage";
import type * as PageClock from "mechanaria-engine-frontend/systems/clock";
import type { StageOptions } from "mechanaria-engine-frontend/systems/stage";
import { afterEach, expect, it, vi } from "vitest";
import { gameNamed, win } from "./builds.test-support.ts";
import { buildsIn } from "./open-build.ts";

/** What there is of a build, as it is taken and let go of. */
const held = vi.hoisted(() => new Set<string>());
const failing = vi.hoisted(() => new Set<string>());
const letGoOf = vi.hoisted(() => (what: string) => {
  held.delete(what);
  if (failing.has(what)) throw new Error(`The ${what} holds on.`);
});

// Only a browser has the real stage. The browser test of the app uses that one.
vi.mock("mechanaria-engine-frontend/systems/stage", () => ({
  createStage({ clock }: StageOptions) {
    held.add("stage");
    return Promise.resolve({
      ...createStandInStage(clock, {}),
      draw() {},
      stop: () => letGoOf("stage"),
    });
  },
}));
vi.mock(
  "mechanaria-engine-frontend/systems/clock",
  async (real: () => Promise<typeof PageClock>) => {
    const { createClock } = await real();
    return {
      createClock() {
        const clock = createClock();
        held.add("clock");
        const stop = () => {
          clock.stop();
          letGoOf("clock");
        };
        return { ...clock, stop };
      },
    };
  },
);
vi.mock(
  "mechanaria-engine-core/graph",
  async (real: () => Promise<typeof Graph>) => {
    const { buildGraph, ...rest } = await real();
    return {
      ...rest,
      buildGraph(parts: Graph.GraphParts) {
        const built = buildGraph(parts);
        if (!built.ok) return built;
        const { reader } = built.value.model;
        const subscribe: typeof reader.subscribe = (fields, listener) => {
          const stop = reader.subscribe(fields, listener);
          held.add("model");
          return () => {
            stop();
            letGoOf("model");
          };
        };
        const model = {
          ...built.value.model,
          reader: { ...reader, subscribe },
        };
        return { ok: true, value: { ...built.value, model } };
      },
    };
  },
);

afterEach(() => {
  failing.clear();
  held.clear();
  vi.restoreAllMocks();
});

const canvas = {
  style: { cssText: "", removeProperty: () => "" },
  remove: () => letGoOf("canvas"),
};
const place = {
  ownerDocument: { createElement: (name: string) => ({ ...canvas, name }) },
  prepend: () => void held.add("canvas"),
} as HTMLElement;
const openIt = () =>
  buildsIn({
    place,
    libraries: [],
    scenes: {},
    load: () => Promise.resolve(createStandInAssets({}).system),
    audio: (game, stage) =>
      Promise.resolve({
        ...createStandInAudio(createStandInClock().system, game.sounds, {
          scenes: game.scenes,
          stage,
        }),
        cut() {},
        startRound() {},
        finishRound() {},
        cutRound() {},
      }),
  })(gameNamed("game"), win, () => {});

it("lets go of all that it took", async () => {
  const build = await openIt();
  expect([...held].sort()).toEqual(["canvas", "clock", "model", "stage"]);
  build.stop();
  expect([...held]).toEqual([]);
});

it("lets go of the rest when a part of it fails to stop, and says so", async () => {
  const heard = vi.spyOn(console, "error").mockReturnValue();
  const build = await openIt();
  failing.add("stage").add("clock");
  build.stop();
  expect([...held]).toEqual([]);
  expect(heard.mock.calls.flat().map(String)).toEqual([
    "Error: The stage holds on.",
    "Error: The clock holds on.",
  ]);
});

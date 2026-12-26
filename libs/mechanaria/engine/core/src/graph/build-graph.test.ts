import { describe, expect, it } from "vitest";
import {
  createRunning,
  systemDescriptorSchema,
  type Data,
  type RunningSystem,
} from "../contract/index.ts";
import { checkGame } from "../document/index.ts";
import { sampleWorld, samplesIn } from "../document/samples.test-support.ts";
import { createStandInClock } from "../systems/clock/index.ts";
import { buildGraph } from "./index.ts";
import {
  call,
  createLamps,
  engineFields,
  gameOf,
  hear,
  keep,
  lamp,
  library,
  link,
  move,
  onEvent,
  onTrigger,
  own,
  run,
  set,
  settle,
  shown,
  wait,
} from "./stand-ins.test-support.ts";

const sealed = library("test-sealed-frontend", {
  children: { hidden: link("test-lamp-frontend") },
});

describe("a document that does not fit is refused before a module is made", () => {
  it.each([
    [
      "it reaches into a sealed group",
      {
        children: { box: link("test-sealed-frontend") },
        orchestrations: { it: { title: "It", do: [move("box.hidden", 1)] } },
      },
      "6 at frontend/orchestrations/it/do/0/target",
    ],
    [
      "it listens to a child of a sealed group",
      {
        children: { box: own({ children: { hidden: lamp("lamp") } }) },
        orchestrations: { it: onEvent("box.hidden", "pressed", wait(1)) },
      },
      "6 at frontend/orchestrations/it/on/target",
    ],
    [
      "it links to a library that is not registered",
      { children: { it: link("test-gone-frontend") } },
      "13 at frontend/children/it/library",
    ],
    [
      "it links to another version",
      {
        children: { it: { ...link("test-sealed-frontend"), version: "9.0.0" } },
      },
      "13 at frontend/children/it/version",
    ],
    [
      "it overrides something that is not there",
      {
        children: { it: link("test-sealed-frontend", { settings: { ms: 1 } }) },
      },
      "14 at frontend/children/it/settings/ms",
    ],
    [
      "it names an element that is not in its scene",
      {
        children: {
          it: link("test-lamp-frontend", {
            references: { root: { scene: "table", element: "gone" } },
          }),
        },
      },
      "18 at frontend/children/it/references/root/element",
    ],
  ])("when %s", (_, frontend, place) => {
    const { library, lamps } = createLamps();
    const built = buildGraph({
      game: gameOf(frontend),
      side: "frontend",
      libraries: [library, sealed],
      systems: [createStandInClock()],
      engineFields,
      scenes: { table: { elements: [] } },
      report: () => {},
    });
    const problems = built.ok ? [] : built.problems;
    expect(problems.map(({ rule, at }) => `${rule} at ${at}`)).toEqual([place]);
    expect(lamps).toEqual({});
  });
});

it("gives a module its settings, references, words, systems and the model", () => {
  const glass = { id: "glass", name: "face", children: [] };
  const stage = run(
    {
      fields: shown("one"),
      children: {
        one: lamp("one", {
          references: { root: { scene: "table", element: "lamp" } },
        }),
      },
    },
    {
      game: { text: { en: { win: "Win" }, "pt-BR": { win: "Ganho" } } },
      scenes: {
        table: { elements: [{ id: "lamp", name: "lamp", children: [glass] }] },
      },
    },
  );
  const { settings, references, context } = stage.lamp("one");
  expect(settings).toEqual({ name: "one", ms: 10, shows: "shown.one" });
  expect(references["face"]).toEqual({ scene: "table", element: "glass" });
  expect(stage.graph.warnings.map(({ at }) => at)).toEqual([
    "frontend/children/one/references/click",
  ]);
  expect([context.word("win"), context.word("constructor")]).toEqual([
    "Win",
    "constructor",
  ]);
  const { contract, system } = stage.clock;
  expect(context.system(contract)).toBe(system);
  const other = { descriptor: { ...contract.descriptor, name: "other" } };
  expect(() => context.system(other)).toThrow('"other"');
  expect(context.model.read("lifecycle")).toBe("idle");
  expect(() => Object.assign(context.model, { read: () => 1 })).toThrow();
});

/** A system with an event, as the network has when it loses the server. */
function createDoor() {
  const contract = {
    descriptor: systemDescriptorSchema.parse({
      name: "door",
      about: "Opens and closes.",
      triggers: { ring: { finishes: "rang" } },
      events: { opened: { with: { by: { type: "text" } } }, rang: {} },
    }),
  };
  let announce: (event: string, data?: Data) => void = () => {};
  let listeners = 0;
  const running = createRunning(contract.descriptor, (say) => {
    announce = say;
    return { triggers: { ring() {} } };
  });
  const system: RunningSystem<object> = {
    contract,
    system: {},
    running: {
      ...running,
      listen(listener) {
        const stop = running.listen(listener);
        listeners += 1;
        return () => {
          listeners -= 1;
          stop();
        };
      },
    },
  };
  return {
    ...system,
    announce: (event: string, data?: Data) => announce(event, data),
    listeners: () => listeners,
  };
}

/** A game with something of everything that a graph starts or listens to. */
function open() {
  const door = createDoor();
  const inner = library("test-inner-frontend", {
    fields: { by: { type: "text", start: "" }, ...shown("in") },
    children: { it: lamp("in") },
    triggers: { play: { finishes: "played" } },
    exposes: { events: { tapped: { child: "it", event: "pressed" } } },
    orchestrations: {
      opened: onEvent(
        "door",
        "opened",
        keep("by", "event.by"),
        move("it", "on"),
      ),
      play: onTrigger("play", move("it", "on"), wait(20)),
    },
  });
  const stage = run(
    {
      fields: { ...shown("out"), taps: { type: "data", start: null } },
      children: { inner: link("test-inner-frontend"), out: lamp("out") },
      orchestrations: {
        opened: onEvent("door", "opened", call("out", "fail")),
        tapped: onEvent(
          "inner",
          "tapped",
          keep("taps", "event.by"),
          call("inner", "play", { wait: false }),
        ),
        pressed: onEvent(
          "out",
          "pressed",
          set("taps", "waiting"),
          hear("door", "rang"),
          keep("taps", "event.by"),
        ),
        rung: onEvent("door", "rang", wait(1)),
      },
    },
    { groups: [inner], systems: [door] },
  );
  const read = (field: string) => stage.graph.model.reader.read(field);
  return { ...stage, door, read };
}

describe("from outside the round", () => {
  it("a module's event starts what answers it, also through a group", async () => {
    const { lamp, read, advance } = open();
    lamp("in").press(3);
    expect(read("taps")).toBe(3);
    await advance(5);
    expect(lamp("in").calls).toEqual([{ to: "on" }]);
  });

  it("a system's event starts what answers it in every group, and a failure is reported", async () => {
    const { door, lamp, read, advance, reported } = open();
    door.announce("opened", { by: "wind" });
    expect(read("by")).toBe("wind");
    expect(lamp("in").calls).toHaveLength(1);
    await advance(20);
    expect(reported.map(String)).toEqual(["Error: it broke"]);
  });

  it("an event that comes again while its answer runs starts it once more", () => {
    const { door, lamp, log } = open();
    const press = lamp("out").press;
    press("first");
    press("second");
    expect(door.listeners()).toBe(3);
    door.announce("rang");
    expect(log.filter((line) => line.includes("taps"))).toEqual([
      '0 taps "waiting"',
      '0 taps "first"',
      '0 taps "second"',
    ]);
  });
});

it("stops with nothing left behind, whatever it was doing", async () => {
  for (const when of [0, 3, 12]) {
    const { graph, door, clock, lamp, advance, read, reported } = open();
    lamp("in").press(1);
    lamp("out").press("waits");
    await advance(when);
    expect(door.listeners()).toBe(2);
    expect(clock.waiting()).toBeGreaterThan(0);

    graph.stop();
    graph.stop();
    expect(door.listeners()).toBe(0);
    expect(clock.waiting()).toBe(0);
    expect(lamp("in").drawn()).toBe("off");

    const told = lamp("in").told();
    const calls = lamp("in").calls.length;
    graph.model.write("shown.in", "later");
    door.announce("opened", { by: "wind" });
    lamp("in").press(2);
    await advance(50);
    expect(lamp("in").told()).toBe(told);
    expect(lamp("in").calls).toHaveLength(calls);
    expect(read("taps")).toBe("waiting");
    expect(() => graph.start([])).toThrow("stopped");
    expect(reported).toEqual([]);
  }
});

it("can be stopped from inside an event that it answers", async () => {
  const { graph, door, lamp, read, reported } = open();
  graph.model.reader.subscribe(["taps", "by"], () => graph.stop());
  lamp("in").press(1);
  expect(read("taps")).toBe(1);
  await settle();
  expect(door.listeners()).toBe(0);
  expect(lamp("in").calls).toEqual([]);
  expect(reported).toEqual([]);
});

describe.each(["frontend", "backend"] as const)("the draft %s", (side) => {
  it.each(samplesIn("valid/games"))(
    "of $name becomes one graph",
    ({ json }) => {
      const checked = checkGame(json);
      if (!checked.ok) throw new Error("The sample is not valid.");
      const { value: game } = checked;
      const { libraries, systems, engineFields } = sampleWorld(side);
      // Every element that the document names, each in its scene.
      const named = [
        ...JSON.stringify(game).matchAll(
          /"scene":"([^"]+)","element":"([^"]+)"/g,
        ),
      ];
      const scenes = Object.fromEntries(
        Object.keys(game.scenes).map((scene) => {
          const ids = named.filter(([, of]) => of === scene);
          const elements = ids.map(([, , id = ""]) => ({
            id,
            name: id,
            children: [],
          }));
          return [scene, { elements }];
        }),
      );
      const clock = createStandInClock();
      const built = buildGraph({
        game,
        side,
        libraries,
        systems: systems.map((descriptor) => {
          if (descriptor.name === "clock") return clock;
          const running = createRunning(descriptor, () => ({ triggers: {} }));
          return { contract: { descriptor }, system: {}, running };
        }),
        engineFields,
        scenes,
        report: () => {},
      });
      expect(built.ok ? [] : built.problems).toEqual([]);
      if (built.ok) built.value.stop();
    },
  );
});

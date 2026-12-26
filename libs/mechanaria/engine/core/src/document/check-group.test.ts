import { describe, expect, it } from "vitest";
import {
  checkModuleDescriptor,
  defineGroup,
  type Problem,
} from "../contract/index.ts";
import {
  checkGame,
  checkGraph,
  libraryGroupProblems,
  type World,
} from "./index.ts";
import { sampleWorld } from "./samples.test-support.ts";

const drafts = sampleWorld("frontend");
const link = (name: string, rest: object = {}) => ({
  library: `mechanaria-${name}-frontend`,
  version: "0.1.0",
  ...rest,
});
const group = (name: string, rest: object) =>
  defineGroup({
    name: `mechanaria-${name}-frontend`,
    version: "0.1.0",
    title: name,
    about: "A sample.",
    ...rest,
  });
const having = (...groups: ReturnType<typeof group>[]): World => ({
  ...drafts,
  libraries: [...drafts.libraries, ...groups],
});
const places = (problems: readonly Problem[]) =>
  problems.map(({ rule, at }) => `${rule} at ${at}`);

function gameProblems(world: World, frontend: object) {
  const checked = checkGame({
    schemaVersion: 1,
    title: "Probe",
    math: { identity: "0".repeat(64) },
    scenes: { table: { revision: "1" } },
    stage: ["table"],
    sounds: { chime: { title: "Chime", kind: "effect" } },
    frontend,
    backend: {},
  });
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return places(checkGraph(checked.value, "frontend", world));
}

const play = (sound: string) => ({
  title: "Play",
  on: { round: "drawn" },
  do: [
    {
      block: "call",
      target: "audio",
      trigger: "play",
      with: { sound: { value: sound } },
    },
  ],
});

describe("what a linked library names itself", () => {
  const noisy = group("noisy", { orchestrations: { play: play("waves") } });

  it("is in the game that links to it", () => {
    expect(
      gameProblems(having(noisy), { children: { noisy: link("noisy") } }),
    ).toEqual([
      "18 at frontend/children/noisy/orchestrations/play/do/0/with/sound",
    ]);
  });

  it("is in the game that links to it through another library", () => {
    const outer = group("outer", { children: { inner: link("noisy") } });
    expect(
      gameProblems(having(noisy, outer), {
        children: { outer: link("outer") },
      }),
    ).toEqual([
      "18 at frontend/children/outer/children/inner/orchestrations/play/do/0/with/sound",
    ]);
  });

  it("does not matter once the game replaces it", () => {
    const orchestrations = { play: play("chime") };
    expect(
      gameProblems(having(noisy), {
        children: { noisy: link("noisy", { orchestrations }) },
      }),
    ).toEqual([]);
  });

  it("covers its references", () => {
    const references = { stopSound: { sound: "waves" } };
    const wired = group("wired", {
      children: { reels: link("reels", { references }) },
    });
    expect(
      gameProblems(having(wired), { children: { wired: link("wired") } }),
    ).toEqual([
      "18 at frontend/children/wired/children/reels/references/stopSound/sound",
    ]);
  });
});

describe("library groups in a circle", () => {
  const first = group("first", { children: { second: link("second") } });
  const second = group("second", {
    children: {
      own: { title: "Own", group: { children: { first: link("first") } } },
    },
  });
  const world = having(first, second);

  it("are refused when a library is checked", () => {
    expect(places(libraryGroupProblems(first.group, world))).toEqual([
      "12 at children/second/library",
    ]);
  });

  it("are refused when a game links to one", () => {
    expect(gameProblems(world, { children: { start: link("first") } })).toEqual(
      ["12 at frontend/children/start/library"],
    );
  });

  it("are not confused with a library that is used twice", () => {
    expect(
      gameProblems(drafts, {
        children: { a: link("reel-set"), b: link("reel-set") },
      }),
    ).toEqual([]);
  });
});

it("checks the start of a field when a descriptor is checked alone", () => {
  const checked = checkModuleDescriptor({
    name: "mechanaria-probe-frontend",
    version: "0.1.0",
    title: "Probe",
    about: "A sample.",
    fields: { "shown.total": { type: "money", start: 5 } },
  });
  expect(checked.ok ? [] : places(checked.problems)).toEqual([
    "2 at fields/shown.total/start",
  ]);
});

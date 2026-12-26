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

const gameProblems = (world: World, frontend: object) =>
  places(checkedProblems(world, frontend));

function checkedProblems(world: World, frontend: object) {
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
  return checkGraph(checked.value, "frontend", world);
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
    ).toEqual(["18 at frontend/children/noisy/library"]);
  });

  it("is in the game that links to it through another library", () => {
    const outer = group("outer", { children: { inner: link("noisy") } });
    expect(
      gameProblems(having(noisy, outer), {
        children: { outer: link("outer") },
      }),
    ).toEqual(["18 at frontend/children/outer/library"]);
  });

  it("does not matter once the game replaces it", () => {
    const orchestrations = { play: play("chime") };
    expect(
      gameProblems(having(noisy), {
        children: { noisy: link("noisy", { orchestrations }) },
      }),
    ).toEqual([]);
  });

  it("leaves its references to the graph, because a link can replace them", () => {
    const references = { stopSound: { sound: "waves" } };
    const wired = group("wired", {
      children: { reels: link("reels", { references }) },
    });
    expect(
      gameProblems(having(wired), { children: { wired: link("wired") } }),
    ).toEqual([]);
  });
});

describe("a linked library group that is wrong inside", () => {
  const inside = {
    "names a library that is not registered": {
      children: { it: link("gone") },
      problem: "13: Inside it, at children/it/library: ",
    },
    "names a version that is not registered": {
      children: { it: { ...link("reels"), version: "9.0.0" } },
      problem: "13: Inside it, at children/it/version: ",
    },
    "sets a reference that is not there": {
      children: { it: link("reels", { references: { glow: { sound: "x" } } }) },
      problem: "14: Inside it, at children/it/references/glow: ",
    },
    "calls a trigger that is not exposed": {
      children: { it: link("reel-set") },
      orchestrations: {
        play: {
          title: "Play",
          do: [{ block: "call", target: "it", trigger: "explode" }],
        },
      },
      problem: "6: Inside it, at orchestrations/play/do/0/trigger: ",
    },
    "declares a field of the engine": {
      fields: { lifecycle: { type: "text", start: "" } },
      problem: "11: Inside it, at fields/lifecycle: ",
    },
  };
  const wrong = Object.entries(inside).map(([name, { problem, ...rest }]) => ({
    name,
    problem,
    library: group("wrong", rest),
  }));

  it.each(wrong)("$name", ({ library, problem }) => {
    const outer = group("outer", {
      children: {
        own: { title: "Own", group: { children: { deep: link("wrong") } } },
      },
    });
    const world = having(library, outer);
    const [one, ...more] = checkedProblems(world, {
      children: { near: link("wrong") },
    });
    expect(more).toEqual([]);
    expect(one?.at).toBe("frontend/children/near/library");
    expect(`${one?.rule}: ${one?.message}`).toContain(problem);

    const [far, ...others] = checkedProblems(world, {
      children: { far: link("outer") },
    });
    expect(others).toEqual([]);
    expect(far?.at).toBe("frontend/children/far/library");
    expect(far?.message).toContain("at children/own/group/children/deep/");
  });

  it("is still right about an orchestration that the game replaces", () => {
    const wait = { block: "wait-for-time", ms: 1 };
    const library = group("chained", {
      triggers: { go: { finishes: "gone" } },
      orchestrations: {
        go: {
          title: "Go",
          on: { trigger: "go" },
          do: [{ block: "run", orchestration: "part" }],
        },
        part: { title: "Part", do: [wait] },
      },
    });
    const part = { title: "Mine", do: [wait] };
    expect(
      gameProblems(having(library), {
        children: { it: link("chained", { orchestrations: { part } }) },
      }),
    ).toEqual([]);
  });
});

describe("an orchestration that `run` starts", () => {
  const set = (from: string) => ({
    block: "set",
    field: "shown.ms",
    to: { from },
  });
  const run = (orchestration: string) => ({ block: "run", orchestration });
  const problems = (orchestrations: object) =>
    gameProblems(drafts, {
      fields: { "shown.ms": { type: "number", start: 0 } },
      triggers: {
        timed: { with: { ms: { type: "number" } }, finishes: "timedDone" },
        plain: { finishes: "plainDone" },
      },
      orchestrations: {
        timed: { title: "T", on: { trigger: "timed" }, do: [set("event.ms")] },
        plain: { title: "P", on: { trigger: "plain" }, do: [set("event.ms")] },
        ...orchestrations,
      },
    });

  it("is checked with what the caller passes on, through every run", () => {
    expect(
      problems({
        plain: { title: "P", on: { trigger: "plain" }, do: [run("middle")] },
        middle: { title: "M", do: [run("last")] },
        last: { title: "L", do: [set("event.ms")] },
      }),
    ).toEqual(["9 at frontend/orchestrations/plain/do/0/orchestration"]);
  });

  it("may read what the caller passes on, whatever starts it otherwise", () => {
    expect(
      problems({
        timed: { title: "T", on: { trigger: "timed" }, do: [run("last")] },
        plain: { title: "P", on: { trigger: "plain" }, do: [set("lifecycle")] },
        last: { title: "L", do: [set("event.ms")] },
      }),
    ).toEqual([]);
  });

  it("may read any event when nothing runs it", () => {
    expect(
      problems({
        plain: { title: "P", on: { trigger: "plain" }, do: [set("lifecycle")] },
        alone: { title: "A", do: [set("event.anything")] },
      }),
    ).toEqual([]);
  });
});

it("takes two declarations of a field for one, whatever the order of names", () => {
  const start = (value: object) => ({
    fields: { "shown.card": { type: "data", start: value } },
  });
  const world = having(group("card", start({ a: 1, b: { c: [2], d: 3 } })));
  const game = (value: object) =>
    gameProblems(world, {
      ...start(value),
      children: { card: link("card") },
    });
  expect(game({ b: { d: 3, c: [2] }, a: 1 })).toEqual([]);
  expect(game({ b: { d: 3, c: [4] }, a: 1 })).toEqual([
    "11 at frontend/children/card/library",
  ]);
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

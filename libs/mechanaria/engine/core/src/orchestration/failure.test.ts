import { describe, expect, it } from "vitest";
import {
  all,
  fail,
  hear,
  log,
  move,
  run,
  set,
  wait,
} from "./stand-ins.test-support.ts";

const slow = {
  ...move("counter", "9"),
  with: { to: { value: "9" }, ms: { value: 100 } },
};

/** The failure of a run, after everything has had time to happen. */
async function failure(
  blocks: readonly unknown[],
  given = {},
  breaks: readonly number[] = [],
) {
  const stage = run(blocks, given, breaks);
  const caught = stage.run.done.then(
    (how) => how,
    (error: unknown) => String(error),
  );
  await stage.advance(150);
  return { ...stage, message: await caught };
}

describe("a trigger that fails", () => {
  it.each([
    ["alone", [fail("reels")]],
    ["inside together", [all("together", slow, fail("reels"))]],
    ["inside first-of", [all("first-of", slow, fail("reels"))]],
    ["after a call that goes on", [fail("reels", { wait: false }), slow]],
    [
      "while its end is waited for",
      [fail("reels", { wait: false }), wait(5), hear("reels", "moved")],
    ],
  ])("ends the run and all its branches, %s", async (_, blocks) => {
    const stage = await failure([...blocks, log("next")]);
    expect(stage.message).toBe("Error: it broke");
    expect(stage.log).toEqual([]);
    expect(stage.allDrawn()).toBe(true);
    expect(stage.pending()).toBe(0);
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.reported).toEqual([]);
  });

  it("is reported when its run has already ended", async () => {
    const stage = await failure([fail("reels", { wait: false }), log("next")]);
    expect(stage.message).toBe("finished");
    expect(stage.reported.map(String)).toEqual(["Error: it broke"]);
  });

  it("does not matter in a branch that has lost", async () => {
    const stage = await failure([
      all("first-of", fail("reels"), wait(5)),
      log("next"),
    ]);
    expect(stage.message).toBe("finished");
    expect(stage.reported).toEqual([]);
  });
});

describe("a path that leads nowhere", () => {
  const lost = { from: "event.lost" };
  const call = (values: Record<string, unknown>) => ({
    block: "call",
    target: "reels",
    trigger: "move",
    with: values,
  });

  it("leaves out a parameter that is optional", async () => {
    const stage = await failure([call({ to: { value: 1 }, ms: lost })]);
    expect(stage.message).toBe("finished");
  });

  it.each([
    ["a parameter that is needed", call({ to: lost }), '"to"'],
    ["set", { block: "set", field: "shown.count", to: lost }, "event.lost"],
    [
      "if",
      {
        block: "if",
        condition: { left: lost, is: "not-equal", right: { value: 1 } },
        then: [log("wrong")],
      },
      "event.lost",
    ],
    [
      "for-each",
      { block: "for-each", item: "one", in: lost, do: [log("wrong")] },
      "event.lost",
    ],
  ])("fails the run in %s", async (_, block, words) => {
    const stage = await failure([block], { event: { type: "drawn" } });
    expect(stage.message).toContain(words);
    expect(stage.log).toEqual([]);
    expect(stage.reels.calls).toEqual([]);
  });
});

describe("a value that does not fit", () => {
  it.each([
    [
      "a parameter",
      {
        block: "call",
        target: "reels",
        trigger: "move",
        with: { to: { value: 1 }, ms: { from: "event.type" } },
      },
      "number",
    ],
    [
      "a field",
      { block: "set", field: "won", to: { from: "event.type" } },
      "money",
    ],
    [
      "a list",
      {
        block: "for-each",
        item: "one",
        in: { from: "event.type" },
        do: [log("wrong")],
      },
      "list",
    ],
  ])("fails the run, as %s", async (_, block, words) => {
    const stage = await failure([block], { event: { type: "drawn" } });
    expect(stage.message).toContain(words);
    expect(stage.log).toEqual([]);
    expect(stage.reels.calls).toEqual([]);
  });
});

it("a name that is not in reach fails the run", async () => {
  expect((await failure([move("stage", 1)], {}, [6])).message).toContain(
    "stage",
  );
  expect(
    (await failure([{ block: "run", orchestration: "constructor" }], {}, [12]))
      .message,
  ).toContain("constructor");
});

it("a module that cannot draw what a block set fails the run", async () => {
  const stage = run([wait(1), set("shown.count", "5"), log("next")]);
  stage.model.reader.subscribe(["shown.count"], () => {
    throw new Error("no such element");
  });
  const caught = expect(stage.run.done).rejects.toThrow("no such element");
  await stage.advance(1);
  await caught;
  expect(stage.log).toEqual([]);
});

it("a module that cannot snap is reported, and the others still snap", async () => {
  const stage = run([
    all("together", move("reels", "new"), move("counter", "5")),
  ]);
  const { running } = stage.reels;
  Object.assign(running, {
    snap: () => {
      throw new Error("no such element");
    },
  });
  await stage.advance(2);
  stage.run.cancel();
  await expect(stage.run.done).resolves.toBe("cancelled");
  expect(stage.reported.map(String)).toEqual(["Error: no such element"]);
  expect(stage.counter.drawn()).toBe("0");
});

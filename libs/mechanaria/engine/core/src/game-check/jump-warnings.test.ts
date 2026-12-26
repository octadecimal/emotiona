import { describe, expect, it } from "vitest";
import type { Json, Registry } from "../contract/index.ts";
import { engineFields } from "../engine/index.ts";
import {
  createLamps,
  gameOf,
  hear,
  keep,
  lamp,
  library,
  link,
  move,
  onRound,
  onTrigger,
  set,
  wait,
} from "../graph/stand-ins.test-support.ts";
import { clock } from "../systems/clock/index.ts";
import { answer, play, rounds } from "../walk/stage.test-support.ts";
import { math } from "./demo.test-support.ts";
import { gameCheck } from "./index.ts";

const fieldsOf = (...names: readonly string[]) =>
  Object.fromEntries(
    names.map((name) => [name, { type: "data", start: 0 } as const]),
  );
const fields = fieldsOf("a", "b", "c", "d", "kept");
const given = { with: { it: { type: "data" } } };
const numbered = (name: string, answers: readonly object[]) =>
  Object.fromEntries(answers.map((one, index) => [`${name}${index}`, one]));

/** A group whose trigger `put` has these answers. */
const boxWith = (...puts: readonly object[]) =>
  library("test-box-frontend", {
    fields: { ...fields, ...fieldsOf("x") },
    triggers: { put: { ...given, finishes: "wasPut" } },
    orchestrations: numbered("put", puts),
  });
const box = boxWith(onTrigger("put", wait(3), keep("d", "event.it")));

/** A group that holds a box, with these answers to its own trigger `load`. */
const crateWith = (...loads: readonly object[]) =>
  library("test-crate-frontend", {
    children: { inner: link("test-box-frontend") },
    fields: fieldsOf("x", "e"),
    triggers: { load: { ...given, finishes: "loaded" } },
    exposes: { triggers: { drop: { child: "inner", trigger: "put" } } },
    orchestrations: numbered("load", loads),
  });
const putInside = {
  block: "call",
  target: "inner",
  trigger: "put",
  with: { it: { from: "event.it" } },
};
const crate = crateWith(onTrigger("load", putInside));

function warningsOf(
  orchestrations: Record<string, unknown>,
  groups: Registry = [box, crate],
) {
  const { warnings } = gameCheck({
    game: gameOf(frontendOf(orchestrations)),
    side: "frontend",
    world: {
      libraries: [createLamps().library, ...groups],
      systems: [clock.descriptor],
      engineFields,
    },
    math,
  });
  return warnings.flatMap(({ rule, at }) =>
    rule === "schema" || rule < 55 ? [] : [`${rule} at ${at}`],
  );
}

const frontendOf = (orchestrations: Record<string, unknown>) => ({
  children: {
    one: lamp("lamp"),
    box: link("test-box-frontend"),
    crate: link("test-crate-frontend"),
  },
  fields,
  orchestrations,
});
const put = (it: Json, more = {}) => ({
  block: "call",
  target: "box",
  trigger: "put",
  with: { it: { value: it } },
  ...more,
});
const all = (block: string, ...blocks: readonly unknown[]) => ({
  block,
  do: blocks,
});
const when = (from: string, ...then: readonly unknown[]) => ({
  block: "if",
  condition: { left: { from }, is: "equal", right: { value: 0 } },
  then,
});
const it1 = (...blocks: unknown[]) => ({ it: onRound("drawn", blocks) });
const at = "frontend/orchestrations";

describe("a jump that may end otherwise than the walk is warned of", () => {
  it.each([
    [
      "a field of its own in each branch",
      [all("together", set("a", 1), set("b", 1))],
      [],
    ],
    [
      "one field in two branches",
      [all("together", wait(1), set("a", 1), set("a", 2))],
      [`57 at ${at}/it/do/0/do/2`],
    ],
    [
      "a branch that reads what another sets",
      [all("together", set("a", 1), when("a", wait(1)))],
      [`57 at ${at}/it/do/0/do/1`],
    ],
    [
      "a branch that sets what an earlier one reads",
      [all("together", keep("b", "a.x"), set("a", 1))],
      [`57 at ${at}/it/do/0/do/1`],
    ],
    [
      "one field in a branch and in a group's trigger",
      [all("together", put(1), set("d", 1))],
      [`57 at ${at}/it/do/0/do/1`],
    ],
    [
      "a group's trigger that nothing waits for",
      [put(1, { wait: false }), wait(9)],
      [`57 at ${at}/it/do/0`],
    ],
    [
      "a module's trigger that nothing waits for",
      [move("one", 1, { wait: false })],
      [],
    ],
    [
      "branches that set nothing",
      [all("first-of", wait(1), move("one", 1))],
      [],
    ],
    [
      "branches that set the same",
      [all("first-of", set("a", 1), all("sequence", wait(1), set("a", 1)))],
      [],
    ],
    [
      "branches that set another value",
      [all("first-of", set("a", 1), set("a", 2))],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches of which one sets a field",
      [all("first-of", wait(1), set("a", 1))],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches that set the same on a condition",
      [all("first-of", set("a", 1), when("b", set("a", 1)))],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches that set the same in the two cases of one condition",
      [
        all("first-of", when("b", set("a", 1)), {
          ...when("b", wait(1)),
          else: [set("a", 1)],
        }),
      ],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches that give a group's trigger another value",
      [all("first-of", put(1), put(2))],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches that set a field twice",
      [
        all(
          "first-of",
          ...[1, 2].map(() => all("sequence", set("a", 1), set("a", 2))),
        ),
      ],
      [`56 at ${at}/it/do/0`],
    ],
    [
      "branches that read what they set",
      [
        all(
          "first-of",
          ...[1, 2].map(() => all("sequence", keep("b", "a"), set("a", 1))),
        ),
      ],
      [`56 at ${at}/it/do/0`],
    ],
    ["a kept value that nothing reads", [move("one", 1, { into: "kept" })], []],
    [
      "a condition on a kept value",
      [move("one", 1, { into: "kept" }), when("kept", wait(1))],
      [`55 at ${at}/it/do/1`],
    ],
    [
      "a part of a kept value",
      [{ ...hear("one", "pressed"), into: "kept" }, keep("a", "kept.by")],
      [`55 at ${at}/it/do/1`],
    ],
    [
      "a kept value in a list and in a call",
      [
        move("one", 1, { into: "kept" }),
        {
          block: "for-each",
          item: "each",
          in: { from: "kept" },
          do: [{ ...put(1), with: { it: { from: "kept" } } }],
        },
      ],
      [`55 at ${at}/it/do/1`, `55 at ${at}/it/do/1/do/0`],
    ],
  ] as const)("%s", (_, blocks, expected) => {
    expect(warningsOf(it1(...blocks))).toEqual(expected);
  });

  it("two answers to one event in one phase, but not in two", () => {
    const one = onRound("drawn", [set("a", 1)]);
    const two = onRound("drawn", [wait(1), set("a", 2)]);
    expect(warningsOf({ one, two })).toEqual([`57 at ${at}/two`]);
    expect(warningsOf({ one, two: { ...two, phase: "after" } })).toEqual([]);
    const other = onRound("grid-revealed", [set("a", 2)]);
    expect(warningsOf({ one, other })).toEqual([]);
  });

  describe("answers to one trigger of a group", () => {
    const slow = onTrigger("put", wait(5), set("x", 1));
    const quick = onTrigger("put", wait(1), set("x", 2));
    const of = (block: object, ...puts: readonly object[]) =>
      warningsOf(it1(block), [boxWith(...puts), crate]);
    const second = "frontend/children/box/orchestrations/put1";

    it("that set one field in one phase, but not in two", () => {
      expect(of(put(1), slow, quick)).toEqual([`57 at ${second}`]);
      expect(of(put(1), slow, { ...quick, phase: "after" })).toEqual([]);
    });

    it("of which one reads what the other sets", () => {
      const reads = onTrigger("put", wait(1), keep("a", "x"));
      expect(of(put(1), slow, reads)).toEqual([`57 at ${second}`]);
      const apart = onTrigger("put", wait(1), keep("a", "event.it"));
      expect(of(put(1), slow, apart)).toEqual([]);
    });

    it("in a group inside another, through its own trigger or an exposed one", () => {
      const inside = "frontend/children/crate/orchestrations/inner.put1";
      for (const trigger of ["load", "drop"]) {
        const block = put(1, { target: "crate", trigger });
        expect(of(block, slow, quick)).toEqual([`57 at ${inside}`]);
      }
    });

    it("also when nothing waits for the trigger, which is one more", () => {
      expect(of(put(1, { wait: false }), slow, quick)).toEqual([
        `57 at ${second}`,
        `57 at ${at}/it/do/0`,
      ]);
    });

    it("only when the round calls it", () => {
      expect(of(wait(1), slow, quick)).toEqual([]);
    });
  });

  it("not in what starts outside the round, which no jump goes through", () => {
    const press = {
      title: "Press",
      on: { target: "one", event: "pressed" },
      do: [
        move("one", 1, { into: "kept" }),
        when("kept", all("first-of", wait(1), set("a", 1))),
      ],
    };
    expect(warningsOf({ press })).toEqual([]);
  });

  it("through a run block, also one that leads back to itself", () => {
    expect(
      warningsOf({
        ...it1({ block: "run", orchestration: "more" }),
        more: {
          title: "More",
          do: [
            all("first-of", wait(1), set("a", 1)),
            { block: "run", orchestration: "more" },
          ],
        },
      }),
    ).toEqual([`56 at ${at}/more/do/0`]);
  });
});

/** The same numbers each time, from 0 to below `below`. */
function numbersFrom(seed: number) {
  let state = seed + 1;
  return (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

/**
 * Any blocks, with waits between them. They set and read only the given fields, mostly:
 * now and then a branch uses those of another.
 */
function anyBlocks(pick: (below: number) => number) {
  const one = <Of>(of: readonly [Of, ...Of[]]) => of[pick(of.length)] ?? of[0];
  const block = (depth: number, own: readonly string[]): unknown => {
    const [first, ...rest] = pick(40) === 0 ? ["a", "b", "c"] : own;
    // Without a field, it can only take time.
    if (first === undefined) return pick(2) ? wait(pick(6)) : move("one", 1);
    const mine = [first, ...rest] as const;
    const path = () => one([...mine, "event.sequence", "event.payload.kind"]);
    switch (pick(depth > 2 ? 7 : 13)) {
      case 0:
        return set(one(mine), pick(3));
      case 1:
        return keep(one(mine), path());
      case 2:
        return wait(pick(6));
      case 3:
        return move("one", pick(3), pick(3) ? {} : { wait: false });
      case 4:
        return move("one", 1, { into: "kept" });
      case 5:
        return own.includes("d")
          ? put(pick(3), {
              ...one([
                { target: "box", trigger: "put" },
                { target: "crate", trigger: "load" },
                { target: "crate", trigger: "drop" },
              ]),
              wait: pick(20) > 0,
            })
          : wait(1);
      case 6:
        return pick(20) ? wait(2) : when("kept", set(one(mine), 1));
      case 7:
      case 8:
        return {
          ...when(path(), ...blocks(depth + 1, own)),
          else: blocks(depth + 1, own),
        };
      case 9:
        return {
          block: "for-each",
          item: `item${depth}`,
          in: { value: [1, 2] },
          do: [...blocks(depth + 1, own), keep(one(mine), `item${depth}`)],
        };
      case 10:
        return all("first-of", ...blocks(depth + 1, []));
      case 11:
        return all(
          "together",
          ...mine.map((field) =>
            all("sequence", ...blocks(depth + 1, [field])),
          ),
        );
      default:
        return own.includes("c")
          ? { block: "run", orchestration: "shared" }
          : wait(1);
    }
  };
  const blocks = (depth: number, own: readonly string[]): unknown[] =>
    Array.from({ length: 1 + pick(3) }, () => block(depth, own));
  return blocks;
}

it("without a warning, a jump to any step of any game gives the walk's model", async () => {
  const count = { clean: 0, differs: 0 };
  for (let seed = 0; seed < 160; seed += 1) {
    const pick = numbersFrom(seed * 7919);
    const blocks = anyBlocks(pick);
    const orchestrations = {
      shared: {
        title: "Shared",
        do: [wait(pick(4)), keep("c", "event.sequence")],
      },
      first: onRound("spin-started", blocks(0, ["a", "b", "c", "d"])),
      many: onRound("drawn", blocks(0, ["a", "c"])),
      again: onRound("drawn", blocks(1, ["b", "d"])),
      after: onRound("drawn", blocks(1, ["a", "b", "c", "d"]), {
        phase: "after",
      }),
      last: onRound("round-completed", blocks(0, ["a", "b", "c", "d"])),
    };
    // Now and then, two answers to one trigger set the same field.
    const other = () => (pick(4) ? "x" : "d");
    const groups = [
      boxWith(
        onTrigger("put", wait(pick(6)), keep("d", "event.it")),
        onTrigger("put", wait(pick(6)), set(other(), pick(3))),
      ),
      crateWith(
        onTrigger("load", putInside),
        onTrigger("load", wait(pick(6)), set(pick(4) ? "e" : "x", pick(3))),
      ),
    ];
    const start = () => play(frontendOf(orchestrations), { groups });

    const walked = start();
    // What a jump cannot keep is left out. Only reading it is warned of.
    const seen = (stage: typeof walked) => ({ ...stage.all(), kept: null });
    const stops: Record<string, Json>[] = [];
    walked.graph.model.reader.subscribe(["round.cursor"], () =>
      stops.push(seen(walked)),
    );
    walked.engine.present(answer(rounds.loss));
    await walked.untilIdle();
    stops.splice(-1, 1, seen(walked));

    const jumped = start();
    jumped.engine.resumeAt(answer(rounds.loss));
    const jumps = stops.map((_, index) => {
      jumped.engine.jumpTo(index + 1);
      return seen(jumped);
    });
    expect([...walked.reported, ...jumped.reported]).toEqual([]);
    if (warningsOf(orchestrations, groups).length === 0) {
      count.clean += 1;
      expect(jumps, `game ${seed}`).toEqual(stops);
    } else if (JSON.stringify(jumps) !== JSON.stringify(stops)) {
      count.differs += 1;
    }
  }
  // Enough of each, or this shows nothing.
  expect(count.clean).toBeGreaterThan(50);
  expect(count.differs).toBeGreaterThan(10);
}, 60_000);

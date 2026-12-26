import { expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { jsonSchema, type Problem } from "mechanaria-engine-core/contract";
import { checkGame, type Game } from "mechanaria-engine-core/document";
import { checkMathFacts } from "mechanaria-engine-core/math";
import { z } from "zod";
import {
  pocketMath,
  pocketWorld,
} from "../create-document/samples.test-support.ts";
import { read } from "../reading/index.ts";
import { openStandIn, standInGame } from "../stand-in/index.ts";
import { checksOf, issuesOf } from "./index.ts";

const folder = new URL(
  "../../../../engine/core/schemas/samples/invalid/game/",
  import.meta.url,
);
const sampleSchema = z.object({
  fails: z.object({ rule: z.union([z.number(), z.string()]), at: z.string() }),
  math: z.unknown().optional(),
  scenes: z
    .record(
      z.string(),
      z.object({
        elements: z.array(z.unknown()),
        grid: z.object({ columns: z.number(), rows: z.number() }).optional(),
      }),
    )
    .optional(),
  document: z.unknown(),
});
const elementSchema: z.ZodType<{
  id: string;
  name: string;
  kind: string;
  children: z.output<typeof elementSchema>[];
}> = z.lazy(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    kind: z.string().default("shape"),
    children: z.array(elementSchema),
  }),
);

/** The list of one of the core's samples of a game that fails one rule. */
function sample(name: string) {
  const parsed = sampleSchema.parse(
    JSON.parse(readFileSync(new URL(`${name}.json`, folder), "utf8")),
  );
  const checked = checkGame(jsonSchema.parse(parsed.document));
  if (!checked.ok) return undefined;
  const game: Game = checked.value;
  let math = { ...pocketMath, identity: game.math.identity };
  if (parsed.math !== undefined) {
    const facts = checkMathFacts(parsed.math);
    if (!facts.ok) throw new Error("The sample's math cannot be read.");
    math = facts.value;
  }
  const scenes = Object.fromEntries(
    Object.keys(game.scenes).map((id) => [
      id,
      {
        id,
        revision: "1",
        grid: parsed.scenes?.[id]?.grid ?? {
          columns: math.grid.reels,
          rows: math.grid.rows,
        },
        elements: z
          .array(elementSchema)
          .parse(parsed.scenes?.[id]?.elements ?? []),
      },
    ]),
  );
  const reading = read({ game, world: pocketWorld, math, scenes });
  return { fails: parsed.fails, reading, issues: issuesOf({ game, reading }) };
}

const orchestration = "Show the orchestration";

/** By sample, the title of its row and what the row's first button says. */
const rows: Readonly<Record<string, readonly [string, string?]>> = {
  "rule-06-inside-a-group": [
    "Probe · names something it cannot reach",
    orchestration,
  ],
  "rule-18-element-not-in-its-scene": [
    "Label · names something the game does not have",
    "Show the module",
  ],
  "rule-18-moves-an-element-of-no-scene": [
    "Probe · names something the game does not have",
    orchestration,
  ],
  "rule-18-plays-no-sound": [
    "Probe · names something the game does not have",
    orchestration,
  ],
  "rule-18-sets-no-element": [
    "Probe · names something the game does not have",
    orchestration,
  ],
  "rule-18-sets-no-scene": [
    "Probe · names something the game does not have",
    orchestration,
  ],
  "rule-18-sets-no-sound": [
    "Probe · names something the game does not have",
    orchestration,
  ],
  "rule-18-starts-with-no-element": [
    "The game · names something the game does not have",
  ],
  "rule-18-starts-with-no-scene": [
    "The game · names something the game does not have",
  ],
  "rule-18-starts-with-no-sound": [
    "The game · names something the game does not have",
  ],
  "rule-30-nothing-to-fill-a-reference": [
    "Label · value is not set",
    "Show the module",
  ],
  "rule-50-another-math": [
    "The game is made for another math",
    "Show the math",
  ],
  "rule-51-nothing-answers": [
    "Drawn has no orchestration",
    "Show on the mode map",
  ],
  "rule-51-only-claimed": [
    "Award applied has no orchestration",
    "Show on the mode map",
  ],
  "rule-52-no-such-symbol": [
    "Answer · compares a symbol that the math does not have",
    orchestration,
  ],
  "rule-53-another-grid": [
    "Scene table · does not fit the math's grid",
    "Show the scene",
  ],
  "rule-54-drawn-by-code": ["Label draws in code", "Show the module"],
  "rule-55-reads-what-is-kept": [
    "Answer · may differ after a jump",
    orchestration,
  ],
  "rule-56-branches-differ": [
    "Answer · may differ after a jump",
    orchestration,
  ],
  "rule-57-answers-to-one-trigger": [
    "Answer · may differ after a jump",
    orchestration,
  ],
  "rule-57-at-the-same-time": [
    "Answer · may differ after a jump",
    orchestration,
  ],
  "rule-57-nobody-waits": ["Answer · may differ after a jump", orchestration],
};

it("has a row for every sample of the core's check that can be opened", () => {
  const opened = readdirSync(folder)
    .filter((file) => file.startsWith("rule-"))
    .map((file) => file.replace(".json", ""))
    .filter((name) => sample(name));
  expect(opened).toEqual(Object.keys(rows));
});

it.each(Object.entries(rows))("lists %s", (name, [title, show]) => {
  const found = sample(name);
  if (!found) throw new Error("The sample does not open.");
  const { fails, reading, issues } = found;
  const problem = [...reading.errors, ...reading.warnings].find(
    ({ rule, at }) => rule === fails.rule && at === fails.at,
  );
  expect(problem).toBeDefined();
  const row = issues.find((issue) => issue.title === title);
  expect(row?.severity).toBe(
    reading.errors.some(({ rule }) => rule === fails.rule)
      ? "error"
      : "warning",
  );
  expect(row?.places[0]?.show).toBe(show);
});

/** The list of the stand-in game with problems of the test's own. */
async function listed(errors: Problem[], warnings: Problem[] = []) {
  const { studio } = await openStandIn();
  const { game, reading } = studio.document.read();
  return issuesOf({ game, reading: { ...reading, errors, warnings } });
}

const lamp = "frontend/children/meter//children/lamp/";
const link = "frontend/children/meter";

it.each([
  [2, "a value does not fit"],
  [5, "a name is taken"],
  [6, "names something it cannot reach"],
  [7, "a call has the wrong parameters"],
  [8, "a call keeps what it does not wait for"],
  [9, "reads what nothing declares"],
  [10, "sets a field of the engine"],
  [11, "a field is declared twice"],
  [12, "leads back to itself"],
  [13, "links a library that is not there"],
  [14, "changes what the library does not have"],
  [15, "shows what its children do not have"],
  [16, "a trigger has no answer"],
  [17, "replaces what is locked"],
  [18, "names something the game does not have"],
  [52, "compares a symbol that the math does not have"],
  [53, "does not fit the math's grid"],
  [55, "may differ after a jump"],
  [56, "may differ after a jump"],
  [57, "may differ after a jump"],
])("words rule %i and leads to its place", async (rule, words) => {
  const [issue] = await listed([
    { rule, at: `${link}/library`, message: "Why." },
  ]);
  expect(issue).toMatchObject({
    severity: "error",
    title: `Meter · ${words}`,
    text: "Why.",
    places: [
      {
        show: "Show the group",
        target: { kind: "module", path: `${link}/` },
      },
    ],
  });
});

it("leads from inside a library group to the nearest place first", async () => {
  const [issue] = await listed([
    { rule: 6, at: `${link}/orchestrations/lamp.look/do/0`, message: "Why." },
  ]);
  expect(issue?.places.map(({ target }) => target)).toEqual([
    { kind: "module", path: `${link}/` },
  ]);
  const [root] = await listed(
    [],
    [
      {
        rule: 30,
        at: `${link}/references/lamp.root`,
        message: 'The element "root" is not set.',
      },
    ],
  );
  expect(root).toMatchObject({
    title: "Lamp · root is not set",
    text: "Pick an element.",
    places: [{ show: "Show the module", target: { path: lamp } }],
  });
});

it("leads to an orchestration, to a scene and to the math", async () => {
  const at = "frontend/orchestrations/started";
  const issues = await listed([
    { rule: 6, at: `${at}/do/0`, message: "Why." },
    { rule: 53, at: "scenes/main", message: "Why." },
    { rule: 18, at: "stage/0", message: "Why." },
    { rule: 50, at: "math/identity", message: "Why." },
    { rule: 9, at: "frontend/fields/nothing", message: "Why." },
    { rule: 51, at: "frontend/orchestrations", message: 'x "variable-set"' },
  ]);
  expect(
    issues.map(({ title, places }) => [
      title,
      places.map(({ show, target }) => `${show}: ${target.kind}`),
    ]),
  ).toEqual([
    [
      "Round started · names something it cannot reach",
      ["Show the orchestration: orchestration"],
    ],
    ["Scene main · does not fit the math's grid", ["Show the scene: scene"]],
    [
      "The stage · names something the game does not have",
      ["Show the scene: scene"],
    ],
    ["The game is made for another math", ["Show the math: math"]],
    // No view shows the fields of the game, so the row has no button.
    ["The game · reads what nothing declares", []],
    ["Variable set has no orchestration", ["Show on the mode map: mode-map"]],
  ]);
  expect(issues.at(-1)?.text).toBe(
    "The math package records this event. The game cannot run until it is answered.",
  );
});

it("puts errors first, then unset references, unused sounds and code", async () => {
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      sounds: {
        ...standInGame.sounds,
        coin: { title: "Coin shower", kind: "effect" },
      },
      frontend: { ...standInGame.frontend, orchestrations: {} },
    },
  });
  studio.document.run({
    command: "clear-reference",
    at: { link: "frontend/children/button", name: "press" },
  });
  expect(
    issuesOf(studio.document.read()).map(({ severity, title }) => [
      severity,
      title,
    ]),
  ).toEqual([
    ["error", "Round started has no orchestration"],
    ["error", "Round completed has no orchestration"],
    ["warning", "Button · press is not set"],
    ["warning", "Click is not used"],
    ["warning", "Coin shower is not used"],
    ["warning", "Lamp draws in code"],
  ]);
});

it("counts one row more for a cleared root with its parts, until undo", async () => {
  const { studio } = await openStandIn();
  const list = () => issuesOf(studio.document.read());
  const before = list().length;
  expect(
    studio.document.run({
      command: "clear-reference",
      at: { link: "frontend/children/button", name: "root" },
    }),
  ).toEqual([]);
  expect(list()).toHaveLength(before + 1);
  expect(list()).toContainEqual(
    expect.objectContaining({
      title: "Button · root is not set",
      text: "Pick an element. 1 part takes its element from it.",
    }),
  );
  studio.document.undo();
  expect(list()).toHaveLength(before);
});

it("works the list out once for each reading", async () => {
  const { studio } = await openStandIn();
  const state = studio.document.read();
  expect(issuesOf(state)).toBe(issuesOf(state));
});

it("counts the references that are unset and those that are lost", async () => {
  const { studio } = await openStandIn();
  const { game, reading } = studio.document.read();
  const at = (rule: number, at: string) => ({ rule, at, message: "Why." });
  expect(
    checksOf(game, {
      ...reading,
      warnings: [at(30, `${link}/references/lamp.glow`)],
      errors: [
        at(18, `${link}/references/lamp.root/element`),
        at(18, `${link}/library`),
        at(14, `${link}/references/nothing`),
        at(18, "stage/0"),
      ],
    }).references,
  ).toEqual({ unset: 1, lost: 2 });
});

it("says nothing of the events while a library is missing", async () => {
  const { studio } = await openStandIn();
  const { game, reading } = studio.document.read();
  expect(checksOf(game, reading).events).toEqual({ answered: 2, of: 2 });
  const missing = { rule: 13, at: `${link}/library`, message: "Gone." };
  expect(
    checksOf(game, { ...reading, errors: [missing] }).events,
  ).toBeUndefined();
});

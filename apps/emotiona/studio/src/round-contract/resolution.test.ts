import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1.json";
import exactCases from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1-exact.json";
import canonical from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1-math.txt?raw";
import { readRound, readSnapshot } from "./consumer";
import { resolveLines } from "./resolution";
import { readDraftJson } from "./resolution-json";

const hash = "e3dc29ed2c83d8128d8b3643ed889666cc5a64204ae854d987cdb0028c6b5689";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

function draft() {
  const { definition } = fixture.snapshot;
  const parent = {
    id: "shared",
    symbols: [...definition.symbols],
    strips: definition.strips.map((strip) => [...strip]),
    lines: [...definition.lines],
    awards: definition.awards.map(({ symbolId, count }, index) => ({
      symbolId,
      count,
      amount: [["0.75", "1", "2"][index] ?? ""],
      quantize: "exact",
    })),
  };
  return {
    version: 1,
    evaluatorVersion: 1,
    streamVersion: 1,
    id: definition.id,
    modeId: definition.modeId,
    modes: [parent, { id: definition.modeId, parent: parent.id }] as const,
  };
}

it("pins resolved Lines bytes and hash", async () => {
  await expect(resolveLines(JSON.stringify(draft()))).resolves.toMatchObject({
    canonicalMath: canonical.trimEnd(),
    mathHash: hash,
  });
});

it("allows eleven keys at the draft root while preserving nested and duplicate checks", async () => {
  const fields = Object.fromEntries(
    Array.from({ length: 11 }, (_, index) => [String(index), index]),
  );
  expect(readDraftJson(JSON.stringify(fields))).toEqual(fields);
  expect(() => readDraftJson(JSON.stringify({ nested: fields }))).toThrow(
    "object exceeds resolution limit",
  );
  expect(() => readDraftJson('{"version":1,"version":1}')).toThrow(
    "duplicate JSON key",
  );
  await expect(
    resolveLines(JSON.stringify({ ...draft(), unexpected: true })),
  ).rejects.toThrow("unknown resolution field");
});

it.each(exactCases)(
  "resolves exact award $amount with $quantize",
  async (row) => {
    const input = draft();
    const [first] = input.modes[0].awards;
    if (!first) throw new Error("missing fixture award");
    first.amount = row.amount;
    first.quantize = row.quantize;
    const result = resolveLines(JSON.stringify(input));
    if (row.error) {
      await expect(result).rejects.toThrow(row.error);
    } else {
      await expect(result).resolves.toMatchObject({
        snapshot: {
          definition: {
            awards: [
              { amount: row.units },
              { amount: "1000000" },
              { amount: "2000000" },
            ],
          },
        },
      });
    }
  },
);

it("separates presentation and inherited input from math but preserves reel order", async () => {
  const input = draft();
  const [parent, child] = input.modes;
  parent.symbols.reverse();
  parent.lines.reverse();
  parent.awards.reverse();
  const award = parent.awards.at(-1);
  if (!award) throw new Error("missing fixture award");
  award.amount = ["6/8"];
  const targetHash = "a".repeat(64);
  const presentation = { label: "Lines 🟠", layout: "portrait" };
  const edited = {
    presentation,
    targetHash,
    modes: [
      { strips: parent.strips.map((strip) => [...strip]), ...child },
      parent,
    ] as const,
    id: "copy",
    streamVersion: input.streamVersion,
    modeId: input.modeId,
    evaluatorVersion: input.evaluatorVersion,
    version: input.version,
  };
  const resolved = await resolveLines(JSON.stringify(edited));
  expect(resolved).toMatchObject({
    mathHash: hash,
    targetHash,
    presentation,
    streamVersion: 1,
    snapshot: { id: hash, definition: { id: "copy" } },
  });
  expect(Object.isFrozen(resolved.snapshot.definition.strips[0])).toBe(true);
  const firstStrip = edited.modes[0].strips[0];
  if (!firstStrip) throw new Error("missing fixture strip");
  firstStrip[0] = "coral";
  const mutated = await resolveLines(JSON.stringify(edited));
  expect(mutated.mathHash).not.toBe(hash);
  expect(mutated.snapshot.definition.strips[0]).toEqual(["coral", "blue"]);
  await expect(
    resolveLines(
      JSON.stringify({
        ...edited,
        modes: [{ ...child, strips: null }, parent],
      }),
    ),
  ).resolves.toMatchObject({ mathHash: hash });
});

it("validates the original whole-round ledgers against the resolved math", async () => {
  const result = await resolveLines(JSON.stringify(draft()));
  const snapshot = readSnapshot(result.snapshot);
  expect(fixture.snapshot.id).toBe("cyclic-lines-resolved");
  expect(snapshot.definition.id).toBe("cyclic-lines");
  const ledgers = fixture.rounds.map((round) =>
    readRound({ ...round, snapshotId: snapshot.id }, snapshot),
  );
  expect(ledgers.map((round) => round.events.at(-1)?.runningTotal)).toEqual([
    2_750_000n,
    0n,
  ]);
});

it("rejects broken inheritance, references, duplicates and oversized math", async () => {
  const input = draft();
  const [parent, child] = input.modes;
  const [firstAward, secondAward] = parent.awards;
  const [firstLine] = parent.lines;
  const invalid: [unknown, string][] = [
    [
      { ...input, modes: [{ ...parent, id: child.id }, child] },
      "duplicate mode ID",
    ],
    [
      { ...input, modes: [{ ...parent, parent: child.id }, child] },
      "cyclic inheritance",
    ],
    [
      { ...input, modes: [parent, { ...child, parent: "absent" }] },
      "unknown mode reference",
    ],
    [
      { ...input, modes: [{ ...parent, symbols: ["amber", "amber"] }, child] },
      "invalid symbol IDs",
    ],
    [
      {
        ...input,
        modes: [{ ...parent, lines: [firstLine, firstLine] }, child],
      },
      "invalid lines",
    ],
    [
      {
        ...input,
        modes: [
          { ...parent, awards: [firstAward, { ...secondAward, count: 3 }] },
          child,
        ],
      },
      "invalid awards",
    ],
    [
      {
        ...input,
        modes: [
          {
            ...parent,
            awards: [
              { ...firstAward, amount: Array.from({ length: 32 }, () => "1") },
            ],
          },
          child,
        ],
      },
      "array exceeds",
    ],
    [
      {
        ...input,
        modes: [{ ...parent, awards: [["amber", 3, ["1"], "exact"]] }, child],
      },
      "expected resolution object",
    ],
    [
      {
        ...input,
        modes: [
          { ...parent, strips: parent.strips.map(() => ["absent"]) },
          child,
        ],
      },
      "invalid strip",
    ],
    [
      {
        ...input,
        modes: [
          {
            ...parent,
            strips: parent.strips.map(() =>
              Array.from({ length: 4097 }, () => "amber"),
            ),
          },
          child,
        ],
      },
      "array exceeds",
    ],
    [
      {
        ...input,
        modes: [
          parent,
          { ...child, parent: "layer-0" },
          ...Array.from({ length: 15 }, (_, index) => ({
            id: `layer-${index}`,
            parent: index === 14 ? parent.id : `layer-${index + 1}`,
          })),
        ],
      },
      "inheritance exceeds depth limit",
    ],
    [{ ...input, version: 2 }, "unsupported version"],
    [{ ...input, evaluatorVersion: 2 }, "unsupported version"],
    [{ ...input, streamVersion: 2 }, "unsupported version"],
  ];
  for (const [value, message] of invalid) {
    await expect(resolveLines(JSON.stringify(value))).rejects.toThrow(message);
  }
});

it("rejects duplicate keys and noncanonical JSON integers before normalization", async () => {
  const raw = JSON.stringify(draft());
  for (const [key, replacement] of [
    ['"version":1', '"version":1,"ver\\u0073ion":1'],
    ['"count":3', '"count":3,"count":3'],
    ['"quantize":"exact"', '"quantize":{"exact":null}'],
    ['"count":3', '"count":3e0'],
    ['"count":3', '"count":3.0'],
    ['"count":3', '"count":4294967296'],
    ['"rows":[0,0,0,0,0]', '"rows":[-0,0,0,0,0]'],
  ] as const) {
    expect(raw).toContain(key);
    await expect(resolveLines(raw.replace(key, replacement))).rejects.toThrow();
  }
  await expect(resolveLines(raw + " ".repeat(256 * 1024))).rejects.toThrow(
    "byte limit",
  );
});

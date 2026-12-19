import identity from "../../../../crates/emotiona-contract/tests/fixtures/free-spins-v5-identity.json";
import {
  decodeLinesDraft,
  linesAuthoringJson,
} from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { fullLayout } from "./topology";
import { classicWinRules } from "./win-rules";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../crates/emotiona-contract/tests/fixtures/free-spins-v5.json";
import { resolveLines } from "./resolution";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

it("resolves an eleven-field policy draft to the same identity as Rust", async () => {
  const input = {
    ...fixture,
    presentation: { label: "Maximum return", layout: "test" },
    targetHash: "a".repeat(64),
    maximumReturnPolicy: { version: 1, kind: "capped-continuation" },
  };
  const json = JSON.stringify(input);
  expect(Object.keys(input)).toHaveLength(11);
  await expect(resolveLines(json)).resolves.toMatchObject({
    snapshot: { evaluatorVersion: 5 },
    mathHash:
      "aeec975ba13fb18d751678d033af024b37f04d9fd0e429cf270653837502101b",
  });
  await expect(
    resolveLines(
      json.replace("{", '{"maximumReturnPolicy":{},"maximumReturnPolicy":{},'),
    ),
  ).rejects.toThrow("duplicate JSON key");
  await expect(
    resolveLines(JSON.stringify({ ...input, unexpected: true })),
  ).rejects.toThrow("unknown resolution field");
  await expect(
    resolveLines(JSON.stringify({ ...input, unexpected: true, extra: true })),
  ).rejects.toThrow("object exceeds resolution limit");
  await expect(
    resolveLines(
      JSON.stringify({ ...input, presentation: undefined, unexpected: true }),
    ),
  ).rejects.toThrow("unknown resolution field");
});

it("binds the Free Spins rules and resolved modes while ignoring presentation", async () => {
  const resolve = (input: unknown) => resolveLines(JSON.stringify(input));
  const initial = await resolve(fixture);
  expect(initial.snapshot.evaluatorVersion).toBe(5);
  expect(JSON.parse(initial.canonicalMath)).toMatchObject([
    "emotiona-free-spins-math",
    5,
    ["emotiona-win-rules-math", 4, expect.any(Array), expect.any(Object)],
    [
      "emotiona-lines-math",
      1,
      1,
      1,
      1,
      "free-spins",
      ["a", "star"],
      fixture.modes[1]?.strips,
      [],
      [],
    ],
    fixture.freeSpins,
  ]);

  const changed = await resolve({
    ...fixture,
    freeSpins: { ...fixture.freeSpins, entryThreshold: 14 },
  });
  expect(changed.mathHash).not.toBe(initial.mathHash);
  const inherited = {
    ...fixture,
    modes: [fixture.modes[0], { id: "free-spins", parent: "base" }],
  };
  const restored = await resolve({
    ...inherited,
    presentation: { label: "Demo", layout: "Vertical" },
  });
  expect(restored.mathHash).toBe((await resolve(inherited)).mathHash);
  expect(restored.mathHash).not.toBe(initial.mathHash);
});

it("rejects a trigger symbol missing from either mode", async () => {
  await expect(
    resolveLines(
      JSON.stringify({
        ...fixture,
        modes: [
          fixture.modes[0],
          {
            id: "free-spins",
            symbols: ["a"],
            parent: "base",
            strips: Array.from({ length: 5 }, () => ["a"]),
          },
        ],
      }),
    ),
  ).rejects.toThrow("trigger symbol in both modes");
});

it("pins inherited and feature-only weighted authoring including zero filtering", async () => {
  // Legacy v5 codec hash remains pinned unchanged.
  expect((await resolveLines(JSON.stringify(identity.draft))).mathHash).toBe(
    identity.inheritedHash,
  );
  const legacyWeighted = {
    ...identity.draft,
    modes: [
      identity.draft.modes[0],
      {
        id: "free-spins",
        parent: "base",
        independentWeights: [["a", 12]],
      },
    ],
  };
  expect((await resolveLines(JSON.stringify(legacyWeighted))).mathHash).toBe(
    identity.weightedHash,
  );

  // Studio feature drafts cut over to Evaluator 8 with legacy featureWeights normalized.
  const base = decodeLinesDraft({
    ...orchardLines,
    symbols: orchardLines.symbols
      .filter(({ id }) => id === "cherry" || id === "star")
      .map((symbol) =>
        symbol.id === "cherry" ? { ...symbol, id: "a" } : symbol,
      ),
    strips: identity.draft.modes[0]?.strips,
    lines: [],
    awards: [],
    winRules: identity.draft.winRules,
    freeSpins: identity.draft.freeSpins,
  });
  const inheritedAuthoring = linesAuthoringJson(base);
  const inherited = await resolveLines(inheritedAuthoring);
  expect(inherited.snapshot.evaluatorVersion).toBe(8);
  expect(inherited.composed?.features).toHaveLength(1);

  const weighted = decodeLinesDraft({
    ...base,
    featureWeights: identity.featureWeights,
  });
  const authoring = linesAuthoringJson(weighted);
  expect(JSON.parse(authoring)).toMatchObject({
    evaluatorVersion: 8,
    modes: [
      { id: "base", strips: identity.draft.modes[0]?.strips },
      { id: "free-spins", parent: "base", independentWeights: [["a", 12]] },
    ],
  });
  const resolvedWeighted = await resolveLines(authoring);
  expect(resolvedWeighted.snapshot.evaluatorVersion).toBe(8);
  expect(resolvedWeighted.mathHash).not.toBe(inherited.mathHash);
});

it("drops stale automatic provenance and reports incompatible feature adoption", () => {
  const value = {
    ...orchardLines,
    freeSpins: identity.draft.freeSpins,
    autoFreeSpinsWinRules: true,
  };
  expect(() => decodeLinesDraft(value)).toThrow(
    "also adopt Paytable and win rules",
  );
  // Composable v8 allows Free Spins with custom topology layouts and drops autoFreeSpinsWinRules,
  // while omitting full-rectangular layout so has_topology() is not triggered spuriously.
  const customLayout = { heights: [2, 3, 3, 3, 2], inactive: [] };
  const customFreeSpins = {
    ...identity.draft.freeSpins,
    entryThreshold: 3,
    retriggerThreshold: 3,
  };
  const withLayout = decodeLinesDraft({
    ...value,
    freeSpins: customFreeSpins,
    lines: [{ id: "top", rows: [0, 0, 0, 0, 0] }],
    winRules: { ...classicWinRules, layout: customLayout },
  });
  expect(withLayout.freeSpins).toEqual(customFreeSpins);
  expect(withLayout.winRules?.layout).toEqual(customLayout);
  expect(withLayout.autoFreeSpinsWinRules).toBeUndefined();
  const withFullLayout = decodeLinesDraft({
    ...value,
    winRules: { ...classicWinRules, layout: fullLayout },
  });
  expect(withFullLayout.winRules?.layout).toBeUndefined();
  expect(() =>
    decodeLinesDraft({
      ...value,
      winRules: classicWinRules,
      freeSpins: { ...value.freeSpins, symbolId: "missing" },
    }),
  ).toThrow("Enable the Free Spins trigger symbol");
  expect(
    decodeLinesDraft({ ...value, winRules: classicWinRules })
      .autoFreeSpinsWinRules,
  ).toBe(true);
  expect(
    decodeLinesDraft({
      ...value,
      winRules: { ...classicWinRules, stack: "product" },
    }).autoFreeSpinsWinRules,
  ).toBeUndefined();
});

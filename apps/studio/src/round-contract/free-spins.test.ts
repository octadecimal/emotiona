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
  const inherited = await resolveLines(linesAuthoringJson(base));
  expect(inherited.mathHash).toBe(identity.inheritedHash);

  const weighted = decodeLinesDraft({
    ...base,
    featureWeights: identity.featureWeights,
  });
  const authoring = linesAuthoringJson(weighted);
  expect(JSON.parse(authoring)).toMatchObject({
    modes: [
      { id: "base", strips: identity.draft.modes[0]?.strips },
      { id: "free-spins", parent: "base", independentWeights: [["a", 12]] },
    ],
  });
  expect((await resolveLines(authoring)).mathHash).toBe(identity.weightedHash);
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
  expect(() =>
    decodeLinesDraft({
      ...value,
      winRules: { ...classicWinRules, layout: fullLayout },
    }),
  ).toThrow("Switch layouts in Win Rules");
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

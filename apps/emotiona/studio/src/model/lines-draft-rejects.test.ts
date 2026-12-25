import { beforeEach, expect, it, vi } from "vitest";
import type * as Resolution from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import { decodeLinesDraft } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardFreeSpins } from "./orchard-free-spins";
import { defaultAnteBetMode, defaultBuyBonusMode } from "./wager-modes";

// Game's tick rests on every commit being a game that resolves, so an edit
// that breaks one has to fail before it reaches the draft.

const unresolvable = vi.hoisted(() => ({ wager: "" }));

vi.mock("../round-contract/resolution", async (importOriginal) => {
  const actual = await importOriginal<typeof Resolution>();
  return {
    ...actual,
    resolveLinesMath: (json: string) => {
      const math = JSON.parse(json) as { wagerMode?: { id: string } };
      if (unresolvable.wager === (math.wagerMode?.id ?? "base"))
        throw new Error(`${unresolvable.wager} does not resolve`);
      return actual.resolveLinesMath(json);
    },
  };
});

const starter = decodeLinesDraft(orchardFreeSpins);
const wagers = [defaultAnteBetMode(), defaultBuyBonusMode("free-spins")];

beforeEach(() => {
  unresolvable.wager = "";
});

function commit(change: (value: LinesDraft) => unknown) {
  const draft = createStudioDraft(starter, decodeLinesDraft, "base");
  try {
    draft.edit("Break", (value) => change(value));
  } finally {
    // A refused edit leaves the last valid game committed.
    if (draft.history.get().position === 0)
      expect(draft.revision.get().value).toBe(starter);
  }
  return draft;
}

it.each<[string, (value: LinesDraft) => unknown, RegExp]>([
  [
    "a repeated symbol",
    (value) => ({ ...value, symbols: [...value.symbols, value.symbols[0]] }),
    /symbol ids must be unique/iu,
  ],
  [
    "a strip stop without a symbol",
    ({ strips: [, ...strips], ...value }) => ({
      ...value,
      strips: [["nobody"], ...strips],
    }),
    /invalid strip/iu,
  ],
  [
    "an empty strip",
    ({ strips: [, ...strips], ...value }) => ({
      ...value,
      strips: [[], ...strips],
    }),
    /invalid strip/iu,
  ],
  [
    "a win rule it can't read",
    (value) => ({
      ...value,
      winRules: { ...value.winRules, wilds: [{ symbol: "nobody" }] },
    }),
    /winRules/u,
  ],
  [
    "an award past the payout limit",
    ({ awards: [first, ...awards], ...value }) => ({
      ...value,
      awards: [{ ...first, multiplier: "9000000000000" }, ...awards],
    }),
    /payout limit/iu,
  ],
])("refuses to commit %s", (_label, change, reason) => {
  expect(() => commit(change)).toThrow(reason);
});

it("refuses to commit a base game that doesn't resolve", () => {
  unresolvable.wager = "base";
  expect(() => commit((value) => ({ ...value }))).toThrow(
    "base does not resolve",
  );
});

it.each(wagers)(
  "refuses to commit when $label is enabled and doesn't resolve",
  (wager) => {
    const others = wagers.filter(({ id }) => id !== wager.id);
    const withWager = (enabled: boolean) => (value: LinesDraft) => ({
      ...value,
      wagerModes: [...others, { ...wager, enabled }],
    });
    unresolvable.wager = wager.id;
    expect(() => commit(withWager(true))).toThrow(
      `${wager.id} does not resolve`,
    );
    expect(commit(withWager(false)).history.get().position).toBe(1);
  },
);

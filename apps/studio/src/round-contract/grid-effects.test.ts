import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import identity from "../../../../crates/emotiona-contract/tests/fixtures/grid-effects-v7-identity.json";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import {
  isFreeSpinsAuthoring,
  readTargetRound,
} from "../targets/round-evidence";
import { resolveLines } from "./resolution";
import { readSeededLedger } from "./seeded";

afterEach(() => vi.unstubAllGlobals());

it("binds topology, action order and canonical grid weights to the shared evaluator identity", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const { draft, hash } = identity;
  const initial = await resolveLines(JSON.stringify(draft));
  expect(initial.snapshot.evaluatorVersion).toBe(7);
  expect(initial.mathHash).toBe(hash);
  expect(JSON.parse(initial.canonicalMath)).toMatchObject([
    "emotiona-grid-effects-math",
    7,
    [
      "emotiona-win-rules-math",
      6,
      expect.any(Array),
      expect.objectContaining({ layout: draft.winRules.layout }),
    ],
    {
      repeat: "cascade",
      limit: 2,
      refill: [
        ["a", 1],
        ["star", 3],
      ],
      actions: [
        draft.gridEffects.actions[0],
        {
          id: "coin",
          kind: "collect",
          select: { kind: "random" },
          values: [
            ["3000000", 1],
            ["5000000", 3],
          ],
        },
        draft.gridEffects.actions[2],
      ],
    },
  ]);
  const changed = await resolveLines(
    JSON.stringify({
      ...draft,
      gridEffects: {
        ...draft.gridEffects,
        actions: [...draft.gridEffects.actions].reverse(),
      },
    }),
  );
  expect(changed.mathHash).not.toBe(hash);
  const maximumReturnPolicy = { version: 1, kind: "capped-continuation" };
  const optedIn = await resolveLines(
    JSON.stringify({ ...draft, maximumReturnPolicy }),
  );
  expect(optedIn.snapshot.evaluatorVersion).toBe(7);
  expect(JSON.parse(optedIn.canonicalMath)).toEqual([
    "emotiona-maximum-return-math",
    JSON.parse(initial.canonicalMath),
    maximumReturnPolicy,
  ]);
  expect(optedIn.mathHash).not.toBe(hash);
});

it("explains which History groups to adopt when Grid Effects has no Win Rules", () => {
  expect(() =>
    decodeLinesDraft({
      ...orchardLines,
      gridEffects: identity.draft.gridEffects,
    }),
  ).toThrow("also adopt Paytable and win rules");
});

const revealed = [
  ["star", "a", "a"],
  ["a", "a", "a"],
  ["a", "a", "a"],
  ["a", "a", "a"],
  ["a", "a", "a"],
];
const collected = [["star", null, "a"], ...revealed.slice(1)];
const hold = {
  kind: "grid-transformed",
  action: "hold",
  operation: "hold",
  before: revealed,
  after: revealed,
  held: [[0, 0]],
  positions: [],
  drawSequences: [],
  collected: "0",
};
const draw = {
  kind: "drawn",
  id: "grid-9-0-1",
  bound: 4,
  value: 0,
  rejected: 0,
};
const collection = {
  kind: "grid-transformed",
  action: "coin",
  operation: "collect",
  before: revealed,
  after: collected,
  held: [[0, 0]],
  positions: [[0, 1]],
  drawSequences: [9],
  collected: "3000000",
};
const credit = {
  kind: "award-applied",
  id: "grid-10.collection",
  requested: "3000000",
};
const evaluate = { kind: "win-rules-evaluated", candidates: [] };

function seeded(...actions: { kind: string }[]) {
  let total = 0;
  const events = [
    { kind: "round-started" },
    { kind: "spin-started" },
    ...[0, 1, 2, 3, 4].map((reel) => ({
      kind: "drawn",
      id: `reel-${reel}`,
      bound: 1,
      value: 0,
      rejected: 0,
    })),
    { kind: "grid-revealed", columns: revealed, stops: [0, 0, 0, 0, 0] },
    ...actions,
    { kind: "round-completed", reason: "finished" },
  ].map((payload, sequence) => {
    const delta = payload.kind === "award-applied" ? 3_000_000 : 0;
    total += delta;
    return {
      sequence,
      modePath: ["base"],
      delta: String(delta),
      runningTotal: String(total),
      payload,
    };
  });
  return {
    version: 1,
    streamVersion: 1,
    evaluatorVersion: 7,
    snapshotId: identity.hash,
    seed: Array<number>(32).fill(0),
    wager: "1000000",
    rules: { stepLimit: 4096, cap: null },
    total: String(total),
    events,
  };
}

it("accepts the settled grid ledger and excludes it from Free Spins Targets evidence", async () => {
  const round = seeded(hold, draw, collection, credit, evaluate);
  expect(readSeededLedger(round)).toHaveLength(round.events.length);
  expect(isFreeSpinsAuthoring(JSON.stringify(identity.draft))).toBe(false);
  await expect(readTargetRound(round)).rejects.toThrow(
    "Targets needs evaluator 5 or 8 evidence.",
  );
});

it("rejects a transformed grid that changes a held cell", () => {
  const forgedCollection = {
    ...collection,
    after: [["a", null, "a"], ...revealed.slice(1)],
    positions: [
      [0, 0],
      [0, 1],
    ],
  };
  expect(() =>
    readSeededLedger(seeded(hold, draw, forgedCollection, credit, evaluate)),
  ).toThrow("A held cell changed.");
});

it("rejects a forced grid in a seeded ledger", () => {
  const forced = {
    ...hold,
    action: "forced-grid",
    operation: "forced-grid",
    held: [],
  };
  expect(() => readSeededLedger(seeded(forced, evaluate))).toThrow(
    "Forced grid found in a seeded round.",
  );
});

it("rejects a grid transformation that references a different draw", () => {
  const forgedCollection = { ...collection, drawSequences: [7] };
  expect(() =>
    readSeededLedger(seeded(hold, draw, forgedCollection, credit, evaluate)),
  ).toThrow("Unmatched grid draw.");
});

it("rejects a coin credit delayed until after grid evaluation", () => {
  expect(() =>
    readSeededLedger(seeded(hold, draw, collection, evaluate, credit)),
  ).toThrow("Missing grid credit.");
});

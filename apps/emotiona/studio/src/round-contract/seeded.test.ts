import { expect, it } from "vitest";
import { baseWager } from "./composed";
import { readSeededRound } from "./seeded";

const rustAnteBetRoundJson =
  '{"version":1,"streamVersion":1,"evaluatorVersion":8,"dimensions":{"reels":2,"rows":2},"snapshotId":"0d04be8048341365433c7460739add030f67c351e67058537df055aa93959f97","seed":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"wager":"1250000","rules":{"stepLimit":16384,"cap":null},"total":"2000000","events":[{"sequence":0,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"round-started","dimensions":{"reels":2,"rows":2},"wagerMode":{"kind":"ante-bet","id":"ante-bet","cost":"1250000"}}},{"sequence":1,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"spin-started"}},{"sequence":2,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"reel-0","bound":1,"value":0,"rejected":0}},{"sequence":3,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"reel-1","bound":1,"value":0,"rejected":0}},{"sequence":4,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"grid-revealed","stops":[0,0],"columns":[["a","a"],["a","a"]]}},{"sequence":5,"modePath":["ante-bet"],"delta":"0","runningTotal":"0","payload":{"kind":"win-rules-evaluated","candidates":[{"id":"grid-5.win-0","ruleId":"paylines","lineId":"top","symbolId":"a","positions":[[0,0],[1,0]],"base":"2000000","bonuses":[],"multiplier":"1","amount":"2000000","disposition":"accepted"}]}},{"sequence":6,"modePath":["ante-bet"],"delta":"2000000","runningTotal":"2000000","payload":{"kind":"award-applied","id":"grid-5.win-0","requested":"2000000"}},{"sequence":7,"modePath":["ante-bet"],"delta":"0","runningTotal":"2000000","payload":{"kind":"round-completed","reason":"finished"}}]}';

const rustBuyFreeSpinsRoundJson =
  '{"version":1,"streamVersion":1,"evaluatorVersion":8,"dimensions":{"reels":2,"rows":2},"snapshotId":"5ee35f31bed29fc7a061b7da9ca339a30326f6e6d76be8d45c48fffbce37358b","seed":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"wager":"100000000","rules":{"stepLimit":16384,"cap":null},"total":"10000000","events":[{"sequence":0,"modePath":["base"],"delta":"0","runningTotal":"0","payload":{"kind":"round-started","dimensions":{"reels":2,"rows":2},"wagerMode":{"kind":"buy-bonus","id":"buy-free-spins","cost":"100000000","featureModeId":"free-spins"}}},{"sequence":1,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"feature-entered"}},{"sequence":2,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"spins-remaining","previous":null,"value":{"type":"counter","value":1}}},{"sequence":3,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"counter-mode","previous":null,"value":{"type":"text","value":"additive"}}},{"sequence":4,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"next-multiplier","previous":null,"value":{"type":"counter","value":2}}},{"sequence":5,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"current-multiplier","previous":null,"value":{"type":"counter","value":2}}},{"sequence":6,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"spins-remaining","previous":{"type":"counter","value":1},"value":{"type":"counter","value":0}}},{"sequence":7,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"spin-started"}},{"sequence":8,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"reel-0","bound":1,"value":0,"rejected":0}},{"sequence":9,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"reel-1","bound":1,"value":0,"rejected":0}},{"sequence":10,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"grid-revealed","stops":[0,0],"columns":[["a","a"],["a","a"]]}},{"sequence":11,"modePath":["base","free-spins"],"delta":"0","runningTotal":"0","payload":{"kind":"win-rules-evaluated","candidates":[{"id":"grid-11.win-0","ruleId":"paylines","lineId":"top","symbolId":"a","positions":[[0,0],[1,0]],"base":"5000000","bonuses":[],"multiplier":"1","amount":"5000000","disposition":"accepted"}]}},{"sequence":12,"modePath":["base","free-spins"],"delta":"10000000","runningTotal":"10000000","payload":{"kind":"award-applied","id":"grid-11.win-0","requested":"10000000"}},{"sequence":13,"modePath":["base","free-spins"],"delta":"0","runningTotal":"10000000","payload":{"kind":"feature-exited"}},{"sequence":14,"modePath":["base"],"delta":"0","runningTotal":"10000000","payload":{"kind":"round-completed","reason":"finished"}}]}';

const rustBuyHoldSpinEarlyExitRoundJson =
  '{"version":1,"streamVersion":1,"evaluatorVersion":8,"dimensions":{"reels":2,"rows":2},"snapshotId":"8f0fb4dab79d868188ef4b9225321b83f9c2d83d1917b43dde454b14c6a9b229","seed":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"wager":"80000000","rules":{"stepLimit":16384,"cap":null},"total":"13000000","events":[{"sequence":0,"modePath":["base"],"delta":"0","runningTotal":"0","payload":{"kind":"round-started","dimensions":{"reels":2,"rows":2},"wagerMode":{"kind":"buy-bonus","id":"buy-hold-spin","cost":"80000000","featureModeId":"hold-spin"}}},{"sequence":1,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"feature-entered"}},{"sequence":2,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"spins-remaining","previous":null,"value":{"type":"counter","value":3}}},{"sequence":3,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"counter-mode","previous":null,"value":{"type":"text","value":"reset"}}},{"sequence":4,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"next-multiplier","previous":null,"value":{"type":"counter","value":1}}},{"sequence":5,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"current-multiplier","previous":null,"value":{"type":"counter","value":1}}},{"sequence":6,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"buy-seed-0","bound":4,"value":2,"rejected":0}},{"sequence":7,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"buy-seed-1","bound":3,"value":1,"rejected":0}},{"sequence":8,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"buy-seed-2","bound":2,"value":0,"rejected":0}},{"sequence":9,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"buy-seed-3","bound":1,"value":0,"rejected":0}},{"sequence":10,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"carry-1-0-0","bound":1,"value":0,"rejected":0}},{"sequence":11,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"carry-1-0-1","bound":1,"value":0,"rejected":0}},{"sequence":12,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"carry-1-1-0","bound":1,"value":0,"rejected":0}},{"sequence":13,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"drawn","id":"carry-1-1-1","bound":1,"value":0,"rejected":0}},{"sequence":14,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"grid-transformed","action":"carry-lock","operation":"carry-lock","before":[[null,null],[null,null]],"after":[["coin","coin"],["coin","coin"]],"positions":[[0,0],[0,1],[1,0],[1,1]],"held":[[0,0],[0,1],[1,0],[1,1]],"heldCells":[{"position":[0,0],"scope":"feature"},{"position":[0,1],"scope":"feature"},{"position":[1,0],"scope":"feature"},{"position":[1,1],"scope":"feature"}],"lockedValues":[[[0,0],"2000000"],[[0,1],"2000000"],[[1,0],"2000000"],[[1,1],"2000000"]],"drawSequences":[10,11,12,13],"collected":"0"}},{"sequence":15,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"0","payload":{"kind":"variable-set","scope":"feature","id":"spins-remaining","previous":{"type":"counter","value":3},"value":{"type":"counter","value":0}}},{"sequence":16,"modePath":["base","hold-spin"],"delta":"5000000","runningTotal":"5000000","payload":{"kind":"award-applied","id":"feat-1-full-grid","requested":"5000000"}},{"sequence":17,"modePath":["base","hold-spin"],"delta":"2000000","runningTotal":"7000000","payload":{"kind":"award-applied","id":"feat-1-lock-0-0","requested":"2000000"}},{"sequence":18,"modePath":["base","hold-spin"],"delta":"2000000","runningTotal":"9000000","payload":{"kind":"award-applied","id":"feat-1-lock-0-1","requested":"2000000"}},{"sequence":19,"modePath":["base","hold-spin"],"delta":"2000000","runningTotal":"11000000","payload":{"kind":"award-applied","id":"feat-1-lock-1-0","requested":"2000000"}},{"sequence":20,"modePath":["base","hold-spin"],"delta":"2000000","runningTotal":"13000000","payload":{"kind":"award-applied","id":"feat-1-lock-1-1","requested":"2000000"}},{"sequence":21,"modePath":["base","hold-spin"],"delta":"0","runningTotal":"13000000","payload":{"kind":"feature-exited"}},{"sequence":22,"modePath":["base"],"delta":"0","runningTotal":"13000000","payload":{"kind":"round-completed","reason":"finished"}}]}';

it("validates real Rust-emitted Ante Bet, Buy Free Spins, and zero-spin Buy Hold & Spin rounds", () => {
  const ante = readSeededRound(JSON.parse(rustAnteBetRoundJson));
  expect(ante.wager).toBe(1_250_000n);
  expect(ante.wagerMode).toEqual({
    kind: "ante-bet",
    id: "ante-bet",
    cost: "1250000",
  });
  expect(ante.dimensions).toEqual({ reels: 2, rows: 2 });

  const buyFs = readSeededRound(JSON.parse(rustBuyFreeSpinsRoundJson));
  expect(buyFs.wager).toBe(100_000_000n);
  expect(buyFs.wagerMode).toEqual({
    kind: "buy-bonus",
    id: "buy-free-spins",
    cost: "100000000",
    featureModeId: "free-spins",
  });
  expect(buyFs.events[1]?.payload).toEqual({ kind: "feature-entered" });

  const buyEarly = readSeededRound(
    JSON.parse(rustBuyHoldSpinEarlyExitRoundJson),
  );
  expect(buyEarly.wager).toBe(80_000_000n);
  expect(buyEarly.wagerMode).toEqual({
    kind: "buy-bonus",
    id: "buy-hold-spin",
    cost: "80000000",
    featureModeId: "hold-spin",
  });
  expect(
    buyEarly.events.filter((e) => e.payload.kind === "spin-started"),
  ).toHaveLength(0);
  expect(buyEarly.events[14]?.payload).toMatchObject({
    kind: "grid-transformed",
    operation: "carry-lock",
    positions: [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ],
  });
});

it("enforces wager and wagerMode trust-boundary checks on v1..=v8 rounds", () => {
  // Mismatched wager vs RoundStarted.wagerMode.cost on v8.
  const wrongWager = JSON.parse(rustAnteBetRoundJson) as Record<
    string,
    unknown
  >;
  wrongWager.wager = baseWager.toString();
  expect(() => readSeededRound(wrongWager)).toThrow("invalid total wager");

  // Non-1x wager when RoundStarted.wagerMode is absent.
  const missingWagerMode = JSON.parse(rustAnteBetRoundJson) as {
    wager: string;
    events: { payload: Record<string, unknown> }[];
  };
  delete missingWagerMode.events[0]!.payload.wagerMode;
  expect(() => readSeededRound(missingWagerMode)).toThrow(
    "invalid total wager",
  );

  // Explicit null wagerMode in RoundStarted rejected.
  const nullWagerMode = JSON.parse(rustAnteBetRoundJson) as {
    events: { payload: Record<string, unknown> }[];
  };
  nullWagerMode.events[0]!.payload.wagerMode = null;
  expect(() => readSeededRound(nullWagerMode)).toThrow(
    "Missing wager mode kind",
  );

  // AnteBet wagerMode.id disagrees with round modePath.
  const wrongAnteMode = JSON.parse(rustAnteBetRoundJson) as {
    events: { payload: { wagerMode: { id: string } } }[];
  };
  wrongAnteMode.events[0]!.payload.wagerMode.id = "base";
  expect(() => readSeededRound(wrongAnteMode)).toThrow("modePath");

  // Legacy v1 round rejects wagerMode and non-1x wager.
  const v1Round = {
    version: 1,
    streamVersion: 1,
    evaluatorVersion: 1,
    snapshotId: "0".repeat(64),
    seed: new Array(32).fill(0),
    wager: "1250000",
    rules: { stepLimit: 4096, cap: null },
    total: "0",
    events: [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "round-started",
          wagerMode: { kind: "ante-bet", id: "base", cost: "1250000" },
        },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ],
  };
  expect(() => readSeededRound(v1Round)).toThrow("Unexpected wagerMode");
});

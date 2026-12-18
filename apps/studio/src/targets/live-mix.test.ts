import { expect, it } from "vitest";
import { fraction } from "./allocation-fraction";
import { buildAllocationLedger } from "./lines-allocation";
import { addExact, editMix, lockMix } from "./live-mix";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { starterMix } from "./live-mix-starter";

it("holds the hit and RTP totals exactly when a 2× target moves to 8%", () => {
  const ledger = buildAllocationLedger(
    editMix(
      starterMix,
      { range: 1, payout: 2_000_000n },
      "chance",
      fraction(8n, 100n),
    ),
  );
  expect(ledger.zero.probability).toEqual(fraction(65n, 100n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
  expect(ledger.unresolved).toEqual(fraction(0n));
  expect(ledger.ranges[1]?.exacts[0]?.probability).toEqual(fraction(5n, 100n));
  expect(ledger.ranges[1]?.exacts[1]?.probability).toEqual(fraction(8n, 100n));
  expect(ledger.ranges[1]?.probability).toEqual(fraction(18n, 100n));
  expect(ledger.ranges[4]?.probability).toEqual(fraction(5n, 10_000n));
});

it("solves chance from RTP points and leaves seed minima independent", () => {
  const edited = editMix(
    starterMix,
    { range: 1, payout: 2_000_000n },
    "contribution",
    fraction(16n, 100n),
  );
  const ledger = buildAllocationLedger(edited);
  expect(ledger.ranges[1]?.exacts[1]?.probability).toEqual(fraction(8n, 100n));
  expect(ledger.ranges[1]?.minima.distinctSeeds).toBe(72);
});

it("rejects changes that would require moving pinned ranges", () => {
  const locked = [0, 2, 3].reduce(
    (mix, range) => lockMix(mix, { range }),
    starterMix,
  );
  expect(() =>
    editMix(
      locked,
      { range: 1, payout: 2_000_000n },
      "chance",
      fraction(8n, 100n),
    ),
  ).toThrow(/unlock another range/u);
  expect(
    buildAllocationLedger(locked).ranges[1]?.exacts[1]?.probability,
  ).toEqual(fraction(7n, 100n));
});

it("keeps a conditional exact payout lock when its parent changes", () => {
  const locked = lockMix(starterMix, { range: 1, payout: 1_000_000n });
  const edited = editMix(locked, { range: 1 }, "chance", fraction(18n, 100n));
  const ledger = buildAllocationLedger(edited);
  expect(ledger.ranges[1]?.exacts[0]?.conditionalShare).toEqual(
    fraction(5n, 17n),
  );
  expect(ledger.ranges[1]?.exacts[0]?.probability).toEqual(fraction(9n, 170n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
});

it("allocates a new payout only within its owning range", () => {
  expect(() => addExact(starterMix, 1, 5_000_000n)).toThrow(
    /inside its range/u,
  );
  const selection = { range: 1, payout: 2_500_000n };
  const expanded = addExact(starterMix, selection.range, selection.payout);
  const ledger = buildAllocationLedger(
    editMix(expanded, selection, "chance", fraction(1n, 100n)),
  );
  expect(
    ledger.ranges[1]?.exacts.find(({ payout }) => payout === selection.payout)
      ?.mean,
  ).toEqual(fraction(5n, 2n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
});

it("keeps a zero-mass payout available for a later allocation without dividing by zero", () => {
  const selection = { range: 1, payout: 2_000_000n };
  const noMass = editMix(starterMix, selection, "chance", fraction(0n));
  const exact = buildAllocationLedger(noMass).ranges[1]?.exacts[1];
  expect(exact?.mean).toBeNull();
  expect(exact?.contribution).toEqual(fraction(0n));
  const restored = editMix(
    noMass,
    selection,
    "contribution",
    fraction(2n, 100n),
  );
  expect(
    buildAllocationLedger(restored).ranges[1]?.exacts[1]?.probability,
  ).toEqual(fraction(1n, 100n));
});

it("reserves a conditional lock and rebalances flexible siblings inside a locked range", () => {
  const pinned = lockMix(lockMix(starterMix, { range: 1 }), {
    range: 1,
    payout: 1_000_000n,
  });
  const selection = { range: 1, payout: 2_000_000n };
  const ledger = buildAllocationLedger(
    editMix(pinned, selection, "chance", fraction(8n, 100n)),
  );
  expect(ledger.ranges[1]?.probability).toEqual(fraction(17n, 100n));
  expect(
    ledger.ranges[1]?.exacts.map(({ probability }) => probability),
  ).toEqual([fraction(5n, 100n), fraction(8n, 100n), fraction(4n, 100n)]);
  expect(ledger.zero.probability).toEqual(fraction(65n, 100n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));

  expect(() =>
    editMix(pinned, selection, "chance", fraction(13n, 100n)),
  ).toThrow(/available chance/u);
  expect(
    buildAllocationLedger(pinned).ranges[1]?.exacts[1]?.probability,
  ).toEqual(fraction(7n, 100n));
});

it("preserves the relative shares of multiple flexible siblings in a locked range", () => {
  const pinned = lockMix(starterMix, { range: 1 });
  const ledger = buildAllocationLedger(
    editMix(
      pinned,
      { range: 1, payout: 2_000_000n },
      "chance",
      fraction(8n, 100n),
    ),
  );
  expect(
    ledger.ranges[1]?.exacts.map(({ probability }) => probability),
  ).toEqual([fraction(45n, 1000n), fraction(8n, 100n), fraction(45n, 1000n)]);
  expect(ledger.ranges[1]?.probability).toEqual(fraction(17n, 100n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
});

it("draws from multiple flexible ranges when no single pair can balance a locked range edit", () => {
  const pinned = [1, 3, 4].reduce(
    (mix, range) => lockMix(mix, { range }),
    starterMix,
  );
  const ledger = buildAllocationLedger(
    editMix(
      pinned,
      { range: 1, payout: 3_000_000n },
      "chance",
      fraction(17n, 100n),
    ),
  );
  expect(ledger.ranges[1]?.exacts[2]?.probability).toEqual(fraction(17n, 100n));
  expect(ledger.ranges[3]?.probability).toEqual(fraction(15n, 1000n));
  expect(ledger.zero.probability).toEqual(fraction(65n, 100n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
});

it("balances large flexible range sweeps across three or more unlocked ranges when no pair suffices", () => {
  // Unlock Orchard Free Spins' 10× bucket (range 3) and sweep its RTP down to 38%
  // (below the 42.5% pairwise floor!), verifying multi-donor balancing succeeds.
  const unlocked = lockMix(orchardFreeSpins.targets, { range: 3 });
  const down = editMix(
    unlocked,
    { range: 3 },
    "contribution",
    fraction(38n, 100n),
  );
  const downLedger = buildAllocationLedger(down);
  expect(downLedger.zero.probability).toEqual(fraction(65n, 100n));
  expect(downLedger.contribution).toEqual(fraction(96n, 100n));
  expect(downLedger.ranges[3]?.contribution).toEqual(fraction(38n, 100n));

  // Simulate the exact step-by-step integer tour sweep: 65 -> 45 -> 68,
  // re-lock range 3, then reduce range 1 by -6% without hitting any error.
  let current = lockMix(orchardFreeSpins.targets, { range: 3 });
  for (let rtp = 64; rtp >= 45; rtp -= 1) {
    current = editMix(
      current,
      { range: 3 },
      "contribution",
      fraction(BigInt(rtp), 100n),
    );
  }
  for (let rtp = 46; rtp <= 68; rtp += 1) {
    current = editMix(
      current,
      { range: 3 },
      "contribution",
      fraction(BigInt(rtp), 100n),
    );
  }
  const relocked = lockMix(current, { range: 3 });
  const startOneX = Math.round(
    (Number(buildAllocationLedger(relocked).ranges[1]!.probability.numerator) /
      Number(
        buildAllocationLedger(relocked).ranges[1]!.probability.denominator,
      )) *
      100,
  );
  let afterLock = relocked;
  for (let pct = startOneX - 1; pct >= startOneX - 6; pct -= 1) {
    afterLock = editMix(
      afterLock,
      { range: 1 },
      "chance",
      fraction(BigInt(pct), 100n),
    );
  }
  const ledger = buildAllocationLedger(afterLock);
  expect(ledger.zero.probability).toEqual(fraction(65n, 100n));
  expect(ledger.contribution).toEqual(fraction(96n, 100n));
  expect(ledger.unresolved).toEqual(fraction(0n));
  expect(ledger.ranges[3]?.contribution).toEqual(fraction(68n, 100n));
});

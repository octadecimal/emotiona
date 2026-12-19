import { expect, it } from "vitest";
import { fraction } from "./allocation-fraction";
import { buildAllocationLedger } from "./lines-allocation";
import {
  addExact,
  changeMixSeeds,
  checkedMix,
  editMix,
  lockMix,
  mixHitRate,
} from "./live-mix";
import { decodeMix } from "./live-mix-draft";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { starterMix, wagerUnits } from "./live-mix-starter";
import { buildVolatilityMix } from "./volatility-profiles";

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

it("edits, locks, adds exacts, changes seeds, and decodes non-96% / non-35% mixes while conserving their active hit rate and RTP", () => {
  const high94 = buildVolatilityMix("high", fraction(94n, 100n));
  expect(() => decodeMix(high94)).not.toThrow();

  const edited = editMix(
    high94,
    { range: 1, payout: 2n * wagerUnits },
    "chance",
    fraction(6n, 100n),
  );
  const editedLedger = buildAllocationLedger(edited);
  expect(editedLedger.zero.probability).toEqual(fraction(75n, 100n));
  expect(mixHitRate(editedLedger)).toEqual(fraction(25n, 100n));
  expect(editedLedger.contribution).toEqual(fraction(94n, 100n));
  expect(editedLedger.unresolved).toEqual(fraction(0n));

  const locked = lockMix(edited, { range: 2 });
  expect(buildAllocationLedger(locked).contribution).toEqual(
    fraction(94n, 100n),
  );
  expect(mixHitRate(buildAllocationLedger(locked))).toEqual(
    fraction(25n, 100n),
  );

  const reseeded = changeMixSeeds(locked, 1, 90);
  expect(reseeded.ranges[1]?.minima?.distinctSeeds).toBe(90);

  const expanded = addExact(reseeded, 1, 2_500_000n);
  const withNewExact = editMix(
    expanded,
    { range: 1, payout: 2_500_000n },
    "chance",
    fraction(1n, 100n),
  );
  const finalLedger = buildAllocationLedger(withNewExact);
  expect(finalLedger.contribution).toEqual(fraction(94n, 100n));
  expect(mixHitRate(finalLedger)).toEqual(fraction(25n, 100n));
  expect(finalLedger.unresolved).toEqual(fraction(0n));
  expect(() => decodeMix(withNewExact)).not.toThrow();

  // Dynamic conflict and hit-budget error formatting
  expect(() =>
    editMix(high94, { range: 1 }, "chance", fraction(30n, 100n)),
  ).toThrow("A payout cannot exceed the 25% hit budget.");

  const overLocked = [0, 2, 3].reduce(
    (mix, range) => lockMix(mix, { range }),
    high94,
  );
  expect(() =>
    editMix(
      overLocked,
      { range: 1, payout: 2n * wagerUnits },
      "chance",
      fraction(6n, 100n),
    ),
  ).toThrow(
    "This edit cannot keep 25% hits and 94% RTP. Try a smaller change or unlock another range.",
  );

  // Preserves exact historical error strings on 35% / 96% starterMix
  expect(() =>
    editMix(starterMix, { range: 1 }, "chance", fraction(40n, 100n)),
  ).toThrow("A payout cannot exceed the 35% hit budget.");
  const starterOverLocked = [0, 2, 3].reduce(
    (mix, range) => lockMix(mix, { range }),
    starterMix,
  );
  expect(() =>
    editMix(
      starterOverLocked,
      { range: 1, payout: 2n * wagerUnits },
      "chance",
      fraction(8n, 100n),
    ),
  ).toThrow(
    "This edit cannot keep 35% hits and 96% RTP. Try a smaller change or unlock another range.",
  );

  // checkedMix rejects mismatched expected hit rate / RTP when expectation is provided
  expect(() =>
    checkedMix(high94, {
      zeroProbability: fraction(65n, 100n),
      rtp: fraction(96n, 100n),
    }),
  ).toThrow(
    "The mix must allocate 100% of probability with 35% hits and 96 RTP points.",
  );
});

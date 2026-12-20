import { afterEach, expect, it, vi } from "vitest";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { defaultAnteBetMode, defaultBuyBonusMode } from "../model/wager-modes";
import { applyPayoutWarnings } from "./apply-payout-warnings";

afterEach(() => vi.unstubAllGlobals());

it("uses post-Apply wager math and reports sampled counts against the active plan's seed floor", async () => {
  const ante = defaultAnteBetMode();
  const disabledBuy = { ...defaultBuyBonusMode("free-spins"), enabled: false };
  const candidate = {
    ...orchardFreeSpins,
    wagerModes: [ante, disabledBuy],
    wagerTargets: { [ante.id]: orchardFreeSpins.targets },
  };
  const requests: {
    wagerMode: { id: string; cost: string } | undefined;
    exacts: readonly unknown[];
  }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_path: string, init: { body: string }) => {
      const { draft, plan } = JSON.parse(init.body) as {
        draft: { wagerMode?: { id: string; cost: string } };
        plan: { exacts: readonly unknown[] };
      };
      requests.push({ wagerMode: draft.wagerMode, exacts: plan.exacts });
      const exactPayoutEvidence =
        draft.wagerMode?.id === ante.id
          ? [
              { payout: "500000", method: "sampled", hits: 0, trials: 512 },
              { payout: "1000000", method: "sampled", hits: 2, trials: 512 },
              { payout: "2000000", method: "sampled", hits: 8, trials: 512 },
            ]
          : [{ payout: "500000", method: "sampled", hits: 61, trials: 512 }];
      return Promise.resolve(Response.json({ exactPayoutEvidence }));
    }),
  );

  const warnings = await applyPayoutWarnings(candidate);
  expect(warnings).toEqual([
    "Ante Bet · 0.5× was not observed in 512 sampled rounds. The seed floor is 8.",
    "Ante Bet · 1× may be too rare to meet its seed floor of 8 in 512 attempts (2 hits in 512 sampled rounds).",
  ]);
  expect(requests).toHaveLength(2);
  expect(requests[0]?.wagerMode).toBeUndefined();
  expect(requests[1]?.wagerMode).toMatchObject({
    id: ante.id,
    cost: "1250000",
  });
  expect(requests[1]?.exacts).toContainEqual({
    payout: "500000",
    probability: { numerator: "3", denominator: "25" },
    minima: {},
  });
});

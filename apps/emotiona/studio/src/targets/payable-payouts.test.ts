import { describe, expect, it } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import {
  activeLines,
  decodeLinesDraft,
  linesAuthoringJson,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  minimalLines,
  orchardLines,
  orchardQuick,
} from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { pocketFreeSpins, pocketLines } from "../model/pocket-lines";
import { cascadeTemple, vaultHoldSpin } from "../model/showcase-starters";
import {
  VOLATILITY_PROFILES,
  buildVolatilityMix,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { fraction } from "../round-contract/allocation-fraction";
import { feasibilityPlan } from "../runs/feasibility-client";
import {
  collectNewPaytableViolations,
  synthesizeMatchingGame,
} from "./game-synthesizer";
import { countRounds } from "./test-rounds";

/** The contract's tests put these games through the service's own check. */
const fixtures =
  "../../../../../libs/emotiona/contract/tests/fixtures/rebalanced-games.jsonl";

const starters: ReadonlyMap<string, LinesDraft> = new Map([
  ["Orchard Lines", decodeLinesDraft(orchardLines)],
  ["Orchard Quick", decodeLinesDraft(orchardQuick)],
  ["Minimal Lines", decodeLinesDraft(minimalLines)],
  ["Pocket Lines", decodeLinesDraft(pocketLines)],
  ["Orchard Free Spins", decodeLinesDraft(orchardFreeSpins)],
  ["Pocket Free Spins", decodeLinesDraft(pocketFreeSpins)],
  ["Cascade Temple", decodeLinesDraft(cascadeTemple)],
  ["Vault Hold & Spin", decodeLinesDraft(vaultHoldSpin)],
]);
const plain = "Orchard Lines";
const profiles = VOLATILITY_PROFILES.map(({ id }) => id);
const returns = [92n, 94n, 96n, 98n];

const made = new Map<string, ReturnType<typeof rebalance>>();

/** The starter rebalanced to a profile and an RTP, made once for every test. */
function rebalanced(name: string, profile: VolatilityProfileId, rtp: bigint) {
  const key = `${name}, ${profile}, ${rtp}%`;
  const game = made.get(key) ?? rebalance(name, profile, rtp);
  made.set(key, game);
  return game;
}

function rebalance(name: string, profile: VolatilityProfileId, rtp: bigint) {
  const starter = starters.get(name);
  if (!starter) throw new Error(`No starter ${name}.`);
  const draft = withTargets(starter, profile, rtp);
  return { draft, ...synthesizeMatchingGame(draft) };
}

function withTargets(
  draft: LinesDraft,
  profile: VolatilityProfileId,
  rtp: bigint,
): LinesDraft {
  const { cap } = draft.targets;
  return {
    ...draft,
    targets: buildVolatilityMix(profile, fraction(rtp, 100n), { cap }),
  };
}

const count = (draft: LinesDraft) =>
  countRounds({
    ...draft,
    lines: activeLines(draft.lines),
    cap: Number(draft.targets.cap),
  });

const planned = (draft: LinesDraft) =>
  buildAllocationLedger(draft.targets).ranges.flatMap(({ exacts }) =>
    exacts
      .filter(({ probability }) => probability.numerator > 0n)
      .map(({ payout }) => Number(payout)),
  );

/** No more than two digits that count, or tenths below 10×, or a planned payout. */
function readable(amount: number, plan: readonly number[]) {
  const tenths = Math.round(amount) / 1e5;
  return (
    plan.includes(amount) ||
    (Number.isInteger(tenths) && String(tenths).replace(/0+$/u, "").length <= 2)
  );
}

describe.each([...starters.keys()])("%s, rebalanced", (name) => {
  it.each(profiles)("can pay every payout %s volatility plans", (profile) => {
    for (const rtp of returns) {
      const { draft, candidate } = rebalanced(name, profile, rtp);
      const plan = planned(draft);
      const { totals } = count(candidate);
      expect(
        plan.filter((payout) => !totals.has(payout)),
        `${name} at ${rtp}%`,
      ).toEqual([]);
      expect(collectNewPaytableViolations(candidate, draft)).toEqual([]);
      expect(
        candidate.awards
          .map(({ multiplier }) => multiplier)
          .filter((award) => !readable(Number(award) * 1e6, plan)),
        "awards that are hard to read",
      ).toEqual([]);
    }
  });
});

describe("the plain starter, by a count of every round", () => {
  // The profile's hit rate, less what whole stops on 8-stop reels can't reach.
  it.each([
    ["low", 0.42],
    ["medium", 0.33],
    ["high", 0.22],
    ["extreme", 0.15],
  ] as const)("keeps the RTP and hits of %s volatility", (profile, least) => {
    for (const rtp of returns) {
      const { candidate, targetMetrics } = rebalanced(plain, profile, rtp);
      const counted = count(candidate);
      expect(Math.abs(counted.rtp - Number(rtp) / 100)).toBeLessThan(0.0005);
      expect(counted.hitRate).toBeGreaterThan(least);
      expect(counted.hitRate).toBeLessThan(targetMetrics.hitRate + 0.02);
    }
  });

  it("gives the same game for the same draft", () => {
    const { draft, candidate } = rebalanced(plain, "high", 96n);
    expect(synthesizeMatchingGame(structuredClone(draft)).candidate).toEqual(
      candidate,
    );
  });
});

describe("why a payout stays out of reach", () => {
  const orchard = withTargets(decodeLinesDraft(orchardLines), "high", 96n);
  const reasonFor = (draft: LinesDraft) => {
    const { unpaid, warnings } = synthesizeMatchingGame(draft);
    if (unpaid !== null) expect(warnings).toContain(unpaid);
    return unpaid;
  };

  it("is not given when there is none", () => {
    expect(reasonFor(orchard)).toBeNull();
  });

  it("names locks", () => {
    const rules = orchard.awards.map(({ symbolId, count }) => ({
      symbolId,
      count,
      policy: "Locked" as const,
    }));
    expect(
      reasonFor({ ...orchard, paytable: { increment: "0.1", rules } }),
    ).toBe(
      "Even rebalanced, this game can't pay 50× or 250× because of its locks and limits, so loosen those or change its targets.",
    );
  });

  it("names the award steps", () => {
    const [first, ...rest] = orchard.targets.ranges;
    if (!first) throw new Error("No range.");
    const exacts = first.exacts.map((exact, index) =>
      index === 0 ? { ...exact, payout: 250_000n } : exact,
    );
    const targets = {
      ...orchard.targets,
      ranges: [{ ...first, exacts }, ...rest],
    };
    expect(reasonFor({ ...orchard, targets })).toBe(
      "Even rebalanced, this game can't pay 0.25× because its awards move in larger steps, so change those steps or its targets.",
    );
  });

  it("names a paytable that is too small", () => {
    const [only] = orchard.awards;
    if (!only) throw new Error("No award.");
    expect(reasonFor({ ...orchard, awards: [only] })).toMatch(
      /^Even rebalanced, this game can't pay (?:[\d.]+×, ){3}[\d.]+× or \d+ other payouts because its awards and reels leave no room for that, so add awards or change its targets\.$/u,
    );
  });
});

it("writes the games that the contract's tests check", async () => {
  const lines = [...starters.keys()].flatMap((name) =>
    profiles.flatMap((profile) =>
      (name === plain ? returns : [96n]).map((rtp) => {
        const { candidate } = rebalanced(name, profile, rtp);
        const plan = feasibilityPlan(buildAllocationLedger(candidate.targets));
        return `{"name":"${name}, ${profile}, ${rtp}%","draft":${linesAuthoringJson(candidate)},"plan":${JSON.stringify(plan)}}`;
      }),
    ),
  );
  await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(fixtures);
}, 60_000);

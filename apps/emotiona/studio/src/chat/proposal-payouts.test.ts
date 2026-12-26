import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeLines, decodeLinesDraft } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { solarWays } from "../model/starters/solar-ways";
import { defaultAnteBetMode } from "../model/wager-modes";
import { synthesizeMatchingGame } from "../targets/game-synthesizer";
import { countRounds } from "../targets/test-rounds";
import type { Goal } from "./contract";
import { describeGame } from "./describe-game";
import { proposeGoals, recalculate } from "./proposal";
import type { Proposal } from "./proposal";

const orchard = decodeLinesDraft(orchardLines);

interface FeasibilityBody {
  readonly draft: {
    readonly modes: readonly {
      readonly strips?: readonly (readonly string[])[];
      readonly lines?: readonly { readonly rows: readonly number[] }[];
      readonly awards: readonly {
        readonly symbolId: string;
        readonly count: number;
        readonly amount: readonly [string];
      }[];
    }[];
  };
  readonly plan: {
    readonly cap: string;
    readonly exacts: readonly { readonly payout: string }[];
  };
  readonly checkExactPayouts?: boolean;
}

/** Answers like the feasibility service, from a count of every round. */
function answer(_path: string, init?: RequestInit) {
  if (typeof init?.body !== "string") throw new Error("No request.");
  const { draft, plan, checkExactPayouts } = JSON.parse(
    init.body,
  ) as FeasibilityBody;
  const [mode] = draft.modes;
  const { totals, rounds } =
    mode?.strips && mode.lines
      ? countRounds({
          strips: mode.strips,
          lines: mode.lines,
          awards: mode.awards.map(({ amount: [multiplier], ...award }) => ({
            ...award,
            multiplier,
          })),
          cap: Number(plan.cap),
        })
      : { totals: new Map<number, number>(), rounds: 1 };
  const evidence = plan.exacts.map(({ payout }) => {
    const hits = totals.get(Number(payout));
    return hits === undefined
      ? { payout, method: "impossible" }
      : { payout, method: "enumerated", hits, trials: rounds };
  });
  return Promise.resolve(
    Response.json(
      checkExactPayouts
        ? { exactPayoutEvidence: evidence }
        : {
            support: { method: "enumerated" },
            assessment: {
              blockers: evidence
                .filter(({ method }) => method === "impossible")
                .map(({ payout }) => ({ code: "impossible-payout", payout })),
              coverageGaps: [],
              export: "blocked",
            },
            planHash: null,
          },
    ),
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(answer)));
afterEach(() => vi.unstubAllGlobals());

const propose = (goals: readonly Goal[], draft: LinesDraft = orchard) =>
  proposeGoals(draft, goals, describeGame(draft, null).symbolIds);

async function proposal(
  goals: readonly Goal[],
  draft: LinesDraft = orchard,
): Promise<Proposal> {
  const outcome = await propose(goals, draft);
  if (outcome.kind !== "proposal") throw new Error(outcome.message);
  return outcome;
}

const volatility = (
  value: "low" | "high" | "extreme" | "more" | "less",
): Goal => ({ goal: "volatility", volatility: value });
const rtp = (value: string): Goal => ({ goal: "rtp", rtp: value });
const rebalance: Goal = { goal: "rebalance" };

const count = (draft: LinesDraft) =>
  countRounds({
    ...draft,
    lines: activeLines(draft.lines),
    cap: Number(draft.targets.cap),
  });

/** What the Targets panel's Synthesize matching game makes of the new mix. */
const synthesized = ({ candidate }: Proposal) =>
  synthesizeMatchingGame({ ...orchard, targets: candidate.targets }).candidate;

/** Its awards already pay all that High plans. */
const paying: Readonly<Record<string, string>> = {
  "star 5": "100",
  "seven 3": "10",
  "seven 4": "50",
  "seven 5": "250",
};
const able: LinesDraft = {
  ...orchard,
  awards: orchard.awards.map((award) => ({
    ...award,
    multiplier: paying[`${award.symbolId} ${award.count}`] ?? award.multiplier,
  })),
};

const everyAwardLocked: LinesDraft = {
  ...orchard,
  paytable: {
    increment: "0.1",
    rules: orchard.awards.map(({ symbolId, count }) => ({
      symbolId,
      count,
      policy: "Locked",
    })),
  },
};

describe("targets the game can't pay yet", () => {
  it.each([
    ["more", "50× or 250×"],
    ["extreme", "60×, 150× or 500×"],
  ] as const)("get a rebalance for %s volatility", async (value, payouts) => {
    const found = await proposal([volatility(value)]);
    expect(found.goals).toEqual([volatility(value), rebalance]);
    expect(found.impliedRebalance).toBe(true);
    expect(found.rebalanceReason).toBe(
      `Studio also rebalances, because the game can't pay ${payouts} as it is now.`,
    );
    expect(found.candidate).toEqual(synthesized(found));
    expect(found.feasibility?.blockers).toEqual([]);
    expect(found.warnings.join()).not.toContain("impossible");
    expect(count(found.candidate).rtp).toBeCloseTo(0.96, 3);
  });

  it("answers the chat's main example", async () => {
    const found = await proposal([rtp("96"), volatility("more")]);
    expect(found.after.targets).toMatchObject({
      rtp: "96%",
      volatility: "high",
    });
    expect(found.rebalanceReason).toBe(
      "Studio also rebalances, because you asked for a target the game already has.",
    );
    expect(found.candidate).toEqual(synthesized(found));
    expect(found.feasibility?.blockers).toEqual([]);
  });

  it("leaves the game alone when it can pay them", async () => {
    const found = await proposal([rtp("94")]);
    expect(found).toMatchObject({
      impliedRebalance: false,
      rebalanceReason: null,
      gameChanged: false,
    });
  });

  it("keeps its reason and candidate on Recalculate", async () => {
    const first = await proposal([volatility("more")]);
    expect(await recalculate(first, orchard)).toMatchObject({
      candidate: first.candidate,
      goals: first.goals,
      rebalanceReason: first.rebalanceReason,
    });
  });

  it("get none on Recalculate once the player's edits can pay them", async () => {
    const first = await proposal([volatility("high")]);
    expect(first.impliedRebalance).toBe(true);
    expect(await recalculate(first, able)).toMatchObject({
      kind: "proposal",
      goals: [volatility("high")],
      impliedRebalance: false,
      rebalanceReason: null,
      gameChanged: false,
    });
  });

  it("keep a rebalance on Recalculate that the first run was asked for", async () => {
    const first = await proposal([rtp("96"), volatility("more")]);
    expect(await recalculate(first, able)).toMatchObject({
      impliedRebalance: true,
      rebalanceReason: first.rebalanceReason,
    });
  });

  it("get a rebalance on Recalculate once the game needs one", async () => {
    const first = await proposal([volatility("high")], able);
    expect(first.impliedRebalance).toBe(false);
    const again = await recalculate(first, orchard);
    expect(again).toMatchObject({ kind: "proposal", impliedRebalance: true });
  });
});

describe("targets no rebalance can help", () => {
  it("are refused in one sentence when every award is locked", async () => {
    const outcome = await propose([volatility("more")], everyAwardLocked);
    expect(outcome).toEqual({
      kind: "error",
      message:
        "Even rebalanced, this game can't pay 50× or 250× because of its locks and limits, so loosen those or change its targets.",
    });
  });

  it("are named for the wager mode they belong to", async () => {
    const ante = defaultAnteBetMode();
    // The base game can't pay 50× or 250× of its own targets.
    const { candidate } = await proposal([volatility("high")]);
    const draft: LinesDraft = {
      ...everyAwardLocked,
      targets: candidate.targets,
      wagerModes: [ante],
      activeWagerModeId: ante.id,
    };
    // Extreme's payouts of 0.5×, 1×, 3× and more, at 1.25 times the wager.
    expect(await propose([volatility("extreme")], draft)).toEqual({
      kind: "error",
      message:
        "Even rebalanced, this game can't pay 0.625×, 1.25×, 3.75×, 6.25× or 6 other payouts, which these targets plan, so change its awards or targets.",
    });
  });

  it("are refused in one sentence when Studio can't measure the game", async () => {
    const outcome = await propose(
      [volatility("high")],
      decodeLinesDraft(solarWays),
    );
    expect(outcome.kind).toBe("error");
    expect(outcome.kind === "error" && outcome.message).toMatch(
      /^This game can't pay (?:[\d.]+×, ){3}[\d.]+× or \d+ other payouts, which these targets plan, so change its awards or targets, or use Optimize\.$/u,
    );
  });
});

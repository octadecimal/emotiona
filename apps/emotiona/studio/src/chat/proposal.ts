// Turns the goals of a reply into one complete candidate, with what it changes
// and Studio's figures before and after. The model names goals; every number
// here is Studio's.

import { applyPayoutWarnings } from "../fit/apply-payout-warnings";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../model/active-targets";
import { buildAllocationLedger } from "../model/lines-allocation";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { mixHitRate, sameValue } from "../model/live-mix";
import {
  enabledModes,
  linesMode,
  overrideSection,
  resolveModeDraft,
} from "../model/mode-overrides";
import { readPayCell } from "../model/paytable-model";
import {
  VOLATILITY_PROFILES,
  detectVolatilityProfile,
  parseTargetRtpPercent,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { lessThan } from "../round-contract/allocation-fraction";
import {
  checkExactPayoutEvidence,
  checkFeasibility,
  feasibilityPlan,
} from "../runs/feasibility-client";
import type { FeasibilityReport } from "../runs/feasibility-client";
import { feasibilityRequest } from "../targets/feasibility-state";
import { synthesizeMatchingGame } from "../targets/game-synthesizer";
import { profileMix, rtpMix } from "../targets/target-changes";
import type { CurrentTargets } from "../targets/target-changes";
import { payoutNames } from "../targets/unpaid-payouts";
import { awardName, planAwards } from "./award-edit";
import type { AwardEdit, GameDescription, Goal } from "./contract";
import { describeGame } from "./describe-game";
import { draftFingerprint } from "./draft-fingerprint";
import { applyChanges, withHeld } from "./goal-changes";
import type { ChangeGoal, Held } from "./goal-changes";
import { Refused } from "./reel-counts";

export interface Figures {
  /** What the base game pays now. Null when Studio can't measure it at once. */
  readonly natural: GameDescription["figures"];
  /** What the payout mix asks for, which a game may be far from. */
  readonly targets: GameDescription["targets"];
}

export interface AwardDifference {
  readonly symbolId: string;
  readonly symbol: string;
  readonly count: number;
  readonly modeId: string;
  /**
   * Null when there is no award. Equal to after when the change only locks the
   * award.
   */
  readonly before: string | null;
  readonly after: string | null;
}

export interface Proposal {
  readonly kind: "proposal";
  /** What Recalculate runs, with any rebalance the goals implied. */
  readonly goals: readonly Goal[];
  /** Whether the last goal is a rebalance Studio added, not one asked for. */
  readonly impliedRebalance: boolean;
  /** Why Studio added it, in one sentence to show. Null when it didn't. */
  readonly rebalanceReason: string | null;
  readonly symbolIds: ReadonlyMap<string, string>;
  /** The undo step's name. */
  readonly label: string;
  /** The fingerprint of the draft it was made from. */
  readonly base: string;
  /** The whole draft after Apply. */
  readonly candidate: LinesDraft;
  readonly before: Figures;
  readonly after: Figures;
  readonly awards: readonly AwardDifference[];
  /** The reels, counted from zero, whose base strips change. */
  readonly reels: readonly number[];
  /** Changes to symbols, reels, lines, the grid and features. */
  readonly notes: readonly string[];
  /** Whether anything but the targets changes. */
  readonly gameChanged: boolean;
  readonly targetsChanged: boolean;
  /** For new targets only. */
  readonly feasibility: FeasibilityReport | null;
  /** Why a rebalance may fall short. */
  readonly warnings: readonly string[];
  /** What the panels ask about before they apply such a change. */
  readonly payoutWarnings: readonly string[];
}

export type ProposalOutcome =
  | Proposal
  | { readonly kind: "unchanged"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  /** The caller's signal stopped it, which is no failure. */
  | { readonly kind: "cancelled"; readonly message: string };

export interface ProposalOptions {
  readonly signal?: AbortSignal;
}

type TargetGoal = Extract<Goal, { goal: "rtp" | "volatility" }>;

function currentTargets(draft: LinesDraft): CurrentTargets {
  const { mix, wager, capWarning } = resolveActiveTargets(draft);
  if (capWarning !== undefined) throw new Refused(capWarning);
  const { contribution } = buildAllocationLedger(mix, wager);
  return {
    mix,
    wager,
    naturalLimit: draft.maximumReturnPolicy?.kind === "natural-limit",
    contribution,
    activeProfile: detectVolatilityProfile(mix, wager),
  };
}

/** The next profile with a lower hit rate is more volatile. */
function nextProfile(
  { mix, wager }: CurrentTargets,
  direction: "more" | "less",
): VolatilityProfileId {
  const hitRate = mixHitRate(buildAllocationLedger(mix, wager));
  // Profiles go from the highest hit rate to the lowest.
  const found =
    direction === "more"
      ? VOLATILITY_PROFILES.find((item) => lessThan(item.hitRate, hitRate))
      : [...VOLATILITY_PROFILES]
          .reverse()
          .find((item) => lessThan(hitRate, item.hitRate));
  if (!found)
    throw new Refused(
      `The targets are already at the ${direction === "more" ? "highest" : "lowest"} volatility.`,
    );
  return found.id;
}

/** Whether a goal asks for what the targets already are. */
function alreadyMet(current: CurrentTargets, goal: TargetGoal) {
  if (goal.goal === "rtp")
    return (
      current.contribution !== null &&
      sameValue(current.contribution, parseTargetRtpPercent(goal.rtp))
    );
  return goal.volatility === current.activeProfile;
}

function applyTarget(draft: LinesDraft, goal: TargetGoal): LinesDraft {
  const current = currentTargets(draft);
  if (goal.goal === "rtp") {
    const mix = rtpMix(current, parseTargetRtpPercent(goal.rtp));
    return mix ? withActiveTargets(draft, mix) : draft;
  }
  const { volatility } = goal;
  const change = profileMix(
    current,
    volatility === "more" || volatility === "less"
      ? nextProfile(current, volatility)
      : volatility,
  );
  return change ? withActiveTargets(draft, change.mix) : draft;
}

/** Sets the awards, giving a feature the goals added a paytable of its own. */
function applyAwards(
  opened: LinesDraft,
  draft: LinesDraft,
  edits: readonly AwardEdit[],
  symbolIds: ReadonlyMap<string, string>,
): LinesDraft {
  if (edits.length === 0) return draft;
  let next = draft;
  for (const { mode } of edits) {
    const added =
      mode === "free-spins" && !opened.freeSpins
        ? next.freeSpins
        : mode === "hold-spin" && !opened.holdSpin
          ? next.holdSpin
          : undefined;
    if (added) next = overrideSection(next, added.modeId, "paytable");
  }
  const plan = planAwards(next, edits, symbolIds);
  if (plan.kind === "error") throw new Refused(plan.message);
  return plan.kind === "change" ? plan.draft : next;
}

const cannotRebalance =
  "Studio can't rebalance this game instantly, because it can only measure five reels of three rows with line wins. Use Optimize.";

/** The base game awards a reply sets, as a refusal names them. */
function namedAwards(
  draft: LinesDraft,
  edits: readonly AwardEdit[],
  symbolIds: ReadonlyMap<string, string>,
) {
  return edits.flatMap(({ symbol, count, award, mode }) => {
    const found = draft.symbols.find(({ id }) => id === symbolIds.get(symbol));
    return mode === null && found
      ? [`${awardName(count, found)} paying ${award}×`]
      : [];
  });
}

const alreadyMetReason =
  "Studio also rebalances, because you asked for a target the game already has.";

const cannotPayReason = (payouts: readonly bigint[]) =>
  `Studio also rebalances, because the game can't pay ${payoutNames(payouts)} as it is now.`;

const percentage = (part: number) => `${Number((part * 100).toFixed(2))}%`;

/** How far from the target the synthesizer lets a game be without saying. */
const rtpTolerance = 0.03;

/**
 * The changes the Targets panel's Rebalance makes. The reply's awards are
 * locked by then, as an award edit leaves them, so the target must be reached
 * around them.
 */
function rebalance(
  draft: LinesDraft,
  asked: boolean,
  held: Held,
  awards: readonly string[],
) {
  if (describeGame(draft, null).game.figures === null) {
    if (asked) throw new Refused(cannotRebalance);
    return { draft, warnings: [cannotRebalance], unpaid: null };
  }
  // What the reply's goals set stays, locked only while the game is matched.
  const { locked, release } = withHeld(draft, held);
  const { candidate, warnings, unpaid, targetMetrics, afterMetrics } =
    synthesizeMatchingGame(locked);
  const target = targetMetrics.rtp;
  if (
    awards.length > 0 &&
    target !== null &&
    Math.abs(afterMetrics.rtp - target) > rtpTolerance
  )
    throw new Refused(
      `Studio can't keep ${awards.join(" and ")} and reach ${percentage(target)} RTP. Rebalancing only gets to ${percentage(afterMetrics.rtp)}. Ask for a different award or RTP.`,
    );
  const rebalanced = candidate === locked ? draft : release(candidate);
  if (draft.activeWagerModeId === undefined)
    return { draft: rebalanced, warnings, unpaid };
  return {
    draft: rebalanced,
    warnings: [...warnings, "Rebalance follows the base game's targets."],
    // It names the base game's payouts, and the check is of the mode's.
    unpaid: null,
  };
}

function awardDifferences(
  before: LinesDraft,
  after: LinesDraft,
): AwardDifference[] {
  const names = new Map(
    [...before.symbols, ...after.symbols].map(({ id, name }) => [id, name]),
  );
  const modes = [
    linesMode.id,
    ...enabledModes(after)
      .map(({ id }) => id)
      .filter((id) => after.modeOverrides?.[id]?.paytable !== undefined),
  ];
  return modes.flatMap((modeId) => {
    const wasIn = resolveModeDraft(before, modeId).draft;
    const isIn = resolveModeDraft(after, modeId).draft;
    const pays = (draft: LinesDraft) =>
      new Map(
        draft.awards.map((award) => [
          JSON.stringify([award.symbolId, award.count]),
          award,
        ]),
      );
    const was = pays(wasIn);
    const is = pays(isIn);
    return [...new Set([...was.keys(), ...is.keys()])].flatMap((key) => {
      const old = was.get(key);
      const made = is.get(key);
      const cell = made ?? old;
      if (!cell) return [];
      const locks =
        readPayCell(isIn, cell).policy === "Locked" &&
        readPayCell(wasIn, cell).policy !== "Locked";
      if (old?.multiplier === made?.multiplier && !locks) return [];
      return [
        {
          symbolId: cell.symbolId,
          symbol: names.get(cell.symbolId) ?? cell.symbolId,
          count: cell.count,
          modeId,
          before: old?.multiplier ?? null,
          after: made?.multiplier ?? null,
        },
      ];
    });
  });
}

function figures(draft: LinesDraft): Figures {
  const { game } = describeGame(draft, null);
  return { natural: game.figures, targets: game.targets };
}

/** The goals in a few words, for the card's title and the undo step. */
function title(
  draft: LinesDraft,
  goals: readonly Goal[],
  symbolIds: ReadonlyMap<string, string>,
) {
  const name = (ref: string) =>
    draft.symbols.find(({ id }) => id === symbolIds.get(ref))?.name ??
    "a symbol";
  const phrase = (goal: Goal): string => {
    switch (goal.goal) {
      case "awards":
        return "new awards";
      case "rebalance":
        return "rebalance";
      case "rtp":
        return `${goal.rtp}% RTP`;
      case "volatility":
        return goal.volatility === "more" || goal.volatility === "less"
          ? `${goal.volatility} volatile`
          : `${goal.volatility} volatility`;
      case "symbol-add":
        return `add ${goal.name}`;
      case "symbol-remove":
        return `remove ${name(goal.symbol)}`;
      case "symbol-rename":
        return `rename ${name(goal.symbol)} to ${goal.name}`;
      case "symbol-enabled":
        return `turn ${goal.enabled ? "on" : "off"} ${name(goal.symbol)}`;
      case "symbol-frequency":
        return `${goal.change} ${name(goal.symbol)}`;
      case "reel-length":
        return "reel length";
      case "reel-stops":
        return `${name(goal.symbol)} on the reels`;
      case "lines":
        return `${goal.lines} lines`;
      case "grid":
        return `${goal.reels}×${goal.rows} grid`;
      case "free-spins":
        return `${goal.enabled ? "" : "no "}Free Spins`;
      case "hold-spin":
        return `${goal.enabled ? "" : "no "}Hold & Spin`;
    }
  };
  // Volatility reads first, as in "high volatility, 94% RTP".
  const rank = (goal: Goal) => (goal.goal === "volatility" ? 0 : 1);
  return [...goals]
    .sort((a, b) => rank(a) - rank(b))
    .map(phrase)
    .join(", ");
}

/** The report on new targets, and the planned payouts the game can't pay. */
export async function feasibility(
  draft: LinesDraft,
  signal: AbortSignal | undefined,
) {
  const limit = AbortSignal.timeout(15_000);
  const either = signal ? AbortSignal.any([signal, limit]) : limit;
  try {
    const report = await checkFeasibility(feasibilityRequest(draft), either);
    const conflict = report.blockers.find((entry) => !entry.needsEvidence);
    if (!conflict) return { report, conflict, impossible: [] };
    const { mix, wager } = resolveActiveTargets(draft);
    const evidence = await checkExactPayoutEvidence(
      linesAuthoringJson(draft),
      feasibilityPlan(buildAllocationLedger(mix, wager)),
      either,
    );
    return {
      report,
      conflict,
      impossible: evidence
        .filter(({ method }) => method === "impossible")
        .map(({ amount }) => amount),
    };
  } catch {
    throw new Refused("Studio could not check feasibility. Try again.");
  }
}

async function plan(
  draft: LinesDraft,
  asked: readonly Goal[],
  symbolIds: ReadonlyMap<string, string>,
  options: ProposalOptions,
  decided?: string | null,
): Promise<ProposalOutcome> {
  const { signal } = options;
  const targetGoals = asked.filter(
    (goal) => goal.goal === "rtp" || goal.goal === "volatility",
  );
  // Asking again for a target the game has means bringing the game to it.
  // Recalculate keeps what the first run decided.
  const askedToRebalance = asked.some(({ goal }) => goal === "rebalance");
  let reason = decided ?? null;
  if (decided === undefined && targetGoals.length > 0 && !askedToRebalance) {
    const current = currentTargets(draft);
    if (targetGoals.some((goal) => alreadyMet(current, goal)))
      reason = alreadyMetReason;
  }
  const goals: readonly Goal[] =
    reason === null ? asked : [...asked, { goal: "rebalance" }];

  const made = applyChanges(
    draft,
    goals.filter(
      (goal): goal is ChangeGoal =>
        !["awards", "rebalance", "rtp", "volatility"].includes(goal.goal),
    ),
    symbolIds,
  );
  const edits = goals.flatMap((goal) =>
    goal.goal === "awards" ? goal.edits : [],
  );
  let next = applyAwards(draft, made.draft, edits, symbolIds);
  // A profile first and then its RTP, as two clicks on the panel would.
  for (const kind of ["volatility", "rtp"] as const)
    for (const goal of targetGoals)
      if (goal.goal === kind) next = applyTarget(next, goal);
  let warnings: readonly string[] = [];
  let unpaid: string | null = null;
  if (askedToRebalance || reason !== null) {
    const balanced = rebalance(
      next,
      askedToRebalance,
      made.held,
      namedAwards(draft, edits, symbolIds),
    );
    next = balanced.draft;
    ({ warnings, unpaid } = balanced);
  }

  const base = draftFingerprint(draft);
  if (draftFingerprint(next) === base)
    return {
      kind: "unchanged",
      message: warnings[0] ?? "The game already matches what you asked for.",
    };
  // What the draft will hold after Apply, which decodes what it is given.
  const candidate = decodeLinesDraft(next);
  // Read last, so no note says what the finished game doesn't have.
  const notes = made.notes(candidate);

  // One draft with the targets of another, to tell the two kinds of change apart.
  const retarget = (game: LinesDraft, from: LinesDraft) =>
    draftFingerprint({
      ...game,
      targets: from.targets,
      wagerTargets: from.wagerTargets,
    } as LinesDraft);
  const targetsChanged = retarget(draft, next) !== base;
  const gameChanged = retarget(next, draft) !== base;
  const after = figures(candidate);
  const check = targetsChanged ? await feasibility(candidate, signal) : null;
  if (check?.conflict) {
    const { conflict, impossible } = check;
    if (impossible.length === 0)
      throw new Refused(`These targets can't be reached. ${conflict.text}`);
    if (after.natural === null)
      throw new Refused(
        `This game can't pay ${payoutNames(impossible)}, which these targets plan, so change its awards or targets, or use Optimize.`,
      );
    // New awards can pay what the game's own can't.
    if (!askedToRebalance && reason === null)
      return plan(
        draft,
        asked,
        symbolIds,
        options,
        cannotPayReason(impossible),
      );
    throw new Refused(
      unpaid ??
        `Even rebalanced, this game can't pay ${payoutNames(impossible)}, which these targets plan, so change its awards or targets.`,
    );
  }
  return {
    kind: "proposal",
    goals,
    impliedRebalance: reason !== null,
    rebalanceReason: reason,
    symbolIds,
    label: `Chat: ${title(draft, asked, symbolIds)}`,
    base,
    candidate,
    before: figures(draft),
    after,
    awards: awardDifferences(draft, candidate),
    reels: candidate.strips.flatMap((strip, reel) =>
      strip.join() === draft.strips[reel]?.join() ? [] : [reel],
    ),
    notes,
    gameChanged,
    targetsChanged,
    feasibility: check?.report ?? null,
    warnings,
    payoutWarnings: await applyPayoutWarnings(candidate, signal),
  };
}

async function outcomeOf(
  draft: LinesDraft,
  goals: readonly Goal[],
  symbolIds: ReadonlyMap<string, string>,
  options: ProposalOptions,
  reason?: string | null,
): Promise<ProposalOutcome> {
  const cancelled = () => options.signal?.aborted === true;
  const stopped = { kind: "cancelled", message: "Cancelled." } as const;
  if (cancelled()) return stopped;
  try {
    const outcome = await plan(draft, goals, symbolIds, options, reason);
    return cancelled() ? stopped : outcome;
  } catch (error) {
    if (cancelled()) return stopped;
    if (!(error instanceof Error)) throw error;
    // Studio's builders word their refusals for the person, as panels show them.
    return { kind: "error", message: error.message };
  }
}

/**
 * One candidate that meets every goal, or why there is none. It changes
 * nothing: the draft takes the candidate only on Apply.
 */
export function proposeGoals(
  draft: LinesDraft,
  goals: readonly Goal[],
  symbolIds: ReadonlyMap<string, string>,
  options: ProposalOptions = {},
): Promise<ProposalOutcome> {
  return outcomeOf(draft, goals, symbolIds, options);
}

export function isOutOfDate(proposal: Proposal, draft: LinesDraft): boolean {
  return draftFingerprint(draft) !== proposal.base;
}

/** The same goals on the game as it is now, without the model. */
export function recalculate(
  proposal: Proposal,
  draft: LinesDraft,
  options: ProposalOptions = {},
): Promise<ProposalOutcome> {
  const { goals, impliedRebalance, rebalanceReason, symbolIds } = proposal;
  return outcomeOf(
    draft,
    impliedRebalance ? goals.slice(0, -1) : goals,
    symbolIds,
    options,
    // What the game can't pay may have changed since, so that is checked again.
    rebalanceReason === alreadyMetReason ? rebalanceReason : null,
  );
}

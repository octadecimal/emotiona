// The words and rows a proposal card shows, all from Studio's proposal and the
// draft it was made for.

import { resolveActiveTargets } from "../../model/active-targets";
import { buildAllocationLedger } from "../../model/lines-allocation";
import type { LinesDraft } from "../../model/lines-draft";
import { mixHitRate } from "../../model/live-mix";
import {
  displayRangeLabel,
  multiplier,
  percent,
} from "../../model/live-mix-display";
import { linesMode, resolveModeDraft } from "../../model/mode-overrides";
import { readPayCell } from "../../model/paytable-model";
import { countStops } from "../../model/reel-constraints";
import { getVolatilityProfile } from "../../model/volatility-profiles";
import type { VolatilityProfileId } from "../../model/volatility-profiles";
import type { AwardDifference, Proposal } from "../proposal";
import { modeAwardName } from "../award-edit";
import * as copy from "./copy";

/** "96.00%" as the person wrote it: "96%". */
export const rtpTarget = (rtp: string) => `${Number.parseFloat(rtp)}%`;

export const profileName = (profile: VolatilityProfileId | null) =>
  profile ? getVolatilityProfile(profile).label : "Custom";

const awardText = (award: string | null) =>
  award === null ? "Off" : `${award}×`;

const awardName = (draft: LinesDraft, award: AwardDifference) =>
  modeAwardName(draft, award.modeId, award.count, award.symbol);

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The award keeps its value and gains a lock. */
const locksOnly = ({ before, after }: AwardDifference) => before === after;

/** The card's title and the undo step's name. */
export function proposalName(draft: LinesDraft, proposal: Proposal) {
  const { goals, label, awards, before } = proposal;
  if (goals.every(({ goal }) => goal === "rebalance") && before.targets) {
    const target = rtpTarget(before.targets.rtp);
    return {
      title: `Rebalance to ${target}`,
      label: `Chat: rebalance to ${target}`,
    };
  }
  if (goals.every(({ goal }) => goal === "awards")) {
    const [first] = awards;
    if (first && awards.every(locksOnly)) {
      const what =
        awards.length === 1
          ? `${awardName(draft, first)} at ${awardText(first.after)}`
          : `${awards.length} awards`;
      return { title: `Lock ${what}`, label: `Chat: lock ${what}` };
    }
    const title =
      awards.length === 1 && first
        ? `Change ${awardName(draft, first)}`
        : `Change ${awards.length} awards`;
    return { title, label };
  }
  return { title: capital(label.replace(/^Chat: /u, "")), label };
}

export interface DiffRow {
  readonly name: string;
  /** Null when the value stays and the row says what happens to it. */
  readonly before: string | null;
  readonly after: string;
  /** What pointing at the row highlights, when the stage can show it. */
  readonly point?:
    | {
        readonly kind: "award";
        readonly modeId: string;
        readonly symbolId: string;
        readonly count: number;
        readonly to: string;
      }
    | { readonly kind: "range"; readonly range: number; readonly to: string };
}

const awardRows = (draft: LinesDraft, { awards }: Proposal): DiffRow[] =>
  awards.map((award) => ({
    name: awardName(draft, award),
    before: locksOnly(award) ? null : awardText(award.before),
    after: locksOnly(award)
      ? `${awardText(award.after)} · locked`
      : awardText(award.after),
    point: {
      kind: "award",
      modeId: award.modeId,
      symbolId: award.symbolId,
      count: award.count,
      to: awardText(award.after),
    },
  }));

function mix(draft: LinesDraft) {
  const { mix, wager } = resolveActiveTargets(draft);
  const ledger = buildAllocationLedger(mix, wager);
  return [ledger.zero, ...ledger.ranges].map((bucket, index) => ({
    name: displayRangeLabel(ledger, index - 1, multiplier),
    chance: percent(bucket.probability),
    hitRate: percent(mixHitRate(ledger)),
  }));
}

/** The new targets, then each payout range whose chance changes. */
function targetRows(draft: LinesDraft, proposal: Proposal): DiffRow[] {
  const { before, after, candidate, targetsChanged } = proposal;
  if (!targetsChanged || !before.targets || !after.targets) return [];
  const rows: DiffRow[] = [];
  const add = (name: string, was: string, is: string) => {
    if (was !== is) rows.push({ name, before: was, after: is });
  };
  add("Target RTP", before.targets.rtp, after.targets.rtp);
  add(
    "Volatility profile",
    profileName(before.targets.volatility),
    profileName(after.targets.volatility),
  );
  const was = new Map(mix(draft).map(({ name, chance }) => [name, chance]));
  mix(candidate).forEach(({ name, chance }, index) => {
    const old = was.get(name) ?? "Off";
    if (old !== chance)
      rows.push({
        name: `${name} · chance`,
        before: old,
        after: chance,
        point: { kind: "range", range: index - 1, to: chance },
      });
  });
  return rows;
}

export const listed = (names: readonly string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Which symbols the changed reels show more and less often. */
function reelDetail(draft: LinesDraft, proposal: Proposal) {
  const { reels, candidate } = proposal;
  const [first] = reels;
  if (first === undefined) return null;
  const share = (game: LinesDraft, id: string) =>
    reels.reduce((total, reel) => {
      const strip = game.strips[reel] ?? [];
      return total + countStops(strip, id) / Math.max(1, strip.length);
    }, 0);
  const lighter: string[] = [];
  const heavier: string[] = [];
  for (const { id, name } of candidate.symbols) {
    const change = share(candidate, id) - share(draft, id);
    if (change < -1e-9) lighter.push(name);
    else if (change > 1e-9) heavier.push(name);
  }
  const last = reels.at(-1)!;
  const where =
    reels.length === 1
      ? `Reel ${first + 1}`
      : last - first === reels.length - 1
        ? `Reels ${first + 1}–${last + 1}`
        : `Reels ${listed(reels.map((reel) => String(reel + 1)))}`;
  const what = [
    lighter.length > 0 && `${listed(lighter)} lighter`,
    heavier.length > 0 && `${listed(heavier)} heavier`,
  ].filter(Boolean);
  return `${where}: ${what.length > 0 ? what.join(", ") : "stops rearranged"}`;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** In a few words, such as "9 paytable awards, reel weights on 5 reels". */
function whatChanges(draft: LinesDraft, proposal: Proposal) {
  const { awards, reels, notes, targetsChanged } = proposal;
  const locked = awards.filter(locksOnly).length;
  const changed = awards.length - locked;
  const rows = targetRows(draft, proposal);
  const ranges = rows.filter(({ point }) => point);
  const retargeted = [
    ...rows
      .filter(({ point }) => !point)
      .map(({ name }) => name.replace(/^[TV]/u, (c) => c.toLowerCase())),
    ...(ranges.length > 0 ? [count(ranges.length, "payout range")] : []),
  ];
  return [
    changed > 0 && count(changed, "paytable award"),
    locked > 0 && `${count(locked, "award")} locked`,
    reels.length > 0 && `reel weights on ${count(reels.length, "reel")}`,
    targetsChanged && (listed(retargeted) || "targets"),
    notes.length > 0 && count(notes.length, "change to the game"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The locked awards a proposal that changes others leaves as they are. */
function keptLine(draft: LinesDraft, proposal: Proposal) {
  if (proposal.awards.length === 0) return null;
  const changing = new Set(
    proposal.awards
      .filter(({ modeId }) => modeId === linesMode.id)
      .map(({ symbolId, count }) => `${symbolId}:${count}`),
  );
  const kept = draft.awards.filter(
    (award) =>
      !changing.has(`${award.symbolId}:${award.count}`) &&
      readPayCell(draft, award).policy === "Locked",
  );
  const [first] = kept;
  if (!first) return null;
  if (kept.length > 1)
    return `Keeps ${kept.length} locked awards from your edits.`;
  const name = draft.symbols.find(({ id }) => id === first.symbolId)?.name;
  return `Keeps ${first.count} × ${name} at ${first.multiplier}× from your edit.`;
}

/** What happens to awards with a rule of their own, which Apply locks. */
function ruleLines(draft: LinesDraft, { awards, candidate }: Proposal) {
  return awards.flatMap(({ modeId, symbolId, symbol, count }) => {
    const cell = { symbolId, count };
    const read = (game: LinesDraft) =>
      readPayCell(resolveModeDraft(game, modeId).draft, cell);
    // An award that is off may have no rule of its own to say so.
    const { policy } = read(draft);
    return (policy === "Bounded" ||
      policy === "Preferred" ||
      policy === "Disabled") &&
      read(candidate).policy === "Locked"
      ? [copy.ruleNote(policy, modeAwardName(draft, modeId, count, symbol))]
      : [];
  });
}

/**
 * What the card lists, worked out from the draft the proposal was made for,
 * which the game may move on from.
 */
export function describeProposal(
  draft: LinesDraft,
  proposal: Proposal,
  reasons: readonly string[],
) {
  return {
    rules: ruleLines(draft, proposal).filter((line) => !reasons.includes(line)),
    awards: awardRows(draft, proposal),
    targets: targetRows(draft, proposal),
    what: whatChanges(draft, proposal),
    reels: reelDetail(draft, proposal),
    kept: keptLine(draft, proposal),
  };
}

export type ProposalDetails = ReturnType<typeof describeProposal>;

/** Display rows shared by a computed proposal and its read-only history. */
export function proposalFigures({
  before,
  after,
  targetsChanged,
  gameChanged,
  feasibility,
}: Proposal) {
  const now = before.natural;
  const next = after.natural;
  const share = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;
  const sigma = (value: number) => `${value.toFixed(2)}×`;
  const row = (label: string, before: string, after: string) => ({
    label,
    before,
    after,
  });
  return {
    estimate: now?.estimate === true || next?.estimate === true,
    natural:
      gameChanged || !targetsChanged
        ? now && next
          ? [
              row("Natural RTP", share(now.rtp), share(next.rtp)),
              row("Hit rate", share(now.hitRate), share(next.hitRate)),
              row(
                "Volatility σ",
                sigma(now.volatility),
                sigma(next.volatility),
              ),
            ]
          : []
        : null,
    targets:
      targetsChanged && before.targets && after.targets
        ? [
            row("RTP", before.targets.rtp, after.targets.rtp),
            row("Hit rate", before.targets.hitRate, after.targets.hitRate),
            row(
              "Volatility profile",
              profileName(before.targets.volatility),
              profileName(after.targets.volatility),
            ),
          ]
        : null,
    feasible: feasibility ? feasibility.blockers.length === 0 : null,
  };
}

export function proposalDisplay(proposal: Proposal, details: ProposalDetails) {
  const place =
    proposal.awards.length > 0
      ? ("paytable" as const)
      : proposal.targetsChanged
        ? ("targets" as const)
        : null;
  return {
    figures: proposalFigures(proposal),
    place,
    what: details.what,
    changes: [...details.targets, ...details.awards].map(
      ({ name, before, after }) => ({ name, before, after }),
    ),
    notes: [details.reels, proposal.rebalanceReason, ...proposal.notes].filter(
      (line) => line !== null,
    ),
    kept: details.kept,
    rules: details.rules,
    warnings: proposal.warnings,
  };
}

export type ProposalDisplay = ReturnType<typeof proposalDisplay>;

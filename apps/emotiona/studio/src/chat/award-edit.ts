// Award values from a reply, turned into an ordinary draft edit through the
// paytable's own code, with Studio's figures before and after.

import { awardUnits } from "../round-contract/resolution-exact";
import { decodeLinesDraft, draftDimensions } from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import {
  editModeSection,
  linesMode,
  modeEditLabel,
  modeLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import {
  defaultIncrement,
  editPay,
  multiplier,
  payKey,
  readPayCell,
} from "../model/paytable-model";
import type { PayPolicy } from "../model/paytable-model";
import type { AwardEdit, GameDescription, ModeRef, Reply } from "./contract";
import { describeGame } from "./describe-game";

interface Cell {
  readonly symbolId: string;
  readonly count: number;
}

/** One edit with its symbol and mode found in the draft. */
export interface AwardTarget {
  readonly symbol: LinesSymbol;
  readonly count: number;
  readonly modeId: string;
  /** The award as a whole number of millionths. */
  readonly units: bigint;
}

interface AwardState {
  /** Null when the award is off. */
  readonly award: string | null;
  readonly policy: PayPolicy;
}

export interface AwardChange {
  readonly symbolId: string;
  readonly symbol: string;
  readonly count: number;
  readonly modeId: string;
  readonly before: AwardState;
  readonly after: AwardState;
}

export interface PlannedChange {
  readonly kind: "change";
  /** The undo step's name. */
  readonly label: string;
  /** Only for the draft it was planned from. */
  readonly draft: LinesDraft;
  readonly changes: readonly AwardChange[];
  /** Base game figures, each null when Studio can't measure the game. */
  readonly figures: {
    readonly before: GameDescription["figures"];
    readonly after: GameDescription["figures"];
  };
}

export type AwardPlan =
  | PlannedChange
  | { readonly kind: "unchanged"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

/**
 * The award values of a reply that asks for nothing else, whatever kind the
 * model called it. Null when the reply holds more, or something else.
 */
export function awardEdits(reply: Reply): readonly AwardEdit[] | null {
  if (reply.kind === "edit") return reply.edits;
  if (reply.kind !== "goals") return null;
  const [goal] = reply.goals;
  return reply.goals.length === 1 && goal?.goal === "awards"
    ? goal.edits
    : null;
}

/** A refusal in words meant for the person. */
class Refused extends Error {}

const featureNames: Readonly<Record<ModeRef, string>> = {
  "free-spins": "Free Spins",
  "hold-spin": "Hold & Spin",
};

export const awardName = (count: number, symbol: LinesSymbol) =>
  `${count} × ${symbol.name}`;

/** An award with its mode, unless that is the base game. */
export const modeAwardName = (
  draft: LinesDraft,
  modeId: string,
  count: number,
  symbol: string,
) =>
  `${modeId === linesMode.id ? "" : `${modeLabel(draft, modeId)}: `}${count} × ${symbol}`;

/** Finds each edit's symbol and mode, refusing what the game doesn't have. */
function target(
  draft: LinesDraft,
  edit: AwardEdit,
  symbolIds: ReadonlyMap<string, string>,
): AwardTarget {
  const id = symbolIds.get(edit.symbol);
  const symbol = draft.symbols.find((item) => item.id === id);
  if (!symbol) throw new Refused("That symbol is not in this game.");
  if (!symbol.enabled)
    throw new Refused(
      `${symbol.name} is turned off, so it has no award to change.`,
    );
  const { reels } = draftDimensions(draft);
  if (edit.count < 1 || edit.count > reels)
    throw new Refused(
      `This game has ${reels} reels, so there is no award for ${edit.count} matches.`,
    );
  let modeId: string = linesMode.id;
  if (edit.mode !== null) {
    const feature =
      edit.mode === "free-spins" ? draft.freeSpins : draft.holdSpin;
    const name = featureNames[edit.mode];
    if (!feature) throw new Refused(`This game has no ${name}.`);
    modeId = feature.modeId;
    if (resolveModeDraft(draft, modeId).inherited.paytable)
      throw new Refused(
        `${name} uses the base paytable. Give it its own paytable to change it.`,
      );
  }
  return {
    symbol,
    count: edit.count,
    modeId,
    // A reply may write "010", which the exact reader only takes as "10".
    units: BigInt(
      awardUnits([edit.award.replace(/^0+(?=[0-9])/, "")], "exact"),
    ),
  };
}

const cellOf = ({ symbol, count }: AwardTarget) => ({
  symbolId: symbol.id,
  count,
});

function state(draft: LinesDraft, item: AwardTarget): AwardState {
  const { amount, policy } = readPayCell(
    resolveModeDraft(draft, item.modeId).draft,
    cellOf(item),
  );
  return { award: amount ?? null, policy };
}

/** Sets one award and locks it, exactly as moving its slider does. */
function lockAward(draft: LinesDraft, item: AwardTarget): LinesDraft {
  return editModeSection(draft, item.modeId, "paytable", (modeDraft) => {
    const cell = cellOf(item);
    const current = readPayCell(modeDraft, cell);
    const inherited = modeDraft.paytable?.increment ?? defaultIncrement;
    if (item.units % BigInt(awardUnits([current.increment], "exact")) !== 0n)
      throw new Refused(
        `${awardName(item.count, item.symbol)} moves in steps of ${current.increment}×.`,
      );
    return editPay(modeDraft, cell, {
      policy: "Locked",
      increment:
        current.rule?.increment ??
        (inherited === current.increment ? "" : current.increment),
      amount: multiplier(item.units),
      min: "",
      max: "",
      preference: "amount",
    });
  });
}

function undoLabel(draft: LinesDraft, targets: readonly AwardTarget[]) {
  const [first] = targets;
  if (!first) return "Edit awards";
  const one = (value: (item: AwardTarget) => string) =>
    targets.every((item) => value(item) === value(first));
  const label =
    targets.length === 1
      ? `Edit ${first.symbol.name} · ${first.count} matches`
      : one((item) => item.symbol.id)
        ? `Edit ${first.symbol.name} awards`
        : `Edit ${targets.length} awards`;
  return one((item) => item.modeId)
    ? modeEditLabel(draft, first.modeId, label)
    : label;
}

export type FoundTargets =
  | { readonly kind: "found"; readonly targets: readonly AwardTarget[] }
  | { readonly kind: "error"; readonly message: string };

function refusal(error: unknown) {
  if (!(error instanceof Error)) throw error;
  // The paytable and draft code word their errors for their own callers.
  const message =
    error instanceof Refused
      ? error.message
      : "This game can't take that award, so nothing changed.";
  return { kind: "error", message } as const;
}

export function findTargets(
  draft: LinesDraft,
  edits: readonly AwardEdit[],
  symbolIds: ReadonlyMap<string, string>,
): FoundTargets {
  try {
    return {
      kind: "found",
      targets: edits.map((edit) => target(draft, edit, symbolIds)),
    };
  } catch (error) {
    return refusal(error);
  }
}

/**
 * The draft with every edit made, or why the game can't accept them. One edit
 * it can't accept refuses them all.
 */
export function planAwards(
  draft: LinesDraft,
  edits: readonly AwardEdit[],
  symbolIds: ReadonlyMap<string, string>,
): AwardPlan {
  const found = findTargets(draft, edits, symbolIds);
  if (found.kind === "error") return found;
  try {
    const moving = found.targets.filter((item) => {
      const { award, policy } = state(draft, item);
      return (
        policy !== "Locked" ||
        award === null ||
        BigInt(awardUnits([award], "exact")) !== item.units
      );
    });
    const [first] = found.targets;
    if (moving.length === 0)
      return {
        kind: "unchanged",
        message:
          first && found.targets.length === 1
            ? `${awardName(first.count, first.symbol)} already pays ${multiplier(first.units)}× and is locked.`
            : "These awards already have those values and are locked.",
      };
    const next = moving.reduce(lockAward, draft);
    // The same check the draft makes when the edit is committed.
    decodeLinesDraft(next);
    return {
      kind: "change",
      label: undoLabel(draft, moving),
      draft: next,
      changes: moving.map((item) => ({
        symbolId: item.symbol.id,
        symbol: item.symbol.name,
        count: item.count,
        modeId: item.modeId,
        before: state(draft, item),
        after: state(next, item),
      })),
      figures: {
        before: describeGame(draft, null).game.figures,
        after: describeGame(next, null).game.figures,
      },
    };
  } catch (error) {
    return refusal(error);
  }
}

/** Equal all the way down. A draft holds BigInts, so JSON can't compare it. */
function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => same(a[key], b[key]));
}

/**
 * Whether the second draft differs from the first only in the named base game
 * awards and their rules. Every other award keeps its value and its rule as
 * written, except for the step the paytable's code writes down for a finer
 * award when it first gives a game paytable settings.
 */
export function changesOnly(
  before: LinesDraft,
  after: LinesDraft,
  cells: readonly Cell[],
) {
  const rest = (draft: LinesDraft) => ({
    ...draft,
    awards: undefined,
    paytable: undefined,
  });
  const others = new Map(
    [before, after]
      .flatMap((draft) => [...draft.awards, ...(draft.paytable?.rules ?? [])])
      .map(({ symbolId, count }) => [
        payKey({ symbolId, count }),
        { symbolId, count },
      ]),
  );
  for (const cell of cells) others.delete(payKey(cell));
  return (
    same(rest(before), rest(after)) &&
    (before.paytable?.increment ?? defaultIncrement) ===
      (after.paytable?.increment ?? defaultIncrement) &&
    [...others.values()].every((cell) => untouched(before, after, cell))
  );
}

function untouched(before: LinesDraft, after: LinesDraft, cell: Cell) {
  const here = (item: Cell) => payKey(item) === payKey(cell);
  const was = readPayCell(before, cell);
  const is = readPayCell(after, cell);
  const rules = after.paytable?.rules.filter(here) ?? [];
  const writtenDown =
    before.paytable === undefined &&
    was.amount !== undefined &&
    was.increment !== defaultIncrement &&
    same(rules, [{ ...cell, policy: "Auto", increment: was.increment }]);
  return (
    same(before.awards.filter(here), after.awards.filter(here)) &&
    was.policy === is.policy &&
    was.increment === is.increment &&
    (writtenDown || same(before.paytable?.rules.filter(here) ?? [], rules))
  );
}

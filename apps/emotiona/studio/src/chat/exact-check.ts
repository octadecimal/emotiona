// Decides, without the model, whether the person gave the values of an edit.
// It reads the typed message, the draft and two facts about the workspace,
// never the model's words. When in doubt the edit is a proposal.

import { awardUnits } from "../round-contract/resolution-exact";
import type { LinesDraft } from "../model/lines-draft";
import {
  enabledModes,
  linesMode,
  modeEditLabel,
  modeLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import { multiplier, readPayCell } from "../model/paytable-model";
import { awardName, changesOnly, findTargets, planAwards } from "./award-edit";
import type { AwardTarget, PlannedChange } from "./award-edit";
import type { AwardEdit } from "./contract";
import { mentions, namedSymbol, readExactMessage } from "./exact-message";

export type ReasonCode =
  | "pending-edit"
  | "game-changed"
  | "not-the-form"
  | "several-awards"
  | "symbol"
  | "count"
  | "award"
  | "mode"
  | "own-paytable"
  | "rule"
  | "other-changes";

export interface Reason {
  readonly code: ReasonCode;
  readonly text: string;
}

interface Workspace {
  /** The draft now, which the edit would change. */
  readonly draft: LinesDraft;
  /** From the request this reply answers. */
  readonly symbolIds: ReadonlyMap<string, string>;
  /** An inspector edit is waiting to be applied. */
  readonly pendingEdit: boolean;
  /** The draft is not the one that was described to the model. */
  readonly changed: boolean;
}

export interface ChoiceInput extends Workspace {
  readonly edits: readonly AwardEdit[];
}

export interface CheckInput extends ChoiceInput {
  /** What the person typed for this reply, and nothing earlier. */
  readonly message: string;
}

export type EditOutcome =
  | (Omit<PlannedChange, "kind"> & { readonly kind: "apply" })
  | (Omit<PlannedChange, "kind"> & {
      readonly kind: "proposal";
      /** The most important first. Never empty. */
      readonly reasons: readonly Reason[];
    })
  | { readonly kind: "unchanged"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const reason = (code: ReasonCode, text: string): Reason => ({ code, text });

const unnamed = (name: string) => reason("symbol", `You didn't name ${name}.`);

const listed = (names: readonly string[], joiner: "and" | "or") =>
  [names.slice(0, -1).join(", "), names.at(-1)]
    .filter(Boolean)
    .join(` ${joiner} `);

/** Rules 2 and 3, and rule 1's single award. */
function messageReasons(
  message: string,
  draft: LinesDraft,
  targets: readonly AwardTarget[],
): Reason[] {
  const [first] = targets;
  const several =
    targets.length === 1
      ? []
      : [
          reason(
            "several-awards",
            `Only one award applies at once. This changes ${targets.length}.`,
          ),
        ];
  const unmentioned = () =>
    [...new Set(targets.map(({ symbol }) => symbol.name))]
      .filter((name) => !mentions(message, name))
      .map(unnamed);
  const read = readExactMessage(message);
  if (!read) {
    const missing = unmentioned();
    return [
      ...several,
      ...(missing.length > 0
        ? missing
        : [
            reason(
              "not-the-form",
              "Your message isn't a plain request such as “5 cherries pay 10x”.",
            ),
          ]),
    ];
  }
  if (!first || targets.length > 1) return [...several, ...unmentioned()];
  const found: Reason[] = [];
  const named = namedSymbol(draft.symbols, read.names);
  if (named.kind === "none")
    found.push(
      reason(
        "symbol",
        `No symbol that is turned on is called “${named.typed}”.`,
      ),
    );
  else if (named.kind === "several")
    found.push(
      reason(
        "symbol",
        `“${named.typed}” could mean ${listed(
          named.symbols.map(({ name }) => name),
          "or",
        )}.`,
      ),
    );
  else if (named.symbol.id !== first.symbol.id)
    found.push(unnamed(first.symbol.name));
  if (read.count !== first.count)
    found.push(
      reason(
        "count",
        `You wrote ${read.count} matches. This changes the ${first.count}-match award.`,
      ),
    );
  const typed = BigInt(awardUnits([read.award], "exact"));
  if (typed !== first.units)
    found.push(
      reason(
        "award",
        `You wrote ${multiplier(typed)}×. This sets ${multiplier(first.units)}×.`,
      ),
    );
  if (first.modeId !== linesMode.id)
    found.push(
      reason(
        "mode",
        `Your message didn't name ${modeLabel(draft, first.modeId)}.`,
      ),
    );
  return found;
}

/** Rule 4, naming every mode whose pays the edit would change. */
function separatePaytables(
  draft: LinesDraft,
  edited: ReadonlySet<string>,
): Reason | null {
  const own = Object.entries(draft.modeOverrides ?? {})
    .filter(([, override]) => override.paytable)
    .map(([modeId]) => modeId);
  if (own.length === 0) return null;
  // An edit of the base paytable reaches every mode that shares it.
  const changed = enabledModes(draft)
    .map(({ id }) => id)
    .filter(
      (id) => edited.has(id) || (edited.has(linesMode.id) && !own.includes(id)),
    )
    .map((id) =>
      id === linesMode.id ? "the base game" : modeLabel(draft, id),
    );
  const owners = own.map((id) => modeLabel(draft, id));
  return reason(
    "own-paytable",
    `${listed(owners, "and")} ${owners.length === 1 ? "has its own paytable" : "have their own paytables"}. This changes ${listed(changed, "and")} only.`,
  );
}

/** Rules 4 to 7, which choices answer to as well. */
function gameReasons(
  draft: LinesDraft,
  targets: readonly AwardTarget[],
  plan: PlannedChange,
): Reason[] {
  const found: Reason[] = [];
  const edited = new Set(targets.map(({ modeId }) => modeId));
  const separate = separatePaytables(draft, edited);
  if (separate) found.push(separate);
  for (const { symbol, count, modeId } of targets) {
    const cell = { symbolId: symbol.id, count };
    const { policy } = readPayCell(resolveModeDraft(draft, modeId).draft, cell);
    if (policy === "Disabled")
      found.push(
        reason(
          "rule",
          `${awardName(count, symbol)} pays nothing now. This turns the award on.`,
        ),
      );
    else if (policy === "Bounded" || policy === "Preferred")
      found.push(
        reason(
          "rule",
          `This replaces the ${policy} rule on ${awardName(count, symbol)}.`,
        ),
      );
  }
  const cells = targets.map(({ symbol, count }) => ({
    symbolId: symbol.id,
    count,
  }));
  if (
    [...edited].every((modeId) => modeId === linesMode.id) &&
    !changesOnly(draft, plan.draft, cells)
  )
    found.push(
      reason(
        "other-changes",
        "This would change more than the awards it names.",
      ),
    );
  return found;
}

/** Rule 6. A pending edit comes first, since it must be dealt with. */
function waitingReasons({ pendingEdit, changed }: Workspace): Reason[] {
  return [
    ...(pendingEdit
      ? [
          reason(
            "pending-edit",
            "You have an unapplied edit in the inspector. Apply or discard it first.",
          ),
        ]
      : []),
    ...(changed
      ? [reason("game-changed", "The game changed after you sent this.")]
      : []),
  ];
}

function decide(input: ChoiceInput, message: string | null): EditOutcome {
  const { draft, edits, symbolIds } = input;
  const found = findTargets(draft, edits, symbolIds);
  if (found.kind === "error") return found;
  const plan = planAwards(draft, edits, symbolIds);
  if (plan.kind !== "change") return plan;
  const reasons = [
    ...waitingReasons(input),
    ...(message === null ? [] : messageReasons(message, draft, found.targets)),
    ...gameReasons(draft, found.targets, plan),
  ];
  return reasons.length === 0
    ? { ...plan, kind: "apply" }
    : { ...plan, kind: "proposal", reasons };
}

/** An edit the model read from a typed message. */
export function checkEdit(input: CheckInput): EditOutcome {
  return decide(input, input.message);
}

const oneSymbol = (edits: readonly AwardEdit[]) =>
  new Set(edits.map(({ symbol, mode }) => `${symbol} ${mode}`)).size === 1;

/**
 * An edit the person picked from a button. They chose its exact values, so
 * only the state of the game can hold it back.
 */
export function checkChoice(input: ChoiceInput): EditOutcome {
  if (!oneSymbol(input.edits))
    return { kind: "error", message: "A choice changes one symbol only." };
  return decide(input, null);
}

const signed = (units: bigint) =>
  units < 0n ? `−${multiplier(-units)}` : `+${multiplier(units)}`;

/**
 * A choice button's words, written by Studio from the edit and the draft it
 * was offered for. Null when the game can't accept the choice.
 */
export function choiceLabel(
  edits: readonly AwardEdit[],
  draft: LinesDraft,
  symbolIds: ReadonlyMap<string, string>,
): string | null {
  const found = findTargets(draft, edits, symbolIds);
  if (found.kind === "error" || !oneSymbol(edits)) return null;
  const targets = [...found.targets].sort(
    (left, right) => left.count - right.count,
  );
  const [first] = targets;
  if (!first) return null;
  const { symbol, modeId } = first;
  const mode = resolveModeDraft(draft, modeId).draft;
  const paid = mode.awards.filter(({ symbolId }) => symbolId === symbol.id);
  const steps = new Set(
    targets.map(({ count, units }) => {
      const now = paid.find((award) => award.count === count)?.multiplier;
      return now === undefined
        ? null
        : units - BigInt(awardUnits([now], "exact"));
    }),
  );
  const [step] = steps;
  const text =
    targets.length === 1
      ? `${awardName(first.count, symbol)} → ${multiplier(first.units)}×`
      : targets.length === paid.length && steps.size === 1 && step
        ? `Every ${symbol.name} award ${signed(step)}×`
        : `${symbol.name}: ${targets.map(({ count, units }) => `${count} → ${multiplier(units)}×`).join(", ")}`;
  return modeEditLabel(draft, modeId, text);
}

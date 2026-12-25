import { baseWager, maxWagerCost } from "../round-contract/composed";
import { awardUnits } from "../round-contract/resolution-exact";
import { resolveLines } from "../round-contract/resolution";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  editModeSection,
  featureIndependentWeights,
  overrideSection,
  resolveModeDraft,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import type { ModeOverride } from "../model/mode-overrides";
import { multiplier, payKey } from "../model/paytable-model";
import { assertReelConstraints, countStops } from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import { decodeReelWeights } from "../model/reel-weighting";
import type { FitSettings, GeneticFitSettings } from "./fit-settings";
import { applyStripPatch, variantDraft } from "./fit-variants";
import type { StripPatch } from "./fit-variants";
import {
  activeWagerMode,
  sharedFeatureNoticeModes,
} from "../model/wager-modes";

export interface CandidateEdits {
  awards: readonly { symbolId: string; count: number; amount: string }[];
  counts: readonly { reel: number; symbolId: string; count: number }[];
}

export interface WeightEdit {
  readonly symbolId: string;
  readonly weight: number;
}

export interface StripArrangementEdit {
  readonly reel: number;
  readonly patch: StripPatch;
}

export interface RuleAwardEdit {
  readonly ruleId: string;
  readonly count: number;
  readonly amount: string;
}

export interface GridCoinWeightEdit {
  readonly actionId: string;
  readonly amount: string;
  readonly weight: number;
}

export interface FreeSpinsRuleEdit {
  readonly initialSpins?: number;
  readonly retriggerSpins?: number;
  readonly initialMultiplier?: number;
  readonly multiplierIncrement?: number;
}

export interface HoldSpinRuleEdit {
  readonly initialSpins?: number;
  readonly fullGridBonus?: string;
  readonly initialMultiplier?: number;
  readonly multiplierIncrement?: number;
}

export interface ModeGeneticEdits {
  readonly awards?: readonly {
    readonly symbolId: string;
    readonly count: number;
    readonly amount: string;
  }[];
  readonly counts?: readonly {
    readonly reel: number;
    readonly symbolId: string;
    readonly count: number;
  }[];
  readonly weights?: readonly WeightEdit[];
  readonly stripArrangements?: readonly StripArrangementEdit[];
  readonly gridRefillWeights?: readonly WeightEdit[];
  readonly gridCoinWeights?: readonly GridCoinWeightEdit[];
  readonly freeSpinsRules?: FreeSpinsRuleEdit;
  readonly holdSpinRules?: HoldSpinRuleEdit;
}

export interface ModeCompactGenome {
  readonly awards?: readonly string[];
  readonly reelCounts?: readonly (readonly number[])[];
  readonly weights?: readonly number[];
  readonly stripArrangements?: readonly StripPatch[];
  readonly gridRefillWeights?: readonly number[];
  readonly gridCoinWeights?: readonly (readonly number[])[];
  readonly freeSpinsRules?: FreeSpinsRuleEdit;
  readonly holdSpinRules?: HoldSpinRuleEdit;
}

export interface GeneticCandidateEdits {
  readonly awards: readonly {
    readonly symbolId: string;
    readonly count: number;
    readonly amount: string;
  }[];
  readonly counts: readonly {
    readonly reel: number;
    readonly symbolId: string;
    readonly count: number;
  }[];
  readonly baseWeights: readonly WeightEdit[];
  readonly featureWeights: readonly WeightEdit[];
  readonly stripArrangements: readonly StripArrangementEdit[];
  readonly ruleAwards?: readonly RuleAwardEdit[];
  readonly gridRefillWeights?: readonly WeightEdit[];
  readonly gridCollectWeights?: readonly GridCoinWeightEdit[];
  readonly freeSpinsRules?: FreeSpinsRuleEdit;
  readonly wagerCost?: string;
  readonly modes?: Readonly<Record<string, ModeGeneticEdits>>;
}

export interface CompactGenome {
  readonly awards: readonly string[];
  readonly reelCounts: readonly (readonly number[])[];
  readonly baseWeights: readonly number[];
  readonly featureWeights: readonly number[];
  readonly stripArrangements: readonly StripPatch[];
  readonly ruleAwards?: readonly string[];
  readonly gridRefillWeights?: readonly number[];
  readonly gridCollectWeights?: readonly (readonly number[])[];
  readonly freeSpinsRules?: FreeSpinsRuleEdit;
  readonly wagerCost?: string;
  readonly modes?: Readonly<Record<string, ModeCompactGenome>>;
}

function hasModeEdits(modeEdits: ModeGeneticEdits): boolean {
  return (
    (modeEdits.awards?.length ?? 0) > 0 ||
    (modeEdits.counts?.length ?? 0) > 0 ||
    (modeEdits.weights?.length ?? 0) > 0 ||
    (modeEdits.stripArrangements?.length ?? 0) > 0 ||
    (modeEdits.gridRefillWeights?.length ?? 0) > 0 ||
    (modeEdits.gridCoinWeights?.length ?? 0) > 0 ||
    modeEdits.freeSpinsRules !== undefined ||
    modeEdits.holdSpinRules !== undefined
  );
}

/**
 * When optimizing a Buy Bonus mode and a candidate modifies shared feature-mode
 * mechanics (not `wagerCost`-only), returns the other game modes that share the
 * bought feature (`Base (1×)`, enabled Ante Bet, etc.) so Optimize can warn
 * the designer before Apply.
 */
export function buyBonusSharedFeatureNotice(
  draft: LinesDraft,
  edits: GeneticCandidateEdits,
): readonly string[] | undefined {
  const active = activeWagerMode(draft);
  if (active?.kind !== "buy-bonus") return undefined;
  const touchesMechanics =
    edits.awards.length > 0 ||
    edits.counts.length > 0 ||
    edits.baseWeights.length > 0 ||
    edits.featureWeights.length > 0 ||
    edits.stripArrangements.length > 0 ||
    (edits.ruleAwards?.length ?? 0) > 0 ||
    (edits.gridRefillWeights?.length ?? 0) > 0 ||
    (edits.gridCollectWeights?.length ?? 0) > 0 ||
    edits.freeSpinsRules !== undefined ||
    Object.values(edits.modes ?? {}).some(hasModeEdits);
  if (!touchesMechanics) return undefined;
  return sharedFeatureNoticeModes(draft, active);
}

export async function fitIdentity(draft: LinesDraft) {
  const active = activeWagerMode(draft);
  const activeTargets =
    (active && draft.wagerTargets?.[active.id]) ?? draft.targets;
  const serialized = JSON.stringify(activeTargets, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(serialized),
  );
  const targetHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const definition: unknown = JSON.parse(linesAuthoringJson(draft));
  if (
    !definition ||
    typeof definition !== "object" ||
    Array.isArray(definition)
  )
    throw new Error("Expected a Lines authoring draft.");
  const authoring = JSON.stringify({ ...definition, targetHash });
  return {
    authoring,
    targetHash,
    mathHash: (await resolveLines(authoring)).mathHash,
  };
}

function rebuildStrips(
  draft: LinesDraft,
  edits: CandidateEdits["counts"],
  settings: Pick<FitSettings, "counts" | "stopLocks">,
) {
  return draft.strips.map((original, reel) => {
    const changes = edits.filter((edit) => edit.reel === reel);
    if (!changes.length) return original;
    const deltas = new Map<string, number>();
    for (const { symbolId, count } of changes) {
      const bound = settings.counts.find(
        (entry) => entry.reel === reel && entry.symbolId === symbolId,
      );
      if (
        !bound ||
        count < bound.min ||
        count > bound.max ||
        deltas.has(symbolId)
      )
        throw new Error("The candidate changes a protected reel count.");
      deltas.set(symbolId, count - countStops(original, symbolId));
    }
    const locks = new Set(
      settings.stopLocks
        .filter((lock) => lock.reel === reel)
        .map(({ stop }) => stop),
    );
    const strip = [...original];
    const replacements: number[] = [];
    // The driver collects surplus at the rightmost unlocked positions and
    // fills the collected stops in reverse order with incoming IDs in sort order.
    for (const [stop, id] of Array.from(strip.entries()).reverse()) {
      const delta = deltas.get(id) ?? 0;
      if (delta < 0 && !locks.has(stop)) {
        deltas.set(id, delta + 1);
        replacements.push(stop);
      }
    }
    for (const id of Array.from(deltas.keys()).sort()) {
      const count = deltas.get(id) ?? 0;
      if (count < 0) throw new Error("The candidate moves a locked stop.");
      for (let position = 0; position < count; position += 1) {
        const stop = replacements.pop();
        if (stop === undefined)
          throw new Error("The candidate changes the reel length.");
        strip[stop] = id;
      }
    }
    if (replacements.length)
      throw new Error("The candidate changes the reel length.");
    return strip;
  });
}

export async function resolveFitCandidate(
  draft: LinesDraft,
  candidate: {
    snapshotHash: string;
    edits: CandidateEdits;
    iteration?: number;
  },
  settings: FitSettings,
) {
  const { edits, snapshotHash } = candidate;
  if (settings.variants) {
    if (edits.awards.length || edits.counts.length || !candidate.iteration)
      throw new Error("The candidate is outside the frozen search.");
    const next = variantDraft(draft, settings.variants, candidate.iteration);
    decodeLinesDraft(next);
    if (
      (await resolveLines(linesAuthoringJson(next))).mathHash !== snapshotHash
    )
      throw new Error("The proposed snapshot could not be verified.");
    return next;
  }
  const updates = new Map<string, string>();
  for (const edit of edits.awards) {
    const key = payKey(edit);
    const bound = settings.awards.find((entry) => payKey(entry) === key);
    const amount = BigInt(edit.amount);
    if (
      !bound ||
      amount < BigInt(bound.min) ||
      amount > BigInt(bound.max) ||
      amount % BigInt(bound.increment) !== 0n ||
      updates.has(key)
    )
      throw new Error("The candidate changes a protected award.");
    updates.set(key, multiplier(amount));
  }
  const awards = draft.awards.map((award) => {
    const next = updates.get(payKey(award));
    return next === undefined ? award : { ...award, multiplier: next };
  });
  const amounts = new Map(
    awards.map((award) => [
      payKey(award),
      BigInt(awardUnits([award.multiplier], "exact")),
    ]),
  );
  for (const group of settings.ties) {
    if (new Set(group.map((key) => amounts.get(payKey(key)))).size !== 1)
      throw new Error("The candidate changes a protected award tie.");
  }
  for (const [low, high] of settings.awardOrder) {
    if ((amounts.get(payKey(low)) ?? 0n) > (amounts.get(payKey(high)) ?? 0n))
      throw new Error("The candidate changes protected tier order.");
  }
  const strips = rebuildStrips(draft, edits.counts, settings);
  const next = { ...draft, awards, strips };
  decodeLinesDraft(next);
  if ((await resolveLines(linesAuthoringJson(next))).mathHash !== snapshotHash)
    throw new Error("The proposed snapshot could not be verified.");
  return next;
}

function applyWeightEdits(
  original: readonly (readonly [string, number])[] | undefined,
  edits: readonly WeightEdit[],
  spec:
    | {
        readonly baseline: readonly (readonly [string, number])[];
        readonly bounds: readonly {
          readonly symbolId: string;
          readonly min: number;
          readonly max: number;
        }[];
      }
    | undefined,
) {
  if (!edits.length) return original;
  if (!original || !spec)
    throw new Error("The candidate changes a protected weight distribution.");
  const updates = new Map<string, number>();
  for (const edit of edits) {
    const bound = spec.bounds.find((entry) => entry.symbolId === edit.symbolId);
    if (
      !bound ||
      !Number.isInteger(edit.weight) ||
      edit.weight < bound.min ||
      edit.weight > bound.max ||
      updates.has(edit.symbolId)
    )
      throw new Error("The candidate changes a protected cell weight.");
    updates.set(edit.symbolId, edit.weight);
  }
  const next = original.map(
    ([id, value]) => [id, updates.get(id) ?? value] as const,
  );
  if (!next.some(([, value]) => value > 0))
    throw new Error("The candidate zeroes every symbol weight.");
  return next;
}

function applyBaseAwardEdits(
  baseDraft: LinesDraft,
  awardEdits: GeneticCandidateEdits["awards"],
  settings: GeneticFitSettings,
): LinesDraft {
  if (awardEdits.length === 0) return baseDraft;
  const awardUpdates = new Map<string, string>();
  for (const edit of awardEdits) {
    const key = payKey(edit);
    const bound = settings.awards.find((entry) => payKey(entry) === key);
    const amount = BigInt(edit.amount);
    if (
      !bound ||
      amount < BigInt(bound.min) ||
      amount > BigInt(bound.max) ||
      amount % BigInt(bound.increment) !== 0n ||
      awardUpdates.has(key)
    )
      throw new Error("The candidate changes a protected award.");
    awardUpdates.set(key, multiplier(amount));
  }
  const awards = baseDraft.awards.map((award) => {
    const next = awardUpdates.get(payKey(award));
    return next === undefined ? award : { ...award, multiplier: next };
  });
  const amounts = new Map(
    awards.map((award) => [
      payKey(award),
      BigInt(awardUnits([award.multiplier], "exact")),
    ]),
  );
  for (const group of settings.ties) {
    if (new Set(group.map((key) => amounts.get(payKey(key)))).size !== 1)
      throw new Error("The candidate changes a protected award tie.");
  }
  for (const [low, high] of settings.awardOrder) {
    if ((amounts.get(payKey(low)) ?? 0n) > (amounts.get(payKey(high)) ?? 0n))
      throw new Error("The candidate changes protected tier order.");
  }
  return { ...baseDraft, awards };
}

function applyBaseReelsEdits(
  baseDraft: LinesDraft,
  edits: Pick<
    GeneticCandidateEdits,
    "counts" | "stripArrangements" | "baseWeights"
  >,
  settings: GeneticFitSettings,
): LinesDraft {
  let next = baseDraft;
  if (edits.counts.length > 0) {
    next = {
      ...next,
      strips: rebuildStrips(next, edits.counts, settings),
    };
  }
  for (const arr of edits.stripArrangements) {
    const spec = settings.stripArrangements.find(
      (entry) => entry.reel === arr.reel,
    );
    if (
      !spec ||
      arr.patch.length < spec.minLength ||
      arr.patch.length > spec.maxLength
    )
      throw new Error("The candidate changes a protected reel arrangement.");
    next = applyStripPatch(next, arr.reel, arr.patch);
  }
  if (edits.stripArrangements.length > 0) {
    decodeReelWeights(next.reelWeights, next);
    assertReelConstraints(next);
  }
  const nextBaseWeights = applyWeightEdits(
    cellWeightRows(next),
    edits.baseWeights,
    settings.baseWeights,
  );
  if (edits.baseWeights.length > 0 && nextBaseWeights) {
    next = { ...next, cellWeights: nextBaseWeights };
  }
  return next;
}

function applyBaseRuleAwardEdits(
  baseDraft: LinesDraft,
  ruleAwardEdits: readonly RuleAwardEdit[],
  settings: GeneticFitSettings,
): LinesDraft {
  if (ruleAwardEdits.length === 0) return baseDraft;
  const winRules = baseDraft.winRules;
  const ruleSpecs = settings.ruleAwards ?? [];
  if (!winRules || ruleSpecs.length === 0)
    throw new Error("The candidate changes a protected Win Rule award.");
  const updates = new Map<string, string>();
  for (const edit of ruleAwardEdits) {
    const key = `${edit.ruleId}:${edit.count}`;
    const bound = ruleSpecs.find(
      (entry) => entry.ruleId === edit.ruleId && entry.count === edit.count,
    );
    const amount = BigInt(edit.amount);
    if (
      !bound ||
      amount < BigInt(bound.min) ||
      amount > BigInt(bound.max) ||
      amount % BigInt(bound.increment) !== 0n ||
      updates.has(key)
    )
      throw new Error("The candidate changes a protected Win Rule award.");
    updates.set(key, edit.amount);
  }
  const nextRules = winRules.rules.map((rule) => {
    if (rule.kind === "line") return rule;
    const nextAwards = rule.awards.map((award) => {
      const updated = updates.get(`${rule.id}:${award.count}`);
      return updated === undefined ? award : { ...award, amount: updated };
    });
    for (let i = 0; i + 1 < rule.awards.length; i += 1) {
      const origLo = rule.awards[i];
      const origHi = rule.awards[i + 1];
      const nextLo = nextAwards[i];
      const nextHi = nextAwards[i + 1];
      if (
        origLo &&
        origHi &&
        nextLo &&
        nextHi &&
        BigInt(origLo.amount) <= BigInt(origHi.amount) &&
        BigInt(nextLo.amount) > BigInt(nextHi.amount)
      ) {
        throw new Error(
          "The candidate changes protected Win Rule award order.",
        );
      }
    }
    return { ...rule, awards: nextAwards };
  });
  return {
    ...baseDraft,
    winRules: {
      ...winRules,
      rules: nextRules,
    },
  };
}

function applyBaseGridEffectsEdits(
  baseDraft: LinesDraft,
  gridRefillEdits: readonly WeightEdit[],
  gridCollectEdits: readonly GridCoinWeightEdit[],
  settings: GeneticFitSettings,
): LinesDraft {
  if (gridRefillEdits.length === 0 && gridCollectEdits.length === 0) {
    return baseDraft;
  }
  const gridEffects = baseDraft.gridEffects;
  if (!gridEffects)
    throw new Error("The candidate changes protected Grid Effects weights.");
  let nextRefill = gridEffects.refill;
  if (gridRefillEdits.length > 0) {
    const spec = settings.gridRefillWeights;
    if (!spec)
      throw new Error("The candidate changes protected refill weights.");
    const updates = new Map<string, number>();
    for (const edit of gridRefillEdits) {
      const bound = spec.bounds.find(
        (entry) => entry.symbolId === edit.symbolId,
      );
      if (
        !bound ||
        !Number.isInteger(edit.weight) ||
        edit.weight < bound.min ||
        edit.weight > bound.max ||
        updates.has(edit.symbolId)
      )
        throw new Error("The candidate changes a protected refill weight.");
      updates.set(edit.symbolId, edit.weight);
    }
    nextRefill = spec.baseline.map(
      ([id, weight]) => [id, updates.get(id) ?? weight] as [string, number],
    );
  }
  let nextActions = gridEffects.actions;
  if (gridCollectEdits.length > 0) {
    const specs = settings.gridCollectWeights ?? [];
    const byAction = new Map<string, Map<string, number>>();
    for (const edit of gridCollectEdits) {
      const spec = specs.find((entry) => entry.actionId === edit.actionId);
      const bound = spec?.bounds.find((entry) => entry.amount === edit.amount);
      let actionMap = byAction.get(edit.actionId);
      if (!actionMap) {
        actionMap = new Map();
        byAction.set(edit.actionId, actionMap);
      }
      if (
        !bound ||
        !Number.isInteger(edit.weight) ||
        edit.weight < bound.min ||
        edit.weight > bound.max ||
        actionMap.has(edit.amount)
      )
        throw new Error("The candidate changes a protected coin weight.");
      actionMap.set(edit.amount, edit.weight);
    }
    nextActions = gridEffects.actions.map((action) => {
      const updates = byAction.get(action.id);
      const spec = specs.find((entry) => entry.actionId === action.id);
      if (!updates || !spec || action.kind !== "collect") return action;
      return {
        ...action,
        values: spec.baseline.map(
          ([amount, weight]) =>
            [amount, updates.get(amount) ?? weight] as [string, number],
        ),
      };
    });
  }
  return {
    ...baseDraft,
    gridEffects: {
      ...gridEffects,
      ...(nextRefill !== undefined && { refill: nextRefill }),
      actions: nextActions,
    },
  };
}

export async function resolveGeneticCandidate(
  draft: LinesDraft,
  candidate: {
    readonly snapshotHash: string;
    readonly edits: GeneticCandidateEdits;
  },
  settings: GeneticFitSettings,
  options?: {
    readonly authoringJson?: (next: LinesDraft) => string;
  },
): Promise<LinesDraft> {
  const { edits, snapshotHash } = candidate;
  const activeWager = activeWagerMode(draft);
  const anteModeId =
    activeWager?.kind === "ante-bet" ? activeWager.id : undefined;

  let nextDraft: LinesDraft = draft;

  if (anteModeId !== undefined) {
    // On Ante Bet snapshots, base-level optimizer edits belong exclusively to
    // `modeOverrides[anteModeId]`, detaching any edited section from `"base"`
    // so Base (`1×`) and feature modes remain untouched.
    if (edits.awards.length > 0) {
      nextDraft = overrideSection(nextDraft, anteModeId, "paytable");
      nextDraft = editModeSection(nextDraft, anteModeId, "paytable", (mode) =>
        applyBaseAwardEdits(mode, edits.awards, settings),
      );
    }
    if (
      edits.counts.length > 0 ||
      edits.stripArrangements.length > 0 ||
      edits.baseWeights.length > 0
    ) {
      nextDraft = overrideSection(nextDraft, anteModeId, "reels");
      nextDraft = editModeSection(nextDraft, anteModeId, "reels", (mode) =>
        applyBaseReelsEdits(mode, edits, settings),
      );
    }
    const ruleAwardEdits = edits.ruleAwards ?? [];
    if (ruleAwardEdits.length > 0) {
      nextDraft = overrideSection(nextDraft, anteModeId, "winRules");
      nextDraft = editModeSection(nextDraft, anteModeId, "winRules", (mode) =>
        applyBaseRuleAwardEdits(mode, ruleAwardEdits, settings),
      );
    }
    const gridRefillEdits = edits.gridRefillWeights ?? [];
    const gridCollectEdits = edits.gridCollectWeights ?? [];
    if (gridRefillEdits.length > 0 || gridCollectEdits.length > 0) {
      nextDraft = overrideSection(nextDraft, anteModeId, "gridEffects");
      nextDraft = editModeSection(
        nextDraft,
        anteModeId,
        "gridEffects",
        (mode) =>
          applyBaseGridEffectsEdits(
            mode,
            gridRefillEdits,
            gridCollectEdits,
            settings,
          ),
      );
    }
  } else {
    // 1. Awards
    nextDraft = applyBaseAwardEdits(nextDraft, edits.awards, settings);

    // 2. Strips & base independent weights
    nextDraft = applyBaseReelsEdits(nextDraft, edits, settings);

    // 4. Non-line Win Rules awards
    nextDraft = applyBaseRuleAwardEdits(
      nextDraft,
      edits.ruleAwards ?? [],
      settings,
    );

    // 5. Grid Effects refill and Collect coin weights
    nextDraft = applyBaseGridEffectsEdits(
      nextDraft,
      edits.gridRefillWeights ?? [],
      edits.gridCollectWeights ?? [],
      settings,
    );
  }

  // 3. Free Spins independent feature weights
  const nextFeatureWeights = applyWeightEdits(
    featureIndependentWeights(nextDraft),
    edits.featureWeights,
    settings.featureWeights,
  );
  if (edits.featureWeights.length > 0 && nextFeatureWeights) {
    nextDraft = withFeatureIndependentWeights(nextDraft, nextFeatureWeights);
  }

  // 5b. Wager cost gene edit (Ante Bet / Buy Bonus)
  if (edits.wagerCost !== undefined) {
    const costBounds = settings.wagerCost;
    if (!activeWager || !costBounds || !nextDraft.wagerModes) {
      throw new Error("The candidate changes a protected wager mode cost.");
    }
    const amount = BigInt(edits.wagerCost);
    if (
      amount < baseWager ||
      amount > maxWagerCost ||
      amount < BigInt(costBounds.min) ||
      amount > BigInt(costBounds.max) ||
      amount % BigInt(costBounds.increment) !== 0n
    ) {
      throw new Error("The candidate changes a protected wager mode cost.");
    }
    nextDraft = {
      ...nextDraft,
      wagerModes: nextDraft.wagerModes.map((mode) =>
        mode.id === activeWager.id
          ? { ...mode, cost: amount.toString() }
          : mode,
      ),
    };
  }

  // 6. Free Spins rule genes
  const fsEdits = edits.freeSpinsRules;
  if (fsEdits) {
    const fs = nextDraft.freeSpins;
    const bounds = settings.freeSpinsRules;
    if (!fs || !bounds)
      throw new Error("The candidate changes protected Free Spins rules.");
    const check = (
      val: number | undefined,
      bound: { readonly min: number; readonly max: number } | undefined,
    ) => {
      if (val === undefined) return undefined;
      if (
        !bound ||
        !Number.isInteger(val) ||
        val < bound.min ||
        val > bound.max
      )
        throw new Error("The candidate changes a protected Free Spins rule.");
      return val;
    };
    const initialSpins = check(fsEdits.initialSpins, bounds.initialSpins);
    const retriggerSpins = check(fsEdits.retriggerSpins, bounds.retriggerSpins);
    const initialMultiplier = check(
      fsEdits.initialMultiplier,
      bounds.initialMultiplier,
    );
    const multiplierIncrement = check(
      fsEdits.multiplierIncrement,
      bounds.multiplierIncrement,
    );
    const nextFs = {
      ...fs,
      ...(initialSpins !== undefined && { initialSpins }),
      ...(retriggerSpins !== undefined && { retriggerSpins }),
      ...(initialMultiplier !== undefined && { initialMultiplier }),
      ...(multiplierIncrement !== undefined && { multiplierIncrement }),
    };
    nextDraft = { ...nextDraft, freeSpins: nextFs };
  }

  // 7. Per-mode feature edits keyed by modeId
  if (edits.modes) {
    for (const [modeId, modeEdits] of Object.entries(edits.modes)) {
      const modeAwards = modeEdits.awards ?? [];
      const modeCounts = modeEdits.counts ?? [];
      const modeWeights = modeEdits.weights ?? [];
      const modeArrangements = modeEdits.stripArrangements ?? [];
      const modeRefill = modeEdits.gridRefillWeights ?? [];
      const modeCoins = modeEdits.gridCoinWeights ?? [];
      const modeFsRules = modeEdits.freeSpinsRules;
      const modeHsRules = modeEdits.holdSpinRules;
      if (
        modeAwards.length === 0 &&
        modeCounts.length === 0 &&
        modeWeights.length === 0 &&
        modeArrangements.length === 0 &&
        modeRefill.length === 0 &&
        modeCoins.length === 0 &&
        !modeFsRules &&
        !modeHsRules
      ) {
        continue;
      }

      const modeSpec = settings.modeGenes?.[modeId];
      if (!modeSpec) {
        throw new Error("The candidate changes a protected feature mode.");
      }

      let nextOverride: ModeOverride | undefined =
        nextDraft.modeOverrides?.[modeId];
      let overrideDirty = false;

      // 7a. Overridden mode paytable awards
      if (modeAwards.length > 0) {
        if (!nextOverride?.paytable || !modeSpec.awards?.length) {
          throw new Error("The candidate changes a protected mode award.");
        }
        const updates = new Map<string, string>();
        for (const edit of modeAwards) {
          const key = payKey(edit);
          const bound = modeSpec.awards.find((entry) => payKey(entry) === key);
          const amount = BigInt(edit.amount);
          if (
            !bound ||
            amount < BigInt(bound.min) ||
            amount > BigInt(bound.max) ||
            amount % BigInt(bound.increment) !== 0n ||
            updates.has(key)
          ) {
            throw new Error("The candidate changes a protected mode award.");
          }
          updates.set(key, multiplier(amount));
        }
        const updatedAwards = nextOverride.paytable.awards.map((award) => {
          const nextAmt = updates.get(payKey(award));
          return nextAmt === undefined
            ? award
            : { ...award, multiplier: nextAmt };
        });
        const modeAmounts = new Map(
          updatedAwards.map((award) => [
            payKey(award),
            BigInt(awardUnits([award.multiplier], "exact")),
          ]),
        );
        for (const group of modeSpec.ties ?? []) {
          if (
            new Set(group.map((key) => modeAmounts.get(payKey(key)))).size !== 1
          ) {
            throw new Error(
              "The candidate changes a protected mode award tie.",
            );
          }
        }
        for (const [low, high] of modeSpec.awardOrder ?? []) {
          if (
            (modeAmounts.get(payKey(low)) ?? 0n) >
            (modeAmounts.get(payKey(high)) ?? 0n)
          ) {
            throw new Error("The candidate changes protected mode tier order.");
          }
        }
        nextOverride = {
          ...nextOverride,
          paytable: {
            ...nextOverride.paytable,
            awards: updatedAwards,
          },
        };
        overrideDirty = true;
      }

      // 7b. Overridden mode cyclic strips (reel counts + strip arrangements)
      if (modeCounts.length > 0 || modeArrangements.length > 0) {
        if (!nextOverride?.reels || nextOverride.reels.source !== "cyclic") {
          throw new Error("The candidate changes a protected mode reel strip.");
        }
        let modeView = resolveModeDraft(nextDraft, modeId).draft;
        if (modeCounts.length > 0) {
          modeView = {
            ...modeView,
            strips: rebuildStrips(modeView, modeCounts, {
              counts: [...(modeSpec.counts ?? [])],
              stopLocks: [...(modeSpec.stopLocks ?? [])],
            }),
          };
        }
        for (const arr of modeArrangements) {
          const spec = modeSpec.stripArrangements?.find(
            (entry) => entry.reel === arr.reel,
          );
          if (
            !spec ||
            arr.patch.length < spec.minLength ||
            arr.patch.length > spec.maxLength
          ) {
            throw new Error(
              "The candidate changes a protected mode reel arrangement.",
            );
          }
          modeView = applyStripPatch(modeView, arr.reel, arr.patch);
        }
        if (modeArrangements.length > 0) {
          decodeReelWeights(modeView.reelWeights, modeView);
          assertReelConstraints(modeView);
        }
        nextOverride = {
          ...nextOverride,
          reels: {
            ...nextOverride.reels,
            strips: modeView.strips,
          },
        };
        overrideDirty = true;
      }

      // 7c. Overridden mode independent cell weights
      if (modeWeights.length > 0) {
        if (
          !nextOverride?.reels ||
          nextOverride.reels.source !== "independent"
        ) {
          throw new Error(
            "The candidate changes a protected mode weight distribution.",
          );
        }
        const modeView = resolveModeDraft(nextDraft, modeId).draft;
        const nextModeWeights = applyWeightEdits(
          nextOverride.reels.cellWeights ?? cellWeightRows(modeView),
          modeWeights,
          modeSpec.weights,
        );
        if (nextModeWeights) {
          nextOverride = {
            ...nextOverride,
            reels: {
              ...nextOverride.reels,
              cellWeights: nextModeWeights,
            },
          };
          overrideDirty = true;
        }
      }

      // 7d. Overridden mode Grid Effects refill & Collect/Lock coin weights
      if (modeRefill.length > 0 || modeCoins.length > 0) {
        const modeGe = nextOverride?.gridEffects;
        if (!modeGe) {
          throw new Error(
            "The candidate changes protected mode Grid Effects weights.",
          );
        }
        let nextRefill = modeGe.refill;
        if (modeRefill.length > 0) {
          const spec = modeSpec.gridRefillWeights;
          if (!spec) {
            throw new Error(
              "The candidate changes protected mode refill weights.",
            );
          }
          const updates = new Map<string, number>();
          for (const edit of modeRefill) {
            const bound = spec.bounds.find(
              (entry) => entry.symbolId === edit.symbolId,
            );
            if (
              !bound ||
              !Number.isInteger(edit.weight) ||
              edit.weight < bound.min ||
              edit.weight > bound.max ||
              updates.has(edit.symbolId)
            ) {
              throw new Error(
                "The candidate changes a protected mode refill weight.",
              );
            }
            updates.set(edit.symbolId, edit.weight);
          }
          nextRefill = spec.baseline.map(
            ([id, weight]) =>
              [id, updates.get(id) ?? weight] as [string, number],
          );
        }
        let nextActions = modeGe.actions;
        if (modeCoins.length > 0) {
          const specs = modeSpec.gridCoinWeights ?? [];
          const byAction = new Map<string, Map<string, number>>();
          for (const edit of modeCoins) {
            const spec = specs.find(
              (entry) => entry.actionId === edit.actionId,
            );
            const bound = spec?.bounds.find(
              (entry) => entry.amount === edit.amount,
            );
            let actionMap = byAction.get(edit.actionId);
            if (!actionMap) {
              actionMap = new Map();
              byAction.set(edit.actionId, actionMap);
            }
            if (
              !bound ||
              !Number.isInteger(edit.weight) ||
              edit.weight < bound.min ||
              edit.weight > bound.max ||
              actionMap.has(edit.amount)
            ) {
              throw new Error(
                "The candidate changes a protected mode coin weight.",
              );
            }
            actionMap.set(edit.amount, edit.weight);
          }
          nextActions = modeGe.actions.map((action) => {
            const updates = byAction.get(action.id);
            const spec = specs.find((entry) => entry.actionId === action.id);
            if (
              !updates ||
              !spec ||
              (action.kind !== "collect" && action.kind !== "lock")
            ) {
              return action;
            }
            return {
              ...action,
              values: spec.baseline.map(
                ([amount, weight]) =>
                  [amount, updates.get(amount) ?? weight] as [string, number],
              ),
            };
          });
        }
        nextOverride = {
          ...nextOverride,
          gridEffects: {
            ...modeGe,
            ...(nextRefill !== undefined && { refill: nextRefill }),
            actions: nextActions,
          },
        };
        overrideDirty = true;
      }

      if (overrideDirty && nextOverride) {
        nextDraft = {
          ...nextDraft,
          modeOverrides: {
            ...(nextDraft.modeOverrides ?? {}),
            [modeId]: nextOverride,
          },
        };
      }

      // 7e. Per-mode Free Spins rules
      if (modeFsRules) {
        const fs = nextDraft.freeSpins;
        const bounds = modeSpec.freeSpinsRules;
        if (!fs || fs.modeId !== modeId || !bounds) {
          throw new Error("The candidate changes protected Free Spins rules.");
        }
        const check = (
          val: number | undefined,
          bound: { readonly min: number; readonly max: number } | undefined,
        ) => {
          if (val === undefined) return undefined;
          if (
            !bound ||
            !Number.isInteger(val) ||
            val < bound.min ||
            val > bound.max
          ) {
            throw new Error(
              "The candidate changes a protected Free Spins rule.",
            );
          }
          return val;
        };
        const initialSpins = check(
          modeFsRules.initialSpins,
          bounds.initialSpins,
        );
        const retriggerSpins = check(
          modeFsRules.retriggerSpins,
          bounds.retriggerSpins,
        );
        const initialMultiplier = check(
          modeFsRules.initialMultiplier,
          bounds.initialMultiplier,
        );
        const multiplierIncrement = check(
          modeFsRules.multiplierIncrement,
          bounds.multiplierIncrement,
        );
        nextDraft = {
          ...nextDraft,
          freeSpins: {
            ...fs,
            ...(initialSpins !== undefined && { initialSpins }),
            ...(retriggerSpins !== undefined && { retriggerSpins }),
            ...(initialMultiplier !== undefined && { initialMultiplier }),
            ...(multiplierIncrement !== undefined && { multiplierIncrement }),
          },
        };
      }

      // 7f. Per-mode Hold & Spin rules
      if (modeHsRules) {
        const hs = nextDraft.holdSpin;
        const bounds = modeSpec.holdSpinRules;
        if (!hs || hs.modeId !== modeId || !bounds) {
          throw new Error("The candidate changes protected Hold & Spin rules.");
        }
        const checkInt = (
          val: number | undefined,
          bound: { readonly min: number; readonly max: number } | undefined,
        ) => {
          if (val === undefined) return undefined;
          if (
            !bound ||
            !Number.isInteger(val) ||
            val < bound.min ||
            val > bound.max
          ) {
            throw new Error(
              "The candidate changes a protected Hold & Spin rule.",
            );
          }
          return val;
        };
        const initialSpins = checkInt(
          modeHsRules.initialSpins,
          bounds.initialSpins,
        );
        const initialMultiplier = checkInt(
          modeHsRules.initialMultiplier,
          bounds.initialMultiplier,
        );
        const multiplierIncrement = checkInt(
          modeHsRules.multiplierIncrement,
          bounds.multiplierIncrement,
        );
        let fullGridBonus: string | undefined;
        if (modeHsRules.fullGridBonus !== undefined) {
          const bound = bounds.fullGridBonus;
          const amount = BigInt(modeHsRules.fullGridBonus);
          if (
            !bound ||
            amount < BigInt(bound.min) ||
            amount > BigInt(bound.max) ||
            amount % BigInt(bound.increment) !== 0n
          ) {
            throw new Error(
              "The candidate changes a protected Hold & Spin full-grid bonus.",
            );
          }
          fullGridBonus = amount.toString();
        }
        nextDraft = {
          ...nextDraft,
          holdSpin: {
            ...hs,
            ...(initialSpins !== undefined && { initialSpins }),
            ...(fullGridBonus !== undefined && { fullGridBonus }),
            ...(initialMultiplier !== undefined && { initialMultiplier }),
            ...(multiplierIncrement !== undefined && { multiplierIncrement }),
          },
        };
      }
    }
  }

  const serializeAuthoring = options?.authoringJson ?? linesAuthoringJson;
  if (!options?.authoringJson) {
    decodeLinesDraft(nextDraft);
  }
  if (
    (await resolveLines(serializeAuthoring(nextDraft))).mathHash !==
    snapshotHash
  )
    throw new Error("The proposed snapshot could not be verified.");
  return nextDraft;
}

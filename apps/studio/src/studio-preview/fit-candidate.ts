import { awardUnits } from "../round-contract/resolution-exact";
import { resolveLines } from "../round-contract/resolution";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import {
  featureIndependentWeights,
  withFeatureIndependentWeights,
} from "./mode-overrides";
import { multiplier, payKey } from "./paytable-model";
import { assertReelConstraints, countStops } from "./reel-constraints";
import { cellWeightRows } from "./reel-source";
import { decodeReelWeights } from "./reel-weighting";
import type { FitSettings, GeneticFitSettings } from "./fit-settings";
import { applyStripPatch, variantDraft } from "./fit-variants";
import type { StripPatch } from "./fit-variants";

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
}

export async function fitIdentity(draft: LinesDraft) {
  const serialized = JSON.stringify(draft.targets, (_key, value: unknown) =>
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

  // 1. Awards
  const awardUpdates = new Map<string, string>();
  for (const edit of edits.awards) {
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
  const awards = draft.awards.map((award) => {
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

  // 2. Strips (reel counts + strip arrangements)
  let nextDraft: LinesDraft = {
    ...draft,
    awards,
    strips: rebuildStrips(draft, edits.counts, settings),
  };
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
    nextDraft = applyStripPatch(nextDraft, arr.reel, arr.patch);
  }
  if (edits.stripArrangements.length > 0) {
    decodeReelWeights(nextDraft.reelWeights, nextDraft);
    assertReelConstraints(nextDraft);
  }

  // 3. Base & Feature independent weights
  const nextBaseWeights = applyWeightEdits(
    cellWeightRows(nextDraft),
    edits.baseWeights,
    settings.baseWeights,
  );
  if (edits.baseWeights.length > 0 && nextBaseWeights) {
    nextDraft = { ...nextDraft, cellWeights: nextBaseWeights };
  }
  const nextFeatureWeights = applyWeightEdits(
    featureIndependentWeights(nextDraft),
    edits.featureWeights,
    settings.featureWeights,
  );
  if (edits.featureWeights.length > 0 && nextFeatureWeights) {
    nextDraft = withFeatureIndependentWeights(nextDraft, nextFeatureWeights);
  }

  // 4. Non-line Win Rules awards
  const ruleAwardEdits = edits.ruleAwards ?? [];
  if (ruleAwardEdits.length > 0) {
    const winRules = nextDraft.winRules;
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
    nextDraft = {
      ...nextDraft,
      winRules: {
        ...winRules,
        rules: nextRules,
      },
    };
  }

  // 5. Grid Effects refill and Collect coin weights
  const gridRefillEdits = edits.gridRefillWeights ?? [];
  const gridCollectEdits = edits.gridCollectWeights ?? [];
  if (gridRefillEdits.length > 0 || gridCollectEdits.length > 0) {
    const gridEffects = nextDraft.gridEffects;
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
    nextDraft = {
      ...nextDraft,
      gridEffects: {
        ...gridEffects,
        ...(nextRefill !== undefined && { refill: nextRefill }),
        actions: nextActions,
      },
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

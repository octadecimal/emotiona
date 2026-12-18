import { awardUnits } from "../round-contract/resolution-exact";
import type { resolveLinesMath } from "../round-contract/resolution";
import type { AllocationFraction } from "../targets/allocation-fraction";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { mixHitRate } from "../targets/live-mix";
import { activeLines, tiers } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import {
  featureIndependentWeights,
  inheritedFromBaseForDraft,
} from "./mode-overrides";
import {
  fitVariants,
  stripArrangementSpec,
  weightGeneSpec,
} from "./fit-variants";
import type { VariantScope } from "./fit-variants";
import type { FitWeights } from "./fit-ranking";
import { readPayCell } from "./paytable-model";
import { countStops, reelConstraints } from "./reel-constraints";
import { hasArrangementLimits } from "./reel-weighting";

export type FitScope =
  | { kind: "all"; awards: boolean; reels: boolean; reel?: number }
  | { kind: "paytable"; symbolId: string }
  | { kind: "reel"; reel: number }
  | VariantScope;

const units = (value: string) => BigInt(awardUnits([value], "exact"));
const maxUnits = (1n << 64n) - 1n;
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const budget = 64;
const maxSeconds = 20;
const parameterLimit = 32;

const fitSourceHelp =
  "In Reels, switch Draw source to Cyclic reel strips to use fitting.";
const fitWinRulesHelp =
  "Fitting requires classic line wins. In Win Rules, choose Restore classic line wins.";
export const fitArrangementHelp =
  "Use Clear arrangement limits in Reels to fit those counts.";

export function fitCountScope(draft: LinesDraft, scope: FitScope) {
  const included: number[] = [];
  const excluded: number[] = [];
  if (
    (scope.kind !== "all" && scope.kind !== "reel") ||
    (scope.kind === "all" && !scope.reels)
  )
    return { included, excluded };

  for (const reel of draft.strips.keys()) {
    if (scope.reel !== undefined && scope.reel !== reel) continue;
    const rows = draft.reelWeights?.find((entry) => entry.reel === reel)?.rows;
    (rows?.some(hasArrangementLimits) ? excluded : included).push(reel);
  }
  return { included, excluded };
}

function goal(value: AllocationFraction) {
  const numerator = value.numerator * 1_000_000n;
  return (numerator * 2n + value.denominator) / (2n * value.denominator);
}

type AwardKey = { symbolId: string; count: number };

function awardSettings(draft: LinesDraft, scope: FitScope) {
  const rows = new Map(
    draft.symbols.map((symbol) => [symbol.id, tiers.indexOf(symbol.tier)]),
  );
  const exemptScatterId = draft.freeSpins?.symbolId;
  const cells = draft.awards.map(({ symbolId, count, multiplier }) => {
    const key = { symbolId, count };
    const { rule, increment, policy } = readPayCell(draft, key);
    const amount = units(multiplier);
    const step = units(increment);
    const allowed =
      policy !== "Locked" &&
      ((scope.kind === "all" && scope.awards) ||
        (scope.kind === "paytable" && scope.symbolId === symbolId));
    return {
      key,
      amount,
      step,
      min: allowed ? (rule?.min ? units(rule.min) : step) : amount,
      max: allowed
        ? rule?.max
          ? units(rule.max)
          : max(amount, min(draft.targets.cap, maxUnits))
        : amount,
      independent: rule?.independent === true,
    };
  });
  const adjustable = (cell: (typeof cells)[number]) =>
    cell.min < cell.amount || cell.max > cell.amount;
  const order: [AwardKey, AwardKey][] = [];
  const pairs: [(typeof cells)[number], (typeof cells)[number]][] = [];
  const groups: (typeof cells)[] = [];
  for (const [index, cell] of cells.entries()) {
    const tied = cell.independent
      ? []
      : groups.filter((group) =>
          group.some(
            (peer) =>
              peer.amount === cell.amount &&
              (peer.key.symbolId === cell.key.symbolId ||
                peer.key.count === cell.key.count),
          ),
        );
    if (!cell.independent) {
      groups.push([cell, ...tied.flat()]);
      for (const group of tied) groups.splice(groups.indexOf(group), 1);
    }
    for (const peer of cells.slice(index + 1)) {
      if (
        cell.key.symbolId === peer.key.symbolId ||
        cell.key.count !== peer.key.count ||
        cell.key.symbolId === exemptScatterId ||
        peer.key.symbolId === exemptScatterId
      )
        continue;
      const a = rows.get(cell.key.symbolId) ?? 0;
      const b = rows.get(peer.key.symbolId) ?? 0;
      if (a !== b) pairs.push(a < b ? [cell, peer] : [peer, cell]);
    }
  }
  for (const group of groups) {
    if (group.some((cell) => !adjustable(cell))) {
      for (const cell of group) cell.min = cell.max = cell.amount;
    }
  }
  for (const [low, high] of pairs) {
    if (!adjustable(low) && !adjustable(high)) continue;
    if (low.amount > high.amount)
      throw new Error(
        "Correct paytable tier order before fitting these awards.",
      );
    if (!adjustable(low)) high.min = max(high.min, low.amount);
    else if (!adjustable(high)) low.max = min(low.max, high.amount);
    else order.push([low.key, high.key]);
  }
  const awards = cells.filter(adjustable).map((cell) => ({
    ...cell.key,
    min: cell.min.toString(),
    max: cell.max.toString(),
    increment: cell.step.toString(),
  }));
  const ties = groups
    .filter((group) => group.length > 1 && group.some(adjustable))
    .map((group) => group.map(({ key }) => key));
  return { awards, ties, awardOrder: order };
}

export function fitTargets(draft: LinesDraft) {
  const ledger = buildAllocationLedger(draft.targets);
  return { cap: ledger.cap, rtp: ledger.contribution, hit: mixHitRate(ledger) };
}

export function plannedExactPayouts(draft: LinesDraft) {
  const { zero, ranges } = buildAllocationLedger(draft.targets);
  const positive = ranges.flatMap(({ exacts }) =>
    exacts
      .filter(({ probability }) => probability.numerator > 0n)
      .map(({ payout }) => payout.toString()),
  );
  return zero.probability.numerator > 0n ? ["0", ...positive] : positive;
}

export function fitSettings(
  draft: LinesDraft,
  scope: FitScope,
  sampleSeed: number[],
) {
  const target = fitTargets(draft);
  const stopLocks = draft.lockedStops ?? [];
  const countLocks = (draft.reelConstraints ?? []).flatMap(({ reel, counts }) =>
    counts.map((lock) => ({ reel, ...lock })),
  );
  const variantScope =
    scope.kind === "arrangement" || scope.kind === "distribution"
      ? scope
      : undefined;
  const variants = variantScope && fitVariants(draft, variantScope, sampleSeed);
  if (variants?.kind === "strip") {
    const { reel } = variants;
    for (const { id, enabled, weight } of draft.symbols) {
      if (
        enabled &&
        weight.policy === "Locked" &&
        !countLocks.some((lock) => lock.reel === reel && lock.symbolId === id)
      )
        countLocks.push({
          reel,
          symbolId: id,
          count: countStops(draft.strips[reel] ?? [], id),
        });
    }
  }
  const requiredPayout = variantScope?.requiredPayout;
  if (requiredPayout && !plannedExactPayouts(draft).includes(requiredPayout))
    throw new Error("Choose an exact payout from the current planned mix.");
  const requiredPayouts = requiredPayout ? [requiredPayout] : [];
  const { included, excluded } = fitCountScope(draft, scope);
  const counts = draft.strips.flatMap((strip, reel) => {
    if (!included.includes(reel)) return [];
    const locks = stopLocks.filter((lock) => lock.reel === reel);
    const fixedCounts = reelConstraints(draft, reel).counts;
    const adjustable = draft.symbols.filter(
      ({ id, enabled, weight }) =>
        enabled &&
        weight.policy !== "Locked" &&
        !fixedCounts.some(({ symbolId }) => symbolId === id),
    );
    const movable = adjustable.reduce(
      (total, { id }) =>
        total +
        countStops(strip, id) -
        locks.filter(({ stop }) => strip[stop] === id).length,
      0,
    );
    if (!movable || adjustable.length < 2) return [];
    return adjustable.map(({ id: symbolId }) => {
      const min = locks.filter(({ stop }) => strip[stop] === symbolId).length;
      return { reel, symbolId, min, max: min + movable };
    });
  });
  const pay = awardSettings(draft, scope);
  if (
    pay.awards.length + counts.length > parameterLimit ||
    pay.awardOrder.length > 64
  )
    throw new Error(
      "Narrow the search to an award row or one reel to fit within the optimizer’s limits.",
    );
  if (!variants && !pay.awards.length && !counts.length)
    throw new Error(
      excluded.length
        ? `There are no adjustable awards or reel counts in this scope. ${fitArrangementHelp}`
        : "There are no adjustable awards or reel counts in this scope.",
    );
  return {
    iterations: budget,
    maxSeconds,
    samples: Math.min(
      128,
      Math.floor(16_384 / Math.max(1, activeLines(draft.lines).length)),
    ),
    sampleSeed,
    cap: target.cap.toString(),
    targetRtp: target.rtp === null ? null : goal(target.rtp).toString(),
    targetHitPpm: Number(goal(target.hit)),
    ...pay,
    counts,
    stopLocks,
    countLocks,
    ...(variants && { variants, constraints: { requiredPayouts } }),
  };
}

export type FitSettings = ReturnType<typeof fitSettings>;

// The optimizer accepts only cyclic strips with the classic v1 evaluator.
export function fitBlockReason(draft: LinesDraft, scope?: FitScope) {
  if (draft.maximumReturnPolicy)
    return "Fit requires the Hard stop maximum return policy.";
  if (scope?.kind === "distribution") {
    if (scope.feature)
      return !draft.freeSpins || !featureIndependentWeights(draft)
        ? "Enable Free Spins and override its source with cell weights in Features to fit a feature distribution."
        : undefined;
    if (draft.freeSpins || draft.holdSpin || draft.winRules)
      return "Base cell weights can be fitted with classic line wins. Use the separate Free Spins override to fit a feature distribution.";
    return draft.source !== "independent"
      ? "Choose Independent cell weights in Reels to fit the base distribution."
      : undefined;
  }
  if (draft.freeSpins)
    return "Optimization is unavailable with Free Spins. Use generation to evaluate settled rounds.";
  if (draft.holdSpin)
    return "Optimization is unavailable with Hold & Spin. Use Genetic optimization or generation to evaluate settled rounds.";
  if (draft.winRules !== undefined)
    return draft.source === "independent"
      ? `${fitWinRulesHelp} ${fitSourceHelp}`
      : fitWinRulesHelp;
  if (draft.source === "independent") return fitSourceHelp;
  return undefined;
}

export type GeneticPresetKey =
  "quick" | "standard" | "deep" | "until-target" | "custom";

export const DEFAULT_RTP_TOLERANCE_PPM = 2_000; // ±0.20pp
export const DEFAULT_HIT_TOLERANCE_PPM = 5_000; // ±0.50pp
export const DEFAULT_CONFIRM_ROUNDS = 256_000;
export const DEFAULT_UNTIL_TARGET_GENERATIONS = 5_000;
export const DEFAULT_UNTIL_TARGET_MAX_SECONDS = 900;

export interface TargetStopConfigInput {
  readonly rtpTolerancePpm?: number;
  readonly hitTolerancePpm?: number;
  readonly confirmRounds?: number;
}

export interface GeneticConfigInput {
  readonly preset: GeneticPresetKey;
  readonly generations: number;
  readonly populationSize: number;
  readonly trainingRounds: number;
  readonly holdoutRounds: number;
  readonly holdoutTopK: number;
  readonly maxSeconds?: number;
  readonly elitismCount?: number;
  readonly tournamentSize?: number;
  readonly crossoverRatePpm?: number;
  readonly mutationRatePpm?: number;
  readonly targetStop?: TargetStopConfigInput;
}

export const geneticPresets: Readonly<
  Record<Exclude<GeneticPresetKey, "custom">, GeneticConfigInput>
> = {
  quick: {
    preset: "quick",
    generations: 16,
    populationSize: 16,
    trainingRounds: 256,
    holdoutRounds: 8_192,
    holdoutTopK: 8,
  },
  standard: {
    preset: "standard",
    generations: 24,
    populationSize: 24,
    trainingRounds: 512,
    holdoutRounds: 16_384,
    holdoutTopK: 8,
  },
  deep: {
    preset: "deep",
    generations: 40,
    populationSize: 32,
    trainingRounds: 1_024,
    holdoutRounds: 16_384,
    holdoutTopK: 8,
  },
  "until-target": {
    preset: "until-target",
    generations: DEFAULT_UNTIL_TARGET_GENERATIONS,
    populationSize: 24,
    trainingRounds: 512,
    holdoutRounds: 16_384,
    holdoutTopK: 8,
    maxSeconds: DEFAULT_UNTIL_TARGET_MAX_SECONDS,
    targetStop: {
      rtpTolerancePpm: DEFAULT_RTP_TOLERANCE_PPM,
      hitTolerancePpm: DEFAULT_HIT_TOLERANCE_PPM,
      confirmRounds: DEFAULT_CONFIRM_ROUNDS,
    },
  },
};

export function scopeCanChangeHitRate(
  draft: LinesDraft,
  scope: GeneticScope,
): boolean {
  const support = geneticGeneSupport(draft);
  return (
    (scope.reelCounts && support.reelCounts) ||
    (scope.baseWeights && support.baseWeights) ||
    (scope.featureWeights && support.featureWeights) ||
    (scope.stripArrangement && support.stripArrangement) ||
    (Boolean(scope.gridRefillWeights) && support.gridRefillWeights) ||
    (Boolean(scope.freeSpinsRules) && support.freeSpinsRules)
  );
}

export function defaultTargetStopFor(
  draft: LinesDraft,
  scope: GeneticScope,
  priority: FitWeights,
): TargetStopConfigInput {
  const target = fitTargets(draft);
  const canMoveHit = scopeCanChangeHitRate(draft, scope);
  const enableRtp = target.rtp !== null && priority.rtp > 0;
  const enableHit = priority.hit > 0 && canMoveHit;
  if (!enableRtp && !enableHit) {
    return target.rtp !== null
      ? {
          rtpTolerancePpm: DEFAULT_RTP_TOLERANCE_PPM,
          confirmRounds: DEFAULT_CONFIRM_ROUNDS,
        }
      : {
          hitTolerancePpm: DEFAULT_HIT_TOLERANCE_PPM,
          confirmRounds: DEFAULT_CONFIRM_ROUNDS,
        };
  }
  return {
    ...(enableRtp && { rtpTolerancePpm: DEFAULT_RTP_TOLERANCE_PPM }),
    ...(enableHit && { hitTolerancePpm: DEFAULT_HIT_TOLERANCE_PPM }),
    confirmRounds: DEFAULT_CONFIRM_ROUNDS,
  };
}

export interface ModeInheritanceFlags {
  readonly source?: boolean;
  readonly awards?: boolean;
  readonly lines?: boolean;
  readonly winRules?: boolean;
  readonly gridEffects?: boolean;
}

export function gridEffectsUsesRefill(
  gridEffects:
    | {
        readonly repeat: string;
        readonly refill?: readonly (readonly [string, number])[];
        readonly actions: readonly { readonly kind: string }[];
      }
    | undefined
    | null,
): boolean {
  if (!gridEffects) return false;
  const needsRefill =
    gridEffects.repeat !== "none" ||
    gridEffects.actions.some(
      (action) => action.kind === "mystery" || action.kind === "refill",
    );
  return (
    needsRefill &&
    gridEffects.refill !== undefined &&
    gridEffects.refill.length > 0
  );
}

export interface GeneticGeneSupport {
  readonly awards: boolean;
  readonly reelCounts: boolean;
  readonly baseWeights: boolean;
  readonly featureWeights: boolean;
  readonly stripArrangement: boolean;
  readonly ruleAwards: boolean;
  readonly gridRefillWeights: boolean;
  readonly gridCollectWeights: boolean;
  readonly freeSpinsRules: boolean;
  readonly blockedReason?: string;
  readonly winRulesNonLineDisclosure: boolean;
  readonly gridEffectsDisclosure: boolean;
}

export function geneticGeneSupport(draft: LinesDraft): GeneticGeneSupport {
  const isIndependent = draft.source === "independent";
  const hasFeatureWeights = Boolean(
    draft.freeSpins && featureIndependentWeights(draft),
  );
  const hasLineRule =
    draft.winRules === undefined ||
    draft.winRules.rules.some((rule) => rule.kind === "line");
  const hasRuleAwards = Boolean(
    draft.winRules?.rules.some(
      (rule) => rule.kind !== "line" && rule.awards.length > 0,
    ),
  );
  const hasGridRefill = gridEffectsUsesRefill(draft.gridEffects);
  const hasGridCollect = Boolean(
    draft.gridEffects?.actions.some(
      (action) =>
        action.kind === "collect" &&
        action.values !== undefined &&
        action.values.length > 0,
    ),
  );
  return {
    awards: draft.awards.length > 0 && hasLineRule,
    reelCounts: !isIndependent,
    baseWeights: isIndependent,
    featureWeights: hasFeatureWeights,
    stripArrangement: !isIndependent,
    ruleAwards: hasRuleAwards,
    gridRefillWeights: hasGridRefill,
    gridCollectWeights: hasGridCollect,
    freeSpinsRules: draft.freeSpins !== undefined,
    winRulesNonLineDisclosure: false,
    gridEffectsDisclosure: false,
  };
}

function legacyFeatureHasIndependentWeights(canonicalMath: string): boolean {
  let parsed: unknown = JSON.parse(canonicalMath);
  if (
    Array.isArray(parsed) &&
    parsed[0] === "emotiona-maximum-return-math" &&
    parsed.length === 3
  ) {
    parsed = parsed[1];
  }
  if (
    Array.isArray(parsed) &&
    parsed[0] === "emotiona-free-spins-math" &&
    Array.isArray(parsed[3])
  ) {
    const source: unknown = parsed[3][7];
    return (
      typeof source === "object" &&
      source !== null &&
      !Array.isArray(source) &&
      "independentWeights" in source
    );
  }
  return false;
}

export function geneticGeneSupportForResolved(
  resolved: ReturnType<typeof resolveLinesMath>,
): GeneticGeneSupport {
  if (resolved.composed) {
    const { base, featureModes, features } = resolved.composed;
    const isIndependent = base.independentWeights !== undefined;
    const firstAdditive = features.find(
      (feat) => feat.behavior.kind === "additive",
    );
    const firstAdditiveMode = firstAdditive
      ? featureModes.find((mode) => mode.modeId === firstAdditive.modeId)
      : undefined;
    const hasLineRule = base.winRules.rules.some(
      (rule) => rule.kind === "line",
    );
    const hasRuleAwards = base.winRules.rules.some(
      (rule) => rule.kind !== "line" && rule.awards.length > 0,
    );
    const hasGridRefill = gridEffectsUsesRefill(base.gridEffects);
    const hasGridCollect = Boolean(
      base.gridEffects?.actions.some(
        (action) =>
          action.kind === "collect" &&
          action.values !== undefined &&
          action.values.length > 0,
      ),
    );
    return {
      awards: base.awards.length > 0 && hasLineRule,
      reelCounts: !isIndependent,
      baseWeights: isIndependent,
      featureWeights: firstAdditiveMode?.independentWeights !== undefined,
      stripArrangement: !isIndependent,
      ruleAwards: hasRuleAwards,
      gridRefillWeights: hasGridRefill,
      gridCollectWeights: hasGridCollect,
      freeSpinsRules: firstAdditive !== undefined,
      winRulesNonLineDisclosure: false,
      gridEffectsDisclosure: false,
    };
  }
  const isIndependent = resolved.definition.independentWeights !== undefined;
  const hasLineRule =
    resolved.winRules === undefined ||
    resolved.winRules.rules.some((rule) => rule.kind === "line");
  const hasRuleAwards = Boolean(
    resolved.winRules?.rules.some(
      (rule) => rule.kind !== "line" && rule.awards.length > 0,
    ),
  );
  const hasGridRefill = gridEffectsUsesRefill(resolved.gridEffects);
  const hasGridCollect = Boolean(
    resolved.gridEffects?.actions.some(
      (action) =>
        action.kind === "collect" &&
        action.values !== undefined &&
        action.values.length > 0,
    ),
  );
  return {
    awards: resolved.definition.awards.length > 0 && hasLineRule,
    reelCounts: !isIndependent,
    baseWeights: isIndependent,
    featureWeights:
      resolved.freeSpins !== undefined &&
      legacyFeatureHasIndependentWeights(resolved.canonicalMath),
    stripArrangement: !isIndependent,
    ruleAwards: hasRuleAwards,
    gridRefillWeights: hasGridRefill,
    gridCollectWeights: hasGridCollect,
    freeSpinsRules: resolved.freeSpins !== undefined,
    winRulesNonLineDisclosure: false,
    gridEffectsDisclosure: false,
  };
}

export interface GeneticScope {
  readonly awards: boolean;
  readonly reelCounts: boolean;
  readonly baseWeights: boolean;
  readonly featureWeights: boolean;
  readonly stripArrangement: boolean;
  readonly ruleAwards?: boolean;
  readonly gridRefillWeights?: boolean;
  readonly gridCollectWeights?: boolean;
  readonly freeSpinsRules?: boolean;
  readonly reel?: number;
  readonly paytableSymbolId?: string;
  readonly requiredPayout?: string;
}

export function defaultGeneticScope(draft: LinesDraft): GeneticScope {
  const support = geneticGeneSupport(draft);
  return {
    awards: support.awards,
    reelCounts: support.reelCounts,
    baseWeights: support.baseWeights,
    featureWeights: support.featureWeights,
    stripArrangement: false,
    ruleAwards: support.ruleAwards,
    gridRefillWeights: support.gridRefillWeights,
    gridCollectWeights: false,
    freeSpinsRules: false,
  };
}

export function geneticBlockReason(
  draft: LinesDraft,
  scope?: GeneticScope,
): string | undefined {
  const support = geneticGeneSupport(draft);
  if (support.blockedReason) return support.blockedReason;
  if (!scope) return undefined;
  const awardsEnabled =
    scope.awards &&
    support.awards &&
    (!scope.paytableSymbolId ||
      draft.awards.some((a) => a.symbolId === scope.paytableSymbolId));
  const anyEnabled =
    awardsEnabled ||
    (scope.reelCounts && support.reelCounts) ||
    (scope.baseWeights && support.baseWeights) ||
    (scope.featureWeights && support.featureWeights) ||
    (scope.stripArrangement && support.stripArrangement) ||
    (Boolean(scope.ruleAwards) && support.ruleAwards) ||
    (Boolean(scope.gridRefillWeights) && support.gridRefillWeights) ||
    (Boolean(scope.gridCollectWeights) && support.gridCollectWeights) ||
    (Boolean(scope.freeSpinsRules) && support.freeSpinsRules);
  if (!anyEnabled) {
    return "Select at least one supported parameter group to optimize.";
  }
  return undefined;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function buildRuleAwardBounds(draft: LinesDraft, cap: bigint) {
  const rules = draft.winRules?.rules ?? [];
  const defaultInc = BigInt(
    awardUnits([draft.paytable?.increment ?? "0.1"], "exact"),
  );
  const allowUncapped = draft.maximumReturnPolicy?.kind === "natural-limit";
  const result: {
    ruleId: string;
    count: number;
    min: string;
    max: string;
    increment: string;
  }[] = [];

  for (const rule of rules) {
    if (rule.kind === "line" || rule.awards.length === 0) continue;
    for (const award of rule.awards) {
      const current = BigInt(award.amount);
      if (current <= 0n) continue;
      let inc =
        defaultInc > 0n && current % defaultInc === 0n ? defaultInc : 0n;
      if (inc === 0n) {
        const g = gcdBigInt(current, 100_000n);
        inc = g > 0n ? g : current;
      }
      const rawMin = current / 4n;
      const flooredMin = rawMin - (rawMin % inc);
      const minBound = flooredMin >= inc ? flooredMin : inc;
      const clampedMin = minBound <= current ? minBound : current;
      const rawMax = current * 4n;
      const ceiledMax = min(
        maxUnits,
        rawMax % inc === 0n ? rawMax : rawMax + (inc - (rawMax % inc)),
      );
      const upperCap = min(maxUnits, allowUncapped ? max(ceiledMax, cap) : cap);
      const flooredCap = upperCap - (upperCap % inc);
      const maxCandidate = ceiledMax <= flooredCap ? ceiledMax : flooredCap;
      const maxBound = maxCandidate >= current ? maxCandidate : current;
      if (maxBound > clampedMin) {
        result.push({
          ruleId: rule.id,
          count: award.count,
          min: clampedMin.toString(),
          max: maxBound.toString(),
          increment: inc.toString(),
        });
      }
    }
  }
  return result;
}

function buildGridRefillWeightsSpec(draft: LinesDraft) {
  if (!gridEffectsUsesRefill(draft.gridEffects)) return undefined;
  const refill = draft.gridEffects?.refill;
  if (!refill || refill.length === 0) return undefined;
  const baseline = [...refill]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, weight]) => [id, weight] as const);
  const bounds: { symbolId: string; min: number; max: number }[] = [];
  for (const [symbolId, weight] of baseline) {
    const sym = draft.symbols.find((s) => s.id === symbolId);
    if (sym?.weight.policy === "Locked") continue;
    const min =
      sym?.weight.policy === "Bounded"
        ? Math.max(1, Math.min(weight, sym.weight.min))
        : 1;
    const max =
      sym?.weight.policy === "Bounded"
        ? Math.min(10_000, Math.max(weight, sym.weight.max))
        : Math.min(10_000, Math.max(60, weight * 3));
    if (min < max) bounds.push({ symbolId, min, max });
  }
  if (bounds.length === 0) return undefined;
  return { baseline, bounds };
}

function buildGridCollectWeightsSpecs(draft: LinesDraft) {
  const actions = draft.gridEffects?.actions ?? [];
  const specs: {
    actionId: string;
    baseline: readonly (readonly [string, number])[];
    bounds: readonly { amount: string; min: number; max: number }[];
  }[] = [];
  for (const action of actions) {
    if (action.kind !== "collect" || !action.values?.length) continue;
    const baseline = [...action.values]
      .sort(([a], [b]) => {
        const ba = BigInt(a);
        const bb = BigInt(b);
        return ba < bb ? -1 : ba > bb ? 1 : 0;
      })
      .map(([amount, weight]) => [amount, weight] as const);
    const bounds = baseline
      .map(([amount, weight]) => ({
        amount,
        min: 1,
        max: Math.min(10_000, Math.max(20, weight * 3)),
      }))
      .filter((b) => b.min < b.max);
    if (bounds.length > 0) {
      specs.push({ actionId: action.id, baseline, bounds });
    }
  }
  return specs;
}

function buildFreeSpinsRuleBounds(draft: LinesDraft) {
  const fs = draft.freeSpins;
  if (!fs) return undefined;
  return {
    initialSpins: {
      min: Math.max(
        1,
        Math.min(fs.initialSpins, Math.floor(fs.initialSpins / 2)),
      ),
      max: Math.min(
        4096,
        Math.max(fs.initialSpins, fs.initialSpins + 6, fs.initialSpins * 2),
      ),
    },
    retriggerSpins: {
      min: Math.max(
        1,
        Math.min(fs.retriggerSpins, Math.floor(fs.retriggerSpins / 2)),
      ),
      max: Math.min(
        4096,
        Math.max(
          fs.retriggerSpins,
          fs.retriggerSpins + 4,
          fs.retriggerSpins * 2,
        ),
      ),
    },
    initialMultiplier: {
      min: 1,
      max: Math.max(
        fs.initialMultiplier,
        Math.min(
          16,
          Math.max(fs.initialMultiplier + 3, fs.initialMultiplier * 2),
        ),
      ),
    },
    multiplierIncrement: {
      min: 0,
      max: Math.max(
        fs.multiplierIncrement,
        Math.min(
          8,
          Math.max(fs.multiplierIncrement + 2, fs.multiplierIncrement * 2),
        ),
      ),
    },
  };
}

const geneticMaxSeconds = 120;

export function fitGeneticSettings(
  draft: LinesDraft,
  scope: GeneticScope,
  config: GeneticConfigInput,
  priority: FitWeights,
  sampleSeed: number[],
  options?: {
    readonly inheritedFromBase?: Readonly<Record<string, ModeInheritanceFlags>>;
  },
) {
  const support = geneticGeneSupport(draft);
  if (support.blockedReason) throw new Error(support.blockedReason);
  const target = fitTargets(draft);
  const stopLocks =
    draft.source === "independent" ? [] : [...(draft.lockedStops ?? [])];
  const countLocks =
    draft.source === "independent"
      ? []
      : (draft.reelConstraints ?? []).flatMap(({ reel, counts }) =>
          counts.map((lock) => ({ reel, ...lock })),
        );

  const requiredPayout = scope.requiredPayout;
  if (requiredPayout && !plannedExactPayouts(draft).includes(requiredPayout))
    throw new Error("Choose an exact payout from the current planned mix.");
  const requiredPayouts = requiredPayout ? [requiredPayout] : [];

  // 1. Awards
  const awardScope: FitScope =
    scope.awards && support.awards
      ? scope.paytableSymbolId
        ? { kind: "paytable", symbolId: scope.paytableSymbolId }
        : { kind: "all", awards: true, reels: false }
      : { kind: "all", awards: false, reels: false };
  const pay = awardSettings(draft, awardScope);

  // 2. Strip arrangements (mutually exclusive with reelCounts on the same reel)
  const stripArrangements =
    scope.stripArrangement && support.stripArrangement
      ? (scope.reel !== undefined ? [scope.reel] : [0, 1, 2, 3, 4]).map(
          (reel) => {
            for (const { id, enabled, weight } of draft.symbols) {
              if (
                enabled &&
                weight.policy === "Locked" &&
                !countLocks.some(
                  (lock) => lock.reel === reel && lock.symbolId === id,
                )
              ) {
                countLocks.push({
                  reel,
                  symbolId: id,
                  count: countStops(draft.strips[reel] ?? [], id),
                });
              }
            }
            return stripArrangementSpec(draft, reel);
          },
        )
      : [];
  const arrangedReels = new Set(stripArrangements.map((entry) => entry.reel));

  // 3. Base cyclic reel counts (excluding reels with arrangement limits or StripArrangement)
  const countScope: FitScope =
    scope.reelCounts && support.reelCounts
      ? scope.reel !== undefined
        ? { kind: "reel", reel: scope.reel }
        : { kind: "all", awards: false, reels: true }
      : { kind: "all", awards: false, reels: false };
  const { included, excluded } = fitCountScope(draft, countScope);
  const counts = draft.strips.flatMap((strip, reel) => {
    if (!included.includes(reel) || arrangedReels.has(reel)) return [];
    const locks = stopLocks.filter((lock) => lock.reel === reel);
    const fixedCounts = reelConstraints(draft, reel).counts;
    const adjustable = draft.symbols.filter(
      ({ id, enabled, weight }) =>
        enabled &&
        weight.policy !== "Locked" &&
        !fixedCounts.some(({ symbolId }) => symbolId === id),
    );
    const movable = adjustable.reduce(
      (total, { id }) =>
        total +
        countStops(strip, id) -
        locks.filter(({ stop }) => strip[stop] === id).length,
      0,
    );
    if (!movable || adjustable.length < 2) return [];
    return adjustable.map(({ id: symbolId }) => {
      const minCount = locks.filter(
        ({ stop }) => strip[stop] === symbolId,
      ).length;
      return { reel, symbolId, min: minCount, max: minCount + movable };
    });
  });

  // 4. Base independent weights & Free Spins feature weights
  const baseWeights =
    scope.baseWeights && support.baseWeights
      ? weightGeneSpec(draft, false)
      : undefined;
  const featureWeights =
    scope.featureWeights && support.featureWeights
      ? weightGeneSpec(draft, true)
      : undefined;

  // 5. Non-line Win Rules awards, Grid Effects refill/collect weights, Free Spins rules
  const ruleAwards =
    scope.ruleAwards && support.ruleAwards
      ? buildRuleAwardBounds(draft, target.cap)
      : [];
  const gridRefillWeights =
    scope.gridRefillWeights && support.gridRefillWeights
      ? buildGridRefillWeightsSpec(draft)
      : undefined;
  const gridCollectWeights =
    scope.gridCollectWeights && support.gridCollectWeights
      ? buildGridCollectWeightsSpecs(draft)
      : [];
  const freeSpinsRules =
    scope.freeSpinsRules && support.freeSpinsRules
      ? buildFreeSpinsRuleBounds(draft)
      : undefined;

  const adjustableTotal =
    pay.awards.length +
    counts.length +
    (baseWeights?.bounds.length ?? 0) +
    (featureWeights?.bounds.length ?? 0) +
    stripArrangements.length +
    ruleAwards.length +
    (gridRefillWeights?.bounds.length ?? 0) +
    gridCollectWeights.reduce((sum, spec) => sum + spec.bounds.length, 0) +
    (freeSpinsRules ? 4 : 0);

  if (adjustableTotal === 0) {
    throw new Error(
      excluded.length
        ? `There are no adjustable parameters in this scope. ${fitArrangementHelp}`
        : "There are no adjustable parameters in this scope.",
    );
  }

  const targetStop = config.targetStop
    ? {
        ...(config.targetStop.rtpTolerancePpm !== undefined &&
          target.rtp !== null && {
            rtpTolerancePpm: config.targetStop.rtpTolerancePpm,
          }),
        ...(config.targetStop.hitTolerancePpm !== undefined && {
          hitTolerancePpm: config.targetStop.hitTolerancePpm,
        }),
        ...(config.targetStop.confirmRounds !== undefined && {
          confirmRounds: config.targetStop.confirmRounds,
        }),
      }
    : undefined;
  if (
    targetStop !== undefined &&
    targetStop.rtpTolerancePpm === undefined &&
    targetStop.hitTolerancePpm === undefined
  ) {
    throw new Error(
      "Enable at least one target tolerance (RTP or Hit rate) for Until target mode.",
    );
  }

  const inheritedFromBase:
    Readonly<Record<string, ModeInheritanceFlags>> | undefined =
    options?.inheritedFromBase &&
    Object.keys(options.inheritedFromBase).length > 0
      ? options.inheritedFromBase
      : inheritedFromBaseForDraft(draft);

  return {
    config: {
      preset: config.preset,
      generations: config.generations,
      populationSize: config.populationSize,
      trainingRounds: config.trainingRounds,
      holdoutRounds: config.holdoutRounds,
      holdoutTopK: config.holdoutTopK,
      ...(config.elitismCount !== undefined && {
        elitismCount: config.elitismCount,
      }),
      ...(config.tournamentSize !== undefined && {
        tournamentSize: config.tournamentSize,
      }),
      ...(config.crossoverRatePpm !== undefined && {
        crossoverRatePpm: config.crossoverRatePpm,
      }),
      ...(config.mutationRatePpm !== undefined && {
        mutationRatePpm: config.mutationRatePpm,
      }),
      ...(targetStop !== undefined && { targetStop }),
    },
    maxSeconds:
      config.maxSeconds ??
      (targetStop !== undefined
        ? DEFAULT_UNTIL_TARGET_MAX_SECONDS
        : geneticMaxSeconds),
    sampleSeed,
    cap: target.cap.toString(),
    targetRtp: target.rtp === null ? null : goal(target.rtp).toString(),
    targetHitPpm: Number(goal(target.hit)),
    priority: {
      rtp: priority.rtp,
      hit: priority.hit,
      edits: priority.edits,
      diversity: priority.diversity,
    },
    ...pay,
    counts,
    stopLocks,
    countLocks,
    ...(baseWeights && { baseWeights }),
    ...(featureWeights && { featureWeights }),
    stripArrangements,
    ...(ruleAwards.length > 0 && { ruleAwards }),
    ...(gridRefillWeights && { gridRefillWeights }),
    ...(gridCollectWeights.length > 0 && { gridCollectWeights }),
    ...(freeSpinsRules && { freeSpinsRules }),
    ...(draft.freeSpins && {
      mirrorFeatureSource:
        draft.modeOverrides?.[draft.freeSpins.modeId]?.reels === undefined,
    }),
    ...(inheritedFromBase && { inheritedFromBase }),
    constraints: {
      requiredPayouts,
    },
  };
}

export type GeneticFitSettings = ReturnType<typeof fitGeneticSettings>;

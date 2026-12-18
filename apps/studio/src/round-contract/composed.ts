import { amount, array, ensure, index, object } from "./wire";
import { activeCells, isActive } from "./topology";
import type { Layout } from "./topology";
import {
  canGridRemoveTriggerSymbol,
  checkGridCoinOverflow,
  gridCascadeLimit,
  hasFeatureScopedHold,
  hasLockActions,
} from "./grid-effects";
import type { GridEffectsConfigV8 } from "./grid-effects";

export const composedEvaluatorVersion = 8;
export const maxComposedBytes = 1024 * 1024;
export const maxComposedSteps = 16_384;
export const maxComposedReels = 8;
export const maxComposedRows = 8;
export const maxComposedCells = 64;
export const maxComposedFeatures = 8;
export const maxComposedLines = 1024;
export const maxComposedAwards = 128 * maxComposedReels;
export const composedMathTag = "emotiona-composed-math";

export interface GridDimensions {
  readonly reels: number;
  readonly rows: number;
}

export const defaultDimensions: GridDimensions = { reels: 5, rows: 3 };

export const holdScopes = ["spin", "feature"] as const;
export type HoldScope = (typeof holdScopes)[number];

export const triggerTimings = ["initial", "settled", "accumulated"] as const;
export type TriggerTiming = (typeof triggerTimings)[number];

export const stepOns = ["spin", "cascade"] as const;
export type StepOn = (typeof stepOns)[number];

const maxU32 = 0xffff_ffff;
const maxU64 = (1n << 64n) - 1n;

function id(input: unknown): string {
  ensure(
    typeof input === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(input),
    "Invalid composed feature ID.",
  );
  return input;
}

function choice<const T extends readonly string[]>(
  input: unknown,
  options: T,
  message: string,
): T[number] {
  const match = options.find((option) => option === input);
  ensure(match !== undefined, message);
  return match;
}

function bool(input: unknown, message: string): boolean {
  ensure(typeof input === "boolean", message);
  return input;
}

function u32(
  input: unknown,
  min: number,
  max: number,
  message: string,
): number {
  const value = index(input);
  ensure(value >= min && value <= max, message);
  return value;
}

function byId(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

export function readDimensions(input: unknown): GridDimensions {
  const wire = object(input, "reels rows");
  const reels = u32(wire.reels, 1, maxComposedReels, "invalid grid dimensions");
  const rows = u32(wire.rows, 1, maxComposedRows, "invalid grid dimensions");
  ensure(reels * rows <= maxComposedCells, "invalid grid dimensions");
  return { reels, rows };
}

export interface MultiplierConfig {
  readonly initial: number;
  readonly increment: number;
  readonly stepOn: StepOn;
  readonly resetPerSpin: boolean;
  readonly multiplyCoins: boolean;
}

export function readMultiplierConfig(input: unknown): MultiplierConfig {
  const wire = object(
    input,
    "initial increment stepOn resetPerSpin multiplyCoins",
  );
  const initial = u32(
    wire.initial,
    1,
    maxU32,
    "Invalid feature starting multiplier",
  );
  const increment = u32(
    wire.increment,
    0,
    maxU32,
    "Invalid feature multiplier increment",
  );
  const stepOn = choice(
    wire.stepOn,
    stepOns,
    "Invalid feature multiplier stepOn",
  );
  const resetPerSpin = bool(
    wire.resetPerSpin,
    "Invalid feature resetPerSpin flag",
  );
  const multiplyCoins = bool(
    wire.multiplyCoins,
    "Invalid feature multiplyCoins flag",
  );
  ensure(
    !(stepOn === "spin" && resetPerSpin),
    "Spin-stepped multipliers cannot reset per spin",
  );
  return { initial, increment, stepOn, resetPerSpin, multiplyCoins };
}

export function maxFeatureMultiplier(
  config: MultiplierConfig,
  cascadeLimit: number,
): number {
  const steps =
    config.stepOn === "cascade" && config.resetPerSpin
      ? BigInt(cascadeLimit)
      : BigInt(maxComposedSteps);
  const max = BigInt(config.initial) + BigInt(config.increment) * steps;
  ensure(
    max <= BigInt(maxU32),
    "Feature multiplier can exceed the counter limit",
  );
  return Number(max);
}

export function maxCoinMultiplier(
  config: MultiplierConfig,
  cascadeLimit: number,
): number {
  const maxFeature = maxFeatureMultiplier(config, cascadeLimit);
  return config.multiplyCoins ? maxFeature : 1;
}

export interface FeatureTrigger {
  readonly symbolId: string;
  readonly from: readonly string[];
  readonly entryThreshold: number;
  readonly timing: TriggerTiming;
}

export type FeatureBehavior =
  | {
      readonly kind: "additive";
      readonly initialSpins: number;
      readonly retriggerThreshold: number;
      readonly retriggerSpins: number;
      readonly multiplier: MultiplierConfig;
    }
  | {
      readonly kind: "reset";
      readonly initialSpins: number;
      readonly carryTriggerHolds: boolean;
      readonly fullGridBonus?: string;
      readonly multiplier: MultiplierConfig;
    };

export interface FeatureConfig {
  readonly modeId: string;
  readonly priority: number;
  readonly trigger: FeatureTrigger;
  readonly behavior: FeatureBehavior;
}

export function readFeatureConfig(input: unknown): FeatureConfig {
  const wire = object(input, "modeId priority trigger behavior");
  const modeId = id(wire.modeId);
  const priority = u32(wire.priority, 0, 65535, "Invalid feature priority");
  const triggerWire = object(
    wire.trigger,
    "symbolId from entryThreshold timing",
  );
  const from = array(triggerWire.from, id).sort(byId);
  ensure(
    new Set(from).size === from.length,
    "Duplicate feature trigger source mode",
  );
  const trigger: FeatureTrigger = {
    symbolId: id(triggerWire.symbolId),
    from,
    entryThreshold: u32(
      triggerWire.entryThreshold,
      1,
      maxComposedCells,
      "Invalid feature entry threshold",
    ),
    timing: choice(
      triggerWire.timing,
      triggerTimings,
      "Invalid feature trigger timing",
    ),
  };

  ensure(
    typeof wire.behavior === "object" &&
      wire.behavior !== null &&
      "kind" in wire.behavior,
    "Missing feature behavior kind",
  );
  let behavior: FeatureBehavior;
  if (wire.behavior.kind === "additive") {
    const bw = object(
      wire.behavior,
      "kind initialSpins retriggerThreshold retriggerSpins multiplier",
    );
    behavior = {
      kind: "additive",
      initialSpins: u32(
        bw.initialSpins,
        1,
        maxComposedSteps,
        "Invalid additive feature spin counts or retrigger threshold",
      ),
      retriggerThreshold: u32(
        bw.retriggerThreshold,
        1,
        maxComposedCells,
        "Invalid additive feature spin counts or retrigger threshold",
      ),
      retriggerSpins: u32(
        bw.retriggerSpins,
        1,
        maxComposedSteps,
        "Invalid additive feature spin counts or retrigger threshold",
      ),
      multiplier: readMultiplierConfig(bw.multiplier),
    };
  } else if (wire.behavior.kind === "reset") {
    const hasBonus =
      "fullGridBonus" in wire.behavior &&
      wire.behavior.fullGridBonus !== undefined;
    const bw = object(
      wire.behavior,
      hasBonus
        ? "kind initialSpins carryTriggerHolds fullGridBonus multiplier"
        : "kind initialSpins carryTriggerHolds multiplier",
    );
    const bonus = hasBonus ? amount(bw.fullGridBonus) : undefined;
    if (bonus !== undefined) {
      ensure(bonus > 0n, "Full-grid bonus must be positive");
    }
    behavior = {
      kind: "reset",
      initialSpins: u32(
        bw.initialSpins,
        1,
        maxComposedSteps,
        "Invalid Reset feature spin count",
      ),
      carryTriggerHolds: bool(
        bw.carryTriggerHolds,
        "Invalid carryTriggerHolds flag",
      ),
      ...(bonus !== undefined && { fullGridBonus: bonus.toString() }),
      multiplier: readMultiplierConfig(bw.multiplier),
    };
  } else {
    throw new Error("Unknown feature behavior kind");
  }

  return { modeId, priority, trigger, behavior };
}

export function sortFeatures(
  features: readonly FeatureConfig[],
): FeatureConfig[] {
  return [...features].sort(
    (a, b) => b.priority - a.priority || byId(a.modeId, b.modeId),
  );
}

export interface ComposedModeSummary {
  readonly modeId: string;
  readonly symbols: readonly string[];
  readonly gridEffects: GridEffectsConfigV8 | null;
}

export function validateComposedFeatures(
  features: readonly FeatureConfig[],
  base: ComposedModeSummary,
  featureModes: ReadonlyMap<string, ComposedModeSummary>,
  dimensions: GridDimensions,
  layout: Layout | undefined,
  validateFeatureWinRules: (modeId: string, maxMult: number) => void,
) {
  ensure(features.length <= maxComposedFeatures, "too many features");
  const activeCount = layout
    ? activeCells(layout).length
    : dimensions.reels * dimensions.rows;

  if (base.gridEffects) {
    ensure(
      !hasLockActions(base.gridEffects) &&
        !hasFeatureScopedHold(base.gridEffects),
      "Base mode cannot use feature-scoped holds or lock actions",
    );
    checkGridCoinOverflow(base.gridEffects, activeCount, 1);
  }

  const seenModes = new Set<string>();
  for (const feature of features) {
    ensure(
      feature.modeId !== base.modeId && !seenModes.has(feature.modeId),
      "Features require unique mode IDs distinct from the base mode",
    );
    seenModes.add(feature.modeId);
    ensure(
      feature.trigger.from.length === 1 &&
        feature.trigger.from[0] === base.modeId,
      "Features must trigger from the base mode in v8",
    );
    const mode = featureModes.get(feature.modeId);
    ensure(mode !== undefined, "Unknown feature mode reference");
    ensure(
      base.symbols.includes(feature.trigger.symbolId) &&
        mode.symbols.includes(feature.trigger.symbolId),
      "Feature trigger symbol must be enabled in both base and feature modes",
    );
    ensure(
      feature.trigger.entryThreshold >= 1 &&
        feature.trigger.entryThreshold <= activeCount,
      "Invalid feature entry threshold",
    );

    if (feature.trigger.timing === "settled" && base.gridEffects) {
      ensure(
        !canGridRemoveTriggerSymbol(
          base.gridEffects,
          feature.trigger.symbolId,
          layout,
        ),
        "Settled trigger timing conflicts with a base collect or remove action",
      );
    }

    const cascadeLimit = mode.gridEffects
      ? gridCascadeLimit(mode.gridEffects)
      : 0;
    const maxFeatMult = maxFeatureMultiplier(
      feature.behavior.multiplier,
      cascadeLimit,
    );
    const maxCoinMult = maxCoinMultiplier(
      feature.behavior.multiplier,
      cascadeLimit,
    );

    if (feature.behavior.kind === "additive") {
      ensure(
        feature.behavior.retriggerThreshold >= 1 &&
          feature.behavior.retriggerThreshold <= activeCount,
        "Invalid additive feature spin counts or retrigger threshold",
      );
      if (mode.gridEffects) {
        ensure(
          !hasLockActions(mode.gridEffects),
          "Lock actions are allowed only in Reset features",
        );
        if (feature.trigger.timing === "settled") {
          ensure(
            !canGridRemoveTriggerSymbol(
              mode.gridEffects,
              feature.trigger.symbolId,
              layout,
            ),
            "Settled retrigger timing conflicts with a feature collect or remove action",
          );
        }
      }
    } else {
      ensure(
        !(
          feature.behavior.carryTriggerHolds &&
          feature.trigger.timing === "accumulated"
        ),
        "carryTriggerHolds cannot use accumulated trigger timing",
      );
      if (feature.behavior.fullGridBonus !== undefined) {
        const scaled =
          BigInt(feature.behavior.fullGridBonus) * BigInt(maxCoinMult);
        ensure(scaled <= maxU64, "Full-grid bonus exceeds exact payout limit");
      }
      ensure(
        mode.gridEffects !== null,
        "Reset feature requires Grid Effects with a lock action",
      );
      const totalLocks = mode.gridEffects.actions.filter(
        (action) => action.kind === "lock",
      ).length;
      const triggerLocks = mode.gridEffects.actions.filter(
        (action) =>
          action.kind === "lock" &&
          action.select.kind === "symbol" &&
          action.select.id === feature.trigger.symbolId,
      ).length;
      ensure(
        totalLocks === 1 && triggerLocks === 1,
        "Reset feature requires exactly one lock action targeting its trigger symbol",
      );
    }

    validateFeatureWinRules(feature.modeId, maxFeatMult);
    if (mode.gridEffects) {
      checkGridCoinOverflow(mode.gridEffects, activeCount, maxCoinMult);
    }
  }

  ensure(
    featureModes.size === features.length,
    "Unused or missing feature mode definition",
  );
}

export function activePositions(
  dimensions: GridDimensions,
  layout: Layout | undefined,
): readonly (readonly [number, number])[] {
  const out: [number, number][] = [];
  for (let reel = 0; reel < dimensions.reels; reel++) {
    for (let row = 0; row < dimensions.rows; row++) {
      if (!layout || isActive(layout, [reel, row])) {
        out.push([reel, row]);
      }
    }
  }
  return out;
}

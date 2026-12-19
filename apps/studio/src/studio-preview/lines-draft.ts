import {
  baseWager,
  composedEvaluatorVersion,
  defaultDimensions,
  maxComposedAwards,
  maxComposedLines,
  maxComposedSteps,
  maxFeatureMultiplier,
  maxWagerCost,
  readDimensions,
  sortFeatures,
  stepOns,
  triggerTimings,
} from "../round-contract/composed";
import type {
  FeatureConfig,
  GridDimensions,
  StepOn,
  TriggerTiming,
  WagerMode,
} from "../round-contract/composed";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import {
  gridCascadeLimit,
  hasFeatureScopedHold,
  hasLockActions,
  readGridEffectsV8,
} from "../round-contract/grid-effects";
import type { GridEffectsConfigV8 } from "../round-contract/grid-effects";
import { independentEvaluatorVersion } from "../round-contract/independent";
import {
  readMaximumReturnPolicy,
  type MaximumReturnPolicy,
} from "../round-contract/maximum-return";
import { resolveLinesMath } from "../round-contract/resolution";
import { awardUnits } from "../round-contract/resolution-exact";
import {
  activeCells,
  byCell,
  fullLayoutFor,
  isActive,
  isFullLayout,
  readLayout,
  topologyEvaluatorVersion,
  topologyKinds,
  usesTopology,
} from "../round-contract/topology";
import type { Cell, Layout } from "../round-contract/topology";
import {
  classicWinRules,
  readWinRulesV8,
  winRulesVersion,
} from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import type { LinesAllocationInput } from "../targets/lines-allocation";
import { decodeMix } from "../targets/live-mix-draft";
import type { TargetDraft } from "../targets/live-mix-display";
import {
  draftDimensions,
  draftReelHeights,
  isDefaultDimensions,
} from "./grid-dimensions";
import {
  cellWeightRowsForSymbols,
  linesMode,
  modeOverrideSections,
  resolveModeDraft,
  revertAllSections,
} from "./mode-overrides";
import type {
  ModeOverride,
  ModeOverrideSection,
  ModePaytableOverride,
  ModeReelsOverride,
  ModeWinRules,
} from "./mode-overrides";
import { decodePaytable, remapPayRules } from "./paytable-model";
import type { PaytableSettings } from "./paytable-model";
import {
  assertSymbolRemapCounts,
  decodeReelConstraints,
} from "./reel-constraints";
import type { ReelConstraints } from "./reel-constraints";
import {
  cellWeightRows,
  decodeCellWeights,
  decodeReelSource,
} from "./reel-source";
import type { CellWeights, ReelSource } from "./reel-source";
import { decodeReelWeights, stripSatisfiesReelWeight } from "./reel-weighting";
import type { ReelWeight, ReelWeighting } from "./reel-weighting";
import { decodeSymbolArtwork, decodeThemeKit } from "./theme-kit";
import type { SymbolArtworkRef, VisualThemeKit } from "./theme-kit";
import { activeWagerMode, cleanupOrphanedWagerModes } from "./wager-modes";
import type {
  DraftAnteBetMode,
  DraftBuyBonusMode,
  DraftWagerMode,
} from "./wager-modes";

export { maxComposedLines } from "../round-contract/composed";
export type { GridDimensions } from "../round-contract/composed";
export {
  draftActiveCellCount,
  draftDimensions,
  draftLayout,
  draftReelHeights,
  isDefaultDimensions,
  reelHeightFor,
  sameDimensions,
} from "./grid-dimensions";
export { linesMode } from "./mode-overrides";
export type {
  ModeOverride,
  ModeOverrideSection,
  ModePaytableOverride,
  ModeReelsOverride,
  ModeWinRules,
} from "./mode-overrides";

export const tiers = ["Low", "Medium", "High", "Premium"] as const;
export const fitPolicies = ["Auto", "Locked", "Bounded", "Preferred"] as const;

type FitPolicy = (typeof fitPolicies)[number];
type Tier = (typeof tiers)[number];

export interface SymbolSetting {
  readonly value: number;
  readonly policy: FitPolicy;
  readonly min: number;
  readonly max: number;
}

export interface LinesSymbol {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly tier: Tier;
  readonly groups: readonly string[];
  readonly enabled: boolean;
  readonly weight: SymbolSetting;
  readonly clustering: SymbolSetting;
  /** Presentation only: never part of the authored math. */
  readonly artwork?: SymbolArtworkRef;
}

export interface LinesAward {
  readonly symbolId: string;
  readonly count: number;
  readonly multiplier: string;
}

export interface DraftLine {
  readonly id: string;
  readonly rows: readonly number[];
  readonly enabled?: boolean;
}

export const possibleLines = 3 ** 5;
export const maxDraftLines = 2 * possibleLines;

export function activeLines(lines: readonly DraftLine[]) {
  return lines.filter(({ enabled }) => enabled !== false);
}

export const holdSpinModeId = "hold-spin";

export interface DraftFreeSpinsConfig extends FreeSpinsConfig {
  readonly priority?: number;
  readonly timing?: TriggerTiming;
  readonly stepOn?: StepOn;
  readonly resetPerSpin?: boolean;
  readonly multiplyCoins?: boolean;
}

export interface DraftHoldSpinConfig {
  readonly modeId: string;
  readonly priority: number;
  readonly symbolId: string;
  readonly entryThreshold: number;
  readonly timing?: TriggerTiming;
  readonly initialSpins: number;
  readonly carryTriggerHolds: boolean;
  readonly fullGridBonus?: string;
  readonly initialMultiplier: number;
  readonly multiplierIncrement: number;
  readonly stepOn?: StepOn;
  readonly resetPerSpin?: boolean;
  readonly multiplyCoins?: boolean;
}

export function defaultHoldSpinGridEffects(
  triggerSymbolId: string,
): GridEffectsConfigV8 {
  return {
    repeat: "none",
    limit: 0,
    actions: [
      {
        id: "lock-coins",
        kind: "lock",
        select: { kind: "symbol", id: triggerSymbolId },
        values: [
          ["1000000", 3],
          ["2000000", 2],
          ["5000000", 1],
        ],
        scope: "feature",
      },
    ],
  };
}

export interface LinesDraft extends TargetDraft {
  readonly dimensions?: GridDimensions;
  readonly maximumReturnPolicy?: MaximumReturnPolicy;
  readonly symbols: readonly LinesSymbol[];
  readonly reelConstraints?: readonly ReelConstraints[];
  readonly strips: readonly (readonly string[])[];
  readonly lines: readonly DraftLine[];
  readonly awards: readonly LinesAward[];
  readonly paytable?: PaytableSettings;
  readonly winRules?: WinRules;
  readonly freeSpins?: DraftFreeSpinsConfig;
  readonly autoFreeSpinsWinRules?: true;
  readonly holdSpin?: DraftHoldSpinConfig;
  readonly autoHoldSpinWinRules?: true;
  readonly gridEffects?: GridEffectsConfigV8;
  readonly autoGridEffectsWinRules?: true;
  readonly lockedStops?: readonly ReelStop[];
  readonly source?: ReelSource;
  readonly cellWeights?: CellWeights;
  readonly reelWeights?: readonly ReelWeighting[];
  readonly modeOverrides?: Readonly<Record<string, ModeOverride>>;
  readonly wagerModes?: readonly DraftWagerMode[];
  readonly activeWagerModeId?: string;
  readonly wagerTargets?: Readonly<Record<string, LinesAllocationInput>>;
  /** Presentation only: never part of the authored math. */
  readonly themeKit?: VisualThemeKit;
}

export function withoutFreeSpins(draft: LinesDraft): LinesDraft {
  const modeId = draft.freeSpins?.modeId ?? "free-spins";
  const cleaned = revertAllSections(draft, modeId);
  const next = { ...cleaned };
  if (next.autoFreeSpinsWinRules) {
    if (next.holdSpin) {
      next.autoHoldSpinWinRules = true;
    } else if (next.gridEffects) {
      next.autoGridEffectsWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoFreeSpinsWinRules;
  delete next.freeSpins;
  return cleanupOrphanedWagerModes(next);
}

export function withoutHoldSpin(draft: LinesDraft): LinesDraft {
  const modeId = draft.holdSpin?.modeId ?? holdSpinModeId;
  const cleaned = revertAllSections(draft, modeId);
  const next = { ...cleaned };
  if (next.autoHoldSpinWinRules) {
    if (next.freeSpins) {
      next.autoFreeSpinsWinRules = true;
    } else if (next.gridEffects) {
      next.autoGridEffectsWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoHoldSpinWinRules;
  delete next.holdSpin;
  if (next.freeSpins?.priority !== undefined) {
    const nextFreeSpins = { ...next.freeSpins };
    delete nextFreeSpins.priority;
    next.freeSpins = nextFreeSpins;
  }
  return cleanupOrphanedWagerModes(next);
}

export function withoutGridEffects(draft: LinesDraft): LinesDraft {
  const next = { ...draft };
  if (next.autoGridEffectsWinRules) {
    if (next.freeSpins) {
      next.autoFreeSpinsWinRules = true;
    } else if (next.holdSpin) {
      next.autoHoldSpinWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoGridEffectsWinRules;
  delete next.gridEffects;
  return next;
}

export interface ReelStop {
  readonly reel: number;
  readonly stop: number;
}

export const weightRange = { min: 1, max: 60 };
export const clusteringRange = { min: 0, max: 100 };

function record(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error("Expected a Lines draft object.");
  return input as Record<string, unknown>;
}

function text(input: unknown, max: number) {
  if (typeof input !== "string" || !input.trim() || input.length > max)
    throw new Error(`Enter text between 1 and ${max} characters.`);
  return input.trim();
}

function integer(input: unknown, min: number, max: number) {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < min ||
    input > max
  )
    throw new Error(`Enter a whole number from ${min} to ${max}.`);
  return input;
}

function list<T>(input: unknown, max: number, read: (item: unknown) => T): T[] {
  if (!Array.isArray(input) || input.length > max)
    throw new Error(`Expected a list with at most ${max} entries.`);
  return Array.from(input, read);
}

function choice<T extends string>(input: unknown, options: readonly T[]): T {
  const match = options.find((option) => option === input);
  if (!match) throw new Error("Select a supported option.");
  return match;
}

function withModeSectionError<T>(
  modeId: string,
  section: ModeOverrideSection,
  fn: () => T,
): T {
  try {
    return fn();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid mode override.";
    const prefix = `[${modeId} · ${section}] `;
    throw new Error(
      message.startsWith(prefix) ? message : `${prefix}${message}`,
      { cause: error },
    );
  }
}

function symbolSetting(
  input: unknown,
  range: typeof weightRange,
): SymbolSetting {
  const wire = record(input);
  const policy = choice(wire.policy, fitPolicies);
  const value = integer(wire.value, range.min, range.max);
  const min = integer(wire.min, range.min, range.max);
  const max = integer(wire.max, range.min, range.max);
  if (min > max || (policy === "Bounded" && (value < min || value > max)))
    throw new Error("The value must be within its fit bounds.");
  return { policy, value, min, max };
}

export function decodeSymbol(input: unknown): LinesSymbol {
  const wire = record(input);
  const id = text(wire.id, 64);
  if (!/^[A-Za-z0-9_.-]+$/u.test(id)) throw new Error("Invalid symbol ID.");
  const color = text(wire.color, 7);
  if (!/^#[0-9a-f]{6}$/iu.test(color)) throw new Error("Invalid symbol color.");
  if (typeof wire.enabled !== "boolean")
    throw new Error("Invalid enabled state.");
  return {
    id,
    name: text(wire.name, 48),
    icon: text(wire.icon, 12),
    color,
    tier: choice(wire.tier, tiers),
    groups: [...new Set(list(wire.groups, 16, (name) => text(name, 32)))],
    enabled: wire.enabled,
    weight: symbolSetting(wire.weight, weightRange),
    clustering: symbolSetting(wire.clustering, clusteringRange),
    ...(wire.artwork !== undefined && {
      artwork: decodeSymbolArtwork(wire.artwork),
    }),
  };
}

function extractRawLayout(raw: unknown): unknown {
  if (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "layout" in raw &&
    raw.layout !== undefined
  ) {
    return raw.layout;
  }
  return undefined;
}

function isRawFullLayout(
  rawLayout: unknown,
  dimensions: GridDimensions,
): boolean {
  if (
    typeof rawLayout !== "object" ||
    rawLayout === null ||
    Array.isArray(rawLayout)
  ) {
    return false;
  }
  const keys = Object.keys(rawLayout);
  if (
    keys.length !== 2 ||
    !("heights" in rawLayout) ||
    !("inactive" in rawLayout)
  ) {
    return false;
  }
  const { heights, inactive } = rawLayout;
  return (
    Array.isArray(heights) &&
    heights.length === dimensions.reels &&
    heights.every((height) => height === dimensions.rows) &&
    Array.isArray(inactive) &&
    inactive.length === 0
  );
}

function hasTopologyRuleKinds(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return false;
  }
  const rules: unknown = (raw as Record<string, unknown>).rules;
  if (!Array.isArray(rules)) return false;
  return rules.some((rule: unknown) => {
    if (typeof rule !== "object" || rule === null || !("kind" in rule)) {
      return false;
    }
    const kind: unknown = (rule as Record<string, unknown>).kind;
    return (
      typeof kind === "string" &&
      (topologyKinds as readonly string[]).includes(kind)
    );
  });
}

function splitWinRulesLayout(
  raw: unknown,
  dimensions?: GridDimensions,
): {
  readonly layout: unknown;
  readonly winRules: unknown;
} {
  if (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "layout" in raw &&
    raw.layout !== undefined
  ) {
    const { layout, ...rest } = raw as Record<string, unknown>;
    if (dimensions !== undefined && isRawFullLayout(layout, dimensions)) {
      return { layout: undefined, winRules: rest };
    }
    return { layout, winRules: rest };
  }
  return { layout: undefined, winRules: raw };
}

const allowedDraftFreeSpinsKeys = new Set([
  "modeId",
  "priority",
  "symbolId",
  "entryThreshold",
  "retriggerThreshold",
  "initialSpins",
  "retriggerSpins",
  "initialMultiplier",
  "multiplierIncrement",
  "timing",
  "stepOn",
  "resetPerSpin",
  "multiplyCoins",
]);

const allowedDraftHoldSpinKeys = new Set([
  "modeId",
  "priority",
  "symbolId",
  "entryThreshold",
  "timing",
  "initialSpins",
  "carryTriggerHolds",
  "fullGridBonus",
  "initialMultiplier",
  "multiplierIncrement",
  "stepOn",
  "resetPerSpin",
  "multiplyCoins",
]);

const maxU32 = 0xffff_ffff;
const maxU64 = (1n << 64n) - 1n;

function decodeDraftFreeSpins(
  input: unknown,
  maxThreshold: number,
): DraftFreeSpinsConfig {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedDraftFreeSpinsKeys.has(key)) {
      throw new Error(`Unsupported Free Spins setting “${key}”.`);
    }
  }
  const modeId = text(wire.modeId, 64);
  if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(modeId)) {
    throw new Error("Invalid Free Spins mode ID.");
  }
  const symbolId = text(wire.symbolId, 64);
  if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(symbolId)) {
    throw new Error("Invalid Free Spins ID.");
  }
  const entryThreshold = integer(wire.entryThreshold, 1, maxThreshold);
  const retriggerThreshold = integer(wire.retriggerThreshold, 1, maxThreshold);
  const initialSpins = integer(wire.initialSpins, 1, maxComposedSteps);
  const retriggerSpins = integer(wire.retriggerSpins, 1, maxComposedSteps);
  const initialMultiplier = integer(wire.initialMultiplier, 1, maxU32);
  const multiplierIncrement = integer(wire.multiplierIncrement, 0, maxU32);
  const priority =
    wire.priority === undefined ? undefined : integer(wire.priority, 0, 65_535);
  const timing =
    wire.timing === undefined ? undefined : choice(wire.timing, triggerTimings);
  const stepOn =
    wire.stepOn === undefined ? undefined : choice(wire.stepOn, stepOns);
  if (
    wire.resetPerSpin !== undefined &&
    typeof wire.resetPerSpin !== "boolean"
  ) {
    throw new Error("Invalid Free Spins reset-per-spin flag.");
  }
  if (
    wire.multiplyCoins !== undefined &&
    typeof wire.multiplyCoins !== "boolean"
  ) {
    throw new Error("Invalid Free Spins coin-multiplier flag.");
  }
  const effectiveStepOn = stepOn ?? "spin";
  const resetPerSpin = wire.resetPerSpin === true;
  if (effectiveStepOn === "spin" && resetPerSpin) {
    throw new Error("Spin-stepped multipliers cannot reset per spin.");
  }
  maxFeatureMultiplier(
    {
      initial: initialMultiplier,
      increment: multiplierIncrement,
      stepOn: effectiveStepOn,
      resetPerSpin,
      multiplyCoins: wire.multiplyCoins === true,
    },
    0,
  );
  return {
    modeId,
    symbolId,
    entryThreshold,
    retriggerThreshold,
    initialSpins,
    retriggerSpins,
    initialMultiplier,
    multiplierIncrement,
    ...(priority !== undefined && { priority }),
    ...(timing !== undefined && timing !== "initial" && { timing }),
    ...(stepOn !== undefined && stepOn !== "spin" && { stepOn }),
    ...(resetPerSpin && { resetPerSpin: true }),
    ...(wire.multiplyCoins === true && { multiplyCoins: true }),
  };
}

function decodeDraftHoldSpin(
  input: unknown,
  maxThreshold: number,
): DraftHoldSpinConfig {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedDraftHoldSpinKeys.has(key)) {
      throw new Error(`Unsupported Hold & Spin setting “${key}”.`);
    }
  }
  const modeId = text(wire.modeId, 64);
  if (modeId !== holdSpinModeId) {
    throw new Error("Invalid Hold & Spin mode ID.");
  }
  const priority =
    wire.priority === undefined ? 50 : integer(wire.priority, 0, 65_535);
  const symbolId = text(wire.symbolId, 64);
  if (!/^[A-Za-z0-9_.-]+$/u.test(symbolId)) {
    throw new Error("Invalid Hold & Spin trigger symbol ID.");
  }
  const entryThreshold = integer(wire.entryThreshold, 1, maxThreshold);
  const timing =
    wire.timing === undefined ? undefined : choice(wire.timing, triggerTimings);
  const initialSpins = integer(wire.initialSpins, 1, maxComposedSteps);
  if (typeof wire.carryTriggerHolds !== "boolean") {
    throw new Error("Invalid Hold & Spin carry-trigger-holds flag.");
  }
  const carryTriggerHolds = wire.carryTriggerHolds;
  if (carryTriggerHolds && timing === "accumulated") {
    throw new Error(
      "Hold & Spin cannot carry trigger holds under accumulated trigger timing.",
    );
  }
  let fullGridBonus: string | undefined;
  if (wire.fullGridBonus !== undefined) {
    if (
      typeof wire.fullGridBonus !== "string" ||
      !/^[1-9][0-9]*$/u.test(wire.fullGridBonus)
    ) {
      throw new Error("Full-grid bonus must be a positive payout amount.");
    }
    const parsed = BigInt(wire.fullGridBonus);
    if (parsed <= 0n || parsed > maxU64) {
      throw new Error("Full-grid bonus exceeds exact payout limit.");
    }
    fullGridBonus = parsed.toString();
  }
  const initialMultiplier = integer(wire.initialMultiplier, 1, maxU32);
  const multiplierIncrement = integer(wire.multiplierIncrement, 0, maxU32);
  const stepOn =
    wire.stepOn === undefined ? undefined : choice(wire.stepOn, stepOns);
  if (
    wire.resetPerSpin !== undefined &&
    typeof wire.resetPerSpin !== "boolean"
  ) {
    throw new Error("Invalid Hold & Spin reset-per-spin flag.");
  }
  if (
    wire.multiplyCoins !== undefined &&
    typeof wire.multiplyCoins !== "boolean"
  ) {
    throw new Error("Invalid Hold & Spin coin-multiplier flag.");
  }
  const effectiveStepOn = stepOn ?? "spin";
  const resetPerSpin = wire.resetPerSpin === true;
  if (effectiveStepOn === "spin" && resetPerSpin) {
    throw new Error("Spin-stepped multipliers cannot reset per spin.");
  }
  return {
    modeId,
    priority,
    symbolId,
    entryThreshold,
    ...(timing !== undefined && timing !== "initial" && { timing }),
    initialSpins,
    carryTriggerHolds,
    ...(fullGridBonus !== undefined && { fullGridBonus }),
    initialMultiplier,
    multiplierIncrement,
    ...(stepOn !== undefined && stepOn !== "spin" && { stepOn }),
    ...(resetPerSpin && { resetPerSpin: true }),
    ...(wire.multiplyCoins === true && { multiplyCoins: true }),
  };
}

function freeSpinsFeatureConfig(
  freeSpins: DraftFreeSpinsConfig,
  fromModeId: string = linesMode.id,
  entryThresholdOverride?: number,
): FeatureConfig {
  const stepOn = freeSpins.stepOn ?? "spin";
  const resetPerSpin =
    stepOn === "cascade" ? Boolean(freeSpins.resetPerSpin) : false;
  return {
    modeId: freeSpins.modeId,
    priority: freeSpins.priority ?? 0,
    trigger: {
      symbolId: freeSpins.symbolId,
      from: [fromModeId],
      entryThreshold: entryThresholdOverride ?? freeSpins.entryThreshold,
      timing: freeSpins.timing ?? "initial",
    },
    behavior: {
      kind: "additive",
      initialSpins: freeSpins.initialSpins,
      retriggerThreshold: freeSpins.retriggerThreshold,
      retriggerSpins: freeSpins.retriggerSpins,
      multiplier: {
        initial: freeSpins.initialMultiplier,
        increment: freeSpins.multiplierIncrement,
        stepOn,
        resetPerSpin,
        multiplyCoins: Boolean(freeSpins.multiplyCoins),
      },
    },
  };
}

function holdSpinFeatureConfig(
  holdSpin: DraftHoldSpinConfig,
  fromModeId: string = linesMode.id,
  entryThresholdOverride?: number,
): FeatureConfig {
  const stepOn = holdSpin.stepOn ?? "spin";
  const resetPerSpin =
    stepOn === "cascade" ? Boolean(holdSpin.resetPerSpin) : false;
  return {
    modeId: holdSpin.modeId,
    priority: holdSpin.priority,
    trigger: {
      symbolId: holdSpin.symbolId,
      from: [fromModeId],
      entryThreshold: entryThresholdOverride ?? holdSpin.entryThreshold,
      timing: holdSpin.timing ?? "initial",
    },
    behavior: {
      kind: "reset",
      initialSpins: holdSpin.initialSpins,
      carryTriggerHolds: holdSpin.carryTriggerHolds,
      ...(holdSpin.fullGridBonus !== undefined && {
        fullGridBonus: holdSpin.fullGridBonus,
      }),
      multiplier: {
        initial: holdSpin.initialMultiplier,
        increment: holdSpin.multiplierIncrement,
        stepOn,
        resetPerSpin,
        multiplyCoins: Boolean(holdSpin.multiplyCoins),
      },
    },
  };
}

function serializeFeatureMode(
  modeId: string,
  symbols: readonly LinesSymbol[],
  override: ModeOverride | undefined,
) {
  const mode: Record<string, unknown> = {
    id: modeId,
    parent: linesMode.id,
  };
  if (override?.reels) {
    if (override.reels.source === "independent") {
      mode.independentWeights = cellWeightRowsForSymbols(
        symbols,
        override.reels.cellWeights,
      ).filter(([, weight]) => weight > 0);
    } else {
      mode.strips = override.reels.strips;
    }
  }
  if (override?.lines !== undefined) {
    mode.lines = activeLines(override.lines).map(({ id, rows }) => ({
      id,
      rows,
    }));
  }
  if (override?.paytable !== undefined) {
    mode.awards = override.paytable.awards.map(
      ({ symbolId, count, multiplier }) => ({
        symbolId,
        count,
        amount: [multiplier],
        quantize: "exact",
      }),
    );
  }
  if (override?.winRules !== undefined) {
    mode.winRules = override.winRules;
  }
  if (override?.gridEffects !== undefined) {
    mode.gridEffects = override.gridEffects;
  }
  return mode;
}

export function linesAuthoringJson(
  {
    winRules,
    ...draft
  }: Omit<LinesDraft, "winRules"> & { readonly winRules?: unknown },
  wagerModeId?: string,
) {
  const { freeSpins, holdSpin, gridEffects, modeOverrides } = draft;
  const independent = draft.source === "independent";
  const enabledSymbolIds = draft.symbols
    .filter(({ enabled }) => enabled)
    .map(({ id }) => id);
  const baseMode = {
    id: linesMode.id,
    symbols: enabledSymbolIds,
    ...(independent
      ? {
          independentWeights: cellWeightRows(draft).filter(
            ([, weight]) => weight > 0,
          ),
        }
      : { strips: draft.strips }),
    lines: activeLines(draft.lines).map(({ id, rows }) => ({ id, rows })),
    awards: draft.awards.map(({ symbolId, count, multiplier }) => ({
      symbolId,
      count,
      amount: [multiplier],
      quantize: "exact",
    })),
  };

  let selectedWager: DraftWagerMode | undefined;
  if (wagerModeId !== undefined) {
    if (wagerModeId !== "" && wagerModeId !== linesMode.id) {
      selectedWager = activeWagerMode(draft, wagerModeId);
      if (!selectedWager) {
        throw new Error(`Unknown or disabled wager mode “${wagerModeId}”.`);
      }
    }
  } else {
    selectedWager = activeWagerMode(draft);
  }

  const dimensions = draftDimensions(draft);
  const nonDefaultDimensions = !isDefaultDimensions(dimensions);

  // Cut over to Evaluator 8 for alternate wager modes, non-5×3 grids, active
  // features or gridEffects, or base-only 5×3 topology rules (ways/pattern/cluster)
  // with layout omitted. Untouched 5×3 classics and existing 5×3 v6 fixtures
  // with explicit layout stay on fast single-spin evaluators (1, 3, 4, 6).
  const useComposed =
    selectedWager !== undefined ||
    nonDefaultDimensions ||
    freeSpins !== undefined ||
    holdSpin !== undefined ||
    gridEffects !== undefined ||
    (hasTopologyRuleKinds(winRules) && !usesTopology(winRules));
  if (useComposed) {
    const split = splitWinRulesLayout(winRules, dimensions);
    if (selectedWager?.kind === "buy-bonus") {
      const targetFeatureId = selectedWager.featureModeId;
      const boughtFeature: FeatureConfig | undefined =
        freeSpins?.modeId === targetFeatureId
          ? freeSpinsFeatureConfig(freeSpins)
          : holdSpin?.modeId === targetFeatureId
            ? holdSpinFeatureConfig(holdSpin)
            : undefined;
      if (!boughtFeature) {
        throw new Error(
          `Buy Bonus references disabled feature mode “${targetFeatureId}”.`,
        );
      }
      const wagerModeWire: WagerMode = {
        kind: "buy-bonus",
        id: selectedWager.id,
        cost: selectedWager.cost,
        featureModeId: selectedWager.featureModeId,
      };
      return JSON.stringify({
        version: 1,
        evaluatorVersion: composedEvaluatorVersion,
        streamVersion: 1,
        id: "orchard-lines",
        modeId: linesMode.id,
        dimensions,
        ...(split.layout !== undefined && { layout: split.layout }),
        winRules: split.winRules ?? classicWinRules,
        ...(gridEffects !== undefined && { gridEffects }),
        features: [boughtFeature],
        wagerMode: wagerModeWire,
        ...(draft.maximumReturnPolicy !== undefined && {
          maximumReturnPolicy: draft.maximumReturnPolicy,
        }),
        modes: [
          baseMode,
          serializeFeatureMode(
            targetFeatureId,
            draft.symbols,
            modeOverrides?.[targetFeatureId],
          ),
        ],
      });
    }

    if (selectedWager?.kind === "ante-bet") {
      const triggerFrom = selectedWager.id;
      const overrides = selectedWager.triggerOverrides;
      const rawFeatures: FeatureConfig[] = [];
      if (freeSpins) {
        rawFeatures.push(
          freeSpinsFeatureConfig(
            freeSpins,
            triggerFrom,
            overrides?.[freeSpins.modeId],
          ),
        );
      }
      if (holdSpin) {
        rawFeatures.push(
          holdSpinFeatureConfig(
            holdSpin,
            triggerFrom,
            overrides?.[holdSpin.modeId],
          ),
        );
      }
      const features = sortFeatures(rawFeatures);
      const modes: Record<string, unknown>[] = [
        baseMode,
        serializeFeatureMode(
          selectedWager.id,
          draft.symbols,
          modeOverrides?.[selectedWager.id],
        ),
      ];
      if (freeSpins) {
        modes.push(
          serializeFeatureMode(
            freeSpins.modeId,
            draft.symbols,
            modeOverrides?.[freeSpins.modeId],
          ),
        );
      }
      if (holdSpin) {
        modes.push(
          serializeFeatureMode(
            holdSpin.modeId,
            draft.symbols,
            modeOverrides?.[holdSpin.modeId],
          ),
        );
      }
      const wagerModeWire: WagerMode = {
        kind: "ante-bet",
        id: selectedWager.id,
        cost: selectedWager.cost,
      };
      return JSON.stringify({
        version: 1,
        evaluatorVersion: composedEvaluatorVersion,
        streamVersion: 1,
        id: "orchard-lines",
        modeId: selectedWager.id,
        dimensions,
        ...(split.layout !== undefined && { layout: split.layout }),
        winRules: split.winRules ?? classicWinRules,
        ...(gridEffects !== undefined && { gridEffects }),
        features,
        wagerMode: wagerModeWire,
        ...(draft.maximumReturnPolicy !== undefined && {
          maximumReturnPolicy: draft.maximumReturnPolicy,
        }),
        modes,
      });
    }

    const rawFeatures: FeatureConfig[] = [];
    if (freeSpins) rawFeatures.push(freeSpinsFeatureConfig(freeSpins));
    if (holdSpin) rawFeatures.push(holdSpinFeatureConfig(holdSpin));
    const features = sortFeatures(rawFeatures);
    const modes: Record<string, unknown>[] = [baseMode];
    if (freeSpins) {
      modes.push(
        serializeFeatureMode(
          freeSpins.modeId,
          draft.symbols,
          modeOverrides?.[freeSpins.modeId],
        ),
      );
    }
    if (holdSpin) {
      modes.push(
        serializeFeatureMode(
          holdSpin.modeId,
          draft.symbols,
          modeOverrides?.[holdSpin.modeId],
        ),
      );
    }
    return JSON.stringify({
      version: 1,
      evaluatorVersion: composedEvaluatorVersion,
      streamVersion: 1,
      id: "orchard-lines",
      modeId: linesMode.id,
      dimensions,
      ...(split.layout !== undefined && { layout: split.layout }),
      winRules: split.winRules ?? classicWinRules,
      ...(gridEffects !== undefined && { gridEffects }),
      features,
      ...(draft.maximumReturnPolicy !== undefined && {
        maximumReturnPolicy: draft.maximumReturnPolicy,
      }),
      modes,
    });
  }

  const sourceVersion = independent ? independentEvaluatorVersion : 1;
  return JSON.stringify({
    version: 1,
    evaluatorVersion:
      winRules === undefined
        ? sourceVersion
        : usesTopology(winRules)
          ? topologyEvaluatorVersion
          : winRulesVersion,
    winRules,
    maximumReturnPolicy: draft.maximumReturnPolicy,
    streamVersion: 1,
    id: "orchard-lines",
    modeId: linesMode.id,
    modes: [baseMode],
  });
}

function decodeStrips(
  input: unknown,
  enabled: ReadonlySet<string>,
  reels: number,
) {
  const strips = list(input, reels, (strip) =>
    list(strip, 4096, (id) => text(id, 64)),
  );
  if (
    strips.length !== reels ||
    strips.some(
      (strip) => !strip.length || strip.some((id) => !enabled.has(id)),
    )
  )
    throw new Error("invalid strip");
  return strips;
}

function decodeLinesList(
  input: unknown,
  dimensions: GridDimensions,
): DraftLine[] {
  const lines = list(input, maxComposedLines, (entry) => {
    const line = record(entry);
    const id = text(line.id, 64);
    const rows = list(line.rows, dimensions.reels, (row) =>
      integer(row, 0, dimensions.rows - 1),
    );
    if (!/^[A-Za-z0-9_.-]+$/u.test(id) || rows.length !== dimensions.reels)
      throw new Error("Each path needs a valid ID and one row per reel.");
    if (line.enabled !== undefined && typeof line.enabled !== "boolean")
      throw new Error("Invalid path enabled state.");
    return {
      id,
      rows,
      ...(line.enabled !== undefined && { enabled: line.enabled }),
    };
  });
  if (new Set(lines.map(({ id }) => id)).size !== lines.length)
    throw new Error("Path IDs must be unique.");
  const active = activeLines(lines);
  if (new Set(active.map(({ rows }) => rows.join(","))).size !== active.length)
    throw new Error("This path already matches an enabled line.");
  return lines;
}

function decodeAwardsList(input: unknown, reels: number): LinesAward[] {
  return list(input, maxComposedAwards, (entry) => {
    const award = record(entry);
    return {
      symbolId: text(award.symbolId, 64),
      count: integer(award.count, 1, reels),
      multiplier: text(award.multiplier, 64),
    };
  });
}

function decodeLockedStops(input: unknown, strips: LinesDraft["strips"]) {
  if (input === undefined) return [];
  const locks = list(input, strips.length * 4096, (entry) => {
    const position = record(entry);
    const reel = integer(position.reel, 0, strips.length - 1);
    const stop = integer(position.stop, 0, (strips[reel]?.length ?? 0) - 1);
    return { reel, stop };
  });
  if (
    new Set(locks.map(({ reel, stop }) => `${reel}:${stop}`)).size !==
    locks.length
  )
    throw new Error("Locked reel positions must be unique.");
  return locks;
}

const allowedReelsOverrideKeys = new Set([
  "source",
  "strips",
  "cellWeights",
  "reelWeights",
  "lockedStops",
  "reelConstraints",
]);
const allowedPaytableOverrideKeys = new Set(["awards", "paytable"]);
const allowedOverrideSectionKeys = new Set<string>(modeOverrideSections);

function decodeModeReelsOverride(
  input: unknown,
  symbols: readonly LinesSymbol[],
  enabled: ReadonlySet<string>,
  dimensions: GridDimensions,
  reelHeights: readonly number[],
): ModeReelsOverride {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedReelsOverrideKeys.has(key))
      throw new Error(`Unsupported reels override setting “${key}”.`);
  }
  const source = decodeReelSource(wire.source);
  const strips = decodeStrips(wire.strips, enabled, dimensions.reels);
  const cellWeights = decodeCellWeights(wire.cellWeights, { symbols });
  const reelWeights = decodeReelWeights(
    wire.reelWeights,
    { symbols, strips },
    reelHeights,
  );
  const reelConstraints = decodeReelConstraints(wire.reelConstraints, {
    symbols,
    strips,
  });
  const lockedStops = decodeLockedStops(wire.lockedStops, strips);
  if (source === "independent" && !cellWeights.some(([, weight]) => weight > 0))
    throw new Error("Enter at least one positive independent weight.");
  return {
    source,
    strips,
    cellWeights,
    reelWeights,
    lockedStops,
    reelConstraints,
  };
}

function decodeModePaytableOverride(
  input: unknown,
  baseDraft: LinesDraft,
  reels: number,
): ModePaytableOverride {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedPaytableOverrideKeys.has(key))
      throw new Error(`Unsupported paytable override setting “${key}”.`);
  }
  const awards = decodeAwardsList(wire.awards, reels);
  const paytable =
    wire.paytable === undefined
      ? undefined
      : decodePaytable(wire.paytable, { ...baseDraft, awards }, reels);
  return {
    awards,
    ...(paytable !== undefined && { paytable }),
  };
}

function decodeModeOverridesMap(
  input: unknown,
  baseDraft: LinesDraft,
  enabled: ReadonlySet<string>,
  enabledSymbolIds: readonly string[],
  dimensions: GridDimensions,
  layout: Layout | undefined,
  reelHeights: readonly number[],
): Record<string, ModeOverride> {
  if (input === undefined) return {};
  const wire = record(input);
  const keys = Object.keys(wire);
  if (keys.length > 8) throw new Error("Too many mode overrides.");
  const result: Record<string, ModeOverride> = {};
  for (const modeId of keys) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(modeId) || modeId === linesMode.id)
      throw new Error(`Invalid override mode ID “${modeId}”.`);
    const entry = record(wire[modeId]);
    for (const key of Object.keys(entry)) {
      if (!allowedOverrideSectionKeys.has(key))
        throw new Error(
          `[${modeId}] Unsupported mode override section “${key}”.`,
        );
    }
    const decoded: { -readonly [K in keyof ModeOverride]?: ModeOverride[K] } =
      {};
    if (entry.reels !== undefined) {
      decoded.reels = withModeSectionError(modeId, "reels", () =>
        decodeModeReelsOverride(
          entry.reels,
          baseDraft.symbols,
          enabled,
          dimensions,
          reelHeights,
        ),
      );
    }
    if (entry.paytable !== undefined) {
      decoded.paytable = withModeSectionError(modeId, "paytable", () =>
        decodeModePaytableOverride(entry.paytable, baseDraft, dimensions.reels),
      );
    }
    if (entry.lines !== undefined) {
      decoded.lines = withModeSectionError(modeId, "lines", () =>
        decodeLinesList(entry.lines, dimensions),
      );
    }
    if (entry.winRules !== undefined) {
      withModeSectionError(modeId, "winRules", () => {
        const raw = record(entry.winRules);
        if ("layout" in raw && raw.layout !== undefined)
          throw new Error(
            "Layout is game-wide and cannot be overridden per mode.",
          );
        decoded.winRules = raw as unknown as ModeWinRules;
      });
    }
    if (entry.gridEffects !== undefined) {
      decoded.gridEffects = withModeSectionError(modeId, "gridEffects", () =>
        entry.gridEffects === null
          ? null
          : readGridEffectsV8(
              entry.gridEffects,
              enabledSymbolIds,
              dimensions,
              layout,
            ),
      );
    }
    if (Object.keys(decoded).length > 0) {
      result[modeId] = decoded;
    }
  }
  return result;
}

const allowedAnteBetKeys = new Set([
  "id",
  "kind",
  "label",
  "enabled",
  "cost",
  "triggerOverrides",
]);

const allowedBuyBonusKeys = new Set([
  "id",
  "kind",
  "label",
  "enabled",
  "cost",
  "featureModeId",
]);

function decodeWagerCostString(input: unknown): string {
  if (typeof input !== "string" || !/^[1-9][0-9]*$/u.test(input)) {
    throw new Error("Wager mode cost must be a positive amount in millionths.");
  }
  const cost = BigInt(input);
  if (cost < baseWager || cost > maxWagerCost) {
    throw new Error(
      "Wager mode cost must be between 1× and 10,000× base wager.",
    );
  }
  return cost.toString();
}

function decodeWagerModes(
  input: unknown,
  freeSpins: DraftFreeSpinsConfig | undefined,
  holdSpin: DraftHoldSpinConfig | undefined,
  activeCellCount: number,
): readonly DraftWagerMode[] | undefined {
  if (input === undefined) return undefined;
  const enabledFeatureIds = new Set<string>();
  if (freeSpins) enabledFeatureIds.add(freeSpins.modeId);
  if (holdSpin) enabledFeatureIds.add(holdSpin.modeId);

  const seenIds = new Set<string>();
  const modes = list(input, 16, (entry): DraftWagerMode => {
    const wire = record(entry);
    const kind = wire.kind;
    if (kind !== "ante-bet" && kind !== "buy-bonus") {
      throw new Error("Unsupported wager mode kind.");
    }
    const allowedKeys =
      kind === "ante-bet" ? allowedAnteBetKeys : allowedBuyBonusKeys;
    for (const key of Object.keys(wire)) {
      if (!allowedKeys.has(key)) {
        throw new Error(`Unsupported wager mode setting “${key}”.`);
      }
    }
    const id = text(wire.id, 64);
    if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(id)) {
      throw new Error("Invalid wager mode ID.");
    }
    if (id === linesMode.id || enabledFeatureIds.has(id)) {
      throw new Error(
        `Wager mode ID “${id}” must differ from “base” and feature mode IDs.`,
      );
    }
    if (seenIds.has(id)) {
      throw new Error(`Duplicate wager mode ID “${id}”.`);
    }
    seenIds.add(id);

    const label = text(wire.label, 48);
    if (typeof wire.enabled !== "boolean") {
      throw new Error("Invalid wager mode enabled flag.");
    }
    const cost = decodeWagerCostString(wire.cost);

    if (kind === "ante-bet") {
      let triggerOverrides: Record<string, number> | undefined;
      if (wire.triggerOverrides !== undefined) {
        const rawOverrides = record(wire.triggerOverrides);
        const entries = Object.entries(rawOverrides);
        if (entries.length > 8) {
          throw new Error("Too many Ante Bet trigger overrides.");
        }
        if (entries.length > 0) {
          triggerOverrides = {};
          for (const [featId, threshold] of entries) {
            if (!enabledFeatureIds.has(featId)) {
              throw new Error(
                `Ante Bet trigger override references disabled feature “${featId}”.`,
              );
            }
            triggerOverrides[featId] = integer(threshold, 1, activeCellCount);
          }
        }
      }
      const mode: DraftAnteBetMode = {
        id,
        kind: "ante-bet",
        label,
        enabled: wire.enabled,
        cost,
        ...(triggerOverrides !== undefined && { triggerOverrides }),
      };
      return mode;
    }

    const featureModeId = text(wire.featureModeId, 64);
    if (!enabledFeatureIds.has(featureModeId)) {
      throw new Error(
        `Buy Bonus “${id}” references disabled feature mode “${featureModeId}”.`,
      );
    }
    const mode: DraftBuyBonusMode = {
      id,
      kind: "buy-bonus",
      label,
      enabled: wire.enabled,
      cost,
      featureModeId,
    };
    return mode;
  });

  return modes.length > 0 ? modes : undefined;
}

function decodeWagerTargets(
  input: unknown,
  wagerModes: readonly DraftWagerMode[] | undefined,
): Readonly<Record<string, LinesAllocationInput>> | undefined {
  if (input === undefined) return undefined;
  const wire = record(input);
  const modesById = new Map((wagerModes ?? []).map((mode) => [mode.id, mode]));
  const entries = Object.entries(wire);
  if (entries.length === 0) return undefined;
  if (entries.length > 16) throw new Error("Too many wager target entries.");
  const result: Record<string, LinesAllocationInput> = {};
  for (const [modeId, rawMix] of entries) {
    const mode = modesById.get(modeId);
    if (!mode) {
      throw new Error(
        `Wager target mix references unknown wager mode “${modeId}”.`,
      );
    }
    result[modeId] = decodeMix(rawMix, BigInt(mode.cost));
  }
  return result;
}

function validateResolvedChildModes(
  draft: LinesDraft,
  modeOverrides: Record<string, ModeOverride>,
  dimensions: GridDimensions,
  layout: Layout | undefined,
  baseWinRulesRaw: unknown,
): Record<string, ModeOverride> {
  const modeIds = new Set<string>(Object.keys(modeOverrides));
  if (draft.freeSpins) modeIds.add(draft.freeSpins.modeId);
  if (draft.holdSpin) modeIds.add(draft.holdSpin.modeId);
  const anteModeIds = new Set<string>();
  for (const wagerMode of draft.wagerModes ?? []) {
    if (wagerMode.kind === "ante-bet" && wagerMode.enabled) {
      anteModeIds.add(wagerMode.id);
      modeIds.add(wagerMode.id);
    }
  }
  if (modeIds.size === 0) return modeOverrides;

  const enabledSymbolIds = draft.symbols
    .filter(({ enabled }) => enabled)
    .map(({ id }) => id);
  const normalized: Record<string, ModeOverride> = { ...modeOverrides };

  for (const modeId of modeIds) {
    const resolved = resolveModeDraft(draft, modeId);
    const ov = normalized[modeId];

    // Validate resolved awards (positive exact amounts, unique keys, enabled symbols).
    const resolvedAwards = withModeSectionError(modeId, "paytable", () => {
      const seen = new Set<string>();
      return resolved.draft.awards.map(({ symbolId, count, multiplier }) => {
        const key = `${symbolId}:${count}`;
        if (seen.has(key)) throw new Error("Duplicate paytable award.");
        seen.add(key);
        if (!enabledSymbolIds.includes(symbolId))
          throw new Error("Remove references to disabled symbols in Paytable.");
        const amount = awardUnits([multiplier], "exact");
        if (BigInt(amount) <= 0n) throw new Error("Enter a positive award.");
        return { symbolId, count, amount };
      });
    });

    const resolvedLines = activeLines(resolved.draft.lines).map(
      ({ id, rows }) => ({ id, rows }),
    );

    const rawModeWinRules =
      ov?.winRules !== undefined
        ? ov.winRules
        : splitWinRulesLayout(baseWinRulesRaw).winRules;

    if (rawModeWinRules !== undefined) {
      const isFreeSpins = draft.freeSpins?.modeId === modeId;
      const isHoldSpin = draft.holdSpin?.modeId === modeId;
      const cascadeLimit = resolved.draft.gridEffects
        ? gridCascadeLimit(resolved.draft.gridEffects)
        : 0;
      const maxMult =
        isFreeSpins && draft.freeSpins
          ? maxFeatureMultiplier(
              freeSpinsFeatureConfig(draft.freeSpins).behavior.multiplier,
              cascadeLimit,
            )
          : isHoldSpin && draft.holdSpin
            ? maxFeatureMultiplier(
                holdSpinFeatureConfig(draft.holdSpin).behavior.multiplier,
                cascadeLimit,
              )
            : 1;
      try {
        const validatedRules = readWinRulesV8(
          rawModeWinRules,
          {
            symbols: enabledSymbolIds,
            lines: resolvedLines,
            awards: resolvedAwards,
          },
          dimensions,
          layout,
          maxMult,
        );
        if (ov?.winRules !== undefined) {
          normalized[modeId] = { ...ov, winRules: validatedRules };
        }
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : "Invalid Win Rules.";
        let section: ModeOverrideSection = "winRules";
        if (resolved.overridden.lines && /payline|active cell/iu.test(msg)) {
          section = "lines";
        } else if (
          resolved.overridden.paytable &&
          /payout limit|award/iu.test(msg)
        ) {
          section = "paytable";
        }
        throw new Error(`[${modeId} · ${section}] ${msg}`, { cause: error });
      }
    } else if (layout && resolved.overridden.lines) {
      withModeSectionError(modeId, "lines", () => {
        if (
          !resolvedLines.every(({ rows }) =>
            rows.every((row, reel) => isActive(layout, [reel, row])),
          )
        ) {
          throw new Error("Enabled paylines must use active cells.");
        }
      });
    }

    if (resolved.draft.gridEffects !== undefined) {
      withModeSectionError(modeId, "gridEffects", () => {
        readGridEffectsV8(
          resolved.draft.gridEffects,
          enabledSymbolIds,
          dimensions,
          layout,
        );
        if (
          anteModeIds.has(modeId) &&
          resolved.draft.gridEffects &&
          (hasLockActions(resolved.draft.gridEffects) ||
            hasFeatureScopedHold(resolved.draft.gridEffects))
        ) {
          throw new Error(
            "Ante Bet mode cannot use feature-scoped holds or lock actions.",
          );
        }
      });
    }
    if (draft.holdSpin?.modeId === modeId) {
      const triggerId = draft.holdSpin.symbolId;
      withModeSectionError(modeId, "gridEffects", () => {
        const ge = resolved.draft.gridEffects;
        if (!ge) {
          throw new Error(
            "Hold & Spin requires Grid Effects with one lock action targeting its trigger symbol.",
          );
        }
        const totalLocks = ge.actions.filter(
          (action) => action.kind === "lock",
        ).length;
        const triggerLocks = ge.actions.filter(
          (action) =>
            action.kind === "lock" &&
            action.select.kind === "symbol" &&
            action.select.id === triggerId,
        ).length;
        if (totalLocks !== 1 || triggerLocks !== 1) {
          throw new Error(
            `Hold & Spin requires exactly one Lock action targeting its trigger symbol “${triggerId}”.`,
          );
        }
      });
    }
  }

  return normalized;
}

export function decodeLinesDraft(input: unknown): LinesDraft {
  const wire = record(input);
  const dimensions =
    wire.dimensions === undefined
      ? defaultDimensions
      : readDimensions(wire.dimensions);
  const maximumReturnPolicy = readMaximumReturnPolicy(wire.maximumReturnPolicy);
  const symbols = list(wire.symbols, 128, decodeSymbol);
  if (new Set(symbols.map(({ id }) => id)).size !== symbols.length)
    throw new Error("Symbol IDs must be unique.");
  const enabled = new Set(
    symbols.filter((symbol) => symbol.enabled).map(({ id }) => id),
  );
  // Validate the stored strips even while another source supplies the odds.
  const strips = decodeStrips(wire.strips, enabled, dimensions.reels);
  const lines = decodeLinesList(wire.lines, dimensions);
  const awards = decodeAwardsList(wire.awards, dimensions.reels);
  const reelConstraints = decodeReelConstraints(wire.reelConstraints, {
    symbols,
    strips,
  });
  const rawLayout = extractRawLayout(wire.winRules);
  const parsedLayout =
    rawLayout === undefined ? undefined : readLayout(rawLayout, dimensions);
  const reelHeights = parsedLayout
    ? parsedLayout.heights
    : Array.from({ length: dimensions.reels }, () => dimensions.rows);
  const activeCellCount = parsedLayout
    ? activeCells(parsedLayout).length
    : dimensions.reels * dimensions.rows;
  const baseDraft: LinesDraft = {
    ...(!isDefaultDimensions(dimensions) && { dimensions }),
    symbols,
    strips,
    lines,
    awards,
    reelConstraints,
    source: decodeReelSource(wire.source),
    cellWeights: decodeCellWeights(wire.cellWeights, { symbols }),
    reelWeights: decodeReelWeights(
      wire.reelWeights,
      { symbols, strips },
      reelHeights,
    ),
    targets: decodeMix(wire.targets),
    ...(maximumReturnPolicy && { maximumReturnPolicy }),
  };
  if (
    baseDraft.source === "independent" &&
    !cellWeightRows(baseDraft).some(([, weight]) => weight > 0)
  )
    throw new Error("Enter at least one positive independent weight.");
  const freeSpins =
    wire.freeSpins === undefined
      ? undefined
      : decodeDraftFreeSpins(wire.freeSpins, activeCellCount);
  if (freeSpins && freeSpins.modeId !== "free-spins")
    throw new Error("Invalid Free Spins mode ID.");
  if (freeSpins) {
    if (wire.winRules === undefined)
      throw new Error(
        "Free Spins need Win Rules. Enable classic Win Rules or also adopt Paytable and win rules.",
      );
    if (!enabled.has(freeSpins.symbolId))
      throw new Error(
        "Enable the Free Spins trigger symbol in Symbols, or choose an enabled trigger in the source revision.",
      );
  }
  const holdSpin =
    wire.holdSpin === undefined
      ? undefined
      : decodeDraftHoldSpin(wire.holdSpin, activeCellCount);
  if (holdSpin) {
    if (wire.winRules === undefined)
      throw new Error(
        "Hold & Spin needs Win Rules. Enable classic Win Rules or also adopt Paytable and win rules.",
      );
    if (!enabled.has(holdSpin.symbolId))
      throw new Error(
        "Enable the Hold & Spin trigger symbol in Symbols, or choose an enabled trigger in the source revision.",
      );
  }
  if (wire.featureWeights !== undefined && !freeSpins)
    throw new Error("Enable Free Spins before overriding its distribution.");
  if (wire.gridEffects !== undefined && wire.winRules === undefined)
    throw new Error(
      "Grid Effects need Win Rules. Enable Win Rules or also adopt Paytable and win rules.",
    );

  const enabledSymbolIds = symbols
    .filter(({ enabled }) => enabled)
    .map(({ id }) => id);

  const decodedOverrides = decodeModeOverridesMap(
    wire.modeOverrides,
    baseDraft,
    enabled,
    enabledSymbolIds,
    dimensions,
    parsedLayout,
    reelHeights,
  );
  if (wire.featureWeights !== undefined && freeSpins) {
    if (decodedOverrides[freeSpins.modeId]?.reels !== undefined) {
      throw new Error(
        `[${freeSpins.modeId} · reels] Cannot specify both legacy featureWeights and modeOverrides reels.`,
      );
    }
    const featureWeights = withModeSectionError(
      freeSpins.modeId,
      "reels",
      () => {
        const decoded = decodeCellWeights(wire.featureWeights, { symbols });
        if (!decoded.some(([, weight]) => weight > 0))
          throw new Error("Enter at least one positive independent weight.");
        return decoded;
      },
    );
    decodedOverrides[freeSpins.modeId] = {
      ...decodedOverrides[freeSpins.modeId],
      reels: {
        source: "independent",
        strips,
        cellWeights: featureWeights,
        reelWeights: [],
        lockedStops: [],
        reelConstraints: [],
      },
    };
  }

  const gridEffects =
    wire.gridEffects === undefined
      ? undefined
      : readGridEffectsV8(
          wire.gridEffects,
          enabledSymbolIds,
          dimensions,
          parsedLayout,
        );

  const wagerModes = decodeWagerModes(
    wire.wagerModes,
    freeSpins,
    holdSpin,
    activeCellCount,
  );
  let activeWagerModeId: string | undefined;
  if (
    wire.activeWagerModeId !== undefined &&
    wire.activeWagerModeId !== linesMode.id
  ) {
    const id = text(wire.activeWagerModeId, 64);
    const match = wagerModes?.find((mode) => mode.id === id && mode.enabled);
    if (!match) {
      throw new Error(
        `Active wager mode “${id}” must reference an enabled wager mode.`,
      );
    }
    activeWagerModeId = id;
  }
  const wagerTargets = decodeWagerTargets(wire.wagerTargets, wagerModes);

  const validatedOverrides = validateResolvedChildModes(
    {
      ...baseDraft,
      ...(freeSpins && { freeSpins }),
      ...(holdSpin && { holdSpin }),
      ...(gridEffects !== undefined && { gridEffects }),
      ...(wagerModes !== undefined && { wagerModes }),
      ...(Object.keys(decodedOverrides).length > 0 && {
        modeOverrides: decodedOverrides,
      }),
    },
    decodedOverrides,
    dimensions,
    parsedLayout,
    wire.winRules,
  );

  const hasOverrides = Object.keys(validatedOverrides).length > 0;
  const authoringDraft = {
    ...baseDraft,
    ...(freeSpins && { freeSpins }),
    ...(holdSpin && { holdSpin }),
    ...(gridEffects !== undefined && { gridEffects }),
    ...(hasOverrides && { modeOverrides: validatedOverrides }),
    ...(wagerModes !== undefined && { wagerModes }),
    ...(activeWagerModeId !== undefined && { activeWagerModeId }),
    winRules: wire.winRules,
  };
  const resolvedMath = resolveLinesMath(
    linesAuthoringJson(authoringDraft, linesMode.id),
  );
  for (const wagerMode of wagerModes ?? []) {
    if (wagerMode.enabled) {
      resolveLinesMath(linesAuthoringJson(authoringDraft, wagerMode.id));
    }
  }
  const resolvedWinRules: WinRules | undefined =
    wire.winRules === undefined
      ? undefined
      : resolvedMath.composed
        ? {
            ...resolvedMath.composed.base.winRules,
            ...(resolvedMath.composed.layout !== undefined && {
              layout: resolvedMath.composed.layout,
            }),
          }
        : resolvedMath.winRules;

  return {
    ...baseDraft,
    ...(freeSpins && { freeSpins }),
    ...(holdSpin && { holdSpin }),
    ...(gridEffects !== undefined && { gridEffects }),
    ...(hasOverrides && { modeOverrides: validatedOverrides }),
    ...(wagerModes !== undefined && { wagerModes }),
    ...(activeWagerModeId !== undefined && { activeWagerModeId }),
    ...(wagerTargets !== undefined && { wagerTargets }),
    ...(resolvedWinRules !== undefined && { winRules: resolvedWinRules }),
    ...(wire.autoFreeSpinsWinRules === true &&
      freeSpins &&
      JSON.stringify(resolvedWinRules) === JSON.stringify(classicWinRules) && {
        autoFreeSpinsWinRules: true,
      }),
    ...(wire.autoHoldSpinWinRules === true &&
      holdSpin &&
      JSON.stringify(resolvedWinRules) === JSON.stringify(classicWinRules) && {
        autoHoldSpinWinRules: true,
      }),
    ...(wire.autoGridEffectsWinRules === true &&
      gridEffects &&
      JSON.stringify(resolvedWinRules) === JSON.stringify(classicWinRules) && {
        autoGridEffectsWinRules: true,
      }),
    lockedStops: decodeLockedStops(wire.lockedStops, strips),
    ...(wire.paytable !== undefined && {
      paytable: decodePaytable(wire.paytable, baseDraft, dimensions.reels),
    }),
    ...(wire.themeKit !== undefined && {
      themeKit: decodeThemeKit(wire.themeKit),
    }),
  };
}

function winRulesReferencesSymbol(
  winRules: WinRules | ModeWinRules | undefined,
  id: string,
): boolean {
  if (!winRules) return false;
  return (
    winRules.wilds.some(
      (wild) => wild.symbolId === id || wild.excludes.includes(id),
    ) ||
    winRules.multipliers.some((multiplier) => multiplier.symbolId === id) ||
    winRules.rules.some((rule) => rule.symbols.includes(id))
  );
}

function gridEffectsReferencesSymbol(
  gridEffects: GridEffectsConfigV8 | null | undefined,
  id: string,
): boolean {
  if (!gridEffects) return false;
  return (
    (gridEffects.refill ?? []).some(([symbol]) => symbol === id) ||
    gridEffects.actions.some(
      ({ select }) => select.kind === "symbol" && select.id === id,
    )
  );
}

export function symbolReferences(draft: LinesDraft, id: string) {
  const stops = draft.strips.map((strip) =>
    strip.flatMap((symbolId, index) => (symbolId === id ? [index + 1] : [])),
  );
  let stopCount = stops.reduce((sum, reel) => sum + reel.length, 0);
  const awards: LinesAward[] = draft.awards.filter(
    ({ symbolId }) => symbolId === id,
  );
  if (draft.modeOverrides) {
    for (const override of Object.values(draft.modeOverrides)) {
      if (override.reels) {
        for (const strip of override.reels.strips) {
          for (const symbolId of strip) {
            if (symbolId === id) stopCount += 1;
          }
        }
      }
      if (override.paytable) {
        for (const award of override.paytable.awards) {
          if (award.symbolId === id) awards.push(award);
        }
      }
    }
  }
  return {
    stops,
    awards,
    stopCount,
  };
}

export function changeSymbolParticipation(
  draft: LinesDraft,
  id: string,
  action: "disable" | "delete",
  replacement: string,
): LinesDraft {
  if (draft.freeSpins?.symbolId === id)
    throw new Error(
      "Choose another Free Spins trigger symbol before removing this one.",
    );
  if (draft.holdSpin?.symbolId === id)
    throw new Error(
      "Choose another Hold & Spin trigger symbol before removing this one.",
    );
  if (gridEffectsReferencesSymbol(draft.gridEffects, id))
    throw new Error(
      "Remove this symbol from Grid Effects before disabling or deleting it.",
    );
  if (winRulesReferencesSymbol(draft.winRules, id))
    throw new Error(
      "Remove references to disabled symbols in Win Rules first.",
    );
  if (draft.modeOverrides) {
    for (const [modeId, override] of Object.entries(draft.modeOverrides)) {
      if (gridEffectsReferencesSymbol(override.gridEffects, id))
        throw new Error(
          `[${modeId} · gridEffects] Remove this symbol from Grid Effects before disabling or deleting it.`,
        );
      if (winRulesReferencesSymbol(override.winRules, id))
        throw new Error(
          `[${modeId} · winRules] Remove references to disabled symbols in Win Rules first.`,
        );
      if (
        override.reels?.lockedStops?.some(
          ({ reel, stop }) => override.reels?.strips[reel]?.[stop] === id,
        )
      )
        throw new Error(
          `[${modeId} · reels] Unlock this symbol's reel stops before removing it.`,
        );
      if (override.reels) {
        withModeSectionError(modeId, "reels", () =>
          assertSymbolRemapCounts(
            {
              symbols: draft.symbols,
              strips: override.reels!.strips,
              ...(override.reels!.reelConstraints !== undefined && {
                reelConstraints: override.reels!.reelConstraints,
              }),
            },
            id,
            replacement,
          ),
        );
      }
    }
  }

  const { stopCount, awards } = symbolReferences(draft, id);
  if (
    draft.lockedStops?.some(
      ({ reel, stop }) => draft.strips[reel]?.[stop] === id,
    )
  )
    throw new Error("Unlock this symbol's reel stops before removing it.");
  assertSymbolRemapCounts(draft, id, replacement);

  const hasReplacement =
    replacement !== id &&
    draft.symbols.some((item) => item.id === replacement && item.enabled);
  if ((stopCount > 0 || awards.length > 0) && !hasReplacement)
    throw new Error(
      "Choose an enabled replacement for the reel stops and awards.",
    );

  const symbols = draft.symbols.flatMap((item) => {
    if (item.id !== id) return [item];
    return action === "disable" ? [{ ...item, enabled: false }] : [];
  });
  const sources = {
    cellWeights:
      draft.cellWeights?.filter(([symbolId]) => symbolId !== id) ?? [],
    reelWeights:
      draft.reelWeights?.map(({ reel, rows }) => ({
        reel,
        rows: rows.filter(({ symbolId }) => symbolId !== id),
      })) ?? [],
  };

  function remapAwardsAndPaytable(
    modeAwards: readonly LinesAward[],
    modePaytable: PaytableSettings | undefined,
  ) {
    const modeHits = modeAwards.filter(({ symbolId }) => symbolId === id);
    if (modeHits.length === 0) {
      return {
        awards: modeAwards,
        ...(modePaytable !== undefined && {
          paytable: remapPayRules(
            modePaytable,
            id,
            replacement,
            new Set(),
            action,
          ),
        }),
      };
    }
    const occupied = new Set(
      modeAwards
        .filter(({ symbolId }) => symbolId === replacement)
        .map(({ count }) => count),
    );
    const moved = new Set(
      modeHits
        .filter(({ count }) => !occupied.has(count))
        .map(({ count }) => count),
    );
    return {
      awards: modeAwards.flatMap((award) => {
        if (award.symbolId !== id) return [award];
        return occupied.has(award.count)
          ? []
          : [{ ...award, symbolId: replacement }];
      }),
      ...(modePaytable !== undefined && {
        paytable: remapPayRules(modePaytable, id, replacement, moved, action),
      }),
    };
  }

  let nextOverrides: Record<string, ModeOverride> | undefined;
  if (draft.modeOverrides) {
    nextOverrides = {};
    for (const [modeId, override] of Object.entries(draft.modeOverrides)) {
      const updatedOverride: {
        -readonly [K in keyof ModeOverride]?: ModeOverride[K];
      } = { ...override };
      if (override.reels) {
        updatedOverride.reels = {
          ...override.reels,
          strips: override.reels.strips.map((strip) =>
            strip.map((value) => (value === id ? replacement : value)),
          ),
          cellWeights:
            override.reels.cellWeights?.filter(
              ([symbolId]) => symbolId !== id,
            ) ?? [],
          reelWeights:
            override.reels.reelWeights?.map(({ reel, rows }) => ({
              reel,
              rows: rows.filter(({ symbolId }) => symbolId !== id),
            })) ?? [],
        };
      }
      if (override.paytable) {
        updatedOverride.paytable = remapAwardsAndPaytable(
          override.paytable.awards,
          override.paytable.paytable,
        );
      }
      nextOverrides[modeId] = updatedOverride;
    }
  }

  const basePay = remapAwardsAndPaytable(draft.awards, draft.paytable);
  return {
    ...draft,
    ...sources,
    symbols,
    strips: draft.strips.map((strip) =>
      strip.map((value) => (value === id ? replacement : value)),
    ),
    awards: basePay.awards,
    ...(basePay.paytable !== undefined && { paytable: basePay.paytable }),
    ...(nextOverrides !== undefined && { modeOverrides: nextOverrides }),
  };
}

export function autoSetting(
  value: number,
  range: typeof weightRange,
): SymbolSetting {
  return { ...range, value, policy: "Auto" };
}

function normalizeLayoutForDimensions(
  sourceLayout: Layout | undefined,
  dimensions: GridDimensions,
): Layout | undefined {
  if (sourceLayout === undefined) return undefined;
  const heights = Array.from({ length: dimensions.reels }, (_, reel) => {
    const raw = sourceLayout.heights[reel] ?? dimensions.rows;
    return Math.max(1, Math.min(dimensions.rows, Math.trunc(raw)));
  });
  const seen = new Set<string>();
  const inactive: Cell[] = [];
  for (const [reel, row] of sourceLayout.inactive) {
    const height = heights[reel];
    if (
      reel < 0 ||
      reel >= dimensions.reels ||
      height === undefined ||
      row < 0 ||
      row >= height
    ) {
      continue;
    }
    const key = `${reel},${row}`;
    if (seen.has(key)) continue;
    seen.add(key);
    inactive.push([reel, row]);
  }
  inactive.sort(byCell);
  // Guarantee at least one active cell on every reel.
  for (let reel = 0; reel < dimensions.reels; reel++) {
    const height = heights[reel] ?? 1;
    let hasActive = false;
    for (let row = 0; row < height; row++) {
      if (!seen.has(`${reel},${row}`)) {
        hasActive = true;
        break;
      }
    }
    if (!hasActive) {
      const idx = inactive.findIndex(([col, row]) => col === reel && row === 0);
      if (idx >= 0) inactive.splice(idx, 1);
    }
  }
  const candidate: Layout = { heights, inactive };
  return isFullLayout(candidate, dimensions) ? undefined : candidate;
}

function defaultFallbackRuleAwardAmount(): string {
  return awardUnits(["5"], "exact");
}

function migrateWinRulesBody(
  winRules: ModeWinRules,
  dimensions: GridDimensions,
  effectiveLayout: Layout,
  activePositions: readonly Cell[],
): ModeWinRules {
  const activeCount = activePositions.length;
  const rules = winRules.rules.map((rule) => {
    const limit =
      rule.kind === "line" || rule.kind === "ways"
        ? dimensions.reels
        : activeCount;
    const minimum = Math.max(1, Math.min(rule.minimum, limit));
    if (rule.kind === "line") {
      return {
        ...rule,
        minimum,
        awards: [],
      };
    }
    let awards = rule.awards.filter(
      (award) => award.count >= minimum && award.count <= limit,
    );
    if (awards.length === 0) {
      let lowest = defaultFallbackRuleAwardAmount();
      if (rule.awards.length > 0) {
        lowest = rule.awards.reduce(
          (minAmount, entry) =>
            BigInt(entry.amount) < BigInt(minAmount) ? entry.amount : minAmount,
          rule.awards[0]!.amount,
        );
      }
      awards = [{ count: minimum, amount: lowest }];
    }
    if (rule.kind === "pattern") {
      const awardCounts = new Set(awards.map((award) => award.count));
      const seenGeom = new Set<string>();
      const patterns: Cell[][] = [];
      for (const cells of rule.patterns ?? []) {
        const filtered = cells
          .filter(
            ([reel, row]) =>
              reel >= 0 &&
              reel < dimensions.reels &&
              row >= 0 &&
              row < (effectiveLayout.heights[reel] ?? 0) &&
              isActive(effectiveLayout, [reel, row]),
          )
          .sort(byCell);
        if (!awardCounts.has(filtered.length)) continue;
        const key = filtered.map((cell) => cell.join(",")).join(";");
        if (seenGeom.has(key)) continue;
        seenGeom.add(key);
        patterns.push(filtered);
      }
      if (patterns.length === 0) {
        const seedCount = awards[0]!.count;
        patterns.push(
          activePositions.slice(0, seedCount).map((cell) => [...cell]),
        );
      }
      return {
        ...rule,
        minimum,
        awards,
        patterns,
      };
    }
    return {
      ...rule,
      minimum,
      awards,
    };
  });
  return {
    between: winRules.between,
    stack: winRules.stack,
    wilds: structuredClone(winRules.wilds),
    multipliers: structuredClone(winRules.multipliers),
    rules,
  };
}

function migrateGridEffectsConfig(
  gridEffects: GridEffectsConfigV8,
  dimensions: GridDimensions,
  effectiveLayout: Layout,
  nearestActiveRow: (reel: number, targetRow: number) => number,
  firstActiveCell: Cell,
): GridEffectsConfigV8 {
  const actions = gridEffects.actions.map((action) => {
    if (action.select.kind !== "position") {
      return structuredClone(action);
    }
    const { column, row } = action.select;
    if (
      column >= 0 &&
      column < dimensions.reels &&
      row >= 0 &&
      row < (effectiveLayout.heights[column] ?? 0) &&
      isActive(effectiveLayout, [column, row])
    ) {
      return structuredClone(action);
    }
    const nextCol = Math.max(0, Math.min(dimensions.reels - 1, column));
    const nextRow = nearestActiveRow(nextCol, row);
    const snapped: Cell = isActive(effectiveLayout, [nextCol, nextRow])
      ? [nextCol, nextRow]
      : firstActiveCell;
    return {
      ...structuredClone(action),
      select: {
        kind: "position" as const,
        column: snapped[0],
        row: snapped[1],
      },
    };
  });
  const needsRefill =
    gridEffects.repeat !== "none" ||
    actions.some(
      (action) => action.kind === "mystery" || action.kind === "refill",
    );
  return {
    repeat: gridEffects.repeat,
    limit: gridEffects.limit,
    ...(needsRefill &&
      gridEffects.refill !== undefined && {
        refill: gridEffects.refill.map(
          ([id, weight]) => [id, weight] as [string, number],
        ),
      }),
    actions,
  };
}

function migrateReelWeights(
  prevWeights: readonly ReelWeighting[] | undefined,
  nextStrips: readonly (readonly string[])[],
  prevHeights: readonly number[],
  nextHeights: readonly number[],
  prevDefaultRows: number,
  nextDefaultRows: number,
): ReelWeighting[] | undefined {
  if (prevWeights === undefined) return undefined;
  return prevWeights
    .filter(({ reel }) => reel >= 0 && reel < nextStrips.length)
    .map(({ reel, rows }) => {
      const prevH = prevHeights[reel] ?? prevDefaultRows;
      const nextH = nextHeights[reel] ?? nextDefaultRows;
      const strip = nextStrips[reel] ?? [];
      return {
        reel,
        rows: rows.map((row): ReelWeight => {
          let maxVisible = Math.min(row.maxVisible, nextH);
          if (nextH > prevH) {
            if (row.maxVisible >= prevH) {
              maxVisible = nextH;
            } else {
              maxVisible = row.maxVisible;
              while (
                maxVisible < nextH &&
                !stripSatisfiesReelWeight(strip, { ...row, maxVisible }, nextH)
              ) {
                maxVisible += 1;
              }
            }
          }
          return { ...row, maxVisible };
        }),
      };
    });
}

function migrateLinesList(
  prevLines: readonly DraftLine[],
  dimensions: GridDimensions,
  nearestActiveRow: (reel: number, targetRow: number) => number,
  needsActiveLine: boolean,
): DraftLine[] {
  const seenEnabled = new Set<string>();
  const migrated: DraftLine[] = [];
  for (const line of prevLines) {
    if (migrated.length >= maxComposedLines) break;
    const lastRow = line.rows[line.rows.length - 1] ?? 0;
    const rows = Array.from({ length: dimensions.reels }, (_, reel) => {
      const raw =
        reel < line.rows.length ? (line.rows[reel] ?? lastRow) : lastRow;
      return nearestActiveRow(reel, raw);
    });
    if (line.enabled !== false) {
      const key = rows.join(",");
      if (seenEnabled.has(key)) continue;
      seenEnabled.add(key);
    }
    migrated.push({
      id: line.id,
      rows,
      ...(line.enabled !== undefined && { enabled: line.enabled }),
    });
  }
  if (needsActiveLine && activeLines(migrated).length === 0) {
    const usedIds = new Set(migrated.map(({ id }) => id));
    const seededKeys = new Set<string>();
    let seq = 1;
    for (let row = 0; row < dimensions.rows; row++) {
      if (migrated.length >= maxComposedLines) break;
      const rows = Array.from({ length: dimensions.reels }, (_, reel) =>
        nearestActiveRow(reel, row),
      );
      const key = rows.join(",");
      if (seededKeys.has(key)) continue;
      seededKeys.add(key);
      while (usedIds.has(`line-${seq}`)) seq += 1;
      const id = `line-${seq++}`;
      usedIds.add(id);
      migrated.push({ id, rows });
    }
  }
  return migrated;
}

function migrateStrips(
  prevStrips: readonly (readonly string[])[],
  reels: number,
  fallbackSymbol: string,
): string[][] {
  const last = prevStrips[prevStrips.length - 1] ?? [fallbackSymbol];
  return Array.from({ length: reels }, (_, reel) => [
    ...(prevStrips[reel] ?? last),
  ]);
}

function migrateAwardsAndPaytable(
  awards: readonly LinesAward[],
  paytable: PaytableSettings | undefined,
  reels: number,
): {
  readonly awards: LinesAward[];
  readonly paytable?: PaytableSettings;
} {
  const nextAwards = awards
    .filter((award) => award.count >= 1 && award.count <= reels)
    .slice(0, maxComposedAwards)
    .map((award) => ({ ...award }));
  if (paytable === undefined) {
    return { awards: nextAwards };
  }
  return {
    awards: nextAwards,
    paytable: {
      increment: paytable.increment,
      rules: paytable.rules
        .filter((rule) => rule.count >= 1 && rule.count <= reels)
        .slice(0, maxComposedAwards)
        .map((rule) => ({ ...rule })),
    },
  };
}

/**
 * Atomically resizes a draft's grid dimensions and/or game-wide active layout
 * across base and every overridden entry in `modeOverrides`, validating the
 * result through `decodeLinesDraft` and `resolveLinesMath`.
 */
export function resizeDraftDimensions(
  draft: LinesDraft,
  nextDimensions: GridDimensions,
  nextLayout?: Layout,
): LinesDraft {
  const dimensions = readDimensions(nextDimensions);
  const prevDimensions = draftDimensions(draft);
  const prevHeights = draftReelHeights(draft);
  const sourceLayout =
    nextLayout !== undefined ? nextLayout : draft.winRules?.layout;
  const normalizedLayout = normalizeLayoutForDimensions(
    sourceLayout,
    dimensions,
  );
  const effectiveLayout = normalizedLayout ?? fullLayoutFor(dimensions);
  const activePositions = activeCells(effectiveLayout);
  const activeCount = activePositions.length;
  const firstActiveCell: Cell = activePositions[0] ?? [0, 0];
  const nextHeights = effectiveLayout.heights;

  const activeRowsByReel = Array.from(
    { length: dimensions.reels },
    (_, reel) => {
      const height = nextHeights[reel] ?? 1;
      const rows: number[] = [];
      for (let row = 0; row < height; row++) {
        if (isActive(effectiveLayout, [reel, row])) rows.push(row);
      }
      return rows.length > 0 ? rows : [0];
    },
  );

  function nearestActiveRow(reel: number, targetRow: number): number {
    const candidates = activeRowsByReel[reel] ?? [0];
    let best = candidates[0] ?? 0;
    let bestDist = Math.abs(best - targetRow);
    for (const candidate of candidates) {
      const dist = Math.abs(candidate - targetRow);
      if (dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  }

  const fallbackSymbol =
    draft.symbols.find(({ enabled }) => enabled)?.id ??
    draft.symbols[0]?.id ??
    "A";

  // 1. Base strips, locks, constraints, and reel weights
  const strips = migrateStrips(draft.strips, dimensions.reels, fallbackSymbol);
  const lockedStops = draft.lockedStops?.filter(
    ({ reel, stop }) =>
      reel >= 0 &&
      reel < dimensions.reels &&
      stop >= 0 &&
      stop < (strips[reel]?.length ?? 0),
  );
  const reelConstraints = draft.reelConstraints
    ?.filter(({ reel }) => reel >= 0 && reel < dimensions.reels)
    .map((entry) => structuredClone(entry));
  const reelWeights = migrateReelWeights(
    draft.reelWeights,
    strips,
    prevHeights,
    nextHeights,
    prevDimensions.rows,
    dimensions.rows,
  );

  // 2. Base win rules and game-wide layout
  let winRules: WinRules | undefined;
  if (draft.winRules !== undefined) {
    const body = migrateWinRulesBody(
      draft.winRules,
      dimensions,
      effectiveLayout,
      activePositions,
    );
    winRules =
      normalizedLayout !== undefined
        ? { ...body, layout: normalizedLayout }
        : body;
  } else if (normalizedLayout !== undefined) {
    winRules = { ...classicWinRules, layout: normalizedLayout };
  }

  // 3. Base paylines and paytable
  const baseHasLineRule =
    winRules === undefined ||
    winRules.rules.some((rule) => rule.kind === "line");
  const lines = migrateLinesList(
    draft.lines,
    dimensions,
    nearestActiveRow,
    baseHasLineRule,
  );
  const basePay = migrateAwardsAndPaytable(
    draft.awards,
    draft.paytable,
    dimensions.reels,
  );

  // 4. Base grid effects and features
  const gridEffects =
    draft.gridEffects === undefined
      ? undefined
      : migrateGridEffectsConfig(
          draft.gridEffects,
          dimensions,
          effectiveLayout,
          nearestActiveRow,
          firstActiveCell,
        );
  const freeSpins: DraftFreeSpinsConfig | undefined =
    draft.freeSpins === undefined
      ? undefined
      : {
          ...draft.freeSpins,
          entryThreshold: Math.max(
            1,
            Math.min(draft.freeSpins.entryThreshold, activeCount),
          ),
          retriggerThreshold: Math.max(
            1,
            Math.min(draft.freeSpins.retriggerThreshold, activeCount),
          ),
        };
  const holdSpin: DraftHoldSpinConfig | undefined =
    draft.holdSpin === undefined
      ? undefined
      : {
          ...draft.holdSpin,
          entryThreshold: Math.max(
            1,
            Math.min(draft.holdSpin.entryThreshold, activeCount),
          ),
        };

  // 5. Overridden child modes
  let modeOverrides: Record<string, ModeOverride> | undefined;
  if (draft.modeOverrides !== undefined) {
    modeOverrides = {};
    for (const [modeId, override] of Object.entries(draft.modeOverrides)) {
      const nextOverride: {
        -readonly [K in keyof ModeOverride]?: ModeOverride[K];
      } = {};
      if (override.reels !== undefined) {
        const modeStrips = migrateStrips(
          override.reels.strips,
          dimensions.reels,
          fallbackSymbol,
        );
        const modeLockedStops = override.reels.lockedStops?.filter(
          ({ reel, stop }) =>
            reel >= 0 &&
            reel < dimensions.reels &&
            stop >= 0 &&
            stop < (modeStrips[reel]?.length ?? 0),
        );
        const modeConstraints = override.reels.reelConstraints
          ?.filter(({ reel }) => reel >= 0 && reel < dimensions.reels)
          .map((entry) => structuredClone(entry));
        const modeReelWeights = migrateReelWeights(
          override.reels.reelWeights,
          modeStrips,
          prevHeights,
          nextHeights,
          prevDimensions.rows,
          dimensions.rows,
        );
        nextOverride.reels = {
          source: override.reels.source,
          strips: modeStrips,
          ...(override.reels.cellWeights !== undefined && {
            cellWeights: override.reels.cellWeights.map(([id, w]) => [id, w]),
          }),
          ...(modeReelWeights !== undefined && {
            reelWeights: modeReelWeights,
          }),
          ...(modeLockedStops !== undefined && {
            lockedStops: modeLockedStops,
          }),
          ...(modeConstraints !== undefined && {
            reelConstraints: modeConstraints,
          }),
        };
      }
      if (override.paytable !== undefined) {
        nextOverride.paytable = migrateAwardsAndPaytable(
          override.paytable.awards,
          override.paytable.paytable,
          dimensions.reels,
        );
      }
      if (override.winRules !== undefined) {
        nextOverride.winRules = migrateWinRulesBody(
          override.winRules,
          dimensions,
          effectiveLayout,
          activePositions,
        );
      }
      if (override.lines !== undefined) {
        const effectiveModeRules = nextOverride.winRules ?? winRules;
        const modeHasLineRule =
          effectiveModeRules === undefined ||
          effectiveModeRules.rules.some((rule) => rule.kind === "line");
        nextOverride.lines = migrateLinesList(
          override.lines,
          dimensions,
          nearestActiveRow,
          modeHasLineRule,
        );
      }
      if (override.gridEffects !== undefined) {
        nextOverride.gridEffects =
          override.gridEffects === null
            ? null
            : migrateGridEffectsConfig(
                override.gridEffects,
                dimensions,
                effectiveLayout,
                nearestActiveRow,
                firstActiveCell,
              );
      }
      if (Object.keys(nextOverride).length > 0) {
        modeOverrides[modeId] = nextOverride;
      }
    }
  }

  const wagerModes: readonly DraftWagerMode[] | undefined =
    draft.wagerModes === undefined
      ? undefined
      : draft.wagerModes.map((mode) => {
          if (mode.kind !== "ante-bet" || !mode.triggerOverrides) return mode;
          const clamped: Record<string, number> = {};
          for (const [featId, threshold] of Object.entries(
            mode.triggerOverrides,
          )) {
            clamped[featId] = Math.max(1, Math.min(threshold, activeCount));
          }
          return { ...mode, triggerOverrides: clamped };
        });

  const migrated: LinesDraft = {
    ...(!isDefaultDimensions(dimensions) && { dimensions }),
    ...(draft.maximumReturnPolicy !== undefined && {
      maximumReturnPolicy: draft.maximumReturnPolicy,
    }),
    symbols: draft.symbols,
    ...(reelConstraints !== undefined && { reelConstraints }),
    strips,
    lines,
    awards: basePay.awards,
    ...(basePay.paytable !== undefined && { paytable: basePay.paytable }),
    ...(winRules !== undefined && { winRules }),
    ...(freeSpins !== undefined && { freeSpins }),
    ...(draft.autoFreeSpinsWinRules !== undefined && {
      autoFreeSpinsWinRules: draft.autoFreeSpinsWinRules,
    }),
    ...(holdSpin !== undefined && { holdSpin }),
    ...(draft.autoHoldSpinWinRules !== undefined && {
      autoHoldSpinWinRules: draft.autoHoldSpinWinRules,
    }),
    ...(gridEffects !== undefined && { gridEffects }),
    ...(draft.autoGridEffectsWinRules !== undefined && {
      autoGridEffectsWinRules: draft.autoGridEffectsWinRules,
    }),
    ...(lockedStops !== undefined && { lockedStops }),
    ...(draft.source !== undefined && { source: draft.source }),
    ...(draft.cellWeights !== undefined && { cellWeights: draft.cellWeights }),
    ...(reelWeights !== undefined && { reelWeights }),
    ...(modeOverrides !== undefined &&
      Object.keys(modeOverrides).length > 0 && { modeOverrides }),
    ...(wagerModes !== undefined && { wagerModes }),
    ...(draft.activeWagerModeId !== undefined && {
      activeWagerModeId: draft.activeWagerModeId,
    }),
    ...(draft.wagerTargets !== undefined && {
      wagerTargets: draft.wagerTargets,
    }),
    ...(draft.themeKit !== undefined && { themeKit: draft.themeKit }),
    targets: draft.targets,
  };

  const validated = decodeLinesDraft(migrated);
  resolveLinesMath(linesAuthoringJson(validated));
  return validated;
}

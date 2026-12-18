import {
  composedEvaluatorVersion,
  defaultDimensions,
  maxComposedSteps,
  maxFeatureMultiplier,
  sortFeatures,
  stepOns,
  triggerTimings,
} from "../round-contract/composed";
import type {
  FeatureConfig,
  StepOn,
  TriggerTiming,
} from "../round-contract/composed";
import { readFreeSpins } from "../round-contract/free-spins";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import {
  gridCascadeLimit,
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
  isActive,
  readLayout,
  topologyEvaluatorVersion,
  usesTopology,
} from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import {
  classicWinRules,
  readWinRulesV8,
  winRulesVersion,
} from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import { decodeMix } from "../targets/live-mix-draft";
import type { TargetDraft } from "../targets/live-mix-display";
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
import { decodeReelWeights } from "./reel-weighting";
import type { ReelWeighting } from "./reel-weighting";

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
  return next;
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
  return next;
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
  };
}

function splitWinRulesLayout(raw: unknown): {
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

function decodeDraftFreeSpins(input: unknown): DraftFreeSpinsConfig {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedDraftFreeSpinsKeys.has(key)) {
      throw new Error(`Unsupported Free Spins setting “${key}”.`);
    }
  }
  const base = readFreeSpins({
    modeId: wire.modeId,
    symbolId: wire.symbolId,
    entryThreshold: wire.entryThreshold,
    retriggerThreshold: wire.retriggerThreshold,
    initialSpins: wire.initialSpins,
    retriggerSpins: wire.retriggerSpins,
    initialMultiplier: wire.initialMultiplier,
    multiplierIncrement: wire.multiplierIncrement,
  });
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
  return {
    ...base,
    ...(priority !== undefined && { priority }),
    ...(timing !== undefined && timing !== "initial" && { timing }),
    ...(stepOn !== undefined && stepOn !== "spin" && { stepOn }),
    ...(resetPerSpin && { resetPerSpin: true }),
    ...(wire.multiplyCoins === true && { multiplyCoins: true }),
  };
}

function decodeDraftHoldSpin(input: unknown): DraftHoldSpinConfig {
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
  const entryThreshold = integer(wire.entryThreshold, 1, 15);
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
): FeatureConfig {
  const stepOn = freeSpins.stepOn ?? "spin";
  const resetPerSpin =
    stepOn === "cascade" ? Boolean(freeSpins.resetPerSpin) : false;
  return {
    modeId: freeSpins.modeId,
    priority: freeSpins.priority ?? 0,
    trigger: {
      symbolId: freeSpins.symbolId,
      from: [linesMode.id],
      entryThreshold: freeSpins.entryThreshold,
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

function holdSpinFeatureConfig(holdSpin: DraftHoldSpinConfig): FeatureConfig {
  const stepOn = holdSpin.stepOn ?? "spin";
  const resetPerSpin =
    stepOn === "cascade" ? Boolean(holdSpin.resetPerSpin) : false;
  return {
    modeId: holdSpin.modeId,
    priority: holdSpin.priority,
    trigger: {
      symbolId: holdSpin.symbolId,
      from: [linesMode.id],
      entryThreshold: holdSpin.entryThreshold,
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

export function linesAuthoringJson({
  winRules,
  ...draft
}: Omit<LinesDraft, "winRules"> & { readonly winRules?: unknown }) {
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

  // Feature drafts cut over to Evaluator 8. Base-only games (with no active
  // features or gridEffects) stay on fast single-spin evaluators (1, 3, 4, 6),
  // and overrides belonging to disabled feature modes never enter canonical math.
  const useComposed =
    freeSpins !== undefined ||
    holdSpin !== undefined ||
    gridEffects !== undefined;
  if (useComposed) {
    const split = splitWinRulesLayout(winRules);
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
      dimensions: defaultDimensions,
      ...(split.layout !== undefined && { layout: split.layout }),
      winRules: split.winRules,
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

function decodeStrips(input: unknown, enabled: ReadonlySet<string>) {
  const strips = list(input, 5, (strip) =>
    list(strip, 4096, (id) => text(id, 64)),
  );
  if (
    strips.length !== 5 ||
    strips.some(
      (strip) => !strip.length || strip.some((id) => !enabled.has(id)),
    )
  )
    throw new Error("invalid strip");
  return strips;
}

function decodeLinesList(input: unknown): DraftLine[] {
  const lines = list(input, maxDraftLines, (entry) => {
    const line = record(entry);
    const id = text(line.id, 64);
    const rows = list(line.rows, 5, (row) => integer(row, 0, 2));
    if (!/^[A-Za-z0-9_.-]+$/u.test(id) || rows.length !== 5)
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
  if (new Set(active.map(({ rows }) => rows.join(""))).size !== active.length)
    throw new Error("This path already matches an enabled line.");
  return lines;
}

function decodeAwardsList(input: unknown): LinesAward[] {
  return list(input, 640, (entry) => {
    const award = record(entry);
    return {
      symbolId: text(award.symbolId, 64),
      count: integer(award.count, 1, 5),
      multiplier: text(award.multiplier, 64),
    };
  });
}

function decodeLockedStops(input: unknown, strips: LinesDraft["strips"]) {
  if (input === undefined) return [];
  const locks = list(input, 5 * 4096, (entry) => {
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
): ModeReelsOverride {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedReelsOverrideKeys.has(key))
      throw new Error(`Unsupported reels override setting “${key}”.`);
  }
  const source = decodeReelSource(wire.source);
  const strips = decodeStrips(wire.strips, enabled);
  const cellWeights = decodeCellWeights(wire.cellWeights, { symbols });
  const reelWeights = decodeReelWeights(wire.reelWeights, { symbols, strips });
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
): ModePaytableOverride {
  const wire = record(input);
  for (const key of Object.keys(wire)) {
    if (!allowedPaytableOverrideKeys.has(key))
      throw new Error(`Unsupported paytable override setting “${key}”.`);
  }
  const awards = decodeAwardsList(wire.awards);
  const paytable =
    wire.paytable === undefined
      ? undefined
      : decodePaytable(wire.paytable, { ...baseDraft, awards });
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
  layout: Layout | undefined,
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
        decodeModeReelsOverride(entry.reels, baseDraft.symbols, enabled),
      );
    }
    if (entry.paytable !== undefined) {
      decoded.paytable = withModeSectionError(modeId, "paytable", () =>
        decodeModePaytableOverride(entry.paytable, baseDraft),
      );
    }
    if (entry.lines !== undefined) {
      decoded.lines = withModeSectionError(modeId, "lines", () =>
        decodeLinesList(entry.lines),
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
              defaultDimensions,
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

function validateResolvedChildModes(
  draft: LinesDraft,
  modeOverrides: Record<string, ModeOverride>,
  layout: Layout | undefined,
  baseWinRulesRaw: unknown,
): Record<string, ModeOverride> {
  const modeIds = new Set<string>(Object.keys(modeOverrides));
  if (draft.freeSpins) modeIds.add(draft.freeSpins.modeId);
  if (draft.holdSpin) modeIds.add(draft.holdSpin.modeId);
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
          defaultDimensions,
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
          defaultDimensions,
          layout,
        );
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
  const maximumReturnPolicy = readMaximumReturnPolicy(wire.maximumReturnPolicy);
  const symbols = list(wire.symbols, 128, decodeSymbol);
  if (new Set(symbols.map(({ id }) => id)).size !== symbols.length)
    throw new Error("Symbol IDs must be unique.");
  const enabled = new Set(
    symbols.filter((symbol) => symbol.enabled).map(({ id }) => id),
  );
  // Validate the stored strips even while another source supplies the odds.
  const strips = decodeStrips(wire.strips, enabled);
  const lines = decodeLinesList(wire.lines);
  const awards = decodeAwardsList(wire.awards);
  const reelConstraints = decodeReelConstraints(wire.reelConstraints, {
    symbols,
    strips,
  });
  const baseDraft: LinesDraft = {
    symbols,
    strips,
    lines,
    awards,
    reelConstraints,
    source: decodeReelSource(wire.source),
    cellWeights: decodeCellWeights(wire.cellWeights, { symbols }),
    reelWeights: decodeReelWeights(wire.reelWeights, { symbols, strips }),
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
      : decodeDraftFreeSpins(wire.freeSpins);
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
      : decodeDraftHoldSpin(wire.holdSpin);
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
  const rawLayout = splitWinRulesLayout(wire.winRules).layout;
  const parsedLayout =
    rawLayout === undefined
      ? undefined
      : readLayout(rawLayout, defaultDimensions);

  const decodedOverrides = decodeModeOverridesMap(
    wire.modeOverrides,
    baseDraft,
    enabled,
    enabledSymbolIds,
    parsedLayout,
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
          defaultDimensions,
          parsedLayout,
        );

  const validatedOverrides = validateResolvedChildModes(
    {
      ...baseDraft,
      ...(freeSpins && { freeSpins }),
      ...(holdSpin && { holdSpin }),
      ...(gridEffects !== undefined && { gridEffects }),
      ...(Object.keys(decodedOverrides).length > 0 && {
        modeOverrides: decodedOverrides,
      }),
    },
    decodedOverrides,
    parsedLayout,
    wire.winRules,
  );

  const hasOverrides = Object.keys(validatedOverrides).length > 0;
  const resolvedMath = resolveLinesMath(
    linesAuthoringJson({
      ...baseDraft,
      ...(freeSpins && { freeSpins }),
      ...(holdSpin && { holdSpin }),
      ...(gridEffects !== undefined && { gridEffects }),
      ...(hasOverrides && { modeOverrides: validatedOverrides }),
      winRules: wire.winRules,
    }),
  );
  const resolvedWinRules: WinRules | undefined = resolvedMath.composed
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
      paytable: decodePaytable(wire.paytable, baseDraft),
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

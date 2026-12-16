import { decodePaytable, remapPayRules } from "./paytable-model";
import type { PaytableSettings } from "./paytable-model";
import { freeSpinsVersion, readFreeSpins } from "../round-contract/free-spins";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import {
  gridEffectsVersion,
  readGridEffects,
} from "../round-contract/grid-effects";
import type { GridEffectsConfig } from "../round-contract/grid-effects";
import { classicWinRules, winRulesVersion } from "../round-contract/win-rules";
import {
  topologyEvaluatorVersion,
  usesTopology,
} from "../round-contract/topology";
import type { WinRules } from "../round-contract/win-rules";
import { resolveLinesMath } from "../round-contract/resolution";
import { independentEvaluatorVersion } from "../round-contract/independent";
import {
  readMaximumReturnPolicy,
  type MaximumReturnPolicy,
} from "../round-contract/maximum-return";
import { decodeMix } from "../targets/live-mix-draft";
import type { TargetDraft } from "../targets/live-mix-display";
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

interface LinesAward {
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

export interface LinesDraft extends TargetDraft {
  readonly maximumReturnPolicy?: MaximumReturnPolicy;
  readonly symbols: readonly LinesSymbol[];
  readonly reelConstraints?: readonly ReelConstraints[];
  readonly strips: readonly (readonly string[])[];
  readonly lines: readonly DraftLine[];
  readonly awards: readonly LinesAward[];
  readonly paytable?: PaytableSettings;
  readonly winRules?: WinRules;
  readonly freeSpins?: FreeSpinsConfig;
  readonly featureWeights?: CellWeights;
  readonly autoFreeSpinsWinRules?: true;
  readonly gridEffects?: GridEffectsConfig;
  readonly autoGridEffectsWinRules?: true;
  readonly lockedStops?: readonly ReelStop[];
  readonly source?: ReelSource;
  readonly cellWeights?: CellWeights;
  readonly reelWeights?: readonly ReelWeighting[];
}

export function withoutFreeSpins(draft: LinesDraft): LinesDraft {
  const next = { ...draft };
  if (next.autoFreeSpinsWinRules) delete next.winRules;
  delete next.autoFreeSpinsWinRules;
  delete next.freeSpins;
  delete next.featureWeights;
  return next;
}

export function withoutGridEffects(draft: LinesDraft): LinesDraft {
  const next = { ...draft };
  if (next.autoGridEffectsWinRules) delete next.winRules;
  delete next.autoGridEffectsWinRules;
  delete next.gridEffects;
  return next;
}

export interface ReelStop {
  readonly reel: number;
  readonly stop: number;
}

export const linesMode = { id: "base", label: "Base game" };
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

export function linesAuthoringJson({
  winRules,
  ...draft
}: Omit<LinesDraft, "winRules"> & { readonly winRules?: unknown }) {
  const { freeSpins, featureWeights, gridEffects } = draft;
  const independent = draft.source === "independent";
  const sourceVersion = independent ? independentEvaluatorVersion : 1;
  return JSON.stringify({
    version: 1,
    evaluatorVersion: gridEffects
      ? gridEffectsVersion
      : freeSpins
        ? freeSpinsVersion
        : winRules === undefined
          ? sourceVersion
          : usesTopology(winRules)
            ? topologyEvaluatorVersion
            : winRulesVersion,
    winRules,
    freeSpins,
    gridEffects,
    maximumReturnPolicy: draft.maximumReturnPolicy,
    streamVersion: 1,
    id: "orchard-lines",
    modeId: linesMode.id,
    modes: [
      {
        id: linesMode.id,
        symbols: draft.symbols
          .filter(({ enabled }) => enabled)
          .map(({ id }) => id),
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
      },
      ...(freeSpins
        ? [
            {
              id: freeSpins.modeId,
              parent: linesMode.id,
              ...(featureWeights && {
                independentWeights: featureWeights.filter(
                  ([, weight]) => weight > 0,
                ),
              }),
            },
          ]
        : []),
    ],
  });
}

function decodeLockedStops(input: unknown, strips: LinesDraft["strips"]) {
  if (input === undefined) return [];
  const locks = list(input, 5 * 4096, (input) => {
    const position = record(input);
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

export function decodeLinesDraft(input: unknown): LinesDraft {
  const wire = record(input);
  const maximumReturnPolicy = readMaximumReturnPolicy(wire.maximumReturnPolicy);
  const symbols = list(wire.symbols, 128, decodeSymbol);
  if (new Set(symbols.map(({ id }) => id)).size !== symbols.length)
    throw new Error("Symbol IDs must be unique.");
  const strips = list(wire.strips, 5, (strip) =>
    list(strip, 4096, (id) => text(id, 64)),
  );
  // Validate the stored strips even while another source supplies the odds.
  const enabled = new Set(
    symbols.filter((symbol) => symbol.enabled).map(({ id }) => id),
  );
  if (
    strips.length !== 5 ||
    strips.some(
      (strip) => !strip.length || strip.some((id) => !enabled.has(id)),
    )
  )
    throw new Error("invalid strip");
  const lines = list(wire.lines, maxDraftLines, (input) => {
    const line = record(input);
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
  const awards = list(wire.awards, 640, (input) => {
    const award = record(input);
    return {
      symbolId: text(award.symbolId, 64),
      count: integer(award.count, 1, 5),
      multiplier: text(award.multiplier, 64),
    };
  });
  const reelConstraints = decodeReelConstraints(wire.reelConstraints, {
    symbols,
    strips,
  });
  const draft = {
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
    draft.source === "independent" &&
    !cellWeightRows(draft).some(([, weight]) => weight > 0)
  )
    throw new Error("Enter at least one positive independent weight.");
  const freeSpins =
    wire.freeSpins === undefined ? undefined : readFreeSpins(wire.freeSpins);
  if (freeSpins && freeSpins.modeId !== "free-spins")
    throw new Error("Invalid Free Spins mode ID.");
  if (freeSpins) {
    if (wire.winRules === undefined)
      throw new Error(
        "Free Spins need Win Rules. Enable classic Win Rules or also adopt Paytable and win rules.",
      );
    if (usesTopology(wire.winRules))
      throw new Error(
        "Free Spins require the classic 5×3 layout. Switch layouts in Win Rules before adding Free Spins.",
      );
    if (!enabled.has(freeSpins.symbolId))
      throw new Error(
        "Enable the Free Spins trigger symbol in Symbols, or choose an enabled trigger in the source revision.",
      );
  }
  if (wire.featureWeights !== undefined && !freeSpins)
    throw new Error("Enable Free Spins before overriding its distribution.");
  const featureWeights =
    wire.featureWeights === undefined
      ? undefined
      : decodeCellWeights(wire.featureWeights, { symbols });
  if (wire.gridEffects !== undefined && wire.winRules === undefined)
    throw new Error(
      "Grid Effects need Win Rules. Enable Win Rules or also adopt Paytable and win rules.",
    );
  const features = {
    ...(freeSpins && { freeSpins }),
    ...(featureWeights && { featureWeights }),
    ...(wire.gridEffects !== undefined && {
      gridEffects: readGridEffects(wire.gridEffects),
    }),
  };
  const { winRules } = resolveLinesMath(
    linesAuthoringJson({ ...draft, ...features, winRules: wire.winRules }),
  );
  return {
    ...draft,
    ...features,
    ...(winRules !== undefined && { winRules }),
    ...(wire.autoFreeSpinsWinRules === true &&
      freeSpins &&
      JSON.stringify(winRules) === JSON.stringify(classicWinRules) && {
        autoFreeSpinsWinRules: true,
      }),
    ...(wire.autoGridEffectsWinRules === true &&
      features.gridEffects &&
      JSON.stringify(winRules) === JSON.stringify(classicWinRules) && {
        autoGridEffectsWinRules: true,
      }),
    lockedStops: decodeLockedStops(wire.lockedStops, strips),
    ...(wire.paytable !== undefined && {
      paytable: decodePaytable(wire.paytable, draft),
    }),
  };
}

export function symbolReferences(draft: LinesDraft, id: string) {
  const stops = draft.strips.map((strip) =>
    strip.flatMap((symbolId, index) => (symbolId === id ? [index + 1] : [])),
  );
  const awards = draft.awards.filter(({ symbolId }) => symbolId === id);
  return {
    stops,
    awards,
    stopCount: stops.reduce((sum, reel) => sum + reel.length, 0),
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
  if (
    draft.gridEffects?.refill.some(([symbol]) => symbol === id) ||
    draft.gridEffects?.actions.some(
      ({ select }) => select.kind === "symbol" && select.id === id,
    )
  )
    throw new Error(
      "Remove this symbol from Grid Effects before disabling or deleting it.",
    );
  const { stopCount, awards } = symbolReferences(draft, id);
  if (
    draft.lockedStops?.some(
      ({ reel, stop }) => draft.strips[reel]?.[stop] === id,
    )
  )
    throw new Error("Unlock this symbol's reel stops before removing it.");
  assertSymbolRemapCounts(draft, id, replacement);
  const symbols = draft.symbols.flatMap((item) => {
    if (item.id !== id) return [item];
    return action === "disable" ? [{ ...item, enabled: false }] : [];
  });
  const sources = {
    ...(draft.featureWeights && {
      featureWeights: draft.featureWeights.filter(
        ([symbolId]) => symbolId !== id,
      ),
    }),
    cellWeights:
      draft.cellWeights?.filter(([symbolId]) => symbolId !== id) ?? [],
    reelWeights:
      draft.reelWeights?.map(({ reel, rows }) => ({
        reel,
        rows: rows.filter(({ symbolId }) => symbolId !== id),
      })) ?? [],
  };
  if (!stopCount && !awards.length)
    return {
      ...draft,
      ...sources,
      symbols,
      ...(draft.paytable && {
        paytable: remapPayRules(
          draft.paytable,
          id,
          replacement,
          new Set(),
          action,
        ),
      }),
    };
  if (
    replacement === id ||
    !draft.symbols.some((item) => item.id === replacement && item.enabled)
  )
    throw new Error(
      "Choose an enabled replacement for the reel stops and awards.",
    );
  const occupied = new Set(
    symbolReferences(draft, replacement).awards.map(({ count }) => count),
  );
  const moved = new Set(
    awards
      .filter(({ count }) => !occupied.has(count))
      .map(({ count }) => count),
  );
  return {
    ...draft,
    ...sources,
    symbols,
    strips: draft.strips.map((strip) =>
      strip.map((value) => (value === id ? replacement : value)),
    ),
    awards: draft.awards.flatMap((award) => {
      if (award.symbolId !== id) return [award];
      return occupied.has(award.count)
        ? []
        : [{ ...award, symbolId: replacement }];
    }),
    ...(draft.paytable && {
      paytable: remapPayRules(draft.paytable, id, replacement, moved, action),
    }),
  };
}

export function autoSetting(
  value: number,
  range: typeof weightRange,
): SymbolSetting {
  return { ...range, value, policy: "Auto" };
}

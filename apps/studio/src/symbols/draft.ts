import { requireContract, SymbolContractError } from "./errors";
import { formatDecimalUnits, parseDecimalUnits } from "./exact";
import {
  parseSymbolForecastRequest,
  parseSymbolRunSpec,
  SYMBOL_PAYLINE_BOUNDS,
} from "./model";
import {
  affectedTierIds,
  createPaylineDraft,
  validatePaylines,
} from "./paylines/payline-draft";
import type {
  PaylineDraft,
  PaylineDirection,
  PaylineMode,
} from "./paylines/payline-draft";
import { sameSymbolValue } from "./results";
import { SYMBOL_VERSIONS } from "./types";
import type {
  SymbolForecastRequest,
  SymbolRules,
  SymbolRunSpec,
  SymbolVolatility,
} from "./types";

export interface SymbolDraftTier {
  readonly id: string;
  readonly count: string;
  readonly award: string;
}

export interface SymbolDraftEntry {
  readonly id: string;
  readonly name: string;
  readonly art: string;
  readonly weight: string;
  readonly tiers: Readonly<Record<PaylineMode, readonly SymbolDraftTier[]>>;
}

/** Keep the entire draft in the host's Undo history to restore both modes. */
export interface SymbolDraft {
  readonly mode: PaylineMode;
  readonly paylines: PaylineDraft;
  readonly symbols: readonly SymbolDraftEntry[];
  readonly seed: string;
  readonly budget: string;
  readonly poolSize: string;
  readonly rtp: string;
  readonly hitRate: string;
  readonly volatility: SymbolVolatility;
  readonly originalVariant?: SymbolRunSpec;
  readonly quotas:
    | { readonly mode: "fitted" }
    | {
        readonly mode: "explicit";
        readonly counts: readonly {
          readonly key: string;
          readonly count: string;
        }[];
      };
}

export type SymbolDraftResult<T> =
  | { readonly valid: true; readonly value: T }
  | { readonly valid: false; readonly issue: SymbolContractError };

const wireDirection = {
  "left-to-right": "left",
  "right-to-left": "right",
  both: "both",
} as const satisfies Record<PaylineDirection, string>;

const editorDirection = {
  left: "left-to-right",
  right: "right-to-left",
  both: "both",
} as const;

export function createSymbolDraft(
  spec: SymbolRunSpec,
  separator: "." | "," = ".",
): SymbolDraft {
  const { model } = spec;
  const { rules } = model;
  const mode = rules.mode === "lines" ? "lines" : "any-pays";
  const geometry = createPaylineDraft(
    { columns: model.columns, rows: model.rows },
    SYMBOL_PAYLINE_BOUNDS,
  );
  const paylines: PaylineDraft =
    rules.mode === "lines"
      ? {
          ...geometry,
          direction: editorDirection[rules.direction],
          paths: rules.paths.map((rows, index) => ({
            rows: [...rows],
            id: "line-" + (index + 1),
          })),
          selectedId: "line-1",
          origin: null,
          edited: true,
          nextPathId: rules.paths.length + 1,
        }
      : geometry;
  return {
    mode,
    paylines,
    symbols: model.symbols.map(({ id, name, art, weight, tiers }) => {
      const authored = tiers.map(({ count, award }) => ({
        id: id + "-" + mode + "-" + count,
        count: String(count),
        award: formatDecimalUnits(award, 2, separator),
      }));
      return {
        id,
        name,
        art,
        weight: String(weight),
        tiers: {
          lines: mode === "lines" ? authored : [],
          "any-pays": mode === "any-pays" ? authored : [],
        },
      };
    }),
    seed: String(spec.seed),
    budget: String(spec.budget),
    poolSize: String(spec.poolSize),
    rtp: formatDecimalUnits(spec.rtpMicros, 6, separator),
    hitRate: formatDecimalUnits(spec.hitMicros, 6, separator),
    volatility: spec.volatility,
    ...(spec.fitBasis ? { originalVariant: structuredClone(spec) } : {}),
    quotas:
      spec.quotas.mode === "fitted"
        ? spec.quotas
        : {
            mode: "explicit",
            counts: spec.quotas.counts.map(({ key, count }) => ({
              key,
              count: String(count),
            })),
          },
  };
}

/** Returns incompatible tier IDs for active and dormant modes after a grid edit. */
export function symbolTiersAffectedByGrid(
  draft: SymbolDraft,
): readonly string[] {
  const tiers = draft.symbols.flatMap((symbol) =>
    (["lines", "any-pays"] as const).flatMap((mode) =>
      symbol.tiers[mode]
        .filter(({ count }) => /^[0-9]+(?![\s\S])/u.test(count))
        .map(({ id, count }) => ({ id, mode, minCount: Number(count) })),
    ),
  );
  return affectedTierIds({ ...draft.paylines, tiers });
}

function rulesFromDraft(draft: SymbolDraft): SymbolRules {
  if (draft.mode === "any-pays") return { mode: "any" };
  const { paths, issues } = validatePaylines(
    draft.paylines,
    SYMBOL_PAYLINE_BOUNDS,
  );
  const first = issues[0];
  const pointer =
    first && "lineNumber" in first
      ? "/model/rules/paths/" + (first.lineNumber - 1)
      : "/model/rules/paths";
  requireContract(
    paths,
    pointer,
    "Repair the active paths or replace their template.",
    "invalid_draft",
  );
  return {
    mode: "lines",
    direction: wireDirection[draft.paylines.direction],
    paths: paths.map(({ rows }) => rows),
  };
}

function modelFromDraft(
  draft: SymbolDraft,
  separator: "." | ",",
): SymbolForecastRequest {
  return {
    versions: SYMBOL_VERSIONS,
    model: {
      ...draft.paylines.dimensions,
      rules: rulesFromDraft(draft),
      symbols: draft.symbols.map((symbol, index) => {
        const path = "/model/symbols/" + index;
        return {
          id: symbol.id,
          name: symbol.name,
          art: symbol.art,
          weight: parseDecimalUnits(
            symbol.weight,
            0,
            10000,
            ".",
            path + "/weight",
          ),
          tiers: symbol.tiers[draft.mode].map(({ count, award }, tier) => ({
            count: parseDecimalUnits(
              count,
              0,
              40,
              ".",
              path + "/tiers/" + tier + "/count",
            ),
            award: parseDecimalUnits(
              award,
              2,
              100_000_000,
              separator,
              path + "/tiers/" + tier + "/award",
            ),
          })),
        };
      }),
    },
  };
}

function validateDraft<T>(prepare: () => T): SymbolDraftResult<T> {
  try {
    return { valid: true, value: prepare() };
  } catch (error) {
    if (error instanceof SymbolContractError)
      return { valid: false, issue: error };
    throw error;
  }
}

export function prepareSymbolForecast(
  draft: SymbolDraft,
  separator: "." | "," = ".",
): SymbolDraftResult<SymbolForecastRequest> {
  return validateDraft(() =>
    parseSymbolForecastRequest(
      JSON.stringify(modelFromDraft(draft, separator)),
    ),
  );
}

export function prepareSymbolPlan(
  draft: SymbolDraft,
  separator: "." | "," = ".",
): SymbolDraftResult<SymbolRunSpec> {
  return validateDraft(() => {
    const spec: SymbolRunSpec = {
      ...modelFromDraft(draft, separator),
      seed: parseDecimalUnits(draft.seed, 0, 0xffffffff, ".", "/seed"),
      budget: parseDecimalUnits(draft.budget, 0, 500_000, ".", "/budget"),
      poolSize: parseDecimalUnits(draft.poolSize, 0, 500_000, ".", "/poolSize"),
      rtpMicros: parseDecimalUnits(
        draft.rtp,
        6,
        15_000_000_000,
        separator,
        "/rtpMicros",
      ),
      hitMicros: parseDecimalUnits(
        draft.hitRate,
        6,
        100_000_000,
        separator,
        "/hitMicros",
      ),
      volatility: draft.volatility,
      quotas:
        draft.quotas.mode === "fitted"
          ? draft.quotas
          : {
              mode: "explicit",
              counts: draft.quotas.counts.map(({ key, count }, index) => ({
                key,
                count: parseDecimalUnits(
                  count,
                  0,
                  500_000,
                  ".",
                  "/quotas/counts/" + index + "/count",
                ),
              })),
            },
    };
    const original = draft.originalVariant;
    const fitBasis = original?.fitBasis;
    return parseSymbolRunSpec(
      JSON.stringify(
        original &&
          fitBasis &&
          sameSymbolValue(mathInputs(spec), mathInputs(original))
          ? { ...spec, fitBasis }
          : spec,
      ),
    );
  });
}

function mathInputs(spec: SymbolRunSpec) {
  return {
    versions: spec.versions,
    model: {
      ...spec.model,
      symbols: spec.model.symbols
        .map(({ id, weight, tiers }) => ({ id, weight, tiers }))
        .sort((left, right) =>
          left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
        ),
    },
    seed: spec.seed,
    budget: spec.budget,
    poolSize: spec.poolSize,
    rtpMicros: spec.rtpMicros,
    hitMicros: spec.hitMicros,
    volatility: spec.volatility,
    quotas: spec.quotas,
  };
}

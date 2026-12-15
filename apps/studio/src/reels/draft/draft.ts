import { requireContract, SymbolContractError } from "../../symbols/errors";
import { formatDecimalUnits, parseDecimalUnits } from "../../symbols/exact";
import {
  dimensionIssue,
  editPaylines,
  validatePaylines,
} from "../../symbols/paylines/payline-draft";
import type {
  GridDimensions,
  PaylineAction,
  PaylineDraft,
} from "../../symbols/paylines/payline-draft";
import type { SymbolVolatility } from "../../symbols/types";
import type { ReelStrips } from "../editor/reel-edits";
import {
  readReelForecastRequest,
  readReelRunSpec,
  REEL_VERSIONS,
} from "./wire";
import type { ReelRunSpec } from "./wire";
import { runIdentityInput } from "./identity";

export const REEL_BOUNDS = {
  maxColumns: 8,
  maxRows: 8,
  maxCells: 40,
  maxLines: 64,
};

const directionToWire = {
  "left-to-right": "left",
  "right-to-left": "right",
  both: "both",
} as const;
const directionFromWire = {
  left: "left-to-right",
  right: "right-to-left",
  both: "both",
} as const;

export interface RawReelSymbol {
  readonly id: string;
  readonly name: string;
  readonly art: string;
  readonly tiers: readonly { readonly count: string; readonly award: string }[];
}

export interface RawReelDraft {
  readonly strips: ReelStrips;
  readonly symbols: readonly RawReelSymbol[];
  readonly mode: "lines" | "any";
  readonly lines: PaylineDraft;
  readonly seed: string;
  readonly budget: string;
  readonly poolSize: string;
  readonly rtp: string;
  readonly hit: string;
  readonly volatility: SymbolVolatility;
  readonly quotaMode: "fitted" | "explicit";
  readonly quotas: readonly { readonly key: string; readonly count: string }[];
  readonly reconciledKeys?: readonly string[];
  readonly originalVariant?: {
    readonly basis: NonNullable<ReelRunSpec["fitBasis"]>;
    readonly original: string;
  };
}

export interface DraftHistory {
  readonly past: readonly RawReelDraft[];
  readonly present: RawReelDraft;
  readonly future: readonly RawReelDraft[];
}

export function commitDraft(
  history: DraftHistory,
  present: RawReelDraft,
): DraftHistory {
  if (history.present === present) return history;
  return { past: [...history.past, history.present], present, future: [] };
}

export function undoDraft(history: DraftHistory): DraftHistory {
  const present = history.past.at(-1);
  if (!present) return history;
  return {
    past: history.past.slice(0, -1),
    present,
    future: [history.present, ...history.future],
  };
}

export function redoDraft(history: DraftHistory): DraftHistory {
  const present = history.future[0];
  if (!present) return history;
  return {
    past: [...history.past, history.present],
    present,
    future: history.future.slice(1),
  };
}

export function openReelDraft(spec: ReelRunSpec): RawReelDraft {
  const {
    model,
    quotas,
    seed,
    budget,
    poolSize,
    volatility,
    rtpMicros,
    hitMicros,
    fitBasis,
    ...versions
  } = spec;
  const dimensions = { columns: model.columns, rows: model.rows };
  const rules = model.rules;
  const paths = (
    rules.mode === "lines"
      ? rules.paths
      : [Array.from({ length: model.columns }, () => 0)]
  ).map((rows, index) => ({ id: `line-${index + 1}`, rows }));
  return {
    strips: model.strips.map((strip) =>
      strip.map((index) => model.symbols[index]?.id ?? ""),
    ),
    symbols: model.symbols.map(({ tiers, ...symbol }) => ({
      ...symbol,
      tiers: tiers.map(({ count, award }) => ({
        count: String(count),
        award: formatDecimalUnits(award, 2),
      })),
    })),
    mode: rules.mode,
    lines: {
      dimensions,
      direction:
        rules.mode === "lines" ? directionFromWire[rules.direction] : "both",
      paths,
      selectedId: paths[0]?.id ?? null,
      origin: null,
      edited: false,
      tiers: [],
      nextPathId: paths.length + 1,
    },
    seed: String(seed),
    budget: String(budget),
    poolSize: String(poolSize),
    rtp: formatDecimalUnits(rtpMicros, 6),
    hit: formatDecimalUnits(hitMicros, 6),
    volatility,
    quotaMode: quotas.mode,
    quotas:
      quotas.mode === "explicit"
        ? quotas.counts.map(({ key, count }) => ({ key, count: String(count) }))
        : [],
    ...(fitBasis &&
      quotas.mode === "explicit" && {
        originalVariant: {
          basis: fitBasis,
          original: runIdentityInput(
            {
              ...versions,
              model,
              quotas,
              seed,
              budget,
              poolSize,
              volatility,
              rtpMicros,
              hitMicros,
            },
            quotas.counts,
            [],
          ),
        },
      }),
  };
}

function units(
  text: string,
  places: number,
  max: number,
  path: string,
  label: string,
) {
  try {
    return parseDecimalUnits(text, places, max, ".", path);
  } catch {
    const description = places
      ? `a number with at most ${places} decimal places`
      : "a whole number";
    throw new SymbolContractError(
      "invalid_draft",
      path,
      `${label} needs ${description} between 0 and ${formatDecimalUnits(max, places)}.`,
    );
  }
}

export function draftForecast(draft: RawReelDraft) {
  const { columns, rows } = draft.lines.dimensions;
  const ordered = [...draft.symbols].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const symbols = ordered.map(({ tiers, ...symbol }, index) => ({
    ...symbol,
    tiers: tiers.map(({ count, award }, tier) => ({
      count: units(
        count,
        0,
        40,
        `/model/symbols/${index}/tiers/${tier}/count`,
        `${symbol.id} match count`,
      ),
      award: units(
        award,
        2,
        100_000_000,
        `/model/symbols/${index}/tiers/${tier}/award`,
        `${symbol.id} award`,
      ),
    })),
  }));
  const indexOf = new Map(symbols.map(({ id }, index) => [id, index]));
  const strips = draft.strips.map((strip) =>
    strip.map((id) => indexOf.get(id) ?? -1),
  );
  if (draft.mode === "any")
    return readReelForecastRequest({
      versions: REEL_VERSIONS,
      model: { columns, rows, strips, symbols, rules: { mode: "any" } },
    });
  const { paths } = validatePaylines(draft.lines, REEL_BOUNDS);
  requireContract(
    paths,
    "/model/rules/paths",
    "Repair the affected paylines before continuing.",
    "invalid_draft",
  );
  return readReelForecastRequest({
    versions: REEL_VERSIONS,
    model: {
      columns,
      rows,
      strips,
      symbols,
      rules: {
        mode: "lines",
        direction: directionToWire[draft.lines.direction],
        paths: paths.map(({ rows }) => rows),
      },
    },
  });
}

export function draftRunSpec(
  draft: RawReelDraft,
  request = draftForecast(draft),
): ReelRunSpec {
  const spec = readReelRunSpec({
    ...request,
    seed: units(draft.seed, 0, 0xffff_ffff, "/seed", "Start seed"),
    budget: units(draft.budget, 0, 500_000, "/budget", "Draw budget"),
    poolSize: units(draft.poolSize, 0, 500_000, "/poolSize", "Pool size"),
    rtpMicros: units(draft.rtp, 6, 15_000_000_000, "/rtpMicros", "Target RTP"),
    hitMicros: units(
      draft.hit,
      6,
      100_000_000,
      "/hitMicros",
      "Target hit rate",
    ),
    volatility: draft.volatility,
    quotas:
      draft.quotaMode === "fitted"
        ? { mode: "fitted" }
        : {
            mode: "explicit",
            counts: draft.quotas.map(({ key, count }, index) => ({
              key,
              count: units(
                count,
                0,
                500_000,
                `/quotas/counts/${index}/count`,
                `Quota for ${key}`,
              ),
            })),
          },
  });
  if (
    draft.originalVariant &&
    spec.quotas.mode === "explicit" &&
    draft.originalVariant.original ===
      runIdentityInput(spec, spec.quotas.counts, [])
  )
    return readReelRunSpec({ ...spec, fitBasis: draft.originalVariant.basis });
  return spec;
}

export function referencedReels(draft: RawReelDraft, id: string): number[] {
  return draft.strips.flatMap((strip, index) =>
    strip.includes(id) ? [index + 1] : [],
  );
}

export function editDraftPaths(
  draft: RawReelDraft,
  action: PaylineAction,
): RawReelDraft {
  const lines = editPaylines(
    { draft: draft.lines, past: [] },
    action,
    REEL_BOUNDS,
  ).history.draft;
  return draft.lines === lines ? draft : { ...draft, lines };
}

export function proposeResize(
  draft: RawReelDraft,
  dimensions: GridDimensions,
): RawReelDraft {
  if (
    dimensionIssue(
      dimensions,
      REEL_BOUNDS,
      draft.mode === "any" ? "any-pays" : "lines",
    )
  )
    return draft;
  const next = editDraftPaths(draft, {
    type: "resize",
    dimensions,
    mode: draft.mode === "any" ? "any-pays" : "lines",
  });
  if (next === draft) return draft;
  const rightmost = draft.strips.at(-1) ?? [];
  const strips = Array.from(
    { length: dimensions.columns },
    (_, reel) => draft.strips[reel] ?? [...rightmost],
  );
  return { ...next, strips };
}

export function captureValidation<T>(
  build: () => T,
):
  { value: T; error?: never } | { value?: never; error: string; path: string } {
  try {
    return { value: build() };
  } catch (error) {
    if (error instanceof SymbolContractError)
      return { error: error.message, path: error.path ?? "" };
    throw error;
  }
}

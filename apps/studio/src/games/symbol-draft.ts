import type {
  SymbolDraft,
  SymbolDraftEntry,
  SymbolDraftTier,
} from "../symbols/draft";
import { parseFraction } from "../symbols/exact";
import { parseSymbolRunSpec, SYMBOL_PAYLINE_BOUNDS } from "../symbols/model";
import type { PaylineDraft } from "../symbols/paylines/payline-draft";
import {
  exactFields,
  readRecord,
  SYMBOL_DRAFT_VERSION,
  wireSize,
} from "./client";

export interface SavedSymbolDraft {
  readonly draft: SymbolDraft;
  readonly editor: SymbolDraft | null;
  readonly modified: boolean;
}

type Decoded =
  | { readonly status: "ready"; readonly draft: SavedSymbolDraft }
  | { readonly status: "corrupt" | "unsupported" };

const MAX_DRAFT_BYTES = 60 * 1024;

function invalid(): never {
  throw new Error("Invalid symbol draft.");
}

function text(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

function stableId(value: unknown, symbol = false): string {
  const id = text(value);
  const pattern = symbol
    ? /^[a-z\d][a-z\d_-]{0,31}(?![\s\S])/iu
    : /^[a-z\d][a-z\d_-]{0,63}(?![\s\S])/iu;
  return pattern.test(id) ? id : invalid();
}

function distinct(ids: readonly string[]) {
  if (new Set(ids).size !== ids.length) return invalid();
}

function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid();
}

function number(value: unknown, min: number, max: number): number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : invalid();
}

function array<T>(
  value: unknown,
  max: number,
  read: (item: unknown) => T,
): T[] {
  return Array.isArray(value) && value.length <= max
    ? value.map(read)
    : invalid();
}

function mode(value: unknown) {
  return value === "lines" || value === "any-pays" ? value : invalid();
}

export function readSavedPaylines(value: unknown): PaylineDraft {
  const raw = readRecord(value);
  exactFields(raw, [
    "dimensions",
    "direction",
    "paths",
    "selectedId",
    "origin",
    "edited",
    "tiers",
    "nextPathId",
  ]);
  const grid = readRecord(raw.dimensions);
  exactFields(grid, ["columns", "rows"]);
  const dimensions = {
    columns: number(grid.columns, 1, SYMBOL_PAYLINE_BOUNDS.maxColumns),
    rows: number(grid.rows, 1, SYMBOL_PAYLINE_BOUNDS.maxRows),
  };
  if (dimensions.columns * dimensions.rows > SYMBOL_PAYLINE_BOUNDS.maxCells)
    return invalid();
  const { direction } = raw;
  if (
    direction !== "left-to-right" &&
    direction !== "right-to-left" &&
    direction !== "both"
  )
    return invalid();
  const paths = array(raw.paths, SYMBOL_PAYLINE_BOUNDS.maxLines, (entry) => {
    const path = readRecord(entry);
    exactFields(path, ["id", "rows"]);
    return {
      id: stableId(path.id),
      rows: array(path.rows, SYMBOL_PAYLINE_BOUNDS.maxColumns, (row) =>
        row === null ? null : number(row, 0, SYMBOL_PAYLINE_BOUNDS.maxRows - 1),
      ),
    };
  });
  const selectedId = raw.selectedId === null ? null : text(raw.selectedId);
  distinct(paths.map(({ id }) => id));
  const nextPathId = number(raw.nextPathId, 1, Number.MAX_SAFE_INTEGER - 1);
  if (
    (selectedId !== null && !paths.some(({ id }) => id === selectedId)) ||
    paths.some(
      ({ id, rows }) =>
        rows.length !== dimensions.columns ||
        !/^line-[1-9][0-9]*(?![\s\S])/u.test(id) ||
        Number(id.slice(5)) >= nextPathId,
    )
  )
    return invalid();
  return {
    dimensions,
    direction,
    paths,
    selectedId,
    origin: raw.origin === null ? null : readTemplate(raw.origin),
    edited: flag(raw.edited),
    tiers: array(raw.tiers, 640, (entry) => {
      const tier = readRecord(entry);
      exactFields(tier, ["id", "mode", "minCount"]);
      return {
        id: stableId(tier.id),
        mode: mode(tier.mode),
        minCount: number(tier.minCount, 0, Number.MAX_SAFE_INTEGER),
      };
    }),
    nextPathId,
  };
}

function readTemplate(value: unknown): NonNullable<PaylineDraft["origin"]> {
  const raw = readRecord(value);
  exactFields(raw, ["id", "label"]);
  const { id } = raw;
  if (id !== "classic" && id !== "essentials" && id !== "straight")
    return invalid();
  return { id, label: text(raw.label) };
}

function readTier(value: unknown): SymbolDraftTier {
  const raw = readRecord(value);
  exactFields(raw, ["id", "count", "award"]);
  return {
    id: stableId(raw.id),
    count: text(raw.count),
    award: text(raw.award),
  };
}

function readSymbol(value: unknown): SymbolDraftEntry {
  const raw = readRecord(value);
  exactFields(raw, ["id", "name", "art", "weight", "tiers"]);
  const tiers = readRecord(raw.tiers);
  exactFields(tiers, ["lines", "any-pays"]);
  return {
    id: stableId(raw.id, true),
    name: text(raw.name),
    art: text(raw.art),
    weight: text(raw.weight),
    tiers: {
      lines: array(tiers.lines, 38, readTier),
      "any-pays": array(tiers["any-pays"], 38, readTier),
    },
  };
}

function readQuotas(value: unknown): SymbolDraft["quotas"] {
  const raw = readRecord(value);
  if (raw.mode === "fitted") {
    exactFields(raw, ["mode"]);
    return { mode: "fitted" };
  }
  exactFields(raw, ["mode", "counts"]);
  if (raw.mode !== "explicit") return invalid();
  const counts = array(raw.counts, 1024, (entry) => {
    const count = readRecord(entry);
    exactFields(count, ["key", "count"]);
    const key = text(count.key);
    if (parseFraction(key, "/quotas/counts/key").numerator < 0n)
      return invalid();
    return { key, count: text(count.count) };
  });
  distinct(counts.map(({ key }) => key));
  return {
    mode: "explicit",
    counts,
  };
}

function readDraft(value: unknown): SymbolDraft {
  const raw = readRecord(value);
  const fields = [
    "mode",
    "paylines",
    "symbols",
    "seed",
    "budget",
    "poolSize",
    "rtp",
    "hitRate",
    "volatility",
    "quotas",
  ];
  const variant = Object.hasOwn(raw, "originalVariant");
  exactFields(raw, variant ? [...fields, "originalVariant"] : fields);
  const { volatility } = raw;
  if (volatility !== "low" && volatility !== "medium" && volatility !== "high")
    return invalid();
  const symbols = array(raw.symbols, 16, readSymbol);
  if (symbols.length < 2) return invalid();
  distinct(symbols.map(({ id }) => id));
  distinct(
    symbols.flatMap(({ tiers }) =>
      [...tiers.lines, ...tiers["any-pays"]].map(({ id }) => id),
    ),
  );
  return {
    mode: mode(raw.mode),
    paylines: readSavedPaylines(raw.paylines),
    symbols,
    seed: text(raw.seed),
    budget: text(raw.budget),
    poolSize: text(raw.poolSize),
    rtp: text(raw.rtp),
    hitRate: text(raw.hitRate),
    volatility,
    quotas: readQuotas(raw.quotas),
    ...(variant
      ? {
          originalVariant: parseSymbolRunSpec(
            JSON.stringify(raw.originalVariant),
          ),
        }
      : {}),
  };
}

export function decodeSavedSymbolDraft(value: unknown): Decoded {
  try {
    const raw = readRecord(value);
    if (raw.version !== SYMBOL_DRAFT_VERSION)
      return {
        status: Number.isSafeInteger(raw.version) ? "unsupported" : "corrupt",
      };
    exactFields(raw, ["version", "draft", "editor", "modified"]);
    if (wireSize(JSON.stringify(raw)) > MAX_DRAFT_BYTES) return invalid();
    return {
      status: "ready",
      draft: {
        draft: readDraft(raw.draft),
        editor: raw.editor === null ? null : readDraft(raw.editor),
        modified: flag(raw.modified),
      },
    };
  } catch {
    return { status: "corrupt" };
  }
}

export function encodeSavedSymbolDraft(draft: SavedSymbolDraft) {
  const encoded = { version: SYMBOL_DRAFT_VERSION, ...draft };
  if (decodeSavedSymbolDraft(encoded).status !== "ready") return invalid();
  return encoded;
}

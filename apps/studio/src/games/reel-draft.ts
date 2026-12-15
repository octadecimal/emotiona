import { draftRunSpec, REEL_BOUNDS } from "../reels/draft/draft";
import type { RawReelDraft } from "../reels/draft/draft";
import { readReelShape } from "../reels/draft/wire";
import {
  exactFields,
  readRecord,
  REEL_DRAFT_VERSION,
  wireSize,
} from "./client";
import { readSavedPaylines } from "./symbol-draft";

export interface SavedReelDraft {
  readonly applied: RawReelDraft;
  readonly editor: RawReelDraft | null;
  readonly modified: boolean;
}

type Decoded =
  | { readonly status: "ready"; readonly draft: SavedReelDraft }
  | { readonly status: "corrupt" | "unsupported" };

const MAX_DRAFT_BYTES = 60 * 1024;

function invalid(): never {
  throw new Error("Invalid reel draft.");
}

function text(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

function rows<T>(
  value: unknown,
  limit: number,
  read: (row: unknown) => T,
): T[] {
  return Array.isArray(value) && value.length <= limit
    ? value.map(read)
    : invalid();
}

function pair(value: unknown, first: string, second: string): [string, string] {
  const raw = readRecord(value);
  exactFields(raw, [first, second]);
  return [text(raw[first]), text(raw[second])];
}

function readRawDraft(value: unknown): RawReelDraft {
  const raw = readRecord(value);
  exactFields(raw, [
    "strips",
    "symbols",
    "mode",
    "lines",
    "seed",
    "budget",
    "poolSize",
    "rtp",
    "hit",
    "volatility",
    "quotaMode",
    "quotas",
    ...(Object.hasOwn(raw, "reconciledKeys") ? ["reconciledKeys"] : []),
    ...(Object.hasOwn(raw, "originalVariant") ? ["originalVariant"] : []),
  ]);
  const { mode, volatility, quotaMode } = raw;
  if (
    (mode !== "lines" && mode !== "any") ||
    (volatility !== "low" &&
      volatility !== "medium" &&
      volatility !== "high") ||
    (quotaMode !== "fitted" && quotaMode !== "explicit")
  )
    return invalid();
  const originalVariant =
    raw.originalVariant === undefined
      ? undefined
      : readRecord(raw.originalVariant);
  if (originalVariant) exactFields(originalVariant, ["basis", "original"]);

  return {
    strips: rows(raw.strips, REEL_BOUNDS.maxColumns, (strip) =>
      rows(strip, 256, text),
    ),
    symbols: rows(raw.symbols, 16, (value) => {
      const symbol = readRecord(value);
      exactFields(symbol, ["id", "name", "art", "tiers"]);
      return {
        id: text(symbol.id),
        name: text(symbol.name),
        art: text(symbol.art),
        tiers: rows(symbol.tiers, REEL_BOUNDS.maxCells, (tier) => {
          const [count, award] = pair(tier, "count", "award");
          return { count, award };
        }),
      };
    }),
    mode,
    lines: readSavedPaylines(raw.lines),
    seed: text(raw.seed),
    budget: text(raw.budget),
    poolSize: text(raw.poolSize),
    rtp: text(raw.rtp),
    hit: text(raw.hit),
    volatility,
    quotaMode,
    quotas: rows(raw.quotas, 1024, (quota) => {
      const [key, count] = pair(quota, "key", "count");
      return { key, count };
    }),
    ...(raw.reconciledKeys === undefined
      ? {}
      : { reconciledKeys: rows(raw.reconciledKeys, 1024, text) }),
    ...(originalVariant === undefined
      ? {}
      : {
          originalVariant: {
            basis: readReelShape("FitBasis", originalVariant.basis),
            original: text(originalVariant.original),
          },
        }),
  };
}

export function decodeSavedReelDraft(value: unknown): Decoded {
  try {
    const raw = readRecord(value);
    if (raw.version !== REEL_DRAFT_VERSION) return { status: "unsupported" };
    exactFields(raw, ["version", "applied", "editor", "modified"]);
    if (
      typeof raw.modified !== "boolean" ||
      wireSize(JSON.stringify(raw)) > MAX_DRAFT_BYTES
    )
      return invalid();
    const applied = readRawDraft(raw.applied);
    draftRunSpec(applied);
    return {
      status: "ready",
      draft: {
        applied,
        editor: raw.editor === null ? null : readRawDraft(raw.editor),
        modified: raw.modified,
      },
    };
  } catch {
    return { status: "corrupt" };
  }
}

export function encodeSavedReelDraft(draft: SavedReelDraft) {
  const encoded = { version: REEL_DRAFT_VERSION, ...draft };
  if (decodeSavedReelDraft(encoded).status !== "ready") return invalid();
  return encoded;
}

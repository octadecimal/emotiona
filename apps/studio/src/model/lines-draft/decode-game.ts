import {
  maxComposedAwards,
  maxComposedLines,
} from "../../round-contract/composed";
import type { GridDimensions } from "../../round-contract/composed";
import { topologyKinds } from "../../round-contract/topology";
import { decodeSymbolArtwork } from "../theme-kit";
import { clusteringRange, fitPolicies, tiers, weightRange } from "./types";
import type {
  DraftLine,
  LinesAward,
  LinesDraft,
  LinesSymbol,
  SymbolSetting,
} from "./types";

export function activeLines(lines: readonly DraftLine[]) {
  return lines.filter(({ enabled }) => enabled !== false);
}

export function record(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error("Expected a Lines draft object.");
  return input as Record<string, unknown>;
}

export function text(input: unknown, max: number) {
  if (typeof input !== "string" || !input.trim() || input.length > max)
    throw new Error(`Enter text between 1 and ${max} characters.`);
  return input.trim();
}

export function integer(input: unknown, min: number, max: number) {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < min ||
    input > max
  )
    throw new Error(`Enter a whole number from ${min} to ${max}.`);
  return input;
}

export function list<T>(
  input: unknown,
  max: number,
  read: (item: unknown) => T,
): T[] {
  if (!Array.isArray(input) || input.length > max)
    throw new Error(`Expected a list with at most ${max} entries.`);
  return Array.from(input, read);
}

export function choice<T extends string>(
  input: unknown,
  options: readonly T[],
): T {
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
    ...(wire.artwork !== undefined && {
      artwork: decodeSymbolArtwork(wire.artwork),
    }),
  };
}

export function extractRawLayout(raw: unknown): unknown {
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

export function hasTopologyRuleKinds(raw: unknown): boolean {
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

export function splitWinRulesLayout(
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

export function decodeStrips(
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

export function decodeLinesList(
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

export function decodeAwardsList(input: unknown, reels: number): LinesAward[] {
  return list(input, maxComposedAwards, (entry) => {
    const award = record(entry);
    return {
      symbolId: text(award.symbolId, 64),
      count: integer(award.count, 1, reels),
      multiplier: text(award.multiplier, 64),
    };
  });
}

export function decodeLockedStops(
  input: unknown,
  strips: LinesDraft["strips"],
) {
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

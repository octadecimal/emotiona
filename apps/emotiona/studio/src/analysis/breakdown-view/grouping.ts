import type { RecordedEvent, Breakdown } from "../breakdown";
import { fraction, sum } from "../../round-contract/allocation-fraction";
import type { AllocationFraction } from "../../round-contract/allocation-fraction";
import type { LinesDraft, LinesSymbol } from "../../model/lines-draft";
import { defaultDimensions } from "../../round-contract/composed";
import type { GridDimensions } from "../../round-contract/composed";
import { isActive } from "../../round-contract/topology";
import type { Layout } from "../../round-contract/topology";
import { draftDimensions } from "../../model/grid-dimensions";
import { approximate, rangesForWager } from "../report";
import type { Analysis } from "../evidence";
import { modeLabel } from "../../model/mode-overrides";

export const breakdownViews = [
  "Symbols & Lines",
  "Features",
  "Pool Diversity",
] as const;
export type BreakdownName = (typeof breakdownViews)[number];
export type Inspect = (event: RecordedEvent) => void;

export const compact = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const precise = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});
export type Result<T> = { data: T } | { error: string };

export const neutral = "var(--color-bucket-0)";

const defaultLineRows: Readonly<Record<string, readonly number[]>> = {
  middle: [1, 1, 1, 1, 1],
  top: [0, 0, 0, 0, 0],
  bottom: [2, 2, 2, 2, 2],
  valley: [0, 1, 2, 1, 0],
  peak: [2, 1, 0, 1, 2],
};

export const zeroFraction: AllocationFraction = {
  numerator: 0n,
  denominator: 1n,
};

export function featureKey(feature: Breakdown["features"][number]): string {
  return JSON.stringify(feature.path);
}

export function modeColorAt(index: number): string {
  return index === 0 ? "var(--color-muted)" : "var(--color-bucket-5)";
}

export function displayId(id: string): string {
  return id
    .replace(/[-_]+/gu, " ")
    .replace(/^./u, (initial) => initial.toUpperCase());
}

export function modePathLabel(
  path: readonly string[],
  draft?: LinesDraft,
): string {
  const featurePath =
    path.length > 1 && (path[0] === "base" || path[0] === "lines")
      ? path.slice(1)
      : path;
  return (
    featurePath
      .map((id) => {
        if (id === "base" || id === "lines") return "Base game";
        const label = draft ? modeLabel(draft, id) : id;
        if (label !== id) return label;
        if (id === "free-spins") return "Free Spins";
        if (id === "hold-spin") return "Hold & Spin";
        return displayId(id);
      })
      .join(" › ") || "Base game"
  );
}

export function subtractFraction(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  const num = a.numerator * b.denominator - b.numerator * a.denominator;
  if (num <= 0n) return zeroFraction;
  return fraction(num, a.denominator * b.denominator);
}

export function shareFraction(
  part: AllocationFraction,
  total: AllocationFraction,
): AllocationFraction | null {
  if (total.numerator <= 0n) return null;
  return fraction(
    part.numerator * total.denominator,
    part.denominator * total.numerator,
  );
}

export function matchSymbol(
  key: string,
  draft?: LinesDraft,
): LinesSymbol | undefined {
  if (!draft) return undefined;
  const lower = key.toLowerCase();
  return draft.symbols.find(
    (symbol) =>
      symbol.id === key ||
      symbol.id.toLowerCase() === lower ||
      symbol.name.toLowerCase() === lower,
  );
}

function fallbackLineRows(
  lineId: string,
  dimensions: GridDimensions,
  layout?: Layout,
): readonly number[] | null {
  const key = lineId.toLowerCase();
  let rows: readonly number[] | null = null;
  if (dimensions.reels === 5 && dimensions.rows === 3) {
    rows = defaultLineRows[key] ?? null;
  } else if (key === "top") {
    rows = Array.from({ length: dimensions.reels }, () => 0);
  } else if (key === "middle") {
    const mid = Math.floor(dimensions.rows / 2);
    rows = Array.from({ length: dimensions.reels }, () => mid);
  } else if (key === "bottom") {
    rows = Array.from({ length: dimensions.reels }, () => dimensions.rows - 1);
  }
  if (!rows) return null;
  if (layout && rows.some((row, col) => !isActive(layout, [col, row]))) {
    return null;
  }
  return rows;
}

function matchLineRows(
  lineId: string,
  draft?: LinesDraft,
  dimensions?: GridDimensions,
): readonly number[] | null {
  const dims =
    dimensions ?? (draft ? draftDimensions(draft) : defaultDimensions);
  const fromDraft = draft?.lines.find((line) => line.id === lineId)?.rows;
  if (fromDraft && fromDraft.length === dims.reels) return fromDraft;
  return fallbackLineRows(lineId, dims, draft?.winRules?.layout);
}

type SymbolGroup = {
  readonly key: string;
  readonly label: string;
  readonly symbol: LinesSymbol | undefined;
  readonly color: string;
  readonly rtp: AllocationFraction;
  readonly approxRtp: number;
  readonly awards: readonly Breakdown["awards"][number][];
};

export type LineGroup = {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly number[] | null;
  readonly rtp: AllocationFraction;
  readonly approxRtp: number;
  readonly awards: readonly Breakdown["awards"][number][];
};

export function formatRuleLabel(rule: string | null): string | null {
  if (rule === null) return null;
  if (rule === "full-grid-bonus") return "Full-grid bonus";
  if (rule === "carry-lock") return "Carried locked coins";
  return displayId(rule);
}

export type Award = Breakdown["awards"][number];

export function awardKey(award: Award): string {
  return JSON.stringify([award.mode, award.rule, award.line, award.symbol]);
}

export function awardLabels(award: Award, draft?: LinesDraft) {
  const symbol = award.symbol ? matchSymbol(award.symbol, draft) : undefined;
  const line = award.line ? displayId(award.line) : null;
  const rule = formatRuleLabel(award.rule) ?? (line ? "Line wins" : "Award");
  const symbolName = symbol?.name ?? award.symbol;
  return {
    symbol,
    symbolName,
    line,
    rule,
    mode: modePathLabel(award.mode, draft),
    name: [symbolName, line].filter(Boolean).join(" · ") || rule,
  };
}

export function rankAwards(awards: readonly Award[]): Award[] {
  return awards
    .map((award) => ({ award, rtp: approximate(award.rtp) }))
    .sort((a, b) => b.rtp - a.rtp)
    .map(({ award }) => award);
}

export function featureRtp(report: Breakdown) {
  const features = report.features.reduce(
    (total, item) => sum(total, item.rtp),
    zeroFraction,
  );
  return { features, base: subtractFraction(report.creditedRtp, features) };
}

export function isHoldSpinFeature(
  feature: Breakdown["features"][number],
  report: Breakdown,
  draft?: LinesDraft,
): boolean {
  const leaf = feature.path.at(-1);
  if (
    feature.resetsPerRound.numerator > 0n ||
    feature.resets.length > 0 ||
    leaf === "hold-spin" ||
    (draft?.holdSpin !== undefined && draft.holdSpin.modeId === leaf)
  ) {
    return true;
  }
  const pathKey = JSON.stringify(feature.path);
  return report.awards.some(
    (award) =>
      JSON.stringify(award.mode) === pathKey &&
      (award.rule === "full-grid-bonus" || award.rule === "carry-lock"),
  );
}

export function summarizeHoldSpinAwards(
  featurePath: readonly string[],
  report: Breakdown,
  draft?: LinesDraft,
): {
  readonly fullGridBonusRtp: AllocationFraction;
  readonly lockedCoinsRtp: AllocationFraction;
} {
  const pathKey = JSON.stringify(featurePath);
  const lockActionIds = new Set<string>(["carry-lock", "lock-coins"]);
  const hsModeId = draft?.holdSpin?.modeId;
  if (hsModeId) {
    const ge = draft?.modeOverrides?.[hsModeId]?.gridEffects;
    for (const action of ge?.actions ?? []) {
      if (action.kind === "lock") lockActionIds.add(action.id);
    }
  }
  let fullGridBonusRtp = zeroFraction;
  let lockedCoinsRtp = zeroFraction;
  for (const award of report.awards) {
    if (JSON.stringify(award.mode) !== pathKey) continue;
    if (award.rule === "full-grid-bonus") {
      fullGridBonusRtp = sum(fullGridBonusRtp, award.rtp);
    } else if (
      award.rule !== null &&
      award.line === null &&
      (lockActionIds.has(award.rule) || award.rule.startsWith("lock"))
    ) {
      lockedCoinsRtp = sum(lockedCoinsRtp, award.rtp);
    }
  }
  return { fullGridBonusRtp, lockedCoinsRtp };
}

export function groupSymbols(
  report: Breakdown,
  draft?: LinesDraft,
): SymbolGroup[] {
  const map = new Map<
    string,
    { rtp: AllocationFraction; awards: Breakdown["awards"][number][] }
  >();
  for (const award of report.awards) {
    const key = award.symbol ?? formatRuleLabel(award.rule) ?? "Other";
    const entry = map.get(key);
    if (entry) {
      entry.rtp = sum(entry.rtp, award.rtp);
      entry.awards.push(award);
    } else {
      map.set(key, { rtp: award.rtp, awards: [award] });
    }
  }
  return [...map.entries()]
    .map(([key, { rtp, awards }]) => {
      const symbol = matchSymbol(key, draft);
      return {
        key,
        label: symbol?.name ?? key,
        symbol,
        color: symbol?.color ?? neutral,
        rtp,
        approxRtp: approximate(rtp) * 100,
        awards,
      };
    })
    .sort((a, b) => b.approxRtp - a.approxRtp);
}

export function groupLines(
  report: Breakdown,
  draft?: LinesDraft,
  dimensions?: GridDimensions,
): LineGroup[] {
  const dims =
    dimensions ?? (draft ? draftDimensions(draft) : defaultDimensions);
  const map = new Map<
    string,
    { rtp: AllocationFraction; awards: Breakdown["awards"][number][] }
  >();
  for (const award of report.awards) {
    if (!award.line) continue;
    const entry = map.get(award.line);
    if (entry) {
      entry.rtp = sum(entry.rtp, award.rtp);
      entry.awards.push(award);
    } else {
      map.set(award.line, { rtp: award.rtp, awards: [award] });
    }
  }
  return [...map.entries()]
    .map(([id, { rtp, awards }]) => ({
      id,
      label: displayId(id),
      rows: matchLineRows(id, draft, dims),
      rtp,
      approxRtp: approximate(rtp) * 100,
      awards,
    }))
    .sort((a, b) => b.approxRtp - a.approxRtp);
}

export function rangeIndexFor(payout: bigint, wager: bigint): number {
  return payoutRangeIndex(payout, rangesForWager(wager));
}

function payoutRangeIndex(
  payout: bigint,
  ranges: ReturnType<typeof rangesForWager>,
): number {
  const next = ranges.findIndex(({ lower }) => payout < lower);
  return next === -1 ? ranges.length - 1 : Math.max(0, next - 1);
}

export function rangeSeedCounts(analysis: Analysis): number[] {
  const ranges = rangesForWager(analysis.wager);
  const counts = ranges.map(() => 0);
  for (const outcome of analysis.outcomesByOrdinal.values()) {
    const index = payoutRangeIndex(outcome.payout, ranges);
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

export type BreakdownSelectionState = {
  readonly dimension: "symbols" | "paylines" | "awards";
  readonly poolView?: "ranges" | "experiences" | "natural";
  readonly selectedSymbol: string | null;
  readonly selectedLine: string | null;
  readonly selectedFeature: string | null;
  readonly selectedPoolRange: number;
  readonly selectedAward?: string;
  readonly selectedExperience?: string;
  readonly inspectorTab?: "details" | "event" | "run";
  readonly inspectorView?: BreakdownName;
  readonly reference: RecordedEvent | undefined;
};

export type BreakdownInspectorState = {
  readonly view: BreakdownName;
  readonly payout: string;
  readonly report: Breakdown | undefined;
  readonly selection: BreakdownSelectionState;
};

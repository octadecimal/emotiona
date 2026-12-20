import { fraction } from "../../round-contract/allocation-fraction";
import { decimalText } from "../../model/live-mix-display";
import type { GeneticCandidateEdits } from "../../fit/fit-candidate";
import { modeLabel } from "../../model/mode-overrides";
import { fitGoals } from "../../fit/fit-ranking";
import type {
  FitMetrics,
  GeneticHoldoutConfidence,
} from "../../fit/fit-service";
import { fitSession } from "../../fit/fit-session";
import type { GeneticState } from "../../fit/fit-session";
import { geneticGeneSupport } from "../../fit/fit-settings";
import type { FitScope, GeneticScope } from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { maxReelLength } from "../../model/reel-constraints";
import { reelHeightFor } from "../../model/grid-dimensions";
import { hasArrangementLimits } from "../../model/reel-weighting";

export const rankBadgeColors = [
  "var(--color-bucket-5)",
  "#b79cf9",
  "#ffbd75",
  "#77c5fa",
] as const;
export const goalPalette: Record<(typeof fitGoals)[number]["key"], string> = {
  rtp: "var(--color-bucket-5)",
  hit: "#77c5fa",
  edits: "#c1a3ff",
  diversity: "#ffc17b",
};

export const percent = (value: ReturnType<typeof fraction> | null) =>
  value === null ? "—" : `${decimalText(value, 100n, 2)}%`;

export const shortHash = (hash: string | undefined) =>
  hash && hash.length >= 12 ? `${hash.slice(0, 6)}…${hash.slice(-4)}` : "—";

export const rankCode = (index: number) =>
  index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

export const symbolName = (draft: LinesDraft, id: string) =>
  draft.symbols.find((symbol) => symbol.id === id)?.name ?? id;

export const fractionNumber = (value: ReturnType<typeof fraction> | null) =>
  value === null ? 0 : Number(value.numerator) / Number(value.denominator);

export type FitSession = ReturnType<typeof fitSession>;
export type FitSessionValue<
  Key extends "state" | "priority" | "appliedRevision",
> = ReturnType<FitSession[Key]["get"]>;
export type LatticeReportState = Extract<
  ReturnType<FitSession["state"]["get"]>,
  { kind: "report" }
>;
export type GeneticReportState = Extract<GeneticState, { kind: "report" }>;
export type RibbonMetric = "loss" | "rtp" | "hit";
export type InspectorMode = "tuning" | "candidate";

export function hitInterval(metrics: FitMetrics) {
  const scored = metrics.eligibleRounds ?? metrics.rounds;
  if (scored <= 0) {
    return {
      range: "—",
      halfPp: 0,
    };
  }
  const { hits } = metrics;
  const p = hits / scored;
  const z = 1.96;
  const z2 = z ** 2;
  const center = p + z2 / (2 * scored);
  const half = z * Math.sqrt((p * (1 - p)) / scored + z2 / (4 * scored ** 2));
  const lo =
    100 * Math.max(0, Math.min(1, (center - half) / (1 + z2 / scored)));
  const hi =
    100 * Math.max(0, Math.min(1, (center + half) / (1 + z2 / scored)));
  const halfPp = (hi - lo) / 2;
  return {
    range: `${lo.toFixed(1)}%–${hi.toFixed(1)}%`,
    halfPp,
  };
}

interface PolicyDiagnosticPill {
  readonly key: string;
  readonly label: string;
  readonly tone: "warn" | "err" | "info";
}

export function policyDiagnostics(
  metrics: FitMetrics | null | undefined,
): readonly PolicyDiagnosticPill[] {
  if (!metrics) return [];
  const pills: PolicyDiagnosticPill[] = [];
  if (metrics.clipped && metrics.clipped > 0) {
    pills.push({
      key: "clipped",
      label: `Clipped ${metrics.clipped.toLocaleString("en-US")}`,
      tone: "warn",
    });
  }
  if (metrics.excluded && metrics.excluded > 0) {
    pills.push({
      key: "excluded",
      label: `Excluded ${metrics.excluded.toLocaleString("en-US")}`,
      tone: "warn",
    });
  }
  if (
    metrics.overLimit &&
    metrics.overLimit > 0 &&
    !metrics.clipped &&
    !metrics.excluded
  ) {
    pills.push({
      key: "overLimit",
      label: `Over limit ${metrics.overLimit.toLocaleString("en-US")}`,
      tone: "info",
    });
  }
  if (metrics.unclassified && metrics.unclassified > 0) {
    pills.push({
      key: "unclassified",
      label: `Unclassified ${metrics.unclassified.toLocaleString("en-US")}`,
      tone: "err",
    });
  }
  return pills;
}

export function countGeneticEdits(edits: GeneticCandidateEdits): number {
  const fs = edits.freeSpinsRules;
  const fsCount = fs
    ? Number(fs.initialSpins !== undefined) +
      Number(fs.retriggerSpins !== undefined) +
      Number(fs.initialMultiplier !== undefined) +
      Number(fs.multiplierIncrement !== undefined)
    : 0;
  let modeCount = 0;
  for (const me of Object.values(edits.modes ?? {})) {
    const mfs = me.freeSpinsRules;
    const mhs = me.holdSpinRules;
    modeCount +=
      (me.awards?.length ?? 0) +
      (me.counts?.length ?? 0) +
      (me.weights?.length ?? 0) +
      (me.stripArrangements?.length ?? 0) +
      (me.gridRefillWeights?.length ?? 0) +
      (me.gridCoinWeights?.length ?? 0) +
      (mfs
        ? Number(mfs.initialSpins !== undefined) +
          Number(mfs.retriggerSpins !== undefined) +
          Number(mfs.initialMultiplier !== undefined) +
          Number(mfs.multiplierIncrement !== undefined)
        : 0) +
      (mhs
        ? Number(mhs.initialSpins !== undefined) +
          Number(mhs.fullGridBonus !== undefined) +
          Number(mhs.initialMultiplier !== undefined) +
          Number(mhs.multiplierIncrement !== undefined)
        : 0);
  }
  return (
    edits.awards.length +
    edits.counts.length +
    edits.baseWeights.length +
    edits.featureWeights.length +
    edits.stripArrangements.length +
    (edits.ruleAwards?.length ?? 0) +
    (edits.gridRefillWeights?.length ?? 0) +
    (edits.gridCollectWeights?.length ?? 0) +
    fsCount +
    Number(edits.wagerCost !== undefined) +
    modeCount
  );
}

export function holdoutRtpCi(conf: GeneticHoldoutConfidence | null) {
  if (!conf) return null;
  const lo = conf.rtpLowPpm / 10_000;
  const hi = conf.rtpHighPpm / 10_000;
  const halfPp = Math.max(0, (hi - lo) / 2);
  return {
    range: `${lo.toFixed(1)}%–${hi.toFixed(1)}%`,
    halfPp,
  };
}

export function holdoutHitCi(
  conf: GeneticHoldoutConfidence | null,
  metrics: FitMetrics,
) {
  if (!conf) return hitInterval(metrics);
  const lo = conf.hitLowPpm / 10_000;
  const hi = conf.hitHighPpm / 10_000;
  const halfPp = Math.max(0, (hi - lo) / 2);
  return {
    range: `${lo.toFixed(1)}%–${hi.toFixed(1)}%`,
    halfPp,
  };
}

export function protectedValues(draft: LinesDraft): readonly string[] {
  const items: string[] = [];

  if (draft.freeSpins) {
    items.push(
      `${symbolName(draft, draft.freeSpins.symbolId)} (FS scatter) exempt from cross-tier order`,
    );
  }

  for (const rule of draft.paytable?.rules ?? []) {
    if (rule.policy === "Locked") {
      const amount = draft.awards.find(
        (award) =>
          award.symbolId === rule.symbolId && award.count === rule.count,
      )?.multiplier;
      items.push(
        `${symbolName(draft, rule.symbolId)} · ${rule.count} matches locked${amount ? ` at ${amount}×` : ""}`,
      );
    } else if (rule.policy === "Bounded" && rule.min && rule.max) {
      items.push(
        `${symbolName(draft, rule.symbolId)} · ${rule.count} matches bounded to ${rule.min}–${rule.max}×`,
      );
    }
  }

  for (const symbol of draft.symbols) {
    if (!symbol.enabled) continue;
    if (symbol.weight.policy === "Locked") {
      items.push(`${symbol.name} · weight locked at ${symbol.weight.value}`);
    } else if (
      symbol.weight.policy === "Bounded" &&
      symbol.weight.min !== undefined &&
      symbol.weight.max !== undefined
    ) {
      items.push(
        `${symbol.name} · weight bounded to ${symbol.weight.min}–${symbol.weight.max}`,
      );
    }
    if (symbol.clustering.policy === "Locked") {
      items.push(
        `${symbol.name} · clustering locked at ${symbol.clustering.value}%`,
      );
    }
  }

  const lockedStopsByReel = new Map<number, number>();
  for (const lock of draft.lockedStops ?? []) {
    lockedStopsByReel.set(
      lock.reel,
      (lockedStopsByReel.get(lock.reel) ?? 0) + 1,
    );
  }
  for (const [reel, count] of [...lockedStopsByReel.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    items.push(
      `Reel ${reel + 1} · ${count} locked ${count === 1 ? "stop" : "stops"}`,
    );
  }

  for (const rule of draft.reelConstraints ?? []) {
    if (rule.fixed !== undefined) {
      items.push(
        `Reel ${rule.reel + 1} · length locked at ${rule.fixed} stops`,
      );
    } else if (rule.min !== undefined || rule.max !== undefined) {
      items.push(
        `Reel ${rule.reel + 1} · length bounded to ${rule.min ?? 1}–${rule.max ?? maxReelLength} stops`,
      );
    }
    for (const lock of rule.counts) {
      items.push(
        `Reel ${rule.reel + 1} · ${symbolName(draft, lock.symbolId)} locked at ${lock.count} ${lock.count === 1 ? "stop" : "stops"}`,
      );
    }
  }

  for (const entry of draft.reelWeights ?? []) {
    const reelHeight = reelHeightFor(draft, entry.reel);
    if (entry.rows.some((row) => hasArrangementLimits(row, reelHeight))) {
      items.push(`Reel ${entry.reel + 1} · arrangement limits active`);
    }
  }

  return items;
}

export function scopeSummaryLabel(draft: LinesDraft, scope: GeneticScope) {
  const support = geneticGeneSupport(draft);
  const parts: string[] = [];
  if (scope.awards && support.awards) parts.push("Awards");
  if (scope.ruleAwards && support.ruleAwards) parts.push("Rule Awards");
  if (scope.reelCounts && support.reelCounts && !scope.stripArrangement)
    parts.push("Reels");
  if (scope.stripArrangement && support.stripArrangement) parts.push("Strips");
  if (scope.baseWeights && support.baseWeights) parts.push("Base Wt");
  if (scope.featureWeights && support.featureWeights) parts.push("FS Wt");
  if (scope.gridRefillWeights && support.gridRefillWeights)
    parts.push("Refill Wt");
  if (scope.gridCollectWeights && support.gridCollectWeights)
    parts.push("Coin Wt");
  if (scope.freeSpinsRules && support.freeSpinsRules) parts.push("FS Rules");
  const topFsModeId = draft.freeSpins?.modeId;
  for (const [modeId, ms] of Object.entries(support.modes)) {
    const sc = scope.modeScopes?.[modeId];
    if (!sc) continue;
    const tag =
      modeId === "free-spins"
        ? "FS"
        : modeId === "hold-spin"
          ? "H&S"
          : modeLabel(draft, modeId);
    const isTopFs = topFsModeId === modeId;
    if (sc.awards && ms.awards) parts.push(`${tag} Awards`);
    if (sc.reelCounts && ms.reelCounts && !sc.stripArrangement)
      parts.push(`${tag} Reels`);
    if (sc.stripArrangement && ms.stripArrangement) parts.push(`${tag} Strips`);
    if (sc.weights && ms.weights && !(isTopFs && scope.featureWeights))
      parts.push(`${tag} Wt`);
    if (sc.gridRefillWeights && ms.gridRefillWeights)
      parts.push(`${tag} Refill`);
    if (sc.gridCoinWeights && ms.gridCoinWeights) parts.push(`${tag} Coins`);
    if (sc.holdSpinRules && ms.holdSpinRules) parts.push("H&S Rules");
  }
  return parts.length > 0 ? parts.join(" + ") : "No genes selected";
}

export function latticeScopeSummary(draft: LinesDraft, scope: FitScope) {
  if (scope.kind === "arrangement") return `Reel ${scope.reel + 1} arrangement`;
  if (scope.kind === "distribution")
    return `${scope.feature ? "FS" : "Base"} ${scope.symbolId ? symbolName(draft, scope.symbolId) : "weights"}`;
  if (scope.kind === "reel") return `Reel ${scope.reel + 1} counts`;
  if (scope.kind === "paytable")
    return `${symbolName(draft, scope.symbolId)} awards`;
  return scope.awards ? (scope.reels ? "Awards + Reels" : "Awards") : "Reels";
}

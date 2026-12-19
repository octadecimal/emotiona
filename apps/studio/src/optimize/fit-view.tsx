import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { useReducedMotion } from "../preferences/motion";
import { unlockAudio } from "../preferences/sound-engine";
import { toggleStageSoundCategory, usePreference } from "../preferences/store";
import { awardUnits } from "../round-contract/resolution-exact";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { fraction } from "../round-contract/allocation-fraction";
import { decimalText, multiplier } from "../model/live-mix-display";
import {
  emitTourEvent,
  subscribeTourEvent,
  useTourHost,
} from "../stage-kit/signals";
import { useStudioValue } from "../model/draft";
import {
  buildEvolutionTimeline,
  EVOLUTION_SPEEDS,
  formatSpeedLabel,
  interpolateSwarmPoints,
  metricsToHitPct,
  metricsToRtpPct,
  playBreakthroughChime,
  playHoldoutVerifiedChime,
  playTargetReachedChime,
  stepDurationMs,
} from "./evolution-timeline";
import type {
  EvolutionFrame,
  EvolutionSpeed,
  EvolutionTimeline,
} from "./evolution-timeline";
import { buyBonusSharedFeatureNotice } from "../fit/fit-candidate";
import type { GeneticCandidateEdits } from "../fit/fit-candidate";
import {
  featureIndependentWeights,
  modeLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import {
  fitEditCount,
  fitGoals,
  fitHit as hit,
  fitLosses,
  fitPresets,
  fitRtp as rtp,
  fitWeightTotal,
  geneticCandidateMetrics,
  priorityLossBar,
  weightedFitLoss,
} from "../fit/fit-ranking";
import type { FitLosses, FitPreset, FitWeights } from "../fit/fit-ranking";
import type {
  FitCandidate,
  FitMetrics,
  FitReport,
  GeneticHoldoutConfidence,
  GeneticOrigin,
  GeneticTargetStop,
} from "../fit/fit-service";
import { useKpiPercents } from "./fit-kpi";
import { fitSession } from "../fit/fit-session";
import type { FitStrategy, GeneticState } from "../fit/fit-session";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
  DEFAULT_UNTIL_TARGET_MAX_SECONDS,
  defaultWagerCostBounds,
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
  geneticBlockReason,
  geneticGeneSupport,
  geneticPresets,
  plannedExactPayouts,
  scopeCanChangeHitRate,
} from "../fit/fit-settings";
import type {
  FitScope,
  FitSettings,
  GeneticConfigInput,
  GeneticScope,
  ModeGeneticScope,
  WagerCostBoundsInput,
} from "../fit/fit-settings";
import { distributionSymbols } from "../fit/fit-variants";
import { useStudioViewer } from "../studio/host";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import { orchardFreeSpinsTourSeedPrefix } from "../model/orchard-free-spins";
import { readPayCell } from "../model/paytable-model";
import {
  countStops,
  maxReelLength,
  reelConstraints,
} from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import { reelHeightFor } from "../model/grid-dimensions";
import { hasArrangementLimits } from "../model/reel-weighting";
import type { EditorProps } from "../model/registry";
import {
  activeWagerMode,
  formatWagerMultiple,
  parseWagerMultipleToMicros,
} from "../model/wager-modes";
import "./fit.css";

const tourFitSampleSeed: readonly number[] = [
  ...orchardFreeSpinsTourSeedPrefix,
  0x4f,
  0x70,
  0x74,
  0x69,
  0x6d,
  0x69,
  0x7a,
  0x65,
];

const rankBadgeColors = ["#68e5ca", "#b79cf9", "#ffbd75", "#77c5fa"] as const;
const goalPalette: Record<(typeof fitGoals)[number]["key"], string> = {
  rtp: "#68e5ca",
  hit: "#77c5fa",
  edits: "#c1a3ff",
  diversity: "#ffc17b",
};

const percent = (value: ReturnType<typeof fraction> | null) =>
  value === null ? "—" : `${decimalText(value, 100n, 2)}%`;

const shortHash = (hash: string | undefined) =>
  hash && hash.length >= 12 ? `${hash.slice(0, 6)}…${hash.slice(-4)}` : "—";

const rankCode = (index: number) =>
  index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

const symbolName = (draft: LinesDraft, id: string) =>
  draft.symbols.find((symbol) => symbol.id === id)?.name ?? id;

const fractionNumber = (value: ReturnType<typeof fraction> | null) =>
  value === null ? 0 : Number(value.numerator) / Number(value.denominator);

type FitSession = ReturnType<typeof fitSession>;
type LatticeReportState = Extract<
  ReturnType<FitSession["state"]["get"]>,
  { kind: "report" }
>;
type GeneticReportState = Extract<GeneticState, { kind: "report" }>;
type RibbonMetric = "loss" | "rtp" | "hit";
type GeneFilter = "all" | "aw" | "rl" | "wt";
type InspectorMode = "tuning" | "candidate";

function hitInterval(metrics: FitMetrics) {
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

function policyDiagnostics(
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

function countGeneticEdits(edits: GeneticCandidateEdits): number {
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

function holdoutRtpCi(conf: GeneticHoldoutConfidence | null) {
  if (!conf) return null;
  const lo = conf.rtpLowPpm / 10_000;
  const hi = conf.rtpHighPpm / 10_000;
  const halfPp = Math.max(0, (hi - lo) / 2);
  return {
    range: `${lo.toFixed(1)}%–${hi.toFixed(1)}%`,
    halfPp,
  };
}

function holdoutHitCi(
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

function protectedValues(draft: LinesDraft): readonly string[] {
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

interface GenomeTile {
  readonly key: string;
  readonly kind: "aw" | "rl" | "wt";
  readonly kindLabel: string;
  readonly name: string;
  readonly baseVal: number;
  readonly currentVal: number;
  readonly minVal: number;
  readonly maxVal: number;
  readonly unit: "×" | "st" | "w" | "sp";
  readonly changed: boolean;
  readonly flash?: "c" | "m" | undefined;
}

const emptyGeneticEdits: GeneticCandidateEdits = {
  awards: [],
  counts: [],
  baseWeights: [],
  featureWeights: [],
  stripArrangements: [],
};

function buildGenomeTiles(
  draft: LinesDraft,
  scope: GeneticScope,
  edits: GeneticCandidateEdits,
  flashedGenes?: ReadonlyMap<string, "c" | "m">,
): {
  readonly tiles: readonly GenomeTile[];
  readonly totalUnlocked: number;
  readonly totalEvolved: number;
  readonly awardCount: number;
  readonly reelCount: number;
  readonly weightCount: number;
  readonly weightLabel: string;
} {
  const support = geneticGeneSupport(draft);
  const activeWager = activeWagerMode(draft);
  const baseView =
    activeWager?.kind === "ante-bet"
      ? resolveModeDraft(draft, activeWager.id).draft
      : draft;
  const awardTiles: GenomeTile[] = [];
  const reelTiles: GenomeTile[] = [];
  const weightTiles: GenomeTile[] = [];

  const awardEditMap = new Map<string, number>();
  for (const a of edits.awards) {
    awardEditMap.set(
      `${a.symbolId}:${a.count}`,
      Number(BigInt(a.amount)) / 1_000_000,
    );
  }
  const countEditMap = new Map<string, number>();
  for (const c of edits.counts) {
    countEditMap.set(`${c.reel}:${c.symbolId}`, c.count);
  }
  const baseWeightEditMap = new Map<string, number>();
  for (const w of edits.baseWeights) {
    baseWeightEditMap.set(w.symbolId, w.weight);
  }
  const featureWeightEditMap = new Map<string, number>();
  for (const w of edits.featureWeights) {
    featureWeightEditMap.set(w.symbolId, w.weight);
  }
  const ruleAwardEditMap = new Map<string, number>();
  for (const r of edits.ruleAwards ?? []) {
    ruleAwardEditMap.set(
      `${r.ruleId}:${r.count}`,
      Number(BigInt(r.amount)) / 1_000_000,
    );
  }
  const gridRefillEditMap = new Map<string, number>();
  for (const w of edits.gridRefillWeights ?? []) {
    gridRefillEditMap.set(w.symbolId, w.weight);
  }
  const gridCollectEditMap = new Map<string, number>();
  for (const w of edits.gridCollectWeights ?? []) {
    gridCollectEditMap.set(`${w.actionId}:${w.amount}`, w.weight);
  }

  // 1. Awards
  if (scope.awards && support.awards) {
    for (const award of baseView.awards) {
      if (scope.paytableSymbolId && award.symbolId !== scope.paytableSymbolId)
        continue;
      const { rule, increment, policy } = readPayCell(baseView, {
        symbolId: award.symbolId,
        count: award.count,
      });
      if (policy === "Locked") continue;
      const baseVal =
        Number(BigInt(awardUnits([award.multiplier], "exact"))) / 1_000_000;
      const step = Number(BigInt(awardUnits([increment], "exact"))) / 1_000_000;
      const minVal = rule?.min
        ? Number(BigInt(awardUnits([rule.min], "exact"))) / 1_000_000
        : Math.max(step, baseVal * 0.4);
      const maxVal = rule?.max
        ? Number(BigInt(awardUnits([rule.max], "exact"))) / 1_000_000
        : Math.max(baseVal * 1.8, baseVal + step * 10);
      const editKey = `${award.symbolId}:${award.count}`;
      const currentVal = awardEditMap.get(editKey) ?? baseVal;
      const flashKey = `aw:${award.symbolId}:${award.count}`;
      awardTiles.push({
        key: flashKey,
        kind: "aw",
        kindLabel: "Award",
        name: `${symbolName(baseView, award.symbolId)} ${award.count}×`,
        baseVal,
        currentVal,
        minVal,
        maxVal: Math.max(maxVal, currentVal, baseVal + 0.1),
        unit: "×",
        changed: Math.abs(currentVal - baseVal) > 1e-6,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  // 1b. Non-line Win Rules awards
  if (scope.ruleAwards && support.ruleAwards) {
    for (const rule of baseView.winRules?.rules ?? []) {
      if (rule.kind === "line") continue;
      for (const award of rule.awards) {
        const baseVal = Number(BigInt(award.amount)) / 1_000_000;
        const currentVal =
          ruleAwardEditMap.get(`${rule.id}:${award.count}`) ?? baseVal;
        const minVal = Math.max(0.1, baseVal * 0.25);
        const maxVal = Math.max(baseVal * 4, currentVal, baseVal + 0.1);
        const flashKey = `ra:${rule.id}:${award.count}`;
        awardTiles.push({
          key: flashKey,
          kind: "aw",
          kindLabel: "Rule",
          name: `${rule.id} ${award.count}×`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "×",
          changed: Math.abs(currentVal - baseVal) > 1e-6,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  }

  // 2. Reel counts (or strip arrangements)
  if (scope.reelCounts && support.reelCounts && !scope.stripArrangement) {
    const countScope: FitScope =
      scope.reel !== undefined
        ? { kind: "reel", reel: scope.reel }
        : { kind: "all", awards: false, reels: true };
    const { included } = fitCountScope(baseView, countScope);
    for (const reel of included) {
      const strip = baseView.strips[reel] ?? [];
      const fixedCounts = reelConstraints(baseView, reel).counts;
      const locks = (baseView.lockedStops ?? []).filter((l) => l.reel === reel);
      for (const sym of baseView.symbols) {
        if (
          !sym.enabled ||
          sym.weight.policy === "Locked" ||
          fixedCounts.some((f) => f.symbolId === sym.id)
        )
          continue;
        const baseVal = countStops(strip, sym.id);
        const editKey = `${reel}:${sym.id}`;
        const currentVal = countEditMap.get(editKey) ?? baseVal;
        const minVal = locks.filter((l) => strip[l.stop] === sym.id).length;
        const maxVal = Math.max(baseVal + 4, currentVal, strip.length);
        const flashKey = `rl:${reel}:${sym.id}`;
        reelTiles.push({
          key: flashKey,
          kind: "rl",
          kindLabel: "Reel",
          name: `R${reel + 1} ${sym.name}`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "st",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  } else if (scope.stripArrangement && support.stripArrangement) {
    const targetReels =
      scope.reel !== undefined
        ? [scope.reel]
        : baseView.strips.map((_, i) => i);
    for (const reel of targetReels) {
      const baseLen = baseView.strips[reel]?.length ?? 12;
      const patch = edits.stripArrangements.find(
        (entry) => entry.reel === reel,
      )?.patch;
      const changedStops = patch?.stops.length ?? 0;
      const flashKey = `ar:${reel}`;
      reelTiles.push({
        key: flashKey,
        kind: "rl",
        kindLabel: "Strip",
        name: `Reel ${reel + 1} strip`,
        baseVal: baseLen,
        currentVal: patch?.length ?? baseLen,
        minVal: Math.max(1, baseLen - 4),
        maxVal: baseLen + 4,
        unit: "st",
        changed:
          changedStops > 0 || (patch !== undefined && patch.length !== baseLen),
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  // 3. Base or Free Spins cell weights, Grid Effects weights, Free Spins rules
  const useFeatureWeights = scope.featureWeights && support.featureWeights;
  const useBaseWeights = scope.baseWeights && support.baseWeights;
  const useGridRefill =
    Boolean(scope.gridRefillWeights) && support.gridRefillWeights;
  const useGridCollect =
    Boolean(scope.gridCollectWeights) && support.gridCollectWeights;
  const useFreeSpinsRules =
    Boolean(scope.freeSpinsRules) && support.freeSpinsRules;
  const weightLabel = useFeatureWeights
    ? "FS Wt"
    : useBaseWeights
      ? "Base Wt"
      : useGridRefill
        ? "Refill"
        : useGridCollect
          ? "Coins"
          : useFreeSpinsRules
            ? "FS Rules"
            : "Base Wt";
  if (useFeatureWeights) {
    const rows = featureIndependentWeights(draft) ?? [];
    for (const [id, baseVal] of rows) {
      const sym = draft.symbols.find((s) => s.id === id);
      if (!sym?.enabled || sym.weight.policy === "Locked") continue;
      const currentVal = featureWeightEditMap.get(id) ?? baseVal;
      const minVal =
        sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
      const maxVal =
        sym.weight.policy === "Bounded"
          ? (sym.weight.max ?? 60)
          : Math.max(60, baseVal, currentVal);
      const flashKey = `wt:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "FS Wt",
        name: `FS ${sym.name}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  } else if (useBaseWeights) {
    const rows = cellWeightRows(baseView) ?? [];
    for (const [id, baseVal] of rows) {
      const sym = baseView.symbols.find((s) => s.id === id);
      if (!sym?.enabled || sym.weight.policy === "Locked") continue;
      const currentVal = baseWeightEditMap.get(id) ?? baseVal;
      const minVal =
        sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
      const maxVal =
        sym.weight.policy === "Bounded"
          ? (sym.weight.max ?? 60)
          : Math.max(60, baseVal, currentVal);
      const flashKey = `bw:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "Base Wt",
        name: `Base ${sym.name}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  if (useGridRefill) {
    for (const [id, baseVal] of baseView.gridEffects?.refill ?? []) {
      const sym = baseView.symbols.find((s) => s.id === id);
      if (sym?.weight.policy === "Locked") continue;
      const currentVal = gridRefillEditMap.get(id) ?? baseVal;
      const minVal =
        sym?.weight.policy === "Bounded" ? Math.max(1, sym.weight.min) : 1;
      const maxVal =
        sym?.weight.policy === "Bounded"
          ? Math.max(sym.weight.max, baseVal, currentVal)
          : Math.max(60, baseVal * 3, currentVal);
      const flashKey = `gr:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "Refill",
        name: `Refill ${sym?.name ?? id}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  if (useGridCollect) {
    for (const action of baseView.gridEffects?.actions ?? []) {
      if (action.kind !== "collect" || !action.values) continue;
      for (const [amount, baseVal] of action.values) {
        const currentVal =
          gridCollectEditMap.get(`${action.id}:${amount}`) ?? baseVal;
        const flashKey = `gc:${action.id}:${amount}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: "Coin",
          name: `Coin ${multiplier(BigInt(amount))}`,
          baseVal,
          currentVal,
          minVal: 1,
          maxVal: Math.max(20, baseVal * 3, currentVal),
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  }

  if (useFreeSpinsRules && draft.freeSpins) {
    const fs = draft.freeSpins;
    const fsEdits = edits.freeSpinsRules;
    const fsFields: readonly {
      key: string;
      name: string;
      baseVal: number;
      currentVal: number;
      minVal: number;
      maxVal: number;
      unit: "sp" | "×";
    }[] = [
      {
        key: "fs:initialSpins",
        name: "Initial spins",
        baseVal: fs.initialSpins,
        currentVal: fsEdits?.initialSpins ?? fs.initialSpins,
        minVal: Math.max(1, Math.floor(fs.initialSpins / 2)),
        maxVal: Math.max(fs.initialSpins + 6, fs.initialSpins * 2),
        unit: "sp",
      },
      {
        key: "fs:retriggerSpins",
        name: "Retrigger spins",
        baseVal: fs.retriggerSpins,
        currentVal: fsEdits?.retriggerSpins ?? fs.retriggerSpins,
        minVal: Math.max(1, Math.floor(fs.retriggerSpins / 2)),
        maxVal: Math.max(fs.retriggerSpins + 4, fs.retriggerSpins * 2),
        unit: "sp",
      },
      {
        key: "fs:initialMultiplier",
        name: "Start mult",
        baseVal: fs.initialMultiplier,
        currentVal: fsEdits?.initialMultiplier ?? fs.initialMultiplier,
        minVal: 1,
        maxVal: Math.max(
          fs.initialMultiplier,
          Math.min(
            16,
            Math.max(fs.initialMultiplier + 3, fs.initialMultiplier * 2),
          ),
        ),
        unit: "×",
      },
      {
        key: "fs:multiplierIncrement",
        name: "Mult step",
        baseVal: fs.multiplierIncrement,
        currentVal: fsEdits?.multiplierIncrement ?? fs.multiplierIncrement,
        minVal: 0,
        maxVal: Math.max(
          fs.multiplierIncrement,
          Math.min(
            8,
            Math.max(fs.multiplierIncrement + 2, fs.multiplierIncrement * 2),
          ),
        ),
        unit: "×",
      },
    ];
    for (const f of fsFields) {
      weightTiles.push({
        key: f.key,
        kind: "wt",
        kindLabel: "FS Rule",
        name: f.name,
        baseVal: f.baseVal,
        currentVal: f.currentVal,
        minVal: f.minVal,
        maxVal: Math.max(f.maxVal, f.currentVal),
        unit: f.unit,
        changed: f.currentVal !== f.baseVal,
        flash: flashedGenes?.get(f.key),
      });
    }
  }

  if (scope.wagerCost && support.wagerCost) {
    const activeWager = activeWagerMode(draft);
    if (activeWager) {
      const bounds = scope.wagerCostBounds ?? defaultWagerCostBounds(draft);
      const baseVal = Number(BigInt(activeWager.cost)) / 1_000_000;
      const currentVal =
        edits.wagerCost !== undefined
          ? Number(BigInt(edits.wagerCost)) / 1_000_000
          : baseVal;
      const minVal = bounds
        ? Number(BigInt(bounds.min)) / 1_000_000
        : Math.max(1, baseVal * 0.25);
      const maxVal = bounds
        ? Number(BigInt(bounds.max)) / 1_000_000
        : Math.max(baseVal * 2, currentVal);
      weightTiles.push({
        key: "wc:cost",
        kind: "wt",
        kindLabel: "Cost",
        name: `${activeWager.label} cost`,
        baseVal,
        currentVal,
        minVal,
        maxVal: Math.max(maxVal, currentVal, baseVal + 0.05),
        unit: "×",
        changed: Math.abs(currentVal - baseVal) > 1e-6,
        flash: flashedGenes?.get("wc:cost"),
      });
    }
  }

  // 4. Per-mode feature genes keyed by modeId
  const topFsModeId = draft.freeSpins?.modeId;
  for (const [modeId, modeSupport] of Object.entries(support.modes)) {
    const modeScope = scope.modeScopes?.[modeId];
    if (!modeScope) continue;
    const modeDraft = resolveModeDraft(draft, modeId).draft;
    const modeEdits = edits.modes?.[modeId];
    const tag =
      modeId === "free-spins"
        ? "FS"
        : modeId === "hold-spin"
          ? "H&S"
          : modeLabel(draft, modeId);
    const isTopFs = topFsModeId === modeId;

    if (modeScope.awards && modeSupport.awards) {
      const mAwardMap = new Map<string, number>();
      for (const a of modeEdits?.awards ?? []) {
        mAwardMap.set(
          `${a.symbolId}:${a.count}`,
          Number(BigInt(a.amount)) / 1_000_000,
        );
      }
      for (const award of modeDraft.awards) {
        const { rule, increment, policy } = readPayCell(modeDraft, {
          symbolId: award.symbolId,
          count: award.count,
        });
        if (policy === "Locked") continue;
        const baseVal =
          Number(BigInt(awardUnits([award.multiplier], "exact"))) / 1_000_000;
        const step =
          Number(BigInt(awardUnits([increment], "exact"))) / 1_000_000;
        const minVal = rule?.min
          ? Number(BigInt(awardUnits([rule.min], "exact"))) / 1_000_000
          : Math.max(step, baseVal * 0.4);
        const maxVal = rule?.max
          ? Number(BigInt(awardUnits([rule.max], "exact"))) / 1_000_000
          : Math.max(baseVal * 1.8, baseVal + step * 10);
        const currentVal =
          mAwardMap.get(`${award.symbolId}:${award.count}`) ?? baseVal;
        const flashKey = `m:${modeId}:aw:${award.symbolId}:${award.count}`;
        awardTiles.push({
          key: flashKey,
          kind: "aw",
          kindLabel: `${tag} Aw`,
          name: `${tag} ${symbolName(draft, award.symbolId)} ${award.count}×`,
          baseVal,
          currentVal,
          minVal,
          maxVal: Math.max(maxVal, currentVal, baseVal + 0.1),
          unit: "×",
          changed: Math.abs(currentVal - baseVal) > 1e-6,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (
      modeScope.reelCounts &&
      modeSupport.reelCounts &&
      !modeScope.stripArrangement
    ) {
      const mCountMap = new Map<string, number>();
      for (const c of modeEdits?.counts ?? []) {
        mCountMap.set(`${c.reel}:${c.symbolId}`, c.count);
      }
      const { included } = fitCountScope(modeDraft, {
        kind: "all",
        awards: false,
        reels: true,
      });
      for (const reel of included) {
        const strip = modeDraft.strips[reel] ?? [];
        const fixedCounts = reelConstraints(modeDraft, reel).counts;
        const locks = (modeDraft.lockedStops ?? []).filter(
          (l) => l.reel === reel,
        );
        for (const sym of modeDraft.symbols) {
          if (
            !sym.enabled ||
            sym.weight.policy === "Locked" ||
            fixedCounts.some((f) => f.symbolId === sym.id)
          )
            continue;
          const baseVal = countStops(strip, sym.id);
          const currentVal = mCountMap.get(`${reel}:${sym.id}`) ?? baseVal;
          const minVal = locks.filter((l) => strip[l.stop] === sym.id).length;
          const maxVal = Math.max(baseVal + 4, currentVal, strip.length);
          const flashKey = `m:${modeId}:rl:${reel}:${sym.id}`;
          reelTiles.push({
            key: flashKey,
            kind: "rl",
            kindLabel: `${tag} Rl`,
            name: `${tag} R${reel + 1} ${sym.name}`,
            baseVal,
            currentVal,
            minVal,
            maxVal,
            unit: "st",
            changed: currentVal !== baseVal,
            flash: flashedGenes?.get(flashKey),
          });
        }
      }
    } else if (modeScope.stripArrangement && modeSupport.stripArrangement) {
      for (const [reel, strip] of modeDraft.strips.entries()) {
        const baseLen = strip.length;
        const patch = modeEdits?.stripArrangements?.find(
          (entry) => entry.reel === reel,
        )?.patch;
        const flashKey = `m:${modeId}:ar:${reel}`;
        reelTiles.push({
          key: flashKey,
          kind: "rl",
          kindLabel: `${tag} St`,
          name: `${tag} R${reel + 1} strip`,
          baseVal: baseLen,
          currentVal: patch?.length ?? baseLen,
          minVal: Math.max(1, baseLen - 4),
          maxVal: baseLen + 4,
          unit: "st",
          changed:
            (patch?.stops.length ?? 0) > 0 ||
            (patch !== undefined && patch.length !== baseLen),
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (
      modeScope.weights &&
      modeSupport.weights &&
      !(isTopFs && useFeatureWeights)
    ) {
      const mWeightMap = new Map<string, number>();
      for (const w of modeEdits?.weights ?? []) {
        mWeightMap.set(w.symbolId, w.weight);
      }
      for (const [id, baseVal] of cellWeightRows(modeDraft) ?? []) {
        const sym = modeDraft.symbols.find((s) => s.id === id);
        if (!sym?.enabled || sym.weight.policy === "Locked") continue;
        const currentVal = mWeightMap.get(id) ?? baseVal;
        const minVal =
          sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
        const maxVal =
          sym.weight.policy === "Bounded"
            ? (sym.weight.max ?? 60)
            : Math.max(60, baseVal, currentVal);
        const flashKey = `m:${modeId}:wt:${id}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: `${tag} Wt`,
          name: `${tag} ${sym.name}`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (modeScope.gridRefillWeights && modeSupport.gridRefillWeights) {
      const mRefillMap = new Map<string, number>();
      for (const w of modeEdits?.gridRefillWeights ?? []) {
        mRefillMap.set(w.symbolId, w.weight);
      }
      for (const [id, baseVal] of modeDraft.gridEffects?.refill ?? []) {
        const sym = modeDraft.symbols.find((s) => s.id === id);
        if (sym?.weight.policy === "Locked") continue;
        const currentVal = mRefillMap.get(id) ?? baseVal;
        const flashKey = `m:${modeId}:gr:${id}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: `${tag} Ref`,
          name: `${tag} Refill ${sym?.name ?? id}`,
          baseVal,
          currentVal,
          minVal: 1,
          maxVal: Math.max(60, baseVal * 3, currentVal),
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (modeScope.gridCoinWeights && modeSupport.gridCoinWeights) {
      const mCoinMap = new Map<string, number>();
      for (const w of modeEdits?.gridCoinWeights ?? []) {
        mCoinMap.set(`${w.actionId}:${w.amount}`, w.weight);
      }
      for (const action of modeDraft.gridEffects?.actions ?? []) {
        if (
          (action.kind !== "collect" && action.kind !== "lock") ||
          !action.values
        )
          continue;
        for (const [amount, baseVal] of action.values) {
          const currentVal = mCoinMap.get(`${action.id}:${amount}`) ?? baseVal;
          const flashKey = `m:${modeId}:gc:${action.id}:${amount}`;
          weightTiles.push({
            key: flashKey,
            kind: "wt",
            kindLabel: `${tag} Coin`,
            name: `${tag} ${multiplier(BigInt(amount))}`,
            baseVal,
            currentVal,
            minVal: 1,
            maxVal: Math.max(20, baseVal * 3, currentVal),
            unit: "w",
            changed: currentVal !== baseVal,
            flash: flashedGenes?.get(flashKey),
          });
        }
      }
    }

    if (
      modeScope.holdSpinRules &&
      modeSupport.holdSpinRules &&
      draft.holdSpin &&
      draft.holdSpin.modeId === modeId
    ) {
      const hs = draft.holdSpin;
      const hsEdits = modeEdits?.holdSpinRules;
      const hsFields: {
        key: string;
        name: string;
        baseVal: number;
        currentVal: number;
        minVal: number;
        maxVal: number;
        unit: "sp" | "×";
      }[] = [
        {
          key: `m:${modeId}:hs:initialSpins`,
          name: "H&S spins",
          baseVal: hs.initialSpins,
          currentVal: hsEdits?.initialSpins ?? hs.initialSpins,
          minVal: Math.max(1, hs.initialSpins - 1),
          maxVal: Math.max(hs.initialSpins, Math.min(16, hs.initialSpins + 3)),
          unit: "sp",
        },
      ];
      if (hs.fullGridBonus !== undefined) {
        const baseBonus = Number(BigInt(hs.fullGridBonus)) / 1_000_000;
        const curBonus =
          hsEdits?.fullGridBonus !== undefined
            ? Number(BigInt(hsEdits.fullGridBonus)) / 1_000_000
            : baseBonus;
        hsFields.push({
          key: `m:${modeId}:hs:fullGridBonus`,
          name: "Full-grid bonus",
          baseVal: baseBonus,
          currentVal: curBonus,
          minVal: Math.max(1, baseBonus * 0.25),
          maxVal: Math.max(baseBonus * 4, curBonus),
          unit: "×",
        });
      }
      const multiplierMatters =
        hs.multiplyCoins === true ||
        hs.initialMultiplier > 1 ||
        hs.multiplierIncrement > 0 ||
        modeDraft.awards.length > 0;
      if (multiplierMatters) {
        hsFields.push({
          key: `m:${modeId}:hs:initialMultiplier`,
          name: "H&S start mult",
          baseVal: hs.initialMultiplier,
          currentVal: hsEdits?.initialMultiplier ?? hs.initialMultiplier,
          minVal: 1,
          maxVal: Math.max(
            hs.initialMultiplier,
            Math.min(
              16,
              Math.max(hs.initialMultiplier + 3, hs.initialMultiplier * 2),
            ),
          ),
          unit: "×",
        });
        hsFields.push({
          key: `m:${modeId}:hs:multiplierIncrement`,
          name: "H&S mult step",
          baseVal: hs.multiplierIncrement,
          currentVal: hsEdits?.multiplierIncrement ?? hs.multiplierIncrement,
          minVal: 0,
          maxVal: Math.max(
            hs.multiplierIncrement,
            Math.min(
              8,
              Math.max(hs.multiplierIncrement + 2, hs.multiplierIncrement * 2),
            ),
          ),
          unit: "×",
        });
      }
      for (const f of hsFields) {
        weightTiles.push({
          key: f.key,
          kind: "wt",
          kindLabel: "H&S Rule",
          name: f.name,
          baseVal: f.baseVal,
          currentVal: f.currentVal,
          minVal: f.minVal,
          maxVal: Math.max(f.maxVal, f.currentVal),
          unit: f.unit,
          changed: Math.abs(f.currentVal - f.baseVal) > 1e-6,
          flash: flashedGenes?.get(f.key),
        });
      }
    }
  }

  const allTiles = [...awardTiles, ...reelTiles, ...weightTiles];
  const totalUnlocked = allTiles.length;
  const totalEvolved = countGeneticEdits(edits);

  // Select up to 10 key tiles with balanced representation across Awards, Reels, and Weights,
  // prioritizing mutated genes inside each group so `All` always showcases multi-layer evolution.
  const picked: GenomeTile[] = [];
  const seen = new Set<string>();
  const addTile = (tile: GenomeTile) => {
    if (seen.has(tile.key) || picked.length >= 10) return;
    seen.add(tile.key);
    picked.push(tile);
  };

  const changedAwards = awardTiles.filter((t) => t.changed);
  const changedReels = reelTiles.filter((t) => t.changed);
  const changedWeights = weightTiles.filter((t) => t.changed);

  for (const tile of changedAwards.slice(0, 4)) addTile(tile);
  for (const tile of changedReels.slice(0, 3)) addTile(tile);
  for (const tile of changedWeights.slice(0, 3)) addTile(tile);
  for (const tile of allTiles) {
    if (tile.changed) addTile(tile);
  }
  // Fill balanced defaults across enabled groups up to 10 tiles
  const buckets = [
    awardTiles.slice(0, 4),
    reelTiles.slice(0, 2),
    weightTiles.slice(0, 4),
  ];
  for (const bucket of buckets) {
    for (const tile of bucket) addTile(tile);
  }
  for (const tile of allTiles) addTile(tile);

  return {
    tiles: picked,
    totalUnlocked,
    totalEvolved,
    awardCount: awardTiles.length,
    reelCount: reelTiles.length,
    weightCount: weightTiles.length,
    weightLabel,
  };
}

function formatGeneValue(tile: GenomeTile, val: number) {
  if (tile.unit === "×") {
    return `${Number.isInteger(val) ? val.toFixed(1) : val.toFixed(1)}×`;
  }
  if (tile.unit === "st") return `${Math.round(val)}st`;
  if (tile.unit === "sp") return `${Math.round(val)}sp`;
  return `${Math.round(val)}`;
}

function formatGeneDelta(tile: GenomeTile) {
  const diff = Number((tile.currentVal - tile.baseVal).toFixed(1));
  const sign = diff > 0 ? "+" : "";
  if (tile.unit === "×") return `${sign}${diff.toFixed(1)}`;
  return `${sign}${Math.round(diff)}`;
}

function scopeSummaryLabel(draft: LinesDraft, scope: GeneticScope) {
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

function latticeScopeSummary(draft: LinesDraft, scope: FitScope) {
  if (scope.kind === "arrangement") return `Reel ${scope.reel + 1} arrangement`;
  if (scope.kind === "distribution")
    return `${scope.feature ? "FS" : "Base"} ${scope.symbolId ? symbolName(draft, scope.symbolId) : "weights"}`;
  if (scope.kind === "reel") return `Reel ${scope.reel + 1} counts`;
  if (scope.kind === "paytable")
    return `${symbolName(draft, scope.symbolId)} awards`;
  return scope.awards ? (scope.reels ? "Awards + Reels" : "Awards") : "Reels";
}

function originTagClass(origin: GeneticOrigin, isVerifiedLeader: boolean) {
  if (isVerifiedLeader) return "holdout";
  return origin;
}

function originTagLabel(origin: GeneticOrigin, isVerifiedLeader: boolean) {
  if (isVerifiedLeader) return "Holdout ✓";
  if (origin === "elite") return "Elite";
  if (origin === "crossover") return "Crossover";
  if (origin === "mutation") return "Mutated";
  if (origin === "immigrant") return "Immigrant";
  if (origin === "seeded") return "Seeded";
  return "Baseline";
}

function originDotColor(origin: GeneticOrigin) {
  if (origin === "elite") return "#68e5ca";
  if (origin === "crossover") return "#60d3ee";
  if (origin === "mutation" || origin === "immigrant") return "#b79cf9";
  return "#a5b6cc";
}

interface SwarmPointDisplay {
  readonly id: string;
  readonly rtpPct: number;
  readonly hitPct: number;
  readonly prevRtpPct?: number | undefined;
  readonly prevHitPct?: number | undefined;
  readonly loss: number;
  readonly origin: GeneticOrigin;
  readonly isLeader: boolean;
  readonly title: string;
  readonly ariaLabel: string;
  readonly tagClass: string;
  readonly tagLabel: string;
  readonly color: string;
}

function SwarmPanel({
  isLattice,
  timeline,
  activeFrame,
  blend,
  reducedMotion,
  targetRtpPct,
  targetHitPct,
  isVerified,
  totalRejections,
  latticeReport,
  latticeRanking,
  reachableCeilingHitPct,
  targetStop,
}: {
  isLattice: boolean;
  timeline: EvolutionTimeline;
  activeFrame: EvolutionFrame | undefined;
  blend: number;
  reducedMotion: boolean;
  targetRtpPct: number | null;
  targetHitPct: number;
  isVerified: boolean;
  totalRejections: number;
  latticeReport: FitReport | undefined;
  latticeRanking: LatticeReportState["ranking"] | undefined;
  reachableCeilingHitPct: number | null;
  targetStop?: GeneticTargetStop | undefined;
}) {
  const [focusedDotIdx, setFocusedDotIdx] = useState(0);
  const dotRefs = useRef<(SVGGElement | null)[]>([]);

  const points: readonly SwarmPointDisplay[] = useMemo(() => {
    if (isLattice) {
      if (!latticeReport) {
        return [
          {
            id: "base",
            rtpPct: timeline.baselineRtpPct,
            hitPct: timeline.baselineHitPct,
            loss: timeline.baselineLoss,
            origin: "baseline",
            isLeader: false,
            title: "Current Draft",
            ariaLabel: `Baseline draft, ${timeline.baselineRtpPct.toFixed(2)}% RTP, ${timeline.baselineHitPct.toFixed(1)}% hit`,
            tagClass: "baseline",
            tagLabel: "Baseline",
            color: "#a5b6cc",
          },
        ];
      }
      const list: SwarmPointDisplay[] = [];
      if (latticeReport.baseline) {
        const bRtp = metricsToRtpPct(latticeReport.baseline);
        const bHit = metricsToHitPct(latticeReport.baseline);
        list.push({
          id: "base",
          rtpPct: bRtp,
          hitPct: bHit,
          loss: 0,
          origin: "baseline",
          isLeader: false,
          title: "Current Draft",
          ariaLabel: `Baseline, ${bRtp.toFixed(2)}% RTP, ${bHit.toFixed(1)}% hit`,
          tagClass: "baseline",
          tagLabel: "Baseline",
          color: "#a5b6cc",
        });
      }
      const leaderHash = latticeRanking?.[0]?.candidate.snapshotHash;
      const lossByHash = new Map(
        (latticeRanking ?? []).map((row) => [
          row.candidate.snapshotHash,
          fractionNumber(row.loss),
        ]),
      );
      for (const cand of latticeReport.ranked.slice(0, 32)) {
        const cRtp = metricsToRtpPct(cand.metrics);
        const cHit = metricsToHitPct(cand.metrics);
        const cLoss = lossByHash.get(cand.snapshotHash) ?? 0;
        const isLeader = cand.snapshotHash === leaderHash;
        list.push({
          id: `${cand.iteration}:${cand.snapshotHash}`,
          rtpPct: cRtp,
          hitPct: cHit,
          loss: cLoss,
          origin: isLeader ? "elite" : "crossover",
          isLeader,
          title: `Trial ${cand.iteration}`,
          ariaLabel: `Trial ${cand.iteration}, ${cRtp.toFixed(2)}% RTP, ${cHit.toFixed(1)}% hit, loss ${cLoss.toFixed(3)}`,
          tagClass: isLeader ? "elite" : "crossover",
          tagLabel: isLeader ? "Best trial" : "Trial",
          color: isLeader ? "#68e5ca" : "#60d3ee",
        });
      }
      return list;
    }

    if (!activeFrame || activeFrame.population.length === 0) {
      return [
        {
          id: "base",
          rtpPct: timeline.baselineRtpPct,
          hitPct: timeline.baselineHitPct,
          loss: timeline.baselineLoss,
          origin: "baseline",
          isLeader: false,
          title: "Current Draft",
          ariaLabel: `Baseline draft, ${timeline.baselineRtpPct.toFixed(2)}% RTP, ${timeline.baselineHitPct.toFixed(1)}% hit`,
          tagClass: "baseline",
          tagLabel: "Baseline",
          color: "#a5b6cc",
        },
      ];
    }

    const interpolated = interpolateSwarmPoints(
      activeFrame,
      blend,
      reducedMotion,
    );
    return interpolated.map((pt, idx) => {
      const verifiedLeader = isVerified && pt.isLeader;
      return {
        id: `${activeFrame.generation}:${idx}:${pt.snapshotHash}`,
        rtpPct: pt.rtpPct,
        hitPct: pt.hitPct,
        prevRtpPct: pt.prevRtpPct,
        prevHitPct: pt.prevHitPct,
        loss: pt.loss,
        origin: pt.origin,
        isLeader: pt.isLeader,
        title: pt.isLeader
          ? verifiedLeader
            ? "Champion A"
            : `Gen ${activeFrame.generation} Leader`
          : pt.origin === "baseline"
            ? "Current Draft"
            : `Genome #${idx + 1}`,
        ariaLabel: `Genome ${idx + 1} (${pt.origin}), ${pt.rtpPct.toFixed(2)}% RTP, ${pt.hitPct.toFixed(1)}% hit, loss ${pt.loss.toFixed(3)}`,
        tagClass: originTagClass(pt.origin, verifiedLeader),
        tagLabel: originTagLabel(pt.origin, verifiedLeader),
        color: originDotColor(pt.origin),
      };
    });
  }, [
    activeFrame,
    blend,
    isLattice,
    isVerified,
    latticeRanking,
    latticeReport,
    reducedMotion,
    timeline.baselineHitPct,
    timeline.baselineLoss,
    timeline.baselineRtpPct,
  ]);

  const safeIdx = Math.min(focusedDotIdx, Math.max(0, points.length - 1));
  const activePoint = points[safeIdx] ?? points[0];

  // Outlier-resistant Swarm axes: in Genetic mode trust timeline percentile bounds;
  // in Lattice mode span Target, Baseline, and evaluated Lattice points cleanly.
  const [rtpLo, rtpHi, hitLo, hitHi] = useMemo(() => {
    if (!isLattice) {
      return [
        timeline.rtpDomain[0],
        timeline.rtpDomain[1],
        timeline.hitDomain[0],
        timeline.hitDomain[1],
      ] as const;
    }
    const anchorRtp = targetRtpPct ?? 95;
    let minR = anchorRtp - 4;
    let maxR = anchorRtp + 4;
    let minH = targetHitPct - 4;
    let maxH = targetHitPct + 4;
    if (latticeReport) {
      for (const p of points) {
        if (p.rtpPct < minR) minR = p.rtpPct;
        if (p.rtpPct > maxR) maxR = p.rtpPct;
        if (p.hitPct < minH) minH = p.hitPct;
        if (p.hitPct > maxH) maxH = p.hitPct;
      }
    }
    const rSpan = Math.max(8, maxR - minR);
    const hSpan = Math.max(8, maxH - minH);
    const loR = Math.max(0, Math.floor((minR - rSpan * 0.1) / 2) * 2);
    const hiR = Math.ceil((maxR + rSpan * 0.1) / 2) * 2;
    const loH = Math.max(0, Math.floor((minH - hSpan * 0.1) / 2) * 2);
    const hiH = Math.min(100, Math.ceil((maxH + hSpan * 0.1) / 2) * 2);
    return [loR, Math.max(loR + 6, hiR), loH, Math.max(loH + 6, hiH)] as const;
  }, [
    isLattice,
    latticeReport,
    points,
    targetHitPct,
    targetRtpPct,
    timeline.hitDomain,
    timeline.rtpDomain,
  ]);

  const sx = useCallback(
    (v: number) =>
      40 +
      ((Math.max(rtpLo, Math.min(rtpHi, v)) - rtpLo) /
        Math.max(1, rtpHi - rtpLo)) *
        402,
    [rtpLo, rtpHi],
  );
  const sy = useCallback(
    (v: number) =>
      172 -
      ((Math.max(hitLo, Math.min(hitHi, v)) - hitLo) /
        Math.max(1, hitHi - hitLo)) *
        150,
    [hitLo, hitHi],
  );

  // Place interior ticks with generous margins away from `RTP →` and top tip overlay
  const rtpTicks = useMemo(
    () =>
      [0.12, 0.34, 0.56, 0.78].map((f) =>
        Math.round(rtpLo + (rtpHi - rtpLo) * f),
      ),
    [rtpLo, rtpHi],
  );

  const hitTicks = useMemo(
    () =>
      [0.14, 0.4, 0.66, 0.88].map((f) =>
        Math.round(hitLo + (hitHi - hitLo) * f),
      ),
    [hitLo, hitHi],
  );

  const tx = sx(targetRtpPct ?? timeline.baselineRtpPct);
  const ty = sy(targetHitPct);
  const bx = sx(
    isLattice && latticeReport?.baseline
      ? metricsToRtpPct(latticeReport.baseline)
      : timeline.baselineRtpPct,
  );
  const by = sy(
    isLattice && latticeReport?.baseline
      ? metricsToHitPct(latticeReport.baseline)
      : timeline.baselineHitPct,
  );

  const championPathPoints = useMemo(() => {
    if (isLattice || !activeFrame || activeFrame.generation <= 0) return "";
    return timeline.frames
      .filter((f) => f.generation <= activeFrame.generation)
      .map(
        (f) => `${sx(f.bestRtpPct).toFixed(1)},${sy(f.bestHitPct).toFixed(1)}`,
      )
      .join(" ");
  }, [activeFrame, isLattice, sx, sy, timeline.frames]);

  const handleDotKeyDown = (
    event: KeyboardEvent<SVGGElement>,
    index: number,
  ) => {
    if (points.length === 0) return;
    let next: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (index + 1) % points.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (index - 1 + points.length) % points.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = points.length - 1;
    }
    if (next === undefined) return;
    event.preventDefault();
    setFocusedDotIdx(next);
    dotRefs.current[next]?.focus();
  };

  const subtitle = isLattice
    ? latticeReport
      ? `${latticeReport.iterationsEvaluated} / ${latticeReport.pointsInBudget} deterministic trials`
      : "Deterministic lattice neighborhood"
    : !activeFrame || activeFrame.generation === 0
      ? "Baseline vs Target"
      : `${activeFrame.population.length} genomes · Gen ${activeFrame.generation}${
          activeFrame.rejectedCount > 0
            ? ` · ${activeFrame.rejectedCount} blocked`
            : totalRejections > 0
              ? ` · ${totalRejections} blocked total`
              : ""
        }`;

  return (
    <section
      className="opt-panel-card"
      aria-label={isLattice ? "Trial space" : "Population swarm"}
      data-tour="optimize-swarm"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Trial space" : "Population swarm"}{" "}
          <small>{subtitle}</small>
        </h2>
        <div className="opt-legend-row">
          {isLattice ? (
            <>
              <span className="opt-lg">
                <i style={{ background: "#68e5ca" }} />
                Best
              </span>
              <span className="opt-lg">
                <i style={{ background: "#60d3ee" }} />
                Trial
              </span>
            </>
          ) : (
            <>
              <span className="opt-lg">
                <i style={{ background: "#68e5ca" }} />
                Elite
              </span>
              <span className="opt-lg">
                <i style={{ background: "#60d3ee" }} />
                Cross
              </span>
              <span className="opt-lg">
                <i style={{ background: "#b79cf9" }} />
                Mutate
              </span>
            </>
          )}
        </div>
      </div>
      <div className="opt-swarm-wrap">
        {activePoint && (
          <div className="opt-swarm-tip">
            <span className={`opt-tag ${activePoint.tagClass}`}>
              {activePoint.tagLabel}
            </span>
            <b>{activePoint.title}</b>
            <span>
              {activePoint.rtpPct.toFixed(2)}% RTP ·{" "}
              {activePoint.hitPct.toFixed(1)}% Hit
              {activePoint.loss > 0
                ? ` · Loss ${activePoint.loss.toFixed(3)}`
                : ""}
            </span>
          </div>
        )}
        <svg
          className="opt-swarm-svg"
          viewBox="0 0 460 196"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={
            isLattice
              ? "Lattice trial space plotting RTP versus hit rate"
              : "Population swarm plotting RTP versus hit rate"
          }
        >
          {rtpTicks.map((tick) => {
            const x = sx(tick);
            return (
              <g key={`r:${tick}`}>
                <line
                  x1={x}
                  y1={14}
                  x2={x}
                  y2={174}
                  stroke="#1b2637"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={189}
                  textAnchor="middle"
                  fill="#6f8099"
                  fontSize="9.5"
                >
                  {tick}%
                </text>
              </g>
            );
          })}
          {hitTicks.map((tick) => {
            const y = sy(tick);
            return (
              <g key={`h:${tick}`}>
                <line
                  x1={36}
                  y1={y}
                  x2={446}
                  y2={y}
                  stroke="#1b2637"
                  strokeWidth={1}
                />
                <text
                  x={31}
                  y={y + 3}
                  textAnchor="end"
                  fill="#6f8099"
                  fontSize="9.5"
                >
                  {tick}%
                </text>
              </g>
            );
          })}
          <text x={444} y={189} textAnchor="end" fill="#7d8aa0" fontSize="9">
            RTP →
          </text>
          <text
            x={12}
            y={170}
            fill="#7d8aa0"
            fontSize="8.5"
            transform="rotate(-90 12 170)"
          >
            Hit Rate ↑
          </text>

          {reachableCeilingHitPct !== null && (
            <g>
              <rect
                x={36}
                y={14}
                width={410}
                height={Math.max(0, sy(reachableCeilingHitPct) - 14)}
                fill="#ffbd75"
                fillOpacity={0.04}
              />
              <line
                x1={36}
                y1={sy(reachableCeilingHitPct)}
                x2={446}
                y2={sy(reachableCeilingHitPct)}
                stroke="#ffbd75"
                strokeOpacity={0.55}
                strokeDasharray="4 3"
              />
              <text
                x={442}
                y={Math.max(24, sy(reachableCeilingHitPct) - 5)}
                textAnchor="end"
                fill="#ffbd75"
                fontSize="9"
              >
                Scope ceiling ≈ {reachableCeilingHitPct.toFixed(1)}% hit (base
                strips locked)
              </text>
            </g>
          )}

          {/* Target tolerance zone (Until target mode) */}
          {!isLattice && targetStop && (
            <g className="opt-target-zone" aria-hidden="true">
              {(() => {
                const hasRtpTol =
                  targetStop.rtpTolerancePpm !== undefined &&
                  targetRtpPct !== null;
                const hasHitTol = targetStop.hitTolerancePpm !== undefined;
                const rtpTolPct = (targetStop.rtpTolerancePpm ?? 0) / 10_000;
                const hitTolPct = (targetStop.hitTolerancePpm ?? 0) / 10_000;
                const rawX1 = hasRtpTol ? sx(targetRtpPct - rtpTolPct) : 46;
                const rawX2 = hasRtpTol ? sx(targetRtpPct + rtpTolPct) : 446;
                const rawY1 = hasHitTol ? sy(targetHitPct + hitTolPct) : 14;
                const rawY2 = hasHitTol ? sy(targetHitPct - hitTolPct) : 174;
                const w = hasRtpTol
                  ? Math.max(10, rawX2 - rawX1)
                  : rawX2 - rawX1;
                const h = hasHitTol
                  ? Math.max(10, rawY2 - rawY1)
                  : rawY2 - rawY1;
                const x = hasRtpTol
                  ? Math.max(46, Math.min(446 - w, tx - w / 2))
                  : 46;
                const y = hasHitTol
                  ? Math.max(14, Math.min(174 - h, ty - h / 2))
                  : 14;
                return (
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={3}
                    fill="#68e5ca"
                    fillOpacity={0.1}
                    stroke="#68e5ca"
                    strokeOpacity={0.62}
                    strokeWidth={1.1}
                    strokeDasharray="3 2"
                  />
                );
              })()}
            </g>
          )}

          {/* Target crosshair & rings */}
          <g>
            <circle
              cx={tx}
              cy={ty}
              r={54}
              fill="none"
              stroke="#ffbd75"
              strokeOpacity={0.11}
              strokeDasharray="3 3"
            />
            <circle
              cx={tx}
              cy={ty}
              r={28}
              fill="none"
              stroke="#ffbd75"
              strokeOpacity={0.2}
              strokeDasharray="2 2"
            />
            <line
              x1={tx - 11}
              y1={ty}
              x2={tx + 11}
              y2={ty}
              stroke="#ffbd75"
              strokeWidth={1.3}
              strokeOpacity={0.85}
            />
            <line
              x1={tx}
              y1={ty - 11}
              x2={tx}
              y2={ty + 11}
              stroke="#ffbd75"
              strokeWidth={1.3}
              strokeOpacity={0.85}
            />
            <circle
              cx={tx}
              cy={ty}
              r={4.5}
              fill="none"
              stroke="#ffbd75"
              strokeWidth={1.5}
            />
            <text
              x={Math.min(410, tx + 9)}
              y={Math.max(24, ty - 9)}
              fill="#ffbd75"
              fontSize="9.5"
              fontWeight="650"
            >
              Target
            </text>
          </g>

          {/* Baseline marker */}
          <g>
            <circle
              cx={bx}
              cy={by}
              r={4.5}
              fill="#182233"
              stroke="#899bb4"
              strokeWidth={1.4}
              strokeDasharray="2 1.5"
            />
            <text x={bx + 7} y={by + 11} fill="#899bb4" fontSize="9">
              Baseline
            </text>
          </g>

          {/* Champion path */}
          {championPathPoints && (
            <polyline
              points={championPathPoints}
              fill="none"
              stroke="#68e5ca"
              strokeOpacity={0.42}
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
          )}

          {/* Parent-child lineage lines */}
          {!isLattice &&
            activeFrame &&
            activeFrame.generation > 0 &&
            points.map((pt) => {
              if (pt.prevRtpPct === undefined || pt.prevHitPct === undefined)
                return null;
              return (
                <line
                  key={`line:${pt.id}`}
                  x1={sx(pt.prevRtpPct).toFixed(1)}
                  y1={sy(pt.prevHitPct).toFixed(1)}
                  x2={sx(pt.rtpPct).toFixed(1)}
                  y2={sy(pt.hitPct).toFixed(1)}
                  stroke={pt.color}
                  strokeOpacity={pt.origin === "elite" ? 0.32 : 0.14}
                  strokeWidth={1}
                />
              );
            })}

          {/* Interactive population dots with roving tabindex */}
          {points.map((pt, idx) => {
            const x = sx(pt.rtpPct);
            const y = sy(pt.hitPct);
            const r = pt.isLeader ? 5.5 : pt.origin === "elite" ? 4.3 : 3.5;
            return (
              <g
                key={pt.id}
                ref={(el) => {
                  dotRefs.current[idx] = el;
                }}
                className="opt-swarm-dot"
                role="button"
                tabIndex={idx === safeIdx ? 0 : -1}
                aria-label={pt.ariaLabel}
                onMouseEnter={() => setFocusedDotIdx(idx)}
                onFocus={() => setFocusedDotIdx(idx)}
                onClick={() => setFocusedDotIdx(idx)}
                onKeyDown={(event) => handleDotKeyDown(event, idx)}
              >
                {pt.isLeader && (
                  <circle
                    cx={x}
                    cy={y}
                    r={11}
                    fill="#68e5ca"
                    fillOpacity={0.14}
                  />
                )}
                <circle
                  className="opt-hit-ring"
                  cx={x}
                  cy={y}
                  r={r + 4}
                  fill="transparent"
                  stroke="transparent"
                />
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={pt.color}
                  fillOpacity={pt.isLeader ? 1 : 0.82}
                  stroke={pt.isLeader ? "#ffffff" : undefined}
                  strokeWidth={pt.isLeader ? 1.6 : undefined}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

function RibbonPanel({
  isLattice,
  metric,
  onMetric,
  timeline,
  activeFrame,
  playCursor,
  maxScrubGen,
  onScrub,
  targetRtpPct,
  targetHitPct,
  latticeReport,
  latticeRanking,
  latticeBaselineLoss,
}: {
  isLattice: boolean;
  metric: RibbonMetric;
  onMetric: (next: RibbonMetric) => void;
  timeline: EvolutionTimeline;
  activeFrame: EvolutionFrame | undefined;
  playCursor: number;
  maxScrubGen: number;
  onScrub: (gen: number) => void;
  targetRtpPct: number | null;
  targetHitPct: number;
  latticeReport: FitReport | undefined;
  latticeRanking: LatticeReportState["ranking"] | undefined;
  latticeBaselineLoss: number;
}) {
  const fillId = useId();
  const W = 400;
  const H = 112;
  const padL = 32;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const gw = W - padL - padR;
  const gh = H - padT - padB;

  const totalGens = Math.max(1, timeline.totalGenerations);
  const currentGen = activeFrame?.generation ?? playCursor;

  // Compute KPIs
  const latticeLeader = latticeRanking?.[0];
  const bestLoss = isLattice
    ? latticeLeader
      ? fractionNumber(latticeLeader.loss)
      : latticeBaselineLoss
    : (activeFrame?.bestLoss ?? 0);
  const rawBaseLoss = isLattice
    ? latticeBaselineLoss
    : timeline.frames.length > 0
      ? timeline.baselineLoss
      : 0;
  const dropPct =
    bestLoss > 0 && rawBaseLoss > 0 && bestLoss < rawBaseLoss
      ? Math.round((1 - bestLoss / rawBaseLoss) * 100)
      : 0;

  const currentRtp = isLattice
    ? latticeLeader
      ? metricsToRtpPct(latticeLeader.candidate.metrics)
      : latticeReport?.baseline
        ? metricsToRtpPct(latticeReport.baseline)
        : (targetRtpPct ?? 95)
    : (activeFrame?.bestRtpPct ?? timeline.baselineRtpPct);
  const currentHit = isLattice
    ? latticeLeader
      ? metricsToHitPct(latticeLeader.candidate.metrics)
      : latticeReport?.baseline
        ? metricsToHitPct(latticeReport.baseline)
        : targetHitPct
    : (activeFrame?.bestHitPct ?? timeline.baselineHitPct);

  const gapPp =
    targetRtpPct !== null
      ? currentRtp - targetRtpPct
      : currentHit - targetHitPct;

  const opsLabel = isLattice
    ? latticeReport
      ? `${latticeReport.method === "exact" ? "Exact" : "Sampled"} · ${latticeReport.rounds}r`
      : "BFS · 64 trials"
    : !activeFrame || activeFrame.generation === 0
      ? "Baseline"
      : `${activeFrame.operatorCounts.elite}E · ${activeFrame.operatorCounts.crossover}C · ${activeFrame.operatorCounts.mutation}M`;

  const uniqueMain = isLattice
    ? latticeReport
      ? `${latticeReport.ranked.length}`
      : "0"
    : `${activeFrame?.uniqueEvaluated ?? 0}`;
  const uniqueDenom = isLattice
    ? latticeReport
      ? `/${latticeReport.iterationsEvaluated}`
      : "/64"
    : `/${activeFrame?.totalEvaluated ?? 0}`;

  // Plot geometry
  const frameVal = useCallback(
    (frame: EvolutionFrame, kind: "best" | "med" | "worst") => {
      if (metric === "loss") {
        return kind === "best"
          ? frame.bestLoss
          : kind === "med"
            ? frame.medianLoss
            : frame.worstLoss;
      }
      if (metric === "rtp") {
        const deltaMed = Math.max(0, frame.medianLoss - frame.bestLoss);
        const deltaWorst = Math.max(0, frame.worstLoss - frame.bestLoss);
        return kind === "best"
          ? frame.bestRtpPct
          : kind === "med"
            ? frame.bestRtpPct - deltaMed * 2.5
            : frame.bestRtpPct - deltaWorst * 3.5;
      }
      const deltaMed = Math.max(0, frame.medianLoss - frame.bestLoss);
      const deltaWorst = Math.max(0, frame.worstLoss - frame.bestLoss);
      return kind === "best"
        ? frame.bestHitPct
        : kind === "med"
          ? frame.bestHitPct - deltaMed * 2
          : frame.bestHitPct - deltaWorst * 3;
    },
    [metric],
  );

  const [minV, maxV] = useMemo(() => {
    if (metric === "loss") {
      const top = isLattice
        ? Math.max(0.25, latticeBaselineLoss * 1.15)
        : Math.max(0.15, timeline.maxLoss);
      return [0, top] as const;
    }
    if (metric === "rtp") {
      const lo = Math.min(
        timeline.rtpDomain[0],
        (targetRtpPct ?? timeline.baselineRtpPct) - 3,
      );
      const hi = Math.max(
        timeline.rtpDomain[1],
        (targetRtpPct ?? timeline.baselineRtpPct) + 1.5,
      );
      return [lo, Math.max(lo + 4, hi)] as const;
    }
    const lo = Math.min(timeline.hitDomain[0], targetHitPct - 3);
    const hi = Math.max(timeline.hitDomain[1], targetHitPct + 1.5);
    return [lo, Math.max(lo + 4, hi)] as const;
  }, [
    isLattice,
    latticeBaselineLoss,
    metric,
    targetHitPct,
    targetRtpPct,
    timeline.baselineRtpPct,
    timeline.hitDomain,
    timeline.maxLoss,
    timeline.rtpDomain,
  ]);

  const xAt = (gen: number) => padL + (gen / totalGens) * gw;
  const yAt = (v: number) =>
    padT +
    (1 - Math.max(0, Math.min(1, (v - minV) / Math.max(1e-6, maxV - minV)))) *
      gh;

  const yTicks = useMemo(() => {
    if (metric === "loss") {
      return [maxV * 0.15, maxV * 0.5, maxV * 0.85];
    }
    const tgt = metric === "rtp" ? targetRtpPct : targetHitPct;
    const base = [minV + (maxV - minV) * 0.2, minV + (maxV - minV) * 0.55];
    return tgt !== null
      ? [...base, tgt]
      : [...base, minV + (maxV - minV) * 0.85];
  }, [maxV, metric, minV, targetHitPct, targetRtpPct]);

  const shownFrames = useMemo(
    () => timeline.frames.filter((f) => f.generation <= currentGen),
    [currentGen, timeline.frames],
  );

  const genAxisTicks = useMemo(() => {
    const step = Math.max(1, Math.round(totalGens / 4));
    const set = new Set<number>([0, totalGens]);
    for (let g = step; g < totalGens; g += step) set.add(g);
    return Array.from(set).sort((a, b) => a - b);
  }, [totalGens]);

  const scrubPct =
    maxScrubGen > 0
      ? Math.max(0, Math.min(100, (playCursor / maxScrubGen) * 100))
      : 0;

  return (
    <section
      className="opt-panel-card"
      aria-label={isLattice ? "Lattice convergence" : "Fitness convergence"}
      data-tour="optimize-ribbon"
    >
      <div className="opt-panel-head">
        <h2>
          {isLattice ? "Convergence" : "Fitness ribbon"}{" "}
          <small>
            {isLattice ? "Best trial loss" : "Best / Median / Spread"}
          </small>
        </h2>
        <div className="opt-metric-tabs" role="group" aria-label="Chart metric">
          {(
            [
              ["loss", "Loss"],
              ["rtp", "RTP"],
              ["hit", "Hit"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={metric === key ? "on" : undefined}
              aria-pressed={metric === key}
              onClick={() => onMetric(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-kpi-strip">
        <div className="opt-kpi">
          <span>Best Loss</span>
          <strong className="opt-green">
            {bestLoss > 0 ? bestLoss.toFixed(3) : "—"}
            {dropPct > 0 && <em className="opt-green">-{dropPct}%</em>}
          </strong>
        </div>
        <div className="opt-kpi">
          <span>{targetRtpPct !== null ? "RTP Gap" : "Hit Gap"}</span>
          <strong>
            {gapPp >= 0 ? "+" : ""}
            {gapPp.toFixed(2)}
            <em className="opt-muted">pp</em>
          </strong>
        </div>
        <div className="opt-kpi">
          <span>{isLattice ? "Method" : "Operators"}</span>
          <strong className="opt-ops-val">{opsLabel}</strong>
        </div>
        <div className="opt-kpi">
          <span>{isLattice ? "Eligible" : "Unique"}</span>
          <strong>
            {uniqueMain}
            <em className="opt-dim">{uniqueDenom}</em>
          </strong>
        </div>
      </div>

      <div className="opt-ribbon-wrap">
        <svg
          className="opt-ribbon-svg"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Optimization convergence trace"
        >
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#68e5ca" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#68e5ca" stopOpacity="0" />
            </linearGradient>
          </defs>

          {yTicks.map((tk, i) => {
            const y = yAt(tk);
            const isTarget =
              (metric === "rtp" &&
                targetRtpPct !== null &&
                Math.abs(tk - targetRtpPct) < 1e-4) ||
              (metric === "hit" && Math.abs(tk - targetHitPct) < 1e-4);
            return (
              <g key={`yt:${i}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke={isTarget ? "#ffbd75" : "#1b2637"}
                  strokeOpacity={isTarget ? 0.55 : 1}
                  strokeDasharray={isTarget ? "3 3" : undefined}
                />
                <text
                  x={padL - 4}
                  y={y + 3}
                  textAnchor="end"
                  fill={isTarget ? "#ffbd75" : "#6f8099"}
                  fontSize="8.5"
                >
                  {metric === "loss" ? tk.toFixed(2) : `${Math.round(tk)}%`}
                </text>
              </g>
            );
          })}

          {isLattice ? (
            <>
              {latticeReport && latticeReport.convergence.length > 0 && (
                <polyline
                  points={[
                    ...(latticeReport.baseline
                      ? [
                          `${padL.toFixed(1)},${yAt(
                            metric === "loss"
                              ? latticeBaselineLoss
                              : metric === "rtp"
                                ? metricsToRtpPct(latticeReport.baseline)
                                : metricsToHitPct(latticeReport.baseline),
                          ).toFixed(1)}`,
                        ]
                      : []),
                    ...latticeReport.convergence.map((row) => {
                      const tx =
                        padL +
                        ((row.iteration + 1) /
                          Math.max(1, latticeReport.pointsInBudget)) *
                          gw;
                      const matched = latticeRanking?.find(
                        (r) => r.candidate.snapshotHash === row.snapshotHash,
                      );
                      const tv =
                        metric === "loss"
                          ? matched
                            ? fractionNumber(matched.loss)
                            : latticeBaselineLoss
                          : metric === "rtp"
                            ? metricsToRtpPct(row.metrics)
                            : metricsToHitPct(row.metrics);
                      return `${tx.toFixed(1)},${yAt(tv).toFixed(1)}`;
                    }),
                  ].join(" ")}
                  fill="none"
                  stroke="#77c5fa"
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              )}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const trials = Math.round(
                  ratio * (latticeReport?.pointsInBudget ?? 64),
                );
                return (
                  <text
                    key={`t:${ratio}`}
                    x={padL + ratio * gw}
                    y={H - 4}
                    textAnchor="middle"
                    fill="#6f8099"
                    fontSize="8.5"
                  >
                    T{trials}
                  </text>
                );
              })}
            </>
          ) : (
            <>
              {shownFrames.length > 1 && (
                <>
                  <polygon
                    points={[
                      ...shownFrames.map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      ),
                      ...[...shownFrames]
                        .reverse()
                        .map(
                          (f) =>
                            `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "worst")).toFixed(1)}`,
                        ),
                    ].join(" ")}
                    fill="#60d3ee"
                    fillOpacity={0.1}
                  />
                  <polyline
                    points={shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "med")).toFixed(1)}`,
                      )
                      .join(" ")}
                    fill="none"
                    stroke="#77c5fa"
                    strokeOpacity={0.58}
                    strokeWidth={1.2}
                    strokeDasharray="3 2.5"
                  />
                  <polygon
                    points={`${shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      )
                      .join(
                        " ",
                      )} ${xAt(currentGen).toFixed(1)},${H - padB} ${xAt(0).toFixed(1)},${H - padB}`}
                    fill={`url(#${fillId})`}
                  />
                  <polyline
                    points={shownFrames
                      .map(
                        (f) =>
                          `${xAt(f.generation).toFixed(1)},${yAt(frameVal(f, "best")).toFixed(1)}`,
                      )
                      .join(" ")}
                    fill="none"
                    stroke="#68e5ca"
                    strokeWidth={2.1}
                    strokeLinejoin="round"
                  />
                </>
              )}

              {shownFrames
                .filter((f) => f.isBreakthrough)
                .map((f) => {
                  const x = xAt(f.generation);
                  const y = yAt(frameVal(f, "best"));
                  return (
                    <polygon
                      key={`bt:${f.generation}`}
                      points={`${x},${y - 4.2} ${x + 4.2},${y} ${x},${y + 4.2} ${x - 4.2},${y}`}
                      fill="#ffbd75"
                      stroke="#0b111c"
                      strokeWidth={1}
                    />
                  );
                })}

              {activeFrame && (
                <>
                  <line
                    x1={xAt(activeFrame.generation)}
                    y1={padT}
                    x2={xAt(activeFrame.generation)}
                    y2={H - padB}
                    stroke="#68e5ca"
                    strokeOpacity={0.45}
                    strokeWidth={1}
                  />
                  <circle
                    cx={xAt(activeFrame.generation)}
                    cy={yAt(frameVal(activeFrame, "best"))}
                    r={3.6}
                    fill="#68e5ca"
                    stroke="#ffffff"
                    strokeWidth={1.3}
                  />
                </>
              )}

              {genAxisTicks.map((gx) => (
                <text
                  key={`g:${gx}`}
                  x={xAt(gx)}
                  y={H - 4}
                  textAnchor="middle"
                  fill="#6f8099"
                  fontSize="8.5"
                >
                  G{gx}
                </text>
              ))}
            </>
          )}
        </svg>
      </div>

      {!isLattice && (
        <div className="opt-scrubber">
          <span className="opt-scrubber-label">
            Gen <b>{playCursor}</b>/{maxScrubGen}
          </span>
          <div className="opt-scrub-track">
            <div className="opt-scrub-rail" />
            <div
              className="opt-scrub-fill"
              style={{ width: `${scrubPct.toFixed(1)}%` }}
            />
            {maxScrubGen > 0 &&
              timeline.breakthroughGenerations.map((bt) => {
                if (bt > maxScrubGen) return null;
                return (
                  <span
                    key={bt}
                    className="opt-scrub-diamond"
                    style={{
                      left: `${((bt / maxScrubGen) * 100).toFixed(2)}%`,
                    }}
                    title={`Breakthrough at Gen ${bt}`}
                  />
                );
              })}
            <div
              className="opt-scrub-thumb"
              style={{ left: `${scrubPct.toFixed(1)}%` }}
            />
            <input
              className="opt-scrub-input"
              type="range"
              min={0}
              max={Math.max(1, maxScrubGen)}
              value={Math.min(playCursor, Math.max(1, maxScrubGen))}
              disabled={maxScrubGen === 0}
              aria-label="Scrub generation"
              onChange={(event) => onScrub(Number(event.currentTarget.value))}
            />
          </div>
          <span className="opt-scrub-bt">
            ◆ {timeline.breakthroughGenerations.length}{" "}
            {timeline.breakthroughGenerations.length === 1
              ? "breakthrough"
              : "breakthroughs"}
          </span>
        </div>
      )}
    </section>
  );
}

function GenomePanel({
  draft,
  scope,
  edits,
  flashedGenes,
  snapshotHash,
  isLattice,
  protectedCount,
}: {
  draft: LinesDraft;
  scope: GeneticScope;
  edits: GeneticCandidateEdits;
  flashedGenes?: ReadonlyMap<string, "c" | "m"> | undefined;
  snapshotHash: string | undefined;
  isLattice: boolean;
  protectedCount: number;
}) {
  const [filter, setFilter] = useState<GeneFilter>("all");
  const model = useMemo(
    () =>
      buildGenomeTiles(
        draft,
        scope,
        edits,
        isLattice ? undefined : flashedGenes,
      ),
    [draft, edits, flashedGenes, isLattice, scope],
  );

  const visibleTiles = useMemo(
    () =>
      filter === "all"
        ? model.tiles
        : model.tiles.filter((tile) => tile.kind === filter),
    [filter, model.tiles],
  );

  return (
    <section
      className="opt-panel-card"
      aria-label="Champion genome"
      data-tour="optimize-genome"
    >
      <div className="opt-panel-head">
        <h2>
          Champion genome{" "}
          <small>
            {model.totalUnlocked} genes · {model.totalEvolved} evolved
          </small>
        </h2>
        <div className="opt-metric-tabs" role="group" aria-label="Filter genes">
          {(
            [
              ["all", "All"],
              ["aw", "Awards"],
              ["rl", "Reels"],
              ["wt", model.weightLabel],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={filter === key ? "on" : undefined}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-genome-grid">
        {visibleTiles.length > 0 ? (
          visibleTiles.map((tile) => {
            const span = Math.max(0.001, tile.maxVal - tile.minVal);
            const pct = Math.max(
              6,
              Math.min(100, ((tile.currentVal - tile.minVal) / span) * 100),
            );
            const cls = [
              "opt-gene",
              tile.kind === "wt"
                ? "wt-gene"
                : tile.kind === "rl"
                  ? "rl-gene"
                  : "",
              tile.changed ? "changed" : "",
              tile.flash ? `flash-${tile.flash}` : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <div
                key={tile.key}
                className={cls}
                title={`${tile.name}: baseline ${formatGeneValue(tile, tile.baseVal)} → ${formatGeneValue(tile, tile.currentVal)}`}
              >
                <div className="opt-gene-top">
                  <span className={`opt-gene-kind ${tile.kind}`}>
                    {tile.kindLabel}
                  </span>
                  {tile.flash && (
                    <span
                      className={`opt-gene-pip ${tile.flash === "c" ? "opt-cyan" : "opt-violet"}`}
                    >
                      {tile.flash === "c" ? "C" : "M"}
                    </span>
                  )}
                </div>
                <div className="opt-gene-name">{tile.name}</div>
                <div className="opt-gene-val">
                  <span>{formatGeneValue(tile, tile.currentVal)}</span>
                  {tile.changed ? (
                    <span
                      className={`opt-delta ${tile.currentVal > tile.baseVal ? "opt-green" : "opt-gold"}`}
                    >
                      {formatGeneDelta(tile)}
                    </span>
                  ) : (
                    <span className="opt-dim" style={{ fontSize: "9.5px" }}>
                      base
                    </span>
                  )}
                </div>
                <div className="opt-gene-bar">
                  <i style={{ width: `${pct.toFixed(0)}%` }} />
                </div>
              </div>
            );
          })
        ) : (
          <p className="opt-fine" style={{ gridColumn: "1 / -1" }}>
            No unlocked genes match this filter. Enable parameter groups in
            Tuning.
          </p>
        )}
      </div>

      <div className="opt-genome-foot">
        <span>
          Tied awards synced · {protectedCount}{" "}
          {protectedCount === 1 ? "locked rule" : "locked rules"} preserved
        </span>
        <code>sha256: {shortHash(snapshotHash)} ✓</code>
      </div>
    </section>
  );
}

function CandidateDiffList({
  original,
  preview,
  geneticEdits,
  latticeCandidate,
  latticeVariants,
}: {
  original: LinesDraft;
  preview: LinesDraft | undefined;
  geneticEdits?: GeneticCandidateEdits | undefined;
  latticeCandidate?: FitCandidate | undefined;
  latticeVariants?: FitSettings["variants"] | undefined;
}) {
  const rows: {
    key: string;
    kind: "aw" | "rl" | "wt";
    kindLabel: string;
    label: string;
    before: string;
    after: string;
  }[] = [];

  if (geneticEdits) {
    const activeWager = activeWagerMode(original);
    const baseView =
      activeWager?.kind === "ante-bet"
        ? resolveModeDraft(original, activeWager.id).draft
        : original;
    if (geneticEdits.wagerCost !== undefined && activeWager) {
      rows.push({
        key: "wc:cost",
        kind: "wt",
        kindLabel: "Cost",
        label: `${activeWager.label} cost`,
        before: formatWagerMultiple(activeWager.cost),
        after: formatWagerMultiple(geneticEdits.wagerCost),
      });
    }
    for (const a of geneticEdits.awards) {
      const before =
        baseView.awards.find(
          (entry) => entry.symbolId === a.symbolId && entry.count === a.count,
        )?.multiplier ?? "—";
      rows.push({
        key: `aw:${a.symbolId}:${a.count}`,
        kind: "aw",
        kindLabel: "Award",
        label: `${symbolName(original, a.symbolId)} ${a.count}×`,
        before: `${before}×`,
        after: `${multiplier(BigInt(a.amount))}`,
      });
    }
    for (const c of geneticEdits.counts) {
      rows.push({
        key: `rl:${c.reel}:${c.symbolId}`,
        kind: "rl",
        kindLabel: "Reel",
        label: `R${c.reel + 1} ${symbolName(original, c.symbolId)}`,
        before: `${countStops(baseView.strips[c.reel] ?? [], c.symbolId)} stops`,
        after: `${c.count} stops`,
      });
    }
    for (const w of geneticEdits.baseWeights) {
      const before = cellWeightRows(baseView)?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `bw:${w.symbolId}`,
        kind: "wt",
        kindLabel: "Base Wt",
        label: `Base ${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const w of geneticEdits.featureWeights) {
      const before = featureIndependentWeights(original)?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `wt:${w.symbolId}`,
        kind: "wt",
        kindLabel: "FS Wt",
        label: `FS ${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const s of geneticEdits.stripArrangements) {
      const oldLen = baseView.strips[s.reel]?.length ?? 0;
      rows.push({
        key: `ar:${s.reel}`,
        kind: "rl",
        kindLabel: "Strip",
        label: `R${s.reel + 1} strip`,
        before: `${oldLen}st`,
        after: `${s.patch.length}st (${s.patch.stops.length} Δ)`,
      });
    }
    for (const r of geneticEdits.ruleAwards ?? []) {
      const beforeAmt = baseView.winRules?.rules
        .find((rule) => rule.id === r.ruleId)
        ?.awards.find((award) => award.count === r.count)?.amount;
      rows.push({
        key: `ra:${r.ruleId}:${r.count}`,
        kind: "aw",
        kindLabel: "Rule",
        label: `${r.ruleId} · ${r.count} matches`,
        before: beforeAmt ? multiplier(BigInt(beforeAmt)) : "—",
        after: multiplier(BigInt(r.amount)),
      });
    }
    for (const w of geneticEdits.gridRefillWeights ?? []) {
      const before = original.gridEffects?.refill?.find(
        ([id]) => id === w.symbolId,
      )?.[1];
      rows.push({
        key: `gr:${w.symbolId}`,
        kind: "wt",
        kindLabel: "Refill",
        label: `Refill ${symbolName(original, w.symbolId)}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    for (const w of geneticEdits.gridCollectWeights ?? []) {
      const action = original.gridEffects?.actions.find(
        (entry) => entry.id === w.actionId && entry.kind === "collect",
      );
      const before =
        action?.kind === "collect"
          ? action.values?.find(([amt]) => amt === w.amount)?.[1]
          : undefined;
      rows.push({
        key: `gc:${w.actionId}:${w.amount}`,
        kind: "wt",
        kindLabel: "Coin",
        label: `${w.actionId} · ${multiplier(BigInt(w.amount))}`,
        before: `${before ?? "—"}`,
        after: `${w.weight}`,
      });
    }
    if (geneticEdits.freeSpinsRules && original.freeSpins) {
      const fs = original.freeSpins;
      const fsEdits = geneticEdits.freeSpinsRules;
      if (fsEdits.initialSpins !== undefined) {
        rows.push({
          key: "fs:initialSpins",
          kind: "wt",
          kindLabel: "FS Rule",
          label: "Initial spins",
          before: `${fs.initialSpins}`,
          after: `${fsEdits.initialSpins}`,
        });
      }
      if (fsEdits.retriggerSpins !== undefined) {
        rows.push({
          key: "fs:retriggerSpins",
          kind: "wt",
          kindLabel: "FS Rule",
          label: "Retrigger spins",
          before: `${fs.retriggerSpins}`,
          after: `${fsEdits.retriggerSpins}`,
        });
      }
      if (fsEdits.initialMultiplier !== undefined) {
        rows.push({
          key: "fs:initialMultiplier",
          kind: "wt",
          kindLabel: "FS Rule",
          label: "Start multiplier",
          before: `${fs.initialMultiplier}×`,
          after: `${fsEdits.initialMultiplier}×`,
        });
      }
      if (fsEdits.multiplierIncrement !== undefined) {
        rows.push({
          key: "fs:multiplierIncrement",
          kind: "wt",
          kindLabel: "FS Rule",
          label: "Multiplier step",
          before: `+${fs.multiplierIncrement}×`,
          after: `+${fsEdits.multiplierIncrement}×`,
        });
      }
    }
    if (geneticEdits.modes) {
      for (const [modeId, me] of Object.entries(geneticEdits.modes)) {
        const modeDraft = resolveModeDraft(original, modeId).draft;
        const labelPrefix =
          modeId === "free-spins"
            ? "FS"
            : modeId === "hold-spin"
              ? "H&S"
              : modeLabel(original, modeId);
        for (const a of me.awards ?? []) {
          const before =
            modeDraft.awards.find(
              (entry) =>
                entry.symbolId === a.symbolId && entry.count === a.count,
            )?.multiplier ?? "—";
          rows.push({
            key: `m:${modeId}:aw:${a.symbolId}:${a.count}`,
            kind: "aw",
            kindLabel: `${labelPrefix} Award`,
            label: `${symbolName(original, a.symbolId)} ${a.count}×`,
            before: `${before}×`,
            after: `${multiplier(BigInt(a.amount))}`,
          });
        }
        for (const c of me.counts ?? []) {
          rows.push({
            key: `m:${modeId}:rl:${c.reel}:${c.symbolId}`,
            kind: "rl",
            kindLabel: `${labelPrefix} Reel`,
            label: `R${c.reel + 1} ${symbolName(original, c.symbolId)}`,
            before: `${countStops(modeDraft.strips[c.reel] ?? [], c.symbolId)} stops`,
            after: `${c.count} stops`,
          });
        }
        for (const w of me.weights ?? []) {
          const before = cellWeightRows(modeDraft)?.find(
            ([id]) => id === w.symbolId,
          )?.[1];
          rows.push({
            key: `m:${modeId}:wt:${w.symbolId}`,
            kind: "wt",
            kindLabel: `${labelPrefix} Wt`,
            label: `${symbolName(original, w.symbolId)}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        for (const s of me.stripArrangements ?? []) {
          const oldLen = modeDraft.strips[s.reel]?.length ?? 0;
          rows.push({
            key: `m:${modeId}:ar:${s.reel}`,
            kind: "rl",
            kindLabel: `${labelPrefix} Strip`,
            label: `R${s.reel + 1} strip`,
            before: `${oldLen}st`,
            after: `${s.patch.length}st (${s.patch.stops.length} Δ)`,
          });
        }
        for (const w of me.gridRefillWeights ?? []) {
          const before = modeDraft.gridEffects?.refill?.find(
            ([id]) => id === w.symbolId,
          )?.[1];
          rows.push({
            key: `m:${modeId}:gr:${w.symbolId}`,
            kind: "wt",
            kindLabel: `${labelPrefix} Refill`,
            label: `${symbolName(original, w.symbolId)}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        for (const w of me.gridCoinWeights ?? []) {
          const action = modeDraft.gridEffects?.actions.find(
            (entry) =>
              entry.id === w.actionId &&
              (entry.kind === "collect" || entry.kind === "lock"),
          );
          const before =
            action && (action.kind === "collect" || action.kind === "lock")
              ? action.values?.find(([amt]) => amt === w.amount)?.[1]
              : undefined;
          rows.push({
            key: `m:${modeId}:gc:${w.actionId}:${w.amount}`,
            kind: "wt",
            kindLabel: `${labelPrefix} Coin`,
            label: `${w.actionId} · ${multiplier(BigInt(w.amount))}`,
            before: `${before ?? "—"}`,
            after: `${w.weight}`,
          });
        }
        if (
          me.freeSpinsRules &&
          original.freeSpins &&
          original.freeSpins.modeId === modeId
        ) {
          const fs = original.freeSpins;
          const mfs = me.freeSpinsRules;
          if (mfs.initialSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:initialSpins`,
              kind: "wt",
              kindLabel: "FS Rule",
              label: "Initial spins",
              before: `${fs.initialSpins}`,
              after: `${mfs.initialSpins}`,
            });
          }
          if (mfs.retriggerSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:retriggerSpins`,
              kind: "wt",
              kindLabel: "FS Rule",
              label: "Retrigger spins",
              before: `${fs.retriggerSpins}`,
              after: `${mfs.retriggerSpins}`,
            });
          }
          if (mfs.initialMultiplier !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:initialMultiplier`,
              kind: "wt",
              kindLabel: "FS Rule",
              label: "Start multiplier",
              before: `${fs.initialMultiplier}×`,
              after: `${mfs.initialMultiplier}×`,
            });
          }
          if (mfs.multiplierIncrement !== undefined) {
            rows.push({
              key: `m:${modeId}:fs:multiplierIncrement`,
              kind: "wt",
              kindLabel: "FS Rule",
              label: "Multiplier step",
              before: `+${fs.multiplierIncrement}×`,
              after: `+${mfs.multiplierIncrement}×`,
            });
          }
        }
        if (
          me.holdSpinRules &&
          original.holdSpin &&
          original.holdSpin.modeId === modeId
        ) {
          const hs = original.holdSpin;
          const mhs = me.holdSpinRules;
          if (mhs.initialSpins !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:initialSpins`,
              kind: "wt",
              kindLabel: "H&S Rule",
              label: "Respin count",
              before: `${hs.initialSpins}`,
              after: `${mhs.initialSpins}`,
            });
          }
          if (mhs.fullGridBonus !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:fullGridBonus`,
              kind: "wt",
              kindLabel: "H&S Rule",
              label: "Full-grid bonus",
              before: hs.fullGridBonus
                ? multiplier(BigInt(hs.fullGridBonus))
                : "—",
              after: multiplier(BigInt(mhs.fullGridBonus)),
            });
          }
          if (mhs.initialMultiplier !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:initialMultiplier`,
              kind: "wt",
              kindLabel: "H&S Rule",
              label: "Start multiplier",
              before: `${hs.initialMultiplier}×`,
              after: `${mhs.initialMultiplier}×`,
            });
          }
          if (mhs.multiplierIncrement !== undefined) {
            rows.push({
              key: `m:${modeId}:hs:multiplierIncrement`,
              kind: "wt",
              kindLabel: "H&S Rule",
              label: "Multiplier step",
              before: `+${hs.multiplierIncrement}×`,
              after: `+${mhs.multiplierIncrement}×`,
            });
          }
        }
      }
    }
  } else if (latticeCandidate) {
    if (latticeVariants?.kind === "weights" && preview) {
      const before = latticeVariants.weights.find(
        ([id]) => id === latticeVariants.symbolId,
      )?.[1];
      const after = (
        latticeVariants.feature
          ? featureIndependentWeights(preview)
          : cellWeightRows(preview)
      )?.find(([id]) => id === latticeVariants.symbolId)?.[1];
      rows.push({
        key: `lw:${latticeVariants.symbolId}`,
        kind: "wt",
        kindLabel: latticeVariants.feature ? "FS Wt" : "Base Wt",
        label: `${symbolName(original, latticeVariants.symbolId)} · ${latticeVariants.feature ? "Free Spins" : "Base game"} cell weight`,
        before: `${before ?? "—"}`,
        after: `${after ?? "—"}`,
      });
    }
    for (const a of latticeCandidate.edits.awards) {
      const before =
        original.awards.find(
          (entry) => entry.symbolId === a.symbolId && entry.count === a.count,
        )?.multiplier ?? "—";
      rows.push({
        key: `law:${a.symbolId}:${a.count}`,
        kind: "aw",
        kindLabel: "Award",
        label: `${symbolName(original, a.symbolId)} · ${a.count} matches`,
        before: `${before}×`,
        after: `${multiplier(BigInt(a.amount))}`,
      });
    }
    for (const c of latticeCandidate.edits.counts) {
      rows.push({
        key: `lrl:${c.reel}:${c.symbolId}`,
        kind: "rl",
        kindLabel: "Reel",
        label: `Reel ${c.reel + 1} · ${symbolName(original, c.symbolId)}`,
        before: `${countStops(original.strips[c.reel] ?? [], c.symbolId)}`,
        after: `${c.count} stops`,
      });
    }
  }

  return (
    <>
      <div className="opt-diff-list">
        {rows.length > 0 ? (
          rows.map((row) => (
            <div key={row.key} className="opt-diff-row">
              <span className="opt-dl">
                <span className={`opt-gene-kind ${row.kind}`}>
                  {row.kindLabel}
                </span>
                {row.label}
              </span>
              <span className="opt-dr">
                {row.before} → <span className="opt-green">{row.after}</span>
              </span>
            </div>
          ))
        ) : (
          <p className="opt-fine">No parameter changes from baseline.</p>
        )}
      </div>
      {preview &&
        preview.strips.map((strip, reel) => {
          const old = original.strips[reel] ?? [];
          const changed = Array.from(
            { length: Math.max(old.length, strip.length) },
            (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
          ).filter(({ before, symbol }) => before !== symbol);
          if (changed.length === 0) return null;
          return (
            <details key={reel} className="opt-strip-details">
              <summary>
                Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                {changed.length === 1 ? "stop" : "stops"} changed
                {old.length !== strip.length &&
                  ` · ${old.length} → ${strip.length} stops`}
              </summary>
              <ul>
                {changed.map(({ stop, before, symbol }) => (
                  <li key={stop}>
                    Stop {stop + 1} ·{" "}
                    {before ? symbolName(original, before) : "Empty"} →{" "}
                    {symbol ? symbolName(original, symbol) : "Removed"}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      {preview?.modeOverrides &&
        Object.entries(preview.modeOverrides).flatMap(([modeId, ov]) => {
          const nextStrips = ov.reels?.strips;
          if (!nextStrips || ov.reels?.source !== "cyclic") return [];
          const oldStrips = resolveModeDraft(original, modeId).draft.strips;
          const label = modeLabel(original, modeId);
          return nextStrips.map((strip, reel) => {
            const old = oldStrips[reel] ?? [];
            const changed = Array.from(
              { length: Math.max(old.length, strip.length) },
              (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
            ).filter(({ before, symbol }) => before !== symbol);
            if (changed.length === 0) return null;
            return (
              <details
                key={`mode:${modeId}:${reel}`}
                className="opt-strip-details"
              >
                <summary>
                  {label} · Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                  {changed.length === 1 ? "stop" : "stops"} changed
                  {old.length !== strip.length &&
                    ` · ${old.length} → ${strip.length} stops`}
                </summary>
                <ul>
                  {changed.map(({ stop, before, symbol }) => (
                    <li key={stop}>
                      Stop {stop + 1} ·{" "}
                      {before ? symbolName(original, before) : "Empty"} →{" "}
                      {symbol ? symbolName(original, symbol) : "Removed"}
                    </li>
                  ))}
                </ul>
              </details>
            );
          });
        })}
    </>
  );
}

function LatticeScopeControls({
  draft,
  scope,
  disabled,
  onScope,
}: {
  draft: LinesDraft;
  scope: FitScope;
  disabled: boolean;
  onScope: (next: FitScope) => void;
}) {
  const baseSymbols = useMemo(() => distributionSymbols(draft, false), [draft]);
  const featureSymbols = useMemo(
    () => distributionSymbols(draft, true),
    [draft],
  );
  const exactPayouts = useMemo(() => plannedExactPayouts(draft), [draft]);
  const symbolOptions = useMemo(() => {
    const seen = new Set<string>();
    return draft.awards
      .filter(({ symbolId }) => {
        if (seen.has(symbolId)) return false;
        seen.add(symbolId);
        return true;
      })
      .map(({ symbolId }) => ({
        id: symbolId,
        label: symbolName(draft, symbolId),
      }));
  }, [draft]);

  const modeKey =
    scope.kind === "all"
      ? scope.awards && scope.reels
        ? "all"
        : scope.awards
          ? "awards"
          : "reels"
      : scope.kind === "distribution"
        ? scope.feature
          ? "feature-distribution"
          : "base-distribution"
        : scope.kind;

  const excludedAllReels = useMemo(
    () =>
      new Set(
        fitCountScope(draft, { kind: "all", awards: false, reels: true })
          .excluded,
      ),
    [draft],
  );

  const handleModeChange = (next: string) => {
    if (next === "all") onScope({ kind: "all", awards: true, reels: true });
    else if (next === "awards")
      onScope({ kind: "all", awards: true, reels: false });
    else if (next === "reels")
      onScope({ kind: "all", awards: false, reels: true });
    else if (next === "paytable" && symbolOptions[0])
      onScope({ kind: "paytable", symbolId: symbolOptions[0].id });
    else if (next === "reel") {
      const firstEligible =
        draft.strips.findIndex((_, idx) => !excludedAllReels.has(idx)) ?? 0;
      onScope({ kind: "reel", reel: Math.max(0, firstEligible) });
    } else if (next === "arrangement")
      onScope({ kind: "arrangement", reel: 0 });
    else if (next === "base-distribution")
      onScope({
        kind: "distribution",
        feature: false,
        symbolId: baseSymbols[0]?.id ?? "",
      });
    else if (next === "feature-distribution")
      onScope({
        kind: "distribution",
        feature: true,
        symbolId: featureSymbols[0]?.id ?? "",
      });
  };

  return (
    <div className="opt-check-list">
      <label className="opt-mini-field">
        <span>Lattice scope</span>
        <select
          aria-label="Lattice scope"
          disabled={disabled}
          value={modeKey}
          onChange={(event) => handleModeChange(event.currentTarget.value)}
        >
          <option value="awards">Paytable awards</option>
          <option value="reels">Reel counts</option>
          <option value="all">Awards and reel counts</option>
          <option value="paytable">One paytable row</option>
          <option value="reel">One reel’s counts</option>
          <option value="arrangement">One reel’s arrangement</option>
          <option value="base-distribution">Base cell weights</option>
          <option value="feature-distribution">Free Spins cell weights</option>
        </select>
      </label>

      {scope.kind === "all" && scope.reels && (
        <label className="opt-mini-field">
          <span>Reels</span>
          <select
            aria-label="Reels"
            disabled={disabled}
            value={scope.reel === undefined ? "" : String(scope.reel)}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              onScope(
                raw === ""
                  ? { kind: "all", awards: scope.awards, reels: true }
                  : {
                      kind: "all",
                      awards: scope.awards,
                      reels: true,
                      reel: Number(raw),
                    },
              );
            }}
          >
            <option value="">All eligible</option>
            {draft.strips.map((_, idx) => (
              <option
                key={idx}
                value={String(idx)}
                disabled={excludedAllReels.has(idx)}
              >
                Reel {idx + 1}
              </option>
            ))}
          </select>
        </label>
      )}

      {scope.kind === "paytable" && (
        <label className="opt-mini-field">
          <span>Symbol</span>
          <select
            aria-label="Paytable symbol"
            disabled={disabled}
            value={scope.symbolId}
            onChange={(event) =>
              onScope({ kind: "paytable", symbolId: event.currentTarget.value })
            }
          >
            {symbolOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {(scope.kind === "reel" || scope.kind === "arrangement") && (
        <label className="opt-mini-field">
          <span>Reel</span>
          <select
            aria-label="Lattice reel"
            disabled={disabled}
            value={scope.reel}
            onChange={(event) =>
              onScope({
                ...scope,
                reel: Number(event.currentTarget.value),
              })
            }
          >
            {draft.strips.map((_, idx) => (
              <option
                key={idx}
                value={idx}
                disabled={scope.kind === "reel" && excludedAllReels.has(idx)}
              >
                Reel {idx + 1}
              </option>
            ))}
          </select>
        </label>
      )}

      {scope.kind === "distribution" && (
        <label className="opt-mini-field">
          <span>Symbol weight</span>
          <select
            aria-label="Distribution symbol"
            disabled={disabled}
            value={scope.symbolId ?? ""}
            onChange={(event) =>
              onScope({
                ...scope,
                symbolId: event.currentTarget.value,
              })
            }
          >
            {(scope.feature ? featureSymbols : baseSymbols).map((sym) => (
              <option key={sym.id} value={sym.id}>
                {sym.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {(scope.kind === "arrangement" || scope.kind === "distribution") && (
        <label className="opt-mini-field">
          <span>Required payout</span>
          <select
            aria-label="Required exact payout"
            disabled={disabled}
            value={scope.requiredPayout ?? ""}
            onChange={(event) => {
              const val = event.currentTarget.value;
              const next: FitScope = val
                ? { ...scope, requiredPayout: val }
                : scope.kind === "arrangement"
                  ? { kind: "arrangement", reel: scope.reel }
                  : {
                      kind: "distribution",
                      feature: scope.feature,
                      symbolId: scope.symbolId,
                    };
              onScope(next);
            }}
          >
            <option value="">None</option>
            {exactPayouts.map((payout) => (
              <option key={payout} value={payout}>
                {multiplier(BigInt(payout))}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function FitView({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const kpi = useKpiPercents();
  const viewer = useStudioViewer();
  const savedGameId = useStudioSavedGameId();
  const tourHost = useTourHost();
  const { openInspector } = useStageInspector();
  const actions = fitSession(draft);

  const revision = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const strategy = useStudioValue(actions.strategy);
  const scope = useStudioValue(actions.scope);
  const geneticScope = useStudioValue(actions.geneticScope);
  const geneticConfig = useStudioValue(actions.geneticConfig);
  const latticeState = useStudioValue(actions.state);
  const geneticState = useStudioValue(actions.geneticState);
  const appliedRevision = useStudioValue(actions.appliedRevision);
  const applying = useStudioValue(actions.applying);
  const priority = useStudioValue(actions.priority);

  const [inspectorMode, setInspectorMode] = useState<InspectorMode>("tuning");
  const [ribbonMetric, setRibbonMetric] = useState<RibbonMetric>("loss");
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1); // default 1×
  const [playCursor, setPlayCursor] = useState(0);
  const [blend, setBlend] = useState(1);
  const chimesEnabled = usePreference(
    (p) =>
      p.sound.enabled && p.sound.volume > 0 && p.sound.categories.optimization,
  );

  const reducedMotion = useReducedMotion();
  const speed: EvolutionSpeed = EVOLUTION_SPEEDS[speedIndex] ?? 1;
  const isLattice = strategy === "lattice";
  const currentDraft = revision.value;
  const targets = useMemo(() => fitTargets(currentDraft), [currentDraft]);
  const targetRtpPct = targets.rtp ? fractionNumber(targets.rtp) * 100 : null;
  const targetHitPct = fractionNumber(targets.hit) * 100;
  const support = useMemo(
    () => geneticGeneSupport(currentDraft),
    [currentDraft],
  );
  const protectedItems = useMemo(
    () => protectedValues(currentDraft),
    [currentDraft],
  );
  const exactPayouts = useMemo(
    () => plannedExactPayouts(currentDraft),
    [currentDraft],
  );

  // Extract live or completed GA generation stream
  const rawGenerations = useMemo(() => {
    if (geneticState.kind === "running") return geneticState.generations;
    if (geneticState.kind === "report")
      return geneticState.comparison.report.generations;
    return [];
  }, [geneticState]);

  const baselineMetrics = useMemo(() => {
    if (geneticState.kind === "running") return geneticState.baselineTraining;
    if (geneticState.kind === "report")
      return (
        geneticState.comparison.report.baselineTraining ??
        geneticState.comparison.report.baseline
      );
    return null;
  }, [geneticState]);

  const totalConfigGens =
    geneticState.kind === "running"
      ? geneticState.totalGenerations
      : geneticState.kind === "report"
        ? geneticState.comparison.report.totalGenerations
        : geneticConfig.generations;

  const timeline = useMemo(
    () =>
      buildEvolutionTimeline(rawGenerations, {
        targetRtpPct,
        targetHitPct,
        baselineMetrics,
        totalGenerations: totalConfigGens,
      }),
    [
      baselineMetrics,
      rawGenerations,
      targetHitPct,
      targetRtpPct,
      totalConfigGens,
    ],
  );

  const maxAvailableGen =
    timeline.frames[timeline.frames.length - 1]?.generation ?? 0;

  // Auto-start playback when a GA run begins; chime once when holdout verifies
  const prevGeneticKindRef = useRef<GeneticState["kind"]>(geneticState.kind);
  const lastReportRef = useRef<GeneticReportState["comparison"] | null>(null);
  const lastChimingGenRef = useRef<number>(-1);

  useEffect(() => {
    const prev = prevGeneticKindRef.current;
    prevGeneticKindRef.current = geneticState.kind;
    if (geneticState.kind === "running" && prev !== "running") {
      setPlayCursor(0);
      setBlend(1);
      lastChimingGenRef.current = -1;
      if (reducedMotion || !Number.isFinite(speed)) {
        setPlaying(false);
      } else {
        setPlaying(true);
      }
    } else if (
      geneticState.kind === "report" &&
      geneticState.comparison !== lastReportRef.current
    ) {
      lastReportRef.current = geneticState.comparison;
      if (reducedMotion || !Number.isFinite(speed)) {
        setPlayCursor(maxAvailableGen);
        setBlend(1);
        setPlaying(false);
      }
      const report = geneticState.comparison.report;
      if (
        report.stopReason === "target-reached" &&
        (report.holdoutVerified || report.method === "exact")
      ) {
        playTargetReachedChime(chimesEnabled);
      } else if (report.holdoutVerified) {
        playHoldoutVerifiedChime(chimesEnabled);
      }
    } else if (
      geneticState.kind === "idle" ||
      geneticState.kind === "cancelled" ||
      geneticState.kind === "stale"
    ) {
      setPlaying(false);
      setPlayCursor(0);
      setBlend(1);
    }
  }, [chimesEnabled, geneticState, maxAvailableGen, reducedMotion, speed]);

  // If reduced motion or Max speed, snap cursor to newest generation as it streams in
  useEffect(() => {
    if (
      (reducedMotion || !Number.isFinite(speed)) &&
      (geneticState.kind === "running" || geneticState.kind === "report") &&
      maxAvailableGen > playCursor
    ) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
    }
  }, [geneticState.kind, maxAvailableGen, playCursor, reducedMotion, speed]);

  // Replay evolution playback from generation 0 when requested by guided tours
  useEffect(() => {
    if (isLattice || reducedMotion || maxAvailableGen <= 0) return;
    return subscribeTourEvent((event) => {
      if (event.type !== "optimize:replay") return;
      lastChimingGenRef.current = -1;
      if (!Number.isFinite(speed)) {
        setSpeedIndex(1);
      }
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
    });
  }, [isLattice, maxAvailableGen, reducedMotion, speed]);

  // RAF playback loop advancing through streamed generations smoothly
  useEffect(() => {
    if (!playing || isLattice) return;
    if (reducedMotion || !Number.isFinite(speed)) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    if (playCursor >= maxAvailableGen) {
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    const duration = stepDurationMs(speed);
    let rafId = 0;
    let startedAt: number | null = null;
    const step = (now: number) => {
      if (startedAt === null) startedAt = now;
      const elapsed = now - startedAt;
      const progress = Math.min(1, elapsed / Math.max(1, duration));
      setBlend(progress);
      if (progress >= 1) {
        const nextGen = Math.min(maxAvailableGen, playCursor + 1);
        const frame = timeline.frames.find((f) => f.generation === nextGen);
        if (frame?.isBreakthrough && nextGen !== lastChimingGenRef.current) {
          lastChimingGenRef.current = nextGen;
          playBreakthroughChime(frame.breakthroughIndex, chimesEnabled);
        }
        setPlayCursor(nextGen);
        setBlend(0);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    chimesEnabled,
    geneticState.kind,
    isLattice,
    maxAvailableGen,
    playCursor,
    playing,
    reducedMotion,
    speed,
    timeline.frames,
  ]);

  // Auto-open candidate inspector when a Lattice report completes (matching existing workflow)
  const prevLatticeKindRef = useRef(latticeState.kind);
  useEffect(() => {
    const prev = prevLatticeKindRef.current;
    prevLatticeKindRef.current = latticeState.kind;
    if (latticeState.kind === "report" && prev !== "report") {
      setInspectorMode("candidate");
    } else if (latticeState.kind !== "report" && isLattice) {
      setInspectorMode("tuning");
    }
  }, [isLattice, latticeState.kind]);

  const activeFrame = useMemo(() => {
    if (timeline.frames.length === 0) return undefined;
    const exact = timeline.frames.find((f) => f.generation === playCursor);
    if (exact) return exact;
    // Compacted Until-target timelines may omit intermediate generations; pick the latest frame <= playCursor.
    for (let i = timeline.frames.length - 1; i >= 0; i -= 1) {
      const frame = timeline.frames[i];
      if (frame && frame.generation <= playCursor) return frame;
    }
    return timeline.frames[0];
  }, [playCursor, timeline.frames]);

  // Active states for current strategy
  const activeRunning = isLattice
    ? latticeState.kind === "running"
    : geneticState.kind === "running";
  const activeReport = isLattice
    ? latticeState.kind === "report"
      ? latticeState
      : undefined
    : undefined;
  const activeGeneticReport = !isLattice
    ? geneticState.kind === "report"
      ? geneticState
      : undefined
    : undefined;

  const latticeCountScope = useMemo(
    () => fitCountScope(currentDraft, scope),
    [currentDraft, scope],
  );
  const geneticCountScope = useMemo(
    () =>
      geneticScope.reelCounts &&
      support.reelCounts &&
      !geneticScope.stripArrangement
        ? fitCountScope(
            currentDraft,
            geneticScope.reel !== undefined
              ? { kind: "reel", reel: geneticScope.reel }
              : { kind: "all", awards: false, reels: true },
          )
        : { included: [], excluded: [] },
    [currentDraft, geneticScope, support.reelCounts],
  );
  const latticeMayFitAwards =
    scope.kind === "paytable" || (scope.kind === "all" && scope.awards);
  const latticeExcludedBlocked =
    isLattice &&
    !latticeMayFitAwards &&
    (scope.kind === "all" || scope.kind === "reel") &&
    latticeCountScope.included.length === 0 &&
    latticeCountScope.excluded.length > 0;
  const geneticModeGenesEnabled = Object.entries(support.modes).some(
    ([modeId, modeSupport]) => {
      const ms = geneticScope.modeScopes?.[modeId];
      if (!ms) return false;
      return (
        (Boolean(ms.awards) && modeSupport.awards) ||
        (Boolean(ms.reelCounts) && modeSupport.reelCounts) ||
        (Boolean(ms.weights) && modeSupport.weights) ||
        (Boolean(ms.stripArrangement) && modeSupport.stripArrangement) ||
        (Boolean(ms.gridRefillWeights) && modeSupport.gridRefillWeights) ||
        (Boolean(ms.gridCoinWeights) && modeSupport.gridCoinWeights) ||
        (Boolean(ms.freeSpinsRules) && modeSupport.freeSpinsRules) ||
        (Boolean(ms.holdSpinRules) && modeSupport.holdSpinRules)
      );
    },
  );
  const geneticOtherGenesEnabled =
    (geneticScope.awards && support.awards) ||
    (geneticScope.baseWeights && support.baseWeights) ||
    (geneticScope.featureWeights && support.featureWeights) ||
    (geneticScope.stripArrangement && support.stripArrangement) ||
    (Boolean(geneticScope.ruleAwards) && support.ruleAwards) ||
    (Boolean(geneticScope.gridRefillWeights) && support.gridRefillWeights) ||
    (Boolean(geneticScope.gridCollectWeights) && support.gridCollectWeights) ||
    (Boolean(geneticScope.freeSpinsRules) && support.freeSpinsRules) ||
    geneticModeGenesEnabled;
  const geneticExcludedBlocked =
    !isLattice &&
    geneticScope.reelCounts &&
    support.reelCounts &&
    !geneticScope.stripArrangement &&
    !geneticOtherGenesEnabled &&
    geneticCountScope.included.length === 0 &&
    geneticCountScope.excluded.length > 0;
  const excludedReels = isLattice
    ? latticeCountScope.excluded
    : geneticCountScope.excluded;
  const latticeExcludedNote =
    excludedReels.length > 0
      ? `Applied arrangement limits exclude ${
          excludedReels.length === 1 ? "reel" : "reels"
        } ${excludedReels.map((r) => r + 1).join(", ")} from count changes. ${fitArrangementHelp}`
      : undefined;

  const activeBlockReason = isLattice
    ? fitBlockReason(currentDraft, scope)
    : geneticBlockReason(currentDraft, geneticScope);
  const weightTotal = fitWeightTotal(priority.weights, targets.rtp !== null);
  const isApplied = appliedRevision === revision && !activeRunning;
  const canStart =
    Boolean(viewer) &&
    !activeRunning &&
    !applying &&
    !pending &&
    weightTotal > 0 &&
    !activeBlockReason &&
    !latticeExcludedBlocked &&
    !geneticExcludedBlocked;

  const isVerifiedGenetic = Boolean(
    activeGeneticReport?.comparison.report.holdoutVerified,
  );
  const isStale = isLattice
    ? latticeState.kind === "stale"
    : geneticState.kind === "stale";
  const isCancelled = isLattice
    ? latticeState.kind === "cancelled"
    : geneticState.kind === "cancelled";
  const activeError = isLattice
    ? latticeState.kind === "error"
      ? latticeState.message
      : undefined
    : geneticState.kind === "error"
      ? geneticState.message
      : undefined;
  const isIdle =
    !activeRunning &&
    !activeReport &&
    !activeGeneticReport &&
    !isApplied &&
    !isStale &&
    !activeError;

  // Reachable frontier detection: Awards-only / Base-strips-locked scope with >1.5pp hit gap
  const topGeneticCandidate = activeGeneticReport?.ranking[0]?.candidate;
  const topGeneticMetrics = topGeneticCandidate
    ? geneticCandidateMetrics(topGeneticCandidate)
    : undefined;
  const reachableGap =
    !isLattice &&
    activeGeneticReport &&
    support.reelCounts &&
    !geneticScope.reelCounts &&
    !geneticScope.stripArrangement &&
    topGeneticMetrics &&
    Math.abs(metricsToHitPct(topGeneticMetrics) - targetHitPct) > 1.5;
  const reachableCeilingHitPct =
    reachableGap && topGeneticMetrics
      ? metricsToHitPct(topGeneticMetrics)
      : null;

  // Selected candidate resolution for Inspector & Apply
  const selectedGeneticIndex = activeGeneticReport?.selected
    ? activeGeneticReport.ranking.findIndex(
        (row) => row.candidate === activeGeneticReport.selected,
      )
    : -1;
  const selectedGeneticRow =
    selectedGeneticIndex >= 0
      ? activeGeneticReport?.ranking[selectedGeneticIndex]
      : activeGeneticReport?.ranking[0];

  const selectedLatticeIndex = activeReport?.selected
    ? activeReport.ranking.findIndex(
        (row) => row.candidate === activeReport.selected,
      )
    : -1;
  const selectedLatticeRow =
    selectedLatticeIndex >= 0
      ? activeReport?.ranking[selectedLatticeIndex]
      : activeReport?.ranking[0];

  const selectedRankCode = isLattice
    ? selectedLatticeIndex >= 0
      ? rankCode(selectedLatticeIndex)
      : "A"
    : selectedGeneticIndex >= 0
      ? rankCode(selectedGeneticIndex)
      : "A";

  const hasSelectedCandidate = isLattice
    ? Boolean(selectedLatticeRow)
    : Boolean(selectedGeneticRow);

  const canApplySelected = isLattice
    ? Boolean(
        activeReport &&
        activeReport.preview &&
        activeReport.selected &&
        !applying &&
        !pending,
      )
    : Boolean(
        activeGeneticReport &&
        activeGeneticReport.preview &&
        activeGeneticReport.selected &&
        !applying &&
        !pending,
      );

  // Baseline loss calculation for Lattice mode
  const latticeBaselineLoss = useMemo(() => {
    if (!activeReport?.comparison.report.baseline) return 0;
    const losses = fitLosses(
      activeReport.comparison.report.baseline,
      0,
      activeReport.comparison.scoring,
    );
    return fractionNumber(weightedFitLoss(losses, priority.weights));
  }, [activeReport, priority.weights]);

  // Baseline loss calculation for Genetic mode
  const geneticBaselineLoss = useMemo(() => {
    if (!activeGeneticReport?.comparison.report.baseline) {
      return timeline.baselineLoss;
    }
    const losses = fitLosses(
      activeGeneticReport.comparison.report.baseline,
      0,
      activeGeneticReport.comparison.scoring,
    );
    return fractionNumber(weightedFitLoss(losses, priority.weights));
  }, [activeGeneticReport, priority.weights, timeline.baselineLoss]);

  // Genome strip edits: show selected candidate edits when inspecting report, or live frame bestEdits while scrubbing/evolving
  const displayedGenomeEdits: GeneticCandidateEdits = useMemo(() => {
    if (isLattice) {
      if (!selectedLatticeRow) return emptyGeneticEdits;
      return {
        awards: selectedLatticeRow.candidate.edits.awards,
        counts: selectedLatticeRow.candidate.edits.counts,
        baseWeights: [],
        featureWeights: [],
        stripArrangements: [],
      };
    }
    if (
      activeGeneticReport &&
      playCursor >= maxAvailableGen &&
      selectedGeneticRow
    ) {
      return selectedGeneticRow.candidate.edits;
    }
    if (activeFrame) return activeFrame.bestEdits;
    return emptyGeneticEdits;
  }, [
    activeFrame,
    activeGeneticReport,
    isLattice,
    maxAvailableGen,
    playCursor,
    selectedGeneticRow,
    selectedLatticeRow,
  ]);

  const displayedGenomeHash = isLattice
    ? (selectedLatticeRow?.candidate.snapshotHash ??
      activeReport?.comparison.identity.mathHash)
    : activeGeneticReport && playCursor >= maxAvailableGen && selectedGeneticRow
      ? selectedGeneticRow.candidate.snapshotHash
      : (activeFrame?.bestSnapshotHash ??
        activeGeneticReport?.comparison.identity.mathHash);

  const totalRejections = useMemo(() => {
    if (geneticState.kind === "running") {
      return geneticState.rejections.reduce((sum, r) => sum + r.count, 0);
    }
    if (geneticState.kind === "report") {
      return geneticState.comparison.report.rejections.reduce(
        (sum, r) => sum + r.count,
        0,
      );
    }
    return 0;
  }, [geneticState]);

  const startRun = useCallback(() => {
    if (!viewer) return;
    if (chimesEnabled) unlockAudio();
    void actions.start(
      viewer,
      tourHost?.active
        ? { ephemeral: true, sampleSeed: tourFitSampleSeed }
        : savedGameId !== undefined
          ? { gameId: savedGameId }
          : undefined,
    );
  }, [actions, chimesEnabled, savedGameId, tourHost?.active, viewer]);

  // Command bar status & progress
  const phaseInfo = useMemo(() => {
    if (activeError) return { label: "Error", beacon: "err" };
    if (isStale) return { label: "Stale comparison", beacon: "err" };
    if (isApplied)
      return {
        label: isLattice
          ? "Applied candidate"
          : `Applied Champion ${selectedRankCode}`,
        beacon: "",
      };
    if (activeRunning) {
      if (isLattice) return { label: "Comparing trials", beacon: "live" };
      if (geneticState.kind === "running") {
        if (geneticState.stopping)
          return { label: "Verifying best", beacon: "live" };
        if (geneticState.phase === "queued")
          return { label: "Queued", beacon: "live" };
        if (geneticState.phase === "holdout")
          return { label: "Verifying holdout", beacon: "live" };
        if (geneticState.untilTarget)
          return {
            label: playing || reducedMotion ? "Until target" : "Paused",
            beacon: playing ? "live" : "",
          };
      }
      return {
        label: playing || reducedMotion ? "Evolving" : "Paused",
        beacon: playing ? "live" : "",
      };
    }
    if (activeGeneticReport) {
      const stopReason = activeGeneticReport.comparison.report.stopReason;
      if (stopReason === "target-reached")
        return { label: "Target reached", beacon: "" };
      if (stopReason === "user-stopped")
        return { label: "Stopped · verified", beacon: "" };
      if (stopReason === "safety-limit")
        return { label: "Safety cap · verified", beacon: "warn" };
      if (reachableGap) return { label: "Best in scope", beacon: "warn" };
      return {
        label: isVerifiedGenetic ? "Verified" : "Complete",
        beacon: "",
      };
    }
    if (activeReport) return { label: "Complete · Lattice", beacon: "" };
    if (isCancelled) return { label: "Cancelled", beacon: "idle" };
    if (activeBlockReason) return { label: "Scope blocked", beacon: "warn" };
    return {
      label: isLattice ? "Ready to compare" : "Ready to evolve",
      beacon: "idle",
    };
  }, [
    activeBlockReason,
    activeError,
    activeGeneticReport,
    activeReport,
    activeRunning,
    geneticState,
    isApplied,
    isCancelled,
    isLattice,
    isStale,
    isVerifiedGenetic,
    playing,
    reachableGap,
    reducedMotion,
    selectedRankCode,
  ]);

  const progressPct = useMemo(() => {
    if (isLattice) {
      if (latticeState.kind === "running") {
        return latticeState.seedCount
          ? Math.min(100, (latticeState.cursor / latticeState.seedCount) * 100)
          : 15;
      }
      if (activeReport) return 100;
      return 0;
    }
    if (geneticState.kind === "running") {
      if (geneticState.phase === "holdout") return 96;
      const denom = Math.max(1, geneticState.totalGenerations);
      return Math.min(92, (geneticState.generationsCompleted / denom) * 92);
    }
    if (activeGeneticReport) {
      return maxAvailableGen > 0
        ? Math.min(100, (playCursor / maxAvailableGen) * 100)
        : 100;
    }
    return 0;
  }, [
    activeGeneticReport,
    activeReport,
    geneticState,
    isLattice,
    latticeState,
    maxAvailableGen,
    playCursor,
  ]);

  const activeTargetStop: GeneticTargetStop | undefined =
    !isLattice && geneticState.kind === "running"
      ? geneticState.targetStop
      : !isLattice && activeGeneticReport
        ? activeGeneticReport.comparison.report.targetStop
        : !isLattice
          ? geneticConfig.targetStop
          : undefined;

  const isUntilTargetRunning =
    !isLattice &&
    geneticState.kind === "running" &&
    Boolean(geneticState.untilTarget);

  const strategyPillText = isLattice
    ? `Lattice · ${activeReport?.comparison.report.pointsInBudget ?? 64} trials`
    : isVerifiedGenetic
      ? `Holdout · ${(activeGeneticReport?.comparison.report.holdoutRounds ?? geneticConfig.holdoutRounds).toLocaleString("en-US")}r ✓`
      : isUntilTargetRunning &&
          geneticState.bestScreenedRtpPpm !== undefined &&
          geneticState.bestScreenedHitPpm !== undefined
        ? `Best ${(geneticState.bestScreenedRtpPpm / 10_000).toFixed(2)}% / ${(geneticState.bestScreenedHitPpm / 10_000).toFixed(1)}%${geneticState.lastConfirmation ? ` · #${geneticState.lastConfirmation.checks}` : ""}`
        : isUntilTargetRunning && geneticState.lastConfirmation
          ? `Screen #${geneticState.lastConfirmation.checks} · ${Math.round(geneticState.lastConfirmation.roundsChecked / 1_000)}kr${geneticState.activeTrainingRounds ? ` · ${geneticState.activeTrainingRounds}r train` : ""}`
          : activeTargetStop
            ? `Until target · ${activeTargetStop.rtpTolerancePpm !== undefined ? `±${(activeTargetStop.rtpTolerancePpm / 10_000).toFixed(2)}pp` : ""}${activeTargetStop.rtpTolerancePpm !== undefined && activeTargetStop.hitTolerancePpm !== undefined ? " / " : ""}${activeTargetStop.hitTolerancePpm !== undefined ? `±${(activeTargetStop.hitTolerancePpm / 10_000).toFixed(2)}pp hit` : ""}`
            : `Genetic · ${geneticConfig.populationSize} pop · ${geneticConfig.trainingRounds}r`;

  const strategyPillClass = isLattice
    ? "bfs"
    : isVerifiedGenetic
      ? "holdout"
      : "ga";

  const evalsPerSecond =
    !isLattice && geneticState.kind === "running"
      ? geneticState.evalsPerSecond
      : undefined;

  const inspectorTitle =
    inspectorMode === "candidate" && hasSelectedCandidate
      ? `Candidate ${selectedRankCode}`
      : "Optimize tuning";

  const activePresetLabel =
    priority.preset === "custom"
      ? "Custom weights"
      : fitPresets[priority.preset].label;

  const handleStrategySwitch = (next: FitStrategy) => {
    if (activeRunning || applying) return;
    actions.setStrategy(next);
    setInspectorMode("tuning");
  };

  const handleGeneToggle = (
    field:
      | "awards"
      | "reelCounts"
      | "baseWeights"
      | "featureWeights"
      | "stripArrangement"
      | "ruleAwards"
      | "gridRefillWeights"
      | "gridCollectWeights"
      | "freeSpinsRules"
      | "wagerCost",
    checked: boolean,
  ) => {
    const { paytableSymbolId, ...restScope } = geneticScope;
    const defaultBounds =
      field === "wagerCost" && checked && !geneticScope.wagerCostBounds
        ? defaultWagerCostBounds(currentDraft)
        : undefined;
    const next: GeneticScope = {
      ...restScope,
      ...(field !== "awards" &&
        paytableSymbolId !== undefined && { paytableSymbolId }),
      [field]: checked,
      ...(defaultBounds !== undefined && { wagerCostBounds: defaultBounds }),
      // Enforce mutual exclusion between Base reel counts and Reel arrangement
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope(next);
  };

  const handleWagerCostBoundChange = (
    field: keyof WagerCostBoundsInput,
    rawText: string,
  ) => {
    const base =
      geneticScope.wagerCostBounds ?? defaultWagerCostBounds(currentDraft);
    if (!base) return;
    let parsed: string | null = null;
    if (field === "increment") {
      const cleaned = rawText.trim().replace(/[×x]$/iu, "").trim();
      if (/^(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/u.test(cleaned)) {
        try {
          const val = BigInt(awardUnits([cleaned], "exact"));
          if (val > 0n) parsed = val.toString();
        } catch {
          parsed = null;
        }
      }
    } else {
      parsed = parseWagerMultipleToMicros(rawText);
    }
    if (!parsed) return;
    actions.setGeneticScope({
      ...geneticScope,
      wagerCost: true,
      wagerCostBounds: {
        ...base,
        [field]: parsed,
      },
    });
  };

  const handleModeGeneToggle = (
    modeId: string,
    field: keyof ModeGeneticScope,
    checked: boolean,
  ) => {
    const existingMode = geneticScope.modeScopes?.[modeId] ?? {};
    const nextMode: ModeGeneticScope = {
      ...existingMode,
      [field]: checked,
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope({
      ...geneticScope,
      modeScopes: {
        ...(geneticScope.modeScopes ?? {}),
        [modeId]: nextMode,
      },
    });
  };

  const handlePresetPick = (key: keyof typeof geneticPresets) => {
    actions.setGeneticConfig(geneticPresets[key], { customTargetStop: false });
  };

  const handleKnobChange = (
    field: keyof GeneticConfigInput,
    raw: number,
    min: number,
    max: number,
  ) => {
    if (!Number.isFinite(raw)) return;
    const clamped = Math.max(min, Math.min(max, Math.round(raw)));
    actions.setGeneticConfig({
      ...geneticConfig,
      preset: geneticConfig.targetStop ? "until-target" : "custom",
      [field]: clamped,
    });
  };

  const handleTargetStopToggle = (metric: "rtp" | "hit", enabled: boolean) => {
    const current = geneticConfig.targetStop;
    if (!current) return;
    const next = {
      ...(metric === "rtp"
        ? enabled
          ? {
              rtpTolerancePpm:
                current.rtpTolerancePpm ?? DEFAULT_RTP_TOLERANCE_PPM,
            }
          : {}
        : current.rtpTolerancePpm !== undefined
          ? { rtpTolerancePpm: current.rtpTolerancePpm }
          : {}),
      ...(metric === "hit"
        ? enabled
          ? {
              hitTolerancePpm:
                current.hitTolerancePpm ?? DEFAULT_HIT_TOLERANCE_PPM,
            }
          : {}
        : current.hitTolerancePpm !== undefined
          ? { hitTolerancePpm: current.hitTolerancePpm }
          : {}),
      confirmRounds: current.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS,
    };
    if (
      next.rtpTolerancePpm === undefined &&
      next.hitTolerancePpm === undefined
    ) {
      return;
    }
    actions.setGeneticConfig(
      { ...geneticConfig, targetStop: next },
      { customTargetStop: true },
    );
  };

  const handleTargetToleranceChange = (
    metric: "rtp" | "hit",
    ppValue: number,
  ) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(ppValue)) return;
    const minPpm = metric === "rtp" ? 100 : 500;
    const ppm = Math.max(
      minPpm,
      Math.min(50_000, Math.round(ppValue * 10_000)),
    );
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: {
          ...current,
          ...(metric === "rtp"
            ? { rtpTolerancePpm: ppm }
            : { hitTolerancePpm: ppm }),
        },
      },
      { customTargetStop: true },
    );
  };

  const handleConfirmRoundsChange = (raw: number) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(raw)) return;
    const clamped = Math.max(32_000, Math.min(512_000, Math.round(raw)));
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: { ...current, confirmRounds: clamped },
      },
      { customTargetStop: true },
    );
  };

  const handleToggleChimes = () => {
    const next = toggleStageSoundCategory("optimization");
    if (next) {
      unlockAudio();
      playBreakthroughChime(3, true);
    }
  };

  const handlePlayToggle = () => {
    if (maxAvailableGen === 0) return;
    if (playCursor >= maxAvailableGen && !playing) {
      if (chimesEnabled) unlockAudio();
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
      return;
    }
    if (!playing && chimesEnabled) unlockAudio();
    setPlaying((prev) => !prev);
  };

  const handleCycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % EVOLUTION_SPEEDS.length);
  };

  const scopePillCount = useMemo(
    () =>
      buildGenomeTiles(currentDraft, geneticScope, emptyGeneticEdits)
        .totalUnlocked,
    [currentDraft, geneticScope],
  );

  // Conditional command-strip sub-row
  const subrow = useMemo(() => {
    if (activeError) {
      return { kind: "err" as const, text: activeError };
    }
    if (activeBlockReason) {
      return {
        kind: "warn" as const,
        text: isStale
          ? `${activeBlockReason} Previous comparison no longer matches the live draft.`
          : activeBlockReason,
      };
    }
    if (isStale) {
      return {
        kind: "err" as const,
        text: "Draft changed since this search started. Previous comparison no longer matches the live draft.",
      };
    }
    if (
      (latticeExcludedBlocked || geneticExcludedBlocked) &&
      latticeExcludedNote
    ) {
      return { kind: "warn" as const, text: latticeExcludedNote };
    }
    if (isApplied) {
      return {
        kind: "ok" as const,
        text: "Draft updated in one undoable revision · canonical hash verified.",
        right: "Ready for Generate",
      };
    }
    if (activeGeneticReport?.priorityDiverged) {
      return {
        kind: "warn" as const,
        text: "Re-ranked from current holdout finalists under your new priority weights. Re-run evolution to search specifically for this priority.",
        ctaLabel: "Re-run",
        onCta: startRun,
      };
    }
    if (activeGeneticReport) {
      const report = activeGeneticReport.comparison.report;
      if (report.stopReason === "target-reached") {
        const confirmCount =
          report.ranked[0]?.holdoutMetrics?.rounds ??
          report.confirmRounds ??
          report.holdoutRounds;
        return {
          kind: "ok" as const,
          text:
            report.method === "exact"
              ? `Target reached at Gen ${report.generationsCompleted} · exact enumeration.`
              : `Target reached at Gen ${report.generationsCompleted} · confirmed on ${confirmCount.toLocaleString("en-US")} independent rounds.`,
        };
      }
      if (report.stopReason === "user-stopped") {
        return {
          kind: "ok" as const,
          text: `Stopped at Gen ${report.generationsCompleted} · best candidates verified on holdout.`,
        };
      }
      if (report.stopReason === "safety-limit") {
        return {
          kind: "warn" as const,
          text: `Safety cap reached at Gen ${report.generationsCompleted} · best verified candidates in scope shown.`,
        };
      }
    }
    if (reachableGap && reachableCeilingHitPct !== null) {
      return {
        kind: "warn" as const,
        text: `${targetHitPct.toFixed(1)}% hit rate lies outside this scope's ceiling (~${reachableCeilingHitPct.toFixed(1)}%). Enable Base reel counts to move hit rate, or apply the closest RTP fit.`,
        ctaLabel: "Enable reel counts",
        onCta: () => handleGeneToggle("reelCounts", true),
      };
    }
    if (latticeExcludedNote) {
      return { kind: "warn" as const, text: latticeExcludedNote };
    }
    if (isCancelled) {
      return {
        kind: "ok" as const,
        text: "Optimization cancelled. Your draft is unchanged.",
      };
    }
    return null;
  }, [
    activeBlockReason,
    activeError,
    activeGeneticReport,
    geneticExcludedBlocked,
    isApplied,
    isCancelled,
    isStale,
    latticeExcludedBlocked,
    latticeExcludedNote,
    reachableCeilingHitPct,
    reachableGap,
    startRun,
    targetHitPct,
  ]);

  const showGenerateCta = available.includes("generate") && !activeRunning;

  const activePolicyKind =
    activeGeneticReport?.comparison.report.maximumReturnPolicy?.kind ??
    currentDraft.maximumReturnPolicy?.kind;

  const leaderboardBaseline =
    activeGeneticReport?.comparison.report.baseline ?? baselineMetrics;

  return (
    <div className="studio-fit" data-tour="optimize-card">
      {/* 1. Unified Single-Row Command Strip */}
      <section className="opt-cmdbar" aria-label="Optimization controls">
        <div className="opt-cmd-main">
          <div className="opt-cmd-left">
            <span
              className={`opt-beacon${phaseInfo.beacon ? ` ${phaseInfo.beacon}` : ""}`}
              aria-hidden="true"
            />
            <span className="opt-cmd-phase" role="status">
              {phaseInfo.label}
            </span>
            <span className="opt-cmd-cursor">
              {isLattice ? (
                <>
                  Trial{" "}
                  <strong>
                    {latticeState.kind === "running"
                      ? latticeState.cursor
                      : (activeReport?.comparison.report.iterationsEvaluated ??
                        0)}
                  </strong>{" "}
                  /{" "}
                  {latticeState.kind === "running"
                    ? (latticeState.seedCount ?? 64)
                    : (activeReport?.comparison.report.pointsInBudget ?? 64)}
                </>
              ) : isUntilTargetRunning ? (
                <>
                  Gen <strong>{geneticState.generationsCompleted}</strong>
                </>
              ) : (
                <>
                  Gen <strong>{playCursor}</strong> / {totalConfigGens}
                </>
              )}
            </span>
            <span className={`opt-cmd-pill ${strategyPillClass}`}>
              {strategyPillText}
            </span>
            {!isLattice && activePolicyKind && (
              <span className="opt-cmd-pill policy">
                {maximumReturnLabels[activePolicyKind]}
              </span>
            )}
            {evalsPerSecond !== undefined && (
              <span className="opt-cmd-pill">
                <b>{evalsPerSecond.toLocaleString("en-US")}</b> evals/s
              </span>
            )}
          </div>

          <div className="opt-cmd-right">
            {!isLattice && (
              <div
                className="opt-vcr"
                role="group"
                aria-label="Playback controls"
              >
                <button
                  type="button"
                  title="Generation 0"
                  aria-label="Jump to baseline"
                  disabled={maxAvailableGen === 0}
                  onClick={() => {
                    setPlaying(false);
                    setPlayCursor(0);
                    setBlend(1);
                  }}
                >
                  ⏮
                </button>
                <button
                  type="button"
                  className="opt-play-btn studio-preview-soft"
                  aria-pressed={playing}
                  disabled={maxAvailableGen === 0}
                  onClick={handlePlayToggle}
                >
                  {playing ? "⏸ Pause" : "▶ Play"}
                </button>
                <button
                  type="button"
                  className="opt-spd-btn"
                  title="Playback speed"
                  aria-label={`Playback speed ${formatSpeedLabel(speed)}`}
                  onClick={handleCycleSpeed}
                >
                  {formatSpeedLabel(speed)}
                </button>
                <button
                  type="button"
                  title="Final generation"
                  aria-label="Jump to end"
                  disabled={maxAvailableGen === 0}
                  onClick={() => {
                    setPlaying(false);
                    setPlayCursor(maxAvailableGen);
                    setBlend(1);
                  }}
                >
                  ⏭
                </button>
                <button
                  type="button"
                  className={`opt-bell-btn${chimesEnabled ? " on" : ""}`}
                  title="Harmonic breakthrough chimes (off by default)"
                  aria-pressed={chimesEnabled}
                  aria-label="Toggle chimes"
                  onClick={handleToggleChimes}
                >
                  🔔
                </button>
              </div>
            )}

            {isUntilTargetRunning && (
              <button
                type="button"
                className="studio-preview-outline opt-cmd-btn opt-stop-verify-btn"
                disabled={Boolean(geneticState.stopping)}
                onClick={actions.stop}
              >
                {geneticState.stopping ? "Verifying…" : "Stop & verify"}
              </button>
            )}

            {activeRunning && (
              <button
                type="button"
                className="opt-danger-outline"
                onClick={actions.cancel}
              >
                Cancel
              </button>
            )}

            {isApplied && (
              <button
                type="button"
                className="studio-preview-outline opt-cmd-btn"
                disabled={applying || pending}
                onClick={actions.undo}
              >
                Undo fit
              </button>
            )}

            <button
              type="button"
              className="studio-preview-outline opt-cmd-btn opt-phone-tuning-trigger"
              data-tour="optimize-priorities-trigger"
              onClick={() => {
                setInspectorMode("tuning");
                openInspector();
              }}
            >
              Tuning
            </button>

            {!activeRunning && !isApplied && (
              <>
                {activeGeneticReport || activeReport ? (
                  <button
                    type="button"
                    className="studio-preview-primary opt-cmd-btn"
                    disabled={!canApplySelected}
                    onClick={() => void actions.apply()}
                  >
                    {applying
                      ? "Applying…"
                      : isLattice
                        ? `Apply Candidate ${selectedRankCode} →`
                        : `Apply Champion ${selectedRankCode} →`}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="studio-preview-primary opt-cmd-btn"
                    data-tour="optimize-run"
                    disabled={!canStart}
                    onClick={startRun}
                  >
                    {isStale
                      ? isLattice
                        ? "Re-run comparison"
                        : "Re-run evolution"
                      : isLattice
                        ? "Run comparison"
                        : "Run evolution"}
                  </button>
                )}
              </>
            )}

            {showGenerateCta && (
              <button
                type="button"
                className="studio-preview-soft opt-cmd-btn"
                aria-label="Continue to Generate"
                onClick={() => openStage("generate")}
              >
                Generate →
              </button>
            )}
          </div>
        </div>

        {subrow && (
          <div
            className={`opt-cmd-subrow${
              subrow.kind === "warn"
                ? " is-warn"
                : subrow.kind === "err"
                  ? " is-err"
                  : ""
            }`}
          >
            <span>{subrow.text}</span>
            {"right" in subrow && subrow.right && (
              <span className="opt-green">{subrow.right}</span>
            )}
            {"ctaLabel" in subrow && subrow.ctaLabel && subrow.onCta && (
              <button
                type="button"
                className="studio-preview-outline opt-subrow-cta"
                onClick={subrow.onCta}
              >
                {subrow.ctaLabel}
              </button>
            )}
          </div>
        )}

        <div
          className={`opt-cmd-progress${
            isVerifiedGenetic ||
            (geneticState.kind === "running" &&
              geneticState.phase === "holdout")
              ? " holdout"
              : ""
          }`}
          aria-hidden="true"
        >
          <i style={{ width: `${progressPct.toFixed(1)}%` }} />
        </div>
      </section>

      {/* Phone quick launch bar (visible ONLY when <= 640px AND idle) */}
      <div className={`opt-phone-launch${isIdle ? " is-idle" : ""}`}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <strong style={{ fontSize: "12.5px", color: "#f1f5fc" }}>
            {isLattice
              ? "Lattice (BFS) · 64 trials"
              : geneticConfig.preset === "until-target"
                ? `Genetic · Until target (≤${geneticConfig.generations}g)`
                : `Genetic · ${geneticConfig.preset === "custom" ? "Custom" : geneticConfig.preset[0]?.toUpperCase() + geneticConfig.preset.slice(1)} (${geneticConfig.generations}×${geneticConfig.populationSize})`}
          </strong>
          <span className="opt-muted" style={{ fontSize: "11px" }}>
            {isLattice
              ? latticeScopeSummary(currentDraft, scope)
              : scopeSummaryLabel(currentDraft, geneticScope)}
          </span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto",
            gap: "6px",
          }}
        >
          <button
            type="button"
            className="studio-preview-primary"
            disabled={!canStart}
            onClick={startRun}
          >
            {isLattice ? "Run comparison" : "Run evolution"}
          </button>
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => {
              setInspectorMode("tuning");
              openInspector();
            }}
          >
            Tuning
          </button>
        </div>
      </div>

      {/* 2. Evolution Hero Row */}
      <div className="opt-evo-row">
        <SwarmPanel
          isLattice={isLattice}
          timeline={timeline}
          activeFrame={activeFrame}
          blend={blend}
          reducedMotion={reducedMotion}
          targetRtpPct={targetRtpPct}
          targetHitPct={targetHitPct}
          isVerified={isVerifiedGenetic}
          totalRejections={totalRejections}
          latticeReport={activeReport?.comparison.report}
          latticeRanking={activeReport?.ranking}
          reachableCeilingHitPct={reachableCeilingHitPct}
          targetStop={activeTargetStop}
        />
        <RibbonPanel
          isLattice={isLattice}
          metric={ribbonMetric}
          onMetric={setRibbonMetric}
          timeline={timeline}
          activeFrame={activeFrame}
          playCursor={playCursor}
          maxScrubGen={maxAvailableGen}
          onScrub={(gen) => {
            setPlaying(false);
            setPlayCursor(gen);
            setBlend(1);
          }}
          targetRtpPct={targetRtpPct}
          targetHitPct={targetHitPct}
          latticeReport={activeReport?.comparison.report}
          latticeRanking={activeReport?.ranking}
          latticeBaselineLoss={latticeBaselineLoss}
        />
      </div>

      {/* 3. Bottom Bento Row */}
      <div className="opt-bento-row">
        <GenomePanel
          draft={currentDraft}
          scope={geneticScope}
          edits={displayedGenomeEdits}
          flashedGenes={activeFrame?.flashedGenes}
          snapshotHash={displayedGenomeHash}
          isLattice={isLattice}
          protectedCount={protectedItems.length}
        />

        {/* 3B. Top Champions / Ranked Trials Leaderboard */}
        <section
          className="opt-panel-card"
          aria-label={isLattice ? "Ranked trials" : "Top champions"}
          data-tour="optimize-candidates"
        >
          <div className="opt-panel-head">
            <h2>
              {isLattice ? "Ranked trials" : "Top champions"}{" "}
              <small>
                {isLattice
                  ? activeReport
                    ? `${activeReport.comparison.report.iterationsEvaluated} shared stop tuples`
                    : "64 local trials"
                  : isVerifiedGenetic
                    ? `Holdout verified · ${(activeGeneticReport?.comparison.report.holdoutRounds ?? geneticConfig.holdoutRounds).toLocaleString("en-US")}r`
                    : `Training ${geneticConfig.trainingRounds}r · holdout pending`}
              </small>
            </h2>
            <small className="opt-green">{activePresetLabel}</small>
          </div>

          <div className="opt-champ-table">
            <div className="opt-champ-hdr">
              <span>{isLattice ? "Trial" : "Champion"}</span>
              <span className="opt-hide-sm">{isLattice ? "Step" : "Gen"}</span>
              <span>RTP</span>
              <span>Hit</span>
              <span className="opt-hide-sm">Edits</span>
              <span style={{ textAlign: "right" }}>Loss</span>
            </div>

            {/* Baseline dashed row */}
            <div className="opt-champ-row base-row">
              <span className="opt-rank-id">
                <span
                  className="opt-rank-badge"
                  style={
                    { "--rc": "#56667c", color: "#e4ebf5" } as CSSProperties
                  }
                >
                  0
                </span>
                Baseline
              </span>
              <span className="opt-hide-sm">{isLattice ? "T0" : "G0"}</span>
              <span>
                {isLattice
                  ? activeReport?.comparison.report.baseline
                    ? kpi.rtp(
                        metricsToRtpPct(
                          activeReport.comparison.report.baseline,
                        ),
                      )
                    : "—"
                  : leaderboardBaseline
                    ? kpi.rtp(metricsToRtpPct(leaderboardBaseline))
                    : "—"}
              </span>
              <span>
                {isLattice
                  ? activeReport?.comparison.report.baseline
                    ? kpi.hit(
                        metricsToHitPct(
                          activeReport.comparison.report.baseline,
                        ),
                      )
                    : "—"
                  : leaderboardBaseline
                    ? kpi.hit(metricsToHitPct(leaderboardBaseline))
                    : "—"}
              </span>
              <span className="opt-hide-sm">0</span>
              <span className="opt-loss-cell">
                <b>
                  {isLattice
                    ? latticeBaselineLoss > 0
                      ? latticeBaselineLoss.toFixed(3)
                      : "—"
                    : geneticBaselineLoss > 0
                      ? geneticBaselineLoss.toFixed(3)
                      : "—"}
                </b>
              </span>
            </div>

            {/* Ranked rows */}
            {isLattice
              ? activeReport?.ranking.map((row, idx) => {
                  const code = rankCode(idx);
                  const color =
                    rankBadgeColors[idx % rankBadgeColors.length] ?? "#68e5ca";
                  const selected = activeReport.selected === row.candidate;
                  const rowLoss = fractionNumber(row.loss);
                  const bar = priorityLossBar(
                    row.loss,
                    row.losses,
                    priority.weights,
                  );
                  return (
                    <button
                      key={row.candidate.snapshotHash}
                      type="button"
                      className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                      data-rank={idx + 1}
                      aria-pressed={selected}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => {
                        actions.select(row.candidate);
                        emitTourEvent({ type: "optimize:candidate" });
                        setInspectorMode("candidate");
                        openInspector();
                      }}
                    >
                      <span className="opt-rank-id">
                        <span
                          className="opt-rank-badge"
                          style={{ "--rc": color } as CSSProperties}
                        >
                          {code}
                        </span>
                        Candidate {row.candidate.iteration}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        T{row.candidate.iteration}
                      </span>
                      <span className="opt-green">
                        {kpi.rtp(metricsToRtpPct(row.candidate.metrics))}
                      </span>
                      <span>
                        {kpi.hit(metricsToHitPct(row.candidate.metrics))}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        {fitEditCount(
                          row.candidate,
                          activeReport.comparison.scoring.usesVariants,
                        )}
                      </span>
                      <span className="opt-loss-cell">
                        <span className="opt-mini-bar" aria-hidden="true">
                          {bar.segments.map((seg) => (
                            <i
                              key={seg.key}
                              style={{
                                width: `${seg.percent.toFixed(1)}%`,
                                background: goalPalette[seg.key],
                              }}
                            />
                          ))}
                        </span>
                        <b>{rowLoss.toFixed(3)}</b>
                      </span>
                    </button>
                  );
                })
              : activeGeneticReport?.ranking.map((row, idx) => {
                  const code = rankCode(idx);
                  const color =
                    rankBadgeColors[idx % rankBadgeColors.length] ?? "#68e5ca";
                  const selected =
                    activeGeneticReport.selected === row.candidate;
                  const metrics = geneticCandidateMetrics(row.candidate);
                  const rowLoss = fractionNumber(row.loss);
                  const bar = priorityLossBar(
                    row.loss,
                    row.losses,
                    priority.weights,
                  );
                  return (
                    <button
                      key={row.candidate.snapshotHash}
                      type="button"
                      className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                      data-rank={idx + 1}
                      aria-pressed={selected}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => {
                        actions.selectGenetic(row.candidate);
                        emitTourEvent({ type: "optimize:candidate" });
                        setInspectorMode("candidate");
                        openInspector();
                      }}
                    >
                      <span className="opt-rank-id">
                        <span
                          className="opt-rank-badge"
                          style={{ "--rc": color } as CSSProperties}
                        >
                          {code}
                        </span>
                        Champ {code}
                        {row.candidate.holdoutMetrics &&
                          activeGeneticReport &&
                          row.candidate.holdoutMetrics.rounds >
                            activeGeneticReport.comparison.report
                              .holdoutRounds && (
                            <span
                              className="opt-deep-pill"
                              title={`Confirmed on ${row.candidate.holdoutMetrics.rounds.toLocaleString("en-US")} independent rounds`}
                            >
                              {Math.round(
                                row.candidate.holdoutMetrics.rounds / 1_000,
                              )}
                              k✓
                            </span>
                          )}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        G{row.candidate.firstGeneration}
                      </span>
                      <span className="opt-green">
                        {kpi.rtp(metricsToRtpPct(metrics))}
                      </span>
                      <span>{kpi.hit(metricsToHitPct(metrics))}</span>
                      <span className="opt-hide-sm opt-muted">
                        {row.candidate.editCount}
                      </span>
                      <span className="opt-loss-cell">
                        <span className="opt-mini-bar" aria-hidden="true">
                          {bar.segments.map((seg) => (
                            <i
                              key={seg.key}
                              style={{
                                width: `${seg.percent.toFixed(1)}%`,
                                background: goalPalette[seg.key],
                              }}
                            />
                          ))}
                        </span>
                        <b>{rowLoss.toFixed(3)}</b>
                      </span>
                    </button>
                  );
                })}

            {!isLattice &&
              !activeGeneticReport &&
              activeFrame &&
              activeFrame.generation > 0 && (
                <div className="opt-champ-row">
                  <span className="opt-rank-id">
                    <span
                      className="opt-rank-badge"
                      style={{ "--rc": "#68e5ca" } as CSSProperties}
                    >
                      A
                    </span>
                    Gen {activeFrame.generation} Leader
                  </span>
                  <span className="opt-hide-sm opt-muted">
                    G{activeFrame.generation}
                  </span>
                  <span className="opt-green">
                    {kpi.rtp(activeFrame.bestRtpPct)}
                  </span>
                  <span>{kpi.hit(activeFrame.bestHitPct)}</span>
                  <span className="opt-hide-sm opt-muted">
                    {countGeneticEdits(activeFrame.bestEdits)}
                  </span>
                  <span className="opt-loss-cell">
                    <b>{activeFrame.bestLoss.toFixed(3)}</b>
                  </span>
                </div>
              )}
          </div>

          <div className="opt-lb-foot">
            {isLattice ? (
              <>
                <span>Breadth-first lattice · local 1–2 step neighborhood</span>
                <span className="opt-muted">
                  {activeReport
                    ? `${activeReport.comparison.report.iterationsEvaluated} / ${activeReport.comparison.report.pointsInBudget} trials`
                    : "64 trials max"}
                </span>
              </>
            ) : isVerifiedGenetic && selectedGeneticRow ? (
              (() => {
                const selectedMetrics = geneticCandidateMetrics(
                  selectedGeneticRow.candidate,
                );
                const rtpCi = holdoutRtpCi(
                  selectedGeneticRow.candidate.holdoutConfidence,
                );
                const hitCi = holdoutHitCi(
                  selectedGeneticRow.candidate.holdoutConfidence,
                  selectedMetrics,
                );
                const diag = policyDiagnostics(selectedMetrics);
                const eligibleNote =
                  selectedMetrics.eligibleRounds !== undefined &&
                  selectedMetrics.eligibleRounds < selectedMetrics.rounds
                    ? `${selectedMetrics.eligibleRounds.toLocaleString("en-US")}/${selectedMetrics.rounds.toLocaleString("en-US")} eligible`
                    : undefined;
                return (
                  <>
                    <span className="opt-green">
                      ✓ Ranked on{" "}
                      {(
                        activeGeneticReport?.comparison.report.holdoutRounds ??
                        geneticConfig.holdoutRounds
                      ).toLocaleString("en-US")}{" "}
                      fresh holdout rounds
                      {eligibleNote ? ` (${eligibleNote})` : ""}
                    </span>
                    <span className="opt-muted">
                      {diag.length > 0
                        ? `${diag.map((p) => p.label).join(" · ")} · `
                        : ""}
                      {rtpCi ? `±${rtpCi.halfPp.toFixed(1)}pp RTP · ` : ""}±
                      {hitCi.halfPp.toFixed(1)}pp Hit
                    </span>
                  </>
                );
              })()
            ) : activeGeneticReport &&
              activeGeneticReport.ranking.length === 0 ? (
              (() => {
                const holdoutBase =
                  activeGeneticReport.comparison.report.baselineHoldout ??
                  activeGeneticReport.comparison.report.baseline;
                const diag = policyDiagnostics(holdoutBase);
                return (
                  <>
                    <span className="opt-gold">
                      {holdoutBase?.unclassified
                        ? `Unclassified ${holdoutBase.unclassified.toLocaleString("en-US")} · incomplete natural evidence`
                        : holdoutBase?.excluded &&
                            holdoutBase.eligibleRounds === 0
                          ? `Excluded ${holdoutBase.excluded.toLocaleString("en-US")} · no pool-eligible rounds`
                          : "No candidates verified on holdout"}
                    </span>
                    <span className="opt-muted">
                      {diag.length > 0
                        ? diag.map((p) => p.label).join(" · ")
                        : "Adjust scope or targets"}
                    </span>
                  </>
                );
              })()
            ) : (
              <>
                <span>
                  Top {geneticConfig.holdoutTopK} finalists verify on{" "}
                  {geneticConfig.holdoutRounds.toLocaleString("en-US")} holdout
                  rounds
                </span>
                <span className="opt-muted">Apply gated on holdout</span>
              </>
            )}
          </div>
        </section>
      </div>

      {/* 4. Active Right Rail Inspector (<StageInspector> Tuning | Candidate) */}
      <StageInspector title={inspectorTitle} width="default">
        <div className="opt-rail">
          <div
            className="opt-rail-seg"
            role="group"
            aria-label="Inspector views"
          >
            <button
              type="button"
              className={inspectorMode === "tuning" ? "on" : undefined}
              aria-pressed={inspectorMode === "tuning"}
              onClick={() => setInspectorMode("tuning")}
            >
              Tuning
            </button>
            <button
              type="button"
              className={inspectorMode === "candidate" ? "on" : undefined}
              aria-pressed={inspectorMode === "candidate"}
              disabled={!hasSelectedCandidate}
              onClick={() => setInspectorMode("candidate")}
            >
              Candidate {selectedRankCode}
            </button>
          </div>

          {inspectorMode === "tuning" || !hasSelectedCandidate ? (
            <div className="opt-rail-body">
              <div className="opt-rail-sec">
                <h3>Search strategy</h3>
                <div
                  className="opt-strat-seg"
                  role="group"
                  aria-label="Search strategy"
                >
                  <button
                    type="button"
                    className={`opt-strat-btn${!isLattice ? " on" : ""}`}
                    aria-pressed={!isLattice}
                    disabled={activeRunning || applying}
                    onClick={() => handleStrategySwitch("genetic")}
                  >
                    Genetic (GA)
                  </button>
                  <button
                    type="button"
                    className={`opt-strat-btn${isLattice ? " on" : ""}`}
                    aria-pressed={isLattice}
                    disabled={activeRunning || applying}
                    onClick={() => handleStrategySwitch("lattice")}
                  >
                    Lattice (BFS)
                  </button>
                </div>
              </div>

              <div className="opt-rail-sec" data-tour="optimize-scope">
                <h3>
                  Allowed changes{" "}
                  {!isLattice && (
                    <span className="opt-green">{scopePillCount} genes</span>
                  )}
                </h3>

                {isLattice ? (
                  <LatticeScopeControls
                    draft={currentDraft}
                    scope={scope}
                    disabled={activeRunning || applying}
                    onScope={(next) => actions.setScope(next)}
                  />
                ) : (
                  <>
                    <div className="opt-check-list">
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={geneticScope.awards && support.awards}
                            disabled={
                              !support.awards || activeRunning || applying
                            }
                            onChange={(e) =>
                              handleGeneToggle(
                                "awards",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          Paytable awards
                        </label>
                        {geneticScope.awards &&
                        support.awards &&
                        geneticScope.paytableSymbolId ? (
                          <span className="opt-row-filter">
                            <small>
                              {symbolName(
                                currentDraft,
                                geneticScope.paytableSymbolId,
                              )}{" "}
                              only
                            </small>
                            <button
                              type="button"
                              className="opt-clear-filter"
                              aria-label="Clear paytable row filter"
                              disabled={activeRunning || applying}
                              onClick={() => {
                                const rest: GeneticScope = {
                                  awards: geneticScope.awards,
                                  reelCounts: geneticScope.reelCounts,
                                  baseWeights: geneticScope.baseWeights,
                                  featureWeights: geneticScope.featureWeights,
                                  stripArrangement:
                                    geneticScope.stripArrangement,
                                  ...(geneticScope.ruleAwards !== undefined && {
                                    ruleAwards: geneticScope.ruleAwards,
                                  }),
                                  ...(geneticScope.gridRefillWeights !==
                                    undefined && {
                                    gridRefillWeights:
                                      geneticScope.gridRefillWeights,
                                  }),
                                  ...(geneticScope.gridCollectWeights !==
                                    undefined && {
                                    gridCollectWeights:
                                      geneticScope.gridCollectWeights,
                                  }),
                                  ...(geneticScope.freeSpinsRules !==
                                    undefined && {
                                    freeSpinsRules: geneticScope.freeSpinsRules,
                                  }),
                                  ...(geneticScope.modeScopes !== undefined && {
                                    modeScopes: geneticScope.modeScopes,
                                  }),
                                  ...(geneticScope.reel !== undefined && {
                                    reel: geneticScope.reel,
                                  }),
                                  ...(geneticScope.requiredPayout !==
                                    undefined && {
                                    requiredPayout: geneticScope.requiredPayout,
                                  }),
                                };
                                actions.setGeneticScope(rest);
                              }}
                            >
                              All
                            </button>
                          </span>
                        ) : (
                          <small>
                            {currentDraft.paytable?.increment ?? "0.1"}×
                          </small>
                        )}
                      </div>

                      {support.reelCounts && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={
                                geneticScope.reelCounts &&
                                !geneticScope.stripArrangement
                              }
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "reelCounts",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Base reel counts
                          </label>
                          <small>
                            {currentDraft.strips.length} reels · cyclic
                          </small>
                        </div>
                      )}

                      {support.baseWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.baseWeights}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "baseWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Base cell weights
                          </label>
                          <small>independent</small>
                        </div>
                      )}

                      {support.featureWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.featureWeights}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "featureWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Free Spins weights
                          </label>
                          <small>
                            {featureIndependentWeights(currentDraft)?.length ??
                              0}{" "}
                            symbols
                          </small>
                        </div>
                      )}

                      {support.ruleAwards && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.ruleAwards)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "ruleAwards",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Win rule awards
                          </label>
                          <small>
                            {(currentDraft.winRules?.rules ?? []).reduce(
                              (sum, rule) =>
                                rule.kind === "line"
                                  ? sum
                                  : sum + rule.awards.length,
                              0,
                            )}{" "}
                            awards
                          </small>
                        </div>
                      )}

                      {support.gridRefillWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.gridRefillWeights)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "gridRefillWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Grid refill weights
                          </label>
                          <small>
                            {currentDraft.gridEffects?.refill?.length ?? 0}{" "}
                            symbols
                          </small>
                        </div>
                      )}

                      {support.gridCollectWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.gridCollectWeights)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "gridCollectWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Collect coin weights
                          </label>
                          <small>opt-in</small>
                        </div>
                      )}

                      {support.freeSpinsRules && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.freeSpinsRules)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "freeSpinsRules",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Free Spins rules
                          </label>
                          <small>opt-in</small>
                        </div>
                      )}

                      {support.stripArrangement && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.stripArrangement}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "stripArrangement",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Reel arrangement
                          </label>
                          <small>excl. w/ counts</small>
                        </div>
                      )}

                      {support.wagerCost &&
                        (() => {
                          const costBounds =
                            geneticScope.wagerCostBounds ??
                            defaultWagerCostBounds(currentDraft);
                          const formatBound = (val: string | undefined) =>
                            val
                              ? formatWagerMultiple(val).replace(/×$/u, "")
                              : "";
                          return (
                            <div
                              className="opt-mode-gene-group"
                              data-wager-cost-gene="true"
                            >
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    aria-label="Wager cost"
                                    checked={Boolean(geneticScope.wagerCost)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleGeneToggle(
                                        "wagerCost",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  Wager cost
                                </label>
                                <button
                                  type="button"
                                  className="studio-preview-soft"
                                  disabled={activeRunning || applying}
                                  onClick={() =>
                                    actions.applyPriceDiscoveryPreset()
                                  }
                                >
                                  Price discovery only
                                </button>
                              </div>
                              {geneticScope.wagerCost && costBounds && (
                                <div className="opt-inline-select-row">
                                  <label className="opt-mini-field">
                                    <span>Min (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost min"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(costBounds.min)}
                                      key={`wc-min-${costBounds.min}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "min",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="opt-mini-field">
                                    <span>Max (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost max"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(costBounds.max)}
                                      key={`wc-max-${costBounds.max}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "max",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="opt-mini-field">
                                    <span>Step (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost step"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(
                                        costBounds.increment,
                                      )}
                                      key={`wc-step-${costBounds.increment}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "increment",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                    </div>

                    {Object.entries(support.modes).map(([modeId, ms]) => {
                      const isTopLevelFs =
                        currentDraft.freeSpins?.modeId === modeId;
                      const showAwards = ms.awards;
                      const showReelCounts = ms.reelCounts;
                      const showStripArrangement = ms.stripArrangement;
                      const showWeights = ms.weights && !isTopLevelFs;
                      const showRefill = ms.gridRefillWeights;
                      const showCoins = ms.gridCoinWeights;
                      const showHsRules = ms.holdSpinRules;
                      const hasAny =
                        showAwards ||
                        showReelCounts ||
                        showStripArrangement ||
                        showWeights ||
                        showRefill ||
                        showCoins ||
                        showHsRules;
                      if (!hasAny) return null;
                      const label = modeLabel(currentDraft, modeId);
                      const shortTag =
                        modeId === "free-spins"
                          ? "FS"
                          : modeId === "hold-spin"
                            ? "Hold & Spin"
                            : label;
                      const sc = geneticScope.modeScopes?.[modeId];
                      const hasOverrideSection =
                        showAwards ||
                        showReelCounts ||
                        showWeights ||
                        showRefill ||
                        showCoins;
                      return (
                        <div
                          key={modeId}
                          className="opt-mode-gene-group"
                          data-mode-genes={modeId}
                        >
                          <div className="opt-mode-gene-head">
                            <span>{label}</span>
                            <small>
                              {hasOverrideSection ? "override" : "feature"}
                            </small>
                          </div>
                          <div className="opt-check-list">
                            {showAwards && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.awards)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "awards",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} paytable awards
                                </label>
                                <small>override</small>
                              </div>
                            )}
                            {showReelCounts && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={
                                      Boolean(sc?.reelCounts) &&
                                      !sc?.stripArrangement
                                    }
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "reelCounts",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} reel counts
                                </label>
                                <small>cyclic</small>
                              </div>
                            )}
                            {showStripArrangement && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.stripArrangement)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "stripArrangement",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} strip arrangement
                                </label>
                                <small>excl. w/ counts</small>
                              </div>
                            )}
                            {showWeights && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.weights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "weights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} cell weights
                                </label>
                                <small>independent</small>
                              </div>
                            )}
                            {showRefill && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.gridRefillWeights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "gridRefillWeights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} refill weights
                                </label>
                                <small>override</small>
                              </div>
                            )}
                            {showCoins && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.gridCoinWeights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "gridCoinWeights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} coin weights
                                </label>
                                <small>
                                  {showHsRules ? "lock coins" : "coins"}
                                </small>
                              </div>
                            )}
                            {showHsRules && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.holdSpinRules)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "holdSpinRules",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  Hold & Spin rules
                                </label>
                                <small>opt-in</small>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="opt-inline-select-row">
                      {support.reelCounts &&
                        (() => {
                          const excludedAllReels = new Set(
                            fitCountScope(currentDraft, {
                              kind: "all",
                              awards: false,
                              reels: true,
                            }).excluded,
                          );
                          const eligibleCount = geneticScope.stripArrangement
                            ? currentDraft.strips.length
                            : currentDraft.strips.length -
                              excludedAllReels.size;
                          return (
                            <label className="opt-mini-field">
                              <span>Reels</span>
                              <select
                                aria-label="Reels scope"
                                disabled={activeRunning || applying}
                                value={
                                  geneticScope.reel === undefined
                                    ? "all"
                                    : String(geneticScope.reel)
                                }
                                onChange={(e) => {
                                  const raw = e.currentTarget.value;
                                  const next: GeneticScope = {
                                    awards: geneticScope.awards,
                                    reelCounts: geneticScope.reelCounts,
                                    baseWeights: geneticScope.baseWeights,
                                    featureWeights: geneticScope.featureWeights,
                                    stripArrangement:
                                      geneticScope.stripArrangement,
                                    ...(geneticScope.ruleAwards !==
                                      undefined && {
                                      ruleAwards: geneticScope.ruleAwards,
                                    }),
                                    ...(geneticScope.gridRefillWeights !==
                                      undefined && {
                                      gridRefillWeights:
                                        geneticScope.gridRefillWeights,
                                    }),
                                    ...(geneticScope.gridCollectWeights !==
                                      undefined && {
                                      gridCollectWeights:
                                        geneticScope.gridCollectWeights,
                                    }),
                                    ...(geneticScope.freeSpinsRules !==
                                      undefined && {
                                      freeSpinsRules:
                                        geneticScope.freeSpinsRules,
                                    }),
                                    ...(geneticScope.wagerCost !==
                                      undefined && {
                                      wagerCost: geneticScope.wagerCost,
                                    }),
                                    ...(geneticScope.wagerCostBounds !==
                                      undefined && {
                                      wagerCostBounds:
                                        geneticScope.wagerCostBounds,
                                    }),
                                    ...(geneticScope.modeScopes !==
                                      undefined && {
                                      modeScopes: geneticScope.modeScopes,
                                    }),
                                    ...(geneticScope.paytableSymbolId !==
                                      undefined && {
                                      paytableSymbolId:
                                        geneticScope.paytableSymbolId,
                                    }),
                                    ...(geneticScope.requiredPayout !==
                                      undefined && {
                                      requiredPayout:
                                        geneticScope.requiredPayout,
                                    }),
                                    ...(raw !== "all" && { reel: Number(raw) }),
                                  };
                                  actions.setGeneticScope(next);
                                }}
                              >
                                <option value="all">
                                  All eligible ({eligibleCount})
                                </option>
                                {currentDraft.strips.map((_, idx) => (
                                  <option
                                    key={idx}
                                    value={String(idx)}
                                    disabled={
                                      !geneticScope.stripArrangement &&
                                      excludedAllReels.has(idx)
                                    }
                                  >
                                    Reel {idx + 1}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })()}

                      <label className="opt-mini-field">
                        <span>Required payout</span>
                        <select
                          aria-label="Required exact payout"
                          disabled={activeRunning || applying}
                          value={geneticScope.requiredPayout ?? ""}
                          onChange={(e) => {
                            const raw = e.currentTarget.value;
                            const next: GeneticScope = {
                              awards: geneticScope.awards,
                              reelCounts: geneticScope.reelCounts,
                              baseWeights: geneticScope.baseWeights,
                              featureWeights: geneticScope.featureWeights,
                              stripArrangement: geneticScope.stripArrangement,
                              ...(geneticScope.ruleAwards !== undefined && {
                                ruleAwards: geneticScope.ruleAwards,
                              }),
                              ...(geneticScope.gridRefillWeights !==
                                undefined && {
                                gridRefillWeights:
                                  geneticScope.gridRefillWeights,
                              }),
                              ...(geneticScope.gridCollectWeights !==
                                undefined && {
                                gridCollectWeights:
                                  geneticScope.gridCollectWeights,
                              }),
                              ...(geneticScope.freeSpinsRules !== undefined && {
                                freeSpinsRules: geneticScope.freeSpinsRules,
                              }),
                              ...(geneticScope.wagerCost !== undefined && {
                                wagerCost: geneticScope.wagerCost,
                              }),
                              ...(geneticScope.wagerCostBounds !==
                                undefined && {
                                wagerCostBounds: geneticScope.wagerCostBounds,
                              }),
                              ...(geneticScope.modeScopes !== undefined && {
                                modeScopes: geneticScope.modeScopes,
                              }),
                              ...(geneticScope.reel !== undefined && {
                                reel: geneticScope.reel,
                              }),
                              ...(geneticScope.paytableSymbolId !==
                                undefined && {
                                paytableSymbolId: geneticScope.paytableSymbolId,
                              }),
                              ...(raw && { requiredPayout: raw }),
                            };
                            actions.setGeneticScope(next);
                          }}
                        >
                          <option value="">None</option>
                          {exactPayouts.map((payout) => (
                            <option key={payout} value={payout}>
                              {multiplier(BigInt(payout))}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {support.winRulesNonLineDisclosure && (
                      <p className="opt-disclosure-note">
                        Win Rules includes ways or scatter rules. Evolution
                        evaluates them faithfully using the live evaluator.
                      </p>
                    )}

                    {support.gridEffectsDisclosure && (
                      <p className="opt-disclosure-note">
                        Grid effects are active; reel stop order and cluster
                        dynamics are preserved during evaluation.
                      </p>
                    )}

                    {fitCountScope(currentDraft, {
                      kind: "all",
                      awards: false,
                      reels: true,
                    }).excluded.length > 0 &&
                      geneticScope.reelCounts && (
                        <p className="opt-fine">{fitArrangementHelp}</p>
                      )}
                  </>
                )}
              </div>

              {!isLattice && (
                <div className="opt-rail-sec">
                  <h3>Evolution + holdout budget</h3>
                  <div
                    className="opt-preset-grid"
                    role="group"
                    aria-label="GA budget presets"
                  >
                    {(
                      [
                        ["quick", "Quick", "16×16 · 256r"],
                        ["standard", "Standard", "24×24 · 512r"],
                        ["deep", "Deep", "40×32 · 1024r"],
                        ["until-target", "Until target", "±0.20pp · 256k✓"],
                      ] as const
                    ).map(([key, label, sub]) => (
                      <button
                        key={key}
                        type="button"
                        className={`opt-preset-card${geneticConfig.preset === key ? " on" : ""}`}
                        aria-pressed={geneticConfig.preset === key}
                        disabled={activeRunning || applying}
                        onClick={() => handlePresetPick(key)}
                      >
                        <b>{label}</b>
                        <small>{sub}</small>
                      </button>
                    ))}
                  </div>
                  {geneticConfig.targetStop && (
                    <div
                      className="opt-threshold-box"
                      aria-label="Target stopping tolerances"
                    >
                      <div className="opt-threshold-row">
                        <label className="opt-threshold-toggle">
                          <input
                            type="checkbox"
                            disabled={
                              activeRunning || applying || targetRtpPct === null
                            }
                            checked={
                              geneticConfig.targetStop.rtpTolerancePpm !==
                              undefined
                            }
                            onChange={(e) =>
                              handleTargetStopToggle(
                                "rtp",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          <span>RTP ±</span>
                        </label>
                        <input
                          type="number"
                          aria-label="RTP tolerance in percentage points"
                          className="opt-threshold-input"
                          min={0.01}
                          max={5}
                          step={0.05}
                          disabled={
                            activeRunning ||
                            applying ||
                            geneticConfig.targetStop.rtpTolerancePpm ===
                              undefined
                          }
                          value={Number(
                            (
                              (geneticConfig.targetStop.rtpTolerancePpm ??
                                DEFAULT_RTP_TOLERANCE_PPM) / 10_000
                            ).toFixed(2),
                          )}
                          onChange={(e) =>
                            handleTargetToleranceChange(
                              "rtp",
                              Number(e.currentTarget.value),
                            )
                          }
                        />
                        <span className="opt-threshold-unit">pp</span>
                      </div>
                      <div className="opt-threshold-row">
                        <label className="opt-threshold-toggle">
                          <input
                            type="checkbox"
                            disabled={activeRunning || applying}
                            checked={
                              geneticConfig.targetStop.hitTolerancePpm !==
                              undefined
                            }
                            onChange={(e) =>
                              handleTargetStopToggle(
                                "hit",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          <span>Hit ±</span>
                        </label>
                        <input
                          type="number"
                          aria-label="Hit rate tolerance in percentage points"
                          className="opt-threshold-input"
                          min={0.05}
                          max={5}
                          step={0.05}
                          disabled={
                            activeRunning ||
                            applying ||
                            geneticConfig.targetStop.hitTolerancePpm ===
                              undefined
                          }
                          value={Number(
                            (
                              (geneticConfig.targetStop.hitTolerancePpm ??
                                DEFAULT_HIT_TOLERANCE_PPM) / 10_000
                            ).toFixed(2),
                          )}
                          onChange={(e) =>
                            handleTargetToleranceChange(
                              "hit",
                              Number(e.currentTarget.value),
                            )
                          }
                        />
                        <span className="opt-threshold-unit">pp</span>
                      </div>
                      {!scopeCanChangeHitRate(currentDraft, geneticScope) && (
                        <p className="opt-threshold-note">
                          Hit rate is unchanged by an award-only scope.
                        </p>
                      )}
                    </div>
                  )}
                  <details className="opt-knobs-details">
                    <summary>Custom GA &amp; holdout knobs</summary>
                    <div className="opt-knobs-grid">
                      <label className="opt-knob">
                        <span>
                          {geneticConfig.targetStop
                            ? "Max gens (cap)"
                            : "Generations"}
                        </span>
                        <input
                          type="number"
                          min={geneticConfig.targetStop ? 50 : 8}
                          max={geneticConfig.targetStop ? 25000 : 64}
                          disabled={activeRunning || applying}
                          value={geneticConfig.generations}
                          onChange={(e) =>
                            handleKnobChange(
                              "generations",
                              Number(e.currentTarget.value),
                              geneticConfig.targetStop ? 50 : 8,
                              geneticConfig.targetStop ? 25000 : 64,
                            )
                          }
                        />
                      </label>
                      {geneticConfig.targetStop && (
                        <>
                          <label className="opt-knob">
                            <span>Max time (s)</span>
                            <input
                              type="number"
                              min={60}
                              max={3600}
                              step={60}
                              disabled={activeRunning || applying}
                              value={
                                geneticConfig.maxSeconds ??
                                DEFAULT_UNTIL_TARGET_MAX_SECONDS
                              }
                              onChange={(e) =>
                                handleKnobChange(
                                  "maxSeconds",
                                  Number(e.currentTarget.value),
                                  60,
                                  3600,
                                )
                              }
                            />
                          </label>
                          <label className="opt-knob">
                            <span>Deep confirm</span>
                            <input
                              type="number"
                              min={32000}
                              max={512000}
                              step={32000}
                              disabled={activeRunning || applying}
                              value={
                                geneticConfig.targetStop.confirmRounds ??
                                DEFAULT_CONFIRM_ROUNDS
                              }
                              onChange={(e) =>
                                handleConfirmRoundsChange(
                                  Number(e.currentTarget.value),
                                )
                              }
                            />
                          </label>
                        </>
                      )}
                      <label className="opt-knob">
                        <span>Population</span>
                        <input
                          type="number"
                          min={8}
                          max={48}
                          disabled={activeRunning || applying}
                          value={geneticConfig.populationSize}
                          onChange={(e) =>
                            handleKnobChange(
                              "populationSize",
                              Number(e.currentTarget.value),
                              8,
                              48,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Elites</span>
                        <input
                          type="number"
                          min={1}
                          max={4}
                          disabled={activeRunning || applying}
                          value={geneticConfig.elitismCount ?? 2}
                          onChange={(e) =>
                            handleKnobChange(
                              "elitismCount",
                              Number(e.currentTarget.value),
                              1,
                              4,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Tournament k</span>
                        <input
                          type="number"
                          min={2}
                          max={4}
                          disabled={activeRunning || applying}
                          value={geneticConfig.tournamentSize ?? 3}
                          onChange={(e) =>
                            handleKnobChange(
                              "tournamentSize",
                              Number(e.currentTarget.value),
                              2,
                              4,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Crossover %</span>
                        <input
                          type="number"
                          min={40}
                          max={95}
                          disabled={activeRunning || applying}
                          value={Math.round(
                            (geneticConfig.crossoverRatePpm ?? 750_000) /
                              10_000,
                          )}
                          onChange={(e) =>
                            handleKnobChange(
                              "crossoverRatePpm",
                              Number(e.currentTarget.value) * 10_000,
                              400_000,
                              950_000,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Mutation %</span>
                        <input
                          type="number"
                          min={5}
                          max={60}
                          disabled={activeRunning || applying}
                          value={Math.round(
                            (geneticConfig.mutationRatePpm ?? 300_000) / 10_000,
                          )}
                          onChange={(e) =>
                            handleKnobChange(
                              "mutationRatePpm",
                              Number(e.currentTarget.value) * 10_000,
                              50_000,
                              600_000,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Training rounds</span>
                        <input
                          type="number"
                          min={128}
                          max={1024}
                          step={128}
                          disabled={activeRunning || applying}
                          value={geneticConfig.trainingRounds}
                          onChange={(e) =>
                            handleKnobChange(
                              "trainingRounds",
                              Number(e.currentTarget.value),
                              128,
                              1024,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Holdout rounds</span>
                        <input
                          type="number"
                          min={4096}
                          max={32768}
                          step={4096}
                          disabled={activeRunning || applying}
                          value={geneticConfig.holdoutRounds}
                          onChange={(e) =>
                            handleKnobChange(
                              "holdoutRounds",
                              Number(e.currentTarget.value),
                              4096,
                              32768,
                            )
                          }
                        />
                      </label>
                    </div>
                  </details>
                </div>
              )}

              <fieldset
                className="opt-fieldset"
                data-tour="optimize-priority"
                disabled={applying}
              >
                <legend className="studio-preview-sr-only">Priorities</legend>
                <div className="opt-rail-sec">
                  <h3>
                    Priority goal
                    {!isLattice && activeRunning ? " (frozen)" : ""}
                  </h3>
                  <div
                    className="opt-prio-pills"
                    role="group"
                    aria-label="Priority presets"
                  >
                    {(
                      Object.entries(fitPresets) as [
                        Exclude<FitPreset, "custom">,
                        (typeof fitPresets)[Exclude<FitPreset, "custom">],
                      ][]
                    ).map(([key, entry]) => (
                      <button
                        key={key}
                        type="button"
                        className={priority.preset === key ? "on" : undefined}
                        aria-pressed={priority.preset === key}
                        onClick={() => actions.setPreset(key)}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                  <details
                    className="opt-knobs-details"
                    open={priority.mode === "advanced"}
                    onToggle={(e) => {
                      const open = e.currentTarget.open;
                      if ((open ? "advanced" : "basic") !== priority.mode) {
                        actions.setMode(open ? "advanced" : "basic");
                      }
                    }}
                  >
                    <summary>
                      Advanced weights ({priority.weights.rtp} /{" "}
                      {priority.weights.hit} / {priority.weights.edits} /{" "}
                      {priority.weights.diversity})
                    </summary>
                    <div className="opt-knobs-grid">
                      {fitGoals.map((goal) => (
                        <label key={goal.key} className="opt-knob">
                          <span>
                            {goal.label} ({priority.weights[goal.key]})
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            aria-label={goal.label}
                            style={{ accentColor: goalPalette[goal.key] }}
                            disabled={
                              goal.key === "rtp" && targets.rtp === null
                            }
                            value={priority.weights[goal.key]}
                            onChange={(e) =>
                              actions.setWeight(
                                goal.key,
                                Number(e.currentTarget.value),
                              )
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                  {weightTotal === 0 && (
                    <p role="alert" className="opt-disclosure-note">
                      {targets.rtp !== null
                        ? "Give at least one objective a weight."
                        : "Give at least one available objective a weight."}
                    </p>
                  )}
                </div>
              </fieldset>

              <details className="opt-knobs-details">
                <summary>
                  Protected values ({protectedItems.length}{" "}
                  {protectedItems.length === 1 ? "rule" : "rules"})
                </summary>
                {protectedItems.length > 0 ? (
                  <ul className="opt-prot-list">
                    {protectedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="opt-fine" style={{ marginTop: "6px" }}>
                    No locked or bounded values yet. Locks set in Symbols,
                    Reels, or Paytable always apply.
                  </p>
                )}
              </details>

              <button
                type="button"
                className="studio-preview-primary"
                style={{ width: "100%", minHeight: "34px" }}
                disabled={!canStart}
                onClick={startRun}
              >
                {isLattice ? "Run comparison" : "Run evolution"}
              </button>
            </div>
          ) : (
            <div className="opt-rail-body">
              {isLattice && selectedLatticeRow && activeReport ? (
                <LatticeCandidateInspector
                  draft={currentDraft}
                  rankLabel={selectedRankCode}
                  reportState={activeReport}
                  selectedRow={selectedLatticeRow}
                  weights={priority.weights}
                  applying={applying}
                  canApply={canApplySelected}
                  onApply={() => void actions.apply()}
                  onBack={() => setInspectorMode("tuning")}
                />
              ) : (
                selectedGeneticRow &&
                activeGeneticReport && (
                  <GeneticCandidateInspector
                    draft={currentDraft}
                    rankLabel={selectedRankCode}
                    reportState={activeGeneticReport}
                    selectedRow={selectedGeneticRow}
                    weights={priority.weights}
                    applying={applying}
                    canApply={canApplySelected}
                    onApply={() => void actions.apply()}
                    onBack={() => setInspectorMode("tuning")}
                  />
                )
              )}
            </div>
          )}
        </div>
      </StageInspector>
    </div>
  );
}

function GeneticCandidateInspector({
  draft,
  rankLabel,
  reportState,
  selectedRow,
  weights,
  applying,
  canApply,
  onApply,
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: GeneticReportState;
  selectedRow: GeneticReportState["ranking"][number];
  weights: FitWeights;
  applying: boolean;
  canApply: boolean;
  onApply: () => void;
  onBack: () => void;
}) {
  const kpi = useKpiPercents();
  const cand = selectedRow.candidate;
  const metrics = geneticCandidateMetrics(cand);
  const baseMetrics =
    reportState.comparison.report.baseline ??
    reportState.comparison.report.baselineTraining;
  const verified = reportState.comparison.report.holdoutVerified;
  const rtpCi = holdoutRtpCi(cand.holdoutConfidence);
  const hitCi = holdoutHitCi(cand.holdoutConfidence, metrics);
  const totalLoss = fractionNumber(selectedRow.loss);
  const policy =
    reportState.comparison.report.maximumReturnPolicy ??
    draft.maximumReturnPolicy;
  const diagnostics = policyDiagnostics(metrics);
  const requiredPayout =
    reportState.comparison.settings.constraints?.requiredPayouts[0];
  const eligibleRatio =
    metrics.eligibleRounds !== undefined &&
    metrics.eligibleRounds < metrics.rounds
      ? `${metrics.eligibleRounds.toLocaleString("en-US")}/${metrics.rounds.toLocaleString("en-US")} eligible`
      : undefined;

  return (
    <>
      <div className="opt-cand-hero">
        <div className="opt-cand-hero-top">
          <strong>
            Champion {rankLabel} ·{" "}
            {verified
              ? "Holdout verified"
              : `Gen ${cand.firstGeneration} (training)`}
          </strong>
          <span className="opt-hash-pill">
            {reportState.preview
              ? `${shortHash(cand.snapshotHash)} ✓`
              : "Verifying…"}
          </span>
        </div>
        <small className="opt-muted">
          {verified
            ? `${reportState.comparison.report.holdoutRounds.toLocaleString("en-US")} fresh holdout rounds · canonical hash verified`
            : `${reportState.comparison.report.trainingRounds} shared training rounds`}
        </small>
        {(policy || diagnostics.length > 0) && (
          <div className="opt-policy-row">
            {policy && (
              <span className="opt-policy-pill">
                {maximumReturnLabels[policy.kind]}
              </span>
            )}
            {diagnostics.map((pill) => (
              <span
                key={pill.key}
                className={`opt-policy-pill is-${pill.tone}`}
              >
                {pill.label}
              </span>
            ))}
            {Boolean(
              metrics.overLimit && metrics.overLimit > 0 && metrics.maxPayout,
            ) && (
              <span className="opt-policy-pill">
                Max {multiplier(BigInt(metrics.maxPayout ?? "0"))}
              </span>
            )}
          </div>
        )}
        {requiredPayout !== undefined && (
          <small className="opt-gold">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </small>
        )}
        <div className="opt-cand-stats">
          <div className="opt-cand-stat">
            <span>{verified ? "Holdout RTP (95% CI)" : "Training RTP"}</span>
            <b className="opt-green">
              {baseMetrics
                ? `${kpi.oneDecimal(metricsToRtpPct(baseMetrics))} → `
                : ""}
              {kpi.oneDecimal(metricsToRtpPct(metrics))}
            </b>
            <small>
              {rtpCi
                ? `${rtpCi.range} (±${rtpCi.halfPp.toFixed(1)}pp)`
                : eligibleRatio
                  ? `${eligibleRatio} rounds`
                  : `${metrics.rounds.toLocaleString("en-US")} rounds`}
            </small>
          </div>
          <div className="opt-cand-stat">
            <span>{verified ? "Holdout Hit (95% CI)" : "Training Hit"}</span>
            <b className="opt-cyan">
              {baseMetrics
                ? `${kpi.oneDecimal(metricsToHitPct(baseMetrics))} → `
                : ""}
              {kpi.oneDecimal(metricsToHitPct(metrics))}
            </b>
            <small>
              {hitCi.range} (±{hitCi.halfPp.toFixed(1)}pp)
            </small>
          </div>
        </div>
      </div>

      {reportState.problem && (
        <p className="opt-disclosure-note" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <h3>
          Verified parameter diff{" "}
          <span className="opt-green">
            {cand.editCount} {cand.editCount === 1 ? "edit" : "edits"}
          </span>
        </h3>
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          geneticEdits={cand.edits}
        />
      </div>

      <div className="opt-rail-sec">
        <h3>
          Priority loss ·{" "}
          <span className="opt-green">{totalLoss.toFixed(3)}</span>
        </h3>
        <LossBreakdownBars losses={selectedRow.losses} weights={weights} />
      </div>

      {(() => {
        const sharedModes = buyBonusSharedFeatureNotice(draft, cand.edits);
        const activeWager = activeWagerMode(draft);
        if (!sharedModes || activeWager?.kind !== "buy-bonus") return null;
        return (
          <p
            className="opt-disclosure-note"
            role="note"
            data-shared-feature-notice="true"
          >
            Shared feature mechanics: applying these edits also updates{" "}
            {modeLabel(draft, activeWager.featureModeId)} used by{" "}
            {sharedModes.join(", ")}.
          </p>
        );
      })()}

      <div style={{ display: "grid", gap: "6px" }}>
        <button
          type="button"
          className="studio-preview-primary"
          data-tour="optimize-apply"
          style={{ width: "100%", minHeight: "34px" }}
          disabled={!canApply}
          onClick={onApply}
        >
          {applying
            ? "Applying…"
            : reportState.preview
              ? `Apply Champion ${rankLabel}`
              : "Verifying canonical hash…"}
        </button>
        <button
          type="button"
          className="studio-preview-outline"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </button>
      </div>
    </>
  );
}

function LatticeCandidateInspector({
  draft,
  rankLabel,
  reportState,
  selectedRow,
  weights,
  applying,
  canApply,
  onApply,
  onBack,
}: {
  draft: LinesDraft;
  rankLabel: string;
  reportState: LatticeReportState;
  selectedRow: LatticeReportState["ranking"][number];
  weights: FitWeights;
  applying: boolean;
  canApply: boolean;
  onApply: () => void;
  onBack: () => void;
}) {
  const cand = selectedRow.candidate;
  const baseMetrics = reportState.comparison.report.baseline;
  const hitCi = hitInterval(cand.metrics);
  const totalLoss = fractionNumber(selectedRow.loss);
  const editCount = fitEditCount(
    cand,
    reportState.comparison.scoring.usesVariants,
  );

  const requiredPayout =
    reportState.comparison.settings.constraints?.requiredPayouts[0];

  return (
    <>
      <div className="opt-cand-hero">
        <div className="opt-cand-hero-top">
          <strong>Candidate {cand.iteration} · Lattice</strong>
          <span className="opt-hash-pill">
            {reportState.preview
              ? `${shortHash(cand.snapshotHash)} ✓`
              : "Verifying…"}
          </span>
        </div>
        <small className="opt-muted">
          {reportState.comparison.report.rounds} shared rounds ·{" "}
          {reportState.comparison.report.method}
        </small>
        {requiredPayout !== undefined && (
          <small className="opt-gold">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </small>
        )}
        <div className="opt-cand-stats">
          <div className="opt-cand-stat">
            <span>Natural RTP</span>
            <b className="opt-green">
              {baseMetrics ? `${percent(rtp(baseMetrics))} → ` : ""}
              {percent(rtp(cand.metrics))}
            </b>
            <small>{reportState.comparison.report.rounds} rounds</small>
          </div>
          <div className="opt-cand-stat">
            <span>Natural Hit (95% CI)</span>
            <b className="opt-cyan">
              {baseMetrics ? `${percent(hit(baseMetrics))} → ` : ""}
              {percent(hit(cand.metrics))}
            </b>
            <small>{hitCi.range}</small>
          </div>
        </div>
      </div>

      {reportState.problem && (
        <p className="opt-disclosure-note" role="alert">
          {reportState.problem}
        </p>
      )}

      <div
        className="opt-rail-sec"
        role="region"
        aria-label="Candidate changes"
      >
        <h3>
          Verified parameter diff{" "}
          <span className="opt-green">
            {editCount} {editCount === 1 ? "edit" : "edits"}
          </span>
        </h3>
        <CandidateDiffList
          original={draft}
          preview={reportState.preview}
          latticeCandidate={cand}
          latticeVariants={reportState.comparison.settings.variants}
        />
      </div>

      <div className="opt-rail-sec">
        <h3>
          Priority loss ·{" "}
          <span className="opt-green">{totalLoss.toFixed(3)}</span>
        </h3>
        <LossBreakdownBars losses={selectedRow.losses} weights={weights} />
      </div>

      <div style={{ display: "grid", gap: "6px" }}>
        <button
          type="button"
          className="studio-preview-primary"
          data-tour="optimize-apply"
          style={{ width: "100%", minHeight: "34px" }}
          disabled={!canApply}
          onClick={onApply}
        >
          {applying
            ? "Applying…"
            : reportState.preview
              ? `Apply Candidate ${rankLabel}`
              : "Verifying canonical hash…"}
        </button>
        <button
          type="button"
          className="studio-preview-outline"
          style={{ width: "100%" }}
          onClick={onBack}
        >
          Edit search tuning
        </button>
      </div>
    </>
  );
}

function LossBreakdownBars({
  losses,
  weights,
}: {
  losses: FitLosses;
  weights: FitWeights;
}) {
  return (
    <div className="opt-loss-bars">
      {fitGoals.map((goal) => {
        const lossVal = losses[goal.key];
        const numeric = lossVal === null ? 0 : fractionNumber(lossVal);
        const pct = Math.min(100, numeric * 140);
        return (
          <div key={goal.key} className="opt-lbar-row">
            <div className="opt-lbar-top">
              <span>
                {goal.label} (wt {weights[goal.key]})
              </span>
              <b>{lossVal === null ? "—" : numeric.toFixed(3)}</b>
            </div>
            <div className="opt-lbar-track">
              <i
                style={{
                  width: `${pct.toFixed(0)}%`,
                  background: goalPalette[goal.key],
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

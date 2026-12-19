import { playBucketChime } from "../playback/success-chime";
import type { GeneticCandidateEdits } from "./fit-candidate";
import type {
  FitMetrics,
  GeneticGenerationSnapshot,
  GeneticPopulationPoint,
} from "./fit-service";

export const EVOLUTION_SPEEDS = [
  0.5,
  1,
  2,
  4,
  Number.POSITIVE_INFINITY,
] as const;
export type EvolutionSpeed = (typeof EVOLUTION_SPEEDS)[number];

export const PENTATONIC_BREAKTHROUGH_HZ = [
  523.25, 587.33, 659.25, 783.99, 880.0, 987.77, 1046.5,
] as const;

const CHIME_STORAGE_KEY = "emotiona.optimize.chimes";

export function formatSpeedLabel(speed: EvolutionSpeed): string {
  return Number.isFinite(speed) ? `${speed}×` : "Max";
}

export function loadChimePreference(): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    return window.localStorage.getItem(CHIME_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveChimePreference(enabled: boolean): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(CHIME_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function prefersReducedMotion(): boolean {
  try {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function playBreakthroughChime(
  breakthroughIndex: number,
  enabled: boolean,
): void {
  if (!enabled) return;
  const idx = Math.max(
    0,
    Math.min(PENTATONIC_BREAKTHROUGH_HZ.length - 1, breakthroughIndex),
  );
  const frequency = PENTATONIC_BREAKTHROUGH_HZ[idx] ?? 523.25;
  playBucketChime(frequency, 0, { gain: 0.06, duration: 0.42 });
}

export function playHoldoutVerifiedChime(enabled: boolean): void {
  if (!enabled) return;
  // Warm ascending fifth (C5 + G5) confirming independent holdout verification.
  playBucketChime(523.25, 0, { gain: 0.065, duration: 0.48 });
  playBucketChime(783.99, 0.09, { gain: 0.075, duration: 0.56 });
}

export interface OperatorCounts {
  readonly elite: number;
  readonly crossover: number;
  readonly mutation: number;
  readonly other: number;
}

export interface EvolutionFrame {
  readonly generation: number;
  readonly bestSnapshotHash: string;
  readonly bestRtpPct: number;
  readonly bestHitPct: number;
  readonly bestLoss: number;
  readonly medianLoss: number;
  readonly p25Loss: number;
  readonly p75Loss: number;
  readonly worstLoss: number;
  readonly isBreakthrough: boolean;
  readonly breakthroughIndex: number;
  readonly population: readonly GeneticPopulationPoint[];
  readonly rejectedCount: number;
  readonly uniqueEvaluated: number;
  readonly totalEvaluated: number;
  readonly bestEdits: GeneticCandidateEdits;
  readonly operatorCounts: OperatorCounts;
  readonly flashedGenes: ReadonlyMap<string, "c" | "m">;
}

export interface EvolutionTimeline {
  readonly frames: readonly EvolutionFrame[];
  readonly breakthroughGenerations: readonly number[];
  readonly totalGenerations: number;
  readonly baselineRtpPct: number;
  readonly baselineHitPct: number;
  readonly baselineLoss: number;
  readonly maxLoss: number;
  readonly rtpDomain: readonly [number, number];
  readonly hitDomain: readonly [number, number];
}

export function metricsToRtpPct(metrics: FitMetrics): number {
  const scored = metrics.eligibleRounds ?? metrics.rounds;
  if (scored <= 0) return 0;
  const wagerMicros =
    metrics.wager !== undefined ? Number(BigInt(metrics.wager)) : 1_000_000;
  return (Number(BigInt(metrics.totalUnits)) / (scored * wagerMicros)) * 100;
}

export function metricsToHitPct(metrics: FitMetrics): number {
  const scored = metrics.eligibleRounds ?? metrics.rounds;
  if (scored <= 0) return 0;
  return (metrics.hits / scored) * 100;
}

function editSignatureMap(edits: GeneticCandidateEdits): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of edits.awards) {
    map.set(`aw:${a.symbolId}:${a.count}`, a.amount);
  }
  for (const c of edits.counts) {
    map.set(`rl:${c.reel}:${c.symbolId}`, String(c.count));
  }
  for (const w of edits.baseWeights) {
    map.set(`bw:${w.symbolId}`, String(w.weight));
  }
  for (const w of edits.featureWeights) {
    map.set(`wt:${w.symbolId}`, String(w.weight));
  }
  for (const s of edits.stripArrangements) {
    map.set(
      `ar:${s.reel}`,
      `${s.patch.length}:${s.patch.stops.map(([i, id]) => `${i}=${id}`).join(",")}`,
    );
  }
  for (const r of edits.ruleAwards ?? []) {
    map.set(`ra:${r.ruleId}:${r.count}`, r.amount);
  }
  for (const w of edits.gridRefillWeights ?? []) {
    map.set(`gr:${w.symbolId}`, String(w.weight));
  }
  for (const c of edits.gridCollectWeights ?? []) {
    map.set(`gc:${c.actionId}:${c.amount}`, String(c.weight));
  }
  if (edits.freeSpinsRules) {
    const fs = edits.freeSpinsRules;
    if (fs.initialSpins !== undefined)
      map.set("fs:initialSpins", String(fs.initialSpins));
    if (fs.retriggerSpins !== undefined)
      map.set("fs:retriggerSpins", String(fs.retriggerSpins));
    if (fs.initialMultiplier !== undefined)
      map.set("fs:initialMultiplier", String(fs.initialMultiplier));
    if (fs.multiplierIncrement !== undefined)
      map.set("fs:multiplierIncrement", String(fs.multiplierIncrement));
  }
  if (edits.wagerCost !== undefined) {
    map.set("wc:cost", edits.wagerCost);
  }
  if (edits.modes) {
    for (const [modeId, me] of Object.entries(edits.modes)) {
      for (const a of me.awards ?? []) {
        map.set(`m:${modeId}:aw:${a.symbolId}:${a.count}`, a.amount);
      }
      for (const c of me.counts ?? []) {
        map.set(`m:${modeId}:rl:${c.reel}:${c.symbolId}`, String(c.count));
      }
      for (const w of me.weights ?? []) {
        map.set(`m:${modeId}:wt:${w.symbolId}`, String(w.weight));
      }
      for (const s of me.stripArrangements ?? []) {
        map.set(
          `m:${modeId}:ar:${s.reel}`,
          `${s.patch.length}:${s.patch.stops.map(([i, id]) => `${i}=${id}`).join(",")}`,
        );
      }
      for (const w of me.gridRefillWeights ?? []) {
        map.set(`m:${modeId}:gr:${w.symbolId}`, String(w.weight));
      }
      for (const c of me.gridCoinWeights ?? []) {
        map.set(`m:${modeId}:gc:${c.actionId}:${c.amount}`, String(c.weight));
      }
      if (me.freeSpinsRules) {
        const fs = me.freeSpinsRules;
        if (fs.initialSpins !== undefined)
          map.set(`m:${modeId}:fs:initialSpins`, String(fs.initialSpins));
        if (fs.retriggerSpins !== undefined)
          map.set(`m:${modeId}:fs:retriggerSpins`, String(fs.retriggerSpins));
        if (fs.initialMultiplier !== undefined)
          map.set(
            `m:${modeId}:fs:initialMultiplier`,
            String(fs.initialMultiplier),
          );
        if (fs.multiplierIncrement !== undefined)
          map.set(
            `m:${modeId}:fs:multiplierIncrement`,
            String(fs.multiplierIncrement),
          );
      }
      if (me.holdSpinRules) {
        const hs = me.holdSpinRules;
        if (hs.initialSpins !== undefined)
          map.set(`m:${modeId}:hs:initialSpins`, String(hs.initialSpins));
        if (hs.fullGridBonus !== undefined)
          map.set(`m:${modeId}:hs:fullGridBonus`, hs.fullGridBonus);
        if (hs.initialMultiplier !== undefined)
          map.set(
            `m:${modeId}:hs:initialMultiplier`,
            String(hs.initialMultiplier),
          );
        if (hs.multiplierIncrement !== undefined)
          map.set(
            `m:${modeId}:hs:multiplierIncrement`,
            String(hs.multiplierIncrement),
          );
      }
    }
  }
  return map;
}

function countOperators(
  population: readonly GeneticPopulationPoint[],
): OperatorCounts {
  let elite = 0;
  let crossover = 0;
  let mutation = 0;
  let other = 0;
  for (const pt of population) {
    if (pt.origin === "elite") elite += 1;
    else if (pt.origin === "crossover") crossover += 1;
    else if (pt.origin === "mutation") mutation += 1;
    else other += 1;
  }
  return { elite, crossover, mutation, other };
}

export function buildEvolutionTimeline(
  generations: readonly GeneticGenerationSnapshot[],
  options: {
    readonly targetRtpPct: number | null;
    readonly targetHitPct: number;
    readonly baselineMetrics?: FitMetrics | null;
    readonly totalGenerations?: number;
  },
): EvolutionTimeline {
  const sorted = [...generations].sort((a, b) => a.generation - b.generation);
  const breakthroughGenerations: number[] = [];
  const frames: EvolutionFrame[] = [];
  let prevEditMap = new Map<string, string>();
  let btCounter = 0;

  const coreRtps: number[] = [];
  const coreHits: number[] = [];
  const popRtps: number[] = [];
  const popHits: number[] = [];

  if (options.targetRtpPct !== null) coreRtps.push(options.targetRtpPct);
  coreHits.push(options.targetHitPct);

  if (options.baselineMetrics) {
    coreRtps.push(metricsToRtpPct(options.baselineMetrics));
    coreHits.push(metricsToHitPct(options.baselineMetrics));
  }

  for (const snap of sorted) {
    const leaderPoint =
      snap.population.find((p) => p.snapshotHash === snap.bestSnapshotHash) ??
      snap.population[0];
    const bestRtpPct = snap.bestMetrics
      ? metricsToRtpPct(snap.bestMetrics)
      : leaderPoint
        ? leaderPoint.rtpPpm / 10_000
        : options.baselineMetrics
          ? metricsToRtpPct(options.baselineMetrics)
          : (options.targetRtpPct ?? 95);
    const bestHitPct = snap.bestMetrics
      ? metricsToHitPct(snap.bestMetrics)
      : leaderPoint
        ? leaderPoint.hitPpm / 10_000
        : options.baselineMetrics
          ? metricsToHitPct(options.baselineMetrics)
          : options.targetHitPct;

    coreRtps.push(bestRtpPct);
    coreHits.push(bestHitPct);
    for (const pt of snap.population) {
      popRtps.push(pt.rtpPpm / 10_000);
      popHits.push(pt.hitPpm / 10_000);
    }

    const editMap = editSignatureMap(snap.bestEdits);
    const flashedGenes = new Map<string, "c" | "m">();
    if (snap.generation > 0) {
      const flashKind: "c" | "m" =
        leaderPoint?.origin === "crossover" ? "c" : "m";
      for (const [key, val] of editMap) {
        if (prevEditMap.get(key) !== val) {
          flashedGenes.set(key, flashKind);
        }
      }
      for (const key of prevEditMap.keys()) {
        if (!editMap.has(key)) {
          flashedGenes.set(key, flashKind);
        }
      }
    }
    prevEditMap = editMap;

    let breakthroughIndex = -1;
    if (snap.isBreakthrough) {
      breakthroughIndex = btCounter;
      btCounter += 1;
      breakthroughGenerations.push(snap.generation);
    }

    frames.push({
      generation: snap.generation,
      bestSnapshotHash: snap.bestSnapshotHash,
      bestRtpPct,
      bestHitPct,
      bestLoss: snap.bestLossPpm / 1_000_000,
      medianLoss: snap.medianLossPpm / 1_000_000,
      p25Loss: snap.p25LossPpm / 1_000_000,
      p75Loss: snap.p75LossPpm / 1_000_000,
      worstLoss: snap.worstLossPpm / 1_000_000,
      isBreakthrough: snap.isBreakthrough,
      breakthroughIndex,
      population: snap.population,
      rejectedCount: snap.rejectedCount,
      uniqueEvaluated: snap.uniqueEvaluated,
      totalEvaluated: snap.totalEvaluated,
      bestEdits: snap.bestEdits,
      operatorCounts: countOperators(snap.population),
      flashedGenes,
    });
  }

  const firstFrame = frames[0];
  const baselineRtpPct = options.baselineMetrics
    ? metricsToRtpPct(options.baselineMetrics)
    : (firstFrame?.bestRtpPct ?? options.targetRtpPct ?? 92);
  const baselineHitPct = options.baselineMetrics
    ? metricsToHitPct(options.baselineMetrics)
    : (firstFrame?.bestHitPct ?? options.targetHitPct);
  const baselineLoss = firstFrame?.bestLoss ?? 0.4;

  const sortedP75 = frames.map((f) => f.p75Loss).sort((a, b) => a - b);
  const p90OfP75 =
    sortedP75[Math.floor(sortedP75.length * 0.9)] ?? baselineLoss;
  const maxLoss = Math.max(
    0.15,
    baselineLoss * 1.25,
    ...frames.map((f) =>
      Math.max(
        f.bestLoss * 1.35,
        Math.min(f.medianLoss, Math.max(baselineLoss * 2.2, 1.2)) * 1.15,
      ),
    ),
    Math.min(p90OfP75 * 1.15, Math.max(baselineLoss * 2.5, 1.5)),
  );

  // Robust percentile bounds for 2D Swarm axes so extreme outlier mutants
  // clamp cleanly at the plot edge instead of collapsing Target & swarm.
  const quantile = (arr: readonly number[], q: number) => {
    if (arr.length === 0) return undefined;
    const s = [...arr].sort((a, b) => a - b);
    const idx = Math.max(
      0,
      Math.min(s.length - 1, Math.floor((s.length - 1) * q)),
    );
    return s[idx];
  };
  const anchorRtp = options.targetRtpPct ?? baselineRtpPct;
  const coreMinRtp = coreRtps.length ? Math.min(...coreRtps) : anchorRtp - 4;
  const coreMaxRtp = coreRtps.length ? Math.max(...coreRtps) : anchorRtp + 4;
  const popRtpLo = quantile(popRtps, 0.1) ?? coreMinRtp;
  const popRtpHi = quantile(popRtps, 0.85) ?? coreMaxRtp;
  const minRtp = Math.min(coreMinRtp, Math.max(anchorRtp - 28, popRtpLo));
  const maxRtp = Math.max(coreMaxRtp, Math.min(anchorRtp + 32, popRtpHi));

  const coreMinHit = coreHits.length
    ? Math.min(...coreHits)
    : options.targetHitPct - 4;
  const coreMaxHit = coreHits.length
    ? Math.max(...coreHits)
    : options.targetHitPct + 4;
  const popHitLo = quantile(popHits, 0.1) ?? coreMinHit;
  const popHitHi = quantile(popHits, 0.9) ?? coreMaxHit;
  const minHit = Math.min(
    coreMinHit,
    Math.max(options.targetHitPct - 15, popHitLo),
  );
  const maxHit = Math.max(
    coreMaxHit,
    Math.min(options.targetHitPct + 15, popHitHi),
  );

  const rtpSpan = Math.max(8, maxRtp - minRtp);
  const rtpPad = Math.max(2, rtpSpan * 0.12);
  const rtpLo = Math.max(0, Math.floor((minRtp - rtpPad) / 2) * 2);
  const rtpHi = Math.ceil((maxRtp + rtpPad) / 2) * 2;

  const hitSpan = Math.max(8, maxHit - minHit);
  const hitPad = Math.max(1.5, hitSpan * 0.12);
  const hitLo = Math.max(0, Math.floor((minHit - hitPad) / 2) * 2);
  const hitHi = Math.min(100, Math.ceil((maxHit + hitPad) / 2) * 2);

  return {
    frames,
    breakthroughGenerations,
    totalGenerations:
      options.totalGenerations ??
      Math.max(0, frames[frames.length - 1]?.generation ?? 0),
    baselineRtpPct,
    baselineHitPct,
    baselineLoss,
    maxLoss,
    rtpDomain: [rtpLo, Math.max(rtpLo + 6, rtpHi)],
    hitDomain: [hitLo, Math.max(hitLo + 6, hitHi)],
  };
}

export interface InterpolatedSwarmPoint {
  readonly index: number;
  readonly snapshotHash: string;
  readonly rtpPct: number;
  readonly hitPct: number;
  readonly prevRtpPct?: number;
  readonly prevHitPct?: number;
  readonly loss: number;
  readonly editCount: number;
  readonly origin: GeneticPopulationPoint["origin"];
  readonly isLeader: boolean;
}

export function interpolateSwarmPoints(
  frame: EvolutionFrame,
  blend: number,
  reducedMotion: boolean,
): readonly InterpolatedSwarmPoint[] {
  const t = reducedMotion ? 1 : Math.max(0, Math.min(1, blend));
  const ease = 1 - (1 - t) * (1 - t);
  return frame.population.map((pt, index) => {
    const targetRtp = pt.rtpPpm / 10_000;
    const targetHit = pt.hitPpm / 10_000;
    const startRtp =
      pt.parentRtpPpm !== undefined ? pt.parentRtpPpm / 10_000 : targetRtp;
    const startHit =
      pt.parentHitPpm !== undefined ? pt.parentHitPpm / 10_000 : targetHit;
    return {
      index,
      snapshotHash: pt.snapshotHash,
      rtpPct: startRtp + (targetRtp - startRtp) * ease,
      hitPct: startHit + (targetHit - startHit) * ease,
      ...(pt.parentRtpPpm !== undefined && { prevRtpPct: startRtp }),
      ...(pt.parentHitPpm !== undefined && { prevHitPct: startHit }),
      loss: pt.lossPpm / 1_000_000,
      editCount: pt.editCount,
      origin: pt.origin,
      isLeader:
        frame.generation > 0 && pt.snapshotHash === frame.bestSnapshotHash,
    };
  });
}

export function stepDurationMs(speed: EvolutionSpeed): number {
  if (!Number.isFinite(speed)) return 0;
  return Math.max(90, Math.round(420 / speed));
}

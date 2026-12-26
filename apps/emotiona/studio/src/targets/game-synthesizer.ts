import {
  defaultDimensions,
  maxFeatureMultiplier,
} from "../round-contract/composed";
import { gridCascadeLimit } from "../round-contract/grid-effects";
import { maxCellWeight } from "../round-contract/independent";
import { awardUnits } from "../round-contract/resolution-exact";
import { activeCells } from "../round-contract/topology";
import type { WinRules } from "../round-contract/win-rules";
import { activeLines, decodeLinesDraft, tiers } from "../model/lines-draft";
import type {
  DraftFreeSpinsConfig,
  DraftHoldSpinConfig,
  LinesAward,
  LinesDraft,
  LinesSymbol,
} from "../model/lines-draft";
import type { ModeWinRules } from "../model/mode-overrides";
import {
  decodePaytable,
  multiplier,
  payKey,
  payRowIssues,
  readPayCell,
} from "../model/paytable-model";
import {
  assertReelConstraints,
  countStops,
  reelConstraints,
} from "../model/reel-constraints";
import type { ReelConstraints } from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import type { CellWeights } from "../model/reel-source";
import {
  hasArrangementLimits,
  reelWeightRows,
  regenerateReel,
} from "../model/reel-weighting";
import type { ReelWeight } from "../model/reel-weighting";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import { buildAllocationLedger } from "../model/lines-allocation";
import { mixHitRate } from "../model/live-mix";
import {
  detectVolatilityProfile,
  mixVolatilitySigma,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { chooseAwards, missingWeight, rarestFirst } from "./award-search";
import type {
  AwardChoice,
  AwardGoal,
  AwardGroup,
  PlannedPayout,
  RoundPattern,
} from "./award-search";
import { unpaidSentence } from "./unpaid-payouts";
import type { UnpaidCause } from "./unpaid-payouts";

export type SynthesisEstimateKind = "exact-base-lines" | "base-lines-estimate";

export interface NaturalMetrics {
  /** Exact linearity-of-expectation base-line RTP as a fraction (e.g. 0.96 = 96%). */
  readonly rtp: number;
  /** Natural base-line hit rate as a fraction in [0, 1]. */
  readonly hitRate: number;
  /** Natural base-line standard deviation σ in wager multiples. */
  readonly sigma: number;
  /** Whether hit rate and multi-line cross terms were enumerated exactly or deterministically sampled. */
  readonly evaluationMode: "exact" | "sampled";
  /** Number of stop combinations or sampled spins evaluated. */
  readonly sampleCount: number;
}

/** What one symbol adds to the natural figures. */
export interface SymbolWins {
  readonly symbolId: string;
  /** The share of spins this symbol paid most in. */
  readonly hitRate: number;
  /** What its lines return, as a fraction of the wager. */
  readonly rtp: number;
}

export interface WinsBySymbol extends NaturalMetrics {
  /** Their hit rates and RTPs add up to the game's. */
  readonly symbols: readonly SymbolWins[];
}

export interface TargetMetrics {
  /** Target RTP as a fraction (e.g. 0.96 = 96%), or null if unresolved. */
  readonly rtp: number | null;
  /** Target hit rate as a fraction in [0, 1]. */
  readonly hitRate: number;
  /** Exact theoretical target volatility σ, or null when remainder/unresolved probability is present. */
  readonly sigma: number | null;
  /** Canonical volatility profile ID when targets match a profile, otherwise null. */
  readonly profileId: VolatilityProfileId | null;
}

export interface PaytableDiff {
  readonly symbolId: string;
  readonly symbolName: string;
  readonly count: number;
  readonly before: string;
  readonly after: string;
}

export interface CyclicReelSymbolCountDiff {
  readonly symbolId: string;
  readonly symbolName: string;
  readonly before: number;
  readonly after: number;
}

export type ReelDiff =
  | {
      readonly kind: "cyclic";
      readonly reel: number;
      readonly length: number;
      readonly changedStops: number;
      readonly symbolCounts: readonly CyclicReelSymbolCountDiff[];
    }
  | {
      readonly kind: "independent";
      readonly symbolId: string;
      readonly symbolName: string;
      readonly before: number;
      readonly after: number;
    };

export interface SynthesisOptions {
  /** Deterministic Monte Carlo sample size when exact enumeration exceeds the threshold (default 8192). */
  readonly sampleSpins?: number;
  /** Deterministic PRNG seed (default fixed constant). */
  readonly seed?: number;
}

export interface SynthesisProposal {
  readonly candidate: LinesDraft;
  readonly changed: boolean;
  readonly beforeMetrics: NaturalMetrics;
  readonly afterMetrics: NaturalMetrics;
  readonly targetMetrics: TargetMetrics;
  readonly paytableDiffs: readonly PaytableDiff[];
  readonly reelDiffs: readonly ReelDiff[];
  readonly preservedConstraints: readonly string[];
  readonly warnings: readonly string[];
  /** The warning about planned payouts that no round can pay, if any. */
  readonly unpaid: string | null;
  /**
   * Planned payouts that no base-game round was found to pay. Only a sample may
   * have been played, so `unpaid` tells whether that is certain.
   */
  readonly missing: readonly bigint[];
  readonly estimateKind: SynthesisEstimateKind;
}

const UNITS_PER_WAGER_NUM = 1_000_000;
const MAX_U64 = (1n << 64n) - 1n;
const DEFAULT_SEED = 0x51a7_9c3d;
const DEFAULT_SAMPLE_SPINS = 8_192;
/** Enough to find a payout that comes once in ten thousand rounds. */
const LONG_SAMPLE_SPINS = 65_536;
const SEARCH_SAMPLE_SPINS = 2_048;
const MAX_EXACT_COMBINATIONS = 4_096;
/** What the service's feasibility check counts at most. */
const MAX_COUNTED_STOPS = 100_000;
/** The commonest sampled wins to fit awards to. Rarer ones only cost time. */
const MAX_SAMPLED_PATTERNS = 150;
/** How many rounds to play with one award in place, to see how it can win. */
const RUN_SPINS = 512;
/** Reels tried again, with new awards, when the best can't pay the mix. */
const MAX_ALTERNATIVE_REELS = 4;
/** An RTP error that other reels may mend, where awards alone can't. */
const COARSE_RTP_ERROR = 0.01;
/** Ten points of hit rate weigh less than one planned payout. */
const HIT_RATE_WEIGHT = 30;
/** An award shape to try beside the one the profile suggests. */
const MIDDLE_STEEPNESS = 1.35;
/** How many random starts to try for a planned payout that is still missing. */
const RANDOM_STARTS = 5;
/** The same for the reels the game came with, which are the last hope. */
const LAST_RANDOM_STARTS = 40;
/**
 * Awards times paylines. A game with more has so many sums to pay a payout with
 * that random starts don't help, and they would take long.
 */
const MAX_TIGHT_GAME = 50;
const REEL_COUNT = 5;
const VISIBLE_ROWS = 3;

function parseUnits(text: string): bigint {
  return BigInt(awardUnits([text.trim()], "exact"));
}

function unitsToNumber(value: bigint): number {
  return Number(value) / UNITS_PER_WAGER_NUM;
}

function bitLength(value: bigint): number {
  return value === 0n ? 0 : value.toString(2).length;
}

function fractionToNumber(value: AllocationFraction): number {
  const { numerator, denominator } = value;
  if (numerator === 0n) return 0;
  const shift = 60 - (bitLength(numerator) - bitLength(denominator));
  if (shift >= 0) {
    const scaled = (numerator << BigInt(shift)) / denominator;
    return Number(scaled) * 2 ** -shift;
  }
  const scaled = numerator / (denominator << BigInt(-shift));
  return Number(scaled) * 2 ** -shift;
}

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function lcmBig(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  return (a / gcdBig(a, b)) * b;
}

function floorStep(value: bigint, step: bigint): bigint {
  return (value / step) * step;
}

function ceilStep(value: bigint, step: bigint): bigint {
  if (value <= 0n) return step;
  return ((value + step - 1n) / step) * step;
}

function roundStep(value: number, step: bigint): bigint {
  if (!Number.isFinite(value) || value <= 0) return step;
  const rawUnits = BigInt(Math.max(1, Math.round(value * UNITS_PER_WAGER_NUM)));
  const snapped = ((rawUnits + step / 2n) / step) * step;
  return snapped > 0n ? snapped : step;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

export function isClassicWinRules(winRules: WinRules | undefined): boolean {
  if (winRules === undefined) return true;
  if (winRules.layout !== undefined) return false;
  if (winRules.between !== "sum") return false;
  if (winRules.wilds.length > 0 || winRules.multipliers.length > 0) {
    return false;
  }
  if (winRules.rules.length !== 1) return false;
  const rule = winRules.rules[0];
  if (!rule) return false;
  return (
    rule.kind === "line" &&
    rule.direction === "left-to-right" &&
    rule.minimum === 1 &&
    rule.within === "highest-per-path" &&
    rule.overlap === true &&
    rule.symbols.length === 0 &&
    rule.awards.length === 0
  );
}

function hasLineWinRule(winRules: WinRules | undefined): boolean {
  if (winRules === undefined) return true;
  return winRules.rules.some((rule) => rule.kind === "line");
}

function readTargetMetrics(draft: LinesDraft): TargetMetrics {
  const ledger = buildAllocationLedger(draft.targets);
  return {
    rtp: ledger.contribution ? fractionToNumber(ledger.contribution) : null,
    hitRate: fractionToNumber(mixHitRate(ledger)),
    sigma: mixVolatilitySigma(ledger),
    profileId: detectVolatilityProfile(draft.targets),
  };
}

// ---------------------------------------------------------------------------
// Fast exact + deterministic base-lines math evaluator
// ---------------------------------------------------------------------------

interface CompiledLinesModel {
  readonly symbolCount: number;
  readonly symbolIndex: ReadonlyMap<string, number>;
  readonly lineRows: readonly (readonly number[])[];
  /** Per-reel marginal probability table: reelProb[r][s]. */
  readonly reelProb: readonly Float64Array[];
  /** Winning payout in wager multiples for (symbolIndex, prefixLength 0..5). */
  readonly prefixAward: Float64Array;
  readonly independent: boolean;
  readonly strips: readonly Int32Array[];
  readonly independentSymbols: Int32Array;
  readonly independentCumulative: Float64Array;
  readonly independentTotalWeight: number;
}

function compileLinesModel(draft: LinesDraft): CompiledLinesModel {
  const symbolIndex = new Map<string, number>();
  for (const symbol of draft.symbols) {
    if (symbol.enabled && !symbolIndex.has(symbol.id)) {
      symbolIndex.set(symbol.id, symbolIndex.size);
    }
  }
  for (const strip of draft.strips) {
    for (const id of strip) {
      if (!symbolIndex.has(id)) {
        symbolIndex.set(id, symbolIndex.size);
      }
    }
  }
  const symbolCount = symbolIndex.size;
  const lines = activeLines(draft.lines);
  const lineRows = lines.map((line) => line.rows);

  // Build highest-award-per-prefix lookup matching libs/emotiona/contract/src/lines.rs.
  const awardsBySymbol: { count: number; amount: bigint }[][] = Array.from(
    { length: symbolCount },
    () => [],
  );
  for (const award of draft.awards) {
    const idx = symbolIndex.get(award.symbolId);
    if (idx === undefined) continue;
    awardsBySymbol[idx]?.push({
      count: award.count,
      amount: parseUnits(award.multiplier),
    });
  }
  const prefixAward = new Float64Array(symbolCount * 6);
  for (let s = 0; s < symbolCount; s++) {
    const entries = awardsBySymbol[s] ?? [];
    for (let prefix = 1; prefix <= REEL_COUNT; prefix++) {
      let bestAmount = 0n;
      let bestCount = 0;
      for (const entry of entries) {
        if (entry.count > prefix) continue;
        if (
          entry.amount > bestAmount ||
          (entry.amount === bestAmount && entry.count > bestCount)
        ) {
          bestAmount = entry.amount;
          bestCount = entry.count;
        }
      }
      prefixAward[s * 6 + prefix] = unitsToNumber(bestAmount);
    }
  }

  const independent = draft.source === "independent";
  const reelProb: Float64Array[] = Array.from(
    { length: REEL_COUNT },
    () => new Float64Array(symbolCount),
  );
  const strips: Int32Array[] = [];

  const independentIds: number[] = [];
  const independentWeights: number[] = [];
  let independentTotalWeight = 0;

  if (independent) {
    const rows = cellWeightRows(draft);
    for (const [id, weight] of rows) {
      const idx = symbolIndex.get(id);
      if (idx === undefined || weight <= 0) continue;
      independentIds.push(idx);
      independentTotalWeight += weight;
      independentWeights.push(independentTotalWeight);
    }
    if (independentTotalWeight > 0) {
      for (const [id, weight] of rows) {
        const idx = symbolIndex.get(id);
        if (idx === undefined || weight <= 0) continue;
        const prob = weight / independentTotalWeight;
        for (let r = 0; r < REEL_COUNT; r++) {
          const arr = reelProb[r];
          if (arr) arr[idx] = prob;
        }
      }
    }
  } else {
    for (let r = 0; r < REEL_COUNT; r++) {
      const rawStrip = draft.strips[r] ?? [];
      const encoded = new Int32Array(rawStrip.length);
      const arr = reelProb[r];
      const invLen = rawStrip.length > 0 ? 1 / rawStrip.length : 0;
      for (let i = 0; i < rawStrip.length; i++) {
        const id = rawStrip[i];
        const idx = id === undefined ? -1 : (symbolIndex.get(id) ?? -1);
        encoded[i] = idx;
        if (arr && idx >= 0) {
          arr[idx] = (arr[idx] ?? 0) + invLen;
        }
      }
      strips.push(encoded);
    }
  }

  return {
    symbolCount,
    symbolIndex,
    lineRows,
    reelProb,
    prefixAward,
    independent,
    strips,
    independentSymbols: Int32Array.from(independentIds),
    independentCumulative: Float64Array.from(independentWeights),
    independentTotalWeight,
  };
}

/** Filled in by symbol index while a model is evaluated. */
interface SymbolSplit {
  readonly hits: Float64Array;
  readonly rtp: Float64Array;
}

function computeExactLinearMoments(
  model: CompiledLinesModel,
  split?: SymbolSplit,
): {
  readonly exactRtp: number;
  readonly exactDiagSecondMoment: number;
  readonly singleLineHitProb: number;
} {
  const lineCount = model.lineRows.length;
  if (lineCount === 0 || model.symbolCount === 0) {
    return { exactRtp: 0, exactDiagSecondMoment: 0, singleLineHitProb: 0 };
  }
  let singleRtp = 0;
  let singleSecond = 0;
  let singleHit = 0;

  for (let s = 0; s < model.symbolCount; s++) {
    let cumProb = 1;
    const baseOffset = s * 6;
    for (let prefix = 1; prefix <= REEL_COUNT; prefix++) {
      const pReel = model.reelProb[prefix - 1]?.[s] ?? 0;
      cumProb *= pReel;
      if (cumProb === 0) break;
      const nextProb =
        prefix === REEL_COUNT ? 0 : (model.reelProb[prefix]?.[s] ?? 0);
      const exactPrefixProb = cumProb * (1 - nextProb);
      const pay = model.prefixAward[baseOffset + prefix] ?? 0;
      if (pay > 0) {
        singleRtp += exactPrefixProb * pay;
        singleSecond += exactPrefixProb * pay * pay;
        singleHit += exactPrefixProb;
        if (split) split.rtp[s]! += lineCount * exactPrefixProb * pay;
      }
    }
  }

  return {
    exactRtp: lineCount * singleRtp,
    exactDiagSecondMoment: lineCount * singleSecond,
    singleLineHitProb: singleHit,
  };
}

function evaluateGridLines(
  grid: Int32Array,
  lineRows: readonly (readonly number[])[],
  prefixAward: Float64Array,
): { readonly total: number; readonly sumLineSq: number } {
  let total = 0;
  let sumLineSq = 0;
  for (let l = 0; l < lineRows.length; l++) {
    const rows = lineRows[l];
    if (!rows) continue;
    const r0 = rows[0] ?? 0;
    const firstSymbol = grid[r0] ?? -1;
    if (firstSymbol < 0) continue;
    let prefix = 1;
    for (let reel = 1; reel < REEL_COUNT; reel++) {
      const row = rows[reel] ?? 0;
      if (grid[reel * VISIBLE_ROWS + row] === firstSymbol) {
        prefix++;
      } else {
        break;
      }
    }
    const pay = prefixAward[firstSymbol * 6 + prefix] ?? 0;
    if (pay > 0) {
      total += pay;
      sumLineSq += pay * pay;
    }
  }
  return { total, sumLineSq };
}

/** How many stop combinations the reel strips have, or null without strips. */
function stopCombinations(model: CompiledLinesModel): number | null {
  if (model.independent || model.strips.length !== REEL_COUNT) return null;
  const combinations = model.strips.reduce(
    (product, strip) => product * strip.length,
    1,
  );
  return combinations > 0 ? combinations : null;
}

/** Shows the grid of every stop combination once. */
function visitStops(
  model: CompiledLinesModel,
  combinations: number,
  visit: (grid: Int32Array) => void,
): void {
  const grid = new Int32Array(REEL_COUNT * VISIBLE_ROWS);
  const stops = new Int32Array(REEL_COUNT);
  for (let combo = 0; combo < combinations; combo++) {
    for (let r = 0; r < REEL_COUNT; r++) {
      const strip = model.strips[r]!;
      const len = strip.length;
      const stop = stops[r] ?? 0;
      const base = r * VISIBLE_ROWS;
      grid[base] = strip[stop % len] ?? -1;
      grid[base + 1] = strip[(stop + 1) % len] ?? -1;
      grid[base + 2] = strip[(stop + 2) % len] ?? -1;
    }
    visit(grid);
    for (let r = REEL_COUNT - 1; r >= 0; r--) {
      const next = (stops[r] ?? 0) + 1;
      if (next < (model.strips[r]?.length ?? 0)) {
        stops[r] = next;
        break;
      }
      stops[r] = 0;
    }
  }
}

/** Shows the grids of a deterministic sample and returns how many there were. */
function visitSpins(
  model: CompiledLinesModel,
  sampleSpins: number,
  seed: number,
  visit: (grid: Int32Array) => void,
): number {
  const grid = new Int32Array(REEL_COUNT * VISIBLE_ROWS);
  const spins = Math.max(64, Math.floor(sampleSpins));
  const rng = createMulberry32(seed);

  if (model.independent) {
    const syms = model.independentSymbols;
    const cum = model.independentCumulative;
    const totalW = model.independentTotalWeight;
    const symLen = syms.length;
    if (totalW <= 0 || symLen === 0) return 0;
    for (let spin = 0; spin < spins; spin++) {
      for (let cell = 0; cell < REEL_COUNT * VISIBLE_ROWS; cell++) {
        const u = rng() * totalW;
        let chosen = syms[symLen - 1] ?? 0;
        for (let i = 0; i < symLen; i++) {
          if (u < (cum[i] ?? totalW)) {
            chosen = syms[i] ?? 0;
            break;
          }
        }
        grid[cell] = chosen;
      }
      visit(grid);
    }
    return spins;
  }

  for (let spin = 0; spin < spins; spin++) {
    for (let r = 0; r < REEL_COUNT; r++) {
      const strip = model.strips[r];
      if (!strip || strip.length === 0) continue;
      const len = strip.length;
      const stop = Math.floor(rng() * len);
      const base = r * VISIBLE_ROWS;
      grid[base] = strip[stop] ?? -1;
      grid[base + 1] = strip[(stop + 1) % len] ?? -1;
      grid[base + 2] = strip[(stop + 2) % len] ?? -1;
    }
    visit(grid);
  }
  return spins;
}

/**
 * Shows random grids that all have a symbol's run of this length on a line, for
 * wins too rare for a sample to hold. It shows none if there can't be one.
 */
function visitRuns(
  model: CompiledLinesModel,
  symbol: number,
  length: number,
  seed: number,
  visit: (grid: Int32Array) => void,
): void {
  const reels = model.reelProb.slice(0, length);
  if (reels.some((shares) => !shares[symbol])) return;
  const places = model.strips.map((strip) =>
    [...strip.keys()].filter((stop) => strip[stop] === symbol),
  );
  const random = createMulberry32(seed);
  const pick = <T>(from: readonly T[]) =>
    from[Math.floor(random() * from.length)];
  visitSpins(model, RUN_SPINS, seed, (grid) => {
    const rows = pick(model.lineRows) ?? [];
    for (let reel = 0; reel < length; reel++) {
      const row = rows[reel] ?? 0;
      const strip = model.strips[reel];
      if (!strip) {
        grid[reel * VISIBLE_ROWS + row] = symbol;
        continue;
      }
      const first = (pick(places[reel] ?? []) ?? 0) - row + strip.length * 2;
      for (let shown = 0; shown < VISIBLE_ROWS; shown++)
        grid[reel * VISIBLE_ROWS + shown] =
          strip[(first + shown) % strip.length] ?? -1;
    }
    visit(grid);
  });
}

/**
 * Counts a winning grid for the symbol whose lines paid most in all. On a tie
 * it is the one with the lowest index, which the game lists first.
 */
function countTopSymbol(
  grid: Int32Array,
  model: CompiledLinesModel,
  hits: Float64Array,
) {
  const paid = new Float64Array(model.symbolCount);
  for (const line of model.lineRows) {
    const { total } = evaluateGridLines(grid, [line], model.prefixAward);
    if (total > 0) paid[grid[line[0] ?? 0]!]! += total;
  }
  // Whole award units, so rounding never settles a tie.
  const units = paid.map((amount) => Math.round(amount * UNITS_PER_WAGER_NUM));
  hits[units.indexOf(Math.max(...units))]! += 1;
}

function evaluateCompiledModel(
  model: CompiledLinesModel,
  sampleSpins: number,
  seed: number,
  split?: SymbolSplit,
): NaturalMetrics {
  const { exactRtp, exactDiagSecondMoment } = computeExactLinearMoments(
    model,
    split,
  );
  if (model.lineRows.length === 0) {
    return {
      rtp: 0,
      hitRate: 0,
      sigma: 0,
      evaluationMode: "exact",
      sampleCount: 0,
    };
  }

  let hits = 0;
  // Use exact full enumeration for small cyclic spaces (e.g. pocketLines: 4^5 = 1,024).
  const combinations = stopCombinations(model);
  if (combinations !== null && combinations <= MAX_EXACT_COMBINATIONS) {
    let sumX = 0;
    let sumX2 = 0;
    visitStops(model, combinations, (grid) => {
      const { total } = evaluateGridLines(
        grid,
        model.lineRows,
        model.prefixAward,
      );
      if (total > 0) {
        hits++;
        if (split) countTopSymbol(grid, model, split.hits);
        sumX += total;
        sumX2 += total * total;
      }
    });
    const mean = sumX / combinations;
    const variance = Math.max(0, sumX2 / combinations - mean * mean);
    return {
      rtp: exactRtp,
      hitRate: hits / combinations,
      sigma: Math.sqrt(variance),
      evaluationMode: "exact",
      sampleCount: combinations,
    };
  }

  // Fast deterministic Monte Carlo simulation with exact diagonal second-moment
  // control variate so rare 5-of-a-kind tail variance is captured accurately.
  let sumCross = 0;
  const spins = visitSpins(model, sampleSpins, seed, (grid) => {
    const { total, sumLineSq } = evaluateGridLines(
      grid,
      model.lineRows,
      model.prefixAward,
    );
    if (total > 0) {
      hits++;
      if (split) countTopSymbol(grid, model, split.hits);
      sumCross += total * total - sumLineSq;
    }
  });
  if (spins === 0) {
    return {
      rtp: 0,
      hitRate: 0,
      sigma: 0,
      evaluationMode: "sampled",
      sampleCount: 0,
    };
  }

  const meanCross = sumCross / spins;
  const variance = Math.max(
    0,
    exactDiagSecondMoment + meanCross - exactRtp * exactRtp,
  );
  return {
    rtp: exactRtp,
    hitRate: hits / spins,
    sigma: Math.sqrt(variance),
    evaluationMode: "sampled",
    sampleCount: spins,
  };
}

/**
 * Evaluates exact linearity-of-expectation base-line RTP alongside exact or
 * deterministic sampled multi-line hit rate and volatility σ.
 */
export function evaluateNaturalBaseLines(
  draft: LinesDraft,
  options?: SynthesisOptions,
): NaturalMetrics {
  const sampleSpins = options?.sampleSpins ?? DEFAULT_SAMPLE_SPINS;
  const seed = options?.seed ?? DEFAULT_SEED;
  return evaluateCompiledModel(compileLinesModel(draft), sampleSpins, seed);
}

/**
 * The same figures from the same spins, split by symbol. A winning spin counts
 * once, for the symbol whose lines paid most in all. When symbols tie, it counts
 * for the one the game lists first.
 */
export function evaluateWinsBySymbol(draft: LinesDraft): WinsBySymbol {
  const model = compileLinesModel(draft);
  const split = {
    hits: new Float64Array(model.symbolCount),
    rtp: new Float64Array(model.symbolCount),
  };
  const metrics = evaluateCompiledModel(
    model,
    DEFAULT_SAMPLE_SPINS,
    DEFAULT_SEED,
    split,
  );
  const spins = Math.max(1, metrics.sampleCount);
  return {
    ...metrics,
    symbols: [...model.symbolIndex].map(([symbolId, index]) => ({
      symbolId,
      hitRate: (split.hits[index] ?? 0) / spins,
      rtp: split.rtp[index] ?? 0,
    })),
  };
}

// ---------------------------------------------------------------------------
// Volatility index and multiplier-safe u64 ceiling
// ---------------------------------------------------------------------------

function inferVolatilityIndex(target: TargetMetrics): number {
  if (target.profileId === "low") return 0.0;
  if (target.profileId === "medium") return 0.35;
  if (target.profileId === "high") return 0.7;
  if (target.profileId === "extreme") return 1.0;

  const vHit = clampNumber((0.44 - target.hitRate) / (0.44 - 0.16), 0, 1);
  if (target.sigma === null) return vHit;
  const vSigma = clampNumber(
    (Math.log(Math.max(1, target.sigma)) - Math.log(2.2)) /
      (Math.log(14) - Math.log(2.2)),
    0,
    1,
  );
  return 0.5 * vHit + 0.5 * vSigma;
}

function featureMaxRoundMultiplier(
  feature: DraftFreeSpinsConfig | DraftHoldSpinConfig,
  cascadeLimit: number,
): bigint {
  const stepOn = feature.stepOn ?? "spin";
  const resetPerSpin =
    stepOn === "cascade" ? Boolean(feature.resetPerSpin) : false;
  return BigInt(
    maxFeatureMultiplier(
      {
        initial: feature.initialMultiplier,
        increment: feature.multiplierIncrement,
        stepOn,
        resetPerSpin,
        multiplyCoins: Boolean(feature.multiplyCoins),
      },
      cascadeLimit,
    ),
  );
}

function winRulesScaleForCount(
  winRules: WinRules | ModeWinRules,
  count: number,
  cells: number,
): bigint {
  const gridFactor = BigInt(
    Math.max(
      1,
      ...winRules.multipliers
        .filter(({ scope }) => scope === "grid")
        .map(({ factor }) => factor),
    ),
  );
  const matchFactor = BigInt(
    Math.max(1, ...winRules.multipliers.map(({ factor }) => factor)),
  );
  const c = BigInt(count);
  const rest = BigInt(Math.max(0, cells - count));
  if (winRules.stack === "highest") return matchFactor;
  if (winRules.stack === "product") {
    return matchFactor ** c * gridFactor ** rest;
  }
  return 1n + c * (matchFactor - 1n) + rest * (gridFactor - 1n);
}

/**
 * Computes the strict u64-safe upper bound (in award units) for a base paytable
 * cell across base mode and all child feature/override modes that inherit the
 * base paytable, preventing readWinRules / readWinRulesV8 u64 overflow.
 */
function multiplierSafeCeiling(
  draft: LinesDraft,
  symbolId: string,
  count: number,
): bigint {
  const activeLineCount = BigInt(Math.max(1, activeLines(draft.lines).length));
  let ceiling = MAX_U64 / activeLineCount;

  const layout = draft.winRules?.layout;
  const cells = layout
    ? activeCells(layout).length
    : defaultDimensions.reels * defaultDimensions.rows;

  const contexts: {
    readonly winRules: WinRules | ModeWinRules;
    readonly roundMultiplier: bigint;
  }[] = [];

  if (draft.winRules) {
    contexts.push({ winRules: draft.winRules, roundMultiplier: 1n });
  }

  const childModeIds = new Set<string>(Object.keys(draft.modeOverrides ?? {}));
  if (draft.freeSpins) childModeIds.add(draft.freeSpins.modeId);
  if (draft.holdSpin) childModeIds.add(draft.holdSpin.modeId);

  for (const modeId of childModeIds) {
    const ov = draft.modeOverrides?.[modeId];
    // Child modes with their own paytable override do not validate base awards.
    if (ov?.paytable !== undefined) continue;
    const effectiveWinRules = ov?.winRules ?? draft.winRules;
    if (!effectiveWinRules) continue;

    const effectiveGridEffects =
      ov?.gridEffects === undefined ? draft.gridEffects : ov.gridEffects;
    const cascadeLimit = effectiveGridEffects
      ? gridCascadeLimit(effectiveGridEffects)
      : 0;

    let roundMultiplier = 1n;
    if (draft.freeSpins?.modeId === modeId) {
      roundMultiplier = featureMaxRoundMultiplier(
        draft.freeSpins,
        cascadeLimit,
      );
    } else if (draft.holdSpin?.modeId === modeId) {
      roundMultiplier = featureMaxRoundMultiplier(draft.holdSpin, cascadeLimit);
    }

    contexts.push({ winRules: effectiveWinRules, roundMultiplier });
  }

  for (const { winRules, roundMultiplier } of contexts) {
    const matchesAnyLineRule = winRules.rules.some(
      (rule) =>
        rule.kind === "line" &&
        count >= rule.minimum &&
        (rule.symbols.length === 0 || rule.symbols.includes(symbolId)),
    );
    if (!matchesAnyLineRule) continue;

    const scale = winRulesScaleForCount(winRules, count, cells);
    if (scale <= 0n || roundMultiplier <= 0n) continue;
    const maxForContext = MAX_U64 / roundMultiplier / scale;
    ceiling = minBig(ceiling, maxForContext);
  }

  return ceiling;
}

// ---------------------------------------------------------------------------
// Constraint-respecting reel / weight synthesis
// ---------------------------------------------------------------------------

interface WeightProfileSpec {
  readonly alpha: number;
  readonly headBoost: number;
  readonly secondBoost: number;
}

const WEIGHT_SHAPE_GRID: readonly WeightProfileSpec[] = [
  { alpha: 0.0, headBoost: 1.0, secondBoost: 1.0 },
  { alpha: 0.45, headBoost: 1.0, secondBoost: 1.0 },
  { alpha: 0.9, headBoost: 1.0, secondBoost: 1.0 },
  { alpha: 1.35, headBoost: 1.15, secondBoost: 1.0 },
  { alpha: 1.75, headBoost: 1.45, secondBoost: 1.1 },
  { alpha: 2.1, headBoost: 1.9, secondBoost: 1.15 },
  { alpha: 2.4, headBoost: 2.6, secondBoost: 1.2 },
  { alpha: 2.7, headBoost: 3.6, secondBoost: 1.25 },
  { alpha: 3.1, headBoost: 5.0, secondBoost: 1.3 },
  { alpha: 3.6, headBoost: 7.5, secondBoost: 1.35 },
];

function rankEnabledSymbols(draft: LinesDraft): readonly LinesSymbol[] {
  const enabled = draft.symbols.filter((s) => s.enabled);
  const avgPay = new Map<string, number>();
  for (const sym of enabled) {
    const pays = draft.awards
      .filter((a) => a.symbolId === sym.id)
      .map((a) => unitsToNumber(parseUnits(a.multiplier)));
    const mean =
      pays.length > 0 ? pays.reduce((sum, v) => sum + v, 0) / pays.length : 0;
    avgPay.set(sym.id, mean);
  }
  const originalOrder = new Map(enabled.map((s, idx) => [s.id, idx]));
  return [...enabled].sort((a, b) => {
    const tierDiff = tiers.indexOf(a.tier) - tiers.indexOf(b.tier);
    if (tierDiff !== 0) return tierDiff;
    const payDiff = (avgPay.get(a.id) ?? 0) - (avgPay.get(b.id) ?? 0);
    if (payDiff !== 0) return payDiff;
    return (originalOrder.get(a.id) ?? 0) - (originalOrder.get(b.id) ?? 0);
  });
}

function synthesizeWeightVector(
  rankedSymbols: readonly LinesSymbol[],
  spec: WeightProfileSpec,
  currentWeights: ReadonlyMap<string, number>,
  triggerIds: ReadonlySet<string>,
): Map<string, number> {
  const count = rankedSymbols.length;
  const raw = new Map<string, number>();

  for (let i = 0; i < count; i++) {
    const sym = rankedSymbols[i]!;
    const u = count <= 1 ? 0 : i / (count - 1);
    let w = Math.exp(-spec.alpha * u);
    if (i === 0) w *= spec.headBoost;
    else if (i === 1) w *= spec.secondBoost;
    if (triggerIds.has(sym.id)) {
      const curr = currentWeights.get(sym.id) ?? sym.weight.value;
      const totalCurr = Math.max(
        1,
        Array.from(currentWeights.values()).reduce((sum, v) => sum + v, 0),
      );
      const currShare = curr / totalCurr;
      // Keep feature trigger symbols moderate and close to their authored rarity.
      w = Math.min(w, Math.max(0.15, currShare * 2.5));
    }
    raw.set(sym.id, w);
  }
  return withWeightPolicies(rankedSymbols, raw, currentWeights);
}

/** Scales a weight for each symbol to the allowed range, within its policy. */
function withWeightPolicies(
  rankedSymbols: readonly LinesSymbol[],
  raw: ReadonlyMap<string, number>,
  currentWeights: ReadonlyMap<string, number>,
): Map<string, number> {
  const maxRaw = Math.max(0, ...raw.values());
  const result = new Map<string, number>();
  const scale = maxRaw > 0 ? maxCellWeight / maxRaw : 1;

  for (const sym of rankedSymbols) {
    const current = currentWeights.get(sym.id) ?? sym.weight.value;
    if (sym.weight.policy === "Locked") {
      result.set(sym.id, current);
      continue;
    }
    let candidate = Math.round((raw.get(sym.id) ?? 1) * scale);
    candidate = clampNumber(candidate, 1, maxCellWeight);
    if (sym.weight.policy === "Preferred") {
      candidate = Math.round(0.45 * candidate + 0.55 * sym.weight.value);
      candidate = clampNumber(candidate, 1, maxCellWeight);
    } else if (sym.weight.policy === "Bounded") {
      candidate = clampNumber(candidate, sym.weight.min, sym.weight.max);
    }
    result.set(sym.id, candidate);
  }
  return result;
}

/**
 * Weights that give the first symbol a part of the reel and share the rest
 * among the next few. One payline needs one common symbol to hit often enough
 * and several more to pay many different amounts.
 */
function concentratedWeightVectors(
  rankedSymbols: readonly LinesSymbol[],
  currentWeights: ReadonlyMap<string, number>,
  triggerIds: ReadonlySet<string>,
): Map<string, number>[] {
  const total = [...currentWeights.values()].reduce((sum, v) => sum + v, 0);
  const vectors: Map<string, number>[] = [];
  for (let kept = 2; kept <= rankedSymbols.length; kept++)
    for (let tenths = 2; tenths <= 11 - kept; tenths++)
      vectors.push(
        withWeightPolicies(
          rankedSymbols,
          new Map(
            rankedSymbols.map(({ id }, index) => [
              id,
              triggerIds.has(id)
                ? ((currentWeights.get(id) ?? 0) / Math.max(1, total)) * 10
                : index === 0
                  ? tenths
                  : index < kept
                    ? (10 - tenths) / (kept - 1)
                    : 0,
            ]),
          ),
          currentWeights,
        ),
      );
  return vectors;
}

function buildTempConstraintsWithLockedSymbols(
  draft: LinesDraft,
  reel: number,
  lockedSymbols: readonly LinesSymbol[],
): readonly ReelConstraints[] {
  const strip = draft.strips[reel] ?? [];
  const existing = reelConstraints(draft, reel);
  const existingIds = new Set(existing.counts.map((c) => c.symbolId));
  const extraLocks = lockedSymbols
    .filter((s) => !existingIds.has(s.id))
    .map((s) => ({ symbolId: s.id, count: countStops(strip, s.id) }));

  if (extraLocks.length === 0) {
    return draft.reelConstraints ?? [];
  }

  const merged: ReelConstraints = {
    ...existing,
    counts: [...existing.counts, ...extraLocks],
  };
  return [
    ...(draft.reelConstraints ?? []).filter((entry) => entry.reel !== reel),
    merged,
  ];
}

function tryApplyWeightsToCyclicDraft(
  draft: LinesDraft,
  perReelWeights: readonly ReadonlyMap<string, number>[],
  lockedSymbols: readonly LinesSymbol[],
): {
  readonly draft: LinesDraft;
  readonly failedReels: readonly number[];
  readonly untouchedReels: readonly number[];
} {
  let working: LinesDraft = draft;
  const failedReels: number[] = [];
  const untouchedReels: number[] = [];

  for (let reel = 0; reel < draft.strips.length; reel++) {
    const originalStrip = draft.strips[reel] ?? [];
    const lockedOnReel = new Set(
      draft.lockedStops
        ?.filter((lock) => lock.reel === reel)
        .map((lock) => lock.stop) ?? [],
    );

    if (lockedOnReel.size >= originalStrip.length) {
      untouchedReels.push(reel);
      continue;
    }

    const existingConstraints = reelConstraints(draft, reel);
    const fixedIds = new Set(existingConstraints.counts.map((c) => c.symbolId));
    for (const sym of lockedSymbols) fixedIds.add(sym.id);
    const enabledCount = draft.symbols.filter((s) => s.enabled).length;
    if (fixedIds.size >= enabledCount) {
      untouchedReels.push(reel);
      continue;
    }

    const weights = perReelWeights[reel] ?? perReelWeights[0];
    if (!weights) continue;

    const existingRows = reelWeightRows(draft, reel);
    const nextRows: ReelWeight[] = existingRows.map((row) => {
      const sym = draft.symbols.find((s) => s.id === row.symbolId);
      const nextWeight =
        sym?.weight.policy === "Locked"
          ? row.weight
          : (weights.get(row.symbolId) ?? row.weight);
      return {
        ...row,
        weight: clampNumber(Math.round(nextWeight), 0, maxCellWeight),
      };
    });

    const tempConstraints = buildTempConstraintsWithLockedSymbols(
      working,
      reel,
      lockedSymbols,
    );
    const tempDraft: LinesDraft =
      tempConstraints.length > 0
        ? { ...working, reelConstraints: tempConstraints }
        : working;

    try {
      const regenerated = regenerateReel(tempDraft, reel, nextRows);
      const newStrip = regenerated.strips[reel] ?? [];
      const stripChanged =
        newStrip.length !== originalStrip.length ||
        newStrip.some((id, idx) => id !== originalStrip[idx]);

      // Restore original reelConstraints immediately so no synthetic lock ever persists.
      const restored: LinesDraft =
        draft.reelConstraints === undefined
          ? (() => {
              const copy = { ...regenerated };
              delete (copy as { reelConstraints?: readonly ReelConstraints[] })
                .reelConstraints;
              return copy;
            })()
          : { ...regenerated, reelConstraints: draft.reelConstraints };

      if (stripChanged) {
        working = restored;
      }
    } catch {
      failedReels.push(reel);
    }
  }

  return { draft: working, failedReels, untouchedReels };
}

function scoreReelCandidate(
  draft: LinesDraft,
  target: TargetMetrics,
  volatilityIndex: number,
  rankedSymbols: readonly LinesSymbol[],
  seed: number,
): {
  readonly hitRate: number;
  readonly score: number;
} {
  const metrics = evaluateCompiledModel(
    compileLinesModel(draft),
    SEARCH_SAMPLE_SPINS,
    seed,
  );
  const hitError = Math.abs(metrics.hitRate - target.hitRate);

  // Secondary volatility alignment: prefer rarer top-tier symbols for high/extreme
  // profiles and higher low-tier concentration for low volatility when hit rates tie.
  const model = compileLinesModel(draft);
  const topSym = rankedSymbols[rankedSymbols.length - 1];
  const topIdx = topSym ? model.symbolIndex.get(topSym.id) : undefined;
  let avgTopProb = 0;
  if (topIdx !== undefined) {
    for (let r = 0; r < REEL_COUNT; r++) {
      avgTopProb += model.reelProb[r]?.[topIdx] ?? 0;
    }
    avgTopProb /= REEL_COUNT;
  }
  const desiredTopProb = 0.14 - 0.08 * volatilityIndex;
  const volPenalty = Math.abs(avgTopProb - desiredTopProb) * 0.12;

  return {
    hitRate: metrics.hitRate,
    score: hitError + volPenalty,
  };
}

interface ReelSynthesis {
  /** The reels whose hit rate fits the target best. */
  readonly draft: LinesDraft;
  /** Other reels to try when those can't pay the mix, nearest fit first. */
  readonly alternatives: () => readonly LinesDraft[];
}

/** How many awards the reels can win, which bounds what a round can pay. */
function winnableAwards(draft: LinesDraft): number {
  const model = compileLinesModel(draft);
  return draft.awards.filter(({ symbolId, count }) => {
    const symbol = model.symbolIndex.get(symbolId);
    return (
      symbol !== undefined &&
      model.reelProb.slice(0, count).every((reel) => (reel[symbol] ?? 0) > 0)
    );
  }).length;
}

/** The other reels, by how far they are from paying the planned payouts. */
function orderAlternatives(
  candidates: readonly { readonly draft: LinesDraft; readonly score: number }[],
  best: LinesDraft,
): readonly LinesDraft[] {
  const planned = plannedPayouts(best).length;
  const same = new Set([JSON.stringify([best.strips, best.cellWeights])]);
  return candidates
    .filter(({ draft }) => {
      const key = JSON.stringify([draft.strips, draft.cellWeights]);
      return !same.has(key) && same.add(key);
    })
    .map(({ draft, score }) => ({
      draft,
      cost: score + Math.max(0, planned - winnableAwards(draft)),
    }))
    .sort((a, b) => a.cost - b.cost)
    .slice(0, MAX_ALTERNATIVE_REELS)
    .map(({ draft }) => draft);
}

function synthesizeReelsOrWeights(
  draft: LinesDraft,
  target: TargetMetrics,
  volatilityIndex: number,
  seed: number,
  preservedConstraints: string[],
  warnings: string[],
): ReelSynthesis {
  const rankedSymbols = rankEnabledSymbols(draft);
  const triggerIds = new Set<string>();
  if (draft.freeSpins) triggerIds.add(draft.freeSpins.symbolId);
  if (draft.holdSpin) triggerIds.add(draft.holdSpin.symbolId);

  const lockedSymbols = rankedSymbols.filter(
    (s) => s.weight.policy === "Locked",
  );
  const boundedSymbols = rankedSymbols.filter(
    (s) => s.weight.policy === "Bounded",
  );
  const preferredSymbols = rankedSymbols.filter(
    (s) => s.weight.policy === "Preferred",
  );

  for (const sym of lockedSymbols) {
    preservedConstraints.push(
      draft.source === "independent"
        ? `Locked symbol weight: ${sym.name} (kept independent weight)`
        : `Locked symbol weight: ${sym.name} (kept exact per-reel stop counts)`,
    );
  }
  for (const sym of boundedSymbols) {
    preservedConstraints.push(
      `Bounded symbol weight: ${sym.name} (${sym.weight.min}–${sym.weight.max})`,
    );
  }
  for (const sym of preferredSymbols) {
    preservedConstraints.push(
      `Preferred symbol weight: ${sym.name} (target ${sym.weight.value})`,
    );
  }

  if (draft.source === "independent") {
    const currentRows = cellWeightRows(draft);
    const currentMap = new Map(currentRows);
    const allLocked = rankedSymbols.every((s) => s.weight.policy === "Locked");
    if (allLocked) {
      warnings.push(
        "All enabled symbols have locked weights; independent cell weights were left unchanged.",
      );
      return { draft, alternatives: () => [] };
    }

    let bestDraft = draft;
    let bestScore = scoreReelCandidate(
      draft,
      target,
      volatilityIndex,
      rankedSymbols,
      seed,
    ).score;

    const evaluate = (weights: ReadonlyMap<string, number>) => {
      const nextCellWeights: CellWeights = draft.symbols
        .filter((s) => s.enabled)
        .map((s) => [s.id, weights.get(s.id) ?? currentMap.get(s.id) ?? 1]);
      if (!nextCellWeights.some(([, w]) => w > 0)) return [];

      const candidate: LinesDraft = {
        ...draft,
        cellWeights: nextCellWeights,
      };
      const { score } = scoreReelCandidate(
        candidate,
        target,
        volatilityIndex,
        rankedSymbols,
        seed,
      );
      return [{ draft: candidate, score }];
    };
    const evaluated = WEIGHT_SHAPE_GRID.flatMap((spec) =>
      evaluate(
        synthesizeWeightVector(rankedSymbols, spec, currentMap, triggerIds),
      ),
    );
    for (const candidate of evaluated) {
      if (candidate.score + 1e-6 < bestScore) {
        bestScore = candidate.score;
        bestDraft = candidate.draft;
      }
    }
    return {
      draft: bestDraft,
      alternatives: () =>
        orderAlternatives(
          [
            ...evaluated,
            ...concentratedWeightVectors(
              rankedSymbols,
              currentMap,
              triggerIds,
            ).flatMap(evaluate),
          ],
          bestDraft,
        ),
    };
  }

  // Cyclic strips synthesis
  if (draft.lockedStops && draft.lockedStops.length > 0) {
    preservedConstraints.push(
      `Locked reel stops: ${draft.lockedStops.length} position${draft.lockedStops.length === 1 ? "" : "s"} preserved`,
    );
  }
  for (const constraint of draft.reelConstraints ?? []) {
    const parts: string[] = [];
    if (constraint.fixed !== undefined) {
      parts.push(`fixed ${constraint.fixed} stops`);
    } else if (constraint.min !== undefined || constraint.max !== undefined) {
      parts.push(`length ${constraint.min ?? 1}–${constraint.max ?? 4096}`);
    }
    if (constraint.counts.length > 0) {
      parts.push(`${constraint.counts.length} count lock(s)`);
    }
    if (parts.length > 0) {
      preservedConstraints.push(
        `Reel ${constraint.reel + 1} constraints: ${parts.join(", ")}`,
      );
    }
  }
  for (let reel = 0; reel < draft.strips.length; reel++) {
    const rows = reelWeightRows(draft, reel);
    if (rows.some(hasArrangementLimits)) {
      preservedConstraints.push(
        `Reel ${reel + 1} arrangement limits preserved (separation/stack/visible)`,
      );
    }
  }

  const currentAverageWeights = new Map<string, number>();
  for (const sym of rankedSymbols) {
    const avg =
      draft.strips.reduce(
        (sum, strip) =>
          sum +
          (strip.length > 0
            ? (countStops(strip, sym.id) / strip.length) * maxCellWeight
            : sym.weight.value),
        0,
      ) / Math.max(1, draft.strips.length);
    currentAverageWeights.set(sym.id, Math.max(1, Math.round(avg)));
  }

  interface EvaluatedCyclicCandidate {
    readonly draft: LinesDraft;
    readonly weights: ReadonlyMap<string, number>;
    readonly hitRate: number;
    readonly score: number;
    readonly failedReels: readonly number[];
    readonly untouchedReels: readonly number[];
  }

  const baselineEval = scoreReelCandidate(
    draft,
    target,
    volatilityIndex,
    rankedSymbols,
    seed,
  );
  let best: EvaluatedCyclicCandidate = {
    draft,
    weights: currentAverageWeights,
    hitRate: baselineEval.hitRate,
    score: baselineEval.score,
    failedReels: [],
    untouchedReels: [],
  };

  const allEvaluated: EvaluatedCyclicCandidate[] = [best];

  const evaluate = (
    weights: ReadonlyMap<string, number>,
  ): EvaluatedCyclicCandidate => {
    const applied = tryApplyWeightsToCyclicDraft(
      draft,
      Array.from({ length: REEL_COUNT }, () => weights),
      lockedSymbols,
    );
    const evaluated = scoreReelCandidate(
      applied.draft,
      target,
      volatilityIndex,
      rankedSymbols,
      seed,
    );
    return {
      draft: applied.draft,
      weights,
      hitRate: evaluated.hitRate,
      score: evaluated.score,
      failedReels: applied.failedReels,
      untouchedReels: applied.untouchedReels,
    };
  };

  for (const spec of WEIGHT_SHAPE_GRID) {
    const entry = evaluate(
      synthesizeWeightVector(
        rankedSymbols,
        spec,
        currentAverageWeights,
        triggerIds,
      ),
    );
    allEvaluated.push(entry);
    if (entry.score + 1e-6 < best.score) {
      best = entry;
    }
  }

  // When short cyclic strips quantize hit rate coarsely, interpolate between the
  // closest below-target and above-target profiles across reels 0..4.
  if (Math.abs(best.hitRate - target.hitRate) > 0.02) {
    const below = allEvaluated
      .filter((c) => c.hitRate <= target.hitRate)
      .sort((a, b) => b.hitRate - a.hitRate)[0];
    const above = allEvaluated
      .filter((c) => c.hitRate >= target.hitRate)
      .sort((a, b) => a.hitRate - b.hitRate)[0];

    if (below && above && below !== above) {
      for (let split = 1; split < REEL_COUNT; split++) {
        const mixedWeights = Array.from({ length: REEL_COUNT }, (_, reel) =>
          reel < split ? above.weights : below.weights,
        );
        const applied = tryApplyWeightsToCyclicDraft(
          draft,
          mixedWeights,
          lockedSymbols,
        );
        const evaluated = scoreReelCandidate(
          applied.draft,
          target,
          volatilityIndex,
          rankedSymbols,
          seed,
        );
        if (evaluated.score + 1e-6 < best.score) {
          best = {
            draft: applied.draft,
            weights: above.weights,
            hitRate: evaluated.hitRate,
            score: evaluated.score,
            failedReels: applied.failedReels,
            untouchedReels: applied.untouchedReels,
          };
        }
      }
    }
  }

  const triedCandidates = allEvaluated.slice(1);
  const allReelsLocked =
    best.untouchedReels.length === draft.strips.length ||
    (triedCandidates.length > 0 &&
      triedCandidates.every(
        (candidate) => candidate.untouchedReels.length === draft.strips.length,
      ));
  const reportedFailedReels =
    best.failedReels.length > 0
      ? best.failedReels
      : best.draft === draft &&
          triedCandidates.length > 0 &&
          triedCandidates.every((candidate) => candidate.failedReels.length > 0)
        ? triedCandidates[0]!.failedReels
        : [];

  if (reportedFailedReels.length > 0) {
    const labels = reportedFailedReels.map((r) => `Reel ${r + 1}`).join(", ");
    warnings.push(
      `${labels} could not be regenerated under its active locks or arrangement limits and was preserved intact.`,
    );
  }
  if (allReelsLocked) {
    warnings.push(
      "All reels are fully locked; reel strips were preserved intact.",
    );
  }

  const { draft: bestDraft } = best;
  return {
    draft: bestDraft,
    alternatives: () =>
      allReelsLocked
        ? []
        : orderAlternatives(
            [
              ...allEvaluated,
              ...concentratedWeightVectors(
                rankedSymbols,
                currentAverageWeights,
                triggerIds,
              ).map(evaluate),
            ],
            bestDraft,
          ),
  };
}

// ---------------------------------------------------------------------------
// Constraint-respecting paytable synthesis
// ---------------------------------------------------------------------------

interface AwardCellInfo {
  readonly index: number;
  readonly symbolId: string;
  readonly symbolName: string;
  readonly tierIndex: number;
  readonly count: number;
  readonly initial: bigint;
  readonly step: bigint;
  readonly min: bigint;
  readonly max: bigint;
  readonly locked: boolean;
  /** Whether the designer locked or bounded it. */
  readonly limited: boolean;
  readonly independent: boolean;
  readonly preferredTarget: bigint | undefined;
  readonly preferredRatio: bigint | undefined;
}

interface PayGroup extends AwardGroup {
  readonly id: number;
  readonly cells: AwardCellInfo[];
  min: bigint;
  max: bigint;
  locked: boolean;
}

function buildAwardCells(
  draft: LinesDraft,
  preservedConstraints: string[],
): AwardCellInfo[] {
  const symbolById = new Map(draft.symbols.map((s) => [s.id, s]));
  const result: AwardCellInfo[] = [];

  for (let index = 0; index < draft.awards.length; index++) {
    const award = draft.awards[index]!;
    const symbol = symbolById.get(award.symbolId);
    if (!symbol || !symbol.enabled) continue;
    const cellInfo = readPayCell(draft, {
      symbolId: award.symbolId,
      count: award.count,
    });
    const initial = parseUnits(award.multiplier);
    const step = parseUnits(cellInfo.increment);
    const locked = cellInfo.policy === "Locked";
    const safeCeiling = multiplierSafeCeiling(
      draft,
      award.symbolId,
      award.count,
    );
    const capCeiling = minBig(draft.targets.cap, safeCeiling);

    let min: bigint;
    let max: bigint;
    if (locked) {
      min = initial;
      max = initial;
    } else if (
      cellInfo.policy === "Bounded" &&
      cellInfo.rule?.min &&
      cellInfo.rule?.max
    ) {
      min = parseUnits(cellInfo.rule.min);
      max = minBig(parseUnits(cellInfo.rule.max), capCeiling);
    } else {
      min = step;
      max = capCeiling;
    }

    if (locked) {
      preservedConstraints.push(
        `Locked award: ${symbol.name} ×${award.count} (${award.multiplier}×)`,
      );
    } else if (cellInfo.policy === "Bounded") {
      preservedConstraints.push(
        `Bounded award: ${symbol.name} ×${award.count} (${cellInfo.rule?.min ?? ""}×–${cellInfo.rule?.max ?? ""}×)`,
      );
    } else if (cellInfo.policy === "Preferred") {
      const prefDesc = cellInfo.rule?.target
        ? `target ${cellInfo.rule.target}×`
        : cellInfo.rule?.ratio
          ? `ratio ${cellInfo.rule.ratio}×`
          : "";
      preservedConstraints.push(
        `Preferred award: ${symbol.name} ×${award.count}${prefDesc ? ` (${prefDesc})` : ""}`,
      );
    }

    result.push({
      index,
      symbolId: award.symbolId,
      symbolName: symbol.name,
      tierIndex: tiers.indexOf(symbol.tier),
      count: award.count,
      initial,
      step,
      min,
      max,
      locked,
      limited: locked || cellInfo.policy === "Bounded",
      independent: cellInfo.rule?.independent === true,
      preferredTarget: cellInfo.rule?.target
        ? parseUnits(cellInfo.rule.target)
        : undefined,
      preferredRatio: cellInfo.rule?.ratio
        ? parseUnits(cellInfo.rule.ratio)
        : undefined,
    });
  }

  return result;
}

/**
 * Computes exact per-award linear RTP coefficient under non-decreasing match
 * order: N * (P(prefix >= count) - P(prefix >= nextCountForSymbol)).
 */
function computeAwardRtpCoefficients(
  draft: LinesDraft,
  cells: readonly AwardCellInfo[],
): Map<string, number> {
  const model = compileLinesModel(draft);
  const lineCount = model.lineRows.length;
  const coeffs = new Map<string, number>();
  if (lineCount === 0) return coeffs;

  const bySymbol = new Map<string, AwardCellInfo[]>();
  for (const cell of cells) {
    const list = bySymbol.get(cell.symbolId) ?? [];
    list.push(cell);
    bySymbol.set(cell.symbolId, list);
  }

  for (const [symbolId, list] of bySymbol) {
    const s = model.symbolIndex.get(symbolId);
    if (s === undefined) continue;
    const sorted = [...list].sort((a, b) => a.count - b.count);
    const prefixAtLeast = new Float64Array(REEL_COUNT + 2);
    prefixAtLeast[0] = 1;
    for (let k = 1; k <= REEL_COUNT; k++) {
      prefixAtLeast[k] =
        (prefixAtLeast[k - 1] ?? 0) * (model.reelProb[k - 1]?.[s] ?? 0);
    }
    prefixAtLeast[REEL_COUNT + 1] = 0;

    for (let i = 0; i < sorted.length; i++) {
      const cell = sorted[i]!;
      const nextCount = sorted[i + 1]?.count ?? REEL_COUNT + 1;
      const prob =
        (prefixAtLeast[cell.count] ?? 0) - (prefixAtLeast[nextCount] ?? 0);
      coeffs.set(payKey(cell), lineCount * Math.max(0, prob));
    }
  }

  return coeffs;
}

type Edge = readonly [number, number];

/** The value that awards must share, and where it may move. */
interface AwardLimits {
  readonly initial: bigint;
  readonly step: bigint;
  readonly min: bigint;
  readonly max: bigint;
  readonly locked: boolean;
}

/** The limits of awards that must stay equal. */
function joinLimits(parts: readonly AwardLimits[]): AwardLimits {
  const initial = (parts.find(({ locked }) => locked) ?? parts[0]!).initial;
  const step = parts.map((part) => part.step).reduce(lcmBig);
  const min = ceilStep(parts.map((part) => part.min).reduce(maxBig), step);
  const max = floorStep(parts.map((part) => part.max).reduce(minBig), step);
  // Conflicting bounds or increments freeze the awards where they are.
  return parts.some(({ locked }) => locked) || min > max
    ? { initial, step, min: initial, max: initial, locked: true }
    : { initial, step, min, max, locked: false };
}

/** How many awards can't be as high as the ones ordered below them. */
function countUnmet(limits: readonly AwardLimits[], edges: readonly Edge[]) {
  // The lowest value each may take, given the lowest of those below it.
  const lowest = limits.map(({ min }) => min);
  for (let pass = 0; pass <= limits.length; pass++) {
    let changed = false;
    for (const [low, high] of edges) {
      const { step, max } = limits[high]!;
      const need = lowest[low]!;
      if (need <= lowest[high]! || lowest[high]! > max) continue;
      lowest[high] = need > max ? need : ceilStep(need, step);
      changed = true;
    }
    if (!changed) break;
  }
  return limits.filter(({ max }, index) => lowest[index]! > max).length;
}

/** Adds the edges that the awards can still meet together. */
function keepMeetable(
  limits: readonly AwardLimits[],
  edges: readonly Edge[],
  more: readonly Edge[],
) {
  const unmet = countUnmet(limits, edges);
  const all = [...edges, ...more];
  if (countUnmet(limits, all) <= unmet) return { kept: all, dropped: 0 };
  const kept = [...edges];
  for (const edge of more)
    if (countUnmet(limits, [...kept, edge]) <= unmet) kept.push(edge);
  return { kept, dropped: all.length - kept.length };
}

/**
 * Partitions award cells into non-independent equal-award tie groups (matching
 * fit-settings.ts `awardSettings`), then builds and contracts SCCs of ordering
 * edges so the resulting constraint graph is always a strict DAG.
 */
function buildPaytableConstraintGraph(
  draft: LinesDraft,
  cells: readonly AwardCellInfo[],
  coeffs: ReadonlyMap<string, number>,
  warnings: string[],
  keepSymbolOrder: boolean,
): {
  readonly groups: PayGroup[];
  readonly edges: readonly (readonly [number, number])[];
  readonly topoOrder: readonly number[];
  readonly cellToGroup: ReadonlyMap<number, number>;
} {
  // 1. Union-Find for non-independent direct ties (same symbol OR same count, equal initial amount).
  const parent = cells.map((_, i) => i);
  const find = (x: number): number => {
    let curr = x;
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]!]!;
      curr = parent[curr]!;
    }
    return curr;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < cells.length; i++) {
    const a = cells[i]!;
    if (a.independent) continue;
    for (let j = i + 1; j < cells.length; j++) {
      const b = cells[j]!;
      if (b.independent) continue;
      if (
        a.initial === b.initial &&
        (a.symbolId === b.symbolId || a.count === b.count)
      ) {
        union(i, j);
      }
    }
  }

  const rootToRawId = new Map<number, number>();
  const rawGroups: AwardCellInfo[][] = [];
  for (let i = 0; i < cells.length; i++) {
    const root = find(i);
    let gid = rootToRawId.get(root);
    if (gid === undefined) {
      gid = rawGroups.length;
      rootToRawId.set(root, gid);
      rawGroups.push([]);
    }
    rawGroups[gid]!.push(cells[i]!);
  }
  const cellToRawGroup = new Map<number, number>();
  for (let gid = 0; gid < rawGroups.length; gid++) {
    for (const cell of rawGroups[gid]!) {
      cellToRawGroup.set(cell.index, gid);
    }
  }
  const rawLimits = rawGroups.map(joinLimits);

  // 2. Collect the order the editor asks of a paytable: match order in a row and
  //    tier order across rows. Within a tier, keep the draft's own order.
  const inOrder: Edge[] = [];
  const broken: Edge[] = [];
  const ownOrder: Edge[] = [];
  const edgeSeen = new Set<string>();
  const pushRawEdge = (
    lowCell: AwardCellInfo,
    highCell: AwardCellInfo,
    into?: Edge[],
  ) => {
    const u = cellToRawGroup.get(lowCell.index)!;
    const v = cellToRawGroup.get(highCell.index)!;
    if (u === v) return;
    const key = `${u}->${v}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    (into ?? (lowCell.initial <= highCell.initial ? inOrder : broken)).push([
      u,
      v,
    ]);
  };

  for (let i = 0; i < cells.length; i++) {
    const a = cells[i]!;
    for (let j = i + 1; j < cells.length; j++) {
      const b = cells[j]!;
      if (a.symbolId === b.symbolId) {
        if (a.count < b.count) pushRawEdge(a, b);
        else if (b.count < a.count) pushRawEdge(b, a);
      } else if (a.count === b.count) {
        if (a.tierIndex < b.tierIndex) pushRawEdge(a, b);
        else if (b.tierIndex < a.tierIndex) pushRawEdge(b, a);
        else if (keepSymbolOrder && a.initial !== b.initial)
          pushRawEdge(
            ...(a.initial < b.initial ? ([a, b] as const) : ([b, a] as const)),
            ownOrder,
          );
      }
    }
  }

  // A broken order is restored unless the locks, limits and steps forbid it.
  const { kept, dropped } = keepMeetable(rawLimits, inOrder, broken);
  if (dropped > 0) {
    warnings.push(
      "The paytable's locks and limits keep some awards out of order. The rebalance put no others out of order.",
    );
  }
  const satisfiedEdges = keepMeetable(rawLimits, kept, ownOrder).kept;

  // 3. Contract strongly connected components of `satisfiedEdges` (Kosaraju) so
  //    any <= cycle of equal-initial groups becomes a single super-group in a strict DAG.
  const nRaw = rawGroups.length;
  const adj: number[][] = Array.from({ length: nRaw }, () => []);
  const revAdj: number[][] = Array.from({ length: nRaw }, () => []);
  for (const [u, v] of satisfiedEdges) {
    adj[u]!.push(v);
    revAdj[v]!.push(u);
  }
  const visited = new Uint8Array(nRaw);
  const finishOrder: number[] = [];
  const dfs1 = (u: number) => {
    visited[u] = 1;
    for (const v of adj[u]!) {
      if (!visited[v]) dfs1(v);
    }
    finishOrder.push(u);
  };
  for (let i = 0; i < nRaw; i++) {
    if (!visited[i]) dfs1(i);
  }
  const compOf = new Int32Array(nRaw).fill(-1);
  let compCount = 0;
  const dfs2 = (u: number, cid: number) => {
    compOf[u] = cid;
    for (const v of revAdj[u]!) {
      if (compOf[v] === -1) dfs2(v, cid);
    }
  };
  for (let i = finishOrder.length - 1; i >= 0; i--) {
    const u = finishOrder[i]!;
    if (compOf[u] === -1) {
      dfs2(u, compCount++);
    }
  }

  // Build contracted PayGroups.
  const groups: PayGroup[] = [];
  const cellToGroup = new Map<number, number>();
  for (let cid = 0; cid < compCount; cid++) {
    const memberCells: AwardCellInfo[] = [];
    for (let u = 0; u < nRaw; u++) {
      if (compOf[u] === cid) {
        memberCells.push(...rawGroups[u]!);
      }
    }
    const limits = joinLimits(rawLimits.filter((_, u) => compOf[u] === cid));
    let hasPreferred = false;
    let coeff = 0;

    for (const cell of memberCells) {
      if (
        cell.preferredTarget !== undefined ||
        cell.preferredRatio !== undefined
      ) {
        hasPreferred = true;
      }
      coeff += coeffs.get(payKey(cell)) ?? 0;
      cellToGroup.set(cell.index, cid);
    }

    groups.push({
      id: cid,
      cells: memberCells,
      ...limits,
      hasPreferred,
      coeff,
    });
  }

  // Build contracted DAG edges from satisfiedEdges.
  const dagEdgeSet = new Set<string>();
  const edges: [number, number][] = [];
  for (const [u, v] of satisfiedEdges) {
    const cu = compOf[u]!;
    const cv = compOf[v]!;
    if (cu === cv) continue;
    const key = `${cu}->${cv}`;
    if (dagEdgeSet.has(key)) continue;
    dagEdgeSet.add(key);
    edges.push([cu, cv]);
  }

  // Topological sort (Kahn's algorithm, deterministic tie-breaking by id).
  const inDegree = new Int32Array(compCount);
  const outEdges: number[][] = Array.from({ length: compCount }, () => []);
  for (const [u, v] of edges) {
    outEdges[u]!.push(v);
    inDegree[v] = (inDegree[v] ?? 0) + 1;
  }
  const queue: number[] = [];
  for (let i = 0; i < compCount; i++) {
    if (inDegree[i] === 0) queue.push(i);
  }
  const topoOrder: number[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    for (const v of outEdges[u]!) {
      inDegree[v] = (inDegree[v] ?? 0) - 1;
      if (inDegree[v] === 0) queue.push(v);
    }
  }

  // Propagate feasible [min, max] intervals to fixed point along the DAG.
  for (let pass = 0; pass < compCount + 2; pass++) {
    let changed = false;
    for (const u of topoOrder) {
      const gu = groups[u]!;
      for (const v of outEdges[u]!) {
        const gv = groups[v]!;
        if (!gv.locked) {
          const nextMin = ceilStep(maxBig(gv.min, gu.min), gv.step);
          if (nextMin > gv.min) {
            gv.min = nextMin;
            changed = true;
          }
        }
      }
    }
    for (let idx = topoOrder.length - 1; idx >= 0; idx--) {
      const u = topoOrder[idx]!;
      const gu = groups[u]!;
      if (gu.locked) continue;
      for (const v of outEdges[u]!) {
        const gv = groups[v]!;
        const nextMax = floorStep(minBig(gu.max, gv.max), gu.step);
        if (nextMax < gu.max) {
          gu.max = nextMax;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Safety freeze for any group whose interval collapsed due to tight external bounds/ceilings.
  let collapsed = false;
  for (const group of groups) {
    if (!group.locked && group.min > group.max) {
      group.locked = true;
      group.min = group.initial;
      group.max = group.initial;
      collapsed = true;
    }
  }
  if (collapsed) {
    // Re-propagate once more after freezing collapsed groups so neighbors stay valid.
    for (let pass = 0; pass < compCount + 2; pass++) {
      let changed = false;
      for (const [u, v] of edges) {
        const gu = groups[u]!;
        const gv = groups[v]!;
        if (!gv.locked) {
          const nextMin = ceilStep(maxBig(gv.min, gu.min), gv.step);
          if (nextMin > gv.min && nextMin <= gv.max) {
            gv.min = nextMin;
            changed = true;
          }
        }
        if (!gu.locked) {
          const nextMax = floorStep(minBig(gu.max, gv.max), gu.step);
          if (nextMax < gu.max && nextMax >= gu.min) {
            gu.max = nextMax;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  }

  return { groups, edges, topoOrder, cellToGroup };
}

function projectToFeasibleValues(
  groups: readonly PayGroup[],
  edges: readonly (readonly [number, number])[],
  topoOrder: readonly number[],
  desired: readonly number[],
): bigint[] {
  const inEdges: number[][] = Array.from({ length: groups.length }, () => []);
  for (const [u, v] of edges) {
    inEdges[v]!.push(u);
  }

  const values: bigint[] = groups.map((g, i) => {
    if (g.locked) return g.initial;
    const snapped = roundStep(desired[i] ?? unitsToNumber(g.initial), g.step);
    return minBig(g.max, maxBig(g.min, snapped));
  });

  // Forward topological sweep guarantees val[u] <= val[v] for every edge u -> v.
  for (const v of topoOrder) {
    const gv = groups[v]!;
    if (gv.locked) continue;
    let lower = gv.min;
    for (const u of inEdges[v]!) {
      const vu = values[u]!;
      if (vu > lower) lower = vu;
    }
    const lowerSnapped = ceilStep(lower, gv.step);
    if (values[v]! < lowerSnapped) {
      values[v] = minBig(gv.max, lowerSnapped);
    }
  }

  return values;
}

function linearRtpFromValues(
  groups: readonly PayGroup[],
  values: readonly bigint[],
): number {
  let total = 0;
  for (let i = 0; i < groups.length; i++) {
    total += groups[i]!.coeff * unitsToNumber(values[i]!);
  }
  return total;
}

function buildRawShapeForSteepness(
  groups: readonly PayGroup[],
  cells: readonly AwardCellInfo[],
  steepness: number,
): number[] {
  // Compute nominal volatility-shaped raw award per cell (monotone in tier and count).
  const countFactor = 1.6 + 1.9 * steepness; // ~2.2 (gentle) to ~6.5 (extreme)
  const tierFactor = 1.45 + 1.15 * steepness; // ~1.8 (gentle) to ~4.3 (extreme)

  const cellRaw = new Map<number, number>();
  const bySymbol = new Map<string, AwardCellInfo[]>();
  for (const cell of cells) {
    const list = bySymbol.get(cell.symbolId) ?? [];
    list.push(cell);
    bySymbol.set(cell.symbolId, list);
  }

  for (const list of bySymbol.values()) {
    const sorted = [...list].sort((a, b) => a.count - b.count);
    let prevRaw: number | undefined;
    for (const cell of sorted) {
      const nominal =
        0.2 *
        tierFactor ** cell.tierIndex *
        countFactor ** Math.max(0, cell.count - 3);
      let shaped = nominal;
      if (cell.preferredTarget !== undefined) {
        shaped = unitsToNumber(cell.preferredTarget);
      } else if (cell.preferredRatio !== undefined && prevRaw !== undefined) {
        shaped = prevRaw * unitsToNumber(cell.preferredRatio);
      }
      cellRaw.set(cell.index, shaped);
      prevRaw = shaped;
    }
  }

  return groups.map((group) => {
    if (group.locked) return unitsToNumber(group.initial);
    const sum = group.cells.reduce(
      (acc, cell) =>
        acc + (cellRaw.get(cell.index) ?? unitsToNumber(cell.initial)),
      0,
    );
    return sum / Math.max(1, group.cells.length);
  });
}

function polishValuesTowardTargetRtp(
  groups: readonly PayGroup[],
  edges: readonly (readonly [number, number])[],
  topoOrder: readonly number[],
  rawDesired: readonly number[],
  targetRtp: number,
): bigint[] {
  const inEdges: number[][] = Array.from({ length: groups.length }, () => []);
  const outEdges: number[][] = Array.from({ length: groups.length }, () => []);
  for (const [u, v] of edges) {
    outEdges[u]!.push(v);
    inEdges[v]!.push(u);
  }

  let lockedRtp = 0;
  let rawUnlockedRtp = 0;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (g.locked) {
      lockedRtp += g.coeff * unitsToNumber(g.initial);
    } else {
      rawUnlockedRtp += g.coeff * (rawDesired[i] ?? unitsToNumber(g.initial));
    }
  }

  const remainingRtp = Math.max(0, targetRtp - lockedRtp);
  const initialScale =
    rawUnlockedRtp > 1e-12 && remainingRtp > 0
      ? remainingRtp / rawUnlockedRtp
      : 1;

  // Phase A: iterative global scaling (damping Preferred groups so Auto absorbs scaling first).
  let desired = groups.map((g, i) => {
    if (g.locked) return unitsToNumber(g.initial);
    const base = rawDesired[i] ?? unitsToNumber(g.initial);
    const factor = g.hasPreferred ? initialScale ** 0.35 : initialScale;
    return base * factor;
  });
  let values = projectToFeasibleValues(groups, edges, topoOrder, desired);

  for (let iter = 0; iter < 8; iter++) {
    const currRtp = linearRtpFromValues(groups, values);
    const error = targetRtp - currRtp;
    if (Math.abs(error) < 1e-4) break;
    const unlockedCurrRtp = currRtp - lockedRtp;
    if (unlockedCurrRtp <= 1e-12) {
      // Push all unlocked groups upward if currently at floor.
      desired = desired.map((v, i) =>
        groups[i]!.locked ? v : v * (error > 0 ? 1.5 : 0.7),
      );
    } else {
      const ratio = clampNumber(remainingRtp / unlockedCurrRtp, 0.25, 4.0);
      desired = groups.map((g, i) => {
        if (g.locked) return unitsToNumber(g.initial);
        const factor = g.hasPreferred ? ratio ** 0.25 : ratio;
        return unitsToNumber(values[i]!) * factor;
      });
    }
    const nextValues = projectToFeasibleValues(
      groups,
      edges,
      topoOrder,
      desired,
    );
    const nextRtp = linearRtpFromValues(groups, nextValues);
    if (Math.abs(targetRtp - nextRtp) < Math.abs(error)) {
      values = nextValues;
    } else {
      break;
    }
  }

  // Phase B: deterministic coordinate polish over unlocked groups.
  // First polish non-preferred groups, then allow preferred groups if RTP still needs tuning.
  const groupOrder = groups
    .map((g, idx) => ({ idx, coeff: g.coeff, preferred: g.hasPreferred }))
    .filter(({ idx }) => !groups[idx]!.locked && groups[idx]!.coeff > 0)
    .sort(
      (a, b) =>
        Number(a.preferred) - Number(b.preferred) ||
        b.coeff - a.coeff ||
        a.idx - b.idx,
    );

  const passes: readonly (readonly {
    readonly idx: number;
    readonly coeff: number;
    readonly preferred: boolean;
  }[])[] = [groupOrder.filter((entry) => !entry.preferred), groupOrder];

  for (const passGroups of passes) {
    for (let sweep = 0; sweep < 30; sweep++) {
      let currentRtp = linearRtpFromValues(groups, values);
      const startError = Math.abs(targetRtp - currentRtp);
      if (startError < 5e-5) break;
      let improved = false;

      for (const { idx, coeff } of passGroups) {
        const g = groups[idx]!;
        let dynMin = g.min;
        for (const u of inEdges[idx]!) {
          if (values[u]! > dynMin) dynMin = values[u]!;
        }
        dynMin = ceilStep(dynMin, g.step);

        let dynMax = g.max;
        for (const w of outEdges[idx]!) {
          if (values[w]! < dynMax) dynMax = values[w]!;
        }
        dynMax = floorStep(dynMax, g.step);

        if (dynMin >= dynMax) continue;

        const currVal = values[idx]!;
        const deltaWager = (targetRtp - currentRtp) / coeff;
        const targetWager = unitsToNumber(currVal) + deltaWager;

        const candidates: bigint[] = [];
        const rounded = minBig(
          dynMax,
          maxBig(dynMin, roundStep(targetWager, g.step)),
        );
        candidates.push(rounded);
        if (rounded - g.step >= dynMin) candidates.push(rounded - g.step);
        if (rounded + g.step <= dynMax) candidates.push(rounded + g.step);

        let bestVal = currVal;
        let bestErr = Math.abs(targetRtp - currentRtp);
        for (const cand of candidates) {
          if (cand === currVal) continue;
          const nextRtp =
            currentRtp + coeff * (unitsToNumber(cand) - unitsToNumber(currVal));
          const err = Math.abs(targetRtp - nextRtp);
          if (err + 1e-12 < bestErr) {
            bestErr = err;
            bestVal = cand;
          }
        }

        if (bestVal !== currVal) {
          currentRtp +=
            coeff * (unitsToNumber(bestVal) - unitsToNumber(currVal));
          values[idx] = bestVal;
          improved = true;
        }
      }

      if (!improved) break;
    }
  }

  return values;
}

function applyPayGroupValues(
  draft: LinesDraft,
  cells: readonly AwardCellInfo[],
  cellToGroup: ReadonlyMap<number, number>,
  values: readonly bigint[],
): LinesDraft {
  const newAmountByAwardIndex = new Map<number, bigint>();
  for (const cell of cells) {
    const gid = cellToGroup.get(cell.index);
    if (gid === undefined) continue;
    const val = values[gid];
    if (val !== undefined) {
      newAmountByAwardIndex.set(cell.index, val);
    }
  }

  let anyChanged = false;
  const nextAwards: LinesAward[] = draft.awards.map((award, index) => {
    const nextUnits = newAmountByAwardIndex.get(index);
    if (nextUnits === undefined) return award;
    const currentUnits = parseUnits(award.multiplier);
    if (nextUnits === currentUnits) return award;
    anyChanged = true;
    return {
      ...award,
      multiplier: multiplier(nextUnits),
    };
  });

  if (!anyChanged) return draft;
  return {
    ...draft,
    awards: nextAwards,
  };
}

interface PaytableSynthesis {
  readonly draft: LinesDraft;
  /** Planned payouts that no round of the draft is found to pay. */
  readonly missing: readonly bigint[];
  readonly rtp: number;
  /** Lower is better, across reels too. */
  readonly score: number;
}

/** The exact payouts the base mix gives a chance, with that chance. */
function plannedPayouts(draft: LinesDraft): readonly PlannedPayout[] {
  return buildAllocationLedger(draft.targets).ranges.flatMap(({ exacts }) =>
    exacts
      .filter(({ probability }) => probability.numerator > 0n)
      .map(({ payout, probability }) => ({
        payout,
        chance: fractionToNumber(probability),
      })),
  );
}

/** Where the service cuts a round's payout off, if this game's policy does. */
function payoutClip(draft: LinesDraft): bigint | null {
  const policy = draft.maximumReturnPolicy?.kind;
  return policy === undefined || policy === "capped-continuation"
    ? draft.targets.cap
    : null;
}

/** How many stop combinations to play, or null for too many to play them all. */
function countedStops(model: CompiledLinesModel): number | null {
  const combinations = stopCombinations(model);
  return combinations !== null && combinations <= MAX_COUNTED_STOPS
    ? combinations
    : null;
}

/**
 * The planned payouts that no base-game round of the draft pays. Past the stops
 * that can be counted it plays each award in place and then a long sample, so
 * there a miss is likely but not certain.
 */
function unpaidPayouts(draft: LinesDraft, seed: number) {
  const model = compileLinesModel(draft);
  const planned = plannedPayouts(draft).map(({ payout }) => payout);
  const limit = Number(payoutClip(draft) ?? Infinity);
  const left = new Set(planned.map(Number));
  const visit = (grid: Int32Array) => {
    const { total } = evaluateGridLines(
      grid,
      model.lineRows,
      model.prefixAward,
    );
    left.delete(Math.min(Math.round(total * UNITS_PER_WAGER_NUM), limit));
  };
  const stops = countedStops(model);
  if (stops !== null) visitStops(model, stops, visit);
  else {
    for (const { symbolId, count } of draft.awards)
      visitRuns(
        model,
        model.symbolIndex.get(symbolId) ?? -1,
        count,
        seed,
        visit,
      );
    if (left.size > 0) visitSpins(model, LONG_SAMPLE_SPINS, seed, visit);
  }
  return {
    missing: planned.filter((payout) => left.has(Number(payout))),
    /** Whether every stop combination was played, so that a miss is certain. */
    counted: stops !== null,
  };
}

/** What most likely keeps payouts out of a rebalanced game's reach. */
function unpaidCause(
  missing: readonly bigint[],
  cells: readonly AwardCellInfo[],
): UnpaidCause {
  if (
    missing.every((payout) => cells.every(({ step }) => payout % step !== 0n))
  )
    return "steps";
  return cells.some(({ limited }) => limited) ? "locks" : "room";
}

/**
 * Which awards win together in one round and how often, from every stop
 * combination or else from a sample, and how often any round wins.
 */
function playRounds(
  draft: LinesDraft,
  cells: readonly AwardCellInfo[],
  groups: readonly PayGroup[],
  cellToGroup: ReadonlyMap<number, number>,
  seed: number,
): { readonly patterns: readonly RoundPattern[]; readonly hitRate: number } {
  const model = compileLinesModel(draft);
  const groupOf = new Int32Array(model.symbolCount * 6).fill(-1);
  for (const cell of [...cells].sort((a, b) => a.count - b.count)) {
    const symbol = model.symbolIndex.get(cell.symbolId);
    const group = cellToGroup.get(cell.index);
    if (symbol === undefined || group === undefined) continue;
    for (let prefix = cell.count; prefix <= REEL_COUNT; prefix++)
      groupOf[symbol * 6 + prefix] = group;
  }
  /** Plays rounds and returns what won in them. */
  const winsOf = (play: (visit: (grid: Int32Array) => void) => void) => {
    const seen = new Map<string, { groups: number[]; rounds: number }>();
    let rounds = 0;
    play((grid) => {
      rounds++;
      const won: number[] = [];
      for (const rows of model.lineRows) {
        const symbol = grid[rows[0] ?? 0] ?? -1;
        if (symbol < 0) continue;
        let prefix = 1;
        while (
          prefix < REEL_COUNT &&
          grid[prefix * VISIBLE_ROWS + (rows[prefix] ?? 0)] === symbol
        )
          prefix++;
        const group = groupOf[symbol * 6 + prefix] ?? -1;
        if (group >= 0) won.push(group);
      }
      if (won.length === 0) return;
      const key = won.sort((a, b) => a - b).join();
      const pattern = seen.get(key);
      if (pattern) pattern.rounds++;
      else seen.set(key, { groups: won, rounds: 1 });
    });
    return [...seen.values()].map(({ groups: won, rounds: count }) => ({
      groups: won,
      chance: count / rounds,
    }));
  };
  const commonest = (wins: readonly RoundPattern[], most: number) =>
    [...wins].sort((a, b) => b.chance - a.chance).slice(0, most);

  const stops = countedStops(model);
  const wins = winsOf((visit) => {
    if (stops !== null) visitStops(model, stops, visit);
    else visitSpins(model, DEFAULT_SAMPLE_SPINS, seed, visit);
  });
  const hitRate = wins.reduce((sum, { chance }) => sum + chance, 0);
  if (stops !== null) return { patterns: wins, hitRate };

  // A sample misses the rare wins, so play each award in place and fit to the
  // way it mostly wins: on many paylines, five of a kind never wins alone.
  const patterns = commonest(wins, MAX_SAMPLED_PATTERNS);
  const known = new Set(patterns.map(({ groups: won }) => won.join()));
  const rare = groups.flatMap(({ coeff, cells: tied }, group) => {
    if (coeff <= 0 || known.has(String(group))) return [];
    const ways = winsOf((visit) => {
      for (const { symbolId, count } of tied)
        visitRuns(
          model,
          model.symbolIndex.get(symbolId) ?? -1,
          count,
          seed,
          visit,
        );
    }).filter(({ groups: won }) => won.includes(group));
    if (ways.some(({ groups: won }) => won.length === 1))
      return [{ groups: [group], chance: coeff }];
    return commonest(
      ways.filter(({ groups: won }) => !known.has(won.join())),
      1,
    ).map(({ groups: won, chance }) => ({
      groups: won,
      // The more lines a round has the award on, the more often runs find it.
      chance: (coeff * chance) / won.filter((each) => each === group).length,
    }));
  });
  return { patterns: [...patterns, ...rare], hitRate };
}

function synthesizePaytable(
  draftAfterReels: LinesDraft,
  target: TargetMetrics,
  volatilityIndex: number,
  seed: number,
  preservedConstraints: string[],
  warnings: string[],
  { keepSymbolOrder = false, randomStarts = 0 } = {},
): PaytableSynthesis | null {
  const targetRtp = target.rtp;
  if (targetRtp === null || targetRtp <= 0) return null;

  const cells = buildAwardCells(draftAfterReels, preservedConstraints);
  if (cells.length === 0) return null;

  const coeffs = computeAwardRtpCoefficients(draftAfterReels, cells);
  const { groups, edges, topoOrder, cellToGroup } =
    buildPaytableConstraintGraph(
      draftAfterReels,
      cells,
      coeffs,
      warnings,
      keepSymbolOrder,
    );

  if (groups.every((g) => g.locked)) {
    warnings.push(
      "All paytable awards are locked or fully constrained; paytable multipliers were left unchanged.",
    );
  }

  const nominalSteepness = 0.25 + 3.1 * volatilityIndex;
  const { patterns, hitRate } = playRounds(
    draftAfterReels,
    cells,
    groups,
    cellToGroup,
    seed,
  );
  const goal: AwardGoal = {
    groups,
    edges,
    rows: edges.filter(([low, high]) =>
      groups[low]?.cells.some(({ symbolId }) =>
        groups[high]?.cells.some((cell) => cell.symbolId === symbolId),
      ),
    ),
    patterns,
    planned: plannedPayouts(draftAfterReels),
    clip: payoutClip(draftAfterReels),
    rtp: targetRtp,
    sigma: target.sigma,
  };

  let best: AwardChoice | undefined;
  const shapes = [nominalSteepness, MIDDLE_STEEPNESS];
  // Less room makes a good start matter more.
  if (keepSymbolOrder) shapes.push((nominalSteepness + MIDDLE_STEEPNESS) / 2);
  for (const steepness of shapes) {
    const choice = chooseAwards(
      goal,
      polishValuesTowardTargetRtp(
        groups,
        edges,
        topoOrder,
        buildRawShapeForSteepness(groups, cells, steepness),
        targetRtp,
      ),
    );
    // Without a volatility target, stay near the shape the profile suggests.
    const score =
      choice.score +
      (target.sigma === null
        ? Math.abs(steepness - nominalSteepness) * 0.15
        : 0);
    if (!best || score + 1e-9 < best.score) best = { ...choice, score };
  }
  // For a mix those shapes can't pay, start from its own payouts instead, and
  // then from the same moved up or down at random.
  const random = createMulberry32(seed);
  const planned = rarestFirst(goal);
  for (let start = 0; start <= randomStarts && best?.missing.length; start++) {
    const choice = chooseAwards(
      goal,
      start === 0
        ? planned
        : planned.map((value) =>
            BigInt(Math.ceil(Number(value) * Math.exp(4 * random() - 2))),
          ),
    );
    if (choice.score + 1e-9 < best.score) best = choice;
  }
  if (!best) return null;
  const { values } = best;
  const paytable = applyPayGroupValues(
    draftAfterReels,
    cells,
    cellToGroup,
    values,
  );
  // The fitted wins leave out rare ones, and take the longest match of a run to
  // be the one that pays. The finished game says what it really pays.
  const { missing } = unpaidPayouts(paytable, seed);
  return {
    draft: paytable,
    missing,
    rtp: linearRtpFromValues(groups, values),
    score:
      best.score +
      (missing.length - best.missing.length) * missingWeight +
      Math.abs(hitRate - target.hitRate) * HIT_RATE_WEIGHT,
  };
}

// ---------------------------------------------------------------------------
// Zero-new-violation paytable invariant check & full safety validator
// ---------------------------------------------------------------------------

/**
 * Validates that `candidate` introduces zero new paytable ordering, bound,
 * increment, disabled-membership, lock, or tie violations compared to
 * `baselineDraft`, and no row the editor would newly ask to look at.
 */
export function collectNewPaytableViolations(
  candidate: LinesDraft,
  baselineDraft: LinesDraft,
): readonly string[] {
  const violations: string[] = [];
  const baseByKey = new Map(
    baselineDraft.awards.map((a) => [payKey(a), parseUnits(a.multiplier)]),
  );
  const candByKey = new Map(
    candidate.awards.map((a) => [payKey(a), parseUnits(a.multiplier)]),
  );

  // 1. Same award cell membership (no disabled awards enabled, none dropped).
  if (baseByKey.size !== candByKey.size) {
    violations.push("Paytable award cell set changed.");
    return violations;
  }
  for (const key of baseByKey.keys()) {
    if (!candByKey.has(key)) {
      violations.push(`Award cell ${key} was removed.`);
    }
  }

  const tierMap = new Map(
    baselineDraft.symbols.map((s) => [s.id, tiers.indexOf(s.tier)]),
  );

  const baseInfo = baselineDraft.awards.map((award) => {
    const key = payKey(award);
    const cell = readPayCell(baselineDraft, award);
    return {
      key,
      symbolId: award.symbolId,
      count: award.count,
      baseAmount: parseUnits(award.multiplier),
      candAmount: candByKey.get(key) ?? 0n,
      policy: cell.policy,
      rule: cell.rule,
      step: parseUnits(cell.increment),
      independent: cell.rule?.independent === true,
      tierIndex: tierMap.get(award.symbolId) ?? 0,
    };
  });

  for (const item of baseInfo) {
    if (item.candAmount <= 0n) {
      violations.push(`Award ${item.key} must be positive.`);
      continue;
    }
    if (item.policy === "Locked" && item.candAmount !== item.baseAmount) {
      violations.push(`Locked award ${item.key} was modified.`);
    }
    if (
      item.candAmount !== item.baseAmount &&
      item.candAmount % item.step !== 0n
    ) {
      violations.push(
        `Award ${item.key} (${multiplier(item.candAmount)}) is not a multiple of ${multiplier(item.step)}.`,
      );
    }
    if (item.policy === "Bounded" && item.rule?.min && item.rule?.max) {
      const minU = parseUnits(item.rule.min);
      const maxU = parseUnits(item.rule.max);
      if (item.candAmount < minU || item.candAmount > maxU) {
        violations.push(`Bounded award ${item.key} left its bounds.`);
      }
    }
  }

  for (let i = 0; i < baseInfo.length; i++) {
    const a = baseInfo[i]!;
    for (let j = i + 1; j < baseInfo.length; j++) {
      const b = baseInfo[j]!;
      const sameRow = a.symbolId === b.symbolId;
      const sameCol = a.count === b.count;
      if (!sameRow && !sameCol) continue;

      // Non-independent equal-award tie preservation.
      if (
        !a.independent &&
        !b.independent &&
        a.baseAmount === b.baseAmount &&
        a.candAmount !== b.candAmount
      ) {
        violations.push(`Tied awards ${a.key} and ${b.key} diverged.`);
      }

      // Within-row match order (only flag if baseline satisfied it).
      if (sameRow) {
        const [lo, hi] = a.count < b.count ? [a, b] : [b, a];
        if (lo.baseAmount <= hi.baseAmount && lo.candAmount > hi.candAmount) {
          violations.push(
            `Match order violated between ${lo.key} and ${hi.key}.`,
          );
        }
      }

      // Cross-row tier order.
      if (!sameRow && sameCol && a.tierIndex !== b.tierIndex) {
        const [lo, hi] = a.tierIndex < b.tierIndex ? [a, b] : [b, a];
        if (lo.baseAmount <= hi.baseAmount && lo.candAmount > hi.candAmount) {
          violations.push(
            `Tier order violated between ${lo.key} and ${hi.key}.`,
          );
        }
      }
    }
  }

  const attention = payRowIssues(baselineDraft);
  for (const [symbolId, { message }] of payRowIssues(candidate))
    if (!attention.has(symbolId)) violations.push(message);

  return violations;
}

function validateCandidateDraft(
  candidate: LinesDraft,
  baselineDraft: LinesDraft,
): string | null {
  try {
    decodeLinesDraft(candidate);
    if (candidate.paytable !== undefined) {
      decodePaytable(candidate.paytable, candidate);
    }
    assertReelConstraints(candidate);
  } catch (error) {
    return error instanceof Error
      ? error.message
      : "Synthesized candidate failed draft validation.";
  }

  // Verify locked stops and locked symbol stop counts remained strictly intact.
  for (const lock of baselineDraft.lockedStops ?? []) {
    const before = baselineDraft.strips[lock.reel]?.[lock.stop];
    const after = candidate.strips[lock.reel]?.[lock.stop];
    if (before !== after) {
      return `Locked stop at reel ${lock.reel + 1}, stop ${lock.stop + 1} changed.`;
    }
  }
  if (baselineDraft.source !== "independent") {
    for (const sym of baselineDraft.symbols) {
      if (!sym.enabled || sym.weight.policy !== "Locked") continue;
      for (let r = 0; r < baselineDraft.strips.length; r++) {
        const beforeCount = countStops(baselineDraft.strips[r] ?? [], sym.id);
        const afterCount = countStops(candidate.strips[r] ?? [], sym.id);
        if (beforeCount !== afterCount) {
          return `Locked symbol ${sym.name} count changed on reel ${r + 1}.`;
        }
      }
    }
  }

  const payViolations = collectNewPaytableViolations(candidate, baselineDraft);
  if (payViolations.length > 0) {
    return payViolations[0] ?? "Synthesized paytable violated invariants.";
  }

  return null;
}

// ---------------------------------------------------------------------------
// Diff builders
// ---------------------------------------------------------------------------

function buildPaytableDiffs(
  before: LinesDraft,
  after: LinesDraft,
): readonly PaytableDiff[] {
  const symbolNames = new Map(before.symbols.map((s) => [s.id, s.name]));
  const afterByKey = new Map(
    after.awards.map((a) => [payKey(a), a.multiplier]),
  );
  const diffs: PaytableDiff[] = [];

  for (const award of before.awards) {
    const next = afterByKey.get(payKey(award));
    if (next !== undefined && next !== award.multiplier) {
      diffs.push({
        symbolId: award.symbolId,
        symbolName: symbolNames.get(award.symbolId) ?? award.symbolId,
        count: award.count,
        before: award.multiplier,
        after: next,
      });
    }
  }
  return diffs;
}

function buildReelDiffs(
  before: LinesDraft,
  after: LinesDraft,
): readonly ReelDiff[] {
  const symbolNames = new Map(before.symbols.map((s) => [s.id, s.name]));

  if (before.source === "independent") {
    const beforeWeights = new Map(cellWeightRows(before));
    const afterWeights = new Map(cellWeightRows(after));
    const diffs: ReelDiff[] = [];
    for (const sym of before.symbols) {
      if (!sym.enabled) continue;
      const b = beforeWeights.get(sym.id) ?? sym.weight.value;
      const a = afterWeights.get(sym.id) ?? b;
      if (a !== b) {
        diffs.push({
          kind: "independent",
          symbolId: sym.id,
          symbolName: sym.name,
          before: b,
          after: a,
        });
      }
    }
    return diffs;
  }

  const diffs: ReelDiff[] = [];
  for (let reel = 0; reel < before.strips.length; reel++) {
    const bStrip = before.strips[reel] ?? [];
    const aStrip = after.strips[reel] ?? [];
    let changedStops = 0;
    const maxLen = Math.max(bStrip.length, aStrip.length);
    for (let i = 0; i < maxLen; i++) {
      if (bStrip[i] !== aStrip[i]) changedStops++;
    }
    if (changedStops === 0) continue;

    const symbolCounts: CyclicReelSymbolCountDiff[] = [];
    for (const sym of before.symbols) {
      if (!sym.enabled) continue;
      const bc = countStops(bStrip, sym.id);
      const ac = countStops(aStrip, sym.id);
      if (bc !== ac) {
        symbolCounts.push({
          symbolId: sym.id,
          symbolName: symbolNames.get(sym.id) ?? sym.id,
          before: bc,
          after: ac,
        });
      }
    }
    diffs.push({
      kind: "cyclic",
      reel,
      length: aStrip.length,
      changedStops,
      symbolCounts,
    });
  }
  return diffs;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Pure, deterministic math-first synthesizer that calibrates a constraint-respecting
 * paytable and reel/cell-weight configuration toward the draft's active Targets mix.
 * Never mutates the input draft and never throws on valid drafts.
 */
export function synthesizeMatchingGame(
  draft: LinesDraft,
  options?: SynthesisOptions,
): SynthesisProposal {
  const sampleSpins = options?.sampleSpins ?? DEFAULT_SAMPLE_SPINS;
  const seed = options?.seed ?? DEFAULT_SEED;

  const targetMetrics = readTargetMetrics(draft);
  const beforeMetrics = evaluateNaturalBaseLines(draft, { sampleSpins, seed });
  const preservedConstraints: string[] = [];
  const warnings: string[] = [];

  const lines = activeLines(draft.lines);
  const enabledSymbolIds = new Set(
    draft.symbols.filter((s) => s.enabled).map((s) => s.id),
  );
  const enabledAwards = draft.awards.filter((a) =>
    enabledSymbolIds.has(a.symbolId),
  );
  const lineRulePresent = hasLineWinRule(draft.winRules);

  // Degenerate / non-line draft guard: return draft unchanged with actionable warning.
  if (lines.length === 0) {
    warnings.push(
      "No active paylines are enabled, so base-line synthesis cannot calibrate mechanics. Enable paylines or use Optimize to target (lines-optimizer-v2).",
    );
    return {
      candidate: draft,
      changed: false,
      beforeMetrics,
      afterMetrics: beforeMetrics,
      targetMetrics,
      paytableDiffs: [],
      reelDiffs: [],
      preservedConstraints,
      warnings,
      unpaid: null,
      missing: [],
      estimateKind: "base-lines-estimate",
    };
  }

  if (enabledAwards.length === 0) {
    warnings.push(
      "No enabled paytable awards exist, so base-line synthesis cannot calibrate payouts. Enable awards or use Optimize to target (lines-optimizer-v2).",
    );
    return {
      candidate: draft,
      changed: false,
      beforeMetrics,
      afterMetrics: beforeMetrics,
      targetMetrics,
      paytableDiffs: [],
      reelDiffs: [],
      preservedConstraints,
      warnings,
      unpaid: null,
      missing: [],
      estimateKind: "base-lines-estimate",
    };
  }

  if (!lineRulePresent) {
    warnings.push(
      "Active Win Rules use non-line evaluation (such as Ways, Cluster, Scatter, Count, or Pattern) without a classic line rule. Base-line synthesis left the draft unchanged; use Optimize to target (lines-optimizer-v2) for full rule optimization.",
    );
    return {
      candidate: draft,
      changed: false,
      beforeMetrics,
      afterMetrics: beforeMetrics,
      targetMetrics,
      paytableDiffs: [],
      reelDiffs: [],
      preservedConstraints,
      warnings,
      unpaid: null,
      missing: [],
      estimateKind: "base-lines-estimate",
    };
  }

  if (
    targetMetrics.rtp === null ||
    targetMetrics.rtp <= 0 ||
    targetMetrics.hitRate <= 0
  ) {
    warnings.push(
      "Targets must define a positive RTP and hit rate before synthesizing a matching game.",
    );
    return {
      candidate: draft,
      changed: false,
      beforeMetrics,
      afterMetrics: beforeMetrics,
      targetMetrics,
      paytableDiffs: [],
      reelDiffs: [],
      preservedConstraints,
      warnings,
      unpaid: null,
      missing: [],
      estimateKind: "base-lines-estimate",
    };
  }

  const featureLabels: string[] = [];
  if (draft.freeSpins !== undefined) featureLabels.push("Free Spins");
  if (draft.holdSpin !== undefined) featureLabels.push("Hold & Spin");
  if (draft.gridEffects !== undefined) featureLabels.push("Grid Effects");
  const nonClassicRules = !isClassicWinRules(draft.winRules);
  if (nonClassicRules) featureLabels.push("non-classic Win Rules");

  const estimateKind: SynthesisEstimateKind =
    featureLabels.length > 0 ? "base-lines-estimate" : "exact-base-lines";

  if (estimateKind === "base-lines-estimate") {
    warnings.push(
      `Base-lines estimate only: ${featureLabels.join(", ")} ${featureLabels.length === 1 ? "is" : "are"} active and not modeled in single-spin base-line math. Use Optimize to target (lines-optimizer-v2) to tune full composed round math.`,
    );
  }

  const volatilityIndex = inferVolatilityIndex(targetMetrics);

  // Safety-guarded synthesis pipeline: track the last known schema-valid candidate.
  let lastValidCandidate: LinesDraft = draft;

  const reels = synthesizeReelsOrWeights(
    draft,
    targetMetrics,
    volatilityIndex,
    seed,
    preservedConstraints,
    warnings,
  );
  const reelValidationError = validateCandidateDraft(reels.draft, draft);
  if (reelValidationError === null) {
    lastValidCandidate = reels.draft;
  } else {
    warnings.push(
      `Reel synthesis candidate was rejected by validation (${reelValidationError}); preserved original reels.`,
    );
  }

  const attempt = (
    from: LinesDraft,
    options: { keepSymbolOrder?: boolean; randomStarts?: number },
    notes: string[] = [],
    constraints: string[] = [],
  ) => {
    const made = synthesizePaytable(
      from,
      targetMetrics,
      volatilityIndex,
      seed,
      constraints,
      notes,
      options,
    );
    return (
      made && { ...made, rejected: validateCandidateDraft(made.draft, draft) }
    );
  };
  type Attempt = NonNullable<ReturnType<typeof attempt>>;
  const matched = lastValidCandidate;
  let paid = attempt(
    matched,
    { keepSymbolOrder: true },
    warnings,
    preservedConstraints,
  );
  const wanted = targetMetrics.rtp;
  const settled = ({ missing, rtp, rejected }: Attempt) =>
    rejected === null &&
    missing.length === 0 &&
    Math.abs(rtp - wanted) <= COARSE_RTP_ERROR;
  const better = (a: Attempt, b: Attempt) =>
    (a.rejected === null) === (b.rejected === null)
      ? a.score + 1e-9 < b.score
      : a.rejected === null;
  if (paid && !settled(paid)) {
    // Without the symbols' own order within a tier, awards have more room. And
    // the reels it came with may pay what better matched ones can't.
    const others = [matched, ...reels.alternatives(), draft];
    const tries = others.map((from) => ({ from, randomStarts: 0 }));
    if (
      paid.missing.length > 0 &&
      draft.awards.length * draft.lines.length <= MAX_TIGHT_GAME
    )
      tries.push(
        ...others.map((from) => ({ from, randomStarts: RANDOM_STARTS })),
        { from: draft, randomStarts: LAST_RANDOM_STARTS },
      );
    for (const { from, randomStarts } of tries) {
      if (validateCandidateDraft(from, draft) !== null) continue;
      const next = attempt(from, { randomStarts });
      if (next && better(next, paid)) paid = next;
      if (settled(paid)) break;
    }
  }
  if (paid?.rejected === null) lastValidCandidate = paid.draft;
  else if (paid)
    warnings.push(
      `Paytable synthesis candidate was rejected by validation (${paid.rejected}); fell back to the last valid candidate.`,
    );

  const candidate = lastValidCandidate;
  const { missing, counted } = unpaidPayouts(candidate, seed);
  // Features may pay what the base game can't, and a sample proves nothing.
  const unpaid =
    counted && missing.length > 0 && estimateKind === "exact-base-lines"
      ? unpaidSentence(
          missing,
          unpaidCause(missing, buildAwardCells(candidate, [])),
        )
      : null;
  if (unpaid !== null) warnings.push(unpaid);

  const afterMetrics =
    candidate === draft
      ? beforeMetrics
      : evaluateNaturalBaseLines(candidate, { sampleSpins, seed });
  const paytableDiffs = buildPaytableDiffs(draft, candidate);
  const reelDiffs = buildReelDiffs(draft, candidate);
  const changed = paytableDiffs.length > 0 || reelDiffs.length > 0;

  if (
    targetMetrics.rtp !== null &&
    Math.abs(afterMetrics.rtp - targetMetrics.rtp) > 0.03
  ) {
    warnings.push(
      `Active locks, bounds, or payout cap limited natural base-line RTP to ${(afterMetrics.rtp * 100).toFixed(2)}% (target ${(targetMetrics.rtp * 100).toFixed(2)}%).`,
    );
  }

  return {
    candidate,
    changed,
    beforeMetrics,
    afterMetrics,
    targetMetrics,
    paytableDiffs,
    reelDiffs,
    preservedConstraints: [...new Set(preservedConstraints)],
    warnings,
    unpaid,
    missing,
    estimateKind,
  };
}

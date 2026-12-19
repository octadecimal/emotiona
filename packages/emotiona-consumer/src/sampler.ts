/**
 * Exact BigInt rational weighted pool sampling and summary statistics matching
 * `crates/emotiona-contract/src/generation/sampling.rs`.
 *
 * Uses single-stage common-denominator cumulative tables and bit-masked
 * rejection sampling (no modulo bias, no IEEE-754 floating-point drift).
 */

import type { JsonObject } from "./canonical-json.js";
import { asJsonArray, asJsonObject, asString } from "./parse-helpers.js";
import {
  ONE_SHARE,
  WAGER_UNITS,
  ZERO_SHARE,
  addShare,
  bitLength,
  gcd,
  makeShare,
  mulShare,
  shareToNumber,
  subShare,
  wagerRatio,
  wagerShare,
  type Share,
} from "./rational.js";
import { bytesToHex, sha256Bytes } from "./sha256.js";
import type { VerifiedArchive } from "./types.js";

/** Maximum bit-length allowed for common denominators and sampling bounds, matching Rust `sampling.rs`. */
export const MAX_INTEGER_BITS = 16_384;

/** Maximum rejection-sampling attempts before failing, matching Rust `sampling.rs`. */
export const MAX_ATTEMPTS = 64;

/** Domain separator for deterministic SHA-256 counter-mode pool draws. */
export const POOL_SAMPLER_DOMAIN = "emotiona-consumer-pool-v1\0";

const MAX_U64 = 0xffff_ffff_ffff_ffffn;
const VOLATILITY_Z_95 = 1.96;
const DOMAIN_BYTES = new TextEncoder().encode(POOL_SAMPLER_DOMAIN);

export class PoolSamplerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PoolSamplerError";
  }
}

export interface PoolRoundEntry {
  readonly poolIndex: number;
  readonly round: JsonObject;
  readonly probability: Share;
  readonly payout: bigint;
  readonly ordinal: number | undefined;
  readonly roundId: string | undefined;
}

export interface SampledRound extends PoolRoundEntry {
  readonly draw: bigint;
}

export interface DrawSampleResult extends SampledRound {
  readonly drawAttempts: number;
}

export interface PoolPayoutBucket {
  readonly payout: bigint;
  readonly probability: Share;
  readonly roundCount: number;
  readonly poolIndices: readonly number[];
}

export interface BoundedSampleResult {
  readonly value: bigint;
  readonly attempts: number;
}

export type RandomBytesProvider = (length: number) => Uint8Array;

export interface PayoutTableEntry {
  readonly payout: bigint;
  readonly multiplier: number;
  readonly returnMultiple: number;
  readonly probability: Share;
  readonly probabilityNumber: number;
  readonly roundCount: number;
}

export type PayoutBandId =
  "zero" | "sub-1x" | "1x-2x" | "2x-5x" | "5x-20x" | "20x-plus";

export interface PayoutBand {
  readonly id: PayoutBandId;
  readonly label: string;
  readonly minPayout: bigint;
  readonly maxPayoutExclusive: bigint | null;
  readonly probability: Share;
  readonly probabilityNumber: number;
  readonly roundCount: number;
}

export interface PoolStats {
  readonly wager: bigint;
  readonly rtp: Share;
  readonly rtpNumber: number;
  readonly hitRate: Share;
  readonly hitRateNumber: number;
  readonly totalMass: Share;
  readonly roundCount: number;
  readonly eventCount: number;
  readonly minPayout: bigint;
  readonly maxPayout: bigint;
  readonly payoutTable: readonly PayoutTableEntry[];
  readonly payoutBands: readonly PayoutBand[];
  readonly varianceShare: Share;
  readonly variance: number;
  readonly standardDeviation: number;
  readonly volatilityIndex: number;
  readonly coefficientOfVariation: number;
  readonly capHitRate: Share;
  readonly capHitRateNumber: number;
  readonly featureEntryRate: Share;
  readonly featureEntryRateNumber: number;
}

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  if (bytes.length === 0) {
    return 0n;
  }
  return BigInt(`0x${bytesToHex(bytes)}`);
}

function validateSeed32(seed32: Uint8Array): void {
  if (!(seed32 instanceof Uint8Array) || seed32.length !== 32) {
    throw new RangeError("seed32 must be a 32-byte Uint8Array");
  }
}

function normalizeCounterU64(counter: bigint | number | undefined): bigint {
  if (counter === undefined) {
    return 0n;
  }
  if (typeof counter === "number") {
    if (!Number.isSafeInteger(counter) || counter < 0) {
      throw new RangeError(
        "counter must be a nonnegative safe integer or unsigned 64-bit bigint",
      );
    }
    return BigInt(counter);
  }
  if (counter < 0n || counter > MAX_U64) {
    throw new RangeError(
      "counter must be an unsigned 64-bit integer (0 <= counter <= 2^64 - 1)",
    );
  }
  return counter;
}

function defaultRandomBytes(length: number): Uint8Array {
  const cryptoObj = globalThis.crypto;
  if (
    cryptoObj === undefined ||
    typeof cryptoObj.getRandomValues !== "function"
  ) {
    throw new PoolSamplerError(
      "CSPRNG unavailable: globalThis.crypto.getRandomValues is missing; pass a custom randomBytes provider",
    );
  }
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65_536) {
    cryptoObj.getRandomValues(
      out.subarray(offset, Math.min(offset + 65_536, length)),
    );
  }
  return out;
}

/**
 * Derive a deterministic 32-byte seed from any UTF-8 label string via SHA-256.
 */
export function deriveSeedFromString(label: string): Uint8Array {
  return sha256Bytes(label);
}

/**
 * Exact bit-masked rejection sampling over `[0, bound)` matching
 * `crates/emotiona-contract/src/generation/sampling.rs::bounded`.
 */
export function boundedRejectionSample(
  bound: bigint,
  fill: (attempt: number, bytes: Uint8Array) => void,
): BoundedSampleResult {
  if (bound <= 0n || bitLength(bound) > MAX_INTEGER_BITS) {
    throw new PoolSamplerError(
      `Sampling bound must be positive and at most ${MAX_INTEGER_BITS} bits`,
    );
  }
  const bits = bitLength(bound - 1n);
  if (bits === 0) {
    return { value: 0n, attempts: 1 };
  }
  const byteCount = Math.ceil(bits / 8);
  const topBitRemainder = bits % 8;
  const mask =
    topBitRemainder === 0 ? 0xff : 0xff >>> ((8 - topBitRemainder) % 8);
  const bytes = new Uint8Array(byteCount);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    bytes.fill(0);
    fill(attempt, bytes);
    bytes[0] = bytes[0]! & mask;
    const candidate = bytesToBigIntBE(bytes);
    if (candidate < bound) {
      return { value: candidate, attempts: attempt + 1 };
    }
  }
  throw new PoolSamplerError(
    `Sampling rejection limit (${MAX_ATTEMPTS} attempts) exceeded`,
  );
}

/**
 * Fill `target` using the domain-separated SHA-256 counter-mode stream:
 * `SHA256("emotiona-consumer-pool-v1\0" || seed32 || counter_u64_be || attempt_u32_be || block_u32_be)`.
 */
function fillSeededStream(
  seed32: Uint8Array,
  counter: bigint,
  attempt: number,
  target: Uint8Array,
): void {
  const input = new Uint8Array(DOMAIN_BYTES.length + 32 + 8 + 4 + 4);
  input.set(DOMAIN_BYTES, 0);
  input.set(seed32, DOMAIN_BYTES.length);
  const metaOffset = DOMAIN_BYTES.length + 32;
  const view = new DataView(input.buffer, input.byteOffset + metaOffset, 16);
  view.setBigUint64(0, counter, false);
  view.setUint32(8, attempt >>> 0, false);

  let block = 0;
  for (let offset = 0; offset < target.length; offset += 32) {
    view.setUint32(12, block >>> 0, false);
    const digest = sha256Bytes(input);
    const take = Math.min(32, target.length - offset);
    target.set(digest.subarray(0, take), offset);
    block += 1;
  }
}

function compareBigInt(left: bigint, right: bigint): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Exact single-stage weighted sampler over a verified `v1` or `v2`–`v8` archive pool.
 */
export class PoolSampler {
  readonly poolSize: number;
  readonly totalWeight: bigint;
  readonly payoutBuckets: readonly PoolPayoutBucket[];

  private readonly cumulative: readonly bigint[];
  private readonly entries: readonly PoolRoundEntry[];
  private readonly byOrdinal: ReadonlyMap<number, PoolRoundEntry>;
  private readonly byRoundId: ReadonlyMap<string, PoolRoundEntry>;
  private readonly byPayout: ReadonlyMap<bigint, readonly PoolRoundEntry[]>;

  constructor(archive: VerifiedArchive) {
    if (archive.pool.length === 0) {
      throw new PoolSamplerError("Cannot construct PoolSampler for empty pool");
    }
    if (archive.rounds.length !== archive.pool.length) {
      throw new PoolSamplerError(
        `Pool length (${archive.pool.length}) does not match rounds length (${archive.rounds.length})`,
      );
    }

    const cumulative: bigint[] = [];
    const entries: PoolRoundEntry[] = [];
    const byOrdinal = new Map<number, PoolRoundEntry>();
    const byRoundId = new Map<string, PoolRoundEntry>();
    const byPayoutMutable = new Map<bigint, PoolRoundEntry[]>();

    let totalWeight: bigint;

    if (archive.kind === "v1-illustrative") {
      let running = 0n;
      for (let i = 0; i < archive.pool.length; i += 1) {
        const row = archive.pool[i]!;
        if (row.weight <= 0n) {
          throw new PoolSamplerError(
            `Pool row ${i} weight must be positive (got ${row.weight})`,
          );
        }
        running += row.weight;
        if (bitLength(running) > MAX_INTEGER_BITS) {
          throw new PoolSamplerError(
            `Pool totalWeight exceeds MAX_INTEGER_BITS (${MAX_INTEGER_BITS})`,
          );
        }
        cumulative.push(running);
      }
      if (running !== archive.totalWeight) {
        throw new PoolSamplerError(
          "v1 pool cumulative weight disagrees with archive.totalWeight",
        );
      }
      totalWeight = running;

      for (let i = 0; i < archive.pool.length; i += 1) {
        const row = archive.pool[i]!;
        const entry: PoolRoundEntry = {
          poolIndex: i,
          round: archive.rounds[i]!,
          probability: makeShare(row.weight, totalWeight),
          payout: row.grossReturn,
          ordinal: undefined,
          roundId: row.roundId,
        };
        entries.push(entry);
        byRoundId.set(row.roundId, entry);
        let list = byPayoutMutable.get(row.grossReturn);
        if (list === undefined) {
          list = [];
          byPayoutMutable.set(row.grossReturn, list);
        }
        list.push(entry);
      }
    } else {
      // Exact common denominator across all pool rational weights, checking
      // MAX_INTEGER_BITS on every step (matching Rust sampling.rs).
      let denominator = 1n;
      for (let i = 0; i < archive.pool.length; i += 1) {
        const row = archive.pool[i]!;
        if (row.weight.numerator <= 0n || row.weight.denominator <= 0n) {
          throw new PoolSamplerError(`Pool row ${i} weight must be positive`);
        }
        const divisor = row.weight.denominator;
        if (bitLength(divisor) > MAX_INTEGER_BITS) {
          throw new PoolSamplerError(
            `Pool row ${i} denominator exceeds MAX_INTEGER_BITS (${MAX_INTEGER_BITS})`,
          );
        }
        const reduced = denominator / gcd(denominator, divisor);
        if (bitLength(reduced) + bitLength(divisor) - 1 > MAX_INTEGER_BITS) {
          throw new PoolSamplerError(
            `Pool common denominator exceeds MAX_INTEGER_BITS (${MAX_INTEGER_BITS})`,
          );
        }
        denominator = reduced * divisor;
        if (bitLength(denominator) > MAX_INTEGER_BITS) {
          throw new PoolSamplerError(
            `Pool common denominator exceeds MAX_INTEGER_BITS (${MAX_INTEGER_BITS})`,
          );
        }
      }

      let running = 0n;
      for (let i = 0; i < archive.pool.length; i += 1) {
        const row = archive.pool[i]!;
        const scaled =
          (denominator / row.weight.denominator) * row.weight.numerator;
        running += scaled;
        cumulative.push(running);

        const entry: PoolRoundEntry = {
          poolIndex: i,
          round: archive.rounds[i]!,
          probability: row.weight,
          payout: row.payout,
          ordinal: row.ordinal,
          roundId: undefined,
        };
        entries.push(entry);
        byOrdinal.set(row.ordinal, entry);
        let list = byPayoutMutable.get(row.payout);
        if (list === undefined) {
          list = [];
          byPayoutMutable.set(row.payout, list);
        }
        list.push(entry);
      }

      if (running !== denominator) {
        throw new PoolSamplerError(
          "Run-package pool weights do not sum to 1/1",
        );
      }
      totalWeight = denominator;
    }

    const sortedPayouts = [...byPayoutMutable.keys()].sort(compareBigInt);
    const payoutBuckets: PoolPayoutBucket[] = [];
    const byPayout = new Map<bigint, readonly PoolRoundEntry[]>();
    for (const payout of sortedPayouts) {
      const list = byPayoutMutable.get(payout)!;
      let prob = ZERO_SHARE;
      const poolIndices: number[] = [];
      for (const item of list) {
        prob = addShare(prob, item.probability);
        poolIndices.push(item.poolIndex);
      }
      payoutBuckets.push({
        payout,
        probability: prob,
        roundCount: list.length,
        poolIndices,
      });
      byPayout.set(payout, list);
    }

    this.poolSize = entries.length;
    this.totalWeight = totalWeight;
    this.payoutBuckets = payoutBuckets;
    this.cumulative = cumulative;
    this.entries = entries;
    this.byOrdinal = byOrdinal;
    this.byRoundId = byRoundId;
    this.byPayout = byPayout;
  }

  /**
   * Exact O(log N) binary search over cumulative integer weights for `0n <= draw < totalWeight`.
   */
  sampleAt(draw: bigint): SampledRound {
    if (draw < 0n || draw >= this.totalWeight) {
      throw new RangeError(
        `draw must satisfy 0 <= draw < ${this.totalWeight.toString()}`,
      );
    }
    let lo = 0;
    let hi = this.cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.cumulative[mid]! <= draw) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const entry = this.entries[lo]!;
    return {
      ...entry,
      draw,
    };
  }

  /**
   * Deterministic bit-masked rejection draw driven by a 32-byte seed and unsigned 64-bit counter.
   */
  sampleBySeed(
    seed32: Uint8Array,
    counter?: bigint | number,
  ): DrawSampleResult {
    validateSeed32(seed32);
    const normalizedCounter = normalizeCounterU64(counter);
    const { value, attempts } = boundedRejectionSample(
      this.totalWeight,
      (attempt, bytes) => {
        fillSeededStream(seed32, normalizedCounter, attempt, bytes);
      },
    );
    const sampled = this.sampleAt(value);
    return {
      ...sampled,
      drawAttempts: attempts,
    };
  }

  /**
   * CSPRNG-backed bit-masked rejection draw over `[0, totalWeight)`.
   * Defaults to `globalThis.crypto.getRandomValues`.
   */
  sampleRandom(randomBytes?: RandomBytesProvider): DrawSampleResult {
    const provider = randomBytes ?? defaultRandomBytes;
    const { value, attempts } = boundedRejectionSample(
      this.totalWeight,
      (_attempt, bytes) => {
        const provided = provider(bytes.length);
        if (
          !(provided instanceof Uint8Array) ||
          provided.length !== bytes.length
        ) {
          throw new PoolSamplerError(
            `randomBytes provider must return a Uint8Array of length ${bytes.length}`,
          );
        }
        bytes.set(provided);
      },
    );
    const sampled = this.sampleAt(value);
    return {
      ...sampled,
      drawAttempts: attempts,
    };
  }

  getEntry(poolIndex: number): PoolRoundEntry | undefined {
    if (!Number.isInteger(poolIndex) || poolIndex < 0) {
      return undefined;
    }
    return this.entries[poolIndex];
  }

  getRoundByOrdinal(ordinal: number): PoolRoundEntry | undefined {
    return this.byOrdinal.get(ordinal);
  }

  getRoundById(roundId: string): PoolRoundEntry | undefined {
    return this.byRoundId.get(roundId);
  }

  roundsByPayout(payout: bigint): readonly PoolRoundEntry[] {
    return this.byPayout.get(payout) ?? [];
  }
}

interface BandDefinition {
  readonly id: PayoutBandId;
  readonly label: string;
  readonly minPayout: bigint;
  readonly maxPayoutExclusive: bigint | null;
}

function buildStandardBands(wager: bigint): readonly BandDefinition[] {
  const costSuffix = wager === WAGER_UNITS ? "" : " cost";
  return [
    { id: "zero", label: "0x", minPayout: 0n, maxPayoutExclusive: 1n },
    {
      id: "sub-1x",
      label: `< 1x${costSuffix}`,
      minPayout: 1n,
      maxPayoutExclusive: wager,
    },
    {
      id: "1x-2x",
      label: `1x–<2x${costSuffix}`,
      minPayout: wager,
      maxPayoutExclusive: 2n * wager,
    },
    {
      id: "2x-5x",
      label: `2x–<5x${costSuffix}`,
      minPayout: 2n * wager,
      maxPayoutExclusive: 5n * wager,
    },
    {
      id: "5x-20x",
      label: `5x–<20x${costSuffix}`,
      minPayout: 5n * wager,
      maxPayoutExclusive: 20n * wager,
    },
    {
      id: "20x-plus",
      label: `20x+${costSuffix}`,
      minPayout: 20n * wager,
      maxPayoutExclusive: null,
    },
  ];
}

function classifyBandIndex(payout: bigint, wager: bigint): number {
  if (payout === 0n) return 0;
  if (payout < wager) return 1;
  if (payout < 2n * wager) return 2;
  if (payout < 5n * wager) return 3;
  if (payout < 20n * wager) return 4;
  return 5;
}

function inspectRoundFlags(
  roundObj: JsonObject,
  cap: bigint | null,
  rowPayout: bigint,
  rowRawAward: bigint | undefined,
): { readonly hitCap: boolean; readonly enteredFeature: boolean } {
  let enteredFeature = false;
  let hardCap = false;

  const rawEvents = roundObj["events"];
  if (Array.isArray(rawEvents)) {
    const events = asJsonArray(rawEvents, "round.events");
    for (let i = 0; i < events.length; i += 1) {
      const ev = asJsonObject(events[i], `round.events[${i}]`);
      const payload = asJsonObject(ev["payload"], `round.events[${i}].payload`);
      const kind = asString(payload["kind"], `round.events[${i}].payload.kind`);
      if (kind === "feature-entered") {
        enteredFeature = true;
      } else if (kind === "round-completed") {
        const reason = payload["reason"];
        if (reason === "hard-cap") {
          hardCap = true;
        }
      }
    }
  }

  let clippedOrAtLimit = hardCap;
  if (!clippedOrAtLimit && cap !== null) {
    if (rowRawAward !== undefined) {
      if (rowRawAward > rowPayout || rowRawAward >= cap) {
        clippedOrAtLimit = true;
      }
    } else if (rowPayout >= cap) {
      clippedOrAtLimit = true;
    }
  }

  return { hitCap: clippedOrAtLimit, enteredFeature };
}

/**
 * Compute exact rational pool summary statistics, payout table, payout bands,
 * exact common-denominator moments (variance, SD, volatility index, CV),
 * cap hit rate, and feature entry rate for any verified archive.
 */
export function computePoolStats(archive: VerifiedArchive): PoolStats {
  if (archive.pool.length === 0) {
    throw new PoolSamplerError("Cannot compute pool stats for empty pool");
  }
  if (archive.rounds.length !== archive.pool.length) {
    throw new PoolSamplerError(
      `Pool length (${archive.pool.length}) does not match rounds length (${archive.rounds.length})`,
    );
  }

  const bucketMap = new Map<bigint, { probability: Share; count: number }>();
  let totalMass = ZERO_SHARE;
  let hitRate = ZERO_SHARE;
  let capHitRate = ZERO_SHARE;
  let featureEntryRate = ZERO_SHARE;

  const cap =
    archive.kind === "run-package" ? archive.allocation.identity.cap : null;

  for (let i = 0; i < archive.pool.length; i += 1) {
    let payout: bigint;
    let probability: Share;
    let rawAward: bigint | undefined;

    if (archive.kind === "v1-illustrative") {
      const row = archive.pool[i]!;
      payout = row.grossReturn;
      probability = makeShare(row.weight, archive.totalWeight);
      rawAward = undefined;
    } else {
      const row = archive.pool[i]!;
      payout = row.payout;
      probability = row.weight;
      rawAward = row.rawAward;
    }

    totalMass = addShare(totalMass, probability);
    if (payout > 0n) {
      hitRate = addShare(hitRate, probability);
    }

    const existing = bucketMap.get(payout);
    if (existing === undefined) {
      bucketMap.set(payout, { probability, count: 1 });
    } else {
      existing.probability = addShare(existing.probability, probability);
      existing.count += 1;
    }

    if (archive.kind === "run-package") {
      const { hitCap, enteredFeature } = inspectRoundFlags(
        archive.rounds[i]!,
        cap,
        payout,
        rawAward,
      );
      if (hitCap) {
        capHitRate = addShare(capHitRate, probability);
      }
      if (enteredFeature) {
        featureEntryRate = addShare(featureEntryRate, probability);
      }
    }
  }

  const sortedPayouts = [...bucketMap.keys()].sort(compareBigInt);
  const minPayout = sortedPayouts[0]!;
  const maxPayout = sortedPayouts[sortedPayouts.length - 1]!;

  const wager = archive.kind === "run-package" ? archive.wager : WAGER_UNITS;
  const standardBands = buildStandardBands(wager);
  const payoutTable: PayoutTableEntry[] = [];
  const bandProbabilities: Share[] = standardBands.map(() => ZERO_SHARE);
  const bandCounts: number[] = standardBands.map(() => 0);

  let rtp = ZERO_SHARE;
  let secondMoment = ZERO_SHARE;

  for (const payout of sortedPayouts) {
    const bucket = bucketMap.get(payout)!;
    const x = wagerRatio(payout, wager);
    const prob = bucket.probability;

    rtp = addShare(rtp, mulShare(prob, x));
    secondMoment = addShare(secondMoment, mulShare(prob, mulShare(x, x)));

    payoutTable.push({
      payout,
      multiplier: shareToNumber(wagerShare(payout)),
      returnMultiple: shareToNumber(x),
      probability: prob,
      probabilityNumber: shareToNumber(prob),
      roundCount: bucket.count,
    });

    const bandIdx = classifyBandIndex(payout, wager);
    bandProbabilities[bandIdx] = addShare(bandProbabilities[bandIdx]!, prob);
    bandCounts[bandIdx] = bandCounts[bandIdx]! + bucket.count;
  }

  const payoutBands: PayoutBand[] = standardBands.map((def, idx) => {
    const probability = bandProbabilities[idx]!;
    return {
      id: def.id,
      label: def.label,
      minPayout: def.minPayout,
      maxPayoutExclusive: def.maxPayoutExclusive,
      probability,
      probabilityNumber: shareToNumber(probability),
      roundCount: bandCounts[idx]!,
    };
  });

  // Exact rational variance: Var(X) = E[X^2] - (E[X])^2 (normalized to wager = 1x).
  const meanSquared = mulShare(rtp, rtp);
  const varianceShare = subShare(secondMoment, meanSquared);
  const rtpNumber = shareToNumber(rtp);
  const hitRateNumber = shareToNumber(hitRate);
  const variance = shareToNumber(varianceShare);
  const standardDeviation = Math.sqrt(variance);
  const volatilityIndex = VOLATILITY_Z_95 * standardDeviation;
  const coefficientOfVariation =
    rtpNumber > 0 ? standardDeviation / rtpNumber : 0;

  const eventCount =
    archive.kind === "v1-illustrative"
      ? archive.eventCount
      : archive.odds.eventCount;

  return {
    wager,
    rtp,
    rtpNumber,
    hitRate,
    hitRateNumber,
    totalMass:
      totalMass.numerator === totalMass.denominator ? ONE_SHARE : totalMass,
    roundCount: archive.pool.length,
    eventCount,
    minPayout,
    maxPayout,
    payoutTable,
    payoutBands,
    varianceShare,
    variance,
    standardDeviation,
    volatilityIndex,
    coefficientOfVariation,
    capHitRate,
    capHitRateNumber: shareToNumber(capHitRate),
    featureEntryRate,
    featureEntryRateNumber: shareToNumber(featureEntryRate),
  };
}

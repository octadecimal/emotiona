/** Immutable, host-validated input in candidate draw order. RTP is a percentage. */
export interface PlaybackRun {
  readonly bucketIndices: ArrayLike<number>;
  readonly payouts: readonly number[];
  readonly quotas: readonly number[];
  readonly targetRtp: number;
  readonly startingSeed: number;
  readonly bucketLabels?: readonly string[];
  readonly exactPayouts?: {
    readonly units: readonly number[];
    readonly stakeUnits: number;
    readonly labels: readonly string[];
    readonly fillAt: readonly (number | null)[];
    readonly unseen: readonly boolean[];
    readonly detailOrder: readonly number[];
    readonly groups: readonly {
      readonly label: string;
      readonly buckets: readonly number[];
    }[];
  };
}

export interface PlaybackPoint {
  readonly draw: number;
  readonly candidateRtp: number | null;
  readonly retainedRtp: number | null;
}

export interface PlaybackSnapshot extends PlaybackPoint {
  readonly retained: number;
  readonly discarded: number;
  readonly buckets: readonly number[];
  readonly outcome: "pending" | "complete" | "short";
}

export interface PlaybackSeed {
  readonly draw: number;
  readonly seed: number;
  readonly bucket: number;
  readonly kept: boolean;
}

export type PlaybackEvent =
  | {
      readonly draw: number;
      readonly kind: "bucket-fill";
      readonly bucket: number;
    }
  | {
      readonly draw: number;
      readonly kind: "divergence" | "pool-fill" | "budget";
    };

export interface PlaybackHistory {
  readonly budget: number;
  readonly poolSize: number;
  readonly firstFill: PlaybackEvent | undefined;
  readonly firstDivergence: PlaybackEvent | undefined;
  readonly lastFill: PlaybackEvent | undefined;
  readonly events: readonly PlaybackEvent[];
  /** The cursor is an integer from zero through the complete budget, inclusive. */
  snapshot(draw: number): PlaybackSnapshot;
  series(draw: number): readonly PlaybackPoint[];
  latestSeeds(draw: number): readonly PlaybackSeed[];
}

function countThrough(draws: readonly number[], cursor: number) {
  let low = 0;
  let high = draws.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (draws[middle]! <= cursor) low = middle + 1;
    else high = middle;
  }
  return low;
}

function percent(payout: number, count: number, stakeUnits: number) {
  return count === 0
    ? null
    : stakeUnits === 1
      ? (100 * payout) / count
      : payout / (count * (stakeUnits / 100));
}

function differentReturns(
  retainedTotal: number,
  draw: number,
  candidateTotal: number,
  retained: number,
  exact: boolean,
) {
  const retainedProduct = retainedTotal * draw;
  const candidateProduct = candidateTotal * retained;
  if (
    exact &&
    (!Number.isSafeInteger(retainedProduct) ||
      !Number.isSafeInteger(candidateProduct))
  )
    return (
      BigInt(retainedTotal) * BigInt(draw) !==
      BigInt(candidateTotal) * BigInt(retained)
    );
  return retainedProduct !== candidateProduct;
}

/** Index once per run. Each cursor lookup visits only bucket counts and visible data. */
export function createPlaybackHistory(run: PlaybackRun): PlaybackHistory {
  const budget = run.bucketIndices.length;
  const poolSize = run.quotas.reduce((sum, quota) => sum + quota, 0);
  const bucketDraws = run.quotas.map((): number[] => []);
  const candidates = new Float64Array(budget + 1);
  const retainedPayouts = new Float64Array(budget + 1);
  const retainedCounts = new Uint32Array(budget + 1);
  const events: PlaybackEvent[] = [];
  let firstFill: PlaybackEvent | undefined;
  let firstDivergence: PlaybackEvent | undefined;
  let lastFill: PlaybackEvent | undefined;
  let candidateTotal = 0;
  let retainedTotal = 0;
  let retained = 0;
  const payouts = run.exactPayouts?.units ?? run.payouts;
  const stakeUnits = run.exactPayouts?.stakeUnits ?? 1;

  for (let draw = 1; draw <= budget; draw++) {
    const bucket = run.bucketIndices[draw - 1]!;
    const payout = payouts[bucket]!;
    const quota = run.quotas[bucket]!;
    const draws = bucketDraws[bucket]!;
    candidateTotal += payout;

    if (draws.length < quota) {
      draws.push(draw);
      retainedTotal += payout;
      retained++;
      if (draws.length === quota) {
        const fill = { draw, bucket, kind: "bucket-fill" } as const;
        if (!run.exactPayouts || !firstFill) events.push(fill);
        firstFill ??= fill;
      }
      if (retained === poolSize) {
        lastFill = { draw, kind: "pool-fill" };
        events.push(lastFill);
      }
    }

    if (
      !firstDivergence &&
      retained > 0 &&
      retained < draw &&
      differentReturns(
        retainedTotal,
        draw,
        candidateTotal,
        retained,
        Boolean(run.exactPayouts),
      )
    ) {
      firstDivergence = { draw, kind: "divergence" };
      events.push(firstDivergence);
    }
    candidates[draw] = candidateTotal;
    retainedPayouts[draw] = retainedTotal;
    retainedCounts[draw] = retained;
  }
  events.push({ draw: budget, kind: "budget" });

  function point(draw: number): PlaybackPoint {
    return {
      draw,
      candidateRtp: percent(candidates[draw]!, draw, stakeUnits),
      retainedRtp: percent(
        retainedPayouts[draw]!,
        retainedCounts[draw]!,
        stakeUnits,
      ),
    };
  }

  // Fixed positions keep the trace steady as the cursor moves. Include draw
  // one and a few extra samples before the first regular interval.
  const stride = Math.max(1, Math.ceil(budget / 160));
  const sampleDraws = new Set(events.map((event) => event.draw));
  for (let draw = stride; draw < budget; draw += stride) sampleDraws.add(draw);
  for (let draw = 1; draw < stride; draw += Math.ceil(stride / 4)) {
    sampleDraws.add(draw);
  }
  const samples = Array.from(sampleDraws)
    .sort((a, b) => a - b)
    .map(point);

  return {
    budget,
    poolSize,
    firstFill,
    firstDivergence,
    lastFill,
    events,
    snapshot(draw) {
      const retained = retainedCounts[draw]!;
      return {
        ...point(draw),
        retained,
        discarded: draw - retained,
        buckets: bucketDraws.map((draws) => countThrough(draws, draw)),
        outcome:
          retained === poolSize
            ? "complete"
            : draw === budget
              ? "short"
              : "pending",
      };
    },
    series(draw) {
      if (draw === 0) return [];
      const visible: PlaybackPoint[] = [];
      for (const sample of samples) {
        if (sample.draw >= draw) break;
        visible.push(sample);
      }
      visible.push(point(draw));
      return visible;
    },
    latestSeeds(draw) {
      const seeds: PlaybackSeed[] = [];
      for (let cursor = Math.max(1, draw - 47); cursor <= draw; cursor++) {
        seeds.push({
          draw: cursor,
          seed: run.startingSeed + cursor - 1,
          bucket: run.bucketIndices[cursor - 1]!,
          kept: retainedCounts[cursor]! > retainedCounts[cursor - 1]!,
        });
      }
      return seeds;
    },
  };
}

import {
  changeGenerationJob,
  GenerationEvidenceError,
  GenerationRequestError,
  generationMessage,
  invalidGeneration,
  missingGeneration,
  newGenerationId,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  requireGenerationOwner,
  submitGeneration,
  type GenerationJob,
} from "../runs/client";
import { untracked } from "../runs/draft-runs";
import type { TrackRun } from "../runs/draft-runs";
import { generationRunHash, jobReport } from "../runs/report";
import { resolveLines } from "../round-contract/resolution";
import { fraction } from "../round-contract/allocation-fraction";
import { loadBreakdown } from "./breakdown";
import { decodeAnalysis } from "./evidence";
import { readNaturalEvidence } from "../runs/natural-evidence";
import { approximate, wager, type ScientificNumber } from "./report";
import { readSample, type Draw } from "./sampling";
import type { PreparedSweep, SweepPoint } from "./sweep";

export const sweepNaturalSampleRounds = 1_000;
const naturalSeedDomain = "emotiona-sweep-natural-v1\0";

export type SweepFeatureMetric = {
  readonly path: readonly string[];
  readonly entryProbability: number;
  readonly visitsPerRound: number;
};

export type PointResult = {
  value: string;
  valueLabel?: string;
  status:
    | GenerationJob["state"]
    | "ready"
    | "submitting"
    | "rejected"
    | "unconfirmed";
  id?: string;
  cursor?: number;
  math?: string;
  inputDigest?: string;
  resultDigest?: string;
  assignedRtp?: number;
  targetRtp?: number;
  rtpTargetDelta?: number;
  largestWeight?: number;
  coverage?: number;
  finalHitRate?: number;
  finalVolatility?: number;
  finalFeatures?: readonly SweepFeatureMetric[];
  breakdownIssue?: string;
  naturalSource?: "exact" | "sampled";
  naturalSeed?: string;
  naturalSampleRounds?: number;
  naturalRtp?: number;
  naturalRtpHalfWidth?: number;
  naturalHitRate?: number;
  naturalVolatility?: number;
  naturalFeatureEntryRate?: number;
  naturalSampleIssue?: string;
  issue?: string;
};

const timeout = () => AbortSignal.timeout(30_000);
const linkedSignal = (signal: AbortSignal) =>
  AbortSignal.any([signal, timeout()]);

function scientificValue({ coefficient, exponent }: ScientificNumber): number {
  return coefficient === 0 ? 0 : coefficient * 10 ** exponent;
}

export async function deriveSweepNaturalSeed(studyId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${naturalSeedDomain}${studyId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function summarizeNaturalSample(
  draws: readonly Draw[],
  wagerCost: bigint = wager,
): {
  readonly naturalSource: "sampled";
  readonly naturalSampleRounds: number;
  readonly naturalRtp: number;
  readonly naturalRtpHalfWidth?: number;
  readonly naturalHitRate: number;
  readonly naturalVolatility?: number;
  readonly naturalFeatureEntryRate: number;
} {
  const count = draws.length;
  if (count === 0) {
    return {
      naturalSource: "sampled",
      naturalSampleRounds: 0,
      naturalRtp: 0,
      naturalHitRate: 0,
      naturalFeatureEntryRate: 0,
    };
  }
  let total = 0n;
  let sumOfSquares = 0n;
  let hits = 0;
  let featureRounds = 0;
  for (const draw of draws) {
    total += draw.payout;
    sumOfSquares += draw.payout * draw.payout;
    if (draw.payout > 0n) hits += 1;
    if (draw.featureEntries > 0) featureRounds += 1;
  }
  const wagerUnits = Number(wagerCost > 0n ? wagerCost : wager);
  const naturalRtp = (100 * Number(total)) / count / wagerUnits;
  const naturalHitRate = (100 * hits) / count;
  const naturalFeatureEntryRate = (100 * featureRounds) / count;
  if (count <= 1) {
    return {
      naturalSource: "sampled",
      naturalSampleRounds: count,
      naturalRtp,
      naturalHitRate,
      naturalFeatureEntryRate,
    };
  }
  // Keep the variance numerator exact in BigInt before scaling to wager units.
  const varianceNumerator = BigInt(count) * sumOfSquares - total * total;
  const sampleVariance =
    Number(varianceNumerator) / (count * (count - 1)) / wagerUnits ** 2;
  const sampleSd = Math.sqrt(Math.max(0, sampleVariance));
  const naturalRtpHalfWidth = 1.96 * (sampleSd / Math.sqrt(count)) * 100;
  return {
    naturalSource: "sampled",
    naturalSampleRounds: count,
    naturalRtp,
    naturalRtpHalfWidth,
    naturalHitRate,
    naturalVolatility: sampleSd,
    naturalFeatureEntryRate,
  };
}

async function cancelPoint(id: string, owner: string) {
  try {
    return await changeGenerationJob(id, "cancel", owner, timeout());
  } catch (error) {
    // The worker can publish between a status read and the cancel request.
    if (!(error instanceof GenerationRequestError) || error.status !== 409)
      throw error;
    const job = await readGenerationJob(id, timeout());
    if (job.expiresAt === null) throw error;
    return job;
  }
}

export async function runSweepPoint({
  owner,
  sweep,
  point,
  index,
  studyId,
  sourceMathHash,
  naturalSeed,
  naturalSampleRounds = sweepNaturalSampleRounds,
  gameId,
  track = untracked,
  signal,
  publish,
}: {
  owner: string;
  sweep: PreparedSweep;
  point: SweepPoint;
  index: number;
  studyId: string;
  sourceMathHash: string;
  naturalSeed?: string;
  naturalSampleRounds?: number;
  gameId?: string;
  /** Lists a point submitted without a game as the open draft's run. */
  track?: TrackRun;
  signal: AbortSignal;
  publish: (result: PointResult) => void;
}): Promise<PointResult> {
  const id = newGenerationId();
  const { value, valueLabel } = point;
  const { mathHash } = await resolveLines(point.authoring);
  if (signal.aborted) return { value, valueLabel, status: "ready" };
  const draft: unknown = JSON.parse(point.authoring);
  const submit = () =>
    submitGeneration(
      {
        owner,
        id,
        draft,
        plan: sweep.plan,
        settings: sweep.settings,
        sweep: {
          studyId,
          sourceMathHash,
          parameterKind: sweep.parameter.kind,
          parameterKey: sweep.parameter.key,
          parameterLabel: sweep.parameter.label,
          modeId: sweep.parameter.modeId,
          point: index,
          pointCount: sweep.points.length,
          centerPoint: sweep.centerIndex,
          valueLabel,
          ...(sweep.payoutOnly && { payoutOnly: true }),
        },
        ...(gameId !== undefined ? { gameId } : {}),
      },
      timeout(),
    );
  async function admit() {
    try {
      return await submit();
    } catch (error) {
      if (
        error instanceof GenerationEvidenceError ||
        (error instanceof GenerationRequestError && error.status < 500)
      )
        throw error;
      try {
        await requireGenerationOwner(owner, timeout());
        return await readGenerationJob(id, timeout());
      } catch (recovery) {
        if (!missingGeneration(recovery) || signal.aborted) throw recovery;
        return await submit();
      }
    }
  }
  publish({ value, valueLabel, status: "submitting", id });
  let job;
  try {
    job = await (gameId === undefined ? track(id, admit) : admit());
  } catch (error) {
    if (
      error instanceof GenerationRequestError &&
      error.code === "infeasible_generation"
    )
      return { value, valueLabel, status: "rejected", issue: error.message };
    throw error;
  }
  const bound = job;
  const deadline = performance.now() + 120_000;
  let cancelledForTime = false;
  try {
    for (;;) {
      if (
        job.inputDigest !== bound.inputDigest ||
        job.snapshotHash !== mathHash ||
        job.seedCount !== sweep.settings.seedBudget
      )
        invalidGeneration();
      publish({
        value,
        valueLabel,
        status: job.state,
        id,
        cursor: job.cursor,
        math: job.snapshotHash,
        ...(job.failure && { issue: job.failure }),
      });
      if (job.expiresAt !== null) break;
      if (signal.aborted || performance.now() >= deadline) {
        cancelledForTime = !signal.aborted;
        job = await cancelPoint(id, owner);
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        job = signal.aborted
          ? await cancelPoint(id, owner)
          : await readGenerationJob(id, timeout());
      }
    }
  } catch (error) {
    // The bounded job already has an ID in history even if our connection drops.
    // Best-effort cancellation prevents an abandoned observer from queuing more work.
    await cancelPoint(id, owner).catch(() => undefined);
    throw error;
  }
  const { digest: inputDigest, data: frozen } = await readGenerationInput(
    id,
    timeout(),
    true,
  );
  const base = {
    value,
    valueLabel,
    id,
    cursor: job.cursor,
    math: job.snapshotHash,
    inputDigest,
  };
  if (job.state === "cancelled")
    return {
      ...base,
      status: job.state,
      ...(cancelledForTime && {
        issue: "Cancelled at the two-minute time limit for this point.",
      }),
    };
  const [result, natural] = await Promise.all([
    readGenerationResult(id, timeout(), true),
    readNaturalEvidence(id, timeout()),
  ]);
  await requireGenerationOwner(owner, timeout());
  const report = jobReport(result.data, job, generationRunHash(frozen, job));
  const analysis = decodeAnalysis(
    { inputDigest, resultDigest: result.digest },
    { data: frozen, digest: inputDigest },
    result,
    natural,
  );
  const finalHitRate = 100 * approximate(analysis.final.hit);
  const finalRtp = analysis.final.rtp;
  const plannedRtp = analysis.planned.rtp;
  const gap =
    finalRtp.numerator * plannedRtp.denominator -
    plannedRtp.numerator * finalRtp.denominator;
  const rtpTargetDelta =
    gap === 0n
      ? 0
      : (gap < 0n ? -1 : 1) *
        Math.max(
          Number.MIN_VALUE,
          100 *
            approximate(
              fraction(
                gap < 0n ? -gap : gap,
                finalRtp.denominator * plannedRtp.denominator,
              ),
            ),
        );
  let largestWeight = 0;
  for (const { probability } of analysis.outcomesByOrdinal.values()) {
    largestWeight = Math.max(largestWeight, 100 * approximate(probability));
  }
  const finalVolatility =
    analysis.final.standardDeviation !== null
      ? scientificValue(analysis.final.standardDeviation)
      : undefined;

  let finalFeatures: readonly SweepFeatureMetric[] | undefined;
  let breakdownIssue: string | undefined;
  let sampledNatural:
    | (ReturnType<typeof summarizeNaturalSample> & {
        readonly naturalSeed: string;
      })
    | undefined;
  let naturalSampleIssue: string | undefined;

  if (job.state === "succeeded" && !signal.aborted) {
    const selection = {
      owner,
      run: { id, inputDigest, resultDigest: result.digest },
    };
    const breakdownTask = (async () => {
      try {
        const breakdown = await loadBreakdown(
          selection,
          analysis,
          "",
          linkedSignal(signal),
        );
        finalFeatures = breakdown.features.map((feature) => ({
          path: feature.path,
          entryProbability: 100 * approximate(feature.entryProbability),
          visitsPerRound: approximate(feature.visitsPerRound),
        }));
      } catch (error) {
        if (!signal.aborted) {
          breakdownIssue = generationMessage(error);
        }
      }
    })();

    const sampleTask =
      analysis.natural.method === "enumerated"
        ? Promise.resolve()
        : (async () => {
            try {
              const seed =
                naturalSeed ?? (await deriveSweepNaturalSeed(studyId));
              if (signal.aborted) return;
              const draws = await readSample(
                selection,
                "natural",
                seed,
                naturalSampleRounds,
                linkedSignal(signal),
                { cap: analysis.cap, policy: analysis.maximumReturn?.policy },
              );
              sampledNatural = {
                ...summarizeNaturalSample(draws, analysis.wager),
                naturalSeed: seed,
              };
            } catch (error) {
              if (!signal.aborted) {
                naturalSampleIssue = generationMessage(error);
              }
            }
          })();

    await Promise.all([breakdownTask, sampleTask]);
  }

  const exactNatural =
    analysis.natural.method === "enumerated"
      ? {
          naturalSource: "exact" as const,
          naturalRtp: 100 * approximate(analysis.natural.summary.rtp),
          naturalHitRate: 100 * approximate(analysis.natural.summary.hit),
          ...(analysis.natural.summary.standardDeviation !== null && {
            naturalVolatility: scientificValue(
              analysis.natural.summary.standardDeviation,
            ),
          }),
        }
      : undefined;

  return {
    ...base,
    status: job.state,
    resultDigest: result.digest,
    assignedRtp: report.assignedRtp,
    targetRtp: 100 * approximate(analysis.planned.rtp),
    rtpTargetDelta,
    ...(analysis.retained > 0 && { largestWeight }),
    coverage: 100 - report.missingProbability,
    finalHitRate,
    ...(finalVolatility !== undefined && { finalVolatility }),
    ...(finalFeatures !== undefined && { finalFeatures }),
    ...(breakdownIssue !== undefined && { breakdownIssue }),
    ...(exactNatural ?? sampledNatural),
    ...(naturalSampleIssue !== undefined && { naturalSampleIssue }),
    ...(job.failure && { issue: job.failure }),
  };
}

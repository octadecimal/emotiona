import {
  changeGenerationJob,
  GenerationEvidenceError,
  GenerationRequestError,
  invalidGeneration,
  missingGeneration,
  newGenerationId,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  requireGenerationOwner,
  submitGeneration,
  type GenerationJob,
} from "../generation/client";
import { generationRunHash, jobReport } from "../generation/report";
import { resolveLines } from "../round-contract/resolution";
import { approximate } from "./report";
import { decodeAnalysis } from "./evidence";
import { readNaturalEvidence } from "./read-run";
import type { PreparedSweep, SweepPoint } from "./sweep";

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
  coverage?: number;
  naturalRtp?: number;
  issue?: string;
};

const timeout = () => AbortSignal.timeout(30_000);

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
  gameId,
  signal,
  publish,
}: {
  owner: string;
  sweep: PreparedSweep;
  point: SweepPoint;
  index: number;
  studyId: string;
  sourceMathHash: string;
  gameId?: string;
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
  publish({ value, valueLabel, status: "submitting", id });
  let job;
  try {
    job = await submit();
  } catch (error) {
    if (
      error instanceof GenerationRequestError &&
      error.code === "infeasible_generation"
    )
      return { value, valueLabel, status: "rejected", issue: error.message };
    if (
      error instanceof GenerationEvidenceError ||
      (error instanceof GenerationRequestError && error.status < 500)
    )
      throw error;
    try {
      await requireGenerationOwner(owner, timeout());
      job = await readGenerationJob(id, timeout());
    } catch (recovery) {
      if (!missingGeneration(recovery) || signal.aborted) throw recovery;
      job = await submit();
    }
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
  return {
    ...base,
    status: job.state,
    resultDigest: result.digest,
    assignedRtp: report.assignedRtp,
    coverage: 100 - report.missingProbability,
    ...(analysis.natural.method === "enumerated" && {
      naturalRtp: 100 * approximate(analysis.natural.summary.rtp),
    }),
    ...(job.failure && { issue: job.failure }),
  };
}

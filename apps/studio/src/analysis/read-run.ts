import { reportUnauthenticated } from "../auth/client";
import {
  jobIdPattern,
  generationRecord,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  requireGenerationOwner,
} from "../generation/client";
import type { SavedGenerationRun } from "../generation/selection";
import { decodeAnalysis } from "./evidence";

export async function readNaturalEvidence(id: string, signal: AbortSignal) {
  if (!jobIdPattern.test(id)) throw new Error("Invalid generation result ID.");
  const response = await fetch(`/api/generation/jobs/${id}/analysis`, {
    signal,
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  if (!response.ok)
    throw new Error("The selected run evidence is unavailable.");
  const data: unknown = await response.json();
  return data;
}

export async function readAnalysisRun(
  run: SavedGenerationRun,
  owner: string,
  signal: AbortSignal,
  verifyBytes = false,
) {
  await requireGenerationOwner(owner, signal);
  const [input, result, natural, job] = await Promise.all([
    readGenerationInput(run.id, signal, verifyBytes),
    readGenerationResult(run.id, signal, verifyBytes),
    readNaturalEvidence(run.id, signal),
    verifyBytes ? readGenerationJob(run.id, signal) : null,
  ]);
  if (
    job &&
    (!job.expiresAt ||
      job.snapshotHash !== generationRecord(input.data).snapshotHash)
  )
    throw new Error("The comparison evidence no longer matches this run.");
  await requireGenerationOwner(owner, signal);
  return {
    analysis: decodeAnalysis(run, input, result, natural),
    input,
    result,
  };
}

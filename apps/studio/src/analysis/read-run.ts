import { readNaturalEvidence } from "../runs/natural-evidence";
import {
  generationRecord,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  requireGenerationOwner,
} from "../runs/client";
import type { SavedGenerationRun } from "../runs/selection";
import { decodeAnalysis } from "./evidence";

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

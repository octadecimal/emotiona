import { reportUnauthenticated } from "../auth/client";
import { jobIdPattern } from "./client";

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

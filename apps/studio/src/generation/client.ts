import { reportUnauthenticated } from "../auth/client";
import { blockerText } from "../targets/feasibility-client";

const jobs = "/api/generation/jobs";
export const jobIdPattern = /^[a-f0-9]{32}$/u;
export const digestPattern = /^[a-f0-9]{64}$/u;
const states = [
  "queued",
  "running",
  "paused",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export class GenerationRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function invalidGeneration(): never {
  throw new Error("Studio received invalid generation evidence.");
}

export function generationRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    invalidGeneration();
  return input as Record<string, unknown>;
}

export function isCount(
  input: unknown,
  limit = Number.MAX_SAFE_INTEGER,
): input is number {
  return (
    typeof input === "number" &&
    Number.isSafeInteger(input) &&
    input >= 0 &&
    input <= limit
  );
}

export function newGenerationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function path(id: string) {
  if (!jobIdPattern.test(id)) invalidGeneration();
  return `${jobs}/${id}`;
}

async function request(url: string, signal: AbortSignal, body?: object) {
  const response = await fetch(
    url,
    body === undefined
      ? { signal }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        },
  );
  if (response.ok) return response;
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  let message = "Could not reach generation. Try again.";
  const data: unknown = await response.json().catch(() => null);
  if (data && typeof data === "object" && "error" in data) {
    const error = data.error;
    if (
      error &&
      typeof error === "object" &&
      "message" in error &&
      typeof error.message === "string"
    ) {
      message = error.message;
      if (
        "code" in error &&
        error.code === "infeasible_generation" &&
        "blockers" in data &&
        Array.isArray(data.blockers)
      ) {
        const blockers: unknown[] = data.blockers;
        message = [message, ...blockers.slice(0, 8).map(blockerText)].join(" ");
      }
    }
  }
  throw new GenerationRequestError(response.status, message);
}

async function jobRequest(
  url: string,
  expectedId: string,
  signal: AbortSignal,
  body?: object,
) {
  const response = await request(url, signal, body);
  const {
    id,
    state,
    cursor,
    seedCount,
    inputDigest,
    snapshotHash,
    expiresAt,
    failure,
  } = generationRecord(await response.json());
  const phase = states.find((value) => value === state);
  if (
    id !== expectedId ||
    !phase ||
    !isCount(seedCount, 4096) ||
    seedCount === 0 ||
    !isCount(cursor, seedCount) ||
    typeof inputDigest !== "string" ||
    !digestPattern.test(inputDigest) ||
    typeof snapshotHash !== "string" ||
    !digestPattern.test(snapshotHash) ||
    (expiresAt !== null && !isCount(expiresAt)) ||
    (failure !== null && typeof failure !== "string")
  )
    invalidGeneration();
  return {
    id,
    state: phase,
    cursor,
    seedCount,
    inputDigest,
    snapshotHash,
    expiresAt,
    failure,
  };
}

export type GenerationJob = Awaited<ReturnType<typeof jobRequest>>;

export function readGenerationJob(id: string, signal: AbortSignal) {
  return jobRequest(path(id), id, signal);
}

export type GenerationSettings = {
  seedPrefix: number[];
  seedBudget: number;
  maxRetained: number;
  evidenceSeeds: number;
  enumerationLimit: number;
};

export function submitGeneration(
  input: {
    owner: string;
    id: string;
    draft: unknown;
    plan: object;
    settings: GenerationSettings;
  },
  signal: AbortSignal,
) {
  return jobRequest(jobs, input.id, signal, {
    version: 1,
    driver: "lines-generation-v1",
    ...input,
  });
}

export function changeGenerationJob(
  id: string,
  action: "pause" | "resume" | "cancel",
  owner: string,
  signal: AbortSignal,
) {
  return jobRequest(`${path(id)}/${action}`, id, signal, { owner });
}

export function extendGenerationJob(
  source: string,
  input: { owner: string; id: string; seedBudget: number; maxRetained: number },
  signal: AbortSignal,
) {
  return jobRequest(`${path(source)}/extend`, input.id, signal, input);
}

async function readArtifact(
  id: string,
  kind: "input" | "result" | "progress",
  signal: AbortSignal,
) {
  const response = await request(`${path(id)}/${kind}`, signal);
  const digest = /^"([a-f0-9]{64})"$/u.exec(
    response.headers.get("ETag") ?? "",
  )?.[1];
  if (!digest || !digestPattern.test(digest)) invalidGeneration();
  const data: unknown = await response.json();
  return { data, digest };
}

export function readGenerationInput(id: string, signal: AbortSignal) {
  return readArtifact(id, "input", signal);
}

export function readGenerationResult(id: string, signal: AbortSignal) {
  return readArtifact(id, "result", signal);
}

export function readGenerationProgress(id: string, signal: AbortSignal) {
  return readArtifact(id, "progress", signal);
}

export function missingGeneration(error: unknown) {
  return error instanceof GenerationRequestError && error.status === 404;
}

export function generationMessage(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "Could not reach generation. Try again.";
}

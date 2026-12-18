import {
  changeGenerationJob,
  GenerationEvidenceError,
  GenerationOwnerError,
  GenerationRequestError,
  missingGeneration,
  newGenerationId,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  submitGeneration,
  type GenerationSettings,
} from "../generation/client";
import type { GenerationReport } from "../generation/report";
import {
  verifyGenerationSelection,
  type SavedGenerationRun,
} from "../generation/selection";
import { linesAuthoringJson } from "../studio-preview/lines-draft";
import {
  orchardFreeSpins,
  orchardFreeSpinsTourSeedPrefix,
} from "../studio-preview/orchard-free-spins";
import { feasibilityPlan } from "../targets/feasibility-client";
import { buildAllocationLedger } from "../targets/lines-allocation";
import {
  registerTourEphemeralJob,
  unregisterTourEphemeralJob,
} from "./ephemeral-jobs";

export interface TourSandboxGenerationSelection {
  readonly owner: string;
  readonly current: SavedGenerationRun | null;
  readonly report: GenerationReport | null;
  readonly saved?: readonly SavedGenerationRun[] | undefined;
  readonly select: (
    run: SavedGenerationRun | null,
    report?: GenerationReport,
  ) => void;
}

export interface TourSandboxRun {
  readonly run: SavedGenerationRun;
  readonly report: GenerationReport;
}

interface CachedTourSandboxRun extends TourSandboxRun {
  readonly owner: string;
}

const POLL_INTERVAL_MS = 200;
const TOUR_PREVIEW_SEED_BUDGET = 512;
const TOUR_PREVIEW_MAX_RETAINED = 512;

let cachedRun: CachedTourSandboxRun | null = null;
let verifiedActiveRun: {
  readonly owner: string;
  readonly runId: string;
} | null = null;

export function clearTourSandboxRunCache(): void {
  cachedRun = null;
  verifiedActiveRun = null;
}

function isExpiredOrStaleRunError(error: unknown): boolean {
  if (missingGeneration(error)) return true;
  if (error instanceof GenerationRequestError && error.status === 410) {
    return true;
  }
  if (error instanceof GenerationEvidenceError) return true;
  if (
    error instanceof Error &&
    error.message === "This saved result no longer matches its generation job."
  ) {
    return true;
  }
  return false;
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function waitPollInterval(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, POLL_INTERVAL_MS);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function cancelJobQuietly(id: string, owner: string): Promise<void> {
  return changeGenerationJob(
    id,
    "cancel",
    owner,
    AbortSignal.timeout(5_000),
  ).then(
    () => undefined,
    () => undefined,
  );
}

async function tryVerifyLive(
  run: SavedGenerationRun,
  owner: string,
  signal: AbortSignal,
): Promise<GenerationReport | null> {
  try {
    return await verifyGenerationSelection(run, owner, signal);
  } catch (error) {
    if (
      signal.aborted ||
      error instanceof GenerationOwnerError ||
      (error instanceof GenerationRequestError && error.status === 401)
    ) {
      throw error;
    }
    if (isExpiredOrStaleRunError(error)) {
      return null;
    }
    throw error;
  }
}

export async function ensureTourSandboxRun(
  owner: string,
  generationSelection: TourSandboxGenerationSelection,
  signal: AbortSignal,
): Promise<TourSandboxRun> {
  if (signal.aborted) throw abortError();

  // 1. Reuse the currently active generation selection if it is still live.
  const activeRun = generationSelection.current;
  if (activeRun && generationSelection.report) {
    if (
      verifiedActiveRun?.owner === owner &&
      verifiedActiveRun.runId === activeRun.id
    ) {
      cachedRun = { owner, run: activeRun, report: generationSelection.report };
      return { run: activeRun, report: generationSelection.report };
    }
    const verified = await tryVerifyLive(activeRun, owner, signal);
    if (signal.aborted) throw abortError();
    if (verified) {
      cachedRun = { owner, run: activeRun, report: verified };
      verifiedActiveRun = { owner, runId: activeRun.id };
      return { run: activeRun, report: verified };
    }
    if (cachedRun?.owner === owner && cachedRun.run.id === activeRun.id) {
      cachedRun = null;
    }
  }

  // 2. Reuse a saved run already generated in this tour session if still live.
  const latestSaved = generationSelection.saved?.[0];
  if (latestSaved && latestSaved.id !== activeRun?.id) {
    const verified = await tryVerifyLive(latestSaved, owner, signal);
    if (signal.aborted) throw abortError();
    if (verified) {
      cachedRun = { owner, run: latestSaved, report: verified };
      verifiedActiveRun = { owner, runId: latestSaved.id };
      generationSelection.select(latestSaved, verified);
      return { run: latestSaved, report: verified };
    }
  }

  // 3. Otherwise reuse the in-memory cached ephemeral tour run if still live.
  if (cachedRun && cachedRun.owner === owner) {
    const candidate = cachedRun.run;
    const verified = await tryVerifyLive(candidate, owner, signal);
    if (signal.aborted) throw abortError();
    if (verified) {
      cachedRun = { owner, run: candidate, report: verified };
      verifiedActiveRun = { owner, runId: candidate.id };
      generationSelection.select(candidate, verified);
      return { run: candidate, report: verified };
    }
    cachedRun = null;
  }

  // 3. Submit a fresh deterministic 512/512 Preview ephemeral run on canonical Orchard Free Spins.
  cachedRun = null;
  const id = newGenerationId();
  const authoring: unknown = JSON.parse(linesAuthoringJson(orchardFreeSpins));
  const plan = feasibilityPlan(buildAllocationLedger(orchardFreeSpins.targets));
  const settings: GenerationSettings = {
    seedPrefix: [...orchardFreeSpinsTourSeedPrefix],
    seedBudget: TOUR_PREVIEW_SEED_BUDGET,
    maxRetained: TOUR_PREVIEW_MAX_RETAINED,
    evidenceSeeds: Math.min(64, TOUR_PREVIEW_SEED_BUDGET),
    enumerationLimit: 10_000,
    retentionPolicy: "per-bucket",
  };

  let submitted = false;
  let cancelled = false;
  const cancelOnce = () => {
    if (cancelled) return Promise.resolve();
    cancelled = true;
    return cancelJobQuietly(id, owner);
  };
  const unregister = registerTourEphemeralJob(id, cancelOnce);
  const onAbort = () => {
    unregister();
    if (submitted) {
      void cancelOnce();
    }
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    let job = await submitGeneration(
      {
        owner,
        id,
        draft: authoring,
        plan,
        settings,
        ephemeral: true,
      },
      signal,
    );
    submitted = true;

    while (job.expiresAt === null) {
      if (signal.aborted) throw abortError();
      await waitPollInterval(signal);
      if (signal.aborted) throw abortError();
      job = await readGenerationJob(id, signal);
    }

    if (signal.aborted) throw abortError();
    if (job.state === "cancelled") {
      throw new Error("The tour generation run was cancelled.");
    }
    if (job.state === "failed") {
      throw new Error("The tour generation run failed before completing.");
    }

    const [input, result] = await Promise.all([
      readGenerationInput(id, signal),
      readGenerationResult(id, signal),
    ]);
    if (signal.aborted) throw abortError();

    const run: SavedGenerationRun = {
      id,
      inputDigest: input.digest,
      resultDigest: result.digest,
    };
    const report = await verifyGenerationSelection(run, owner, signal);
    if (signal.aborted) throw abortError();

    unregister();
    unregisterTourEphemeralJob(id);
    cachedRun = { owner, run, report };
    verifiedActiveRun = { owner, runId: run.id };
    generationSelection.select(run, report);
    return { run, report };
  } catch (error) {
    unregister();
    unregisterTourEphemeralJob(id);
    if (submitted && signal.aborted) {
      void cancelOnce();
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

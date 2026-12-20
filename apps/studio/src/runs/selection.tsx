import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  digestPattern,
  jobIdPattern,
  readGenerationInput,
  readGenerationJob,
  readGenerationResult,
  requireGenerationOwner,
} from "./client";
import {
  generationRunHash,
  jobReport,
  lacksKeptSplits,
  readKeptSplits,
} from "./report";
import type { GenerationReport } from "./report";
import { readRunDraft, type RunDraftIdentity } from "./draft-identity";
import type { GenerationStorageMode } from "./live-state";

export interface SavedGenerationRun {
  id: string;
  /** SHA-256 of the artifact bytes from the strong /input ETag. */
  inputDigest: string;
  /** SHA-256 of the artifact bytes from the strong /result ETag. */
  resultDigest: string;
}

type Stored = { runs: readonly SavedGenerationRun[]; selected: string | null };

function isSavedRun(value: unknown): value is SavedGenerationRun {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    jobIdPattern.test(value.id) &&
    "inputDigest" in value &&
    typeof value.inputDigest === "string" &&
    digestPattern.test(value.inputDigest) &&
    "resultDigest" in value &&
    typeof value.resultDigest === "string" &&
    digestPattern.test(value.resultDigest)
  );
}

function load(key: string): Stored {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      stored &&
      typeof stored === "object" &&
      "runs" in stored &&
      Array.isArray(stored.runs)
    ) {
      const runs: unknown[] = stored.runs;
      return {
        runs: runs.slice(0, 16).filter(isSavedRun),
        selected:
          "selected" in stored && typeof stored.selected === "string"
            ? stored.selected
            : null,
      };
    }
  } catch {
    // Storage may be unavailable in this browser.
  }
  return { runs: [], selected: null };
}

type Selection = {
  owner: string;
  storage: GenerationStorageMode;
  current: SavedGenerationRun | null;
  report: GenerationReport | null;
  frozen?: RunDraftIdentity | null | undefined;
  /** False while a stored selection is still being verified on page open. */
  settled?: boolean | undefined;
  saved: readonly SavedGenerationRun[];
  select: (run: SavedGenerationRun | null, report?: GenerationReport) => void;
  remember: (run: SavedGenerationRun) => void;
};

const GenerationSelection = createContext<Selection | null>(null);

export function useGenerationSelection() {
  return useContext(GenerationSelection);
}

function include(runs: readonly SavedGenerationRun[], run: SavedGenerationRun) {
  return [run, ...runs.filter(({ id }) => id !== run.id)].slice(0, 16);
}

export async function verifyGenerationSelection(
  run: SavedGenerationRun,
  owner: string,
  signal: AbortSignal,
) {
  return (await verifyGenerationArtifacts(run, owner, signal)).report;
}

export async function verifyGenerationArtifacts(
  run: SavedGenerationRun,
  owner: string,
  signal: AbortSignal,
) {
  await requireGenerationOwner(owner, signal);
  const [job, input, result] = await Promise.all([
    readGenerationJob(run.id, signal),
    readGenerationInput(run.id, signal),
    readGenerationResult(run.id, signal),
  ]);
  if (
    !job.expiresAt ||
    input.digest !== run.inputDigest ||
    result.digest !== run.resultDigest
  ) {
    throw new Error("This saved result no longer matches its generation job.");
  }
  await requireGenerationOwner(owner, signal);
  return {
    job,
    input,
    result,
    report: jobReport(result.data, job, generationRunHash(input.data, job)),
  };
}

export function GenerationSelectionProvider({
  owner,
  storage = "persistent",
  children,
}: {
  owner: string;
  storage?: GenerationStorageMode;
  children: ReactNode;
}) {
  const key = `emotiona:generation-results:${owner}`;
  const [stored, setStored] = useState<Stored>(() =>
    storage === "memory" ? { runs: [], selected: null } : load(key),
  );
  const [restore] = useState(() =>
    stored.runs.find(({ id }) => id === stored.selected),
  );
  const [selection, setSelection] = useState<{
    run: SavedGenerationRun | null;
    report?: GenerationReport;
    frozen?: RunDraftIdentity | null;
  } | null>(null);

  useEffect(() => {
    const run = selection === null ? restore : selection.run;
    if (!run || (selection?.report && selection.frozen !== undefined)) return;
    const request = new AbortController();
    void verifyGenerationArtifacts(run, owner, request.signal)
      .then(({ report, input }) => {
        if (!request.signal.aborted) {
          const frozen = readRunDraft(input.data);
          setSelection((previous) =>
            previous === selection ? { run, report, frozen } : previous,
          );
        }
      })
      .catch(() => {
        // A disconnected or expired selection can be reopened from Saved results.
        if (!request.signal.aborted && selection === null) {
          setSelection((previous) =>
            previous === null ? { run: null, frozen: null } : previous,
          );
        }
      });
    return () => request.abort();
  }, [owner, restore, selection]);

  useEffect(() => {
    if (!selection?.run || !selection.report) return;
    const { run, report, frozen } = selection;
    if (!lacksKeptSplits(report)) return;
    const request = new AbortController();
    void readKeptSplits(report, run, request.signal)
      .then((nextReport) => {
        if (!request.signal.aborted)
          setSelection((previous) =>
            previous === selection
              ? {
                  run,
                  report: nextReport,
                  ...(frozen !== undefined ? { frozen } : {}),
                }
              : previous,
          );
      })
      .catch(() => {
        // The result stands without its splits.
      });
    return () => request.abort();
  }, [selection]);

  useEffect(() => {
    if (storage === "memory") return;
    try {
      localStorage.setItem(key, JSON.stringify(stored));
    } catch {
      // The selection still works in this page.
    }
  }, [key, storage, stored]);

  const settled = selection !== null || !restore;

  return (
    <GenerationSelection.Provider
      value={{
        owner,
        storage,
        current: selection?.run ?? null,
        report: selection?.report ?? null,
        frozen: selection?.frozen ?? null,
        settled,
        saved: stored.runs,
        remember: (run) =>
          setStored((previous) =>
            previous.runs.some(({ id }) => id === run.id)
              ? previous
              : { ...previous, runs: include(previous.runs, run) },
          ),
        select: (run, report) => {
          setSelection({
            run,
            ...(report ? { report } : {}),
            ...(run === null ? { frozen: null } : {}),
          });
          setStored((previous) => ({
            runs: run ? include(previous.runs, run) : previous.runs,
            selected: run?.id ?? null,
          }));
        },
      }}
    >
      {children}
    </GenerationSelection.Provider>
  );
}

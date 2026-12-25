import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import type { RunDraftIdentity } from "./draft-identity";
import { useDeletedGame, useLinkedRuns, useOwnRun } from "./draft-runs";
import type { HistoryRun, requestHistory } from "./history";
import type { KeepRun } from "./run-keep";
import type { GenerationStorageMode } from "./live-state";

export interface SavedGenerationRun {
  id: string;
  /** SHA-256 of the artifact bytes from the strong /input ETag. */
  inputDigest: string;
  /** SHA-256 of the artifact bytes from the strong /result ETag. */
  resultDigest: string;
  /** Optional validated creation time (Unix seconds or ms) for recognizable labels. */
  createdAt?: number | undefined;
  /** Optional proven seed budget for recognizable labels. */
  seedBudget?: number | undefined;
  /** Optional actual retained rounds for recognizable labels. */
  retained?: number | undefined;
}

export type RecoveryStatus = "idle" | "checking" | "matched" | "none" | "error";

export interface SelectRunOptions {
  /** Pre-verified frozen draft identity if already read. */
  readonly frozen?: RunDraftIdentity | null | undefined;
}

type Stored = { runs: readonly SavedGenerationRun[]; selected: string | null };

function optionalCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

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

function normalizeSavedRun(value: SavedGenerationRun): SavedGenerationRun {
  const createdAt = optionalCount(value.createdAt);
  const seedBudget = optionalCount(value.seedBudget);
  const retained = optionalCount(value.retained);
  return {
    id: value.id,
    inputDigest: value.inputDigest,
    resultDigest: value.resultDigest,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(seedBudget !== undefined ? { seedBudget } : {}),
    ...(retained !== undefined ? { retained } : {}),
  };
}

function mergeRunMetadata(
  run: SavedGenerationRun,
  report?: GenerationReport | null,
  historyRun?: HistoryRun | null,
): SavedGenerationRun {
  const createdAt = run.createdAt ?? historyRun?.createdAt;
  const seedBudget = run.seedBudget ?? report?.seedBudget ?? historyRun?.seeds;
  const retained = run.retained ?? report?.retained;
  return normalizeSavedRun({
    ...run,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(seedBudget !== undefined ? { seedBudget } : {}),
    ...(retained !== undefined ? { retained } : {}),
  });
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
        runs: runs.slice(0, 16).filter(isSavedRun).map(normalizeSavedRun),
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

/** The saved game history gives a run, or why it is not known. */
export type RunLink =
  "loading" | "unknown" | { readonly gameId: string | null };

type RunLinks = ReadonlyMap<string, Exclude<RunLink, string>>;

type LoadedHistory = Awaited<ReturnType<typeof requestHistory>>;

/** A reload can add or change a link, but never takes a known one away. */
function withLinks(links: RunLinks, runs: readonly HistoryRun[]): RunLinks {
  if (!runs.length) return links;
  const next = new Map(links);
  for (const { id, associatedGameId } of runs)
    next.set(id, { gameId: associatedGameId });
  return next;
}

type Selection = {
  owner: string;
  storage: GenerationStorageMode;
  current: SavedGenerationRun | null;
  report: GenerationReport | null;
  /** Undefined until the run is read, and null when it cannot be. */
  frozen?: RunDraftIdentity | null | undefined;
  /** What history says about the selected run. */
  runLink?: RunLink | undefined;
  /** False while a stored or saved-game selection is still being verified on open. */
  settled?: boolean | undefined;
  /** Status of automatic saved-game result recovery. */
  recoveryStatus?: RecoveryStatus | undefined;

  /** Account-wide generation history runs when loaded. */
  historyRuns?: readonly HistoryRun[] | undefined;
  saved: readonly SavedGenerationRun[];
  select: (
    run: SavedGenerationRun | null,
    report?: GenerationReport,
    options?: SelectRunOptions,
  ) => void;
  remember: (run: SavedGenerationRun) => void;
  retryRecovery?: (() => void) | undefined;
  refreshHistory?: (() => void) | undefined;
  /** Server time minus browser time, from the latest history response. */
  clockOffset?: number | null | undefined;
  /** Identifies the latest history response. */
  historyLoad?: number | undefined;
  /** Keeps or releases a result. Absent when results stay in memory. */
  keepRun?: KeepRun | undefined;
  /** Rises after each keep or release, so other lists reload. */
  keepCount?: number | undefined;
};

const GenerationSelection = createContext<Selection | null>(null);

export function useGenerationSelection() {
  return useContext(GenerationSelection);
}

function include(runs: readonly SavedGenerationRun[], run: SavedGenerationRun) {
  const existing = runs.find(({ id }) => id === run.id);
  const merged = existing
    ? normalizeSavedRun({
        ...existing,
        ...run,
        createdAt: run.createdAt ?? existing.createdAt,
        seedBudget: run.seedBudget ?? existing.seedBudget,
        retained: run.retained ?? existing.retained,
      })
    : normalizeSavedRun(run);
  return [merged, ...runs.filter(({ id }) => id !== run.id)].slice(0, 16);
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

interface ActiveSelectionState {
  readonly scope: string | undefined;
  readonly run: SavedGenerationRun | null;
  readonly report?: GenerationReport | undefined;
  readonly frozen?: RunDraftIdentity | null | undefined;

  readonly deliberate: boolean;
}

const maxAutoRecoveryCandidates = 5;

function draftIdentitiesMatch(
  a: RunDraftIdentity | null | undefined,
  b: RunDraftIdentity | null | undefined,
): boolean {
  return Boolean(
    a &&
    b &&
    a.mathHash === b.mathHash &&
    a.payoutPlan !== null &&
    a.payoutPlan === b.payoutPlan,
  );
}

export function GenerationSelectionProvider({
  owner,
  storage = "persistent",
  draftScopeKey,
  savedGameId,
  resolveCurrentDraft,
  children,
}: {
  owner: string;
  storage?: GenerationStorageMode;
  /** Unique per open draft instance. Switching drafts clears the active selection immediately. */
  draftScopeKey?: string | undefined;
  /** Saved game UUID for the open draft, if it was opened from or saved to the library. */
  savedGameId?: string | undefined;
  /** Resolves the math + payout plan identity of the currently open draft. */
  resolveCurrentDraft?:
    ((signal: AbortSignal) => Promise<RunDraftIdentity | null>) | undefined;
  children: ReactNode;
}) {
  const key = `emotiona:generation-results:${owner}`;
  const isDraftScoped = draftScopeKey !== undefined;
  const [stored, setStored] = useState<Stored>(() =>
    storage === "memory" ? { runs: [], selected: null } : load(key),
  );
  const [restore] = useState(() =>
    isDraftScoped
      ? undefined
      : stored.runs.find(({ id }) => id === stored.selected),
  );

  // Track which savedGameId was present when the current draft scope opened.
  // If a new unsaved draft is saved for the first time, its draftScopeKey stays
  // the same, so we preserve its explicit pick without triggering auto-recovery.
  const [scopeMeta, setScopeMeta] = useState(() => ({
    scope: draftScopeKey,
    initialSavedGameId: savedGameId,
  }));
  const [selection, setSelection] = useState<ActiveSelectionState | null>(() =>
    isDraftScoped
      ? savedGameId && storage !== "memory" && resolveCurrentDraft
        ? null
        : {
            scope: draftScopeKey,
            run: null,
            frozen: null,

            deliberate: false,
          }
      : null,
  );
  const [recoveryStatus, setRecoveryStatus] = useState<RecoveryStatus>(() =>
    isDraftScoped && savedGameId && storage !== "memory" && resolveCurrentDraft
      ? "checking"
      : "idle",
  );
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [{ runs: historyRuns, clockOffset, load: historyLoad }, setHistory] =
    useState<{
      readonly runs: readonly HistoryRun[];
      readonly clockOffset: number | null;
      readonly load?: number;
    }>({ runs: [], clockOffset: null });
  const [links, setLinks] = useState<RunLinks>(() => new Map());
  const receiveHistory = useCallback((history: LoadedHistory) => {
    setHistory(history);
    setLinks((previous) => withLinks(previous, history.runs));
  }, []);
  /** Runs whose link this draft has already looked for. */
  const [linkLoads, setLinkLoads] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [keepCount, setKeepCount] = useState(0);
  const [historyTick, setHistoryTick] = useState(0);
  const linkedRuns = useLinkedRuns();
  const deliberateScopeRef = useRef<string | undefined>(undefined);
  const resolveCurrentDraftRef = useRef(resolveCurrentDraft);
  resolveCurrentDraftRef.current = resolveCurrentDraft;
  const hasResolveCurrentDraft = Boolean(resolveCurrentDraft);

  // Synchronously clear active selection when switching drafts so B never renders A's pick.
  if (isDraftScoped && scopeMeta.scope !== draftScopeKey) {
    const shouldRecover = Boolean(
      savedGameId && storage !== "memory" && resolveCurrentDraft,
    );
    setScopeMeta({ scope: draftScopeKey, initialSavedGameId: savedGameId });
    setSelection(
      shouldRecover
        ? null
        : {
            scope: draftScopeKey,
            run: null,
            frozen: null,

            deliberate: false,
          },
    );
    setRecoveryStatus(shouldRecover ? "checking" : "idle");
    setLinkLoads(new Set());
    deliberateScopeRef.current = undefined;
  }

  const effectiveSelection =
    isDraftScoped && selection && selection.scope !== draftScopeKey
      ? null
      : selection;

  // Automatic saved-game recovery when opening a saved game in a draft scope.
  const initialSavedGameId =
    scopeMeta.scope === draftScopeKey
      ? scopeMeta.initialSavedGameId
      : savedGameId;
  const shouldAutoRecover = Boolean(
    isDraftScoped &&
    initialSavedGameId &&
    storage !== "memory" &&
    hasResolveCurrentDraft,
  );

  // Set once recovery selects a result, which later links must not replace.
  const recoveredRef = useRef<string | undefined>(undefined);
  const recoveryKey = `${draftScopeKey}:${recoveryAttempt}`;

  useEffect(() => {
    const resolveDraft = resolveCurrentDraftRef.current;
    if (!shouldAutoRecover || !initialSavedGameId || !resolveDraft) {
      return;
    }
    if (
      deliberateScopeRef.current === draftScopeKey ||
      recoveredRef.current === recoveryKey
    ) {
      return;
    }
    const request = new AbortController();
    const { signal } = request;
    // Look again quietly after runs are linked, so the view in use stays open.
    setRecoveryStatus((status) => (status === "none" ? status : "checking"));

    void (async () => {
      try {
        const [{ requestHistory }, { readRunDraft }] = await Promise.all([
          import("./history"),
          import("./draft-identity"),
        ]);
        const [history, currentIdentity] = await Promise.all([
          requestHistory(signal),
          resolveDraft(signal),
        ]);
        if (signal.aborted || deliberateScopeRef.current === draftScopeKey) {
          return;
        }
        receiveHistory(history);

        if (!currentIdentity) {
          setRecoveryStatus("none");
          setSelection((prev) =>
            prev?.deliberate && prev.scope === draftScopeKey
              ? prev
              : {
                  scope: draftScopeKey,
                  run: null,
                  frozen: null,

                  deliberate: false,
                },
          );
          return;
        }

        const candidates = history.runs
          .filter(
            (run): run is HistoryRun & { input: string; result: string } =>
              run.associatedGameId === initialSavedGameId &&
              run.available &&
              run.state === "succeeded" &&
              run.input !== null &&
              run.result !== null &&
              run.math === currentIdentity.mathHash,
          )
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, maxAutoRecoveryCandidates);

        for (const candidate of candidates) {
          if (signal.aborted || deliberateScopeRef.current === draftScopeKey) {
            return;
          }
          try {
            const candidateRun: SavedGenerationRun = {
              id: candidate.id,
              inputDigest: candidate.input,
              resultDigest: candidate.result,
              createdAt: candidate.createdAt,
              seedBudget: candidate.seeds,
            };
            const verified = await verifyGenerationArtifacts(
              candidateRun,
              owner,
              signal,
            );
            if (
              signal.aborted ||
              deliberateScopeRef.current === draftScopeKey
            ) {
              return;
            }
            const frozen = readRunDraft(verified.input.data);
            const usable =
              verified.report.missingKeys === 0 &&
              verified.report.shortfalls.length === 0 &&
              draftIdentitiesMatch(frozen, currentIdentity);
            if (usable) {
              const enriched = mergeRunMetadata(
                candidateRun,
                verified.report,
                candidate,
              );
              setStored((previous) => ({
                runs: include(previous.runs, enriched),
                selected: previous.selected,
              }));
              setSelection((prev) =>
                prev?.deliberate && prev.scope === draftScopeKey
                  ? prev
                  : {
                      scope: draftScopeKey,
                      run: enriched,
                      report: verified.report,
                      frozen,

                      deliberate: false,
                    },
              );
              recoveredRef.current = recoveryKey;
              setRecoveryStatus("matched");
              return;
            }
          } catch {
            // Candidate expired or failed verification; try the next candidate.
          }
        }

        if (signal.aborted || deliberateScopeRef.current === draftScopeKey) {
          return;
        }
        setRecoveryStatus("none");
        setSelection((prev) =>
          prev?.deliberate && prev.scope === draftScopeKey
            ? prev
            : {
                scope: draftScopeKey,
                run: null,
                frozen: null,

                deliberate: false,
              },
        );
      } catch {
        if (signal.aborted || deliberateScopeRef.current === draftScopeKey) {
          return;
        }
        // Fail closed on network/history errors.
        setRecoveryStatus("error");
        setSelection((prev) =>
          prev?.deliberate && prev.scope === draftScopeKey
            ? prev
            : {
                scope: draftScopeKey,
                run: null,
                frozen: null,

                deliberate: false,
              },
        );
      }
    })();

    return () => request.abort();
  }, [
    draftScopeKey,
    initialSavedGameId,
    linkedRuns,
    owner,
    recoveryAttempt,
    receiveHistory,
    recoveryKey,
    shouldAutoRecover,
  ]);

  // Load account history on demand (e.g. when Generate's Saved results mounts)
  // only when connected to persistence, so offline pages make zero network requests.
  // Load it again when the draft's own runs gain their game.
  useEffect(() => {
    if (!isDraftScoped || storage === "memory" || !hasResolveCurrentDraft)
      return;
    if (historyTick === 0 && linkedRuns === 0) return;
    const request = new AbortController();
    void import("./history")
      .then(({ requestHistory }) =>
        requestHistory(request.signal, { quiet: true }),
      )
      .then((history) => {
        if (!request.signal.aborted) {
          receiveHistory(history);
        }
      })
      .catch(() => {
        // History rows remain optional when offline or in unit tests.
      });
    return () => request.abort();
  }, [
    hasResolveCurrentDraft,
    historyTick,
    isDraftScoped,
    linkedRuns,
    receiveHistory,
    storage,
  ]);

  // A run with no row is usually newer than the last load, so look for it once.
  const selectedRunId = effectiveSelection?.run?.id;
  const ownRun = useOwnRun(selectedRunId);
  const link =
    selectedRunId === undefined ? undefined : links.get(selectedRunId);
  const linkToLoad =
    isDraftScoped &&
    storage !== "memory" &&
    hasResolveCurrentDraft &&
    selectedRunId !== undefined &&
    !link &&
    !ownRun &&
    !linkLoads.has(selectedRunId)
      ? selectedRunId
      : undefined;
  useEffect(() => {
    if (linkToLoad === undefined) return;
    const request = new AbortController();
    void import("./history")
      .then(({ requestHistory }) =>
        requestHistory(request.signal, { quiet: true }),
      )
      .then(
        (history) => {
          if (!request.signal.aborted) receiveHistory(history);
        },
        () => {
          // The link stays unknown until another load brings it.
        },
      )
      .then(() => {
        if (!request.signal.aborted)
          setLinkLoads((previous) => new Set(previous).add(linkToLoad));
      });
    return () => request.abort();
  }, [linkToLoad, receiveHistory]);
  const deletedGame = useDeletedGame();
  // History drops a deleted game's runs, so no reload would correct their link.
  const isLinkGone = Boolean(link?.gameId && link.gameId === deletedGame);
  const runLink: RunLink = linkToLoad
    ? "loading"
    : link && !isLinkGone
      ? link
      : "unknown";

  const [unreadable, setUnreadable] = useState<ActiveSelectionState>();

  // Verify a selected run's artifacts when selected without a preloaded report/frozen identity.
  useEffect(() => {
    const run =
      effectiveSelection === null
        ? isDraftScoped
          ? null
          : restore
        : effectiveSelection.run;
    if (
      !run ||
      (effectiveSelection?.report && effectiveSelection.frozen !== undefined)
    ) {
      return;
    }
    const request = new AbortController();
    void Promise.all([
      verifyGenerationArtifacts(run, owner, request.signal),
      import("./draft-identity"),
    ])
      .then(([{ report, input }, { readRunDraft }]) => {
        if (!request.signal.aborted) {
          const frozen = readRunDraft(input.data);
          const historyRun = historyRuns.find(({ id }) => id === run.id);
          const enriched = mergeRunMetadata(run, report, historyRun);
          setSelection((previous) =>
            previous === effectiveSelection
              ? {
                  scope: draftScopeKey,
                  run: enriched,
                  report,
                  frozen,

                  deliberate: previous?.deliberate ?? false,
                }
              : previous,
          );
        }
      })
      .catch(() => {
        if (request.signal.aborted) return;
        if (effectiveSelection) setUnreadable(effectiveSelection);
        // A disconnected or expired selection can be reopened from Saved results.
        else {
          setSelection((previous) =>
            previous === null
              ? {
                  scope: draftScopeKey,
                  run: null,
                  frozen: null,

                  deliberate: false,
                }
              : previous,
          );
        }
      });
    return () => request.abort();
  }, [
    draftScopeKey,
    effectiveSelection,
    historyRuns,
    isDraftScoped,
    owner,
    restore,
  ]);

  useEffect(() => {
    if (!effectiveSelection?.run || !effectiveSelection.report) return;
    const { run, report, frozen, deliberate } = effectiveSelection;
    if (!lacksKeptSplits(report)) return;
    const request = new AbortController();
    void readKeptSplits(report, run, request.signal)
      .then((nextReport) => {
        if (!request.signal.aborted)
          setSelection((previous) =>
            previous === effectiveSelection
              ? {
                  scope: draftScopeKey,
                  run,
                  report: nextReport,
                  ...(frozen !== undefined ? { frozen } : {}),

                  deliberate,
                }
              : previous,
          );
      })
      .catch(() => {
        // The result stands without its splits.
      });
    return () => request.abort();
  }, [draftScopeKey, effectiveSelection]);

  useEffect(() => {
    if (storage === "memory") return;
    try {
      localStorage.setItem(key, JSON.stringify(stored));
    } catch {
      // The selection still works in this page.
    }
  }, [key, storage, stored]);

  const settled = isDraftScoped
    ? effectiveSelection !== null && recoveryStatus !== "checking"
    : effectiveSelection !== null || !restore;

  const historyById = useMemo(
    () => new Map(historyRuns.map((run) => [run.id, run])),
    [historyRuns],
  );

  const enrichedSaved = useMemo(
    () =>
      stored.runs.map((run) =>
        mergeRunMetadata(run, undefined, historyById.get(run.id)),
      ),
    [historyById, stored.runs],
  );

  const remember = useCallback((run: SavedGenerationRun) => {
    setStored((previous) => ({
      ...previous,
      runs: include(previous.runs, run),
    }));
  }, []);

  const select = useCallback(
    (
      run: SavedGenerationRun | null,
      report?: GenerationReport,
      options?: SelectRunOptions,
    ) => {
      if (isDraftScoped) {
        deliberateScopeRef.current = draftScopeKey;
      }
      const enriched = run
        ? mergeRunMetadata(run, report, historyById.get(run.id))
        : null;
      setSelection({
        scope: draftScopeKey,
        run: enriched,
        ...(report ? { report } : {}),
        ...(enriched === null
          ? { frozen: null }
          : options?.frozen !== undefined
            ? { frozen: options.frozen }
            : {}),

        deliberate: true,
      });
      if (recoveryStatus === "checking") {
        setRecoveryStatus(enriched ? "matched" : "idle");
      }
      setStored((previous) => ({
        runs: enriched ? include(previous.runs, enriched) : previous.runs,
        selected: enriched?.id ?? null,
      }));
    },
    [draftScopeKey, historyById, isDraftScoped, recoveryStatus],
  );

  const retryRecovery = useCallback(() => {
    if (!shouldAutoRecover) return;
    deliberateScopeRef.current = undefined;
    setSelection(null);
    setRecoveryStatus("checking");
    setRecoveryAttempt((count) => count + 1);
  }, [shouldAutoRecover]);

  const refreshHistory = useCallback(() => {
    setHistoryTick((count) => count + 1);
  }, []);

  const keepRun = useCallback<KeepRun>(
    async (id, keep) => {
      const { setRunKept } = await import("./history");
      await setRunKept(owner, id, keep);
      setHistory((history) => ({
        ...history,
        runs: history.runs.map((run) =>
          run.id === id ? { ...run, bookmarked: keep } : run,
        ),
      }));
      setKeepCount((count) => count + 1);
      refreshHistory();
    },
    [owner, refreshHistory],
  );

  return (
    <GenerationSelection.Provider
      value={{
        owner,
        storage,
        current: effectiveSelection?.run ?? null,
        report: effectiveSelection?.report ?? null,
        frozen:
          effectiveSelection && effectiveSelection === unreadable
            ? null
            : effectiveSelection?.frozen,
        runLink,
        settled,
        recoveryStatus,

        historyRuns,
        saved: enrichedSaved,
        remember,
        select,
        retryRecovery,
        refreshHistory,
        clockOffset,
        historyLoad,
        keepRun: storage === "memory" ? undefined : keepRun,
        keepCount,
      }}
    >
      {children}
    </GenerationSelection.Provider>
  );
}

import {
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { Buckets, initialBucketView, selectBucket } from "./buckets/buckets";
import type { BucketView } from "./buckets/buckets";
import { Compare } from "./compare/compare";
import { FIXED_MODEL, createFixedDraft } from "./games/fixed-draft";
import type { FixedDraft } from "./games/fixed-draft";
import type {
  AppendRun,
  HydratedRun,
  ReplaceSwaps,
  RunEntry as StoredRunEntry,
  Selection,
  Visibility,
} from "./games/client";
import {
  hydrateWorkspaceRun,
  loadedChoice,
  playbackRun,
  storedChoice,
} from "./games/run-catalog";
import { Landscape } from "./landscape";
import { Optimize } from "./optimize/optimize";
import { OriginalRunDialog } from "./optimize/original-run-dialog";
import { ORIGINAL_THRESHOLDS } from "./optimize/study";
import { liveOverview } from "./overview/live-run";
import { Overview } from "./overview/overview";
import type { OverviewEdit } from "./overview/types";
import { Playback } from "./playback";
import type { PlaybackRun, PlaybackShortage } from "./playback";
import type { PlaybackMilestone } from "./playback/Playback";
import { CheckResults } from "./replay/checks";
import { ExportButton, ReplayLauncher } from "./replay/replay";
import type { FileExportSource } from "./replay/replay";
import { sendStudioRequest } from "./service-transport";
import { createSymbolDraft } from "./symbols";
import { createSymbolClient } from "./symbols/client";
import { SymbolCheckResults } from "./symbols/checks";
import type { SymbolExportSource, VerifiedSymbolReplay } from "./symbols/files";
import type { SubmittedSymbolRun, SymbolDraft } from "./symbols";
import { createCrossModelRequest } from "./symbols/compare/cross-model-service";
import { SymbolSearch } from "./symbols/search/symbol-search";
import { SymbolBuckets } from "./symbols/symbol-buckets";
import { createSymbolStarter } from "./symbols/starter";
import {
  symbolPlayback,
  symbolOverview,
  symbolShortage,
} from "./symbols/live-run";
import { SymbolTargets } from "./targets/symbol-targets";
import type { FixedTargetsDraft } from "./targets/targets-sheet";
import type { PayoutDraft } from "./targets/payout-draft";
import type { SessionGame } from "./session";
import { createServiceClient, parseRunSpec } from "./targets/service";
import type {
  VerifiedReplay,
  OddsSearch,
  ReplaySource,
  Run,
  RunSpec,
  Swap,
  SwapResult,
} from "./targets/service";
import { bucketLabels, TargetsSheet } from "./targets/targets-sheet";
import { PageHeading } from "./views";
import "./workspace-run-nav.css";

export interface WorkspaceRunActions {
  readonly openBucket?: (runId: string, bucketId: number) => void;
  readonly startExperiment?: (sourceRunId: string) => void;
}

export interface WorkspaceRun {
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly spec: RunSpec;
  readonly result: Run;
  readonly playback: PlaybackRun;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

interface SymbolWorkspaceRun {
  readonly model: "Symbols";
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly submitted: SubmittedSymbolRun;
  readonly draft: SymbolDraft;
  readonly playback: ReturnType<typeof symbolPlayback>;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

type RunEntry = WorkspaceRun | SymbolWorkspaceRun;

function isFixedRun(entry: RunEntry): entry is WorkspaceRun {
  return !("model" in entry);
}

interface Editor {
  readonly model?: undefined;
  readonly spec: RunSpec;
  readonly submittedSpec?: RunSpec;
  readonly savedDraft?: FixedTargetsDraft;
  readonly useDurableDraft?: boolean;
  readonly shortage?: PlaybackShortage;
  readonly focusField?: OverviewEdit["field"] | undefined;
}

interface SymbolEditingState {
  readonly model: "Symbols";
  readonly draft: SymbolDraft;
  readonly submittedDraft: SymbolDraft;
  readonly starter: boolean;
  readonly shortage?: PlaybackShortage;
  readonly labels?: readonly string[] | undefined;
  readonly focusField?: OverviewEdit["field"] | undefined;
}

const runViews = [
  "Overview",
  "Playback",
  "Buckets",
  "Compare",
  "Checks",
] as const;

export interface GuidedWorkspace {
  hasRun(runIndex: number): boolean;
  show(runIndex: number, view: (typeof runViews)[number]): void;
  planInitial(): void;
  planTight(): void;
  inspect(): void;
  resumeSearch(): void;
}

interface WorkspaceGuide {
  readonly navigation: Ref<GuidedWorkspace>;
  readonly plannedPayoutDraft: Ref<() => PayoutDraft | null>;
  readonly milestone: PlaybackMilestone | undefined;
  readonly searchPhase: "hold" | "play" | "best";
  readonly commitRun: (
    destination: "Overview" | "Playback",
    commit: () => void,
  ) => void;
}

export const initialSpec = parseRunSpec({
  seed: 48_291,
  budget: 500_000,
  poolSize: 100_000,
  rtpPercent: 96,
  hitPercent: 30,
  volatility: "medium",
  quotas: { mode: "fitted" },
  thresholds: ORIGINAL_THRESHOLDS,
});

const count = new Intl.NumberFormat("en-US");
const service = createServiceClient(sendStudioRequest);
const compareCrossModel = createCrossModelRequest(sendStudioRequest);
const noSwaps: readonly Swap[] = [];

export interface SavedWorkspace {
  readonly owner: string;
  readonly visibility: Visibility;
  readonly editable: boolean;
  readonly selectedRunId: string | null;
  readonly view: string;
  readonly draft: FixedDraft | null;
  readonly readRuns: (
    signal: AbortSignal,
  ) => Promise<readonly StoredRunEntry[] | null>;
  readonly readRun: (
    id: string,
    signal: AbortSignal,
  ) => Promise<HydratedRun | null>;
  readonly select: (selection: Selection) => boolean;
  readonly updateDraft?: ((draft: FixedDraft) => boolean) | undefined;
  readonly appendRun?: ((input: AppendRun) => boolean) | undefined;
  readonly replaceSwaps?: ((input: ReplaceSwaps) => boolean) | undefined;
  readonly flush?: (() => void) | undefined;
  readonly onCopy?: ((runId: string) => void) | undefined;
  readonly onViewed?: ((runId: string) => void) | undefined;
}

function canExperiment(run: RunEntry): boolean {
  const spec = isFixedRun(run) ? run.spec : run.submitted.spec;
  return spec.budget >= spec.poolSize;
}

function readMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The saved run could not be restored.";
}

function shortageFor({
  spec,
  result,
}: WorkspaceRun): PlaybackShortage | undefined {
  const missing = spec.poolSize - result.retained.count;
  if (missing === 0) return undefined;
  return {
    missing,
    deficits: result.plan.quotas.flatMap((quota, bucket) => {
      const remaining = quota - result.retained.counts[bucket]!;
      return remaining > 0 ? [{ bucket, missing: remaining }] : [];
    }),
  };
}

interface WorkspaceProps {
  game: SessionGame;
  actions: WorkspaceRunActions | undefined;
  registerExport?: ((source: FileExportSource | null) => void) | undefined;
  onSessionOnlyChange?: ((dirty: boolean) => void) | undefined;
  active?: boolean;
  guide?: WorkspaceGuide | undefined;
  saved?: SavedWorkspace | undefined;
}

export function Workspace(props: WorkspaceProps) {
  return <GameWorkspace key={props.game.id} {...props} />;
}

function GameWorkspace({
  game,
  actions,
  registerExport,
  onSessionOnlyChange,
  active = true,
  guide,
  saved,
}: WorkspaceProps) {
  const suspendedRef = useRef(!active || Boolean(guide));
  useLayoutEffect(() => {
    suspendedRef.current = !active || Boolean(guide);
  }, [active, guide]);
  const shortageTitle = useId();
  const guidedSearch = useRef<OddsSearch | null>(null);
  const [runs, setRuns] = useState<readonly RunEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(
    saved?.selectedRunId ?? null,
  );
  const fixedSelection = useRef(saved?.selectedRunId ?? null);
  const fixedView = useRef<Selection["view"]>(
    saved?.view === "run" ? "run" : "targets",
  );
  const fixedDraftEdited = useRef<boolean | undefined>(undefined);
  const [editor, setEditor] = useState<Editor | SymbolEditingState | null>(
    saved && (!saved.editable || saved.view === "run")
      ? null
      : { spec: initialSpec },
  );
  const [draft, setDraft] = useState<FixedDraft | undefined>(
    saved?.draft ?? undefined,
  );
  const [catalog, setCatalog] = useState<readonly StoredRunEntry[] | null>(
    null,
  );
  const [readError, setReadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const fixedDraft = useRef<Editor>({ spec: initialSpec });
  const symbolsDraft = useRef<SymbolEditingState | null>(null);
  const [sessionOnly, setSessionOnly] = useState(false);
  useLayoutEffect(() => {
    onSessionOnlyChange?.(sessionOnly);
  }, [onSessionOnlyChange, sessionOnly]);
  useLayoutEffect(
    () => () => onSessionOnlyChange?.(false),
    [onSessionOnlyChange],
  );
  const selector = useRef<HTMLSelectElement>(null);
  const restoreSelector = useRef(false);
  const model = editor?.model ?? "Fixed payouts";
  useLayoutEffect(() => {
    if (restoreSelector.current) {
      restoreSelector.current = false;
      selector.current?.focus();
    }
  }, [model]);
  const [experiment, setExperiment] = useState(false);
  const [pendingExperiment, setPendingExperiment] = useState<{
    source: RunEntry;
    trigger: HTMLButtonElement;
  } | null>(null);
  const [selectedView, setView] =
    useState<(typeof runViews)[number]>("Playback");
  const [bucketViews, setBucketViews] = useState<
    Readonly<Record<string, BucketView>>
  >({});
  const [replay, setReplay] = useState<{ draw: number; revision: number }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const bucketHeading = useRef<HTMLHeadingElement>(null);
  const checksHeading = useRef<HTMLHeadingElement>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  const overviewTab = useRef<HTMLButtonElement>(null);
  const restoreOverviewFocus = useRef(false);
  const activeEntry = runs.find(({ id }) => id === activeId);
  const activeRun =
    activeEntry && isFixedRun(activeEntry) ? activeEntry : undefined;
  const visibleEntry = editor ? null : activeEntry;
  const visibleRun = editor ? null : activeRun;
  const symbolRun =
    visibleEntry && !isFixedRun(visibleEntry) ? visibleEntry : null;
  const symbolClient = useMemo(() => createSymbolClient(sendStudioRequest), []);
  const fixedRuns = useMemo(() => runs.filter(isFixedRun), [runs]);
  const selectedEntry = catalog?.find((run) => run.runId === activeId);
  const authoring = !saved || saved.editable;
  const reader = Boolean(saved?.onCopy);
  const hasSavedWorkspace = Boolean(saved);
  const hydrated = useRef(new Set<string>());
  const loaded = new Map(fixedRuns.map((run) => [run.id, run]));
  const localRuns = runs.filter(
    (run) => run.gameId === game.id && !hydrated.current.has(run.id),
  );
  const localIds = new Set(localRuns.map((run) => run.id));
  // A retried catalog can contain a just-saved run. Preserve its place in
  // the sequence of fixed and session-only runs added by this tab.
  const storedChoices =
    catalog
      ?.filter((entry) => !localIds.has(entry.runId))
      .map((entry) => {
        const run = loaded.get(entry.runId);
        const choice = storedChoice(entry);
        return run
          ? { ...choice, ...loadedChoice(run, entry.ordinal) }
          : choice;
      }) ?? [];
  const localChoices = localRuns.map((run, index) =>
    loadedChoice(run, (storedChoices.at(-1)?.ordinal ?? 0) + index + 1),
  );
  const choices = [...storedChoices, ...localChoices];
  const rememberViewed = useEffectEvent((id: string) => saved?.onViewed?.(id));
  useEffect(() => {
    if (active && visibleRun) rememberViewed(visibleRun.id);
  }, [active, visibleRun]);
  const canCompare =
    !reader &&
    visibleEntry &&
    choices.some((run) => run.id !== visibleEntry.id && run.budget !== null);
  const view =
    selectedView === "Compare" && !canCompare ? "Playback" : selectedView;
  const currentRun = useRef<RunEntry | null | undefined>(null);
  const exportSource = useMemo<ReplaySource | null>(
    () =>
      activeRun
        ? {
            gameId: activeRun.gameId,
            title: game.name,
            spec: activeRun.spec,
            run: activeRun.result,
            swaps: activeRun.swaps ?? noSwaps,
            edit: activeRun.edit,
          }
        : null,
    [activeRun, game.name],
  );
  const symbolExport = useMemo<SymbolExportSource | null>(
    () =>
      activeEntry && !isFixedRun(activeEntry)
        ? {
            gameId: activeEntry.gameId,
            title: game.name,
            submitted: activeEntry.submitted,
            swaps: activeEntry.swaps ?? noSwaps,
            edit: activeEntry.edit,
          }
        : null,
    [activeEntry, game.name],
  );

  useLayoutEffect(() => {
    registerExport?.(symbolExport ?? exportSource);
    return () => registerExport?.(null);
  }, [exportSource, symbolExport, registerExport]);

  useLayoutEffect(() => {
    currentRun.current =
      experiment || (symbolRun && !active) ? null : visibleEntry;
    return () => {
      currentRun.current = null;
    };
  }, [active, visibleEntry, experiment, symbolRun]);

  const readCatalog = useEffectEvent((signal: AbortSignal) =>
    saved?.readRuns(signal),
  );
  useEffect(() => {
    if (!saved || catalog || !active) return;
    const abort = new AbortController();
    void readCatalog(abort.signal)?.then(
      (entries) => {
        if (abort.signal.aborted) return;
        if (entries) {
          setCatalog(entries);
          if (!activeId && (reader || !authoring)) {
            setActiveId(entries.at(-1)?.runId ?? null);
          }
        } else {
          setReadError("The run history could not be restored. Try again.");
        }
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setReadError(readMessage(error));
      },
    );
    return () => abort.abort();
  }, [
    hasSavedWorkspace,
    catalog,
    active,
    readAttempt,
    reader,
    authoring,
    activeId,
  ]);

  const requestRun = useEffectEvent(loadRun);
  useEffect(() => {
    if (
      !active ||
      !catalog ||
      !activeId ||
      activeRun ||
      readError ||
      selectedEntry?.availability !== "available"
    )
      return;
    const abort = new AbortController();
    void requestRun(activeId, abort.signal).then(
      (run) => {
        if (!abort.signal.aborted && !run)
          setReadError("This run is unavailable.");
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setReadError(readMessage(error));
      },
    );
    return () => abort.abort();
  }, [
    active,
    activeId,
    activeRun,
    catalog,
    readAttempt,
    readError,
    selectedEntry,
  ]);

  async function loadRun(id: string, signal: AbortSignal) {
    const existing = loaded.get(id);
    if (existing) return existing.gameId === game.id ? existing : null;
    const result = await saved?.readRun(id, signal);
    if (signal.aborted || !result) return null;
    const run = hydrateWorkspaceRun(result);
    if (!run || run.id !== id || run.gameId !== game.id) return null;
    hydrated.current.add(id);
    setRuns((previous) =>
      previous.some(({ id: known }) => known === id)
        ? previous
        : [...previous, run],
    );
    return run;
  }

  function accept(ok: boolean | undefined) {
    setWriteError(
      ok
        ? null
        : "This change could not be queued. Resolve the save issue and try again.",
    );
    return ok === true;
  }

  function updateDraft(next: FixedDraft, flush?: boolean) {
    if (
      fixedView.current === "run" &&
      !selectView("targets", fixedSelection.current)
    )
      return;
    if (!accept(saved?.updateDraft?.(next))) return;
    fixedDraftEdited.current = true;
    setDraft(next);
    if (flush) saved?.flush?.();
  }

  function selectView(view: Selection["view"], selectedRunId: string | null) {
    if (!saved) return true;
    if (
      selectedRunId !== null &&
      runs.some((run) => run.id === selectedRunId && !isFixedRun(run))
    )
      return false;
    if (fixedView.current === view && fixedSelection.current === selectedRunId)
      return true;
    if (
      !accept(saved.select({ activeModel: FIXED_MODEL, view, selectedRunId }))
    )
      return false;
    fixedView.current = view;
    fixedSelection.current = selectedRunId;
    return true;
  }

  useEffect(() => {
    if (!activeId || editor?.focusField || experiment || suspendedRef.current)
      return;
    if (editor && selector.current === document.activeElement) return;
    if (restoreOverviewFocus.current) {
      restoreOverviewFocus.current = false;
      overviewTab.current?.focus();
      return;
    }
    if (!editor && (view === "Overview" || view === "Compare")) return;
    const target =
      !editor && view === "Checks"
        ? checksHeading.current
        : !editor && view === "Buckets"
          ? bucketHeading.current
          : (recoveryHeading.current ?? heading.current);
    target?.focus();
  }, [activeId, editor, experiment, view]);

  function openEditor(
    entry: WorkspaceRun,
    shortage = shortageFor(entry),
    focusField?: Editor["focusField"],
  ) {
    if (!authoring || !selectView("targets", entry.id)) return;
    const fromSubmittedRun =
      fixedDraftEdited.current === false ||
      (fixedDraftEdited.current === undefined &&
        draft !== undefined &&
        !draft.editor &&
        fixedRuns.some((run) => {
          const submitted = createFixedDraft(run.spec).targets;
          return (
            JSON.stringify(submitted) ===
            JSON.stringify({ ...submitted, ...draft.targets })
          );
        }));
    const useDurableDraft = Boolean(saved && draft && !fromSubmittedRun);
    setExperiment(false);
    setPendingExperiment(null);
    const next = {
      spec: entry.spec,
      submittedSpec: entry.spec,
      ...(shortage ? { shortage } : {}),
      focusField,
      useDurableDraft,
    };
    if (!useDurableDraft) fixedDraft.current = next;
    setEditor(next);
  }

  function tightenBudget({ spec }: WorkspaceRun) {
    const budget =
      spec.budget === 500_000 && spec.poolSize === 100_000
        ? 110_000
        : spec.budget;
    setPendingExperiment(null);
    if (!selectView("targets", saved ? fixedSelection.current : activeId))
      return;
    if (saved && !draft?.editor) {
      const pending = draft ?? createFixedDraft(spec);
      updateDraft(
        { ...pending, targets: { ...pending.targets, budget: String(budget) } },
        true,
      );
    }
    setEditor({
      spec: { ...spec, budget },
      submittedSpec: spec,
      focusField: "budget",
    });
  }

  function addRun(
    spec: RunSpec,
    result: Run,
    replayed?: VerifiedReplay,
    sourceRunId?: string,
  ) {
    const entry: WorkspaceRun = {
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      spec,
      result,
      ...(replayed ? { swaps: replayed.swaps, edit: replayed.edit } : {}),
      playback: playbackRun(spec, result),
    };
    if (saved) {
      const origin = replayed
        ? { origin: "replay" as const, bundle: replayed.bundle }
        : sourceRunId
          ? { origin: "variant" as const, sourceRunId, spec }
          : { origin: "generated" as const, spec };
      if (
        !accept(
          saved.appendRun?.({ type: "appendRun", runId: entry.id, ...origin }),
        )
      )
        return false;
      fixedSelection.current = entry.id;
      fixedView.current = "run";
    }
    const destination = replayed
      ? "Checks"
      : guide && spec.budget === 110_000 && !sourceRunId
        ? "Overview"
        : "Playback";
    const commit = () => {
      setRuns((previous) => [...previous, entry]);
      setView(destination);
      showRun(entry);
    };
    if (guide && destination !== "Checks") guide.commitRun(destination, commit);
    else commit();
    return true;
  }

  function generated(spec: RunSpec, result: Run, sourceRunId?: string) {
    if (!addRun(spec, result, undefined, sourceRunId)) return;
    if (editor && !editor.model && game.kind === "personal") {
      fixedDraftEdited.current = false;
      fixedDraft.current = {
        spec,
        submittedSpec: spec,
        ...(fixedDraft.current.savedDraft
          ? { savedDraft: fixedDraft.current.savedDraft }
          : {}),
      };
    }
  }

  function showRun(entry: RunEntry) {
    if (entry.id !== activeId || editor) setReplay(undefined);
    setActiveId(entry.id);
    setEditor(null);
    setExperiment(false);
    setPendingExperiment(null);
  }

  function selectRun(id: string) {
    const local = runs.find((run) => run.id === id);
    if ((!local || isFixedRun(local)) && !selectView("run", id)) return;
    setReplay(undefined);
    setReadError(null);
    setActiveId(id);
    setEditor(null);
    setExperiment(false);
    setPendingExperiment(null);
  }

  useImperativeHandle(guide?.navigation, () => ({
    hasRun: (runIndex) => Boolean(fixedRuns[runIndex]),
    show(runIndex, destination) {
      const run = fixedRuns[runIndex];
      if (!run) return;
      if (run !== visibleRun || experiment) showRun(run);
      setView(destination);
    },
    planInitial() {
      if (
        !editor ||
        editor.model ||
        editor.spec.budget !== initialSpec.budget
      ) {
        setEditor({ spec: initialSpec });
        setExperiment(false);
      }
    },
    planTight() {
      if (fixedRuns[0]) {
        showRun(fixedRuns[0]);
        tightenBudget(fixedRuns[0]);
      }
    },
    inspect() {
      if (fixedRuns[0]) {
        showRun(fixedRuns[0]);
        showBucket(fixedRuns[0].id, 8);
      }
    },
    resumeSearch() {
      if (fixedRuns[1]) {
        showRun(fixedRuns[1]);
        startExperiment(fixedRuns[1]);
      }
    },
  }));

  function switchModel(next: string) {
    if (next === model) return;
    restoreSelector.current = true;
    if (next === "Symbols") {
      setSessionOnly(true);
      if (!symbolsDraft.current) {
        const draft = createSymbolStarter();
        symbolsDraft.current = {
          model: "Symbols",
          draft,
          submittedDraft: draft,
          starter: true,
        };
      }
      setEditor(symbolsDraft.current);
    } else {
      setEditor(fixedDraft.current);
    }
  }

  function openSymbolEditor(
    entry: SymbolWorkspaceRun,
    focusField?: OverviewEdit["field"],
  ) {
    setExperiment(false);
    setPendingExperiment(null);
    const shortage = symbolShortage(entry.submitted);
    const opening: SymbolEditingState = {
      model: "Symbols",
      draft: entry.draft,
      submittedDraft: entry.draft,
      starter: false,
      ...(shortage ? { shortage, labels: entry.playback.bucketLabels } : {}),
      focusField: focusField ?? (shortage ? "budget" : undefined),
    };
    symbolsDraft.current = opening;
    setEditor(opening);
  }

  function generatedSymbol(
    submitted: SubmittedSymbolRun,
    draft: SymbolDraft,
    sourceRunId?: string,
  ) {
    const entry: SymbolWorkspaceRun = {
      model: "Symbols",
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      submitted,
      draft,
      playback: symbolPlayback(submitted),
    };
    symbolsDraft.current = {
      model: "Symbols",
      draft,
      submittedDraft: draft,
      starter: false,
    };
    setRuns((previous) => [...previous, entry]);
    setView("Playback");
    showRun(entry);
  }

  function addSymbolVariant(
    source: SymbolWorkspaceRun,
    submitted: SubmittedSymbolRun,
  ) {
    const variant = createSymbolDraft(submitted.spec);
    const weights = new Map(
      variant.symbols.map(({ id, weight }) => [id, weight]),
    );
    const draft: SymbolDraft = {
      ...source.draft,
      originalVariant: submitted.spec,
      quotas: variant.quotas,
      symbols: source.draft.symbols.map((symbol) => ({
        ...symbol,
        weight: weights.get(symbol.id) ?? symbol.weight,
      })),
    };
    generatedSymbol(submitted, draft, source.id);
  }

  const canImportSymbols = authoring && game.kind === "personal" && !guide;

  function importSymbol(replayed: VerifiedSymbolReplay) {
    if (!canImportSymbols || !active || replayed.gameId !== game.id) return;
    const { submitted, swaps, edit } = replayed;
    const draft = createSymbolDraft(submitted.spec);
    const entry: SymbolWorkspaceRun = {
      model: "Symbols",
      id: crypto.randomUUID(),
      gameId: game.id,
      submitted,
      draft,
      playback: symbolPlayback(submitted),
      swaps,
      edit,
    };
    symbolsDraft.current = {
      model: "Symbols",
      draft,
      submittedDraft: draft,
      starter: false,
    };
    setSessionOnly(true);
    setRuns((previous) => [...previous, entry]);
    setView("Checks");
    showRun(entry);
  }

  function updateBucketView(
    runId: string,
    change: (view: BucketView) => BucketView,
  ) {
    setBucketViews((previous) => ({
      ...previous,
      [runId]: change(previous[runId] ?? initialBucketView),
    }));
  }

  function openBucket(runId: string, index: number, seed?: number) {
    const entry = currentRun.current;
    if (
      runId !== entry?.id ||
      entry.gameId !== game.id ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >=
        (isFixedRun(entry)
          ? bucketLabels.length
          : entry.submitted.run.keys.length)
    )
      return;
    if (isFixedRun(entry) && actions?.openBucket) {
      actions.openBucket(runId, index);
      return;
    }
    showBucket(runId, index, seed);
  }

  function showBucket(runId: string, index: number, seed?: number) {
    updateBucketView(runId, (previous) => {
      const selected = selectBucket(previous, index);
      return seed === undefined ? selected : { ...selected, inspected: seed };
    });
    setView("Buckets");
  }

  function replayBucketDraw(entry: RunEntry, draw: number) {
    if (entry !== currentRun.current || entry.gameId !== game.id) return;
    setReplay((previous) => ({
      draw,
      revision: (previous?.revision ?? 0) + 1,
    }));
    setView("Playback");
  }

  function acceptSwaps(
    entry: RunEntry,
    swaps: readonly Swap[],
    edit: SwapResult,
  ) {
    if (!authoring || entry !== currentRun.current || entry.gameId !== game.id)
      return;
    if (
      isFixedRun(entry) &&
      saved &&
      !accept(
        saved.replaceSwaps?.({ type: "replaceSwaps", runId: entry.id, swaps }),
      )
    ) {
      throw new Error(
        "The swap could not be queued. Resolve the save issue and try again.",
      );
    }
    const history = Object.freeze(
      swaps.map((pair) => Object.freeze({ ...pair })),
    );
    setRuns((previous) =>
      previous.map((candidate) =>
        candidate === entry ? { ...entry, swaps: history, edit } : candidate,
      ),
    );
  }

  function startExperiment(source: RunEntry) {
    if (actions?.startExperiment) actions.startExperiment(source.id);
    else setExperiment(true);
  }

  function requestExperiment(sourceRunId: string, trigger: HTMLButtonElement) {
    const source = currentRun.current;
    if (
      sourceRunId !== source?.id ||
      source.gameId !== game.id ||
      !canExperiment(source)
    )
      return;
    if (source.swaps?.length) setPendingExperiment({ source, trigger });
    else startExperiment(source);
  }

  const experimentAction =
    authoring && visibleEntry && !experiment && canExperiment(visibleEntry)
      ? requestExperiment
      : undefined;
  const overview = useMemo(
    () =>
      view === "Overview" && visibleRun && !experiment
        ? liveOverview(visibleRun.id, visibleRun.spec, visibleRun.result)
        : null,
    [view, visibleRun, experiment],
  );

  const symbolSummary = useMemo(
    () =>
      view === "Overview" && symbolRun && !experiment
        ? symbolOverview(
            symbolRun.id,
            symbolRun.submitted,
            symbolRun.playback,
            symbolRun.edit?.shuffledSeeds,
          )
        : null,
    [view, symbolRun, experiment],
  );
  const modelSelector = game.kind === "personal" && !guide && (
    <div className="targets-model-selector">
      <label>
        <span>Generation model</span>
        <select
          ref={selector}
          value={model}
          onChange={(event) => switchModel(event.currentTarget.value)}
        >
          <option>Fixed payouts</option>
          <option>Symbols</option>
        </select>
      </label>
      {model === "Symbols" && (
        <span className="targets-session">Session only</span>
      )}
    </div>
  );
  const sample = game.kind === "sample";
  const playback = visibleRun && !experiment && (
    <Playback
      key={`${visibleRun.id}:${replay?.revision ?? 0}`}
      run={visibleRun.playback}
      headingRef={heading}
      initialDraw={
        replay?.draw ??
        (guide || hydrated.current.has(visibleRun.id) ? 0 : undefined)
      }
      visible={active && view === "Playback"}
      guidedMilestone={guide?.milestone}
      edited={(visibleRun.swaps?.length ?? 0) > 0}
      recoveryLabel="Review shortfall and edit targets"
      {...(authoring && {
        onRecover: (shortage: PlaybackShortage) =>
          openEditor(visibleRun, shortage),
      })}
      onOpenBucket={(bucket) => openBucket(visibleRun.id, bucket)}
    />
  );

  return (
    <main
      className={`studio-container workspace${sample ? " sample-workspace" : ""}`}
    >
      <section className="landscape-frame workspace-frame">
        <Landscape />
        <div className="workspace-identity">
          <div className="workspace-title">
            <div className="workspace-game-title">
              <PageHeading>{game.name}</PageHeading>
              {game.kind === "example" && (
                <span className="example-badge">Example</span>
              )}
              {sample && <span className="example-badge">Guided sample</span>}
            </div>
            {choices.length > 0 && (
              <div className="workspace-run-actions">
                <label className="workspace-run-picker">
                  <span className="sr-only">Run</span>
                  <select
                    value={editor ? "" : (activeId ?? "")}
                    onChange={(event) => {
                      selectRun(event.currentTarget.value);
                    }}
                  >
                    {(editor || !activeId) && (
                      <option value="" disabled>
                        Select a run
                      </option>
                    )}
                    {choices.map((choice) => (
                      <option value={choice.id} key={choice.id}>
                        {game.kind === "example" ? "Example · " : ""}
                        Run {choice.ordinal}
                        {"symbol" in choice && " · Symbols"}
                        {choice.swapCount > 0 && " · Edited"}
                        {choice.budget === null
                          ? " · Unavailable"
                          : ` · ${count.format(choice.budget)} draws`}
                      </option>
                    ))}
                  </select>
                </label>
                {symbolRun && authoring && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => openSymbolEditor(symbolRun)}
                  >
                    Edit targets
                  </button>
                )}
                {visibleRun && (
                  <>
                    {authoring && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => openEditor(visibleRun)}
                      >
                        Edit targets
                      </button>
                    )}
                    {saved?.onCopy && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => saved.onCopy?.(visibleRun.id)}
                      >
                        Copy run
                      </button>
                    )}
                  </>
                )}
                {visibleEntry && view === "Playback" && experimentAction && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={(event) =>
                      experimentAction(visibleEntry.id, event.currentTarget)
                    }
                  >
                    Start experiment
                  </button>
                )}
              </div>
            )}
          </div>
          <p>
            {symbolRun
              ? `Seed ${count.format(symbolRun.submitted.spec.seed)} · Symbols · ${symbolRun.submitted.spec.model.rules.mode === "lines" ? "Lines" : "Any Pays"} · Session only`
              : visibleRun
                ? `Seed ${count.format(visibleRun.spec.seed)} · ${visibleRun.spec.quotas.mode === "fixed" ? "Explicit quotas" : "Fitted quotas"}`
                : game.kind === "example"
                  ? "Payout quota case study"
                  : sample
                    ? "Payout quota case study"
                    : "Personal game"}
          </p>
          {reader && <p>Owned by {saved?.owner} · Public · View only</p>}
        </div>
      </section>

      {readError && (
        <div className="saved-work-notice">
          <p role="alert">{readError}</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setReadError(null);
              setReadAttempt((attempt) => attempt + 1);
            }}
          >
            Retry restore
          </button>
        </div>
      )}
      {writeError && (
        <p role="alert" className="saved-work-notice">
          {writeError}
        </p>
      )}
      {saved &&
        !readError &&
        (catalog === null ||
          (!editor &&
            activeId &&
            !activeEntry &&
            selectedEntry?.availability === "available")) && (
          <p role="status" className="saved-work-notice">
            Restoring saved runs…
          </p>
        )}
      {!editor &&
        activeId &&
        catalog &&
        (!selectedEntry || selectedEntry.availability === "unavailable") &&
        !activeEntry && (
          <div className="saved-work-notice">
            <p role="alert">
              This run is unavailable. Choose another saved run.
            </p>
            {authoring && (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => {
                  if (selectView("targets", fixedSelection.current))
                    setEditor({ spec: initialSpec });
                }}
              >
                Continue to Targets
              </button>
            )}
          </div>
        )}
      {saved && !authoring && !reader && (
        <p role="status" className="saved-work-notice">
          This saved draft is unavailable in this version. Runs are view only.
        </p>
      )}
      {visibleEntry && !experiment && (
        <nav aria-label="Run views" className="workspace-run-nav">
          {runViews
            .filter((item) => item !== "Compare" || canCompare)
            .map((item) => (
              <button
                key={item}
                type="button"
                ref={item === "Overview" ? overviewTab : undefined}
                aria-current={view === item ? "page" : undefined}
                onClick={() => setView(item)}
              >
                {item}
              </button>
            ))}
        </nav>
      )}
      {editor && authoring && (
        <>
          {editor.shortage && (
            <section
              className="workspace-shortage"
              aria-labelledby={shortageTitle}
            >
              <h2 id={shortageTitle} ref={recoveryHeading} tabIndex={-1}>
                {count.format(editor.shortage.missing)}{" "}
                {editor.shortage.missing === 1 ? "seed" : "seeds"} missing from
                this run
              </h2>
              <ul aria-label="Bucket deficits">
                {editor.shortage.deficits.map(({ bucket, missing }) => (
                  <li key={bucket}>
                    {(editor.model ? editor.labels : bucketLabels)?.[bucket]}{" "}
                    needs {count.format(missing)} more
                  </li>
                ))}
              </ul>
            </section>
          )}
          {editor.model ? (
            <SymbolTargets
              initialDraft={editor.draft}
              submittedDraft={editor.submittedDraft}
              starter={editor.starter}
              modelSelector={modelSelector}
              onDraftChange={(draft) => {
                symbolsDraft.current = {
                  ...editor,
                  draft,
                  focusField: undefined,
                };
              }}
              onGenerated={generatedSymbol}
              headingRef={heading}
              focusField={editor.focusField}
              active={active}
            />
          ) : (
            <TargetsSheet
              game={game}
              initialSpec={editor.spec}
              submittedSpec={
                saved
                  ? (activeRun?.spec ??
                    loaded.get(fixedSelection.current ?? "")?.spec ??
                    editor.submittedSpec ??
                    editor.spec)
                  : (editor.submittedSpec ?? editor.spec)
              }
              sessionDraft={
                saved ? fixedDraft.current.savedDraft : editor.savedDraft
              }
              savedDraft={editor.useDurableDraft === false ? undefined : draft}
              onDraftChange={saved ? updateDraft : undefined}
              onDraftFlush={saved?.flush}
              active={active}
              onSessionDraftChange={
                game.kind === "personal"
                  ? (savedDraft) => {
                      fixedDraft.current = {
                        ...editor,
                        savedDraft,
                        focusField: undefined,
                      };
                    }
                  : undefined
              }
              modelSelector={modelSelector}
              transport={sendStudioRequest}
              onGenerated={generated}
              embedded
              headingRef={heading}
              focusField={guide ? undefined : editor.focusField}
              plannedPayoutDraft={guide?.plannedPayoutDraft}
            />
          )}
        </>
      )}
      {visibleRun && experiment && (
        <Optimize
          key={visibleRun.id}
          spec={visibleRun.spec}
          result={visibleRun.result}
          transport={sendStudioRequest}
          active={active}
          guide={
            guide
              ? {
                  phase: guide.searchPhase,
                  cached: guidedSearch.current,
                  cache: (result) => {
                    guidedSearch.current = result;
                  },
                }
              : undefined
          }
          onBack={() => {
            restoreOverviewFocus.current = view === "Overview";
            setExperiment(false);
          }}
          onGenerated={(spec, result) => generated(spec, result, visibleRun.id)}
        />
      )}
      {active &&
        pendingExperiment &&
        pendingExperiment.source === visibleEntry && (
          <OriginalRunDialog
            onCancel={() => setPendingExperiment(null)}
            onConfirm={() => {
              if (pendingExperiment.source === currentRun.current)
                startExperiment(pendingExperiment.source);
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (pendingExperiment.source === currentRun.current)
                pendingExperiment.trigger.focus();
            }}
          />
        )}
      {symbolRun && experiment && (
        <SymbolSearch
          key={symbolRun.id}
          client={symbolClient}
          spec={symbolRun.submitted.spec}
          plan={symbolRun.submitted.run.plan}
          retainedCount={symbolRun.submitted.run.retained.count}
          active={active}
          onBack={() => {
            restoreOverviewFocus.current = view === "Overview";
            setExperiment(false);
          }}
          onGenerated={(submitted) => addSymbolVariant(symbolRun, submitted)}
        />
      )}
      {symbolRun && !experiment && (
        <>
          {symbolSummary && (
            <Overview
              embedded
              run={symbolSummary.run}
              history={symbolSummary.history}
              onSelectBucket={({ runId, bucketId }) => {
                const index = symbolRun.submitted.run.keys.indexOf(bucketId);
                if (index >= 0) openBucket(runId, index);
              }}
              onRequestEdit={({ field }) => openSymbolEditor(symbolRun, field)}
              onStartExperiment={experimentAction}
            />
          )}
          <div hidden={view !== "Playback"}>
            <Playback
              key={`${symbolRun.id}:${replay?.revision ?? 0}`}
              run={symbolRun.playback}
              headingRef={heading}
              initialDraw={replay?.draw}
              visible={active && view === "Playback"}
              edited={(symbolRun.swaps?.length ?? 0) > 0}
              recoveryLabel="Review shortfall and edit targets"
              {...(authoring && {
                onRecover: () => openSymbolEditor(symbolRun),
              })}
              onOpenBucket={(bucket) => openBucket(symbolRun.id, bucket)}
              onInspectSeed={(bucket, seed) =>
                openBucket(symbolRun.id, bucket, seed)
              }
            />
          </div>
          {active && view === "Buckets" && (
            <SymbolBuckets
              key={symbolRun.id}
              submitted={symbolRun.submitted}
              playback={symbolRun.playback}
              client={symbolClient}
              readOnly={!authoring}
              swaps={symbolRun.swaps ?? noSwaps}
              edit={symbolRun.edit}
              headingRef={bucketHeading}
              view={bucketViews[symbolRun.id] ?? initialBucketView}
              onChange={(change) => updateBucketView(symbolRun.id, change)}
              onReplay={(draw) => replayBucketDraw(symbolRun, draw)}
              onSwaps={(swaps, edit) => acceptSwaps(symbolRun, swaps, edit)}
            />
          )}
          {view === "Checks" && symbolExport && (
            <SymbolCheckResults
              submitted={symbolRun.submitted}
              headingRef={checksHeading}
              onRecover={
                authoring
                  ? (field) => openSymbolEditor(symbolRun, field)
                  : undefined
              }
              actions={
                <>
                  <ExportButton
                    key={`${symbolRun.id}:${symbolRun.edit?.fingerprint ?? ""}`}
                    source={symbolExport}
                  />
                  {authoring && active && (
                    <ReplayLauncher
                      key={symbolRun.id}
                      gameId={game.id}
                      audience={saved?.visibility}
                      onReplay={(replayed) =>
                        addRun(replayed.spec, replayed.run, replayed)
                      }
                      onSymbolReplay={
                        canImportSymbols ? importSymbol : undefined
                      }
                    />
                  )}
                </>
              }
            />
          )}
        </>
      )}
      {visibleRun && overview && (
        <Overview
          embedded
          run={overview.run}
          history={overview.history}
          onSelectBucket={({ runId, bucketId }) =>
            openBucket(runId, Number(bucketId))
          }
          {...(authoring && {
            onRequestEdit: ({ field }: OverviewEdit) =>
              openEditor(visibleRun, undefined, field),
          })}
          onStartExperiment={experimentAction}
          onTightenBudget={
            authoring && visibleRun.spec.budget > visibleRun.spec.poolSize
              ? () => tightenBudget(visibleRun)
              : undefined
          }
        />
      )}
      {visibleEntry && view === "Compare" && !experiment && (
        <Compare
          key={visibleEntry.id}
          active={visibleEntry}
          focusOnMount={!guide}
          runs={runs}
          catalog={choices}
          loadRun={saved ? loadRun : undefined}
          request={service.compare}
          crossModelRequest={compareCrossModel}
        />
      )}
      {visibleRun && view !== "Overview" && !experiment && (
        <>
          {sample ? (
            view === "Playback" && playback
          ) : (
            <div hidden={view !== "Playback"}>{playback}</div>
          )}
          {view === "Buckets" && (
            <Buckets
              key={visibleRun.id}
              spec={visibleRun.spec}
              original={visibleRun.result}
              swaps={visibleRun.swaps ?? noSwaps}
              edit={visibleRun.edit}
              headingRef={bucketHeading}
              guidedSeed={guide ? 50_430 : undefined}
              readOnly={!authoring}
              view={bucketViews[visibleRun.id] ?? initialBucketView}
              onChange={(change) => updateBucketView(visibleRun.id, change)}
              onReplay={(draw) => replayBucketDraw(visibleRun, draw)}
              requestSwaps={(swaps, signal) =>
                service.swap(visibleRun.spec, visibleRun.result, swaps, signal)
              }
              onSwaps={(swaps, edit) => acceptSwaps(visibleRun, swaps, edit)}
            />
          )}
          {view === "Checks" && exportSource && (
            <CheckResults
              run={visibleRun.result}
              spec={visibleRun.spec}
              headingRef={checksHeading}
              {...(authoring && {
                onRecover: (field: Editor["focusField"]) =>
                  openEditor(visibleRun, undefined, field),
              })}
              actions={
                <>
                  <ExportButton
                    key={`${visibleRun.id}:${visibleRun.edit?.fingerprint ?? ""}`}
                    source={exportSource}
                  />
                  {authoring && active && (
                    <ReplayLauncher
                      key={visibleRun.id}
                      gameId={game.id}
                      audience={saved?.visibility}
                      onReplay={(replayed) =>
                        addRun(replayed.spec, replayed.run, replayed)
                      }
                      onSymbolReplay={
                        canImportSymbols ? importSymbol : undefined
                      }
                    />
                  )}
                </>
              }
            />
          )}
        </>
      )}
    </main>
  );
}

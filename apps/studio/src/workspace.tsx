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
import {
  Buckets,
  BucketSwapPractice,
  initialBucketView,
  referenceBucket,
  referenceDraw,
  referenceReplacementSeed,
  referenceSeed,
  selectBucket,
} from "./buckets/buckets";
import type { BucketView, GuidedBucketAction } from "./buckets/buckets";
import { Compare } from "./compare/compare";
import { FIXED_MODEL, createFixedDraft } from "./games/fixed-draft";
import type { FixedDraft } from "./games/fixed-draft";
import { REEL_MODEL, SYMBOL_MODEL } from "./games/client";
import type { SavedReelDraft } from "./games/reel-draft";
import type { SavedSymbolDraft } from "./games/symbol-draft";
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
import {
  ORIGINAL_THRESHOLDS,
  searchRunSpec,
  variantRunSpec,
} from "./optimize/study";
import { liveOverview } from "./overview/live-run";
import { Overview } from "./overview/overview";
import type { OverviewEdit } from "./overview/types";
import { Playback } from "./playback";
import type { PlaybackRun, PlaybackShortage } from "./playback";
import type {
  GuidedPlaybackTask,
  PlaybackMilestone,
} from "./playback/Playback";
import { CheckResults } from "./replay/checks";
import { ExportButton, ReplayLauncher } from "./replay/replay";
import type { FileExportSource } from "./replay/replay";
import { sendStudioRequest } from "./service-transport";
import { createSymbolDraft, prepareSymbolPlan } from "./symbols";
import { sameSymbolValue } from "./symbols/results";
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
import { PAYOUTS } from "./targets/service";
import { bucketLabels, TargetsSheet } from "./targets/targets-sheet";
import { PageHeading } from "./views";
import { RunDock } from "./workspace-run-dock";
import { openReelDraft } from "./reels/draft/draft";
import { createReelStarter } from "./reels/draft/starter";
import { ReelRunView, reelClient } from "./reels/workspace/reel-run-view";
import { ReelTargets } from "./reels/workspace/reel-targets";
import type { SubmittedReelRun } from "./reels/workspace/run";
import type { VerifiedReelReplay } from "./reels/workspace/service";
import type { ArrangementVariant } from "./reels/search/arrangement-search";
import { checkReference, prepareCheckRuns } from "./tour/keeping/files";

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

export interface SymbolWorkspaceRun {
  readonly model: "Symbols";
  readonly durable?: true;
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly submitted: SubmittedSymbolRun;
  readonly draft: SymbolDraft;
  readonly playback: ReturnType<typeof symbolPlayback>;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

export interface ReelWorkspaceRun {
  readonly model: "Reel strips";
  readonly id: string;
  readonly gameId: string;
  readonly sourceRunId?: string;
  readonly submitted: SubmittedReelRun;
  readonly swaps?: readonly Swap[];
  readonly edit?: SwapResult;
}

type RunEntry = WorkspaceRun | SymbolWorkspaceRun | ReelWorkspaceRun;

function isSymbolRun(entry: RunEntry): entry is SymbolWorkspaceRun {
  return "model" in entry && entry.model === "Symbols";
}

interface ReelEditingState {
  readonly model: "Reel strips";
  readonly initial: SavedReelDraft;
  readonly starter: boolean;
  readonly recovery?: true;
  readonly shortage?: undefined;
  readonly focusField?: undefined;
}

function reelEditingState(saved?: SavedReelDraft | null): ReelEditingState {
  return {
    model: "Reel strips",
    initial: saved ?? {
      applied: createReelStarter(),
      editor: null,
      modified: false,
    },
    starter: !saved,
  };
}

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
  readonly pendingEditor?: SymbolDraft | null;
  readonly modified?: boolean;
  readonly sessionOnly?: true;
  readonly starter: boolean;
  readonly shortage?: PlaybackShortage;
  readonly labels?: readonly string[] | undefined;
  readonly focusField?: OverviewEdit["field"] | undefined;
}

function symbolEditingState(
  saved?: SavedSymbolDraft | null,
): SymbolEditingState {
  const starter = createSymbolStarter();
  return {
    model: "Symbols",
    draft: saved?.draft ?? starter,
    submittedDraft: saved && !saved.modified ? saved.draft : starter,
    pendingEditor: saved?.editor ?? null,
    modified: saved?.modified ?? false,
    starter: !saved,
  };
}

const runViews = [
  "Overview",
  "Playback",
  "Buckets",
  "Compare",
  "Checks",
] as const;

export type GuidedRun = "short" | "optimized" | "reference";

export interface GuidedWorkspace {
  generate(run: GuidedRun, signal: AbortSignal): Promise<Run>;
  search(signal: AbortSignal): Promise<OddsSearch>;
  prepareChecks(signal: AbortSignal): Promise<void>;
  deficits(): readonly { bucket: number; label: string; missing: number }[];
  openDeficit(bucket: number): void;
  startShortPlayback(draw: number): void;
  show(run: GuidedRun, view: (typeof runViews)[number]): void;
  plan(run: Exclude<GuidedRun, "optimized">): void;
  inspect(run: GuidedRun, bucket: number, filter: BucketView["filter"]): void;
  replayReference(seed: number): void;
  showSearch(): void;
}

interface WorkspaceGuide {
  readonly navigation: Ref<GuidedWorkspace>;
  readonly plannedPayoutDraft: Ref<() => PayoutDraft | null>;
  readonly milestone: PlaybackMilestone | undefined;
  readonly playbackControls: HTMLElement | null;
  readonly playbackTask: GuidedPlaybackTask | undefined;
  readonly comparison:
    { readonly signal: AbortSignal; readonly revision: number } | undefined;
  readonly bucketSeed: number | undefined;
  readonly bucketAction: GuidedBucketAction | undefined;
  readonly swapPractice: number | undefined;
  readonly swapAction: Parameters<typeof BucketSwapPractice>[0]["guidedSwap"];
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
const shortSampleSpec = { ...initialSpec, budget: 110_000 };

function guidedRunKind(run: WorkspaceRun): GuidedRun {
  if (run.sourceRunId) return "optimized";
  return run.spec.budget === initialSpec.budget ? "reference" : "short";
}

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
  readonly activeModel?: string;
  readonly symbolDraft?: SavedSymbolDraft | null;
  readonly fixedDraftWritable?: boolean;
  readonly symbolDraftWritable?: boolean;
  readonly symbolsSupported?: boolean;
  readonly reelsSupported?: boolean;
  readonly reelDraft?: SavedReelDraft | null;
  readonly reelDraftWritable?: boolean;
  readonly readRuns: (
    signal: AbortSignal,
  ) => Promise<readonly StoredRunEntry[] | null>;
  readonly readRun: (
    id: string,
    signal: AbortSignal,
  ) => Promise<HydratedRun | null>;
  readonly select: (selection: Selection) => boolean;
  readonly updateDraft?: ((draft: FixedDraft) => boolean) | undefined;
  readonly updateReelDraft?: ((draft: SavedReelDraft) => boolean) | undefined;
  readonly updateSymbolDraft?:
    ((draft: SavedSymbolDraft) => boolean) | undefined;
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

function workspaceScrollOffset() {
  return (
    Number.parseFloat(
      document.documentElement.style.getPropertyValue(
        "--workspace-scroll-padding",
      ),
    ) || 0
  );
}

function revealWorkspaceTarget(
  target: HTMLElement,
  offset: number,
  alignStart: boolean,
) {
  const { top, bottom } = target.getBoundingClientRect();
  if (alignStart || top < offset || bottom > innerHeight) {
    window.scrollTo({ top: scrollY + top - offset, behavior: "instant" });
  }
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
  const comparisonSignal = guide?.comparison?.signal;
  const compareFixed = useMemo<typeof service.compare>(
    () =>
      comparisonSignal
        ? (active, baseline, results, signal) =>
            service.compare(
              active,
              baseline,
              results,
              AbortSignal.any([signal, comparisonSignal]),
            )
        : service.compare,
    [comparisonSignal],
  );
  const guidedSearch = useRef<OddsSearch | null>(null);
  const guidedRuns = useRef(new Map<GuidedRun, WorkspaceRun>());
  const [runs, setRuns] = useState<readonly RunEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(
    saved?.selectedRunId ?? null,
  );
  const fixedSelection = useRef(
    (saved?.activeModel ?? FIXED_MODEL) === FIXED_MODEL
      ? (saved?.selectedRunId ?? null)
      : null,
  );
  const workingSelection = useRef<Selection>({
    activeModel: saved?.activeModel ?? FIXED_MODEL,
    view: saved?.view === "run" ? "run" : "targets",
    selectedRunId: saved?.selectedRunId ?? null,
  });
  const fixedDraftEdited = useRef<boolean | undefined>(undefined);
  const [editor, setEditor] = useState<
    Editor | SymbolEditingState | ReelEditingState | null
  >(() =>
    saved && (!saved.editable || saved.view === "run")
      ? null
      : saved?.activeModel === SYMBOL_MODEL
        ? symbolEditingState(saved.symbolDraft)
        : saved?.activeModel === REEL_MODEL
          ? reelEditingState(saved.reelDraft)
          : { spec: guide ? shortSampleSpec : initialSpec },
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
  const reelDraft = useRef(saved?.reelDraft ?? null);
  const [unwrittenReelDraft, setUnwrittenReelDraft] = useState(false);
  const [sessionOnly, setSessionOnly] = useState(false);
  const [unwrittenSymbolDraft, setUnwrittenSymbolDraft] = useState(false);
  useLayoutEffect(() => {
    onSessionOnlyChange?.(
      sessionOnly || unwrittenSymbolDraft || unwrittenReelDraft,
    );
  }, [
    onSessionOnlyChange,
    sessionOnly,
    unwrittenSymbolDraft,
    unwrittenReelDraft,
  ]);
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
  const [viewActivation, setViewActivation] = useState(0);
  const lastActivation = useRef(0);
  const [bucketViews, setBucketViews] = useState<
    Readonly<Record<string, BucketView>>
  >({});
  const [replay, setReplay] = useState<{ draw: number; revision: number }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const bucketHeading = useRef<HTMLHeadingElement>(null);
  const checksHeading = useRef<HTMLHeadingElement>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  const overviewTab = useRef<HTMLButtonElement>(null);
  const restoreOverviewFocus = useRef(false);
  const runPicker = useRef<HTMLSelectElement>(null);
  const unavailableHeading = useRef<HTMLParagraphElement>(null);
  const workspaceRoot = useRef<HTMLElement>(null);
  const activeEntry = runs.find(({ id }) => id === activeId);
  const activeRun =
    activeEntry && isFixedRun(activeEntry) ? activeEntry : undefined;
  const visibleEntry = editor ? null : activeEntry;
  const visibleRun = editor ? null : activeRun;
  const symbolRun =
    visibleEntry && isSymbolRun(visibleEntry) ? visibleEntry : null;
  const activeReel =
    activeEntry && "model" in activeEntry && activeEntry.model === "Reel strips"
      ? activeEntry
      : null;
  const reelRun = editor ? null : activeReel;
  const symbolClient = useMemo(() => createSymbolClient(sendStudioRequest), []);
  const fixedRuns = useMemo(() => runs.filter(isFixedRun), [runs]);
  const selectedEntry = catalog?.find((run) => run.runId === activeId);
  const authoring = !saved || saved.editable;
  const canEditFixed = authoring && saved?.fixedDraftWritable !== false;
  const canEditSymbols = authoring && saved?.symbolDraftWritable !== false;
  const canEditReels = Boolean(
    authoring && saved?.reelsSupported && saved.reelDraftWritable && !guide,
  );
  const reader = Boolean(saved?.onCopy);
  const hasSavedWorkspace = Boolean(saved);
  const hydrated = useRef(new Set<string>());
  const loaded = new Map(runs.map((run) => [run.id, run]));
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
    if (active && visibleEntry) rememberViewed(visibleEntry.id);
  }, [active, visibleEntry]);
  const canCompare =
    !reader &&
    visibleEntry &&
    choices.some((run) => run.id !== visibleEntry.id && run.budget !== null);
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
  const reelExport = useMemo(
    () =>
      activeReel
        ? {
            ...activeReel,
            apiVersion: 3 as const,
            gameTitle: game.name,
            label: "Seed " + activeReel.submitted.spec.seed,
          }
        : null,
    [activeReel, game.name],
  );
  const symbolExport = useMemo<SymbolExportSource | null>(
    () =>
      activeEntry && isSymbolRun(activeEntry)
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
  const canCheck = Boolean(
    (visibleRun && exportSource) || (symbolRun && symbolExport) || reelRun,
  );
  const view =
    (selectedView === "Compare" && !canCompare) ||
    (selectedView === "Checks" && !canCheck)
      ? "Playback"
      : selectedView;
  const reelView = experiment ? "Optimize" : view === "Compare" ? null : view;
  const visibleRunId = visibleEntry?.id;
  const unavailableRun = Boolean(
    !editor &&
    activeId &&
    catalog &&
    !activeEntry &&
    (!selectedEntry || selectedEntry.availability === "unavailable"),
  );
  const restoringRuns = Boolean(
    saved &&
    !readError &&
    (catalog === null ||
      (!editor &&
        activeId &&
        !activeEntry &&
        selectedEntry?.availability === "available")),
  );

  useLayoutEffect(() => {
    registerExport?.(reelExport ?? symbolExport ?? exportSource);
    return () => registerExport?.(null);
  }, [exportSource, symbolExport, reelExport, registerExport]);

  useLayoutEffect(() => {
    currentRun.current =
      experiment || ((symbolRun || reelRun) && !active) ? null : visibleEntry;
    return () => {
      currentRun.current = null;
    };
  }, [active, visibleEntry, experiment, symbolRun, reelRun]);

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
      activeEntry ||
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
    activeEntry,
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
      workingSelection.current.view === "run" &&
      !selectView("targets", fixedSelection.current)
    )
      return;
    if (!accept(saved?.updateDraft?.(next))) return;
    fixedDraftEdited.current = true;
    setDraft(next);
    if (flush) saved?.flush?.();
  }

  function selectView(
    view: Selection["view"],
    selectedRunId: string | null,
    activeModel: Selection["activeModel"] = FIXED_MODEL,
  ) {
    if (!saved || reader) return true;
    const current = workingSelection.current;
    selectedRunId ??= current.selectedRunId;
    if (
      current.activeModel === activeModel &&
      current.view === view &&
      current.selectedRunId === selectedRunId
    )
      return true;
    const selection = { activeModel, view, selectedRunId };
    if (!accept(saved.select(selection))) return false;
    workingSelection.current = selection;
    if (activeModel === FIXED_MODEL && view === "run")
      fixedSelection.current = selectedRunId;
    return true;
  }

  useEffect(() => {
    if (!activeId || suspendedRef.current) return;
    const explicitView = viewActivation !== lastActivation.current;
    lastActivation.current = viewActivation;
    const focused = document.activeElement;
    if (
      focused === runPicker.current ||
      (editor && focused === selector.current)
    )
      return;
    if (restoreOverviewFocus.current) {
      restoreOverviewFocus.current = false;
      overviewTab.current?.focus({ preventScroll: true });
      return;
    }
    let target: HTMLElement | null;
    if (editor) {
      target =
        editor.focusField &&
        focused instanceof HTMLElement &&
        workspaceRoot.current?.contains(focused)
          ? focused
          : (recoveryHeading.current ?? heading.current);
    } else if (!visibleRunId) {
      target = unavailableHeading.current;
    } else if (experiment || view === "Overview" || view === "Compare") {
      if (!experiment && view === "Overview" && !explicitView) return;
      target = viewHeading.current;
    } else {
      target =
        view === "Checks"
          ? checksHeading.current
          : view === "Buckets"
            ? bucketHeading.current
            : heading.current;
    }
    if (!target) return;
    if (target !== focused) target.focus({ preventScroll: true });
    let offset = workspaceScrollOffset();
    revealWorkspaceTarget(target, offset, explicitView);
    let placedTop = target.getBoundingClientRect().top;
    const recheck = () => {
      if (document.activeElement !== target) return;
      // Scroll anchoring can change scrollY while keeping the heading still.
      // An intentional scroll moves the heading itself away from this point.
      if (Math.abs(target.getBoundingClientRect().top - placedTop) > 1) return;
      const alignedStart = Math.abs(placedTop - offset) <= 1;
      offset = workspaceScrollOffset();
      revealWorkspaceTarget(target, offset, alignedStart);
      placedTop = target.getBoundingClientRect().top;
    };
    const frame = requestAnimationFrame(recheck);
    // The shell can resize after focus moves, including during condensation.
    const observer = new MutationObserver(() => {
      if (workspaceScrollOffset() !== offset) recheck();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [
    activeId,
    editor,
    experiment,
    readError,
    unavailableRun,
    view,
    viewActivation,
    visibleRunId,
  ]);

  function openEditor(
    entry: WorkspaceRun,
    shortage = shortageFor(entry),
    focusField?: Editor["focusField"],
  ) {
    if (!canEditFixed || !selectView("targets", entry.id)) return;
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

  function fixedEntry(
    spec: RunSpec,
    result: Run,
    replayed?: VerifiedReplay,
    sourceRunId?: string,
  ): WorkspaceRun {
    return {
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      spec,
      result,
      ...(replayed ? { swaps: replayed.swaps, edit: replayed.edit } : {}),
      playback: playbackRun(spec, result),
    };
  }

  function addRun(
    spec: RunSpec,
    result: Run,
    replayed?: VerifiedReplay,
    sourceRunId?: string,
  ) {
    const entry = fixedEntry(spec, result, replayed, sourceRunId);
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
      workingSelection.current = {
        activeModel: FIXED_MODEL,
        view: "run",
        selectedRunId: entry.id,
      };
    }
    setRuns((previous) => [...previous, entry]);
    setView(replayed ? "Checks" : "Playback");
    showRun(entry);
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
    const local = loaded.get(id);
    const choice = catalog?.find((entry) => entry.runId === id);
    if (
      local
        ? !isSymbolRun(local) || local.durable
        : choice?.availability === "available"
    ) {
      const model = local
        ? isFixedRun(local)
          ? FIXED_MODEL
          : isSymbolRun(local)
            ? SYMBOL_MODEL
            : REEL_MODEL
        : ((choice?.availability === "available" ? choice.model : undefined) ??
          FIXED_MODEL);
      if (!selectView("run", id, model)) return;
    }
    setReplay(undefined);
    setReadError(null);
    setActiveId(id);
    setEditor(null);
    setExperiment(false);
    setPendingExperiment(null);
  }

  function sampleRun(kind: GuidedRun) {
    return guidedRuns.current.get(kind);
  }

  function installSampleRun(
    kind: GuidedRun,
    spec: RunSpec,
    result: Run,
    sourceRunId?: string,
  ) {
    const existing = sampleRun(kind);
    if (existing) return existing;
    const entry = fixedEntry(spec, result, undefined, sourceRunId);
    guidedRuns.current.set(kind, entry);
    setRuns((previous) => [...previous, entry]);
    return entry;
  }

  function shortSample() {
    const run = sampleRun("short");
    if (!run)
      throw new Error("Generate the short run before starting the experiment.");
    return run;
  }

  async function searchSample(signal: AbortSignal) {
    signal.throwIfAborted();
    if (guidedSearch.current) return guidedSearch.current;
    const { spec, result } = shortSample();
    const search = await service.search(searchRunSpec(spec, result), signal);
    signal.throwIfAborted();
    if (search.selected.candidate.estimatedDraws !== "100348")
      throw new Error("The search differs from the Midnight Valley example.");
    guidedSearch.current = search;
    return search;
  }

  async function generateSample(kind: GuidedRun, signal: AbortSignal) {
    signal.throwIfAborted();
    const existing = sampleRun(kind);
    if (existing) return existing.result;
    const source = kind === "optimized" ? shortSample() : undefined;
    const search = source ? await searchSample(signal) : undefined;
    const spec =
      source && search
        ? variantRunSpec(
            searchRunSpec(source.spec, source.result),
            search.selected,
          )
        : kind === "reference"
          ? initialSpec
          : shortSampleSpec;
    const result = await service.generate(spec, signal);
    signal.throwIfAborted();
    if (kind !== "reference")
      checkReference(result, kind === "short" ? "diagnostic" : "pool");
    else if (
      result.drawBuckets.length !== spec.budget ||
      result.candidates.counts[referenceBucket] !== 140 ||
      result.retained.counts[referenceBucket] !== 59 ||
      PAYOUTS[referenceBucket] !== 150 ||
      referenceSeed - spec.seed + 1 !== referenceDraw ||
      result.drawBuckets[referenceDraw - 1] !== referenceBucket ||
      !result.shuffledSeeds.includes(referenceSeed) ||
      result.drawBuckets[referenceReplacementSeed - spec.seed] !==
        referenceBucket ||
      result.shuffledSeeds.includes(referenceReplacementSeed)
    )
      throw new Error(
        "The reference run differs from the Midnight Valley example.",
      );
    return installSampleRun(kind, spec, result, source?.id).result;
  }

  useImperativeHandle(guide?.navigation, () => ({
    generate: generateSample,
    search: searchSample,
    prepareChecks: (signal) =>
      prepareCheckRuns(
        {
          generate: service.generate,
          find: sampleRun,
          install: installSampleRun,
        },
        signal,
      ),
    deficits() {
      const shortage = shortageFor(shortSample());
      return (shortage?.deficits ?? []).map(({ bucket, missing }) => ({
        bucket,
        label: bucketLabels[bucket]!,
        missing,
      }));
    },
    openDeficit(bucket) {
      openBucket(shortSample().id, bucket);
    },
    startShortPlayback(draw) {
      const run = shortSample();
      if (run !== visibleRun || experiment) showRun(run);
      setReplay((previous) => ({
        draw,
        revision: (previous?.revision ?? 0) + 1,
      }));
      setView("Playback");
    },
    show(kind, destination) {
      const run = sampleRun(kind);
      if (!run) return;
      if (run !== visibleRun || experiment) showRun(run);
      setView(destination);
    },
    plan(kind) {
      const spec = kind === "short" ? shortSampleSpec : initialSpec;
      if (editor?.model || editor?.spec !== spec) {
        setEditor({ spec });
        setExperiment(false);
      }
    },
    inspect(kind, bucket, filter) {
      const run = sampleRun(kind);
      if (!run) return;
      if (run !== visibleRun || experiment) showRun(run);
      updateBucketView(run.id, () => ({
        ...initialBucketView,
        bucket,
        filter,
      }));
      setView("Buckets");
    },
    replayReference(seed) {
      const run = sampleRun("reference");
      if (!run) return;
      if (run !== visibleRun || experiment) showRun(run);
      const draw = seed - run.spec.seed + 1;
      setReplay((previous) => ({
        draw,
        revision: (previous?.revision ?? 0) + 1,
      }));
      setView("Playback");
    },
    showSearch() {
      const run = sampleRun("short");
      if (!run || (experiment && run === visibleRun)) return;
      showRun(run);
      startExperiment(run);
    },
  }));

  function switchModel(next: string) {
    if (next === model) return;
    if (next === "Reel strips") {
      if (!canEditReels || !selectView("targets", null, REEL_MODEL)) return;
      setEditor(reelEditingState(reelDraft.current));
    } else if (next === "Symbols") {
      if (!canEditSymbols) return;
      if (saved?.symbolsSupported) {
        if (!selectView("targets", null, SYMBOL_MODEL)) return;
      } else setSessionOnly(true);
      symbolsDraft.current ??= symbolEditingState(saved?.symbolDraft);
      if (symbolsDraft.current.sessionOnly) {
        symbolsDraft.current = symbolEditingState(saved?.symbolDraft);
      }
      setEditor(symbolsDraft.current);
    } else {
      if (!canEditFixed || !selectView("targets", null)) return;
      setEditor(fixedDraft.current);
    }
    saved?.flush?.();
    restoreSelector.current = true;
  }

  function openSymbolEditor(
    entry: SymbolWorkspaceRun,
    focusField?: OverviewEdit["field"],
  ) {
    if (!canEditSymbols) return;
    if (entry.durable && !selectView("targets", entry.id, SYMBOL_MODEL)) return;
    setExperiment(false);
    setPendingExperiment(null);
    const shortage = symbolShortage(entry.submitted);
    const remembered =
      symbolsDraft.current ??
      (saved?.symbolDraft ? symbolEditingState(saved.symbolDraft) : null);
    const rememberedSpec =
      remembered && !remembered.modified
        ? prepareSymbolPlan(remembered.draft)
        : null;
    const preserveDraft =
      entry.durable &&
      remembered &&
      !remembered.sessionOnly &&
      (remembered.modified ||
        remembered.pendingEditor ||
        (rememberedSpec?.valid &&
          sameSymbolValue(rememberedSpec.value, entry.submitted.spec)));
    const opening: SymbolEditingState = {
      model: "Symbols",
      draft: preserveDraft ? remembered.draft : entry.draft,
      pendingEditor: preserveDraft ? (remembered.pendingEditor ?? null) : null,
      modified: preserveDraft ? (remembered.modified ?? false) : false,
      submittedDraft: entry.draft,
      starter: false,
      ...(!entry.durable && { sessionOnly: true as const }),
      ...(shortage ? { shortage, labels: entry.playback.bucketLabels } : {}),
      focusField: focusField ?? (shortage ? "budget" : undefined),
    };
    if (entry.durable && !preserveDraft) saveSymbolDraft(opening, true);
    else if (!opening.sessionOnly) symbolsDraft.current = opening;
    setEditor(opening);
  }

  function saveSymbolDraft(next: SymbolEditingState, flush?: boolean) {
    if (!next.sessionOnly)
      symbolsDraft.current = { ...next, focusField: undefined };
    if (next.sessionOnly || !saved?.symbolsSupported) {
      setSessionOnly(true);
    } else {
      const queued = accept(
        saved.updateSymbolDraft?.({
          draft: next.draft,
          editor: next.pendingEditor ?? null,
          modified: next.modified ?? false,
        }),
      );
      setUnwrittenSymbolDraft(!queued);
      if (queued && flush) saved.flush?.();
    }
  }

  function generatedSymbol(
    submitted: SubmittedSymbolRun,
    draft: SymbolDraft,
    source?: SymbolWorkspaceRun,
  ) {
    const durable = Boolean(
      saved?.symbolsSupported &&
      (source
        ? source.durable
        : editor?.model !== "Symbols" || !editor.sessionOnly),
    );
    const sourceRunId = source?.id;
    const entry: SymbolWorkspaceRun = {
      model: "Symbols",
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      submitted,
      draft,
      playback: symbolPlayback(submitted),
      ...(durable && { durable: true }),
    };
    if (durable) {
      const inputs = sourceRunId
        ? { origin: "variant" as const, sourceRunId }
        : { origin: "generated" as const };
      if (
        !accept(
          saved?.appendRun?.({
            type: "appendRun",
            runId: entry.id,
            model: SYMBOL_MODEL,
            spec: submitted.spec,
            ...inputs,
          }),
        )
      )
        return;
      workingSelection.current = {
        activeModel: SYMBOL_MODEL,
        view: "run",
        selectedRunId: entry.id,
      };
    } else setSessionOnly(true);
    const completed: SymbolEditingState = {
      model: "Symbols",
      draft,
      submittedDraft: draft,
      starter: false,
    };
    if (durable) saveSymbolDraft(completed, true);
    else if (!saved?.symbolsSupported) symbolsDraft.current = completed;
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
    generatedSymbol(submitted, draft, source);
  }

  function saveReelDraft(next: SavedReelDraft) {
    reelDraft.current = next;
    const queued = accept(saved?.updateReelDraft?.(next));
    setUnwrittenReelDraft(!queued);
    return queued;
  }

  function openReelTargets(entry: ReelWorkspaceRun, recovery = false) {
    if (!canEditReels || !selectView("targets", entry.id, REEL_MODEL)) return;
    const remembered = reelDraft.current;
    const draft =
      remembered?.modified || remembered?.editor
        ? remembered
        : {
            applied: openReelDraft(entry.submitted.spec),
            editor: null,
            modified: false,
          };
    // Save the editor's opening inputs as well, so reloading Targets opens the same run.
    saveReelDraft(draft);
    saved?.flush?.();
    setExperiment(false);
    setEditor({
      ...reelEditingState(draft),
      ...(recovery && { recovery: true }),
    });
  }

  function addReelRun(
    input: Extract<AppendRun, { model: typeof REEL_MODEL }>,
    submitted: SubmittedReelRun,
    replayed?: VerifiedReelReplay,
  ) {
    if (!accept(saved?.appendRun?.(input)))
      throw new Error(
        "The reel run could not be queued. Resolve the save issue and try again.",
      );
    const entry: ReelWorkspaceRun = {
      id: input.runId,
      gameId: game.id,
      model: "Reel strips",
      submitted,
      ...(input.origin === "variant" && { sourceRunId: input.sourceRunId }),
      ...(replayed && { swaps: replayed.swaps, edit: replayed.edit }),
    };
    workingSelection.current = {
      activeModel: REEL_MODEL,
      view: "run",
      selectedRunId: entry.id,
    };
    setRuns((previous) => [...previous, entry]);
    setView(replayed ? "Checks" : "Overview");
    setViewActivation((revision) => revision + 1);
    showRun(entry);
  }

  function generateReel(submitted: SubmittedReelRun, draft: SavedReelDraft) {
    addReelRun(
      {
        type: "appendRun",
        model: REEL_MODEL,
        origin: "generated",
        runId: crypto.randomUUID(),
        spec: submitted.spec,
      },
      submitted,
    );
    saveReelDraft({ ...draft, modified: false });
    saved?.flush?.();
  }

  async function generateReelVariant(
    variant: ArrangementVariant,
    signal: AbortSignal,
  ) {
    const submitted = await reelClient.generate(variant.spec, signal);
    signal.throwIfAborted();
    addReelRun(variant, submitted);
  }

  function importReel(replayed: VerifiedReelReplay) {
    if (!canEditReels || !active || replayed.bundle.gameId !== game.id) return;
    addReelRun(
      {
        type: "appendRun",
        model: REEL_MODEL,
        origin: "replay",
        runId: crypto.randomUUID(),
        bundle: replayed.bundle,
      },
      replayed.submitted,
      replayed,
    );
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
    if (entry !== currentRun.current || entry.gameId !== game.id) return false;
    setReplay((previous) => ({
      draw,
      revision: (previous?.revision ?? 0) + 1,
    }));
    setView("Playback");
    return true;
  }

  function acceptSwaps(
    entry: RunEntry,
    swaps: readonly Swap[],
    edit: SwapResult,
  ) {
    if (!authoring || entry !== currentRun.current || entry.gameId !== game.id)
      return;
    if (
      saved &&
      (!isSymbolRun(entry) || entry.durable) &&
      !accept(
        saved.replaceSwaps?.({
          type: "replaceSwaps",
          runId: entry.id,
          swaps,
          ...(!isFixedRun(entry) && {
            model: isSymbolRun(entry) ? SYMBOL_MODEL : REEL_MODEL,
          }),
        }),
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
    authoring &&
    visibleEntry &&
    !reelRun &&
    !experiment &&
    canExperiment(visibleEntry)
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
          <option disabled={!canEditFixed}>Fixed payouts</option>
          <option disabled={!canEditSymbols}>Symbols</option>
          {canEditReels && <option>Reel strips</option>}
        </select>
      </label>
      {editor?.model === "Symbols" &&
        (!saved?.symbolsSupported || editor.sessionOnly) && (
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
      guidedControls={guide?.playbackControls}
      guidedTask={guide?.playbackTask}
      edited={(visibleRun.swaps?.length ?? 0) > 0}
      recoveryLabel="Review shortfall and edit targets"
      {...(canEditFixed && {
        onRecover: (shortage: PlaybackShortage) =>
          openEditor(visibleRun, shortage),
      })}
      onOpenBucket={(bucket) => openBucket(visibleRun.id, bucket)}
    />
  );
  const pickedChoice =
    !editor && choices.find((choice) => choice.id === activeId);
  const dockView = editor
    ? "Targets"
    : experiment
      ? "Optimize"
      : visibleEntry
        ? view
        : restoringRuns
          ? "Restoring runs…"
          : activeId || readError
            ? "Run unavailable"
            : "No runs";
  const picker = choices.length > 0 && (
    <label className="workspace-run-picker">
      <span className="sr-only">Run</span>
      <select
        ref={runPicker}
        value={editor ? "" : (activeId ?? "")}
        onChange={(event) => selectRun(event.currentTarget.value)}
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
            {choice.symbol && " · Symbols"}
            {choice.reel && " · Reel strips"}
            {choice.swapCount > 0 && " · Edited"}
            {choice.budget === null
              ? " · Unavailable"
              : ` · ${count.format(choice.budget)} draws`}
          </option>
        ))}
      </select>
      <span className="workspace-run-selection" aria-hidden="true">
        <span>
          {game.kind === "example" && <small>Example</small>}
          {pickedChoice ? `Run ${pickedChoice.ordinal}` : "Select run"}
        </span>
      </span>
    </label>
  );
  function returnToRun() {
    restoreOverviewFocus.current = view === "Overview";
    setExperiment(false);
  }

  return (
    <main
      className={`studio-container workspace${sample ? " sample-workspace" : ""}`}
      data-tour-run={
        sample && visibleRun ? guidedRunKind(visibleRun) : undefined
      }
      data-tour-run-id={sample ? visibleRun?.id : undefined}
      data-tour-source-run-id={sample ? visibleRun?.sourceRunId : undefined}
      ref={workspaceRoot}
    >
      {active && !guide && (
        <RunDock current={dockView} picker={picker} runId={activeId}>
          {visibleEntry && !experiment ? (
            runViews
              .filter(
                (item) =>
                  (item !== "Compare" || canCompare) &&
                  (item !== "Checks" || canCheck),
              )
              .map((item) => (
                <button
                  key={item}
                  type="button"
                  ref={item === "Overview" ? overviewTab : undefined}
                  aria-current={view === item ? "page" : undefined}
                  onClick={() => {
                    setView(item);
                    setViewActivation((revision) => revision + 1);
                  }}
                >
                  {item}
                </button>
              ))
          ) : (
            <>
              <span aria-current={editor || experiment ? "page" : undefined}>
                {dockView}
              </span>
              {experiment && (
                <button
                  type="button"
                  className="workspace-run-back"
                  aria-label="Back to source run"
                  onClick={returnToRun}
                >
                  <span>Back to source run</span>
                  <span>Back</span>
                </button>
              )}
            </>
          )}
        </RunDock>
      )}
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
                {reelRun && canEditReels && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => openReelTargets(reelRun)}
                  >
                    Edit targets
                  </button>
                )}
                {reelRun &&
                  canEditReels &&
                  !experiment &&
                  canExperiment(reelRun) && (
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => setExperiment(true)}
                    >
                      Optimize strip order
                    </button>
                  )}
                {symbolRun && canEditSymbols && (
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
                    {canEditFixed && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => openEditor(visibleRun)}
                      >
                        Edit targets
                      </button>
                    )}
                  </>
                )}
                {visibleEntry && saved?.onCopy && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => saved.onCopy?.(visibleEntry.id)}
                  >
                    Copy run
                  </button>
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
              ? `Seed ${count.format(symbolRun.submitted.spec.seed)} · Symbols · ${symbolRun.submitted.spec.model.rules.mode === "lines" ? "Lines" : "Any Pays"}${symbolRun.durable ? "" : " · Session only"}`
              : reelRun
                ? `Seed ${count.format(reelRun.submitted.spec.seed)} · Reel strips · ${reelRun.submitted.spec.model.rules.mode === "lines" ? "Lines" : "Any Pays"}`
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
          <p
            role="alert"
            tabIndex={-1}
            ref={unavailableRun ? undefined : unavailableHeading}
          >
            {readError}
          </p>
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
      {restoringRuns && (
        <p role="status" className="saved-work-notice">
          Restoring saved runs…
        </p>
      )}
      {unavailableRun && (
        <div className="saved-work-notice">
          <p role="alert" tabIndex={-1} ref={unavailableHeading}>
            This run is unavailable. Choose another saved run.
          </p>
          {canEditFixed && (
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
                    {
                      (editor.model === "Symbols"
                        ? editor.labels
                        : bucketLabels)?.[bucket]
                    }{" "}
                    needs {count.format(missing)} more
                  </li>
                ))}
              </ul>
            </section>
          )}
          {editor.model === "Reel strips" ? (
            active &&
            canEditReels && (
              <ReelTargets
                initial={reelDraft.current ?? editor.initial}
                starter={editor.starter}
                recovery={Boolean(editor.recovery)}
                client={reelClient}
                modelSelector={modelSelector}
                headingRef={heading}
                onSave={saveReelDraft}
                onGenerated={generateReel}
              />
            )
          ) : editor.model === "Symbols" ? (
            <SymbolTargets
              initialDraft={editor.draft}
              submittedDraft={editor.submittedDraft}
              pendingEditor={editor.pendingEditor ?? null}
              durable={Boolean(saved?.symbolsSupported && !editor.sessionOnly)}
              starter={editor.starter}
              modelSelector={modelSelector}
              onDraftChange={(draft, pendingEditor, flush) =>
                saveSymbolDraft(
                  {
                    ...editor,
                    draft,
                    pendingEditor,
                    modified: !sameSymbolValue(draft, editor.submittedDraft),
                  },
                  flush,
                )
              }
              onDraftFlush={saved?.flush}
              onGenerated={generatedSymbol}
              headingRef={heading}
              focusField={editor.focusField}
              active={active}
            />
          ) : (
            <TargetsSheet
              key={guide ? editor.spec.budget : undefined}
              game={game}
              initialSpec={editor.spec}
              submittedSpec={
                saved
                  ? (activeRun?.spec ??
                    fixedRuns.find(({ id }) => id === fixedSelection.current)
                      ?.spec ??
                    editor.submittedSpec ??
                    editor.spec)
                  : (editor.submittedSpec ?? editor.spec)
              }
              sessionDraft={
                saved ? fixedDraft.current.savedDraft : editor.savedDraft
              }
              savedDraft={editor.useDurableDraft === false ? undefined : draft}
              symbolsSupported={saved?.symbolsSupported}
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
          headingRef={viewHeading}
          guidedSearch={guide ? (guidedSearch.current ?? undefined) : undefined}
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
                pendingExperiment.trigger.focus({ preventScroll: true });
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
          headingRef={viewHeading}
          onGenerated={(submitted) => addSymbolVariant(symbolRun, submitted)}
        />
      )}
      {symbolRun && !experiment && (
        <>
          {symbolSummary && (
            <Overview
              embedded
              headingRef={viewHeading}
              run={symbolSummary.run}
              history={symbolSummary.history}
              onSelectBucket={({ runId, bucketId }) => {
                const index = symbolRun.submitted.run.keys.indexOf(bucketId);
                if (index >= 0) openBucket(runId, index);
              }}
              {...(canEditSymbols && {
                onRequestEdit: ({ field }: OverviewEdit) =>
                  openSymbolEditor(symbolRun, field),
              })}
              onStartExperiment={experimentAction}
            />
          )}
          <div hidden={view !== "Playback"}>
            <Playback
              key={`${symbolRun.id}:${replay?.revision ?? 0}`}
              run={symbolRun.playback}
              headingRef={heading}
              initialDraw={
                replay?.draw ??
                (hydrated.current.has(symbolRun.id) ? 0 : undefined)
              }
              visible={active && view === "Playback"}
              edited={(symbolRun.swaps?.length ?? 0) > 0}
              recoveryLabel="Review shortfall and edit targets"
              {...(canEditSymbols && {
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
                canEditSymbols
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
                      onReelReplay={canEditReels ? importReel : undefined}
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
          headingRef={viewHeading}
          run={overview.run}
          history={overview.history}
          onSelectBucket={({ runId, bucketId }) =>
            openBucket(runId, Number(bucketId))
          }
          {...(canEditFixed && {
            onRequestEdit: ({ field }: OverviewEdit) =>
              openEditor(visibleRun, undefined, field),
          })}
          onStartExperiment={experimentAction}
          onTightenBudget={
            canEditFixed && visibleRun.spec.budget > visibleRun.spec.poolSize
              ? () => tightenBudget(visibleRun)
              : undefined
          }
        />
      )}
      {active && reelRun && reelExport && reelView && (
        <ReelRunView
          key={reelRun.id + "/" + reelView}
          entry={reelExport}
          view={reelView}
          headingRef={
            experiment || view === "Overview"
              ? viewHeading
              : view === "Buckets"
                ? bucketHeading
                : view === "Checks"
                  ? checksHeading
                  : heading
          }
          onRecover={
            canEditReels ? () => openReelTargets(reelRun, true) : undefined
          }
          onSwaps={
            canEditReels
              ? (swaps, edit) => acceptSwaps(reelRun, swaps, edit)
              : undefined
          }
          onVariant={generateReelVariant}
          replay={
            canEditReels
              ? {
                  gameId: game.id,
                  audience: saved?.visibility,
                  onReplay: (replayed) =>
                    addRun(replayed.spec, replayed.run, replayed),
                  onSymbolReplay: importSymbol,
                  onReelReplay: importReel,
                }
              : undefined
          }
        />
      )}
      {visibleEntry && view === "Compare" && !experiment && (
        <Compare
          key={`${visibleEntry.id}:${guide?.comparison?.revision ?? 0}`}
          active={visibleEntry}
          focusOnMount={false}
          headingRef={viewHeading}
          runs={runs}
          catalog={choices}
          loadRun={saved ? loadRun : undefined}
          request={compareFixed}
          crossModelRequest={compareCrossModel}
          reelClient={reelClient}
          gameTitle={game.name}
        />
      )}
      {visibleRun && view !== "Overview" && !experiment && (
        <>
          {sample ? (
            view === "Playback" && playback
          ) : (
            <div hidden={view !== "Playback"}>{playback}</div>
          )}
          {view === "Buckets" &&
            guide?.swapPractice !== undefined &&
            visibleRun === sampleRun("reference") && (
              <BucketSwapPractice
                key={guide.swapPractice}
                spec={visibleRun.spec}
                original={visibleRun.result}
                headingRef={bucketHeading}
                guidedSwap={guide.swapAction}
                requestSwaps={(swaps, signal) =>
                  service.swap(
                    visibleRun.spec,
                    visibleRun.result,
                    swaps,
                    signal,
                  )
                }
              />
            )}
          {view === "Buckets" && guide?.swapPractice === undefined && (
            <Buckets
              key={visibleRun.id}
              spec={visibleRun.spec}
              original={visibleRun.result}
              swaps={visibleRun.swaps ?? noSwaps}
              edit={visibleRun.edit}
              headingRef={bucketHeading}
              guidedSeed={guide?.bucketSeed}
              guidedBucket={
                visibleRun === sampleRun("reference")
                  ? guide?.bucketAction
                  : undefined
              }
              readOnly={
                !authoring ||
                (Boolean(guide) && visibleRun === sampleRun("reference"))
              }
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
                      onReelReplay={canEditReels ? importReel : undefined}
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

import {
  useEffect,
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
import { sendStudioRequest } from "./service-transport";
import { createSymbolClient, createSymbolDraft } from "./symbols";
import type { SubmittedSymbolRun, SymbolDraft } from "./symbols";
import { SymbolSearch } from "./symbols/search/symbol-search";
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
import { createServiceClient, parseRunSpec, PAYOUTS } from "./targets/service";
import type {
  ReplayedRun,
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

const initialSpec = parseRunSpec({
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
const symbolClient = createSymbolClient(sendStudioRequest);
const noSwaps: readonly Swap[] = [];

function canExperiment(run: RunEntry): boolean {
  const spec = isFixedRun(run) ? run.spec : run.submitted.spec;
  return spec.budget >= spec.poolSize;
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
  registerExport?: (source: ReplaySource | null) => void;
  onSessionOnlyChange?: (dirty: boolean) => void;
  active?: boolean;
  guide?: WorkspaceGuide | undefined;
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
}: WorkspaceProps) {
  const suspendedRef = useRef(!active || Boolean(guide));
  useLayoutEffect(() => {
    suspendedRef.current = !active || Boolean(guide);
  }, [active, guide]);
  const shortageTitle = useId();
  const guidedSearch = useRef<OddsSearch | null>(null);
  const [runs, setRuns] = useState<readonly RunEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | SymbolEditingState | null>({
    spec: initialSpec,
  });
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
  const fixedRuns = useMemo(() => runs.filter(isFixedRun), [runs]);
  const runOrdinals = useMemo(
    () => new Map(runs.map(({ id }, index) => [id, index + 1])),
    [runs],
  );
  const canCompare =
    visibleRun &&
    fixedRuns.some(
      (run) => run.id !== visibleRun.id && run.gameId === visibleRun.gameId,
    );
  const view =
    (selectedView === "Compare" && !canCompare) ||
    (symbolRun && selectedView !== "Playback" && selectedView !== "Overview")
      ? "Playback"
      : selectedView;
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

  useLayoutEffect(() => {
    registerExport?.(exportSource);
    return () => registerExport?.(null);
  }, [exportSource, registerExport]);

  useLayoutEffect(() => {
    currentRun.current = experiment ? null : visibleEntry;
    return () => {
      currentRun.current = null;
    };
  }, [visibleEntry, experiment]);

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
    setExperiment(false);
    setPendingExperiment(null);
    setEditor({
      spec: entry.spec,
      submittedSpec: entry.spec,
      ...(shortage ? { shortage } : {}),
      focusField,
    });
  }

  function tightenBudget({ spec }: WorkspaceRun) {
    const budget =
      spec.budget === 500_000 && spec.poolSize === 100_000
        ? 110_000
        : spec.budget;
    setPendingExperiment(null);
    setEditor({
      spec: { ...spec, budget },
      submittedSpec: spec,
      focusField: "budget",
    });
  }

  function addRun(
    spec: RunSpec,
    result: Run,
    replayed?: ReplayedRun,
    sourceRunId?: string,
  ) {
    const entry: WorkspaceRun = {
      id: crypto.randomUUID(),
      gameId: game.id,
      ...(sourceRunId === undefined ? {} : { sourceRunId }),
      spec,
      result,
      ...(replayed ? { swaps: replayed.swaps, edit: replayed.edit } : {}),
      playback: {
        bucketIndices: result.drawBuckets,
        quotas: result.plan.quotas,
        payouts: PAYOUTS,
        bucketLabels,
        startingSeed: spec.seed,
        targetRtp: spec.rtpPercent,
      },
    };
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
  }

  function generated(spec: RunSpec, result: Run, sourceRunId?: string) {
    if (editor && !editor.model && game.kind === "personal") {
      fixedDraft.current = {
        spec,
        submittedSpec: spec,
        ...(fixedDraft.current.savedDraft
          ? { savedDraft: fixedDraft.current.savedDraft }
          : {}),
      };
    }
    addRun(spec, result, undefined, sourceRunId);
  }

  function showRun(entry: RunEntry) {
    if (entry.id !== activeId || editor) setReplay(undefined);
    setActiveId(entry.id);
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

  function updateBucketView(
    runId: string,
    change: (view: BucketView) => BucketView,
  ) {
    setBucketViews((previous) => ({
      ...previous,
      [runId]: change(previous[runId] ?? initialBucketView),
    }));
  }

  function openBucket(runId: string, index: number) {
    if (
      runId !== currentRun.current?.id ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= bucketLabels.length
    )
      return;
    if (actions?.openBucket) {
      actions.openBucket(runId, index);
      return;
    }
    showBucket(runId, index);
  }

  function showBucket(runId: string, index: number) {
    updateBucketView(runId, (previous) => selectBucket(previous, index));
    setView("Buckets");
  }

  function startExperiment(source: RunEntry) {
    if (actions?.startExperiment) actions.startExperiment(source.id);
    else setExperiment(true);
  }

  function requestExperiment(sourceRunId: string, trigger: HTMLButtonElement) {
    const source = currentRun.current;
    if (sourceRunId !== source?.id || !canExperiment(source)) return;
    if (source.swaps?.length) setPendingExperiment({ source, trigger });
    else startExperiment(source);
  }

  const experimentAction =
    visibleEntry && !experiment && canExperiment(visibleEntry)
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
        ? symbolOverview(symbolRun.id, symbolRun.submitted, symbolRun.playback)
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
      initialDraw={replay?.draw ?? (guide ? 0 : undefined)}
      visible={active && view === "Playback"}
      guidedMilestone={guide?.milestone}
      edited={(visibleRun.swaps?.length ?? 0) > 0}
      recoveryLabel="Review shortfall and edit targets"
      onRecover={(shortage) => openEditor(visibleRun, shortage)}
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
            {activeEntry && (
              <div className="workspace-run-actions">
                <label className="workspace-run-picker">
                  <span className="sr-only">Run</span>
                  <select
                    value={visibleEntry?.id ?? ""}
                    onChange={(event) => {
                      const run = runs.find(
                        ({ id }) => id === event.currentTarget.value,
                      );
                      if (run) showRun(run);
                    }}
                  >
                    {editor && (
                      <option value="" disabled>
                        Select a run
                      </option>
                    )}
                    {runs.map((entry, index) => {
                      const fixed = isFixedRun(entry);
                      const budget = fixed
                        ? entry.spec.budget
                        : entry.submitted.spec.budget;
                      return (
                        <option value={entry.id} key={entry.id}>
                          {game.kind === "example" ? "Example · " : ""}
                          Run {index + 1}
                          {!fixed
                            ? " · Symbols"
                            : (entry.swaps?.length ?? 0) > 0
                              ? " · Edited"
                              : ""}
                          {" · "}
                          {count.format(budget)} draws
                        </option>
                      );
                    })}
                  </select>
                </label>
                {symbolRun && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => openSymbolEditor(symbolRun)}
                  >
                    Edit targets
                  </button>
                )}
                {visibleRun && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => openEditor(visibleRun)}
                  >
                    Edit targets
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
              ? `Seed ${count.format(symbolRun.submitted.spec.seed)} · Symbols · ${symbolRun.submitted.spec.model.rules.mode === "lines" ? "Lines" : "Any Pays"}`
              : visibleRun
                ? `Seed ${count.format(visibleRun.spec.seed)} · ${visibleRun.spec.quotas.mode === "fixed" ? "Explicit quotas" : "Fitted quotas"}`
                : game.kind === "example"
                  ? "Payout quota case study"
                  : sample
                    ? "Payout quota case study"
                    : "Personal game"}
          </p>
        </div>
      </section>

      {visibleEntry && !experiment && (
        <nav aria-label="Run views" className="workspace-run-nav">
          {runViews
            .filter((item) =>
              symbolRun
                ? item === "Playback" || item === "Overview"
                : item !== "Compare" || canCompare,
            )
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
      {editor && (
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
            />
          ) : (
            <TargetsSheet
              game={game}
              initialSpec={editor.spec}
              submittedSpec={editor.submittedSpec ?? editor.spec}
              savedDraft={editor.savedDraft}
              onDraftChange={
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
      {pendingExperiment && pendingExperiment.source === visibleEntry && (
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
              onRequestEdit={({ field }) => openSymbolEditor(symbolRun, field)}
              onStartExperiment={experimentAction}
            />
          )}
          <div hidden={view !== "Playback"}>
            <Playback
              key={symbolRun.id}
              run={symbolRun.playback}
              headingRef={heading}
              visible={active && view === "Playback"}
              recoveryLabel="Review shortfall and edit targets"
              onRecover={() => openSymbolEditor(symbolRun)}
            />
          </div>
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
          onRequestEdit={({ field }) =>
            openEditor(visibleRun, undefined, field)
          }
          onStartExperiment={experimentAction}
          onTightenBudget={
            visibleRun.spec.budget > visibleRun.spec.poolSize
              ? () => tightenBudget(visibleRun)
              : undefined
          }
        />
      )}
      {visibleRun && view === "Compare" && !experiment && (
        <Compare
          key={visibleRun.id}
          active={visibleRun}
          focusOnMount={!guide}
          runs={fixedRuns}
          runOrdinals={runOrdinals}
          request={service.compare}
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
              view={bucketViews[visibleRun.id] ?? initialBucketView}
              onChange={(change) => updateBucketView(visibleRun.id, change)}
              onReplay={(draw) => {
                setReplay((previous) => ({
                  draw,
                  revision: (previous?.revision ?? 0) + 1,
                }));
                setView("Playback");
              }}
              requestSwaps={(swaps, signal) =>
                service.swap(visibleRun.spec, visibleRun.result, swaps, signal)
              }
              onSwaps={(swaps, edit) => {
                if (visibleRun !== currentRun.current) return;
                setRuns((previous) =>
                  previous.map((entry) =>
                    entry === visibleRun ? { ...entry, swaps, edit } : entry,
                  ),
                );
              }}
            />
          )}
          {view === "Checks" && exportSource && (
            <CheckResults
              run={visibleRun.result}
              spec={visibleRun.spec}
              headingRef={checksHeading}
              onRecover={(field) => openEditor(visibleRun, undefined, field)}
              actions={
                <>
                  <ExportButton
                    key={`${visibleRun.id}:${visibleRun.edit?.fingerprint ?? ""}`}
                    source={exportSource}
                  />
                  <ReplayLauncher
                    key={visibleRun.id}
                    gameId={game.id}
                    onReplay={(replayed) =>
                      addRun(replayed.spec, replayed.run, replayed)
                    }
                  />
                </>
              }
            />
          )}
        </>
      )}
    </main>
  );
}

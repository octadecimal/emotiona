import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useStudioSelector } from "../studio-preview/draft";
import {
  StageInspector,
  useStageInspector,
} from "../studio-preview/inspector-slot";
import { linesAuthoringJson } from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardFreeSpinsTourSeedPrefix } from "../studio-preview/orchard-free-spins";
import type { EditorProps } from "../studio-preview/registry";
import { feasibilityPlan } from "../targets/feasibility-client";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { targetSelection } from "../targets/live-mix-display";
import {
  registerTourEphemeralJob,
  unregisterTourEphemeralJob,
} from "../tour-v1/ephemeral-jobs";
import { emitTourEvent, useTourHost } from "../tour-v1/signals";
import {
  changeGenerationJob,
  extendGenerationJob,
  GenerationEvidenceError,
  generationMessage,
  GenerationRequestError,
  legacyMaxSeedBudget,
  maxRetainedSeeds,
  maxSeedBudget,
  missingGeneration,
  newGenerationId,
  readGenerationJob,
  requireGenerationOwner,
  submitGeneration,
} from "./client";
import type {
  GenerationJob,
  GenerationSettings,
  RetentionPolicy,
} from "./client";
import {
  BucketInspectorContent,
  buildPlaceholderGroups,
  CommandStrip,
  Discovery,
  PoolSummary,
  ShortfallCard,
  ShortfallInspectorContent,
  shortfallCount,
  vesselShade,
} from "./discovery";
import type { CommandStripProps } from "./discovery";
import { isWorking, useLiveGeneration } from "./live-run";
import {
  readLiveGeneration,
  renewGenerationDeadline,
  writeLiveGeneration,
} from "./live-state";
import type { LiveGeneration } from "./live-state";
import type { GenerationReport } from "./report";
import { useGenerationSelection, verifyGenerationSelection } from "./selection";
import type { SavedGenerationRun } from "./selection";
import { PoolImpactContent, WeightInspector } from "./weight-inspector";
import type {
  WeightInspectorSnapshot,
  WeightInspectorTarget,
} from "./weight-inspector";
import "./generation.css";

const legacyMaxRetainedSeeds = 2048;

const presets = {
  Preview: { seedBudget: 512, maxRetained: 512, seconds: 15 },
  Standard: { seedBudget: 10_000, maxRetained: 2048, seconds: 60 },
  Thorough: { seedBudget: 100_000, maxRetained: 10_000, seconds: 180 },
  Exhaustive: { seedBudget: 500_000, maxRetained: 10_000, seconds: 600 },
};

type Budget = (typeof presets)["Preview"];
type Preset = keyof typeof presets | "Custom";
type Extension = Pick<GenerationJob, "id" | "seedCount" | "failure"> & {
  maxRetained: number;
  retentionPolicy: RetentionPolicy;
};

export function retainedOutcomesFloor(targets: LinesDraft["targets"]): number {
  const ledger = buildAllocationLedger(targets);
  const zeroFloor =
    ledger.zero.probability.numerator > 0n
      ? Math.max(1, ledger.zero.minima.distinctSeeds ?? 0)
      : 0;
  const rangesFloor = ledger.ranges.reduce((total, range) => {
    const exactFloor = range.exacts.reduce(
      (sum, exact) =>
        exact.probability.numerator > 0n
          ? sum + Math.max(1, exact.minima.distinctSeeds ?? 0)
          : sum,
      0,
    );
    return total + Math.max(exactFloor, range.minima.distinctSeeds ?? 0);
  }, 0);
  return zeroFloor + rangesFloor;
}

function BudgetForm({
  source,
  busy,
  start,
  extend,
  clear,
  roundTargetsRevision,
  retainedFloor = 0,
  defaultPreset = "Standard",
}: {
  source?: Extension;
  busy: boolean;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  clear?: () => void;
  roundTargetsRevision?: number | undefined;
  retainedFloor?: number;
  defaultPreset?: Exclude<Preset, "Custom">;
}) {
  const [approvedRevision, setApprovedRevision] = useState<number>();
  const payoutOnly = roundTargetsRevision !== undefined;
  const payoutOnlyApproved =
    payoutOnly && approvedRevision === roundTargetsRevision;
  const [preset, setPreset] = useState<Preset>(
    source ? "Custom" : defaultPreset,
  );
  const isLegacy = source?.retentionPolicy === "global-limit";
  const seedCeiling = isLegacy ? legacyMaxSeedBudget : maxSeedBudget;
  const retainedCeiling = isLegacy ? legacyMaxRetainedSeeds : maxRetainedSeeds;
  const retainedOnly = source?.failure === "retained_outcomes";
  const [custom, setCustom] = useState<Budget>(() => {
    if (!source) return presets[defaultPreset];
    if (source.retentionPolicy === "global-limit") {
      return {
        seedBudget: Math.min(legacyMaxSeedBudget, source.seedCount * 2),
        maxRetained: Math.min(legacyMaxRetainedSeeds, source.maxRetained * 2),
        seconds: presets.Standard.seconds,
      };
    }
    if (source.failure === "retained_outcomes") {
      const nextRetained = Math.min(
        maxRetainedSeeds,
        Math.max(source.maxRetained + 1, source.maxRetained * 2),
      );
      const nextBudget = Math.min(
        maxSeedBudget,
        Math.max(source.seedCount, nextRetained),
      );
      return {
        seedBudget: nextBudget,
        maxRetained: Math.min(nextRetained, nextBudget),
        seconds: presets.Standard.seconds,
      };
    }
    const nextBudget = Math.min(maxSeedBudget, source.seedCount * 2);
    const nextRetained =
      nextBudget > source.seedCount
        ? source.maxRetained
        : Math.min(maxRetainedSeeds, source.maxRetained * 2);
    return {
      seedBudget: nextBudget,
      maxRetained: Math.min(nextRetained, nextBudget),
      seconds: presets.Standard.seconds,
    };
  });
  const budget = preset === "Custom" ? custom : presets[preset];
  const seedMinimum = source?.seedCount ?? 1;
  const retainedMinimum = source?.maxRetained ?? 1;
  const floorBlocked = !isLegacy && retainedFloor > budget.maxRetained;
  const canSubmit =
    !floorBlocked &&
    budget.seedBudget >= seedMinimum &&
    budget.seedBudget <= seedCeiling &&
    budget.maxRetained >= retainedMinimum &&
    budget.maxRetained <= Math.min(retainedCeiling, budget.seedBudget) &&
    budget.seconds >= 1 &&
    budget.seconds <= 900 &&
    (!source ||
      (retainedOnly
        ? budget.maxRetained > retainedMinimum
        : budget.seedBudget > seedMinimum ||
          budget.maxRetained > retainedMinimum));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || (payoutOnly && !payoutOnlyApproved)) return;
    if (source) extend(source, budget, approvedRevision);
    else start(budget, approvedRevision);
  }

  return (
    <form
      id="generation-budget-form"
      className="studio-preview-card generation-card"
      data-tour={source ? undefined : "generate-budget"}
      onSubmit={submit}
    >
      <h2>{source ? "Extend search budget" : "Search budget"}</h2>
      {!source && (
        <div
          className="studio-preview-actions generation-actions"
          role="group"
          aria-label="Budget preset"
        >
          {(
            ["Preview", "Standard", "Thorough", "Exhaustive", "Custom"] as const
          ).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === preset}
              onClick={() => {
                if (option === "Custom") setCustom(budget);
                setPreset(option);
              }}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <div className="generation-limits">
        <label>
          Seed limit{" "}
          <input
            type="number"
            value={budget.seedBudget || ""}
            readOnly={preset !== "Custom"}
            min={seedMinimum}
            max={seedCeiling}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seedBudget: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          Retained seed limit{" "}
          <input
            type="number"
            value={budget.maxRetained || ""}
            readOnly={preset !== "Custom"}
            min={retainedMinimum}
            max={Math.min(
              retainedCeiling,
              budget.seedBudget || retainedCeiling,
            )}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                maxRetained: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          Pause after (seconds){" "}
          <input
            type="number"
            value={budget.seconds || ""}
            readOnly={preset !== "Custom"}
            min={1}
            max={900}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seconds: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
      </div>
      <p>
        Retained seeds are apportioned across payout buckets and bound
        checkpoint storage. The time limit counts from submission or resume,
        including time in the queue. A connected Generate tab requests the
        pause, or requests it when you return.
      </p>
      <p>
        A complete payout pool requires every positive payout and all diversity
        minima. A search that reaches its limits can return partial evidence.
      </p>
      {source && (
        <p>
          {retainedOnly
            ? "This checkpoint saturated all positive payout buckets before meeting diversity minima. Raise the retained seed limit to continue."
            : "Increase a limit to continue discovery using this checkpoint’s frozen payout plan."}
        </p>
      )}
      {payoutOnly && (
        <label>
          <input
            type="checkbox"
            checked={payoutOnlyApproved}
            onChange={({ currentTarget }) =>
              setApprovedRevision(
                currentTarget.checked ? roundTargetsRevision : undefined,
              )
            }
          />{" "}
          {source
            ? "Extend the frozen payout search only"
            : "Search payout targets only"}
        </label>
      )}
      {floorBlocked && (
        <p role="alert">
          These diversity minima need at least {retainedFloor.toLocaleString()}{" "}
          retained outcomes. Raise retained outcomes or lower the minima.
        </p>
      )}
      <div className="studio-preview-actions generation-actions">
        <button
          type="submit"
          className="studio-preview-primary"
          data-tour={source ? undefined : "generate-start"}
          disabled={!canSubmit || busy || (payoutOnly && !payoutOnlyApproved)}
        >
          {source
            ? payoutOnly
              ? "Extend payout-only search"
              : "Extend search"
            : payoutOnly
              ? "Start payout-only search"
              : "Start search"}
        </button>
        {clear && (
          <button
            type="button"
            className="studio-preview-outline"
            onClick={clear}
          >
            Close extension
          </button>
        )}
      </div>
    </form>
  );
}

const stateLabels: Record<GenerationJob["state"], string> = {
  queued: "Queued",
  running: "Discovering outcomes",
  paused: "Job paused",
  cancelled: "Search ended",
  failed: "Budget reached",
  succeeded: "Search complete",
};
const failures: Record<string, string> = {
  seed_budget: "Seed limit reached before the pool was complete.",
  retained_outcomes:
    "All positive payout buckets reached their retention caps before diversity minima were met. Extend the budget with a higher retained seed limit.",
  retention_limit: "Retained seed limit reached.",
  work_limit: "Worker attempt limit reached.",
  storage_limit: "Reserved checkpoint storage exhausted.",
  replay_failed: "The worker could not replay an outcome.",
  invalid_checkpoint: "The worker could not verify the checkpoint.",
};

type GenerateTab = "discovery" | "shortfall";

function GenerateSubTabs({
  activeTab,
  onSelect,
}: {
  activeTab: GenerateTab;
  onSelect: (tab: GenerateTab) => void;
}) {
  return (
    <div
      className="studio-preview-tabs generation-tabs"
      role="group"
      aria-label="Generate views"
    >
      <button
        type="button"
        aria-pressed={activeTab === "discovery"}
        onClick={() => onSelect("discovery")}
      >
        Discovery
      </button>
      <button
        type="button"
        aria-pressed={activeTab === "shortfall"}
        onClick={() => onSelect("shortfall")}
      >
        Shortfall
      </button>
    </div>
  );
}

function summarizeStatus(report: GenerationReport, job?: GenerationJob | null) {
  const hasGap =
    report.missingKeys > 0 ||
    report.shortfalls.length > 0 ||
    Boolean(job?.state === "failed" && job.failure !== null);
  const label =
    job && isWorking(job)
      ? "Discovering outcomes"
      : job?.state === "paused"
        ? "Job paused"
        : report.saturated && hasGap
          ? "All buckets saturated"
          : hasGap
            ? "Budget reached"
            : "Quotas filled";

  return { hasGap, label };
}

function LiveJob({
  live,
  owner,
  autoPlay,
  placeholderGroups,
  forget,
  start,
  extend,
  busy,
  roundTargetsRevision,
  retainedFloor,
  activeTab,
  onSelectTab,
  inspectingWeights,
  weightTarget,
  weightSnapshot,
  onToggleWeights,
  onOpenWeightPayout,
  onInspectChange,
  onViewTarget,
  onAnalyze,
  onOpenBudget,
  defaultPreset = "Standard",
}: {
  live: LiveGeneration;
  owner: string;
  autoPlay: boolean;
  placeholderGroups: GenerationReport["groups"];
  forget: () => void;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  busy: boolean;
  roundTargetsRevision: number | undefined;
  retainedFloor: number;
  activeTab: GenerateTab;
  onSelectTab: (tab: GenerateTab) => void;
  inspectingWeights: boolean;
  weightTarget: WeightInspectorTarget | undefined;
  weightSnapshot: WeightInspectorSnapshot | null;
  onToggleWeights: (open: boolean) => void;
  onOpenWeightPayout: (groupId: string, payout: bigint) => void;
  onInspectChange: (snapshot: WeightInspectorSnapshot | null) => void;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  onAnalyze?: (() => void) | undefined;
  onOpenBudget: () => void;
  defaultPreset?: Exclude<Preset, "Custom">;
}) {
  const selection = useGenerationSelection();
  const run = useLiveGeneration(live, owner, (ref) => {
    selection?.remember(ref);
    unregisterTourEphemeralJob(ref.id);
    emitTourEvent({ type: "generate:completed", runId: ref.id });
  });
  const [extension, setExtension] = useState(false);
  const { job, frames, saved } = run;
  const last = frames.at(-1);
  const before = frames.at(-2);
  const observedRate =
    last &&
    before &&
    last.segment === before.segment &&
    last.segment === run.segment
      ? Math.round(
          ((last.report.searched - before.report.searched) * 1000) /
            (last.time - before.time),
        )
      : null;
  const workerRate = job?.roundsPerSecond ?? observedRate;
  const terminal =
    job &&
    job.expiresAt !== null &&
    run.settled &&
    run.connection === "connected";
  useEffect(() => {
    if (terminal) {
      unregisterTourEphemeralJob(live.id);
    }
  }, [live.id, terminal]);
  const canReconnect =
    run.connection === "wrong-owner" ||
    run.connection === "stopped" ||
    run.connection === "unavailable";
  const isLegacy = last?.report.retentionPolicy === "global-limit";
  const canExtend =
    terminal &&
    last &&
    (isLegacy
      ? job.seedCount < legacyMaxSeedBudget ||
        last.report.maxRetained < legacyMaxRetainedSeeds
      : job.failure === "retained_outcomes"
        ? last.report.maxRetained < maxRetainedSeeds
        : job.seedCount < maxSeedBudget ||
          last.report.maxRetained < maxRetainedSeeds);
  const failureMessage =
    job?.failure === "retained_outcomes" &&
    last &&
    last.report.maxRetained >= maxRetainedSeeds
      ? "All positive payout buckets reached their retention caps at the maximum retained seed limit before diversity minima were met."
      : job?.failure
        ? (failures[job.failure] ?? "The worker stopped before completion.")
        : null;
  const hasDiscovery = run.ownerVerified && frames.length > 0;
  const activeReport =
    (run.ownerVerified ? last?.report : undefined) ?? selection?.report ?? null;
  const fallbackGroup = activeReport?.groups[0];
  const canInspectWeights = Boolean(selection?.current && selection.report);
  const statusInfo = activeReport
    ? summarizeStatus(activeReport, job)
    : { hasGap: false, label: job ? stateLabels[job.state] : "Connecting" };

  const statusBase = canReconnect
    ? "Updates stopped"
    : !job
      ? "Connecting to job"
      : stateLabels[job.state];
  const statusText = [
    statusBase,
    run.connection === "reconnecting" ? "Reconnecting" : null,
    run.pressure ? "Waiting for a worker slot to read progress" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const working = Boolean(job && isWorking(job));
  const beaconState: CommandStripProps["beaconState"] = canReconnect
    ? "warn"
    : working
      ? "live"
      : job?.state === "failed" || statusInfo.hasGap
        ? "warn"
        : job?.state === "succeeded"
          ? "done"
          : "idle";

  const gapCount =
    !working && activeReport && statusInfo.hasGap
      ? Math.max(
          activeReport.shortfalls.length + activeReport.missingKeys,
          shortfallCount(activeReport) > 0 ? 1 : 0,
        )
      : 0;

  const commandBar: Omit<CommandStripProps, "vcr" | "progressPct"> = {
    statusText,
    beaconState,
    cursor:
      job && run.ownerVerified
        ? { searched: job.cursor, budget: job.seedCount }
        : null,
    jobIdShort: job && run.ownerVerified ? job.id.slice(0, 8) : undefined,
    roundsPerSecond: job && run.ownerVerified ? workerRate : undefined,
    warnProgress:
      beaconState === "warn" || Boolean(job?.failure) || statusInfo.hasGap,
    shortfallBadge: gapCount > 0 ? gapCount : undefined,
    onReviewShortfall:
      gapCount > 0 ? () => onSelectTab("shortfall") : undefined,
    onPauseJob:
      job && run.ownerVerified && isWorking(job)
        ? () => void run.control("pause")
        : undefined,
    onResumeJob:
      job && run.ownerVerified && job.state === "paused"
        ? () => void run.control("resume")
        : undefined,
    onEndSearch:
      job && run.ownerVerified && job.expiresAt === null
        ? () => void run.control("cancel")
        : undefined,
    jobActionsDisabled: run.busy || canReconnect,
    onExtendBudget:
      canExtend && !extension
        ? () => {
            setExtension(true);
            onOpenBudget();
          }
        : undefined,
    onAnalyze:
      terminal && !statusInfo.hasGap && saved && onAnalyze
        ? onAnalyze
        : undefined,
    onOpenBudget: terminal ? onOpenBudget : undefined,
    failureMessage: job && run.ownerVerified ? failureMessage : undefined,
    issue: run.issue || undefined,
    canReconnect,
    onReconnect: canReconnect ? run.reconnect : undefined,
    canForget: run.connection === "unavailable",
    onForget: run.connection === "unavailable" ? forget : undefined,
  };

  const poolImpactOverride: { title: string; content: ReactNode } | undefined =
    inspectingWeights && canInspectWeights
      ? {
          title: "Pool impact",
          content: (
            <PoolImpactContent
              snapshot={weightSnapshot}
              report={selection?.report ?? activeReport}
              hasGap={statusInfo.hasGap}
              onReviewShortfall={() => {
                onToggleWeights(false);
                onSelectTab("shortfall");
              }}
              onCloseWeights={() => onToggleWeights(false)}
            />
          ),
        }
      : undefined;

  const progressPct =
    job && job.seedCount > 0 ? (job.cursor / job.seedCount) * 100 : 0;

  return (
    <>
      {activeTab === "shortfall" ? (
        <>
          <StageInspector
            title={poolImpactOverride?.title ?? "Bucket inspector"}
          >
            {poolImpactOverride ? (
              poolImpactOverride.content
            ) : (
              <ShortfallInspectorContent
                report={activeReport}
                statusLabel={statusInfo.label}
                hasGap={statusInfo.hasGap}
                canInspectWeights={canInspectWeights}
                onInspectWeights={
                  canInspectWeights
                    ? () => {
                        onSelectTab("discovery");
                        onToggleWeights(true);
                      }
                    : undefined
                }
                onViewDiscovery={() => onSelectTab("discovery")}
              />
            )}
          </StageInspector>
          <CommandStrip {...commandBar} progressPct={progressPct} />
          <ShortfallCard
            report={activeReport}
            statusLabel={statusInfo.label}
            failureMessage={failureMessage}
            canExtend={Boolean(canExtend)}
            canInspectWeights={canInspectWeights}
            onExtend={canExtend ? () => setExtension(true) : undefined}
            onInspectWeights={
              canInspectWeights
                ? () => {
                    onSelectTab("discovery");
                    onToggleWeights(true);
                  }
                : undefined
            }
            onViewDiscovery={() => onSelectTab("discovery")}
          />
          {canExtend && extension && (
            <BudgetForm
              source={{
                id: job.id,
                seedCount: job.seedCount,
                maxRetained: last.report.maxRetained,
                failure: job.failure,
                retentionPolicy: last.report.retentionPolicy,
              }}
              busy={busy}
              start={start}
              extend={extend}
              clear={() => setExtension(false)}
              roundTargetsRevision={roundTargetsRevision}
              retainedFloor={retainedFloor}
            />
          )}
        </>
      ) : (
        <>
          {hasDiscovery ? (
            <Discovery
              frames={frames}
              placeholderGroups={placeholderGroups}
              runId={live.id}
              autoPlay={autoPlay}
              liveRunning={working}
              commandBar={commandBar}
              onViewTarget={onViewTarget}
              weightedPayouts={weightSnapshot?.weightedPayouts}
              dirtyPayout={weightSnapshot?.dirtyPayout}
              onInspectPayout={
                canInspectWeights ? onOpenWeightPayout : undefined
              }
              inspectorOverride={poolImpactOverride}
            />
          ) : (
            <>
              <StageInspector
                title={poolImpactOverride?.title ?? "Bucket inspector"}
              >
                {poolImpactOverride ? (
                  poolImpactOverride.content
                ) : (
                  <BucketInspectorContent
                    group={fallbackGroup}
                    shade={fallbackGroup ? vesselShade(0) : undefined}
                    weightedPayouts={weightSnapshot?.weightedPayouts}
                    dirtyPayout={weightSnapshot?.dirtyPayout}
                    onInspectPayout={
                      canInspectWeights ? onOpenWeightPayout : undefined
                    }
                    onViewTarget={onViewTarget}
                  />
                )}
              </StageInspector>
              <CommandStrip {...commandBar} progressPct={progressPct} />
            </>
          )}
          {canExtend && extension && (
            <BudgetForm
              source={{
                id: job.id,
                seedCount: job.seedCount,
                maxRetained: last.report.maxRetained,
                failure: job.failure,
                retentionPolicy: last.report.retentionPolicy,
              }}
              busy={busy}
              start={start}
              extend={extend}
              clear={() => setExtension(false)}
              roundTargetsRevision={roundTargetsRevision}
              retainedFloor={retainedFloor}
            />
          )}
          {terminal && !extension && (
            <BudgetForm
              busy={busy}
              start={start}
              extend={extend}
              roundTargetsRevision={roundTargetsRevision}
              retainedFloor={retainedFloor}
              defaultPreset={defaultPreset}
            />
          )}
          {run.ownerVerified && (
            <SavedResults
              inspecting={inspectingWeights}
              weightTarget={weightTarget}
              onToggleInspect={onToggleWeights}
              onInspectChange={onInspectChange}
            />
          )}
        </>
      )}
    </>
  );
}

function SavedResults({
  inspecting,
  weightTarget,
  onToggleInspect,
  onInspectChange,
}: {
  inspecting: boolean;
  weightTarget: WeightInspectorTarget | undefined;
  onToggleInspect: (open: boolean) => void;
  onInspectChange: (snapshot: WeightInspectorSnapshot | null) => void;
}) {
  const selection = useGenerationSelection();
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [refined, setRefined] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const weightContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (inspecting && weightTarget && weightContainerRef.current) {
      weightContainerRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [inspecting, weightTarget]);

  async function select(run: SavedGenerationRun) {
    if (!selection) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setIssue("");
    setPending(run.id);
    try {
      const report = await verifyGenerationSelection(
        run,
        selection.owner,
        next.signal,
      );
      if (next.signal.aborted) return;
      selection.select(run, report);
      onToggleInspect(false);
      emitTourEvent({ type: "generate:saved-select", runId: run.id });
    } catch (error) {
      if (!next.signal.aborted)
        setIssue(
          missingGeneration(error)
            ? "This saved result has expired or is unavailable."
            : generationMessage(error),
        );
    } finally {
      if (!next.signal.aborted) setPending(null);
    }
  }
  const active = selection?.current;
  return (
    <section
      className="studio-preview-card generation-card"
      data-tour="generate-saved-results"
      aria-label="Saved results"
    >
      <h2>Saved results</h2>
      {selection?.saved.length ? (
        <ul className="generation-saved">
          {selection.saved.map((run) => (
            <li key={run.id}>
              <button
                type="button"
                aria-pressed={run.id === active?.id}
                disabled={pending === run.id}
                onClick={() => void select(run)}
              >
                {pending === run.id ? "Opening" : "Result"} {run.id.slice(0, 8)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Completed and short searches with results appear here for 24 hours.
        </p>
      )}
      {selection?.report && <PoolSummary report={selection.report} />}
      {selection && active && selection.report && (
        <>
          {refined === active.id && (
            <p role="status">Saved a new result. Verify it before export.</p>
          )}
          <div className="studio-preview-actions generation-actions">
            <button
              type="button"
              className="studio-preview-soft"
              data-tour="generate-weights-toggle"
              aria-expanded={inspecting}
              onClick={() => onToggleInspect(!inspecting)}
            >
              {inspecting ? "Hide payout weights" : "Inspect payout weights"}
            </button>
          </div>
          {inspecting && (
            <div ref={weightContainerRef}>
              <WeightInspector
                run={active}
                owner={selection.owner}
                initialTarget={weightTarget}
                onInspectChange={onInspectChange}
                onSaved={(run, report) => {
                  selection.select(run, report);
                  setRefined(run.id);
                }}
              />
            </div>
          )}
        </>
      )}
      {issue && <p role="alert">{issue}</p>}
    </section>
  );
}

function GenerateWorkspace({
  draft,
  owner,
  onViewTarget,
  onAnalyze,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  owner: string;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  onAnalyze?: (() => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const tourHost = useTourHost();
  const storage = selection?.storage ?? "persistent";
  const { openInspector } = useStageInspector();
  const targets = useStudioSelector(
    draft.revision,
    ({ value }) => value.targets,
  );
  const roundTargetsRevision = useStudioSelector(
    draft.revision,
    ({ value, id }) => (value.targets?.roundTargets?.length ? id : undefined),
  );
  const retainedFloor = useStudioSelector(draft.revision, ({ value }) =>
    value.targets ? retainedOutcomesFloor(value.targets) : 0,
  );
  const defaultPreset: Exclude<Preset, "Custom"> = tourHost?.active
    ? "Preview"
    : "Standard";
  const defaultBudget = presets[defaultPreset];
  const placeholderGroups = useMemo(
    () => buildPlaceholderGroups(targets, defaultBudget.maxRetained),
    [defaultBudget.maxRetained, targets],
  );
  const [live, setLive] = useState(() =>
    storage === "memory"
      ? readLiveGeneration(owner, "memory")
      : readLiveGeneration(owner),
  );
  const [launchedJobId, setLaunchedJobId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<GenerateTab>("discovery");
  const [inspectingWeights, setInspectingWeights] = useState(false);
  const [weightTarget, setWeightTarget] = useState<WeightInspectorTarget>();
  const [weightSnapshot, setWeightSnapshot] =
    useState<WeightInspectorSnapshot | null>(null);
  const targetToken = useRef(0);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const action = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      if (action.current) {
        action.current.abort();
        action.current = null;
        setBusy(false);
      }
    },
    [],
  );

  const handleToggleWeights = useCallback((open: boolean) => {
    setInspectingWeights(open);
    if (open) {
      emitTourEvent({ type: "generate:weights" });
    } else {
      setWeightTarget(undefined);
    }
  }, []);

  const handleOpenWeightPayout = useCallback(
    (groupId: string, payout: bigint) => {
      targetToken.current += 1;
      setActiveTab("discovery");
      setInspectingWeights(true);
      setWeightTarget({ groupId, payout, token: targetToken.current });
      emitTourEvent({ type: "generate:weights" });
      openInspector();
    },
    [openInspector],
  );

  const handleSelectTab = useCallback((tab: GenerateTab) => {
    setActiveTab(tab);
    if (tab === "shortfall") {
      setInspectingWeights(false);
    }
  }, []);

  function publish(next: LiveGeneration | null) {
    setLive(next);
    if (storage === "memory") writeLiveGeneration(owner, next, "memory");
    else writeLiveGeneration(owner, next);
  }

  async function enqueue(
    id: string,
    budget: Budget,
    send: (signal: AbortSignal) => Promise<GenerationJob>,
  ) {
    if (action.current) return;
    const request = new AbortController();
    const { signal } = request;
    action.current = request;
    setBusy(true);
    setIssue("");
    try {
      let job;
      try {
        job = await send(signal);
      } catch (error) {
        // Preserve the generated ID across a lost response. A definitive 4xx
        // rejection is reported directly.
        if (
          signal.aborted ||
          error instanceof GenerationEvidenceError ||
          (error instanceof GenerationRequestError && error.status < 500)
        )
          throw error;
        try {
          await requireGenerationOwner(owner, signal);
          job = await readGenerationJob(id, signal);
        } catch (recovery) {
          if (!missingGeneration(recovery)) throw recovery;
          job = await send(signal);
        }
      }
      if (signal.aborted) return;
      const next = {
        id,
        seconds: budget.seconds,
        inputDigest: job.inputDigest,
      };
      if (storage === "memory") renewGenerationDeadline(owner, next, "memory");
      else renewGenerationDeadline(owner, next);
      setLaunchedJobId(id);
      publish(next);
      emitTourEvent({ type: "generate:started", jobId: id });
    } catch (error) {
      unregisterTourEphemeralJob(id);
      if (!signal.aborted) setIssue(generationMessage(error));
    } finally {
      if (!signal.aborted) {
        action.current = null;
        setBusy(false);
      }
    }
  }

  function canSearch(approvedRevision?: number) {
    const { id: revisionId, value: current } = draft.revision.get();
    if (
      current.targets.roundTargets?.length &&
      revisionId !== approvedRevision
    ) {
      setIssue(
        "Choose payout-only search to proceed with complete-round targets applied.",
      );
      return false;
    }
    return true;
  }

  function start(budget: Budget, approvedRevision?: number) {
    if (!canSearch(approvedRevision)) return;
    const current = draft.revision.get().value;
    const id = newGenerationId();
    const authoring: unknown = JSON.parse(linesAuthoringJson(current));
    const plan = feasibilityPlan(buildAllocationLedger(current.targets));
    const { seedBudget, maxRetained } = budget;
    const ephemeral = Boolean(tourHost?.active);
    const settings: GenerationSettings = {
      seedPrefix: ephemeral
        ? [...orchardFreeSpinsTourSeedPrefix]
        : Array.from(crypto.getRandomValues(new Uint8Array(24))),
      seedBudget,
      maxRetained,
      evidenceSeeds: Math.min(64, seedBudget),
      enumerationLimit: 10_000,
      retentionPolicy: "per-bucket",
    };
    if (ephemeral) {
      registerTourEphemeralJob(id, () =>
        changeGenerationJob(
          id,
          "cancel",
          owner,
          AbortSignal.timeout(5_000),
        ).then(
          () => undefined,
          () => undefined,
        ),
      );
    }
    void enqueue(id, budget, (signal) =>
      submitGeneration(
        {
          owner,
          id,
          draft: authoring,
          plan,
          settings,
          ...(ephemeral ? { ephemeral: true } : {}),
        },
        signal,
      ),
    );
  }

  function extend(
    source: Extension,
    { seedBudget, maxRetained, seconds }: Budget,
    approvedRevision?: number,
  ) {
    if (!canSearch(approvedRevision)) return;
    const id = newGenerationId();
    const budget = { seedBudget, maxRetained, seconds };
    void enqueue(id, budget, (signal) =>
      extendGenerationJob(
        source.id,
        { owner, id, seedBudget, maxRetained },
        signal,
      ),
    );
  }

  const scrollToBudget = useCallback(() => {
    const el = document.getElementById("generation-budget-form");
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, []);

  const savedReport = selection?.report ?? null;
  const canInspectWeights = Boolean(selection?.current && savedReport);
  const savedStatus = savedReport
    ? summarizeStatus(savedReport)
    : { hasGap: false, label: "Ready" };
  const savedFrames = useMemo(
    () => (savedReport ? [{ time: 0, segment: 0, report: savedReport }] : []),
    [savedReport],
  );
  const savedGapCount =
    savedReport && savedStatus.hasGap
      ? Math.max(
          savedReport.shortfalls.length + savedReport.missingKeys,
          shortfallCount(savedReport) > 0 ? 1 : 0,
        )
      : 0;
  const idleCommandBar: Omit<CommandStripProps, "vcr" | "progressPct"> = {
    statusText: savedReport
      ? savedStatus.hasGap
        ? "Budget reached"
        : "Quotas filled"
      : "Ready to discover",
    beaconState: savedReport ? (savedStatus.hasGap ? "warn" : "done") : "idle",
    cursor: null,
    idleSummary: savedReport
      ? `${savedReport.searched.toLocaleString()} / ${savedReport.seedBudget.toLocaleString()} seeds`
      : `0 / ${defaultBudget.seedBudget.toLocaleString()} seeds · ${defaultPreset}`,
    jobIdShort: selection?.current
      ? selection.current.id.slice(0, 8)
      : undefined,
    warnProgress: Boolean(savedReport && savedStatus.hasGap),
    shortfallBadge: savedGapCount > 0 ? savedGapCount : undefined,
    onReviewShortfall:
      savedGapCount > 0 ? () => handleSelectTab("shortfall") : undefined,
    onStartDefault:
      !savedReport && roundTargetsRevision === undefined
        ? () => start(defaultBudget)
        : undefined,
    startDisabled: busy || retainedFloor > defaultBudget.maxRetained,
    onAnalyze:
      savedReport && !savedStatus.hasGap && onAnalyze ? onAnalyze : undefined,
    onOpenBudget: scrollToBudget,
  };
  const idlePoolImpactOverride:
    { title: string; content: ReactNode } | undefined =
    inspectingWeights && canInspectWeights
      ? {
          title: "Pool impact",
          content: (
            <PoolImpactContent
              snapshot={weightSnapshot}
              report={savedReport}
              hasGap={savedStatus.hasGap}
              onReviewShortfall={() => handleSelectTab("shortfall")}
              onCloseWeights={() => handleToggleWeights(false)}
            />
          ),
        }
      : undefined;

  return (
    <div className="generation-workspace">
      <GenerateSubTabs activeTab={activeTab} onSelect={handleSelectTab} />
      {roundTargetsRevision !== undefined && (
        <p role="status">
          Searches and saved results cover payout targets only. Check
          complete-round targets in Targets.
        </p>
      )}
      {issue && <p role="alert">{issue}</p>}
      {live ? (
        <LiveJob
          key={live.id}
          live={live}
          owner={owner}
          autoPlay={launchedJobId === live.id}
          placeholderGroups={placeholderGroups}
          start={start}
          extend={extend}
          busy={busy}
          roundTargetsRevision={roundTargetsRevision}
          retainedFloor={retainedFloor}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          inspectingWeights={inspectingWeights}
          weightTarget={weightTarget}
          weightSnapshot={weightSnapshot}
          onToggleWeights={handleToggleWeights}
          onOpenWeightPayout={handleOpenWeightPayout}
          onInspectChange={setWeightSnapshot}
          onViewTarget={onViewTarget}
          onAnalyze={onAnalyze}
          onOpenBudget={scrollToBudget}
          defaultPreset={defaultPreset}
          forget={() => publish(null)}
        />
      ) : (
        <>
          {activeTab === "shortfall" ? (
            <>
              <StageInspector
                title={idlePoolImpactOverride?.title ?? "Bucket inspector"}
              >
                {idlePoolImpactOverride ? (
                  idlePoolImpactOverride.content
                ) : (
                  <ShortfallInspectorContent
                    report={savedReport}
                    statusLabel={savedStatus.label}
                    hasGap={savedStatus.hasGap}
                    canInspectWeights={canInspectWeights}
                    onInspectWeights={
                      canInspectWeights
                        ? () => {
                            setActiveTab("discovery");
                            handleToggleWeights(true);
                          }
                        : undefined
                    }
                    onViewDiscovery={() => handleSelectTab("discovery")}
                  />
                )}
              </StageInspector>
              <CommandStrip
                {...idleCommandBar}
                progressPct={savedReport ? 100 : 0}
              />
              <ShortfallCard
                report={savedReport}
                statusLabel={savedStatus.label}
                canExtend={false}
                canInspectWeights={canInspectWeights}
                onInspectWeights={
                  canInspectWeights
                    ? () => {
                        setActiveTab("discovery");
                        handleToggleWeights(true);
                      }
                    : undefined
                }
                onViewDiscovery={() => handleSelectTab("discovery")}
              />
            </>
          ) : (
            <>
              <Discovery
                frames={savedFrames}
                placeholderGroups={placeholderGroups}
                placeholderMaxRetained={defaultBudget.maxRetained}
                runId={selection?.current?.id}
                commandBar={idleCommandBar}
                onViewTarget={onViewTarget}
                weightedPayouts={weightSnapshot?.weightedPayouts}
                dirtyPayout={weightSnapshot?.dirtyPayout}
                onInspectPayout={
                  canInspectWeights ? handleOpenWeightPayout : undefined
                }
                inspectorOverride={idlePoolImpactOverride}
              />
              <BudgetForm
                busy={busy}
                start={start}
                extend={extend}
                roundTargetsRevision={roundTargetsRevision}
                retainedFloor={retainedFloor}
                defaultPreset={defaultPreset}
              />
              <SavedResults
                inspecting={inspectingWeights}
                weightTarget={weightTarget}
                onToggleInspect={handleToggleWeights}
                onInspectChange={setWeightSnapshot}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

export function Generate({
  draft,
  stage,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  const onViewTarget = available.includes("targets")
    ? (group: GenerationReport["groups"][number]) => {
        const { targets } = draft.revision.get().value;
        const firstPayout = group.buckets[0]?.payout;
        if (group.id === "0" || firstPayout === 0n) {
          draft.select(targetSelection({ range: -1 }));
        } else if (firstPayout !== undefined) {
          const index = targets.ranges.findIndex(
            (range) => range.lower <= firstPayout && firstPayout <= range.upper,
          );
          if (index >= 0) {
            draft.select(targetSelection({ range: index }));
          }
        }
        openStage("targets");
      }
    : undefined;
  return selection ? (
    <>
      <GenerateWorkspace
        key={selection.owner}
        owner={selection.owner}
        draft={draft}
        onViewTarget={onViewTarget}
        onAnalyze={
          available.includes("analyze") ? () => openStage("analyze") : undefined
        }
      />
      {stage === "generate" &&
        selection.report &&
        available.includes("analyze") && (
          <div className="studio-preview-actions studio-preview-next">
            <button
              type="button"
              className="studio-preview-primary"
              onClick={() => openStage("analyze")}
            >
              Analyze selected result
            </button>
          </div>
        )}
    </>
  ) : null;
}

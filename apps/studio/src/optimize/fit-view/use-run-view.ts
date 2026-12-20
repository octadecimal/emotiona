import { useCallback, useMemo } from "react";
import { unlockAudio } from "../../preferences/sound-engine";
import type { TourHostContextValue } from "../../stage-kit/signals";
import { metricsToHitPct } from "../evolution-timeline";
import type { EvolutionTimeline } from "../evolution-timeline";
import type { GeneticCandidateEdits } from "../../fit/fit-candidate";
import {
  fitLosses,
  fitPresets,
  fitWeightTotal,
  geneticCandidateMetrics,
  weightedFitLoss,
} from "../../fit/fit-ranking";
import type { GeneticTargetStop } from "../../fit/fit-service";
import type { GeneticState } from "../../fit/fit-session";
import {
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
  geneticBlockReason,
} from "../../fit/fit-settings";
import type {
  FitScope,
  GeneticConfigInput,
  GeneticScope,
  GeneticGeneSupport,
} from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardFreeSpinsTourSeedPrefix } from "../../model/orchard-free-spins";
import { emptyGeneticEdits } from "./genome-tiles";
import { rankCode, fractionNumber } from "./policy";
import type { FitSession, FitSessionValue, InspectorMode } from "./policy";

const tourFitSampleSeed: readonly number[] = [
  ...orchardFreeSpinsTourSeedPrefix,
  0x4f,
  0x70,
  0x74,
  0x69,
  0x6d,
  0x69,
  0x7a,
  0x65,
];

export function useRunView({
  actions,
  viewer,
  savedGameId,
  tourHost,
  revision,
  pending,
  scope,
  geneticScope,
  geneticConfig,
  latticeState,
  geneticState,
  appliedRevision,
  appliedChampionIndex,
  applying,
  priority,
  inspectorMode,
  chimesEnabled,
  reducedMotion,
  isLattice,
  currentDraft,
  targets,
  targetHitPct,
  support,
  timeline,
  maxAvailableGen,
  playing,
  playCursor,
}: {
  actions: FitSession;
  viewer: string | undefined;
  savedGameId: string | undefined;
  tourHost: TourHostContextValue | null;
  revision: NonNullable<FitSessionValue<"appliedRevision">>;
  pending: boolean;
  scope: FitScope;
  geneticScope: GeneticScope;
  geneticConfig: GeneticConfigInput;
  latticeState: FitSessionValue<"state">;
  geneticState: GeneticState;
  appliedChampionIndex: number | undefined;
  appliedRevision: FitSessionValue<"appliedRevision">;
  applying: boolean;
  priority: FitSessionValue<"priority">;
  inspectorMode: InspectorMode;
  chimesEnabled: boolean;
  reducedMotion: boolean;
  isLattice: boolean;
  currentDraft: LinesDraft;
  targets: ReturnType<typeof fitTargets>;
  targetHitPct: number;
  support: GeneticGeneSupport;
  timeline: EvolutionTimeline;
  maxAvailableGen: number;
  playing: boolean;
  playCursor: number;
}) {
  const activeFrame = useMemo(() => {
    if (timeline.frames.length === 0) return undefined;
    const exact = timeline.frames.find((f) => f.generation === playCursor);
    if (exact) return exact;
    // Compacted Until-target timelines may omit intermediate generations; pick the latest frame <= playCursor.
    for (let i = timeline.frames.length - 1; i >= 0; i -= 1) {
      const frame = timeline.frames[i];
      if (frame && frame.generation <= playCursor) return frame;
    }
    return timeline.frames[0];
  }, [playCursor, timeline.frames]);

  // Active states for current strategy
  const activeRunning = isLattice
    ? latticeState.kind === "running"
    : geneticState.kind === "running";
  const activeReport = isLattice
    ? latticeState.kind === "report"
      ? latticeState
      : undefined
    : undefined;
  const activeGeneticReport = !isLattice
    ? geneticState.kind === "report"
      ? geneticState
      : undefined
    : undefined;

  const latticeCountScope = useMemo(
    () => fitCountScope(currentDraft, scope),
    [currentDraft, scope],
  );
  const geneticCountScope = useMemo(
    () =>
      geneticScope.reelCounts &&
      support.reelCounts &&
      !geneticScope.stripArrangement
        ? fitCountScope(
            currentDraft,
            geneticScope.reel !== undefined
              ? { kind: "reel", reel: geneticScope.reel }
              : { kind: "all", awards: false, reels: true },
          )
        : { included: [], excluded: [] },
    [currentDraft, geneticScope, support.reelCounts],
  );
  const latticeMayFitAwards =
    scope.kind === "paytable" || (scope.kind === "all" && scope.awards);
  const latticeExcludedBlocked =
    isLattice &&
    !latticeMayFitAwards &&
    (scope.kind === "all" || scope.kind === "reel") &&
    latticeCountScope.included.length === 0 &&
    latticeCountScope.excluded.length > 0;
  const geneticModeGenesEnabled = Object.entries(support.modes).some(
    ([modeId, modeSupport]) => {
      const ms = geneticScope.modeScopes?.[modeId];
      if (!ms) return false;
      return (
        (Boolean(ms.awards) && modeSupport.awards) ||
        (Boolean(ms.reelCounts) && modeSupport.reelCounts) ||
        (Boolean(ms.weights) && modeSupport.weights) ||
        (Boolean(ms.stripArrangement) && modeSupport.stripArrangement) ||
        (Boolean(ms.gridRefillWeights) && modeSupport.gridRefillWeights) ||
        (Boolean(ms.gridCoinWeights) && modeSupport.gridCoinWeights) ||
        (Boolean(ms.freeSpinsRules) && modeSupport.freeSpinsRules) ||
        (Boolean(ms.holdSpinRules) && modeSupport.holdSpinRules)
      );
    },
  );
  const geneticOtherGenesEnabled =
    (geneticScope.awards && support.awards) ||
    (geneticScope.baseWeights && support.baseWeights) ||
    (geneticScope.featureWeights && support.featureWeights) ||
    (geneticScope.stripArrangement && support.stripArrangement) ||
    (Boolean(geneticScope.ruleAwards) && support.ruleAwards) ||
    (Boolean(geneticScope.gridRefillWeights) && support.gridRefillWeights) ||
    (Boolean(geneticScope.gridCollectWeights) && support.gridCollectWeights) ||
    (Boolean(geneticScope.freeSpinsRules) && support.freeSpinsRules) ||
    geneticModeGenesEnabled;
  const geneticExcludedBlocked =
    !isLattice &&
    geneticScope.reelCounts &&
    support.reelCounts &&
    !geneticScope.stripArrangement &&
    !geneticOtherGenesEnabled &&
    geneticCountScope.included.length === 0 &&
    geneticCountScope.excluded.length > 0;
  const excludedReels = isLattice
    ? latticeCountScope.excluded
    : geneticCountScope.excluded;
  const latticeExcludedNote =
    excludedReels.length > 0
      ? `Applied arrangement limits exclude ${
          excludedReels.length === 1 ? "reel" : "reels"
        } ${excludedReels.map((r) => r + 1).join(", ")} from count changes. ${fitArrangementHelp}`
      : undefined;

  const activeBlockReason = isLattice
    ? fitBlockReason(currentDraft, scope)
    : geneticBlockReason(currentDraft, geneticScope);
  const weightTotal = fitWeightTotal(priority.weights, targets.rtp !== null);
  const isApplied =
    appliedRevision === revision &&
    !activeRunning &&
    !activeReport &&
    !activeGeneticReport;
  const canStart =
    Boolean(viewer) &&
    !activeRunning &&
    !applying &&
    !pending &&
    weightTotal > 0 &&
    !activeBlockReason &&
    !latticeExcludedBlocked &&
    !geneticExcludedBlocked;

  const isVerifiedGenetic = Boolean(
    activeGeneticReport?.comparison.report.holdoutVerified,
  );
  const isStale = isLattice
    ? latticeState.kind === "stale"
    : geneticState.kind === "stale";
  const isCancelled = isLattice
    ? latticeState.kind === "cancelled"
    : geneticState.kind === "cancelled";
  const activeError = isLattice
    ? latticeState.kind === "error"
      ? latticeState.message
      : undefined
    : geneticState.kind === "error"
      ? geneticState.message
      : undefined;
  const isIdle =
    !activeRunning &&
    !activeReport &&
    !activeGeneticReport &&
    !isApplied &&
    !isStale &&
    !activeError;

  // Reachable frontier detection: Awards-only / Base-strips-locked scope with >1.5pp hit gap
  const topGeneticCandidate = activeGeneticReport?.ranking[0]?.candidate;
  const topGeneticMetrics = topGeneticCandidate
    ? geneticCandidateMetrics(topGeneticCandidate)
    : undefined;
  const reachableGap =
    !isLattice &&
    activeGeneticReport &&
    support.reelCounts &&
    !geneticScope.reelCounts &&
    !geneticScope.stripArrangement &&
    topGeneticMetrics &&
    Math.abs(metricsToHitPct(topGeneticMetrics) - targetHitPct) > 1.5;
  const reachableCeilingHitPct =
    reachableGap && topGeneticMetrics
      ? metricsToHitPct(topGeneticMetrics)
      : null;

  // Selected candidate resolution for Inspector & Apply
  const selectedGeneticIndex = activeGeneticReport?.selected
    ? activeGeneticReport.ranking.findIndex(
        (row) => row.candidate === activeGeneticReport.selected,
      )
    : -1;
  const selectedGeneticRow =
    selectedGeneticIndex >= 0
      ? activeGeneticReport?.ranking[selectedGeneticIndex]
      : activeGeneticReport?.ranking[0];

  const selectedLatticeIndex = activeReport?.selected
    ? activeReport.ranking.findIndex(
        (row) => row.candidate === activeReport.selected,
      )
    : -1;
  const selectedLatticeRow =
    selectedLatticeIndex >= 0
      ? activeReport?.ranking[selectedLatticeIndex]
      : activeReport?.ranking[0];

  const selectedRankCode = isLattice
    ? selectedLatticeIndex >= 0
      ? rankCode(selectedLatticeIndex)
      : "A"
    : selectedGeneticIndex >= 0
      ? rankCode(selectedGeneticIndex)
      : "A";

  const hasSelectedCandidate = isLattice
    ? Boolean(selectedLatticeRow)
    : Boolean(selectedGeneticRow);

  const canApplySelected = isLattice
    ? Boolean(
        activeReport &&
        activeReport.preview &&
        activeReport.selected &&
        !applying &&
        !pending,
      )
    : Boolean(
        activeGeneticReport &&
        activeGeneticReport.preview &&
        activeGeneticReport.selected &&
        !applying &&
        !pending,
      );

  // Baseline loss calculation for Lattice mode
  const latticeBaselineLoss = useMemo(() => {
    if (!activeReport?.comparison.report.baseline) return 0;
    const losses = fitLosses(
      activeReport.comparison.report.baseline,
      0,
      activeReport.comparison.scoring,
    );
    return fractionNumber(weightedFitLoss(losses, priority.weights));
  }, [activeReport, priority.weights]);

  // Baseline loss calculation for Genetic mode
  const geneticBaselineLoss = useMemo(() => {
    if (!activeGeneticReport?.comparison.report.baseline) {
      return timeline.baselineLoss;
    }
    const losses = fitLosses(
      activeGeneticReport.comparison.report.baseline,
      0,
      activeGeneticReport.comparison.scoring,
    );
    return fractionNumber(weightedFitLoss(losses, priority.weights));
  }, [activeGeneticReport, priority.weights, timeline.baselineLoss]);

  // Genome strip edits: show selected candidate edits when inspecting report, or live frame bestEdits while scrubbing/evolving
  const displayedGenomeEdits: GeneticCandidateEdits = useMemo(() => {
    if (isLattice) {
      if (!selectedLatticeRow) return emptyGeneticEdits;
      return {
        awards: selectedLatticeRow.candidate.edits.awards,
        counts: selectedLatticeRow.candidate.edits.counts,
        baseWeights: [],
        featureWeights: [],
        stripArrangements: [],
      };
    }
    if (
      activeGeneticReport &&
      playCursor >= maxAvailableGen &&
      selectedGeneticRow
    ) {
      return selectedGeneticRow.candidate.edits;
    }
    if (activeFrame) return activeFrame.bestEdits;
    return emptyGeneticEdits;
  }, [
    activeFrame,
    activeGeneticReport,
    isLattice,
    maxAvailableGen,
    playCursor,
    selectedGeneticRow,
    selectedLatticeRow,
  ]);

  const displayedGenomeHash = isLattice
    ? (selectedLatticeRow?.candidate.snapshotHash ??
      activeReport?.comparison.identity.mathHash)
    : activeGeneticReport && playCursor >= maxAvailableGen && selectedGeneticRow
      ? selectedGeneticRow.candidate.snapshotHash
      : (activeFrame?.bestSnapshotHash ??
        activeGeneticReport?.comparison.identity.mathHash);

  const totalRejections = useMemo(() => {
    if (geneticState.kind === "running") {
      return geneticState.rejections.reduce((sum, r) => sum + r.count, 0);
    }
    if (geneticState.kind === "report") {
      return geneticState.comparison.report.rejections.reduce(
        (sum, r) => sum + r.count,
        0,
      );
    }
    return 0;
  }, [geneticState]);

  const startRun = useCallback(() => {
    if (!viewer) return;
    if (chimesEnabled) unlockAudio();
    void actions.start(
      viewer,
      tourHost?.active
        ? { ephemeral: true, sampleSeed: tourFitSampleSeed }
        : savedGameId !== undefined
          ? { gameId: savedGameId }
          : undefined,
    );
  }, [actions, chimesEnabled, savedGameId, tourHost?.active, viewer]);

  // Command bar status & progress
  const phaseInfo = useMemo(() => {
    if (activeError) return { label: "Error", beacon: "err" };
    if (isStale) return { label: "Stale comparison", beacon: "err" };
    if (isApplied)
      return {
        label:
          appliedChampionIndex === undefined || appliedChampionIndex < 0
            ? "Applied candidate"
            : `Applied Champion ${rankCode(appliedChampionIndex)}`,
        beacon: "",
      };
    if (activeRunning) {
      if (isLattice) return { label: "Comparing trials", beacon: "live" };
      if (geneticState.kind === "running") {
        if (geneticState.stopping)
          return { label: "Verifying best", beacon: "live" };
        if (geneticState.phase === "queued")
          return { label: "Queued", beacon: "live" };
        if (geneticState.phase === "holdout")
          return { label: "Verifying holdout", beacon: "live" };
        if (geneticState.untilTarget)
          return {
            label: playing || reducedMotion ? "Until target" : "Paused",
            beacon: playing ? "live" : "",
          };
      }
      return {
        label: playing || reducedMotion ? "Evolving" : "Paused",
        beacon: playing ? "live" : "",
      };
    }
    if (activeGeneticReport) {
      const stopReason = activeGeneticReport.comparison.report.stopReason;
      if (stopReason === "target-reached")
        return { label: "Target reached", beacon: "" };
      if (stopReason === "user-stopped")
        return { label: "Stopped · verified", beacon: "" };
      if (stopReason === "safety-limit")
        return { label: "Safety cap · verified", beacon: "warn" };
      if (reachableGap) return { label: "Best in scope", beacon: "warn" };
      return {
        label: isVerifiedGenetic ? "Verified" : "Complete",
        beacon: "",
      };
    }
    if (activeReport) return { label: "Complete · Lattice", beacon: "" };
    if (isCancelled) return { label: "Cancelled", beacon: "idle" };
    if (activeBlockReason) return { label: "Scope blocked", beacon: "warn" };
    return {
      label: isLattice ? "Ready to compare" : "Ready to evolve",
      beacon: "idle",
    };
  }, [
    activeBlockReason,
    activeError,
    activeGeneticReport,
    activeReport,
    activeRunning,
    geneticState,
    isApplied,
    isCancelled,
    isLattice,
    isStale,
    isVerifiedGenetic,
    playing,
    reachableGap,
    reducedMotion,
    appliedChampionIndex,
  ]);

  const progressPct = useMemo(() => {
    if (isLattice) {
      if (latticeState.kind === "running") {
        return latticeState.seedCount
          ? Math.min(100, (latticeState.cursor / latticeState.seedCount) * 100)
          : 15;
      }
      if (activeReport) return 100;
      return 0;
    }
    if (geneticState.kind === "running") {
      if (geneticState.phase === "holdout") return 96;
      const denom = Math.max(1, geneticState.totalGenerations);
      return Math.min(92, (geneticState.generationsCompleted / denom) * 92);
    }
    if (activeGeneticReport) {
      return maxAvailableGen > 0
        ? Math.min(100, (playCursor / maxAvailableGen) * 100)
        : 100;
    }
    return 0;
  }, [
    activeGeneticReport,
    activeReport,
    geneticState,
    isLattice,
    latticeState,
    maxAvailableGen,
    playCursor,
  ]);

  const activeTargetStop: GeneticTargetStop | undefined =
    !isLattice && geneticState.kind === "running"
      ? geneticState.targetStop
      : !isLattice && activeGeneticReport
        ? activeGeneticReport.comparison.report.targetStop
        : !isLattice
          ? geneticConfig.targetStop
          : undefined;

  const isUntilTargetRunning =
    !isLattice &&
    geneticState.kind === "running" &&
    Boolean(geneticState.untilTarget);

  const strategyPillText = isLattice
    ? `Lattice · ${activeReport?.comparison.report.pointsInBudget ?? 64} trials`
    : isVerifiedGenetic
      ? `Holdout · ${(activeGeneticReport?.comparison.report.holdoutRounds ?? geneticConfig.holdoutRounds).toLocaleString("en-US")}r ✓`
      : isUntilTargetRunning &&
          geneticState.bestScreenedRtpPpm !== undefined &&
          geneticState.bestScreenedHitPpm !== undefined
        ? `Best ${(geneticState.bestScreenedRtpPpm / 10_000).toFixed(2)}% / ${(geneticState.bestScreenedHitPpm / 10_000).toFixed(1)}%${geneticState.lastConfirmation ? ` · #${geneticState.lastConfirmation.checks}` : ""}`
        : isUntilTargetRunning && geneticState.lastConfirmation
          ? `Screen #${geneticState.lastConfirmation.checks} · ${Math.round(geneticState.lastConfirmation.roundsChecked / 1_000)}kr${geneticState.activeTrainingRounds ? ` · ${geneticState.activeTrainingRounds}r train` : ""}`
          : activeTargetStop
            ? `Until target · ${activeTargetStop.rtpTolerancePpm !== undefined ? `±${(activeTargetStop.rtpTolerancePpm / 10_000).toFixed(2)}pp` : ""}${activeTargetStop.rtpTolerancePpm !== undefined && activeTargetStop.hitTolerancePpm !== undefined ? " / " : ""}${activeTargetStop.hitTolerancePpm !== undefined ? `±${(activeTargetStop.hitTolerancePpm / 10_000).toFixed(2)}pp hit` : ""}`
            : `Genetic · ${geneticConfig.populationSize} pop · ${geneticConfig.trainingRounds}r`;

  const evalsPerSecond =
    !isLattice && geneticState.kind === "running"
      ? geneticState.evalsPerSecond
      : undefined;

  const inspectorTitle =
    inspectorMode === "candidate" && hasSelectedCandidate
      ? `Candidate ${selectedRankCode}`
      : "Optimize tuning";

  const activePresetLabel =
    priority.preset === "custom"
      ? "Custom weights"
      : fitPresets[priority.preset].label;

  return {
    activeFrame,
    activeRunning,
    activeReport,
    activeGeneticReport,
    latticeExcludedBlocked,
    geneticExcludedBlocked,
    latticeExcludedNote,
    activeBlockReason,
    weightTotal,
    isApplied,
    canStart,
    isVerifiedGenetic,
    isStale,
    isCancelled,
    activeError,
    isIdle,
    reachableGap,
    reachableCeilingHitPct,
    selectedGeneticRow,
    selectedLatticeRow,
    selectedRankCode,
    hasSelectedCandidate,
    canApplySelected,
    latticeBaselineLoss,
    geneticBaselineLoss,
    displayedGenomeEdits,
    displayedGenomeHash,
    totalRejections,
    startRun,
    phaseInfo,
    progressPct,
    activeTargetStop,
    isUntilTargetRunning,
    strategyPillText,

    evalsPerSecond,
    inspectorTitle,
    activePresetLabel,
  };
}

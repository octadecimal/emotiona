import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useReducedMotion } from "../preferences/motion";
import { unlockAudio } from "../preferences/sound-engine";
import { toggleStageSoundCategory, usePreference } from "../preferences/store";
import { awardUnits } from "../round-contract/resolution-exact";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { multiplier } from "../model/live-mix-display";
import {
  emitTourEvent,
  subscribeTourEvent,
  useTourHost,
} from "../stage-kit/signals";
import { useStudioValue } from "../model/draft";
import {
  buildEvolutionTimeline,
  EVOLUTION_SPEEDS,
  formatSpeedLabel,
  metricsToHitPct,
  metricsToRtpPct,
  playBreakthroughChime,
  playHoldoutVerifiedChime,
  playTargetReachedChime,
  stepDurationMs,
} from "./evolution-timeline";
import type { EvolutionSpeed } from "./evolution-timeline";
import type { GeneticCandidateEdits } from "../fit/fit-candidate";
import { featureIndependentWeights, modeLabel } from "../model/mode-overrides";
import {
  fitEditCount,
  fitGoals,
  fitLosses,
  fitPresets,
  fitWeightTotal,
  geneticCandidateMetrics,
  priorityLossBar,
  weightedFitLoss,
} from "../fit/fit-ranking";
import type { FitPreset } from "../fit/fit-ranking";
import type { GeneticTargetStop } from "../fit/fit-service";
import { useKpiPercents } from "./fit-kpi";
import { fitSession } from "../fit/fit-session";
import type { FitStrategy, GeneticState } from "../fit/fit-session";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
  DEFAULT_UNTIL_TARGET_MAX_SECONDS,
  defaultWagerCostBounds,
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
  geneticBlockReason,
  geneticGeneSupport,
  geneticPresets,
  plannedExactPayouts,
  scopeCanChangeHitRate,
} from "../fit/fit-settings";
import type {
  GeneticConfigInput,
  GeneticScope,
  ModeGeneticScope,
  WagerCostBoundsInput,
} from "../fit/fit-settings";
import { useStudioViewer } from "../studio/host";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import { orchardFreeSpinsTourSeedPrefix } from "../model/orchard-free-spins";
import type { EditorProps } from "../model/registry";
import {
  formatWagerMultiple,
  parseWagerMultipleToMicros,
} from "../model/wager-modes";
import {
  rankBadgeColors,
  goalPalette,
  rankCode,
  symbolName,
  fractionNumber,
  policyDiagnostics,
  countGeneticEdits,
  holdoutRtpCi,
  holdoutHitCi,
  protectedValues,
  scopeSummaryLabel,
  latticeScopeSummary,
} from "./fit-view/policy";
import type {
  GeneticReportState,
  RibbonMetric,
  InspectorMode,
} from "./fit-view/policy";
import { emptyGeneticEdits, buildGenomeTiles } from "./fit-view/genome-tiles";
import { SwarmPanel } from "./fit-view/swarm-panel";
import { RibbonPanel } from "./fit-view/ribbon-panel";
import { GenomePanel } from "./fit-view/genome-panel";
import { LatticeScopeControls } from "./fit-view/lattice-scope";
import {
  GeneticCandidateInspector,
  LatticeCandidateInspector,
} from "./fit-view/candidate-inspector";
import "./fit.css";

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

export function FitView({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const kpi = useKpiPercents();
  const viewer = useStudioViewer();
  const savedGameId = useStudioSavedGameId();
  const tourHost = useTourHost();
  const { openInspector } = useStageInspector();
  const actions = fitSession(draft);

  const revision = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const strategy = useStudioValue(actions.strategy);
  const scope = useStudioValue(actions.scope);
  const geneticScope = useStudioValue(actions.geneticScope);
  const geneticConfig = useStudioValue(actions.geneticConfig);
  const latticeState = useStudioValue(actions.state);
  const geneticState = useStudioValue(actions.geneticState);
  const appliedRevision = useStudioValue(actions.appliedRevision);
  const applying = useStudioValue(actions.applying);
  const priority = useStudioValue(actions.priority);

  const [inspectorMode, setInspectorMode] = useState<InspectorMode>("tuning");
  const [ribbonMetric, setRibbonMetric] = useState<RibbonMetric>("loss");
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1); // default 1×
  const [playCursor, setPlayCursor] = useState(0);
  const [blend, setBlend] = useState(1);
  const chimesEnabled = usePreference(
    (p) =>
      p.sound.enabled && p.sound.volume > 0 && p.sound.categories.optimization,
  );

  const reducedMotion = useReducedMotion();
  const speed: EvolutionSpeed = EVOLUTION_SPEEDS[speedIndex] ?? 1;
  const isLattice = strategy === "lattice";
  const currentDraft = revision.value;
  const targets = useMemo(() => fitTargets(currentDraft), [currentDraft]);
  const targetRtpPct = targets.rtp ? fractionNumber(targets.rtp) * 100 : null;
  const targetHitPct = fractionNumber(targets.hit) * 100;
  const support = useMemo(
    () => geneticGeneSupport(currentDraft),
    [currentDraft],
  );
  const protectedItems = useMemo(
    () => protectedValues(currentDraft),
    [currentDraft],
  );
  const exactPayouts = useMemo(
    () => plannedExactPayouts(currentDraft),
    [currentDraft],
  );

  // Extract live or completed GA generation stream
  const rawGenerations = useMemo(() => {
    if (geneticState.kind === "running") return geneticState.generations;
    if (geneticState.kind === "report")
      return geneticState.comparison.report.generations;
    return [];
  }, [geneticState]);

  const baselineMetrics = useMemo(() => {
    if (geneticState.kind === "running") return geneticState.baselineTraining;
    if (geneticState.kind === "report")
      return (
        geneticState.comparison.report.baselineTraining ??
        geneticState.comparison.report.baseline
      );
    return null;
  }, [geneticState]);

  const totalConfigGens =
    geneticState.kind === "running"
      ? geneticState.totalGenerations
      : geneticState.kind === "report"
        ? geneticState.comparison.report.totalGenerations
        : geneticConfig.generations;

  const timeline = useMemo(
    () =>
      buildEvolutionTimeline(rawGenerations, {
        targetRtpPct,
        targetHitPct,
        baselineMetrics,
        totalGenerations: totalConfigGens,
      }),
    [
      baselineMetrics,
      rawGenerations,
      targetHitPct,
      targetRtpPct,
      totalConfigGens,
    ],
  );

  const maxAvailableGen =
    timeline.frames[timeline.frames.length - 1]?.generation ?? 0;

  // Auto-start playback when a GA run begins; chime once when holdout verifies
  const prevGeneticKindRef = useRef<GeneticState["kind"]>(geneticState.kind);
  const lastReportRef = useRef<GeneticReportState["comparison"] | null>(null);
  const lastChimingGenRef = useRef<number>(-1);

  useEffect(() => {
    const prev = prevGeneticKindRef.current;
    prevGeneticKindRef.current = geneticState.kind;
    if (geneticState.kind === "running" && prev !== "running") {
      setPlayCursor(0);
      setBlend(1);
      lastChimingGenRef.current = -1;
      if (reducedMotion || !Number.isFinite(speed)) {
        setPlaying(false);
      } else {
        setPlaying(true);
      }
    } else if (
      geneticState.kind === "report" &&
      geneticState.comparison !== lastReportRef.current
    ) {
      lastReportRef.current = geneticState.comparison;
      if (reducedMotion || !Number.isFinite(speed)) {
        setPlayCursor(maxAvailableGen);
        setBlend(1);
        setPlaying(false);
      }
      const report = geneticState.comparison.report;
      if (
        report.stopReason === "target-reached" &&
        (report.holdoutVerified || report.method === "exact")
      ) {
        playTargetReachedChime(chimesEnabled);
      } else if (report.holdoutVerified) {
        playHoldoutVerifiedChime(chimesEnabled);
      }
    } else if (
      geneticState.kind === "idle" ||
      geneticState.kind === "cancelled" ||
      geneticState.kind === "stale"
    ) {
      setPlaying(false);
      setPlayCursor(0);
      setBlend(1);
    }
  }, [chimesEnabled, geneticState, maxAvailableGen, reducedMotion, speed]);

  // If reduced motion or Max speed, snap cursor to newest generation as it streams in
  useEffect(() => {
    if (
      (reducedMotion || !Number.isFinite(speed)) &&
      (geneticState.kind === "running" || geneticState.kind === "report") &&
      maxAvailableGen > playCursor
    ) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
    }
  }, [geneticState.kind, maxAvailableGen, playCursor, reducedMotion, speed]);

  // Replay evolution playback from generation 0 when requested by guided tours
  useEffect(() => {
    if (isLattice || reducedMotion || maxAvailableGen <= 0) return;
    return subscribeTourEvent((event) => {
      if (event.type !== "optimize:replay") return;
      lastChimingGenRef.current = -1;
      if (!Number.isFinite(speed)) {
        setSpeedIndex(1);
      }
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
    });
  }, [isLattice, maxAvailableGen, reducedMotion, speed]);

  // RAF playback loop advancing through streamed generations smoothly
  useEffect(() => {
    if (!playing || isLattice) return;
    if (reducedMotion || !Number.isFinite(speed)) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    if (playCursor >= maxAvailableGen) {
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    const duration = stepDurationMs(speed);
    let rafId = 0;
    let startedAt: number | null = null;
    const step = (now: number) => {
      if (startedAt === null) startedAt = now;
      const elapsed = now - startedAt;
      const progress = Math.min(1, elapsed / Math.max(1, duration));
      setBlend(progress);
      if (progress >= 1) {
        const nextGen = Math.min(maxAvailableGen, playCursor + 1);
        const frame = timeline.frames.find((f) => f.generation === nextGen);
        if (frame?.isBreakthrough && nextGen !== lastChimingGenRef.current) {
          lastChimingGenRef.current = nextGen;
          playBreakthroughChime(frame.breakthroughIndex, chimesEnabled);
        }
        setPlayCursor(nextGen);
        setBlend(0);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    chimesEnabled,
    geneticState.kind,
    isLattice,
    maxAvailableGen,
    playCursor,
    playing,
    reducedMotion,
    speed,
    timeline.frames,
  ]);

  // Auto-open candidate inspector when a Lattice report completes (matching existing workflow)
  const prevLatticeKindRef = useRef(latticeState.kind);
  useEffect(() => {
    const prev = prevLatticeKindRef.current;
    prevLatticeKindRef.current = latticeState.kind;
    if (latticeState.kind === "report" && prev !== "report") {
      setInspectorMode("candidate");
    } else if (latticeState.kind !== "report" && isLattice) {
      setInspectorMode("tuning");
    }
  }, [isLattice, latticeState.kind]);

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
  const isApplied = appliedRevision === revision && !activeRunning;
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
        label: isLattice
          ? "Applied candidate"
          : `Applied Champion ${selectedRankCode}`,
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
    selectedRankCode,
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

  const strategyPillClass = isLattice
    ? "bfs"
    : isVerifiedGenetic
      ? "holdout"
      : "ga";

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

  const handleStrategySwitch = (next: FitStrategy) => {
    if (activeRunning || applying) return;
    actions.setStrategy(next);
    setInspectorMode("tuning");
  };

  const handleGeneToggle = (
    field:
      | "awards"
      | "reelCounts"
      | "baseWeights"
      | "featureWeights"
      | "stripArrangement"
      | "ruleAwards"
      | "gridRefillWeights"
      | "gridCollectWeights"
      | "freeSpinsRules"
      | "wagerCost",
    checked: boolean,
  ) => {
    const { paytableSymbolId, ...restScope } = geneticScope;
    const defaultBounds =
      field === "wagerCost" && checked && !geneticScope.wagerCostBounds
        ? defaultWagerCostBounds(currentDraft)
        : undefined;
    const next: GeneticScope = {
      ...restScope,
      ...(field !== "awards" &&
        paytableSymbolId !== undefined && { paytableSymbolId }),
      [field]: checked,
      ...(defaultBounds !== undefined && { wagerCostBounds: defaultBounds }),
      // Enforce mutual exclusion between Base reel counts and Reel arrangement
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope(next);
  };

  const handleWagerCostBoundChange = (
    field: keyof WagerCostBoundsInput,
    rawText: string,
  ) => {
    const base =
      geneticScope.wagerCostBounds ?? defaultWagerCostBounds(currentDraft);
    if (!base) return;
    let parsed: string | null = null;
    if (field === "increment") {
      const cleaned = rawText.trim().replace(/[×x]$/iu, "").trim();
      if (/^(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/u.test(cleaned)) {
        try {
          const val = BigInt(awardUnits([cleaned], "exact"));
          if (val > 0n) parsed = val.toString();
        } catch {
          parsed = null;
        }
      }
    } else {
      parsed = parseWagerMultipleToMicros(rawText);
    }
    if (!parsed) return;
    actions.setGeneticScope({
      ...geneticScope,
      wagerCost: true,
      wagerCostBounds: {
        ...base,
        [field]: parsed,
      },
    });
  };

  const handleModeGeneToggle = (
    modeId: string,
    field: keyof ModeGeneticScope,
    checked: boolean,
  ) => {
    const existingMode = geneticScope.modeScopes?.[modeId] ?? {};
    const nextMode: ModeGeneticScope = {
      ...existingMode,
      [field]: checked,
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope({
      ...geneticScope,
      modeScopes: {
        ...(geneticScope.modeScopes ?? {}),
        [modeId]: nextMode,
      },
    });
  };

  const handlePresetPick = (key: keyof typeof geneticPresets) => {
    actions.setGeneticConfig(geneticPresets[key], { customTargetStop: false });
  };

  const handleKnobChange = (
    field: keyof GeneticConfigInput,
    raw: number,
    min: number,
    max: number,
  ) => {
    if (!Number.isFinite(raw)) return;
    const clamped = Math.max(min, Math.min(max, Math.round(raw)));
    actions.setGeneticConfig({
      ...geneticConfig,
      preset: geneticConfig.targetStop ? "until-target" : "custom",
      [field]: clamped,
    });
  };

  const handleTargetStopToggle = (metric: "rtp" | "hit", enabled: boolean) => {
    const current = geneticConfig.targetStop;
    if (!current) return;
    const next = {
      ...(metric === "rtp"
        ? enabled
          ? {
              rtpTolerancePpm:
                current.rtpTolerancePpm ?? DEFAULT_RTP_TOLERANCE_PPM,
            }
          : {}
        : current.rtpTolerancePpm !== undefined
          ? { rtpTolerancePpm: current.rtpTolerancePpm }
          : {}),
      ...(metric === "hit"
        ? enabled
          ? {
              hitTolerancePpm:
                current.hitTolerancePpm ?? DEFAULT_HIT_TOLERANCE_PPM,
            }
          : {}
        : current.hitTolerancePpm !== undefined
          ? { hitTolerancePpm: current.hitTolerancePpm }
          : {}),
      confirmRounds: current.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS,
    };
    if (
      next.rtpTolerancePpm === undefined &&
      next.hitTolerancePpm === undefined
    ) {
      return;
    }
    actions.setGeneticConfig(
      { ...geneticConfig, targetStop: next },
      { customTargetStop: true },
    );
  };

  const handleTargetToleranceChange = (
    metric: "rtp" | "hit",
    ppValue: number,
  ) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(ppValue)) return;
    const minPpm = metric === "rtp" ? 100 : 500;
    const ppm = Math.max(
      minPpm,
      Math.min(50_000, Math.round(ppValue * 10_000)),
    );
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: {
          ...current,
          ...(metric === "rtp"
            ? { rtpTolerancePpm: ppm }
            : { hitTolerancePpm: ppm }),
        },
      },
      { customTargetStop: true },
    );
  };

  const handleConfirmRoundsChange = (raw: number) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(raw)) return;
    const clamped = Math.max(32_000, Math.min(512_000, Math.round(raw)));
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: { ...current, confirmRounds: clamped },
      },
      { customTargetStop: true },
    );
  };

  const handleToggleChimes = () => {
    const next = toggleStageSoundCategory("optimization");
    if (next) {
      unlockAudio();
      playBreakthroughChime(3, true);
    }
  };

  const handlePlayToggle = () => {
    if (maxAvailableGen === 0) return;
    if (playCursor >= maxAvailableGen && !playing) {
      if (chimesEnabled) unlockAudio();
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
      return;
    }
    if (!playing && chimesEnabled) unlockAudio();
    setPlaying((prev) => !prev);
  };

  const handleCycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % EVOLUTION_SPEEDS.length);
  };

  const scopePillCount = useMemo(
    () =>
      buildGenomeTiles(currentDraft, geneticScope, emptyGeneticEdits)
        .totalUnlocked,
    [currentDraft, geneticScope],
  );

  // Conditional command-strip sub-row
  const subrow = useMemo(() => {
    if (activeError) {
      return { kind: "err" as const, text: activeError };
    }
    if (activeBlockReason) {
      return {
        kind: "warn" as const,
        text: isStale
          ? `${activeBlockReason} Previous comparison no longer matches the live draft.`
          : activeBlockReason,
      };
    }
    if (isStale) {
      return {
        kind: "err" as const,
        text: "Draft changed since this search started. Previous comparison no longer matches the live draft.",
      };
    }
    if (
      (latticeExcludedBlocked || geneticExcludedBlocked) &&
      latticeExcludedNote
    ) {
      return { kind: "warn" as const, text: latticeExcludedNote };
    }
    if (isApplied) {
      return {
        kind: "ok" as const,
        text: "Draft updated in one undoable revision · canonical hash verified.",
        right: "Ready for Generate",
      };
    }
    if (activeGeneticReport?.priorityDiverged) {
      return {
        kind: "warn" as const,
        text: "Re-ranked from current holdout finalists under your new priority weights. Re-run evolution to search specifically for this priority.",
        ctaLabel: "Re-run",
        onCta: startRun,
      };
    }
    if (activeGeneticReport) {
      const report = activeGeneticReport.comparison.report;
      if (report.stopReason === "target-reached") {
        const confirmCount =
          report.ranked[0]?.holdoutMetrics?.rounds ??
          report.confirmRounds ??
          report.holdoutRounds;
        return {
          kind: "ok" as const,
          text:
            report.method === "exact"
              ? `Target reached at Gen ${report.generationsCompleted} · exact enumeration.`
              : `Target reached at Gen ${report.generationsCompleted} · confirmed on ${confirmCount.toLocaleString("en-US")} independent rounds.`,
        };
      }
      if (report.stopReason === "user-stopped") {
        return {
          kind: "ok" as const,
          text: `Stopped at Gen ${report.generationsCompleted} · best candidates verified on holdout.`,
        };
      }
      if (report.stopReason === "safety-limit") {
        return {
          kind: "warn" as const,
          text: `Safety cap reached at Gen ${report.generationsCompleted} · best verified candidates in scope shown.`,
        };
      }
    }
    if (reachableGap && reachableCeilingHitPct !== null) {
      return {
        kind: "warn" as const,
        text: `${targetHitPct.toFixed(1)}% hit rate lies outside this scope's ceiling (~${reachableCeilingHitPct.toFixed(1)}%). Enable Base reel counts to move hit rate, or apply the closest RTP fit.`,
        ctaLabel: "Enable reel counts",
        onCta: () => handleGeneToggle("reelCounts", true),
      };
    }
    if (latticeExcludedNote) {
      return { kind: "warn" as const, text: latticeExcludedNote };
    }
    if (isCancelled) {
      return {
        kind: "ok" as const,
        text: "Optimization cancelled. Your draft is unchanged.",
      };
    }
    return null;
  }, [
    activeBlockReason,
    activeError,
    activeGeneticReport,
    geneticExcludedBlocked,
    isApplied,
    isCancelled,
    isStale,
    latticeExcludedBlocked,
    latticeExcludedNote,
    reachableCeilingHitPct,
    reachableGap,
    startRun,
    targetHitPct,
  ]);

  const showGenerateCta = available.includes("generate") && !activeRunning;

  const activePolicyKind =
    activeGeneticReport?.comparison.report.maximumReturnPolicy?.kind ??
    currentDraft.maximumReturnPolicy?.kind;

  const leaderboardBaseline =
    activeGeneticReport?.comparison.report.baseline ?? baselineMetrics;

  return (
    <div className="studio-fit" data-tour="optimize-card">
      {/* 1. Unified Single-Row Command Strip */}
      <section className="opt-cmdbar" aria-label="Optimization controls">
        <div className="opt-cmd-main">
          <div className="opt-cmd-left">
            <span
              className={`opt-beacon${phaseInfo.beacon ? ` ${phaseInfo.beacon}` : ""}`}
              aria-hidden="true"
            />
            <span className="opt-cmd-phase" role="status">
              {phaseInfo.label}
            </span>
            <span className="opt-cmd-cursor">
              {isLattice ? (
                <>
                  Trial{" "}
                  <strong>
                    {latticeState.kind === "running"
                      ? latticeState.cursor
                      : (activeReport?.comparison.report.iterationsEvaluated ??
                        0)}
                  </strong>{" "}
                  /{" "}
                  {latticeState.kind === "running"
                    ? (latticeState.seedCount ?? 64)
                    : (activeReport?.comparison.report.pointsInBudget ?? 64)}
                </>
              ) : isUntilTargetRunning ? (
                <>
                  Gen <strong>{geneticState.generationsCompleted}</strong>
                </>
              ) : (
                <>
                  Gen <strong>{playCursor}</strong> / {totalConfigGens}
                </>
              )}
            </span>
            <span className={`opt-cmd-pill ${strategyPillClass}`}>
              {strategyPillText}
            </span>
            {!isLattice && activePolicyKind && (
              <span className="opt-cmd-pill policy">
                {maximumReturnLabels[activePolicyKind]}
              </span>
            )}
            {evalsPerSecond !== undefined && (
              <span className="opt-cmd-pill">
                <b>{evalsPerSecond.toLocaleString("en-US")}</b> evals/s
              </span>
            )}
          </div>

          <div className="opt-cmd-right">
            {!isLattice && (
              <div
                className="opt-vcr"
                role="group"
                aria-label="Playback controls"
              >
                <button
                  type="button"
                  title="Generation 0"
                  aria-label="Jump to baseline"
                  disabled={maxAvailableGen === 0}
                  onClick={() => {
                    setPlaying(false);
                    setPlayCursor(0);
                    setBlend(1);
                  }}
                >
                  ⏮
                </button>
                <button
                  type="button"
                  className="opt-play-btn studio-preview-soft"
                  aria-pressed={playing}
                  disabled={maxAvailableGen === 0}
                  onClick={handlePlayToggle}
                >
                  {playing ? "⏸ Pause" : "▶ Play"}
                </button>
                <button
                  type="button"
                  className="opt-spd-btn"
                  title="Playback speed"
                  aria-label={`Playback speed ${formatSpeedLabel(speed)}`}
                  onClick={handleCycleSpeed}
                >
                  {formatSpeedLabel(speed)}
                </button>
                <button
                  type="button"
                  title="Final generation"
                  aria-label="Jump to end"
                  disabled={maxAvailableGen === 0}
                  onClick={() => {
                    setPlaying(false);
                    setPlayCursor(maxAvailableGen);
                    setBlend(1);
                  }}
                >
                  ⏭
                </button>
                <button
                  type="button"
                  className={`opt-bell-btn${chimesEnabled ? " on" : ""}`}
                  title="Harmonic breakthrough chimes (off by default)"
                  aria-pressed={chimesEnabled}
                  aria-label="Toggle chimes"
                  onClick={handleToggleChimes}
                >
                  🔔
                </button>
              </div>
            )}

            {isUntilTargetRunning && (
              <button
                type="button"
                className="studio-preview-outline opt-cmd-btn opt-stop-verify-btn"
                disabled={Boolean(geneticState.stopping)}
                onClick={actions.stop}
              >
                {geneticState.stopping ? "Verifying…" : "Stop & verify"}
              </button>
            )}

            {activeRunning && (
              <button
                type="button"
                className="opt-danger-outline"
                onClick={actions.cancel}
              >
                Cancel
              </button>
            )}

            {isApplied && (
              <button
                type="button"
                className="studio-preview-outline opt-cmd-btn"
                disabled={applying || pending}
                onClick={actions.undo}
              >
                Undo fit
              </button>
            )}

            <button
              type="button"
              className="studio-preview-outline opt-cmd-btn opt-phone-tuning-trigger"
              data-tour="optimize-priorities-trigger"
              onClick={() => {
                setInspectorMode("tuning");
                openInspector();
              }}
            >
              Tuning
            </button>

            {!activeRunning && !isApplied && (
              <>
                {activeGeneticReport || activeReport ? (
                  <button
                    type="button"
                    className="studio-preview-primary opt-cmd-btn"
                    disabled={!canApplySelected}
                    onClick={() => void actions.apply()}
                  >
                    {applying
                      ? "Applying…"
                      : isLattice
                        ? `Apply Candidate ${selectedRankCode} →`
                        : `Apply Champion ${selectedRankCode} →`}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="studio-preview-primary opt-cmd-btn"
                    data-tour="optimize-run"
                    disabled={!canStart}
                    onClick={startRun}
                  >
                    {isStale
                      ? isLattice
                        ? "Re-run comparison"
                        : "Re-run evolution"
                      : isLattice
                        ? "Run comparison"
                        : "Run evolution"}
                  </button>
                )}
              </>
            )}

            {showGenerateCta && (
              <button
                type="button"
                className="studio-preview-soft opt-cmd-btn"
                aria-label="Continue to Generate"
                onClick={() => openStage("generate")}
              >
                Generate →
              </button>
            )}
          </div>
        </div>

        {subrow && (
          <div
            className={`opt-cmd-subrow${
              subrow.kind === "warn"
                ? " is-warn"
                : subrow.kind === "err"
                  ? " is-err"
                  : ""
            }`}
          >
            <span>{subrow.text}</span>
            {"right" in subrow && subrow.right && (
              <span className="opt-green">{subrow.right}</span>
            )}
            {"ctaLabel" in subrow && subrow.ctaLabel && subrow.onCta && (
              <button
                type="button"
                className="studio-preview-outline opt-subrow-cta"
                onClick={subrow.onCta}
              >
                {subrow.ctaLabel}
              </button>
            )}
          </div>
        )}

        <div
          className={`opt-cmd-progress${
            isVerifiedGenetic ||
            (geneticState.kind === "running" &&
              geneticState.phase === "holdout")
              ? " holdout"
              : ""
          }`}
          aria-hidden="true"
        >
          <i style={{ width: `${progressPct.toFixed(1)}%` }} />
        </div>
      </section>

      {/* Phone quick launch bar (visible ONLY when <= 640px AND idle) */}
      <div className={`opt-phone-launch${isIdle ? " is-idle" : ""}`}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <strong style={{ fontSize: "12.5px", color: "#f1f5fc" }}>
            {isLattice
              ? "Lattice (BFS) · 64 trials"
              : geneticConfig.preset === "until-target"
                ? `Genetic · Until target (≤${geneticConfig.generations}g)`
                : `Genetic · ${geneticConfig.preset === "custom" ? "Custom" : geneticConfig.preset[0]?.toUpperCase() + geneticConfig.preset.slice(1)} (${geneticConfig.generations}×${geneticConfig.populationSize})`}
          </strong>
          <span className="opt-muted" style={{ fontSize: "11px" }}>
            {isLattice
              ? latticeScopeSummary(currentDraft, scope)
              : scopeSummaryLabel(currentDraft, geneticScope)}
          </span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto",
            gap: "6px",
          }}
        >
          <button
            type="button"
            className="studio-preview-primary"
            disabled={!canStart}
            onClick={startRun}
          >
            {isLattice ? "Run comparison" : "Run evolution"}
          </button>
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => {
              setInspectorMode("tuning");
              openInspector();
            }}
          >
            Tuning
          </button>
        </div>
      </div>

      {/* 2. Evolution Hero Row */}
      <div className="opt-evo-row">
        <SwarmPanel
          isLattice={isLattice}
          timeline={timeline}
          activeFrame={activeFrame}
          blend={blend}
          reducedMotion={reducedMotion}
          targetRtpPct={targetRtpPct}
          targetHitPct={targetHitPct}
          isVerified={isVerifiedGenetic}
          totalRejections={totalRejections}
          latticeReport={activeReport?.comparison.report}
          latticeRanking={activeReport?.ranking}
          reachableCeilingHitPct={reachableCeilingHitPct}
          targetStop={activeTargetStop}
        />
        <RibbonPanel
          isLattice={isLattice}
          metric={ribbonMetric}
          onMetric={setRibbonMetric}
          timeline={timeline}
          activeFrame={activeFrame}
          playCursor={playCursor}
          maxScrubGen={maxAvailableGen}
          onScrub={(gen) => {
            setPlaying(false);
            setPlayCursor(gen);
            setBlend(1);
          }}
          targetRtpPct={targetRtpPct}
          targetHitPct={targetHitPct}
          latticeReport={activeReport?.comparison.report}
          latticeRanking={activeReport?.ranking}
          latticeBaselineLoss={latticeBaselineLoss}
        />
      </div>

      {/* 3. Bottom Bento Row */}
      <div className="opt-bento-row">
        <GenomePanel
          draft={currentDraft}
          scope={geneticScope}
          edits={displayedGenomeEdits}
          flashedGenes={activeFrame?.flashedGenes}
          snapshotHash={displayedGenomeHash}
          isLattice={isLattice}
          protectedCount={protectedItems.length}
        />

        {/* 3B. Top Champions / Ranked Trials Leaderboard */}
        <section
          className="opt-panel-card"
          aria-label={isLattice ? "Ranked trials" : "Top champions"}
          data-tour="optimize-candidates"
        >
          <div className="opt-panel-head">
            <h2>
              {isLattice ? "Ranked trials" : "Top champions"}{" "}
              <small>
                {isLattice
                  ? activeReport
                    ? `${activeReport.comparison.report.iterationsEvaluated} shared stop tuples`
                    : "64 local trials"
                  : isVerifiedGenetic
                    ? `Holdout verified · ${(activeGeneticReport?.comparison.report.holdoutRounds ?? geneticConfig.holdoutRounds).toLocaleString("en-US")}r`
                    : `Training ${geneticConfig.trainingRounds}r · holdout pending`}
              </small>
            </h2>
            <small className="opt-green">{activePresetLabel}</small>
          </div>

          <div className="opt-champ-table">
            <div className="opt-champ-hdr">
              <span>{isLattice ? "Trial" : "Champion"}</span>
              <span className="opt-hide-sm">{isLattice ? "Step" : "Gen"}</span>
              <span>RTP</span>
              <span>Hit</span>
              <span className="opt-hide-sm">Edits</span>
              <span style={{ textAlign: "right" }}>Loss</span>
            </div>

            {/* Baseline dashed row */}
            <div className="opt-champ-row base-row">
              <span className="opt-rank-id">
                <span
                  className="opt-rank-badge"
                  style={
                    { "--rc": "#56667c", color: "#e4ebf5" } as CSSProperties
                  }
                >
                  0
                </span>
                Baseline
              </span>
              <span className="opt-hide-sm">{isLattice ? "T0" : "G0"}</span>
              <span>
                {isLattice
                  ? activeReport?.comparison.report.baseline
                    ? kpi.rtp(
                        metricsToRtpPct(
                          activeReport.comparison.report.baseline,
                        ),
                      )
                    : "—"
                  : leaderboardBaseline
                    ? kpi.rtp(metricsToRtpPct(leaderboardBaseline))
                    : "—"}
              </span>
              <span>
                {isLattice
                  ? activeReport?.comparison.report.baseline
                    ? kpi.hit(
                        metricsToHitPct(
                          activeReport.comparison.report.baseline,
                        ),
                      )
                    : "—"
                  : leaderboardBaseline
                    ? kpi.hit(metricsToHitPct(leaderboardBaseline))
                    : "—"}
              </span>
              <span className="opt-hide-sm">0</span>
              <span className="opt-loss-cell">
                <b>
                  {isLattice
                    ? latticeBaselineLoss > 0
                      ? latticeBaselineLoss.toFixed(3)
                      : "—"
                    : geneticBaselineLoss > 0
                      ? geneticBaselineLoss.toFixed(3)
                      : "—"}
                </b>
              </span>
            </div>

            {/* Ranked rows */}
            {isLattice
              ? activeReport?.ranking.map((row, idx) => {
                  const code = rankCode(idx);
                  const color =
                    rankBadgeColors[idx % rankBadgeColors.length] ?? "#68e5ca";
                  const selected = activeReport.selected === row.candidate;
                  const rowLoss = fractionNumber(row.loss);
                  const bar = priorityLossBar(
                    row.loss,
                    row.losses,
                    priority.weights,
                  );
                  return (
                    <button
                      key={row.candidate.snapshotHash}
                      type="button"
                      className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                      data-rank={idx + 1}
                      aria-pressed={selected}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => {
                        actions.select(row.candidate);
                        emitTourEvent({ type: "optimize:candidate" });
                        setInspectorMode("candidate");
                        openInspector();
                      }}
                    >
                      <span className="opt-rank-id">
                        <span
                          className="opt-rank-badge"
                          style={{ "--rc": color } as CSSProperties}
                        >
                          {code}
                        </span>
                        Candidate {row.candidate.iteration}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        T{row.candidate.iteration}
                      </span>
                      <span className="opt-green">
                        {kpi.rtp(metricsToRtpPct(row.candidate.metrics))}
                      </span>
                      <span>
                        {kpi.hit(metricsToHitPct(row.candidate.metrics))}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        {fitEditCount(
                          row.candidate,
                          activeReport.comparison.scoring.usesVariants,
                        )}
                      </span>
                      <span className="opt-loss-cell">
                        <span className="opt-mini-bar" aria-hidden="true">
                          {bar.segments.map((seg) => (
                            <i
                              key={seg.key}
                              style={{
                                width: `${seg.percent.toFixed(1)}%`,
                                background: goalPalette[seg.key],
                              }}
                            />
                          ))}
                        </span>
                        <b>{rowLoss.toFixed(3)}</b>
                      </span>
                    </button>
                  );
                })
              : activeGeneticReport?.ranking.map((row, idx) => {
                  const code = rankCode(idx);
                  const color =
                    rankBadgeColors[idx % rankBadgeColors.length] ?? "#68e5ca";
                  const selected =
                    activeGeneticReport.selected === row.candidate;
                  const metrics = geneticCandidateMetrics(row.candidate);
                  const rowLoss = fractionNumber(row.loss);
                  const bar = priorityLossBar(
                    row.loss,
                    row.losses,
                    priority.weights,
                  );
                  return (
                    <button
                      key={row.candidate.snapshotHash}
                      type="button"
                      className={`opt-champ-row studio-fit-row-trigger${selected ? " sel" : ""}`}
                      data-rank={idx + 1}
                      aria-pressed={selected}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => {
                        actions.selectGenetic(row.candidate);
                        emitTourEvent({ type: "optimize:candidate" });
                        setInspectorMode("candidate");
                        openInspector();
                      }}
                    >
                      <span className="opt-rank-id">
                        <span
                          className="opt-rank-badge"
                          style={{ "--rc": color } as CSSProperties}
                        >
                          {code}
                        </span>
                        Champ {code}
                        {row.candidate.holdoutMetrics &&
                          activeGeneticReport &&
                          row.candidate.holdoutMetrics.rounds >
                            activeGeneticReport.comparison.report
                              .holdoutRounds && (
                            <span
                              className="opt-deep-pill"
                              title={`Confirmed on ${row.candidate.holdoutMetrics.rounds.toLocaleString("en-US")} independent rounds`}
                            >
                              {Math.round(
                                row.candidate.holdoutMetrics.rounds / 1_000,
                              )}
                              k✓
                            </span>
                          )}
                      </span>
                      <span className="opt-hide-sm opt-muted">
                        G{row.candidate.firstGeneration}
                      </span>
                      <span className="opt-green">
                        {kpi.rtp(metricsToRtpPct(metrics))}
                      </span>
                      <span>{kpi.hit(metricsToHitPct(metrics))}</span>
                      <span className="opt-hide-sm opt-muted">
                        {row.candidate.editCount}
                      </span>
                      <span className="opt-loss-cell">
                        <span className="opt-mini-bar" aria-hidden="true">
                          {bar.segments.map((seg) => (
                            <i
                              key={seg.key}
                              style={{
                                width: `${seg.percent.toFixed(1)}%`,
                                background: goalPalette[seg.key],
                              }}
                            />
                          ))}
                        </span>
                        <b>{rowLoss.toFixed(3)}</b>
                      </span>
                    </button>
                  );
                })}

            {!isLattice &&
              !activeGeneticReport &&
              activeFrame &&
              activeFrame.generation > 0 && (
                <div className="opt-champ-row">
                  <span className="opt-rank-id">
                    <span
                      className="opt-rank-badge"
                      style={{ "--rc": "#68e5ca" } as CSSProperties}
                    >
                      A
                    </span>
                    Gen {activeFrame.generation} Leader
                  </span>
                  <span className="opt-hide-sm opt-muted">
                    G{activeFrame.generation}
                  </span>
                  <span className="opt-green">
                    {kpi.rtp(activeFrame.bestRtpPct)}
                  </span>
                  <span>{kpi.hit(activeFrame.bestHitPct)}</span>
                  <span className="opt-hide-sm opt-muted">
                    {countGeneticEdits(activeFrame.bestEdits)}
                  </span>
                  <span className="opt-loss-cell">
                    <b>{activeFrame.bestLoss.toFixed(3)}</b>
                  </span>
                </div>
              )}
          </div>

          <div className="opt-lb-foot">
            {isLattice ? (
              <>
                <span>Breadth-first lattice · local 1–2 step neighborhood</span>
                <span className="opt-muted">
                  {activeReport
                    ? `${activeReport.comparison.report.iterationsEvaluated} / ${activeReport.comparison.report.pointsInBudget} trials`
                    : "64 trials max"}
                </span>
              </>
            ) : isVerifiedGenetic && selectedGeneticRow ? (
              (() => {
                const selectedMetrics = geneticCandidateMetrics(
                  selectedGeneticRow.candidate,
                );
                const rtpCi = holdoutRtpCi(
                  selectedGeneticRow.candidate.holdoutConfidence,
                );
                const hitCi = holdoutHitCi(
                  selectedGeneticRow.candidate.holdoutConfidence,
                  selectedMetrics,
                );
                const diag = policyDiagnostics(selectedMetrics);
                const eligibleNote =
                  selectedMetrics.eligibleRounds !== undefined &&
                  selectedMetrics.eligibleRounds < selectedMetrics.rounds
                    ? `${selectedMetrics.eligibleRounds.toLocaleString("en-US")}/${selectedMetrics.rounds.toLocaleString("en-US")} eligible`
                    : undefined;
                return (
                  <>
                    <span className="opt-green">
                      ✓ Ranked on{" "}
                      {(
                        activeGeneticReport?.comparison.report.holdoutRounds ??
                        geneticConfig.holdoutRounds
                      ).toLocaleString("en-US")}{" "}
                      fresh holdout rounds
                      {eligibleNote ? ` (${eligibleNote})` : ""}
                    </span>
                    <span className="opt-muted">
                      {diag.length > 0
                        ? `${diag.map((p) => p.label).join(" · ")} · `
                        : ""}
                      {rtpCi ? `±${rtpCi.halfPp.toFixed(1)}pp RTP · ` : ""}±
                      {hitCi.halfPp.toFixed(1)}pp Hit
                    </span>
                  </>
                );
              })()
            ) : activeGeneticReport &&
              activeGeneticReport.ranking.length === 0 ? (
              (() => {
                const holdoutBase =
                  activeGeneticReport.comparison.report.baselineHoldout ??
                  activeGeneticReport.comparison.report.baseline;
                const diag = policyDiagnostics(holdoutBase);
                return (
                  <>
                    <span className="opt-gold">
                      {holdoutBase?.unclassified
                        ? `Unclassified ${holdoutBase.unclassified.toLocaleString("en-US")} · incomplete natural evidence`
                        : holdoutBase?.excluded &&
                            holdoutBase.eligibleRounds === 0
                          ? `Excluded ${holdoutBase.excluded.toLocaleString("en-US")} · no pool-eligible rounds`
                          : "No candidates verified on holdout"}
                    </span>
                    <span className="opt-muted">
                      {diag.length > 0
                        ? diag.map((p) => p.label).join(" · ")
                        : "Adjust scope or targets"}
                    </span>
                  </>
                );
              })()
            ) : (
              <>
                <span>
                  Top {geneticConfig.holdoutTopK} finalists verify on{" "}
                  {geneticConfig.holdoutRounds.toLocaleString("en-US")} holdout
                  rounds
                </span>
                <span className="opt-muted">Apply gated on holdout</span>
              </>
            )}
          </div>
        </section>
      </div>

      {/* 4. Active Right Rail Inspector (<StageInspector> Tuning | Candidate) */}
      <StageInspector title={inspectorTitle} width="default">
        <div className="opt-rail">
          <div
            className="opt-rail-seg"
            role="group"
            aria-label="Inspector views"
          >
            <button
              type="button"
              className={inspectorMode === "tuning" ? "on" : undefined}
              aria-pressed={inspectorMode === "tuning"}
              onClick={() => setInspectorMode("tuning")}
            >
              Tuning
            </button>
            <button
              type="button"
              className={inspectorMode === "candidate" ? "on" : undefined}
              aria-pressed={inspectorMode === "candidate"}
              disabled={!hasSelectedCandidate}
              onClick={() => setInspectorMode("candidate")}
            >
              Candidate {selectedRankCode}
            </button>
          </div>

          {inspectorMode === "tuning" || !hasSelectedCandidate ? (
            <div className="opt-rail-body">
              <div className="opt-rail-sec">
                <h3>Search strategy</h3>
                <div
                  className="opt-strat-seg"
                  role="group"
                  aria-label="Search strategy"
                >
                  <button
                    type="button"
                    className={`opt-strat-btn${!isLattice ? " on" : ""}`}
                    aria-pressed={!isLattice}
                    disabled={activeRunning || applying}
                    onClick={() => handleStrategySwitch("genetic")}
                  >
                    Genetic (GA)
                  </button>
                  <button
                    type="button"
                    className={`opt-strat-btn${isLattice ? " on" : ""}`}
                    aria-pressed={isLattice}
                    disabled={activeRunning || applying}
                    onClick={() => handleStrategySwitch("lattice")}
                  >
                    Lattice (BFS)
                  </button>
                </div>
              </div>

              <div className="opt-rail-sec" data-tour="optimize-scope">
                <h3>
                  Allowed changes{" "}
                  {!isLattice && (
                    <span className="opt-green">{scopePillCount} genes</span>
                  )}
                </h3>

                {isLattice ? (
                  <LatticeScopeControls
                    draft={currentDraft}
                    scope={scope}
                    disabled={activeRunning || applying}
                    onScope={(next) => actions.setScope(next)}
                  />
                ) : (
                  <>
                    <div className="opt-check-list">
                      <div className="opt-check-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={geneticScope.awards && support.awards}
                            disabled={
                              !support.awards || activeRunning || applying
                            }
                            onChange={(e) =>
                              handleGeneToggle(
                                "awards",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          Paytable awards
                        </label>
                        {geneticScope.awards &&
                        support.awards &&
                        geneticScope.paytableSymbolId ? (
                          <span className="opt-row-filter">
                            <small>
                              {symbolName(
                                currentDraft,
                                geneticScope.paytableSymbolId,
                              )}{" "}
                              only
                            </small>
                            <button
                              type="button"
                              className="opt-clear-filter"
                              aria-label="Clear paytable row filter"
                              disabled={activeRunning || applying}
                              onClick={() => {
                                const rest: GeneticScope = {
                                  awards: geneticScope.awards,
                                  reelCounts: geneticScope.reelCounts,
                                  baseWeights: geneticScope.baseWeights,
                                  featureWeights: geneticScope.featureWeights,
                                  stripArrangement:
                                    geneticScope.stripArrangement,
                                  ...(geneticScope.ruleAwards !== undefined && {
                                    ruleAwards: geneticScope.ruleAwards,
                                  }),
                                  ...(geneticScope.gridRefillWeights !==
                                    undefined && {
                                    gridRefillWeights:
                                      geneticScope.gridRefillWeights,
                                  }),
                                  ...(geneticScope.gridCollectWeights !==
                                    undefined && {
                                    gridCollectWeights:
                                      geneticScope.gridCollectWeights,
                                  }),
                                  ...(geneticScope.freeSpinsRules !==
                                    undefined && {
                                    freeSpinsRules: geneticScope.freeSpinsRules,
                                  }),
                                  ...(geneticScope.modeScopes !== undefined && {
                                    modeScopes: geneticScope.modeScopes,
                                  }),
                                  ...(geneticScope.reel !== undefined && {
                                    reel: geneticScope.reel,
                                  }),
                                  ...(geneticScope.requiredPayout !==
                                    undefined && {
                                    requiredPayout: geneticScope.requiredPayout,
                                  }),
                                };
                                actions.setGeneticScope(rest);
                              }}
                            >
                              All
                            </button>
                          </span>
                        ) : (
                          <small>
                            {currentDraft.paytable?.increment ?? "0.1"}×
                          </small>
                        )}
                      </div>

                      {support.reelCounts && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={
                                geneticScope.reelCounts &&
                                !geneticScope.stripArrangement
                              }
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "reelCounts",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Base reel counts
                          </label>
                          <small>
                            {currentDraft.strips.length} reels · cyclic
                          </small>
                        </div>
                      )}

                      {support.baseWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.baseWeights}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "baseWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Base cell weights
                          </label>
                          <small>independent</small>
                        </div>
                      )}

                      {support.featureWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.featureWeights}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "featureWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Free Spins weights
                          </label>
                          <small>
                            {featureIndependentWeights(currentDraft)?.length ??
                              0}{" "}
                            symbols
                          </small>
                        </div>
                      )}

                      {support.ruleAwards && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.ruleAwards)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "ruleAwards",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Win rule awards
                          </label>
                          <small>
                            {(currentDraft.winRules?.rules ?? []).reduce(
                              (sum, rule) =>
                                rule.kind === "line"
                                  ? sum
                                  : sum + rule.awards.length,
                              0,
                            )}{" "}
                            awards
                          </small>
                        </div>
                      )}

                      {support.gridRefillWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.gridRefillWeights)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "gridRefillWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Grid refill weights
                          </label>
                          <small>
                            {currentDraft.gridEffects?.refill?.length ?? 0}{" "}
                            symbols
                          </small>
                        </div>
                      )}

                      {support.gridCollectWeights && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.gridCollectWeights)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "gridCollectWeights",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Collect coin weights
                          </label>
                          <small>opt-in</small>
                        </div>
                      )}

                      {support.freeSpinsRules && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(geneticScope.freeSpinsRules)}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "freeSpinsRules",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Free Spins rules
                          </label>
                          <small>opt-in</small>
                        </div>
                      )}

                      {support.stripArrangement && (
                        <div className="opt-check-item">
                          <label>
                            <input
                              type="checkbox"
                              checked={geneticScope.stripArrangement}
                              disabled={activeRunning || applying}
                              onChange={(e) =>
                                handleGeneToggle(
                                  "stripArrangement",
                                  e.currentTarget.checked,
                                )
                              }
                            />
                            Reel arrangement
                          </label>
                          <small>excl. w/ counts</small>
                        </div>
                      )}

                      {support.wagerCost &&
                        (() => {
                          const costBounds =
                            geneticScope.wagerCostBounds ??
                            defaultWagerCostBounds(currentDraft);
                          const formatBound = (val: string | undefined) =>
                            val
                              ? formatWagerMultiple(val).replace(/×$/u, "")
                              : "";
                          return (
                            <div
                              className="opt-mode-gene-group"
                              data-wager-cost-gene="true"
                            >
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    aria-label="Wager cost"
                                    checked={Boolean(geneticScope.wagerCost)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleGeneToggle(
                                        "wagerCost",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  Wager cost
                                </label>
                                <button
                                  type="button"
                                  className="studio-preview-soft"
                                  disabled={activeRunning || applying}
                                  onClick={() =>
                                    actions.applyPriceDiscoveryPreset()
                                  }
                                >
                                  Price discovery only
                                </button>
                              </div>
                              {geneticScope.wagerCost && costBounds && (
                                <div className="opt-inline-select-row">
                                  <label className="opt-mini-field">
                                    <span>Min (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost min"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(costBounds.min)}
                                      key={`wc-min-${costBounds.min}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "min",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="opt-mini-field">
                                    <span>Max (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost max"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(costBounds.max)}
                                      key={`wc-max-${costBounds.max}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "max",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="opt-mini-field">
                                    <span>Step (×)</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label="Wager cost step"
                                      disabled={activeRunning || applying}
                                      defaultValue={formatBound(
                                        costBounds.increment,
                                      )}
                                      key={`wc-step-${costBounds.increment}`}
                                      onBlur={(e) =>
                                        handleWagerCostBoundChange(
                                          "increment",
                                          e.currentTarget.value,
                                        )
                                      }
                                    />
                                  </label>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                    </div>

                    {Object.entries(support.modes).map(([modeId, ms]) => {
                      const isTopLevelFs =
                        currentDraft.freeSpins?.modeId === modeId;
                      const showAwards = ms.awards;
                      const showReelCounts = ms.reelCounts;
                      const showStripArrangement = ms.stripArrangement;
                      const showWeights = ms.weights && !isTopLevelFs;
                      const showRefill = ms.gridRefillWeights;
                      const showCoins = ms.gridCoinWeights;
                      const showHsRules = ms.holdSpinRules;
                      const hasAny =
                        showAwards ||
                        showReelCounts ||
                        showStripArrangement ||
                        showWeights ||
                        showRefill ||
                        showCoins ||
                        showHsRules;
                      if (!hasAny) return null;
                      const label = modeLabel(currentDraft, modeId);
                      const shortTag =
                        modeId === "free-spins"
                          ? "FS"
                          : modeId === "hold-spin"
                            ? "Hold & Spin"
                            : label;
                      const sc = geneticScope.modeScopes?.[modeId];
                      const hasOverrideSection =
                        showAwards ||
                        showReelCounts ||
                        showWeights ||
                        showRefill ||
                        showCoins;
                      return (
                        <div
                          key={modeId}
                          className="opt-mode-gene-group"
                          data-mode-genes={modeId}
                        >
                          <div className="opt-mode-gene-head">
                            <span>{label}</span>
                            <small>
                              {hasOverrideSection ? "override" : "feature"}
                            </small>
                          </div>
                          <div className="opt-check-list">
                            {showAwards && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.awards)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "awards",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} paytable awards
                                </label>
                                <small>override</small>
                              </div>
                            )}
                            {showReelCounts && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={
                                      Boolean(sc?.reelCounts) &&
                                      !sc?.stripArrangement
                                    }
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "reelCounts",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} reel counts
                                </label>
                                <small>cyclic</small>
                              </div>
                            )}
                            {showStripArrangement && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.stripArrangement)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "stripArrangement",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} strip arrangement
                                </label>
                                <small>excl. w/ counts</small>
                              </div>
                            )}
                            {showWeights && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.weights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "weights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} cell weights
                                </label>
                                <small>independent</small>
                              </div>
                            )}
                            {showRefill && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.gridRefillWeights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "gridRefillWeights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} refill weights
                                </label>
                                <small>override</small>
                              </div>
                            )}
                            {showCoins && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.gridCoinWeights)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "gridCoinWeights",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  {shortTag} coin weights
                                </label>
                                <small>
                                  {showHsRules ? "lock coins" : "coins"}
                                </small>
                              </div>
                            )}
                            {showHsRules && (
                              <div className="opt-check-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sc?.holdSpinRules)}
                                    disabled={activeRunning || applying}
                                    onChange={(e) =>
                                      handleModeGeneToggle(
                                        modeId,
                                        "holdSpinRules",
                                        e.currentTarget.checked,
                                      )
                                    }
                                  />
                                  Hold & Spin rules
                                </label>
                                <small>opt-in</small>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="opt-inline-select-row">
                      {support.reelCounts &&
                        (() => {
                          const excludedAllReels = new Set(
                            fitCountScope(currentDraft, {
                              kind: "all",
                              awards: false,
                              reels: true,
                            }).excluded,
                          );
                          const eligibleCount = geneticScope.stripArrangement
                            ? currentDraft.strips.length
                            : currentDraft.strips.length -
                              excludedAllReels.size;
                          return (
                            <label className="opt-mini-field">
                              <span>Reels</span>
                              <select
                                aria-label="Reels scope"
                                disabled={activeRunning || applying}
                                value={
                                  geneticScope.reel === undefined
                                    ? "all"
                                    : String(geneticScope.reel)
                                }
                                onChange={(e) => {
                                  const raw = e.currentTarget.value;
                                  const next: GeneticScope = {
                                    awards: geneticScope.awards,
                                    reelCounts: geneticScope.reelCounts,
                                    baseWeights: geneticScope.baseWeights,
                                    featureWeights: geneticScope.featureWeights,
                                    stripArrangement:
                                      geneticScope.stripArrangement,
                                    ...(geneticScope.ruleAwards !==
                                      undefined && {
                                      ruleAwards: geneticScope.ruleAwards,
                                    }),
                                    ...(geneticScope.gridRefillWeights !==
                                      undefined && {
                                      gridRefillWeights:
                                        geneticScope.gridRefillWeights,
                                    }),
                                    ...(geneticScope.gridCollectWeights !==
                                      undefined && {
                                      gridCollectWeights:
                                        geneticScope.gridCollectWeights,
                                    }),
                                    ...(geneticScope.freeSpinsRules !==
                                      undefined && {
                                      freeSpinsRules:
                                        geneticScope.freeSpinsRules,
                                    }),
                                    ...(geneticScope.wagerCost !==
                                      undefined && {
                                      wagerCost: geneticScope.wagerCost,
                                    }),
                                    ...(geneticScope.wagerCostBounds !==
                                      undefined && {
                                      wagerCostBounds:
                                        geneticScope.wagerCostBounds,
                                    }),
                                    ...(geneticScope.modeScopes !==
                                      undefined && {
                                      modeScopes: geneticScope.modeScopes,
                                    }),
                                    ...(geneticScope.paytableSymbolId !==
                                      undefined && {
                                      paytableSymbolId:
                                        geneticScope.paytableSymbolId,
                                    }),
                                    ...(geneticScope.requiredPayout !==
                                      undefined && {
                                      requiredPayout:
                                        geneticScope.requiredPayout,
                                    }),
                                    ...(raw !== "all" && { reel: Number(raw) }),
                                  };
                                  actions.setGeneticScope(next);
                                }}
                              >
                                <option value="all">
                                  All eligible ({eligibleCount})
                                </option>
                                {currentDraft.strips.map((_, idx) => (
                                  <option
                                    key={idx}
                                    value={String(idx)}
                                    disabled={
                                      !geneticScope.stripArrangement &&
                                      excludedAllReels.has(idx)
                                    }
                                  >
                                    Reel {idx + 1}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })()}

                      <label className="opt-mini-field">
                        <span>Required payout</span>
                        <select
                          aria-label="Required exact payout"
                          disabled={activeRunning || applying}
                          value={geneticScope.requiredPayout ?? ""}
                          onChange={(e) => {
                            const raw = e.currentTarget.value;
                            const next: GeneticScope = {
                              awards: geneticScope.awards,
                              reelCounts: geneticScope.reelCounts,
                              baseWeights: geneticScope.baseWeights,
                              featureWeights: geneticScope.featureWeights,
                              stripArrangement: geneticScope.stripArrangement,
                              ...(geneticScope.ruleAwards !== undefined && {
                                ruleAwards: geneticScope.ruleAwards,
                              }),
                              ...(geneticScope.gridRefillWeights !==
                                undefined && {
                                gridRefillWeights:
                                  geneticScope.gridRefillWeights,
                              }),
                              ...(geneticScope.gridCollectWeights !==
                                undefined && {
                                gridCollectWeights:
                                  geneticScope.gridCollectWeights,
                              }),
                              ...(geneticScope.freeSpinsRules !== undefined && {
                                freeSpinsRules: geneticScope.freeSpinsRules,
                              }),
                              ...(geneticScope.wagerCost !== undefined && {
                                wagerCost: geneticScope.wagerCost,
                              }),
                              ...(geneticScope.wagerCostBounds !==
                                undefined && {
                                wagerCostBounds: geneticScope.wagerCostBounds,
                              }),
                              ...(geneticScope.modeScopes !== undefined && {
                                modeScopes: geneticScope.modeScopes,
                              }),
                              ...(geneticScope.reel !== undefined && {
                                reel: geneticScope.reel,
                              }),
                              ...(geneticScope.paytableSymbolId !==
                                undefined && {
                                paytableSymbolId: geneticScope.paytableSymbolId,
                              }),
                              ...(raw && { requiredPayout: raw }),
                            };
                            actions.setGeneticScope(next);
                          }}
                        >
                          <option value="">None</option>
                          {exactPayouts.map((payout) => (
                            <option key={payout} value={payout}>
                              {multiplier(BigInt(payout))}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {support.winRulesNonLineDisclosure && (
                      <p className="opt-disclosure-note">
                        Win Rules includes ways or scatter rules. Evolution
                        evaluates them faithfully using the live evaluator.
                      </p>
                    )}

                    {support.gridEffectsDisclosure && (
                      <p className="opt-disclosure-note">
                        Grid effects are active; reel stop order and cluster
                        dynamics are preserved during evaluation.
                      </p>
                    )}

                    {fitCountScope(currentDraft, {
                      kind: "all",
                      awards: false,
                      reels: true,
                    }).excluded.length > 0 &&
                      geneticScope.reelCounts && (
                        <p className="opt-fine">{fitArrangementHelp}</p>
                      )}
                  </>
                )}
              </div>

              {!isLattice && (
                <div className="opt-rail-sec">
                  <h3>Evolution + holdout budget</h3>
                  <div
                    className="opt-preset-grid"
                    role="group"
                    aria-label="GA budget presets"
                  >
                    {(
                      [
                        ["quick", "Quick", "16×16 · 256r"],
                        ["standard", "Standard", "24×24 · 512r"],
                        ["deep", "Deep", "40×32 · 1024r"],
                        ["until-target", "Until target", "±0.20pp · 256k✓"],
                      ] as const
                    ).map(([key, label, sub]) => (
                      <button
                        key={key}
                        type="button"
                        className={`opt-preset-card${geneticConfig.preset === key ? " on" : ""}`}
                        aria-pressed={geneticConfig.preset === key}
                        disabled={activeRunning || applying}
                        onClick={() => handlePresetPick(key)}
                      >
                        <b>{label}</b>
                        <small>{sub}</small>
                      </button>
                    ))}
                  </div>
                  {geneticConfig.targetStop && (
                    <div
                      className="opt-threshold-box"
                      aria-label="Target stopping tolerances"
                    >
                      <div className="opt-threshold-row">
                        <label className="opt-threshold-toggle">
                          <input
                            type="checkbox"
                            disabled={
                              activeRunning || applying || targetRtpPct === null
                            }
                            checked={
                              geneticConfig.targetStop.rtpTolerancePpm !==
                              undefined
                            }
                            onChange={(e) =>
                              handleTargetStopToggle(
                                "rtp",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          <span>RTP ±</span>
                        </label>
                        <input
                          type="number"
                          aria-label="RTP tolerance in percentage points"
                          className="opt-threshold-input"
                          min={0.01}
                          max={5}
                          step={0.05}
                          disabled={
                            activeRunning ||
                            applying ||
                            geneticConfig.targetStop.rtpTolerancePpm ===
                              undefined
                          }
                          value={Number(
                            (
                              (geneticConfig.targetStop.rtpTolerancePpm ??
                                DEFAULT_RTP_TOLERANCE_PPM) / 10_000
                            ).toFixed(2),
                          )}
                          onChange={(e) =>
                            handleTargetToleranceChange(
                              "rtp",
                              Number(e.currentTarget.value),
                            )
                          }
                        />
                        <span className="opt-threshold-unit">pp</span>
                      </div>
                      <div className="opt-threshold-row">
                        <label className="opt-threshold-toggle">
                          <input
                            type="checkbox"
                            disabled={activeRunning || applying}
                            checked={
                              geneticConfig.targetStop.hitTolerancePpm !==
                              undefined
                            }
                            onChange={(e) =>
                              handleTargetStopToggle(
                                "hit",
                                e.currentTarget.checked,
                              )
                            }
                          />
                          <span>Hit ±</span>
                        </label>
                        <input
                          type="number"
                          aria-label="Hit rate tolerance in percentage points"
                          className="opt-threshold-input"
                          min={0.05}
                          max={5}
                          step={0.05}
                          disabled={
                            activeRunning ||
                            applying ||
                            geneticConfig.targetStop.hitTolerancePpm ===
                              undefined
                          }
                          value={Number(
                            (
                              (geneticConfig.targetStop.hitTolerancePpm ??
                                DEFAULT_HIT_TOLERANCE_PPM) / 10_000
                            ).toFixed(2),
                          )}
                          onChange={(e) =>
                            handleTargetToleranceChange(
                              "hit",
                              Number(e.currentTarget.value),
                            )
                          }
                        />
                        <span className="opt-threshold-unit">pp</span>
                      </div>
                      {!scopeCanChangeHitRate(currentDraft, geneticScope) && (
                        <p className="opt-threshold-note">
                          Hit rate is unchanged by an award-only scope.
                        </p>
                      )}
                    </div>
                  )}
                  <details className="opt-knobs-details">
                    <summary>Custom GA &amp; holdout knobs</summary>
                    <div className="opt-knobs-grid">
                      <label className="opt-knob">
                        <span>
                          {geneticConfig.targetStop
                            ? "Max gens (cap)"
                            : "Generations"}
                        </span>
                        <input
                          type="number"
                          min={geneticConfig.targetStop ? 50 : 8}
                          max={geneticConfig.targetStop ? 25000 : 64}
                          disabled={activeRunning || applying}
                          value={geneticConfig.generations}
                          onChange={(e) =>
                            handleKnobChange(
                              "generations",
                              Number(e.currentTarget.value),
                              geneticConfig.targetStop ? 50 : 8,
                              geneticConfig.targetStop ? 25000 : 64,
                            )
                          }
                        />
                      </label>
                      {geneticConfig.targetStop && (
                        <>
                          <label className="opt-knob">
                            <span>Max time (s)</span>
                            <input
                              type="number"
                              min={60}
                              max={3600}
                              step={60}
                              disabled={activeRunning || applying}
                              value={
                                geneticConfig.maxSeconds ??
                                DEFAULT_UNTIL_TARGET_MAX_SECONDS
                              }
                              onChange={(e) =>
                                handleKnobChange(
                                  "maxSeconds",
                                  Number(e.currentTarget.value),
                                  60,
                                  3600,
                                )
                              }
                            />
                          </label>
                          <label className="opt-knob">
                            <span>Deep confirm</span>
                            <input
                              type="number"
                              min={32000}
                              max={512000}
                              step={32000}
                              disabled={activeRunning || applying}
                              value={
                                geneticConfig.targetStop.confirmRounds ??
                                DEFAULT_CONFIRM_ROUNDS
                              }
                              onChange={(e) =>
                                handleConfirmRoundsChange(
                                  Number(e.currentTarget.value),
                                )
                              }
                            />
                          </label>
                        </>
                      )}
                      <label className="opt-knob">
                        <span>Population</span>
                        <input
                          type="number"
                          min={8}
                          max={48}
                          disabled={activeRunning || applying}
                          value={geneticConfig.populationSize}
                          onChange={(e) =>
                            handleKnobChange(
                              "populationSize",
                              Number(e.currentTarget.value),
                              8,
                              48,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Elites</span>
                        <input
                          type="number"
                          min={1}
                          max={4}
                          disabled={activeRunning || applying}
                          value={geneticConfig.elitismCount ?? 2}
                          onChange={(e) =>
                            handleKnobChange(
                              "elitismCount",
                              Number(e.currentTarget.value),
                              1,
                              4,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Tournament k</span>
                        <input
                          type="number"
                          min={2}
                          max={4}
                          disabled={activeRunning || applying}
                          value={geneticConfig.tournamentSize ?? 3}
                          onChange={(e) =>
                            handleKnobChange(
                              "tournamentSize",
                              Number(e.currentTarget.value),
                              2,
                              4,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Crossover %</span>
                        <input
                          type="number"
                          min={40}
                          max={95}
                          disabled={activeRunning || applying}
                          value={Math.round(
                            (geneticConfig.crossoverRatePpm ?? 750_000) /
                              10_000,
                          )}
                          onChange={(e) =>
                            handleKnobChange(
                              "crossoverRatePpm",
                              Number(e.currentTarget.value) * 10_000,
                              400_000,
                              950_000,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Mutation %</span>
                        <input
                          type="number"
                          min={5}
                          max={60}
                          disabled={activeRunning || applying}
                          value={Math.round(
                            (geneticConfig.mutationRatePpm ?? 300_000) / 10_000,
                          )}
                          onChange={(e) =>
                            handleKnobChange(
                              "mutationRatePpm",
                              Number(e.currentTarget.value) * 10_000,
                              50_000,
                              600_000,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Training rounds</span>
                        <input
                          type="number"
                          min={128}
                          max={1024}
                          step={128}
                          disabled={activeRunning || applying}
                          value={geneticConfig.trainingRounds}
                          onChange={(e) =>
                            handleKnobChange(
                              "trainingRounds",
                              Number(e.currentTarget.value),
                              128,
                              1024,
                            )
                          }
                        />
                      </label>
                      <label className="opt-knob">
                        <span>Holdout rounds</span>
                        <input
                          type="number"
                          min={4096}
                          max={32768}
                          step={4096}
                          disabled={activeRunning || applying}
                          value={geneticConfig.holdoutRounds}
                          onChange={(e) =>
                            handleKnobChange(
                              "holdoutRounds",
                              Number(e.currentTarget.value),
                              4096,
                              32768,
                            )
                          }
                        />
                      </label>
                    </div>
                  </details>
                </div>
              )}

              <fieldset
                className="opt-fieldset"
                data-tour="optimize-priority"
                disabled={applying}
              >
                <legend className="studio-preview-sr-only">Priorities</legend>
                <div className="opt-rail-sec">
                  <h3>
                    Priority goal
                    {!isLattice && activeRunning ? " (frozen)" : ""}
                  </h3>
                  <div
                    className="opt-prio-pills"
                    role="group"
                    aria-label="Priority presets"
                  >
                    {(
                      Object.entries(fitPresets) as [
                        Exclude<FitPreset, "custom">,
                        (typeof fitPresets)[Exclude<FitPreset, "custom">],
                      ][]
                    ).map(([key, entry]) => (
                      <button
                        key={key}
                        type="button"
                        className={priority.preset === key ? "on" : undefined}
                        aria-pressed={priority.preset === key}
                        onClick={() => actions.setPreset(key)}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                  <details
                    className="opt-knobs-details"
                    open={priority.mode === "advanced"}
                    onToggle={(e) => {
                      const open = e.currentTarget.open;
                      if ((open ? "advanced" : "basic") !== priority.mode) {
                        actions.setMode(open ? "advanced" : "basic");
                      }
                    }}
                  >
                    <summary>
                      Advanced weights ({priority.weights.rtp} /{" "}
                      {priority.weights.hit} / {priority.weights.edits} /{" "}
                      {priority.weights.diversity})
                    </summary>
                    <div className="opt-knobs-grid">
                      {fitGoals.map((goal) => (
                        <label key={goal.key} className="opt-knob">
                          <span>
                            {goal.label} ({priority.weights[goal.key]})
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            aria-label={goal.label}
                            style={{ accentColor: goalPalette[goal.key] }}
                            disabled={
                              goal.key === "rtp" && targets.rtp === null
                            }
                            value={priority.weights[goal.key]}
                            onChange={(e) =>
                              actions.setWeight(
                                goal.key,
                                Number(e.currentTarget.value),
                              )
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                  {weightTotal === 0 && (
                    <p role="alert" className="opt-disclosure-note">
                      {targets.rtp !== null
                        ? "Give at least one objective a weight."
                        : "Give at least one available objective a weight."}
                    </p>
                  )}
                </div>
              </fieldset>

              <details className="opt-knobs-details">
                <summary>
                  Protected values ({protectedItems.length}{" "}
                  {protectedItems.length === 1 ? "rule" : "rules"})
                </summary>
                {protectedItems.length > 0 ? (
                  <ul className="opt-prot-list">
                    {protectedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="opt-fine" style={{ marginTop: "6px" }}>
                    No locked or bounded values yet. Locks set in Symbols,
                    Reels, or Paytable always apply.
                  </p>
                )}
              </details>

              <button
                type="button"
                className="studio-preview-primary"
                style={{ width: "100%", minHeight: "34px" }}
                disabled={!canStart}
                onClick={startRun}
              >
                {isLattice ? "Run comparison" : "Run evolution"}
              </button>
            </div>
          ) : (
            <div className="opt-rail-body">
              {isLattice && selectedLatticeRow && activeReport ? (
                <LatticeCandidateInspector
                  draft={currentDraft}
                  rankLabel={selectedRankCode}
                  reportState={activeReport}
                  selectedRow={selectedLatticeRow}
                  weights={priority.weights}
                  applying={applying}
                  canApply={canApplySelected}
                  onApply={() => void actions.apply()}
                  onBack={() => setInspectorMode("tuning")}
                />
              ) : (
                selectedGeneticRow &&
                activeGeneticReport && (
                  <GeneticCandidateInspector
                    draft={currentDraft}
                    rankLabel={selectedRankCode}
                    reportState={activeGeneticReport}
                    selectedRow={selectedGeneticRow}
                    weights={priority.weights}
                    applying={applying}
                    canApply={canApplySelected}
                    onApply={() => void actions.apply()}
                    onBack={() => setInspectorMode("tuning")}
                  />
                )
              )}
            </div>
          )}
        </div>
      </StageInspector>
    </div>
  );
}

import { InspectorTabs } from "../stage-kit/inspector-tabs";
import { TabPanel as SegmentedPanel } from "@slotbench/ui/tabs";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useReducedMotion } from "../preferences/motion";
import { usePreference } from "../preferences/store";
import { useTourHost } from "../stage-kit/signals";
import { useStudioValue } from "../model/draft";
import { buildEvolutionTimeline } from "./evolution-timeline";
import { useKpiPercents } from "./fit-kpi";
import { fitSession } from "../fit/fit-session";
import { count, headBadge, presetName, strategyNames } from "./fit-view/copy";
import { PrerunPanel } from "./fit-view/prerun-panel";
import { RunBar } from "./fit-view/run-bar";
import { ApplyPayoutWarningDialog } from "../fit/apply-payout-warnings";
import {
  DEFAULT_CONFIRM_ROUNDS,
  fitTargets,
  geneticGeneSupport,
  plannedExactPayouts,
} from "../fit/fit-settings";
import { useStudioViewer } from "../stage-kit/viewer";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import {
  GeneticCandidateInspector,
  LatticeCandidateInspector,
} from "./fit-view/candidate-inspector";
import { useOptimizeActions } from "./fit-view/use-optimize-actions";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { formatSpeedLabel } from "./evolution-timeline";
import { GenomePanel } from "./fit-view/genome-panel";
import { emptyGeneticEdits, buildGenomeTiles } from "./fit-view/genome-tiles";
import { Leaderboard } from "./fit-view/leaderboard";
import { fractionNumber, protectedValues } from "./fit-view/policy";
import type { RibbonMetric, InspectorMode } from "./fit-view/policy";
import { RibbonPanel } from "./fit-view/ribbon-panel";
import { RunRail } from "./fit-view/run-rail";
import { SettingsRail } from "./fit-view/settings-rail";
import { SwarmPanel } from "./fit-view/swarm-panel";
import { useEvolutionPlayback } from "./fit-view/use-evolution-playback";
import { useRunView } from "./fit-view/use-run-view";
import { useScopeActions } from "./fit-view/use-scope-actions";
import "./fit.css";

export function FitView({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const phone = usePhoneLayout();
  const [sheetApply, setSheetApply] = useState(false);
  const mountApply = useCallback(() => {
    setSheetApply(true);
    return () => setSheetApply(false);
  }, []);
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
  const appliedRevision = useStudioValue(actions.appliedRevision);
  const appliedChampionIndex = useStudioValue(actions.appliedChampionIndex);
  const latticeResult = useStudioValue(actions.state);
  const latticeLive =
    latticeResult.kind === "report" &&
    latticeResult.comparison.revision !== revision
      ? { kind: "stale" as const }
      : latticeResult;
  const geneticResult = useStudioValue(actions.geneticState);
  const geneticLive =
    geneticResult.kind === "report" &&
    geneticResult.comparison.revision !== revision
      ? { kind: "stale" as const }
      : geneticResult;
  const appliedResults = useStudioValue(actions.appliedResults);
  const live = strategy === "lattice" ? latticeLive : geneticLive;
  const isApplied =
    appliedRevision === revision &&
    live.kind !== "running" &&
    live.kind !== "report";
  // After Apply the results stay up, read-only, from the stash Undo restores.
  const kept = isApplied ? appliedResults : undefined;
  const latticeState =
    kept?.lattice.kind === "report" ? kept.lattice : latticeLive;
  const geneticState =
    kept?.genetic.kind === "report" ? kept.genetic : geneticLive;
  const applying = useStudioValue(actions.applying);
  const payoutWarnings = useStudioValue(actions.payoutWarnings);
  const priority = useStudioValue(actions.priority);

  const tabsId = useId();
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>("tuning");
  const [ribbonMetric, setRibbonMetric] = useState<RibbonMetric>("loss");
  const chimesEnabled = usePreference(
    (p) =>
      p.sound.enabled && p.sound.volume > 0 && p.sound.categories.optimization,
  );

  const reducedMotion = useReducedMotion();
  const isLattice = strategy === "lattice";
  const currentDraft = revision.value;
  // Candidates compare against the draft they were searched from.
  const resultsDraft = kept ? kept.source.value : currentDraft;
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

  const openEnded =
    geneticState.kind === "running"
      ? Boolean(geneticState.untilTarget)
      : geneticState.kind !== "report" && Boolean(geneticConfig.targetStop);
  const totalConfigGens = openEnded
    ? (rawGenerations.at(-1)?.generation ?? 0)
    : geneticState.kind === "running"
      ? geneticState.totalGenerations
      : geneticState.kind === "report"
        ? geneticState.comparison.report.generationsCompleted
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

  const {
    playing,
    setPlaying,
    playCursor,
    setPlayCursor,
    blend,
    setBlend,
    speed,
    handleToggleChimes,
    handlePlayToggle,
    handleCycleSpeed,
  } = useEvolutionPlayback({
    geneticState,
    timeline,
    maxAvailableGen,
    isLattice,
    reducedMotion,
    chimesEnabled,
  });

  const comparison = isLattice
    ? latticeState.kind === "report" && latticeState.comparison
    : geneticState.kind === "report" && geneticState.comparison;
  useEffect(() => {
    setInspectorMode(comparison ? "candidate" : "tuning");
  }, [comparison]);

  const {
    activeFrame,
    activeRunning,
    activeReport,
    activeGeneticReport,
    latticeExcludedBlocked,
    geneticExcludedBlocked,
    latticeExcludedNote,
    activeBlockReason,
    weightTotal,
    canStart,
    isVerifiedGenetic,
    isStale,
    isCancelled,
    activeError,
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
  } = useRunView({
    actions,
    viewer,
    savedGameId,
    tourHost,
    pending,
    scope,
    geneticScope,
    geneticConfig,
    latticeState,
    geneticState,
    isApplied,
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
  });

  const {
    handleStrategySwitch,
    handleGeneToggle,
    handleWagerCostBoundChange,
    handleModeGeneToggle,
    handlePresetPick,
    handleKnobChange,
    handleTargetStopToggle,
    handleTargetToleranceChange,
    handleConfirmRoundsChange,
  } = useScopeActions({
    actions,
    currentDraft,
    geneticScope,
    geneticConfig,
    activeRunning,
    applying,
    setInspectorMode,
  });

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

  const activePolicyKind =
    activeGeneticReport?.comparison.report.maximumReturnPolicy?.kind ??
    currentDraft.maximumReturnPolicy?.kind;

  const leaderboardBaseline =
    activeGeneticReport?.comparison.report.baseline ?? baselineMetrics;

  const report = activeGeneticReport?.comparison.report;
  const verified = isVerifiedGenetic && report;
  const openTuning = useCallback(() => {
    setInspectorMode("tuning");
    openInspector();
  }, [openInspector]);
  const blocked = Boolean(
    activeBlockReason || latticeExcludedBlocked || geneticExcludedBlocked,
  );
  const presetLabel = presetName(geneticConfig);
  const badge = useMemo(
    () =>
      headBadge({
        applied: isApplied,
        running: activeRunning,
        isLattice,
        phase: phaseInfo.label,
        verifiedRounds: verified ? verified.holdoutRounds : undefined,
        complete: Boolean(activeReport || activeGeneticReport),
        blocked,
      }),
    [
      activeGeneticReport,
      activeReport,
      activeRunning,
      blocked,
      isApplied,
      isLattice,
      phaseInfo.label,
      verified,
    ],
  );
  const running = geneticState.kind === "running" ? geneticState : undefined;
  const latticeTrials = activeReport?.comparison.report.pointsInBudget ?? 64;
  const subtitle = isApplied
    ? "Draft updated in one undoable revision · ready for Generate"
    : activeRunning
      ? isLattice
        ? `${strategyNames.lattice} · up to ${latticeTrials} deterministic trials`
        : `${strategyNames.genetic} · ${presetLabel} · Generation ${running?.generationsCompleted ?? 0}${openEnded ? "" : ` of ${running?.totalGenerations ?? geneticConfig.generations}`}`
      : verified
        ? `${verified.generationsCompleted} generations · verified on ${count(verified.holdoutRounds)} independent rounds`
        : report
          ? `${report.generationsCompleted} generations · training preview`
          : activeReport
            ? `${strategyNames.lattice} · ${latticeTrials} trials`
            : blocked
              ? !isLattice && scopePillCount === 0
                ? "Choose at least one adjustable group in Tuning"
                : "Resolve the notice below to run"
              : isLattice
                ? `${strategyNames.lattice} · up to ${latticeTrials} deterministic trials`
                : `${strategyNames.genetic} · ${presetLabel} · ${count(geneticConfig.trainingRounds)} training rounds`;
  const showResults =
    activeRunning || Boolean(activeReport || activeGeneticReport);
  const activeInspectorMode = hasSelectedCandidate ? inspectorMode : "tuning";
  const candidateTabActive = activeInspectorMode === "candidate";
  useOptimizeActions({
    openTuning,
    badge,
    draft,
    available,
    openStage,
    actions,
    startRun,
    canStart,
    canApply: canApplySelected,
    applying,
    applied: isApplied,
    candidate: hasSelectedCandidate
      ? (isLattice ? "Candidate " : "Champion ") + selectedRankCode
      : undefined,
    running: activeRunning,
    untilTarget: isUntilTargetRunning,
    stopping: geneticState.kind === "running" && Boolean(geneticState.stopping),
    isLattice,
    subtitle,
    sheetApply: sheetApply && candidateTabActive,
  });
  const jump = (generation: number) => {
    setPlaying(false);
    setPlayCursor(generation);
    setBlend(1);
  };
  return (
    <div className="studio-fit" data-tour="optimize-card">
      <span role="status" className="opt-cmd-phase sr-only">
        {phaseInfo.label}
      </span>
      {!isLattice && activePolicyKind && (
        <span className="ui-chip opt-policy-chip">
          {maximumReturnLabels[activePolicyKind]}
        </span>
      )}
      <ApplyPayoutWarningDialog
        warnings={payoutWarnings}
        applying={applying}
        onConfirm={() => void actions.apply(true)}
        onCancel={actions.dismissPayoutWarnings}
      />
      {subrow && (
        <div
          className={"opt-notice " + subrow.kind}
          role={subrow.kind === "err" ? "alert" : undefined}
        >
          <span>{subrow.text}</span>
          {isApplied && (
            <button
              className="button button-secondary"
              type="button"
              disabled={pending || applying}
              onClick={actions.undo}
            >
              Undo fit
            </button>
          )}
          {"onCta" in subrow && (
            <button
              type="button"
              className="button button-secondary"
              onClick={subrow.onCta}
            >
              {subrow.ctaLabel}
            </button>
          )}
        </div>
      )}
      {!showResults && !isApplied && (
        <PrerunPanel
          draft={currentDraft}
          isLattice={isLattice}
          scope={scope}
          geneticScope={geneticScope}
          support={support}
          config={geneticConfig}
          priority={priority.preset}
          targetRtpPct={targetRtpPct}
          targetHitPct={targetHitPct}
          adjustable={scopePillCount}
          protectedItems={protectedItems}
          latticeTrials={latticeTrials}
        />
      )}
      {activeRunning && (
        <RunBar
          progress={progressPct}
          title={
            isLattice
              ? "Testing trials"
              : `Generation ${running?.generationsCompleted ?? 0}${openEnded ? "" : ` of ${running?.totalGenerations ?? geneticConfig.generations}`}`
          }
          phase={
            isLattice
              ? "Comparing candidates"
              : phaseInfo.label === "Evolving" ||
                  phaseInfo.label === "Until target"
                ? "Evolving candidates"
                : phaseInfo.label
          }
          evalsPerSecond={evalsPerSecond}
          detail={isUntilTargetRunning ? strategyPillText : undefined}
          note={
            isLattice
              ? "Each trial is compared directly against the current draft."
              : activeTargetStop
                ? `Stops once within tolerance, confirmed on ${count(activeTargetStop.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS)} independent rounds.`
                : `Top ${geneticConfig.holdoutTopK} finalists will verify on ${count(geneticConfig.holdoutRounds)} independent rounds after generation ${running?.totalGenerations ?? geneticConfig.generations}.`
          }
        />
      )}
      {showResults && (
        <>
          <Leaderboard
            unlocked={scopePillCount}
            targetRtpPct={targetRtpPct}
            targetHitPct={targetHitPct}
            actions={actions}
            openInspector={openInspector}
            setInspectorMode={setInspectorMode}
            kpi={kpi}
            isLattice={isLattice}
            activeReport={activeReport}
            activeGeneticReport={activeGeneticReport}
            activeFrame={activeFrame}
            geneticConfig={geneticConfig}
            activePresetLabel={activePresetLabel}
            isVerifiedGenetic={isVerifiedGenetic}
            selectedGeneticRow={selectedGeneticRow}
            leaderboardBaseline={leaderboardBaseline}
            latticeBaselineLoss={latticeBaselineLoss}
            geneticBaselineLoss={geneticBaselineLoss}
          >
            <div className="opt-evo-row">
              <RibbonPanel
                isLattice={isLattice}
                metric={ribbonMetric}
                onMetric={setRibbonMetric}
                timeline={timeline}
                activeFrame={activeFrame}
                playCursor={playCursor}
                openEnded={openEnded}
                maxScrubGen={maxAvailableGen}
                onScrub={jump}
                playing={playing}
                onPlay={handlePlayToggle}
                speedLabel={formatSpeedLabel(speed)}
                onCycleSpeed={handleCycleSpeed}
                chimes={chimesEnabled}
                onToggleChimes={handleToggleChimes}
                targetRtpPct={targetRtpPct}
                targetHitPct={targetHitPct}
                latticeReport={activeReport?.comparison.report}
                latticeRanking={activeReport?.ranking}
                latticeBaselineLoss={latticeBaselineLoss}
              />
              <SwarmPanel
                isLattice={isLattice}
                timeline={timeline}
                activeFrame={activeFrame}
                blend={blend}
                reducedMotion={reducedMotion}
                targetRtpPct={targetRtpPct}
                targetHitPct={targetHitPct}
                champion={
                  playCursor === maxAvailableGen
                    ? activeGeneticReport?.ranking[0]?.candidate
                    : undefined
                }
                totalRejections={totalRejections}
                latticeReport={activeReport?.comparison.report}
                latticeRanking={activeReport?.ranking}
                reachableCeilingHitPct={reachableCeilingHitPct}
                targetStop={activeTargetStop}
              />
            </div>
          </Leaderboard>
          {!isLattice && (
            <GenomePanel
              draft={resultsDraft}
              scope={geneticScope}
              edits={displayedGenomeEdits}
              flashedGenes={activeFrame?.flashedGenes}
              isLattice={isLattice}
              protectedCount={protectedItems.length}
            />
          )}
        </>
      )}

      {/* 4. Active Right Rail Inspector (<StageInspector> Tuning | Candidate) */}
      <StageInspector title={inspectorTitle} width="default">
        <div className="opt-rail">
          <InspectorTabs
            ariaLabel="Inspector views"
            tabsId={tabsId}
            value={activeInspectorMode}
            onChange={setInspectorMode}
            options={[
              {
                value: "candidate",
                label: "Candidate",
                disabled: !hasSelectedCandidate,
              },
              { value: "tuning", label: "Tuning" },
            ]}
          />
          <SegmentedPanel
            tabsId={tabsId}
            name="tuning"
            active={!candidateTabActive}
          >
            {" "}
            <div className="opt-rail-body">
              <SettingsRail
                actions={actions}
                currentDraft={currentDraft}
                isLattice={isLattice}
                scope={scope}
                geneticScope={geneticScope}
                support={support}
                exactPayouts={exactPayouts}
                scopePillCount={scopePillCount}
                activeRunning={activeRunning}
                applying={applying}
                handleStrategySwitch={handleStrategySwitch}
                handleGeneToggle={handleGeneToggle}
                handleWagerCostBoundChange={handleWagerCostBoundChange}
                handleModeGeneToggle={handleModeGeneToggle}
              />

              <RunRail
                actions={actions}
                currentDraft={currentDraft}
                isLattice={isLattice}
                geneticScope={geneticScope}
                geneticConfig={geneticConfig}
                priority={priority}
                targets={targets}
                targetRtpPct={targetRtpPct}
                weightTotal={weightTotal}
                protectedItems={protectedItems}
                activeRunning={activeRunning}
                applying={applying}
                canStart={canStart}
                startRun={startRun}
                handlePresetPick={handlePresetPick}
                handleTargetStopToggle={handleTargetStopToggle}
                handleTargetToleranceChange={handleTargetToleranceChange}
                handleKnobChange={handleKnobChange}
                handleConfirmRoundsChange={handleConfirmRoundsChange}
              />
            </div>
          </SegmentedPanel>
          <SegmentedPanel
            tabsId={tabsId}
            name="candidate"
            active={candidateTabActive}
          >
            {" "}
            <div className="opt-rail-body">
              {phone && candidateTabActive && !isApplied && (
                <button
                  type="button"
                  ref={mountApply}
                  className="button button-primary"
                  data-tour="optimize-apply"
                  disabled={!canApplySelected}
                  onClick={() => void actions.apply()}
                >
                  Apply {isLattice ? "Candidate" : "Champion"}{" "}
                  {selectedRankCode}
                </button>
              )}
              {isLattice && selectedLatticeRow && activeReport ? (
                <LatticeCandidateInspector
                  draft={resultsDraft}
                  rankLabel={selectedRankCode}
                  reportState={activeReport}
                  selectedRow={selectedLatticeRow}
                  weights={priority.weights}
                  onBack={() => setInspectorMode("tuning")}
                />
              ) : (
                selectedGeneticRow &&
                activeGeneticReport && (
                  <GeneticCandidateInspector
                    draft={resultsDraft}
                    rankLabel={selectedRankCode}
                    reportState={activeGeneticReport}
                    selectedRow={selectedGeneticRow}
                    weights={priority.weights}
                    unlocked={scopePillCount}
                    presetLabel={presetLabel}
                    onBack={() => setInspectorMode("tuning")}
                  />
                )
              )}
            </div>
          </SegmentedPanel>
        </div>
      </StageInspector>
    </div>
  );
}

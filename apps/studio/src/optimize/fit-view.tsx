import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useReducedMotion } from "../preferences/motion";
import { usePreference } from "../preferences/store";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { multiplier } from "../model/live-mix-display";
import { emitTourEvent, useTourHost } from "../stage-kit/signals";
import { useStudioValue } from "../model/draft";
import {
  buildEvolutionTimeline,
  formatSpeedLabel,
  metricsToHitPct,
  metricsToRtpPct,
} from "./evolution-timeline";
import { featureIndependentWeights, modeLabel } from "../model/mode-overrides";
import {
  fitEditCount,
  fitGoals,
  fitPresets,
  geneticCandidateMetrics,
  priorityLossBar,
} from "../fit/fit-ranking";
import type { FitPreset } from "../fit/fit-ranking";
import { useKpiPercents } from "./fit-kpi";
import { fitSession } from "../fit/fit-session";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
  DEFAULT_UNTIL_TARGET_MAX_SECONDS,
  defaultWagerCostBounds,
  fitArrangementHelp,
  fitCountScope,
  fitTargets,
  geneticGeneSupport,
  plannedExactPayouts,
  scopeCanChangeHitRate,
} from "../fit/fit-settings";
import type { GeneticScope } from "../fit/fit-settings";
import { useStudioViewer } from "../studio/host";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import { formatWagerMultiple } from "../model/wager-modes";
import {
  GeneticCandidateInspector,
  LatticeCandidateInspector,
} from "./fit-view/candidate-inspector";
import { GenomePanel } from "./fit-view/genome-panel";
import { emptyGeneticEdits, buildGenomeTiles } from "./fit-view/genome-tiles";
import { LatticeScopeControls } from "./fit-view/lattice-scope";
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
import type { RibbonMetric, InspectorMode } from "./fit-view/policy";
import { RibbonPanel } from "./fit-view/ribbon-panel";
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
  const chimesEnabled = usePreference(
    (p) =>
      p.sound.enabled && p.sound.volume > 0 && p.sound.categories.optimization,
  );

  const reducedMotion = useReducedMotion();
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
    strategyPillClass,
    evalsPerSecond,
    inspectorTitle,
    activePresetLabel,
  } = useRunView({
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
              ) : isUntilTargetRunning && geneticState.kind === "running" ? (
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

            {isUntilTargetRunning && geneticState.kind === "running" && (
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

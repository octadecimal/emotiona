import { maximumReturnLabels } from "../../round-contract/maximum-return";
import type { MaximumReturnKind } from "../../round-contract/maximum-return";
import { formatSpeedLabel } from "../evolution-timeline";
import type { EvolutionSpeed } from "../evolution-timeline";
import type { GeneticState } from "../../fit/fit-session";
import type {
  FitScope,
  GeneticConfigInput,
  GeneticScope,
} from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import type { EditorProps } from "../../model/registry";
import { scopeSummaryLabel, latticeScopeSummary } from "./policy";
import type {
  FitSession,
  FitSessionValue,
  LatticeReportState,
  GeneticReportState,
  InspectorMode,
} from "./policy";

interface CommandSubrow {
  readonly kind: "err" | "warn" | "ok";
  readonly text: string;
  readonly right?: string | undefined;
  readonly ctaLabel?: string | undefined;
  readonly onCta?: (() => void) | undefined;
}

export function CommandStrip({
  actions,
  openStage,
  openInspector,
  setInspectorMode,
  isLattice,
  latticeState,
  geneticState,
  activeReport,
  activeGeneticReport,
  phaseInfo,
  strategyPillClass,
  strategyPillText,
  activePolicyKind,
  evalsPerSecond,
  progressPct,
  subrow,
  activeRunning,
  isUntilTargetRunning,
  isVerifiedGenetic,
  isApplied,
  isStale,
  applying,
  pending,
  canStart,
  canApplySelected,
  showGenerateCta,
  selectedRankCode,
  startRun,
  playing,
  setPlaying,
  playCursor,
  setPlayCursor,
  setBlend,
  speed,
  maxAvailableGen,
  totalConfigGens,
  chimesEnabled,
  handlePlayToggle,
  handleCycleSpeed,
  handleToggleChimes,
}: {
  actions: FitSession;
  openStage: EditorProps<LinesDraft>["openStage"];
  openInspector: () => void;
  setInspectorMode: (mode: InspectorMode) => void;
  isLattice: boolean;
  latticeState: FitSessionValue<"state">;
  geneticState: GeneticState;
  activeReport: LatticeReportState | undefined;
  activeGeneticReport: GeneticReportState | undefined;
  phaseInfo: { label: string; beacon: string };
  strategyPillClass: string;
  strategyPillText: string;
  activePolicyKind: MaximumReturnKind | undefined;
  evalsPerSecond: number | undefined;
  progressPct: number;
  subrow: CommandSubrow | null;
  activeRunning: boolean;
  isUntilTargetRunning: boolean;
  isVerifiedGenetic: boolean;
  isApplied: boolean;
  isStale: boolean;
  applying: boolean;
  pending: boolean;
  canStart: boolean;
  canApplySelected: boolean;
  showGenerateCta: boolean;
  selectedRankCode: string;
  startRun: () => void;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  playCursor: number;
  setPlayCursor: (generation: number) => void;
  setBlend: (blend: number) => void;
  speed: EvolutionSpeed;
  maxAvailableGen: number;
  totalConfigGens: number;
  chimesEnabled: boolean;
  handlePlayToggle: () => void;
  handleCycleSpeed: () => void;
  handleToggleChimes: () => void;
}) {
  return (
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
          (geneticState.kind === "running" && geneticState.phase === "holdout")
            ? " holdout"
            : ""
        }`}
        aria-hidden="true"
      >
        <i style={{ width: `${progressPct.toFixed(1)}%` }} />
      </div>
    </section>
  );
}

export function PhoneLaunchBar({
  isIdle,
  isLattice,
  currentDraft,
  scope,
  geneticScope,
  geneticConfig,
  canStart,
  startRun,
  setInspectorMode,
  openInspector,
}: {
  isIdle: boolean;
  isLattice: boolean;
  currentDraft: LinesDraft;
  scope: FitScope;
  geneticScope: GeneticScope;
  geneticConfig: GeneticConfigInput;
  canStart: boolean;
  startRun: () => void;
  setInspectorMode: (mode: InspectorMode) => void;
  openInspector: () => void;
}) {
  return (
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
  );
}

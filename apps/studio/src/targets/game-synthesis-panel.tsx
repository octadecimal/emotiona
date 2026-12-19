import { useId, useMemo, useState } from "react";
import { useStudioValue } from "../studio-preview/draft";
import type { StudioDraft } from "../studio-preview/draft";
import { fitSession } from "../studio-preview/fit-session";
import { geneticPresets } from "../studio-preview/fit-settings";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { PlaytestLaunchOptions, Stage } from "../studio-preview/registry";
import { synthesizeMatchingGame } from "./game-synthesizer";
import type { SynthesisProposal } from "./game-synthesizer";

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(2)}%`;
}

function formatSigma(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)}×`;
}

export function GameSynthesisPanel({
  draft,
  pending,
  available,
  openStage,
  openPlaytest,
}: {
  draft: StudioDraft<LinesDraft>;
  pending: boolean;
  available: readonly Stage[];
  openStage: (stage: Stage) => void;
  openPlaytest?: ((options?: PlaytestLaunchOptions) => void) | undefined;
}) {
  const revision = useStudioValue(draft.revision);
  const history = useStudioValue(draft.history);
  const headingId = useId();

  const session = useMemo(() => fitSession(draft), [draft]);
  const fitState = useStudioValue(session.state);
  const geneticState = useStudioValue(session.geneticState);
  const fitApplying = useStudioValue(session.applying);
  const optimizeBusy =
    fitApplying ||
    fitState.kind === "running" ||
    geneticState.kind === "running";

  const [prevRevision, setPrevRevision] = useState(revision);
  const [activeProposal, setActiveProposal] =
    useState<SynthesisProposal | null>(null);
  const [appliedRevision, setAppliedRevision] = useState<
    typeof revision | null
  >(null);

  if (prevRevision !== revision) {
    setPrevRevision(revision);
    setActiveProposal(null);
    if (appliedRevision !== revision) {
      setAppliedRevision(null);
    }
  }

  const showAppliedBanner =
    appliedRevision !== null && appliedRevision === revision;
  const canUndo = history.position > 0;
  const canOptimize = available.includes("optimize");

  function handleSynthesize() {
    if (pending) return;
    const proposal = synthesizeMatchingGame(revision.value);
    setAppliedRevision(null);
    setActiveProposal(proposal);
  }

  function handleApply() {
    if (pending || !activeProposal || !activeProposal.changed) return;
    draft.edit("Synthesize matching game", () => activeProposal.candidate);
    setActiveProposal(null);
    setAppliedRevision(draft.revision.get());
  }

  function handleDismiss() {
    setActiveProposal(null);
  }

  function handleOptimizeToTarget() {
    if (pending || !canOptimize) return;
    const busy =
      session.applying.get() ||
      session.state.get().kind === "running" ||
      session.geneticState.get().kind === "running";
    if (!busy) {
      session.setStrategy("genetic");
      session.setGeneticConfig(geneticPresets["until-target"], {
        customTargetStop: false,
      });
    }
    openStage("optimize");
  }

  function handlePlaytestGame() {
    if (pending || !openPlaytest) return;
    openPlaytest({ fromStage: "targets", source: "natural-draft" });
  }

  const paytableCount = activeProposal?.paytableDiffs.length ?? 0;
  const reelCount = activeProposal?.reelDiffs.length ?? 0;

  return (
    <section
      className="studio-preview-card studio-synth-card"
      aria-labelledby={headingId}
    >
      <div className="studio-synth-head">
        <div>
          <h2 id={headingId}>Math-first game synthesis</h2>
          <p className="studio-synth-subtitle">
            Preview a calibrated paytable and reel configuration for this target
            mix before applying.
          </p>
        </div>
        <div className="studio-preview-actions studio-synth-actions">
          <button
            type="button"
            className="studio-preview-primary"
            disabled={pending}
            onClick={handleSynthesize}
          >
            Synthesize matching game
          </button>
          {canOptimize && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={pending}
              onClick={handleOptimizeToTarget}
            >
              Optimize to target
            </button>
          )}
          {openPlaytest && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={pending}
              onClick={handlePlaytestGame}
            >
              Playtest game
            </button>
          )}
        </div>
      </div>

      {pending && (
        <p className="studio-synth-hint">
          Resolve or restore pending inspector edits before synthesizing or
          switching stages.
        </p>
      )}

      {optimizeBusy && canOptimize && (
        <p className="studio-synth-hint">
          An Optimize job is already active. Optimize to target opens the active
          run without overwriting its settings.
        </p>
      )}

      {showAppliedBanner && (
        <div className="studio-mix-feedback studio-synth-applied" role="status">
          <span>Synthesized game applied in one undoable step.</span>
          {canUndo && (
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Undo synthesized game"
              disabled={pending}
              onClick={() => {
                setAppliedRevision(null);
                draft.undo();
              }}
            >
              <span aria-hidden="true">↶ </span>Undo
            </button>
          )}
        </div>
      )}

      {activeProposal && (
        <div className="studio-synth-preview" aria-label="Synthesis preview">
          <div className="studio-synth-preview-head">
            <h3>Synthesis preview</h3>
            <span className="studio-synth-estimate-tag">
              {activeProposal.estimateKind === "base-lines-estimate"
                ? "Base-lines estimate"
                : activeProposal.afterMetrics.evaluationMode === "exact"
                  ? `Exact base-lines (${activeProposal.afterMetrics.sampleCount.toLocaleString()} states)`
                  : `Base-lines (${activeProposal.afterMetrics.sampleCount.toLocaleString()} spins)`}
            </span>
          </div>

          {activeProposal.estimateKind === "base-lines-estimate" && (
            <p className="studio-synth-disclosure">
              Base-lines estimate only: single-spin base-line math does not
              model multi-spin features or non-classic rules. Use Optimize to
              target for full composed evaluation.
            </p>
          )}

          <div className="studio-synth-table-wrap">
            <table
              className="studio-synth-table"
              aria-label="Synthesis metrics comparison"
            >
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                  <th scope="col">Target</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Natural RTP</th>
                  <td>{formatPercent(activeProposal.beforeMetrics.rtp)}</td>
                  <td>{formatPercent(activeProposal.afterMetrics.rtp)}</td>
                  <td>{formatPercent(activeProposal.targetMetrics.rtp)}</td>
                </tr>
                <tr>
                  <th scope="row">Hit rate</th>
                  <td>{formatPercent(activeProposal.beforeMetrics.hitRate)}</td>
                  <td>{formatPercent(activeProposal.afterMetrics.hitRate)}</td>
                  <td>{formatPercent(activeProposal.targetMetrics.hitRate)}</td>
                </tr>
                <tr>
                  <th scope="row">Volatility σ</th>
                  <td>{formatSigma(activeProposal.beforeMetrics.sigma)}</td>
                  <td>{formatSigma(activeProposal.afterMetrics.sigma)}</td>
                  <td>{formatSigma(activeProposal.targetMetrics.sigma)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {activeProposal.warnings.length > 0 && (
            <div className="studio-mix-feedback bad studio-synth-warnings">
              <ul>
                {activeProposal.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          {activeProposal.preservedConstraints.length > 0 && (
            <div className="studio-synth-constraints">
              <span className="studio-synth-section-label">
                Preserved constraints
              </span>
              <ul>
                {activeProposal.preservedConstraints.map((constraint) => (
                  <li key={constraint}>{constraint}</li>
                ))}
              </ul>
            </div>
          )}

          <details className="studio-synth-details">
            <summary>
              Parameter changes ({paytableCount} paytable · {reelCount}{" "}
              {activeProposal.reelDiffs[0]?.kind === "independent"
                ? "weights"
                : "reels"}
              )
            </summary>
            {!activeProposal.changed ? (
              <p className="studio-synth-empty">
                No parameter changes proposed for the current constraints.
              </p>
            ) : (
              <div className="studio-synth-diffs">
                {activeProposal.paytableDiffs.length > 0 && (
                  <div>
                    <span className="studio-synth-section-label">Paytable</span>
                    <ul>
                      {activeProposal.paytableDiffs.map((diff) => (
                        <li key={`${diff.symbolId}:${diff.count}`}>
                          <span>
                            {diff.symbolName} ×{diff.count}
                          </span>
                          <strong>
                            {diff.before}× → {diff.after}×
                          </strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {activeProposal.reelDiffs.length > 0 && (
                  <div>
                    <span className="studio-synth-section-label">
                      {activeProposal.reelDiffs[0]?.kind === "independent"
                        ? "Cell weights"
                        : "Reel strips"}
                    </span>
                    <ul>
                      {activeProposal.reelDiffs.map((diff) =>
                        diff.kind === "independent" ? (
                          <li key={diff.symbolId}>
                            <span>{diff.symbolName}</span>
                            <strong>
                              {diff.before} → {diff.after}
                            </strong>
                          </li>
                        ) : (
                          <li key={diff.reel}>
                            <span>
                              Reel {diff.reel + 1} ({diff.changedStops}/
                              {diff.length} stops)
                            </span>
                            <strong>
                              {diff.symbolCounts.length > 0
                                ? diff.symbolCounts
                                    .map(
                                      (sc) =>
                                        `${sc.symbolName} ${sc.before}→${sc.after}`,
                                    )
                                    .join(", ")
                                : "Order updated"}
                            </strong>
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </details>

          <div className="studio-preview-actions studio-synth-preview-actions">
            <button
              type="button"
              className="studio-preview-primary"
              disabled={pending || !activeProposal.changed}
              onClick={handleApply}
            >
              Apply synthesized game
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              onClick={handleDismiss}
            >
              Dismiss preview
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

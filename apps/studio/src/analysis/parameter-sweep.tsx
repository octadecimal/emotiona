import { useEffect, useRef, useState } from "react";
import {
  generationMessage,
  newGenerationId,
  requireGenerationOwner,
} from "../generation/client";
import { useGenerationSelection } from "../generation/selection";
import { resolveLines } from "../round-contract/resolution";
import { useStudioValue, type StudioDraft } from "../studio-preview/draft";
import { useStudioSavedGameId } from "../studio-preview/host";
import { useStageInspector } from "../studio-preview/inspector-slot";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { SymbolGlyph } from "../studio-preview/symbol-glyph";
import { CheckpointLinePlot } from "./sampling-view";
import {
  adoptSweepPoint,
  hasAppliedRoundTargets,
  prepareSweep,
  runSweep,
  sweepBudgets,
  sweepParameters,
  type PreparedSweep,
} from "./sweep";
import { runSweepPoint, type PointResult } from "./sweep-jobs";

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });

function pointLabel(index: number, count: number, centerIndex: number): string {
  if (index === centerIndex) return "Center";
  if (index === 0) return "Lower";
  if (index === count - 1) return "Upper";
  return `Point ${index + 1}`;
}

function pointValueLabel(point: Pick<PointResult, "value" | "valueLabel">) {
  return point.valueLabel ?? `${point.value}×`;
}

type SweepMetric = "naturalRtp" | "assignedRtp" | "coverage";

function percent(value: number | undefined) {
  return value === undefined ? "—" : `${decimal.format(value)}%`;
}

function signedPoints(delta: number | undefined) {
  if (delta === undefined) return "—";
  const formatted = decimal.format(Math.abs(delta));
  if (delta > 0) return `+${formatted} pp`;
  if (delta < 0) return `−${formatted} pp`;
  return "+0 pp";
}

function pointMetricValue(
  point: PointResult,
  metric: SweepMetric,
): number | undefined {
  switch (metric) {
    case "naturalRtp":
      return point.naturalRtp;
    case "assignedRtp":
      return point.assignedRtp;
    case "coverage":
      return point.coverage;
  }
}

export type ParameterSweepInspectorState = {
  readonly parameterLabel: string | null;
  readonly symbolId: string | null;
  readonly currentAmount: string | null;
  readonly increment: string | null;
  readonly budget: number;
  readonly rows: readonly PointResult[];
  readonly centerIndex: number;
  readonly inspectedIndex: number;
  readonly metric: SweepMetric;
};

export function ParameterSweepInspector({
  state,
  draft,
  onOpenCompare,
}: {
  state: ParameterSweepInspectorState | null;
  draft: LinesDraft | undefined;
  onOpenCompare: () => void;
}) {
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Parameter Sweep</h2>
        <p>
          Choose an unlocked paytable award and run a sweep to inspect how
          natural and assigned RTP respond across values.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onOpenCompare}
        >
          Back to comparison
        </button>
      </div>
    );
  }
  const symbol = state.symbolId
    ? draft?.symbols.find((item) => item.id === state.symbolId)
    : undefined;
  const inspected = state.rows[state.inspectedIndex];
  const center = state.rows[state.centerIndex];

  if (!inspected) {
    return (
      <div className="analysis-inspector-body">
        <div className="analysis-key">
          {symbol && (
            <span className="analysis-symbol-icon analysis-symbol-icon-lg">
              <SymbolGlyph symbol={symbol} />
            </span>
          )}
          <h2>{state.parameterLabel ?? "Sweep configuration"}</h2>
        </div>
        <p>Preview and start the sweep to inspect each point.</p>
        <div className="analysis-kv-list">
          {state.currentAmount && (
            <div className="analysis-kv-row">
              <span>Current award</span>
              <strong>{state.currentAmount}×</strong>
            </div>
          )}
          {state.increment && (
            <div className="analysis-kv-row">
              <span>Increment</span>
              <strong>{state.increment}×</strong>
            </div>
          )}
          <div className="analysis-kv-row">
            <span>Seeds per point</span>
            <strong>{state.budget.toLocaleString()}</strong>
          </div>
        </div>
        <p className="analysis-hint">
          Exploration only. The saved game and targets stay unchanged until you
          adopt a point.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onOpenCompare}
        >
          Back to comparison
        </button>
      </div>
    );
  }

  const label = pointLabel(
    state.inspectedIndex,
    state.rows.length,
    state.centerIndex,
  );
  const rtpChange =
    inspected.naturalRtp !== undefined && center?.naturalRtp !== undefined
      ? inspected.naturalRtp - center.naturalRtp
      : undefined;

  return (
    <div className="analysis-inspector-body">
      <div className="analysis-key">
        {symbol && (
          <span className="analysis-symbol-icon analysis-symbol-icon-lg">
            <SymbolGlyph symbol={symbol} />
          </span>
        )}
        <h2>{pointValueLabel(inspected)}</h2>
      </div>
      <p>
        {label}
        {center ? ` · Relative to ${pointValueLabel(center)}` : ""}
      </p>
      <div className="analysis-kv-list">
        <div className="analysis-kv-row">
          <span>Natural RTP</span>
          <strong>{percent(inspected.naturalRtp)}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>RTP change</span>
          <strong>{signedPoints(rtpChange)}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Final assigned RTP</span>
          <strong>{percent(inspected.assignedRtp)}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Represented probability</span>
          <strong>{percent(inspected.coverage)}</strong>
        </div>
        <div className="analysis-kv-row">
          <span>Status</span>
          <strong>
            {inspected.status === "ready" ? "Not started" : inspected.status}
          </strong>
        </div>
      </div>
      <p className="analysis-hint">
        Exploration only. The saved game and targets stay unchanged.
      </p>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onOpenCompare}
      >
        Back to comparison
      </button>
    </div>
  );
}

function Point({
  point,
  label,
  selected,
  onSelect,
  adopt,
}: {
  point: PointResult;
  label: string;
  selected?: boolean;
  onSelect?: () => void;
  adopt?: () => void;
}) {
  return (
    <li className={selected ? "experiment-point-active" : undefined}>
      <div className="analysis-kv-row">
        <h3>
          {label} · {pointValueLabel(point)}
        </h3>
        {onSelect && (
          <button
            type="button"
            className={
              selected
                ? "studio-preview-soft analysis-small-btn"
                : "studio-preview-outline analysis-small-btn"
            }
            aria-pressed={selected}
            onClick={onSelect}
          >
            {selected ? "Inspecting" : "Inspect"}
          </button>
        )}
      </div>
      <p role="status">
        {point.status === "ready" ? "Not started" : point.status}
        {point.cursor !== undefined && ` · ${point.cursor} seeds searched`}
      </p>
      {point.issue && <p>{point.issue}</p>}
      {point.resultDigest && (
        <dl>
          <dt>Natural RTP</dt>
          <dd>{percent(point.naturalRtp)}</dd>
          <dt>Final assigned RTP</dt>
          <dd>{percent(point.assignedRtp)}</dd>
          <dt>Represented probability</dt>
          <dd>{percent(point.coverage)}</dd>
        </dl>
      )}
      {point.id && (
        <details>
          <summary>Point provenance</summary>
          <dl>
            <dt>Run ID</dt>
            <dd>
              <code>{point.id}</code>
            </dd>
            {point.math && (
              <>
                <dt>Math snapshot</dt>
                <dd>
                  <code>{point.math}</code>
                </dd>
              </>
            )}
            {point.inputDigest && (
              <>
                <dt>Input digest</dt>
                <dd>
                  <code>{point.inputDigest}</code>
                </dd>
              </>
            )}
            {point.resultDigest && (
              <>
                <dt>Result digest</dt>
                <dd>
                  <code>{point.resultDigest}</code>
                </dd>
              </>
            )}
          </dl>
        </details>
      )}
      {adopt && (
        <button
          type="button"
          className="studio-preview-outline"
          onClick={adopt}
        >
          Adopt {pointValueLabel(point)}
        </button>
      )}
    </li>
  );
}

type Study = { id: string; sweep: PreparedSweep; label: string };

export function ParameterSweep({
  draft,
  owner,
  onInspectorStateChange,
}: {
  draft: StudioDraft<LinesDraft>;
  owner: string;
  onInspectorStateChange?: (state: ParameterSweepInspectorState) => void;
}) {
  const { openInspector } = useStageInspector();
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  const revision = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const [target, setTarget] = useState("");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [budget, setBudget] = useState(64);
  const [approvedRevision, setApprovedRevision] = useState<typeof revision>();
  const [preview, setPreview] = useState<PreparedSweep>();
  const [study, setStudy] = useState<Study>();
  const [rows, setRows] = useState<readonly PointResult[]>([]);
  const [inspectedIndex, setInspectedIndex] = useState(0);
  const [metric, setMetric] = useState<SweepMetric>("naturalRtp");
  const [repeat, setRepeat] = useState<PointResult>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => draft.revision.subscribe(() => setApprovedRevision(undefined)),
    [draft],
  );

  const parameters = sweepParameters(revision.value).filter(
    (param) => param.kind === "paytable-award",
  );
  const selected = parameters.find(({ key }) => key === target);
  const centerIndex = study?.sweep.centerIndex ?? 0;
  const center = study ? rows[centerIndex] : undefined;
  const needsPayoutConsent = hasAppliedRoundTargets(revision.value);
  const payoutApproved = approvedRevision === revision;

  const hasNaturalMetric = rows.some((row) => row.naturalRtp !== undefined);
  const effectiveMetric: SweepMetric =
    metric === "naturalRtp" && !hasNaturalMetric ? "assignedRtp" : metric;
  const clampedInspected = Math.max(
    0,
    Math.min(inspectedIndex, Math.max(0, rows.length - 1)),
  );

  useEffect(() => {
    onInspectorStateChange?.({
      parameterLabel: study?.label ?? selected?.label ?? null,
      symbolId: study?.sweep.parameter.symbolId ?? selected?.symbolId ?? null,
      currentAmount: selected?.amount ?? null,
      increment: selected?.increment ?? null,
      budget,
      rows,
      centerIndex,
      inspectedIndex: clampedInspected,
      metric: effectiveMetric,
    });
  }, [
    onInspectorStateChange,
    study,
    selected,
    budget,
    rows,
    centerIndex,
    clampedInspected,
    effectiveMetric,
  ]);

  function invalidate() {
    setPreview(undefined);
    setIssue("");
  }

  async function execute(nextStudy: Study, reproduce = false) {
    if (active.current) return;
    if (
      !reproduce &&
      (draft.pending.get() || draft.revision.get() !== nextStudy.sweep.source)
    ) {
      setIssue("The draft changed. Preview a new sweep.");
      return;
    }
    if (
      nextStudy.sweep.payoutOnly &&
      (approvedRevision !== nextStudy.sweep.source ||
        draft.revision.get() !== nextStudy.sweep.source)
    ) {
      setIssue(
        "Preview a payout-only sweep with consent for the current draft.",
      );
      return;
    }
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    setBusy(true);
    setIssue("");
    setNotice("");
    const { sweep, id: studyId } = nextStudy;
    const centerPoint = sweep.points[sweep.centerIndex];
    if (!reproduce) {
      setStudy(nextStudy);
      setRows(
        sweep.points.map(({ value, valueLabel }) => ({
          value,
          valueLabel,
          status: "ready",
        })),
      );
      setInspectedIndex(sweep.centerIndex);
      setRepeat(undefined);
    }
    function publish(index: number, result: PointResult) {
      if (reproduce) setRepeat(result);
      else
        setRows((previous) =>
          previous.map((row, i) => (i === index ? result : row)),
        );
    }
    try {
      if (!centerPoint) throw new Error("The sweep is missing its center.");
      const { mathHash } = await resolveLines(centerPoint.authoring);
      await requireGenerationOwner(owner, signal);
      const run = async (
        point: PreparedSweep["points"][number],
        index: number,
      ) => {
        try {
          const result = await runSweepPoint({
            owner,
            sweep,
            point,
            index,
            studyId,
            sourceMathHash: mathHash,
            ...(savedGameId !== undefined ? { gameId: savedGameId } : {}),
            signal,
            publish: (result) => publish(index, result),
          });
          publish(index, result);
          const { id, inputDigest, resultDigest } = result;
          if (id && inputDigest && resultDigest)
            selection?.remember({ id, inputDigest, resultDigest });
          return result;
        } catch (error) {
          // Keep the last known job ID and cursor visible if status is unavailable.
          const failed = (row: PointResult): PointResult => ({
            ...row,
            status: "unconfirmed",
            issue: generationMessage(error),
          });
          if (reproduce)
            setRepeat((row) =>
              failed(
                row ?? {
                  value: point.value,
                  valueLabel: point.valueLabel,
                  status: "ready",
                },
              ),
            );
          else
            setRows((previous) =>
              previous.map((row, i) => (i === index ? failed(row) : row)),
            );
          throw error;
        }
      };
      if (reproduce) {
        if (signal.aborted) return;
        const replay = await run(centerPoint, sweep.centerIndex);
        if (!signal.aborted)
          setNotice(
            replay.inputDigest === center?.inputDigest &&
              replay.resultDigest === center?.resultDigest &&
              Boolean(replay.resultDigest)
              ? "Center reproduced. Both artifact digests match."
              : "Center reproduction did not match both artifact digests.",
          );
      } else {
        await runSweep(sweep.points, signal, run);
        setNotice(
          signal.aborted
            ? "Sweep cancelled. Started jobs remain in run history."
            : "Sweep finished.",
        );
      }
    } catch (error) {
      if (signal.aborted)
        setNotice("Sweep stopped. Check run history for any submitted point.");
      else setIssue(generationMessage(error));
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  function adopt(point: PointResult, index: number) {
    if (!study || busy || !point.resultDigest) return;
    setIssue("");
    try {
      adoptSweepPoint(draft, study.sweep, index, point.status);
      setNotice(
        `Adopted ${pointValueLabel(point)}. Use Undo to restore the draft.`,
      );
    } catch (error) {
      setIssue(generationMessage(error));
    }
  }

  const plottedPoints = rows
    .map((point, index) => ({
      index,
      point,
      value: pointMetricValue(point, effectiveMetric),
    }))
    .filter(
      (entry): entry is { index: number; point: PointResult; value: number } =>
        entry.value !== undefined,
    );
  const referenceValue = center
    ? (pointMetricValue(center, effectiveMetric) ?? null)
    : null;
  const plottedCursor = Math.max(
    0,
    plottedPoints.findIndex((entry) => entry.index === clampedInspected),
  );
  const inspectedPoint = rows[clampedInspected];
  const metricLabel =
    effectiveMetric === "naturalRtp"
      ? "Natural RTP"
      : effectiveMetric === "assignedRtp"
        ? "Assigned RTP"
        : "Coverage";

  return (
    <section className="experiment-stack" aria-label="Parameter Sweep">
      <div className="analysis-header">
        <h2 className="analysis-header-title">Parameter Sweep</h2>
        {selected && (
          <span className="analysis-run-tag">
            {selected.label} · {selected.amount}×
          </span>
        )}
      </div>
      <div
        className="studio-preview-card experiment-card"
        data-tour="analyze-parameter-sweep"
      >
        <p>
          Test one paytable award at a lower value, its current value and an
          upper value. Each job uses its own snapshot and the same target plan
          and seed stream.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || pending || busy) return;
            setIssue("");
            try {
              setPreview(
                prepareSweep(
                  revision,
                  selected,
                  lower,
                  upper,
                  3,
                  budget,
                  approvedRevision,
                ),
              );
            } catch (error) {
              setPreview(undefined);
              setIssue(generationMessage(error));
            }
          }}
        >
          <fieldset disabled={busy}>
            <legend>Sweep settings</legend>
            <div className="experiment-form">
              <label>
                Award
                <select
                  value={target}
                  onChange={(event) => {
                    setTarget(event.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Choose an unlocked award</option>
                  {parameters.map(({ key, label }) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Lower award (× wager)
                <input
                  inputMode="decimal"
                  maxLength={21}
                  required
                  value={lower}
                  onChange={(event) => {
                    setLower(event.target.value);
                    invalidate();
                  }}
                />
              </label>
              <label>
                Upper award (× wager)
                <input
                  inputMode="decimal"
                  maxLength={21}
                  required
                  value={upper}
                  onChange={(event) => {
                    setUpper(event.target.value);
                    invalidate();
                  }}
                />
              </label>
              <label>
                Seeds per point
                <select
                  value={budget}
                  onChange={(event) => {
                    setBudget(Number(event.target.value));
                    invalidate();
                  }}
                >
                  {sweepBudgets.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {selected && (
              <p className="analysis-hint">
                Current award {selected.amount}× · increment{" "}
                {selected.increment}×
                {selected.min &&
                  selected.max &&
                  ` · fit bounds ${selected.min}× to ${selected.max}×`}
              </p>
            )}
            {needsPayoutConsent && (
              <div className="experiment-consent">
                <p>
                  Complete-round targets are applied. The sweep evaluates payout
                  targets only.
                </p>
                <label className="experiment-checkbox">
                  <input
                    type="checkbox"
                    checked={payoutApproved}
                    onChange={(event) => {
                      setApprovedRevision(
                        event.currentTarget.checked ? revision : undefined,
                      );
                      invalidate();
                    }}
                  />
                  <span>Sweep payout targets only for this draft revision</span>
                </label>
              </div>
            )}
            <button
              type="submit"
              className="studio-preview-soft"
              disabled={
                !selected || pending || (needsPayoutConsent && !payoutApproved)
              }
            >
              Preview sweep
            </button>
          </fieldset>
        </form>
        {preview &&
          preview.source === revision &&
          (!preview.payoutOnly || payoutApproved) && (
            <div className="studio-preview-line">
              <div className="analysis-formula">
                {preview.points.map(({ valueLabel }) => valueLabel).join(" · ")}
              </div>
              <p>
                Up to {preview.seedCost.toLocaleString()} search seeds across{" "}
                {preview.points.length} jobs. Exact enumeration is limited to{" "}
                {preview.settings.enumerationLimit.toLocaleString()}{" "}
                possibilities per point. Studio requests cancellation after two
                minutes per active point.
              </p>
              <button
                type="button"
                className="studio-preview-primary"
                disabled={busy || pending}
                onClick={() =>
                  void execute({
                    id: newGenerationId(),
                    sweep: preview,
                    label: selected?.label ?? "Award sweep",
                  })
                }
              >
                Start sweep
              </button>
            </div>
          )}
        {busy && (
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => {
              active.current?.abort();
              setNotice("Stopping sweep…");
            }}
          >
            Cancel sweep
          </button>
        )}
        {issue && <p role="alert">{issue}</p>}
        {notice && (
          <p role="status" className="analysis-call">
            {notice}
          </p>
        )}
      </div>

      {study && (
        <section
          className="studio-preview-card experiment-card"
          aria-label="Sweep results"
        >
          <div className="analysis-toolbar">
            <h3>Sweep results</h3>
            <div
              className="analysis-metric-switch"
              role="group"
              aria-label="Sweep chart metric"
            >
              <button
                type="button"
                aria-pressed={effectiveMetric === "naturalRtp"}
                disabled={!hasNaturalMetric}
                onClick={() => setMetric("naturalRtp")}
              >
                Natural RTP
              </button>
              <button
                type="button"
                aria-pressed={effectiveMetric === "assignedRtp"}
                onClick={() => setMetric("assignedRtp")}
              >
                Assigned RTP
              </button>
              <button
                type="button"
                aria-pressed={effectiveMetric === "coverage"}
                onClick={() => setMetric("coverage")}
              >
                Coverage
              </button>
            </div>
          </div>
          <p>
            Study <code>{study.id}</code> · fixed seed prefix ·{" "}
            {study.sweep.settings.seedBudget} seeds per point.
          </p>
          {study.sweep.payoutOnly && (
            <p className="analysis-hint">
              This study covers payout targets only.
            </p>
          )}
          {study.sweep.source !== revision && (
            <p className="analysis-provisional-status">
              The draft changed. Preview a new sweep to adopt another value.
            </p>
          )}

          {plottedPoints.length > 0 && (
            <div className="experiment-sweep-chart">
              <div className="analysis-deep-keys" aria-hidden="true">
                <span>
                  <i style={{ background: "#68e5ca" }} />
                  {metricLabel}
                </span>
                {referenceValue !== null && (
                  <span>
                    <i style={{ background: "#ffca81" }} />
                    Center {percent(referenceValue)}
                  </span>
                )}
              </div>
              <CheckpointLinePlot
                label={`${study.label} sweep ${metricLabel}`}
                points={plottedPoints.map(({ point, value }) => ({
                  label: pointValueLabel(point),
                  value,
                }))}
                reference={referenceValue}
                cursor={plottedCursor}
                onSelect={(plotIndex) => {
                  const hit = plottedPoints[plotIndex];
                  if (hit) {
                    setInspectedIndex(hit.index);
                    openInspector();
                  }
                }}
                traceKey={`${study.id}-${effectiveMetric}-${plottedPoints.length}`}
              />
              <div className="analysis-scale" aria-hidden="true">
                <span>Percent</span>
                <span>Award value</span>
              </div>
              {rows.length > 1 && inspectedPoint && (
                <div className="analysis-chooser">
                  <div className="analysis-kv-row">
                    <span>Inspect parameter</span>
                    <strong>
                      {pointLabel(clampedInspected, rows.length, centerIndex)} ·{" "}
                      {pointValueLabel(inspectedPoint)}
                    </strong>
                  </div>
                  <input
                    aria-label="Inspect sweep point"
                    type="range"
                    min={0}
                    max={rows.length - 1}
                    value={clampedInspected}
                    aria-valuetext={`${pointLabel(clampedInspected, rows.length, centerIndex)} ${pointValueLabel(inspectedPoint)}`}
                    onChange={(event) =>
                      setInspectedIndex(event.currentTarget.valueAsNumber)
                    }
                  />
                </div>
              )}
              {inspectedPoint && (
                <div className="analysis-call" aria-live="polite">
                  <strong>
                    {pointLabel(clampedInspected, rows.length, centerIndex)} (
                    {pointValueLabel(inspectedPoint)})
                  </strong>{" "}
                  · {metricLabel}{" "}
                  {percent(pointMetricValue(inspectedPoint, effectiveMetric))}
                  {referenceValue !== null &&
                  pointMetricValue(inspectedPoint, effectiveMetric) !==
                    undefined
                    ? ` (${signedPoints((pointMetricValue(inspectedPoint, effectiveMetric) ?? 0) - referenceValue)} vs Center)`
                    : ""}
                  .
                </div>
              )}
            </div>
          )}

          <ol className="experiment-points">
            {rows.map((point, index) => (
              <Point
                key={point.value}
                point={point}
                label={pointLabel(index, rows.length, centerIndex)}
                selected={index === clampedInspected}
                onSelect={() => {
                  setInspectedIndex(index);
                  openInspector();
                }}
                {...(!busy &&
                  !pending &&
                  study.sweep.source === revision &&
                  point.status === "succeeded" &&
                  point.resultDigest &&
                  index !== study.sweep.centerIndex && {
                    adopt: () => adopt(point, index),
                  })}
              />
            ))}
            {repeat && <Point point={repeat} label="Center reproduction" />}
          </ol>
          {center?.resultDigest && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={
                busy ||
                (study.sweep.payoutOnly &&
                  (!payoutApproved || study.sweep.source !== revision))
              }
              onClick={() => void execute(study, true)}
            >
              Reproduce center ({study.sweep.settings.seedBudget} seeds)
            </button>
          )}
        </section>
      )}
    </section>
  );
}

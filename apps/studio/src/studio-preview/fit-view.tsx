import { useId, useState } from "react";
import type { CSSProperties } from "react";
import { fraction } from "../targets/allocation-fraction";
import { decimalText, multiplier } from "../targets/live-mix-display";
import { useStudioValue } from "./draft";
import { useStudioPreviewViewer } from "./host";
import {
  fitEditCount,
  fitGoals,
  fitHit as hit,
  fitLosses,
  fitPresets,
  fitRtp as rtp,
  fitWeightTotal,
  weightedFitLoss,
} from "./fit-ranking";
import type { FitWeights } from "./fit-ranking";
import { fitSession } from "./fit-session";
import {
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
  plannedExactPayouts,
} from "./fit-settings";
import type { FitScope, FitSettings } from "./fit-settings";
import { distributionSymbols } from "./fit-variants";
import { cellWeightRows } from "./reel-source";
import type { FitCandidate, FitMetrics, FitReport } from "./fit-service";
import type { LinesDraft } from "./lines-draft";
import type { EditorProps } from "./registry";
import { countStops } from "./reel-constraints";
import "./fit.css";

const percent = (format: ReturnType<typeof fraction> | null) =>
  format === null ? "—" : `${decimalText(format, 100n, 2)}%`;
const lossText = (value: ReturnType<typeof fraction> | null) =>
  decimalText(value, 1n, 4);
const candidateName = (candidate: FitCandidate) =>
  `Candidate ${candidate.iteration}`;
const name = (draft: LinesDraft, id: string) =>
  draft.symbols.find((symbol) => symbol.id === id)?.name ?? id;

const stopLabels = {
  "space-exhausted": "Search space exhausted",
  "iteration-limit": "Trial limit reached",
  "time-limit": "The search reached its time limit",
  "no-adjustable-parameters": "No adjustable parameters",
};

function hitInterval({ hits, rounds }: FitMetrics) {
  const p = hits / rounds;
  // Wilson score interval for one binomial hit proportion at nominal 95%.
  const z = 1.96;
  const z2 = z ** 2;
  const center = p + z2 / (2 * rounds);
  const half = z * Math.sqrt((p * (1 - p)) / rounds + z2 / (4 * rounds ** 2));
  const bound = (distance: number) =>
    `${(100 * Math.max(0, Math.min(1, (center + distance) / (1 + z2 / rounds)))).toFixed(1)}%`;
  return `${bound(-half)}–${bound(half)}`;
}

function scopeLabel(draft: LinesDraft, scope: FitScope) {
  if (scope.kind === "arrangement") return `Reel ${scope.reel + 1} arrangement`;
  if (scope.kind === "distribution")
    return `${scope.feature ? "Free Spins" : "Base game"} · ${scope.symbolId ? name(draft, scope.symbolId) + " cell weight" : "cell weights"}`;
  if (scope.kind === "reel") return `Reel ${scope.reel + 1} counts`;
  if (scope.kind === "paytable") return `${name(draft, scope.symbolId)} awards`;
  return scope.awards
    ? scope.reels
      ? scope.reel === undefined
        ? "Awards and reel counts"
        : `Awards and reel ${scope.reel + 1} counts`
      : "Paytable awards"
    : scope.reel === undefined
      ? "Reel counts"
      : `Reel ${scope.reel + 1} counts`;
}

function Convergence({
  report,
  source,
}: {
  report: FitReport;
  source: LinesDraft;
}) {
  const [metric, setMetric] = useState<"rtp" | "hit">("rtp");
  const measure = metric === "rtp" ? rtp : hit;
  const goals = fitTargets(source);
  const target = metric === "rtp" ? goals.rtp : goals.hit;
  const number = (value: ReturnType<typeof fraction>) =>
    Number(value.numerator) / Number(value.denominator);
  const initial = report.baseline;
  const points = report.convergence.map((row) => ({
    trial: row.iteration + 1,
    value: measure(row.metrics),
  }));
  if (initial && points[0]?.trial !== 1)
    points.unshift({ trial: 1, value: measure(initial) });
  if (!points.length) return null;
  const values = [
    ...points.map((point) => number(point.value)),
    ...(target ? [number(target)] : []),
  ];
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const y = (value: number) =>
    94 - (80 * (value - minimum)) / (maximum - minimum || 1);
  const x = (trial: number) =>
    12 + (396 * (trial - 1)) / Math.max(1, report.pointsInBudget - 1);
  const line = points
    .map(({ trial, value }, index) => {
      const previous = points[index - 1];
      return previous
        ? `H${x(trial)}V${y(number(value))}`
        : `M${x(trial)} ${y(number(value))}`;
    })
    .join(" ");
  const latest = points.at(-1);
  if (!latest) return null;
  const endX = x(report.iterationsEvaluated);
  const fullPath = `${line} H${endX}`;
  const areaPath = `${fullPath} V94 H12 Z`;
  return (
    <div className="studio-fit-convergence">
      <div className="studio-fit-heading">
        <h3>Convergence</h3>
        <div
          className="studio-preview-actions"
          aria-label="Convergence metric"
          role="group"
        >
          <button
            type="button"
            aria-pressed={metric === "rtp"}
            onClick={() => setMetric("rtp")}
          >
            RTP
          </button>
          <button
            type="button"
            aria-pressed={metric === "hit"}
            onClick={() => setMetric("hit")}
          >
            Hit rate
          </button>
        </div>
      </div>
      <div className="studio-fit-lead-stat">
        <strong>{percent(latest.value)}</strong>
        <span>
          Search leader {metric === "rtp" ? "RTP" : "hit rate"}
          {target && ` · Target ${percent(target)}`}
        </span>
      </div>
      <svg viewBox="0 0 420 106" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="studio-fit-wash" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#68e5ca" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#68e5ca" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M12 14H408M12 54H408M12 94H408M111 14V94M210 14V94M309 14V94"
          className="studio-fit-chart-grid"
        />
        {target && (
          <>
            <path
              d={`M12 ${y(number(target))}H408`}
              className="studio-fit-chart-target"
            />
            <text
              x="16"
              y={Math.max(11, y(number(target)) - 4)}
              className="studio-fit-chart-target-label"
            >
              Target {percent(target)}
            </text>
          </>
        )}
        <path d={areaPath} className="studio-fit-chart-area" />
        <path d={fullPath} className="studio-fit-chart-lead" />
        <circle cx={endX} cy={y(number(latest.value))} r="3.5" fill="#b1ffee" />
      </svg>
      <details>
        <summary>Leading results by trial</summary>
        <ol>
          {points.map(({ trial, value }) => (
            <li key={trial}>
              Trial {trial} · {percent(value)}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

function CandidateChanges({
  original,
  preview,
  candidate,
  variants,
}: {
  original: LinesDraft;
  preview: LinesDraft;
  candidate: FitCandidate;
  variants: FitSettings["variants"];
}) {
  const weightedReelChanged = candidate.edits.counts.some(({ reel }) =>
    original.reelWeights?.some(
      (entry) => entry.reel === reel && entry.rows.length > 0,
    ),
  );
  const weightChange =
    variants?.kind === "weights"
      ? {
          id: variants.symbolId,
          before: variants.weights.find(
            ([id]) => id === variants.symbolId,
          )?.[1],
          after: (variants.feature
            ? preview.featureWeights
            : cellWeightRows(preview)
          )?.find(([id]) => id === variants.symbolId)?.[1],
        }
      : undefined;
  return (
    <>
      <ul className="studio-fit-diffs">
        {weightChange && (
          <li>
            <span>
              {name(original, weightChange.id)} ·{" "}
              {variants?.kind === "weights" && variants.feature
                ? "Free Spins"
                : "Base game"}{" "}
              cell weight
            </span>
            <strong>
              {weightChange.before} → {weightChange.after}
            </strong>
          </li>
        )}
        {candidate.edits.awards.map(({ symbolId, count, amount }) => (
          <li key={`${symbolId}:${count}`}>
            <span>
              {name(original, symbolId)} · {count} matches
            </span>
            <strong>
              {
                original.awards.find(
                  (award) =>
                    award.symbolId === symbolId && award.count === count,
                )?.multiplier
              }
              × → {multiplier(BigInt(amount))}
            </strong>
          </li>
        ))}
        {candidate.edits.counts.map(({ reel, symbolId, count }) => (
          <li key={`${reel}:${symbolId}`}>
            <span>
              Reel {reel + 1} · {name(original, symbolId)}
            </span>
            <strong>
              {countStops(original.strips[reel] ?? [], symbolId)} → {count}{" "}
              stops
            </strong>
          </li>
        ))}
      </ul>
      {preview.strips.map((strip, reel) => {
        const old = original.strips[reel] ?? [];
        const changed = Array.from(
          { length: Math.max(old.length, strip.length) },
          (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
        ).filter(({ before, symbol }) => before !== symbol);
        return (
          changed.length > 0 && (
            <details key={reel} className="studio-fit-strip">
              <summary>
                Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                {changed.length === 1 ? "stop" : "stops"} changed
                {old.length !== strip.length &&
                  ` · ${old.length} → ${strip.length} stops`}
              </summary>
              <ul>
                {changed.map(({ stop, before, symbol }) => (
                  <li key={stop}>
                    Stop {stop + 1} ·{" "}
                    {before ? name(original, before) : "Empty"} →{" "}
                    {symbol ? name(original, symbol) : "Removed"}
                  </li>
                ))}
              </ul>
            </details>
          )
        );
      })}
      {weightedReelChanged && (
        <p className="studio-fit-note">
          Regenerating a reel in Reels uses its saved frequency weights.
        </p>
      )}
    </>
  );
}

function MetricComparison({
  report,
  original,
  candidate,
}: {
  report: FitReport;
  original: LinesDraft;
  candidate?: FitCandidate | undefined;
}) {
  const targets = fitTargets(original);
  return (
    <table className="studio-fit-table">
      <thead>
        <tr>
          <th scope="col">Natural odds</th>
          <th scope="col">Current</th>
          <th scope="col">Proposed</th>
          <th scope="col">Target</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">RTP</th>
          <td>{percent(report.baseline && rtp(report.baseline))}</td>
          <td>{percent(candidate ? rtp(candidate.metrics) : null)}</td>
          <td>{percent(targets.rtp)}</td>
        </tr>
        <tr>
          <th scope="row">Hit rate</th>
          <td>{percent(report.baseline && hit(report.baseline))}</td>
          <td>{percent(candidate ? hit(candidate.metrics) : null)}</td>
          <td>{percent(targets.hit)}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function FitView({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const viewer = useStudioPreviewViewer();
  const session = fitSession(draft);
  const current = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const scope = useStudioValue(session.scope);
  const state = useStudioValue(session.state);
  const heading = useId();
  const comparison = state.kind === "report" ? state.comparison : undefined;
  const stale =
    state.kind === "stale" || (!!comparison && current !== comparison.revision);
  const running = state.kind === "running";
  const applying = useStudioValue(session.applying);
  const variantScope =
    scope.kind === "arrangement" || scope.kind === "distribution";
  const distribution =
    scope.kind === "distribution"
      ? distributionSymbols(current.value, scope.feature)
      : [];
  const symbolSelected =
    scope.kind !== "distribution" ||
    distribution.some(({ id }) => id === scope.symbolId);
  const blocked =
    fitBlockReason(current.value, scope) ??
    (scope.kind === "distribution" && distribution.length === 0
      ? "Unlock a symbol weight to fit this distribution."
      : undefined);
  const applied = useStudioValue(session.appliedRevision) === current;
  const { weights } = useStudioValue(session.priority);
  const hasRtp = fitTargets(current.value).rtp !== null;
  const canRank = fitWeightTotal(weights, hasRtp) > 0;
  const { included, excluded } = fitCountScope(current.value, scope);
  const mayFitAwards =
    scope.kind === "paytable" || (scope.kind === "all" && scope.awards);
  const excludedReels = excluded.map((reel) => reel + 1).join(", ");
  const eligible = fitCountScope(current.value, {
    kind: "all",
    awards: false,
    reels: true,
  }).included;
  const preferredReel =
    scope.kind === "all" &&
    scope.reel !== undefined &&
    eligible.includes(scope.reel)
      ? scope.reel
      : eligible[0];

  return (
    <div className="studio-fit">
      <section className="studio-preview-card" aria-labelledby={heading}>
        <div className="studio-fit-heading">
          <div>
            <h2 id={heading}>Fit natural odds</h2>
            <p>{scopeLabel(current.value, scope)}</p>
          </div>
          {running ? (
            <button type="button" onClick={session.cancel}>
              Cancel search
            </button>
          ) : (
            <button
              type="button"
              className="studio-fit-primary"
              disabled={
                !viewer ||
                pending ||
                applying ||
                Boolean(blocked) ||
                !symbolSelected ||
                !canRank ||
                (!variantScope && !mayFitAwards && included.length === 0)
              }
              onClick={() => void session.start(viewer)}
            >
              Run comparison
            </button>
          )}
        </div>
        {blocked && (
          <p>
            {variantScope && <strong>Suggestion · </strong>}
            {blocked}
          </p>
        )}
        <PriorityControls
          actions={session}
          hasRtp={hasRtp}
          disabled={applying}
        />
        {!canRank && (
          <p role="alert">
            {hasRtp
              ? "Give at least one objective a weight."
              : "Give at least one available objective a weight."}
          </p>
        )}
        {!blocked && excluded.length > 0 && (
          <p>
            Applied arrangement limits exclude{" "}
            {excluded.length === 1 ? "reel" : "reels"} {excludedReels} from
            count changes. {fitArrangementHelp}
          </p>
        )}
        <fieldset disabled={running || pending || applying}>
          <legend>Allowed changes</legend>
          <label>
            Search scope{" "}
            <select
              value={
                scope.kind === "distribution"
                  ? scope.feature
                    ? "feature"
                    : "base"
                  : scope.kind === "arrangement"
                    ? "arrangement"
                    : "classic"
              }
              onChange={(event) => {
                const choice = event.currentTarget.value;
                const constraint =
                  variantScope && scope.requiredPayout
                    ? { requiredPayout: scope.requiredPayout }
                    : {};
                if (choice === "arrangement") {
                  session.setScope({
                    kind: "arrangement",
                    reel: scope.kind === "reel" ? scope.reel : 0,
                    ...constraint,
                  });
                } else if (choice === "feature" || choice === "base") {
                  const feature = choice === "feature";
                  const symbolId =
                    distributionSymbols(current.value, feature)[0]?.id ?? "";
                  session.setScope({
                    kind: "distribution",
                    feature,
                    symbolId,
                    ...constraint,
                  });
                } else {
                  session.setScope({ kind: "all", awards: true, reels: false });
                }
              }}
            >
              <option value="classic">Awards and reel counts</option>
              <option value="arrangement">Reel arrangement</option>
              <option value="base">Base cell weights</option>
              <option value="feature">Free Spins cell weights</option>
            </select>
          </label>
          {scope.kind === "arrangement" && (
            <div className="studio-preview-actions">
              <label>
                Reel{" "}
                <select
                  value={scope.reel}
                  onChange={(event) =>
                    session.setScope({
                      ...scope,
                      reel: Number(event.currentTarget.value),
                    })
                  }
                >
                  {current.value.strips.map((_, reel) => (
                    <option key={reel} value={reel}>
                      Reel {reel + 1}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Tries changes to order and clustering. Length varies within the
                bounds set in Reels.
              </p>
            </div>
          )}
          {scope.kind === "distribution" && distribution.length > 0 && (
            <label>
              Symbol weight{" "}
              <select
                value={symbolSelected ? scope.symbolId : ""}
                onChange={(event) =>
                  session.setScope({
                    ...scope,
                    symbolId: event.currentTarget.value,
                  })
                }
              >
                {!symbolSelected && <option value="">Choose a symbol</option>}
                {distribution.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {variantScope && (
            <label>
              Required exact payout{" "}
              <select
                title="A trial must observe this payout in its sample."
                value={scope.requiredPayout ?? ""}
                onChange={(event) =>
                  session.setScope({
                    ...scope,
                    requiredPayout: event.currentTarget.value,
                  })
                }
              >
                <option value="">None</option>
                {plannedExactPayouts(current.value).map((payout) => (
                  <option key={payout} value={payout}>
                    {multiplier(BigInt(payout))}
                  </option>
                ))}
              </select>
            </label>
          )}
          {scope.kind === "all" ? (
            <div className="studio-preview-actions">
              <label>
                <input
                  type="checkbox"
                  checked={scope.awards}
                  onChange={(event) => {
                    const reel = preferredReel;
                    session.setScope({
                      ...scope,
                      awards: event.currentTarget.checked,
                      ...(event.currentTarget.checked &&
                        scope.reels &&
                        reel !== undefined && { reel }),
                    });
                  }}
                />{" "}
                Paytable awards
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={scope.reels}
                  onChange={(event) => {
                    const reel = preferredReel;
                    session.setScope({
                      ...scope,
                      reels: event.currentTarget.checked,
                      ...(event.currentTarget.checked &&
                        scope.awards &&
                        reel !== undefined && { reel }),
                    });
                  }}
                />{" "}
                Reel counts
              </label>
              {scope.reels && (
                <label>
                  Reels{" "}
                  <select
                    value={scope.reel ?? ""}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      session.setScope({
                        kind: "all",
                        awards: scope.awards,
                        reels: true,
                        ...(value !== "" && { reel: Number(value) }),
                      });
                    }}
                  >
                    <option value="">All reels</option>
                    {current.value.strips.map((_, reel) => (
                      <option
                        key={reel}
                        value={reel}
                        disabled={!eligible.includes(reel)}
                      >
                        Reel {reel + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            !variantScope && (
              <button
                type="button"
                onClick={() =>
                  session.setScope({ kind: "all", awards: true, reels: false })
                }
              >
                Change scope
              </button>
            )
          )}
        </fieldset>
        {state.kind === "running" && (
          <p role="status">
            {state.seedCount === undefined
              ? "Starting search…"
              : `Searching · ${state.cursor} / ${state.seedCount} trials`}
          </p>
        )}
        {state.kind === "error" && <p role="alert">{state.message}</p>}
        {state.kind === "cancelled" && <p role="status">Search cancelled.</p>}
        {stale && (
          <p role="status">
            {blocked
              ? "The previous comparison no longer matches this draft."
              : "Draft or targets changed. Run a new comparison."}
          </p>
        )}
        {applied && (
          <div className="studio-fit-heading">
            <p role="status">Candidate applied to the draft.</p>
            <button
              type="button"
              disabled={pending || applying}
              onClick={session.undo}
            >
              Undo fit
            </button>
          </div>
        )}
        {comparison && !stale && (
          <>
            {(!comparison.settings.variants || comparison.report.baseline) && (
              <Convergence
                report={comparison.report}
                source={comparison.revision.value}
              />
            )}
            <p role="status">
              {comparison.settings.variants &&
              comparison.report.stopReason === "space-exhausted"
                ? "Bounded trials completed"
                : stopLabels[comparison.report.stopReason]}{" "}
              · {comparison.report.iterationsEvaluated} /{" "}
              {comparison.report.pointsInBudget} trials
            </p>
          </>
        )}
        <p className="studio-fit-note">
          Fitting changes the draft only when you apply a candidate. The planned
          payout mix stays fixed.
        </p>
      </section>
      {state.kind === "report" && !stale && (
        <ReportView
          state={state}
          actions={session}
          applying={applying}
          pending={pending}
          weights={weights}
        />
      )}
      {available.includes("generate") && (
        <div className="studio-preview-actions studio-preview-next">
          <button
            type="button"
            className="studio-preview-primary"
            onClick={() => openStage("generate")}
          >
            Continue to Generate
          </button>
        </div>
      )}
    </div>
  );
}

type FitSession = ReturnType<typeof fitSession>;
type ResultState = Extract<
  ReturnType<FitSession["state"]["get"]>,
  { kind: "report" }
>;

function PriorityControls({
  actions,
  hasRtp,
  disabled,
}: {
  actions: FitSession;
  hasRtp: boolean;
  disabled: boolean;
}) {
  const { mode, preset, weights, custom } = useStudioValue(actions.priority);
  const presets = Object.entries(fitPresets);
  return (
    <fieldset disabled={disabled}>
      <legend>Priorities</legend>
      <div
        className="studio-preview-actions"
        role="group"
        aria-label="Priority mode"
      >
        <button
          type="button"
          aria-pressed={mode === "basic"}
          onClick={() => actions.setMode("basic")}
        >
          Basic
        </button>
        <button
          type="button"
          aria-pressed={mode === "advanced"}
          onClick={() => actions.setMode("advanced")}
        >
          Advanced
        </button>
      </div>
      {mode === "basic" ? (
        <label className="studio-fit-preset">
          Priority preset
          <select
            value={preset}
            onChange={(event) => {
              const key = event.currentTarget.value;
              if (
                key === "custom" ||
                key === "rtp" ||
                key === "edits" ||
                key === "hit" ||
                key === "diversity"
              )
                actions.setPreset(key);
            }}
          >
            {presets.map(([key, entry]) => (
              <option key={key} value={key}>
                {entry.label}
              </option>
            ))}
            {custom && <option value="custom">Custom weights</option>}
          </select>
        </label>
      ) : (
        <>
          <p>Relative weights. Zero ignores an objective.</p>
          <div className="studio-fit-sliders">
            {fitGoals.map(({ key, label }) => (
              <label key={key}>
                <span>
                  {label}
                  <span aria-hidden="true">{weights[key]}</span>
                </span>
                <input
                  aria-label={label}
                  type="range"
                  min="0"
                  max="100"
                  value={weights[key]}
                  disabled={key === "rtp" && !hasRtp}
                  onChange={(event) =>
                    actions.setWeight(key, event.currentTarget.valueAsNumber)
                  }
                />
              </label>
            ))}
          </div>
          <button type="button" onClick={() => actions.setPreset("rtp")}>
            Reset weights
          </button>
        </>
      )}
      <p className="studio-fit-note">
        Changing priorities reranks the existing search.
      </p>
      {!hasRtp && (
        <p className="studio-fit-note">
          RTP accuracy is unavailable without a planned RTP.
        </p>
      )}
    </fieldset>
  );
}

function ReportView({
  state,
  actions,
  applying,
  pending,
  weights,
}: {
  state: ResultState;
  actions: FitSession;
  applying: boolean;
  pending: boolean;
  weights: FitWeights;
}) {
  const { comparison, ranking, selected, preview, problem } = state;
  const {
    report,
    scoring,
    settings,
    evidence,
    revision: { value: original },
  } = comparison;
  const best = ranking[0]?.candidate;
  const requiredPayout = settings.constraints?.requiredPayouts[0];
  const chosen = ranking.find((row) => row.candidate === selected);
  const baselineLoss = report.baseline
    ? weightedFitLoss(fitLosses(report.baseline, 0, scoring), weights)
    : null;
  return (
    <div className="studio-fit-results">
      <section
        className="studio-preview-card"
        aria-label="Candidate comparison"
      >
        <h2>Compare candidates</h2>
        <p>
          {report.rounds}{" "}
          {report.method === "exact"
            ? "enumerated stop tuples"
            : settings.variants
              ? "sampled complete rounds using the same seeds"
              : "shared sampled stop tuples"}{" "}
          per trial · {evidence.length}{" "}
          {evidence.length === 1 ? "candidate" : "candidates"}
        </p>
        {requiredPayout !== undefined && (
          <p>
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </p>
        )}
        {report.baseline === null ? (
          <p>
            {settings.variants && report.iterationsEvaluated > 0
              ? "The current draft did not settle every sampled round within the execution limits. Review the active rules and run a new comparison."
              : "The search stopped before measuring the current draft. Try a smaller scope, such as one reel or paytable row."}
          </p>
        ) : (
          <MetricComparison
            report={report}
            original={original}
            candidate={selected}
          />
        )}
        {best && (
          <p className="studio-fit-callout">
            Leading fit · <strong>{candidateName(best)}</strong>
          </p>
        )}
        {report.stopReason === "time-limit" && report.baseline && (
          <p>You can review the trials that finished before the time limit.</p>
        )}
        {report.baseline && evidence.length === 0 && (
          <p>No eligible change was found in this search.</p>
        )}
        {ranking.length > 0 && (
          <div
            className="studio-fit-ranked"
            role="region"
            aria-label="Ranked candidates"
            tabIndex={0}
          >
            <table className="studio-fit-table">
              <thead>
                <tr>
                  <th scope="col">Candidate</th>
                  <th scope="col">RTP</th>
                  <th scope="col">Hit rate</th>
                  <th scope="col">Edits</th>
                  <th scope="col">Loss</th>
                </tr>
              </thead>
              <tbody>
                {ranking.map(({ candidate: row, loss }, index) => {
                  const badgeColors = [
                    "#68e5ca",
                    "#b79cf9",
                    "#f5b867",
                    "#6fbfee",
                  ];
                  const badgeColor = badgeColors[index % badgeColors.length];
                  return (
                    <tr
                      key={row.snapshotHash}
                      data-selected={selected === row ? "true" : undefined}
                    >
                      <th scope="row">
                        <div className="studio-fit-candidate">
                          <span
                            className="studio-fit-badge"
                            aria-hidden="true"
                            data-rank={
                              index < 26
                                ? String.fromCharCode(65 + index)
                                : String(index + 1)
                            }
                            style={
                              { "--badge-color": badgeColor } as CSSProperties
                            }
                          />
                          <button
                            type="button"
                            aria-pressed={selected === row}
                            disabled={applying}
                            onClick={() => actions.select(row)}
                          >
                            {candidateName(row)}
                          </button>
                        </div>
                      </th>
                      <td>{percent(rtp(row.metrics))}</td>
                      <td>{percent(hit(row.metrics))}</td>
                      <td>{fitEditCount(row, scoring.usesVariants)}</td>
                      <td>{lossText(loss)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {ranking.length > 0 && (
          <div className="studio-fit-score-section" aria-hidden="true">
            <div className="studio-fit-heading">
              <h3>Priority score</h3>
              <span className="studio-fit-note">Higher bar = lower loss</span>
            </div>
            {ranking.slice(0, 5).map(({ candidate: row, losses }, index) => {
              const goalPalette: Record<string, string> = {
                rtp: "#68e5ca",
                hit: "#6fbfee",
                edits: "#b79cf9",
                diversity: "#f5b867",
              };
              const totalWeight = fitGoals.reduce(
                (sum, { key }) =>
                  sum + (losses[key] === null ? 0 : weights[key]),
                0,
              );
              const segments = fitGoals.map(({ key }) => {
                const value = losses[key];
                if (value === null || totalWeight <= 0) return { key, pct: 0 };
                const numericLoss =
                  Number(value.numerator) / Number(value.denominator);
                const closeness = 1 / (1 + Math.max(0, numericLoss));
                return {
                  key,
                  pct: (weights[key] / totalWeight) * closeness * 100,
                };
              });
              const totalScore = segments.reduce((s, seg) => s + seg.pct, 0);
              return (
                <div key={row.snapshotHash} className="studio-fit-score-row">
                  <b>
                    {index < 26 ? String.fromCharCode(65 + index) : index + 1}
                  </b>
                  <div className="studio-fit-score-track">
                    {segments.map(({ key, pct }) =>
                      pct > 0 ? (
                        <i
                          key={key}
                          style={{
                            width: `${pct.toFixed(1)}%`,
                            background: goalPalette[key],
                          }}
                        />
                      ) : null,
                    )}
                  </div>
                  <b>{totalScore.toFixed(1)}</b>
                </div>
              );
            })}
            <div className="studio-fit-score-legend">
              <span style={{ color: "#68e5ca" }}>• RTP</span>
              <span style={{ color: "#6fbfee" }}>• Hit rate</span>
              <span style={{ color: "#b79cf9" }}>• Fewer edits</span>
              <span style={{ color: "#f5b867" }}>• Diversity</span>
            </div>
          </div>
        )}
        {report.method === "sampled" && report.baseline && (
          <p className="studio-fit-note">
            Rare payouts can be missed by these samples. The job reports total
            return without payout variance, so an RTP interval is unavailable.
          </p>
        )}
        {report.rejections.length > 0 && (
          <details>
            <summary>Rejected trials</summary>
            <ul>
              {report.rejections.map(({ reason, count }) => (
                <li key={reason}>
                  {reason.replaceAll("-", " ")} · {count}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {report.rejections.some(
        ({ reason }) =>
          reason === "required-payout-unobserved" ||
          reason === "required-payout-missing",
      ) && (
        <section className="studio-preview-card" aria-label="Suggestions">
          <h2>Suggestions</h2>
          <p>
            Some trials did not produce every required exact payout. Check the
            award and active rules in Game, or use generation for a larger
            search. Missing a payout in a sample does not establish that it is
            unreachable.
          </p>
        </section>
      )}
      {selected && (
        <section
          className="studio-preview-card studio-fit-inspector"
          aria-label="Candidate changes"
        >
          <h2>{candidateName(selected)} changes</h2>
          {chosen && (
            <details className="studio-fit-losses" open>
              <summary>Priority loss · {lossText(chosen.loss)}</summary>
              <dl>
                {fitGoals.map(({ key, short }) => (
                  <div key={key}>
                    <dt>{short}</dt>
                    <dd>
                      {lossText(chosen.losses[key])} · weight{" "}
                      {chosen.losses[key] === null ? "—" : weights[key]}
                    </dd>
                  </div>
                ))}
              </dl>
              {baselineLoss && (
                <p>Current draft loss · {lossText(baselineLoss)}</p>
              )}
              <p className="studio-fit-note">
                Lower is better. RTP and hit rate losses divide each absolute
                gap by {decimalText(scoring.oddsGapScale, 100n, 0)} percentage
                points, so larger gaps can score above 1. The weighted mean also
                uses edits per {scoring.eligibleEdits} eligible parameters and
                the share of the {scoring.diversityGoal} distinct payout goal
                still missing. Zero payout counts toward coverage.
              </p>
            </details>
          )}
          {report.method === "sampled" && report.baseline && (
            <p className="studio-fit-note">
              Hit rate uncertainty, nominal 95% intervals per trial. Current{" "}
              {hitInterval(report.baseline)} · Proposed{" "}
              {hitInterval(selected.metrics)}. Selection on the same sample can
              favor chance improvements.
            </p>
          )}
          <p>
            {selected.metrics.distinctPayouts} distinct payouts{" "}
            {report.method === "sampled" ? "observed" : "enumerated"}
          </p>
          {preview ? (
            <CandidateChanges
              original={original}
              preview={preview}
              candidate={selected}
              variants={settings.variants}
            />
          ) : (
            !problem && <p role="status">Verifying candidate snapshot…</p>
          )}
          {problem && <p role="alert">{problem}</p>}
          <button
            type="button"
            className="studio-fit-primary"
            disabled={!chosen || !preview || applying || pending || !!problem}
            onClick={() => void actions.apply()}
          >
            {applying ? "Applying candidate…" : "Apply candidate"}
          </button>
        </section>
      )}
    </div>
  );
}

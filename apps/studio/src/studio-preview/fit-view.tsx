import { useId, useState } from "react";
import { fraction } from "../targets/allocation-fraction";
import { decimalText, multiplier } from "../targets/live-mix-display";
import { useStudioValue } from "./draft";
import { useStudioPreviewViewer } from "./host";
import { fitSession } from "./fit-session";
import {
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
} from "./fit-settings";
import type { FitScope } from "./fit-settings";
import { compareFitDistance } from "./fit-service";
import type { FitCandidate, FitMetrics, FitReport } from "./fit-service";
import type { LinesDraft } from "./lines-draft";
import type { EditorProps } from "./registry";
import { countStops } from "./reel-constraints";
import "./fit.css";

const percent = (format: ReturnType<typeof fraction> | null) =>
  format === null ? "—" : `${decimalText(format, 100n, 2)}%`;
const rtp = ({ totalUnits, rounds }: FitMetrics) =>
  fraction(BigInt(totalUnits), BigInt(rounds) * 1_000_000n);
const hit = ({ hits, rounds }: FitMetrics) =>
  fraction(BigInt(hits), BigInt(rounds));
const edits = (candidate: FitCandidate) =>
  candidate.edits.awards.length + candidate.edits.counts.length;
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
      <svg viewBox="0 0 420 106" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M12 14H408M12 54H408M12 94H408"
          className="studio-fit-chart-grid"
        />
        {target && (
          <path
            d={`M12 ${y(number(target))}H408`}
            className="studio-fit-chart-target"
          />
        )}
        <path
          d={`${line} H${x(report.iterationsEvaluated)}`}
          className="studio-fit-chart-lead"
        />
        <circle
          cx={x(report.iterationsEvaluated)}
          cy={y(number(latest.value))}
          r="3"
        />
      </svg>
      <p>
        Leading {metric === "rtp" ? "RTP" : "hit rate"} {percent(latest.value)}
        {target && ` · Target ${percent(target)}`}
      </p>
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
}: {
  original: LinesDraft;
  preview: LinesDraft;
  candidate: FitCandidate;
}) {
  const weightedReelChanged = candidate.edits.counts.some(({ reel }) =>
    original.reelWeights?.some(
      (entry) => entry.reel === reel && entry.rows.length > 0,
    ),
  );
  return (
    <>
      <ul className="studio-fit-diffs">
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
        const changed = strip.flatMap((symbol, stop) => {
          const before = original.strips[reel]?.[stop];
          return before !== undefined && before !== symbol
            ? [{ stop, before, symbol }]
            : [];
        });
        return (
          changed.length > 0 && (
            <details key={reel} className="studio-fit-strip">
              <summary>
                Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                {changed.length === 1 ? "stop" : "stops"} changed
              </summary>
              <ul>
                {changed.map(({ stop, before, symbol }) => (
                  <li key={stop}>
                    Stop {stop + 1} · {name(original, before)} →{" "}
                    {name(original, symbol)}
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

export function FitView({ draft }: EditorProps<LinesDraft>) {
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
  const blocked = fitBlockReason(current.value);
  const applied = useStudioValue(session.appliedRevision) === current;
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
                Boolean(blocked) ||
                (!mayFitAwards && included.length === 0)
              }
              onClick={() => void session.start(viewer)}
            >
              Run comparison
            </button>
          )}
        </div>
        {blocked && <p>{blocked}</p>}
        {!blocked && excluded.length > 0 && (
          <p>
            Applied arrangement limits exclude{" "}
            {excluded.length === 1 ? "reel" : "reels"} {excludedReels} from
            count changes. {fitArrangementHelp}
          </p>
        )}
        <fieldset disabled={running || pending || Boolean(blocked)}>
          <legend>Allowed changes</legend>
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
            <button
              type="button"
              onClick={() =>
                session.setScope({ kind: "all", awards: true, reels: false })
              }
            >
              Change scope
            </button>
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
            <button type="button" disabled={pending} onClick={session.undo}>
              Undo fit
            </button>
          </div>
        )}
        {comparison && !stale && (
          <>
            <Convergence
              report={comparison.report}
              source={comparison.revision.value}
            />
            <p role="status">
              {stopLabels[comparison.report.stopReason]} ·{" "}
              {comparison.report.iterationsEvaluated} /{" "}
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
        <ReportView state={state} actions={session} pending={pending} />
      )}
    </div>
  );
}

type FitSession = ReturnType<typeof fitSession>;
type ResultState = Extract<
  ReturnType<FitSession["state"]["get"]>,
  { kind: "report" }
>;

function ReportView({
  state,
  actions,
  pending,
}: {
  state: ResultState;
  actions: FitSession;
  pending: boolean;
}) {
  const { comparison, selected, preview, problem } = state;
  const {
    report,
    revision: { value: original },
  } = comparison;
  const byHash = new Map<string, FitCandidate>();
  for (const row of report.ranked) {
    if (
      row.snapshotHash !== comparison.identity.mathHash &&
      !byHash.has(row.snapshotHash)
    )
      byHash.set(row.snapshotHash, row);
  }
  const candidates = Array.from(byHash.values());
  const best = candidates[0];
  const currentIsClosest =
    report.baseline &&
    report.ranked.some(
      (row) => row.snapshotHash === comparison.identity.mathHash,
    ) &&
    (!best ||
      compareFitDistance(report.baseline, best.metrics, comparison.settings) <=
        0);
  const selectedDistance =
    selected && report.baseline
      ? compareFitDistance(
          selected.metrics,
          report.baseline,
          comparison.settings,
        )
      : undefined;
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
            : "shared sampled stop tuples"}{" "}
          per trial · {candidates.length}{" "}
          {candidates.length === 1 ? "candidate" : "candidates"}
        </p>
        {report.baseline === null ? (
          <p>
            The search stopped before measuring the current draft. Try a smaller
            scope, such as one reel or paytable row.
          </p>
        ) : (
          <MetricComparison
            report={report}
            original={original}
            candidate={selected}
          />
        )}
        {currentIsClosest && (
          <p>
            The current draft is already closest to the targets among eligible
            trials.
          </p>
        )}
        {report.stopReason === "time-limit" && report.baseline && (
          <p>You can review the trials that finished before the time limit.</p>
        )}
        {report.baseline && candidates.length === 0 && (
          <p>No eligible change was found in this search.</p>
        )}
        {candidates.length > 0 && (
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
                </tr>
              </thead>
              <tbody>
                {candidates.map((row) => (
                  <tr key={row.snapshotHash}>
                    <th scope="row">
                      <button
                        type="button"
                        aria-pressed={selected === row}
                        onClick={() => actions.select(row)}
                      >
                        {candidateName(row)}
                      </button>
                    </th>
                    <td>{percent(rtp(row.metrics))}</td>
                    <td>{percent(hit(row.metrics))}</td>
                    <td>{edits(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
      {selected && (
        <section
          className="studio-preview-card studio-fit-inspector"
          aria-label="Candidate changes"
        >
          <h2>{candidateName(selected)} changes</h2>
          {selectedDistance !== undefined && (
            <p>
              {selectedDistance < 0
                ? "This proposal is closer to the targets than the current draft."
                : selectedDistance > 0
                  ? "This proposal is farther from the targets than the current draft."
                  : "This proposal is equally close to the targets."}
            </p>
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
            />
          ) : (
            !problem && <p role="status">Verifying candidate snapshot…</p>
          )}
          {problem && <p role="alert">{problem}</p>}
          <button
            type="button"
            className="studio-fit-primary"
            disabled={!preview || pending || !!problem}
            onClick={() => void actions.apply()}
          >
            Apply candidate
          </button>
        </section>
      )}
    </div>
  );
}

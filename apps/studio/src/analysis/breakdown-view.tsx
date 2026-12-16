import { useEffect, useRef, useState } from "react";
import { generationMessage } from "../generation/client";
import { families } from "../generation/diversity";
import { multiplier } from "../targets/live-mix-display";
import type { AllocationFraction } from "../targets/allocation-fraction";
import {
  loadBreakdown,
  loadComparison,
  readRecordedRound,
  type Breakdown,
  type RecordedEvent,
} from "./breakdown";
import type { Analysis } from "./evidence";
import { scientific } from "./report";
import type { SampleSelection } from "./sampling";

export const breakdownViews = [
  "Symbols & Lines",
  "Features",
  "Pool Diversity",
] as const;
export type BreakdownName = (typeof breakdownViews)[number];
type Inspect = (event: RecordedEvent) => void;

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
type Result<T> = { data: T } | { error: string };

function Exact({
  value,
  unit = "%",
}: {
  value: AllocationFraction;
  unit?: "%" | " pp" | "";
}) {
  const { coefficient, exponent } = scientific(value);
  const scale = exponent + (unit ? 2 : 0);
  const text =
    coefficient && (scale < -4 || scale > 20)
      ? `${coefficient.toFixed(2)}e${scale}`
      : number.format(coefficient * 10 ** scale);
  return (
    <span title={`${value.numerator}/${value.denominator}`}>
      {text}
      {unit}
    </span>
  );
}

function EventButtons({
  events,
  name,
  inspect,
}: {
  events: readonly RecordedEvent[];
  name: string;
  inspect: Inspect;
}) {
  return (
    <div className="analysis-event-actions">
      {events.map((event) => (
        <button
          key={`${event.ordinal}/${event.sequence}`}
          type="button"
          aria-label={`Inspect ${name} event ${event.sequence + 1} in seed ${event.ordinal}`}
          onClick={() => inspect(event)}
        >
          Seed {event.ordinal} · event {event.sequence + 1}
        </button>
      ))}
    </div>
  );
}

function Symbols({ report, inspect }: { report: Breakdown; inspect: Inspect }) {
  const [limit, setLimit] = useState(12);
  return (
    <>
      <section className="studio-preview-card">
        <h3>Exclusive RTP contributions</h3>
        <p>
          Each credit is assigned once to its winning symbol, line or rule, and
          mode.
        </p>
        <ul className="analysis-breakdown-rows">
          {report.awards
            .slice(0, limit)
            .map(({ symbol, line, rule, mode, rtp, events }) => (
              <li key={JSON.stringify([mode, rule, line, symbol])}>
                <div className="analysis-breakdown-heading">
                  <b>{[symbol, line, rule].filter(Boolean).join(" · ")}</b>
                  <Exact value={rtp} unit=" pp" />
                </div>
                <small>{mode.join(" / ")}</small>
                <EventButtons events={events} name="award" inspect={inspect} />
              </li>
            ))}
          {report.awards.length > limit && (
            <li>
              <button type="button" onClick={() => setLimit((n) => n + 12)}>
                Show more awards
              </button>
            </li>
          )}
          {report.unexamined.numerator > 0n && (
            <li className="analysis-breakdown-heading">
              <b>Credits awaiting classification</b>
              <Exact value={report.unexaminedRtp} unit=" pp" />
            </li>
          )}
          <li className="analysis-breakdown-heading">
            <b>Total credited RTP</b>
            <Exact value={report.creditedRtp} unit=" pp" />
          </li>
        </ul>
      </section>
      {report.tags.length > 0 && (
        <section className="studio-preview-card">
          <h3>Overlapping diagnostic tags</h3>
          <p>
            An award can appear under several tags. Tag values describe the
            credited awards carrying each tag.
          </p>
          <ul className="analysis-breakdown-rows">
            {report.tags.map(({ label, rtp, events }) => (
              <li key={label}>
                <div className="analysis-breakdown-heading">
                  <b>{label}</b>
                  <Exact value={rtp} unit=" pp" />
                </div>
                <EventButtons
                  events={events}
                  name={label.toLowerCase()}
                  inspect={inspect}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Features({
  report,
  inspect,
}: {
  report: Breakdown;
  inspect: Inspect;
}) {
  return (
    <section className="studio-preview-card">
      <h3>Feature activity</h3>
      <p>
        Entry probability counts each paid round once. Visits count every entry.
        Retriggers extend an existing visit.
      </p>
      {(report.unexamined.numerator > 0n || report.missing.numerator > 0n) && (
        <p role="status">
          Partial feature metrics. They include examined rounds only.
          {report.unexamined.numerator > 0n && (
            <>
              {" "}
              Probability awaiting inspection{" "}
              <Exact value={report.unexamined} />.
            </>
          )}
          {report.missing.numerator > 0n && (
            <>
              {" "}
              Missing probability <Exact value={report.missing} />.
            </>
          )}
        </p>
      )}
      {report.features.length ? (
        <ul className="analysis-breakdown-rows">
          {report.features.map(
            ({
              path,
              entryProbability,
              visitsPerRound,
              retriggersPerRound,
              rtp,
              entries,
              retriggers,
            }) => (
              <li key={JSON.stringify(path)}>
                <h4>{path.join(" / ")}</h4>
                <dl className="analysis-kpis">
                  <div>
                    <dt>Entry probability</dt>
                    <dd>
                      <Exact value={entryProbability} />
                    </dd>
                  </div>
                  <div>
                    <dt>Visits per paid round</dt>
                    <dd>
                      <Exact value={visitsPerRound} unit="" />
                    </dd>
                  </div>
                  <div>
                    <dt>Retriggers per paid round</dt>
                    <dd>
                      <Exact value={retriggersPerRound} unit="" />
                    </dd>
                  </div>
                  <div>
                    <dt>Credited inside feature</dt>
                    <dd>
                      <Exact value={rtp} unit=" pp" />
                    </dd>
                  </div>
                </dl>
                <EventButtons
                  events={entries}
                  name="feature entry"
                  inspect={inspect}
                />
                <EventButtons
                  events={retriggers}
                  name="retrigger"
                  inspect={inspect}
                />
              </li>
            ),
          )}
        </ul>
      ) : (
        <p>
          {report.unexamined.numerator || report.missing.numerator
            ? "No feature entries in examined rounds."
            : "No feature entries in this selection."}
        </p>
      )}
    </section>
  );
}

function NaturalComparison({
  selection: { owner, run },
  payout,
}: {
  selection: SampleSelection;
  payout: string;
}) {
  type Comparison = Awaited<ReturnType<typeof loadComparison>>;
  const [state, setState] = useState<Result<Comparison>>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadComparison({ owner, run }, payout, signal).then(
      (data) => {
        if (!signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [owner, run, payout]);
  if (!state) return <p role="status">Drawing independent natural rounds…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const comparison = state.data;
  const pct = (ppm: number) => `${number.format(ppm / 10_000)}%`;
  const { repeat, matching, completed, attempted } = comparison;
  return (
    <>
      <p>
        Estimated natural composition within {multiplier(BigInt(payout))}.{" "}
        {matching.toLocaleString()} matches from {attempted.toLocaleString()}{" "}
        independent natural draws.
      </p>
      {completed < attempted && (
        <p>
          {comparison.evaluatorUnclassified} exceeded evaluator limits and{" "}
          {comparison.ledgerTruncated} exceeded replay limits. Frequencies
          describe completed matches.
        </p>
      )}
      {comparison.unallocatable > 0 && (
        <p>
          {comparison.unallocatable} natural rounds were outside the allocation
          domain.
        </p>
      )}
      {comparison.retainedTruncated > 0 && (
        <p>
          {comparison.retainedTruncated} retained ledgers exceeded the
          comparison limit. Experience fingerprints are available.
        </p>
      )}
      {matching > 0 && matching < comparison.minimumMatches && (
        <p>
          Few natural matches. Estimated frequencies can vary substantially.
        </p>
      )}
      <p>Chance that two draws show the same experience within this payout</p>
      <dl className="analysis-kpis">
        <div>
          <dt>Natural estimate</dt>
          <dd>
            {repeat.observed === null ? "Unavailable" : pct(repeat.observed)}
          </dd>
        </div>
        <div>
          <dt>Final weighted pool</dt>
          <dd>{pct(repeat.current)}</dd>
        </div>
      </dl>
      {matching > 0 && (
        <details>
          <summary>Overlapping composition frequencies</summary>
          <ul className="analysis-breakdown-rows">
            {comparison.rows.map(({ family, label, observed, current }) => (
              <li
                className="analysis-breakdown-heading"
                key={JSON.stringify([family, label])}
              >
                <span>
                  {families[family]} · {label}
                </span>
                <span>
                  Natural {pct((observed / matching) * 1_000_000)} · Final{" "}
                  {pct(current)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function ExperienceRow({
  experience,
  inspect,
}: {
  experience: Breakdown["experiences"][number];
  inspect: Inspect;
}) {
  const [selected, select] = useState(0);
  const event = experience.events[selected];
  if (!event) return null;
  return (
    <li>
      <div className="analysis-breakdown-heading">
        <b>
          <code title={experience.fingerprint}>
            {experience.fingerprint.slice(0, 10)}
          </code>{" "}
          · {experience.events.length}{" "}
          {experience.events.length === 1 ? "seed" : "seeds"}
        </b>
        <Exact value={experience.chance} />
      </div>
      {experience.events.length > 1 && (
        <label>
          Recorded seed
          <select
            value={selected}
            onChange={(change) => select(Number(change.currentTarget.value))}
          >
            {experience.events.map(({ ordinal }, i) => (
              <option key={ordinal} value={i}>
                Seed {ordinal}
              </option>
            ))}
          </select>
        </label>
      )}
      {event.sequence === null ? (
        <p>
          Recorded event unavailable for this seed within the inspection budget.
        </p>
      ) : (
        <EventButtons
          events={[{ ordinal: event.ordinal, sequence: event.sequence }]}
          name="experience"
          inspect={inspect}
        />
      )}
    </li>
  );
}

function Diversity({
  report,
  selection,
  payout,
  inspect,
}: {
  report: Breakdown;
  selection: SampleSelection;
  payout: string;
  inspect: Inspect;
}) {
  const [limit, setLimit] = useState(8);
  const [compare, setCompare] = useState(false);
  return (
    <>
      <section className="studio-preview-card">
        <h3>Retained diversity</h3>
        <dl className="analysis-kpis">
          <div>
            <dt>Distinct seeds</dt>
            <dd>{report.seeds.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Distinct grids</dt>
            <dd>{report.grids.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Distinct patterns</dt>
            <dd>{report.patterns.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Distinct experiences</dt>
            <dd>{report.experiences.length.toLocaleString()}</dd>
          </div>
        </dl>
        <p>
          Different seeds can reveal the same grids. Patterns track winning
          paths and positions. Experiences include the recorded grids, awards
          and round progression.
        </p>
        {report.experiences.length > 0 && (
          <ul
            className="analysis-breakdown-rows"
            aria-label="Experiences by retained seed count"
          >
            {report.experiences.slice(0, limit).map((experience) => (
              <ExperienceRow
                key={experience.fingerprint}
                experience={experience}
                inspect={inspect}
              />
            ))}
            {report.experiences.length > limit && (
              <li>
                <button type="button" onClick={() => setLimit((n) => n + 8)}>
                  Show more experiences
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
      <section className="studio-preview-card">
        <h3>Natural composition</h3>
        {payout && report.seeds > 0 ? (
          <>
            <button type="button" onClick={() => setCompare((shown) => !shown)}>
              {compare
                ? "Close natural comparison"
                : "Compare independent natural draws"}
            </button>
            {compare && (
              <NaturalComparison selection={selection} payout={payout} />
            )}
          </>
        ) : (
          <p>
            Choose an exact payout with retained seeds to compare its
            composition.
          </p>
        )}
      </section>
    </>
  );
}

type Ledger = Awaited<ReturnType<typeof readRecordedRound>>;

function EventInspector({
  selection: { owner, run },
  analysis,
  reference,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  reference: RecordedEvent;
}) {
  const [state, setState] = useState<Result<Ledger>>();
  const { ordinal, sequence } = reference;
  const [index, setIndex] = useState(sequence);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readRecordedRound(
      { owner, run },
      analysis,
      { ordinal, sequence },
      signal,
    ).then(
      (data) => {
        if (!signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [owner, run, analysis, ordinal, sequence]);
  if (!state) return <p role="status">Loading recorded round…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { data } = state;
  const event = data[index];
  if (!event) return null;
  const { payload } = event;
  let grid: (string | null)[][] | undefined;
  for (const frame of data.slice(0, index + 1)) {
    switch (frame.payload.kind) {
      case "feature-entered":
      case "feature-exited":
      case "spin-started":
        grid = undefined;
        break;
      case "grid-revealed":
      case "cells-revealed":
        grid = frame.payload.columns;
        break;
      case "grid-transformed":
        grid = frame.payload.after;
        break;
    }
  }
  const name =
    payload.kind.charAt(0).toUpperCase() +
    payload.kind.slice(1).replaceAll("-", " ");
  return (
    <>
      <p>
        Seed {ordinal} · event {index + 1} of {data.length}
      </p>
      <h3 className="analysis-event-name">{name}</h3>
      <p>{event.modePath.join(" / ")}</p>
      {grid && (
        <table className="analysis-event-grid">
          <caption>Recorded grid</caption>
          <tbody>
            {[0, 1, 2].map((row) => (
              <tr key={row}>
                {grid.map((column, col) => (
                  <td key={col}>{column[row] ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {payload.kind === "award-applied" && (
        <p>
          Requested {multiplier(payload.requested)} · Credited{" "}
          {multiplier(event.delta)}
        </p>
      )}
      {payload.kind === "variable-set" && (
        <p>
          {payload.id} · {String(payload.previous?.value ?? "—")} →{" "}
          {String(payload.value.value)}
        </p>
      )}
      {payload.kind === "grid-transformed" && (
        <p>
          {payload.action} · {payload.operation}
        </p>
      )}
      <p>Running total {multiplier(event.runningTotal)}</p>
      <div className="analysis-event-actions">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          Previous event
        </button>
        <button
          type="button"
          disabled={index === data.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next event
        </button>
      </div>
    </>
  );
}

export function BreakdownView({
  view,
  analysis,
  selection: { owner, run },
  payout,
  selectPayout,
}: {
  view: BreakdownName;
  analysis: Analysis;
  selection: SampleSelection;
  payout: string;
  selectPayout: (payout: string) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<{
    payout: string;
    attempt: number;
    result: Result<Breakdown>;
  }>();
  const [reference, setReference] = useState<RecordedEvent>();
  const inspector = useRef<HTMLElement>(null);
  const inspect: Inspect = (event) => {
    setReference(event);
    inspector.current?.focus();
  };
  const state =
    report?.payout === payout && report.attempt === attempt
      ? report.result
      : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadBreakdown({ owner, run }, analysis, payout, signal).then(
      (data) => {
        if (!signal.aborted) setReport({ payout, attempt, result: { data } });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setReport({
            payout,
            attempt,
            result: { error: generationMessage(error) },
          });
      },
    );
    return () => controller.abort();
  }, [owner, run, analysis, payout, attempt]);
  const data = state && "data" in state ? state.data : undefined;
  const options = analysis.planned.ranges.flatMap((range) => range.returns);
  return (
    <>
      <section className="analysis-main" aria-label={view}>
        <div className="studio-preview-card analysis-evidence">
          <h2>{view}</h2>
          <p className="analysis-run-id">
            Run <code>{run.id}</code>
          </p>
          <label className="analysis-breakdown-filter">
            Breakdown payout
            <select
              value={payout}
              onChange={(event) => {
                setReference(undefined);
                selectPayout(event.currentTarget.value);
              }}
            >
              <option value="">All payouts</option>
              {options.map(({ payout }) => (
                <option key={payout.toString()} value={payout.toString()}>
                  {multiplier(payout)}
                </option>
              ))}
            </select>
          </label>
          {data && (
            <>
              <p>
                Final · Exact assigned weights. Probability represented{" "}
                <Exact value={data.coverage} /> · Missing{" "}
                <Exact value={data.missing} />.
              </p>
              <p>
                Probabilities and RTP contributions use all paid rounds as the
                denominator.
              </p>
              {data.unexamined.numerator > 0n && (
                <p role="status">
                  <Exact value={data.unexamined} /> of paid-round probability
                  exceeded the event work limit. Those rounds still count in the
                  fingerprint totals.
                </p>
              )}
            </>
          )}
          {!state && <p role="status">Reconciling recorded rounds…</p>}
          {state && "error" in state && (
            <>
              <p role="alert">{state.error}</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Retry breakdown
              </button>
            </>
          )}
        </div>
        {data && view === "Symbols & Lines" && (
          <Symbols key={payout} report={data} inspect={inspect} />
        )}
        {data && view === "Features" && (
          <Features report={data} inspect={inspect} />
        )}
        {data && view === "Pool Diversity" && (
          <Diversity
            key={payout}
            report={data}
            selection={{ owner, run }}
            payout={payout}
            inspect={inspect}
          />
        )}
      </section>
      <aside
        className="studio-preview-card analysis-inspector"
        aria-label="Recorded event"
        ref={inspector}
        tabIndex={-1}
      >
        <h2>Recorded event</h2>
        {reference ? (
          <EventInspector
            key={`${reference.ordinal}/${reference.sequence}`}
            selection={{ owner, run }}
            analysis={analysis}
            reference={reference}
          />
        ) : (
          <p>Choose a recorded event to inspect its round.</p>
        )}
      </aside>
    </>
  );
}

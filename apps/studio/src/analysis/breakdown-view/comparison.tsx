import type { SampleSelection } from "../sampling";
import { loadComparison } from "../breakdown";
import type { Breakdown } from "../breakdown";
import { useState, useEffect } from "react";
import { number, rangeSeedCounts, compact, modeColorAt } from "./grouping";
import type { Result, Inspect } from "./grouping";
import { generationMessage } from "../../runs/client";
import { multiplier } from "../../model/live-mix-display";
import { families } from "../../runs/diversity";
import { approximate, ranges } from "../report";
import { Exact, EventButtons } from "./parts";
import type { Analysis } from "../evidence";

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
      <dl className="analysis-kpis analysis-kpis-2">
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
          <div className="analysis-breakdown-list">
            {comparison.rows.map(({ family, label, observed, current }) => {
              const natPct = (observed / matching) * 100;
              const finPct = current / 10_000;
              return (
                <div
                  className="analysis-barline"
                  key={JSON.stringify([family, label])}
                >
                  <div className="analysis-breakdown-heading">
                    <span>
                      {families[family]} · {label}
                    </span>
                    <span>
                      Natural {pct((observed / matching) * 1_000_000)} · Final{" "}
                      {pct(current)}
                    </span>
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.min(100, natPct)}%`,
                        background: "#ab97f8",
                      }}
                    />
                  </div>
                  <div className="analysis-mini" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.min(100, finPct)}%`,
                        background: "#68e5ca",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </>
  );
}

function ExperienceRow({
  experience,
  maxChance,
  color,
  inspect,
}: {
  experience: Breakdown["experiences"][number];
  maxChance: number;
  color: string;
  inspect: Inspect;
}) {
  const [selected, select] = useState(0);
  const event = experience.events[selected];
  if (!event) return null;
  const widthPct =
    maxChance > 0
      ? Math.max(
          0,
          Math.min(100, (approximate(experience.chance) / maxChance) * 100),
        )
      : 0;
  return (
    <div className="analysis-barline">
      <div className="analysis-breakdown-heading">
        <b>
          <code title={experience.fingerprint}>
            {experience.fingerprint.slice(0, 10)}
          </code>{" "}
          · {experience.events.length}{" "}
          {experience.events.length === 1 ? "seed" : "seeds"}
        </b>
        <strong>
          <Exact value={experience.chance} />
        </strong>
      </div>
      <div className="analysis-mini" aria-hidden="true">
        <i style={{ width: `${widthPct}%`, background: color }} />
      </div>
      <div className="analysis-breakdown-meta">
        {experience.events.length > 1 && (
          <label className="analysis-inline-select">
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
          <p className="analysis-hint">
            Recorded event unavailable for this seed within the inspection
            budget.
          </p>
        ) : (
          <EventButtons
            events={[{ ordinal: event.ordinal, sequence: event.sequence }]}
            name="experience"
            inspect={inspect}
          />
        )}
      </div>
    </div>
  );
}

export function Diversity({
  report,
  analysis,
  selection,
  payout,
  selectedRange,
  onSelectRange,
  inspect,
}: {
  report: Breakdown;
  analysis: Analysis;
  selection: SampleSelection;
  payout: string;
  selectedRange: number;
  onSelectRange: (index: number) => void;
  inspect: Inspect;
}) {
  const [limit, setLimit] = useState(8);
  const [compare, setCompare] = useState(false);
  const counts = rangeSeedCounts(analysis);
  const distinctGridPct =
    report.seeds > 0 ? (100 * report.grids) / report.seeds : 0;
  const maxExpChance = Math.max(
    0,
    ...report.experiences.map((exp) => approximate(exp.chance)),
  );

  return (
    <>
      <dl className="analysis-kpis analysis-kpis-4">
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

      <section className="studio-preview-card">
        <h3>Variety within payouts</h3>
        <p>
          Choose a range to inspect how retained seeds and weight are shared.
        </p>
        <div className="analysis-formula">
          Distinct grids / seeds = {report.grids.toLocaleString()} ÷{" "}
          {report.seeds.toLocaleString()} ={" "}
          {report.seeds > 0 ? `${compact.format(distinctGridPct)}%` : "—"}
        </div>
        <div className="analysis-table-block">
          <div className="analysis-arow analysis-arow-labels">
            <span>Range</span>
            <span>Seeds</span>
            <span>Payouts</span>
            <span>Chance</span>
          </div>
          {ranges.map(({ label }, index) => {
            const range = analysis.final.ranges[index];
            const seedCount = counts[index] ?? 0;
            const payoutCount = range?.returns.length ?? 0;
            const chosen = index === selectedRange;
            return (
              <button
                key={label}
                type="button"
                className={`analysis-arow${chosen ? " chosen" : ""}`}
                aria-pressed={chosen}
                onClick={() => onSelectRange(index)}
              >
                <span>{label}</span>
                <span>{seedCount.toLocaleString()}</span>
                <span>{payoutCount || "—"}</span>
                <span>{range ? <Exact value={range.probability} /> : "—"}</span>
              </button>
            );
          })}
        </div>
        <p className="analysis-hint">
          Different seeds can reveal the same grids. Patterns track winning
          paths and positions. Experiences include recorded grids, awards, and
          round progression.
        </p>
      </section>

      {report.experiences.length > 0 && (
        <section className="studio-preview-card">
          <h3>Experience concentration</h3>
          <p>Relative assigned probability across retained experiences.</p>
          <div
            className="analysis-breakdown-list"
            aria-label="Experiences by retained seed count"
          >
            {report.experiences.slice(0, limit).map((experience, index) => (
              <ExperienceRow
                key={experience.fingerprint}
                experience={experience}
                maxChance={maxExpChance}
                color={modeColorAt(index)}
                inspect={inspect}
              />
            ))}
            {report.experiences.length > limit && (
              <button
                type="button"
                className="studio-preview-outline analysis-small-btn"
                onClick={() => setLimit((n) => n + 8)}
              >
                Show more experiences
              </button>
            )}
          </div>
        </section>
      )}

      <section className="studio-preview-card">
        <h3>Natural composition</h3>
        {payout && report.seeds > 0 ? (
          <>
            <button
              type="button"
              className={
                compare ? "studio-preview-outline" : "studio-preview-soft"
              }
              onClick={() => setCompare((shown) => !shown)}
            >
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

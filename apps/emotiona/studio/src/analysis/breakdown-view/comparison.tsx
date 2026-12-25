import { Skeleton } from "../../stage-kit/skeleton";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { LinesDraft } from "../../model/lines-draft";
import { bucketColor } from "../../model/bucket-color";
import { multiplier } from "../../model/live-mix-display";
import { families } from "../../runs/diversity";
import type { SampleSelection } from "../sampling";
import { loadComparison } from "../breakdown";
import type { Breakdown } from "../breakdown";
import { generationMessage } from "../../runs/client";
import { approximate, rangesForWager } from "../report";
import {
  compact,
  displayId,
  matchSymbol,
  modePathLabel,
  neutral,
  rangeIndexFor,
  rangeSeedCounts,
} from "./grouping";
import type { BreakdownSelectionState, Result } from "./grouping";
import {
  BreakdownError,
  BreakdownNotice,
  Bar,
  DataRow,
  EmptyBreakdown,
  Exact,
  Facts,
  PanelFooter,
  PanelHeading,
  RowHead,
  RowName,
  Stack,
  Swatch,
} from "./parts";
import type { Analysis } from "../evidence";

type Comparison = Awaited<ReturnType<typeof loadComparison>>;

function NaturalComparison({
  selection: { owner, run },
  payout,
  seeds,
  color,
  draft,
  coverage,
}: {
  coverage: ReactNode;
  selection: SampleSelection;
  payout: string;
  seeds: number;
  color: string;
  draft: LinesDraft | undefined;
}) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    attempt: number;
    result: Result<Comparison>;
  }>();
  const state = response?.attempt === attempt ? response.result : undefined;
  const exactPayout = multiplier(BigInt(payout));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadComparison({ owner, run }, payout, signal).then(
      (data) => {
        if (!signal.aborted) setResponse({ attempt, result: { data } });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setResponse({ attempt, result: { error: generationMessage(error) } });
      },
    );
    return () => controller.abort();
  }, [owner, run, payout, attempt]);

  if (!state)
    return (
      <section className="breakdown-panel" role="status">
        <PanelHeading title="Drawing independent natural rounds…" />
        <Skeleton key={attempt} className="breakdown-skeleton" rows={3} />
        <PanelFooter>{coverage}</PanelFooter>
      </section>
    );
  if ("error" in state)
    return (
      <BreakdownError
        title="Could not compare natural rounds"
        description="Your run and draft are unchanged."
        error={state.error}
        retry={() => setAttempt((n) => n + 1)}
      />
    );
  const comparison = state.data;
  const pct = (ppm: number) => compact.format(ppm / 10_000) + "%";
  const { repeat, matching, attempted } = comparison;
  const omitted =
    comparison.evaluatorUnclassified +
    comparison.ledgerTruncated +
    comparison.unallocatable;
  return (
    <>
      <section className="breakdown-natural-figures">
        <Facts
          figures
          items={[
            {
              label: "Natural estimate",
              value:
                repeat.observed === null ? "Unavailable" : pct(repeat.observed),
              detail: "two draws alike",
            },
            {
              label: "Final weighted pool",
              value: pct(repeat.current),
              detail: "two draws alike",
            },
            {
              label: "Natural matches",
              value: matching.toLocaleString(),
              detail: "of " + attempted.toLocaleString() + " draws",
            },
            {
              label: "Retained seeds",
              value: seeds.toLocaleString(),
              detail: "pay exactly " + exactPayout,
            },
          ]}
        />
        <PanelFooter>
          <p>
            The first two figures are the chance that two draws show the same
            experience within this payout. Natural figures are estimates.
          </p>
          {matching === 0 && coverage}
        </PanelFooter>
      </section>
      {omitted > 0 && (
        <BreakdownNotice status="skipped">
          {omitted} draws are not counted: {comparison.evaluatorUnclassified}{" "}
          passed evaluator limits, {comparison.ledgerTruncated} passed replay
          limits and {comparison.unallocatable} are outside the plan.
        </BreakdownNotice>
      )}
      {comparison.retainedTruncated > 0 && (
        <BreakdownNotice status="skipped">
          {comparison.retainedTruncated} retained ledgers exceeded the
          comparison limit. Experience fingerprints are available.
        </BreakdownNotice>
      )}
      {matching > 0 && matching < comparison.minimumMatches && (
        <BreakdownNotice>
          Only {matching} natural matches. Estimated frequencies can vary a lot
          with so few.
        </BreakdownNotice>
      )}
      {matching > 0 && (
        <section className="breakdown-panel">
          <PanelHeading title={"What " + exactPayout + " rounds contain"}>
            <span className="breakdown-legend">
              <span>
                <Swatch color={color} /> Natural
              </span>
              <span>
                <Swatch color={color} /> Final
              </span>
            </span>
          </PanelHeading>
          <div className="breakdown-rows breakdown-natural-rows">
            <RowHead
              labels={["Characteristic", "Share of rounds", "Natural", "Final"]}
            />
            {comparison.rows.map(({ family, label, observed, current }) => {
              const natural = (observed / matching) * 100;
              return (
                <div className="breakdown-row" key={family + "/" + label}>
                  <span title={label}>
                    <strong>{comparisonLabel(family, label, draft)}</strong>
                    <small>{families[family]}</small>
                  </span>
                  <span className="breakdown-pair">
                    <Bar width={natural} color={color} />
                    <Bar width={current / 10_000} color={color} />
                  </span>
                  <span>{pct(natural * 10_000)}</span>
                  <strong>
                    {pct(current)}
                    <small>natural {pct(natural * 10_000)}</small>
                  </strong>
                </div>
              );
            })}
          </div>
          <PanelFooter>
            <p>The characteristics overlap, so they do not add up.</p>
            {coverage}
          </PanelFooter>
        </section>
      )}
    </>
  );
}

function comparisonLabel(
  family: keyof typeof families,
  label: string,
  draft?: LinesDraft,
): string {
  if (
    (family === "patterns" ||
      family === "experiences" ||
      family === "losing-grids") &&
    /^[a-f0-9]{64}$/u.test(label)
  ) {
    return label.slice(0, 10);
  }
  if (family === "multiline") return "Several credited lines on one grid";
  if (family === "features") return modePathLabel(label.split(" / "), draft);
  const reel = /^(reel \d+)\s*[:·]\s*(.+)$/iu.exec(label);
  if (reel?.[1] && reel[2])
    return (
      displayId(reel[1]) +
      " · " +
      (matchSymbol(reel[2], draft)?.name ?? reel[2])
    );
  return label;
}

function NaturalView({
  report,
  analysis,
  selection,
  payout,
  draft,
  coverage,
}: {
  report: Breakdown;
  coverage: ReactNode;
  analysis: Analysis;
  selection: SampleSelection;
  payout: string;
  draft: LinesDraft | undefined;
}) {
  const [compare, setCompare] = useState(false);
  if (!payout || !report.seeds) {
    return (
      <section className="breakdown-panel">
        <EmptyBreakdown
          title={
            payout
              ? "No retained seeds at this payout"
              : "Choose an exact payout"
          }
        >
          Natural and retained rounds are compared within one payout at a time.
        </EmptyBreakdown>
        <PanelFooter>{coverage}</PanelFooter>
      </section>
    );
  }
  const label = multiplier(BigInt(payout));
  const index = rangeIndexFor(BigInt(payout), analysis.wager);
  if (compare) {
    return (
      <NaturalComparison
        selection={selection}
        payout={payout}
        seeds={report.seeds}
        color={bucketColor(index)}
        draft={draft}
        coverage={coverage}
      />
    );
  }
  return (
    <section className="breakdown-panel">
      <EmptyBreakdown
        showIcon
        title={"Compare " + label + " with natural play"}
        action={
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setCompare(true)}
          >
            Compare natural draws
          </button>
        }
      >
        Studio draws 1,024 independent natural rounds, keeps the ones that pay{" "}
        {label}, and compares them with the {report.seeds.toLocaleString()}{" "}
        {report.seeds === 1 ? "retained seed" : "retained seeds"}.
      </EmptyBreakdown>
      <PanelFooter>{coverage}</PanelFooter>
    </section>
  );
}

export function Diversity({
  report,
  coverage,
  analysis,
  selection,
  payout,
  selected,
  onSelectRange,
  onSelectExperience,
  draft,
}: {
  report: Breakdown;
  coverage: ReactNode;
  analysis: Analysis;
  selection: SampleSelection;
  payout: string;
  selected: BreakdownSelectionState;
  onSelectRange: (index: number) => void;
  onSelectExperience: (fingerprint: string) => void;
  draft: LinesDraft | undefined;
}) {
  const poolView = selected.poolView ?? "ranges";
  if (poolView === "natural") {
    return (
      <NaturalView
        report={report}
        coverage={coverage}
        analysis={analysis}
        selection={selection}
        payout={payout}
        draft={draft}
      />
    );
  }
  const pct = (count: number) =>
    report.seeds > 0
      ? compact.format((100 * count) / report.seeds) + "% of seeds"
      : undefined;
  const footer = (
    <PanelFooter>
      <p>
        Different seeds can reveal the same grids. Patterns track winning paths
        and positions. Experiences include grids, awards and round progression.
      </p>
      {coverage}
    </PanelFooter>
  );
  return (
    <>
      <Facts
        figures
        items={[
          {
            label: "Distinct seeds",
            value: report.seeds.toLocaleString(),
            detail: payout ? "at this payout" : "retained in this pool",
          },
          {
            label: "Distinct grids",
            value: report.grids.toLocaleString(),
            detail: pct(report.grids),
          },
          {
            label: "Distinct patterns",
            value: report.patterns.toLocaleString(),
            detail: "of wins and positions",
          },
          {
            label: "Distinct experiences",
            value: report.experiences.length.toLocaleString(),
            detail: pct(report.experiences.length),
          },
        ]}
      />
      {poolView === "experiences" ? (
        <Experiences
          report={report}
          selected={selected.selectedExperience}
          select={onSelectExperience}
          footer={footer}
        />
      ) : (
        <Ranges
          analysis={analysis}
          selected={selected.selectedPoolRange}
          select={onSelectRange}
          footer={footer}
        />
      )}
    </>
  );
}

function Ranges({
  analysis,
  selected,
  select,
  footer,
}: {
  footer: ReactNode;
  analysis: Analysis;
  selected: number;
  select: (index: number) => void;
}) {
  const counts = rangeSeedCounts(analysis);
  const ranges = rangesForWager(analysis.wager);
  const items = ranges.map(({ label }, index) => {
    const range = analysis.final.ranges[index];
    const seeds = counts[index] ?? 0;
    return {
      label,
      seeds,
      color: bucketColor(index),
      payouts: range?.returns.length ?? 0,
      chance: range?.probability,
    };
  });
  return (
    <section className="breakdown-panel">
      <PanelHeading
        title="Variety within payouts"
        detail="Where the seeds are, and where the chance is"
      />
      <div className="breakdown-chart breakdown-twin">
        <small>Seeds</small>
        <Stack
          segments={items.map((item) => ({ ...item, weight: item.seeds }))}
        />
        <small>Chance</small>
        <Stack
          segments={items.map((item) => ({
            ...item,
            weight: item.chance ? approximate(item.chance) : 0,
          }))}
        />
      </div>
      <div className="breakdown-rows breakdown-range-rows">
        <RowHead labels={["Range", "Seeds", "Exact payouts", "Chance"]} />
        {items.map(({ label, seeds, color, chance, payouts }, index) => {
          const probability = chance ? <Exact value={chance} /> : "—";
          return (
            <DataRow
              key={label}
              selected={index === selected}
              onSelect={() => select(index)}
            >
              <RowName
                title={label}
                icon={<Swatch color={color} />}
                detail={
                  <>
                    {probability} chance · {payouts}{" "}
                    {payouts === 1 ? "payout" : "payouts"}
                  </>
                }
              />
              <strong>{seeds.toLocaleString()}</strong>
              <span>{payouts}</span>
              <span>{probability}</span>
            </DataRow>
          );
        })}
      </div>
      {footer}
    </section>
  );
}

export function rankExperiences(experiences: Breakdown["experiences"]) {
  return [...experiences].sort(
    (a, b) =>
      b.events.length - a.events.length ||
      approximate(b.chance) - approximate(a.chance) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
}

function Experiences({
  report,
  selected,
  select,
  footer,
}: {
  footer: ReactNode;
  report: Breakdown;
  selected: string | undefined;
  select: (fingerprint: string) => void;
}) {
  const [limit, setLimit] = useState(8);
  const experiences = useMemo(
    () => rankExperiences(report.experiences),
    [report.experiences],
  );
  const active =
    experiences.find(({ fingerprint }) => fingerprint === selected) ??
    experiences[0];
  const max = experiences.reduce(
    (largest, item) => Math.max(largest, approximate(item.chance)),
    0,
  );
  return (
    <section className="breakdown-panel">
      <PanelHeading
        title="Experience concentration"
        detail="Most retained seeds first"
      />
      {experiences.length === 0 ? (
        <EmptyBreakdown title="No retained experiences">
          Choose a payout with retained seeds.
        </EmptyBreakdown>
      ) : (
        <div className="breakdown-rows breakdown-experience-rows">
          <RowHead
            labels={["Experience", "Seeds", "Assigned probability", "Chance"]}
          />
          {experiences.slice(0, limit).map((item) => (
            <DataRow
              key={item.fingerprint}
              selected={item === active}
              onSelect={() => select(item.fingerprint)}
            >
              <RowName
                title={<code>{item.fingerprint.slice(0, 10)}</code>}
                id={item.fingerprint}
                detail={
                  item.events.length +
                  (item.events.length === 1 ? " seed" : " seeds")
                }
              />
              <span>{item.events.length.toLocaleString()}</span>
              <Bar
                width={max > 0 ? (100 * approximate(item.chance)) / max : 0}
                color={item === active ? "var(--color-foreground)" : neutral}
              />
              <strong>
                <Exact value={item.chance} digits={4} />
              </strong>
            </DataRow>
          ))}
        </div>
      )}
      {experiences.length > limit && (
        <div className="breakdown-more">
          <button
            type="button"
            className="button"
            onClick={() => setLimit((n) => n + 8)}
          >
            Show more experiences
          </button>
        </div>
      )}
      {footer}
    </section>
  );
}

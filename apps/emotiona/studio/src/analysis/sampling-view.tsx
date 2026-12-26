import { dialogClassName } from "@slotbench/ui/dialog";
import {
  Panel,
  PanelBody,
  PanelFooter,
  PanelHeader,
  panelClassName,
} from "@slotbench/ui/panel";
import { Button, buttonClassName } from "@slotbench/ui/button";
import { Field, SelectField } from "@slotbench/ui/field";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnalyzeViewActions } from "../model/analyze-actions";
import type { StudioDraft } from "../model/draft";
import type { StageAction, StageActions } from "../model/registry";
import { Skeleton } from "@slotbench/ui/skeleton";
import { ChevronDownIcon } from "../stage-kit/icons";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { useStageInspector } from "../stage-kit/inspector-slot";
import { emitTourEvent } from "../stage-kit/signals";
import type { Analysis } from "./evidence";
import { analyzeSecondaryAction } from "./sample-actions";
import { approximate, wager } from "./report";
import { NaturalReason, naturalReason } from "./natural-reason";
import {
  checkpoints,
  describeSessions,
  freshSeed,
  readSample,
  seedPattern,
  type Draw,
  type SampleSelection,
  type SampleSource,
} from "./sampling";
import { useDismissable } from "../stage-kit/dismissal";

const sessionCount = 100;
const sessionLengths = [10, 25, 50, 100];
const sampleSizes = [100, 250, 500, 1000, 2500, 5000, 10000];
const percentiles = [
  ["Lowest", 0.01],
  ["5th", 0.05],
  ["Median", 0.5],
  ["95th", 0.95],
  ["Highest", 1],
] as const;
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const percentage = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});
const percent = (value: number) => `${percentage.format(value * 100)}%`;
const units = (value: bigint) => {
  const absolute = value < 0n ? -value : value;
  const decimals = (absolute % wager)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  return `${value < 0n ? "−" : ""}${format.format(absolute / wager)}${decimals ? `.${decimals}` : ""}×`;
};
const sourceLabel = (source: SampleSource) =>
  source === "natural" ? "Natural rules" : "Final weighted pool";

type RecordedSample = {
  readonly source: SampleSource;
  readonly seed: string;
  readonly size: number;
  readonly wagerCost: bigint;
  readonly draws: readonly Draw[];
};

export type SessionReplayState = {
  readonly sample: RecordedSample;
  readonly described: ReturnType<typeof describeSessions>;
  readonly rank: number;
  readonly round: number;
};

export type ConvergenceInspectorState = {
  readonly sample: RecordedSample;
  readonly values: ReturnType<typeof checkpoints>;
  readonly cursor: number;
  readonly exact: number | null;
};

function shortCheckpointLabel(rounds: number): string {
  if (rounds >= 1_000_000) {
    const m = rounds / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}m`;
  }
  if (rounds >= 1000) {
    const k = rounds / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(rounds);
}

function signedPoints(delta: number): string {
  const formatted = format.format(Math.abs(delta));
  if (delta > 0) return `+${formatted} pp`;
  if (delta < 0) return `−${formatted} pp`;
  return "+0 pp";
}

function selectedRankedSession(state: SessionReplayState) {
  const percentile = percentiles[state.rank]?.[1] ?? 0.5;
  const { ranked } = state.described;
  return ranked[Math.ceil(ranked.length * percentile) - 1] ?? null;
}

function KeyValueRows({
  rows,
}: {
  rows: readonly (readonly [string, string | number])[];
}) {
  return (
    <div className="analysis-kv-list">
      {rows.map(([label, value]) => (
        <div key={label} className="analysis-kv-row">
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

export type CheckpointPlotPoint = {
  readonly label: string;
  readonly value: number;
  readonly lower?: number;
  readonly upper?: number;
};

function usePlotSize(defaultHeight: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [{ width, height }, setSize] = useState({
    width: 410,
    height: defaultHeight,
  });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      if (next.width > 0 && next.height > 0) {
        setSize((current) =>
          current.width === next.width && current.height === next.height
            ? current
            : next,
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width, height };
}

export function CheckpointLinePlot({
  label,
  points,
  reference,
  cursor,
  onSelect,
  traceKey,
}: {
  label: string;
  points: readonly CheckpointPlotPoint[];
  reference: number | null;
  cursor: number;
  onSelect?: (index: number) => void;
  traceKey?: string;
}) {
  const { ref, width, height } = usePlotSize(186);
  if (!points.length) return null;
  const allValues = points.flatMap(
    ({ value, lower = value, upper = value }) => [value, lower, upper],
  );
  if (reference !== null) allValues.push(reference);
  const rawHi = Math.max(...allValues);
  const rawLo = Math.min(...allValues);
  const hi = rawHi === rawLo ? rawHi + 1 : rawHi;
  const lo = rawHi === rawLo ? rawLo - 1 : rawLo;
  const ticks = [hi, (hi + lo) / 2, lo].map((value) => ({
    value,
    label: `${value.toFixed(1)}%`,
  }));
  // Reserve space for the tabular axis labels and the gap before the plot.
  const start = Math.max(48, ...ticks.map((tick) => tick.label.length * 8 + 8));
  const end = width - 18;
  const x = (index: number) =>
    points.length === 1
      ? (start + end) / 2
      : start + (index * (end - start)) / (points.length - 1);
  const base = height - 31;
  const y = (value: number) => base - ((value - lo) * (base - 14)) / (hi - lo);
  const hasBand = points.some(
    ({ value, lower = value, upper = value }) =>
      upper !== value || lower !== value,
  );
  const upperBand = points.map(
    (point, index) => `${x(index)},${y(point.upper ?? point.value)}`,
  );
  const lowerBand = points
    .map((point, index) => `${x(index)},${y(point.lower ?? point.value)}`)
    .reverse();
  const polyPoints = points
    .map((point, index) => `${x(index)},${y(point.value)}`)
    .join(" ");
  return (
    <svg
      ref={ref}
      className="analysis-plot-deep"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
    >
      {ticks.map((tick, index) => (
        <g key={index}>
          <path
            d={`M${start} ${y(tick.value)}H${end}`}
            stroke="var(--color-line-strong)"
            fill="none"
          />
          <text
            x={start - 7}
            y={y(tick.value) + 4}
            fontSize="var(--text-label)"
            fill="var(--color-muted)"
            textAnchor="end"
          >
            {tick.label}
          </text>
        </g>
      ))}
      {hasBand && (
        <polygon
          className="analysis-plot-band"
          points={upperBand.concat(lowerBand).join(" ")}
          fill="var(--color-foreground)"
        />
      )}
      {reference !== null && (
        <path
          className="analysis-plot-target"
          d={`M${start} ${y(reference)}H${end}`}
          stroke="var(--color-foreground)"
          strokeDasharray="4 4"
          fill="none"
        />
      )}
      <polyline
        key={traceKey}
        className="analysis-plot-trajectory"
        points={polyPoints}
        fill="none"
        stroke="var(--color-foreground)"
        strokeWidth="2.7"
      />
      {points.map((point, index) => {
        const active = index === cursor;
        return (
          <g key={`${point.label}-${index}`}>
            <circle
              className={
                active
                  ? "analysis-plot-dot analysis-plot-dot-active"
                  : "analysis-plot-dot"
              }
              cx={x(index)}
              cy={y(point.value)}
              r={active ? 6 : 3.5}
              fill="var(--color-foreground)"
              style={onSelect ? { cursor: "pointer" } : undefined}
              onClick={onSelect ? () => onSelect(index) : undefined}
            />
            <text
              x={x(index)}
              y={height - 10}
              fontSize="var(--text-label)"
              fill="var(--color-secondary)"
              textAnchor="middle"
            >
              {point.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function SessionPlot({
  path,
  round,
  traceKey,
  contextPaths,
}: {
  path: readonly bigint[];
  round: number;
  traceKey: string;
  contextPaths: readonly (readonly bigint[])[];
}) {
  const { ref, width } = usePlotSize(112);
  const toUnits = (value: bigint) => Number(value) / Number(wager);
  const values = [path, ...contextPaths].flatMap((trace) => trace.map(toUnits));
  const min = Math.min(-1, ...values);
  const max = Math.max(1, ...values);
  const x = (index: number) =>
    48 + ((width - 62) * index) / Math.max(1, path.length - 1);
  const y = (value: number) => 104 - (94 * (value - min)) / (max - min);
  const tracePoints = (trace: readonly bigint[]) =>
    trace.map((value, index) => `${x(index)},${y(toUnits(value))}`).join(" ");
  return (
    <svg
      ref={ref}
      className="analysis-plot analysis-plot-session"
      role="img"
      aria-label="Cumulative net return by paid round"
      viewBox={`0 0 ${width} 112`}
    >
      {[max, 0, min].map((tick) => (
        <g key={tick}>
          <line
            className={tick === 0 ? "analysis-plot-zero" : "sample-chart-grid"}
            x1={48}
            x2={width}
            y1={y(tick)}
            y2={y(tick)}
          />
          <text
            className="sample-chart-tick"
            x={42}
            y={y(tick) + 3}
            textAnchor="end"
          >
            {format.format(tick)}×
          </text>
        </g>
      ))}
      {contextPaths.map((trace, index) => (
        <polyline
          key={index}
          className="analysis-session-trace"
          points={tracePoints(trace)}
        />
      ))}
      <polyline
        key={traceKey}
        className="analysis-plot-estimate analysis-plot-draw"
        pathLength={1}
        points={tracePoints(path)}
      />
      <circle
        className="sample-replay-dot"
        cx={x(round)}
        cy={y(toUnits(path[round] ?? 0n))}
        r={4.5}
      />
    </svg>
  );
}

function SelectedRunFacts({ analysis }: { analysis: Analysis }) {
  const { final, natural, retained } = analysis;
  const deviation = final.standardDeviation;
  return (
    <section aria-label="Selected run">
      <h3 className="ui-label">Selected run</h3>
      <KeyValueRows
        rows={[
          [
            final.mean ? "Final RTP" : "Assigned RTP",
            percent(approximate(final.rtp)),
          ],
          ...(natural.method === "enumerated"
            ? [
                [
                  "Natural RTP",
                  percent(approximate(natural.summary.rtp)),
                ] as const,
              ]
            : []),
          [
            final.mean ? "Hit rate" : "Assigned hit probability",
            final.hit ? percent(approximate(final.hit)) : "—",
          ],
          [
            "Std. deviation",
            deviation
              ? `${percentage.format(deviation.coefficient * 10 ** deviation.exponent)}×`
              : "—",
          ],
          ["Retained seeds", format.format(retained)],
        ]}
      />
      <NaturalReason natural={natural} />
    </section>
  );
}

export function SessionReplayInspector({
  state,
  analysis,
}: {
  state: SessionReplayState | null;
  analysis: Analysis;
}) {
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Session replay</h2>
        <p>
          Run a session sample to replay individual rounds and inspect
          drawdowns, streaks, and largest awards.
        </p>
        <SelectedRunFacts analysis={analysis} />
      </div>
    );
  }
  const selected = selectedRankedSession(state);
  if (!selected) return null;
  const { sample, round } = state;
  const roundWager = sample.wagerCost;
  const draw = selected.draws[round - 1];
  const net = selected.path[round] ?? 0n;
  const realizedSoFar =
    (Number(net) + round * Number(roundWager)) / (round * Number(roundWager));
  return (
    <div className="analysis-inspector-body">
      <h2>Session #{selected.id}</h2>
      <p>
        {percentiles[state.rank]?.[0]} of {state.described.ranked.length} ·{" "}
        {sample.size} rounds · {sourceLabel(sample.source)}
      </p>
      <div className="sample-wells">
        <KeyValueRows
          rows={[
            ["Net", units(selected.net)],
            ["Largest win", units(selected.largest)],
            [
              "RTP",
              percent(
                Number(selected.total) / (sample.size * Number(roundWager)),
              ),
            ],
          ]}
        />
      </div>
      <p>At round {round}</p>
      <KeyValueRows
        rows={[
          ["Round", `${round} of ${sample.size}`],
          ["Last award", units(draw?.payout ?? 0n)],
          ["Net so far", units(net)],
          ["Realized RTP", percent(realizedSoFar)],
          ["Feature entries", draw?.featureEntries ?? 0],
        ]}
      />
      <div className="studio-preview-line">
        <h3>Full session</h3>
        <p>All {sample.size} rounds</p>
        <KeyValueRows
          rows={[
            ["Max drawdown", units(selected.drawdown)],
            ["Longest loss run", selected.longestLoss],
            ["Longest profit streak", selected.longestWin],
            ["Rounds with features", selected.featureRounds],
            ["Feature entries", selected.featureEntries],
          ]}
        />
      </div>
      <p className="analysis-hint">
        Drawdown measures the largest drop from a prior peak, starting at zero.
        A loss returns less than {units(roundWager)} and a profit returns more
        than {units(roundWager)}. Each round is drawn independently from the
        selected distribution.
      </p>
    </div>
  );
}

function SessionResultsBody({
  state,
  onRankChange,
  onRoundChange,
}: {
  state: SessionReplayState;
  onRankChange: (rank: number) => void;
  onRoundChange: (round: number) => void;
}) {
  const selected = selectedRankedSession(state);
  if (!selected) return null;
  const { sample, described, rank, round } = state;
  const { ranked } = described;
  const draw = selected.draws[round - 1];
  const net = selected.path[round] ?? 0n;
  const examples = percentiles.flatMap(([name, fraction], index) => {
    const session = ranked[Math.ceil(ranked.length * fraction) - 1];
    return session ? [{ name, index, session }] : [];
  });
  return (
    <>
      <Panel className="sample-chart" data-tour="analyze-sessions-controls">
        <PanelHeader>
          <h3 className="ui-heading">Net return by round</h3>
          <div className="sample-legend sample-desktop">
            <span data-key="line">Session #{selected.id}</span>
            <span data-key="faded-line">Other ranks</span>
          </div>
        </PanelHeader>
        <PanelBody>
          <SessionPlot
            path={selected.path}
            round={round}
            traceKey={`${sample.seed}-${sample.source}-${sample.size}-${selected.id}`}
            contextPaths={examples
              .filter(({ index }) => index !== rank)
              .map(({ session }) => session.path)}
          />
          <div className="sample-legend sample-phone">
            <span data-key="line">Session #{selected.id}</span>
            <span data-key="faded-line">Other ranks</span>
          </div>
          <div className="session-replay-controls">
            <span className="ui-label">
              Round {round} of {sample.size}
            </span>
            <input
              className="analysis-replay-slider"
              aria-label="Replay round"
              type="range"
              min={1}
              max={sample.size}
              value={round}
              onChange={(event) =>
                onRoundChange(event.currentTarget.valueAsNumber)
              }
            />
            <span aria-live="polite">
              Award <strong>{units(draw?.payout ?? 0n)}</strong> · Net{" "}
              <strong>{units(net)}</strong>
            </span>
          </div>
        </PanelBody>
      </Panel>
      <div className={panelClassName({ className: "sample-rows" })}>
        <PanelHeader className="sample-phone">
          <h3 className="ui-heading">Sessions</h3>
          <span className="ui-label">by ending balance</span>
        </PanelHeader>
        <table aria-label="Sessions by ending balance">
          <thead>
            <tr>
              <th scope="col">Session by ending balance</th>
              <th scope="col">Net</th>
              <th scope="col">RTP</th>
              <th scope="col">Largest win</th>
              <th scope="col">Drawdown</th>
              <th scope="col">Feature rounds</th>
            </tr>
          </thead>
          <tbody>
            {examples.map(({ name, index, session }) => {
              const rtp = percent(
                Number(session.total) /
                  (sample.size * Number(sample.wagerCost)),
              );
              return (
                <tr key={name} data-selected={rank === index}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-pressed={rank === index}
                      onClick={() => onRankChange(index)}
                    >
                      <span>
                        <strong>{name}</strong> <small>#{session.id}</small>
                      </span>
                      <small className="sample-phone">
                        RTP {rtp} · Largest win {units(session.largest)}
                      </small>
                    </button>
                  </th>
                  <td>
                    <strong>{units(session.net)}</strong>
                    <span
                      className="sample-phone session-row-arrow"
                      aria-hidden="true"
                    >
                      <ChevronDownIcon />
                    </span>
                  </td>
                  <td>{rtp}</td>
                  <td>{units(session.largest)}</td>
                  <td>{units(session.drawdown)}</td>
                  <td>{session.featureRounds}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SessionAggregateCard({
  state,
  analysis,
}: {
  state: SessionReplayState;
  analysis: Analysis;
}) {
  const { sample, described } = state;
  const { ranked, total, ahead, withLargeAward, withFeature } = described;
  const largeLabel = units(100n * sample.wagerCost);
  const distribution =
    sample.source === "final"
      ? analysis.final
      : analysis.natural.method === "enumerated"
        ? analysis.natural.summary
        : null;
  const figures = [
    [
      "Realized RTP",
      percent(Number(total) / (sample.draws.length * Number(sample.wagerCost))),
      distribution?.mean
        ? `known ${percent(approximate(distribution.mean))}`
        : `${format.format(sample.draws.length)} paid rounds`,
    ],
    [
      "Ended ahead",
      percent(ahead / ranked.length),
      `${ahead} of ${ranked.length} sessions`,
    ],
    [
      `Included a ${largeLabel}+ award`,
      percent(withLargeAward / ranked.length),
      `${withLargeAward} of ${ranked.length} sessions`,
    ],
    [
      "Included a feature entry",
      percent(withFeature / ranked.length),
      `${withFeature} of ${ranked.length} sessions`,
    ],
  ] as const;
  return (
    <Panel
      className="session-vitals"
      aria-label={`Across ${ranked.length} simulated sessions`}
    >
      <div className="analysis-kv-list">
        {figures.map(([label, figure, context]) => (
          <div key={label} className="analysis-kv-row">
            <span>{label}</span>
            <strong>{figure}</strong>
            <small className="ui-label">{context}</small>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function ConvergenceInspector({
  state,
  onOpenOverview,
  analysis,
}: {
  state: ConvergenceInspectorState | null;
  analysis: Analysis;
  onOpenOverview: () => void;
}) {
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Convergence</h2>
        <p>
          Run a cumulative sample to inspect checkpoint RTP estimates and
          approximate 95% confidence intervals.
        </p>
        <SelectedRunFacts analysis={analysis} />
      </div>
    );
  }
  const current = state.values[state.cursor];
  if (!current) return null;
  const { sample, exact } = state;
  const distribution =
    sample.source === "final"
      ? analysis.final
      : analysis.natural.method === "enumerated"
        ? analysis.natural.summary
        : null;
  const tail = distribution?.ranges.at(-1)?.probability;
  const lower =
    current.halfWidth === null
      ? "—"
      : percent(current.mean - current.halfWidth);
  const upper =
    current.halfWidth === null
      ? "—"
      : percent(current.mean + current.halfWidth);
  // Without a known natural RTP there is nothing to measure the error against.
  const errorUnknown = exact === null && sample.source === "natural";
  return (
    <div className="analysis-inspector-body">
      <h2>{format.format(current.rounds)} rounds</h2>
      <p>Estimated {sample.source === "natural" ? "natural" : "final"} RTP</p>
      <div className="analysis-out">{percent(current.mean)}</div>
      <div className="sample-wells">
        <KeyValueRows
          rows={[
            ["Lower", lower],
            ["Upper", upper],
            ...(errorUnknown
              ? []
              : [
                  [
                    "Error",
                    exact === null
                      ? "—"
                      : signedPoints((current.mean - exact) * 100),
                  ] as const,
                ]),
          ]}
        />
      </div>
      <KeyValueRows
        rows={[
          [
            "Sample standard error",
            current.standardError === null
              ? "—"
              : `${(current.standardError * 100).toFixed(2)} pp`,
          ],
        ]}
      />
      <KeyValueRows
        rows={[
          ["Known RTP", exact === null ? "Not available" : percent(exact)],
          [
            `Awards of ${units(100n * sample.wagerCost)} or more`,
            current.largeAwards,
          ],
          [
            "Expected at this size",
            tail
              ? format.format(current.rounds * approximate(tail))
              : "Not available",
          ],
        ]}
      />
      <p className="analysis-hint">
        The interval is a normal approximation at each checkpoint of one growing
        sample. Rare payouts can shift early estimates and make the interval
        unreliable.
      </p>
      <p className="analysis-hint">
        Known natural RTP comes from exact enumeration when available. The final
        weighted pool has its own distribution.
      </p>
      <Button
        type="button"
        variant="secondary"
        wrap
        className="studio-preview-full"
        onClick={onOpenOverview}
      >
        Compare distributions
      </Button>
    </div>
  );
}

function ConvergenceResults({
  state,
  natural,
  onInspect,
}: {
  natural: Analysis["natural"];
  state: ConvergenceInspectorState;
  onInspect: (cursor: number) => void;
}) {
  const { sample, values, cursor, exact } = state;
  const errorUnknown = exact === null && sample.source === "natural";
  return (
    <div
      className="sample-convergence-results"
      data-tour="analyze-convergence-panels"
    >
      <Panel className="sample-chart" data-tour="analyze-convergence">
        <PanelHeader>
          <h3 className="ui-heading">RTP estimate by rounds played</h3>
        </PanelHeader>
        <PanelBody>
          <CheckpointLinePlot
            label="Cumulative RTP estimate and pointwise uncertainty by paid rounds"
            points={values.map(({ rounds, mean, halfWidth }) => ({
              label: shortCheckpointLabel(rounds),
              value: mean * 100,
              ...(halfWidth === null
                ? {}
                : {
                    lower: (mean - halfWidth) * 100,
                    upper: (mean + halfWidth) * 100,
                  }),
            }))}
            reference={exact === null ? null : exact * 100}
            cursor={cursor}
            onSelect={onInspect}
            traceKey={`${sample.seed}-${sample.source}-${sample.size}`}
          />
          <div className="sample-legend">
            <span data-key="line">Estimate</span>
            <span data-key="faded-swatch">Approx. 95% interval</span>
            {exact !== null && (
              <span data-key="dashed-line">Known {percent(exact)}</span>
            )}
          </div>
        </PanelBody>
      </Panel>
      <div className={panelClassName({ className: "sample-rows" })}>
        <table aria-label="Convergence checkpoints">
          <thead>
            <tr>
              <th scope="col">Rounds</th>
              <th scope="col">Estimated RTP</th>
              <th scope="col">Approx. 95% interval</th>
              {!errorUnknown && <th scope="col">Error</th>}
              <th scope="col">{units(100n * sample.wagerCost)}+ awards</th>
            </tr>
          </thead>
          <tbody>
            {values
              .map(({ rounds, mean, halfWidth, largeAwards }, index) => {
                const interval =
                  halfWidth === null
                    ? "—"
                    : `${percent(mean - halfWidth)} to ${percent(mean + halfWidth)}`;
                return (
                  <tr key={rounds} data-selected={cursor === index}>
                    <th scope="row">
                      <button
                        type="button"
                        aria-pressed={cursor === index}
                        onClick={() => onInspect(index)}
                      >
                        <strong>{format.format(rounds)} rounds</strong>
                        <small className="sample-phone">{interval}</small>
                      </button>
                    </th>
                    <td>
                      <strong>{percent(mean)}</strong>
                    </td>
                    <td>{interval}</td>
                    {!errorUnknown && (
                      <td>
                        {exact === null
                          ? "—"
                          : signedPoints((mean - exact) * 100)}
                      </td>
                    )}
                    <td>{format.format(largeAwards)}</td>
                  </tr>
                );
              })
              .reverse()}
          </tbody>
        </table>
        {errorUnknown && naturalReason(natural) && (
          <PanelFooter>
            <NaturalReason
              natural={natural}
              lead="No error column, because natural RTP is unknown."
            />
          </PanelFooter>
        )}
      </div>
    </div>
  );
}

export function SampleRunDetails({
  state,
}: {
  state: SessionReplayState | ConvergenceInspectorState | null;
}) {
  if (!state) return null;
  const { sample } = state;
  return (
    <KeyValueRows
      rows={[
        ["Sample source", sourceLabel(sample.source)],
        ["Paid rounds", format.format(sample.draws.length)],
        ["Cost per round", units(sample.wagerCost)],
        ["Sample seed", sample.seed],
      ]}
    />
  );
}

export function SamplingView({
  selection,
  analysis,
  view,
  hidden,
  sessionState,
  onSessionStateChange,
  convergenceState,
  onConvergenceStateChange,
  onInspectResult,
  studioDraft,
  review,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  view: "Sessions" | "Convergence";
  hidden: boolean;
  sessionState?: SessionReplayState | null;
  onSessionStateChange?: (state: SessionReplayState | null) => void;
  convergenceState?: ConvergenceInspectorState | null;
  onConvergenceStateChange?: (state: ConvergenceInspectorState | null) => void;
  onInspectResult?: () => void;
  studioDraft?: StudioDraft<unknown> | undefined;
  review?: StageAction | undefined;
}) {
  const phone = usePhoneLayout();
  const { openInspector } = useStageInspector();
  const [editing, setEditing] = useState(false);
  const editorShown = useDismissable(editing, () => setEditing(false));
  const [localSession, setLocalSession] = useState<SessionReplayState | null>(
    null,
  );
  const activeSession =
    sessionState === undefined ? localSession : sessionState;
  const setSession = useCallback(
    (next: SessionReplayState | null) => {
      setLocalSession(next);
      onSessionStateChange?.(next);
    },
    [onSessionStateChange],
  );
  const sessions = view === "Sessions";
  const [source, setSource] = useState<SampleSource>("natural");
  const [size, setSize] = useState(sessions ? 25 : 5000);
  const [seed, setSeed] = useState("");
  const [localConvergence, setLocalConvergence] =
    useState<ConvergenceInspectorState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      const controller = request.current;
      if (!controller) return;
      request.current = null;
      controller.abort();
      setPending(false);
    },
    [],
  );

  const activeConvergence =
    convergenceState !== undefined ? convergenceState : localConvergence;
  const setConvergence = useCallback(
    (next: ConvergenceInspectorState | null) => {
      setLocalConvergence(next);
      onConvergenceStateChange?.(next);
    },
    [onConvergenceStateChange],
  );
  const sample = sessions
    ? (activeSession?.sample ?? null)
    : (activeConvergence?.sample ?? null);

  const run = useCallback(
    async (nextSeed: string) => {
      if (request.current) return;
      const controller = new AbortController();
      request.current = controller;
      setSeed(nextSeed);
      if (sessions) {
        setSession(null);
      } else {
        setConvergence(null);
      }
      setError(null);
      setPending(true);
      try {
        const draws = await readSample(
          selection,
          source,
          nextSeed,
          sessions ? sessionCount * size : size,
          controller.signal,
          { cap: analysis.cap, policy: analysis.maximumReturn?.policy },
        );
        if (!controller.signal.aborted) {
          const recorded: RecordedSample = {
            source,
            size,
            seed: nextSeed,
            wagerCost: analysis.wager,
            draws,
          };
          if (sessions) {
            setSession({
              sample: recorded,
              described: describeSessions(draws, size, analysis.wager),
              rank: 2,
              round: size,
            });
          } else {
            const values = checkpoints(
              draws,
              sampleSizes.filter((rounds) => rounds <= size),
              analysis.wager,
            );
            const distribution =
              source === "final"
                ? analysis.final
                : analysis.natural.method === "enumerated"
                  ? analysis.natural.summary
                  : null;
            const exact = distribution?.mean
              ? approximate(distribution.mean)
              : null;
            setConvergence({
              sample: recorded,
              values,
              cursor: Math.max(0, values.length - 1),
              exact,
            });
          }
        }
      } catch (issue) {
        if (!controller.signal.aborted)
          setError(issue instanceof Error ? issue.message : "Sampling failed.");
      } finally {
        if (request.current === controller) {
          request.current = null;
          setPending(false);
        }
      }
    },
    [analysis, selection, sessions, setConvergence, setSession, size, source],
  );

  const incomplete = analysis.final.missing.numerator > 0n;
  const ready = !pending && (source !== "final" || !incomplete);
  const validSeed = !seed || seedPattern.test(seed);
  const repeatSetup = Boolean(
    sample &&
    seed.toLowerCase() === sample.seed.toLowerCase() &&
    source === sample.source &&
    size === sample.size,
  );
  const runAgain = useCallback(() => {
    if (!ready || !validSeed) return;
    setEditing(false);
    void run(seed || freshSeed());
  }, [ready, validSeed, run, seed]);
  const newSample = useCallback(() => {
    if (!ready) return;
    setEditing(false);
    void run(freshSeed());
  }, [ready, run]);
  const tourId = sessions ? "analyze-sessions-run" : "analyze-convergence-run";
  const actions = useMemo<StageActions>(() => {
    const start = {
      label: pending ? "Drawing sample…" : "Run sample",
      onClick: runAgain,
      disabled: !ready || !validSeed,
      tourId,
    };
    const fresh = { label: "New sample", onClick: newSample, disabled: !ready };
    if (review && sample) {
      const { accessory } = analyzeSecondaryAction(fresh, "sample");
      return { primary: review, accessory };
    }
    return {
      primary: start,
      running: pending,
      ...(review ? analyzeSecondaryAction(review, "review") : {}),
    };
  }, [pending, ready, validSeed, tourId, runAgain, newSample, review, sample]);
  const badge = incomplete
    ? "Provisional pool"
    : sample
      ? sessions
        ? "Simulated"
        : "Estimated"
      : undefined;
  const subtitle =
    sample && sessions ? "100 sessions drawn from this run." : undefined;
  useAnalyzeViewActions(studioDraft, view, actions, badge, subtitle);

  const options = sessions ? sessionLengths : sampleSizes.slice(3);
  const fields = (
    <>
      <div className="sample-field">
        {phone && <span className="ui-label">Draw from</span>}
        <div className="ui-segments" role="group" aria-label="Sample source">
          <button
            type="button"
            aria-pressed={source === "natural"}
            disabled={pending}
            onClick={() => setSource("natural")}
          >
            Natural
          </button>
          <button
            type="button"
            aria-pressed={source === "final"}
            disabled={pending || incomplete}
            onClick={() => setSource("final")}
          >
            Final
          </button>
        </div>
      </div>
      <label className="sample-field">
        {phone && (
          <span className="ui-label">
            {sessions ? "Rounds per session" : "Largest sample"}
          </span>
        )}
        <SelectField
          aria-label={sessions ? "Rounds per session" : "Maximum sample size"}
          value={size}
          disabled={pending}
          onChange={(event) => setSize(Number(event.currentTarget.value))}
        >
          {options.map((rounds) => (
            <option key={rounds} value={rounds}>
              {!sessions && "Up to "}
              {format.format(rounds)} rounds
            </option>
          ))}
        </SelectField>
      </label>
      <label className="sample-seed">
        <span className="ui-label">{phone ? "Sample seed" : "Seed"}</span>
        <Field
          value={seed}
          aria-label="Sample seed"
          aria-invalid={!validSeed}
          disabled={pending}
          onChange={(event) => setSeed(event.currentTarget.value)}
          spellCheck={false}
          maxLength={64}
          placeholder="New each time"
        />
        {phone && (
          <small className="ui-label">Clear it to pick a new seed.</small>
        )}
      </label>
    </>
  );
  const invalidSeed = !validSeed && (
    <p role="alert">
      Enter 64 hexadecimal characters, or clear the field for a new seed.
    </p>
  );
  const sampleButton = (
    <Button
      type="submit"
      variant="secondary"
      disabled={!ready || !validSeed}
      data-tour={sample || !studioDraft ? tourId : undefined}
    >
      {repeatSetup ? "Run again" : "Run sample"}
    </Button>
  );
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    runAgain();
  };
  const roundCost = `${units(analysis.wager)} a round`;

  return (
    <section
      className="analysis-sampling sample-view"
      hidden={hidden}
      aria-label={view}
      data-tour={sessions ? "analyze-sessions-stage" : undefined}
    >
      {phone && sample ? (
        <Dialog.Root open={editorShown} onOpenChange={setEditing}>
          <div className={panelClassName({ className: "sample-setup" })}>
            <div className="sample-setup-summary">
              <span className="ui-label">
                {sessions
                  ? `100 sessions of ${sample.size} rounds`
                  : `One sample, up to ${format.format(sample.size)} rounds`}
              </span>
              <strong>
                {sourceLabel(sample.source)} · seed {sample.seed.slice(0, 8)}
              </strong>
            </div>
            <Dialog.Trigger
              className={buttonClassName({ variant: "secondary" })}
            >
              Edit
            </Dialog.Trigger>
          </div>
          <Dialog.Portal>
            <Dialog.Overlay
              className={dialogClassName({
                part: "backdrop",
                className: "studio-preview-sheet-scrim",
              })}
            />
            <Dialog.Content
              className="studio-preview ui-sheet studio-preview-sheet sample-edit-sheet"
              aria-describedby={undefined}
            >
              <div className="sample-sheet-header">
                <Dialog.Title className="ui-heading">Sample setup</Dialog.Title>
                <Dialog.Close
                  className={buttonClassName({ variant: "secondary" })}
                >
                  Close
                </Dialog.Close>
              </div>
              <form className="sample-form" onSubmit={submit}>
                {fields}
                {invalidSeed}
                {sampleButton}
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : (
        <div className={panelClassName({ className: "sample-setup" })}>
          <form className="sample-form" onSubmit={submit}>
            {fields}
            {sample || !studioDraft ? (
              sampleButton
            ) : (
              <span className="ui-label sample-cost">{roundCost}</span>
            )}
            {sample && (
              <Button type="button" variant="secondary" onClick={newSample}>
                New sample
              </Button>
            )}
          </form>
          {!studioDraft && <p className="ui-label">{roundCost}</p>}
          {invalidSeed}
          {incomplete && (
            <p className="ui-label">
              Provisional pool · Final sampling needs complete probability
              coverage.
            </p>
          )}
        </div>
      )}
      {pending && (
        <div
          className={panelClassName({ className: "sample-loading" })}
          role="status"
        >
          Drawing independent rounds…
          <Skeleton showIcon={false} rows={3} />
        </div>
      )}
      {error && (
        <div
          className={panelClassName({ className: "sample-empty" })}
          role="alert"
        >
          <h3 className="ui-heading">Could not draw the sample</h3>
          <p>{error}</p>
          <div className="sample-legend">
            <Button
              type="button"
              variant="secondary"
              onClick={runAgain}
              disabled={!ready || !validSeed}
            >
              Try again
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(error).catch(() => undefined)
              }
            >
              Copy details
            </Button>
          </div>
        </div>
      )}
      {!sample && !pending && !error && (
        <div className={panelClassName({ className: "sample-empty" })}>
          <h3 className="ui-heading">No sample yet</h3>
          <p>
            {sessions
              ? "Studio draws 100 independent sessions and ranks them by ending balance. Replay any of them round by round."
              : "Studio plays one growing sample and checks its average return at each step, from 100 rounds up. Compare the estimate and its interval with the known RTP."}
          </p>
        </div>
      )}
      {sample && !phone && (
        <p className="ui-label sample-recorded" aria-label="Recorded sample">
          {sessions ? "Simulated" : "Estimated"} · {sourceLabel(sample.source)}{" "}
          · {format.format(sample.size)}{" "}
          {sessions ? "rounds per session" : "rounds"} · seed{" "}
          <code title={sample.seed}>{sample.seed.slice(0, 8)}</code>
        </p>
      )}
      {sessions && activeSession && (
        <>
          <SessionAggregateCard state={activeSession} analysis={analysis} />
          <SessionResultsBody
            state={activeSession}
            onRankChange={(rank) => {
              setSession({
                ...activeSession,
                rank,
                round: activeSession.sample.size,
              });
              onInspectResult?.();
              openInspector();
              emitTourEvent({ type: "analyze:session-scrub" });
            }}
            onRoundChange={(round) => {
              setSession({ ...activeSession, round });
              emitTourEvent({ type: "analyze:session-scrub" });
            }}
          />
        </>
      )}
      {!sessions && activeConvergence && (
        <ConvergenceResults
          state={activeConvergence}
          natural={analysis.natural}
          onInspect={(cursor) => {
            setConvergence({ ...activeConvergence, cursor });
            onInspectResult?.();
            openInspector();
          }}
        />
      )}
    </section>
  );
}

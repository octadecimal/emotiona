import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { emitTourEvent } from "../stage-kit/signals";
import type { Analysis } from "./evidence";
import { approximate, wager } from "./report";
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
const percent = (value: number) => `${format.format(value * 100)}%`;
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
  if (!points.length) return null;
  const allValues = points.flatMap(
    ({ value, lower = value, upper = value }) => [value, lower, upper],
  );
  if (reference !== null) allValues.push(reference);
  const rawHi = Math.max(...allValues);
  const rawLo = Math.min(...allValues);
  const hi = rawHi === rawLo ? rawHi + 1 : rawHi;
  const lo = rawHi === rawLo ? rawLo - 1 : rawLo;
  const x = (index: number) =>
    points.length === 1 ? 221.5 : 48 + (index * 344) / (points.length - 1);
  const y = (value: number) => 165 - ((value - lo) * 140) / (hi - lo);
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
  const ticks = [hi, (hi + lo) / 2, lo];
  return (
    <svg
      className="analysis-plot-deep"
      role="img"
      aria-label={label}
      viewBox="0 0 410 201"
    >
      {ticks.map((tick, index) => (
        <g key={index}>
          <path d={`M48 ${y(tick)}H395`} stroke="#324054" fill="none" />
          <text
            x="41"
            y={y(tick) + 4}
            fontSize="11"
            fill="#a5b6cc"
            textAnchor="end"
          >
            {tick.toFixed(1)}
          </text>
        </g>
      ))}
      {hasBand && (
        <polygon
          className="analysis-plot-band"
          points={upperBand.concat(lowerBand).join(" ")}
          fill="#ab97f82c"
        />
      )}
      {reference !== null && (
        <path
          className="analysis-plot-target"
          d={`M48 ${y(reference)}H395`}
          stroke="#ffca81"
          strokeDasharray="4 4"
          fill="none"
        />
      )}
      <polyline
        key={traceKey}
        className="analysis-plot-trajectory"
        points={polyPoints}
        fill="none"
        stroke="#68e5ca"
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
              fill={active ? "#ffca81" : "#68e5ca"}
              style={onSelect ? { cursor: "pointer" } : undefined}
              onClick={onSelect ? () => onSelect(index) : undefined}
            />
            <text
              x={x(index)}
              y="188"
              fontSize="11"
              fill="#bfcadd"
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

type Point = { x: number; y: number; lower?: number; upper?: number };

function Plot({
  label,
  points,
  reference,
  cursor,
  variant = "convergence",
  traceKey,
}: {
  label: string;
  points: readonly Point[];
  reference: number | null;
  cursor: number;
  variant?: "session" | "convergence";
  traceKey?: string;
}) {
  const isSession = variant === "session";
  const values = points.flatMap(({ y, lower = y, upper = y }) => [
    y,
    lower,
    upper,
  ]);
  if (reference !== null) values.push(reference);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const min = isSession ? Math.min(-1, rawMin) : rawMin;
  const max = isSession ? Math.max(1, rawMax) : rawMax;
  const first = points[0]?.x ?? 0;
  const length = (points.at(-1)?.x ?? 0) - first || 1;
  const padX = isSession ? 8 : 10;
  const spanX = isSession ? 404 : 400;
  const height = isSession ? 165 : 160;
  const padTop = isSession ? 16 : 10;
  const spanY = isSession ? 130 : 140;
  const x = (value: number) => padX + (spanX * (value - first)) / length;
  const y = (value: number) =>
    min === max ? height / 2 : padTop + (spanY * (max - value)) / (max - min);
  const selected = points[cursor];
  const pathData = points
    .map((point, index) => `${index ? "L" : "M"}${x(point.x)} ${y(point.y)}`)
    .join(" ");
  return (
    <svg
      className={
        isSession ? "analysis-plot analysis-plot-session" : "analysis-plot"
      }
      role="img"
      aria-label={label}
      viewBox={`0 0 420 ${height}`}
      preserveAspectRatio="none"
    >
      {reference !== null && (
        <line
          className={
            isSession
              ? "analysis-plot-reference analysis-plot-zero"
              : "analysis-plot-reference"
          }
          x1={padX}
          x2={padX + spanX}
          y1={y(reference)}
          y2={y(reference)}
        />
      )}
      {isSession ? (
        <path
          key={traceKey}
          className="analysis-plot-estimate analysis-plot-draw"
          d={pathData}
          pathLength={1}
        />
      ) : (
        <polyline
          className="analysis-plot-estimate"
          points={points
            .map((point) => `${x(point.x)},${y(point.y)}`)
            .join(" ")}
        />
      )}
      {points.map(
        (point) =>
          point.lower !== undefined &&
          point.upper !== undefined && (
            <line
              key={point.x}
              className="analysis-plot-interval"
              x1={x(point.x)}
              x2={x(point.x)}
              y1={y(point.lower)}
              y2={y(point.upper)}
            />
          ),
      )}
      {selected && (
        <circle
          className={
            isSession
              ? "analysis-plot-cursor analysis-plot-cursor-session"
              : "analysis-plot-cursor"
          }
          cx={x(selected.x)}
          cy={y(selected.y)}
          r={isSession ? 5 : 4}
        />
      )}
    </svg>
  );
}

export function SessionReplayInspector({
  state,
}: {
  state: SessionReplayState | null;
}) {
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Session replay</h2>
        <p>
          Run a session sample to replay individual rounds and inspect
          drawdowns, streaks, and largest awards.
        </p>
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
      <p>Drag the chart slider to replay.</p>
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
            [
              "Realized RTP",
              percent(
                Number(selected.total) / (sample.size * Number(roundWager)),
              ),
            ],
            ["Largest win", units(selected.largest)],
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
  return (
    <>
      <div className="studio-preview-line">
        <h3>Net return by percentile</h3>
        <p>Choose a session ranked by its ending balance.</p>
        <div
          className="analysis-session-ranks"
          role="group"
          aria-label="Session rank"
        >
          {percentiles.map(([label, fraction], index) => {
            const session = ranked[Math.ceil(ranked.length * fraction) - 1];
            return (
              session && (
                <button
                  key={label}
                  type="button"
                  className={
                    rank === index
                      ? "studio-preview-soft"
                      : "studio-preview-outline"
                  }
                  aria-pressed={rank === index}
                  onClick={() => onRankChange(index)}
                >
                  <span>{label}</span>
                  <strong>{units(session.net)}</strong>
                </button>
              )
            );
          })}
        </div>
      </div>
      <div
        className="studio-preview-line"
        data-tour="analyze-sessions-controls"
      >
        <div className="analysis-toolbar">
          <strong>Session #{selected.id}</strong>
          <span className="analysis-run-tag">Net change · wager units</span>
        </div>
        <Plot
          label="Cumulative net return by paid round"
          points={selected.path.map((value, x) => ({
            x,
            y: Number(value) / Number(wager),
          }))}
          reference={0}
          cursor={round}
          variant="session"
          traceKey={`${sample.seed}-${sample.source}-${sample.size}-${selected.id}`}
        />
        <input
          className="analysis-replay-slider"
          aria-label="Replay round"
          type="range"
          min={1}
          max={sample.size}
          value={round}
          onChange={(event) => onRoundChange(event.currentTarget.valueAsNumber)}
        />
        <div className="analysis-scale" aria-hidden="true">
          <span>Round 1</span>
          <span>Round {sample.size}</span>
        </div>
        <div className="analysis-call" aria-live="polite">
          Round {round} of {sample.size} · Award {units(draw?.payout ?? 0n)} ·
          Net {units(net)}
        </div>
      </div>
    </>
  );
}

function SessionAggregateCard({ state }: { state: SessionReplayState }) {
  const { sample, described } = state;
  const { ranked, total, ahead, withLargeAward, withFeature } = described;
  const largeLabel = units(100n * sample.wagerCost);
  return (
    <section className="studio-preview-card analysis-sample-card analysis-subcard">
      <h2>Across {ranked.length} simulated sessions</h2>
      <p>Simulated sample · results vary</p>
      <KeyValueRows
        rows={[
          [
            "Realized RTP",
            percent(
              Number(total) / (sample.draws.length * Number(sample.wagerCost)),
            ),
          ],
          ["Ended ahead", percent(ahead / ranked.length)],
          [
            `Included a ${largeLabel}+ award`,
            percent(withLargeAward / ranked.length),
          ],
          ["Included a feature entry", percent(withFeature / ranked.length)],
        ]}
      />
    </section>
  );
}

export function ConvergenceInspector({
  state,
  onOpenOverview,
}: {
  state: ConvergenceInspectorState | null;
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
      </div>
    );
  }
  const current = state.values[state.cursor];
  if (!current) return null;
  const { sample, exact } = state;
  const lower =
    current.halfWidth === null
      ? "—"
      : percent(current.mean - current.halfWidth);
  const upper =
    current.halfWidth === null
      ? "—"
      : percent(current.mean + current.halfWidth);
  const error =
    exact === null ? "—" : signedPoints((current.mean - exact) * 100);
  return (
    <div className="analysis-inspector-body">
      <h2>{format.format(current.rounds)} rounds</h2>
      <p>Estimated {sample.source === "natural" ? "natural" : "final"} RTP</p>
      <div className="analysis-out">{percent(current.mean)}</div>
      <KeyValueRows
        rows={[
          ["Lower", lower],
          ["Upper", upper],
          ["Error", error],
          [
            "Sample SE",
            current.standardError === null
              ? "—"
              : `${format.format(current.standardError * 100)} pp`,
          ],
        ]}
      />
      <p className="analysis-hint">
        Known natural RTP comes from exact enumeration when available. The final
        weighted pool has its own distribution.
      </p>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onOpenOverview}
      >
        Compare distributions
      </button>
    </div>
  );
}

function ConvergenceResults({
  state,
  analysis,
  onCursorChange,
  onResample,
  canResample,
}: {
  state: ConvergenceInspectorState;
  analysis: Analysis;
  onCursorChange: (cursor: number) => void;
  onResample: () => void;
  canResample: boolean;
}) {
  const { sample, values, cursor, exact } = state;
  const current = values[cursor];
  if (!current) return null;
  const distribution =
    sample.source === "final"
      ? analysis.final
      : analysis.natural.method === "enumerated"
        ? analysis.natural.summary
        : null;
  const tail = distribution?.mean
    ? distribution.ranges.at(-1)?.probability
    : null;
  return (
    <div
      className="analysis-overview-panels"
      data-tour="analyze-convergence-panels"
    >
      <section
        className="studio-preview-card analysis-sample-card"
        data-tour="analyze-convergence"
      >
        <div className="analysis-toolbar">
          <h3>RTP convergence</h3>
          <button
            type="button"
            className="studio-preview-soft analysis-small-btn"
            disabled={!canResample}
            onClick={onResample}
          >
            Resample
          </button>
        </div>
        <p>
          {sample.source === "natural" ? "Natural odds" : "Final weighted pool"}{" "}
          · seeded independent draws
        </p>
        <div className="analysis-deep-keys" aria-hidden="true">
          <span>
            <i style={{ background: "#68e5ca" }} />
            Estimate
          </span>
          {exact !== null && (
            <span>
              <i style={{ background: "#ffca81" }} />
              Known {percent(exact)}
            </span>
          )}
          <span>
            <i style={{ background: "#ab97f8" }} />
            Approx. 95% interval
          </span>
        </div>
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
          onSelect={onCursorChange}
          traceKey={`${sample.seed}-${sample.source}-${sample.size}`}
        />
        <div className="analysis-scale" aria-hidden="true">
          <span>RTP in %</span>
          <span>Cumulative rounds · checkpoints</span>
        </div>
        <div className="analysis-chooser">
          <div className="analysis-kv-row">
            <span>Inspect checkpoint</span>
            <strong>{format.format(current.rounds)} rounds</strong>
          </div>
          <input
            aria-label="Inspect checkpoint"
            type="range"
            min={0}
            max={values.length - 1}
            value={cursor}
            aria-valuetext={`${format.format(current.rounds)} rounds`}
            onChange={(event) =>
              onCursorChange(event.currentTarget.valueAsNumber)
            }
          />
        </div>
        <div className="analysis-call" aria-live="polite">
          {percent(current.mean)} estimated RTP
          {current.halfWidth !== null
            ? ` · ±${format.format(current.halfWidth * 100)} points`
            : ""}
          . Rare payouts can shift early estimates substantially.
        </div>
      </section>
      <section className="studio-preview-card analysis-sample-card">
        <h3>Evidence</h3>
        <p>
          Normal approximation using the sample standard error. Rare outcomes
          can make this interval unreliable. These are pointwise intervals on
          one cumulative sample.
        </p>
        <KeyValueRows
          rows={[
            [
              "Sample standard error",
              current.standardError === null
                ? "Unavailable"
                : `${format.format(current.standardError * 100)} pp`,
            ],
            [
              "Approximate 95% interval",
              current.halfWidth === null
                ? "Unavailable with zero observed variance"
                : `${percent(current.mean - current.halfWidth)} to ${percent(current.mean + current.halfWidth)}`,
            ],
            ["Known RTP", exact === null ? "Unavailable" : percent(exact)],
            [
              `${units(100n * sample.wagerCost)} or higher`,
              `${current.largeAwards} hits`,
            ],
            [
              "Expected count",
              tail
                ? format.format(current.rounds * approximate(tail))
                : "Unavailable",
            ],
          ]}
        />
        <p className="analysis-hint analysis-sample-provenance">
          Estimated · {sourceLabel(sample.source)} ·{" "}
          {format.format(sample.draws.length)} paid rounds · Seed{" "}
          <code>{sample.seed}</code>
        </p>
      </section>
    </div>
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
  onPlaytest,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  view: "Sessions" | "Convergence";
  hidden: boolean;
  sessionState?: SessionReplayState | null;
  onSessionStateChange?: (state: SessionReplayState | null) => void;
  convergenceState?: ConvergenceInspectorState | null;
  onConvergenceStateChange?: (state: ConvergenceInspectorState | null) => void;
  onPlaytest?: (() => void) | undefined;
}) {
  const heading = useId();
  const sessions = view === "Sessions";
  const [source, setSource] = useState<SampleSource>("natural");
  const [size, setSize] = useState(sessions ? 25 : 5000);
  const [seed, setSeed] = useState("");
  const [localConvergence, setLocalConvergence] =
    useState<ConvergenceInspectorState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const activeConvergence =
    convergenceState !== undefined ? convergenceState : localConvergence;
  const setConvergence = (next: ConvergenceInspectorState | null) => {
    setLocalConvergence(next);
    onConvergenceStateChange?.(next);
  };
  const sample = sessions
    ? (sessionState?.sample ?? null)
    : (activeConvergence?.sample ?? null);

  async function run(nextSeed: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSeed(nextSeed);
    if (sessions) {
      onSessionStateChange?.(null);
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
          onSessionStateChange?.({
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
      request.current = null;
      // Hiding Analyze cancels the request but keeps this state, so clear it too.
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(seed.trim() || freshSeed());
  }

  const incomplete = analysis.final.missing.numerator > 0n;
  const ready = !pending && (source !== "final" || !incomplete);

  if (sessions) {
    return (
      <section
        className="analysis-sampling"
        hidden={hidden}
        aria-label="Sessions"
        data-tour="analyze-sessions-stage"
      >
        <div className="analysis-header">
          <h2 id={heading} className="analysis-header-title">
            Sessions
          </h2>
          <span className="analysis-run-tag">
            {incomplete ? "Provisional pool" : "Completed pool"} · Run{" "}
            {selection.run.id.slice(0, 8)}
          </span>
        </div>
        <div className="studio-preview-card analysis-sample-card">
          <div className="analysis-toolbar">
            <h2>Session simulator</h2>
            <div
              className="analysis-metric-switch"
              role="group"
              aria-label="Sample source"
            >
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
          <p>
            {sessionCount} independent sessions · {units(analysis.wager)} per
            paid round
          </p>
          <form className="analysis-sampling-form" onSubmit={submit}>
            <div className="analysis-session-controls">
              <select
                aria-label="Rounds per session"
                value={size}
                disabled={pending}
                onChange={(event) => setSize(Number(event.currentTarget.value))}
              >
                {sessionLengths.map((rounds) => (
                  <option key={rounds} value={rounds}>
                    {format.format(rounds)} rounds
                  </option>
                ))}
              </select>
              <div className="analysis-sample-options">
                <button
                  type="submit"
                  data-tour="analyze-sessions-run"
                  className={
                    sample ? "studio-preview-outline" : "studio-preview-soft"
                  }
                  disabled={!ready || (seed !== "" && !seedPattern.test(seed))}
                >
                  Run sample
                </button>
                <button
                  type="button"
                  className="studio-preview-soft"
                  disabled={!ready || !sample}
                  onClick={() => void run(freshSeed())}
                >
                  Resample
                </button>
                {onPlaytest && (
                  <button
                    type="button"
                    className="studio-preview-outline"
                    onClick={onPlaytest}
                  >
                    ▶ Playtest interactively
                  </button>
                )}
              </div>
            </div>
            <label className="analysis-sampling-seed analysis-sampling-seed-inline">
              <span>Sample seed</span>
              <input
                value={seed}
                disabled={pending}
                onChange={(event) => setSeed(event.currentTarget.value)}
                spellCheck={false}
                maxLength={64}
                placeholder="Generated when blank"
              />
            </label>
          </form>
          {seed && !seedPattern.test(seed) && (
            <p>Enter 64 hexadecimal characters or clear the seed.</p>
          )}
          {incomplete && (
            <p>
              Final sampling needs a pool with complete probability coverage.
            </p>
          )}
          {pending && <p role="status">Drawing independent rounds…</p>}
          {error && <p role="alert">{error}</p>}
          {sessionState && (
            <SessionResultsBody
              state={sessionState}
              onRankChange={(nextRank) => {
                onSessionStateChange?.({
                  ...sessionState,
                  rank: nextRank,
                  round: sessionState.sample.size,
                });
                emitTourEvent({ type: "analyze:session-scrub" });
              }}
              onRoundChange={(nextRound) => {
                onSessionStateChange?.({
                  ...sessionState,
                  round: nextRound,
                });
                emitTourEvent({ type: "analyze:session-scrub" });
              }}
            />
          )}
          {sample && (
            <p className="analysis-hint analysis-sample-provenance">
              Simulated · {sourceLabel(sample.source)} ·{" "}
              {format.format(sample.draws.length)} paid rounds · Seed{" "}
              <code>{sample.seed}</code>
            </p>
          )}
        </div>
        {sessionState && <SessionAggregateCard state={sessionState} />}
      </section>
    );
  }

  return (
    <section
      className="analysis-sampling"
      hidden={hidden}
      aria-labelledby={heading}
    >
      <div className="analysis-header">
        <h2 id={heading} className="analysis-header-title">
          {view}
        </h2>
        <span className="analysis-run-tag">
          {incomplete ? "Provisional pool" : "Completed pool"} · Run{" "}
          {selection.run.id.slice(0, 8)}
        </span>
      </div>
      <div className="studio-preview-card analysis-sample-card">
        <div className="analysis-toolbar">
          <h3>Sample configuration</h3>
          <div
            className="analysis-metric-switch"
            role="group"
            aria-label="Sample source"
          >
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
        <p>
          One cumulative sample of independent rounds · {units(analysis.wager)}{" "}
          per paid round
        </p>
        <form className="analysis-sampling-form" onSubmit={submit}>
          <div className="analysis-session-controls">
            <label className="analysis-sampling-seed-inline">
              <span>Maximum sample size</span>
              <select
                aria-label="Maximum sample size"
                value={size}
                disabled={pending}
                onChange={(event) => setSize(Number(event.currentTarget.value))}
              >
                {sampleSizes.slice(3).map((rounds) => (
                  <option key={rounds} value={rounds}>
                    {format.format(rounds)} rounds
                  </option>
                ))}
              </select>
            </label>
            <div className="analysis-sample-options">
              <button
                type="submit"
                data-tour="analyze-convergence-run"
                className={
                  activeConvergence
                    ? "studio-preview-outline"
                    : "studio-preview-soft"
                }
                disabled={!ready || (seed !== "" && !seedPattern.test(seed))}
              >
                Run sample
              </button>
            </div>
          </div>
          <label className="analysis-sampling-seed analysis-sampling-seed-inline">
            <span>Sample seed</span>
            <input
              value={seed}
              disabled={pending}
              onChange={(event) => setSeed(event.currentTarget.value)}
              spellCheck={false}
              maxLength={64}
              placeholder="Generated when blank"
            />
          </label>
        </form>
        {seed && !seedPattern.test(seed) && (
          <p>Enter 64 hexadecimal characters or clear the seed.</p>
        )}
        {incomplete && (
          <p>Final sampling needs a pool with complete probability coverage.</p>
        )}
        {pending && <p role="status">Drawing independent rounds…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      {activeConvergence && (
        <ConvergenceResults
          state={activeConvergence}
          analysis={analysis}
          onCursorChange={(nextCursor) =>
            setConvergence({
              ...activeConvergence,
              cursor: nextCursor,
            })
          }
          onResample={() => void run(freshSeed())}
          canResample={ready}
        />
      )}
    </section>
  );
}

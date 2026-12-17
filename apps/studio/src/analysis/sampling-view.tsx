import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Analysis } from "./evidence";
import { approximate, wager } from "./report";
import {
  checkpoints,
  describeSessions,
  freshSeed,
  largeAward,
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
  readonly draws: readonly Draw[];
};

export type SessionReplayState = {
  readonly sample: RecordedSample;
  readonly described: ReturnType<typeof describeSessions>;
  readonly rank: number;
  readonly round: number;
};

function selectedRankedSession(state: SessionReplayState) {
  const percentile = percentiles[state.rank]?.[1] ?? 0.5;
  const { ranked } = state.described;
  return ranked[Math.ceil(ranked.length * percentile) - 1] ?? null;
}

function Stats({
  rows,
}: {
  rows: readonly (readonly [string, string | number])[];
}) {
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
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
  const draw = selected.draws[round - 1];
  const net = selected.path[round] ?? 0n;
  const realizedSoFar =
    (Number(net) + round * Number(wager)) / (round * Number(wager));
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
              percent(Number(selected.total) / (sample.size * Number(wager))),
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
        A loss returns less than 1× and a profit returns more than 1×. Each
        round is drawn independently from the selected distribution.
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
      <div className="studio-preview-line">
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
  return (
    <section className="studio-preview-card analysis-sample-card analysis-subcard">
      <h2>Across {ranked.length} simulated sessions</h2>
      <p>Simulated sample · results vary</p>
      <KeyValueRows
        rows={[
          [
            "Realized RTP",
            percent(Number(total) / (sample.draws.length * Number(wager))),
          ],
          ["Ended ahead", percent(ahead / ranked.length)],
          ["Included a 100×+ award", percent(withLargeAward / ranked.length)],
          ["Included a feature entry", percent(withFeature / ranked.length)],
        ]}
      />
    </section>
  );
}

function ConvergenceResults({
  sample,
  analysis,
}: {
  sample: RecordedSample;
  analysis: Analysis;
}) {
  const [cursor, setCursor] = useState(() => sampleSizes.indexOf(sample.size));
  const values = checkpoints(
    sample.draws,
    sampleSizes.filter((size) => size <= sample.size),
  );
  const current = values[cursor];
  if (!current) return null;
  const distribution =
    sample.source === "final"
      ? analysis.final
      : analysis.natural.method === "enumerated"
        ? analysis.natural.summary
        : null;
  const exact = distribution?.mean ? approximate(distribution.mean) : null;
  const tail = distribution?.mean
    ? distribution.ranges.at(-1)?.probability
    : null;
  return (
    <section className="studio-preview-card analysis-sample-card">
      <h3>RTP convergence</h3>
      <p>
        Estimated RTP · Approximate 95% intervals
        {exact !== null && " · Known RTP reference"}
      </p>
      <Plot
        label="Cumulative RTP estimate and pointwise uncertainty by paid rounds"
        points={values.map(({ rounds, mean, halfWidth }) => ({
          x: rounds,
          y: mean,
          ...(halfWidth === null
            ? {}
            : { lower: mean - halfWidth, upper: mean + halfWidth }),
        }))}
        reference={exact}
        cursor={cursor}
      />
      <label className="analysis-slider">
        Inspect checkpoint
        <input
          type="range"
          min={0}
          max={values.length - 1}
          value={cursor}
          aria-valuetext={`${format.format(current.rounds)} rounds`}
          onChange={(event) => setCursor(event.currentTarget.valueAsNumber)}
        />
      </label>
      <Stats
        rows={[
          ["Cumulative paid rounds", format.format(current.rounds)],
          ["Estimated RTP", percent(current.mean)],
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
          [`Observed awards ≥ ${units(largeAward)}`, current.largeAwards],
          [
            "Expected count at known odds",
            tail
              ? format.format(current.rounds * approximate(tail))
              : "Unavailable",
          ],
        ]}
      />
      <p>
        Each checkpoint estimates RTP as the mean payout per 1× wager. Intervals
        are pointwise normal approximations using 1.96 times the sample standard
        error. Rare awards can make them unreliable.
      </p>
    </section>
  );
}

export function SamplingView({
  selection,
  analysis,
  view,
  hidden,
  sessionState,
  onSessionStateChange,
}: {
  selection: SampleSelection;
  analysis: Analysis;
  view: "Sessions" | "Convergence";
  hidden: boolean;
  sessionState?: SessionReplayState | null;
  onSessionStateChange?: (state: SessionReplayState | null) => void;
}) {
  const heading = useId();
  const sessions = view === "Sessions";
  const [source, setSource] = useState<SampleSource>("natural");
  const [size, setSize] = useState(sessions ? 25 : 5000);
  const [seed, setSeed] = useState("");
  const [localSample, setLocalSample] = useState<RecordedSample | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const sample = sessions ? (sessionState?.sample ?? null) : localSample;

  async function run(nextSeed: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSeed(nextSeed);
    if (sessions) {
      onSessionStateChange?.(null);
    } else {
      setLocalSample(null);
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
          draws,
        };
        if (sessions) {
          onSessionStateChange?.({
            sample: recorded,
            described: describeSessions(draws, size),
            rank: 2,
            round: size,
          });
        } else {
          setLocalSample(recorded);
        }
      }
    } catch (issue) {
      if (!controller.signal.aborted)
        setError(issue instanceof Error ? issue.message : "Sampling failed.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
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
          <p>{sessionCount} independent sessions · 1× per paid round</p>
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
              onRankChange={(nextRank) =>
                onSessionStateChange?.({
                  ...sessionState,
                  rank: nextRank,
                  round: sessionState.sample.size,
                })
              }
              onRoundChange={(nextRound) =>
                onSessionStateChange?.({
                  ...sessionState,
                  round: nextRound,
                })
              }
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
      <div className="studio-preview-card analysis-sample-card">
        <h2 id={heading}>{view}</h2>
        <p className="analysis-run-id">
          Run <code>{selection.run.id}</code>
        </p>
        <p>One cumulative sample of independent rounds · 1× per paid round</p>
        <form className="analysis-sampling-form" onSubmit={submit}>
          <fieldset disabled={pending}>
            <label>
              Sample source
              <select
                value={source}
                onChange={(event) =>
                  setSource(
                    event.currentTarget.value === "final" ? "final" : "natural",
                  )
                }
              >
                <option value="natural">Natural rules</option>
                <option value="final" disabled={incomplete}>
                  Final weighted pool
                </option>
              </select>
            </label>
            <label>
              Maximum sample size
              <select
                value={size}
                onChange={(event) => setSize(Number(event.currentTarget.value))}
              >
                {sampleSizes.slice(3).map((rounds) => (
                  <option key={rounds} value={rounds}>
                    {format.format(rounds)} rounds
                  </option>
                ))}
              </select>
            </label>
            <label className="analysis-sampling-seed">
              Sample seed
              <input
                value={seed}
                onChange={(event) => setSeed(event.currentTarget.value)}
                spellCheck={false}
                maxLength={64}
                placeholder="Generated when blank"
              />
            </label>
          </fieldset>
          <div className="analysis-sample-options">
            <button
              type="submit"
              className="studio-preview-soft"
              disabled={!ready || (seed !== "" && !seedPattern.test(seed))}
            >
              Run sample
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={!ready || !sample}
              onClick={() => void run(freshSeed())}
            >
              Resample
            </button>
          </div>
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
      {sample && (
        <>
          <p className="analysis-sample-provenance">
            Estimated · {sourceLabel(sample.source)} ·{" "}
            {format.format(sample.draws.length)} paid rounds
            <br />
            Seed <code>{sample.seed}</code>
          </p>
          <ConvergenceResults sample={sample} analysis={analysis} />
        </>
      )}
    </section>
  );
}

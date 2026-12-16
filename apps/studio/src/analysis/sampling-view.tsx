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
  ["5th percentile", 0.05],
  ["Median", 0.5],
  ["95th percentile", 0.95],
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
  source: SampleSource;
  seed: string;
  size: number;
  draws: readonly Draw[];
};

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

type Point = { x: number; y: number; lower?: number; upper?: number };

function Plot({
  label,
  points,
  reference,
  cursor,
}: {
  label: string;
  points: readonly Point[];
  reference: number | null;
  cursor: number;
}) {
  const values = points.flatMap(({ y, lower = y, upper = y }) => [
    y,
    lower,
    upper,
  ]);
  if (reference !== null) values.push(reference);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const first = points[0]?.x ?? 0;
  const length = (points.at(-1)?.x ?? 0) - first || 1;
  const x = (value: number) => 10 + (400 * (value - first)) / length;
  const y = (value: number) =>
    min === max ? 80 : 10 + (140 * (max - value)) / (max - min);
  const selected = points[cursor];
  return (
    <svg
      className="analysis-plot"
      role="img"
      aria-label={label}
      viewBox="0 0 420 160"
      preserveAspectRatio="none"
    >
      {reference !== null && (
        <line
          className="analysis-plot-reference"
          x1="10"
          x2="410"
          y1={y(reference)}
          y2={y(reference)}
        />
      )}
      <polyline
        className="analysis-plot-estimate"
        points={points.map((point) => `${x(point.x)},${y(point.y)}`).join(" ")}
      />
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
          className="analysis-plot-cursor"
          cx={x(selected.x)}
          cy={y(selected.y)}
          r="4"
        />
      )}
    </svg>
  );
}

function SessionResults({ sample }: { sample: RecordedSample }) {
  const [rank, setRank] = useState(2);
  const [round, setRound] = useState(sample.size);
  const { ranked, total, ahead, withLargeAward, withFeature } =
    describeSessions(sample.draws, sample.size);
  const percentile = percentiles[rank]?.[1] ?? 0.5;
  const selected = ranked[Math.ceil(ranked.length * percentile) - 1];
  if (!selected) return null;
  const draw = selected.draws[round - 1];
  const net = selected.path[round] ?? 0n;
  return (
    <>
      <section className="studio-preview-card analysis-sample-card">
        <h3>Ending net return</h3>
        <div
          className="analysis-sample-options"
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
                  aria-pressed={rank === index}
                  onClick={() => setRank(index)}
                >
                  {label} <strong>{units(session.net)}</strong>
                </button>
              )
            );
          })}
        </div>
        <h3>Session #{selected.id}</h3>
        <p>Cumulative net return in wagers</p>
        <Plot
          label="Cumulative net return by paid round"
          points={selected.path.map((value, x) => ({
            x,
            y: Number(value) / Number(wager),
          }))}
          reference={0}
          cursor={round}
        />
        <label className="analysis-slider">
          Replay round
          <input
            type="range"
            min={1}
            max={sample.size}
            value={round}
            onChange={(event) => setRound(event.currentTarget.valueAsNumber)}
          />
        </label>
        <Stats
          rows={[
            ["Round", `${round} of ${sample.size}`],
            ["Round award", units(draw?.payout ?? 0n)],
            ["Cumulative net return", units(net)],
            ["Feature entries this round", draw?.featureEntries ?? 0],
          ]}
        />
      </section>
      <section className="studio-preview-card analysis-sample-card">
        <h3>Full session #{selected.id}</h3>
        <Stats
          rows={[
            [
              "Realized RTP",
              percent(Number(selected.total) / (sample.size * Number(wager))),
            ],
            ["Largest award", units(selected.largest)],
            ["Maximum drawdown", units(selected.drawdown)],
            ["Longest loss streak", selected.longestLoss],
            ["Longest profit streak", selected.longestWin],
            ["Rounds with features", selected.featureRounds],
            ["Feature entries", selected.featureEntries],
          ]}
        />
        <p>
          Drawdown measures the largest drop from a prior peak, starting at
          zero. A loss returns less than 1× and a profit returns more than 1×.
        </p>
      </section>
      <section className="studio-preview-card analysis-sample-card">
        <h3>Across {ranked.length} simulated sessions</h3>
        <Stats
          rows={[
            [
              "Realized RTP",
              percent(Number(total) / (sample.draws.length * Number(wager))),
            ],
            ["Ended ahead", percent(ahead / ranked.length)],
            [
              "Included a 100× or higher award",
              percent(withLargeAward / ranked.length),
            ],
            ["Included a feature entry", percent(withFeature / ranked.length)],
          ]}
        />
      </section>
    </>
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
}: {
  selection: SampleSelection;
  analysis: Analysis;
  view: "Sessions" | "Convergence";
  hidden: boolean;
}) {
  const heading = useId();
  const sessions = view === "Sessions";
  const [source, setSource] = useState<SampleSource>("natural");
  const [size, setSize] = useState(sessions ? 25 : 5000);
  const [seed, setSeed] = useState("");
  const [sample, setSample] = useState<RecordedSample | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run(nextSeed: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSeed(nextSeed);
    setSample(null);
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
      if (!controller.signal.aborted)
        setSample({ source, size, seed: nextSeed, draws });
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
        <p>
          {sessions
            ? `${sessionCount} independent sessions per sample`
            : "One cumulative sample of independent rounds"}{" "}
          · 1× per paid round
        </p>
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
              {sessions ? "Rounds per session" : "Maximum sample size"}
              <select
                value={size}
                onChange={(event) => setSize(Number(event.currentTarget.value))}
              >
                {(sessions ? sessionLengths : sampleSizes.slice(3)).map(
                  (rounds) => (
                    <option key={rounds} value={rounds}>
                      {format.format(rounds)} rounds
                    </option>
                  ),
                )}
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
              disabled={!ready || (seed !== "" && !seedPattern.test(seed))}
            >
              Run sample
            </button>
            <button
              type="button"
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
            {sessions ? "Simulated" : "Estimated"} ·{" "}
            {sourceLabel(sample.source)} · {format.format(sample.draws.length)}{" "}
            paid rounds
            <br />
            Seed <code>{sample.seed}</code>
          </p>
          {sessions ? (
            <SessionResults sample={sample} />
          ) : (
            <ConvergenceResults sample={sample} analysis={analysis} />
          )}
        </>
      )}
    </section>
  );
}

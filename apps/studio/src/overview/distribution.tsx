import { useId, useState } from "react";
import { ExactReturns } from "../symbols/exact-returns";
import type { OverviewRun, OverviewBucket } from "./types";
import { count, points, share, shareLabel } from "./format";

type Mode = "Share" | "Count";

function axis(values: readonly (number | null)[], mode: Mode, log: boolean) {
  const maximum = Math.max(1, ...values.map((value) => value ?? 0));
  if (log) {
    const top =
      mode === "Share" ? 2 : Math.max(1, Math.ceil(Math.log10(maximum)));
    const positive = values.filter(
      (value): value is number => value !== null && value > 0,
    );
    const smallest = Math.min(0.001, ...positive);
    const bottom = mode === "Share" ? Math.floor(Math.log10(smallest)) : 0;
    const step = Math.ceil((top - bottom) / 6);
    const ticks = Array.from(
      { length: Math.floor((top - bottom) / step) + 1 },
      (_, index) => 10 ** (top - step * index),
    );
    if (ticks.at(-1) !== 10 ** bottom) ticks.push(10 ** bottom);
    return {
      ticks,
      position: (value: number) =>
        (Math.log10(value) - bottom) / (top - bottom),
    };
  }
  const rounded = 10 ** Math.floor(Math.log10(maximum));
  const step = mode === "Share" ? 20 : Math.max(1, rounded);
  const top = mode === "Share" ? 100 : step * Math.ceil(maximum / step);
  const ticks = Array.from(
    { length: top / step + 1 },
    (_, index) => top - step * index,
  );
  return { ticks, position: (value: number) => value / top };
}

function describeBuckets(run: OverviewRun) {
  return run.buckets.map((bucket) => ({
    ...bucket,
    candidateShare: share(bucket.candidateCount, run.candidates.count),
    retainedShare: share(bucket.retainedCount, run.retained.count),
    kept: share(bucket.retainedCount, bucket.candidateCount),
    contribution: share(
      bucket.retainedPayout ?? bucket.retainedCount * bucket.payout,
      run.retained.count,
    ),
    missing: Math.max(0, bucket.quota - bucket.retainedCount),
  }));
}

function distributionValue(
  bucket: ReturnType<typeof describeBuckets>[number],
  mode: Mode,
) {
  return mode === "Count"
    ? [bucket.candidateCount, bucket.retainedCount]
    : [bucket.candidateShare, bucket.retainedShare];
}

function BucketDetail({
  bucket,
}: {
  bucket: ReturnType<typeof describeBuckets>[number];
}) {
  return (
    <div
      className="overview-bucket-detail"
      role="group"
      aria-label="Selected bucket"
      aria-live="polite"
    >
      <h3>{bucket.label} bucket</h3>
      <dl>
        <div>
          <dt>Candidates</dt>
          <dd>
            {count(bucket.candidateCount)} ({shareLabel(bucket.candidateShare)})
          </dd>
        </div>
        <div>
          <dt>Retained</dt>
          <dd>
            {count(bucket.retainedCount)} ({shareLabel(bucket.retainedShare)})
          </dd>
        </div>
        <div>
          <dt>Kept in bucket</dt>
          <dd>{shareLabel(bucket.kept)}</dd>
        </div>
        <div>
          <dt>RTP contribution</dt>
          <dd>{points(bucket.contribution)}</dd>
        </div>
        <div>
          <dt>Missing from quota</dt>
          <dd>{count(bucket.missing)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function Distribution({
  run,
  onBucket,
}: {
  run: OverviewRun;
  onBucket?: ((bucket: OverviewBucket) => void) | undefined;
}) {
  const heading = useId();
  const tableCaption = useId();
  const [mode, setMode] = useState<Mode>("Share");
  const [log, setLog] = useState(true);
  const [selection, setSelection] = useState<{
    runId: string;
    bucketId: string;
  }>();
  const buckets = describeBuckets(run);
  const selected =
    selection?.runId === run.id
      ? buckets.find((bucket) => bucket.id === selection.bucketId)
      : undefined;
  const scale = axis(
    buckets.flatMap((bucket) => distributionValue(bucket, mode)),
    mode,
    log,
  );
  const valueLabel = (value: number | null) =>
    mode === "Share"
      ? shareLabel(value)
      : value === null
        ? "Unavailable"
        : count(value);

  function select(bucket: OverviewBucket) {
    setSelection({ runId: run.id, bucketId: bucket.id });
    onBucket?.(bucket);
  }

  return (
    <section
      className="overview-panel overview-distribution-panel"
      aria-labelledby={heading}
    >
      <div className="overview-panel-title">
        <h2 id={heading}>Payout distribution</h2>
        <div
          className="overview-mode"
          role="group"
          aria-label="Distribution units"
        >
          <button
            type="button"
            aria-pressed={mode === "Share"}
            onClick={() => setMode("Share")}
          >
            Share
          </button>
          <button
            type="button"
            aria-pressed={mode === "Count"}
            onClick={() => setMode("Count")}
          >
            Count
          </button>
        </div>
      </div>
      <div className="overview-panel-title overview-chart-controls">
        <div className="overview-legend">
          <span className="overview-key overview-candidate">Candidates</span>
          <span className="overview-key overview-retained">Retained</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={log}
          className="overview-scale"
          onClick={() => setLog(!log)}
        >
          <span className="overview-switch" aria-hidden="true" />
          Log scale
        </button>
      </div>
      <figure className="overview-distribution">
        <div
          className="overview-plot"
          aria-label={`${mode}, ${log ? "logarithmic" : "linear"} scale`}
        >
          <div className="overview-gridlines" aria-hidden="true">
            {scale.ticks.map((tick) => (
              <div
                key={tick}
                className="overview-gridline"
                style={{ bottom: `${100 * scale.position(tick)}%` }}
              >
                <span>{valueLabel(tick)}</span>
              </div>
            ))}
          </div>
          <div
            className="overview-bars"
            style={{
              gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
            }}
          >
            {buckets.map((bucket) => {
              const [candidates = null, retained = null] = distributionValue(
                bucket,
                mode,
              );
              const height = (value: number | null) =>
                value === null || value === 0
                  ? "0"
                  : `max(2px, ${100 * scale.position(value)}%)`;
              return (
                <button
                  key={bucket.id}
                  type="button"
                  className="overview-bucket-bars"
                  data-tour-bucket={bucket.id}
                  aria-label={`${bucket.label} distribution, ${valueLabel(candidates)} candidates, ${valueLabel(retained)} retained`}
                  aria-pressed={selected?.id === bucket.id}
                  onClick={() => select(bucket)}
                >
                  <span className="overview-bar-pair" aria-hidden="true">
                    <span
                      className="overview-bar overview-candidate"
                      style={{ height: height(candidates) }}
                    />
                    <span
                      className="overview-bar overview-retained"
                      style={{ height: height(retained) }}
                    />
                  </span>
                  <span className="overview-bucket-label" aria-hidden="true">
                    {bucket.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <figcaption>
          {mode === "Share"
            ? "Share of each pool"
            : "Number of seeds in each pool"}
        </figcaption>
      </figure>
      {selected && <BucketDetail bucket={selected} />}
      <details className="overview-details">
        <summary>Bucket data</summary>
        <div
          className="overview-table-scroll"
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaption}
        >
          <table className="overview-table">
            <caption id={tableCaption} className="overview-visually-hidden">
              Bucket data
            </caption>
            <thead>
              <tr>
                <th scope="col">Payout range</th>
                <th scope="col">Candidates</th>
                <th scope="col">Candidate share</th>
                <th scope="col">Retained</th>
                <th scope="col">Retained share</th>
                <th scope="col">Kept in bucket</th>
                <th scope="col">RTP contribution</th>
                <th scope="col">Missing from quota</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <tr key={bucket.id}>
                  <th scope="row">
                    <button
                      type="button"
                      className="overview-row-button"
                      aria-label={`Select ${bucket.label} bucket`}
                      aria-pressed={selected?.id === bucket.id}
                      onClick={() => select(bucket)}
                    >
                      {bucket.label}
                    </button>
                  </th>
                  <td>{count(bucket.candidateCount)}</td>
                  <td>{shareLabel(bucket.candidateShare)}</td>
                  <td>{count(bucket.retainedCount)}</td>
                  <td>{shareLabel(bucket.retainedShare)}</td>
                  <td>{shareLabel(bucket.kept)}</td>
                  <td>{points(bucket.contribution)}</td>
                  <td>{count(bucket.missing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {run.exactReturns && (
        <ExactReturns
          key={run.id}
          rows={run.exactReturns.map((row) =>
            onBucket
              ? {
                  ...row,
                  onOpen: () => onBucket(row),
                }
              : row,
          )}
        />
      )}
    </section>
  );
}

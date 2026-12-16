import { useEffect, useState } from "react";
import { multiplier, rangeColor } from "../targets/live-mix-display";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import type { Frame } from "./live-run";
import { payoutRange } from "./report";
import type { GenerationReport } from "./report";

const pageSize = 12;
const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const formatTime = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${Math.floor(ms / 100) % 10}`;
};

export function PoolSummary({ report }: { report: GenerationReport }) {
  const evidence = report.maximumReturn;
  return (
    <dl className="studio-mix-kpis generation-metrics">
      <div>
        <dt>Retained seeds</dt>
        <dd>{report.retained.toLocaleString()}</dd>
      </div>
      {report.unclassifiedAttempts > 0 && (
        <div>
          <dt>Unclassified attempts</dt>
          <dd>{report.unclassifiedAttempts.toLocaleString()}</dd>
        </div>
      )}
      <div>
        <dt>Assigned RTP</dt>
        <dd>{percent.format(report.assignedRtp)}%</dd>
      </div>
      <div>
        <dt>Missing probability</dt>
        <dd>{percent.format(report.missingProbability)}%</dd>
      </div>
      <div>
        <dt>Missing payouts</dt>
        <dd>{report.missingKeys}</dd>
      </div>
      <div>
        <dt>Diversity shortfalls</dt>
        <dd>{report.shortfalls.length}</dd>
      </div>
      {evidence && (
        <>
          <div>
            <dt>Maximum return policy</dt>
            <dd>{maximumReturnLabels[evidence.policy.kind]}</dd>
          </div>
          <div>
            <dt>Observed raw maximum</dt>
            <dd>
              {evidence.rawMaximum === null
                ? "—"
                : multiplier(evidence.rawMaximum)}
            </dd>
          </div>
          <div>
            <dt>Observed credited maximum</dt>
            <dd>
              {evidence.creditedMaximum === null
                ? "—"
                : multiplier(evidence.creditedMaximum)}
            </dd>
          </div>
          <div>
            <dt>At or above threshold</dt>
            <dd>{evidence.atOrAboveLimit.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Clipped rounds</dt>
            <dd>{evidence.clipped.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Excluded rounds</dt>
            <dd>{evidence.excluded.toLocaleString()}</dd>
          </div>
        </>
      )}
    </dl>
  );
}

function Pages({
  page,
  count,
  onPage,
}: {
  page: number;
  count: number;
  onPage: (page: number) => void;
}) {
  if (count <= 1) return null;
  return (
    <div className="studio-preview-actions generation-actions">
      <button
        type="button"
        onClick={() => onPage(page - 1)}
        disabled={page === 0}
      >
        Previous
      </button>
      <span>
        {page + 1} / {count}
      </span>
      <button
        type="button"
        onClick={() => onPage(page + 1)}
        disabled={page + 1 >= count}
      >
        Next
      </button>
    </div>
  );
}

function ExactOutcomes({
  group,
}: {
  group: GenerationReport["groups"][number];
}) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  return (
    <div className="generation-inspector">
      <h3>{group.name}</h3>
      <p>
        {percent.format(group.chance)}% planned chance ·{" "}
        {group.retained.toLocaleString()} retained
        {group.minimum > 0
          ? ` / ${group.minimum.toLocaleString()} minimum seeds`
          : ""}
      </p>
      <ul className="generation-details">
        {group.buckets
          .slice(start, start + pageSize)
          .map(({ payout, probability, diversity }) => (
            <li key={payout.toString()}>
              <strong>{multiplier(payout)}</strong> ·{" "}
              {percent.format(probability)}% chance
              <small>
                {diversity.distinctSeeds} seeds · {diversity.grids} grids ·{" "}
                {diversity.patterns} patterns · {diversity.experiences}{" "}
                experiences
              </small>
            </li>
          ))}
      </ul>
      <Pages
        page={page}
        count={Math.ceil(group.buckets.length / pageSize)}
        onPage={setPage}
      />
    </div>
  );
}

function Shortfalls({ items }: { items: GenerationReport["shortfalls"] }) {
  const [page, setPage] = useState(0);
  const count = Math.ceil(items.length / pageSize);
  const position = Math.min(page, Math.max(0, count - 1));
  if (!items.length) return null;
  return (
    <details className="generation-inspector">
      <summary>View diversity shortfalls</summary>
      <ul className="generation-details">
        {items
          .slice(position * pageSize, (position + 1) * pageSize)
          .map(({ scope, lower, upper, required, actual }) => (
            <li key={`${scope}-${lower}-${upper}`}>
              <strong>{payoutRange(lower, upper)}</strong> ·{" "}
              {scope === "whole-range" ? "whole range" : scope}
              <small>
                {(
                  [
                    ["distinctSeeds", "seeds"],
                    ["grids", "grids"],
                    ["patterns", "patterns"],
                    ["experiences", "experiences"],
                  ] as const
                )
                  .filter(([key]) => actual[key] < required[key])
                  .map(
                    ([key, label]) =>
                      `${actual[key].toLocaleString()} / ${required[key].toLocaleString()} ${label}`,
                  )
                  .join(" · ")}
              </small>
            </li>
          ))}
      </ul>
      <Pages page={position} count={count} onPage={setPage} />
    </details>
  );
}

export function Discovery({ frames }: { frames: readonly Frame[] }) {
  const first = frames[0];
  const latest = frames.at(-1);
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [reduced, setReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [selection, setSelection] = useState<string>();
  const [page, setPage] = useState(0);
  const [metric, setMetric] = useState<"retained" | "missingKeys">("retained");
  const end = latest?.time ?? 0;
  const advancing = playing && cursor !== null && cursor < end;

  useEffect(() => {
    if (!advancing) return;
    let last = performance.now();
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        const time = (now - last) * speed;
        last = now;
        setCursor((previous) => Math.min(end, (previous ?? 0) + time));
      },
      reduced ? 500 : 100,
    );
    return () => window.clearInterval(timer);
  }, [advancing, end, reduced, speed]);

  if (!first || !latest) return null;
  const time = Math.min(end, Math.max(first.time, cursor ?? end));
  const after = frames.findIndex((sample) => sample.time > time);
  const shown = after === -1 ? latest : (frames[after - 1] ?? first);
  const group =
    shown.report.groups.find(({ id }) => id === selection) ??
    shown.report.groups[page * pageSize];
  const max = Math.max(1, ...frames.map(({ report }) => report[metric]));

  return (
    <section
      className={`studio-preview-card generation-card${reduced ? " generation-reduced" : ""}`}
      aria-label="Recorded discovery"
    >
      <h2>Recorded discovery</h2>
      <div className="studio-preview-actions generation-actions">
        <button
          type="button"
          disabled={first === latest}
          onClick={() => {
            if (playing && time < end) setPlaying(false);
            else {
              if (cursor === null || time >= end) setCursor(first.time);
              setPlaying(true);
            }
          }}
        >
          {playing && time < end ? "Pause playback" : "Play recording"}
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setCursor(null);
          }}
          disabled={cursor === null}
        >
          Follow live
        </button>
        <label>
          Speed{" "}
          <select
            value={speed}
            onChange={(event) => setSpeed(Number(event.currentTarget.value))}
          >
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={4}>4×</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={reduced}
            onChange={(event) => setReduced(event.currentTarget.checked)}
          />{" "}
          Reduced motion
        </label>
      </div>
      <label className="generation-seek">
        Discovery position
        <input
          type="range"
          min={first.time}
          max={end}
          step="any"
          value={time}
          disabled={first === latest}
          aria-valuetext={`${formatTime(time)}, ${shown.report.searched} seeds searched`}
          onChange={(event) => {
            setPlaying(false);
            setCursor(Number(event.currentTarget.value));
          }}
        />
      </label>
      <div className="generation-time">
        <span>
          {formatTime(time)} / {formatTime(end)}
        </span>
        <span data-testid="recorded-cursor">
          {shown.report.searched.toLocaleString()} seeds searched
        </span>
      </div>
      <PoolSummary report={shown.report} />
      <div className="generation-buckets" aria-label="Payout buckets">
        {shown.report.groups
          .slice(page * pageSize, (page + 1) * pageSize)
          .map((item, index) => {
            const fill =
              item.minimum === 0
                ? item.covered / item.buckets.length
                : item.retained / item.minimum;
            return (
              <button
                type="button"
                key={item.id}
                aria-pressed={item.id === group?.id}
                onClick={() => setSelection(item.id)}
              >
                <span>
                  {fill > 0 && fill < 0.01
                    ? "<1"
                    : Math.min(100, Math.floor(fill * 100))}
                  %
                </span>
                <span className="generation-vessel" aria-hidden="true">
                  <i
                    style={{
                      height:
                        fill > 0
                          ? `max(1px, ${Math.min(1, fill) * 100}%)`
                          : "0",
                      background: rangeColor(page * pageSize + index - 1),
                    }}
                  />
                </span>
                <small>{item.name}</small>
              </button>
            );
          })}
      </div>
      <Pages
        page={page}
        count={Math.ceil(shown.report.groups.length / pageSize)}
        onPage={(next) => {
          setSelection(undefined);
          setPage(next);
        }}
      />
      <p>
        Fill shows minimum seeds or exact payout coverage when a bucket has no
        seed minimum.
      </p>
      {group && <ExactOutcomes key={group.id} group={group} />}
      <Shortfalls items={shown.report.shortfalls} />
      <div className="generation-inspector">
        <div className="studio-preview-actions generation-actions">
          <h3>Discovery history</h3>
          <label>
            Measure{" "}
            <select
              value={metric}
              onChange={(event) =>
                setMetric(
                  event.currentTarget.value === "missingKeys"
                    ? "missingKeys"
                    : "retained",
                )
              }
            >
              <option value="retained">Retained seeds</option>
              <option value="missingKeys">Missing payouts</option>
            </select>
          </label>
        </div>
        <div className="generation-chart" aria-hidden="true">
          {frames.map((frame) => (
            <i
              key={frame.time}
              className={frame.time <= time ? "recorded" : ""}
              style={{ height: `${(frame.report[metric] / max) * 100}%` }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

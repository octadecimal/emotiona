import { memo, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  activateSuccessChime,
  playBucketChime,
} from "../playback/success-chime";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import { multiplier } from "../targets/live-mix-display";
import type { Frame } from "./live-run";
import { payoutRange } from "./report";
import type { GenerationReport } from "./report";

const pageSize = 12;
const vesselShades = [
  "#84aedb",
  "#60d3ee",
  "#68e5ca",
  "#b79cf9",
  "#ffbd75",
  "#ff869f",
] as const;
const chimeFrequencies = [392, 440, 523, 587, 659, 784] as const;
const particleIndices = [0, 1, 2, 3, 4, 5, 6, 7] as const;

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const formatTime = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${Math.floor(ms / 100) % 10}`;
};

function vesselShade(index: number): string {
  return vesselShades[index % vesselShades.length] ?? "#68e5ca";
}

export function PoolSummary({ report }: { report: GenerationReport }) {
  const evidence = report.maximumReturn;
  const totalBuckets = report.groups.reduce(
    (sum, group) => sum + group.buckets.length,
    0,
  );
  const saturatedBuckets = report.groups.reduce(
    (sum, group) => sum + group.saturatedCount,
    0,
  );
  return (
    <dl className="studio-mix-kpis generation-metrics">
      <div>
        <dt>Retained seeds</dt>
        <dd>{report.retained.toLocaleString()}</dd>
      </div>
      {report.retentionPolicy === "per-bucket" && (
        <>
          <div>
            <dt>Retained limit</dt>
            <dd>{report.maxRetained.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Saturated buckets</dt>
            <dd>
              {saturatedBuckets.toLocaleString()} /{" "}
              {totalBuckets.toLocaleString()}
            </dd>
          </div>
        </>
      )}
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
  shade,
}: {
  group: GenerationReport["groups"][number];
  shade: string;
}) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  return (
    <div className="generation-inspector">
      <h3 style={{ color: shade }}>{group.name}</h3>
      <p>
        {percent.format(group.chance)}% planned chance ·{" "}
        {group.retained.toLocaleString()}
        {group.retentionCap !== undefined
          ? ` / ${group.retentionCap.toLocaleString()} retention cap`
          : " retained"}
        {group.minimum > 0
          ? ` / ${group.minimum.toLocaleString()} minimum seeds`
          : ""}
        {group.saturated ? " · Saturated" : ""}
      </p>
      <ul className="generation-details">
        {group.buckets
          .slice(start, start + pageSize)
          .map(
            ({ payout, probability, diversity, retentionCap, saturated }) => (
              <li key={payout.toString()}>
                <div className="generation-detail-row">
                  <strong>{multiplier(payout)}</strong>
                  <span>
                    {saturated && (
                      <span className="generation-saturated-badge">
                        Saturated
                      </span>
                    )}
                    {saturated ? " · " : ""}
                    {percent.format(probability)}% chance
                  </span>
                </div>
                <small>
                  {diversity.distinctSeeds.toLocaleString()}
                  {retentionCap !== undefined
                    ? ` / ${retentionCap.toLocaleString()} cap`
                    : ""}{" "}
                  seeds · {diversity.grids.toLocaleString()} grids ·{" "}
                  {diversity.patterns.toLocaleString()} patterns ·{" "}
                  {diversity.experiences.toLocaleString()} experiences
                </small>
              </li>
            ),
          )}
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

function HistoryChart({
  frames,
  metric,
  time,
  firstTime,
  endTime,
}: {
  frames: readonly Frame[];
  metric: "retained" | "missingKeys";
  time: number;
  firstTime: number;
  endTime: number;
}) {
  const max = Math.max(1, ...frames.map(({ report }) => report[metric]));
  const span = Math.max(1, endTime - firstTime);
  const visible = frames.filter((frame) => frame.time <= time);
  const points = (visible.length > 0 ? visible : frames.slice(0, 1)).map(
    (frame) => {
      const ratioX = frames.length <= 1 ? 1 : (frame.time - firstTime) / span;
      const x = 4 + Math.max(0, Math.min(1, ratioX)) * 492;
      const y = 95 - (frame.report[metric] / max) * 88;
      return { x, y };
    },
  );
  const firstPoint = points[0] ?? { x: 4, y: 95 };
  const lastPoint = points.at(-1) ?? firstPoint;
  const line =
    points.length === 1
      ? `M4 ${lastPoint.y.toFixed(1)} L${lastPoint.x.toFixed(1)} ${lastPoint.y.toFixed(1)}`
      : points
          .map(
            (point, index) =>
              `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
          )
          .join(" ");
  const area = `${line} L${lastPoint.x.toFixed(1)} 96 L4 96 Z`;
  const midpoint = firstTime + (endTime - firstTime) / 2;
  const washId = useId();
  return (
    <>
      <svg
        className="generation-history-svg"
        viewBox="0 0 500 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={washId} x2="0" y2="1">
            <stop offset="0%" stopColor="#68e5ca" stopOpacity="0.39" />
            <stop offset="100%" stopColor="#68e5ca" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M4 7H496M4 51H496M4 95H496"
          stroke="#394759"
          strokeDasharray="4 5"
          fill="none"
        />
        <path d={area} fill={`url(#${washId})`} />
        <path d={line} fill="none" stroke="#68e5ca" strokeWidth="2.5" />
        <circle cx={lastPoint.x} cy={lastPoint.y} r="4" fill="#b1ffee" />
      </svg>
      <div className="generation-time" aria-hidden="true">
        <span>{formatTime(firstTime)}</span>
        <span>{formatTime(midpoint)}</span>
        <span>{formatTime(endTime)}</span>
      </div>
    </>
  );
}

export const Discovery = memo(function Discovery({
  frames,
  liveRunning = false,
}: {
  frames: readonly Frame[];
  liveRunning?: boolean;
}) {
  const first = frames[0];
  const latest = frames.at(-1);
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [sound, setSound] = useState(false);
  const completedRef = useRef<Set<string>>(new Set());
  const allowChimeRef = useRef(false);
  const wasFollowingLiveRef = useRef(false);
  const [reduced, setReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [selection, setSelection] = useState<string>();
  const [page, setPage] = useState(0);
  const [metric, setMetric] = useState<"retained" | "missingKeys">("retained");
  const end = latest?.time ?? 0;
  const advancing = playing && cursor !== null && cursor < end;
  const followingLive = liveRunning && cursor === null;

  useEffect(() => {
    if (!advancing) return;
    let last = performance.now();
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        const time = (now - last) * speed;
        last = now;
        allowChimeRef.current = true;
        setCursor((previous) => Math.min(end, (previous ?? 0) + time));
      },
      reduced ? 500 : 100,
    );
    return () => window.clearInterval(timer);
  }, [advancing, end, reduced, speed]);

  const time =
    first && latest ? Math.min(end, Math.max(first.time, cursor ?? end)) : 0;
  const after = frames.findIndex((sample) => sample.time > time);
  const shown =
    first && latest
      ? after === -1
        ? latest
        : (frames[after - 1] ?? first)
      : undefined;

  useEffect(() => {
    if (!shown) return;
    const canChime =
      sound &&
      (allowChimeRef.current || (followingLive && wasFollowingLiveRef.current));
    allowChimeRef.current = false;
    wasFollowingLiveRef.current = followingLive;
    const nextDone = new Set<string>();
    shown.report.groups.forEach((item, index) => {
      const fill =
        item.minimum === 0
          ? item.covered / Math.max(1, item.buckets.length)
          : item.retained / item.minimum;
      if (fill >= 1) {
        nextDone.add(item.id);
        if (canChime && !completedRef.current.has(item.id)) {
          playBucketChime(
            chimeFrequencies[index % chimeFrequencies.length] ?? 523,
          );
        }
      }
    });
    completedRef.current = nextDone;
  }, [followingLive, shown, sound]);

  if (!first || !latest || !shown) return null;

  const visibleGroups = shown.report.groups.slice(
    page * pageSize,
    (page + 1) * pageSize,
  );
  const selectedIndex = visibleGroups.findIndex(({ id }) => id === selection);
  const group =
    (selectedIndex >= 0 ? visibleGroups[selectedIndex] : undefined) ??
    visibleGroups[0];
  const groupShade = vesselShade(
    page * pageSize + (selectedIndex >= 0 ? selectedIndex : 0),
  );
  const fullBucketCount = shown.report.groups.filter((item) => {
    const fill =
      item.minimum === 0
        ? item.covered / Math.max(1, item.buckets.length)
        : item.retained / item.minimum;
    return fill >= 1;
  }).length;
  const allFilled =
    shown.report.groups.length > 0 &&
    fullBucketCount === shown.report.groups.length &&
    shown.report.missingKeys === 0 &&
    shown.report.shortfalls.length === 0;
  const saturatedGroups = shown.report.groups.filter(
    (item) => item.saturated,
  ).length;
  const activeMotion = followingLive || advancing;
  const statusEyebrow = allFilled
    ? "Quotas filled"
    : shown.report.saturated
      ? "All buckets saturated"
      : activeMotion
        ? "● Discovering outcomes"
        : "Discovery replay";

  function toggleChimes() {
    if (!sound) activateSuccessChime();
    setSound((current) => !current);
  }

  return (
    <section
      className={`studio-preview-card generation-card generation-runbox${reduced ? " generation-reduced" : ""}${!activeMotion ? " generation-stopped" : ""}`}
      aria-label="Recorded discovery"
    >
      <div className="generation-runbox-head">
        <div>
          <div className="studio-preview-eyebrow">{statusEyebrow}</div>
          <h2>Recorded discovery</h2>
          <div className="generation-hero-count">
            <strong>{shown.report.retained.toLocaleString()}</strong>{" "}
            <small>
              {shown.report.retentionPolicy === "per-bucket"
                ? `of ${shown.report.maxRetained.toLocaleString()} retained`
                : "retained"}{" "}
              · {fullBucketCount} of {shown.report.groups.length} buckets full
              {saturatedGroups > 0 ? ` · ${saturatedGroups} saturated` : ""}
            </small>
          </div>
        </div>
        <div className="studio-preview-actions generation-actions generation-controls">
          <button
            type="button"
            className="studio-preview-primary"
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
          <label className="generation-motion-toggle">
            <input
              type="checkbox"
              checked={reduced}
              onChange={(event) => setReduced(event.currentTarget.checked)}
            />{" "}
            Reduced motion
          </label>
        </div>
      </div>

      <div className="generation-buckets" aria-label="Payout buckets">
        {visibleGroups.map((item, index) => {
          const fill =
            item.minimum === 0
              ? item.covered / Math.max(1, item.buckets.length)
              : item.retained / item.minimum;
          const pct = Math.min(100, Math.floor(fill * 100));
          const isDone = fill >= 1;
          const color = vesselShade(page * pageSize + index);
          return (
            <button
              type="button"
              key={item.id}
              aria-pressed={item.id === group?.id}
              style={{ "--vessel-color": color } as CSSProperties}
              onClick={() => setSelection(item.id)}
            >
              <span className="generation-bucket-pct">
                {fill > 0 && fill < 0.01 ? "<1" : pct}%
              </span>
              <span
                className={`generation-vessel${isDone ? " generation-vessel-done" : ""}${item.saturated ? " generation-vessel-saturated" : ""}`}
                aria-hidden="true"
              >
                {!reduced &&
                  !isDone &&
                  !item.saturated &&
                  particleIndices.map((j) => (
                    <em
                      key={j}
                      style={{
                        left: `${7 + ((j * 37) % 86)}%`,
                        animationDelay: `-${((j * 41 + index * 17) % 165) / 100}s`,
                      }}
                    />
                  ))}
                <i
                  style={{
                    height:
                      fill > 0 ? `max(2px, ${Math.min(1, fill) * 100}%)` : "0",
                  }}
                />
              </span>
              <small>{item.name}</small>
              {item.retentionCap !== undefined && (
                <span
                  className={`generation-bucket-cap${item.saturated ? " is-saturated" : ""}`}
                >
                  {item.saturated
                    ? "Saturated"
                    : item.saturatedCount > 0
                      ? `${item.saturatedCount}/${item.buckets.length} sat.`
                      : `Cap ${item.retentionCap.toLocaleString()}`}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="generation-vessel-foot">
        <p>
          Fill shows minimum seeds or exact payout coverage when a bucket has no
          seed minimum.
          {shown.report.retentionPolicy === "per-bucket" &&
            " Saturated buckets keep their earliest matches up to their retention cap while the search continues."}
        </p>
        <button
          type="button"
          className="generation-chimes"
          aria-pressed={sound}
          onClick={toggleChimes}
        >
          Chimes {sound ? "on" : "off"}
        </button>
      </div>

      <Pages
        page={page}
        count={Math.ceil(shown.report.groups.length / pageSize)}
        onPage={(next) => {
          setSelection(undefined);
          setPage(next);
        }}
      />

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
      {group && (
        <ExactOutcomes key={group.id} group={group} shade={groupShade} />
      )}
      <Shortfalls items={shown.report.shortfalls} />

      <div className="generation-inspector generation-history-card">
        <div className="generation-history-head">
          <div>
            <h3>Discovery history</h3>
            <small>
              {metric === "retained"
                ? `${shown.report.retained.toLocaleString()} retained seeds`
                : `${shown.report.missingKeys} missing payouts`}{" "}
              · {fullBucketCount} of {shown.report.groups.length} buckets full
            </small>
          </div>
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
        <HistoryChart
          frames={frames}
          metric={metric}
          time={time}
          firstTime={first.time}
          endTime={end}
        />
      </div>
    </section>
  );
});

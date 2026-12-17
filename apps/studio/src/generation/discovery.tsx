import { memo, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  activateSuccessChime,
  playBucketChime,
} from "../playback/success-chime";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import {
  StageInspector,
  useStageInspector,
} from "../studio-preview/inspector-slot";
import { multiplier } from "../targets/live-mix-display";
import { emitTourEvent } from "../tour-v1/signals";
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

export function vesselShade(index: number): string {
  return vesselShades[index % vesselShades.length] ?? "#68e5ca";
}

function shortVesselLabel(name: string, isLastGroup: boolean): string {
  if (name === "No win") return "0×";
  if (name === "Below 1×") return "<1×";
  const andUp = /^([^×]+)× and up$/u.exec(name);
  if (andUp?.[1]) return `${andUp[1]}+`;
  const openUpper = /^([^×]+)× to <([^×]+)×$/u.exec(name);
  if (openUpper?.[1] && openUpper[2]) return `${openUpper[1]}–${openUpper[2]}`;
  const closedUpper = /^([^×]+)× to ([^×]+)×$/u.exec(name);
  if (closedUpper?.[1] && closedUpper[2]) {
    return isLastGroup
      ? `${closedUpper[1]}+`
      : `${closedUpper[1]}–${closedUpper[2]}`;
  }
  return name;
}

function groupRtpContribution(
  group: GenerationReport["groups"][number],
): number {
  return group.buckets.reduce(
    (sum, item) => sum + (Number(item.payout) / 1_000_000) * item.probability,
    0,
  );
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
        className="studio-preview-outline"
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
        className="studio-preview-outline"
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
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
}: {
  group: GenerationReport["groups"][number];
  shade: string;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
}) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  const subLabel =
    group.retentionCap !== undefined
      ? "Seeds retained / retention cap"
      : group.minimum > 0
        ? "Replay count / seed quota"
        : "Seeds retained";

  return (
    <div className="generation-inspect-section">
      <h4>Exact payouts</h4>
      <p className="generation-inspect-sub">{subLabel}</p>
      <ul className="generation-exact-list">
        {group.buckets
          .slice(start, start + pageSize)
          .map(
            ({ payout, probability, diversity, retentionCap, saturated }) => {
              const payoutKey = payout.toString();
              const denominator =
                retentionCap !== undefined && retentionCap > 0
                  ? retentionCap
                  : group.minimum > 0
                    ? group.minimum
                    : Math.max(1, group.retained);
              const fillPct = Math.min(
                100,
                Math.max(0, (diversity.distinctSeeds / denominator) * 100),
              );
              const canInspect =
                Boolean(onInspectPayout) && diversity.distinctSeeds > 0;
              const isDirty = dirtyPayout === payoutKey;
              const isWeighted = weightedPayouts?.has(payoutKey) ?? false;
              return (
                <li key={payoutKey}>
                  <button
                    type="button"
                    className="generation-wpayout"
                    disabled={!canInspect}
                    onClick={() => {
                      if (canInspect && onInspectPayout) {
                        onInspectPayout(group.id, payout);
                      }
                    }}
                  >
                    <span className="generation-wtop">
                      <b>
                        {multiplier(payout)}
                        {saturated && (
                          <>
                            {" "}
                            <span className="generation-saturated-badge">
                              Saturated
                            </span>
                          </>
                        )}
                      </b>
                      <span className="generation-wcount">
                        {diversity.distinctSeeds.toLocaleString()}
                        {retentionCap !== undefined
                          ? ` / ${retentionCap.toLocaleString()} cap`
                          : group.minimum > 0
                            ? ` / ${group.minimum.toLocaleString()}`
                            : ""}
                      </span>
                      {canInspect && (
                        <span
                          className="generation-wchevron"
                          aria-hidden="true"
                        >
                          ›
                        </span>
                      )}
                    </span>
                    <span
                      className="generation-mini generation-wpayout-bar"
                      aria-hidden="true"
                    >
                      <i style={{ width: `${fillPct}%`, background: shade }} />
                    </span>
                    {isDirty ? (
                      <small className="generation-gold">Unsaved mix</small>
                    ) : isWeighted ? (
                      <small className="generation-green">Weighted</small>
                    ) : null}
                    <small className="generation-exact-meta">
                      {percent.format(probability)}% chance ·{" "}
                      {diversity.grids.toLocaleString()} grids ·{" "}
                      {diversity.patterns.toLocaleString()} patterns ·{" "}
                      {diversity.experiences.toLocaleString()} experiences
                    </small>
                  </button>
                </li>
              );
            },
          )}
      </ul>
      <small className="generation-whint">
        {onInspectPayout
          ? "Select a payout to edit its pattern weights."
          : "Select a saved result to edit pattern weights."}
      </small>
      <Pages
        page={page}
        count={Math.ceil(group.buckets.length / pageSize)}
        onPage={setPage}
      />
    </div>
  );
}

export function BucketInspectorContent({
  group,
  shade = vesselShades[0],
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
  onViewTarget,
}: {
  group?: GenerationReport["groups"][number] | undefined;
  shade?: string | undefined;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
}) {
  if (!group) {
    return (
      <div className="generation-bucket-empty">
        <h3>No bucket selected</h3>
        <p>
          Start a search or select a saved result to inspect payout bucket
          retention, exact payouts, and saturation caps.
        </p>
      </div>
    );
  }
  const rtpContribution = groupRtpContribution(group);
  return (
    <div className="generation-bucket-inspector generation-wside">
      <h3 className="generation-bucket-title" style={{ color: shade }}>
        {group.name}
      </h3>
      <div className="generation-inspect-section">
        <div className="generation-inspect-row">
          <span>Planned chance</span>
          <b>{percent.format(group.chance)}%</b>
        </div>
        <div className="generation-inspect-row">
          <span>RTP contribution</span>
          <b>{percent.format(rtpContribution)}%</b>
        </div>
        {group.minimum > 0 && (
          <div className="generation-inspect-row">
            <span>Seed quota</span>
            <b>{group.minimum.toLocaleString()}</b>
          </div>
        )}
        {group.retentionCap !== undefined && (
          <div className="generation-inspect-row">
            <span>Retention cap</span>
            <b>{group.retentionCap.toLocaleString()}</b>
          </div>
        )}
        <div className="generation-inspect-row">
          <span>Retained</span>
          <b>
            {group.retained.toLocaleString()}
            {group.saturated && (
              <>
                {" · "}
                <span className="generation-saturated-badge">Saturated</span>
              </>
            )}
          </b>
        </div>
      </div>
      <ExactOutcomes
        key={group.id}
        group={group}
        shade={shade}
        weightedPayouts={weightedPayouts}
        dirtyPayout={dirtyPayout}
        onInspectPayout={onInspectPayout}
      />
      <div className="generation-inspect-section">
        <small>
          Seed counts control variety. The planned chance stays fixed as the
          bucket fills.
        </small>
        {onViewTarget && (
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onViewTarget(group)}
          >
            View target →
          </button>
        )}
      </div>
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
      const y = 95 - (frame.report[metric] / max) * 90;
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
          d="M4 5H496M4 50H496M4 95H496"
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
  onViewTarget,
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
  inspectorOverride,
}: {
  frames: readonly Frame[];
  liveRunning?: boolean;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
  inspectorOverride?: { title: string; content: ReactNode } | undefined;
}) {
  const { openInspector } = useStageInspector();
  const first = frames[0];
  const latest = frames.at(-1);
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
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
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!advancing) return;
    let last = performance.now();
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        const delta = (now - last) * speed;
        last = now;
        allowChimeRef.current = true;
        setCursor((previous) => Math.min(end, (previous ?? 0) + delta));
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
        : "Discovery paused";
  const vesselCols = Math.max(1, Math.min(visibleGroups.length, 6));
  const atEnd = time >= end;
  const primaryLabel =
    advancing || followingLive
      ? "Ⅱ Pause"
      : atEnd && !liveRunning
        ? "Replay"
        : "▶ Play";

  function toggleChimes() {
    if (!sound) activateSuccessChime();
    setSound((current) => !current);
  }

  return (
    <>
      <StageInspector title={inspectorOverride?.title ?? "Bucket inspector"}>
        {inspectorOverride ? (
          inspectorOverride.content
        ) : (
          <BucketInspectorContent
            group={group}
            shade={groupShade}
            weightedPayouts={weightedPayouts}
            dirtyPayout={dirtyPayout}
            onInspectPayout={onInspectPayout}
            onViewTarget={onViewTarget}
          />
        )}
      </StageInspector>

      <section
        className={`studio-preview-card generation-card generation-runbox${reduced ? " generation-reduced" : ""}${!activeMotion ? " generation-stopped" : ""}`}
        aria-label="Recorded discovery"
      >
        <div className="generation-runbox-head">
          <div>
            <div className="studio-preview-eyebrow">{statusEyebrow}</div>
            <div className="generation-hero-count">
              <strong>{shown.report.retained.toLocaleString()}</strong>{" "}
              <small>/ {shown.report.maxRetained.toLocaleString()} seeds</small>
            </div>
          </div>
          <div className="generation-controls">
            {liveRunning && cursor !== null && (
              <button
                type="button"
                className="studio-preview-soft"
                onClick={() => {
                  setPlaying(false);
                  setCursor(null);
                }}
              >
                Follow live
              </button>
            )}
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Restart"
              title="Restart"
              disabled={first === latest}
              onClick={() => {
                setCursor(first.time);
                setPlaying(true);
              }}
            >
              ↺
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              aria-label="Playback speed"
              title="Playback speed"
              disabled={first === latest}
              onClick={() =>
                setSpeed((current) =>
                  current === 1 ? 2 : current === 2 ? 4 : 1,
                )
              }
            >
              {speed}×
            </button>
            <button
              type="button"
              className="studio-preview-primary generation-play-toggle"
              disabled={!liveRunning && first === latest}
              onClick={() => {
                if (advancing) {
                  setPlaying(false);
                } else if (followingLive) {
                  setCursor(end);
                  setPlaying(false);
                } else if (atEnd) {
                  if (liveRunning) {
                    setCursor(null);
                    setPlaying(false);
                  } else {
                    setCursor(first.time);
                    setPlaying(true);
                  }
                } else {
                  setPlaying(true);
                }
              }}
            >
              {primaryLabel}
            </button>
          </div>
        </div>

        <div
          className="generation-buckets"
          data-tour="generate-vessels"
          aria-label="Payout buckets"
          style={{ "--vessel-cols": vesselCols } as CSSProperties}
        >
          {visibleGroups.map((item, index) => {
            const globalIndex = page * pageSize + index;
            const fill =
              item.minimum === 0
                ? item.covered / Math.max(1, item.buckets.length)
                : item.retained / item.minimum;
            const pct = Math.min(100, Math.floor(fill * 100));
            const isDone = fill >= 1;
            const color = vesselShade(globalIndex);
            const label = shortVesselLabel(
              item.name,
              globalIndex === shown.report.groups.length - 1,
            );
            return (
              <button
                type="button"
                key={item.id}
                title={item.name}
                aria-pressed={item.id === group?.id}
                style={{ "--vessel-color": color } as CSSProperties}
                onClick={() => {
                  setSelection(item.id);
                  openInspector();
                  emitTourEvent({ type: "generate:vessel" });
                }}
              >
                <span className="generation-bucket-pct">
                  {isDone
                    ? "✓ 100%"
                    : fill > 0 && fill < 0.01
                      ? "<1%"
                      : `${pct}%`}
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
                        fill > 0
                          ? `max(2px, ${Math.min(1, fill) * 100}%)`
                          : "0",
                    }}
                  />
                </span>
                {label !== item.name ? (
                  <>
                    <span className="studio-preview-sr-only">{item.name}</span>
                    <small aria-hidden="true">{label}</small>
                  </>
                ) : (
                  <small>{item.name}</small>
                )}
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
          <small>Share of seed quota filled</small>
          <button
            type="button"
            className="studio-preview-soft generation-chimes"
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

        <input
          type="range"
          className="generation-seek-slider"
          aria-label="Discovery position"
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
        <div className="generation-time">
          <span>{formatTime(time)}</span>
          <span data-testid="recorded-cursor">
            {shown.report.searched.toLocaleString()} seeds searched
          </span>
          <span>{formatTime(end)}</span>
        </div>
      </section>

      <section
        className="studio-preview-card generation-card generation-history-card"
        aria-label="Original discovery run"
      >
        <div className="generation-history-head">
          <h2>Original discovery run</h2>
          <button
            type="button"
            className="studio-preview-soft"
            onClick={() =>
              setMetric((current) =>
                current === "retained" ? "missingKeys" : "retained",
              )
            }
          >
            {metric === "retained" ? "Show remaining" : "Show retained"}
          </button>
        </div>
        <small className="generation-history-caption">
          {metric === "retained"
            ? `${shown.report.retained.toLocaleString()} retained seeds`
            : `${shown.report.missingKeys.toLocaleString()} missing payouts`}{" "}
          · {fullBucketCount} of {shown.report.groups.length} buckets full
          {saturatedGroups > 0 ? ` · ${saturatedGroups} saturated` : ""}
        </small>
        <HistoryChart
          frames={frames}
          metric={metric}
          time={time}
          firstTime={first.time}
          endTime={end}
        />
      </section>

      <section
        className="studio-preview-card generation-card generation-summary-card"
        aria-label="Pool summary"
      >
        <h3>Pool summary</h3>
        <PoolSummary report={shown.report} />
        <Shortfalls items={shown.report.shortfalls} />
      </section>
    </>
  );
});

export function shortfallCount(report: GenerationReport): number {
  const seedDeficit = report.shortfalls.reduce(
    (sum, item) =>
      sum +
      Math.max(0, item.required.distinctSeeds - item.actual.distinctSeeds),
    0,
  );
  return seedDeficit > 0
    ? seedDeficit
    : report.shortfalls.length + report.missingKeys;
}

export function ShortfallCard({
  report,
  statusLabel,
  failureMessage,
  canExtend,
  canInspectWeights,
  onExtend,
  onInspectWeights,
  onViewDiscovery,
}: {
  report: GenerationReport | null;
  statusLabel: string;
  failureMessage?: string | null | undefined;
  canExtend: boolean;
  canInspectWeights: boolean;
  onExtend?: (() => void) | undefined;
  onInspectWeights?: (() => void) | undefined;
  onViewDiscovery: () => void;
}) {
  const [page, setPage] = useState(0);

  if (!report) {
    return (
      <section
        className="studio-preview-card generation-card generation-shortfall-card"
        aria-label="Search shortfall"
      >
        <div className="studio-preview-eyebrow">Search checkpoint</div>
        <h2>No search checkpoint yet</h2>
        <p>
          Start a search or select a saved result to inspect missing payouts,
          diversity shortfalls, and budget extensions.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onViewDiscovery}
        >
          View discovery replay
        </button>
      </section>
    );
  }

  const missingBuckets = report.groups.flatMap((group, groupIndex) =>
    group.buckets
      .filter((item) => item.diversity.distinctSeeds === 0)
      .map((item) => ({
        payout: item.payout,
        probability: item.probability,
        shade: vesselShade(groupIndex),
      })),
  );
  const hasGap =
    report.missingKeys > 0 ||
    report.shortfalls.length > 0 ||
    Boolean(failureMessage);
  const singleExactShortfall =
    report.shortfalls.length === 1 &&
    report.shortfalls[0] &&
    report.shortfalls[0].scope === "exact" &&
    report.shortfalls[0].required.distinctSeeds >
      report.shortfalls[0].actual.distinctSeeds
      ? report.shortfalls[0]
      : null;
  const heading = !hasGap
    ? "All seed quotas filled"
    : singleExactShortfall
      ? `${(singleExactShortfall.required.distinctSeeds - singleExactShortfall.actual.distinctSeeds).toLocaleString()} more ${multiplier(singleExactShortfall.lower)} seeds needed`
      : report.shortfalls.length > 0
        ? `${report.shortfalls.length.toLocaleString()} diversity ${report.shortfalls.length === 1 ? "shortfall" : "shortfalls"} remaining`
        : report.missingKeys > 0
          ? `${report.missingKeys.toLocaleString()} missing ${report.missingKeys === 1 ? "payout" : "payouts"} remaining`
          : statusLabel;

  const pageCount = Math.ceil(report.shortfalls.length / pageSize);
  const safePage = Math.min(page, Math.max(0, pageCount - 1));
  const visibleShortfalls = report.shortfalls.slice(
    safePage * pageSize,
    (safePage + 1) * pageSize,
  );
  const reasonText = failureMessage
    ? failureMessage
    : hasGap
      ? "Required variety is still short. Increasing pattern weights cannot supply distinct outcomes — extend the search budget to retain more seeds."
      : "All required seed counts are met. Replay and mathematical verification stay pending until export.";

  return (
    <section
      className="studio-preview-card generation-card generation-shortfall-card"
      aria-label="Search shortfall"
    >
      <div className="studio-preview-eyebrow">Search checkpoint</div>
      <h2 className="generation-shortfall-title">{heading}</h2>
      <p>Preserve the current pool and search only for missing outcomes.</p>

      <div className="generation-shortfall-rows">
        <div className="generation-inspect-row">
          <span>Retained</span>
          <b>
            {report.retained.toLocaleString()} /{" "}
            {report.maxRetained.toLocaleString()}
          </b>
        </div>
        <div className="generation-inspect-row">
          <span>Seeds evaluated</span>
          <b>{report.searched.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Missing payouts</span>
          <b>{report.missingKeys.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Diversity shortfalls</span>
          <b>{report.shortfalls.length.toLocaleString()}</b>
        </div>
      </div>

      {visibleShortfalls.length > 0 && (
        <div className="generation-scope">
          <h3>Shortfall breakdown</h3>
          <p>
            Each payout range or exact payout tracks its own diversity quota.
          </p>
          <div className="generation-shortfall-bars">
            {visibleShortfalls.map(
              ({ scope, lower, upper, required, actual }, index) => {
                const seedReq = required.distinctSeeds;
                const seedAct = actual.distinctSeeds;
                const fillPct =
                  seedReq > 0
                    ? Math.min(100, (seedAct / seedReq) * 100)
                    : Math.min(
                        100,
                        (Math.max(
                          actual.grids,
                          actual.patterns,
                          actual.experiences,
                        ) /
                          Math.max(
                            1,
                            required.grids,
                            required.patterns,
                            required.experiences,
                          )) *
                          100,
                      );
                const groupIndex = report.groups.findIndex((group) =>
                  group.buckets.some(
                    (bucket) =>
                      bucket.payout >= lower && bucket.payout <= upper,
                  ),
                );
                const shade = vesselShade(groupIndex >= 0 ? groupIndex : index);
                const details = (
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
                  .join(" · ");
                return (
                  <div
                    key={`${scope}-${lower}-${upper}`}
                    className="generation-shortfall-item"
                  >
                    <div className="generation-inspect-row">
                      <span>
                        {payoutRange(lower, upper)} ·{" "}
                        {scope === "whole-range" ? "whole range" : scope}
                      </span>
                      <b>{details}</b>
                    </div>
                    <div className="generation-mini" aria-hidden="true">
                      <i style={{ width: `${fillPct}%`, background: shade }} />
                    </div>
                  </div>
                );
              },
            )}
          </div>
          <Pages page={safePage} count={pageCount} onPage={setPage} />
        </div>
      )}

      {missingBuckets.length > 0 && (
        <div className="generation-scope">
          <h3>Uncovered payouts</h3>
          <p>These required payouts have no retained seeds yet.</p>
          <div className="generation-shortfall-bars">
            {missingBuckets
              .slice(0, pageSize)
              .map(({ payout, probability, shade }) => (
                <div
                  key={payout.toString()}
                  className="generation-shortfall-item"
                >
                  <div className="generation-inspect-row">
                    <span>
                      {multiplier(payout)} · {percent.format(probability)}%
                    </span>
                    <b>0 retained</b>
                  </div>
                  <div className="generation-mini" aria-hidden="true">
                    <i style={{ width: "0%", background: shade }} />
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      <div className="generation-reason">{reasonText}</div>

      <div className="generation-shortfall-actions">
        {hasGap && canExtend && onExtend ? (
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            onClick={onExtend}
          >
            Continue targeted search
          </button>
        ) : !hasGap && canInspectWeights && onInspectWeights ? (
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            onClick={onInspectWeights}
          >
            Review pool weights →
          </button>
        ) : null}
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onViewDiscovery}
        >
          View discovery replay
        </button>
      </div>
    </section>
  );
}

export function ShortfallInspectorContent({
  report,
  statusLabel,
  hasGap,
  canInspectWeights,
  onInspectWeights,
  onViewDiscovery,
}: {
  report: GenerationReport | null;
  statusLabel: string;
  hasGap: boolean;
  canInspectWeights: boolean;
  onInspectWeights?: (() => void) | undefined;
  onViewDiscovery: () => void;
}) {
  if (!report) {
    return (
      <div className="generation-bucket-empty">
        <h3>Run status</h3>
        <p>Start a search or select a saved result to inspect run readiness.</p>
      </div>
    );
  }
  const stillNeeded = shortfallCount(report);
  return (
    <div className="generation-shortfall-inspector">
      <div className="generation-inspect-section">
        <div className="generation-inspect-row">
          <span>Search</span>
          <b>{statusLabel}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Retained</span>
          <b>{report.retained.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Still needed</span>
          <b>{stillNeeded.toLocaleString()}</b>
        </div>
      </div>
      <div className="generation-scope">
        <h4>Export readiness</h4>
        <p className="generation-inspect-sub">
          {hasGap
            ? "Development only. A mandatory quota is incomplete."
            : "All required counts met. Replay and mathematical checks still pending."}
        </p>
        {canInspectWeights && onInspectWeights ? (
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={onInspectWeights}
          >
            Inspect weights
          </button>
        ) : (
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={onViewDiscovery}
          >
            Review discovery
          </button>
        )}
      </div>
    </div>
  );
}

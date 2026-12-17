import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { fraction } from "../targets/allocation-fraction";
import { decimalText, multiplier } from "../targets/live-mix-display";
import { useStudioValue } from "./draft";
import { useStudioPreviewViewer } from "./host";
import { StageInspector, useStageInspector } from "./inspector-slot";
import {
  fitEditCount,
  fitGoals,
  fitHit as hit,
  fitLosses,
  fitPresets,
  fitRtp as rtp,
  fitWeightTotal,
  priorityLossBar,
  weightedFitLoss,
} from "./fit-ranking";
import type { FitWeights } from "./fit-ranking";
import { fitSession } from "./fit-session";
import {
  fitArrangementHelp,
  fitBlockReason,
  fitCountScope,
  fitTargets,
  plannedExactPayouts,
} from "./fit-settings";
import type { FitScope, FitSettings } from "./fit-settings";
import { distributionSymbols } from "./fit-variants";
import { cellWeightRows } from "./reel-source";
import type { FitCandidate, FitMetrics, FitReport } from "./fit-service";
import type { LinesDraft } from "./lines-draft";
import type { EditorProps } from "./registry";
import { emitTourEvent, useTourHost } from "../tour-v1/signals";
import { orchardFreeSpinsTourSeedPrefix } from "./orchard-free-spins";
import { countStops, maxReelLength } from "./reel-constraints";
import { hasArrangementLimits } from "./reel-weighting";
import "./fit.css";

const percent = (format: ReturnType<typeof fraction> | null) =>
  format === null ? "—" : `${decimalText(format, 100n, 2)}%`;
const lossText = (value: ReturnType<typeof fraction> | null) =>
  decimalText(value, 1n, 4);
const candidateName = (candidate: FitCandidate) =>
  `Candidate ${candidate.iteration}`;
const rankCode = (index: number) =>
  index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

const tourFitSampleSeed: readonly number[] = [
  ...orchardFreeSpinsTourSeedPrefix,
  0x4f,
  0x70,
  0x74,
  0x69,
  0x6d,
  0x69,
  0x7a,
  0x65,
];

const rankBadgeColors = ["#68e5ca", "#a8a1f7", "#ffbf78", "#77c5fa"] as const;
const goalPalette: Record<(typeof fitGoals)[number]["key"], string> = {
  rtp: "#68e5ca",
  hit: "#77c5fa",
  edits: "#c1a3ff",
  diversity: "#ffc17b",
};
const name = (draft: LinesDraft, id: string) =>
  draft.symbols.find((symbol) => symbol.id === id)?.name ?? id;

const stopLabels = {
  "space-exhausted": "Search space exhausted",
  "iteration-limit": "Trial limit reached",
  "time-limit": "The search reached its time limit",
  "no-adjustable-parameters": "No adjustable parameters",
};

type FitSession = ReturnType<typeof fitSession>;
type ResultState = Extract<
  ReturnType<FitSession["state"]["get"]>,
  { kind: "report" }
>;
type FitMetric = "rtp" | "hit";
type InspectorMode = "tuning" | "candidate";

function hitInterval({ hits, rounds }: FitMetrics) {
  const p = hits / rounds;
  // Wilson score interval for one binomial hit proportion at nominal 95%.
  const z = 1.96;
  const z2 = z ** 2;
  const center = p + z2 / (2 * rounds);
  const half = z * Math.sqrt((p * (1 - p)) / rounds + z2 / (4 * rounds ** 2));
  const bound = (distance: number) =>
    `${(100 * Math.max(0, Math.min(1, (center + distance) / (1 + z2 / rounds)))).toFixed(1)}%`;
  return `${bound(-half)}–${bound(half)}`;
}

function scopeLabel(draft: LinesDraft, scope: FitScope) {
  if (scope.kind === "arrangement") return `Reel ${scope.reel + 1} arrangement`;
  if (scope.kind === "distribution")
    return `${scope.feature ? "Free Spins" : "Base game"} · ${scope.symbolId ? name(draft, scope.symbolId) + " cell weight" : "cell weights"}`;
  if (scope.kind === "reel") return `Reel ${scope.reel + 1} counts`;
  if (scope.kind === "paytable") return `${name(draft, scope.symbolId)} awards`;
  return scope.awards
    ? scope.reels
      ? scope.reel === undefined
        ? "Awards and reel counts"
        : `Awards and reel ${scope.reel + 1} counts`
      : "Paytable awards"
    : scope.reel === undefined
      ? "Reel counts"
      : `Reel ${scope.reel + 1} counts`;
}

function protectedValues(draft: LinesDraft): readonly string[] {
  const items: string[] = [];

  for (const rule of draft.paytable?.rules ?? []) {
    if (rule.policy === "Locked") {
      const amount = draft.awards.find(
        (award) =>
          award.symbolId === rule.symbolId && award.count === rule.count,
      )?.multiplier;
      items.push(
        `${name(draft, rule.symbolId)} · ${rule.count} matches locked${amount ? ` at ${amount}×` : ""}`,
      );
    } else if (rule.policy === "Bounded" && rule.min && rule.max) {
      items.push(
        `${name(draft, rule.symbolId)} · ${rule.count} matches bounded to ${rule.min}–${rule.max}×`,
      );
    }
  }

  for (const symbol of draft.symbols) {
    if (!symbol.enabled) continue;
    if (symbol.weight.policy === "Locked") {
      items.push(`${symbol.name} · weight locked at ${symbol.weight.value}`);
    } else if (
      symbol.weight.policy === "Bounded" &&
      symbol.weight.min !== undefined &&
      symbol.weight.max !== undefined
    ) {
      items.push(
        `${symbol.name} · weight bounded to ${symbol.weight.min}–${symbol.weight.max}`,
      );
    }
    if (symbol.clustering.policy === "Locked") {
      items.push(
        `${symbol.name} · clustering locked at ${symbol.clustering.value}%`,
      );
    }
  }

  const lockedStopsByReel = new Map<number, number>();
  for (const lock of draft.lockedStops ?? []) {
    lockedStopsByReel.set(
      lock.reel,
      (lockedStopsByReel.get(lock.reel) ?? 0) + 1,
    );
  }
  for (const [reel, count] of [...lockedStopsByReel.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    items.push(
      `Reel ${reel + 1} · ${count} locked ${count === 1 ? "stop" : "stops"}`,
    );
  }

  for (const rule of draft.reelConstraints ?? []) {
    if (rule.fixed !== undefined) {
      items.push(
        `Reel ${rule.reel + 1} · length locked at ${rule.fixed} stops`,
      );
    } else if (rule.min !== undefined || rule.max !== undefined) {
      items.push(
        `Reel ${rule.reel + 1} · length bounded to ${rule.min ?? 1}–${rule.max ?? maxReelLength} stops`,
      );
    }
    for (const lock of rule.counts) {
      items.push(
        `Reel ${rule.reel + 1} · ${name(draft, lock.symbolId)} locked at ${lock.count} ${lock.count === 1 ? "stop" : "stops"}`,
      );
    }
  }

  for (const entry of draft.reelWeights ?? []) {
    if (entry.rows.some(hasArrangementLimits)) {
      items.push(`Reel ${entry.reel + 1} · arrangement limits active`);
    }
  }

  return items;
}

function targetGapLabel(
  metric: FitMetric,
  current: number,
  target: number | null,
) {
  const metricName = metric === "rtp" ? "RTP" : "hit rate";
  if (target === null) return `Natural ${metricName}`;
  const diffPp = (current - target) * 100;
  if (Math.abs(diffPp) < 0.005) return `Natural ${metricName} · on target`;
  return `Natural ${metricName} · ${Math.abs(diffPp).toFixed(2)} pp ${diffPp < 0 ? "below" : "above"} target`;
}

function Convergence({
  report,
  source,
  metric,
  ranking,
  selected,
  statusText,
}: {
  report: FitReport;
  source: LinesDraft;
  metric: FitMetric;
  ranking: ResultState["ranking"];
  selected?: FitCandidate | undefined;
  statusText: string;
}) {
  const washId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 540, height: 155 });

  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextWidth = Math.round(rect.width);
        const nextHeight = Math.round(rect.height);
        setBox((previous) =>
          previous.width === nextWidth && previous.height === nextHeight
            ? previous
            : { width: nextWidth, height: nextHeight },
        );
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const measure = metric === "rtp" ? rtp : hit;
  const goals = fitTargets(source);
  const target = metric === "rtp" ? goals.rtp : goals.hit;
  const numeric = (value: ReturnType<typeof fraction>) =>
    Number(value.numerator) / Number(value.denominator);

  const initial = report.baseline;
  const convergencePoints = report.convergence.map((row) => ({
    trial: row.iteration + 1,
    value: measure(row.metrics),
  }));
  if (initial && convergencePoints[0]?.trial !== 1) {
    convergencePoints.unshift({ trial: 1, value: measure(initial) });
  }

  const tracedRows: {
    candidate: FitCandidate;
    color: string;
    selected: boolean;
  }[] = [];
  const topRows = ranking.slice(0, 3);
  for (const [index, row] of topRows.entries()) {
    tracedRows.push({
      candidate: row.candidate,
      color: rankBadgeColors[index % rankBadgeColors.length] ?? "#68e5ca",
      selected: row.candidate === selected,
    });
  }
  if (selected && !tracedRows.some((entry) => entry.candidate === selected)) {
    const selectedIndex = ranking.findIndex(
      (entry) => entry.candidate === selected,
    );
    tracedRows.push({
      candidate: selected,
      color:
        selectedIndex >= 0
          ? (rankBadgeColors[selectedIndex % rankBadgeColors.length] ??
            "#68e5ca")
          : "#68e5ca",
      selected: true,
    });
  }

  const startMetric =
    (initial ? measure(initial) : convergencePoints[0]?.value) ?? null;
  const activeTrace =
    tracedRows.find((entry) => entry.selected) ?? tracedRows[0];
  const leadMetric = activeTrace
    ? measure(activeTrace.candidate.metrics)
    : (convergencePoints.at(-1)?.value ?? startMetric);
  if (!leadMetric || !startMetric) return null;

  const activeColor = activeTrace?.color ?? "#68e5ca";
  const allValues = [
    numeric(startMetric),
    ...convergencePoints.map((point) => numeric(point.value)),
    ...tracedRows.map((entry) => numeric(measure(entry.candidate.metrics))),
    ...(target ? [numeric(target)] : []),
  ];
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = rawMax - rawMin || Math.max(0.01, Math.abs(rawMax) * 0.05);
  const lo = rawMin - span * 0.12;
  const hi = rawMax + span * 0.2;

  const padLeft = 9;
  const padRight = 12;
  const plotTop = 18;
  const plotBottom = Math.max(plotTop + 20, box.height - 8);
  const plotWidth = Math.max(40, box.width - padLeft - padRight);
  const plotHeight = plotBottom - plotTop;

  const x = (trial: number) =>
    report.pointsInBudget <= 1
      ? padLeft
      : padLeft +
        (plotWidth * (trial - 1)) / Math.max(1, report.pointsInBudget - 1);
  const y = (value: number) =>
    plotBottom - ((value - lo) / (hi - lo || 1)) * plotHeight;

  const endX =
    report.pointsInBudget <= 1
      ? padLeft + plotWidth
      : x(Math.max(1, report.iterationsEvaluated));
  const startY = y(numeric(startMetric));

  const leaderHash = report.convergence.at(-1)?.snapshotHash;
  const tracePath = (candidate: FitCandidate) => {
    if (
      leaderHash &&
      candidate.snapshotHash === leaderHash &&
      convergencePoints.length > 1
    ) {
      const steps = convergencePoints
        .map(({ trial, value }, index) => {
          const px = x(trial);
          const py = y(numeric(value));
          return index === 0 ? `M${px} ${py}` : `H${px} V${py}`;
        })
        .join(" ");
      return `${steps} H${endX}`;
    }
    const trialX = Math.max(
      padLeft + 1,
      Math.min(endX, x(candidate.iteration + 1)),
    );
    const candidateY = y(numeric(measure(candidate.metrics)));
    return `M${padLeft} ${startY} L${trialX} ${candidateY} H${endX}`;
  };

  const fallbackPath = convergencePoints
    .map(({ trial, value }, index) => {
      const px = x(trial);
      const py = y(numeric(value));
      return index === 0 ? `M${px} ${py}` : `H${px} V${py}`;
    })
    .join(" ");

  const sortedTraces = [...tracedRows].sort(
    (left, right) => Number(left.selected) - Number(right.selected),
  );
  const progressRatio =
    report.pointsInBudget > 0
      ? Math.min(1, report.iterationsEvaluated / report.pointsInBudget)
      : 1;
  const targetY = target ? y(numeric(target)) : null;

  return (
    <div className="studio-fit-convergence">
      <div className="studio-fit-chartline">
        <b className="studio-fit-big" style={{ color: activeColor }}>
          {percent(leadMetric)}
        </b>
        <small>
          {targetGapLabel(
            metric,
            numeric(leadMetric),
            target ? numeric(target) : null,
          )}
        </small>
      </div>
      <div ref={frameRef} className="studio-fit-chart-frame">
        <svg
          className="studio-fit-trace"
          viewBox={`0 0 ${box.width} ${box.height}`}
          role="img"
          aria-label="Candidate estimates by search iteration"
        >
          <defs>
            <linearGradient id={washId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={activeColor} stopOpacity="0.18" />
              <stop offset="100%" stopColor={activeColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((fractionX) => {
            const gx = padLeft + fractionX * plotWidth;
            return (
              <path
                key={fractionX}
                d={`M${gx} 10 V${plotBottom}`}
                stroke="#29394b"
                fill="none"
              />
            );
          })}
          {[0, 0.36, 0.72].map((fractionY) => {
            const gy = plotBottom - fractionY * plotHeight;
            return (
              <path
                key={fractionY}
                d={`M${padLeft} ${gy} H${padLeft + plotWidth}`}
                stroke="#2a3948"
                fill="none"
              />
            );
          })}
          {target && targetY !== null && (
            <>
              <path
                d={`M${padLeft} ${targetY} H${padLeft + plotWidth}`}
                stroke="#c7d5dd"
                strokeDasharray="4 5"
                fill="none"
              />
              <text
                x={padLeft}
                y={Math.max(12, Math.min(plotBottom - 4, targetY - 5))}
                fill="#c2cfe2"
                fontSize="11"
              >
                Target {percent(target)}
              </text>
            </>
          )}
          {sortedTraces.length > 0 ? (
            sortedTraces.map(({ candidate, color, selected: isSelected }) => {
              const path = tracePath(candidate);
              const cy = y(numeric(measure(candidate.metrics)));
              return (
                <g key={candidate.snapshotHash}>
                  {isSelected && (
                    <path
                      d={`${path} V${plotBottom} H${padLeft} Z`}
                      fill={`url(#${washId})`}
                    />
                  )}
                  <path
                    d={path}
                    fill="none"
                    stroke={color}
                    strokeOpacity={isSelected ? 1 : 0.7}
                    strokeWidth={isSelected ? 2.8 : 1.7}
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={endX}
                    cy={cy}
                    r={isSelected ? 4.5 : 3}
                    fill={color}
                  />
                </g>
              );
            })
          ) : (
            <g>
              <path
                d={`${fallbackPath} H${endX} V${plotBottom} H${padLeft} Z`}
                fill={`url(#${washId})`}
              />
              <path
                d={`${fallbackPath} H${endX}`}
                fill="none"
                stroke="#68e5ca"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <circle
                cx={endX}
                cy={y(numeric(leadMetric))}
                r="4.5"
                fill="#68e5ca"
              />
            </g>
          )}
        </svg>
      </div>
      <div className="studio-fit-status-row" role="status">
        <span>Start {percent(startMetric)}</span>
        <span>
          {statusText} · {report.iterationsEvaluated.toLocaleString("en-US")} /{" "}
          {report.pointsInBudget.toLocaleString("en-US")} trials
        </span>
      </div>
      <div className="studio-fit-meter" aria-hidden="true">
        <i style={{ width: `${(progressRatio * 100).toFixed(1)}%` }} />
      </div>
    </div>
  );
}

function TrialHistory({
  report,
  metric,
}: {
  report: FitReport;
  metric: FitMetric;
}) {
  const measure = metric === "rtp" ? rtp : hit;
  const points = report.convergence.map((row) => ({
    trial: row.iteration + 1,
    value: measure(row.metrics),
  }));
  if (report.baseline && points[0]?.trial !== 1) {
    points.unshift({ trial: 1, value: measure(report.baseline) });
  }
  if (points.length === 0) return null;
  return (
    <details className="studio-fit-trials">
      <summary>Leading results by trial</summary>
      <ol>
        {points.map(({ trial, value }) => (
          <li key={trial}>
            Trial {trial} · {percent(value)}
          </li>
        ))}
      </ol>
    </details>
  );
}

function CandidateChanges({
  original,
  preview,
  candidate,
  variants,
}: {
  original: LinesDraft;
  preview: LinesDraft;
  candidate: FitCandidate;
  variants: FitSettings["variants"];
}) {
  const weightedReelChanged = candidate.edits.counts.some(({ reel }) =>
    original.reelWeights?.some(
      (entry) => entry.reel === reel && entry.rows.length > 0,
    ),
  );
  const weightChange =
    variants?.kind === "weights"
      ? {
          id: variants.symbolId,
          before: variants.weights.find(
            ([id]) => id === variants.symbolId,
          )?.[1],
          after: (variants.feature
            ? preview.featureWeights
            : cellWeightRows(preview)
          )?.find(([id]) => id === variants.symbolId)?.[1],
        }
      : undefined;
  return (
    <>
      <ul className="studio-fit-diffs">
        {weightChange && (
          <li>
            <span>
              {name(original, weightChange.id)} ·{" "}
              {variants?.kind === "weights" && variants.feature
                ? "Free Spins"
                : "Base game"}{" "}
              cell weight
            </span>
            {weightChange.before} → <strong>{weightChange.after}</strong>
          </li>
        )}
        {candidate.edits.awards.map(({ symbolId, count, amount }) => (
          <li key={`${symbolId}:${count}`}>
            <span>
              {name(original, symbolId)} · {count} matches
            </span>
            {
              original.awards.find(
                (award) => award.symbolId === symbolId && award.count === count,
              )?.multiplier
            }
            × → <strong>{multiplier(BigInt(amount))}</strong>
          </li>
        ))}
        {candidate.edits.counts.map(({ reel, symbolId, count }) => (
          <li key={`${reel}:${symbolId}`}>
            <span>
              Reel {reel + 1} · {name(original, symbolId)}
            </span>
            {countStops(original.strips[reel] ?? [], symbolId)} →{" "}
            <strong>{count} stops</strong>
          </li>
        ))}
      </ul>
      {preview.strips.map((strip, reel) => {
        const old = original.strips[reel] ?? [];
        const changed = Array.from(
          { length: Math.max(old.length, strip.length) },
          (_, stop) => ({ stop, before: old[stop], symbol: strip[stop] }),
        ).filter(({ before, symbol }) => before !== symbol);
        return (
          changed.length > 0 && (
            <details key={reel} className="studio-fit-strip">
              <summary>
                Reel {reel + 1} will be rebuilt · {changed.length}{" "}
                {changed.length === 1 ? "stop" : "stops"} changed
                {old.length !== strip.length &&
                  ` · ${old.length} → ${strip.length} stops`}
              </summary>
              <ul>
                {changed.map(({ stop, before, symbol }) => (
                  <li key={stop}>
                    Stop {stop + 1} ·{" "}
                    {before ? name(original, before) : "Empty"} →{" "}
                    {symbol ? name(original, symbol) : "Removed"}
                  </li>
                ))}
              </ul>
            </details>
          )
        );
      })}
      {weightedReelChanged && (
        <p className="studio-fit-fine">
          Regenerating a reel in Reels uses its saved frequency weights.
        </p>
      )}
    </>
  );
}

function MetricComparison({
  report,
  original,
  candidate,
}: {
  report: FitReport;
  original: LinesDraft;
  candidate?: FitCandidate | undefined;
}) {
  const targets = fitTargets(original);
  return (
    <div
      className="studio-fit-metrics"
      role="table"
      aria-label="Selected candidate natural odds"
    >
      <div className="studio-fit-metric studio-fit-metric-head" role="row">
        <small role="columnheader">Natural odds</small>
        <small role="columnheader">Current</small>
        <small role="columnheader">Proposed</small>
        <small role="columnheader">Target</small>
      </div>
      <div className="studio-fit-metric" role="row">
        <span role="rowheader">RTP</span>
        <span role="cell">
          {percent(report.baseline && rtp(report.baseline))}
        </span>
        <b className="studio-fit-green" role="cell">
          {percent(candidate ? rtp(candidate.metrics) : null)}
        </b>
        <span role="cell">{percent(targets.rtp)}</span>
      </div>
      <div className="studio-fit-metric" role="row">
        <span role="rowheader">Hit rate</span>
        <span role="cell">
          {percent(report.baseline && hit(report.baseline))}
        </span>
        <b className="studio-fit-green" role="cell">
          {percent(candidate ? hit(candidate.metrics) : null)}
        </b>
        <span role="cell">{percent(targets.hit)}</span>
      </div>
    </div>
  );
}

function ProtectedValues({ draft }: { draft: LinesDraft }) {
  const items = useMemo(() => protectedValues(draft), [draft]);
  const shown = items.slice(0, 5);
  const extra = items.slice(5);
  return (
    <div className="studio-fit-scope">
      <b className="studio-fit-gold">◆ Protected values</b>
      {items.length > 0 ? (
        <>
          <ul className="studio-fit-protected-list">
            {shown.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
          {extra.length > 0 && (
            <details className="studio-fit-protected-more">
              <summary>
                +{extra.length} more protected{" "}
                {extra.length === 1 ? "value" : "values"}
              </summary>
              <ul className="studio-fit-protected-list">
                {extra.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p className="studio-fit-fine">
          No locked or bounded values yet. Locks set in Symbols, Reels, or
          Paytable always apply.
        </p>
      )}
    </div>
  );
}

function PriorityControls({
  actions,
  hasRtp,
  disabled,
  canRank,
  leader,
  leaderCode,
}: {
  actions: FitSession;
  hasRtp: boolean;
  disabled: boolean;
  canRank: boolean;
  leader?: FitCandidate | undefined;
  leaderCode?: string | undefined;
}) {
  const { mode, preset, weights, custom } = useStudioValue(actions.priority);
  const presets = Object.entries(fitPresets);
  return (
    <fieldset
      className="studio-fit-fieldset"
      data-tour="optimize-priority"
      disabled={disabled}
    >
      <legend className="studio-preview-sr-only">Priorities</legend>
      <div
        className="studio-fit-switch studio-fit-prefs"
        role="group"
        aria-label="Priority mode"
      >
        <button
          type="button"
          className={mode === "basic" ? "studio-preview-soft" : undefined}
          aria-pressed={mode === "basic"}
          onClick={() => actions.setMode("basic")}
        >
          Basic
        </button>
        <button
          type="button"
          className={mode === "advanced" ? "studio-preview-soft" : undefined}
          aria-pressed={mode === "advanced"}
          onClick={() => actions.setMode("advanced")}
        >
          Advanced
        </button>
      </div>
      <div className="studio-fit-scope">
        <h3>Priorities</h3>
        {mode === "basic" ? (
          <>
            <label className="studio-fit-select-field">
              <span className="studio-preview-sr-only">Priority preset</span>
              <select
                value={preset}
                onChange={(event) => {
                  const key = event.currentTarget.value;
                  if (
                    key === "custom" ||
                    key === "rtp" ||
                    key === "edits" ||
                    key === "hit" ||
                    key === "diversity"
                  )
                    actions.setPreset(key);
                }}
              >
                {presets.map(([key, entry]) => (
                  <option key={key} value={key}>
                    {entry.label}
                  </option>
                ))}
                {custom && <option value="custom">Custom weights</option>}
              </select>
            </label>
            <p className="studio-fit-fine">
              Choose a starting point. Fine-tune its weights in Advanced.
            </p>
          </>
        ) : (
          <>
            <p className="studio-fit-fine">
              Relative weights. Zero ignores an objective.
            </p>
            <div className="studio-fit-sliders">
              {fitGoals.map(({ key, label }) => {
                const color = goalPalette[key];
                return (
                  <label key={key} className="studio-fit-slab">
                    <span>
                      {label}
                      <b aria-hidden="true" style={{ color }}>
                        {weights[key]}
                      </b>
                    </span>
                    <input
                      aria-label={label}
                      type="range"
                      min="0"
                      max="100"
                      value={weights[key]}
                      disabled={key === "rtp" && !hasRtp}
                      style={{ accentColor: color }}
                      onChange={(event) =>
                        actions.setWeight(
                          key,
                          event.currentTarget.valueAsNumber,
                        )
                      }
                    />
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              className="studio-preview-outline studio-fit-sm studio-preview-full"
              onClick={() => actions.setPreset("rtp")}
            >
              Reset weights
            </button>
          </>
        )}
        {!canRank && (
          <p role="alert" className="studio-fit-gold studio-fit-fine">
            {hasRtp
              ? "Give at least one objective a weight."
              : "Give at least one available objective a weight."}
          </p>
        )}
        {canRank && leader && (
          <div className="studio-fit-callout">
            Leading fit ·{" "}
            <strong>
              {leaderCode ? `${leaderCode} / ` : ""}
              {candidateName(leader)}
            </strong>
          </div>
        )}
        <p className="studio-fit-fine">
          Changing priorities reranks the existing search.
        </p>
        {!hasRtp && (
          <p className="studio-fit-fine">
            RTP accuracy is unavailable without a planned RTP.
          </p>
        )}
      </div>
    </fieldset>
  );
}

function ScopeControls({
  draft,
  scope,
  session,
  disabled,
  distribution,
  symbolSelected,
  eligible,
  preferredReel,
}: {
  draft: LinesDraft;
  scope: FitScope;
  session: FitSession;
  disabled: boolean;
  distribution: readonly { id: string; name: string }[];
  symbolSelected: boolean;
  eligible: readonly number[];
  preferredReel: number | undefined;
}) {
  const variantScope =
    scope.kind === "arrangement" || scope.kind === "distribution"
      ? scope
      : undefined;
  return (
    <div className="studio-fit-scope" data-tour="optimize-scope">
      <h3>Allowed changes</h3>
      <fieldset className="studio-fit-fieldset" disabled={disabled}>
        <legend className="studio-preview-sr-only">Allowed changes</legend>
        <label className="studio-fit-select-field">
          <span>Search scope</span>
          <select
            value={
              scope.kind === "distribution"
                ? scope.feature
                  ? "feature"
                  : "base"
                : scope.kind === "arrangement"
                  ? "arrangement"
                  : "classic"
            }
            onChange={(event) => {
              const choice = event.currentTarget.value;
              const constraint =
                variantScope?.requiredPayout !== undefined
                  ? { requiredPayout: variantScope.requiredPayout }
                  : {};
              if (choice === "arrangement") {
                session.setScope({
                  kind: "arrangement",
                  reel: scope.kind === "reel" ? scope.reel : 0,
                  ...constraint,
                });
              } else if (choice === "feature" || choice === "base") {
                const feature = choice === "feature";
                const symbolId =
                  distributionSymbols(draft, feature)[0]?.id ?? "";
                session.setScope({
                  kind: "distribution",
                  feature,
                  symbolId,
                  ...constraint,
                });
              } else {
                session.setScope({ kind: "all", awards: true, reels: false });
              }
            }}
          >
            <option value="classic">Awards and reel counts</option>
            <option value="arrangement">Reel arrangement</option>
            <option value="base">Base cell weights</option>
            <option value="feature">Free Spins cell weights</option>
          </select>
        </label>
        {scope.kind === "arrangement" && (
          <>
            <label className="studio-fit-select-field">
              <span>Reel</span>
              <select
                value={scope.reel}
                onChange={(event) =>
                  session.setScope({
                    ...scope,
                    reel: Number(event.currentTarget.value),
                  })
                }
              >
                {draft.strips.map((_, reel) => (
                  <option key={reel} value={reel}>
                    Reel {reel + 1}
                  </option>
                ))}
              </select>
            </label>
            <p className="studio-fit-fine">
              Tries changes to order and clustering. Length varies within the
              bounds set in Reels.
            </p>
          </>
        )}
        {scope.kind === "distribution" && distribution.length > 0 && (
          <label className="studio-fit-select-field">
            <span>Symbol weight</span>
            <select
              value={symbolSelected ? scope.symbolId : ""}
              onChange={(event) =>
                session.setScope({
                  ...scope,
                  symbolId: event.currentTarget.value,
                })
              }
            >
              {!symbolSelected && <option value="">Choose a symbol</option>}
              {distribution.map(({ id, name: symbolName }) => (
                <option key={id} value={id}>
                  {symbolName}
                </option>
              ))}
            </select>
          </label>
        )}
        {variantScope && (
          <label className="studio-fit-select-field">
            <span>Required exact payout</span>
            <select
              title="A trial must observe this payout in its sample."
              value={variantScope.requiredPayout ?? ""}
              onChange={(event) =>
                session.setScope({
                  ...variantScope,
                  requiredPayout: event.currentTarget.value,
                })
              }
            >
              <option value="">None</option>
              {plannedExactPayouts(draft).map((payout) => (
                <option key={payout} value={payout}>
                  {multiplier(BigInt(payout))}
                </option>
              ))}
            </select>
          </label>
        )}
        {scope.kind === "all" ? (
          <div className="studio-fit-checkboxes">
            <label className="studio-fit-field">
              <input
                type="checkbox"
                checked={scope.awards}
                onChange={(event) => {
                  const reel = preferredReel;
                  session.setScope({
                    ...scope,
                    awards: event.currentTarget.checked,
                    ...(event.currentTarget.checked &&
                      scope.reels &&
                      reel !== undefined && { reel }),
                  });
                }}
              />
              <span>Paytable awards</span>
            </label>
            <label className="studio-fit-field">
              <input
                type="checkbox"
                checked={scope.reels}
                onChange={(event) => {
                  const reel = preferredReel;
                  session.setScope({
                    ...scope,
                    reels: event.currentTarget.checked,
                    ...(event.currentTarget.checked &&
                      scope.awards &&
                      reel !== undefined && { reel }),
                  });
                }}
              />
              <span>Reel counts</span>
            </label>
            {scope.reels && (
              <label className="studio-fit-select-field">
                <span>Reels</span>
                <select
                  value={scope.reel ?? ""}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    session.setScope({
                      kind: "all",
                      awards: scope.awards,
                      reels: true,
                      ...(value !== "" && { reel: Number(value) }),
                    });
                  }}
                >
                  <option value="">All reels</option>
                  {draft.strips.map((_, reel) => (
                    <option
                      key={reel}
                      value={reel}
                      disabled={!eligible.includes(reel)}
                    >
                      Reel {reel + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ) : (
          !variantScope && (
            <button
              type="button"
              className="studio-preview-outline studio-fit-sm studio-preview-full"
              onClick={() =>
                session.setScope({ kind: "all", awards: true, reels: false })
              }
            >
              Change scope
            </button>
          )
        )}
      </fieldset>
    </div>
  );
}

function CandidateInspectorBody({
  state,
  actions,
  applying,
  pending,
  weights,
  onEditScope,
}: {
  state: ResultState;
  actions: FitSession;
  applying: boolean;
  pending: boolean;
  weights: FitWeights;
  onEditScope: () => void;
}) {
  const { comparison, ranking, selected, preview, problem } = state;
  if (!selected) return null;
  const {
    report,
    scoring,
    settings,
    revision: { value: original },
  } = comparison;
  const chosen = ranking.find((row) => row.candidate === selected);
  const baselineLoss = report.baseline
    ? weightedFitLoss(fitLosses(report.baseline, 0, scoring), weights)
    : null;

  return (
    <section className="studio-fit-inspector" aria-label="Candidate changes">
      <h2>{candidateName(selected)} changes</h2>
      <p className="studio-fit-fine">
        {selected.metrics.distinctPayouts} distinct payouts{" "}
        {report.method === "sampled" ? "observed" : "enumerated"}
      </p>
      {preview ? (
        <CandidateChanges
          original={original}
          preview={preview}
          candidate={selected}
          variants={settings.variants}
        />
      ) : (
        !problem && <p role="status">Verifying candidate snapshot…</p>
      )}
      {problem && <p role="alert">{problem}</p>}
      <button
        type="button"
        className="studio-preview-primary studio-preview-full"
        data-tour="optimize-apply"
        disabled={!chosen || !preview || applying || pending || !!problem}
        onClick={() => void actions.apply()}
      >
        {applying ? "Applying candidate…" : "Apply candidate"}
      </button>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onEditScope}
      >
        Edit search scope
      </button>
      {chosen && (
        <details className="studio-fit-losses studio-fit-scope" open>
          <summary>Priority loss · {lossText(chosen.loss)}</summary>
          <dl>
            {fitGoals.map(({ key, short }) => (
              <div key={key}>
                <dt>{short}</dt>
                <dd>
                  {lossText(chosen.losses[key])} · weight{" "}
                  {chosen.losses[key] === null ? "—" : weights[key]}
                </dd>
              </div>
            ))}
          </dl>
          {baselineLoss && (
            <p className="studio-fit-fine">
              Current draft loss · {lossText(baselineLoss)}
            </p>
          )}
          <p className="studio-fit-fine">
            Lower is better. RTP and hit rate losses divide each absolute gap by{" "}
            {decimalText(scoring.oddsGapScale, 100n, 0)} percentage points, so
            larger gaps can score above 1. The weighted mean also uses edits per{" "}
            {scoring.eligibleEdits} eligible parameters and the share of the{" "}
            {scoring.diversityGoal} distinct payout goal still missing. Zero
            payout counts toward coverage.
          </p>
        </details>
      )}
      {report.method === "sampled" && report.baseline && (
        <p className="studio-fit-fine">
          Hit rate uncertainty, nominal 95% intervals per trial. Current{" "}
          {hitInterval(report.baseline)} · Proposed{" "}
          {hitInterval(selected.metrics)}. Selection on the same sample can
          favor chance improvements.
        </p>
      )}
    </section>
  );
}

function CompareCandidatesCard({
  state,
  applying,
  weights,
  onSelectCandidate,
}: {
  state: ResultState;
  applying: boolean;
  weights: FitWeights;
  onSelectCandidate: (candidate: FitCandidate) => void;
}) {
  const { comparison, ranking, selected } = state;
  const {
    report,
    scoring,
    settings,
    evidence,
    revision: { value: original },
  } = comparison;
  const requiredPayout = settings.constraints?.requiredPayouts[0];
  return (
    <div className="studio-fit-results">
      <section
        className="studio-preview-card"
        aria-label="Candidate comparison"
      >
        <div className="studio-fit-lead">
          <h2>Compare candidates</h2>
          <small>
            {evidence.length}{" "}
            {evidence.length === 1 ? "candidate" : "candidates"}
          </small>
        </div>
        <p className="studio-fit-fine studio-fit-subtitle">
          {report.rounds}{" "}
          {report.method === "exact"
            ? "enumerated stop tuples"
            : settings.variants
              ? "sampled complete rounds using the same seeds"
              : "shared sampled stop tuples"}{" "}
          per trial
        </p>
        {requiredPayout !== undefined && (
          <p className="studio-fit-fine">
            Required payout · {multiplier(BigInt(requiredPayout))} must appear
            in the sample.
          </p>
        )}
        {report.baseline === null && (
          <p className="studio-fit-fine">
            {settings.variants && report.iterationsEvaluated > 0
              ? "The current draft did not settle every sampled round within the execution limits. Review the active rules and run a new comparison."
              : "The search stopped before measuring the current draft. Try a smaller scope, such as one reel or paytable row."}
          </p>
        )}
        {report.stopReason === "time-limit" && report.baseline && (
          <p className="studio-fit-fine">
            You can review the trials that finished before the time limit.
          </p>
        )}
        {report.baseline && evidence.length === 0 && (
          <p className="studio-fit-fine">
            No eligible change was found in this search.
          </p>
        )}
        {ranking.length > 0 && (
          <div
            className="studio-fit-ranked"
            data-tour="optimize-candidates"
            role="region"
            aria-label="Ranked candidates"
            tabIndex={0}
          >
            <div
              className="studio-fit-pick-table"
              role="table"
              aria-label="Ranked candidates"
            >
              <div
                className="studio-fit-pick studio-fit-pick-labels"
                role="row"
              >
                <span role="columnheader">Candidate</span>
                <span role="columnheader">RTP</span>
                <span role="columnheader">Hit rate</span>
                <span role="columnheader">Edits</span>
                <span role="columnheader">Loss</span>
              </div>
              {ranking.map(({ candidate: row, loss }, index) => {
                const badgeColor =
                  rankBadgeColors[index % rankBadgeColors.length] ?? "#68e5ca";
                const isSelected = selected === row;
                return (
                  <div
                    key={row.snapshotHash}
                    role="row"
                    className={`studio-fit-pick${isSelected ? " selected" : ""}`}
                    data-selected={isSelected ? "true" : undefined}
                  >
                    <span role="rowheader" className="studio-fit-candidate">
                      <span
                        className="studio-fit-badge"
                        aria-hidden="true"
                        data-rank={rankCode(index)}
                        style={{ "--badge-color": badgeColor } as CSSProperties}
                      />
                      <button
                        type="button"
                        className="studio-fit-row-trigger"
                        aria-pressed={isSelected}
                        disabled={applying}
                        onClick={() => onSelectCandidate(row)}
                      >
                        {candidateName(row)}
                      </button>
                    </span>
                    <span role="cell">{percent(rtp(row.metrics))}</span>
                    <span role="cell">{percent(hit(row.metrics))}</span>
                    <span role="cell">
                      {fitEditCount(row, scoring.usesVariants)}
                    </span>
                    <span role="cell">{lossText(loss)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {report.baseline !== null && (
          <MetricComparison
            report={report}
            original={original}
            candidate={selected}
          />
        )}
        {ranking.length > 0 && (
          <div className="studio-fit-score-section" aria-hidden="true">
            <div className="studio-fit-lead">
              <h3>Priority fit</h3>
              <small>Lower loss · longer bar</small>
            </div>
            {ranking
              .slice(0, 5)
              .map(({ candidate: row, loss, losses }, index) => {
                const { segments } = priorityLossBar(loss, losses, weights);
                return (
                  <div key={row.snapshotHash} className="studio-fit-score-row">
                    <b>{rankCode(index)}</b>
                    <div className="studio-fit-score-track">
                      {segments.map(({ key, percent: segmentPercent }) =>
                        segmentPercent > 0 ? (
                          <i
                            key={key}
                            style={{
                              width: `${segmentPercent.toFixed(1)}%`,
                              background: goalPalette[key],
                            }}
                          />
                        ) : null,
                      )}
                    </div>
                    <b>{lossText(loss)}</b>
                  </div>
                );
              })}
            <div className="studio-fit-score-legend">
              <span style={{ color: goalPalette.rtp }}>● RTP</span>
              <span style={{ color: goalPalette.hit }}>● Hit rate</span>
              <span style={{ color: goalPalette.edits }}>● Fewer edits</span>
              <span style={{ color: goalPalette.diversity }}>● Diversity</span>
            </div>
          </div>
        )}
        {report.method === "sampled" && report.baseline && (
          <p className="studio-fit-fine">
            Rare payouts can be missed by these samples. The job reports total
            return without payout variance, so an RTP interval is unavailable.
          </p>
        )}
        {report.rejections.length > 0 && (
          <details className="studio-fit-trials">
            <summary>Rejected trials</summary>
            <ul>
              {report.rejections.map(({ reason, count }) => (
                <li key={reason}>
                  {reason.replaceAll("-", " ")} · {count}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {report.rejections.some(
        ({ reason }) =>
          reason === "required-payout-unobserved" ||
          reason === "required-payout-missing",
      ) && (
        <section className="studio-preview-card" aria-label="Suggestions">
          <h2>Suggestions</h2>
          <p>
            Some trials did not produce every required exact payout. Check the
            award and active rules in Game, or use generation for a larger
            search. Missing a payout in a sample does not establish that it is
            unreachable.
          </p>
        </section>
      )}
    </div>
  );
}

export function FitView({
  draft,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const viewer = useStudioPreviewViewer();
  const tourHost = useTourHost();
  const { openInspector } = useStageInspector();
  const session = fitSession(draft);
  const current = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const scope = useStudioValue(session.scope);
  const state = useStudioValue(session.state);
  const heading = useId();
  const [metric, setMetric] = useState<FitMetric>("rtp");
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>("tuning");
  const [seenComparison, setSeenComparison] = useState<
    ResultState["comparison"] | undefined
  >(undefined);

  const comparison = state.kind === "report" ? state.comparison : undefined;
  const stale =
    state.kind === "stale" || (!!comparison && current !== comparison.revision);
  const activeReport = state.kind === "report" && !stale ? state : undefined;

  if (activeReport?.comparison !== seenComparison) {
    setSeenComparison(activeReport?.comparison);
    setInspectorMode(activeReport?.selected ? "candidate" : "tuning");
  }

  const running = state.kind === "running";
  const applying = useStudioValue(session.applying);
  const variantScope =
    scope.kind === "arrangement" || scope.kind === "distribution";
  const distribution =
    scope.kind === "distribution"
      ? distributionSymbols(current.value, scope.feature)
      : [];
  const symbolSelected =
    scope.kind !== "distribution" ||
    distribution.some(({ id }) => id === scope.symbolId);
  const blocked =
    fitBlockReason(current.value, scope) ??
    (scope.kind === "distribution" && distribution.length === 0
      ? "Unlock a symbol weight to fit this distribution."
      : undefined);
  const applied = useStudioValue(session.appliedRevision) === current;
  const { weights } = useStudioValue(session.priority);
  const hasRtp = fitTargets(current.value).rtp !== null;
  const canRank = fitWeightTotal(weights, hasRtp) > 0;
  const { included, excluded } = fitCountScope(current.value, scope);
  const mayFitAwards =
    scope.kind === "paytable" || (scope.kind === "all" && scope.awards);
  const excludedReels = excluded.map((reel) => reel + 1).join(", ");
  const eligible = fitCountScope(current.value, {
    kind: "all",
    awards: false,
    reels: true,
  }).included;
  const preferredReel =
    scope.kind === "all" &&
    scope.reel !== undefined &&
    eligible.includes(scope.reel)
      ? scope.reel
      : eligible[0];

  const runDisabled =
    !viewer ||
    pending ||
    applying ||
    Boolean(blocked) ||
    !symbolSelected ||
    !canRank ||
    (!variantScope && !mayFitAwards && included.length === 0);

  const selectedCandidate = activeReport?.selected;
  const showCandidateInspector =
    inspectorMode === "candidate" && Boolean(activeReport && selectedCandidate);
  const selectedRankIndex =
    activeReport && selectedCandidate
      ? activeReport.ranking.findIndex(
          (row) => row.candidate === selectedCandidate,
        )
      : -1;
  const inspectorTitle = showCandidateInspector
    ? selectedRankIndex >= 0
      ? `Candidate ${rankCode(selectedRankIndex)}`
      : "Candidate"
    : "Search settings";

  const statusText = activeReport
    ? activeReport.comparison.settings.variants &&
      activeReport.comparison.report.stopReason === "space-exhausted"
      ? "Bounded trials completed"
      : stopLabels[activeReport.comparison.report.stopReason]
    : "";

  const liveBadge = applied
    ? "Applied to draft"
    : running
      ? "● Searching"
      : activeReport
        ? "Search complete"
        : state.kind === "cancelled"
          ? "Search cancelled"
          : "Ready";

  const openTuning = () => {
    setInspectorMode("tuning");
    openInspector();
  };

  const handleSelectCandidate = (candidate: FitCandidate) => {
    session.select(candidate);
    setInspectorMode("candidate");
    openInspector();
    emitTourEvent({ type: "optimize:candidate" });
  };

  const startFit = () => {
    void session.start(
      viewer,
      tourHost?.active
        ? { ephemeral: true, sampleSeed: tourFitSampleSeed }
        : undefined,
    );
  };

  const runningRatio =
    state.kind === "running" && state.seedCount
      ? Math.min(100, (state.cursor / state.seedCount) * 100)
      : 12;

  return (
    <div className="studio-fit">
      <StageInspector title={inspectorTitle}>
        <div className="studio-fit-rail">
          {showCandidateInspector && activeReport ? (
            <CandidateInspectorBody
              state={activeReport}
              actions={session}
              applying={applying}
              pending={pending}
              weights={weights}
              onEditScope={() => setInspectorMode("tuning")}
            />
          ) : (
            <>
              <PriorityControls
                actions={session}
                hasRtp={hasRtp}
                disabled={applying}
                canRank={canRank}
                leader={activeReport?.ranking[0]?.candidate}
                leaderCode={activeReport?.ranking[0] ? rankCode(0) : undefined}
              />
              <ScopeControls
                draft={current.value}
                scope={scope}
                session={session}
                disabled={running || pending || applying}
                distribution={distribution}
                symbolSelected={symbolSelected}
                eligible={eligible}
                preferredReel={preferredReel}
              />
              {!running && (
                <button
                  type="button"
                  className="studio-preview-primary studio-preview-full"
                  data-tour="optimize-run-inspector"
                  disabled={runDisabled}
                  onClick={startFit}
                >
                  Compare fits
                </button>
              )}
              {applied && available.includes("generate") && (
                <button
                  type="button"
                  className="studio-preview-outline studio-preview-full"
                  onClick={() => openStage("generate")}
                >
                  Open Generate →
                </button>
              )}
            </>
          )}
          <ProtectedValues draft={current.value} />
        </div>
      </StageInspector>

      <section
        className="studio-preview-card"
        data-tour="optimize-card"
        aria-labelledby={heading}
      >
        <div className="studio-fit-lead">
          <div>
            <h2 id={heading}>Fit natural odds</h2>
            <p className="studio-fit-scope-label">
              {scopeLabel(current.value, scope)}
            </p>
          </div>
          <div
            className="studio-fit-switch"
            aria-label="Convergence metric"
            role="group"
          >
            <button
              type="button"
              className={metric === "rtp" ? "studio-preview-soft" : undefined}
              aria-pressed={metric === "rtp"}
              onClick={() => setMetric("rtp")}
            >
              RTP
            </button>
            <button
              type="button"
              className={metric === "hit" ? "studio-preview-soft" : undefined}
              aria-pressed={metric === "hit"}
              onClick={() => setMetric("hit")}
            >
              Hit rate
            </button>
          </div>
        </div>
        {blocked && (
          <p className="studio-fit-gold">
            {variantScope && <strong>Suggestion · </strong>}
            {blocked}
          </p>
        )}
        {!blocked && excluded.length > 0 && (
          <p className="studio-fit-fine">
            Applied arrangement limits exclude{" "}
            {excluded.length === 1 ? "reel" : "reels"} {excludedReels} from
            count changes. {fitArrangementHelp}
          </p>
        )}
        {state.kind === "running" && (
          <>
            <div className="studio-fit-status-row" role="status">
              <span>
                {state.seedCount === undefined
                  ? "Starting search…"
                  : `Searching · ${state.cursor} / ${state.seedCount} trials`}
              </span>
            </div>
            <div className="studio-fit-meter" aria-hidden="true">
              <i style={{ width: `${runningRatio.toFixed(1)}%` }} />
            </div>
          </>
        )}
        {state.kind === "error" && <p role="alert">{state.message}</p>}
        {state.kind === "cancelled" && <p role="status">Search cancelled.</p>}
        {stale && (
          <p role="status" className="studio-fit-fine">
            {blocked
              ? "The previous comparison no longer matches this draft."
              : "Draft or targets changed. Run a new comparison."}
          </p>
        )}
        {applied && (
          <div className="studio-fit-callout" role="status">
            Candidate applied to the draft.
          </div>
        )}
        {activeReport &&
          (!activeReport.comparison.settings.variants ||
            activeReport.comparison.report.baseline) && (
            <Convergence
              report={activeReport.comparison.report}
              source={activeReport.comparison.revision.value}
              metric={metric}
              ranking={activeReport.ranking}
              selected={activeReport.selected}
              statusText={statusText}
            />
          )}
        {activeReport &&
          activeReport.comparison.settings.variants &&
          !activeReport.comparison.report.baseline && (
            <p role="status" className="studio-fit-fine">
              {statusText} ·{" "}
              {activeReport.comparison.report.iterationsEvaluated} /{" "}
              {activeReport.comparison.report.pointsInBudget} trials
            </p>
          )}
        <div className="studio-fit-lead studio-fit-footer-bar">
          <span className="studio-fit-live">{liveBadge}</span>
          <div className="studio-fit-switcher">
            {applied && (
              <button
                type="button"
                className="studio-preview-outline studio-fit-sm"
                disabled={pending || applying}
                onClick={session.undo}
              >
                Undo fit
              </button>
            )}
            {running ? (
              <button
                type="button"
                className="studio-preview-outline studio-fit-sm"
                onClick={session.cancel}
              >
                Cancel search
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="studio-preview-outline studio-fit-sm"
                  data-tour="optimize-priorities-trigger"
                  onClick={openTuning}
                >
                  Priorities
                </button>
                <button
                  type="button"
                  className={
                    activeReport
                      ? "studio-preview-soft studio-fit-sm"
                      : "studio-preview-primary studio-fit-sm"
                  }
                  data-tour="optimize-run"
                  disabled={runDisabled}
                  onClick={startFit}
                >
                  Run comparison
                </button>
              </>
            )}
          </div>
        </div>
        <p className="studio-fit-fine">
          Fitting changes the draft only when you apply a candidate. The planned
          payout mix stays fixed.
        </p>
        {activeReport &&
          (!activeReport.comparison.settings.variants ||
            activeReport.comparison.report.baseline) && (
            <TrialHistory
              report={activeReport.comparison.report}
              metric={metric}
            />
          )}
      </section>

      {activeReport && (
        <CompareCandidatesCard
          state={activeReport}
          applying={applying}
          weights={weights}
          onSelectCandidate={handleSelectCandidate}
        />
      )}

      {available.includes("generate") && (
        <div className="studio-preview-actions studio-preview-next">
          <button
            type="button"
            className="studio-preview-primary"
            onClick={() => openStage("generate")}
          >
            Continue to Generate
          </button>
        </div>
      )}
    </div>
  );
}

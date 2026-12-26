import { Button, IconButton } from "@slotbench/ui/button";
import { createPortal } from "react-dom";
import type { PlaytestWorkspaceProps } from "../model/registry";
import { CloseIcon } from "../stage-kit/icons";
import { memo, useMemo, useId, useLayoutEffect, useRef } from "react";
import { useDisplayFormatters } from "../preferences/format";
import { formatReturnOnCost } from "../round-player/frame";
import { formatWagerModeTitleWith, wagerMicros } from "./choreography";
import { roundWagerMicros, roundWagerMode, type PlaytestRound } from "./client";
import { SpinInspector } from "./inspector";
import type { PlaytestSessionSnapshot } from "./playtest-view";
import {
  bankrollChoices,
  computePlaytestSessionMetrics,
  formatBandLabel,
  formatSessionPercent,
  type NaturalPlaytestReference,
  type PlaytestConvergenceBand,
} from "./session";

export type PlaytestRailTab = "session" | "inspect";

export interface PlaytestTelemetryRailProps {
  readonly shell?: PlaytestWorkspaceProps<unknown>["shell"];
  readonly snapshot: PlaytestSessionSnapshot;
  readonly naturalReference: NaturalPlaytestReference | null;
  readonly activeTab: PlaytestRailTab;
  readonly inspectedIndex: number | null;
  readonly onSelectTab: (tab: PlaytestRailTab) => void;
  readonly onInspectSpin: (index: number) => void;
}

const maxRibbonSpins = 24;

function microsToUnits(micros: bigint): number {
  return Number(micros) / 1_000_000;
}

const CumulativeNetChart = memo(function CumulativeNetChart({
  curvePoints,
  history,
  onInspectSpin,
}: {
  readonly curvePoints: readonly bigint[];
  readonly history: readonly PlaytestRound[];
  readonly onInspectSpin: (index: number) => void;
}) {
  const { display, formatPayout } = useDisplayFormatters();
  const geometry = useMemo(() => {
    const pts = curvePoints.map(microsToUnits);
    const minVal = Math.min(-4, ...pts);
    const maxVal = Math.max(4, ...pts);
    const spanY = maxVal - minVal || 1;
    const xOf = (i: number) =>
      pts.length <= 1 ? 8 : 8 + (304 * i) / (pts.length - 1);
    const yOf = (v: number) => 10 + (72 * (maxVal - v)) / spanY;
    const yZero = yOf(0);
    const lineD = pts
      .map(
        (v, i) =>
          `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`,
      )
      .join(" ");
    const lastIdx = pts.length - 1;
    const lastVal = pts[lastIdx] ?? 0;

    const markers: {
      readonly idx: number;
      readonly spinNumber: number;
      readonly cx: string;
      readonly cy: string;
      readonly isFeature: boolean;
      readonly payoutText: string;
    }[] = [];

    for (let idx = 0; idx < history.length; idx++) {
      const round = history[idx];
      if (!round) continue;
      const roundCost = roundWagerMicros(round);
      const isFeature = round.featureEntries > 0;
      const isBig = round.payout >= roundCost * 2n;
      if (!isFeature && !isBig) continue;
      const point = pts[idx + 1] ?? 0;
      markers.push({
        idx,
        spinNumber: round.index + 1,
        cx: xOf(idx + 1).toFixed(1),
        cy: yOf(point).toFixed(1),
        isFeature,
        payoutText: formatPayout(round.payout),
      });
    }

    return {
      hasPoints: pts.length > 1,
      yZero: yZero.toFixed(1),
      lineD,
      endX: xOf(lastIdx).toFixed(1),
      endY: yOf(lastVal).toFixed(1),
      markers,
    };
  }, [curvePoints, formatPayout, history]);

  return (
    <div className="pt-chart-box">
      <div className="pt-chart-title">
        <b>Cumulative net</b>
        <span>
          {display.unitMode === "currency" ? display.currency : "wager units"}
        </span>
      </div>
      <svg
        className="pt-curve-svg"
        viewBox="0 0 320 92"
        role="img"
        aria-label="Bankroll net trajectory"
      >
        <line
          x1="8"
          x2="312"
          y1={geometry.yZero}
          y2={geometry.yZero}
          stroke="var(--color-line-strong)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {geometry.hasPoints ? (
          <>
            <path
              d={geometry.lineD}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <text
            x="160"
            y="50"
            fontSize="var(--text-body)"
            fill="var(--color-muted)"
            textAnchor="middle"
          >
            Spin to trace your live bankroll curve
          </text>
        )}
        {geometry.markers.map((marker) => (
          <circle
            key={marker.idx}
            cx={marker.cx}
            cy={marker.cy}
            r={marker.isFeature ? 4.2 : 3.2}
            fill="currentColor"
            stroke="var(--color-input)"
            strokeWidth="1.2"
            className="pt-curve-dot"
            role="button"
            tabIndex={0}
            aria-label={`Inspect spin #${marker.spinNumber} (${marker.payoutText}${marker.isFeature ? ", feature" : ""})`}
            data-inspect-spin={marker.idx}
            onClick={() => onInspectSpin(marker.idx)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onInspectSpin(marker.idx);
              }
            }}
          >
            <title>
              Spin #{marker.spinNumber} · {marker.payoutText}
            </title>
          </circle>
        ))}
        {geometry.hasPoints && (
          <circle
            cx={geometry.endX}
            cy={geometry.endY}
            r="3.5"
            fill="currentColor"
          />
        )}
      </svg>
    </div>
  );
});

const ConvergenceBars = memo(function ConvergenceBars({
  bands,
  paidSpins,
  expectedAvailable,
}: {
  readonly bands: readonly PlaytestConvergenceBand[];
  readonly paidSpins: number;
  readonly expectedAvailable: boolean;
}) {
  const { display, formatPayout } = useDisplayFormatters();
  const formatPercent = (ratio: number) => formatSessionPercent(ratio, display);
  const maxScale = useMemo(() => {
    let peak = 0.8;
    for (const band of bands) {
      if (band.observedProbability > peak) peak = band.observedProbability;
      if (
        band.expectedProbability !== null &&
        band.expectedProbability > peak
      ) {
        peak = band.expectedProbability;
      }
    }
    return peak;
  }, [bands]);

  return (
    <div className="pt-conv-box">
      <div className="pt-chart-title">
        <b>Observed vs. Expected mix</b>
        <div className="pt-conv-legend">
          <span>
            <i style={{ background: "var(--color-bucket-1)" }} />
            Session
          </span>
          {expectedAvailable ? (
            <span>
              <i style={{ background: "var(--color-bucket-4)" }} />
              Expected
            </span>
          ) : (
            <span className="pt-conv-unavail">Natural expected n/a</span>
          )}
        </div>
      </div>
      <div
        className="pt-conv-bars"
        style={{
          gridTemplateColumns: `repeat(${bands.length}, minmax(0, 1fr))`,
        }}
      >
        {bands.map((band) => {
          const obsH = Math.min(
            100,
            (band.observedProbability / maxScale) * 100,
          );
          const expB =
            band.expectedProbability !== null
              ? Math.min(96, (band.expectedProbability / maxScale) * 100)
              : null;
          const label = formatBandLabel(
            band.lowerMicros,
            band.upperMicros,
            formatPayout,
          );
          const title =
            band.expectedProbability !== null
              ? `${label}: Observed ${formatPercent(band.observedProbability)} (${band.observedCount}/${paidSpins}) vs Expected ${formatPercent(band.expectedProbability)}`
              : `${label}: Observed ${formatPercent(band.observedProbability)} (${band.observedCount}/${paidSpins}) · Natural expected unavailable`;

          return (
            <div key={band.id} className="pt-conv-col" data-band={band.label}>
              <b>
                {paidSpins > 0 ? formatPercent(band.observedProbability) : "—"}
              </b>
              <div className="pt-conv-track" title={title}>
                <div
                  className="pt-conv-fill"
                  style={{ height: `${obsH.toFixed(1)}%` }}
                />
                {expB !== null && (
                  <div
                    className="pt-conv-expected"
                    style={{ bottom: `${expB.toFixed(1)}%` }}
                  />
                )}
              </div>
              <span>{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
});

const RecentSpinsRibbon = memo(function RecentSpinsRibbon({
  history,
  inspectedIndex,
  onInspectSpin,
}: {
  readonly history: readonly PlaytestRound[];
  readonly inspectedIndex: number | null;
  readonly onInspectSpin: (index: number) => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  const ribbon = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ribbon.current) ribbon.current.scrollLeft = ribbon.current.scrollWidth;
  }, [history.length]);
  const recent = history.slice(-maxRibbonSpins);
  const offset = history.length - recent.length;

  return (
    <div>
      <div className="pt-chart-title">
        <b>Recent spins</b>
        <span>select one to inspect</span>
      </div>
      <div ref={ribbon} className="pt-ribbon" aria-label="Recent spins">
        {recent.length === 0 ? (
          <span className="pt-ribbon-empty">No spins yet</span>
        ) : (
          recent.map((round, i) => {
            const absIdx = offset + i;
            const roundCost = roundWagerMicros(round);
            const wagerMode = roundWagerMode(round);
            const isFeature = round.featureEntries > 0;
            const isBig = round.payout >= roundCost * 2n;
            const isHit = round.payout > 0n;
            const toneClass = isFeature
              ? " feat"
              : isBig
                ? " big"
                : isHit
                  ? " hit"
                  : "";
            const payoutText = formatPayout(round.payout);
            const prefix =
              wagerMode?.kind === "buy-bonus"
                ? "B·"
                : wagerMode?.kind === "ante-bet"
                  ? "A·"
                  : "";
            const pillLabel = prefix || isHit ? `${prefix}${payoutText}` : "0";
            const modeDetails = wagerMode
              ? ` · ${formatWagerModeTitleWith(wagerMode, formatPayout)} (${formatReturnOnCost(round.payout, roundCost)})`
              : "";
            return (
              <button
                key={round.index}
                type="button"
                className={`pt-spin-pill${toneClass}`}
                aria-current={inspectedIndex === absIdx ? "true" : undefined}
                title={`Spin #${round.index + 1}${modeDetails} · ${payoutText} · Click to inspect`}
                aria-label={`Inspect spin #${round.index + 1}${modeDetails}, ${payoutText}${isFeature ? ", feature" : ""}`}
                onClick={() => onInspectSpin(absIdx)}
              >
                <span
                  className={
                    isBig || isFeature ? "ui-chip ui-chip-win" : "ui-chip"
                  }
                >
                  {pillLabel}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});

export const PlaytestTelemetryRail = memo(function PlaytestTelemetryRail({
  snapshot,
  shell,
  naturalReference,
  activeTab,
  inspectedIndex,
  onSelectTab,
  onInspectSpin,
}: PlaytestTelemetryRailProps) {
  const { display, formatPayout } = useDisplayFormatters();
  const formatPercent = (ratio: number) => formatSessionPercent(ratio, display);
  const metrics = useMemo(
    () =>
      computePlaytestSessionMetrics({
        source: snapshot.source,
        startBankrollMicros: snapshot.startBankrollMicros,
        history: snapshot.history,
        draft: snapshot.draft,
        runReport: snapshot.runReport,
        naturalReference,
      }),
    [
      naturalReference,
      snapshot.draft,
      snapshot.history,
      snapshot.runReport,
      snapshot.source,
      snapshot.startBankrollMicros,
    ],
  );

  const startUnits = Number(snapshot.startBankrollMicros / wagerMicros);
  const hasHistory = snapshot.history.length > 0;
  const resolvedInspectIndex =
    inspectedIndex !== null && inspectedIndex < snapshot.history.length
      ? inspectedIndex
      : snapshot.history.length - 1;
  const inspectedRound =
    resolvedInspectIndex >= 0
      ? snapshot.history[resolvedInspectIndex]
      : undefined;
  const showingInspector =
    activeTab === "inspect" && inspectedRound !== undefined;

  const hasAlternateWager = snapshot.history.some(
    (round) =>
      roundWagerMode(round) !== undefined ||
      roundWagerMicros(round) !== wagerMicros,
  );
  const expectedRtpSub = hasAlternateWager
    ? `Staked ${formatPayout(metrics.totalWageredMicros)}`
    : metrics.expected.available && metrics.expected.rtp !== null
      ? `Expected ${formatPercent(metrics.expected.rtp)}`
      : "Natural expected unavailable";

  const expectedHitSub =
    metrics.expected.available && metrics.expected.hitRate !== null
      ? `Expected ${formatPercent(metrics.expected.hitRate)} hit`
      : "Natural hit unavailable";

  const bonusValue =
    metrics.featureEntries > 0
      ? `${metrics.featureEntries} (1 in ${(metrics.paidSpins / metrics.featureEntries).toFixed(1)})`
      : "0 entries";

  const id = useId();
  const rtp =
    metrics.realizedRtp === null ? "—" : formatPercent(metrics.realizedRtp);
  const net = formatPayout(metrics.netMicros, { signed: true });
  const recent = (
    <RecentSpinsRibbon
      history={snapshot.history}
      inspectedIndex={inspectedIndex}
      onInspectSpin={onInspectSpin}
    />
  );
  const panel = (
    <aside
      className="pt-rail"
      aria-label="Playtest session telemetry"
      onKeyDown={(event) => {
        if (event.key === "Escape" && shell && !shell.phone)
          shell.closeInspector();
      }}
    >
      <div className="studio-inspector-head">
        <div
          role="tablist"
          className="studio-inspector-tabs"
          aria-label="Playtest"
        >
          {(["session", "inspect"] as const).map((tab) => {
            const selected = showingInspector === (tab === "inspect");
            return (
              <button
                type="button"
                role="tab"
                key={tab}
                id={id + tab}
                aria-selected={selected}
                aria-controls={id}
                tabIndex={selected ? 0 : -1}
                disabled={!hasHistory && tab === "inspect"}
                onClick={() => onSelectTab(tab)}
                onKeyDown={(event) => {
                  if (
                    !hasHistory ||
                    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  )
                    return;
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? "session"
                      : event.key === "End" || tab === "session"
                        ? "inspect"
                        : "session";
                  onSelectTab(next);
                  document.getElementById(id + next)?.focus();
                }}
              >
                {tab === "session" ? "Session" : "This spin"}
              </button>
            );
          })}
        </div>
        {shell && !shell.phone && (
          <IconButton
            type="button"
            label="Close Session"

            onClick={shell.closeInspector}
          >
            <CloseIcon />
          </IconButton>
        )}
      </div>
      <div
        id={id}
        role="tabpanel"
        className="studio-inspector-body"
        aria-labelledby={id + (showingInspector ? "inspect" : "session")}
      >
        {showingInspector && inspectedRound ? (
          <SpinInspector
            round={inspectedRound}
            symbols={snapshot.draft.symbols}
            source={snapshot.source}
            onBackToSession={() => onSelectTab("session")}
          />
        ) : (
          <div className="pt-session-panel">
            <div className="pt-bankroll-card">
              <div className="pt-bk-stat">
                <small>Bankroll</small>
                <strong>{formatPayout(metrics.balanceMicros)}</strong>
              </div>
              <div className="pt-bk-stat">
                <small>Net</small>
                <strong>{net}</strong>
              </div>
              <div className="pt-bk-stat">
                <small>Spins</small>
                <strong>{metrics.paidSpins}</strong>
              </div>
            </div>
            <CumulativeNetChart
              curvePoints={metrics.curvePoints}
              history={snapshot.history}
              onInspectSpin={onInspectSpin}
            />
            <div className="pt-kpi-grid">
              <div className="pt-kpi">
                <span>Realized RTP</span>
                <strong>{rtp}</strong>
              </div>
              <div className="pt-kpi">
                <span>Hit rate</span>
                <strong>
                  {metrics.hitRate === null
                    ? "—"
                    : formatPercent(metrics.hitRate)}
                </strong>
              </div>
              <div className="pt-kpi">
                <span>Profit rate</span>
                <strong>
                  {metrics.profitRate === null
                    ? "—"
                    : formatPercent(metrics.profitRate)}
                </strong>
              </div>
              <div className="pt-kpi">
                <span>Longest dry spell</span>
                <strong>
                  {metrics.maxDrySpell}{" "}
                  {metrics.maxDrySpell === 1 ? "spin" : "spins"}
                </strong>
              </div>
              <div className="pt-kpi">
                <span>Max drawdown</span>
                <strong data-testid="pt-max-drawdown">
                  {formatPayout(metrics.maxDrawdownMicros)}
                </strong>
              </div>
            </div>
            {recent}
            <div className="pt-bankroll-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={snapshot.onResetSession}
              >
                Reset session
              </Button>
              <label>
                Start{" "}
                <select
                  aria-label="Starting bankroll"
                  value={startUnits}
                  onChange={(event) =>
                    snapshot.onChangeStartBankroll(
                      Number(event.currentTarget.value),
                    )
                  }
                >
                  {bankrollChoices.map((choice) => (
                    <option key={choice} value={choice}>
                      {formatPayout(BigInt(choice) * wagerMicros)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="pt-more">
              <summary>Session details</summary>
              <div className="pt-kpi-grid">
                <div>{expectedRtpSub}</div>
                <div>{expectedHitSub}</div>
                <div className="pt-kpi">
                  <span>Dry spell ({hasAlternateWager ? "<cost" : "<1×"})</span>
                  <strong>
                    {metrics.currentDrySpell} now · {metrics.maxDrySpell} max
                  </strong>
                </div>
                <div>Best profit run: {metrics.maxProfitRun}</div>
                <div className="pt-kpi">
                  <span>Bonus cadence</span>
                  <strong>{bonusValue}</strong>
                </div>
                <div>Best round: {formatPayout(metrics.bestRoundMicros)}</div>
                {snapshot.sourceResolution.runTag && (
                  <div>
                    Run {snapshot.sourceResolution.runTag} ·{" "}
                    {snapshot.sourceResolution.expectedFinalRtpText}
                  </div>
                )}
                <div>
                  Seed <code>{snapshot.sessionSeed}</code> ·
                  emotiona-playtest-v1
                </div>
              </div>
              <ConvergenceBars
                bands={metrics.convergence}
                paidSpins={metrics.paidSpins}
                expectedAvailable={metrics.expected.available}
              />
            </details>
          </div>
        )}
      </div>
    </aside>
  );
  if (!shell) return panel;
  return (
    <>
      {shell.phone && (
        <div className="pt-session-summary">
          <button
            type="button"
            aria-label="Session"
            onClick={() => {
              onSelectTab("session");
              shell.openInspector();
            }}
          >
            <span>
              Net<strong>{net}</strong>
            </span>
            <span>
              RTP<strong>{rtp}</strong>
            </span>
            <span>
              Spins<strong>{metrics.paidSpins}</strong>
            </span>
            Session{" "}
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24">
              <path
                d="m9 6 6 6-6 6"
                stroke="currentColor"
                strokeWidth="2"
                fill="none"
              />
            </svg>
          </button>
          {recent}
        </div>
      )}
      {shell.inspector && createPortal(panel, shell.inspector)}
    </>
  );
});

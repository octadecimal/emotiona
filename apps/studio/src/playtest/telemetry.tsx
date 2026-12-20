import { memo, useMemo } from "react";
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
    const areaD = `${lineD} L${xOf(lastIdx).toFixed(1)} ${yZero.toFixed(1)} L${xOf(0).toFixed(1)} ${yZero.toFixed(1)} Z`;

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
      yZeroLabel: (yZero - 3).toFixed(1),
      lineD,
      areaD,
      endX: xOf(lastIdx).toFixed(1),
      endY: yOf(lastVal).toFixed(1),
      strokeCol: lastVal >= 0 ? "var(--color-bucket-1)" : "#f3768a",
      fillCol:
        lastVal >= 0
          ? "color-mix(in srgb, var(--color-bucket-1) 14%, transparent)"
          : "rgba(243, 118, 138, 0.14)",
      markers,
    };
  }, [curvePoints, formatPayout, history]);

  return (
    <div className="pt-chart-box">
      <div className="pt-chart-title">
        <b>
          {display.unitMode === "currency"
            ? `Cumulative net (${display.currency})`
            : "Cumulative net (wager units)"}
        </b>
        <span>Click any gold/purple dot to inspect</span>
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
          stroke="#35465d"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <text
          x="312"
          y={geometry.yZeroLabel}
          fontSize="9"
          fill="#687b93"
          textAnchor="end"
        >
          {formatPayout(0n)}
        </text>
        {geometry.hasPoints ? (
          <>
            <path d={geometry.areaD} fill={geometry.fillCol} />
            <path
              d={geometry.lineD}
              fill="none"
              stroke={geometry.strokeCol}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <text x="160" y="50" fontSize="11" fill="#687b93" textAnchor="middle">
            Spin to trace your live bankroll curve
          </text>
        )}
        {geometry.markers.map((marker) => (
          <circle
            key={marker.idx}
            cx={marker.cx}
            cy={marker.cy}
            r={marker.isFeature ? 4.2 : 3.2}
            fill={marker.isFeature ? "#ab97f8" : "#ffcb82"}
            stroke="#0c121b"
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
            fill={geometry.strokeCol}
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
              <i style={{ background: "#ffcb82" }} />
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
  const recent = history.slice(-maxRibbonSpins);
  const offset = history.length - recent.length;

  return (
    <div>
      <div className="pt-chart-title">
        <b>Recent spins</b>
        <span>Click pill for seeded-v1 trace</span>
      </div>
      <div className="pt-ribbon" aria-label="Recent spins">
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
                  : isFeature
                    ? "★"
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
                {pillLabel}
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

  return (
    <aside className="pt-rail" aria-label="Playtest session telemetry">
      <div className="pt-rail-head">
        <h2>{showingInspector ? "Spin Inspector" : "Session Feel"}</h2>
        <div className="pt-seg-group" role="group" aria-label="Right rail view">
          <button
            type="button"
            className="pt-seg-btn"
            aria-pressed={!showingInspector}
            onClick={() => onSelectTab("session")}
          >
            Session
          </button>
          <button
            type="button"
            className="pt-seg-btn"
            aria-pressed={showingInspector}
            disabled={!hasHistory}
            title={
              hasHistory
                ? "Inspect deterministic seeded-v1 events"
                : "Spin at least once to inspect a seeded-v1 trace"
            }
            onClick={() => {
              if (!hasHistory) return;
              onInspectSpin(
                inspectedIndex !== null &&
                  inspectedIndex < snapshot.history.length
                  ? inspectedIndex
                  : snapshot.history.length - 1,
              );
            }}
          >
            Inspect Spin
          </button>
        </div>
      </div>

      {showingInspector && inspectedRound ? (
        <SpinInspector
          round={inspectedRound}
          source={snapshot.source}
          onBackToSession={() => onSelectTab("session")}
        />
      ) : (
        <div className="pt-session-panel">
          <div className="pt-bankroll-card">
            <div className="pt-bk-stat">
              <small>Bankroll</small>
              <strong
                className={metrics.balanceMicros < 0n ? "neg" : undefined}
              >
                {formatPayout(metrics.balanceMicros)}
              </strong>
            </div>
            <div className="pt-bk-stat">
              <small>Net return</small>
              <strong
                className={
                  metrics.netMicros > 0n
                    ? "pos"
                    : metrics.netMicros < 0n
                      ? "neg"
                      : undefined
                }
              >
                {formatPayout(metrics.netMicros, { signed: true })}
              </strong>
            </div>
            <div className="pt-bk-stat">
              <small>Paid spins</small>
              <strong>{metrics.paidSpins}</strong>
            </div>
          </div>

          <div className="pt-bankroll-actions">
            <span>
              Start:{" "}
              <select
                aria-label="Starting bankroll"
                className="pt-bankroll-select"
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
              </select>{" "}
              · Max DD{" "}
              <strong data-testid="pt-max-drawdown">
                {formatPayout(metrics.maxDrawdownMicros)}
              </strong>
            </span>
            <button
              type="button"
              className="pt-mini-icon-btn"
              onClick={snapshot.onResetSession}
            >
              Reset
            </button>
          </div>

          <CumulativeNetChart
            curvePoints={metrics.curvePoints}
            history={snapshot.history}
            onInspectSpin={onInspectSpin}
          />

          <div className="pt-kpi-grid">
            <div className="pt-kpi">
              <small>Realized RTP</small>
              <strong>
                {metrics.realizedRtp !== null
                  ? formatPercent(metrics.realizedRtp)
                  : "—"}
              </strong>
              <span className="pt-kpi-sub">{expectedRtpSub}</span>
            </div>
            <div className="pt-kpi">
              <small>
                {hasAlternateWager
                  ? "Hit (>0×) · Profit (>cost)"
                  : "Hit (>0×) · Profit (>1×)"}
              </small>
              <strong>
                {metrics.hitRate !== null && metrics.profitRate !== null
                  ? `${formatPercent(metrics.hitRate)} · ${formatPercent(metrics.profitRate)}`
                  : "—"}
              </strong>
              <span className="pt-kpi-sub">{expectedHitSub}</span>
            </div>
            <div className="pt-kpi">
              <small>
                {hasAlternateWager ? "Dry spell (<cost)" : "Dry spell (<1×)"}
              </small>
              <strong>
                {metrics.currentDrySpell} now · {metrics.maxDrySpell} max
              </strong>
              <span className="pt-kpi-sub">
                Best profit run: {metrics.maxProfitRun}
              </span>
            </div>
            <div className="pt-kpi">
              <small>Bonus cadence</small>
              <strong>{bonusValue}</strong>
              <span className="pt-kpi-sub">
                Best round: {formatPayout(metrics.bestRoundMicros)}
              </span>
            </div>
          </div>

          <ConvergenceBars
            bands={metrics.convergence}
            paidSpins={metrics.paidSpins}
            expectedAvailable={metrics.expected.available}
          />

          <RecentSpinsRibbon
            history={snapshot.history}
            inspectedIndex={inspectedIndex}
            onInspectSpin={onInspectSpin}
          />
        </div>
      )}
    </aside>
  );
});

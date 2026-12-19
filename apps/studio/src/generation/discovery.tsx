import { memo, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { baseWager } from "../round-contract/composed";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import { emitTourEvent } from "../stage-kit/signals";
import type { Frame } from "./live-run";
import type { GenerationReport } from "../runs/report";
import { BucketInspectorContent } from "./discovery/bucket-inspector";
import { CommandStrip } from "./discovery/command-strip";
import type { CommandStripProps } from "./discovery/command-strip";
import {
  formatTime,
  pageSize,
  shortVesselLabel,
  vesselShade,
} from "./discovery/format";
import { Pages } from "./discovery/pool";
import { SeedDecisionMatrix } from "./discovery/seed-matrix";
import { TelemetryBentoCard } from "./discovery/telemetry-card";
import { useDiscoveryPlayback } from "./discovery/use-discovery-playback";

export { BucketInspectorContent, CommandStrip, vesselShade };
export type {
  CommandBarVcr,
  CommandRecoveryAction,
  CommandStripProps,
} from "./discovery/command-strip";
export {
  buildPlaceholderGroups,
  formatRate,
  groupRtpContribution,
} from "./discovery/format";
export { PoolSummary } from "./discovery/pool";
export { Shortfalls } from "./discovery/seed-matrix";
export {
  ShortfallCard,
  shortfallCount,
  ShortfallInspectorContent,
} from "./discovery/shortfall-inspector";
export { playbackSpeeds } from "./discovery/use-discovery-playback";

const particleIndices = [0, 1, 2, 3, 4, 5, 6] as const;

export type DiscoveryInspectorContext = {
  group: GenerationReport["groups"][number] | undefined;
  shade: string;
  isIdle: boolean;
  displayReport: GenerationReport | undefined;
};

export const Discovery = memo(function Discovery({
  frames,
  placeholderGroups,
  placeholderMaxRetained = 2048,
  runId,
  autoPlay = false,
  liveRunning = false,
  commandBar,
  beforeRunbox,
  onSelectBucket,
  onViewTarget,
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
  inspectorOverride,
  renderInspector,
  wager = baseWager,
}: {
  frames: readonly Frame[];
  placeholderGroups?: GenerationReport["groups"] | undefined;
  placeholderMaxRetained?: number | undefined;
  runId?: string | undefined;
  autoPlay?: boolean | undefined;
  liveRunning?: boolean;
  commandBar?: Omit<CommandStripProps, "vcr" | "progressPct"> | undefined;
  beforeRunbox?: ReactNode;
  onSelectBucket?: (() => void) | undefined;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
  inspectorOverride?: { title: string; content: ReactNode } | undefined;
  renderInspector?:
    ((context: DiscoveryInspectorContext) => ReactNode) | undefined;
  wager?: bigint | undefined;
}) {
  const { openInspector } = useStageInspector();
  const {
    first,
    latest,
    timeline,
    isIdle,
    end,
    speed,
    reduced,
    streakIds,
    activeTimelineDraw,
    time,
    displayReport,
    followingLive,
    activeMotion,
    isTerminalVisual,
    isPausedMidRun,
    canPlayback,
    vcrControls,
    holdUntilRef,
    setPlaying,
    setStreakIds,
    setTimelineDraw,
    setFrameCursor,
  } = useDiscoveryPlayback({ frames, runId, autoPlay, liveRunning });
  const [selection, setSelection] = useState<string>();
  const [page, setPage] = useState(0);
  const [scrubReset, setScrubReset] = useState(0);

  const groups = displayReport?.groups ?? placeholderGroups ?? [];
  const visibleGroups = groups.slice(page * pageSize, (page + 1) * pageSize);
  const selectedIndex = visibleGroups.findIndex(({ id }) => id === selection);
  const group =
    (selectedIndex >= 0 ? visibleGroups[selectedIndex] : undefined) ??
    visibleGroups[0];
  const groupShade = vesselShade(
    page * pageSize + (selectedIndex >= 0 ? selectedIndex : 0),
  );

  const quotasMetCount = displayReport
    ? displayReport.groups.filter((item) => {
        const fill =
          item.minimum === 0
            ? item.covered / Math.max(1, item.buckets.length)
            : item.retained / item.minimum;
        return fill >= 1;
      }).length
    : 0;
  const saturatedGroups = displayReport
    ? displayReport.groups.filter((item) => item.saturated).length
    : 0;
  const allFilled =
    displayReport !== undefined &&
    displayReport.groups.length > 0 &&
    quotasMetCount === displayReport.groups.length &&
    displayReport.missingKeys === 0 &&
    displayReport.shortfalls.length === 0;

  const vesselCols = Math.max(1, Math.min(visibleGroups.length, 6));
  const visualProgressPct = isIdle
    ? commandBar?.cursor && commandBar.cursor.budget > 0
      ? (commandBar.cursor.searched / commandBar.cursor.budget) * 100
      : 0
    : timeline && timeline.searched > 0
      ? ((activeTimelineDraw ?? timeline.searched) / timeline.searched) * 100
      : displayReport && displayReport.seedBudget > 0
        ? (displayReport.searched / displayReport.seedBudget) * 100
        : 0;

  const fallbackPhaseLabel = isIdle
    ? "Ready to discover"
    : streakIds.size > 0 && activeMotion
      ? "Bucket milestone!"
      : allFilled
        ? "Quotas filled"
        : displayReport?.saturated
          ? "All buckets saturated"
          : activeMotion
            ? "Discovering outcomes"
            : "Discovery paused";

  const heroPhaseTag = isIdle
    ? null
    : allFilled
      ? "Quotas filled"
      : displayReport?.saturated
        ? "All buckets saturated"
        : activeMotion
          ? "Discovering outcomes"
          : "Discovery paused";

  const elapsedMs = timeline
    ? ((activeTimelineDraw ?? timeline.searched) /
        Math.max(1, timeline.searched)) *
      (speed.durationMs || 14_500)
    : time;
  const totalDurationMs = timeline ? speed.durationMs || 14_500 : end;

  const milestoneTicks = useMemo(() => {
    if (!timeline || timeline.searched <= 0) return [];
    return timeline.fillMilestones.map((milestone) => {
      const firstId = milestone.groupIds[0];
      const idx = Math.max(
        0,
        timeline.groups.findIndex((g) => g.id === firstId),
      );
      const groupName = latest?.report.groups[idx]?.name ?? `Bucket ${idx + 1}`;
      return {
        draw: milestone.draw,
        pct: Math.max(
          0,
          Math.min(100, (milestone.draw / timeline.searched) * 100),
        ),
        color: vesselShade(idx),
        title: `${groupName} reached milestone at draw ${milestone.draw.toLocaleString()}`,
      };
    });
  }, [latest?.report.groups, timeline]);

  const effectiveCommandBar: CommandStripProps = commandBar
    ? {
        ...commandBar,
        beaconState:
          streakIds.size > 0 && activeMotion
            ? "live"
            : commandBar.beaconState === "done" && activeMotion
              ? "live"
              : commandBar.beaconState,
        progressPct: visualProgressPct,
        vcr: vcrControls,
      }
    : {
        statusText: fallbackPhaseLabel,
        beaconState: isIdle
          ? "idle"
          : activeMotion
            ? "live"
            : allFilled
              ? "done"
              : "warn",
        cursor: displayReport
          ? {
              searched: displayReport.searched,
              budget: displayReport.seedBudget,
            }
          : null,
        progressPct: visualProgressPct,
        vcr: vcrControls,
      };

  const runboxClasses = [
    "studio-preview-card",
    "generation-card",
    "generation-runbox",
    reduced ? "generation-reduced" : "",
    isIdle ? "generation-idle-stage" : "",
    followingLive ? "generation-live-streaming" : "",
    isTerminalVisual ? "generation-terminal-stage" : "",
    isPausedMidRun ? "generation-paused-motion generation-stopped" : "",
    !activeMotion && !isPausedMidRun ? "generation-stopped" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {renderInspector ? (
        renderInspector({
          group,
          shade: groupShade,
          isIdle,
          displayReport,
        })
      ) : (
        <StageInspector title={inspectorOverride?.title ?? "Bucket inspector"}>
          {inspectorOverride ? (
            inspectorOverride.content
          ) : (
            <BucketInspectorContent
              group={group}
              shade={groupShade}
              isIdle={isIdle}
              liveRunning={liveRunning}
              weightedPayouts={weightedPayouts}
              dirtyPayout={dirtyPayout}
              onInspectPayout={onInspectPayout}
              onViewTarget={onViewTarget}
              wager={wager}
            />
          )}
        </StageInspector>
      )}

      <div
        className="generation-discovery-stage"
        data-tour="generate-discovery"
      >
        <CommandStrip {...effectiveCommandBar} />

        {beforeRunbox}

        <section
          id="runbox"
          className={runboxClasses}
          aria-label="Recorded discovery"
        >
          <div className="generation-runbox-top">
            <div className="generation-hero-count">
              <strong>{(displayReport?.retained ?? 0).toLocaleString()}</strong>
              <small>
                {isIdle
                  ? `of ${placeholderMaxRetained.toLocaleString()} cap · ${groups.length} payout ${groups.length === 1 ? "bucket" : "buckets"}${liveRunning ? " · Starting discovery" : " configured"}`
                  : `/ ${(displayReport?.maxRetained ?? 0).toLocaleString()} retained · ${quotasMetCount} of ${groups.length} quotas · ${saturatedGroups} saturated${heroPhaseTag ? ` · ${heroPhaseTag}` : ""}`}
              </small>
            </div>
            <div className="generation-vessel-legend" aria-hidden="true">
              <span className="generation-swatch generation-swatch-quota">
                <i />
                Quota (1/4 backdrop)
              </span>
              <span className="generation-swatch generation-swatch-sat">
                <i />
                Saturation (cap)
              </span>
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
              const hasCap =
                item.retentionCap !== undefined && item.retentionCap > 0;
              const quotaFill =
                item.minimum === 0
                  ? item.covered / Math.max(1, item.buckets.length)
                  : Math.min(1, item.retained / item.minimum);
              const satFill = hasCap
                ? Math.min(1, item.retained / (item.retentionCap ?? 1))
                : quotaFill;
              const isQuotaMet = !isIdle && quotaFill >= 1;
              const isSaturated =
                !isIdle && (hasCap ? item.saturated : isQuotaMet);
              const isStreak = !reduced && streakIds.has(item.id);
              const displayFill = hasCap ? satFill : quotaFill;
              const pctNum = Math.floor(displayFill * 100);
              const pctLabel = isSaturated
                ? "✓ 100%"
                : displayFill > 0 && pctNum < 1
                  ? "<1%"
                  : `${pctNum}%`;
              const quotaLinePct =
                hasCap && item.minimum > 0
                  ? Math.min(
                      96,
                      Math.max(
                        4,
                        Math.round(
                          (item.minimum / (item.retentionCap ?? 1)) * 100,
                        ),
                      ),
                    )
                  : null;
              const color = vesselShade(globalIndex);
              const label = shortVesselLabel(
                item.name,
                globalIndex === groups.length - 1,
              );
              const capDesktop = isIdle
                ? hasCap
                  ? `Min ${item.minimum.toLocaleString()} · Cap ${(item.retentionCap ?? 0).toLocaleString()}`
                  : `Min ${item.minimum.toLocaleString()}`
                : isSaturated
                  ? "Saturated"
                  : isQuotaMet && hasCap
                    ? `✓ Quota · ${item.retained.toLocaleString()}/${(item.retentionCap ?? 0).toLocaleString()}`
                    : hasCap
                      ? `${item.retained.toLocaleString()} / ${(item.retentionCap ?? 0).toLocaleString()}`
                      : item.minimum > 0
                        ? `${item.retained.toLocaleString()} / ${item.minimum.toLocaleString()}`
                        : `${item.retained.toLocaleString()} retained`;
              const capPhone = isIdle
                ? hasCap
                  ? `Cap ${(item.retentionCap ?? 0).toLocaleString()}`
                  : `Min ${item.minimum.toLocaleString()}`
                : isSaturated
                  ? "SAT"
                  : isQuotaMet
                    ? `✓ ${item.retained.toLocaleString()}`
                    : item.retained.toLocaleString();
              const capStateClass = isSaturated
                ? " is-saturated"
                : isQuotaMet
                  ? " is-quota"
                  : "";
              const showDroplets =
                !reduced && !isIdle && !isSaturated && !isTerminalVisual;

              return (
                <button
                  type="button"
                  key={item.id}
                  title={item.name}
                  aria-pressed={item.id === group?.id}
                  style={{ "--vessel-color": color } as CSSProperties}
                  onClick={() => {
                    setSelection(item.id);
                    onSelectBucket?.();
                    openInspector();
                    emitTourEvent({ type: "generate:vessel" });
                  }}
                >
                  <span className="generation-bucket-pct">{pctLabel}</span>
                  <span
                    className={`generation-vessel${isQuotaMet ? " generation-vessel-done" : ""}${isSaturated ? " generation-vessel-saturated" : ""}${isStreak ? " generation-vessel-streak" : ""}`}
                    aria-hidden="true"
                  >
                    <span className="generation-v-pop">
                      {isSaturated ? "SATURATED" : "✓ QUOTA"}
                    </span>
                    {quotaLinePct !== null && (
                      <span
                        className="generation-quota-line"
                        style={{ bottom: `${quotaLinePct}%` }}
                      />
                    )}
                    {hasCap && (
                      <i
                        className="generation-quota-fill"
                        style={{
                          height:
                            quotaFill > 0
                              ? `max(2px, ${Math.min(1, quotaFill) * 100}%)`
                              : "0",
                        }}
                      />
                    )}
                    {showDroplets &&
                      particleIndices.map((j) => (
                        <em
                          key={j}
                          style={{
                            left: `${9 + ((j * 37) % 82)}%`,
                            top: `${8 + ((j * 19) % 58)}%`,
                            animationDelay: `-${((j * 41 + index * 17) % 155) / 100}s`,
                          }}
                        />
                      ))}
                    <i
                      className="generation-sat-fill"
                      style={{
                        height:
                          displayFill > 0
                            ? `max(2px, ${Math.min(1, displayFill) * 100}%)`
                            : "0",
                      }}
                    />
                  </span>
                  {label !== item.name ? (
                    <>
                      <span className="studio-preview-sr-only">
                        {item.name}
                      </span>
                      <small className="generation-v-name" aria-hidden="true">
                        {label}
                      </small>
                    </>
                  ) : (
                    <small className="generation-v-name">{item.name}</small>
                  )}
                  <span className="studio-preview-sr-only"> {capDesktop}</span>
                  <span
                    className={`generation-bucket-cap generation-cap-desktop${capStateClass}`}
                    aria-hidden="true"
                  >
                    {capDesktop}
                  </span>
                  <span
                    className={`generation-bucket-cap generation-cap-phone${capStateClass}`}
                    aria-hidden="true"
                  >
                    {capPhone}
                  </span>
                </button>
              );
            })}
          </div>

          <Pages
            page={page}
            count={Math.ceil(groups.length / pageSize)}
            onPage={(next) => {
              setSelection(undefined);
              setPage(next);
            }}
          />

          <div className="generation-scrubber-wrap">
            <div className="generation-scrubber-track">
              {milestoneTicks.length > 0 && (
                <div className="generation-milestones" aria-hidden="true">
                  {milestoneTicks.map((tick) => (
                    <i
                      key={`${tick.draw}-${tick.color}`}
                      className="generation-m-tick"
                      style={{ left: `${tick.pct}%`, background: tick.color }}
                      title={tick.title}
                    />
                  ))}
                </div>
              )}
              <input
                type="range"
                className="generation-seek-slider"
                aria-label="Discovery position"
                min={timeline ? 0 : (first?.time ?? 0)}
                max={
                  timeline ? Math.max(1, timeline.searched) : Math.max(0, end)
                }
                step={timeline ? 1 : "any"}
                value={
                  timeline
                    ? Math.floor(activeTimelineDraw ?? timeline.searched)
                    : time
                }
                disabled={isIdle || !canPlayback}
                aria-valuetext={
                  isIdle
                    ? "Idle"
                    : `${formatTime(elapsedMs)}, ${displayReport?.searched ?? 0} seeds searched`
                }
                onChange={(event) => {
                  const value = Number(event.currentTarget.value);
                  setPlaying(false);
                  holdUntilRef.current = 0;
                  setStreakIds(new Set());
                  setScrubReset((count) => count + 1);
                  if (timeline) {
                    setTimelineDraw(value);
                  } else {
                    setFrameCursor(value);
                  }
                }}
              />
            </div>
            <div className="generation-scrubber-meta">
              <span>
                {isIdle ? (
                  liveRunning ? (
                    "Waiting for first live progress batch…"
                  ) : (
                    "Click Start search to launch 15s choreographed discovery"
                  )
                ) : (
                  <>
                    <span data-testid="recorded-cursor">
                      {(displayReport?.searched ?? 0).toLocaleString()} seeds
                      searched
                    </span>
                    {" · "}
                    {formatTime(elapsedMs)} / {formatTime(totalDurationMs)}
                  </>
                )}
              </span>
              <span>Click any vessel to inspect exact payouts</span>
            </div>
          </div>
        </section>

        <div className="generation-bento">
          <SeedDecisionMatrix
            isIdle={isIdle}
            displayReport={displayReport}
            timeline={timeline}
            activeTimelineDraw={activeTimelineDraw}
            groups={groups}
            runKey={`${runId ?? "idle"}-${scrubReset}`}
            reduced={reduced}
          />
          <TelemetryBentoCard
            isIdle={isIdle}
            displayReport={displayReport}
            latestReport={latest?.report}
            timeline={timeline}
            activeTimelineDraw={activeTimelineDraw}
            frames={frames}
            time={time}
            groups={groups}
            workerRate={commandBar?.roundsPerSecond}
            milestoneTicks={milestoneTicks}
            wager={wager}
          />
        </div>
      </div>
    </>
  );
});

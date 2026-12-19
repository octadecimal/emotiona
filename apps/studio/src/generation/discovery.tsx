import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  activateSuccessChime,
  playBucketChime,
} from "../playback/success-chime";
import { baseWager } from "../round-contract/composed";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import {
  StageInspector,
  useStageInspector,
} from "../studio-preview/inspector-slot";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { multiplier } from "../targets/live-mix-display";
import { emitTourEvent, subscribeTourEvent } from "../tour-v1/signals";
import {
  buildSeedTimeline,
  recentSeedActivity,
  reportAtDraw,
  sampleDiscoveryCurve,
} from "./discovery-timeline";
import type {
  DiscoveryCurveMetric,
  DiscoveryCurvePoint,
  SeedActivityEntry,
  SeedTimeline,
} from "./discovery-timeline";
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
const chimeFrequencies = [523, 587, 659, 784, 880, 988] as const;
const particleIndices = [0, 1, 2, 3, 4, 5, 6] as const;
const chimesStorageKey = "emotiona:generation-chimes";
const milestoneHoldMs = 460;
const fastGraceMs = 1500;

export const playbackSpeeds = [
  { label: "0.5×", durationMs: 24_000 },
  { label: "1×", durationMs: 14_500 },
  { label: "2×", durationMs: 7_200 },
  { label: "4×", durationMs: 3_600 },
  { label: "Max", durationMs: 0 },
] as const;

const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const formatTime = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${Math.floor(ms / 100) % 10}`;
};

export function formatRate(rate: number): string {
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k/s`;
  return `${Math.round(rate).toLocaleString()}/s`;
}

export function vesselShade(index: number): string {
  return vesselShades[index % vesselShades.length] ?? "#68e5ca";
}

function readChimesPreference(): boolean {
  try {
    return localStorage.getItem(chimesStorageKey) !== "off";
  } catch {
    return true;
  }
}

function writeChimesPreference(on: boolean) {
  try {
    localStorage.setItem(chimesStorageKey, on ? "on" : "off");
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function fractionPercent(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) return 0;
  return Number((numerator * 100_000_000n) / denominator) / 1_000_000;
}

export function buildPlaceholderGroups(
  targets: LinesDraft["targets"] | undefined,
  maxRetained: number,
  wager: bigint = baseWager,
): GenerationReport["groups"] {
  if (!targets || typeof targets !== "object" || !("ranges" in targets)) {
    return [];
  }
  const ledger = buildAllocationLedger(targets, wager);
  const rawGroups: {
    id: string;
    name: string;
    minimum: number;
    chance: number;
    buckets: { payout: bigint; probability: number; min: number }[];
  }[] = [];

  const zeroChance = fractionPercent(
    ledger.zero.probability.numerator,
    ledger.zero.probability.denominator,
  );
  if (zeroChance > 0) {
    const min = Math.max(1, ledger.zero.minima.distinctSeeds ?? 0);
    rawGroups.push({
      id: "0",
      name: "No win",
      minimum: ledger.zero.minima.distinctSeeds ?? 0,
      chance: zeroChance,
      buckets: [{ payout: 0n, probability: zeroChance, min }],
    });
  }

  for (const [index, range] of ledger.ranges.entries()) {
    const inputRange = targets.ranges[index];
    const lower = inputRange?.lower ?? range.remainder.lower;
    const rawUpper = inputRange?.upper ?? range.remainder.upper;
    const upper =
      inputRange && index < targets.ranges.length - 1 && rawUpper > lower
        ? rawUpper - 1n
        : rawUpper;
    const exacts = range.exacts
      .map((exact) => {
        const probability = fractionPercent(
          exact.probability.numerator,
          exact.probability.denominator,
        );
        return {
          payout: exact.payout,
          probability,
          min: Math.max(1, exact.minima.distinctSeeds ?? 0),
        };
      })
      .filter((item) => item.probability > 0);
    const chance = exacts.reduce((sum, item) => sum + item.probability, 0);
    if (exacts.length === 0 && chance <= 0) continue;
    rawGroups.push({
      id: lower.toString(),
      name: payoutRange(lower, upper),
      minimum: range.minima.distinctSeeds ?? 0,
      chance,
      buckets: exacts,
    });
  }

  const totalFloor = rawGroups.reduce(
    (sum, group) =>
      sum +
      Math.max(
        group.minimum,
        group.buckets.reduce((bSum, b) => bSum + b.min, 0),
      ),
    0,
  );
  const surplus = Math.max(0, maxRetained - totalFloor);
  const totalChance = Math.max(
    0.0001,
    rawGroups.reduce((sum, group) => sum + group.chance, 0),
  );

  return rawGroups.map((group) => {
    const groupFloor = Math.max(
      group.minimum,
      group.buckets.reduce((sum, b) => sum + b.min, 0),
    );
    const groupCap =
      maxRetained > 0
        ? Math.max(
            groupFloor,
            groupFloor + Math.round((surplus * group.chance) / totalChance),
          )
        : undefined;
    const groupChance = Math.max(0.0001, group.chance);
    return {
      id: group.id,
      name: group.name,
      minimum: group.minimum,
      retained: 0,
      covered: 0,
      chance: group.chance,
      retentionCap: groupCap,
      saturatedCount: 0,
      saturated: false,
      buckets: group.buckets.map((bucket) => ({
        payout: bucket.payout,
        probability: bucket.probability,
        retentionCap:
          groupCap !== undefined
            ? Math.max(
                bucket.min,
                Math.round((groupCap * bucket.probability) / groupChance),
              )
            : undefined,
        saturated: false,
        diversity: {
          distinctSeeds: 0,
          grids: 0,
          patterns: 0,
          experiences: 0,
        },
      })),
    };
  });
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

export function groupRtpContribution(
  group: GenerationReport["groups"][number],
  wager: bigint = baseWager,
): number {
  const divisor = Number(wager > 0n ? wager : baseWager);
  return group.buckets.reduce(
    (sum, item) => sum + (Number(item.payout) / divisor) * item.probability,
    0,
  );
}

export type CommandBarVcr = {
  playing: boolean;
  atEnd: boolean;
  canPlayback: boolean;
  speedLabel: string;
  sound: boolean;
  isLiveStreaming: boolean;
  isScrubbedBack: boolean;
  onRewind: () => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
  onJumpEnd: () => void;
  onToggleChimes: () => void;
};

export type CommandRecoveryAction = {
  readonly label: string;
  readonly tone?: "soft" | "outline" | undefined;
  readonly title?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick: () => void;
};

export type CommandStripProps = {
  statusText: string;
  beaconState: "idle" | "live" | "warn" | "done";
  cursor: { searched: number; budget: number } | null;
  idleSummary?: string | undefined;
  wagerBadge?: string | undefined;
  jobIdShort?: string | undefined;
  roundsPerSecond?: number | null | undefined;
  progressPct: number;
  warnProgress?: boolean | undefined;
  shortfallBadge?: number | undefined;
  onReviewShortfall?: (() => void) | undefined;
  vcr?: CommandBarVcr | undefined;
  onStartDefault?: (() => void) | undefined;
  startDisabled?: boolean | undefined;
  onPauseJob?: (() => void) | undefined;
  onResumeJob?: (() => void) | undefined;
  onEndSearch?: (() => void) | undefined;
  jobActionsDisabled?: boolean | undefined;
  onExtendBudget?: (() => void) | undefined;
  onAnalyze?: (() => void) | undefined;
  onOpenBudget?: (() => void) | undefined;
  failureMessage?: string | null | undefined;
  recoveryActions?: readonly CommandRecoveryAction[] | undefined;
  issue?: string | undefined;
  canReconnect?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  canForget?: boolean | undefined;
  onForget?: (() => void) | undefined;
};

export function CommandStrip({
  statusText,
  beaconState,
  cursor,
  idleSummary,
  wagerBadge,
  jobIdShort,
  roundsPerSecond,
  progressPct,
  warnProgress = false,
  shortfallBadge,
  onReviewShortfall,
  vcr,
  onStartDefault,
  startDisabled = false,
  onPauseJob,
  onResumeJob,
  onEndSearch,
  jobActionsDisabled = false,
  onExtendBudget,
  onAnalyze,
  onOpenBudget,
  failureMessage,
  recoveryActions,
  issue,
  canReconnect = false,
  onReconnect,
  canForget = false,
  onForget,
}: CommandStripProps) {
  const hasSubRow = Boolean(
    failureMessage ||
    issue ||
    canReconnect ||
    (recoveryActions && recoveryActions.length > 0),
  );
  const clampedPct = Math.max(0, Math.min(100, progressPct));
  const beaconClass =
    beaconState === "idle"
      ? " is-idle"
      : beaconState === "warn"
        ? " is-warn"
        : beaconState === "live"
          ? " is-live"
          : "";
  const playLabel = vcr
    ? vcr.playing || (vcr.isLiveStreaming && !vcr.isScrubbedBack)
      ? "⏸ Pause"
      : vcr.atEnd && !vcr.isLiveStreaming
        ? "↺ Replay"
        : "▶ Play"
    : "▶ Play";

  return (
    <section className="generation-cmdbar" aria-label="Live search">
      <div className="generation-cmd-main">
        <div className="generation-cmd-left">
          <span
            className={`generation-beacon${beaconClass}`}
            aria-hidden="true"
          />
          <span className="generation-cmd-phase" role="status">
            {statusText}
          </span>
          {cursor ? (
            <span className="generation-cmd-cursor">
              <strong data-testid="live-cursor">
                {cursor.searched.toLocaleString()} /{" "}
                {cursor.budget.toLocaleString()}
              </strong>{" "}
              seeds
            </span>
          ) : idleSummary ? (
            <span className="generation-cmd-cursor">{idleSummary}</span>
          ) : null}
          {wagerBadge && (
            <span
              className="generation-cmd-pill"
              title={`Wager mode: ${wagerBadge}`}
            >
              <b>{wagerBadge}</b>
            </span>
          )}
          {jobIdShort && (
            <span className="generation-cmd-pill" title={`Job ${jobIdShort}`}>
              <code>{jobIdShort}</code>
            </span>
          )}
          {roundsPerSecond !== undefined &&
            roundsPerSecond !== null &&
            roundsPerSecond > 0 && (
              <span className="generation-cmd-pill">
                <b>{formatRate(roundsPerSecond)}</b>
              </span>
            )}
          {shortfallBadge !== undefined &&
            shortfallBadge > 0 &&
            onReviewShortfall && (
              <button
                type="button"
                className="generation-warn-pill"
                onClick={onReviewShortfall}
              >
                ⚠ {shortfallBadge.toLocaleString()} shortfall
              </button>
            )}
        </div>

        <div className="generation-cmd-right">
          {vcr && (
            <div
              className="generation-vcr"
              role="group"
              aria-label="Playback controls"
            >
              <button
                type="button"
                aria-label="Rewind"
                title="Rewind"
                disabled={!vcr.canPlayback}
                onClick={vcr.onRewind}
              >
                ⏮
              </button>
              <button
                type="button"
                className="studio-preview-primary generation-play-btn"
                disabled={!vcr.isLiveStreaming && !vcr.canPlayback}
                onClick={vcr.onTogglePlay}
              >
                {playLabel}
              </button>
              <button
                type="button"
                className="generation-spd-btn"
                aria-label="Playback speed"
                title="Playback speed"
                disabled={!vcr.canPlayback}
                onClick={vcr.onCycleSpeed}
              >
                {vcr.speedLabel}
              </button>
              <button
                type="button"
                aria-label={
                  vcr.isLiveStreaming && vcr.isScrubbedBack
                    ? "Follow live"
                    : "Jump to end"
                }
                title={
                  vcr.isLiveStreaming && vcr.isScrubbedBack
                    ? "Follow live"
                    : "Jump to end"
                }
                disabled={!vcr.canPlayback && !vcr.isScrubbedBack}
                onClick={vcr.onJumpEnd}
              >
                ⏭
              </button>
              <button
                type="button"
                className={vcr.sound ? "studio-preview-soft" : undefined}
                aria-label={vcr.sound ? "Chimes on" : "Chimes off"}
                aria-pressed={vcr.sound}
                title="Milestone chimes"
                onClick={vcr.onToggleChimes}
              >
                🔔
              </button>
            </div>
          )}
          {onStartDefault && (
            <button
              type="button"
              className="studio-preview-primary generation-cmd-start"
              disabled={startDisabled}
              onClick={onStartDefault}
            >
              ▶ Start search
            </button>
          )}
          {onPauseJob && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={jobActionsDisabled}
              onClick={onPauseJob}
            >
              Pause job
            </button>
          )}
          {onResumeJob && (
            <button
              type="button"
              className="studio-preview-soft"
              disabled={jobActionsDisabled}
              onClick={onResumeJob}
            >
              Resume job
            </button>
          )}
          {onEndSearch && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={jobActionsDisabled}
              onClick={onEndSearch}
            >
              End search
            </button>
          )}
          {onExtendBudget && (
            <button
              type="button"
              className="studio-preview-soft"
              onClick={onExtendBudget}
            >
              Extend budget
            </button>
          )}
          {onAnalyze && (
            <button
              type="button"
              className="studio-preview-soft"
              onClick={onAnalyze}
            >
              Analyze →
            </button>
          )}
          {onOpenBudget && (
            <button
              type="button"
              className="studio-preview-outline"
              title="Budget & new search"
              onClick={onOpenBudget}
            >
              Budget
            </button>
          )}
        </div>
      </div>

      {hasSubRow && (
        <div className="generation-cmd-sub">
          <div className="generation-cmd-sub-copy">
            {failureMessage && (
              <p className="generation-cmd-note">{failureMessage}</p>
            )}
            {issue && <p role="alert">{issue}</p>}
          </div>
          {!canReconnect && recoveryActions && recoveryActions.length > 0 && (
            <div className="generation-cmd-recovery">
              {recoveryActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  className={
                    action.tone === "outline"
                      ? "studio-preview-outline"
                      : "studio-preview-soft"
                  }
                  title={action.title}
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
          {canReconnect && (
            <div className="studio-preview-actions generation-actions">
              {onReconnect && (
                <button
                  type="button"
                  className="studio-preview-soft"
                  onClick={onReconnect}
                >
                  Reconnect
                </button>
              )}
              {canForget && onForget && (
                <button
                  type="button"
                  className="studio-preview-outline"
                  onClick={onForget}
                >
                  Forget unavailable search
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div
        className={`generation-cmd-progress${warnProgress ? " is-warn" : ""}`}
        aria-hidden="true"
      >
        <i style={{ width: `${clampedPct}%` }} />
      </div>
    </section>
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
  isIdle = false,
  liveRunning = false,
  weightedPayouts,
  dirtyPayout,
  onInspectPayout,
  onViewTarget,
  wager = baseWager,
}: {
  group?: GenerationReport["groups"][number] | undefined;
  shade?: string | undefined;
  isIdle?: boolean | undefined;
  liveRunning?: boolean | undefined;
  weightedPayouts?: ReadonlySet<string> | undefined;
  dirtyPayout?: string | null | undefined;
  onInspectPayout?: ((groupId: string, payout: bigint) => void) | undefined;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  wager?: bigint | undefined;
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
  const rtpContribution = groupRtpContribution(group, wager);
  const quotaMet =
    !isIdle &&
    (group.minimum === 0
      ? group.covered >= group.buckets.length && group.buckets.length > 0
      : group.retained >= group.minimum);
  const statusSub = group.saturated
    ? "Retention cap saturated"
    : quotaMet
      ? "Quota met · filling to cap"
      : isIdle
        ? liveRunning
          ? "Starting discovery"
          : "Waiting for launch"
        : "Filling diversity quota";
  const denom = Math.max(
    1,
    group.retentionCap ?? Math.max(group.minimum, group.retained),
  );
  const satPct = Math.min(100, Math.round((group.retained / denom) * 100));
  const totalGrids = group.buckets.reduce(
    (sum, item) => sum + item.diversity.grids,
    0,
  );
  const totalPatterns = group.buckets.reduce(
    (sum, item) => sum + item.diversity.patterns,
    0,
  );
  const totalExperiences = group.buckets.reduce(
    (sum, item) => sum + item.diversity.experiences,
    0,
  );
  const gridsPct = Math.min(100, Math.round((totalGrids / denom) * 100));
  const patternsPct =
    totalPatterns > 0 ? Math.min(100, Math.max(12, satPct)) : 0;
  const expPct = Math.min(
    100,
    totalExperiences > 0
      ? Math.max(12, Math.round((totalExperiences / denom) * 100))
      : 0,
  );
  return (
    <div className="generation-bucket-inspector generation-wside">
      <div className="generation-bucket-head">
        <h3 className="generation-bucket-title" style={{ color: shade }}>
          {group.name}
        </h3>
        <small className="generation-bucket-sub">{statusSub}</small>
      </div>
      <div className="generation-r-rows">
        <div className="generation-r-row">
          <span>Planned chance</span>
          <b>{percent.format(group.chance)}%</b>
        </div>
        <div className="generation-r-row">
          <span>RTP contribution</span>
          <b>{percent.format(rtpContribution)}%</b>
        </div>
        {group.minimum > 0 && group.retentionCap !== undefined ? (
          <div className="generation-r-row">
            <span>Quota / Cap</span>
            <b>
              {group.minimum.toLocaleString()} /{" "}
              {group.retentionCap.toLocaleString()}
            </b>
          </div>
        ) : (
          <>
            {group.minimum > 0 && (
              <div className="generation-r-row">
                <span>Seed quota</span>
                <b>{group.minimum.toLocaleString()}</b>
              </div>
            )}
            {group.retentionCap !== undefined && (
              <div className="generation-r-row">
                <span>Retention cap</span>
                <b>{group.retentionCap.toLocaleString()}</b>
              </div>
            )}
          </>
        )}
        <div className="generation-r-row">
          <span>Retained</span>
          <b
            className={
              group.saturated
                ? "generation-gold"
                : quotaMet
                  ? "generation-green"
                  : undefined
            }
          >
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
      <div className="generation-div-grid" aria-label="Bucket diversity">
        <div className="generation-div-item">
          <small>
            <span>Seeds</span>
            <b>{group.retained.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${satPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Grids</span>
            <b>{totalGrids.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${gridsPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Patterns</span>
            <b>{totalPatterns.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${patternsPct}%`, background: shade }} />
          </div>
        </div>
        <div className="generation-div-item">
          <small>
            <span>Experiences</span>
            <b>{totalExperiences.toLocaleString()}</b>
          </small>
          <div className="generation-mini" aria-hidden="true">
            <i style={{ width: `${expPct}%`, background: shade }} />
          </div>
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
  );
}

export function Shortfalls({
  items,
}: {
  items: GenerationReport["shortfalls"];
}) {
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

const matrixSlots = Array.from({ length: 48 }, (_, index) => index);

function payoutGroupColor(
  payout: bigint | null,
  groups: GenerationReport["groups"],
): string {
  if (payout === null) return vesselShades[0];
  const groupIndex = groups.findIndex((group) =>
    group.buckets.some((bucket) => bucket.payout === payout),
  );
  return groupIndex >= 0 ? vesselShade(groupIndex) : vesselShades[0];
}

function SeedDecisionMatrix({
  isIdle,
  displayReport,
  timeline,
  activeTimelineDraw,
  groups,
  runKey,
  reduced,
}: {
  isIdle: boolean;
  displayReport: GenerationReport | undefined;
  timeline: SeedTimeline | null;
  activeTimelineDraw: number | null;
  groups: GenerationReport["groups"];
  runKey: string | number;
  reduced: boolean;
}) {
  const [lockedIndex, setLockedIndex] = useState<number | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [announcedText, setAnnouncedText] = useState("");
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    setLockedIndex(null);
    setHoveredIndex(null);
    setFocusedIndex(0);
    setAnnouncedText("");
  }, [runKey]);

  const entries = useMemo<readonly SeedActivityEntry[]>(() => {
    if (isIdle || !displayReport || displayReport.searched <= 0) return [];
    return recentSeedActivity(displayReport, timeline, activeTimelineDraw, 48);
  }, [activeTimelineDraw, displayReport, isIdle, timeline]);

  const activeEntries = entries.length > 0;
  const keptWindow = entries.filter((entry) => entry.kept).length;
  const discWindow = entries.length - keptWindow;
  const safeFocusIndex = activeEntries
    ? Math.min(focusedIndex, entries.length - 1)
    : 0;
  const rovingIndex =
    lockedIndex !== null && lockedIndex < entries.length
      ? lockedIndex
      : safeFocusIndex;
  const shownIndex =
    lockedIndex !== null && lockedIndex < entries.length
      ? lockedIndex
      : hoveredIndex !== null && hoveredIndex < entries.length
        ? hoveredIndex
        : 0;
  const shownEntry = activeEntries ? entries[shownIndex] : undefined;
  const shownColor = shownEntry
    ? payoutGroupColor(shownEntry.payout, groups)
    : vesselShades[0];

  const searched = !isIdle && displayReport ? displayReport.searched : 0;
  const keptPct =
    searched > 0 && displayReport
      ? Math.min(100, Math.max(0, (displayReport.retained / searched) * 100))
      : 0;
  const discPct = searched > 0 ? Math.max(0, 100 - keptPct) : 0;
  const windowSat = entries.filter((entry) => entry.kind === "sat").length;
  const windowOther = entries.filter((entry) => entry.kind === "other").length;
  const windowDisc = windowSat + windowOther;
  const satPct =
    searched <= 0
      ? 0
      : windowDisc > 0
        ? discPct * (windowSat / windowDisc)
        : displayReport?.groups.some((group) => group.saturated)
          ? discPct
          : 0;
  const otherPct = searched <= 0 ? 0 : Math.max(0, discPct - satPct);

  function moveFocus(nextIndex: number) {
    if (!activeEntries) return;
    const clamped = Math.max(0, Math.min(entries.length - 1, nextIndex));
    setFocusedIndex(clamped);
    setHoveredIndex(clamped);
    cellRefs.current[clamped]?.focus();
  }

  return (
    <section
      className={`studio-preview-card generation-card generation-bento-card${isIdle || !activeEntries ? " generation-idle-stage" : ""}${reduced ? " generation-reduced" : ""}`}
      aria-label="Live seed decision matrix"
    >
      <div className="generation-b-head">
        <h3>Seed decision matrix</h3>
        <small>
          {activeEntries
            ? `48-draw window · ${keptWindow} kept · ${discWindow} disc.`
            : "48-draw window · Standby"}
        </small>
      </div>

      <div
        className="generation-matrix-grid"
        role="group"
        aria-label="Latest 48 seed decisions"
      >
        {!activeEntries
          ? matrixSlots.map((slot) => (
              <button
                key={slot}
                type="button"
                className="generation-s-cell"
                style={{ animationDelay: `${(slot % 12) * 90}ms` }}
                disabled
                aria-label="Standby cell"
              />
            ))
          : matrixSlots.map((slot) => {
              const entry = entries[slot];
              if (!entry) {
                return (
                  <button
                    key={slot}
                    type="button"
                    className="generation-s-cell"
                    disabled
                    aria-label="Empty decision cell"
                  />
                );
              }
              const pipColor = payoutGroupColor(entry.payout, groups);
              const isSelected = lockedIndex === slot;
              const isNewest = slot === 0;
              const cellTitle = `Draw #${entry.draw.toLocaleString()}${entry.seedTag ? ` · ${entry.seedTag}` : ""} · ${entry.payoutLabel} · ${entry.reasonLabel}`;
              return (
                <button
                  key={slot}
                  ref={(node) => {
                    cellRefs.current[slot] = node;
                  }}
                  type="button"
                  className={`generation-s-cell is-${entry.kind}${isNewest ? " is-newest" : ""}${isSelected ? " is-sel" : ""}`}
                  style={{ "--pip": pipColor } as CSSProperties}
                  tabIndex={slot === rovingIndex ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={cellTitle}
                  title={cellTitle}
                  onMouseEnter={() => setHoveredIndex(slot)}
                  onMouseLeave={() =>
                    setHoveredIndex((prev) => (prev === slot ? null : prev))
                  }
                  onFocus={() => {
                    setFocusedIndex(slot);
                    setHoveredIndex(slot);
                  }}
                  onClick={() => {
                    const nextLock = lockedIndex === slot ? null : slot;
                    setLockedIndex(nextLock);
                    setFocusedIndex(slot);
                    setAnnouncedText(cellTitle);
                  }}
                  onKeyDown={(event) => {
                    const cols = window.matchMedia("(max-width: 640px)").matches
                      ? 8
                      : 12;
                    if (event.key === "ArrowRight") {
                      event.preventDefault();
                      moveFocus(slot + 1);
                    } else if (event.key === "ArrowLeft") {
                      event.preventDefault();
                      moveFocus(slot - 1);
                    } else if (event.key === "ArrowDown") {
                      event.preventDefault();
                      moveFocus(slot + cols);
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      moveFocus(slot - cols);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      moveFocus(0);
                    } else if (event.key === "End") {
                      event.preventDefault();
                      moveFocus(entries.length - 1);
                    }
                  }}
                >
                  {entry.kept && (
                    <span className="generation-pip" aria-hidden="true" />
                  )}
                </button>
              );
            })}
      </div>

      <div className="generation-seed-ticker">
        {shownEntry ? (
          <>
            <span className="generation-s-meta">
              Draw <b>#{shownEntry.draw.toLocaleString()}</b>
              {shownEntry.seedTag && (
                <>
                  {" · "}
                  <code>{shownEntry.seedTag}</code>
                </>
              )}
              {" · "}
              <b style={{ color: shownColor }}>{shownEntry.payoutLabel}</b>
            </span>
            <span
              className={`generation-s-badge ${shownEntry.kept ? "is-kept" : "is-disc"}`}
            >
              {shownEntry.reasonLabel}
            </span>
          </>
        ) : (
          <>
            <span className="generation-s-meta">
              Ready to stream live seed evaluations: <b>Mint = Kept</b>,{" "}
              <b>Amber = Discarded</b>
            </span>
            <span className="generation-s-badge is-kept">Standby</span>
          </>
        )}
      </div>
      <span className="studio-preview-sr-only" aria-live="polite">
        {announcedText}
      </span>

      <div className="generation-split-wrap">
        <div className="generation-split-bar" aria-hidden="true">
          <i
            style={{
              flex: searched > 0 ? Math.max(0, keptPct) : 1,
              background: "#68e5ca",
            }}
          />
          <i
            style={{
              flex: searched > 0 ? Math.max(0, satPct) : 1,
              background: "#ffbd75",
            }}
          />
          <i
            style={{
              flex: searched > 0 ? Math.max(0, otherPct) : 1,
              background: "#4e5c72",
            }}
          />
        </div>
        <div className="generation-split-labels">
          <span>
            <b className="generation-green">
              {searched > 0 ? `${keptPct.toFixed(1)}%` : "—"}
            </b>{" "}
            kept
          </span>
          <span>
            <b className="generation-gold">
              {searched > 0 ? `${satPct.toFixed(1)}%` : "—"}
            </b>{" "}
            saturated
          </span>
          <span>
            <b>{searched > 0 ? `${otherPct.toFixed(1)}%` : "—"}</b> outside
            quota
          </span>
        </div>
      </div>
    </section>
  );
}

function TelemetryBentoCard({
  isIdle,
  displayReport,
  latestReport,
  timeline,
  activeTimelineDraw,
  frames,
  time,
  groups,
  workerRate,
  milestoneTicks,
  wager = baseWager,
}: {
  isIdle: boolean;
  displayReport: GenerationReport | undefined;
  latestReport: GenerationReport | undefined;
  timeline: SeedTimeline | null;
  activeTimelineDraw: number | null;
  frames: readonly Frame[];
  time: number;
  groups: GenerationReport["groups"];
  workerRate: number | null | undefined;
  milestoneTicks: readonly { draw: number; color: string }[];
  wager?: bigint | undefined;
}) {
  const [metric, setMetric] = useState<DiscoveryCurveMetric>("retained");
  const washId = useId();

  const targetRtp = useMemo(
    () =>
      groups.reduce(
        (sum, group) => sum + groupRtpContribution(group, wager),
        0,
      ),
    [groups, wager],
  );
  const hitRate = useMemo(
    () =>
      groups.reduce(
        (sum, group) =>
          sum +
          group.buckets
            .filter((bucket) => bucket.payout > 0n)
            .reduce((bSum, bucket) => bSum + bucket.probability, 0),
        0,
      ),
    [groups],
  );
  const minFloor = useMemo(
    () =>
      groups.reduce(
        (sum, group) =>
          sum +
          Math.max(
            group.minimum,
            group.buckets.reduce(
              (bSum, bucket) => bSum + (bucket.probability > 0 ? 1 : 0),
              0,
            ),
          ),
        0,
      ),
    [groups],
  );
  const maxTargetLabel = useMemo(() => {
    let best: bigint | null = null;
    for (const group of groups) {
      for (const bucket of group.buckets) {
        if (best === null || bucket.payout > best) best = bucket.payout;
      }
    }
    return best === null ? "—" : multiplier(best);
  }, [groups]);

  const keepRate =
    !isIdle && displayReport && displayReport.searched > 0
      ? (displayReport.retained / displayReport.searched) * 100
      : 0;
  const totalGrids = useMemo(() => {
    if (isIdle || !displayReport) return 0;
    return displayReport.groups.reduce(
      (sum, group) =>
        sum +
        group.buckets.reduce(
          (bSum, bucket) => bSum + bucket.diversity.grids,
          0,
        ),
      0,
    );
  }, [displayReport, isIdle]);
  const bestHitLabel = useMemo(() => {
    if (isIdle || !displayReport) return "—";
    let best: bigint | null = null;
    for (const group of displayReport.groups) {
      for (const bucket of group.buckets) {
        if (
          bucket.diversity.distinctSeeds > 0 &&
          (best === null || bucket.payout > best)
        ) {
          best = bucket.payout;
        }
      }
    }
    return best === null ? "—" : multiplier(best);
  }, [displayReport, isIdle]);

  const currentDraw = !isIdle
    ? timeline
      ? Math.floor(activeTimelineDraw ?? timeline.searched)
      : (displayReport?.searched ?? 0)
    : 0;

  const curvePoints = useMemo<readonly DiscoveryCurvePoint[]>(() => {
    if (isIdle || !displayReport) return [];
    if (timeline && latestReport) {
      return sampleDiscoveryCurve(
        latestReport,
        timeline,
        activeTimelineDraw ?? timeline.searched,
        28,
      );
    }
    const visible = frames.filter((frame) => frame.time <= time);
    const source = visible.length > 0 ? visible : frames.slice(0, 1);
    return source.map(({ report }) => ({
      draw: report.searched,
      retained: report.retained,
      missingKeys: report.missingKeys,
      keepRate:
        report.searched > 0 ? (report.retained / report.searched) * 100 : 0,
    }));
  }, [
    activeTimelineDraw,
    displayReport,
    frames,
    isIdle,
    latestReport,
    time,
    timeline,
  ]);

  const totalBucketCount = Math.max(
    1,
    groups.reduce((sum, group) => sum + group.buckets.length, 0),
  );
  const maxDraw = Math.max(1, currentDraw, curvePoints.at(-1)?.draw ?? 1);
  const maxRetainedScale = Math.max(
    1,
    displayReport?.maxRetained ?? 0,
    ...curvePoints.map((point) => point.retained),
  );
  const maxMissingScale = Math.max(
    1,
    totalBucketCount,
    ...curvePoints.map((point) => point.missingKeys),
  );
  const maxKeepScale = Math.max(
    65,
    ...curvePoints.map((point) => point.keepRate),
  );

  const svgPoints = curvePoints.map((point, index) => {
    const ratioX =
      curvePoints.length <= 1 ? 1 : index / (curvePoints.length - 1);
    const normalized =
      metric === "retained"
        ? point.retained / maxRetainedScale
        : metric === "missingKeys"
          ? point.missingKeys / maxMissingScale
          : Math.min(1, point.keepRate / maxKeepScale);
    return {
      x: 4 + ratioX * 352,
      y: 80 - Math.max(0, Math.min(1, normalized)) * 72,
    };
  });
  const firstSvg = svgPoints[0] ?? { x: 4, y: 80 };
  const lastSvg = svgPoints.at(-1) ?? firstSvg;
  const linePath =
    svgPoints.length <= 1
      ? `M4 ${lastSvg.y.toFixed(1)} L${lastSvg.x.toFixed(1)} ${lastSvg.y.toFixed(1)}`
      : svgPoints
          .map(
            (point, index) =>
              `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
          )
          .join(" ");
  const areaPath = `${linePath} L${lastSvg.x.toFixed(1)} 82 L4 82 Z`;
  const stroke = metric === "missingKeys" ? "#ffbd75" : "#68e5ca";

  const visibleHairlines = useMemo(() => {
    if (isIdle || currentDraw <= 0) return [];
    return milestoneTicks
      .filter((tick) => tick.draw <= currentDraw)
      .map((tick) => ({
        x: 4 + Math.min(1, tick.draw / maxDraw) * 352,
        color: tick.color,
        draw: tick.draw,
      }));
  }, [currentDraw, isIdle, maxDraw, milestoneTicks]);

  return (
    <section
      className="studio-preview-card generation-card generation-bento-card"
      aria-label="Telemetry and discovery curve"
    >
      <div className="generation-kpi-strip">
        <div className="generation-kpi is-mint">
          <small>{isIdle ? "Target RTP" : "Speed"}</small>
          <strong>
            {isIdle
              ? `${targetRtp.toFixed(1)}%`
              : workerRate && workerRate > 0
                ? formatRate(workerRate)
                : "—"}
          </strong>
        </div>
        <div className="generation-kpi">
          <small>{isIdle ? "Hit rate" : "Keep rate"}</small>
          <strong>
            {isIdle ? `${hitRate.toFixed(1)}%` : `${keepRate.toFixed(1)}%`}
          </strong>
        </div>
        <div className="generation-kpi">
          <small>{isIdle ? "Min floor" : "Grids"}</small>
          <strong>
            {isIdle ? minFloor.toLocaleString() : totalGrids.toLocaleString()}
          </strong>
        </div>
        <div className="generation-kpi is-hot">
          <small>{isIdle ? "Max target" : "Best hit"}</small>
          <strong>{isIdle ? maxTargetLabel : bestHitLabel}</strong>
        </div>
      </div>

      {isIdle ? (
        <div className="generation-preflight-block">
          <div className="generation-b-head">
            <h3>Planned payout mix</h3>
            <small>Frozen target allocation</small>
          </div>
          <div className="generation-preflight-bar">
            <div className="generation-split-labels">
              <span>Round probability</span>
              <b>100.0%</b>
            </div>
            <div
              className="generation-split-bar generation-split-bar-tall"
              aria-hidden="true"
            >
              {groups.map((item, index) => (
                <i
                  key={item.id}
                  style={{
                    flex: Math.max(1.5, item.chance),
                    background: vesselShade(index),
                  }}
                />
              ))}
            </div>
          </div>
          <div className="generation-preflight-bar">
            <div className="generation-split-labels">
              <span>RTP contribution</span>
              <b className="generation-green">{targetRtp.toFixed(1)}%</b>
            </div>
            <div
              className="generation-split-bar generation-split-bar-tall"
              aria-hidden="true"
            >
              {groups
                .map((item, index) => ({
                  id: item.id,
                  rtp: groupRtpContribution(item, wager),
                  color: vesselShade(index),
                }))
                .filter((item) => item.rtp > 0)
                .map((item) => (
                  <i
                    key={item.id}
                    style={{ flex: item.rtp, background: item.color }}
                  />
                ))}
            </div>
          </div>
          <div className="generation-split-labels generation-preflight-foot">
            <span>
              {groups.length} payout{" "}
              {groups.length === 1 ? "bucket" : "buckets"} · per-bucket
              retention caps
            </span>
            <span>~15s choreographed demo</span>
          </div>
        </div>
      ) : (
        <div className="generation-curve-block">
          <div className="generation-b-head generation-curve-head">
            <h3>Discovery curve</h3>
            <div
              className="generation-chart-pills"
              role="group"
              aria-label="Chart metric"
            >
              <button
                type="button"
                className={metric === "retained" ? "is-on" : undefined}
                aria-pressed={metric === "retained"}
                onClick={() => setMetric("retained")}
              >
                Retained
              </button>
              <button
                type="button"
                className={metric === "missingKeys" ? "is-on" : undefined}
                aria-pressed={metric === "missingKeys"}
                onClick={() => setMetric("missingKeys")}
              >
                Missing
              </button>
              <button
                type="button"
                className={metric === "keepRate" ? "is-on" : undefined}
                aria-pressed={metric === "keepRate"}
                onClick={() => setMetric("keepRate")}
              >
                Keep %
              </button>
            </div>
          </div>
          <svg
            className="generation-curve-svg"
            viewBox="0 0 360 86"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={washId} x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M4 8H356M4 44H356M4 80H356"
              stroke="#2c3a4d"
              strokeDasharray="3 5"
              fill="none"
            />
            {visibleHairlines.map((line) => (
              <line
                key={`${line.draw}-${line.color}`}
                x1={line.x.toFixed(1)}
                y1="6"
                x2={line.x.toFixed(1)}
                y2="80"
                stroke={line.color}
                strokeOpacity="0.4"
                strokeDasharray="2 3"
              />
            ))}
            <path d={areaPath} fill={`url(#${washId})`} />
            <path d={linePath} fill="none" stroke={stroke} strokeWidth="2.2" />
            <circle
              cx={lastSvg.x.toFixed(1)}
              cy={lastSvg.y.toFixed(1)}
              r="3.6"
              fill="#e5fff9"
              stroke={stroke}
              strokeWidth="1.5"
            />
          </svg>
          <div className="generation-curve-axis">
            <span>0</span>
            <span>{Math.round(currentDraw / 2).toLocaleString()} draws</span>
            <span>{Math.round(currentDraw).toLocaleString()} draws</span>
          </div>
        </div>
      )}
    </section>
  );
}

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
  const first = frames[0];
  const latest = frames.at(-1);
  const timeline = useMemo(
    () => (latest ? buildSeedTimeline(latest.report) : null),
    [latest],
  );

  const [frameCursor, setFrameCursor] = useState<number | null>(null);
  const [timelineDraw, setTimelineDraw] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1); // 1× (14.5s)
  const [sound, setSound] = useState<boolean>(readChimesPreference);
  const [streakIds, setStreakIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const completedRef = useRef<Set<string>>(new Set());
  const allowChimeRef = useRef(false);
  const wasFollowingLiveRef = useRef(false);
  const startedAtRef = useRef<number>(performance.now());
  const autoPlayedRef = useRef<string | null>(null);
  const pendingReplayRef = useRef(false);
  const streamedMidRunRef = useRef(false);
  const holdUntilRef = useRef(0);
  const [reduced, setReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [selection, setSelection] = useState<string>();
  const [page, setPage] = useState(0);
  const [scrubReset, setScrubReset] = useState(0);

  const speed = playbackSpeeds[speedIdx] ?? playbackSpeeds[1];
  const end = latest?.time ?? 0;
  const isIdle = !first || !latest;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Track run transitions for fast-job grace choreography.
  useEffect(() => {
    startedAtRef.current = performance.now();
    streamedMidRunRef.current = false;
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    setTimelineDraw(null);
    setFrameCursor(null);
    setPlaying(false);
  }, [runId]);

  useEffect(() => {
    if (liveRunning && latest && latest.report.searched > 0 && !timeline) {
      if (performance.now() - startedAtRef.current > fastGraceMs) {
        streamedMidRunRef.current = true;
      }
    }
  }, [liveRunning, latest, timeline]);

  // Auto-start 14.5s choreographed show when a fast run completes with outcomes.
  useEffect(() => {
    const key = runId ?? latest?.report.runHash ?? null;
    if (
      !timeline ||
      !autoPlay ||
      reduced ||
      speed.durationMs === 0 ||
      timeline.searched <= 0 ||
      key === null ||
      autoPlayedRef.current === key
    ) {
      return;
    }
    autoPlayedRef.current = key;
    if (
      !streamedMidRunRef.current &&
      (frames.length <= 2 ||
        performance.now() - startedAtRef.current <= fastGraceMs)
    ) {
      holdUntilRef.current = 0;
      setStreakIds(new Set());
      setTimelineDraw(0);
      setPlaying(true);
    }
  }, [
    autoPlay,
    frames.length,
    latest?.report.runHash,
    reduced,
    runId,
    speed.durationMs,
    timeline,
  ]);

  // Allow the guided tour to start or restart the choreographed discovery replay,
  // buffering the request if it arrives before the outcome timeline is ready.
  useEffect(() => {
    if (reduced) {
      pendingReplayRef.current = false;
      return;
    }
    const startReplay = () => {
      if (!timeline || timeline.searched <= 0) return false;
      pendingReplayRef.current = false;
      holdUntilRef.current = 0;
      setStreakIds(new Set());
      if (speed.durationMs === 0) {
        setSpeedIdx(1);
      }
      setTimelineDraw(0);
      setPlaying(true);
      return true;
    };
    if (pendingReplayRef.current) {
      startReplay();
    }
    return subscribeTourEvent((event) => {
      if (event.type !== "generate:replay") return;
      if (!startReplay()) {
        pendingReplayRef.current = true;
      }
    });
  }, [reduced, speed.durationMs, timeline]);

  // Snap to end immediately if reduced motion turns on during playback.
  useEffect(() => {
    if (!reduced) return;
    setPlaying(false);
    setStreakIds(new Set());
    if (timeline) setTimelineDraw(timeline.searched);
  }, [reduced, timeline]);

  // RAF loop for choreographed SeedTimeline playback (10-20s show).
  const activeTimelineDraw = timeline
    ? Math.max(
        0,
        Math.min(timeline.searched, timelineDraw ?? timeline.searched),
      )
    : null;
  const timelineAdvancing =
    Boolean(timeline) &&
    playing &&
    !reduced &&
    speed.durationMs > 0 &&
    activeTimelineDraw !== null &&
    activeTimelineDraw < (timeline?.searched ?? 0);

  useEffect(() => {
    if (!timelineAdvancing || !timeline) return;
    let rafId = 0;
    let lastT = performance.now();
    let currentDraw = activeTimelineDraw ?? 0;

    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastT));
      lastT = now;
      if (now >= holdUntilRef.current) {
        setStreakIds((prev) => (prev.size > 0 ? new Set() : prev));
        const step = (timeline.searched / speed.durationMs) * dt;
        const prev = currentDraw;
        let next = Math.min(timeline.searched, prev + step);
        const hit = timeline.fillMilestones.find(
          (milestone) => prev < milestone.draw && next >= milestone.draw,
        );
        if (hit) {
          next = hit.draw;
          holdUntilRef.current = now + milestoneHoldMs;
          setStreakIds(new Set(hit.groupIds));
          if (sound) {
            hit.groupIds.forEach((groupId, idx) => {
              const groupIdx = Math.max(
                0,
                timeline.groups.findIndex((g) => g.id === groupId),
              );
              const freq =
                chimeFrequencies[groupIdx % chimeFrequencies.length] ?? 523;
              playBucketChime(freq, idx * 0.08);
            });
          }
        }
        if (sound && timeline.fillMilestones !== timeline.quotaMilestones) {
          const hitSet = hit ? new Set(hit.groupIds) : null;
          let quotaOffset = 0;
          for (const milestone of timeline.quotaMilestones) {
            if (prev < milestone.draw && next >= milestone.draw) {
              for (const groupId of milestone.groupIds) {
                if (hitSet?.has(groupId)) continue;
                const groupIdx = Math.max(
                  0,
                  timeline.groups.findIndex((g) => g.id === groupId),
                );
                const freq =
                  chimeFrequencies[groupIdx % chimeFrequencies.length] ?? 523;
                playBucketChime(freq, quotaOffset * 0.06, {
                  gain: 0.042,
                  duration: 0.26,
                });
                quotaOffset += 1;
              }
            }
          }
        }
        currentDraw = next;
        setTimelineDraw(next);
        if (next >= timeline.searched) {
          setPlaying(false);
          return;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [sound, speed.durationMs, timeline, timelineAdvancing]);

  // Frame-based playback fallback when outcomes timeline is unavailable.
  const frameAdvancing =
    !timeline && playing && frameCursor !== null && frameCursor < end;
  const followingLive = liveRunning && frameCursor === null && !timeline;

  useEffect(() => {
    if (!frameAdvancing) return;
    let last = performance.now();
    const rateFactor =
      speed.durationMs === 0 ? 10 : Math.max(0.5, 14_500 / speed.durationMs);
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        const delta = (now - last) * rateFactor;
        last = now;
        allowChimeRef.current = true;
        setFrameCursor((previous) => {
          const next = Math.min(end, (previous ?? 0) + delta);
          if (next >= end) setPlaying(false);
          return next;
        });
      },
      reduced ? 500 : 100,
    );
    return () => window.clearInterval(timer);
  }, [end, frameAdvancing, reduced, speed.durationMs]);

  const time =
    first && latest
      ? Math.min(end, Math.max(first.time, frameCursor ?? end))
      : 0;
  const after = frames.findIndex((sample) => sample.time > time);
  const frameShown =
    first && latest
      ? after === -1
        ? latest
        : (frames[after - 1] ?? first)
      : undefined;

  const displayReport = useMemo(() => {
    if (timeline && latest && activeTimelineDraw !== null) {
      return reportAtDraw(latest.report, timeline, activeTimelineDraw);
    }
    return frameShown?.report;
  }, [activeTimelineDraw, frameShown?.report, latest, timeline]);

  // Frame-mode chimes (streaming /progress or frame-only unit tests).
  useEffect(() => {
    if (timeline || !frameShown) return;
    const canChime =
      sound &&
      (allowChimeRef.current || (followingLive && wasFollowingLiveRef.current));
    allowChimeRef.current = false;
    wasFollowingLiveRef.current = followingLive;
    const nextDone = new Set<string>();
    frameShown.report.groups.forEach((item, index) => {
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
  }, [followingLive, frameShown, sound, timeline]);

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

  const isTimelinePlaying = timelineAdvancing;
  const activeMotion = followingLive || isTimelinePlaying || frameAdvancing;
  const atEnd = timeline
    ? activeTimelineDraw !== null && activeTimelineDraw >= timeline.searched
    : time >= end;
  const isTerminalVisual = !isIdle && !liveRunning && atEnd && !playing;
  const isPausedMidRun = !isIdle && !activeMotion && !isTerminalVisual;
  const canPlayback = Boolean(
    timeline ? timeline.searched > 0 : first && latest && first !== latest,
  );
  const isScrubbedBack = liveRunning && frameCursor !== null;

  function toggleChimes() {
    const next = !sound;
    if (next) activateSuccessChime();
    writeChimesPreference(next);
    setSound(next);
  }

  function handleRewind() {
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    if (timeline) {
      setPlaying(false);
      setTimelineDraw(0);
    } else if (first) {
      setPlaying(false);
      setFrameCursor(first.time);
    }
  }

  function handleJumpEnd() {
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    setPlaying(false);
    if (timeline) {
      setTimelineDraw(timeline.searched);
    } else if (liveRunning) {
      setFrameCursor(null);
    } else {
      setFrameCursor(end);
    }
  }

  function handleCycleSpeed() {
    const nextIdx = (speedIdx + 1) % playbackSpeeds.length;
    setSpeedIdx(nextIdx);
    if (playbackSpeeds[nextIdx]?.durationMs === 0) {
      handleJumpEnd();
    }
  }

  function handleTogglePlay() {
    if (isIdle) return;
    if (timeline) {
      if (playing) {
        setPlaying(false);
      } else {
        if (sound) activateSuccessChime();
        if (
          activeTimelineDraw !== null &&
          activeTimelineDraw >= timeline.searched
        ) {
          setTimelineDraw(0);
        }
        holdUntilRef.current = 0;
        setStreakIds(new Set());
        if (speed.durationMs === 0) {
          setSpeedIdx(1);
        }
        setPlaying(true);
      }
      return;
    }
    if (frameAdvancing) {
      setPlaying(false);
    } else if (followingLive) {
      setFrameCursor(end);
      setPlaying(false);
    } else if (atEnd) {
      if (liveRunning) {
        setFrameCursor(null);
        setPlaying(false);
      } else if (first) {
        if (sound) activateSuccessChime();
        setFrameCursor(first.time);
        setPlaying(true);
      }
    } else {
      if (sound) activateSuccessChime();
      setPlaying(true);
    }
  }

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

  const vcrControls: CommandBarVcr | undefined = !isIdle
    ? {
        playing: activeMotion,
        atEnd,
        canPlayback,
        speedLabel: speed.label,
        sound,
        isLiveStreaming: liveRunning && !timeline,
        isScrubbedBack,
        onRewind: handleRewind,
        onTogglePlay: handleTogglePlay,
        onCycleSpeed: handleCycleSpeed,
        onJumpEnd: handleJumpEnd,
        onToggleChimes: toggleChimes,
      }
    : undefined;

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
      ? "Required variety is still short. Increasing pattern weights cannot supply distinct outcomes; extend the search budget to retain more seeds."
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

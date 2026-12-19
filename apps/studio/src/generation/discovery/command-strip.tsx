import { formatRate } from "./format";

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

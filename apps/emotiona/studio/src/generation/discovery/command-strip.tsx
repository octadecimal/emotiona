import { buttonClassName, Button } from "@slotbench/ui/button";
import { Panel } from "@slotbench/ui/panel";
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
  completionReason?: string | undefined;
  beaconState: "idle" | "live" | "warn" | "done";
  cursor: { searched: number; budget: number } | null;
  elapsedMs?: number | undefined;
  wagerBadge?: string | undefined;
  jobIdShort?: string | undefined;
  roundsPerSecond?: number | null | undefined;
  progressPct: number;
  shortfallBadge?: number | undefined;
  onReviewShortfall?: (() => void) | undefined;

  onStartDefault?: (() => void) | undefined;
  onSearchAgain?: (() => void) | undefined;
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
  preferTargetRecovery?: boolean | undefined;
  issue?: string | undefined;
  canReconnect?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  canForget?: boolean | undefined;
  onForget?: (() => void) | undefined;
};

export function PlaybackControls({ vcr }: { vcr: CommandBarVcr }) {
  const isPlaying = vcr.playing || (vcr.isLiveStreaming && !vcr.isScrubbedBack);
  const isReplay = !isPlaying && vcr.atEnd && !vcr.isLiveStreaming;
  const playLabel = isPlaying ? "Pause" : isReplay ? "Replay" : "Play";
  const canSkip = !vcr.atEnd && !vcr.isLiveStreaming && vcr.canPlayback;
  return (
    <div className="generation-vcr" role="group" aria-label="Playback controls">
      <button
        type="button"
        aria-label="Rewind"
        title="Rewind"
        disabled={!vcr.canPlayback}
        onClick={vcr.onRewind}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M19 20 9 12l10-8v16Z" />
          <path d="M5 19V5" />
        </svg>
      </button>
      <Button
        type="button"
        variant="secondary"
        className="generation-play-btn"
        aria-label={isPlaying ? "Pause playback" : undefined}
        disabled={!vcr.isLiveStreaming && !vcr.canPlayback}
        onClick={vcr.onTogglePlay}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {isPlaying ? (
            <>
              <path d="M8 5v14" />
              <path d="M16 5v14" />
            </>
          ) : isReplay ? (
            <>
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </>
          ) : (
            <path d="M7 4v16l13-8Z" />
          )}
        </svg>
        <span>{playLabel}</span>
      </Button>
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
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 4 10 8-10 8V4Z" />
          <path d="M19 5v14" />
        </svg>
      </button>
      {canSkip && (
        <Button
          type="button"
          variant="secondary"
          className="generation-skip-btn"
          onClick={vcr.onJumpEnd}
        >
          Skip
        </Button>
      )}
      <button
        type="button"
        className={vcr.sound ? buttonClassName({ wrap: true }) : undefined}
        aria-label={vcr.sound ? "Chimes on" : "Chimes off"}
        aria-pressed={vcr.sound}
        title="Milestone chimes"
        onClick={vcr.onToggleChimes}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          {!vcr.sound && <path d="m2 2 20 20" />}
        </svg>
      </button>
    </div>
  );
}

function duration(seconds: number) {
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function CommandStrip({
  statusText,
  completionReason,
  beaconState,
  cursor,
  elapsedMs,
  wagerBadge,
  jobIdShort,
  roundsPerSecond,
  progressPct,
  shortfallBadge,
  onReviewShortfall,
  onExtendBudget,
  onOpenBudget,
  failureMessage,
  recoveryActions,
  preferTargetRecovery = false,
  issue,
  canReconnect = false,
  onReconnect,
  canForget = false,
  onForget,
}: CommandStripProps) {
  const hasSubRow = Boolean(
    failureMessage || issue || canReconnect || recoveryActions?.length,
  );
  const clampedPct =
    beaconState === "done" ? 100 : Math.max(0, Math.min(100, progressPct));
  const rate =
    roundsPerSecond && Number.isFinite(roundsPerSecond) && roundsPerSecond > 0
      ? roundsPerSecond
      : null;
  const searching =
    beaconState === "live" &&
    Boolean(cursor && cursor.budget > cursor.searched);
  const eta =
    searching && cursor && rate
      ? duration(Math.ceil((cursor.budget - cursor.searched) / rate))
      : null;
  const extendBudget = onExtendBudget && (
    <button
      className={
        preferTargetRecovery
          ? buttonClassName({ variant: "secondary", wrap: true })
          : buttonClassName({ variant: "secondary" })
      }
      type="button"
      onClick={onExtendBudget}
    >
      Extend budget
    </button>
  );
  return (
    <Panel
      className="generation-cmdbar"
      data-searching={searching}
      aria-label="Live search"
    >
      <div className="generation-headline">
        <div>
          <span className="ui-label">Seeds evaluated</span>
          {cursor && (
            <div data-testid="live-cursor" className="generation-count">
              <strong className="ui-figure">
                {cursor.searched.toLocaleString()}
              </strong>{" "}
              / {cursor.budget.toLocaleString()}
            </div>
          )}
        </div>
        <div className="ui-label">
          {wagerBadge && <span className="block">{wagerBadge}</span>}
          <span
            className={
              searching && !statusText.includes(" · ")
                ? "studio-preview-sr-only"
                : undefined
            }
            role="status"
          >
            {statusText}
            {completionReason && beaconState === "done"
              ? ` · ${completionReason}`
              : ""}
          </span>
          {jobIdShort && (
            <code className="studio-preview-sr-only">{jobIdShort}</code>
          )}
          {searching && rate && (
            <span className="generation-wide">
              {Math.round(rate).toLocaleString()} seeds/s ·{" "}
              {duration((elapsedMs ?? 0) / 1000)} elapsed ·{" "}
            </span>
          )}
          {eta && <>about {eta} left</>}
          {searching && !rate && "Estimating…"}
        </div>
      </div>
      <div
        className="ui-progress generation-meter"
        role="progressbar"
        aria-label="Search progress"
        aria-valuenow={Math.round(clampedPct)}
      >
        <i style={{ width: clampedPct + "%" }} />
      </div>
      <div className="generation-cmd-options">
        {onOpenBudget && (
          <Button
            type="button"
            title="Budget & new search"
            data-tour="generate-open-budget"
            variant="secondary"
            className="generation-compact"
            onClick={onOpenBudget}
          >
            Budget
          </Button>
        )}
        {shortfallBadge !== undefined &&
          shortfallBadge > 0 &&
          onReviewShortfall && (
            <Button
              variant="secondary"
              type="button"
              onClick={onReviewShortfall}
            >
              ⚠ {shortfallBadge.toLocaleString()} shortfall
            </Button>
          )}
        {!preferTargetRecovery && extendBudget}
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
                      ? buttonClassName({ variant: "secondary", wrap: true })
                      : buttonClassName({ wrap: true })
                  }
                  title={action.title}
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              ))}
              {preferTargetRecovery && extendBudget}
            </div>
          )}
          {canReconnect && (
            <div className="studio-preview-actions generation-actions">
              {onReconnect && (
                <Button type="button" wrap onClick={onReconnect}>
                  Reconnect
                </Button>
              )}
              {canForget && onForget && (
                <Button
                  type="button"
                  variant="secondary"
                  wrap
                  onClick={onForget}
                >
                  Forget unavailable search
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

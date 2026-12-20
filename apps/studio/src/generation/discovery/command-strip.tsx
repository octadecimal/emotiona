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
  elapsedMs?: number | undefined;
  wagerBadge?: string | undefined;
  jobIdShort?: string | undefined;
  roundsPerSecond?: number | null | undefined;
  progressPct: number;
  shortfallBadge?: number | undefined;
  onReviewShortfall?: (() => void) | undefined;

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
  preferTargetRecovery?: boolean | undefined;
  issue?: string | undefined;
  canReconnect?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  canForget?: boolean | undefined;
  onForget?: (() => void) | undefined;
};

export function PlaybackControls({ vcr }: { vcr: CommandBarVcr }) {
  const playLabel =
    vcr.playing || (vcr.isLiveStreaming && !vcr.isScrubbedBack)
      ? "⏸ Pause"
      : vcr.atEnd && !vcr.isLiveStreaming
        ? "↺ Replay"
        : "▶ Play";
  return (
    <div className="generation-vcr" role="group" aria-label="Playback controls">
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
        className="button button-secondary generation-play-btn"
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
  );
}

function duration(seconds: number) {
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function CommandStrip({
  statusText,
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
  const clampedPct = Math.max(0, Math.min(100, progressPct));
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
          ? "studio-preview-outline"
          : "button button-secondary"
      }
      type="button"
      onClick={onExtendBudget}
    >
      Extend budget
    </button>
  );
  return (
    <section
      className="generation-cmdbar ui-panel"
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
          <button
            type="button"
            title="Budget & new search"
            data-tour="generate-open-budget"
            className="button button-secondary generation-compact"
            onClick={onOpenBudget}
          >
            Budget
          </button>
        )}
        {shortfallBadge !== undefined &&
          shortfallBadge > 0 &&
          onReviewShortfall && (
            <button
              className="button button-secondary"
              type="button"
              onClick={onReviewShortfall}
            >
              ⚠ {shortfallBadge.toLocaleString()} shortfall
            </button>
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
              {preferTargetRecovery && extendBudget}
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
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  RoundPlayerController,
  WAGER_UNITS,
  projectRoundTimeline,
  type RoundPlayerState,
  type VariableValue,
  type VerifiedArchive,
} from "@emotiona/consumer";
import {
  formatPosition,
  formatVariableValue,
  formatWagerMultiplier,
} from "./format";
import { GridCabinet } from "./grid-cabinet";
import {
  useVerifierReducedMotion,
  verifierPrefersReducedMotion,
} from "./reduced-motion";
import { frameMotion } from "./round-motion";
import { KitLogo, useVisualKitStage } from "./visual-kit";

export interface RoundReplayProps {
  readonly archive: VerifiedArchive;
  readonly selectedPoolIndex: number;
  readonly onSelectPoolIndex: (poolIndex: number) => void;
}

type PayoutFilter =
  | "all"
  | "winners"
  | "zero"
  | "sub-1x"
  | "1x-2x"
  | "2x-5x"
  | "5x-20x"
  | "20x-plus";

const PAYOUT_FILTERS: readonly {
  readonly id: PayoutFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All rounds" },
  { id: "winners", label: "Winners (> 0×)" },
  { id: "zero", label: "0×" },
  { id: "sub-1x", label: "< 1×" },
  { id: "1x-2x", label: "1×–<2×" },
  { id: "2x-5x", label: "2×–<5×" },
  { id: "5x-20x", label: "5×–<20×" },
  { id: "20x-plus", label: "20×+" },
];

const SPEEDS = [0.5, 1, 2, 4] as const;

interface RoundOption {
  readonly poolIndex: number;
  readonly payout: bigint;
  readonly idLabel: string;
}

function matchesFilter(payout: bigint, filter: PayoutFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "winners":
      return payout > 0n;
    case "zero":
      return payout === 0n;
    case "sub-1x":
      return payout > 0n && payout < WAGER_UNITS;
    case "1x-2x":
      return payout >= WAGER_UNITS && payout < 2n * WAGER_UNITS;
    case "2x-5x":
      return payout >= 2n * WAGER_UNITS && payout < 5n * WAGER_UNITS;
    case "5x-20x":
      return payout >= 5n * WAGER_UNITS && payout < 20n * WAGER_UNITS;
    case "20x-plus":
      return payout >= 20n * WAGER_UNITS;
  }
}

function ScopeVariableTable({
  title,
  entries,
}: {
  readonly title: string;
  readonly entries: ReadonlyMap<string, VariableValue> | undefined;
}) {
  if (entries === undefined || entries.size === 0) return null;
  return (
    <div className="verifier-var-group">
      <h4>{title}</h4>
      <dl className="verifier-var-list">
        {[...entries.entries()].map(([key, value]) => (
          <div key={key} className="verifier-var-row">
            <dt>{key}</dt>
            <dd>{formatVariableValue(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function RoundReplay({
  archive,
  selectedPoolIndex,
  onSelectPoolIndex,
}: RoundReplayProps) {
  const [filter, setFilter] = useState<PayoutFilter>("all");
  const [speed, setSpeed] = useState<number>(1);
  const controllerRef = useRef<RoundPlayerController | null>(null);
  const reducedMotion = useVerifierReducedMotion();
  const stage = useVisualKitStage();

  const allOptions = useMemo<readonly RoundOption[]>(() => {
    if (archive.kind === "v1-illustrative") {
      return archive.pool.map((row, idx) => ({
        poolIndex: idx,
        payout: row.grossReturn,
        idLabel: row.roundId,
      }));
    }
    return archive.pool.map((row, idx) => ({
      poolIndex: idx,
      payout: row.payout,
      idLabel: `Ordinal #${row.ordinal}`,
    }));
  }, [archive]);

  const filteredOptions = useMemo(
    () => allOptions.filter((option) => matchesFilter(option.payout, filter)),
    [allOptions, filter],
  );

  const safePoolIndex =
    selectedPoolIndex >= 0 && selectedPoolIndex < allOptions.length
      ? selectedPoolIndex
      : 0;

  const speedRef = useRef(speed);
  speedRef.current = speed;

  const frames = useMemo(
    () => projectRoundTimeline(archive, safePoolIndex),
    [archive, safePoolIndex],
  );

  const [transport, setTransport] = useState<{
    readonly playerState: RoundPlayerState;
    readonly forward: boolean;
  }>(() => {
    const initial = new RoundPlayerController(frames, {
      speed: speedRef.current,
    });
    const state = initial.getState();
    initial.dispose();
    return { playerState: state, forward: false };
  });

  useEffect(() => {
    const controller = new RoundPlayerController(frames, {
      speed: speedRef.current,
    });
    controllerRef.current = controller;
    setTransport({ playerState: controller.getState(), forward: false });
    const unsubscribe = controller.subscribe((next) => {
      const canAnimate = !verifierPrefersReducedMotion();
      setTransport((prev) => ({
        playerState: next,
        forward:
          canAnimate &&
          (next.index === prev.playerState.index
            ? prev.forward
            : next.index === prev.playerState.index + 1),
      }));
    });
    return () => {
      unsubscribe();
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [frames]);

  function seek(index: number) {
    controllerRef.current?.seek(index);
    setTransport((prev) => ({ ...prev, forward: false }));
  }

  useEffect(() => {
    if (reducedMotion) setTransport((prev) => ({ ...prev, forward: false }));
  }, [reducedMotion]);

  function handleSpeedChange(nextSpeed: number): void {
    setSpeed(nextSpeed);
    controllerRef.current?.setSpeed(nextSpeed);
  }

  function handleFilterChange(nextFilter: PayoutFilter): void {
    setFilter(nextFilter);
    const matching = allOptions.filter((option) =>
      matchesFilter(option.payout, nextFilter),
    );
    const first = matching[0];
    if (
      first !== undefined &&
      !matching.some((option) => option.poolIndex === safePoolIndex)
    ) {
      onSelectPoolIndex(first.poolIndex);
    }
  }

  const currentOption = allOptions[safePoolIndex];
  const visibleOptions = useMemo(() => {
    const limited = filteredOptions.slice(0, 400);
    if (
      currentOption !== undefined &&
      !limited.some((opt) => opt.poolIndex === currentOption.poolIndex)
    ) {
      return [currentOption, ...limited];
    }
    return limited;
  }, [filteredOptions, currentOption]);

  const positionInFiltered = filteredOptions.findIndex(
    (opt) => opt.poolIndex === safePoolIndex,
  );
  const prevRound =
    positionInFiltered > 0
      ? filteredOptions[positionInFiltered - 1]
      : undefined;
  const nextRound =
    positionInFiltered >= 0 && positionInFiltered + 1 < filteredOptions.length
      ? filteredOptions[positionInFiltered + 1]
      : undefined;

  const { playerState, forward } = transport;
  const { frame, index } = playerState;
  const motion = useMemo(() => {
    if (!forward || reducedMotion || frame !== frames[index]) return {};
    const maxDurationMs = Math.max(
      80,
      Math.floor((450 / playerState.speed) * 0.85),
    );
    const beats = frameMotion(frames, index, playerState.speed, maxDurationMs);
    return {
      before: beats.find(
        (beat) =>
          beat.kind === "clear" ||
          (beat.kind === "effect" && beat.frame !== frame),
      ),
      after: beats.find((beat) => beat.frame === frame),
    };
  }, [forward, reducedMotion, frames, frame, index, playerState.speed]);
  const previousFrame = playerState.frames[index - 1];
  const hasVariables =
    frame.variables.round.size > 0 ||
    (frame.variables.feature?.size ?? 0) > 0 ||
    (frame.variables.spin?.size ?? 0) > 0;

  return (
    <div className="verifier-replay">
      <div className="verifier-replay-selector">
        <div className="verifier-field">
          <label htmlFor="verifier-replay-filter">Payout filter</label>
          <select
            id="verifier-replay-filter"
            className="verifier-select"
            value={filter}
            onChange={(event) =>
              handleFilterChange(event.target.value as PayoutFilter)
            }
          >
            {PAYOUT_FILTERS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="verifier-field verifier-field-grow">
          <label htmlFor="verifier-replay-round">
            Round ({filteredOptions.length} matching)
          </label>
          <select
            id="verifier-replay-round"
            className="verifier-select"
            value={safePoolIndex}
            onChange={(event) => onSelectPoolIndex(Number(event.target.value))}
          >
            {visibleOptions.map((option) => (
              <option key={option.poolIndex} value={option.poolIndex}>
                {option.idLabel} · {formatWagerMultiplier(option.payout)}
              </option>
            ))}
          </select>
        </div>

        <div className="verifier-round-nav-buttons">
          <button
            type="button"
            className="button button-secondary"
            disabled={prevRound === undefined}
            onClick={() => {
              if (prevRound !== undefined) {
                onSelectPoolIndex(prevRound.poolIndex);
              }
            }}
          >
            Prev round
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={nextRound === undefined}
            onClick={() => {
              if (nextRound !== undefined) {
                onSelectPoolIndex(nextRound.poolIndex);
              }
            }}
          >
            Next round
          </button>
        </div>
      </div>

      <div
        className="verifier-transport"
        role="region"
        aria-label="Replay transport controls"
      >
        <div className="verifier-transport-buttons">
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              if (playerState.playing) {
                controllerRef.current?.pause();
              } else {
                controllerRef.current?.play();
              }
            }}
            disabled={playerState.totalFrames <= 1}
          >
            {playerState.playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => controllerRef.current?.stepBackward()}
            disabled={playerState.atStart}
          >
            Step Back
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => controllerRef.current?.stepForward()}
            disabled={playerState.atEnd}
          >
            Step Forward
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              controllerRef.current?.pause();
              seek(0);
            }}
            disabled={playerState.atStart && !playerState.playing}
          >
            Restart
          </button>
        </div>

        <div
          className="verifier-speed-group"
          role="group"
          aria-label="Playback speed"
        >
          {SPEEDS.map((mult) => (
            <button
              key={mult}
              type="button"
              className={`button verifier-speed-button${speed === mult ? " is-active" : ""}`}
              onClick={() => handleSpeedChange(mult)}
              aria-pressed={speed === mult}
            >
              {mult}×
            </button>
          ))}
        </div>
      </div>

      <div className="verifier-scrubber-row">
        <label
          htmlFor="verifier-event-scrubber"
          className="verifier-scrubber-label"
        >
          Event {playerState.index + 1} / {playerState.totalFrames}
        </label>
        <input
          id="verifier-event-scrubber"
          type="range"
          min={0}
          max={Math.max(0, playerState.totalFrames - 1)}
          value={playerState.index}
          onChange={(event) => seek(Number(event.target.value))}
          className="verifier-scrubber"
          aria-label="Event timeline scrubber"
        />
        <span className="verifier-scrubber-seq">seq #{frame.sequence}</span>
      </div>

      <div className="verifier-replay-stage" {...stage}>
        <div className="verifier-frame-banner">
          <div className="verifier-frame-headline">
            <span className="verifier-pill is-accent">{frame.kind}</span>
            <h3>{frame.title}</h3>
          </div>
          <div className="verifier-frame-stats">
            <span className="verifier-pill">
              Mode: {frame.modePath.join(" → ")}
            </span>
            <span
              className={`verifier-pill${frame.delta > 0n ? " is-mint" : ""}`}
            >
              Delta: +{formatWagerMultiplier(frame.delta)}
            </span>
            <span className="verifier-pill">
              Running Total: {formatWagerMultiplier(frame.runningTotal)}
            </span>
            {frame.collected > 0n && (
              <span className="verifier-pill is-mint">
                Collected: {formatWagerMultiplier(frame.collected)}
              </span>
            )}
            {frame.settlement.isCapped && (
              <span className="verifier-pill is-warning">
                Capped ({frame.settlement.completionReason ?? "limit"} · Raw{" "}
                {formatWagerMultiplier(frame.settlement.rawAwardTotal)}, Clipped{" "}
                {formatWagerMultiplier(frame.settlement.clippedAmount)})
              </span>
            )}
          </div>
        </div>

        <KitLogo />
        <div className="verifier-replay-grid-area">
          {frame.transformation ? (
            <div className="verifier-transform-compare">
              <div className="verifier-transform-pane">
                <h4>Before · {frame.transformation.operation}</h4>
                <GridCabinet
                  dimensions={frame.dimensions}
                  layout={frame.layout}
                  grid={frame.transformation.before}
                  winningCellKeys={motion.before?.frame.winningCellKeys}
                  spinHeld={previousFrame?.spinHeld}
                  featureHeld={previousFrame?.featureHeld}
                  lockedValues={previousFrame?.lockedValues}
                  changedPositions={frame.transformation.positions}
                  cellMotions={motion.before?.cells}
                  motionKey={index}
                  compact
                  ariaLabel="Grid before transformation"
                />
              </div>
              <div className="verifier-transform-pane">
                <h4>
                  After · {frame.transformation.action} (
                  {frame.transformation.positions.length} cell
                  {frame.transformation.positions.length === 1 ? "" : "s"})
                </h4>
                <GridCabinet
                  dimensions={frame.dimensions}
                  layout={frame.layout}
                  grid={frame.transformation.after}
                  winningCellKeys={frame.winningCellKeys}
                  spinHeld={frame.spinHeld}
                  featureHeld={frame.featureHeld}
                  lockedValues={frame.lockedValues}
                  changedPositions={frame.transformation.positions}
                  cellMotions={motion.after?.cells}
                  motionKey={index}
                  compact
                  ariaLabel="Grid after transformation"
                />
              </div>
            </div>
          ) : (
            <GridCabinet
              dimensions={frame.dimensions}
              layout={frame.layout}
              grid={frame.grid}
              winningCellKeys={frame.winningCellKeys}
              spinHeld={frame.spinHeld}
              featureHeld={frame.featureHeld}
              lockedValues={frame.lockedValues}
              cellMotions={motion.after?.cells}
              motionKey={index}
              ariaLabel="Replay frame grid"
            />
          )}
        </div>

        {frame.acceptedWinCandidates.length > 0 && (
          <div className="verifier-wins-box">
            <h4>Accepted Win Rules ({frame.acceptedWinCandidates.length})</h4>
            <ul className="verifier-wins-list">
              {frame.acceptedWinCandidates.map((win) => (
                <li key={win.id}>
                  <strong>{win.symbolId}</strong> · {win.ruleId}
                  {win.lineId ? ` (${win.lineId})` : ""} ·{" "}
                  {formatWagerMultiplier(win.amount)} · cells{" "}
                  {win.positions.map(formatPosition).join(", ")}
                </li>
              ))}
            </ul>
          </div>
        )}

        {frame.v1Wins.length > 0 && (
          <div className="verifier-wins-box">
            <h4>Accepted Wins ({frame.v1Wins.length})</h4>
            <ul className="verifier-wins-list">
              {frame.v1Wins.map((win, idx) => (
                <li key={`${win.lineId}-${idx}`}>
                  <strong>{win.symbolId}</strong> · {win.lineId} ·{" "}
                  {formatWagerMultiplier(win.amount)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {hasVariables && (
          <div className="verifier-variables-panel">
            <ScopeVariableTable
              title="Round variables"
              entries={frame.variables.round}
            />
            <ScopeVariableTable
              title="Feature variables"
              entries={frame.variables.feature}
            />
            <ScopeVariableTable
              title="Spin variables"
              entries={frame.variables.spin}
            />
          </div>
        )}

        <details className="verifier-raw-event">
          <summary>Raw Event JSON (seq #{frame.sequence})</summary>
          <pre className="verifier-code-block">
            {JSON.stringify(frame.rawEvent, null, 2)}
          </pre>
        </details>
      </div>
    </div>
  );
}
